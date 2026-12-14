import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { AlertCircle, Check, Copy, Terminal } from 'lucide-react';
import { AgentMonitoringPanel } from './components/AgentMonitoringPanel';
import { OverviewCards } from './components/OverviewCards';
import { RecentCallsPanel } from './components/RecentCallsPanel';
import { SlaAlertBanner } from './components/SlaAlertBanner';
import { TopBar, type DashboardTab } from './components/TopBar';
import { Button } from './components/ui/Button';
import {
  DashboardSkeleton,
  SlaPanelSkeleton,
  TableSkeleton,
} from './components/ui/Skeleton';
import { WaitingCallsPanel } from './components/WaitingCallsPanel';

const ActivityStreamPanel = lazy(() =>
  import('./components/ActivityStreamPanel').then((m) => ({
    default: m.ActivityStreamPanel,
  })),
);
const SlaMonitoringPanel = lazy(() =>
  import('./components/SlaMonitoringPanel').then((m) => ({
    default: m.SlaMonitoringPanel,
  })),
);
const CommandPalette = lazy(() =>
  import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette })),
);
const CallTimelineDrawer = lazy(() =>
  import('./components/CallTimelineDrawer').then((m) => ({
    default: m.CallTimelineDrawer,
  })),
);
const AgentDetailDrawer = lazy(() =>
  import('./components/AgentDetailDrawer').then((m) => ({
    default: m.AgentDetailDrawer,
  })),
);
import { useDashboardStream } from './hooks/useDashboardStream';
import {
  PREVIEW_RUN_ID,
  PREVIEW_RUNS,
  PREVIEW_SNAPSHOT,
} from './preview/sampleDashboard';
import type { DashboardAgentItem, DashboardCallItem } from './types/dashboard';
import { collectSnapshotCalls } from './utils/searchPalette';

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable ||
    target.closest('[contenteditable="true"]') !== null
  );
}

function readLocationParams(): { tab: DashboardTab; runId: string | null } {
  if (typeof window === 'undefined') {
    return { tab: 'overview', runId: null };
  }
  const params = new URLSearchParams(window.location.search);
  const rawTab = params.get('tab');
  const tab: DashboardTab = rawTab === 'activity' ? 'activity' : 'overview';
  const rawRun = params.get('run')?.trim();
  return {
    tab,
    runId: rawRun ? rawRun : null,
  };
}

function writeLocationParams(
  tab: DashboardTab,
  runId: string | null,
  mode: 'push' | 'replace',
): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (tab === 'overview') {
    url.searchParams.delete('tab');
  } else {
    url.searchParams.set('tab', tab);
  }
  if (runId) {
    url.searchParams.set('run', runId);
  } else {
    url.searchParams.delete('run');
  }
  const nextUrl = `${url.pathname}${url.search}${url.hash}`;
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (nextUrl === currentUrl) return;

  if (mode === 'push') {
    window.history.pushState({ tab, runId }, '', nextUrl);
  } else {
    window.history.replaceState({ tab, runId }, '', nextUrl);
  }
}

