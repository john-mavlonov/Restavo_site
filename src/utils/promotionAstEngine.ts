import type {
  ComboAppliedSummary,
  ComboLineAllocationDetail,
  ComboPartialRefundPreview,
  ComboSetRecord,
  FulfillmentType,
  PromotionBuyGetConfig,
  PromotionCompatibilityMatrixConfig,
  PromotionConditionGroup,
  PromotionConditionLeaf,
  PromotionConditionNode,
  PromotionDiscountBase,
  PromotionEvaluatedGift,
  PromotionLineAllocation,
  PromotionRemovedGift,
  PromotionRule,
  PromotionScopeFilter,
  PromotionSimulationRejectedRule,
  PromotionSimulationResult,
  PromotionStatus,
  PromotionTemplateDefinition,
  RfmSegment,
} from '../types/domain';

// ============================================================================
// Chapter 19 (ARC-091..099): Unified Promotion AST, Allocation, Matrix,
// Gifts, N+M, and Combos Engine (shared pure deterministic client+server module)
// ============================================================================

export const DEFAULT_PROMOTION_COMPATIBILITY_MATRIX: PromotionCompatibilityMatrixConfig = {
  groups: [
    {
      id: 'general',
      name: 'Общие скидки',
      description: 'Автоматические процентные и фиксированные скидки на чек',
      priority: 50,
    },
    {
      id: 'promo_code',
      name: 'Промокоды',
      description: 'Публичные и закрытые промокоды',
      priority: 70,
    },
    {
      id: 'combo',
      name: 'Комбо и N+M',
      description: 'Наборы комбо и акции формата 2+1 / купи N получи M',
      priority: 80,
    },
    {
      id: 'loyalty',
      name: 'Лояльность и ДР',
      description: 'Первый заказ, день рождения, VIP-сегменты',
      priority: 60,
    },
    {
      id: 'delivery',
      name: 'Доставка',
      description: 'Бесплатная доставка и скидки на доставку',
      priority: 40,
    },
    {
      id: 'gifts',
      name: 'Подарки',
      description: 'Подарки к заказу от суммы и выбор подарка',
      priority: 30,
    },
  ],
  pairs: [
    { groupA: 'general', groupB: 'promo_code', compatible: false },
    { groupA: 'general', groupB: 'loyalty', compatible: false },
    { groupA: 'promo_code', groupB: 'loyalty', compatible: false },
    { groupA: 'general', groupB: 'combo', compatible: false },
    { groupA: 'promo_code', groupB: 'combo', compatible: false },
    { groupA: 'general', groupB: 'delivery', compatible: true },
    { groupA: 'general', groupB: 'gifts', compatible: true },
    { groupA: 'promo_code', groupB: 'delivery', compatible: true },
    { groupA: 'promo_code', groupB: 'gifts', compatible: true },
    { groupA: 'combo', groupB: 'delivery', compatible: true },
    { groupA: 'combo', groupB: 'gifts', compatible: true },
    { groupA: 'loyalty', groupB: 'delivery', compatible: true },
    { groupA: 'loyalty', groupB: 'gifts', compatible: true },
    { groupA: 'delivery', groupB: 'gifts', compatible: true },
  ],
  maxTotalDiscountPercent: 30,
  maxTotalDiscountRub: null,
  allowStackWithBonuses: true,
  allowStackWithDeliveryDiscount: true,
  allowStackWithGifts: true,
  defaultDiscountBase: 'original',
  autoSelectBestForGuest: true,
};

