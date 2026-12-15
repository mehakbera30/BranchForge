import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createCommit,
  flattenTree,
  getCommitLog,
  getRepositoryStatus,
  initRepository,
  openRepository,
  restorePaths,
  stagePaths
} from '@branchforge/core';

describe('Phase 3: Staging, recursive trees, commits, log, and restore', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-p3-'));
    await initRepository(tempDir);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('stages nested files, reuses identical blobs, builds nested trees, and commits cleanly', async () => {
    await fs.mkdir(path.join(tempDir, 'src', 'utils'), { recursive: true });
    await fs.mkdir(path.join(tempDir, 'docs'), { recursive: true });
    await fs.writeFile(path.join(tempDir, '.forgeignore'), '*.log\n', 'utf8');
    await fs.writeFile(path.join(tempDir, 'debug.log'), 'ignored', 'utf8');
    await fs.writeFile(path.join(tempDir, 'src', 'index.js'), 'export const a = 1;\n', 'utf8');
    await fs.writeFile(path.join(tempDir, 'src', 'utils', 'dup1.js'), 'shared\n', 'utf8');
    await fs.writeFile(path.join(tempDir, 'docs', 'dup2.txt'), 'shared\n', 'utf8');

    const stageRes = await stagePaths(tempDir, ['.']);
    // 4 non-ignored files: .forgeignore, docs/dup2.txt, src/index.js, src/utils/dup1.js
    // One of the two identical 'shared\n' files reuses the blob!
    expect(stageRes.filesStaged).toBe(4);
    expect(stageRes.newObjects).toBe(3);
    expect(stageRes.reusedObjects).toBe(1);

    const statusBeforeCommit = await getRepositoryStatus(tempDir);
    expect(statusBeforeCommit.staged).toHaveLength(4);
    expect(statusBeforeCommit.untracked).toEqual([]);

    const commit1 = await createCommit(tempDir, {
      message: 'Initial commit',
      author: 'Mehak Bera <mehak@example.com>',
      timestamp: '2026-12-14T10:00:00.000Z'
    });
    expect(commit1.branch).toBe('main');
    expect(commit1.parents).toEqual([]);
    expect(commit1.summary.added).toBe(4);

    // Status should now be completely clean
    const statusAfterCommit = await getRepositoryStatus(tempDir);
    expect(statusAfterCommit.clean).toBe(true);
    expect(statusAfterCommit.unborn).toBe(false);

    // Verify nested tree flattening matches committed files
    const { objectStore } = await openRepository(tempDir);
    const flat = await flattenTree(objectStore, commit1.rootTreeHash);
    expect([...flat.keys()].sort()).toEqual([
      '.forgeignore',
      'docs/dup2.txt',
      'src/index.js',
      'src/utils/dup1.js'
    ]);

    // Unintended empty commit is rejected
    await expect(
      createCommit(tempDir, { message: 'Accidental empty commit' })
    ).rejects.toMatchObject({ code: 'EMPTY_COMMIT' });

    // Edit only src/index.js -> docs subtree is reused!
    await fs.writeFile(path.join(tempDir, 'src', 'index.js'), 'export const a = 2;\n', 'utf8');
    await stagePaths(tempDir, ['src/index.js']);
    const commit2 = await createCommit(tempDir, {
      message: 'Update src/index.js',
      timestamp: '2026-12-14T10:05:00.000Z'
    });
    expect(commit2.parents).toEqual([commit1.hash]);
    expect(commit2.summary.modified).toBe(1);
    expect(commit2.summary.treesReused).toBeGreaterThanOrEqual(2); // docs/ and src/utils/ reused
  });

  it('stages file deletions and restores working tree or staged index entries', async () => {
    await fs.writeFile(path.join(tempDir, 'a.txt'), 'v1\n', 'utf8');
    await fs.writeFile(path.join(tempDir, 'b.txt'), 'keep\n', 'utf8');
    await stagePaths(tempDir, ['.']);
    await createCommit(tempDir, { message: 'Add a and b' });

    // Modify a.txt in working tree, then restore from index
    await fs.writeFile(path.join(tempDir, 'a.txt'), 'dirty\n', 'utf8');
    expect((await getRepositoryStatus(tempDir)).unstaged).toEqual([
      { path: 'a.txt', status: 'modified' }
    ]);

    await restorePaths(tempDir, ['a.txt']);
    expect(await fs.readFile(path.join(tempDir, 'a.txt'), 'utf8')).toBe('v1\n');
    expect((await getRepositoryStatus(tempDir)).clean).toBe(true);

    // Stage modification to a.txt and a new file c.txt, then unstage with --staged
    await fs.writeFile(path.join(tempDir, 'a.txt'), 'v2\n', 'utf8');
    await fs.writeFile(path.join(tempDir, 'c.txt'), 'new\n', 'utf8');
    await stagePaths(tempDir, ['.']);
    expect((await getRepositoryStatus(tempDir)).staged).toEqual([
      { path: 'a.txt', status: 'modified' },
      { path: 'c.txt', status: 'added' }
    ]);

    await restorePaths(tempDir, ['a.txt', 'c.txt'], { staged: true });
    const afterUnstage = await getRepositoryStatus(tempDir);
    expect(afterUnstage.staged).toEqual([]);
    expect(afterUnstage.unstaged).toEqual([{ path: 'a.txt', status: 'modified' }]);
    expect(afterUnstage.untracked).toEqual(['c.txt']);

    // Delete b.txt and stage its deletion
    await fs.rm(path.join(tempDir, 'b.txt'));
    await stagePaths(tempDir, ['b.txt']);
    const afterDelStage = await getRepositoryStatus(tempDir);
    expect(afterDelStage.staged).toEqual([{ path: 'b.txt', status: 'deleted' }]);
  });

  it('traverses linear and merge DAGs in reverse chronological order with graph lanes', async () => {
    await fs.writeFile(path.join(tempDir, 'file.txt'), 'base\n', 'utf8');
    await stagePaths(tempDir, ['.']);
    const c1 = await createCommit(tempDir, {
      message: 'Root commit',
      timestamp: '2026-12-14T10:00:00.000Z'
    });

    // Simulate a side branch commit sharing parent c1
    const { forgeDir, objectStore } = await openRepository(tempDir);
    const sideCommit = await objectStore.writeCommit({
      tree: c1.rootTreeHash,
      parents: [c1.hash],
      author: 'Mehak Bera <mehak@example.com>',
      timestamp: '2026-12-14T10:02:00.000Z',
      message: 'Side feature'
    });
    await fs.writeFile(path.join(forgeDir, 'refs/heads/feature'), `${sideCommit.hash}\n`, 'utf8');

    // Advance main with a second commit, then create a merge commit with both parents
    await fs.writeFile(path.join(tempDir, 'file.txt'), 'main-v2\n', 'utf8');
    await stagePaths(tempDir, ['.']);
    const c2 = await createCommit(tempDir, {
      message: 'Main progress',
      timestamp: '2026-12-14T10:03:00.000Z'
    });

    const merge = await createCommit(tempDir, {
      message: 'Merge feature into main',
      extraParents: [sideCommit.hash],
      allowEmpty: true,
      timestamp: '2026-12-14T10:05:00.000Z'
    });

    const log = await getCommitLog(tempDir);
    expect(log.unborn).toBe(false);
    expect(log.commits.map((c) => c.hash)).toEqual([
      merge.hash,
      c2.hash,
      sideCommit.hash,
      c1.hash
    ]);
    expect(log.commits[0].refs).toContain('HEAD -> main');
    expect(log.commits[2].refs).toContain('feature');
    expect(log.commits.every((c) => c.graphPrefix.includes('*'))).toBe(true);
  });
});
