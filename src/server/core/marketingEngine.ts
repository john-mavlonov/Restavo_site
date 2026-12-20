import crypto from 'node:crypto';
import type {
  BonusProgramConfig,
  BrandSettings,
  CampaignAttributionReport,
  CampaignAudiencePreview,
  CampaignAudienceRecipientPreview,
  CampaignDeliveryRecord,
  CampaignDeliveryStatus,
  Customer,
  MarketingCampaign,
  MarketingCampaignChannel,
  MarketingCampaignStatus,
  Product,
  PromotionRedemptionRecord,
  PromotionRedemptionStatus,
  PromotionRule,
  PromotionSimulationRejectedRule,
  PromotionSimulationResult,
  PromotionWithStats,
  RfmRecalculationResult,
  RfmSegment,
  RfmSegmentStat,
  RfmSummaryResponse,
  RfmThresholds,
} from '../../types/domain.ts';
import {
  INITIAL_BONUS_PROGRAM,
  INITIAL_BRAND_SETTINGS,
  INITIAL_RFM_THRESHOLDS,
} from '../../data/seedData.ts';
import { classifyRfmSegment } from '../../utils/commerceEngine.ts';
import {
  evaluatePromotionsAst,
  resolveEffectivePromotionStatus,
} from '../../utils/promotionAstEngine.ts';
import type { PgDatabase, PgQueryExecutor } from '../pg/client.ts';
import {
  getAppSetting,
  insertAppLog,
  listCampaigns,
  listCustomers,
  listProducts,
  listPromotions,
  setAppSetting,
} from '../db.ts';
import { normalizePhoneDigits } from '../loyalty.ts';
import { executeMassBonusAdjustment, normalizeBonusProgramConfig } from './bonusLedger.ts';
import { listCatalogCollections } from './catalogMerchandisingEngine.ts';
import {
  checkChannelProviderReady,
  dispatchCustomerNotification,
  getCustomerCommunicationProfile,
} from './communicationsEngine.ts';
import { appendOutboxEvent } from './outbox.ts';
import { lookupPromoCodeInRegistry } from './promoCodesEngine.ts';
import { getCompatibilityMatrixConfig, listComboSets } from './promotionCombosEngine.ts';

const ALL_RFM_SEGMENTS: RfmSegment[] = [
  'vip',
  'loyal',
  'active',
  'new',
  'cooling',
  'sleeping',
  'lost',
  'birthday_week',
];

