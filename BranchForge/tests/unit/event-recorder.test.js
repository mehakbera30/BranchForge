import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  EngineEventRecorder,
  readEventTraces,
  redactSecrets,
  sanitizeEventPayload,
  sanitizePath
} from '@branchforge/event-recorder';

describe('Phase 10 event-recorder: secret redaction, consent, and resilience', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-er-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('redacts tokens, JWTs, and sensitive paths unless explicitly consented', () => {
    expect(redactSecrets('token bf_pat_abc123XYZ leaked')).toBe('token [REDACTED] leaked');
    expect(redactSecrets('Authorization: Bearer secret-jwt-token')).toBe(
      'Authorization: [REDACTED]'
    );

    expect(sanitizePath('.env')).toBe('[REDACTED_SENSITIVE_PATH]');
    expect(sanitizePath('config/secrets.json')).toBe('[REDACTED_SENSITIVE_PATH]');
    expect(sanitizePath('.env', { consentSensitivePaths: true })).toBe('.env');
    expect(sanitizePath('src/app.js')).toBe('src/app.js');

    const cleaned = sanitizeEventPayload({
      stage: 'Hash',
      detail: 'Auth Bearer tok123',
      contentPreview: 'secret file body',
      nodes: [{ id: '1', label: '.env', preview: 'SECRET=1' }]
    });
    expect(cleaned.detail).toBe('Auth [REDACTED]');
    expect(cleaned.contentPreview).toBeUndefined();
    expect(cleaned.nodes[0].label).toBe('[REDACTED_SENSITIVE_PATH]');
    expect(cleaned.nodes[0].preview).toBeUndefined();
  });

  it('writes events.jsonl and never throws when an optional bridge is offline', async () => {
    const logPath = path.join(tempDir, '.forge', 'logs', 'events.jsonl');
    const recorder = new EngineEventRecorder({
      repositoryId: 'demo-repo',
      command: 'forge commit -m "Test"',
      eventsLogPath: logPath,
      bridgeUrl: 'http://127.0.0.1:59999/events' // unreachable port
    });

    recorder.setBeforeState({ branch: 'main', headHash: null });
    recorder.recordStage({
      stage: 'Create commit',
      durationMs: 2,
      newObjects: 1,
      detail: 'Created commit'
    });

    const trace = await recorder.finish({
      outcome: 'success',
      afterState: { branch: 'main', headHash: 'a'.repeat(64) }
    });

    expect(trace.outcome).toBe('success');
    const loaded = await readEventTraces(logPath);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].operationId).toBe(trace.operationId);
  });
});
