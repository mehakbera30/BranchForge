import {
  BranchForgeError,
  CorruptObjectError,
  OBJECT_TYPES,
  VALID_OBJECT_TYPES
} from '@branchforge/shared';
import { assertValidHash } from './hash.js';

const FORBIDDEN_TREE_NAMES = new Set(['', '.', '..']);

/**
 * Validate a single tree entry name to prevent path traversal or duplicates.
 *
 * @param {string} name
 */
function assertValidTreeEntryName(name) {
  if (
    typeof name !== 'string' ||
    FORBIDDEN_TREE_NAMES.has(name) ||
    name.includes('/') ||
    name.includes('\\') ||
    name.includes('\0')
  ) {
    throw new BranchForgeError(`Invalid tree entry name: "${name}"`, {
      code: 'INVALID_TREE_ENTRY',
      hint: 'Tree entry names must be single path segments without "/", "\\", null bytes, "." or "..".'
    });
  }
}

/**
 * Deterministically serialize tree entries sorted lexicographically by name.
 * Each entry: { mode: string, type: 'blob'|'tree', hash: string, name: string }
 *
 * @param {Array<{ mode: string, type: string, hash: string, name: string }>} entries
 * @returns {Buffer}
 */
export function serializeTreeEntries(entries) {
  if (!Array.isArray(entries)) {
    throw new BranchForgeError('Tree entries must be an array.', {
      code: 'INVALID_TREE_ENTRY'
    });
  }

  const seenNames = new Set();
  const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const lines = sorted.map((entry) => {
    assertValidTreeEntryName(entry.name);
    if (seenNames.has(entry.name)) {
      throw new BranchForgeError(`Duplicate tree entry name: "${entry.name}"`, {
        code: 'INVALID_TREE_ENTRY'
      });
    }
    seenNames.add(entry.name);
    assertValidHash(entry.hash);

    if (entry.type !== OBJECT_TYPES.BLOB && entry.type !== OBJECT_TYPES.TREE) {
      throw new BranchForgeError(`Invalid tree entry type "${entry.type}" for "${entry.name}"`, {
        code: 'INVALID_TREE_ENTRY'
      });
    }
    if (!/^[0-7]{6}$/.test(String(entry.mode))) {
      throw new BranchForgeError(`Invalid file mode "${entry.mode}" for "${entry.name}"`, {
        code: 'INVALID_TREE_ENTRY'
      });
    }

    return `${entry.mode} ${entry.type} ${entry.hash}\t${entry.name}`;
  });

  return Buffer.from(lines.join('\n'), 'utf8');
}

/**
 * Parse a serialized tree content buffer into structured entries.
 *
 * @param {Buffer} contentBuffer
 * @returns {Array<{ mode: string, type: string, hash: string, name: string }>}
 */
export function parseTreeEntries(contentBuffer) {
  const text = contentBuffer.toString('utf8');
  if (!text) return [];

  return text.split('\n').map((line) => {
    const tabIdx = line.indexOf('\t');
    if (tabIdx === -1) {
      throw new CorruptObjectError('tree', `malformed tree line: ${line}`);
    }
    const meta = line.slice(0, tabIdx).split(' ');
    if (meta.length !== 3) {
      throw new CorruptObjectError('tree', `malformed tree metadata: ${line}`);
    }
    const name = line.slice(tabIdx + 1);
    assertValidTreeEntryName(name);

    const [mode, type, hash] = meta;
    if (type !== OBJECT_TYPES.BLOB && type !== OBJECT_TYPES.TREE) {
      throw new CorruptObjectError('tree', `invalid entry type "${type}"`);
    }

    return {
      mode,
      type,
      hash: assertValidHash(hash),
      name
    };
  });
}

/**
 * Format an author/tagger identity string deterministically.
 *
 * @param {string|{ name: string, email?: string }} identity
 * @returns {string}
 */
