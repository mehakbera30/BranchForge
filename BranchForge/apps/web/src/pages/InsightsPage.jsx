import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Clock, Database, GitBranch, Layers, RefreshCw } from 'lucide-react';
import { api } from '../services/apiClient.js';
import { DEMO_COMMITS } from '../services/demoData.js';

const DEMO_INSIGHTS = {
  isDemo: true,
  historicalLogicalBytes: 1_240_000_000,
  uniqueRawBytes: 420_000_000,
  compressedBytes: 286_000_000,
  objectCount: 4812,
  commitCount: 342,
  branchCount: 12,
  deduplicationRatio: 2.95,
  compressionRatio: 1.47,
  deduplicationSavedBytes: 820_000_000,
  compressionSavedBytes: 134_000_000,
  byTypeCount: { blob: 2910, tree: 1548, commit: 342, tag: 12 },
  contributors: [
    { author: 'Mehak Bera <mehak@example.com>', commits: 248 },
    { author: 'Aarav Sharma <aarav@example.com>', commits: 94 }
  ],
  fileFrequency: [
    { path: 'src/workflow/engine.js', changes: 42 },
    { path: 'src/routes/auth.js', changes: 28 },
    { path: 'package.json', changes: 19 }
  ]
};

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  if (bytes >= 1_000) return `${(bytes / 1_000).toFixed(1)} KB`;
  return `${bytes} B`;
}

