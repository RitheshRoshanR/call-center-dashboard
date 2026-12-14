import crypto from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { EventReducer } from './event-reducer.js';
import type { AgentProjection, CallProjection, StoredEventRecord } from './types.js';

type EventRow = {
  eventId: string;
  runId: string;
  type: string;
  occurredAt: Date;
  callId: string | null;
  agentId: string | null;
  payload: unknown;
};

function toStoredRecord(row: EventRow): StoredEventRecord {
  const payload =
    row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
      ? (row.payload as Record<string, unknown>)
      : {};

  return {
    eventId: row.eventId,
    runId: row.runId,
    type: row.type,
    occurredAt: row.occurredAt,
    callId: row.callId,
    agentId: row.agentId,
    payload,
  };
}

/**
 * Coordinates reading the event ledger and writing deterministic Call and Agent
 * projections inside PostgreSQL transactions.
 */
export class EventProjectionService {
  private readonly reducer: EventReducer;

  constructor(reducer = new EventReducer()) {
    this.reducer = reducer;
  }

  /**
   * Projects a newly persisted event onto its Call or Agent table by replaying
   * the entity's deduplicated event ledger under a transaction-scoped advisory lock.
   */
  async projectEventInTx(
    tx: Prisma.TransactionClient,
    params: { runId: string; type: string; callId: string | null; agentId: string | null },
  ): Promise<void> {
    if (params.callId && params.type.startsWith('call.')) {
      await this.recomputeCallInTx(tx, params.runId, params.callId);
      return;
    }

    if (params.agentId && params.type === 'agent.status_changed') {
      await this.recomputeAgentInTx(tx, params.runId, params.agentId);
    }
  }

  /**
   * Recomputes the Call projection for (runId, callId) from the event ledger.
   */
  async recomputeCallInTx(
    tx: Prisma.TransactionClient,
    runId: string,
    callId: string,
  ): Promise<CallProjection | null> {
    const lockKey = `call:${runId}:${callId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

    const rows = await tx.event.findMany({
      where: { runId, callId },
      select: {
        eventId: true,
        runId: true,
        type: true,
        occurredAt: true,
        callId: true,
        agentId: true,
        payload: true,
      },
    });

    if (rows.length === 0) {
      return null;
    }

    const projection = this.reducer.reduceCallEvents(
      runId,
      callId,
      rows.map(toStoredRecord),
    );

    await this.upsertCallProjection(tx, projection);
    return projection;
  }

  /**
   * Recomputes the Agent projection for (runId, agentId) from the event ledger.
   */
  async recomputeAgentInTx(
    tx: Prisma.TransactionClient,
    runId: string,
    agentId: string,
  ): Promise<AgentProjection | null> {
    const lockKey = `agent:${runId}:${agentId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

    const rows = await tx.event.findMany({
      where: { runId, agentId, type: 'agent.status_changed' },
      select: {
        eventId: true,
        runId: true,
        type: true,
        occurredAt: true,
        callId: true,
        agentId: true,
        payload: true,
      },
    });

    if (rows.length === 0) {
      return null;
    }

    const projection = this.reducer.reduceAgentEvents(
      runId,
      agentId,
      rows.map(toStoredRecord),
    );

    await this.upsertAgentProjection(tx, projection);
    return projection;
  }

  /**
   * Rebuilds all Call and Agent projections for an entire run_id purely from
   * persisted Event history.
   */
  async rebuildRunProjections(prisma: PrismaClient, runId: string): Promise<void> {
    await prisma.$transaction(async (tx) => {
      const lockKey = `rebuild:${runId}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

      await tx.call.deleteMany({ where: { runId } });
      await tx.agent.deleteMany({ where: { runId } });

      const rows = await tx.event.findMany({
        where: { runId },
        select: {
          eventId: true,
          runId: true,
          type: true,
          occurredAt: true,
          callId: true,
          agentId: true,
          payload: true,
        },
      });

      const records = rows.map(toStoredRecord);
      const callIds = new Set<string>();
      const agentIds = new Set<string>();

      for (const record of records) {
        if (record.callId && record.type.startsWith('call.')) {
          callIds.add(record.callId);
        }
        if (record.agentId && record.type === 'agent.status_changed') {
          agentIds.add(record.agentId);
        }
      }

      for (const callId of callIds) {
        const projection = this.reducer.reduceCallEvents(runId, callId, records);
        await this.upsertCallProjection(tx, projection);
      }

      for (const agentId of agentIds) {
        const projection = this.reducer.reduceAgentEvents(runId, agentId, records);
        await this.upsertAgentProjection(tx, projection);
      }
    });
  }

  private async upsertCallProjection(
    tx: Prisma.TransactionClient,
    p: CallProjection,
  ): Promise<void> {
    const id = crypto.randomUUID();
    await tx.$executeRaw`
      INSERT INTO "calls" (
        "id",
        "run_id",
        "call_id",
        "caller",
        "queue",
        "queued_at",
        "ringing_at",
        "answered_at",
        "ended_at",
        "end_reason",
        "agent_id"
      )
      VALUES (
        ${id},
        ${p.runId},
        ${p.callId},
        ${p.caller},
        ${p.queue},
        ${p.queuedAt},
        ${p.ringingAt},
        ${p.answeredAt},
        ${p.endedAt},
        ${p.endReason},
        ${p.agentId}
      )
      ON CONFLICT ("run_id", "call_id") DO UPDATE SET
        "caller" = EXCLUDED."caller",
        "queue" = EXCLUDED."queue",
        "queued_at" = EXCLUDED."queued_at",
        "ringing_at" = EXCLUDED."ringing_at",
        "answered_at" = EXCLUDED."answered_at",
        "ended_at" = EXCLUDED."ended_at",
        "end_reason" = EXCLUDED."end_reason",
        "agent_id" = EXCLUDED."agent_id"
    `;
  }

  private async upsertAgentProjection(
    tx: Prisma.TransactionClient,
    p: AgentProjection,
  ): Promise<void> {
    const id = crypto.randomUUID();
    await tx.$executeRaw`
      INSERT INTO "agents" (
        "id",
        "run_id",
        "agent_id",
        "name",
        "status",
        "status_at"
      )
      VALUES (
        ${id},
        ${p.runId},
        ${p.agentId},
        ${p.name},
        ${p.status},
        ${p.statusAt}
      )
      ON CONFLICT ("run_id", "agent_id") DO UPDATE SET
        "name" = EXCLUDED."name",
        "status" = EXCLUDED."status",
        "status_at" = EXCLUDED."status_at"
    `;
  }
}
