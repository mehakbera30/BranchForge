import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { sanitizeEventPayload, redactSecrets } from './sanitizer.js';

/**
 * Records structured operation traces for ForgeLens without interfering with
 * normal CLI execution if logging or bridge transmission fails.
 */
export class EngineEventRecorder {
  /**
   * @param {object} options
   * @param {string} options.repositoryId
   * @param {string} options.command
   * @param {string|null} [options.eventsLogPath=null]
   * @param {string|null} [options.bridgeUrl=null]
   * @param {string|null} [options.bridgeToken=null]
   * @param {boolean} [options.consentIncludeContent=false]
   * @param {boolean} [options.consentSensitivePaths=false]
   */
  constructor({
    repositoryId,
    command,
    eventsLogPath = null,
    bridgeUrl = process.env.FORGE_LENS_BRIDGE_URL || null,
    bridgeToken = process.env.FORGE_LENS_BRIDGE_TOKEN || null,
    consentIncludeContent = false,
    consentSensitivePaths = false
  }) {
    this.operationId = crypto.randomUUID();
    this.repositoryId = String(repositoryId || 'local');
    this.command = redactSecrets(String(command || ''));
    this.eventsLogPath = eventsLogPath;
    this.bridgeUrl = bridgeUrl;
    this.bridgeToken = bridgeToken;
    this.consentIncludeContent = Boolean(consentIncludeContent);
    this.consentSensitivePaths = Boolean(consentSensitivePaths);

    this.startedAt = Date.now();
    this.timestamp = new Date(this.startedAt).toISOString();
    this.beforeState = null;
    this.afterState = null;
    this.stages = [];
    this.outcome = 'in_progress';
  }

  setBeforeState(state) {
    this.beforeState = state;
  }

  /**
   * Record one deterministic stage within the engine operation.
   *
   * @param {object} stageData
   */
  recordStage(stageData) {
    const sanitized = sanitizeEventPayload(
      {
        operationId: this.operationId,
        repositoryId: this.repositoryId,
        command: this.command,
        stage: stageData.stage,
        status: stageData.status || 'completed',
        timestamp: new Date().toISOString(),
        durationMs: Math.max(0, Number(stageData.durationMs ?? 0)),
        hashes: Array.isArray(stageData.hashes) ? stageData.hashes : [],
        filesProcessed: Number(stageData.filesProcessed ?? 0),
        objectsReused: Number(stageData.objectsReused ?? 0),
        newObjects: Number(stageData.newObjects ?? 0),
        bytesSaved: Number(stageData.bytesSaved ?? 0),
        detail: stageData.detail || '',
        explanation: stageData.explanation || '',
        nodes: Array.isArray(stageData.nodes) ? stageData.nodes : []
      },
      {
        consentIncludeContent: this.consentIncludeContent,
        consentSensitivePaths: this.consentSensitivePaths
      }
    );

    this.stages.push(sanitized);
    return sanitized;
  }

  /**
   * Complete the operation trace, persist locally to `.forge/logs/events.jsonl`,
   * and optionally forward to a running ForgeLens bridge without throwing on bridge failure.
   */
  async finish({ outcome = 'success', afterState = null, error = null } = {}) {
    this.outcome = outcome;
    this.afterState = afterState;

    const totalDurationMs = Math.max(0, Date.now() - this.startedAt);
    const totals = this.stages.reduce(
      (acc, st) => {
        acc.filesProcessed = Math.max(acc.filesProcessed, st.filesProcessed);
        acc.objectsReused += st.objectsReused;
        acc.newObjects += st.newObjects;
        acc.bytesSaved += st.bytesSaved;
        return acc;
      },
      { filesProcessed: 0, objectsReused: 0, newObjects: 0, bytesSaved: 0 }
    );

    const trace = {
      operationId: this.operationId,
      repositoryId: this.repositoryId,
      command: this.command,
      timestamp: this.timestamp,
      durationMs: totalDurationMs,
      outcome: this.outcome,
      error: error ? redactSecrets(error.message || String(error)) : null,
      beforeState: this.beforeState,
      afterState: this.afterState,
      summary: totals,
      stages: this.stages
    };

    if (this.eventsLogPath) {
      try {
        await fs.mkdir(path.dirname(this.eventsLogPath), { recursive: true });
        await fs.appendFile(this.eventsLogPath, `${JSON.stringify(trace)}\n`, 'utf8');
      } catch {
        // Normal CLI operations must never fail if event logging cannot write
      }
    }

    if (this.bridgeUrl) {
      try {
        const headers = { 'Content-Type': 'application/json' };
        if (this.bridgeToken) headers.Authorization = `Bearer ${this.bridgeToken}`;
        await fetch(this.bridgeUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(trace),
          signal: AbortSignal.timeout(1500)
        });
      } catch {
        // Visualizer bridge is strictly optional
      }
    }

    return trace;
  }
}

/**
 * Read recorded ForgeLens operation traces from `.forge/logs/events.jsonl`.
 *
 * @param {string} eventsLogPath
 * @param {number} [limit=50]
 * @returns {Promise<Array<object>>}
 */
export async function readEventTraces(eventsLogPath, limit = 50) {
  try {
    const raw = await fs.readFile(eventsLogPath, 'utf8');
    const lines = raw.trim().split(/\r?\n/).filter(Boolean);
    const parsed = [];
    for (let i = Math.max(0, lines.length - limit); i < lines.length; i += 1) {
      try {
        parsed.push(JSON.parse(lines[i]));
      } catch {
        // Skip malformed lines safely
      }
    }
    return parsed.reverse();
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}
