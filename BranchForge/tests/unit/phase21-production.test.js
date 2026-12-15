import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCommit, initRepository, openRepository, stagePaths } from '@branchforge/core';
import { createApp, loadApiConfig, ServerRepoStorage, validateApiConfig } from '../../apps/api/src/index.js';
import { createBackup } from '../../scripts/backup.mjs';
import { verifyAndRestoreBackup } from '../../scripts/restore-verify.mjs';

describe('Phase 21 Production Readiness: Config, Health Probes, Request IDs, Backup & Restore', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-p21-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('rejects missing, short, or placeholder secrets in production configuration', () => {
    const missingProd = loadApiConfig({ NODE_ENV: 'production' });
    expect(() => validateApiConfig(missingProd)).toThrow(/JWT_ACCESS_SECRET/);

    const weakProd = loadApiConfig({
      NODE_ENV: 'production',
      MONGODB_URI: 'mongodb://mongo:27017/branchforge',
      JWT_ACCESS_SECRET: 'dev-branchforge-access-secret-change-in-prod',
      JWT_REFRESH_SECRET: 'b'.repeat(40),
      CORS_ORIGIN: 'https://branchforge.example.com'
    });
    expect(() => validateApiConfig(weakProd)).toThrow(/placeholder/);

    const validProd = loadApiConfig({
      NODE_ENV: 'production',
      MONGODB_URI: 'mongodb://mongo:27017/branchforge',
      JWT_ACCESS_SECRET: 'a'.repeat(40),
      JWT_REFRESH_SECRET: 'b'.repeat(40),
      CORS_ORIGIN: 'https://branchforge.example.com'
    });
    expect(() => validateApiConfig(validProd)).not.toThrow();
    expect(validProd.cookieSecure).toBe(true);
  });

  it('exposes liveness/readiness probes and propagates X-Request-Id across responses and errors', async () => {
    const { app } = createApp({
      config: { storageRoot: path.join(tempDir, 'srv-storage') }
    });

    const live = await request(app).get('/api/health/live').set('X-Request-Id', 'req-test-12345');
    expect(live.status).toBe(200);
    expect(live.body.status).toBe('live');
    expect(live.headers['x-request-id']).toBe('req-test-12345');

    const ready = await request(app).get('/api/health/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.status).toBe('ready');
    expect(ready.body.checks.storage).toBe('writable');

    const errRes = await request(app)
      .get('/api/repos/unknown/missing')
      .set('X-Request-Id', 'req-err-99999');
    expect(errRes.status).toBe(404);
    expect(errRes.headers['x-request-id']).toBe('req-err-99999');
  });

  it('creates checksummed backups and verifies restoration and CAS integrity', async () => {
    const storageRoot = path.join(tempDir, 'storage');
    const storage = new ServerRepoStorage(storageRoot);

    const localRepo = path.join(tempDir, 'local');
    await initRepository(localRepo);
    await fs.writeFile(path.join(localRepo, 'hello.txt'), 'backup me\n', 'utf8');
    await stagePaths(localRepo, ['.']);
    const c1 = await createCommit(localRepo, { message: 'Backup commit' });

    const { objectStore } = await openRepository(localRepo);
    for (const hash of await objectStore.listHashes()) {
      const obj = await objectStore.readObject(hash);
      await storage.putObject('repo1', obj.type, obj.contentBuffer);
    }

    const backupOut = path.join(tempDir, 'backup-out');
    const { manifest } = await createBackup({ storageRoot, outputDir: backupOut });
    expect(manifest.storageFileCount).toBeGreaterThanOrEqual(3);

    const restoreReport = await verifyAndRestoreBackup(backupOut);
    expect(restoreReport.ok).toBe(true);
    expect(restoreReport.checksumErrors).toEqual([]);
    expect(restoreReport.repoReports).toHaveLength(1);
    expect(restoreReport.repoReports[0].ok).toBe(true);
    expect(restoreReport.repoReports[0].verifiedObjects).toBe(manifest.storageFileCount);
    expect(c1.hash).toHaveLength(64);
  });
});
