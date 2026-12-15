import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { acquireLock, loadIgnoreMatcher, withLock, writeFileAtomic } from '@branchforge/core';
import { LockError } from '@branchforge/shared';

describe('Filesystem primitives (atomic writes, locks, .forgeignore)', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-fs-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('writes files atomically without leaving temporary files behind', async () => {
    const target = path.join(tempDir, 'nested', 'config.json');
    await writeFileAtomic(target, '{"ok":true}\n');

    const content = await fs.readFile(target, 'utf8');
    expect(content).toBe('{"ok":true}\n');

    const entries = await fs.readdir(path.dirname(target));
    expect(entries).toEqual(['config.json']);
  });

  it('enforces exclusive locks and releases them cleanly', async () => {
    const target = path.join(tempDir, 'index');
    const release = await acquireLock(target);

    await expect(acquireLock(target)).rejects.toThrow(LockError);
    await release();

    const result = await withLock(target, async () => 'done');
    expect(result).toBe('done');
  });

  it('clears stale locks left by dead processes', async () => {
    const target = path.join(tempDir, 'index');
    const lockPath = `${target}.lock`;
    await fs.writeFile(
      lockPath,
      JSON.stringify({ pid: 999999, createdAt: Date.now() - 60_000 }),
      'utf8'
    );

    const release = await acquireLock(target, { staleMs: 1_000 });
    await release();
  });

  it('evaluates .forgeignore rules accurately', async () => {
    await fs.writeFile(
      path.join(tempDir, '.forgeignore'),
      ['# Ignore logs and build dirs', '*.log', 'dist/', '/root-only.txt', ''].join('\n'),
      'utf8'
    );

    const matcher = await loadIgnoreMatcher(tempDir);
    expect(matcher.isIgnored('.forge', true)).toBe(true);
    expect(matcher.isIgnored('.forge/HEAD', false)).toBe(true);
    expect(matcher.isIgnored('debug.log', false)).toBe(true);
    expect(matcher.isIgnored('src/app.log', false)).toBe(true);
    expect(matcher.isIgnored('dist', true)).toBe(true);
    expect(matcher.isIgnored('dist/bundle.js', false)).toBe(true);
    expect(matcher.isIgnored('src/dist', false)).toBe(false);
    expect(matcher.isIgnored('root-only.txt', false)).toBe(true);
    expect(matcher.isIgnored('nested/root-only.txt', false)).toBe(false);
    expect(matcher.isIgnored('src/index.js', false)).toBe(false);
  });
});
