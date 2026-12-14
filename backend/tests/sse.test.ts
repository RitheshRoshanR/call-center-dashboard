import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createPrismaClient, disconnectDatabase } from '../src/db/prisma.js';
import { SseHub } from '../src/modules/stream/sse-hub.js';
import { computeWebhookSignature } from '../src/modules/webhooks/signature.js';

const env = { ...loadEnv(), NODE_ENV: 'test' as const };
const prisma = createPrismaClient(env.DATABASE_URL);
const runPrefix = `test-stage7-sse-${Date.now()}`;

interface ParsedSseFrame {
  id?: string;
  event?: string;
  data?: unknown;
  comment?: string;
}

function parseSseFrames(buffer: string): { frames: ParsedSseFrame[]; rest: string } {
  const parts = buffer.split('\n\n');
  const rest = parts.pop() ?? '';
  const frames: ParsedSseFrame[] = [];

  for (const rawBlock of parts) {
    if (!rawBlock.trim()) continue;
    const lines = rawBlock.split('\n');
    const frame: ParsedSseFrame = {};
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith(':')) {
        frame.comment = line.slice(1).trim();
      } else if (line.startsWith('id:')) {
        frame.id = line.slice(3).trim();
      } else if (line.startsWith('event:')) {
        frame.event = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (dataLines.length > 0) {
      frame.data = JSON.parse(dataLines.join('\n'));
    }
    frames.push(frame);
  }

  return { frames, rest };
}

class SseTestClient {
  private readonly controller = new AbortController();
  private readonly frames: ParsedSseFrame[] = [];
  private buffer = '';
  private waiters: Array<() => void> = [];
  private closed = false;

  private constructor(private readonly reader: ReadableStreamDefaultReader<Uint8Array>) {
    void this.pump();
  }

  static async connect(url: string, headers: Record<string, string> = {}): Promise<SseTestClient> {
    const controller = new AbortController();
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok || !res.body) {
      throw new Error(`SSE connect failed with ${res.status}`);
    }
    const client = new SseTestClient(res.body.getReader());
    (client as unknown as { controller: AbortController }).controller = controller;
    return client;
  }

  private async pump() {
    const decoder = new TextDecoder();
    try {
      while (!this.closed) {
        const { done, value } = await this.reader.read();
        if (done) break;
        this.buffer += decoder.decode(value, { stream: true });
        const { frames, rest } = parseSseFrames(this.buffer);
        this.buffer = rest;
        if (frames.length > 0) {
          this.frames.push(...frames);
          for (const notify of this.waiters.splice(0)) notify();
        }
      }
    } catch {
      // Aborted on disconnect
    }
  }

  async waitForFrame(
    predicate: (frame: ParsedSseFrame) => boolean,
    timeoutMs = 2000,
  ): Promise<ParsedSseFrame> {
    const existing = this.frames.find(predicate);
    if (existing) return existing;

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 40);
        this.waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
      const found = this.frames.find(predicate);
      if (found) return found;
    }

    throw new Error(`Timed out waiting for SSE frame (${this.frames.length} received)`);
  }

  getAllFrames(): ParsedSseFrame[] {
    return [...this.frames];
  }

  disconnect() {
    this.closed = true;
    this.controller.abort();
  }
}

