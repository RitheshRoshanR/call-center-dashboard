import type { PrismaClient } from '@prisma/client';
import { CallStateService } from '../processing/call-state.service.js';
import { compareEventsDeterministically } from '../processing/event-reducer.js';
import type { AgentStatus, EndReason, StoredEventRecord } from '../processing/types.js';
import { round1 } from '../stats/stats.calculator.js';
import { getRunStats } from '../stats/stats.service.js';
import type {
  CallTimelineEvent,
  DashboardAgentItem,
  DashboardCallItem,
  RunDashboardSnapshot,
  RunSummary,
  SlaTrendPoint,
} from './types.js';

const callStateService = new CallStateService();

interface RunAggregateRow {
  run_id: string;
  event_count: number;
  latest_occurred_at: Date | null;
  last_received_at: Date;
  total_calls: number;
}

function formatTimeLabel(date: Date): string {
  return date.toISOString().slice(11, 19);
}

/**
 * Lists recent runs ordered by most recently received webhook activity.
 */
export async function listRuns(prisma: PrismaClient, limit = 50): Promise<RunSummary[]> {
  const rows = await prisma.$queryRaw<RunAggregateRow[]>`
    SELECT
      e."run_id",
      COUNT(*)::int AS event_count,
      MAX(e."occurred_at") AS latest_occurred_at,
      MAX(e."created_at") AS last_received_at,
      COALESCE((SELECT COUNT(*)::int FROM "calls" c WHERE c."run_id" = e."run_id"), 0) AS total_calls
    FROM "events" e
    GROUP BY e."run_id"
    ORDER BY MAX(e."created_at") DESC
    LIMIT ${limit}
  `;

  return rows.map((row) => ({
    run_id: row.run_id,
    total_calls: row.total_calls,
    event_count: row.event_count,
    latest_occurred_at: row.latest_occurred_at ? row.latest_occurred_at.toISOString() : null,
    last_received_at: row.last_received_at.toISOString(),
  }));
}

/**
 * Deletes persisted run data from events, calls, and agents.
 * When keepRunId is provided, preserves that single active run.
 */
export async function clearRuns(
  prisma: PrismaClient,
  keepRunId?: string,
): Promise<{ deleted_events: number }> {
  const where = keepRunId ? { runId: { not: keepRunId } } : undefined;

  return prisma.$transaction(async (tx) => {
    await tx.call.deleteMany({ where });
    await tx.agent.deleteMany({ where });
    const eventsResult = await tx.event.deleteMany({ where });
    return { deleted_events: eventsResult.count };
  });
}

const DASHBOARD_WAITING_LIMIT = 200;
const DASHBOARD_RECENT_LIMIT = 50;
const DASHBOARD_AGENTS_LIMIT = 200;
const DASHBOARD_TREND_LIMIT = 1000;
const CALL_TIMELINE_LIMIT = 100;

interface RecentCallSqlRow {
  call_id: string;
  caller: string | null;
  queue: string | null;
  queued_at: Date | null;
  ringing_at: Date | null;
  answered_at: Date | null;
  ended_at: Date | null;
  end_reason: string | null;
  agent_id: string | null;
}

interface TrendCallSqlRow {
  queued_at: Date | null;
  answered_at: Date | null;
  ended_at: Date | null;
  end_reason: string | null;
}

