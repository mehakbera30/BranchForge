import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';

async function sha256File(filePath) {
  const bytes = await fs.readFile(filePath);
  return {
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.length
  };
}

async function copyTreeWithManifest(srcRoot, destRoot, relBase = '', manifest = []) {
  let entries = [];
  try {
    entries = await fs.readdir(srcRoot, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return manifest;
    throw err;
  }

  await fs.mkdir(destRoot, { recursive: true });
  for (const entry of entries) {
    const srcPath = path.join(srcRoot, entry.name);
    const destPath = path.join(destRoot, entry.name);
    const relPath = relBase ? `${relBase}/${entry.name}` : entry.name;

    if (entry.isDirectory()) {
      await copyTreeWithManifest(srcPath, destPath, relPath, manifest);
    } else if (entry.isFile() && !entry.name.startsWith('.tmp-')) {
      await fs.copyFile(srcPath, destPath);
      const { sha256, bytes } = await sha256File(destPath);
      manifest.push({ path: relPath, sha256, bytes });
    }
  }
  return manifest;
}

/**
 * Create a checksum-verified backup snapshot of BranchForge repository object storage
 * (and optional MongoDB metadata collections when `mongoUri` is provided).
 */
export async function createBackup({
  storageRoot = process.env.FORGE_STORAGE_ROOT || path.resolve('.branchforge-storage'),
  outputDir,
  mongoUri = null
} = {}) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupRoot = path.resolve(outputDir || path.join('backups', `backup-${timestamp}`));
  const storageBackupDir = path.join(backupRoot, 'storage');

  await fs.mkdir(backupRoot, { recursive: true });
  const storageManifest = await copyTreeWithManifest(path.resolve(storageRoot), storageBackupDir);

  const dbCollections = [];
  if (mongoUri) {
    await mongoose.connect(mongoUri);
    try {
      const dbDir = path.join(backupRoot, 'db');
      await fs.mkdir(dbDir, { recursive: true });
      const cols = await mongoose.connection.db.listCollections().toArray();
      for (const col of cols) {
        const docs = await mongoose.connection.db.collection(col.name).find({}).toArray();
        const outFile = path.join(dbDir, `${col.name}.json`);
        await fs.writeFile(outFile, `${JSON.stringify(docs, null, 2)}\n`, 'utf8');
        const { sha256, bytes } = await sha256File(outFile);
        dbCollections.push({
          collection: col.name,
          count: docs.length,
          file: `db/${col.name}.json`,
          sha256,
          bytes
        });
      }
    } finally {
      await mongoose.disconnect();
    }
  }

  const manifest = {
    version: 1,
    createdAt: new Date().toISOString(),
    sourceStorageRoot: path.resolve(storageRoot),
    storageFileCount: storageManifest.length,
    storageTotalBytes: storageManifest.reduce((s, f) => s + f.bytes, 0),
    storageFiles: storageManifest,
    dbCollections
  };

  await fs.writeFile(
    path.join(backupRoot, 'backup-manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8'
  );

  return { backupRoot, manifest };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const storageArg = process.argv.find((a) => a.startsWith('--storage='))?.split('=')[1];
  const outArg = process.argv.find((a) => a.startsWith('--out='))?.split('=')[1];
  const mongoArg = process.argv.find((a) => a.startsWith('--mongo='))?.split('=')[1];
  const res = await createBackup({
    storageRoot: storageArg || process.env.FORGE_STORAGE_ROOT,
    outputDir: outArg,
    mongoUri: mongoArg || null
  });
  process.stdout.write(`${JSON.stringify({ ok: true, backupRoot: res.backupRoot, files: res.manifest.storageFileCount }, null, 2)}\n`);
}