export function App() {
  const initialParams = readLocationParams();
  const [activeTab, setActiveTab] = useState<DashboardTab>(initialParams.tab);
  const [isPreviewMode, setIsPreviewMode] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [selectedCall, setSelectedCall] = useState<DashboardCallItem | null>(null);
  const [selectedAgent, setSelectedAgent] = useState<DashboardAgentItem | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const handleRunUrlSync = useCallback(
    (nextRunId: string | null, reason: 'explicit' | 'auto') => {
      if (isPreviewMode) return;
      writeLocationParams(
        activeTab,
        nextRunId,
        reason === 'explicit' ? 'push' : 'replace',
      );
    },
    [activeTab, isPreviewMode],
  );

  const live = useDashboardStream({
    enabled: !isPreviewMode,
    initialRunId: initialParams.runId,
    onRunChange: handleRunUrlSync,
  });

  const activeRuns = isPreviewMode ? PREVIEW_RUNS : live.runs;
  const activeRunId = isPreviewMode ? PREVIEW_RUN_ID : live.selectedRunId;
  const activeSnapshot = isPreviewMode ? PREVIEW_SNAPSHOT : live.snapshot;

  const handleSelectTab = (nextTab: DashboardTab) => {
    setActiveTab(nextTab);
    if (!isPreviewMode) {
      writeLocationParams(nextTab, live.selectedRunId, 'push');
    }
  };

  // Support browser back/forward navigation preserving tab & selected run
  useEffect(() => {
    const handlePopState = () => {
      const next = readLocationParams();
      setActiveTab(next.tab);
      if (!isPreviewMode) {
        live.syncRunFromUrl(next.runId);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [isPreviewMode, live.syncRunFromUrl]);

  // Clear entity drawers whenever the active run changes (manual or auto-follow)
  useEffect(() => {
    setSelectedCall(null);
    setSelectedAgent(null);
  }, [activeRunId]);

  // Global Cmd+K / Ctrl+K shortcut for Command Palette
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const isShortcut =
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === 'k';

      if (!isShortcut) return;

      if (!paletteOpen && isEditableElement(e.target)) {
        return;
      }

      e.preventDefault();
      setPaletteOpen((prev) => !prev);
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [paletteOpen]);

  const simCommand = `node simulator/sim.mjs --url ${(import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001').replace(/\/+$/, '')}/webhooks/calls --secret <WEBHOOK_SECRET> --pack clean --rate 3`;

  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(simCommand);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1500);
    } catch {
      // Ignore clipboard failure
    }
  };

  const allCalls = collectSnapshotCalls(activeSnapshot);

  return (
    <div className="min-h-screen bg-[#090B10] text-zinc-100">
      <TopBar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        runs={activeRuns}
        selectedRunId={activeRunId}
        onSelectRun={(runId) => {
          setSelectedCall(null);
          setSelectedAgent(null);
          live.selectRun(runId);
        }}
        onClearOldRuns={live.clearOlderRuns}
        autoFollowLatest={live.autoFollowLatest}
        onToggleAutoFollow={live.setAutoFollowLatest}
        simulatedNow={activeSnapshot?.simulated_now ?? null}
        connectionState={live.connectionState}
        loadingRuns={!isPreviewMode && live.loadingRuns}
        loadingRefresh={live.isRefreshing}
        runsError={!isPreviewMode ? live.error : null}
        onRefresh={() => void live.refreshNow()}
        isPreviewMode={isPreviewMode}
        onTogglePreviewMode={(enabled) => {
          setSelectedCall(null);
          setSelectedAgent(null);
          setIsPreviewMode(enabled);
        }}
        onOpenCommandPalette={() => setPaletteOpen(true)}
      />

      <main className="mx-auto max-w-[1400px] space-y-5 px-4 py-6 sm:px-6">
        {!isPreviewMode && live.error && activeSnapshot && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/30 border-l-2 border-l-rose-500 bg-rose-500/[0.08] px-4 py-3 text-xs text-rose-200"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
              <span>{live.error}</span>
            </div>
            <Button variant="danger" size="sm" onClick={() => void live.refreshNow()}>
              Retry
            </Button>
          </div>
        )}

        {!isPreviewMode && live.isInitialLoading ? (
          <DashboardSkeleton />
        ) : !isPreviewMode && live.error && !activeSnapshot ? (
          <div
            role="alert"
            className="flex flex-col items-center justify-center gap-3 rounded-xl border border-rose-500/25 bg-rose-500/[0.05] px-6 py-16 text-center"
          >
            <AlertCircle className="h-6 w-6 text-rose-400" />
            <div className="max-w-md space-y-1">
              <h2 className="text-sm font-semibold text-rose-100">
                Unable to load dashboard telemetry
              </h2>
              <p className="text-xs text-rose-200/80">{live.error}</p>
            </div>
            <Button variant="danger" size="sm" onClick={() => void live.refreshNow()}>
              Retry Connection
            </Button>
          </div>
        ) : !activeSnapshot ? (
          <div className="flex flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-white/10 bg-[#11141B]/60 px-6 py-16 text-center">
            <div className="rounded-lg border border-white/10 bg-[#171B24] p-3 text-zinc-400">
              <Terminal className="h-5 w-5" />
            </div>
            <div className="max-w-md space-y-1">
              <h2 className="text-sm font-semibold text-zinc-100">
                Awaiting simulator telemetry
              </h2>
              <p className="text-xs text-zinc-400">
                Stream signed events to{' '}
                <code className="font-mono text-sky-300">/webhooks/calls</code>{' '}
                to observe live queues, agent transitions, and SLA metrics.
              </p>
            </div>
            <div className="flex max-w-full items-center gap-2 rounded-lg border border-white/[0.08] bg-[#0B0D13] px-3 py-2">
              <pre className="overflow-x-auto font-mono text-xs text-zinc-300">
                {simCommand}
              </pre>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void copyCommand()}
                leftIcon={
                  copiedCmd ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )
                }
              >
                {copiedCmd ? 'Copied' : 'Copy'}
              </Button>
            </div>
          </div>
        ) : activeTab === 'activity' ? (
          <Suspense fallback={<TableSkeleton rows={6} showFilterBar />}>
            <ActivityStreamPanel
              runId={activeSnapshot.run_id}
              snapshotRevision={live.snapshotRevision}
              isPreviewMode={isPreviewMode}
              onSelectCallId={(callId) => {
                const found = allCalls.find((c) => c.call_id === callId) ?? {
                  call_id: callId,
                  caller: null,
                  queue: null,
                  status: 'waiting',
                  agent_id: null,
                  agent_name: null,
                  queued_at: null,
                  ringing_at: null,
                  answered_at: null,
                  ended_at: null,
                  end_reason: null,
                  wait_seconds: null,
                };
                setSelectedAgent(null);
                setSelectedCall(found);
              }}
              onSelectAgentId={(agentId) => {
                const found = activeSnapshot.agents.find(
                  (a) => a.agent_id === agentId,
                ) ?? {
                  agent_id: agentId,
                  name: null,
                  status: 'offline',
                  status_at: null,
                };
                setSelectedCall(null);
                setSelectedAgent(found);
              }}
            />
          </Suspense>
        ) : (
          <>
            <SlaAlertBanner
              stats={activeSnapshot.stats}
              thresholdPercent={activeSnapshot.sla_alert_threshold_percent}
              targetSeconds={activeSnapshot.sla_target_seconds}
            />

            <OverviewCards stats={activeSnapshot.stats} />

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              <Suspense fallback={<SlaPanelSkeleton />}>
                <SlaMonitoringPanel
                  stats={activeSnapshot.stats}
                  trend={activeSnapshot.sla_trend}
                  targetSeconds={activeSnapshot.sla_target_seconds}
                  thresholdPercent={activeSnapshot.sla_alert_threshold_percent}
                />
              </Suspense>
              <AgentMonitoringPanel
                counts={activeSnapshot.stats.agents}
                agents={activeSnapshot.agents}
                activeCalls={allCalls}
                onSelectAgent={(agent) => {
                  setSelectedCall(null);
                  setSelectedAgent(agent);
                }}
              />
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              <WaitingCallsPanel
                calls={activeSnapshot.waiting_calls}
                slaTargetSeconds={activeSnapshot.sla_target_seconds}
                onSelectCall={(call) => {
                  setSelectedAgent(null);
                  setSelectedCall(call);
                }}
              />
              <RecentCallsPanel
                calls={activeSnapshot.recent_calls}
                onSelectCall={(call) => {
                  setSelectedAgent(null);
                  setSelectedCall(call);
                }}
              />
            </div>
          </>
        )}
      </main>

      {paletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            open={paletteOpen}
            onClose={() => setPaletteOpen(false)}
            snapshot={activeSnapshot}
            runs={activeRuns}
            activeRunId={activeRunId}
            loading={!isPreviewMode && (live.loadingRuns || live.loadingSnapshot)}
            error={!isPreviewMode ? live.error : null}
            onRetry={() => void live.refreshNow()}
            onSelectCall={(call) => {
              setSelectedAgent(null);
              setSelectedCall(call);
            }}
            onSelectAgent={(agent) => {
              setSelectedCall(null);
              setSelectedAgent(agent);
            }}
            onSelectRun={(run) => {
              setSelectedCall(null);
              setSelectedAgent(null);
              if (!isPreviewMode) {
                live.selectRun(run.run_id);
              }
            }}
          />
        </Suspense>
      )}

      {selectedCall && (
        <Suspense fallback={null}>
          <CallTimelineDrawer
            runId={activeRunId}
            call={selectedCall}
            isPreviewMode={isPreviewMode}
            onClose={() => setSelectedCall(null)}
          />
        </Suspense>
      )}

      {selectedAgent && (
        <Suspense fallback={null}>
          <AgentDetailDrawer
            agent={selectedAgent}
            calls={allCalls}
            onSelectCall={(call) => {
              setSelectedAgent(null);
              setSelectedCall(call);
            }}
            onClose={() => setSelectedAgent(null)}
          />
        </Suspense>
      )}
    </div>
  );
}

export default App;
