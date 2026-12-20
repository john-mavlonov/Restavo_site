import crypto from 'node:crypto';
import type {
  BackgroundJobQueue,
  BackgroundJobRecord,
  WorkerStatusSnapshot,
} from '../../types/domain.ts';
import {
  getAppSetting,
  getBranchById,
  getDb,
  getOrderById,
  insertAppLog,
  refundOrderBonusOnCancel,
  updateOrderStatusWithRevision,
} from '../db.ts';
import type { BonusProgramConfig } from '../../types/domain.ts';
import { INITIAL_BONUS_PROGRAM } from '../../data/seedData.ts';
import { expireBonusLotsJob, normalizeBonusProgramConfig } from './bonusLedger.ts';
import {
  recalculateAllRfmSegments,
  reconcileCampaignAttribution,
  releasePromotionRedemptionsForOrder,
} from './marketingEngine.ts';
import { executeAutomationsSweep } from './automationsEngine.ts';
import {
  releasePersonalOfferClaimsForOrder,
  releasePromoCodeReservationsForOrder,
} from './promoCodesEngine.ts';
import { buildDailyAnalyticsSnapshots } from './analyticsEngine.ts';
import { runSlaWatchdog, syncDispatchOnOrderStatusChange } from './logisticsEngine.ts';
import { retryDueWebhookDeliveries } from './integrationsEngine.ts';
import { recalculateProductPopularity } from './catalogMerchandisingEngine.ts';
import type { PgDatabase } from '../pg/client.ts';
import { verifyDatabaseIntegrity } from '../pg/migrations.ts';
import { sseHub } from '../sseHub.ts';
import { sendOrderToBranchTelegram, syncOrderTelegramMessage } from '../telegram.ts';
import { reconcilePendingAndUnknownPayments } from '../payments.ts';
import { expireStaleQuotesAndHolds } from './checkoutPipeline.ts';
import { purgeExpiredIdempotencyKeys } from './idempotency.ts';
import { runLicenseHeartbeat } from './licensing.ts';
import {
  claimNextJob,
  completeJob,
  enqueueJob,
  failJob,
  getWorkerRuntimeConfig,
  reclaimExpiredLeases,
  updateJobProgress,
} from './jobQueue.ts';
import {
  appendOutboxEvent,
  claimUnpublishedOutboxEvents,
  pruneOldOutboxEvents,
} from './outbox.ts';

export interface JobExecutionContext {
  db: PgDatabase;
  workerId: string;
  job: BackgroundJobRecord;
  reportProgress: (percent: number) => Promise<void>;
}

export type JobHandler = (ctx: JobExecutionContext) => Promise<Record<string, unknown>>;

export const BUILTIN_MAINTENANCE_JOB_TYPES = [
  'payments.reconcile_pending',
  'payments.reconcile_unknown',
  'checkout.expire_holds',
  'loyalty.expire_bonuses',
  'crm.recalculate_rfm',
  'marketing.reconcile_attribution',
  'marketing.run_automations',
  'logistics.sla_watchdog',
  'analytics.build_daily_snapshot',
  'integrations.retry_webhooks',
  'catalog.recalculate_popularity',
  'ops.log_retention',
  'ops.license_heartbeat',
  'ops.backup_verify',
] as const;

export type BuiltinMaintenanceJobType = (typeof BUILTIN_MAINTENANCE_JOB_TYPES)[number];

