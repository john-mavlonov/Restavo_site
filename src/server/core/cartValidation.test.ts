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
  getOrderById,
  initDb,
  listBranches,
  listCategories,
  listModifierGroups,
  listProducts,
  replaceCategories,
  replaceModifierGroups,
  replaceProducts,
} from '../db.ts';
import type {
  CartCheckoutPolicy,
  CartRevalidateResponse,
  ModifierGroup,
  Order,
  RepeatOrderResponse,
} from '../../types/domain.ts';

test('Chapter 08 (ARC-082..ARC-090): Strict Server Modifier Validation (E07), Inheritance, Cart Revalidation, Repeat Order & Policy', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch08-'));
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

  // Setup initial SUPER_ADMIN for admin settings/modifiers endpoints
  const setupRes = await fetch(`${baseUrl}/api/v1/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'owner-ch08@restavo.ru',
      name: 'Владелец Меню',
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

  const categories = await listCategories(db);
  const products = await listProducts(db);
  const existingGroups = await listModifierGroups(db);
  assert.ok(categories.length > 0 && products.length > 0);

  // Configure dedicated Chapter 08 modifier groups:
  // 1) Category-inherited single_required group with override prices
  // 2) Product-attached quantity group with maxQty=2
  // 3) Product-attached second override group to verify double-override rejection
  const catReqGroup: ModifierGroup = {
    id: 'mg-ch08-cat-size',
    name: 'Размер порции (категория)',
    type: 'single_required',
    minSelect: 1,
    maxSelect: 1,
    options: [
      { id: 'opt-ch08-std', name: 'Стандарт', priceMode: 'override', priceValue: 700, inStock: true, isDefault: true },
      { id: 'opt-ch08-xl', name: 'Большая XL', priceMode: 'override', priceValue: 950, inStock: true },
    ],
  };

  const qtySauceGroup: ModifierGroup = {
    id: 'mg-ch08-sauce',
    name: 'Доп. соус (maxQty=2)',
    type: 'quantity',
    minSelect: 0,
    maxSelect: 4,
    options: [
      { id: 'opt-ch08-soy', name: 'Соевый соус', priceMode: 'delta', priceValue: 50, inStock: true, maxQty: 2 },
      { id: 'opt-ch08-spicy', name: 'Спайси соус', priceMode: 'delta', priceValue: 65, inStock: true, maxQty: 2 },
    ],
  };

  const secondOverrideGroup: ModifierGroup = {
    id: 'mg-ch08-alt-base',
    name: 'Альтернативная база',
    type: 'single_optional',
    minSelect: 0,
    maxSelect: 1,
    options: [
      { id: 'opt-ch08-gold', name: 'Премиум-база', priceMode: 'override', priceValue: 1200, inStock: true },
    ],
  };

  await replaceModifierGroups(db, [...existingGroups, catReqGroup, qtySauceGroup, secondOverrideGroup]);

  const targetProduct = products[0];
  const targetCategory = categories.find((c) => c.id === targetProduct.categoryId) ?? categories[0];

  await replaceCategories(
    db,
    categories.map((c) =>
      c.id === targetCategory.id
        ? { ...c, groupModifierIds: [catReqGroup.id] }
        : c,
    ),
  );
  await replaceProducts(
    db,
    products.map((p) =>
      p.id === targetProduct.id
        ? {
            ...p,
            inStock: true,
            branchOverrides: [{ branchId: branch.id, inStock: true }],
            modifierGroupIds: [qtySauceGroup.id, secondOverrideGroup.id],
          }
        : p,
    ),
  );

  // -------------------------------------------------------------------------
  // 1. Audit E07 — Unknown optionId rejected with 422
  // -------------------------------------------------------------------------
  const baseOrderPayload = {
    branchId: branch.id,
    customerName: 'Иван Петров',
    customerPhone: '+7 (921) 555-08-01',
    fulfillment: 'pickup' as const,
    paymentMethod: 'cash' as const,
  };

  const unknownOptRes = await fetch(`${baseUrl}/api/v1/public/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...baseOrderPayload,
      items: [
        {
          productId: targetProduct.id,
          quantity: 1,
          selections: {
            [catReqGroup.id]: { 'opt-ch08-std': 1 },
            [qtySauceGroup.id]: { 'opt-unknown-999': 1 },
          },
        },
      ],
    }),
  });
  assert.equal(unknownOptRes.status, 422, 'Unknown optionId must be rejected with 422');

  // -------------------------------------------------------------------------
  // 2. Audit E07 — qty=99 when maxQty=2 rejected with 422 (no silent clamping)
  // -------------------------------------------------------------------------
  const overMaxRes = await fetch(`${baseUrl}/api/v1/public/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...baseOrderPayload,
      items: [
        {
          productId: targetProduct.id,
          quantity: 1,
          selections: {
            [catReqGroup.id]: { 'opt-ch08-std': 1 },
            [qtySauceGroup.id]: { 'opt-ch08-soy': 99 },
          },
        },
      ],
    }),
  });
  assert.equal(overMaxRes.status, 422, 'qty=99 with maxQty=2 must be rejected with 422');

  // -------------------------------------------------------------------------
  // 3. Audit E07 — Two simultaneous base overrides rejected with 422
  // -------------------------------------------------------------------------
  const doubleOverrideRes = await fetch(`${baseUrl}/api/v1/public/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...baseOrderPayload,
      items: [
        {
          productId: targetProduct.id,
          quantity: 1,
          selections: {
            [catReqGroup.id]: { 'opt-ch08-xl': 1 },
            [secondOverrideGroup.id]: { 'opt-ch08-gold': 1 },
          },
        },
      ],
    }),
  });
  assert.equal(doubleOverrideRes.status, 422, 'Two base overrides must be rejected with 422');

  // -------------------------------------------------------------------------
  // 4. ARC-082 — Category-inherited required group enforced on server
  // -------------------------------------------------------------------------
  const missingCatReqRes = await fetch(`${baseUrl}/api/v1/public/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...baseOrderPayload,
      items: [
        {
          productId: targetProduct.id,
          quantity: 1,
          selections: { [qtySauceGroup.id]: { 'opt-ch08-soy': 1 } },
        },
      ],
    }),
  });
  assert.equal(missingCatReqRes.status, 422, 'Category-inherited required group must be enforced on server');

  // Valid order with category-inherited XL (950₽) + 2x soy (100₽) = 1050₽
  const validOrderRes = await fetch(`${baseUrl}/api/v1/public/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...baseOrderPayload,
      items: [
        {
          productId: targetProduct.id,
          quantity: 1,
          selections: {
            [catReqGroup.id]: { 'opt-ch08-xl': 1 },
            [qtySauceGroup.id]: { 'opt-ch08-soy': 2 },
          },
        },
      ],
    }),
  });
  assert.equal(validOrderRes.status, 201);
  const { order: createdOrder } = (await validOrderRes.json()) as { order: Order };
  const persistedOrder = await getOrderById(db, createdOrder.id);
  assert.ok(persistedOrder, 'Created order must be persisted in PostgreSQL');
  assert.equal(persistedOrder.items[0].unitPrice, 1050);
  assert.deepEqual(persistedOrder.items[0].selectionsSnapshot, {
    [catReqGroup.id]: { 'opt-ch08-xl': 1 },
    [qtySauceGroup.id]: { 'opt-ch08-soy': 2 },
  });

  // -------------------------------------------------------------------------
  // 5. ARC-090 — Cart Revalidation detects price drift & requires confirmation
  // -------------------------------------------------------------------------
  const revalPriceRes = await fetch(`${baseUrl}/api/v1/public/cart/revalidate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      branchId: branch.id,
      fulfillment: 'pickup',
      items: [
        {
          productId: targetProduct.id,
          quantity: 1,
          expectedUnitPrice: 800, // actual is 1050 -> +250₽ (>30₽ threshold)
          selections: {
            [catReqGroup.id]: { 'opt-ch08-xl': 1 },
            [qtySauceGroup.id]: { 'opt-ch08-soy': 2 },
          },
        },
      ],
    }),
  });
  assert.equal(revalPriceRes.status, 200);
  const revalPrice = (await revalPriceRes.json()) as CartRevalidateResponse;
  assert.equal(revalPrice.hasBlockingIssues, false);
  assert.equal(revalPrice.requiresPriceConfirmation, true);
  assert.equal(revalPrice.items[0].status, 'price_changed');
  assert.equal(revalPrice.items[0].currentUnitPrice, 1050);
  assert.equal(revalPrice.items[0].priceDeltaRub, 250);

  // -------------------------------------------------------------------------
  // 6. ARC-089 — Repeat Order restores exact modifiers & flags stopped option
  // -------------------------------------------------------------------------
  const repeatOkRes = await fetch(`${baseUrl}/api/v1/public/cart/repeat-order`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderId: createdOrder.id,
      branchId: branch.id,
    }),
  });
  assert.equal(repeatOkRes.status, 200);
  const repeatOk = (await repeatOkRes.json()) as RepeatOrderResponse;
  assert.equal(repeatOk.restoredItems.length, 1);
  assert.deepEqual(repeatOk.restoredItems[0].selections, {
    [catReqGroup.id]: { 'opt-ch08-xl': 1 },
    [qtySauceGroup.id]: { 'opt-ch08-soy': 2 },
  });
  assert.equal(repeatOk.restoredItems[0].unitPrice, 1050);

  // Put soy sauce into stop-list -> revalidate & repeat-order must report conflict (no silent substitution!)
  await replaceModifierGroups(db, [
    ...existingGroups,
    catReqGroup,
    {
      ...qtySauceGroup,
      options: qtySauceGroup.options.map((o) =>
        o.id === 'opt-ch08-soy' ? { ...o, inStock: false } : o,
      ),
    },
    secondOverrideGroup,
  ]);

  const revalStoppedRes = await fetch(`${baseUrl}/api/v1/public/cart/revalidate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      branchId: branch.id,
      fulfillment: 'pickup',
      items: [
        {
          productId: targetProduct.id,
          quantity: 1,
          expectedUnitPrice: 1050,
          selections: {
            [catReqGroup.id]: { 'opt-ch08-xl': 1 },
            [qtySauceGroup.id]: { 'opt-ch08-soy': 2 },
          },
        },
      ],
    }),
  });
  assert.equal(revalStoppedRes.status, 200);
  const revalStopped = (await revalStoppedRes.json()) as CartRevalidateResponse;
  assert.equal(revalStopped.hasBlockingIssues, true);
  assert.equal(revalStopped.items[0].status, 'option_stopped');

  const repeatConflictRes = await fetch(`${baseUrl}/api/v1/public/cart/repeat-order`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderId: createdOrder.id,
      branchId: branch.id,
    }),
  });
  assert.equal(repeatConflictRes.status, 200);
  const repeatConflict = (await repeatConflictRes.json()) as RepeatOrderResponse;
  assert.equal(repeatConflict.requiresConfirmation, true);
  assert.equal(repeatConflict.restoredItems.length, 0);
  assert.ok(repeatConflict.conflicts.some((c) => c.code === 'OPTION_STOPPED' && c.blocking));

  // Switch cart policy to drop_unavailable_option via admin API -> repeat-order drops stopped optional sauce with explicit notice
  const policyPutRes = await fetch(`${baseUrl}/api/v1/admin/settings/cart-policy`, {
    method: 'PUT',
    headers: adminHeaders,
    body: JSON.stringify({
      priceChangeConfirmThresholdPercent: 10,
      priceChangeConfirmThresholdRub: 50,
      repeatOrderUnavailablePolicy: 'drop_unavailable_option',
      allergenWarningText: 'Тестовое предупреждение об аллергенах RESTAVO.',
    }),
  });
  assert.equal(policyPutRes.status, 200);
  const policySaved = (await policyPutRes.json()) as { ok: boolean; policy: CartCheckoutPolicy };
  assert.equal(policySaved.policy.repeatOrderUnavailablePolicy, 'drop_unavailable_option');

  const repeatDroppedRes = await fetch(`${baseUrl}/api/v1/public/cart/repeat-order`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderId: createdOrder.id,
      branchId: branch.id,
    }),
  });
  assert.equal(repeatDroppedRes.status, 200);
  const repeatDropped = (await repeatDroppedRes.json()) as RepeatOrderResponse;
  assert.equal(repeatDropped.restoredItems.length, 1);
  assert.equal(repeatDropped.restoredItems[0].unitPrice, 950);
  assert.ok(repeatDropped.conflicts.some((c) => c.code === 'OPTION_DROPPED'));

  // -------------------------------------------------------------------------
  // 7. ARC-083 — PUT /api/admin/modifiers rejects impossible config with 422
  // -------------------------------------------------------------------------
  const badModRes = await fetch(`${baseUrl}/api/admin/modifiers`, {
    method: 'PUT',
    headers: adminHeaders,
    body: JSON.stringify({
      modifierGroups: [
        {
          id: 'mg-impossible',
          name: 'Невозможная группа',
          type: 'multi',
          minSelect: 5,
          maxSelect: 2,
          options: [{ id: 'o1', name: 'Опция', priceMode: 'delta', priceValue: 10, inStock: true }],
        },
      ],
    }),
  });
  assert.equal(badModRes.status, 422, 'Impossible modifier group config must be rejected with 422');
});