export const PROMOTION_TEMPLATES_12: PromotionTemplateDefinition[] = [
  {
    id: 'tpl-happy-hours',
    name: 'Счастливые часы −15%',
    category: 'discount',
    badge: 'Расписание',
    summary: 'Автоскидка −15% по будням с 12:00 до 16:00 в часовом поясе филиала.',
    draft: {
      title: 'Счастливые часы −15%',
      mechanic: 'happy_hours',
      status: 'active',
      active: true,
      visibility: 'public',
      value: 15,
      fulfillment: 'all',
      minSubtotal: 900,
      daysOfWeek: [1, 2, 3, 4],
      timeFrom: '12:00',
      timeTo: '16:00',
      stacking: 'best_for_guest',
      compatibilityGroup: 'general',
      discountBase: 'original',
      priority: 55,
      conditionAst: {
        kind: 'group',
        id: 'root',
        logic: 'AND',
        nodes: [{ kind: 'leaf', id: 'c1', field: 'subtotal', operator: 'gte', numberValue: 900 }],
      },
    },
  },
  {
    id: 'tpl-fixed-exclude',
    name: 'Фикс. скидка −300 ₽ с исключениями',
    category: 'discount',
    badge: 'Попозиционно',
    summary: 'Пропорциональное распределение скидки ₽ с исключением выбранных категорий.',
    draft: {
      title: 'Скидка 300 ₽ от 1 500 ₽',
      mechanic: 'fixed_discount',
      status: 'active',
      active: true,
      visibility: 'public',
      value: 300,
      fulfillment: 'all',
      minSubtotal: 1500,
      stacking: 'best_for_guest',
      compatibilityGroup: 'general',
      discountBase: 'original',
      priority: 60,
      scope: { excludeCategoryIds: [] },
      conditionAst: {
        kind: 'group',
        id: 'root',
        logic: 'AND',
        nodes: [{ kind: 'leaf', id: 'c1', field: 'subtotal', operator: 'gte', numberValue: 1500 }],
      },
    },
  },
  {
    id: 'tpl-first-order',
    name: 'Первый заказ −20%',
    category: 'loyalty',
    badge: 'Новичок',
    summary: 'Срабатывает строго на первый заказ гостя (orders_count = 0).',
    draft: {
      title: 'Скидка −20% на первый заказ',
      mechanic: 'first_order',
      status: 'active',
      active: true,
      visibility: 'public',
      value: 20,
      fulfillment: 'all',
      minSubtotal: 800,
      stacking: 'best_for_guest',
      compatibilityGroup: 'loyalty',
      discountBase: 'original',
      usageLimitPerCustomer: 1,
      priority: 80,
      conditionAst: {
        kind: 'group',
        id: 'root',
        logic: 'AND',
        nodes: [
          { kind: 'leaf', id: 'c1', field: 'orders_count', operator: 'eq', numberValue: 0 },
          { kind: 'leaf', id: 'c2', field: 'subtotal', operator: 'gte', numberValue: 800 },
        ],
      },
    },
  },
  {
    id: 'tpl-birthday',
    name: 'Именинник −20%',
    category: 'loyalty',
    badge: 'День рождения',
    summary: 'Скидка в окне ±7 дней от дня рождения гостя.',
    draft: {
      title: 'Подарок имениннику −20%',
      mechanic: 'birthday',
      status: 'active',
      active: true,
      visibility: 'public',
      value: 20,
      fulfillment: 'all',
      minSubtotal: 1200,
      stacking: 'best_for_guest',
      compatibilityGroup: 'loyalty',
      discountBase: 'original',
      priority: 75,
      conditionAst: {
        kind: 'group',
        id: 'root',
        logic: 'AND',
        nodes: [
          { kind: 'leaf', id: 'c1', field: 'birthday_window', operator: 'is_true', booleanValue: true },
          { kind: 'leaf', id: 'c2', field: 'subtotal', operator: 'gte', numberValue: 1200 },
        ],
      },
    },
  },
  {
    id: 'tpl-free-delivery',
    name: 'Бесплатная доставка от 1 400 ₽',
    category: 'discount',
    badge: 'Доставка',
    summary: 'Обнуляет стоимость доставки при сумме корзины от порога, суммируется с акциями.',
    draft: {
      title: 'Бесплатная доставка от 1 400 ₽',
      mechanic: 'free_delivery',
      status: 'active',
      active: true,
      visibility: 'public',
      value: 0,
      fulfillment: 'delivery',
      minSubtotal: 1400,
      stacking: 'stackable',
      compatibilityGroup: 'delivery',
      discountBase: 'original',
      priority: 40,
      conditionAst: {
        kind: 'group',
        id: 'root',
        logic: 'AND',
        nodes: [
          { kind: 'leaf', id: 'c1', field: 'fulfillment', operator: 'in', values: ['delivery'] },
          { kind: 'leaf', id: 'c2', field: 'subtotal', operator: 'gte', numberValue: 1400 },
        ],
      },
    },
  },
  {
    id: 'tpl-gift-fixed',
    name: 'Подарок от суммы',
    category: 'gift',
    badge: 'Подарок',
    summary: 'Фиксированный подарок за 0 ₽ с автоудалением при снижении суммы корзины.',
    draft: {
      title: 'Подарок при заказе от 1 800 ₽',
      mechanic: 'gift_from_amount',
      status: 'active',
      active: true,
      visibility: 'public',
      value: 0,
      fulfillment: 'all',
      minSubtotal: 1800,
      stacking: 'stackable',
      compatibilityGroup: 'gifts',
      priority: 35,
      giftConfig: {
        mode: 'fixed',
        giftOptions: [],
        maxGifts: 1,
        modifiersPolicy: 'paid',
        autoRemoveOnConditionLoss: true,
        autoReplaceIfOutOfStock: true,
      },
    },
  },
  {
    id: 'tpl-gift-choice',
    name: 'Подарок на выбор из списка',
    category: 'gift',
    badge: 'Выбор подарка',
    summary: 'Гость выбирает 1 из 3 подарков; при стоп-листе срабатывает автозамена.',
    draft: {
      title: 'Подарок на выбор от 2 200 ₽',
      mechanic: 'gift_from_amount',
      status: 'active',
      active: true,
      visibility: 'public',
      value: 0,
      fulfillment: 'all',
      minSubtotal: 2200,
      stacking: 'stackable',
      compatibilityGroup: 'gifts',
      priority: 38,
      giftConfig: {
        mode: 'choice',
        giftOptions: [],
        maxGifts: 1,
        modifiersPolicy: 'paid',
        autoRemoveOnConditionLoss: true,
        autoReplaceIfOutOfStock: true,
      },
    },
  },
  {
    id: 'tpl-n-plus-m-2plus1',
    name: 'Акция 2+1 (3-е блюдо бесплатно)',
    category: 'buy_get',
    badge: 'N+M',
    summary: 'При заказе 3 позиций самая дешёвая идёт за 0 ₽, с лимитом повторов.',
    draft: {
      title: 'Акция 2+1: третье блюдо в подарок',
      mechanic: 'n_plus_one',
      status: 'active',
      active: true,
      visibility: 'public',
      value: 100,
      fulfillment: 'all',
      minSubtotal: 0,
      stacking: 'best_for_guest',
      compatibilityGroup: 'combo',
      discountBase: 'original',
      priority: 72,
      buyGetConfig: {
        buyQty: 2,
        getQty: 1,
        rewardDiscountType: 'free',
        rewardDiscountValue: 100,
        targetStrategy: 'cheapest',
        maxRepeats: 3,
      },
    },
  },
  {
    id: 'tpl-n-plus-m-cross',
    name: 'Купи 2 → напиток/десерт −50%',
    category: 'buy_get',
    badge: 'Кросс N+M',
    summary: 'Раздельные buy-группа и reward-группа со скидкой 50% на целевую позицию.',
    draft: {
      title: '2 основных блюда + десерт −50%',
      mechanic: 'n_plus_one',
      status: 'active',
      active: true,
      visibility: 'public',
      value: 50,
      fulfillment: 'all',
      minSubtotal: 0,
      stacking: 'best_for_guest',
      compatibilityGroup: 'combo',
      discountBase: 'original',
      priority: 68,
      buyGetConfig: {
        buyQty: 2,
        getQty: 1,
        rewardDiscountType: 'percent',
        rewardDiscountValue: 50,
        targetStrategy: 'cheapest',
        maxRepeats: 2,
      },
    },
  },
  {
    id: 'tpl-pickup',
    name: 'Самовывоз −15%',
    category: 'discount',
    badge: 'Самовывоз',
    summary: 'Постоянная скидка при выборе самовывоза в любом филиале.',
    draft: {
      title: 'Скидка −15% за самовывоз',
      mechanic: 'pickup_discount',
      status: 'active',
      active: true,
      visibility: 'public',
      value: 15,
      fulfillment: 'pickup',
      minSubtotal: 500,
      stacking: 'best_for_guest',
      compatibilityGroup: 'general',
      discountBase: 'original',
      priority: 52,
      conditionAst: {
        kind: 'group',
        id: 'root',
        logic: 'AND',
        nodes: [{ kind: 'leaf', id: 'c1', field: 'fulfillment', operator: 'in', values: ['pickup'] }],
      },
    },
  },
  {
    id: 'tpl-vip-private-code',
    name: 'Закрытый VIP-промокод',
    category: 'targeting',
    badge: 'Приватный',
    summary: 'Скрыт с витрины, доступен только по коду для VIP и постоянных гостей.',
    draft: {
      title: 'Закрытый VIP-код −25%',
      mechanic: 'partner_promo',
      status: 'active',
      active: true,
      visibility: 'private',
      code: 'VIP25',
      value: 25,
      fulfillment: 'all',
      minSubtotal: 2000,
      rfmSegments: ['vip', 'loyal'],
      stacking: 'exclusive',
      compatibilityGroup: 'promo_code',
      discountBase: 'original',
      usageLimitPerCustomer: 2,
      priority: 85,
      conditionAst: {
        kind: 'group',
        id: 'root',
        logic: 'AND',
        nodes: [
          { kind: 'leaf', id: 'c1', field: 'rfm_segment', operator: 'in', values: ['vip', 'loyal'] },
          { kind: 'leaf', id: 'c2', field: 'subtotal', operator: 'gte', numberValue: 2000 },
        ],
      },
    },
  },
  {
    id: 'tpl-weekend-double-cashback',
    name: 'Двойной кэшбэк ×2 в выходные',
    category: 'loyalty',
    badge: 'Кэшбэк ×2',
    summary: 'Удвоенные баллы при онлайн-оплате в субботу и воскресенье.',
    draft: {
      title: 'Двойной кэшбэк ×2 по выходным',
      mechanic: 'double_cashback',
      status: 'active',
      active: true,
      visibility: 'public',
      value: 2,
      fulfillment: 'all',
      minSubtotal: 1000,
      daysOfWeek: [6, 7],
      stacking: 'stackable',
      compatibilityGroup: 'loyalty',
      priority: 45,
    },
  },
];

// ============================================================================
// Pure Evaluation Input Types
// ============================================================================

export interface AstCartLineInput {
  lineId: string;
  productId: string;
  productName?: string;
  variantId?: string;
  categoryId: string;
  collectionIds?: string[];
  unitPrice: number;
  modifierSurcharge?: number;
  quantity: number;
}

export interface AstEvaluationContext {
  items: AstCartLineInput[];
  fulfillment: FulfillmentType;
  branchId: string;
  promoCode?: string;
  customerSegment?: RfmSegment;
  ordersCount?: number;
  isBirthdayWindow?: boolean;
  sourceChannel?: string;
  paymentMethod?: string;
  currentDayOfWeek?: number; // 1..7
  currentTimeHHMM?: string; // HH:MM
  baseDeliveryFee: number;
  maxDiscountCapPercent: number;
  matrix?: PromotionCompatibilityMatrixConfig;
  combos?: ComboSetRecord[];
  explicitComboIds?: string[];
  selectedGiftProductIds?: string[];
  previouslyGrantedGiftProductIds?: string[];
  inStockProductIds?: Set<string> | null;
  productNameById?: Map<string, string>;
  bonusExcludedCategoryIds?: string[];
  bonusExcludedProductIds?: string[];
  preRejectedRules?: PromotionSimulationRejectedRule[];
  prePromoCodeError?: string;
}

export function resolveEffectivePromotionStatus(rule: PromotionRule): PromotionStatus {
  if (rule.status) return rule.status;
  return rule.active ? 'active' : 'paused';
}

export function isPromotionRuleExecutable(rule: PromotionRule): boolean {
  const status = resolveEffectivePromotionStatus(rule);
  return status === 'active' && rule.active;
}

export function isPromotionPubliclyVisible(rule: PromotionRule): boolean {
  if (!isPromotionRuleExecutable(rule)) return false;
  return (rule.visibility ?? 'public') === 'public';
}

// ============================================================================
// Largest-Remainder Exact Proportional Allocation (ARC-094 & ARC-099)
// Guarantees sum(allocated) === targetTotal and 0 on zero-weight lines.
// ============================================================================

