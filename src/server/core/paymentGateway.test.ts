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
  listCustomers,
  listProducts,
  replaceProducts,
  replacePromotions,
} from '../db.ts';
import { listJobs } from './jobQueue.ts';
import { computeTbankToken } from '../payments.ts';
import type {
  CheckoutConfirmResponse,
  CheckoutQuoteSnapshot,
  Order,
  PaymentAccountRecord,
  PaymentMethodsConfig,
  PaymentReconcileResult,
  PaymentSessionInfo,
  PaymentWebhookLogRecord,
  RefundOperationRecord,
} from '../../types/domain.ts';

interface MockProviderState {
  yookassaCreateMode: 'ok' | '503' | 'timeout';
  yookassaGetOverride: {
    status: string;
    paid: boolean;
    amountValue: string;
    currency?: string;
    test?: boolean;
  };
  yookassaRefundMode: 'ok' | '500' | '400';
  yookassaRefundIdempotencyKeys: string[];
  yookassaPaymentSeq: number;
  yookassaRefundSeq: number;
  tbankPaymentSeq: number;
  tbankGetStateStatus: string;
  tbankGetStateAmountKopecks: number;
  meCheckedCount: number;
  tbankStateCheckedCount: number;
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {});
      } catch {
        resolve({});
      }
    });
  });
}

