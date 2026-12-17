import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  initRepository,
  openRepository,
  verifyRepository,
  writeIndex
} from '@branchforge/core';

describe('Repository verification (verifyRepository)', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-verify-'));
    await initRepository(tempDir);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  async function seedValidDag() {
    const { forgeDir, objectStore } = await openRepository(tempDir);
    const blob = await objectStore.writeBlob('export const ok = true;\n');
    const tree = await objectStore.writeTree([
      { mode: '100644', type: 'blob', hash: blob.hash, name: 'ok.js' }
    ]);
    const commit = await objectStore.writeCommit({
      tree: tree.hash,
      parents: [],
      author: 'Mehak Bera <mehak@example.com>',
      timestamp: '2026-12-14T12:00:00.000Z',
      message: 'Seed commit'
    });
    const tag = await objectStore.writeTag({
      object: commit.hash,
      type: 'commit',
      tag: 'v1.0.0',
      tagger: 'Mehak Bera <mehak@example.com>',
      timestamp: '2026-12-14T12:01:00.000Z',
      message: 'Initial tag'
    });

    await fs.writeFile(path.join(forgeDir, 'refs/heads/main'), `${commit.hash}\n`, 'utf8');
    await fs.writeFile(path.join(forgeDir, 'refs/tags/v1.0.0'), `${tag.hash}\n`, 'utf8');
    await writeIndex(forgeDir, {
      version: 1,
      entries: [{ path: 'ok.js', mode: '100644', hash: blob.hash, size: 24, mtimeMs: 1 }]
    });

    return { forgeDir, objectStore, blob, tree, commit, tag };
  }

  it('passes when all objects, references, and index entries are intact', async () => {
    await seedValidDag();

    const report = await verifyRepository(tempDir);
    expect(report.ok).toBe(true);
    expect(report.totalObjects).toBe(4);
    expect(report.verifiedObjects).toBe(4);
    expect(report.byType).toEqual({ blob: 1, tree: 1, commit: 1, tag: 1 });
    expect(report.refCount).toBe(2);
    expect(report.indexEntryCount).toBe(1);
    expect(report.corruptObjects).toEqual([]);
    expect(report.missingReferences).toEqual([]);
    expect(report.brokenRefs).toEqual([]);
    expect(report.brokenIndexEntries).toEqual([]);
  });

  it('reports corrupt objects when bytes on disk are tampered with', async () => {
    const { objectStore, blob } = await seedValidDag();
    await fs.writeFile(objectStore.getObjectPath(blob.hash), Buffer.from('tampered'));

    const report = await verifyRepository(tempDir);
    expect(report.ok).toBe(false);
    expect(report.corruptObjects).toHaveLength(1);
    expect(report.corruptObjects[0].hash).toBe(blob.hash);
  });

  it('reports missing object references, broken refs, and broken index entries', async () => {
    const { forgeDir, objectStore, blob } = await seedValidDag();

    // Remove the blob object so tree + index fail referential checks
    await fs.rm(objectStore.getObjectPath(blob.hash));
    // Point a branch ref to a nonexistent commit
    await fs.writeFile(path.join(forgeDir, 'refs/heads/broken'), `${'f'.repeat(64)}\n`, 'utf8');

    const report = await verifyRepository(tempDir);
    expect(report.ok).toBe(false);
    expect(report.missingReferences.length).toBeGreaterThanOrEqual(1);
    expect(report.brokenIndexEntries).toHaveLength(1);
    expect(report.brokenRefs).toHaveLength(1);
    expect(report.brokenRefs[0].ref).toBe('refs/heads/broken');
  });
});