export function allocateProportionallyExact(
  weights: { id: string; weight: number; cap?: number }[],
  targetTotal: number,
): Map<string, number> {
  const result = new Map<string, number>();
  for (const w of weights) result.set(w.id, 0);

  const positiveTarget = Math.max(0, Math.round(targetTotal));
  if (positiveTarget === 0) return result;

  const eligible = weights
    .map((w) => ({
      id: w.id,
      weight: Math.max(0, Math.round(w.weight)),
      cap: typeof w.cap === 'number' ? Math.max(0, Math.round(w.cap)) : Number.POSITIVE_INFINITY,
    }))
    .filter((w) => w.weight > 0 && w.cap > 0);

  if (eligible.length === 0) return result;

  const totalCap = eligible.reduce((s, w) => s + (Number.isFinite(w.cap) ? w.cap : w.weight), 0);
  const effectiveTarget = Math.min(positiveTarget, totalCap);
  const totalWeight = eligible.reduce((s, w) => s + w.weight, 0);
  if (totalWeight <= 0 || effectiveTarget <= 0) return result;

  const shares = eligible.map((item, idx) => {
    const exact = (effectiveTarget * item.weight) / totalWeight;
    const floored = Math.min(item.cap, Math.floor(exact));
    return {
      id: item.id,
      idx,
      cap: item.cap,
      allocated: floored,
      remainder: exact - floored,
    };
  });

  let remainder = effectiveTarget - shares.reduce((s, sh) => s + sh.allocated, 0);
  // Distribute remaining units by largest fractional remainder, breaking ties deterministically by index
  shares.sort((a, b) => b.remainder - a.remainder || a.idx - b.idx);
  let guard = 0;
  while (remainder > 0 && guard < shares.length * 4) {
    let progressed = false;
    for (const sh of shares) {
      if (remainder <= 0) break;
      if (sh.allocated < sh.cap) {
        sh.allocated += 1;
        remainder -= 1;
        progressed = true;
      }
    }
    if (!progressed) break;
    guard += 1;
  }

  for (const sh of shares) {
    result.set(sh.id, sh.allocated);
  }
  return result;
}

// ============================================================================
// Scope Filtering (include / exclude products, categories, collections)
// Exclusions always override inclusions.
// ============================================================================

export function lineMatchesScope(
  line: AstCartLineInput,
  scope?: PromotionScopeFilter,
  legacyCategoryIds?: string[],
): boolean {
  const effectiveIncludeCategories =
    scope?.includeCategoryIds && scope.includeCategoryIds.length > 0
      ? scope.includeCategoryIds
      : legacyCategoryIds && legacyCategoryIds.length > 0
        ? legacyCategoryIds
        : undefined;

  // Exclusions first (always win)
  if (scope?.excludeProductIds?.length && scope.excludeProductIds.includes(line.productId)) {
    return false;
  }
  if (scope?.excludeCategoryIds?.length && scope.excludeCategoryIds.includes(line.categoryId)) {
    return false;
  }
  if (
    scope?.excludeCollectionIds?.length &&
    line.collectionIds?.some((cid) => scope.excludeCollectionIds!.includes(cid))
  ) {
    return false;
  }

  // Inclusions: if any include list is specified, line must match at least one active include filter
  const hasIncludeProducts = Boolean(scope?.includeProductIds?.length);
  const hasIncludeCategories = Boolean(effectiveIncludeCategories?.length);
  const hasIncludeCollections = Boolean(scope?.includeCollectionIds?.length);

  if (!hasIncludeProducts && !hasIncludeCategories && !hasIncludeCollections) {
    return true;
  }

  if (hasIncludeProducts && scope!.includeProductIds!.includes(line.productId)) return true;
  if (hasIncludeCategories && effectiveIncludeCategories!.includes(line.categoryId)) return true;
  if (
    hasIncludeCollections &&
    line.collectionIds?.some((cid) => scope!.includeCollectionIds!.includes(cid))
  ) {
    return true;
  }
  return false;
}

// ============================================================================
// Recursive AST Condition Evaluator (ARC-092)
// ============================================================================

function evaluateLeaf(
  leaf: PromotionConditionLeaf,
  ctx: AstEvaluationContext,
  subtotal: number,
  totalUnits: number,
): { matched: boolean; reason?: string } {
  const vals = leaf.values ?? [];
  const num = leaf.numberValue ?? 0;

  const compareNumeric = (actual: number, label: string): { matched: boolean; reason?: string } => {
    switch (leaf.operator) {
      case 'gte':
        return actual >= num
          ? { matched: true }
          : { matched: false, reason: `${label}: требуется от ${num} (сейчас ${actual}).` };
      case 'lte':
        return actual <= num
          ? { matched: true }
          : { matched: false, reason: `${label}: требуется не более ${num} (сейчас ${actual}).` };
      case 'eq':
        return actual === num
          ? { matched: true }
          : { matched: false, reason: `${label}: требуется ровно ${num} (сейчас ${actual}).` };
      case 'neq':
        return actual !== num
          ? { matched: true }
          : { matched: false, reason: `${label}: не должно быть равно ${num}.` };
      default:
        return { matched: actual >= num };
    }
  };

  const compareSet = (
    actualValues: string[],
    label: string,
  ): { matched: boolean; reason?: string } => {
    if (vals.length === 0) return { matched: true };
    const hasMatch = actualValues.some((v) => vals.includes(v));
    if (leaf.operator === 'not_in' || leaf.operator === 'neq') {
      return !hasMatch
        ? { matched: true }
        : { matched: false, reason: `Условие «${label}» исключает выбранное значение.` };
    }
    return hasMatch
      ? { matched: true }
      : { matched: false, reason: `Условие «${label}» не выполнено для текущей корзины.` };
  };

  switch (leaf.field) {
    case 'branch':
      return compareSet([ctx.branchId], 'Филиал');
    case 'fulfillment':
      return compareSet([ctx.fulfillment], 'Способ получения');
    case 'subtotal':
      return compareNumeric(subtotal, 'Сумма корзины');
    case 'item_count':
      return compareNumeric(totalUnits, 'Количество позиций');
    case 'product':
      return compareSet(
        ctx.items.map((i) => i.productId),
        'Товары в корзине',
      );
    case 'category':
      return compareSet(
        ctx.items.map((i) => i.categoryId),
        'Категории в корзине',
      );
    case 'variant':
      return compareSet(
        ctx.items.map((i) => i.variantId ?? '').filter(Boolean),
        'Варианты блюд',
      );
    case 'collection':
      return compareSet(
        ctx.items.flatMap((i) => i.collectionIds ?? []),
        'Коллекции меню',
      );
    case 'rfm_segment':
      return compareSet(ctx.customerSegment ? [ctx.customerSegment] : [], 'RFM-сегмент гостя');
    case 'orders_count':
      return compareNumeric(ctx.ordersCount ?? 0, 'Количество прошлых заказов');
    case 'birthday_window': {
      const expected = leaf.booleanValue ?? true;
      const actual = Boolean(ctx.isBirthdayWindow);
      return actual === expected
        ? { matched: true }
        : { matched: false, reason: 'Акция действует только в период дня рождения гостя.' };
    }
    case 'source_channel':
      return compareSet(ctx.sourceChannel ? [ctx.sourceChannel] : [], 'Канал заказа');
    case 'payment_method':
      return compareSet(ctx.paymentMethod ? [ctx.paymentMethod] : [], 'Способ оплаты');
    default:
      return { matched: true };
  }
}

export function evaluateConditionNode(
  node: PromotionConditionNode,
  ctx: AstEvaluationContext,
  subtotal: number,
  totalUnits: number,
): { matched: boolean; failedReasons: string[] } {
  if (node.kind === 'leaf') {
    const res = evaluateLeaf(node, ctx, subtotal, totalUnits);
    return {
      matched: res.matched,
      failedReasons: res.matched ? [] : [res.reason || 'Условие акции не выполнено.'],
    };
  }

  if (!node.nodes || node.nodes.length === 0) {
    return { matched: true, failedReasons: [] };
  }

  const childResults = node.nodes.map((child) =>
    evaluateConditionNode(child, ctx, subtotal, totalUnits),
  );

  if (node.logic === 'OR') {
    const anyMatched = childResults.some((c) => c.matched);
    return {
      matched: anyMatched,
      failedReasons: anyMatched ? [] : childResults.flatMap((c) => c.failedReasons),
    };
  }

  const allMatched = childResults.every((c) => c.matched);
  return {
    matched: allMatched,
    failedReasons: allMatched ? [] : childResults.flatMap((c) => c.failedReasons),
  };
}

