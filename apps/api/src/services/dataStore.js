import crypto from 'node:crypto';
import {
  AccessToken,
  ActivityLog,
  Comment,
  Issue,
  Notification,
  PullRequest,
  Reference,
  Repository,
  RepositoryMember,
  Review,
  Session,
  TransferSession,
  User
} from '../models/index.js';

function duplicatePullRequest(pr) {
  return Object.assign(new Error('Pull request #' + pr.number + ' is already open for these branches.'), {
    code: 'DUPLICATE_PULL_REQUEST', number: pr.number
  });
}

function norm(doc) {
  if (!doc) return null;
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  obj.id = String(obj._id || obj.id);
  return obj;
}

// Match the string IDs used by the in-memory store and sync controller.
function normalizeTransferSession(doc) {
  const session = norm(doc);
  if (!session) return null;
  for (const key of ['repositoryId', 'userId']) {
    if (session[key] != null) session[key] = String(session[key]);
  }
  return session;
}

/**
 * MongoDB/Mongoose-backed metadata store.
 */
export function createMongooseStore() {
  return {
    kind: 'mongoose',
    async editProfile(id, patch) {
      return norm(await User.findByIdAndUpdate(id, { $set: patch }, { new: true, runValidators: true }));
    },
    async follow(id, username, enabled) {
      await User.updateOne({ _id: id }, { [enabled ? '$addToSet' : '$pull']: { following: username } });
    },
    async followers(username) {
      return (await User.find({ following: username }).select('username').lean()).map(x => x.username);
    },
    async activity(ids, actorId) {
      return ActivityLog.find({ repositoryId: { $in: ids }, ...(actorId && {actorId}) })
        .sort({createdAt:-1}).limit(5000).lean();
    },


    async changeChallenge(id, revision, next) {
      const result = await User.updateOne(
        { _id: id, pendingVerification: true, 'challenge.revision': revision },
        next ? { $set: { challenge: next } }
          : { $unset: { challenge: 1 }, $set: { pendingVerification: false } }
      );
      return result.modifiedCount === 1;
    },

    async createUser(data) {
      return norm(await User.create(data));
    },
    async findUserById(id) {
      return norm(await User.findById(id));
    },
    async findUserByUsername(username) {
      return norm(await User.findOne({ username: username.toLowerCase() }));
    },
    async findUserByEmail(email) {
      return norm(await User.findOne({ email: email.toLowerCase() }));
    },

    async createSession(data) {
      return norm(await Session.create(data));
    },
    async findSessionById(id) {
      return norm(await Session.findById(id));
    },
    async findSessionByRefreshHash(refreshTokenHash) {
      return norm(await Session.findOne({ refreshTokenHash }));
    },
    async listUserSessions(userId) {
      const docs = await Session.find({ userId, revokedAt: null }).sort({ createdAt: -1 });
      return docs.map(norm);
    },
    async revokeSession(sessionId, userId) {
      return norm(
        await Session.findOneAndUpdate(
          { _id: sessionId, userId },
          { $set: { revokedAt: new Date() } },
          { new: true }
        )
      );
    },

    async createAccessToken(data) {
      return norm(await AccessToken.create(data));
    },
    async findAccessTokenByHash(tokenHash) {
      return norm(await AccessToken.findOne({ tokenHash }));
    },
    async listAccessTokens(userId) {
      const docs = await AccessToken.find({ userId, revokedAt: null }).sort({ createdAt: -1 });
      return docs.map(norm);
    },
    async touchAccessToken(tokenId) {
      await AccessToken.findByIdAndUpdate(tokenId, { $set: { lastUsedAt: new Date() } });
    },
    async revokeAccessToken(tokenId, userId) {
      return norm(
        await AccessToken.findOneAndUpdate(
          { _id: tokenId, userId },
          { $set: { revokedAt: new Date() } },
          { new: true }
        )
      );
    },

    async createRepository(data) {
      return norm(
        await Repository.create({
          ...data,
          slug: data.name.toLowerCase(),
          ownerUsername: data.ownerUsername.toLowerCase()
        })
      );
    },
    async findRepository(ownerUsername, repoName) {
      return norm(
        await Repository.findOne({
          ownerUsername: ownerUsername.toLowerCase(),
          slug: repoName.toLowerCase()
        })
      );
    },
    async findRepositoryById(id) {
      return norm(await Repository.findById(id));
    },
    async listPublicOrUserRepositories(userId, workspaceOnly = false) {
      if (!userId) {
        return (await Repository.find({ visibility: 'public' }).sort({ updatedAt: -1 })).map(norm);
      }
      const memberships = await RepositoryMember.find({ userId });
      const memberRepoIds = memberships.map((m) => m.repositoryId);
      const docs = await Repository.find({
        $or: [...(workspaceOnly ? [] : [{ visibility: 'public' }]), { ownerId: userId }, { _id: { $in: memberRepoIds } }]
      }).sort({ updatedAt: -1 });
      return docs.map(norm);
    },
    async updateRepository(repoId, patch) {
      const update = { ...patch };
      if (update.name) update.slug = update.name.toLowerCase();
      return norm(await Repository.findByIdAndUpdate(repoId, { $set: update }, { new: true }));
    },
    async deleteRepository(repoId) {
      await RepositoryMember.deleteMany({ repositoryId: repoId });
      await Reference.deleteMany({ repositoryId: repoId });
      await TransferSession.deleteMany({ repositoryId: repoId });
      await Repository.findByIdAndDelete(repoId);
    },
    async toggleStar(repoId, userId) {
      const repo = await Repository.findById(repoId);
      if (!repo) return null;
      const uid = String(userId);
      const exists = repo.starredBy.some((id) => String(id) === uid);
      if (exists) {
        repo.starredBy = repo.starredBy.filter((id) => String(id) !== uid);
      } else {
        repo.starredBy.push(userId);
      }
      await repo.save();
      return { starred: !exists, starCount: repo.starredBy.length };
    },
    async toggleBookmark(repoId, userId) {
      const repo = await Repository.findById(repoId);
      if (!repo) return null;
      const uid = String(userId);
      const exists = repo.bookmarkedBy.some((id) => String(id) === uid);
      if (exists) {
        repo.bookmarkedBy = repo.bookmarkedBy.filter((id) => String(id) !== uid);
      } else {
        repo.bookmarkedBy.push(userId);
      }
      await repo.save();
      return { bookmarked: !exists, bookmarkCount: repo.bookmarkedBy.length };
    },

    async upsertMember(repositoryId, userId, role, addedBy) {
      return norm(
        await RepositoryMember.findOneAndUpdate(
          { repositoryId, userId },
          { $set: { role, addedBy } },
          { upsert: true, new: true }
        )
      );
    },
    async findMember(repositoryId, userId) {
      return norm(await RepositoryMember.findOne({ repositoryId, userId }));
    },
    async listMembers(repositoryId) {
      const docs = await RepositoryMember.find({ repositoryId }).sort({ createdAt: 1 });
      return docs.map(norm);
    },
    async removeMember(repositoryId, userId) {
      return norm(await RepositoryMember.findOneAndDelete({ repositoryId, userId }));
    },

    async listRepoReferences(repositoryId) {
      const docs = await Reference.find({ repositoryId }).sort({ name: 1 });
      return docs.map(norm);
    },
    async getRepoReference(repositoryId, name) {
      return norm(await Reference.findOne({ repositoryId, name }));
    },
    async compareAndSwapReference(repositoryId, name, expectedOldHash, newHash, updatedBy) {
      if (!expectedOldHash) {
        try {
          const created = await Reference.create({ repositoryId, name, targetHash: newHash, updatedBy });
          return { ok: true, ref: norm(created) };
        } catch (error) {
          if (error.code === 11000) {
            const current = await Reference.findOne({ repositoryId, name });
            return { ok: false, currentHash: current?.targetHash || null };
          }
          throw error;
        }
      }

      const updated = await Reference.findOneAndUpdate(
        { repositoryId, name, targetHash: expectedOldHash },
        { $set: { targetHash: newHash, updatedBy } },
        { new: true }
      );
      if (!updated) {
        const current = await Reference.findOne({ repositoryId, name });
        return { ok: false, currentHash: current?.targetHash || null };
      }
      return { ok: true, ref: norm(updated) };
    },

    async createTransferSession(data) {
      return normalizeTransferSession(await TransferSession.create(data));
    },
    async findTransferSession(sessionId) {
      return normalizeTransferSession(await TransferSession.findById(sessionId));
    },
    async updateTransferSession(sessionId, patch) {
      return normalizeTransferSession(await TransferSession.findByIdAndUpdate(sessionId, { $set: patch }, { new: true }));
    },
    async expireStaleTransferSessions(now = new Date()) {
      const result = await TransferSession.updateMany(
        { status: { $in: ['open', 'uploading'] }, expiresAt: { $lte: now } },
        { $set: { status: 'expired' } }
      );
      return result.modifiedCount || 0;
    },

    async logActivity(data) {
      return norm(await ActivityLog.create(data));
    },

    async createPullRequest(data) {
      const latest = await PullRequest.findOne({ repositoryId: data.repositoryId }).sort({ number: -1 });
      const number = (latest?.number || 0) + 1;
      // Read the number first. Concurrent inserts then compete on the existing
      // unique (repositoryId, number) index, even for simultaneous submissions.
      const { repositoryId, sourceBranch, targetBranch } = data;
      const pair = { repositoryId, sourceBranch, targetBranch, status: 'open' };
      const existing = await PullRequest.findOne(pair);
      if (existing) throw duplicatePullRequest(existing);
      try {
        return norm(await PullRequest.create({ ...data, number }));
      } catch (error) {
        if (error.code !== 11000) throw error;
        const winner = await PullRequest.findOne(pair);
        if (winner) throw duplicatePullRequest(winner);
        throw error;
      }
    },
    async listPullRequests(repositoryId, status = null) {
      const query = { repositoryId };
      if (status) query.status = status;
      return (await PullRequest.find(query).sort({ number: -1 })).map(norm);
    },
    async findPullRequest(repositoryId, number) {
      return norm(await PullRequest.findOne({ repositoryId, number: Number(number) }));
    },
    async updatePullRequest(id, patch) {
      return norm(await PullRequest.findByIdAndUpdate(id, { $set: patch }, { new: true }));
    },

    async createReview(data) {
      return norm(await Review.create(data));
    },
    async listReviews(pullRequestId) {
      return (await Review.find({ pullRequestId }).sort({ createdAt: 1 })).map(norm);
    },

    async createIssue(data) {
      const latest = await Issue.findOne({ repositoryId: data.repositoryId }).sort({ number: -1 });
      const number = (latest?.number || 0) + 1;
      return norm(await Issue.create({ ...data, number }));
    },
    async listIssues(repositoryId, status = null) {
      const query = { repositoryId };
      if (status) query.status = status;
      return (await Issue.find(query).sort({ number: -1 })).map(norm);
    },
    async findIssue(repositoryId, number) {
      return norm(await Issue.findOne({ repositoryId, number: Number(number) }));
    },
    async updateIssue(id, patch) {
      return norm(await Issue.findByIdAndUpdate(id, { $set: patch }, { new: true }));
    },

    async createComment(data) {
      return norm(await Comment.create(data));
    },
    async listComments(repositoryId, targetType, targetId) {
      return (
        await Comment.find({ repositoryId, targetType, targetId: String(targetId) }).sort({
          createdAt: 1
        })
      ).map(norm);
    },

    async createNotification(data) {
      return norm(await Notification.create(data));
    },
    async listNotifications(userId) {
      return (await Notification.find({ userId }).sort({ createdAt: -1 }).limit(50)).map(norm);
    },
    async markNotificationRead(id, userId) {
      return norm(
        await Notification.findOneAndUpdate(
          { _id: id, userId },
          { $set: { readAt: new Date() } },
          { new: true }
        )
      );
    }
  };
}

