import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import type {
  OrderStatus,
  PersonalOfferClaimRecord,
  PersonalOfferPolicyConfig,
  PersonalOfferType,
  PromoCodeImportResult,
  PromoCodeKind,
  PromoCodeRecord,
  PromoCodeReservationRecord,
  PromoCodeStatus,
} from '../../types/domain.ts';
import type { PgDatabase, PgQueryExecutor } from '../pg/client.ts';
import { getAppSetting, listPromotions, setAppSetting } from '../db.ts';
import { normalizePhoneDigits } from '../loyalty.ts';

const PERSONAL_OFFER_POLICY_KEY = 'personal_offer_policy_v1';

export const DEFAULT_PERSONAL_OFFER_POLICY: PersonalOfferPolicyConfig = {
  firstOrderEnabled: true,
  firstOrderAllowedCountedStatuses: ['NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY', 'DELIVERED'],
  firstOrderRequireVerifiedIdentity: true,
  birthdayEnabled: true,
  birthdayDaysBefore: 3,
  birthdayDaysAfter: 3,
  birthdayRequireVerifiedIdentity: true,
  birthdayLockDaysAfterClaim: 330,
};

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function formatRuDateTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function normalizePromoCodeValue(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/[^A-Z0-9_-]/g, '');
}

function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[;"\n\r,]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

function mapPromoCodeRow(row: Record<string, unknown>, promoTitles?: Map<string, string>): PromoCodeRecord {
  const promotionId = String(row.promotion_id);
  const code = String(row.code);
  return {
    id: String(row.id),
    promotionId,
    promotionTitle: promoTitles?.get(promotionId),
    code,
    kind: String(row.kind) as PromoCodeKind,
    status: String(row.status) as PromoCodeStatus,
    maxUses: row.max_uses !== null && row.max_uses !== undefined ? Number(row.max_uses) : null,
    maxUsesPerCustomer:
      row.max_uses_per_customer !== null && row.max_uses_per_customer !== undefined
        ? Number(row.max_uses_per_customer)
        : null,
    usedCount: Number(row.used_count ?? 0),
    activeHeldCount:
      row.active_held_count !== undefined && row.active_held_count !== null
        ? Number(row.active_held_count)
        : undefined,
    assignedCustomerId: row.assigned_customer_id ? String(row.assigned_customer_id) : null,
    partnerName: String(row.partner_name ?? ''),
    utmSource: String(row.utm_source ?? ''),
    utmMedium: String(row.utm_medium ?? ''),
    utmCampaign: String(row.utm_campaign ?? ''),
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    deepLinkPath: String(row.deep_link_path || `/?promo=${encodeURIComponent(code)}`),
    batchId: row.batch_id ? String(row.batch_id) : null,
    createdAt: String(row.created_at),
    createdAtMs: Number(row.created_at_ms ?? 0),
    updatedAt: String(row.updated_at),
  };
}

function mapReservationRow(row: Record<string, unknown>): PromoCodeReservationRecord {
  return {
    id: String(row.id),
    promoCodeId: String(row.promo_code_id),
    code: String(row.code),
    orderId: row.order_id ? String(row.order_id) : null,
    quoteId: row.quote_id ? String(row.quote_id) : null,
    customerId: row.customer_id ? String(row.customer_id) : null,
    phoneDigits: String(row.phone_digits ?? ''),
    status: String(row.status) as PromoCodeReservationRecord['status'],
    discountAmount: Number(row.discount_amount ?? 0),
    createdAt: String(row.created_at),
    createdAtMs: Number(row.created_at_ms ?? 0),
    updatedAt: String(row.updated_at),
  };
}

// ============================================================================
// ARC-096: MULTI-CODE PROMO MANAGER (CRUD, BATCH, CSV/XLSX, ATOMIC RESERVE)
// ============================================================================

export async function listPromoCodes(
  db: PgQueryExecutor,
  filter?: {
    promotionId?: string;
    kind?: PromoCodeKind;
    status?: PromoCodeStatus;
    q?: string;
    limit?: number;
  },
): Promise<PromoCodeRecord[]> {
  const [promos, rowsRes] = await Promise.all([
    listPromotions(db),
    db.query<Record<string, unknown>>(
      `SELECT pc.*,
              COALESCE((SELECT COUNT(*) FROM promo_code_reservations r WHERE r.promo_code_id = pc.id AND r.status = 'held'), 0) AS active_held_count
       FROM promo_codes pc
       ORDER BY pc.created_at_ms DESC, pc.code ASC
       LIMIT $1`,
      [Math.max(1, Math.min(1000, filter?.limit ?? 500))],
    ),
  ]);

  const titleMap = new Map(promos.map((p) => [p.id, p.title]));
  let list = rowsRes.rows.map((r) => mapPromoCodeRow(r, titleMap));
  if (filter?.promotionId) list = list.filter((c) => c.promotionId === filter.promotionId);
  if (filter?.kind) list = list.filter((c) => c.kind === filter.kind);
  if (filter?.status) list = list.filter((c) => c.status === filter.status);
  if (filter?.q) {
    const q = filter.q.trim().toLowerCase();
    list = list.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        (c.partnerName ?? '').toLowerCase().includes(q) ||
        (c.promotionTitle ?? '').toLowerCase().includes(q) ||
        (c.utmCampaign ?? '').toLowerCase().includes(q),
    );
  }
  return list;
}

export async function createPromoCode(
  db: PgDatabase,
  input: {
    promotionId: string;
    code: string;
    kind?: PromoCodeKind;
    status?: PromoCodeStatus;
    maxUses?: number | null;
    maxUsesPerCustomer?: number | null;
    assignedCustomerId?: string | null;
    partnerName?: string;
    utmSource?: string;
    utmMedium?: string;
    utmCampaign?: string;
    expiresAt?: string | null;
    batchId?: string | null;
  },
): Promise<
  | { ok: true; promoCode: PromoCodeRecord }
  | { ok: false; status: number; code: string; message: string }
