import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { EventProjectionService } from '../processing/event-projection.service.js';
import type { KnownWebhookEvent } from './schema.js';

const projectionService = new EventProjectionService();

export type PersistEventResult =
  | { status: 'accepted'; runId: string; eventId: string }
  | { status: 'duplicate'; runId: string; eventId: string };

function extractEntityIds(event: KnownWebhookEvent): {
  callId: string | null;
  agentId: string | null;
} {
  switch (event.type) {
    case 'call.queued':
    case 'call.ended':
      return { callId: event.call_id, agentId: null };
    case 'call.ringing':
    case 'call.answered':
      return { callId: event.call_id, agentId: event.agent_id };
    case 'agent.status_changed':
      return { callId: null, agentId: event.agent_id };
  }
}

/**
 * Persists a validated known webhook event in the append-only events table
 * and projects it onto calls/agents atomically within a single transaction.
 *
 * Uses ON CONFLICT (run_id, event_id) DO NOTHING so concurrent duplicate deliveries
 * never abort the transaction and are safely detected without double-processing.
 */
export async function persistAndProjectEvent(
  prisma: PrismaClient,
  event: KnownWebhookEvent,
  occurredAt: Date,
  rawPayload: Record<string, unknown>,
): Promise<PersistEventResult> {
  const { callId, agentId } = extractEntityIds(event);
  const id = crypto.randomUUID();
  const payloadJson = JSON.stringify(rawPayload);

  return prisma.$transaction(async (tx) => {
    const inserted = await tx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "events" (
        "id",
        "event_id",
        "run_id",
        "type",
        "occurred_at",
        "call_id",
        "agent_id",
        "payload"
      )
      VALUES (
        ${id},
        ${event.event_id},
        ${event.run_id},
        ${event.type},
        ${occurredAt},
        ${callId},
        ${agentId},
        ${payloadJson}::jsonb
      )
      ON CONFLICT ("run_id", "event_id") DO NOTHING
      RETURNING "id"
    `;

    if (inserted.length === 0) {
      return {
        status: 'duplicate',
        runId: event.run_id,
        eventId: event.event_id,
      };
    }

    await projectionService.projectEventInTx(tx, {
      runId: event.run_id,
      type: event.type,
      callId,
      agentId,
    });

    return {
      status: 'accepted',
      runId: event.run_id,
      eventId: event.event_id,
    };
  });
}