// ============================================================================
// Combo Evaluation & Exact Proportional Price Allocation (ARC-099)
// ============================================================================

function lineFitsComboSlot(line: AstCartLineInput, slot: ComboSetRecord['slots'][number]): boolean {
  const hasProducts = slot.allowedProductIds.length > 0;
  const hasCategories = slot.allowedCategoryIds.length > 0;
  if (!hasProducts && !hasCategories) return true;
  if (hasProducts && slot.allowedProductIds.includes(line.productId)) return true;
  if (hasCategories && slot.allowedCategoryIds.includes(line.categoryId)) return true;
  return false;
}

export function allocateComboLines(
  combo: ComboSetRecord,
  matchedEntries: {
    lineId: string;
    slotId: string;
    productId: string;
    productName?: string;
    quantity: number;
    baseLineTotal: number;
    modifierSurcharge: number;
    passThroughModifiers: boolean;
  }[],
  mode: 'explicit' | 'auto_bundled',
): ComboAppliedSummary {
  const originalBaseTotal = matchedEntries.reduce((s, e) => s + e.baseLineTotal, 0);
  const passThroughModifierTotal = matchedEntries.reduce(
    (s, e) => s + (e.passThroughModifiers ? e.modifierSurcharge : 0),
    0,
  );
  const originalTotalWithModifiers = matchedEntries.reduce(
    (s, e) => s + e.baseLineTotal + e.modifierSurcharge,
    0,
  );

  let comboBasePrice = originalBaseTotal;
  if (combo.pricingMode === 'fixed_price') {
    comboBasePrice = Math.min(originalBaseTotal, Math.max(0, Math.round(combo.priceValue)));
  } else if (combo.pricingMode === 'percent_off') {
    const discount = Math.round((originalBaseTotal * Math.min(100, Math.max(0, combo.priceValue))) / 100);
    comboBasePrice = Math.max(0, originalBaseTotal - discount);
  } else if (combo.pricingMode === 'fixed_discount') {
    comboBasePrice = Math.max(0, originalBaseTotal - Math.round(combo.priceValue));
  }

  const comboFinalPrice = Math.max(0, Math.round(comboBasePrice + passThroughModifierTotal));

  // Allocate comboBasePrice proportionally to baseLineTotal across constituent lines
  const baseAllocations = allocateProportionallyExact(
    matchedEntries.map((e) => ({
      id: e.lineId,
      weight: Math.max(1, e.baseLineTotal),
      cap: e.baseLineTotal + e.modifierSurcharge,
    })),
    comboBasePrice,
  );

  const lineAllocations: ComboLineAllocationDetail[] = matchedEntries.map((e) => {
    const basePart = baseAllocations.get(e.lineId) ?? 0;
    const modPart = e.passThroughModifiers ? e.modifierSurcharge : 0;
    const allocatedComboPrice = basePart + modPart;
    const originalLineTotal = e.baseLineTotal + e.modifierSurcharge;
    return {
      lineId: e.lineId,
      slotId: e.slotId,
      productId: e.productId,
      productName: e.productName,
      quantity: e.quantity,
      originalLineTotal,
      modifierSurcharge: e.modifierSurcharge,
      allocatedComboPrice,
      discountShare: Math.max(0, originalLineTotal - allocatedComboPrice),
    };
  });

  const actualAllocatedSum = lineAllocations.reduce((s, l) => s + l.allocatedComboPrice, 0);
  const savings = Math.max(0, originalTotalWithModifiers - actualAllocatedSum);

  return {
    comboId: combo.id,
    comboName: combo.name,
    mode,
    originalTotal: originalTotalWithModifiers,
    comboFinalPrice: actualAllocatedSum,
    savings,
    lineAllocations,
  };
}

export function calculateComboPartialRefund(
  comboSummary: ComboAppliedSummary,
  refundedLineIds: string[],
): ComboPartialRefundPreview {
  const refundSet = new Set(refundedLineIds);
  const lineBreakdown = comboSummary.lineAllocations.map((line) => ({
    lineId: line.lineId,
    productId: line.productId,
    productName: line.productName,
    allocatedComboPrice: line.allocatedComboPrice,
    refunded: refundSet.has(line.lineId),
  }));

  const refundedAmount = lineBreakdown
    .filter((l) => l.refunded)
    .reduce((s, l) => s + l.allocatedComboPrice, 0);
  const remainingAmount = Math.max(0, comboSummary.comboFinalPrice - refundedAmount);

  return {
    comboId: comboSummary.comboId,
    comboName: comboSummary.comboName,
    comboFinalPrice: comboSummary.comboFinalPrice,
    refundedLineIds: lineBreakdown.filter((l) => l.refunded).map((l) => l.lineId),
    refundedAmount,
    remainingAmount,
    lineBreakdown,
  };
}

function evaluateCombos(ctx: AstEvaluationContext): ComboAppliedSummary[] {
  const combos = (ctx.combos ?? []).filter((c) => {
    if (c.status !== 'active') return false;
    if (c.branchIds.length > 0 && !c.branchIds.includes(ctx.branchId)) return false;
    return true;
  });
  if (combos.length === 0) return [];

  const explicitSet = new Set(ctx.explicitComboIds ?? []);
  const sortedCombos = [...combos].sort((a, b) => {
    const aExp = explicitSet.has(a.id) ? 0 : 1;
    const bExp = explicitSet.has(b.id) ? 0 : 1;
    if (aExp !== bExp) return aExp - bExp;
    return a.sortOrder - b.sortOrder;
  });

  const consumedLineIds = new Set<string>();
  const results: ComboAppliedSummary[] = [];

  for (const combo of sortedCombos) {
    const isExplicit = explicitSet.has(combo.id);
    if (!isExplicit && !combo.autoBundleEnabled) continue;

    const matchedEntries: Parameters<typeof allocateComboLines>[1] = [];
    const tentativelyConsumed = new Set<string>();
    let allRequiredMatched = true;

    for (const slot of combo.slots) {
      const needed = Math.max(slot.required ? 1 : 0, slot.minQty);
      if (needed === 0) continue;

      const candidateLine = ctx.items.find(
        (line) =>
          !consumedLineIds.has(line.lineId) &&
          !tentativelyConsumed.has(line.lineId) &&
          line.quantity >= needed &&
          lineFitsComboSlot(line, slot),
      );

      if (!candidateLine) {
        if (slot.required) {
          allRequiredMatched = false;
          break;
        }
        continue;
      }

      tentativelyConsumed.add(candidateLine.lineId);
      const qtyForCombo = Math.min(candidateLine.quantity, Math.max(needed, slot.maxQty));
      const baseLineTotal = Math.round(candidateLine.unitPrice * qtyForCombo);
      const modifierSurcharge = Math.round((candidateLine.modifierSurcharge ?? 0) * qtyForCombo);

      matchedEntries.push({
        lineId: candidateLine.lineId,
        slotId: slot.id,
        productId: candidateLine.productId,
        productName: candidateLine.productName ?? ctx.productNameById?.get(candidateLine.productId),
        quantity: qtyForCombo,
        baseLineTotal,
        modifierSurcharge,
        passThroughModifiers: slot.modifierSurchargePolicy === 'pass_through',
      });
    }

    if (allRequiredMatched && matchedEntries.length > 0) {
      const summary = allocateComboLines(
        combo,
        matchedEntries,
        isExplicit ? 'explicit' : 'auto_bundled',
      );
      if (summary.savings > 0 || isExplicit) {
        for (const id of tentativelyConsumed) consumedLineIds.add(id);
        results.push(summary);
      }
    }
  }

  return results;
}

// ============================================================================
// N+M (Buy N Get M) Evaluator (ARC-098)
// ============================================================================

