import { Suspense, lazy, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  GitMerge,
  GitPullRequest,
  LogIn,
  MessageSquare,
  RefreshCw,
  Search,
  XCircle
} from 'lucide-react';
import { api } from '../services/apiClient.js';
import { useWorkspaceStore } from '../stores/useWorkspaceStore.js';

const ConflictResolver = lazy(() =>
  import('../features/review/ConflictResolver.jsx').then((m) => ({ default: m.ConflictResolver }))
);
const DiffViewer = lazy(() =>
  import('../features/review/DiffViewer.jsx').then((m) => ({ default: m.DiffViewer }))
);
const SCOPES = [
  { id: 'all', label: 'All Accessible' },
  { id: 'created', label: 'Created by me' },
  { id: 'assigned', label: 'Assigned to me' },
  { id: 'review_requested', label: 'Review requested' },
  { id: 'participating', label: 'Participating' },
  { id: 'merged', label: 'Merged' },
  { id: 'closed', label: 'Closed' }
];

const REVIEW_BADGE = {
  approved: 'border-[var(--bf-success)]/40 bg-[var(--bf-success)]/10 text-[var(--bf-success)]',
  changes_requested: 'border-[var(--bf-danger)]/40 bg-[var(--bf-danger)]/10 text-[var(--bf-danger)]',
  commented: 'border-[var(--bf-accent)]/40 bg-[var(--bf-accent)]/10 text-[var(--bf-accent)]',
  pending: 'border-[var(--bf-border)] text-[var(--bf-text-muted)]'
};

