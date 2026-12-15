import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  findRepositoryRoot,
  getRepositoryStatus,
  initRepository,
  openRepository,
  writeIndex
} from '@branchforge/core';
import { NotARepositoryError } from '@branchforge/shared';

describe('Repository initialization and status', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-repo-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('initializes the complete .forge directory structure', async () => {
    const result = await initRepository(tempDir);

    expect(result.reinitialized).toBe(false);
    expect(result.branch).toBe('main');

    const expectedPaths = [
      '.forge',
      '.forge/objects',
      '.forge/refs/heads',
      '.forge/refs/remotes',
      '.forge/refs/tags',
      '.forge/logs',
      '.forge/HEAD',
      '.forge/index',
      '.forge/config'
    ];

    for (const rel of expectedPaths) {
      await expect(fs.access(path.join(tempDir, rel))).resolves.toBeUndefined();
    }

    const head = await fs.readFile(path.join(tempDir, '.forge/HEAD'), 'utf8');
    expect(head.trim()).toBe('ref: refs/heads/main');
  });

  it('safely reinitializes without overwriting existing objects or HEAD', async () => {
    await initRepository(tempDir);
    const { forgeDir, objectStore } = await openRepository(tempDir);
    const blob = await objectStore.writeBlob('preserve me');

    const second = await initRepository(tempDir, { defaultBranch: 'develop' });
    expect(second.reinitialized).toBe(true);
    expect(second.branch).toBe('main');

    const restored = await objectStore.readBlob(blob.hash);
    expect(restored.toString('utf8')).toBe('preserve me');
    expect(forgeDir).toBe(path.join(tempDir, '.forge'));
  });

  it('rejects invalid default branch names', async () => {
    await expect(initRepository(tempDir, { defaultBranch: '../escape' })).rejects.toMatchObject({
      code: 'INVALID_BRANCH_NAME'
    });
  });

  it('locates repository root from nested subdirectories and throws outside repos', async () => {
    await initRepository(tempDir);
    const nested = path.join(tempDir, 'src', 'utils');
    await fs.mkdir(nested, { recursive: true });

    const found = await findRepositoryRoot(nested);
    expect(found).toBe(tempDir);

    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-outside-'));
    try {
      await expect(findRepositoryRoot(outside)).rejects.toThrow(NotARepositoryError);
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
    }
  });

  it('computes untracked, ignored, staged, modified, and deleted status', async () => {
    await initRepository(tempDir);
    const { forgeDir, objectStore } = await openRepository(tempDir);

    await fs.writeFile(path.join(tempDir, '.forgeignore'), '*.tmp\n', 'utf8');
    await fs.writeFile(path.join(tempDir, 'ignore-me.tmp'), 'temp', 'utf8');
    await fs.writeFile(path.join(tempDir, 'README.md'), '# BranchForge\n', 'utf8');
    await fs.writeFile(path.join(tempDir, 'tracked.js'), 'const v = 1;\n', 'utf8');

    const blob = await objectStore.writeBlob('const v = 1;\n');
    await writeIndex(forgeDir, {
      version: 1,
      entries: [
        { path: 'tracked.js', mode: '100644', hash: blob.hash, size: 13, mtimeMs: 1 },
        { path: 'missing.js', mode: '100644', hash: blob.hash, size: 13, mtimeMs: 1 }
      ]
    });

    // Modify tracked.js in working tree
    await fs.writeFile(path.join(tempDir, 'tracked.js'), 'const v = 2;\n', 'utf8');

    const status = await getRepositoryStatus(tempDir, { includeIgnored: true });
    expect(status.branch).toBe('main');
    expect(status.unborn).toBe(true);
    expect(status.clean).toBe(false);
    expect(status.staged).toEqual([
      { path: 'missing.js', status: 'added' },
      { path: 'tracked.js', status: 'added' }
    ]);
    expect(status.unstaged).toEqual([
      { path: 'missing.js', status: 'deleted' },
      { path: 'tracked.js', status: 'modified' }
    ]);
    expect(status.untracked).toEqual(['.forgeignore', 'README.md']);
    expect(status.ignored).toEqual(['ignore-me.tmp']);
  });
});
