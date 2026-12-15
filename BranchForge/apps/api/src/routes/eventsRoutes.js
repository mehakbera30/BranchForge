import { Router } from 'express';

export function createEventsRouter(controller, { optionalAuth, requireAuth, requireRepoAccess }) {
  const router = Router({ mergeParams: true });

  router.get('/', optionalAuth, requireRepoAccess('read'), controller.list);
  router.get('/stream', optionalAuth, requireRepoAccess('read'), controller.stream);
  router.post('/', requireAuth, requireRepoAccess('write'), controller.ingest);

  return router;
}
