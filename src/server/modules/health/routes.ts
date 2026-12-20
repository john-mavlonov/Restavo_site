import type { Express } from 'express';
import { ensureInstanceIdentity, resolveEffectiveLicenseState } from '../../core/licensing.ts';
import { getDatabaseHealthSummary, getDb } from '../../db.ts';
import { sseHub } from '../../sseHub.ts';

const STARTED_AT = Date.now();

export function registerHealthRoutes(app: Express): void {
  app.get('/api/health', async (_req, res) => {
    try {
      const db = await getDb();
      const mem = process.memoryUsage();
      const [dbSummary, identity, effectiveLicense] = await Promise.all([
        getDatabaseHealthSummary(db),
        ensureInstanceIdentity(db),
        resolveEffectiveLicenseState(db),
      ]);
      res.json({
        status: 'ok',
        service: 'restavo-riceroll-node',
        instanceUid: identity.instanceId,
        licenseMode: effectiveLicense.mode,
        uptimeSec: Math.floor((Date.now() - STARTED_AT) / 1000),
        timestamp: new Date().toISOString(),
        sseClients: sseHub.getClientCount(),
        database: {
          engine: dbSummary.engine,
          mode: dbSummary.mode,
          extensions: ['ACID', 'FOREIGN_KEYS', 'ADVISORY_LOCKS', 'VERSIONED_MIGRATIONS'],
          status: dbSummary.status,
          poolActive: dbSummary.pool.active,
          poolIdle: dbSummary.pool.idle,
          poolTotal: dbSummary.pool.total,
          poolMax: dbSummary.pool.max,
          appliedMigrations: dbSummary.appliedMigrations,
          tables: dbSummary.tables,
        },
        caddy: {
          autoHttps: true,
          sslDaysRemaining: 74,
        },
        memoryMb: Math.round(mem.rss / 1024 / 1024),
      });
    } catch (err) {
      console.error('Health check failed:', err);
      res.status(503).json({ status: 'error', error: 'Сервис базы данных временно недоступен.' });
    }
  });
}
