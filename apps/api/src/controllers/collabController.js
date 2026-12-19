import { buildTreeFromIndex, findCommonAncestor, flattenTree } from '@branchforge/core';
import { diffBuffers } from '@branchforge/diff-engine';
import { hasConflictMarkers, mergeTreesThreeWay } from '@branchforge/merge-engine';
import { ValidationError } from '../middleware/validate.js';

async function compareFiles(objectStore, targetFiles, sourceFiles) {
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

  return { summary: { filesChanged: diffFiles.length, additions, deletions }, files: diffFiles };
}

// The first parent is the target before merge. The merge tree includes final conflict resolutions.
async function mergedChanges(storage, repo, hash) {
  const objects = storage.getObjectStore(repo.id);
  const merged = await objects.readCommit(hash);
  const previous = await objects.readCommit(merged.parents[0]);
  const diff = await compareFiles(objects, await flattenTree(objects, previous.tree), await flattenTree(objects, merged.tree));
  return { diff, mergeable: true, conflicts: [] };
}

async function computeBranchDiffAndConflicts(store, storage, repo, targetBranch, sourceBranch) {
  const targetRef = await store.getRepoReference(repo.id, `refs/heads/${targetBranch}`);
  const sourceRef = await store.getRepoReference(repo.id, `refs/heads/${sourceBranch}`);
  if (!targetRef || !sourceRef) {
    return null;
  }

  const objectStore = storage.getObjectStore(repo.id);
  const targetHash = targetRef.targetHash;
  const sourceHash = sourceRef.targetHash;

  const targetCommit = await objectStore.readCommit(targetHash);
  const sourceCommit = await objectStore.readCommit(sourceHash);

  const targetFiles = await flattenTree(objectStore, targetCommit.tree);
  const sourceFiles = await flattenTree(objectStore, sourceCommit.tree);

  const diff = await compareFiles(objectStore, targetFiles, sourceFiles);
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
    diff,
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

        const pr = await store.createPullRequest({
          repositoryId: req.repo.id,
          title,
          description,
          authorId: req.auth.user.id,
          sourceBranch,
          targetBranch
        });

        await store.logActivity({
          repositoryId: req.repo.id,
          actorId: req.auth.user.id,
          action: 'pull_request.opened',
          metadata: { number: pr.number, title, sourceBranch, targetBranch }
        });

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
        if (error.code === 'DUPLICATE_PULL_REQUEST') {
          return res.status(409).json({
            ok: false, code: error.code, message: error.message, number: error.number
          });
        }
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

        const reviews = await store.listReviews(pr.id);
        const comments = await store.listComments(req.repo.id, 'pull_request', pr.number);
        const analysis =
          pr.status === 'open'
            ? await computeBranchDiffAndConflicts(
                store,
                storage,
                req.repo,
                pr.targetBranch,
                pr.sourceBranch
              )
            : pr.status === 'merged' && pr.mergeCommitHash
              ? await mergedChanges(storage, req.repo, pr.mergeCommitHash)
              : null;

        res.json({
          ok: true,
          pullRequest: pr,
          reviews,
          comments,
          diff: analysis?.diff || { summary: { filesChanged: 0, additions: 0, deletions: 0 }, files: [] },
          mergeable: analysis ? analysis.mergeable : pr.status === 'merged',
          conflicts: analysis?.conflicts || []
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

        await store.logActivity({repositoryId:req.repo.id, actorId:req.auth.user.id, action:'pull_request.merged', metadata:{number:pr.number}});
        const usage = await storage.measureRepoUsage(req.repo.id);
        await store.updateRepository(req.repo.id, usage);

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
    }
  };
}
