import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { CallTimelineDrawer } from '../src/components/CallTimelineDrawer';
import { CommandPalette } from '../src/components/CommandPalette';
import {
  AgentListSkeleton,
  MetricCardSkeleton,
  SearchResultsSkeleton,
  Skeleton,
  TableSkeleton,
  TimelineSkeleton,
} from '../src/components/ui/Skeleton';
import type {
  CallTimelineEvent,
  DashboardCallItem,
  RunDashboardSnapshot,
  RunSummary,
} from '../src/types/dashboard';

class MockEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  readyState = MockEventSource.OPEN;
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  private listeners = new Map<string, Array<(event: MessageEvent<string>) => void>>();

  addEventListener(type: string, cb: (event: MessageEvent<string>) => void) {
    const arr = this.listeners.get(type) ?? [];
    arr.push(cb);
    this.listeners.set(type, arr);
  }
  close() {
    this.readyState = MockEventSource.CLOSED;
  }
}

const sampleRuns: RunSummary[] = [
  {
    run_id: 'run-skel-1',
    total_calls: 1,
    event_count: 3,
    latest_occurred_at: '2026-01-15T23:50:10.000Z',
    last_received_at: '2026-01-15T23:50:10.000Z',
  },
];

const sampleCall: DashboardCallItem = {
  call_id: 'run-skel-1-c1',
  caller: '+15550109999',
  queue: 'support',
  status: 'waiting',
  agent_id: null,
  agent_name: null,
  queued_at: '2026-01-15T23:50:00.000Z',
  ringing_at: null,
  answered_at: null,
  ended_at: null,
  end_reason: null,
  wait_seconds: 10,
};

const sampleSnapshot: RunDashboardSnapshot = {
  run_id: 'run-skel-1',
  simulated_now: '2026-01-15T23:50:10.000Z',
  sla_target_seconds: 20,
  sla_alert_threshold_percent: 80,
  stats: {
    total_calls: 1,
    answered: 0,
    abandoned: 0,
    in_progress: 0,
    waiting: 1,
    avg_wait_seconds: 0,
    sla_percent: 0,
    agents: { available: 1, on_call: 0, break: 0, offline: 0 },
  },
  waiting_calls: [sampleCall],
  recent_calls: [sampleCall],
  agents: [
    {
      agent_id: 'a1',
      name: 'Agent 1',
      status: 'available',
      status_at: '2026-01-15T23:49:00.000Z',
    },
  ],
  sla_trend: [],
};

const sampleTimeline: CallTimelineEvent[] = [
  {
    event_id: 'e1',
    run_id: 'run-skel-1',
    type: 'call.queued',
    occurred_at: '2026-01-15T23:50:00.000Z',
    call_id: 'run-skel-1-c1',
    agent_id: null,
    payload: { data: { from: '+15550109999', queue: 'support' } },
    created_at: '2026-01-15T23:50:01.000Z',
  },
];

describe('Reusable skeleton primitives', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders Skeleton, MetricCardSkeleton, TableSkeleton, AgentListSkeleton, TimelineSkeleton, and SearchResultsSkeleton', () => {
    const { container } = render(
      <div>
        <Skeleton className="h-4 w-10" />
        <MetricCardSkeleton />
        <TableSkeleton rows={3} showFilterBar />
        <AgentListSkeleton rows={2} />
        <TimelineSkeleton events={2} />
        <SearchResultsSkeleton rows={2} />
      </div>,
    );

    expect(screen.getByLabelText('Loading call event timeline')).toBeTruthy();
    expect(screen.getByLabelText('Loading search results')).toBeTruthy();
    expect(container.querySelectorAll('[aria-hidden="true"]').length).toBeGreaterThan(10);
  });
});

