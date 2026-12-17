import fs from 'node:fs/promises';
import path from 'node:path';
import { OBJECT_TYPES, REFS_DIR, TAGS_DIR, BranchForgeError } from '@branchforge/shared';
import { withLock } from '../filesystem/atomic.js';
import { openRepository } from '../repository/locator.js';
import { listRefs, readRef, resolveRevision, writeRef } from './head.js';

const TAG_NAME_RE = /^[A-Za-z0-9._/-]+$/;

function assertValidTagName(name) {
  if (
    typeof name !== 'string' ||
    !name ||
    !TAG_NAME_RE.test(name) ||
    name.startsWith('/') ||
    name.endsWith('/') ||
    name.includes('..') ||
    name.endsWith('.lock')
  ) {
    throw new BranchForgeError(`Invalid tag name: "${name}"`, {
      code: 'INVALID_TAG_NAME'
    });
  }
}

export async function listTags(startDir = process.cwd()) {
  const { repoRoot, forgeDir, objectStore } = await openRepository(startDir);
  const { tags } = await listRefs(forgeDir);

  const enriched = [];
  for (const t of tags) {
    const obj = await objectStore.readObject(t.hash);
    if (obj.type === OBJECT_TYPES.TAG) {
      const parsed = await objectStore.readTag(t.hash);
      enriched.push({
        name: t.name,
        hash: t.hash,
        targetHash: parsed.object,
        annotated: true,
        tagger: parsed.tagger,
        timestamp: parsed.timestamp,
        message: parsed.message
      });
    } else {
      enriched.push({
        name: t.name,
        hash: t.hash,
        targetHash: t.hash,
        annotated: false,
        tagger: null,
        timestamp: null,
        message: ''
      });
    }
  }

  enriched.sort((a, b) => a.name.localeCompare(b.name));
  return { repoRoot, tags: enriched };
}

export async function createTag(
  startDir = process.cwd(),
  name,
  target = 'HEAD',
  { annotated = false, message = '', tagger = 'BranchForge Developer <dev@branchforge.local>' } = {}
) {
  assertValidTagName(name);
  const { repoRoot, forgeDir, objectStore } = await openRepository(startDir);
  const refPath = `${REFS_DIR}/${TAGS_DIR}/${name}`;

  if (await readRef(forgeDir, refPath)) {
    throw new BranchForgeError(`Tag "${name}" already exists.`, { code: 'TAG_EXISTS' });
  }

  const targetHash = await resolveRevision(forgeDir, objectStore, target);
  if (!targetHash) {
    throw new BranchForgeError(`Cannot create tag "${name}": "${target}" has no commits.`, {
      code: 'UNBORN_HEAD'
    });
  }

  const targetObj = await objectStore.readObject(targetHash);
  let storedHash = targetHash;

  if (annotated || message) {
    const tagWrite = await objectStore.writeTag({
      object: targetHash,
      type: targetObj.type,
      tag: name,
      tagger,
      timestamp: new Date().toISOString(),
      message: message || `Release ${name}`
    });
    storedHash = tagWrite.hash;
  }

  await writeRef(forgeDir, refPath, storedHash);
  return {
    repoRoot,
    name,
    hash: storedHash,
    targetHash,
    annotated: Boolean(annotated || message)
  };
}

export async function deleteTag(startDir = process.cwd(), name) {
  assertValidTagName(name);
  const { repoRoot, forgeDir } = await openRepository(startDir);
  const refPath = `${REFS_DIR}/${TAGS_DIR}/${name}`;
  const existing = await readRef(forgeDir, refPath);
  if (!existing) {
    throw new BranchForgeError(`Tag "${name}" not found.`, { code: 'TAG_NOT_FOUND' });
  }

  const fullPath = path.join(forgeDir, refPath);
  await withLock(fullPath, async () => {
    await fs.rm(fullPath, { force: true });
  });

  return { repoRoot, deleted: name, hash: existing };
}
