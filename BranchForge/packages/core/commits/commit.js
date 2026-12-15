import os from 'node:os';
import { getCredential } from '../remotes/credentials.js';
import { requireNoMerge, mergeCommit } from '../branches/mergeState.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  CONFIG_FILE,
  FORGE_DIR,
  LOGS_DIR,
  OBJECT_TYPES,
  BranchForgeError
} from '@branchforge/shared';
import { EngineEventRecorder } from '@branchforge/event-recorder';
import { loadIgnoreMatcher } from '../filesystem/ignore.js';
import {
  beginOperationJournal,
  completeOperationJournal,
  withRepoOperationLock
} from '../filesystem/journal.js';
import { scanWorkingTree, toPosixPath } from '../filesystem/walker.js';
import { readIndex, writeIndex } from '../index/indexStore.js';
import { appendReflog, compareAndSwapLocalRef, readHead, writeDetachedHead } from '../refs/head.js';
import { openRepository } from '../repository/locator.js';
import { buildTreeFromIndex, flattenTree } from './treeBuilder.js';

function assertInsideRepo(repoRoot, absTarget, rawInput) {
  const rel = path.relative(repoRoot, absTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new BranchForgeError(`Path "${rawInput}" is outside repository root "${repoRoot}".`, {
      code: 'PATH_OUTSIDE_REPO'
    });
  }
  const posixRel = toPosixPath(rel);
  if (posixRel === FORGE_DIR || posixRel.startsWith(`${FORGE_DIR}/`)) {
    throw new BranchForgeError(`Cannot stage internal repository directory "${FORGE_DIR}".`, {
      code: 'FORBIDDEN_STAGE_PATH'
    });
  }
  return posixRel;
}

/**
 * Stage one or more files or directories (including `.`) into `.forge/index`.
 * Also records deletions when a previously indexed path has been removed on disk.
 *
 * @param {string} [startDir=process.cwd()]
 * @param {string[]} [targetPaths=['.']]
 * @returns {Promise<{
 *   repoRoot: string,
 *   filesStaged: number,
 *   newObjects: number,
 *   reusedObjects: number,
 *   removedFromIndex: number,
 *   bytesSaved: number,
 *   stagedPaths: string[]
 * }>}
 */
