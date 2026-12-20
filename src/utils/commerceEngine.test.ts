import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCanonicalCartKey,
  calculateProductPriceWithModifiers,
  canCreateBranch,
  classifyRfmSegment,
  describePromotionRule,
  diagnoseModifierGroupConfig,
  evaluatePromotions,
  filterOrdersForRole,
  getNextOrderAction,
  getSlaSeverity,
  isModifierOptionAvailable,
  resolveEffectiveModifierGroups,
  resolveProductAvailability,
  resolveProductPricingForBranch,
} from './commerceEngine';
import type { Category, ModifierGroup, Order, Product, PromotionRule, RfmThresholds } from '../types/domain';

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

test('Chapter 08 (ARC-083 / E07): strictly rejects unknown groupId/optionId, qty > maxQty without clamping, and multiple base overrides', () => {
  const groups: ModifierGroup[] = [
    {
      id: 'g-size',
      name: 'Размер',
      type: 'single_required',
      minSelect: 1,
      maxSelect: 1,
      options: [
        { id: 'o-std', name: 'Стандарт', priceMode: 'override', priceValue: 640, inStock: true },
        { id: 'o-xl', name: 'XL', priceMode: 'override', priceValue: 890, inStock: true },
      ],
    },
    {
      id: 'g-base2',
      name: 'Вторая основа',
      type: 'single_optional',
      minSelect: 0,
      maxSelect: 1,
      options: [
        { id: 'o-alt-base', name: 'Особая основа', priceMode: 'override', priceValue: 950, inStock: true },
      ],
    },
    {
      id: 'g-sauce',
      name: 'Соусы',
      type: 'quantity',
      minSelect: 0,
      maxSelect: 5,
      options: [
        { id: 'o-soy', name: 'Соевый', priceMode: 'delta', priceValue: 40, inStock: true, maxQty: 2 },
      ],
    },
  ];

  // 1. Unknown optionId must be rejected (no silent ignore)
  const unknownOpt = calculateProductPriceWithModifiers(
    { price: 640, weightGrams: 260, kcal: 420 },
    groups,
    { 'g-size': { 'o-std': 1 }, 'g-sauce': { 'o-fake-999': 1 } },
  );
  assert.equal(unknownOpt.valid, false);
  assert.ok(unknownOpt.validationErrorCodes.includes('UNKNOWN_OPTION'));

  // 2. Unknown groupId must be rejected
  const unknownGrp = calculateProductPriceWithModifiers(
    { price: 640, weightGrams: 260, kcal: 420 },
    groups,
    { 'g-size': { 'o-std': 1 }, 'g-nonexistent': { 'o-1': 1 } },
  );
  assert.equal(unknownGrp.valid, false);
  assert.ok(unknownGrp.validationErrorCodes.includes('UNKNOWN_GROUP'));

  // 3. qty=99 when maxQty=2 must be rejected (NO silent clamping!)
  const overMax = calculateProductPriceWithModifiers(
    { price: 640, weightGrams: 260, kcal: 420 },
    groups,
    { 'g-size': { 'o-std': 1 }, 'g-sauce': { 'o-soy': 99 } },
  );
  assert.equal(overMax.valid, false);
  assert.ok(overMax.validationErrorCodes.includes('MAX_QTY_EXCEEDED'));

  // 4. Negative or fractional quantity must be rejected
  const negQty = calculateProductPriceWithModifiers(
    { price: 640, weightGrams: 260, kcal: 420 },
    groups,
    { 'g-size': { 'o-std': 1 }, 'g-sauce': { 'o-soy': -2 } },
  );
  assert.equal(negQty.valid, false);
  assert.ok(negQty.validationErrorCodes.includes('INVALID_QUANTITY'));

  // 5. Two simultaneous base overrides must be rejected
  const doubleOverride = calculateProductPriceWithModifiers(
    { price: 640, weightGrams: 260, kcal: 420 },
    groups,
    { 'g-size': { 'o-xl': 1 }, 'g-base2': { 'o-alt-base': 1 } },
  );
  assert.equal(doubleOverride.valid, false);
  assert.ok(doubleOverride.validationErrorCodes.includes('MULTIPLE_BASE_OVERRIDES'));
});

