import { loadEnv } from './config/env.js';
import { connectDatabase, createPrismaClient, disconnectDatabase } from './db/prisma.js';
import { buildApp } from './app.js';

async function start(): Promise<void> {
  const env = loadEnv();
  const isVercel = Boolean(process.env.VERCEL);
  const prisma = createPrismaClient(env.DATABASE_URL, {
    connectionLimit: env.DB_CONNECTION_LIMIT,
    poolTimeoutSeconds: env.DB_POOL_TIMEOUT_SECONDS,
  });

  if (!isVercel) {
    try {
      await connectDatabase(prisma);
    } catch (err) {
      console.error(err instanceof Error ? err.message : 'Database connection failed');
      await disconnectDatabase(prisma).catch(() => undefined);
      process.exit(1);
    }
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

  if (!isVercel) {
    process.on('SIGINT', () => void shutdown('SIGINT'));
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
  }

  try {
    const port = Number(process.env.PORT || env.PORT);
    await app.listen({ port, host: env.HOST });
    app.log.info(`Server listening on http://${env.HOST}:${port}`);
  } catch (err) {
    app.log.error({ err }, 'Failed to start HTTP server');
    await app.close().catch(() => undefined);
    if (!isVercel) {
      process.exit(1);
    }
    throw err;
  }
}

await start();
