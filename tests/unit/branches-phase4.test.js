import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkoutTarget,
  compareBranches,
  createBranch,
  createCommit,
  deleteBranch,
  findCommonAncestor,
  getRepositoryStatus,
  initRepository,
  isAncestor,
  listBranches,
  openRepository,
  renameBranch,
  stagePaths
} from '@branchforge/core';

describe('Phase 4: Branching, common ancestors, and safe checkout', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-p4-'));
    await initRepository(tempDir);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  async function commitFile(relPath, content, message) {
    const full = path.join(tempDir, relPath);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content, 'utf8');
    await stagePaths(tempDir, ['.']);
    return createCommit(tempDir, { message });
  }

  it('creates, lists, renames, and safely deletes branches', async () => {
    await expect(createBranch(tempDir, 'feature')).rejects.toMatchObject({ code: 'UNBORN_HEAD' });

    const c1 = await commitFile('README.md', '# v1\n', 'Initial');
    await createBranch(tempDir, 'feature');

    let list = await listBranches(tempDir);
    expect(list.branches.map((b) => [b.name, b.current])).toEqual([
      ['feature', false],
      ['main', true]
    ]);

    // Cannot delete active branch
    await expect(deleteBranch(tempDir, 'main')).rejects.toMatchObject({
      code: 'CANNOT_DELETE_CURRENT_BRANCH'
    });

    // Advance feature with a new commit so it is unmerged into main
    await checkoutTarget(tempDir, 'feature');
    await commitFile('feature.js', 'export const f = 1;\n', 'Feature work');

    // Rename active branch feature -> feature-v2
    await renameBranch(tempDir, 'feature', 'feature-v2');
    list = await listBranches(tempDir);
    expect(list.headBranch).toBe('feature-v2');

    // Switch back to main; safe delete must reject unmerged feature-v2
    await checkoutTarget(tempDir, 'main');
    await expect(deleteBranch(tempDir, 'feature-v2')).rejects.toMatchObject({
      code: 'BRANCH_NOT_MERGED'
    });

    // Force delete succeeds
    const delRes = await deleteBranch(tempDir, 'feature-v2', { force: true });
    expect(delRes.deleted).toBe('feature-v2');
    expect((await listBranches(tempDir)).branches.map((b) => b.name)).toEqual(['main']);

    // Invalid branch names rejected
    await expect(createBranch(tempDir, 'HEAD')).rejects.toMatchObject({ code: 'INVALID_BRANCH_NAME' });
    await expect(createBranch(tempDir, 'bad.lock')).rejects.toMatchObject({ code: 'INVALID_BRANCH_NAME' });
    expect(c1.hash).toHaveLength(64);
  });

  it('switches branches cleanly, prunes removed directories, and supports detached HEAD', async () => {
    const c1 = await commitFile('app.js', 'const v = 1;\n', 'Base');
    await checkoutTarget(tempDir, 'feature', { create: true });
    const c2 = await commitFile('nested/extra.js', 'export default 2;\n', 'Add nested extra');

    // Switch back to main: nested/extra.js and empty nested/ dir should be removed
    await checkoutTarget(tempDir, 'main');
    await expect(fs.access(path.join(tempDir, 'nested'))).rejects.toThrow();
    expect((await getRepositoryStatus(tempDir)).clean).toBe(true);

    // Detached HEAD via hash prefix
    const detached = await checkoutTarget(tempDir, c2.hash.slice(0, 8));
    expect(detached.mode).toBe('detached');
    expect(detached.hash).toBe(c2.hash);
    expect(await fs.readFile(path.join(tempDir, 'nested', 'extra.js'), 'utf8')).toBe('export default 2;\n');

    const status = await getRepositoryStatus(tempDir);
    expect(status.detached).toBe(true);
    expect(status.headHash).toBe(c2.hash);
    expect(c1.hash).not.toBe(c2.hash);
  });

  it('protects unstaged edits, staged edits, and untracked collisions during checkout', async () => {
    await commitFile('shared.txt', 'base\n', 'Base');
    await checkoutTarget(tempDir, 'other', { create: true });
    await commitFile('shared.txt', 'other\n', 'Modify shared on other');
    await commitFile('new-on-other.txt', 'from-other\n', 'Add new-on-other');
    await checkoutTarget(tempDir, 'main');

    // 1. Unstaged edit conflict
    await fs.writeFile(path.join(tempDir, 'shared.txt'), 'local-dirty\n', 'utf8');
    await expect(checkoutTarget(tempDir, 'other')).rejects.toMatchObject({ code: 'DIRTY_WORKTREE' });
    expect(await fs.readFile(path.join(tempDir, 'shared.txt'), 'utf8')).toBe('local-dirty\n');

    // 2. Staged edit conflict
    await stagePaths(tempDir, ['shared.txt']);
    await expect(checkoutTarget(tempDir, 'other')).rejects.toMatchObject({ code: 'DIRTY_WORKTREE' });

    // Reset shared.txt cleanly using force checkout back to main, then test untracked collision
    await checkoutTarget(tempDir, 'main', { force: true });
    await fs.writeFile(path.join(tempDir, 'new-on-other.txt'), 'untracked-precious\n', 'utf8');
    await expect(checkoutTarget(tempDir, 'other')).rejects.toMatchObject({ code: 'DIRTY_WORKTREE' });
    expect(await fs.readFile(path.join(tempDir, 'new-on-other.txt'), 'utf8')).toBe('untracked-precious\n');

    // Unrelated untracked file should NOT block checkout
    await fs.rm(path.join(tempDir, 'new-on-other.txt'));
    await fs.writeFile(path.join(tempDir, 'notes.txt'), 'keep me\n', 'utf8');
    await checkoutTarget(tempDir, 'other');
    expect(await fs.readFile(path.join(tempDir, 'notes.txt'), 'utf8')).toBe('keep me\n');
  });

  it('computes common ancestors (LCA) and compares diverged branches', async () => {
    const c1 = await commitFile('a.txt', '1\n', 'Root');
    const c2 = await commitFile('a.txt', '2\n', 'Main step');

    await createBranch(tempDir, 'feature', c1.hash);
    await checkoutTarget(tempDir, 'feature');
    const f1 = await commitFile('b.txt', 'f1\n', 'Feature step 1');
    const f2 = await commitFile('c.txt', 'f2\n', 'Feature step 2');

    const { objectStore } = await openRepository(tempDir);
    expect(await findCommonAncestor(objectStore, c2.hash, f2.hash)).toBe(c1.hash);
    expect(await isAncestor(objectStore, c1.hash, f2.hash)).toBe(true);
    expect(await isAncestor(objectStore, f1.hash, c2.hash)).toBe(false);

    const cmp = await compareBranches(tempDir, 'main', 'feature');
    expect(cmp.mergeBase).toBe(c1.hash);
    expect(cmp.ahead).toBe(2);
    expect(cmp.behind).toBe(1);
    expect(cmp.fastForwardPossible).toBe(false);
    expect(cmp.files).toEqual({
      added: ['b.txt', 'c.txt'],
      modified: ['a.txt'],
      deleted: []
    });

    const ffCmp = await compareBranches(tempDir, c1.hash, 'feature');
    expect(ffCmp.fastForwardPossible).toBe(true);
  });
});
