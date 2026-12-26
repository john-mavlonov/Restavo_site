import type { Express } from 'express';
import { buildCustomersCsv, buildOrdersCsv, computeAnalyticsSummary } from '../../analytics.ts';
import {
  extractClientMeta,
  requireAuth,
  requirePermission,
  requireStepUp,
  type AuthenticatedRequest,
} from '../../auth.ts';
import { sendApiError } from '../../core/apiErrors.ts';
import {
  AnalyticsRangeQuerySchema,
  AnalyticsSnapshotRebuildSchema,
  ApiPlatformSettingsPatchSchema,
  LicenseEmergencyOverrideSchema,
  LicenseEnrollSchema,
  LicenseLeaseApplySchema,
  ManualJobEnqueueSchema,
  SsoKeyRegisterSchema,
  WorkerConfigPatchSchema,
} from '../../core/contracts.ts';
import {
  buildDailyAnalyticsSnapshots,
  buildFinancialReconciliationCsv,
  computeFinancialReport,
  filterOrdersByDateRange,
  listDailyAnalyticsSnapshots,
  resolveAnalyticsDateRange,
} from '../../core/analyticsEngine.ts';
import { recordSecurityAnomaly } from '../../core/defenseInDepth.ts';
import {
  applySignedLicenseLease,
  enrollOrRebindInstance,
  getLicenseControlPlaneSnapshot,
  registerSsoTrustedKey,
  revokeSsoTrustedKey,
  runLicenseHeartbeat,
  setLicenseEmergencyOverride,
} from '../../core/licensing.ts';
import {
  hasEffectivePermission,
  projectCustomerForAccess,
  projectOrderForAccess,
  resolveAuthorizedBranchScope,
} from '../../core/rbac.ts';
import {
  getApiPlatformConfig,
  getIdempotencyStats,
  listApiErrorEvents,
  purgeExpiredIdempotencyKeys,
  saveApiPlatformConfig,
} from '../../core/idempotency.ts';
import {
  cancelJob,
  enqueueJob,
  getJobCounts,
  getWorkerRuntimeConfig,
  listJobs,
  retryJob,
  saveWorkerRuntimeConfig,
} from '../../core/jobQueue.ts';
import { listDomainModules } from '../../core/moduleRegistry.ts';
import { buildOpenApiSpec, getRouteContractSummaries } from '../../core/openapi.ts';
import { getOutboxStats, listRecentOutboxEvents } from '../../core/outbox.ts';
import { readQualityGateArtifact } from '../../core/qualityGate.ts';
import { API_CANONICAL_PREFIX, API_VERSION } from '../../core/requestContext.ts';
import { getIntegrationsRuntimeStatus, sanitizeString } from '../../core/sanitize.ts';
import { getVaultStatusSnapshot, rotateVaultKeyVersion } from '../../core/secretVault.ts';
import { isSessionStepUpActive } from '../../core/staffSessions.ts';
import {
  applyUpdate,
  checkUpdatesNow,
  getUpdateProgress,
  getUpdateStatus,
  saveUpdateConfig,
} from '../../core/updaterService.ts';
import { parseZodOrRespond } from '../../core/validation.ts';
import { defaultWorkerRunner, dispatchPendingOutbox } from '../../core/workerRunner.ts';
import { refreshIntegrationsRuntimeCache } from '../../integrations.ts';
import { sseHub } from '../../sseHub.ts';
import {
  createLogicalPostgresBackup,
  getAdminBootstrapSnapshot,
  getDb,
  getFunnelCounts,
  insertAppLog,
  listAppLogsFiltered,
  listBranches,
  listCustomers,
  listGuestReviews,
  listOrders,
  getAppSetting,
  listProducts,
  listPromotions,
  setAppSetting,
} from '../../db.ts';
import { isExternalDatabaseUrlConfigured } from '../../pg/client.ts';
import {
  DOMAIN_TABLE_NAMES,
  listAppliedMigrations,
  verifyDatabaseIntegrity,
} from '../../pg/migrations.ts';
import type {
  AppLogEntry,
  BackgroundJobQueue,
  BackgroundJobStatus,
  SuperAdminSecrets,
} from '../../../types/domain.ts';

