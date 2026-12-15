import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ObjectStore,
  deserializeObject,
  parseTreeEntries,
  serializeObject,
  serializeTreeEntries
} from '@branchforge/core';
import { CorruptObjectError, OBJECT_TYPES } from '@branchforge/shared';

describe('Object serialization and content-addressable ObjectStore', () => {
  let tempDir;
  let store;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-obj-'));
    store = new ObjectStore(path.join(tempDir, '.forge', 'objects'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('serializes deterministically and computes SHA-256 over header + content', () => {
    const content = Buffer.from('hello branchforge\n', 'utf8');
    const serialized = serializeObject(OBJECT_TYPES.BLOB, content);

    const expectedRaw = Buffer.concat([Buffer.from(`blob ${content.length}\0`, 'utf8'), content]);
    const expectedHash = crypto.createHash('sha256').update(expectedRaw).digest('hex');

    expect(serialized.hash).toBe(expectedHash);
    expect(serialized.hash).toHaveLength(64);
    expect(serialized.byteLength).toBe(content.length);

    const parsed = deserializeObject(serialized.rawBuffer, serialized.hash);
    expect(parsed.type).toBe(OBJECT_TYPES.BLOB);
    expect(parsed.contentBuffer.equals(content)).toBe(true);
  });

  it('compresses with Zlib, stores in fan-out path, and round-trips cleanly', async () => {
    const payload = Buffer.from('const answer = 42;\n'.repeat(20), 'utf8');
    const result = await store.writeBlob(payload);

    expect(result.reused).toBe(false);
    expect(result.compressedLength).toBeLessThan(result.byteLength);

    const expectedPath = path.join(
      tempDir,
      '.forge',
      'objects',
      result.hash.slice(0, 2),
      result.hash.slice(2)
    );
    const stat = await fs.stat(expectedPath);
    expect(stat.isFile()).toBe(true);

    const readBack = await store.readBlob(result.hash);
    expect(readBack.equals(payload)).toBe(true);
  });

  it('reuses identical objects without rewriting', async () => {
    const first = await store.writeBlob('duplicate content');
    const second = await store.writeBlob('duplicate content');

    expect(first.reused).toBe(false);
    expect(second.reused).toBe(true);
    expect(second.hash).toBe(first.hash);
    expect(await store.listHashes()).toEqual([first.hash]);
  });

  it('detects corrupted or tampered object bytes on read', async () => {
    const { hash } = await store.writeBlob('sensitive data');
    const objectPath = store.getObjectPath(hash);

    // Tamper with compressed bytes on disk
    await fs.writeFile(objectPath, Buffer.from('corrupted-bytes', 'utf8'));

    await expect(store.readObject(hash)).rejects.toThrow(CorruptObjectError);
  });

  it('throws OBJECT_NOT_FOUND for nonexistent hashes', async () => {
    const missingHash = '0'.repeat(64);
    await expect(store.readObject(missingHash)).rejects.toMatchObject({
      code: 'OBJECT_NOT_FOUND'
    });
  });

  it('serializes tree entries deterministically regardless of input order', () => {
    const hashA = 'a'.repeat(64);
    const hashB = 'b'.repeat(64);

    const buf1 = serializeTreeEntries([
      { mode: '100644', type: 'blob', hash: hashB, name: 'z.js' },
      { mode: '100644', type: 'blob', hash: hashA, name: 'a.js' }
    ]);
    const buf2 = serializeTreeEntries([
      { mode: '100644', type: 'blob', hash: hashA, name: 'a.js' },
      { mode: '100644', type: 'blob', hash: hashB, name: 'z.js' }
    ]);

    expect(buf1.equals(buf2)).toBe(true);
    const entries = parseTreeEntries(buf1);
    expect(entries.map((e) => e.name)).toEqual(['a.js', 'z.js']);
  });
});
