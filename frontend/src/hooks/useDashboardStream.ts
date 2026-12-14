import { useCallback, useEffect, useRef, useState } from 'react';
import {
  clearOldRuns,
  fetchRunDashboard,
  fetchRuns,
  getStreamUrl,
} from '../api/dashboardApi';
import type {
  RunDashboardSnapshot,
  RunSummary,
  StreamConnectionState,
} from '../types/dashboard';

export interface UseDashboardStreamOptions {
  enabled?: boolean;
  initialRunId?: string | null;
  onRunChange?: (runId: string | null, reason: 'explicit' | 'auto') => void;
}

export interface UseDashboardStreamResult {
  runs: RunSummary[];
  selectedRunId: string | null;
  selectRun: (runId: string) => void;
  syncRunFromUrl: (runId: string | null) => void;
  autoFollowLatest: boolean;
  setAutoFollowLatest: (enabled: boolean) => void;
  snapshot: RunDashboardSnapshot | null;
  snapshotRevision: number;
  loadingRuns: boolean;
  loadingSnapshot: boolean;
  isInitialLoading: boolean;
  isRefreshing: boolean;
  error: string | null;
  connectionState: StreamConnectionState;
  refreshNow: () => Promise<void>;
  clearOlderRuns: () => Promise<void>;
}

/**
 * Manages live run discovery, run switching, and SSE snapshot streaming
 * with distinct initial-loading vs. background-refresh states and full
 * connection-loss recovery.
 */