> {
  const code = normalizePromoCodeValue(input.code);
  if (code.length < 3 || code.length > 40) {
    return {
      ok: false,
      status: 422,
      code: 'INVALID_PROMO_CODE',
      message: 'Промокод должен содержать от 3 до 40 латинских букв, цифр, «-» или «_».',
    };
  }

  const promos = await listPromotions(db);
  const promo = promos.find((p) => p.id === input.promotionId);
  if (!promo) {
    return {
      ok: false,
      status: 404,
      code: 'PROMOTION_NOT_FOUND',
      message: 'Указанная акция не найдена.',
    };
  }

  const existing = await db.queryOne<{ id: string }>(
    `SELECT id FROM promo_codes WHERE UPPER(code) = $1`,
    [code],
  );
  if (existing) {
    return {
      ok: false,
      status: 409,
      code: 'PROMO_CODE_EXISTS',
      message: `Промокод «${code}» уже существует.`,
    };
  }

  const kind: PromoCodeKind = input.kind ?? 'public';
  const maxUses =
    kind === 'single_use'
      ? 1
      : input.maxUses !== undefined && input.maxUses !== null && input.maxUses > 0
        ? Math.round(input.maxUses)
        : null;
  const maxUsesPerCustomer =
    kind === 'single_use'
      ? 1
      : input.maxUsesPerCustomer !== undefined && input.maxUsesPerCustomer !== null && input.maxUsesPerCustomer > 0
        ? Math.round(input.maxUsesPerCustomer)
        : null;

  const id = `pc-${crypto.randomUUID().slice(0, 10)}`;
  const nowMs = Date.now();
  const nowStr = formatRuDateTime(nowMs);
  const updatedAt = new Date(nowMs).toISOString();
  const deepLinkPath = `/?promo=${encodeURIComponent(code)}`;

  await db.query(
    `INSERT INTO promo_codes (
       id, promotion_id, code, kind, status, max_uses, max_uses_per_customer,
       used_count, assigned_customer_id, partner_name, utm_source, utm_medium, utm_campaign,
       expires_at, deep_link_path, batch_id, created_at, created_at_ms, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,0,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
    [
      id,
      input.promotionId,
      code,
      kind,
      input.status ?? 'active',
      maxUses,
      maxUsesPerCustomer,
      input.assignedCustomerId ?? null,
      (input.partnerName ?? '').trim(),
      (input.utmSource ?? '').trim(),
      (input.utmMedium ?? '').trim(),
      (input.utmCampaign ?? '').trim(),
      input.expiresAt?.trim() || null,
      deepLinkPath,
      input.batchId ?? null,
      nowStr,
      nowMs,
      updatedAt,
    ],
  );

  const row = await db.queryOne<Record<string, unknown>>('SELECT * FROM promo_codes WHERE id = $1', [id]);
  return {
    ok: true,
    promoCode: mapPromoCodeRow(row!, new Map([[promo.id, promo.title]])),
  };
}

export async function batchGeneratePromoCodes(
  db: PgDatabase,
  input: {
    promotionId: string;
    prefix?: string;
    count: number;
    length?: number;
    kind?: PromoCodeKind;
    maxUses?: number | null;
    maxUsesPerCustomer?: number | null;
    partnerName?: string;
    utmSource?: string;
    utmMedium?: string;
    utmCampaign?: string;
    expiresAt?: string | null;
  },
): Promise<
  | { ok: true; batchId: string; codes: PromoCodeRecord[] }
  | { ok: false; status: number; code: string; message: string }
> {
  const promos = await listPromotions(db);
  const promo = promos.find((p) => p.id === input.promotionId);
  if (!promo) {
    return { ok: false, status: 404, code: 'PROMOTION_NOT_FOUND', message: 'Акция не найдена.' };
  }

  const safeCount = Math.max(1, Math.min(500, Math.round(input.count)));
  const safeLen = Math.max(4, Math.min(14, Math.round(input.length ?? 6)));
  const prefix = normalizePromoCodeValue(input.prefix ?? '').slice(0, 12);
  const kind: PromoCodeKind = input.kind ?? 'single_use';
  const maxUses =
    kind === 'single_use'
      ? 1
      : input.maxUses !== undefined && input.maxUses !== null && input.maxUses > 0
        ? Math.round(input.maxUses)
        : null;
  const maxUsesPerCustomer =
    kind === 'single_use'
      ? 1
      : input.maxUsesPerCustomer !== undefined && input.maxUsesPerCustomer !== null && input.maxUsesPerCustomer > 0
        ? Math.round(input.maxUsesPerCustomer)
        : null;

  const batchId = `batch-${crypto.randomUUID().slice(0, 8)}`;
  const nowMs = Date.now();
  const nowStr = formatRuDateTime(nowMs);
  const updatedAt = new Date(nowMs).toISOString();

  const existingRes = await db.query<{ code: string }>('SELECT UPPER(code) AS code FROM promo_codes');
  const existingSet = new Set(existingRes.rows.map((r) => String(r.code)));

  const generated: PromoCodeRecord[] = [];
  let attempts = 0;

  await db.transaction(async (tx) => {
    while (generated.length < safeCount && attempts < safeCount * 20) {
      attempts += 1;
      const bytes = crypto.randomBytes(safeLen);
      let suffix = '';
      for (let i = 0; i < safeLen; i += 1) {
        suffix += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
      }
      const code = prefix ? `${prefix}-${suffix}` : suffix;
      if (existingSet.has(code)) continue;
      existingSet.add(code);

      const id = `pc-${crypto.randomUUID().slice(0, 10)}`;
      const deepLinkPath = `/?promo=${encodeURIComponent(code)}`;
      await tx.query(
        `INSERT INTO promo_codes (
           id, promotion_id, code, kind, status, max_uses, max_uses_per_customer,
           used_count, assigned_customer_id, partner_name, utm_source, utm_medium, utm_campaign,
           expires_at, deep_link_path, batch_id, created_at, created_at_ms, updated_at
         ) VALUES ($1,$2,$3,$4,'active',$5,$6,0,NULL,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [
          id,
          input.promotionId,
          code,
          kind,
          maxUses,
          maxUsesPerCustomer,
          (input.partnerName ?? '').trim(),
          (input.utmSource ?? '').trim(),
          (input.utmMedium ?? '').trim(),
          (input.utmCampaign ?? '').trim(),
          input.expiresAt?.trim() || null,
          deepLinkPath,
          batchId,
          nowStr,
          nowMs,
          updatedAt,
        ],
      );
      generated.push({
        id,
        promotionId: input.promotionId,
        promotionTitle: promo.title,
        code,
        kind,
        status: 'active',
        maxUses,
        maxUsesPerCustomer,
        usedCount: 0,
        activeHeldCount: 0,
        assignedCustomerId: null,
        partnerName: (input.partnerName ?? '').trim(),
        utmSource: (input.utmSource ?? '').trim(),
        utmMedium: (input.utmMedium ?? '').trim(),
        utmCampaign: (input.utmCampaign ?? '').trim(),
        expiresAt: input.expiresAt?.trim() || null,
        deepLinkPath,
        batchId,
        createdAt: nowStr,
        createdAtMs: nowMs,
        updatedAt,
      });
    }
  });

  return { ok: true, batchId, codes: generated };
}