test('Chapter 10 (ARC-109, ARC-111, ARC-112, ARC-114): Multi-Account Gateway, Method Rules, Strict Webhooks, Reconciliation, Iron Rule 5xx/Timeout & Honest Refunds', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch10-'));
  const prevPgDir = process.env.RESTAVO_PG_DIR;
  const prevDbUrl = process.env.DATABASE_URL;
  const prevTimeout = process.env.RESTAVO_PAYMENT_TIMEOUT_MS;
  process.env.RESTAVO_PG_DIR = tmpDir;
  delete process.env.DATABASE_URL;

  const mockState: MockProviderState = {
    yookassaCreateMode: 'ok',
    yookassaGetOverride: {
      status: 'succeeded',
      paid: true,
      amountValue: '1000.00',
      currency: 'RUB',
      test: false,
    },
    yookassaRefundMode: 'ok',
    yookassaRefundIdempotencyKeys: [],
    yookassaPaymentSeq: 0,
    yookassaRefundSeq: 0,
    tbankPaymentSeq: 0,
    tbankGetStateStatus: 'NEW',
    tbankGetStateAmountKopecks: 100_000,
    meCheckedCount: 0,
    tbankStateCheckedCount: 0,
  };

  // Controlled local mock HTTP server for YooKassa API v3 & T-Bank EACQ v2
  let mockBaseUrl = '';
  const mockServer = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const method = req.method || 'GET';

    // YooKassa: GET /v3/me
    if (method === 'GET' && url.pathname === '/v3/me') {
      mockState.meCheckedCount += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ account_id: 'shop-10001', status: 'enabled', test: false }));
      return;
    }

    // YooKassa: POST /v3/payments
    if (method === 'POST' && url.pathname === '/v3/payments') {
      if (mockState.yookassaCreateMode === '503') {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', code: 'internal_server_error', description: 'Upstream 503' }));
        return;
      }
      if (mockState.yookassaCreateMode === 'timeout') {
        await new Promise((r) => setTimeout(r, 700));
        if (!res.writableEnded) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id: 'late-pay' }));
        }
        return;
      }
      const body = await readJsonBody(req);
      mockState.yookassaPaymentSeq += 1;
      const extId = `yk-pay-${mockState.yookassaPaymentSeq}`;
      const amountObj = (body.amount ?? {}) as { value?: string; currency?: string };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: extId,
          status: 'pending',
          paid: false,
          amount: { value: amountObj.value || '1000.00', currency: amountObj.currency || 'RUB' },
          confirmation: {
            type: 'redirect',
            confirmation_url: `${mockBaseUrl}/checkout/${extId}`,
          },
        }),
      );
      return;
    }

    // YooKassa: GET /v3/payments/:id
    if (method === 'GET' && url.pathname.startsWith('/v3/payments/')) {
      const extId = url.pathname.slice('/v3/payments/'.length);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: extId,
          status: mockState.yookassaGetOverride.status,
          paid: mockState.yookassaGetOverride.paid,
          test: Boolean(mockState.yookassaGetOverride.test),
          amount: {
            value: mockState.yookassaGetOverride.amountValue,
            currency: mockState.yookassaGetOverride.currency || 'RUB',
          },
        }),
      );
      return;
    }

    // YooKassa: POST /v3/refunds
    if (method === 'POST' && url.pathname === '/v3/refunds') {
      const idemKey = String(req.headers['idempotence-key'] ?? '');
      mockState.yookassaRefundIdempotencyKeys.push(idemKey);
      if (mockState.yookassaRefundMode === '500') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', code: 'internal_server_error', description: 'YooKassa 500' }));
        return;
      }
      if (mockState.yookassaRefundMode === '400') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', code: 'invalid_request', description: 'Invalid refund request' }));
        return;
      }
      const body = await readJsonBody(req);
      mockState.yookassaRefundSeq += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: `yk-rfnd-${mockState.yookassaRefundSeq}`,
          status: 'succeeded',
          amount: body.amount,
        }),
      );
      return;
    }

    // T-Bank: POST /v2/Init
    if (method === 'POST' && url.pathname === '/v2/Init') {
      const body = await readJsonBody(req);
      mockState.tbankPaymentSeq += 1;
      const extId = `tb-pay-${mockState.tbankPaymentSeq}`;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          Success: true,
          ErrorCode: '0',
          PaymentId: extId,
          PaymentURL: `${mockBaseUrl}/tbank/${extId}`,
          Amount: body.Amount,
        }),
      );
      return;
    }

    // T-Bank: POST /v2/GetState
    if (method === 'POST' && url.pathname === '/v2/GetState') {
      mockState.tbankStateCheckedCount += 1;
      const body = await readJsonBody(req);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (String(body.PaymentId) === '0') {
        // Health-check probe returns T-Bank ErrorCode 204 ("Транзакция не найдена") when credentials & Token are valid
        res.end(
          JSON.stringify({
            Success: false,
            ErrorCode: '204',
            Message: 'Транзакция не найдена',
          }),
        );
        return;
      }
      res.end(
        JSON.stringify({
          Success: true,
          ErrorCode: '0',
          Status: mockState.tbankGetStateStatus,
          Amount: mockState.tbankGetStateAmountKopecks,
          PaymentId: body.PaymentId,
        }),
      );
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found in mock gateway' }));
  });

  await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  mockBaseUrl = `http://127.0.0.1:${(mockServer.address() as AddressInfo).port}`;

  await closeDb();
  const db = await initDb();
  const { app } = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  t.after(async () => {
    server.closeAllConnections?.();
    mockServer.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    await closeDb();
    if (prevPgDir !== undefined) process.env.RESTAVO_PG_DIR = prevPgDir;
    else delete process.env.RESTAVO_PG_DIR;
    if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
    if (prevTimeout !== undefined) process.env.RESTAVO_PAYMENT_TIMEOUT_MS = prevTimeout;
    else delete process.env.RESTAVO_PAYMENT_TIMEOUT_MS;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // Setup initial SUPER_ADMIN
  const setupRes = await fetch(`${baseUrl}/api/v1/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'owner-ch10@restavo.ru',
      name: 'Владелец Платежей',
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
  assert.ok(simpleProduct);

  // Set deterministic price = 500 RUB, clear auto-promos for exact 1000 RUB totals (qty 2)
  await replaceProducts(
    db,
    allProducts.map((p) =>
      p.id === simpleProduct.id
        ? {
            ...p,
            price: 500,
            inStock: true,
            modifierGroupIds: [],
            branchOverrides: [{ branchId: branch.id, inStock: true, price: 500 }],
          }
        : p,
    ),
  );
  await replacePromotions(db, []);

  // =========================================================================
  // 1. Multi-Account Payment Registry + Vault Security + Live Health Check (ARC-111)
  // =========================================================================
  const ykSecret = 'test_yookassa_super_secret_key_998877';
  const tbPassword = 'tbank_vault_password_554433';

  const createYkRes = await fetch(`${baseUrl}/api/v1/admin/payments/accounts`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      provider: 'yookassa',
      label: 'ЮKassa Основной (Филиал 1)',
      mode: 'live',
      branchIds: [branch.id],
      priority: 10,
      enabled: true,
      shopId: 'shop-10001',
      apiBaseUrl: mockBaseUrl,
      secretValue: ykSecret,
    }),
  });
  assert.equal(createYkRes.status, 201);
  const createYkBody = (await createYkRes.json()) as { account: PaymentAccountRecord };
  assert.equal(createYkBody.account.secretConfigured, true);
  assert.ok(createYkBody.account.secretMasked, 'Expected masked secret preview');
  assert.equal(JSON.stringify(createYkBody).includes(ykSecret), false, 'Plaintext secret must NEVER leak in response');

  const createTbRes = await fetch(`${baseUrl}/api/v1/admin/payments/accounts`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      provider: 'tbank_sbp',
      label: 'Т-Банк СБП (Филиал 1)',
      mode: 'live',
      branchIds: [branch.id],
      priority: 10,
      enabled: true,
      terminalKey: 'TERM-CH10-001',
      apiBaseUrl: mockBaseUrl,
      secretValue: tbPassword,
    }),
  });
  assert.equal(createTbRes.status, 201);
  const createTbBody = (await createTbRes.json()) as { account: PaymentAccountRecord };
  assert.equal(createTbBody.account.secretConfigured, true);
  assert.equal(JSON.stringify(createTbBody).includes(tbPassword), false, 'T-Bank password must NEVER leak');

  // Health check YooKassa account (real HTTP GET /v3/me)
  const testYkRes = await fetch(`${baseUrl}/api/v1/admin/payments/accounts/${createYkBody.account.id}/test`, {
    method: 'POST',
    headers: adminHeaders,
  });
  assert.equal(testYkRes.status, 200);
  const testYkBody = (await testYkRes.json()) as { ok: boolean; account: PaymentAccountRecord };
  assert.equal(testYkBody.ok, true);
  assert.equal(testYkBody.account.healthStatus, 'ok');
  assert.ok(mockState.meCheckedCount >= 1);

  // Health check T-Bank account (real HTTP POST /v2/GetState with SHA-256 Token)
  const testTbRes = await fetch(`${baseUrl}/api/v1/admin/payments/accounts/${createTbBody.account.id}/test`, {
    method: 'POST',
    headers: adminHeaders,
  });
  assert.equal(testTbRes.status, 200);
  const testTbBody = (await testTbRes.json()) as { ok: boolean; account: PaymentAccountRecord };
  assert.equal(testTbBody.ok, true);
  assert.equal(testTbBody.account.healthStatus, 'ok');
  assert.ok(mockState.tbankStateCheckedCount >= 1);

  // =========================================================================
  // 2. Payment Method Rules — Server-Side Enforcement (ARC-112)
  // =========================================================================
  const getMethodsRes = await fetch(`${baseUrl}/api/v1/admin/payments/methods`, { headers: adminHeaders });
  assert.equal(getMethodsRes.status, 200);
  const { config: initialMethodsConfig } = (await getMethodsRes.json()) as { config: PaymentMethodsConfig };

  // Restrict cash to minOrderRub = 2000
  const restrictedConfig: PaymentMethodsConfig = {
    ...initialMethodsConfig,
    rules: initialMethodsConfig.rules.map((m) =>
      m.method === 'cash' ? { ...m, minOrderRub: 2000 } : m,
    ),
  };
  const putMethodsRes = await fetch(`${baseUrl}/api/v1/admin/payments/methods`, {
    method: 'PUT',
    headers: adminHeaders,
    body: JSON.stringify(restrictedConfig),
  });
  assert.equal(putMethodsRes.status, 200);

  // Public endpoint exposes updated rules
  const pubMethodsRes = await fetch(`${baseUrl}/api/v1/public/payments/methods`);
  assert.equal(pubMethodsRes.status, 200);
  const { config: pubConfig } = (await pubMethodsRes.json()) as { config: PaymentMethodsConfig };
  assert.equal(pubConfig.rules.find((m) => m.method === 'cash')?.minOrderRub, 2000);

  // Attempt quote for 1000 RUB with cash -> MUST be rejected server-side with 422 PAYMENT_METHOD_NOT_ALLOWED
  const blockedQuoteRes = await fetch(`${baseUrl}/api/v1/public/quote`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      branchId: branch.id,
      fulfillment: 'pickup',
      paymentMethod: 'cash',
      items: [{ productId: simpleProduct.id, quantity: 2 }],
    }),
  });
  assert.equal(blockedQuoteRes.status, 422);
  const blockedBody = (await blockedQuoteRes.json()) as { error?: { code?: string }; code?: string };
  assert.equal(blockedBody.error?.code ?? blockedBody.code, 'PAYMENT_METHOD_NOT_ALLOWED');

  // Restore default payment methods config
  await fetch(`${baseUrl}/api/v1/admin/payments/methods`, {
    method: 'PUT',
    headers: adminHeaders,
    body: JSON.stringify(initialMethodsConfig),
  });

  // Helper to create quote + confirm online order
  async function createOnlineOrder(paymentMethod: 'online_yookassa' | 'online_tbank_sbp', phone: string) {
    const qRes = await fetch(`${baseUrl}/api/v1/public/quote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        branchId: branch.id,
        fulfillment: 'pickup',
        paymentMethod,
        customerPhone: phone,
        items: [{ productId: simpleProduct.id, quantity: 2 }],
      }),
    });
    assert.equal(qRes.status, 201, `Quote failed for ${paymentMethod}`);
    const { quote } = (await qRes.json()) as { quote: CheckoutQuoteSnapshot };
    assert.equal(quote.total, 1000);

    const cRes = await fetch(`${baseUrl}/api/v1/public/checkout/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': `idem-ch10-${paymentMethod}-${Date.now()}-${Math.random()}`,
      },
      body: JSON.stringify({
        quoteId: quote.quoteId,
        quoteHash: quote.quoteHash,
        customerName: 'Гость Тест Платежей',
        customerPhone: phone,
      }),
    });
    assert.equal(cRes.status, 201, `Confirm failed for ${paymentMethod}`);
    return (await cRes.json()) as CheckoutConfirmResponse;
  }

  // =========================================================================
  // 3. Strict T-Bank Webhooks: Bad Signature, AUTHORIZED != paid, Amount Mismatch, CONFIRMED, Duplicate (ARC-114)
  // =========================================================================
  const tbConfirm = await createOnlineOrder('online_tbank_sbp', '+79990001010');
  assert.ok(tbConfirm.paymentSession?.externalPaymentId);
  const tbExternalId = tbConfirm.paymentSession.externalPaymentId!;
  assert.equal(tbConfirm.order.paymentStatus, 'pending');

  // 3a. Invalid SHA-256 Token -> 403 INVALID_TOKEN
  const badSigRes = await fetch(`${baseUrl}/api/v1/webhooks/tbank`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      TerminalKey: 'TERM-CH10-001',
      OrderId: tbConfirm.order.orderNumber,
      Success: true,
      Status: 'CONFIRMED',
      PaymentId: tbExternalId,
      Amount: 100_000,
      Token: '0000000000000000000000000000000000000000000000000000000000000000',
    }),
  });
  assert.equal(badSigRes.status, 403);
  assert.equal((await getOrderById(db, tbConfirm.order.id))?.paymentStatus, 'pending');

  // 3b. Valid Token + AUTHORIZED -> MUST be 'authorized', NEVER 'paid'!
  const authPayload: Record<string, unknown> = {
    TerminalKey: 'TERM-CH10-001',
    OrderId: tbConfirm.order.orderNumber,
    Success: true,
    Status: 'AUTHORIZED',
    PaymentId: tbExternalId,
    Amount: 100_000,
  };
  authPayload.Token = computeTbankToken(authPayload, tbPassword);
  const authRes = await fetch(`${baseUrl}/api/v1/webhooks/tbank`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(authPayload),
  });
  assert.equal(authRes.status, 200);
  const orderAfterAuth = await getOrderById(db, tbConfirm.order.id);
  assert.equal(orderAfterAuth?.paymentStatus, 'authorized', 'AUTHORIZED must NEVER mark order as paid');

  // 3c. Valid Token + CONFIRMED + WRONG Amount (500 RUB instead of 1000 RUB) -> 422 AMOUNT_MISMATCH
  const mismatchPayload: Record<string, unknown> = {
    TerminalKey: 'TERM-CH10-001',
    OrderId: tbConfirm.order.orderNumber,
    Success: true,
    Status: 'CONFIRMED',
    PaymentId: tbExternalId,
    Amount: 50_000,
  };
  mismatchPayload.Token = computeTbankToken(mismatchPayload, tbPassword);
  const mismatchRes = await fetch(`${baseUrl}/api/v1/webhooks/tbank`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(mismatchPayload),
  });
  assert.equal(mismatchRes.status, 422);
  assert.equal((await getOrderById(db, tbConfirm.order.id))?.paymentStatus, 'authorized');

  // 3d. Valid Token + CONFIRMED + Exact Amount (100000 kopecks = 1000 RUB) -> 200 OK, paid!
  const confirmedPayload: Record<string, unknown> = {
    TerminalKey: 'TERM-CH10-001',
    OrderId: tbConfirm.order.orderNumber,
    Success: true,
    Status: 'CONFIRMED',
    PaymentId: tbExternalId,
    Amount: 100_000,
  };
  confirmedPayload.Token = computeTbankToken(confirmedPayload, tbPassword);
  const confirmedRes = await fetch(`${baseUrl}/api/v1/webhooks/tbank`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(confirmedPayload),
  });
  assert.equal(confirmedRes.status, 200);
  assert.equal((await getOrderById(db, tbConfirm.order.id))?.paymentStatus, 'paid');

  // 3e. Duplicate CONFIRMED webhook -> 409 REPLAY_REJECTED
  const dupRes = await fetch(`${baseUrl}/api/v1/webhooks/tbank`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(confirmedPayload),
  });
  assert.equal(dupRes.status, 409);

  // =========================================================================
  // 4. Strict YooKassa Webhook + Independent API Reconciliation (ARC-114)
  // =========================================================================
  const ykConfirm = await createOnlineOrder('online_yookassa', '+79990002020');
  assert.ok(ykConfirm.paymentSession?.id);
  assert.ok(ykConfirm.paymentSession?.externalPaymentId);
  const ykPaymentId = ykConfirm.paymentSession.id;
  const ykExternalId = ykConfirm.paymentSession.externalPaymentId!;

  // 4a. Amount mismatch from provider API -> 422 PAYMENT_AMOUNT_MISMATCH
  mockState.yookassaGetOverride = {
    status: 'succeeded',
    paid: true,
    amountValue: '999.00',
    currency: 'RUB',
    test: false,
  };
  const ykMismatchRes = await fetch(`${baseUrl}/api/v1/webhooks/yookassa`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event: 'payment.succeeded', object: { id: ykExternalId } }),
  });
  assert.equal(ykMismatchRes.status, 422);
  assert.equal((await getOrderById(db, ykConfirm.order.id))?.paymentStatus, 'pending');

  // 4b. waiting_for_capture -> 'authorized', NOT 'paid'
  mockState.yookassaGetOverride = {
    status: 'waiting_for_capture',
    paid: true,
    amountValue: '1000.00',
    currency: 'RUB',
    test: false,
  };
  const ykHoldRes = await fetch(`${baseUrl}/api/v1/webhooks/yookassa`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event: 'payment.waiting_for_capture', object: { id: ykExternalId } }),
  });
  assert.equal(ykHoldRes.status, 200);
  assert.equal((await getOrderById(db, ykConfirm.order.id))?.paymentStatus, 'authorized');

  // 4c. Independent API Reconciliation (ignores spoofed body from client!)
  mockState.yookassaGetOverride = {
    status: 'succeeded',
    paid: true,
    amountValue: '1000.00',
    currency: 'RUB',
    test: false,
  };
  const reconcileRes = await fetch(`${baseUrl}/api/v1/admin/payments/${ykPaymentId}/reconcile`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ status: 'failed', forcePaid: false }),
  });
  assert.equal(reconcileRes.status, 200);
  const reconcileBody = (await reconcileRes.json()) as { result: PaymentReconcileResult };
  assert.equal(reconcileBody.result.nextStatus, 'paid');
  assert.equal(reconcileBody.result.orderPaymentStatus, 'paid');
  assert.equal((await getOrderById(db, ykConfirm.order.id))?.paymentStatus, 'paid');

  // =========================================================================
  // 5. Iron Rule on Provider 5xx and Timeout -> 'unknown' + reconcile_unknown job (ARC-111)
  // =========================================================================
  mockState.yookassaCreateMode = '503';
  const res503 = await createOnlineOrder('online_yookassa', '+79990003030');
  assert.equal(res503.paymentSession?.status, 'unknown', 'HTTP 503 must put payment in unknown state');
  assert.equal(res503.order.paymentStatus, 'unknown', 'HTTP 503 must put order in unknown paymentStatus');
  const financeJobsAfter503 = await listJobs(db, { queue: 'finance' });
  assert.ok(
    financeJobsAfter503.some((j) => j.jobType === 'payments.reconcile_unknown'),
    'Expected payments.reconcile_unknown job on finance queue after provider 503',
  );

  // Timeout check (200ms client timeout vs 700ms mock delay)
  process.env.RESTAVO_PAYMENT_TIMEOUT_MS = '200';
  mockState.yookassaCreateMode = 'timeout';
  const resTimeout = await createOnlineOrder('online_yookassa', '+79990004040');
  assert.equal(resTimeout.paymentSession?.status, 'unknown', 'Provider timeout must put payment in unknown state');
  assert.equal(resTimeout.order.paymentStatus, 'unknown');
  mockState.yookassaCreateMode = 'ok';
  process.env.RESTAVO_PAYMENT_TIMEOUT_MS = '5000';

  // =========================================================================
  // 6. Honest Full, Partial & Repeated Refunds + Proportional Adjustments (ARC-109)
  // =========================================================================
  const customersBeforeRefund = await listCustomers(db);
  const ykCustomerBefore = customersBeforeRefund.find((c) => c.phone === '+79990002020');
  const cashbackBefore = ykCustomerBefore?.bonusBalance ?? 0;

  // 6a. Provider returns HTTP 500 -> honest error, order NEVER marked refunded!
  mockState.yookassaRefundMode = '500';
  const refund500Res = await fetch(`${baseUrl}/api/v1/admin/orders/${ykConfirm.order.id}/refund`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ amount: 400, reasonCode: 'customer_request', reason: 'Тест 500 от провайдера' }),
  });
  assert.equal(refund500Res.status, 502);
  const refund500Body = (await refund500Res.json()) as {
    error?: { code?: string; context?: { operation?: RefundOperationRecord } };
  };
  assert.equal(refund500Body.error?.code, 'PROVIDER_REFUND_FAILED');
  assert.equal(refund500Body.error?.context?.operation?.status, 'failed');
  assert.equal((await getOrderById(db, ykConfirm.order.id))?.paymentStatus, 'paid');

  // 6b. Provider returns HTTP 400 -> honest error, order STILL paid!
  mockState.yookassaRefundMode = '400';
  const refund400Res = await fetch(`${baseUrl}/api/v1/admin/orders/${ykConfirm.order.id}/refund`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ amount: 400, reasonCode: 'kitchen_issue', reason: 'Тест 400 от провайдера' }),
  });
  assert.equal(refund400Res.status, 502);
  assert.equal((await getOrderById(db, ykConfirm.order.id))?.paymentStatus, 'paid');

  // 6c. Partial refund #1 (400 RUB of 1000 RUB) -> partially_refunded
  mockState.yookassaRefundMode = 'ok';
  const refundPart1Res = await fetch(`${baseUrl}/api/v1/admin/orders/${ykConfirm.order.id}/refund`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ amount: 400, reasonCode: 'out_of_stock', reason: 'Частичный возврат #1' }),
  });
  assert.equal(refundPart1Res.status, 200);
  const refundPart1Body = (await refundPart1Res.json()) as {
    order: Order;
    operation: RefundOperationRecord;
  };
  assert.equal(refundPart1Body.operation.status, 'succeeded');
  assert.equal(refundPart1Body.order.paymentStatus, 'partially_refunded');
  assert.equal(refundPart1Body.order.refundedAmount, 400);

  // Verify deterministic Idempotence-Key (starts with rfnd-rfop-, no Date.now() suffix)
  const lastIdemKey = mockState.yookassaRefundIdempotencyKeys.at(-1) ?? '';
  assert.ok(lastIdemKey.startsWith('rfnd-rfop-'), `Expected deterministic refund Idempotence-Key, got ${lastIdemKey}`);
  assert.equal(lastIdemKey, refundPart1Body.operation.idempotencyKey);

  // 6d. Over-refund attempt (700 RUB when only 600 RUB left) -> 409 REFUND_EXCEEDS_PAID_AMOUNT
  const overRefundRes = await fetch(`${baseUrl}/api/v1/admin/orders/${ykConfirm.order.id}/refund`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ amount: 700, reasonCode: 'customer_request', reason: 'Попытка переплаты возврата' }),
  });
  assert.equal(overRefundRes.status, 409);
  const overRefundBody = (await overRefundRes.json()) as { error?: { code?: string }; code?: string };
  assert.equal(overRefundBody.error?.code ?? overRefundBody.code, 'REFUND_EXCEEDS_PAID_AMOUNT');

  // 6e. Partial refund #2 (remaining 600 RUB) -> full 'refunded', total refunded = 1000 RUB
  const refundPart2Res = await fetch(`${baseUrl}/api/v1/admin/orders/${ykConfirm.order.id}/refund`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ amount: 600, reasonCode: 'customer_request', reason: 'Окончательный возврат #2' }),
  });
  assert.equal(refundPart2Res.status, 200);
  const refundPart2Body = (await refundPart2Res.json()) as {
    order: Order;
    operation: RefundOperationRecord;
  };
  assert.equal(refundPart2Body.operation.status, 'succeeded');
  assert.equal(refundPart2Body.order.paymentStatus, 'refunded');
  assert.equal(refundPart2Body.order.refundedAmount, 1000);

  // Verify proportional cashback reversal if cashback had been accrued
  if (cashbackBefore > 0) {
    const customersAfterRefund = await listCustomers(db);
    const ykCustomerAfter = customersAfterRefund.find((c) => c.phone === '+79990002020');
    assert.ok((ykCustomerAfter?.bonusBalance ?? 0) <= cashbackBefore);
  }

  // 6f. Refund ledger endpoint shows full history (2 failed + 2 succeeded)
  const refundsListRes = await fetch(`${baseUrl}/api/v1/admin/orders/${ykConfirm.order.id}/refunds`, {
    headers: adminHeaders,
  });
  assert.equal(refundsListRes.status, 200);
  const { refunds } = (await refundsListRes.json()) as { refunds: RefundOperationRecord[] };
  assert.equal(refunds.filter((r) => r.status === 'succeeded').length, 2);
  assert.equal(refunds.filter((r) => r.status === 'failed').length, 2);

  // =========================================================================
  // 7. Admin Transactions & Webhook Verification Logs Audit (ARC-114)
  // =========================================================================
  const txRes = await fetch(`${baseUrl}/api/v1/admin/payments/transactions`, { headers: adminHeaders });
  assert.equal(txRes.status, 200);
  const { payments } = (await txRes.json()) as { payments: PaymentSessionInfo[] };
  assert.ok(payments.length >= 4);

  const logsRes = await fetch(`${baseUrl}/api/v1/admin/payments/webhooks`, { headers: adminHeaders });
  assert.equal(logsRes.status, 200);
  const { logs } = (await logsRes.json()) as { logs: PaymentWebhookLogRecord[] };
  const outcomes = new Set(logs.map((l) => l.outcome));
  assert.ok(outcomes.has('rejected_signature'), 'Expected rejected_signature in webhook logs');
  assert.ok(outcomes.has('ignored_non_final'), 'Expected ignored_non_final in webhook logs');
  assert.ok(outcomes.has('rejected_mismatch'), 'Expected rejected_mismatch in webhook logs');
  assert.ok(outcomes.has('processed'), 'Expected processed in webhook logs');
  assert.ok(outcomes.has('duplicate'), 'Expected duplicate in webhook logs');
});
