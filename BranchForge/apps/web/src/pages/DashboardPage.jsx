import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useOutletContext } from 'react-router-dom';
import {
  AlertTriangle,
  FlaskConical,
  FolderGit2,
  GitCommitHorizontal,
  LogIn,
  Plus,
  RefreshCw,
  Terminal
} from 'lucide-react';
import { ContributionActivity } from '../components/ContributionActivity.jsx';
import { api } from '../services/apiClient.js';
import { DEMO_REPOSITORIES, DEMO_USER } from '../services/demoData.js';
import { useWorkspaceStore } from '../stores/useWorkspaceStore.js';

export function DashboardPage() {
  const outlet = useOutletContext() || {};
  const auth = useWorkspaceStore((s) => s.auth);
  const demoMode = useWorkspaceStore((s) => s.demoMode);
  const enterDemoMode = useWorkspaceStore((s) => s.enterDemoMode);
  const exitDemoMode = useWorkspaceStore((s) => s.exitDemoMode);

  const [repoScope, setRepoScope] = useState('all'); // 'all' | 'mine'
  const isAuthenticated = Boolean(auth.accessToken && auth.user);

  const reposQuery = useQuery({
    queryKey: ['repos', auth.user?.id || 'visitor'],
    queryFn: api.listRepos,
    enabled: !demoMode,
    retry: false
  });

  const liveRepos = reposQuery.data?.repositories || [];

  const filteredRepos = useMemo(() => {
    if (demoMode) return DEMO_REPOSITORIES;
    if (repoScope === 'mine' && auth.user) {
      return liveRepos.filter(
        (r) =>
          String(r.ownerId) === String(auth.user.id) ||
          (r.role && r.role !== 'viewer')
      );
    }
    return liveRepos;
  }, [demoMode, repoScope, liveRepos, auth.user]);

  // Determine exact dashboard state
  const state = demoMode
    ? 'demo'
    : reposQuery.isLoading
      ? 'loading'
      : reposQuery.isError
        ? 'error'
        : !isAuthenticated
          ? 'visitor'
          : liveRepos.length === 0
            ? 'empty_account'
            : 'authenticated';

  const heading =
    state === 'demo'
      ? `Welcome, ${DEMO_USER.displayName} (Demo)`
      : isAuthenticated
        ? `Welcome back, ${auth.user.displayName || auth.user.username}`
        : 'Explore BranchForge Repositories';

  const subline =
    state === 'demo'
      ? 'Explicit demonstration workspace: 4 sample repositories (read-only)'
      : state === 'loading'
        ? 'Connecting to BranchForge API...'
        : state === 'error'
          ? 'Unable to reach the BranchForge hosting API.'
          : state === 'visitor'
            ? `${liveRepos.length} public repositories available • Sign in to create repositories and track activity`
            : state === 'empty_account'
              ? 'Your account has no repositories yet. Create one or push via CLI.'
              : `${liveRepos.length} accessible repositories connected via BranchForge API`;

  return (
    <div className="mx-auto min-w-0 max-w-6xl space-y-6 [overflow-wrap:anywhere]">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--bf-border)] pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-semibold">{heading}</h1>
            {state === 'demo' && (
              <span className="rounded border border-[var(--bf-warning)]/50 bg-[var(--bf-warning)]/10 px-1.5 py-0.5 font-mono text-[10px] text-[var(--bf-warning)]">
                DEMO DATA
              </span>
            )}
          </div>
          <p className="mt-0.5 font-mono text-xs text-[var(--bf-text-muted)]">{subline}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {state === 'demo' ? (
            <button
              type="button"
              onClick={() => exitDemoMode()}
              className="rounded border border-[var(--bf-warning)]/60 bg-[var(--bf-surface)] px-3 py-1.5 text-xs font-semibold hover:border-[var(--bf-warning)]"
            >
              Exit Demo Mode
            </button>
          ) : (
            <>
              {!isAuthenticated && (
                <Link
                  to="/auth"
                  className="inline-flex items-center gap-1.5 rounded border border-[var(--bf-border)] bg-[var(--bf-surface)] px-3 py-1.5 text-xs font-medium hover:border-[var(--bf-accent)]"
                >
                  <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign In</span>
                </Link>
              )}
              <button
                type="button"
                onClick={() => outlet.openCreateRepo?.()}
                className="inline-flex items-center gap-1.5 rounded bg-[var(--bf-accent)] px-3 py-1.5 text-xs font-semibold text-[#090C10] hover:opacity-90"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Create Repository</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* State: API Failure */}
      {state === 'error' && (
        <section
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--bf-danger)]/40 bg-[var(--bf-surface)] p-4 text-xs"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--bf-danger)]" />
            <div>
              <h2 className="font-semibold text-[var(--bf-danger)]">Failed to load repositories</h2>
              <p className="mt-0.5 text-[var(--bf-text-muted)]">
                {reposQuery.error?.message || 'Backend API unavailable.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => reposQuery.refetch()}
              className="inline-flex items-center gap-1.5 rounded border border-[var(--bf-border)] bg-[var(--bf-elevated)] px-3 py-1.5 font-medium hover:border-[var(--bf-accent)]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Retry</span>
            </button>
            <button
              type="button"
              onClick={() => enterDemoMode()}
              className="inline-flex items-center gap-1.5 rounded border border-[var(--bf-warning)]/50 bg-[var(--bf-warning)]/10 px-3 py-1.5 font-medium text-[var(--bf-warning)] hover:bg-[var(--bf-warning)]/20"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              <span>Explore Demo</span>
            </button>
          </div>
        </section>
      )}

      {/* Repository List Section */}
      {state !== 'error' && (
        <section className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--bf-border)] px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-xs font-semibold">Repositories</h2>
              {state === 'authenticated' && (
                <div className="flex gap-1 rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] p-0.5 text-[11px]">
                  {[
                    { id: 'all', label: 'All Accessible' },
                    { id: 'mine', label: 'My Repositories' }
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setRepoScope(tab.id)}
                      className={`rounded px-2 py-0.5 ${
                        repoScope === tab.id
                          ? 'bg-[var(--bf-elevated)] text-[var(--bf-accent)]'
                          : 'text-[var(--bf-text-muted)]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {state === 'visitor' && (
              <button
                type="button"
                onClick={() => enterDemoMode()}
                className="inline-flex items-center gap-1 text-[11px] text-[var(--bf-warning)] hover:underline"
              >
                <FlaskConical className="h-3 w-3" />
                <span>Explore Sample Demo Workspace</span>
              </button>
            )}
          </div>

          {state === 'loading' ? (
            <div className="space-y-2 p-4" aria-label="Loading repositories">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-9 animate-pulse rounded bg-[var(--bf-elevated)]" />
              ))}
            </div>
          ) : filteredRepos.length === 0 ? (
            <div className="space-y-3 p-8 text-center text-xs">
              <p className="text-sm font-medium text-[var(--bf-text)]">
                {state === 'empty_account'
                  ? 'No repositories yet'
                  : state === 'visitor'
                    ? 'No public repositories hosted yet'
                    : 'No matching repositories in this filter'}
              </p>
              <p className="text-[var(--bf-text-muted)]">
                {state === 'empty_account'
                  ? 'Create your first repository to start pushing BranchForge commits, branches, and pull requests.'
                  : 'Sign in to create a repository, or explore the isolated demo workspace.'}
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-1">
                {isAuthenticated ? (
                  <button
                    type="button"
                    onClick={() => outlet.openCreateRepo?.()}
                    className="inline-flex items-center gap-1.5 rounded bg-[var(--bf-accent)] px-3.5 py-1.5 font-semibold text-[#090C10]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Create Repository</span>
                  </button>
                ) : (
                  <>
                    <Link
                      to="/auth"
                      className="inline-flex items-center gap-1.5 rounded bg-[var(--bf-accent)] px-3.5 py-1.5 font-semibold text-[#090C10]"
                    >
                      <LogIn className="h-3.5 w-3.5" />
                      <span>Sign In / Register</span>
                    </Link>
                    <button
                      type="button"
                      onClick={() => enterDemoMode()}
                      className="inline-flex items-center gap-1.5 rounded border border-[var(--bf-warning)]/50 px-3.5 py-1.5 text-[var(--bf-warning)]"
                    >
                      <FlaskConical className="h-3.5 w-3.5" />
                      <span>Enter Demo Mode</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="block sm:table w-full text-left text-xs">
                <thead className="hidden sm:table-header-group border-b border-[var(--bf-border)] bg-[var(--bf-elevated)] text-[var(--bf-text-muted)]">
                  <tr>
                    <th className="px-4 py-2 font-medium">Repository</th>
                    <th className="px-4 py-2 font-medium">Visibility</th>
                    <th className="px-4 py-2 font-medium">Role / Commits</th>
                    <th className="px-4 py-2 font-medium">Updated</th>
                  </tr>
                </thead>
                <tbody className="block sm:table-row-group divide-y divide-[var(--bf-border)]">
                  {filteredRepos.map((repo) => {
                    const targetUrl = repo.isDemo
                      ? `/repo/demo/${repo.ownerUsername}/${repo.name}`
                      : `/repo/${repo.ownerUsername}/${repo.name}`;
                    return (
                      <tr key={repo.id} className="grid grid-cols-2 items-center sm:table-row [&>td:first-child]:col-span-2 [&>td:last-child]:col-span-2 hover:bg-[var(--bf-elevated)]/60">
                        <td className="px-4 py-2.5">
                          <Link
                            to={targetUrl}
                            className="inline-flex max-w-full items-center gap-2 font-medium text-[var(--bf-accent)] hover:underline"
                          >
                            <FolderGit2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span className="font-mono">{repo.fullName}</span>
                          </Link>
                        </td>
                        <td className="px-4 py-2.5 capitalize text-[var(--bf-text-muted)]">
                          {repo.visibility}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[var(--bf-text-muted)]">
                          {repo.isDemo
                            ? `${repo.commitsCount} commits`
                            : `${repo.role || 'viewer'} • ${repo.objectCount || 0} objects`}
                        </td>
                        <td className="px-4 py-2.5 text-[var(--bf-text-muted)]">
                          {repo.isDemo ? repo.updatedText : new Date(repo.updatedAt).toLocaleString()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Contribution Activity + Workspace Quick Actions */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <ContributionActivity
            demoMode={state === 'demo'}
            authenticated={isAuthenticated}
            userId={auth.user?.id || null}
          />
        </div>

        <section className="space-y-3 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4 text-xs">
          <h2 className="font-semibold">Workspace Shortcuts</h2>
          <p className="text-[var(--bf-text-muted)]">
            {state === 'demo'
              ? 'Demo workspace shortcuts are isolated from live API repositories.'
              : 'Jump directly to your pull requests, engine visualizer, or CLI configuration.'}
          </p>
          <div className="flex flex-col gap-2">
            <Link
              to="/pull-requests"
              className="inline-flex items-center gap-2 rounded border border-[var(--bf-border)] bg-[var(--bf-elevated)] px-3 py-2 hover:border-[var(--bf-accent)]"
            >
              <GitCommitHorizontal className="h-3.5 w-3.5 text-[var(--bf-accent)]" />
              <span>Global Pull Requests</span>
            </Link>
            <Link
              to="/forgelens"
              className="inline-flex items-center gap-2 rounded border border-[var(--bf-border)] bg-[var(--bf-elevated)] px-3 py-2 hover:border-[var(--bf-accent)]"
            >
              <GitCommitHorizontal className="h-3.5 w-3.5 text-[var(--bf-accent-secondary)]" />
              <span>ForgeLens Engine Visualizer</span>
            </Link>
            <Link
              to="/cli-setup"
              className="inline-flex items-center gap-2 rounded border border-[var(--bf-border)] bg-[var(--bf-elevated)] px-3 py-2 hover:border-[var(--bf-accent)]"
            >
              <Terminal className="h-3.5 w-3.5 text-[var(--bf-success)]" />
              <span>Configure CLI Remote</span>
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