function formatIdentity(identity) {
  if (typeof identity === 'string') {
    const cleaned = identity.replace(/[\r\n]/g, ' ').trim();
    if (!cleaned) {
      throw new BranchForgeError('Author/tagger identity cannot be empty.', {
        code: 'INVALID_OBJECT_DATA'
      });
    }
    return cleaned;
  }

  if (identity && typeof identity === 'object' && identity.name) {
    const name = String(identity.name).replace(/[\r\n]/g, ' ').trim();
    const email = identity.email ? String(identity.email).replace(/[\r\n<>]/g, '').trim() : '';
    return email ? `${name} <${email}>` : name;
  }

  throw new BranchForgeError('Invalid author/tagger identity.', {
    code: 'INVALID_OBJECT_DATA'
  });
}

function normalizeTimestamp(timestamp) {
  const value = timestamp ? new Date(timestamp) : new Date();
  if (Number.isNaN(value.getTime())) {
    throw new BranchForgeError(`Invalid ISO timestamp: "${timestamp}"`, {
      code: 'INVALID_OBJECT_DATA'
    });
  }
  return value.toISOString();
}

/**
 * Deterministically serialize a commit payload:
 *   tree <hash>
 *   parent <hash> (repeated 0..N times)
 *   author <identity>
 *   timestamp <ISO-8601>
 *
 *   <message>
 *
 * @param {object} commit
 * @param {string} commit.tree
 * @param {string[]} [commit.parents=[]]
 * @param {string|{ name: string, email?: string }} commit.author
 * @param {string|Date} [commit.timestamp]
 * @param {string} commit.message
 * @returns {Buffer}
 */
export function serializeCommit(commit) {
  if (!commit || typeof commit !== 'object') {
    throw new BranchForgeError('Commit payload must be an object.', { code: 'INVALID_COMMIT' });
  }

  const treeHash = assertValidHash(commit.tree);
  const parents = Array.isArray(commit.parents) ? commit.parents : [];
  for (const parentHash of parents) {
    assertValidHash(parentHash);
  }

  const author = formatIdentity(commit.author);
  const timestamp = normalizeTimestamp(commit.timestamp);
  const message = typeof commit.message === 'string' ? commit.message.trimEnd() : '';

  if (!message.trim()) {
    throw new BranchForgeError('Commit message cannot be empty.', {
      code: 'EMPTY_COMMIT_MESSAGE',
      hint: 'Provide a descriptive commit message with -m "message".'
    });
  }

  const headerLines = [
    `tree ${treeHash}`,
    ...parents.map((p) => `parent ${p}`),
    `author ${author}`,
    `timestamp ${timestamp}`
  ];

  return Buffer.from(`${headerLines.join('\n')}\n\n${message}\n`, 'utf8');
}

/**
 * Parse a commit object content buffer.
 *
 * @param {Buffer} contentBuffer
 * @returns {{ tree: string, parents: string[], author: string, timestamp: string, message: string }}
 */
export function parseCommit(contentBuffer) {
  const text = contentBuffer.toString('utf8');
  const separatorIdx = text.indexOf('\n\n');
  if (separatorIdx === -1) {
    throw new CorruptObjectError('commit', 'missing header/message separator');
  }

  const headerText = text.slice(0, separatorIdx);
  const message = text.slice(separatorIdx + 2).replace(/\n$/, '');
  const lines = headerText.split('\n');

  let tree = null;
  const parents = [];
  let author = null;
  let timestamp = null;

  for (const line of lines) {
    const spaceIdx = line.indexOf(' ');
    if (spaceIdx === -1) {
      throw new CorruptObjectError('commit', `malformed header line: ${line}`);
    }
    const key = line.slice(0, spaceIdx);
    const val = line.slice(spaceIdx + 1);

    if (key === 'tree') tree = assertValidHash(val);
    else if (key === 'parent') parents.push(assertValidHash(val));
    else if (key === 'author') author = val;
    else if (key === 'timestamp') timestamp = val;
    else throw new CorruptObjectError('commit', `unknown header field "${key}"`);
  }

  if (!tree || !author || !timestamp) {
    throw new CorruptObjectError('commit', 'missing required tree, author, or timestamp field');
  }

  return { tree, parents, author, timestamp, message };
}

