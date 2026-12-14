import type { AgentProjection, AgentStatus, StoredEventRecord } from './types.js';

const VALID_AGENT_STATUSES: ReadonlySet<string> = new Set([
  'available',
  'on_call',
  'break',
  'offline',
]);

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Deterministic agent state service.
 * Reconstructs agent status exclusively from agent.status_changed events,
 * leaving unannounced agents (those without status events) with status = null.
 */
export class AgentStateService {
  createInitialState(runId: string, agentId: string): AgentProjection {
    return {
      runId,
      agentId,
      name: null,
      status: null,
      statusAt: null,
    };
  }

  /**
   * Applies a deterministically ordered agent.status_changed event.
   * Preserves previously known agent name if omitted on subsequent status updates.
   */
  applyEvent(current: AgentProjection, event: StoredEventRecord): AgentProjection {
    if (event.type !== 'agent.status_changed') {
      return current;
    }

    const data = asObject(event.payload.data);
    const statusCandidate = typeof data?.status === 'string' ? data.status : null;
    if (!statusCandidate || !VALID_AGENT_STATUSES.has(statusCandidate)) {
      return current;
    }

    const nameCandidate =
      typeof data?.name === 'string' && data.name.trim().length > 0
        ? data.name
        : current.name;

    return {
      ...current,
      name: nameCandidate,
      status: statusCandidate as AgentStatus,
      statusAt: event.occurredAt,
    };
  }
}
