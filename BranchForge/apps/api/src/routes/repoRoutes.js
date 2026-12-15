import { Router } from 'express';

export function createRepoRouter(controller, { optionalAuth, requireAuth, requireRepoAccess }) {
  const router = Router();

  router.get('/', optionalAuth, controller.list);
  router.post('/', requireAuth, controller.create);

  router.get('/:owner/:repo', optionalAuth, requireRepoAccess('read'), controller.getOne);
  router.patch('/:owner/:repo', requireAuth, requireRepoAccess('admin'), controller.update);
  router.delete('/:owner/:repo', requireAuth, requireRepoAccess('owner'), controller.remove);

  router.post('/:owner/:repo/star', requireAuth, requireRepoAccess('read'), controller.toggleStar);
  router.post('/:owner/:repo/bookmark', requireAuth, requireRepoAccess('read'), controller.toggleBookmark);

  router.get('/:owner/:repo/members', optionalAuth, requireRepoAccess('read'), controller.listMembers);
  router.put('/:owner/:repo/members', requireAuth, requireRepoAccess('admin'), controller.upsertMember);
  router.delete('/:owner/:repo/members/:username', requireAuth, requireRepoAccess('admin'), controller.removeMember);

  return router;
}
