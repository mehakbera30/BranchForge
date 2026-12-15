import http from 'node:http';
import { getOperationTraces, openRepository } from '@branchforge/core';
import { EXIT_CODES } from '@branchforge/shared';
import { colorize, reportError, supportsColor } from '../utils/format.js';

/**
 * Register `forge visualize` to inspect recorded ForgeLens execution traces
 * or run the optional local visualization bridge for the web UI.
 *
 * @param {import('commander').Command} program
 */
export function registerVisualizeCommand(program) {
  program
    .command('visualize')
    .description('Inspect recorded ForgeLens operation traces or start the local bridge')
    .option('-n, --limit <count>', 'Maximum recent operation traces to display', '10')
    .option('--serve', 'Start a local read-only HTTP + SSE bridge for ForgeLens UI', false)
    .option('--port <port>', 'Port for the local visualization bridge', '4100')
    .action(async (options) => {
      const globalOpts = program.opts();
      try {
        const limit = Math.max(1, Number.parseInt(options.limit, 10) || 10);

        if (options.serve) {
          const { repoRoot } = await openRepository(process.cwd());
          const port = Number.parseInt(options.port, 10) || 4100;
          const clients = new Set();

          const server = http.createServer(async (req, res) => {
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

            if (req.method === 'OPTIONS') {
              res.writeHead(204);
              res.end();
              return;
            }

            if (req.url === '/events/stream' && req.method === 'GET') {
              res.writeHead(200, {
                'Content-Type': 'text/event-stream',
                'Cache-Control': 'no-cache',
                Connection: 'keep-alive'
              });
              res.write('retry: 3000\n\n');
              clients.add(res);
              req.on('close', () => clients.delete(res));
              return;
            }

            if (req.url?.startsWith('/events') && req.method === 'GET') {
              const latest = await getOperationTraces(repoRoot, limit);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: true, repoRoot, traces: latest.traces }));
              return;
            }

            if (req.url === '/events' && req.method === 'POST') {
              const chunks = [];
              for await (const chunk of req) chunks.push(chunk);
              const raw = Buffer.concat(chunks).toString('utf8');
              for (const client of clients) {
                client.write(`data: ${raw}\n\n`);
              }
              res.writeHead(202, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: true }));
              return;
            }

            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, message: 'Not found' }));
          });

          server.listen(port, '127.0.0.1', () => {
            process.stdout.write(
              `ForgeLens local bridge listening at http://127.0.0.1:${port}/events\n`
            );
            process.stdout.write('Press Ctrl+C to stop.\n');
          });
          return;
        }

        const result = await getOperationTraces(process.cwd(), limit);
        if (globalOpts.json) {
          process.stdout.write(`${JSON.stringify({ ok: true, ...result }, null, 2)}\n`);
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        if (result.traces.length === 0) {
          process.stdout.write(
            'No ForgeLens operation traces recorded yet. Run "forge add ." or "forge commit -m ..." first.\n'
          );
          process.exitCode = EXIT_CODES.SUCCESS;
          return;
        }

        const useColor = supportsColor();
        for (const trace of result.traces) {
          process.stdout.write(
            `${colorize(trace.command, 'cyan', useColor)}  (${colorize(trace.outcome, 'green', useColor)}, ${trace.durationMs} ms)\n`
          );
          for (const st of trace.stages) {
            process.stdout.write(
              `  - ${st.stage.padEnd(22)} ${colorize(st.status, 'green', useColor)}  ${String(st.durationMs).padStart(3)} ms  ${st.detail}\n`
            );
          }
          process.stdout.write(
            `  Summary: ${trace.summary.filesProcessed} files | ${trace.summary.objectsReused} reused | ${trace.summary.newObjects} new | ${trace.summary.bytesSaved} bytes saved\n\n`
          );
        }

        process.exitCode = EXIT_CODES.SUCCESS;
      } catch (error) {
        process.exitCode = reportError(error, { json: globalOpts.json });
      }
    });
}
