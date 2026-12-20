import dotenv from 'dotenv';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createApp } from './src/server/app.ts';
import { defaultWorkerRunner } from './src/server/core/workerRunner.ts';
import { startUpdateChecker } from './src/server/core/updaterService.ts';
import { closeDb, initDb } from './src/server/db.ts';
import { refreshIntegrationsRuntimeCache } from './src/server/integrations.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer(): Promise<void> {
  // Initialize PostgreSQL connection, run versioned SQL migrations & idempotent seed
  const db = await initDb();
  await refreshIntegrationsRuntimeCache(db);
  const pgVersion = await db.getServerVersion();

  const { app, modules } = createApp();
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith('index.html') ||
            filePath.endsWith('sw.js') ||
            filePath.endsWith('registerSW.js')
          ) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          }
        },
      }),
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const embeddedWorkerEnabled = process.env.RESTAVO_EMBEDDED_WORKER !== 'false';
  if (embeddedWorkerEnabled) {
    defaultWorkerRunner.start();
  }
  const stopUpdateChecker = startUpdateChecker(db);

  const port = Number(process.env.PORT) || 3000;
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(
      `RESTAVO Modular Monolith (${modules.length} domain modules, ${pgVersion} [${db.mode}], worker=${embeddedWorkerEnabled ? defaultWorkerRunner.workerId : 'external'}) running on http://0.0.0.0:${port}`,
    );
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, closing HTTP server, worker & PostgreSQL gracefully...`);
    server.close(() => {
      stopUpdateChecker();
      void defaultWorkerRunner
        .stop()
        .then(() => closeDb())
        .catch((err) => console.error('Graceful shutdown error:', err))
        .finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
