import type { PrismaClient } from '@prisma/client';
import { round1 } from './stats.calculator.js';
import type { AgentStatusCounts, RunStats } from './types.js';

interface CallAggregateRow {
  total_calls: number;
  answered: number;
  abandoned: number;
  in_progress: number;
  waiting: number;
  timed_answered: number;
  total_wait_seconds: number;
  sla_met: number;
}

interface AgentGroupRow {
  status: string | null;
  count: number;
}

/**
 * Fetches pre-aggregated call and agent metrics for a single run_id directly
 * from PostgreSQL using exact interval comparisons for the SLA boundary.
 */
export async function fetchRunStatsFromDb(
  prisma: PrismaClient,
  runId: string,
  slaTargetSeconds = 20,
): Promise<RunStats> {
  const [callRows, agentRows] = await Promise.all([
    prisma.$queryRaw<CallAggregateRow[]>`
      SELECT
        COUNT(*)::int AS total_calls,
        COUNT(*) FILTER (WHERE "answered_at" IS NOT NULL)::int AS answered,
        COUNT(*) FILTER (
          WHERE "answered_at" IS NULL
            AND "ended_at" IS NOT NULL
            AND "end_reason" = 'abandoned'
        )::int AS abandoned,
        COUNT(*) FILTER (
          WHERE "answered_at" IS NOT NULL
            AND "ended_at" IS NULL
        )::int AS in_progress,
        COUNT(*) FILTER (
          WHERE "answered_at" IS NULL
            AND "ended_at" IS NULL
        )::int AS waiting,
        COUNT(*) FILTER (
          WHERE "answered_at" IS NOT NULL
            AND "queued_at" IS NOT NULL
        )::int AS timed_answered,
        COALESCE(
          SUM(EXTRACT(EPOCH FROM ("answered_at" - "queued_at")))
            FILTER (WHERE "answered_at" IS NOT NULL AND "queued_at" IS NOT NULL),
          0
        )::double precision AS total_wait_seconds,
        COUNT(*) FILTER (
          WHERE "answered_at" IS NOT NULL
            AND "queued_at" IS NOT NULL
            AND ("answered_at" - "queued_at") <= make_interval(secs => ${slaTargetSeconds}::double precision)
        )::int AS sla_met
      FROM "calls"
      WHERE "run_id" = ${runId}
    `,
    prisma.$queryRaw<AgentGroupRow[]>`
      SELECT
        "status",
        COUNT(*)::int AS count
      FROM "agents"
      WHERE "run_id" = ${runId}
        AND "status" IS NOT NULL
      GROUP BY "status"
    `,
  ]);

  const agg = callRows[0] ?? {
    total_calls: 0,
    answered: 0,
    abandoned: 0,
    in_progress: 0,
    waiting: 0,
    timed_answered: 0,
    total_wait_seconds: 0,
    sla_met: 0,
  };

  const agents: AgentStatusCounts = {
    available: 0,
    on_call: 0,
    break: 0,
    offline: 0,
  };

  for (const row of agentRows) {
    if (
      row.status === 'available' ||
      row.status === 'on_call' ||
      row.status === 'break' ||
      row.status === 'offline'
    ) {
      agents[row.status] = Number(row.count);
    }
  }

  const offered = agg.answered + agg.abandoned;
  const avgWaitSeconds =
    agg.timed_answered > 0 ? round1(agg.total_wait_seconds / agg.timed_answered) : 0;
  const slaPercent = offered > 0 ? round1((100 * agg.sla_met) / offered) : 0;

  return {
    total_calls: agg.total_calls,
    answered: agg.answered,
    abandoned: agg.abandoned,
    in_progress: agg.in_progress,
    waiting: agg.waiting,
    avg_wait_seconds: avgWaitSeconds,
    sla_percent: slaPercent,
    agents,
  };
}
