import crypto from 'node:crypto';
import type { Request } from 'express';
import type {
  ApiErrorCategory,
  ApiErrorEventRecord,
  ApiFieldError,
  ApiPlatformConfig,
  IdempotencyStats,
} from '../../types/domain.ts';
import type { PgDatabase } from '../pg/client.ts';

export const DEFAULT_API_PLATFORM_CONFIG: ApiPlatformConfig = {
  idempotencyTtlHours: 24,
};

const API_PLATFORM_SETTING_KEY = 'api_platform_config';

function canonicalizeValue(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj).sort();
  const out: Record<string, unknown> = {};
  for (const key of sortedKeys) {
    if (obj[key] !== undefined) {
      out[key] = canonicalizeValue(obj[key]);
    }
  }
  return out;
}

export function hashIdempotencyPayload(payload: unknown): string {
  const canonical = JSON.stringify(canonicalizeValue(payload));
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function extractIdempotencyKey(req: Request): string | null {
  const raw = req.headers['idempotency-key'];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 128 || !/^[a-zA-Z0-9._:/-]+$/.test(trimmed)) {
    return '__INVALID__';
  }
  return trimmed;
}

export async function getApiPlatformConfig(db: PgDatabase): Promise<ApiPlatformConfig> {
  const row = await db.queryOne<{ value_json: string }>(
    'SELECT value_json FROM app_settings WHERE key = $1',
    [API_PLATFORM_SETTING_KEY],
  );
  if (!row) return { ...DEFAULT_API_PLATFORM_CONFIG };
  try {
    const parsed = JSON.parse(row.value_json) as Partial<ApiPlatformConfig>;
    const ttl = Number(parsed.idempotencyTtlHours);
    return {
      idempotencyTtlHours: Number.isInteger(ttl) && ttl >= 1 && ttl <= 168 ? ttl : DEFAULT_API_PLATFORM_CONFIG.idempotencyTtlHours,
    };
  } catch {
    return { ...DEFAULT_API_PLATFORM_CONFIG };
  }
}

export async function saveApiPlatformConfig(
  db: PgDatabase,
  config: ApiPlatformConfig,
): Promise<ApiPlatformConfig> {
  const normalized: ApiPlatformConfig = {
    idempotencyTtlHours: Math.max(1, Math.min(168, Math.round(config.idempotencyTtlHours))),
  };
  await db.query(
    `INSERT INTO app_settings (key, value_json, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = NOW()`,
    [API_PLATFORM_SETTING_KEY, JSON.stringify(normalized)],
  );
  return normalized;
}

export type IdempotencyExecutionResult<T> =
  | { kind: 'executed'; status: number; body: T; replayed: false }
  | { kind: 'replayed'; status: number; body: T; replayed: true }
  | { kind: 'conflict_payload' }
  | { kind: 'in_progress' };

export async function executeIdempotent<T>(
  db: PgDatabase,
  opts: {
    scope: string;
    key: string;
    payload: unknown;
    requestId: string;
    run: () => Promise<{ status: number; body: T; persistable?: boolean }>;
  },
): Promise<IdempotencyExecutionResult<T>> {
  const config = await getApiPlatformConfig(db);
  const now = Date.now();
  const ttlMs = config.idempotencyTtlHours * 3600 * 1000;
  const expiresAtMs = now + ttlMs;
  const requestHash = hashIdempotencyPayload(opts.payload);

  // Clean up an expired key for the exact (scope, key) before attempting reservation
  await db.query(
    'DELETE FROM idempotency_keys WHERE scope = $1 AND idempotency_key = $2 AND expires_at_ms <= $3',
    [opts.scope, opts.key, now],
  );

  // Atomic insert reservation
  const inserted = await db.queryOne<{ scope: string }>(
    `INSERT INTO idempotency_keys (
      scope, idempotency_key, request_hash, status, request_id, created_at_ms, expires_at_ms
    ) VALUES ($1, $2, $3, 'in_progress', $4, $5, $6)
    ON CONFLICT (scope, idempotency_key) DO NOTHING
    RETURNING scope`,
    [opts.scope, opts.key, requestHash, opts.requestId, now, expiresAtMs],
  );

  if (!inserted) {
    const existing = await db.queryOne<{
      request_hash: string;
      status: 'in_progress' | 'completed';
      response_status: number | null;
      response_body_json: string | null;
    }>(
      `SELECT request_hash, status, response_status, response_body_json
       FROM idempotency_keys
       WHERE scope = $1 AND idempotency_key = $2`,
      [opts.scope, opts.key],
    );

    if (!existing) {
      return { kind: 'in_progress' };
    }
    if (existing.request_hash !== requestHash) {
      return { kind: 'conflict_payload' };
    }
    if (existing.status === 'in_progress' || existing.response_status === null) {
      return { kind: 'in_progress' };
    }
    const parsedBody = existing.response_body_json ? (JSON.parse(existing.response_body_json) as T) : ({} as T);
    return {
      kind: 'replayed',
      status: Number(existing.response_status),
      body: parsedBody,
      replayed: true,
    };
  }

  try {
    const outcome = await opts.run();
    const shouldPersist = outcome.persistable ?? (outcome.status >= 200 && outcome.status < 300);
    if (shouldPersist) {
      await db.query(
        `UPDATE idempotency_keys
         SET status = 'completed', response_status = $1, response_body_json = $2, expires_at_ms = $3
         WHERE scope = $4 AND idempotency_key = $5`,
        [outcome.status, JSON.stringify(outcome.body), Date.now() + ttlMs, opts.scope, opts.key],
      );
    } else {
      // Do not lock the idempotency key on transient/validation failure so the client can fix and retry
      await db.query('DELETE FROM idempotency_keys WHERE scope = $1 AND idempotency_key = $2', [
        opts.scope,
        opts.key,
      ]);
    }
    return {
      kind: 'executed',
      status: outcome.status,
      body: outcome.body,
      replayed: false,
    };
  } catch (err) {
    await db
      .query('DELETE FROM idempotency_keys WHERE scope = $1 AND idempotency_key = $2', [
        opts.scope,
        opts.key,
      ])
      .catch(() => null);
    throw err;
  }
}

