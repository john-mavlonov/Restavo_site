/**
 * Chapter 23 (ARC-170..ARC-174):
 * - ARC-170: Branch Dining Tables, Printable QR Codes & Live Waiter Service Calls
 * - ARC-171: Quality Control Desk, Real NPS Analytics & Guest Recovery Compensation
 *            (FIFO Bonus Ledger accrual & Single-Use Personal Apology Promo Codes + Inbox delivery)
 */

import crypto from 'node:crypto';
import QRCode from 'qrcode';
import type {
  BranchTableRecord,
  GuestReview,
  Order,
  PromotionRule,
  PublicTableContext,
  QualityCompensationType,
  QualityIncidentCategory,
  QualityIncidentRecord,
  QualityIncidentSeverity,
  QualityIncidentStatus,
  QualityNpsSummary,
  QualityOverviewResponse,
  TableServiceCallRecord,
  TableServiceCallStatus,
  TableServiceCallType,
} from '../../types/domain.ts';
import type { PgDatabase } from '../pg/client.ts';
import {
  getBranchById,
  getOrderById,
  getOrderByNumber,
  insertAppLog,
  listBranches,
  listCustomers,
  listPromotions,
  replacePromotions,
} from '../db.ts';
import { creditBonusLotTx } from './bonusLedger.ts';
import { insertCabinetNotification } from './communicationsEngine.ts';
import { createPromoCode } from './promoCodesEngine.ts';

function formatRuDateTime(date = new Date()): string {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}.${yyyy} ${hh}:${min}`;
}

function generateQrToken(): string {
  return `tbl_${crypto.randomBytes(8).toString('hex')}`;
}

function mapTableRow(
  r: Record<string, unknown>,
  branchNameMap: Map<string, string>,
  openCallsMap: Map<string, number>,
): BranchTableRecord {
  const id = String(r.id);
  const branchId = String(r.branch_id);
  return {
    id,
    branchId,
    branchName: branchNameMap.get(branchId),
    tableNumber: String(r.table_number),
    zoneName: String(r.zone_name ?? 'Основной зал'),
    seats: Number(r.seats ?? 4),
    qrToken: String(r.qr_token),
    active: Boolean(r.active),
    notes: String(r.notes ?? ''),
    openCallsCount: openCallsMap.get(id) ?? 0,
    createdAt: String(r.created_at ?? ''),
    updatedAt: String(r.updated_at ?? ''),
  };
}

function mapCallRow(
  r: Record<string, unknown>,
  branchNameMap: Map<string, string>,
): TableServiceCallRecord {
  const branchId = String(r.branch_id);
  return {
    id: String(r.id),
    tableId: String(r.table_id),
    branchId,
    branchName: branchNameMap.get(branchId),
    tableNumber: String(r.table_number),
    zoneName: String(r.zone_name ?? ''),
    callType: String(r.call_type) as TableServiceCallType,
    status: String(r.status) as TableServiceCallStatus,
    note: String(r.note ?? ''),
    handledBy: String(r.handled_by ?? ''),
    createdAt: String(r.created_at ?? ''),
    createdAtMs: Number(r.created_at_ms ?? 0),
    resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
    resolvedAtMs: r.resolved_at_ms != null ? Number(r.resolved_at_ms) : null,
  };
}

function mapIncidentRow(
  r: Record<string, unknown>,
  branchNameMap: Map<string, string>,
): QualityIncidentRecord {
  const branchId = String(r.branch_id);
  return {
    id: String(r.id),
    branchId,
    branchName: branchNameMap.get(branchId),
    orderId: r.order_id ? String(r.order_id) : null,
    orderNumber: String(r.order_number ?? ''),
    customerId: r.customer_id ? String(r.customer_id) : null,
    customerName: String(r.customer_name ?? ''),
    customerPhone: String(r.customer_phone ?? ''),
    reviewId: r.review_id ? String(r.review_id) : null,
    rating: r.rating != null ? Number(r.rating) : null,
    category: String(r.category ?? 'other') as QualityIncidentCategory,
    severity: String(r.severity ?? 'medium') as QualityIncidentSeverity,
    status: String(r.status ?? 'open') as QualityIncidentStatus,
    summary: String(r.summary ?? ''),
    resolutionNote: String(r.resolution_note ?? ''),
    compensationType: r.compensation_type ? (String(r.compensation_type) as QualityCompensationType) : null,
    compensationAmount: r.compensation_amount != null ? Number(r.compensation_amount) : null,
    compensationCode: r.compensation_code ? String(r.compensation_code) : null,
    compensatedBy: r.compensated_by ? String(r.compensated_by) : null,
    compensatedAt: r.compensated_at ? String(r.compensated_at) : null,
    createdBy: String(r.created_by ?? ''),
    createdAt: String(r.created_at ?? ''),
    createdAtMs: Number(r.created_at_ms ?? 0),
    resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
    resolvedAtMs: r.resolved_at_ms != null ? Number(r.resolved_at_ms) : null,
  };
}

// =========================================================================
// ARC-170: BRANCH DINING TABLES, QR GENERATION & WAITER SERVICE CALLS
// =========================================================================

export async function listBranchTables(
  db: PgDatabase,
  allowedBranchIds: string[] | null,
  filterBranchId?: string,
): Promise<BranchTableRecord[]> {
  const [branches, rowsRes, callsCountRes] = await Promise.all([
    listBranches(db),
    db.query<Record<string, unknown>>(
      `SELECT * FROM branch_tables ORDER BY branch_id ASC, zone_name ASC, table_number ASC`,
    ),
    db.query<{ table_id: string; cnt: string }>(
      `SELECT table_id, COUNT(*)::text AS cnt
       FROM table_service_calls
       WHERE status IN ('open', 'acknowledged')
       GROUP BY table_id`,
    ),
  ]);

  const branchNameMap = new Map(branches.map((b) => [b.id, b.name]));
  const openCallsMap = new Map(callsCountRes.rows.map((r) => [String(r.table_id), Number(r.cnt ?? 0)]));

  return rowsRes.rows
    .filter((r) => {
      const bId = String(r.branch_id);
      if (allowedBranchIds && !allowedBranchIds.includes(bId)) return false;
      if (filterBranchId && filterBranchId !== 'all' && bId !== filterBranchId) return false;
      return true;
    })
    .map((r) => mapTableRow(r, branchNameMap, openCallsMap));
}

export async function getBranchTableById(
  db: PgDatabase,
  id: string,
): Promise<BranchTableRecord | null> {
  const [branches, row, callsRow] = await Promise.all([
    listBranches(db),
    db.queryOne<Record<string, unknown>>('SELECT * FROM branch_tables WHERE id = $1', [id]),
    db.queryOne<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM table_service_calls WHERE table_id = $1 AND status IN ('open', 'acknowledged')`,
      [id],
    ),
  ]);
  if (!row) return null;
  const branchNameMap = new Map(branches.map((b) => [b.id, b.name]));
  const openCallsMap = new Map([[id, Number(callsRow?.cnt ?? 0)]]);
  return mapTableRow(row, branchNameMap, openCallsMap);
}

