import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../app.ts';
import { closeDb, initDb, listBranches } from '../db.ts';
import { enqueueJob } from './jobQueue.ts';
import { WorkerRunner } from './workerRunner.ts';
import type {
  AnalyticsSnapshotBuildResult,
  AnalyticsSummarySnapshot,
  CourierRecord,
  DailyAnalyticsSnapshotRecord,
  FinancialReportResponse,
  Order,
} from '../../types/domain.ts';

test('Chapter 14 (ARC-141..ARC-145): Financial BI P&L, Payment & COD Reconciliation, Date Ranges, Branch Scope Isolation, Daily Snapshots & Audit CSV', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch14-'));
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
  const { app } = createApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  async function api<T>(
    method: string,
    pathname: string,
    body?: unknown,
    token?: string,
  ): Promise<{ status: number; data: T; text: string }> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status, data: data as T, text };
  }

  const seededBranches = await listBranches(db);
  assert.ok(seededBranches.length >= 2, 'Expected at least 2 seeded branches');
  const b1 = seededBranches[0].id;
  const b2 = seededBranches[1].id;

  // Bootstrap initial Super Admin (network-wide) and create a Branch Manager scoped strictly to b1
  const setupRes = await api<{ token: string }>('POST', '/api/auth/setup', {
    name: 'Admin Ch14',
    email: 'admin-ch14@restavo.local',
    password: 'StrongPassword123!',
  });
  assert.equal(setupRes.status, 201);
  const ownerToken = setupRes.data.token;

  const createMgr = await api<{ member: { id: string } }>(
    'POST',
    '/api/v1/admin/team/users',
    {
      name: 'Manager B1',
      email: 'manager-b1@restavo.local',
      password: 'StrongPassword123!',
      role: 'BRANCH_MANAGER',
      branchIds: [b1],
    },
    ownerToken,
  );
  assert.equal(createMgr.status, 201);

  const managerLogin = await api<{ token: string }>('POST', '/api/v1/auth/login', {
    email: 'manager-b1@restavo.local',
    password: 'StrongPassword123!',
  });
  assert.equal(managerLogin.status, 200);
  const managerToken = managerLogin.data.token;

  // Clear seeded orders so we assert exact P&L arithmetic deterministically
  await db.query('DELETE FROM orders');

  // 1. Insert deterministic production orders + 1 cancelled + 1 sandbox/test order directly with real timestamps
  const nowMs = Date.now();
  const todayIso = new Date(nowMs).toISOString().slice(0, 10);
  const tenDaysAgoMs = nowMs - 10 * 24 * 60 * 60 * 1000;
  const tenDaysAgoIso = new Date(tenDaysAgoMs).toISOString().slice(0, 10);

  const insertOrder = async (o: {
    id: string;
    orderNumber: string;
    branchId: string;
    status: Order['status'];
    fulfillment: Order['fulfillment'];
    paymentMethod: Order['paymentMethod'];
    paymentStatus: Order['paymentStatus'];
    customerName: string;
    customerPhone: string;
    subtotal: number;
    discountAmount: number;
    bonusSpent: number;
    deliveryFee: number;
    total: number;
    refundedAmount?: number;
    isTest?: boolean;
    sourceChannel?: string;
    createdAtMs: number;
  }) => {
    const itemsJson = JSON.stringify([
      {
        productId: 'p1',
        productName: 'Филадельфия Премиум',
        quantity: 2,
        unitPrice: Math.round(o.subtotal / 2),
      },
    ]);
    await db.query(
      `INSERT INTO orders (
         id, order_number, branch_id, status, fulfillment, payment_method, payment_status,
         customer_name, customer_phone, address, comment, items_json,
         subtotal, discount_amount, bonus_spent, delivery_fee, total,
         refunded_amount, is_test, source_channel, sla_minutes, created_at, created_at_ms, revision
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7,
         $8, $9, 'ул. Ленина, 10', '', $10,
         $11, $12, $13, $14, $15,
         $16, $17, $18, 20, '12:00', $19, 1
       )`,
      [
        o.id,
        o.orderNumber,
        o.branchId,
        o.status,
        o.fulfillment,
        o.paymentMethod,
        o.paymentStatus,
        o.customerName,
        o.customerPhone,
        itemsJson,
        o.subtotal,
        o.discountAmount,
        o.bonusSpent,
        o.deliveryFee,
        o.total,
        o.refundedAmount ?? 0,
        Boolean(o.isTest),
        o.sourceChannel ?? 'web',
        o.createdAtMs,
      ],
    );
  };

  // Order A (today, b1): Online paid 2000 subtotal + 200 delivery - 200 promo - 100 bonus = 1900 billed, 300 partially refunded => 1600 net
  await insertOrder({
    id: 'ord_ch14_online',
    orderNumber: 'KR-1401',
    branchId: b1,
    status: 'DELIVERED',
    fulfillment: 'delivery',
    paymentMethod: 'online_tbank_sbp',
    paymentStatus: 'partially_refunded',
    customerName: '=SUM(A1)', // Formula injection probe for CSV test
    customerPhone: '+7 (999) 111-22-33',
    subtotal: 2000,
    discountAmount: 200,
    bonusSpent: 100,
    deliveryFee: 200,
    total: 1900,
    refundedAmount: 300,
    sourceChannel: 'web',
    createdAtMs: nowMs,
  });

  // Order B (today, b1): Cash delivery 1500 subtotal + 0 delivery = 1500 billed (assigned to courier)
  await insertOrder({
    id: 'ord_ch14_cod',
    orderNumber: 'KR-1402',
    branchId: b1,
    status: 'READY_FOR_PICKUP',
    fulfillment: 'delivery',
    paymentMethod: 'cash',
    paymentStatus: 'pending',
    customerName: 'Иван Петров',
    customerPhone: '+7 (999) 111-22-33', // Same guest -> returning guest!
    subtotal: 1500,
    discountAmount: 0,
    bonusSpent: 0,
    deliveryFee: 0,
    total: 1500,
    sourceChannel: 'tma',
    createdAtMs: nowMs,
  });

  // Order C (10 days ago, b2): Pickup transfer 1000 billed, paid
  await insertOrder({
    id: 'ord_ch14_b2',
    orderNumber: 'KR-1403',
    branchId: b2,
    status: 'DELIVERED',
    fulfillment: 'pickup',
    paymentMethod: 'transfer',
    paymentStatus: 'paid',
    customerName: 'Мария Сидорова',
    customerPhone: '+7 (999) 444-55-66',
    subtotal: 1000,
    discountAmount: 0,
    bonusSpent: 0,
    deliveryFee: 0,
    total: 1000,
    sourceChannel: 'manual_operator',
    createdAtMs: tenDaysAgoMs,
  });

  // Order D (today, b1): Cancelled 800
  await insertOrder({
    id: 'ord_ch14_cancel',
    orderNumber: 'KR-1404',
    branchId: b1,
    status: 'CANCELLED',
    fulfillment: 'delivery',
    paymentMethod: 'online_yookassa',
    paymentStatus: 'unknown',
    customerName: 'Отмена Гость',
    customerPhone: '+7 (999) 777-88-99',
    subtotal: 800,
    discountAmount: 0,
    bonusSpent: 0,
    deliveryFee: 0,
    total: 800,
    createdAtMs: nowMs,
  });

  // Order E (today, b1): Test/Sandbox order 99999 -> MUST be strictly ignored everywhere
  await insertOrder({
    id: 'ord_ch14_test',
    orderNumber: 'KR-TEST-99',
    branchId: b1,
    status: 'DELIVERED',
    fulfillment: 'delivery',
    paymentMethod: 'online_tbank_sbp',
    paymentStatus: 'paid',
    customerName: 'Sandbox Tester',
    customerPhone: '+7 (900) 000-00-00',
    subtotal: 99999,
    discountAmount: 0,
    bonusSpent: 0,
    deliveryFee: 0,
    total: 99999,
    isTest: true,
    createdAtMs: nowMs,
  });

  // Create courier in b1 & assign to Cash order B so COD reconciliation tracks real order_dispatches
  const courierCreate = await api<{ courier: CourierRecord }>(
    'POST',
    '/api/v1/admin/logistics/couriers',
    {
      branchId: b1,
      name: 'Алексей Курьер',
      phone: '+7 999 555 11 22',
      vehicleType: 'car',
    },
    ownerToken,
  );
  assert.equal(courierCreate.status, 201);
  const courierId = courierCreate.data.courier.id;

  const assignRes = await api<{ order: Order }>(
    'POST',
    '/api/v1/admin/logistics/orders/ord_ch14_cod/assign-courier',
    { courierId },
    ownerToken,
  );
  assert.equal(assignRes.status, 200);

  // 2. Fetch full financial report (all time) and assert exact P&L + COD discrepancy before delivery
  const reportAllRes = await api<{ report: FinancialReportResponse }>(
    'GET',
    '/api/v1/admin/analytics/finance?period=all',
    undefined,
    ownerToken,
  );
  assert.equal(reportAllRes.status, 200);
  const rAll = reportAllRes.data.report;

  // Valid orders = A + B + C = 3 (cancelled D excluded, test E excluded)
  assert.equal(rAll.pnl.ordersCount, 3);
  assert.equal(rAll.pnl.cancelledOrdersCount, 1);
  assert.equal(rAll.pnl.cancelledAmount, 800);
  assert.equal(rAll.pnl.foodSubtotal, 4500); // 2000 + 1500 + 1000
  assert.equal(rAll.pnl.deliveryFees, 200);
  assert.equal(rAll.pnl.grossRevenue, 4700);
  assert.equal(rAll.pnl.promoDiscounts, 200);
  assert.equal(rAll.pnl.bonusDiscounts, 100);
  assert.equal(rAll.pnl.billedTotal, 4400); // 1900 + 1500 + 1000
  assert.equal(rAll.pnl.refundedTotal, 300);
  assert.equal(rAll.pnl.netRevenue, 4100); // 4400 - 300 (test 99999 strictly excluded!)

  // COD reconciliation before delivery: cash order has codExpected=1500, codCollected=0 => discrepancy=1500
  const cashRowBefore = rAll.paymentReconciliation.find((r) => r.method === 'cash');
  assert.ok(cashRowBefore);
  assert.equal(cashRowBefore.codExpectedAmount, 1500);
  assert.equal(cashRowBefore.codCollectedAmount, 0);
  assert.equal(cashRowBefore.discrepancyAmount, 1500);

  // Retention: 2 unique guests (+79991112233 ordered twice, +79994445566 ordered once)
  assert.equal(rAll.retention.uniqueGuests, 2);
  assert.equal(rAll.retention.returningGuests, 1);
  assert.equal(rAll.retention.repeatGuestSharePercent, 50);

  // 3. Deliver the COD order -> COD discrepancy must automatically drop to 0!
  const deliverRes = await api<{ order: Order }>(
    'PATCH',
    '/api/v1/admin/orders/ord_ch14_cod/status',
    { status: 'DELIVERED' },
    ownerToken,
  );
  assert.equal(deliverRes.status, 200);

  const reportAfterDeliver = await api<{ report: FinancialReportResponse }>(
    'GET',
    '/api/v1/admin/analytics/finance?period=all',
    undefined,
    ownerToken,
  );
  assert.equal(reportAfterDeliver.status, 200);
  const cashRowAfter = reportAfterDeliver.data.report.paymentReconciliation.find(
    (r) => r.method === 'cash',
  );
  assert.ok(cashRowAfter);
  assert.equal(cashRowAfter.codExpectedAmount, 1500);
  assert.equal(cashRowAfter.codCollectedAmount, 1500);
  assert.equal(cashRowAfter.discrepancyAmount, 0);

  // 4. Date range filtering: period=today should include only A & B (net = 1600 + 1500 = 3100), excluding C (10 days ago)
  const todayReportRes = await api<{ report: FinancialReportResponse }>(
    'GET',
    '/api/v1/admin/analytics/finance?period=today',
    undefined,
    ownerToken,
  );
  assert.equal(todayReportRes.status, 200);
  assert.equal(todayReportRes.data.report.pnl.ordersCount, 2);
  assert.equal(todayReportRes.data.report.pnl.netRevenue, 3100);

  // Custom date range for 10 days ago should return only Order C (net = 1000)
  const customRangeRes = await api<{ report: FinancialReportResponse }>(
    'GET',
    `/api/v1/admin/analytics/finance?period=custom&from=${tenDaysAgoIso}&to=${tenDaysAgoIso}`,
    undefined,
    ownerToken,
  );
  assert.equal(customRangeRes.status, 200);
  assert.equal(customRangeRes.data.report.pnl.ordersCount, 1);
  assert.equal(customRangeRes.data.report.pnl.netRevenue, 1000);

  // Invalid date range (from > to) -> 422 INVALID_DATE_RANGE
  const invalidRangeRes = await api<{ error: { code: string } }>(
    'GET',
    `/api/v1/admin/analytics/finance?period=custom&from=${todayIso}&to=${tenDaysAgoIso}`,
    undefined,
    ownerToken,
  );
  assert.equal(invalidRangeRes.status, 422);
  assert.equal(invalidRangeRes.data.error.code, 'INVALID_DATE_RANGE');

  // Upgraded summary endpoint also reports honest netRevenue & refundedTotal
  const summaryRes = await api<{ summary: AnalyticsSummarySnapshot }>(
    'GET',
    '/api/v1/admin/analytics/summary?period=today',
    undefined,
    ownerToken,
  );
  assert.equal(summaryRes.status, 200);
  assert.equal(summaryRes.data.summary.netRevenue, 3100);
  assert.equal(summaryRes.data.summary.refundedTotal, 300);

  // 5. Daily Analytics Snapshots: idempotent rebuild + WorkerRunner job execution
  const rebuild1 = await api<{ result: AnalyticsSnapshotBuildResult }>(
    'POST',
    '/api/v1/admin/analytics/snapshots/rebuild',
    { daysBack: 30 },
    ownerToken,
  );
  assert.equal(rebuild1.status, 200);
  assert.equal(rebuild1.data.result.daysProcessed, 2); // today + 10 days ago
  assert.ok(rebuild1.data.result.rowsUpserted >= 4); // (today b1 + __all__) + (10d b2 + __all__)

  // Idempotent second rebuild yields exact same counts without duplicates
  const rebuild2 = await api<{ result: AnalyticsSnapshotBuildResult }>(
    'POST',
    '/api/v1/admin/analytics/snapshots/rebuild',
    { daysBack: 30 },
    ownerToken,
  );
  assert.equal(rebuild2.status, 200);
  assert.equal(rebuild2.data.result.rowsUpserted, rebuild1.data.result.rowsUpserted);

  // WorkerRunner executes 'analytics.build_daily_snapshot' cleanly
  const { job } = await enqueueJob(db, {
    jobType: 'analytics.build_daily_snapshot',
    queue: 'maintenance',
    payload: { daysBack: 30 },
  });
  const runner = new WorkerRunner({
    workerId: 'test_analytics_worker',
    dbProvider: async () => db,
    enablePeriodicScheduler: false,
  });
  const tickRes = await runner.tickOnce(db, Date.now());
  assert.ok(tickRes.executed >= 1);
  const completedJobRow = await db.queryOne<{ status: string }>(
    'SELECT status FROM background_jobs WHERE id = $1',
    [job.id],
  );
  assert.equal(completedJobRow?.status, 'completed');

  // 6. Strict Branch Scope Isolation for BRANCH_MANAGER (scoped to b1)
  const mgrDeniedFinance = await api<{ error: { code: string } }>(
    'GET',
    `/api/v1/admin/analytics/finance?branchId=${encodeURIComponent(b2)}`,
    undefined,
    managerToken,
  );
  assert.equal(mgrDeniedFinance.status, 403);
  assert.equal(mgrDeniedFinance.data.error.code, 'BRANCH_SCOPE_DENIED');

  const mgrDeniedCsv = await api<{ error: { code: string } }>(
    'GET',
    `/api/v1/admin/export/finance.csv?branchId=${encodeURIComponent(b2)}`,
    undefined,
    managerToken,
  );
  assert.equal(mgrDeniedCsv.status, 403);
  assert.equal(mgrDeniedCsv.data.error.code, 'BRANCH_SCOPE_DENIED');

  const mgrSnapshots = await api<{ snapshots: DailyAnalyticsSnapshotRecord[] }>(
    'GET',
    '/api/v1/admin/analytics/snapshots',
    undefined,
    managerToken,
  );
  assert.equal(mgrSnapshots.status, 200);
  assert.ok(mgrSnapshots.data.snapshots.length >= 1);
  // Manager MUST ONLY see b1 snapshots — never '__all__' network rollups or 'b2'!
  assert.ok(mgrSnapshots.data.snapshots.every((s) => s.branchId === b1));

  // Network-wide Owner sees '__all__' consolidated timeline
  const ownerSnapshots = await api<{ snapshots: DailyAnalyticsSnapshotRecord[] }>(
    'GET',
    '/api/v1/admin/analytics/snapshots',
    undefined,
    ownerToken,
  );
  assert.equal(ownerSnapshots.status, 200);
  assert.ok(ownerSnapshots.data.snapshots.length >= 2);
  assert.ok(ownerSnapshots.data.snapshots.every((s) => s.branchId === '__all__'));

  // 7. Audit CSV Export: UTF-8 BOM (EF BB BF), 4 sections, test order excluded, formula injection neutralized
  const rawCsvRes = await fetch(`${baseUrl}/api/v1/admin/export/finance.csv?period=all`, {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(rawCsvRes.status, 200);
  const rawBytes = new Uint8Array(await rawCsvRes.arrayBuffer());
  assert.equal(rawBytes[0], 0xef, 'Finance CSV must start with UTF-8 BOM byte 0xEF');
  assert.equal(rawBytes[1], 0xbb, 'Finance CSV must start with UTF-8 BOM byte 0xBB');
  assert.equal(rawBytes[2], 0xbf, 'Finance CSV must start with UTF-8 BOM byte 0xBF');
  const csvText = new TextDecoder('utf-8').decode(rawBytes);
  assert.ok(csvText.includes('РАЗДЕЛ 1: ФИНАНСОВАЯ СВОДКА (P&L)'));
  assert.ok(csvText.includes('РАЗДЕЛ 2: СВЕРКА ОПЛАТ И КУРЬЕРСКОГО COD'));
  assert.ok(csvText.includes('РАЗДЕЛ 3: ФИНАНСЫ И SLA ПО ФИЛИАЛАМ'));
  assert.ok(csvText.includes('РАЗДЕЛ 4: ПОЗАКАЗНЫЙ ФИНАНСОВЫЙ РЕЕСТР'));
  assert.ok(csvText.includes('KR-1401'));
  assert.ok(!csvText.includes('KR-TEST-99'), 'Test/sandbox orders must never appear in finance CSV');
  assert.ok(csvText.includes("'=SUM(A1)"), 'Spreadsheet formula injection must be neutralized');
});
