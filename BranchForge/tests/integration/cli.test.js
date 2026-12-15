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

describe('CLI integration: forge init & forge status', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-cli-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('runs forge init and forge status cleanly across subdirectories', async () => {
    const initRes = await runForge(['--json', 'init'], tempDir);
    expect(initRes.code).toBe(0);
    const initJson = JSON.parse(initRes.stdout);
    expect(initJson.ok).toBe(true);
    expect(initJson.branch).toBe('main');

    const cleanStatus = await runForge(['status'], tempDir);
    expect(cleanStatus.code).toBe(0);
    expect(cleanStatus.stdout).toContain('On branch main');
    expect(cleanStatus.stdout).toContain('nothing to commit, working tree clean');

    const nestedDir = path.join(tempDir, 'src');
    await fs.mkdir(nestedDir, { recursive: true });
    await fs.writeFile(path.join(nestedDir, 'app.js'), 'console.log("hi");\n', 'utf8');

    const dirtyStatus = await runForge(['--json', 'status'], nestedDir);
    expect(dirtyStatus.code).toBe(0);
    const statusJson = JSON.parse(dirtyStatus.stdout);
    expect(statusJson.untracked).toEqual(['src/app.js']);
    expect(statusJson.clean).toBe(false);
  });

  it('returns exit code 3 with actionable hint when run outside a repository', async () => {
    const res = await runForge(['status'], tempDir);
    expect(res.code).toBe(3);
    expect(res.stderr).toContain('NOT_A_REPOSITORY');
    expect(res.stderr).toContain('forge init');
  });
});
