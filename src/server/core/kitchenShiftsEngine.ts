/**
 * Chapter 22 (ARC-121..ARC-125):
 * Kitchen Display System (KDS) Multi-Station Routing & Prep Telemetry,
 * Branch Portion Stock Limits & Timed Stop-List Auto-Restore,
 * and Branch Cash Shifts (X/Z-Report Reconciliation & Pay-In/Pay-Out Movements).
 */

import crypto from 'node:crypto';
import type {
  BranchStockLimitRecord,
  CashShiftMovementRecord,
  CashShiftMovementType,
  CashShiftRecord,
  KdsBoardResponse,
  KdsItemStatus,
  KdsStationTelemetry,
  KitchenStationRecord,
  Order,
  OrderKdsItemRecord,
} from '../../types/domain.ts';
import type { PgDatabase, PgQueryExecutor } from '../pg/client.ts';
import { insertAppLog, listBranches, listCategories, listOrders, listProducts } from '../db.ts';

function formatRuDateTime(date = new Date()): string {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}.${yyyy} ${hh}:${min}`;
}

function safeParseStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((v) => String(v)).filter(Boolean);
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((v) => String(v)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function mapStationRow(r: Record<string, unknown>): KitchenStationRecord {
  return {
    id: String(r.id),
    name: String(r.name),
    code: String(r.code),
    branchId: r.branch_id ? String(r.branch_id) : null,
    categoryIds: safeParseStringArray(r.category_ids_json),
    targetPrepMinutes: Number(r.target_prep_minutes ?? 12),
    displayOrder: Number(r.display_order ?? 0),
    active: Boolean(r.active),
    createdAt: String(r.created_at ?? ''),
    updatedAt: String(r.updated_at ?? ''),
  };
}

function mapMovementRow(r: Record<string, unknown>): CashShiftMovementRecord {
  return {
    id: String(r.id),
    shiftId: String(r.shift_id),
    branchId: String(r.branch_id),
    type: String(r.type) as CashShiftMovementType,
    amount: Number(r.amount ?? 0),
    reason: String(r.reason ?? ''),
    actorName: String(r.actor_name ?? ''),
    createdAt: String(r.created_at ?? ''),
    createdAtMs: Number(r.created_at_ms ?? 0),
  };
}

// =========================================================================
// ARC-121: KITCHEN STATIONS & ITEM-LEVEL KDS BUMP TRACKING
// =========================================================================

export async function ensureDefaultKitchenStations(db: PgDatabase): Promise<void> {
  const countRow = await db.queryOne<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM kitchen_stations');
  if (Number(countRow?.cnt ?? 0) > 0) return;

  const categories = await listCategories(db);
  const coldIds = categories
    .filter((c) => /ролл|суши|сет|салат|поке|холод/i.test(c.name))
    .map((c) => c.id);
  const hotIds = categories
    .filter((c) => /горяч|вок|wok|суп|рамен|пицц|бургер|запеч|темпур/i.test(c.name))
    .map((c) => c.id);
  const barIds = categories
    .filter((c) => /напит|бар|десерт|соус|доп/i.test(c.name))
    .map((c) => c.id);

  const now = formatRuDateTime();
  const defaults = [
    {
      id: 'kds-cold',
      name: 'Холодный цех',
      code: 'COLD',
      categoryIds: coldIds,
      targetPrepMinutes: 10,
      displayOrder: 1,
    },
    {
      id: 'kds-hot',
      name: 'Горячий цех',
      code: 'HOT',
      categoryIds: hotIds,
      targetPrepMinutes: 14,
      displayOrder: 2,
    },
    {
      id: 'kds-bar',
      name: 'Бар и сборка',
      code: 'BAR',
      categoryIds: barIds,
      targetPrepMinutes: 6,
      displayOrder: 3,
    },
  ];

  for (const st of defaults) {
    await db.query(
      `INSERT INTO kitchen_stations (
         id, name, code, branch_id, category_ids_json, target_prep_minutes, display_order, active, created_at, updated_at
       ) VALUES ($1,$2,$3,NULL,$4,$5,$6,TRUE,$7,$7)
       ON CONFLICT (id) DO NOTHING`,
      [st.id, st.name, st.code, JSON.stringify(st.categoryIds), st.targetPrepMinutes, st.displayOrder, now],
    );
  }
}

export async function listKitchenStations(
  db: PgDatabase,
  branchId?: string,
  allowedBranchIds?: string[] | null,
): Promise<KitchenStationRecord[]> {
  await ensureDefaultKitchenStations(db);
  const res = branchId
    ? await db.query<Record<string, unknown>>(
        `SELECT * FROM kitchen_stations
         WHERE branch_id IS NULL OR branch_id = $1
         ORDER BY display_order ASC, name ASC`,
        [branchId],
      )
    : await db.query<Record<string, unknown>>(
        `SELECT * FROM kitchen_stations
         ORDER BY display_order ASC, name ASC`,
      );
  const mapped = res.rows.map(mapStationRow);
  if (!allowedBranchIds) return mapped;
  return mapped.filter((s) => !s.branchId || allowedBranchIds.includes(s.branchId));
}

export async function getKitchenStationById(
  db: PgDatabase,
  id: string,
): Promise<KitchenStationRecord | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM kitchen_stations WHERE id = $1',
    [id],
  );
  return row ? mapStationRow(row) : null;
}

export async function createKitchenStation(
  db: PgDatabase,
  input: {
    name: string;
    code?: string;
    branchId?: string | null;
    categoryIds?: string[];
    targetPrepMinutes?: number;
    displayOrder?: number;
    active?: boolean;
  },
  actorName: string,
): Promise<KitchenStationRecord> {
  const id = `kds-${crypto.randomUUID().slice(0, 8)}`;
  const code = (input.code?.trim() || `ST_${id.slice(-4)}`).toUpperCase();
  const now = formatRuDateTime();
  const row = await db.queryOne<Record<string, unknown>>(
    `INSERT INTO kitchen_stations (
       id, name, code, branch_id, category_ids_json, target_prep_minutes, display_order, active, created_at, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)
     RETURNING *`,
    [
      id,
      input.name.trim(),
      code,
      input.branchId ?? null,
      JSON.stringify(Array.from(new Set(input.categoryIds ?? []))),
      input.targetPrepMinutes ?? 12,
      input.displayOrder ?? 10,
      input.active ?? true,
      now,
    ],
  );
  await insertAppLog(db, 'AUDIT', 'KDS', `${actorName} создал цех KDS «${input.name.trim()}» (${code})`);
  return mapStationRow(row!);
}

export async function updateKitchenStation(
  db: PgDatabase,
  id: string,
  patch: {
    name?: string;
    code?: string;
    branchId?: string | null;
    categoryIds?: string[];
    targetPrepMinutes?: number;
    displayOrder?: number;
    active?: boolean;
  },
  actorName: string,
): Promise<KitchenStationRecord | null> {
  const existingRow = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM kitchen_stations WHERE id = $1',
    [id],
  );
  if (!existingRow) return null;
  const cur = mapStationRow(existingRow);
  const now = formatRuDateTime();

  const updated = await db.queryOne<Record<string, unknown>>(
    `UPDATE kitchen_stations
     SET name = $2,
         code = $3,
         branch_id = $4,
         category_ids_json = $5,
         target_prep_minutes = $6,
         display_order = $7,
         active = $8,
         updated_at = $9
     WHERE id = $1
     RETURNING *`,
    [
      id,
      patch.name !== undefined ? patch.name.trim() : cur.name,
      patch.code !== undefined ? patch.code.trim().toUpperCase() : cur.code,
      patch.branchId !== undefined ? patch.branchId : cur.branchId,
      JSON.stringify(patch.categoryIds !== undefined ? Array.from(new Set(patch.categoryIds)) : cur.categoryIds),
      patch.targetPrepMinutes !== undefined ? patch.targetPrepMinutes : cur.targetPrepMinutes,
      patch.displayOrder !== undefined ? patch.displayOrder : cur.displayOrder,
      patch.active !== undefined ? Boolean(patch.active) : cur.active,
      now,
    ],
  );
  await insertAppLog(db, 'AUDIT', 'KDS', `${actorName} обновил цех KDS «${updated?.name ?? cur.name}»`);
  return updated ? mapStationRow(updated) : null;
}

export async function deleteKitchenStation(
  db: PgDatabase,
  id: string,
  actorName: string,
): Promise<boolean> {
  const deleted = await db.queryOne<{ id: string; name: string }>(
    'DELETE FROM kitchen_stations WHERE id = $1 RETURNING id, name',
    [id],
  );
  if (!deleted) return false;
  await insertAppLog(db, 'AUDIT', 'KDS', `${actorName} удалил цех KDS «${deleted.name}»`);
  return true;
}

function resolveStationForProduct(
  stations: KitchenStationRecord[],
  branchId: string,
  categoryId: string | undefined,
): KitchenStationRecord | null {
  const activeStations = stations.filter((s) => s.active && (!s.branchId || s.branchId === branchId));
  if (activeStations.length === 0) return null;
  if (categoryId) {
    // Prefer branch-specific match first, then global station match
    const branchMatch = activeStations.find((s) => s.branchId === branchId && s.categoryIds.includes(categoryId));
    if (branchMatch) return branchMatch;
    const globalMatch = activeStations.find((s) => !s.branchId && s.categoryIds.includes(categoryId));
    if (globalMatch) return globalMatch;
  }
  return activeStations[0];
}

export function buildOrderLineKey(item: Order['items'][number], index: number): string {
  const base = item.productId || `line-${index}`;
  const variant = item.variantId ? `:${item.variantId}` : '';
  return `${index}:${base}${variant}`;
}

export async function getKdsBoardSnapshot(
  db: PgDatabase,
  allowedBranchIds: string[] | null,
  filterBranchId?: string,
): Promise<KdsBoardResponse> {
  const [stations, products, allOrders] = await Promise.all([
    listKitchenStations(db, filterBranchId && filterBranchId !== 'all' ? filterBranchId : undefined, allowedBranchIds),
    listProducts(db),
    listOrders(db),
  ]);

  const productCategoryMap = new Map(products.map((p) => [p.id, p.categoryId]));
  const stationById = new Map(stations.map((s) => [s.id, s]));

  const scopedOrders = allOrders.filter((o) => {
    if (allowedBranchIds && !allowedBranchIds.includes(o.branchId)) return false;
    if (filterBranchId && filterBranchId !== 'all' && o.branchId !== filterBranchId) return false;
    return o.status === 'NEW' || o.status === 'ACCEPTED' || o.status === 'PREPARING';
  });

  const activeOrderIds = scopedOrders.map((o) => o.id);
  const existingItemRows =
    activeOrderIds.length > 0
      ? (
          await db.query<Record<string, unknown>>(
            `SELECT * FROM order_kds_items WHERE order_id = ANY($1::text[])`,
            [activeOrderIds],
          )
        ).rows
      : [];

  const rowKeyMap = new Map<string, Record<string, unknown>>();
  for (const r of existingItemRows) {
    rowKeyMap.set(`${r.order_id}::${r.line_key}`, r);
  }

  const itemsByOrderId: Record<string, OrderKdsItemRecord[]> = {};
  const queuedByStation = new Map<string, number>();
  const cookingByStation = new Map<string, number>();

  for (const order of scopedOrders) {
    const lineRecords: OrderKdsItemRecord[] = order.items.map((item, idx) => {
      const lineKey = buildOrderLineKey(item, idx);
      const saved = rowKeyMap.get(`${order.id}::${lineKey}`);
      const routed = resolveStationForProduct(
        stations,
        order.branchId,
        productCategoryMap.get(item.productId),
      );
      const stationId = saved?.station_id ? String(saved.station_id) : (routed?.id ?? 'unassigned');
      const stationName = stationById.get(stationId)?.name ?? routed?.name ?? 'Общая кухня';
      const status = (saved?.status ? String(saved.status) : 'queued') as KdsItemStatus;
      const startedAtMs = saved?.started_at_ms != null ? Number(saved.started_at_ms) : null;
      const readyAtMs = saved?.ready_at_ms != null ? Number(saved.ready_at_ms) : null;
      const prepSeconds =
        startedAtMs && readyAtMs && readyAtMs >= startedAtMs
          ? Math.round((readyAtMs - startedAtMs) / 1000)
          : null;

      if (status === 'queued') {
        queuedByStation.set(stationId, (queuedByStation.get(stationId) ?? 0) + item.quantity);
      } else if (status === 'cooking') {
        cookingByStation.set(stationId, (cookingByStation.get(stationId) ?? 0) + item.quantity);
      }

      return {
        orderId: order.id,
        lineKey,
        stationId,
        stationName,
        productId: item.productId,
        productName: item.productName,
        quantity: item.quantity,
        status,
        startedAtMs,
        readyAtMs,
        prepSeconds,
        bumpedBy: saved?.bumped_by ? String(saved.bumped_by) : '',
        updatedAt: saved?.updated_at ? String(saved.updated_at) : order.createdAt,
      };
    });
    itemsByOrderId[order.id] = lineRecords;
  }

  // Real telemetry over last 24h completed items scoped by authorized/selected branch
  const sinceMs = Date.now() - 24 * 60 * 60 * 1000;
  const telemetryClauses: string[] = [`k.status = 'ready'`, `COALESCE(k.ready_at_ms, 0) >= $1`];
  const telemetryParams: unknown[] = [sinceMs];
  if (filterBranchId && filterBranchId !== 'all') {
    telemetryParams.push(filterBranchId);
    telemetryClauses.push(`o.branch_id = $${telemetryParams.length}`);
  } else if (allowedBranchIds) {
    telemetryParams.push(allowedBranchIds);
    telemetryClauses.push(`o.branch_id = ANY($${telemetryParams.length}::text[])`);
  }

  const completedRows = await db.query<{
    station_id: string;
    ready_count: string;
    avg_sec: string | null;
  }>(
    `SELECT
       k.station_id,
       COUNT(*)::text AS ready_count,
       AVG(CASE WHEN k.started_at_ms IS NOT NULL AND k.ready_at_ms IS NOT NULL AND k.ready_at_ms >= k.started_at_ms
                THEN (k.ready_at_ms - k.started_at_ms) / 1000.0
                ELSE NULL END)::text AS avg_sec
     FROM order_kds_items k
     INNER JOIN orders o ON o.id = k.order_id
     WHERE ${telemetryClauses.join(' AND ')}
     GROUP BY k.station_id`,
    telemetryParams,
  );
  const completedByStation = new Map(
    completedRows.rows.map((r) => [
      String(r.station_id),
      {
        readyTodayCount: Number(r.ready_count ?? 0),
        avgPrepSeconds: r.avg_sec != null ? Math.round(Number(r.avg_sec)) : null,
      },
    ]),
  );

  const telemetry: KdsStationTelemetry[] = stations
    .filter((s) => s.active)
    .map((s) => {
      const done = completedByStation.get(s.id);
      return {
        stationId: s.id,
        stationName: s.name,
        targetPrepMinutes: s.targetPrepMinutes,
        queuedCount: queuedByStation.get(s.id) ?? 0,
        cookingCount: cookingByStation.get(s.id) ?? 0,
        readyTodayCount: done?.readyTodayCount ?? 0,
        avgPrepSeconds: done?.avgPrepSeconds ?? null,
      };
    });

  return { stations, itemsByOrderId, telemetry };
}

export async function bumpOrderKdsItem(
  db: PgDatabase,
  order: Order,
  lineKey: string,
  nextStatus: KdsItemStatus,
  actorName: string,
  explicitStationId?: string,
): Promise<{
  item: OrderKdsItemRecord;
  allItemsReady: boolean;
  readyCount: number;
  totalCount: number;
}> {
  const [stations, products] = await Promise.all([
    listKitchenStations(db, order.branchId),
    listProducts(db),
  ]);
  const productCategoryMap = new Map(products.map((p) => [p.id, p.categoryId]));
  const stationById = new Map(stations.map((s) => [s.id, s]));

  let matchedIndex = -1;
  order.items.forEach((it, idx) => {
    if (buildOrderLineKey(it, idx) === lineKey) matchedIndex = idx;
  });
  if (matchedIndex === -1) {
    throw new Error('Позиция заказа не найдена для KDS.');
  }

  const orderItem = order.items[matchedIndex];
  const routed = resolveStationForProduct(
    stations,
    order.branchId,
    productCategoryMap.get(orderItem.productId),
  );
  const stationId = explicitStationId || routed?.id || 'unassigned';
  const stationName = stationById.get(stationId)?.name ?? routed?.name ?? 'Общая кухня';

  const nowMs = Date.now();
  const nowStr = formatRuDateTime(new Date(nowMs));

  const existing = await db.queryOne<{ started_at_ms: number | null; ready_at_ms: number | null }>(
    'SELECT started_at_ms, ready_at_ms FROM order_kds_items WHERE order_id = $1 AND line_key = $2',
    [order.id, lineKey],
  );

  let startedAtMs: number | null = existing?.started_at_ms != null ? Number(existing.started_at_ms) : null;
  let readyAtMs: number | null = existing?.ready_at_ms != null ? Number(existing.ready_at_ms) : null;

  if (nextStatus === 'queued') {
    startedAtMs = null;
    readyAtMs = null;
  } else if (nextStatus === 'cooking') {
    startedAtMs = startedAtMs ?? nowMs;
    readyAtMs = null;
  } else if (nextStatus === 'ready') {
    startedAtMs = startedAtMs ?? order.createdAtMs ?? nowMs;
    readyAtMs = nowMs;
  }

  await db.query(
    `INSERT INTO order_kds_items (
       order_id, line_key, station_id, product_id, product_name, quantity, status,
       started_at_ms, ready_at_ms, bumped_by, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     ON CONFLICT (order_id, line_key) DO UPDATE SET
       station_id = EXCLUDED.station_id,
       status = EXCLUDED.status,
       started_at_ms = EXCLUDED.started_at_ms,
       ready_at_ms = EXCLUDED.ready_at_ms,
       bumped_by = EXCLUDED.bumped_by,
       updated_at = EXCLUDED.updated_at`,
    [
      order.id,
      lineKey,
      stationId,
      orderItem.productId,
      orderItem.productName,
      orderItem.quantity,
      nextStatus,
      startedAtMs,
      readyAtMs,
      actorName,
      nowStr,
    ],
  );

  const allSaved = await db.query<{ line_key: string; status: string }>(
    'SELECT line_key, status FROM order_kds_items WHERE order_id = $1',
    [order.id],
  );
  const statusMap = new Map(allSaved.rows.map((r) => [String(r.line_key), String(r.status)]));
  const totalCount = order.items.length;
  const readyCount = order.items.filter((it, idx) => statusMap.get(buildOrderLineKey(it, idx)) === 'ready').length;

  const prepSeconds =
    startedAtMs && readyAtMs && readyAtMs >= startedAtMs ? Math.round((readyAtMs - startedAtMs) / 1000) : null;

  return {
    item: {
      orderId: order.id,
      lineKey,
      stationId,
      stationName,
      productId: orderItem.productId,
      productName: orderItem.productName,
      quantity: orderItem.quantity,
      status: nextStatus,
      startedAtMs,
      readyAtMs,
      prepSeconds,
      bumpedBy: actorName,
      updatedAt: nowStr,
    },
    allItemsReady: totalCount > 0 && readyCount === totalCount,
    readyCount,
    totalCount,
  };
}

// =========================================================================
// ARC-122: BRANCH PORTION STOCK LIMITS & TIMED STOP-LIST AUTO-RESTORE
// =========================================================================

async function syncProductBranchStopFlagTx(
  tx: PgQueryExecutor,
  branchId: string,
  productId: string,
  isSoldOut: boolean,
): Promise<boolean> {
  const prod = await tx.queryOne<{ in_stock: boolean; branch_overrides_json: string }>(
    'SELECT in_stock, branch_overrides_json FROM products WHERE id = $1',
    [productId],
  );
  if (!prod) return false;

  let overrides: { branchId: string; inStock: boolean; localPrice?: number }[] = [];
  try {
    const parsed = JSON.parse(prod.branch_overrides_json || '[]');
    if (Array.isArray(parsed)) overrides = parsed;
  } catch {
    overrides = [];
  }

  const existingIdx = overrides.findIndex((ov) => ov.branchId === branchId);
  const wasInStock = existingIdx >= 0 ? Boolean(overrides[existingIdx].inStock) : Boolean(prod.in_stock);
  const nextInStock = !isSoldOut;

  if (existingIdx >= 0) {
    overrides[existingIdx] = { ...overrides[existingIdx], inStock: nextInStock };
  } else {
    overrides.push({ branchId, inStock: nextInStock });
  }

  await tx.query(
    `UPDATE products
     SET branch_overrides_json = $2,
         revision = COALESCE(revision, 1) + 1
     WHERE id = $1`,
    [productId, JSON.stringify(overrides)],
  );
  return wasInStock !== nextInStock;
}

export async function listBranchStockLimits(
  db: PgDatabase,
  allowedBranchIds: string[] | null,
  filterBranchId?: string,
): Promise<BranchStockLimitRecord[]> {
  const [branches, products, rowsRes] = await Promise.all([
    listBranches(db),
    listProducts(db),
    db.query<Record<string, unknown>>('SELECT * FROM branch_stock_limits ORDER BY updated_at DESC'),
  ]);

  const branchMap = new Map(branches.map((b) => [b.id, b]));
  const productMap = new Map(products.map((p) => [p.id, p]));

  return rowsRes.rows
    .filter((r) => {
      const bId = String(r.branch_id);
      if (allowedBranchIds && !allowedBranchIds.includes(bId)) return false;
      if (filterBranchId && filterBranchId !== 'all' && bId !== filterBranchId) return false;
      return true;
    })
    .map((r) => {
      const branchId = String(r.branch_id);
      const productId = String(r.product_id);
      const product = productMap.get(productId);
      const branch = branchMap.get(branchId);
      const branchOv = product?.branchOverrides?.find((ov) => ov.branchId === branchId);
      const inStock = branchOv ? Boolean(branchOv.inStock) : Boolean(product?.inStock ?? true);
      const autoRestoreAtMs = r.auto_restore_at_ms != null ? Number(r.auto_restore_at_ms) : null;
      return {
        branchId,
        branchName: branch?.name,
        productId,
        productName: product?.name,
        categoryId: product?.categoryId,
        inStock,
        remainingQty: r.remaining_qty != null ? Number(r.remaining_qty) : null,
        lowStockThreshold: Number(r.low_stock_threshold ?? 3),
        autoStopped: Boolean(r.auto_stopped),
        stopReason: String(r.stop_reason ?? ''),
        autoRestoreAtMs,
        autoRestoreAt: autoRestoreAtMs ? formatRuDateTime(new Date(autoRestoreAtMs)) : null,
        updatedBy: String(r.updated_by ?? ''),
        updatedAt: String(r.updated_at ?? ''),
      };
    });
}

export async function upsertBranchStockLimit(
  db: PgDatabase,
  input: {
    branchId: string;
    productId: string;
    remainingQty: number | null;
    lowStockThreshold?: number;
    stopReason?: string;
    autoRestoreMinutes?: number | null;
    autoRestoreAtMs?: number | null;
    forceStop?: boolean;
  },
  actorName: string,
): Promise<BranchStockLimitRecord> {
  const nowMs = Date.now();
  const nowStr = formatRuDateTime(new Date(nowMs));
  const restoreMs =
    input.autoRestoreAtMs !== undefined
      ? input.autoRestoreAtMs
      : input.autoRestoreMinutes != null
        ? nowMs + input.autoRestoreMinutes * 60 * 1000
        : null;

  const shouldStop = Boolean(input.forceStop) || input.remainingQty === 0;
  const autoStopped = !input.forceStop && input.remainingQty === 0;

  await db.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO branch_stock_limits (
         branch_id, product_id, remaining_qty, low_stock_threshold, auto_stopped, stop_reason,
         auto_restore_at_ms, updated_by, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (branch_id, product_id) DO UPDATE SET
         remaining_qty = EXCLUDED.remaining_qty,
         low_stock_threshold = EXCLUDED.low_stock_threshold,
         auto_stopped = EXCLUDED.auto_stopped,
         stop_reason = EXCLUDED.stop_reason,
         auto_restore_at_ms = EXCLUDED.auto_restore_at_ms,
         updated_by = EXCLUDED.updated_by,
         updated_at = EXCLUDED.updated_at`,
      [
        input.branchId,
        input.productId,
        input.remainingQty,
        input.lowStockThreshold ?? 3,
        autoStopped,
        (input.stopReason ?? '').trim(),
        restoreMs,
        actorName,
        nowStr,
      ],
    );
    await syncProductBranchStopFlagTx(tx, input.branchId, input.productId, shouldStop);
  });

  await insertAppLog(
    db,
    'AUDIT',
    'Stock',
    `${actorName} обновил лимит блюда ${input.productId} (${input.branchId}): остаток=${input.remainingQty ?? '∞'}, стоп=${shouldStop ? 'да' : 'нет'}${input.stopReason ? ` (${input.stopReason})` : ''}`,
  );

  const list = await listBranchStockLimits(db, null, input.branchId);
  const found = list.find((item) => item.productId === input.productId);
  if (!found) {
    throw new Error('Не удалось сохранить ограничение по остаткам.');
  }
  return found;
}

