import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDashboardStream } from '../src/hooks/useDashboardStream';
import type { RunDashboardSnapshot, RunSummary } from '../src/types/dashboard';

class MockEventSource {
  static instances: MockEventSource[] = [];
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;

  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSED = 2;

  readyState = MockEventSource.CONNECTING;
  url: string;
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;
  private listeners = new Map<string, Array<(event: MessageEvent<string>) => void>>();

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: (event: MessageEvent<string>) => void) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  emitOpen() {
    this.readyState = MockEventSource.OPEN;
    this.onopen?.(new Event('open'));
  }

  emitEvent(type: string, data: unknown) {
    const msg = new MessageEvent(type, { data: JSON.stringify(data) });
    for (const cb of this.listeners.get(type) ?? []) {
      cb(msg);
    }
  }

  emitError(nextReadyState = MockEventSource.CONNECTING) {
    this.readyState = nextReadyState;
    this.onerror?.(new Event('error'));
  }

  close() {
    this.closed = true;
    this.readyState = MockEventSource.CLOSED;
  }
}

function makeSnapshot(runId: string, totalCalls: number, waiting = 0): RunDashboardSnapshot {
  return {
    run_id: runId,
    simulated_now: '2026-01-15T23:50:10.000Z',
    sla_target_seconds: 20,
    sla_alert_threshold_percent: 80,
    stats: {
      total_calls: totalCalls,
      answered: totalCalls - waiting,
      abandoned: 0,
      in_progress: 0,
      waiting,
      avg_wait_seconds: 10,
      sla_percent: 100,
      agents: { available: 1, on_call: 0, break: 0, offline: 0 },
    },
    waiting_calls: [],
    recent_calls: [],
    agents: [],
    sla_trend: [],
  };
}

describe('useDashboardStream SSE lifecycle and recovery', () => {
  const runs: RunSummary[] = [
    {
      run_id: 'run-1',
      total_calls: 2,
      event_count: 8,
      latest_occurred_at: '2026-01-15T23:50:10.000Z',
      last_received_at: '2026-01-15T23:50:10.000Z',
    },
    {
      run_id: 'run-2',
      total_calls: 1,
      event_count: 4,
      latest_occurred_at: '2026-01-15T23:49:00.000Z',
      last_received_at: '2026-01-15T23:49:00.000Z',
    },
  ];

  let dashboardResponses: Record<string, RunDashboardSnapshot>;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    MockEventSource.instances = [];
    vi.stubGlobal('EventSource', MockEventSource);

    dashboardResponses = {
      'run-1': makeSnapshot('run-1', 2, 1),
      'run-2': makeSnapshot('run-2', 1, 0),
    };

    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/runs')) {
        return new Response(JSON.stringify({ runs }), { status: 200 });
      }
      if (url.includes('/api/runs/run-1/dashboard')) {
        return new Response(JSON.stringify(dashboardResponses['run-1']), { status: 200 });
      }
      if (url.includes('/api/runs/run-2/dashboard')) {
        return new Response(JSON.stringify(dashboardResponses['run-2']), { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    });

    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('connects EventSource, deduplicates identical snapshots, recovers from connection loss, and cleans up on run change & unmount', async () => {
    const { result, unmount } = renderHook(() => useDashboardStream(true));

    await waitFor(() => {
      expect(result.current.selectedRunId).toBe('run-1');
    });

    const run1Stream = MockEventSource.instances.find((i) =>
      i.url.includes('run_id=run-1'),
    )!;
    expect(run1Stream).toBeDefined();

    act(() => {
      run1Stream.emitOpen();
    });

    await waitFor(() => {
      expect(result.current.connectionState).toBe('live');
      expect(result.current.snapshot?.stats.total_calls).toBe(2);
    });

    // Sending an identical snapshot should preserve exact object reference (no duplicate UI update)
    const snapshotBeforeDup = result.current.snapshot;
    act(() => {
      run1Stream.emitEvent('snapshot', makeSnapshot('run-1', 2, 1));
    });
    expect(result.current.snapshot).toBe(snapshotBeforeDup);

    // Live update pushes new state without refresh
    act(() => {
      run1Stream.emitEvent('snapshot', makeSnapshot('run-1', 5, 2));
    });
    expect(result.current.snapshot?.stats.total_calls).toBe(5);

    // Simulate connection loss -> reconnecting state
    act(() => {
      run1Stream.emitError(MockEventSource.CONNECTING);
    });
    expect(result.current.connectionState).toBe('reconnecting');

    // Update backend snapshot while disconnected, then simulate reconnect onopen
    dashboardResponses['run-1'] = makeSnapshot('run-1', 7, 0);
    const fetchesBeforeReconnect = fetchMock.mock.calls.filter((c) =>
      String(c[0]).includes('/api/runs/run-1/dashboard'),
    ).length;

    act(() => {
      run1Stream.emitOpen();
    });

    await waitFor(() => {
      expect(result.current.connectionState).toBe('live');
      expect(result.current.snapshot?.stats.total_calls).toBe(7);
    });

    const fetchesAfterReconnect = fetchMock.mock.calls.filter((c) =>
      String(c[0]).includes('/api/runs/run-1/dashboard'),
    ).length;
    expect(fetchesAfterReconnect).toBe(fetchesBeforeReconnect + 1);

    // Switching runs closes the old EventSource cleanly and opens a new one for run-2
    act(() => {
      result.current.selectRun('run-2');
    });

    await waitFor(() => {
      expect(result.current.selectedRunId).toBe('run-2');
      expect(run1Stream.closed).toBe(true);
    });

    const run2Stream = MockEventSource.instances.find((i) =>
      i.url.includes('run_id=run-2'),
    )!;
    expect(run2Stream).toBeDefined();
    expect(run2Stream.closed).toBe(false);

    // Unmounting closes remaining EventSource connections
    unmount();
    expect(run2Stream.closed).toBe(true);
  });
});