const defaultHandlers: Record<string, JobHandler> = {
  'telegram.send_order': async ({ db, job, reportProgress }) => {
    const orderId = String(job.payload.orderId ?? '');
    const branchId = String(job.payload.branchId ?? '');
    const order = await getOrderById(db, orderId);
    const branch = await getBranchById(db, branchId);
    if (!order || !branch) {
      return { skipped: true, reason: 'order_or_branch_missing' };
    }
    await reportProgress(40);
    await sendOrderToBranchTelegram(db, order, branch);
    await reportProgress(90);
    await appendOutboxEvent(db, {
      eventType: 'telegram:updated',
      aggregateType: 'order',
      aggregateId: order.id,
      branchId: branch.id,
      visibility: 'admin',
      payload: { branchId: branch.id, orderId: order.id, ts: Date.now() },
    });
    return { sent: true, orderId: order.id, branchId: branch.id };
  },

  'telegram.sync_order': async ({ db, job, reportProgress }) => {
    const orderId = String(job.payload.orderId ?? '');
    const branchId = String(job.payload.branchId ?? '');
    const order = await getOrderById(db, orderId);
    const branch = await getBranchById(db, branchId);
    if (!order || !branch) {
      return { skipped: true, reason: 'order_or_branch_missing' };
    }
    await reportProgress(50);
    await syncOrderTelegramMessage(db, order, branch);
    await appendOutboxEvent(db, {
      eventType: 'telegram:updated',
      aggregateType: 'order',
      aggregateId: order.id,
      branchId: branch.id,
      visibility: 'admin',
      payload: { branchId: branch.id, orderId: order.id, ts: Date.now() },
    });
    return { synced: true, orderId: order.id, branchId: branch.id };
  },

  'payments.reconcile_pending': async ({ db, reportProgress }) => {
    const staleCutoffMs = Date.now() - 30 * 60 * 1000;
    const pendingRes = await db.query<{ id: string; order_id: string; provider: string }>(
      `SELECT id, order_id, provider FROM payments
       WHERE status = 'pending' AND created_at_ms < $1`,
      [staleCutoffMs],
    );
    await reportProgress(50);
    const reconcileRes = await reconcilePendingAndUnknownPayments(db);
    const pendingCount = pendingRes.rows.length;
    if (pendingCount > 0 || reconcileRes.updated > 0) {
      await insertAppLog(
        db,
        'INFO',
        'Worker:Payments',
        `Сверка платежей: проверено ${reconcileRes.checked}, обновлено ${reconcileRes.updated}, зависших >30м: ${pendingCount}`,
      );
    }
    return {
      checkedAt: new Date().toISOString(),
      stalePendingCount: pendingCount,
      reconciledChecked: reconcileRes.checked,
      reconciledUpdated: reconcileRes.updated,
    };
  },

  'payments.reconcile_unknown': async ({ db, job, reportProgress }) => {
    await reportProgress(25);
    const specificPaymentId =
      typeof job.payload?.paymentId === 'string' && job.payload.paymentId.trim()
        ? job.payload.paymentId.trim()
        : undefined;
    const reconcileRes = await reconcilePendingAndUnknownPayments(db, specificPaymentId);
    await reportProgress(100);
    return {
      checkedAt: new Date().toISOString(),
      paymentId: specificPaymentId ?? null,
      checked: reconcileRes.checked,
      updated: reconcileRes.updated,
    };
  },

  'checkout.expire_holds': async ({ db, reportProgress }) => {
    await reportProgress(25);
    const result = await expireStaleQuotesAndHolds(db, Date.now());
    await reportProgress(60);
    let autoCancelledOrders = 0;
    for (const orderId of result.releasedOrderIds) {
      const ord = await getOrderById(db, orderId);
      if (!ord) continue;
      const isOnline =
        ord.paymentMethod === 'online_tbank_sbp' || ord.paymentMethod === 'online_yookassa';
      if (isOnline && ord.status === 'NEW' && ord.paymentStatus === 'pending') {
        await updateOrderStatusWithRevision(db, ord.id, 'CANCELLED', 'Worker:CheckoutHolds', {
          cancelReason: 'Истекло время ожидания онлайн-оплаты',
          note: 'Автоматическая отмена: истёк резерв оплаты',
        });
        if (!ord.isTest && ord.bonusSpent > 0) {
          await refundOrderBonusOnCancel(
            db,
            ord.id,
            'Worker:CheckoutHolds',
            'Истекло время ожидания онлайн-оплаты',
          );
        }
        await releasePromotionRedemptionsForOrder(db, ord.id);
        await releasePromoCodeReservationsForOrder(db, ord.id);
        await releasePersonalOfferClaimsForOrder(db, ord.id);
        await syncDispatchOnOrderStatusChange(db, ord, 'CANCELLED');
        autoCancelledOrders += 1;
      }
    }
    if (result.expiredQuotes > 0 || result.expiredHolds > 0 || autoCancelledOrders > 0) {
      await insertAppLog(
        db,
        'INFO',
        'Worker:CheckoutHolds',
        `Очистка резервов checkout: quotes=${result.expiredQuotes}, holds=${result.expiredHolds}, автоотмен=${autoCancelledOrders}`,
      );
    }
    await reportProgress(95);
    return {
      checkedAt: new Date().toISOString(),
      expiredQuotes: result.expiredQuotes,
      expiredHolds: result.expiredHolds,
      autoCancelledOrders,
    };
  },

  'loyalty.expire_bonuses': async ({ db, reportProgress }) => {
    await reportProgress(25);
    const rawProgram = await getAppSetting<BonusProgramConfig>(
      db,
      'bonus_program',
      INITIAL_BONUS_PROGRAM,
    );
    const program = normalizeBonusProgramConfig(rawProgram);
    const result = await expireBonusLotsJob(db, Date.now(), program.notifyBeforeExpirationDays);
    await reportProgress(85);
    if (result.expiredLotsCount > 0 || result.expiringSoonCustomers.length > 0) {
      await insertAppLog(
        db,
        'INFO',
        'Worker:Loyalty',
        `Сгорание бонусных партий: сгорело ${result.expiredPointsTotal} Б (${result.expiredLotsCount} партий), защищено в резервах ${result.protectedHeldPoints} Б, напоминаний о скором сгорании: ${result.expiringSoonCustomers.length}`,
      );
    }
    const customersRes = await db.query<{ cnt: string | number; total_bonus: string | number }>(
      'SELECT COUNT(*) AS cnt, COALESCE(SUM(bonus_balance), 0) AS total_bonus FROM customers WHERE bonus_balance > 0',
    );
    const row = customersRes.rows[0];
    await reportProgress(100);
    return {
      checkedAt: new Date().toISOString(),
      expiredLotsCount: result.expiredLotsCount,
      expiredPointsTotal: result.expiredPointsTotal,
      protectedHeldPoints: result.protectedHeldPoints,
      expiringSoonRemindersCount: result.expiringSoonCustomers.length,
      activeHolders: Number(row?.cnt ?? 0),
      totalBonusPool: Number(row?.total_bonus ?? 0),
    };
  },

  'crm.recalculate_rfm': async ({ db, reportProgress }) => {
    await reportProgress(30);
    const result = await recalculateAllRfmSegments(db, undefined, 'Worker:RFM');
    await reportProgress(95);
    return {
      scannedCustomers: result.scannedCount,
      reclassifiedCount: result.updatedCount,
      thresholds: result.thresholds,
      checkedAt: result.recalculatedAt,
    };
  },

  'marketing.reconcile_attribution': async ({ db, reportProgress }) => {
    await reportProgress(30);
    const report = await reconcileCampaignAttribution(db);
    await reportProgress(95);
    return {
      reconciledCampaigns: report.reconciledCampaigns,
      checkedAt: report.reconciledAt,
    };
  },

  'marketing.run_automations': async ({ db, reportProgress }) => {
    await reportProgress(25);
    const report = await executeAutomationsSweep(db);
    await reportProgress(95);
    return {
      ...report,
      checkedAt: new Date().toISOString(),
    };
  },

  'logistics.sla_watchdog': async ({ db, reportProgress }) => {
    await reportProgress(30);
    const report = await runSlaWatchdog(db);
    await reportProgress(95);
    return {
      checkedOrders: report.checkedOrders,
      newAlertsCount: report.newAlertsCount,
      warnCount: report.warnCount,
      criticalCount: report.criticalCount,
      checkedAt: report.checkedAt,
    };
  },

  'analytics.build_daily_snapshot': async ({ db, job, reportProgress }) => {
    await reportProgress(25);
    const rawDays = Number(job.payload?.daysBack ?? 30);
    const daysBack = Number.isFinite(rawDays) ? Math.max(1, Math.min(365, Math.round(rawDays))) : 30;
    const result = await buildDailyAnalyticsSnapshots(db, { daysBack });
    await reportProgress(95);
    return {
      daysBack,
      daysProcessed: result.daysProcessed,
      rowsUpserted: result.rowsUpserted,
      builtAt: result.builtAt,
    };
  },

  'integrations.retry_webhooks': async ({ db, reportProgress }) => {
    await reportProgress(25);
    const result = await retryDueWebhookDeliveries(db, 25);
    await reportProgress(95);
    if (result.checked > 0) {
      await insertAppLog(
        db,
        result.dead > 0 ? 'WARN' : 'INFO',
        'Worker:Webhooks',
        `Повторная доставка вебхуков: проверено ${result.checked}, доставлено ${result.delivered}, повторно в ошибке ${result.failed}, dead-letter ${result.dead}`,
      );
    }
    return {
      ...result,
      checkedAt: new Date().toISOString(),
    };
  },

  'catalog.recalculate_popularity': async ({ db, reportProgress }) => {
    await reportProgress(30);
    const result = await recalculateProductPopularity(db, 'Worker:CatalogPopularity');
    await reportProgress(95);
    return {
      scannedOrders: result.scannedOrders,
      updatedProducts: result.updatedProducts,
      recalculatedAt: result.recalculatedAt,
    };
  },

  'ops.log_retention': async ({ db, reportProgress }) => {
    const config = await getWorkerRuntimeConfig(db);
    await reportProgress(25);
    const purgedKeys = await purgeExpiredIdempotencyKeys(db);
    await reportProgress(55);
    const prunedOutbox = await pruneOldOutboxEvents(db, config.outboxRetentionHours);
    const nowSec = Math.floor(Date.now() / 1000);
    const prunedSso = await db.query('DELETE FROM used_sso_jtis WHERE expires_at_sec < $1', [nowSec]);
    await reportProgress(95);
    return {
      purgedIdempotencyKeys: purgedKeys,
      prunedOutboxEvents: prunedOutbox,
      prunedExpiredSsoJtis: prunedSso.rowCount,
    };
  },

  'ops.license_heartbeat': async ({ db, reportProgress }) => {
    await reportProgress(35);
    const result = await runLicenseHeartbeat(db, { actor: 'Worker:HeartbeatAgent' });
    await reportProgress(95);
    return {
      ...result,
      verifiedAt: new Date().toISOString(),
    };
  },

  'ops.backup_verify': async ({ db, reportProgress }) => {
    await reportProgress(30);
    const report = await verifyDatabaseIntegrity(db);
    await reportProgress(90);
    await insertAppLog(
      db,
      report.ok ? 'INFO' : 'WARN',
      'Worker:Integrity',
      `Автопроверка целостности PostgreSQL: ${report.ok ? 'OK' : 'ЕСТЬ ОШИБКИ'} (${report.checks.filter((c) => c.passed).length}/${report.checks.length})`,
    );
    return {
      ok: report.ok,
      passedChecks: report.checks.filter((c) => c.passed).length,
      totalChecks: report.checks.length,
      ordersCount: report.financialTotals.ordersCount,
    };
  },
};

