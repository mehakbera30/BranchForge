import { existsSync } from 'node:fs';
import { validateMail } from './services/emailVerification.js';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { loadApiConfig, validateApiConfig } from './config/env.js';
import { emitStructuredLog } from './middleware/requestLogger.js';
import { createMongooseStore } from './services/dataStore.js';

export { createApp } from './app.js';
export { loadApiConfig, validateApiConfig } from './config/env.js';
export { createMemoryStore, createMongooseStore } from './services/dataStore.js';
export { ServerRepoStorage } from './storage/repoObjectStore.js';

async function startServer() {
  const localFile = new URL('../../../.env', import.meta.url);
  if (process.env.NODE_ENV !== 'production' && existsSync(localFile)) process.loadEnvFile(localFile);
  const config = validateApiConfig(loadApiConfig());
  if (config.emailVerification) validateMail(config);
  await mongoose.connect(config.mongoUri);

  const store = createMongooseStore();
  const { app } = createApp({ config, store });

  const server = app.listen(config.port, () => {
    emitStructuredLog(
      'info',
      'server.started',
      { port: config.port, nodeEnv: config.nodeEnv, storageRoot: config.storageRoot },
      config.logLevel
    );
  });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    emitStructuredLog('info', 'server.shutting_down', { signal }, config.logLevel);

    const forceTimer = setTimeout(() => {
      emitStructuredLog('error', 'server.shutdown_timeout', {}, config.logLevel);
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    await new Promise((resolve) => server.close(resolve));
    await mongoose.disconnect().catch(() => {});
    clearTimeout(forceTimer);
    emitStructuredLog('info', 'server.stopped', { signal }, config.logLevel);
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

// Start HTTP server only when executed directly as entrypoint
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  startServer().catch((err) => {
    emitStructuredLog('error', 'server.startup_failed', { error: err.message }, 'info');
    process.exit(1);
  });
}
