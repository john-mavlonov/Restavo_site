import crypto from 'node:crypto';
import type {
  CheckoutHoldRecord,
  CheckoutHoldType,
  CheckoutPolicyConfig,
  CheckoutQuoteItemDiff,
  CheckoutQuoteSnapshot,
  CheckoutQuoteStaleDiff,
  CheckoutQuoteStatus,
  ManualOrderPricePolicy,
  OrderAdjustmentType,
  OrderRevisionRecord,
  OrderStatus,
  PaymentMethod,
} from '../../types/domain.ts';
import type { PgQueryExecutor } from '../pg/client.ts';

export const DEFAULT_CHECKOUT_POLICY: CheckoutPolicyConfig = {
  flowMode: 'single_step',
  quoteTtlMinutes: 15,
  paymentHoldTtlMinutes: 20,
  requirePhone: true,
  requireEmail: false,
  requireDeliveryDetails: true,
  allowManualOrderCreate: true,
  editableStatuses: ['NEW', 'ACCEPTED', 'PREPARING'],
  manualPricePolicy: 'recalculate_current',
  consentThresholdRub: 100,
  allowPaymentSwitchWhilePending: true,
  zeroAmountAutoPaid: true,
};

const VALID_EDITABLE_STATUSES: OrderStatus[] = [
  'NEW',
  'ACCEPTED',
  'PREPARING',
  'READY_FOR_PICKUP',
  'OUT_FOR_DELIVERY',
];

export function normalizeCheckoutPolicy(
  raw: Partial<CheckoutPolicyConfig> | null | undefined,
): CheckoutPolicyConfig {
  const input = raw ?? {};
  const quoteTtlMinutes = Math.min(60, Math.max(2, Math.round(Number(input.quoteTtlMinutes ?? DEFAULT_CHECKOUT_POLICY.quoteTtlMinutes))));
  const paymentHoldTtlMinutes = Math.min(120, Math.max(5, Math.round(Number(input.paymentHoldTtlMinutes ?? DEFAULT_CHECKOUT_POLICY.paymentHoldTtlMinutes))));
  const consentThresholdRub = Math.min(50000, Math.max(0, Math.round(Number(input.consentThresholdRub ?? DEFAULT_CHECKOUT_POLICY.consentThresholdRub))));

  const rawStatuses = Array.isArray(input.editableStatuses)
    ? input.editableStatuses.filter((s): s is OrderStatus => VALID_EDITABLE_STATUSES.includes(s))
    : DEFAULT_CHECKOUT_POLICY.editableStatuses;

  return {
    flowMode: input.flowMode === 'multi_step' ? 'multi_step' : 'single_step',
    quoteTtlMinutes,
    paymentHoldTtlMinutes,
    requirePhone: input.requirePhone ?? DEFAULT_CHECKOUT_POLICY.requirePhone,
    requireEmail: input.requireEmail ?? DEFAULT_CHECKOUT_POLICY.requireEmail,
    requireDeliveryDetails: input.requireDeliveryDetails ?? DEFAULT_CHECKOUT_POLICY.requireDeliveryDetails,
    allowManualOrderCreate: input.allowManualOrderCreate ?? DEFAULT_CHECKOUT_POLICY.allowManualOrderCreate,
    editableStatuses: rawStatuses.length > 0 ? rawStatuses : DEFAULT_CHECKOUT_POLICY.editableStatuses,
    manualPricePolicy:
      input.manualPricePolicy === 'keep_original_unit_prices'
        ? 'keep_original_unit_prices'
        : 'recalculate_current',
    consentThresholdRub,
    allowPaymentSwitchWhilePending:
      input.allowPaymentSwitchWhilePending ?? DEFAULT_CHECKOUT_POLICY.allowPaymentSwitchWhilePending,
    zeroAmountAutoPaid: input.zeroAmountAutoPaid ?? DEFAULT_CHECKOUT_POLICY.zeroAmountAutoPaid,
    updatedAt: input.updatedAt,
  };
}