export async function updatePromoCode(
  db: PgDatabase,
  id: string,
  patch: {
    status?: PromoCodeStatus;
    maxUses?: number | null;
    maxUsesPerCustomer?: number | null;
    assignedCustomerId?: string | null;
    partnerName?: string;
    utmSource?: string;
    utmMedium?: string;
    utmCampaign?: string;
    expiresAt?: string | null;
  },
): Promise<
  | { ok: true; promoCode: PromoCodeRecord }
  | { ok: false; status: number; code: string; message: string }
> {
  const existing = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM promo_codes WHERE id = $1',
    [id],
  );
  if (!existing) {
    return { ok: false, status: 404, code: 'PROMO_CODE_NOT_FOUND', message: 'Промокод не найден.' };
  }
  const updatedAt = new Date().toISOString();
  await db.query(
    `UPDATE promo_codes
     SET status = $1,
         max_uses = $2,
         max_uses_per_customer = $3,
         assigned_customer_id = $4,
         partner_name = $5,
         utm_source = $6,
         utm_medium = $7,
         utm_campaign = $8,
         expires_at = $9,
         updated_at = $10
     WHERE id = $11`,
    [
      patch.status ?? String(existing.status),
      patch.maxUses !== undefined ? patch.maxUses : existing.max_uses,
      patch.maxUsesPerCustomer !== undefined ? patch.maxUsesPerCustomer : existing.max_uses_per_customer,
      patch.assignedCustomerId !== undefined ? patch.assignedCustomerId : existing.assigned_customer_id,
      patch.partnerName !== undefined ? patch.partnerName.trim() : String(existing.partner_name ?? ''),
      patch.utmSource !== undefined ? patch.utmSource.trim() : String(existing.utm_source ?? ''),
      patch.utmMedium !== undefined ? patch.utmMedium.trim() : String(existing.utm_medium ?? ''),
      patch.utmCampaign !== undefined ? patch.utmCampaign.trim() : String(existing.utm_campaign ?? ''),
      patch.expiresAt !== undefined ? patch.expiresAt?.trim() || null : existing.expires_at,
      updatedAt,
      id,
    ],
  );
  const promos = await listPromotions(db);
  const titleMap = new Map(promos.map((p) => [p.id, p.title]));
  const row = await db.queryOne<Record<string, unknown>>('SELECT * FROM promo_codes WHERE id = $1', [id]);
  return { ok: true, promoCode: mapPromoCodeRow(row!, titleMap) };
}

export async function deletePromoCode(db: PgDatabase, id: string): Promise<{ deleted: boolean }> {
  const res = await db.query('DELETE FROM promo_codes WHERE id = $1 RETURNING id', [id]);
  return { deleted: res.rows.length > 0 };
}

export async function listPromoCodeReservations(
  db: PgQueryExecutor,
  opts?: { promoCodeId?: string; limit?: number },
): Promise<PromoCodeReservationRecord[]> {
  const limit = Math.max(1, Math.min(300, opts?.limit ?? 100));
  const res = opts?.promoCodeId
    ? await db.query<Record<string, unknown>>(
        `SELECT * FROM promo_code_reservations WHERE promo_code_id = $1 ORDER BY created_at_ms DESC LIMIT $2`,
        [opts.promoCodeId, limit],
      )
    : await db.query<Record<string, unknown>>(
        `SELECT * FROM promo_code_reservations ORDER BY created_at_ms DESC LIMIT $1`,
        [limit],
      );
  return res.rows.map(mapReservationRow);
}

export async function exportPromoCodesBuffer(
  db: PgQueryExecutor,
  format: 'csv' | 'xlsx',
  filter?: { promotionId?: string },
): Promise<{ buffer: Buffer; mimeType: string; filename: string }> {
  const codes = await listPromoCodes(db, { promotionId: filter?.promotionId, limit: 1000 });
  const headers = [
    'code',
    'promotion_id',
    'promotion_title',
    'kind',
    'status',
    'max_uses',
    'max_uses_per_customer',
    'used_count',
    'partner_name',
    'utm_source',
    'utm_medium',
    'utm_campaign',
    'expires_at',
    'deep_link_path',
  ];

  if (format === 'csv') {
    const lines = [
      headers.join(';'),
      ...codes.map((c) =>
        [
          c.code,
          c.promotionId,
          c.promotionTitle ?? '',
          c.kind,
          c.status,
          c.maxUses ?? '',
          c.maxUsesPerCustomer ?? '',
          c.usedCount,
          c.partnerName ?? '',
          c.utmSource ?? '',
          c.utmMedium ?? '',
          c.utmCampaign ?? '',
          c.expiresAt ?? '',
          c.deepLinkPath,
        ]
          .map(escapeCsvCell)
          .join(';'),
      ),
    ];
    return {
      buffer: Buffer.from('\uFEFF' + lines.join('\r\n'), 'utf8'),
      mimeType: 'text/csv; charset=utf-8',
      filename: `promo-codes-${new Date().toISOString().slice(0, 10)}.csv`,
    };
  }

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Промокоды');
  ws.addRow(headers);
  for (const c of codes) {
    ws.addRow([
      c.code,
      c.promotionId,
      c.promotionTitle ?? '',
      c.kind,
      c.status,
      c.maxUses ?? '',
      c.maxUsesPerCustomer ?? '',
      c.usedCount,
      c.partnerName ?? '',
      c.utmSource ?? '',
      c.utmMedium ?? '',
      c.utmCampaign ?? '',
      c.expiresAt ?? '',
      c.deepLinkPath,
    ]);
  }
  const arrayBuf = await wb.xlsx.writeBuffer();
  return {
    buffer: Buffer.from(arrayBuf),
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    filename: `promo-codes-${new Date().toISOString().slice(0, 10)}.xlsx`,
  };
}

