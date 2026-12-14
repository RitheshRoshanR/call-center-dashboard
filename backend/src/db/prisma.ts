import { PrismaClient } from '@prisma/client';

export type DatabaseHealthResult =
  | { ok: true; latencyMs: number }
  | { ok: false; error: string };

export interface PoolSettings {
  connectionLimit?: number;
  poolTimeoutSeconds?: number;
}

/**
 * Appends explicit connection pool bounds to PostgreSQL connection strings
 * unless already specified in the URL query parameters.
 */
export function applyDatabasePoolSettings(
  databaseUrl: string,
  settings: PoolSettings = {},
): string {
  try {
    const parsed = new URL(databaseUrl);
    if (
      settings.connectionLimit !== undefined &&
      !parsed.searchParams.has('connection_limit')
    ) {
      parsed.searchParams.set('connection_limit', String(settings.connectionLimit));
    }
    if (
      settings.poolTimeoutSeconds !== undefined &&
      !parsed.searchParams.has('pool_timeout')
    ) {
      parsed.searchParams.set('pool_timeout', String(settings.poolTimeoutSeconds));
    }
    return parsed.toString();
  } catch {
    return databaseUrl;
  }
}

/**
 * Creates a configured PrismaClient instance for PostgreSQL.
 */
export function createPrismaClient(
  databaseUrl?: string,
  poolSettings?: PoolSettings,
): PrismaClient {
  const effectiveUrl = databaseUrl
    ? applyDatabasePoolSettings(databaseUrl, poolSettings)
    : undefined;

  return new PrismaClient({
    ...(effectiveUrl ? { datasources: { db: { url: effectiveUrl } } } : {}),
    log: [
      { level: 'warn', emit: 'stdout' },
      { level: 'error', emit: 'stdout' },
    ],
  });
}

/**
 * Verifies database connectivity during server startup.
 * Throws a sanitized error message if PostgreSQL is unreachable.
 */
export async function connectDatabase(prisma: PrismaClient): Promise<void> {
  try {
    await prisma.$connect();
    await prisma.$queryRaw`SELECT 1`;
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Unknown database error';
    throw new Error(`Failed to connect to PostgreSQL: ${reason}`);
  }
}

/**
 * Runs a lightweight PostgreSQL readiness probe for GET /health.
 */
export async function checkDatabaseHealth(
  prisma: PrismaClient,
): Promise<DatabaseHealthResult> {
  const start = performance.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return {
      ok: true,
      latencyMs: Math.round((performance.now() - start) * 100) / 100,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Database query failed';
    return {
      ok: false,
      error: message,
    };
  }
}

/**
 * Cleanly closes Prisma database connections.
 */
export async function disconnectDatabase(prisma: PrismaClient): Promise<void> {
  await prisma.$disconnect();
}

/**
 * Identifies Prisma connectivity/initialization error shapes for centralized error handling.
 */
export function isDatabaseConnectionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { name?: unknown; code?: unknown };

  if (candidate.name === 'PrismaClientInitializationError') {
    return true;
  }

  return (
    typeof candidate.code === 'string' &&
    ['P1000', 'P1001', 'P1002', 'P1003', 'P1017'].includes(candidate.code)
  );
}

/**
 * Identifies transient PostgreSQL / Prisma pool saturation errors (e.g., P2024 or 53300).
 */
export function isDatabaseOverloadError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { code?: unknown };
  return (
    typeof candidate.code === 'string' &&
    ['P2024', '53300', '57P03'].includes(candidate.code)
  );
}
