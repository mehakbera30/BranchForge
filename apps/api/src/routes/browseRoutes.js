import { Router } from 'express';

export function createBrowseRouter(controller, { optionalAuth, requireRepoAccess }) {
  const router = Router({ mergeParams: true });

  router.get(['/archive','/languages'], optionalAuth, requireRepoAccess('read'), controller.snapshot);
  router.get('/branches', optionalAuth, requireRepoAccess('read'), controller.listBranches);
  router.get('/commits', optionalAuth, requireRepoAccess('read'), controller.listCommits);
  router.get('/tree', optionalAuth, requireRepoAccess('read'), controller.getTree);
  router.get('/blob', optionalAuth, requireRepoAccess('read'), controller.getBlob);
  router.get('/compare', optionalAuth, requireRepoAccess('read'), controller.compareCommits);
  router.get('/insights', optionalAuth, requireRepoAccess('read'), controller.getInsights);

  return router;
}
