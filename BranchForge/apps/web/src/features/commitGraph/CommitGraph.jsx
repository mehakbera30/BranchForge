import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  GitCompare,
  Pause,
  Play,
  RotateCcw,
  Search,
  SkipBack,
  SkipForward,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import { buildDiffHunks, computeMyersDiff, splitLines } from '@branchforge/diff-engine';
import { api } from '../../services/apiClient.js';
import { computeLineage, filterCommits, layoutCommitDag } from './dagLayout.js';

export function CommitGraph({
  commits = [],
  branches = [],
  owner,
  repo,
  demoMode = false,
  onSelectCommit,
  onBrowseSnapshot
}) {
  const [branchFilter, setBranchFilter] = useState('all');
  const [authorFilter, setAuthorFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [selectedHash, setSelectedHash] = useState(null);
  const [compareBase, setCompareBase] = useState('');
  const [compareTarget, setCompareTarget] = useState('');

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef({ active: false, startX: 0, startY: 0, origX: 0, origY: 0 });

  // History replay state (chronological oldest -> newest)
  const [replayCount, setReplayCount] = useState(null); // null = show all
  const [isReplaying, setIsReplaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState(1);

  const filteredCommits = useMemo(
    () =>
      filterCommits(commits, {
        branch: branchFilter,
        author: authorFilter,
        query: searchQuery,
        dateFrom,
        dateTo
      }),
    [commits, branchFilter, authorFilter, searchQuery, dateFrom, dateTo]
  );

  const fullLayout = useMemo(() => layoutCommitDag(filteredCommits), [filteredCommits]);

  // Visible slice during history replay
  const visibleSet = useMemo(() => {
    if (replayCount === null) return null;
    return new Set(fullLayout.nodes.slice(0, replayCount).map((n) => n.hash));
  }, [fullLayout.nodes, replayCount]);

  useEffect(() => {
    if (!isReplaying) return undefined;
    const total = fullLayout.nodes.length;
    if (total === 0) {
      setIsReplaying(false);
      return undefined;
    }

    const intervalMs = Math.round(900 / replaySpeed);
    const timer = setInterval(() => {
      setReplayCount((prev) => {
        const current = prev === null ? 1 : prev;
        if (current >= total) {
          setIsReplaying(false);
          return total;
        }
        const next = current + 1;
        const node = fullLayout.nodes[next - 1];
        if (node) {
          setSelectedHash(node.hash);
          onSelectCommit?.(node);
        }
        return next;
      });
    }, intervalMs);

    return () => clearInterval(timer);
  }, [isReplaying, replaySpeed, fullLayout.nodes, onSelectCommit]);

  const lineage = useMemo(
    () => computeLineage(selectedHash, fullLayout.commitMap, fullLayout.childrenMap),
    [selectedHash, fullLayout.commitMap, fullLayout.childrenMap]
  );

  const liveCompareQuery = useQuery({
    queryKey: ['compare', owner, repo, compareBase, compareTarget],
    queryFn: () => api.compareCommits(owner, repo, compareBase, compareTarget),
    enabled: !demoMode && Boolean(compareBase && compareTarget && compareBase !== compareTarget),
    retry: false
  });

  const demoCompareResult = useMemo(() => {
    if (!demoMode || !compareBase || !compareTarget || compareBase === compareTarget) return null;
    const baseCommit = fullLayout.commitMap.get(compareBase);
    const targetCommit = fullLayout.commitMap.get(compareTarget);
    if (!baseCommit || !targetCommit) return null;

    const ops = computeMyersDiff(
      splitLines(baseCommit.snapshotText || ''),
      splitLines(targetCommit.snapshotText || '')
    );
    const hunks = buildDiffHunks(ops, 2);
    let additions = 0;
    let deletions = 0;
    for (const op of ops) {
      if (op.type === 'insert') additions += 1;
      else if (op.type === 'delete') deletions += 1;
    }
    return {
      summary: { filesChanged: hunks.length > 0 ? 1 : 0, additions, deletions },
      files: hunks.length > 0 ? [{ filePath: 'src/workflow.js', hunks }] : []
    };
  }, [demoMode, compareBase, compareTarget, fullLayout.commitMap]);

  const compareData = demoMode ? demoCompareResult : liveCompareQuery.data;

  function handlePointerDown(e) {
    if (e.target.closest('button')) return;
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y
    };
  }

  function handlePointerMove(e) {
    if (!dragRef.current.active) return;
    setPan({
      x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
      y: dragRef.current.origY + (e.clientY - dragRef.current.startY)
    });
  }

  function handlePointerUp() {
    dragRef.current.active = false;
  }

  function handleNodeClick(node) {
    setSelectedHash(node.hash);
    onSelectCommit?.(node);
  }

  const selectedCommit = selectedHash ? fullLayout.commitMap.get(selectedHash) : null;

  return (
    <div className="space-y-3">
      {/* Filter & Search Toolbar */}
      <div className="flex flex-wrap items-center gap-2 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-2.5 text-xs">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[var(--bf-text-muted)]" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search hash, commit message, author..."
            aria-label="Search commit graph"
            className="w-full rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] py-1 pr-2.5 pl-8 text-xs focus:border-[var(--bf-accent)] focus:outline-none"
          />
        </div>

        <select
          value={branchFilter}
          onChange={(e) => setBranchFilter(e.target.value)}
          aria-label="Filter by branch"
          className="rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2 py-1 text-xs"
        >
          <option value="all">All branches</option>
          {branches.map((b) => (
            <option key={b.name} value={b.name}>
              {b.name}
            </option>
          ))}
        </select>

        <input
          type="text"
          value={authorFilter}
          onChange={(e) => setAuthorFilter(e.target.value)}
          placeholder="Author..."
          aria-label="Filter by author"
          className="w-28 rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2 py-1 text-xs focus:border-[var(--bf-accent)] focus:outline-none"
        />

        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          aria-label="From date"
          className="rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2 py-1 text-xs"
        />
        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          aria-label="To date"
          className="rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2 py-1 text-xs"
        />
      </div>

      {/* Interactive Left-to-Right DAG Canvas */}
      <div className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-bg)]">
        {/* Controls Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--bf-border)] bg-[var(--bf-surface)] px-3 py-2 text-xs">
          <div className="flex items-center gap-3">
            <span className="font-mono text-[11px] text-[var(--bf-text-muted)]">
              Timeline: oldest → newest ({fullLayout.nodes.length} commits)
            </span>
            {selectedHash && (
              <span className="hidden items-center gap-2 text-[11px] sm:flex">
                <span className="text-[var(--bf-accent-secondary)]">
                  ● {lineage.ancestors.size} ancestors
                </span>
                <span className="text-[var(--bf-success)]">
                  ● {lineage.descendants.size} descendants
                </span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* History Replay Controls */}
            <button
              type="button"
              onClick={() => {
                setIsReplaying(false);
                setReplayCount((prev) => Math.max(1, (prev ?? fullLayout.nodes.length) - 1));
              }}
              aria-label="Previous commit in replay"
              className="rounded border border-[var(--bf-border)] p-1 hover:bg-[var(--bf-elevated)]"
            >
              <SkipBack className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (!isReplaying && (replayCount === null || replayCount >= fullLayout.nodes.length)) {
                  setReplayCount(1);
                }
                setIsReplaying((v) => !v);
              }}
              aria-label={isReplaying ? 'Pause history replay' : 'Play history replay'}
              className="inline-flex items-center gap-1 rounded border border-[var(--bf-border)] bg-[var(--bf-elevated)] px-2 py-1 hover:border-[var(--bf-accent)]"
            >
              {isReplaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              <span>{isReplaying ? 'Pause' : 'Replay'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setIsReplaying(false);
                setReplayCount((prev) =>
                  prev === null ? fullLayout.nodes.length : Math.min(fullLayout.nodes.length, prev + 1)
                );
              }}
              aria-label="Next commit in replay"
              className="rounded border border-[var(--bf-border)] p-1 hover:bg-[var(--bf-elevated)]"
            >
              <SkipForward className="h-3.5 w-3.5" />
            </button>
            <select
              value={replaySpeed}
              onChange={(e) => setReplaySpeed(Number(e.target.value))}
              aria-label="Replay speed"
              className="rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-1.5 py-0.5 font-mono text-[11px]"
            >
              <option value={0.5}>0.5×</option>
              <option value={1}>1×</option>
              <option value={2}>2×</option>
            </select>
            {replayCount !== null && (
              <button
                type="button"
                onClick={() => {
                  setIsReplaying(false);
                  setReplayCount(null);
                }}
                className="rounded border border-[var(--bf-border)] px-1.5 py-0.5 text-[11px] hover:bg-[var(--bf-elevated)]"
              >
                Show All
              </button>
            )}

            <span className="mx-1 h-4 w-px bg-[var(--bf-border)]" />

            {/* Zoom & Reset Controls */}
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
              aria-label="Zoom out"
              className="rounded border border-[var(--bf-border)] p-1 hover:bg-[var(--bf-elevated)]"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="w-10 text-center font-mono text-[11px]">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2))))}
              aria-label="Zoom in"
              className="rounded border border-[var(--bf-border)] p-1 hover:bg-[var(--bf-elevated)]"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
                setSelectedHash(null);
              }}
              aria-label="Reset graph view"
              className="rounded border border-[var(--bf-border)] p-1 hover:bg-[var(--bf-elevated)]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Pan/Zoom Viewport */}
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
          onWheel={(e) => {
            if (e.ctrlKey || e.metaKey) {
              e.preventDefault();
              setZoom((z) => Math.min(2, Math.max(0.5, Number((z - e.deltaY * 0.001).toFixed(2)))));
            }
          }}
          className="relative h-72 cursor-grab overflow-hidden active:cursor-grabbing"
        >
          {fullLayout.nodes.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs text-[var(--bf-text-muted)]">
              No commits match current filters.
            </div>
          ) : (
            <div
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: '0 0',
                width: fullLayout.width,
                height: fullLayout.height
              }}
              className="relative transition-transform duration-75"
            >
              <svg
                width={fullLayout.width}
                height={fullLayout.height}
                className="pointer-events-none absolute inset-0"
              >
                {fullLayout.edges.map((edge) => {
                  if (visibleSet && (!visibleSet.has(edge.from) || !visibleSet.has(edge.to))) {
                    return null;
                  }
                  const inLineage =
                    !selectedHash ||
                    ((edge.from === selectedHash || lineage.ancestors.has(edge.from) || lineage.descendants.has(edge.from)) &&
                      (edge.to === selectedHash || lineage.ancestors.has(edge.to) || lineage.descendants.has(edge.to)));

                  const mx = (edge.x1 + edge.x2) / 2;
                  // Route long edges through the space between rows, clear of intervening commits.
                  const pathD = edge.x2 - edge.x1 > 100
                    ? `M ${edge.x1} ${edge.y1} h 18 V ${edge.y1 + 38} H ${edge.x2 - 18} V ${edge.y2} H ${edge.x2}`
                    : `M ${edge.x1} ${edge.y1} C ${mx} ${edge.y1}, ${mx} ${edge.y2}, ${edge.x2} ${edge.y2}`;

                  return (
                    <path
                      key={edge.id}
                      d={pathD} strokeLinejoin="round" strokeLinecap="round"
                      fill="none"
                      stroke={edge.color}
                      strokeWidth={inLineage ? 2.2 : 1.3}
                      strokeDasharray={edge.isMergeEdge ? '5 3' : undefined}
                      opacity={inLineage ? 0.9 : 0.2}
                    />
                  );
                })}
              </svg>

              {fullLayout.nodes.map((node) => {
                if (visibleSet && !visibleSet.has(node.hash)) return null;

                const isSelected = node.hash === selectedHash;
                const isAncestor = lineage.ancestors.has(node.hash);
                const isDescendant = lineage.descendants.has(node.hash);
                const dimmed = selectedHash && !isSelected && !isAncestor && !isDescendant;

                let borderColor = node.color;
                if (isSelected) borderColor = 'var(--bf-accent)';
                else if (isAncestor) borderColor = 'var(--bf-accent-secondary)';
                else if (isDescendant) borderColor = 'var(--bf-success)';

                return (
                  <button
                    key={node.hash}
                    type="button"
                    onClick={() => handleNodeClick(node)}
                    style={{
                      left: node.x - 52,
                      top: node.y - 20,
                      borderColor,
                      opacity: dimmed ? 0.28 : 1
                    }}
                    title={`${node.shortHash} — ${node.message}`}
                    className={`absolute flex h-10 w-[104px] flex-col items-center justify-center rounded-md border-2 bg-[var(--bf-elevated)] px-2 text-center shadow-sm transition-opacity duration-150 hover:opacity-100 ${
                      isSelected ? 'ring-2 ring-[var(--bf-accent)]/40' : ''
                    }`}
                  >
                    <span className="font-mono text-[11px] font-semibold text-[var(--bf-text)]">
                      {node.shortHash}
                    </span>
                    <span className="w-full truncate text-[9px] text-[var(--bf-text-muted)]">
                      {node.refs?.[0] || node.message.split('\n')[0]}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Selected Commit Actions & Two-Commit Compare Bar */}
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-3 text-xs">
          {selectedCommit ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-mono font-semibold text-[var(--bf-accent)]">
                  {selectedCommit.shortHash} · {selectedCommit.author.split('<')[0].trim()}
                </span>
                <span className="font-mono text-[11px] text-[var(--bf-text-muted)]">
                  {selectedCommit.parents.length} parent(s)
                </span>
              </div>
              <p className="text-[var(--bf-text)]">{selectedCommit.message}</p>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onBrowseSnapshot?.(selectedCommit.hash)}
                  className="rounded border border-[var(--bf-border)] bg-[var(--bf-elevated)] px-2.5 py-1 hover:border-[var(--bf-accent)]"
                >
                  Browse Snapshot
                </button>
                <button
                  type="button"
                  onClick={() => setCompareBase(selectedCommit.hash)}
                  className="rounded border border-[var(--bf-border)] px-2.5 py-1 hover:border-[var(--bf-accent)]"
                >
                  Set as Base (A)
                </button>
                <button
                  type="button"
                  onClick={() => setCompareTarget(selectedCommit.hash)}
                  className="rounded border border-[var(--bf-border)] px-2.5 py-1 hover:border-[var(--bf-accent)]"
                >
                  Set as Target (B)
                </button>
              </div>
            </div>
          ) : (
            <p className="text-[var(--bf-text-muted)]">
              Click any commit node in the graph to highlight its ancestors & descendants or inspect its snapshot.
            </p>
          )}
        </div>

        {/* Two-Commit Comparison Selector */}
        <div className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-3 text-xs">
          <div className="mb-2 flex items-center gap-1.5 font-semibold">
            <GitCompare className="h-3.5 w-3.5 text-[var(--bf-accent)]" />
            <span>Compare Two Commits</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={compareBase}
              onChange={(e) => setCompareBase(e.target.value)}
              aria-label="Compare base commit"
              className="min-w-[140px] flex-1 rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2 py-1 font-mono text-xs"
            >
              <option value="">Select Base (A)...</option>
              {fullLayout.nodes.map((n) => (
                <option key={n.hash} value={n.hash}>
                  {n.shortHash} — {n.message.slice(0, 28)}
                </option>
              ))}
            </select>
            <span className="text-[var(--bf-text-muted)]">→</span>
            <select
              value={compareTarget}
              onChange={(e) => setCompareTarget(e.target.value)}
              aria-label="Compare target commit"
              className="min-w-[140px] flex-1 rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2 py-1 font-mono text-xs"
            >
              <option value="">Select Target (B)...</option>
              {fullLayout.nodes.map((n) => (
                <option key={n.hash} value={n.hash}>
                  {n.shortHash} — {n.message.slice(0, 28)}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Comparison Diff Panel */}
      {compareData && (
        <div className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4">
          <div className="mb-3 flex items-center justify-between text-xs">
            <span className="font-semibold">
              Comparison: {compareData.summary.filesChanged} file(s) changed
            </span>
            <span className="font-mono">
              <span className="text-[var(--bf-success)]">+{compareData.summary.additions}</span>{' '}
              <span className="text-[var(--bf-danger)]">-{compareData.summary.deletions}</span>
            </span>
          </div>
          {compareData.files.length === 0 ? (
            <p className="text-xs text-[var(--bf-text-muted)]">No content differences between selected commits.</p>
          ) : (
            <div className="space-y-3">
              {compareData.files.map((file) => (
                <div key={file.filePath} className="overflow-hidden rounded border border-[var(--bf-border)] bg-[var(--bf-bg)]">
                  <div className="border-b border-[var(--bf-border)] bg-[var(--bf-elevated)] px-3 py-1.5 font-mono text-xs">
                    {file.filePath}
                  </div>
                  <pre className="overflow-x-auto p-3 font-mono text-xs">
                    {file.hunks.map((hunk) => (
                      <div key={hunk.header}>
                        <div className="text-[var(--bf-accent)]">{hunk.header}</div>
                        {hunk.lines.map((op, i) => (
                          <div
                            key={i}
                            className={
                              op.type === 'insert'
                                ? 'bg-[var(--bf-success)]/15 text-[var(--bf-success)]'
                                : op.type === 'delete'
                                  ? 'bg-[var(--bf-danger)]/15 text-[var(--bf-danger)]'
                                  : 'text-[var(--bf-text-muted)]'
                            }
                          >
                            {op.type === 'insert' ? '+' : op.type === 'delete' ? '-' : ' '}
                            {op.line}
                          </div>
                        ))}
                      </div>
                    ))}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
