import fs from 'node:fs/promises';
import path from 'node:path';
import {
  CONFIG_FILE,
  DEFAULT_BRANCH,
  FORGE_DIR,
  HEADS_DIR,
  HEAD_FILE,
  INDEX_FILE,
  LOGS_DIR,
  OBJECTS_DIR,
  REFS_DIR,
  REMOTES_DIR,
  TAGS_DIR,
  HASH_ALGORITHM,
  BranchForgeError
} from '@branchforge/shared';
import { writeFileAtomic } from '../filesystem/atomic.js';
import { createEmptyIndex, writeIndex } from '../index/indexStore.js';
import { readHead, writeSymbolicHead } from '../refs/head.js';

const BRANCH_NAME_REGEX = /^[A-Za-z0-9._/-]+$/;

function assertValidBranchName(name) {
  if (
    !name ||
    !BRANCH_NAME_REGEX.test(name) ||
    name.startsWith('/') ||
    name.endsWith('/') ||
    name.includes('..') ||
    name.includes('//')
  ) {
    throw new BranchForgeError(`Invalid branch name: "${name}"`, {
      code: 'INVALID_BRANCH_NAME',
      hint: 'Use alphanumeric characters, ".", "_", "-", or "/" without leading/trailing slashes or "..".'
    });
  }
}

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Initialize a new BranchForge repository (or safely repair missing directories
 * in an existing `.forge/` repository without overwriting existing data).
 *
 * @param {string} [targetDir=process.cwd()]
 * @param {object} [options]
 * @param {string} [options.defaultBranch]
 * @returns {Promise<{ repoRoot: string, forgeDir: string, branch: string, headRef: string, reinitialized: boolean }>}
 */
export async function initRepository(targetDir = process.cwd(), options = {}) {
  const defaultBranch = options.defaultBranch || DEFAULT_BRANCH;
  assertValidBranchName(defaultBranch);

  const repoRoot = path.resolve(targetDir);
  await fs.mkdir(repoRoot, { recursive: true });

  const forgeDir = path.join(repoRoot, FORGE_DIR);
  const alreadyExists = await pathExists(forgeDir);

  if (alreadyExists) {
    const stat = await fs.stat(forgeDir);
    if (!stat.isDirectory()) {
      throw new BranchForgeError(`Cannot initialize repository: "${forgeDir}" exists and is not a directory.`, {
        code: 'INIT_CONFLICT'
      });
    }
  }

  const requiredDirs = [
    forgeDir,
    path.join(forgeDir, OBJECTS_DIR),
    path.join(forgeDir, REFS_DIR),
    path.join(forgeDir, REFS_DIR, HEADS_DIR),
    path.join(forgeDir, REFS_DIR, REMOTES_DIR),
    path.join(forgeDir, REFS_DIR, TAGS_DIR),
    path.join(forgeDir, LOGS_DIR)
  ];

  for (const dir of requiredDirs) {
    await fs.mkdir(dir, { recursive: true });
  }

  const headRef = `${REFS_DIR}/${HEADS_DIR}/${defaultBranch}`;
  const headPath = path.join(forgeDir, HEAD_FILE);
  if (!(await pathExists(headPath))) {
    await writeSymbolicHead(forgeDir, headRef);
  }

  const indexPath = path.join(forgeDir, INDEX_FILE);
  if (!(await pathExists(indexPath))) {
    await writeIndex(forgeDir, createEmptyIndex());
  }

  const configPath = path.join(forgeDir, CONFIG_FILE);
  if (!(await pathExists(configPath))) {
    const config = {
      repositoryFormatVersion: 1,
      hashAlgorithm: HASH_ALGORITHM,
      compression: 'zlib',
      defaultBranch,
      createdAt: new Date().toISOString()
    };
    await writeFileAtomic(configPath, `${JSON.stringify(config, null, 2)}\n`);
  }

  const currentHead = await readHead(forgeDir);

  return {
    repoRoot,
    forgeDir,
    branch: currentHead.branch ?? defaultBranch,
    headRef: currentHead.ref ?? headRef,
    reinitialized: alreadyExists
  };
}