export async function deleteBranchStockLimit(
  db: PgDatabase,
  branchId: string,
  productId: string,
  actorName: string,
): Promise<boolean> {
  const deleted = await db.transaction(async (tx) => {
    const row = await tx.queryOne<{ branch_id: string }>(
      'DELETE FROM branch_stock_limits WHERE branch_id = $1 AND product_id = $2 RETURNING branch_id',
      [branchId, productId],
    );
    if (!row) return false;
    await syncProductBranchStopFlagTx(tx, branchId, productId, false);
    return true;
  });
  if (deleted) {
    await insertAppLog(db, 'AUDIT', 'Stock', `${actorName} снял лимит и стоп-лист для ${productId} (${branchId})`);
  }
  return deleted;
}

/**
 * Atomically decrements branch portion stock on new order creation.
 * Automatically places products into branch stop-list when remaining_qty hits 0.
 */
export async function consumeBranchStockForOrder(
  db: PgDatabase,
  order: Pick<Order, 'id' | 'orderNumber' | 'branchId' | 'items' | 'isTest'>,
): Promise<{ autoStoppedProductIds: string[] }> {
  if (order.isTest || order.items.length === 0) return { autoStoppedProductIds: [] };

  const qtyByProduct = new Map<string, number>();
  for (const it of order.items) {
    if (!it.productId) continue;
    qtyByProduct.set(it.productId, (qtyByProduct.get(it.productId) ?? 0) + Math.max(1, it.quantity));
  }

  const autoStoppedProductIds: string[] = [];
  const nowStr = formatRuDateTime();

  await db.transaction(async (tx) => {
    for (const [productId, qty] of qtyByProduct.entries()) {
      const updated = await tx.queryOne<{ remaining_qty: number }>(
        `UPDATE branch_stock_limits
         SET remaining_qty = GREATEST(0, remaining_qty - $3),
             auto_stopped = CASE WHEN GREATEST(0, remaining_qty - $3) = 0 THEN TRUE ELSE auto_stopped END,
             stop_reason = CASE WHEN GREATEST(0, remaining_qty - $3) = 0 AND stop_reason = '' THEN 'Авто-стоп: закончились порции' ELSE stop_reason END,
             updated_by = 'order-auto',
             updated_at = $4
         WHERE branch_id = $1 AND product_id = $2 AND remaining_qty IS NOT NULL
         RETURNING remaining_qty`,
        [order.branchId, productId, qty, nowStr],
      );
      if (updated && Number(updated.remaining_qty) === 0) {
        await syncProductBranchStopFlagTx(tx, order.branchId, productId, true);
        autoStoppedProductIds.push(productId);
      }
    }
  });

  if (autoStoppedProductIds.length > 0) {
    await insertAppLog(
      db,
      'WARN',
      'Stock',
      `Авто-стоп по заказу ${order.orderNumber} (${order.branchId}): блюда [${autoStoppedProductIds.join(', ')}] исчерпали лимит порций`,
    );
  }

  return { autoStoppedProductIds };
}