export async function createBranchTable(
  db: PgDatabase,
  input: {
    branchId: string;
    tableNumber: string;
    zoneName?: string;
    seats?: number;
    active?: boolean;
    notes?: string;
  },
  actorName: string,
): Promise<
  | { ok: true; table: BranchTableRecord }
  | { ok: false; status: number; code: string; message: string }
> {
  const branch = await getBranchById(db, input.branchId);
  if (!branch) {
    return { ok: false, status: 404, code: 'BRANCH_NOT_FOUND', message: 'Филиал не найден.' };
  }

  const id = `btbl-${crypto.randomUUID().slice(0, 10)}`;
  const qrToken = generateQrToken();
  const nowStr = formatRuDateTime();

  try {
    await db.query(
      `INSERT INTO branch_tables (
         id, branch_id, table_number, zone_name, seats, qr_token, active, notes, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)`,
      [
        id,
        input.branchId,
        input.tableNumber.trim(),
        (input.zoneName ?? 'Основной зал').trim(),
        input.seats ?? 4,
        qrToken,
        input.active ?? true,
        (input.notes ?? '').trim(),
        nowStr,
      ],
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/unique|duplicate|uq_branch_tables_branch_num/i.test(msg)) {
      return {
        ok: false,
        status: 409,
        code: 'TABLE_NUMBER_EXISTS',
        message: `Стол №${input.tableNumber.trim()} уже существует в этом филиале.`,
      };
    }
    throw err;
  }

  await insertAppLog(
    db,
    'AUDIT',
    'Tables',
    `${actorName} добавил стол №${input.tableNumber.trim()} (${branch.name}, зона «${(input.zoneName ?? 'Основной зал').trim()}»)`,
  );

  const table = await getBranchTableById(db, id);
  return { ok: true, table: table! };
}

export async function updateBranchTable(
  db: PgDatabase,
  id: string,
  patch: {
    tableNumber?: string;
    zoneName?: string;
    seats?: number;
    active?: boolean;
    notes?: string;
    regenerateQr?: boolean;
  },
  actorName: string,
): Promise<
  | { ok: true; table: BranchTableRecord }
  | { ok: false; status: number; code: string; message: string }