export async function importPromoCodesFromPayload(
  db: PgDatabase,
  input: {
    format: 'csv' | 'xlsx';
    contentBase64: string;
    defaultPromotionId: string;
  },
): Promise<PromoCodeImportResult> {
  const result: PromoCodeImportResult = {
    createdCount: 0,
    updatedCount: 0,
    skippedCount: 0,
    errors: [],
  };
  const promos = await listPromotions(db);
  const promoIds = new Set(promos.map((p) => p.id));

  type RawRow = Record<string, string>;
  const rows: RawRow[] = [];

  if (input.format === 'csv') {
    const text = Buffer.from(input.contentBase64, 'base64').toString('utf8').replace(/^\uFEFF/, '');
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) return result;
    const sep = lines[0]!.includes(';') ? ';' : ',';
    const headerCols = lines[0]!.split(sep).map((h) => h.trim().replace(/^"|"$/g, '').toLowerCase());
    for (let i = 1; i < lines.length; i += 1) {
      const cols = lines[i]!.split(sep).map((v) => v.trim().replace(/^"|"$/g, '').replace(/^'/, ''));
      const obj: RawRow = {};
      headerCols.forEach((h, idx) => {
        obj[h] = cols[idx] ?? '';
      });
      rows.push(obj);
    }
  } else {
    const wb = new ExcelJS.Workbook();
    const rawBuf = Buffer.from(input.contentBase64, 'base64');
    await wb.xlsx.load(rawBuf as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    if (!ws) return result;
    let headers: string[] = [];
    ws.eachRow((row, rowNumber) => {
      const vals = (row.values as unknown[]).slice(1).map((v) => String(v ?? '').trim());
      if (rowNumber === 1) {
        headers = vals.map((h) => h.toLowerCase());
      } else {
        const obj: RawRow = {};
        headers.forEach((h, idx) => {
          obj[h] = vals[idx] ?? '';
        });
        rows.push(obj);
      }
    });
  }

  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i]!;
    const rowNum = i + 2;
    const code = normalizePromoCodeValue(r.code || '');
    if (code.length < 3) {
      result.errors.push({ row: rowNum, code: r.code, message: 'Пустой или слишком короткий код.' });
      continue;
    }
    const promotionId = (r.promotion_id || input.defaultPromotionId).trim();
    if (!promoIds.has(promotionId)) {
      result.errors.push({ row: rowNum, code, message: `Акция «${promotionId}» не найдена.` });
      continue;
    }
    const kindRaw = (r.kind || 'public').trim().toLowerCase();
    const kind: PromoCodeKind = (
      ['public', 'private', 'personal', 'single_use', 'partner'].includes(kindRaw) ? kindRaw : 'public'
    ) as PromoCodeKind;
    const maxUses = r.max_uses && Number(r.max_uses) > 0 ? Math.round(Number(r.max_uses)) : kind === 'single_use' ? 1 : null;
    const maxUsesPerCustomer =
      r.max_uses_per_customer && Number(r.max_uses_per_customer) > 0
        ? Math.round(Number(r.max_uses_per_customer))
        : kind === 'single_use'
          ? 1
          : null;

    const existing = await db.queryOne<{ id: string }>(
      'SELECT id FROM promo_codes WHERE UPPER(code) = $1',
      [code],
    );
    if (existing) {
      await updatePromoCode(db, existing.id, {
        maxUses,
        maxUsesPerCustomer,
        partnerName: r.partner_name || undefined,
        utmSource: r.utm_source || undefined,
        utmMedium: r.utm_medium || undefined,
        utmCampaign: r.utm_campaign || undefined,
        expiresAt: r.expires_at || undefined,
      });
      result.updatedCount += 1;
    } else {
      const created = await createPromoCode(db, {
        promotionId,
        code,
        kind,
        maxUses,
        maxUsesPerCustomer,
        partnerName: r.partner_name || '',
        utmSource: r.utm_source || '',
        utmMedium: r.utm_medium || '',
        utmCampaign: r.utm_campaign || '',
        expiresAt: r.expires_at || null,
      });
      if (created.ok) {
        result.createdCount += 1;
      } else {
        result.errors.push({ row: rowNum, code, message: created.message });
      }
    }
  }

  return result;
}

export interface PromoCodeLookupResult {
  found: boolean;
  eligible: boolean;
  promoCodeRecord?: PromoCodeRecord;
  promotionId?: string;
  errorCode?: string;
  errorMessage?: string;
}

export async function lookupPromoCodeInRegistry(
  db: PgQueryExecutor,
  rawCode: string | undefined,
  opts?: {
    customerId?: string | null;
    phoneDigits?: string;
    nowMs?: number;
  },
): Promise<PromoCodeLookupResult> {
  const code = normalizePromoCodeValue(rawCode ?? '');
  if (!code) return { found: false, eligible: false };

  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM promo_codes WHERE UPPER(code) = $1',
    [code],
  );
  if (!row) return { found: false, eligible: false };

  const record = mapPromoCodeRow(row);
  const nowMs = opts?.nowMs ?? Date.now();

  if (record.status !== 'active') {
    const msg =
      record.status === 'exhausted'
        ? `Лимит использований промокода «${code}» исчерпан.`
        : record.status === 'expired'
          ? `Срок действия промокода «${code}» истёк.`
          : `Промокод «${code}» сейчас неактивен.`;
    return {
      found: true,
      eligible: false,
      promoCodeRecord: record,
      promotionId: record.promotionId,
      errorCode: record.status === 'exhausted' ? 'PROMO_CODE_EXHAUSTED' : 'PROMO_NOT_ELIGIBLE',
      errorMessage: msg,
    };
  }

  if (record.expiresAt) {
    const expMs = Date.parse(record.expiresAt);
    if (Number.isFinite(expMs) && nowMs > expMs) {
      return {
        found: true,
        eligible: false,
        promoCodeRecord: record,
        promotionId: record.promotionId,
        errorCode: 'PROMO_CODE_EXPIRED',
        errorMessage: `Срок действия промокода «${code}» истёк.`,
      };
    }
  }

  if (record.kind === 'personal' && record.assignedCustomerId) {
    if (!opts?.customerId || opts.customerId !== record.assignedCustomerId) {
      return {
        found: true,
        eligible: false,
        promoCodeRecord: record,
        promotionId: record.promotionId,
        errorCode: 'PROMO_CODE_PERSONAL_MISMATCH',
        errorMessage: `Промокод «${code}» является персональным и привязан к другому гостю.`,
      };
    }
  }

  // Check active reservations count
  const activeCountRow = await db.queryOne<{ cnt: string | number }>(
    `SELECT COUNT(*) AS cnt FROM promo_code_reservations
     WHERE promo_code_id = $1 AND status IN ('held', 'redeemed')`,
    [record.id],
  );
  const activeTotal = Math.max(record.usedCount, Number(activeCountRow?.cnt ?? 0));
  if (record.maxUses !== null && activeTotal >= record.maxUses) {
    return {
      found: true,
      eligible: false,
      promoCodeRecord: record,
      promotionId: record.promotionId,
      errorCode: 'PROMO_CODE_EXHAUSTED',
      errorMessage: `Лимит использований промокода «${code}» (${record.maxUses}) уже исчерпан.`,
    };
  }

  if (record.maxUsesPerCustomer !== null) {
    const phoneDigits = normalizePhoneDigits(opts?.phoneDigits ?? '');
    if (opts?.customerId || phoneDigits) {
      const custCountRow = await db.queryOne<{ cnt: string | number }>(
        `SELECT COUNT(*) AS cnt FROM promo_code_reservations
         WHERE promo_code_id = $1
           AND status IN ('held', 'redeemed')
           AND (
             ($2::text != '' AND customer_id = $2)
             OR ($3::text != '' AND phone_digits = $3)
           )`,
        [record.id, opts?.customerId ?? '', phoneDigits],
      );
      if (Number(custCountRow?.cnt ?? 0) >= record.maxUsesPerCustomer) {
        return {
          found: true,
          eligible: false,
          promoCodeRecord: record,
          promotionId: record.promotionId,
          errorCode: 'PROMO_CODE_CUSTOMER_LIMIT',
          errorMessage: `Вы уже использовали промокод «${code}» максимальное число раз (${record.maxUsesPerCustomer}).`,
        };
      }
    }
  }

  return {
    found: true,
    eligible: true,
    promoCodeRecord: record,
    promotionId: record.promotionId,
  };
}