/**
 * Atomically restores branch portion stock on order cancellation.
 * Re-enables product if it was auto-stopped due to stock depletion.
 */
export async function restoreBranchStockForCancelledOrder(
  db: PgDatabase,
  order: Pick<Order, 'id' | 'orderNumber' | 'branchId' | 'items' | 'isTest'>,
): Promise<{ restoredProductIds: string[] }> {
  if (order.isTest || order.items.length === 0) return { restoredProductIds: [] };

  const qtyByProduct = new Map<string, number>();
  for (const it of order.items) {
    if (!it.productId) continue;
    qtyByProduct.set(it.productId, (qtyByProduct.get(it.productId) ?? 0) + Math.max(1, it.quantity));
  }

  const restoredProductIds: string[] = [];
  const nowStr = formatRuDateTime();

  await db.transaction(async (tx) => {
    for (const [productId, qty] of qtyByProduct.entries()) {
      const cur = await tx.queryOne<{ remaining_qty: number | null; auto_stopped: boolean }>(
        `SELECT remaining_qty, auto_stopped
         FROM branch_stock_limits
         WHERE branch_id = $1 AND product_id = $2`,
        [order.branchId, productId],
      );
      if (!cur || cur.remaining_qty == null) continue;
      // Preserve manual operator force-stops (remaining_qty = 0 with auto_stopped = FALSE)
      if (Number(cur.remaining_qty) === 0 && !cur.auto_stopped) continue;

      const nextQty = Number(cur.remaining_qty) + qty;
      const shouldUnstop = Boolean(cur.auto_stopped) && nextQty > 0;
      await tx.query(
        `UPDATE branch_stock_limits
         SET remaining_qty = $3,
             auto_stopped = CASE WHEN $4 THEN FALSE ELSE auto_stopped END,
             stop_reason = CASE WHEN $4 THEN '' ELSE stop_reason END,
             updated_by = 'cancel-restore',
             updated_at = $5
         WHERE branch_id = $1 AND product_id = $2`,
        [order.branchId, productId, nextQty, shouldUnstop, nowStr],
      );
      if (shouldUnstop) {
        const changed = await syncProductBranchStopFlagTx(tx, order.branchId, productId, false);
        if (changed) restoredProductIds.push(productId);
      }
    }
  });

  return { restoredProductIds };
}

