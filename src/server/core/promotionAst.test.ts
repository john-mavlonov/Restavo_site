import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_PROMOTION_COMPATIBILITY_MATRIX,
  PROMOTION_TEMPLATES_12,
  calculateComboPartialRefund,
  evaluatePromotionsAst,
} from '../../utils/promotionAstEngine.ts';
import type { ComboSetRecord, PromotionRule } from '../../types/domain.ts';
import { closeDb, getDb } from '../db.ts';
import { simulatePromotionsServer, upsertPromotionRule } from './marketingEngine.ts';
import {
  createComboSet,
  getCompatibilityMatrixConfig,
  listComboSets,
  listPublicVisiblePromotions,
  previewComboPartialRefundServer,
  saveCompatibilityMatrixConfig,
} from './promotionCombosEngine.ts';

function makeRule(overrides: Partial<PromotionRule>): PromotionRule {
  return {
    id: 'promo-test',
    title: 'Тестовая акция',
    mechanic: 'fixed_discount',
    active: true,
    status: 'active',
    visibility: 'public',
    value: 300,
    fulfillment: 'all',
    branchIds: [],
    categoryIds: [],
    minSubtotal: 0,
    rfmSegments: [],
    daysOfWeek: [],
    stacking: 'best_for_guest',
    priority: 50,
    usageCount: 0,
    revenueAttributed: 0,
    ...overrides,
  };
}

test('DoD #1 (ARC-094): excluded category receives 0 share of fixed discount and keeps full cashback base', () => {
  const fixedPromo = makeRule({
    id: 'promo-fixed-no-desserts',
    title: 'Фикс −300 ₽ (кроме десертов)',
    mechanic: 'fixed_discount',
    value: 300,
    scope: { excludeCategoryIds: ['cat-desserts'] },
  });

  const res = evaluatePromotionsAst([fixedPromo], {
    branchId: 'br-1',
    fulfillment: 'delivery',
    baseDeliveryFee: 0,
    maxDiscountCapPercent: 50,
    items: [
      { lineId: 'l1', productId: 'p1', categoryId: 'cat-rolls', unitPrice: 600, quantity: 1 },
      { lineId: 'l2', productId: 'p2', categoryId: 'cat-pizza', unitPrice: 900, quantity: 1 },
      { lineId: 'l3', productId: 'p3', categoryId: 'cat-desserts', unitPrice: 400, quantity: 1 },
    ],
  });

  assert.equal(res.subtotal, 1900);
  assert.equal(res.discountAmount, 300);

  const allocs = res.lineAllocations ?? [];
  const lineRolls = allocs.find((a) => a.lineId === 'l1')!;
  const linePizza = allocs.find((a) => a.lineId === 'l2')!;
  const lineDessert = allocs.find((a) => a.lineId === 'l3')!;

  // Excluded dessert receives strictly 0 discount and keeps full cashback base (400 ₽)
  assert.equal(lineDessert.discountAllocated, 0);
  assert.equal(lineDessert.netLineTotal, 400);
  assert.equal(lineDessert.cashbackEligibleBase, 400);
  assert.equal(lineDessert.excludedFromDiscount, true);

  // Eligible items share 100% of the 300 ₽ proportionally (600:900 => 120:180)
  assert.equal(lineRolls.discountAllocated, 120);
  assert.equal(linePizza.discountAllocated, 180);
  assert.equal(lineRolls.discountAllocated + linePizza.discountAllocated + lineDessert.discountAllocated, 300);
  assert.equal(res.totalCashbackBase, 1600);
});