test('Chapter 08 (ARC-082, 084, 085, 086, 087, 089): inheritance, freeUnitsIncluded, branch prices, temp stop, nutrition, allergens & canonical cart key', () => {
  const allGroups: ModifierGroup[] = [
    {
      id: 'g-cat-sauce',
      name: 'Соусы категории',
      type: 'quantity',
      minSelect: 0,
      maxSelect: 5,
      freeUnitsIncluded: 2,
      options: [
        {
          id: 'o-teriyaki',
          name: 'Терияки',
          priceMode: 'delta',
          priceValue: 50,
          branchPrices: { 'br-spb': 70 },
          weightDeltaGrams: 30,
          kcalDelta: 45,
          proteinDelta: 1,
          fatDelta: 0.5,
          carbsDelta: 9,
          allergens: ['Соя'],
          inStock: true,
          maxQty: 4,
        },
        {
          id: 'o-temp-stop',
          name: 'Васаби свежий',
          priceMode: 'delta',
          priceValue: 40,
          inStock: true,
          stopUntil: new Date(Date.now() + 3600_000).toISOString(),
        },
      ],
    },
    {
      id: 'g-exclude',
      name: 'Убрать',
      type: 'exclude',
      minSelect: 0,
      maxSelect: 3,
      options: [
        {
          id: 'o-no-onion',
          name: 'Без лука',
          ingredientName: 'Лук',
          priceMode: 'free',
          priceValue: 0,
          weightDeltaGrams: 15,
          kcalDelta: 10,
          nutritionMode: 'subtract',
          inStock: true,
        },
        {
          id: 'o-no-rice',
          name: 'Без риса',
          ingredientName: 'Рис',
          priceMode: 'free',
          priceValue: 0,
          inStock: true,
          isImmutable: true,
        },
      ],
    },
    {
      id: 'g-mystery',
      name: 'Сезонная посыпка',
      type: 'multi',
      minSelect: 0,
      maxSelect: 1,
      options: [
        {
          id: 'o-truffle',
          name: 'Трюфельная крошка',
          priceMode: 'free',
          priceValue: 999,
          nutritionKnown: false,
          inStock: true,
        },
      ],
    },
  ];

  const category: Pick<Category, 'groupModifierIds'> = {
    groupModifierIds: ['g-cat-sauce'],
  };
  const product: Pick<
    Product,
    | 'price'
    | 'weightGrams'
    | 'kcal'
    | 'protein'
    | 'fat'
    | 'carbs'
    | 'allergens'
    | 'modifierGroupIds'
    | 'modifierOverrides'
    | 'variants'
    | 'lockedIngredients'
  > = {
    price: 500,
    weightGrams: 250,
    kcal: 400,
    protein: 20,
    fat: 12,
    carbs: 45,
    allergens: ['Рыба'],
    modifierGroupIds: ['g-exclude', 'g-mystery'],
    lockedIngredients: ['Рис'],
  };

  // Unified inheritance resolves category + product groups
  const effective = resolveEffectiveModifierGroups(product, category, allGroups);
  assert.deepEqual(
    effective.map((g) => g.id),
    ['g-cat-sauce', 'g-exclude', 'g-mystery'],
  );

  // Temporary stopUntil blocks option until expiry
  assert.equal(isModifierOptionAvailable(allGroups[0].options[1]), false);

  // Branch price 70₽ with freeUnitsIncluded=2 and qty=3 => only 1 paid unit (+70₽), free mode option => +0₽
  const calc = calculateProductPriceWithModifiers(
    product,
    effective,
    {
      'g-cat-sauce': { 'o-teriyaki': 3 },
      'g-exclude': { 'o-no-onion': 1 },
      'g-mystery': { 'o-truffle': 1 },
    },
    { branchId: 'br-spb' },
  );
  assert.equal(calc.valid, true);
  assert.equal(calc.unitPrice, 570); // 500 + 1*70 (2 free) + 0 (free mode)
  assert.equal(calc.weightGrams, 250 + 90 - 15);
  assert.equal(calc.kcal, 400 + 135 - 10);
  assert.equal(calc.missingNutritionData, true);
  assert.deepEqual(calc.allergenWarnings.sort(), ['Рыба', 'Соя']);
  assert.equal(calc.kitchenModifications.some((m) => m.kind === 'exclude' && m.ingredient === 'Лук'), true);

  // Locked/immutable ingredient cannot be excluded
  const immutableRes = calculateProductPriceWithModifiers(
    product,
    effective,
    { 'g-exclude': { 'o-no-rice': 1 } },
  );
  assert.equal(immutableRes.valid, false);
  assert.ok(immutableRes.validationErrorCodes.includes('IMMUTABLE_INGREDIENT'));

  // Impossible config diagnostic catches minSelect > maxSelect
  const diags = diagnoseModifierGroupConfig({
    id: 'g-bad',
    name: 'Сломанная',
    type: 'multi',
    minSelect: 4,
    maxSelect: 2,
    options: [{ id: 'o1', name: 'Опция 1', priceMode: 'delta', priceValue: 10, inStock: true }],
  });
  assert.ok(diags.some((d) => d.severity === 'error' && d.code === 'MIN_GT_MAX'));
  assert.ok(diags.some((d) => d.severity === 'error' && d.code === 'MIN_EXCEEDS_AVAILABLE'));

  // Canonical cart key is deterministic regardless of property order or zero entries
  const k1 = buildCanonicalCartKey('prod-1', { b: { y: 2, x: 1, z: 0 }, a: { m: 1 } });
  const k2 = buildCanonicalCartKey('prod-1', { a: { m: 1 }, b: { x: 1, y: 2 } });
  assert.equal(k1, k2);
});

