import { useEffect, useMemo, useState } from 'react';
import { Activity, AlertCircle } from 'lucide-react';
import { fetchRunEvents } from '../api/dashboardApi';
import { PREVIEW_TIMELINE } from '../preview/sampleDashboard';
import type { CallTimelineEvent } from '../types/dashboard';
import { formatIsoTimestamp } from '../utils/formatters';
import { Badge, type BadgeTone } from './ui/Badge';
import { Button } from './ui/Button';
import { Panel, PanelBody, PanelHeader } from './ui/Panel';
import { SearchInput } from './ui/SearchInput';
import { SegmentedControl } from './ui/SegmentedControl';
import { TableSkeleton } from './ui/Skeleton';

interface ActivityStreamPanelProps {
  runId: string;
  snapshotRevision: number;
  isPreviewMode: boolean;
  onSelectCallId?: (callId: string) => void;
  onSelectAgentId?: (agentId: string) => void;
}

type EventKindFilter = 'all' | 'call' | 'agent';

const EVENT_TONE: Record<string, BadgeTone> = {
  'call.queued': 'warning',
  'call.ringing': 'violet',
  'call.answered': 'info',
  'call.ended': 'success',
  'agent.status_changed': 'neutral',
};

function summarizePayload(ev: CallTimelineEvent): string {
  const data =
    ev.payload.data && typeof ev.payload.data === 'object' && !Array.isArray(ev.payload.data)
      ? (ev.payload.data as Record<string, unknown>)
      : null;

  if (!data) return '—';

  const parts: string[] = [];
  if (typeof data.from === 'string') parts.push(`from ${data.from}`);
  if (typeof data.queue === 'string') parts.push(`queue ${data.queue}`);
  if (typeof data.reason === 'string') parts.push(`reason ${data.reason}`);
  if (typeof data.status === 'string') parts.push(`status → ${data.status}`);
  if (typeof data.name === 'string') parts.push(data.name);

  return parts.length > 0 ? parts.join(' · ') : '—';
}