test('DoD #2 (ARC-097): gift is granted above threshold, auto-replaced if out of stock, and auto-removed when cart drops below threshold', () => {
  const giftPromo = makeRule({
    id: 'promo-gift-1500',
    title: 'Подарок от 1 500 ₽',
    mechanic: 'gift_from_amount',
    value: 0,
    minSubtotal: 1500,
    stacking: 'stackable',
    compatibilityGroup: 'gifts',
    giftConfig: {
      mode: 'fixed',
      giftOptions: [
        { productId: 'gift-primary', label: 'Ролл Калифорния' },
        { productId: 'gift-backup', label: 'Чизкейк' },
      ],
      maxGifts: 1,
      modifiersPolicy: 'paid',
      autoRemoveOnConditionLoss: true,
      autoReplaceIfOutOfStock: true,
    },
  });

  // 1. Above threshold & primary gift out of stock -> auto-replaces with backup
  const grantedRes = evaluatePromotionsAst([giftPromo], {
    branchId: 'br-1',
    fulfillment: 'delivery',
    baseDeliveryFee: 0,
    maxDiscountCapPercent: 40,
    inStockProductIds: new Set(['p1', 'gift-backup']),
    items: [{ lineId: 'l1', productId: 'p1', categoryId: 'cat-rolls', unitPrice: 800, quantity: 2 }],
  });
  assert.equal(grantedRes.gifts?.length, 1);
  assert.equal(grantedRes.gifts?.[0].productId, 'gift-backup');
  assert.equal(grantedRes.gifts?.[0].status, 'auto_replaced');
  assert.equal(grantedRes.gifts?.[0].replacedFromProductId, 'gift-primary');

  // 2. Guest lowers quantity so subtotal drops to 800 < 1500 -> gift automatically removed
  const loweredRes = evaluatePromotionsAst([giftPromo], {
    branchId: 'br-1',
    fulfillment: 'delivery',
    baseDeliveryFee: 0,
    maxDiscountCapPercent: 40,
    previouslyGrantedGiftProductIds: ['gift-backup'],
    inStockProductIds: new Set(['p1', 'gift-backup']),
    items: [{ lineId: 'l1', productId: 'p1', categoryId: 'cat-rolls', unitPrice: 800, quantity: 1 }],
  });
  assert.equal(loweredRes.gifts?.length, 0);
  assert.equal(loweredRes.removedGifts?.length, 1);
  assert.equal(loweredRes.removedGifts?.[0].productId, 'gift-backup');
  assert.match(loweredRes.removedGifts?.[0].reason ?? '', /Минимальная сумма/);
});

test('DoD #3 (ARC-099): auto-bundled combo distributes combo price proportionally down to exact ruble and computes exact partial refund', () => {
  const combo: ComboSetRecord = {
    id: 'combo-duo',
    name: 'Комбо на двоих',
    slug: 'combo-duo',
    description: 'Пицца + ролл + напиток за 1000 ₽',
    status: 'active',
    mode: 'configurable',
    pricingMode: 'fixed_price',
    priceValue: 1000,
    imageUrl: '',
    branchIds: [],
    autoBundleEnabled: true,
    sortOrder: 1,
    revision: 1,
    createdAt: '',
    updatedAt: '',
    slots: [
      {
        id: 's1',
        label: 'Пицца',
        required: true,
        minQty: 1,
        maxQty: 1,
        allowedProductIds: [],
        allowedCategoryIds: ['cat-pizza'],
        variantSurchargePolicy: 'pass_through',
        modifierSurchargePolicy: 'pass_through',
      },
      {
        id: 's2',
        label: 'Ролл',
        required: true,
        minQty: 1,
        maxQty: 1,
        allowedProductIds: [],
        allowedCategoryIds: ['cat-rolls'],
        variantSurchargePolicy: 'pass_through',
        modifierSurchargePolicy: 'pass_through',
      },
      {
        id: 's3',
        label: 'Напиток',
        required: true,
        minQty: 1,
        maxQty: 1,
        allowedProductIds: [],
        allowedCategoryIds: ['cat-drinks'],
        variantSurchargePolicy: 'pass_through',
        modifierSurchargePolicy: 'pass_through',
      },
    ],
  };

  // Original prices: 650 + 550 + 200 = 1400 -> Combo fixed price 1000 (savings = 400)
  const res = evaluatePromotionsAst([], {
    branchId: 'br-1',
    fulfillment: 'delivery',
    baseDeliveryFee: 0,
    maxDiscountCapPercent: 50,
    combos: [combo],
    items: [
      { lineId: 'l1', productId: 'p-pizza', categoryId: 'cat-pizza', unitPrice: 650, quantity: 1 },
      { lineId: 'l2', productId: 'p-roll', categoryId: 'cat-rolls', unitPrice: 550, quantity: 1 },
      { lineId: 'l3', productId: 'p-drink', categoryId: 'cat-drinks', unitPrice: 200, quantity: 1 },
    ],
  });

  assert.equal(res.combosApplied?.length, 1);
  const applied = res.combosApplied![0];
  assert.equal(applied.mode, 'auto_bundled');
  assert.equal(applied.comboFinalPrice, 1000);
  assert.equal(applied.savings, 400);

  const allocSum = applied.lineAllocations.reduce((s, l) => s + l.allocatedComboPrice, 0);
  assert.equal(allocSum, 1000);

  // Partial refund of line l2 (roll) refunds its exact allocated combo price
  const refundPreview = calculateComboPartialRefund(applied, ['l2']);
  const rollAllocated = applied.lineAllocations.find((l) => l.lineId === 'l2')!.allocatedComboPrice;
  assert.equal(refundPreview.refundedAmount, rollAllocated);
  assert.equal(refundPreview.refundedAmount + refundPreview.remainingAmount, 1000);
});