/**
 * Atomic PostgreSQL reservation for a managed promo code during checkout (ARC-096 DoD #1).
 * Uses transaction-scoped pg_advisory_xact_lock so concurrent requests for a single_use code
 * serialize cleanly and exactly ONE request succeeds.
 */
export async function reservePromoCodeAtomic(
  db: PgDatabase,
  input: {
    code: string;
    orderId?: string | null;
    quoteId?: string | null;
    customerId?: string | null;
    customerPhone?: string;
    discountAmount?: number;
    status: 'held' | 'redeemed';
  },
): Promise<
  | { ok: true; skippedNotManaged: true }
  | { ok: true; skippedNotManaged: false; reservationId: string; promoCodeId: string; utmSource: string; utmMedium: string; utmCampaign: string }
  | { ok: false; status: number; code: string; message: string }
> {
  const normalized = normalizePromoCodeValue(input.code);
  if (!normalized) return { ok: true, skippedNotManaged: true };

  return db.transaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`promo_code:${normalized}`]);

    const row = await tx.queryOne<Record<string, unknown>>(
      'SELECT * FROM promo_codes WHERE UPPER(code) = $1',
      [normalized],
    );
    if (!row) {
      return { ok: true, skippedNotManaged: true };
    }

    const record = mapPromoCodeRow(row);
    const nowMs = Date.now();
    if (record.status !== 'active') {
      return {
        ok: false,
        status: 409,
        code: 'PROMO_CODE_EXHAUSTED',
        message: `Промокод «${normalized}» уже использован или недоступен.`,
      };
    }

    if (record.expiresAt) {
      const expMs = Date.parse(record.expiresAt);
      if (Number.isFinite(expMs) && nowMs > expMs) {
        await tx.query(`UPDATE promo_codes SET status = 'expired', updated_at = $1 WHERE id = $2`, [
          new Date(nowMs).toISOString(),
          record.id,
        ]);
        return {
          ok: false,
          status: 409,
          code: 'PROMO_CODE_EXPIRED',
          message: `Срок действия промокода «${normalized}» истёк.`,
        };
      }
    }

    if (record.kind === 'personal' && record.assignedCustomerId) {
      if (!input.customerId || input.customerId !== record.assignedCustomerId) {
        return {
          ok: false,
          status: 403,
          code: 'PROMO_CODE_PERSONAL_MISMATCH',
          message: `Промокод «${normalized}» привязан к другому гостю.`,
        };
      }
    }

    const activeRes = await tx.queryOne<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM promo_code_reservations
       WHERE promo_code_id = $1 AND status IN ('held', 'redeemed')`,
      [record.id],
    );
    const activeTotal = Number(activeRes?.cnt ?? 0);
    if (record.maxUses !== null && activeTotal >= record.maxUses) {
      await tx.query(
        `UPDATE promo_codes SET status = 'exhausted', used_count = $1, updated_at = $2 WHERE id = $3`,
        [activeTotal, new Date(nowMs).toISOString(), record.id],
      );
      return {
        ok: false,
        status: 409,
        code: 'PROMO_CODE_EXHAUSTED',
        message: `Одноразовый или лимитированный промокод «${normalized}» уже зарезервирован другим заказом.`,
      };
    }

    const phoneDigits = normalizePhoneDigits(input.customerPhone ?? '');
    if (record.maxUsesPerCustomer !== null && (input.customerId || phoneDigits)) {
      const custRes = await tx.queryOne<{ cnt: string | number }>(
        `SELECT COUNT(*) AS cnt FROM promo_code_reservations
         WHERE promo_code_id = $1
           AND status IN ('held', 'redeemed')
           AND (
             ($2::text != '' AND customer_id = $2)
             OR ($3::text != '' AND phone_digits = $3)
           )`,
        [record.id, input.customerId ?? '', phoneDigits],
      );
      if (Number(custRes?.cnt ?? 0) >= record.maxUsesPerCustomer) {
        return {
          ok: false,
          status: 409,
          code: 'PROMO_CODE_CUSTOMER_LIMIT',
          message: `Превышен персональный лимит использований промокода «${normalized}».`,
        };
      }
    }

    const reservationId = `pcr-${crypto.randomUUID().slice(0, 10)}`;
    const nowStr = formatRuDateTime(nowMs);
    const isoNow = new Date(nowMs).toISOString();

    await tx.query(
      `INSERT INTO promo_code_reservations (
         id, promo_code_id, code, order_id, quote_id, customer_id, phone_digits,
         status, discount_amount, created_at, created_at_ms, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        reservationId,
        record.id,
        normalized,
        input.orderId ?? null,
        input.quoteId ?? null,
        input.customerId ?? null,
        phoneDigits,
        input.status,
        Math.max(0, Math.round(input.discountAmount ?? 0)),
        nowStr,
        nowMs,
        isoNow,
      ],
    );

    const nextUsed = activeTotal + 1;
    const nextStatus: PromoCodeStatus =
      record.maxUses !== null && nextUsed >= record.maxUses ? 'exhausted' : 'active';
    await tx.query(
      `UPDATE promo_codes
       SET used_count = $1, status = $2, updated_at = $3
       WHERE id = $4`,
      [nextUsed, nextStatus, isoNow, record.id],
    );

    return {
      ok: true,
      skippedNotManaged: false,
      reservationId,
      promoCodeId: record.id,
      utmSource: record.utmSource ?? '',
      utmMedium: record.utmMedium ?? '',
      utmCampaign: record.utmCampaign ?? '',
    };
  });
}

