import {useState} from 'react';
import {Link,useOutletContext} from 'react-router-dom';
import {useQuery} from '@tanstack/react-query';
import {BookOpen, GitBranch, GitCommitHorizontal, GitPullRequest, Users, Star, Pin, ArrowUpRight, Search, Plus, CalendarDays, Network, Lock, Globe2} from 'lucide-react';
import {useProfile, Heatmap, Feed} from '../components/Workspace.jsx';
import {api,apiRequest} from '../services/apiClient.js';

function Portrait({user}){
  if(user.avatar)return <img className="portrait" alt="" src={user.avatar}/>;
  return <div className="portrait" aria-hidden="true">
    <svg viewBox="0 0 160 160" fill="none">
      <defs><linearGradient id="portrait" x2="1" y2="1"><stop stopColor="#0b304c"/><stop offset=".57" stopColor="#18608b"/><stop offset="1" stopColor="#59bdef"/></linearGradient></defs>
      <rect width="160" height="160" fill="url(#portrait)"/>
      <path d="M-5 98L57 36L133 112L175 70V170H-5Z" fill="#ffffff" opacity=".12"/>
      <path d="M-10 64L48 122L156 14L174 32V160H-10Z" fill="#bfafff" opacity=".23"/>
      <path d="M-8 124L39 77L99 137L169 67V170H-8Z" fill="#1f165d" opacity=".27"/>
      <text x="80" y="106" textAnchor="middle" fontSize="74" fontWeight="700" fill="white">{user.username[0].toUpperCase()}</text>
    </svg>
  </div>;
}