test('ARC-092, ARC-095 & ARC-098: recursive AND/OR AST, N+M cross-group with maxRepeats, compatibility matrix best_for_guest & caps', () => {
  assert.equal(PROMOTION_TEMPLATES_12.length, 12);

  // N+M cross-group: buy 2 pizzas -> get 1 drink 50% off, maxRepeats = 1
  const crossBuyGet = makeRule({
    id: 'promo-nm-cross',
    title: '2 пиццы → напиток −50%',
    mechanic: 'n_plus_one',
    value: 50,
    compatibilityGroup: 'combo',
    buyGetConfig: {
      buyQty: 2,
      getQty: 1,
      buyScope: { includeCategoryIds: ['cat-pizza'] },
      rewardScope: { includeCategoryIds: ['cat-drinks'] },
      rewardDiscountType: 'percent',
      rewardDiscountValue: 50,
      targetStrategy: 'cheapest',
      maxRepeats: 1,
    },
  });

  // Recursive AST: (rfm_segment in ['vip'] OR orders_count >= 5) AND payment_method in ['online_card']
  const astRule = makeRule({
    id: 'promo-ast-vip',
    title: 'VIP или 5+ заказов онлайн −20%',
    mechanic: 'percent_discount',
    value: 20,
    compatibilityGroup: 'loyalty',
    conditionAst: {
      kind: 'group',
      id: 'root',
      logic: 'AND',
      nodes: [
        {
          kind: 'group',
          id: 'sub-or',
          logic: 'OR',
          nodes: [
            { kind: 'leaf', id: 'c1', field: 'rfm_segment', operator: 'in', values: ['vip'] },
            { kind: 'leaf', id: 'c2', field: 'orders_count', operator: 'gte', numberValue: 5 },
          ],
        },
        { kind: 'leaf', id: 'c3', field: 'payment_method', operator: 'in', values: ['online_card'] },
      ],
    },
  });

  // Free delivery (compatible with loyalty & combo in default matrix)
  const freeDel = makeRule({
    id: 'promo-free-del',
    title: 'Бесплатная доставка',
    mechanic: 'free_delivery',
    value: 0,
    fulfillment: 'delivery',
    stacking: 'stackable',
    compatibilityGroup: 'delivery',
  });

  const matrix = {
    ...DEFAULT_PROMOTION_COMPATIBILITY_MATRIX,
    maxTotalDiscountPercent: 25,
    maxTotalDiscountRub: 300,
  };

  // Cart: 2 pizzas (1200) + 2 drinks (400) = 1600.
  // astRule = 20% of 1600 = 320 -> capped to 300 ₽ by maxTotalDiscountRub!
  // crossBuyGet = 50% of 1 drink (200) = 100 ₽ (maxRepeats = 1 even if 4 pizzas!)
  // loyalty + delivery are compatible -> best_for_guest picks astRule (300 ₽) + freeDel (249 ₽)!
  const res = evaluatePromotionsAst([crossBuyGet, astRule, freeDel], {
    branchId: 'br-1',
    fulfillment: 'delivery',
    customerSegment: 'active',
    ordersCount: 6,
    paymentMethod: 'online_card',
    baseDeliveryFee: 249,
    maxDiscountCapPercent: 40,
    matrix,
    items: [
      { lineId: 'p1', productId: 'pizza-1', categoryId: 'cat-pizza', unitPrice: 600, quantity: 2 },
      { lineId: 'd1', productId: 'drink-1', categoryId: 'cat-drinks', unitPrice: 200, quantity: 2 },
    ],
  });

  assert.equal(res.discountAmount, 300);
  assert.equal(res.cappedByMarginGuard, true);
  assert.equal(res.deliveryFee, 0);
  assert.ok(res.appliedRules.some((r) => r.id === 'promo-ast-vip'));
  assert.ok(res.appliedRules.some((r) => r.id === 'promo-free-del'));
  assert.ok(!res.appliedRules.some((r) => r.id === 'promo-nm-cross'));

  // Test crossBuyGet directly when AST rule doesn't match (cash payment)
  const resNm = evaluatePromotionsAst([crossBuyGet, astRule], {
    branchId: 'br-1',
    fulfillment: 'delivery',
    customerSegment: 'active',
    ordersCount: 6,
    paymentMethod: 'cash',
    baseDeliveryFee: 0,
    maxDiscountCapPercent: 40,
    items: [
      { lineId: 'p1', productId: 'pizza-1', categoryId: 'cat-pizza', unitPrice: 600, quantity: 4 },
      { lineId: 'd1', productId: 'drink-1', categoryId: 'cat-drinks', unitPrice: 200, quantity: 2 },
    ],
  });
  // maxRepeats = 1 => only 1 drink gets 50% off (100 ₽)
  assert.equal(resNm.discountAmount, 100);
  assert.equal(resNm.appliedRules[0]?.id, 'promo-nm-cross');
});