> {
  const existing = await getBranchTableById(db, id);
  if (!existing) {
    return { ok: false, status: 404, code: 'TABLE_NOT_FOUND', message: 'Стол не найден.' };
  }

  const nowStr = formatRuDateTime();
  const nextQr = patch.regenerateQr ? generateQrToken() : existing.qrToken;

  try {
    await db.query(
      `UPDATE branch_tables
       SET table_number = $2,
           zone_name = $3,
           seats = $4,
           active = $5,
           notes = $6,
           qr_token = $7,
           updated_at = $8
       WHERE id = $1`,
      [
        id,
        patch.tableNumber !== undefined ? patch.tableNumber.trim() : existing.tableNumber,
        patch.zoneName !== undefined ? patch.zoneName.trim() : existing.zoneName,
        patch.seats !== undefined ? patch.seats : existing.seats,
        patch.active !== undefined ? Boolean(patch.active) : existing.active,
        patch.notes !== undefined ? patch.notes.trim() : existing.notes,
        nextQr,
        nowStr,
      ],
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/unique|duplicate|uq_branch_tables_branch_num/i.test(msg)) {
      return {
        ok: false,
        status: 409,
        code: 'TABLE_NUMBER_EXISTS',
        message: 'Стол с таким номером уже существует в этом филиале.',
      };
    }
    throw err;
  }

  await insertAppLog(
    db,
    'AUDIT',
    'Tables',
    `${actorName} обновил стол №${patch.tableNumber?.trim() ?? existing.tableNumber}${patch.regenerateQr ? ' (перевыпущен QR-токен)' : ''}`,
  );

  const table = await getBranchTableById(db, id);
  return { ok: true, table: table! };
}

export async function deleteBranchTable(
  db: PgDatabase,
  id: string,
  actorName: string,
): Promise<boolean> {
  const deleted = await db.queryOne<{ id: string; table_number: string }>(
    'DELETE FROM branch_tables WHERE id = $1 RETURNING id, table_number',
    [id],
  );
  if (!deleted) return false;
  await insertAppLog(db, 'AUDIT', 'Tables', `${actorName} удалил стол №${deleted.table_number}`);
  return true;
}

export async function generateTableQrAssets(
  table: BranchTableRecord,
  origin: string,
): Promise<{ targetUrl: string; qrDataUrl: string }> {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const targetUrl = `${cleanOrigin}/?table=${encodeURIComponent(table.qrToken)}`;
  const qrDataUrl = await QRCode.toDataURL(targetUrl, {
    width: 360,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#111827', light: '#FFFFFF' },
  });
  return { targetUrl, qrDataUrl };
}

export async function resolvePublicTableByToken(
  db: PgDatabase,
  qrToken: string,
): Promise<PublicTableContext | null> {
  const clean = qrToken.trim();
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(clean)) return null;

  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM branch_tables WHERE qr_token = $1 AND active = TRUE',
    [clean],
  );
  if (!row) return null;

  const branch = await getBranchById(db, String(row.branch_id));
  if (!branch) return null;

  const openCalls = await db.query<{ call_type: string }>(
    `SELECT DISTINCT call_type FROM table_service_calls
     WHERE table_id = $1 AND status IN ('open', 'acknowledged')`,
    [String(row.id)],
  );

  return {
    tableId: String(row.id),
    branchId: branch.id,
    branchName: branch.name,
    branchAddress: branch.address,
    tableNumber: String(row.table_number),
    zoneName: String(row.zone_name ?? 'Основной зал'),
    seats: Number(row.seats ?? 4),
    qrToken: String(row.qr_token),
    activeCallTypes: openCalls.rows.map((r) => String(r.call_type) as TableServiceCallType),
  };
}

export async function createPublicTableServiceCall(
  db: PgDatabase,
  qrToken: string,
  input: { callType: TableServiceCallType; note?: string },
): Promise<
  | { ok: true; call: TableServiceCallRecord; deduplicated: boolean }
  | { ok: false; status: number; code: string; message: string }
> {
  const clean = qrToken.trim();
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(clean)) {
    return { ok: false, status: 404, code: 'TABLE_NOT_FOUND', message: 'QR-код стола недействителен.' };
  }

  const tableRow = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM branch_tables WHERE qr_token = $1 AND active = TRUE',
    [clean],
  );
  if (!tableRow) {
    return { ok: false, status: 404, code: 'TABLE_NOT_FOUND', message: 'Стол не найден или временно недоступен.' };
  }

  const tableId = String(tableRow.id);
  const branchId = String(tableRow.branch_id);
  const branches = await listBranches(db);
  const branchNameMap = new Map(branches.map((b) => [b.id, b.name]));

  // Deduplicate active call of identical type on the same table to prevent accidental double-taps
  const existingOpen = await db.queryOne<Record<string, unknown>>(
    `SELECT * FROM table_service_calls
     WHERE table_id = $1 AND call_type = $2 AND status IN ('open', 'acknowledged')
     ORDER BY created_at_ms DESC LIMIT 1`,
    [tableId, input.callType],
  );
  if (existingOpen) {
    return { ok: true, call: mapCallRow(existingOpen, branchNameMap), deduplicated: true };
  }

  const id = `tcall-${crypto.randomUUID().slice(0, 10)}`;
  const nowMs = Date.now();
  const nowStr = formatRuDateTime(new Date(nowMs));
  const inserted = await db.queryOne<Record<string, unknown>>(
    `INSERT INTO table_service_calls (
       id, table_id, branch_id, table_number, zone_name, call_type, status, note,
       handled_by, created_at, created_at_ms
     ) VALUES ($1,$2,$3,$4,$5,$6,'open',$7,'',$8,$9)
     RETURNING *`,
    [
      id,
      tableId,
      branchId,
      String(tableRow.table_number),
      String(tableRow.zone_name ?? 'Основной зал'),
      input.callType,
      (input.note ?? '').trim(),
      nowStr,
      nowMs,
    ],
  );

  const labelMap: Record<TableServiceCallType, string> = {
    waiter: 'вызов официанта',
    bill: 'просьба принести счёт',
    cutlery: 'дополнительные приборы',
    assistance: 'помощь персонала',
  };
  await insertAppLog(
    db,
    'INFO',
    'Tables',
    `Стол №${tableRow.table_number} (${branchNameMap.get(branchId) ?? branchId}): ${labelMap[input.callType]}`,
  );

  return { ok: true, call: mapCallRow(inserted!, branchNameMap), deduplicated: false };
}