export async function stagePaths(startDir = process.cwd(), targetPaths = ['.']) {
  if (!Array.isArray(targetPaths) || targetPaths.length === 0) {
    throw new BranchForgeError('Specify at least one path to stage (e.g., "forge add ." or "forge add <file>").', {
      code: 'NO_PATHS_SPECIFIED'
    });
  }

  const { repoRoot, forgeDir, objectStore } = await openRepository(startDir);
  return withRepoOperationLock(forgeDir, 'add', async () => {
  const recorder = new EngineEventRecorder({
    repositoryId: path.basename(repoRoot),
    command: `forge add ${targetPaths.join(' ')}`,
    eventsLogPath: path.join(forgeDir, LOGS_DIR, 'events.jsonl')
  });

  const index = await readIndex(forgeDir);
  const indexMap = new Map(index.entries.map((e) => [e.path, e]));
  recorder.setBeforeState({ indexCount: index.entries.length });
  const matcher = await loadIgnoreMatcher(repoRoot);

  const scanStart = Date.now();
  const filesToStage = new Map();
  const pathsToDelete = new Set();

  for (const rawTarget of targetPaths) {
    const absTarget = path.resolve(startDir, rawTarget);
    const posixRel = assertInsideRepo(repoRoot, absTarget, rawTarget);

    let stat = null;
    try {
      stat = await fs.stat(absTarget);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }

    if (!stat) {
      // Check if this missing path (or directory prefix) is tracked in the index
      let matchedTracked = false;
      for (const existingPath of indexMap.keys()) {
        if (
          posixRel === '' ||
          existingPath === posixRel ||
          existingPath.startsWith(`${posixRel}/`)
        ) {
          pathsToDelete.add(existingPath);
          matchedTracked = true;
        }
      }
      if (!matchedTracked) {
        throw new BranchForgeError(`Pathspec "${rawTarget}" did not match any files.`, {
          code: 'PATHSPEC_NOT_FOUND',
          hint: 'Check the file path or run "forge status" to see untracked files.'
        });
      }
      continue;
    }

    if (stat.isDirectory()) {
      const { files } = await scanWorkingTree(repoRoot);
      const prefix = posixRel === '' || posixRel === '.' ? '' : `${posixRel}/`;
      const workingSet = new Set();

      for (const file of files) {
        if (!prefix || file.path.startsWith(prefix)) {
          filesToStage.set(file.path, file);
          workingSet.add(file.path);
        }
      }

      // Stage deletions for any tracked files inside this directory that no longer exist
      for (const existingPath of indexMap.keys()) {
        if ((!prefix || existingPath.startsWith(prefix)) && !workingSet.has(existingPath)) {
          pathsToDelete.add(existingPath);
        }
      }
    } else if (stat.isFile()) {
      if (matcher.isIgnored(posixRel, false) && !indexMap.has(posixRel)) {
        // Skip ignored files silently unless already tracked, matching standard DVCS ergonomics
        continue;
      }
      const mode = (stat.mode & 0o111) !== 0 ? '100755' : '100644';
      filesToStage.set(posixRel, {
        path: posixRel,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        mode
      });
    }
  }

  const scanDurationMs = Date.now() - scanStart;
  recorder.recordStage({
    stage: 'Scan working files',
    durationMs: scanDurationMs,
    filesProcessed: filesToStage.size + pathsToDelete.size,
    detail: `Found ${filesToStage.size} file(s) to hash and ${pathsToDelete.size} deletion(s).`,
    explanation: 'Walks the working directory using POSIX paths while excluding .forge/ and .forgeignore matches.'
  });

  const hashStart = Date.now();
  let newObjects = 0;
  let reusedObjects = 0;
  let bytesSaved = 0;
  const stagedPaths = [];
  const blobNodes = [];
  const blobHashes = [];

  for (const fileInfo of filesToStage.values()) {
    const content = await fs.readFile(path.join(repoRoot, fileInfo.path));
    const result = await objectStore.writeBlob(content);
    if (result.reused) {
      reusedObjects += 1;
      bytesSaved += result.byteLength;
    } else {
      newObjects += 1;
    }

    blobHashes.push(result.hash);
    if (blobNodes.length < 24) {
      blobNodes.push({
        id: result.hash,
        type: 'blob',
        label: fileInfo.path,
        shortHash: result.hash.slice(0, 7),
        reused: result.reused,
        byteLength: result.byteLength
      });
    }

    indexMap.set(fileInfo.path, {
      path: fileInfo.path,
      mode: fileInfo.mode,
      hash: result.hash,
      size: fileInfo.size,
      mtimeMs: fileInfo.mtimeMs
    });
    stagedPaths.push(fileInfo.path);
  }

  recorder.recordStage({
    stage: 'Hash & store blobs',
    durationMs: Date.now() - hashStart,
    hashes: blobHashes.slice(0, 24),
    filesProcessed: filesToStage.size,
    objectsReused: reusedObjects,
    newObjects,
    bytesSaved,
    detail: `${newObjects} new blob(s), ${reusedObjects} reused (${bytesSaved} bytes deduplicated).`,
    explanation: 'Computes SHA-256 over "blob <size>\\0<bytes>" before Zlib compression; identical hashes skip rewriting.',
    nodes: blobNodes
  });

  let removedFromIndex = 0;
  for (const delPath of pathsToDelete) {
    if (indexMap.delete(delPath)) {
      removedFromIndex += 1;
      stagedPaths.push(delPath);
    }
  }

  const indexWriteStart = Date.now();
  await writeIndex(forgeDir, {
    version: index.version,
    entries: [...indexMap.values()]
  });

  recorder.recordStage({
    stage: 'Update staging index',
    durationMs: Date.now() - indexWriteStart,
    filesProcessed: indexMap.size,
    detail: `Wrote ${indexMap.size} sorted entries to .forge/index under lock.`,
    explanation: 'Acquires an exclusive .lock file and atomically renames the updated staging index.'
  });

  await recorder.finish({
    outcome: 'success',
    afterState: { indexCount: indexMap.size }
  });

  stagedPaths.sort();
  return {
    repoRoot,
    filesStaged: filesToStage.size + removedFromIndex,
    newObjects,
    reusedObjects,
    removedFromIndex,
    bytesSaved,
    stagedPaths
  };
  });
}

