import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { CommandPalette } from '../src/components/CommandPalette';
import type {
  CallTimelineEvent,
  RunDashboardSnapshot,
  RunSummary,
} from '../src/types/dashboard';
import {
  searchTelemetryData,
  splitHighlightSegments,
} from '../src/utils/searchPalette';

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
    run_id: 'open_calls-1-mxle227y',
    total_calls: 2,
    event_count: 8,
    latest_occurred_at: '2026-01-15T23:54:13.696Z',
    last_received_at: '2026-01-15T23:54:14.000Z',
  },
  {
    run_id: 'baseline-1-mxle227y',
    total_calls: 15,
    event_count: 67,
    latest_occurred_at: '2026-01-15T23:53:00.000Z',
    last_received_at: '2026-01-15T23:53:01.000Z',
  },
];

const openCallsSnapshot: RunDashboardSnapshot = {
  run_id: 'open_calls-1-mxle227y',
  simulated_now: '2026-01-15T23:54:13.696Z',
  sla_target_seconds: 20,
  sla_alert_threshold_percent: 80,
  stats: {
    total_calls: 2,
    answered: 1,
    abandoned: 0,
    in_progress: 1,
    waiting: 1,
    avg_wait_seconds: 12.5,
    sla_percent: 100,
    agents: { available: 1, on_call: 1, break: 0, offline: 0 },
  },
  waiting_calls: [
    {
      call_id: 'open_calls-1-mxle227y-c4',
      caller: '+15550100003',
      queue: 'billing',
      status: 'waiting',
      agent_id: null,
      agent_name: null,
      queued_at: '2026-01-15T23:50:45.988Z',
      ringing_at: null,
      answered_at: null,
      ended_at: null,
      end_reason: null,
      wait_seconds: 206.6,
    },
  ],
  recent_calls: [
    {
      call_id: 'open_calls-1-mxle227y-c1',
      caller: '+15550100000',
      queue: 'support',
      status: 'in_progress',
      agent_id: 'open_calls-1-mxle227y-a1',
      agent_name: 'Agent 1',
      queued_at: '2026-01-15T23:50:00.000Z',
      ringing_at: '2026-01-15T23:50:11.000Z',
      answered_at: '2026-01-15T23:50:12.500Z',
      ended_at: null,
      end_reason: null,
      wait_seconds: 12.5,
    },
  ],
  agents: [
    {
      agent_id: 'open_calls-1-mxle227y-a1',
      name: 'Agent 1',
      status: 'on_call',
      status_at: '2026-01-15T23:50:12.501Z',
    },
    {
      agent_id: 'open_calls-1-mxle227y-a2',
      name: 'Agent 2',
      status: 'available',
      status_at: '2026-01-15T23:49:00.000Z',
    },
  ],
  sla_trend: [],
};

const baselineSnapshot: RunDashboardSnapshot = {
  ...openCallsSnapshot,
  run_id: 'baseline-1-mxle227y',
  stats: {
    ...openCallsSnapshot.stats,
    total_calls: 15,
    waiting: 0,
  },
  waiting_calls: [],
  recent_calls: [],
  agents: [],
};

const timelineEvents: CallTimelineEvent[] = [
  {
    event_id: 'e1',
    run_id: 'open_calls-1-mxle227y',
    type: 'call.queued',
    occurred_at: '2026-01-15T23:50:45.988Z',
    call_id: 'open_calls-1-mxle227y-c4',
    agent_id: null,
    payload: { data: { from: '+15550100003', queue: 'billing' } },
    created_at: '2026-01-15T23:50:46.000Z',
  },
];

describe('searchPalette helpers', () => {
  it('searches across calls, agents, and runs with status matching', () => {
    expect(
      searchTelemetryData('billing', openCallsSnapshot, sampleRuns).calls,
    ).toHaveLength(1);
    expect(
      searchTelemetryData('in progress', openCallsSnapshot, sampleRuns).calls,
    ).toHaveLength(1);
    expect(
      searchTelemetryData('Agent 2', openCallsSnapshot, sampleRuns).agents,
    ).toHaveLength(1);
    expect(
      searchTelemetryData('baseline', openCallsSnapshot, sampleRuns).runs,
    ).toHaveLength(1);
  });

  it('escapes regex special characters cleanly when highlighting', () => {
    const segments = splitHighlightSegments('+15550100003', '+1555');
    expect(segments).toEqual([
      { text: '+1555', match: true },
      { text: '0100003', match: false },
    ]);
  });
});

