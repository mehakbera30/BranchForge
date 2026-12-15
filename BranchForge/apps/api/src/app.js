import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { loadApiConfig, validateApiConfig } from './config/env.js';
import { createActivityController } from './controllers/activityController.js';
import { createAuthController } from './controllers/authController.js';
import { createBrowseController } from './controllers/browseController.js';
import { createCollabController } from './controllers/collabController.js';
import { createEventsController } from './controllers/eventsController.js';
import { createRepoController } from './controllers/repoController.js';
import { createSyncController } from './controllers/syncController.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createRateLimiters } from './middleware/rateLimit.js';
import { createRequestLogger } from './middleware/requestLogger.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { createBrowseRouter } from './routes/browseRoutes.js';
import { createCollabRouter } from './routes/collabRoutes.js';
import { createEventsRouter } from './routes/eventsRoutes.js';
import { createRepoRouter } from './routes/repoRoutes.js';
import { createSyncRouter } from './routes/syncRoutes.js';
import { createAuthService } from './services/authService.js';
import { createMemoryStore } from './services/dataStore.js';
import { ServerRepoStorage } from './storage/repoObjectStore.js';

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
  const config = { ...loadApiConfig(), ...(options.config || {}) };
  if (options.validateConfig !== false && config.nodeEnv === 'production') {
    validateApiConfig(config);
  }
  const store = options.store || createMemoryStore();
  const storage =
    options.storage ||
    new ServerRepoStorage(config.storageRoot, {
      maxObjectBytes: config.maxObjectBytes,
      maxRepoBytes: config.maxRepoBytes
    });

  const authService = createAuthService(store, config);
  const { optionalAuth, requireAuth, requireRepoAccess } = createAuthMiddleware(authService, store);
  const { authLimiter, apiLimiter } = createRateLimiters(options.rateLimits);

  const authController = createAuthController(authService, store, config);
  const repoController = createRepoController(store, storage);
  const browseController = createBrowseController(store, storage);
  const collabController = createCollabController(store, storage);
  const syncController = createSyncController(store, storage);
  const eventsController = createEventsController();
  const activityController = createActivityController(store, storage);

  const app = express();
  if (config.isProduction) {
    app.set('trust proxy', 1);
  }
  app.use(helmet());
  const allowedOrigins = Array.isArray(config.corsOrigins) && config.corsOrigins.length > 0
    ? config.corsOrigins
    : Array.isArray(config.corsOrigin)
      ? config.corsOrigin
      : config.corsOrigin
        ? [config.corsOrigin]
        : ['http://localhost:5173'];

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
          callback(null, true);
        } else {
          callback(null, false);
        }
      },
      credentials: true
    })
  );
  app.use(express.json({ limit: '2mb' }));
  app.use(createRequestLogger(config));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'branchforge-api',
      storeKind: store.kind,
      timestamp: new Date().toISOString()
    });
  });

  app.get('/api/health/live', (_req, res) => {
    res.json({
      ok: true,
      status: 'live',
      uptimeSec: Math.round(process.uptime()),
      timestamp: new Date().toISOString()
    });
  });

  app.get('/api/health/ready', async (_req, res) => {
    const dbReady = store.kind === 'memory' || mongoose.connection.readyState === 1;
    let storageReady = false;
    try {
      await fs.mkdir(config.storageRoot, { recursive: true });
      await fs.access(config.storageRoot);
      storageReady = true;
    } catch {
      storageReady = false;
    }

    const ready = dbReady && storageReady;
    res.status(ready ? 200 : 503).json({
      ok: ready,
      status: ready ? 'ready' : 'not_ready',
      checks: {
        database: dbReady ? 'up' : 'down',
        storage: storageReady ? 'writable' : 'unavailable'
      },
      timestamp: new Date().toISOString()
    });
  });

  app.use('/api', apiLimiter);
  app.use('/api/auth', createAuthRouter(authController, { requireAuth, authLimiter }));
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
  app.get('/api/pulls', requireAuth, collabController.listGlobalPullRequests);
  app.get('/api/activity/contributions', requireAuth, activityController.getContributions);
  app.get('/api/users/:username/contributions', optionalAuth, activityController.getContributions);
  app.get('/api/notifications', requireAuth, collabController.listNotifications);
  app.post('/api/notifications/:id/read', requireAuth, collabController.markNotificationRead);
  app.use(
    '/api/repos/:owner/:repo/sync',
    createSyncRouter(syncController, { optionalAuth, requireAuth, requireRepoAccess })
  );
  app.use(
    '/api/repos/:owner/:repo/events',
    createEventsRouter(eventsController, { optionalAuth, requireAuth, requireRepoAccess })
  );

  if (options.staticDir) {
    app.use(express.static(options.staticDir));
    app.get(/^(?!\/api(?:\/|$)).*/, (_req, res) => {
      res.sendFile(path.join(options.staticDir, 'index.html'));
    });
  }

  app.use((_req, res) => {
    res.status(404).json({ ok: false, code: 'NOT_FOUND', message: 'Endpoint not found.' });
  });

  app.use(errorHandler);

  return { app, config, store, storage, authService };
}
