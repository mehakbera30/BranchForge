import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ObjectStore } from '@branchforge/core';
import {
  batchObjectsBySize,
  chunkItems,
  collectReachableObjects,
  decodeAndVerifyTransferObject,
  encodeTransferObject,
  estimateTransferPayloadBytes,
  formatTransferBytes,
  isFastForwardUpdate,
  parseRemoteUrl,
  verifyObjectClosure
} from '@branchforge/sync-protocol';

describe('Phase 7 sync-protocol: graph reachability, batching, integrity, and URLs', () => {
  let tempDir;
  let store;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-syncp-'));
    store = new ObjectStore(path.join(tempDir, '.forge', 'objects'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('collects incremental reachable closure in dependency order and verifies closure', async () => {
    const b1 = await store.writeBlob('v1');
    const t1 = await store.writeTree([{ mode: '100644', type: 'blob', hash: b1.hash, name: 'a.txt' }]);
    const c1 = await store.writeCommit({
      tree: t1.hash,
      parents: [],
      author: 'Mehak <mehak@example.com>',
      timestamp: '2026-12-14T10:00:00.000Z',
      message: 'C1'
    });

    const b2 = await store.writeBlob('v2');
    const t2 = await store.writeTree([
      { mode: '100644', type: 'blob', hash: b1.hash, name: 'a.txt' },
      { mode: '100644', type: 'blob', hash: b2.hash, name: 'b.txt' }
    ]);
    const c2 = await store.writeCommit({
      tree: t2.hash,
      parents: [c1.hash],
      author: 'Mehak <mehak@example.com>',
      timestamp: '2026-12-14T10:05:00.000Z',
      message: 'C2'
    });

    // Incremental closure from c2 given c1 already known: only b2, t2, c2
    const delta = await collectReachableObjects(store, [c2.hash], [c1.hash]);
    expect(delta).toEqual([b2.hash, t2.hash, c2.hash]);

    await expect(verifyObjectClosure(store, c2.hash)).resolves.toBeUndefined();
    expect(await isFastForwardUpdate(store, c1.hash, c2.hash)).toBe(true);
    expect(await isFastForwardUpdate(store, c2.hash, c1.hash)).toBe(false);

    // Deleting b2 breaks reachability check
    await fs.rm(store.getObjectPath(b2.hash));
    await expect(verifyObjectClosure(store, c2.hash)).rejects.toMatchObject({
      code: 'OBJECT_NOT_FOUND'
    });
  });

  it('encodes, batches, and verifies transfer objects against tampering', async () => {
    const b1 = await store.writeBlob('payload-1');
    const encoded = await encodeTransferObject(store, b1.hash);
    const decoded = decodeAndVerifyTransferObject(store, encoded);
    expect(decoded.toString('utf8')).toBe('payload-1');

    // Tampered payload rejected
    const tampered = { ...encoded, contentBase64: Buffer.from('evil').toString('base64') };
    expect(() => decodeAndVerifyTransferObject(store, tampered)).toThrow(/integrity check failed/);

    expect(chunkItems([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(estimateTransferPayloadBytes(300)).toBe(400 + 192);
    expect(formatTransferBytes(500)).toBe('500 B');
    expect(formatTransferBytes(2048)).toBe('2.0 KiB');
    expect(formatTransferBytes(3 * 1024 * 1024)).toBe('3.00 MiB');

    const byteBatches = batchObjectsBySize(
      [
        { id: 'a', byteLength: 600 },
        { id: 'b', byteLength: 600 },
        { id: 'c', byteLength: 2000 },
        { id: 'd', byteLength: 300 }
      ],
      { maxItems: 10, maxPayloadBytes: 2100 }
    );
    expect(byteBatches.map((b) => b.map((x) => x.id))).toEqual([
      ['a', 'b'],
      ['c'],
      ['d']
    ]);
  });

  it('parses BranchForge remote URLs cleanly', () => {
    expect(parseRemoteUrl('http://localhost:4000/mehak/FlowStudio')).toMatchObject({
      origin: 'http://localhost:4000',
      owner: 'mehak',
      repo: 'FlowStudio',
      apiRepoBase: 'http://localhost:4000/api/repos/mehak/FlowStudio'
    });
    expect(parseRemoteUrl('http://127.0.0.1:4000/api/repos/mehak/FlowStudio.forge')).toMatchObject({
      owner: 'mehak',
      repo: 'FlowStudio'
    });
    expect(() => parseRemoteUrl('not-a-url')).toThrow(/Invalid remote URL/);
  });
});
