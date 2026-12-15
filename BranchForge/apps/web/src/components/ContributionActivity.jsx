import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Calendar, Flame, RefreshCw, Trophy } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '../services/apiClient.js';
import { DEMO_HEATMAP_WEEKS } from '../services/demoData.js';

const HEATMAP_LEVELS = [
  'bg-[var(--bf-elevated)]',
  'bg-[var(--bf-accent)]/25',
  'bg-[var(--bf-accent)]/50',
  'bg-[var(--bf-accent)]/75',
  'bg-[var(--bf-accent)]'
];

export function ContributionActivity({ demoMode = false, authenticated = false, userId = null }) {
  const localTz = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  }, []);

  const currentYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState(currentYear);
  const [page, setPage] = useState(1);
  const [hoveredDay, setHoveredDay] = useState(null);

  const query = useQuery({
    queryKey: ['contributions', userId, selectedYear, localTz, page],
    queryFn: () =>
      api.getContributions({
        year: selectedYear,
        tz: localTz,
        page,
        limit: 8
      }),
    enabled: !demoMode && authenticated,
    retry: false
  });

  if (demoMode) {
    return (
      <section className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-semibold">Contribution Activity</h2>
            <span className="rounded border border-[var(--bf-warning)]/50 bg-[var(--bf-warning)]/10 px-1.5 py-0.5 font-mono text-[10px] text-[var(--bf-warning)]">
              DEMO PATTERN
            </span>
          </div>
          <span className="font-mono text-[11px] text-[var(--bf-text-muted)]">Sample Streaks: 12d / 28d</span>
        </div>
        <div className="flex gap-1 overflow-x-auto pb-1">
          {DEMO_HEATMAP_WEEKS.map((week, wIdx) => (
            <div key={wIdx} className="flex flex-col gap-1">
              {week.map((lvl, dIdx) => (
                <span
                  key={dIdx}
                  title={`Demo contribution level ${lvl}`}
                  className={`h-3 w-3 rounded-[2px] border border-[var(--bf-border)]/40 ${HEATMAP_LEVELS[lvl]}`}
                />
              ))}
            </div>
          ))}
        </div>
      </section>
    );
  }

  if (!authenticated) {
    return (
      <section className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-semibold">Contribution Activity</h2>
          <span className="font-mono text-[11px] text-[var(--bf-text-muted)]">{localTz}</span>
        </div>
        <p className="text-xs text-[var(--bf-text-muted)]">
          Sign in to track your real commit history, pull requests, reviews, and contribution streaks.
        </p>
        <Link
          to="/auth"
          className="mt-3 inline-block rounded border border-[var(--bf-border)] bg-[var(--bf-elevated)] px-3 py-1 text-xs font-medium hover:border-[var(--bf-accent)]"
        >
          Sign in to view activity
        </Link>
      </section>
    );
  }

  if (query.isLoading) {
    return (
      <section className="space-y-3 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4">
        <div className="h-4 w-48 animate-pulse rounded bg-[var(--bf-elevated)]" />
        <div className="h-24 animate-pulse rounded bg-[var(--bf-elevated)]" />
        <div className="h-16 animate-pulse rounded bg-[var(--bf-elevated)]" />
      </section>
    );
  }

  if (query.isError) {
    return (
      <section className="rounded-md border border-[var(--bf-danger)]/40 bg-[var(--bf-surface)] p-4 text-xs">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-semibold text-[var(--bf-danger)]">Failed to load contribution activity</h2>
            <p className="mt-0.5 text-[var(--bf-text-muted)]">{query.error.message}</p>
          </div>
          <button
            type="button"
            onClick={() => query.refetch()}
            className="inline-flex items-center gap-1 rounded border border-[var(--bf-border)] bg-[var(--bf-elevated)] px-2.5 py-1 hover:border-[var(--bf-accent)]"
          >
            <RefreshCw className="h-3 w-3" />
            <span>Retry</span>
          </button>
        </div>
      </section>
    );
  }

  const data = query.data;
  const maxMonth = Math.max(1, ...(data.monthlyActivity || []).map((m) => m.count));

  return (
    <section className="space-y-4 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4">
      {/* Header & Year / Streak Summary */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Calendar className="h-3.5 w-3.5 text-[var(--bf-accent)]" />
          <h2 className="text-xs font-semibold">
            {data.totalContributions} contribution(s) in {data.year}
          </h2>
          <span className="rounded border border-[var(--bf-border)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--bf-text-muted)]">
            {data.timeZone}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="inline-flex items-center gap-1 font-mono text-[11px]">
            <Flame className="h-3.5 w-3.5 text-[var(--bf-warning)]" />
            <span>Current: {data.currentStreak}d</span>
          </span>
          <span className="inline-flex items-center gap-1 font-mono text-[11px]">
            <Trophy className="h-3.5 w-3.5 text-[var(--bf-accent)]" />
            <span>Longest: {data.longestStreak}d</span>
          </span>
          <select
            aria-label="Filter contribution year"
            value={selectedYear}
            onChange={(e) => {
              setSelectedYear(Number(e.target.value));
              setPage(1);
              setHoveredDay(null);
            }}
            className="rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2 py-0.5 font-mono text-xs"
          >
            {(data.availableYears || [currentYear]).map((yr) => (
              <option key={yr} value={yr}>
                {yr}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Heatmap Grid with Interactive Tooltip */}
      <div className="space-y-2">
        <div className="flex gap-1 overflow-x-auto pb-1">
          {(data.weeks || []).map((week, wIdx) => (
            <div key={wIdx} className="flex flex-col gap-1">
              {week.map((day) => {
                const tooltipText = day.inYear
                  ? `${day.date}: ${day.count} contribution(s) (${day.breakdown.commits} commits, ${day.breakdown.pullRequests} PRs, ${day.breakdown.reviews} reviews, ${day.breakdown.comments} comments)`
                  : '';
                return (
                  <button
                    key={day.date}
                    type="button"
                    disabled={!day.inYear}
                    title={tooltipText}
                    aria-label={tooltipText || day.date}
                    onMouseEnter={() => day.inYear && setHoveredDay(day)}
                    onFocus={() => day.inYear && setHoveredDay(day)}
                    className={`h-2.5 w-2.5 rounded-[2px] border border-[var(--bf-border)]/40 transition-transform hover:scale-125 focus:outline-none focus:ring-1 focus:ring-[var(--bf-accent)] ${
                      day.inYear ? HEATMAP_LEVELS[day.level] : 'opacity-20'
                    }`}
                  />
                );
              })}
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--bf-text-muted)]">
          <div className="min-h-[18px] font-mono">
            {hoveredDay ? (
              <span>
                <strong className="text-[var(--bf-text)]">{hoveredDay.date}</strong>: {hoveredDay.count}{' '}
                total ({hoveredDay.breakdown.commits} commits, {hoveredDay.breakdown.pullRequests} PRs,{' '}
                {hoveredDay.breakdown.reviews} reviews, {hoveredDay.breakdown.comments} comments,{' '}
                {hoveredDay.breakdown.events} repo events)
              </span>
            ) : (
              <span>Hover or focus any cell to inspect daily breakdown</span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <span>Less</span>
            {HEATMAP_LEVELS.map((cls, i) => (
              <span key={i} className={`h-2.5 w-2.5 rounded-[2px] border border-[var(--bf-border)]/40 ${cls}`} />
            ))}
            <span>More</span>
          </div>
        </div>
      </div>

      {/* Monthly Activity Bars */}
      <div className="space-y-1.5 border-t border-[var(--bf-border)] pt-3">
        <p className="text-[11px] font-medium text-[var(--bf-text-muted)]">Monthly Activity</p>
        <div className="grid grid-cols-12 items-end gap-1.5 pt-1">
          {(data.monthlyActivity || []).map((m) => {
            const pct = m.count > 0 ? Math.max(12, Math.round((m.count / maxMonth) * 100)) : 4;
            return (
              <div
                key={m.month}
                title={`${m.month} ${data.year}: ${m.count} contributions`}
                className="flex flex-col items-center gap-1"
              >
                <div className="flex h-12 w-full items-end rounded bg-[var(--bf-bg)] p-0.5">
                  <div
                    className={`w-full rounded-sm ${m.count > 0 ? 'bg-[var(--bf-accent)]' : 'bg-[var(--bf-elevated)]'}`}
                    style={{ height: `${pct}%` }}
                  />
                </div>
                <span className="font-mono text-[10px] text-[var(--bf-text-muted)]">{m.month}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Paginated Recent Contributions */}
      <div className="space-y-2 border-t border-[var(--bf-border)] pt-3 text-xs">
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-medium text-[var(--bf-text-muted)]">Recent Activity</p>
          {data.pagination.totalPages > 1 && (
            <div className="flex items-center gap-1.5 font-mono text-[11px]">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded border border-[var(--bf-border)] px-2 py-0.5 disabled:opacity-40"
              >
                Prev
              </button>
              <span>
                {data.pagination.page}/{data.pagination.totalPages}
              </span>
              <button
                type="button"
                disabled={!data.pagination.hasMore}
                onClick={() => setPage((p) => p + 1)}
                className="rounded border border-[var(--bf-border)] px-2 py-0.5 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          )}
        </div>
        {(data.recentActivity || []).length === 0 ? (
          <p className="text-[11px] text-[var(--bf-text-muted)]">
            No recorded activity in {data.year} yet. Push commits or open pull requests to see activity here.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--bf-border)] rounded border border-[var(--bf-border)] bg-[var(--bf-bg)]">
            {data.recentActivity.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-[11px]">
                <span className="truncate">
                  <span className="font-mono text-[var(--bf-accent)]">{item.repositoryFullName}</span>{' '}
                  <span className="text-[var(--bf-text)]">{item.title}</span>
                </span>
                <span className="font-mono text-[var(--bf-text-muted)]">{item.localDate}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
