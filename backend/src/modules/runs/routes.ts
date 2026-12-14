import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { ForbiddenError, UnauthorizedError } from '../../utils/errors.js';
import { validateIdentifier } from '../../utils/validation.js';
import {
  clearRuns,
  getCallTimeline,
  getRunDashboardSnapshot,
  getRunEvents,
  listRuns,
} from './runs.service.js';

export interface RunsRoutesDependencies {
  prisma: PrismaClient;
  slaTargetSeconds: number;
  slaAlertThresholdPercent: number;
  adminApiToken?: string;
  onRunsCleared?: () => void;
}

function timingSafeTokenMatch(provided: string, expected: string): boolean {
  const providedDigest = crypto.createHash('sha256').update(provided).digest();
  const expectedDigest = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}

function assertAdminAuthorized(
  authHeader: string | string[] | undefined,
  configuredToken: string | undefined,
): void {
  if (!configuredToken) {
    throw new ForbiddenError(
      'Administrative run deletion is disabled unless ADMIN_API_TOKEN is configured',
      'ADMIN_ACTION_DISABLED',
    );
  }

  const headerValue = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (!headerValue || !headerValue.startsWith('Bearer ')) {
    throw new UnauthorizedError('Authorization Bearer token is required', 'UNAUTHORIZED');
  }

  const token = headerValue.slice('Bearer '.length).trim();
  if (!token || !timingSafeTokenMatch(token, configuredToken)) {
    throw new UnauthorizedError('Invalid administrative bearer token', 'UNAUTHORIZED');
  }
}

export function createRunsRoutes(deps: RunsRoutesDependencies): FastifyPluginAsync {
  return async function runsRoutes(app: FastifyInstance): Promise<void> {
    app.get('/api/runs', async (_request, reply) => {
      const runs = await listRuns(deps.prisma);
      return reply.status(200).send({ runs });
    });

    app.delete<{ Querystring: { keep?: string } }>(
      '/api/runs',
      async (request, reply) => {
        assertAdminAuthorized(request.headers.authorization, deps.adminApiToken);

        const rawKeep = request.query.keep?.trim();
        const keep = rawKeep ? validateIdentifier(rawKeep, 'keep') : undefined;
        const result = await clearRuns(deps.prisma, keep);
        deps.onRunsCleared?.();
        return reply.status(200).send(result);
      },
    );

    app.get<{ Params: { runId: string } }>(
      '/api/runs/:runId/dashboard',
      async (request, reply) => {
        const runId = validateIdentifier(request.params.runId, 'runId');
        const snapshot = await getRunDashboardSnapshot(
          deps.prisma,
          runId,
          deps.slaTargetSeconds,
          deps.slaAlertThresholdPercent,
        );
        return reply.status(200).send(snapshot);
      },
    );

    app.get<{ Params: { runId: string }; Querystring: { limit?: string } }>(
      '/api/runs/:runId/events',
      async (request, reply) => {
        const runId = validateIdentifier(request.params.runId, 'runId');
        const parsedLimit = Number(request.query.limit ?? 100);
        const limit = Number.isFinite(parsedLimit)
          ? Math.max(1, Math.min(200, Math.floor(parsedLimit)))
          : 100;

        const events = await getRunEvents(deps.prisma, runId, limit);
        return reply.status(200).send({
          run_id: runId,
          events,
        });
      },
    );

    app.get<{ Params: { runId: string; callId: string } }>(
      '/api/runs/:runId/calls/:callId/events',
      async (request, reply) => {
        const runId = validateIdentifier(request.params.runId, 'runId');
        const callId = validateIdentifier(request.params.callId, 'callId');
        const events = await getCallTimeline(deps.prisma, runId, callId);
        return reply.status(200).send({
          run_id: runId,
          call_id: callId,
          events,
        });
      },
    );
  };
}
