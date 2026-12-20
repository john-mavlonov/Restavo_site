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
  listProducts,
  replaceBranches,
  replaceProducts,
} from '../db.ts';
import type {
  BranchTableRecord,
  PublicTableContext,
  QualityIncidentRecord,
  QualityOverviewResponse,
  TableServiceCallRecord,
} from '../../types/domain.ts';

test('Chapter 23 (ARC-170..ARC-174): Dine-In QR Table Service, Live Waiter Calls, Real NPS Quality Control & Guest Recovery Compensation', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch23-'));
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

  // Ensure two open 24/7 branches and clean in-stock product
  const branches = await listBranches(db);
  assert.ok(branches.length >= 2, 'Expected at least 2 seeded branches');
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

  const products = await listProducts(db);
  assert.ok(products.length >= 1);
  const prod1 = {
    ...products[0],
    price: 750,
    inStock: true,
    hidden: false,
    variants: [],
    modifierGroupIds: [],
    modifierOverrides: [],
    branchOverrides: [
      { branchId: branchA.id, inStock: true, localPrice: 750 },
      { branchId: branchB.id, inStock: true, localPrice: 750 },
    ],
  };
  await replaceProducts(db, [prod1, ...products.slice(1)]);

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
      name: 'Super Admin Ch23',
      email: 'admin-ch23@restavo.local',
      password: 'Ch23StrongPassword!99',
    }),
  });
  assert.equal(setupRes.status, 201);
  const { token: adminToken } = (await setupRes.json()) as { token: string };
  const adminHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${adminToken}`,
  };

  // Create Branch Manager scoped strictly to branchA (bonus compensation limit = 500)
  const mgrCreateRes = await fetch(`${baseUrl}/api/v1/admin/team/users`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      name: 'Менеджер Филиала А',
      email: 'mgr-a-ch23@restavo.local',
      password: 'BranchMgrPassword!23',
      role: 'BRANCH_MANAGER',
      branchIds: [branchA.id],
    }),
  });
  assert.equal(mgrCreateRes.status, 201);

  const mgrLoginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'mgr-a-ch23@restavo.local',
      password: 'BranchMgrPassword!23',
    }),
  });
  assert.equal(mgrLoginRes.status, 200);
  const { token: mgrToken } = (await mgrLoginRes.json()) as { token: string };
  const mgrHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${mgrToken}`,
  };

  // =========================================================================
  // ARC-170: BRANCH DINING TABLES, QR CODE GENERATION & WAITER SERVICE CALLS
  // =========================================================================

  // Create table VIP-1 in branchA
  const createTableARes = await fetch(`${baseUrl}/api/v1/admin/tables`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      branchId: branchA.id,
      tableNumber: 'VIP-1',
      zoneName: 'Терраса',
      seats: 6,
    }),
  });
  assert.equal(createTableARes.status, 201);
  const { table: tableA } = (await createTableARes.json()) as { table: BranchTableRecord };
  assert.equal(tableA.tableNumber, 'VIP-1');
  assert.equal(tableA.zoneName, 'Терраса');
  assert.equal(tableA.seats, 6);
  assert.ok(tableA.qrToken.startsWith('tbl_'));

  // Duplicate table number in same branch must return 409 TABLE_NUMBER_EXISTS
  const dupTableRes = await fetch(`${baseUrl}/api/v1/admin/tables`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      branchId: branchA.id,
      tableNumber: 'VIP-1',
      zoneName: 'Основной зал',
      seats: 4,
    }),
  });
  assert.equal(dupTableRes.status, 409);
  const dupBody = (await dupTableRes.json()) as { error?: { code?: string } };
  assert.equal(dupBody.error?.code, 'TABLE_NUMBER_EXISTS');

  // Create table 7 in branchB
  const createTableBRes = await fetch(`${baseUrl}/api/v1/admin/tables`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      branchId: branchB.id,
      tableNumber: '7',
      zoneName: 'Основной зал',
      seats: 2,
    }),
  });
  assert.equal(createTableBRes.status, 201);
  const { table: tableB } = (await createTableBRes.json()) as { table: BranchTableRecord };

  // Fetch printable QR asset for tableA
  const qrRes = await fetch(`${baseUrl}/api/v1/admin/tables/${tableA.id}/qr`, { headers: mgrHeaders });
  assert.equal(qrRes.status, 200);
  const qrData = (await qrRes.json()) as { table: BranchTableRecord; targetUrl: string; qrDataUrl: string };
  assert.ok(qrData.qrDataUrl.startsWith('data:image/png;base64,'));
  assert.ok(qrData.targetUrl.includes(`/?table=${tableA.qrToken}`));

  // RBAC: Branch A manager cannot list Branch B tables, read Branch B QR, or create tables in Branch B
  const mgrListBDenied = await fetch(`${baseUrl}/api/v1/admin/tables?branchId=${encodeURIComponent(branchB.id)}`, {
    headers: mgrHeaders,
  });
  assert.equal(mgrListBDenied.status, 403);

  const mgrQrBDenied = await fetch(`${baseUrl}/api/v1/admin/tables/${tableB.id}/qr`, { headers: mgrHeaders });
  assert.equal(mgrQrBDenied.status, 403);

  const mgrCreateBDenied = await fetch(`${baseUrl}/api/v1/admin/tables`, {
    method: 'POST',
    headers: mgrHeaders,
    body: JSON.stringify({ branchId: branchB.id, tableNumber: '99', seats: 4 }),
  });
  assert.equal(mgrCreateBDenied.status, 403);

  // Public QR resolution
  const pubTableRes = await fetch(`${baseUrl}/api/v1/public/tables/${encodeURIComponent(tableA.qrToken)}`);
  assert.equal(pubTableRes.status, 200);
  const { table: pubTable } = (await pubTableRes.json()) as { table: PublicTableContext };
  assert.equal(pubTable.tableId, tableA.id);
  assert.equal(pubTable.branchId, branchA.id);
  assert.equal(pubTable.tableNumber, 'VIP-1');

  // Public waiter call creation & deduplication
  const call1Res = await fetch(`${baseUrl}/api/v1/public/tables/${encodeURIComponent(tableA.qrToken)}/call`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callType: 'waiter', note: 'Можно меню десертов' }),
  });
  assert.equal(call1Res.status, 201);
  const call1Body = (await call1Res.json()) as { call: TableServiceCallRecord; deduplicated: boolean };
  assert.equal(call1Body.deduplicated, false);
  assert.equal(call1Body.call.status, 'open');

  const call2Res = await fetch(`${baseUrl}/api/v1/public/tables/${encodeURIComponent(tableA.qrToken)}/call`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callType: 'waiter' }),
  });
  assert.equal(call2Res.status, 200);
  const call2Body = (await call2Res.json()) as { call: TableServiceCallRecord; deduplicated: boolean };
  assert.equal(call2Body.deduplicated, true);
  assert.equal(call2Body.call.id, call1Body.call.id);

  // Manager lists calls and transitions call: open -> acknowledged -> resolved
  const listCallsRes = await fetch(`${baseUrl}/api/v1/admin/tables/calls`, { headers: mgrHeaders });
  assert.equal(listCallsRes.status, 200);
  const { calls: mgrCalls } = (await listCallsRes.json()) as { calls: TableServiceCallRecord[] };
  assert.ok(mgrCalls.some((c) => c.id === call1Body.call.id));

  const ackRes = await fetch(`${baseUrl}/api/v1/admin/tables/calls/${call1Body.call.id}`, {
    method: 'PATCH',
    headers: mgrHeaders,
    body: JSON.stringify({ status: 'acknowledged' }),
  });
  assert.equal(ackRes.status, 200);
  const ackBody = (await ackRes.json()) as { call: TableServiceCallRecord };
  assert.equal(ackBody.call.status, 'acknowledged');

  const resolveCallRes = await fetch(`${baseUrl}/api/v1/admin/tables/calls/${call1Body.call.id}`, {
    method: 'PATCH',
    headers: mgrHeaders,
    body: JSON.stringify({ status: 'resolved' }),
  });
  assert.equal(resolveCallRes.status, 200);
  const resolveCallBody = (await resolveCallRes.json()) as { call: TableServiceCallRecord };
  assert.equal(resolveCallBody.call.status, 'resolved');
  assert.ok(resolveCallBody.call.resolvedAtMs);

  // Regenerate QR token -> old token returns 404, new token returns 200
  const oldToken = tableA.qrToken;
  const regenRes = await fetch(`${baseUrl}/api/v1/admin/tables/${tableA.id}`, {
    method: 'PATCH',
    headers: mgrHeaders,
    body: JSON.stringify({ regenerateQr: true }),
  });
  assert.equal(regenRes.status, 200);
  const { table: rotatedTable } = (await regenRes.json()) as { table: BranchTableRecord };
  assert.notEqual(rotatedTable.qrToken, oldToken);

  const oldTokenRes = await fetch(`${baseUrl}/api/v1/public/tables/${encodeURIComponent(oldToken)}`);
  assert.equal(oldTokenRes.status, 404);
  const newTokenRes = await fetch(`${baseUrl}/api/v1/public/tables/${encodeURIComponent(rotatedTable.qrToken)}`);
  assert.equal(newTokenRes.status, 200);

  // Delete tableA
  const delTableRes = await fetch(`${baseUrl}/api/v1/admin/tables/${tableA.id}`, {
    method: 'DELETE',
    headers: mgrHeaders,
  });
  assert.equal(delTableRes.status, 200);

  // =========================================================================
  // ARC-171: REAL NPS, AUTO-OPENED QUALITY INCIDENT & GUEST RECOVERY COMPENSATION
  // =========================================================================

  // Place a live pickup order in branchA so guest customer + order exist
  const orderRes = await fetch(`${baseUrl}/api/v1/public/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      branchId: branchA.id,
      fulfillment: 'pickup',
      paymentMethod: 'cash',
      customerName: 'Иван Петров',
      customerPhone: '+7 (999) 555-77-88',
      items: [{ productId: prod1.id, quantity: 2 }],
    }),
  });
  assert.equal(orderRes.status, 201);
  const orderBody = (await orderRes.json()) as { order: { id: string; orderNumber: string } };
  assert.ok(orderBody.order.orderNumber);

  // Submit a low (2★) guest review -> must auto-open a quality incident classified as 'cold_food' / 'high'
  const reviewRes = await fetch(`${baseUrl}/api/v1/public/reviews`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderNumber: orderBody.order.orderNumber,
      phoneLast4: '7788',
      rating: 2,
      comment: 'Привезли остывшее блюдо, пришлось греть дома',
    }),
  });
  assert.equal(reviewRes.status, 201);
  const reviewBody = (await reviewRes.json()) as { qualityIncidentId: string | null };
  assert.ok(reviewBody.qualityIncidentId, 'Expected low review (<=3★) to auto-open a quality incident');

  // Verify Quality Overview & real NPS for branchA
  const overviewRes = await fetch(
    `${baseUrl}/api/v1/admin/quality/overview?branchId=${encodeURIComponent(branchA.id)}`,
    { headers: mgrHeaders },
  );
  assert.equal(overviewRes.status, 200);
  const overview = (await overviewRes.json()) as QualityOverviewResponse;
  assert.ok(overview.nps.detractorsCount >= 1);
  assert.ok(overview.nps.openIncidentsCount >= 1);
  const autoIncident = overview.incidents.find((i) => i.id === reviewBody.qualityIncidentId);
  assert.ok(autoIncident, 'Expected auto-opened incident in quality overview');
  assert.equal(autoIncident.category, 'cold_food');
  assert.equal(autoIncident.severity, 'high');
  assert.ok(autoIncident.customerId, 'Expected quality incident to auto-link CRM customer profile');
  const linkedCustomerId = autoIncident.customerId!;

  // RBAC: Branch A manager cannot view Branch B quality overview
  const mgrQualityBDenied = await fetch(
    `${baseUrl}/api/v1/admin/quality/overview?branchId=${encodeURIComponent(branchB.id)}`,
    { headers: mgrHeaders },
  );
  assert.equal(mgrQualityBDenied.status, 403);

  // RBAC Limit: Branch Manager limit is 500 bonus -> requesting 600 must fail with 403 BONUS_LIMIT_EXCEEDED
  const overLimitRes = await fetch(
    `${baseUrl}/api/v1/admin/quality/incidents/${autoIncident.id}/compensate`,
    {
      method: 'POST',
      headers: mgrHeaders,
      body: JSON.stringify({
        type: 'bonus',
        bonusAmount: 600,
        message: 'Извините за остывшее блюдо',
      }),
    },
  );
  assert.equal(overLimitRes.status, 403);
  const overLimitBody = (await overLimitRes.json()) as { error?: { code?: string } };
  assert.equal(overLimitBody.error?.code, 'BONUS_LIMIT_EXCEEDED');

  // Branch Manager issues 300 bonus compensation -> succeeds, credits FIFO ledger, notifies Guest Cabinet Inbox, resolves incident
  const compBonusRes = await fetch(
    `${baseUrl}/api/v1/admin/quality/incidents/${autoIncident.id}/compensate`,
    {
      method: 'POST',
      headers: mgrHeaders,
      body: JSON.stringify({
        type: 'bonus',
        bonusAmount: 300,
        message: 'Приносим извинения, зачислили 300 бонусов на следующий заказ!',
        resolveIncident: true,
      }),
    },
  );
  assert.equal(compBonusRes.status, 200);
  const compBonusBody = (await compBonusRes.json()) as {
    incident: QualityIncidentRecord;
    newBonusBalance?: number;
  };
  assert.equal(compBonusBody.incident.status, 'resolved');
  assert.equal(compBonusBody.incident.compensationType, 'bonus');
  assert.equal(compBonusBody.incident.compensationAmount, 300);
  assert.ok((compBonusBody.newBonusBalance ?? 0) >= 300);

  // Verify Guest Cabinet Inbox received the apology bonus notification
  const bonusNotif = await db.queryOne<{ title: string; body: string }>(
    `SELECT title, body FROM cabinet_notifications WHERE customer_id = $1 ORDER BY created_at_ms DESC LIMIT 1`,
    [linkedCustomerId],
  );
  assert.ok(bonusNotif, 'Expected cabinet notification after bonus compensation');
  assert.ok(bonusNotif.title.includes('300'));

  // Idempotency: attempting second compensation on same incident returns 409 ALREADY_COMPENSATED
  const doubleCompRes = await fetch(
    `${baseUrl}/api/v1/admin/quality/incidents/${autoIncident.id}/compensate`,
    {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ type: 'bonus', bonusAmount: 100 }),
    },
  );
  assert.equal(doubleCompRes.status, 409);
  const doubleCompBody = (await doubleCompRes.json()) as { error?: { code?: string } };
  assert.equal(doubleCompBody.error?.code, 'ALREADY_COMPENSATED');

  // Super Admin creates a manual incident for branchB & issues single-use personal apology promo code (20%)
  const manualIncRes = await fetch(`${baseUrl}/api/v1/admin/quality/incidents`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      branchId: branchB.id,
      customerId: linkedCustomerId,
      customerName: 'Иван Петров',
      customerPhone: '+7 (999) 555-77-88',
      category: 'late_delivery',
      severity: 'medium',
      summary: 'Задержка курьера на 25 минут из-за пробок',
    }),
  });
  assert.equal(manualIncRes.status, 201);
  const { incident: manualInc } = (await manualIncRes.json()) as { incident: QualityIncidentRecord };

  const compPromoRes = await fetch(
    `${baseUrl}/api/v1/admin/quality/incidents/${manualInc.id}/compensate`,
    {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        type: 'promo_code',
        promoDiscountPercent: 20,
        message: 'Дарим персональную скидку 20% на следующий заказ.',
        resolveIncident: true,
      }),
    },
  );
  assert.equal(compPromoRes.status, 200);
  const compPromoBody = (await compPromoRes.json()) as {
    incident: QualityIncidentRecord;
    promoCode?: string;
  };
  assert.ok(compPromoBody.promoCode?.startsWith('SORRY-'));
  assert.equal(compPromoBody.incident.status, 'resolved');
  assert.equal(compPromoBody.incident.compensationType, 'promo_code');
  assert.equal(compPromoBody.incident.compensationCode, compPromoBody.promoCode);

  // Verify the single-use personal promo code actually exists in promo_codes table & inbox notification was sent
  const storedCode = await db.queryOne<{ code: string; kind: string; max_uses: number; assigned_customer_id: string }>(
    `SELECT code, kind, max_uses, assigned_customer_id FROM promo_codes WHERE code = $1`,
    [compPromoBody.promoCode],
  );
  assert.ok(storedCode, 'Expected apology promo code in promo_codes table');
  assert.equal(storedCode.kind, 'personal');
  assert.equal(Number(storedCode.max_uses), 1);
  assert.equal(storedCode.assigned_customer_id, linkedCustomerId);

  const promoNotif = await db.queryOne<{ promo_code: string }>(
    `SELECT promo_code FROM cabinet_notifications WHERE customer_id = $1 AND promo_code = $2`,
    [linkedCustomerId, compPromoBody.promoCode],
  );
  assert.ok(promoNotif, 'Expected cabinet notification with apology promo code');
});
