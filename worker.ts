import dotenv from 'dotenv';
import { closeDb, initDb } from './src/server/db.ts';
import { WorkerRunner } from './src/server/core/workerRunner.ts';
import { refreshIntegrationsRuntimeCache } from './src/server/integrations.ts';

dotenv.config();

async function startStandaloneWorker(): Promise<void> {
  const db = await initDb();
  await refreshIntegrationsRuntimeCache(db);
  const pgVersion = await db.getServerVersion();

  const runner = new WorkerRunner({
    workerId: process.env.WORKER_ID || `standalone_${process.pid}`,
  });
  runner.start();
  console.log(
    `RESTAVO Standalone Worker (${runner.workerId}, ${pgVersion} [${db.mode}]) started.`,
  );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Worker received ${signal}, finishing active leases gracefully...`);
    try {
      await runner.stop();
      await closeDb();
    } finally {
      process.exit(0);
    }
  };

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
}

startStandaloneWorker().catch((err) => {
  console.error('Fatal standalone worker startup error:', err);
  process.exit(1);
});
