import crypto from 'node:crypto';
import type {
  Order,
  OutgoingWebhookEventType,
  OutgoingWebhookRecord,
  PosOrderSyncRecord,
  PosOrderSyncStatus,
  PosSkuMappingRecord,
  PosSyncConfigView,
  PosSyncOverviewResponse,
  PosSyncProvider,
  WebhookDeliveryRecord,
  WebhookDeliveryStatus,
} from '../../types/domain.ts';
import type { PgDatabase, PgQueryExecutor } from '../pg/client.ts';
import {
  getAppSetting,
  getOrderById,
  insertAppLog,
  listProducts,
  setAppSetting,
} from '../db.ts';
import { assertSafeOutboundUrl } from './defenseInDepth.ts';
import { sanitizeString } from './sanitize.ts';
import {
  buildVaultAad,
  decryptWithVaultKey,
  encryptWithVaultKey,
  getVaultMeta,
  maskSecretPreview,
} from './secretVault.ts';

const POS_SYNC_SETTING_KEY = 'pos_sync_config';

interface StoredPosSyncConfig {
  provider: PosSyncProvider;
  enabled: boolean;
  autoPushOnNewOrder: boolean;
  autoPushOnPaid: boolean;
  apiBaseUrl: string;
  organizationId: string;
  terminalGroupId: string;
  defaultPaymentCode: string;
  secretEnc: string;
  updatedAt: string | null;
}

const DEFAULT_POS_SYNC_CONFIG: StoredPosSyncConfig = {
  provider: 'none',
  enabled: false,
  autoPushOnNewOrder: true,
  autoPushOnPaid: false,
  apiBaseUrl: '',
  organizationId: '',
  terminalGroupId: '',
  defaultPaymentCode: '1',
  secretEnc: '',
  updatedAt: null,
};