export async function listTableServiceCalls(
  db: PgDatabase,
  allowedBranchIds: string[] | null,
  filterBranchId?: string,
  includeResolved = false,
): Promise<TableServiceCallRecord[]> {
  const [branches, res] = await Promise.all([
    listBranches(db),
    includeResolved
      ? db.query<Record<string, unknown>>(
          `SELECT * FROM table_service_calls
           ORDER BY CASE WHEN status = 'open' THEN 0 WHEN status = 'acknowledged' THEN 1 ELSE 2 END, created_at_ms DESC
           LIMIT 80`,
        )
      : db.query<Record<string, unknown>>(
          `SELECT * FROM table_service_calls
           WHERE status IN ('open', 'acknowledged')
           ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, created_at_ms ASC
           LIMIT 80`,
        ),
  ]);

  const branchNameMap = new Map(branches.map((b) => [b.id, b.name]));
  return res.rows
    .filter((r) => {
      const bId = String(r.branch_id);
      if (allowedBranchIds && !allowedBranchIds.includes(bId)) return false;
      if (filterBranchId && filterBranchId !== 'all' && bId !== filterBranchId) return false;
      return true;
    })
    .map((r) => mapCallRow(r, branchNameMap));
}

export async function getTableServiceCallById(
  db: PgDatabase,
  id: string,
): Promise<TableServiceCallRecord | null> {
  const [branches, row] = await Promise.all([
    listBranches(db),
    db.queryOne<Record<string, unknown>>('SELECT * FROM table_service_calls WHERE id = $1', [id]),
  ]);
  if (!row) return null;
  const branchNameMap = new Map(branches.map((b) => [b.id, b.name]));
  return mapCallRow(row, branchNameMap);
}

export async function updateTableServiceCallStatus(
  db: PgDatabase,
  id: string,
  nextStatus: 'acknowledged' | 'resolved',
  actorName: string,
): Promise<TableServiceCallRecord | null> {
  const nowMs = Date.now();
  const nowStr = formatRuDateTime(new Date(nowMs));
  const row = await db.queryOne<Record<string, unknown>>(
    `UPDATE table_service_calls
     SET status = $2,
         handled_by = $3,
         resolved_at = CASE WHEN $2 = 'resolved' THEN $4 ELSE resolved_at END,
         resolved_at_ms = CASE WHEN $2 = 'resolved' THEN $5 ELSE resolved_at_ms END
     WHERE id = $1
     RETURNING *`,
    [id, nextStatus, actorName, nowStr, nowMs],
  );
  if (!row) return null;
  const branches = await listBranches(db);
  const branchNameMap = new Map(branches.map((b) => [b.id, b.name]));
  return mapCallRow(row, branchNameMap);
}

// =========================================================================
// ARC-171: QUALITY CONTROL, REAL NPS & GUEST RECOVERY COMPENSATION DESK
// =========================================================================

