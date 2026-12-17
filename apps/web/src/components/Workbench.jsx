import {useState} from 'react';
import {Link,useOutletContext} from 'react-router-dom';
import {useQuery} from '@tanstack/react-query';
import {Folder,FileText,ChevronRight,GitBranch,Copy,BookOpen,Plus,ChevronLeft,Search} from 'lucide-react';
import {api} from '../services/apiClient.js';

function Tree({owner,repo,branch,path='',open}){
 const [expanded,set]=useState([]);
 const q=useQuery({queryKey:['tree',owner,repo,branch,path],queryFn:()=>api.getTree(owner,repo,branch,path),retry:false});
 if(q.isError)return <button onClick={()=>q.refetch()}>Retry loading files</button>;
 if(!q.data)return <small>Loading files…</small>;
 return q.data.entries?.map(e=>{
  const dir=e.type==='tree', shown=expanded.includes(e.path);
  return <div key={e.path}><button aria-expanded={dir?shown:undefined} onClick={()=>dir?set(shown?expanded.filter(p=>p!==e.path):[...expanded,e.path]):open(e.path)}>
  {dir?<><ChevronRight size={13} style={{transform:shown?'rotate(90deg)':''}}/><Folder size={16} fill="currentColor"/></>:<FileText size={15}/>} {e.name}</button>
  {shown&&<div style={{paddingLeft:13}}><Tree {...{owner,repo,branch,open}} path={e.path}/></div>}</div>
 });
}
export function Explorer({owner,repo,branch,open,user}){
 const [search,set]=useState('');
 const {openCreateRepo}=useOutletContext();
 const q=useQuery({queryKey:['repos',user?.id,'visible'],queryFn:api.listRepos});
 const list=q.data?.repositories||[];
 return <aside className="wb-side"><strong>Repositories {user&&<button aria-label="New repository" onClick={openCreateRepo}><Plus size={18}/></button>}</strong>
 <input placeholder="Search repositories…" aria-label="Filter repositories" value={search} onChange={e=>set(e.target.value)}/>
 {q.isError&&<button onClick={()=>q.refetch()}>Retry repositories</button>}
 {[{fullName:owner+'/'+repo,name:repo},...list.filter(r=>r.fullName!==owner+'/'+repo)].filter(r=>r.fullName.toLowerCase().includes(search.toLowerCase())).map(r=>r.fullName===owner+'/'+repo?<div key={r.fullName} className="wb-active"><b><BookOpen size={16}/>{repo}</b><small><GitBranch size={14}/>{branch}</small></div>:<Link title={r.fullName} key={r.fullName} to={'/repo/'+r.fullName}><BookOpen size={16}/>{r.ownerUsername===owner?r.name:r.fullName}</Link>)}
 <strong>{repo}</strong><Tree key={branch} {...{owner,repo,branch,open}}/></aside>
}

