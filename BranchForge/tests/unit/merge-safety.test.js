import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { initRepository } from '../../packages/core/repository/init.js';
import { stagePaths } from '../../packages/core/commits/commit.js';
import { createCommit } from '../../packages/core/commits/commit.js';
import { createBranch } from '../../packages/core/branches/branch.js';
import { checkoutTarget } from '../../packages/core/branches/checkout.js';
import { abortMerge, continueMerge, mergeBranch } from '../../packages/core/branches/merge.js';
import { readIndex } from '../../packages/core/index/indexStore.js';
import { readHead } from '../../packages/core/refs/head.js';
import { verifyRepository } from '../../packages/core/repository/verify.js';

const tempDirs = [];

async function makeTempRepo() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-merge-safety-'));
  tempDirs.push(dir);
  await initRepository(dir);
  return dir;
}

async function commitFile(repoDir, relPath, content, message) {
  const fullPath = path.join(repoDir, relPath);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, content, 'utf8');
  await stagePaths(repoDir, [relPath]);
  return createCommit(repoDir, { message });
}

async function fileExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

describe('Merge Safety Regression Suite: untracked collisions, file-vs-dir, rollback, and abort', () => {
  test('blocks fast-forward merge when incoming branch overwrites an untracked file, preserving local data and metadata', async () => {
    const repoDir = await makeTempRepo();
    const base = await commitFile(repoDir, 'base.txt', 'base\n', 'Base commit');

    await createBranch(repoDir, 'feature');
    await checkoutTarget(repoDir, 'feature');
    await commitFile(repoDir, 'collision.txt', 'incoming branch file\n', 'Add collision.txt on feature');

    await checkoutTarget(repoDir, 'main');
    const localUntrackedContent = 'precious uncommitted local draft\n';
    const unrelatedUntrackedContent = 'unrelated untracked note\n';
    await fs.writeFile(path.join(repoDir, 'collision.txt'), localUntrackedContent, 'utf8');
    await fs.writeFile(path.join(repoDir, 'keep-me.txt'), unrelatedUntrackedContent, 'utf8');

    const headBefore = await readHead(path.join(repoDir, '.forge'));
    const indexBefore = await readIndex(path.join(repoDir, '.forge'));

    await expect(mergeBranch(repoDir, 'feature')).rejects.toMatchObject({
      code: 'DIRTY_WORKTREE'
    });

    // Local untracked files, HEAD, index, and branch ref must remain 100% intact
    expect(await fs.readFile(path.join(repoDir, 'collision.txt'), 'utf8')).toBe(localUntrackedContent);
    expect(await fs.readFile(path.join(repoDir, 'keep-me.txt'), 'utf8')).toBe(unrelatedUntrackedContent);

    const headAfter = await readHead(path.join(repoDir, '.forge'));
    const indexAfter = await readIndex(path.join(repoDir, '.forge'));
    expect(headAfter.hash).toBe(base.hash);
    expect(headAfter.hash).toBe(headBefore.hash);
    expect(indexAfter.entries).toEqual(indexBefore.entries);

    // Removing only the colliding file lets fast-forward merge succeed while preserving unrelated untracked files
    await fs.rm(path.join(repoDir, 'collision.txt'));
    const merged = await mergeBranch(repoDir, 'feature');
    expect(merged.status).toBe('fast-forward');
    expect(await fs.readFile(path.join(repoDir, 'collision.txt'), 'utf8')).toBe('incoming branch file\n');
    expect(await fs.readFile(path.join(repoDir, 'keep-me.txt'), 'utf8')).toBe(unrelatedUntrackedContent);
    expect((await verifyRepository(repoDir)).ok).toBe(true);
  });

  test('blocks three-way merge when diverged incoming branch overwrites an untracked file, leaving repo untouched', async () => {
    const repoDir = await makeTempRepo();
    await commitFile(repoDir, 'app.js', 'export const v = 1;\n', 'Root');

    await createBranch(repoDir, 'feature');
    await checkoutTarget(repoDir, 'feature');
    await commitFile(repoDir, 'notes.md', '# Incoming Spec\n', 'Add notes.md on feature');

    await checkoutTarget(repoDir, 'main');
    const mainHead = await commitFile(repoDir, 'main-only.txt', 'main work\n', 'Advance main');

    const userDraft = 'Do not lose my local notes.md\n';
    await fs.writeFile(path.join(repoDir, 'notes.md'), userDraft, 'utf8');

    const indexBefore = await readIndex(path.join(repoDir, '.forge'));

    await expect(mergeBranch(repoDir, 'feature')).rejects.toMatchObject({
      code: 'DIRTY_WORKTREE'
    });

    expect(await fs.readFile(path.join(repoDir, 'notes.md'), 'utf8')).toBe(userDraft);
    expect(await fs.readFile(path.join(repoDir, 'main-only.txt'), 'utf8')).toBe('main work\n');
    expect(await fileExists(path.join(repoDir, '.forge/MERGE_HEAD'))).toBe(false);

    const headAfter = await readHead(path.join(repoDir, '.forge'));
    const indexAfter = await readIndex(path.join(repoDir, '.forge'));
    expect(headAfter.hash).toBe(mainHead.hash);
    expect(indexAfter.entries).toEqual(indexBefore.entries);
    expect((await verifyRepository(repoDir)).ok).toBe(true);
  });

  test('blocks file-versus-directory collisions in both directions during fast-forward and three-way merges', async () => {
    // 1. Untracked file on disk blocks incoming nested directory path during fast-forward
    const repo1 = await makeTempRepo();
    await commitFile(repo1, 'root.txt', 'v1\n', 'Root');
    await createBranch(repo1, 'feat');
    await checkoutTarget(repo1, 'feat');
    await commitFile(repo1, 'assets/logo.txt', 'svg-bytes\n', 'Add assets/logo.txt');

    await checkoutTarget(repo1, 'main');
    await fs.writeFile(path.join(repo1, 'assets'), 'untracked file named assets\n', 'utf8');

    await expect(mergeBranch(repo1, 'feat')).rejects.toMatchObject({
      code: 'DIRTY_WORKTREE'
    });
    expect(await fs.readFile(path.join(repo1, 'assets'), 'utf8')).toBe('untracked file named assets\n');
    expect((await fs.lstat(path.join(repo1, 'assets'))).isFile()).toBe(true);

    // 2. Untracked directory on disk blocks incoming file during three-way merge
    const repo2 = await makeTempRepo();
    await commitFile(repo2, 'base.txt', 'base\n', 'Root');
    await createBranch(repo2, 'feat');
    await checkoutTarget(repo2, 'feat');
    await commitFile(repo2, 'docs', 'docs is now a single file\n', 'Add docs file');

    await checkoutTarget(repo2, 'main');
    const headMain = await commitFile(repo2, 'other.txt', 'other\n', 'Main commit');
    await fs.mkdir(path.join(repo2, 'docs'), { recursive: true });
    await fs.writeFile(path.join(repo2, 'docs/draft.txt'), 'untracked local draft inside dir\n', 'utf8');

    await expect(mergeBranch(repo2, 'feat')).rejects.toMatchObject({
      code: 'DIRTY_WORKTREE'
    });
    expect(await fs.readFile(path.join(repo2, 'docs/draft.txt'), 'utf8')).toBe(
      'untracked local draft inside dir\n'
    );
    expect((await readHead(path.join(repo2, '.forge'))).hash).toBe(headMain.hash);

    // 3. Committed file-vs-directory conflict across diverged branches aborts cleanly without mutating disk
    const repo3 = await makeTempRepo();
    await commitFile(repo3, 'init.txt', 'init\n', 'Root');
    await createBranch(repo3, 'dirbranch');
    await checkoutTarget(repo3, 'dirbranch');
    await commitFile(repo3, 'build/output.txt', 'compiled output\n', 'Add build/output.txt');

    await checkoutTarget(repo3, 'main');
    const mainCommit = await commitFile(repo3, 'build', 'binary-marker-file\n', 'Add build file');

    await expect(mergeBranch(repo3, 'dirbranch')).rejects.toMatchObject({
      code: 'DIRTY_WORKTREE'
    });
    expect(await fs.readFile(path.join(repo3, 'build'), 'utf8')).toBe('binary-marker-file\n');
    expect((await readHead(path.join(repo3, '.forge'))).hash).toBe(mainCommit.hash);
    expect((await verifyRepository(repo3)).ok).toBe(true);
  });

  test('rolls back cleanly if an object fails mid-merge and preserves state after abortMerge', async () => {
    // 1. Corrupt incoming object rollback test (HEAD, index, branch ref, tracked files preserved)
    const repoRollback = await makeTempRepo();
    await commitFile(repoRollback, 'keep.txt', 'v1\n', 'Init');
    await createBranch(repoRollback, 'incoming');
    await checkoutTarget(repoRollback, 'incoming');
    const incomingCommit = await commitFile(repoRollback, 'extra.txt', 'incoming-blob-data\n', 'Add extra');
    await checkoutTarget(repoRollback, 'main');

    const untrackedBefore = 'safe local work\n';
    await fs.writeFile(path.join(repoRollback, 'scratch.txt'), untrackedBefore, 'utf8');

    // Corrupt blob object on incomingCommit so exists() passes but readBlob() fails mid-merge after keep.txt is deleted/updated
    const { openRepository } = await import('../../packages/core/repository/locator.js');
    const { flattenTree } = await import('../../packages/core/commits/treeBuilder.js');
    const { objectStore, forgeDir } = await openRepository(repoRollback);
    const treeEntries = await flattenTree(objectStore, (await objectStore.readCommit(incomingCommit.hash)).tree);
    const extraBlobHash = treeEntries.get('extra.txt').hash;
    await fs.writeFile(objectStore.getObjectPath(extraBlobHash), Buffer.from('corrupted-zlib-bytes'));

    const headBefore = await readHead(forgeDir);
    const indexBefore = await readIndex(forgeDir);
    await expect(mergeBranch(repoRollback, 'incoming')).rejects.toMatchObject({
      code: 'CORRUPT_OBJECT'
    });

    expect((await readHead(forgeDir)).hash).toBe(headBefore.hash);
    expect((await readIndex(forgeDir)).entries).toEqual(indexBefore.entries);
    expect(await fs.readFile(path.join(repoRollback, 'keep.txt'), 'utf8')).toBe('v1\n');
    expect(await fs.readFile(path.join(repoRollback, 'scratch.txt'), 'utf8')).toBe(untrackedBefore);
    expect(await fileExists(path.join(repoRollback, 'extra.txt'))).toBe(false);

    // Also verify missing blob fails pre-flight with OBJECT_NOT_FOUND leaving everything untouched
    await fs.rm(objectStore.getObjectPath(extraBlobHash), { force: true });
    await expect(mergeBranch(repoRollback, 'incoming')).rejects.toMatchObject({
      code: 'OBJECT_NOT_FOUND'
    });
    expect((await readHead(forgeDir)).hash).toBe(headBefore.hash);
    expect((await readIndex(forgeDir)).entries).toEqual(indexBefore.entries);

    // 2. Conflicted three-way merge followed by abortMerge restores files, HEAD, index, and untracked files
    const repoAbort = await makeTempRepo();
    await commitFile(repoAbort, 'shared.txt', 'line 1\nbase line\nline 3\n', 'Base');
    await createBranch(repoAbort, 'topic');
    await checkoutTarget(repoAbort, 'topic');
    await commitFile(repoAbort, 'topic-added.txt', 'only on topic\n', 'Topic add');
    await commitFile(repoAbort, 'shared.txt', 'line 1\ntopic edit\nline 3\n', 'Topic conflict');

    await checkoutTarget(repoAbort, 'main');
    const mainHead = await commitFile(repoAbort, 'shared.txt', 'line 1\nmain edit\nline 3\n', 'Main conflict');
    const scratchContent = 'keep my untracked file across merge --abort\n';
    await fs.writeFile(path.join(repoAbort, 'scratch.txt'), scratchContent, 'utf8');

    const conflicted = await mergeBranch(repoAbort, 'topic');
    expect(conflicted.status).toBe('conflict');
    expect(await fileExists(path.join(repoAbort, '.forge/MERGE_HEAD'))).toBe(true);
    expect(await fileExists(path.join(repoAbort, 'topic-added.txt'))).toBe(true);

    const aborted = await abortMerge(repoAbort);
    expect(aborted.aborted).toBe(true);

    expect(await fileExists(path.join(repoAbort, '.forge/MERGE_HEAD'))).toBe(false);
    expect(await fileExists(path.join(repoAbort, '.forge/MERGE_MSG'))).toBe(false);
    expect(await fileExists(path.join(repoAbort, '.forge/MERGE_CONFLICTS.json'))).toBe(false);
    expect(await fileExists(path.join(repoAbort, 'topic-added.txt'))).toBe(false);
    expect(await fs.readFile(path.join(repoAbort, 'shared.txt'), 'utf8')).toBe('line 1\nmain edit\nline 3\n');
    expect(await fs.readFile(path.join(repoAbort, 'scratch.txt'), 'utf8')).toBe(scratchContent);
    expect((await readHead(path.join(repoAbort, '.forge'))).hash).toBe(mainHead.hash);
    expect((await verifyRepository(repoAbort)).ok).toBe(true);
  });
});

