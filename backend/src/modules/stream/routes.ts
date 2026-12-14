import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { validateIdentifier } from '../../utils/validation.js';
import { listRuns } from '../runs/runs.service.js';
import type { SseHub } from './sse-hub.js';

export interface StreamRoutesDependencies {
  prisma: PrismaClient;
  hub: SseHub;
  corsOrigin: string;
}

interface StreamQuery {
  run_id?: string;
}

function resolveCorsOrigin(
  configuredOrigin: string,
  requestOrigin: string | undefined,
): string | null {
  const allowed = configuredOrigin
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  if (allowed.includes('*')) {
    return '*';
  }

  if (requestOrigin) {
    return allowed.includes(requestOrigin) ? requestOrigin : null;
  }

  return allowed[0] ?? null;
}

/**
 * Registers GET /api/stream (SSE).
 * When run_id is supplied, immediately streams an authoritative snapshot and pushes
 * updated snapshots as webhook events arrive. Supports reconnection seamlessly by
 * sending a fresh snapshot regardless of Last-Event-ID.
 */
export function createStreamRoutes(deps: StreamRoutesDependencies): FastifyPluginAsync {
  return async function streamRoutes(app: FastifyInstance): Promise<void> {
    app.get<{ Querystring: StreamQuery }>('/api/stream', async (request, reply) => {
      const rawRunId = request.query.run_id?.trim();
      const runId = rawRunId ? validateIdentifier(rawRunId, 'run_id') : null;
      const allowOrigin = resolveCorsOrigin(deps.corsOrigin, request.headers.origin);

      reply.hijack();

      // Long-lived SSE streams are maintained via periodic heartbeats rather than request idle timeouts
      request.raw.setTimeout?.(0);
      reply.raw.setTimeout?.(0);

      const res = reply.raw;
      const headers: Record<string, string> = {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      };

      if (allowOrigin) {
        headers['Access-Control-Allow-Origin'] = allowOrigin;
        if (allowOrigin !== '*') {
          headers['Vary'] = 'Origin';
        }
      }

      res.writeHead(200, headers);

      const unsubscribe = deps.hub.addSubscriber(res, runId);
      request.raw.on('close', unsubscribe);
      res.on('close', unsubscribe);
      res.on('error', unsubscribe);

      try {
        if (runId) {
          await deps.hub.sendInitialRunSnapshot(res, runId);
        } else {
          const runs = await listRuns(deps.prisma);
          deps.hub.sendEvent(res, 'runs', { runs });
        }
      } catch {
        unsubscribe();
        if (!res.writableEnded) {
          res.end();
        }
      }
    });
  };
}