export function registerOpsRoutes(app: Express): void {
  app.get('/api/admin/bootstrap', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = await getDb();
      const p = req.principal!;
      const access = req.access!;
      const effectiveRoleForScope = access.branchScoped ? 'BRANCH_MANAGER' : p.role;
      const snapshot = await getAdminBootstrapSnapshot(db, effectiveRoleForScope, access.branchIds);
      res.json({
        user: {
          ...p,
          permissions: Array.from(access.permissions),
          branchScoped: access.branchScoped,
        },
        integrationsStatus: getIntegrationsRuntimeStatus(),
        data: {
          ...snapshot,
          orders: snapshot.orders.map((o) => projectOrderForAccess(o, access)),
          customers: snapshot.customers.map((c) => projectCustomerForAccess(c, access)),
        },
      });
    } catch (err) {
      console.error('Admin bootstrap failed:', err);
      res.status(500).json({ error: 'Не удалось загрузить рабочее пространство.' });
    }
  });

  app.put(
    '/api/admin/superadmin',
    requireAuth,
    requirePermission('ops.super_admin'),
    async (req, res) => {
      try {
        const db = await getDb();
        if (req.body?.license !== undefined) {
          sendApiError(req, res, {
            status: 403,
            code: 'LICENSE_REQUIRES_SIGNED_LEASE',
            category: 'forbidden',
            message:
              'Прямое локальное изменение лицензии запрещено. Применяйте подписанный Ed25519 lease или документированный Step-Up Emergency Override.',
          });
          return;
        }
        if (req.body?.saSecrets) {
          await setAppSetting<SuperAdminSecrets>(db, 'sa_secrets', req.body.saSecrets as SuperAdminSecrets);
        }
        res.json({ ok: true });
      } catch (err) {
        console.error('SuperAdmin save failed:', err);
        res.status(500).json({ error: 'Не удалось сохранить параметры Супер-админа.' });
      }
    },
  );

  // ---------------- CHAPTER 07 (ARC-161..165): LICENSE, ENTITLEMENTS & CENTRAL ED25519 SSO ----------------

  app.get(
    '/api/admin/license/status',
    requireAuth,
    requirePermission('branches.read', 'ops.super_admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const snapshot = await getLicenseControlPlaneSnapshot(db);
        const isSuperAdmin = Boolean(req.access && hasEffectivePermission(req.access, 'ops.super_admin'));
        if (!isSuperAdmin) {
          res.json({
            ...snapshot,
            trustedKeys: [],
            modeHistory: snapshot.modeHistory.slice(0, 5),
            readOnlySummary: true,
          });
          return;
        }
        res.json({ ...snapshot, readOnlySummary: false });
      } catch (err) {
        console.error('License status failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'LICENSE_STATUS_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить состояние лицензии и идентификации инстанса.',
        });
      }
    },
  );

  app.post(
    '/api/admin/license/enroll',
    requireAuth,
    requirePermission('ops.super_admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(LicenseEnrollSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const actor = req.principal?.name ?? 'Супер-админ';
        const identity = await enrollOrRebindInstance(db, {
          ...parsed.data,
          actor,
        });
        await insertAppLog(
          db,
          'AUDIT',
          'LicenseControl',
          `${actor} обновил привязку инстанса (${identity.instanceId}, tenant=${identity.tenantId}${parsed.data.rebindNewInstanceId ? ', выполнен rebind' : ''})`,
        );
        const snapshot = await getLicenseControlPlaneSnapshot(db);
        res.json({ ok: true, identity, snapshot });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Не удалось обновить привязку инстанса.';
        sendApiError(req, res, {
          status: msg.includes('SSRF') ? 400 : 500,
          code: msg.includes('SSRF') ? 'SSRF_BLOCKED' : 'LICENSE_ENROLL_FAILED',
          category: msg.includes('SSRF') ? 'validation' : 'internal',
          message: msg,
        });
      }
    },
  );

  app.post(
    '/api/admin/license/sso-keys',
    requireAuth,
    requirePermission('ops.super_admin'),
    requireStepUp,
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(SsoKeyRegisterSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const actor = req.principal?.name ?? 'Супер-админ';
        const key = await registerSsoTrustedKey(db, parsed.data);
        await insertAppLog(
          db,
          'AUDIT',
          'Ed25519SSO',
          `${actor} зарегистрировал доверенный публичный ключ Ed25519 kid=${key.kid} (${key.fingerprint})`,
        );
        const snapshot = await getLicenseControlPlaneSnapshot(db);
        res.status(201).json({ ok: true, key, snapshot });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Не удалось зарегистрировать публичный ключ SSO.';
        sendApiError(req, res, {
          status: 400,
          code: 'SSO_KEY_INVALID',
          category: 'validation',
          message: msg,
        });
      }
    },
  );

  app.delete(
    '/api/admin/license/sso-keys/:kid',
    requireAuth,
    requirePermission('ops.super_admin'),
    requireStepUp,
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const kid = sanitizeString(req.params.kid, 80);
        const revoked = await revokeSsoTrustedKey(db, kid);
        if (!revoked) {
          sendApiError(req, res, {
            status: 404,
            code: 'SSO_KEY_NOT_FOUND',
            category: 'not_found',
            message: `Активный публичный ключ "${kid}" не найден.`,
          });
          return;
        }
        const actor = req.principal?.name ?? 'Супер-админ';
        await insertAppLog(db, 'AUDIT', 'Ed25519SSO', `${actor} отозвал публичный ключ Ed25519 kid=${kid}`);
        const snapshot = await getLicenseControlPlaneSnapshot(db);
        res.json({ ok: true, kid, snapshot });
      } catch (err) {
        console.error('Revoke SSO key failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'SSO_KEY_REVOKE_FAILED',
          category: 'internal',
          message: 'Не удалось отозвать публичный ключ SSO.',
        });
      }
    },
  );

  app.post(
    '/api/admin/license/lease',
    requireAuth,
    requirePermission('ops.super_admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(LicenseLeaseApplySchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const actor = req.principal?.name ?? 'Супер-админ';
        const outcome = await applySignedLicenseLease(db, parsed.data.leaseToken, 'manual_upload', actor);
        if (!outcome.ok) {
          sendApiError(req, res, {
            status: outcome.status,
            code: outcome.code,
            category: outcome.status === 403 ? 'forbidden' : outcome.status === 401 ? 'auth' : 'validation',
            message: outcome.error,
          });
          return;
        }
        await insertAppLog(
          db,
          'AUDIT',
          'LicenseControl',
          `${actor} применил подписанный Ed25519 lease ${outcome.lease.leaseId} (план ${outcome.lease.planName}, режим ${outcome.effective.mode})`,
        );
        const snapshot = await getLicenseControlPlaneSnapshot(db);
        res.json({ ok: true, lease: outcome.lease, effective: outcome.effective, snapshot });
      } catch (err) {
        console.error('Apply signed lease failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'LEASE_APPLY_FAILED',
          category: 'internal',
          message: 'Не удалось применить подписанный lease.',
        });
      }
    },
  );

  app.post(
    '/api/admin/license/heartbeat',
    requireAuth,
    requirePermission('ops.super_admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const actor = req.principal?.name ?? 'Супер-админ';
        const heartbeat = await runLicenseHeartbeat(db, { actor });
        await insertAppLog(
          db,
          heartbeat.status === 'ok' ? 'AUDIT' : 'WARN',
          'LicenseHeartbeat',
          `${actor} запустил heartbeat: статус=${heartbeat.status}, режим=${heartbeat.mode}${heartbeat.leaseApplied ? `, применён lease ${heartbeat.leaseId}` : ''}${heartbeat.error ? ` (${heartbeat.error})` : ''}`,
        );
        const snapshot = await getLicenseControlPlaneSnapshot(db);
        res.json({ ok: heartbeat.status === 'ok', heartbeat, snapshot });
      } catch (err) {
        console.error('License heartbeat failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'LICENSE_HEARTBEAT_FAILED',
          category: 'internal',
          message: 'Не удалось выполнить синхронизацию heartbeat с центральной платформой.',
        });
      }
    },
  );

  app.post(
    '/api/admin/license/emergency-override',
    requireAuth,
    requirePermission('ops.super_admin'),
    requireStepUp,
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(LicenseEmergencyOverrideSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const actor = req.principal?.name ?? 'Супер-админ';
        const override = await setLicenseEmergencyOverride(db, {
          active: parsed.data.active,
          forcedMode: parsed.data.forcedMode,
          durationHours: parsed.data.durationHours,
          reason: parsed.data.reason,
          actor,
        });
        await insertAppLog(
          db,
          'AUDIT',
          'LicenseControl',
          parsed.data.active
            ? `${actor} активировал аварийное переопределение лицензии (${override?.forcedMode}, до ${override?.expiresAt}): ${parsed.data.reason}`
            : `${actor} снял аварийное переопределение лицензии: ${parsed.data.reason}`,
        );
        const snapshot = await getLicenseControlPlaneSnapshot(db);
        res.json({ ok: true, override, snapshot });
      } catch (err) {
        console.error('License emergency override failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'LICENSE_OVERRIDE_FAILED',
          category: 'internal',
          message: 'Не удалось обновить аварийное переопределение лицензии.',
        });
      }
    },
  );

  // Chapter 01 (ARC-141, ARC-142, ARC-155): Live read-only Modular Monolith registry & real Quality Gate artifact
  app.get(
    '/api/admin/ops/architecture',
    requireAuth,
    requirePermission('ops.super_admin'),
    (_req, res) => {
      try {
        const modules = listDomainModules();
        const qualityGate = readQualityGateArtifact();
        res.json({
          architecture: {
            pattern: 'modular_monolith',
            compositionRoot: 'server.ts -> src/server/app.ts',
            strictTypeScript: true,
            boundaryPolicy: 'cross-module imports restricted to src/server/modules/<domain>/index.ts',
            nodeVersion: process.version,
            modulesCount: modules.length,
            modules,
          },
          qualityGate: {
            available: qualityGate.available,
            artifact: qualityGate.artifact,
            manualOverrideAllowed: false,
          },
          checkedAt: new Date().toISOString(),
        });
      } catch (err) {
        console.error('Architecture status failed:', err);
        res.status(500).json({ error: 'Не удалось получить статус архитектуры и Quality Gate.' });
      }
    },
  );

  // Chapter 02 (ARC-145): Live PostgreSQL infrastructure telemetry, pool stats & versioned migrations
  app.get(
    '/api/admin/ops/database',
    requireAuth,
    requirePermission('ops.super_admin'),
    async (_req, res) => {
      try {
        const db = await getDb();
        const [engineVersion, migrations] = await Promise.all([
          db.getServerVersion(),
          listAppliedMigrations(db),
        ]);

        const tableCounts: Record<string, number> = {};
        for (const table of DOMAIN_TABLE_NAMES) {
          const row = await db.queryOne<{ cnt: string | number }>(`SELECT COUNT(*) AS cnt FROM ${table}`);
          tableCounts[table] = Number(row?.cnt ?? 0);
        }

        res.json({
          engineVersion,
          mode: db.mode,
          databaseUrlConfigured: isExternalDatabaseUrlConfigured(),
          pool: db.getPoolStats(),
          migrations,
          tableCounts,
          checkedAt: new Date().toISOString(),
        });
      } catch (err) {
        console.error('Database ops telemetry failed:', err);
        res.status(500).json({ error: 'Не удалось получить телеметрию PostgreSQL.' });
      }
    },
  );

  // Chapter 02 (ARC-145): On-demand PostgreSQL integrity, checksum, FK and financial invariants check
  app.post(
    '/api/admin/ops/database/verify',
    requireAuth,
    requirePermission('ops.super_admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const report = await verifyDatabaseIntegrity(db);
        const actor = req.principal?.name ?? 'Супер-админ';
        await insertAppLog(
          db,
          report.ok ? 'AUDIT' : 'WARN',
          'PostgresIntegrity',
          `${actor} запустил проверку целостности PostgreSQL: ${report.ok ? 'OK' : 'ЕСТЬ РАСХОЖДЕНИЯ'} (${report.checks.filter((c) => c.passed).length}/${report.checks.length})`,
        );
        res.json({ report });
      } catch (err) {
        console.error('Database integrity verify failed:', err);
        res.status(500).json({ error: 'Не удалось выполнить проверку целостности базы данных.' });
      }
    },
  );

  // Chapter 03 (ARC-144, ARC-146, ARC-147, ARC-148): Live OpenAPI 3.1.0 generated from Zod contracts
  app.get(
    '/api/admin/ops/openapi.json',
    requireAuth,
    requirePermission('ops.super_admin'),
    (_req, res) => {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.json(buildOpenApiSpec());
    },
  );

  // Chapter 03 (ARC-144, ARC-146, ARC-147, ARC-148): API Diagnostics, Contracts, Idempotency & Error Registry
  app.get(
    '/api/admin/ops/api-diagnostics',
    requireAuth,
    requirePermission('ops.super_admin'),
    async (req, res) => {
      try {
        const db = await getDb();
        const requestId = sanitizeString(req.query.requestId, 80) || undefined;
        const code = sanitizeString(req.query.code, 64) || undefined;
        const category = sanitizeString(req.query.category, 32) || undefined;
        const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 40));

        const [config, idempotencyStats, errorLog] = await Promise.all([
          getApiPlatformConfig(db),
          getIdempotencyStats(db),
          listApiErrorEvents(db, { requestId, code, category, limit }),
        ]);

        const contracts = getRouteContractSummaries();
        res.json({
          apiVersion: API_VERSION,
          openApiVersion: '3.1.0',
          canonicalPrefix: API_CANONICAL_PREFIX,
          config,
          contractsCount: contracts.length,
          contracts,
          idempotencyStats,
          errorCountsByCategory: errorLog.countsByCategory,
          recentErrors: errorLog.events,
          generatedAt: new Date().toISOString(),
        });
      } catch (err) {
        console.error('API diagnostics failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'API_DIAGNOSTICS_FAILED',
          category: 'internal',
          message: 'Не удалось получить диагностику API-платформы.',
        });
      }
    },
  );

  app.put(
    '/api/admin/ops/api-settings',
    requireAuth,
    requirePermission('ops.super_admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(ApiPlatformSettingsPatchSchema, req.body, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const config = await saveApiPlatformConfig(db, parsed.data);
        const actor = req.principal?.name ?? 'Супер-админ';
        await insertAppLog(
          db,
          'AUDIT',
          'ApiPlatform',
          `${actor} обновил TTL ключей идемпотентности API: ${config.idempotencyTtlHours} ч`,
        );
        res.json({ config });
      } catch (err) {
        console.error('API settings save failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'API_SETTINGS_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить настройки API-платформы.',
        });
      }
    },
  );

  app.post(
    '/api/admin/ops/idempotency/purge',
    requireAuth,
    requirePermission('ops.super_admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const purgedCount = await purgeExpiredIdempotencyKeys(db);
        const idempotencyStats = await getIdempotencyStats(db);
        const actor = req.principal?.name ?? 'Супер-админ';
        await insertAppLog(
          db,
          'AUDIT',
          'ApiPlatform',
          `${actor} очистил истёкшие ключи идемпотентности (удалено: ${purgedCount})`,
        );
        res.json({ purgedCount, idempotencyStats });
      } catch (err) {
        console.error('Idempotency purge failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'IDEMPOTENCY_PURGE_FAILED',
          category: 'internal',
          message: 'Не удалось очистить истёкшие ключи идемпотентности.',
        });
      }
    },
  );

  // Chapter 04 (ARC-149, ARC-150): Durable Background Job Queue, Worker & Transactional Outbox Ops
  app.get(
    '/api/admin/ops/worker',
    requireAuth,
    requirePermission('ops.super_admin'),
    async (req, res) => {
      try {
        const db = await getDb();
        const statusParam = sanitizeString(req.query.status, 32);
        const queueParam = sanitizeString(req.query.queue, 32);
        const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 50));

        const allowedStatuses: BackgroundJobStatus[] = [
          'queued',
          'running',
          'completed',
          'failed',
          'dead_letter',
          'cancelled',
        ];
        const allowedQueues: BackgroundJobQueue[] = [
          'default',
          'notifications',
          'maintenance',
          'finance',
        ];

        const statusFilter = allowedStatuses.includes(statusParam as BackgroundJobStatus)
          ? (statusParam as BackgroundJobStatus)
          : undefined;
        const queueFilter = allowedQueues.includes(queueParam as BackgroundJobQueue)
          ? (queueParam as BackgroundJobQueue)
          : undefined;

        const [config, counts, jobs, outboxStats, recentOutbox] = await Promise.all([
          getWorkerRuntimeConfig(db),
          getJobCounts(db),
          listJobs(db, { status: statusFilter, queue: queueFilter, limit }),
          getOutboxStats(db),
          listRecentOutboxEvents(db, 30),
        ]);

        const channels = sseHub.getChannelCounts();
        res.json({
          worker: defaultWorkerRunner.getStatus(),
          config,
          countsByStatus: counts.countsByStatus,
          countsByQueue: counts.countsByQueue,
          outboxStats: {
            ...outboxStats,
            sseAdminClients: channels.admin,
            ssePublicClients: channels.public,
          },
          jobs,
          recentOutbox,
          generatedAt: new Date().toISOString(),
        });
      } catch (err) {
        console.error('Worker ops snapshot failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'WORKER_OPS_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить телеметрию воркера и очереди задач.',
        });
      }
    },
  );

  app.post(
    '/api/admin/ops/worker/jobs',
    requireAuth,
    requirePermission('ops.super_admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(ManualJobEnqueueSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const queueMap: Record<typeof parsed.data.jobType, BackgroundJobQueue> = {
          'payments.reconcile_pending': 'finance',
          'loyalty.expire_bonuses': 'finance',
          'crm.recalculate_rfm': 'maintenance',
          'marketing.reconcile_attribution': 'maintenance',
          'logistics.sla_watchdog': 'maintenance',
          'analytics.build_daily_snapshot': 'maintenance',
          'ops.log_retention': 'maintenance',
          'ops.license_heartbeat': 'maintenance',
          'ops.backup_verify': 'maintenance',
        };
        const { job } = await enqueueJob(db, {
          jobType: parsed.data.jobType,
          queue: queueMap[parsed.data.jobType],
          priority: parsed.data.priority ?? 60,
          payload: { triggeredBy: req.principal?.email ?? 'super_admin' },
          maxAttempts: 3,
          backoffSec: 15,
        });

        await insertAppLog(
          db,
          'AUDIT',
          'WorkerQueue',
          `${req.principal?.name ?? 'Супер-админ'} поставил задачу ${job.jobType} в очередь (${job.id})`,
        );
        await dispatchPendingOutbox(db);
        res.status(201).json({ job });
      } catch (err) {
        console.error('Manual job enqueue failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'WORKER_JOB_ENQUEUE_FAILED',
          category: 'internal',
          message: 'Не удалось поставить фоновую задачу в очередь.',
        });
      }
    },
  );

  app.post(
    '/api/admin/ops/worker/jobs/:id/retry',
    requireAuth,
    requirePermission('ops.super_admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const job = await retryJob(db, id);
        if (!job) {
          sendApiError(req, res, {
            status: 404,
            code: 'JOB_NOT_RETRYABLE',
            category: 'not_found',
            message: 'Задача не найдена или находится в статусе, не допускающем перезапуск.',
          });
          return;
        }
        await insertAppLog(
          db,
          'AUDIT',
          'WorkerQueue',
          `${req.principal?.name ?? 'Супер-админ'} перезапустил задачу ${job.jobType} (${job.id})`,
        );
        res.json({ job });
      } catch (err) {
        console.error('Job retry failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'WORKER_JOB_RETRY_FAILED',
          category: 'internal',
          message: 'Не удалось перезапустить задачу.',
        });
      }
    },
  );

  app.post(
    '/api/admin/ops/worker/jobs/:id/cancel',
    requireAuth,
    requirePermission('ops.super_admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const job = await cancelJob(db, id);
        if (!job) {
          sendApiError(req, res, {
            status: 404,
            code: 'JOB_NOT_CANCELLABLE',
            category: 'not_found',
            message: 'Задача не найдена или уже выполняется/завершена.',
          });
          return;
        }
        await insertAppLog(
          db,
          'AUDIT',
          'WorkerQueue',
          `${req.principal?.name ?? 'Супер-админ'} отменил задачу ${job.jobType} (${job.id})`,
        );
        res.json({ job });
      } catch (err) {
        console.error('Job cancel failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'WORKER_JOB_CANCEL_FAILED',
          category: 'internal',
          message: 'Не удалось отменить задачу.',
        });
      }
    },
  );

  app.put(
    '/api/admin/ops/worker/config',
    requireAuth,
    requirePermission('ops.super_admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(WorkerConfigPatchSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const current = await getWorkerRuntimeConfig(db);
        const merged = {
          concurrency: parsed.data.concurrency ?? current.concurrency,
          pollIntervalMs: parsed.data.pollIntervalMs ?? current.pollIntervalMs,
          leaseDurationSec: parsed.data.leaseDurationSec ?? current.leaseDurationSec,
          outboxRetentionHours: parsed.data.outboxRetentionHours ?? current.outboxRetentionHours,
          schedules: {
            ...current.schedules,
            ...(parsed.data.schedules ?? {}),
          },
        };
        const config = await saveWorkerRuntimeConfig(db, merged);
        await insertAppLog(
          db,
          'AUDIT',
          'WorkerQueue',
          `${req.principal?.name ?? 'Супер-админ'} обновил настройки воркера (concurrency=${config.concurrency}, poll=${config.pollIntervalMs}мс, lease=${config.leaseDurationSec}с)`,
        );
        res.json({ config });
      } catch (err) {
        console.error('Worker config save failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'WORKER_CONFIG_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить конфигурацию воркера.',
        });
      }
    },
  );

  // Chapter 05 (ARC-160): Centralized Secret Vault telemetry, masked secrets metadata & Step-Up key rotation
  app.get(
    '/api/admin/ops/vault',
    requireAuth,
    requirePermission('ops.super_admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const stepUp = await isSessionStepUpActive(db, req.principal?.sessionId);
        const snapshot = await getVaultStatusSnapshot(db, stepUp.active);
        res.json(snapshot);
      } catch (err) {
        console.error('Vault ops status failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'VAULT_STATUS_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить состояние Secret Vault.',
        });
      }
    },
  );

  app.post(
    '/api/admin/ops/vault/rotate',
    requireAuth,
    requirePermission('ops.super_admin'),
    requireStepUp,
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const actor = req.principal!;
        const report = await rotateVaultKeyVersion(db, {
          id: actor.userId,
          name: actor.name,
        });
        await refreshIntegrationsRuntimeCache(db);
        await insertAppLog(
          db,
          'AUDIT',
          'SecretVault',
          `${actor.name} выполнил транзакционную ротацию ключей Secret Vault v${report.previousKeyVersion} → v${report.newKeyVersion} (секретов: ${report.reencryptedVaultSecrets}, интеграций: ${report.reencryptedIntegrations}, 2FA: ${report.reencryptedMfaSecrets})`,
        );
        const snapshot = await getVaultStatusSnapshot(db, true);
        res.json({ ok: true, report, vault: snapshot });
      } catch (err) {
        console.error('Vault key rotation failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'VAULT_ROTATE_FAILED',
          category: 'internal',
          message:
            err instanceof Error
              ? err.message
              : 'Не удалось выполнить транзакционную ротацию ключей Secret Vault.',
        });
      }
    },
  );

  app.post('/api/admin/logs', requireAuth, async (req, res) => {
    try {
      const db = await getDb();
      const level = (['INFO', 'WARN', 'ERROR', 'AUDIT'].includes(req.body?.level)
        ? req.body.level
        : 'INFO') as AppLogEntry['level'];
      const source = sanitizeString(req.body?.source, 64) || 'Admin';
      const message = sanitizeString(req.body?.message, 300);
      if (!message) {
        res.status(400).json({ error: 'Сообщение журнала не может быть пустым.' });
        return;
      }
      const entry = await insertAppLog(db, level, source, message);
      res.status(201).json({ entry });
    } catch (err) {
      console.error('Append log failed:', err);
      res.status(500).json({ error: 'Не удалось записать событие журнала.' });
    }
  });

  app.get(
    '/api/admin/analytics/summary',
    requireAuth,
    requirePermission('analytics.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const access = req.access!;
        const db = await getDb();
        const queryParsed = parseZodOrRespond(AnalyticsRangeQuerySchema, req.query ?? {}, req, res);
        if (!queryParsed.ok) return;

        const rangeRes = resolveAnalyticsDateRange({
          period: queryParsed.data.period,
          from: queryParsed.data.from,
          to: queryParsed.data.to,
        });
        if (!rangeRes.ok) {
          sendApiError(req, res, {
            status: 422,
            code: 'INVALID_DATE_RANGE',
            category: 'validation',
            message: rangeRes.error,
          });
          return;
        }

        const requestedBranchRaw = sanitizeString(queryParsed.data.branchId, 64);
        const requestedBranch = requestedBranchRaw && requestedBranchRaw !== 'all' ? requestedBranchRaw : null;

        const scope = resolveAuthorizedBranchScope(access, requestedBranch);
        if (!scope.ok) {
          const meta = extractClientMeta(req);
          await recordSecurityAnomaly(db, {
            category: 'branch_scope_violation',
            severity: 'high',
            ipAddress: meta.ipAddress,
            userId: req.principal?.userId ?? null,
            path: req.originalUrl || req.path,
            details: `Попытка просмотра аналитики чужого филиала "${scope.forbiddenBranchId}".`,
            metadata: { forbiddenBranchId: scope.forbiddenBranchId, allowedBranchIds: access.branchIds },
          });
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: `Нет доступа к аналитике филиала "${scope.forbiddenBranchId}".`,
          });
          return;
        }

        const scopedBranchIds = scope.branchIds ?? undefined;

        const [allBranches, rawOrders, products, promotions, funnelCounts, reviews] = await Promise.all([
          listBranches(db),
          listOrders(db, scopedBranchIds),
          listProducts(db),
          access.branchScoped ? Promise.resolve([]) : listPromotions(db),
          getFunnelCounts(db, scopedBranchIds),
          listGuestReviews(db, { publishedOnly: false, limit: 200 }),
        ]);
        const branches = scopedBranchIds
          ? allBranches.filter((b) => scopedBranchIds.includes(b.id))
          : allBranches;
        const orders = filterOrdersByDateRange(rawOrders, rangeRes.range);

        const summary = computeAnalyticsSummary({
          orders,
          branches,
          products,
          promotions,
          funnelCounts,
          reviews,
          period: rangeRes.range.period,
          fromDate: rangeRes.range.fromDate,
          toDate: rangeRes.range.toDate,
        });

        res.json({ summary });
      } catch (err) {
        console.error('Analytics summary failed:', err);
        res.status(500).json({ error: 'Не удалось рассчитать аналитику.' });
      }
    },
  );

  // Chapter 14 (ARC-141..ARC-145): Financial P&L, Payment & COD Reconciliation, Hourly Demand & Snapshots
  app.get(
    '/api/admin/analytics/finance',
    requireAuth,
    requirePermission('analytics.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const access = req.access!;
        const db = await getDb();
        const queryParsed = parseZodOrRespond(AnalyticsRangeQuerySchema, req.query ?? {}, req, res);
        if (!queryParsed.ok) return;

        const rangeRes = resolveAnalyticsDateRange({
          period: queryParsed.data.period,
          from: queryParsed.data.from,
          to: queryParsed.data.to,
        });
        if (!rangeRes.ok) {
          sendApiError(req, res, {
            status: 422,
            code: 'INVALID_DATE_RANGE',
            category: 'validation',
            message: rangeRes.error,
          });
          return;
        }

        const requestedBranchRaw = sanitizeString(queryParsed.data.branchId, 64);
        const requestedBranch = requestedBranchRaw && requestedBranchRaw !== 'all' ? requestedBranchRaw : null;

        const scope = resolveAuthorizedBranchScope(access, requestedBranch);
        if (!scope.ok) {
          const meta = extractClientMeta(req);
          await recordSecurityAnomaly(db, {
            category: 'branch_scope_violation',
            severity: 'high',
            ipAddress: meta.ipAddress,
            userId: req.principal?.userId ?? null,
            path: req.originalUrl || req.path,
            details: `Попытка просмотра финансового отчёта чужого филиала "${scope.forbiddenBranchId}".`,
            metadata: { forbiddenBranchId: scope.forbiddenBranchId, allowedBranchIds: access.branchIds },
          });
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: `Нет доступа к финансовой аналитике филиала "${scope.forbiddenBranchId}".`,
          });
          return;
        }

        const report = await computeFinancialReport(db, {
          allowedBranchIds: scope.branchIds ?? undefined,
          range: rangeRes.range,
        });
        res.json({ report });
      } catch (err) {
        console.error('Financial report failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'FINANCIAL_REPORT_FAILED',
          category: 'internal',
          message: 'Не удалось сформировать финансовый отчёт и сверку оплат.',
        });
      }
    },
  );

  app.get(
    '/api/admin/analytics/snapshots',
    requireAuth,
    requirePermission('analytics.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const access = req.access!;
        const db = await getDb();
        const queryParsed = parseZodOrRespond(AnalyticsRangeQuerySchema, req.query ?? {}, req, res);
        if (!queryParsed.ok) return;

        const rangeRes = resolveAnalyticsDateRange({
          period: queryParsed.data.period,
          from: queryParsed.data.from,
          to: queryParsed.data.to,
        });
        if (!rangeRes.ok) {
          sendApiError(req, res, {
            status: 422,
            code: 'INVALID_DATE_RANGE',
            category: 'validation',
            message: rangeRes.error,
          });
          return;
        }

        const requestedBranchRaw = sanitizeString(queryParsed.data.branchId, 64);
        const requestedBranch = requestedBranchRaw && requestedBranchRaw !== 'all' ? requestedBranchRaw : null;

        const scope = resolveAuthorizedBranchScope(access, requestedBranch);
        if (!scope.ok) {
          const meta = extractClientMeta(req);
          await recordSecurityAnomaly(db, {
            category: 'branch_scope_violation',
            severity: 'high',
            ipAddress: meta.ipAddress,
            userId: req.principal?.userId ?? null,
            path: req.originalUrl || req.path,
            details: `Попытка просмотра дневных срезов чужого филиала "${scope.forbiddenBranchId}".`,
            metadata: { forbiddenBranchId: scope.forbiddenBranchId, allowedBranchIds: access.branchIds },
          });
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: `Нет доступа к дневным срезам филиала "${scope.forbiddenBranchId}".`,
          });
          return;
        }

        const snapshots = await listDailyAnalyticsSnapshots(db, {
          allowedBranchIds: scope.branchIds ?? undefined,
          fromDate: rangeRes.range.fromDate,
          toDate: rangeRes.range.toDate,
          limit: 90,
        });
        res.json({ snapshots });
      } catch (err) {
        console.error('Analytics snapshots list failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'ANALYTICS_SNAPSHOTS_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить дневные срезы аналитики.',
        });
      }
    },
  );

  app.post(
    '/api/admin/analytics/snapshots/rebuild',
    requireAuth,
    requirePermission('analytics.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(AnalyticsSnapshotRebuildSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const result = await buildDailyAnalyticsSnapshots(db, {
          daysBack: parsed.data.daysBack,
        });
        const actor = req.principal?.name ?? 'Администратор';
        await insertAppLog(
          db,
          'AUDIT',
          'Analytics',
          `${actor} пересчитал дневные финансовые срезы за ${parsed.data.daysBack} дн. (дней: ${result.daysProcessed}, записей: ${result.rowsUpserted})`,
        );
        await dispatchPendingOutbox(db);
        res.json({ result });
      } catch (err) {
        console.error('Analytics snapshots rebuild failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'ANALYTICS_SNAPSHOTS_REBUILD_FAILED',
          category: 'internal',
          message: 'Не удалось пересчитать дневные срезы аналитики.',
        });
      }
    },
  );

  // ARC-158: Branch-scoped & field-projected fast admin search
  app.get(
    '/api/admin/search',
    requireAuth,
    requirePermission('orders.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const access = req.access!;
        const q = sanitizeString(req.query.q, 120).toLowerCase();
        const requestedBranchRaw = sanitizeString(req.query.branchId, 64);
        const requestedBranch = requestedBranchRaw && requestedBranchRaw !== 'all' ? requestedBranchRaw : null;

        const scope = resolveAuthorizedBranchScope(access, requestedBranch);
        if (!scope.ok) {
          const meta = extractClientMeta(req);
          await recordSecurityAnomaly(db, {
            category: 'branch_scope_violation',
            severity: 'high',
            ipAddress: meta.ipAddress,
            userId: req.principal?.userId ?? null,
            path: req.originalUrl || req.path,
            details: `Попытка поиска по чужому филиалу "${scope.forbiddenBranchId}".`,
            metadata: { forbiddenBranchId: scope.forbiddenBranchId, allowedBranchIds: access.branchIds },
          });
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: `Нет доступа к поиску по филиалу "${scope.forbiddenBranchId}".`,
          });
          return;
        }

        const orders = await listOrders(db, scope.branchIds ?? undefined);
        const matchedOrders = (q
          ? orders.filter(
              (o) =>
                o.orderNumber.toLowerCase().includes(q) ||
                o.customerName.toLowerCase().includes(q) ||
                o.customerPhone.toLowerCase().includes(q),
            )
          : orders
        )
          .slice(0, 30)
          .map((o) => projectOrderForAccess(o, access));

        res.json({ orders: matchedOrders, total: matchedOrders.length });
      } catch (err) {
        console.error('Admin search failed:', err);
        res.status(500).json({ error: 'Не удалось выполнить поиск.' });
      }
    },
  );

  app.get(
    '/api/admin/export/orders.csv',
    requireAuth,
    requirePermission('orders.export'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const access = req.access!;
        const db = await getDb();
        const queryParsed = parseZodOrRespond(AnalyticsRangeQuerySchema, req.query ?? {}, req, res);
        if (!queryParsed.ok) return;

        const rangeRes = resolveAnalyticsDateRange({
          period: queryParsed.data.period,
          from: queryParsed.data.from,
          to: queryParsed.data.to,
        });
        if (!rangeRes.ok) {
          sendApiError(req, res, {
            status: 422,
            code: 'INVALID_DATE_RANGE',
            category: 'validation',
            message: rangeRes.error,
          });
          return;
        }

        const requestedBranchRaw = sanitizeString(queryParsed.data.branchId, 64);
        const requestedBranch = requestedBranchRaw && requestedBranchRaw !== 'all' ? requestedBranchRaw : null;

        const scope = resolveAuthorizedBranchScope(access, requestedBranch);
        if (!scope.ok) {
          const meta = extractClientMeta(req);
          await recordSecurityAnomaly(db, {
            category: 'branch_scope_violation',
            severity: 'high',
            ipAddress: meta.ipAddress,
            userId: req.principal?.userId ?? null,
            path: req.originalUrl || req.path,
            details: `Попытка экспорта CSV заказов чужого филиала "${scope.forbiddenBranchId}".`,
            metadata: { forbiddenBranchId: scope.forbiddenBranchId, allowedBranchIds: access.branchIds },
          });
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: `Нет доступа к экспорту заказов филиала "${scope.forbiddenBranchId}".`,
          });
          return;
        }

        const [branches, allOrders] = await Promise.all([
          listBranches(db),
          listOrders(db, scope.branchIds ?? undefined),
        ]);
        const includeTest = String(req.query.includeTest ?? '').toLowerCase() === 'true';
        const filteredByRange = filterOrdersByDateRange(allOrders, rangeRes.range);
        const orders = includeTest ? filteredByRange : filteredByRange.filter((o) => !o.isTest);
        const csv = buildOrdersCsv(orders, branches);
        const stamp = new Date().toISOString().slice(0, 10);

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="restavo-orders-${stamp}.csv"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(csv);
      } catch (err) {
        console.error('Orders CSV export failed:', err);
        res.status(500).json({ error: 'Не удалось выгрузить CSV заказов.' });
      }
    },
  );

  // Chapter 14 (ARC-144): Financial Reconciliation & P&L Audit CSV Export
  app.get(
    '/api/admin/export/finance.csv',
    requireAuth,
    requirePermission('orders.export'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const access = req.access!;
        const db = await getDb();
        const queryParsed = parseZodOrRespond(AnalyticsRangeQuerySchema, req.query ?? {}, req, res);
        if (!queryParsed.ok) return;

        const rangeRes = resolveAnalyticsDateRange({
          period: queryParsed.data.period,
          from: queryParsed.data.from,
          to: queryParsed.data.to,
        });
        if (!rangeRes.ok) {
          sendApiError(req, res, {
            status: 422,
            code: 'INVALID_DATE_RANGE',
            category: 'validation',
            message: rangeRes.error,
          });
          return;
        }

        const requestedBranchRaw = sanitizeString(queryParsed.data.branchId, 64);
        const requestedBranch = requestedBranchRaw && requestedBranchRaw !== 'all' ? requestedBranchRaw : null;

        const scope = resolveAuthorizedBranchScope(access, requestedBranch);
        if (!scope.ok) {
          const meta = extractClientMeta(req);
          await recordSecurityAnomaly(db, {
            category: 'branch_scope_violation',
            severity: 'high',
            ipAddress: meta.ipAddress,
            userId: req.principal?.userId ?? null,
            path: req.originalUrl || req.path,
            details: `Попытка экспорта финансового CSV чужого филиала "${scope.forbiddenBranchId}".`,
            metadata: { forbiddenBranchId: scope.forbiddenBranchId, allowedBranchIds: access.branchIds },
          });
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: `Нет доступа к финансовой выгрузке филиала "${scope.forbiddenBranchId}".`,
          });
          return;
        }

        const scopedBranchIds = scope.branchIds ?? undefined;
        const [report, allBranches, rawOrders] = await Promise.all([
          computeFinancialReport(db, {
            allowedBranchIds: scopedBranchIds,
            range: rangeRes.range,
          }),
          listBranches(db),
          listOrders(db, scopedBranchIds),
        ]);
        const branches = scopedBranchIds
          ? allBranches.filter((b) => scopedBranchIds.includes(b.id))
          : allBranches;
        const periodOrders = filterOrdersByDateRange(
          rawOrders.filter((o) => !o.isTest),
          rangeRes.range,
        );
        const csv = buildFinancialReconciliationCsv(report, periodOrders, branches);
        const stamp = new Date().toISOString().slice(0, 10);

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="restavo-finance-${stamp}.csv"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(csv);
      } catch (err) {
        console.error('Finance CSV export failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'FINANCE_CSV_EXPORT_FAILED',
          category: 'internal',
          message: 'Не удалось выгрузить финансовый отчёт в CSV.',
        });
      }
    },
  );

  app.get(
    '/api/admin/export/customers.csv',
    requireAuth,
    requirePermission('crm.read'),
    requirePermission('orders.export'),
    async (_req, res) => {
      try {
        const db = await getDb();
        const customers = await listCustomers(db);
        const csv = buildCustomersCsv(customers);
        const stamp = new Date().toISOString().slice(0, 10);

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="restavo-customers-${stamp}.csv"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(csv);
      } catch (err) {
        console.error('Customers CSV export failed:', err);
        res.status(500).json({ error: 'Не удалось выгрузить базу клиентов в CSV.' });
      }
    },
  );

  app.get(
    '/api/admin/audit-logs',
    requireAuth,
    requirePermission('team.read'),
    async (req, res) => {
      try {
        const db = await getDb();
        const level = sanitizeString(req.query.level, 16) || undefined;
        const category = sanitizeString(req.query.category, 24) || undefined;
        const query = sanitizeString(req.query.q, 120) || undefined;
        const limit = Number(req.query.limit) || 150;
        const logs = await listAppLogsFiltered(db, { level, category, query, limit });
        res.json({ logs, total: logs.length });
      } catch (err) {
        console.error('Audit logs query failed:', err);
        res.status(500).json({ error: 'Не удалось загрузить журнал действий команды.' });
      }
    },
  );

  // Chapter 02 (ARC-145): Consistent PostgreSQL logical snapshot backup with SHA-256 checksum
  app.get(
    '/api/admin/backup/postgresql',
    requireAuth,
    requirePermission('ops.super_admin', 'security.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const actor = req.principal!;
        const backup = await createLogicalPostgresBackup(db);
        const kb = Math.max(1, Math.round(backup.jsonBuffer.length / 1024));
        const stamp = new Date().toISOString().slice(0, 10);

        await insertAppLog(
          db,
          'AUDIT',
          'Backup',
          `${actor.name} (${actor.role}) скачал логический снимок PostgreSQL (${kb} КБ, sha256=${backup.sha256.slice(0, 12)})`,
        );

        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="restavo-pg-backup-${stamp}.json"`);
        res.setHeader('X-Backup-SHA256', backup.sha256);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'no-store');
        res.send(backup.jsonBuffer);
      } catch (err) {
        console.error('PostgreSQL backup failed:', err);
        res.status(500).json({ error: 'Не удалось сформировать резервную копию PostgreSQL.' });
      }
    },
  );

  // ---------------- CHAPTER 14 (ARC-124): REAL OPERATIONAL NOTIFICATION CENTER ----------------
  app.get('/api/admin/workspace/notifications', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = await getDb();
      const userId = req.principal?.userId ?? 'anon';
      const ackKey = `workspace_notif_ack_${userId}`;
      const ackIds = await getAppSetting<string[]>(db, ackKey, []);
      const ackSet = new Set(Array.isArray(ackIds) ? ackIds : []);

      const [slaOrders, pausedBranches, blockedProducts, failedJobs, openIncidents, lowReviews] =
        await Promise.all([
          db.query<{ id: string; order_number: string; sla_minutes: number }>(
            `SELECT id, order_number, sla_minutes FROM orders
             WHERE status NOT IN ('DELIVERED', 'CANCELLED') AND is_test = FALSE AND sla_minutes >= 35
             ORDER BY sla_minutes DESC LIMIT 10`,
          ),
          db.query<{ id: string; name: string }>(
            `SELECT id, name FROM branches WHERE status = 'paused' LIMIT 10`,
          ),
          db.query<{ id: string; name: string; hard_block_reason: string }>(
            `SELECT id, name, hard_block_reason FROM products WHERE hard_block = TRUE LIMIT 10`,
          ),
          db.query<{ id: string; job_type: string; last_error: string }>(
            `SELECT id, job_type, last_error FROM background_jobs WHERE status = 'failed' ORDER BY updated_at DESC LIMIT 10`,
          ),
          db.query<{ id: string; title: string; severity: string }>(
            `SELECT id, title, severity FROM quality_incidents WHERE status IN ('open', 'in_progress') ORDER BY created_at DESC LIMIT 10`,
          ),
          db.query<{ id: string; author_name: string; rating: number }>(
            `SELECT id, author_name, rating FROM guest_reviews WHERE rating <= 3 AND (official_reply IS NULL OR official_reply = '') ORDER BY created_at DESC LIMIT 5`,
          ),
        ]);

      type OpNotif = {
        id: string;
        severity: 'critical' | 'warning' | 'info';
        category: string;
        title: string;
        message: string;
        targetSection: string;
        acknowledged: boolean;
      };

      const items: OpNotif[] = [];

      for (const o of slaOrders.rows) {
        const id = `sla:${o.id}`;
        items.push({
          id,
          severity: Number(o.sla_minutes) >= 50 ? 'critical' : 'warning',
          category: 'SLA заказов',
          title: `Просрочка SLA: заказ ${o.order_number}`,
          message: `Время выполнения достигло ${o.sla_minutes} мин — проверьте статус на кухне или у курьера.`,
          targetSection: 'orders',
          acknowledged: ackSet.has(id),
        });
      }

      for (const b of pausedBranches.rows) {
        const id = `branch_pause:${b.id}`;
        items.push({
          id,
          severity: 'warning',
          category: 'Филиалы',
          title: `Приём заказов на паузе: ${b.name}`,
          message: 'Гости видят уведомление о приостановке приёма заказов на витрине.',
          targetSection: 'branches',
          acknowledged: ackSet.has(id),
        });
      }

      for (const p of blockedProducts.rows) {
        const id = `hard_block:${p.id}`;
        items.push({
          id,
          severity: 'warning',
          category: 'Каталог',
          title: `Жёсткий запрет продажи: ${p.name}`,
          message: p.hard_block_reason || 'Позиция заблокирована по всей сети (Hard Block).',
          targetSection: 'products',
          acknowledged: ackSet.has(id),
        });
      }

      for (const j of failedJobs.rows) {
        const id = `job_failed:${j.id}`;
        items.push({
          id,
          severity: 'critical',
          category: 'Очередь воркера',
          title: `Сбой фоновой задачи: ${j.job_type}`,
          message: j.last_error || 'Задача перешла в failed — повторите запуск в панели воркера.',
          targetSection: 'superadmin',
          acknowledged: ackSet.has(id),
        });
      }

      for (const inc of openIncidents.rows) {
        const id = `incident:${inc.id}`;
        items.push({
          id,
          severity: inc.severity === 'critical' ? 'critical' : 'warning',
          category: 'Контроль качества',
          title: `Открыт инцидент: ${inc.title}`,
          message: 'Требуется разбор и решение по обращению гостя.',
          targetSection: 'branches',
          acknowledged: ackSet.has(id),
        });
      }

      for (const rev of lowReviews.rows) {
        const id = `review:${rev.id}`;
        items.push({
          id,
          severity: 'info',
          category: 'Отзывы',
          title: `Неотвеченный отзыв (${rev.rating}★) от ${rev.author_name}`,
          message: 'Добавьте официальный ответ в разделе «Страницы и отзывы».',
          targetSection: 'pages',
          acknowledged: ackSet.has(id),
        });
      }

      const unreadCount = items.filter((i) => !i.acknowledged).length;
      res.json({ items, unreadCount, generatedAt: new Date().toISOString() });
    } catch (err) {
      console.error('Operational notifications failed:', err);
      res.status(500).json({ error: 'Не удалось загрузить операционные уведомления.' });
    }
  });

  app.post('/api/admin/workspace/notifications/ack', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = await getDb();
      const userId = req.principal?.userId ?? 'anon';
      const ackKey = `workspace_notif_ack_${userId}`;
      const incoming = Array.isArray(req.body?.ids) ? req.body.ids.map((x: unknown) => String(x)).slice(0, 200) : [];
      const existing = await getAppSetting<string[]>(db, ackKey, []);
      const merged = Array.from(new Set([...(Array.isArray(existing) ? existing : []), ...incoming])).slice(-300);
      await setAppSetting(db, ackKey, merged);
      res.json({ ok: true, acknowledgedCount: merged.length });
    } catch (err) {
      console.error('Ack notifications failed:', err);
      res.status(500).json({ error: 'Не удалось обновить статус уведомлений.' });
    }
  });

  // ---------------- CHAPTER 15 (ARC-131): SINGLE-OWNER CONFIG REGISTRY ----------------
  app.get('/api/admin/config/registry', requireAuth, async (_req, res) => {
    try {
      const db = await getDb();
      const rows = await db.query<{ key: string; updated_at: string }>(
        'SELECT key, updated_at FROM app_settings ORDER BY key ASC',
      );
      const updatedMap = new Map(rows.rows.map((r) => [r.key, r.updated_at]));

      const registry = [
        { key: 'brand_settings', owner: 'Настройки бренда', section: 'settings', storage: 'app_settings', updatedAt: updatedMap.get('brand_settings') ?? null },
        { key: 'cart_checkout_policy', owner: 'Политика корзины и модификаторов', section: 'settings', storage: 'app_settings', updatedAt: updatedMap.get('cart_checkout_policy') ?? null },
        { key: 'checkout_policy', owner: 'Политика Checkout и резервов', section: 'settings', storage: 'app_settings', updatedAt: updatedMap.get('checkout_policy') ?? null },
        { key: 'bonus_program', owner: 'Программа лояльности и кэшбэк', section: 'marketing', storage: 'app_settings', updatedAt: updatedMap.get('bonus_program') ?? null },
        { key: 'security_policy', owner: 'Безопасность, MFA и сессии', section: 'team', storage: 'app_settings', updatedAt: updatedMap.get('security_policy') ?? null },
        { key: 'api_platform_config', owner: 'Платформа API и идемпотентность', section: 'superadmin', storage: 'app_settings', updatedAt: updatedMap.get('api_platform_config') ?? null },
        { key: 'worker_runtime_config', owner: 'Фоновый воркер и Outbox', section: 'superadmin', storage: 'app_settings', updatedAt: updatedMap.get('worker_runtime_config') ?? null },
        { key: 'storefront_config', owner: 'Дизайн витрины и темы', section: 'design', storage: 'app_settings', updatedAt: updatedMap.get('storefront_config') ?? null },
      ];

      res.json({ registry, totalKeysInDb: rows.rows.length });
    } catch (err) {
      console.error('Config registry load failed:', err);
      res.status(500).json({ error: 'Не удалось загрузить реестр конфигурации.' });
    }
  });

  // ---------------- CHAPTER 33 (ARC-168, ARC-170): REAL SLO & SITEJOURNAL SNAPSHOT ----------------
  app.get('/api/admin/ops/slo', requireAuth, async (_req, res) => {
    try {
      const db = await getDb();
      const [pendingJobs, failedJobs, pendingOutbox] = await Promise.all([
        db.queryOne<{ cnt: string | number }>(`SELECT COUNT(*) AS cnt FROM background_jobs WHERE status IN ('queued', 'running')`),
        db.queryOne<{ cnt: string | number }>(`SELECT COUNT(*) AS cnt FROM background_jobs WHERE status = 'failed'`),
        db.queryOne<{ cnt: string | number }>(`SELECT COUNT(*) AS cnt FROM outbox_events WHERE status = 'pending'`),
      ]);

      const mem = process.memoryUsage();
      res.json({
        status: Number(failedJobs?.cnt ?? 0) > 0 ? 'degraded' : 'healthy',
        uptimeSeconds: Math.round(process.uptime()),
        nodeVersion: process.version,
        memoryMb: {
          rss: Math.round(mem.rss / 1024 / 1024),
          heapUsed: Math.round(mem.heapUsed / 1024 / 1024),
          heapTotal: Math.round(mem.heapTotal / 1024 / 1024),
        },
        queues: {
          pendingJobs: Number(pendingJobs?.cnt ?? 0),
          failedJobs: Number(failedJobs?.cnt ?? 0),
          pendingOutbox: Number(pendingOutbox?.cnt ?? 0),
        },
        checkedAt: new Date().toISOString(),
      });
    } catch (err) {
      console.error('SLO snapshot failed:', err);
      res.status(500).json({ error: 'Не удалось получить метрики SLO.' });
    }
  });

  // ---------------- TRAXIO-STYLE AUTO-UPDATER (SUPER_ADMIN ONLY) ----------------
  app.get(
    '/api/admin/ops/updates/status',
    requireAuth,
    requirePermission('ops.super_admin'),
    async (_req, res) => {
      try {
        const db = await getDb();
        const status = await getUpdateStatus(db);
        res.json(status);
      } catch (err) {
        console.error('Update status failed:', err);
        res.status(500).json({ error: 'Не удалось получить статус обновлений.' });
      }
    },
  );

  app.post(
    '/api/admin/ops/updates/check',
    requireAuth,
    requirePermission('ops.super_admin'),
    async (_req, res) => {
      try {
        const db = await getDb();
        const status = await checkUpdatesNow(db);
        res.json(status);
      } catch (err) {
        console.error('Check updates failed:', err);
        res.status(500).json({ error: 'Не удалось проверить обновления.' });
      }
    },
  );

  app.put(
    '/api/admin/ops/updates/config',
    requireAuth,
    requirePermission('ops.super_admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const body = (req.body ?? {}) as {
          repoUrl?: string;
          autoCheck?: boolean;
          intervalMin?: number;
          githubToken?: string;
        };
        const cfg = await saveUpdateConfig(db, {
          repoUrl: typeof body.repoUrl === 'string' ? body.repoUrl : undefined,
          autoCheck: typeof body.autoCheck === 'boolean' ? body.autoCheck : undefined,
          intervalMin: typeof body.intervalMin === 'number' ? body.intervalMin : undefined,
          githubToken: typeof body.githubToken === 'string' ? body.githubToken : undefined,
        });
        const actor = req.principal?.name ?? 'Супер-админ';
        await insertAppLog(db, 'AUDIT', 'Updater', `${actor} обновил конфигурацию обновлений (${cfg.repoUrl})`);
        const status = await checkUpdatesNow(db);
        res.json(status);
      } catch (err) {
        console.error('Save update config failed:', err);
        res.status(500).json({ error: 'Не удалось сохранить настройки обновлений.' });
      }
    },
  );

  app.get(
    '/api/admin/ops/updates/progress',
    requireAuth,
    requirePermission('ops.super_admin'),
    async (_req, res) => {
      try {
        const progress = await getUpdateProgress();
        res.json(progress);
      } catch (err) {
        console.error('Update progress failed:', err);
        res.status(500).json({ error: 'Не удалось получить статус агента обновлений.' });
      }
    },
  );

  app.post(
    '/api/admin/ops/updates/apply',
    requireAuth,
    requirePermission('ops.super_admin'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const tag = String(req.body?.tag ?? '').trim();
        if (!tag) {
          res.status(400).json({ error: 'Укажите целевую версию (тег)' });
          return;
        }
        const action = req.body?.action === 'rollback' ? 'rollback' : 'update';
        const result = await applyUpdate({ tag, action });
        const db = await getDb();
        const actor = req.principal?.name ?? 'Супер-админ';
        await insertAppLog(
          db,
          'AUDIT',
          'Updater',
          `${actor}: ${action} → ${tag} (${result.triggered ? 'webhook' : 'manual CLI'})`,
        );
        if (result.statusCode && result.statusCode >= 400) {
          res.status(result.statusCode).json({
            error: result.error ?? result.message,
            command: result.command,
          });
          return;
        }
        res.json({
          triggered: result.triggered,
          command: result.command,
          message: result.message,
        });
      } catch (err) {
        console.error('Apply update failed:', err);
        res.status(500).json({ error: 'Не удалось запустить обновление.' });
      }
    },
  );
}
