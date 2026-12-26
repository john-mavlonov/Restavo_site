import dotenv from 'dotenv';
import express from 'express';
import fs from 'node:fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createApp } from './src/server/app.ts';
import { defaultWorkerRunner } from './src/server/core/workerRunner.ts';
import { startUpdateChecker } from './src/server/core/updaterService.ts';
import { closeDb, getAppSetting, getPublicStorefrontSnapshot, initDb } from './src/server/db.ts';
import { buildIconBundle } from './src/server/iconService.ts';
import { refreshIntegrationsRuntimeCache } from './src/server/integrations.ts';
import { INITIAL_BRAND_SETTINGS, INITIAL_STOREFRONT_CONFIG } from './src/data/seedData.ts';
import type { BrandSettings, ReservationSettings, StorefrontConfig } from './src/types/domain.ts';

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
    const indexHtmlPath = path.join(distPath, 'index.html');
    const rawIndexHtml = fs.existsSync(indexHtmlPath)
      ? fs.readFileSync(indexHtmlPath, 'utf8')
      : '';

    let cachedBootstrapScript = '';
    let cachedBootstrapAt = 0;

    const getSsrBootstrapScript = async (): Promise<string> => {
      const now = Date.now();
      if (cachedBootstrapScript && now - cachedBootstrapAt < 2000) {
        return cachedBootstrapScript;
      }
      try {
        const [iconBundle, publicStorefront, reservationSettings] = await Promise.all([
          buildIconBundle(db),
          getPublicStorefrontSnapshot(db),
          getAppSetting<ReservationSettings | null>(db, 'reservation_settings', null),
        ]);
        const safeJson = JSON.stringify({
          iconBundle,
          storefrontConfig: publicStorefront.storefrontConfig ?? INITIAL_STOREFRONT_CONFIG,
          brandSettings: publicStorefront.brandSettings ?? INITIAL_BRAND_SETTINGS,
          publicStorefront,
          reservationSettings,
        }).replace(/</g, '\\u003c');
        cachedBootstrapScript = `<script>window.__RESTAVO_BOOTSTRAP__=${safeJson};</script>`;
        cachedBootstrapAt = now;
        return cachedBootstrapScript;
      } catch (err) {
        console.error('SSR bootstrap injection failed:', err);
        return '';
      }
    };

    app.use(
      express.static(distPath, {
        index: false,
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
    app.get('*', async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (!rawIndexHtml) {
        res.sendFile(indexHtmlPath);
        return;
      }
      const scriptTag = await getSsrBootstrapScript();
      const html = scriptTag
        ? rawIndexHtml.replace('</head>', `  ${scriptTag}\n  </head>`)
        : rawIndexHtml;
      res.send(html);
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
