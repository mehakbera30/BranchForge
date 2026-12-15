import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { createApp } from '../../apps/api/src/app.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const CLI_ENTRY = path.resolve(ROOT_DIR, 'apps/cli/bin/forge.js');
const WEB_DIST = path.resolve(ROOT_DIR, 'apps/web/dist');

async function runForge(args, cwd, env = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_ENTRY, ...args], {
      cwd,
      env: { ...process.env, ...env }
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    return {
      code: typeof error.code === 'number' ? error.code : 1,
      stdout: error.stdout || '',
      stderr: error.stderr || ''
    };
  }
}

const inbox = new Map();

async function registerViaUi(page, baseUrl, username, email, password = 'Password123!') {
  await page.goto(`${baseUrl}/auth`);
  await page.getByRole('button', { name: 'Create Account' }).first().click();
  await page.locator('#auth-user').fill(username);
  await page.locator('#auth-email').fill(email);
  await page.locator('#auth-pass').fill(password);
  await page.locator('main form button[type="submit"]').click();
  await expect(page.getByText('Verify your email')).toBeVisible();
  await page.getByLabel('Verification code').fill(inbox.get(email));
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await page.waitForURL('**/dashboard');
  await expect(page.getByText(`@${username}`)).toBeVisible();
}

async function loginViaUi(page, baseUrl, identifier, password = 'Password123!') {
  await page.goto(`${baseUrl}/auth`);
  await page.getByRole('button', { name: 'Sign In' }).first().click();
  await page.locator('#auth-user').fill(identifier);
  await page.locator('#auth-pass').fill(password);
  await page.locator('main form button[type="submit"]').click();
  await page.waitForURL('**/dashboard');
}

async function logoutViaUi(page) {
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
}

