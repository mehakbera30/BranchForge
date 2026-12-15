import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { withLock, writeFileAtomic } from '../filesystem/atomic.js';

export function getCredentialsPath() {
  if (process.env.FORGE_CREDENTIALS_PATH) {
    return path.resolve(process.env.FORGE_CREDENTIALS_PATH);
  }
  return path.join(os.homedir(), '.branchforge', 'credentials.json');
}

async function readStore(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : { origins: {} };
  } catch (error) {
    if (error.code === 'ENOENT') return { origins: {} };
    throw error;
  }
}

export async function saveCredential(origin, credential) {
  const filePath = getCredentialsPath();
  const normalizedOrigin = new URL(origin).origin;

  await withLock(filePath, async () => {
    const data = await readStore(filePath);
    data.origins = data.origins || {};
    data.origins[normalizedOrigin] = {
      ...credential,
      origin: normalizedOrigin,
      savedAt: new Date().toISOString()
    };
    await writeFileAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`);
    if (process.platform !== 'win32') {
      await fs.chmod(filePath, 0o600);
    }
  });
}

export async function getCredential(origin) {
  const filePath = getCredentialsPath();
  const normalizedOrigin = new URL(origin).origin;
  const data = await readStore(filePath);
  return data.origins?.[normalizedOrigin] || null;
}

export async function removeCredential(origin) {
  const filePath = getCredentialsPath();
  const normalizedOrigin = new URL(origin).origin;
  let removed = null;

  await withLock(filePath, async () => {
    const data = await readStore(filePath);
    if (data.origins && data.origins[normalizedOrigin]) {
      removed = data.origins[normalizedOrigin];
      delete data.origins[normalizedOrigin];
      await writeFileAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`);
    }
  });

  return removed;
}