export function resolveAllowedPaymentMethods(branch: {
  paymentCash: boolean;
  paymentTerminal: boolean;
  paymentTransfer: boolean;
}): PaymentMethod[] {
  const allowed: PaymentMethod[] = ['online_tbank_sbp', 'online_yookassa'];
  if (branch.paymentTerminal) allowed.push('card_courier');
  if (branch.paymentCash) allowed.push('cash');
  if (branch.paymentTransfer) allowed.push('transfer');
  return allowed;
}

/**
 * Deterministic SHA-256 fingerprint of a checkout quote snapshot.
 * Any catalog price change, modifier change, promo/discount shift, delivery fee update,
 * branch reroute, or bonus change produces a different quoteHash -> triggers 409 QUOTE_STALE.
 */
export function computeQuoteHash(snapshot: {
  branchId: string;
  fulfillment: string;
  preorderSlot?: string;
  promoCode?: string;
  paymentMethod: string;
  subtotal: number;
  discountAmount: number;
  bonusSpent: number;
  deliveryFee: number;
  total: number;
  items: {
    productId: string;
    variantId?: string;
    quantity: number;
    unitPrice: number;
    selectionsSnapshot: Record<string, Record<string, number>>;
  }[];
}): string {
  const canonicalItems = [...snapshot.items]
    .map((item) => {
      const sortedSelections = Object.keys(item.selectionsSnapshot || {})
        .sort()
        .map((gid) => {
          const opts = item.selectionsSnapshot[gid] || {};
          const sortedOpts = Object.keys(opts)
            .sort()
            .filter((oid) => Number(opts[oid]) > 0)
            .map((oid) => `${oid}:${Number(opts[oid])}`);
          return `${gid}=[${sortedOpts.join(',')}]`;
        })
        .join(';');
      return {
        productId: item.productId,
        variantId: item.variantId ?? '',
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        selections: sortedSelections,
      };
    })
    .sort((a, b) =>
      `${a.productId}|${a.variantId}|${a.selections}`.localeCompare(
        `${b.productId}|${b.variantId}|${b.selections}`,
      ),
    );

  const canonical = JSON.stringify({
    branchId: snapshot.branchId,
    fulfillment: snapshot.fulfillment,
    preorderSlot: snapshot.preorderSlot ?? '',
    promoCode: (snapshot.promoCode ?? '').trim().toUpperCase(),
    paymentMethod: snapshot.paymentMethod,
    subtotal: snapshot.subtotal,
    discountAmount: snapshot.discountAmount,
    bonusSpent: snapshot.bonusSpent,
    deliveryFee: snapshot.deliveryFee,
    total: snapshot.total,
    items: canonicalItems,
  });

  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function computeQuoteStaleDiff(
  previous: CheckoutQuoteSnapshot,
  current: CheckoutQuoteSnapshot | null,
  failureReason?: { productId?: string; productName?: string; message: string },
): CheckoutQuoteStaleDiff {
  const itemDiffs: CheckoutQuoteItemDiff[] = [];

  if (!current) {
    if (failureReason) {
      itemDiffs.push({
        productId: failureReason.productId ?? 'unknown',
        productName: failureReason.productName ?? 'Позиция заказа',
        reason: 'out_of_stock',
        message: failureReason.message,
      });
    }
    return {
      previousTotal: previous.total,
      currentTotal: previous.total,
      priceDeltaRub: 0,
      deliveryFeeChanged: false,
      discountChanged: false,
      branchChanged: false,
      itemDiffs,
    };
  }

  const prevByKey = new Map(
    previous.items.map((it) => [`${it.productId}::${it.variantId ?? ''}`, it]),
  );
  const currByKey = new Map(
    current.items.map((it) => [`${it.productId}::${it.variantId ?? ''}`, it]),
  );

  for (const [key, prevItem] of prevByKey.entries()) {
    const currItem = currByKey.get(key);
    if (!currItem) {
      itemDiffs.push({
        productId: prevItem.productId,
        productName: prevItem.productName,
        previousUnitPrice: prevItem.unitPrice,
        previousQuantity: prevItem.quantity,
        reason: 'removed',
        message: `Позиция «${prevItem.productName}» больше не входит в заказ.`,
      });
      continue;
    }
    if (currItem.unitPrice !== prevItem.unitPrice) {
      itemDiffs.push({
        productId: prevItem.productId,
        productName: prevItem.productName,
        previousUnitPrice: prevItem.unitPrice,
        currentUnitPrice: currItem.unitPrice,
        previousQuantity: prevItem.quantity,
        currentQuantity: currItem.quantity,
        reason: 'price_changed',
        message: `Цена «${prevItem.productName}» изменилась с ${prevItem.unitPrice} ₽ до ${currItem.unitPrice} ₽.`,
      });
    }
  }

  return {
    previousTotal: previous.total,
    currentTotal: current.total,
    priceDeltaRub: current.total - previous.total,
    deliveryFeeChanged: previous.deliveryFee !== current.deliveryFee,
    discountChanged: previous.discountAmount !== current.discountAmount,
    branchChanged: previous.branchId !== current.branchId,
    itemDiffs,
  };
}

export interface StoredCheckoutQuote {
  id: string;
  quoteHash: string;
  branchId: string;
  customerId: string | null;
  fulfillment: string;
  sourceChannel: string;
  isTest: boolean;
  requestPayload: Record<string, unknown>;
  snapshot: CheckoutQuoteSnapshot;
  status: CheckoutQuoteStatus;
  confirmedOrderId: string | null;
  createdAtMs: number;
  expiresAtMs: number;
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return (raw as T) ?? fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function saveCheckoutQuote(
  db: PgQueryExecutor,
  params: {
    snapshot: CheckoutQuoteSnapshot;
    customerId?: string | null;
    requestPayload: Record<string, unknown>;
  },
): Promise<void> {
  const { snapshot, customerId, requestPayload } = params;
  const nowMs = Date.now();
  await db.query(
    `INSERT INTO checkout_quotes (
      id, quote_hash, branch_id, customer_id, fulfillment, source_channel, is_test,
      request_json, snapshot_json, subtotal, discount_amount, bonus_spent, delivery_fee,
      total, status, confirmed_order_id, created_at_ms, expires_at_ms
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'active',NULL,$15,$16)`,
    [
      snapshot.quoteId,
      snapshot.quoteHash,
      snapshot.branchId,
      customerId ?? null,
      snapshot.fulfillment,
      snapshot.sourceChannel,
      snapshot.isTest,
      JSON.stringify(requestPayload),
      JSON.stringify(snapshot),
      snapshot.subtotal,
      snapshot.discountAmount,
      snapshot.bonusSpent,
      snapshot.deliveryFee,
      snapshot.total,
      nowMs,
      snapshot.expiresAtMs,
    ],
  );
}

export async function getCheckoutQuoteById(
  db: PgQueryExecutor,
  quoteId: string,
): Promise<StoredCheckoutQuote | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM checkout_quotes WHERE id = $1',
    [quoteId],
  );
  if (!row) return null;
  const snapshot = parseJsonSafe<CheckoutQuoteSnapshot>(row.snapshot_json, {} as CheckoutQuoteSnapshot);
  return {
    id: String(row.id),
    quoteHash: String(row.quote_hash),
    branchId: String(row.branch_id),
    customerId: row.customer_id ? String(row.customer_id) : null,
    fulfillment: String(row.fulfillment),
    sourceChannel: String(row.source_channel),
    isTest: Boolean(row.is_test),
    requestPayload: parseJsonSafe<Record<string, unknown>>(row.request_json, {}),
    snapshot: { ...snapshot, status: row.status as CheckoutQuoteStatus },
    status: row.status as CheckoutQuoteStatus,
    confirmedOrderId: row.confirmed_order_id ? String(row.confirmed_order_id) : null,
    createdAtMs: Number(row.created_at_ms),
    expiresAtMs: Number(row.expires_at_ms),
  };
}

