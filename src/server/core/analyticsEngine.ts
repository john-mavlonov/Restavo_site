import type {
  AnalyticsPeriodKey,
  AnalyticsSnapshotBuildResult,
  Branch,
  BranchFinancialRow,
  ChannelMixRow,
  DailyAnalyticsSnapshotRecord,
  FinancialPnlBreakdown,
  FinancialReportResponse,
  GuestRetentionSummary,
  HourlyDemandBucket,
  Order,
  OrderSourceChannel,
  PaymentMethod,
  PaymentReconciliationRow,
} from '../../types/domain.ts';
import { escapeCsvCell } from '../analytics.ts';
import { listBranches, listOrders, listPromotions } from '../db.ts';
import type { PgDatabase } from '../pg/client.ts';
import { appendOutboxEvent } from './outbox.ts';

export interface ResolvedAnalyticsRange {
  period: AnalyticsPeriodKey;
  fromDate: string | null;
  toDate: string | null;
  fromMs: number | null;
  toMs: number | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  online_tbank_sbp: 'Онлайн: Т-Банк / СБП',
  online_yookassa: 'Онлайн: ЮKassa',
  card_courier: 'Картой курьеру (COD)',
  cash: 'Наличными курьеру (COD)',
  transfer: 'Перевод / безнал',
};

const PAYMENT_METHODS_ORDER: PaymentMethod[] = [
  'online_tbank_sbp',
  'online_yookassa',
  'card_courier',
  'cash',
  'transfer',
];

const SOURCE_CHANNEL_LABELS: Record<OrderSourceChannel, string> = {
  web: 'Витрина (Web)',
  pwa: 'Мобильное PWA',
  tma: 'Telegram Mini App',
  manual_operator: 'Оператор (вручную)',
  sandbox_preview: 'Песочница',
};

function toIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function parseIsoDayStartMs(isoDate: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const ms = Date.parse(`${isoDate}T00:00:00.000Z`);
  return Number.isFinite(ms) ? ms : null;
}

function parseIsoDayEndMs(isoDate: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const ms = Date.parse(`${isoDate}T23:59:59.999Z`);
  return Number.isFinite(ms) ? ms : null;
}

export function resolveAnalyticsDateRange(input: {
  period?: AnalyticsPeriodKey;
  from?: string;
  to?: string;
  nowMs?: number;
}): { ok: true; range: ResolvedAnalyticsRange } | { ok: false; error: string } {
  const nowMs = input.nowMs ?? Date.now();
  const todayIso = toIsoDate(nowMs);
  const period: AnalyticsPeriodKey = input.period ?? 'all';

  if (period === 'all' && !input.from && !input.to) {
    return {
      ok: true,
      range: {
        period: 'all',
        fromDate: null,
        toDate: null,
        fromMs: null,
        toMs: null,
      },
    };
  }

  if (period === 'custom' || input.from || input.to) {
    const fromDate = input.from || todayIso;
    const toDate = input.to || todayIso;
    const fromMs = parseIsoDayStartMs(fromDate);
    const toMs = parseIsoDayEndMs(toDate);
    if (fromMs === null || toMs === null) {
      return { ok: false, error: 'Некорректный формат дат периода (ожидается YYYY-MM-DD).' };
    }
    if (fromMs > toMs) {
      return { ok: false, error: 'Дата начала периода не может быть позже даты окончания.' };
    }
    return {
      ok: true,
      range: {
        period: 'custom',
        fromDate,
        toDate,
        fromMs,
        toMs,
      },
    };
  }

  const daysSpan =
    period === 'today' ? 1 : period === '7d' ? 7 : period === '30d' ? 30 : 90;
  const todayEndMs = parseIsoDayEndMs(todayIso)!;
  const startDayIso = toIsoDate(parseIsoDayStartMs(todayIso)! - (daysSpan - 1) * DAY_MS);
  const fromMs = parseIsoDayStartMs(startDayIso)!;

  return {
    ok: true,
    range: {
      period,
      fromDate: startDayIso,
      toDate: todayIso,
      fromMs,
      toMs: todayEndMs,
    },
  };
}

export function filterOrdersByDateRange(orders: Order[], range: ResolvedAnalyticsRange): Order[] {
  if (range.fromMs === null && range.toMs === null) return orders;
  return orders.filter((order) => {
    const ts = order.createdAtMs ?? Date.now();
    if (range.fromMs !== null && ts < range.fromMs) return false;
    if (range.toMs !== null && ts > range.toMs) return false;
    return true;
  });
}

