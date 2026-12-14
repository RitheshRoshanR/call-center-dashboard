import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createPrismaClient, disconnectDatabase } from '../src/db/prisma.js';
import { computeWebhookSignature } from '../src/modules/webhooks/signature.js';

const env = { ...loadEnv(), NODE_ENV: 'test' as const };
const prisma = createPrismaClient(env.DATABASE_URL);
const testRunPrefix = `test-stage3-${Date.now()}`;

function sign(rawBody: string, secret = env.WEBHOOK_SECRET): string {
  return computeWebhookSignature(rawBody, secret);
}

describe('POST /webhooks/calls', () => {
  let app: FastifyInstance;
  const createdRunIds: string[] = [];

  const trackRun = (suffix: string) => {
    const runId = `${testRunPrefix}-${suffix}`;
    createdRunIds.push(runId);
    return runId;
  };

  beforeAll(async () => {
    app = await buildApp({ env, prisma, ownsPrisma: false });
    await app.ready();
  });

  afterAll(async () => {
    await prisma.event.deleteMany({ where: { runId: { in: createdRunIds } } });
    await prisma.call.deleteMany({ where: { runId: { in: createdRunIds } } });
    await prisma.agent.deleteMany({ where: { runId: { in: createdRunIds } } });
    await app.close();
    await disconnectDatabase(prisma);
  });

  it('accepts a valid signed webhook with raw formatting preserved and persists event + projection', async () => {
    const runId = trackRun('valid');
    // Deliberately non-compact whitespace to verify HMAC uses exact raw body bytes
    const rawBody = `{
      "event_id" : "e-valid-1",
      "run_id"   : "${runId}",
      "type"     : "call.queued",
      "occurred_at": "2026-01-15T23:50:05.123Z",
      "call_id"  : "c-1",
      "data"     : { "from": "+15550100001", "queue": "support", "extra_vendor_field": true }
    }`;

    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/calls',
      headers: {
        'content-type': 'application/json',
        'x-signature': sign(rawBody),
      },
      payload: rawBody,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      status: 'accepted',
      runId,
      eventId: 'e-valid-1',
      type: 'call.queued',
    });

    const storedEvent = await prisma.event.findUnique({
      where: { runId_eventId: { runId, eventId: 'e-valid-1' } },
    });
    expect(storedEvent).not.toBeNull();
    expect(storedEvent?.occurredAt.toISOString()).toBe('2026-01-15T23:50:05.123Z');
    expect(storedEvent?.payload).toMatchObject({
      data: { from: '+15550100001', queue: 'support', extra_vendor_field: true },
    });

    const storedCall = await prisma.call.findUnique({
      where: { runId_callId: { runId, callId: 'c-1' } },
    });
    expect(storedCall).toMatchObject({
      runId,
      callId: 'c-1',
      caller: '+15550100001',
      queue: 'support',
    });
    expect(storedCall?.queuedAt?.toISOString()).toBe('2026-01-15T23:50:05.123Z');
  });

  it('rejects invalid signature with 401 and does not store the event', async () => {
    const runId = trackRun('bad-sig');
    const rawBody = JSON.stringify({
      event_id: 'e-bad-sig',
      run_id: runId,
      type: 'call.queued',
      occurred_at: '2026-01-15T23:50:00.000Z',
      call_id: 'c-1',
    });

    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/calls',
      headers: {
        'content-type': 'application/json',
        'x-signature': sign(rawBody, 'wrong-secret'),
      },
      payload: rawBody,
    });

    expect(res.statusCode).toBe(401);
    const count = await prisma.event.count({ where: { runId } });
    expect(count).toBe(0);
  });

  it('rejects missing signature with 401 and does not store the event', async () => {
    const runId = trackRun('missing-sig');
    const rawBody = JSON.stringify({
      event_id: 'e-no-sig',
      run_id: runId,
      type: 'call.queued',
      occurred_at: '2026-01-15T23:50:00.000Z',
      call_id: 'c-1',
    });

    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/calls',
      headers: { 'content-type': 'application/json' },
      payload: rawBody,
    });

    expect(res.statusCode).toBe(401);
    const count = await prisma.event.count({ where: { runId } });
    expect(count).toBe(0);
  });

  it('returns 400 for invalid JSON even when signature is valid', async () => {
    const rawBody = '{"event_id": "broken"';

    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/calls',
      headers: {
        'content-type': 'application/json',
        'x-signature': sign(rawBody),
      },
      payload: rawBody,
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('INVALID_JSON');
  });

  it('returns 400 for missing required fields and never stores invalid events', async () => {
    const runId = trackRun('missing-fields');
    const payloads = [
      // Missing run_id
      JSON.stringify({
        event_id: 'e-missing-run',
        type: 'call.queued',
        occurred_at: '2026-01-15T23:50:00.000Z',
        call_id: 'c-1',
      }),
      // Missing call_id for call.queued
      JSON.stringify({
        event_id: 'e-missing-call',
        run_id: runId,
        type: 'call.queued',
        occurred_at: '2026-01-15T23:50:00.000Z',
      }),
      // Missing agent_id for call.answered
      JSON.stringify({
        event_id: 'e-missing-agent',
        run_id: runId,
        type: 'call.answered',
        occurred_at: '2026-01-15T23:50:00.000Z',
        call_id: 'c-1',
      }),
      // Missing data.reason for call.ended
      JSON.stringify({
        event_id: 'e-missing-reason',
        run_id: runId,
        type: 'call.ended',
        occurred_at: '2026-01-15T23:50:00.000Z',
        call_id: 'c-1',
      }),
    ];

    for (const rawBody of payloads) {
      const res = await app.inject({
        method: 'POST',
        url: '/webhooks/calls',
        headers: {
          'content-type': 'application/json',
          'x-signature': sign(rawBody),
        },
        payload: rawBody,
      });

      expect(res.statusCode).toBe(400);
    }

    expect(await prisma.event.count({ where: { runId } })).toBe(0);
  });

  it('returns 400 for unparseable or invalid calendar timestamps and does not store', async () => {
    const runId = trackRun('bad-ts');

    for (const badTs of ['not-a-timestamp', '1234567890', '2026-02-30T12:00:00Z']) {
      const rawBody = JSON.stringify({
        event_id: `e-bad-ts-${badTs}`,
        run_id: runId,
        type: 'call.queued',
        occurred_at: badTs,
        call_id: 'c-1',
      });

      const res = await app.inject({
        method: 'POST',
        url: '/webhooks/calls',
        headers: {
          'content-type': 'application/json',
          'x-signature': sign(rawBody),
        },
        payload: rawBody,
      });

      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe('INVALID_TIMESTAMP');
    }

    expect(await prisma.event.count({ where: { runId } })).toBe(0);
  });

  it('returns 2xx for unknown event types with valid common fields without storing or processing', async () => {
    const runId = trackRun('unknown-type');
    const rawBody = JSON.stringify({
      event_id: 'e-unknown-1',
      run_id: runId,
      type: 'recording.transcribed',
      occurred_at: '2026-01-15T23:50:00.000Z',
      call_id: 'c-1',
    });

    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/calls',
      headers: {
        'content-type': 'application/json',
        'x-signature': sign(rawBody),
      },
      payload: rawBody,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      status: 'ignored',
      runId,
      eventId: 'e-unknown-1',
      type: 'recording.transcribed',
    });
    expect(await prisma.event.count({ where: { runId } })).toBe(0);
  });

  it('handles sequential and concurrent duplicate deliveries idempotently', async () => {
    const runId = trackRun('duplicates');
    const rawBody = JSON.stringify({
      event_id: 'e-dup-1',
      run_id: runId,
      type: 'agent.status_changed',
      occurred_at: '2026-01-15T23:51:00.000Z',
      agent_id: 'a-1',
      data: { status: 'available', name: 'Agent 1' },
    });
    const sig = sign(rawBody);

    // Concurrent duplicate deliveries
    const [r1, r2, r3] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/webhooks/calls',
        headers: { 'content-type': 'application/json', 'x-signature': sig },
        payload: rawBody,
      }),
      app.inject({
        method: 'POST',
        url: '/webhooks/calls',
        headers: { 'content-type': 'application/json', 'x-signature': sig },
        payload: rawBody,
      }),
      app.inject({
        method: 'POST',
        url: '/webhooks/calls',
        headers: { 'content-type': 'application/json', 'x-signature': sig },
        payload: rawBody,
      }),
    ]);

    const statuses = [r1.statusCode, r2.statusCode, r3.statusCode];
    expect(statuses).toEqual([200, 200, 200]);

    const outcomes = [r1.json().status, r2.json().status, r3.json().status].sort();
    expect(outcomes).toEqual(['accepted', 'duplicate', 'duplicate']);

    // Sequential duplicate delivery
    const r4 = await app.inject({
      method: 'POST',
      url: '/webhooks/calls',
      headers: { 'content-type': 'application/json', 'x-signature': sig },
      payload: rawBody,
    });
    expect(r4.statusCode).toBe(200);
    expect(r4.json().status).toBe('duplicate');

    expect(await prisma.event.count({ where: { runId } })).toBe(1);
    expect(await prisma.agent.count({ where: { runId } })).toBe(1);
  });

  it('allows the same event_id across different runs without conflict', async () => {
    const run1 = trackRun('cross-run-1');
    const run2 = trackRun('cross-run-2');

    const body1 = JSON.stringify({
      event_id: 'shared-event-id',
      run_id: run1,
      type: 'call.queued',
      occurred_at: '2026-01-15T23:50:00.000Z',
      call_id: 'c-1',
    });
    const body2 = JSON.stringify({
      event_id: 'shared-event-id',
      run_id: run2,
      type: 'call.queued',
      occurred_at: '2026-01-15T23:50:05.000Z',
      call_id: 'c-1',
    });

    const [res1, res2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/webhooks/calls',
        headers: { 'content-type': 'application/json', 'x-signature': sign(body1) },
        payload: body1,
      }),
      app.inject({
        method: 'POST',
        url: '/webhooks/calls',
        headers: { 'content-type': 'application/json', 'x-signature': sign(body2) },
        payload: body2,
      }),
    ]);

    expect(res1.statusCode).toBe(200);
    expect(res1.json().status).toBe('accepted');
    expect(res2.statusCode).toBe(200);
    expect(res2.json().status).toBe('accepted');

    expect(await prisma.event.count({ where: { runId: { in: [run1, run2] } } })).toBe(2);
    expect(await prisma.call.count({ where: { runId: { in: [run1, run2] } } })).toBe(2);
  });
});