export async function getQualityOverview(
  db: PgDatabase,
  allowedBranchIds: string[] | null,
  filterBranchId?: string,
  statusFilter?: QualityIncidentStatus | 'all',
): Promise<QualityOverviewResponse> {
  const [branches, reviewsRes, incidentsRes] = await Promise.all([
    listBranches(db),
    db.query<{ branch_id: string; rating: number }>('SELECT branch_id, rating FROM guest_reviews'),
    db.query<Record<string, unknown>>('SELECT * FROM quality_incidents ORDER BY created_at_ms DESC LIMIT 150'),
  ]);

  const branchNameMap = new Map(branches.map((b) => [b.id, b.name]));

  const scopedReviews = reviewsRes.rows.filter((r) => {
    const bId = String(r.branch_id ?? '');
    if (allowedBranchIds && bId && !allowedBranchIds.includes(bId)) return false;
    if (filterBranchId && filterBranchId !== 'all' && bId !== filterBranchId) return false;
    return true;
  });

  const totalReviews = scopedReviews.length;
  const promotersCount = scopedReviews.filter((r) => Number(r.rating) === 5).length;
  const passivesCount = scopedReviews.filter((r) => Number(r.rating) === 4).length;
  const detractorsCount = scopedReviews.filter((r) => Number(r.rating) <= 3).length;
  const avgRating =
    totalReviews > 0
      ? Math.round((scopedReviews.reduce((s, r) => s + Number(r.rating), 0) / totalReviews) * 10) / 10
      : 5.0;
  const npsScore =
    totalReviews > 0 ? Math.round(((promotersCount - detractorsCount) / totalReviews) * 100) : 100;

  const allScopedIncidents = incidentsRes.rows
    .filter((r) => {
      const bId = String(r.branch_id);
      if (allowedBranchIds && !allowedBranchIds.includes(bId)) return false;
      if (filterBranchId && filterBranchId !== 'all' && bId !== filterBranchId) return false;
      return true;
    })
    .map((r) => mapIncidentRow(r, branchNameMap));

  const openIncidentsCount = allScopedIncidents.filter(
    (i) => i.status === 'open' || i.status === 'in_progress',
  ).length;
  const resolvedIncidents = allScopedIncidents.filter((i) => i.status === 'resolved');
  const compensatedCount = allScopedIncidents.filter((i) => i.compensationType !== null).length;
  const totalBonusCompensated = allScopedIncidents
    .filter((i) => i.compensationType === 'bonus')
    .reduce((sum, i) => sum + Number(i.compensationAmount ?? 0), 0);

  const resolutionDurationsMin = resolvedIncidents
    .filter((i) => i.resolvedAtMs != null && i.resolvedAtMs >= i.createdAtMs)
    .map((i) => (i.resolvedAtMs! - i.createdAtMs) / 60_000);
  const avgResolutionMinutes =
    resolutionDurationsMin.length > 0
      ? Math.round(resolutionDurationsMin.reduce((a, b) => a + b, 0) / resolutionDurationsMin.length)
      : null;

  const categoryCounts = new Map<QualityIncidentCategory, number>();
  for (const inc of allScopedIncidents) {
    categoryCounts.set(inc.category, (categoryCounts.get(inc.category) ?? 0) + 1);
  }
  const topCategories = Array.from(categoryCounts.entries())
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  const filteredIncidents =
    statusFilter && statusFilter !== 'all'
      ? allScopedIncidents.filter((i) => i.status === statusFilter)
      : allScopedIncidents;

  const nps: QualityNpsSummary = {
    totalReviews,
    avgRating,
    promotersCount,
    passivesCount,
    detractorsCount,
    npsScore,
    openIncidentsCount,
    resolvedIncidentsCount: resolvedIncidents.length,
    compensatedCount,
    totalBonusCompensated,
    avgResolutionMinutes,
    topCategories,
  };

  return { nps, incidents: filteredIncidents };
}

export async function getQualityIncidentById(
  db: PgDatabase,
  id: string,
): Promise<QualityIncidentRecord | null> {
  const [branches, row] = await Promise.all([
    listBranches(db),
    db.queryOne<Record<string, unknown>>('SELECT * FROM quality_incidents WHERE id = $1', [id]),
  ]);
  if (!row) return null;
  const branchNameMap = new Map(branches.map((b) => [b.id, b.name]));
  return mapIncidentRow(row, branchNameMap);
}

