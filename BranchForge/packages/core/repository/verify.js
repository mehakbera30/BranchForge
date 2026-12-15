import fs from 'node:fs/promises';
import path from 'node:path';
import { HEADS_DIR, REFS_DIR, REMOTES_DIR, TAGS_DIR } from '@branchforge/shared';
import { readIndex } from '../index/indexStore.js';
import { readHead } from '../refs/head.js';
import { openRepository } from './locator.js';

async function collectRefFiles(baseDir, prefix) {
  const results = [];
  let entries = [];
  try {
    entries = await fs.readdir(baseDir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return results;
    throw error;
  }

  for (const entry of entries) {
    const fullPath = path.join(baseDir, entry.name);
    const relRef = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      results.push(...(await collectRefFiles(fullPath, relRef)));
    } else if (entry.isFile() && !entry.name.endsWith('.lock')) {
      results.push({ ref: relRef, fullPath });
    }
  }
  return results;
}

/**
 * Inspect an object in the repository by full hash or unambiguous prefix.
 *
 * @param {string} [startDir=process.cwd()]
 * @param {string} hashOrPrefix
 */
export async function inspectRepositoryObject(startDir = process.cwd(), hashOrPrefix) {
  const { repoRoot, objectStore } = await openRepository(startDir);
  const inspected = await objectStore.inspectObject(hashOrPrefix);
  return {
    repoRoot,
    ...inspected
  };
}

/**
 * Verify complete repository integrity:
 *  - Object store SHA-256 hashes, headers, Zlib streams, and object-to-object links
 *  - HEAD and all branch/remote/tag references
 *  - Staging index entry object references
 *
 * @param {string} [startDir=process.cwd()]
 */
export async function verifyRepository(startDir = process.cwd()) {
  const { repoRoot, forgeDir, objectStore } = await openRepository(startDir);
  const storeReport = await objectStore.verifyStore();
  const existingHashes = new Set(await objectStore.listHashes());

  const brokenRefs = [];
  const brokenIndexEntries = [];

  // Verify HEAD
  let headStatus = null;
  try {
    headStatus = await readHead(forgeDir);
    if (!headStatus.symbolic && headStatus.hash && !existingHashes.has(headStatus.hash)) {
      brokenRefs.push({
        ref: 'HEAD',
        targetHash: headStatus.hash,
        reason: 'detached HEAD points to a missing object'
      });
    }
  } catch (error) {
    brokenRefs.push({
      ref: 'HEAD',
      targetHash: null,
      reason: error instanceof Error ? error.message : String(error)
    });
  }

  // Verify all refs under refs/{heads,remotes,tags}
  const refRoots = [HEADS_DIR, REMOTES_DIR, TAGS_DIR];
  let refCount = 0;
  for (const sub of refRoots) {
    const refFiles = await collectRefFiles(path.join(forgeDir, REFS_DIR, sub), `${REFS_DIR}/${sub}`);
    for (const item of refFiles) {
      refCount += 1;
      const targetHash = (await fs.readFile(item.fullPath, 'utf8')).trim();
      if (!/^[a-f0-9]{64}$/.test(targetHash)) {
        brokenRefs.push({
          ref: item.ref,
          targetHash,
          reason: 'malformed SHA-256 reference hash'
        });
      } else if (!existingHashes.has(targetHash)) {
        brokenRefs.push({
          ref: item.ref,
          targetHash,
          reason: 'reference points to missing object'
        });
      }
    }
  }

  // Verify staging index object references
  const index = await readIndex(forgeDir);
  for (const entry of index.entries) {
    if (!existingHashes.has(entry.hash)) {
      brokenIndexEntries.push({
        path: entry.path,
        hash: entry.hash,
        reason: 'index entry references missing object'
      });
    }
  }

  const ok = storeReport.ok && brokenRefs.length === 0 && brokenIndexEntries.length === 0;

  return {
    ok,
    repoRoot,
    ...storeReport,
    refCount,
    indexEntryCount: index.entries.length,
    brokenRefs,
    brokenIndexEntries
  };
}
