import type {
  DashboardAgentItem,
  DashboardCallItem,
  RunDashboardSnapshot,
  RunSummary,
} from '../types/dashboard';

export interface HighlightSegment {
  text: string;
  match: boolean;
}

/**
 * Splits text into matched and unmatched segments for safe, XSS-free highlighting.
 */
export function splitHighlightSegments(
  text: string,
  query: string,
): HighlightSegment[] {
  const trimmed = query.trim();
  if (!trimmed) {
    return [{ text, match: false }];
  }

  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'ig');
  const parts = text.split(regex);

  const lowerQuery = trimmed.toLowerCase();
  return parts
    .filter((part) => part.length > 0)
    .map((part) => ({
      text: part,
      match: part.toLowerCase() === lowerQuery,
    }));
}

/**
 * Collects deduplicated calls across waiting_calls and recent_calls in a snapshot.
 */
export function collectSnapshotCalls(
  snapshot: RunDashboardSnapshot | null,
): DashboardCallItem[] {
  if (!snapshot) return [];

  const byId = new Map<string, DashboardCallItem>();
  for (const call of snapshot.waiting_calls ?? []) {
    byId.set(call.call_id, call);
  }
  for (const call of snapshot.recent_calls ?? []) {
    if (!byId.has(call.call_id)) {
      byId.set(call.call_id, call);
    }
  }
  return [...byId.values()];
}

export interface PaletteSearchResults {
  calls: DashboardCallItem[];
  agents: DashboardAgentItem[];
  runs: RunSummary[];
}

export function searchTelemetryData(
  query: string,
  snapshot: RunDashboardSnapshot | null,
  runs: readonly RunSummary[],
  limitPerCategory = 8,
): PaletteSearchResults {
  const q = query.trim().toLowerCase();
  const allCalls = collectSnapshotCalls(snapshot);
  const allAgents = snapshot?.agents ?? [];

  if (!q) {
    return {
      calls: allCalls.slice(0, 5),
      agents: allAgents.slice(0, 5),
      runs: runs.slice(0, 5),
    };
  }

  const calls = allCalls
    .filter((call) => {
      const statusLabel = call.status.replace('_', ' ');
      return (
        call.call_id.toLowerCase().includes(q) ||
        (call.caller ?? '').toLowerCase().includes(q) ||
        (call.queue ?? '').toLowerCase().includes(q) ||
        call.status.toLowerCase().includes(q) ||
        statusLabel.toLowerCase().includes(q)
      );
    })
    .slice(0, limitPerCategory);

  const agents = allAgents
    .filter((agent) => {
      const statusLabel = agent.status.replace('_', ' ');
      return (
        agent.agent_id.toLowerCase().includes(q) ||
        (agent.name ?? '').toLowerCase().includes(q) ||
        agent.status.toLowerCase().includes(q) ||
        statusLabel.toLowerCase().includes(q)
      );
    })
    .slice(0, limitPerCategory);

  const matchedRuns = runs
    .filter((run) => {
      return (
        run.run_id.toLowerCase().includes(q) ||
        `${run.total_calls} calls`.toLowerCase().includes(q) ||
        `${run.event_count} events`.toLowerCase().includes(q)
      );
    })
    .slice(0, limitPerCategory);

  return { calls, agents, runs: matchedRuns };
}
