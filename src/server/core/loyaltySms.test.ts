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
  getCustomerById,
  initDb,
  listBranches,
  listProducts,
  replaceProducts,
  replacePromotions,
  updateOrderPaymentStatus,
} from '../db.ts';
import { creditBonusLotTx } from './bonusLedger.ts';
import type {
  BonusLedgerEntryRecord,
  BonusProgramConfig,
  BonusReconciliationReport,
  CheckoutConfirmResponse,
  CheckoutQuoteSnapshot,
  GuestProfileSnapshot,
  GuestSessionRecord,
  LoyaltyTierSimulationResult,
  SmsDeliveryLogRecord,
  SmsGatewayConfig,
} from '../../types/domain.ts';

function readTextBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

test('Chapter 11 (ARC-122, ARC-126..ARC-130): Honest SMS.ru Auth, Managed Sessions, Concurrent Bonus Hold Protection, Paid-Only Tiers, FIFO Expiration Protecting Holds, Reconciliation & Mass Adjust', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch11-'));
  const prevPgDir = process.env.RESTAVO_PG_DIR;
  const prevDbUrl = process.env.DATABASE_URL;
  process.env.RESTAVO_PG_DIR = tmpDir;
  delete process.env.DATABASE_URL;

  // Local mock SMS.ru server capturing real outgoing SMS messages
  const sentSms: { to: string; msg: string; from?: string; apiId: string }[] = [];
  let smsBalanceRub = 412.5;
  let smsBaseUrl = '';

  const smsMockServer = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const method = req.method || 'GET';

    if (method === 'GET' && url.pathname === '/my/balance') {
      const apiId = url.searchParams.get('api_id') ?? '';
      if (!apiId || apiId === 'BAD_KEY') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ERROR', status_code: 200, status_text: 'Неправильный api_id' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'OK', status_code: 100, balance: smsBalanceRub }));
      return;
    }

    if (method === 'POST' && url.pathname === '/sms/send') {
      const raw = await readTextBody(req);
      const params = new URLSearchParams(raw);
      const apiId = params.get('api_id') ?? '';
      const to = params.get('to') ?? '';
      const msg = params.get('msg') ?? '';
      const from = params.get('from') ?? undefined;
      sentSms.push({ to, msg, from, apiId });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'OK',
          status_code: 100,
          sms: {
            [to]: { status: 'OK', status_code: 100, sms_id: `smsru-test-${sentSms.length}` },
          },
          balance: smsBalanceRub,
        }),
      );
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ERROR', status_code: 404 }));
  });

  await new Promise<void>((resolve) => smsMockServer.listen(0, '127.0.0.1', resolve));
  smsBaseUrl = `http://127.0.0.1:${(smsMockServer.address() as AddressInfo).port}`;

  await closeDb();
  const db = await initDb();
  const { app } = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  t.after(async () => {
    server.closeAllConnections?.();
    smsMockServer.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => smsMockServer.close(() => resolve()));
    await closeDb();
    if (prevPgDir !== undefined) process.env.RESTAVO_PG_DIR = prevPgDir;
    else delete process.env.RESTAVO_PG_DIR;
    if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function apiJson<T>(
    pathname: string,
    opts: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<{ status: number; data: T }> {
    const res = await fetch(`${baseUrl}${pathname}`, {
      method: opts.method ?? 'GET',
      headers: {
        ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.headers ?? {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    const data = (text ? JSON.parse(text) : {}) as T;
    return { status: res.status, data };
  }

  // Bootstrap initial SUPER_ADMIN
  const setupRes = await apiJson<{ token: string }>('/api/v1/auth/setup', {
    method: 'POST',
    body: {
      name: 'Владелец Тест',
      email: 'owner-ch11@restavo.test',
      password: 'StrongPassword#2026!',
    },
  });
  assert.equal(setupRes.status, 201);
  const adminToken = setupRes.data.token;

  await db.query("UPDATE branches SET open_time = '00:00', close_time = '23:59', status = 'open'");
  const branches = await listBranches(db);
  const products = await listProducts(db);
  assert.ok(branches.length > 0 && products.length > 0);
  const branchId = branches[0].id;
  const baseProd =
    products.find((p) => p.inStock && (!p.modifierGroupIds || p.modifierGroupIds.length === 0)) ??
    products[0];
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
            branchOverrides: [{ branchId, inStock: true, price: 500 }],
          }
        : p,
    ),
  );
  await replacePromotions(db, []);
  const product = { ...baseProd, price: 500 };
  const productVariantId: string | undefined = undefined;

  // =========================================================================
  // 1. ARC-122: Honest SMS.ru Gateway — 503 when unconfigured & ZERO demoCode
  // =========================================================================
  const unconfiguredOtp = await apiJson<{ error?: { code?: string }; demoCode?: string }>(
    '/api/public/guest/request-code',
    {
      method: 'POST',
      body: { phone: '+7 (999) 555-01-99' },
    },
  );
  assert.equal(unconfiguredOtp.status, 503);
  assert.equal(unconfiguredOtp.data.error?.code, 'SMS_GATEWAY_NOT_CONFIGURED');
  assert.equal('demoCode' in unconfiguredOtp.data, false);
  assert.equal(unconfiguredOtp.data.demoCode, undefined);

  // Admin configures SMS.ru with real secret in Vault
  const saveSmsRes = await apiJson<{ config: SmsGatewayConfig }>('/api/v1/admin/integrations/sms', {
    method: 'PUT',
    token: adminToken,
    body: {
      enabled: true,
      sender: 'RESTAVO',
      apiBaseUrl: smsBaseUrl,
      apiId: 'SMSRU-SECRET-API-ID-987654',
      requireAuthForCheckout: false,
      otpRateLimitPerPhone: 3,
      otpRateLimitPerIp: 20,
    },
  });
  assert.equal(saveSmsRes.status, 200);
  assert.equal(saveSmsRes.data.config.enabled, true);
  assert.equal(saveSmsRes.data.config.apiIdConfigured, true);
  assert.ok(saveSmsRes.data.config.apiIdMasked.length > 0);
  assert.equal(saveSmsRes.data.config.apiIdMasked.includes('SMSRU-SECRET-API-ID-987654'), false);

  // Test connection checks /my/balance
  const testSmsRes = await apiJson<{
    result: { ok: boolean; balanceRub?: number; details: string };
    config: SmsGatewayConfig;
  }>('/api/v1/admin/integrations/sms/test', {
    method: 'POST',
    token: adminToken,
    body: {},
  });
  assert.equal(testSmsRes.status, 200);
  assert.equal(testSmsRes.data.result.ok, true);
  assert.equal(testSmsRes.data.result.balanceRub, 412.5);

  // Guest requests OTP — sent via SMS.ru HTTP, NEVER leaked as demoCode in API response
  const otpReq = await apiJson<{ ok: boolean; formattedPhone: string; demoCode?: string }>(
    '/api/public/guest/request-code',
    {
      method: 'POST',
      body: { phone: '+7 (999) 555-01-01' },
    },
  );
  assert.equal(otpReq.status, 200);
  assert.equal(otpReq.data.ok, true);
  assert.equal('demoCode' in otpReq.data, false);
  assert.equal(sentSms.length, 1);
  const codeMatch = sentSms[0].msg.match(/\b(\d{6})\b/);
  assert.ok(codeMatch, 'SMS.ru payload must contain 6-digit OTP code');
  const otpCode = codeMatch[1];

  // Guest verifies OTP -> receives managed revocable session token + welcome points
  const verifyRes = await apiJson<{
    token: string;
    welcomeGranted: number;
    profile: GuestProfileSnapshot;
  }>('/api/public/guest/verify-code', {
    method: 'POST',
    body: { phone: '+7 (999) 555-01-01', code: otpCode, name: 'Алина Тест' },
  });
  assert.equal(verifyRes.status, 200);
  const guestToken1 = verifyRes.data.token;
  const customerId = verifyRes.data.profile.customer.id;
  assert.ok(guestToken1.length > 20);
  assert.ok(verifyRes.data.welcomeGranted > 0);
  assert.equal(verifyRes.data.profile.customer.bonusBalance, verifyRes.data.welcomeGranted);

  // Managed sessions & identities
  const sessList = await apiJson<{ sessions: GuestSessionRecord[] }>('/api/v1/public/guest/sessions', {
    token: guestToken1,
  });
  assert.equal(sessList.status, 200);
  assert.equal(sessList.data.sessions.length, 1);
  assert.equal(sessList.data.sessions[0].isCurrent, true);

  const idList = await apiJson<{ identities: { identityType: string; identityValue: string }[] }>(
    '/api/v1/public/guest/identities',
    { token: guestToken1 },
  );
  assert.equal(idList.status, 200);
  assert.ok(idList.data.identities.some((i) => i.identityType === 'phone' && i.identityValue === '79995550101'));

  // Logout immediately revokes managed session token
  const logoutRes = await apiJson<{ ok: boolean; revokedCount: number }>('/api/v1/public/guest/logout', {
    method: 'POST',
    token: guestToken1,
    body: { allDevices: false },
  });
  assert.equal(logoutRes.status, 200);
  assert.equal(logoutRes.data.revokedCount, 1);

  const afterLogoutMe = await apiJson('/api/public/guest/me', { token: guestToken1 });
  assert.equal(afterLogoutMe.status, 401);

  // Re-login to obtain a fresh active session for subsequent checkout tests
  const otpReq2 = await apiJson<{ ok: boolean }>('/api/public/guest/request-code', {
    method: 'POST',
    body: { phone: '+7 (999) 555-01-01' },
  });
  assert.equal(otpReq2.status, 200);
  const otpCode2 = sentSms[sentSms.length - 1].msg.match(/\b(\d{6})\b/)![1];
  const verifyRes2 = await apiJson<{ token: string; profile: GuestProfileSnapshot }>(
    '/api/public/guest/verify-code',
    {
      method: 'POST',
      body: { phone: '+7 (999) 555-01-01', code: otpCode2 },
    },
  );
  assert.equal(verifyRes2.status, 200);
  const guestToken = verifyRes2.data.token;

  // Enforce per-phone OTP rate limit (limit is 3; 2 already sent on this phone -> 3rd succeeds, 4th returns 429)
  const otpReq3 = await apiJson<{ ok: boolean }>('/api/public/guest/request-code', {
    method: 'POST',
    body: { phone: '+7 (999) 555-01-01' },
  });
  assert.equal(otpReq3.status, 200);
  const otpReq4 = await apiJson<{ error?: { code?: string } }>('/api/public/guest/request-code', {
    method: 'POST',
    body: { phone: '+7 (999) 555-01-01' },
  });
  assert.equal(otpReq4.status, 429);
  assert.equal(otpReq4.data.error?.code, 'OTP_PHONE_RATE_LIMITED');

  // Verify SMS logs captured both sent and rate_limited events
  const smsLogs = await apiJson<{ logs: SmsDeliveryLogRecord[] }>('/api/v1/admin/integrations/sms/logs', {
    token: adminToken,
  });
  assert.equal(smsLogs.status, 200);
  assert.ok(smsLogs.data.logs.some((l) => l.status === 'sent'));
  assert.ok(smsLogs.data.logs.some((l) => l.status === 'rate_limited'));

  // Create a valid quote first, then enable requireAuthForCheckout and verify BOTH quote & confirm reject anonymous requests with 401 GUEST_AUTH_REQUIRED
  const preAuthQuote = await apiJson<{ quote: CheckoutQuoteSnapshot }>('/api/v1/public/quote', {
    method: 'POST',
    body: {
      branchId,
      fulfillment: 'pickup',
      paymentMethod: 'cash',
      items: [{ productId: product.id, variantId: productVariantId, quantity: 2 }],
    },
  });
  assert.equal(preAuthQuote.status, 201);

  await apiJson('/api/v1/admin/integrations/sms', {
    method: 'PUT',
    token: adminToken,
    body: { requireAuthForCheckout: true },
  });
  const anonQuote = await apiJson<{ error?: { code?: string } }>('/api/v1/public/quote', {
    method: 'POST',
    body: {
      branchId,
      fulfillment: 'pickup',
      paymentMethod: 'cash',
      items: [{ productId: product.id, variantId: productVariantId, quantity: 2 }],
    },
  });
  assert.equal(anonQuote.status, 401);
  assert.equal(anonQuote.data.error?.code, 'GUEST_AUTH_REQUIRED');

  const anonConfirm = await apiJson<{ error?: { code?: string } }>('/api/v1/public/checkout/confirm', {
    method: 'POST',
    headers: { 'Idempotency-Key': `anon-block-${Date.now()}` },
    body: {
      quoteId: preAuthQuote.data.quote.quoteId,
      quoteHash: preAuthQuote.data.quote.quoteHash,
      customerName: 'Аноним',
      customerPhone: '+7 (999) 111-22-33',
      paymentMethod: 'cash',
    },
  });
  assert.equal(anonConfirm.status, 401);
  assert.equal(anonConfirm.data.error?.code, 'GUEST_AUTH_REQUIRED');

  // Turn requireAuthForCheckout back off
  await apiJson('/api/v1/admin/integrations/sms', {
    method: 'PUT',
    token: adminToken,
    body: { requireAuthForCheckout: false },
  });

  // =========================================================================
  // 2. ARC-128: Concurrent Bonus Spend Protection (Hold -> Release / Capture)
  // =========================================================================
  // Top up guest balance so they have plenty of points (exact known balance)
  const beforeBalance = (await getCustomerById(db, customerId))!.bonusBalance;
  const spendTarget = beforeBalance; // try to spend the entire available balance in 2 concurrent checkouts!

  // Ensure maxPayPercent allows spending spendTarget on a 4x order
  await apiJson<{ program: BonusProgramConfig }>('/api/v1/admin/loyalty/program', {
    method: 'PUT',
    token: adminToken,
    body: { maxPayPercent: 50, allowSpendingWithPromos: true, allowSpendingOnDelivery: false },
  });

  const qtyForSpend = Math.max(2, Math.ceil((spendTarget * 2.5) / Math.max(100, product.price)));
  const q1 = await apiJson<{ quote: CheckoutQuoteSnapshot }>('/api/v1/public/quote', {
    method: 'POST',
    token: guestToken,
    body: {
      branchId,
      fulfillment: 'pickup',
      paymentMethod: 'cash',
      items: [{ productId: product.id, variantId: productVariantId, quantity: qtyForSpend }],
      bonusToSpend: spendTarget,
    },
  });
  const q2 = await apiJson<{ quote: CheckoutQuoteSnapshot }>('/api/v1/public/quote', {
    method: 'POST',
    token: guestToken,
    body: {
      branchId,
      fulfillment: 'pickup',
      paymentMethod: 'cash',
      items: [{ productId: product.id, variantId: productVariantId, quantity: qtyForSpend }],
      bonusToSpend: spendTarget,
    },
  });
  assert.equal(q1.status, 201);
  assert.equal(q2.status, 201);
  assert.equal(q1.data.quote.bonusSpent, spendTarget);
  assert.equal(q2.data.quote.bonusSpent, spendTarget);

  // Fire BOTH checkouts concurrently!
  const [c1, c2] = await Promise.all([
    apiJson<CheckoutConfirmResponse & { error?: { code?: string } }>('/api/v1/public/checkout/confirm', {
      method: 'POST',
      token: guestToken,
      headers: { 'Idempotency-Key': `race-1-${Date.now()}` },
      body: {
        quoteId: q1.data.quote.quoteId,
        quoteHash: q1.data.quote.quoteHash,
        customerName: 'Алина Тест',
        customerPhone: '+7 (999) 555-01-01',
        paymentMethod: 'cash',
      },
    }),
    apiJson<CheckoutConfirmResponse & { error?: { code?: string } }>('/api/v1/public/checkout/confirm', {
      method: 'POST',
      token: guestToken,
      headers: { 'Idempotency-Key': `race-2-${Date.now()}` },
      body: {
        quoteId: q2.data.quote.quoteId,
        quoteHash: q2.data.quote.quoteHash,
        customerName: 'Алина Тест',
        customerPhone: '+7 (999) 555-01-01',
        paymentMethod: 'cash',
      },
    }),
  ]);

  const statuses = [c1.status, c2.status].sort();
  assert.deepEqual(statuses, [201, 409], 'Exactly one concurrent bonus checkout must succeed and the other must fail with 409');
  const winner = c1.status === 201 ? c1 : c2;
  const loser = c1.status === 409 ? c1 : c2;
  assert.ok(
    loser.data.error?.code === 'INSUFFICIENT_BONUS_BALANCE' || loser.data.error?.code === 'QUOTE_STALE',
    `Expected INSUFFICIENT_BONUS_BALANCE or QUOTE_STALE on losing concurrent checkout, got ${loser.data.error?.code}`,
  );

  // Guest balance must be 0 available and `spendTarget` held — NEVER negative!
  const heldCustomer = (await getCustomerById(db, customerId))!;
  assert.equal(heldCustomer.bonusBalance, 0);
  assert.equal(heldCustomer.bonusHeld, spendTarget);

  // Cancel winning order via HTTP admin cancel route -> hold must be released and full balance restored!
  const cancelRes = await apiJson<{ order: { status: string } }>(
    `/api/v1/admin/orders/${encodeURIComponent(winner.data.order.id)}/cancel`,
    {
      method: 'POST',
      token: adminToken,
      body: { reason: 'Отмена тестового заказа для проверки снятия резерва' },
    },
  );
  assert.equal(cancelRes.status, 200);
  const releasedCustomer = (await getCustomerById(db, customerId))!;
  assert.equal(releasedCustomer.bonusBalance, spendTarget);
  assert.equal(releasedCustomer.bonusHeld, 0);

  // =========================================================================
  // 3. ARC-129: FIFO Lot Expiration STRICTLY Protects Held Balances
  // =========================================================================
  // Credit a soonest-expiring lot of 400 Б (expires in 60s so FIFO selects it first on checkout)
  let soonExpiringLotId = '';
  await db.transaction(async (tx) => {
    const res = await creditBonusLotTx(tx, {
      customerId,
      amount: 400,
      entryType: 'earn',
      sourceType: 'promo_bonus',
      sourceRef: 'EXPIRING-TEST-LOT',
      expiresAtMs: Date.now() + 60_000,
      reason: 'Тестовая партия с ближайшим сроком сгорания',
      actorName: 'Тест',
      idempotencyKey: `test-exp-lot-${Date.now()}`,
    });
    assert.ok(res.lot, 'Expected newly created expiring lot');
    soonExpiringLotId = res.lot.id;
  });

  // Hold 250 Б via an active order -> FIFO holds 250 Б from the soonest-expiring 400 Б lot
  const qHold = await apiJson<{ quote: CheckoutQuoteSnapshot }>('/api/v1/public/quote', {
    method: 'POST',
    token: guestToken,
    body: {
      branchId,
      fulfillment: 'pickup',
      paymentMethod: 'cash',
      items: [{ productId: product.id, variantId: productVariantId, quantity: 1 }],
      bonusToSpend: 250,
    },
  });
  assert.equal(qHold.status, 201);
  const holdAmt = qHold.data.quote.bonusSpent;
  assert.ok(holdAmt > 0 && holdAmt < 400, `Expected holdAmt between 1 and 399, got ${holdAmt}`);

  const cHold = await apiJson<CheckoutConfirmResponse>('/api/v1/public/checkout/confirm', {
    method: 'POST',
    token: guestToken,
    headers: { 'Idempotency-Key': `exp-hold-${Date.now()}` },
    body: {
      quoteId: qHold.data.quote.quoteId,
      quoteHash: qHold.data.quote.quoteHash,
      customerName: 'Алина Тест',
      customerPhone: '+7 (999) 555-01-01',
      paymentMethod: 'cash',
    },
  });
  assert.equal(cHold.status, 201);

  // Simulate time passing so that lot is now expired WHILE the order is still active with holdAmt reserved!
  await db.query('UPDATE bonus_lots SET expires_at_ms = $1 WHERE id = $2', [
    Date.now() - 5_000,
    soonExpiringLotId,
  ]);

  // Run FIFO expiration now -> must ONLY expire the unheld remainder (400 - holdAmt) and protect holdAmt!
  const expireRes = await apiJson<{
    result: {
      expiredLotsCount: number;
      expiredPointsTotal: number;
      protectedHeldPoints: number;
    };
  }>('/api/v1/admin/loyalty/expire-now', {
    method: 'POST',
    token: adminToken,
  });
  assert.equal(expireRes.status, 200);
  assert.equal(expireRes.data.result.expiredPointsTotal, 400 - holdAmt);
  assert.equal(expireRes.data.result.protectedHeldPoints, holdAmt);

  // Now mark that order paid & delivered -> captures the protected held amount cleanly!
  await updateOrderPaymentStatus(db, cHold.data.order.id, 'paid', 'Тест-оператор', 'Подтверждение оплаты');
  const afterCaptureCust = (await getCustomerById(db, customerId))!;
  assert.equal(afterCaptureCust.bonusHeld, 0);

  // =========================================================================
  // 4. ARC-126 & ARC-127: Paid-Only Tiers, Simulator & Manual Tier Override
  // =========================================================================
  const simRes = await apiJson<{ simulation: LoyaltyTierSimulationResult }>(
    '/api/v1/admin/loyalty/tiers/simulate',
    {
      method: 'POST',
      token: adminToken,
      body: {
        paidSpentTotal: 25000,
        paidOrdersCount: 8,
        sampleOrderTotal: 2000,
      },
    },
  );
  assert.equal(simRes.status, 200);
  assert.ok(simRes.data.simulation.cashbackPercent >= 5);
  assert.ok(simRes.data.simulation.estimatedOrderCashback > 0);

  // Manual tier override takes precedence on guest profile
  const programRes = await apiJson<{ program: BonusProgramConfig }>('/api/v1/admin/loyalty/program', {
    token: adminToken,
  });
  const topTier = programRes.data.program.tiers[programRes.data.program.tiers.length - 1];
  const overrideRes = await apiJson<{ override: { tierName: string; active: boolean } }>(
    `/api/v1/admin/customers/${encodeURIComponent(customerId)}/tier-override`,
    {
      method: 'POST',
      token: adminToken,
      body: {
        tierName: topTier.name,
        reason: 'VIP-партнёр ресторана',
        expiresInDays: 30,
      },
    },
  );
  assert.equal(overrideRes.status, 201);
  assert.equal(overrideRes.data.override.tierName, topTier.name);

  const meRes = await apiJson<{ profile: GuestProfileSnapshot }>('/api/public/guest/me', {
    token: guestToken,
  });
  assert.equal(meRes.status, 200);
  assert.equal(meRes.data.profile.tier.name, topTier.name);
  assert.equal(meRes.data.profile.tier.cashbackPercent, topTier.cashbackPercent);

  // =========================================================================
  // 5. ARC-130: Immutable Ledger, Reconciliation & Mass Adjustment
  // =========================================================================
  const previewRes = await apiJson<{
    preview: { affectedCount: number; totalNetDelta: number; items: { customerId: string }[] };
  }>('/api/v1/admin/loyalty/mass-adjust/preview', {
    method: 'POST',
    token: adminToken,
    body: {
      customerIds: [customerId],
      delta: 120,
      reason: 'Бонус за участие в тестировании',
      expirationDays: 60,
    },
  });
  assert.equal(previewRes.status, 200);
  assert.equal(previewRes.data.preview.affectedCount, 1);
  assert.equal(previewRes.data.preview.totalNetDelta, 120);

  const execRes = await apiJson<{
    result: { appliedCount: number; totalDelta: number; batchId: string };
  }>('/api/v1/admin/loyalty/mass-adjust/execute', {
    method: 'POST',
    token: adminToken,
    body: {
      customerIds: [customerId],
      delta: 120,
      reason: 'Бонус за участие в тестировании',
      expirationDays: 60,
    },
  });
  assert.equal(execRes.status, 201);
  assert.equal(execRes.data.result.appliedCount, 1);
  assert.equal(execRes.data.result.totalDelta, 120);

  const ledgerRes = await apiJson<{ entries: BonusLedgerEntryRecord[] }>(
    `/api/v1/admin/loyalty/ledger?customerId=${encodeURIComponent(customerId)}&limit=50`,
    { token: adminToken },
  );
  assert.equal(ledgerRes.status, 200);
  const entryTypes = new Set(ledgerRes.data.entries.map((e) => e.entryType));
  assert.ok(entryTypes.has('earn'));
  assert.ok(entryTypes.has('hold'));
  assert.ok(entryTypes.has('release'));
  assert.ok(entryTypes.has('capture'));
  assert.ok(entryTypes.has('expire'));
  assert.ok(entryTypes.has('manual_adjust'));

  // Final reconciliation MUST have 0 discrepancies!
  const reconcileRes = await apiJson<{ report: BonusReconciliationReport }>('/api/v1/admin/loyalty/reconcile', {
    token: adminToken,
  });
  assert.equal(reconcileRes.status, 200);
  assert.equal(reconcileRes.data.report.discrepanciesCount, 0);
});