/**
 * Sweeps expired temporary stop-lists (auto_restore_at_ms <= now) and returns them to stock.
 */
export async function sweepExpiredBranchStopLists(
  db: PgDatabase,
  nowMs = Date.now(),
  allowedBranchIds: string[] | null = null,
): Promise<{ restoredCount: number; restored: { branchId: string; productId: string }[] }> {
  const due = allowedBranchIds
    ? await db.query<{ branch_id: string; product_id: string }>(
        `SELECT branch_id, product_id
         FROM branch_stock_limits
         WHERE auto_restore_at_ms IS NOT NULL
           AND auto_restore_at_ms <= $1
           AND branch_id = ANY($2::text[])`,
        [nowMs, allowedBranchIds],
      )
    : await db.query<{ branch_id: string; product_id: string }>(
        `SELECT branch_id, product_id
         FROM branch_stock_limits
         WHERE auto_restore_at_ms IS NOT NULL AND auto_restore_at_ms <= $1`,
        [nowMs],
      );
  if (due.rows.length === 0) {
    return { restoredCount: 0, restored: [] };
  }

  const nowStr = formatRuDateTime(new Date(nowMs));
  const restored: { branchId: string; productId: string }[] = [];

  await db.transaction(async (tx) => {
    for (const row of due.rows) {
      const branchId = String(row.branch_id);
      const productId = String(row.product_id);
      await tx.query(
        `UPDATE branch_stock_limits
         SET remaining_qty = CASE WHEN remaining_qty = 0 THEN NULL ELSE remaining_qty END,
             auto_stopped = FALSE,
             stop_reason = '',
             auto_restore_at_ms = NULL,
             updated_by = 'auto-restore',
             updated_at = $3
         WHERE branch_id = $1 AND product_id = $2`,
        [branchId, productId, nowStr],
      );
      await syncProductBranchStopFlagTx(tx, branchId, productId, false);
      restored.push({ branchId, productId });
    }
  });

  if (restored.length > 0) {
    await insertAppLog(
      db,
      'INFO',
      'Stock',
      `Авто-возврат стоп-листа по таймеру: восстановлено позиций — ${restored.length}`,
    );
  }

  return { restoredCount: restored.length, restored };
}

