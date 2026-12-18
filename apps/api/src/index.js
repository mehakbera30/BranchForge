import { MongoRepoStorage } from './storage/mongoObjects.js';
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { validateStartup } from './config/env.js';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { loadApiConfig } from './config/env.js';
import { createMongooseStore } from './services/dataStore.js';

export { createApp } from './app.js';
export { createMemoryStore, createMongooseStore } from './services/dataStore.js';
export { ServerRepoStorage } from './storage/repoObjectStore.js';

async function startServer() {
  dotenv.config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)), quiet: true });
  const config = loadApiConfig();
  validateStartup(config);
  const useMongo = process.env.FORGE_OBJECT_STORE === 'mongo';
  if (process.env.RENDER && (!useMongo || !process.env.MONGODB_URI)) throw Error('Render requires MongoDB metadata and object storage.');
  await mongoose.connect(config.mongoUri);

  const store = createMongooseStore();
  let storage;
  if (useMongo) {
    const collection = mongoose.connection.db.collection('forge_objects');
    await collection.createIndex({ repo: 1 });
    storage = new MongoRepoStorage(config, collection);
  }
  const { app } = createApp({ config, store, storage, readiness: async () => {
    await mongoose.connection.db.command({ping:1});
    return {ok:true,objectStore:useMongo?'mongo':'filesystem'};
  }});
  if (process.env.RENDER) app.set('trust proxy', 1);
  app.listen(config.port, () => {
    process.stdout.write(`BranchForge API listening on http://localhost:${config.port}\n`);
  });
}

// Start HTTP server only when executed directly as entrypoint
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  startServer().catch((err) => {
    process.stderr.write(`Failed to start BranchForge API: ${err.message}\n`);
    process.exit(1);
  });
}
