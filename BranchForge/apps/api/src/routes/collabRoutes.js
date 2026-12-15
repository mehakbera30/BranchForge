import { Router } from 'express';

export function createCollabRouter(controller, { optionalAuth, requireAuth, requireRepoAccess }) {
  const router = Router({ mergeParams: true });

  router.get('/pulls', optionalAuth, requireRepoAccess('read'), controller.listPullRequests);
  router.post('/pulls', requireAuth, requireRepoAccess('write'), controller.createPullRequest);
  router.get('/pulls/:number', optionalAuth, requireRepoAccess('read'), controller.getPullRequest);
  router.patch('/pulls/:number', requireAuth, requireRepoAccess('write'), controller.updatePullRequest);
  router.post('/pulls/:number/reviews', requireAuth, requireRepoAccess('read'), controller.submitReview);
  router.post('/pulls/:number/merge', requireAuth, requireRepoAccess('merge'), controller.mergePullRequest);

  router.get('/issues', optionalAuth, requireRepoAccess('read'), controller.listIssues);
  router.post('/issues', requireAuth, requireRepoAccess('write'), controller.createIssue);
  router.patch('/issues/:number', requireAuth, requireRepoAccess('write'), controller.updateIssue);

  router.get('/comments', optionalAuth, requireRepoAccess('read'), controller.listComments);
  router.post('/comments', requireAuth, requireRepoAccess('read'), controller.createComment);

  return router;
}