test('PostgreSQL persistence: migration 018, private vs public promotion visibility, compatibility matrix, combos CRUD & partial refund preview', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch19-'));
  const prevPgDir = process.env.RESTAVO_PG_DIR;
  const prevDbUrl = process.env.DATABASE_URL;
  process.env.RESTAVO_PG_DIR = tmpDir;
  delete process.env.DATABASE_URL;
  await closeDb();

  try {
    const db = await getDb();

    // 1. Create a public promo and a private promo
    const pubRes = await upsertPromotionRule(db, {
      title: 'Публичная акция −10%',
      mechanic: 'percent_discount',
      status: 'active',
      visibility: 'public',
      value: 10,
      minSubtotal: 500,
    });
    assert.equal(pubRes.ok, true);

    const privRes = await upsertPromotionRule(db, {
      title: 'Закрытый секретный код −25%',
      mechanic: 'partner_promo',
      status: 'active',
      visibility: 'private',
      code: 'SECRET25',
      value: 25,
      minSubtotal: 500,
    });
    assert.equal(privRes.ok, true);

    const publicPromos = await listPublicVisiblePromotions(db);
    assert.ok(publicPromos.some((p) => p.title === 'Публичная акция −10%'));
    assert.ok(!publicPromos.some((p) => p.code === 'SECRET25'));

    // 2. Save & reload compatibility matrix
    const savedMatrix = await saveCompatibilityMatrixConfig(db, {
      ...DEFAULT_PROMOTION_COMPATIBILITY_MATRIX,
      maxTotalDiscountPercent: 35,
      maxTotalDiscountRub: 500,
    });
    const loadedMatrix = await getCompatibilityMatrixConfig(db);
    assert.equal(loadedMatrix.maxTotalDiscountPercent, 35);
    assert.equal(loadedMatrix.maxTotalDiscountRub, 500);
    assert.equal(savedMatrix.groups.length, loadedMatrix.groups.length);

    // 3. Create combo in PostgreSQL + run partial refund preview
    const comboRes = await createComboSet(db, {
      name: 'Бизнес-ланч',
      mode: 'configurable',
      pricingMode: 'fixed_price',
      priceValue: 750,
      autoBundleEnabled: true,
      slots: [
        {
          id: 's1',
          label: 'Горячее',
          required: true,
          minQty: 1,
          maxQty: 1,
          allowedProductIds: [],
          allowedCategoryIds: [],
          variantSurchargePolicy: 'pass_through',
          modifierSurchargePolicy: 'pass_through',
        },
        {
          id: 's2',
          label: 'Напиток',
          required: true,
          minQty: 1,
          maxQty: 1,
          allowedProductIds: [],
          allowedCategoryIds: [],
          variantSurchargePolicy: 'pass_through',
          modifierSurchargePolicy: 'pass_through',
        },
      ],
    });
    assert.equal(comboRes.ok, true);
    if (!comboRes.ok) return;

    const allCombos = await listComboSets(db);
    assert.equal(allCombos.length, 1);

    const previewRes = await previewComboPartialRefundServer(db, {
      comboId: comboRes.combo.id,
      items: [
        { lineId: 'c1', slotId: 's1', productId: 'prod-a', unitPrice: 700, quantity: 1 },
        { lineId: 'c2', slotId: 's2', productId: 'prod-b', unitPrice: 300, quantity: 1 },
      ],
      refundedLineIds: ['c1'],
    });
    assert.equal(previewRes.ok, true);
    if (!previewRes.ok) return;
    // 700 / 1000 * 750 = 525 ₽, 300 / 1000 * 750 = 225 ₽
    assert.equal(previewRes.preview.refundedAmount, 525);
    assert.equal(previewRes.preview.remainingAmount, 225);

    // 4. Server simulation honors AST + combos + private code
    const sim = await simulatePromotionsServer(db, {
      branchId: 'branch-1',
      fulfillment: 'delivery',
      promoCode: 'SECRET25',
      baseDeliveryFee: 200,
      includeCombos: false,
      items: [{ lineId: 'i1', productId: 'prod-x', categoryId: 'cat-1', unitPrice: 1000, quantity: 1 }],
    });
    assert.equal(sim.discountAmount, 250);
    assert.ok(sim.appliedRules.some((r) => r.title.includes('секретный')));
  } finally {
    await closeDb();
    if (prevPgDir === undefined) delete process.env.RESTAVO_PG_DIR;
    else process.env.RESTAVO_PG_DIR = prevPgDir;
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