describe('Dashboard initial loading, background refresh, empty results, and API failures', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/');
    vi.stubGlobal('EventSource', MockEventSource);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows DashboardSkeleton on initial load and keeps existing data visible during background refresh', async () => {
    let resolveRuns!: (val: Response) => void;
    let resolveDashboard!: (val: Response) => void;
    let callPhase = 0;

    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/runs')) {
        if (callPhase === 0) {
          return new Promise<Response>((r) => {
            resolveRuns = r;
          });
        }
        return Promise.resolve(new Response(JSON.stringify({ runs: sampleRuns }), { status: 200 }));
      }
      if (url.includes('/api/runs/run-skel-1/dashboard')) {
        if (callPhase === 1) {
          return new Promise<Response>((r) => {
            resolveDashboard = r;
          });
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ...sampleSnapshot,
              stats: { ...sampleSnapshot.stats, total_calls: 9 },
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response('Not found', { status: 404 }));
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);

    // 1. Initial load shows structured DashboardSkeleton
    expect(screen.getByLabelText('Loading dashboard telemetry')).toBeTruthy();

    // Resolve initial load
    callPhase = 2;
    resolveRuns(new Response(JSON.stringify({ runs: sampleRuns }), { status: 200 }));

    await waitFor(() => {
      expect(screen.queryByLabelText('Loading dashboard telemetry')).toBeNull();
      expect(screen.getAllByText('+15550109999').length).toBeGreaterThan(0);
    });

    // 2. Trigger background refresh — existing data stays visible (no DashboardSkeleton!)
    callPhase = 1;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/runs/run-skel-1/dashboard'),
        expect.anything(),
      );
    });
    expect(screen.queryByLabelText('Loading dashboard telemetry')).toBeNull();
    expect(screen.getAllByText('+15550109999').length).toBeGreaterThan(0);

    // Resolve background refresh
    resolveDashboard(
      new Response(
        JSON.stringify({
          ...sampleSnapshot,
          stats: { ...sampleSnapshot.stats, total_calls: 42 },
        }),
        { status: 200 },
      ),
    );

    await waitFor(() => {
      expect(screen.getByText('42')).toBeTruthy();
    });
  });

  it('shows empty state when API returns zero runs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ runs: [] }), { status: 200 })),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.queryByLabelText('Loading dashboard telemetry')).toBeNull();
      expect(screen.getByText('Awaiting simulator telemetry')).toBeTruthy();
    });

    // RunSelector shows empty state when opened
    fireEvent.click(screen.getByRole('button', { name: /No runs/i }));
    expect(screen.getByText('No runs ingested yet')).toBeTruthy();
  });

  it('shows error state with Retry on initial failure and recovers cleanly', async () => {
    let shouldFail = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (shouldFail) {
          return new Response(JSON.stringify({ message: 'PostgreSQL offline' }), {
            status: 503,
          });
        }
        if (url.endsWith('/api/runs')) {
          return new Response(JSON.stringify({ runs: sampleRuns }), { status: 200 });
        }
        return new Response(JSON.stringify(sampleSnapshot), { status: 200 });
      }),
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('PostgreSQL offline');
      expect(screen.getByText('Unable to load dashboard telemetry')).toBeTruthy();
    });

    shouldFail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry Connection' }));

    await waitFor(() => {
      expect(screen.getAllByText('+15550109999').length).toBeGreaterThan(0);
    });
  });

  it('renders TimelineSkeleton, error Retry, and SearchResultsSkeleton in drawer and palette', async () => {
    let failTimeline = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        if (failTimeline) {
          return new Response(JSON.stringify({ message: 'Timeline fetch failed' }), {
            status: 500,
          });
        }
        return new Response(JSON.stringify({ events: sampleTimeline }), { status: 200 });
      }),
    );

    render(
      <>
        <CallTimelineDrawer
          runId="run-skel-1"
          call={sampleCall}
          isPreviewMode={false}
          onClose={vi.fn()}
        />
        <CommandPalette
          open
          onClose={vi.fn()}
          snapshot={null}
          runs={[]}
          activeRunId={null}
          loading
          onSelectCall={vi.fn()}
          onSelectAgent={vi.fn()}
          onSelectRun={vi.fn()}
        />
      </>,
    );

    expect(screen.getByLabelText('Loading call event timeline')).toBeTruthy();
    expect(screen.getByLabelText('Loading search results')).toBeTruthy();

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Timeline fetch failed');
    });

    failTimeline = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(screen.getByText('call.queued')).toBeTruthy();
    });
  });
});
