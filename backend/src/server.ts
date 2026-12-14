import { loadEnv } from './config/env.js';
import { connectDatabase, createPrismaClient, disconnectDatabase } from './db/prisma.js';
import { buildApp } from './app.js';

async function start(): Promise<void> {
  const env = loadEnv();
  const prisma = createPrismaClient(env.DATABASE_URL, {
    connectionLimit: env.DB_CONNECTION_LIMIT,
    poolTimeoutSeconds: env.DB_POOL_TIMEOUT_SECONDS,
  });

  try {
    await connectDatabase(prisma);
  } catch (err) {
    console.error(err instanceof Error ? err.message : 'Database connection failed');
    await disconnectDatabase(prisma).catch(() => undefined);
    process.exit(1);
  }

  const app = await buildApp({ env, prisma, ownsPrisma: true });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Received shutdown signal, closing server');
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'Error during graceful shutdown');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    await app.listen({ port: env.PORT, host: env.HOST });
    app.log.info(`Server listening on http://${env.HOST}:${env.PORT}`);
  } catch (err) {
    app.log.error({ err }, 'Failed to start HTTP server');
    await app.close().catch(() => undefined);
    process.exit(1);
  }
}

void start();