function formatRuDateTime(date = new Date()): string {
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${d}.${m}.${date.getFullYear()} ${hh}:${mm}`;
}

export function generateWebhookSecret(): string {
  return `whsec_${crypto.randomBytes(24).toString('hex')}`;
}

export function signWebhookPayload(
  secret: string,
  timestampSec: number,
  bodyStr: string,
): string {
  const digest = crypto
    .createHmac('sha256', secret)
    .update(`${timestampSec}.${bodyStr}`, 'utf8')
    .digest('hex');
  return `sha256=${digest}`;
}

export function verifyWebhookSignature(
  secret: string,
  timestampSec: number,
  bodyStr: string,
  signatureHeader: string,
): boolean {
  const expected = signWebhookPayload(secret, timestampSec, bodyStr);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(signatureHeader ?? ''), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface OutboundAuditMeta {
  userId?: string | null;
  ipAddress?: string;
  path?: string;
}

export async function validateOutboundTargetUrl(
  db: PgDatabase,
  urlRaw: string,
  auditMeta: OutboundAuditMeta = {},
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const url = String(urlRaw ?? '').trim();
  if (!url) {
    return { ok: false, error: 'URL не может быть пустым.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, error: 'Некорректный формат URL.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Поддерживаются только протоколы HTTP и HTTPS.' };
  }

  // Strictly opt-in local loopback override ONLY for automated integration tests
  if (
    process.env.RESTAVO_ALLOW_LOCAL_WEBHOOKS === '1' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
  ) {
    return { ok: true, url };
  }

  const ssrf = await assertSafeOutboundUrl(url, {
    db,
    userId: auditMeta.userId ?? null,
    ipAddress: auditMeta.ipAddress ?? '',
    path: auditMeta.path ?? '/api/admin/integrations',
  });
  if (!ssrf.allowed) {
    return { ok: false, error: ssrf.reason };
  }
  return { ok: true, url };
}

function decryptWebhookSecret(webhookId: string, secretEnc: string): string {
  const aad = buildVaultAad('integrations', 'webhook', webhookId);
  return decryptWithVaultKey(secretEnc, aad) ?? '';
}

function mapWebhookRow(row: Record<string, unknown>): OutgoingWebhookRecord {
  const id = String(row.id);
  const secretPlain = decryptWebhookSecret(id, String(row.signing_secret_enc ?? ''));
  let events: OutgoingWebhookEventType[] = [];
  let branchIds: string[] = [];
  try {
    events = JSON.parse(String(row.events_json ?? '[]')) as OutgoingWebhookEventType[];
  } catch {
    events = [];
  }
  try {
    branchIds = JSON.parse(String(row.branch_ids_json ?? '[]')) as string[];
  } catch {
    branchIds = [];
  }
  return {
    id,
    name: String(row.name),
    url: String(row.url),
    events,
    branchIds,
    enabled: Boolean(row.enabled),
    timeoutMs: Number(row.timeout_ms ?? 5000),
    maxRetries: Number(row.max_retries ?? 3),
    secretPreview: secretPlain ? maskSecretPreview(secretPlain) : '****',
    lastStatusCode: row.last_status_code != null ? Number(row.last_status_code) : null,
    lastDeliveredAt: row.last_delivered_at ? String(row.last_delivered_at) : null,
    consecutiveFailures: Number(row.consecutive_failures ?? 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export async function listOutgoingWebhooks(
  db: PgQueryExecutor,
): Promise<OutgoingWebhookRecord[]> {
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM outgoing_webhooks ORDER BY created_at DESC, name ASC',
  );
  return res.rows.map(mapWebhookRow);
}

export async function createOutgoingWebhook(
  db: PgDatabase,
  input: {
    name: string;
    url: string;
    events: OutgoingWebhookEventType[];
    branchIds?: string[];
    enabled?: boolean;
    timeoutMs?: number;
    maxRetries?: number;
    signingSecret?: string;
  },
  actorName: string,
  auditMeta: OutboundAuditMeta = {},
): Promise<
  | { ok: true; webhook: OutgoingWebhookRecord; signingSecret: string }
  | { ok: false; status: number; code: string; error: string }
> {
  const urlCheck = await validateOutboundTargetUrl(db, input.url, auditMeta);
  if (!urlCheck.ok) {
    return { ok: false, status: 400, code: 'SSRF_BLOCKED', error: urlCheck.error };
  }

  const id = `whk-${crypto.randomUUID().slice(0, 10)}`;
  const rawSecret = input.signingSecret?.trim() || generateWebhookSecret();
  const vaultMeta = await getVaultMeta(db);
  const aad = buildVaultAad('integrations', 'webhook', id);
  const secretEnc = encryptWithVaultKey(rawSecret, aad, vaultMeta.activeKeyVersion);
  const nowStr = formatRuDateTime();

  const row = await db.transaction(async (tx) => {
    const inserted = await tx.queryOne<Record<string, unknown>>(
      `INSERT INTO outgoing_webhooks
        (id, name, url, events_json, branch_ids_json, signing_secret_enc, enabled, timeout_ms, max_retries, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING *`,
      [
        id,
        sanitizeString(input.name, 120),
        urlCheck.url,
        JSON.stringify(Array.from(new Set(input.events))),
        JSON.stringify(Array.from(new Set(input.branchIds ?? []))),
        secretEnc,
        input.enabled !== false,
        Math.max(500, Math.min(30_000, Math.round(input.timeoutMs ?? 5000))),
        Math.max(1, Math.min(10, Math.round(input.maxRetries ?? 3))),
        nowStr,
        nowStr,
      ],
    );
    await insertAppLog(
      tx,
      'AUDIT',
      'Webhooks',
      `${actorName} создал исходящий webhook «${sanitizeString(input.name, 80)}» (${urlCheck.url})`,
    );
    return inserted!;
  });

  return { ok: true, webhook: mapWebhookRow(row), signingSecret: rawSecret };
}

export async function updateOutgoingWebhook(
  db: PgDatabase,
  webhookId: string,
  patch: {
    name?: string;
    url?: string;
    events?: OutgoingWebhookEventType[];
    branchIds?: string[];
    enabled?: boolean;
    timeoutMs?: number;
    maxRetries?: number;
    rotateSecret?: boolean;
    signingSecret?: string;
  },
  actorName: string,
  auditMeta: OutboundAuditMeta = {},
): Promise<
  | { ok: true; webhook: OutgoingWebhookRecord; rotatedSecret?: string }
  | { ok: false; status: number; code: string; error: string }
> {
  const existing = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM outgoing_webhooks WHERE id = $1',
    [webhookId],
  );
  if (!existing) {
    return { ok: false, status: 404, code: 'WEBHOOK_NOT_FOUND', error: 'Webhook не найден.' };
  }

  let nextUrl = String(existing.url);
  if (patch.url !== undefined) {
    const urlCheck = await validateOutboundTargetUrl(db, patch.url, auditMeta);
    if (!urlCheck.ok) {
      return { ok: false, status: 400, code: 'SSRF_BLOCKED', error: urlCheck.error };
    }
    nextUrl = urlCheck.url;
  }

  let nextSecretEnc = String(existing.signing_secret_enc);
  let rotatedSecret: string | undefined;
  if (patch.rotateSecret || patch.signingSecret) {
    rotatedSecret = patch.signingSecret?.trim() || generateWebhookSecret();
    const vaultMeta = await getVaultMeta(db);
    const aad = buildVaultAad('integrations', 'webhook', webhookId);
    nextSecretEnc = encryptWithVaultKey(rotatedSecret, aad, vaultMeta.activeKeyVersion);
  }

  const nextName =
    patch.name !== undefined ? sanitizeString(patch.name, 120) : String(existing.name);
  const nextEventsJson =
    patch.events !== undefined
      ? JSON.stringify(Array.from(new Set(patch.events)))
      : String(existing.events_json);
  const nextBranchIdsJson =
    patch.branchIds !== undefined
      ? JSON.stringify(Array.from(new Set(patch.branchIds)))
      : String(existing.branch_ids_json);
  const nextEnabled =
    patch.enabled !== undefined ? Boolean(patch.enabled) : Boolean(existing.enabled);
  const nextTimeoutMs =
    patch.timeoutMs !== undefined
      ? Math.max(500, Math.min(30_000, Math.round(patch.timeoutMs)))
      : Number(existing.timeout_ms ?? 5000);
  const nextMaxRetries =
    patch.maxRetries !== undefined
      ? Math.max(1, Math.min(10, Math.round(patch.maxRetries)))
      : Number(existing.max_retries ?? 3);
  const nowStr = formatRuDateTime();

  const updated = await db.transaction(async (tx) => {
    const row = await tx.queryOne<Record<string, unknown>>(
      `UPDATE outgoing_webhooks
       SET name = $1, url = $2, events_json = $3, branch_ids_json = $4,
           signing_secret_enc = $5, enabled = $6, timeout_ms = $7, max_retries = $8, updated_at = $9
       WHERE id = $10
       RETURNING *`,
      [
        nextName,
        nextUrl,
        nextEventsJson,
        nextBranchIdsJson,
        nextSecretEnc,
        nextEnabled,
        nextTimeoutMs,
        nextMaxRetries,
        nowStr,
        webhookId,
      ],
    );
    await insertAppLog(
      tx,
      'AUDIT',
      'Webhooks',
      `${actorName} обновил webhook «${nextName}»${rotatedSecret ? ' (ротация секрета)' : ''}`,
    );
    return row!;
  });

  return { ok: true, webhook: mapWebhookRow(updated), rotatedSecret };
}

export async function deleteOutgoingWebhook(
  db: PgDatabase,
  webhookId: string,
  actorName: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const res = await tx.query('DELETE FROM outgoing_webhooks WHERE id = $1', [webhookId]);
    if (res.rowCount === 0) return false;
    await insertAppLog(tx, 'AUDIT', 'Webhooks', `${actorName} удалил webhook ${webhookId}`);
    return true;
  });
}

function mapDeliveryRow(row: Record<string, unknown>): WebhookDeliveryRecord {
  const nextRetryMs = row.next_retry_at_ms != null ? Number(row.next_retry_at_ms) : null;
  return {
    id: String(row.id),
    webhookId: String(row.webhook_id),
    webhookName: String(row.webhook_name ?? 'Webhook'),
    webhookUrl: String(row.webhook_url ?? ''),
    eventType: String(row.event_type) as OutgoingWebhookEventType,
    eventId: String(row.event_id),
    status: String(row.status) as WebhookDeliveryStatus,
    httpStatus: row.http_status != null ? Number(row.http_status) : null,
    responseBody: String(row.response_body ?? ''),
    errorMessage: String(row.error_message ?? ''),
    attemptCount: Number(row.attempt_count ?? 0),
    durationMs: Number(row.duration_ms ?? 0),
    nextRetryAt: nextRetryMs ? formatRuDateTime(new Date(nextRetryMs)) : null,
    createdAt: String(row.created_at),
    deliveredAt: row.delivered_at ? String(row.delivered_at) : null,
  };
}

export async function listWebhookDeliveries(
  db: PgQueryExecutor,
  options: { webhookId?: string; status?: WebhookDeliveryStatus | ''; limit?: number } = {},
): Promise<WebhookDeliveryRecord[]> {
  const limit = Math.max(1, Math.min(200, options.limit ?? 60));
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (options.webhookId) {
    params.push(options.webhookId);
    conditions.push(`d.webhook_id = $${params.length}`);
  }
  if (options.status) {
    params.push(options.status);
    conditions.push(`d.status = $${params.length}`);
  }
  params.push(limit);

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const res = await db.query<Record<string, unknown>>(
    `SELECT d.*, w.name AS webhook_name, w.url AS webhook_url
     FROM webhook_deliveries d
     JOIN outgoing_webhooks w ON w.id = d.webhook_id
     ${whereClause}
     ORDER BY d.created_at_ms DESC
     LIMIT $${params.length}`,
    params,
  );
  return res.rows.map(mapDeliveryRow);
}

async function executeDeliveryAttempt(
  db: PgDatabase,
  deliveryRow: Record<string, unknown>,
  webhookRow: Record<string, unknown>,
): Promise<WebhookDeliveryRecord> {
  const deliveryId = String(deliveryRow.id);
  const webhookId = String(webhookRow.id);
  const targetUrl = String(webhookRow.url);
  const timeoutMs = Math.max(500, Math.min(30_000, Number(webhookRow.timeout_ms ?? 5000)));
  const maxRetries = Math.max(1, Math.min(10, Number(webhookRow.max_retries ?? 3)));
  const attemptCount = Number(deliveryRow.attempt_count ?? 0) + 1;
  const bodyStr = String(deliveryRow.payload_json ?? '{}');
  const eventType = String(deliveryRow.event_type) as OutgoingWebhookEventType;
  const eventId = String(deliveryRow.event_id);

  const startedAt = Date.now();
  let httpStatus: number | null = null;
  let responseBody = '';
  let errorMessage = '';
  let ok = false;

  const urlCheck = await validateOutboundTargetUrl(db, targetUrl, {
    path: 'webhook:dispatch',
  });

  if (!urlCheck.ok) {
    errorMessage = `SSRF_BLOCKED: ${urlCheck.error}`;
  } else {
    const secretPlain = decryptWebhookSecret(webhookId, String(webhookRow.signing_secret_enc ?? ''));
    const timestampSec = Math.floor(Date.now() / 1000);
    const signature = signWebhookPayload(secretPlain, timestampSec, bodyStr);

    try {
      const resp = await fetch(urlCheck.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'RESTAVO-Webhooks/1.0',
          'X-Restavo-Event': eventType,
          'X-Restavo-Delivery-Id': deliveryId,
          'X-Restavo-Event-Id': eventId,
          'X-Restavo-Timestamp': String(timestampSec),
          'X-Restavo-Signature': signature,
        },
        body: bodyStr,
        signal: AbortSignal.timeout(timeoutMs),
      });
      httpStatus = resp.status;
      responseBody = (await resp.text().catch(() => '')).slice(0, 600);
      ok = resp.status >= 200 && resp.status < 300;
      if (!ok) {
        errorMessage = `HTTP ${resp.status}${responseBody ? `: ${responseBody.slice(0, 140)}` : ''}`;
      }
    } catch (err) {
      errorMessage = err instanceof Error ? err.message.slice(0, 240) : 'Ошибка сети при доставке webhook';
    }
  }

  const durationMs = Math.max(0, Date.now() - startedAt);
  const nowStr = formatRuDateTime();
  let nextStatus: WebhookDeliveryStatus;
  let nextRetryAtMs: number | null = null;
  let deliveredAt: string | null = null;

  if (ok) {
    nextStatus = 'delivered';
    deliveredAt = nowStr;
  } else if (attemptCount >= maxRetries) {
    nextStatus = 'dead';
  } else {
    nextStatus = 'failed';
    const backoffMs = Math.min(30 * 60_000, 30_000 * Math.pow(2, attemptCount - 1));
    nextRetryAtMs = Date.now() + backoffMs;
  }

  await db.transaction(async (tx) => {
    await tx.query(
      `UPDATE webhook_deliveries
       SET status = $1, http_status = $2, response_body = $3, error_message = $4,
           attempt_count = $5, duration_ms = $6, next_retry_at_ms = $7, delivered_at = $8
       WHERE id = $9`,
      [
        nextStatus,
        httpStatus,
        responseBody,
        errorMessage,
        attemptCount,
        durationMs,
        nextRetryAtMs,
        deliveredAt,
        deliveryId,
      ],
    );

    if (ok) {
      await tx.query(
        `UPDATE outgoing_webhooks
         SET last_status_code = $1, last_delivered_at = $2, consecutive_failures = 0
         WHERE id = $3`,
        [httpStatus, nowStr, webhookId],
      );
    } else {
      await tx.query(
        `UPDATE outgoing_webhooks
         SET last_status_code = $1, consecutive_failures = consecutive_failures + 1
         WHERE id = $2`,
        [httpStatus, webhookId],
      );
    }
  });

  return {
    id: deliveryId,
    webhookId,
    webhookName: String(webhookRow.name),
    webhookUrl: targetUrl,
    eventType,
    eventId,
    status: nextStatus,
    httpStatus,
    responseBody,
    errorMessage,
    attemptCount,
    durationMs,
    nextRetryAt: nextRetryAtMs ? formatRuDateTime(new Date(nextRetryAtMs)) : null,
    createdAt: String(deliveryRow.created_at),
    deliveredAt,
  };
}

export async function dispatchOutgoingWebhookEvent(
  db: PgDatabase,
  input: {
    eventType: OutgoingWebhookEventType;
    branchId?: string | null;
    payload: Record<string, unknown>;
  },
): Promise<WebhookDeliveryRecord[]> {
  const webhooksRes = await db.query<Record<string, unknown>>(
    'SELECT * FROM outgoing_webhooks WHERE enabled = TRUE',
  );
  if (webhooksRes.rows.length === 0) return [];

  const eventId = `evt_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const envelope = {
    id: eventId,
    event: input.eventType,
    timestamp: new Date().toISOString(),
    branchId: input.branchId ?? null,
    data: input.payload,
  };
  const payloadJson = JSON.stringify(envelope);
  const nowStr = formatRuDateTime();
  const nowMs = Date.now();
  const results: WebhookDeliveryRecord[] = [];

  for (const whRow of webhooksRes.rows) {
    let events: string[] = [];
    let branchIds: string[] = [];
    try {
      events = JSON.parse(String(whRow.events_json ?? '[]')) as string[];
    } catch {
      events = [];
    }
    try {
      branchIds = JSON.parse(String(whRow.branch_ids_json ?? '[]')) as string[];
    } catch {
      branchIds = [];
    }

    if (!events.includes(input.eventType)) continue;
    if (input.branchId && branchIds.length > 0 && !branchIds.includes(input.branchId)) {
      continue;
    }

    const deliveryId = `whd-${crypto.randomUUID().slice(0, 10)}`;
    const inserted = await db.queryOne<Record<string, unknown>>(
      `INSERT INTO webhook_deliveries
        (id, webhook_id, event_type, event_id, payload_json, status, attempt_count, created_at, created_at_ms)
       VALUES ($1,$2,$3,$4,$5,'pending',0,$6,$7)
       RETURNING *`,
      [deliveryId, String(whRow.id), input.eventType, eventId, payloadJson, nowStr, nowMs],
    );
    if (inserted) {
      results.push(await executeDeliveryAttempt(db, inserted, whRow));
    }
  }

  return results;
}

export async function sendTestWebhookDelivery(
  db: PgDatabase,
  webhookId: string,
  actorName: string,
): Promise<WebhookDeliveryRecord | null> {
  const whRow = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM outgoing_webhooks WHERE id = $1',
    [webhookId],
  );
  if (!whRow) return null;

  const eventId = `evt_test_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const deliveryId = `whd-${crypto.randomUUID().slice(0, 10)}`;
  const nowStr = formatRuDateTime();
  const nowMs = Date.now();
  const payloadJson = JSON.stringify({
    id: eventId,
    event: 'webhook.test',
    timestamp: new Date().toISOString(),
    data: {
      message: 'Тестовое событие RESTAVO Outgoing Webhooks',
      triggeredBy: actorName,
      webhookId,
    },
  });

  const inserted = await db.queryOne<Record<string, unknown>>(
    `INSERT INTO webhook_deliveries
      (id, webhook_id, event_type, event_id, payload_json, status, attempt_count, created_at, created_at_ms)
     VALUES ($1,$2,'webhook.test',$3,$4,'pending',0,$5,$6)
     RETURNING *`,
    [deliveryId, webhookId, eventId, payloadJson, nowStr, nowMs],
  );
  if (!inserted) return null;

  return executeDeliveryAttempt(db, inserted, whRow);
}

export async function replayWebhookDelivery(
  db: PgDatabase,
  deliveryId: string,
  actorName: string,
): Promise<WebhookDeliveryRecord | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM webhook_deliveries WHERE id = $1',
    [deliveryId],
  );
  if (!row) return null;
  const whRow = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM outgoing_webhooks WHERE id = $1',
    [String(row.webhook_id)],
  );
  if (!whRow) return null;

  await insertAppLog(db, 'AUDIT', 'Webhooks', `${actorName} повторно отправил доставку ${deliveryId}`);
  return executeDeliveryAttempt(db, row, whRow);
}

export async function retryDueWebhookDeliveries(
  db: PgDatabase,
  limit = 25,
): Promise<{ checked: number; delivered: number; failed: number; dead: number }> {
  const nowMs = Date.now();
  const dueRes = await db.query<Record<string, unknown>>(
    `SELECT * FROM webhook_deliveries
     WHERE status = 'failed' AND next_retry_at_ms IS NOT NULL AND next_retry_at_ms <= $1
     ORDER BY next_retry_at_ms ASC
     LIMIT $2`,
    [nowMs, Math.max(1, Math.min(100, limit))],
  );

  let delivered = 0;
  let failed = 0;
  let dead = 0;

  for (const row of dueRes.rows) {
    const whRow = await db.queryOne<Record<string, unknown>>(
      'SELECT * FROM outgoing_webhooks WHERE id = $1',
      [String(row.webhook_id)],
    );
    if (!whRow || !whRow.enabled) {
      await db.query(
        `UPDATE webhook_deliveries SET status = 'dead', next_retry_at_ms = NULL, error_message = 'Webhook отключён или удалён' WHERE id = $1`,
        [String(row.id)],
      );
      dead++;
      continue;
    }
    const res = await executeDeliveryAttempt(db, row, whRow);
    if (res.status === 'delivered') delivered++;
    else if (res.status === 'dead') dead++;
    else failed++;
  }

  return { checked: dueRes.rows.length, delivered, failed, dead };
}

// ---------------- POS SYNC ENGINE (iiko / Frontpad) (ARC-153) ----------------

async function loadStoredPosConfig(db: PgQueryExecutor): Promise<StoredPosSyncConfig> {
  const saved = await getAppSetting<Partial<StoredPosSyncConfig> | null>(
    db,
    POS_SYNC_SETTING_KEY,
    null,
  );
  return {
    ...DEFAULT_POS_SYNC_CONFIG,
    ...(saved ?? {}),
  };
}

function decryptPosSecret(secretEnc: string): string {
  if (!secretEnc) return '';
  const aad = buildVaultAad('integrations', 'pos_sync', 'api_secret');
  return decryptWithVaultKey(secretEnc, aad) ?? '';
}

export async function getPosSyncConfigView(
  db: PgQueryExecutor,
): Promise<PosSyncConfigView> {
  const cfg = await loadStoredPosConfig(db);
  const plain = decryptPosSecret(cfg.secretEnc);
  return {
    provider: cfg.provider,
    enabled: cfg.enabled,
    autoPushOnNewOrder: cfg.autoPushOnNewOrder,
    autoPushOnPaid: cfg.autoPushOnPaid,
    apiBaseUrl: cfg.apiBaseUrl,
    organizationId: cfg.organizationId,
    terminalGroupId: cfg.terminalGroupId,
    defaultPaymentCode: cfg.defaultPaymentCode,
    hasSecret: Boolean(plain),
    secretPreview: plain ? maskSecretPreview(plain) : '',
    updatedAt: cfg.updatedAt,
  };
}

export async function savePosSyncConfig(
  db: PgDatabase,
  input: {
    provider: PosSyncProvider;
    enabled: boolean;
    autoPushOnNewOrder?: boolean;
    autoPushOnPaid?: boolean;
    apiBaseUrl?: string;
    organizationId?: string;
    terminalGroupId?: string;
    defaultPaymentCode?: string;
    secretKey?: string;
    clearSecret?: boolean;
  },
  actorName: string,
  auditMeta: OutboundAuditMeta = {},
): Promise<
  | { ok: true; config: PosSyncConfigView }
  | { ok: false; status: number; code: string; error: string }
> {
  const cleanUrl = sanitizeString(input.apiBaseUrl ?? '', 500);
  if (cleanUrl) {
    const urlCheck = await validateOutboundTargetUrl(db, cleanUrl, auditMeta);
    if (!urlCheck.ok) {
      return { ok: false, status: 400, code: 'SSRF_BLOCKED', error: urlCheck.error };
    }
  }

  const current = await loadStoredPosConfig(db);
  let nextSecretEnc = current.secretEnc;
  if (input.clearSecret) {
    nextSecretEnc = '';
  } else if (input.secretKey && input.secretKey.trim().length > 0) {
    const vaultMeta = await getVaultMeta(db);
    const aad = buildVaultAad('integrations', 'pos_sync', 'api_secret');
    nextSecretEnc = encryptWithVaultKey(input.secretKey.trim(), aad, vaultMeta.activeKeyVersion);
  }

  const updated: StoredPosSyncConfig = {
    provider: input.provider,
    enabled: input.provider === 'none' ? false : Boolean(input.enabled),
    autoPushOnNewOrder: input.autoPushOnNewOrder ?? current.autoPushOnNewOrder,
    autoPushOnPaid: input.autoPushOnPaid ?? current.autoPushOnPaid,
    apiBaseUrl: cleanUrl,
    organizationId: sanitizeString(input.organizationId ?? '', 120),
    terminalGroupId: sanitizeString(input.terminalGroupId ?? '', 120),
    defaultPaymentCode: sanitizeString(input.defaultPaymentCode ?? '1', 64) || '1',
    secretEnc: nextSecretEnc,
    updatedAt: formatRuDateTime(),
  };

  await setAppSetting(db, POS_SYNC_SETTING_KEY, updated);
  await insertAppLog(
    db,
    'AUDIT',
    'PosSync',
    `${actorName} обновил конфигурацию POS (${updated.provider}, ${updated.enabled ? 'включена' : 'выключена'})`,
  );

  return { ok: true, config: await getPosSyncConfigView(db) };
}

export async function listPosSkuMappings(
  db: PgQueryExecutor,
  provider?: 'iiko' | 'frontpad',
): Promise<PosSkuMappingRecord[]> {
  const [products, rowsRes] = await Promise.all([
    listProducts(db),
    provider
      ? db.query<Record<string, unknown>>(
          'SELECT * FROM pos_sku_mappings WHERE provider = $1 ORDER BY updated_at DESC',
          [provider],
        )
      : db.query<Record<string, unknown>>(
          'SELECT * FROM pos_sku_mappings ORDER BY provider ASC, updated_at DESC',
        ),
  ]);

  const prodMap = new Map(products.map((p) => [p.id, p]));
  return rowsRes.rows.map((r) => {
    const productId = String(r.product_id);
    const prod = prodMap.get(productId);
    return {
      id: String(r.id),
      provider: String(r.provider) as 'iiko' | 'frontpad',
      productId,
      productName: prod?.name ?? productId,
      productPrice: prod?.price ?? 0,
      externalSku: String(r.external_sku),
      externalName: String(r.external_name ?? ''),
      externalPrice: r.external_price != null ? Number(r.external_price) : null,
      syncEnabled: Boolean(r.sync_enabled),
      updatedAt: String(r.updated_at),
    };
  });
}

export async function upsertPosSkuMapping(
  db: PgDatabase,
  input: {
    provider: 'iiko' | 'frontpad';
    productId: string;
    externalSku: string;
    externalName?: string;
    externalPrice?: number | null;
    syncEnabled?: boolean;
  },
  actorName: string,
): Promise<PosSkuMappingRecord | null> {
  const products = await listProducts(db);
  const prod = products.find((p) => p.id === input.productId);
  if (!prod) return null;

  const id = `psku-${crypto.randomUUID().slice(0, 10)}`;
  const nowStr = formatRuDateTime();
  const row = await db.queryOne<Record<string, unknown>>(
    `INSERT INTO pos_sku_mappings
      (id, provider, product_id, external_sku, external_name, external_price, sync_enabled, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (provider, product_id) DO UPDATE SET
       external_sku = EXCLUDED.external_sku,
       external_name = EXCLUDED.external_name,
       external_price = EXCLUDED.external_price,
       sync_enabled = EXCLUDED.sync_enabled,
       updated_at = EXCLUDED.updated_at
     RETURNING *`,
    [
      id,
      input.provider,
      input.productId,
      sanitizeString(input.externalSku, 120),
      sanitizeString(input.externalName ?? '', 180),
      input.externalPrice ?? null,
      input.syncEnabled !== false,
      nowStr,
    ],
  );

  await insertAppLog(
    db,
    'AUDIT',
    'PosSync',
    `${actorName} сопоставил блюдо «${prod.name}» -> ${input.provider}:${input.externalSku}`,
  );

  return {
    id: String(row?.id ?? id),
    provider: input.provider,
    productId: prod.id,
    productName: prod.name,
    productPrice: prod.price,
    externalSku: String(row?.external_sku ?? input.externalSku),
    externalName: String(row?.external_name ?? ''),
    externalPrice: row?.external_price != null ? Number(row.external_price) : null,
    syncEnabled: Boolean(row?.sync_enabled ?? true),
    updatedAt: String(row?.updated_at ?? nowStr),
  };
}

export async function deletePosSkuMapping(
  db: PgDatabase,
  mappingId: string,
): Promise<boolean> {
  const res = await db.query('DELETE FROM pos_sku_mappings WHERE id = $1', [mappingId]);
  return res.rowCount > 0;
}

function mapPosOrderSyncRow(row: Record<string, unknown>): PosOrderSyncRecord {
  return {
    id: String(row.id),
    provider: String(row.provider) as 'iiko' | 'frontpad',
    orderId: String(row.order_id),
    orderNumber: String(row.order_number ?? ''),
    branchId: String(row.branch_id ?? ''),
    externalOrderId: row.external_order_id ? String(row.external_order_id) : null,
    status: String(row.status) as PosOrderSyncStatus,
    errorMessage: String(row.error_message ?? ''),
    attemptCount: Number(row.attempt_count ?? 0),
    createdAt: String(row.created_at),
    syncedAt: row.synced_at ? String(row.synced_at) : null,
  };
}

export async function listPosOrderSyncs(
  db: PgQueryExecutor,
  limit = 50,
): Promise<PosOrderSyncRecord[]> {
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM pos_order_syncs ORDER BY created_at_ms DESC LIMIT $1',
    [Math.max(1, Math.min(200, limit))],
  );
  return res.rows.map(mapPosOrderSyncRow);
}

export async function getPosSyncOverview(
  db: PgQueryExecutor,
): Promise<PosSyncOverviewResponse> {
  const [config, products, syncLogs] = await Promise.all([
    getPosSyncConfigView(db),
    listProducts(db),
    listPosOrderSyncs(db, 50),
  ]);
  const activeProvider: 'iiko' | 'frontpad' =
    config.provider === 'frontpad' ? 'frontpad' : 'iiko';
  const mappings = await listPosSkuMappings(db, activeProvider);
  const mappedIds = new Set(mappings.filter((m) => m.syncEnabled).map((m) => m.productId));
  const totalProducts = products.length;
  const mappedProducts = products.filter((p) => mappedIds.has(p.id)).length;
  const unmappedProducts = Math.max(0, totalProducts - mappedProducts);
  const coveragePercent =
    totalProducts > 0 ? Math.round((mappedProducts / totalProducts) * 100) : 100;

  return {
    config,
    mappings,
    coverage: {
      totalProducts,
      mappedProducts,
      unmappedProducts,
      coveragePercent,
    },
    syncLogs,
  };
}

function buildPosPayloadForOrder(
  provider: 'iiko' | 'frontpad',
  cfg: StoredPosSyncConfig,
  order: Order,
  mappingMap: Map<string, PosSkuMappingRecord>,
): { ok: true; payload: Record<string, unknown> } | { ok: false; unmappedNames: string[] } {
  const unmappedNames: string[] = [];
  for (const item of order.items) {
    const map = mappingMap.get(item.productId);
    if (!map || !map.syncEnabled || !map.externalSku.trim()) {
      unmappedNames.push(item.productName);
    }
  }
  if (unmappedNames.length > 0) {
    return { ok: false, unmappedNames };
  }

  if (provider === 'frontpad') {
    return {
      ok: true,
      payload: {
        provider: 'frontpad',
        orderNumber: order.orderNumber,
        product: order.items.map((it) => mappingMap.get(it.productId)!.externalSku),
        product_kol: order.items.map((it) => it.quantity),
        street: order.address ?? '',
        phone: order.customerPhone,
        name: order.customerName,
        pay: cfg.defaultPaymentCode || '1',
        sale_amount: (order.discountAmount ?? 0) + (order.bonusSpent ?? 0),
        descr: order.comment || `Заказ ${order.orderNumber} (${order.fulfillment})`,
      },
    };
  }

  // iiko Cloud structured payload
  return {
    ok: true,
    payload: {
      organizationId: cfg.organizationId,
      terminalGroupId: cfg.terminalGroupId,
      order: {
        externalNumber: order.orderNumber,
        phone: order.customerPhone,
        customer: { name: order.customerName },
        orderServiceType:
          order.fulfillment === 'pickup' ? 'DeliveryByClient' : 'DeliveryByCourier',
        comment: order.comment || '',
        deliveryPoint: order.address
          ? { address: { street: { name: order.address } } }
          : undefined,
        items: order.items.map((it) => ({
          type: 'Product',
          productId: mappingMap.get(it.productId)!.externalSku,
          amount: it.quantity,
          price: it.unitPrice,
        })),
        payments: [
          {
            paymentTypeKind: order.paymentStatus === 'paid' ? 'Card' : 'Cash',
            sum: order.total,
            paymentTypeId: cfg.defaultPaymentCode || undefined,
            isProcessedExternally: order.paymentStatus === 'paid',
          },
        ],
      },
    },
  };
}

export async function pushOrderToPos(
  db: PgDatabase,
  orderId: string,
  actorName: string,
  auditMeta: OutboundAuditMeta = {},
): Promise<
  | { ok: true; record: PosOrderSyncRecord }
  | { ok: false; status: number; code: string; error: string; record?: PosOrderSyncRecord }
> {
  const cfg = await loadStoredPosConfig(db);
  if (!cfg.enabled || cfg.provider === 'none') {
    return {
      ok: false,
      status: 400,
      code: 'POS_NOT_CONFIGURED',
      error: 'Интеграция с POS (iiko / Frontpad) отключена. Включите её в настройках POS-синхронизации.',
    };
  }

  const provider = cfg.provider;
  const order = await getOrderById(db, orderId);
  if (!order) {
    return { ok: false, status: 404, code: 'ORDER_NOT_FOUND', error: 'Заказ не найден.' };
  }

  const mappings = await listPosSkuMappings(db, provider);
  const mappingMap = new Map(mappings.map((m) => [m.productId, m]));
  const built = buildPosPayloadForOrder(provider, cfg, order, mappingMap);

  const nowStr = formatRuDateTime();
  const nowMs = Date.now();
  const existing = await db.queryOne<{ id: string; attempt_count: number }>(
    'SELECT id, attempt_count FROM pos_order_syncs WHERE provider = $1 AND order_id = $2',
    [provider, order.id],
  );
  const recordId = existing?.id ?? `psync-${crypto.randomUUID().slice(0, 10)}`;
  const nextAttempt = Number(existing?.attempt_count ?? 0) + 1;

  if (!built.ok) {
    const errMsg = `Не сопоставлены SKU в ${provider}: ${built.unmappedNames.join(', ')}`;
    const row = await db.queryOne<Record<string, unknown>>(
      `INSERT INTO pos_order_syncs
        (id, provider, order_id, order_number, branch_id, status, request_payload_json, error_message, attempt_count, created_at, created_at_ms)
       VALUES ($1,$2,$3,$4,$5,'failed','{}',$6,$7,$8,$9)
       ON CONFLICT (provider, order_id) DO UPDATE SET
         status = 'failed',
         error_message = EXCLUDED.error_message,
         attempt_count = EXCLUDED.attempt_count
       RETURNING *`,
      [recordId, provider, order.id, order.orderNumber, order.branchId, errMsg, nextAttempt, nowStr, nowMs],
    );
    return {
      ok: false,
      status: 422,
      code: 'POS_SKU_UNMAPPED',
      error: errMsg,
      record: row ? mapPosOrderSyncRow(row) : undefined,
    };
  }

  if (!cfg.apiBaseUrl) {
    const errMsg = 'Не указан API Base URL для POS-сервера.';
    const row = await db.queryOne<Record<string, unknown>>(
      `INSERT INTO pos_order_syncs
        (id, provider, order_id, order_number, branch_id, status, request_payload_json, error_message, attempt_count, created_at, created_at_ms)
       VALUES ($1,$2,$3,$4,$5,'failed',$6,$7,$8,$9,$10)
       ON CONFLICT (provider, order_id) DO UPDATE SET
         status = 'failed',
         request_payload_json = EXCLUDED.request_payload_json,
         error_message = EXCLUDED.error_message,
         attempt_count = EXCLUDED.attempt_count
       RETURNING *`,
      [
        recordId,
        provider,
        order.id,
        order.orderNumber,
        order.branchId,
        JSON.stringify(built.payload),
        errMsg,
        nextAttempt,
        nowStr,
        nowMs,
      ],
    );
    return {
      ok: false,
      status: 400,
      code: 'POS_URL_MISSING',
      error: errMsg,
      record: row ? mapPosOrderSyncRow(row) : undefined,
    };
  }

  const urlCheck = await validateOutboundTargetUrl(db, cfg.apiBaseUrl, auditMeta);
  if (!urlCheck.ok) {
    return { ok: false, status: 400, code: 'SSRF_BLOCKED', error: urlCheck.error };
  }

  const secretPlain = decryptPosSecret(cfg.secretEnc);
  let externalOrderId: string | null = null;
  let responseJson = '{}';
  let errorMessage = '';
  let status: PosOrderSyncStatus = 'failed';
  let syncedAt: string | null = null;

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'RESTAVO-PosSync/1.0',
    };
    if (secretPlain) {
      headers.Authorization = `Bearer ${secretPlain}`;
      headers['X-POS-Secret'] = secretPlain;
    }
    const resp = await fetch(urlCheck.url, {
      method: 'POST',
      headers,
      body: JSON.stringify(built.payload),
      signal: AbortSignal.timeout(8000),
    });
    const text = (await resp.text().catch(() => '')).slice(0, 1500);
    responseJson = text || '{}';
    if (resp.status >= 200 && resp.status < 300) {
      status = 'synced';
      syncedAt = formatRuDateTime();
      try {
        const parsed = JSON.parse(text) as Record<string, unknown>;
        const rawExt =
          parsed.orderId ??
          parsed.order_id ??
          parsed.id ??
          (parsed.orderInfo as Record<string, unknown> | undefined)?.id;
        externalOrderId = rawExt ? String(rawExt) : `${provider}-${order.orderNumber}`;
      } catch {
        externalOrderId = `${provider}-${order.orderNumber}`;
      }
    } else {
      errorMessage = `POS HTTP ${resp.status}${text ? `: ${text.slice(0, 160)}` : ''}`;
    }
  } catch (err) {
    errorMessage = err instanceof Error ? err.message.slice(0, 240) : 'Ошибка соединения с POS-сервером';
  }

  const savedRow = await db.queryOne<Record<string, unknown>>(
    `INSERT INTO pos_order_syncs
      (id, provider, order_id, order_number, branch_id, external_order_id, status, request_payload_json, response_json, error_message, attempt_count, created_at, created_at_ms, synced_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     ON CONFLICT (provider, order_id) DO UPDATE SET
       external_order_id = EXCLUDED.external_order_id,
       status = EXCLUDED.status,
       request_payload_json = EXCLUDED.request_payload_json,
       response_json = EXCLUDED.response_json,
       error_message = EXCLUDED.error_message,
       attempt_count = EXCLUDED.attempt_count,
       synced_at = EXCLUDED.synced_at
     RETURNING *`,
    [
      recordId,
      provider,
      order.id,
      order.orderNumber,
      order.branchId,
      externalOrderId,
      status,
      JSON.stringify(built.payload),
      responseJson,
      errorMessage,
      nextAttempt,
      nowStr,
      nowMs,
      syncedAt,
    ],
  );

  await insertAppLog(
    db,
    status === 'synced' ? 'INFO' : 'WARN',
    'PosSync',
    status === 'synced'
      ? `${actorName} выгрузил заказ ${order.orderNumber} в ${provider} (ID: ${externalOrderId})`
      : `Ошибка выгрузки ${order.orderNumber} в ${provider}: ${errorMessage}`,
  );

  const mapped = mapPosOrderSyncRow(savedRow!);
  if (status !== 'synced') {
    return {
      ok: false,
      status: 502,
      code: 'POS_PUSH_FAILED',
      error: errorMessage,
      record: mapped,
    };
  }
  return { ok: true, record: mapped };
}
