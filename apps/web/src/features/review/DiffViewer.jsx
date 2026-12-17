import { useEffect, useState } from 'react';
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Columns2,
  MessageSquarePlus,
  Rows3,
  Square
} from 'lucide-react';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore.js';

export function DiffViewer({
  files = [],
  summary = { filesChanged: 0, additions: 0, deletions: 0 },
  comments = [],
  draftKey = null,
  onAddInlineComment
}) {
  const savedDraft = useWorkspaceStore((s) => (draftKey ? s.reviewDrafts[draftKey] : null));
  const setReviewDraft = useWorkspaceStore((s) => s.setReviewDraft);
  const clearReviewDraft = useWorkspaceStore((s) => s.clearReviewDraft);

  const [viewMode, setViewMode] = useState('unified'); // 'unified' | 'split'
  const [collapsedFiles, setCollapsedFiles] = useState(() => new Set());
  const [reviewedFiles, setReviewedFiles] = useState(() => new Set());
  const [activeCommentTarget, setActiveCommentTarget] = useState(
    () => savedDraft?.activeTarget || null
  ); // { filePath, lineNumber }
  const [commentBody, setCommentBody] = useState(() => savedDraft?.body || '');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [commentError, setCommentError] = useState('');

  useEffect(() => {
    if (!draftKey) return;
    setActiveCommentTarget(savedDraft?.activeTarget || null);
    setCommentBody(savedDraft?.body || '');
    setCommentError('');
  }, [draftKey]);

  function updateDraft(nextTarget, nextBody) {
    setActiveCommentTarget(nextTarget);
    setCommentBody(nextBody);
    if (draftKey) {
      setReviewDraft(draftKey, { activeTarget: nextTarget, body: nextBody });
    }
  }

  function toggleCollapse(filePath) {
    setCollapsedFiles((prev) => {
      const next = new Set(prev);
      if (next.has(filePath)) next.delete(filePath);
      else next.add(filePath);
      return next;
    });
  }

  function toggleReviewed(filePath) {
    setReviewedFiles((prev) => {
      const next = new Set(prev);
      if (next.has(filePath)) next.delete(filePath);
      else next.add(filePath);
      return next;
    });
  }

  function commentsForLine(filePath, lineNumber) {
    return comments.filter(
      (c) => c.filePath === filePath && Number(c.lineNumber) === Number(lineNumber)
    );
  }

  async function handleSaveComment(e) {
    e.preventDefault();
    if (!activeCommentTarget || !commentBody.trim() || submittingComment) return;
    setSubmittingComment(true);
    setCommentError('');
    try {
      await onAddInlineComment?.({
        filePath: activeCommentTarget.filePath,
        lineNumber: activeCommentTarget.lineNumber,
        body: commentBody.trim()
      });
      setCommentBody('');
      setActiveCommentTarget(null);
      if (draftKey) clearReviewDraft(draftKey);
    } catch (error) {
      // Preserve activeCommentTarget & commentBody so unsaved comment is never lost
      setCommentError(error?.message || 'Failed to save inline comment.');
    } finally {
      setSubmittingComment(false);
    }
  }

  return (
    <div className="space-y-3">
      {/* Diff Controls Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold">
            {summary.filesChanged} file(s) changed
          </span>
          <span className="font-mono">
            <span className="text-[var(--bf-success)]">+{summary.additions}</span>{' '}
            <span className="text-[var(--bf-danger)]">-{summary.deletions}</span>
          </span>
          <span className="text-[var(--bf-text-muted)]">
            {files.filter(file => reviewedFiles.has(file.filePath)).length}/{files.length} reviewed
          </span>
        </div>

        <div className="flex items-center gap-1 rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] p-0.5">
          <button
            type="button"
            onClick={() => setViewMode('unified')}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs ${
              viewMode === 'unified'
                ? 'bg-[var(--bf-elevated)] text-[var(--bf-accent)]'
                : 'text-[var(--bf-text-muted)]'
            }`}
          >
            <Rows3 className="h-3.5 w-3.5" />
            <span>Unified</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('split')}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs ${
              viewMode === 'split'
                ? 'bg-[var(--bf-elevated)] text-[var(--bf-accent)]'
                : 'text-[var(--bf-text-muted)]'
            }`}
          >
            <Columns2 className="h-3.5 w-3.5" />
            <span>Split</span>
          </button>
        </div>
      </div>

      {/* File Diff Cards */}
      {files.length === 0 ? (
        <div className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-6 text-center text-xs text-[var(--bf-text-muted)]">
          No file differences to review.
        </div>
      ) : (
        files.map((file) => {
          const isCollapsed = collapsedFiles.has(file.filePath);
          const isReviewed = reviewedFiles.has(file.filePath);

          return (
            <section
              key={file.filePath}
              className="overflow-hidden rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)]"
            >
              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--bf-border)] bg-[var(--bf-elevated)] px-3 py-2 text-xs">
                <button
                  type="button"
                  onClick={() => toggleCollapse(file.filePath)}
                  className="inline-flex items-center gap-1.5 font-mono font-medium hover:text-[var(--bf-accent)]"
                >
                  {isCollapsed ? (
                    <ChevronRight className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                  <span>{file.filePath}</span>
                  <span className="text-[11px] text-[var(--bf-text-muted)]">
                    (+{file.additions} / -{file.deletions})
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => toggleReviewed(file.filePath)}
                  className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs ${
                    isReviewed
                      ? 'border-[var(--bf-success)]/50 bg-[var(--bf-success)]/10 text-[var(--bf-success)]'
                      : 'border-[var(--bf-border)] text-[var(--bf-text-muted)] hover:text-[var(--bf-text)]'
                  }`}
                >
                  {isReviewed ? (
                    <CheckSquare className="h-3.5 w-3.5" />
                  ) : (
                    <Square className="h-3.5 w-3.5" />
                  )}
                  <span>{isReviewed ? 'Reviewed' : 'Mark as reviewed'}</span>
                </button>
              </header>

              {!isCollapsed && (
                <div className="overflow-x-auto bg-[var(--bf-bg)] font-mono text-xs">
                  {file.binary ? (
                    <div className="p-4 text-[var(--bf-text-muted)]">Binary files differ</div>
                  ) : viewMode === 'unified' ? (
                    <table className="w-full border-collapse">
                      <tbody>
                        {(file.hunks || []).map((hunk) => (
                          <FragmentHunkUnified
                            key={hunk.header}
                            filePath={file.filePath}
                            hunk={hunk}
                            commentsForLine={commentsForLine}
                            activeCommentTarget={activeCommentTarget}
                            commentBody={commentBody}
                            submittingComment={submittingComment}
                            commentError={commentError}
                            onChangeBody={(val) => updateDraft(activeCommentTarget, val)}
                            onOpenTarget={(target) => {
                              setCommentError('');
                              updateDraft(target, commentBody);
                            }}
                            onCancelComment={() => {
                              setCommentError('');
                              updateDraft(null, '');
                            }}
                            handleSaveComment={handleSaveComment}
                          />
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <table className="w-full border-collapse">
                      <tbody>
                        {(file.splitHunks || []).map((hunk) => (
                          <FragmentHunkSplit key={hunk.header} hunk={hunk} />
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </section>
          );
        })
      )}
    </div>
  );
}

function FragmentHunkUnified({
  filePath,
  hunk,
  commentsForLine,
  activeCommentTarget,
  commentBody,
  submittingComment,
  commentError,
  onChangeBody,
  onOpenTarget,
  onCancelComment,
  handleSaveComment
}) {
  return (
    <>
      <tr className="bg-[var(--bf-elevated)]/60 text-[var(--bf-accent)]">
        <td colSpan={4} className="px-3 py-1 text-[11px]">
          {hunk.header}
        </td>
      </tr>
      {hunk.lines.map((op, idx) => {
        const lineNum = op.newLineNumber || op.oldLineNumber;
        const lineComments = lineNum ? commentsForLine(filePath, lineNum) : [];
        const isCommenting =
          activeCommentTarget?.filePath === filePath &&
          activeCommentTarget?.lineNumber === lineNum &&
          idx >= 0;

        const rowCls =
          op.type === 'insert'
            ? 'bg-[var(--bf-success)]/12 text-[var(--bf-success)]'
            : op.type === 'delete'
              ? 'bg-[var(--bf-danger)]/12 text-[var(--bf-danger)]'
              : 'text-[var(--bf-text)]';

        return (
          <FragmentLineGroup
            key={`${hunk.header}-${idx}`}
            op={op}
            rowCls={rowCls}
            lineNum={lineNum}
            filePath={filePath}
            lineComments={lineComments}
            isCommenting={isCommenting}
            commentBody={commentBody}
            submittingComment={submittingComment}
            commentError={commentError}
            onChangeBody={onChangeBody}
            onOpenTarget={onOpenTarget}
            onCancelComment={onCancelComment}
            handleSaveComment={handleSaveComment}
          />
        );
      })}
    </>
  );
}

function FragmentLineGroup({
  op,
  rowCls,
  lineNum,
  filePath,
  lineComments,
  isCommenting,
  commentBody,
  submittingComment,
  commentError,
  onChangeBody,
  onOpenTarget,
  onCancelComment,
  handleSaveComment
}) {
  return (
    <>
      <tr className={`group ${rowCls}`}>
        <td className="w-10 select-none px-2 py-0.5 text-right text-[11px] text-[var(--bf-text-muted)]">
          {op.oldLineNumber ?? ''}
        </td>
        <td className="w-10 select-none px-2 py-0.5 text-right text-[11px] text-[var(--bf-text-muted)]">
          {op.newLineNumber ?? ''}
        </td>
        <td className="w-7 px-1 py-0.5 text-center">
          {lineNum && (
            <button
              type="button"
              onClick={() => onOpenTarget({ filePath, lineNumber: lineNum })}
              aria-label={`Comment on ${filePath} line ${lineNum}`}
              className="rounded p-0.5 text-[var(--bf-accent)] opacity-40 hover:bg-[var(--bf-elevated)] hover:opacity-100 group-hover:opacity-100"
            >
              <MessageSquarePlus className="h-3 w-3" />
            </button>
          )}
        </td>
        <td className="whitespace-pre px-2 py-0.5">
          {op.type === 'insert' ? '+' : op.type === 'delete' ? '-' : ' '}
          {op.line}
        </td>
      </tr>

      {lineComments.map((c) => (
        <tr key={c.id} className="bg-[var(--bf-surface)] font-sans">
          <td colSpan={4} className="border-y border-[var(--bf-border)] px-6 py-2 text-xs">
            <span className="font-semibold text-[var(--bf-accent)]">Line {c.lineNumber}:</span>{' '}
            <span>{c.body}</span>
          </td>
        </tr>
      ))}

      {isCommenting && (
        <tr className="bg-[var(--bf-surface)] font-sans">
          <td colSpan={4} className="border-y border-[var(--bf-border)] px-6 py-2.5">
            <form onSubmit={handleSaveComment} className="space-y-2">
              <div className="flex flex-wrap gap-2">
                <input
                  value={commentBody}
                  onChange={(e) => onChangeBody(e.target.value)}
                  placeholder={`Add inline review comment on line ${lineNum}...`}
                  className="min-w-[220px] flex-1 rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2.5 py-1 text-xs"
                />
                <button
                  type="submit"
                  disabled={submittingComment}
                  className="rounded bg-[var(--bf-accent)] px-3 py-1 text-xs font-semibold text-[#090C10] disabled:opacity-50"
                >
                  {submittingComment ? 'Saving...' : 'Comment'}
                </button>
                <button
                  type="button"
                  onClick={onCancelComment}
                  className="rounded border border-[var(--bf-border)] px-2.5 py-1 text-xs"
                >
                  Cancel
                </button>
              </div>
              {commentError && (
                <p className="text-[11px] text-[var(--bf-danger)]">
                  {commentError} (Your draft comment has been preserved.)
                </p>
              )}
            </form>
          </td>
        </tr>
      )}
    </>
  );
}

function FragmentHunkSplit({ hunk }) {
  return (
    <>
      <tr className="bg-[var(--bf-elevated)]/60 text-[var(--bf-accent)]">
        <td colSpan={4} className="px-3 py-1 text-[11px]">
          {hunk.header}
        </td>
      </tr>
      {hunk.rows.map((row, idx) => (
        <tr key={`${hunk.header}-s-${idx}`} className="border-b border-[var(--bf-border)]/30">
          <td className="w-10 select-none px-2 py-0.5 text-right text-[11px] text-[var(--bf-text-muted)]">
            {row.leftLineNumber ?? ''}
          </td>
          <td
            className={`w-1/2 whitespace-pre border-r border-[var(--bf-border)] px-2 py-0.5 ${
              row.type === 'delete' || row.type === 'change'
                ? 'bg-[var(--bf-danger)]/12 text-[var(--bf-danger)]'
                : ''
            }`}
          >
            {row.leftText ?? ''}
          </td>
          <td className="w-10 select-none px-2 py-0.5 text-right text-[11px] text-[var(--bf-text-muted)]">
            {row.rightLineNumber ?? ''}
          </td>
          <td
            className={`w-1/2 whitespace-pre px-2 py-0.5 ${
              row.type === 'insert' || row.type === 'change'
                ? 'bg-[var(--bf-success)]/12 text-[var(--bf-success)]'
                : ''
            }`}
          >
            {row.rightText ?? ''}
          </td>
        </tr>
      ))}
    </>
  );
}