/**
 * In-memory metadata store implementing the exact same async API contract
 * for isolated Supertest runs when no MongoDB instance is running locally.
 */
export function createMemoryStore() {
  const newId = () => crypto.randomBytes(12).toString('hex');
  const users = new Map();
  const sessions = new Map();
  const tokens = new Map();
  const repos = new Map();
  const members = new Map(); // key: `${repoId}:${userId}`
  const references = new Map(); // key: `${repoId}:${name}`
  const transferSessions = new Map();
  const pullRequests = new Map();
  const reviews = new Map();
  const issues = new Map();
  const comments = new Map();
  const notifications = new Map();
  const activityLogs = [];

  return {
    kind: 'memory',
    async editProfile(id, patch) {
      return { ...Object.assign(users.get(String(id)), patch) };
    },
    async follow(id, username, enabled) {
      const u = users.get(String(id));
      const names = new Set(u.following);
      if (enabled) names.add(username);
      else names.delete(username);
      u.following = [...names];
    },
    async followers(username) {
      return [...users.values()].filter(u => u.following?.includes(username)).map(u=>u.username);
    },
    async activity(ids, actorId) {
      const visible = new Set(ids.map(String));
      return activityLogs.filter(e => visible.has(String(e.repositoryId)) && (!actorId || String(e.actorId) === String(actorId))).slice(-5000).reverse();
    },


    async createUser(data) {
      const id = newId();
      const now = new Date();
      const record = { ...data, id, _id: id, bio: data.bio || '', createdAt: now, updatedAt: now };
      users.set(id, record);
      return { ...record };
    },
    async findUserById(id) {
      const u = users.get(String(id));
      return u ? { ...u } : null;
    },
    async changeChallenge(id, revision, next) {
      const user = users.get(String(id));
      if (!user?.pendingVerification || user.challenge?.revision !== revision) return false;
      user.challenge = next;
      user.pendingVerification = Boolean(next);
      return true;
    },
    async findUserByUsername(username) {
      const target = username.toLowerCase();
      for (const u of users.values()) {
        if (u.username === target) return { ...u };
      }
      return null;
    },
    async findUserByEmail(email) {
      const target = email.toLowerCase();
      for (const u of users.values()) {
        if (u.email === target) return { ...u };
      }
      return null;
    },

    async createSession(data) {
      const id = newId();
      const now = new Date();
      const record = {
        ...data,
        id,
        _id: id,
        userId: String(data.userId),
        revokedAt: null,
        createdAt: now,
        updatedAt: now
      };
      sessions.set(id, record);
      return { ...record };
    },
    async findSessionById(id) {
      const s = sessions.get(String(id));
      return s ? { ...s } : null;
    },
    async findSessionByRefreshHash(refreshTokenHash) {
      for (const s of sessions.values()) {
        if (s.refreshTokenHash === refreshTokenHash) return { ...s };
      }
      return null;
    },
    async listUserSessions(userId) {
      const uid = String(userId);
      return [...sessions.values()]
        .filter((s) => s.userId === uid && !s.revokedAt)
        .sort((a, b) => b.createdAt - a.createdAt);
    },
    async revokeSession(sessionId, userId) {
      const s = sessions.get(String(sessionId));
      if (!s || s.userId !== String(userId)) return null;
      s.revokedAt = new Date();
      return { ...s };
    },

    async createAccessToken(data) {
      const id = newId();
      const now = new Date();
      const record = {
        ...data,
        id,
        _id: id,
        userId: String(data.userId),
        lastUsedAt: null,
        revokedAt: null,
        createdAt: now,
        updatedAt: now
      };
      tokens.set(id, record);
      return { ...record };
    },
    async findAccessTokenByHash(tokenHash) {
      for (const t of tokens.values()) {
        if (t.tokenHash === tokenHash) return { ...t };
      }
      return null;
    },
    async listAccessTokens(userId) {
      const uid = String(userId);
      return [...tokens.values()]
        .filter((t) => t.userId === uid && !t.revokedAt)
        .sort((a, b) => b.createdAt - a.createdAt);
    },
    async touchAccessToken(tokenId) {
      const t = tokens.get(String(tokenId));
      if (t) t.lastUsedAt = new Date();
    },
    async revokeAccessToken(tokenId, userId) {
      const t = tokens.get(String(tokenId));
      if (!t || t.userId !== String(userId)) return null;
      t.revokedAt = new Date();
      return { ...t };
    },

    async createRepository(data) {
      const id = newId();
      const now = new Date();
      const record = {
        id,
        _id: id,
        ownerId: String(data.ownerId),
        ownerUsername: data.ownerUsername.toLowerCase(),
        name: data.name,
        slug: data.name.toLowerCase(),
        description: data.description || '',
        visibility: data.visibility || 'public',
        archived: false,
        defaultBranch: data.defaultBranch || 'main',
        protectedBranches: data.protectedBranches || ['main'],
        topics: data.topics || [],
        starredBy: [],
        bookmarkedBy: [],
        storageBytes: 0,
        objectCount: 0,
        createdAt: now,
        updatedAt: now
      };
      repos.set(id, record);
      return { ...record };
    },
    async findRepository(ownerUsername, repoName) {
      const owner = ownerUsername.toLowerCase();
      const slug = repoName.toLowerCase();
      for (const r of repos.values()) {
        if (r.ownerUsername === owner && r.slug === slug) return { ...r };
      }
      return null;
    },
    async findRepositoryById(id) {
      const r = repos.get(String(id));
      return r ? { ...r } : null;
    },
    async listPublicOrUserRepositories(userId, workspaceOnly = false) {
      const uid = userId ? String(userId) : null;
      const memberRepos = new Set();
      if (uid) {
        for (const m of members.values()) {
          if (m.userId === uid) memberRepos.add(m.repositoryId);
        }
      }
      return [...repos.values()]
        .filter((r) => (!workspaceOnly && r.visibility === 'public') || (uid && (r.ownerId === uid || memberRepos.has(r.id))))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((r) => ({ ...r }));
    },
    async updateRepository(repoId, patch) {
      const r = repos.get(String(repoId));
      if (!r) return null;
      Object.assign(r, patch, { updatedAt: new Date() });
      if (patch.name) r.slug = patch.name.toLowerCase();
      return { ...r };
    },
    async deleteRepository(repoId) {
      const rid = String(repoId);
      repos.delete(rid);
      for (const key of [...members.keys()]) {
        if (key.startsWith(`${rid}:`)) members.delete(key);
      }
      for (const key of [...references.keys()]) {
        if (key.startsWith(`${rid}:`)) references.delete(key);
      }
    },
    async toggleStar(repoId, userId) {
      const r = repos.get(String(repoId));
      if (!r) return null;
      const uid = String(userId);
      const idx = r.starredBy.indexOf(uid);
      if (idx === -1) r.starredBy.push(uid);
      else r.starredBy.splice(idx, 1);
      return { starred: idx === -1, starCount: r.starredBy.length };
    },
    async toggleBookmark(repoId, userId) {
      const r = repos.get(String(repoId));
      if (!r) return null;
      const uid = String(userId);
      const idx = r.bookmarkedBy.indexOf(uid);
      if (idx === -1) r.bookmarkedBy.push(uid);
      else r.bookmarkedBy.splice(idx, 1);
      return { bookmarked: idx === -1, bookmarkCount: r.bookmarkedBy.length };
    },

    async upsertMember(repositoryId, userId, role, addedBy) {
      const key = `${repositoryId}:${userId}`;
      const existing = members.get(key);
      const now = new Date();
      const record = {
        id: existing?.id || newId(),
        repositoryId: String(repositoryId),
        userId: String(userId),
        role,
        addedBy: String(addedBy),
        createdAt: existing?.createdAt || now,
        updatedAt: now
      };
      members.set(key, record);
      return { ...record };
    },
    async findMember(repositoryId, userId) {
      const m = members.get(`${repositoryId}:${userId}`);
      return m ? { ...m } : null;
    },
    async listMembers(repositoryId) {
      const rid = String(repositoryId);
      return [...members.values()].filter((m) => m.repositoryId === rid).map((m) => ({ ...m }));
    },
    async removeMember(repositoryId, userId) {
      const key = `${repositoryId}:${userId}`;
      const existing = members.get(key);
      members.delete(key);
      return existing ? { ...existing } : null;
    },

    async listRepoReferences(repositoryId) {
      const prefix = `${repositoryId}:`;
      return [...references.entries()]
        .filter(([k]) => k.startsWith(prefix))
        .map(([, v]) => ({ ...v }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },
    async getRepoReference(repositoryId, name) {
      const r = references.get(`${repositoryId}:${name}`);
      return r ? { ...r } : null;
    },
    async compareAndSwapReference(repositoryId, name, expectedOldHash, newHash, updatedBy) {
      const key = `${repositoryId}:${name}`;
      const current = references.get(key) || null;
      const currentHash = current ? current.targetHash : null;

      if (currentHash !== (expectedOldHash || null)) {
        return { ok: false, currentHash };
      }

      const now = new Date();
      const record = {
        id: current?.id || newId(),
        repositoryId: String(repositoryId),
        name,
        targetHash: newHash,
        updatedBy: updatedBy ? String(updatedBy) : null,
        createdAt: current?.createdAt || now,
        updatedAt: now
      };
      references.set(key, record);
      return { ok: true, ref: { ...record } };
    },

    async createTransferSession(data) {
      const id = newId();
      const now = new Date();
      const record = {
        ...data,
        id,
        _id: id,
        repositoryId: String(data.repositoryId),
        userId: String(data.userId),
        receivedHashes: [...(data.receivedHashes || [])],
        missingHashes: [...(data.missingHashes || [])],
        bytesTransferred: data.bytesTransferred || 0,
        status: data.status || 'open',
        createdAt: now,
        updatedAt: now
      };
      transferSessions.set(id, record);
      return { ...record };
    },
    async findTransferSession(sessionId) {
      const s = transferSessions.get(String(sessionId));
      return s ? { ...s, receivedHashes: [...s.receivedHashes], missingHashes: [...s.missingHashes] } : null;
    },
    async updateTransferSession(sessionId, patch) {
      const s = transferSessions.get(String(sessionId));
      if (!s) return null;
      Object.assign(s, patch, { updatedAt: new Date() });
      return { ...s, receivedHashes: [...s.receivedHashes], missingHashes: [...s.missingHashes] };
    },
    async expireStaleTransferSessions(now = new Date()) {
      const cutoff = now.getTime();
      let count = 0;
      for (const s of transferSessions.values()) {
        if (
          (s.status === 'open' || s.status === 'uploading') &&
          s.expiresAt &&
          new Date(s.expiresAt).getTime() <= cutoff
        ) {
          s.status = 'expired';
          s.updatedAt = new Date();
          count += 1;
        }
      }
      return count;
    },

    async logActivity(data) {
      const entry = { ...data, id: newId(), createdAt: new Date() };
      activityLogs.push(entry);
      return entry;
    },

    async createPullRequest(data) {
      const rid = String(data.repositoryId);
      let maxNum = 0;
      for (const p of pullRequests.values()) {
        if (p.repositoryId === rid && p.status === 'open' &&
            p.sourceBranch === data.sourceBranch && p.targetBranch === data.targetBranch) {
          throw duplicatePullRequest(p);
        }
        if (p.repositoryId === rid && p.number > maxNum) maxNum = p.number;
      }
      const id = newId();
      const now = new Date();
      const record = {
        ...data,
        id,
        _id: id,
        repositoryId: rid,
        authorId: String(data.authorId),
        number: maxNum + 1,
        status: 'open',
        mergeCommitHash: null,
        createdAt: now,
        updatedAt: now
      };
      pullRequests.set(id, record);
      return { ...record };
    },
    async listPullRequests(repositoryId, status = null) {
      const rid = String(repositoryId);
      return [...pullRequests.values()]
        .filter((p) => p.repositoryId === rid && (!status || p.status === status))
        .sort((a, b) => b.number - a.number)
        .map((p) => ({ ...p }));
    },
    async findPullRequest(repositoryId, number) {
      const rid = String(repositoryId);
      const num = Number(number);
      for (const p of pullRequests.values()) {
        if (p.repositoryId === rid && p.number === num) return { ...p };
      }
      return null;
    },
    async updatePullRequest(id, patch) {
      const p = pullRequests.get(String(id));
      if (!p) return null;
      Object.assign(p, patch, { updatedAt: new Date() });
      return { ...p };
    },

    async createReview(data) {
      const id = newId();
      const now = new Date();
      const record = {
        ...data,
        id,
        _id: id,
        repositoryId: String(data.repositoryId),
        pullRequestId: String(data.pullRequestId),
        reviewerId: String(data.reviewerId),
        createdAt: now,
        updatedAt: now
      };
      reviews.set(id, record);
      return { ...record };
    },
    async listReviews(pullRequestId) {
      const pid = String(pullRequestId);
      return [...reviews.values()]
        .filter((r) => r.pullRequestId === pid)
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((r) => ({ ...r }));
    },

    async createIssue(data) {
      const rid = String(data.repositoryId);
      let maxNum = 0;
      for (const iss of issues.values()) {
        if (iss.repositoryId === rid && iss.number > maxNum) maxNum = iss.number;
      }
      const id = newId();
      const now = new Date();
      const record = {
        ...data,
        id,
        _id: id,
        repositoryId: rid,
        authorId: String(data.authorId),
        number: maxNum + 1,
        status: 'open',
        labels: data.labels || [],
        createdAt: now,
        updatedAt: now
      };
      issues.set(id, record);
      return { ...record };
    },
    async listIssues(repositoryId, status = null) {
      const rid = String(repositoryId);
      return [...issues.values()]
        .filter((i) => i.repositoryId === rid && (!status || i.status === status))
        .sort((a, b) => b.number - a.number)
        .map((i) => ({ ...i }));
    },
    async findIssue(repositoryId, number) {
      const rid = String(repositoryId);
      const num = Number(number);
      for (const i of issues.values()) {
        if (i.repositoryId === rid && i.number === num) return { ...i };
      }
      return null;
    },
    async updateIssue(id, patch) {
      const i = issues.get(String(id));
      if (!i) return null;
      Object.assign(i, patch, { updatedAt: new Date() });
      return { ...i };
    },

    async createComment(data) {
      const id = newId();
      const now = new Date();
      const record = {
        ...data,
        id,
        _id: id,
        repositoryId: String(data.repositoryId),
        targetId: String(data.targetId),
        authorId: String(data.authorId),
        createdAt: now,
        updatedAt: now
      };
      comments.set(id, record);
      return { ...record };
    },
    async listComments(repositoryId, targetType, targetId) {
      const rid = String(repositoryId);
      const tid = String(targetId);
      return [...comments.values()]
        .filter((c) => c.repositoryId === rid && c.targetType === targetType && c.targetId === tid)
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((c) => ({ ...c }));
    },

    async createNotification(data) {
      const id = newId();
      const now = new Date();
      const record = {
        ...data,
        id,
        _id: id,
        userId: String(data.userId),
        readAt: null,
        createdAt: now,
        updatedAt: now
      };
      notifications.set(id, record);
      return { ...record };
    },
    async listNotifications(userId) {
      const uid = String(userId);
      return [...notifications.values()]
        .filter((n) => n.userId === uid)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((n) => ({ ...n }));
    },
    async markNotificationRead(id, userId) {
      const n = notifications.get(String(id));
      if (!n || n.userId !== String(userId)) return null;
      n.readAt = new Date();
      return { ...n };
    }
  };
}
