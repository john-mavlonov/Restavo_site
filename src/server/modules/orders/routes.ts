import crypto from 'crypto';
import type { Express, Request } from 'express';
import {
  consumeSseTicket,
  extractClientMeta,
  issueSseTicket,
  requireAuth,
  requirePermission,
  type AuthenticatedRequest,
} from '../../auth.ts';
import {
  computeRecordDiff,
  formatRevisionEtag,
  parseExpectedRevision,
  sendApiError,
} from '../../core/apiErrors.ts';
import {
  AdminManualOrderCreateSchema,
  AdminOrderEditSchema,
  CartCheckoutPolicyPatchSchema,
  CartRepeatOrderSchema,
  CartRevalidateSchema,
  CheckoutConfirmRequestSchema,
  CheckoutPolicyPatchSchema,
  CheckoutQuoteRequestSchema,
  OrderCancelSchema,
  OrderPaymentSwitchSchema,
  OrderRefundSchema,
  OrderStatusPatchSchema,
  OrderTransferSchema,
  PublicOrderCreateSchema,
} from '../../core/contracts.ts';
import {
  captureCheckoutHoldsForOrder,
  computeQuoteHash,
  computeQuoteStaleDiff,
  createCheckoutHolds,
  DEFAULT_CHECKOUT_POLICY,
  getCheckoutQuoteById,
  insertOrderRevision,
  listOrderRevisions,
  markQuoteConfirmed,
  markQuoteExpired,
  normalizeCheckoutPolicy,
  resolveAllowedPaymentMethods,
  saveCheckoutQuote,
  updatePaymentHoldForOrder,
} from '../../core/checkoutPipeline.ts';
import { recordSecurityAnomaly } from '../../core/defenseInDepth.ts';
import { executeIdempotent, extractIdempotencyKey } from '../../core/idempotency.ts';
import { dispatchOutgoingWebhookEvent } from '../../core/integrationsEngine.ts';
import { enqueueJob } from '../../core/jobQueue.ts';
import { assertNewOrderAllowedByLicense, getInstanceId } from '../../core/licensing.ts';
import {
  checkPreorderSlotCapacity,
  computeBranchKitchenLoads,
  syncDispatchOnOrderStatusChange,
  unassignCourierFromOrder,
} from '../../core/logisticsEngine.ts';
import {
  canAccessBranch,
  createApprovalRequest,
  hasEffectivePermission,
  projectOrderForAccess,
  resolveAuthorizedBranchScope,
  resolveEffectiveAccess,
} from '../../core/rbac.ts';
import {
  appendOutboxEvent,
  getOutboxReplayEvents,
  getOutboxStats,
} from '../../core/outbox.ts';
import { getRequestId } from '../../core/requestContext.ts';
import { ALLOWED_ORDER_STATUSES, sanitizeString } from '../../core/sanitize.ts';
import {
  paginateAndSort,
  PaginationQuerySchema,
  parseZodOrRespond,
} from '../../core/validation.ts';
import { dispatchPendingOutbox } from '../../core/workerRunner.ts';
import {
  creditOrderCashbackOnDelivered,
  findCustomerByPhoneDigits,
  getAppSetting,
  getCustomerById,
  getDb,
  getOrderById,
  getOrderByNumber,
  getPaymentByOrderId,
  insertAppLog,
  insertNewOrder,
  listBranches,
  listCategories,
  listModifierGroups,
  listOrders,
  listProducts,
  listPromotions,
  recordFunnelEvent,
  refundOrderBonusOnCancel,
  setAppSetting,
  transferOrderToBranchWithRevision,
  updateOrderCompositionWithRevision,
  updateOrderPaymentMethod,
  updateOrderStatusWithRevision,
  type PgDatabase,
} from '../../db.ts';
import { computeMaxSpendableBonus } from '../../loyalty.ts';
import { captureOrderBonusHold, normalizeBonusProgramConfig } from '../../core/bonusLedger.ts';
import {
  filterEligiblePromotions,
  isBirthdayWithinDays,
  recordPromotionRedemptions,
  releasePromotionRedemptionsForOrder,
} from '../../core/marketingEngine.ts';
import { getCompatibilityMatrixConfig, listComboSets } from '../../core/promotionCombosEngine.ts';
import {
  attachOrderToPromoCodeReservation,
  claimPersonalOfferAtomic,
  releasePersonalOfferClaimsForOrder,
  releasePromoCodeReservationById,
  releasePromoCodeReservationsForOrder,
  reservePromoCodeAtomic,
} from '../../core/promoCodesEngine.ts';
import { getSmsGatewayConfig, verifyManagedGuestSession } from '../../core/smsGuestAuth.ts';
import { settleReferralOnOrderEvent } from '../../core/guestCabinetEngine.ts';
import {
  consumeBranchStockForOrder,
  restoreBranchStockForCancelledOrder,
} from '../../core/kitchenShiftsEngine.ts';
import { registerKdsShiftsRoutes } from './kdsShiftsRoutes.ts';
import { createPaymentSession, executeOrderRefund, refundOrderPayment } from '../../payments.ts';
import {
  DEFAULT_PAYMENT_METHODS_CONFIG,
  evaluateAllowedPaymentMethods,
  normalizePaymentMethodsConfig,
} from '../../core/paymentGateway.ts';
import { formatSseFrame, sseHub } from '../../sseHub.ts';
import { sendOrderToBranchTelegram, syncOrderTelegramMessage } from '../../telegram.ts';
import { INITIAL_BONUS_PROGRAM, INITIAL_BRAND_SETTINGS } from '../../../data/seedData.ts';
import {
  buildCanonicalCartKey,
  calculateProductPriceWithModifiers,
  DEFAULT_CART_CHECKOUT_POLICY,
  evaluatePromotions,
  formatModifierSummaryLabels,
  isModifierOptionAvailable,
  resolveEffectiveModifierGroups,
  resolveProductAvailability,
  type SelectedModifiersMap,
} from '../../../utils/commerceEngine.ts';
import { evaluatePromotionsAst } from '../../../utils/promotionAstEngine.ts';
import {
  evaluateBranchAvailability,
  isValidPreorderSlot,
  resolveDeliveryAutoBranch,
} from '../../../utils/deliveryEngine.ts';
import type {
  BonusProgramConfig,
  Branch,
  BrandSettings,
  CartCheckoutPolicy,
  CartRevalidateItemDiff,
  CartRevalidateItemStatus,
  CartRevalidateResponse,
  CheckoutConfirmResponse,
  CheckoutPolicyConfig,
  CheckoutQuoteItemSnapshot,
  CheckoutQuoteSnapshot,
  Customer,
  DeliveryCheckResult,
  FulfillmentType,
  OnlinePaymentProvider,
  OrderAdjustmentType,
  OrderItem,
  OrderItemModifierSummary,
  OrderPaymentRecoveryResponse,
  OrderSourceChannel,
  OrderStatus,
  PaymentMethod,
  PaymentSessionInfo,
  RepeatOrderConflict,
  RepeatOrderResponse,
  RepeatOrderRestoredLine,
} from '../../../types/domain.ts';
import type { z } from 'zod';

type ParsedPublicOrderInput = z.infer<typeof PublicOrderCreateSchema>;
type ParsedQuoteInput = z.infer<typeof CheckoutQuoteRequestSchema>;
type ParsedConfirmInput = z.infer<typeof CheckoutConfirmRequestSchema>;

interface PublicOrderOutcome {
  ok: true;
  status: number;
  body: Record<string, unknown>;
}

interface PublicOrderFailure {
  ok: false;
  status: number;
  code: string;
  category: 'validation' | 'business' | 'conflict' | 'not_found' | 'auth';
  message: string;
  context?: Record<string, unknown>;
}

interface EvaluatedQuoteSuccess {
  ok: true;
  snapshot: CheckoutQuoteSnapshot;
  serverItems: OrderItem[];
  branch: Branch;
  deliveryCheck: DeliveryCheckResult | null;
  authGuest: Customer | null;
  policy: CheckoutPolicyConfig;
  appliedPromoIds: string[];
  appliedPromoRules: { id: string; title: string; savings: number }[];
  appliedPersonalOfferTypes: ('first_order' | 'birthday')[];
}

function buildSelectionsFromInput(
  line: ParsedPublicOrderInput['items'][number],
): Record<string, Record<string, number>> {
  if (line.selections && Object.keys(line.selections).length > 0) {
    return line.selections;
  }
  const map: Record<string, Record<string, number>> = {};
  if (line.selectedModifiers && line.selectedModifiers.length > 0) {
    for (const mod of line.selectedModifiers) {
      if (!map[mod.groupId]) map[mod.groupId] = {};
      map[mod.groupId][mod.optionId] = mod.quantity ?? 1;
    }
  }
  return map;
}

async function loadCheckoutPolicy(db: PgDatabase): Promise<CheckoutPolicyConfig> {
  const raw = await getAppSetting<Partial<CheckoutPolicyConfig>>(
    db,
    'checkout_policy',
    DEFAULT_CHECKOUT_POLICY,
  );
  return normalizeCheckoutPolicy(raw);
}

