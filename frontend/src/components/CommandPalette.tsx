import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CornerDownLeft,
  Layers,
  Loader2,
  Phone,
  Search,
  User,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  DashboardAgentItem,
  DashboardCallItem,
  RunDashboardSnapshot,
  RunSummary,
} from '../types/dashboard';
import { formatUtcTime, formatWaitSeconds } from '../utils/formatters';
import {
  searchTelemetryData,
  splitHighlightSegments,
  type PaletteSearchResults,
} from '../utils/searchPalette';
import { AgentStatusBadge, CallStatusBadge } from './StatusBadge';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { SearchResultsSkeleton } from './ui/Skeleton';

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  snapshot: RunDashboardSnapshot | null;
  runs: RunSummary[];
  activeRunId: string | null;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onSelectCall: (call: DashboardCallItem) => void;
  onSelectAgent: (agent: DashboardAgentItem) => void;
  onSelectRun: (run: RunSummary) => void;
  debounceMs?: number;
}

type PaletteEntry =
  | { kind: 'call'; key: string; item: DashboardCallItem }
  | { kind: 'agent'; key: string; item: DashboardAgentItem }
  | { kind: 'run'; key: string; item: RunSummary };

function flattenPaletteResults(results: PaletteSearchResults): PaletteEntry[] {
  const list: PaletteEntry[] = [];
  for (const call of results.calls) {
    list.push({ kind: 'call', key: `call:${call.call_id}`, item: call });
  }
  for (const agent of results.agents) {
    list.push({ kind: 'agent', key: `agent:${agent.agent_id}`, item: agent });
  }
  for (const run of results.runs) {
    list.push({ kind: 'run', key: `run:${run.run_id}`, item: run });
  }
  return list;
}

function HighlightText({ text, query }: { text: string; query: string }) {
  const segments = splitHighlightSegments(text, query);
  return (
    <>
      {segments.map((seg, idx) =>
        seg.match ? (
          <mark
            key={idx}
            className="rounded-xs bg-sky-500/25 px-0.5 text-sky-200"
          >
            {seg.text}
          </mark>
        ) : (
          <span key={idx}>{seg.text}</span>
        ),
      )}
    </>
  );
}