function evaluateBuyGetDiscounts(
  rule: PromotionRule,
  lines: AstCartLineInput[],
  lineCurrentNet: Map<string, number>,
  discountBase: PromotionDiscountBase,
): { totalSavings: number; perLineDiscount: Map<string, number> } {
  const perLineDiscount = new Map<string, number>();
  const cfg: PromotionBuyGetConfig = rule.buyGetConfig ?? {
    buyQty: 2,
    getQty: 1,
    buyScope: rule.scope,
    rewardScope: rule.scope,
    rewardDiscountType: 'free',
    rewardDiscountValue: 100,
    targetStrategy: 'cheapest',
    maxRepeats: undefined,
  };

  const buyLines = lines.filter((l) => lineMatchesScope(l, cfg.buyScope ?? rule.scope, rule.categoryIds));
  const rewardLines = lines.filter((l) =>
    lineMatchesScope(l, cfg.rewardScope ?? rule.scope, rule.categoryIds),
  );

  if (buyLines.length === 0 || rewardLines.length === 0) {
    return { totalSavings: 0, perLineDiscount };
  }

  const buyIds = new Set(buyLines.map((l) => l.lineId));
  const rewardIds = new Set(rewardLines.map((l) => l.lineId));
  const scopesOverlap = Array.from(rewardIds).some((id) => buyIds.has(id));

  const buyUnitsTotal = buyLines.reduce((s, l) => s + l.quantity, 0);
  let rewardUnitsCount = 0;

  if (scopesOverlap) {
    const bundleSize = cfg.buyQty + cfg.getQty;
    const rawRepeats = Math.floor(buyUnitsTotal / bundleSize);
    const repeats = cfg.maxRepeats ? Math.min(rawRepeats, cfg.maxRepeats) : rawRepeats;
    rewardUnitsCount = repeats * cfg.getQty;
  } else {
    const rawRepeats = Math.floor(buyUnitsTotal / cfg.buyQty);
    const repeats = cfg.maxRepeats ? Math.min(rawRepeats, cfg.maxRepeats) : rawRepeats;
    rewardUnitsCount = repeats * cfg.getQty;
  }

  if (rewardUnitsCount <= 0) {
    return { totalSavings: 0, perLineDiscount };
  }

  // Expand reward units with effective unit price
  const rewardUnits: { lineId: string; unitBase: number }[] = [];
  for (const l of rewardLines) {
    const lineOriginal = Math.round(l.unitPrice * l.quantity + (l.modifierSurcharge ?? 0) * l.quantity);
    const lineNet = lineCurrentNet.get(l.lineId) ?? lineOriginal;
    const effectiveLineTotal = discountBase === 'after_previous' ? lineNet : lineOriginal;
    const unitBase = Math.max(0, Math.round(effectiveLineTotal / Math.max(1, l.quantity)));
    for (let i = 0; i < l.quantity; i += 1) {
      rewardUnits.push({ lineId: l.lineId, unitBase });
    }
  }

  if (cfg.targetStrategy === 'most_expensive') {
    rewardUnits.sort((a, b) => b.unitBase - a.unitBase);
  } else {
    rewardUnits.sort((a, b) => a.unitBase - b.unitBase);
  }

  const chosenUnits = rewardUnits.slice(0, rewardUnitsCount);
  let totalSavings = 0;

  for (const unit of chosenUnits) {
    let unitDisc = 0;
    if (cfg.rewardDiscountType === 'free') {
      unitDisc = unit.unitBase;
    } else if (cfg.rewardDiscountType === 'percent') {
      unitDisc = Math.round((unit.unitBase * Math.min(100, Math.max(0, cfg.rewardDiscountValue))) / 100);
    } else {
      unitDisc = Math.min(unit.unitBase, Math.round(cfg.rewardDiscountValue));
    }
    const prev = perLineDiscount.get(unit.lineId) ?? 0;
    const lineCap = lineCurrentNet.get(unit.lineId) ?? unit.unitBase;
    const safeAdd = Math.max(0, Math.min(unitDisc, lineCap - prev));
    perLineDiscount.set(unit.lineId, prev + safeAdd);
    totalSavings += safeAdd;
  }

  return { totalSavings, perLineDiscount };
}

// ============================================================================
// Gift Evaluator (ARC-097)
// ============================================================================

function evaluateGiftForRule(
  rule: PromotionRule,
  ctx: AstEvaluationContext,
): PromotionEvaluatedGift[] {
  const cfg = rule.giftConfig;
  const stockSet = ctx.inStockProductIds;
  const isInStock = (pid: string) => (!stockSet ? true : stockSet.has(pid));

  if (!cfg || cfg.giftOptions.length === 0) {
    if (!rule.giftProductId) return [];
    if (!isInStock(rule.giftProductId)) return [];
    return [
      {
        promotionId: rule.id,
        promotionTitle: rule.title,
        mode: 'fixed',
        productId: rule.giftProductId,
        productName: ctx.productNameById?.get(rule.giftProductId),
        quantity: 1,
        modifiersPolicy: 'paid',
        status: 'granted',
      },
    ];
  }

  const sortedOpts = [...cfg.giftOptions].sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
  const inStockOpts = sortedOpts.filter((o) => isInStock(o.productId));
  if (inStockOpts.length === 0) return [];

  const maxGifts = Math.max(1, cfg.maxGifts);
  const selectedSet = new Set(ctx.selectedGiftProductIds ?? []);

  if (cfg.mode === 'fixed') {
    const primary = sortedOpts[0];
    if (isInStock(primary.productId)) {
      return [
        {
          promotionId: rule.id,
          promotionTitle: rule.title,
          mode: 'fixed',
          productId: primary.productId,
          productName: primary.label || ctx.productNameById?.get(primary.productId),
          variantId: primary.variantId,
          quantity: 1,
          modifiersPolicy: cfg.modifiersPolicy,
          status: 'granted',
        },
      ];
    }
    if (cfg.autoReplaceIfOutOfStock && inStockOpts.length > 0) {
      const replacement = inStockOpts[0];
      return [
        {
          promotionId: rule.id,
          promotionTitle: rule.title,
          mode: 'fixed',
          productId: replacement.productId,
          productName: replacement.label || ctx.productNameById?.get(replacement.productId),
          variantId: replacement.variantId,
          quantity: 1,
          modifiersPolicy: cfg.modifiersPolicy,
          status: 'auto_replaced',
          replacedFromProductId: primary.productId,
        },
      ];
    }
    return [];
  }

  if (cfg.mode === 'choice') {
    const chosen = inStockOpts.find((o) => selectedSet.has(o.productId));
    if (chosen) {
      return [
        {
          promotionId: rule.id,
          promotionTitle: rule.title,
          mode: 'choice',
          productId: chosen.productId,
          productName: chosen.label || ctx.productNameById?.get(chosen.productId),
          variantId: chosen.variantId,
          quantity: 1,
          modifiersPolicy: cfg.modifiersPolicy,
          status: 'granted',
          availableChoiceProductIds: inStockOpts.map((o) => o.productId),
        },
      ];
    }
    const fallback = inStockOpts[0];
    return [
      {
        promotionId: rule.id,
        promotionTitle: rule.title,
        mode: 'choice',
        productId: fallback.productId,
        productName: fallback.label || ctx.productNameById?.get(fallback.productId),
        variantId: fallback.variantId,
        quantity: 1,
        modifiersPolicy: cfg.modifiersPolicy,
        status: 'choice_required',
        availableChoiceProductIds: inStockOpts.map((o) => o.productId),
      },
    ];
  }

  // multi mode
  const selectedInStock = inStockOpts.filter((o) => selectedSet.has(o.productId));
  const picked = (selectedInStock.length > 0 ? selectedInStock : inStockOpts).slice(0, maxGifts);
  return picked.map((opt) => ({
    promotionId: rule.id,
    promotionTitle: rule.title,
    mode: 'multi',
    productId: opt.productId,
    productName: opt.label || ctx.productNameById?.get(opt.productId),
    variantId: opt.variantId,
    quantity: 1,
    modifiersPolicy: cfg.modifiersPolicy,
    status: 'granted',
    availableChoiceProductIds: inStockOpts.map((o) => o.productId),
  }));
}

// ============================================================================
// Compatibility Matrix Helpers (ARC-095)
// ============================================================================

function getRuleCompatibilityGroup(rule: PromotionRule): string {
  if (rule.compatibilityGroup) return rule.compatibilityGroup;
  if (rule.code) return 'promo_code';
  if (rule.mechanic === 'free_delivery') return 'delivery';
  if (rule.mechanic === 'gift_from_amount') return 'gifts';
  if (rule.mechanic === 'n_plus_one' || rule.mechanic === 'combo_fixed') return 'combo';
  if (rule.mechanic === 'first_order' || rule.mechanic === 'birthday' || rule.mechanic === 'double_cashback') {
    return 'loyalty';
  }
  return 'general';
}

