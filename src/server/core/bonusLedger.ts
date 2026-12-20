import crypto from 'node:crypto';
import type {
  BonusLedgerEntryRecord,
  BonusLedgerEntryType,
  BonusLotRecord,
  BonusLotStatus,
  BonusMassAdjustPreviewItem,
  BonusMassAdjustResult,
  BonusProgramConfig,
  BonusReconciliationDiscrepancy,
  BonusReconciliationReport,
  BonusTier,
  BonusTransactionType,
  LoyaltyTierOverrideRecord,
  LoyaltyTierSimulationResult,
  Order,
  OrderSourceChannel,
  Product,
  RfmSegment,
} from '../../types/domain.ts';
import type { PgDatabase, PgQueryExecutor } from '../pg/client.ts';

function formatShortRuDate(date = new Date()): string {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${dd}.${mm} ${hh}:${min}`;
}

export function normalizeBonusProgramConfig(
  raw?: Partial<BonusProgramConfig> | null,
): BonusProgramConfig {
  const baseTiers: BonusTier[] = Array.isArray(raw?.tiers) && raw.tiers.length > 0
    ? raw.tiers.map((t, idx) => ({
        id: String(t.id || `tier-${idx + 1}`),
        name: String(t.name || `Уровень ${idx + 1}`),
        minSpentTotal: Math.max(0, Math.round(Number(t.minSpentTotal ?? 0))),
        cashbackPercent: Math.max(0, Math.min(50, Number(t.cashbackPercent ?? 3))),
        icon: t.icon ? String(t.icon) : undefined,
        color: t.color ? String(t.color) : undefined,
        minPaidOrders: t.minPaidOrders !== undefined ? Math.max(0, Math.round(Number(t.minPaidOrders))) : undefined,
        periodDays: t.periodDays !== undefined ? Math.max(0, Math.round(Number(t.periodDays))) : undefined,
        graceDays: t.graceDays !== undefined ? Math.max(0, Math.round(Number(t.graceDays))) : 30,
        allowDowngrade: Boolean(t.allowDowngrade),
      }))
    : [
        { id: 'tier-1', name: 'Бронза', minSpentTotal: 0, cashbackPercent: 3, color: '#B45309', minPaidOrders: 0, graceDays: 30, allowDowngrade: false },
        { id: 'tier-2', name: 'Серебро', minSpentTotal: 5000, cashbackPercent: 5, color: '#475569', minPaidOrders: 3, graceDays: 30, allowDowngrade: false },
        { id: 'tier-3', name: 'Золото', minSpentTotal: 15000, cashbackPercent: 8, color: '#D97706', minPaidOrders: 8, graceDays: 45, allowDowngrade: false },
      ];

  return {
    enabled: raw?.enabled ?? true,
    accrueOnStatus: 'DELIVERED',
    maxPayPercent: Math.max(0, Math.min(100, Math.round(Number(raw?.maxPayPercent ?? 30)))),
    welcomePoints: Math.max(0, Math.round(Number(raw?.welcomePoints ?? 200))),
    birthdayPoints: Math.max(0, Math.round(Number(raw?.birthdayPoints ?? 500))),
    expirationDays: Math.max(0, Math.round(Number(raw?.expirationDays ?? 90))),
    notifyBeforeExpirationDays: Math.max(0, Math.round(Number(raw?.notifyBeforeExpirationDays ?? 7))),
    excludedCategoryIds: Array.isArray(raw?.excludedCategoryIds)
      ? raw.excludedCategoryIds.map(String)
      : [],
    excludedProductIds: Array.isArray(raw?.excludedProductIds)
      ? raw.excludedProductIds.map(String)
      : [],
    expirationMode: raw?.expirationMode ?? (Number(raw?.expirationDays ?? 90) > 0 ? 'fixed_days' : 'never'),
    delayedAccrualHours: Math.max(0, Math.min(168, Math.round(Number(raw?.delayedAccrualHours ?? 0)))),
    allowSpendingWithPromos: raw?.allowSpendingWithPromos ?? true,
    allowSpendingOnDelivery: raw?.allowSpendingOnDelivery ?? false,
    insufficientReversalPolicy: raw?.insufficientReversalPolicy ?? 'clamp_zero',
    cashbackOverrides: Array.isArray(raw?.cashbackOverrides) ? raw.cashbackOverrides : [],
    tiers: baseTiers.sort((a, b) => a.minSpentTotal - b.minSpentTotal),
  };
}

function mapLotRow(r: Record<string, unknown>): BonusLotRecord {
  const remaining = Number(r.remaining_amount ?? 0);
  const held = Number(r.held_amount ?? 0);
  const expMs = r.expires_at_ms !== null && r.expires_at_ms !== undefined ? Number(r.expires_at_ms) : null;
  return {
    id: String(r.id),
    customerId: String(r.customer_id),
    sourceType: String(r.source_type),
    sourceRef: r.source_ref ? String(r.source_ref) : undefined,
    originalAmount: Number(r.original_amount ?? 0),
    remainingAmount: remaining,
    heldAmount: held,
    availableAmount: Math.max(0, remaining - held),
    expiresAt: expMs ? new Date(expMs).toISOString() : null,
    expiresAtMs: expMs,
    status: String(r.status) as BonusLotStatus,
    createdAt: String(r.created_at),
    createdAtMs: Number(r.created_at_ms),
    updatedAtMs: Number(r.updated_at_ms),
  };
}

function mapLedgerRow(r: Record<string, unknown>): BonusLedgerEntryRecord {
  let meta: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(String(r.meta_json ?? '{}'));
    if (parsed && typeof parsed === 'object') meta = parsed as Record<string, unknown>;
  } catch {
    meta = {};
  }
  return {
    id: String(r.id),
    customerId: String(r.customer_id),
    customerName: r.customer_name ? String(r.customer_name) : undefined,
    lotId: r.lot_id ? String(r.lot_id) : undefined,
    orderId: r.order_id ? String(r.order_id) : undefined,
    orderNumber: r.order_number ? String(r.order_number) : undefined,
    refundOperationId: r.refund_operation_id ? String(r.refund_operation_id) : undefined,
    entryType: String(r.entry_type) as BonusLedgerEntryType,
    amount: Number(r.amount ?? 0),
    balanceAfter: Number(r.balance_after ?? 0),
    idempotencyKey: String(r.idempotency_key),
    reason: String(r.reason ?? ''),
    actorName: String(r.actor_name ?? 'system'),
    meta,
    createdAt: String(r.created_at),
    createdAtMs: Number(r.created_at_ms),
  };
}

function mapTierOverrideRow(r: Record<string, unknown>): LoyaltyTierOverrideRecord {
  return {
    id: String(r.id),
    customerId: String(r.customer_id),
    tierName: String(r.tier_name),
    reason: String(r.reason ?? ''),
    actorName: String(r.actor_name ?? ''),
    expiresAtMs:
      r.expires_at_ms !== null && r.expires_at_ms !== undefined ? Number(r.expires_at_ms) : null,
    active: Boolean(r.active),
    createdAt: String(r.created_at),
    createdAtMs: Number(r.created_at_ms),
  };
}

async function mirrorLegacyBonusTransactionTx(
  tx: PgQueryExecutor,
  input: {
    customerId: string;
    orderId?: string | null;
    orderNumber?: string | null;
    type: BonusTransactionType;
    amount: number;
    balanceAfter: number;
    reason: string;
    actorName: string;
  },
): Promise<string> {
  const id = `btx-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date();
  await tx.query(
    `INSERT INTO bonus_transactions (
      id, customer_id, order_id, order_number, type, amount, balance_after, reason, actor_name, created_at, created_at_ms
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      id,
      input.customerId,
      input.orderId ?? null,
      input.orderNumber ?? null,
      input.type,
      input.amount,
      input.balanceAfter,
      input.reason,
      input.actorName,
      formatShortRuDate(now),
      now.getTime(),
    ],
  );
  return id;
}

/**
 * Ensures any legacy / seeded customer who already has `customers.bonus_balance > 0`
 * without rows in `bonus_lots` gets an opening migration lot atomically before any operation.
 */
export async function ensureCustomerOpeningLotTx(
  tx: PgQueryExecutor,
  customerId: string,
): Promise<{ available: number; held: number }> {
  const cust = await tx.queryOne<{ bonus_balance: number; bonus_held: number }>(
    'SELECT bonus_balance, COALESCE(bonus_held, 0) AS bonus_held FROM customers WHERE id = $1 FOR UPDATE',
    [customerId],
  );
  if (!cust) {
    return { available: 0, held: 0 };
  }

  const lotCountRow = await tx.queryOne<{ cnt: string | number }>(
    'SELECT COUNT(*) AS cnt FROM bonus_lots WHERE customer_id = $1',
    [customerId],
  );
  const existingLots = Number(lotCountRow?.cnt ?? 0);
  const currentBalance = Math.max(0, Math.round(Number(cust.bonus_balance ?? 0)));

  if (existingLots === 0 && currentBalance > 0) {
    const now = new Date();
    const nowMs = now.getTime();
    const lotId = `blot-open-${customerId.slice(0, 12)}-${crypto.randomUUID().slice(0, 6)}`;
    const idemKey = `migration_opening:${customerId}`;
    const existingLedger = await tx.queryOne<{ id: string }>(
      'SELECT id FROM bonus_ledger_entries WHERE idempotency_key = $1',
      [idemKey],
    );
    if (!existingLedger) {
      await tx.query(
        `INSERT INTO bonus_lots (
          id, customer_id, source_type, source_ref, original_amount, remaining_amount, held_amount,
          expires_at_ms, status, created_at, created_at_ms, updated_at_ms
        ) VALUES ($1,$2,'migration_opening',$3,$4,$4,0,NULL,'active',$5,$6,$6)`,
        [lotId, customerId, customerId, currentBalance, formatShortRuDate(now), nowMs],
      );
      await tx.query(
        `INSERT INTO bonus_ledger_entries (
          id, customer_id, lot_id, entry_type, amount, balance_after, idempotency_key,
          reason, actor_name, meta_json, created_at, created_at_ms
        ) VALUES ($1,$2,$3,'migration_opening',$4,$4,$5,$6,'Система','{}',$7,$8)`,
        [
          `bled-${crypto.randomUUID().slice(0, 10)}`,
          customerId,
          lotId,
          currentBalance,
          idemKey,
          'Начальный остаток при переводе на неизменяемый Bonus Ledger',
          formatShortRuDate(now),
          nowMs,
        ],
      );
    }
  }

  return recomputeCustomerBonusProjectionTx(tx, customerId);
}

/**
 * Single authoritative projection writer: `customers.bonus_balance` = SUM(active lots remaining - held),
 * `customers.bonus_held` = SUM(active lots held).
 */
export async function recomputeCustomerBonusProjectionTx(
  tx: PgQueryExecutor,
  customerId: string,
): Promise<{ available: number; held: number }> {
  const agg = await tx.queryOne<{ avail: string | number; held: string | number }>(
    `SELECT
       COALESCE(SUM(GREATEST(remaining_amount - held_amount, 0)), 0) AS avail,
       COALESCE(SUM(held_amount), 0) AS held
     FROM bonus_lots
     WHERE customer_id = $1 AND status = 'active'`,
    [customerId],
  );
  const available = Math.max(0, Math.round(Number(agg?.avail ?? 0)));
  const held = Math.max(0, Math.round(Number(agg?.held ?? 0)));
  await tx.query(
    'UPDATE customers SET bonus_balance = $1, bonus_held = $2, revision = revision + 1 WHERE id = $3',
    [available, held, customerId],
  );
  return { available, held };
}

export function computeLotExpirationMs(
  program: BonusProgramConfig,
  nowMs = Date.now(),
  overrideDays?: number | null,
): number | null {
  if (overrideDays === null) return null;
  if (overrideDays !== undefined) {
    return overrideDays > 0 ? nowMs + overrideDays * 24 * 60 * 60 * 1000 : null;
  }
  const mode = program.expirationMode ?? 'fixed_days';
  if (mode === 'never' || program.expirationDays <= 0) return null;
  return nowMs + program.expirationDays * 24 * 60 * 60 * 1000;
}

/**
 * Credits a new immutable bonus lot and writes an idempotent ledger entry.
 */
export async function creditBonusLotTx(
  tx: PgQueryExecutor,
  input: {
    customerId: string;
    amount: number;
    entryType: Extract<BonusLedgerEntryType, 'earn' | 'refund_restore' | 'manual_adjust' | 'migration_opening'>;
    sourceType: string;
    sourceRef?: string;
    orderId?: string | null;
    orderNumber?: string | null;
    refundOperationId?: string | null;
    idempotencyKey: string;
    reason: string;
    actorName: string;
    expiresAtMs?: number | null;
    legacyTxType?: BonusTransactionType;
    meta?: Record<string, unknown>;
  },
): Promise<{
  created: boolean;
  lot: BonusLotRecord | null;
  entry: BonusLedgerEntryRecord | null;
  availableBalance: number;
  heldBalance: number;
}> {
  const cleanAmount = Math.round(input.amount);
  if (cleanAmount <= 0) {
    const proj = await ensureCustomerOpeningLotTx(tx, input.customerId);
    return {
      created: false,
      lot: null,
      entry: null,
      availableBalance: proj.available,
      heldBalance: proj.held,
    };
  }

  await ensureCustomerOpeningLotTx(tx, input.customerId);

  const existing = await tx.queryOne<Record<string, unknown>>(
    'SELECT * FROM bonus_ledger_entries WHERE idempotency_key = $1',
    [input.idempotencyKey],
  );
  if (existing) {
    const proj = await recomputeCustomerBonusProjectionTx(tx, input.customerId);
    return {
      created: false,
      lot: null,
      entry: mapLedgerRow(existing),
      availableBalance: proj.available,
      heldBalance: proj.held,
    };
  }

  const now = new Date();
  const nowMs = now.getTime();
  const createdAt = formatShortRuDate(now);
  const lotId = `blot-${crypto.randomUUID().slice(0, 10)}`;
  const entryId = `bled-${crypto.randomUUID().slice(0, 10)}`;

  await tx.query(
    `INSERT INTO bonus_lots (
      id, customer_id, source_type, source_ref, original_amount, remaining_amount, held_amount,
      expires_at_ms, status, created_at, created_at_ms, updated_at_ms
    ) VALUES ($1,$2,$3,$4,$5,$5,0,$6,'active',$7,$8,$8)`,
    [
      lotId,
      input.customerId,
      input.sourceType,
      input.sourceRef ?? input.orderId ?? null,
      cleanAmount,
      input.expiresAtMs ?? null,
      createdAt,
      nowMs,
    ],
  );

  const proj = await recomputeCustomerBonusProjectionTx(tx, input.customerId);

  await tx.query(
    `INSERT INTO bonus_ledger_entries (
      id, customer_id, lot_id, order_id, order_number, refund_operation_id,
      entry_type, amount, balance_after, idempotency_key, reason, actor_name,
      meta_json, created_at, created_at_ms
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    [
      entryId,
      input.customerId,
      lotId,
      input.orderId ?? null,
      input.orderNumber ?? null,
      input.refundOperationId ?? null,
      input.entryType,
      cleanAmount,
      proj.available,
      input.idempotencyKey,
      input.reason,
      input.actorName,
      JSON.stringify(input.meta ?? {}),
      createdAt,
      nowMs,
    ],
  );

  if (input.legacyTxType) {
    await mirrorLegacyBonusTransactionTx(tx, {
      customerId: input.customerId,
      orderId: input.orderId,
      orderNumber: input.orderNumber,
      type: input.legacyTxType,
      amount: cleanAmount,
      balanceAfter: proj.available,
      reason: input.reason,
      actorName: input.actorName,
    });
  }

  const lotRow = await tx.queryOne<Record<string, unknown>>('SELECT * FROM bonus_lots WHERE id = $1', [lotId]);
  const entryRow = await tx.queryOne<Record<string, unknown>>('SELECT * FROM bonus_ledger_entries WHERE id = $1', [entryId]);

  return {
    created: true,
    lot: lotRow ? mapLotRow(lotRow) : null,
    entry: entryRow ? mapLedgerRow(entryRow) : null,
    availableBalance: proj.available,
    heldBalance: proj.held,
  };
}

/**
 * Atomically reserves (holds) bonus points across active FIFO lots (earliest expiration first)
 * inside a PostgreSQL transaction using FOR UPDATE row locks.
 * Guarantees two concurrent checkouts by the same guest CANNOT overspend the same balance!
 */
export async function holdBonusForOrderTx(
  tx: PgQueryExecutor,
  input: {
    customerId: string;
    orderId: string;
    orderNumber: string;
    amount: number;
    actorName: string;
    reason?: string;
  },
): Promise<{
  availableBalance: number;
  heldBalance: number;
  allocations: { lotId: string; amount: number }[];
}> {
  const requested = Math.round(input.amount);
  if (requested <= 0) {
    const proj = await ensureCustomerOpeningLotTx(tx, input.customerId);
    return { availableBalance: proj.available, heldBalance: proj.held, allocations: [] };
  }

  await ensureCustomerOpeningLotTx(tx, input.customerId);

  const idemKey = `hold:${input.orderId}`;
  const existing = await tx.queryOne<Record<string, unknown>>(
    'SELECT * FROM bonus_ledger_entries WHERE idempotency_key = $1',
    [idemKey],
  );
  if (existing) {
    const proj = await recomputeCustomerBonusProjectionTx(tx, input.customerId);
    let allocs: { lotId: string; amount: number }[] = [];
    try {
      const parsed = JSON.parse(String(existing.meta_json ?? '{}')) as { allocations?: { lotId: string; amount: number }[] };
      if (Array.isArray(parsed.allocations)) allocs = parsed.allocations;
    } catch {
      allocs = [];
    }
    return { availableBalance: proj.available, heldBalance: proj.held, allocations: allocs };
  }

  const nowMs = Date.now();
  // Lock active, non-expired lots in strict FIFO order (earliest expiry first, then earliest created)
  const lotsRes = await tx.query<Record<string, unknown>>(
    `SELECT * FROM bonus_lots
     WHERE customer_id = $1
       AND status = 'active'
       AND (expires_at_ms IS NULL OR expires_at_ms > $2)
       AND (remaining_amount - held_amount) > 0
     ORDER BY expires_at_ms ASC NULLS LAST, created_at_ms ASC
     FOR UPDATE`,
    [input.customerId, nowMs],
  );

  let totalAvailable = 0;
  for (const row of lotsRes.rows) {
    totalAvailable += Math.max(0, Number(row.remaining_amount) - Number(row.held_amount));
  }

  if (totalAvailable < requested) {
    throw new Error(`INSUFFICIENT_BONUS_BALANCE:${totalAvailable}`);
  }

  let left = requested;
  const allocations: { lotId: string; amount: number }[] = [];

  for (const row of lotsRes.rows) {
    if (left <= 0) break;
    const lotId = String(row.id);
    const avail = Math.max(0, Number(row.remaining_amount) - Number(row.held_amount));
    if (avail <= 0) continue;
    const take = Math.min(left, avail);
    await tx.query(
      'UPDATE bonus_lots SET held_amount = held_amount + $1, updated_at_ms = $2 WHERE id = $3',
      [take, nowMs, lotId],
    );
    allocations.push({ lotId, amount: take });
    left -= take;
  }

  const proj = await recomputeCustomerBonusProjectionTx(tx, input.customerId);
  const now = new Date(nowMs);
  const createdAt = formatShortRuDate(now);
  const reason = input.reason || `Резерв бонусов на оплату заказа ${input.orderNumber}`;

  await tx.query(
    `INSERT INTO bonus_ledger_entries (
      id, customer_id, lot_id, order_id, order_number,
      entry_type, amount, balance_after, idempotency_key, reason, actor_name,
      meta_json, created_at, created_at_ms
    ) VALUES ($1,$2,$3,$4,$5,'hold',$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      `bled-${crypto.randomUUID().slice(0, 10)}`,
      input.customerId,
      allocations[0]?.lotId ?? null,
      input.orderId,
      input.orderNumber,
      -requested,
      proj.available,
      idemKey,
      reason,
      input.actorName,
      JSON.stringify({ allocations }),
      createdAt,
      nowMs,
    ],
  );

  await mirrorLegacyBonusTransactionTx(tx, {
    customerId: input.customerId,
    orderId: input.orderId,
    orderNumber: input.orderNumber,
    type: 'spend',
    amount: -requested,
    balanceAfter: proj.available,
    reason: `Списание (резерв) бонусов на заказ ${input.orderNumber}`,
    actorName: input.actorName,
  });

  return { availableBalance: proj.available, heldBalance: proj.held, allocations };
}

/**
 * Captures an active order bonus hold once payment or delivery is confirmed.
 * Deducts held amounts from `remaining_amount` and `held_amount` on the exact lots.
 */
export async function captureOrderBonusHold(
  db: PgDatabase,
  orderId: string,
  actorName: string,
): Promise<{ captured: number; alreadyCaptured: boolean }> {
  return db.transaction(async (tx) => {
    const capIdem = `capture:${orderId}`;
    const already = await tx.queryOne<{ id: string }>(
      'SELECT id FROM bonus_ledger_entries WHERE idempotency_key = $1',
      [capIdem],
    );
    if (already) return { captured: 0, alreadyCaptured: true };

    const relIdem = `release:${orderId}`;
    const released = await tx.queryOne<{ id: string }>(
      'SELECT id FROM bonus_ledger_entries WHERE idempotency_key = $1',
      [relIdem],
    );
    if (released) return { captured: 0, alreadyCaptured: false };

    const holdEntry = await tx.queryOne<Record<string, unknown>>(
      "SELECT * FROM bonus_ledger_entries WHERE idempotency_key = $1 AND entry_type = 'hold'",
      [`hold:${orderId}`],
    );
    if (!holdEntry) return { captured: 0, alreadyCaptured: false };

    const customerId = String(holdEntry.customer_id);
    const orderNumber = holdEntry.order_number ? String(holdEntry.order_number) : '';
    const amount = Math.abs(Number(holdEntry.amount ?? 0));
    let allocations: { lotId: string; amount: number }[] = [];
    try {
      const meta = JSON.parse(String(holdEntry.meta_json ?? '{}')) as {
        allocations?: { lotId: string; amount: number }[];
      };
      if (Array.isArray(meta.allocations)) allocations = meta.allocations;
    } catch {
      allocations = [];
    }

    const nowMs = Date.now();
    for (const alloc of allocations) {
      const lotRow = await tx.queryOne<Record<string, unknown>>(
        'SELECT id, remaining_amount, held_amount, status FROM bonus_lots WHERE id = $1 FOR UPDATE',
        [alloc.lotId],
      );
      if (!lotRow) continue;
      const curRem = Number(lotRow.remaining_amount ?? 0);
      const curHeld = Number(lotRow.held_amount ?? 0);
      const nextHeld = Math.max(0, curHeld - alloc.amount);
      const nextRem = Math.max(0, curRem - alloc.amount);
      const nextStatus: BonusLotStatus =
        nextRem === 0 ? 'depleted' : (String(lotRow.status) as BonusLotStatus);
      await tx.query(
        'UPDATE bonus_lots SET remaining_amount = $1, held_amount = $2, status = $3, updated_at_ms = $4 WHERE id = $5',
        [nextRem, nextHeld, nextStatus, nowMs, alloc.lotId],
      );
    }

    const proj = await recomputeCustomerBonusProjectionTx(tx, customerId);
    await tx.query(
      `INSERT INTO bonus_ledger_entries (
        id, customer_id, lot_id, order_id, order_number,
        entry_type, amount, balance_after, idempotency_key, reason, actor_name,
        meta_json, created_at, created_at_ms
      ) VALUES ($1,$2,$3,$4,$5,'capture',0,$6,$7,$8,$9,$10,$11,$12)`,
      [
        `bled-${crypto.randomUUID().slice(0, 10)}`,
        customerId,
        allocations[0]?.lotId ?? null,
        orderId,
        orderNumber || null,
        proj.available,
        capIdem,
        `Финальное списание зарезервированных ${amount} Б по заказу ${orderNumber || orderId}`,
        actorName,
        JSON.stringify({ capturedAmount: amount, allocations }),
        formatShortRuDate(new Date(nowMs)),
        nowMs,
      ],
    );

    return { captured: amount, alreadyCaptured: false };
  });
}

/**
 * Releases an active bonus hold on order cancel (or restores captured bonus via a refund_restore lot).
 * Strictly idempotent per orderId!
 */
export async function releaseOrderBonusHold(
  db: PgDatabase,
  orderId: string,
  customerId: string,
  orderNumber: string,
  bonusSpent: number,
  actorName: string,
  reason: string,
): Promise<{ released: number; availableBalance: number }> {
  return db.transaction(async (tx) => {
    const relIdem = `release:${orderId}`;
    const alreadyRel = await tx.queryOne<{ id: string }>(
      'SELECT id FROM bonus_ledger_entries WHERE idempotency_key = $1',
      [relIdem],
    );
    if (alreadyRel) {
      const proj = await ensureCustomerOpeningLotTx(tx, customerId);
      return { released: 0, availableBalance: proj.available };
    }

    const capEntry = await tx.queryOne<{ id: string }>(
      'SELECT id FROM bonus_ledger_entries WHERE idempotency_key = $1',
      [`capture:${orderId}`],
    );
    const holdEntry = await tx.queryOne<Record<string, unknown>>(
      "SELECT * FROM bonus_ledger_entries WHERE idempotency_key = $1 AND entry_type = 'hold'",
      [`hold:${orderId}`],
    );

    const nowMs = Date.now();

    if (holdEntry && !capEntry) {
      let allocations: { lotId: string; amount: number }[] = [];
      try {
        const meta = JSON.parse(String(holdEntry.meta_json ?? '{}')) as {
          allocations?: { lotId: string; amount: number }[];
        };
        if (Array.isArray(meta.allocations)) allocations = meta.allocations;
      } catch {
        allocations = [];
      }
      const amount = Math.abs(Number(holdEntry.amount ?? bonusSpent));

      for (const alloc of allocations) {
        const lotRow = await tx.queryOne<Record<string, unknown>>(
          'SELECT id, remaining_amount, held_amount, expires_at_ms, status FROM bonus_lots WHERE id = $1 FOR UPDATE',
          [alloc.lotId],
        );
        if (!lotRow) continue;
        const curHeld = Number(lotRow.held_amount ?? 0);
        const nextHeld = Math.max(0, curHeld - alloc.amount);
        await tx.query(
          'UPDATE bonus_lots SET held_amount = $1, updated_at_ms = $2 WHERE id = $3',
          [nextHeld, nowMs, alloc.lotId],
        );
      }

      const proj = await recomputeCustomerBonusProjectionTx(tx, customerId);
      await tx.query(
        `INSERT INTO bonus_ledger_entries (
          id, customer_id, lot_id, order_id, order_number,
          entry_type, amount, balance_after, idempotency_key, reason, actor_name,
          meta_json, created_at, created_at_ms
        ) VALUES ($1,$2,$3,$4,$5,'release',$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          `bled-${crypto.randomUUID().slice(0, 10)}`,
          customerId,
          allocations[0]?.lotId ?? null,
          orderId,
          orderNumber,
          amount,
          proj.available,
          relIdem,
          `Освобождение резерва бонусов при отмене ${orderNumber}: ${reason}`,
          actorName,
          JSON.stringify({ allocations }),
          formatShortRuDate(new Date(nowMs)),
          nowMs,
        ],
      );
      await mirrorLegacyBonusTransactionTx(tx, {
        customerId,
        orderId,
        orderNumber,
        type: 'refund',
        amount,
        balanceAfter: proj.available,
        reason: `Возврат бонусов при отмене ${orderNumber}: ${reason}`,
        actorName,
      });
      return { released: amount, availableBalance: proj.available };
    }

    // Hold was already captured OR order was legacy pre-ledger: restore as a fresh refund_restore lot
    const restored = await creditBonusLotTx(tx, {
      customerId,
      amount: bonusSpent,
      entryType: 'refund_restore',
      sourceType: 'order_cancel_restore',
      sourceRef: orderId,
      orderId,
      orderNumber,
      idempotencyKey: relIdem,
      reason: `Возврат бонусов при отмене ${orderNumber}: ${reason}`,
      actorName,
      expiresAtMs: null,
      legacyTxType: 'refund',
    });
    return { released: restored.created ? bonusSpent : 0, availableBalance: restored.availableBalance };
  });
}

