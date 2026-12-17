import { Router } from 'express';

export function createAuthRouter(controller, { bestEffortAuth, requireAuth, authLimiter }) {
  const router = Router();

  router.post('/register', authLimiter, controller.register);
  router.post('/resend', authLimiter, controller.resend);
  router.post('/login', authLimiter, controller.login);
  router.post('/cli/login', authLimiter, controller.cliLogin);
  router.post('/refresh', authLimiter, controller.refresh);
  router.post('/logout', bestEffortAuth || requireAuth, controller.logout);
  router.get('/me', requireAuth, controller.me);

  router.get('/sessions', requireAuth, controller.listSessions);
  router.delete('/sessions/:sessionId', requireAuth, controller.revokeSession);

  router.get('/tokens', requireAuth, controller.listTokens);
  router.post('/tokens', requireAuth, controller.createToken);
  router.delete('/tokens/:tokenId', requireAuth, controller.revokeToken);

  return router;
}