export function useDashboardStream(
  arg: boolean | UseDashboardStreamOptions = true,
): UseDashboardStreamResult {
  const options: UseDashboardStreamOptions =
    typeof arg === 'boolean' ? { enabled: arg } : arg;
  const enabled = options.enabled ?? true;
  const initialRunId = options.initialRunId ?? null;

  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(initialRunId);
  const [autoFollowLatest, setAutoFollowLatest] = useState<boolean>(
    initialRunId === null,
  );
  const [snapshot, setSnapshot] = useState<RunDashboardSnapshot | null>(null);
  const [snapshotRevision, setSnapshotRevision] = useState<number>(0);
  const [loadingRuns, setLoadingRuns] = useState<boolean>(true);
  const [loadingSnapshot, setLoadingSnapshot] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<StreamConnectionState>('connecting');

  const autoFollowRef = useRef(autoFollowLatest);
  autoFollowRef.current = autoFollowLatest;

  const selectedRunRef = useRef(selectedRunId);
  selectedRunRef.current = selectedRunId;

  const onRunChangeRef = useRef(options.onRunChange);
  onRunChangeRef.current = options.onRunChange;

  const lastSnapshotJsonRef = useRef<string | null>(null);
  const lastRunsJsonRef = useRef<string | null>(null);

  const applySnapshotIfChanged = useCallback((incoming: RunDashboardSnapshot | null) => {
    if (incoming === null) {
      lastSnapshotJsonRef.current = null;
      setSnapshot(null);
      return;
    }

    const serialized = JSON.stringify(incoming);
    if (serialized === lastSnapshotJsonRef.current) {
      return;
    }

    lastSnapshotJsonRef.current = serialized;
    setSnapshot(incoming);
    setSnapshotRevision((rev) => rev + 1);
  }, []);

  const applyRunsUpdate = useCallback((incomingRuns: RunSummary[]) => {
    const serialized = JSON.stringify(incomingRuns);
    if (serialized !== lastRunsJsonRef.current) {
      lastRunsJsonRef.current = serialized;
      setRuns(incomingRuns);
    }

    const newestRun = incomingRuns[0]?.run_id ?? null;
    if (!newestRun) {
      if (selectedRunRef.current !== null) {
        setSelectedRunId(null);
        onRunChangeRef.current?.(null, 'auto');
      }
      return;
    }

    if (
      selectedRunRef.current === null ||
      (autoFollowRef.current && selectedRunRef.current !== newestRun)
    ) {
      setSelectedRunId(newestRun);
      onRunChangeRef.current?.(newestRun, 'auto');
    }
  }, []);

  const refreshNow = useCallback(async () => {
    if (!enabled) return;

    setLoadingRuns(true);
    setLoadingSnapshot(Boolean(selectedRunRef.current));
    setError(null);

    try {
      const latestRuns = await fetchRuns();
      applyRunsUpdate(latestRuns);

      const targetRunId = selectedRunRef.current ?? latestRuns[0]?.run_id ?? null;
      if (targetRunId) {
        setLoadingSnapshot(true);
        const data = await fetchRunDashboard(targetRunId);
        applySnapshotIfChanged(data);
      } else {
        applySnapshotIfChanged(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard data');
    } finally {
      setLoadingRuns(false);
      setLoadingSnapshot(false);
    }
  }, [applyRunsUpdate, applySnapshotIfChanged, enabled]);

  // Initial load + global SSE subscription for newly arriving simulator runs
  useEffect(() => {
    if (!enabled) return;

    let disposed = false;
    const abortController = new AbortController();
    let runsEventSource: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    setLoadingRuns(true);

    fetchRuns(abortController.signal)
      .then((initialRuns) => {
        if (!disposed) {
          applyRunsUpdate(initialRuns);
          setError(null);
        }
      })
      .catch((err) => {
        if (!abortController.signal.aborted && !disposed) {
          setError(err instanceof Error ? err.message : 'Unable to reach backend API');
        }
      })
      .finally(() => {
        if (!abortController.signal.aborted && !disposed) {
          setLoadingRuns(false);
        }
      });

    const connectGlobalStream = () => {
      if (disposed) return;
      runsEventSource?.close();
      const source = new EventSource(getStreamUrl());
      runsEventSource = source;

      source.onopen = () => {
        attempt = 0;
      };

      source.addEventListener('runs', (event) => {
        try {
          const parsed = JSON.parse((event as MessageEvent<string>).data) as {
            runs: RunSummary[];
          };
          applyRunsUpdate(parsed.runs);
        } catch {
          // Ignore malformed SSE payload
        }
      });

      source.onerror = () => {
        if (source.readyState === EventSource.CLOSED && !disposed) {
          const delayMs = Math.min(1000 * 2 ** attempt, 10_000);
          attempt++;
          reconnectTimer = setTimeout(connectGlobalStream, delayMs);
        }
      };
    };

    connectGlobalStream();

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      abortController.abort();
      runsEventSource?.close();
    };
  }, [applyRunsUpdate, enabled]);

  // Selected run REST fetch + dedicated SSE stream with connection-loss recovery
  useEffect(() => {
    if (!enabled) return;

    if (!selectedRunId) {
      applySnapshotIfChanged(null);
      setLoadingSnapshot(false);
      setConnectionState('offline');
      return;
    }

    let disposed = false;
    const abortController = new AbortController();
    let runStream: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let hasConnectedOnce = false;
    let sseReceivedForGeneration = false;
    let reconnectAttempts = 0;

    setLoadingSnapshot(true);
    setConnectionState('connecting');
    setError(null);

    const loadFreshSnapshot = (allowOverwriteAfterSse: boolean) => {
      fetchRunDashboard(selectedRunId, abortController.signal)
        .then((fresh) => {
          if (disposed) return;
          if (!allowOverwriteAfterSse && sseReceivedForGeneration) {
            return;
          }
          applySnapshotIfChanged(fresh);
          setError(null);
        })
        .catch((err) => {
          if (!abortController.signal.aborted && !disposed) {
            setError(err instanceof Error ? err.message : 'Failed to load run snapshot');
          }
        })
        .finally(() => {
          if (!abortController.signal.aborted && !disposed) {
            setLoadingSnapshot(false);
          }
        });
    };

    loadFreshSnapshot(false);

    const connectRunStream = () => {
      if (disposed) return;
      runStream?.close();

      const source = new EventSource(getStreamUrl(selectedRunId));
      runStream = source;

      source.onopen = () => {
        if (disposed) return;
        const wasReconnecting = hasConnectedOnce;
        hasConnectedOnce = true;
        reconnectAttempts = 0;
        setConnectionState('live');
        setError(null);

        if (wasReconnecting) {
          loadFreshSnapshot(true);
        }
      };

      source.addEventListener('snapshot', (event) => {
        if (disposed) return;
        try {
          const incoming = JSON.parse((event as MessageEvent<string>).data) as RunDashboardSnapshot;
          if (incoming.run_id === selectedRunId) {
            sseReceivedForGeneration = true;
            applySnapshotIfChanged(incoming);
            setLoadingSnapshot(false);
            setConnectionState('live');
            setError(null);
          }
        } catch {
          // Ignore malformed SSE frame
        }
      });

      source.onerror = () => {
        if (disposed) return;
        setConnectionState(hasConnectedOnce ? 'reconnecting' : 'connecting');

        if (source.readyState === EventSource.CLOSED) {
          const delayMs = Math.min(1000 * 2 ** reconnectAttempts, 10_000);
          reconnectAttempts++;
          reconnectTimer = setTimeout(connectRunStream, delayMs);
        }
      };
    };

    connectRunStream();

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      abortController.abort();
      runStream?.close();
    };
  }, [applySnapshotIfChanged, enabled, selectedRunId]);

  const selectRun = useCallback((runId: string) => {
    setAutoFollowLatest(false);
    setSelectedRunId(runId);
    onRunChangeRef.current?.(runId, 'explicit');
  }, []);

  const syncRunFromUrl = useCallback((runId: string | null) => {
    setAutoFollowLatest(runId === null);
    setSelectedRunId(runId);
  }, []);

  const clearOlderRuns = useCallback(async () => {
    if (!enabled) return;
    await clearOldRuns(selectedRunRef.current ?? undefined);
    const remaining = await fetchRuns();
    applyRunsUpdate(remaining);
  }, [applyRunsUpdate, enabled]);

  const isInitialLoading = snapshot === null && (loadingRuns || loadingSnapshot);
  const isRefreshing = snapshot !== null && (loadingRuns || loadingSnapshot);

  return {
    runs,
    selectedRunId,
    selectRun,
    syncRunFromUrl,
    autoFollowLatest,
    setAutoFollowLatest,
    snapshot,
    snapshotRevision,
    loadingRuns,
    loadingSnapshot,
    isInitialLoading,
    isRefreshing,
    error,
    connectionState,
    refreshNow,
    clearOlderRuns,
  };
}