// =========================================================================
// ARC-123: BRANCH CASH SHIFTS & X/Z-REPORT RECONCILIATION
// =========================================================================

async function computeShiftFinancials(
  db: PgQueryExecutor,
  shiftRow: {
    id: string;
    branch_id: string;
    opening_float: string | number;
    opened_at_ms: string | number;
    closed_at_ms?: string | number | null;
  },
): Promise<{
  ordersCount: number;
  cashSales: number;
  cardCourierSales: number;
  onlineSales: number;
  refundsTotal: number;
  payInTotal: number;
  payOutTotal: number;
  expectedCash: number;
  movements: CashShiftMovementRecord[];
}> {
  const fromMs = Number(shiftRow.opened_at_ms);
  const toMs = shiftRow.closed_at_ms != null ? Number(shiftRow.closed_at_ms) : Date.now() + 60_000;

  const [ordersRes, movementsRes] = await Promise.all([
    db.query<{
      payment_method: string;
      status: string;
      total: string | number;
      refunded_amount: string | number;
    }>(
      `SELECT payment_method, status, total, COALESCE(refunded_amount, 0) AS refunded_amount
       FROM orders
       WHERE branch_id = $1
         AND COALESCE(is_test, FALSE) = FALSE
         AND status <> 'CANCELLED'
         AND created_at_ms >= $2
         AND created_at_ms <= $3`,
      [shiftRow.branch_id, fromMs, toMs],
    ),
    db.query<Record<string, unknown>>(
      `SELECT * FROM cash_shift_movements
       WHERE shift_id = $1
       ORDER BY created_at_ms DESC`,
      [shiftRow.id],
    ),
  ]);

  let ordersCount = 0;
  let cashSales = 0;
  let cardCourierSales = 0;
  let onlineSales = 0;
  let cashRefunds = 0;
  let refundsTotal = 0;

  for (const row of ordersRes.rows) {
    const total = Number(row.total ?? 0);
    const ref = Number(row.refunded_amount ?? 0);
    ordersCount += 1;
    refundsTotal += ref;
    if (row.payment_method === 'cash') {
      cashSales += total;
      cashRefunds += ref;
    } else if (row.payment_method === 'card_courier' || row.payment_method === 'transfer') {
      cardCourierSales += total;
    } else {
      onlineSales += total;
    }
  }

  const movements = movementsRes.rows.map(mapMovementRow);
  const payInTotal = movements
    .filter((m) => m.type === 'pay_in')
    .reduce((sum, m) => sum + m.amount, 0);
  const payOutTotal = movements
    .filter((m) => m.type === 'pay_out')
    .reduce((sum, m) => sum + m.amount, 0);

  const openingFloat = Number(shiftRow.opening_float ?? 0);
  const expectedCash = Math.round((openingFloat + cashSales + payInTotal - payOutTotal - cashRefunds) * 100) / 100;

  return {
    ordersCount,
    cashSales: Math.round(cashSales * 100) / 100,
    cardCourierSales: Math.round(cardCourierSales * 100) / 100,
    onlineSales: Math.round(onlineSales * 100) / 100,
    refundsTotal: Math.round(refundsTotal * 100) / 100,
    payInTotal: Math.round(payInTotal * 100) / 100,
    payOutTotal: Math.round(payOutTotal * 100) / 100,
    expectedCash,
    movements,
  };
}