export function CommandPalette({
  open,
  onClose,
  snapshot,
  runs,
  activeRunId,
  loading = false,
  error = null,
  onRetry,
  onSelectCall,
  onSelectAgent,
  onSelectRun,
  debounceMs = 150,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [isDebouncing, setIsDebouncing] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  const inputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Auto-focus search input when opened and restore focus when closed
  useEffect(() => {
    if (open) {
      previousFocusRef.current = document.activeElement as HTMLElement | null;
      setQuery('');
      setDebouncedQuery('');
      setIsDebouncing(false);
      setActiveIndex(0);
      const id = requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
      return () => cancelAnimationFrame(id);
    }

    previousFocusRef.current?.focus?.();
    previousFocusRef.current = null;
  }, [open]);

  // Debounce search query
  useEffect(() => {
    if (!open) return;

    if (query === debouncedQuery) {
      setIsDebouncing(false);
      return;
    }

    setIsDebouncing(true);
    const timer = setTimeout(() => {
      setDebouncedQuery(query);
      setIsDebouncing(false);
      setActiveIndex(0);
    }, debounceMs);

    return () => clearTimeout(timer);
  }, [query, debouncedQuery, open, debounceMs]);

  const results = useMemo(
    () => searchTelemetryData(debouncedQuery, snapshot, runs),
    [debouncedQuery, snapshot, runs],
  );

  const flatEntries = useMemo<PaletteEntry[]>(
    () => flattenPaletteResults(results),
    [results],
  );

  useEffect(() => {
    if (activeIndex >= flatEntries.length) {
      setActiveIndex(0);
    }
  }, [activeIndex, flatEntries.length]);

  useEffect(() => {
    itemRefs.current[activeIndex]?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex]);

  const selectEntry = (entry: PaletteEntry) => {
    onClose();
    if (entry.kind === 'call') {
      onSelectCall(entry.item);
    } else if (entry.kind === 'agent') {
      onSelectAgent(entry.item);
    } else {
      onSelectRun(entry.item);
    }
  };

  if (!open) {
    return null;
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (flatEntries.length > 0) {
        setActiveIndex((prev) => (prev + 1) % flatEntries.length);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (flatEntries.length > 0) {
        setActiveIndex((prev) => (prev - 1 + flatEntries.length) % flatEntries.length);
      }
      return;
    }

    if (e.key === 'Enter') {
      const currentEntries = isDebouncing
        ? flattenPaletteResults(searchTelemetryData(query, snapshot, runs))
        : flatEntries;
      const targetIdx = isDebouncing ? 0 : activeIndex;
      const selected = currentEntries[targetIdx];
      if (selected) {
        e.preventDefault();
        selectEntry(selected);
      }
    }
  };

  const showSpinner = loading || isDebouncing;
  let runningIndex = 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Universal command palette"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-3 pt-[8vh] backdrop-blur-xs sm:px-4 sm:pt-[14vh]"
      onClick={onClose}
      onKeyDown={handleKeyDown}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-xl border border-white/14 bg-[#11141B] shadow-[0_24px_64px_rgba(0,0,0,0.85)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search header */}
        <div className="flex items-center gap-2.5 border-b border-white/[0.08] px-3.5 py-3">
          {showSpinner ? (
            <Loader2
              aria-label="Searching"
              className="h-4 w-4 shrink-0 animate-spin text-sky-400"
            />
          ) : (
            <Search aria-hidden="true" className="h-4 w-4 shrink-0 text-zinc-400" />
          )}

          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search calls, agents, or runs..."
            aria-label="Search calls, agents, or runs"
            aria-activedescendant={
              flatEntries[activeIndex]
                ? `palette-item-${flatEntries[activeIndex].key}`
                : undefined
            }
            className="w-full bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />

          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setDebouncedQuery('');
                setIsDebouncing(false);
                setActiveIndex(0);
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="rounded-md p-1 text-zinc-400 transition-colors hover:bg-white/10 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}

          <kbd className="hidden shrink-0 rounded border border-white/12 bg-[#0B0D13] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 sm:inline-block">
            ESC
          </kbd>
        </div>

        {/* Network / Error status banners */}
        {!isOnline && (
          <div
            role="status"
            className="flex items-center gap-2 border-b border-amber-500/25 bg-amber-500/10 px-4 py-2 text-xs text-amber-200"
          >
            <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>No network connection — searching cached telemetry only.</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 border-b border-rose-500/25 bg-rose-500/10 px-4 py-2 text-xs text-rose-200"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
            {onRetry && (
              <Button variant="danger" size="sm" onClick={onRetry} className="h-7 px-2">
                Retry
              </Button>
            )}
          </div>
        )}

        {/* Categorized results */}
        <div
          role="listbox"
          aria-label="Search results"
          className="max-h-[55vh] overflow-y-auto p-2 space-y-3"
        >
          {loading && flatEntries.length === 0 ? (
            <SearchResultsSkeleton rows={5} />
          ) : flatEntries.length === 0 ? (
            <div className="py-12 text-center text-xs text-zinc-500">
              {showSpinner
                ? 'Searching telemetry...'
                : debouncedQuery
                  ? `No matching calls, agents, or runs for "${debouncedQuery}"`
                  : 'No calls, agents, or runs available yet'}
            </div>
          ) : (
            <>
              {results.calls.length > 0 && (
                <div>
                  <div className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.07em] text-zinc-500">
                    Calls ({results.calls.length})
                  </div>
                  <div className="space-y-0.5">
                    {results.calls.map((call) => {
                      const idx = runningIndex++;
                      const isActive = idx === activeIndex;
                      const entryKey = `call:${call.call_id}`;
                      return (
                        <button
                          key={entryKey}
                          id={`palette-item-${entryKey}`}
                          ref={(el) => {
                            itemRefs.current[idx] = el;
                          }}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() =>
                            selectEntry({ kind: 'call', key: entryKey, item: call })
                          }
                          className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                            isActive
                              ? 'bg-sky-500/15 text-zinc-50'
                              : 'text-zinc-300 hover:bg-white/[0.04]'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <Phone className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                            <div className="min-w-0">
                              <div className="truncate font-mono font-medium">
                                <HighlightText
                                  text={call.caller ?? call.call_id}
                                  query={debouncedQuery}
                                />
                              </div>
                              <div className="truncate font-mono text-[10px] text-zinc-500">
                                <HighlightText text={call.call_id} query={debouncedQuery} />
                                {call.queue && (
                                  <>
                                    {' · '}
                                    <HighlightText text={call.queue} query={debouncedQuery} />
                                  </>
                                )}
                                {' · '}
                                wait {formatWaitSeconds(call.wait_seconds)}
                              </div>
                            </div>
                          </div>
                          <CallStatusBadge status={call.status} />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {results.agents.length > 0 && (
                <div>
                  <div className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.07em] text-zinc-500">
                    Agents ({results.agents.length})
                  </div>
                  <div className="space-y-0.5">
                    {results.agents.map((agent) => {
                      const idx = runningIndex++;
                      const isActive = idx === activeIndex;
                      const entryKey = `agent:${agent.agent_id}`;
                      return (
                        <button
                          key={entryKey}
                          id={`palette-item-${entryKey}`}
                          ref={(el) => {
                            itemRefs.current[idx] = el;
                          }}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() =>
                            selectEntry({ kind: 'agent', key: entryKey, item: agent })
                          }
                          className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                            isActive
                              ? 'bg-sky-500/15 text-zinc-50'
                              : 'text-zinc-300 hover:bg-white/[0.04]'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <User className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                            <div className="min-w-0">
                              <div className="truncate font-medium">
                                <HighlightText
                                  text={agent.name ?? agent.agent_id}
                                  query={debouncedQuery}
                                />
                              </div>
                              <div className="truncate font-mono text-[10px] text-zinc-500">
                                <HighlightText
                                  text={agent.agent_id}
                                  query={debouncedQuery}
                                />
                                {' · '}
                                {formatUtcTime(agent.status_at)}
                              </div>
                            </div>
                          </div>
                          <AgentStatusBadge status={agent.status} />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {results.runs.length > 0 && (
                <div>
                  <div className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.07em] text-zinc-500">
                    Runs ({results.runs.length})
                  </div>
                  <div className="space-y-0.5">
                    {results.runs.map((run) => {
                      const idx = runningIndex++;
                      const isActive = idx === activeIndex;
                      const isCurrentRun = run.run_id === activeRunId;
                      const entryKey = `run:${run.run_id}`;
                      return (
                        <button
                          key={entryKey}
                          id={`palette-item-${entryKey}`}
                          ref={(el) => {
                            itemRefs.current[idx] = el;
                          }}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() =>
                            selectEntry({ kind: 'run', key: entryKey, item: run })
                          }
                          className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                            isActive
                              ? 'bg-sky-500/15 text-zinc-50'
                              : 'text-zinc-300 hover:bg-white/[0.04]'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <Layers className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                            <div className="min-w-0">
                              <div className="truncate font-mono font-medium">
                                <HighlightText text={run.run_id} query={debouncedQuery} />
                              </div>
                              <div className="truncate font-mono text-[10px] text-zinc-500">
                                {run.total_calls} calls · {run.event_count} events ·{' '}
                                {formatUtcTime(run.latest_occurred_at)}
                              </div>
                            </div>
                          </div>
                          {isCurrentRun && <Badge tone="info">Active</Badge>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer keyboard hints */}
        <div className="flex items-center justify-between border-t border-white/[0.07] bg-[#0B0D13] px-3.5 py-2 text-[11px] text-zinc-500">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-white/10 bg-[#11141B] px-1 font-mono text-[10px] text-zinc-300">
                ↑↓
              </kbd>
              Navigate
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="inline-flex items-center rounded border border-white/10 bg-[#11141B] px-1 py-0.5 font-mono text-[10px] text-zinc-300">
                <CornerDownLeft className="h-2.5 w-2.5" />
              </kbd>
              Select
            </span>
            <span className="hidden items-center gap-1 sm:inline-flex">
              <kbd className="rounded border border-white/10 bg-[#11141B] px-1 font-mono text-[10px] text-zinc-300">
                Esc
              </kbd>
              Close
            </span>
          </div>
          <span className="font-mono text-[10px] tabular-nums text-zinc-500">
            {flatEntries.length} results
          </span>
        </div>
      </div>
    </div>
  );
}
