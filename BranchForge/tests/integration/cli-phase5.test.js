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

describe('CLI integration Phase 5: diff, show, and merge', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-cli5-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('runs diff, diff --staged, show, merge conflict resolution, and verify', async () => {
    expect((await runForge(['init'], tempDir)).code).toBe(0);
    await fs.writeFile(path.join(tempDir, 'app.js'), 'const port = 3000;\n', 'utf8');
    expect((await runForge(['add', '.'], tempDir)).code).toBe(0);

    const stagedDiff = await runForge(['diff', '--staged'], tempDir);
    expect(stagedDiff.code).toBe(0);
    expect(stagedDiff.stdout).toContain('+const port = 3000;');

    expect((await runForge(['commit', '-m', 'Base commit'], tempDir)).code).toBe(0);

    // Working diff + split diff + lcs diff
    await fs.writeFile(path.join(tempDir, 'app.js'), 'const port = 4000;\n', 'utf8');
    const workDiff = await runForge(['diff', '--algorithm', 'lcs'], tempDir);
    expect(workDiff.code).toBe(0);
    expect(workDiff.stdout).toContain('-const port = 3000;');
    expect(workDiff.stdout).toContain('+const port = 4000;');

    const splitDiff = await runForge(['diff', '--split'], tempDir);
    expect(splitDiff.code).toBe(0);
    expect(splitDiff.stdout).toContain('|');

    // Stage and commit on main, then create conflicting branch
    expect((await runForge(['add', '.'], tempDir)).code).toBe(0);
    expect((await runForge(['commit', '-m', 'Set port 4000'], tempDir)).code).toBe(0);

    const showRes = await runForge(['show', 'HEAD'], tempDir);
    expect(showRes.code).toBe(0);
    expect(showRes.stdout).toContain('Set port 4000');
    expect(showRes.stdout).toContain('+const port = 4000;');

    expect((await runForge(['checkout', '-b', 'feat-port', 'HEAD'], tempDir)).code).toBe(0);
    await fs.writeFile(path.join(tempDir, 'app.js'), 'const port = 5000;\n', 'utf8');
    expect((await runForge(['add', '.'], tempDir)).code).toBe(0);
    expect((await runForge(['commit', '-m', 'Set port 5000'], tempDir)).code).toBe(0);

    expect((await runForge(['checkout', 'main'], tempDir)).code).toBe(0);
    await fs.writeFile(path.join(tempDir, 'app.js'), 'const port = 8080;\n', 'utf8');
    expect((await runForge(['add', '.'], tempDir)).code).toBe(0);
    expect((await runForge(['commit', '-m', 'Set port 8080'], tempDir)).code).toBe(0);

    // Conflicting merge -> exit code 1 -> resolve -> add -> merge --continue -> verify
    const conflictMerge = await runForge(['merge', 'feat-port'], tempDir);
    expect(conflictMerge.code).toBe(1);
    expect(conflictMerge.stdout).toContain('CONFLICT (content): app.js');

    await fs.writeFile(path.join(tempDir, 'app.js'), 'const port = 8080;\n', 'utf8');
    expect((await runForge(['add', 'app.js'], tempDir)).code).toBe(0);

    const cont = await runForge(['merge', '--continue'], tempDir);
    expect(cont.code).toBe(0);
    expect(cont.stdout).toContain('Merge completed:');

    const verify = await runForge(['verify'], tempDir);
    expect(verify.code).toBe(0);
    expect(verify.stdout).toContain('Repository verification: OK');
  });
});