async function hydrateCashShift(
  db: PgQueryExecutor,
  r: Record<string, unknown>,
  branchNameMap: Map<string, string>,
): Promise<CashShiftRecord> {
  const status = String(r.status) as 'open' | 'closed';
  const branchId = String(r.branch_id);

  if (status === 'open') {
    const live = await computeShiftFinancials(db, {
      id: String(r.id),
      branch_id: branchId,
      opening_float: Number(r.opening_float ?? 0),
      opened_at_ms: Number(r.opened_at_ms ?? 0),
    });
    return {
      id: String(r.id),
      branchId,
      branchName: branchNameMap.get(branchId),
      status: 'open',
      openingFloat: Number(r.opening_float ?? 0),
      expectedCash: live.expectedCash,
      actualCash: null,
      discrepancy: null,
      ordersCount: live.ordersCount,
      cashSales: live.cashSales,
      cardCourierSales: live.cardCourierSales,
      onlineSales: live.onlineSales,
      refundsTotal: live.refundsTotal,
      payInTotal: live.payInTotal,
      payOutTotal: live.payOutTotal,
      openedBy: String(r.opened_by ?? ''),
      openedAt: String(r.opened_at ?? ''),
      openedAtMs: Number(r.opened_at_ms ?? 0),
      closedBy: null,
      closedAt: null,
      closedAtMs: null,
      note: String(r.note ?? ''),
      movements: live.movements,
    };
  }

  const movementsRes = await db.query<Record<string, unknown>>(
    'SELECT * FROM cash_shift_movements WHERE shift_id = $1 ORDER BY created_at_ms DESC',
    [String(r.id)],
  );

  return {
    id: String(r.id),
    branchId,
    branchName: branchNameMap.get(branchId),
    status: 'closed',
    openingFloat: Number(r.opening_float ?? 0),
    expectedCash: Number(r.expected_cash ?? 0),
    actualCash: r.actual_cash != null ? Number(r.actual_cash) : null,
    discrepancy: r.discrepancy != null ? Number(r.discrepancy) : null,
    ordersCount: Number(r.orders_count ?? 0),
    cashSales: Number(r.cash_sales ?? 0),
    cardCourierSales: Number(r.card_courier_sales ?? 0),
    onlineSales: Number(r.online_sales ?? 0),
    refundsTotal: Number(r.refunds_total ?? 0),
    payInTotal: Number(r.pay_in_total ?? 0),
    payOutTotal: Number(r.pay_out_total ?? 0),
    openedBy: String(r.opened_by ?? ''),
    openedAt: String(r.opened_at ?? ''),
    openedAtMs: Number(r.opened_at_ms ?? 0),
    closedBy: r.closed_by ? String(r.closed_by) : null,
    closedAt: r.closed_at ? String(r.closed_at) : null,
    closedAtMs: r.closed_at_ms != null ? Number(r.closed_at_ms) : null,
    note: String(r.note ?? ''),
    movements: movementsRes.rows.map(mapMovementRow),
  };
}

