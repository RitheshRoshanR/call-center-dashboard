import type { PrismaClient } from '@prisma/client';
import { fetchRunStatsFromDb } from './stats.repository.js';
import type { RunStats } from './types.js';

export interface StatsServiceDependencies {
  prisma: PrismaClient;
  slaTargetSeconds: number;
}

/**
 * Retrieves contract-compliant statistics for a specific run_id.
 */
export async function getRunStats(
  deps: StatsServiceDependencies,
  runId: string,
): Promise<RunStats> {
  return fetchRunStatsFromDb(deps.prisma, runId, deps.slaTargetSeconds);
}
