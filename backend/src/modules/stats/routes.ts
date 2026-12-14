import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { BadRequestError } from '../../utils/errors.js';
import { validateIdentifier } from '../../utils/validation.js';
import { getRunStats, type StatsServiceDependencies } from './stats.service.js';

interface StatsQuerystring {
  run_id?: string;
}

/**
 * Registers GET /api/stats?run_id=<run_id> returning live aggregated run metrics.
 */
export function createStatsRoutes(deps: StatsServiceDependencies): FastifyPluginAsync {
  return async function statsRoutes(app: FastifyInstance): Promise<void> {
    app.get<{ Querystring: StatsQuerystring }>('/api/stats', async (request, reply) => {
      const rawRunId = request.query.run_id?.trim();
      if (!rawRunId) {
        throw new BadRequestError('Query parameter "run_id" is required', 'MISSING_RUN_ID');
      }
      const runId = validateIdentifier(rawRunId, 'run_id');

      const stats = await getRunStats(deps, runId);
      return reply.status(200).send(stats);
    });
  };
}
