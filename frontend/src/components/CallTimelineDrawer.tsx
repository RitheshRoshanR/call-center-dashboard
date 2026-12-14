import { useEffect, useState } from 'react';
import { AlertCircle, Check, Copy, X } from 'lucide-react';
import { fetchCallTimeline } from '../api/dashboardApi';
import { PREVIEW_TIMELINE } from '../preview/sampleDashboard';
import type { CallTimelineEvent, DashboardCallItem } from '../types/dashboard';
import { formatIsoTimestamp, formatUtcTime, formatWaitSeconds } from '../utils/formatters';
import { CallStatusBadge } from './StatusBadge';
import { Badge, type BadgeTone } from './ui/Badge';
import { Button } from './ui/Button';
import { TimelineSkeleton } from './ui/Skeleton';

interface CallTimelineDrawerProps {
  runId: string | null;
  call: DashboardCallItem | null;
  isPreviewMode: boolean;
  onClose: () => void;
}

const EVENT_TONE: Record<string, BadgeTone> = {
  'call.queued': 'warning',
  'call.ringing': 'violet',
  'call.answered': 'info',
  'call.ended': 'success',
};

export function CallTimelineDrawer({
  runId,
  call,
  isPreviewMode,
  onClose,
}: CallTimelineDrawerProps) {
  const [events, setEvents] = useState<CallTimelineEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [retryToken, setRetryToken] = useState(0);

  useEffect(() => {
    if (!call) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [call, onClose]);

  useEffect(() => {
    if (!call || !runId) {
      setEvents([]);
      return;
    }

    if (isPreviewMode) {
      setEvents(PREVIEW_TIMELINE);
      setLoading(false);
      setError(null);
      return;
    }

    const abortController = new AbortController();
    setLoading(true);
    setError(null);

    fetchCallTimeline(runId, call.call_id, abortController.signal)
      .then((rows) => setEvents(rows))
      .catch((err) => {
        if (!abortController.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Failed to load call events');
        }
      })
      .finally(() => {
        if (!abortController.signal.aborted) setLoading(false);
      });

    return () => abortController.abort();
  }, [call, runId, isPreviewMode, retryToken]);

  if (!call) {
    return null;
  }

  const copyCallId = async () => {
    try {
      await navigator.clipboard.writeText(call.call_id);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard permissions error
    }
  };

  const milestones = [
    { label: 'Queued', at: call.queued_at },
    { label: 'Ringing', at: call.ringing_at },
    { label: 'Answered', at: call.answered_at },
    { label: 'Ended', at: call.ended_at },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Event timeline for ${call.call_id}`}
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-lg flex-col border-l border-white/10 bg-[#0E1117] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-white/[0.08] px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="truncate font-mono text-sm font-semibold text-zinc-100">
                {call.call_id}
              </h3>
              <CallStatusBadge status={call.status} />
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              {call.caller ?? 'Unknown caller'} · {call.queue ?? '—'} · Wait{' '}
              <span className="font-mono text-zinc-200">
                {formatWaitSeconds(call.wait_seconds)}
              </span>
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void copyCallId()}
              leftIcon={copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            >
              {copied ? 'Copied' : 'Copy ID'}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={onClose}
              aria-label="Close timeline"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Lifecycle milestones summary */}
        <div className="grid grid-cols-4 gap-2 border-b border-white/[0.06] bg-[#11141B] px-5 py-3">
          {milestones.map((m) => (
            <div key={m.label}>
              <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-zinc-500">
                {m.label}
              </div>
              <div className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-200">
                {m.at ? formatUtcTime(m.at).replace(' UTC', '') : '—'}
              </div>
            </div>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          <h4 className="mb-4 text-[11px] font-semibold uppercase tracking-[0.06em] text-zinc-400">
            Chronological Event Ledger
          </h4>

          {loading ? (
            <TimelineSkeleton events={3} />
          ) : error ? (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300"
            >
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                <span>{error}</span>
              </div>
              <Button
                variant="danger"
                size="sm"
                onClick={() => setRetryToken((t) => t + 1)}
              >
                Retry
              </Button>
            </div>
          ) : events.length === 0 ? (
            <div className="rounded-lg border border-dashed border-white/[0.08] p-6 text-center text-xs text-zinc-500">
              No persisted events found for this call.
            </div>
          ) : (
            <ol className="relative ml-2 space-y-4 border-l border-white/10 pl-5">
              {events.map((ev) => (
                <li key={ev.event_id} className="relative">
                  <span className="absolute -left-[25px] top-2 h-2.5 w-2.5 rounded-full border-2 border-[#0E1117] bg-sky-400" />
                  <div className="rounded-lg border border-white/[0.07] bg-[#11141B] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge tone={EVENT_TONE[ev.type] ?? 'neutral'}>
                        <span className="font-mono">{ev.type}</span>
                      </Badge>
                      <span className="font-mono text-[11px] tabular-nums text-zinc-400">
                        {formatIsoTimestamp(ev.occurred_at)}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-zinc-400">
                      <span className="font-mono">id: {ev.event_id}</span>
                      {ev.agent_id && (
                        <span className="font-mono text-sky-300">
                          agent: {ev.agent_id}
                        </span>
                      )}
                    </div>
                    <pre className="mt-2 overflow-x-auto rounded-md border border-white/[0.06] bg-[#090B10] p-2.5 font-mono text-[11px] text-zinc-300">
                      {JSON.stringify(ev.payload, null, 2)}
                    </pre>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}