export function areRulesCompatible(
  ruleA: PromotionRule,
  ruleB: PromotionRule,
  matrix: PromotionCompatibilityMatrixConfig,
): boolean {
  if (ruleA.id === ruleB.id) return true;

  // Delivery / gift stacking global flags
  const isDeliveryA = ruleA.mechanic === 'free_delivery';
  const isDeliveryB = ruleB.mechanic === 'free_delivery';
  if ((isDeliveryA || isDeliveryB) && !matrix.allowStackWithDeliveryDiscount) {
    return false;
  }

  const isGiftA = ruleA.mechanic === 'gift_from_amount';
  const isGiftB = ruleB.mechanic === 'gift_from_amount';
  if ((isGiftA || isGiftB) && !matrix.allowStackWithGifts) {
    return false;
  }

  // Exclusive rule cannot stack with other monetary discount rules
  if (ruleA.stacking === 'exclusive' || ruleB.stacking === 'exclusive') {
    // Allow exclusive discount + free_delivery / gift only if global flag permits and the other is delivery/gift
    const oneIsNonDiscount =
      (isDeliveryA && matrix.allowStackWithDeliveryDiscount) ||
      (isDeliveryB && matrix.allowStackWithDeliveryDiscount) ||
      (isGiftA && matrix.allowStackWithGifts) ||
      (isGiftB && matrix.allowStackWithGifts);
    if (!oneIsNonDiscount) return false;
  }

  // Check explicit pair rule in compatibility matrix
  const groupA = getRuleCompatibilityGroup(ruleA);
  const groupB = getRuleCompatibilityGroup(ruleB);

  const pair = matrix.pairs.find(
    (p) =>
      (p.groupA === groupA && p.groupB === groupB) ||
      (p.groupA === groupB && p.groupB === groupA),
  );
  if (pair) return pair.compatible;

  // Same group: stackable only if BOTH rules are explicitly stackable
  if (groupA === groupB) {
    return ruleA.stacking === 'stackable' && ruleB.stacking === 'stackable';
  }

  // Different groups without explicit pair rule: compatible if both are stackable
  return ruleA.stacking === 'stackable' && ruleB.stacking === 'stackable';
}

function isTimeInRange(current: string, from?: string, to?: string): boolean {
  if (!from || !to) return true;
  if (from <= to) return current >= from && current <= to;
  // Overnight range e.g. 22:00 -> 04:00
  return current >= from || current <= to;
}

// ============================================================================
// Main Unified AST Evaluation Engine (ARC-091..099)
// ============================================================================

interface RuleCandidate {
  rule: PromotionRule;
  group: string;
  groupPriority: number;
  estimatedSavings: number;
  freeDelivery: boolean;
  gifts: PromotionEvaluatedGift[];
  eligibleLineIds: Set<string>;
}