/**
 * Deducts points directly from active FIFO lots (used for negative manual adjustments and cashback reversals).
 */
export async function debitBonusFromLotsTx(
  tx: PgQueryExecutor,
  input: {
    customerId: string;
    amount: number; // positive integer to deduct
    entryType: Extract<BonusLedgerEntryType, 'cashback_reversal' | 'manual_adjust' | 'spend'>;
    orderId?: string | null;
    orderNumber?: string | null;
    refundOperationId?: string | null;
    idempotencyKey: string;
    reason: string;
    actorName: string;
    legacyTxType?: BonusTransactionType;
    clampToAvailable?: boolean;
  },
): Promise<{ deducted: number; availableBalance: number; heldBalance: number }> {
  const requested = Math.max(0, Math.round(input.amount));
  if (requested <= 0) {
    const proj = await ensureCustomerOpeningLotTx(tx, input.customerId);
    return { deducted: 0, availableBalance: proj.available, heldBalance: proj.held };
  }

  await ensureCustomerOpeningLotTx(tx, input.customerId);

  const existing = await tx.queryOne<{ id: string }>(
    'SELECT id FROM bonus_ledger_entries WHERE idempotency_key = $1',
    [input.idempotencyKey],
  );
  if (existing) {
    const proj = await recomputeCustomerBonusProjectionTx(tx, input.customerId);
    return { deducted: 0, availableBalance: proj.available, heldBalance: proj.held };
  }

  const nowMs = Date.now();
  const lotsRes = await tx.query<Record<string, unknown>>(
    `SELECT * FROM bonus_lots
     WHERE customer_id = $1 AND status = 'active' AND (remaining_amount - held_amount) > 0
     ORDER BY expires_at_ms ASC NULLS LAST, created_at_ms ASC
     FOR UPDATE`,
    [input.customerId],
  );

  let left = requested;
  let actualDeducted = 0;
  const allocations: { lotId: string; amount: number }[] = [];

  for (const row of lotsRes.rows) {
    if (left <= 0) break;
    const lotId = String(row.id);
    const curRem = Number(row.remaining_amount ?? 0);
    const curHeld = Number(row.held_amount ?? 0);
    const avail = Math.max(0, curRem - curHeld);
    if (avail <= 0) continue;
    const take = Math.min(left, avail);
    const nextRem = curRem - take;
    const nextStatus: BonusLotStatus = nextRem === 0 && curHeld === 0 ? 'depleted' : 'active';
    await tx.query(
      'UPDATE bonus_lots SET remaining_amount = $1, status = $2, updated_at_ms = $3 WHERE id = $4',
      [nextRem, nextStatus, nowMs, lotId],
    );
    allocations.push({ lotId, amount: take });
    actualDeducted += take;
    left -= take;
  }

  if (actualDeducted === 0 && input.clampToAvailable !== false) {
    const proj = await recomputeCustomerBonusProjectionTx(tx, input.customerId);
    return { deducted: 0, availableBalance: proj.available, heldBalance: proj.held };
  }

  const proj = await recomputeCustomerBonusProjectionTx(tx, input.customerId);
  const createdAt = formatShortRuDate(new Date(nowMs));

  await tx.query(
    `INSERT INTO bonus_ledger_entries (
      id, customer_id, lot_id, order_id, order_number, refund_operation_id,
      entry_type, amount, balance_after, idempotency_key, reason, actor_name,
      meta_json, created_at, created_at_ms
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    [
      `bled-${crypto.randomUUID().slice(0, 10)}`,
      input.customerId,
      allocations[0]?.lotId ?? null,
      input.orderId ?? null,
      input.orderNumber ?? null,
      input.refundOperationId ?? null,
      input.entryType,
      -actualDeducted,
      proj.available,
      input.idempotencyKey,
      input.reason,
      input.actorName,
      JSON.stringify({ allocations, requested }),
      createdAt,
      nowMs,
    ],
  );

  if (input.legacyTxType && actualDeducted > 0) {
    await mirrorLegacyBonusTransactionTx(tx, {
      customerId: input.customerId,
      orderId: input.orderId,
      orderNumber: input.orderNumber,
      type: input.legacyTxType,
      amount: -actualDeducted,
      balanceAfter: proj.available,
      reason: input.reason,
      actorName: input.actorName,
    });
  }

  return { deducted: actualDeducted, availableBalance: proj.available, heldBalance: proj.held };
}

/**
 * ARC-129: Daily expiration job for FIFO bonus lots.
 * CRITICAL: NEVER expires amounts currently held (`held_amount`) by an active order!
 * Only the unheld remainder (`remaining_amount - held_amount`) expires.
 */
export async function expireBonusLotsJob(
  db: PgDatabase,
  nowMs = Date.now(),
  reminderDaysBefore = 7,
): Promise<{
  expiredLotsCount: number;
  expiredPointsTotal: number;
  protectedHeldPoints: number;
  expiringSoonCustomers: { customerId: string; amount: number; earliestExpiresAt: string }[];
}> {
  const expiredCandidates = await db.query<Record<string, unknown>>(
    `SELECT * FROM bonus_lots
     WHERE status = 'active'
       AND expires_at_ms IS NOT NULL
       AND expires_at_ms <= $1
     ORDER BY expires_at_ms ASC`,
    [nowMs],
  );

  let expiredLotsCount = 0;
  let expiredPointsTotal = 0;
  let protectedHeldPoints = 0;

  for (const row of expiredCandidates.rows) {
    const lotId = String(row.id);
    const customerId = String(row.customer_id);

    await db.transaction(async (tx) => {
      const locked = await tx.queryOne<Record<string, unknown>>(
        'SELECT * FROM bonus_lots WHERE id = $1 FOR UPDATE',
        [lotId],
      );
      if (!locked || String(locked.status) !== 'active') return;
      const rem = Number(locked.remaining_amount ?? 0);
      const held = Number(locked.held_amount ?? 0);
      const unheld = Math.max(0, rem - held);

      if (held > 0) {
        protectedHeldPoints += held;
      }

      if (unheld === 0) {
        if (rem === 0 && held === 0) {
          await tx.query("UPDATE bonus_lots SET status = 'expired', updated_at_ms = $1 WHERE id = $2", [nowMs, lotId]);
        }
        return;
      }

      const nextRemaining = held; // Keep held portion intact for the active order!
      const nextStatus: BonusLotStatus = held > 0 ? 'active' : 'expired';
      await tx.query(
        'UPDATE bonus_lots SET remaining_amount = $1, status = $2, updated_at_ms = $3 WHERE id = $4',
        [nextRemaining, nextStatus, nowMs, lotId],
      );

      const proj = await recomputeCustomerBonusProjectionTx(tx, customerId);
      const idemKey = `expire:${lotId}:${nowMs}`;
      const existingExp = await tx.queryOne<{ id: string }>(
        "SELECT id FROM bonus_ledger_entries WHERE lot_id = $1 AND entry_type = 'expire' AND amount = $2",
        [lotId, -unheld],
      );
      if (!existingExp) {
        const createdAt = formatShortRuDate(new Date(nowMs));
        await tx.query(
          `INSERT INTO bonus_ledger_entries (
            id, customer_id, lot_id, entry_type, amount, balance_after, idempotency_key,
            reason, actor_name, meta_json, created_at, created_at_ms
          ) VALUES ($1,$2,$3,'expire',$4,$5,$6,$7,'Worker:BonusExpiry',$8,$9,$10)`,
          [
            `bled-${crypto.randomUUID().slice(0, 10)}`,
            customerId,
            lotId,
            -unheld,
            proj.available,
            idemKey,
            `Сгорание просроченной партии бонусов (${lotId})`,
            JSON.stringify({ protectedHeld: held }),
            createdAt,
            nowMs,
          ],
        );
        await mirrorLegacyBonusTransactionTx(tx, {
          customerId,
          type: 'manual',
          amount: -unheld,
          balanceAfter: proj.available,
          reason: 'Сгорание бонусов по истечении срока действия',
          actorName: 'Программа лояльности',
        });
      }

      expiredLotsCount += 1;
      expiredPointsTotal += unheld;
    });
  }

  // Compute upcoming expiring-soon reminders
  const reminderCutoffMs = nowMs + Math.max(1, reminderDaysBefore) * 24 * 60 * 60 * 1000;
  const soonRes = await db.query<{
    customer_id: string;
    exp_amount: string | number;
    earliest_ms: string | number;
  }>(
    `SELECT customer_id,
            SUM(GREATEST(remaining_amount - held_amount, 0)) AS exp_amount,
            MIN(expires_at_ms) AS earliest_ms
     FROM bonus_lots
     WHERE status = 'active'
       AND expires_at_ms IS NOT NULL
       AND expires_at_ms > $1
       AND expires_at_ms <= $2
       AND (remaining_amount - held_amount) > 0
     GROUP BY customer_id`,
    [nowMs, reminderCutoffMs],
  );

  const expiringSoonCustomers = soonRes.rows.map((r) => ({
    customerId: String(r.customer_id),
    amount: Number(r.exp_amount ?? 0),
    earliestExpiresAt: new Date(Number(r.earliest_ms)).toISOString(),
  }));

  return {
    expiredLotsCount,
    expiredPointsTotal,
    protectedHeldPoints,
    expiringSoonCustomers,
  };
}

export async function listCustomerBonusLots(
  db: PgQueryExecutor,
  customerId: string,
): Promise<BonusLotRecord[]> {
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM bonus_lots WHERE customer_id = $1 ORDER BY status ASC, expires_at_ms ASC NULLS LAST, created_at_ms DESC',
    [customerId],
  );
  return res.rows.map(mapLotRow);
}

export async function listBonusLedgerEntries(
  db: PgQueryExecutor,
  opts?: { customerId?: string; entryType?: BonusLedgerEntryType; limit?: number },
): Promise<BonusLedgerEntryRecord[]> {
  const limit = Math.max(1, Math.min(500, Math.round(opts?.limit ?? 100)));
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (opts?.customerId) {
    params.push(opts.customerId);
    clauses.push(`e.customer_id = $${params.length}`);
  }
  if (opts?.entryType) {
    params.push(opts.entryType);
    clauses.push(`e.entry_type = $${params.length}`);
  }
  params.push(limit);
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const res = await db.query<Record<string, unknown>>(
    `SELECT e.*, c.name AS customer_name
     FROM bonus_ledger_entries e
     LEFT JOIN customers c ON c.id = e.customer_id
     ${where}
     ORDER BY e.created_at_ms DESC
     LIMIT $${params.length}`,
    params,
  );
  return res.rows.map(mapLedgerRow);
}

export async function reconcileBonusLedger(
  db: PgDatabase,
): Promise<BonusReconciliationReport> {
  // Ensure any legacy customers have opening lots synced first
  const allCusts = await db.query<{ id: string; name: string; bonus_balance: number; bonus_held: number }>(
    'SELECT id, name, bonus_balance, COALESCE(bonus_held, 0) AS bonus_held FROM customers',
  );

  for (const c of allCusts.rows) {
    if (Number(c.bonus_balance) > 0) {
      await db.transaction(async (tx) => {
        await ensureCustomerOpeningLotTx(tx, String(c.id));
      });
    }
  }

  const freshCusts = await db.query<{ id: string; name: string; bonus_balance: number; bonus_held: number }>(
    'SELECT id, name, bonus_balance, COALESCE(bonus_held, 0) AS bonus_held FROM customers',
  );
  const lotAggs = await db.query<{
    customer_id: string;
    avail: string | number;
    held: string | number;
  }>(
    `SELECT customer_id,
            COALESCE(SUM(GREATEST(remaining_amount - held_amount, 0)), 0) AS avail,
            COALESCE(SUM(held_amount), 0) AS held
     FROM bonus_lots
     WHERE status = 'active'
     GROUP BY customer_id`,
  );
  const aggMap = new Map(
    lotAggs.rows.map((r) => [
      String(r.customer_id),
      { avail: Number(r.avail ?? 0), held: Number(r.held ?? 0) },
    ]),
  );

  const discrepancies: BonusReconciliationDiscrepancy[] = [];
  let totalAvailablePool = 0;
  let totalHeldPool = 0;

  for (const c of freshCusts.rows) {
    const id = String(c.id);
    const projBal = Number(c.bonus_balance ?? 0);
    const projHeld = Number(c.bonus_held ?? 0);
    const lotTotals = aggMap.get(id) ?? { avail: 0, held: 0 };
    totalAvailablePool += lotTotals.avail;
    totalHeldPool += lotTotals.held;
    if (projBal !== lotTotals.avail || projHeld !== lotTotals.held) {
      discrepancies.push({
        customerId: id,
        customerName: String(c.name),
        projectedBalance: projBal,
        lotsAvailableBalance: lotTotals.avail,
        projectedHeld: projHeld,
        lotsHeld: lotTotals.held,
        delta: projBal - lotTotals.avail,
      });
    }
  }

  const expRow = await db.queryOne<{ total_exp: string | number }>(
    "SELECT COALESCE(SUM(ABS(amount)), 0) AS total_exp FROM bonus_ledger_entries WHERE entry_type = 'expire'",
  );
  const activeLotsRow = await db.queryOne<{ cnt: string | number }>(
    "SELECT COUNT(*) AS cnt FROM bonus_lots WHERE status = 'active' AND remaining_amount > 0",
  );

  return {
    checkedAt: new Date().toISOString(),
    totalCustomers: freshCusts.rows.length,
    totalAvailablePool,
    totalHeldPool,
    totalExpiredPool: Number(expRow?.total_exp ?? 0),
    activeLotsCount: Number(activeLotsRow?.cnt ?? 0),
    discrepanciesCount: discrepancies.length,
    discrepancies,
  };
}

// ---------------- MASS BONUS ADJUSTMENTS (ARC-130) ----------------

export async function previewMassBonusAdjustment(
  db: PgQueryExecutor,
  input: {
    segment?: RfmSegment | 'all';
    customerIds?: string[];
    delta: number;
  },
): Promise<BonusMassAdjustPreviewItem[]> {
  const cleanDelta = Math.round(input.delta);
  let rows: Record<string, unknown>[] = [];
  if (input.customerIds && input.customerIds.length > 0) {
    const res = await db.query<Record<string, unknown>>(
      'SELECT id, name, phone, segment, bonus_balance FROM customers WHERE id = ANY($1::text[]) ORDER BY total_spent DESC',
      [input.customerIds],
    );
    rows = res.rows;
  } else if (input.segment && input.segment !== 'all') {
    const res = await db.query<Record<string, unknown>>(
      'SELECT id, name, phone, segment, bonus_balance FROM customers WHERE segment = $1 ORDER BY total_spent DESC',
      [input.segment],
    );
    rows = res.rows;
  } else {
    const res = await db.query<Record<string, unknown>>(
      'SELECT id, name, phone, segment, bonus_balance FROM customers ORDER BY total_spent DESC LIMIT 200',
    );
    rows = res.rows;
  }

  return rows.map((r) => {
    const current = Number(r.bonus_balance ?? 0);
    const projected = Math.max(0, current + cleanDelta);
    return {
      customerId: String(r.id),
      customerName: String(r.name),
      phone: String(r.phone),
      segment: String(r.segment) as RfmSegment,
      currentBalance: current,
      delta: cleanDelta,
      projectedBalance: projected,
    };
  });
}

export async function executeMassBonusAdjustment(
  db: PgDatabase,
  input: {
    segment?: RfmSegment | 'all';
    customerIds?: string[];
    delta: number;
    reason: string;
    actorName: string;
    expirationDays?: number | null;
    batchId?: string;
  },
  program: BonusProgramConfig,
): Promise<BonusMassAdjustResult> {
  const items = await previewMassBonusAdjustment(db, input);
  const batchId = input.batchId || `mbatch-${crypto.randomUUID().slice(0, 10)}`;
  const cleanDelta = Math.round(input.delta);
  const expiresAtMs = cleanDelta > 0 ? computeLotExpirationMs(program, Date.now(), input.expirationDays) : null;

  let appliedCount = 0;
  let totalDelta = 0;
  const resultItems: BonusMassAdjustPreviewItem[] = [];

  for (const item of items) {
    await db.transaction(async (tx) => {
      if (cleanDelta > 0) {
        const res = await creditBonusLotTx(tx, {
          customerId: item.customerId,
          amount: cleanDelta,
          entryType: 'manual_adjust',
          sourceType: 'mass_adjust',
          sourceRef: batchId,
          idempotencyKey: `mass:${batchId}:${item.customerId}`,
          reason: input.reason,
          actorName: input.actorName,
          expiresAtMs,
          legacyTxType: 'manual',
          meta: { batchId },
        });
        if (res.created) {
          appliedCount += 1;
          totalDelta += cleanDelta;
        }
        resultItems.push({ ...item, projectedBalance: res.availableBalance });
      } else if (cleanDelta < 0) {
        const res = await debitBonusFromLotsTx(tx, {
          customerId: item.customerId,
          amount: Math.abs(cleanDelta),
          entryType: 'manual_adjust',
          idempotencyKey: `mass:${batchId}:${item.customerId}`,
          reason: input.reason,
          actorName: input.actorName,
          legacyTxType: 'manual',
          clampToAvailable: true,
        });
        if (res.deducted > 0) {
          appliedCount += 1;
          totalDelta -= res.deducted;
        }
        resultItems.push({ ...item, delta: -res.deducted, projectedBalance: res.availableBalance });
      }
    });
  }

  return {
    appliedCount,
    totalDelta,
    batchId,
    items: resultItems,
  };
}

// ---------------- PAID-ONLY TIERS, OVERRIDES & ITEMIZED CASHBACK (ARC-126, ARC-127) ----------------

/**
 * ARC-127: Calculates strictly confirmed PAID spent total & order count.
 * Unpaid (`pending`, `authorized`, `unknown`), refunded, cancelled, and test orders NEVER count!
 */
export async function computeConfirmedPaidMetrics(
  db: PgQueryExecutor,
  customerId: string,
  periodDays?: number,
): Promise<{ paidSpentTotal: number; paidOrdersCount: number }> {
  const cutoffMs = periodDays && periodDays > 0 ? Date.now() - periodDays * 24 * 60 * 60 * 1000 : 0;
  const row = await db.queryOne<{ spent: string | number; cnt: string | number }>(
    `SELECT
       COALESCE(SUM(GREATEST(total - COALESCE(refunded_amount, 0), 0)), 0) AS spent,
       COUNT(*) AS cnt
     FROM orders
     WHERE customer_id = $1
       AND COALESCE(is_test, FALSE) = FALSE
       AND status != 'CANCELLED'
       AND (
         payment_status IN ('paid', 'partially_refunded')
         OR (status = 'DELIVERED' AND payment_method IN ('cash', 'card_courier', 'transfer') AND payment_status != 'refunded')
       )
       AND ($2 = 0 OR created_at_ms >= $2)`,
    [customerId, cutoffMs],
  );
  return {
    paidSpentTotal: Math.round(Number(row?.spent ?? 0)),
    paidOrdersCount: Number(row?.cnt ?? 0),
  };
}

export async function listTierOverrides(
  db: PgQueryExecutor,
  customerId?: string,
): Promise<LoyaltyTierOverrideRecord[]> {
  if (customerId) {
    const res = await db.query<Record<string, unknown>>(
      'SELECT * FROM loyalty_tier_overrides WHERE customer_id = $1 ORDER BY created_at_ms DESC',
      [customerId],
    );
    return res.rows.map(mapTierOverrideRow);
  }
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM loyalty_tier_overrides ORDER BY created_at_ms DESC LIMIT 100',
  );
  return res.rows.map(mapTierOverrideRow);
}

export async function setCustomerTierOverride(
  db: PgDatabase,
  input: {
    customerId: string;
    tierName: string;
    reason: string;
    actorName: string;
    expiresAtMs?: number | null;
  },
): Promise<LoyaltyTierOverrideRecord> {
  const now = new Date();
  const nowMs = now.getTime();
  const id = `tovr-${crypto.randomUUID().slice(0, 10)}`;
  await db.transaction(async (tx) => {
    await tx.query(
      'UPDATE loyalty_tier_overrides SET active = FALSE WHERE customer_id = $1 AND active = TRUE',
      [input.customerId],
    );
    await tx.query(
      `INSERT INTO loyalty_tier_overrides (
        id, customer_id, tier_name, reason, actor_name, expires_at_ms, active, created_at, created_at_ms
      ) VALUES ($1,$2,$3,$4,$5,$6,TRUE,$7,$8)`,
      [
        id,
        input.customerId,
        input.tierName,
        input.reason,
        input.actorName,
        input.expiresAtMs ?? null,
        formatShortRuDate(now),
        nowMs,
      ],
    );
  });
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM loyalty_tier_overrides WHERE id = $1',
    [id],
  );
  return mapTierOverrideRow(row!);
}

export async function resolveEffectiveLoyaltyTier(
  db: PgQueryExecutor,
  customerId: string,
  programRaw: BonusProgramConfig,
): Promise<{
  name: string;
  cashbackPercent: number;
  icon?: string;
  color?: string;
  nextTierName?: string;
  amountToNextTier?: number;
  paidSpentTotal: number;
  paidOrdersCount: number;
  overrideReason?: string;
}> {
  const program = normalizeBonusProgramConfig(programRaw);
  const tiers = [...program.tiers].sort((a, b) => a.minSpentTotal - b.minSpentTotal);
  const metrics = await computeConfirmedPaidMetrics(db, customerId);

  // Check active manual override first
  const ovRow = await db.queryOne<Record<string, unknown>>(
    `SELECT * FROM loyalty_tier_overrides
     WHERE customer_id = $1 AND active = TRUE
       AND (expires_at_ms IS NULL OR expires_at_ms > $2)
     ORDER BY created_at_ms DESC LIMIT 1`,
    [customerId, Date.now()],
  );
  if (ovRow) {
    const ovTier = tiers.find((t) => t.name === String(ovRow.tier_name)) ?? tiers[0];
    if (ovTier) {
      return {
        name: ovTier.name,
        cashbackPercent: ovTier.cashbackPercent,
        icon: ovTier.icon,
        color: ovTier.color,
        paidSpentTotal: metrics.paidSpentTotal,
        paidOrdersCount: metrics.paidOrdersCount,
        overrideReason: String(ovRow.reason ?? 'Ручное назначение уровня'),
      };
    }
  }

  let current = tiers[0] ?? { id: 'default', name: 'Базовый', minSpentTotal: 0, cashbackPercent: 3 };
  let next: BonusTier | undefined;

  for (let i = 0; i < tiers.length; i += 1) {
    const t = tiers[i];
    const minOrders = t.minPaidOrders ?? 0;
    let spentForTier = metrics.paidSpentTotal;
    let ordersForTier = metrics.paidOrdersCount;
    if (t.periodDays && t.periodDays > 0) {
      const periodMetrics = await computeConfirmedPaidMetrics(db, customerId, t.periodDays);
      spentForTier = periodMetrics.paidSpentTotal;
      ordersForTier = periodMetrics.paidOrdersCount;
    }
    if (spentForTier >= t.minSpentTotal && ordersForTier >= minOrders) {
      current = t;
      next = tiers[i + 1];
    } else if (!next && i > 0) {
      next = t;
    }
  }

  return {
    name: current.name,
    cashbackPercent: current.cashbackPercent,
    icon: current.icon,
    color: current.color,
    nextTierName: next?.name,
    amountToNextTier: next ? Math.max(0, next.minSpentTotal - metrics.paidSpentTotal) : undefined,
    paidSpentTotal: metrics.paidSpentTotal,
    paidOrdersCount: metrics.paidOrdersCount,
  };
}

export function simulateLoyaltyTier(
  input: {
    paidSpentTotal: number;
    paidOrdersCount: number;
    sampleOrderTotal: number;
    branchId?: string;
    channel?: OrderSourceChannel;
    segment?: RfmSegment;
  },
  programRaw: BonusProgramConfig,
): LoyaltyTierSimulationResult {
  const program = normalizeBonusProgramConfig(programRaw);
  const tiers = [...program.tiers].sort((a, b) => a.minSpentTotal - b.minSpentTotal);

  let current = tiers[0] ?? { id: 'default', name: 'Базовый', minSpentTotal: 0, cashbackPercent: 3 };
  let next: BonusTier | undefined;

  for (let i = 0; i < tiers.length; i += 1) {
    const t = tiers[i];
    const minOrders = t.minPaidOrders ?? 0;
    if (input.paidSpentTotal >= t.minSpentTotal && input.paidOrdersCount >= minOrders) {
      current = t;
      next = tiers[i + 1];
    } else if (!next && i > 0) {
      next = t;
    }
  }

  let bonusExtraPercent = 0;
  for (const ov of program.cashbackOverrides ?? []) {
    if (!ov.enabled) continue;
    if (ov.branchId && ov.branchId !== input.branchId) continue;
    if (ov.channel && ov.channel !== input.channel) continue;
    if (ov.segment && ov.segment !== input.segment) continue;
    bonusExtraPercent += ov.cashbackBonusPercent;
  }

  const effectivePercent = Math.max(0, Math.min(50, current.cashbackPercent + bonusExtraPercent));
  const estimatedOrderCashback = Math.floor((Math.max(0, input.sampleOrderTotal) * effectivePercent) / 100);

  return {
    tierName: current.name,
    cashbackPercent: effectivePercent,
    nextTierName: next?.name,
    amountToNextTier: next ? Math.max(0, next.minSpentTotal - input.paidSpentTotal) : undefined,
    ordersToNextTier:
      next && next.minPaidOrders ? Math.max(0, next.minPaidOrders - input.paidOrdersCount) : undefined,
    estimatedOrderCashback,
    reason:
      bonusExtraPercent !== 0
        ? `Базовый кэшбэк уровня «${current.name}» (${current.cashbackPercent}%) + правило контекста (${bonusExtraPercent > 0 ? '+' : ''}${bonusExtraPercent}%)`
        : `Подтверждённые оплаты: ${input.paidSpentTotal.toLocaleString('ru-RU')} ₽, заказов: ${input.paidOrdersCount}`,
  };
}

/**
 * ARC-126: Itemized cashback calculation considering branch, channel, segment overrides,
 * excluded categories & products, and confirmed payment status.
 */
export function computeItemizedOrderCashback(
  order: Order,
  products: Product[],
  tier: { name: string; cashbackPercent: number },
  programRaw: BonusProgramConfig,
  customerSegment?: RfmSegment,
): {
  cashback: number;
  effectivePercent: number;
  eligibleSubtotal: number;
  tierName: string;
} {
  const program = normalizeBonusProgramConfig(programRaw);
  if (!program.enabled || order.isTest) {
    return { cashback: 0, effectivePercent: 0, eligibleSubtotal: 0, tierName: tier.name };
  }

  let extraPercent = 0;
  for (const ov of program.cashbackOverrides ?? []) {
    if (!ov.enabled) continue;
    if (ov.branchId && ov.branchId !== order.branchId) continue;
    if (ov.channel && ov.channel !== (order.sourceChannel ?? 'web')) continue;
    if (ov.segment && customerSegment && ov.segment !== customerSegment) continue;
    extraPercent += ov.cashbackBonusPercent;
  }
  const effectivePercent = Math.max(0, Math.min(50, tier.cashbackPercent + extraPercent));
  if (effectivePercent <= 0) {
    return { cashback: 0, effectivePercent: 0, eligibleSubtotal: 0, tierName: tier.name };
  }

  const productCatMap = new Map(products.map((p) => [p.id, p.categoryId]));
  const excludedCats = new Set(program.excludedCategoryIds ?? []);
  const excludedProds = new Set(program.excludedProductIds ?? []);

  let eligibleSubtotal = 0;
  for (const item of order.items) {
    if (excludedProds.has(item.productId)) continue;
    const catId = productCatMap.get(item.productId);
    if (catId && excludedCats.has(catId)) continue;
    eligibleSubtotal += item.unitPrice * item.quantity;
  }

  const netBase = Math.max(0, eligibleSubtotal - order.discountAmount - order.bonusSpent);
  const cashback = Math.floor((netBase * effectivePercent) / 100);
  return { cashback, effectivePercent, eligibleSubtotal, tierName: tier.name };
}