test.describe('Phase 20: BranchForge End-to-End Browser & CLI Workflows', () => {
  let tempDir;
  let server;
  let baseUrl;

  test.beforeAll(async () => {
    await fs.access(path.join(WEB_DIST, 'index.html'));
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-e2e-'));
    const { app } = createApp({
      staticDir: WEB_DIST,
      config: {
        emailVerification: true,
        mailer: { send: async (email, code) => inbox.set(email, code) },
        jwtAccessSecret: 'e2e-access-secret',
        jwtRefreshSecret: 'e2e-refresh-secret',
        storageRoot: path.join(tempDir, 'server-storage'),
        corsOrigin: '*'
      },
      rateLimits: { authMax: 500, apiMax: 5000 }
    });

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  test.afterAll(async () => {
    if (server?.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  test('auth, session refresh, demo isolation, API failure retry, and ForgeLens', async ({ page }) => {
    // 1. Visitor dashboard: never silently enters demo mode
    await page.goto(`${baseUrl}/dashboard`);
    await expect(page.getByText('Explore BranchForge Repositories')).toBeVisible();
    await expect(page.getByText('DEMO DATA')).toHaveCount(0);

    // 2. Explicit demo mode isolation + Exit Demo
    await page.getByRole('button', { name: 'Explore Sample Demo Workspace' }).click();
    await expect(page.getByText('Demonstration Mode')).toBeVisible();
    await expect(page.getByRole('link', { name: 'mehakbera30/FlowStudio' })).toBeVisible();
    await page.getByRole('button', { name: 'New Repo' }).click();
    await expect(page.getByText('Demo mode cannot mutate live storage.')).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Exit Demo', exact: true }).first().click();
    await expect(page.getByText('Demonstration Mode')).toHaveCount(0);

    // 3. API failure handling with Retry (no demo fallback)
    await page.route('**/api/repos', (route) => route.abort('failed'));
    await page.goto(`${baseUrl}/dashboard`);
    await expect(page.getByText('Failed to load repositories')).toBeVisible();
    await expect(page.getByText('DEMO DATA')).toHaveCount(0);
    await page.unroute('**/api/repos');
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByText('Explore BranchForge Repositories')).toBeVisible();

    // 4. Registration -> Empty Account -> Logout -> Login -> Session Refresh
    await registerViaUi(page, baseUrl, 'e2euser1', 'e2euser1@example.com');
    await expect(page.getByText('No repositories yet', { exact: true })).toBeVisible();

    await logoutViaUi(page);
    await loginViaUi(page, baseUrl, 'e2euser1');
    await expect(page.getByText('@e2euser1')).toBeVisible();

    // Force an expired/invalid accessToken while preserving refreshToken to verify refresh rotation
    await page.evaluate(() => {
      const raw = JSON.parse(localStorage.getItem('branchforge-workspace') || '{}');
      if (raw.state?.auth) {
        raw.state.auth.accessToken = 'invalid.expired.token';
        localStorage.setItem('branchforge-workspace', JSON.stringify(raw));
      }
    });
    const refreshReq = page.waitForResponse(
      (res) => res.url().includes('/api/auth/refresh') && res.status() === 200
    );
    await page.reload();
    await refreshReq;
    await expect(page.getByText('@e2euser1')).toBeVisible();

    // 5. ForgeLens visualization (explicit CLI JSON trace import + playback)
    await page.goto(`${baseUrl}/forgelens`);
    await expect(page.getByText('No ForgeLens traces loaded')).toBeVisible();
    await page.getByRole('button', { name: 'Load CLI Trace' }).click();
    const sampleTrace = JSON.stringify({
      ok: true,
      traces: [
        {
          operationId: 'e2e-op-1',
          command: 'forge commit -m "E2E Trace"',
          durationMs: 9,
          beforeState: { branch: 'main', headHash: null },
          afterState: { branch: 'main', headHash: 'a'.repeat(64) },
          summary: { filesProcessed: 11, objectsReused: 12, newObjects: 3, bytesSaved: 2048 },
          stages: [
            {
              stage: 'Read index',
              status: 'completed',
              durationMs: 2,
              detail: 'Loaded 3 entries.',
              explanation: 'Reads flat index.',
              nodes: [{ id: 'a'.repeat(64), shortHash: 'aaaaaaa', type: 'blob', label: 'app.js', reused: false }]
            },
            {
              stage: 'Create commit',
              status: 'completed',
              durationMs: 7,
              detail: 'Created root commit.',
              explanation: 'Hashes commit object.',
              nodes: []
            }
          ]
        }
      ]
    });
    await page.locator('textarea').fill(sampleTrace);
    await page.getByRole('button', { name: 'Import Trace' }).click();
    await expect(page.getByText('Stage 1: Read index')).toBeVisible();
    await expect(page.getByText('12 (80%)')).toBeVisible();
    await page.getByRole('button', { name: 'Next step' }).click();
    await expect(page.getByText('Stage 2: Create commit')).toBeVisible();
  });

  test('two-developer clean collaboration workflow, private isolation, permissions, and repo deletion', async ({
    browser
  }) => {
    const devADir = path.join(tempDir, 'devA-ws');
    const devBParent = path.join(tempDir, 'devB-parent');
    const devACreds = path.join(tempDir, 'devA-creds.json');
    const devBCreds = path.join(tempDir, 'devB-creds.json');
    await fs.mkdir(devADir, { recursive: true });
    await fs.mkdir(devBParent, { recursive: true });

    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    try {
      // Developer A & B register
      await registerViaUi(pageA, baseUrl, 'devalice', 'devalice@example.com');
      await registerViaUi(pageB, baseUrl, 'devbob', 'devbob@example.com');

      // Developer A creates TeamApp repository
      await pageA.getByRole('button', { name: 'Create Repository' }).first().click();
      await pageA.locator('#repo-name-input').fill('TeamApp');
      await pageA.locator('#repo-desc-input').fill('Two-developer E2E workspace');
      await pageA.locator('dialog[open] form button[type="submit"]').click();
      await pageA.waitForURL('**/repo/devalice/TeamApp');
      await expect(pageA.getByText('This repository snapshot is empty.')).toBeVisible();

      // Developer A initializes local repo, commits, authenticates via CLI, and pushes
      const remoteUrl = `${baseUrl}/devalice/TeamApp`;
      const envA = { FORGE_CREDENTIALS_PATH: devACreds };
      expect((await runForge(['init'], devADir, envA)).code).toBe(0);
      await fs.writeFile(path.join(devADir, 'README.md'), '# TeamApp\nInitial docs\n', 'utf8');
      await fs.mkdir(path.join(devADir, 'src'), { recursive: true });
      await fs.writeFile(path.join(devADir, 'src/app.js'), 'export const version = 1;\n', 'utf8');
      expect((await runForge(['add', '.'], devADir, envA)).code).toBe(0);
      expect(
        (await runForge(['commit', '-m', 'Initial TeamApp commit'], devADir, envA)).code
      ).toBe(0);
      expect(
        (
          await runForge(
            ['login', '--url', baseUrl, '-u', 'devalice', '-p', 'Password123!'],
            devADir,
            envA
          )
        ).code
      ).toBe(0);
      expect((await runForge(['remote', 'add', 'origin', remoteUrl], devADir, envA)).code).toBe(0);
      expect((await runForge(['push', 'origin', 'main'], devADir, envA)).code).toBe(0);

      // Developer A browses source code, commits, graph, real analytics & Time Machine
      await pageA.reload();
      await expect(pageA.getByRole('button', { name: 'src/' })).toBeVisible();
      await pageA.getByRole('button', { name: 'src/' }).click();
      await pageA.getByRole('button', { name: 'app.js' }).click();
      await expect(pageA.getByText('export const version = 1;')).toBeVisible();

      await pageA.getByRole('button', { name: 'Commits' }).click();
      await expect(pageA.getByText('Initial TeamApp commit')).toBeVisible();

      await pageA.getByRole('button', { name: 'Insights' }).click();
      await expect(pageA.getByText('Storage Intelligence')).toBeVisible();
      await expect(pageA.getByText('Repository Time Machine')).toBeVisible();

      // Developer A adds Developer B as contributor via Settings
      await pageA.getByRole('button', { name: 'Settings' }).click();
      await pageA.getByLabel('Collaborator username').fill('devbob');
      await pageA.getByLabel('Collaborator role').selectOption('contributor');
      await pageA.getByRole('button', { name: 'Add / Update' }).click();
      await expect(pageA.getByText('@devbob')).toBeVisible();

      // Developer B authenticates via CLI, clones repo, branches, modifies, commits, pushes
      const envB = { FORGE_CREDENTIALS_PATH: devBCreds };
      expect(
        (
          await runForge(
            ['login', '--url', baseUrl, '-u', 'devbob', '-p', 'Password123!'],
            devBParent,
            envB
          )
        ).code
      ).toBe(0);
      expect((await runForge(['clone', remoteUrl, 'TeamApp'], devBParent, envB)).code).toBe(0);
      const devBRepo = path.join(devBParent, 'TeamApp');
      expect((await runForge(['checkout', '-b', 'feature-ui'], devBRepo, envB)).code).toBe(0);
      await fs.writeFile(
        path.join(devBRepo, 'src/app.js'),
        'export const version = 2;\nexport const uiReady = true;\n',
        'utf8'
      );
      await fs.writeFile(path.join(devBRepo, 'src/ui.js'), 'export const panel = "ForgeLens";\n', 'utf8');
      expect((await runForge(['add', '.'], devBRepo, envB)).code).toBe(0);
      expect((await runForge(['commit', '-m', 'Add UI module'], devBRepo, envB)).code).toBe(0);
      expect((await runForge(['push', 'origin', 'feature-ui'], devBRepo, envB)).code).toBe(0);

      // Exercise a real non-main default and explicitly choose the merge destination.
      const token = await pageA.evaluate(() => JSON.parse(localStorage.getItem('branchforge-workspace')).state.auth.accessToken);
      const setDefault = async defaultBranch => {
        const result = await pageA.request.patch(`${baseUrl}/api/repos/devalice/TeamApp`, {
          headers: { Authorization: `Bearer ${token}` }, data: { defaultBranch }
        });
        expect(result.ok()).toBeTruthy();
      };
      await setDefault('feature-ui');
      // Developer B opens Pull Request in browser (verifying contributor cannot merge)
      await pageB.goto(`${baseUrl}/repo/devalice/TeamApp`);
      await pageB.getByRole('button', { name: 'Pull Requests' }).click();
      await pageB.getByRole('button', { name: 'New Pull Request' }).click();
      await pageB.getByLabel('Pull request title').fill('Add UI module');
      await pageB.getByLabel('Source branch').selectOption('feature-ui');
      await expect(pageB.getByLabel('Target branch')).toHaveValue('feature-ui');
      await expect(pageB.getByRole('button', { name: 'Open Pull Request' })).toBeDisabled();
      await pageB.getByLabel('Target branch').selectOption('main');
      await expect(pageB.getByText('Merge feature-ui into main')).toBeVisible();
      await setDefault('main');
      await pageB.getByLabel('Assignees').fill('devalice');
      await pageB.getByLabel('Reviewers').fill('devalice');
      await pageB.getByRole('button', { name: 'Open Pull Request' }).click();
      await expect(pageB.getByText('#1 Add UI module')).toBeVisible();
      await expect(pageB.getByRole('button', { name: 'Merge Pull Request' })).toBeDisabled();

      // Developer A uses Global Pull Requests dashboard (/pull-requests), reviews, comments, and merges
      await pageA.goto(`${baseUrl}/pull-requests`);
      await pageA.getByRole('button', { name: 'Assigned to me' }).click();
      await expect(pageA.getByText('Add UI module')).toBeVisible();
      await pageA.getByRole('button', { name: /Add UI module/ }).click();
      await pageA.getByPlaceholder('Review comment...').fill('Looks solid, approved!');
      await pageA.getByRole('button', { name: 'Submit' }).click();
      await expect(pageA.getByText('Looks solid, approved!')).toBeVisible();
      await pageA.getByPlaceholder('Write a comment...').fill('Merging into main now.');
      await pageA.getByRole('button', { name: 'Comment', exact: true }).click();
      await expect(pageA.getByText('Merging into main now.')).toBeVisible();
      await pageA.getByRole('button', { name: 'Merge Pull Request' }).click();
      await expect(pageA.getByText('Merged PR #1')).toBeVisible();

      // Developer A sees real contribution activity on dashboard
      await pageA.goto(`${baseUrl}/dashboard`);
      await expect(pageA.getByText(/contribution\(s\) in/)).toBeVisible();

      // Both developers pull main and verify identical snapshots, commit history, and repo integrity
      expect((await runForge(['pull', 'origin', 'main'], devADir, envA)).code).toBe(0);
      expect((await runForge(['checkout', 'main'], devBRepo, envB)).code).toBe(0);
      expect((await runForge(['pull', 'origin', 'main'], devBRepo, envB)).code).toBe(0);

      expect(await fs.readFile(path.join(devADir, 'src/ui.js'), 'utf8')).toBe(
        await fs.readFile(path.join(devBRepo, 'src/ui.js'), 'utf8')
      );
      expect(await fs.readFile(path.join(devADir, 'src/app.js'), 'utf8')).toBe(
        await fs.readFile(path.join(devBRepo, 'src/app.js'), 'utf8')
      );
      expect((await runForge(['verify'], devADir, envA)).code).toBe(0);
      expect((await runForge(['verify'], devBRepo, envB)).code).toBe(0);

      const statusA = JSON.parse((await runForge(['status', '--json'], devADir, envA)).stdout);
      const statusB = JSON.parse((await runForge(['status', '--json'], devBRepo, envB)).stdout);
      expect(statusA.headHash).toBe(statusB.headHash);

      // Private repository isolation + Repository Deletion
      await pageA.goto(`${baseUrl}/dashboard`);
      await pageA.getByRole('button', { name: 'Create Repository' }).first().click();
      await pageA.locator('#repo-name-input').fill('PrivateVault');
      await pageA.getByLabel('private').check();
      await pageA.locator('dialog[open] form button[type="submit"]').click();
      await pageA.waitForURL('**/repo/devalice/PrivateVault');

      // Developer B cannot access PrivateVault
      await pageB.goto(`${baseUrl}/repo/devalice/PrivateVault`);
      await expect(pageB.getByText('Repository unavailable')).toBeVisible();

      // Publish, verify access from the other account, and restrict it again.
      await pageA.getByRole('button', { name: 'Settings' }).click();
      pageA.once('dialog', dialog => dialog.accept());
      await pageA.getByRole('button', { name: 'Make public' }).click();
      await expect(pageA.getByText('Repository is now public.')).toBeVisible();
      await pageB.reload();
      await expect(pageB.getByText('This repository snapshot is empty.')).toBeVisible();
      pageA.once('dialog', dialog => dialog.accept());
      await pageA.getByRole('button', { name: 'Make private' }).click();
      await expect(pageA.getByText('Repository is now private.')).toBeVisible();
      await pageB.reload();
      await expect(pageB.getByText('Repository unavailable')).toBeVisible();
      await pageA.getByRole('button', { name: 'Delete Repository' }).click();
      await pageA.getByRole('button', { name: 'Confirm Permanent Delete' }).click();
      await pageA.waitForURL('**/dashboard');
      await expect(pageA.getByText('devalice/PrivateVault')).toHaveCount(0);
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test('two-developer merge conflict resolution workflow via CLI and browser ConflictResolver', async ({
    browser
  }) => {
    const dev1Dir = path.join(tempDir, 'c-dev1');
    const dev2Parent = path.join(tempDir, 'c-dev2-parent');
    const creds1 = path.join(tempDir, 'c-creds1.json');
    const creds2 = path.join(tempDir, 'c-creds2.json');
    await fs.mkdir(dev1Dir, { recursive: true });
    await fs.mkdir(dev2Parent, { recursive: true });

    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();

    try {
      await registerViaUi(page1, baseUrl, 'conalice', 'conalice@example.com');
      await registerViaUi(page2, baseUrl, 'conbob', 'conbob@example.com');

      await page1.getByRole('button', { name: 'Create Repository' }).first().click();
      await page1.locator('#repo-name-input').fill('ConflictLab');
      await page1.locator('dialog[open] form button[type="submit"]').click();
      await page1.waitForURL('**/repo/conalice/ConflictLab');

      const remoteUrl = `${baseUrl}/conalice/ConflictLab`;
      const env1 = { FORGE_CREDENTIALS_PATH: creds1 };
      const env2 = { FORGE_CREDENTIALS_PATH: creds2 };

      expect((await runForge(['init'], dev1Dir, env1)).code).toBe(0);
      await fs.writeFile(path.join(dev1Dir, 'config.js'), 'export const port = 3000;\n', 'utf8');
      expect((await runForge(['add', '.'], dev1Dir, env1)).code).toBe(0);
      expect((await runForge(['commit', '-m', 'Base config'], dev1Dir, env1)).code).toBe(0);
      expect(
        (await runForge(['login', '--url', baseUrl, '-u', 'conalice', '-p', 'Password123!'], dev1Dir, env1)).code
      ).toBe(0);
      expect((await runForge(['remote', 'add', 'origin', remoteUrl], dev1Dir, env1)).code).toBe(0);
      expect((await runForge(['push', 'origin', 'main'], dev1Dir, env1)).code).toBe(0);

      // Add conbob as contributor
      await page1.getByRole('button', { name: 'Settings' }).click();
      await page1.getByLabel('Collaborator username').fill('conbob');
      await page1.getByLabel('Collaborator role').selectOption('contributor');
      await page1.getByRole('button', { name: 'Add / Update' }).click();
      await expect(page1.getByText('@conbob')).toBeVisible();

      // Dev2 clones and modifies config.js on conflict-feat
      expect(
        (await runForge(['login', '--url', baseUrl, '-u', 'conbob', '-p', 'Password123!'], dev2Parent, env2)).code
      ).toBe(0);
      expect((await runForge(['clone', remoteUrl, 'ConflictLab'], dev2Parent, env2)).code).toBe(0);
      const dev2Dir = path.join(dev2Parent, 'ConflictLab');
      expect((await runForge(['checkout', '-b', 'conflict-feat'], dev2Dir, env2)).code).toBe(0);
      await fs.writeFile(path.join(dev2Dir, 'config.js'), 'export const port = 8080;\n', 'utf8');
      expect((await runForge(['add', '.'], dev2Dir, env2)).code).toBe(0);
      expect((await runForge(['commit', '-m', 'Use port 8080'], dev2Dir, env2)).code).toBe(0);
      expect((await runForge(['push', 'origin', 'conflict-feat'], dev2Dir, env2)).code).toBe(0);

      // Dev1 advances main on same line
      await fs.writeFile(path.join(dev1Dir, 'config.js'), 'export const port = 4000;\n', 'utf8');
      expect((await runForge(['add', '.'], dev1Dir, env1)).code).toBe(0);
      expect((await runForge(['commit', '-m', 'Use port 4000'], dev1Dir, env1)).code).toBe(0);
      expect((await runForge(['push', 'origin', 'main'], dev1Dir, env1)).code).toBe(0);

      // Dev2 opens PR
      await page2.goto(`${baseUrl}/repo/conalice/ConflictLab`);
      await page2.getByRole('button', { name: 'Pull Requests' }).click();
      await page2.getByRole('button', { name: 'New Pull Request' }).click();
      await page2.getByLabel('Pull request title').fill('Switch port to 8080');
      await page2.getByLabel('Source branch').selectOption('conflict-feat');
      await expect(page2.getByLabel('Target branch')).toHaveValue('main');
      await page2.getByRole('button', { name: 'Open Pull Request' }).click();
      await expect(page2.getByText('#1 Switch port to 8080')).toBeVisible();

      // Dev1 resolves conflict in browser ConflictResolver
      await page1.goto(`${baseUrl}/repo/conalice/ConflictLab`);
      await page1.getByRole('button', { name: 'Pull Requests' }).click();
      await expect(page1.getByText('1 conflicting file(s)')).toBeVisible();
      await page1.getByRole('button', { name: 'Accept Incoming' }).click();
      await expect(page1.getByText('All conflicts resolved')).toBeVisible();
      await page1.getByRole('button', { name: 'Complete Merge' }).click();
      await expect(page1.getByText('Merged PR #1')).toBeVisible();

      // Both developers pull main and verify identical resolved snapshot
      expect((await runForge(['pull', 'origin', 'main'], dev1Dir, env1)).code).toBe(0);
      expect((await runForge(['checkout', 'main'], dev2Dir, env2)).code).toBe(0);
      expect((await runForge(['pull', 'origin', 'main'], dev2Dir, env2)).code).toBe(0);

      expect(await fs.readFile(path.join(dev1Dir, 'config.js'), 'utf8')).toBe('export const port = 8080;\n');
      expect(await fs.readFile(path.join(dev2Dir, 'config.js'), 'utf8')).toBe('export const port = 8080;\n');
      expect((await runForge(['verify'], dev1Dir, env1)).code).toBe(0);
      expect((await runForge(['verify'], dev2Dir, env2)).code).toBe(0);
    } finally {
      await ctx1.close();
      await ctx2.close();
    }
  });

  test('mobile viewport responsiveness across landing, dashboard, pull requests, and ForgeLens', async ({
    browser
  }) => {
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mobilePage = await mobileCtx.newPage();

    try {
      for (const route of ['/', '/dashboard', '/pull-requests', '/forgelens']) {
        await mobilePage.goto(`${baseUrl}${route}`);
        await expect(mobilePage.locator('main')).toBeVisible();
        const layout = await mobilePage.evaluate(() => ({
          innerWidth: window.innerWidth,
          scrollWidth: document.documentElement.scrollWidth
        }));
        expect(layout.scrollWidth).toBeLessThanOrEqual(layout.innerWidth);
      }

      // Toggle mobile navigation drawer cleanly and verify nav item becomes visible
      await mobilePage.goto(`${baseUrl}/dashboard`);
      const toggleBtn = mobilePage.getByRole('button', { name: /sidebar/i });
      await expect(toggleBtn).toBeVisible();
      await toggleBtn.click();
      await expect(
        mobilePage.locator('aside').getByRole('link', { name: 'Engine Visualizer', exact: true })
      ).toBeVisible();
    } finally {
      await mobileCtx.close();
    }
  });
});