export async function attachOrderToPromoCodeReservation(
  db: PgDatabase,
  reservationId: string,
  orderId: string,
  status?: 'held' | 'redeemed',
): Promise<void> {
  const isoNow = new Date().toISOString();
  if (status) {
    await db.query(
      `UPDATE promo_code_reservations SET order_id = $1, status = $2, updated_at = $3 WHERE id = $4`,
      [orderId, status, isoNow, reservationId],
    );
  } else {
    await db.query(
      `UPDATE promo_code_reservations SET order_id = $1, updated_at = $2 WHERE id = $3`,
      [orderId, isoNow, reservationId],
    );
  }
}

export async function releasePromoCodeReservationById(
  db: PgDatabase,
  reservationId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const resRow = await tx.queryOne<{ id: string; promo_code_id: string; code: string; status: string }>(
      'SELECT id, promo_code_id, code, status FROM promo_code_reservations WHERE id = $1',
      [reservationId],
    );
    if (!resRow || resRow.status === 'released') return;
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`promo_code:${resRow.code.toUpperCase()}`]);
    const isoNow = new Date().toISOString();
    await tx.query(
      `UPDATE promo_code_reservations SET status = 'released', updated_at = $1 WHERE id = $2`,
      [isoNow, reservationId],
    );
    const activeRow = await tx.queryOne<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM promo_code_reservations WHERE promo_code_id = $1 AND status IN ('held', 'redeemed')`,
      [resRow.promo_code_id],
    );
    const nextUsed = Number(activeRow?.cnt ?? 0);
    await tx.query(
      `UPDATE promo_codes
       SET used_count = $1,
           status = CASE WHEN status = 'exhausted' AND (max_uses IS NULL OR $1 < max_uses) THEN 'active' ELSE status END,
           updated_at = $2
       WHERE id = $3`,
      [nextUsed, isoNow, resRow.promo_code_id],
    );
  });
}

export async function releasePromoCodeReservationsForOrder(
  db: PgDatabase,
  orderId: string,
): Promise<number> {
  const rows = await db.query<{ id: string }>(
    `SELECT id FROM promo_code_reservations WHERE order_id = $1 AND status IN ('held', 'redeemed')`,
    [orderId],
  );
  for (const r of rows.rows) {
    await releasePromoCodeReservationById(db, r.id);
  }
  return rows.rows.length;
}

export async function capturePromoCodeReservationsForOrder(
  db: PgDatabase,
  orderId: string,
): Promise<number> {
  const res = await db.query(
    `UPDATE promo_code_reservations
     SET status = 'redeemed', updated_at = $1
     WHERE order_id = $2 AND status = 'held'
     RETURNING id`,
    [new Date().toISOString(), orderId],
  );
  return res.rows.length;
}

// ============================================================================
// ARC-100: PERSONAL OFFERS (FIRST ORDER & BIRTHDAY ANTI-REUSE + ATOMIC CLAIM)
// ============================================================================

export async function getPersonalOfferPolicy(
  db: PgQueryExecutor,
): Promise<PersonalOfferPolicyConfig> {
  const saved = await getAppSetting<Partial<PersonalOfferPolicyConfig> | null>(
    db,
    PERSONAL_OFFER_POLICY_KEY,
    null,
  );
  if (!saved) return { ...DEFAULT_PERSONAL_OFFER_POLICY };
  return {
    ...DEFAULT_PERSONAL_OFFER_POLICY,
    ...saved,
    firstOrderAllowedCountedStatuses:
      Array.isArray(saved.firstOrderAllowedCountedStatuses) && saved.firstOrderAllowedCountedStatuses.length > 0
        ? (saved.firstOrderAllowedCountedStatuses as OrderStatus[])
        : DEFAULT_PERSONAL_OFFER_POLICY.firstOrderAllowedCountedStatuses,
  };
}

export async function savePersonalOfferPolicy(
  db: PgDatabase,
  policy: PersonalOfferPolicyConfig,
): Promise<PersonalOfferPolicyConfig> {
  await setAppSetting(db, PERSONAL_OFFER_POLICY_KEY, policy);
  return policy;
}

function parseBirthdayMonthDay(raw: string | undefined | null): { month: number; day: number } | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (iso) {
    return { month: Number(iso[2]), day: Number(iso[3]) };
  }
  const ru = /^(\d{2})\.(\d{2})(?:\.(\d{4}))?$/.exec(trimmed);
  if (ru) {
    return { month: Number(ru[2]), day: Number(ru[1]) };
  }
  const md = /^(\d{2})-(\d{2})$/.exec(trimmed);
  if (md) {
    return { month: Number(md[1]), day: Number(md[2]) };
  }
  return null;
}

export function isDateWithinBirthdayWindow(
  birthdayRaw: string | undefined | null,
  daysBefore: number,
  daysAfter: number,
  nowMs = Date.now(),
): boolean {
  const md = parseBirthdayMonthDay(birthdayRaw);
  if (!md || md.month < 1 || md.month > 12 || md.day < 1 || md.day > 31) return false;
  const now = new Date(nowMs);
  const year = now.getUTCFullYear();
  const todayMidnight = Date.UTC(year, now.getUTCMonth(), now.getUTCDate());
  for (const candidateYear of [year - 1, year, year + 1]) {
    const bdayMs = Date.UTC(candidateYear, md.month - 1, md.day);
    const diffDays = Math.round((todayMidnight - bdayMs) / 86_400_000);
    // diffDays = 0 on birthday, negative before birthday, positive after birthday
    if (diffDays >= -Math.max(0, daysBefore) && diffDays <= Math.max(0, daysAfter)) {
      return true;
    }
  }
  return false;
}

export async function checkVerifiedIdentity(
  db: PgQueryExecutor,
  customerId?: string | null,
  phoneDigits?: string,
): Promise<{ verified: boolean; identityKey: string }> {
  const digits = normalizePhoneDigits(phoneDigits ?? '');
  if (customerId) {
    const row = await db.queryOne<{ identity_value: string }>(
      `SELECT identity_value FROM customer_identities
       WHERE customer_id = $1 AND verified_at_ms > 0
       ORDER BY created_at_ms ASC LIMIT 1`,
      [customerId],
    );
    if (row?.identity_value) {
      return { verified: true, identityKey: `cid:${customerId}` };
    }
  }
  if (digits.length >= 10) {
    const row = await db.queryOne<{ customer_id: string }>(
      `SELECT customer_id FROM customer_identities
       WHERE identity_type = 'phone' AND identity_value = $1 AND verified_at_ms > 0
       LIMIT 1`,
      [digits],
    );
    if (row) {
      return { verified: true, identityKey: `phone:${digits}` };
    }
  }
  return {
    verified: false,
    identityKey: customerId ? `cid:${customerId}` : digits ? `phone:${digits}` : 'anonymous',
  };
}

export async function checkPersonalOfferEligibility(
  db: PgQueryExecutor,
  input: {
    offerType: PersonalOfferType;
    customerId?: string | null;
    phoneDigits?: string;
    verifiedOverride?: boolean;
    nowMs?: number;
  },
): Promise<{
  eligible: boolean;
  reason?: string;
  identityKey: string;
  claimPeriodKey: string;
  birthday?: string | null;
}> {
  const policy = await getPersonalOfferPolicy(db);
  const nowMs = input.nowMs ?? Date.now();
  const digits = normalizePhoneDigits(input.phoneDigits ?? '');
  const idCheck = await checkVerifiedIdentity(db, input.customerId, digits);
  const isVerified = input.verifiedOverride === true || idCheck.verified;
  const identityKey = idCheck.identityKey;

  if (input.offerType === 'first_order') {
    const claimPeriodKey = 'lifetime';
    if (!policy.firstOrderEnabled) {
      return { eligible: false, reason: 'Предложение на первый заказ отключено.', identityKey, claimPeriodKey };
    }
    if (policy.firstOrderRequireVerifiedIdentity && !isVerified) {
      return {
        eligible: false,
        reason: 'Требуется подтверждённый аккаунт (SMS/Telegram) для получения скидки на первый заказ.',
        identityKey,
        claimPeriodKey,
      };
    }
    const existingClaim = await db.queryOne<{ id: string }>(
      `SELECT id FROM personal_offer_claims
       WHERE offer_type = 'first_order'
         AND claim_period_key = 'lifetime'
         AND status IN ('held', 'redeemed')
         AND (identity_key = $1 OR ($2::text != '' AND customer_id = $2))
       LIMIT 1`,
      [identityKey, input.customerId ?? ''],
    );
    if (existingClaim) {
      return {
        eligible: false,
        reason: 'Скидка на первый заказ уже была использована или зарезервирована.',
        identityKey,
        claimPeriodKey,
      };
    }
    const countedStatuses = policy.firstOrderAllowedCountedStatuses;
    const prevOrders = await db.queryOne<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM orders
       WHERE COALESCE(is_test, FALSE) = FALSE
         AND status = ANY($1::text[])
         AND (
           ($2::text != '' AND customer_id = $2)
           OR ($3::text != '' AND regexp_replace(customer_phone, '[^0-9]', '', 'g') LIKE '%' || RIGHT($3, 10))
         )`,
      [countedStatuses, input.customerId ?? '', digits],
    );
    if (Number(prevOrders?.cnt ?? 0) > 0) {
      return {
        eligible: false,
        reason: 'У вас уже есть оформленный заказ — предложение действует только на первый заказ.',
        identityKey,
        claimPeriodKey,
      };
    }
    return { eligible: true, identityKey, claimPeriodKey };
  }

  // birthday offer
  const year = String(new Date(nowMs).getUTCFullYear());
  const claimPeriodKey = `bday-${year}`;
  if (!policy.birthdayEnabled) {
    return { eligible: false, reason: 'Подарок ко дню рождения отключён.', identityKey, claimPeriodKey };
  }
  if (policy.birthdayRequireVerifiedIdentity && !isVerified) {
    return {
      eligible: false,
      reason: 'Подтвердите номер телефона, чтобы получить предложение ко дню рождения.',
      identityKey,
      claimPeriodKey,
    };
  }
  if (!input.customerId) {
    return {
      eligible: false,
      reason: 'Войдите в кабинет и укажите дату рождения для получения подарка.',
      identityKey,
      claimPeriodKey,
    };
  }

  const custRow = await db.queryOne<{ birthday: string | null; birth_date_locked_until: string | null }>(
    'SELECT birthday, birth_date_locked_until FROM customers WHERE id = $1',
    [input.customerId],
  );
  if (!custRow?.birthday) {
    return {
      eligible: false,
      reason: 'В профиле не указана дата рождения.',
      identityKey,
      claimPeriodKey,
      birthday: null,
    };
  }

  const existingClaim = await db.queryOne<{ id: string }>(
    `SELECT id FROM personal_offer_claims
     WHERE offer_type = 'birthday'
       AND claim_period_key = $1
       AND status IN ('held', 'redeemed')
       AND (identity_key = $2 OR customer_id = $3)
     LIMIT 1`,
    [claimPeriodKey, identityKey, input.customerId],
  );
  if (existingClaim) {
    return {
      eligible: false,
      reason: `Предложение ко дню рождения в ${year} году уже использовано.`,
      identityKey,
      claimPeriodKey,
      birthday: custRow.birthday,
    };
  }

  if (!isDateWithinBirthdayWindow(custRow.birthday, policy.birthdayDaysBefore, policy.birthdayDaysAfter, nowMs)) {
    return {
      eligible: false,
      reason: `Предложение действует за ${policy.birthdayDaysBefore} дн. до и ${policy.birthdayDaysAfter} дн. после дня рождения.`,
      identityKey,
      claimPeriodKey,
      birthday: custRow.birthday,
    };
  }

  return { eligible: true, identityKey, claimPeriodKey, birthday: custRow.birthday };
}

