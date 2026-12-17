import fs from 'node:fs/promises';
import path from 'node:path';
import { CONFIG_FILE, BranchForgeError } from '@branchforge/shared';
import { parseRemoteUrl } from '@branchforge/sync-protocol';
import { withLock, writeFileAtomic } from '../filesystem/atomic.js';
import { openRepository } from '../repository/locator.js';

async function readConfig(forgeDir) {
  const configPath = path.join(forgeDir, CONFIG_FILE);
  try {
    return JSON.parse(await fs.readFile(configPath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return { repositoryFormatVersion: 1 };
    throw error;
  }
}

async function writeConfig(forgeDir, config) {
  const configPath = path.join(forgeDir, CONFIG_FILE);
  await withLock(configPath, async () => {
    await writeFileAtomic(configPath, `${JSON.stringify(config, null, 2)}\n`);
  });
}

/**
 * Add a named remote (e.g. `origin`) to `.forge/config`.
 */
export async function addRemote(startDir = process.cwd(), name, url) {
  if (!name || !/^[A-Za-z0-9._-]+$/.test(name)) {
    throw new BranchForgeError(`Invalid remote name: "${name}"`, { code: 'INVALID_REMOTE_NAME' });
  }
  const parsed = parseRemoteUrl(url);
  const { repoRoot, forgeDir } = await openRepository(startDir);
  const config = await readConfig(forgeDir);
  config.remotes = config.remotes || {};

  if (config.remotes[name]) {
    throw new BranchForgeError(`Remote "${name}" already exists.`, {
      code: 'REMOTE_EXISTS',
      hint: `Use another name or remove "${name}" first.`
    });
  }

  config.remotes[name] = {
    url: parsed.url,
    origin: parsed.origin,
    owner: parsed.owner,
    repo: parsed.repo
  };
  await writeConfig(forgeDir, config);

  return { repoRoot, name, ...config.remotes[name] };
}

/**
 * List configured remotes in `.forge/config`.
 */
export async function listRemotes(startDir = process.cwd()) {
  const { repoRoot, forgeDir } = await openRepository(startDir);
  const config = await readConfig(forgeDir);
  const remotes = Object.entries(config.remotes || {})
    .map(([name, info]) => ({ name, ...info }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { repoRoot, remotes };
}

/**
 * Retrieve a single configured remote by name.
 */
export async function getRemote(startDir = process.cwd(), name = 'origin') {
  const { repoRoot, forgeDir } = await openRepository(startDir);
  const config = await readConfig(forgeDir);
  const info = config.remotes?.[name];
  if (!info) {
    throw new BranchForgeError(`Remote "${name}" is not configured.`, {
      code: 'REMOTE_NOT_FOUND',
      hint: `Add it with: forge remote add ${name} <url>`
    });
  }
  return { repoRoot, forgeDir, name, ...parseRemoteUrl(info.url) };
}

/**
 * Remove a configured remote from `.forge/config`.
 */
export async function removeRemote(startDir = process.cwd(), name) {
  const { repoRoot, forgeDir } = await openRepository(startDir);
  const config = await readConfig(forgeDir);
  if (!config.remotes || !config.remotes[name]) {
    throw new BranchForgeError(`Remote "${name}" not found.`, { code: 'REMOTE_NOT_FOUND' });
  }
  delete config.remotes[name];
  await writeConfig(forgeDir, config);
  return { repoRoot, removed: name };
}