describe('GET /api/stream SSE live updates, scoping, heartbeats, and recovery', () => {
  let app: FastifyInstance;
  let baseUrl: string;
  let sseHub: SseHub;
  const createdRunIds: string[] = [];

  const trackRun = (suffix: string) => {
    const id = `${runPrefix}-${suffix}`;
    createdRunIds.push(id);
    return id;
  };

  async function postEvent(payload: Record<string, unknown>) {
    const rawBody = JSON.stringify(payload);
    return fetch(`${baseUrl}/webhooks/calls`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-signature': computeWebhookSignature(rawBody, env.WEBHOOK_SECRET),
      },
      body: rawBody,
    });
  }

  beforeAll(async () => {
    sseHub = new SseHub(prisma, env.SLA_TARGET_SECONDS, env.SLA_ALERT_THRESHOLD_PERCENT, {
      heartbeatIntervalMs: 80,
      debounceMs: 30,
    });
    app = await buildApp({ env, prisma, ownsPrisma: false, sseHub });
    baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });
  });

  afterAll(async () => {
    await app.close();
    await prisma.event.deleteMany({ where: { runId: { in: createdRunIds } } });
    await prisma.call.deleteMany({ where: { runId: { in: createdRunIds } } });
    await prisma.agent.deleteMany({ where: { runId: { in: createdRunIds } } });
    await disconnectDatabase(prisma);
  });

  it('scopes updates by run_id, supports multiple subscribers, emits heartbeats, and cleans up closed connections', async () => {
    const runA = trackRun('scope-a');
    const runB = trackRun('scope-b');

    const clientA1 = await SseTestClient.connect(`${baseUrl}/api/stream?run_id=${runA}`);
    const clientA2 = await SseTestClient.connect(`${baseUrl}/api/stream?run_id=${runA}`);
    const clientB = await SseTestClient.connect(`${baseUrl}/api/stream?run_id=${runB}`);

    // Initial snapshots arrive for all 3 clients
    const initA1 = await clientA1.waitForFrame((f) => f.event === 'snapshot');
    const initA2 = await clientA2.waitForFrame((f) => f.event === 'snapshot');
    const initB = await clientB.waitForFrame((f) => f.event === 'snapshot');
    expect((initA1.data as { stats: { total_calls: number } }).stats.total_calls).toBe(0);
    expect((initA2.data as { stats: { total_calls: number } }).stats.total_calls).toBe(0);
    expect((initB.data as { stats: { total_calls: number } }).stats.total_calls).toBe(0);

    expect(sseHub.getSubscriberCount(runA)).toBe(2);
    expect(sseHub.getSubscriberCount(runB)).toBe(1);

    // Heartbeat received
    const hb = await clientA1.waitForFrame((f) => f.comment === 'heartbeat');
    expect(hb.comment).toBe('heartbeat');

    // Ingest historical-timestamp events into runA (simulated clock, NOT Date.now())
    await postEvent({
      event_id: 'e1',
      run_id: runA,
      type: 'call.queued',
      occurred_at: '2026-01-15T23:50:00.000Z',
      call_id: 'c1',
      data: { from: '+15550100001', queue: 'support' },
    });
    await postEvent({
      event_id: 'e2',
      run_id: runA,
      type: 'call.queued',
      occurred_at: '2026-01-15T23:50:12.000Z',
      call_id: 'c2',
      data: { from: '+15550100002', queue: 'support' },
    });

    const updateA1 = await clientA1.waitForFrame(
      (f) => f.event === 'snapshot' && (f.data as { stats: { total_calls: number } }).stats.total_calls === 2,
    );
    const updateA2 = await clientA2.waitForFrame(
      (f) => f.event === 'snapshot' && (f.data as { stats: { total_calls: number } }).stats.total_calls === 2,
    );

    const snapA1 = updateA1.data as {
      simulated_now: string;
      waiting_calls: Array<{ call_id: string; wait_seconds: number }>;
    };
    // Simulated clock wait for c1 must be 12.0s (23:50:12 - 23:50:00), NOT wall-clock months
    expect(snapA1.simulated_now).toBe('2026-01-15T23:50:12.000Z');
    expect(snapA1.waiting_calls[0]).toMatchObject({ call_id: 'c1', wait_seconds: 12 });
    expect((updateA2.data as { stats: { total_calls: number } }).stats.total_calls).toBe(2);

    // Ensure runB received zero updates from runA
    const bSnapshots = clientB.getAllFrames().filter((f) => f.event === 'snapshot');
    expect(bSnapshots).toHaveLength(1);

    // Disconnect clients and confirm hub cleans up all subscribers
    clientA1.disconnect();
    clientA2.disconnect();
    clientB.disconnect();

    await new Promise((r) => setTimeout(r, 100));
    expect(sseHub.getSubscriberCount(runA)).toBe(0);
    expect(sseHub.getSubscriberCount(runB)).toBe(0);
  });

  it('recovers missed events after connection loss by delivering a fresh snapshot on reconnect', async () => {
    const runId = trackRun('reconnect');

    // Initial connection
    const firstClient = await SseTestClient.connect(`${baseUrl}/api/stream?run_id=${runId}`);
    const firstFrame = await firstClient.waitForFrame((f) => f.event === 'snapshot');
    expect(firstFrame.id).toBeDefined();

    await postEvent({
      event_id: 'e1',
      run_id: runId,
      type: 'call.queued',
      occurred_at: '2026-01-15T23:50:00.000Z',
      call_id: 'c1',
    });

    await firstClient.waitForFrame(
      (f) => f.event === 'snapshot' && (f.data as { stats: { total_calls: number } }).stats.total_calls === 1,
    );

    // Simulate connection loss
    firstClient.disconnect();
    await new Promise((r) => setTimeout(r, 60));

    // Ingest events while browser is disconnected
    await postEvent({
      event_id: 'e2',
      run_id: runId,
      type: 'call.answered',
      occurred_at: '2026-01-15T23:50:05.000Z',
      call_id: 'c1',
      agent_id: 'a1',
    });
    await postEvent({
      event_id: 'e3',
      run_id: runId,
      type: 'call.ended',
      occurred_at: '2026-01-15T23:50:40.000Z',
      call_id: 'c1',
      data: { reason: 'completed' },
    });

    // Reconnect with Last-Event-ID and verify fresh snapshot reflects all missed state
    const reconnectedClient = await SseTestClient.connect(
      `${baseUrl}/api/stream?run_id=${runId}`,
      { 'Last-Event-ID': String(firstFrame.id ?? '1') },
    );

    const recovered = await reconnectedClient.waitForFrame((f) => f.event === 'snapshot');
    const recoveredStats = (recovered.data as { stats: { total_calls: number; answered: number; waiting: number } }).stats;

    expect(recoveredStats.total_calls).toBe(1);
    expect(recoveredStats.answered).toBe(1);
    expect(recoveredStats.waiting).toBe(0);

    reconnectedClient.disconnect();
  });

  it('matches comma-separated CORS_ORIGIN dynamically on SSE streams', async () => {
    const multiCorsEnv = {
      ...env,
      CORS_ORIGIN: 'http://localhost:5173,https://dashboard.example.com',
    };
    const multiApp = await buildApp({ env: multiCorsEnv, prisma, ownsPrisma: false });
    const multiUrl = await multiApp.listen({ port: 0, host: '127.0.0.1' });

    try {
      const controller = new AbortController();
      const res = await fetch(`${multiUrl}/api/stream?run_id=${trackRun('cors')}`, {
        headers: { Origin: 'https://dashboard.example.com' },
        signal: controller.signal,
      });

      expect(res.status).toBe(200);
      expect(res.headers.get('access-control-allow-origin')).toBe(
        'https://dashboard.example.com',
      );
      expect(res.headers.get('vary')).toBe('Origin');
      controller.abort();
    } finally {
      await multiApp.close();
    }
  });
});
