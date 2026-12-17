import {useState,useEffect} from 'react';
import {useMutation,useQuery} from '@tanstack/react-query';
import {apiRequest} from '../services/apiClient.js';
import {Download} from 'lucide-react';
import {Feed} from './Workspace.jsx';

const colors=['#2dd4bf','#818cf8','#f4ba60','#f78aa0','#60a5fa','#a3e635','#a1a1aa'];
export function RepositoryTools({repo,revision}) {
  const base='/repos/'+repo;
  const ref='?ref='+encodeURIComponent(revision);
  const stats=useQuery({queryKey:['language',repo,revision],queryFn:()=>apiRequest(base+'/languages'+ref),retry:false});
  const events=useQuery({queryKey:['history',repo],queryFn:()=>apiRequest(base+'/activity')});
  const zip=useMutation({mutationFn:()=>apiRequest(base+'/archive'+ref,{binary:true}),onSuccess:blob=>{
    const link=document.createElement('a');
    link.href=URL.createObjectURL(blob);
    link.download=repo.split('/')[1]+'.zip';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }});
  const entries=Object.entries(stats.data?.languages || {}).sort((a,b)=>b[1]-a[1]);
  return <section className="panel10 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2>Languages by file count</h2>
      <button className="field10 flex items-center gap-2" disabled={zip.isPending} onClick={()=>zip.mutate()}><Download size={15}/>{zip.isPending?'Preparing…':'Download ZIP'}</button>
    </div>
    {stats.error && <p>{stats.error.message}</p>}
    {zip.error && <p role="alert">{zip.error.message}</p>}
    <div className="flex h-2 overflow-hidden rounded-full">{entries.map(([k,n],i)=><span key={k} style={{flex:n,background:colors[i%colors.length]}}/>)}</div>
    <div className="flex flex-wrap gap-4 text-xs">{entries.map(([k,n],i)=><span key={k}><b style={{color:colors[i%colors.length]}}>● </b>{k} · {n}</span>)}</div>
    {events.data&&<details><summary className="cursor-pointer">Repository activity</summary><Feed activity={events.data}/></details>}
  </section>;
}
function relative(base,href){
  if(!href || /^([a-z]+:|\/\/|#)/i.test(href))return null;
  try{
    const path=href.startsWith('/')?[]:base.split('/').filter(Boolean);
    for(const part of decodeURIComponent(href.split(/[?#]/)[0]).split('/')){
      if(!part||part==='.')continue;
      if(part==='..'){if(!path.length)return null;path.pop();}
      else path.push(part);
    }
    return path.join('/');
  }catch{return null;}
}
export function ReadmeImage({repo,revision,base,src,alt}) {
  const path=relative(base,src);
  const [url,setUrl]=useState('');
  const image=useQuery({queryKey:['image',repo,revision,path],enabled:Boolean(path),retry:false,
    queryFn:()=>apiRequest('/repos/'+repo+'/blob?image=1&ref='+encodeURIComponent(revision)+'&path='+encodeURIComponent(path),{binary:true})});
  useEffect(()=>{
    if(!image.data)return;
    const u=URL.createObjectURL(image.data);
    setUrl(u);
    return ()=>URL.revokeObjectURL(u);
  },[image.data]);
  const source=/^https:\/\//i.test(src || '')?src:url;
  return source?<img loading="lazy" referrerPolicy="no-referrer" src={source} alt={alt||''}/>:<span>{alt}</span>;
}
export function ReadmeLink({href,base,open,children}){
  if(/^https?:\/\//i.test(href||''))return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
  const path=relative(base,href);
  return path===null?<span>{children}</span>:<button className="link10" onClick={()=>open(path)}>{children}</button>;
}
