/**
 * Shared constants for the BranchForge distributed version control system.
 */

export const FORGE_DIR = '.forge';
export const OBJECTS_DIR = 'objects';
export const REFS_DIR = 'refs';
export const HEADS_DIR = 'heads';
export const REMOTES_DIR = 'remotes';
export const TAGS_DIR = 'tags';
export const LOGS_DIR = 'logs';
export const HEAD_FILE = 'HEAD';
export const INDEX_FILE = 'index';
export const CONFIG_FILE = 'config';
export const IGNORE_FILE = '.forgeignore';

export const DEFAULT_BRANCH = 'main';
export const HASH_ALGORITHM = 'sha256';
export const HASH_HEX_LENGTH = 64;

export const OBJECT_TYPES = Object.freeze({
  BLOB: 'blob',
  TREE: 'tree',
  COMMIT: 'commit',
  TAG: 'tag'
});

export const VALID_OBJECT_TYPES = new Set(Object.values(OBJECT_TYPES));

export const INDEX_VERSION = 1;

export const EXIT_CODES = Object.freeze({
  SUCCESS: 0,
  GENERAL_ERROR: 1,
  USAGE_ERROR: 2,
  NOT_A_REPOSITORY: 3,
  CORRUPT_OBJECT: 4,
  LOCK_ERROR: 5
});
