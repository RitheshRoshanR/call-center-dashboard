import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createPrismaClient, disconnectDatabase } from '../src/db/prisma.js';
import { CallStateService } from '../src/modules/processing/call-state.service.js';
import { EventProjectionService } from '../src/modules/processing/event-projection.service.js';
import { EventReducer } from '../src/modules/processing/event-reducer.js';
import type { StoredEventRecord } from '../src/modules/processing/types.js';
import { computeWebhookSignature } from '../src/modules/webhooks/signature.js';

const env = { ...loadEnv(), NODE_ENV: 'test' as const };
const prisma = createPrismaClient(env.DATABASE_URL);
const testRunPrefix = `test-stage4-${Date.now()}`;

function ev(
  overrides: Partial<StoredEventRecord> & Pick<StoredEventRecord, 'eventId' | 'type'>,
): StoredEventRecord {
  return {
    runId: 'run-unit',
    occurredAt: new Date('2026-01-15T23:50:00.000Z'),
    callId: 'c1',
    agentId: null,
    payload: {},
    ...overrides,
  };
}

describe('EventReducer, CallStateService & AgentStateService (unit)', () => {
  const reducer = new EventReducer();
  const callStateService = new CallStateService();

  it('deduplicates events and reconstructs identical call state regardless of arrival order', () => {
    const tQueued = new Date('2026-01-15T23:50:00.000Z');
    const tRinging = new Date('2026-01-15T23:50:08.500Z');
    const tAnswered = new Date('2026-01-15T23:50:10.000Z');
    const tEnded = new Date('2026-01-15T23:51:00.000Z');

    const forward: StoredEventRecord[] = [
      ev({
        eventId: 'e1',
        type: 'call.queued',
        occurredAt: tQueued,
        payload: { data: { from: '+15550101', queue: 'support' } },
      }),
      ev({ eventId: 'e2', type: 'call.ringing', occurredAt: tRinging, agentId: 'a1' }),
      ev({ eventId: 'e3', type: 'call.answered', occurredAt: tAnswered, agentId: 'a1' }),
      ev({
        eventId: 'e4',
        type: 'call.ended',
        occurredAt: tEnded,
        payload: { data: { reason: 'completed' } },
      }),
    ];

    const reversedWithDupes = [
      forward[3]!,
      forward[1]!,
      forward[2]!,
      forward[3]!,
      forward[0]!,
      forward[2]!,
    ];

    const s1 = reducer.reduceCallEvents('run-unit', 'c1', forward);
    const s2 = reducer.reduceCallEvents('run-unit', 'c1', reversedWithDupes);

    expect(s1).toEqual(s2);
    expect(s1).toMatchObject({
      state: 'completed',
      caller: '+15550101',
      queue: 'support',
      queuedAt: tQueued,
      ringingAt: tRinging,
      answeredAt: tAnswered,
      endedAt: tEnded,
      endReason: 'completed',
      agentId: 'a1',
    });
    expect(callStateService.deriveState(s1)).toBe('completed');
  });

  it('never allows call.ringing to reverse a terminal completed or abandoned state', () => {
    const completedLateRinging = reducer.reduceCallEvents('run-unit', 'c1', [
      ev({
        eventId: 'e1',
        type: 'call.queued',
        occurredAt: new Date('2026-01-15T23:50:00.000Z'),
      }),
      ev({
        eventId: 'e2',
        type: 'call.answered',
        occurredAt: new Date('2026-01-15T23:50:05.000Z'),
        agentId: 'a1',
      }),
      ev({
        eventId: 'e3',
        type: 'call.ended',
        occurredAt: new Date('2026-01-15T23:50:30.000Z'),
        payload: { data: { reason: 'completed' } },
      }),
      // Even if vendor clock gave late ringing a timestamp AFTER call.ended
      ev({
        eventId: 'e4',
        type: 'call.ringing',
        occurredAt: new Date('2026-01-15T23:50:35.000Z'),
        agentId: 'a2',
      }),
    ]);

    expect(completedLateRinging.state).toBe('completed');
    expect(completedLateRinging.agentId).toBe('a1');
    expect(completedLateRinging.answeredAt).toEqual(new Date('2026-01-15T23:50:05.000Z'));

    const abandonedLateRinging = reducer.reduceCallEvents('run-unit', 'c2', [
      ev({
        eventId: 'e1',
        callId: 'c2',
        type: 'call.queued',
        occurredAt: new Date('2026-01-15T23:50:00.000Z'),
      }),
      ev({
        eventId: 'e2',
        callId: 'c2',
        type: 'call.ended',
        occurredAt: new Date('2026-01-15T23:50:25.000Z'),
        payload: { data: { reason: 'abandoned' } },
      }),
      ev({
        eventId: 'e3',
        callId: 'c2',
        type: 'call.ringing',
        occurredAt: new Date('2026-01-15T23:50:26.000Z'),
        agentId: 'a1',
      }),
    ]);

    expect(abandonedLateRinging.state).toBe('abandoned');
    expect(abandonedLateRinging.answeredAt).toBeNull();
  });

  it('handles call.answered without call.ringing and without call.queued', () => {
    const noRingingOrQueue = reducer.reduceCallEvents('run-unit', 'c1', [
      ev({
        eventId: 'e1',
        type: 'call.answered',
        occurredAt: new Date('2026-01-15T23:50:12.000Z'),
        agentId: 'a1',
      }),
    ]);

    expect(noRingingOrQueue.state).toBe('in_progress');
    expect(noRingingOrQueue.queuedAt).toBeNull();
    expect(noRingingOrQueue.ringingAt).toBeNull();
    expect(noRingingOrQueue.answeredAt).toEqual(new Date('2026-01-15T23:50:12.000Z'));
    expect(noRingingOrQueue.agentId).toBe('a1');
  });

  it('handles call.ended without call.answered and prevents abandoned calls from counting as answered', () => {
    const abandoned = reducer.reduceCallEvents('run-unit', 'c-abandoned', [
      ev({
        eventId: 'e1',
        callId: 'c-abandoned',
        type: 'call.queued',
        occurredAt: new Date('2026-01-15T23:50:00.000Z'),
      }),
      ev({
        eventId: 'e2',
        callId: 'c-abandoned',
        type: 'call.ended',
        occurredAt: new Date('2026-01-15T23:50:15.000Z'),
        payload: { data: { reason: 'abandoned' } },
      }),
      // Terminal state protection prevents later answered event from resurrecting an abandoned call
      ev({
        eventId: 'e3',
        callId: 'c-abandoned',
        type: 'call.answered',
        occurredAt: new Date('2026-01-15T23:50:20.000Z'),
        agentId: 'a1',
      }),
    ]);

    expect(abandoned.state).toBe('abandoned');
    expect(abandoned.answeredAt).toBeNull();

    // If a call WAS answered first, a conflicting abandoned endReason does not turn it abandoned
    const answeredThenConflictingEnd = reducer.reduceCallEvents('run-unit', 'c-answered', [
      ev({
        eventId: 'e1',
        callId: 'c-answered',
        type: 'call.answered',
        occurredAt: new Date('2026-01-15T23:50:05.000Z'),
        agentId: 'a1',
      }),
      ev({
        eventId: 'e2',
        callId: 'c-answered',
        type: 'call.ended',
        occurredAt: new Date('2026-01-15T23:50:15.000Z'),
        payload: { data: { reason: 'abandoned' } },
      }),
    ]);

    expect(answeredThenConflictingEnd.answeredAt).not.toBeNull();
    expect(answeredThenConflictingEnd.state).toBe('completed');
    expect(answeredThenConflictingEnd.endReason).toBe('completed');

    // call.ended(completed) without call.answered transitions to terminal completed with answeredAt = null
    const endedCompletedWithoutAnswer = reducer.reduceCallEvents('run-unit', 'c-no-ans', [
      ev({
        eventId: 'e1',
        callId: 'c-no-ans',
        type: 'call.ended',
        occurredAt: new Date('2026-01-15T23:50:30.000Z'),
        payload: { data: { reason: 'completed' } },
      }),
    ]);

    expect(endedCompletedWithoutAnswer.state).toBe('completed');
    expect(endedCompletedWithoutAnswer.answeredAt).toBeNull();
  });

  it('handles multiple events with identical occurred_at timestamps deterministically', () => {
    const sameTs = new Date('2026-01-15T23:50:10.000Z');
    const callEvents: StoredEventRecord[] = [
      ev({
        eventId: 'e4',
        type: 'call.ended',
        occurredAt: sameTs,
        payload: { data: { reason: 'completed' } },
      }),
      ev({ eventId: 'e3', type: 'call.answered', occurredAt: sameTs, agentId: 'a1' }),
      ev({ eventId: 'e2', type: 'call.ringing', occurredAt: sameTs, agentId: 'a1' }),
      ev({ eventId: 'e1', type: 'call.queued', occurredAt: sameTs }),
    ];

    const a = reducer.reduceCallEvents('run-unit', 'c1', callEvents);
    const b = reducer.reduceCallEvents('run-unit', 'c1', [...callEvents].reverse());

    expect(a).toEqual(b);
    expect(a.state).toBe('completed');
    expect(a.answeredAt).toEqual(sameTs);

    // Same-millisecond agent status changes break ties deterministically by eventId
    const agentEvents: StoredEventRecord[] = [
      ev({
        eventId: 'e-b',
        callId: null,
        agentId: 'a1',
        type: 'agent.status_changed',
        occurredAt: sameTs,
        payload: { data: { status: 'on_call', name: 'Agent 1' } },
      }),
      ev({
        eventId: 'e-a',
        callId: null,
        agentId: 'a1',
        type: 'agent.status_changed',
        occurredAt: sameTs,
        payload: { data: { status: 'available', name: 'Agent 1' } },
      }),
    ];

    const agentOrder1 = reducer.reduceAgentEvents('run-unit', 'a1', agentEvents);
    const agentOrder2 = reducer.reduceAgentEvents('run-unit', 'a1', [...agentEvents].reverse());

    expect(agentOrder1).toEqual(agentOrder2);
    expect(agentOrder1.status).toBe('on_call');
  });
});

