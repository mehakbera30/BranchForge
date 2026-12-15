import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ObjectStore } from '@branchforge/core';

async function sha256File(filePath) {
  const bytes = await fs.readFile(filePath);
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

/**
 * Restore a BranchForge backup into an isolated directory (or `restoreTargetDir`),
 * verify every file's SHA-256 digest against `backup-manifest.json`, and run
 * `ObjectStore.verifyStore()` on every restored repository.
 */
export async function verifyAndRestoreBackup(backupDir, restoreTargetDir = null) {
  const absBackup = path.resolve(backupDir);
  const manifestPath = path.join(absBackup, 'backup-manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));

  const targetDir = restoreTargetDir
    ? path.resolve(restoreTargetDir)
    : await fs.mkdtemp(path.join(os.tmpdir(), 'bf-restore-verify-'));
  const cleanupTarget = !restoreTargetDir;

  try {
    const checksumErrors = [];
    for (const item of manifest.storageFiles || []) {
      const src = path.join(absBackup, 'storage', item.path);
      const dest = path.join(targetDir, item.path);
      const actualHash = await sha256File(src);
      if (actualHash !== item.sha256) {
        checksumErrors.push({ path: item.path, expected: item.sha256, actual: actualHash });
        continue;
      }
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.copyFile(src, dest);
    }

    for (const col of manifest.dbCollections || []) {
      const dbFile = path.join(absBackup, col.file);
      const actualHash = await sha256File(dbFile);
      if (actualHash !== col.sha256) {
        checksumErrors.push({ path: col.file, expected: col.sha256, actual: actualHash });
      }
    }

    // Verify cryptographic CAS integrity of every restored repository
    const repoReports = [];
    const reposRoot = path.join(targetDir, 'repos');
    let repoDirs = [];
    try {
      repoDirs = await fs.readdir(reposRoot, { withFileTypes: true });
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }

    for (const entry of repoDirs) {
      if (!entry.isDirectory()) continue;
      const objectsDir = path.join(reposRoot, entry.name, 'objects');
      const store = new ObjectStore(objectsDir);
      const report = await store.verifyStore();
      repoReports.push({ repoId: entry.name, ...report });
    }

    const ok =
      checksumErrors.length === 0 && repoReports.every((r) => r.ok);

    return {
      ok,
      backupDir: absBackup,
      filesVerified: (manifest.storageFiles || []).length,
      dbCollectionsVerified: (manifest.dbCollections || []).length,
      checksumErrors,
      repoReports
    };
  } finally {
    if (cleanupTarget) {
      await fs.rm(targetDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const backupArg = process.argv.find((a) => a.startsWith('--backup='))?.split('=')[1];
  const targetArg = process.argv.find((a) => a.startsWith('--target='))?.split('=')[1];
  if (!backupArg) {
    process.stderr.write('Usage: node scripts/restore-verify.mjs --backup=<backupDir> [--target=<restoreDir>]\n');
    process.exit(1);
  }
  const result = await verifyAndRestoreBackup(backupArg, targetArg || null);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (!result.ok) process.exit(1);
}
