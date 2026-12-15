import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  acquireLock,
  beginOperationJournal,
  checkoutTarget,
  compareAndSwapLocalRef,
  createBranch,
  createCommit,
  initRepository,
  openRepository,
  readHead,
  recoverRepository,
  stagePaths,
  verifyRepository,
  withRepoOperationLock
} from '@branchforge/core';
import { LockError } from '@branchforge/shared';
import { ServerRepoStorage } from '../../apps/api/src/storage/repoObjectStore.js';
import { createMemoryStore } from '../../apps/api/src/services/dataStore.js';

describe('Phase 13 Recovery & Reliability Suite', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-rec-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('recovers cleanly from interrupted temp files and stale process locks', async () => {
    await initRepository(tempDir);
    await fs.writeFile(path.join(tempDir, 'work.js'), 'const safe = true;\n', 'utf8');
    await stagePaths(tempDir, ['.']);
    await createCommit(tempDir, { message: 'Safe baseline' });

    // Simulate leftover .tmp-* artifact from interrupted atomic write + dead PID .lock
    const { forgeDir } = await openRepository(tempDir);
    await fs.writeFile(path.join(forgeDir, '.tmp-index-99999-abc'), 'half-written', 'utf8');
    await fs.writeFile(
      path.join(forgeDir, 'index.lock'),
      JSON.stringify({ pid: 999999, createdAt: Date.now() - 120_000 }),
      'utf8'
    );

    // Repository verification stays intact and subsequent staging clears stale lock
    expect((await verifyRepository(tempDir)).ok).toBe(true);
    await fs.writeFile(path.join(tempDir, 'work.js'), 'const safe = 2;\n', 'utf8');
    await stagePaths(tempDir, ['work.js']);
    await createCommit(tempDir, { message: 'Recovered commit' });
    expect((await verifyRepository(tempDir)).ok).toBe(true);
  });

  it('blocks active concurrent lock and handles parallel ObjectStore + CAS ref races safely', async () => {
    await initRepository(tempDir);
    const { forgeDir, objectStore } = await openRepository(tempDir);

    const release = await acquireLock(path.join(forgeDir, 'index'));
    await expect(acquireLock(path.join(forgeDir, 'index'))).rejects.toThrow(LockError);
    await release();

    // Parallel identical blob writes should never corrupt store
    const writes = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        objectStore.writeBlob(`concurrent-payload-${i % 3}`)
      )
    );
    expect(writes).toHaveLength(12);
    expect((await verifyRepository(tempDir)).ok).toBe(true);

    // Parallel CAS ref updates: exactly one succeeds, others get ok: false
    const store = createMemoryStore();
    const h0 = 'a'.repeat(64);
    const h1 = 'b'.repeat(64);
    const h2 = 'c'.repeat(64);
    await store.compareAndSwapReference('r1', 'refs/heads/main', null, h0, 'u1');

    const [casA, casB] = await Promise.all([
      store.compareAndSwapReference('r1', 'refs/heads/main', h0, h1, 'u1'),
      store.compareAndSwapReference('r1', 'refs/heads/main', h0, h2, 'u2')
    ]);
    expect([casA.ok, casB.ok].filter(Boolean)).toHaveLength(1);
  });

  it('detects missing/corrupt objects, protects dirty checkouts, and enforces storage limits', async () => {
    await initRepository(tempDir);
    await fs.writeFile(path.join(tempDir, 'precious.txt'), 'v1\n', 'utf8');
    await stagePaths(tempDir, ['.']);
    await createCommit(tempDir, { message: 'V1' });

    await checkoutTarget(tempDir, 'feat', { create: true });
    await fs.writeFile(path.join(tempDir, 'precious.txt'), 'feat\n', 'utf8');
    await stagePaths(tempDir, ['.']);
    await createCommit(tempDir, { message: 'Feat' });
    await checkoutTarget(tempDir, 'main');

    // Dirty worktree modification preserved on refused checkout
    await fs.writeFile(path.join(tempDir, 'precious.txt'), 'uncommitted-work\n', 'utf8');
    await expect(checkoutTarget(tempDir, 'feat')).rejects.toMatchObject({ code: 'DIRTY_WORKTREE' });
    expect(await fs.readFile(path.join(tempDir, 'precious.txt'), 'utf8')).toBe('uncommitted-work\n');

    // Corrupting an object is flagged by verifyRepository
    const { objectStore } = await openRepository(tempDir);
    const hashes = await objectStore.listHashes();
    await fs.writeFile(objectStore.getObjectPath(hashes[0]), Buffer.from('corrupt-disk-sector'));
    const verify = await verifyRepository(tempDir);
    expect(verify.ok).toBe(false);
    expect(verify.corruptObjects.length).toBeGreaterThanOrEqual(1);

    // Insufficient storage quota rejects cleanly
    const storage = new ServerRepoStorage(path.join(tempDir, 'srv'), {
      maxObjectBytes: 32,
      maxRepoBytes: 64
    });
    await expect(storage.putObject('r1', 'blob', 'x'.repeat(100))).rejects.toMatchObject({
      code: 'OBJECT_TOO_LARGE'
    });
  });

  it('recovers interrupted journaled operations and serializes concurrent local ref updates via CAS', async () => {
    await initRepository(tempDir);
    await fs.writeFile(path.join(tempDir, 'base.txt'), 'v1\n', 'utf8');
    await stagePaths(tempDir, ['.']);
    const c1 = await createCommit(tempDir, { message: 'Base commit' });

    const { forgeDir } = await openRepository(tempDir);

    // Concurrent repository operation lock blocks competing operations cleanly
    let lockEntered;
    let releaseGate;
    const gate = new Promise((r) => {
      releaseGate = r;
    });
    const activeOp = withRepoOperationLock(forgeDir, 'commit', async () => {
      lockEntered();
      await gate;
    });
    await new Promise((r) => {
      lockEntered = r;
    });
    await expect(createBranch(tempDir, 'blocked')).rejects.toThrow(LockError);
    releaseGate();
    await activeOp;

    // Simulate interrupted operation journal + orphaned temp file + stale lock
    const jid = await beginOperationJournal(forgeDir, 'simulated-crash', ['refs/heads/main']);
    expect(jid).toBeTruthy();
    await fs.writeFile(path.join(forgeDir, 'HEAD'), `${'0'.repeat(64)}\n`, 'utf8');
    await fs.writeFile(path.join(forgeDir, 'refs', 'heads', 'main'), `${'0'.repeat(64)}\n`, 'utf8');
    await fs.writeFile(path.join(forgeDir, '.tmp-crash-artifact'), 'junk', 'utf8');

    const recovery = await recoverRepository(tempDir);
    expect(recovery.recovered).toBe(true);
    expect(recovery.recoveredJournal.operation).toBe('simulated-crash');
    expect(recovery.cleanedTempFiles).toContain('.tmp-crash-artifact');

    const head = await readHead(forgeDir);
    expect(head.symbolic).toBe(true);
    expect(head.hash).toBe(c1.hash);
    expect((await verifyRepository(tempDir)).ok).toBe(true);

    // Local CAS ref update prevents lost updates
    const h2 = '1'.repeat(64);
    const h3 = '2'.repeat(64);
    const [r1, r2] = await Promise.all([
      compareAndSwapLocalRef(forgeDir, 'refs/heads/main', c1.hash, h2),
      compareAndSwapLocalRef(forgeDir, 'refs/heads/main', c1.hash, h3)
    ]);
    expect([r1.ok, r2.ok].filter(Boolean)).toHaveLength(1);
  });
});
