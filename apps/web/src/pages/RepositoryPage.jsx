import {Explorer,History} from '../components/Workbench.jsx';
import {ReadmeLink,ReadmeImage,RepositoryTools} from '../components/RepositoryTools.jsx';
import {PinButton} from '../components/Workspace.jsx';
import {Link} from 'react-router-dom';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import {
  BarChart3,
  FileCode2,
  Folder,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Network,
  Settings,
  Star,
  Terminal
} from 'lucide-react';
import { CopyButton } from '../components/CopyButton.jsx';
import { CommitGraph } from '../features/commitGraph/CommitGraph.jsx';
import { InsightsPage } from './InsightsPage.jsx';
import { lazy, Suspense } from 'react';
import { api } from '../services/apiClient.js';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { RepositorySettings } from './RepositorySettings.jsx';
import { useWorkspaceStore } from '../stores/useWorkspaceStore.js';

const PullRequestsPage = lazy(() => import('./PullRequestsPage.jsx').then(m => ({default:m.PullRequestsPage})));

export function RepositoryPage() {
  const {owner,repo} = useParams();
  return <RepositoryView key={owner+'/'+repo}/>;
}

function RepositoryView() {
  const { owner, repo } = useParams();
  const queryClient = useQueryClient();
  const openInspector = useWorkspaceStore((s) => s.openInspector);
  const auth = useWorkspaceStore((s) => s.auth);

  const [tab, setTab] = useState(()=>{ const t=new URLSearchParams(window.location.search).get('tab'); return ['code','commits','pulls','graph'].includes(t)?t:'commits'; }); // 'code' | 'commits' | 'branches'
  const [chosenRef, setSelectedRef] = useState('');
  const [currentPath, setCurrentPath] = useState('');
  const [selectedFilePath, setSelectedFilePath] = useState(null);

  const repoQuery = useQuery({
    queryKey: ['repo', owner, repo],
    queryFn: () => api.getRepo(owner, repo),
    enabled: !auth.user || Boolean(auth.accessToken),
    retry: false
  });

  const selectedRef = chosenRef || repoQuery.data?.repository?.defaultBranch || 'main';
  const branchesQuery = useQuery({
    queryKey: ['branches', owner, repo],
    queryFn: () => api.listBranches(owner, repo),
    enabled: Boolean(repoQuery.data),
    retry: false
  });

  const treeQuery = useQuery({
    queryKey: ['tree', owner, repo, selectedRef, currentPath],
    queryFn: () => api.getTree(owner, repo, selectedRef, currentPath),
    enabled: tab === 'code' && Boolean(repoQuery.data),
    retry: false
  });

  const blobQuery = useQuery({
    queryKey: ['blob', owner, repo, selectedRef, selectedFilePath],
    queryFn: () => api.getBlob(owner, repo, selectedRef, selectedFilePath),
    enabled: Boolean(selectedFilePath) && Boolean(repoQuery.data),
    retry: false
  });

  const commitsQuery = useQuery({
    queryKey: ['commits', owner, repo, selectedRef],
    queryFn: () => api.listCommits(owner, repo, selectedRef),
    enabled: ['commits','insights'].includes(tab) && Boolean(repoQuery.data),
    retry: false
  });

  const allCommitsQuery = useQuery({
    queryKey: ['commits-all', owner, repo],
    queryFn: () => api.listCommits(owner, repo, selectedRef, true),
    enabled: ['graph','commits'].includes(tab) && Boolean(repoQuery.data),
    retry: false
  });

  const starMutation = useMutation({
    mutationFn: () => api.toggleStar(owner, repo),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['repo', owner, repo] });
      queryClient.invalidateQueries({queryKey:['repos']});
    }
  });

  const activeRepo = repoQuery.data?.repository;
  const base = import.meta.env.VITE_CLONE_URL || import.meta.env.VITE_API_URL ||
    (import.meta.env.DEV ? 'http://localhost:4000' : window.location.origin);
  const cloneUrl = new URL(base, window.location.origin).origin + '/' + owner + '/' + repo;
  const cloneCmd = `forge clone ${cloneUrl}`;

  if (repoQuery.isPending) {
    return (
      <div className="mx-auto max-w-6xl space-y-3">
        <div className="h-10 animate-pulse rounded bg-[var(--bf-surface)]" />
        <div className="h-64 animate-pulse rounded bg-[var(--bf-surface)]" />
      </div>
    );
  }

  if (repoQuery.isError) {
    return (
      <div className="mx-auto max-w-3xl rounded-md border border-[var(--bf-danger)]/40 bg-[var(--bf-surface)] p-6">
        <h1 className="text-base font-semibold text-[var(--bf-danger)]">Unable to load repository</h1>
        <p className="mt-1 text-xs text-[var(--bf-text-muted)]">{repoQuery.error.message}</p>
      </div>
    );
  }

  const branches = branchesQuery.data?.branches || [];
  const treeEntries = treeQuery.data?.entries || [];
  const commits = commitsQuery.data?.commits || [];
  const graphCommits = allCommitsQuery.data?.commits || [];
  const readme = treeQuery.data?.readme;
  const tip = treeQuery.data?.commit;
  const viewedFileContent = blobQuery.data?.binary
      ? `[Binary file: ${blobQuery.data.byteLength} bytes]`
      : blobQuery.data?.content || '';

  return (
    <div className="wb-shell">
      <Explorer owner={owner} repo={repo} branch={selectedRef} user={auth.user} open={path=>{setCurrentPath(path.split('/').slice(0,-1).join('/'));setSelectedFilePath(path);setTab('code')}}/>
      <div className="repo-view space-y-4">
      {/* Repo Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--bf-border)] pb-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="repo-name">
              <Link className="link10" to={'/u/'+owner}>{owner}</Link> / {activeRepo?.name || repo}
            </h1>
            <span className="rounded border border-[var(--bf-border)] px-2 py-0.5 text-[11px] capitalize text-[var(--bf-text-muted)]">
              {activeRepo?.visibility || 'public'}
            </span>
          </div>
          {activeRepo?.description && (
            <p className="text-xs text-[var(--bf-text-muted)]">{activeRepo.description}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <PinButton repo={activeRepo}/>
          <button
            type="button"
            disabled={!auth.accessToken || starMutation.isPending}
            onClick={() => starMutation.mutate()}
            title={'Toggle star'}
            className="inline-flex items-center gap-1.5 rounded border border-[var(--bf-border)] bg-[var(--bf-surface)] px-2.5 py-1 text-xs hover:border-[var(--bf-accent)] disabled:opacity-60"
          >
            <Star
              className={`h-3.5 w-3.5 ${activeRepo?.starred ? 'fill-[var(--bf-warning)] text-[var(--bf-warning)]' : ''}`}
            />
            <span>{activeRepo?.starred?'Starred':'Star'} · {activeRepo?.starCount ?? 0}</span>
          </button>
          <details className="clone-menu">
            <summary className="primary10">&lt; &gt; Code ▾</summary>
            <div className="panel10">
              <h2>Clone with Forge CLI</h2>
              <div className="field10 flex items-center justify-between gap-2 my-3">
                <code className="break-all text-xs">{cloneCmd}</code>
                <CopyButton text={cloneCmd} label="Copy clone command"/>
              </div>
              <Link className="link10" to="/cli-setup">Set up the CLI →</Link>
            </div>
          </details>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 border-b border-[var(--bf-border)]">
          {[
            { id: 'commits', label: 'Commits', icon: GitCommitHorizontal },
            { id: 'code', label: 'Files', icon: FileCode2 },
            { id: 'graph', label: 'Commit Graph', icon: Network },
            { id: 'pulls', label: 'Pull Requests', icon: GitPullRequest },
            { id: 'insights', label: 'Insights', icon: BarChart3 },
            { id: 'branches', label: 'Branches', icon: GitBranch },
            ...(['owner','administrator'].includes(activeRepo?.role) ? [{id:'settings',label:'Settings',icon:Settings}] : [])
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active} onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors duration-150 ${
                  active
                    ? 'border-[var(--bf-accent)] text-[var(--bf-accent)]'
                    : 'border-transparent text-[var(--bf-text-muted)] hover:text-[var(--bf-text)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <label htmlFor="branch-select" className="text-[var(--bf-text-muted)]">
            Branch:
          </label>
          <select
            id="branch-select"
            value={selectedRef}
            onChange={(e) => {
              setSelectedRef(e.target.value);
              setCurrentPath('');
              setSelectedFilePath(null);
            }}
            className="rounded border border-[var(--bf-border)] bg-[var(--bf-surface)] px-2 py-1 font-mono text-xs text-[var(--bf-text)]"
          >
            {branches.length === 0 ? (
              <option value={selectedRef}>{selectedRef}</option>
            ) : (
              branches.map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name}
                </option>
              ))
            )}
            {/^[a-f0-9]{64}$/.test(selectedRef) && (
              <option value={selectedRef}>commit:{selectedRef.slice(0, 7)}</option>
            )}
          </select>
        </div>
      </div>

      {/* CODE TAB */}
      {tab === 'settings' && ['owner','administrator'].includes(activeRepo?.role) && <RepositorySettings repository={activeRepo}/>}
      {tab === 'code' && (
        <div className={tip && !currentPath && !selectedFilePath ? 'code-columns' : ''}>
          <div className="min-w-0 space-y-4">
          {tip && <p className="panel10 break-words"><strong>{tip.message.split('\n')[0]}</strong> · {tip.author} · {new Date(tip.timestamp).toLocaleString()} · <code>{tip.shortHash}</code></p>}
          {currentPath && (
            <div className="flex items-center gap-1.5 font-mono text-xs text-[var(--bf-text-muted)]">
              <button
                type="button"
                onClick={() => {
                  setCurrentPath('');
                  setSelectedFilePath(null);
                }}
                className="text-[var(--bf-accent)] hover:underline"
              >
                root
              </button>
              <span>/</span>
              <span>{currentPath}</span>
            </div>
          )}

          {treeQuery.isError || (selectedFilePath && blobQuery.isError) ? <p role="alert">{(treeQuery.error || blobQuery.error).message}</p>
          : treeQuery.isPending || (selectedFilePath && blobQuery.isPending) ? <p>Loading files…</p>
          : selectedFilePath ? (
            <div className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)]">
              <div className="flex items-center justify-between border-b border-[var(--bf-border)] px-4 py-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedFilePath(null)}
                    className="rounded border border-[var(--bf-border)] px-2 py-0.5 text-xs hover:bg-[var(--bf-elevated)]"
                  >
                    Back
                  </button>
                  <span className="font-mono text-xs">{selectedFilePath}</span>
                </div>
                <CopyButton text={viewedFileContent} label={`Copy contents of ${selectedFilePath}`} />
              </div>
              <pre className="overflow-x-auto p-4 font-mono text-xs leading-relaxed text-[var(--bf-text)]">
                <code>{viewedFileContent}</code>
              </pre>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)]">
              {treeEntries.length === 0 ? (
                <div className="p-8 text-center text-xs text-[var(--bf-text-muted)]">
                  This repository snapshot is empty. Push commits with <code className="font-mono">forge push origin {activeRepo.defaultBranch}</code>.
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[var(--bf-border)] bg-[var(--bf-elevated)] text-[var(--bf-text-muted)]">
                    <tr>
                      <th className="px-4 py-2 font-medium">Name</th>
                      <th className="px-4 py-2 font-medium">Last change</th>
                      <th className="px-4 py-2 font-medium">Updated</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--bf-border)]">
                    {treeEntries.map((entry) => (
                      <tr key={entry.path} className="hover:bg-[var(--bf-elevated)]/60">
                        <td className="px-4 py-2">
                          <button
                            type="button"
                            onClick={() => {
                              if (entry.type === 'tree') {
                                setCurrentPath(entry.path);
                                setSelectedFilePath(null);
                              } else {
                                setSelectedFilePath(entry.path);
                              }
                            }}
                            className="inline-flex items-center gap-2 font-mono hover:text-[var(--bf-accent)] hover:underline"
                          >
                            {entry.type === 'tree' ? (
                              <Folder className="h-3.5 w-3.5 text-[var(--bf-accent-secondary)]" />
                            ) : (
                              <FileCode2 className="h-3.5 w-3.5 text-[var(--bf-text-muted)]" />
                            )}
                            <span>{entry.name}{entry.type === 'tree' ? '/' : ''}</span>
                          </button>
                        </td>
                        <td className="px-4 py-2 font-mono text-[var(--bf-text-muted)]">
                          {entry.subject || 'Earlier history'}
                        </td>
                        <td className="px-4 py-2 text-[var(--bf-text-muted)]">
                          {entry.updated ? new Date(entry.updated).toLocaleDateString() : 'Beyond 250 commits'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {readme && !selectedFilePath && (
            <section className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)]">
              <div className="border-b border-[var(--bf-border)] px-4 py-2 font-mono text-xs font-semibold">
                {readme.name}
              </div>
              <article className="readme">
                <Markdown skipHtml remarkPlugins={[remarkGfm]} components={{
                  img: ({alt,src}) => <ReadmeImage alt={alt} src={src} base={currentPath} repo={activeRepo.fullName} revision={tip.hash}/>,
                  a: ({href,children})=><ReadmeLink href={href} base={currentPath} open={async path=>{
                    if(!path){setCurrentPath('');return;}
                    const parent=path.split('/').slice(0,-1).join('/');
                    try{
                      const result=await api.getTree(owner,repo,tip.hash,parent);
                      const entry=result.entries.find(e=>e.path===path);
                      if(!entry)throw Error();
                      setCurrentPath(entry.type==='tree'?path:parent);
                      setSelectedFilePath(entry.type==='tree'?null:path);
                    } catch {window.alert('Path unavailable at this revision.');}
                  }}>{children}</ReadmeLink>
                }}>{readme.content}</Markdown>
              </article>
            </section>
          )}
          </div>
          {tip && !currentPath && !selectedFilePath && <RepositoryTools repo={activeRepo.fullName} revision={tip.hash}/>}
        </div>
      )}

      {/* COMMITS TAB */}
      {tab === 'commits' && <History defaultBranch={activeRepo.defaultBranch} key={selectedRef} owner={owner} repo={repo} branch={selectedRef} all={allCommitsQuery} single={commitsQuery} browse={hash=>{setSelectedRef(hash);setCurrentPath('');setSelectedFilePath(null);setTab('code')}}/>}

      {/* COMMIT GRAPH TAB */}
      {tab === 'graph' && (
        <CommitGraph
          commits={graphCommits}
          branches={branches}
          owner={owner}
          repo={repo}
         
          onSelectCommit={(commit) => openInspector(commit)}
          onBrowseSnapshot={(commitHash) => {
            setSelectedRef(commitHash);
            setCurrentPath('');
            setSelectedFilePath(null);
            setTab('code');
          }}
        />
      )}

      {/* PULL REQUESTS TAB */}
      {tab === 'pulls' && (
        <Suspense fallback={<p>Loading reviews…</p>}><PullRequestsPage owner={owner} repo={repo} defaultBranch={activeRepo.defaultBranch} /></Suspense>
      )}

      {/* INSIGHTS & TIME MACHINE TAB */}
      {tab === 'insights' && (
        <InsightsPage
          owner={owner}
          repo={repo}
          commits={commits}
         
          onBrowseSnapshot={(commitHash) => {
            setSelectedRef(commitHash);
            setCurrentPath('');
            setSelectedFilePath(null);
            setTab('code');
          }}
          onCompareWithLatest={() => setTab('graph')}
        />
      )}

      {/* BRANCHES TAB */}
      {tab === 'branches' && (
        <div className="divide-y divide-[var(--bf-border)] rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)]">
          {branches.length === 0 ? (
            <div className="p-8 text-center text-xs text-[var(--bf-text-muted)]">No branches pushed yet.</div>
          ) : (
            branches.map((b) => (
              <div key={b.name} className="flex items-center justify-between px-4 py-3 text-xs">
                <div className="flex items-center gap-2">
                  <GitBranch className="h-3.5 w-3.5 text-[var(--bf-accent)]" />
                  <span className="font-mono font-medium">{b.name}</span>
                  {b.isDefault && (
                    <span className="rounded border border-[var(--bf-border)] px-1.5 py-0.5 text-[10px] text-[var(--bf-text-muted)]">
                      default
                    </span>
                  )}
                  {b.isProtected && (
                    <span className="rounded border border-[var(--bf-success)]/40 bg-[var(--bf-success)]/10 px-1.5 py-0.5 text-[10px] text-[var(--bf-success)]">
                      protected
                    </span>
                  )}
                </div>
                <span className="font-mono text-[11px] text-[var(--bf-text-muted)]">
                  {b.shortHash} • {b.subject}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div></div>
  );
}