export function GlobalPullRequestsPage() {
  const queryClient = useQueryClient();
  const auth = useWorkspaceStore((s) => s.auth);
  const [scope, setScope] = useState('all');
  const [repoFilter, setRepoFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(null); // { owner, repo, number }

  const [reviewState, setReviewState] = useState('approved');
  const [reviewBody, setReviewBody] = useState('');
  const [commentText, setCommentText] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');

  const isAuthenticated = Boolean(auth.accessToken && auth.user);

  const listQuery = useQuery({
    queryKey: ['global-pulls', auth.user?.id, scope, repoFilter, search, page],
    queryFn: () =>
      api.listGlobalPullRequests({
        scope,
        repo: repoFilter,
        q: search,
        page,
        limit: 10
      }),
    enabled: isAuthenticated,
    retry: false
  });

  const detailQuery = useQuery({
    queryKey: ['pull-detail', selected?.owner, selected?.repo, selected?.number],
    queryFn: () => api.getPullRequest(selected.owner, selected.repo, selected.number),
    enabled: isAuthenticated && Boolean(selected),
    retry: false
  });

  const reviewMutation = useMutation({
    mutationFn: () =>
      api.submitReview(selected.owner, selected.repo, selected.number, {
        state: reviewState,
        body: reviewBody
      }),
    onSuccess: () => {
      setReviewBody('');
      setActionError('');
      setActionSuccess(`Review (${reviewState}) submitted.`);
      queryClient.invalidateQueries({ queryKey: ['pull-detail', selected.owner, selected.repo, selected.number] });
      queryClient.invalidateQueries({ queryKey: ['global-pulls'] });
    },
    onError: (err) => setActionError(err.message)
  });

  const commentMutation = useMutation({
    mutationFn: ({ filePath = null, lineNumber = null, body }) =>
      api.createComment(selected.owner, selected.repo, {
        targetType: 'pull_request',
        targetId: String(selected.number),
        filePath,
        lineNumber,
        body
      }),
    onSuccess: () => {
      setCommentText('');
      setActionError('');
      queryClient.invalidateQueries({ queryKey: ['pull-detail', selected.owner, selected.repo, selected.number] });
      queryClient.invalidateQueries({ queryKey: ['global-pulls'] });
    },
    onError: (err) => setActionError(err.message)
  });

  const updatePrMutation = useMutation({
    mutationFn: (payload) =>
      api.updatePullRequest(selected.owner, selected.repo, selected.number, payload),
    onSuccess: (data) => {
      setActionError('');
      setActionSuccess(`Updated PR #${selected.number} (${data.pullRequest.status}).`);
      queryClient.invalidateQueries({ queryKey: ['pull-detail', selected.owner, selected.repo, selected.number] });
      queryClient.invalidateQueries({ queryKey: ['global-pulls'] });
    },
    onError: (err) => setActionError(err.message)
  });

  const mergeMutation = useMutation({
    mutationFn: (resolutions) =>
      api.mergePullRequest(selected.owner, selected.repo, selected.number, { resolutions }),
    onSuccess: (data) => {
      setActionError('');
      setActionSuccess(`Merged PR #${selected.number} (${data.mergeCommitHash.slice(0, 7)}).`);
      queryClient.invalidateQueries({ queryKey: ['pull-detail', selected.owner, selected.repo, selected.number] });
      queryClient.invalidateQueries({ queryKey: ['global-pulls'] });
    },
    onError: (err) => setActionError(err.message)
  });

  if (!isAuthenticated) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-6 text-xs">
        <div className="flex items-center gap-2">
          <GitPullRequest className="h-4 w-4 text-[var(--bf-accent)]" />
          <h1 className="text-base font-semibold">Global Pull Requests</h1>
        </div>
        <p className="text-[var(--bf-text-muted)]">
          Sign in to inspect pull requests created by you, assigned to you, awaiting your review, or across repositories you collaborate on.
        </p>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/auth"
            className="inline-flex items-center gap-1.5 rounded bg-[var(--bf-accent)] px-3.5 py-1.5 font-semibold text-[#090C10]"
          >
            <LogIn className="h-3.5 w-3.5" />
            <span>Sign In</span>
          </Link>
        </div>
      </div>
    );
  }

  const prs = listQuery.data?.pullRequests || [];
  const pagination = listQuery.data?.pagination || { page: 1, totalPages: 1, total: 0 };
  const repos = listQuery.data?.repositories || [];

  const detailPr = detailQuery.data?.pullRequest;
  const detailDiff = detailQuery.data?.diff;
  const detailConflicts = detailQuery.data?.conflicts || [];
  const detailComments = detailQuery.data?.comments || [];
  const detailReviews = detailQuery.data?.reviews || [];
  const detailPerms = detailQuery.data?.permissions || {};
  const inlineComments = detailComments.filter((c) => c.filePath);
  const discussionComments = detailComments.filter((c) => !c.filePath);

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--bf-border)] pb-3">
        <div>
          <div className="flex items-center gap-2">
            <GitPullRequest className="h-4 w-4 text-[var(--bf-accent)]" />
            <h1 className="text-lg font-semibold">Pull Requests</h1>
            <span className="rounded border border-[var(--bf-border)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--bf-text-muted)]">
              {pagination.total} total
            </span>
          </div>
          <p className="mt-0.5 text-xs text-[var(--bf-text-muted)]">
            Cross-repository pull request inbox for @{auth.user.username}.
          </p>
        </div>
      </div>

      {/* Scope Tabs & Filters */}
      <div className="space-y-2.5 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-3 text-xs">
        <div className="flex flex-wrap gap-1.5">
          {SCOPES.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                setScope(s.id);
                setPage(1);
                setSelected(null);
              }}
              className={`rounded border px-2.5 py-1 font-medium ${
                scope === s.id
                  ? 'border-[var(--bf-accent)] bg-[var(--bf-elevated)] text-[var(--bf-accent)]'
                  : 'border-[var(--bf-border)] text-[var(--bf-text-muted)] hover:text-[var(--bf-text)]'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[var(--bf-text-muted)]" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search PR title, branch, #number..."
              aria-label="Search pull requests"
              className="w-full rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] py-1 pr-2.5 pl-8 text-xs focus:border-[var(--bf-accent)] focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by repository"
            value={repoFilter}
            onChange={(e) => {
              setRepoFilter(e.target.value);
              setPage(1);
            }}
            className="rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2.5 py-1 font-mono text-xs"
          >
            <option value="">All repositories</option>
            {repos.map((r) => (
              <option key={r.id} value={r.fullName}>
                {r.fullName}
              </option>
            ))}
          </select>
        </div>
      </div>

      {listQuery.isLoading ? (
        <div className="space-y-2">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-14 animate-pulse rounded bg-[var(--bf-surface)]" />
          ))}
        </div>
      ) : listQuery.isError ? (
        <div className="flex items-center justify-between rounded-md border border-[var(--bf-danger)]/40 bg-[var(--bf-surface)] p-4 text-xs">
          <span className="text-[var(--bf-danger)]">{listQuery.error.message}</span>
          <button
            type="button"
            onClick={() => listQuery.refetch()}
            className="inline-flex items-center gap-1 rounded border border-[var(--bf-border)] px-2.5 py-1"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Retry</span>
          </button>
        </div>
      ) : prs.length === 0 ? (
        <div className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-8 text-center text-xs text-[var(--bf-text-muted)]">
          No pull requests match the selected filter.
        </div>
      ) : (
        <div className="divide-y divide-[var(--bf-border)] rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)]">
          {prs.map((pr) => {
            const isSelected =
              selected?.owner === pr.repository?.ownerUsername &&
              selected?.repo === pr.repository?.name &&
              selected?.number === pr.number;
            return (
              <button
                key={pr.id}
                type="button"
                onClick={() => {
                  setActionError('');
                  setActionSuccess('');
                  setSelected({
                    owner: pr.repository.ownerUsername,
                    repo: pr.repository.name,
                    number: pr.number
                  });
                }}
                className={`flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-left text-xs transition-colors ${
                  isSelected ? 'bg-[var(--bf-elevated)]' : 'hover:bg-[var(--bf-elevated)]/60'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] text-[var(--bf-accent-secondary)]">
                      {pr.repository?.fullName}
                    </span>
                    <span className="font-mono text-[var(--bf-accent)]">#{pr.number}</span>
                    <span className="font-semibold text-[var(--bf-text)]">{pr.title}</span>
                  </div>
                  <p className="font-mono text-[11px] text-[var(--bf-text-muted)]">
                    {pr.targetBranch} ← {pr.sourceBranch} • opened by @{pr.author?.username || 'user'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
                  <span
                    className={`rounded border px-1.5 py-0.5 uppercase ${
                      REVIEW_BADGE[pr.reviewSummary?.latestState || 'pending']
                    }`}
                  >
                    {(pr.reviewSummary?.latestState || 'pending').replace('_', ' ')}
                  </span>

                  {pr.status === 'open' && (
                    <span
                      className={`rounded border px-1.5 py-0.5 ${
                        pr.conflictStatus?.mergeable
                          ? 'border-[var(--bf-success)]/40 text-[var(--bf-success)]'
                          : 'border-[var(--bf-warning)]/40 text-[var(--bf-warning)]'
                      }`}
                    >
                      {pr.conflictStatus?.mergeable
                        ? 'Mergeable'
                        : `${pr.conflictStatus?.conflictCount || 0} conflict(s)`}
                    </span>
                  )}

                  <span className="rounded border border-[var(--bf-border)] px-1.5 py-0.5 uppercase text-[var(--bf-text-muted)]">
                    {pr.status}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[var(--bf-text-muted)]">
                    <MessageSquare className="h-3 w-3" />
                    {pr.commentCount || 0}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {pagination.totalPages > 1 && (
        <div className="flex items-center justify-end gap-2 font-mono text-xs">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded border border-[var(--bf-border)] px-2.5 py-1 disabled:opacity-40"
          >
            Prev
          </button>
          <span className="text-[var(--bf-text-muted)]">
            Page {pagination.page} / {pagination.totalPages}
          </span>
          <button
            type="button"
            disabled={!pagination.hasMore}
            onClick={() => setPage((p) => p + 1)}
            className="rounded border border-[var(--bf-border)] px-2.5 py-1 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      )}

      {actionError && (
        <p className="rounded border border-[var(--bf-danger)]/40 bg-[var(--bf-danger)]/10 px-3 py-2 text-xs text-[var(--bf-danger)]">
          {actionError}
        </p>
      )}
      {actionSuccess && (
        <p className="rounded border border-[var(--bf-success)]/40 bg-[var(--bf-success)]/10 px-3 py-2 text-xs text-[var(--bf-success)]">
          {actionSuccess}
        </p>
      )}

      {/* Selected PR Full Workspace */}
      {selected && detailPr && (
        <div className="space-y-4 border-t border-[var(--bf-border)] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4 text-xs">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to={`/repo/${selected.owner}/${selected.repo}`}
                  className="font-mono text-[var(--bf-accent-secondary)] hover:underline"
                >
                  {selected.owner}/{selected.repo}
                </Link>
                <h2 className="text-sm font-semibold">
                  #{detailPr.number} {detailPr.title}
                </h2>
              </div>
              <p className="mt-1 font-mono text-[11px] text-[var(--bf-text-muted)]">
                {detailPr.targetBranch} ← {detailPr.sourceBranch}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {detailPr.status === 'open' && detailPerms.canUpdate && (
                <button
                  type="button"
                  onClick={() => updatePrMutation.mutate({ status: 'closed' })}
                  className="inline-flex items-center gap-1 rounded border border-[var(--bf-border)] px-2.5 py-1.5 text-xs text-[var(--bf-text-muted)] hover:border-[var(--bf-danger)]"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  <span>Close</span>
                </button>
              )}

              {detailPr.status === 'open' && detailConflicts.length === 0 && (
                <button
                  type="button"
                  disabled={!detailPerms.canMerge || mergeMutation.isPending}
                  title={!detailPerms.canMerge ? 'Maintainer or higher role required to merge' : undefined}
                  onClick={() => mergeMutation.mutate([])}
                  className="inline-flex items-center gap-1.5 rounded bg-[var(--bf-success)] px-3 py-1.5 text-xs font-semibold text-[#090C10] disabled:opacity-45"
                >
                  <GitMerge className="h-3.5 w-3.5" />
                  <span>Merge Pull Request</span>
                </button>
              )}

              {detailPr.status === 'merged' && (
                <span className="inline-flex items-center gap-1 font-semibold text-[var(--bf-accent-secondary)]">
                  <CheckCircle2 className="h-4 w-4" /> Merged
                </span>
              )}

              {detailPr.status === 'open' && detailConflicts.length > 0 && (
                <span className="inline-flex items-center gap-1 font-semibold text-[var(--bf-warning)]">
                  <AlertTriangle className="h-4 w-4" /> {detailConflicts.length} conflicting file(s)
                </span>
              )}
            </div>
          </div>

          {detailConflicts.length > 0 && detailPr.status === 'open' && (
            <Suspense fallback={<div className="h-48 animate-pulse rounded bg-[var(--bf-surface)]" />}>
              <ConflictResolver
                key={`${selected.owner}-${selected.repo}-${detailPr.number}`}
                conflicts={detailConflicts}
                merging={mergeMutation.isPending}
                onAbortMerge={() => setActionError('Merge aborted.')}
                onCompleteMerge={(resolutions) => {
                  if (!detailPerms.canMerge) {
                    setActionError('Maintainer or higher role required to merge pull requests.');
                    return;
                  }
                  mergeMutation.mutate(resolutions);
                }}
              />
            </Suspense>
          )}

          {detailDiff && (
            <Suspense fallback={<div className="h-48 animate-pulse rounded bg-[var(--bf-surface)]" />}>
              <DiffViewer key={JSON.stringify(selected)}
                files={detailDiff.files || []}
                summary={detailDiff.summary}
                comments={inlineComments}
                onAddInlineComment={(payload) => commentMutation.mutate(payload)}
              />
            </Suspense>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="space-y-3 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4 text-xs">
              <h3 className="font-semibold">Reviews ({detailReviews.length})</h3>
              {detailReviews.map((r) => (
                <div key={r.id} className="rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] p-2.5">
                  <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase ${REVIEW_BADGE[r.state]}`}>
                    {r.state.replace('_', ' ')}
                  </span>
                  {r.body && <p className="mt-1">{r.body}</p>}
                </div>
              ))}
              {detailPerms.canReview && detailPr.status === 'open' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    reviewMutation.mutate();
                  }}
                  className="flex flex-wrap gap-2 border-t border-[var(--bf-border)] pt-2"
                >
                  <select
                    value={reviewState}
                    onChange={(e) => setReviewState(e.target.value)}
                    className="rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2 py-1"
                  >
                    <option value="approved">Approve</option>
                    <option value="changes_requested">Request Changes</option>
                    <option value="commented">Comment</option>
                  </select>
                  <input
                    value={reviewBody}
                    onChange={(e) => setReviewBody(e.target.value)}
                    placeholder="Review comment..."
                    className="flex-1 rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2.5 py-1"
                  />
                  <button
                    type="submit"
                    className="rounded bg-[var(--bf-accent)] px-3 py-1 font-semibold text-[#090C10]"
                  >
                    Submit
                  </button>
                </form>
              )}
            </section>

            <section className="space-y-3 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4 text-xs">
              <h3 className="font-semibold">Comments ({discussionComments.length})</h3>
              {discussionComments.map((c) => (
                <div key={c.id} className="rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] p-2.5">
                  <p>{c.body}</p>
                </div>
              ))}
              {detailPerms.canComment && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!commentText.trim()) return;
                    commentMutation.mutate({ body: commentText.trim() });
                  }}
                  className="flex gap-2 border-t border-[var(--bf-border)] pt-2"
                >
                  <input
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    placeholder="Write a comment..."
                    className="flex-1 rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2.5 py-1"
                  />
                  <button
                    type="submit"
                    className="rounded border border-[var(--bf-border)] bg-[var(--bf-elevated)] px-3 py-1"
                  >
                    Comment
                  </button>
                </form>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