function formatRuDateTime(ms = Date.now()): string {
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}.${yyyy} ${hh}:${min}`;
}

function parseOptionalTimestamp(raw?: string): number | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export function isPromotionWithinWindow(
  rule: Pick<PromotionRule, 'startsAt' | 'endsAt'>,
  nowMs = Date.now(),
): { ok: boolean; reason?: string } {
  const startMs = parseOptionalTimestamp(rule.startsAt);
  const endMs = parseOptionalTimestamp(rule.endsAt);
  if (startMs !== null && nowMs < startMs) {
    return { ok: false, reason: `Акция начнёт действовать с ${rule.startsAt}` };
  }
  if (endMs !== null && nowMs > endMs) {
    return { ok: false, reason: `Срок действия акции истёк (${rule.endsAt})` };
  }
  return { ok: true };
}

async function getPromotionRedemptionStatsMap(
  db: PgQueryExecutor,
): Promise<
  Map<
    string,
    {
      activeCount: number;
      releasedCount: number;
      discountTotal: number;
      revenueTotal: number;
    }
  >
> {
  const res = await db.query<{
    promotion_id: string;
    active_cnt: string | number;
    released_cnt: string | number;
    discount_sum: string | number;
    revenue_sum: string | number;
  }>(
    `SELECT
       promotion_id,
       COUNT(*) FILTER (WHERE status IN ('held', 'redeemed')) AS active_cnt,
       COUNT(*) FILTER (WHERE status = 'released') AS released_cnt,
       COALESCE(SUM(discount_amount) FILTER (WHERE status IN ('held', 'redeemed')), 0) AS discount_sum,
       COALESCE(SUM(order_total) FILTER (WHERE status IN ('held', 'redeemed')), 0) AS revenue_sum
     FROM promotion_redemptions
     GROUP BY promotion_id`,
  );

  const map = new Map<
    string,
    { activeCount: number; releasedCount: number; discountTotal: number; revenueTotal: number }
  >();
  for (const row of res.rows) {
    map.set(String(row.promotion_id), {
      activeCount: Number(row.active_cnt ?? 0),
      releasedCount: Number(row.released_cnt ?? 0),
      discountTotal: Math.round(Number(row.discount_sum ?? 0)),
      revenueTotal: Math.round(Number(row.revenue_sum ?? 0)),
    });
  }
  return map;
}

function attachStatsToPromotion(
  rule: PromotionRule,
  stats:
    | { activeCount: number; releasedCount: number; discountTotal: number; revenueTotal: number }
    | undefined,
  nowMs: number,
): PromotionWithStats {
  const liveRedemptionsCount = stats?.activeCount ?? 0;
  const liveReleasedCount = stats?.releasedCount ?? 0;
  const liveDiscountTotal = stats?.discountTotal ?? 0;
  const liveRevenueAttributed = stats?.revenueTotal ?? 0;
  const remainingTotalUses =
    typeof rule.usageLimitTotal === 'number' && rule.usageLimitTotal > 0
      ? Math.max(0, rule.usageLimitTotal - liveRedemptionsCount)
      : null;

  return {
    ...rule,
    usageCount: Math.max(rule.usageCount ?? 0, liveRedemptionsCount),
    revenueAttributed: Math.max(rule.revenueAttributed ?? 0, liveRevenueAttributed),
    liveRedemptionsCount,
    liveReleasedCount,
    liveDiscountTotal,
    liveRevenueAttributed,
    remainingTotalUses,
    isWithinSchedule: isPromotionWithinWindow(rule, nowMs).ok,
  };
}

export async function listPromotionsWithStats(
  db: PgQueryExecutor,
  nowMs = Date.now(),
): Promise<PromotionWithStats[]> {
  const [promos, statsMap] = await Promise.all([
    listPromotions(db),
    getPromotionRedemptionStatsMap(db),
  ]);
  return promos
    .map((rule) => attachStatsToPromotion(rule, statsMap.get(rule.id), nowMs))
    .sort((a, b) => b.priority - a.priority || a.title.localeCompare(b.title, 'ru'));
}

export async function upsertPromotionRule(
  db: PgDatabase,
  input: Partial<Omit<PromotionRule, 'usageLimitTotal' | 'usageLimitPerCustomer' | 'usageLimitPerPeriod'>> & {
    title?: string;
    mechanic?: PromotionRule['mechanic'];
    usageLimitTotal?: number | null;
    usageLimitPerCustomer?: number | null;
    usageLimitPerPeriod?: PromotionRule['usageLimitPerPeriod'] | null;
  },
  existingId?: string,
): Promise<
  | { ok: true; promotion: PromotionWithStats; created: boolean }
  | { ok: false; status: number; code: string; message: string }
> {
  const allPromos = await listPromotions(db);
  const existing = existingId ? allPromos.find((p) => p.id === existingId) : undefined;
  if (existingId && !existing) {
    return {
      ok: false,
      status: 404,
      code: 'PROMOTION_NOT_FOUND',
      message: 'Акция не найдена.',
    };
  }

  const normalizedCode =
    input.code !== undefined
      ? input.code.trim().toUpperCase() || undefined
      : existing?.code?.trim().toUpperCase() || undefined;

  const nextStatus =
    input.status ??
    (input.active !== undefined
      ? input.active
        ? 'active'
        : 'paused'
      : existing
        ? resolveEffectivePromotionStatus(existing)
        : 'active');
  const nextActive = input.status !== undefined ? nextStatus === 'active' : (input.active ?? existing?.active ?? true);
  const targetId = existing?.id ?? input.id ?? `promo-${crypto.randomUUID().slice(0, 8)}`;

  if (normalizedCode && nextActive) {
    const duplicate = allPromos.find(
      (p) =>
        p.id !== targetId &&
        p.active &&
        p.code &&
        p.code.trim().toUpperCase() === normalizedCode,
    );
    if (duplicate) {
      return {
        ok: false,
        status: 409,
        code: 'PROMO_CODE_DUPLICATE',
        message: `Активный промокод «${normalizedCode}» уже используется в акции «${duplicate.title}».`,
      };
    }
  }

  const startsAt =
    input.startsAt !== undefined ? input.startsAt.trim() || undefined : existing?.startsAt;
  const endsAt = input.endsAt !== undefined ? input.endsAt.trim() || undefined : existing?.endsAt;
  const startMs = parseOptionalTimestamp(startsAt);
  const endMs = parseOptionalTimestamp(endsAt);
  if (startsAt && startMs === null) {
    return {
      ok: false,
      status: 422,
      code: 'INVALID_PROMO_WINDOW',
      message: 'Некорректная дата начала акции (используйте формат YYYY-MM-DD или ISO-8601).',
    };
  }
  if (endsAt && endMs === null) {
    return {
      ok: false,
      status: 422,
      code: 'INVALID_PROMO_WINDOW',
      message: 'Некорректная дата окончания акции (используйте формат YYYY-MM-DD или ISO-8601).',
    };
  }
  if (startMs !== null && endMs !== null && startMs >= endMs) {
    return {
      ok: false,
      status: 422,
      code: 'INVALID_PROMO_WINDOW',
      message: 'Дата начала акции должна быть раньше даты окончания.',
    };
  }

  const nextRule: PromotionRule = {
    id: targetId,
    title: (input.title ?? existing?.title ?? 'Новая акция').trim(),
    description:
      input.description !== undefined ? input.description.trim() || undefined : existing?.description,
    mechanic: input.mechanic ?? existing?.mechanic ?? 'percent_discount',
    active: nextActive,
    status: nextStatus,
    visibility: input.visibility ?? existing?.visibility ?? 'public',
    value: input.value ?? existing?.value ?? 10,
    giftProductId:
      input.giftProductId !== undefined
        ? input.giftProductId.trim() || undefined
        : existing?.giftProductId,
    code: normalizedCode,
    fulfillment: input.fulfillment ?? existing?.fulfillment ?? 'all',
    branchIds: input.branchIds ?? existing?.branchIds ?? [],
    categoryIds: input.categoryIds ?? existing?.categoryIds ?? [],
    minSubtotal: input.minSubtotal ?? existing?.minSubtotal ?? 0,
    rfmSegments: input.rfmSegments ?? existing?.rfmSegments ?? [],
    daysOfWeek: input.daysOfWeek ?? existing?.daysOfWeek ?? [],
    timeFrom:
      input.timeFrom !== undefined ? input.timeFrom.trim() || undefined : existing?.timeFrom,
    timeTo: input.timeTo !== undefined ? input.timeTo.trim() || undefined : existing?.timeTo,
    startsAt,
    endsAt,
    stacking: input.stacking ?? existing?.stacking ?? 'best_for_guest',
    compatibilityGroup:
      input.compatibilityGroup !== undefined
        ? input.compatibilityGroup.trim() || undefined
        : existing?.compatibilityGroup,
    discountBase: input.discountBase ?? existing?.discountBase,
    conditionAst: input.conditionAst !== undefined ? input.conditionAst : existing?.conditionAst,
    scope: input.scope !== undefined ? input.scope : existing?.scope,
    giftConfig: input.giftConfig !== undefined ? input.giftConfig : existing?.giftConfig,
    buyGetConfig: input.buyGetConfig !== undefined ? input.buyGetConfig : existing?.buyGetConfig,
    priority: input.priority ?? existing?.priority ?? 50,
    usageCount: existing?.usageCount ?? 0,
    revenueAttributed: existing?.revenueAttributed ?? 0,
    usageLimitTotal:
      input.usageLimitTotal === null
        ? undefined
        : (input.usageLimitTotal ?? existing?.usageLimitTotal),
    usageLimitPerCustomer:
      input.usageLimitPerCustomer === null
        ? undefined
        : (input.usageLimitPerCustomer ?? existing?.usageLimitPerCustomer),
    usageLimitPerPeriod:
      input.usageLimitPerPeriod === null
        ? undefined
        : (input.usageLimitPerPeriod ?? existing?.usageLimitPerPeriod),
    revision: (existing?.revision ?? 0) + 1,
  };

  await db.query(
    `INSERT INTO promotions (id, data_json, revision)
     VALUES ($1, $2, $3)
     ON CONFLICT (id) DO UPDATE SET
       data_json = EXCLUDED.data_json,
       revision = promotions.revision + 1`,
    [nextRule.id, JSON.stringify(nextRule), nextRule.revision ?? 1],
  );

  const statsMap = await getPromotionRedemptionStatsMap(db);
  return {
    ok: true,
    promotion: attachStatsToPromotion(nextRule, statsMap.get(nextRule.id), Date.now()),
    created: !existing,
  };
}

export async function deletePromotionRule(
  db: PgDatabase,
  id: string,
): Promise<{ deleted: boolean }> {
  const res = await db.query('DELETE FROM promotions WHERE id = $1', [id]);
  return { deleted: res.rowCount > 0 };
}

export interface PromoEligibilityContext {
  customerId?: string | null;
  phoneDigits?: string;
  nowMs?: number;
  promoCode?: string;
}

export interface PromoEligibilityResult {
  eligiblePromos: PromotionRule[];
  rejectedRules: PromotionSimulationRejectedRule[];
  promoCodeError?: string;
  promoCodeErrorCode?: string;
}

export async function filterEligiblePromotions(
  db: PgQueryExecutor,
  promos: PromotionRule[],
  ctx: PromoEligibilityContext,
): Promise<PromoEligibilityResult> {
  const nowMs = ctx.nowMs ?? Date.now();
  const normalizedPhone = ctx.phoneDigits ? normalizePhoneDigits(ctx.phoneDigits) : '';
  const normalizedCode = (ctx.promoCode ?? '').trim().toUpperCase();

  const statsMap = await getPromotionRedemptionStatsMap(db);
  const registryLookup = normalizedCode
    ? await lookupPromoCodeInRegistry(db, normalizedCode, {
        customerId: ctx.customerId,
        phoneDigits: normalizedPhone,
        nowMs,
      })
    : { found: false, eligible: false };

  // Per-customer active redemption counts per promotion
  const perCustomerCounts = new Map<string, number>();
  if (ctx.customerId || normalizedPhone) {
    const custRes = await db.query<{ promotion_id: string; cnt: string | number }>(
      `SELECT promotion_id, COUNT(*) AS cnt
       FROM promotion_redemptions
       WHERE status IN ('held', 'redeemed')
         AND (
           ($1::text IS NOT NULL AND customer_id = $1)
           OR ($2::text != '' AND phone_digits = $2)
         )
       GROUP BY promotion_id`,
      [ctx.customerId ?? null, normalizedPhone],
    );
    for (const row of custRes.rows) {
      perCustomerCounts.set(String(row.promotion_id), Number(row.cnt ?? 0));
    }
  }

  // First-order check (non-cancelled, non-test orders for this customer/phone)
  let priorNonCancelledOrders = 0;
  const hasFirstOrderRule = promos.some((p) => p.active && p.mechanic === 'first_order');
  if (hasFirstOrderRule && (ctx.customerId || normalizedPhone)) {
    const ordRow = await db.queryOne<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt
       FROM orders
       WHERE COALESCE(is_test, FALSE) = FALSE
         AND status != 'CANCELLED'
         AND (
           ($1::text IS NOT NULL AND customer_id = $1)
           OR ($2::text != '' AND REGEXP_REPLACE(customer_phone, '\\D', '', 'g') = $2)
         )`,
      [ctx.customerId ?? null, normalizedPhone],
    );
    priorNonCancelledOrders = Number(ordRow?.cnt ?? 0);
  }

  const eligiblePromos: PromotionRule[] = [];
  const rejectedRules: PromotionSimulationRejectedRule[] = [];
  let matchedExplicitCodeRule: PromotionRule | undefined;
  let explicitCodeRejectReason: string | undefined;
  let explicitCodeRejectCode: string | undefined;

  if (registryLookup.found && !registryLookup.eligible) {
    explicitCodeRejectReason = registryLookup.errorMessage ?? `Промокод «${normalizedCode}» недоступен.`;
    explicitCodeRejectCode = registryLookup.errorCode;
  }

  for (const rule of promos) {
    const isDirectCodeMatch = Boolean(
      normalizedCode && rule.code && rule.code.trim().toUpperCase() === normalizedCode,
    );
    const isRegistryCodeMatch = Boolean(
      normalizedCode && registryLookup.found && registryLookup.promotionId === rule.id,
    );
    const isCodeMatch = isDirectCodeMatch || isRegistryCodeMatch;
    if (isCodeMatch) {
      matchedExplicitCodeRule = rule;
    }

    if (isRegistryCodeMatch && !registryLookup.eligible) {
      rejectedRules.push({
        promotionId: rule.id,
        title: rule.title,
        reason: explicitCodeRejectReason ?? `Промокод «${normalizedCode}» недоступен.`,
      });
      continue;
    }

    if (!rule.active) {
      if (isCodeMatch) {
        explicitCodeRejectReason = `Промокод «${normalizedCode}» сейчас отключён.`;
      }
      continue;
    }

    const windowCheck = isPromotionWithinWindow(rule, nowMs);
    if (!windowCheck.ok) {
      const reason = windowCheck.reason ?? 'Акция вне срока действия.';
      rejectedRules.push({ promotionId: rule.id, title: rule.title, reason });
      if (isCodeMatch) explicitCodeRejectReason = reason;
      continue;
    }

    if (rule.mechanic === 'first_order' && priorNonCancelledOrders > 0) {
      const reason = 'Акция действует только на первый заказ гостя.';
      rejectedRules.push({ promotionId: rule.id, title: rule.title, reason });
      if (isCodeMatch) explicitCodeRejectReason = reason;
      continue;
    }

    const totalUsed = statsMap.get(rule.id)?.activeCount ?? 0;
    if (
      typeof rule.usageLimitTotal === 'number' &&
      rule.usageLimitTotal > 0 &&
      totalUsed >= rule.usageLimitTotal
    ) {
      const reason = `Исчерпан общий лимит активаций (${rule.usageLimitTotal}).`;
      rejectedRules.push({ promotionId: rule.id, title: rule.title, reason });
      if (isCodeMatch) explicitCodeRejectReason = reason;
      continue;
    }

    if (typeof rule.usageLimitPerCustomer === 'number' && rule.usageLimitPerCustomer > 0) {
      const custUsed = perCustomerCounts.get(rule.id) ?? 0;
      if (custUsed >= rule.usageLimitPerCustomer) {
        const reason = `Достигнут лимит использований на одного гостя (${rule.usageLimitPerCustomer}).`;
        rejectedRules.push({ promotionId: rule.id, title: rule.title, reason });
        if (isCodeMatch) explicitCodeRejectReason = reason;
        continue;
      }
    }

    // If matched via managed multi-code registry, expose normalizedCode on the rule clone for AST evaluation
    if (isRegistryCodeMatch && registryLookup.eligible) {
      eligiblePromos.push({ ...rule, code: normalizedCode });
    } else {
      eligiblePromos.push(rule);
    }
  }

  let promoCodeError: string | undefined;
  let promoCodeErrorCode: string | undefined;
  if (normalizedCode) {
    if (registryLookup.found && !registryLookup.eligible) {
      promoCodeError = explicitCodeRejectReason;
      promoCodeErrorCode = explicitCodeRejectCode;
    } else if (!matchedExplicitCodeRule) {
      promoCodeError = `Промокод «${normalizedCode}» не найден.`;
    } else if (explicitCodeRejectReason) {
      promoCodeError = explicitCodeRejectReason;
      promoCodeErrorCode = explicitCodeRejectCode;
    }
  }

  return { eligiblePromos, rejectedRules, promoCodeError, promoCodeErrorCode };
}

