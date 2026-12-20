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
  initDb,
  listBranches,
  listCategories,
  listProducts,
  replaceBranches,
  replaceProducts,
} from '../db.ts';
import type {
  BranchStockLimitRecord,
  CashShiftMovementRecord,
  CashShiftRecord,
  KdsBoardResponse,
  KitchenStationRecord,
  OrderKdsItemRecord,
} from '../../types/domain.ts';

test('Chapter 22 (ARC-121..ARC-125): Multi-Station KDS & Prep Telemetry, Portion Stock Limits & Timed Stop-List Auto-Restore, and Branch Cash Shifts (X/Z-Reports)', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch22-'));
  const prevPgDir = process.env.RESTAVO_PG_DIR;
  const prevDbUrl = process.env.DATABASE_URL;
  process.env.RESTAVO_PG_DIR = tmpDir;
  delete process.env.DATABASE_URL;

  let server: http.Server | null = null;
  t.after(async () => {
    server?.closeAllConnections?.();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    await closeDb();
    if (prevPgDir === undefined) delete process.env.RESTAVO_PG_DIR;
    else process.env.RESTAVO_PG_DIR = prevPgDir;
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  await closeDb();
  const db = await initDb();

  // Ensure at least two open 24/7 branches and clean test products
  const branches = await listBranches(db);
  assert.ok(branches.length >= 2, 'Expected at least 2 seeded branches for RBAC isolation tests');
  const branchA = {
    ...branches[0],
    status: 'open' as const,
    openTime: '00:00',
    closeTime: '23:59',
    acceptingOrders: true,
  };
  const branchB = {
    ...branches[1],
    status: 'open' as const,
    openTime: '00:00',
    closeTime: '23:59',
    acceptingOrders: true,
  };
  await replaceBranches(db, [branchA, branchB, ...branches.slice(2)]);

  const categories = await listCategories(db);
  assert.ok(categories.length > 0);
  const products = await listProducts(db);
  assert.ok(products.length >= 2);
  const prod1 = {
    ...products[0],
    price: 800,
    inStock: true,
    hidden: false,
    variants: [],
    modifierGroupIds: [],
    modifierOverrides: [],
    branchOverrides: [
      { branchId: branchA.id, inStock: true, localPrice: 800 },
      { branchId: branchB.id, inStock: true, localPrice: 800 },
    ],
  };
  const prod2 = {
    ...products[1],
    price: 450,
    inStock: true,
    hidden: false,
    variants: [],
    modifierGroupIds: [],
    modifierOverrides: [],
    branchOverrides: [
      { branchId: branchA.id, inStock: true, localPrice: 450 },
      { branchId: branchB.id, inStock: true, localPrice: 450 },
    ],
  };
  await replaceProducts(db, [prod1, prod2, ...products.slice(2)]);

  const { app } = createApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  // Bootstrap Super Admin
  const setupRes = await fetch(`${baseUrl}/api/v1/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Super Admin Ch22',
      email: 'admin-ch22@restavo.local',
      password: 'Ch22StrongPassword!99',
    }),
  });
  assert.equal(setupRes.status, 201);
  const { token: adminToken } = (await setupRes.json()) as { token: string };
  const adminHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${adminToken}`,
  };

  // Create Branch Manager scoped strictly to branchA
  const mgrCreateRes = await fetch(`${baseUrl}/api/v1/admin/team/users`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      name: 'Менеджер Филиала А',
      email: 'mgr-a-ch22@restavo.local',
      password: 'BranchMgrPassword!22',
      role: 'BRANCH_MANAGER',
      branchIds: [branchA.id],
    }),
  });
  assert.equal(mgrCreateRes.status, 201);

  const mgrLoginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'mgr-a-ch22@restavo.local',
      password: 'BranchMgrPassword!22',
    }),
  });
  assert.equal(mgrLoginRes.status, 200);
  const { token: mgrToken } = (await mgrLoginRes.json()) as { token: string };
  const mgrHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${mgrToken}`,
  };

  // =========================================================================
  // ARC-121: MULTI-STATION KDS, ITEM BUMPS, PREP TELEMETRY & RBAC
  // =========================================================================

  // Default stations auto-seed
  const defaultStRes = await fetch(`${baseUrl}/api/v1/admin/kds/stations`, { headers: adminHeaders });
  assert.equal(defaultStRes.status, 200);
  const defaultStBody = (await defaultStRes.json()) as { stations: KitchenStationRecord[] };
  assert.ok(defaultStBody.stations.length >= 3, 'Expected default cold/hot/bar stations');

  // Branch-scoped manager cannot create a global station (branchId: null) or station for branchB
  const mgrGlobalStationDenied = await fetch(`${baseUrl}/api/v1/admin/kds/stations`, {
    method: 'POST',
    headers: mgrHeaders,
    body: JSON.stringify({ name: 'Глобальный цех', branchId: null, categoryIds: [prod1.categoryId] }),
  });
  assert.equal(mgrGlobalStationDenied.status, 403);

  const mgrOtherBranchStationDenied = await fetch(`${baseUrl}/api/v1/admin/kds/stations`, {
    method: 'POST',
    headers: mgrHeaders,
    body: JSON.stringify({ name: 'Чужой цех', branchId: branchB.id, categoryIds: [prod1.categoryId] }),
  });
  assert.equal(mgrOtherBranchStationDenied.status, 403);

  // Branch-scoped manager cannot delete a global station
  const mgrDeleteGlobalDenied = await fetch(
    `${baseUrl}/api/v1/admin/kds/stations/${defaultStBody.stations[0].id}`,
    { method: 'DELETE', headers: mgrHeaders },
  );
  assert.equal(mgrDeleteGlobalDenied.status, 403);

  // Create custom branch-specific station for branchA routing prod1.categoryId
  const customStRes = await fetch(`${baseUrl}/api/v1/admin/kds/stations`, {
    method: 'POST',
    headers: mgrHeaders,
    body: JSON.stringify({
      name: 'Вок-станция А',
      code: 'WOK_A',
      branchId: branchA.id,
      categoryIds: [prod1.categoryId],
      targetPrepMinutes: 9,
      displayOrder: 0,
    }),
  });
  assert.equal(customStRes.status, 201);
  const { station: customStation } = (await customStRes.json()) as { station: KitchenStationRecord };
  assert.equal(customStation.code, 'WOK_A');

  // Patch station targetPrepMinutes
  const patchStRes = await fetch(`${baseUrl}/api/v1/admin/kds/stations/${customStation.id}`, {
    method: 'PATCH',
    headers: mgrHeaders,
    body: JSON.stringify({ targetPrepMinutes: 8 }),
  });
  assert.equal(patchStRes.status, 200);
  const patchedSt = (await patchStRes.json()) as { station: KitchenStationRecord };
  assert.equal(patchedSt.station.targetPrepMinutes, 8);

  // =========================================================================
  // ARC-122: PORTION STOCK LIMITS, AUTO-STOP, CANCEL RESTORE & TIMED SWEEP
  // =========================================================================

  // Branch manager denied updating stock limit for branchB
  const stockScopeDenied = await fetch(`${baseUrl}/api/v1/admin/kds/stock-limits`, {
    method: 'PUT',
    headers: mgrHeaders,
    body: JSON.stringify({
      branchId: branchB.id,
      productId: prod1.id,
      remainingQty: 5,
    }),
  });
  assert.equal(stockScopeDenied.status, 403);

  // Set portion limit = 2 for prod1 in branchA
  const setLimitRes = await fetch(`${baseUrl}/api/v1/admin/kds/stock-limits`, {
    method: 'PUT',
    headers: mgrHeaders,
    body: JSON.stringify({
      branchId: branchA.id,
      productId: prod1.id,
      remainingQty: 2,
      lowStockThreshold: 2,
    }),
  });
  assert.equal(setLimitRes.status, 200);
  const setLimitBody = (await setLimitRes.json()) as { limit: BranchStockLimitRecord };
  assert.equal(setLimitBody.limit.remainingQty, 2);
  assert.equal(setLimitBody.limit.inStock, true);

  // =========================================================================
  // ARC-123 (PART 1): OPEN CASH SHIFT BEFORE LIVE ORDER
  // =========================================================================

  // Branch manager denied opening cash shift for branchB
  const shiftScopeDenied = await fetch(`${baseUrl}/api/v1/admin/shifts/open`, {
    method: 'POST',
    headers: mgrHeaders,
    body: JSON.stringify({ branchId: branchB.id, openingFloat: 3000 }),
  });
  assert.equal(shiftScopeDenied.status, 403);

  // Open shift for branchA with 5000 ₽ opening float
  const openShiftRes = await fetch(`${baseUrl}/api/v1/admin/shifts/open`, {
    method: 'POST',
    headers: mgrHeaders,
    body: JSON.stringify({
      branchId: branchA.id,
      openingFloat: 5000,
      note: 'Утренняя смена тест',
    }),
  });
  assert.equal(openShiftRes.status, 201);
  const { shift: openedShift } = (await openShiftRes.json()) as { shift: CashShiftRecord };
  assert.equal(openedShift.status, 'open');
  assert.equal(openedShift.openingFloat, 5000);
  assert.equal(openedShift.expectedCash, 5000);

  // Second open shift in same branch must fail with 409 SHIFT_ALREADY_OPEN
  const dupShiftRes = await fetch(`${baseUrl}/api/v1/admin/shifts/open`, {
    method: 'POST',
    headers: mgrHeaders,
    body: JSON.stringify({ branchId: branchA.id, openingFloat: 1000 }),
  });
  assert.equal(dupShiftRes.status, 409);

  // Place a live cash order for 2x prod1 (1600 ₽) in branchA
  const order1Res = await fetch(`${baseUrl}/api/v1/public/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      branchId: branchA.id,
      customerName: 'Тест КДС и Смена',
      customerPhone: '+7 (999) 777-22-11',
      fulfillment: 'pickup',
      paymentMethod: 'cash',
      items: [{ productId: prod1.id, quantity: 2 }],
    }),
  });
  assert.equal(order1Res.status, 201);
  const order1Body = (await order1Res.json()) as {
    order: { id: string; orderNumber: string; total: number };
  };
  const order1 = order1Body.order;
  assert.ok(order1.total > 0 && order1.total <= 1600, `Unexpected order1.total=${order1.total}`);

  // Verify ARC-122: remainingQty decremented to 0 and prod1 auto-stopped in branchA
  const limitsAfterOrder = (await (
    await fetch(`${baseUrl}/api/v1/admin/kds/stock-limits?branchId=${branchA.id}`, { headers: mgrHeaders })
  ).json()) as { limits: BranchStockLimitRecord[] };
  const prod1LimitAfter = limitsAfterOrder.limits.find((l) => l.productId === prod1.id);
  assert.ok(prod1LimitAfter);
  assert.equal(prod1LimitAfter.remainingQty, 0);
  assert.equal(prod1LimitAfter.inStock, false);
  assert.equal(prod1LimitAfter.autoStopped, true);

  const productsNow = await listProducts(db);
  const prod1DbNow = productsNow.find((p) => p.id === prod1.id);
  const prod1BranchAOv = prod1DbNow?.branchOverrides.find((ov) => ov.branchId === branchA.id);
  assert.equal(prod1BranchAOv?.inStock, false);

  // Verify ARC-121: KDS board routes order1 line to customStation ('Вок-станция А')
  const boardRes = await fetch(`${baseUrl}/api/v1/admin/kds/board?branchId=${branchA.id}`, {
    headers: mgrHeaders,
  });
  assert.equal(boardRes.status, 200);
  const boardBody = (await boardRes.json()) as KdsBoardResponse;
  const order1KdsItems = boardBody.itemsByOrderId[order1.id];
  assert.ok(order1KdsItems && order1KdsItems.length === 1);
  assert.equal(order1KdsItems[0].stationId, customStation.id);
  assert.equal(order1KdsItems[0].status, 'queued');

  // Bump item queued -> cooking -> ready
  const lineKey = encodeURIComponent(order1KdsItems[0].lineKey);
  const bumpCookRes = await fetch(
    `${baseUrl}/api/v1/admin/kds/orders/${order1.id}/items/${lineKey}`,
    {
      method: 'PATCH',
      headers: mgrHeaders,
      body: JSON.stringify({ status: 'cooking', stationId: customStation.id }),
    },
  );
  assert.equal(bumpCookRes.status, 200);
  const bumpCookBody = (await bumpCookRes.json()) as {
    item: OrderKdsItemRecord;
    allItemsReady: boolean;
  };
  assert.equal(bumpCookBody.item.status, 'cooking');
  assert.equal(bumpCookBody.allItemsReady, false);

  const bumpReadyRes = await fetch(
    `${baseUrl}/api/v1/admin/kds/orders/${order1.id}/items/${lineKey}`,
    {
      method: 'PATCH',
      headers: mgrHeaders,
      body: JSON.stringify({ status: 'ready', stationId: customStation.id }),
    },
  );
  assert.equal(bumpReadyRes.status, 200);
  const bumpReadyBody = (await bumpReadyRes.json()) as {
    item: OrderKdsItemRecord;
    allItemsReady: boolean;
    readyCount: number;
    totalCount: number;
  };
  assert.equal(bumpReadyBody.item.status, 'ready');
  assert.equal(bumpReadyBody.allItemsReady, true);
  assert.equal(bumpReadyBody.readyCount, 1);

  // Board telemetry now reflects 1 completed item on customStation
  const boardAfterBump = (await (
    await fetch(`${baseUrl}/api/v1/admin/kds/board?branchId=${branchA.id}`, { headers: mgrHeaders })
  ).json()) as KdsBoardResponse;
  const customTelemetry = boardAfterBump.telemetry.find((t) => t.stationId === customStation.id);
  assert.ok(customTelemetry);
  assert.equal(customTelemetry.readyTodayCount, 1);
  assert.notEqual(customTelemetry.avgPrepSeconds, null);

  // =========================================================================
  // ARC-123 (PART 2): PAY-IN / PAY-OUT, LIVE X-REPORT & Z-REPORT CLOSING
  // =========================================================================

  const payInRes = await fetch(`${baseUrl}/api/v1/admin/shifts/${openedShift.id}/movements`, {
    method: 'POST',
    headers: mgrHeaders,
    body: JSON.stringify({ type: 'pay_in', amount: 1000, reason: 'Дополнительный размен' }),
  });
  assert.equal(payInRes.status, 201);
  const payInBody = (await payInRes.json()) as {
    shift: CashShiftRecord;
    movement: CashShiftMovementRecord;
  };
  assert.equal(payInBody.movement.type, 'pay_in');

  const payOutRes = await fetch(`${baseUrl}/api/v1/admin/shifts/${openedShift.id}/movements`, {
    method: 'POST',
    headers: mgrHeaders,
    body: JSON.stringify({ type: 'pay_out', amount: 500, reason: 'Покупка хозтоваров' }),
  });
  assert.equal(payOutRes.status, 201);
  const payOutBody = (await payOutRes.json()) as { shift: CashShiftRecord };

  // Expected cash = 5000 (float) + order1.total (cash order1) + 1000 (pay_in) - 500 (pay_out)
  const expectedCash = 5000 + order1.total + 1000 - 500;
  assert.equal(payOutBody.shift.cashSales, order1.total);
  assert.equal(payOutBody.shift.payInTotal, 1000);
  assert.equal(payOutBody.shift.payOutTotal, 500);
  assert.equal(payOutBody.shift.expectedCash, expectedCash);
  assert.equal(payOutBody.shift.movements.length, 2);

  // Close shift (Z-report) with actualCash = expectedCash - 150 -> discrepancy = -150 ₽
  const actualCash = expectedCash - 150;
  const closeShiftRes = await fetch(`${baseUrl}/api/v1/admin/shifts/${openedShift.id}/close`, {
    method: 'POST',
    headers: mgrHeaders,
    body: JSON.stringify({ actualCash, note: 'Недостача 150 ₽ на проверке' }),
  });
  assert.equal(closeShiftRes.status, 200);
  const { shift: closedShift } = (await closeShiftRes.json()) as { shift: CashShiftRecord };
  assert.equal(closedShift.status, 'closed');
  assert.equal(closedShift.expectedCash, expectedCash);
  assert.equal(closedShift.actualCash, actualCash);
  assert.equal(closedShift.discrepancy, -150);

  // Adding movement to closed shift must fail with 409 SHIFT_ALREADY_CLOSED
  const closedMovRes = await fetch(`${baseUrl}/api/v1/admin/shifts/${openedShift.id}/movements`, {
    method: 'POST',
    headers: mgrHeaders,
    body: JSON.stringify({ type: 'pay_in', amount: 100, reason: 'После закрытия' }),
  });
  assert.equal(closedMovRes.status, 409);

  // Opening a fresh shift in branchA now succeeds
  const nextShiftRes = await fetch(`${baseUrl}/api/v1/admin/shifts/open`, {
    method: 'POST',
    headers: mgrHeaders,
    body: JSON.stringify({ branchId: branchA.id, openingFloat: 4000 }),
  });
  assert.equal(nextShiftRes.status, 201);

  // =========================================================================
  // ARC-122 (PART 2): ORDER CANCEL RESTORES AUTO-STOP & TIMED SWEEP
  // =========================================================================

  // Cancel order1 -> prod1 portions restore to 2 and prod1 returns to stock in branchA
  const cancelRes = await fetch(`${baseUrl}/api/v1/admin/orders/${order1.id}/status`, {
    method: 'PATCH',
    headers: mgrHeaders,
    body: JSON.stringify({ status: 'CANCELLED', note: 'Отмена гостем' }),
  });
  assert.equal(cancelRes.status, 200);

  const limitsAfterCancel = (await (
    await fetch(`${baseUrl}/api/v1/admin/kds/stock-limits?branchId=${branchA.id}`, { headers: mgrHeaders })
  ).json()) as { limits: BranchStockLimitRecord[] };
  const prod1Restored = limitsAfterCancel.limits.find((l) => l.productId === prod1.id);
  assert.ok(prod1Restored);
  assert.equal(prod1Restored.remainingQty, 2);
  assert.equal(prod1Restored.inStock, true);
  assert.equal(prod1Restored.autoStopped, false);

  // Timed stop-list with past autoRestoreAtMs -> sweep restores it automatically
  const pastRestoreMs = Date.now() - 60_000;
  const timedStopRes = await fetch(`${baseUrl}/api/v1/admin/kds/stock-limits`, {
    method: 'PUT',
    headers: mgrHeaders,
    body: JSON.stringify({
      branchId: branchA.id,
      productId: prod2.id,
      remainingQty: 0,
      forceStop: true,
      stopReason: 'Ожидаем поставку',
      autoRestoreAtMs: pastRestoreMs,
    }),
  });
  assert.equal(timedStopRes.status, 200);

  // Also create an expired timed stop-list in branchB (as SuperAdmin) to verify branch-scoped sweep isolation
  const timedStopBRes = await fetch(`${baseUrl}/api/v1/admin/kds/stock-limits`, {
    method: 'PUT',
    headers: adminHeaders,
    body: JSON.stringify({
      branchId: branchB.id,
      productId: prod2.id,
      remainingQty: 0,
      forceStop: true,
      stopReason: 'Стоп филиала Б',
      autoRestoreAtMs: pastRestoreMs,
    }),
  });
  assert.equal(timedStopBRes.status, 200);

  // Manager A triggers sweep -> restores ONLY branchA's expired stop-list, NOT branchB's!
  const mgrSweepRes = await fetch(`${baseUrl}/api/v1/admin/kds/stock-limits/sweep`, {
    method: 'POST',
    headers: mgrHeaders,
  });
  assert.equal(mgrSweepRes.status, 200);
  const mgrSweepBody = (await mgrSweepRes.json()) as {
    restoredCount: number;
    restored: { branchId: string; productId: string }[];
  };
  assert.equal(mgrSweepBody.restoredCount, 1);
  assert.equal(mgrSweepBody.restored[0].branchId, branchA.id);
  assert.equal(mgrSweepBody.restored[0].productId, prod2.id);

  // SuperAdmin triggers sweep -> now restores branchB's expired stop-list
  const adminSweepRes = await fetch(`${baseUrl}/api/v1/admin/kds/stock-limits/sweep`, {
    method: 'POST',
    headers: adminHeaders,
  });
  assert.equal(adminSweepRes.status, 200);
  const adminSweepBody = (await adminSweepRes.json()) as { restoredCount: number };
  assert.equal(adminSweepBody.restoredCount, 1);

  // Delete custom station cleanly
  const delStRes = await fetch(`${baseUrl}/api/v1/admin/kds/stations/${customStation.id}`, {
    method: 'DELETE',
    headers: mgrHeaders,
  });
  assert.equal(delStRes.status, 200);
});
