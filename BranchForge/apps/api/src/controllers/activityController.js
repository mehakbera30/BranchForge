import { OBJECT_TYPES } from '@branchforge/shared';

function resolveSafeTimeZone(rawTz) {
  const candidate = String(rawTz || 'UTC').trim() || 'UTC';
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: candidate });
    return candidate;
  } catch {
    return 'UTC';
  }
}

function formatDateKeyInTz(dateInput, timeZone) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(d);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  if (!year || !month || !day) return null;
  return `${year}-${month}-${day}`;
}

function addDaysToKey(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return utc.toISOString().slice(0, 10);
}

function getAllDateKeysForYear(year) {
  const keys = [];
  let cur = `${year}-01-01`;
  const end = `${year}-12-31`;
  while (cur <= end) {
    keys.push(cur);
    cur = addDaysToKey(cur, 1);
  }
  return keys;
}

function buildHeatmapWeeks(year, dayCountsMap) {
  const startDate = new Date(Date.UTC(year, 0, 1));
  const endDate = new Date(Date.UTC(year, 11, 31));
  const startDow = startDate.getUTCDay(); // 0 = Sunday
  const gridStart = new Date(startDate);
  gridStart.setUTCDate(gridStart.getUTCDate() - startDow);

  const counts = [];
  for (const entry of dayCountsMap.values()) {
    if (entry.count > 0) counts.push(entry.count);
  }
  const maxCount = counts.length > 0 ? Math.max(...counts) : 0;

  const levelFor = (count) => {
    if (count <= 0) return 0;
    if (maxCount <= 1) return 4;
    const ratio = count / maxCount;
    if (ratio <= 0.25) return 1;
    if (ratio <= 0.5) return 2;
    if (ratio <= 0.75) return 3;
    return 4;
  };

  const weeks = [];
  const cursor = new Date(gridStart);
  while (cursor <= endDate || cursor.getUTCDay() !== 0) {
    const week = [];
    for (let dow = 0; dow < 7; dow += 1) {
      const key = cursor.toISOString().slice(0, 10);
      const inYear = cursor.getUTCFullYear() === year;
      const entry = dayCountsMap.get(key) || {
        date: key,
        count: 0,
        breakdown: { commits: 0, pullRequests: 0, reviews: 0, comments: 0, issues: 0, events: 0 }
      };
      week.push({
        date: key,
        inYear,
        count: inYear ? entry.count : 0,
        level: inYear ? levelFor(entry.count) : 0,
        breakdown: entry.breakdown
      });
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    weeks.push(week);
  }
  return weeks;
}

function computeStreaks(activeDateKeysSet, todayKey) {
  let currentStreak = 0;
  let probe = activeDateKeysSet.has(todayKey) ? todayKey : addDaysToKey(todayKey, -1);
  while (activeDateKeysSet.has(probe)) {
    currentStreak += 1;
    probe = addDaysToKey(probe, -1);
  }

  const sortedDates = [...activeDateKeysSet].sort();
  let longestStreak = 0;
  let running = 0;
  let prev = null;
  for (const d of sortedDates) {
    if (prev && addDaysToKey(prev, 1) === d) {
      running += 1;
    } else {
      running = 1;
    }
    if (running > longestStreak) longestStreak = running;
    prev = d;
  }

  return { currentStreak, longestStreak };
}

function matchesCommitAuthor(commitAuthor, user) {
  if (!commitAuthor || !user) return false;
  const raw = String(commitAuthor).toLowerCase();
  const email = user.email ? String(user.email).toLowerCase() : '';
  const username = user.username ? String(user.username).toLowerCase() : '';
  const displayName = user.displayName ? String(user.displayName).toLowerCase() : '';
  if (email && raw.includes(`<${email}>`)) return true;
  if (email && raw.includes(email)) return true;
  if (username && (raw === username || raw.startsWith(`${username} <`))) return true;
  if (displayName && (raw === displayName || raw.startsWith(`${displayName} <`))) return true;
  return false;
}

async function collectRepoCommitsForUser(store, storage, repo, targetUser) {
  const refs = await store.listRepoReferences(repo.id);
  const branchTips = refs.filter((r) => r.name.startsWith('refs/heads/')).map((r) => r.targetHash);
  if (branchTips.length === 0) return [];

  const objectStore = storage.getObjectStore(repo.id);
  const visited = new Set();
  const queue = [...branchTips];
  const matchedCommits = [];
  const MAX_VISITED = 2000;

  while (queue.length > 0 && visited.size < MAX_VISITED) {
    const hash = queue.shift();
    if (!hash || visited.has(hash)) continue;
    visited.add(hash);

    let obj;
    try {
      obj = await objectStore.readObject(hash);
      if (obj.type !== OBJECT_TYPES.COMMIT) continue;
    } catch {
      continue;
    }

    const commit = await objectStore.readCommit(hash);
    if (matchesCommitAuthor(commit.author, targetUser)) {
      matchedCommits.push({
        id: `commit:${repo.id}:${hash}`,
        type: 'commit',
        action: 'commit.authored',
        title: commit.message.split('\n')[0],
        commitHash: hash,
        repositoryId: repo.id,
        repositoryFullName: `${repo.ownerUsername}/${repo.name}`,
        timestamp: commit.timestamp
      });
    }

    for (const parent of commit.parents || []) {
      if (!visited.has(parent)) queue.push(parent);
    }
  }

  return matchedCommits;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function createActivityController(store, storage) {
  return {
    async getContributions(req, res, next) {
      try {
        let targetUser = req.auth?.user || null;
        if (req.params.username) {
          targetUser = await store.findUserByUsername(req.params.username);
          if (!targetUser) {
            res.status(404).json({ ok: false, code: 'USER_NOT_FOUND', message: 'User not found.' });
            return;
          }
        }
        if (!targetUser) {
          res.status(401).json({ ok: false, code: 'AUTH_REQUIRED', message: 'Authentication required.' });
          return;
        }

        const timeZone = resolveSafeTimeZone(req.query.tz);
        const todayKey = formatDateKeyInTz(new Date(), timeZone);
        const currentYear = Number(todayKey.slice(0, 4));
        const parsedYear = Number.parseInt(req.query.year || String(currentYear), 10);
        const selectedYear =
          Number.isFinite(parsedYear) && parsedYear >= 2000 && parsedYear <= 2100
            ? parsedYear
            : currentYear;

        const page = Math.max(1, Number.parseInt(req.query.page || '1', 10) || 1);
        const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit || '15', 10) || 15));

        const viewerId = req.auth?.user?.id || null;
        const accessibleRepos = await store.listAccessibleRepositoriesWithRole(viewerId);
        const repoMap = new Map(accessibleRepos.map((r) => [String(r.id), r]));
        const visibleRepoIds = accessibleRepos.map((r) => String(r.id));

        // Fetch collaboration + repo events scoped strictly to visible repositories
        const [activityLogs, pullRequests, reviews, issues, comments, ...repoCommitLists] =
          await Promise.all([
            store.listUserActivityLogs(targetUser.id, { repositoryIds: visibleRepoIds }),
            store.listUserPullRequestsByAuthor(targetUser.id, { repositoryIds: visibleRepoIds }),
            store.listUserReviewsByReviewer(targetUser.id, { repositoryIds: visibleRepoIds }),
            store.listUserIssuesByAuthor(targetUser.id, { repositoryIds: visibleRepoIds }),
            store.listUserCommentsByAuthor(targetUser.id, { repositoryIds: visibleRepoIds }),
            ...accessibleRepos.map((repo) =>
              collectRepoCommitsForUser(store, storage, repo, targetUser)
            )
          ]);

        // Deduplicate commits across repos/branches by repo+hash
        const commitMap = new Map();
        for (const list of repoCommitLists) {
          for (const item of list) {
            if (!commitMap.has(item.id)) commitMap.set(item.id, item);
          }
        }

        // Normalize into contribution events without double-counting PR/Review/Issue/Comment actions
        const DEDICATED_ACTIONS = new Set([
          'pull_request.opened',
          'pull_request.reviewed',
          'issue.created',
          'comment.created'
        ]);

        const allEvents = [];
        for (const c of commitMap.values()) {
          allEvents.push({ ...c, category: 'commits' });
        }
        for (const pr of pullRequests) {
          const r = repoMap.get(String(pr.repositoryId));
          allEvents.push({
            id: `pr:${pr.id}`,
            type: 'pull_request',
            action: 'pull_request.opened',
            title: `Opened PR #${pr.number}: ${pr.title}`,
            repositoryId: pr.repositoryId,
            repositoryFullName: r ? `${r.ownerUsername}/${r.name}` : 'repository',
            timestamp: pr.createdAt,
            category: 'pullRequests'
          });
        }
        for (const rev of reviews) {
          const r = repoMap.get(String(rev.repositoryId));
          allEvents.push({
            id: `review:${rev.id}`,
            type: 'review',
            action: 'pull_request.reviewed',
            title: `Submitted review (${rev.state})`,
            repositoryId: rev.repositoryId,
            repositoryFullName: r ? `${r.ownerUsername}/${r.name}` : 'repository',
            timestamp: rev.createdAt,
            category: 'reviews'
          });
        }
        for (const iss of issues) {
          const r = repoMap.get(String(iss.repositoryId));
          allEvents.push({
            id: `issue:${iss.id}`,
            type: 'issue',
            action: 'issue.created',
            title: `Opened issue #${iss.number}: ${iss.title}`,
            repositoryId: iss.repositoryId,
            repositoryFullName: r ? `${r.ownerUsername}/${r.name}` : 'repository',
            timestamp: iss.createdAt,
            category: 'issues'
          });
        }
        for (const cm of comments) {
          const r = repoMap.get(String(cm.repositoryId));
          allEvents.push({
            id: `comment:${cm.id}`,
            type: 'comment',
            action: 'comment.created',
            title: `Commented on ${cm.targetType.replace('_', ' ')} #${cm.targetId}`,
            repositoryId: cm.repositoryId,
            repositoryFullName: r ? `${r.ownerUsername}/${r.name}` : 'repository',
            timestamp: cm.createdAt,
            category: 'comments'
          });
        }
        for (const log of activityLogs) {
          if (DEDICATED_ACTIONS.has(log.action)) continue;
          const r = log.repositoryId ? repoMap.get(String(log.repositoryId)) : null;
          if (log.repositoryId && !r) continue;
          allEvents.push({
            id: `log:${log.id}`,
            type: 'event',
            action: log.action,
            title: log.action.replace('.', ' '),
            repositoryId: log.repositoryId,
            repositoryFullName: r ? `${r.ownerUsername}/${r.name}` : 'account',
            timestamp: log.createdAt,
            category: log.action === 'pull_request.merged' ? 'pullRequests' : 'events'
          });
        }

        const yearsSet = new Set([currentYear]);
        const activeDatesAllTime = new Set();
        const yearDayMap = new Map();
        for (const key of getAllDateKeysForYear(selectedYear)) {
          yearDayMap.set(key, {
            date: key,
            count: 0,
            breakdown: { commits: 0, pullRequests: 0, reviews: 0, comments: 0, issues: 0, events: 0 }
          });
        }

        const monthlyActivity = MONTH_NAMES.map((month, idx) => ({
          month,
          monthIndex: idx,
          count: 0,
          commits: 0,
          pullRequests: 0,
          reviews: 0,
          comments: 0,
          issues: 0,
          events: 0
        }));

        const breakdown = {
          commits: 0,
          pullRequests: 0,
          reviews: 0,
          comments: 0,
          issues: 0,
          events: 0
        };

        const yearEvents = [];
        for (const ev of allEvents) {
          const localDate = formatDateKeyInTz(ev.timestamp, timeZone);
          if (!localDate) continue;
          const evYear = Number(localDate.slice(0, 4));
          yearsSet.add(evYear);
          activeDatesAllTime.add(localDate);

          if (evYear === selectedYear) {
            const bucket = yearDayMap.get(localDate);
            if (bucket) {
              bucket.count += 1;
              bucket.breakdown[ev.category] += 1;
            }
            const monthIdx = Number(localDate.slice(5, 7)) - 1;
            if (monthlyActivity[monthIdx]) {
              monthlyActivity[monthIdx].count += 1;
              monthlyActivity[monthIdx][ev.category] += 1;
            }
            breakdown[ev.category] += 1;
            yearEvents.push({ ...ev, localDate });
          }
        }

        yearEvents.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
        const totalEvents = yearEvents.length;
        const totalPages = Math.max(1, Math.ceil(totalEvents / limit));
        const offset = (page - 1) * limit;
        const recentActivity = yearEvents.slice(offset, offset + limit);

        const activeDatesInYear = new Set(
          [...yearDayMap.values()].filter((d) => d.count > 0).map((d) => d.date)
        );
        const { currentStreak } = computeStreaks(activeDatesAllTime, todayKey);
        const { longestStreak } = computeStreaks(activeDatesInYear, `${selectedYear}-12-31`);

        const weeks = buildHeatmapWeeks(selectedYear, yearDayMap);

        res.json({
          ok: true,
          user: { id: targetUser.id, username: targetUser.username, displayName: targetUser.displayName },
          year: selectedYear,
          timeZone,
          availableYears: [...yearsSet].sort((a, b) => b - a),
          totalContributions: totalEvents,
          currentStreak,
          longestStreak,
          breakdown,
          monthlyActivity,
          weeks,
          days: [...yearDayMap.values()],
          recentActivity,
          pagination: {
            page,
            limit,
            total: totalEvents,
            totalPages,
            hasMore: page < totalPages
          }
        });
      } catch (error) {
        next(error);
      }
    }
  };
}