export function InsightsPage({
  owner,
  repo,
  commits = [],
  demoMode = false,
  onBrowseSnapshot,
  onCompareWithLatest
}) {
  const [selectedHash, setSelectedHash] = useState(null);

  const insightsQuery = useQuery({
    queryKey: ['insights', owner, repo],
    queryFn: () => api.getInsights(owner, repo),
    enabled: !demoMode,
    retry: false
  });

  const stats = demoMode ? DEMO_INSIGHTS : insightsQuery.data;
  const timelineCommits = demoMode ? [...DEMO_COMMITS].reverse() : commits;
  const latestCommit = timelineCommits[0];

  if (!demoMode && insightsQuery.isLoading) {
    return <div className="h-48 animate-pulse rounded-md bg-[var(--bf-surface)]" />;
  }

  if (!demoMode && insightsQuery.isError) {
    return (
      <div className="flex items-center justify-between rounded-md border border-[var(--bf-danger)]/40 bg-[var(--bf-surface)] p-4 text-xs">
        <span className="text-[var(--bf-danger)]">
          Unable to load insights: {insightsQuery.error.message}
        </span>
        <button
          type="button"
          onClick={() => insightsQuery.refetch()}
          className="inline-flex items-center gap-1 rounded border border-[var(--bf-border)] px-2.5 py-1"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  if (!stats) {
    return (
      <div className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-6 text-xs text-[var(--bf-text-muted)]">
        Push commits to view measured storage intelligence and Repository Time Machine data.
      </div>
    );
  }

  const maxBar = Math.max(stats.historicalLogicalBytes, stats.uniqueRawBytes, stats.compressedBytes, 1);

  return (
    <div className="space-y-5">
      {/* Storage Intelligence Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-[var(--bf-accent)]" />
          <h2 className="text-sm font-semibold">Storage Intelligence</h2>
          {demoMode && (
            <span className="rounded border border-[var(--bf-warning)]/50 bg-[var(--bf-warning)]/10 px-1.5 py-0.5 font-mono text-[10px] text-[var(--bf-warning)]">
              DEMO DATA
            </span>
          )}
        </div>
        <span className="font-mono text-xs text-[var(--bf-text-muted)]">
          Deduplication and Zlib compression reported separately
        </span>
      </div>

      {/* Key Metrics */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-3.5 text-xs">
          <p className="text-[var(--bf-text-muted)]">Historical Size (all snapshots)</p>
          <p className="mt-1 font-mono text-base font-semibold">
            {formatBytes(stats.historicalLogicalBytes)}
          </p>
        </div>
        <div className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-3.5 text-xs">
          <p className="text-[var(--bf-text-muted)]">Unique Content (before Zlib)</p>
          <p className="mt-1 font-mono text-base font-semibold text-[var(--bf-accent)]">
            {formatBytes(stats.uniqueRawBytes)}
          </p>
          <p className="mt-0.5 font-mono text-[11px] text-[var(--bf-success)]">
            {stats.deduplicationRatio}× deduplication
          </p>
        </div>
        <div className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-3.5 text-xs">
          <p className="text-[var(--bf-text-muted)]">Compressed Store (on disk)</p>
          <p className="mt-1 font-mono text-base font-semibold text-[var(--bf-accent-secondary)]">
            {formatBytes(stats.compressedBytes)}
          </p>
          <p className="mt-0.5 font-mono text-[11px] text-[var(--bf-accent-secondary)]">
            {stats.compressionRatio}× Zlib ratio
          </p>
        </div>
        <div className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-3.5 text-xs">
          <p className="text-[var(--bf-text-muted)]">Objects & History</p>
          <p className="mt-1 font-mono text-base font-semibold">{stats.objectCount} objects</p>
          <p className="mt-0.5 font-mono text-[11px] text-[var(--bf-text-muted)]">
            {stats.commitCount} commits across {stats.branchCount} branch(es)
          </p>
        </div>
      </div>

      {/* Deduplication vs Compression Bar Chart */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="space-y-3 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4 text-xs">
          <h3 className="flex items-center gap-1.5 font-semibold">
            <Layers className="h-3.5 w-3.5 text-[var(--bf-accent)]" />
            <span>Deduplication vs. Compression Breakdown</span>
          </h3>
          {[
            { label: 'Logical snapshots', val: stats.historicalLogicalBytes, color: 'bg-[var(--bf-text-muted)]' },
            { label: 'Unique raw objects', val: stats.uniqueRawBytes, color: 'bg-[var(--bf-accent)]' },
            { label: 'Compressed store', val: stats.compressedBytes, color: 'bg-[var(--bf-accent-secondary)]' }
          ].map((bar) => (
            <div key={bar.label} className="space-y-1">
              <div className="flex justify-between">
                <span className="text-[var(--bf-text-muted)]">{bar.label}</span>
                <span className="font-mono">{formatBytes(bar.val)}</span>
              </div>
              <div className="h-2.5 overflow-hidden rounded bg-[var(--bf-bg)]">
                <div
                  className={`h-full ${bar.color}`}
                  style={{ width: `${Math.max(4, Math.round((bar.val / maxBar) * 100))}%` }}
                />
              </div>
            </div>
          ))}
        </section>

        <section className="space-y-2.5 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4 text-xs">
          <h3 className="font-semibold">Contributor Activity & Top Changed Files</h3>
          <div className="space-y-1.5">
            {(stats.contributors || []).map((c) => (
              <div key={c.author} className="flex justify-between font-mono text-[11px]">
                <span className="truncate">{c.author}</span>
                <span className="text-[var(--bf-accent)]">{c.commits} commits</span>
              </div>
            ))}
          </div>
          <div className="border-t border-[var(--bf-border)] pt-2">
            {(stats.fileFrequency || []).slice(0, 5).map((f) => (
              <div key={f.path} className="flex justify-between font-mono text-[11px] text-[var(--bf-text-muted)]">
                <span className="truncate">{f.path}</span>
                <span>{f.changes} edits</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Repository Time Machine */}
      <section className="overflow-hidden rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)]">
        <div className="flex items-center justify-between border-b border-[var(--bf-border)] px-4 py-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <Clock className="h-3.5 w-3.5 text-[var(--bf-accent)]" />
            <span>Repository Time Machine</span>
          </div>
          <span className="text-[11px] text-[var(--bf-text-muted)]">
            Select a historical commit to inspect its snapshot or compare with latest
          </span>
        </div>

        <table className="w-full text-left text-xs">
          <thead className="border-b border-[var(--bf-border)] bg-[var(--bf-elevated)] text-[var(--bf-text-muted)]">
            <tr>
              <th className="px-4 py-2 font-medium">Date</th>
              <th className="px-4 py-2 font-medium">Description</th>
              <th className="px-4 py-2 font-medium">Commit</th>
              <th className="px-4 py-2 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--bf-border)]">
            {timelineCommits.map((c) => (
              <tr
                key={c.hash}
                className={selectedHash === c.hash ? 'bg-[var(--bf-accent)]/10' : 'hover:bg-[var(--bf-elevated)]/50'}
              >
                <td className="px-4 py-2 font-mono text-[11px] text-[var(--bf-text-muted)]">
                  {new Date(c.timestamp).toLocaleDateString()}
                </td>
                <td className="px-4 py-2">{c.message.split('\n')[0]}</td>
                <td className="px-4 py-2 font-mono text-[11px] text-[var(--bf-accent)]">
                  {c.shortHash}
                </td>
                <td className="px-4 py-2 text-right">
                  <div className="inline-flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedHash(c.hash);
                        onBrowseSnapshot?.(c.hash);
                      }}
                      className="rounded border border-[var(--bf-border)] px-2 py-0.5 text-[11px] hover:border-[var(--bf-accent)]"
                    >
                      Browse Snapshot
                    </button>
                    {latestCommit && latestCommit.hash !== c.hash && (
                      <button
                        type="button"
                        onClick={() => onCompareWithLatest?.(c.hash, latestCommit.hash)}
                        className="inline-flex items-center gap-1 rounded border border-[var(--bf-border)] px-2 py-0.5 text-[11px] hover:border-[var(--bf-accent)]"
                      >
                        <GitBranch className="h-3 w-3" />
                        <span>Compare With Latest</span>
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
