import { buildTreeFromIndex, findCommonAncestor, flattenTree } from '@branchforge/core';
import { diffBuffers } from '@branchforge/diff-engine';
import { hasConflictMarkers, mergeTreesThreeWay } from '@branchforge/merge-engine';
import { ValidationError } from '../middleware/validate.js';
import { canPerformAction } from '../services/permissions.js';

async function resolveUserIdsByUsernames(store, usernames) {
  if (!Array.isArray(usernames) || usernames.length === 0) return [];
  const users = await store.findUsersByUsernames(usernames);
  return users.map((u) => String(u.id));
}

function summarizeReviews(reviews = []) {
  const latestByReviewer = new Map();
  let approved = 0;
  let changesRequested = 0;
  let commented = 0;
  for (const r of reviews) {
    latestByReviewer.set(String(r.reviewerId), r.state);
  }
  for (const state of latestByReviewer.values()) {
    if (state === 'approved') approved += 1;
    else if (state === 'changes_requested') changesRequested += 1;
    else commented += 1;
  }
  const latestState =
    changesRequested > 0
      ? 'changes_requested'
      : approved > 0
        ? 'approved'
        : reviews.length > 0
          ? 'commented'
          : 'pending';
  return { total: reviews.length, approved, changesRequested, commented, latestState };
}

async function computeQuickConflictStatus(store, storage, repo, targetBranch, sourceBranch) {
  try {
    const targetRef = await store.getRepoReference(repo.id, `refs/heads/${targetBranch}`);
    const sourceRef = await store.getRepoReference(repo.id, `refs/heads/${sourceBranch}`);
    if (!targetRef || !sourceRef) {
      return { mergeable: false, conflictCount: 0, missingBranch: true };
    }
    const objectStore = storage.getObjectStore(repo.id);
    const targetHash = targetRef.targetHash;
    const sourceHash = sourceRef.targetHash;
    const [targetCommit, sourceCommit, mergeBase] = await Promise.all([
      objectStore.readCommit(targetHash),
      objectStore.readCommit(sourceHash),
      findCommonAncestor(objectStore, targetHash, sourceHash)
    ]);
    const [targetFiles, sourceFiles, baseFiles] = await Promise.all([
      flattenTree(objectStore, targetCommit.tree),
      flattenTree(objectStore, sourceCommit.tree),
      mergeBase
        ? objectStore.readCommit(mergeBase).then((c) => flattenTree(objectStore, c.tree))
        : Promise.resolve(new Map())
    ]);
    const preview = await mergeTreesThreeWay(objectStore, baseFiles, targetFiles, sourceFiles, {
      currentLabel: targetBranch,
      incomingLabel: sourceBranch
    });
    return {
      mergeable: preview.clean,
      conflictCount: preview.conflicts.length,
      missingBranch: false
    };
  } catch {
    return { mergeable: false, conflictCount: 0, missingBranch: false };
  }
}