function Details({owner,repo,c,move,index,total,browse}){
 const [copied,set]=useState('');
 const parent=c.parents[0];
 const q=useQuery({queryKey:['wb-diff',owner,repo,c.hash],queryFn:()=>api.compareCommits(owner,repo,parent||'~empty',c.hash),retry:false});
 const [title,...body]=c.message.split('\n');
 return <aside className="wb-detail">
 <div className="wb-arrows"><button disabled={!index} aria-label="Previous commit" onClick={()=>move(index-1)}><ChevronLeft/></button><button disabled={index===total-1} aria-label="Next commit" onClick={()=>move(index+1)}><ChevronRight/></button></div>
 <h2>{title}</h2>
 <button title="Copy full commit hash" onClick={async()=>{try{await navigator.clipboard.writeText(c.hash);set('Copied')}catch{set(c.hash)}}}><code>{c.shortHash}</code> <Copy size={14}/>{copied}</button>
 <p>{c.author}</p><small>{new Date(c.timestamp).toLocaleString()}</small>
 <p style={{whiteSpace:'pre-wrap'}}>{body.join('\n')}</p>
 <button className="wb-link" onClick={()=>browse(c.hash)}>Browse snapshot →</button>
 {c.parents.length>1&&<p>Compared with first parent</p>}
 {q.isPending?<p>Loading changes…</p>:q.isError?<button onClick={()=>q.refetch()}>Could not load changes. Retry</button>:<>
 <h3>Changed files ({q.data.files.length})</h3>
 {q.data.files.map((f,i)=><details className="wb-file" key={f.filePath} open={i===0}>
 <summary>{f.filePath} <span>+{f.additions}</span> <em>−{f.deletions}</em></summary>
 {f.hunks?.length?<pre>{f.hunks.map((h,j)=><div key={j}><div className="wb-link">{h.header}</div>{h.lines.map((l,k)=><div className={l.type} key={k}>{l.type==='insert'?'+ ':l.type==='delete'?'- ':'  '}{l.line}</div>)}</div>)}</pre>:<p>No text preview available.</p>}
 </details>)}</>}
 </aside>
}
const colors=['#39bff2','#fa8b85','#a68bee','#49c4a7'];
function graph(rows){
 const lanes=new Map(),available=[];
 for(const c of rows){
  const lane=lanes.get(c.hash)??(available.includes(false)?available.indexOf(false):available.length);
  lanes.set(c.hash,lane);available[lane]=false;
  for(const p of c.parents){
   if(lanes.has(p))continue;
   const free=available.indexOf(false),n=free<0?available.length:free;
   available[n]=true;lanes.set(p,n);
  }
 }
 const x=h=>12+Math.min(4,lanes.get(h))*10;
 const pos=new Map(rows.map((c,i)=>[c.hash,31+62*i]));
 return <svg className="wb-lines" width="60" height={rows.length*62} aria-hidden="true">
 {rows.map(c=>c.parents.filter(p=>pos.has(p)).map(p=>{
 const y=pos.get(c.hash),end=pos.get(p),mid=(y+end)/2;
 return <path key={c.hash+p} d={'M'+x(c.hash)+' '+y+' C'+x(c.hash)+' '+mid+' '+x(p)+' '+mid+' '+x(p)+' '+end} stroke={colors[Math.max(lanes.get(c.hash),lanes.get(p))%4]} strokeWidth="2" fill="none"/>
 }))}
 {rows.map(c=><circle key={c.hash} cx={x(c.hash)} cy={pos.get(c.hash)} r="6" stroke="var(--bf-bg)" fill={colors[lanes.get(c.hash)%4]}/>)}</svg>
}
export function History({owner,repo,branch,all,single,browse,defaultBranch}){
 const [term,set]=useState(''),[author,filter]=useState(''),[hash,select]=useState(''),[scope,change]=useState(branch===defaultBranch?'all':'one');
 const q=scope==='all'?all:single, commits=q.data?.commits||[];
 const rows=commits.filter(c=>(!author||author===c.author)&&(c.message+' '+c.hash).toLowerCase().includes(term.toLowerCase()));
 const index=Math.max(0,rows.findIndex(c=>c.hash===hash)),c=rows[index];
 return <div className="wb-history"><section>
 <div className="wb-controls"><label><Search size={16}/><input type="search" aria-label="Search commits" placeholder="Search commits…" value={term} onChange={e=>set(e.target.value)}/></label>
 <select aria-label="Commit scope" value={scope} onChange={e=>{change(e.target.value);filter('');select('')}}><option value="all">All branches</option><option value="one">{branch}</option></select>
 <select aria-label="Author" value={author} onChange={e=>filter(e.target.value)}><option value="">All authors</option>{[...new Set(commits.map(c=>c.author))].map(a=><option key={a} value={a}>{a.split('<')[0]}</option>)}</select></div>
 {q.isPending?'Loading history…':q.isError?<button onClick={()=>q.refetch()}>History unavailable. Retry</button>:!c?(commits.length?'No matching commits.':'No commits yet. Open Files for setup instructions.'):<div className="wb-table">
 <div className="wb-row"><span>Graph</span><span>Commit</span><span>Message</span><span>Author</span><span>Date</span></div>
 <div style={{position:'relative'}}>{graph(rows)}
 {rows.map((r,i)=><button className="wb-row" key={r.hash} aria-pressed={i===index} onClick={()=>{select(r.hash);if(innerWidth<1140)document.querySelector('.wb-detail')?.scrollIntoView({block:'start'})}}>
 <span/><span><code>{r.shortHash}</code></span><span title={r.message}>{r.message.split('\n')[0]}<small>{r.refs.join(' · ')}</small></span><span title={r.author}><i>{r.author[0]}</i>{r.author.split('<')[0]}</span><span title={r.timestamp}>{new Date(r.timestamp).toLocaleDateString(undefined,{month:'short',day:'numeric'})}</span>
 </button>)}</div></div>}
 </section>{c&&<Details key={c.hash} {...{owner,repo,c,index,browse}} total={rows.length} move={i=>select(rows[i].hash)}/>}</div>
}
