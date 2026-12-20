import crypto from 'node:crypto';
import type {
  OutboxEventRecord,
  OutboxVisibility,
  UserRole,
} from '../../types/domain.ts';
import type { PgDatabase, PgQueryExecutor } from '../pg/client.ts';

export interface AppendOutboxEventInput {
  eventType: string;
  eventVersion?: number;
  aggregateType: string;
  aggregateId: string;
  branchId?: string | null;
  visibility: OutboxVisibility;
  payload: Record<string, unknown>;
  traceId?: string | null;
}

export const DEFAULT_MAX_SSE_REPLAY_WINDOW = 200;

function mapOutboxRow(r: Record<string, unknown>): OutboxEventRecord {
  let payload: Record<string, unknown> = {};
  if (typeof r.payload_json === 'string') {
    try {
      payload = JSON.parse(r.payload_json) as Record<string, unknown>;
    } catch {
      payload = {};
    }
  }
  return {
    seq: Number(r.seq),
    id: String(r.id),
    eventType: String(r.event_type),
    eventVersion: Number(r.event_version ?? 1),
    aggregateType: String(r.aggregate_type),
    aggregateId: String(r.aggregate_id),
    branchId: r.branch_id != null ? String(r.branch_id) : null,
    visibility: String(r.visibility) as OutboxVisibility,
    payload,
    traceId: r.trace_id != null ? String(r.trace_id) : null,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    createdAtMs: Number(r.created_at_ms),
    publishedAt:
      r.published_at == null
        ? null
        : r.published_at instanceof Date
          ? r.published_at.toISOString()
          : String(r.published_at),
  };
}

/**
 * Writes an outbox event inside the caller's PostgreSQL transaction (or executor)
 * so domain state mutations and event creation commit atomically together.
 */