async function resolveCommitAuthor(forgeDir, explicitAuthor) {
  if (explicitAuthor) return explicitAuthor;

  const envName = process.env.FORGE_AUTHOR_NAME;
  const envEmail = process.env.FORGE_AUTHOR_EMAIL;
  if (envName) {
    return envEmail ? { name: envName, email: envEmail } : envName;
  }

  try {
    const raw = await fs.readFile(path.join(forgeDir, CONFIG_FILE), 'utf8');
    const config = JSON.parse(raw);
    if (config.user && config.user.name) {
      return config.user;
    }
    const origin = config.remotes?.origin?.origin;
    if (origin) {
      const account = await getCredential(origin);
      if (account?.username) return account.username;
    }
  } catch {
    // Fallback below
  }

  return os.userInfo().username;
}

/**
 * Create a new commit snapshot from the staging index and advance HEAD / current branch.
 *
 * @param {string} [startDir=process.cwd()]
 * @param {object} options
 * @param {string} options.message
 * @param {string|{ name: string, email?: string }} [options.author]
 * @param {boolean} [options.allowEmpty=false]
 * @param {string[]} [options.extraParents=[]]
 * @param {string|Date} [options.timestamp]
 */
export async function createCommit(startDir = process.cwd(), options = {}) {
  const { message, author, allowEmpty = false, extraParents = [], timestamp } = options;
  if (typeof message !== 'string' || !message.trim()) {
    throw new BranchForgeError('Commit message is required and cannot be empty.', {
      code: 'EMPTY_COMMIT_MESSAGE',
      hint: 'Pass a message with: forge commit -m "Describe your change"'
    });
  }

  const { repoRoot, forgeDir, objectStore } = await openRepository(startDir);
  return withRepoOperationLock(forgeDir, 'commit', async () => {
  if (!options[mergeCommit]) await requireNoMerge(forgeDir);
  const recorder = new EngineEventRecorder({
    repositoryId: path.basename(repoRoot),
    command: `forge commit -m "${message.split('\n')[0]}"`,
    eventsLogPath: path.join(forgeDir, LOGS_DIR, 'events.jsonl')
  });

  const tReadIndex = Date.now();
  const head = await readHead(forgeDir);
  const index = await readIndex(forgeDir);
  recorder.setBeforeState({
    branch: head.branch,
    headHash: head.hash,
    indexCount: index.entries.length
  });

  recorder.recordStage({
    stage: 'Read index',
    durationMs: Date.now() - tReadIndex,
    filesProcessed: index.entries.length,
    detail: `Loaded ${index.entries.length} staged entry/entries from .forge/index.`,
    explanation: 'Reads the current staging snapshot mapping tracked paths to immutable blob SHA-256 hashes.'
  });

  const tResolve = Date.now();
  let headEntries = new Map();
  if (head.hash) {
    const parentCommit = await objectStore.readCommit(head.hash);
    headEntries = await flattenTree(objectStore, parentCommit.tree);
  }

  if (index.entries.length === 0 && !head.hash && !allowEmpty) {
    throw new BranchForgeError('Nothing to commit (staging index is empty).', {
      code: 'EMPTY_COMMIT',
      hint: 'Stage files first with "forge add <file>" or "forge add .".'
    });
  }

  let blobsChanged = 0;
  let blobsUnchanged = 0;
  let bytesReused = 0;
  const resolveNodes = [];
  for (const entry of index.entries) {
    const prev = headEntries.get(entry.path);
    const reused = Boolean(prev && prev.hash === entry.hash);
    if (reused) {
      blobsUnchanged += 1;
      bytesReused += entry.size || 0;
    } else {
      blobsChanged += 1;
    }
    if (resolveNodes.length < 24) {
      resolveNodes.push({
        id: entry.hash,
        type: 'blob',
        label: entry.path,
        shortHash: entry.hash.slice(0, 7),
        reused
      });
    }
  }

  recorder.recordStage({
    stage: 'Resolve file objects',
    durationMs: Date.now() - tResolve,
    hashes: index.entries.slice(0, 24).map((e) => e.hash),
    filesProcessed: index.entries.length,
    objectsReused: blobsUnchanged,
    newObjects: 0,
    bytesSaved: bytesReused,
    detail: `${index.entries.length} staged file(s): ${blobsUnchanged} unchanged blob(s) reused from prior commit, ${blobsChanged} updated.`,
    explanation: 'Compares staged blob hashes against HEAD to identify which immutable blobs are reused across snapshots.',
    nodes: resolveNodes
  });

  const tTree = Date.now();
  const { rootTreeHash, treesCreated, treesReused } = await buildTreeFromIndex(
    objectStore,
    index.entries
  );

  // Compare proposed root tree against parent HEAD tree to prevent unintended empty commits
  if (head.hash && !allowEmpty && extraParents.length === 0) {
    const parentCommit = await objectStore.readCommit(head.hash);
    if (parentCommit.tree === rootTreeHash) {
      throw new BranchForgeError('No staged changes to commit (working snapshot matches HEAD).', {
        code: 'EMPTY_COMMIT',
        hint: 'Stage changes with "forge add" or pass --allow-empty if intentional.'
      });
    }
  }

  recorder.recordStage({
    stage: 'Build tree objects',
    durationMs: Date.now() - tTree,
    hashes: [rootTreeHash],
    filesProcessed: index.entries.length,
    objectsReused: treesReused,
    newObjects: treesCreated,
    detail: `Root tree ${rootTreeHash.slice(0, 7)} (${treesCreated} new tree(s), ${treesReused} reused).`,
    explanation: 'Groups flat POSIX paths into a directory trie and hashes nested tree objects bottom-up.',
    nodes: [
      {
        id: rootTreeHash,
        type: 'tree',
        label: 'root tree',
        shortHash: rootTreeHash.slice(0, 7),
        reused: treesCreated === 0
      }
    ]
  });

  // Compute change summary against HEAD
  const indexMap = new Map(index.entries.map((e) => [e.path, e]));
  let added = 0;
  let modified = 0;
  let deleted = 0;

  for (const [filePath, entry] of indexMap.entries()) {
    const prev = headEntries.get(filePath);
    if (!prev) added += 1;
    else if (prev.hash !== entry.hash || prev.mode !== entry.mode) modified += 1;
  }
  for (const prevPath of headEntries.keys()) {
    if (!indexMap.has(prevPath)) deleted += 1;
  }

  const tCommit = Date.now();
  const parents = head.hash ? [head.hash, ...extraParents] : [...extraParents];
  const resolvedAuthor = await resolveCommitAuthor(forgeDir, author);
  const commitTs = timestamp ? new Date(timestamp).toISOString() : new Date().toISOString();

  const commitWrite = await objectStore.writeCommit({
    tree: rootTreeHash,
    parents,
    author: resolvedAuthor,
    timestamp: commitTs,
    message
  });

  recorder.recordStage({
    stage: 'Create commit',
    durationMs: Date.now() - tCommit,
    hashes: [commitWrite.hash],
    newObjects: commitWrite.reused ? 0 : 1,
    objectsReused: commitWrite.reused ? 1 : 0,
    detail: `Commit ${commitWrite.hash.slice(0, 7)} -> tree ${rootTreeHash.slice(0, 7)} (${parents.length} parent(s)).`,
    explanation: 'Binds root tree hash, parent hash(es), author, timestamp, and message into an immutable SHA-256 commit.',
    nodes: [
      {
        id: commitWrite.hash,
        type: 'commit',
        label: message.split('\n')[0],
        shortHash: commitWrite.hash.slice(0, 7),
        reused: commitWrite.reused
      }
    ]
  });

  const tRef = Date.now();
  const journalId = await beginOperationJournal(
    forgeDir,
    'commit',
    head.symbolic && head.ref ? [head.ref] : []
  );
  try {
    if (head.symbolic && head.ref) {
      const cas = await compareAndSwapLocalRef(forgeDir, head.ref, head.hash, commitWrite.hash);
      if (!cas.ok) {
        throw new BranchForgeError(
          `Branch "${head.branch}" moved concurrently during commit. Please retry.`,
          { code: 'CONCURRENT_REF_UPDATE' }
        );
      }
      await appendReflog(forgeDir, head.ref, {
        oldHash: head.hash,
        newHash: commitWrite.hash,
        author: typeof resolvedAuthor === 'string' ? resolvedAuthor : `${resolvedAuthor.name} <${resolvedAuthor.email}>`,
        timestamp: commitTs,
        action: head.hash ? `commit: ${message.split('\n')[0]}` : `commit (initial): ${message.split('\n')[0]}`
      });
    } else {
      await writeDetachedHead(forgeDir, commitWrite.hash);
    }

    await appendReflog(forgeDir, 'HEAD', {
      oldHash: head.hash,
      newHash: commitWrite.hash,
      author: typeof resolvedAuthor === 'string' ? resolvedAuthor : `${resolvedAuthor.name} <${resolvedAuthor.email}>`,
      timestamp: commitTs,
      action: head.hash ? `commit: ${message.split('\n')[0]}` : `commit (initial): ${message.split('\n')[0]}`
    });

    // Also ensure object type was stored properly
    const storedCommit = await objectStore.readObject(commitWrite.hash);
    if (storedCommit.type !== OBJECT_TYPES.COMMIT) {
      throw new BranchForgeError('Commit verification failed immediately after write.', {
        code: 'CORRUPT_OBJECT'
      });
    }
    await completeOperationJournal(forgeDir, journalId);
  } catch (err) {
    // Rollback ref if partially updated
    if (head.symbolic && head.ref && head.hash) {
      await compareAndSwapLocalRef(forgeDir, head.ref, commitWrite.hash, head.hash).catch(() => {});
    }
    await completeOperationJournal(forgeDir, journalId).catch(() => {});
    throw err;
  }

  recorder.recordStage({
    stage: 'Update reference',
    durationMs: Date.now() - tRef,
    hashes: [commitWrite.hash],
    detail: `${head.branch || 'HEAD'} moved ${(head.hash || '0000000').slice(0, 7)} -> ${commitWrite.hash.slice(0, 7)}.`,
    explanation: 'Atomically updates the branch pointer under an exclusive lock and appends an audit line to .forge/logs/.'
  });

  await recorder.finish({
    outcome: 'success',
    afterState: {
      branch: head.branch,
      headHash: commitWrite.hash,
      rootTreeHash,
      indexCount: index.entries.length
    }
  });

  return {
    repoRoot,
    hash: commitWrite.hash,
    shortHash: commitWrite.hash.slice(0, 7),
    branch: head.branch,
    detached: !head.symbolic,
    rootTreeHash,
    parents,
    author: resolvedAuthor,
    timestamp: commitTs,
    message,
    summary: {
      totalFiles: index.entries.length,
      added,
      modified,
      deleted,
      treesCreated,
      treesReused
    }
  };
  });
}
