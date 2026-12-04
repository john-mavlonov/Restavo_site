import type {
  Branch,
  Customer,
  FulfillmentType,
  LicenseState,
  ModifierGroup,
  Order,
  OrderStatus,
  Product,
  PromotionRule,
  RfmSegment,
  RfmThresholds,
  UserRole,
} from '../types/domain';

export interface SelectedModifiersMap {
  // groupId -> record of optionId -> selected quantity (1 for radio/checkbox/exclude, 1..N for quantity)
  [groupId: string]: Record<string, number>;
}

export interface CalculatedPriceResult {
  unitPrice: number;
  baseApplied: number;
  deltaApplied: number;
  weightGrams: number;
  kcal: number;
  valid: boolean;
  validationErrors: string[];
  summaryLines: {
    groupName: string;
    optionLabel: string;
    quantity?: number;
    priceDelta: number;
    isExclusion?: boolean;
  }[];
}

/**
 * Pure modifier price & validation engine supporting all 5 modifier behaviors:
 * single_required, single_optional, multi, quantity, exclude
 * and both price modes: delta (+₽) and override (replaces base price).
 */
export function calculateProductPriceWithModifiers(
  product: Pick<Product, 'price' | 'weightGrams' | 'kcal'>,
  groups: ModifierGroup[],
  selections: SelectedModifiersMap,
  branchLocalPrice?: number,
): CalculatedPriceResult {
  let baseApplied = typeof branchLocalPrice === 'number' ? branchLocalPrice : product.price;
  let deltaApplied = 0;
  let weightGrams = product.weightGrams;
  let kcal = product.kcal;
  const validationErrors: string[] = [];
  const summaryLines: CalculatedPriceResult['summaryLines'] = [];

  for (const group of groups) {
    const selectedForGroup = selections[group.id] ?? {};
    const validEntries: { option: ModifierGroup['options'][number]; qty: number }[] = [];

    for (const option of group.options) {
      const rawQty = selectedForGroup[option.id] ?? 0;
      if (rawQty <= 0) continue;
      if (!option.inStock) {
        validationErrors.push(`Опция «${option.name}» в стоп-листе`);
        continue;
      }
      const clampedQty =
        group.type === 'quantity'
          ? Math.min(rawQty, option.maxQty ?? 10)
          : 1;
      validEntries.push({ option, qty: clampedQty });
    }

    const totalSelectedCount =
      group.type === 'quantity'
        ? validEntries.reduce((acc, item) => acc + item.qty, 0)
        : validEntries.length;

    if (group.type === 'single_required' && totalSelectedCount !== 1) {
      validationErrors.push(`Выберите обязательную опцию в группе «${group.name}»`);
    }
    if (group.type === 'single_optional' && totalSelectedCount > 1) {
      validationErrors.push(`В группе «${group.name}» можно выбрать не более 1 опции`);
    }
    if (group.type === 'multi' || group.type === 'quantity') {
      if (group.minSelect > 0 && totalSelectedCount < group.minSelect) {
        validationErrors.push(`В группе «${group.name}» нужно выбрать минимум ${group.minSelect}`);
      }
      if (group.maxSelect > 0 && totalSelectedCount > group.maxSelect) {
        validationErrors.push(`В группе «${group.name}» можно выбрать максимум ${group.maxSelect}`);
      }
    }

    for (const { option, qty } of validEntries) {
      if (group.type === 'exclude') {
        summaryLines.push({
          groupName: group.name,
          optionLabel: option.name,
          priceDelta: 0,
          isExclusion: true,
        });
        continue;
      }

      if (option.priceMode === 'override') {
        baseApplied = option.priceValue;
        summaryLines.push({
          groupName: group.name,
          optionLabel: option.name,
          priceDelta: 0,
        });
      } else {
        const lineDelta = option.priceValue * qty;
        deltaApplied += lineDelta;
        summaryLines.push({
          groupName: group.name,
          optionLabel: option.name,
          quantity: group.type === 'quantity' ? qty : undefined,
          priceDelta: lineDelta,
        });
      }

      if (option.weightDeltaGrams) weightGrams += option.weightDeltaGrams * qty;
      if (option.kcalDelta) kcal += option.kcalDelta * qty;
    }
  }

  return {
    unitPrice: Math.max(0, Math.round(baseApplied + deltaApplied)),
    baseApplied,
    deltaApplied,
    weightGrams: Math.max(0, weightGrams),
    kcal: Math.max(0, kcal),
    valid: validationErrors.length === 0,
    validationErrors,
    summaryLines,
  };
}