function normalizeGuestKey(order: Order): string {
  const digits = (order.customerPhone || '').replace(/\D/g, '');
  return digits || order.customerName.trim().toLowerCase() || order.id;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function mapSnapshotRow(row: Record<string, unknown>): DailyAnalyticsSnapshotRecord {
  return {
    snapshotDate: String(row.snapshot_date),
    branchId: String(row.branch_id),
    ordersCount: Number(row.orders_count ?? 0),
    cancelledCount: Number(row.cancelled_count ?? 0),
    grossRevenue: Number(row.gross_revenue ?? 0),
    promoDiscounts: Number(row.promo_discounts ?? 0),
    bonusDiscounts: Number(row.bonus_discounts ?? 0),
    deliveryFees: Number(row.delivery_fees ?? 0),
    refundedTotal: Number(row.refunded_total ?? 0),
    netRevenue: Number(row.net_revenue ?? 0),
    avgCheck: Number(row.avg_check ?? 0),
    onlinePaidRevenue: Number(row.online_paid_revenue ?? 0),
    codRevenue: Number(row.cod_revenue ?? 0),
    slaBreachesCount: Number(row.sla_breaches_count ?? 0),
    uniqueGuests: Number(row.unique_guests ?? 0),
    computedAt: String(row.computed_at ?? ''),
  };
}

export async function listDailyAnalyticsSnapshots(
  db: PgDatabase,
  opts: {
    allowedBranchIds?: string[];
    fromDate?: string | null;
    toDate?: string | null;
    limit?: number;
  } = {},
): Promise<DailyAnalyticsSnapshotRecord[]> {
  const limit = Math.max(1, Math.min(365, opts.limit ?? 90));
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (opts.allowedBranchIds && opts.allowedBranchIds.length > 0) {
    // Strictly branch-scoped: NEVER return '__all__' network rollup to branch-scoped users
    params.push(opts.allowedBranchIds);
    conditions.push(`branch_id = ANY($${params.length}::text[])`);
  } else if (opts.allowedBranchIds && opts.allowedBranchIds.length === 0) {
    return [];
  } else {
    // Network-wide view: return the '__all__' consolidated daily timeline
    conditions.push(`branch_id = '__all__'`);
  }

  if (opts.fromDate) {
    params.push(opts.fromDate);
    conditions.push(`snapshot_date >= $${params.length}`);
  }
  if (opts.toDate) {
    params.push(opts.toDate);
    conditions.push(`snapshot_date <= $${params.length}`);
  }

  params.push(limit);
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const res = await db.query<Record<string, unknown>>(
    `SELECT * FROM daily_analytics_snapshots
     ${whereClause}
     ORDER BY snapshot_date DESC, branch_id ASC
     LIMIT $${params.length}`,
    params,
  );
  return res.rows.map(mapSnapshotRow);
}

export async function buildDailyAnalyticsSnapshots(
  db: PgDatabase,
  opts: { daysBack?: number; nowMs?: number } = {},
): Promise<AnalyticsSnapshotBuildResult> {
  const nowMs = opts.nowMs ?? Date.now();
  const daysBack = Math.max(1, Math.min(365, opts.daysBack ?? 30));
  const todayIso = toIsoDate(nowMs);
  const startDayIso = toIsoDate(parseIsoDayStartMs(todayIso)! - (daysBack - 1) * DAY_MS);
  const startMs = parseIsoDayStartMs(startDayIso)!;
  const computedAt = new Date(nowMs).toISOString();

  const [allOrders, slaRes] = await Promise.all([
    listOrders(db),
    db.query<{ branch_id: string; order_id: string; created_at_ms: string | number }>(
      `SELECT sa.branch_id, sa.order_id, sa.created_at_ms
       FROM sla_alerts sa
       INNER JOIN orders o ON o.id = sa.order_id
       WHERE o.is_test = FALSE AND sa.created_at_ms >= $1`,
      [startMs],
    ),
  ]);

  const prodOrders = allOrders.filter(
    (o) => !o.isTest && (o.createdAtMs ?? nowMs) >= startMs,
  );

  interface DayBucket {
    snapshotDate: string;
    branchId: string;
    ordersCount: number;
    cancelledCount: number;
    grossRevenue: number;
    promoDiscounts: number;
    bonusDiscounts: number;
    deliveryFees: number;
    refundedTotal: number;
    billedTotal: number;
    onlinePaidRevenue: number;
    codRevenue: number;
    slaBreachesCount: number;
    guestKeys: Set<string>;
  }

  const buckets = new Map<string, DayBucket>();
  const getOrCreateBucket = (snapshotDate: string, branchId: string): DayBucket => {
    const key = `${snapshotDate}::${branchId}`;
    let b = buckets.get(key);
    if (!b) {
      b = {
        snapshotDate,
        branchId,
        ordersCount: 0,
        cancelledCount: 0,
        grossRevenue: 0,
        promoDiscounts: 0,
        bonusDiscounts: 0,
        deliveryFees: 0,
        refundedTotal: 0,
        billedTotal: 0,
        onlinePaidRevenue: 0,
        codRevenue: 0,
        slaBreachesCount: 0,
        guestKeys: new Set<string>(),
      };
      buckets.set(key, b);
    }
    return b;
  };

  const applyOrderToBucket = (bucket: DayBucket, o: Order) => {
    if (o.status === 'CANCELLED') {
      bucket.cancelledCount += 1;
      return;
    }
    const refunded = Number(o.refundedAmount ?? 0);
    const netOrder = Math.max(0, o.total - refunded);
    bucket.ordersCount += 1;
    bucket.grossRevenue += o.subtotal + o.deliveryFee;
    bucket.promoDiscounts += o.discountAmount;
    bucket.bonusDiscounts += o.bonusSpent;
    bucket.deliveryFees += o.deliveryFee;
    bucket.refundedTotal += refunded;
    bucket.billedTotal += o.total;
    if (
      (o.paymentMethod === 'online_tbank_sbp' || o.paymentMethod === 'online_yookassa') &&
      (o.paymentStatus === 'paid' || o.paymentStatus === 'partially_refunded')
    ) {
      bucket.onlinePaidRevenue += netOrder;
    }
    if (o.paymentMethod === 'cash' || o.paymentMethod === 'card_courier') {
      bucket.codRevenue += netOrder;
    }
    bucket.guestKeys.add(normalizeGuestKey(o));
  };

  for (const order of prodOrders) {
    const day = toIsoDate(order.createdAtMs ?? nowMs);
    applyOrderToBucket(getOrCreateBucket(day, order.branchId), order);
    applyOrderToBucket(getOrCreateBucket(day, '__all__'), order);
  }

  // Deduplicate SLA breaches by (day, branch, orderId) so warn+critical on same order counts once per day
  const slaOrderSeen = new Set<string>();
  for (const alert of slaRes.rows) {
    const day = toIsoDate(Number(alert.created_at_ms));
    const branchId = String(alert.branch_id);
    const orderId = String(alert.order_id);
    const dedupeKey = `${day}::${branchId}::${orderId}`;
    if (slaOrderSeen.has(dedupeKey)) continue;
    slaOrderSeen.add(dedupeKey);
    getOrCreateBucket(day, branchId).slaBreachesCount += 1;
    getOrCreateBucket(day, '__all__').slaBreachesCount += 1;
  }

  const distinctDays = new Set<string>();
  const rows = Array.from(buckets.values());

  await db.transaction(async (tx) => {
    for (const b of rows) {
      distinctDays.add(b.snapshotDate);
      const netRevenue = Math.max(0, roundMoney(b.billedTotal - b.refundedTotal));
      const avgCheck = b.ordersCount > 0 ? Math.round(netRevenue / b.ordersCount) : 0;
      await tx.query(
        `INSERT INTO daily_analytics_snapshots (
           snapshot_date, branch_id, orders_count, cancelled_count,
           gross_revenue, promo_discounts, bonus_discounts, delivery_fees,
           refunded_total, net_revenue, avg_check, online_paid_revenue,
           cod_revenue, sla_breaches_count, unique_guests, computed_at, computed_at_ms
         ) VALUES (
           $1, $2, $3, $4,
           $5, $6, $7, $8,
           $9, $10, $11, $12,
           $13, $14, $15, $16, $17
         )
         ON CONFLICT (snapshot_date, branch_id) DO UPDATE SET
           orders_count = EXCLUDED.orders_count,
           cancelled_count = EXCLUDED.cancelled_count,
           gross_revenue = EXCLUDED.gross_revenue,
           promo_discounts = EXCLUDED.promo_discounts,
           bonus_discounts = EXCLUDED.bonus_discounts,
           delivery_fees = EXCLUDED.delivery_fees,
           refunded_total = EXCLUDED.refunded_total,
           net_revenue = EXCLUDED.net_revenue,
           avg_check = EXCLUDED.avg_check,
           online_paid_revenue = EXCLUDED.online_paid_revenue,
           cod_revenue = EXCLUDED.cod_revenue,
           sla_breaches_count = EXCLUDED.sla_breaches_count,
           unique_guests = EXCLUDED.unique_guests,
           computed_at = EXCLUDED.computed_at,
           computed_at_ms = EXCLUDED.computed_at_ms`,
        [
          b.snapshotDate,
          b.branchId,
          b.ordersCount,
          b.cancelledCount,
          roundMoney(b.grossRevenue),
          roundMoney(b.promoDiscounts),
          roundMoney(b.bonusDiscounts),
          roundMoney(b.deliveryFees),
          roundMoney(b.refundedTotal),
          netRevenue,
          avgCheck,
          roundMoney(b.onlinePaidRevenue),
          roundMoney(b.codRevenue),
          b.slaBreachesCount,
          b.guestKeys.size,
          computedAt,
          nowMs,
        ],
      );
    }

    await appendOutboxEvent(tx, {
      eventType: 'analytics:updated',
      aggregateType: 'analytics_snapshots',
      aggregateId: todayIso,
      visibility: 'admin',
      payload: {
        daysProcessed: distinctDays.size,
        rowsUpserted: rows.length,
        builtAt: computedAt,
      },
    });
  });

  return {
    daysProcessed: distinctDays.size,
    rowsUpserted: rows.length,
    builtAt: computedAt,
  };
}

export async function computeFinancialReport(
  db: PgDatabase,
  opts: {
    allowedBranchIds?: string[];
    range: ResolvedAnalyticsRange;
    nowMs?: number;
  },
): Promise<FinancialReportResponse> {
  const { allowedBranchIds, range } = opts;
  const nowMs = opts.nowMs ?? Date.now();

  const [allBranches, allScopedOrders, promotions, snapshots] = await Promise.all([
    listBranches(db),
    listOrders(db, allowedBranchIds),
    listPromotions(db),
    listDailyAnalyticsSnapshots(db, {
      allowedBranchIds,
      fromDate: range.fromDate,
      toDate: range.toDate,
      limit: 90,
    }),
  ]);

  const branches = allowedBranchIds
    ? allBranches.filter((b) => allowedBranchIds.includes(b.id))
    : allBranches;

  // Strictly exclude test/sandbox orders across every financial metric
  const allProdOrders = allScopedOrders.filter((o) => !o.isTest);
  const periodOrders = filterOrdersByDateRange(allProdOrders, range);
  const validOrders = periodOrders.filter((o) => o.status !== 'CANCELLED');
  const cancelledOrders = periodOrders.filter((o) => o.status === 'CANCELLED');
  const validOrderIds = validOrders.map((o) => o.id);

  // Load dispatches, SLA alerts, and promotion redemptions strictly for these orders
  const dispatchByOrderId = new Map<
    string,
    { codExpected: number; codCollected: number; status: string }
  >();
  const slaOrderIdsByBranch = new Map<string, Set<string>>();
  const redemptionsByPromoId = new Map<
    string,
    { count: number; discountGiven: number; netRevenue: number }
  >();

  if (validOrderIds.length > 0) {
    const [dispatchRes, slaRes, redemptionsRes] = await Promise.all([
      db.query<{
        order_id: string;
        cod_expected: string | number;
        cod_collected: string | number;
        status: string;
        assigned_at_ms: string | number;
      }>(
        `SELECT order_id, cod_expected, cod_collected, status, assigned_at_ms
         FROM order_dispatches
         WHERE order_id = ANY($1::text[])
           AND status IN ('assigned', 'picked_up', 'delivered')
         ORDER BY assigned_at_ms DESC`,
        [validOrderIds],
      ),
      db.query<{ order_id: string; branch_id: string }>(
        `SELECT order_id, branch_id
         FROM sla_alerts
         WHERE order_id = ANY($1::text[])`,
        [validOrderIds],
      ),
      db.query<{
        promotion_id: string;
        order_id: string;
        discount_amount: string | number;
      }>(
        `SELECT promotion_id, order_id, discount_amount
         FROM promotion_redemptions
         WHERE order_id = ANY($1::text[])
           AND status = 'redeemed'`,
        [validOrderIds],
      ),
    ]);

    for (const row of dispatchRes.rows) {
      if (!dispatchByOrderId.has(row.order_id)) {
        dispatchByOrderId.set(row.order_id, {
          codExpected: Number(row.cod_expected ?? 0),
          codCollected: Number(row.cod_collected ?? 0),
          status: String(row.status),
        });
      }
    }

    for (const row of slaRes.rows) {
      const set = slaOrderIdsByBranch.get(row.branch_id) ?? new Set<string>();
      set.add(row.order_id);
      slaOrderIdsByBranch.set(row.branch_id, set);
    }

    const orderById = new Map(validOrders.map((o) => [o.id, o]));
    for (const row of redemptionsRes.rows) {
      const ord = orderById.get(row.order_id);
      if (!ord) continue;
      const netOrder = Math.max(0, ord.total - Number(ord.refundedAmount ?? 0));
      const cur = redemptionsByPromoId.get(row.promotion_id) ?? {
        count: 0,
        discountGiven: 0,
        netRevenue: 0,
      };
      cur.count += 1;
      cur.discountGiven += Number(row.discount_amount ?? 0);
      cur.netRevenue += netOrder;
      redemptionsByPromoId.set(row.promotion_id, cur);
    }
  }

  // 1. P&L Breakdown
  const foodSubtotal = roundMoney(validOrders.reduce((s, o) => s + o.subtotal, 0));
  const deliveryFees = roundMoney(validOrders.reduce((s, o) => s + o.deliveryFee, 0));
  const grossRevenue = roundMoney(foodSubtotal + deliveryFees);
  const promoDiscounts = roundMoney(validOrders.reduce((s, o) => s + o.discountAmount, 0));
  const bonusDiscounts = roundMoney(validOrders.reduce((s, o) => s + o.bonusSpent, 0));
  const billedTotal = roundMoney(validOrders.reduce((s, o) => s + o.total, 0));
  const refundedTotal = roundMoney(
    validOrders.reduce((s, o) => s + Number(o.refundedAmount ?? 0), 0),
  );
  const netRevenue = Math.max(0, roundMoney(billedTotal - refundedTotal));
  const paidOrdersCount = validOrders.filter(
    (o) =>
      o.paymentStatus === 'paid' ||
      o.paymentStatus === 'partially_refunded' ||
      o.paymentStatus === 'refunded',
  ).length;
  const cancelledAmount = roundMoney(cancelledOrders.reduce((s, o) => s + o.total, 0));

  const pnl: FinancialPnlBreakdown = {
    ordersCount: validOrders.length,
    paidOrdersCount,
    unpaidOrdersCount: validOrders.length - paidOrdersCount,
    cancelledOrdersCount: cancelledOrders.length,
    cancelledAmount,
    foodSubtotal,
    deliveryFees,
    grossRevenue,
    promoDiscounts,
    bonusDiscounts,
    billedTotal,
    refundedTotal,
    netRevenue,
    avgCheckGross: validOrders.length > 0 ? Math.round(grossRevenue / validOrders.length) : 0,
    avgCheckNet: validOrders.length > 0 ? Math.round(netRevenue / validOrders.length) : 0,
  };

  // 2. Payment Method & Courier COD Reconciliation
  const paymentReconciliation: PaymentReconciliationRow[] = PAYMENT_METHODS_ORDER.map((method) => {
    const mOrders = validOrders.filter((o) => o.paymentMethod === method);
    const billedAmount = roundMoney(mOrders.reduce((s, o) => s + o.total, 0));
    const refundedAmount = roundMoney(
      mOrders.reduce((s, o) => s + Number(o.refundedAmount ?? 0), 0),
    );
    const netAmount = Math.max(0, roundMoney(billedAmount - refundedAmount));
    const confirmedPaidAmount = roundMoney(
      mOrders
        .filter(
          (o) =>
            o.paymentStatus === 'paid' ||
            o.paymentStatus === 'partially_refunded' ||
            o.paymentStatus === 'refunded',
        )
        .reduce((s, o) => s + o.total, 0),
    );

    const isCod = method === 'cash' || method === 'card_courier';
    let codExpectedAmount = 0;
    let codCollectedAmount = 0;

    if (isCod) {
      for (const ord of mOrders) {
        const dispatch = dispatchByOrderId.get(ord.id);
        if (dispatch) {
          codExpectedAmount += dispatch.codExpected;
          codCollectedAmount += dispatch.codCollected;
        } else {
          codExpectedAmount += ord.total;
          if (ord.paymentStatus === 'paid' || ord.status === 'DELIVERED') {
            codCollectedAmount += ord.total;
          }
        }
      }
      codExpectedAmount = roundMoney(codExpectedAmount);
      codCollectedAmount = roundMoney(codCollectedAmount);
    }

    const discrepancyAmount = isCod
      ? Math.max(0, roundMoney(codExpectedAmount - codCollectedAmount))
      : Math.max(0, roundMoney(billedAmount - confirmedPaidAmount));

    return {
      method,
      label: PAYMENT_METHOD_LABELS[method],
      ordersCount: mOrders.length,
      billedAmount,
      confirmedPaidAmount,
      codExpectedAmount,
      codCollectedAmount,
      refundedAmount,
      netAmount,
      discrepancyAmount,
    };
  });

  // 3. Branch Financials
  const branchFinancials: BranchFinancialRow[] = branches.map((b) => {
    const bPeriod = periodOrders.filter((o) => o.branchId === b.id);
    const bValid = bPeriod.filter((o) => o.status !== 'CANCELLED');
    const bCancelled = bPeriod.filter((o) => o.status === 'CANCELLED');
    const bGross = roundMoney(bValid.reduce((s, o) => s + o.subtotal + o.deliveryFee, 0));
    const bPromo = roundMoney(bValid.reduce((s, o) => s + o.discountAmount, 0));
    const bBonus = roundMoney(bValid.reduce((s, o) => s + o.bonusSpent, 0));
    const bBilled = roundMoney(bValid.reduce((s, o) => s + o.total, 0));
    const bRefunded = roundMoney(
      bValid.reduce((s, o) => s + Number(o.refundedAmount ?? 0), 0),
    );
    const bNet = Math.max(0, roundMoney(bBilled - bRefunded));

    let codExpected = 0;
    let codCollected = 0;
    for (const ord of bValid) {
      if (ord.paymentMethod !== 'cash' && ord.paymentMethod !== 'card_courier') continue;
      const dispatch = dispatchByOrderId.get(ord.id);
      if (dispatch) {
        codExpected += dispatch.codExpected;
        codCollected += dispatch.codCollected;
      } else {
        codExpected += ord.total;
        if (ord.paymentStatus === 'paid' || ord.status === 'DELIVERED') {
          codCollected += ord.total;
        }
      }
    }

    return {
      branchId: b.id,
      branchName: b.name,
      ordersCount: bValid.length,
      cancelledCount: bCancelled.length,
      grossRevenue: bGross,
      promoDiscounts: bPromo,
      bonusDiscounts: bBonus,
      refundedTotal: bRefunded,
      netRevenue: bNet,
      avgCheckNet: bValid.length > 0 ? Math.round(bNet / bValid.length) : 0,
      slaBreachesCount: slaOrderIdsByBranch.get(b.id)?.size ?? 0,
      codExpected: roundMoney(codExpected),
      codCollected: roundMoney(codCollected),
    };
  });

  // 4. Channel Mix
  const channelMap = new Map<OrderSourceChannel, { ordersCount: number; netRevenue: number }>();
  for (const ord of validOrders) {
    const ch: OrderSourceChannel = ord.sourceChannel ?? 'web';
    const cur = channelMap.get(ch) ?? { ordersCount: 0, netRevenue: 0 };
    cur.ordersCount += 1;
    cur.netRevenue += Math.max(0, ord.total - Number(ord.refundedAmount ?? 0));
    channelMap.set(ch, cur);
  }
  const channelMix: ChannelMixRow[] = Array.from(channelMap.entries())
    .map(([channel, stats]) => ({
      channel,
      label: SOURCE_CHANNEL_LABELS[channel] ?? channel,
      ordersCount: stats.ordersCount,
      netRevenue: roundMoney(stats.netRevenue),
      sharePercent:
        validOrders.length > 0 ? Math.round((stats.ordersCount / validOrders.length) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.netRevenue - a.netRevenue);

  // 5. Fulfillment & Preorder Mix
  const deliveryOrdersList = validOrders.filter((o) => o.fulfillment === 'delivery');
  const pickupOrdersList = validOrders.filter((o) => o.fulfillment === 'pickup');
  const preorderOrders = validOrders.filter((o) => Boolean(o.preorderSlot && o.preorderSlot.trim())).length;

  const fulfillmentMix = {
    deliveryOrders: deliveryOrdersList.length,
    deliveryNetRevenue: roundMoney(
      deliveryOrdersList.reduce((s, o) => s + Math.max(0, o.total - Number(o.refundedAmount ?? 0)), 0),
    ),
    pickupOrders: pickupOrdersList.length,
    pickupNetRevenue: roundMoney(
      pickupOrdersList.reduce((s, o) => s + Math.max(0, o.total - Number(o.refundedAmount ?? 0)), 0),
    ),
    preorderOrders,
    asapOrders: validOrders.length - preorderOrders,
  };

  // 6. Hourly Demand (24 buckets)
  const hourlyDemand: HourlyDemandBucket[] = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: `${String(hour).padStart(2, '0')}:00`,
    ordersCount: 0,
    netRevenue: 0,
  }));
  for (const ord of validOrders) {
    const d = new Date(ord.createdAtMs ?? nowMs);
    const h = d.getHours();
    const bucket = hourlyDemand[h];
    if (bucket) {
      bucket.ordersCount += 1;
      bucket.netRevenue = roundMoney(
        bucket.netRevenue + Math.max(0, ord.total - Number(ord.refundedAmount ?? 0)),
      );
    }
  }

  // 7. Honest Guest Retention (returning = >=2 lifetime non-cancelled orders in scope)
  const lifetimeCountByGuest = new Map<string, number>();
  for (const ord of allProdOrders) {
    if (ord.status === 'CANCELLED') continue;
    const key = normalizeGuestKey(ord);
    lifetimeCountByGuest.set(key, (lifetimeCountByGuest.get(key) ?? 0) + 1);
  }
  const periodGuestOrders = new Map<string, number>();
  for (const ord of validOrders) {
    const key = normalizeGuestKey(ord);
    periodGuestOrders.set(key, (periodGuestOrders.get(key) ?? 0) + 1);
  }
  const uniqueGuests = periodGuestOrders.size;
  let returningGuests = 0;
  for (const key of periodGuestOrders.keys()) {
    if ((lifetimeCountByGuest.get(key) ?? 0) >= 2) {
      returningGuests += 1;
    }
  }
  const retention: GuestRetentionSummary = {
    uniqueGuests,
    newGuests: uniqueGuests - returningGuests,
    returningGuests,
    repeatGuestSharePercent:
      uniqueGuests > 0 ? Math.round((returningGuests / uniqueGuests) * 1000) / 10 : 0,
    avgOrdersPerGuest:
      uniqueGuests > 0 ? Math.round((validOrders.length / uniqueGuests) * 100) / 100 : 0,
  };

  // 8. Honest Promo Attribution strictly from promotion_redemptions (no seed inflation)
  const promoById = new Map(promotions.map((p) => [p.id, p]));
  const promoAttribution = Array.from(redemptionsByPromoId.entries())
    .map(([promotionId, stats]) => {
      const promo = promoById.get(promotionId);
      return {
        promotionId,
        title: promo?.title ?? promotionId,
        code: promo?.code,
        redemptionsCount: stats.count,
        discountGiven: roundMoney(stats.discountGiven),
        netRevenueAttributed: roundMoney(stats.netRevenue),
        avgCheck: stats.count > 0 ? Math.round(stats.netRevenue / stats.count) : 0,
      };
    })
    .sort((a, b) => b.netRevenueAttributed - a.netRevenueAttributed);

  return {
    period: range.period,
    fromDate: range.fromDate,
    toDate: range.toDate,
    pnl,
    paymentReconciliation,
    branchFinancials,
    channelMix,
    fulfillmentMix,
    hourlyDemand,
    retention,
    promoAttribution,
    snapshots,
    generatedAt: new Date(nowMs).toISOString(),
  };
}

export function buildFinancialReconciliationCsv(
  report: FinancialReportResponse,
  orders: Order[],
  branches: Branch[],
): string {
  const branchNameById = new Map(branches.map((b) => [b.id, b.name]));
  const lines: string[][] = [];

  // Block 1: P&L Summary
  lines.push(['РАЗДЕЛ 1: ФИНАНСОВАЯ СВОДКА (P&L)']);
  lines.push(['Период', report.period, 'С', report.fromDate ?? 'Начало', 'По', report.toDate ?? 'Сегодня']);
  lines.push(['Показатель', 'Значение']);
  lines.push(['Заказов (без отмен)', String(report.pnl.ordersCount)]);
  lines.push(['Оплаченных заказов', String(report.pnl.paidOrdersCount)]);
  lines.push(['Неоплаченных заказов', String(report.pnl.unpaidOrdersCount)]);
  lines.push(['Отменённых заказов', String(report.pnl.cancelledOrdersCount)]);
  lines.push(['Сумма отмен (₽)', String(report.pnl.cancelledAmount)]);
  lines.push(['Брутто-выручка еда + доставка (₽)', String(report.pnl.grossRevenue)]);
  lines.push(['Скидки по акциям/промокодам (₽)', String(report.pnl.promoDiscounts)]);
  lines.push(['Списано бонусов (₽)', String(report.pnl.bonusDiscounts)]);
  lines.push(['Выставлено гостям к оплате (₽)', String(report.pnl.billedTotal)]);
  lines.push(['Возвраты (₽)', String(report.pnl.refundedTotal)]);
  lines.push(['Чистая выручка Net Revenue (₽)', String(report.pnl.netRevenue)]);
  lines.push(['Средний чистый чек (₽)', String(report.pnl.avgCheckNet)]);
  lines.push([]);

  // Block 2: Payment & COD Reconciliation
  lines.push(['РАЗДЕЛ 2: СВЕРКА ОПЛАТ И КУРЬЕРСКОГО COD']);
  lines.push([
    'Способ оплаты',
    'Заказов',
    'Выставлено (₽)',
    'Подтверждено оплатой (₽)',
    'COD ожидалось (₽)',
    'COD сдано (₽)',
    'Возвраты (₽)',
    'Чистая сумма (₽)',
    'Расхождение (₽)',
  ]);
  for (const row of report.paymentReconciliation) {
    lines.push([
      row.label,
      String(row.ordersCount),
      String(row.billedAmount),
      String(row.confirmedPaidAmount),
      String(row.codExpectedAmount),
      String(row.codCollectedAmount),
      String(row.refundedAmount),
      String(row.netAmount),
      String(row.discrepancyAmount),
    ]);
  }
  lines.push([]);

  // Block 3: Branch P&L
  lines.push(['РАЗДЕЛ 3: ФИНАНСЫ И SLA ПО ФИЛИАЛАМ']);
  lines.push([
    'Филиал',
    'Заказов',
    'Отмен',
    'Брутто (₽)',
    'Промо-скидки (₽)',
    'Бонусы (₽)',
    'Возвраты (₽)',
    'Чистая выручка (₽)',
    'Средний чек (₽)',
    'Нарушений SLA',
    'COD ожидалось (₽)',
    'COD сдано (₽)',
  ]);
  for (const br of report.branchFinancials) {
    lines.push([
      br.branchName,
      String(br.ordersCount),
      String(br.cancelledCount),
      String(br.grossRevenue),
      String(br.promoDiscounts),
      String(br.bonusDiscounts),
      String(br.refundedTotal),
      String(br.netRevenue),
      String(br.avgCheckNet),
      String(br.slaBreachesCount),
      String(br.codExpected),
      String(br.codCollected),
    ]);
  }
  lines.push([]);

  // Block 4: Order-level financial ledger
  lines.push(['РАЗДЕЛ 4: ПОЗАКАЗНЫЙ ФИНАНСОВЫЙ РЕЕСТР']);
  lines.push([
    'Номер заказа',
    'Время',
    'Филиал',
    'Канал',
    'Тип',
    'Статус',
    'Оплата',
    'Статус оплаты',
    'Гость',
    'Курьер',
    'Брутто (₽)',
    'Скидка (₽)',
    'Бонусы (₽)',
    'Итого (₽)',
    'Возврат (₽)',
    'Чистая выручка (₽)',
  ]);
  for (const o of orders) {
    if (o.isTest) continue;
    const refunded = Number(o.refundedAmount ?? 0);
    const net = o.status === 'CANCELLED' ? 0 : Math.max(0, o.total - refunded);
    lines.push([
      o.orderNumber,
      o.createdAt,
      branchNameById.get(o.branchId) ?? o.branchId,
      SOURCE_CHANNEL_LABELS[o.sourceChannel ?? 'web'] ?? (o.sourceChannel ?? 'web'),
      o.fulfillment === 'delivery' ? 'Доставка' : 'Самовывоз',
      o.status,
      PAYMENT_METHOD_LABELS[o.paymentMethod] ?? o.paymentMethod,
      o.paymentStatus,
      o.customerName,
      o.courierName ?? '',
      String(o.subtotal + o.deliveryFee),
      String(o.discountAmount),
      String(o.bonusSpent),
      String(o.total),
      String(refunded),
      String(net),
    ]);
  }

  return '\uFEFF' + lines.map((row) => row.map(escapeCsvCell).join(';')).join('\r\n');
}