async function syncPromotionCountersTx(
  exec: PgQueryExecutor,
  promotionIds: string[],
): Promise<void> {
  if (promotionIds.length === 0) return;
  const uniqueIds = Array.from(new Set(promotionIds));
  for (const promoId of uniqueIds) {
    const row = await exec.queryOne<{ data_json: string }>(
      'SELECT data_json FROM promotions WHERE id = $1',
      [promoId],
    );
    if (!row?.data_json) continue;
    const agg = await exec.queryOne<{ cnt: string | number; rev: string | number }>(
      `SELECT
         COUNT(*) AS cnt,
         COALESCE(SUM(order_total), 0) AS rev
       FROM promotion_redemptions
       WHERE promotion_id = $1 AND status IN ('held', 'redeemed')`,
      [promoId],
    );
    const parsed = JSON.parse(row.data_json) as PromotionRule;
    parsed.usageCount = Number(agg?.cnt ?? 0);
    parsed.revenueAttributed = Math.round(Number(agg?.rev ?? 0));
    await exec.query(
      'UPDATE promotions SET data_json = $1, revision = revision + 1 WHERE id = $2',
      [JSON.stringify(parsed), promoId],
    );
  }
}

export async function recordPromotionRedemptions(
  db: PgDatabase,
  input: {
    appliedRules: { id: string; title: string; savings: number }[];
    promoCode?: string;
    orderId: string;
    orderNumber: string;
    customerId?: string | null;
    customerPhone: string;
    orderTotal: number;
    status: 'held' | 'redeemed';
  },
): Promise<number> {
  if (input.appliedRules.length === 0) return 0;
  const nowMs = Date.now();
  const createdAt = formatRuDateTime(nowMs);
  const phoneDigits = normalizePhoneDigits(input.customerPhone);
  const normalizedCode = input.promoCode?.trim().toUpperCase() || null;

  let inserted = 0;
  await db.transaction(async (tx) => {
    for (const applied of input.appliedRules) {
      const res = await tx.query(
        `INSERT INTO promotion_redemptions (
           id, promotion_id, promo_code, order_id, order_number,
           customer_id, phone_digits, discount_amount, order_total,
           status, created_at, created_at_ms, updated_at_ms
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         ON CONFLICT (promotion_id, order_id) DO NOTHING`,
        [
          `pred-${crypto.randomUUID().slice(0, 10)}`,
          applied.id,
          normalizedCode,
          input.orderId,
          input.orderNumber,
          input.customerId ?? null,
          phoneDigits,
          Math.max(0, Math.round(applied.savings)),
          Math.max(0, Math.round(input.orderTotal)),
          input.status,
          createdAt,
          nowMs,
          nowMs,
        ],
      );
      if (res.rowCount > 0) inserted += 1;
    }
    await syncPromotionCountersTx(
      tx,
      input.appliedRules.map((r) => r.id),
    );
  });

  return inserted;
}

