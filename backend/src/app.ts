import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import cors from '@fastify/cors';
import type { PrismaClient } from '@prisma/client';
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyServerOptions,
} from 'fastify';
import { loadEnv, type EnvConfig } from './config/env.js';
import {
  checkDatabaseHealth,
  createPrismaClient,
  disconnectDatabase,
  isDatabaseConnectionError,
  isDatabaseOverloadError,
  type DatabaseHealthResult,
} from './db/prisma.js';
import { createRunsRoutes } from './modules/runs/routes.js';
import { createStatsRoutes } from './modules/stats/routes.js';
import { createStreamRoutes } from './modules/stream/routes.js';
import { SseHub } from './modules/stream/sse-hub.js';
import { createWebhookRoutes } from './modules/webhooks/routes.js';
import { AppError, TooManyRequestsError } from './utils/errors.js';
import { FixedWindowRateLimiter } from './utils/rate-limit.js';

export interface BuildAppOptions {
  env?: EnvConfig;
  prisma?: PrismaClient;
  ownsPrisma?: boolean;
  sseHub?: SseHub;
  healthCheck?: () => Promise<DatabaseHealthResult>;
  onEventAccepted?: (runId: string) => void;
  logger?: FastifyServerOptions['logger'];
}

function buildLoggerConfig(env: EnvConfig): FastifyServerOptions['logger'] {
  if (env.NODE_ENV === 'test') {
    return false;
  }

  const base = {
    level: env.LOG_LEVEL,
    redact: {
      paths: ['req.headers.authorization', 'req.headers["x-signature"]'],
      censor: '[REDACTED]',
    },
  };

  if (env.NODE_ENV === 'development') {
    return {
      ...base,
      transport: {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'SYS:standard',
          ignore: 'pid,hostname',
        },
      },
    };
  }

  return base;
}

/**
 * Builds and configures the Fastify application instance with logging, CORS,
 * centralized error handling, timeouts, rate limiting, and clean Prisma lifecycle hooks.
 */
