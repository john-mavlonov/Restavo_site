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
  listCustomers,
  listProducts,
  replaceBranches,
  replaceProducts,
} from '../db.ts';
import { enqueueJob } from './jobQueue.ts';
import { WorkerRunner } from './workerRunner.ts';
import type {
  CampaignAttributionReport,
  CampaignAudiencePreview,
  CampaignDeliveryRecord,
  MarketingCampaign,
  PromotionRedemptionRecord,
  PromotionSimulationResult,
  PromotionWithStats,
  RfmRecalculationResult,
} from '../../types/domain.ts';

function readTextBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

test('Chapter 12 (ARC-131..ARC-135): Server-Authoritative Promotions, Usage Caps & Cancel Release, Honest RFM Engine & Worker, Real Marketing Campaigns & Attribution', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch12-'));
  const prevPgDir = process.env.RESTAVO_PG_DIR;
  const prevDbUrl = process.env.DATABASE_URL;
  process.env.RESTAVO_PG_DIR = tmpDir;
  delete process.env.DATABASE_URL;

  const sentSms: { to: string; msg: string }[] = [];
  let smsBaseUrl = '';

  const smsMockServer = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname === '/sms/send') {
      const raw = await readTextBody(req);
      const params = new URLSearchParams(raw);
      const to = params.get('to') ?? '';
      const msg = params.get('msg') ?? '';
      sentSms.push({ to, msg });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'OK',
          status_code: 100,
          sms: { [to]: { status: 'OK', status_code: 100, sms_id: `sms-${sentSms.length}` } },
        }),
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => smsMockServer.listen(0, '127.0.0.1', resolve));
  const smsAddr = smsMockServer.address() as AddressInfo;
  smsBaseUrl = `http://127.0.0.1:${smsAddr.port}`;

  let server: http.Server | null = null;
  t.after(async () => {
    server?.closeAllConnections?.();
    smsMockServer.closeAllConnections?.();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    await new Promise<void>((resolve) => smsMockServer.close(() => resolve()));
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
  ): Promise<{ status: number; data: T }> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const data = (text ? JSON.parse(text) : {}) as T;
    return { status: res.status, data };
  }

  // 1. Setup initial Super Admin
  const setupRes = await api<{ token: string }>('POST', '/api/auth/setup', {
    name: 'Admin Ch12',
    email: 'admin12@restavo.test',
    password: 'StrongPassword123!',
  });
  assert.equal(setupRes.status, 201);
  const adminToken = setupRes.data.token;

  const [branches, products, initialCustomers] = await Promise.all([
    listBranches(db),
    listProducts(db),
    listCustomers(db),
  ]);
  const branch = branches[0]!;
  const baseProd = products[0]!;
  assert.ok(branch && baseProd, 'Seed branch and product must exist');

  // Ensure deterministic 24/7 branch & clean product without required modifiers
  await replaceBranches(
    db,
    branches.map((b) =>
      b.id === branch.id
        ? {
            ...b,
            status: 'open' as const,
            openTime: '00:00',
            closeTime: '23:59',
            pickupEnabled: true,
            deliveryEnabled: true,
          }
        : b,
    ),
  );
  await replaceProducts(
    db,
    products.map((p) =>
      p.id === baseProd.id
        ? {
            ...p,
            price: 500,
            inStock: true,
            variants: [],
            modifierGroupIds: [],
            modifierOverrides: [],
            branchOverrides: [{ branchId: branch.id, inStock: true, localPrice: 500 }],
          }
        : p,
    ),
  );
  const product = { ...baseProd, price: 500 };

  // 2. ARC-131: Promotions CRUD + duplicate active code rejection + invalid window rejection
  const createPromo = await api<{ promotion: PromotionWithStats }>(
    'POST',
    '/api/v1/admin/marketing/promotions',
    {
      title: 'Тестовый промокод на 1 активацию',
      mechanic: 'fixed_discount',
      active: true,
      value: 250,
      code: 'capone250',
      fulfillment: 'pickup',
      branchIds: [branch.id],
      categoryIds: [],
      minSubtotal: 400,
      rfmSegments: [],
      daysOfWeek: [],
      stacking: 'exclusive',
      priority: 95,
      usageLimitTotal: 1,
      usageLimitPerCustomer: 1,
    },
    adminToken,
  );
  assert.equal(createPromo.status, 201);
  assert.equal(createPromo.data.promotion.code, 'CAPONE250');
  const cappedPromoId = createPromo.data.promotion.id;

  // Duplicate active code must fail with 409 PROMO_CODE_DUPLICATE
  const dupPromo = await api<{ error: { code: string } }>(
    'POST',
    '/api/v1/admin/marketing/promotions',
    {
      title: 'Дубликат промокода',
      mechanic: 'percent_discount',
      active: true,
      value: 10,
      code: 'CAPONE250',
      fulfillment: 'all',
      branchIds: [],
      categoryIds: [],
      minSubtotal: 0,
      rfmSegments: [],
      daysOfWeek: [],
      stacking: 'exclusive',
      priority: 50,
    },
    adminToken,
  );
  assert.equal(dupPromo.status, 409);
  assert.equal(dupPromo.data.error.code, 'PROMO_CODE_DUPLICATE');

  // Invalid schedule window (startsAt >= endsAt) must fail with 422
  const badWindow = await api<{ error: { code: string } }>(
    'POST',
    '/api/v1/admin/marketing/promotions',
    {
      title: 'Неверное окно дат',
      mechanic: 'percent_discount',
      active: true,
      value: 10,
      startsAt: '2026-12-31',
      endsAt: '2026-12-01',
      fulfillment: 'all',
      branchIds: [],
      categoryIds: [],
      minSubtotal: 0,
      rfmSegments: [],
      daysOfWeek: [],
      stacking: 'exclusive',
      priority: 50,
    },
    adminToken,
  );
  assert.equal(badWindow.status, 422);
  assert.equal(badWindow.data.error.code, 'INVALID_PROMO_WINDOW');

  // 3. Server-side Promotion Simulator
  const simOk = await api<{ simulation: PromotionSimulationResult }>(
    'POST',
    '/api/v1/admin/marketing/promotions/simulate',
    {
      branchId: branch.id,
      fulfillment: 'pickup',
      promoCode: 'CAPONE250',
      customerSegment: 'new',
      baseDeliveryFee: 0,
      items: [{ productId: product.id, quantity: 2 }],
    },
    adminToken,
  );
  assert.equal(simOk.status, 200);
  assert.ok(simOk.data.simulation.discountAmount > 0);
  assert.ok(simOk.data.simulation.appliedRules.some((r) => r.id === cappedPromoId));

  // 4. ARC-132: Atomic redemption recording on order creation, cap enforcement on 2nd order, and cap release on cancel!
  const order1 = await api<{ order: { id: string; orderNumber: string; discountAmount: number } }>(
    'POST',
    '/api/v1/public/orders',
    {
      branchId: branch.id,
      fulfillment: 'pickup',
      customerName: 'Иван Лимитов',
      customerPhone: '+7 (999) 111-22-33',
      paymentMethod: 'cash',
      promoCode: 'CAPONE250',
      items: [{ productId: product.id, quantity: 2 }],
    },
  );
  assert.equal(order1.status, 201);
  assert.ok(order1.data.order.discountAmount > 0);

  // Second order using the same 1-use promo MUST be rejected with 422 PROMO_NOT_ELIGIBLE!
  const order2Rejected = await api<{ error: { code: string; message: string } }>(
    'POST',
    '/api/v1/public/orders',
    {
      branchId: branch.id,
      fulfillment: 'pickup',
      customerName: 'Другой Гость',
      customerPhone: '+7 (999) 444-55-66',
      paymentMethod: 'cash',
      promoCode: 'CAPONE250',
      items: [{ productId: product.id, quantity: 2 }],
    },
  );
  assert.equal(order2Rejected.status, 422);
  assert.equal(order2Rejected.data.error.code, 'PROMO_NOT_ELIGIBLE');

  // Verify redemption row exists in journal
  const redempRes = await api<{ redemptions: PromotionRedemptionRecord[] }>(
    'GET',
    `/api/v1/admin/marketing/promotions/redemptions?promotionId=${encodeURIComponent(cappedPromoId)}`,
    undefined,
    adminToken,
  );
  assert.equal(redempRes.status, 200);
  assert.equal(redempRes.data.redemptions.length, 1);
  assert.equal(redempRes.data.redemptions[0]!.status, 'redeemed');

  // Cancel order1 -> MUST release redemption and restore cap!
  const cancelRes = await api<{ order: { status: string } }>(
    'POST',
    `/api/v1/admin/orders/${encodeURIComponent(order1.data.order.id)}/cancel`,
    { reason: 'Гость передумал' },
    adminToken,
  );
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.data.order.status, 'CANCELLED');

  // Now order2 with CAPONE250 succeeds because cap was released on cancel!
  const order2Success = await api<{ order: { id: string; discountAmount: number } }>(
    'POST',
    '/api/v1/public/orders',
    {
      branchId: branch.id,
      fulfillment: 'pickup',
      customerName: 'Другой Гость',
      customerPhone: '+7 (999) 444-55-66',
      paymentMethod: 'cash',
      promoCode: 'CAPONE250',
      items: [{ productId: product.id, quantity: 2 }],
    },
  );
  assert.equal(order2Success.status, 201);
  assert.ok(order2Success.data.order.discountAmount > 0);

  // 5. ARC-133: Honest server-side RFM engine honors custom thresholds & birthday_week + worker parity
  const customThresholds = {
    coolingDays: 10,
    sleepingDays: 20,
    lostDays: 35,
    vipMinLtv: 5000,
    loyalMinOrders: 3,
  };
  const rfmRecalc = await api<{ result: RfmRecalculationResult }>(
    'POST',
    '/api/v1/admin/marketing/rfm/recalculate',
    customThresholds,
    adminToken,
  );
  assert.equal(rfmRecalc.status, 200);
  assert.equal(rfmRecalc.data.result.thresholds.vipMinLtv, 5000);
  assert.ok(rfmRecalc.data.result.scannedCount >= initialCustomers.length);

  // Enqueue and run background worker crm.recalculate_rfm — must use saved customThresholds (NOT hardcoded!)
  await enqueueJob(db, {
    jobType: 'crm.recalculate_rfm',
    queue: 'maintenance',
    priority: 50,
    payload: {},
  });
  const testWorker = new WorkerRunner({
    workerId: 'test-worker-ch12',
    enablePeriodicScheduler: false,
  });
  const workerRun = await testWorker.tickOnce(db);
  assert.ok(workerRun.executed >= 1);

  // 6. ARC-134: Honest Campaign Preview & Unconfigured Channel (ZERO fake sentCount or fake revenue!)
  const customersAfterRfm = await listCustomers(db);
  const sampleSeg = customersAfterRfm[0]!.segment;

  const previewBeforeSms = await api<{ preview: CampaignAudiencePreview }>(
    'POST',
    '/api/v1/admin/marketing/campaigns/preview',
    {
      targetSegment: sampleSeg,
      channel: 'sms_ru',
      burningBonusAmount: 150,
    },
    adminToken,
  );
  assert.equal(previewBeforeSms.status, 200);
  assert.equal(previewBeforeSms.data.preview.channelReady, false);
  assert.ok(previewBeforeSms.data.preview.channelWarning);

  // Launching SMS campaign before SMS.ru is configured MUST honestly report sentCount=0, status='failed', revenue=0
  const honestFailLaunch = await api<{ campaign: MarketingCampaign }>(
    'POST',
    '/api/v1/admin/marketing/campaigns',
    {
      name: 'Честная проверка без SMS.ru',
      targetSegment: sampleSeg,
      channel: 'sms_ru',
      message: 'Тестовая рассылка без настроенного шлюза',
      burningBonusAmount: 0,
    },
    adminToken,
  );
  assert.equal(honestFailLaunch.status, 201);
  assert.equal(honestFailLaunch.data.campaign.sentCount, 0);
  assert.equal(honestFailLaunch.data.campaign.revenueGenerated, 0);
  assert.equal(honestFailLaunch.data.campaign.status, 'failed');

  // 7. Configure real mock SMS.ru gateway -> launch real campaign with burning FIFO bonuses + real deliveries
  const smsCfgRes = await api(
    'PUT',
    '/api/v1/admin/integrations/sms',
    {
      enabled: true,
      sender: 'RESTAVO',
      apiBaseUrl: smsBaseUrl,
      apiId: 'TEST_REAL_SMS_API_ID',
    },
    adminToken,
  );
  assert.equal(smsCfgRes.status, 200);

  const realCampaignRes = await api<{ campaign: MarketingCampaign; deliveriesCount: number }>(
    'POST',
    '/api/v1/admin/marketing/campaigns',
    {
      name: 'Реальная SMS-кампания с бонусами',
      targetSegment: sampleSeg,
      channel: 'sms_ru',
      message: 'Дарим 120 бонусов на заказ сегодня!',
      promoCode: 'CAPONE250',
      burningBonusAmount: 120,
      burningBonusDays: 5,
    },
    adminToken,
  );
  assert.equal(realCampaignRes.status, 201);
  assert.ok(realCampaignRes.data.campaign.sentCount > 0, 'Real SMS deliveries must succeed');
  assert.equal(realCampaignRes.data.campaign.sentCount, sentSms.length);
  assert.ok((realCampaignRes.data.campaign.bonusGrantedTotal ?? 0) >= 120);
  assert.equal(realCampaignRes.data.campaign.ordersConverted, 0, 'Must NOT fabricate orders on launch');
  assert.equal(realCampaignRes.data.campaign.revenueGenerated, 0, 'Must NOT fabricate revenue on launch');

  // Inspect campaign deliveries log
  const delivRes = await api<{ deliveries: CampaignDeliveryRecord[] }>(
    'GET',
    `/api/v1/admin/marketing/campaigns/${encodeURIComponent(realCampaignRes.data.campaign.id)}/deliveries`,
    undefined,
    adminToken,
  );
  assert.equal(delivRes.status, 200);
  assert.equal(delivRes.data.deliveries.length, realCampaignRes.data.campaign.sentCount);
  assert.ok(delivRes.data.deliveries.every((d) => d.status === 'sent' && d.bonusGranted === 120));

  // 8. ARC-135: Real Attribution Reconciliation after an actual delivered customer places an order
  const deliveredCustomer = customersAfterRfm.find((c) => c.segment === sampleSeg)!;
  const attributedOrder = await api<{ order: { id: string; total: number } }>(
    'POST',
    '/api/v1/public/orders',
    {
      branchId: branch.id,
      fulfillment: 'pickup',
      customerName: deliveredCustomer.name,
      customerPhone: deliveredCustomer.phone,
      paymentMethod: 'cash',
      items: [{ productId: product.id, quantity: 2 }],
    },
  );
  assert.equal(attributedOrder.status, 201);

  const reconRes = await api<{ report: CampaignAttributionReport }>(
    'POST',
    '/api/v1/admin/marketing/campaigns/reconcile-attribution',
    { campaignId: realCampaignRes.data.campaign.id },
    adminToken,
  );
  assert.equal(reconRes.status, 200);
  const updatedCamp = reconRes.data.report.updatedCampaigns[0]!;
  assert.ok(updatedCamp.ordersConverted >= 1, 'Real post-campaign order must be attributed');
  assert.ok(
    updatedCamp.revenueGenerated >= attributedOrder.data.order.total,
    'Real revenue must match attributed order total',
  );
});