export function evaluatePromotionsAst(
  rules: PromotionRule[],
  ctx: AstEvaluationContext,
): PromotionSimulationResult {
  const matrix = ctx.matrix ?? DEFAULT_PROMOTION_COMPATIBILITY_MATRIX;
  const groupPriorityMap = new Map(matrix.groups.map((g) => [g.id, g.priority]));

  const subtotal = ctx.items.reduce(
    (sum, item) => sum + Math.round(item.unitPrice * item.quantity + (item.modifierSurcharge ?? 0) * item.quantity),
    0,
  );
  const totalUnits = ctx.items.reduce((sum, item) => sum + item.quantity, 0);
  const normalizedCode = (ctx.promoCode ?? '').trim().toUpperCase();
  const day = ctx.currentDayOfWeek ?? 3;
  const time = ctx.currentTimeHHMM ?? '13:00';

  const rejectedRules: PromotionSimulationRejectedRule[] = [...(ctx.preRejectedRules ?? [])];
  const removedGifts: PromotionRemovedGift[] = [];
  const prevGiftSet = new Set(ctx.previouslyGrantedGiftProductIds ?? []);

  // 1. Evaluate Combos first (explicit or auto-bundled)
  const combosApplied = evaluateCombos(ctx);
  const comboByLineId = new Map<string, { comboId: string; detail: ComboLineAllocationDetail }>();
  for (const combo of combosApplied) {
    for (const alloc of combo.lineAllocations) {
      comboByLineId.set(alloc.lineId, { comboId: combo.comboId, detail: alloc });
    }
  }
  const comboSavingsTotal = combosApplied.reduce((s, c) => s + c.savings, 0);

  // Track baseline per-line totals (after combo allocation if part of a combo)
  const baseLineNet = new Map<string, number>();
  for (const line of ctx.items) {
    const orig = Math.round(line.unitPrice * line.quantity + (line.modifierSurcharge ?? 0) * line.quantity);
    const comboAlloc = comboByLineId.get(line.lineId);
    baseLineNet.set(line.lineId, comboAlloc ? comboAlloc.detail.allocatedComboPrice : orig);
  }

  // Helper to check if a failed gift rule had a previously granted gift that must be auto-removed
  const recordRemovedGiftIfNeeded = (rule: PromotionRule, reason: string) => {
    if (rule.mechanic !== 'gift_from_amount') return;
    if (rule.giftConfig && !rule.giftConfig.autoRemoveOnConditionLoss) return;
    const candidateGiftIds = new Set<string>();
    if (rule.giftProductId) candidateGiftIds.add(rule.giftProductId);
    for (const opt of rule.giftConfig?.giftOptions ?? []) {
      candidateGiftIds.add(opt.productId);
    }
    for (const prevPid of prevGiftSet) {
      if (candidateGiftIds.has(prevPid)) {
        removedGifts.push({
          promotionId: rule.id,
          promotionTitle: rule.title,
          productId: prevPid,
          reason,
        });
      }
    }
  };

  // 2. Filter rules & compute standalone candidate savings
  const candidates: RuleCandidate[] = [];
  let promoCodeError = ctx.prePromoCodeError;

  for (const rule of rules) {
    if (!isPromotionRuleExecutable(rule)) {
      rejectedRules.push({
        promotionId: rule.id,
        title: rule.title,
        reason: `Статус акции: ${resolveEffectivePromotionStatus(rule)}.`,
      });
      recordRemovedGiftIfNeeded(rule, 'Акция отключена или приостановлена.');
      continue;
    }

    const ruleCode = rule.code?.trim().toUpperCase() || '';
    if (ruleCode && ruleCode !== normalizedCode) {
      continue;
    }

    // Legacy quick filters (always honored for backward compatibility)
    if (rule.fulfillment !== 'all' && rule.fulfillment !== ctx.fulfillment) {
      const reason = `Действует только на ${rule.fulfillment === 'pickup' ? 'самовывоз' : 'доставку'}.`;
      rejectedRules.push({ promotionId: rule.id, title: rule.title, reason });
      recordRemovedGiftIfNeeded(rule, reason);
      if (ruleCode && ruleCode === normalizedCode && !promoCodeError) promoCodeError = reason;
      continue;
    }
    if (rule.branchIds.length > 0 && !rule.branchIds.includes(ctx.branchId)) {
      const reason = 'Акция не действует в выбранном филиале.';
      rejectedRules.push({ promotionId: rule.id, title: rule.title, reason });
      recordRemovedGiftIfNeeded(rule, reason);
      if (ruleCode && ruleCode === normalizedCode && !promoCodeError) promoCodeError = reason;
      continue;
    }
    if (subtotal < rule.minSubtotal) {
      const reason = `Минимальная сумма заказа — ${rule.minSubtotal.toLocaleString('ru-RU')} ₽ (сейчас ${subtotal.toLocaleString('ru-RU')} ₽).`;
      rejectedRules.push({ promotionId: rule.id, title: rule.title, reason });
      recordRemovedGiftIfNeeded(rule, reason);
      if (ruleCode && ruleCode === normalizedCode && !promoCodeError) promoCodeError = reason;
      continue;
    }
    if (
      rule.rfmSegments.length > 0 &&
      (!ctx.customerSegment || !rule.rfmSegments.includes(ctx.customerSegment))
    ) {
      const reason = 'Акция доступна только для целевого RFM-сегмента.';
      rejectedRules.push({ promotionId: rule.id, title: rule.title, reason });
      recordRemovedGiftIfNeeded(rule, reason);
      if (ruleCode && ruleCode === normalizedCode && !promoCodeError) promoCodeError = reason;
      continue;
    }
    if (rule.daysOfWeek.length > 0 && !rule.daysOfWeek.includes(day)) {
      const reason = 'Акция не действует в выбранный день недели.';
      rejectedRules.push({ promotionId: rule.id, title: rule.title, reason });
      recordRemovedGiftIfNeeded(rule, reason);
      if (ruleCode && ruleCode === normalizedCode && !promoCodeError) promoCodeError = reason;
      continue;
    }
    if (!isTimeInRange(time, rule.timeFrom, rule.timeTo)) {
      const reason = `Акция действует с ${rule.timeFrom} до ${rule.timeTo}.`;
      rejectedRules.push({ promotionId: rule.id, title: rule.title, reason });
      recordRemovedGiftIfNeeded(rule, reason);
      if (ruleCode && ruleCode === normalizedCode && !promoCodeError) promoCodeError = reason;
      continue;
    }

    // First order / birthday implicit checks when AST isn't explicit
    if (rule.mechanic === 'first_order' && typeof ctx.ordersCount === 'number' && ctx.ordersCount > 0) {
      const reason = 'Акция действует только на первый заказ.';
      rejectedRules.push({ promotionId: rule.id, title: rule.title, reason });
      recordRemovedGiftIfNeeded(rule, reason);
      if (ruleCode && ruleCode === normalizedCode && !promoCodeError) promoCodeError = reason;
      continue;
    }
    if (rule.mechanic === 'birthday' && ctx.isBirthdayWindow === false) {
      const reason = 'Акция действует только в окно дня рождения гостя.';
      rejectedRules.push({ promotionId: rule.id, title: rule.title, reason });
      recordRemovedGiftIfNeeded(rule, reason);
      if (ruleCode && ruleCode === normalizedCode && !promoCodeError) promoCodeError = reason;
      continue;
    }

    // Recursive AST condition tree evaluation
    if (rule.conditionAst) {
      const astRes = evaluateConditionNode(rule.conditionAst, ctx, subtotal, totalUnits);
      if (!astRes.matched) {
        const reason = astRes.failedReasons[0] || 'Условие правила AST не выполнено.';
        rejectedRules.push({ promotionId: rule.id, title: rule.title, reason });
        recordRemovedGiftIfNeeded(rule, reason);
        if (ruleCode && ruleCode === normalizedCode && !promoCodeError) promoCodeError = reason;
        continue;
      }
    }

    // Determine eligible lines via scope (include/exclude)
    const eligibleLines = ctx.items.filter((line) =>
      lineMatchesScope(line, rule.scope, rule.categoryIds),
    );
    const eligibleLineIds = new Set(eligibleLines.map((l) => l.lineId));
    const eligibleBase = eligibleLines.reduce(
      (s, l) => s + (baseLineNet.get(l.lineId) ?? Math.round(l.unitPrice * l.quantity)),
      0,
    );

    if (eligibleBase <= 0 && rule.mechanic !== 'free_delivery' && rule.mechanic !== 'gift_from_amount') {
      const reason = 'В корзине нет подходящих позиций (исключены правилом).';
      rejectedRules.push({ promotionId: rule.id, title: rule.title, reason });
      if (ruleCode && ruleCode === normalizedCode && !promoCodeError) promoCodeError = reason;
      continue;
    }

    let estimatedSavings = 0;
    let freeDelivery = false;
    let gifts: PromotionEvaluatedGift[] = [];

    switch (rule.mechanic) {
      case 'percent_discount':
      case 'pickup_discount':
      case 'first_order':
      case 'birthday':
      case 'happy_hours':
      case 'partner_promo':
        estimatedSavings = Math.round((eligibleBase * Math.min(100, Math.max(0, rule.value))) / 100);
        break;
      case 'fixed_discount':
        estimatedSavings = Math.min(eligibleBase, Math.round(rule.value));
        break;
      case 'n_plus_one': {
        const res = evaluateBuyGetDiscounts(rule, ctx.items, baseLineNet, 'original');
        estimatedSavings = res.totalSavings;
        break;
      }
      case 'combo_fixed': {
        const totalEligibleUnits = eligibleLines.reduce((s, i) => s + i.quantity, 0);
        if (totalEligibleUnits >= 2 && eligibleBase > rule.value) {
          estimatedSavings = Math.round(eligibleBase - rule.value);
        }
        break;
      }
      case 'free_delivery':
        if (ctx.fulfillment === 'delivery' && ctx.baseDeliveryFee > 0) {
          freeDelivery = true;
          estimatedSavings = Math.round(ctx.baseDeliveryFee);
        }
        break;
      case 'gift_from_amount':
        gifts = evaluateGiftForRule(rule, ctx);
        estimatedSavings = 0;
        break;
      case 'double_cashback':
        estimatedSavings = 0;
        break;
    }

    if (estimatedSavings > 0 || freeDelivery || gifts.length > 0 || rule.mechanic === 'double_cashback') {
      const group = getRuleCompatibilityGroup(rule);
      candidates.push({
        rule,
        group,
        groupPriority: groupPriorityMap.get(group) ?? 50,
        estimatedSavings,
        freeDelivery,
        gifts,
        eligibleLineIds,
      });
    }
  }

  // Sort candidates deterministically: groupPriority desc -> rule.priority desc -> estimatedSavings desc
  candidates.sort(
    (a, b) =>
      b.groupPriority - a.groupPriority ||
      b.rule.priority - a.rule.priority ||
      b.estimatedSavings - a.estimatedSavings,
  );

  // 3. Select optimal compatible subset (ARC-095)
  let chosen: RuleCandidate[] = [];
  if (candidates.length > 0) {
    if (matrix.autoSelectBestForGuest && candidates.length <= 14) {
      let bestScore = -1;
      let bestSubset: RuleCandidate[] = [];

      const n = candidates.length;
      const maxMask = 1 << n;
      for (let mask = 1; mask < maxMask; mask += 1) {
        const subset: RuleCandidate[] = [];
        for (let i = 0; i < n; i += 1) {
          if (mask & (1 << i)) subset.push(candidates[i]);
        }

        // Verify pairwise compatibility
        let compatible = true;
        for (let i = 0; i < subset.length && compatible; i += 1) {
          for (let j = i + 1; j < subset.length; j += 1) {
            if (!areRulesCompatible(subset[i].rule, subset[j].rule, matrix)) {
              compatible = false;
              break;
            }
          }
        }
        if (!compatible) continue;

        // Compute subset value (monetary savings + small tie-breaker for gifts/cashback)
        const monetary = subset.reduce((s, c) => s + c.estimatedSavings, 0);
        const giftBonus = subset.reduce((s, c) => s + c.gifts.length, 0) * 1;
        const cashbackBonus = subset.some((c) => c.rule.mechanic === 'double_cashback') ? 0.5 : 0;
        const score = monetary + giftBonus + cashbackBonus;

        if (score > bestScore) {
          bestScore = score;
          bestSubset = subset;
        }
      }
      chosen = bestSubset;
    } else {
      // Greedy priority selection when autoSelectBestForGuest=false or >14 candidates
      for (const cand of candidates) {
        const fits = chosen.every((sel) => areRulesCompatible(sel.rule, cand.rule, matrix));
        if (fits) chosen.push(cand);
      }
    }
  }

  // Record rejected candidates that lost compatibility competition
  const chosenIds = new Set(chosen.map((c) => c.rule.id));
  for (const cand of candidates) {
    if (!chosenIds.has(cand.rule.id)) {
      rejectedRules.push({
        promotionId: cand.rule.id,
        title: cand.rule.title,
        reason: 'Не суммируется с выбранной более выгодной комбинацией акций.',
      });
      recordRemovedGiftIfNeeded(
        cand.rule,
        'Подарок не суммируется с выбранной комбинацией акций.',
      );
    }
  }

  // 4. Sequentially compute exact per-line discount allocations (ARC-094)
  const lineCurrentNet = new Map<string, number>(baseLineNet);
  const lineDiscountAccum = new Map<string, number>();
  const lineAppliedPromos = new Map<string, Set<string>>();
  for (const l of ctx.items) {
    const comboAlloc = comboByLineId.get(l.lineId);
    lineDiscountAccum.set(l.lineId, comboAlloc ? comboAlloc.detail.discountShare : 0);
    lineAppliedPromos.set(l.lineId, new Set(comboAlloc ? [`combo:${comboAlloc.comboId}`] : []));
  }

  let deliveryFee = ctx.fulfillment === 'delivery' ? Math.round(ctx.baseDeliveryFee) : 0;
  const appliedRules: { id: string; title: string; savings: number; compatibilityGroup?: string }[] = [];
  const grantedGifts: PromotionEvaluatedGift[] = [];

  for (const combo of combosApplied) {
    if (combo.savings > 0) {
      appliedRules.push({
        id: `combo:${combo.comboId}`,
        title: `Комбо «${combo.comboName}»`,
        savings: combo.savings,
        compatibilityGroup: 'combo',
      });
    }
  }

  let rawPromoItemDiscount = 0;

  for (const cand of chosen) {
    const rule = cand.rule;
    const baseMode = rule.discountBase ?? matrix.defaultDiscountBase;

    if (cand.freeDelivery) {
      const saved = deliveryFee;
      deliveryFee = 0;
      appliedRules.push({
        id: rule.id,
        title: rule.title,
        savings: saved,
        compatibilityGroup: cand.group,
      });
      continue;
    }

    if (cand.gifts.length > 0) {
      grantedGifts.push(...cand.gifts);
      appliedRules.push({
        id: rule.id,
        title: rule.title,
        savings: 0,
        compatibilityGroup: cand.group,
      });
      continue;
    }

    if (rule.mechanic === 'double_cashback') {
      appliedRules.push({
        id: rule.id,
        title: rule.title,
        savings: 0,
        compatibilityGroup: cand.group,
      });
      continue;
    }

    let ruleDiscount = 0;
    let perLineMap = new Map<string, number>();

    if (rule.mechanic === 'n_plus_one') {
      const res = evaluateBuyGetDiscounts(rule, ctx.items, lineCurrentNet, baseMode);
      ruleDiscount = res.totalSavings;
      perLineMap = res.perLineDiscount;
    } else {
      const eligibleLines = ctx.items.filter((l) => cand.eligibleLineIds.has(l.lineId));
      const weights = eligibleLines.map((l) => {
        const orig = baseLineNet.get(l.lineId) ?? Math.round(l.unitPrice * l.quantity);
        const curNet = lineCurrentNet.get(l.lineId) ?? orig;
        const basis = baseMode === 'after_previous' ? curNet : orig;
        return { id: l.lineId, weight: basis, cap: curNet };
      });
      const eligibleSum = weights.reduce((s, w) => s + w.weight, 0);

      let targetDiscount = 0;
      if (rule.mechanic === 'fixed_discount') {
        targetDiscount = Math.min(eligibleSum, Math.round(rule.value));
      } else if (rule.mechanic === 'combo_fixed') {
        targetDiscount = Math.max(0, eligibleSum - Math.round(rule.value));
      } else {
        targetDiscount = Math.round((eligibleSum * Math.min(100, Math.max(0, rule.value))) / 100);
      }

      perLineMap = allocateProportionallyExact(weights, targetDiscount);
      ruleDiscount = Array.from(perLineMap.values()).reduce((s, v) => s + v, 0);
    }

    if (ruleDiscount > 0) {
      for (const [lineId, disc] of perLineMap.entries()) {
        if (disc <= 0) continue;
        const curNet = lineCurrentNet.get(lineId) ?? 0;
        const actual = Math.min(curNet, disc);
        lineCurrentNet.set(lineId, curNet - actual);
        lineDiscountAccum.set(lineId, (lineDiscountAccum.get(lineId) ?? 0) + actual);
        lineAppliedPromos.get(lineId)?.add(rule.id);
      }
      rawPromoItemDiscount += ruleDiscount;
      appliedRules.push({
        id: rule.id,
        title: rule.title,
        savings: ruleDiscount,
        compatibilityGroup: cand.group,
      });
    }
  }

  // 5. Apply global margin caps (percent & optional ruble cap) proportionally across discounted lines
  const rawTotalItemDiscount = comboSavingsTotal + rawPromoItemDiscount;
  const effectiveCapPercent = Math.min(
    ctx.maxDiscountCapPercent > 0 ? ctx.maxDiscountCapPercent : 100,
    matrix.maxTotalDiscountPercent > 0 ? matrix.maxTotalDiscountPercent : 100,
  );
  const maxByPercent =
    effectiveCapPercent < 100 ? Math.round((subtotal * effectiveCapPercent) / 100) : subtotal;
  const maxByRub =
    typeof matrix.maxTotalDiscountRub === 'number' && matrix.maxTotalDiscountRub > 0
      ? Math.round(matrix.maxTotalDiscountRub)
      : Number.POSITIVE_INFINITY;

  const finalCap = Math.min(maxByPercent, maxByRub);
  let cappedByMarginGuard = false;
  let cappedReason: string | undefined;
  let finalDiscountAmount = rawTotalItemDiscount;

  if (rawTotalItemDiscount > finalCap && finalCap >= 0) {
    cappedByMarginGuard = true;
    cappedReason =
      maxByRub < maxByPercent
        ? `Ограничено глобальным потолком скидки ${maxByRub.toLocaleString('ru-RU')} ₽.`
        : `Ограничено глобальным потолком маржи ${effectiveCapPercent}%.`;
    finalDiscountAmount = finalCap;

    // Rescale per-line discounts proportionally so sum(line.discountAllocated) === finalDiscountAmount
    const rescaled = allocateProportionallyExact(
      ctx.items.map((l) => ({
        id: l.lineId,
        weight: lineDiscountAccum.get(l.lineId) ?? 0,
        cap: lineDiscountAccum.get(l.lineId) ?? 0,
      })),
      finalDiscountAmount,
    );
    for (const l of ctx.items) {
      const orig = Math.round(l.unitPrice * l.quantity + (l.modifierSurcharge ?? 0) * l.quantity);
      const newDisc = rescaled.get(l.lineId) ?? 0;
      lineDiscountAccum.set(l.lineId, newDisc);
      lineCurrentNet.set(l.lineId, Math.max(0, orig - newDisc));
    }
  }

  // 6. Build exact per-line allocations & cashback bases (ARC-094 DoD #1!)
  const bonusExclCats = new Set(ctx.bonusExcludedCategoryIds ?? []);
  const bonusExclProds = new Set(ctx.bonusExcludedProductIds ?? []);

  const lineAllocations: PromotionLineAllocation[] = ctx.items.map((line) => {
    const originalLineTotal = Math.round(
      line.unitPrice * line.quantity + (line.modifierSurcharge ?? 0) * line.quantity,
    );
    const discountAllocated = lineDiscountAccum.get(line.lineId) ?? 0;
    const netLineTotal = Math.max(0, originalLineTotal - discountAllocated);
    const comboAlloc = comboByLineId.get(line.lineId);
    const excludedFromBonus =
      bonusExclCats.has(line.categoryId) || bonusExclProds.has(line.productId);
    const cashbackEligibleBase = excludedFromBonus ? 0 : netLineTotal;
    const appliedIds = Array.from(lineAppliedPromos.get(line.lineId) ?? []);

    return {
      lineId: line.lineId,
      productId: line.productId,
      productName: line.productName ?? ctx.productNameById?.get(line.productId),
      variantId: line.variantId,
      categoryId: line.categoryId,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      originalLineTotal,
      discountAllocated,
      netLineTotal,
      cashbackEligibleBase,
      comboId: comboAlloc?.comboId,
      comboAllocatedPrice: comboAlloc?.detail.allocatedComboPrice,
      appliedPromotionIds: appliedIds,
      excludedFromDiscount: discountAllocated === 0 && finalDiscountAmount > 0,
    };
  });

  // Append dedicated gift lines (0 ₽, cashback base 0)
  for (const gift of grantedGifts) {
    lineAllocations.push({
      lineId: `gift:${gift.promotionId}:${gift.productId}`,
      productId: gift.productId,
      productName: gift.productName ?? ctx.productNameById?.get(gift.productId),
      variantId: gift.variantId,
      categoryId: 'gift',
      quantity: gift.quantity,
      unitPrice: 0,
      originalLineTotal: 0,
      discountAllocated: 0,
      netLineTotal: 0,
      cashbackEligibleBase: 0,
      appliedPromotionIds: [gift.promotionId],
      isGift: true,
    });
  }

  const totalCashbackBase = lineAllocations.reduce((s, l) => s + l.cashbackEligibleBase, 0);

  return {
    subtotal,
    discountAmount: finalDiscountAmount,
    deliveryFee,
    finalTotal: Math.max(0, subtotal - finalDiscountAmount + deliveryFee),
    appliedRules,
    giftProductId: grantedGifts[0]?.productId,
    gifts: grantedGifts,
    removedGifts,
    combosApplied,
    lineAllocations,
    totalCashbackBase,
    cappedByMarginGuard,
    cappedReason,
    rejectedRules,
    promoCodeError,
  };
}
