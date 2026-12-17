import { Router } from 'express';

export function createSyncRouter(
  controller,
  { optionalAuth, requireAuth, requireRepoAccess, rawChunkParser }
) {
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
  router.put(
    '/objects/chunk',
    requireAuth,
    requireRepoAccess('write'),
    ...(rawChunkParser ? [rawChunkParser] : []),
    controller.uploadChunk
  );
  router.post('/push/commit', requireAuth, requireRepoAccess('write'), controller.commitPush);
  router.post('/objects/fetch', optionalAuth, requireRepoAccess('read'), controller.fetchObjects);
  router.get('/objects/:hash/stream', optionalAuth, requireRepoAccess('read'), controller.streamObject);

  return router;
}