export function WorkspaceHome({guest,user,repos}){
  const {openCreateRepo}=useOutletContext();
  const [search,setSearch]=useState('');
  const name=guest?'mehakbera30':user.username;
  const profile=useProfile(name);
  const info=profile.data?.profile || user || {username:name,displayName:name};
  const summary=useQuery({queryKey:['workspace-summary'],queryFn:()=>apiRequest('/workspace'),enabled:!guest,refetchInterval:60000});
  const saved=useQuery({queryKey:['repos','saved'],queryFn:api.listRepos,enabled:!guest});
  const first=repos.find(r=>r.bookmarked)||repos[0];
  const commits=useQuery({queryKey:['visitor-commits',first?.fullName],queryFn:()=>api.listCommits(first.ownerUsername,first.name,first.defaultBranch,true),enabled:guest&&!!first});
  const pulls=useQuery({queryKey:['visitor-pulls',first?.fullName],queryFn:()=>api.listPullRequests(first.ownerUsername,first.name),enabled:guest&&!!first});
  const data=guest?profile.data:summary.data;
  const recent=guest?(commits.data?.commits||[]).map(c=>({title:c.message.split('\n')[0],repo:first.fullName,hash:c.hash,date:c.timestamp})):data?.commits||[];
  const open=guest?(pulls.data?.pullRequests||[]).filter(p=>p.status==='open').map(p=>({...p,repo:first.fullName})):data?.pulls||[];
  const matched=repos.filter(r=>r.fullName.toLowerCase().includes(search.trim().toLowerCase()));
  const favorites=(saved.data?.repositories||[]).filter(r=>r.bookmarked||r.starred);
  return <div className="forge-home">
    <aside className="profile-column">
      <div className="identity">
        <Link to={'/u/'+name} aria-label="Open profile"><Portrait user={info}/></Link>
        <div><h1>{info.displayName}</h1><Link className="handle" to={'/u/'+name}>@{name}</Link></div>
      </div>
      {info.bio&&<p>{info.bio}</p>}
      <Link className="quiet-btn" to={guest?'/u/'+name:'/settings'}>{guest?'View profile':'Edit profile'}</Link>
      <Link className="social-row" to={'/u/'+name}><Users size={16}/><b>{profile.data?.followers.length||0}</b> followers · <b>{profile.data?.following.length||0}</b> following</Link>
      <div className="rail-section">
        <h2>Repositories <span className="count">{repos.length}</span>{!guest&&<button aria-label="Create repository" onClick={openCreateRepo}><Plus size={17}/></button>}</h2>
        <label className="repo-search"><Search size={15}/><input aria-label="Find a repository" placeholder="Find a repository…" value={search} onChange={e=>setSearch(e.target.value)}/></label>
        {matched.slice(0,6).map(r=><Link key={r.id} className="rail-link" to={'/repo/'+r.fullName}><BookOpen size={15}/>{r.name}{r.visibility==='private'&&<Lock size={13}/>}</Link>)}
        {!matched.length&&<p className="muted11">{search?'No matching projects.':'No repositories yet.'}</p>}
        <Link className="link10" to="/repositories">Browse all repositories →</Link>
      </div>
      {!guest&&<div className="rail-section"><h2>Saved</h2>{favorites.map(r=><Link key={r.id} className="rail-link" to={'/repo/'+r.fullName}>{r.bookmarked?<Pin size={15}/>:<Star size={15}/>}{r.fullName}</Link>)}{!favorites.length&&<p className="muted11">Star or pin a project to save it here.</p>}</div>}
    </aside>
    <div className="overview-body">
      <div className="overview-title"><h1>{guest?'Overview':'My workspace'}</h1>{guest?<span className="status-pill"><Globe2 size={14}/> Public preview</span>:<button className="primary10" onClick={openCreateRepo}>+ New repository</button>}</div>
      {first?<section className="project-card">
        <div className="project-heading"><BookOpen size={19}/><Link to={'/repo/'+first.fullName}>{first.name}</Link><span className="visibility">{first.visibility}</span><Link className="project-arrow" aria-label="Open repository" to={'/repo/'+first.fullName}><ArrowUpRight size={19}/></Link></div>
        {first.description&&<p>{first.description}</p>}
        <div className="repo-shortcuts">
          <Link to={'/repo/'+first.fullName}><GitBranch size={15}/>{first.defaultBranch}</Link>
          <Link to={'/repo/'+first.fullName+'?tab=graph'}><Network size={15}/>Commit graph</Link>
          <Link to={'/repo/'+first.fullName+'?tab=pulls'}><GitPullRequest size={15}/>Pull requests</Link>
          <span><Star size={15}/>{first.starCount}</span>
        </div>
      </section>:<section className="panel10"><h2>Start your first repository</h2><p className="muted11 mt-2">Create a project above or ask a teammate to invite you.</p></section>}
      {data?.activity && <Heatmap activity={data.activity}/>}
      {(profile.isError||summary.isError||commits.isError||pulls.isError)&&<p role="alert">Some workspace data could not be loaded. Refresh to try again.</p>}
      <div className="bf-columns">
        <section className="panel10"><h2><GitCommitHorizontal size={17}/> Recent commits</h2>
          {recent.slice(0,4).map(c=><Link key={c.repo+c.hash} className="bf-row" to={'/repo/'+c.repo+'?tab=commits'}><span>{c.title}<small>{c.repo} · {new Date(c.date).toLocaleDateString()}</small></span><code>{c.hash.slice(0,7)}</code></Link>)}
          {!recent.length&&<p className="muted11 mt-3">Commits appear here after a push.</p>}
        </section>
        <section className="panel10"><h2><GitPullRequest size={16}/> Open pull requests <span className="count">{open.length}</span></h2>
          {open.slice(0,4).map(p=><Link key={p.repo+p.number} className="bf-row" to={'/repo/'+p.repo+'?tab=pulls&pr='+p.number}><span>{p.title}<small>{p.repo} · #{p.number}</small></span><ArrowUpRight size={16}/></Link>)}
          {!open.length&&<p className="muted11 mt-3">No open pull requests.</p>}
        </section>
      </div>
      {data?.activity&&<Feed activity={data.activity}/>}
    </div>
  </div>;
}
