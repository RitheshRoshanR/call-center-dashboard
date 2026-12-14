import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadEnv } from '../src/config/env.js';
import { buildApp } from '../src/app.js';
import { BadRequestError } from '../src/utils/errors.js';

describe('Fastify server startup, health check, and error handling', () => {
  const apps: FastifyInstance[] = [];

  afterEach(async () => {
    while (apps.length > 0) {
      const app = apps.pop();
      if (app) {
        await app.close();
      }
    }
  });

  it('boots cleanly and returns 200 on GET /health when database is connected', async () => {
    const env = { ...loadEnv(), NODE_ENV: 'test' as const };
    const app = await buildApp({ env });
    apps.push(app);
    await app.ready();

    const response = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'test-req-123' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['x-request-id']).toBe('test-req-123');

    const body = response.json();
    expect(body.status).toBe('ok');
    expect(body.database).toBe('connected');
    expect(typeof body.latencyMs).toBe('number');
    expect(typeof body.timestamp).toBe('string');
  });

  it('returns 503 on GET /health when database probe fails', async () => {
    const env = { ...loadEnv(), NODE_ENV: 'test' as const };
    const app = await buildApp({
      env,
      healthCheck: async () => ({ ok: false, error: 'Connection refused' }),
    });
    apps.push(app);

    const response = await app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(response.statusCode).toBe(503);
    const body = response.json();
    expect(body.status).toBe('degraded');
    expect(body.database).toBe('disconnected');
    expect(body.error).toBe('Database connection check failed');
  });

  it('returns structured 404 for unknown routes', async () => {
    const env = { ...loadEnv(), NODE_ENV: 'test' as const };
    const app = await buildApp({ env });
    apps.push(app);

    const response = await app.inject({
      method: 'GET',
      url: '/non-existent-route',
    });

    expect(response.statusCode).toBe(404);
    const body = response.json();
    expect(body.error).toBe('NOT_FOUND');
    expect(body.statusCode).toBe(404);
    expect(typeof body.requestId).toBe('string');
  });

  it('handles AppError, database outages, and unexpected errors centrally', async () => {
    const env = { ...loadEnv(), NODE_ENV: 'test' as const };
    const app = await buildApp({ env });
    apps.push(app);

    app.get('/test-bad-request', async () => {
      throw new BadRequestError('Invalid payload test');
    });

    app.get('/test-db-outage', async () => {
      const err = new Error('Can not reach database server') as Error & { code: string };
      err.code = 'P1001';
      throw err;
    });

    app.get('/test-unhandled', async () => {
      throw new Error('Sensitive internal failure detail');
    });

    const badRes = await app.inject({ method: 'GET', url: '/test-bad-request' });
    expect(badRes.statusCode).toBe(400);
    expect(badRes.json()).toMatchObject({
      error: 'BAD_REQUEST',
      message: 'Invalid payload test',
      statusCode: 400,
    });

    const dbRes = await app.inject({ method: 'GET', url: '/test-db-outage' });
    expect(dbRes.statusCode).toBe(503);
    expect(dbRes.json()).toMatchObject({
      error: 'DATABASE_UNAVAILABLE',
      statusCode: 503,
    });

    const errRes = await app.inject({ method: 'GET', url: '/test-unhandled' });
    expect(errRes.statusCode).toBe(500);
    expect(errRes.json()).toMatchObject({
      error: 'INTERNAL_SERVER_ERROR',
      message: 'Internal server error',
      statusCode: 500,
    });
  });

  it('enforces rate limiting, body size limits, and overload handling', async () => {
    const env = {
      ...loadEnv(),
      NODE_ENV: 'test' as const,
      RATE_LIMIT_API_MAX: 2,
      RATE_LIMIT_WINDOW_MS: 60_000,
      BODY_LIMIT_BYTES: 1024,
    };
    const app = await buildApp({ env });
    apps.push(app);

    app.get('/test-db-busy', async () => {
      const err = new Error('Timed out fetching a new connection') as Error & { code: string };
      err.code = 'P2024';
      throw err;
    });

    const busyRes = await app.inject({ method: 'GET', url: '/test-db-busy' });
    expect(busyRes.statusCode).toBe(503);
    expect(busyRes.headers['retry-after']).toBe('2');
    expect(busyRes.json()).toMatchObject({ error: 'DATABASE_BUSY', statusCode: 503 });

    const secondRes = await app.inject({ method: 'GET', url: '/api/runs' });
    expect(secondRes.statusCode).toBe(200);

    const limitedRes = await app.inject({ method: 'GET', url: '/api/runs' });
    expect(limitedRes.statusCode).toBe(429);
    expect(limitedRes.headers['retry-after']).toBeDefined();
    expect(limitedRes.json()).toMatchObject({ error: 'RATE_LIMIT_EXCEEDED', statusCode: 429 });

    // Oversized body check on webhook endpoint
    const hugeBody = 'x'.repeat(2048);
    const largeRes = await app.inject({
      method: 'POST',
      url: '/webhooks/calls',
      headers: { 'content-type': 'application/json' },
      payload: hugeBody,
    });
    expect(largeRes.statusCode).toBe(413);
    expect(largeRes.json()).toMatchObject({ error: 'PAYLOAD_TOO_LARGE', statusCode: 413 });
  });
});
