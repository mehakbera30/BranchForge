import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkoutTarget,
  createBranch,
  createCommit,
  getRepositoryStatus,
  initRepository,
  openRepository,
  stagePaths
} from '@branchforge/core';

describe('Task 16.2: Checkout correctness & edge cases', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-co-'));
    await initRepository(tempDir);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  async function commitFile(relPath, content, message) {
    const full = path.join(tempDir, relPath);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content);
    await stagePaths(tempDir, ['.']);
    return createCommit(tempDir, { message });
  }

  it('reproduces and prevents unstaged deletion from reappearing across same-content branch switch', async () => {
    await commitFile('hello.txt', 'hello world\n', 'Add hello.txt');
    await createBranch(tempDir, 'other');

    // Delete hello.txt locally without staging
    await fs.rm(path.join(tempDir, 'hello.txt'));

    const res = await checkoutTarget(tempDir, 'other');
    expect(res.branch).toBe('other');

    // Deleted file must NOT reappear
    await expect(fs.access(path.join(tempDir, 'hello.txt'))).rejects.toThrow();

    const status = await getRepositoryStatus(tempDir);
    expect(status.branch).toBe('other');
    expect(status.unstaged).toEqual([{ path: 'hello.txt', status: 'deleted' }]);
  });

  it('preserves unstaged modifications, staged modifications, staged deletions, and staged additions when HEAD==target', async () => {
    await commitFile('keep-mod.txt', 'v1\n', 'c1');
    await commitFile('stage-mod.txt', 's1\n', 'c2');
    await commitFile('stage-del.txt', 'd1\n', 'c3');
    await createBranch(tempDir, 'same');

    // Unstaged modification
    await fs.writeFile(path.join(tempDir, 'keep-mod.txt'), 'v1-dirty\n');

    // Staged modification
    await fs.writeFile(path.join(tempDir, 'stage-mod.txt'), 's2-staged\n');
    await stagePaths(tempDir, ['stage-mod.txt']);

    // Staged deletion
    await fs.rm(path.join(tempDir, 'stage-del.txt'));
    await stagePaths(tempDir, ['stage-del.txt']);

    // Staged addition
    await fs.writeFile(path.join(tempDir, 'stage-add.txt'), 'brand-new\n');
    await stagePaths(tempDir, ['stage-add.txt']);

    await checkoutTarget(tempDir, 'same');

    expect(await fs.readFile(path.join(tempDir, 'keep-mod.txt'), 'utf8')).toBe('v1-dirty\n');
    expect(await fs.readFile(path.join(tempDir, 'stage-mod.txt'), 'utf8')).toBe('s2-staged\n');
    await expect(fs.access(path.join(tempDir, 'stage-del.txt'))).rejects.toThrow();
    expect(await fs.readFile(path.join(tempDir, 'stage-add.txt'), 'utf8')).toBe('brand-new\n');

    const status = await getRepositoryStatus(tempDir);
    expect(status.branch).toBe('same');
    expect(status.unstaged).toEqual([{ path: 'keep-mod.txt', status: 'modified' }]);
    expect(status.staged).toEqual([
      { path: 'stage-add.txt', status: 'added' },
      { path: 'stage-del.txt', status: 'deleted' },
      { path: 'stage-mod.txt', status: 'modified' }
    ]);
  });

  it('aborts cleanly on staged/unstaged changes and untracked collisions when target differs', async () => {
    await commitFile('a.txt', 'base\n', 'base');
    await checkoutTarget(tempDir, 'feat', { create: true });
    await commitFile('a.txt', 'feat\n', 'feat a');
    await commitFile('b.txt', 'feat-b\n', 'feat b');
    await checkoutTarget(tempDir, 'main');

    // Unstaged deletion conflict when target differs
    await fs.rm(path.join(tempDir, 'a.txt'));
    await expect(checkoutTarget(tempDir, 'feat')).rejects.toMatchObject({ code: 'DIRTY_WORKTREE' });
    await expect(fs.access(path.join(tempDir, 'a.txt'))).rejects.toThrow();

    // Restore via force checkout back to main
    await checkoutTarget(tempDir, 'main', { force: true });
    expect(await fs.readFile(path.join(tempDir, 'a.txt'), 'utf8')).toBe('base\n');

    // Staged addition colliding with file in target
    await fs.writeFile(path.join(tempDir, 'b.txt'), 'my-b\n');
    await stagePaths(tempDir, ['b.txt']);
    await expect(checkoutTarget(tempDir, 'feat')).rejects.toMatchObject({ code: 'DIRTY_WORKTREE' });
    expect(await fs.readFile(path.join(tempDir, 'b.txt'), 'utf8')).toBe('my-b\n');

    // Force checkout discards conflicts
    await checkoutTarget(tempDir, 'feat', { force: true });
    expect(await fs.readFile(path.join(tempDir, 'a.txt'), 'utf8')).toBe('feat\n');
    expect(await fs.readFile(path.join(tempDir, 'b.txt'), 'utf8')).toBe('feat-b\n');
    expect((await getRepositoryStatus(tempDir)).clean).toBe(true);
  });

  it('handles file-to-directory and directory-to-file transitions safely', async () => {
    await commitFile('node', 'file-version\n', 'file node');
    await checkoutTarget(tempDir, 'dir-branch', { create: true });
    await fs.rm(path.join(tempDir, 'node'));
    await stagePaths(tempDir, ['node']);
    await commitFile('node/child.txt', 'dir-version\n', 'dir node');

    // dir-branch -> main (directory to file)
    await checkoutTarget(tempDir, 'main');
    const statMain = await fs.stat(path.join(tempDir, 'node'));
    expect(statMain.isFile()).toBe(true);
    expect(await fs.readFile(path.join(tempDir, 'node'), 'utf8')).toBe('file-version\n');

    // main -> dir-branch (file to directory)
    await checkoutTarget(tempDir, 'dir-branch');
    const statDir = await fs.stat(path.join(tempDir, 'node'));
    expect(statDir.isDirectory()).toBe(true);
    expect(await fs.readFile(path.join(tempDir, 'node', 'child.txt'), 'utf8')).toBe('dir-version\n');

    // Untracked file inside directory must block directory-to-file transition without deleting tracked files
    await fs.writeFile(path.join(tempDir, 'node', 'untracked.txt'), 'precious\n');
    await expect(checkoutTarget(tempDir, 'main')).rejects.toMatchObject({ code: 'DIRTY_WORKTREE' });
    expect(await fs.readFile(path.join(tempDir, 'node', 'child.txt'), 'utf8')).toBe('dir-version\n');
    expect(await fs.readFile(path.join(tempDir, 'node', 'untracked.txt'), 'utf8')).toBe('precious\n');

    // Force checkout handles directory-to-file despite untracked file inside directory
    await checkoutTarget(tempDir, 'main', { force: true });
    expect((await fs.stat(path.join(tempDir, 'node'))).isFile()).toBe(true);
    expect(await fs.readFile(path.join(tempDir, 'node'), 'utf8')).toBe('file-version\n');
  });

  it('handles binary files, empty files, unchanged files, and detached HEAD cleanly', async () => {
    const binA = Buffer.from([0x00, 0x01, 0xff, 0xfe, 0x10, 0x00, 0x7f]);
    const binB = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x0a]);
    await commitFile('image.bin', binA, 'binary a');
    await commitFile('empty.txt', Buffer.alloc(0), 'empty file');
    const c1 = await commitFile('unchanged.txt', 'same\n', 'unchanged');

    await checkoutTarget(tempDir, 'other', { create: true });
    await commitFile('image.bin', binB, 'binary b');
    const c2 = await commitFile('nonempty-now.txt', 'hi\n', 'extra');

    // Detached HEAD back to c1
    const res = await checkoutTarget(tempDir, c1.hash);
    expect(res.mode).toBe('detached');
    expect(await fs.readFile(path.join(tempDir, 'image.bin'))).toEqual(binA);
    expect((await fs.readFile(path.join(tempDir, 'empty.txt'))).length).toBe(0);
    expect(await fs.readFile(path.join(tempDir, 'unchanged.txt'), 'utf8')).toBe('same\n');
    await expect(fs.access(path.join(tempDir, 'nonempty-now.txt'))).rejects.toThrow();

    // Switch back to other
    await checkoutTarget(tempDir, 'other');
    expect(await fs.readFile(path.join(tempDir, 'image.bin'))).toEqual(binB);
    expect(c2.hash).not.toBe(c1.hash);
  });

  it('rolls back cleanly if target commit references a missing/corrupt object', async () => {
    await commitFile('safe.txt', 'main-safe\n', 'main');
    await checkoutTarget(tempDir, 'broken', { create: true });
    const c2 = await commitFile('safe.txt', 'broken-val\n', 'broken commit');
    await checkoutTarget(tempDir, 'main');

    // Corrupt blob from c2
    const { objectStore } = await openRepository(tempDir);
    const commitObj = await objectStore.readCommit(c2.hash);
    const treeEntries = await objectStore.readTree(commitObj.tree);
    const targetBlobHash = treeEntries.find((e) => e.name === 'safe.txt').hash;
    await fs.rm(objectStore.getObjectPath(targetBlobHash));

    await expect(checkoutTarget(tempDir, 'broken')).rejects.toMatchObject({
      code: 'OBJECT_NOT_FOUND'
    });

    // HEAD, index, and working tree must remain untouched on main
    const status = await getRepositoryStatus(tempDir);
    expect(status.branch).toBe('main');
    expect(status.clean).toBe(true);
    expect(await fs.readFile(path.join(tempDir, 'safe.txt'), 'utf8')).toBe('main-safe\n');
  });

  it('rolls back partial working tree changes if a corrupt blob fails mid-checkout', async () => {
    await commitFile('a.txt', 'main-a\n', 'main-a');
    await commitFile('keep-removed.txt', 'will-be-removed-on-target\n', 'main-b');
    await checkoutTarget(tempDir, 'corrupt-branch', { create: true });
    await fs.rm(path.join(tempDir, 'keep-removed.txt'));
    await stagePaths(tempDir, ['keep-removed.txt']);
    await commitFile('a.txt', 'branch-a\n', 'branch-a');
    const c2 = await commitFile('z.txt', 'branch-z\n', 'branch-z');
    await checkoutTarget(tempDir, 'main');

    // Corrupt z.txt blob so exists() is true but readBlob() fails after a.txt & keep-removed.txt are touched
    const { objectStore } = await openRepository(tempDir);
    const commitObj = await objectStore.readCommit(c2.hash);
    const treeEntries = await objectStore.readTree(commitObj.tree);
    const zHash = treeEntries.find((e) => e.name === 'z.txt').hash;
    await fs.writeFile(objectStore.getObjectPath(zHash), Buffer.from('corrupted-zlib-bytes'));

    await expect(checkoutTarget(tempDir, 'corrupt-branch')).rejects.toMatchObject({
      code: 'CORRUPT_OBJECT'
    });

    // Working tree, index, and HEAD must be rolled back completely
    expect(await fs.readFile(path.join(tempDir, 'a.txt'), 'utf8')).toBe('main-a\n');
    expect(await fs.readFile(path.join(tempDir, 'keep-removed.txt'), 'utf8')).toBe(
      'will-be-removed-on-target\n'
    );
    await expect(fs.access(path.join(tempDir, 'z.txt'))).rejects.toThrow();
    const status = await getRepositoryStatus(tempDir);
    expect(status.branch).toBe('main');
    expect(status.clean).toBe(true);
  });
});
