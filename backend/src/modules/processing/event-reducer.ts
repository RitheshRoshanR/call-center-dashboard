import { AgentStateService } from './agent-state.service.js';
import { CallStateService } from './call-state.service.js';
import type { AgentProjection, CallProjection, StoredEventRecord } from './types.js';

/**
 * Semantic lifecycle priority for events sharing an identical occurred_at timestamp.
 */
const EVENT_LIFECYCLE_PRIORITY: Record<string, number> = {
  'call.queued': 1,
  'call.ringing': 2,
  'call.answered': 3,
  'call.ended': 4,
  'agent.status_changed': 1,
};

/**
 * Total deterministic comparator independent of webhook delivery/arrival order.
 *
 * Ordering hierarchy:
 * 1. occurredAt ascending (vendor event time, never received_at/created_at)
 * 2. semantic lifecycle priority ascending (queued < ringing < answered < ended)
 * 3. eventId ascending (UTF-16 code-unit order for identical timestamps & same type)
 */
export function compareEventsDeterministically(
  a: StoredEventRecord,
  b: StoredEventRecord,
): number {
  const timeDiff = a.occurredAt.getTime() - b.occurredAt.getTime();
  if (timeDiff !== 0) {
    return timeDiff;
  }

  const priorityA = EVENT_LIFECYCLE_PRIORITY[a.type] ?? Number.MAX_SAFE_INTEGER;
  const priorityB = EVENT_LIFECYCLE_PRIORITY[b.type] ?? Number.MAX_SAFE_INTEGER;
  if (priorityA !== priorityB) {
    return priorityA - priorityB;
  }

  if (a.eventId < b.eventId) return -1;
  if (a.eventId > b.eventId) return 1;
  return 0;
}

/**
 * Pure, deterministic reducer that reconstructs Call and Agent projections
 * from an unordered or duplicate-containing event slice.
 */
export class EventReducer {
  private readonly callStateService: CallStateService;
  private readonly agentStateService: AgentStateService;

  constructor(
    callStateService = new CallStateService(),
    agentStateService = new AgentStateService(),
  ) {
    this.callStateService = callStateService;
    this.agentStateService = agentStateService;
  }

  /**
   * Deduplicates events by (runId, eventId) before sorting/reducing.
   */
  deduplicateEvents(events: readonly StoredEventRecord[]): StoredEventRecord[] {
    const seen = new Set<string>();
    const unique: StoredEventRecord[] = [];

    for (const event of events) {
      const key = `${event.runId}\0${event.eventId}`;
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(event);
      }
    }

    return unique;
  }

  /**
   * Sorts deduplicated events using the deterministic total order.
   */
  orderEvents(events: readonly StoredEventRecord[]): StoredEventRecord[] {
    return this.deduplicateEvents(events).sort(compareEventsDeterministically);
  }

  /**
   * Reconstructs the deterministic CallProjection for a single (runId, callId)
   * from its persisted events.
   */
  reduceCallEvents(
    runId: string,
    callId: string,
    events: readonly StoredEventRecord[],
  ): CallProjection {
    const ordered = this.orderEvents(
      events.filter((e) => e.runId === runId && e.callId === callId),
    );

    let state = this.callStateService.createInitialState(runId, callId);
    for (const event of ordered) {
      state = this.callStateService.applyEvent(state, event);
    }

    return state;
  }

  /**
   * Reconstructs the deterministic AgentProjection for a single (runId, agentId)
   * from its persisted agent.status_changed events.
   */
  reduceAgentEvents(
    runId: string,
    agentId: string,
    events: readonly StoredEventRecord[],
  ): AgentProjection {
    const ordered = this.orderEvents(
      events.filter(
        (e) =>
          e.runId === runId &&
          e.agentId === agentId &&
          e.type === 'agent.status_changed',
      ),
    );

    let state = this.agentStateService.createInitialState(runId, agentId);
    for (const event of ordered) {
      state = this.agentStateService.applyEvent(state, event);
    }

    return state;
  }
}
