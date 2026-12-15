import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createCommit,
  getOperationTraces,
  initRepository,
  stagePaths
} from '@branchforge/core';
import { createApp } from '../../apps/api/src/app.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_ENTRY = path.resolve(__dirname, '../../apps/cli/bin/forge.js');

describe('Phase 10 ForgeLens integration: instrumented commits, reuse metrics, and API telemetry', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-p10-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('records commit stages and demonstrates object reuse on repeated single-file edit', async () => {
    await initRepository(tempDir);
    await fs.writeFile(path.join(tempDir, 'a.js'), 'export const a = 1;\n', 'utf8');
    await fs.writeFile(path.join(tempDir, 'b.js'), 'export const b = 2;\n', 'utf8');
    await fs.writeFile(path.join(tempDir, 'c.js'), 'export const c = 3;\n', 'utf8');

    await stagePaths(tempDir, ['.']);
    await createCommit(tempDir, { message: 'Initial 3 files' });

    // Edit only a.js, re-stage, and commit again -> 2 blobs reused
    await fs.writeFile(path.join(tempDir, 'a.js'), 'export const a = 99;\n', 'utf8');
    await stagePaths(tempDir, ['a.js']);
    await createCommit(tempDir, { message: 'Edit only a.js' });

    const { traces } = await getOperationTraces(tempDir, 10);
    expect(traces.length).toBe(4); // add, commit, add, commit (newest first)

    const latestCommitTrace = traces[0];
    expect(latestCommitTrace.command).toContain('Edit only a.js');
    expect(latestCommitTrace.stages.map((s) => s.stage)).toEqual([
      'Read index',
      'Resolve file objects',
      'Build tree objects',
      'Create commit',
      'Update reference'
    ]);

    const resolveStage = latestCommitTrace.stages.find((s) => s.stage === 'Resolve file objects');
    expect(resolveStage.objectsReused).toBe(2); // b.js and c.js reused!
    expect(latestCommitTrace.beforeState.headHash).not.toBe(
      latestCommitTrace.afterState.headHash
    );

    // CLI `forge visualize --json` outputs the recorded traces
    const { stdout } = await execFileAsync(process.execPath, [CLI_ENTRY, '--json', 'visualize'], {
      cwd: tempDir
    });
    const parsed = JSON.parse(stdout);
    expect(parsed.ok).toBe(true);
    expect(parsed.traces).toHaveLength(4);
  });

  it('ingests and sanitizes ForgeLens telemetry traces on the hosting API', async () => {
    const { app } = createApp({
      config: { storageRoot: path.join(tempDir, 'storage') },
      rateLimits: { authMax: 100, apiMax: 1000 }
    });

    const reg = await request(app).post('/api/auth/register').send({
      username: 'mehak',
      email: 'mehak@example.com',
      password: 'Password123!'
    });
    const token = reg.body.accessToken;

    await request(app)
      .post('/api/repos')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'LensRepo', visibility: 'public' });

    const ingestRes = await request(app)
      .post('/api/repos/mehak/LensRepo/events')
      .set('Authorization', `Bearer ${token}`)
      .send({
        operationId: 'op-123',
        command: 'forge add .env bf_pat_secret999',
        stages: [
          {
            stage: 'Hash & store blobs',
            detail: 'Staged .env with token bf_pat_secret999',
            paths: ['.env', 'src/index.js'],
            contentPreview: 'MUST_NOT_LEAK'
          }
        ]
      });

    expect(ingestRes.status).toBe(201);
    expect(ingestRes.body.trace.command).not.toContain('bf_pat_secret999');
    expect(ingestRes.body.trace.stages[0].detail).not.toContain('bf_pat_secret999');
    expect(ingestRes.body.trace.stages[0].paths).toEqual([
      '[REDACTED_SENSITIVE_PATH]',
      'src/index.js'
    ]);
    expect(ingestRes.body.trace.stages[0].contentPreview).toBeUndefined();

    const listRes = await request(app).get('/api/repos/mehak/LensRepo/events');
    expect(listRes.status).toBe(200);
    expect(listRes.body.traces).toHaveLength(1);
  });
});