interface PeriodicTaskDef {
  jobType: BuiltinMaintenanceJobType;
  queue: BackgroundJobQueue;
  intervalMin: (cfg: Awaited<ReturnType<typeof getWorkerRuntimeConfig>>) => number;
}

const PERIODIC_TASKS: PeriodicTaskDef[] = [
  { jobType: 'payments.reconcile_pending', queue: 'finance', intervalMin: (c) => c.schedules.paymentsReconcileMin },
  { jobType: 'checkout.expire_holds', queue: 'finance', intervalMin: () => 5 },
  { jobType: 'loyalty.expire_bonuses', queue: 'finance', intervalMin: (c) => c.schedules.loyaltyExpireMin },
  { jobType: 'crm.recalculate_rfm', queue: 'maintenance', intervalMin: (c) => c.schedules.crmRfmRecalcMin },
  { jobType: 'marketing.run_automations', queue: 'notifications', intervalMin: () => 15 },
  { jobType: 'logistics.sla_watchdog', queue: 'maintenance', intervalMin: () => 5 },
  { jobType: 'analytics.build_daily_snapshot', queue: 'maintenance', intervalMin: () => 60 },
  { jobType: 'integrations.retry_webhooks', queue: 'maintenance', intervalMin: () => 2 },
  { jobType: 'catalog.recalculate_popularity', queue: 'maintenance', intervalMin: () => 30 },
  { jobType: 'ops.log_retention', queue: 'maintenance', intervalMin: (c) => c.schedules.logRetentionMin },
  { jobType: 'ops.license_heartbeat', queue: 'maintenance', intervalMin: (c) => c.schedules.licenseHeartbeatMin },
  { jobType: 'ops.backup_verify', queue: 'maintenance', intervalMin: (c) => c.schedules.backupVerifyMin },
];