export async function createQualityIncident(
  db: PgDatabase,
  input: {
    branchId: string;
    orderId?: string | null;
    orderNumber?: string;
    customerId?: string | null;
    customerName?: string;
    customerPhone?: string;
    reviewId?: string | null;
    rating?: number | null;
    category?: QualityIncidentCategory;
    severity?: QualityIncidentSeverity;
    summary: string;
  },
  actorName: string,
): Promise<QualityIncidentRecord> {
  let orderId = input.orderId ?? null;
  let orderNumber = (input.orderNumber ?? '').trim().toUpperCase();
  let customerId = input.customerId ?? null;
  let customerName = (input.customerName ?? '').trim();
  let customerPhone = (input.customerPhone ?? '').trim();

  // Auto-hydrate order & guest identity when orderId or orderNumber is supplied
  const linkedOrder = orderId
    ? await getOrderById(db, orderId)
    : orderNumber
      ? await getOrderByNumber(db, orderNumber)
      : null;
  if (linkedOrder) {
    orderId = linkedOrder.id;
    orderNumber = linkedOrder.orderNumber;
    customerId = customerId ?? linkedOrder.customerId ?? null;
    if (!customerName) customerName = linkedOrder.customerName;
    if (!customerPhone) customerPhone = linkedOrder.customerPhone;
  }

  // Fallback resolve customerId by normalized phone digits if still null
  if (!customerId && customerPhone) {
    const digits = customerPhone.replace(/\D/g, '');
    if (digits.length >= 10) {
      const customers = await listCustomers(db);
      const match = customers.find((c) => c.phone.replace(/\D/g, '').endsWith(digits.slice(-10)));
      if (match) {
        customerId = match.id;
        if (!customerName) customerName = match.name;
      }
    }
  }

  const id = `qinc-${crypto.randomUUID().slice(0, 10)}`;
  const nowMs = Date.now();
  const nowStr = formatRuDateTime(new Date(nowMs));

  await db.query(
    `INSERT INTO quality_incidents (
       id, branch_id, order_id, order_number, customer_id, customer_name, customer_phone,
       review_id, rating, category, severity, status, summary, resolution_note,
       created_by, created_at, created_at_ms
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'open',$12,'',$13,$14,$15)`,
    [
      id,
      input.branchId,
      orderId,
      orderNumber,
      customerId,
      customerName,
      customerPhone,
      input.reviewId ?? null,
      input.rating ?? null,
      input.category ?? 'other',
      input.severity ?? 'medium',
      input.summary.trim(),
      actorName,
      nowStr,
      nowMs,
    ],
  );

  await insertAppLog(
    db,
    'WARN',
    'Quality',
    `${actorName} открыл инцидент качества ${id} (${input.branchId}${orderNumber ? `, заказ ${orderNumber}` : ''}): ${input.summary.trim().slice(0, 80)}`,
  );

  return (await getQualityIncidentById(db, id))!;
}

/**
 * Automatically creates a quality incident whenever a guest submits a low review (<= 3 stars).
 */
export async function autoOpenQualityIncidentForLowReview(
  db: PgDatabase,
  review: GuestReview,
  order: Pick<Order, 'id' | 'orderNumber' | 'branchId' | 'customerId' | 'customerName' | 'customerPhone'>,
): Promise<QualityIncidentRecord | null> {
  if (review.rating > 3) return null;

  const existing = await db.queryOne<{ id: string }>(
    'SELECT id FROM quality_incidents WHERE review_id = $1',
    [review.id],
  );
  if (existing) {
    return getQualityIncidentById(db, existing.id);
  }

  const severity: QualityIncidentSeverity =
    review.rating === 1 ? 'critical' : review.rating === 2 ? 'high' : 'medium';

  // Simple keyword classification for Russian restaurant complaints
  const text = review.comment.toLowerCase();
  let category: QualityIncidentCategory = 'other';
  if (/холод|осты|тепл/i.test(text)) category = 'cold_food';
  else if (/опозд|долго|задерж|ждал/i.test(text)) category = 'late_delivery';
  else if (/забыл|не полож|не хват|пропал/i.test(text)) category = 'missing_item';
  else if (/перепут|другой|не то/i.test(text)) category = 'wrong_item';
  else if (/упаков|пролил|мял|коробк/i.test(text)) category = 'packaging';
  else if (/хам|груб|сервис|курьер|официант/i.test(text)) category = 'service';

  return createQualityIncident(
    db,
    {
      branchId: order.branchId,
      orderId: order.id,
      orderNumber: order.orderNumber,
      customerId: order.customerId ?? null,
      customerName: order.customerName || review.authorName,
      customerPhone: order.customerPhone,
      reviewId: review.id,
      rating: review.rating,
      category,
      severity,
      summary: `Негативный отзыв (${review.rating}★): ${review.comment}`,
    },
    'Автоконтроль отзывов',
  );
}

export async function updateQualityIncident(
  db: PgDatabase,
  id: string,
  patch: {
    status?: QualityIncidentStatus;
    severity?: QualityIncidentSeverity;
    category?: QualityIncidentCategory;
    resolutionNote?: string;
  },
  actorName: string,
): Promise<QualityIncidentRecord | null> {
  const existing = await getQualityIncidentById(db, id);
  if (!existing) return null;

  const nextStatus = patch.status ?? existing.status;
  const nowMs = Date.now();
  const nowStr = formatRuDateTime(new Date(nowMs));
  const isTerminal = nextStatus === 'resolved' || nextStatus === 'dismissed';

  await db.query(
    `UPDATE quality_incidents
     SET status = $2,
         severity = $3,
         category = $4,
         resolution_note = $5,
         resolved_at = CASE WHEN $6 THEN COALESCE(resolved_at, $7) ELSE NULL END,
         resolved_at_ms = CASE WHEN $6 THEN COALESCE(resolved_at_ms, $8) ELSE NULL END
     WHERE id = $1`,
    [
      id,
      nextStatus,
      patch.severity ?? existing.severity,
      patch.category ?? existing.category,
      patch.resolutionNote !== undefined ? patch.resolutionNote.trim() : existing.resolutionNote,
      isTerminal,
      nowStr,
      nowMs,
    ],
  );

  await insertAppLog(
    db,
    'AUDIT',
    'Quality',
    `${actorName} обновил инцидент ${id}: статус → ${nextStatus}`,
  );

  return getQualityIncidentById(db, id);
}

