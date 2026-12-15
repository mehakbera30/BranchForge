import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ServerRepoStorage } from '../../apps/api/src/storage/repoObjectStore.js';
import {
  canPerformAction,
  resolveEffectiveRole
} from '../../apps/api/src/services/permissions.js';
import * as Models from '../../apps/api/src/models/index.js';

describe('Phase 6 API storage safeguards, permissions, and Mongoose models', () => {
  let tempDir;
  let storage;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-api-store-'));
    storage = new ServerRepoStorage(tempDir, {
      maxObjectBytes: 64,
      maxRepoBytes: 120
    });
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('registers all 13 Mongoose schemas cleanly', () => {
    const expectedModels = [
      'User',
      'Session',
      'AccessToken',
      'Repository',
      'RepositoryMember',
      'Reference',
      'TransferSession',
      'PullRequest',
      'Review',
      'Issue',
      'Comment',
      'Notification',
      'ActivityLog'
    ];
    for (const name of expectedModels) {
      expect(Models[name]).toBeDefined();
      expect(Models[name].modelName).toBe(name);
    }
  });

  it('enforces path confinement, idempotent CAS writes, and byte limits', async () => {
    expect(() => storage.getRepoDir('../escape')).toThrow(/Invalid repository storage identifier/);

    const first = await storage.putObject('repo1', 'blob', 'hello world');
    const second = await storage.putObject('repo1', 'blob', 'hello world');
    expect(first.reused).toBe(false);
    expect(second.reused).toBe(true);
    expect(second.hash).toBe(first.hash);

    // Exceeds maxObjectBytes (64)
    await expect(storage.putObject('repo1', 'blob', 'x'.repeat(100))).rejects.toMatchObject({
      code: 'OBJECT_TOO_LARGE'
    });

    // Exceeds maxRepoBytes (120): first 40B incompressible write fits, next 60B write exceeds quota
    await storage.putObject('repo1', 'blob', Buffer.from(Array.from({ length: 40 }, (_, i) => (i * 17 + 3) % 256)));
    await expect(
      storage.putObject('repo1', 'blob', Buffer.from(Array.from({ length: 60 }, (_, i) => (i * 47 + 11) % 256)))
    ).rejects.toMatchObject({
      code: 'STORAGE_QUOTA_EXCEEDED'
    });
  });

  it('enforces 5-tier repository role permissions and archived read-only mode', () => {
    const publicRepo = { ownerId: 'u1', visibility: 'public', archived: false };
    const privateRepo = { ownerId: 'u1', visibility: 'private', archived: false };

    expect(resolveEffectiveRole(publicRepo, null, null)).toBe('viewer');
    expect(resolveEffectiveRole(privateRepo, null, null)).toBeNull();
    expect(resolveEffectiveRole(privateRepo, 'u1', null)).toBe('owner');
    expect(resolveEffectiveRole(privateRepo, 'u2', { role: 'maintainer' })).toBe('maintainer');

    expect(canPerformAction('viewer', 'read')).toBe(true);
    expect(canPerformAction('viewer', 'write')).toBe(false);
    expect(canPerformAction('contributor', 'write')).toBe(true);
    expect(canPerformAction('contributor', 'push_protected')).toBe(false);
    expect(canPerformAction('maintainer', 'push_protected')).toBe(true);
    expect(canPerformAction('maintainer', 'admin')).toBe(false);
    expect(canPerformAction('administrator', 'admin')).toBe(true);
    expect(canPerformAction('administrator', 'owner')).toBe(false);
    expect(canPerformAction('owner', 'owner')).toBe(true);

    // Archived blocks contributor/maintainer writes while keeping read/admin
    expect(canPerformAction('maintainer', 'write', { archived: true })).toBe(false);
    expect(canPerformAction('viewer', 'read', { archived: true })).toBe(true);
    expect(canPerformAction('administrator', 'admin', { archived: true })).toBe(true);
  });
});
