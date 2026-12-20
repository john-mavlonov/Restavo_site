import crypto from 'node:crypto';
import type {
  BackgroundJobQueue,
  BackgroundJobRecord,
  BackgroundJobStatus,
  WorkerRuntimeConfig,
} from '../../types/domain.ts';
import type { PgDatabase, PgQueryExecutor } from '../pg/client.ts';

export const WORKER_CONFIG_SETTING_KEY = 'worker_runtime_config';

export const DEFAULT_WORKER_RUNTIME_CONFIG: WorkerRuntimeConfig = {
  concurrency: 3,
  pollIntervalMs: 2000,
  leaseDurationSec: 60,
  outboxRetentionHours: 72,
  schedules: {
    paymentsReconcileMin: 5,
    loyaltyExpireMin: 60,
    crmRfmRecalcMin: 360,
    logRetentionMin: 1440,
    licenseHeartbeatMin: 60,
    backupVerifyMin: 720,
  },
};

export interface EnqueueJobInput {
  jobType: string;
  queue?: BackgroundJobQueue;
  priority?: number;
  payload?: Record<string, unknown>;
  runAtMs?: number;
  maxAttempts?: number;
  backoffSec?: number;
  idempotencyKey?: string | null;
  dependsOn?: string | null;
}

function mapJobRow(r: Record<string, unknown>): BackgroundJobRecord {
  let payload: Record<string, unknown> = {};
  if (typeof r.payload_json === 'string') {
    try {
      payload = JSON.parse(r.payload_json) as Record<string, unknown>;
    } catch {
      payload = {};
    }
  }
  let result: Record<string, unknown> | null = null;
  if (typeof r.result_json === 'string' && r.result_json) {
    try {
      result = JSON.parse(r.result_json) as Record<string, unknown>;
    } catch {
      result = null;
    }
  }
  return {
    id: String(r.id),
    jobType: String(r.job_type),
    queue: String(r.queue) as BackgroundJobQueue,
    priority: Number(r.priority ?? 50),
    status: String(r.status) as BackgroundJobStatus,
    payload,
    runAtMs: Number(r.run_at_ms),
    leaseOwner: r.lease_owner != null ? String(r.lease_owner) : null,
    leaseExpiresAtMs: r.lease_expires_at_ms != null ? Number(r.lease_expires_at_ms) : null,
    attempts: Number(r.attempts ?? 0),
    maxAttempts: Number(r.max_attempts ?? 5),
    backoffSec: Number(r.backoff_sec ?? 15),
    idempotencyKey: r.idempotency_key != null ? String(r.idempotency_key) : null,
    dependsOn: r.depends_on != null ? String(r.depends_on) : null,
    progress: Number(r.progress ?? 0),
    lastError: r.last_error != null ? String(r.last_error) : null,
    result,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    createdAtMs: Number(r.created_at_ms),
    updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
    updatedAtMs: Number(r.updated_at_ms),
    completedAtMs: r.completed_at_ms != null ? Number(r.completed_at_ms) : null,
  };
}

export async function getWorkerRuntimeConfig(db: PgQueryExecutor): Promise<WorkerRuntimeConfig> {
  const row = await db.queryOne<{ value_json: string }>(
    'SELECT value_json FROM app_settings WHERE key = $1',
    [WORKER_CONFIG_SETTING_KEY],
  );
  if (!row) return structuredClone(DEFAULT_WORKER_RUNTIME_CONFIG);
  try {
    const parsed = JSON.parse(row.value_json) as Partial<WorkerRuntimeConfig>;
    const s = parsed.schedules ?? ({} as Partial<WorkerRuntimeConfig['schedules']>);
    const clamp = (val: unknown, min: number, max: number, fallback: number) => {
      const n = Number(val);
      return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : fallback;
    };
    return {
      concurrency: clamp(parsed.concurrency, 1, 16, DEFAULT_WORKER_RUNTIME_CONFIG.concurrency),
      pollIntervalMs: clamp(parsed.pollIntervalMs, 500, 30_000, DEFAULT_WORKER_RUNTIME_CONFIG.pollIntervalMs),
      leaseDurationSec: clamp(parsed.leaseDurationSec, 15, 600, DEFAULT_WORKER_RUNTIME_CONFIG.leaseDurationSec),
      outboxRetentionHours: clamp(parsed.outboxRetentionHours, 1, 720, DEFAULT_WORKER_RUNTIME_CONFIG.outboxRetentionHours),
      schedules: {
        paymentsReconcileMin: clamp(s.paymentsReconcileMin, 1, 1440, DEFAULT_WORKER_RUNTIME_CONFIG.schedules.paymentsReconcileMin),
        loyaltyExpireMin: clamp(s.loyaltyExpireMin, 5, 10080, DEFAULT_WORKER_RUNTIME_CONFIG.schedules.loyaltyExpireMin),
        crmRfmRecalcMin: clamp(s.crmRfmRecalcMin, 5, 10080, DEFAULT_WORKER_RUNTIME_CONFIG.schedules.crmRfmRecalcMin),
        logRetentionMin: clamp(s.logRetentionMin, 15, 10080, DEFAULT_WORKER_RUNTIME_CONFIG.schedules.logRetentionMin),
        licenseHeartbeatMin: clamp(s.licenseHeartbeatMin, 5, 1440, DEFAULT_WORKER_RUNTIME_CONFIG.schedules.licenseHeartbeatMin),
        backupVerifyMin: clamp(s.backupVerifyMin, 15, 10080, DEFAULT_WORKER_RUNTIME_CONFIG.schedules.backupVerifyMin),
      },
    };
  } catch {
    return structuredClone(DEFAULT_WORKER_RUNTIME_CONFIG);
  }
}

