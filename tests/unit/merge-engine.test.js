import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  abortMerge,
  checkoutTarget,
  continueMerge,
  createBranch,
  createCommit,
  getCommitLog,
  initRepository,
  mergeBranch,
  stagePaths
} from '@branchforge/core';
import { mergeTextThreeWay } from '@branchforge/merge-engine';

describe('Phase 5 merge-engine & repository merges', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-p5-'));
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

  it('combines independent edits cleanly and deduplicates identical edits', () => {
    const base = 'line1\nline2\nline3\nline4\nline5\nline6\n';
    const current = 'line1-cur\nline2\nline3\nline4\nline5\nline6\n';
    const incoming = 'line1\nline2\nline3\nline4\nline5\nline6-inc\n';

    const cleanMerge = mergeTextThreeWay(base, current, incoming);
    expect(cleanMerge.clean).toBe(true);
    expect(cleanMerge.conflicts).toEqual([]);
    expect(cleanMerge.mergedText).toBe('line1-cur\nline2\nline3\nline4\nline5\nline6-inc\n');

    const identicalMerge = mergeTextThreeWay(base, current, current);
    expect(identicalMerge.clean).toBe(true);
    expect(identicalMerge.mergedText).toBe(current);
  });

  it('preserves overlapping edits with conflict markers', () => {
    const base = 'const limit = 10;\nconst theme = "light";\n';
    const current = 'const limit = 15;\nconst theme = "light";\n';
    const incoming = 'const limit = 20;\nconst theme = "light";\n';

    const res = mergeTextThreeWay(base, current, incoming, {
      currentLabel: 'main',
      incomingLabel: 'feature-auth'
    });

    expect(res.clean).toBe(false);
    expect(res.conflicts).toHaveLength(1);
    expect(res.mergedText).toContain('<<<<<<< main');
    expect(res.mergedText).toContain('const limit = 15;');
    expect(res.mergedText).toContain('=======');
    expect(res.mergedText).toContain('const limit = 20;');
    expect(res.mergedText).toContain('>>>>>>> feature-auth');
  });

  it('performs fast-forward and clean 3-way repository merges', async () => {
    const base = await commitFile('config.js', 'a\nb\nc\nd\ne\n', 'Base');
    await checkoutTarget(tempDir, 'feat', { create: true });
    const f1 = await commitFile('feat.txt', 'hello\n', 'Add feat');

    await checkoutTarget(tempDir, 'main');
    const ff = await mergeBranch(tempDir, 'feat');
    expect(ff.status).toBe('fast-forward');
    expect(ff.hash).toBe(f1.hash);

    // Diverged clean 3-way merge
    await createBranch(tempDir, 'side', base.hash);
    await checkoutTarget(tempDir, 'side');
    await commitFile('config.js', 'a\nb\nc\nd\ne-side\n', 'Side bottom edit');

    await checkoutTarget(tempDir, 'main');
    await commitFile('config.js', 'a-main\nb\nc\nd\ne\n', 'Main top edit');

    const threeWay = await mergeBranch(tempDir, 'side');
    expect(threeWay.status).toBe('merged');
    expect(threeWay.parents).toHaveLength(2);
    expect(await fs.readFile(path.join(tempDir, 'config.js'), 'utf8')).toBe(
      'a-main\nb\nc\nd\ne-side\n'
    );

    const log = await getCommitLog(tempDir);
    expect(log.commits[0].parents).toHaveLength(2);
  });

  it('handles overlapping, add-add, and modify-delete conflicts with abort and continue', async () => {
    await commitFile('shared.js', 'const limit = 10;\n', 'Base shared');
    await commitFile('del.js', 'keep or delete\n', 'Base del');

    await checkoutTarget(tempDir, 'incoming', { create: true });
    await commitFile('shared.js', 'const limit = 20;\n', 'Incoming shared');
    await commitFile('both-added.txt', 'incoming version\n', 'Incoming add');
    await fs.rm(path.join(tempDir, 'del.js'));
    await stagePaths(tempDir, ['del.js']);
    await createCommit(tempDir, { message: 'Incoming deletes del.js' });

    await checkoutTarget(tempDir, 'main');
    await commitFile('shared.js', 'const limit = 30;\n', 'Main shared');
    await commitFile('both-added.txt', 'main version\n', 'Main add');
    await commitFile('del.js', 'main modified del.js\n', 'Main modifies del.js');

    const res = await mergeBranch(tempDir, 'incoming');
    expect(res.status).toBe('conflict');
    expect(res.conflicts.map((c) => [c.path, c.type])).toEqual([
      ['both-added.txt', 'add-add'],
      ['del.js', 'modify-delete'],
      ['shared.js', 'content']
    ]);

    // Verify abort restores main cleanly
    await abortMerge(tempDir);
    expect(await fs.readFile(path.join(tempDir, 'shared.js'), 'utf8')).toBe('const limit = 30;\n');
    expect(await fs.readFile(path.join(tempDir, 'del.js'), 'utf8')).toBe('main modified del.js\n');

    // Re-run merge and resolve conflicts manually -> stage -> continue
    const res2 = await mergeBranch(tempDir, 'incoming');
    expect(res2.status).toBe('conflict');

    // Cannot continue before removing conflict markers
    await expect(continueMerge(tempDir)).rejects.toMatchObject({ code: 'UNRESOLVED_CONFLICTS' });

    await fs.writeFile(path.join(tempDir, 'shared.js'), 'const limit = 25;\n', 'utf8');
    await fs.writeFile(path.join(tempDir, 'both-added.txt'), 'merged version\n', 'utf8');

    // Cannot continue before staging resolved files
    await expect(continueMerge(tempDir)).rejects.toMatchObject({
      code: 'UNSTAGED_CONFLICT_RESOLUTION'
    });

    await stagePaths(tempDir, ['shared.js', 'both-added.txt', 'del.js']);
    const finished = await continueMerge(tempDir, { message: 'Resolved all conflicts' });
    expect(finished.status).toBe('merged');
    expect(finished.parents).toHaveLength(2);
  });
});
