import fs from 'node:fs/promises';
import path from 'node:path';
import { LOGS_DIR, OBJECT_TYPES } from '@branchforge/shared';
import { readEventTraces } from '@branchforge/event-recorder';
import { flattenTree } from '../commits/treeBuilder.js';
import { listRefs } from '../refs/head.js';
import { openRepository } from './locator.js';

/**
 * Compute consistent storage intelligence metrics (separating deduplication
 * from Zlib compression), commit history counts, contributor activity, and
 * file change frequency across an ObjectStore and branch tips.
 *
 * @param {import('../objects/store.js').ObjectStore} objectStore
 * @param {Array<{ name: string, hash: string }>} branchTips
 */
export async function computeStoreMetrics(objectStore, branchTips = []) {
  const allHashes = await objectStore.listHashes();
  const byTypeCount = { blob: 0, tree: 0, commit: 0, tag: 0 };
  const byTypeRawBytes = { blob: 0, tree: 0, commit: 0, tag: 0 };

  let uniqueRawBytes = 0;
  let compressedBytes = 0;
  const blobSizeCache = new Map();

  for (const hash of allHashes) {
    const obj = await objectStore.readObject(hash);
    compressedBytes += obj.compressedLength ?? (await fs.stat(objectStore.getObjectPath(hash))).size;
    byTypeCount[obj.type] += 1;
    byTypeRawBytes[obj.type] += obj.byteLength;
    uniqueRawBytes += obj.byteLength;
    if (obj.type === OBJECT_TYPES.BLOB) {
      blobSizeCache.set(hash, obj.byteLength);
    }
  }

  // Walk unique commits reachable from branch tips
  const visitedCommits = new Set();
  const commits = [];
  const queue = branchTips.map((b) => b.hash);
  while (queue.length > 0) {
    const hash = queue.shift();
    if (!hash || visitedCommits.has(hash)) continue;
    visitedCommits.add(hash);
    const commit = await objectStore.readCommit(hash);
    commits.push({ hash, ...commit });
    for (const p of commit.parents) queue.push(p);
  }

  // Sum logical snapshot bytes across all commits, contributor counts, and file churn
  let historicalLogicalBytes = 0;
  const contributorCounts = new Map();
  const fileChangeCounts = new Map();
  const treeFlatCache = new Map();

  async function getFlat(treeHash) {
    if (!treeFlatCache.has(treeHash)) {
      treeFlatCache.set(treeHash, await flattenTree(objectStore, treeHash));
    }
    return treeFlatCache.get(treeHash);
  }

  for (const c of commits) {
    const author = c.author || 'Unknown';
    contributorCounts.set(author, (contributorCounts.get(author) || 0) + 1);

    const flat = await getFlat(c.tree);
    for (const entry of flat.values()) {
      historicalLogicalBytes += blobSizeCache.get(entry.hash) || 0;
    }

    const parentFlat =
      c.parents.length > 0 ? await getFlat((await objectStore.readCommit(c.parents[0])).tree) : new Map();

    for (const [filePath, entry] of flat.entries()) {
      const prev = parentFlat.get(filePath);
      if (!prev || prev.hash !== entry.hash) {
        fileChangeCounts.set(filePath, (fileChangeCounts.get(filePath) || 0) + 1);
      }
    }
    for (const prevPath of parentFlat.keys()) {
      if (!flat.has(prevPath)) {
        fileChangeCounts.set(prevPath, (fileChangeCounts.get(prevPath) || 0) + 1);
      }
    }
  }

  const uniqueBlobRawBytes = byTypeRawBytes.blob;
  const deduplicationSavedBytes = Math.max(0, historicalLogicalBytes - uniqueBlobRawBytes);
  const deduplicationRatio =
    uniqueBlobRawBytes > 0 ? Number((historicalLogicalBytes / uniqueBlobRawBytes).toFixed(2)) : 1;

  const compressionSavedBytes = Math.max(0, uniqueRawBytes - compressedBytes);
  const compressionRatio =
    compressedBytes > 0 ? Number((uniqueRawBytes / compressedBytes).toFixed(2)) : 1;

  const contributors = [...contributorCounts.entries()]
    .map(([author, commitCount]) => ({ author, commits: commitCount }))
    .sort((a, b) => b.commits - a.commits);

  const fileFrequency = [...fileChangeCounts.entries()]
    .map(([path, changes]) => ({ path, changes }))
    .sort((a, b) => b.changes - a.changes)
    .slice(0, 15);

  return {
    objectCount: allHashes.length,
    byTypeCount,
    byTypeRawBytes,
    commitCount: commits.length,
    branchCount: branchTips.length,
    historicalLogicalBytes,
    uniqueRawBytes,
    uniqueBlobRawBytes,
    compressedBytes,
    deduplicationSavedBytes,
    deduplicationRatio,
    compressionSavedBytes,
    compressionRatio,
    contributors,
    fileFrequency
  };
}

/**
 * Compute full repository storage intelligence and telemetry latency stats.
 *
 * @param {string} [startDir=process.cwd()]
 */
export async function getRepositoryStats(startDir = process.cwd()) {
  const { repoRoot, forgeDir, objectStore } = await openRepository(startDir);
  const { branches, tags } = await listRefs(forgeDir);
  const metrics = await computeStoreMetrics(objectStore, branches);

  const traces = await readEventTraces(path.join(forgeDir, LOGS_DIR, 'events.jsonl'), 100);
  const avgCommandLatencyMs =
    traces.length > 0
      ? Number((traces.reduce((s, t) => s + (t.durationMs || 0), 0) / traces.length).toFixed(1))
      : 0;

  return {
    repoRoot,
    tagCount: tags.length,
    measuredOperations: traces.length,
    avgCommandLatencyMs,
    ...metrics
  };
}
