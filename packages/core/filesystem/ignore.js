import fs from 'node:fs/promises';
import path from 'node:path';
import { FORGE_DIR, IGNORE_FILE } from '@branchforge/shared';

/**
 * Convert a single .forgeignore glob pattern into a compiled matcher.
 * Rules:
 *  - Blank lines and `#` comments are ignored.
 *  - Leading `/` anchors the pattern to repository root.
 *  - Trailing `/` matches directories (and everything inside them).
 *  - `**` matches zero or more path segments; `*` matches within a segment; `?` matches one non-slash char.
 *  - Unanchored patterns without `/` match the basename at any depth.
 *
 * @param {string} rawPattern
 */
function compilePattern(rawPattern) {
  const trimmed = rawPattern.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;

  let pattern = trimmed.replaceAll('\\', '/');
  const dirOnly = pattern.endsWith('/');
  if (dirOnly) {
    pattern = pattern.slice(0, -1);
  }

  const anchored = pattern.startsWith('/');
  if (anchored) {
    pattern = pattern.slice(1);
  }

  const hasSlash = pattern.includes('/');
  const regexBody = globToRegex(pattern);

  let source;
  if (anchored || hasSlash) {
    source = dirOnly ? `^${regexBody}(?:/.*)?$` : `^${regexBody}$`;
  } else {
    source = dirOnly
      ? `(?:^|/)${regexBody}(?:/.*)?$`
      : `(?:^|/)${regexBody}$`;
  }

  return {
    raw: trimmed,
    dirOnly,
    regex: new RegExp(source)
  };
}

function globToRegex(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          out += '(?:.*/)?';
          i += 2;
        } else {
          out += '.*';
          i += 1;
        }
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else if ('\\^$.|+()[]{}'.includes(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Load ignore rules from `<repoRoot>/.forgeignore` plus built-in `.forge` exclusion.
 *
 * @param {string} repoRoot
 */
export async function loadIgnoreMatcher(repoRoot) {
  const ignorePath = path.join(repoRoot, IGNORE_FILE);
  let rules = [];

  try {
    const content = await fs.readFile(ignorePath, 'utf8');
    rules = content
      .split(/\r?\n/)
      .map(compilePattern)
      .filter(Boolean);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  return {
    rules,
    /**
     * @param {string} relativePosixPath
     * @param {boolean} [isDirectory=false]
     */
    isIgnored(relativePosixPath, isDirectory = false) {
      const normalized = relativePosixPath.replaceAll('\\', '/').replace(/^\/+/, '');
      if (normalized === FORGE_DIR || normalized.startsWith(`${FORGE_DIR}/`)) {
        return true;
      }

      for (const rule of rules) {
        if (rule.dirOnly) {
          if (isDirectory && rule.regex.test(normalized)) {
            return true;
          }
          if (!isDirectory && normalized.includes('/')) {
            const parentDir = path.posix.dirname(normalized);
            if (rule.regex.test(parentDir)) {
              return true;
            }
          }
        } else if (rule.regex.test(normalized)) {
          return true;
        }
      }

      return false;
    }
  };
}
