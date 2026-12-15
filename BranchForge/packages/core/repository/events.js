import path from 'node:path';
import { LOGS_DIR } from '@branchforge/shared';
import { readEventTraces } from '@branchforge/event-recorder';
import { openRepository } from './locator.js';

/**
 * Read recorded ForgeLens structured engine traces from `.forge/logs/events.jsonl`.
 *
 * @param {string} [startDir=process.cwd()]
 * @param {number} [limit=30]
 */
export async function getOperationTraces(startDir = process.cwd(), limit = 30) {
  const { repoRoot, forgeDir } = await openRepository(startDir);
  const logPath = path.join(forgeDir, LOGS_DIR, 'events.jsonl');
  const traces = await readEventTraces(logPath, limit);
  return { repoRoot, logPath, traces };
}
