import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, GitMerge, GitPullRequest, Plus } from 'lucide-react';
import { api } from '../services/apiClient.js';
import { useWorkspaceStore } from '../stores/useWorkspaceStore.js';
import { ConflictResolver } from '../features/review/ConflictResolver.jsx';
import { DiffViewer } from '../features/review/DiffViewer.jsx';

export function PullRequestsPage({ owner, repo, defaultBranch = 'main' }) {
  const queryClient = useQueryClient();
  const auth = useWorkspaceStore((s) => s.auth);

  const { data: repoInfo } = useQuery({
    queryKey: ['repo', owner, repo],
    queryFn: () => api.getRepo(owner, repo)
  });
  const role = repoInfo?.repository?.role;
  const canMerge = !repoInfo?.repository?.archived && ['owner','administrator','maintainer'].includes(role);
  const canOpen = canMerge || (!repoInfo?.repository?.archived && role === 'contributor');
  const [selection, setSelectedPrNum] = useState(()=>Number(new URLSearchParams(window.location.search).get("pr")));

  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [sourceBranch, setSourceBranch] = useState('');
  const [targetBranch, setTargetBranch] = useState(defaultBranch);
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');

  const listQuery = useQuery({
    queryKey: ['pulls', owner, repo],
    queryFn: () => api.listPullRequests(owner, repo),

    retry: false
  });

  const prs = listQuery.data?.pullRequests || [];
  const selectedPrNum = prs.find(p => p.number === selection)?.number ?? prs[0]?.number;
  const branchesQuery = useQuery({
    queryKey: ['branches', owner, repo],
    queryFn: () => api.listBranches(owner, repo)
  });
  const names = (branchesQuery.data?.branches || []).map(b => b.name);
  const target = names.includes(targetBranch) ? targetBranch : names[0] || '';
  const valid = names.includes(sourceBranch) && target && target !== sourceBranch && newTitle.trim();

  const detailQuery = useQuery({
    queryKey: ['pull-detail', owner, repo, selectedPrNum],
    queryFn: () => api.getPullRequest(owner, repo, selectedPrNum),
    enabled: Boolean(selectedPrNum),
    retry: false
  });

  const createMutation = useMutation({
    mutationFn: () => api.createPullRequest(owner, repo, { title: newTitle, sourceBranch, targetBranch: target }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['pulls', owner, repo] });
      setCreating(false);
      setNewTitle('');
      setSelectedPrNum(data.pullRequest.number);
    },
    onError: (err) => setActionError(err.message)
  });

  const mergeMutation = useMutation({
    mutationFn: (resolutions) =>
      api.mergePullRequest(owner, repo, selectedPrNum, { resolutions }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['pulls', owner, repo] });
      queryClient.invalidateQueries({ queryKey: ['pull-detail', owner, repo, selectedPrNum] });
      setActionError('');
      queryClient.invalidateQueries({predicate: q => q.queryKey[1] === owner && q.queryKey[2] === repo});
      queryClient.invalidateQueries({queryKey:['repos']});
      setActionSuccess(`Merged PR #${selectedPrNum} (${data.mergeCommitHash.slice(0, 7)})`);
    },
    onError: (err) => setActionError(err.message)
  });

  const commentMutation = useMutation({
    mutationFn: ({ filePath, lineNumber, body }) =>
      api.createComment(owner, repo, {
        targetType: 'pull_request',
        targetId: String(selectedPrNum),
        filePath,
        lineNumber,
        body
      }),
    onSuccess: () => {
      setActionError('');
      queryClient.invalidateQueries({ queryKey: ['pull-detail', owner, repo, selectedPrNum] });
    },
    onError: (err) => setActionError(err.message)
  });

  const activeDetail = detailQuery.data?.pullRequest;
  const diffData = detailQuery.data?.diff;
  const conflicts = detailQuery.data?.conflicts || [];
  const comments = detailQuery.data?.comments || [];

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--bf-border)] pb-3">
        <div>
          <div className="flex items-center gap-2">
            <GitPullRequest className="h-4 w-4 text-[var(--bf-accent)]" />
            <h1 className="text-base font-semibold">Pull Requests & Code Review</h1>
          </div>
          <p className="mt-0.5 text-xs text-[var(--bf-text-muted)]">
            Compare branches in unified/split views, add inline line comments, and resolve merge conflicts.
          </p>
        </div>

        {auth.accessToken && canOpen && (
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
            if (valid) createMutation.mutate();
          }}
          className="grid gap-2 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4 text-xs sm:grid-cols-4"
        >
          <input
            required
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="PR Title"
            className="rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2.5 py-1.5 sm:col-span-2"
          />
          <select aria-label="Source branch" className="field10" value={sourceBranch} onChange={e=>setSourceBranch(e.target.value)}>
            <option value="">Source branch</option>
            {names.map(n=><option key={n} value={n} disabled={n===target}>{n}</option>)}
          </select>
          <div className="flex gap-2">
            <select aria-label="Target branch" className="field10 min-w-0 flex-1" value={target} onChange={e=>{
              setTargetBranch(e.target.value);
              if (sourceBranch===e.target.value) setSourceBranch('');
            }}>
              {names.map(n=><option key={n} value={n}>Into {n}</option>)}
            </select>
            <button disabled={!valid || createMutation.isPending}
              type="submit"
              className="rounded bg-[var(--bf-accent)] px-3 py-1.5 font-semibold text-[#090C10]"
            >
              Open
            </button>
          </div>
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

      {branchesQuery.isError && <p role="alert">{branchesQuery.error.message}</p>}
      {creating && branchesQuery.isSuccess && names.length < 2 && <p>Push a second branch to open a pull request.</p>}
      {listQuery.isPending && <p>Loading pull requests…</p>}
      {listQuery.isSuccess && !prs.length && <p className="panel10">No pull requests in {owner}/{repo} yet.</p>}
      {(listQuery.isError || detailQuery.isError) && <p role="alert">{(listQuery.error || detailQuery.error).message}</p>}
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
                  : 'text-[var(--bf-success)]'
              }`}
            >
              {pr.status}
            </span>
          </button>
        ))}
      </div>

      {/* Selected PR Review & Conflict Workspace */}
      {activeDetail && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4 text-xs">
            <div>
              <h2 className="text-sm font-semibold">
                #{activeDetail.number} {activeDetail.title}
              </h2>
              <p className="mt-1 font-mono text-[11px] text-[var(--bf-text-muted)]">
                {activeDetail.targetBranch} ← {activeDetail.sourceBranch}
              </p>
            </div>

            {canMerge && detailQuery.data?.mergeable && activeDetail.status === 'open' && conflicts.length === 0 && (
              <button
                type="button"
                disabled={mergeMutation.isPending}
                onClick={() => (mergeMutation.mutate([]))}
                className="inline-flex items-center gap-1.5 rounded bg-[var(--bf-success)] px-3 py-1.5 text-xs font-semibold text-[#090C10] hover:opacity-90"
              >
                <GitMerge className="h-3.5 w-3.5" />
                <span>Merge Pull Request</span>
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

          {canMerge && conflicts.length > 0 && activeDetail.status === 'open' && (
            <ConflictResolver
              key={`${activeDetail.number}-${conflicts.length}`}
              conflicts={conflicts}
              merging={mergeMutation.isPending}
              onAbortMerge={() => setActionError('Merge aborted — conflict changes discarded.')}
              onCompleteMerge={(resolutions) =>
                mergeMutation.mutate(resolutions)
              }
            />
          )}

          {diffData && (
            <DiffViewer
              files={diffData.files || []}
              summary={diffData.summary}
              comments={comments}
              key={activeDetail.number}
              draftKey={`${auth.user?.id || "guest"}/${owner}/${repo}/pr/${activeDetail.number}`}
              onAddInlineComment={(payload) =>
                commentMutation.mutateAsync(payload)
              }
            />
          )}
        </div>
      )}
    </div>
  );
}