test('Chapter 16 (ARC-066, ARC-071, ARC-073, ARC-074): lifecycle, hardBlock, timed stop & independent branch oldPrice', () => {
  const now = Date.parse('2026-12-13T10:00:00Z');
  const baseProd = {
    price: 500,
    oldPrice: 650,
    inStock: true,
    lifecycleStatus: 'published' as const,
    hardBlock: false,
    branchOverrides: [
      { branchId: 'b1', inStock: true, availabilityMode: 'available' as const, localOldPrice: 700 },
      { branchId: 'b2', inStock: false, availabilityMode: 'stop' as const, stopUntil: '2026-12-13T09:00:00Z' },
      { branchId: 'b3', inStock: false, availabilityMode: 'stop' as const, stopUntil: '2026-12-13T12:00:00Z' },
    ],
  };

  const draftAvail = resolveProductAvailability({ ...baseProd, lifecycleStatus: 'unpublished' }, 'b1', now);
  assert.equal(draftAvail.visibleOnStorefront, false);
  assert.equal(draftAvail.orderable, false);
  assert.equal(draftAvail.reason, 'lifecycle_hidden');

  const hardBlocked = resolveProductAvailability({ ...baseProd, hardBlock: true, hardBlockReason: 'Нет сырья' }, 'b1', now);
  assert.equal(hardBlocked.orderable, false);
  assert.equal(hardBlocked.reason, 'hard_block');

  const lifted = resolveProductAvailability(baseProd, 'b2', now);
  assert.equal(lifted.orderable, true);
  const stillStopped = resolveProductAvailability(baseProd, 'b3', now);
  assert.equal(stillStopped.orderable, false);
  assert.equal(stillStopped.reason, 'branch_stop');

  const b1Pricing = resolveProductPricingForBranch(baseProd, 'b1');
  assert.equal(b1Pricing.price, 500);
  assert.equal(b1Pricing.oldPrice, 700);
});