async function evaluateCheckoutQuote(
  db: PgDatabase,
  req: Request,
  input: {
    branchId?: string;
    fulfillment: FulfillmentType;
    address?: string;
    lat?: number | null;
    lon?: number | null;
    promoCode?: string;
    paymentMethod: PaymentMethod;
    bonusToSpend?: number;
    preorderSlot?: string;
    customerPhone?: string;
    sourceChannel?: OrderSourceChannel;
    isTest?: boolean;
    items: ParsedPublicOrderInput['items'];
  },
  opts: {
    allowWhenClosed?: boolean;
    skipAddressRequirement?: boolean;
    quoteIdOverride?: string;
  } = {},
): Promise<EvaluatedQuoteSuccess | PublicOrderFailure> {
  // ARC-165: Server-side license mode enforcement on new order intake
  if (!input.isTest) {
    const licenseGuard = await assertNewOrderAllowedByLicense(db);
    if (!licenseGuard.allowed) {
      return {
        ok: false,
        status: 402,
        code: licenseGuard.code,
        category: 'business',
        message: licenseGuard.message,
      };
    }
  }

  const policy = await loadCheckoutPolicy(db);
  const branchId = input.branchId ?? '';
  const fulfillment: FulfillmentType = input.fulfillment;
  const address = (input.address ?? '').trim();
  const promoCode = (input.promoCode ?? '').trim();
  const paymentMethod: PaymentMethod = input.paymentMethod;
  const preorderSlot = (input.preorderSlot ?? '').trim();
  const sourceChannel: OrderSourceChannel = input.sourceChannel ?? (input.isTest ? 'sandbox_preview' : 'web');
  const isTest = Boolean(input.isTest);

  if (fulfillment === 'delivery' && !address && !opts.skipAddressRequirement && policy.requireDeliveryDetails) {
    return {
      ok: false,
      status: 422,
      code: 'DELIVERY_ADDRESS_REQUIRED',
      category: 'validation',
      message: 'Укажите адрес доставки.',
    };
  }

  const rawLat = input.lat ?? null;
  const rawLon = input.lon ?? null;
  const deliveryCoords =
    rawLat != null && rawLon != null && Number.isFinite(rawLat) && Number.isFinite(rawLon)
      ? { lat: rawLat, lon: rawLon }
      : undefined;

  const branches = await listBranches(db);
  const preDeliveryCheck =
    fulfillment === 'delivery' && address
      ? resolveDeliveryAutoBranch(branches, address, deliveryCoords, 0)
      : null;

  if (preDeliveryCheck?.outOfZone && !opts.allowWhenClosed) {
    return {
      ok: false,
      status: 400,
      code: 'OUT_OF_DELIVERY_ZONE',
      category: 'business',
      message: preDeliveryCheck.message,
    };
  }

  const effectiveBranchId =
    fulfillment === 'delivery' && !opts.allowWhenClosed
      ? preDeliveryCheck?.resolvedBranchId || branchId
      : branchId;

  const branch = branches.find((b) => b.id === effectiveBranchId) ?? branches[0];
  if (!branch) {
    return {
      ok: false,
      status: 404,
      code: 'BRANCH_NOT_FOUND',
      category: 'not_found',
      message: 'Филиал не найден.',
    };
  }

  if (!opts.allowWhenClosed) {
    const availability = evaluateBranchAvailability(branch);
    if (availability.state === 'paused') {
      return {
        ok: false,
        status: 400,
        code: 'BRANCH_PAUSED',
        category: 'business',
        message: `Филиал «${branch.name}» временно поставлен на паузу. Выберите другой филиал.`,
      };
    }
    if (preorderSlot) {
      if (!branch.preorderEnabled) {
        return {
          ok: false,
          status: 400,
          code: 'PREORDER_DISABLED',
          category: 'business',
          message: `В филиале «${branch.name}» предзаказ ко времени отключён.`,
        };
      }
      if (!isValidPreorderSlot(branch, preorderSlot)) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_PREORDER_SLOT',
          category: 'business',
          message: 'Выбранный слот предзаказа недоступен или уже истёк. Выберите другой интервал.',
        };
      }
      if (!isTest) {
        const slotCheck = await checkPreorderSlotCapacity(db, branch, preorderSlot);
        if (!slotCheck.ok) {
          return {
            ok: false,
            status: 422,
            code: 'PREORDER_SLOT_FULL',
            category: 'business',
            message: `Слот предзаказа «${preorderSlot}» уже заполнен (${slotCheck.usedCount}/${slotCheck.capacity}). Выберите другой интервал.`,
          };
        }
      }
    } else if (!availability.canOrderNow) {
      return {
        ok: false,
        status: 400,
        code: 'BRANCH_CLOSED',
        category: 'business',
        message: availability.canPreorder
          ? `Филиал «${branch.name}» сейчас закрыт (${availability.label}). Оформите предзаказ ко времени.`
          : `Филиал «${branch.name}» сейчас закрыт (${availability.label}).`,
      };
    } else if (!isTest) {
      // Chapter 13 (ARC-137): Enforce kitchen capacity throttling on ASAP orders
      const [kitchenLoad] = await computeBranchKitchenLoads(db, [branch]);
      if (kitchenLoad && !kitchenLoad.canAcceptAsap) {
        return {
          ok: false,
          status: 422,
          code: 'BRANCH_KITCHEN_OVERLOADED',
          category: 'business',
          message: branch.preorderEnabled
            ? `Кухня филиала «${branch.name}» сейчас перегружена (${kitchenLoad.activeKitchenOrders}/${kitchenLoad.maxActiveKitchenOrders}). Выберите предзаказ на удобное время.`
            : `Кухня филиала «${branch.name}» временно перегружена (${kitchenLoad.activeKitchenOrders}/${kitchenLoad.maxActiveKitchenOrders}). Попробуйте позже.`,
        };
      }
    }

    if (fulfillment === 'delivery' && !branch.deliveryEnabled) {
      return {
        ok: false,
        status: 400,
        code: 'DELIVERY_DISABLED',
        category: 'business',
        message: `В филиале «${branch.name}» доставка отключена. Доступен самовывоз.`,
      };
    }
    if (fulfillment === 'pickup' && !branch.pickupEnabled) {
      return {
        ok: false,
        status: 400,
        code: 'PICKUP_DISABLED',
        category: 'business',
        message: `В филиале «${branch.name}» самовывоз временно отключён.`,
      };
    }
  }

  const branchAllowedMethods = resolveAllowedPaymentMethods(branch);
  const rawPaymentMethodsCfg = await getAppSetting<import('../../../types/domain.ts').PaymentMethodsConfig>(
    db,
    'payment_methods_config',
    DEFAULT_PAYMENT_METHODS_CONFIG,
  );
  const paymentMethodsCfg = normalizePaymentMethodsConfig(rawPaymentMethodsCfg);

  const [catalogProducts, categories, modifierGroups] = await Promise.all([
    listProducts(db),
    listCategories(db),
    listModifierGroups(db),
  ]);
  const categoriesById = new Map(categories.map((c) => [c.id, c]));
  const serverItems: OrderItem[] = [];
  const quoteItems: CheckoutQuoteItemSnapshot[] = [];
  const evalItems: { productId: string; categoryId: string; unitPrice: number; quantity: number }[] = [];

  for (const line of input.items) {
    const qty = line.quantity;
    const product = catalogProducts.find((p) => p.id === line.productId);
    if (!product) {
      return {
        ok: false,
        status: 400,
        code: 'PRODUCT_NOT_FOUND',
        category: 'business',
        message: 'Один из выбранных товаров не найден в меню.',
      };
    }

    const override = product.branchOverrides.find((o) => o.branchId === branch.id);
    const availability = resolveProductAvailability(product, branch.id);
    if (!availability.orderable) {
      return {
        ok: false,
        status: 400,
        code: availability.reason === 'hard_block' ? 'PRODUCT_HARD_BLOCKED' : 'PRODUCT_OUT_OF_STOCK',
        category: 'business',
        message: availability.message || `Блюдо «${product.name}» сейчас недоступно для заказа.`,
        context: { productId: product.id, productName: product.name, reason: availability.reason },
      };
    }

    const category = categoriesById.get(product.categoryId);
    const productGroups = resolveEffectiveModifierGroups(
      product,
      category,
      modifierGroups,
      line.variantId,
    );
    const selections = buildSelectionsFromInput(line);
    const calc = calculateProductPriceWithModifiers(
      product,
      productGroups,
      selections,
      {
        branchLocalPrice: override?.localPrice,
        branchId: branch.id,
        variantId: line.variantId,
      },
    );

    if (!calc.valid) {
      return {
        ok: false,
        status: 422,
        code: 'INVALID_MODIFIERS',
        category: 'validation',
        message: calc.validationErrors[0] || `Выберите обязательные опции для «${product.name}».`,
        context: { productId: product.id, productName: product.name },
      };
    }

    const matchedVariant = line.variantId
      ? product.variants?.find((v) => v.id === line.variantId)
      : undefined;
    const modifiers: OrderItemModifierSummary[] = calc.summaryLines;
    evalItems.push({
      productId: product.id,
      categoryId: product.categoryId,
      unitPrice: calc.unitPrice,
      quantity: qty,
    });
    serverItems.push({
      id: `itm-${crypto.randomUUID().slice(0, 8)}`,
      productId: product.id,
      productName: product.name,
      variantId: matchedVariant?.id ?? line.variantId,
      variantName: matchedVariant?.name,
      quantity: qty,
      unitPrice: calc.unitPrice,
      modifiers,
      selectionsSnapshot: calc.normalizedSelections,
      kitchenModifications: calc.kitchenModifications,
      unitWeightGrams: calc.weightGrams,
      unitKcal: calc.kcal,
      missingNutritionData: calc.missingNutritionData,
    });
    quoteItems.push({
      productId: product.id,
      productName: product.name,
      variantId: matchedVariant?.id ?? line.variantId,
      variantName: matchedVariant?.name,
      quantity: qty,
      unitPrice: calc.unitPrice,
      lineTotal: calc.unitPrice * qty,
      modifiers,
      selectionsSnapshot: calc.normalizedSelections,
      kitchenModifications: calc.kitchenModifications,
      unitWeightGrams: calc.weightGrams,
      unitKcal: calc.kcal,
      missingNutritionData: calc.missingNutritionData,
    });
  }

  const [brand, bonusProgram, allPromos] = await Promise.all([
    getAppSetting<BrandSettings>(db, 'brand_settings', INITIAL_BRAND_SETTINGS),
    getAppSetting<BonusProgramConfig>(db, 'bonus_program', INITIAL_BONUS_PROGRAM),
    listPromotions(db),
  ]);
  const activePromos = allPromos.filter((p) => p.active);
  const subtotalRaw = evalItems.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);

  const deliveryCheck =
    fulfillment === 'delivery' && address
      ? resolveDeliveryAutoBranch(branches, address, deliveryCoords, subtotalRaw)
      : null;

  if (deliveryCheck?.outOfZone && !opts.allowWhenClosed) {
    return {
      ok: false,
      status: 400,
      code: 'OUT_OF_DELIVERY_ZONE',
      category: 'business',
      message: deliveryCheck.message,
    };
  }
  if (deliveryCheck && deliveryCheck.belowMinOrder && !opts.allowWhenClosed) {
    const missing = Math.max(1, deliveryCheck.minOrderAmount - subtotalRaw);
    return {
      ok: false,
      status: 400,
      code: 'BELOW_MIN_ORDER_AMOUNT',
      category: 'business',
      message: `Минимальная сумма заказа для зоны «${deliveryCheck.zone?.name ?? 'Доставка'}» — ${deliveryCheck.minOrderAmount} ₽ (добавьте ещё ${missing} ₽).`,
    };
  }

  const baseDeliveryFee = fulfillment === 'pickup' ? 0 : (deliveryCheck?.deliveryFee ?? (opts.allowWhenClosed ? 0 : 190));

  const authHeader = req.headers.authorization;
  const guestPrincipal =
    authHeader && authHeader.startsWith('Bearer ')
      ? await verifyManagedGuestSession(db, authHeader.slice('Bearer '.length).trim())
      : null;
  const authGuest = guestPrincipal ? await getCustomerById(db, guestPrincipal.customerId) : null;
  const matchedCustomer =
    authGuest ?? (input.customerPhone ? await findCustomerByPhoneDigits(db, input.customerPhone) : null);

  // ARC-122: Enforce optional mandatory guest authentication before checkout
  const smsConfig = await getSmsGatewayConfig(db);
  if (
    !isTest &&
    sourceChannel !== 'manual_operator' &&
    sourceChannel !== 'sandbox_preview' &&
    smsConfig.requireAuthForCheckout &&
    !authGuest
  ) {
    return {
      ok: false,
      status: 401,
      code: 'GUEST_AUTH_REQUIRED',
      category: 'auth',
      message: 'Для оформления заказа подтвердите номер телефона в личном кабинете гостя.',
    };
  }

  const normalizedBonusProgram = normalizeBonusProgramConfig(bonusProgram);

  // Chapter 12 (ARC-132): Enforce promo schedule windows, total/per-customer usage limits & first-order rules
  const nowDate = new Date();
  const jsDay = nowDate.getDay();
  const currentDayOfWeek = jsDay === 0 ? 7 : jsDay;
  const currentTimeHHMM = `${String(nowDate.getHours()).padStart(2, '0')}:${String(nowDate.getMinutes()).padStart(2, '0')}`;

  const eligibility = await filterEligiblePromotions(db, activePromos, {
    customerId: matchedCustomer?.id ?? null,
    phoneDigits: input.customerPhone || matchedCustomer?.phone || '',
    nowMs: nowDate.getTime(),
    promoCode: promoCode || undefined,
  });

  if (promoCode && eligibility.promoCodeError) {
    const isConflictPromo =
      eligibility.promoCodeErrorCode === 'PROMO_CODE_EXHAUSTED' ||
      eligibility.promoCodeErrorCode === 'PROMO_CODE_CUSTOMER_LIMIT' ||
      eligibility.promoCodeErrorCode === 'PROMO_CODE_EXPIRED';
    return {
      ok: false,
      status: isConflictPromo ? 409 : 422,
      code: isConflictPromo && eligibility.promoCodeErrorCode ? eligibility.promoCodeErrorCode : 'PROMO_NOT_ELIGIBLE',
      category: isConflictPromo ? 'conflict' : 'validation',
      message: eligibility.promoCodeError,
    };
  }

  const [promoMatrix, activeCombos] = await Promise.all([
    getCompatibilityMatrixConfig(db),
    listComboSets(db, { activeOnly: true, branchId: branch.id }),
  ]);

  const promoResult = evaluatePromotionsAst(eligibility.eligiblePromos, {
    items: evalItems.map((it, idx) => ({
      lineId: `line-${idx + 1}`,
      productId: it.productId,
      categoryId: it.categoryId,
      unitPrice: it.unitPrice,
      quantity: it.quantity,
    })),
    fulfillment,
    branchId: branch.id,
    promoCode: promoCode || undefined,
    customerSegment: matchedCustomer?.segment ?? 'new',
    ordersCount: matchedCustomer?.ordersCount ?? 0,
    isBirthdayWindow: isBirthdayWithinDays(matchedCustomer?.birthday, nowDate.getTime(), 7),
    sourceChannel,
    paymentMethod,
    currentDayOfWeek,
    currentTimeHHMM,
    baseDeliveryFee,
    maxDiscountCapPercent: brand.maxDiscountCapPercent,
    matrix: promoMatrix,
    combos: activeCombos,
    bonusExcludedCategoryIds: normalizedBonusProgram.excludedCategoryIds,
    bonusExcludedProductIds: normalizedBonusProgram.excludedProductIds ?? [],
  });

  const requestedBonus = input.bonusToSpend ?? 0;
  let bonusSpent = 0;
  if (!isTest && requestedBonus > 0 && authGuest) {
    if (!normalizedBonusProgram.allowSpendingWithPromos && promoResult.discountAmount > 0) {
      return {
        ok: false,
        status: 422,
        code: 'BONUS_PROMO_CONFLICT',
        category: 'validation',
        message: 'По правилам программы лояльности списание бонусов не суммируется с промокодами и акциями.',
      };
    }
    const foodAfterDiscount = Math.max(0, promoResult.subtotal - promoResult.discountAmount);
    const bonusBase = normalizedBonusProgram.allowSpendingOnDelivery
      ? foodAfterDiscount + promoResult.deliveryFee
      : foodAfterDiscount;
    const maxAllowed = computeMaxSpendableBonus(
      bonusBase,
      authGuest.bonusBalance,
      normalizedBonusProgram,
    );
    bonusSpent = Math.min(requestedBonus, maxAllowed);
  }

  const total = Math.max(
    0,
    promoResult.subtotal - promoResult.discountAmount - bonusSpent + promoResult.deliveryFee,
  );

  // ARC-112: Unified server-side payment methods resolver (global + branch overrides + channel/fulfillment/preorder/amount/zone/segment/categories)
  const paymentMethodEval = evaluateAllowedPaymentMethods(paymentMethodsCfg, {
    branchId: branch.id,
    fulfillment,
    isPreorder: Boolean(preorderSlot),
    sourceChannel,
    totalRub: total,
    zoneId: deliveryCheck?.zone?.id ?? null,
    customerSegment: authGuest?.segment ?? null,
    categoryIds: Array.from(new Set(evalItems.map((pi) => pi.categoryId))),
    branchAllowedMethods,
  });
  const allowedPaymentMethods = paymentMethodEval.allowedMethods;
  if (total > 0 && !allowedPaymentMethods.includes(paymentMethod)) {
    return {
      ok: false,
      status: 422,
      code: 'PAYMENT_METHOD_NOT_ALLOWED',
      category: 'validation',
      message:
        paymentMethodEval.rejectedReasons[paymentMethod] ||
        `Выбранный способ оплаты недоступен в филиале «${branch.name}».`,
      context: { allowedPaymentMethods, rejectedReasons: paymentMethodEval.rejectedReasons },
    };
  }

  const nowMs = Date.now();
  const expiresAtMs = nowMs + policy.quoteTtlMinutes * 60_000;
  const quoteId = opts.quoteIdOverride ?? `qt-${crypto.randomUUID().slice(0, 12)}`;
  const quoteHash = computeQuoteHash({
    branchId: branch.id,
    fulfillment,
    preorderSlot: preorderSlot || undefined,
    promoCode: promoCode || undefined,
    paymentMethod,
    subtotal: promoResult.subtotal,
    discountAmount: promoResult.discountAmount,
    bonusSpent,
    deliveryFee: promoResult.deliveryFee,
    total,
    items: quoteItems,
  });

  const snapshot: CheckoutQuoteSnapshot = {
    quoteId,
    quoteHash,
    status: 'active',
    branchId: branch.id,
    branchName: branch.name,
    fulfillment,
    sourceChannel,
    isTest,
    address: fulfillment === 'delivery' ? address || undefined : undefined,
    preorderSlot: preorderSlot || undefined,
    promoCode: promoCode || undefined,
    appliedPromoTitle: promoResult.appliedRules[0]?.title,
    paymentMethod,
    allowedPaymentMethods,
    items: quoteItems,
    subtotal: promoResult.subtotal,
    discountAmount: promoResult.discountAmount,
    bonusSpent,
    deliveryFee: promoResult.deliveryFee,
    total,
    isZeroAmount: total === 0,
    createdAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString(),
    expiresAtMs,
  };

  const appliedRuleIdSet = new Set(promoResult.appliedRules.map((r) => r.id));
  const appliedPersonalOfferTypes = Array.from(
    new Set(
      eligibility.eligiblePromos
        .filter((p) => appliedRuleIdSet.has(p.id) && (p.mechanic === 'first_order' || p.mechanic === 'birthday'))
        .map((p) => p.mechanic as 'first_order' | 'birthday'),
    ),
  );

  return {
    ok: true,
    snapshot,
    serverItems,
    branch,
    deliveryCheck,
    authGuest,
    policy,
    appliedPromoIds: promoResult.appliedRules.map((r) => r.id),
    appliedPromoRules: promoResult.appliedRules,
    appliedPersonalOfferTypes,
  };
}

