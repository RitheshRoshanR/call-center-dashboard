import type { CallProjection, CallState, EndReason, StoredEventRecord } from './types.js';

export const TERMINAL_CALL_STATES: ReadonlySet<CallState> = new Set([
  'completed',
  'abandoned',
]);

/**
 * Explicit directed state machine for calls.
 * Terminal states ('completed', 'abandoned') have no valid outbound transitions.
 * 'in_progress' cannot regress to 'waiting' or 'ringing', nor become 'abandoned'.
 */
export const VALID_CALL_TRANSITIONS: Record<CallState, ReadonlySet<CallState>> = {
  waiting: new Set<CallState>(['ringing', 'in_progress', 'completed', 'abandoned']),
  ringing: new Set<CallState>(['in_progress', 'completed', 'abandoned']),
  in_progress: new Set<CallState>(['completed']),
  completed: new Set<CallState>(),
  abandoned: new Set<CallState>(),
};

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asOptionalString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Deterministic, side-effect-free call state machine and projection service.
 */
export class CallStateService {
  createInitialState(runId: string, callId: string): CallProjection {
    return {
      runId,
      callId,
      state: 'waiting',
      caller: null,
      queue: null,
      queuedAt: null,
      ringingAt: null,
      answeredAt: null,
      endedAt: null,
      endReason: null,
      agentId: null,
    };
  }

  isTerminal(state: CallState): boolean {
    return TERMINAL_CALL_STATES.has(state);
  }

  canTransition(from: CallState, to: CallState): boolean {
    if (from === to) return true;
    return VALID_CALL_TRANSITIONS[from].has(to);
  }

  /**
   * Derives the canonical CallState from persisted call projection timestamps.
   * Terminal ended state always takes precedence; answered calls never classify as abandoned.
   */
  deriveState(projection: Pick<CallProjection, 'answeredAt' | 'endedAt' | 'endReason' | 'ringingAt'>): CallState {
    if (projection.endedAt !== null) {
      if (projection.answeredAt === null && projection.endReason === 'abandoned') {
        return 'abandoned';
      }
      return 'completed';
    }

    if (projection.answeredAt !== null) {
      return 'in_progress';
    }

    if (projection.ringingAt !== null) {
      return 'ringing';
    }

    return 'waiting';
  }

  /**
   * Applies a single call event onto the current CallProjection according to
   * explicit transition and conflict-handling rules.
   */
  applyEvent(current: CallProjection, event: StoredEventRecord): CallProjection {
    const data = asObject(event.payload.data);

    switch (event.type) {
      case 'call.queued': {
        const caller = asOptionalString(data?.from) ?? current.caller;
        const queue = asOptionalString(data?.queue) ?? current.queue;
        const queuedAt = current.queuedAt ?? event.occurredAt;

        // Metadata enrichment is allowed even if call already progressed (out-of-order queued),
        // without ever regressing current.state back to 'waiting'.
        return {
          ...current,
          caller,
          queue,
          queuedAt,
        };
      }

      case 'call.ringing': {
        // Terminal state protection and post-answer protection:
        // call.ringing must never reverse completed, abandoned, or in_progress calls.
        if (this.isTerminal(current.state) || current.state === 'in_progress') {
          return current;
        }

        if (!this.canTransition(current.state, 'ringing')) {
          return current;
        }

        return {
          ...current,
          state: 'ringing',
          ringingAt: current.ringingAt ?? event.occurredAt,
          agentId: current.agentId ?? event.agentId,
        };
      }

      case 'call.answered': {
        // Terminal state protection: an already abandoned/completed call cannot reopen.
        if (this.isTerminal(current.state)) {
          return current;
        }

        if (!this.canTransition(current.state, 'in_progress')) {
          return current;
        }

        return {
          ...current,
          state: 'in_progress',
          answeredAt: current.answeredAt ?? event.occurredAt,
          agentId: event.agentId ?? current.agentId,
        };
      }

      case 'call.ended': {
        if (this.isTerminal(current.state)) {
          return current;
        }

        const rawReason = asOptionalString(data?.reason);
        const requestedReason: EndReason =
          rawReason === 'abandoned' ? 'abandoned' : 'completed';

        // An answered call cannot transition to 'abandoned'—it resolves as 'completed'
        // and remains counted as answered.
        const targetState: CallState =
          requestedReason === 'abandoned' && current.answeredAt === null
            ? 'abandoned'
            : 'completed';

        if (!this.canTransition(current.state, targetState)) {
          return current;
        }

        const effectiveReason: EndReason =
          targetState === 'abandoned' ? 'abandoned' : 'completed';

        return {
          ...current,
          state: targetState,
          endedAt: event.occurredAt,
          endReason: effectiveReason,
        };
      }

      default:
        return current;
    }
  }
}
