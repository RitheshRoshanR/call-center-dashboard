import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRootEnvPath = path.resolve(__dirname, '../../../.env');

let envLoaded = false;

/**
 * Loads environment variables from the repository root .env (if present)
 * without overwriting variables already injected by the runtime environment.
 */
export function ensureEnvLoaded(): void {
  if (envLoaded) return;
  dotenv.config({ path: repoRootEnvPath });
  dotenv.config();
  envLoaded = true;
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().min(1).default('0.0.0.0'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  WEBHOOK_SECRET: z.string().min(1, 'WEBHOOK_SECRET is required'),
  ADMIN_API_TOKEN: z.string().trim().min(1).optional(),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  SLA_TARGET_SECONDS: z.coerce.number().positive().default(20),
  SLA_ALERT_THRESHOLD_PERCENT: z.coerce.number().min(0).max(100).default(80),
  DB_CONNECTION_LIMIT: z.coerce.number().int().min(1).max(100).default(10),
  DB_POOL_TIMEOUT_SECONDS: z.coerce.number().int().min(1).max(60).default(10),
  BODY_LIMIT_BYTES: z.coerce.number().int().min(1024).max(10_485_760).default(262_144),
  REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(15_000),
  CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(15_000),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3_600_000).default(60_000),
  RATE_LIMIT_WEBHOOK_MAX: z.coerce.number().int().min(1).max(100_000).default(2000),
  RATE_LIMIT_API_MAX: z.coerce.number().int().min(1).max(100_000).default(600),
});

export type EnvConfig = z.infer<typeof envSchema>;

/**
 * Validates and returns the typed application environment configuration.
 * Fails fast with readable validation errors if required variables are missing.
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): EnvConfig {
  ensureEnvLoaded();
  const parsed = envSchema.safeParse(source);

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  return parsed.data;
}
