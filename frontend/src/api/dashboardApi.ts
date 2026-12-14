import type {
  CallTimelineEvent,
  RunDashboardSnapshot,
  RunSummary,
} from '../types/dashboard';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal,
  });

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const errBody = (await response.json()) as { message?: string };
      if (errBody?.message) {
        message = errBody.message;
      }
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(message);
  }

  return (await response.json()) as T;
}

export async function fetchRuns(signal?: AbortSignal): Promise<RunSummary[]> {
  const data = await fetchJson<{ runs: RunSummary[] }>(apiUrl('/api/runs'), signal);
  return data.runs;
}

export async function clearOldRuns(keepRunId?: string): Promise<{ deleted_events: number }> {
  const query = keepRunId ? `?keep=${encodeURIComponent(keepRunId)}` : '';
  const response = await fetch(apiUrl(`/api/runs${query}`), {
    method: 'DELETE',
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    let message = `Failed to clear runs (${response.status})`;
    try {
      const errBody = (await response.json()) as { message?: string };
      if (errBody?.message) {
        message = errBody.message;
      }
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(message);
  }
  return (await response.json()) as { deleted_events: number };
}

export async function fetchRunDashboard(
  runId: string,
  signal?: AbortSignal,
): Promise<RunDashboardSnapshot> {
  return fetchJson<RunDashboardSnapshot>(
    apiUrl(`/api/runs/${encodeURIComponent(runId)}/dashboard`),
    signal,
  );
}

export async function fetchCallTimeline(
  runId: string,
  callId: string,
  signal?: AbortSignal,
): Promise<CallTimelineEvent[]> {
  const data = await fetchJson<{ events: CallTimelineEvent[] }>(
    apiUrl(`/api/runs/${encodeURIComponent(runId)}/calls/${encodeURIComponent(callId)}/events`),
    signal,
  );
  return data.events;
}

export async function fetchRunEvents(
  runId: string,
  limit = 100,
  signal?: AbortSignal,
): Promise<CallTimelineEvent[]> {
  const data = await fetchJson<{ events: CallTimelineEvent[] }>(
    apiUrl(`/api/runs/${encodeURIComponent(runId)}/events?limit=${limit}`),
    signal,
  );
  return data.events;
}

export function getStreamUrl(runId?: string): string {
  if (!runId) {
    return apiUrl('/api/stream');
  }
  return apiUrl(`/api/stream?run_id=${encodeURIComponent(runId)}`);
}
