import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { RecentCallsPanel } from '../src/components/RecentCallsPanel';
import { RunSelector } from '../src/components/RunSelector';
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
  addEventListener() {}
  close() {
    this.readyState = MockEventSource.CLOSED;
  }
}

const sampleRuns: RunSummary[] = [
  {
    run_id: 'run-nav-1',
    total_calls: 2,
    event_count: 4,
    latest_occurred_at: '2026-01-15T23:50:10.000Z',
    last_received_at: '2026-01-15T23:50:10.000Z',
  },
  {
    run_id: 'run-nav-2',
    total_calls: 1,
    event_count: 2,
    latest_occurred_at: '2026-01-15T23:49:00.000Z',
    last_received_at: '2026-01-15T23:49:00.000Z',
  },
];

const snapshot1: RunDashboardSnapshot = {
  run_id: 'run-nav-1',
  simulated_now: '2026-01-15T23:50:10.000Z',
  sla_target_seconds: 20,
  sla_alert_threshold_percent: 80,
  stats: {
    total_calls: 2,
    answered: 1,
    abandoned: 0,
    in_progress: 1,
    waiting: 1,
    avg_wait_seconds: 5,
    sla_percent: 100,
    agents: { available: 0, on_call: 1, break: 0, offline: 0 },
  },
  waiting_calls: [
    {
      call_id: 'run-nav-1-c2',
      caller: '+15550100002',
      queue: 'support',
      status: 'ringing',
      agent_id: 'a1',
      agent_name: 'Agent 1',
      queued_at: '2026-01-15T23:50:05.000Z',
      ringing_at: '2026-01-15T23:50:09.000Z',
      answered_at: null,
      ended_at: null,
      end_reason: null,
      wait_seconds: 5,
    },
  ],
  recent_calls: [
    {
      call_id: 'run-nav-1-c1',
      caller: '+15550100001',
      queue: 'support',
      status: 'in_progress',
      agent_id: 'a1',
      agent_name: 'Agent 1',
      queued_at: '2026-01-15T23:50:00.000Z',
      ringing_at: null,
      answered_at: '2026-01-15T23:50:05.000Z',
      ended_at: null,
      end_reason: null,
      wait_seconds: 5,
    },
    {
      call_id: 'run-nav-1-c2',
      caller: '+15550100002',
      queue: 'support',
      status: 'ringing',
      agent_id: 'a1',
      agent_name: 'Agent 1',
      queued_at: '2026-01-15T23:50:05.000Z',
      ringing_at: '2026-01-15T23:50:09.000Z',
      answered_at: null,
      ended_at: null,
      end_reason: null,
      wait_seconds: 5,
    },
  ],
  agents: [
    {
      agent_id: 'a1',
      name: 'Agent 1',
      status: 'on_call',
      status_at: '2026-01-15T23:50:05.001Z',
    },
  ],
  sla_trend: [],
};

const snapshot2: RunDashboardSnapshot = {
  ...snapshot1,
  run_id: 'run-nav-2',
  waiting_calls: [],
  recent_calls: [],
  agents: [],
};

const run1Events: CallTimelineEvent[] = [
  {
    event_id: 'e-act-2',
    run_id: 'run-nav-1',
    type: 'agent.status_changed',
    occurred_at: '2026-01-15T23:50:05.001Z',
    call_id: null,
    agent_id: 'a1',
    payload: { data: { status: 'on_call', name: 'Agent 1' } },
    created_at: '2026-01-15T23:50:05.100Z',
  },
  {
    event_id: 'e-act-1',
    run_id: 'run-nav-1',
    type: 'call.answered',
    occurred_at: '2026-01-15T23:50:05.000Z',
    call_id: 'run-nav-1-c1',
    agent_id: 'a1',
    payload: {},
    created_at: '2026-01-15T23:50:05.050Z',
  },
];

describe('Minimal Overview | Activity tabs, URL sync, and filter fixes', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', MockEventSource);
    window.history.replaceState({}, '', '/');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/runs')) {
          return new Response(JSON.stringify({ runs: sampleRuns }), { status: 200 });
        }
        if (url.includes('/api/runs/run-nav-1/dashboard')) {
          return new Response(JSON.stringify(snapshot1), { status: 200 });
        }
        if (url.includes('/api/runs/run-nav-2/dashboard')) {
          return new Response(JSON.stringify(snapshot2), { status: 200 });
        }
        if (url.includes('/api/runs/run-nav-1/events')) {
          return new Response(JSON.stringify({ events: run1Events }), { status: 200 });
        }
        if (url.includes('/api/runs/run-nav-2/events')) {
          return new Response(JSON.stringify({ events: [] }), { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('navigates between Overview and Activity tabs while preserving selected run and syncing URL/popstate', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Service-Level Monitoring')).toBeTruthy();
      expect(screen.getByText(/on \+15550100001/i)).toBeTruthy();
    });

    // URL updated with selected run
    expect(window.location.search).toContain('run=run-nav-1');

    // Switch to Activity tab
    fireEvent.click(screen.getByRole('button', { name: 'Activity' }));

    await waitFor(() => {
      expect(screen.getByText('Run Event Stream')).toBeTruthy();
      expect(screen.getByText('e-act-2')).toBeTruthy();
      expect(screen.getByText('e-act-1')).toBeTruthy();
    });

    // URL includes tab=activity and preserves run=run-nav-1
    expect(window.location.search).toContain('tab=activity');
    expect(window.location.search).toContain('run=run-nav-1');

    // Simulate browser Back to Overview
    window.history.replaceState({}, '', '/?run=run-nav-1');
    fireEvent(window, new PopStateEvent('popstate'));

    await waitFor(() => {
      expect(screen.getByText('Service-Level Monitoring')).toBeTruthy();
    });

    // Simulate browser Forward / bookmark direct load of Activity on run-nav-2
    window.history.replaceState({}, '', '/?run=run-nav-2&tab=activity');
    fireEvent(window, new PopStateEvent('popstate'));

    await waitFor(() => {
      expect(screen.getByText('No persisted events for this run yet')).toBeTruthy();
    });
  });

  it('filters Ringing calls cleanly in RecentCallsPanel', () => {
    const calls: DashboardCallItem[] = snapshot1.recent_calls;
    render(<RecentCallsPanel calls={calls} onSelectCall={vi.fn()} />);

    const ringingTab = screen.getByRole('tab', { name: /Ringing/i });
    expect(ringingTab.textContent).toContain('1');

    fireEvent.click(ringingTab);
    expect(screen.getByText('+15550100002')).toBeTruthy();
    expect(screen.queryByText('+15550100001')).toBeNull();
  });

  it('displays clearError alert in RunSelector when onClearOldRuns rejects', async () => {
    const onClearOldRuns = vi.fn().mockRejectedValue(
      new Error('Administrative run deletion is disabled unless ADMIN_API_TOKEN is configured'),
    );

    render(
      <RunSelector
        runs={sampleRuns}
        selectedRunId="run-nav-1"
        onSelectRun={vi.fn()}
        onClearOldRuns={onClearOldRuns}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /run-nav-1/i }));
    fireEvent.click(screen.getByRole('button', { name: /Clear older/i }));
    fireEvent.click(screen.getByRole('button', { name: /Keep current only/i }));

    await waitFor(() => {
      expect(
        screen.getByText(
          /Administrative run deletion is disabled unless ADMIN_API_TOKEN is configured/i,
        ),
      ).toBeTruthy();
    });
  });
});
