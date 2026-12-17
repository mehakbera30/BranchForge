import {useState,useEffect} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import Markdown from 'react-markdown';
import {Search,BookOpen,Terminal,ArrowRight,GitBranch} from 'lucide-react';
import {CopyButton} from '../components/CopyButton.jsx';
import text from './handbook.md?raw';
import commands from './forgeCommands.json';
import './manual.css';

const guides=text.trim().split(/^# /m).slice(1).map(section=>{
 const [title,...rest]=section.split('\n');
 return {title,body:rest.join('\n'),id:title.toLowerCase().replaceAll(' ','-')};
});
const stages=[
 ['Working files','Edit README.md','Changes stay in your working folder. Run forge diff to review unstaged edits.'],
 ['Index','forge add','The index records the version you staged. Run forge diff --staged before committing.'],
 ['Object store','forge commit','The new commit points to a tree and its parents. The local branch advances.'],
 ['Hosting API','forge push','The CLI sends missing objects and requests a remote branch update. The server checks access and branch rules.'],
 ['Workbench','Open Files','The browser requests the selected snapshot through the API. Open Commits to review the diff.']
];
function Flow(){
 const [n,set]=useState(2);
 return <div className="flowdoc"><div>{stages.map(([label,cmd],i)=><button key={label} aria-pressed={n===i} onClick={()=>set(i)}><small>0{i+1}</small>{label}<code>{cmd}</code></button>)}</div><p aria-live="polite">{stages[n][2]}</p></div>
}
function Block({value}){
 return <div className="docblock"><CopyButton text={value} label="Copy example"/><pre>{value}</pre></div>
}
const dest=g=>g.title==='Architecture'?'/architecture':'/cli-setup?guide='+g.id;
const url=c=>'/cli-setup?cmd='+encodeURIComponent(c.name);
export function CliSetupPage({architecture=false}){
 const [params]=useSearchParams(),[search,set]=useState('');
 const c=commands.find(x=>x.name===params.get('cmd'));
 const ref=params.get('guide')==='commands';
 const g=guides.find(x=>x.id===(architecture?'architecture':params.get('guide')))||guides[0];
 const word=search.trim().toLowerCase(),matches=o=>JSON.stringify(o).toLowerCase().includes(word);
 const found=commands.filter(matches),pages=guides.filter(matches);
 const title=c?'forge '+c.name:ref?'Command reference':g.title;
 const next=guides[guides.indexOf(g)+1];
 useEffect(()=>{set('');document.querySelector('.forge-main')?.scrollTo(0,0)},[title]);
 return <div className="manual">
 <aside><h2><BookOpen size={18}/> Documentation</h2>
 <label><Search size={16}/><input type="search" placeholder="Search guides and flags" aria-label="Search documentation" value={search} onChange={e=>set(e.target.value)}/></label>
 {pages.length>0&&<h3>Guides</h3>}
 {pages.map(x=><Link key={x.id} className={title===x.title?'chosen':''} to={dest(x)}>{x.title}</Link>)}
 <h3>Forge CLI</h3>
 <Link className={ref?'chosen':''} to="/cli-setup?guide=commands"><Terminal size={15}/> Command reference</Link>
 {found.map(x=><Link key={x.name} className={c===x?'chosen':''} to={url(x)}><code>forge {x.name}</code></Link>)}
 {!pages.length&&!found.length&&<p>No matches. Try “push”.</p>}</aside>
 <article><header><GitBranch size={16}/> BranchForge　/　{c||ref?'CLI reference':'User guide'}</header>
 <h1>{title}</h1>
 {c?<><p>{c.desc}</p><h2>Syntax</h2><pre>{c.usage}</pre><h2>Example</h2>
 {c.note&&<blockquote>{c.note}</blockquote>}
 {c.example.includes('USER')&&<p>Replace USER with the repository owner and use your API address.</p>}
 <Block value={c.example}/><h2>Arguments and flags</h2><pre>{c.help.split('\n').slice(4).join('\n')||c.help}</pre>
 <Link to="/cli-setup?guide=commands">← All commands</Link></>:ref?<><p>Choose a command to see its use, syntax, example and flags. Angle brackets indicate required values. Square brackets indicate optional ones. Omit the brackets when typing.</p>
 <Block value={'forge --version\nforge --help\nforge --json status'}/>
 {found.map(x=><Link className="docline" key={x.name} to={url(x)}><code>forge {x.name}</code><span>{x.desc}</span></Link>)}</>:<>
 {architecture&&<Flow/>}
 <Markdown skipHtml components={{pre:({children})=><Block value={String(children.props.children).trimEnd()}/>}}>{g.body}</Markdown>
 <Link className="docnext" to={next?dest(next):'/cli-setup?guide=commands'}>{next?.title||'Command reference'} <ArrowRight size={17}/></Link></>}
 </article></div>
}