export async function getIdempotencyStats(db: PgDatabase): Promise<IdempotencyStats> {
  const now = Date.now();
  const row = await db.queryOne<{
    total: string | number;
    active: string | number;
    completed: string | number;
    in_progress: string | number;
    expired: string | number;
  }>(
    `SELECT
       COUNT(*) AS total,
       COALESCE(SUM(CASE WHEN expires_at_ms > $1 THEN 1 ELSE 0 END), 0) AS active,
       COALESCE(SUM(CASE WHEN status = 'completed' AND expires_at_ms > $1 THEN 1 ELSE 0 END), 0) AS completed,
       COALESCE(SUM(CASE WHEN status = 'in_progress' AND expires_at_ms > $1 THEN 1 ELSE 0 END), 0) AS in_progress,
       COALESCE(SUM(CASE WHEN expires_at_ms <= $1 THEN 1 ELSE 0 END), 0) AS expired
     FROM idempotency_keys`,
    [now],
  );
  return {
    totalKeys: Number(row?.total ?? 0),
    activeKeys: Number(row?.active ?? 0),
    completedKeys: Number(row?.completed ?? 0),
    inProgressKeys: Number(row?.in_progress ?? 0),
    expiredKeys: Number(row?.expired ?? 0),
  };
}

export async function purgeExpiredIdempotencyKeys(db: PgDatabase): Promise<number> {
  const res = await db.query('DELETE FROM idempotency_keys WHERE expires_at_ms <= $1', [Date.now()]);
  return res.rowCount;
}

export async function listApiErrorEvents(
  db: PgDatabase,
  filters: {
    requestId?: string;
    code?: string;
    category?: string;
    limit?: number;
  } = {},
): Promise<{ events: ApiErrorEventRecord[]; countsByCategory: Record<string, number> }> {
  const whereClauses: string[] = [];
  const params: unknown[] = [];

  if (filters.requestId && filters.requestId.trim()) {
    params.push(`%${filters.requestId.trim()}%`);
    whereClauses.push(`request_id ILIKE $${params.length}`);
  }
  if (filters.code && filters.code.trim()) {
    params.push(`%${filters.code.trim()}%`);
    whereClauses.push(`error_code ILIKE $${params.length}`);
  }
  if (filters.category && filters.category.trim()) {
    params.push(filters.category.trim());
    whereClauses.push(`category = $${params.length}`);
  }

  const limit = Math.max(1, Math.min(200, Number(filters.limit ?? 50)));
  params.push(limit);

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
  const rows = await db.query<{
    id: string;
    request_id: string;
    method: string;
    path: string;
    status_code: number;
    error_code: string;
    category: ApiErrorCategory;
    message: string;
    actor_role: string | null;
    field_errors_json: string | null;
    created_at: string;
    created_at_ms: string | number;
  }>(
    `SELECT id, request_id, method, path, status_code, error_code, category,
            message, actor_role, field_errors_json, created_at, created_at_ms
     FROM api_error_events
     ${whereSql}
     ORDER BY created_at_ms DESC
     LIMIT $${params.length}`,
    params,
  );

  const aggRows = await db.query<{ category: string; cnt: string | number }>(
    'SELECT category, COUNT(*) AS cnt FROM api_error_events GROUP BY category',
  );
  const countsByCategory: Record<string, number> = {};
  for (const r of aggRows.rows) {
    countsByCategory[r.category] = Number(r.cnt ?? 0);
  }

  const events: ApiErrorEventRecord[] = rows.rows.map((r) => {
    let fieldErrors: ApiFieldError[] | undefined;
    if (r.field_errors_json) {
      try {
        fieldErrors = JSON.parse(r.field_errors_json) as ApiFieldError[];
      } catch {
        fieldErrors = undefined;
      }
    }
    return {
      id: r.id,
      requestId: r.request_id,
      method: r.method,
      path: r.path,
      statusCode: Number(r.status_code),
      errorCode: r.error_code,
      category: r.category,
      message: r.message,
      actorRole: r.actor_role,
      fieldErrors,
      createdAt: r.created_at,
      createdAtMs: Number(r.created_at_ms),
    };
  });

  return { events, countsByCategory };
}