async function ensureApologyPromotion(db: PgDatabase, discountPercent: number): Promise<PromotionRule> {
  const safePercent = Math.max(5, Math.min(50, Math.round(discountPercent)));
  const promoId = `promo-quality-apology-${safePercent}`;
  const all = await listPromotions(db);
  const existing = all.find((p) => p.id === promoId);
  if (existing) return existing;

  const created: PromotionRule = {
    id: promoId,
    title: `Компенсация качества (−${safePercent}%)`,
    mechanic: 'percent_discount',
    active: true,
    status: 'active',
    visibility: 'private',
    description: 'Системная акция для персональных извинительных промокодов службы качества.',
    value: safePercent,
    code: `SORRYPOOL${safePercent}`,
    fulfillment: 'all',
    branchIds: [],
    categoryIds: [],
    minSubtotal: 0,
    rfmSegments: [],
    daysOfWeek: [],
    stacking: 'exclusive',
    priority: 100,
    usageCount: 0,
    revenueAttributed: 0,
  };
  await replacePromotions(db, [created, ...all]);
  return created;
}

export async function compensateQualityIncident(
  db: PgDatabase,
  id: string,
  input: {
    type: QualityCompensationType;
    bonusAmount?: number;
    promoDiscountPercent?: number;
    message?: string;
    resolveIncident?: boolean;
  },
  actorName: string,
  maxBonusLimit: number | null,
): Promise<
  | { ok: true; incident: QualityIncidentRecord; promoCode?: string; newBonusBalance?: number }
  | { ok: false; status: number; code: string; message: string }
