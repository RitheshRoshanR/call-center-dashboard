import { Activity, Clock, Eye, Headphones, LayoutGrid, Radio, RefreshCw, Search } from 'lucide-react';
import type { RunSummary, StreamConnectionState } from '../types/dashboard';
import { formatUtcTime } from '../utils/formatters';
import { RunSelector } from './RunSelector';
import { Badge, type BadgeTone } from './ui/Badge';
import { Button } from './ui/Button';

export type DashboardTab = 'overview' | 'activity';

interface TopBarProps {
  activeTab: DashboardTab;
  onSelectTab: (tab: DashboardTab) => void;
  runs: RunSummary[];
  selectedRunId: string | null;
  onSelectRun: (runId: string) => void;
  onClearOldRuns?: () => Promise<void>;
  autoFollowLatest: boolean;
  onToggleAutoFollow: (enabled: boolean) => void;
  simulatedNow: string | null;
  connectionState: StreamConnectionState;
  loadingRuns: boolean;
  loadingRefresh: boolean;
  runsError?: string | null;
  onRefresh: () => void;
  isPreviewMode: boolean;
  onTogglePreviewMode: (enabled: boolean) => void;
  onOpenCommandPalette: () => void;
}

const CONNECTION_META: Record<
  StreamConnectionState,
  { label: string; tone: BadgeTone; pulse: boolean }
> = {
  live: { label: 'SSE Live', tone: 'success', pulse: true },
  connecting: { label: 'Connecting', tone: 'info', pulse: true },
  reconnecting: { label: 'Reconnecting', tone: 'warning', pulse: true },
  offline: { label: 'Standby', tone: 'neutral', pulse: false },
};

export function TopBar({
  activeTab,
  onSelectTab,
  runs,
  selectedRunId,
  onSelectRun,
  onClearOldRuns,
  autoFollowLatest,
  onToggleAutoFollow,
  simulatedNow,
  connectionState,
  loadingRuns,
  loadingRefresh,
  runsError = null,
  onRefresh,
  isPreviewMode,
  onTogglePreviewMode,
  onOpenCommandPalette,
}: TopBarProps) {
  const isMac =
    typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent);
  const status = isPreviewMode
    ? { label: 'Preview Mode', tone: 'violet' as BadgeTone, pulse: false }
    : CONNECTION_META[connectionState];

  const tabs: Array<{ id: DashboardTab; label: string; icon: typeof LayoutGrid }> = [
    { id: 'overview', label: 'Overview', icon: LayoutGrid },
    { id: 'activity', label: 'Activity', icon: Activity },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#090B10]/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1400px] flex-col gap-3 px-4 pt-3 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/12 bg-[#171B24] text-sky-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
            <Headphones className="h-4 w-4" />
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-sm font-semibold tracking-[-0.015em] text-zinc-100 sm:text-[15px]">
              Call Center Operations
            </h1>
            <span className="hidden text-zinc-700 sm:inline">/</span>
            <Badge tone={status.tone} dot pulse={status.pulse}>
              {status.label}
            </Badge>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={onOpenCommandPalette}
            aria-label="Open search and command palette"
            leftIcon={<Search className="h-3.5 w-3.5 text-zinc-400" />}
            className="gap-2"
          >
            <span className="text-zinc-300">Search</span>
            <kbd className="hidden rounded border border-white/10 bg-[#0B0D13] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 sm:inline-block">
              {isMac ? '⌘K' : 'Ctrl K'}
            </kbd>
          </Button>

          <div
            title="Latest occurred_at observed for the selected run"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#11141B] px-2.5 text-xs"
          >
            <Clock className="h-3.5 w-3.5 text-zinc-500" />
            <span className="text-[11px] text-zinc-400">Sim Clock</span>
            <span className="font-mono text-[11px] font-medium tabular-nums text-zinc-100">
              {formatUtcTime(simulatedNow)}
            </span>
          </div>

          <RunSelector
            runs={runs}
            selectedRunId={selectedRunId}
            disabled={isPreviewMode}
            loading={loadingRuns}
            error={runsError}
            onRetry={onRefresh}
            onSelectRun={onSelectRun}
            onClearOldRuns={isPreviewMode ? undefined : onClearOldRuns}
          />

          {!isPreviewMode && (
            <Button
              variant={autoFollowLatest ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => onToggleAutoFollow(!autoFollowLatest)}
              aria-pressed={autoFollowLatest}
              title="Automatically follow newly arriving simulator runs"
              leftIcon={<Radio className="h-3.5 w-3.5" />}
            >
              Auto-follow
            </Button>
          )}

          <Button
            variant="secondary"
            size="sm"
            disabled={isPreviewMode}
            loading={loadingRefresh}
            onClick={onRefresh}
            title="Refresh runs and dashboard snapshot"
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Refresh
          </Button>

          {import.meta.env.DEV && (
            <Button
              variant={isPreviewMode ? 'outline' : 'ghost'}
              size="sm"
              onClick={() => onTogglePreviewMode(!isPreviewMode)}
              leftIcon={<Eye className="h-3.5 w-3.5" />}
            >
              {isPreviewMode ? 'Exit Preview' : 'Preview'}
            </Button>
          )}
        </div>
      </div>

      {/* Minimal 2-tab navigation strip */}
      <nav
        aria-label="Dashboard views"
        className="mx-auto mt-2 flex max-w-[1400px] items-center gap-5 px-4 sm:px-6"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onSelectTab(tab.id)}
              className={`inline-flex items-center gap-1.5 border-b-2 py-2 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 ${
                isActive
                  ? 'border-sky-400 text-zinc-100'
                  : 'border-transparent text-zinc-400 hover:border-white/15 hover:text-zinc-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>
    </header>
  );
}