export async function listCashShifts(
  db: PgDatabase,
  allowedBranchIds: string[] | null,
  filterBranchId?: string,
  limit = 40,
): Promise<CashShiftRecord[]> {
  const safeLimit = Math.min(100, Math.max(5, Math.round(limit)));
  const [branches, rowsRes] = await Promise.all([
    listBranches(db),
    db.query<Record<string, unknown>>(
      `SELECT * FROM cash_shifts
       ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, opened_at_ms DESC
       LIMIT $1`,
      [safeLimit],
    ),
  ]);
  const branchNameMap = new Map(branches.map((b) => [b.id, b.name]));

  const scoped = rowsRes.rows.filter((r) => {
    const bId = String(r.branch_id);
    if (allowedBranchIds && !allowedBranchIds.includes(bId)) return false;
    if (filterBranchId && filterBranchId !== 'all' && bId !== filterBranchId) return false;
    return true;
  });

  const hydrated: CashShiftRecord[] = [];
  for (const row of scoped) {
    hydrated.push(await hydrateCashShift(db, row, branchNameMap));
  }
  return hydrated;
}

export async function getCashShiftById(
  db: PgDatabase,
  shiftId: string,
): Promise<CashShiftRecord | null> {
  const [branches, row] = await Promise.all([
    listBranches(db),
    db.queryOne<Record<string, unknown>>('SELECT * FROM cash_shifts WHERE id = $1', [shiftId]),
  ]);
  if (!row) return null;
  const branchNameMap = new Map(branches.map((b) => [b.id, b.name]));
  return hydrateCashShift(db, row, branchNameMap);
}

export async function openCashShift(
  db: PgDatabase,
  input: {
    branchId: string;
    openingFloat: number;
    note?: string;
  },
  actorName: string,
): Promise<
  | { ok: true; shift: CashShiftRecord }
  | { ok: false; status: number; code: string; message: string }
> {
  const existingOpen = await db.queryOne<{ id: string }>(
    `SELECT id FROM cash_shifts WHERE branch_id = $1 AND status = 'open'`,
    [input.branchId],
  );
  if (existingOpen) {
    return {
      ok: false,
      status: 409,
      code: 'SHIFT_ALREADY_OPEN',
      message: 'В этом филиале уже открыта кассовая смена. Сначала закройте текущую смену (Z-отчёт).',
    };
  }

  const id = `shift-${crypto.randomUUID().slice(0, 10)}`;
  const nowMs = Date.now();
  const nowStr = formatRuDateTime(new Date(nowMs));
  const openingFloat = Math.round(Math.max(0, input.openingFloat) * 100) / 100;

  try {
    await db.query(
      `INSERT INTO cash_shifts (
         id, branch_id, status, opening_float, expected_cash,
         opened_by, opened_at, opened_at_ms, note
       ) VALUES ($1,$2,'open',$3,$3,$4,$5,$6,$7)`,
      [id, input.branchId, openingFloat, actorName, nowStr, nowMs, (input.note ?? '').trim()],
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/unique|duplicate|uq_cash_shifts_open_branch/i.test(msg)) {
      return {
        ok: false,
        status: 409,
        code: 'SHIFT_ALREADY_OPEN',
        message: 'В этом филиале уже открыта кассовая смена.',
      };
    }
    throw err;
  }

  await insertAppLog(
    db,
    'AUDIT',
    'CashShift',
    `${actorName} открыл кассовую смену ${id} (${input.branchId}), разменный фонд: ${openingFloat.toLocaleString('ru-RU')} ₽`,
  );

  const shift = await getCashShiftById(db, id);
  return { ok: true, shift: shift! };
}