export async function dispatchPendingOutbox(db: PgDatabase): Promise<number> {
  const pending = await claimUnpublishedOutboxEvents(db, 100);
  for (const ev of pending) {
    sseHub.publishOutboxEvent(ev);
  }
  return pending.length;
}

export class WorkerRunner {
  readonly workerId: string;
  private handlers = new Map<string, JobHandler>(Object.entries(defaultHandlers));
  private running = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private activeJobs = 0;
  private processedTotal = 0;
  private failedTotal = 0;
  private reclaimedTotal = 0;
  private lastTickAt: string | null = null;
  private dbProvider: () => Promise<PgDatabase>;
  private enablePeriodicScheduler: boolean;

  constructor(opts: {
    workerId?: string;
    dbProvider?: () => Promise<PgDatabase>;
    enablePeriodicScheduler?: boolean;
  } = {}) {
    this.workerId = opts.workerId ?? `wrk_${crypto.randomBytes(4).toString('hex')}`;
    this.dbProvider = opts.dbProvider ?? getDb;
    this.enablePeriodicScheduler = opts.enablePeriodicScheduler ?? true;
  }

  registerHandler(jobType: string, handler: JobHandler): void {
    this.handlers.set(jobType, handler);
  }

  getStatus(): WorkerStatusSnapshot {
    return {
      workerId: this.workerId,
      running: this.running,
      activeJobs: this.activeJobs,
      processedTotal: this.processedTotal,
      failedTotal: this.failedTotal,
      reclaimedTotal: this.reclaimedTotal,
      lastTickAt: this.lastTickAt,
    };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.scheduleNextTick(250);
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    // Wait briefly for in-flight jobs to settle
    const deadline = Date.now() + 3000;
    while (this.activeJobs > 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  private scheduleNextTick(delayMs: number): void {
    if (!this.running) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.runCycle();
    }, delayMs);
    this.timer.unref?.();
  }

