import { redactSecrets, sanitizeEventPayload } from '@branchforge/event-recorder';

export function createEventsController() {
  const tracesByRepo = new Map(); // repoId -> Array<trace> (capped at 100)
  const subscribersByRepo = new Map(); // repoId -> Set<res>

  return {
    ingest(req, res) {
      const repoId = req.repo.id;
      const raw = req.body || {};
      const consentIncludeContent = Boolean(raw.consentIncludeContent);
      const consentSensitivePaths = Boolean(raw.consentSensitivePaths);

      const sanitized = {
        operationId: String(raw.operationId || ''),
        repositoryId: repoId,
        command: redactSecrets(String(raw.command || '')),
        timestamp: raw.timestamp || new Date().toISOString(),
        durationMs: Math.max(0, Number(raw.durationMs || 0)),
        outcome: raw.outcome || 'success',
        beforeState: raw.beforeState || null,
        afterState: raw.afterState || null,
        summary: raw.summary || { filesProcessed: 0, objectsReused: 0, newObjects: 0, bytesSaved: 0 },
        stages: Array.isArray(raw.stages)
          ? raw.stages.map((st) =>
              sanitizeEventPayload(st, { consentIncludeContent, consentSensitivePaths })
            )
          : []
      };

      if (!tracesByRepo.has(repoId)) tracesByRepo.set(repoId, []);
      const list = tracesByRepo.get(repoId);
      list.unshift(sanitized);
      if (list.length > 100) list.length = 100;

      const subs = subscribersByRepo.get(repoId);
      if (subs) {
        const frame = `data: ${JSON.stringify(sanitized)}\n\n`;
        for (const client of subs) {
          client.write(frame);
        }
      }

      res.status(201).json({ ok: true, trace: sanitized });
    },

    list(req, res) {
      const traces = tracesByRepo.get(req.repo.id) || [];
      res.json({ ok: true, traces });
    },

    stream(req, res) {
      const repoId = req.repo.id;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive'
      });
      res.write('retry: 3000\n\n');

      if (!subscribersByRepo.has(repoId)) subscribersByRepo.set(repoId, new Set());
      const subs = subscribersByRepo.get(repoId);
      subs.add(res);

      req.on('close', () => {
        subs.delete(res);
      });
    }
  };
}
