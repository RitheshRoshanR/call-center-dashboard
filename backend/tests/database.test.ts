import { afterAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import {
  checkDatabaseHealth,
  connectDatabase,
  createPrismaClient,
  disconnectDatabase,
  isDatabaseConnectionError,
} from '../src/db/prisma.js';

const env = loadEnv();
const prisma = createPrismaClient(env.DATABASE_URL);
const testRunA = `test-stage2-a-${Date.now()}`;
const testRunB = `test-stage2-b-${Date.now()}`;

describe('Database connectivity and schema constraints', () => {
  afterAll(async () => {
    await prisma.event
      .deleteMany({ where: { runId: { in: [testRunA, testRunB] } } })
      .catch(() => undefined);
    await disconnectDatabase(prisma);
  });

  it('connects to PostgreSQL and passes health probe', async () => {
    await expect(connectDatabase(prisma)).resolves.toBeUndefined();

    const health = await checkDatabaseHealth(prisma);
    expect(health.ok).toBe(true);
    if (health.ok) {
      expect(health.latencyMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('allows identical eventId across different runs and rejects duplicates within the same run', async () => {
    const occurredAt = new Date('2026-01-15T23:50:00.000Z');

    await prisma.event.create({
      data: {
        eventId: 'e1',
        runId: testRunA,
        type: 'call.queued',
        occurredAt,
        callId: 'c1',
        payload: { event_id: 'e1', run_id: testRunA },
      },
    });

    await prisma.event.create({
      data: {
        eventId: 'e1',
        runId: testRunB,
        type: 'call.queued',
        occurredAt,
        callId: 'c1',
        payload: { event_id: 'e1', run_id: testRunB },
      },
    });

    await expect(
      prisma.event.create({
        data: {
          eventId: 'e1',
          runId: testRunA,
          type: 'call.queued',
          occurredAt,
          callId: 'c1',
          payload: { event_id: 'e1', run_id: testRunA },
        },
      }),
    ).rejects.toThrow();
  });

  it('reports connection failure cleanly when PostgreSQL is unreachable', async () => {
    const badPrisma = createPrismaClient(
      'postgresql://postgres:postgres@127.0.0.1:59999/call_center?connect_timeout=1',
    );

    try {
      await expect(connectDatabase(badPrisma)).rejects.toThrow(/Failed to connect to PostgreSQL/);
      const health = await checkDatabaseHealth(badPrisma);
      expect(health.ok).toBe(false);
    } finally {
      await disconnectDatabase(badPrisma).catch(() => undefined);
    }
  });

  it('recognizes Prisma connection errors', () => {
    expect(isDatabaseConnectionError({ name: 'PrismaClientInitializationError' })).toBe(true);
    expect(isDatabaseConnectionError({ code: 'P1001' })).toBe(true);
    expect(isDatabaseConnectionError({ code: 'P2002' })).toBe(false);
    expect(isDatabaseConnectionError(null)).toBe(false);
  });
});