/**
 * Deterministically serialize an annotated tag payload:
 *   object <hash>
 *   type <blob|tree|commit|tag>
 *   tag <name>
 *   tagger <identity>
 *   timestamp <ISO-8601>
 *
 *   <message>
 *
 * @param {object} tagData
 * @param {string} tagData.object
 * @param {string} [tagData.type='commit']
 * @param {string} tagData.tag
 * @param {string|{ name: string, email?: string }} tagData.tagger
 * @param {string|Date} [tagData.timestamp]
 * @param {string} [tagData.message='']
 * @returns {Buffer}
 */
export function serializeTag(tagData) {
  if (!tagData || typeof tagData !== 'object') {
    throw new BranchForgeError('Tag payload must be an object.', { code: 'INVALID_TAG' });
  }

  const targetHash = assertValidHash(tagData.object);
  const targetType = tagData.type || OBJECT_TYPES.COMMIT;
  if (!VALID_OBJECT_TYPES.has(targetType)) {
    throw new BranchForgeError(`Invalid target object type "${targetType}" for tag.`, {
      code: 'INVALID_TAG'
    });
  }

  const tagName = String(tagData.tag || '').trim();
  if (!tagName || /[\s\0]/.test(tagName)) {
    throw new BranchForgeError(`Invalid tag name "${tagData.tag}".`, {
      code: 'INVALID_TAG'
    });
  }

  const tagger = formatIdentity(tagData.tagger);
  const timestamp = normalizeTimestamp(tagData.timestamp);
  const message = typeof tagData.message === 'string' ? tagData.message.trimEnd() : '';

  const headerLines = [
    `object ${targetHash}`,
    `type ${targetType}`,
    `tag ${tagName}`,
    `tagger ${tagger}`,
    `timestamp ${timestamp}`
  ];

  return Buffer.from(`${headerLines.join('\n')}\n\n${message}\n`, 'utf8');
}

/**
 * Parse an annotated tag object content buffer.
 *
 * @param {Buffer} contentBuffer
 * @returns {{ object: string, type: string, tag: string, tagger: string, timestamp: string, message: string }}
 */
export function parseTag(contentBuffer) {
  const text = contentBuffer.toString('utf8');
  const separatorIdx = text.indexOf('\n\n');
  if (separatorIdx === -1) {
    throw new CorruptObjectError('tag', 'missing header/message separator');
  }

  const headerText = text.slice(0, separatorIdx);
  const message = text.slice(separatorIdx + 2).replace(/\n$/, '');
  const lines = headerText.split('\n');

  let object = null;
  let type = null;
  let tag = null;
  let tagger = null;
  let timestamp = null;

  for (const line of lines) {
    const spaceIdx = line.indexOf(' ');
    if (spaceIdx === -1) {
      throw new CorruptObjectError('tag', `malformed header line: ${line}`);
    }
    const key = line.slice(0, spaceIdx);
    const val = line.slice(spaceIdx + 1);

    if (key === 'object') object = assertValidHash(val);
    else if (key === 'type') {
      if (!VALID_OBJECT_TYPES.has(val)) {
        throw new CorruptObjectError('tag', `invalid target type "${val}"`);
      }
      type = val;
    } else if (key === 'tag') tag = val;
    else if (key === 'tagger') tagger = val;
    else if (key === 'timestamp') timestamp = val;
    else throw new CorruptObjectError('tag', `unknown header field "${key}"`);
  }

  if (!object || !type || !tag || !tagger || !timestamp) {
    throw new CorruptObjectError('tag', 'missing required tag metadata fields');
  }

  return { object, type, tag, tagger, timestamp, message };
}

/**
 * Heuristic binary detector: checks the first 8000 bytes for NUL bytes.
 *
 * @param {Buffer} buffer
 * @returns {boolean}
 */
export function isBinaryBuffer(buffer) {
  const sampleLen = Math.min(buffer.length, 8000);
  for (let i = 0; i < sampleLen; i += 1) {
    if (buffer[i] === 0) return true;
  }
  return false;
}