function mapCallItem(
  call: {
    callId: string;
    caller: string | null;
    queue: string | null;
    queuedAt: Date | null;
    ringingAt: Date | null;
    answeredAt: Date | null;
    endedAt: Date | null;
    endReason: string | null;
    agentId: string | null;
  },
  simulatedNowDate: Date | null,
  agentNameMap: Map<string, string | null>,
): DashboardCallItem {
  const status = callStateService.deriveState({
    answeredAt: call.answeredAt,
    endedAt: call.endedAt,
    endReason: (call.endReason as EndReason | null) ?? null,
    ringingAt: call.ringingAt,
  });

  let waitSeconds: number | null = null;
  if (call.queuedAt !== null) {
    const endRef = call.answeredAt ?? call.endedAt ?? simulatedNowDate;
    if (endRef !== null) {
      waitSeconds = Math.max(0, round1((endRef.getTime() - call.queuedAt.getTime()) / 1000));
    }
  }

  return {
    call_id: call.callId,
    caller: call.caller,
    queue: call.queue,
    status,
    agent_id: call.agentId,
    agent_name: call.agentId ? (agentNameMap.get(call.agentId) ?? null) : null,
    queued_at: call.queuedAt ? call.queuedAt.toISOString() : null,
    ringing_at: call.ringingAt ? call.ringingAt.toISOString() : null,
    answered_at: call.answeredAt ? call.answeredAt.toISOString() : null,
    ended_at: call.endedAt ? call.endedAt.toISOString() : null,
    end_reason: (call.endReason as EndReason | null) ?? null,
    wait_seconds: waitSeconds,
  };
}

/**
 * Builds the complete live dashboard snapshot for a single run_id using
 * bounded database queries and the run's simulated clock (MAX(occurred_at)).
 */
export async function getRunDashboardSnapshot(
  prisma: PrismaClient,
  runId: string,
  slaTargetSeconds: number,
  slaAlertThresholdPercent: number,
): Promise<RunDashboardSnapshot> {
  const [watermarkAgg, stats, waitingRows, recentSqlRows, agentRows, trendSqlRows] =
    await Promise.all([
      prisma.event.aggregate({
        where: { runId },
        _max: { occurredAt: true },
      }),
      getRunStats({ prisma, slaTargetSeconds }, runId),
      prisma.call.findMany({
        where: { runId, answeredAt: null, endedAt: null },
        orderBy: [{ queuedAt: 'asc' }, { callId: 'asc' }],
        take: DASHBOARD_WAITING_LIMIT,
      }),
      prisma.$queryRaw<RecentCallSqlRow[]>`
        SELECT
          "call_id",
          "caller",
          "queue",
          "queued_at",
          "ringing_at",
          "answered_at",
          "ended_at",
          "end_reason",
          "agent_id"
        FROM "calls"
        WHERE "run_id" = ${runId}
        ORDER BY COALESCE("ended_at", "answered_at", "ringing_at", "queued_at") DESC NULLS LAST, "call_id" ASC
        LIMIT ${DASHBOARD_RECENT_LIMIT}
      `,
      prisma.agent.findMany({
        where: { runId, status: { not: null } },
        orderBy: { agentId: 'asc' },
        take: DASHBOARD_AGENTS_LIMIT,
      }),
      prisma.$queryRaw<TrendCallSqlRow[]>`
        SELECT
          "queued_at",
          "answered_at",
          "ended_at",
          "end_reason"
        FROM "calls"
        WHERE "run_id" = ${runId}
          AND ("answered_at" IS NOT NULL OR ("ended_at" IS NOT NULL AND "end_reason" = 'abandoned'))
        ORDER BY COALESCE("answered_at", "ended_at") ASC, "call_id" ASC
        LIMIT ${DASHBOARD_TREND_LIMIT}
      `,
    ]);

  const simulatedNowDate = watermarkAgg._max.occurredAt ?? null;
  const agentNameMap = new Map<string, string | null>();
  const agents: DashboardAgentItem[] = [];

  for (const agent of agentRows) {
    if (!agent.status) continue;
    agentNameMap.set(agent.agentId, agent.name);
    agents.push({
      agent_id: agent.agentId,
      name: agent.name,
      status: agent.status as AgentStatus,
      status_at: agent.statusAt ? agent.statusAt.toISOString() : null,
    });
  }

  const waitingCalls = waitingRows.map((call) =>
    mapCallItem(call, simulatedNowDate, agentNameMap),
  );

  const recentCalls = recentSqlRows.map((row) =>
    mapCallItem(
      {
        callId: row.call_id,
        caller: row.caller,
        queue: row.queue,
        queuedAt: row.queued_at,
        ringingAt: row.ringing_at,
        answeredAt: row.answered_at,
        endedAt: row.ended_at,
        endReason: row.end_reason,
        agentId: row.agent_id,
      },
      simulatedNowDate,
      agentNameMap,
    ),
  );

  const slaTargetMs = slaTargetSeconds * 1000;
  let offeredCount = 0;
  let slaMetCount = 0;
  let timedCount = 0;
  let totalWaitSec = 0;
  const slaTrend: SlaTrendPoint[] = [];

  for (const entry of trendSqlRows) {
    const at = entry.answered_at ?? entry.ended_at;
    if (!at) continue;

    offeredCount++;
    if (entry.answered_at !== null && entry.queued_at !== null) {
      const waitMs = entry.answered_at.getTime() - entry.queued_at.getTime();
      timedCount++;
      totalWaitSec += waitMs / 1000;
      if (waitMs <= slaTargetMs) {
        slaMetCount++;
      }
    }

    slaTrend.push({
      index: offeredCount,
      label: formatTimeLabel(at),
      occurred_at: at.toISOString(),
      sla_percent: offeredCount > 0 ? round1((100 * slaMetCount) / offeredCount) : 0,
      avg_wait_seconds: timedCount > 0 ? round1(totalWaitSec / timedCount) : 0,
      offered_calls: offeredCount,
    });
  }

  return {
    run_id: runId,
    simulated_now: simulatedNowDate ? simulatedNowDate.toISOString() : null,
    sla_target_seconds: slaTargetSeconds,
    sla_alert_threshold_percent: slaAlertThresholdPercent,
    stats,
    waiting_calls: waitingCalls,
    recent_calls: recentCalls,
    agents,
    sla_trend: slaTrend,
  };
}