export interface CartEvaluationInput {
  items: { productId: string; categoryId: string; unitPrice: number; quantity: number }[];
  fulfillment: FulfillmentType;
  branchId: string;
  promoCode?: string;
  customerSegment?: RfmSegment;
  currentDayOfWeek?: number; // 1..7
  currentTimeHHMM?: string; // "13:30"
  baseDeliveryFee: number;
  maxDiscountCapPercent: number;
}

export interface EvaluatedPromotionResult {
  subtotal: number;
  discountAmount: number;
  deliveryFee: number;
  appliedRules: { id: string; title: string; savings: number }[];
  giftProductId?: string;
  cappedByMarginGuard: boolean;
}

function isTimeInRange(current: string, from?: string, to?: string): boolean {
  if (!from || !to) return true;
  return current >= from && current <= to;
}

/**
 * Evaluates active PromotionRules against a cart with compatibility matrix
 * (exclusive / stackable / best_for_guest) and global max discount margin guard.
 */
export function evaluatePromotions(
  rules: PromotionRule[],
  input: CartEvaluationInput,
): EvaluatedPromotionResult {
  const subtotal = input.items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  const normalizedCode = (input.promoCode ?? '').trim().toUpperCase();
  const day = input.currentDayOfWeek ?? 3;
  const time = input.currentTimeHHMM ?? '13:00';

  const candidates: { rule: PromotionRule; savings: number; freeDelivery: boolean; giftProductId?: string }[] = [];

  for (const rule of rules) {
    if (!rule.active) continue;
    if (rule.code && rule.code.trim().toUpperCase() !== normalizedCode) continue;
    if (rule.fulfillment !== 'all' && rule.fulfillment !== input.fulfillment) continue;
    if (rule.branchIds.length > 0 && !rule.branchIds.includes(input.branchId)) continue;
    if (subtotal < rule.minSubtotal) continue;
    if (rule.rfmSegments.length > 0 && (!input.customerSegment || !rule.rfmSegments.includes(input.customerSegment))) {
      continue;
    }
    if (rule.daysOfWeek.length > 0 && !rule.daysOfWeek.includes(day)) continue;
    if (!isTimeInRange(time, rule.timeFrom, rule.timeTo)) continue;

    const eligibleItems =
      rule.categoryIds.length > 0
        ? input.items.filter((i) => rule.categoryIds.includes(i.categoryId))
        : input.items;
    const eligibleSubtotal = eligibleItems.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);
    if (eligibleSubtotal <= 0 && rule.mechanic !== 'free_delivery') continue;

    let savings = 0;
    let freeDelivery = false;
    let giftProductId: string | undefined;

    switch (rule.mechanic) {
      case 'percent_discount':
      case 'pickup_discount':
      case 'first_order':
      case 'birthday':
      case 'happy_hours':
      case 'partner_promo':
        savings = Math.round((eligibleSubtotal * rule.value) / 100);
        break;
      case 'fixed_discount':
        savings = Math.min(eligibleSubtotal, Math.round(rule.value));
        break;
      case 'n_plus_one': {
        // Every 3rd item (2+1) cheapest unit free
        const unitPrices: number[] = [];
        for (const item of eligibleItems) {
          for (let q = 0; q < item.quantity; q += 1) unitPrices.push(item.unitPrice);
        }
        unitPrices.sort((a, b) => a - b);
        const freeCount = Math.floor(unitPrices.length / 3);
        savings = unitPrices.slice(0, freeCount).reduce((a, b) => a + b, 0);
        break;
      }
      case 'combo_fixed': {
        const totalUnits = eligibleItems.reduce((s, i) => s + i.quantity, 0);
        if (totalUnits >= 2 && eligibleSubtotal > rule.value) {
          savings = Math.round(eligibleSubtotal - rule.value);
        }
        break;
      }
      case 'free_delivery':
        if (input.fulfillment === 'delivery' && input.baseDeliveryFee > 0) {
          freeDelivery = true;
          savings = input.baseDeliveryFee;
        }
        break;
      case 'gift_from_amount':
        giftProductId = rule.giftProductId;
        savings = 0;
        break;
      case 'double_cashback':
        savings = 0;
        break;
    }

    if (savings > 0 || freeDelivery || giftProductId) {
      candidates.push({ rule, savings, freeDelivery, giftProductId });
    }
  }

  candidates.sort((a, b) => b.rule.priority - a.rule.priority || b.savings - a.savings);

  const stackableSelected: typeof candidates = [];
  let bestExclusive: (typeof candidates)[number] | null = null;

  for (const c of candidates) {
    if (c.rule.stacking === 'stackable') {
      stackableSelected.push(c);
    } else if (!bestExclusive || c.savings > bestExclusive.savings) {
      bestExclusive = c;
    }
  }

  const stackableTotal = stackableSelected.reduce((s, c) => s + c.savings, 0);
  const exclusiveTotal = bestExclusive ? bestExclusive.savings : 0;

  const chosen =
    exclusiveTotal > stackableTotal && bestExclusive
      ? [bestExclusive]
      : stackableSelected.length > 0
        ? stackableSelected
        : bestExclusive
          ? [bestExclusive]
          : [];

  let deliveryFee = input.fulfillment === 'delivery' ? input.baseDeliveryFee : 0;
  let rawDiscount = 0;
  let giftProductId: string | undefined;

  for (const item of chosen) {
    if (item.freeDelivery) {
      deliveryFee = 0;
    } else {
      rawDiscount += item.savings;
    }
    if (item.giftProductId) {
      giftProductId = item.giftProductId;
    }
  }

  const maxAllowedDiscount = Math.round((subtotal * input.maxDiscountCapPercent) / 100);
  const cappedByMarginGuard = rawDiscount > maxAllowedDiscount && maxAllowedDiscount > 0;
  const discountAmount = cappedByMarginGuard ? maxAllowedDiscount : rawDiscount;

  return {
    subtotal,
    discountAmount,
    deliveryFee,
    appliedRules: chosen.map((c) => ({ id: c.rule.id, title: c.rule.title, savings: c.savings })),
    giftProductId,
    cappedByMarginGuard,
  };
}