  private async runCycle(): Promise<void> {
    if (!this.running) return;
    let nextPollMs = 2000;
    try {
      const db = await this.dbProvider();
      const config = await getWorkerRuntimeConfig(db);
      nextPollMs = config.pollIntervalMs;
      await this.tickOnce(db);
    } catch (err) {
      console.error(`[Worker ${this.workerId}] cycle error:`, err);
    } finally {
      if (this.running) {
        this.scheduleNextTick(nextPollMs);
      }
    }
  }

  /**
   * Executes one deterministic worker cycle:
   * 1. Dispatch pending transactional outbox events to SSE.
   * 2. Reclaim any expired leases from crashed workers.
   * 3. Enqueue periodic maintenance jobs when due (deduplicated per time bucket).
   * 4. Claim and execute up to `config.concurrency` due jobs.
   */
  async tickOnce(
    dbArg?: PgDatabase,
    nowMs = Date.now(),
  ): Promise<{ dispatchedOutbox: number; reclaimed: number; executed: number }> {
    const db = dbArg ?? (await this.dbProvider());
    this.lastTickAt = new Date(nowMs).toISOString();

    const dispatchedOutbox = await dispatchPendingOutbox(db);
    const reclaim = await reclaimExpiredLeases(db, nowMs);
    this.reclaimedTotal += reclaim.requeued + reclaim.deadLettered;

    const config = await getWorkerRuntimeConfig(db);

    if (this.enablePeriodicScheduler) {
      for (const task of PERIODIC_TASKS) {
        const intervalMs = Math.max(1, task.intervalMin(config)) * 60_000;
        const bucket = Math.floor(nowMs / intervalMs);
        await enqueueJob(db, {
          jobType: task.jobType,
          queue: task.queue,
          priority: 20,
          idempotencyKey: `periodic:${task.jobType}:${bucket}`,
          maxAttempts: 3,
          backoffSec: 30,
        });
      }
    }

    const slots = Math.max(1, config.concurrency - this.activeJobs);
    const claimed: BackgroundJobRecord[] = [];
    for (let i = 0; i < slots; i += 1) {
      const job = await claimNextJob(db, this.workerId, config.leaseDurationSec, nowMs);
      if (!job) break;
      claimed.push(job);
    }

    await Promise.all(claimed.map((job) => this.executeClaimedJob(db, job, config.leaseDurationSec, nowMs)));

    // Flush any outbox events generated by the jobs we just executed
    const postDispatched = await dispatchPendingOutbox(db);

    return {
      dispatchedOutbox: dispatchedOutbox + postDispatched,
      reclaimed: reclaim.requeued + reclaim.deadLettered,
      executed: claimed.length,
    };
  }

  private async executeClaimedJob(
    db: PgDatabase,
    job: BackgroundJobRecord,
    leaseDurationSec: number,
    nowMs: number,
  ): Promise<void> {
    this.activeJobs += 1;
    try {
      const handler = this.handlers.get(job.jobType);
      if (!handler) {
        await failJob(
          db,
          job.id,
          this.workerId,
          `UNKNOWN_JOB_TYPE: нет обработчика для ${job.jobType}`,
          nowMs,
        );
        this.failedTotal += 1;
        return;
      }
      const result = await handler({
        db,
        workerId: this.workerId,
        job,
        reportProgress: async (percent: number) => {
          await updateJobProgress(db, job.id, this.workerId, percent, leaseDurationSec);
        },
      });
      await completeJob(db, job.id, this.workerId, result);
      this.processedTotal += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await failJob(db, job.id, this.workerId, msg, nowMs);
      this.failedTotal += 1;
    } finally {
      this.activeJobs -= 1;
    }
  }
}

export const defaultWorkerRunner = new WorkerRunner({
  workerId: `srv_${crypto.randomBytes(3).toString('hex')}`,
});
