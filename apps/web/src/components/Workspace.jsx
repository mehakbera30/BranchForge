import { useState, useLayoutEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, apiRequest } from '../services/apiClient.js';
import { useWorkspaceStore } from '../stores/useWorkspaceStore.js';
import { Bell, Pin, Star, GitPullRequest, GitCommitHorizontal, Activity } from 'lucide-react';

export function Avatar({user,size=32}) {
  const style={width:size,height:size,fontSize:size*.4};
  return user?.avatar ? <img className="bf-avatar" alt="" style={style} src={user.avatar}/> :
    <span className="bf-avatar" style={style}>{user?.username?.slice(0,1).toUpperCase()}</span>;
}
export function useProfile(name) {
  return useQuery({queryKey:['profile',name],queryFn:()=>apiRequest('/profiles/'+encodeURIComponent(name)),enabled:Boolean(name),retry:false});
}
export function AccountMenu({auth,logout}) {
  const client=useQueryClient();
  const name=auth.user.username;
  const profile=useProfile(name);
  const [open,setOpen]=useState('');
  const notices=useQuery({queryKey:['notifications'],queryFn:()=>apiRequest('/notifications'),enabled:Boolean(auth.accessToken),refetchInterval:60000});
  const items=notices.data?.notifications || [];
  const read=useMutation({mutationFn:id=>apiRequest('/notifications/'+id+'/read',{method:'POST'}),onSuccess:()=>client.invalidateQueries({queryKey:['notifications']})});
  function toggle(key){setOpen(open===key?'':key);}
  return <div className="flex items-center gap-2" onKeyDown={e=>{if(e.key==='Escape')setOpen('');}}>
    <button aria-label="Notifications" className="relative p-1" onClick={()=>toggle('notifications')}><Bell size={17}/>{items.some(n=>!n.readAt)&&<i className="absolute top-0 right-0 size-2 rounded-full bg-teal-400"/>}</button>
    <button aria-label="Account menu" onClick={()=>toggle('profile')}><Avatar user={profile.data?.profile || auth.user} size={28}/></button>
    {open && <><button className="fixed inset-0 z-40" aria-label="Close menu" onClick={()=>setOpen('')}/>
    <div className="panel10 bf-menu">
      {open==='profile'?<>
        <strong>@{name}</strong>
        <Link to={'/u/'+name} onClick={()=>setOpen('')}>View profile</Link>
        <Link to="/settings" onClick={()=>setOpen('')}>Account settings</Link>
        <button onClick={logout}>Sign out</button>
      </>:<>
        <strong>Notifications</strong>
        {notices.isError ? <p>Unable to load notifications.</p> : !items.length && <p>You’re all caught up.</p>}
        {items.map(n=><Link className={n.readAt?'muted11':'link10'} key={n.id} to={n.link?.startsWith('/repo/')?n.link:'/dashboard'} onClick={()=>{if(!n.readAt)read.mutate(n.id);setOpen('');}}>{n.title}</Link>)}
      </>}
    </div></>}
  </div>;
}
export function Heatmap({activity}) {
  const viewport=useRef(null);
  useLayoutEffect(()=>{
    const element=viewport.current;
    const observer=new ResizeObserver(()=>{element.scrollLeft=element.scrollWidth;});
    observer.observe(element);
    return ()=>observer.disconnect();
  },[]);
  const now=new Date();
  const last=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate());
  const dates=Array.from({length:365},(_,i)=>new Date(last-(364-i)*86400000));
  const cells=dates.map(d=>{const key=d.toISOString().slice(0,10);return {key,count:activity.days[key] || 0};});
  return <section className="panel10">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2>Contribution history</h2><small className="muted11">{cells.reduce((n,c)=>n+c.count,0)} actions · 365 days · UTC</small></div>
    <div className="overflow-auto" ref={viewport}>
      <div style={{minWidth:600}}>
      <div className="mt-4 flex justify-between text-[var(--bf-text-muted)] text-xs">
        {Array.from({length:12},(_,i)=><span key={i}>{new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-11+i,1)).toLocaleString('en',{month:'short',timeZone:'UTC'})}</span>)}
      </div>
      <div className="bf-heat"  style={{'--weeks':Math.ceil((365+dates[0].getUTCDay())/7)}}>
      {cells.map(({key,count},i)=><span key={key} title={key+' · '+count+' actions'} style={{gridRow:i===0?dates[0].getUTCDay()+1:undefined,background:count?'var(--bf-accent)':'var(--bf-border)',opacity:count?Math.min(1,.32+count*.14):.63}}/>)}
    </div></div></div>
    <div className="heat-footer"><span>Pushes, repository changes and pull requests.</span><span>Less {[0,.35,.55,.8,1].map(n=><i key={n} style={{background:n?'var(--bf-accent)':'var(--bf-border)',opacity:n||.65}}/>)} More</span>{activity.limited?' Latest 5,000 events shown.':''}</div>
  </section>;
}
export function Feed({activity}) {
  return <section className="panel10"><h2><Activity size={16}/> Recent activity</h2>
    {!activity.recent.length && <p className="muted11 mt-3">Activity will appear after your first project change.</p>}
    {activity.recent.slice(0,6).map((e,i)=><Link className="bf-row" key={i} to={'/repo/'+e.repo}><span>{({'sync.push':'Pushed a branch','pull_request.opened':'Opened a pull request','pull_request.merged':'Merged a pull request','repository.created':'Created repository','repository.updated':'Updated repository','member.updated':'Updated collaborator','member.removed':'Removed collaborator'})[e.action] || e.action.replaceAll('_',' ').replaceAll('.',' · ')}<small>{e.repo} {e.ref?.replace('refs/heads/','')}</small></span><small>{new Date(e.date).toLocaleDateString()}</small></Link>)}
  </section>;
}
export function Overview() {
  const summary=useQuery({queryKey:['workspace-summary'],queryFn:()=>apiRequest('/workspace'),refetchInterval:60000});
  const visible=useQuery({queryKey:['repos','saved'],queryFn:api.listRepos});
  if(summary.isError)return <p role="alert">{summary.error.message}</p>;
  if(!summary.data)return <p>Loading activity…</p>;
  const {commits,pulls,activity}=summary.data;
  const saved=(visible.data?.repositories || []).filter(r=>r.starred || r.bookmarked);
  return <>
    <Heatmap activity={activity}/>
    <div className="bf-columns">
      <section className="panel10"><h2><GitCommitHorizontal size={17}/> Recent commits</h2>
      {!commits.length && <p className="muted11 mt-3">Push a branch to see its commits here.</p>}
      {commits.map(c=><Link className="bf-row" key={c.repo+c.hash} to={'/repo/'+c.repo+'?tab=commits'}><span>{c.title}<small>{c.repo} · {new Date(c.date).toLocaleDateString()}</small></span><code>{c.hash.slice(0,7)}</code></Link>)}</section>
      <section className="panel10"><h2><GitPullRequest size={16}/> Open pull requests · {pulls.length}</h2>
        {!pulls.length && <p className="muted11 mt-3">No open pull requests.</p>}
        {pulls.slice(0,5).map(p=><Link key={p.repo+p.number} className="bf-row" to={'/repo/'+p.repo+'?tab=pulls&pr='+p.number}>{p.title}<small>{p.repo} #{p.number}</small></Link>)}
      </section>
      <Feed activity={activity}/>
      <section className="panel10"><h2><Pin size={16}/> Pinned and starred</h2>
        {!saved.length && <p className="muted11 mt-3">Pin or star a repository to keep it here.</p>}
        {saved.map(r=><Link className="bf-row" key={r.id} to={'/repo/'+r.fullName}>{r.fullName}<span className="flex gap-1">{r.bookmarked&&<Pin size={14}/>}{r.starred&&<Star size={14}/>}</span></Link>)}
      </section>
    </div>
  </>;
}

export function PinButton({repo}) {
  const client=useQueryClient();
  const auth=useWorkspaceStore(s=>s.auth);
  const pin=useMutation({mutationFn:()=>apiRequest('/repos/'+repo.fullName+'/bookmark',{method:'POST'}),onSuccess:()=>{
    for(const key of ['repo','repos']) client.invalidateQueries({queryKey:[key]});
  }});
  if(!auth.accessToken)return null;
  return <button className="field10 inline-flex items-center gap-2 text-xs" aria-pressed={repo.bookmarked} disabled={pin.isPending} onClick={()=>pin.mutate()}><Pin size={14}/>{pin.isError?'Retry pin':repo.bookmarked?'Unpin':'Pin'}</button>;
}