describe('EventProjectionService end-to-end persistence and replay', () => {
  let app: FastifyInstance;
  const projectionService = new EventProjectionService();
  const createdRunIds: string[] = [];

  const trackRun = (suffix: string) => {
    const runId = `${testRunPrefix}-${suffix}`;
    createdRunIds.push(runId);
    return runId;
  };

  async function sendWebhook(payload: Record<string, unknown>) {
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
  });

  afterAll(async () => {
    await prisma.event.deleteMany({ where: { runId: { in: createdRunIds } } });
    await prisma.call.deleteMany({ where: { runId: { in: createdRunIds } } });
    await prisma.agent.deleteMany({ where: { runId: { in: createdRunIds } } });
    await app.close();
    await disconnectDatabase(prisma);
  });

  it('produces identical database projections for forward vs out-of-order delivery and rebuilds cleanly from events', async () => {
    const runForward = trackRun('fwd');
    const runShuffled = trackRun('shuf');

    const buildStream = (runId: string) => [
      {
        event_id: 'e1',
        run_id: runId,
        type: 'agent.status_changed',
        occurred_at: '2026-01-15T23:49:00.000Z',
        agent_id: 'a1',
        data: { status: 'available', name: 'Agent 1' },
      },
      {
        event_id: 'e2',
        run_id: runId,
        type: 'call.queued',
        occurred_at: '2026-01-15T23:50:00.000Z',
        call_id: 'c1',
        data: { from: '+15550100001', queue: 'support' },
      },
      {
        event_id: 'e3',
        run_id: runId,
        type: 'call.ringing',
        occurred_at: '2026-01-15T23:50:08.500Z',
        call_id: 'c1',
        agent_id: 'a1',
      },
      {
        event_id: 'e4',
        run_id: runId,
        type: 'call.answered',
        occurred_at: '2026-01-15T23:50:10.000Z',
        call_id: 'c1',
        agent_id: 'a1',
      },
      {
        event_id: 'e5',
        run_id: runId,
        type: 'agent.status_changed',
        occurred_at: '2026-01-15T23:50:10.001Z',
        agent_id: 'a1',
        data: { status: 'on_call', name: 'Agent 1' },
      },
      {
        event_id: 'e6',
        run_id: runId,
        type: 'call.ended',
        occurred_at: '2026-01-15T23:51:10.000Z',
        call_id: 'c1',
        data: { reason: 'completed' },
      },
      {
        event_id: 'e7',
        run_id: runId,
        type: 'agent.status_changed',
        occurred_at: '2026-01-15T23:51:10.001Z',
        agent_id: 'a1',
        data: { status: 'available', name: 'Agent 1' },
      },
    ];

    for (const payload of buildStream(runForward)) {
      const res = await sendWebhook(payload);
      expect(res.statusCode).toBe(200);
    }

    // Reversed + duplicate delivery
    const shuffled = [...buildStream(runShuffled)].reverse();
    shuffled.splice(2, 0, shuffled[0]!);
    for (const payload of shuffled) {
      const res = await sendWebhook(payload);
      expect(res.statusCode).toBe(200);
    }

    const [callFwd, callShuf, agentFwd, agentShuf] = await Promise.all([
      prisma.call.findUnique({ where: { runId_callId: { runId: runForward, callId: 'c1' } } }),
      prisma.call.findUnique({ where: { runId_callId: { runId: runShuffled, callId: 'c1' } } }),
      prisma.agent.findUnique({
        where: { runId_agentId: { runId: runForward, agentId: 'a1' } },
      }),
      prisma.agent.findUnique({
        where: { runId_agentId: { runId: runShuffled, agentId: 'a1' } },
      }),
    ]);

    expect(callFwd).not.toBeNull();
    expect(callShuf).toMatchObject({
      callId: callFwd?.callId,
      caller: callFwd?.caller,
      queue: callFwd?.queue,
      queuedAt: callFwd?.queuedAt,
      ringingAt: callFwd?.ringingAt,
      answeredAt: callFwd?.answeredAt,
      endedAt: callFwd?.endedAt,
      endReason: callFwd?.endReason,
      agentId: callFwd?.agentId,
    });
    expect(agentFwd?.status).toBe('available');
    expect(agentShuf?.status).toBe('available');
    expect(agentShuf?.statusAt).toEqual(agentFwd?.statusAt);

    // Rebuild projections from persisted Event ledger and confirm exact parity
    await projectionService.rebuildRunProjections(prisma, runShuffled);
    const rebuiltCall = await prisma.call.findUnique({
      where: { runId_callId: { runId: runShuffled, callId: 'c1' } },
    });
    const rebuiltAgent = await prisma.agent.findUnique({
      where: { runId_agentId: { runId: runShuffled, agentId: 'a1' } },
    });

    expect(rebuiltCall).toMatchObject({
      queuedAt: callFwd?.queuedAt,
      ringingAt: callFwd?.ringingAt,
      answeredAt: callFwd?.answeredAt,
      endedAt: callFwd?.endedAt,
      endReason: callFwd?.endReason,
      agentId: callFwd?.agentId,
    });
    expect(rebuiltAgent?.status).toBe('available');
  });

  it('does not materialize unannounced agents from call.answered events', async () => {
    const runId = trackRun('unannounced');

    await sendWebhook({
      event_id: 'e1',
      run_id: runId,
      type: 'call.queued',
      occurred_at: '2026-01-15T23:50:00.000Z',
      call_id: 'c1',
      data: { from: '+15550100001', queue: 'support' },
    });
    await sendWebhook({
      event_id: 'e2',
      run_id: runId,
      type: 'call.answered',
      occurred_at: '2026-01-15T23:50:10.000Z',
      call_id: 'c1',
      agent_id: 'silent-agent',
    });

    const agentsCount = await prisma.agent.count({ where: { runId } });
    expect(agentsCount).toBe(0);

    const call = await prisma.call.findUnique({
      where: { runId_callId: { runId, callId: 'c1' } },
    });
    expect(call?.agentId).toBe('silent-agent');
  });
});