function extractPayloadObject(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === 'object' && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)
    : {};
}

/**
 * Returns the chronological event timeline for an individual call within a run.
 */
export async function getCallTimeline(
  prisma: PrismaClient,
  runId: string,
  callId: string,
): Promise<CallTimelineEvent[]> {
  const rows = await prisma.event.findMany({
    where: { runId, callId },
    take: CALL_TIMELINE_LIMIT,
  });

  const mapped = rows.map((row) => ({
    row,
    record: {
      eventId: row.eventId,
      runId: row.runId,
      type: row.type,
      occurredAt: row.occurredAt,
      callId: row.callId,
      agentId: row.agentId,
      payload: extractPayloadObject(row.payload),
    } satisfies StoredEventRecord,
  }));

  mapped.sort((a, b) => compareEventsDeterministically(a.record, b.record));

  return mapped.map(({ row, record }) => ({
    event_id: row.eventId,
    run_id: row.runId,
    type: row.type,
    occurred_at: row.occurredAt.toISOString(),
    call_id: row.callId,
    agent_id: row.agentId,
    payload: record.payload,
    created_at: row.createdAt.toISOString(),
  }));
}

/**
 * Returns the most recent persisted events across an entire run, ordered newest-first
 * by occurred_at (with event_id tie-breaker) for the Activity event stream.
 */
export async function getRunEvents(
  prisma: PrismaClient,
  runId: string,
  limit = 100,
): Promise<CallTimelineEvent[]> {
  const rows = await prisma.event.findMany({
    where: { runId },
    orderBy: [{ occurredAt: 'desc' }, { eventId: 'desc' }],
    take: limit,
  });

  return rows.map((row) => ({
    event_id: row.eventId,
    run_id: row.runId,
    type: row.type,
    occurred_at: row.occurredAt.toISOString(),
    call_id: row.callId,
    agent_id: row.agentId,
    payload: extractPayloadObject(row.payload),
    created_at: row.createdAt.toISOString(),
  }));
}
