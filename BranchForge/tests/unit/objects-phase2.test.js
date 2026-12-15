import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ObjectStore, serializeTreeEntries } from '@branchforge/core';

describe('Phase 2 ObjectStore: commit, tag, tree safety, and prefix resolution', () => {
  let tempDir;
  let store;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-obj2-'));
    store = new ObjectStore(path.join(tempDir, '.forge', 'objects'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('serializes and round-trips single-parent and merge commits deterministically', async () => {
    const blob = await store.writeBlob('console.log("v1");\n');
    const tree = await store.writeTree([
      { mode: '100644', type: 'blob', hash: blob.hash, name: 'index.js' }
    ]);

    const c1 = await store.writeCommit({
      tree: tree.hash,
      parents: [],
      author: { name: 'Mehak Bera', email: 'mehak@example.com' },
      timestamp: '2026-12-14T12:00:00.000Z',
      message: 'Initial commit'
    });

    const c2 = await store.writeCommit({
      tree: tree.hash,
      parents: [c1.hash],
      author: 'Mehak Bera <mehak@example.com>',
      timestamp: '2026-12-14T12:05:00.000Z',
      message: 'Second commit'
    });

    const merge = await store.writeCommit({
      tree: tree.hash,
      parents: [c1.hash, c2.hash],
      author: { name: 'Mehak Bera', email: 'mehak@example.com' },
      timestamp: '2026-12-14T12:10:00.000Z',
      message: 'Merge feature branch\n\nPreserves both parents in order.'
    });

    const parsed = await store.readCommit(merge.hash);
    expect(parsed.tree).toBe(tree.hash);
    expect(parsed.parents).toEqual([c1.hash, c2.hash]);
    expect(parsed.author).toBe('Mehak Bera <mehak@example.com>');
    expect(parsed.timestamp).toBe('2026-12-14T12:10:00.000Z');
    expect(parsed.message).toBe('Merge feature branch\n\nPreserves both parents in order.');
  });

  it('serializes and round-trips annotated tag objects', async () => {
    const blob = await store.writeBlob('release artifact');
    const tree = await store.writeTree([
      { mode: '100644', type: 'blob', hash: blob.hash, name: 'README.md' }
    ]);
    const commit = await store.writeCommit({
      tree: tree.hash,
      parents: [],
      author: 'Mehak Bera <mehak@example.com>',
      timestamp: '2026-12-14T12:00:00.000Z',
      message: 'Release prep'
    });

    const tag = await store.writeTag({
      object: commit.hash,
      type: 'commit',
      tag: 'v0.2.0',
      tagger: { name: 'Mehak Bera', email: 'mehak@example.com' },
      timestamp: '2026-12-14T12:30:00.000Z',
      message: 'Phase 2 release'
    });

    const parsed = await store.readTag(tag.hash);
    expect(parsed).toEqual({
      object: commit.hash,
      type: 'commit',
      tag: 'v0.2.0',
      tagger: 'Mehak Bera <mehak@example.com>',
      timestamp: '2026-12-14T12:30:00.000Z',
      message: 'Phase 2 release'
    });
  });

  it('rejects unsafe or duplicate tree entry names', () => {
    const validHash = 'a'.repeat(64);

    expect(() =>
      serializeTreeEntries([{ mode: '100644', type: 'blob', hash: validHash, name: '../evil' }])
    ).toThrow(/Invalid tree entry name/);

    expect(() =>
      serializeTreeEntries([{ mode: '100644', type: 'blob', hash: validHash, name: 'sub/file.js' }])
    ).toThrow(/Invalid tree entry name/);

    expect(() =>
      serializeTreeEntries([
        { mode: '100644', type: 'blob', hash: validHash, name: 'dup.js' },
        { mode: '100644', type: 'blob', hash: validHash, name: 'dup.js' }
      ])
    ).toThrow(/Duplicate tree entry name/);
  });

  it('resolves unique hash prefixes and rejects short or ambiguous prefixes', async () => {
    // Find two distinct blob contents whose SHA-256 hashes share the first 4 hex chars
    const seen = new Map();
    let pair = null;
    for (let i = 0; i < 200_000; i += 1) {
      const content = `probe-${i}`;
      const h = store.hashObject('blob', content);
      const prefix4 = h.slice(0, 4);
      if (seen.has(prefix4)) {
        pair = [seen.get(prefix4), content];
        break;
      }
      seen.set(prefix4, content);
    }
    expect(pair).not.toBeNull();

    const first = await store.writeBlob(pair[0]);
    const second = await store.writeBlob(pair[1]);

    // Full 8-char prefixes resolve unambiguously
    await expect(store.resolveHash(first.hash.slice(0, 10))).resolves.toBe(first.hash);
    await expect(store.resolveHash(second.hash.slice(0, 10))).resolves.toBe(second.hash);

    // Shared 4-char prefix is rejected as ambiguous
    await expect(store.resolveHash(first.hash.slice(0, 4))).rejects.toMatchObject({
      code: 'AMBIGUOUS_HASH_PREFIX'
    });

    // Less than 4 chars is rejected
    await expect(store.resolveHash(first.hash.slice(0, 3))).rejects.toMatchObject({
      code: 'INVALID_HASH_PREFIX'
    });
  });

  it('detects binary blobs during inspectObject', async () => {
    const bin = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]);
    const { hash } = await store.writeBlob(bin);

    const inspected = await store.inspectObject(hash.slice(0, 8));
    expect(inspected.type).toBe('blob');
    expect(inspected.binary).toBe(true);
    expect(inspected.parsed.binary).toBe(true);
    expect(inspected.byteLength).toBe(7);
  });
});
