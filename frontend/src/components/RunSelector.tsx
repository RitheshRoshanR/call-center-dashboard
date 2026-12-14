import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, ChevronDown, Layers, Trash2 } from 'lucide-react';
import type { RunSummary } from '../types/dashboard';
import { formatUtcTime } from '../utils/formatters';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { SearchInput } from './ui/SearchInput';
import { SearchResultsSkeleton } from './ui/Skeleton';

interface RunSelectorProps {
  runs: RunSummary[];
  selectedRunId: string | null;
  disabled?: boolean;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onSelectRun: (runId: string) => void;
  onClearOldRuns?: () => Promise<void>;
}

function extractScenarioTag(runId: string): string | null {
  const known = [
    'baseline',
    'open_calls',
    'skipped_ringing',
    'agent_statuses',
    'empty_run',
    'duplicates',
    'out_of_order',
    'late_after_end',
    'sla_boundary',
    'unannounced_agent',
  ];
  return known.find((prefix) => runId.startsWith(`${prefix}-`)) ?? null;
}

export function RunSelector({
  runs,
  selectedRunId,
  disabled = false,
  loading = false,
  error = null,
  onRetry,
  onSelectRun,
  onClearOldRuns,
}: RunSelectorProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setConfirmClear(false);
      setClearError(null);
      return;
    }

    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const activeRun = runs.find((r) => r.run_id === selectedRunId) ?? null;
  const normalized = search.trim().toLowerCase();
  const filteredRuns = normalized
    ? runs.filter((r) => r.run_id.toLowerCase().includes(normalized))
    : runs;

  const handleClearConfirm = async () => {
    if (!onClearOldRuns) return;
    setClearing(true);
    setClearError(null);
    try {
      await onClearOldRuns();
      setConfirmClear(false);
      setOpen(false);
    } catch (err) {
      setClearError(err instanceof Error ? err.message : 'Failed to clear runs');
    } finally {
      setClearing(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <Button
        variant="secondary"
        size="sm"
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((v) => !v)}
        className="max-w-[260px] justify-between gap-2"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <Layers className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          <span className="truncate font-mono text-[11px]">
            {loading && runs.length === 0
              ? 'Loading runs...'
              : activeRun
                ? activeRun.run_id
                : 'No runs'}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {runs.length > 0 && (
            <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-zinc-400">
              {runs.length}
            </span>
          )}
          <ChevronDown
            className={`h-3.5 w-3.5 text-zinc-400 transition-transform duration-150 ${
              open ? 'rotate-180' : ''
            }`}
          />
        </span>
      </Button>

      {open && (
        <div
          aria-label="Simulator runs menu"
          className="absolute left-0 z-50 mt-1.5 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-white/12 bg-[#11141B] shadow-[0_20px_50px_rgba(0,0,0,0.75)] sm:left-auto sm:right-0 sm:w-96"
        >
          <div className="border-b border-white/[0.07] p-2.5">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Filter runs by ID or scenario..."
              aria-label="Filter runs"
              autoFocus
            />
          </div>

          <div
            role="listbox"
            aria-label="Simulator runs"
            className="max-h-72 overflow-y-auto divide-y divide-white/[0.04] p-1"
          >
            {loading && runs.length === 0 ? (
              <SearchResultsSkeleton rows={4} />
            ) : error && runs.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-4 py-6 text-center text-xs text-rose-300">
                <AlertCircle className="h-4 w-4 text-rose-400" />
                <span>{error}</span>
                {onRetry && (
                  <Button variant="danger" size="sm" onClick={onRetry}>
                    Retry
                  </Button>
                )}
              </div>
            ) : filteredRuns.length === 0 ? (
              <div className="py-8 text-center text-xs text-zinc-500">
                {runs.length === 0 ? 'No runs ingested yet' : 'No matching runs'}
              </div>
            ) : (
              filteredRuns.map((run) => {
                const isSelected = run.run_id === selectedRunId;
                const scenario = extractScenarioTag(run.run_id);
                return (
                  <button
                    key={run.run_id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      onSelectRun(run.run_id);
                      setOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition-colors ${
                      isSelected
                        ? 'bg-sky-500/12 text-zinc-50'
                        : 'text-zinc-300 hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-mono text-xs font-medium">
                          {run.run_id}
                        </span>
                        {scenario && (
                          <Badge tone={isSelected ? 'info' : 'neutral'}>
                            {scenario}
                          </Badge>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-2 font-mono text-[10px] tabular-nums text-zinc-500">
                        <span>{run.total_calls} calls</span>
                        <span>·</span>
                        <span>{run.event_count} events</span>
                        <span>·</span>
                        <span>{formatUtcTime(run.latest_occurred_at)}</span>
                      </div>
                    </div>
                    {isSelected && (
                      <Check className="h-4 w-4 shrink-0 text-sky-400" />
                    )}
                  </button>
                );
              })
            )}
          </div>

          {onClearOldRuns && runs.length > 1 && (
            <div className="border-t border-white/[0.07] bg-[#0B0D13] px-3 py-2 text-[11px] text-zinc-500">
              {clearError && (
                <div
                  role="alert"
                  className="mb-2 flex items-start gap-1.5 rounded-md border border-rose-500/25 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                  <span className="min-w-0 flex-1 break-words">{clearError}</span>
                </div>
              )}
              <div className="flex items-center justify-between gap-2">
                <span>
                  Showing {filteredRuns.length} of {runs.length} runs
                </span>
                {!confirmClear ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setClearError(null);
                      setConfirmClear(true);
                    }}
                    leftIcon={<Trash2 className="h-3 w-3" />}
                    className="h-7 px-2 text-[11px] text-zinc-400 hover:text-rose-300"
                  >
                    Clear older
                  </Button>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setConfirmClear(false);
                        setClearError(null);
                      }}
                      className="h-7 px-2 text-[11px]"
                    >
                      Cancel
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      loading={clearing}
                      onClick={() => void handleClearConfirm()}
                      className="h-7 px-2 text-[11px]"
                    >
                      Keep current only
                    </Button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