async function confirmCheckoutFromEvaluated(
  db: PgDatabase,
  req: Request,
  evaluated: EvaluatedQuoteSuccess,
  confirmInput: {
    customerName: string;
    customerPhone: string;
    address?: string;
    comment?: string;
    paymentMethod?: PaymentMethod;
    utmSource?: string;
    utmMedium?: string;
    utmCampaign?: string;
  },
  opts: {
    actorName: string;
    isTest?: boolean;
  },
): Promise<PublicOrderOutcome | PublicOrderFailure> {
  const { snapshot, serverItems, branch, deliveryCheck, authGuest, policy } = evaluated;
  const isTest = Boolean(opts.isTest ?? snapshot.isTest);
  const paymentMethod: PaymentMethod = confirmInput.paymentMethod ?? snapshot.paymentMethod;

  if (!snapshot.allowedPaymentMethods.includes(paymentMethod)) {
    return {
      ok: false,
      status: 422,
      code: 'PAYMENT_METHOD_NOT_ALLOWED',
      category: 'validation',
      message: `Способ оплаты «${paymentMethod}» недоступен для филиала «${branch.name}».`,
    };
  }

  const finalAddress =
    snapshot.fulfillment === 'delivery'
      ? (confirmInput.address?.trim() || snapshot.address || undefined)
      : undefined;

  if (snapshot.fulfillment === 'delivery' && !finalAddress && policy.requireDeliveryDetails && snapshot.sourceChannel !== 'manual_operator') {
    return {
      ok: false,
      status: 422,
      code: 'DELIVERY_ADDRESS_REQUIRED',
      category: 'validation',
      message: 'Укажите адрес доставки.',
    };
  }

  const isZeroAmount = snapshot.total === 0;
  const isOnlinePayment = paymentMethod === 'online_yookassa' || paymentMethod === 'online_tbank_sbp';
  const requiresPaymentSession = isOnlinePayment && !(isZeroAmount && policy.zeroAmountAutoPaid);
  const initialPaymentStatus: 'paid' | 'pending' =
    isZeroAmount && policy.zeroAmountAutoPaid ? 'paid' : 'pending';
  const paymentExpiresAtMs = requiresPaymentSession
    ? Date.now() + policy.paymentHoldTtlMinutes * 60_000
    : undefined;

  const initialNote = isTest
    ? 'Тестовый заказ (изолирован от выручки, CRM и Telegram)'
    : isZeroAmount
      ? 'Заказ на 0 ₽ полностью покрыт скидкой/бонусами и автоматически оплачен'
      : snapshot.preorderSlot
        ? `Предзаказ ко времени (${snapshot.preorderSlot})${requiresPaymentSession ? ' · ожидает онлайн-оплаты' : ''}`
        : requiresPaymentSession
          ? 'Заказ оформлен через Quote→Confirm (ожидает онлайн-оплаты)'
          : 'Заказ оформлен через Quote→Confirm (оплата при получении)';

  // ARC-096: Atomic PostgreSQL reservation for managed promo codes BEFORE order creation
  // Guarantees single-use / capped codes can NEVER be redeemed twice under concurrent checkouts.
  let reservedPromoCode:
    | {
        reservationId: string;
        promoCodeId: string;
        utmSource: string;
        utmMedium: string;
        utmCampaign: string;
      }
    | null = null;
  if (!isTest && snapshot.promoCode) {
    const resPromo = await reservePromoCodeAtomic(db, {
      code: snapshot.promoCode,
      quoteId: snapshot.quoteId,
      customerId: authGuest?.id ?? null,
      customerPhone: confirmInput.customerPhone,
      discountAmount: snapshot.discountAmount,
      status: requiresPaymentSession ? 'held' : 'redeemed',
    });
    if (!resPromo.ok) {
      return {
        ok: false,
        status: resPromo.status,
        code: resPromo.code,
        category: 'conflict',
        message: resPromo.message,
      };
    }
    if (!resPromo.skippedNotManaged) {
      reservedPromoCode = {
        reservationId: resPromo.reservationId,
        promoCodeId: resPromo.promoCodeId,
        utmSource: resPromo.utmSource,
        utmMedium: resPromo.utmMedium,
        utmCampaign: resPromo.utmCampaign,
      };
    }
  }

  let created;
  try {
    created = await insertNewOrder(
      db,
      {
        branchId: branch.id,
        customerId: isTest ? undefined : authGuest?.id,
        customerName: confirmInput.customerName,
        customerPhone: confirmInput.customerPhone,
        fulfillment: snapshot.fulfillment,
        address: finalAddress,
        comment: confirmInput.comment?.trim() || undefined,
        preorderSlot: snapshot.preorderSlot,
        status: 'NEW',
        paymentMethod,
        paymentStatus: initialPaymentStatus,
        items: serverItems,
        subtotal: snapshot.subtotal,
        discountAmount: snapshot.discountAmount,
        bonusSpent: isTest ? 0 : snapshot.bonusSpent,
        deliveryFee: snapshot.deliveryFee,
        total: snapshot.total,
        appliedPromoTitle: snapshot.appliedPromoTitle,
        isTest,
        quoteId: snapshot.quoteId,
        sourceChannel: snapshot.sourceChannel,
        paymentExpiresAtMs,
        customerConsentRequired: false,
      },
      opts.actorName,
      initialNote,
    );
    if (reservedPromoCode) {
      await attachOrderToPromoCodeReservation(db, reservedPromoCode.reservationId, created.id);
      await db.query(
        `UPDATE orders
         SET promo_code_id = $1,
             utm_source = COALESCE(NULLIF($2, ''), NULLIF($3, ''), utm_source),
             utm_medium = COALESCE(NULLIF($4, ''), NULLIF($5, ''), utm_medium),
             utm_campaign = COALESCE(NULLIF($6, ''), NULLIF($7, ''), utm_campaign)
         WHERE id = $8`,
        [
          reservedPromoCode.promoCodeId,
          reservedPromoCode.utmSource,
          confirmInput.utmSource?.trim() ?? '',
          reservedPromoCode.utmMedium,
          confirmInput.utmMedium?.trim() ?? '',
          reservedPromoCode.utmCampaign,
          confirmInput.utmCampaign?.trim() ?? '',
          created.id,
        ],
      );
    } else if (confirmInput.utmSource || confirmInput.utmMedium || confirmInput.utmCampaign) {
      await db.query(
        `UPDATE orders
         SET utm_source = COALESCE(NULLIF($1, ''), utm_source),
             utm_medium = COALESCE(NULLIF($2, ''), utm_medium),
             utm_campaign = COALESCE(NULLIF($3, ''), utm_campaign)
         WHERE id = $4`,
        [
          confirmInput.utmSource?.trim() ?? '',
          confirmInput.utmMedium?.trim() ?? '',
          confirmInput.utmCampaign?.trim() ?? '',
          created.id,
        ],
      );
    }
    if (!isTest && initialPaymentStatus === 'paid' && created.bonusSpent > 0) {
      await captureOrderBonusHold(db, created.id, opts.actorName);
    }
    if (!isTest) {
      await recordFunnelEvent(db, 'order_paid', branch.id);
      if (evaluated.appliedPromoRules.length > 0) {
        await recordPromotionRedemptions(db, {
          appliedRules: evaluated.appliedPromoRules,
          promoCode: snapshot.promoCode,
          orderId: created.id,
          orderNumber: created.orderNumber,
          customerId: created.customerId ?? null,
          customerPhone: created.customerPhone,
          orderTotal: created.total,
          status: requiresPaymentSession ? 'held' : 'redeemed',
        });
      }
      if (evaluated.appliedPersonalOfferTypes.length > 0) {
        for (const offerType of evaluated.appliedPersonalOfferTypes) {
          await claimPersonalOfferAtomic(db, {
            offerType,
            customerId: created.customerId ?? authGuest?.id ?? null,
            phoneDigits: created.customerPhone,
            orderId: created.id,
            status: requiresPaymentSession ? 'held' : 'redeemed',
            verifiedOverride: Boolean(authGuest),
          }).catch(() => {});
        }
      }
      if (created.customerId) {
        await settleReferralOnOrderEvent(db, created).catch(() => {});
      }
      const stockOut = await consumeBranchStockForOrder(db, created).catch(() => ({
        autoStoppedProductIds: [],
      }));
      if (stockOut.autoStoppedProductIds.length > 0) {
        sseHub.broadcastEvent('catalog:updated', {
          branchId: created.branchId,
          autoStoppedProductIds: stockOut.autoStoppedProductIds,
          ts: Date.now(),
        });
      }
    }
  } catch (orderErr) {
    if (reservedPromoCode) {
      await releasePromoCodeReservationById(db, reservedPromoCode.reservationId).catch(() => {});
    }
    if (orderErr instanceof Error && orderErr.message.startsWith('INSUFFICIENT_BONUS_BALANCE')) {
      return {
        ok: false,
        status: 409,
        code: 'INSUFFICIENT_BONUS_BALANCE',
        category: 'conflict',
        message: 'Недостаточно доступных бонусов на балансе (возможно, часть зарезервирована другим заказом). Обновите корзину и попробуйте снова.',
      };
    }
    throw orderErr;
  }

  // Create transactional checkout holds (slot / promo_code / bonus / payment)
  const holdStatus: 'active' | 'captured' = requiresPaymentSession ? 'active' : 'captured';
  const holdExpiry = paymentExpiresAtMs ?? Date.now() + policy.paymentHoldTtlMinutes * 60_000;
  const holdsToCreate: Parameters<typeof createCheckoutHolds>[1] = [];
  if (snapshot.preorderSlot) {
    holdsToCreate.push({
      orderId: created.id,
      quoteId: snapshot.quoteId,
      holdType: 'slot',
      resourceKey: `${branch.id}:${snapshot.preorderSlot}`,
      amount: 0,
      status: holdStatus,
      expiresAtMs: holdExpiry,
    });
  }
  if (snapshot.promoCode) {
    holdsToCreate.push({
      orderId: created.id,
      quoteId: snapshot.quoteId,
      holdType: 'promo_code',
      resourceKey: snapshot.promoCode.toUpperCase(),
      amount: snapshot.discountAmount,
      status: holdStatus,
      expiresAtMs: holdExpiry,
    });
  }
  if (!isTest && snapshot.bonusSpent > 0) {
    holdsToCreate.push({
      orderId: created.id,
      quoteId: snapshot.quoteId,
      holdType: 'bonus',
      resourceKey: created.customerId ?? created.customerPhone,
      amount: snapshot.bonusSpent,
      status: holdStatus,
      expiresAtMs: holdExpiry,
    });
  }
  if (requiresPaymentSession) {
    holdsToCreate.push({
      orderId: created.id,
      quoteId: snapshot.quoteId,
      holdType: 'payment',
      resourceKey: paymentMethod,
      amount: snapshot.total,
      status: 'active',
      expiresAtMs: holdExpiry,
    });
  }
  const createdHolds =
    holdsToCreate.length > 0 ? await createCheckoutHolds(db, holdsToCreate) : [];

  await markQuoteConfirmed(db, snapshot.quoteId, created.id);

  let paymentSession: PaymentSessionInfo | null = null;
  if (requiresPaymentSession) {
    const provider: OnlinePaymentProvider =
      paymentMethod === 'online_yookassa' ? 'yookassa' : 'tbank_sbp';
    const fallbackOrigin = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
    paymentSession = await createPaymentSession(db, created, provider, fallbackOrigin);
  } else if (!isTest) {
    // Offline or zero-amount non-test order goes to branch Telegram immediately
    try {
      await sendOrderToBranchTelegram(db, created, branch);
      await appendOutboxEvent(db, {
        eventType: 'telegram:updated',
        aggregateType: 'order',
        aggregateId: created.id,
        branchId: branch.id,
        visibility: 'admin',
        payload: { branchId: branch.id, orderId: created.id, ts: Date.now() },
      });
    } catch {
      await enqueueJob(db, {
        jobType: 'telegram.send_order',
        queue: 'notifications',
        priority: 80,
        payload: { orderId: created.id, branchId: branch.id },
        idempotencyKey: `tg:send:${created.id}`,
        maxAttempts: 5,
        backoffSec: 15,
      });
    }
  }

  if (!isTest) {
    await appendOutboxEvent(db, {
      eventType: 'customers:updated',
      aggregateType: 'customer',
      aggregateId: created.customerId ?? created.id,
      visibility: 'admin',
      payload: { customerId: created.customerId, ts: Date.now() },
    });
  }

  await insertAppLog(
    db,
    'INFO',
    isTest ? 'TestCheckout' : 'CheckoutPipeline',
    `${isTest ? '[ТЕСТ] ' : ''}Подтверждён заказ ${created.orderNumber} (${branch.name}, ${created.total} ₽${created.bonusSpent > 0 ? `, бонусы ${created.bonusSpent} Б` : ''}, ${paymentMethod}, quote=${snapshot.quoteId})`,
  );
  await dispatchPendingOutbox(db);

  if (!isTest) {
    void dispatchOutgoingWebhookEvent(db, {
      eventType: 'order.created',
      branchId: created.branchId,
      payload: {
        orderId: created.id,
        orderNumber: created.orderNumber,
        branchId: created.branchId,
        status: created.status,
        total: created.total,
        fulfillment: created.fulfillment,
        paymentMethod: created.paymentMethod,
        paymentStatus: created.paymentStatus,
        createdAt: created.createdAt,
      },
    }).catch(() => {});
  }

  const responsePayload: CheckoutConfirmResponse & {
    order: CheckoutConfirmResponse['order'] & {
      fulfillment: FulfillmentType;
      zoneName?: string;
      revision: number;
      etaMinutes: string;
    };
  } = {
    order: {
      id: created.id,
      orderNumber: created.orderNumber,
      branchId: created.branchId,
      branchName: branch.name,
      status: created.status,
      paymentMethod: created.paymentMethod,
      paymentStatus:
        paymentSession?.status === 'unknown' ? 'unknown' : created.paymentStatus,
      fulfillment: created.fulfillment,
      subtotal: created.subtotal,
      discountAmount: created.discountAmount,
      bonusSpent: created.bonusSpent,
      deliveryFee: created.deliveryFee,
      total: created.total,
      appliedPromoTitle: created.appliedPromoTitle,
      preorderSlot: created.preorderSlot,
      zoneName: deliveryCheck?.zone?.name,
      createdAt: created.createdAt,
      revision: created.revision ?? 1,
      etaMinutes: deliveryCheck?.etaMinutes ?? branch.zones[0]?.etaMinutes ?? `${branch.prepMinutes} мин`,
      isTest: created.isTest,
      quoteId: created.quoteId,
      sourceChannel: created.sourceChannel,
      paymentExpiresAtMs: created.paymentExpiresAtMs,
    },
    paymentSession,
    quoteId: snapshot.quoteId,
    isZeroAmount,
    holdsCreated: createdHolds.length,
  };

  return {
    ok: true,
    status: 201,
    body: responsePayload as unknown as Record<string, unknown>,
  };
}

/**
 * Legacy POST /api/public/orders strictly delegates into the unified Quote -> Holds -> Confirm pipeline.
 */
async function processPublicOrderCreation(
  db: PgDatabase,
  req: Request,
  input: ParsedPublicOrderInput,
): Promise<PublicOrderOutcome | PublicOrderFailure> {
  const quoteEval = await evaluateCheckoutQuote(db, req, {
    branchId: input.branchId,
    fulfillment: input.fulfillment,
    address: input.address,
    lat: input.lat,
    lon: input.lon,
    promoCode: input.promoCode,
    paymentMethod: input.paymentMethod,
    bonusToSpend: input.bonusToSpend,
    preorderSlot: input.preorderSlot,
    customerPhone: input.customerPhone,
    sourceChannel: 'web',
    isTest: false,
    items: input.items,
  });
  if (!quoteEval.ok) return quoteEval;

  await saveCheckoutQuote(db, {
    snapshot: quoteEval.snapshot,
    customerId: quoteEval.authGuest?.id ?? null,
    requestPayload: input as unknown as Record<string, unknown>,
  });

  return confirmCheckoutFromEvaluated(
    db,
    req,
    quoteEval,
    {
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      address: input.address,
      comment: input.comment,
      paymentMethod: input.paymentMethod,
      utmSource: input.utmSource,
      utmMedium: input.utmMedium,
      utmCampaign: input.utmCampaign,
    },
    { actorName: 'Витрина гостя', isTest: false },
  );
}

