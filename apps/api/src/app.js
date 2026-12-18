import { installWorkspace } from './workspace.js';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { loadApiConfig } from './config/env.js';
import { createAuthController } from './controllers/authController.js';
import { createBrowseController } from './controllers/browseController.js';
import { createCollabController } from './controllers/collabController.js';
import { createEventsController } from './controllers/eventsController.js';
import { createRepoController } from './controllers/repoController.js';
import { createSyncController } from './controllers/syncController.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createRateLimiters } from './middleware/rateLimit.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { createBrowseRouter } from './routes/browseRoutes.js';
import { createCollabRouter } from './routes/collabRoutes.js';
import { createEventsRouter } from './routes/eventsRoutes.js';
import { createRepoRouter } from './routes/repoRoutes.js';
import { createSyncRouter } from './routes/syncRoutes.js';
import { createAuthService } from './services/authService.js';
import { createMemoryStore } from './services/dataStore.js';
import { ServerRepoStorage } from './storage/repoObjectStore.js';

function parseCookies(req, _res, next) {
  const raw = req.headers?.cookie;
  const cookies = {};
  if (raw) {
    for (const part of raw.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      if (key) {
        try {
          cookies[key] = decodeURIComponent(val);
        } catch {
          cookies[key] = val;
        }
      }
    }
  }
  req.cookies = cookies;
  next();
}

/**
 * Create and wire the BranchForge Express application.
 *
 * @param {object} [options]
 * @param {object} [options.config]
 * @param {object} [options.store]
 * @param {ServerRepoStorage} [options.storage]
 * @param {{ authMax?: number, apiMax?: number, windowMs?: number }} [options.rateLimits]
 */
export function createApp(options = {}) {
  const baseConfig = loadApiConfig();
  const overrides = options.config || {};
  const maxObjectBytes = overrides.maxObjectBytes ?? baseConfig.maxObjectBytes;
  const maxRequestBytes =
    overrides.maxRequestBytes ??
    (process.env.MAX_REQUEST_BYTES
      ? baseConfig.maxRequestBytes
      : Math.max(2 * 1024 * 1024, Math.ceil(maxObjectBytes * 1.45) + 1024 * 1024));
  const config = { ...baseConfig, ...overrides, maxObjectBytes, maxRequestBytes };

  const store = options.store || createMemoryStore();
  const storage =
    options.storage ||
    new ServerRepoStorage(config.storageRoot, {
      maxObjectBytes: config.maxObjectBytes,
      maxRepoBytes: config.maxRepoBytes
    });

  const authService = createAuthService(store, config);
  const { optionalAuth, bestEffortAuth, requireAuth, requireRepoAccess } = createAuthMiddleware(authService, store);
  const { authLimiter, apiLimiter } = createRateLimiters(options.rateLimits);

  const authController = createAuthController(authService, store, config);
  const repoController = createRepoController(store, storage);
  const browseController = createBrowseController(store, storage);
  const collabController = createCollabController(store, storage);
  const syncController = createSyncController(store, storage, config);
  const eventsController = createEventsController();

  const app = express();
  app.use(helmet());
  app.use('/api', (_req,res,next)=>{res.set('Cache-Control','private, no-store'); next();});
  app.get('/api/ready', async (_req,res)=>{
    if (!options.readiness) return res.status(503).json({ok:false});
    try { res.json(await options.readiness()); }
    catch { res.status(503).json({ok:false}); }
  });
  app.use(cors({ origin: config.corsOrigin, credentials: true }));
  app.use(parseCookies);
  app.use(express.json({ limit: config.maxRequestBytes }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'branchforge-api',
      storeKind: store.kind,
      timestamp: new Date().toISOString()
    });
  });

  app.use('/api', apiLimiter);
  installWorkspace(app, { store, storage, requireAuth, optionalAuth, requireRepoAccess });
  app.use('/api/auth', createAuthRouter(authController, { bestEffortAuth, requireAuth, authLimiter }));
  app.use(
    '/api/repos',
    createRepoRouter(repoController, { optionalAuth, requireAuth, requireRepoAccess })
  );
  app.use(
    '/api/repos/:owner/:repo',
    createBrowseRouter(browseController, { optionalAuth, requireRepoAccess })
  );
  app.use(
    '/api/repos/:owner/:repo',
    createCollabRouter(collabController, { optionalAuth, requireAuth, requireRepoAccess })
  );
  app.get('/api/notifications', requireAuth, collabController.listNotifications);
  app.post('/api/notifications/:id/read', requireAuth, collabController.markNotificationRead);
  const rawChunkParser = express.raw({
    type: 'application/octet-stream',
    limit: config.maxChunkBytes || 2 * 1024 * 1024
  });
  app.use(
    '/api/repos/:owner/:repo/sync',
    createSyncRouter(syncController, { optionalAuth, requireAuth, requireRepoAccess, rawChunkParser })
  );
  app.use(
    '/api/repos/:owner/:repo/events',
    createEventsRouter(eventsController, { optionalAuth, requireAuth, requireRepoAccess })
  );

  app.use((_req, res) => {
    res.status(404).json({ ok: false, code: 'NOT_FOUND', message: 'Endpoint not found.' });
  });

  app.use(errorHandler);

  return { app, config, store, storage, authService };
}