> {
  const incident = await getQualityIncidentById(db, id);
  if (!incident) {
    return { ok: false, status: 404, code: 'INCIDENT_NOT_FOUND', message: 'Инцидент качества не найден.' };
  }
  if (incident.compensationType) {
    return {
      ok: false,
      status: 409,
      code: 'ALREADY_COMPENSATED',
      message: 'Компенсация по этому инциденту уже была выдана.',
    };
  }

  const nowMs = Date.now();
  const nowStr = formatRuDateTime(new Date(nowMs));
  const resolveNow = input.resolveIncident !== false;

  if (input.type === 'bonus') {
    const amount = Math.round(Number(input.bonusAmount ?? 0));
    if (!Number.isFinite(amount) || amount < 10) {
      return {
        ok: false,
        status: 422,
        code: 'INVALID_BONUS_AMOUNT',
        message: 'Укажите сумму компенсации от 10 бонусов.',
      };
    }
    if (maxBonusLimit !== null && amount > maxBonusLimit) {
      return {
        ok: false,
        status: 403,
        code: 'BONUS_LIMIT_EXCEEDED',
        message: `Сумма компенсации (${amount} ₽) превышает лимит вашей роли (${maxBonusLimit} ₽).`,
      };
    }
    if (!incident.customerId) {
      return {
        ok: false,
        status: 422,
        code: 'CUSTOMER_NOT_LINKED',
        message: 'К инциденту не привязан профиль гостя для начисления бонусов. Выдайте промокод или привяжите заказ.',
      };
    }

    const expiresAtMs = nowMs + 90 * 24 * 60 * 60 * 1000;
    const txResult = await db.transaction(async (tx) => {
      const noteAppend = input.message?.trim()
        ? incident.resolutionNote
          ? `${incident.resolutionNote} | Компенсация: ${input.message.trim()}`
          : input.message.trim()
        : incident.resolutionNote;

      // Atomic idempotency claim prevents concurrent double-awards & duplicate inbox messages
      const claimed = await tx.queryOne<{ id: string }>(
        `UPDATE quality_incidents
         SET compensation_type = 'bonus',
             compensation_amount = $2,
             compensated_by = $3,
             compensated_at = $4,
             resolution_note = $5,
             status = CASE WHEN $6 THEN 'resolved' ELSE status END,
             resolved_at = CASE WHEN $6 THEN COALESCE(resolved_at, $4) ELSE resolved_at END,
             resolved_at_ms = CASE WHEN $6 THEN COALESCE(resolved_at_ms, $7) ELSE resolved_at_ms END
         WHERE id = $1 AND compensation_type IS NULL
         RETURNING id`,
        [incident.id, amount, actorName, nowStr, noteAppend, resolveNow, nowMs],
      );
      if (!claimed) {
        return { alreadyCompensated: true as const };
      }

      const credit = await creditBonusLotTx(tx, {
        customerId: incident.customerId!,
        amount,
        entryType: 'manual_adjust',
        sourceType: 'quality_compensation',
        sourceRef: incident.id,
        orderId: incident.orderId,
        orderNumber: incident.orderNumber || null,
        idempotencyKey: `quality-comp:${incident.id}`,
        reason: `Компенсация службы качества${incident.orderNumber ? ` по заказу ${incident.orderNumber}` : ''}`,
        actorName,
        expiresAtMs,
        legacyTxType: 'accrual',
      });

      await insertCabinetNotification(tx, {
        customerId: incident.customerId!,
        category: 'operational',
        title: `Начислено ${amount} бонусов в знак извинения`,
        body:
          input.message?.trim() ||
          `Приносим извинения за доставленные неудобства${incident.orderNumber ? ` по заказу ${incident.orderNumber}` : ''}. Мы зачислили ${amount} бонусных рублей на ваш счёт.`,
      });

      return { alreadyCompensated: false as const, availableBalance: credit.availableBalance };
    });

    if (txResult.alreadyCompensated) {
      return {
        ok: false,
        status: 409,
        code: 'ALREADY_COMPENSATED',
        message: 'Компенсация по этому инциденту уже была выдана.',
      };
    }

    await insertAppLog(
      db,
      'AUDIT',
      'Quality',
      `${actorName} выдал компенсацию ${amount} бонусов гостю ${incident.customerName || incident.customerId} по инциденту ${incident.id}`,
    );

    const updated = await getQualityIncidentById(db, incident.id);
    return { ok: true, incident: updated!, newBonusBalance: txResult.availableBalance };
  }

  // Personal single-use apology promo code
  const discountPercent = Math.max(5, Math.min(50, Math.round(input.promoDiscountPercent ?? 15)));
  const promoRule = await ensureApologyPromotion(db, discountPercent);
  const codeValue = `SORRY-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const expiresAtIso = new Date(nowMs + 30 * 24 * 60 * 60 * 1000).toISOString();

  const noteAppend = input.message?.trim()
    ? incident.resolutionNote
      ? `${incident.resolutionNote} | Промокод ${codeValue}: ${input.message.trim()}`
      : input.message.trim()
    : incident.resolutionNote;

  // Atomically claim the incident before issuing the personal promo code to prevent concurrent duplicates
  const claimed = await db.queryOne<{ id: string }>(
    `UPDATE quality_incidents
     SET compensation_type = 'promo_code',
         compensation_amount = $2,
         compensation_code = $3,
         compensated_by = $4,
         compensated_at = $5,
         resolution_note = $6,
         status = CASE WHEN $7 THEN 'resolved' ELSE status END,
         resolved_at = CASE WHEN $7 THEN COALESCE(resolved_at, $5) ELSE resolved_at END,
         resolved_at_ms = CASE WHEN $7 THEN COALESCE(resolved_at_ms, $8) ELSE resolved_at_ms END
     WHERE id = $1 AND compensation_type IS NULL
     RETURNING id`,
    [incident.id, discountPercent, codeValue, actorName, nowStr, noteAppend, resolveNow, nowMs],
  );
  if (!claimed) {
    return {
      ok: false,
      status: 409,
      code: 'ALREADY_COMPENSATED',
      message: 'Компенсация по этому инциденту уже была выдана.',
    };
  }

  const createdCode = await createPromoCode(db, {
    promotionId: promoRule.id,
    code: codeValue,
    kind: 'personal',
    status: 'active',
    maxUses: 1,
    maxUsesPerCustomer: 1,
    assignedCustomerId: incident.customerId,
    expiresAt: expiresAtIso,
  });
  if (!createdCode.ok) {
    // Revert atomic claim if promo code creation failed
    await db.query(
      `UPDATE quality_incidents
       SET compensation_type = NULL,
           compensation_amount = NULL,
           compensation_code = NULL,
           compensated_by = NULL,
           compensated_at = NULL,
           resolution_note = $2,
           status = $3,
           resolved_at = $4,
           resolved_at_ms = $5
       WHERE id = $1 AND compensation_code = $6`,
      [
        incident.id,
        incident.resolutionNote,
        incident.status,
        incident.resolvedAt,
        incident.resolvedAtMs,
        codeValue,
      ],
    );
    return {
      ok: false,
      status: createdCode.status,
      code: createdCode.code,
      message: createdCode.message,
    };
  }

  if (incident.customerId) {
    await insertCabinetNotification(db, {
      customerId: incident.customerId,
      category: 'operational',
      title: `Персональный промокод −${discountPercent}% в знак извинения`,
      body:
        input.message?.trim() ||
        `Приносим извинения за доставленные неудобства${incident.orderNumber ? ` по заказу ${incident.orderNumber}` : ''}. Используйте ваш личный промокод ${codeValue} на скидку ${discountPercent}% при следующем заказе.`,
      promoCode: codeValue,
    });
  }

  await insertAppLog(
    db,
    'AUDIT',
    'Quality',
    `${actorName} выдал извинительный промокод ${codeValue} (−${discountPercent}%) по инциденту ${incident.id}`,
  );

  const updated = await getQualityIncidentById(db, incident.id);
  return { ok: true, incident: updated!, promoCode: codeValue };
}
