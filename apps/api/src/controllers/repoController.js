import { ValidationError, validateRepoInput } from '../middleware/validate.js';
import { VALID_ROLES } from '../services/permissions.js';

function formatRepo(repo, userId = null, role = null) {
  const starCount = Array.isArray(repo.starredBy) ? repo.starredBy.length : 0;
  const bookmarkCount = Array.isArray(repo.bookmarkedBy) ? repo.bookmarkedBy.length : 0;
  return {
    id: String(repo.id || repo._id),
    ownerId: String(repo.ownerId),
    ownerUsername: repo.ownerUsername,
    name: repo.name,
    fullName: `${repo.ownerUsername}/${repo.name}`,
    description: repo.description || '',
    visibility: repo.visibility,
    archived: Boolean(repo.archived),
    defaultBranch: repo.defaultBranch,
    protectedBranches: repo.protectedBranches || ['main'],
    topics: repo.topics || [],
    starCount,
    bookmarkCount,
    starred: userId ? repo.starredBy.some((id) => String(id) === String(userId)) : false,
    bookmarked: userId ? repo.bookmarkedBy.some((id) => String(id) === String(userId)) : false,
    storageBytes: repo.storageBytes || 0,
    objectCount: repo.objectCount || 0,
    role,
    createdAt: repo.createdAt,
    updatedAt: repo.updatedAt
  };
}

