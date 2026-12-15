import { Router } from 'express';

export function createSyncRouter(controller, { optionalAuth, requireAuth, requireRepoAccess }) {
  const router = Router({ mergeParams: true });

  router.get('/refs', optionalAuth, requireRepoAccess('read'), controller.listRefs);

  // Negotiate supports both read (fetch/clone) and write (push)
  router.post(
    '/negotiate',
    optionalAuth,
    (req, res, next) => {
      const action = req.body?.direction === 'push' ? 'write' : 'read';
      if (action === 'write' && !req.auth) {
        res.status(401).json({ ok: false, code: 'AUTH_REQUIRED', message: 'Authentication required to push.' });
        return;
      }
      return requireRepoAccess(action)(req, res, next);
    },
    controller.negotiate
  );

  router.post('/objects/batch', requireAuth, requireRepoAccess('write'), controller.uploadBatch);
  router.post('/push/commit', requireAuth, requireRepoAccess('write'), controller.commitPush);
  router.post('/abort', requireAuth, requireRepoAccess('write'), controller.abortSession);
  router.post('/objects/fetch', optionalAuth, requireRepoAccess('read'), controller.fetchObjects);

  return router;
}