export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const env = options.env ?? loadEnv();
  const prisma =
    options.prisma ??
    createPrismaClient(env.DATABASE_URL, {
      connectionLimit: env.DB_CONNECTION_LIMIT,
      poolTimeoutSeconds: env.DB_POOL_TIMEOUT_SECONDS,
    });
  const ownsPrisma = options.ownsPrisma ?? options.prisma === undefined;
  const runHealthCheck = options.healthCheck ?? (() => checkDatabaseHealth(prisma));
  const rateLimiter = new FixedWindowRateLimiter(env.RATE_LIMIT_WINDOW_MS);

  const app = Fastify({
    logger: options.logger ?? buildLoggerConfig(env),
    trustProxy: true,
    bodyLimit: env.BODY_LIMIT_BYTES,
    requestTimeout: env.REQUEST_TIMEOUT_MS,
    connectionTimeout: env.CONNECTION_TIMEOUT_MS,
    genReqId: (req) => {
      const incoming = req.headers['x-request-id'];
      return typeof incoming === 'string' && incoming.length > 0
        ? incoming
        : crypto.randomUUID();
    },
    requestIdHeader: 'x-request-id',
  });

  await app.register(cors, {
    origin: env.CORS_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean),
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
  });

  // Expose request ID in response headers for debugging and log correlation
  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('x-request-id', request.id);
    return payload;
  });

  // Per-client fixed-window rate limiting separating webhook bursts from read API traffic
  app.addHook('onRequest', async (request, reply) => {
    if (request.method === 'OPTIONS') return;
    const rawUrl = request.url.split('?')[0] ?? '/';
    if (rawUrl === '/' || rawUrl === '/health') return;

    const isWebhook = rawUrl.startsWith('/webhooks');
    const bucketScope = isWebhook ? 'webhook' : 'api';
    const maxRequests = isWebhook ? env.RATE_LIMIT_WEBHOOK_MAX : env.RATE_LIMIT_API_MAX;
    const clientIp = request.ip || 'unknown';
    const decision = rateLimiter.consume(`${bucketScope}:${clientIp}`, maxRequests);

    reply.header('X-RateLimit-Limit', String(decision.limit));
    reply.header('X-RateLimit-Remaining', String(decision.remaining));
    reply.header('X-RateLimit-Reset', String(decision.resetSeconds));

    if (!decision.allowed) {
      reply.header('Retry-After', String(decision.resetSeconds));
      throw new TooManyRequestsError(
        `Rate limit exceeded (${decision.limit} requests allowed per window)`,
      );
    }
  });

  app.get('/', async (_request, reply) => {
    return reply.status(200).send({
      service: 'call-center-dashboard-backend',
      status: 'ok',
      endpoints: {
        health: 'GET /health',
        webhook: 'POST /webhooks/calls',
        stats: 'GET /api/stats?run_id=<run_id>',
        runs: 'GET /api/runs',
        dashboard: 'GET /api/runs/:runId/dashboard',
        callTimeline: 'GET /api/runs/:runId/calls/:callId/events',
        stream: 'GET /api/stream?run_id=<run_id>',
      },
    });
  });

  app.get('/health', async (request, reply) => {
    const db = await runHealthCheck();

    if (!db.ok) {
      request.log.error({ err: db.error }, 'Health check failed: database unreachable');
      return reply.status(503).send({
        status: 'degraded',
        database: 'disconnected',
        error: 'Database connection check failed',
        timestamp: new Date().toISOString(),
      });
    }

    return reply.status(200).send({
      status: 'ok',
      database: 'connected',
      latencyMs: db.latencyMs,
      timestamp: new Date().toISOString(),
    });
  });

  app.setNotFoundHandler((request, reply) => {
    return reply.status(404).send({
      error: 'NOT_FOUND',
      message: `Route ${request.method} ${request.url} not found`,
      statusCode: 404,
      requestId: request.id,
    });
  });

  app.setErrorHandler((error: FastifyError | Error, request, reply) => {
    if (error instanceof AppError) {
      if (error.statusCode >= 500) {
        request.log.error({ err: error }, error.message);
      } else {
        request.log.warn({ code: error.code, statusCode: error.statusCode }, error.message);
      }

      return reply.status(error.statusCode).send({
        error: error.code,
        message: error.expose ? error.message : 'Internal server error',
        statusCode: error.statusCode,
        requestId: request.id,
      });
    }

    if (isDatabaseOverloadError(error)) {
      request.log.warn({ err: error }, 'PostgreSQL connection pool saturated or overloaded');
      reply.header('Retry-After', '2');
      return reply.status(503).send({
        error: 'DATABASE_BUSY',
        message: 'Database is temporarily overloaded, please retry',
        statusCode: 503,
        requestId: request.id,
      });
    }

    if (isDatabaseConnectionError(error)) {
      request.log.error({ err: error }, 'PostgreSQL connection failure');
      return reply.status(503).send({
        error: 'DATABASE_UNAVAILABLE',
        message: 'Database connection is currently unavailable',
        statusCode: 503,
        requestId: request.id,
      });
    }

    const fastifyErr = error as FastifyError;
    if (fastifyErr.code === 'FST_ERR_CTP_BODY_TOO_LARGE' || fastifyErr.statusCode === 413) {
      request.log.warn({ code: fastifyErr.code }, 'Request payload exceeds configured bodyLimit');
      return reply.status(413).send({
        error: 'PAYLOAD_TOO_LARGE',
        message: 'Request body exceeds maximum allowed size',
        statusCode: 413,
        requestId: request.id,
      });
    }

    if (
      fastifyErr.code === 'FST_ERR_CTP_INVALID_JSON' ||
      fastifyErr.code === 'FST_ERR_VALIDATION' ||
      fastifyErr.statusCode === 400
    ) {
      request.log.warn({ err: error }, 'Malformed request payload');
      return reply.status(400).send({
        error: 'BAD_REQUEST',
        message: fastifyErr.message || 'Invalid request payload',
        statusCode: 400,
        requestId: request.id,
      });
    }

    const statusCode =
      typeof fastifyErr.statusCode === 'number' && fastifyErr.statusCode >= 400
        ? fastifyErr.statusCode
        : 500;

    request.log.error({ err: error }, 'Unhandled server error');

    return reply.status(statusCode).send({
      error: statusCode >= 500 ? 'INTERNAL_SERVER_ERROR' : 'REQUEST_ERROR',
      message: statusCode >= 500 ? 'Internal server error' : error.message,
      statusCode,
      requestId: request.id,
    });
  });

  const sseHub =
    options.sseHub ??
    new SseHub(
      prisma,
      env.SLA_TARGET_SECONDS,
      env.SLA_ALERT_THRESHOLD_PERCENT,
    );

  await app.register(
    createWebhookRoutes({
      prisma,
      webhookSecret: env.WEBHOOK_SECRET,
      onEventAccepted: (runId) => {
        sseHub.notifyRunUpdated(runId);
        options.onEventAccepted?.(runId);
      },
    }),
  );

  await app.register(
    createStatsRoutes({
      prisma,
      slaTargetSeconds: env.SLA_TARGET_SECONDS,
    }),
  );

  await app.register(
    createRunsRoutes({
      prisma,
      slaTargetSeconds: env.SLA_TARGET_SECONDS,
      slaAlertThresholdPercent: env.SLA_ALERT_THRESHOLD_PERCENT,
      adminApiToken: env.ADMIN_API_TOKEN,
      onRunsCleared: () => {
        void sseHub.broadcastRunsList();
      },
    }),
  );

  await app.register(
    createStreamRoutes({
      prisma,
      hub: sseHub,
      corsOrigin: env.CORS_ORIGIN,
    }),
  );

  app.addHook('preClose', async () => {
    // End active SSE streams before Fastify waits for HTTP server sockets to drain
    sseHub.closeAll();
  });

  app.addHook('onClose', async () => {
    rateLimiter.close();
    sseHub.closeAll();
    if (ownsPrisma) {
      await disconnectDatabase(prisma);
    }
  });

  return app;
}

let vercelAppPromise: Promise<FastifyInstance> | null = null;

function getVercelApp(): Promise<FastifyInstance> {
  if (!vercelAppPromise) {
    vercelAppPromise = buildApp()
      .then(async (instance) => {
        await instance.ready();
        return instance;
      })
      .catch((err) => {
        vercelAppPromise = null;
        throw err;
      });
  }
  return vercelAppPromise;
}

/**
 * Vercel Node.js Function default handler forwarding raw HTTP requests
 * (including raw webhook bodies and hijacked SSE streams) to Fastify.
 */
export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const app = await getVercelApp();
  app.server.emit('request', req, res);
}