export async function appendOutboxEvent(
  exec: PgQueryExecutor,
  input: AppendOutboxEventInput,
): Promise<OutboxEventRecord> {
  const now = Date.now();
  const id = `obx_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const row = await exec.queryOne<Record<string, unknown>>(
    `INSERT INTO outbox_events (
      id, event_type, event_version, aggregate_type, aggregate_id,
      branch_id, visibility, payload_json, trace_id, created_at_ms
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    RETURNING *`,
    [
      id,
      input.eventType,
      input.eventVersion ?? 1,
      input.aggregateType,
      input.aggregateId,
      input.branchId ?? null,
      input.visibility,
      JSON.stringify(input.payload),
      input.traceId ?? null,
      now,
    ],
  );
  if (!row) {
    throw new Error('Failed to insert transactional outbox event');
  }
  return mapOutboxRow(row);
}

/**
 * Claims unpublished outbox events in strictly ascending seq order and marks them published.
 */
export async function claimUnpublishedOutboxEvents(
  db: PgDatabase,
  limit = 100,
): Promise<OutboxEventRecord[]> {
  return db.transaction(async (tx) => {
    const selected = await tx.query<Record<string, unknown>>(
      `SELECT * FROM outbox_events
       WHERE published_at IS NULL
       ORDER BY seq ASC
       LIMIT $1
       FOR UPDATE SKIP LOCKED`,
      [Math.max(1, Math.min(500, limit))],
    );
    if (selected.rows.length === 0) return [];
    const seqs = selected.rows.map((r) => Number(r.seq));
    const placeholders = seqs.map((_, i) => `$${i + 1}`).join(', ');
    await tx.query(
      `UPDATE outbox_events SET published_at = NOW() WHERE seq IN (${placeholders})`,
      seqs,
    );
    const nowIso = new Date().toISOString();
    return selected.rows.map((r) => ({
      ...mapOutboxRow(r),
      publishedAt: nowIso,
    }));
  });
}

export function canPrincipalReceiveOutboxEvent(
  event: OutboxEventRecord,
  role: UserRole,
  branchIds: string[],
): boolean {
  if (event.visibility !== 'admin') return false;
  if (role === 'SUPER_ADMIN' || role === 'OWNER') return true;
  // BRANCH_MANAGER receives branch-scoped events ONLY for their assigned branches
  if (event.branchId) {
    return branchIds.includes(event.branchId);
  }
  // Global non-branch-scoped events (e.g., catalog:updated, settings:updated) are visible
  return true;
}

export type OutboxReplayResult =
  | {
      resyncRequired: true;
      latestSeq: number;
      reason: 'cursor_too_old' | 'window_exceeded';
      events: [];
    }
  | {
      resyncRequired: false;
      latestSeq: number;
      events: OutboxEventRecord[];
    };

/**
 * Computes SSE replay events after `afterSeq` with strict visibility & RBAC branch filtering.
 * Emits `resyncRequired: true` if cursor predates the retained outbox window or gap exceeds limit.
 */
export async function getOutboxReplayEvents(
  db: PgQueryExecutor,
  opts: {
    visibility: 'public' | 'admin';
    afterSeq: number;
    role?: UserRole;
    branchIds?: string[];
    maxReplayWindow?: number;
  },
): Promise<OutboxReplayResult> {
  const maxWindow = opts.maxReplayWindow ?? DEFAULT_MAX_SSE_REPLAY_WINDOW;
  const bounds = await db.queryOne<{
    min_seq: string | number | null;
    max_seq: string | number | null;
  }>(
    'SELECT MIN(seq) AS min_seq, MAX(seq) AS max_seq FROM outbox_events WHERE visibility = $1',
    [opts.visibility],
  );

  const latestSeq = Number(bounds?.max_seq ?? 0);
  const oldestSeq = Number(bounds?.min_seq ?? 0);

  if (latestSeq === 0 || opts.afterSeq >= latestSeq) {
    return { resyncRequired: false, latestSeq, events: [] };
  }

  // If retention already pruned events beyond the client's cursor, request a full resync
  if (oldestSeq > 1 && opts.afterSeq > 0 && opts.afterSeq < oldestSeq - 1) {
    return {
      resyncRequired: true,
      latestSeq,
      reason: 'cursor_too_old',
      events: [],
    };
  }

  const rowsRes = await db.query<Record<string, unknown>>(
    `SELECT * FROM outbox_events
     WHERE visibility = $1 AND seq > $2
     ORDER BY seq ASC
     LIMIT $3`,
    [opts.visibility, opts.afterSeq, maxWindow + 1],
  );

  if (rowsRes.rows.length > maxWindow) {
    return {
      resyncRequired: true,
      latestSeq,
      reason: 'window_exceeded',
      events: [],
    };
  }

  let events = rowsRes.rows.map(mapOutboxRow);
  if (opts.visibility === 'admin' && opts.role) {
    const allowedBranches = opts.branchIds ?? [];
    events = events.filter((ev) => canPrincipalReceiveOutboxEvent(ev, opts.role!, allowedBranches));
  }

  return {
    resyncRequired: false,
    latestSeq,
    events,
  };
}

export async function getOutboxStats(db: PgQueryExecutor): Promise<{
  totalEvents: number;
  unpublishedCount: number;
  latestSeq: number;
}> {
  const row = await db.queryOne<{
    total: string | number;
    unpublished: string | number;
    latest_seq: string | number | null;
  }>(
    `SELECT
       COUNT(*) AS total,
       COALESCE(SUM(CASE WHEN published_at IS NULL THEN 1 ELSE 0 END), 0) AS unpublished,
       COALESCE(MAX(seq), 0) AS latest_seq
     FROM outbox_events`,
  );
  return {
    totalEvents: Number(row?.total ?? 0),
    unpublishedCount: Number(row?.unpublished ?? 0),
    latestSeq: Number(row?.latest_seq ?? 0),
  };
}

export async function listRecentOutboxEvents(
  db: PgQueryExecutor,
  limit = 40,
): Promise<OutboxEventRecord[]> {
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM outbox_events ORDER BY seq DESC LIMIT $1',
    [Math.max(1, Math.min(200, limit))],
  );
  return res.rows.map(mapOutboxRow);
}

export async function pruneOldOutboxEvents(
  db: PgQueryExecutor,
  retentionHours: number,
): Promise<number> {
  const cutoffMs = Date.now() - Math.max(1, retentionHours) * 3600 * 1000;
  const res = await db.query(
    'DELETE FROM outbox_events WHERE published_at IS NOT NULL AND created_at_ms < $1',
    [cutoffMs],
  );
  return res.rowCount;
}