export async function capturePromotionRedemptionsForOrder(
  db: PgDatabase,
  orderId: string,
): Promise<number> {
  const nowMs = Date.now();
  const res = await db.query(
    `UPDATE promotion_redemptions
     SET status = 'redeemed', updated_at_ms = $1
     WHERE order_id = $2 AND status = 'held'`,
    [nowMs, orderId],
  );
  return res.rowCount;
}

export async function releasePromotionRedemptionsForOrder(
  db: PgDatabase,
  orderId: string,
): Promise<number> {
  const nowMs = Date.now();
  let released = 0;
  await db.transaction(async (tx) => {
    const affected = await tx.query<{ promotion_id: string }>(
      `UPDATE promotion_redemptions
       SET status = 'released', updated_at_ms = $1
       WHERE order_id = $2 AND status IN ('held', 'redeemed')
       RETURNING promotion_id`,
      [nowMs, orderId],
    );
    released = affected.rows.length;
    if (released > 0) {
      await syncPromotionCountersTx(
        tx,
        affected.rows.map((r) => String(r.promotion_id)),
      );
    }
  });
  return released;
}

export async function listPromotionRedemptions(
  db: PgQueryExecutor,
  opts?: { promotionId?: string; limit?: number },
): Promise<PromotionRedemptionRecord[]> {
  const safeLimit = Math.max(1, Math.min(300, Math.round(opts?.limit ?? 100)));
  const promos = await listPromotions(db);
  const titleMap = new Map(promos.map((p) => [p.id, p.title]));

  const res = opts?.promotionId
    ? await db.query<Record<string, unknown>>(
        `SELECT * FROM promotion_redemptions
         WHERE promotion_id = $1
         ORDER BY created_at_ms DESC
         LIMIT $2`,
        [opts.promotionId, safeLimit],
      )
    : await db.query<Record<string, unknown>>(
        `SELECT * FROM promotion_redemptions
         ORDER BY created_at_ms DESC
         LIMIT $1`,
        [safeLimit],
      );

  return res.rows.map((r) => ({
    id: String(r.id),
    promotionId: String(r.promotion_id),
    promotionTitle: titleMap.get(String(r.promotion_id)),
    promoCode: r.promo_code ? String(r.promo_code) : undefined,
    orderId: r.order_id ? String(r.order_id) : null,
    orderNumber: String(r.order_number ?? ''),
    customerId: r.customer_id ? String(r.customer_id) : null,
    phoneDigits: String(r.phone_digits ?? ''),
    discountAmount: Math.round(Number(r.discount_amount ?? 0)),
    orderTotal: Math.round(Number(r.order_total ?? 0)),
    status: String(r.status) as PromotionRedemptionStatus,
    createdAt: String(r.created_at),
    createdAtMs: Number(r.created_at_ms),
    updatedAtMs: Number(r.updated_at_ms),
  }));
}