export function registerOrdersRoutes(app: Express): void {
  app.post('/api/public/orders', async (req, res) => {
    try {
      const parsed = parseZodOrRespond(PublicOrderCreateSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;

      const idempotencyKey = extractIdempotencyKey(req);
      if (idempotencyKey === '__INVALID__') {
        sendApiError(req, res, {
          status: 400,
          code: 'INVALID_IDEMPOTENCY_KEY',
          category: 'validation',
          message: 'Некорректный формат заголовка Idempotency-Key.',
        });
        return;
      }

      const db = await getDb();

      if (idempotencyKey) {
        const idemp = await executeIdempotent<PublicOrderOutcome | PublicOrderFailure>(db, {
          scope: 'POST:/api/public/orders',
          key: idempotencyKey,
          payload: parsed.data,
          requestId: getRequestId(req),
          run: async () => {
            const outcome = await processPublicOrderCreation(db, req, parsed.data);
            return {
              status: outcome.status,
              body: outcome,
              persistable: outcome.ok,
            };
          },
        });

        if (idemp.kind === 'conflict_payload') {
          sendApiError(req, res, {
            status: 409,
            code: 'IDEMPOTENCY_KEY_CONFLICT',
            category: 'conflict',
            message: 'Ключ Idempotency-Key уже использован для другого состава заказа.',
          });
          return;
        }
        if (idemp.kind === 'in_progress') {
          sendApiError(req, res, {
            status: 409,
            code: 'IDEMPOTENCY_IN_PROGRESS',
            category: 'conflict',
            message: 'Заказ с этим Idempotency-Key уже обрабатывается. Повторите через пару секунд.',
          });
          return;
        }
        if (!idemp.body.ok) {
          sendApiError(req, res, {
            status: idemp.body.status,
            code: idemp.body.code,
            category: idemp.body.category,
            message: idemp.body.message,
          });
          return;
        }
        if (idemp.replayed) {
          res.setHeader('X-Idempotency-Replayed', 'true');
        }
        res.status(idemp.status).json(idemp.body.body);
        return;
      }

      const outcome = await processPublicOrderCreation(db, req, parsed.data);
      if (!outcome.ok) {
        sendApiError(req, res, {
          status: outcome.status,
          code: outcome.code,
          category: outcome.category,
          message: outcome.message,
        });
        return;
      }
      res.status(outcome.status).json(outcome.body);
    } catch (err) {
      console.error('Public order creation failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'PUBLIC_ORDER_CREATE_FAILED',
        category: 'internal',
        message: 'Не удалось оформить заказ. Попробуйте снова.',
      });
    }
  });

  app.get('/api/public/orders/:orderNumber', async (req, res) => {
    try {
      const db = await getDb();
      const orderNumber = sanitizeString(req.params.orderNumber, 32);
      const phoneLast4 = sanitizeString(req.query.phoneLast4, 4).replace(/\D/g, '');
      const order = await getOrderByNumber(db, orderNumber);
      if (!order) {
        sendApiError(req, res, {
          status: 404,
          code: 'ORDER_NOT_FOUND',
          category: 'not_found',
          message: 'Заказ не найден.',
        });
        return;
      }
      const orderDigits = order.customerPhone.replace(/\D/g, '');
      if (phoneLast4.length !== 4 || !orderDigits.endsWith(phoneLast4)) {
        sendApiError(req, res, {
          status: 403,
          code: 'ORDER_PHONE_MISMATCH',
          category: 'forbidden',
          message: 'Укажите последние 4 цифры телефона, указанного в заказе.',
        });
        return;
      }
      res.json({
        orderNumber: order.orderNumber,
        status: order.status,
        paymentMethod: order.paymentMethod,
        paymentStatus: order.paymentStatus,
        fulfillment: order.fulfillment,
        total: order.total,
        createdAt: order.createdAt,
        history: order.history.map((h) => ({ status: h.status, at: h.at })),
      });
    } catch (err) {
      console.error('Guest order lookup failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'ORDER_LOOKUP_FAILED',
        category: 'internal',
        message: 'Не удалось проверить статус заказа.',
      });
    }
  });

  app.get('/api/admin/orders', requireAuth, requirePermission('orders.read'), async (req: AuthenticatedRequest, res) => {
    try {
      const parsedQuery = parseZodOrRespond(PaginationQuerySchema, req.query, req, res);
      if (!parsedQuery.ok) return;

      const db = await getDb();
      const access = req.access!;
      const requestedBranchRaw = sanitizeString(req.query.branchId, 64);
      const requestedBranch = requestedBranchRaw && requestedBranchRaw !== 'all' ? requestedBranchRaw : null;

      const scope = resolveAuthorizedBranchScope(access, requestedBranch);
      if (!scope.ok) {
        const meta = extractClientMeta(req);
        await recordSecurityAnomaly(db, {
          category: 'branch_scope_violation',
          severity: 'high',
          ipAddress: meta.ipAddress,
          userId: req.principal?.userId ?? null,
          path: req.originalUrl || req.path,
          details: `Попытка просмотра списка заказов чужого филиала "${scope.forbiddenBranchId}".`,
          metadata: { forbiddenBranchId: scope.forbiddenBranchId, allowedBranchIds: access.branchIds },
        });
        sendApiError(req, res, {
          status: 403,
          code: 'BRANCH_SCOPE_DENIED',
          category: 'forbidden',
          message: `Нет доступа к заказам филиала "${scope.forbiddenBranchId}".`,
        });
        return;
      }

      let orders = await listOrders(db, scope.branchIds ?? undefined);

      const statusFilter = sanitizeString(req.query.status, 32);
      if (statusFilter && statusFilter !== 'all') {
        if (!ALLOWED_ORDER_STATUSES.includes(statusFilter as OrderStatus)) {
          sendApiError(req, res, {
            status: 422,
            code: 'INVALID_STATUS_FILTER',
            category: 'validation',
            message: 'Недопустимый фильтр статуса заказа.',
          });
          return;
        }
        orders = orders.filter((o) => o.status === statusFilter);
      }

      if (parsedQuery.data.q) {
        const needle = parsedQuery.data.q.toLowerCase();
        orders = orders.filter(
          (o) =>
            o.orderNumber.toLowerCase().includes(needle) ||
            o.customerName.toLowerCase().includes(needle) ||
            o.customerPhone.toLowerCase().includes(needle),
        );
      }

      const page = paginateAndSort(
        orders,
        parsedQuery.data,
        {
          createdAt: (a, b) => a.createdAt.localeCompare(b.createdAt),
          total: (a, b) => a.total - b.total,
          status: (a, b) => a.status.localeCompare(b.status),
          orderNumber: (a, b) => a.orderNumber.localeCompare(b.orderNumber),
        },
        'createdAt',
      );
      res.json({
        ...page,
        items: page.items.map((o) => projectOrderForAccess(o, access)),
      });
    } catch (err) {
      console.error('Admin orders list failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'ORDERS_LIST_FAILED',
        category: 'internal',
        message: 'Не удалось загрузить список заказов.',
      });
    }
  });

  app.get('/api/admin/orders/:id', requireAuth, requirePermission('orders.read'), async (req: AuthenticatedRequest, res) => {
    try {
      const db = await getDb();
      const access = req.access!;
      const orderId = sanitizeString(req.params.id, 64);
      const order = await getOrderById(db, orderId);
      if (!order) {
        sendApiError(req, res, {
          status: 404,
          code: 'ORDER_NOT_FOUND',
          category: 'not_found',
          message: 'Заказ не найден.',
        });
        return;
      }
      if (!canAccessBranch(access, order.branchId)) {
        const meta = extractClientMeta(req);
        await recordSecurityAnomaly(db, {
          category: 'branch_scope_violation',
          severity: 'high',
          ipAddress: meta.ipAddress,
          userId: req.principal?.userId ?? null,
          path: req.originalUrl || req.path,
          details: `Попытка просмотра карточки чужого заказа ${order.orderNumber} (филиал ${order.branchId}).`,
          metadata: { orderId: order.id, forbiddenBranchId: order.branchId, allowedBranchIds: access.branchIds },
        });
        sendApiError(req, res, {
          status: 403,
          code: 'BRANCH_SCOPE_DENIED',
          category: 'forbidden',
          message: 'Нет доступа к заказам другого филиала.',
        });
        return;
      }
      res.setHeader('ETag', formatRevisionEtag(order.revision ?? 1));
      res.json({ order: projectOrderForAccess(order, access) });
    } catch (err) {
      console.error('Get admin order failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'ORDER_FETCH_FAILED',
        category: 'internal',
        message: 'Не удалось загрузить карточку заказа.',
      });
    }
  });

  app.post('/api/admin/sse-ticket', requireAuth, requirePermission('orders.read'), (req: AuthenticatedRequest, res) => {
    const ticket = issueSseTicket(req.principal!);
    res.json({ ticket, expiresInSec: 30 });
  });

  app.get('/api/orders/stream', async (req, res) => {
    const ticket = typeof req.query.ticket === 'string' ? req.query.ticket.trim() : '';
    const principal = consumeSseTicket(ticket);
    if (!principal) {
      sendApiError(req, res, {
        status: 401,
        code: 'INVALID_SSE_TICKET',
        category: 'auth',
        message: 'Недействительный или просроченный SSE-билет.',
      });
      return;
    }

    const db = await getDb();
    const access = await resolveEffectiveAccess(db, principal);
    if (!hasEffectivePermission(access, 'orders.read')) {
      sendApiError(req, res, {
        status: 403,
        code: 'PERMISSION_DENIED',
        category: 'forbidden',
        message: 'Недостаточно прав для подписки на поток заказов.',
      });
      return;
    }

    const requestedBranchRaw = sanitizeString(req.query.branchId, 64);
    const requestedBranch = requestedBranchRaw && requestedBranchRaw !== 'all' ? requestedBranchRaw : null;
    const scope = resolveAuthorizedBranchScope(access, requestedBranch);
    if (!scope.ok) {
      const meta = extractClientMeta(req);
      await recordSecurityAnomaly(db, {
        category: 'branch_scope_violation',
        severity: 'high',
        ipAddress: meta.ipAddress,
        userId: principal.userId,
        path: req.originalUrl || req.path,
        details: `Попытка подписки на SSE чужого филиала "${scope.forbiddenBranchId}".`,
        metadata: { forbiddenBranchId: scope.forbiddenBranchId, allowedBranchIds: access.branchIds },
      });
      sendApiError(req, res, {
        status: 403,
        code: 'BRANCH_SCOPE_DENIED',
        category: 'forbidden',
        message: `Нет доступа к SSE-потоку филиала "${scope.forbiddenBranchId}".`,
      });
      return;
    }

    const rawCursor =
      (typeof req.headers['last-event-id'] === 'string' ? req.headers['last-event-id'].trim() : '') ||
      (typeof req.query.lastEventId === 'string' ? req.query.lastEventId.trim() : '');
    const parsedCursor = /^\d+$/.test(rawCursor) ? Number(rawCursor) : 0;

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const canReadFinance = hasEffectivePermission(access, 'finance.read_totals');
    const clientId = crypto.randomUUID();
    sseHub.register(
      clientId,
      res,
      principal.role,
      scope.branchIds ?? principal.branchIds,
      principal.userId,
      principal.sessionId,
      { branchScoped: access.branchScoped, canReadFinance },
    );

    const interval = setInterval(() => {
      try {
        res.write(formatSseFrame('heartbeat', { ts: Date.now() }));
      } catch {
        clearInterval(interval);
        sseHub.unregister(clientId);
      }
    }, 15000);

    req.on('close', () => {
      clearInterval(interval);
      sseHub.unregister(clientId);
    });

    try {
      const [stats, instanceUid] = await Promise.all([
        getOutboxStats(db),
        getInstanceId(db),
      ]);
      res.write(
        formatSseFrame('connected', {
          status: 'live',
          instanceUid,
          role: principal.role,
          branchScoped: access.branchScoped,
          latestSeq: stats.latestSeq,
          ts: Date.now(),
        }),
      );

      if (parsedCursor > 0) {
        const replay = await getOutboxReplayEvents(db, {
          visibility: 'admin',
          afterSeq: parsedCursor,
          role: access.branchScoped ? 'BRANCH_MANAGER' : principal.role,
          branchIds: scope.branchIds ?? principal.branchIds,
        });
        if (replay.resyncRequired) {
          res.write(
            formatSseFrame('resync_required', {
              reason: replay.reason,
              latestSeq: replay.latestSeq,
              ts: Date.now(),
            }),
          );
        } else {
          for (const ev of replay.events) {
            const payload =
              !canReadFinance && (ev.eventType === 'order:created' || ev.eventType === 'order:updated')
                ? projectOrderForAccess(ev.payload as unknown as Parameters<typeof projectOrderForAccess>[0], access)
                : ev.payload;
            res.write(formatSseFrame(ev.eventType, payload, ev.seq));
          }
        }
      }
    } catch (err) {
      console.error('Admin SSE replay failed:', err);
    }
  });

  app.post('/api/admin/orders/test', requireAuth, requirePermission('orders.update_status'), async (req: AuthenticatedRequest, res) => {
    try {
      const db = await getDb();
      const p = req.principal!;
      const access = req.access!;
      const requestedBranch = sanitizeString(req.body?.branchId, 64);
      const branches = await listBranches(db);
      let targetBranchId = requestedBranch || branches[0]?.id;

      if (access.branchScoped) {
        if (requestedBranch && !access.branchIds.includes(requestedBranch)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нельзя создавать тестовые заказы в чужом филиале.',
          });
          return;
        }
        if (!access.branchIds.includes(targetBranchId)) {
          targetBranchId = access.branchIds[0];
        }
        if (!targetBranchId) {
          sendApiError(req, res, {
            status: 403,
            code: 'NO_ASSIGNED_BRANCHES',
            category: 'forbidden',
            message: 'За сотрудником не закреплены филиалы.',
          });
          return;
        }
      }

      // ARC-108: Strictly isolate test orders (is_test = TRUE, source_channel = sandbox_preview).
      // NEVER fires branch Telegram/POS notifications, NEVER mutates customer CRM/RFM/bonuses,
      // NEVER included in financial revenue analytics!
      const created = await insertNewOrder(
        db,
        {
          branchId: targetBranchId,
          customerName: sanitizeString(req.body?.customerName, 100) || 'Алина Романова (Тест)',
          customerPhone: sanitizeString(req.body?.customerPhone, 32) || '+7 (921) 880-14-29',
          fulfillment: req.body?.fulfillment === 'pickup' ? 'pickup' : 'delivery',
          address: sanitizeString(req.body?.address, 250) || 'ул. Восстания, 12, кв. 41',
          comment: sanitizeString(req.body?.comment, 300) || 'Тестовый заказ (изолирован от выручки и Telegram)',
          status: 'NEW',
          paymentMethod: 'online_tbank_sbp',
          paymentStatus: 'paid',
          items:
            Array.isArray(req.body?.items) && req.body.items.length > 0
              ? req.body.items
              : [
                  {
                    id: `item-${Date.now()}`,
                    productId: 'prod-phila',
                    productName: 'Филадельфия с охлаждённым лососем',
                    quantity: 1,
                    unitPrice: 690,
                    modifiers: [{ groupName: 'Убрать ингредиент', optionLabel: 'Без кунжута', priceDelta: 0, isExclusion: true }],
                  },
                  {
                    id: `item-${Date.now() + 1}`,
                    productId: 'prod-tomyum',
                    productName: 'Том Ям Кунг с тигровыми креветками',
                    quantity: 1,
                    unitPrice: 590,
                    modifiers: [],
                  },
                ],
          subtotal: Number(req.body?.subtotal) || 1280,
          discountAmount: Number(req.body?.discountAmount) || 0,
          bonusSpent: 0,
          deliveryFee: Number(req.body?.deliveryFee) || 0,
          total: Number(req.body?.total) || 1280,
          isTest: true,
          sourceChannel: 'sandbox_preview',
        },
        p.name,
        'Тестовый заказ создан оператором (изолирован от аналитики, CRM и Telegram)',
      );

      await insertAppLog(
        db,
        'INFO',
        'TestCheckout',
        `Создан изолированный тестовый заказ ${created.orderNumber} (${created.total} ₽, is_test=true, Telegram пропущен)`,
      );
      await dispatchPendingOutbox(db);
      res.setHeader('ETag', formatRevisionEtag(created.revision ?? 1));
      res.status(201).json({ order: created, isolated: true });
    } catch (err) {
      console.error('Test order failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'TEST_ORDER_FAILED',
        category: 'internal',
        message: 'Не удалось создать тестовый заказ.',
      });
    }
  });

  app.patch(
    '/api/admin/orders/:id/status',
    requireAuth,
    requirePermission('orders.update_status'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(OrderStatusPatchSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const expectedRevision = parseExpectedRevision(req);
        if (expectedRevision === null) {
          sendApiError(req, res, {
            status: 400,
            code: 'INVALID_IF_MATCH',
            category: 'validation',
            message: 'Некорректный заголовок If-Match или поле expectedRevision.',
          });
          return;
        }

        const db = await getDb();
        const p = req.principal!;
        const access = req.access!;
        const orderId = sanitizeString(req.params.id, 64);
        const nextStatus = parsed.data.status;
        const note = parsed.data.note || undefined;

        const existing = await getOrderById(db, orderId);
        if (!existing) {
          sendApiError(req, res, {
            status: 404,
            code: 'ORDER_NOT_FOUND',
            category: 'not_found',
            message: 'Заказ не найден.',
          });
          return;
        }
        if (!canAccessBranch(access, existing.branchId)) {
          const meta = extractClientMeta(req);
          await recordSecurityAnomaly(db, {
            category: 'branch_scope_violation',
            severity: 'high',
            ipAddress: meta.ipAddress,
            userId: p.userId,
            path: req.originalUrl || req.path,
            details: `Попытка смены статуса чужого заказа ${existing.orderNumber} (филиал ${existing.branchId}).`,
            metadata: { orderId: existing.id, forbiddenBranchId: existing.branchId },
          });
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к заказам другого филиала.',
          });
          return;
        }

      const outcome = await updateOrderStatusWithRevision(db, orderId, nextStatus, p.name, {
        note,
        expectedRevision,
      });

      if (!outcome.ok) {
        if (outcome.reason === 'not_found') {
          sendApiError(req, res, {
            status: 404,
            code: 'ORDER_NOT_FOUND',
            category: 'not_found',
            message: 'Заказ не найден.',
          });
          return;
        }
        const currentRev = outcome.current.revision ?? 1;
        res.setHeader('ETag', formatRevisionEtag(currentRev));
        sendApiError(req, res, {
          status: 409,
          code: 'REVISION_CONFLICT',
          category: 'conflict',
          message: 'Статус заказа уже изменён другим оператором. Обновите карточку заказа.',
          context: {
            entityType: 'order',
            entityId: orderId,
            expectedRevision,
            currentRevision: currentRev,
            diff: computeRecordDiff(
              { status: outcome.current.status, branchId: outcome.current.branchId },
              { status: nextStatus },
            ),
            current: outcome.current,
          },
        });
        return;
      }

      const updated = outcome.record;

      if (nextStatus === 'OUT_FOR_DELIVERY' || nextStatus === 'DELIVERED' || nextStatus === 'CANCELLED') {
        await syncDispatchOnOrderStatusChange(db, updated, nextStatus);
      }

      if (nextStatus === 'DELIVERED') {
        const accrual = await creditOrderCashbackOnDelivered(db, updated.id, p.name);
        if (accrual.credited > 0) {
          await insertAppLog(
            db,
            'INFO',
            'Loyalty',
            `Кэшбэк +${accrual.credited} Б (${accrual.cashbackPercent}%) за ${updated.orderNumber}`,
          );
          sseHub.broadcastEvent('customers:updated', { customerId: accrual.customer?.id, ts: Date.now() });
        }
        const refOut = await settleReferralOnOrderEvent(db, updated).catch(() => ({
          settled: false,
          referrerBonus: 0,
          refereeBonus: 0,
        }));
        if (refOut.settled) {
          await insertAppLog(
            db,
            'INFO',
            'Loyalty',
            `Реферальное вознаграждение по заказу ${updated.orderNumber}: пригласившему +${refOut.referrerBonus} Б, другу +${refOut.refereeBonus} Б`,
          );
          sseHub.broadcastEvent('customers:updated', { customerId: updated.customerId, ts: Date.now() });
        }
      } else if (nextStatus === 'CANCELLED') {
        const bonusRef = await refundOrderBonusOnCancel(db, updated.id, p.name, note || 'Отмена заказа');
        await releasePromotionRedemptionsForOrder(db, updated.id);
        await releasePromoCodeReservationsForOrder(db, updated.id);
        await releasePersonalOfferClaimsForOrder(db, updated.id);
        const restoredStock = await restoreBranchStockForCancelledOrder(db, updated).catch(() => ({
          restoredProductIds: [],
        }));
        if (restoredStock.restoredProductIds.length > 0) {
          sseHub.broadcastEvent('catalog:updated', {
            branchId: updated.branchId,
            restoredProductIds: restoredStock.restoredProductIds,
            ts: Date.now(),
          });
        }
        if (bonusRef.refunded > 0) {
          sseHub.broadcastEvent('customers:updated', { customerId: bonusRef.customer?.id, ts: Date.now() });
        }
      }

      const freshOrder = (await getOrderById(db, updated.id)) ?? updated;
      if (!freshOrder.isTest) {
        void dispatchOutgoingWebhookEvent(db, {
          eventType: nextStatus === 'CANCELLED' ? 'order.cancelled' : 'order.status_changed',
          branchId: freshOrder.branchId,
          payload: {
            orderId: freshOrder.id,
            orderNumber: freshOrder.orderNumber,
            branchId: freshOrder.branchId,
            status: freshOrder.status,
            total: freshOrder.total,
            paymentStatus: freshOrder.paymentStatus,
            updatedBy: p.name,
          },
        }).catch(() => {});
      }
      const branch = (await listBranches(db)).find((b) => b.id === freshOrder.branchId);
      if (branch) {
        try {
          await syncOrderTelegramMessage(db, freshOrder, branch);
          await appendOutboxEvent(db, {
            eventType: 'telegram:updated',
            aggregateType: 'order',
            aggregateId: freshOrder.id,
            branchId: branch.id,
            visibility: 'admin',
            payload: { branchId: branch.id, orderId: freshOrder.id, ts: Date.now() },
          });
        } catch {
          await enqueueJob(db, {
            jobType: 'telegram.sync_order',
            queue: 'notifications',
            priority: 75,
            payload: { orderId: freshOrder.id, branchId: branch.id },
            idempotencyKey: `tg:sync:${freshOrder.id}:${freshOrder.revision ?? 1}`,
            maxAttempts: 5,
            backoffSec: 15,
          });
        }
      }
      await insertAppLog(db, 'INFO', 'OrderBoard', `Заказ ${freshOrder.orderNumber} переведён в статус ${nextStatus}`);
      await dispatchPendingOutbox(db);
      res.setHeader('ETag', formatRevisionEtag(freshOrder.revision ?? 1));
      res.json({ order: projectOrderForAccess(freshOrder, access) });
    } catch (err) {
      console.error('Order status update failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'ORDER_STATUS_UPDATE_FAILED',
        category: 'internal',
        message: 'Не удалось обновить статус заказа.',
      });
    }
  });

  app.post(
    '/api/admin/orders/:id/cancel',
    requireAuth,
    requirePermission('orders.cancel'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(OrderCancelSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const expectedRevision = parseExpectedRevision(req);
        if (expectedRevision === null) {
          sendApiError(req, res, {
            status: 400,
            code: 'INVALID_IF_MATCH',
            category: 'validation',
            message: 'Некорректный заголовок If-Match или поле expectedRevision.',
          });
          return;
        }

        const db = await getDb();
        const p = req.principal!;
        const access = req.access!;
        const orderId = sanitizeString(req.params.id, 64);
        const reason = parsed.data.reason;

        const existing = await getOrderById(db, orderId);
        if (!existing) {
          sendApiError(req, res, {
            status: 404,
            code: 'ORDER_NOT_FOUND',
            category: 'not_found',
            message: 'Заказ не найден.',
          });
          return;
        }
        if (!canAccessBranch(access, existing.branchId)) {
          const meta = extractClientMeta(req);
          await recordSecurityAnomaly(db, {
            category: 'branch_scope_violation',
            severity: 'high',
            ipAddress: meta.ipAddress,
            userId: p.userId,
            path: req.originalUrl || req.path,
            details: `Попытка отмены чужого заказа ${existing.orderNumber} (филиал ${existing.branchId}).`,
            metadata: { orderId: existing.id, forbiddenBranchId: existing.branchId },
          });
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к заказам другого филиала.',
          });
          return;
        }

      const currentRev = existing.revision ?? 1;
      if (expectedRevision !== undefined && currentRev !== expectedRevision) {
        res.setHeader('ETag', formatRevisionEtag(currentRev));
        sendApiError(req, res, {
          status: 409,
          code: 'REVISION_CONFLICT',
          category: 'conflict',
          message: 'Заказ уже был изменён другим оператором. Обновите карточку перед отменой.',
          context: {
            entityType: 'order',
            entityId: orderId,
            expectedRevision,
            currentRevision: currentRev,
            diff: computeRecordDiff({ status: existing.status }, { status: 'CANCELLED' }),
            current: existing,
          },
        });
        return;
      }

      if (existing.paymentStatus === 'paid') {
        await refundOrderPayment(db, existing, reason, p.name);
      }

      const bonusRef = await refundOrderBonusOnCancel(db, orderId, p.name, reason);
      await releasePromotionRedemptionsForOrder(db, orderId);
      await releasePromoCodeReservationsForOrder(db, orderId);
      await releasePersonalOfferClaimsForOrder(db, orderId);
      await syncDispatchOnOrderStatusChange(db, existing, 'CANCELLED');
      if (bonusRef.refunded > 0) {
        await insertAppLog(
          db,
          'INFO',
          'Loyalty',
          `Возврат ${bonusRef.refunded} Б при отмене ${existing.orderNumber}`,
        );
        sseHub.broadcastEvent('customers:updated', { customerId: bonusRef.customer?.id, ts: Date.now() });
      }

      const outcome = await updateOrderStatusWithRevision(db, orderId, 'CANCELLED', p.name, {
        note: bonusRef.refunded > 0 ? `Отмена: ${reason} (возвращено ${bonusRef.refunded} Б)` : `Отмена: ${reason}`,
        cancelReason: reason,
        expectedRevision,
      });

      if (!outcome.ok) {
        if (outcome.reason === 'not_found') {
          sendApiError(req, res, {
            status: 404,
            code: 'ORDER_NOT_FOUND',
            category: 'not_found',
            message: 'Заказ не найден.',
          });
          return;
        }
        const conflictRev = outcome.current.revision ?? 1;
        res.setHeader('ETag', formatRevisionEtag(conflictRev));
        sendApiError(req, res, {
          status: 409,
          code: 'REVISION_CONFLICT',
          category: 'conflict',
          message: 'Заказ уже был изменён другим оператором. Обновите карточку.',
          context: {
            entityType: 'order',
            entityId: orderId,
            expectedRevision,
            currentRevision: conflictRev,
            current: outcome.current,
          },
        });
        return;
      }

      const updated = outcome.record;
      const branch = (await listBranches(db)).find((b) => b.id === updated.branchId);
      if (branch) {
        try {
          await syncOrderTelegramMessage(db, updated, branch);
          await appendOutboxEvent(db, {
            eventType: 'telegram:updated',
            aggregateType: 'order',
            aggregateId: updated.id,
            branchId: branch.id,
            visibility: 'admin',
            payload: { branchId: branch.id, orderId: updated.id, ts: Date.now() },
          });
        } catch {
          await enqueueJob(db, {
            jobType: 'telegram.sync_order',
            queue: 'notifications',
            priority: 75,
            payload: { orderId: updated.id, branchId: branch.id },
            idempotencyKey: `tg:sync:${updated.id}:${updated.revision ?? 1}`,
            maxAttempts: 5,
            backoffSec: 15,
          });
        }
      }
      await insertAppLog(db, 'WARN', 'OrderBoard', `Заказ ${updated.orderNumber} отменён: ${reason}`);
      await dispatchPendingOutbox(db);
      res.setHeader('ETag', formatRevisionEtag(updated.revision ?? 1));
      res.json({ order: projectOrderForAccess(updated, access) });
    } catch (err) {
      console.error('Order cancel failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'ORDER_CANCEL_FAILED',
        category: 'internal',
        message: 'Не удалось отменить заказ.',
      });
    }
  });

  // ARC-157 & ARC-158: Granular order refund with Branch Scope + financial role limits
  app.post(
    '/api/admin/orders/:id/refund',
    requireAuth,
    requirePermission('orders.refund'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(OrderRefundSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const p = req.principal!;
        const access = req.access!;
        const orderId = sanitizeString(req.params.id, 64);
        const order = await getOrderById(db, orderId);
        if (!order) {
          sendApiError(req, res, {
            status: 404,
            code: 'ORDER_NOT_FOUND',
            category: 'not_found',
            message: 'Заказ не найден.',
          });
          return;
        }
        if (!canAccessBranch(access, order.branchId)) {
          const meta = extractClientMeta(req);
          await recordSecurityAnomaly(db, {
            category: 'branch_scope_violation',
            severity: 'high',
            ipAddress: meta.ipAddress,
            userId: p.userId,
            path: req.originalUrl || req.path,
            details: `Попытка возврата по чужому заказу ${order.orderNumber} (филиал ${order.branchId}).`,
            metadata: { orderId: order.id, forbiddenBranchId: order.branchId },
          });
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к возвратам по заказам другого филиала.',
          });
          return;
        }

        const amount = parsed.data.amount;
        const canBypassLimit = hasEffectivePermission(access, 'orders.refund_approve');
        if (!canBypassLimit && amount > access.limits.maxRefundWithoutApproval) {
          const approval = await createApprovalRequest(db, {
            userId: p.userId,
            actionKey: 'orders.refund',
            resourceType: 'order',
            resourceId: order.id,
            branchId: order.branchId,
            amount,
            payload: { reason: parsed.data.reason, reasonCode: parsed.data.reasonCode, orderNumber: order.orderNumber },
          });
          sendApiError(req, res, {
            status: 403,
            code: 'APPROVAL_REQUIRED',
            category: 'forbidden',
            message: `Сумма возврата ${amount.toLocaleString('ru-RU')} ₽ превышает лимит роли (${access.limits.maxRefundWithoutApproval.toLocaleString('ru-RU')} ₽). Создан запрос согласования ${approval.id}.`,
            context: { approvalRequest: approval, limit: access.limits.maxRefundWithoutApproval },
          });
          return;
        }

        const refundRes = await executeOrderRefund(db, {
          orderId: order.id,
          amountRub: amount,
          reasonCode: parsed.data.reasonCode,
          reason: parsed.data.reason,
          items: parsed.data.items,
          actorName: p.name,
        });

        if (!refundRes.ok) {
          sendApiError(req, res, {
            status: refundRes.statusCode,
            code: refundRes.code,
            category:
              refundRes.statusCode === 409
                ? 'conflict'
                : refundRes.statusCode === 400
                  ? 'validation'
                  : 'internal',
            message: refundRes.message,
            context: refundRes.operation ? { operation: refundRes.operation } : undefined,
          });
          return;
        }

        const freshOrder = refundRes.order ?? (await getOrderById(db, order.id)) ?? order;
        res.json({
          ok: true,
          refundedAmount: amount,
          operation: refundRes.operation,
          order: projectOrderForAccess(freshOrder, access),
        });
      } catch (err) {
        console.error('Order refund failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'ORDER_REFUND_FAILED',
          category: 'internal',
          message: 'Не удалось оформить возврат по заказу.',
        });
      }
    },
  );

  app.patch(
    '/api/admin/orders/:id/transfer',
    requireAuth,
    requirePermission('orders.transfer'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(OrderTransferSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const expectedRevision = parseExpectedRevision(req);
        if (expectedRevision === null) {
          sendApiError(req, res, {
            status: 400,
            code: 'INVALID_IF_MATCH',
            category: 'validation',
            message: 'Некорректный заголовок If-Match или поле expectedRevision.',
          });
          return;
        }

        const db = await getDb();
        const access = req.access!;
        const orderId = sanitizeString(req.params.id, 64);
        const newBranchId = parsed.data.branchId;
        const existing = await getOrderById(db, orderId);
        if (existing && !canAccessBranch(access, existing.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к переносу заказа другого филиала.',
          });
          return;
        }

        const outcome = await transferOrderToBranchWithRevision(
          db,
          orderId,
          newBranchId,
          req.principal!.name,
          expectedRevision,
        );
        if (!outcome.ok) {
          if (outcome.reason === 'not_found') {
            sendApiError(req, res, {
              status: 404,
              code: 'ORDER_OR_BRANCH_NOT_FOUND',
              category: 'not_found',
              message: 'Заказ или целевой филиал не найдены.',
            });
            return;
          }
          const currentRev = outcome.current.revision ?? 1;
          res.setHeader('ETag', formatRevisionEtag(currentRev));
          sendApiError(req, res, {
            status: 409,
            code: 'REVISION_CONFLICT',
            category: 'conflict',
            message: 'Заказ уже был изменён другим оператором. Обновите карточку перед переводом.',
            context: {
              entityType: 'order',
              entityId: orderId,
              expectedRevision,
              currentRevision: currentRev,
              diff: computeRecordDiff({ branchId: outcome.current.branchId }, { branchId: newBranchId }),
              current: outcome.current,
            },
          });
          return;
        }
        let updated = outcome.record;
        if (existing?.courierId && existing.branchId !== newBranchId) {
          const detached = await unassignCourierFromOrder(db, {
            orderId: updated.id,
            actorName: req.principal!.name,
            reason: `Автоснятие при переносе заказа в филиал ${newBranchId}`,
          });
          if (detached.ok) {
            updated = detached.order;
          }
        }
        await insertAppLog(db, 'AUDIT', 'OrderBoard', `Заказ ${updated.orderNumber} перенесён в филиал ${newBranchId}`);
        await dispatchPendingOutbox(db);
        res.setHeader('ETag', formatRevisionEtag(updated.revision ?? 1));
        res.json({ order: projectOrderForAccess(updated, access) });
      } catch (err) {
        console.error('Order transfer failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'ORDER_TRANSFER_FAILED',
          category: 'internal',
          message: 'Не удалось перенести заказ.',
        });
      }
    },
  );

  // =========================================================================
  // Chapter 08 (ARC-082..ARC-090): Cart Policy, Strict Revalidation & Repeat Order
  // =========================================================================

  const loadCartCheckoutPolicy = async (db: PgDatabase): Promise<CartCheckoutPolicy> => {
    const saved = await getAppSetting<Partial<CartCheckoutPolicy>>(
      db,
      'cart_checkout_policy',
      DEFAULT_CART_CHECKOUT_POLICY,
    );
    return {
      ...DEFAULT_CART_CHECKOUT_POLICY,
      ...(saved ?? {}),
    };
  };

  app.get('/api/public/cart/policy', async (req, res) => {
    try {
      const db = await getDb();
      const policy = await loadCartCheckoutPolicy(db);
      res.json({ policy });
    } catch (err) {
      console.error('Load public cart policy failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'CART_POLICY_LOAD_FAILED',
        category: 'internal',
        message: 'Не удалось загрузить политику корзины.',
      });
    }
  });

  app.get(
    '/api/admin/settings/cart-policy',
    requireAuth,
    requirePermission('storefront.manage', 'catalog.read'),
    async (req, res) => {
      try {
        const db = await getDb();
        const policy = await loadCartCheckoutPolicy(db);
        res.json({ policy });
      } catch (err) {
        console.error('Load admin cart policy failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CART_POLICY_LOAD_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить настройки политики корзины.',
        });
      }
    },
  );

  app.put(
    '/api/admin/settings/cart-policy',
    requireAuth,
    requirePermission('storefront.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(CartCheckoutPolicyPatchSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const current = await loadCartCheckoutPolicy(db);
        const next: CartCheckoutPolicy = {
          ...current,
          ...parsed.data,
        };
        await setAppSetting(db, 'cart_checkout_policy', next);
        await insertAppLog(
          db,
          'AUDIT',
          'Settings',
          `${req.principal!.name} обновил политику ревалидации корзины и аллергенов`,
        );
        res.json({ ok: true, policy: next });
      } catch (err) {
        console.error('Save admin cart policy failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CART_POLICY_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить настройки политики корзины.',
        });
      }
    },
  );

  app.post('/api/public/cart/revalidate', async (req, res) => {
    try {
      const parsed = parseZodOrRespond(CartRevalidateSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;

      const db = await getDb();
      const [branches, catalogProducts, categories, modifierGroups, policy] = await Promise.all([
        listBranches(db),
        listProducts(db),
        listCategories(db),
        listModifierGroups(db),
        loadCartCheckoutPolicy(db),
      ]);

      const branch =
        (parsed.data.branchId ? branches.find((b) => b.id === parsed.data.branchId) : undefined) ??
        branches[0];

      if (!branch) {
        sendApiError(req, res, {
          status: 404,
          code: 'BRANCH_NOT_FOUND',
          category: 'not_found',
          message: 'Филиал не найден.',
        });
        return;
      }

      const categoriesById = new Map(categories.map((c) => [c.id, c]));
      const itemsDiff: CartRevalidateItemDiff[] = [];
      let previousSubtotal = 0;
      let currentSubtotal = 0;
      let hasBlockingIssues = false;
      let requiresPriceConfirmation = false;

      for (const line of parsed.data.items) {
        const rawSelections: SelectedModifiersMap = line.selections ?? {};
        const fallbackKey = line.cartKey || buildCanonicalCartKey(line.productId, rawSelections, line.variantId);
        const product = catalogProducts.find((p) => p.id === line.productId);

        if (!product) {
          hasBlockingIssues = true;
          const prevUnit = line.expectedUnitPrice ?? 0;
          previousSubtotal += prevUnit * line.quantity;
          itemsDiff.push({
            cartKey: fallbackKey,
            canonicalKey: fallbackKey,
            productId: line.productId,
            productName: 'Удалённое блюдо',
            variantId: line.variantId,
            quantity: line.quantity,
            status: 'product_removed',
            previousUnitPrice: line.expectedUnitPrice,
            currentUnitPrice: 0,
            priceDeltaRub: -prevUnit,
            priceDeltaPercent: prevUnit > 0 ? -100 : 0,
            requiresPriceConfirmation: false,
            blocking: true,
            messages: ['Блюдо удалено из меню и недоступно для заказа.'],
            normalizedSelections: {},
            modifierLabels: [],
            unitWeightGrams: 0,
            unitKcal: 0,
            missingNutritionData: false,
            allergenWarnings: [],
          });
          continue;
        }

        const override = product.branchOverrides.find((o) => o.branchId === branch.id);
        const productAvailable = resolveProductAvailability(product, branch.id).orderable;
        const category = categoriesById.get(product.categoryId);
        const productGroups = resolveEffectiveModifierGroups(
          product,
          category,
          modifierGroups,
          line.variantId,
        );
        const calc = calculateProductPriceWithModifiers(product, productGroups, rawSelections, {
          branchLocalPrice: override?.localPrice,
          branchId: branch.id,
          variantId: line.variantId,
        });

        const canonicalKey = buildCanonicalCartKey(
          product.id,
          calc.normalizedSelections,
          line.variantId,
        );
        const prevUnit = line.expectedUnitPrice ?? calc.unitPrice;
        previousSubtotal += prevUnit * line.quantity;

        const priceDeltaRub = calc.unitPrice - prevUnit;
        const priceDeltaPercent =
          prevUnit > 0 ? Math.round((Math.abs(priceDeltaRub) / prevUnit) * 1000) / 10 : 0;

        let status: CartRevalidateItemStatus = 'ok';
        let blocking = false;
        const messages: string[] = [];

        if (!productAvailable) {
          status = 'product_stopped';
          blocking = true;
          messages.push(`Блюдо «${product.name}» сейчас в стоп-листе филиала «${branch.name}».`);
        } else if (!calc.valid) {
          blocking = true;
          status = calc.validationErrorCodes.includes('OPTION_OUT_OF_STOCK')
            ? 'option_stopped'
            : 'invalid_configuration';
          messages.push(...calc.validationErrors);
        } else if (line.expectedUnitPrice !== undefined && priceDeltaRub !== 0) {
          status = 'price_changed';
          const direction = priceDeltaRub > 0 ? 'увеличилась' : 'снизилась';
          messages.push(
            `Цена «${product.name}» ${direction} с ${prevUnit} ₽ до ${calc.unitPrice} ₽.`,
          );
        }

        const itemNeedsPriceConfirm =
          !blocking &&
          status === 'price_changed' &&
          (Math.abs(priceDeltaRub) >= policy.priceChangeConfirmThresholdRub ||
            priceDeltaPercent >= policy.priceChangeConfirmThresholdPercent);

        if (blocking) {
          hasBlockingIssues = true;
        } else {
          currentSubtotal += calc.unitPrice * line.quantity;
        }
        if (itemNeedsPriceConfirm) {
          requiresPriceConfirmation = true;
        }

        itemsDiff.push({
          cartKey: fallbackKey,
          canonicalKey,
          productId: product.id,
          productName: product.name,
          variantId: line.variantId,
          quantity: line.quantity,
          status,
          previousUnitPrice: line.expectedUnitPrice,
          currentUnitPrice: calc.unitPrice,
          priceDeltaRub,
          priceDeltaPercent,
          requiresPriceConfirmation: itemNeedsPriceConfirm,
          blocking,
          messages,
          normalizedSelections: calc.normalizedSelections,
          modifierLabels: formatModifierSummaryLabels(calc.summaryLines),
          unitWeightGrams: calc.weightGrams,
          unitKcal: calc.kcal,
          missingNutritionData: calc.missingNutritionData,
          allergenWarnings: calc.allergenWarnings,
        });
      }

      const response: CartRevalidateResponse = {
        branchId: branch.id,
        branchName: branch.name,
        valid: !hasBlockingIssues && !requiresPriceConfirmation,
        hasBlockingIssues,
        requiresPriceConfirmation,
        previousSubtotal,
        currentSubtotal,
        subtotalDeltaRub: currentSubtotal - previousSubtotal,
        items: itemsDiff,
        allergenNotice: policy.allergenWarningText,
        policy,
      };
      res.json(response);
    } catch (err) {
      console.error('Cart revalidate failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'CART_REVALIDATE_FAILED',
        category: 'internal',
        message: 'Не удалось выполнить ревалидацию корзины.',
      });
    }
  });

  app.post('/api/public/cart/repeat-order', async (req, res) => {
    try {
      const parsed = parseZodOrRespond(CartRepeatOrderSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;

      const { orderId, orderNumber, branchId } = parsed.data;
      if (!orderId && !orderNumber) {
        sendApiError(req, res, {
          status: 422,
          code: 'ORDER_IDENTIFIER_REQUIRED',
          category: 'validation',
          message: 'Укажите orderId или orderNumber для повтора заказа.',
        });
        return;
      }

      const db = await getDb();
      const order = orderId
        ? await getOrderById(db, orderId)
        : await getOrderByNumber(db, orderNumber!);

      if (!order) {
        sendApiError(req, res, {
          status: 404,
          code: 'ORDER_NOT_FOUND',
          category: 'not_found',
          message: 'Прошлый заказ не найден.',
        });
        return;
      }

      // If guest token is present and order belongs to another customer, deny access
      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        const guestPrincipal = await verifyManagedGuestSession(db, authHeader.slice('Bearer '.length).trim());
        if (guestPrincipal && order.customerId && order.customerId !== guestPrincipal.customerId) {
          sendApiError(req, res, {
            status: 403,
            code: 'ORDER_FORBIDDEN',
            category: 'forbidden',
            message: 'Нет доступа к повтору чужого заказа.',
          });
          return;
        }
      }

      const [branches, catalogProducts, categories, modifierGroups, policy] = await Promise.all([
        listBranches(db),
        listProducts(db),
        listCategories(db),
        listModifierGroups(db),
        loadCartCheckoutPolicy(db),
      ]);

      const targetBranch =
        (branchId ? branches.find((b) => b.id === branchId) : undefined) ??
        branches.find((b) => b.id === order.branchId) ??
        branches[0];

      if (!targetBranch) {
        sendApiError(req, res, {
          status: 404,
          code: 'BRANCH_NOT_FOUND',
          category: 'not_found',
          message: 'Филиал не найден.',
        });
        return;
      }

      const categoriesById = new Map(categories.map((c) => [c.id, c]));
      const restoredItems: RepeatOrderRestoredLine[] = [];
      const conflicts: RepeatOrderConflict[] = [];
      let requiresConfirmation = false;

      for (const pastItem of order.items) {
        const product = catalogProducts.find((p) => p.id === pastItem.productId);
        if (!product) {
          conflicts.push({
            productId: pastItem.productId,
            productName: pastItem.productName,
            code: 'PRODUCT_REMOVED',
            message: `Блюдо «${pastItem.productName}» больше не представлено в меню.`,
            blocking: true,
          });
          requiresConfirmation = true;
          continue;
        }

        const override = product.branchOverrides.find((o) => o.branchId === targetBranch.id);
        const availability = resolveProductAvailability(product, targetBranch.id);
        if (!availability.orderable) {
          conflicts.push({
            productId: product.id,
            productName: product.name,
            code: 'PRODUCT_STOPPED',
            message: availability.message || `Блюдо «${product.name}» сейчас в стоп-листе филиала «${targetBranch.name}».`,
            blocking: true,
          });
          requiresConfirmation = true;
          continue;
        }

        const category = categoriesById.get(product.categoryId);
        const productGroups = resolveEffectiveModifierGroups(
          product,
          category,
          modifierGroups,
          pastItem.variantId,
        );

        // Restore exact snapshot; for legacy orders without snapshot, reconstruct from labels if possible
        let selections: SelectedModifiersMap = pastItem.selectionsSnapshot
          ? JSON.parse(JSON.stringify(pastItem.selectionsSnapshot))
          : {};

        if (Object.keys(selections).length === 0 && pastItem.modifiers && pastItem.modifiers.length > 0) {
          for (const modSummary of pastItem.modifiers) {
            const matchedGroup = productGroups.find((g) => g.name === modSummary.groupName);
            const matchedOption = matchedGroup?.options.find((o) => o.name === modSummary.optionLabel);
            if (matchedGroup && matchedOption) {
              if (!selections[matchedGroup.id]) selections[matchedGroup.id] = {};
              selections[matchedGroup.id][matchedOption.id] = modSummary.quantity ?? 1;
            }
          }
        }

        let calc = calculateProductPriceWithModifiers(product, productGroups, selections, {
          branchLocalPrice: override?.localPrice,
          branchId: targetBranch.id,
          variantId: pastItem.variantId,
        });

        if (!calc.valid) {
          const hasStoppedOption = calc.validationErrorCodes.includes('OPTION_OUT_OF_STOCK');

          if (hasStoppedOption && policy.repeatOrderUnavailablePolicy === 'drop_unavailable_option') {
            // Remove only unavailable options and re-validate strictly (never break required groups)
            const pruned: SelectedModifiersMap = {};
            const droppedNames: string[] = [];
            for (const g of productGroups) {
              const sel = selections[g.id];
              if (!sel) continue;
              for (const [optId, qty] of Object.entries(sel)) {
                const opt = g.options.find((o) => o.id === optId);
                if (!opt) continue;
                if (isModifierOptionAvailable(opt, targetBranch.id)) {
                  if (!pruned[g.id]) pruned[g.id] = {};
                  pruned[g.id][optId] = qty;
                } else {
                  droppedNames.push(opt.name);
                }
              }
            }
            const recalc = calculateProductPriceWithModifiers(product, productGroups, pruned, {
              branchLocalPrice: override?.localPrice,
              branchId: targetBranch.id,
              variantId: pastItem.variantId,
            });
            if (recalc.valid) {
              selections = pruned;
              calc = recalc;
              requiresConfirmation = true;
              conflicts.push({
                productId: product.id,
                productName: product.name,
                code: 'OPTION_DROPPED',
                message: `Для «${product.name}» убраны недоступные опции (${droppedNames.join(', ')}). Проверьте состав перед заказом.`,
                blocking: false,
              });
            } else {
              requiresConfirmation = true;
              conflicts.push({
                productId: product.id,
                productName: product.name,
                code: 'OPTION_STOPPED',
                message: `Блюдо «${product.name}» нельзя повторить автоматически: ${calc.validationErrors[0]}`,
                blocking: true,
              });
              continue;
            }
          } else {
            // 'require_confirm' or 'block_item': NEVER silently substitute or drop options
            requiresConfirmation = true;
            conflicts.push({
              productId: product.id,
              productName: product.name,
              code: hasStoppedOption ? 'OPTION_STOPPED' : 'INVALID_CONFIGURATION',
              message: `Для «${product.name}» требуется повторный выбор опций: ${calc.validationErrors[0]}`,
              blocking: true,
            });
            continue;
          }
        }

        if (calc.unitPrice !== pastItem.unitPrice) {
          const deltaRub = Math.abs(calc.unitPrice - pastItem.unitPrice);
          const deltaPct =
            pastItem.unitPrice > 0 ? (deltaRub / pastItem.unitPrice) * 100 : 0;
          if (
            deltaRub >= policy.priceChangeConfirmThresholdRub ||
            deltaPct >= policy.priceChangeConfirmThresholdPercent
          ) {
            requiresConfirmation = true;
          }
          conflicts.push({
            productId: product.id,
            productName: product.name,
            code: 'PRICE_CHANGED',
            message: `Цена «${product.name}» изменилась с ${pastItem.unitPrice} ₽ до ${calc.unitPrice} ₽.`,
            blocking: false,
          });
        }

        restoredItems.push({
          canonicalKey: buildCanonicalCartKey(
            product.id,
            calc.normalizedSelections,
            pastItem.variantId,
          ),
          productId: product.id,
          productName: product.name,
          variantId: pastItem.variantId,
          quantity: pastItem.quantity,
          unitPrice: calc.unitPrice,
          previousUnitPrice: pastItem.unitPrice,
          selections: calc.normalizedSelections,
          modifierLabels: formatModifierSummaryLabels(calc.summaryLines),
          unitWeightGrams: calc.weightGrams,
          unitKcal: calc.kcal,
          missingNutritionData: calc.missingNutritionData,
          allergenWarnings: calc.allergenWarnings,
        });
      }

      const payload: RepeatOrderResponse = {
        orderId: order.id,
        orderNumber: order.orderNumber,
        branchId: targetBranch.id,
        policyApplied: policy.repeatOrderUnavailablePolicy,
        requiresConfirmation,
        restoredItems,
        conflicts,
      };
      res.json(payload);
    } catch (err) {
      console.error('Repeat order failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'REPEAT_ORDER_FAILED',
        category: 'internal',
        message: 'Не удалось восстановить прошлый заказ.',
      });
    }
  });

  // =========================================================================
  // CHAPTER 09 (ARC-108, ARC-113, ARC-115): UNIFIED CHECKOUT PIPELINE
  // =========================================================================

  app.get('/api/public/checkout/policy', async (_req, res) => {
    try {
      const db = await getDb();
      const policy = await loadCheckoutPolicy(db);
      res.json({ policy });
    } catch {
      res.json({ policy: DEFAULT_CHECKOUT_POLICY });
    }
  });

  app.get(
    '/api/admin/settings/checkout-policy',
    requireAuth,
    requirePermission('catalog.read'),
    async (_req, res) => {
      try {
        const db = await getDb();
        const policy = await loadCheckoutPolicy(db);
        res.json({ policy });
      } catch (err) {
        console.error('Get checkout policy failed:', err);
        res.json({ policy: DEFAULT_CHECKOUT_POLICY });
      }
    },
  );

  app.put(
    '/api/admin/settings/checkout-policy',
    requireAuth,
    requirePermission('storefront.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(CheckoutPolicyPatchSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const current = await loadCheckoutPolicy(db);
        const nextPolicy = normalizeCheckoutPolicy({
          ...current,
          ...parsed.data,
          updatedAt: new Date().toISOString(),
        });
        await setAppSetting(db, 'checkout_policy', nextPolicy);
        await insertAppLog(
          db,
          'INFO',
          'CheckoutPolicy',
          `${req.principal?.name ?? 'Администратор'} обновил настройки чекаута (quoteTTL=${nextPolicy.quoteTtlMinutes}м, holdTTL=${nextPolicy.paymentHoldTtlMinutes}м, режим=${nextPolicy.flowMode})`,
        );
        res.json({ policy: nextPolicy });
      } catch (err) {
        console.error('Save checkout policy failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CHECKOUT_POLICY_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить политику оформления заказа.',
        });
      }
    },
  );

  // Step 1 of unified pipeline: Server-side Quote calculation with TTL & quoteHash
  app.post('/api/public/quote', async (req, res) => {
    try {
      const parsed = parseZodOrRespond(CheckoutQuoteRequestSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;

      const db = await getDb();
      const input: ParsedQuoteInput = parsed.data;
      const evaluated = await evaluateCheckoutQuote(db, req, input, {
        skipAddressRequirement: !input.address,
      });
      if (!evaluated.ok) {
        sendApiError(req, res, {
          status: evaluated.status,
          code: evaluated.code,
          category: evaluated.category,
          message: evaluated.message,
          context: evaluated.context,
        });
        return;
      }

      await saveCheckoutQuote(db, {
        snapshot: evaluated.snapshot,
        customerId: evaluated.authGuest?.id ?? null,
        requestPayload: input as unknown as Record<string, unknown>,
      });

      res.status(201).json({ quote: evaluated.snapshot });
    } catch (err) {
      console.error('Checkout quote failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'CHECKOUT_QUOTE_FAILED',
        category: 'internal',
        message: 'Не удалось рассчитать стоимость заказа.',
      });
    }
  });

  // Step 2 of unified pipeline: Strict Idempotent Confirm with quoteHash verification -> 409 QUOTE_STALE
  app.post('/api/public/checkout/confirm', async (req, res) => {
    try {
      const idempotencyKey = extractIdempotencyKey(req);
      if (!idempotencyKey || idempotencyKey === '__INVALID__') {
        sendApiError(req, res, {
          status: 400,
          code: idempotencyKey === '__INVALID__' ? 'INVALID_IDEMPOTENCY_KEY' : 'IDEMPOTENCY_KEY_REQUIRED',
          category: 'validation',
          message: 'Для подтверждения заказа обязателен заголовок Idempotency-Key.',
        });
        return;
      }

      const parsed = parseZodOrRespond(CheckoutConfirmRequestSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;

      const db = await getDb();
      const confirmInput: ParsedConfirmInput = parsed.data;

      const idemp = await executeIdempotent<PublicOrderOutcome | PublicOrderFailure>(db, {
        scope: 'POST:/api/public/checkout/confirm',
        key: idempotencyKey,
        payload: confirmInput,
        requestId: getRequestId(req),
        run: async () => {
          const stored = await getCheckoutQuoteById(db, confirmInput.quoteId);
          if (!stored) {
            const fail: PublicOrderFailure = {
              ok: false,
              status: 404,
              code: 'QUOTE_NOT_FOUND',
              category: 'not_found',
              message: 'Расчёт заказа не найден. Обновите корзину и попробуйте снова.',
            };
            return { status: fail.status, body: fail, persistable: false };
          }

          if (stored.status === 'confirmed' && stored.confirmedOrderId) {
            const fail: PublicOrderFailure = {
              ok: false,
              status: 409,
              code: 'QUOTE_ALREADY_CONFIRMED',
              category: 'conflict',
              message: 'Этот расчёт уже был подтверждён ранее.',
              context: { orderId: stored.confirmedOrderId },
            };
            return { status: fail.status, body: fail, persistable: false };
          }

          if (stored.status === 'expired' || Date.now() > stored.expiresAtMs) {
            await markQuoteExpired(db, stored.id);
            const fail: PublicOrderFailure = {
              ok: false,
              status: 409,
              code: 'QUOTE_EXPIRED',
              category: 'conflict',
              message: 'Срок действия расчёта истёк. Пересчитайте корзину перед подтверждением.',
            };
            return { status: fail.status, body: fail, persistable: false };
          }

          const policy = await loadCheckoutPolicy(db);
          if (policy.requireEmail && !confirmInput.email?.trim()) {
            const fail: PublicOrderFailure = {
              ok: false,
              status: 422,
              code: 'EMAIL_REQUIRED',
              category: 'validation',
              message: 'Укажите email для чека и уведомлений.',
            };
            return { status: fail.status, body: fail, persistable: false };
          }

          const origReq = stored.requestPayload as unknown as ParsedQuoteInput;
          const nextPaymentMethod = confirmInput.paymentMethod ?? stored.snapshot.paymentMethod;
          const nextAddress =
            stored.snapshot.fulfillment === 'delivery'
              ? (confirmInput.address?.trim() || stored.snapshot.address || origReq.address || '')
              : '';

          // Re-evaluate live catalog, branch, modifiers, stop-lists, promos and delivery
          const liveEval = await evaluateCheckoutQuote(
            db,
            req,
            {
              branchId: stored.branchId,
              fulfillment: stored.snapshot.fulfillment,
              address: nextAddress,
              lat: origReq.lat,
              lon: origReq.lon,
              promoCode: stored.snapshot.promoCode,
              paymentMethod: stored.snapshot.paymentMethod,
              bonusToSpend: origReq.bonusToSpend,
              preorderSlot: stored.snapshot.preorderSlot,
              customerPhone: confirmInput.customerPhone,
              sourceChannel: stored.snapshot.sourceChannel,
              isTest: stored.isTest,
              items: origReq.items,
            },
            { quoteIdOverride: stored.id },
          );

          if (!liveEval.ok) {
            if (liveEval.code === 'GUEST_AUTH_REQUIRED' || liveEval.status === 401) {
              return { status: liveEval.status, body: liveEval, persistable: false };
            }
            const diff = computeQuoteStaleDiff(stored.snapshot, null, {
              productId: String(liveEval.context?.productId ?? ''),
              productName: String(liveEval.context?.productName ?? ''),
              message: liveEval.message,
            });
            const fail: PublicOrderFailure = {
              ok: false,
              status: 409,
              code: 'QUOTE_STALE',
              category: 'conflict',
              message: `Состав или доступность корзины изменились: ${liveEval.message}`,
              context: {
                reason: liveEval.code,
                diff,
                freshQuote: null,
              },
            };
            return { status: fail.status, body: fail, persistable: false };
          }

          if (
            confirmInput.quoteHash !== stored.quoteHash ||
            liveEval.snapshot.quoteHash !== stored.quoteHash
          ) {
            // Save a fresh quote so the client can immediately confirm updated totals
            const freshId = `qt-${crypto.randomUUID().slice(0, 12)}`;
            const freshSnapshot: CheckoutQuoteSnapshot = {
              ...liveEval.snapshot,
              quoteId: freshId,
            };
            await saveCheckoutQuote(db, {
              snapshot: freshSnapshot,
              customerId: liveEval.authGuest?.id ?? null,
              requestPayload: origReq as unknown as Record<string, unknown>,
            });
            const diff = computeQuoteStaleDiff(stored.snapshot, freshSnapshot);
            const fail: PublicOrderFailure = {
              ok: false,
              status: 409,
              code: 'QUOTE_STALE',
              category: 'conflict',
              message: 'Цены, скидки или условия доставки изменились с момента расчёта. Проверьте обновлённую сумму и подтвердите заказ.',
              context: {
                diff,
                freshQuote: freshSnapshot,
              },
            };
            return { status: fail.status, body: fail, persistable: false };
          }

          const outcome = await confirmCheckoutFromEvaluated(
            db,
            req,
            liveEval,
            {
              customerName: confirmInput.customerName,
              customerPhone: confirmInput.customerPhone,
              address: nextAddress || undefined,
              comment: confirmInput.comment,
              paymentMethod: nextPaymentMethod,
              utmSource: confirmInput.utmSource,
              utmMedium: confirmInput.utmMedium,
              utmCampaign: confirmInput.utmCampaign,
            },
            { actorName: 'Витрина гостя', isTest: stored.isTest },
          );

          return {
            status: outcome.status,
            body: outcome,
            persistable: outcome.ok,
          };
        },
      });

      if (idemp.kind === 'conflict_payload') {
        sendApiError(req, res, {
          status: 409,
          code: 'IDEMPOTENCY_KEY_CONFLICT',
          category: 'conflict',
          message: 'Ключ Idempotency-Key уже использован для другого подтверждения заказа.',
        });
        return;
      }
      if (idemp.kind === 'in_progress') {
        sendApiError(req, res, {
          status: 409,
          code: 'IDEMPOTENCY_IN_PROGRESS',
          category: 'conflict',
          message: 'Подтверждение заказа уже выполняется. Повторите через секунду.',
        });
        return;
      }
      if (!idemp.body.ok) {
        sendApiError(req, res, {
          status: idemp.body.status,
          code: idemp.body.code,
          category: idemp.body.category,
          message: idemp.body.message,
          context: idemp.body.context,
        });
        return;
      }
      if (idemp.replayed) {
        res.setHeader('X-Idempotency-Replayed', 'true');
      }
      res.status(idemp.status).json(idemp.body.body);
    } catch (err) {
      console.error('Checkout confirm failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'CHECKOUT_CONFIRM_FAILED',
        category: 'internal',
        message: 'Не удалось подтвердить заказ.',
      });
    }
  });

  // Payment session recovery (ARC-113)
  app.get('/api/public/orders/:orderNumber/payment-session', async (req, res) => {
    try {
      const db = await getDb();
      const orderNumber = sanitizeString(req.params.orderNumber, 64);
      const order = await getOrderByNumber(db, orderNumber);
      if (!order) {
        sendApiError(req, res, {
          status: 404,
          code: 'ORDER_NOT_FOUND',
          category: 'not_found',
          message: 'Заказ не найден.',
        });
        return;
      }

      const authHeader = req.headers.authorization;
      const guestPrincipal =
        authHeader && authHeader.startsWith('Bearer ')
          ? await verifyManagedGuestSession(db, authHeader.slice('Bearer '.length).trim())
          : null;
      const phoneLast4 = sanitizeString(req.query.phoneLast4, 4);
      const orderLast4 = order.customerPhone.replace(/\D/g, '').slice(-4);
      const isAuthorized =
        (guestPrincipal && order.customerId && guestPrincipal.customerId === order.customerId) ||
        (phoneLast4.length === 4 && phoneLast4 === orderLast4);

      if (!isAuthorized) {
        sendApiError(req, res, {
          status: 403,
          code: 'ORDER_ACCESS_DENIED',
          category: 'forbidden',
          message: 'Подтвердите последние 4 цифры телефона или войдите в профиль гостя.',
        });
        return;
      }

      const branches = await listBranches(db);
      const branch = branches.find((b) => b.id === order.branchId);
      const allowedPaymentMethods = branch
        ? resolveAllowedPaymentMethods(branch)
        : (['online_tbank_sbp', 'online_yookassa', 'cash'] as PaymentMethod[]);

      let session = await getPaymentByOrderId(db, order.id);
      const isOnline =
        order.paymentMethod === 'online_yookassa' || order.paymentMethod === 'online_tbank_sbp';
      const isExpired = Boolean(order.paymentExpiresAtMs && Date.now() > order.paymentExpiresAtMs);

      if (
        isOnline &&
        order.paymentStatus === 'pending' &&
        order.status !== 'CANCELLED' &&
        !isExpired &&
        (!session || session.status !== 'pending')
      ) {
        const provider: OnlinePaymentProvider =
          order.paymentMethod === 'online_yookassa' ? 'yookassa' : 'tbank_sbp';
        const fallbackOrigin = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
        session = await createPaymentSession(db, order, provider, fallbackOrigin);
      }

      const payload: OrderPaymentRecoveryResponse = {
        orderNumber: order.orderNumber,
        paymentMethod: order.paymentMethod,
        paymentStatus: order.paymentStatus,
        total: order.total,
        paymentExpiresAtMs: order.paymentExpiresAtMs ?? null,
        allowedPaymentMethods,
        paymentSession: session,
      };
      res.json(payload);
    } catch (err) {
      console.error('Payment session recovery failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'PAYMENT_SESSION_RECOVERY_FAILED',
        category: 'internal',
        message: 'Не удалось восстановить платёжную сессию.',
      });
    }
  });

  // Safe payment method switch while unpaid (ARC-113)
  app.post('/api/public/orders/:orderNumber/payment-method', async (req, res) => {
    try {
      const parsed = parseZodOrRespond(OrderPaymentSwitchSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;

      const db = await getDb();
      const policy = await loadCheckoutPolicy(db);
      if (!policy.allowPaymentSwitchWhilePending) {
        sendApiError(req, res, {
          status: 403,
          code: 'PAYMENT_SWITCH_DISABLED',
          category: 'business',
          message: 'Смена способа оплаты после оформления отключена настройками ресторана.',
        });
        return;
      }

      const orderNumber = sanitizeString(req.params.orderNumber, 64);
      const order = await getOrderByNumber(db, orderNumber);
      if (!order) {
        sendApiError(req, res, {
          status: 404,
          code: 'ORDER_NOT_FOUND',
          category: 'not_found',
          message: 'Заказ не найден.',
        });
        return;
      }

      const authHeader = req.headers.authorization;
      const guestPrincipal =
        authHeader && authHeader.startsWith('Bearer ')
          ? await verifyManagedGuestSession(db, authHeader.slice('Bearer '.length).trim())
          : null;
      const phoneLast4 = parsed.data.phoneLast4 ?? '';
      const orderLast4 = order.customerPhone.replace(/\D/g, '').slice(-4);
      const isAuthorized =
        (guestPrincipal && order.customerId && guestPrincipal.customerId === order.customerId) ||
        (phoneLast4.length === 4 && phoneLast4 === orderLast4);

      if (!isAuthorized) {
        sendApiError(req, res, {
          status: 403,
          code: 'ORDER_ACCESS_DENIED',
          category: 'forbidden',
          message: 'Недостаточно прав для изменения способа оплаты заказа.',
        });
        return;
      }

      if (order.paymentStatus !== 'pending' || order.status === 'CANCELLED' || order.status === 'DELIVERED') {
        sendApiError(req, res, {
          status: 409,
          code: 'ORDER_PAYMENT_IMMUTABLE',
          category: 'conflict',
          message: 'Способ оплаты можно изменить только для неоплаченного активного заказа.',
        });
        return;
      }

      const branches = await listBranches(db);
      const branch = branches.find((b) => b.id === order.branchId);
      const branchAllowed = branch
        ? resolveAllowedPaymentMethods(branch)
        : (['online_tbank_sbp', 'online_yookassa', 'cash'] as PaymentMethod[]);
      const rawPmCfg = await getAppSetting<import('../../../types/domain.ts').PaymentMethodsConfig>(
        db,
        'payment_methods_config',
        DEFAULT_PAYMENT_METHODS_CONFIG,
      );
      const pmEval = evaluateAllowedPaymentMethods(normalizePaymentMethodsConfig(rawPmCfg), {
        branchId: order.branchId,
        fulfillment: order.fulfillment,
        isPreorder: Boolean(order.preorderSlot),
        sourceChannel: order.sourceChannel ?? 'web',
        totalRub: order.total,
        branchAllowedMethods: branchAllowed,
      });
      const allowed = pmEval.allowedMethods;
      const nextMethod = parsed.data.paymentMethod;
      if (!allowed.includes(nextMethod)) {
        sendApiError(req, res, {
          status: 422,
          code: 'PAYMENT_METHOD_NOT_ALLOWED',
          category: 'validation',
          message:
            pmEval.rejectedReasons[nextMethod] ||
            'Выбранный способ оплаты недоступен для данного заказа.',
          context: { allowedPaymentMethods: allowed },
        });
        return;
      }

      const isNextOnline = nextMethod === 'online_yookassa' || nextMethod === 'online_tbank_sbp';
      const nextExpiresAtMs = isNextOnline
        ? Date.now() + policy.paymentHoldTtlMinutes * 60_000
        : null;

      const updated = await updateOrderPaymentMethod(
        db,
        order.id,
        nextMethod,
        'Гость (смена оплаты)',
        `Способ оплаты изменён с ${order.paymentMethod} на ${nextMethod}`,
        nextExpiresAtMs,
      );
      if (!updated) {
        sendApiError(req, res, {
          status: 404,
          code: 'ORDER_NOT_FOUND',
          category: 'not_found',
          message: 'Заказ не найден.',
        });
        return;
      }

      await updatePaymentHoldForOrder(
        db,
        updated.id,
        nextMethod,
        nextExpiresAtMs ?? Date.now() + policy.paymentHoldTtlMinutes * 60_000,
        !isNextOnline,
      );

      let paymentSession: PaymentSessionInfo | null = null;
      if (isNextOnline) {
        const provider: OnlinePaymentProvider =
          nextMethod === 'online_yookassa' ? 'yookassa' : 'tbank_sbp';
        const fallbackOrigin = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
        paymentSession = await createPaymentSession(db, updated, provider, fallbackOrigin);
      } else {
        await captureCheckoutHoldsForOrder(db, updated.id);
        if (!updated.isTest && branch) {
          try {
            await sendOrderToBranchTelegram(db, updated, branch);
          } catch {
            await enqueueJob(db, {
              jobType: 'telegram.send_order',
              queue: 'notifications',
              priority: 80,
              payload: { orderId: updated.id, branchId: branch.id },
              idempotencyKey: `tg:send:${updated.id}:switch`,
              maxAttempts: 5,
              backoffSec: 15,
            });
          }
        }
      }

      await dispatchPendingOutbox(db);
      res.json({
        order: {
          id: updated.id,
          orderNumber: updated.orderNumber,
          paymentMethod: updated.paymentMethod,
          paymentStatus: updated.paymentStatus,
          paymentExpiresAtMs: updated.paymentExpiresAtMs ?? null,
        },
        paymentSession,
      });
    } catch (err) {
      console.error('Switch payment method failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'PAYMENT_SWITCH_FAILED',
        category: 'internal',
        message: 'Не удалось сменить способ оплаты.',
      });
    }
  });

  // Manual operator order creation via unified pipeline (ARC-108)
  app.post(
    '/api/admin/orders/manual',
    requireAuth,
    requirePermission('orders.update_status'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(AdminManualOrderCreateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const p = req.principal!;
        const access = req.access!;
        const policy = await loadCheckoutPolicy(db);

        if (!policy.allowManualOrderCreate) {
          sendApiError(req, res, {
            status: 403,
            code: 'MANUAL_ORDER_DISABLED',
            category: 'business',
            message: 'Ручное создание заказов отключено в настройках чекаута.',
          });
          return;
        }

        if (!canAccessBranch(access, parsed.data.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к созданию заказов в этом филиале.',
          });
          return;
        }

        const quoteEval = await evaluateCheckoutQuote(
          db,
          req,
          {
            branchId: parsed.data.branchId,
            fulfillment: parsed.data.fulfillment,
            address: parsed.data.address,
            promoCode: parsed.data.promoCode,
            paymentMethod: parsed.data.paymentMethod,
            preorderSlot: parsed.data.preorderSlot,
            customerPhone: parsed.data.customerPhone,
            sourceChannel: 'manual_operator',
            isTest: parsed.data.isTest,
            items: parsed.data.items,
          },
          { allowWhenClosed: true, skipAddressRequirement: parsed.data.fulfillment === 'pickup' },
        );

        if (!quoteEval.ok) {
          sendApiError(req, res, {
            status: quoteEval.status,
            code: quoteEval.code,
            category: quoteEval.category,
            message: quoteEval.message,
            context: quoteEval.context,
          });
          return;
        }

        await saveCheckoutQuote(db, {
          snapshot: quoteEval.snapshot,
          customerId: quoteEval.authGuest?.id ?? null,
          requestPayload: parsed.data as unknown as Record<string, unknown>,
        });

        const outcome = await confirmCheckoutFromEvaluated(
          db,
          req,
          quoteEval,
          {
            customerName: parsed.data.customerName,
            customerPhone: parsed.data.customerPhone,
            address: parsed.data.address,
            comment: parsed.data.comment,
            paymentMethod: parsed.data.paymentMethod,
          },
          { actorName: p.name, isTest: parsed.data.isTest },
        );

        if (!outcome.ok) {
          sendApiError(req, res, {
            status: outcome.status,
            code: outcome.code,
            category: outcome.category,
            message: outcome.message,
            context: outcome.context,
          });
          return;
        }

        const fullOrder = await getOrderById(db, String((outcome.body.order as { id: string }).id));
        res.status(201).json({
          ...outcome.body,
          fullOrder,
        });
      } catch (err) {
        console.error('Manual order creation failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'MANUAL_ORDER_FAILED',
          category: 'internal',
          message: 'Не удалось создать ручной заказ.',
        });
      }
    },
  );

  // Manual operator order edit with server recalculation, revision history & consent flag (ARC-108)
  app.patch(
    '/api/admin/orders/:id/edit',
    requireAuth,
    requirePermission('orders.update_status'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(AdminOrderEditSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const expectedRevision = parseExpectedRevision(req);
        if (expectedRevision === null) {
          sendApiError(req, res, {
            status: 400,
            code: 'INVALID_IF_MATCH',
            category: 'validation',
            message: 'Некорректный заголовок If-Match или поле expectedRevision.',
          });
          return;
        }

        const db = await getDb();
        const p = req.principal!;
        const access = req.access!;
        const orderId = sanitizeString(req.params.id, 64);
        const existing = await getOrderById(db, orderId);
        if (!existing) {
          sendApiError(req, res, {
            status: 404,
            code: 'ORDER_NOT_FOUND',
            category: 'not_found',
            message: 'Заказ не найден.',
          });
          return;
        }

        if (!canAccessBranch(access, existing.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к редактированию заказов чужого филиала.',
          });
          return;
        }

        const policy = await loadCheckoutPolicy(db);
        if (!policy.editableStatuses.includes(existing.status)) {
          sendApiError(req, res, {
            status: 409,
            code: 'ORDER_NOT_EDITABLE',
            category: 'conflict',
            message: `Заказ в статусе «${existing.status}» нельзя редактировать по политике ресторана.`,
          });
          return;
        }

        const pricePolicy = parsed.data.pricePolicy ?? policy.manualPricePolicy;
        const [catalogProducts, categories, modifierGroups, branches, brand, allPromos] = await Promise.all([
          listProducts(db),
          listCategories(db),
          listModifierGroups(db),
          listBranches(db),
          getAppSetting<BrandSettings>(db, 'brand_settings', INITIAL_BRAND_SETTINGS),
          listPromotions(db),
        ]);
        const branch = branches.find((b) => b.id === existing.branchId);
        const categoriesById = new Map(categories.map((c) => [c.id, c]));

        const nextItems: OrderItem[] = [];
        const evalItems: { productId: string; categoryId: string; unitPrice: number; quantity: number }[] = [];

        for (const line of parsed.data.items) {
          const product = catalogProducts.find((pr) => pr.id === line.productId);
          if (!product) {
            sendApiError(req, res, {
              status: 400,
              code: 'PRODUCT_NOT_FOUND',
              category: 'business',
              message: `Блюдо "${line.productId}" не найдено в меню.`,
            });
            return;
          }

          const override = product.branchOverrides.find((o) => o.branchId === existing.branchId);
          const category = categoriesById.get(product.categoryId);
          const productGroups = resolveEffectiveModifierGroups(
            product,
            category,
            modifierGroups,
            line.variantId,
          );
          const selections = buildSelectionsFromInput(line);
          const calc = calculateProductPriceWithModifiers(product, productGroups, selections, {
            branchLocalPrice: override?.localPrice,
            branchId: existing.branchId,
            variantId: line.variantId,
          });
          if (!calc.valid) {
            sendApiError(req, res, {
              status: 422,
              code: 'INVALID_MODIFIERS',
              category: 'validation',
              message: calc.validationErrors[0] || `Некорректные модификаторы для «${product.name}».`,
            });
            return;
          }

          const origMatch = existing.items.find(
            (oi) => oi.productId === product.id && (oi.variantId ?? '') === (line.variantId ?? ''),
          );
          const unitPrice =
            pricePolicy === 'keep_original_unit_prices' && origMatch
              ? origMatch.unitPrice
              : calc.unitPrice;

          evalItems.push({
            productId: product.id,
            categoryId: product.categoryId,
            unitPrice,
            quantity: line.quantity,
          });
          nextItems.push({
            id: `itm-${crypto.randomUUID().slice(0, 8)}`,
            productId: product.id,
            productName: product.name,
            variantId: line.variantId,
            quantity: line.quantity,
            unitPrice,
            modifiers: calc.summaryLines,
            selectionsSnapshot: calc.normalizedSelections,
            kitchenModifications: calc.kitchenModifications,
            unitWeightGrams: calc.weightGrams,
            unitKcal: calc.kcal,
            missingNutritionData: calc.missingNutritionData,
          });
        }

        const nextFulfillment = parsed.data.fulfillment ?? existing.fulfillment;
        const nextAddress =
          nextFulfillment === 'delivery'
            ? (parsed.data.address ?? existing.address)
            : undefined;
        const nextComment = parsed.data.comment ?? existing.comment;
        const nextBaseDeliveryFee = nextFulfillment === 'pickup' ? 0 : existing.deliveryFee;

        const promoResult = evaluatePromotions(
          allPromos.filter((pr) => pr.active),
          {
            items: evalItems,
            fulfillment: nextFulfillment,
            branchId: existing.branchId,
            promoCode: parsed.data.promoCode || undefined,
            customerSegment: 'active',
            baseDeliveryFee: nextBaseDeliveryFee,
            maxDiscountCapPercent: brand.maxDiscountCapPercent,
          },
        );

        const nextTotal = Math.max(
          0,
          promoResult.subtotal - promoResult.discountAmount - existing.bonusSpent + promoResult.deliveryFee,
        );
        const deltaRub = nextTotal - existing.total;
        const consentRequired = deltaRub >= policy.consentThresholdRub && deltaRub > 0;
        const adjustmentType: OrderAdjustmentType =
          existing.paymentStatus === 'paid'
            ? deltaRub > 0
              ? 'surcharge_required'
              : deltaRub < 0
                ? 'partial_refund_required'
                : 'none'
            : 'none';

        const diffSummary: string[] = [];
        if (deltaRub !== 0) {
          diffSummary.push(`Сумма: ${existing.total} ₽ → ${nextTotal} ₽ (${deltaRub > 0 ? '+' : ''}${deltaRub} ₽)`);
        }
        if (nextFulfillment !== existing.fulfillment) {
          diffSummary.push(`Способ получения: ${existing.fulfillment} → ${nextFulfillment}`);
        }
        diffSummary.push(`Позиций: ${existing.items.length} → ${nextItems.length}`);
        if (adjustmentType === 'surcharge_required') {
          diffSummary.push(`Требуется доплата ${deltaRub} ₽ (заказ уже оплачен)`);
        } else if (adjustmentType === 'partial_refund_required') {
          diffSummary.push(`Требуется частичный возврат ${Math.abs(deltaRub)} ₽`);
        }
        if (consentRequired) {
          diffSummary.push(`Требуется согласие гостя (увеличение ≥ ${policy.consentThresholdRub} ₽)`);
        }

        const outcome = await updateOrderCompositionWithRevision(
          db,
          existing.id,
          {
            items: nextItems,
            fulfillment: nextFulfillment,
            address: nextAddress,
            comment: nextComment,
            subtotal: promoResult.subtotal,
            discountAmount: promoResult.discountAmount,
            deliveryFee: promoResult.deliveryFee,
            total: nextTotal,
            appliedPromoTitle: promoResult.appliedRules[0]?.title ?? existing.appliedPromoTitle,
            customerConsentRequired: consentRequired,
          },
          p.name,
          `Коррекция заказа: ${parsed.data.reason} (${diffSummary.join('; ')})`,
          expectedRevision,
        );

        if (!outcome.ok) {
          if (outcome.reason === 'not_found') {
            sendApiError(req, res, {
              status: 404,
              code: 'ORDER_NOT_FOUND',
              category: 'not_found',
              message: 'Заказ не найден.',
            });
            return;
          }
          sendApiError(req, res, {
            status: 409,
            code: 'VERSION_CONFLICT',
            category: 'conflict',
            message: 'Заказ был изменён другим сотрудником. Обновите карточку и повторите.',
            context: {
              currentRevision: outcome.current.revision ?? 1,
              expectedRevision,
              diff: computeRecordDiff(
                { total: existing.total, itemsCount: existing.items.length },
                { total: outcome.current.total, itemsCount: outcome.current.items.length },
              ),
            },
          });
          return;
        }

        const revisionRecord = await insertOrderRevision(db, {
          orderId: outcome.record.id,
          revision: outcome.record.revision ?? 2,
          actorName: p.name,
          reason: parsed.data.reason,
          pricePolicy,
          previousTotal: existing.total,
          newTotal: nextTotal,
          consentRequired,
          adjustmentType,
          diffSummary,
        });

        await appendOutboxEvent(db, {
          eventType: 'kitchen:order_updated',
          aggregateType: 'order',
          aggregateId: outcome.record.id,
          branchId: outcome.record.branchId,
          visibility: 'admin',
          payload: {
            orderId: outcome.record.id,
            orderNumber: outcome.record.orderNumber,
            revision: outcome.record.revision ?? 2,
            reason: parsed.data.reason,
            diffSummary,
            ts: Date.now(),
          },
        });

        if (!outcome.record.isTest && branch) {
          try {
            await syncOrderTelegramMessage(db, outcome.record, branch);
          } catch {
            // non-fatal
          }
        }

        await insertAppLog(
          db,
          'INFO',
          'OrderEdit',
          `${p.name} скорректировал заказ ${outcome.record.orderNumber} (rev ${outcome.record.revision}): ${parsed.data.reason}`,
        );
        await dispatchPendingOutbox(db);

        res.setHeader('ETag', formatRevisionEtag(outcome.record.revision ?? 1));
        res.json({
          order: projectOrderForAccess(outcome.record, access),
          revisionRecord,
        });
      } catch (err) {
        console.error('Order edit failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'ORDER_EDIT_FAILED',
          category: 'internal',
          message: 'Не удалось скорректировать заказ.',
        });
      }
    },
  );

  app.get(
    '/api/admin/orders/:id/revisions',
    requireAuth,
    requirePermission('orders.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const access = req.access!;
        const orderId = sanitizeString(req.params.id, 64);
        const order = await getOrderById(db, orderId);
        if (!order) {
          sendApiError(req, res, {
            status: 404,
            code: 'ORDER_NOT_FOUND',
            category: 'not_found',
            message: 'Заказ не найден.',
          });
          return;
        }
        if (!canAccessBranch(access, order.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к истории ревизий чужого филиала.',
          });
          return;
        }
        const revisions = await listOrderRevisions(db, order.id);
        res.json({ revisions });
      } catch (err) {
        console.error('List order revisions failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'ORDER_REVISIONS_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить историю изменений заказа.',
        });
      }
    },
  );

  // Chapter 22 (ARC-121..ARC-125): KDS Stations, Branch Stock Limits & Cash Shifts
  registerKdsShiftsRoutes(app);
}
