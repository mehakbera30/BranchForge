import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight } from 'lucide-react';

const CONFLICT_BLOCK_RE =
  /<<<<<<<[^\n]*\n([\s\S]*?)=======\n([\s\S]*?)>>>>>>>[^\n]*(?:\n|$)/g;

/**
 * Parse conflict blocks inside editable merged text to count and resolve them cleanly.
 */
export function parseConflictBlocks(text) {
  const blocks = [];
  const str = String(text || '');
  let match;
  let idx = 0;
  CONFLICT_BLOCK_RE.lastIndex = 0;
  while ((match = CONFLICT_BLOCK_RE.exec(str)) !== null) {
    blocks.push({
      index: idx++,
      start: match.index,
      end: match.index + match[0].length,
      currentChunk: match[1],
      incomingChunk: match[2],
      fullMatch: match[0]
    });
  }
  return blocks;
}

/**
 * Three-panel synchronized merge conflict resolver:
 *  - Panel 1: Current version
 *  - Panel 2: Incoming version
 *  - Panel 3: Editable result with live conflict marker counting
 */
export function ConflictResolver({
  conflicts = [],
  onCompleteMerge,
  onAbortMerge,
  merging = false
}) {
  const [activeFileIdx, setActiveFileIdx] = useState(0);
  const [activeBlockIdx, setActiveBlockIdx] = useState(0);
  const [drafts, setDrafts] = useState(() =>
    Object.fromEntries(conflicts.map((c) => [c.path, c.mergedText || c.currentText || '']))
  );

  const panel1Ref = useRef(null);
  const panel2Ref = useRef(null);
  const panel3Ref = useRef(null);
  const syncingRef = useRef(false);

  const activeConflict = conflicts[activeFileIdx] || conflicts[0];
  const activeDraft = activeConflict ? drafts[activeConflict.path] ?? '' : '';

  const blocksByFile = useMemo(() => {
    const map = {};
    for (const c of conflicts) {
      map[c.path] = parseConflictBlocks(drafts[c.path] ?? '');
    }
    return map;
  }, [conflicts, drafts]);

  const totalUnresolved = useMemo(
    () => Object.values(blocksByFile).reduce((sum, list) => sum + list.length, 0),
    [blocksByFile]
  );

  const activeBlocks = activeConflict ? blocksByFile[activeConflict.path] || [] : [];
  const currentBlock = activeBlocks[activeBlockIdx] || activeBlocks[0] || null;

  function syncScroll(source) {
    if (syncingRef.current) return;
    syncingRef.current = true;
    const top = source.scrollTop;
    for (const ref of [panel1Ref, panel2Ref, panel3Ref]) {
      if (ref.current && ref.current !== source) {
        ref.current.scrollTop = top;
      }
    }
    requestAnimationFrame(() => {
      syncingRef.current = false;
    });
  }

  function applyResolution(choice) {
    if (!activeConflict || !currentBlock) return;
    const replacement =
      choice === 'current'
        ? currentBlock.currentChunk
        : choice === 'incoming'
          ? currentBlock.incomingChunk
          : `${currentBlock.currentChunk}${currentBlock.incomingChunk}`;

    const before = activeDraft.slice(0, currentBlock.start);
    const after = activeDraft.slice(currentBlock.end);
    setDrafts((prev) => ({
      ...prev,
      [activeConflict.path]: `${before}${replacement}${after}`
    }));
    setActiveBlockIdx(0);
  }

  function handleComplete() {
    if (totalUnresolved > 0) return;
    const resolutions = conflicts.map((c) => ({
      path: c.path,
      content: drafts[c.path] ?? ''
    }));
    onCompleteMerge?.(resolutions);
  }

  if (conflicts.length === 0) return null;

  return (
    <div className="space-y-3 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4">
      {/* Top Status & Conflict File Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--bf-border)] pb-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {totalUnresolved > 0 ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--bf-warning)]">
              <AlertTriangle className="h-4 w-4" />
              {totalUnresolved} unresolved conflict(s) across {conflicts.length} file(s)
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--bf-success)]">
              <CheckCircle2 className="h-4 w-4" />
              All conflicts resolved — ready to complete merge
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onAbortMerge}
            className="rounded border border-[var(--bf-danger)]/50 px-3 py-1 text-xs font-medium text-[var(--bf-danger)] hover:bg-[var(--bf-danger)]/10"
          >
            Abort Merge
          </button>
          <button
            type="button"
            disabled={totalUnresolved > 0 || merging}
            onClick={handleComplete}
            className="rounded bg-[var(--bf-accent)] px-3 py-1 text-xs font-semibold text-[#090C10] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {merging ? 'Completing Merge...' : 'Complete Merge'}
          </button>
        </div>
      </div>

      {/* File Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {conflicts.map((c, idx) => {
            const count = (blocksByFile[c.path] || []).length;
            return (
              <button
                key={c.path}
                type="button"
                onClick={() => {
                  setActiveFileIdx(idx);
                  setActiveBlockIdx(0);
                }}
                className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 font-mono text-xs ${
                  idx === activeFileIdx
                    ? 'border-[var(--bf-accent)] bg-[var(--bf-elevated)] text-[var(--bf-accent)]'
                    : 'border-[var(--bf-border)] text-[var(--bf-text-muted)]'
                }`}
              >
                <span>{c.path}</span>
                <span
                  className={`rounded px-1 text-[10px] ${
                    count > 0 ? 'text-[var(--bf-warning)]' : 'text-[var(--bf-success)]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Conflict Block Controls */}
        {activeBlocks.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setActiveBlockIdx((i) => Math.max(0, i - 1))}
              aria-label="Previous conflict"
              className="rounded border border-[var(--bf-border)] p-1 hover:bg-[var(--bf-elevated)]"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="font-mono text-[11px] text-[var(--bf-text-muted)]">
              Conflict {Math.min(activeBlockIdx + 1, activeBlocks.length)}/{activeBlocks.length}
            </span>
            <button
              type="button"
              onClick={() => setActiveBlockIdx((i) => Math.min(activeBlocks.length - 1, i + 1))}
              aria-label="Next conflict"
              className="rounded border border-[var(--bf-border)] p-1 hover:bg-[var(--bf-elevated)]"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => applyResolution('current')}
              className="rounded border border-[var(--bf-accent)]/50 bg-[var(--bf-accent)]/10 px-2 py-1 text-[11px] text-[var(--bf-accent)] hover:bg-[var(--bf-accent)]/20"
            >
              Accept Current
            </button>
            <button
              type="button"
              onClick={() => applyResolution('incoming')}
              className="rounded border border-[var(--bf-accent-secondary)]/50 bg-[var(--bf-accent-secondary)]/10 px-2 py-1 text-[11px] text-[var(--bf-accent-secondary)] hover:bg-[var(--bf-accent-secondary)]/20"
            >
              Accept Incoming
            </button>
            <button
              type="button"
              onClick={() => applyResolution('both')}
              className="rounded border border-[var(--bf-success)]/50 bg-[var(--bf-success)]/10 px-2 py-1 text-[11px] text-[var(--bf-success)] hover:bg-[var(--bf-success)]/20"
            >
              Accept Both
            </button>
          </div>
        )}
      </div>

      {/* Three Synchronized Panels */}
      <div className="grid gap-2.5 lg:grid-cols-3">
        <div className="flex flex-col overflow-hidden rounded border border-[var(--bf-border)] bg-[var(--bf-bg)]">
          <div className="border-b border-[var(--bf-border)] bg-[var(--bf-elevated)] px-3 py-1.5 text-[11px] font-semibold text-[var(--bf-accent)]">
            Current version
          </div>
          <pre
            ref={panel1Ref}
            onScroll={(e) => syncScroll(e.currentTarget)}
            className="h-64 overflow-auto p-3 font-mono text-xs leading-relaxed"
          >
            {activeConflict?.currentText || '(deleted on current)'}
          </pre>
        </div>

        <div className="flex flex-col overflow-hidden rounded border border-[var(--bf-border)] bg-[var(--bf-bg)]">
          <div className="border-b border-[var(--bf-border)] bg-[var(--bf-elevated)] px-3 py-1.5 text-[11px] font-semibold text-[var(--bf-accent-secondary)]">
            Incoming version
          </div>
          <pre
            ref={panel2Ref}
            onScroll={(e) => syncScroll(e.currentTarget)}
            className="h-64 overflow-auto p-3 font-mono text-xs leading-relaxed"
          >
            {activeConflict?.incomingText || '(deleted on incoming)'}
          </pre>
        </div>

        <div className="flex flex-col overflow-hidden rounded border border-[var(--bf-border)] bg-[var(--bf-bg)]">
          <div className="border-b border-[var(--bf-border)] bg-[var(--bf-elevated)] px-3 py-1.5 text-[11px] font-semibold text-[var(--bf-success)]">
            Editable result
          </div>
          <textarea
            ref={panel3Ref}
            onScroll={(e) => syncScroll(e.currentTarget)}
            value={activeDraft}
            onChange={(e) =>
              setDrafts((prev) => ({
                ...prev,
                [activeConflict.path]: e.target.value
              }))
            }
            aria-label={`Editable merge result for ${activeConflict?.path}`}
            spellCheck={false}
            className="h-64 w-full resize-none bg-transparent p-3 font-mono text-xs leading-relaxed text-[var(--bf-text)] focus:outline-none"
          />
        </div>
      </div>
    </div>
  );
}
