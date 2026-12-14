import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createPrismaClient, disconnectDatabase } from '../src/db/prisma.js';
import { clearRuns } from '../src/modules/runs/runs.service.js';
import { computeWebhookSignature } from '../src/modules/webhooks/signature.js';

const env = { ...loadEnv(), NODE_ENV: 'test' as const };
const prisma = createPrismaClient(env.DATABASE_URL);
const runId = `test-stage6-runs-${Date.now()}`;

describe('Runs, dashboard snapshot, call timeline, and SSE stream', () => {
  let app: FastifyInstance;

  async function postEvent(payload: Record<string, unknown>) {
    const rawBody = JSON.stringify(payload);
    return app.inject({
      method: 'POST',
      url: '/webhooks/calls',
      headers: {
        'content-type': 'application/json',
        'x-signature': computeWebhookSignature(rawBody, env.WEBHOOK_SECRET),
      },
      payload: rawBody,
    });
  }

  beforeAll(async () => {
    app = await buildApp({ env, prisma, ownsPrisma: false });
    await app.ready();

    // Seed an out-of-order run with a waiting call, an answered call, and an announced agent
    await postEvent({
      event_id: 'e3',
      run_id: runId,
      type: 'call.answered',
      occurred_at: '2026-01-15T23:50:15.000Z',
      call_id: 'c-answered',
      agent_id: 'a1',
    });
    await postEvent({
      event_id: 'e1',
      run_id: runId,
      type: 'agent.status_changed',
      occurred_at: '2026-01-15T23:49:00.000Z',
      agent_id: 'a1',
      data: { status: 'on_call', name: 'Agent 1' },
    });
    await postEvent({
      event_id: 'e2',
      run_id: runId,
      type: 'call.queued',
      occurred_at: '2026-01-15T23:50:00.000Z',
      call_id: 'c-answered',
      data: { from: '+15550100001', queue: 'support' },
    });
    await postEvent({
      event_id: 'e4',
      run_id: runId,
      type: 'call.queued',
      occurred_at: '2026-01-15T23:50:10.000Z',
      call_id: 'c-waiting',
      data: { from: '+15550100002', queue: 'billing' },
    });
    await postEvent({
      event_id: 'e5',
      run_id: runId,
      type: 'call.ringing',
      occurred_at: '2026-01-15T23:50:35.000Z',
      call_id: 'c-waiting',
      agent_id: 'a1',
    });
  });

  afterAll(async () => {
    await prisma.event.deleteMany({ where: { runId } });
    await prisma.call.deleteMany({ where: { runId } });
    await prisma.agent.deleteMany({ where: { runId } });
    await app.close();
    await disconnectDatabase(prisma);
  });

  it('lists runs via GET /api/runs', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/runs' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    const match = body.runs.find((r: { run_id: string }) => r.run_id === runId);
    expect(match).toBeDefined();
    expect(match.total_calls).toBe(2);
    expect(match.event_count).toBe(5);
  });

  it('returns simulated-clock dashboard snapshot via GET /api/runs/:runId/dashboard', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/runs/${encodeURIComponent(runId)}/dashboard`,
    });
    expect(res.statusCode).toBe(200);

    const snapshot = res.json();
    expect(snapshot.run_id).toBe(runId);
    expect(snapshot.simulated_now).toBe('2026-01-15T23:50:35.000Z');
    expect(snapshot.stats.waiting).toBe(1);
    expect(snapshot.stats.in_progress).toBe(1);
    // Waiting call queued at 23:50:10 with simulated_now 23:50:35 -> 25s waiting
    expect(snapshot.waiting_calls).toHaveLength(1);
    expect(snapshot.waiting_calls[0]).toMatchObject({
      call_id: 'c-waiting',
      caller: '+15550100002',
      queue: 'billing',
      status: 'ringing',
      agent_id: 'a1',
      agent_name: 'Agent 1',
      wait_seconds: 25,
    });
    expect(snapshot.agents).toHaveLength(1);
    expect(snapshot.sla_trend).toHaveLength(1);
    expect(snapshot.sla_trend[0].sla_percent).toBe(100);
  });

  it('returns chronological call event timeline via GET /api/runs/:runId/calls/:callId/events', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/runs/${encodeURIComponent(runId)}/calls/c-answered/events`,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.events.map((e: { type: string }) => e.type)).toEqual([
      'call.queued',
      'call.answered',
    ]);
  });

  it('returns run-wide event stream ordered newest-first via GET /api/runs/:runId/events', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/runs/${encodeURIComponent(runId)}/events?limit=10`,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.run_id).toBe(runId);
    expect(body.events).toHaveLength(5);
    expect(body.events[0].event_id).toBe('e5');
    expect(body.events[4].event_id).toBe('e1');
  });

  it('streams initial snapshot over SSE on GET /api/stream', async () => {
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const controller = new AbortController();

    const response = await fetch(`${address}/api/stream?run_id=${encodeURIComponent(runId)}`, {
      signal: controller.signal,
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');

    const reader = response.body!.getReader();
    const { value } = await reader.read();
    const chunk = new TextDecoder().decode(value);
    controller.abort();

    expect(chunk).toContain('event: snapshot');
    expect(chunk).toContain(`"run_id":"${runId}"`);
  });

  it('clearRuns scopes deletions when keepRunId is provided', async () => {
    const calls: unknown[] = [];
    const mockPrisma = {
      $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          call: { deleteMany: async (arg: unknown) => calls.push(['call', arg]) },
          agent: { deleteMany: async (arg: unknown) => calls.push(['agent', arg]) },
          event: {
            deleteMany: async (arg: unknown) => {
              calls.push(['event', arg]);
              return { count: 12 };
            },
          },
        }),
    } as unknown as Parameters<typeof clearRuns>[0];

    const res = await clearRuns(mockPrisma, 'keep-run-1');
    expect(res.deleted_events).toBe(12);
    expect(calls).toEqual([
      ['call', { where: { runId: { not: 'keep-run-1' } } }],
      ['agent', { where: { runId: { not: 'keep-run-1' } } }],
      ['event', { where: { runId: { not: 'keep-run-1' } } }],
    ]);
  });

  it('requires ADMIN_API_TOKEN for DELETE /api/runs and rejects unauthorized origins on SSE', async () => {
    const disabledRes = await app.inject({ method: 'DELETE', url: '/api/runs' });
    expect(disabledRes.statusCode).toBe(403);
    expect(disabledRes.json()).toMatchObject({ error: 'ADMIN_ACTION_DISABLED' });

    const adminToken = 'audit-admin-secret-token';
    const protectedApp = await buildApp({
      env: { ...env, ADMIN_API_TOKEN: adminToken },
      prisma,
      ownsPrisma: false,
    });

    try {
      const missingAuth = await protectedApp.inject({ method: 'DELETE', url: '/api/runs' });
      expect(missingAuth.statusCode).toBe(401);

      const wrongAuth = await protectedApp.inject({
        method: 'DELETE',
        url: '/api/runs',
        headers: { authorization: 'Bearer wrong-token' },
      });
      expect(wrongAuth.statusCode).toBe(401);

      const badParam = await protectedApp.inject({
        method: 'GET',
        url: `/api/stats?run_id=${'a'.repeat(129)}`,
      });
      expect(badParam.statusCode).toBe(400);

      const address = await protectedApp.listen({ port: 0, host: '127.0.0.1' });
      const controller = new AbortController();
      const sseRes = await fetch(`${address}/api/stream?run_id=${encodeURIComponent(runId)}`, {
        headers: { origin: 'https://untrusted.example' },
        signal: controller.signal,
      });
      expect(sseRes.headers.get('access-control-allow-origin')).toBeNull();
      controller.abort();
    } finally {
      await protectedApp.close();
    }

    // Verify 200 on authorized DELETE /api/runs using an isolated mock Prisma so parallel suites stay isolated
    const mockDeletes: unknown[] = [];
    const mockPrisma = {
      $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          call: { deleteMany: async (arg: unknown) => mockDeletes.push(['call', arg]) },
          agent: { deleteMany: async (arg: unknown) => mockDeletes.push(['agent', arg]) },
          event: {
            deleteMany: async (arg: unknown) => {
              mockDeletes.push(['event', arg]);
              return { count: 7 };
            },
          },
        }),
    } as unknown as Parameters<typeof clearRuns>[0];

    const isolatedAdminApp = await buildApp({
      env: { ...env, ADMIN_API_TOKEN: adminToken },
      prisma: mockPrisma,
      ownsPrisma: false,
    });
    try {
      const allowedDelete = await isolatedAdminApp.inject({
        method: 'DELETE',
        url: `/api/runs?keep=${encodeURIComponent(runId)}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(allowedDelete.statusCode).toBe(200);
      expect(allowedDelete.json()).toEqual({ deleted_events: 7 });
      expect(mockDeletes).toHaveLength(3);
    } finally {
      await isolatedAdminApp.close();
    }
  });
});
