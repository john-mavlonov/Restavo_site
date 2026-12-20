import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../app.ts';
import {
  closeDb,
  getAppSetting,
  getOrderById,
  initDb,
  listBranches,
  listCustomers,
  listOrders,
  listProducts,
  listPromotions,
  listTelegramNotifications,
  replaceProducts,
  replacePromotions,
  setAppSetting,
  updateOrderPaymentStatus,
} from '../db.ts';
import {
  expireStaleQuotesAndHolds,
  listCheckoutHoldsForOrder,
} from './checkoutPipeline.ts';
import type {
  CheckoutConfirmResponse,
  CheckoutPolicyConfig,
  CheckoutQuoteSnapshot,
  CheckoutQuoteStaleDiff,
  Order,
  OrderPaymentRecoveryResponse,
  OrderRevisionRecord,
  PromotionRule,
} from '../../types/domain.ts';

test('Chapter 09 (ARC-108, ARC-113, ARC-115): Unified Checkout Quote->Holds->Confirm, Concurrency, Stale Diff, Zero-Amount, Payment Recovery, Test Isolation & Manual Order Edits', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch09-'));
  const prevPgDir = process.env.RESTAVO_PG_DIR;
  const prevDbUrl = process.env.DATABASE_URL;
  process.env.RESTAVO_PG_DIR = tmpDir;
  delete process.env.DATABASE_URL;

  await closeDb();
  const db = await initDb();
  const { app } = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  t.after(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDb();
    if (prevPgDir !== undefined) process.env.RESTAVO_PG_DIR = prevPgDir;
    else delete process.env.RESTAVO_PG_DIR;
    if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // Setup initial SUPER_ADMIN
  const setupRes = await fetch(`${baseUrl}/api/v1/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'owner-ch09@restavo.ru',
      name: 'Владелец Checkout',
      password: 'StrongPassword#2026!',
    }),
  });
  assert.equal(setupRes.status, 201);
  const { token: adminToken } = (await setupRes.json()) as { token: string };
  const adminHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${adminToken}`,
  };

  await db.query("UPDATE branches SET open_time = '00:00', close_time = '23:59', status = 'open'");
  const branches = await listBranches(db);
  assert.ok(branches.length > 0);
  const branch = branches[0];

  const allProducts = await listProducts(db);
  const simpleProduct =
    allProducts.find((p) => p.inStock && (!p.modifierGroupIds || p.modifierGroupIds.length === 0)) ??
    allProducts[0];
  assert.ok(simpleProduct, 'Expected at least one seeded product');

  // Ensure deterministic product price = 500 and no required modifiers
  const cleanProducts = allProducts.map((p) =>
    p.id === simpleProduct.id
      ? {
          ...p,
          price: 500,
          inStock: true,
          modifierGroupIds: [],
          branchOverrides: [{ branchId: branch.id, inStock: true, price: 500 }],
        }
      : p,
  );
  await replaceProducts(db, cleanProducts);
  // Clear auto-promotions for deterministic subtotal/total arithmetic (Step 6 adds FREE100 explicitly)
  await replacePromotions(db, []);

  // -------------------------------------------------------------------------
  // 1. Checkout Policy GET / PUT & Public Exposure
  // -------------------------------------------------------------------------
  const policyPutRes = await fetch(`${baseUrl}/api/v1/admin/settings/checkout-policy`, {
    method: 'PUT',
    headers: adminHeaders,
    body: JSON.stringify({
      quoteTtlMinutes: 12,
      paymentHoldTtlMinutes: 18,
      consentThresholdRub: 100,
      allowPaymentSwitchWhilePending: true,
    }),
  });
  assert.equal(policyPutRes.status, 200);
  const { policy: updatedPolicy } = (await policyPutRes.json()) as { policy: CheckoutPolicyConfig };
  assert.equal(updatedPolicy.quoteTtlMinutes, 12);
  assert.equal(updatedPolicy.consentThresholdRub, 100);

  const pubPolicyRes = await fetch(`${baseUrl}/api/v1/public/checkout/policy`);
  assert.equal(pubPolicyRes.status, 200);
  const { policy: pubPolicy } = (await pubPolicyRes.json()) as { policy: CheckoutPolicyConfig };
  assert.equal(pubPolicy.quoteTtlMinutes, 12);
  assert.equal(pubPolicy.allowPaymentSwitchWhilePending, true);

  // -------------------------------------------------------------------------
  // 2. Quote -> Confirm: Missing Idempotency-Key returns 400
  // -------------------------------------------------------------------------
  const quoteRes = await fetch(`${baseUrl}/api/v1/public/quote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      branchId: branch.id,
      fulfillment: 'pickup',
      paymentMethod: 'online_tbank_sbp',
      customerPhone: '+7 (921) 555-09-01',
      items: [{ productId: simpleProduct.id, quantity: 2 }],
    }),
  });
  assert.equal(quoteRes.status, 201);
  const { quote } = (await quoteRes.json()) as { quote: CheckoutQuoteSnapshot };
  assert.ok(quote.quoteId.startsWith('qt-'));
  assert.equal(quote.subtotal, 1000);
  assert.equal(quote.total, 1000);
  assert.equal(quote.isZeroAmount, false);

  const noKeyRes = await fetch(`${baseUrl}/api/v1/public/checkout/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      quoteId: quote.quoteId,
      quoteHash: quote.quoteHash,
      customerName: 'Алексей Смирнов',
      customerPhone: '+7 (921) 555-09-01',
    }),
  });
  assert.equal(noKeyRes.status, 400);
  const noKeyBody = (await noKeyRes.json()) as { error?: { code?: string } };
  assert.equal(noKeyBody.error?.code, 'IDEMPOTENCY_KEY_REQUIRED');

  // -------------------------------------------------------------------------
  // 3. Concurrency & Idempotency (DoD #1):
  //    2 concurrent confirm requests with same Idempotency-Key => 1 order, 1 payment
  // -------------------------------------------------------------------------
  const sharedKey = 'ch09-concurrent-idem-key-001';
  const confirmPayload = JSON.stringify({
    quoteId: quote.quoteId,
    quoteHash: quote.quoteHash,
    customerName: 'Алексей Смирнов',
    customerPhone: '+7 (921) 555-09-01',
  });

  const [c1, c2] = await Promise.all([
    fetch(`${baseUrl}/api/v1/public/checkout/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': sharedKey,
      },
      body: confirmPayload,
    }),
    fetch(`${baseUrl}/api/v1/public/checkout/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': sharedKey,
      },
      body: confirmPayload,
    }),
  ]);

  assert.ok(c1.status === 201 || c1.status === 200, `Unexpected c1 status ${c1.status}`);
  assert.ok(c2.status === 201 || c2.status === 200, `Unexpected c2 status ${c2.status}`);
  const b1 = (await c1.json()) as CheckoutConfirmResponse;
  const b2 = (await c2.json()) as CheckoutConfirmResponse;
  assert.equal(b1.order.id, b2.order.id, 'Concurrent confirm must return the same order ID');
  assert.equal(b1.paymentSession?.id, b2.paymentSession?.id, 'Concurrent confirm must return the same payment session');
  assert.ok(b1.paymentSession?.id, 'Online payment should create a payment session');

  const ordersForQuote = (await listOrders(db)).filter((o) => o.quoteId === quote.quoteId);
  assert.equal(ordersForQuote.length, 1, 'Exactly 1 order must exist for this quote');
  const paymentsRes = await db.query<{ id: string; status: string }>(
    'SELECT id, status FROM payments WHERE order_id = $1',
    [b1.order.id],
  );
  assert.equal(paymentsRes.rows.length, 1, 'Exactly 1 payment record must exist for this order');

  // -------------------------------------------------------------------------
  // 4. Payment Session Recovery & Safe Payment Method Switch (ARC-113)
  // -------------------------------------------------------------------------
  const badPhoneRecRes = await fetch(
    `${baseUrl}/api/v1/public/orders/${encodeURIComponent(b1.order.orderNumber)}/payment-session?phoneLast4=9999`,
  );
  assert.equal(badPhoneRecRes.status, 403);

  const recRes = await fetch(
    `${baseUrl}/api/v1/public/orders/${encodeURIComponent(b1.order.orderNumber)}/payment-session?phoneLast4=0901`,
  );
  assert.equal(recRes.status, 200);
  const recData = (await recRes.json()) as OrderPaymentRecoveryResponse;
  assert.equal(recData.orderNumber, b1.order.orderNumber);
  assert.equal(recData.paymentSession?.id, b1.paymentSession?.id);
  assert.ok(recData.allowedPaymentMethods.includes('cash'));

  const switchRes = await fetch(
    `${baseUrl}/api/v1/public/orders/${encodeURIComponent(b1.order.orderNumber)}/payment-method`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phoneLast4: '0901',
        paymentMethod: 'cash',
      }),
    },
  );
  assert.equal(switchRes.status, 200);
  const switched = (await switchRes.json()) as {
    order: { paymentMethod: string; paymentStatus: string };
    paymentSession: unknown;
  };
  assert.equal(switched.order.paymentMethod, 'cash');
  assert.equal(switched.paymentSession, null);

  const switchedPaymentsRes = await db.query<{ id: string; status: string }>(
    'SELECT id, status FROM payments WHERE order_id = $1',
    [b1.order.id],
  );
  assert.equal(
    switchedPaymentsRes.rows[0]?.status,
    'cancelled',
    'Old pending online payment must be cancelled on method switch',
  );
  const reloadedSwitchedOrder = await getOrderById(db, b1.order.id);
  assert.equal(reloadedSwitchedOrder?.paymentMethod, 'cash');

  // -------------------------------------------------------------------------
  // 5. Stale Quote Detection (DoD #2): Price change AND Stop-list change -> 409 QUOTE_STALE
  // -------------------------------------------------------------------------
  const quoteForStaleRes = await fetch(`${baseUrl}/api/v1/public/quote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      branchId: branch.id,
      fulfillment: 'pickup',
      paymentMethod: 'cash',
      customerPhone: '+7 (921) 555-09-02',
      items: [{ productId: simpleProduct.id, quantity: 1 }],
    }),
  });
  assert.equal(quoteForStaleRes.status, 201);
  const { quote: staleQuote } = (await quoteForStaleRes.json()) as { quote: CheckoutQuoteSnapshot };
  assert.equal(staleQuote.total, 500);

  // Mutate product price 500 -> 650 before confirm
  await replaceProducts(
    db,
    cleanProducts.map((p) =>
      p.id === simpleProduct.id
        ? {
            ...p,
            price: 650,
            branchOverrides: [{ branchId: branch.id, inStock: true, price: 650 }],
          }
        : p,
    ),
  );

  const staleConfirmRes = await fetch(`${baseUrl}/api/v1/public/checkout/confirm`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': 'ch09-stale-price-key',
    },
    body: JSON.stringify({
      quoteId: staleQuote.quoteId,
      quoteHash: staleQuote.quoteHash,
      customerName: 'Мария Иванова',
      customerPhone: '+7 (921) 555-09-02',
    }),
  });
  assert.equal(staleConfirmRes.status, 409);
  const staleBody = (await staleConfirmRes.json()) as {
    error?: {
      code?: string;
      context?: {
        diff?: CheckoutQuoteStaleDiff;
        freshQuote?: CheckoutQuoteSnapshot;
      };
    };
  };
  assert.equal(staleBody.error?.code, 'QUOTE_STALE');
  assert.equal(staleBody.error?.context?.diff?.previousTotal, 500);
  assert.equal(staleBody.error?.context?.diff?.currentTotal, 650);
  assert.equal(staleBody.error?.context?.diff?.priceDeltaRub, 150);
  assert.ok((staleBody.error?.context?.diff?.itemDiffs.length ?? 0) > 0);
  assert.equal(staleBody.error?.context?.freshQuote?.total, 650);

  // Put product in stop-list -> 409 QUOTE_STALE or 422 stop-list rejection
  await replaceProducts(
    db,
    cleanProducts.map((p) =>
      p.id === simpleProduct.id
        ? {
            ...p,
            price: 500,
            inStock: false,
            branchOverrides: [{ branchId: branch.id, inStock: false, price: 500 }],
          }
        : p,
    ),
  );

  const stopListConfirmRes = await fetch(`${baseUrl}/api/v1/public/checkout/confirm`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': 'ch09-stale-stoplist-key',
    },
    body: JSON.stringify({
      quoteId: staleQuote.quoteId,
      quoteHash: staleQuote.quoteHash,
      customerName: 'Мария Иванова',
      customerPhone: '+7 (921) 555-09-02',
    }),
  });
  assert.equal(stopListConfirmRes.status, 409);
  const stopListBody = (await stopListConfirmRes.json()) as {
    error?: { code?: string };
  };
  assert.equal(stopListBody.error?.code, 'QUOTE_STALE');

  // Restore product availability & price = 500
  await replaceProducts(db, cleanProducts);

  // -------------------------------------------------------------------------
  // 6. Zero-Amount Checkout (ARC-113): 100% covered by promo -> auto-paid, no payment gateway
  // -------------------------------------------------------------------------
  const currentBrand = await getAppSetting<Record<string, unknown>>(db, 'brand_settings', {});
  await setAppSetting(db, 'brand_settings', { ...currentBrand, maxDiscountCapPercent: 100 });
  const existingPromos = await listPromotions(db);
  const freePromo: PromotionRule = {
    id: 'promo-ch09-free100',
    title: 'Полная компенсация (тест)',
    mechanic: 'fixed_discount',
    active: true,
    value: 5000,
    code: 'FREE100',
    fulfillment: 'all',
    branchIds: [],
    categoryIds: [],
    minSubtotal: 0,
    rfmSegments: [],
    daysOfWeek: [],
    stacking: 'stackable',
    priority: 100,
    usageCount: 0,
    revenueAttributed: 0,
  };
  await replacePromotions(db, [...existingPromos, freePromo]);

  const zeroQuoteRes = await fetch(`${baseUrl}/api/v1/public/quote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      branchId: branch.id,
      fulfillment: 'pickup',
      paymentMethod: 'online_tbank_sbp',
      promoCode: 'FREE100',
      customerPhone: '+7 (921) 555-09-03',
      items: [{ productId: simpleProduct.id, quantity: 1 }],
    }),
  });
  assert.equal(zeroQuoteRes.status, 201);
  const { quote: zeroQuote } = (await zeroQuoteRes.json()) as { quote: CheckoutQuoteSnapshot };
  assert.equal(zeroQuote.total, 0);
  assert.equal(zeroQuote.isZeroAmount, true);

  const zeroConfirmRes = await fetch(`${baseUrl}/api/v1/public/checkout/confirm`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': 'ch09-zero-amount-key',
    },
    body: JSON.stringify({
      quoteId: zeroQuote.quoteId,
      quoteHash: zeroQuote.quoteHash,
      customerName: 'Дмитрий Ноль',
      customerPhone: '+7 (921) 555-09-03',
    }),
  });
  assert.equal(zeroConfirmRes.status, 201);
  const zeroConfirmed = (await zeroConfirmRes.json()) as CheckoutConfirmResponse;
  assert.equal(zeroConfirmed.isZeroAmount, true);
  assert.equal(zeroConfirmed.order.total, 0);
  assert.equal(zeroConfirmed.order.paymentStatus, 'paid');
  assert.equal(zeroConfirmed.paymentSession, null);

  const zeroHolds = await listCheckoutHoldsForOrder(db, zeroConfirmed.order.id);
  assert.ok(zeroHolds.length >= 1, 'Promo hold must be created for promo order');
  assert.ok(zeroHolds.every((h) => h.status === 'captured'), 'Zero-amount holds must be immediately captured');

  // -------------------------------------------------------------------------
  // 7. Hold & Quote TTL Expiry Engine
  // -------------------------------------------------------------------------
  const expQuoteRes = await fetch(`${baseUrl}/api/v1/public/quote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      branchId: branch.id,
      fulfillment: 'pickup',
      paymentMethod: 'cash',
      items: [{ productId: simpleProduct.id, quantity: 1 }],
    }),
  });
  assert.equal(expQuoteRes.status, 201);
  const { quote: expQuote } = (await expQuoteRes.json()) as { quote: CheckoutQuoteSnapshot };
  await db.query('UPDATE checkout_quotes SET expires_at_ms = $1 WHERE id = $2', [
    Date.now() - 60_000,
    expQuote.quoteId,
  ]);
  const expResult = await expireStaleQuotesAndHolds(db, Date.now());
  assert.ok(expResult.expiredQuotes >= 1, 'Expired quote must be marked expired');

  const expiredConfirmRes = await fetch(`${baseUrl}/api/v1/public/checkout/confirm`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': 'ch09-expired-quote-key',
    },
    body: JSON.stringify({
      quoteId: expQuote.quoteId,
      quoteHash: expQuote.quoteHash,
      customerName: 'Просроченный Клиент',
      customerPhone: '+7 (921) 555-09-04',
    }),
  });
  assert.equal(expiredConfirmRes.status, 409);
  const expErr = (await expiredConfirmRes.json()) as { error?: { code?: string } };
  assert.equal(expErr.error?.code, 'QUOTE_EXPIRED');

  // -------------------------------------------------------------------------
  // 8. Strict Test Order Isolation (DoD #3 / ARC-108):
  //    Zero revenue/KPI pollution, zero customer CRM mutation, zero Telegram dispatch, CSV omitted by default
  // -------------------------------------------------------------------------
  const analyticsBeforeRes = await fetch(`${baseUrl}/api/v1/admin/analytics/summary`, {
    headers: adminHeaders,
  });
  assert.equal(analyticsBeforeRes.status, 200);
  const analyticsBefore = (await analyticsBeforeRes.json()) as {
    totalRevenue: number;
    totalOrders: number;
  };
  const customersBefore = await listCustomers(db);

  const testOrderRes = await fetch(`${baseUrl}/api/v1/admin/orders/test`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      branchId: branch.id,
      customerName: 'Тест Предпросмотра',
      customerPhone: '+7 (999) 000-99-88',
      fulfillment: 'pickup',
    }),
  });
  assert.equal(testOrderRes.status, 201);
  const { order: testOrder, isolated } = (await testOrderRes.json()) as {
    order: Order;
    isolated: boolean;
  };
  assert.equal(isolated, true);
  assert.equal(testOrder.isTest, true);
  assert.ok(testOrder.orderNumber.startsWith('TEST-'), `Expected TEST- prefix, got ${testOrder.orderNumber}`);
  assert.equal(testOrder.sourceChannel, 'sandbox_preview');

  const tgNotifs = await listTelegramNotifications(db);
  assert.equal(
    tgNotifs.filter((n) => n.orderId === testOrder.id).length,
    0,
    'Test orders must never dispatch Telegram notifications',
  );

  const customersAfter = await listCustomers(db);
  assert.equal(customersAfter.length, customersBefore.length, 'Test orders must not create production customers');

  const analyticsAfterRes = await fetch(`${baseUrl}/api/v1/admin/analytics/summary`, {
    headers: adminHeaders,
  });
  assert.equal(analyticsAfterRes.status, 200);
  const analyticsAfter = (await analyticsAfterRes.json()) as {
    totalRevenue: number;
    totalOrders: number;
  };
  assert.equal(analyticsAfter.totalRevenue, analyticsBefore.totalRevenue, 'Test order must not change analytics revenue');
  assert.equal(analyticsAfter.totalOrders, analyticsBefore.totalOrders, 'Test order must not change analytics orders count');

  const csvDefaultRes = await fetch(`${baseUrl}/api/v1/admin/export/orders.csv`, {
    headers: adminHeaders,
  });
  assert.equal(csvDefaultRes.status, 200);
  const csvDefaultText = await csvDefaultRes.text();
  assert.ok(!csvDefaultText.includes(testOrder.orderNumber), 'Default CSV export must exclude test orders');

  const csvIncludeRes = await fetch(`${baseUrl}/api/v1/admin/export/orders.csv?includeTest=true`, {
    headers: adminHeaders,
  });
  assert.equal(csvIncludeRes.status, 200);
  const csvIncludeText = await csvIncludeRes.text();
  assert.ok(csvIncludeText.includes(testOrder.orderNumber), 'CSV export with includeTest=true must include test orders');

  // -------------------------------------------------------------------------
  // 9. Manual Operator Order Creation & Revisioned Editing (ARC-108)
  // -------------------------------------------------------------------------
  const manualRes = await fetch(`${baseUrl}/api/v1/admin/orders/manual`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      branchId: branch.id,
      customerName: 'Елена Операторская',
      customerPhone: '+7 (921) 555-09-55',
      fulfillment: 'pickup',
      paymentMethod: 'cash',
      items: [{ productId: simpleProduct.id, quantity: 2 }],
    }),
  });
  assert.equal(manualRes.status, 201);
  const manualCreated = (await manualRes.json()) as CheckoutConfirmResponse;
  assert.equal(manualCreated.order.sourceChannel, 'manual_operator');
  assert.equal(manualCreated.order.isTest, false);
  assert.equal(manualCreated.order.total, 1000);
  assert.ok(manualCreated.order.quoteId);

  const reloadedManual = await getOrderById(db, manualCreated.order.id);
  assert.ok(reloadedManual);

  // Edit order composition: 2 -> 3 units (+500 RUB >= consent threshold 100)
  const editUpRes = await fetch(`${baseUrl}/api/v1/admin/orders/${manualCreated.order.id}/edit`, {
    method: 'PATCH',
    headers: adminHeaders,
    body: JSON.stringify({
      expectedRevision: reloadedManual.revision ?? 1,
      reason: 'Гость попросил добавить порцию по телефону',
      pricePolicy: 'recalculate_current',
      items: [{ productId: simpleProduct.id, quantity: 3 }],
    }),
  });
  assert.equal(editUpRes.status, 200);
  const editUpData = (await editUpRes.json()) as {
    order: Order;
    revisionRecord: OrderRevisionRecord;
  };
  assert.equal(editUpData.order.total, 1500);
  assert.equal(editUpData.order.customerConsentRequired, true);
  assert.equal(editUpData.revisionRecord.deltaRub, 500);
  assert.equal(editUpData.revisionRecord.adjustmentType, 'none');

  // Mark order paid and reduce composition: 3 -> 2 (-500 RUB) => partial_refund_required
  const paidOrder = await updateOrderPaymentStatus(
    db,
    manualCreated.order.id,
    'paid',
    'Владелец Checkout',
    'Тестовая оплата перед коррекцией',
  );
  assert.ok(paidOrder);

  const editDownRes = await fetch(`${baseUrl}/api/v1/admin/orders/${manualCreated.order.id}/edit`, {
    method: 'PATCH',
    headers: adminHeaders,
    body: JSON.stringify({
      expectedRevision: paidOrder.revision ?? 2,
      reason: 'Снятие одной позиции с оплаченного заказа',
      pricePolicy: 'keep_original_unit_prices',
      items: [{ productId: simpleProduct.id, quantity: 2 }],
    }),
  });
  assert.equal(editDownRes.status, 200);
  const editDownData = (await editDownRes.json()) as {
    order: Order;
    revisionRecord: OrderRevisionRecord;
  };
  assert.equal(editDownData.order.total, 1000);
  assert.equal(editDownData.revisionRecord.deltaRub, -500);
  assert.equal(editDownData.revisionRecord.adjustmentType, 'partial_refund_required');

  const revListRes = await fetch(`${baseUrl}/api/v1/admin/orders/${manualCreated.order.id}/revisions`, {
    headers: adminHeaders,
  });
  assert.equal(revListRes.status, 200);
  const revListData = (await revListRes.json()) as { revisions: OrderRevisionRecord[] };
  assert.equal(revListData.revisions.length, 2);

  // -------------------------------------------------------------------------
  // 10. Legacy POST /api/v1/public/orders delegates to unified pipeline (DoD #4)
  // -------------------------------------------------------------------------
  const legacyRes = await fetch(`${baseUrl}/api/v1/public/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      branchId: branch.id,
      customerName: 'Легаси Гость',
      customerPhone: '+7 (921) 555-09-77',
      fulfillment: 'pickup',
      paymentMethod: 'cash',
      items: [{ productId: simpleProduct.id, quantity: 1 }],
    }),
  });
  assert.equal(legacyRes.status, 201);
  const legacyBody = (await legacyRes.json()) as CheckoutConfirmResponse;
  assert.ok(
    legacyBody.order.quoteId?.startsWith('qt-'),
    'Legacy /public/orders must flow through unified quote pipeline',
  );
  assert.equal(legacyBody.order.total, 500);
});
