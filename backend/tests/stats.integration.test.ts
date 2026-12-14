import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createPrismaClient, disconnectDatabase } from '../src/db/prisma.js';
import { computeWebhookSignature } from '../src/modules/webhooks/signature.js';
import { build, CHECKS } from '../../simulator/sim.mjs';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const simPath = path.resolve(__dirname, '../../simulator/sim.mjs');

const env = { ...loadEnv(), NODE_ENV: 'test' as const };
const prisma = createPrismaClient(env.DATABASE_URL);
const testRunPrefix = `test-stage5-${Date.now()}`;

describe('GET /api/stats integration and sim.mjs parity', () => {
  let app: FastifyInstance;
  const createdRunIds: string[] = [];

  const trackRun = (suffix: string) => {
    const runId = `${testRunPrefix}-${suffix}`;
    createdRunIds.push(runId);
    return runId;
  };

  async function postRawWebhook(rawBody: string) {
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

  async function postEvent(payload: Record<string, unknown>) {
    return postRawWebhook(JSON.stringify(payload));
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

  it('returns 400 when run_id query parameter is missing', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/stats' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('MISSING_RUN_ID');
  });

  it('returns exact zero metrics for an unknown/empty run_id', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/stats?run_id=${trackRun('nonexistent')}`,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      total_calls: 0,
      answered: 0,
      abandoned: 0,
      in_progress: 0,
      waiting: 0,
      avg_wait_seconds: 0,
      sla_percent: 0,
      agents: { available: 0, on_call: 0, break: 0, offline: 0 },
    });
  });

  it('handles missing queued events, exact 20.000s vs 20.001s SLA boundary, abandoned denominator, unannounced agents, and run isolation', async () => {
    const runA = trackRun('edge-a');
    const runB = trackRun('edge-b');

    // Run A: 1 answered in exactly 20.000s, 1 answered in 20.001s, 1 answered without queued, 1 abandoned, 1 unannounced agent
    const eventsA = [
      {
        event_id: 'e1',
        run_id: runA,
        type: 'call.queued',
        occurred_at: '2026-01-15T23:50:00.000Z',
        call_id: 'c-20s',
      },
      {
        event_id: 'e2',
        run_id: runA,
        type: 'call.answered',
        occurred_at: '2026-01-15T23:50:20.000Z',
        call_id: 'c-20s',
        agent_id: 'silent-agent',
      },
      {
        event_id: 'e3',
        run_id: runA,
        type: 'call.ended',
        occurred_at: '2026-01-15T23:51:00.000Z',
        call_id: 'c-20s',
        data: { reason: 'completed' },
      },
      {
        event_id: 'e4',
        run_id: runA,
        type: 'call.queued',
        occurred_at: '2026-01-15T23:51:00.000Z',
        call_id: 'c-20001ms',
      },
      {
        event_id: 'e5',
        run_id: runA,
        type: 'call.answered',
        occurred_at: '2026-01-15T23:51:20.001Z',
        call_id: 'c-20001ms',
        agent_id: 'silent-agent',
      },
      {
        event_id: 'e6',
        run_id: runA,
        type: 'call.answered',
        occurred_at: '2026-01-15T23:52:00.000Z',
        call_id: 'c-no-queue',
        agent_id: 'silent-agent',
      },
      {
        event_id: 'e7',
        run_id: runA,
        type: 'call.queued',
        occurred_at: '2026-01-15T23:53:00.000Z',
        call_id: 'c-abandoned',
      },
      {
        event_id: 'e8',
        run_id: runA,
        type: 'call.ended',
        occurred_at: '2026-01-15T23:53:05.000Z',
        call_id: 'c-abandoned',
        data: { reason: 'abandoned' },
      },
    ];

    // Run B: isolated separate run with 1 waiting call and 1 available agent
    const eventsB = [
      {
        event_id: 'e1',
        run_id: runB,
        type: 'agent.status_changed',
        occurred_at: '2026-01-15T23:50:00.000Z',
        agent_id: 'a1',
        data: { status: 'available', name: 'Agent B' },
      },
      {
        event_id: 'e2',
        run_id: runB,
        type: 'call.queued',
        occurred_at: '2026-01-15T23:50:05.000Z',
        call_id: 'c-wait',
      },
    ];

    for (const payload of [...eventsA, ...eventsB]) {
      const res = await postEvent(payload);
      expect(res.statusCode).toBe(200);
    }

    const statsA = (await app.inject({ method: 'GET', url: `/api/stats?run_id=${runA}` })).json();
    // avg_wait_seconds = (20.000 + 20.001) / 2 = 20.0005 -> 20.0
    // sla_percent = 1 / (3 answered + 1 abandoned) * 100 = 25.0
    expect(statsA).toEqual({
      total_calls: 4,
      answered: 3,
      abandoned: 1,
      in_progress: 2,
      waiting: 0,
      avg_wait_seconds: 20,
      sla_percent: 25,
      agents: { available: 0, on_call: 0, break: 0, offline: 0 },
    });

    const statsB = (await app.inject({ method: 'GET', url: `/api/stats?run_id=${runB}` })).json();
    expect(statsB).toEqual({
      total_calls: 1,
      answered: 0,
      abandoned: 0,
      in_progress: 0,
      waiting: 1,
      avg_wait_seconds: 0,
      sla_percent: 0,
      agents: { available: 1, on_call: 0, break: 0, offline: 0 },
    });
  });

  it('matches sim.mjs --dry-run --pack all expected metrics across all 10 checks', async () => {
    const { stdout } = await execFileAsync(process.execPath, [
      simPath,
      '--dry-run',
      '--pack',
      'all',
      '--seed',
      '1',
    ]);
    const dryRunList = JSON.parse(stdout) as Array<{
      check: string;
      expected: Record<string, number>;
    }>;
    const expectedByCheck = new Map(dryRunList.map((entry) => [entry.check, entry.expected]));

    const checkNames = Object.keys(CHECKS);
    for (let idx = 0; idx < checkNames.length; idx++) {
      const checkName = checkNames[idx]!;
      const runId = trackRun(`sim-${checkName}`);
      const { plan } = build(checkName, 1 + idx, runId);
      const expected = expectedByCheck.get(checkName)!;

      for (const item of plan) {
        const res = await postRawWebhook(item.body);
        expect(res.statusCode).toBe(200);
      }

      const statsRes = await app.inject({
        method: 'GET',
        url: `/api/stats?run_id=${encodeURIComponent(runId)}`,
      });
      expect(statsRes.statusCode).toBe(200);

      const actual = statsRes.json();
      expect(actual).toEqual({
        total_calls: expected.total_calls,
        answered: expected.answered,
        abandoned: expected.abandoned,
        in_progress: expected.in_progress,
        waiting: expected.waiting,
        avg_wait_seconds: expected.avg_wait_seconds,
        sla_percent: expected.sla_percent,
        agents: {
          available: expected['agents.available'],
          on_call: expected['agents.on_call'],
          break: expected['agents.break'],
          offline: expected['agents.offline'],
        },
      });
    }
  });
});
