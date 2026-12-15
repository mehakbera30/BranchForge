import { Suspense, lazy, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  BarChart3,
  FileCode2,
  Folder,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Network,
  RefreshCw,
  Settings,
  Star,
  Terminal,
  Trash2,
  UserPlus
} from 'lucide-react';
import { CopyButton } from '../components/CopyButton.jsx';
import { VirtualList } from '../components/VirtualList.jsx';
import { api } from '../services/apiClient.js';

const CommitGraph = lazy(() =>
  import('../features/commitGraph/CommitGraph.jsx').then((m) => ({ default: m.CommitGraph }))
);
const InsightsPage = lazy(() =>
  import('./InsightsPage.jsx').then((m) => ({ default: m.InsightsPage }))
);
const PullRequestsPage = lazy(() =>
  import('./PullRequestsPage.jsx').then((m) => ({ default: m.PullRequestsPage }))
);
import {
  DEMO_COMMITS,
  DEMO_FILES_CONTENT,
  DEMO_REPOSITORIES,
  DEMO_TREE_ENTRIES
} from '../services/demoData.js';
import { useWorkspaceStore } from '../stores/useWorkspaceStore.js';

export function RepositoryPage({ demoMode = false }) {
  const { owner, repo } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const openInspector = useWorkspaceStore((s) => s.openInspector);
  const auth = useWorkspaceStore((s) => s.auth);
  const exitDemoMode = useWorkspaceStore((s) => s.exitDemoMode);

  const [tab, setTab] = useState('code'); // 'code' | 'commits' | 'graph' | 'pulls' | 'insights' | 'branches' | 'settings'
  const [chosenRef, setSelectedRef] = useState('');
  const [currentPath, setCurrentPath] = useState('');
  const [selectedFilePath, setSelectedFilePath] = useState(null);
  const [collabUsername, setCollabUsername] = useState('');
  const [collabRole, setCollabRole] = useState('contributor');
  const [settingsMsg, setSettingsMsg] = useState('');
  const [settingsErr, setSettingsErr] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const repoQuery = useQuery({
    queryKey: ['repo', owner, repo],
    queryFn: () => api.getRepo(owner, repo),
    enabled: !demoMode,
    retry: false
  });

  const selectedRef = chosenRef || repoQuery.data?.repository?.defaultBranch || 'main';
  const branchesQuery = useQuery({
    queryKey: ['branches', owner, repo],
    queryFn: () => api.listBranches(owner, repo),
    enabled: !demoMode && Boolean(repoQuery.data),
    retry: false
  });

  const treeQuery = useQuery({
    queryKey: ['tree', owner, repo, selectedRef, currentPath],
    queryFn: () => api.getTree(owner, repo, selectedRef, currentPath),
    enabled: !demoMode && tab === 'code' && Boolean(repoQuery.data),
    retry: false
  });

  const blobQuery = useQuery({
    queryKey: ['blob', owner, repo, selectedRef, selectedFilePath],
    queryFn: () => api.getBlob(owner, repo, selectedRef, selectedFilePath),
    enabled: !demoMode && Boolean(selectedFilePath) && Boolean(repoQuery.data),
    retry: false
  });

  const commitsQuery = useQuery({
    queryKey: ['commits', owner, repo, selectedRef],
    queryFn: () => api.listCommits(owner, repo, selectedRef),
    enabled: !demoMode && tab === 'commits' && Boolean(repoQuery.data),
    retry: false
  });

  const allCommitsQuery = useQuery({
    queryKey: ['commits-all', owner, repo],
    queryFn: () => api.listCommits(owner, repo, selectedRef, true),
    enabled: !demoMode && tab === 'graph' && Boolean(repoQuery.data),
    retry: false
  });

  const starMutation = useMutation({
    mutationFn: () => api.toggleStar(owner, repo),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['repo', owner, repo] });
    }
  });

  const membersQuery = useQuery({
    queryKey: ['members', owner, repo],
    queryFn: () => api.listMembers(owner, repo),
    enabled: !demoMode && tab === 'settings' && Boolean(repoQuery.data),
    retry: false
  });

  const addMemberMutation = useMutation({
    mutationFn: () => api.upsertMember(owner, repo, { username: collabUsername, role: collabRole }),
    onSuccess: () => {
      setCollabUsername('');
      setSettingsErr('');
      setSettingsMsg('Collaborator updated.');
      queryClient.invalidateQueries({ queryKey: ['members', owner, repo] });
    },
    onError: (err) => {
      setSettingsMsg('');
      setSettingsErr(err.message);
    }
  });

  const removeMemberMutation = useMutation({
    mutationFn: (username) => api.removeMember(owner, repo, username),
    onSuccess: () => {
      setSettingsErr('');
      setSettingsMsg('Collaborator removed.');
      queryClient.invalidateQueries({ queryKey: ['members', owner, repo] });
    },
    onError: (err) => setSettingsErr(err.message)
  });

  const visibilityMutation = useMutation({
    mutationFn: visibility => api.updateRepo(owner, repo, { visibility }),
    onSuccess: async (_, visibility) => {
      setSettingsErr('');
      await Promise.all(['repo', 'repos', 'global-pulls'].map(key =>
        queryClient.invalidateQueries({ queryKey: [key] })));
      setSettingsMsg(`Repository is now ${visibility}.`);
    },
    onError: error => { setSettingsMsg(''); setSettingsErr(error.message); }
  });

  const deleteRepoMutation = useMutation({
    mutationFn: () => api.deleteRepo(owner, repo),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['repos'] });
      navigate('/dashboard');
    },
    onError: (err) => setSettingsErr(err.message)
  });

  const demoRepo = DEMO_REPOSITORIES.find((r) => r.name.toLowerCase() === repo?.toLowerCase()) || DEMO_REPOSITORIES[0];
  const activeRepo = demoMode ? demoRepo : repoQuery.data?.repository;

  const cloneUrl = `${window.location.origin.replace(':5173', ':4000')}/${owner}/${repo}`;
  const cloneCmd = `forge clone ${cloneUrl}`;

  if (!demoMode && repoQuery.isLoading) {
    return (
      <div className="mx-auto max-w-6xl space-y-3">
        <div className="h-10 animate-pulse rounded bg-[var(--bf-surface)]" />
        <div className="h-64 animate-pulse rounded bg-[var(--bf-surface)]" />
      </div>
    );
  }

  if (!demoMode && repoQuery.isError) {
    return (
      <div className="mx-auto max-w-3xl flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--bf-danger)]/40 bg-[var(--bf-surface)] p-6">
        <div>
          <h1 className="text-base font-semibold text-[var(--bf-danger)]">{[401,403,404].includes(repoQuery.error.status) ? 'Repository unavailable' : 'Unable to load repository'}</h1>
          <p className="mt-1 text-xs text-[var(--bf-text-muted)]">{[401,403,404].includes(repoQuery.error.status)
            ? 'Check the repository URL. For private repositories, sign in with an authorized account or ask the owner to add you as a collaborator.'
            : repoQuery.error.message}</p>
          <p className="mt-3 flex gap-4 text-xs text-[var(--bf-accent)]">
            {!auth.accessToken && <Link to="/auth">Sign in</Link>}
            <Link to="/dashboard">Back to dashboard</Link></p>
        </div>
        <button
          type="button"
          onClick={() => repoQuery.refetch()}
          className="inline-flex items-center gap-1.5 rounded border border-[var(--bf-border)] bg-[var(--bf-elevated)] px-3 py-1.5 text-xs hover:border-[var(--bf-accent)]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  const branches = demoMode
    ? [
        { name: 'main', shortHash: 'b92cf16', isDefault: true, isProtected: true, subject: 'Improve workflow execution' },
        { name: 'feature-editor', shortHash: 'd11fa82', isDefault: false, isProtected: false, subject: 'Add interactive node inspector' }
      ]
    : branchesQuery.data?.branches || [];

  const treeEntries = demoMode ? DEMO_TREE_ENTRIES : treeQuery.data?.entries || [];
  const commits = demoMode ? DEMO_COMMITS : commitsQuery.data?.commits || [];
  const graphCommits = demoMode ? DEMO_COMMITS : allCommitsQuery.data?.commits || [];
  const readme = demoMode
    ? { name: 'README.md', content: DEMO_FILES_CONTENT['README.md'] }
    : treeQuery.data?.readme;

  const viewedFileContent = demoMode
    ? DEMO_FILES_CONTENT[selectedFilePath] || `// Demo preview for ${selectedFilePath}\nexport const demo = true;\n`
    : blobQuery.data?.binary
      ? `[Binary file: ${blobQuery.data.byteLength} bytes]`
      : blobQuery.data?.content || '';

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      {/* Repo Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--bf-border)] pb-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-mono text-base font-semibold">
              {activeRepo?.ownerUsername || owner} / {activeRepo?.name || repo}
            </h1>
            <span className="rounded border border-[var(--bf-border)] px-2 py-0.5 text-[11px] capitalize text-[var(--bf-text-muted)]">
              {activeRepo?.visibility || 'public'}
            </span>
            {demoMode && (
              <>
                <span className="rounded border border-[var(--bf-warning)]/50 bg-[var(--bf-warning)]/10 px-1.5 py-0.5 font-mono text-[10px] text-[var(--bf-warning)]">
                  DEMO SNAPSHOT
                </span>
                <Link
                  to="/dashboard"
                  onClick={() => exitDemoMode()}
                  className="rounded border border-[var(--bf-border)] px-2 py-0.5 text-[11px] text-[var(--bf-text-muted)] hover:text-[var(--bf-text)]"
                >
                  Exit Demo
                </Link>
              </>
            )}
          </div>
          {activeRepo?.description && (
            <p className="text-xs text-[var(--bf-text-muted)]">{activeRepo.description}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded border border-[var(--bf-border)] bg-[var(--bf-surface)] px-2.5 py-1">
            <Terminal className="h-3.5 w-3.5 text-[var(--bf-text-muted)]" aria-hidden="true" />
            <code className="font-mono text-[11px] text-[var(--bf-text)]">{cloneCmd}</code>
            <CopyButton text={cloneCmd} label="Copy clone command" />
          </div>

          <button
            type="button"
            disabled={demoMode || !auth.accessToken || starMutation.isPending}
            onClick={() => starMutation.mutate()}
            title={demoMode ? 'Sign in on live API to star repositories' : 'Toggle star'}
            className="inline-flex items-center gap-1.5 rounded border border-[var(--bf-border)] bg-[var(--bf-surface)] px-2.5 py-1 text-xs hover:border-[var(--bf-accent)] disabled:opacity-60"
          >
            <Star
              className={`h-3.5 w-3.5 ${activeRepo?.starred ? 'fill-[var(--bf-warning)] text-[var(--bf-warning)]' : ''}`}
            />
            <span>{activeRepo?.starCount ?? 0}</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 border-b border-[var(--bf-border)]">
          {[
            { id: 'code', label: 'Code', icon: FileCode2 },
            { id: 'commits', label: 'Commits', icon: GitCommitHorizontal },
            { id: 'graph', label: 'Commit Graph', icon: Network },
            { id: 'pulls', label: 'Pull Requests', icon: GitPullRequest },
            { id: 'insights', label: 'Insights', icon: BarChart3 },
            { id: 'branches', label: 'Branches', icon: GitBranch },
            ...(!demoMode && (activeRepo?.role === 'owner' || activeRepo?.role === 'administrator')
              ? [{ id: 'settings', label: 'Settings', icon: Settings }]
              : [])
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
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
              <option value="main">main</option>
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
      {tab === 'code' && (
        <div className="space-y-4">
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

          {selectedFilePath ? (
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
            <div className="overflow-hidden rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)]">
              {treeEntries.length === 0 ? (
                <div className="p-8 text-center text-xs text-[var(--bf-text-muted)]">
                  This repository snapshot is empty. Push commits with <code className="font-mono">forge push origin main</code>.
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[var(--bf-border)] bg-[var(--bf-elevated)] text-[var(--bf-text-muted)]">
                    <tr>
                      <th className="px-4 py-2 font-medium">Name</th>
                      <th className="px-4 py-2 font-medium">Object / Summary</th>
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
                          {entry.subject || entry.shortHash || entry.hash?.slice(0, 10)}
                        </td>
                        <td className="px-4 py-2 text-[var(--bf-text-muted)]">
                          {entry.updated || entry.mode}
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
              <pre className="whitespace-pre-wrap p-4 font-mono text-xs leading-relaxed text-[var(--bf-text)]">
                {readme.content}
              </pre>
            </section>
          )}
        </div>
      )}

      {/* COMMITS TAB */}
      {tab === 'commits' && (
        <div className="divide-y divide-[var(--bf-border)] rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)]">
          {commits.length === 0 ? (
            <div className="p-8 text-center text-xs text-[var(--bf-text-muted)]">No commits on {selectedRef}.</div>
          ) : (
            <VirtualList
              items={commits}
              rowHeight={56}
              maxHeight={520}
              className="divide-y divide-[var(--bf-border)]"
              renderItem={(c) => (
                <div key={c.hash} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-[var(--bf-elevated)]/60">
                  <div className="space-y-0.5">
                    <button
                      type="button"
                      onClick={() => openInspector(c)}
                      className="text-left text-xs font-medium hover:text-[var(--bf-accent)]"
                    >
                      {c.message.split('\n')[0]}
                    </button>
                    <p className="text-[11px] text-[var(--bf-text-muted)]">
                      {c.author} • {new Date(c.timestamp).toLocaleString()}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {(c.refs || []).map((r) => (
                      <span
                        key={r}
                        className="rounded border border-[var(--bf-accent)]/40 bg-[var(--bf-accent)]/10 px-1.5 py-0.5 font-mono text-[10px] text-[var(--bf-accent)]"
                      >
                        {r}
                      </span>
                    ))}
                    <button
                      type="button"
                      onClick={() => openInspector(c)}
                      className="rounded border border-[var(--bf-border)] bg-[var(--bf-elevated)] px-2 py-0.5 font-mono text-[11px] text-[var(--bf-accent-secondary)] hover:border-[var(--bf-accent)]"
                    >
                      {c.shortHash}
                    </button>
                  </div>
                </div>
              )}
            />
          )}
        </div>
      )}

      {/* COMMIT GRAPH TAB */}
      {tab === 'graph' && (
        <Suspense fallback={<div className="h-64 animate-pulse rounded bg-[var(--bf-surface)]" />}>
          <CommitGraph
            commits={graphCommits}
            branches={branches}
            owner={owner}
            repo={repo}
            demoMode={demoMode}
            onSelectCommit={(commit) => openInspector(commit)}
            onBrowseSnapshot={(commitHash) => {
              setSelectedRef(commitHash);
              setCurrentPath('');
              setSelectedFilePath(null);
              setTab('code');
            }}
          />
        </Suspense>
      )}

      {/* PULL REQUESTS TAB */}
      {tab === 'pulls' && (
        <Suspense fallback={<div className="h-64 animate-pulse rounded bg-[var(--bf-surface)]" />}>
          <PullRequestsPage key={owner + '/' + repo} branches={branches} defaultBranch={activeRepo?.defaultBranch} owner={owner} repo={repo} demoMode={demoMode} />
        </Suspense>
      )}

      {/* INSIGHTS & TIME MACHINE TAB */}
      {tab === 'insights' && (
        <Suspense fallback={<div className="h-64 animate-pulse rounded bg-[var(--bf-surface)]" />}>
          <InsightsPage
            owner={owner}
            repo={repo}
            commits={commits}
            demoMode={demoMode}
            onBrowseSnapshot={(commitHash) => {
              setSelectedRef(commitHash);
              setCurrentPath('');
              setSelectedFilePath(null);
              setTab('code');
            }}
            onCompareWithLatest={() => setTab('graph')}
          />
        </Suspense>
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

      {/* SETTINGS & COLLABORATORS TAB */}
      {tab === 'settings' && !demoMode && (
        <div className="space-y-4">
          {settingsErr && (
            <p className="rounded border border-[var(--bf-danger)]/40 bg-[var(--bf-danger)]/10 px-3 py-2 text-xs text-[var(--bf-danger)]">
              {settingsErr}
            </p>
          )}
          {settingsMsg && (
            <p className="rounded border border-[var(--bf-success)]/40 bg-[var(--bf-success)]/10 px-3 py-2 text-xs text-[var(--bf-success)]">
              {settingsMsg}
            </p>
          )}

          <section className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4 text-xs">
            <div><h2 className="font-semibold">Repository visibility</h2>
              <p className="mt-1 text-[var(--bf-text-muted)]">{activeRepo?.visibility === 'private' ? 'Private · Only collaborators have access.' : 'Public · Anyone can read this repository.'}</p>
            </div>
            <button className="rounded border border-[var(--bf-border)] px-3 py-2" disabled={visibilityMutation.isPending}
              onClick={() => {
                const next = activeRepo.visibility === 'private' ? 'public' : 'private';
                if (window.confirm(next === 'public' ? 'Publish all files and commit history to everyone?' : 'Restrict access to the owner and collaborators?')) visibilityMutation.mutate(next);
              }}>Make {activeRepo?.visibility === 'private' ? 'public' : 'private'}</button>
          </section>
          <section className="space-y-3 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4 text-xs">
            {membersQuery.isError && <p role="alert">{membersQuery.error.message} <button onClick={() => membersQuery.refetch()}>Retry</button></p>}
            <h2 className="flex items-center gap-1.5 font-semibold">
              <UserPlus className="h-3.5 w-3.5 text-[var(--bf-accent)]" />
              <span>Collaborators & Permissions</span>
            </h2>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                addMemberMutation.mutate();
              }}
              className="flex flex-wrap gap-2"
            >
              <input
                required
                value={collabUsername}
                onChange={(e) => setCollabUsername(e.target.value)}
                placeholder="Collaborator username"
                aria-label="Collaborator username"
                className="min-w-[180px] flex-1 rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2.5 py-1.5 font-mono"
              />
              <select
                aria-label="Collaborator role"
                value={collabRole}
                onChange={(e) => setCollabRole(e.target.value)}
                className="rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2.5 py-1.5"
              >
                <option value="viewer">viewer</option>
                <option value="contributor">contributor</option>
                <option value="maintainer">maintainer</option>
                {activeRepo.role === 'owner' && <option value="administrator">administrator</option>}
              </select>
              <button
                type="submit"
                disabled={addMemberMutation.isPending}
                className="rounded bg-[var(--bf-accent)] px-3 py-1.5 font-semibold text-[#090C10]"
              >
                Add / Update
              </button>
            </form>

            <div className="divide-y divide-[var(--bf-border)] rounded border border-[var(--bf-border)] bg-[var(--bf-bg)]">
              {(membersQuery.data?.members || []).map((m) => (
                <div key={m.userId} className="flex items-center justify-between px-3 py-2">
                  <div>
                    <span className="font-mono font-medium">@{m.username}</span>
                    <span className="ml-2 rounded border border-[var(--bf-border)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--bf-text-muted)]">
                      {m.role}
                    </span>
                  </div>
                  {m.role !== 'owner' && (m.role !== 'administrator' || activeRepo.role === 'owner') && (
                    <button className="ml-auto mr-4 text-[var(--bf-accent)]" onClick={() => {
                      setCollabUsername(m.username);
                      setCollabRole(m.role);
                    }}>Edit role</button>
                  )}
                  {m.role !== 'owner' && (
                    <button
                      type="button"
                      disabled={removeMemberMutation.isPending} onClick={() => { if (window.confirm(`Remove @${m.username} from this repository?`)) removeMemberMutation.mutate(m.username); }}
                      className="text-[11px] text-[var(--bf-danger)] hover:underline"
                    >
                      Remove
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>

          {activeRepo?.role === 'owner' && (
            <section className="space-y-2 rounded-md border border-[var(--bf-danger)]/40 bg-[var(--bf-surface)] p-4 text-xs">
              <h2 className="flex items-center gap-1.5 font-semibold text-[var(--bf-danger)]">
                <Trash2 className="h-3.5 w-3.5" />
                <span>Danger Zone</span>
              </h2>
              <p className="text-[var(--bf-text-muted)]">
                Deleting <code className="font-mono">{owner}/{repo}</code> permanently removes all repository objects, references, pull requests, and issues.
              </p>
              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="rounded border border-[var(--bf-danger)]/60 px-3 py-1.5 font-semibold text-[var(--bf-danger)] hover:bg-[var(--bf-danger)]/10"
                >
                  Delete Repository
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={deleteRepoMutation.isPending}
                    onClick={() => deleteRepoMutation.mutate()}
                    className="rounded bg-[var(--bf-danger)] px-3 py-1.5 font-semibold text-white"
                  >
                    {deleteRepoMutation.isPending ? 'Deleting...' : 'Confirm Permanent Delete'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="rounded border border-[var(--bf-border)] px-3 py-1.5"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
