import type { ServerResponse } from 'node:http';
import type { PrismaClient } from '@prisma/client';
import { getRunDashboardSnapshot, listRuns } from '../runs/runs.service.js';

interface StreamSubscriber {
  res: ServerResponse;
  runId: string | null;
  lastSentVersion: number;
}

export interface SseHubOptions {
  heartbeatIntervalMs?: number;
  debounceMs?: number;
  syncIntervalMs?: number;
}

/**
 * In-memory SSE pub/sub hub with per-run serialization, debounce coalescing,
 * cross-instance PostgreSQL change detection, and monotonic versioning.
 */
export class SseHub {
  private readonly subscribers = new Set<StreamSubscriber>();
  private readonly pendingRunTimers = new Map<string, NodeJS.Timeout>();
  private readonly inFlightRuns = new Set<string>();
  private readonly dirtyRuns = new Set<string>();
  private readonly runVersions = new Map<string, number>();
  private readonly observedRunSignatures = new Map<string, string>();
  private observedGlobalSignature: string | null = null;
  private runsListTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private syncTimer: NodeJS.Timeout | null = null;
  private syncInFlight = false;
  private eventSeq = 0;

  private readonly prisma: PrismaClient;
  private readonly slaTargetSeconds: number;
  private readonly slaAlertThresholdPercent: number;
  private readonly debounceMs: number;
  private readonly syncIntervalMs: number;

  constructor(
    prisma: PrismaClient,
    slaTargetSeconds: number,
    slaAlertThresholdPercent: number,
    options: SseHubOptions = {},
  ) {
    this.prisma = prisma;
    this.slaTargetSeconds = slaTargetSeconds;
    this.slaAlertThresholdPercent = slaAlertThresholdPercent;
    this.debounceMs = options.debounceMs ?? 80;
    this.syncIntervalMs = options.syncIntervalMs ?? 500;

    const heartbeatMs = options.heartbeatIntervalMs ?? 15_000;
    this.heartbeatTimer = setInterval(() => {
      for (const sub of [...this.subscribers]) {
        if (sub.res.writableEnded || sub.res.destroyed) {
          this.subscribers.delete(sub);
          continue;
        }
        try {
          sub.res.write(': heartbeat\n\n');
        } catch {
          this.subscribers.delete(sub);
        }
      }
      if (this.subscribers.size === 0) {
        this.stopSyncWatcher();
      }
    }, heartbeatMs);
    this.heartbeatTimer.unref();
  }

  getSubscriberCount(runId?: string): number {
    if (runId === undefined) {
      return this.subscribers.size;
    }
    let count = 0;
    for (const sub of this.subscribers) {
      if (sub.runId === runId) count++;
    }
    return count;
  }

  getRunVersion(runId: string): number {
    return this.runVersions.get(runId) ?? 0;
  }

  addSubscriber(res: ServerResponse, runId: string | null): () => void {
    const sub: StreamSubscriber = { res, runId, lastSentVersion: -1 };
    this.subscribers.add(sub);
    this.ensureSyncWatcher();

    return () => {
      this.subscribers.delete(sub);
      if (this.subscribers.size === 0) {
        this.stopSyncWatcher();
      }
    };
  }

  private ensureSyncWatcher(): void {
    if (this.syncTimer || this.syncIntervalMs <= 0) return;
    if (typeof (this.prisma as { $queryRaw?: unknown }).$queryRaw !== 'function') return;

    this.syncTimer = setInterval(() => {
      void this.pollDatabaseChanges();
    }, this.syncIntervalMs);
    this.syncTimer.unref();
  }