export function describePromotionRule(rule: Partial<PromotionRule>): string {
  const parts: string[] = [];
  switch (rule.mechanic) {
    case 'percent_discount':
      parts.push(`Гость получит −${rule.value ?? 10}%`);
      break;
    case 'fixed_discount':
      parts.push(`Гость получит скидку ${rule.value ?? 200} ₽`);
      break;
    case 'pickup_discount':
      parts.push(`Гость получит −${rule.value ?? 15}% на самовывоз`);
      break;
    case 'gift_from_amount':
      parts.push('Гость получит блюдо в подарок за 0 ₽');
      break;
    case 'n_plus_one':
      parts.push('Механика 2+1: каждое 3-е блюдо бесплатно');
      break;
    case 'first_order':
      parts.push(`Скидка −${rule.value ?? 15}% на первый заказ`);
      break;
    case 'birthday':
      parts.push(`Скидка имениннику −${rule.value ?? 20}%`);
      break;
    case 'happy_hours':
      parts.push(`Счастливые часы: −${rule.value ?? 15}%`);
      break;
    case 'free_delivery':
      parts.push('Бесплатная доставка');
      break;
    case 'combo_fixed':
      parts.push(`Комбо по фиксированной цене ${rule.value ?? 1490} ₽`);
      break;
    case 'double_cashback':
      parts.push(`Повышенный кэшбэк ×${rule.value ?? 2} баллами`);
      break;
    case 'partner_promo':
      parts.push(`Партнёрский промокод −${rule.value ?? 10}%`);
      break;
    default:
      parts.push('Специальное предложение');
  }

  if (rule.fulfillment === 'pickup' && rule.mechanic !== 'pickup_discount') {
    parts.push('при самовывозе');
  } else if (rule.fulfillment === 'delivery') {
    parts.push('на доставку');
  }

  if (rule.timeFrom && rule.timeTo) {
    parts.push(`с ${rule.timeFrom} до ${rule.timeTo}`);
  }

  if (rule.minSubtotal && rule.minSubtotal > 0) {
    parts.push(`при заказе от ${rule.minSubtotal.toLocaleString('ru-RU')} ₽`);
  }

  if (rule.code && rule.code.trim()) {
    parts.push(`по коду ${rule.code.trim().toUpperCase()}`);
  } else {
    parts.push('(применяется автоматически)');
  }

  return parts.join(' ');
}

