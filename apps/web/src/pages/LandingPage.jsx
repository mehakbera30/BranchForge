import {Link} from 'react-router-dom';
import {useQuery} from '@tanstack/react-query';
import {ArrowUpRight,GitBranch,GitMerge,Layers} from 'lucide-react';
import {api} from '../services/apiClient.js';
import {useWorkspaceStore} from '../stores/useWorkspaceStore.js';

export function LandingPage(){
  const {user,accessToken}=useWorkspaceStore(s=>s.auth);
  const projects=useQuery({queryKey:['repos','home'],queryFn:api.listRepos,enabled:!user||!!accessToken});
  const project=projects.data?.repositories?.[0];
  const destination=project?'/repo/'+project.fullName:'/repositories';
  return <div className="bf-home">
    <div className="bf-hero">
      <section>
        <p className="bf-kicker"><GitBranch size={16}/> BRANCHFORGE / VERSION CONTROL</p>
        <h1>Follow the code.<br/><em>See what changed.</em></h1>
        <p className="muted11">Track a project from its first commit to a merged pull request. Inspect how branches diverge, review each change and explore the objects behind every snapshot.</p>
        <div className="flex flex-wrap gap-3 mt-7">
          <Link className="primary10 flex items-center gap-2" to={destination}>{project?'Explore repository':'Browse repositories'}<ArrowUpRight size={16}/></Link>
          <Link className="field10" to={user?'/dashboard':'/cli-setup'}>{user?'My workspace':'Set up the CLI'}</Link>
        </div>
      </section>
      <section className="bf-window">
        <div className="flex items-center justify-between border-b border-[var(--bf-border)] p-4 text-xs"><span>Branching example</span><code className="link10">main ← feature</code></div>
        <svg viewBox="0 0 400 215" role="img" aria-label="A feature branch splits from main, receives two commits, then merges back into main">
          <path d="M30 76H370" stroke="var(--bf-accent)" strokeWidth="3"/>
          <path d="M100 76C140 76 135 155 177 155H245C290 155 284 76 330 76" fill="none" stroke="var(--bf-accent-secondary)" strokeWidth="3"/>
          {[[35,76],[100,76],[213,76],[330,76],[177,155],[245,155]].map(([x,y])=><circle key={x} cx={x} cy={y} r="8" strokeWidth="4" stroke={y===76?'var(--bf-accent)':'var(--bf-accent-secondary)'} fill="var(--bf-surface)"/>)}
          <g fontFamily="monospace" fontSize="12" fill="var(--bf-text)"><text x="25" y="49">main</text><text x="174" y="186">feature</text><text x="312" y="49">merge</text></g>
        </svg>
        <Link className="bf-row px-4" to={destination}><code>{project?.fullName || 'Repository browser'}</code><ArrowUpRight size={16}/></Link>
      </section>
    </div>
    <div className="grid gap-4 md:grid-cols-3">
      {[[GitBranch,'Inspect history','Follow commits and compare revisions.',project?destination+'?tab=graph':destination],[GitMerge,'Review changes','Read diffs and resolve conflicts.',project?destination+'?tab=pulls':destination],[Layers,'Inside the engine','Inspect a trace from the Forge CLI.','/forgelens']].map(([Icon,title,detail,url])=><Link className="panel10" key={title} to={url}><Icon className="link10 mb-5"/><h2>{title}</h2><p className="muted11 mt-1">{detail}</p></Link>)}
    </div>
  </div>;
}
