import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initRepository, openRepository } from '@branchforge/core';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_ENTRY = path.resolve(__dirname, '../../apps/cli/bin/forge.js');

async function runForge(args, cwd) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_ENTRY, ...args], { cwd });
    return { code: 0, stdout, stderr };
  } catch (error) {
    return {
      code: typeof error.code === 'number' ? error.code : 1,
      stdout: error.stdout || '',
      stderr: error.stderr || ''
    };
  }
}

describe('CLI integration Phase 2: forge inspect & forge verify', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-cli2-'));
    await initRepository(tempDir);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('inspects blob, tree, commit, and tag objects by prefix and verifies repository', async () => {
    const { forgeDir, objectStore } = await openRepository(tempDir);
    const blob = await objectStore.writeBlob('hello Phase 2\n');
    const tree = await objectStore.writeTree([
      { mode: '100644', type: 'blob', hash: blob.hash, name: 'hello.txt' }
    ]);
    const commit = await objectStore.writeCommit({
      tree: tree.hash,
      parents: [],
      author: 'Mehak Bera <mehak@example.com>',
      timestamp: '2026-12-14T12:00:00.000Z',
      message: 'Phase 2 commit'
    });
    const tag = await objectStore.writeTag({
      object: commit.hash,
      type: 'commit',
      tag: 'v0.2.0',
      tagger: 'Mehak Bera <mehak@example.com>',
      timestamp: '2026-12-14T12:05:00.000Z',
      message: 'Annotated tag'
    });
    await fs.writeFile(path.join(forgeDir, 'refs/heads/main'), `${commit.hash}\n`, 'utf8');

    const inspectBlob = await runForge(['inspect', blob.hash.slice(0, 8)], tempDir);
    expect(inspectBlob.code).toBe(0);
    expect(inspectBlob.stdout).toContain('Type:       blob');
    expect(inspectBlob.stdout).toContain('hello Phase 2');

    const inspectTree = await runForge(['--json', 'inspect', tree.hash.slice(0, 8)], tempDir);
    expect(inspectTree.code).toBe(0);
    expect(JSON.parse(inspectTree.stdout).parsed.entries[0].name).toBe('hello.txt');

    const inspectCommit = await runForge(['inspect', commit.hash.slice(0, 8)], tempDir);
    expect(inspectCommit.code).toBe(0);
    expect(inspectCommit.stdout).toContain('Phase 2 commit');

    const inspectTag = await runForge(['inspect', tag.hash.slice(0, 8)], tempDir);
    expect(inspectTag.code).toBe(0);
    expect(inspectTag.stdout).toContain('v0.2.0');

    const verifyOk = await runForge(['verify'], tempDir);
    expect(verifyOk.code).toBe(0);
    expect(verifyOk.stdout).toContain('Repository verification: OK');
    expect(verifyOk.stdout).toContain('4/4');

    // Tamper with blob and confirm exit code 4
    await fs.writeFile(objectStore.getObjectPath(blob.hash), Buffer.from('corrupt'));
    const verifyFail = await runForge(['verify'], tempDir);
    expect(verifyFail.code).toBe(4);
    expect(verifyFail.stdout).toContain('Repository verification: FAILED');
    expect(verifyFail.stdout).toContain('Corrupt objects:');
  });
});
