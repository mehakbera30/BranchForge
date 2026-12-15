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

describe('CLI integration Phase 3: add, commit, log, restore, verify', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-cli3-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('executes full local staging -> commit -> restore -> log -> verify workflow', async () => {
    expect((await runForge(['init'], tempDir)).code).toBe(0);

    await fs.writeFile(path.join(tempDir, 'README.md'), '# Demo\n', 'utf8');
    await fs.mkdir(path.join(tempDir, 'src'), { recursive: true });
    await fs.writeFile(path.join(tempDir, 'src', 'app.js'), 'console.log(1);\n', 'utf8');

    const addRes = await runForge(['add', '.'], tempDir);
    expect(addRes.code).toBe(0);
    expect(addRes.stdout).toContain('2 files staged');

    const commitRes = await runForge(['commit', '-m', 'Initial commit'], tempDir);
    expect(commitRes.code).toBe(0);
    expect(commitRes.stdout).toContain('[main ');
    expect(commitRes.stdout).toContain('Initial commit');

    // Empty commit is rejected
    const emptyCommit = await runForge(['commit', '-m', 'Noop'], tempDir);
    expect(emptyCommit.code).toBe(1);
    expect(emptyCommit.stderr).toContain('EMPTY_COMMIT');

    // Modify working file, restore it, verify clean
    await fs.writeFile(path.join(tempDir, 'src', 'app.js'), 'console.log(999);\n', 'utf8');
    const restoreRes = await runForge(['restore', 'src/app.js'], tempDir);
    expect(restoreRes.code).toBe(0);
    expect(await fs.readFile(path.join(tempDir, 'src', 'app.js'), 'utf8')).toBe('console.log(1);\n');

    // Second commit + log --graph + verify
    await fs.writeFile(path.join(tempDir, 'src', 'app.js'), 'console.log(2);\n', 'utf8');
    expect((await runForge(['add', 'src/app.js'], tempDir)).code).toBe(0);
    expect((await runForge(['commit', '-m', 'Bump app output'], tempDir)).code).toBe(0);

    const logRes = await runForge(['log', '--graph'], tempDir);
    expect(logRes.code).toBe(0);
    expect(logRes.stdout).toContain('Bump app output');
    expect(logRes.stdout).toContain('Initial commit');
    expect(logRes.stdout).toContain('HEAD -> main');

    const verifyRes = await runForge(['verify'], tempDir);
    expect(verifyRes.code).toBe(0);
    expect(verifyRes.stdout).toContain('Repository verification: OK');
  });
});