export async function claimPersonalOfferAtomic(
  db: PgDatabase,
  input: {
    offerType: PersonalOfferType;
    customerId?: string | null;
    phoneDigits?: string;
    orderId?: string | null;
    status: 'held' | 'redeemed';
    verifiedOverride?: boolean;
    nowMs?: number;
  },
): Promise<
  | { ok: true; claim: PersonalOfferClaimRecord }
  | { ok: false; status: number; code: string; message: string }
> {
  const nowMs = input.nowMs ?? Date.now();
  const policy = await getPersonalOfferPolicy(db);
  return db.transaction(async (tx) => {
    const check = await checkPersonalOfferEligibility(tx, {
      offerType: input.offerType,
      customerId: input.customerId,
      phoneDigits: input.phoneDigits,
      verifiedOverride: input.verifiedOverride,
      nowMs,
    });
    const lockKey = `personal_offer:${input.offerType}:${check.identityKey}:${check.claimPeriodKey}`;
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [lockKey]);

    // Re-check inside lock
    const lockedCheck = await checkPersonalOfferEligibility(tx, {
      offerType: input.offerType,
      customerId: input.customerId,
      phoneDigits: input.phoneDigits,
      verifiedOverride: input.verifiedOverride,
      nowMs,
    });
    if (!lockedCheck.eligible) {
      return {
        ok: false,
        status: 409,
        code: 'PERSONAL_OFFER_NOT_ELIGIBLE',
        message: lockedCheck.reason || 'Персональное предложение недоступно.',
      };
    }

    const id = `poc-${crypto.randomUUID().slice(0, 10)}`;
    const nowStr = formatRuDateTime(nowMs);
    const isoNow = new Date(nowMs).toISOString();

    await tx.query(
      `INSERT INTO personal_offer_claims (
         id, offer_type, identity_key, customer_id, claim_period_key,
         order_id, status, birthday_snapshot, created_at, created_at_ms, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        id,
        input.offerType,
        lockedCheck.identityKey,
        input.customerId ?? null,
        lockedCheck.claimPeriodKey,
        input.orderId ?? null,
        input.status,
        lockedCheck.birthday ?? null,
        nowStr,
        nowMs,
        isoNow,
      ],
    );

    // Anti-reuse: lock customer's birthday field after claiming birthday offer
    if (input.offerType === 'birthday' && input.customerId) {
      const lockUntil = new Date(nowMs + policy.birthdayLockDaysAfterClaim * 86_400_000).toISOString();
      await tx.query(
        `UPDATE customers SET birth_date_locked_until = $1 WHERE id = $2`,
        [lockUntil, input.customerId],
      );
    }

    return {
      ok: true,
      claim: {
        id,
        offerType: input.offerType,
        identityKey: lockedCheck.identityKey,
        customerId: input.customerId ?? null,
        claimPeriodKey: lockedCheck.claimPeriodKey,
        orderId: input.orderId ?? null,
        status: input.status,
        birthdaySnapshot: lockedCheck.birthday ?? null,
        createdAt: nowStr,
        createdAtMs: nowMs,
        updatedAt: isoNow,
      },
    };
  });
}

export async function releasePersonalOfferClaimsForOrder(
  db: PgDatabase,
  orderId: string,
): Promise<number> {
  return db.transaction(async (tx) => {
    const res = await tx.query<{ id: string; offer_type: string; customer_id: string | null }>(
      `UPDATE personal_offer_claims
       SET status = 'released', updated_at = $1
       WHERE order_id = $2 AND status IN ('held', 'redeemed')
       RETURNING id, offer_type, customer_id`,
      [new Date().toISOString(), orderId],
    );
    for (const row of res.rows) {
      if (row.offer_type === 'birthday' && row.customer_id) {
        const stillActive = await tx.queryOne<{ cnt: string | number }>(
          `SELECT COUNT(*) AS cnt FROM personal_offer_claims
           WHERE customer_id = $1 AND offer_type = 'birthday' AND status IN ('held', 'redeemed')`,
          [row.customer_id],
        );
        if (Number(stillActive?.cnt ?? 0) === 0) {
          await tx.query(`UPDATE customers SET birth_date_locked_until = NULL WHERE id = $1`, [
            row.customer_id,
          ]);
        }
      }
    }
    return res.rows.length;
  });
}

export async function updateCustomerBirthDateWithAntiReuse(
  db: PgDatabase,
  customerId: string,
  newBirthDate: string,
  nowMs = Date.now(),
): Promise<
  | { ok: true; birthday: string }
  | { ok: false; status: number; code: string; message: string }
> {
  const parsed = parseBirthdayMonthDay(newBirthDate);
  if (!parsed) {
    return {
      ok: false,
      status: 422,
      code: 'INVALID_BIRTH_DATE',
      message: 'Укажите корректную дату рождения в формате YYYY-MM-DD или DD.MM.YYYY.',
    };
  }
  const cust = await db.queryOne<{
    birthday: string | null;
    birth_date_locked_until: string | null;
    birth_date_changes_count: number | null;
  }>(
    'SELECT birthday, birth_date_locked_until, birth_date_changes_count FROM customers WHERE id = $1',
    [customerId],
  );
  if (!cust) {
    return { ok: false, status: 404, code: 'CUSTOMER_NOT_FOUND', message: 'Клиент не найден.' };
  }
  if (cust.birthday && cust.birthday !== newBirthDate && cust.birth_date_locked_until) {
    const lockMs = Date.parse(cust.birth_date_locked_until);
    if (Number.isFinite(lockMs) && lockMs > nowMs) {
      return {
        ok: false,
        status: 409,
        code: 'BIRTH_DATE_LOCKED_ANTI_REUSE',
        message: 'Изменение даты рождения временно заблокировано после получения подарка ко дню рождения в этом году.',
      };
    }
  }
  const nextChanges = cust.birthday && cust.birthday !== newBirthDate ? Number(cust.birth_date_changes_count ?? 0) + 1 : Number(cust.birth_date_changes_count ?? 0);
  await db.query(
    `UPDATE customers
     SET birthday = $1, birth_date_changes_count = $2
     WHERE id = $3`,
    [newBirthDate.trim(), nextChanges, customerId],
  );
  return { ok: true, birthday: newBirthDate.trim() };
}
