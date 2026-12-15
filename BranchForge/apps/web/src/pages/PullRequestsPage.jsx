import { Suspense, lazy, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  GitMerge,
  GitPullRequest,
  MessageSquare,
  Plus,
  RefreshCw,
  XCircle
} from 'lucide-react';
import { api } from '../services/apiClient.js';
import { useWorkspaceStore } from '../stores/useWorkspaceStore.js';
import { DEMO_PULL_REQUESTS } from '../features/review/demoReviewData.js';

const ConflictResolver = lazy(() =>
  import('../features/review/ConflictResolver.jsx').then((m) => ({ default: m.ConflictResolver }))
);
const DiffViewer = lazy(() =>
  import('../features/review/DiffViewer.jsx').then((m) => ({ default: m.DiffViewer }))
);

const REVIEW_BADGE = {
  approved: 'border-[var(--bf-success)]/40 bg-[var(--bf-success)]/10 text-[var(--bf-success)]',
  changes_requested: 'border-[var(--bf-danger)]/40 bg-[var(--bf-danger)]/10 text-[var(--bf-danger)]',
  commented: 'border-[var(--bf-accent)]/40 bg-[var(--bf-accent)]/10 text-[var(--bf-accent)]',
  pending: 'border-[var(--bf-border)] text-[var(--bf-text-muted)]'
};