export async function markQuoteConfirmed(
  db: PgQueryExecutor,
  quoteId: string,
  orderId: string,
): Promise<boolean> {
  const res = await db.query(
    `UPDATE checkout_quotes
     SET status = 'confirmed', confirmed_order_id = $1
     WHERE id = $2 AND status = 'active'`,
    [orderId, quoteId],
  );
  return res.rowCount > 0;
}

export async function markQuoteExpired(
  db: PgQueryExecutor,
  quoteId: string,
): Promise<void> {
  await db.query(
    `UPDATE checkout_quotes SET status = 'expired' WHERE id = $1 AND status = 'active'`,
    [quoteId],
  );
}

export async function createCheckoutHolds(
  db: PgQueryExecutor,
  holds: {
    orderId: string | null;
    quoteId: string;
    holdType: CheckoutHoldType;
    resourceKey: string;
    amount: number;
    status: 'active' | 'captured';
    expiresAtMs: number;
  }[],
): Promise<CheckoutHoldRecord[]> {
  const nowMs = Date.now();
  const created: CheckoutHoldRecord[] = [];
  for (const h of holds) {
    const id = `hold-${crypto.randomUUID().slice(0, 10)}`;
    await db.query(
      `INSERT INTO checkout_holds (
        id, order_id, quote_id, hold_type, resource_key, amount, status,
        expires_at_ms, created_at_ms, updated_at_ms
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        id,
        h.orderId,
        h.quoteId,
        h.holdType,
        h.resourceKey,
        h.amount,
        h.status,
        h.expiresAtMs,
        nowMs,
        nowMs,
      ],
    );
    created.push({
      id,
      orderId: h.orderId,
      quoteId: h.quoteId,
      holdType: h.holdType,
      resourceKey: h.resourceKey,
      amount: h.amount,
      status: h.status,
      expiresAtMs: h.expiresAtMs,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    });
  }
  return created;
}

export async function captureCheckoutHoldsForOrder(
  db: PgQueryExecutor,
  orderId: string,
): Promise<number> {
  const nowMs = Date.now();
  const res = await db.query(
    `UPDATE checkout_holds
     SET status = 'captured', updated_at_ms = $1
     WHERE order_id = $2 AND status = 'active'`,
    [nowMs, orderId],
  );
  return res.rowCount;
}

export async function releaseCheckoutHoldsForOrder(
  db: PgQueryExecutor,
  orderId: string,
): Promise<number> {
  const nowMs = Date.now();
  const res = await db.query(
    `UPDATE checkout_holds
     SET status = 'released', updated_at_ms = $1
     WHERE order_id = $2 AND status = 'active'`,
    [nowMs, orderId],
  );
  return res.rowCount;
}

export async function listCheckoutHoldsForOrder(
  db: PgQueryExecutor,
  orderId: string,
): Promise<CheckoutHoldRecord[]> {
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM checkout_holds WHERE order_id = $1 ORDER BY created_at_ms ASC',
    [orderId],
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    orderId: r.order_id ? String(r.order_id) : null,
    quoteId: String(r.quote_id),
    holdType: r.hold_type as CheckoutHoldType,
    resourceKey: String(r.resource_key),
    amount: Number(r.amount),
    status: r.status as CheckoutHoldRecord['status'],
    expiresAtMs: Number(r.expires_at_ms),
    createdAtMs: Number(r.created_at_ms),
    updatedAtMs: Number(r.updated_at_ms),
  }));
}

export async function updatePaymentHoldForOrder(
  db: PgQueryExecutor,
  orderId: string,
  nextResourceKey: string,
  nextExpiresAtMs: number,
  markCaptured = false,
): Promise<void> {
  const nowMs = Date.now();
  await db.query(
    `UPDATE checkout_holds
     SET resource_key = $1,
         expires_at_ms = $2,
         status = $3,
         updated_at_ms = $4
     WHERE order_id = $5 AND hold_type = 'payment' AND status = 'active'`,
    [nextResourceKey, nextExpiresAtMs, markCaptured ? 'captured' : 'active', nowMs, orderId],
  );
}

/**
 * Releases expired checkout quotes and expired holds (payment / bonus / promo / slot).
 * Executed periodically by WorkerRunner (`checkout.expire_holds`) or manually in tests/ops.
 */
export async function expireStaleQuotesAndHolds(
  db: PgQueryExecutor,
  nowMs = Date.now(),
): Promise<{
  expiredQuotes: number;
  expiredHolds: number;
  releasedOrderIds: string[];
}> {
  const quotesRes = await db.query(
    `UPDATE checkout_quotes
     SET status = 'expired'
     WHERE status = 'active' AND expires_at_ms < $1`,
    [nowMs],
  );

  const staleHoldsRes = await db.query<{ id: string; order_id: string | null }>(
    `SELECT id, order_id FROM checkout_holds
     WHERE status = 'active' AND expires_at_ms < $1`,
    [nowMs],
  );

  const releasedOrderIds = new Set<string>();
  for (const row of staleHoldsRes.rows) {
    if (row.order_id) releasedOrderIds.add(String(row.order_id));
  }

  let expiredHolds = 0;
  if (staleHoldsRes.rows.length > 0) {
    const upd = await db.query(
      `UPDATE checkout_holds
       SET status = 'expired', updated_at_ms = $1
       WHERE status = 'active' AND expires_at_ms < $2`,
      [nowMs, nowMs],
    );
    expiredHolds = upd.rowCount;
  }

  return {
    expiredQuotes: quotesRes.rowCount,
    expiredHolds,
    releasedOrderIds: [...releasedOrderIds],
  };
}

export async function insertOrderRevision(
  db: PgQueryExecutor,
  params: {
    orderId: string;
    revision: number;
    actorName: string;
    reason: string;
    pricePolicy: ManualOrderPricePolicy;
    previousTotal: number;
    newTotal: number;
    consentRequired: boolean;
    adjustmentType: OrderAdjustmentType;
    diffSummary: string[];
  },
): Promise<OrderRevisionRecord> {
  const id = `orev-${crypto.randomUUID().slice(0, 10)}`;
  const nowMs = Date.now();
  const createdAt = new Date(nowMs).toISOString();
  const deltaRub = params.newTotal - params.previousTotal;

  await db.query(
    `INSERT INTO order_revisions (
      id, order_id, revision, actor_name, reason, price_policy,
      previous_total, new_total, delta_rub, consent_required,
      adjustment_type, diff_json, created_at, created_at_ms
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [
      id,
      params.orderId,
      params.revision,
      params.actorName,
      params.reason,
      params.pricePolicy,
      params.previousTotal,
      params.newTotal,
      deltaRub,
      params.consentRequired,
      params.adjustmentType,
      JSON.stringify(params.diffSummary),
      createdAt,
      nowMs,
    ],
  );

  return {
    id,
    orderId: params.orderId,
    revision: params.revision,
    actorName: params.actorName,
    reason: params.reason,
    pricePolicy: params.pricePolicy,
    previousTotal: params.previousTotal,
    newTotal: params.newTotal,
    deltaRub,
    consentRequired: params.consentRequired,
    adjustmentType: params.adjustmentType,
    diffSummary: params.diffSummary,
    createdAt,
  };
}

export async function listOrderRevisions(
  db: PgQueryExecutor,
  orderId: string,
): Promise<OrderRevisionRecord[]> {
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM order_revisions WHERE order_id = $1 ORDER BY revision DESC, created_at_ms DESC',
    [orderId],
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    orderId: String(r.order_id),
    revision: Number(r.revision),
    actorName: String(r.actor_name),
    reason: String(r.reason ?? ''),
    pricePolicy: (r.price_policy === 'keep_original_unit_prices'
      ? 'keep_original_unit_prices'
      : 'recalculate_current') as ManualOrderPricePolicy,
    previousTotal: Number(r.previous_total),
    newTotal: Number(r.new_total),
    deltaRub: Number(r.delta_rub),
    consentRequired: Boolean(r.consent_required),
    adjustmentType: (r.adjustment_type ?? 'none') as OrderAdjustmentType,
    diffSummary: parseJsonSafe<string[]>(r.diff_json, []),
    createdAt: String(r.created_at),
  }));
}