async function computeBranchDiffAndConflicts(store, storage, repo, targetBranch, sourceBranch, mergeHash = null) {
  const objectStore = storage.getObjectStore(repo.id);
  // Merge commits record the exact target and source tips in that order.
  const [targetHash, sourceHash] = mergeHash
    ? (await objectStore.readCommit(mergeHash)).parents
    : await Promise.all([targetBranch, sourceBranch].map(async branch =>
        (await store.getRepoReference(repo.id, `refs/heads/${branch}`))?.targetHash));
  if (!targetHash || !sourceHash) return null;

  const targetCommit = await objectStore.readCommit(targetHash);
  const sourceCommit = await objectStore.readCommit(sourceHash);

  const targetFiles = await flattenTree(objectStore, targetCommit.tree);
  const sourceFiles = await flattenTree(objectStore, sourceCommit.tree);

  const allPaths = [...new Set([...targetFiles.keys(), ...sourceFiles.keys()])].sort();
  const diffFiles = [];
  let additions = 0;
  let deletions = 0;

  for (const filePath of allPaths) {
    const oldEntry = targetFiles.get(filePath) || null;
    const newEntry = sourceFiles.get(filePath) || null;
    if (oldEntry && newEntry && oldEntry.hash === newEntry.hash) continue;

    const status = !oldEntry ? 'added' : !newEntry ? 'deleted' : 'modified';
    const oldBuf = oldEntry ? await objectStore.readBlob(oldEntry.hash) : null;
    const newBuf = newEntry ? await objectStore.readBlob(newEntry.hash) : null;
    const d = diffBuffers(oldBuf, newBuf, { filePath, status });
    if (d.changed) {
      diffFiles.push(d);
      additions += d.additions;
      deletions += d.deletions;
    }
  }

  const mergeBase = await findCommonAncestor(objectStore, targetHash, sourceHash);
  const baseFiles = mergeBase
    ? await flattenTree(objectStore, (await objectStore.readCommit(mergeBase)).tree)
    : new Map();

  const mergePreview = await mergeTreesThreeWay(objectStore, baseFiles, targetFiles, sourceFiles, {
    currentLabel: targetBranch,
    incomingLabel: sourceBranch
  });

  return {
    targetHash,
    sourceHash,
    mergeBase,
    diff: {
      summary: { filesChanged: diffFiles.length, additions, deletions },
      files: diffFiles
    },
    mergeable: mergePreview.clean,
    mergePreview,
    conflicts: mergePreview.conflicts.map((c) => ({
      path: c.path,
      type: c.type,
      message: c.message,
      currentText: c.currentContent ? c.currentContent.toString('utf8') : '',
      incomingText: c.incomingContent ? c.incomingContent.toString('utf8') : '',
      mergedText: c.mergedBuffer ? c.mergedBuffer.toString('utf8') : '',
      regions: c.textConflicts || []
    }))
  };
}

