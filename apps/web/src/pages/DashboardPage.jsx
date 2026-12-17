import { WorkspaceHome } from './WorkspaceHome.jsx';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useOutletContext } from 'react-router-dom';
import { FolderGit2, Star } from 'lucide-react';
import { api } from '../services/apiClient.js';
import { useWorkspaceStore } from '../stores/useWorkspaceStore.js';
import { lazy, Suspense } from 'react';

const PullRequestsPage = lazy(() => import('./PullRequestsPage.jsx').then(m => ({default:m.PullRequestsPage})));

export function DashboardPage({ reviews = false }) {
  const { openCreateRepo } = useOutletContext();
  const { user, accessToken } = useWorkspaceStore(s => s.auth);
  const browse = useLocation().pathname === '/repositories';
  const guest = import.meta.env.VITE_BF_PREVIEW === 'true' && !user;
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('All');
  const [choice, setChoice] = useState('');
  const query = useQuery({
    queryKey: ['repos', user?.id, browse ? 'visible' : 'workspace'],
    queryFn: browse || guest ? api.listRepos : api.workspace,
    enabled: user ? Boolean(accessToken) : browse || guest,
    retry: false
  });

  if (!browse && !user && !guest) return <div className="panel10"><Link className="link10" to="/auth">Sign in</Link> to open your workspace.</div>;
  if (query.isError) return <div className="panel10" role="alert">{query.error.message} <button className="link10" onClick={() => query.refetch()}>Retry</button></div>;
  if (query.isPending) return <p role="status">Loading repositories…</p>;
  const repos = query.data.repositories;
  if(!browse && !reviews) return <WorkspaceHome guest={guest} user={user} repos={repos}/>;
  const owned = repos.filter(r => r.ownerId === user?.id);
  const selected = repos.find(r => r.id === choice) || owned[0] || repos[0];
  const results = repos.filter(r => (filter === 'All' || r.visibility === filter.toLowerCase()) &&
    [r.fullName, r.description, ...r.topics].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  return <main className="mx-auto max-w-5xl space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-xl font-semibold">{reviews ? 'Pull requests' : browse ? 'Repositories' : (user.displayName || user.username) + '’s workspace'}</h1>
      <p className="mt-1 text-xs text-[var(--bf-text-muted)]">{browse ? 'Public repositories and projects you can access' : guest ? 'Review public repository changes' : owned.length + ' owned · ' + (repos.length - owned.length) + ' shared with you'}</p></div>
      {user && <button className="primary10" onClick={openCreateRepo}>+ New repository</button>}
    </header>
    {!repos.length ? <section className="panel10 text-center"><h2 className="font-semibold">{reviews ? 'No projects available for review' : 'No repositories yet'}</h2>
      <p className="my-3">{user ? 'Create a repository or ask a teammate to add you as a collaborator.' : 'No public projects are available.'}</p>
      {!browse && <Link className="link10" to="/repositories">Browse public projects →</Link>}</section>
    : reviews ? <>
      <label className="block text-sm">Repository <select className="field10" value={selected.id} onChange={e => setChoice(e.target.value)}>
        {repos.map(r => <option key={r.id} value={r.id}>{r.fullName}</option>)}</select></label>
      <Suspense fallback={<p>Loading reviews…</p>}><PullRequestsPage key={selected.id} owner={selected.ownerUsername} repo={selected.name} defaultBranch={selected.defaultBranch}/></Suspense>
    </> : <section className="panel10">
      <div className="flex flex-wrap gap-3">
        <input aria-label="Search repositories" className="field10 min-w-0 flex-1" type="search" placeholder="Search by name, description or topic" value={search} onChange={e => setSearch(e.target.value)}/>
        <select className="field10" aria-label="Visibility" value={filter} onChange={e => setFilter(e.target.value)}>
          {['All','Public','Private'].map(v => <option key={v}>{v}</option>)}</select>
      </div>
      {!results.length && <p className="py-6">No matches. <button className="link10" onClick={() => {setFilter('All'); setSearch('');}}>Clear filters</button></p>}
      {results.map(r => <article key={r.id} className="mt-4 border-t border-[var(--bf-border)] pt-4">
        <div className="flex flex-wrap items-center gap-3"><FolderGit2 size={17}/><Link className="link10 break-all font-semibold" to={'/repo/' + r.fullName}>{r.fullName}</Link>
        <span className="rounded-full border border-[var(--bf-border)] px-2 text-xs">{r.visibility}</span>
        <span className="ml-auto inline-flex items-center gap-1"><Star size={14}/>{r.starCount}</span></div>
        {r.description && <p className="mt-2 break-words">{r.description}</p>}
        <p className="mt-2 text-xs text-[var(--bf-text-muted)]">{r.defaultBranch} · {r.objectCount} objects {r.updatedAt && ' · Updated ' + new Date(r.updatedAt).toLocaleString()}</p>
      </article>)}
    </section>}
  </main>;
}