export function PullRequestsPage({ branches = [], defaultBranch, owner: propOwner, repo: propRepo, demoMode = false }) {
  const isDemo = Boolean(demoMode);
  const owner = propOwner || '';
  const repo = propRepo || '';

  const queryClient = useQueryClient();
  const auth = useWorkspaceStore((s) => s.auth);

  const [selectedPrNum, setSelectedPrNum] = useState(null);
  const [demoPrs, setDemoPrs] = useState(DEMO_PULL_REQUESTS);
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [sourceBranch, setSourceBranch] = useState('');
  const [targetChoice, setTargetBranch] = useState('');
  const targetBranch = targetChoice || defaultBranch || branches.find(b => b.isDefault)?.name || '';
  const validPair = sourceBranch !== targetBranch && [sourceBranch, targetBranch].every(name => branches.some(b => b.name === name));
  const [assigneesInput, setAssigneesInput] = useState('');
  const [reviewersInput, setReviewersInput] = useState('');

  const [reviewState, setReviewState] = useState('approved');
  const [reviewBody, setReviewBody] = useState('');
  const [generalComment, setGeneralComment] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');

  const listQuery = useQuery({
    queryKey: ['pulls', owner, repo],
    queryFn: () => api.listPullRequests(owner, repo),
    enabled: !isDemo && Boolean(owner && repo),
    retry: false
  });

  const prs = isDemo ? demoPrs : listQuery.data?.pullRequests || [];
  const effectiveSelectedNum =
    selectedPrNum ?? (prs.length > 0 ? prs[0].number : null);

  const detailQuery = useQuery({
    queryKey: ['pull-detail', owner, repo, effectiveSelectedNum],
    queryFn: () => api.getPullRequest(owner, repo, effectiveSelectedNum),
    enabled: !isDemo && Boolean(owner && repo && effectiveSelectedNum),
    retry: false
  });

  const createMutation = useMutation({
    mutationFn: () =>
      api.createPullRequest(owner, repo, {
        title: newTitle,
        sourceBranch,
        targetBranch,
        assignees: assigneesInput
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        reviewers: reviewersInput
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['pulls', owner, repo] });
      queryClient.invalidateQueries({ queryKey: ['global-pulls'] });
      setCreating(false);
      setNewTitle('');
      setAssigneesInput('');
      setReviewersInput('');
      setSelectedPrNum(data.pullRequest.number);
      setActionSuccess(`Opened PR #${data.pullRequest.number}.`);
    },
    onError: (err) => setActionError(err.message)
  });

  const reviewMutation = useMutation({
    mutationFn: () =>
      api.submitReview(owner, repo, effectiveSelectedNum, {
        state: reviewState,
        body: reviewBody
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pull-detail', owner, repo, effectiveSelectedNum] });
      queryClient.invalidateQueries({ queryKey: ['global-pulls'] });
      setReviewBody('');
      setActionError('');
      setActionSuccess(`Review (${reviewState}) submitted.`);
    },
    onError: (err) => setActionError(err.message)
  });

  const updatePrMutation = useMutation({
    mutationFn: (payload) => api.updatePullRequest(owner, repo, effectiveSelectedNum, payload),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['pulls', owner, repo] });
      queryClient.invalidateQueries({ queryKey: ['pull-detail', owner, repo, effectiveSelectedNum] });
      queryClient.invalidateQueries({ queryKey: ['global-pulls'] });
      setActionError('');
      setActionSuccess(`PR #${effectiveSelectedNum} updated (${data.pullRequest.status}).`);
    },
    onError: (err) => setActionError(err.message)
  });

  const mergeMutation = useMutation({
    mutationFn: (resolutions) =>
      api.mergePullRequest(owner, repo, effectiveSelectedNum, { resolutions }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['pulls', owner, repo] });
      queryClient.invalidateQueries({ queryKey: ['pull-detail', owner, repo, effectiveSelectedNum] });
      queryClient.invalidateQueries({ queryKey: ['global-pulls'] });
      queryClient.invalidateQueries({ queryKey: ['branches', owner, repo] });
      setActionError('');
      setActionSuccess(`Merged PR #${effectiveSelectedNum} (${data.mergeCommitHash.slice(0, 7)})`);
    },
    onError: (err) => setActionError(err.message)
  });

  const commentMutation = useMutation({
    mutationFn: ({ filePath = null, lineNumber = null, body }) =>
      api.createComment(owner, repo, {
        targetType: 'pull_request',
        targetId: String(effectiveSelectedNum),
        filePath,
        lineNumber,
        body
      }),
    onSuccess: () => {
      setGeneralComment('');
      queryClient.invalidateQueries({ queryKey: ['pull-detail', owner, repo, effectiveSelectedNum] });
      queryClient.invalidateQueries({ queryKey: ['global-pulls'] });
    },
    onError: (err) => setActionError(err.message)
  });

  const activeDetail = isDemo
    ? demoPrs.find((p) => p.number === effectiveSelectedNum) || demoPrs[0]
    : detailQuery.data?.pullRequest;

  const diffData = isDemo ? activeDetail?.diff : detailQuery.data?.diff;
  const conflicts = isDemo ? activeDetail?.conflicts || [] : detailQuery.data?.conflicts || [];
  const comments = isDemo ? activeDetail?.comments || [] : detailQuery.data?.comments || [];
  const reviews = isDemo ? activeDetail?.reviews || [] : detailQuery.data?.reviews || [];
  const permissions = isDemo
    ? { canMerge: true, canUpdate: true, canReview: true, canComment: true }
    : detailQuery.data?.permissions || {
        canMerge: false,
        canUpdate: false,
        canReview: Boolean(auth.accessToken),
        canComment: Boolean(auth.accessToken)
      };

  const inlineComments = comments.filter((c) => c.filePath);
  const discussionComments = comments.filter((c) => !c.filePath);

  function handleDemoInlineComment({ filePath, lineNumber, body }) {
    setDemoPrs((prev) =>
      prev.map((p) =>
        p.number === activeDetail.number
          ? {
              ...p,
              comments: [...p.comments, { id: `c-${Date.now()}`, filePath, lineNumber, body }]
            }
          : p
      )
    );
  }

  function handleDemoMerge() {
    setDemoPrs((prev) =>
      prev.map((p) =>
        p.number === activeDetail.number
          ? { ...p, status: 'merged', mergeable: true, conflicts: [] }
          : p
      )
    );
    setActionSuccess(`Demo PR #${activeDetail.number} merged cleanly (isolated demo state).`);
  }

  if (!isDemo && listQuery.isLoading) {
    return (
      <div className="space-y-3">
        <div className="h-10 animate-pulse rounded bg-[var(--bf-surface)]" />
        <div className="h-48 animate-pulse rounded bg-[var(--bf-surface)]" />
      </div>
    );
  }

  if (!isDemo && listQuery.isError) {
    return (
      <div className="flex items-center justify-between rounded-md border border-[var(--bf-danger)]/40 bg-[var(--bf-surface)] p-4 text-xs">
        <div>
          <p className="font-semibold text-[var(--bf-danger)]">Unable to load pull requests</p>
          <p className="mt-0.5 text-[var(--bf-text-muted)]">{listQuery.error.message}</p>
        </div>
        <button
          type="button"
          onClick={() => listQuery.refetch()}
          className="inline-flex items-center gap-1 rounded border border-[var(--bf-border)] bg-[var(--bf-elevated)] px-3 py-1"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--bf-border)] pb-3">
        <div>
          <div className="flex items-center gap-2">
            <GitPullRequest className="h-4 w-4 text-[var(--bf-accent)]" />
            <h2 className="text-base font-semibold">Pull Requests & Code Review</h2>
            {isDemo && (
              <span className="rounded border border-[var(--bf-warning)]/50 bg-[var(--bf-warning)]/10 px-1.5 py-0.5 font-mono text-[10px] text-[var(--bf-warning)]">
                DEMO DATA
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-[var(--bf-text-muted)]">
            Compare branches in unified/split views, submit reviews, add comments, and resolve merge conflicts.
          </p>
        </div>

        {!isDemo && auth.accessToken && (
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="inline-flex items-center gap-1 rounded bg-[var(--bf-accent)] px-3 py-1.5 text-xs font-semibold text-[#090C10]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Pull Request</span>
          </button>
        )}
      </div>

      {creating && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setActionError('');
            if (validPair) createMutation.mutate();
          }}
          className="grid gap-2 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4 text-xs sm:grid-cols-4"
        >
          <input
            required
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="PR Title"
            aria-label="Pull request title"
            className="rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2.5 py-1.5 sm:col-span-2"
          />
          {['Source', 'Target'].map(label => {
            const source = label === 'Source';
            const value = source ? sourceBranch : targetBranch;
            return <label key={label} className="grid min-w-0 gap-1">{label} branch
              <select required aria-label={label + ' branch'} className="min-w-0 rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2 py-2"
                value={branches.some(b => b.name === value) ? value : ''}
                onChange={e => source ? setSourceBranch(e.target.value) : setTargetBranch(e.target.value)}>
                <option value="">Select branch</option>
                {branches.map(b => <option key={b.name} value={b.name}>{b.name}{b.name === defaultBranch ? ' (default)' : ''}</option>)}
              </select>
            </label>;
          })}
          <p className="sm:col-span-4" aria-live="polite">{branches.length < 2 ? 'Push two branches and refresh before opening a pull request.' :
            validPair ? `Merge ${sourceBranch} into ${targetBranch}` : 'Choose two different branches.'}</p>
          <input
            value={assigneesInput}
            onChange={(e) => setAssigneesInput(e.target.value)}
            placeholder="Assignees (comma usernames, optional)"
            aria-label="Assignees"
            className="rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2.5 py-1.5 sm:col-span-2"
          />
          <input
            value={reviewersInput}
            onChange={(e) => setReviewersInput(e.target.value)}
            placeholder="Reviewers (comma usernames, optional)"
            aria-label="Reviewers"
            className="rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2.5 py-1.5"
          />
          <button
            type="submit"
            disabled={!validPair || createMutation.isPending}
            className="rounded bg-[var(--bf-accent)] px-3 py-1.5 font-semibold text-[#090C10]"
          >
            {createMutation.isPending ? 'Opening...' : 'Open Pull Request'}
          </button>
        </form>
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

      {/* PR List */}
      {prs.length === 0 ? (
        <div className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-8 text-center text-xs text-[var(--bf-text-muted)]">
          No pull requests found in this repository yet.
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {prs.map((pr) => (
            <button
              key={pr.id}
              type="button"
              onClick={() => {
                setSelectedPrNum(pr.number);
                setActionError('');
                setActionSuccess('');
              }}
              className={`flex items-center gap-2 rounded-md border px-3 py-2 text-left text-xs ${
                activeDetail?.number === pr.number
                  ? 'border-[var(--bf-accent)] bg-[var(--bf-elevated)]'
                  : 'border-[var(--bf-border)] bg-[var(--bf-surface)]'
              }`}
            >
              <span className="font-mono text-[var(--bf-accent)]">#{pr.number}</span>
              <span className="font-medium">{pr.title}</span>
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] uppercase ${
                  pr.status === 'merged'
                    ? 'text-[var(--bf-accent-secondary)]'
                    : pr.status === 'closed'
                      ? 'text-[var(--bf-danger)]'
                      : 'text-[var(--bf-success)]'
                }`}
              >
                {pr.status}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Selected PR Review & Conflict Workspace */}
      {activeDetail && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4 text-xs">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold">
                  #{activeDetail.number} {activeDetail.title}
                </h3>
                {activeDetail.reviewSummary?.latestState && (
                  <span
                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase ${
                      REVIEW_BADGE[activeDetail.reviewSummary.latestState] || REVIEW_BADGE.pending
                    }`}
                  >
                    {activeDetail.reviewSummary.latestState.replace('_', ' ')}
                  </span>
                )}
              </div>
              <p className="font-mono text-[11px] text-[var(--bf-text-muted)]">
                {activeDetail.targetBranch} ← {activeDetail.sourceBranch}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeDetail.status === 'open' && !isDemo && permissions.canUpdate && (
                <button
                  type="button"
                  disabled={updatePrMutation.isPending}
                  onClick={() => updatePrMutation.mutate({ status: 'closed' })}
                  className="inline-flex items-center gap-1 rounded border border-[var(--bf-border)] px-2.5 py-1.5 text-xs text-[var(--bf-text-muted)] hover:border-[var(--bf-danger)] hover:text-[var(--bf-danger)]"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  <span>Close PR</span>
                </button>
              )}

              {activeDetail.status === 'closed' && !isDemo && permissions.canUpdate && (
                <button
                  type="button"
                  disabled={updatePrMutation.isPending}
                  onClick={() => updatePrMutation.mutate({ status: 'open' })}
                  className="rounded border border-[var(--bf-border)] px-2.5 py-1.5 text-xs hover:border-[var(--bf-accent)]"
                >
                  Reopen PR
                </button>
              )}

              {activeDetail.status === 'open' && conflicts.length === 0 && (
                <button
                  type="button"
                  disabled={mergeMutation.isPending || (!isDemo && !permissions.canMerge)}
                  title={!isDemo && !permissions.canMerge ? 'Maintainer or higher role required to merge' : undefined}
                  onClick={() => (isDemo ? handleDemoMerge() : mergeMutation.mutate([]))}
                  className="inline-flex items-center gap-1.5 rounded bg-[var(--bf-success)] px-3 py-1.5 text-xs font-semibold text-[#090C10] hover:opacity-90 disabled:opacity-45"
                >
                  <GitMerge className="h-3.5 w-3.5" />
                  <span>{mergeMutation.isPending ? 'Merging...' : 'Merge Pull Request'}</span>
                </button>
              )}
              {activeDetail.status === 'merged' && (
                <span className="inline-flex items-center gap-1 font-semibold text-[var(--bf-accent-secondary)]">
                  <CheckCircle2 className="h-4 w-4" /> Merged
                </span>
              )}
              {activeDetail.status === 'open' && conflicts.length > 0 && (
                <span className="inline-flex items-center gap-1 font-semibold text-[var(--bf-warning)]">
                  <AlertTriangle className="h-4 w-4" /> {conflicts.length} conflicting file(s)
                </span>
              )}
            </div>
          </div>

          {conflicts.length > 0 && activeDetail.status === 'open' && (
            <Suspense fallback={<div className="h-48 animate-pulse rounded bg-[var(--bf-surface)]" />}>
              <ConflictResolver
                key={`${activeDetail.number}-${conflicts.length}`}
                conflicts={conflicts}
                merging={mergeMutation.isPending}
                onAbortMerge={() => setActionError('Merge aborted — conflict changes discarded.')}
                onCompleteMerge={(resolutions) => {
                  if (isDemo) {
                    handleDemoMerge();
                  } else if (!permissions.canMerge) {
                    setActionError('Maintainer or higher role required to merge pull requests.');
                  } else {
                    mergeMutation.mutate(resolutions);
                  }
                }}
              />
            </Suspense>
          )}

          {diffData && (
            <Suspense fallback={<div className="h-48 animate-pulse rounded bg-[var(--bf-surface)]" />}>
              <DiffViewer key={effectiveSelectedNum}
                files={diffData.files || []}
                summary={diffData.summary}
                comments={inlineComments}
                onAddInlineComment={(payload) =>
                  isDemo ? handleDemoInlineComment(payload) : commentMutation.mutate(payload)
                }
              />
            </Suspense>
          )}

          {/* Reviews & General Discussion */}
          {!isDemo && (
            <div className="grid gap-4 lg:grid-cols-2">
              <section className="space-y-3 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4 text-xs">
                <h3 className="font-semibold">Reviews ({reviews.length})</h3>
                {reviews.length === 0 ? (
                  <p className="text-[var(--bf-text-muted)]">No reviews submitted yet.</p>
                ) : (
                  <ul className="space-y-2">
                    {reviews.map((r) => (
                      <li key={r.id} className="rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] p-2.5">
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase ${
                            REVIEW_BADGE[r.state] || REVIEW_BADGE.pending
                          }`}
                        >
                          {r.state.replace('_', ' ')}
                        </span>
                        {r.body && <p className="mt-1.5 text-[var(--bf-text)]">{r.body}</p>}
                      </li>
                    ))}
                  </ul>
                )}

                {permissions.canReview && activeDetail.status === 'open' && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      reviewMutation.mutate();
                    }}
                    className="space-y-2 border-t border-[var(--bf-border)] pt-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Review decision"
                        value={reviewState}
                        onChange={(e) => setReviewState(e.target.value)}
                        className="rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2 py-1 text-xs"
                      >
                        <option value="approved">Approve</option>
                        <option value="changes_requested">Request Changes</option>
                        <option value="commented">Comment Only</option>
                      </select>
                      <input
                        value={reviewBody}
                        onChange={(e) => setReviewBody(e.target.value)}
                        placeholder="Leave review feedback..."
                        className="min-w-[160px] flex-1 rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2.5 py-1 text-xs"
                      />
                      <button
                        type="submit"
                        disabled={reviewMutation.isPending}
                        className="rounded bg-[var(--bf-accent)] px-3 py-1 font-semibold text-[#090C10]"
                      >
                        Submit Review
                      </button>
                    </div>
                  </form>
                )}
              </section>

              <section className="space-y-3 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4 text-xs">
                <h3 className="flex items-center gap-1.5 font-semibold">
                  <MessageSquare className="h-3.5 w-3.5 text-[var(--bf-accent)]" />
                  <span>Conversation ({discussionComments.length})</span>
                </h3>
                {discussionComments.length === 0 ? (
                  <p className="text-[var(--bf-text-muted)]">No general comments yet.</p>
                ) : (
                  <ul className="space-y-2">
                    {discussionComments.map((c) => (
                      <li key={c.id} className="rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] p-2.5">
                        <p>{c.body}</p>
                        <p className="mt-1 font-mono text-[10px] text-[var(--bf-text-muted)]">
                          {new Date(c.createdAt).toLocaleString()}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}

                {permissions.canComment && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!generalComment.trim()) return;
                      commentMutation.mutate({ body: generalComment.trim() });
                    }}
                    className="flex gap-2 border-t border-[var(--bf-border)] pt-3"
                  >
                    <input
                      value={generalComment}
                      onChange={(e) => setGeneralComment(e.target.value)}
                      placeholder="Add a PR comment..."
                      aria-label="Add PR comment"
                      className="flex-1 rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2.5 py-1 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={commentMutation.isPending}
                      className="rounded border border-[var(--bf-border)] bg-[var(--bf-elevated)] px-3 py-1 font-medium hover:border-[var(--bf-accent)]"
                    >
                      Comment
                    </button>
                  </form>
                )}
              </section>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