export function createCollabController(store, storage) {
  return {
    async listPullRequests(req, res, next) {
      try {
        const status = req.query.status || null;
        const prs = await store.listPullRequests(req.repo.id, status);
        res.json({ ok: true, pullRequests: prs });
      } catch (error) {
        next(error);
      }
    },

    async createPullRequest(req, res, next) {
      try {
        const title = String(req.body?.title || '').trim();
        const description = String(req.body?.description || '').trim();
        const sourceBranch = String(req.body?.sourceBranch || '').trim();
        const targetBranch = String(req.body?.targetBranch || req.repo.defaultBranch || 'main').trim();

        if (!title || !sourceBranch || !targetBranch) {
          throw new ValidationError('title, sourceBranch, and targetBranch are required.');
        }
        if (sourceBranch === targetBranch) {
          throw new ValidationError('sourceBranch and targetBranch must be different.');
        }

        const srcRef = await store.getRepoReference(req.repo.id, `refs/heads/${sourceBranch}`);
        const tgtRef = await store.getRepoReference(req.repo.id, `refs/heads/${targetBranch}`);
        if (!srcRef || !tgtRef) {
          res.status(404).json({
            ok: false,
            code: 'BRANCH_NOT_FOUND',
            message: 'Both sourceBranch and targetBranch must exist on remote.'
          });
          return;
        }

        const [assigneeIds, reviewerIds] = await Promise.all([
          resolveUserIdsByUsernames(store, req.body?.assignees),
          resolveUserIdsByUsernames(store, req.body?.reviewers)
        ]);

        const pr = await store.createPullRequest({
          repositoryId: req.repo.id,
          title,
          description,
          authorId: req.auth.user.id,
          assigneeIds,
          reviewerIds,
          sourceBranch,
          targetBranch
        });

        await store.logActivity({
          repositoryId: req.repo.id,
          actorId: req.auth.user.id,
          action: 'pull_request.opened',
          metadata: { number: pr.number, title, sourceBranch, targetBranch }
        });

        for (const revId of reviewerIds) {
          if (String(revId) !== String(req.auth.user.id)) {
            await store.createNotification({
              userId: revId,
              repositoryId: req.repo.id,
              type: 'pull_request.review_requested',
              title: `${req.auth.user.username} requested your review on PR #${pr.number}: ${title}`,
              link: `/repo/${req.repo.ownerUsername}/${req.repo.name}`
            });
          }
        }

        if (String(req.repo.ownerId) !== String(req.auth.user.id)) {
          await store.createNotification({
            userId: req.repo.ownerId,
            repositoryId: req.repo.id,
            type: 'pull_request.opened',
            title: `${req.auth.user.username} opened PR #${pr.number}: ${title}`,
            link: `/repo/${req.repo.ownerUsername}/${req.repo.name}`
          });
        }

        res.status(201).json({ ok: true, pullRequest: pr });
      } catch (error) {
        next(error);
      }
    },

    async updatePullRequest(req, res, next) {
      try {
        const pr = await store.findPullRequest(req.repo.id, req.params.number);
        if (!pr) {
          res.status(404).json({ ok: false, code: 'PR_NOT_FOUND', message: 'Pull request not found.' });
          return;
        }
        const patch = {};
        if (req.body.title !== undefined) {
          const title = String(req.body.title).trim();
          if (!title) throw new ValidationError('title cannot be empty.');
          patch.title = title;
        }
        if (req.body.description !== undefined) {
          patch.description = String(req.body.description).trim();
        }
        if (req.body.status !== undefined) {
          if (pr.status === 'merged') {
            res.status(409).json({ ok: false, code: 'PR_ALREADY_MERGED', message: 'Merged pull requests cannot change status.' });
            return;
          }
          if (req.body.status !== 'open' && req.body.status !== 'closed') {
            throw new ValidationError('status must be "open" or "closed".');
          }
          patch.status = req.body.status;
        }
        if (Array.isArray(req.body.assignees)) {
          patch.assigneeIds = await resolveUserIdsByUsernames(store, req.body.assignees);
        }
        if (Array.isArray(req.body.reviewers)) {
          patch.reviewerIds = await resolveUserIdsByUsernames(store, req.body.reviewers);
        }

        const updated = await store.updatePullRequest(pr.id, patch);
        if (patch.status) {
          await store.logActivity({
            repositoryId: req.repo.id,
            actorId: req.auth.user.id,
            action: `pull_request.${patch.status}`,
            metadata: { number: pr.number, title: updated.title }
          });
        }
        res.json({ ok: true, pullRequest: updated });
      } catch (error) {
        next(error);
      }
    },

    async getPullRequest(req, res, next) {
      try {
        const pr = await store.findPullRequest(req.repo.id, req.params.number);
        if (!pr) {
          res.status(404).json({ ok: false, code: 'PR_NOT_FOUND', message: 'Pull request not found.' });
          return;
        }

        const [reviews, comments, relatedUsers] = await Promise.all([
          store.listReviews(pr.id),
          store.listComments(req.repo.id, 'pull_request', pr.number),
          store.findUsersByIds([
            pr.authorId,
            ...(pr.assigneeIds || []),
            ...(pr.reviewerIds || [])
          ])
        ]);
        const userById = new Map(relatedUsers.map((u) => [String(u.id), { id: u.id, username: u.username, displayName: u.displayName }]));
        const analysis =
          (pr.status === 'open' || (pr.status === 'merged' && pr.mergeCommitHash))
            ? await computeBranchDiffAndConflicts(
                store,
                storage,
                req.repo,
                pr.targetBranch,
                pr.sourceBranch, pr.mergeCommitHash
              )
            : null;

        res.json({
          ok: true,
          pullRequest: {
            ...pr,
            author: userById.get(String(pr.authorId)) || null,
            assignees: (pr.assigneeIds || []).map((id) => userById.get(String(id))).filter(Boolean),
            reviewers: (pr.reviewerIds || []).map((id) => userById.get(String(id))).filter(Boolean),
            reviewSummary: summarizeReviews(reviews)
          },
          reviews,
          comments,
          diff: analysis?.diff || { summary: { filesChanged: 0, additions: 0, deletions: 0 }, files: [] },
          mergeable: pr.status === 'merged' || Boolean(analysis?.mergeable),
          conflicts: pr.status === 'merged' ? [] : analysis?.conflicts || [],
          permissions: {
            role: req.repoRole || null,
            canMerge: canPerformAction(req.repoRole, 'merge', { archived: req.repo.archived }),
            canUpdate: canPerformAction(req.repoRole, 'write', { archived: req.repo.archived }),
            canReview: Boolean(req.auth?.user) && canPerformAction(req.repoRole, 'read', { archived: req.repo.archived }),
            canComment: Boolean(req.auth?.user) && canPerformAction(req.repoRole, 'read', { archived: req.repo.archived })
          }
        });
      } catch (error) {
        next(error);
      }
    },

    async submitReview(req, res, next) {
      try {
        const pr = await store.findPullRequest(req.repo.id, req.params.number);
        if (!pr) {
          res.status(404).json({ ok: false, code: 'PR_NOT_FOUND', message: 'Pull request not found.' });
          return;
        }

        const state = String(req.body?.state || '');
        if (!['approved', 'changes_requested', 'commented'].includes(state)) {
          throw new ValidationError('Review state must be approved, changes_requested, or commented.');
        }

        const review = await store.createReview({
          repositoryId: req.repo.id,
          pullRequestId: pr.id,
          reviewerId: req.auth.user.id,
          state,
          body: String(req.body?.body || '').trim()
        });

        await store.logActivity({
          repositoryId: req.repo.id,
          actorId: req.auth.user.id,
          action: 'pull_request.reviewed',
          metadata: { number: pr.number, state }
        });

        if (String(pr.authorId) !== String(req.auth.user.id)) {
          await store.createNotification({
            userId: pr.authorId,
            repositoryId: req.repo.id,
            type: 'pull_request.review',
            title: `${req.auth.user.username} reviewed PR #${pr.number} (${state})`,
            link: `/repo/${req.repo.ownerUsername}/${req.repo.name}`
          });
        }

        res.status(201).json({ ok: true, review });
      } catch (error) {
        next(error);
      }
    },

    async mergePullRequest(req, res, next) {
      try {
        const pr = await store.findPullRequest(req.repo.id, req.params.number);
        if (!pr) {
          res.status(404).json({ ok: false, code: 'PR_NOT_FOUND', message: 'Pull request not found.' });
          return;
        }
        if (pr.status !== 'open') {
          res.status(409).json({ ok: false, code: 'PR_NOT_OPEN', message: `Pull request is already ${pr.status}.` });
          return;
        }

        const analysis = await computeBranchDiffAndConflicts(
          store,
          storage,
          req.repo,
          pr.targetBranch,
          pr.sourceBranch
        );
        if (!analysis) {
          res.status(409).json({ ok: false, code: 'BRANCH_MISSING', message: 'Source or target branch missing.' });
          return;
        }

        const objectStore = storage.getObjectStore(req.repo.id);
        const resolutionMap = new Map();
        if (Array.isArray(req.body?.resolutions)) {
          for (const item of req.body.resolutions) {
            if (item?.path && typeof item.content === 'string') {
              resolutionMap.set(item.path, item.content);
            }
          }
        }

        // Verify all conflicts are resolved cleanly without leftover markers
        if (analysis.conflicts.length > 0) {
          for (const c of analysis.conflicts) {
            if (!resolutionMap.has(c.path)) {
              res.status(409).json({
                ok: false,
                code: 'UNRESOLVED_CONFLICTS',
                message: `Pull request has ${analysis.conflicts.length} unresolved conflict(s).`,
                conflicts: analysis.conflicts
              });
              return;
            }
            const resolvedText = resolutionMap.get(c.path);
            if (hasConflictMarkers(resolvedText)) {
              res.status(400).json({
                ok: false,
                code: 'CONFLICT_MARKERS_REMAIN',
                message: `Unresolved conflict markers remain in "${c.path}".`
              });
              return;
            }
          }
        }

        // Build final tree entries applying manual conflict resolutions
        const finalEntries = [];
        for (const entry of analysis.mergePreview.entries) {
          if (resolutionMap.has(entry.path)) {
            const buf = Buffer.from(resolutionMap.get(entry.path), 'utf8');
            const stored = await storage.putObject(req.repo.id, 'blob', buf);
            finalEntries.push({ path: entry.path, mode: entry.mode, hash: stored.hash });
          } else {
            finalEntries.push({ path: entry.path, mode: entry.mode, hash: entry.hash });
          }
        }

        const { rootTreeHash } = await buildTreeFromIndex(objectStore, finalEntries);
        const mergeMessage =
          String(req.body?.message || '').trim() ||
          `Merge pull request #${pr.number} (${pr.sourceBranch} -> ${pr.targetBranch})`;

        const commitWrite = await objectStore.writeCommit({
          tree: rootTreeHash,
          parents: [analysis.targetHash, analysis.sourceHash],
          author: { name: req.auth.user.displayName, email: req.auth.user.email },
          timestamp: new Date().toISOString(),
          message: mergeMessage
        });

        const cas = await store.compareAndSwapReference(
          req.repo.id,
          `refs/heads/${pr.targetBranch}`,
          analysis.targetHash,
          commitWrite.hash,
          req.auth.user.id
        );
        if (!cas.ok) {
          res.status(409).json({
            ok: false,
            code: 'CONCURRENT_REF_UPDATE',
            message: 'Target branch moved concurrently during merge. Please retry.'
          });
          return;
        }

        const updatedPr = await store.updatePullRequest(pr.id, {
          status: 'merged',
          mergeCommitHash: commitWrite.hash
        });

        const usage = await storage.measureRepoUsage(req.repo.id);
        await store.updateRepository(req.repo.id, usage);

        await store.logActivity({
          repositoryId: req.repo.id,
          actorId: req.auth.user.id,
          action: 'pull_request.merged',
          metadata: { number: pr.number, title: pr.title, mergeCommitHash: commitWrite.hash }
        });

        if (String(pr.authorId) !== String(req.auth.user.id)) {
          await store.createNotification({
            userId: pr.authorId,
            repositoryId: req.repo.id,
            type: 'pull_request.merged',
            title: `PR #${pr.number} merged into ${pr.targetBranch}`,
            link: `/repo/${req.repo.ownerUsername}/${req.repo.name}`
          });
        }

        res.json({
          ok: true,
          pullRequest: updatedPr,
          mergeCommitHash: commitWrite.hash
        });
      } catch (error) {
        next(error);
      }
    },

    async listIssues(req, res, next) {
      try {
        const issues = await store.listIssues(req.repo.id, req.query.status || null);
        res.json({ ok: true, issues });
      } catch (error) {
        next(error);
      }
    },

    async createIssue(req, res, next) {
      try {
        const title = String(req.body?.title || '').trim();
        if (!title) throw new ValidationError('Issue title is required.');
        const issue = await store.createIssue({
          repositoryId: req.repo.id,
          title,
          body: String(req.body?.body || '').trim(),
          authorId: req.auth.user.id,
          labels: Array.isArray(req.body?.labels) ? req.body.labels.slice(0, 8) : []
        });
        await store.logActivity({
          repositoryId: req.repo.id,
          actorId: req.auth.user.id,
          action: 'issue.created',
          metadata: { number: issue.number, title }
        });
        res.status(201).json({ ok: true, issue });
      } catch (error) {
        next(error);
      }
    },

    async updateIssue(req, res, next) {
      try {
        const issue = await store.findIssue(req.repo.id, req.params.number);
        if (!issue) {
          res.status(404).json({ ok: false, code: 'ISSUE_NOT_FOUND', message: 'Issue not found.' });
          return;
        }
        const patch = {};
        if (req.body.status === 'open' || req.body.status === 'closed') patch.status = req.body.status;
        if (req.body.title !== undefined) patch.title = String(req.body.title).trim();
        if (req.body.body !== undefined) patch.body = String(req.body.body).trim();
        const updated = await store.updateIssue(issue.id, patch);
        res.json({ ok: true, issue: updated });
      } catch (error) {
        next(error);
      }
    },

    async listComments(req, res, next) {
      try {
        const targetType = String(req.query.targetType || 'pull_request');
        const targetId = String(req.query.targetId || '');
        const comments = await store.listComments(req.repo.id, targetType, targetId);
        res.json({ ok: true, comments });
      } catch (error) {
        next(error);
      }
    },

    async createComment(req, res, next) {
      try {
        const targetType = String(req.body?.targetType || 'pull_request');
        const targetId = String(req.body?.targetId || '');
        const body = String(req.body?.body || '').trim();
        if (!body || !targetId) {
          throw new ValidationError('targetType, targetId, and body are required.');
        }

        const comment = await store.createComment({
          repositoryId: req.repo.id,
          targetType,
          targetId,
          authorId: req.auth.user.id,
          body,
          filePath: req.body?.filePath || null,
          lineNumber: req.body?.lineNumber ? Number(req.body.lineNumber) : null
        });

        await store.logActivity({
          repositoryId: req.repo.id,
          actorId: req.auth.user.id,
          action: 'comment.created',
          metadata: { targetType, targetId }
        });

        res.status(201).json({ ok: true, comment });
      } catch (error) {
        next(error);
      }
    },

    async listNotifications(req, res, next) {
      try {
        const notifications = await store.listNotifications(req.auth.user.id);
        res.json({ ok: true, notifications });
      } catch (error) {
        next(error);
      }
    },

    async markNotificationRead(req, res, next) {
      try {
        const updated = await store.markNotificationRead(req.params.id, req.auth.user.id);
        if (!updated) {
          res.status(404).json({ ok: false, code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found.' });
          return;
        }
        res.json({ ok: true, notification: updated });
      } catch (error) {
        next(error);
      }
    },

    async listGlobalPullRequests(req, res, next) {
      try {
        const userId = String(req.auth.user.id);
        const scope = String(req.query.scope || 'all');
        const statusFilter = String(req.query.status || 'all');
        const repoFilter = String(req.query.repo || '').trim().toLowerCase();
        const search = String(req.query.q || '').trim().toLowerCase();
        const page = Math.max(1, Number.parseInt(req.query.page || '1', 10) || 1);
        const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit || '15', 10) || 15));

        const accessibleRepos = await store.listAccessibleRepositoriesWithRole(userId);
        const repoMap = new Map(accessibleRepos.map((r) => [String(r.id), r]));
        let scopedRepoIds = accessibleRepos.map((r) => String(r.id));
        if (repoFilter) {
          scopedRepoIds = accessibleRepos
            .filter((r) => `${r.ownerUsername}/${r.name}`.toLowerCase() === repoFilter)
            .map((r) => String(r.id));
        }

        const effectiveStatus =
          scope === 'merged'
            ? 'merged'
            : scope === 'closed'
              ? 'closed'
              : statusFilter !== 'all'
                ? statusFilter
                : null;

        const allPrs = await store.listPullRequestsAcrossRepos(scopedRepoIds, effectiveStatus);
        const prIds = allPrs.map((p) => String(p.id));

        const [allReviews, allComments] = await Promise.all([
          store.listReviewsForPullRequests(prIds),
          store.listCommentsForRepositoryTargets(scopedRepoIds, 'pull_request')
        ]);

        const reviewsByPr = new Map();
        for (const rev of allReviews) {
          const pid = String(rev.pullRequestId);
          if (!reviewsByPr.has(pid)) reviewsByPr.set(pid, []);
          reviewsByPr.get(pid).push(rev);
        }

        const commentsByRepoPr = new Map();
        for (const c of allComments) {
          const key = `${c.repositoryId}:${c.targetId}`;
          if (!commentsByRepoPr.has(key)) commentsByRepoPr.set(key, []);
          commentsByRepoPr.get(key).push(c);
        }

        const filteredPrs = allPrs.filter((pr) => {
          const prReviews = reviewsByPr.get(String(pr.id)) || [];
          const prComments = commentsByRepoPr.get(`${pr.repositoryId}:${pr.number}`) || [];
          const assignees = (pr.assigneeIds || []).map(String);
          const reviewers = (pr.reviewerIds || []).map(String);

          if (scope === 'created' && String(pr.authorId) !== userId) return false;
          if (scope === 'assigned' && !assignees.includes(userId)) return false;
          if (scope === 'review_requested' && !reviewers.includes(userId)) return false;
          if (scope === 'participating') {
            const participated =
              String(pr.authorId) === userId ||
              assignees.includes(userId) ||
              reviewers.includes(userId) ||
              prReviews.some((r) => String(r.reviewerId) === userId) ||
              prComments.some((c) => String(c.authorId) === userId);
            if (!participated) return false;
          }
          if (scope === 'merged' && pr.status !== 'merged') return false;
          if (scope === 'closed' && pr.status !== 'closed') return false;

          if (search) {
            const repoObj = repoMap.get(String(pr.repositoryId));
            const fullName = repoObj ? `${repoObj.ownerUsername}/${repoObj.name}`.toLowerCase() : '';
            const haystack = `#${pr.number} ${pr.title} ${pr.sourceBranch} ${pr.targetBranch} ${fullName}`.toLowerCase();
            if (!haystack.includes(search)) return false;
          }
          return true;
        });

        const total = filteredPrs.length;
        const totalPages = Math.max(1, Math.ceil(total / limit));
        const offset = (page - 1) * limit;
        const pagePrs = filteredPrs.slice(offset, offset + limit);

        const userIds = [];
        for (const pr of pagePrs) {
          userIds.push(pr.authorId, ...(pr.assigneeIds || []), ...(pr.reviewerIds || []));
        }
        const users = await store.findUsersByIds(userIds);
        const userMap = new Map(
          users.map((u) => [String(u.id), { id: u.id, username: u.username, displayName: u.displayName }])
        );

        const enriched = await Promise.all(
          pagePrs.map(async (pr) => {
            const repoObj = repoMap.get(String(pr.repositoryId));
            const prReviews = reviewsByPr.get(String(pr.id)) || [];
            const prComments = commentsByRepoPr.get(`${pr.repositoryId}:${pr.number}`) || [];
            const conflictStatus =
              pr.status === 'open' && repoObj
                ? await computeQuickConflictStatus(
                    store,
                    storage,
                    repoObj,
                    pr.targetBranch,
                    pr.sourceBranch
                  )
                : { mergeable: pr.status === 'merged', conflictCount: 0, missingBranch: false };

            return {
              ...pr,
              repository: repoObj
                ? {
                    id: repoObj.id,
                    ownerUsername: repoObj.ownerUsername,
                    name: repoObj.name,
                    fullName: `${repoObj.ownerUsername}/${repoObj.name}`,
                    visibility: repoObj.visibility,
                    role: repoObj.role
                  }
                : null,
              author: userMap.get(String(pr.authorId)) || null,
              assignees: (pr.assigneeIds || []).map((id) => userMap.get(String(id))).filter(Boolean),
              reviewers: (pr.reviewerIds || []).map((id) => userMap.get(String(id))).filter(Boolean),
              reviewSummary: summarizeReviews(prReviews),
              commentCount: prComments.length,
              conflictStatus,
              permissions: {
                canMerge: canPerformAction(repoObj?.role, 'merge', { archived: repoObj?.archived }),
                canUpdate: canPerformAction(repoObj?.role, 'write', { archived: repoObj?.archived }),
                canReview: canPerformAction(repoObj?.role, 'read', { archived: repoObj?.archived }),
                canComment: canPerformAction(repoObj?.role, 'read', { archived: repoObj?.archived })
              }
            };
          })
        );

        res.json({
          ok: true,
          pullRequests: enriched,
          pagination: {
            page,
            limit,
            total,
            totalPages,
            hasMore: page < totalPages
          },
          repositories: accessibleRepos.map((r) => ({
            id: r.id,
            fullName: `${r.ownerUsername}/${r.name}`,
            ownerUsername: r.ownerUsername,
            name: r.name,
            role: r.role
          }))
        });
      } catch (error) {
        next(error);
      }
    }
  };
}
