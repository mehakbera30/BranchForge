import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { BranchForgeError } from '@branchforge/shared';

export const ORIGINAL = 'MERGE_ORIGINAL.json';
export const mergeCommit = Symbol('validated merge commit');
export const mergeAbort = Symbol('validated merge abort');
export const digest = text => createHash('sha256').update(text).digest('hex');

export async function requireNoMerge(dir) {
  for (const name of ['MERGE_HEAD', ORIGINAL]) {
    try {
      await fs.lstat(path.join(dir, name));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    throw new BranchForgeError('Finish or abort the current merge first.', {
      code: 'MERGE_IN_PROGRESS',
      hint: 'Use forge merge --continue or forge merge --abort.'
    });
  }
}

export function invalidState() {
  return new BranchForgeError('Merge metadata is missing or damaged. Preserve your edits and restore the metadata from backup.', {
    code: 'INVALID_MERGE_STATE'
  });
}

export async function checkOriginal(dir, head, target) {
  let state;
  try {
    state = JSON.parse(await fs.readFile(path.join(dir, ORIGINAL), 'utf8'));
  } catch {
    throw invalidState();
  }
  if (!state || state.target !== target || !/^[a-f0-9]{64}$/.test(state.digest)) throw invalidState();
  if (state.hash !== head.hash || state.branch !== (head.branch ?? null)) {
    throw new BranchForgeError('The branch or HEAD changed during the merge. Restore the original HEAD first.', {
      code: 'MERGE_HEAD_CHANGED'
    });
  }
  return state;
}