export async function addCashShiftMovement(
  db: PgDatabase,
  shiftId: string,
  input: {
    type: CashShiftMovementType;
    amount: number;
    reason: string;
  },
  actorName: string,
): Promise<
  | { ok: true; shift: CashShiftRecord; movement: CashShiftMovementRecord }
  | { ok: false; status: number; code: string; message: string }
> {
  const row = await db.queryOne<{ id: string; branch_id: string; status: string }>(
    'SELECT id, branch_id, status FROM cash_shifts WHERE id = $1',
    [shiftId],
  );
  if (!row) {
    return { ok: false, status: 404, code: 'SHIFT_NOT_FOUND', message: 'Кассовая смена не найдена.' };
  }
  if (row.status !== 'open') {
    return {
      ok: false,
      status: 409,
      code: 'SHIFT_ALREADY_CLOSED',
      message: 'Нельзя вносить кассовые операции в закрытую смену.',
    };
  }

  const id = `cmov-${crypto.randomUUID().slice(0, 10)}`;
  const nowMs = Date.now();
  const nowStr = formatRuDateTime(new Date(nowMs));
  const amount = Math.round(input.amount * 100) / 100;

  const inserted = await db.queryOne<Record<string, unknown>>(
    `INSERT INTO cash_shift_movements (
       id, shift_id, branch_id, type, amount, reason, actor_name, created_at, created_at_ms
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING *`,
    [id, shiftId, row.branch_id, input.type, amount, input.reason.trim(), actorName, nowStr, nowMs],
  );

  await insertAppLog(
    db,
    'AUDIT',
    'CashShift',
    `${actorName} оформил ${input.type === 'pay_in' ? 'внесение' : 'выдачу/инкассацию'} ${amount.toLocaleString('ru-RU')} ₽ по смене ${shiftId}: ${input.reason.trim()}`,
  );

  const shift = await getCashShiftById(db, shiftId);
  return { ok: true, shift: shift!, movement: mapMovementRow(inserted!) };
}

export async function closeCashShift(
  db: PgDatabase,
  shiftId: string,
  input: {
    actualCash: number;
    note?: string;
  },
  actorName: string,
): Promise<
  | { ok: true; shift: CashShiftRecord }
  | { ok: false; status: number; code: string; message: string }
> {
  const result = await db.transaction(async (tx) => {
    const row = await tx.queryOne<{
      id: string;
      branch_id: string;
      status: string;
      opening_float: string | number;
      opened_at_ms: string | number;
      note: string;
    }>('SELECT id, branch_id, status, opening_float, opened_at_ms, note FROM cash_shifts WHERE id = $1', [shiftId]);

    if (!row) {
      return { ok: false as const, status: 404, code: 'SHIFT_NOT_FOUND', message: 'Кассовая смена не найдена.' };
    }
    if (row.status !== 'open') {
      return { ok: false as const, status: 409, code: 'SHIFT_ALREADY_CLOSED', message: 'Смена уже закрыта.' };
    }

    const nowMs = Date.now();
    const nowStr = formatRuDateTime(new Date(nowMs));
    const fin = await computeShiftFinancials(tx, {
      id: row.id,
      branch_id: row.branch_id,
      opening_float: row.opening_float,
      opened_at_ms: row.opened_at_ms,
      closed_at_ms: nowMs,
    });

    const actualCash = Math.round(Math.max(0, input.actualCash) * 100) / 100;
    const discrepancy = Math.round((actualCash - fin.expectedCash) * 100) / 100;
    const mergedNote = input.note?.trim()
      ? row.note
        ? `${row.note} | Z-отчёт: ${input.note.trim()}`
        : input.note.trim()
      : row.note;

    const closed = await tx.queryOne<{ id: string }>(
      `UPDATE cash_shifts
       SET status = 'closed',
           expected_cash = $2,
           actual_cash = $3,
           discrepancy = $4,
           orders_count = $5,
           cash_sales = $6,
           card_courier_sales = $7,
           online_sales = $8,
           refunds_total = $9,
           pay_in_total = $10,
           pay_out_total = $11,
           closed_by = $12,
           closed_at = $13,
           closed_at_ms = $14,
           note = $15
       WHERE id = $1 AND status = 'open'
       RETURNING id`,
      [
        shiftId,
        fin.expectedCash,
        actualCash,
        discrepancy,
        fin.ordersCount,
        fin.cashSales,
        fin.cardCourierSales,
        fin.onlineSales,
        fin.refundsTotal,
        fin.payInTotal,
        fin.payOutTotal,
        actorName,
        nowStr,
        nowMs,
        mergedNote,
      ],
    );

    if (!closed) {
      return { ok: false as const, status: 409, code: 'SHIFT_ALREADY_CLOSED', message: 'Смена уже закрыта.' };
    }

    return { ok: true as const, branchId: row.branch_id, expectedCash: fin.expectedCash, actualCash, discrepancy };
  });

  if (!result.ok) return result;

  await insertAppLog(
    db,
    result.discrepancy !== 0 ? 'WARN' : 'AUDIT',
    'CashShift',
    `${actorName} закрыл кассовую смену ${shiftId} (${result.branchId}): ожидалось ${result.expectedCash.toLocaleString('ru-RU')} ₽, фактически ${result.actualCash.toLocaleString('ru-RU')} ₽, расхождение ${result.discrepancy >= 0 ? '+' : ''}${result.discrepancy.toLocaleString('ru-RU')} ₽`,
  );

  const shift = await getCashShiftById(db, shiftId);
  return { ok: true, shift: shift! };
}