export async function saveWorkerRuntimeConfig(
  db: PgQueryExecutor,
  config: WorkerRuntimeConfig,
): Promise<WorkerRuntimeConfig> {
  await db.query(
    `INSERT INTO app_settings (key, value_json, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = NOW()`,
    [WORKER_CONFIG_SETTING_KEY, JSON.stringify(config)],
  );
  return getWorkerRuntimeConfig(db);
}

/**
 * Enqueues a durable background job inside PostgreSQL.
 * If `idempotencyKey` already exists in queued/running/completed state, returns the existing job without duplicating.
 */
export async function enqueueJob(
  exec: PgQueryExecutor,
  input: EnqueueJobInput,
): Promise<{ job: BackgroundJobRecord; deduplicated: boolean }> {
  const now = Date.now();
  const id = `job_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

  if (input.idempotencyKey) {
    const existing = await exec.queryOne<Record<string, unknown>>(
      `SELECT * FROM background_jobs
       WHERE idempotency_key = $1 AND status IN ('queued', 'running', 'completed')
       ORDER BY created_at_ms DESC
       LIMIT 1`,
      [input.idempotencyKey],
    );
    if (existing) {
      return { job: mapJobRow(existing), deduplicated: true };
    }
  }

  try {
    const inserted = await exec.queryOne<Record<string, unknown>>(
      `INSERT INTO background_jobs (
        id, job_type, queue, priority, status, payload_json,
        run_at_ms, attempts, max_attempts, backoff_sec,
        idempotency_key, depends_on, progress,
        created_at_ms, updated_at_ms
      ) VALUES ($1,$2,$3,$4,'queued',$5,$6,0,$7,$8,$9,$10,0,$11,$11)
      RETURNING *`,
      [
        id,
        input.jobType,
        input.queue ?? 'default',
        input.priority ?? 50,
        JSON.stringify(input.payload ?? {}),
        input.runAtMs ?? now,
        Math.max(1, input.maxAttempts ?? 5),
        Math.max(1, input.backoffSec ?? 15),
        input.idempotencyKey ?? null,
        input.dependsOn ?? null,
        now,
      ],
    );
    if (!inserted) {
      throw new Error('Failed to enqueue background job');
    }
    return { job: mapJobRow(inserted), deduplicated: false };
  } catch (err) {
    // Handle concurrent unique constraint race on idempotency_key cleanly
    if (input.idempotencyKey) {
      const existing = await exec.queryOne<Record<string, unknown>>(
        `SELECT * FROM background_jobs
         WHERE idempotency_key = $1 AND status IN ('queued', 'running', 'completed')
         LIMIT 1`,
        [input.idempotencyKey],
      );
      if (existing) {
        return { job: mapJobRow(existing), deduplicated: true };
      }
    }
    throw err;
  }
}

/**
 * Atomically claims the highest-priority due job using PostgreSQL `FOR UPDATE SKIP LOCKED`
 * while honoring `depends_on` DAG dependencies.
 */
export async function claimNextJob(
  db: PgDatabase,
  workerId: string,
  leaseDurationSec: number,
  nowMs = Date.now(),
): Promise<BackgroundJobRecord | null> {
  return db.transaction(async (tx) => {
    const candidate = await tx.queryOne<{ id: string }>(
      `SELECT j.id
       FROM background_jobs j
       WHERE j.status = 'queued'
         AND j.run_at_ms <= $1
         AND (
           j.depends_on IS NULL
           OR EXISTS (
             SELECT 1 FROM background_jobs parent
             WHERE parent.id = j.depends_on AND parent.status = 'completed'
           )
         )
       ORDER BY j.priority DESC, j.run_at_ms ASC, j.created_at_ms ASC
       LIMIT 1
       FOR UPDATE SKIP LOCKED`,
      [nowMs],
    );

    if (!candidate) return null;

    const leaseExpiresAtMs = nowMs + Math.max(5, leaseDurationSec) * 1000;
    const updated = await tx.queryOne<Record<string, unknown>>(
      `UPDATE background_jobs
       SET status = 'running',
           lease_owner = $1,
           lease_expires_at_ms = $2,
           attempts = attempts + 1,
           progress = GREATEST(progress, 5),
           updated_at = NOW(),
           updated_at_ms = $3
       WHERE id = $4
       RETURNING *`,
      [workerId, leaseExpiresAtMs, nowMs, candidate.id],
    );
    return updated ? mapJobRow(updated) : null;
  });
}

export async function updateJobProgress(
  db: PgQueryExecutor,
  jobId: string,
  workerId: string,
  progress: number,
  extendLeaseSec?: number,
): Promise<void> {
  const safeProgress = Math.max(0, Math.min(100, Math.round(progress)));
  const now = Date.now();
  if (extendLeaseSec) {
    await db.query(
      `UPDATE background_jobs
       SET progress = $1, lease_expires_at_ms = $2, updated_at = NOW(), updated_at_ms = $3
       WHERE id = $4 AND lease_owner = $5 AND status = 'running'`,
      [safeProgress, now + extendLeaseSec * 1000, now, jobId, workerId],
    );
  } else {
    await db.query(
      `UPDATE background_jobs
       SET progress = $1, updated_at = NOW(), updated_at_ms = $2
       WHERE id = $3 AND lease_owner = $4 AND status = 'running'`,
      [safeProgress, now, jobId, workerId],
    );
  }
}

export async function completeJob(
  db: PgQueryExecutor,
  jobId: string,
  workerId: string,
  result: Record<string, unknown>,
): Promise<BackgroundJobRecord | null> {
  const now = Date.now();
  const row = await db.queryOne<Record<string, unknown>>(
    `UPDATE background_jobs
     SET status = 'completed',
         progress = 100,
         lease_owner = NULL,
         lease_expires_at_ms = NULL,
         last_error = NULL,
         result_json = $1,
         completed_at_ms = $2,
         updated_at = NOW(),
         updated_at_ms = $2
     WHERE id = $3 AND lease_owner = $4 AND status = 'running'
     RETURNING *`,
    [JSON.stringify(result), now, jobId, workerId],
  );
  return row ? mapJobRow(row) : null;
}

export async function failJob(
  db: PgQueryExecutor,
  jobId: string,
  workerId: string,
  errorMessage: string,
  nowMs = Date.now(),
): Promise<BackgroundJobRecord | null> {
  const existing = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM background_jobs WHERE id = $1',
    [jobId],
  );
  if (!existing) return null;

  const attempts = Number(existing.attempts ?? 1);
  const maxAttempts = Number(existing.max_attempts ?? 5);
  const backoffSec = Number(existing.backoff_sec ?? 15);
  const exhausted = attempts >= maxAttempts;

  const nextStatus: BackgroundJobStatus = exhausted ? 'dead_letter' : 'queued';
  // Exponential backoff capped at 1 hour
  const delaySec = Math.min(3600, backoffSec * Math.pow(2, Math.max(0, attempts - 1)));
  const nextRunAtMs = exhausted ? Number(existing.run_at_ms) : nowMs + delaySec * 1000;

  const row = await db.queryOne<Record<string, unknown>>(
    `UPDATE background_jobs
     SET status = $1,
         lease_owner = NULL,
         lease_expires_at_ms = NULL,
         run_at_ms = $2,
         last_error = $3,
         updated_at = NOW(),
         updated_at_ms = $4
     WHERE id = $5 AND lease_owner = $6 AND status = 'running'
     RETURNING *`,
    [nextStatus, nextRunAtMs, errorMessage.slice(0, 800), nowMs, jobId, workerId],
  );
  return row ? mapJobRow(row) : null;
}

/**
 * Recovers jobs whose worker crashed mid-execution (expired lease).
 * Re-queues with remaining attempts or moves to dead_letter if max_attempts exhausted.
 */
export async function reclaimExpiredLeases(
  db: PgDatabase,
  nowMs = Date.now(),
): Promise<{ requeued: number; deadLettered: number }> {
  return db.transaction(async (tx) => {
    const expired = await tx.query<Record<string, unknown>>(
      `SELECT id, attempts, max_attempts, backoff_sec
       FROM background_jobs
       WHERE status = 'running' AND lease_expires_at_ms IS NOT NULL AND lease_expires_at_ms <= $1
       FOR UPDATE SKIP LOCKED`,
      [nowMs],
    );

    let requeued = 0;
    let deadLettered = 0;

    for (const r of expired.rows) {
      const id = String(r.id);
      const attempts = Number(r.attempts ?? 1);
      const maxAttempts = Number(r.max_attempts ?? 5);
      if (attempts >= maxAttempts) {
        await tx.query(
          `UPDATE background_jobs
           SET status = 'dead_letter',
               lease_owner = NULL,
               lease_expires_at_ms = NULL,
               last_error = 'LEASE_EXPIRED_MAX_ATTEMPTS: воркер не завершил задачу за отведённый срок lease',
               updated_at = NOW(),
               updated_at_ms = $1
           WHERE id = $2`,
          [nowMs, id],
        );
        deadLettered += 1;
      } else {
        await tx.query(
          `UPDATE background_jobs
           SET status = 'queued',
               lease_owner = NULL,
               lease_expires_at_ms = NULL,
               run_at_ms = $1,
               last_error = 'LEASE_RECOVERED_AFTER_CRASH: задача возвращена в очередь после истечения lease',
               updated_at = NOW(),
               updated_at_ms = $1
           WHERE id = $2`,
          [nowMs, id],
        );
        requeued += 1;
      }
    }

    return { requeued, deadLettered };
  });
}

export async function getJobById(
  db: PgQueryExecutor,
  id: string,
): Promise<BackgroundJobRecord | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM background_jobs WHERE id = $1',
    [id],
  );
  return row ? mapJobRow(row) : null;
}

export async function retryJob(
  db: PgQueryExecutor,
  id: string,
): Promise<BackgroundJobRecord | null> {
  const now = Date.now();
  const row = await db.queryOne<Record<string, unknown>>(
    `UPDATE background_jobs
     SET status = 'queued',
         attempts = 0,
         progress = 0,
         lease_owner = NULL,
         lease_expires_at_ms = NULL,
         run_at_ms = $1,
         last_error = NULL,
         completed_at_ms = NULL,
         updated_at = NOW(),
         updated_at_ms = $1
     WHERE id = $2 AND status IN ('failed', 'dead_letter', 'cancelled')
     RETURNING *`,
    [now, id],
  );
  return row ? mapJobRow(row) : null;
}

export async function cancelJob(
  db: PgQueryExecutor,
  id: string,
): Promise<BackgroundJobRecord | null> {
  const now = Date.now();
  const row = await db.queryOne<Record<string, unknown>>(
    `UPDATE background_jobs
     SET status = 'cancelled',
         lease_owner = NULL,
         lease_expires_at_ms = NULL,
         updated_at = NOW(),
         updated_at_ms = $1
     WHERE id = $2 AND status IN ('queued', 'failed')
     RETURNING *`,
    [now, id],
  );
  return row ? mapJobRow(row) : null;
}

export async function listJobs(
  db: PgQueryExecutor,
  filters: {
    status?: string;
    queue?: string;
    jobType?: string;
    limit?: number;
  } = {},
): Promise<BackgroundJobRecord[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filters.status && filters.status !== 'all') {
    params.push(filters.status);
    where.push(`status = $${params.length}`);
  }
  if (filters.queue && filters.queue !== 'all') {
    params.push(filters.queue);
    where.push(`queue = $${params.length}`);
  }
  if (filters.jobType && filters.jobType.trim()) {
    params.push(`%${filters.jobType.trim()}%`);
    where.push(`job_type ILIKE $${params.length}`);
  }
  const limit = Math.max(1, Math.min(200, Number(filters.limit ?? 50)));
  params.push(limit);

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const res = await db.query<Record<string, unknown>>(
    `SELECT * FROM background_jobs ${whereSql} ORDER BY created_at_ms DESC LIMIT $${params.length}`,
    params,
  );
  return res.rows.map(mapJobRow);
}

export async function getJobCounts(db: PgQueryExecutor): Promise<{
  countsByStatus: Record<BackgroundJobStatus, number>;
  countsByQueue: Record<string, number>;
}> {
  const countsByStatus: Record<BackgroundJobStatus, number> = {
    queued: 0,
    running: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    dead_letter: 0,
  };
  const statusRows = await db.query<{ status: BackgroundJobStatus; cnt: string | number }>(
    'SELECT status, COUNT(*) AS cnt FROM background_jobs GROUP BY status',
  );
  for (const r of statusRows.rows) {
    if (r.status in countsByStatus) {
      countsByStatus[r.status] = Number(r.cnt ?? 0);
    }
  }

  const countsByQueue: Record<string, number> = {};
  const queueRows = await db.query<{ queue: string; cnt: string | number }>(
    'SELECT queue, COUNT(*) AS cnt FROM background_jobs GROUP BY queue',
  );
  for (const r of queueRows.rows) {
    countsByQueue[r.queue] = Number(r.cnt ?? 0);
  }

  return { countsByStatus, countsByQueue };
}
