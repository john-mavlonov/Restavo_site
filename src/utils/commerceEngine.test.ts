import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateProductPriceWithModifiers,
  canCreateBranch,
  classifyRfmSegment,
  describePromotionRule,
  evaluatePromotions,
  filterOrdersForRole,
  getNextOrderAction,
  getSlaSeverity,
} from './commerceEngine';
import type { ModifierGroup, Order, PromotionRule, RfmThresholds } from '../types/domain';

test('calculateProductPriceWithModifiers supports override, delta, quantity, exclude, and required validation', () => {
  const groups: ModifierGroup[] = [
    {
      id: 'g-size',
      name: 'Порция',
      type: 'single_required',
      minSelect: 1,
      maxSelect: 1,
      options: [
        { id: 'o-8', name: '8 шт', priceMode: 'override', priceValue: 640, inStock: true },
        { id: 'o-12', name: '12 шт', priceMode: 'override', priceValue: 890, weightDeltaGrams: 110, kcalDelta: 180, inStock: true },
      ],
    },
    {
      id: 'g-sauce',
      name: 'Доп. соусы',
      type: 'quantity',
      minSelect: 0,
      maxSelect: 5,
      options: [
        { id: 'o-soy', name: 'Соевый соус', priceMode: 'delta', priceValue: 45, inStock: true, maxQty: 4 },
      ],
    },
    {
      id: 'g-exclude',
      name: 'Убрать ингредиент',
      type: 'exclude',
      minSelect: 0,
      maxSelect: 3,
      options: [
        { id: 'o-no-onion', name: 'Без зелёного лука', priceMode: 'delta', priceValue: 0, inStock: true },
      ],
    },
  ];

  // Missing required single_required fails validation
  const missing = calculateProductPriceWithModifiers({ price: 640, weightGrams: 260, kcal: 420 }, groups, {});
  assert.equal(missing.valid, false);
  assert.equal(missing.validationErrors.length, 1);

  // Override 890 + 2x45 = 980, plus free exclusion
  const valid = calculateProductPriceWithModifiers(
    { price: 640, weightGrams: 260, kcal: 420 },
    groups,
    {
      'g-size': { 'o-12': 1 },
      'g-sauce': { 'o-soy': 2 },
      'g-exclude': { 'o-no-onion': 1 },
    },
  );
  assert.equal(valid.valid, true);
  assert.equal(valid.unitPrice, 980);
  assert.equal(valid.weightGrams, 370);
  assert.equal(valid.kcal, 600);
  assert.equal(valid.summaryLines.some((l) => l.isExclusion && l.optionLabel === 'Без зелёного лука'), true);
});

test('evaluatePromotions enforces stacking rules and global margin cap', () => {
  const rules: PromotionRule[] = [
    {
      id: 'p1',
      title: 'Самовывоз −15%',
      mechanic: 'pickup_discount',
      active: true,
      value: 15,
      fulfillment: 'pickup',
      branchIds: [],
      categoryIds: [],
      minSubtotal: 800,
      rfmSegments: [],
      daysOfWeek: [],
      stacking: 'stackable',
      priority: 10,
      usageCount: 0,
      revenueAttributed: 0,
    },
    {
      id: 'p2',
      title: 'Счастливые часы −25%',
      mechanic: 'happy_hours',
      active: true,
      value: 25,
      fulfillment: 'all',
      branchIds: [],
      categoryIds: [],
      minSubtotal: 500,
      rfmSegments: [],
      daysOfWeek: [1, 2, 3, 4, 5],
      timeFrom: '12:00',
      timeTo: '16:00',
      stacking: 'stackable',
      priority: 8,
      usageCount: 0,
      revenueAttributed: 0,
    },
  ];

  // Combined 40% should be capped at 30% margin guard
  const res = evaluatePromotions(rules, {
    items: [{ productId: 'prod-1', categoryId: 'cat-1', unitPrice: 1000, quantity: 2 }],
    fulfillment: 'pickup',
    branchId: 'br-1',
    currentDayOfWeek: 3,
    currentTimeHHMM: '13:30',
    baseDeliveryFee: 200,
    maxDiscountCapPercent: 30,
  });

  assert.equal(res.subtotal, 2000);
  assert.equal(res.cappedByMarginGuard, true);
  assert.equal(res.discountAmount, 600);
  assert.equal(res.deliveryFee, 0);
});

test('describePromotionRule outputs human Russian summary', () => {
  const summary = describePromotionRule({
    mechanic: 'pickup_discount',
    value: 15,
    timeFrom: '12:00',
    timeTo: '16:00',
    minSubtotal: 800,
  });
  assert.match(summary, /−15% на самовывоз/);
  assert.match(summary, /12:00 до 16:00/);
  assert.match(summary, /от 800/);
});

test('classifyRfmSegment segments guests by recency, frequency and LTV', () => {
  const thresholds: RfmThresholds = {
    coolingDays: 15,
    sleepingDays: 30,
    lostDays: 60,
    vipMinLtv: 20000,
    loyalMinOrders: 5,
  };
  assert.equal(classifyRfmSegment({ ordersCount: 12, totalSpent: 32000, daysSinceLastOrder: 4 }, thresholds), 'vip');
  assert.equal(classifyRfmSegment({ ordersCount: 6, totalSpent: 11000, daysSinceLastOrder: 8 }, thresholds), 'loyal');
  assert.equal(classifyRfmSegment({ ordersCount: 3, totalSpent: 5200, daysSinceLastOrder: 22 }, thresholds), 'cooling');
  assert.equal(classifyRfmSegment({ ordersCount: 2, totalSpent: 3000, daysSinceLastOrder: 75 }, thresholds), 'lost');
});

test('canCreateBranch supports unlimited and 1..N license limits without hardcoded 5-branch ceiling', () => {
  assert.deepEqual(canCreateBranch(12, { maxBranches: null }), { allowed: true, remaining: null });
  assert.deepEqual(canCreateBranch(7, { maxBranches: 10 }), { allowed: true, remaining: 3 });
  assert.deepEqual(canCreateBranch(10, { maxBranches: 10 }), { allowed: false, remaining: 0 });
});

test('order lifecycle transitions, SLA severity, and BRANCH_MANAGER isolation', () => {
  assert.deepEqual(getNextOrderAction('PREPARING', 'delivery'), {
    nextStatus: 'OUT_FOR_DELIVERY',
    label: 'Передать курьеру',
  });
  assert.deepEqual(getNextOrderAction('PREPARING', 'pickup'), {
    nextStatus: 'READY_FOR_PICKUP',
    label: 'Готов к выдаче',
  });
  assert.equal(getSlaSeverity(12), 'ok');
  assert.equal(getSlaSeverity(25), 'warn');
  assert.equal(getSlaSeverity(45), 'critical');

  const orders = [
    { id: '1', branchId: 'b1' },
    { id: '2', branchId: 'b2' },
    { id: '3', branchId: 'b3' },
  ] as Order[];
  const isolated = filterOrdersForRole(orders, 'BRANCH_MANAGER', ['b2'], 'all');
  assert.deepEqual(isolated.map((o) => o.id), ['2']);
});