describe('Active merge safeguards', () => {
  async function conflict() {
    const repo = await makeTempRepo();
    await commitFile(repo, 'a', 'base\n', 'base');
    await createBranch(repo, 'topic');
    await checkoutTarget(repo, 'topic');
    await commitFile(repo, 'a', 'theirs\n', 'topic change');
    await checkoutTarget(repo, 'main');
    await commitFile(repo, 'a', 'ours\n', 'main change');
    await createBranch(repo, 'copy');
    expect((await mergeBranch(repo, 'topic')).status).toBe('conflict');
    return repo;
  }

  test('abort preserves local directories and permits retry after moving them', async () => {
    const repo = await conflict();
    const file = path.join(repo, 'a');
    await fs.unlink(file);
    await fs.mkdir(file);
    await fs.writeFile(path.join(file, 'draft'), 'keep');
    await expect(abortMerge(repo)).rejects.toMatchObject({ code: 'DIRTY_WORKTREE' });
    expect(await fs.readFile(path.join(file, 'draft'), 'utf8')).toBe('keep');
    await fs.rename(file, path.join(repo, 'saved'));
    await abortMerge(repo);
    expect(await fs.readFile(file, 'utf8')).toBe('ours\n');
  });

  test('ordinary commit cannot bypass unresolved conflict checks', async () => {
    const repo = await conflict();
    await stagePaths(repo, ['a']);
    await expect(createCommit(repo, { message: 'oops' })).rejects.toMatchObject({ code: 'MERGE_IN_PROGRESS' });
    await expect(continueMerge(repo)).rejects.toMatchObject({ code: 'UNRESOLVED_CONFLICTS' });
  });

  test('blocks checkout even at the same commit and detects external HEAD changes', async () => {
    const repo = await conflict();
    await expect(checkoutTarget(repo, 'copy')).rejects.toMatchObject({ code: 'MERGE_IN_PROGRESS' });
    const file = path.join(repo, '.forge', 'HEAD');
    const before = await fs.readFile(file, 'utf8');
    await fs.writeFile(file, before.replace('main', 'copy'));
    for (const action of [abortMerge, continueMerge]) {
      await expect(action(repo)).rejects.toMatchObject({ code: 'MERGE_HEAD_CHANGED' });
    }
    await fs.writeFile(file, before);
    await abortMerge(repo);
  });

  test('rejects missing, malformed and truncated conflict lists before committing', async () => {
    const repo = await conflict();
    const file = path.join(repo, '.forge', 'MERGE_CONFLICTS.json');
    const original = await fs.readFile(file);
    await fs.unlink(file);
    for (const data of [null, '{', '[]', '[{"path":"other"}]']) {
      if (data !== null) await fs.writeFile(file, data);
      await expect(continueMerge(repo)).rejects.toMatchObject({ code: 'INVALID_MERGE_STATE' });
    }
    await fs.writeFile(file, original);
    await fs.writeFile(path.join(repo, 'a'), 'resolved\n');
    await stagePaths(repo, ['a']);
    expect((await continueMerge(repo)).status).toBe('merged');
  });
});