describe('CommandPalette keyboard shortcuts, states, and selection flows', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    window.history.replaceState({}, '', '/');
    vi.stubGlobal('EventSource', MockEventSource);
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/runs')) {
        return new Response(JSON.stringify({ runs: sampleRuns }), { status: 200 });
      }
      if (url.includes('/api/runs/open_calls-1-mxle227y/dashboard')) {
        return new Response(JSON.stringify(openCallsSnapshot), { status: 200 });
      }
      if (url.includes('/api/runs/baseline-1-mxle227y/dashboard')) {
        return new Response(JSON.stringify(baselineSnapshot), { status: 200 });
      }
      if (url.includes('/events')) {
        return new Response(JSON.stringify({ events: timelineEvents }), { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('opens with Cmd+K and Ctrl+K, ignores editable inputs, auto-focuses input, and cleans up listeners', async () => {
    const { unmount } = render(
      <div>
        <input data-testid="external-input" />
        <textarea data-testid="external-textarea" />
        <App />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByText('+15550100003')).toBeTruthy();
    });

    // Should NOT activate when typing inside unrelated input/textarea
    const extInput = screen.getByTestId('external-input');
    extInput.focus();
    fireEvent.keyDown(extInput, { key: 'k', metaKey: true });
    expect(screen.queryByRole('dialog', { name: 'Universal command palette' })).toBeNull();

    const extTextarea = screen.getByTestId('external-textarea');
    extTextarea.focus();
    fireEvent.keyDown(extTextarea, { key: 'k', ctrlKey: true });
    expect(screen.queryByRole('dialog', { name: 'Universal command palette' })).toBeNull();

    // Activate via Cmd+K on window
    extInput.blur();
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    const dialog = await screen.findByRole('dialog', { name: 'Universal command palette' });
    expect(dialog).toBeTruthy();

    const searchInput = screen.getByLabelText('Search calls, agents, or runs');
    await waitFor(() => {
      expect(document.activeElement).toBe(searchInput);
    });

    // Escape closes
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Universal command palette' })).toBeNull();

    // Activate via Ctrl+K on window
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByRole('dialog', { name: 'Universal command palette' })).toBeTruthy();

    // Unmount cleans up global keydown listener
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    unmount();
    expect(removeSpy).toHaveBeenCalledWith('keydown', expect.any(Function));
  });

  it('supports header search button, debounced search, highlighting, clear, Arrow/Enter navigation, and selection actions', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('+15550100003')).toBeTruthy();
    });

    const initialApiCalls = fetchMock.mock.calls.length;

    // Click header search button
    fireEvent.click(screen.getByRole('button', { name: 'Open search and command palette' }));
    const searchInput = screen.getByLabelText('Search calls, agents, or runs');

    // Type query to match billing call & verify debounce + zero unnecessary API requests
    fireEvent.change(searchInput, { target: { value: 'billing' } });

    await waitFor(() => {
      const marks = document.querySelectorAll('mark');
      expect(marks.length).toBeGreaterThan(0);
      expect(marks[0]?.textContent?.toLowerCase()).toBe('billing');
    });
    expect(fetchMock.mock.calls.length).toBe(initialApiCalls);

    // Enter selects highlighted call and opens CallTimelineDrawer
    fireEvent.keyDown(searchInput, { key: 'Enter' });
    await waitFor(() => {
      expect(
        screen.getByRole('dialog', { name: 'Event timeline for open_calls-1-mxle227y-c4' }),
      ).toBeTruthy();
    });
    fireEvent.keyDown(window, { key: 'Escape' });

    // Reopen, search for Agent 2, ArrowDown/Enter selects Agent and opens AgentDetailDrawer
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    const input2 = screen.getByLabelText('Search calls, agents, or runs');
    fireEvent.change(input2, { target: { value: 'Agent 2' } });
    await waitFor(() => {
      expect(screen.getByRole('option', { name: /Agent 2/i })).toBeTruthy();
    });
    fireEvent.keyDown(input2, { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Agent details for Agent 2' })).toBeTruthy();
    });
    fireEvent.keyDown(window, { key: 'Escape' });

    // Reopen, clear button resets query, ArrowDown moves selection to baseline run, Enter switches run
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    const input3 = screen.getByLabelText('Search calls, agents, or runs');
    fireEvent.change(input3, { target: { value: 'baseline' } });
    await waitFor(() => {
      expect(screen.getByRole('option', { name: /baseline-1-mxle227y/i })).toBeTruthy();
    });

    // Test Clear search button
    fireEvent.click(screen.getByLabelText('Clear search'));
    expect((input3 as HTMLInputElement).value).toBe('');

    // Search baseline again and use ArrowDown + ArrowUp + Enter
    fireEvent.change(input3, { target: { value: 'baseline' } });
    await waitFor(() => {
      expect(screen.getAllByRole('option')).toHaveLength(1);
    });
    fireEvent.keyDown(input3, { key: 'ArrowDown' });
    fireEvent.keyDown(input3, { key: 'ArrowUp' });
    fireEvent.keyDown(input3, { key: 'Enter' });

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some((c) =>
          String(c[0]).includes('/api/runs/baseline-1-mxle227y/dashboard'),
        ),
      ).toBe(true);
    });
  });

  it('renders loading, error with retry, offline warning, and empty states cleanly', async () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <CommandPalette
        open
        onClose={vi.fn()}
        snapshot={openCallsSnapshot}
        runs={sampleRuns}
        activeRunId="open_calls-1-mxle227y"
        loading
        error="Backend unavailable"
        onRetry={onRetry}
        onSelectCall={vi.fn()}
        onSelectAgent={vi.fn()}
        onSelectRun={vi.fn()}
        debounceMs={10}
      />,
    );

    expect(screen.getByLabelText('Searching')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Backend unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Offline event shows offline banner
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByRole('status').textContent).toContain('No network connection');

    // Empty search results state
    rerender(
      <CommandPalette
        open
        onClose={vi.fn()}
        snapshot={openCallsSnapshot}
        runs={sampleRuns}
        activeRunId="open_calls-1-mxle227y"
        loading={false}
        onSelectCall={vi.fn()}
        onSelectAgent={vi.fn()}
        onSelectRun={vi.fn()}
        debounceMs={10}
      />,
    );

    const input = screen.getByLabelText('Search calls, agents, or runs');
    fireEvent.change(input, { target: { value: 'zzz-nonexistent' } });
    await waitFor(() => {
      expect(screen.getByText(/No matching calls, agents, or runs/i)).toBeTruthy();
    });
  });
});