export async function simulatePromotionsServer(
  db: PgQueryExecutor,
  input: {
    branchId: string;
    fulfillment: 'delivery' | 'pickup';
    promoCode?: string;
    customerId?: string;
    customerPhone?: string;
    customerSegment?: RfmSegment;
    ordersCount?: number;
    isBirthdayWindow?: boolean;
    paymentMethod?: string;
    sourceChannel?: string;
    selectedGiftProductIds?: string[];
    previouslyGrantedGiftProductIds?: string[];
    explicitComboIds?: string[];
    includeCombos?: boolean;
    baseDeliveryFee: number;
    currentDayOfWeek?: number;
    currentTimeHHMM?: string;
    items: {
      lineId?: string;
      productId: string;
      variantId?: string;
      categoryId?: string;
      unitPrice?: number;
      modifierSurcharge?: number;
      quantity: number;
    }[];
  },
): Promise<PromotionSimulationResult> {
  const [promos, products, brand, bonusCfg, matrix, combos, collections] = await Promise.all([
    listPromotions(db),
    listProducts(db),
    getAppSetting<BrandSettings>(db, 'brand_settings', INITIAL_BRAND_SETTINGS),
    getAppSetting<BonusProgramConfig>(db, 'bonus_program', INITIAL_BONUS_PROGRAM),
    getCompatibilityMatrixConfig(db),
    input.includeCombos === false
      ? Promise.resolve([])
      : listComboSets(db, { activeOnly: true, branchId: input.branchId }),
    listCatalogCollections(db, { onlyVisible: true }).catch(() => []),
  ]);

  const productMap = new Map<string, Product>(products.map((p) => [p.id, p]));
  const productNameById = new Map<string, string>(products.map((p) => [p.id, p.name]));

  // Map product -> collection IDs for AST & scope filters
  const productCollectionsMap = new Map<string, string[]>();
  for (const col of collections) {
    const manualIds = col.manualProductIds ?? [];
    for (const pid of manualIds) {
      const list = productCollectionsMap.get(pid) ?? [];
      list.push(col.id);
      productCollectionsMap.set(pid, list);
    }
  }

  // Build in-stock product set for branch (stop-list check for gift auto-replacement)
  const inStockProductIds = new Set<string>();
  for (const prod of products) {
    const ov = prod.branchOverrides.find((o) => o.branchId === input.branchId);
    const available = ov ? ov.inStock : prod.inStock;
    if (available) inStockProductIds.add(prod.id);
  }

  const evalItems = input.items.map((item, idx) => {
    const found = productMap.get(item.productId);
    const branchOverride = found?.branchOverrides.find((ov) => ov.branchId === input.branchId);
    return {
      lineId: item.lineId?.trim() || `line-${idx + 1}`,
      productId: item.productId,
      productName: found?.name,
      variantId: item.variantId,
      categoryId: item.categoryId || found?.categoryId || 'unknown',
      collectionIds: productCollectionsMap.get(item.productId) ?? [],
      unitPrice:
        typeof item.unitPrice === 'number'
          ? item.unitPrice
          : (branchOverride?.localPrice ?? found?.price ?? 0),
      modifierSurcharge: item.modifierSurcharge ?? 0,
      quantity: item.quantity,
    };
  });

  const now = new Date();
  const jsDay = now.getDay(); // 0=Sun..6=Sat -> 1=Mon..7=Sun
  const currentDayOfWeek = input.currentDayOfWeek ?? (jsDay === 0 ? 7 : jsDay);
  const currentTimeHHMM =
    input.currentTimeHHMM ??
    `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  const eligibility = await filterEligiblePromotions(db, promos, {
    customerId: input.customerId,
    phoneDigits: input.customerPhone,
    promoCode: input.promoCode,
    nowMs: now.getTime(),
  });

  const normalizedBonus = normalizeBonusProgramConfig(bonusCfg);

  return evaluatePromotionsAst(eligibility.eligiblePromos, {
    items: evalItems,
    fulfillment: input.fulfillment,
    branchId: input.branchId,
    promoCode: input.promoCode || undefined,
    customerSegment: input.customerSegment ?? 'new',
    ordersCount: input.ordersCount,
    isBirthdayWindow: input.isBirthdayWindow,
    paymentMethod: input.paymentMethod,
    sourceChannel: input.sourceChannel,
    currentDayOfWeek,
    currentTimeHHMM,
    baseDeliveryFee: input.baseDeliveryFee,
    maxDiscountCapPercent: brand.maxDiscountCapPercent,
    matrix,
    combos,
    explicitComboIds: input.explicitComboIds,
    selectedGiftProductIds: input.selectedGiftProductIds,
    previouslyGrantedGiftProductIds: input.previouslyGrantedGiftProductIds,
    inStockProductIds,
    productNameById,
    bonusExcludedCategoryIds: normalizedBonus.excludedCategoryIds,
    bonusExcludedProductIds: normalizedBonus.excludedProductIds ?? [],
    preRejectedRules: eligibility.rejectedRules,
    prePromoCodeError: eligibility.promoCodeError,
  });
}

// ============================================================================
// ARC-133: HONEST SERVER-SIDE RFM ENGINE
// ============================================================================

export function isBirthdayWithinDays(
  birthdayRaw: string | undefined,
  nowMs = Date.now(),
  windowDays = 7,
): boolean {
  if (!birthdayRaw || !birthdayRaw.trim()) return false;
  const raw = birthdayRaw.trim();
  let month = 0;
  let day = 0;

  const isoMatch = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  const ruMatch = raw.match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?$/);
  if (isoMatch) {
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else if (ruMatch) {
    day = Number(ruMatch[1]);
    month = Number(ruMatch[2]);
  } else {
    return false;
  }

  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const now = new Date(nowMs);
  const year = now.getFullYear();
  const candidates = [
    Date.UTC(year - 1, month - 1, day),
    Date.UTC(year, month - 1, day),
    Date.UTC(year + 1, month - 1, day),
  ];
  const todayUtc = Date.UTC(year, now.getMonth(), now.getDate());
  const msPerDay = 24 * 60 * 60 * 1000;
  return candidates.some((ts) => Math.abs(ts - todayUtc) <= windowDays * msPerDay);
}

export function classifyCustomerRfm(
  customer: Pick<Customer, 'ordersCount' | 'totalSpent' | 'daysSinceLastOrder' | 'birthday'>,
  thresholds: RfmThresholds,
  nowMs = Date.now(),
): RfmSegment {
  const baseSegment = classifyRfmSegment(customer, thresholds);
  if (baseSegment !== 'lost' && isBirthdayWithinDays(customer.birthday, nowMs, 7)) {
    return 'birthday_week';
  }
  return baseSegment;
}

function buildRfmDistribution(customers: Customer[]): RfmSegmentStat[] {
  return ALL_RFM_SEGMENTS.map((seg) => {
    const list = customers.filter((c) => c.segment === seg);
    const totalSpent = list.reduce((sum, c) => sum + c.totalSpent, 0);
    const avgCheck =
      list.length > 0
        ? Math.round(list.reduce((sum, c) => sum + c.avgCheck, 0) / list.length)
        : 0;
    const telegramReachable = list.filter((c) => c.telegramConnected).length;
    const smsReachable = list.filter((c) => normalizePhoneDigits(c.phone).length >= 10).length;
    return {
      segment: seg,
      count: list.length,
      totalSpent: Math.round(totalSpent),
      avgCheck,
      telegramReachable,
      smsReachable,
    };
  });
}

export async function getRfmSummary(db: PgQueryExecutor): Promise<RfmSummaryResponse> {
  const [thresholds, customers, lastRecalc] = await Promise.all([
    getAppSetting<RfmThresholds>(db, 'rfm_thresholds', INITIAL_RFM_THRESHOLDS),
    listCustomers(db),
    getAppSetting<string | null>(db, 'rfm_last_recalculated_at', null),
  ]);

  return {
    thresholds,
    totalCustomers: customers.length,
    distribution: buildRfmDistribution(customers),
    lastRecalculatedAt: lastRecalc ?? undefined,
  };
}

export async function recalculateAllRfmSegments(
  db: PgDatabase,
  overrideThresholds?: RfmThresholds,
  actorName = 'Система',
): Promise<RfmRecalculationResult> {
  const thresholds =
    overrideThresholds ??
    (await getAppSetting<RfmThresholds>(db, 'rfm_thresholds', INITIAL_RFM_THRESHOLDS));

  if (overrideThresholds) {
    await setAppSetting<RfmThresholds>(db, 'rfm_thresholds', overrideThresholds);
  }

  const customers = await listCustomers(db);
  const nowMs = Date.now();
  let updatedCount = 0;

  const updatedCustomers: Customer[] = [];
  await db.transaction(async (tx) => {
    for (const c of customers) {
      const nextSegment = classifyCustomerRfm(c, thresholds, nowMs);
      if (nextSegment !== c.segment) {
        await tx.query(
          'UPDATE customers SET segment = $1, revision = revision + 1 WHERE id = $2',
          [nextSegment, c.id],
        );
        updatedCount += 1;
        updatedCustomers.push({ ...c, segment: nextSegment });
      } else {
        updatedCustomers.push(c);
      }
    }
  });

  const recalculatedAt = new Date(nowMs).toISOString();
  await setAppSetting<string>(db, 'rfm_last_recalculated_at', recalculatedAt);

  await insertAppLog(
    db,
    'INFO',
    'RFM',
    `Пересчёт RFM (${actorName}): проверено ${customers.length} гостей, изменили сегмент ${updatedCount} (cooling>=${thresholds.coolingDays}д, sleeping>=${thresholds.sleepingDays}д, lost>=${thresholds.lostDays}д, VIP>=${thresholds.vipMinLtv}₽, loyal>=${thresholds.loyalMinOrders} зак.)`,
  );

  await appendOutboxEvent(db, {
    eventType: 'customers:updated',
    aggregateType: 'rfm',
    aggregateId: 'all',
    visibility: 'admin',
    payload: { updatedCount, scannedCount: customers.length, ts: nowMs },
  });

  return {
    thresholds,
    scannedCount: customers.length,
    updatedCount,
    distribution: buildRfmDistribution(updatedCustomers),
    recalculatedAt,
  };
}

// ============================================================================
// ARC-134 & ARC-135: HONEST MARKETING CAMPAIGNS & REAL ATTRIBUTION
// ============================================================================

export async function previewCampaignAudience(
  db: PgQueryExecutor,
  input: {
    targetSegment: RfmSegment;
    channel: MarketingCampaignChannel;
    burningBonusAmount?: number;
  },
): Promise<CampaignAudiencePreview> {
  const [allCustomers, readiness] = await Promise.all([
    listCustomers(db),
    checkChannelProviderReady(db, input.channel),
  ]);

  const matched = allCustomers.filter((c) => c.segment === input.targetSegment);
  let reachableCount = 0;
  let skippedCount = 0;
  const sampleRecipients: CampaignAudienceRecipientPreview[] = [];

  for (const c of matched) {
    const profile = await getCustomerCommunicationProfile(db, c.id);
    let reachable = false;
    let skipReason: string | undefined;

    if (!profile.marketingOptIn || profile.marketingChannels[input.channel] === false) {
      skipReason = 'Гость отписан от маркетинговых рассылок';
    } else if (input.channel === 'telegram_bot' || input.channel === 'telegram_mini_app') {
      if (profile.telegramChatId) {
        reachable = true;
      } else if (!c.telegramConnected) {
        skipReason = 'Telegram не подключён у гостя';
      } else {
        skipReason = 'Нет подтверждённого Telegram chat_id (гость не запускал бота/TMA)';
      }
    } else if (input.channel === 'sms_ru') {
      const digits = normalizePhoneDigits(c.phone);
      if (digits.length >= 10) {
        reachable = true;
      } else {
        skipReason = 'Некорректный номер телефона';
      }
    } else if (input.channel === 'email_smtp') {
      if (profile.email && profile.email.includes('@')) {
        reachable = true;
      } else {
        skipReason = 'Не указан email гостя';
      }
    } else if (input.channel === 'web_push') {
      if (profile.pushSubscriptions.length > 0) {
        reachable = true;
      } else {
        skipReason = 'Нет активной Web Push подписки';
      }
    } else {
      // cabinet_inbox
      reachable = true;
    }

    if (reachable) {
      reachableCount += 1;
    } else {
      skippedCount += 1;
    }

    if (sampleRecipients.length < 15) {
      sampleRecipients.push({
        customerId: c.id,
        name: c.name,
        phone: c.phone,
        segment: c.segment,
        reachable,
        skipReason,
      });
    }
  }

  const bonusPerGuest = Math.max(0, Math.round(input.burningBonusAmount ?? 0));
  return {
    targetSegment: input.targetSegment,
    channel: input.channel,
    matchedCustomersCount: matched.length,
    reachableCount,
    skippedCount,
    channelReady: readiness.ready,
    channelWarning: readiness.ready ? undefined : readiness.reason,
    estimatedBonusBudget: reachableCount * bonusPerGuest,
    sampleRecipients,
  };
}

export async function listMarketingCampaigns(db: PgQueryExecutor): Promise<MarketingCampaign[]> {
  const list = await listCampaigns(db);
  return list.sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));
}

export async function launchMarketingCampaign(
  db: PgDatabase,
  input: {
    name: string;
    targetSegment: RfmSegment;
    channel: MarketingCampaignChannel;
    fallbackChannel?: MarketingCampaignChannel;
    subject?: string;
    message: string;
    promoCode?: string;
    utmCampaign?: string;
    budgetRub?: number;
    attributionWindowDays?: number;
    burningBonusAmount?: number;
    burningBonusDays?: number;
    strictProviderCheck?: boolean;
    ignoreQuietHours?: boolean;
    ignoreFrequencyCap?: boolean;
  },
  actor: { id?: string; name: string },
): Promise<
  | {
      ok: true;
      campaign: MarketingCampaign;
      deliveries: CampaignDeliveryRecord[];
    }
  | {
      ok: false;
      status: number;
      code: string;
      message: string;
    }
> {
  const providerCheck = await checkChannelProviderReady(db, input.channel);
  const enforceStrictBlock =
    input.strictProviderCheck === true ||
    input.channel === 'email_smtp' ||
    input.channel === 'web_push';
  if (enforceStrictBlock && !providerCheck.ready) {
    return {
      ok: false,
      status: 422,
      code: 'CHANNEL_PROVIDER_NOT_CONFIGURED',
      message:
        providerCheck.reason ||
        `Провайдер канала «${input.channel}» не настроен. Настройте канал перед запуском кампании.`,
    };
  }

  const nowMs = Date.now();
  const campaignId = `cmp-${crypto.randomUUID().slice(0, 10)}`;
  const promoCode = input.promoCode?.trim().toUpperCase() || undefined;
  const utmCampaign = input.utmCampaign?.trim() || undefined;
  const budgetRub = Math.max(0, Math.round(input.budgetRub ?? 0));
  const attributionWindowDays = Math.max(1, Math.min(90, Math.round(input.attributionWindowDays ?? 30)));
  const burningBonusAmount = Math.max(0, Math.round(input.burningBonusAmount ?? 0));
  const burningBonusDays = Math.max(1, Math.round(input.burningBonusDays ?? 7));

  const [allCustomers, rawProgram] = await Promise.all([
    listCustomers(db),
    getAppSetting<BonusProgramConfig>(db, 'bonus_program', INITIAL_BONUS_PROGRAM),
  ]);

  const matched = allCustomers.filter((c) => c.segment === input.targetSegment);

  // 1. Grant real FIFO burning bonus lots to matched audience if configured
  let bonusGrantedTotal = 0;
  const bonusGrantedByCustomer = new Map<string, number>();
  if (burningBonusAmount > 0 && matched.length > 0) {
    const program = normalizeBonusProgramConfig(rawProgram);
    const massResult = await executeMassBonusAdjustment(
      db,
      {
        customerIds: matched.map((c) => c.id),
        delta: burningBonusAmount,
        reason: `Сгорающие бонусы по кампании «${input.name}» (действуют ${burningBonusDays} дн.)`,
        actorName: actor.name,
        expirationDays: burningBonusDays,
        batchId: campaignId,
      },
      program,
    );
    bonusGrantedTotal = Math.max(0, massResult.totalDelta);
    for (const item of massResult.items) {
      bonusGrantedByCustomer.set(item.customerId, burningBonusAmount);
    }
  }

  // 2. Dispatch honestly to each matched customer via unified communicationsEngine
  let sentCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  let lastError: string | undefined;
  const fullMessage = promoCode
    ? `${input.message.trim()}\nПромокод: ${promoCode}`
    : input.message.trim();

  const deliveries: CampaignDeliveryRecord[] = [];

  for (const customer of matched) {
    const deliveryId = `cdlv-${crypto.randomUUID().slice(0, 10)}`;
    const phoneDigits = normalizePhoneDigits(customer.phone);
    const bonusGranted = bonusGrantedByCustomer.get(customer.id) ?? 0;

    const dispatch = await dispatchCustomerNotification(db, {
      customer,
      channel: input.channel,
      fallbackChannel: input.fallbackChannel,
      category: 'marketing',
      subject: input.subject || input.name,
      message: fullMessage,
      promoCode,
      campaignId,
      ignoreQuietHours: input.ignoreQuietHours ?? true,
      ignoreFrequencyCap: input.ignoreFrequencyCap ?? false,
      nowMs,
    });

    const status: CampaignDeliveryStatus = dispatch.status;
    const providerMessageId = dispatch.providerMessageId ?? null;
    const errorMessage = dispatch.errorMessage;
    let sentAtMs: number | null = null;

    if (status === 'sent' || status === 'delivered') {
      sentAtMs = Date.now();
      sentCount += 1;
    } else if (status === 'failed') {
      failedCount += 1;
      lastError = errorMessage || lastError;
    } else {
      skippedCount += 1;
    }

    const createdAt = formatRuDateTime(nowMs);
    await db.query(
      `INSERT INTO campaign_deliveries (
         id, campaign_id, customer_id, customer_name, phone_digits,
         channel, status, provider_message_id, error_message,
         bonus_granted, promo_code, created_at, created_at_ms, sent_at_ms
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (campaign_id, customer_id) DO NOTHING`,
      [
        deliveryId,
        campaignId,
        customer.id,
        customer.name,
        phoneDigits,
        dispatch.usedChannel,
        status,
        providerMessageId,
        errorMessage.slice(0, 300),
        bonusGranted,
        promoCode ?? null,
        createdAt,
        nowMs,
        sentAtMs,
      ],
    );

    deliveries.push({
      id: deliveryId,
      campaignId,
      customerId: customer.id,
      customerName: customer.name,
      phoneDigits,
      channel: dispatch.usedChannel,
      status,
      providerMessageId,
      errorMessage,
      bonusGranted,
      promoCode: promoCode ?? null,
      createdAt,
      createdAtMs: nowMs,
      sentAtMs,
    });
  }

  let finalStatus: MarketingCampaignStatus;
  if (matched.length === 0) {
    finalStatus = 'failed';
    lastError = 'В выбранном RFM-сегменте нет гостей.';
  } else if (sentCount > 0 && failedCount === 0 && skippedCount === 0) {
    finalStatus = 'sent';
  } else if (sentCount > 0) {
    finalStatus = 'partial';
  } else {
    finalStatus = 'failed';
    if (!lastError) {
      lastError = 'Ни один получатель не смог принять сообщение (проверьте канал, согласия и контакты гостей).';
    }
  }

  const campaign: MarketingCampaign = {
    id: campaignId,
    name: input.name.trim(),
    targetSegment: input.targetSegment,
    channel: input.channel,
    fallbackChannel: input.fallbackChannel,
    subject: input.subject?.trim() || undefined,
    message: input.message.trim(),
    promoCode,
    utmCampaign,
    budgetRub: budgetRub > 0 ? budgetRub : undefined,
    attributionWindowDays,
    burningBonusAmount: burningBonusAmount > 0 ? burningBonusAmount : undefined,
    burningBonusDays: burningBonusAmount > 0 ? burningBonusDays : undefined,
    sentCount,
    ordersConverted: 0,
    revenueGenerated: 0,
    refundedRevenue: 0,
    netRevenueGenerated: 0,
    roiPercent: null,
    status: finalStatus,
    createdAt: formatRuDateTime(nowMs),
    targetCount: matched.length,
    failedCount,
    skippedCount,
    bonusGrantedTotal,
    createdAtMs: nowMs,
    completedAt: new Date().toISOString(),
    lastError,
  };

  await db.query(
    `INSERT INTO campaigns (id, data_json)
     VALUES ($1, $2)
     ON CONFLICT (id) DO UPDATE SET data_json = EXCLUDED.data_json`,
    [campaign.id, JSON.stringify(campaign)],
  );

  await insertAppLog(
    db,
    finalStatus === 'failed' ? 'WARN' : 'INFO',
    'Campaigns',
    `Кампания «${campaign.name}» (${campaign.channel}, сегмент ${campaign.targetSegment}): аудитория ${matched.length}, доставлено ${sentCount}, ошибок ${failedCount}, пропущено ${skippedCount}${bonusGrantedTotal > 0 ? `, начислено ${bonusGrantedTotal} Б` : ''}`,
  );

  await appendOutboxEvent(db, {
    eventType: 'marketing:updated',
    aggregateType: 'campaign',
    aggregateId: campaign.id,
    visibility: 'admin',
    payload: { campaignId: campaign.id, status: campaign.status, sentCount, ts: Date.now() },
  });

  return { ok: true, campaign, deliveries };
}

export async function listCampaignDeliveries(
  db: PgQueryExecutor,
  campaignId: string,
  limit = 200,
): Promise<CampaignDeliveryRecord[]> {
  const safeLimit = Math.max(1, Math.min(500, Math.round(limit)));
  const res = await db.query<Record<string, unknown>>(
    `SELECT * FROM campaign_deliveries
     WHERE campaign_id = $1
     ORDER BY created_at_ms DESC, customer_name ASC
     LIMIT $2`,
    [campaignId, safeLimit],
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    campaignId: String(r.campaign_id),
    customerId: r.customer_id ? String(r.customer_id) : null,
    customerName: String(r.customer_name ?? ''),
    phoneDigits: String(r.phone_digits ?? ''),
    channel: String(r.channel) as MarketingCampaignChannel,
    status: String(r.status) as CampaignDeliveryStatus,
    providerMessageId: r.provider_message_id ? String(r.provider_message_id) : null,
    errorMessage: String(r.error_message ?? ''),
    bonusGranted: Number(r.bonus_granted ?? 0),
    promoCode: r.promo_code ? String(r.promo_code) : null,
    createdAt: String(r.created_at),
    createdAtMs: Number(r.created_at_ms),
    sentAtMs: r.sent_at_ms !== null && r.sent_at_ms !== undefined ? Number(r.sent_at_ms) : null,
  }));
}

export async function reconcileCampaignAttribution(
  db: PgDatabase,
  campaignId?: string,
): Promise<CampaignAttributionReport> {
  const allCampaigns = await listMarketingCampaigns(db);
  const targetList = campaignId
    ? allCampaigns.filter((c) => c.id === campaignId)
    : allCampaigns;

  const updatedCampaigns: MarketingCampaign[] = [];

  for (const camp of targetList) {
    const windowDays = Math.max(1, Math.min(90, camp.attributionWindowDays ?? 30));
    const attributionWindowMs = windowDays * 24 * 60 * 60 * 1000;
    const startMs = camp.createdAtMs ?? 0;
    const endMs = startMs > 0 ? startMs + attributionWindowMs : Date.now() + attributionWindowMs;

    const deliveredRes = await db.query<{ customer_id: string }>(
      `SELECT DISTINCT customer_id
       FROM campaign_deliveries
       WHERE campaign_id = $1 AND status IN ('sent', 'delivered') AND customer_id IS NOT NULL`,
      [camp.id],
    );
    const deliveredCustomerIds = deliveredRes.rows.map((r) => String(r.customer_id));

    let ordersConverted = 0;
    let grossRevenue = 0;
    let refundedRevenue = 0;

    if (deliveredCustomerIds.length > 0 || camp.promoCode || camp.utmCampaign) {
      const ordersRes = await db.query<{
        id: string;
        total: string | number;
        refunded_sum: string | number;
      }>(
        `SELECT o.id,
                o.total,
                GREATEST(
                  COALESCE((SELECT SUM(ro.amount_rub) FROM refund_operations ro WHERE ro.order_id = o.id AND ro.status = 'succeeded'), 0),
                  COALESCE((SELECT SUM(p.refunded_amount) FROM payments p WHERE p.order_id = o.id), 0)
                ) AS refunded_sum
         FROM orders o
         WHERE COALESCE(o.is_test, FALSE) = FALSE
           AND o.status != 'CANCELLED'
           AND o.created_at_ms >= $1
           AND o.created_at_ms <= $2
           AND (
             (array_length($3::text[], 1) IS NOT NULL AND o.customer_id = ANY($3::text[]))
             OR o.campaign_id = $4
             OR ($5::text != '' AND LOWER(COALESCE(o.utm_campaign, '')) = LOWER($5))
             OR (
               $6::text != ''
               AND (
                 EXISTS (
                   SELECT 1 FROM promotion_redemptions pr
                   WHERE pr.order_id = o.id
                     AND pr.status IN ('held', 'redeemed')
                     AND UPPER(COALESCE(pr.promo_code, '')) = UPPER($6)
                 )
                 OR EXISTS (
                   SELECT 1 FROM promo_code_reservations pcr
                   WHERE pcr.order_id = o.id
                     AND pcr.status IN ('held', 'redeemed')
                     AND UPPER(COALESCE(pcr.code, '')) = UPPER($6)
                 )
               )
             )
           )`,
        [
          startMs,
          endMs,
          deliveredCustomerIds,
          camp.id,
          camp.utmCampaign ?? '',
          camp.promoCode ?? '',
        ],
      );

      ordersConverted = ordersRes.rows.length;
      for (const row of ordersRes.rows) {
        const orderTotal = Math.max(0, Number(row.total ?? 0));
        const orderRefunded = Math.min(orderTotal, Math.max(0, Number(row.refunded_sum ?? 0)));
        grossRevenue += orderTotal;
        refundedRevenue += orderRefunded;
      }
    }

    const netRevenueGenerated = Math.max(0, Math.round(grossRevenue - refundedRevenue));
    const roundedRefunded = Math.round(refundedRevenue);
    const totalCost = Math.max(0, Math.round((camp.budgetRub ?? 0) + (camp.bonusGrantedTotal ?? 0)));
    const roiPercent =
      totalCost > 0 ? Math.round(((netRevenueGenerated - totalCost) / totalCost) * 100) : null;

    const updated: MarketingCampaign = {
      ...camp,
      ordersConverted,
      revenueGenerated: netRevenueGenerated,
      refundedRevenue: roundedRefunded,
      netRevenueGenerated,
      roiPercent,
    };
    await db.query('UPDATE campaigns SET data_json = $1 WHERE id = $2', [
      JSON.stringify(updated),
      camp.id,
    ]);
    updatedCampaigns.push(updated);
  }

  return {
    reconciledCampaigns: updatedCampaigns.length,
    updatedCampaigns,
    reconciledAt: new Date().toISOString(),
  };
}