  private stopSyncWatcher(): void {
    if (this.syncTimer) {
      clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
    this.observedRunSignatures.clear();
    this.observedGlobalSignature = null;
  }

  private async pollDatabaseChanges(): Promise<void> {
    if (this.syncInFlight || this.subscribers.size === 0) return;
    this.syncInFlight = true;

    try {
      const subscribedRuns = new Set<string>();
      let hasGlobalSubscribers = false;

      for (const sub of this.subscribers) {
        if (sub.res.writableEnded || sub.res.destroyed) continue;
        if (sub.runId) {
          subscribedRuns.add(sub.runId);
        } else {
          hasGlobalSubscribers = true;
        }
      }

      if (subscribedRuns.size > 0) {
        const runIds = [...subscribedRuns];
        const rows = await this.prisma.$queryRaw<
          Array<{ run_id: string; event_count: number; latest_created_at: Date | null }>
        >`
          SELECT
            "run_id",
            COUNT(*)::int AS event_count,
            MAX("created_at") AS latest_created_at
          FROM "events"
          WHERE "run_id" = ANY(${runIds})
          GROUP BY "run_id"
        `;

        const sigByRun = new Map<string, string>();
        for (const row of rows) {
          sigByRun.set(
            row.run_id,
            `${row.event_count}:${row.latest_created_at ? row.latest_created_at.toISOString() : ''}`,
          );
        }

        for (const runId of runIds) {
          const nextSig = sigByRun.get(runId) ?? '0:';
          const prevSig = this.observedRunSignatures.get(runId);
          this.observedRunSignatures.set(runId, nextSig);

          if (prevSig !== undefined && prevSig !== nextSig) {
            this.notifyRunUpdated(runId);
          }
        }
      }

      if (hasGlobalSubscribers) {
        const globalRows = await this.prisma.$queryRaw<
          Array<{ event_count: number; latest_created_at: Date | null }>
        >`
          SELECT
            COUNT(*)::int AS event_count,
            MAX("created_at") AS latest_created_at
          FROM "events"
        `;
        const row = globalRows[0];
        const nextGlobal = row
          ? `${row.event_count}:${row.latest_created_at ? row.latest_created_at.toISOString() : ''}`
          : '0:';
        const prevGlobal = this.observedGlobalSignature;
        this.observedGlobalSignature = nextGlobal;

        if (prevGlobal !== null && prevGlobal !== nextGlobal && !this.runsListTimer) {
          this.runsListTimer = setTimeout(() => {
            this.runsListTimer = null;
            void this.broadcastRunsList();
          }, Math.max(this.debounceMs, 120));
        }
      }
    } catch {
      // Transient database polling errors must not disrupt active SSE streams
    } finally {
      this.syncInFlight = false;
    }
  }

  sendEvent(
    res: ServerResponse,
    eventName: string,
    data: unknown,
    eventId?: number,
  ): boolean {
    if (res.writableEnded || res.destroyed) return false;
    const id = eventId ?? ++this.eventSeq;
    try {
      res.write(`id: ${id}\n`);
      res.write(`event: ${eventName}\n`);
      res.write(`data: ${JSON.stringify(data)}\n\n`);
      return true;
    } catch {
      return false;
    }
  }

  async sendInitialRunSnapshot(res: ServerResponse, runId: string): Promise<void> {
    const versionAtStart = this.getRunVersion(runId);
    const snapshot = await getRunDashboardSnapshot(
      this.prisma,
      runId,
      this.slaTargetSeconds,
      this.slaAlertThresholdPercent,
    );

    const subscriber = [...this.subscribers].find((s) => s.res === res);
    if (!subscriber) return;

    if (subscriber.lastSentVersion > versionAtStart) {
      return;
    }

    const ok = this.sendEvent(res, 'snapshot', snapshot);
    if (ok) {
      subscriber.lastSentVersion = Math.max(subscriber.lastSentVersion, versionAtStart);
    } else {
      this.subscribers.delete(subscriber);
    }
  }

  /**
   * Notifies subscribers watching this run_id (and global runs-list subscribers)
   * with debounce coalescing and per-run serialization.
   */
  notifyRunUpdated(runId: string): void {
    this.runVersions.set(runId, this.getRunVersion(runId) + 1);

    const hasRunSubscribers = [...this.subscribers].some((s) => s.runId === runId);
    if (hasRunSubscribers) {
      if (this.inFlightRuns.has(runId)) {
        this.dirtyRuns.add(runId);
      } else if (!this.pendingRunTimers.has(runId)) {
        const timer = setTimeout(() => {
          this.pendingRunTimers.delete(runId);
          void this.broadcastRunSnapshot(runId);
        }, this.debounceMs);
        this.pendingRunTimers.set(runId, timer);
      }
    }

    const hasGlobalSubscribers = [...this.subscribers].some((s) => s.runId === null);
    if (hasGlobalSubscribers && !this.runsListTimer) {
      this.runsListTimer = setTimeout(() => {
        this.runsListTimer = null;
        void this.broadcastRunsList();
      }, Math.max(this.debounceMs, 120));
    }
  }

  async broadcastRunSnapshot(runId: string): Promise<void> {
    if (this.inFlightRuns.has(runId)) {
      this.dirtyRuns.add(runId);
      return;
    }

    const targets = [...this.subscribers].filter(
      (s) => s.runId === runId && !s.res.writableEnded && !s.res.destroyed,
    );
    if (targets.length === 0) return;

    this.inFlightRuns.add(runId);
    try {
      do {
        this.dirtyRuns.delete(runId);
        const versionAtQuery = this.getRunVersion(runId);

        const snapshot = await getRunDashboardSnapshot(
          this.prisma,
          runId,
          this.slaTargetSeconds,
          this.slaAlertThresholdPercent,
        );

        // If another event committed while querying, skip sending stale snapshot and loop immediately
        if (this.dirtyRuns.has(runId) || this.getRunVersion(runId) > versionAtQuery) {
          this.dirtyRuns.add(runId);
          continue;
        }

        const activeTargets = [...this.subscribers].filter((s) => s.runId === runId);
        for (const target of activeTargets) {
          if (target.lastSentVersion >= versionAtQuery) {
            continue;
          }
          const ok = this.sendEvent(target.res, 'snapshot', snapshot);
          if (ok) {
            target.lastSentVersion = versionAtQuery;
          } else {
            this.subscribers.delete(target);
          }
        }
      } while (this.dirtyRuns.has(runId));
    } catch {
      // Transient SSE query errors must not crash webhook ingestion
    } finally {
      this.inFlightRuns.delete(runId);
    }
  }

  async broadcastRunsList(): Promise<void> {
    const targets = [...this.subscribers].filter(
      (s) => s.runId === null && !s.res.writableEnded && !s.res.destroyed,
    );
    if (targets.length === 0) return;

    try {
      const runs = await listRuns(this.prisma);
      for (const target of targets) {
        const ok = this.sendEvent(target.res, 'runs', { runs });
        if (!ok) {
          this.subscribers.delete(target);
        }
      }
    } catch {
      // Ignore transient broadcast errors
    }
  }

  closeAll(): void {
    this.stopSyncWatcher();
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.runsListTimer) {
      clearTimeout(this.runsListTimer);
      this.runsListTimer = null;
    }
    for (const timer of this.pendingRunTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingRunTimers.clear();
    this.dirtyRuns.clear();

    for (const sub of this.subscribers) {
      if (!sub.res.writableEnded) {
        sub.res.end();
      }
    }
    this.subscribers.clear();
  }
}