export function createRepoController(store, storage) {
  return {
    async list(req, res, next) {
      try {
        const userId = req.auth?.user?.id || null;
        const workspaceOnly = req.query.scope === 'workspace';
        if (workspaceOnly && !userId) return res.status(401).json({ ok: false, message: 'Sign in to open your workspace.' });
        const repos = await store.listPublicOrUserRepositories(userId, workspaceOnly);
        res.json({
          ok: true,
          repositories: repos.map((r) => formatRepo(r, userId))
        });
      } catch (error) {
        next(error);
      }
    },

    async create(req, res, next) {
      try {
        const input = validateRepoInput(req.body);
        const owner = req.auth.user;

        const existing = await store.findRepository(owner.username, input.name);
        if (existing) {
          res.status(409).json({
            ok: false,
            code: 'REPO_EXISTS',
            message: `Repository "${owner.username}/${input.name}" already exists.`
          });
          return;
        }

        const repo = await store.createRepository({
          ownerId: owner.id,
          ownerUsername: owner.username,
          name: input.name,
          description: input.description,
          visibility: input.visibility,
          defaultBranch: input.defaultBranch,
          protectedBranches: [input.defaultBranch],
          topics: input.topics
        });

        await storage.initRepoStorage(repo.id);
        await store.logActivity({
          repositoryId: repo.id,
          actorId: owner.id,
          action: 'repository.created',
          metadata: { fullName: `${owner.username}/${repo.name}`, visibility: repo.visibility }
        });

        res.status(201).json({ ok: true, repository: formatRepo(repo, owner.id, 'owner') });
      } catch (error) {
        next(error);
      }
    },

    async getOne(req, res) {
      const userId = req.auth?.user?.id || null;
      res.json({
        ok: true,
        repository: formatRepo(req.repo, userId, req.repoRole)
      });
    },

    async update(req, res, next) {
      try {
        const patch = {};
        if (req.body.description !== undefined) {
          const desc = String(req.body.description).trim();
          if (desc.length > 500) throw new ValidationError('description cannot exceed 500 characters');
          patch.description = desc;
        }
        if (req.body.visibility !== undefined) {
          if (req.body.visibility !== 'public' && req.body.visibility !== 'private') {
            throw new ValidationError('visibility must be "public" or "private"');
          }
          patch.visibility = req.body.visibility;
        }
        if (req.body.archived !== undefined) {
          patch.archived = Boolean(req.body.archived);
        }
        if (req.body.defaultBranch !== undefined) {
          const branch = String(req.body.defaultBranch).trim();
          if (!/^[A-Za-z0-9._/-]+$/.test(branch)) throw new ValidationError('invalid defaultBranch');
          patch.defaultBranch = branch;
        }
        if (Array.isArray(req.body.protectedBranches)) {
          patch.protectedBranches = [...new Set(req.body.protectedBranches.map((b) => String(b).trim()).filter(Boolean))];
        }
        if (Array.isArray(req.body.topics)) {
          patch.topics = [...new Set(req.body.topics.map((t) => String(t).trim()).filter(Boolean))].slice(0, 10);
        }

        const updated = await store.updateRepository(req.repo.id, patch);
        await store.logActivity({
          repositoryId: req.repo.id,
          actorId: req.auth.user.id,
          action: 'repository.updated',
          metadata: { fields: Object.keys(patch) }
        });

        res.json({ ok: true, repository: formatRepo(updated, req.auth.user.id, req.repoRole) });
      } catch (error) {
        next(error);
      }
    },

    async remove(req, res, next) {
      try {
        await store.deleteRepository(req.repo.id);
        await storage.deleteRepoStorage(req.repo.id);
        res.json({ ok: true, deleted: `${req.repo.ownerUsername}/${req.repo.name}` });
      } catch (error) {
        next(error);
      }
    },

    async toggleStar(req, res, next) {
      try {
        const result = await store.toggleStar(req.repo.id, req.auth.user.id);
        res.json({ ok: true, ...result });
      } catch (error) {
        next(error);
      }
    },

    async toggleBookmark(req, res, next) {
      try {
        const result = await store.toggleBookmark(req.repo.id, req.auth.user.id);
        res.json({ ok: true, ...result });
      } catch (error) {
        next(error);
      }
    },

    async listMembers(req, res, next) {
      try {
        const ownerUser = await store.findUserById(req.repo.ownerId);
        const members = await store.listMembers(req.repo.id);
        const populated = [];

        if (ownerUser) {
          populated.push({
            userId: ownerUser.id,
            username: ownerUser.username,
            displayName: ownerUser.displayName,
            role: 'owner'
          });
        }

        for (const m of members) {
          const user = await store.findUserById(m.userId);
          if (user && user.id !== ownerUser?.id) {
            populated.push({
              userId: user.id,
              username: user.username,
              displayName: user.displayName,
              role: m.role
            });
          }
        }

        res.json({ ok: true, members: populated });
      } catch (error) {
        next(error);
      }
    },

    async upsertMember(req, res, next) {
      try {
        const username = String(req.body?.username || '').trim().toLowerCase();
        const role = String(req.body?.role || '').trim();

        if (!username || !VALID_ROLES.includes(role) || role === 'owner') {
          throw new ValidationError(
            'Provide a valid username and collaborator role (administrator, maintainer, contributor, viewer).'
          );
        }

        const targetUser = await store.findUserByUsername(username);
        if (!targetUser) {
          res.status(404).json({ ok: false, code: 'USER_NOT_FOUND', message: `User "${username}" not found.` });
          return;
        }
        if (String(targetUser.id) === String(req.repo.ownerId)) {
          throw new ValidationError('Repository owner role cannot be reassigned via collaborator endpoint.');
        }
        if (role === 'administrator' && req.repoRole !== 'owner') {
          res.status(403).json({
            ok: false,
            code: 'FORBIDDEN',
            message: 'Only the repository owner can assign administrator role.'
          });
          return;
        }

        if (req.repoRole !== 'owner' && (await store.findMember(req.repo.id, targetUser.id))?.role === 'administrator') {
          return res.status(403).json({ ok: false, code: 'FORBIDDEN', message: 'Only the owner can change an administrator.' });
        }
        const member = await store.upsertMember(req.repo.id, targetUser.id, role, req.auth.user.id);
        await store.logActivity({
          repositoryId: req.repo.id,
          actorId: req.auth.user.id,
          action: 'member.updated',
          metadata: { targetUsername: targetUser.username, role }
        });

        res.json({
          ok: true,
          member: {
            userId: targetUser.id,
            username: targetUser.username,
            displayName: targetUser.displayName,
            role: member.role
          }
        });
      } catch (error) {
        next(error);
      }
    },

    async removeMember(req, res, next) {
      try {
        const targetUser = await store.findUserByUsername(req.params.username.toLowerCase());
        if (!targetUser) {
          res.status(404).json({ ok: false, code: 'USER_NOT_FOUND', message: 'User not found.' });
          return;
        }
        if (String(targetUser.id) === String(req.repo.ownerId)) {
          throw new ValidationError('Cannot remove repository owner.');
        }

        if (req.repoRole !== 'owner' && (await store.findMember(req.repo.id, targetUser.id))?.role === 'administrator') {
          return res.status(403).json({ ok: false, code: 'FORBIDDEN', message: 'Only the owner can change an administrator.' });
        }
        const removed = await store.removeMember(req.repo.id, targetUser.id);
        if (!removed) {
          res.status(404).json({ ok: false, code: 'MEMBER_NOT_FOUND', message: 'Collaborator not found.' });
          return;
        }

        res.json({ ok: true, removedUsername: targetUser.username });
      } catch (error) {
        next(error);
      }
    }
  };
}