export function classifyRfmSegment(
  customer: Pick<Customer, 'ordersCount' | 'totalSpent' | 'daysSinceLastOrder'>,
  thresholds: RfmThresholds,
): RfmSegment {
  if (customer.daysSinceLastOrder >= thresholds.lostDays) return 'lost';
  if (customer.daysSinceLastOrder >= thresholds.sleepingDays) return 'sleeping';
  if (customer.daysSinceLastOrder >= thresholds.coolingDays) return 'cooling';
  if (customer.totalSpent >= thresholds.vipMinLtv) return 'vip';
  if (customer.ordersCount >= thresholds.loyalMinOrders) return 'loyal';
  if (customer.ordersCount <= 1) return 'new';
  return 'active';
}

export function canCreateBranch(
  currentBranchCount: number,
  license: Pick<LicenseState, 'maxBranches'>,
): { allowed: boolean; remaining: number | null } {
  if (license.maxBranches === null) {
    return { allowed: true, remaining: null };
  }
  const remaining = Math.max(0, license.maxBranches - currentBranchCount);
  return {
    allowed: currentBranchCount < license.maxBranches,
    remaining,
  };
}

export function getNextOrderAction(
  status: OrderStatus,
  fulfillment: FulfillmentType,
): { nextStatus: OrderStatus; label: string } | null {
  switch (status) {
    case 'NEW':
      return { nextStatus: 'ACCEPTED', label: 'Принять заказ' };
    case 'ACCEPTED':
      return { nextStatus: 'PREPARING', label: 'В работу на кухню' };
    case 'PREPARING':
      return fulfillment === 'pickup'
        ? { nextStatus: 'READY_FOR_PICKUP', label: 'Готов к выдаче' }
        : { nextStatus: 'OUT_FOR_DELIVERY', label: 'Передать курьеру' };
    case 'READY_FOR_PICKUP':
      return { nextStatus: 'DELIVERED', label: 'Выдан гостю' };
    case 'OUT_FOR_DELIVERY':
      return { nextStatus: 'DELIVERED', label: 'Доставлен' };
    default:
      return null;
  }
}

export function getSlaSeverity(minutes: number): 'ok' | 'warn' | 'critical' {
  if (minutes >= 40) return 'critical';
  if (minutes >= 20) return 'warn';
  return 'ok';
}

export function filterOrdersForRole(
  orders: Order[],
  role: UserRole,
  assignedBranchIds: string[],
  selectedBranchId: string | 'all',
): Order[] {
  let result = orders;
  if (role === 'BRANCH_MANAGER') {
    result = result.filter((o) => assignedBranchIds.includes(o.branchId));
  }
  if (selectedBranchId !== 'all') {
    result = result.filter((o) => o.branchId === selectedBranchId);
  }
  return result;
}

export function getAccessibleBranchesForRole(
  branches: Branch[],
  role: UserRole,
  assignedBranchIds: string[],
): Branch[] {
  if (role === 'BRANCH_MANAGER') {
    return branches.filter((b) => assignedBranchIds.includes(b.id));
  }
  return branches;
}