export function ActivityStreamPanel({
  runId,
  snapshotRevision,
  isPreviewMode,
  onSelectCallId,
  onSelectAgentId,
}: ActivityStreamPanelProps) {
  const [events, setEvents] = useState<CallTimelineEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kindFilter, setKindFilter] = useState<EventKindFilter>('all');
  const [query, setQuery] = useState('');
  const [retryToken, setRetryToken] = useState(0);

  useEffect(() => {
    setEvents([]);
    setError(null);
  }, [runId]);

  useEffect(() => {
    if (isPreviewMode) {
      setEvents([...PREVIEW_TIMELINE].reverse());
      setLoading(false);
      setError(null);
      return;
    }

    const abortController = new AbortController();
    setLoading(true);
    setError(null);

    fetchRunEvents(runId, 100, abortController.signal)
      .then((rows) => {
        if (!abortController.signal.aborted) {
          setEvents(rows);
        }
      })
      .catch((err) => {
        if (!abortController.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Failed to load activity stream');
        }
      })
      .finally(() => {
        if (!abortController.signal.aborted) {
          setLoading(false);
        }
      });

    return () => abortController.abort();
  }, [runId, snapshotRevision, isPreviewMode, retryToken]);

  const counts = useMemo(() => {
    let callCount = 0;
    let agentCount = 0;
    for (const ev of events) {
      if (ev.type.startsWith('call.')) callCount++;
      else if (ev.type.startsWith('agent.')) agentCount++;
    }
    return { all: events.length, call: callCount, agent: agentCount };
  }, [events]);

  const normalizedQuery = query.trim().toLowerCase();
  const filteredEvents = useMemo(
    () =>
      events.filter((ev) => {
        if (kindFilter === 'call' && !ev.type.startsWith('call.')) return false;
        if (kindFilter === 'agent' && !ev.type.startsWith('agent.')) return false;
        if (!normalizedQuery) return true;
        return (
          ev.event_id.toLowerCase().includes(normalizedQuery) ||
          ev.type.toLowerCase().includes(normalizedQuery) ||
          (ev.call_id ?? '').toLowerCase().includes(normalizedQuery) ||
          (ev.agent_id ?? '').toLowerCase().includes(normalizedQuery) ||
          summarizePayload(ev).toLowerCase().includes(normalizedQuery)
        );
      }),
    [events, kindFilter, normalizedQuery],
  );

  if (loading && events.length === 0) {
    return <TableSkeleton rows={6} showFilterBar />;
  }

  return (
    <Panel>
      <PanelHeader
        title="Run Event Stream"
        subtitle={`Latest ${events.length} persisted events ordered by occurred_at DESC`}
        actions={
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="Filter event, call ID, agent..."
            aria-label="Filter activity events"
            className="w-full sm:w-60"
          />
        }
      />

      <div className="border-b border-white/[0.06] px-5 py-2.5">
        <SegmentedControl
          ariaLabel="Filter event stream by entity"
          value={kindFilter}
          onChange={setKindFilter}
          options={[
            { value: 'all', label: 'All Events', count: counts.all },
            { value: 'call', label: 'Calls', count: counts.call },
            { value: 'agent', label: 'Agents', count: counts.agent },
          ]}
        />
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 border-b border-rose-500/25 bg-rose-500/10 px-5 py-2.5 text-xs text-rose-200"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
          <Button variant="danger" size="sm" onClick={() => setRetryToken((t) => t + 1)}>
            Retry
          </Button>
        </div>
      )}

      <PanelBody className="p-0">
        {filteredEvents.length === 0 ? (
          <div className="m-5 flex h-48 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-white/[0.08] text-xs text-zinc-500">
            <Activity className="h-4 w-4 text-zinc-600" />
            <span>
              {events.length === 0
                ? 'No persisted events for this run yet'
                : 'No events match the current filter'}
            </span>
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[60vh] overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-white/[0.06] bg-[#11141B]">
                <tr className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-500">
                  <th className="py-2.5 pl-5 pr-3">Occurred At</th>
                  <th className="py-2.5 pr-3">Event Type</th>
                  <th className="py-2.5 pr-3">Entity Ref</th>
                  <th className="hidden py-2.5 pr-3 md:table-cell">Details</th>
                  <th className="py-2.5 pl-3 pr-5 text-right">Event ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {filteredEvents.map((ev) => (
                  <tr
                    key={ev.event_id}
                    className="transition-colors hover:bg-white/[0.025]"
                  >
                    <td className="py-2.5 pl-5 pr-3 font-mono text-[11px] tabular-nums text-zinc-300 whitespace-nowrap">
                      {formatIsoTimestamp(ev.occurred_at)}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <Badge tone={EVENT_TONE[ev.type] ?? 'neutral'}>
                        <span className="font-mono">{ev.type}</span>
                      </Badge>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px]">
                      <div className="flex flex-wrap items-center gap-2">
                        {ev.call_id && (
                          <button
                            type="button"
                            onClick={() => onSelectCallId?.(ev.call_id!)}
                            className="text-sky-300 underline decoration-sky-500/30 underline-offset-2 hover:text-sky-200 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-400"
                          >
                            {ev.call_id}
                          </button>
                        )}
                        {ev.agent_id && (
                          <button
                            type="button"
                            onClick={() => onSelectAgentId?.(ev.agent_id!)}
                            className="text-zinc-300 underline decoration-white/20 underline-offset-2 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-400"
                          >
                            {ev.agent_id}
                          </button>
                        )}
                        {!ev.call_id && !ev.agent_id && (
                          <span className="text-zinc-500">—</span>
                        )}
                      </div>
                    </td>
                    <td className="hidden py-2.5 pr-3 text-zinc-400 md:table-cell">
                      {summarizePayload(ev)}
                    </td>
                    <td className="py-2.5 pl-3 pr-5 text-right font-mono text-[11px] text-zinc-500 whitespace-nowrap">
                      {ev.event_id}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </PanelBody>
    </Panel>
  );
}
