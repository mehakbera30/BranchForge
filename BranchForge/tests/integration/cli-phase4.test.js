import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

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

describe('CLI integration Phase 4: branch & checkout workflows', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-cli4-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('supports branch creation, checkout -b, comparison, renaming, detached HEAD, and verify', async () => {
    expect((await runForge(['init'], tempDir)).code).toBe(0);
    await fs.writeFile(path.join(tempDir, 'index.js'), 'const v = 1;\n', 'utf8');
    expect((await runForge(['add', '.'], tempDir)).code).toBe(0);
    expect((await runForge(['commit', '-m', 'Initial'], tempDir)).code).toBe(0);

    const coNew = await runForge(['checkout', '-b', 'feature-navbar'], tempDir);
    expect(coNew.code).toBe(0);
    expect(coNew.stdout).toContain("Switched to a new branch 'feature-navbar'");

    await fs.writeFile(path.join(tempDir, 'navbar.js'), 'export const nav = true;\n', 'utf8');
    expect((await runForge(['add', '.'], tempDir)).code).toBe(0);
    const featCommit = await runForge(['--json', 'commit', '-m', 'Add navbar'], tempDir);
    const featHash = JSON.parse(featCommit.stdout).hash;

    const cmp = await runForge(['branch', '--compare', 'main', 'feature-navbar'], tempDir);
    expect(cmp.code).toBe(0);
    expect(cmp.stdout).toContain('Ahead: 1 | Behind: 0 | Fast-forward: yes');
    expect(cmp.stdout).toContain('A navbar.js');

    expect((await runForge(['checkout', 'main'], tempDir)).code).toBe(0);
    await expect(fs.access(path.join(tempDir, 'navbar.js'))).rejects.toThrow();

    // Unmerged delete is refused, rename works, detached HEAD works
    const delFail = await runForge(['branch', '-d', 'feature-navbar'], tempDir);
    expect(delFail.code).toBe(1);
    expect(delFail.stderr).toContain('BRANCH_NOT_MERGED');

    expect((await runForge(['branch', '-m', 'feature-navbar', 'feat-ui'], tempDir)).code).toBe(0);
    const detach = await runForge(['checkout', featHash.slice(0, 8)], tempDir);
    expect(detach.code).toBe(0);
    expect(detach.stdout).toContain('HEAD is now detached');
    expect(await fs.readFile(path.join(tempDir, 'navbar.js'), 'utf8')).toBe('export const nav = true;\n');

    expect((await runForge(['verify'], tempDir)).code).toBe(0);
  });
});
