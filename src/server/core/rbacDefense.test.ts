import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { createApp } from '../app.ts';
import { closeDb, getDb, initDb } from '../db.ts';
import {
  checkAndRecordWebhookReplay,
  checkOutboundUrlSsrf,
  resetRateLimitBuckets,
  validateMagicBytesImage,
  validateSvgSafety,
} from './defenseInDepth.ts';

let tmpDir = '';
let server: http.Server;
let baseUrl = '';
const prevPgDir = process.env.RESTAVO_PG_DIR;
const prevDatabaseUrl = process.env.DATABASE_URL;
const prevVaultKey = process.env.VAULT_MASTER_KEY;

async function apiJson<T = Record<string, unknown>>(
  pathname: string,
  options?: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> },
): Promise<{ status: number; data: T; headers: Headers }> {
  const headers: Record<string, string> = { ...(options?.headers ?? {}) };
  if (options?.token) headers.Authorization = `Bearer ${options.token}`;
  if (options?.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${pathname}`, {
    method: options?.method ?? 'GET',
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data: data as T, headers: res.headers };
}

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch06-rbac-defense-'));
  process.env.RESTAVO_PG_DIR = tmpDir;
  delete process.env.DATABASE_URL;
  process.env.VAULT_MASTER_KEY = 'ch06-rbac-defense-master-key-2026!';

  await closeDb();
  await initDb();
  resetRateLimitBuckets();

  const { app } = createApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  if (server) {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await closeDb();
  if (prevPgDir === undefined) delete process.env.RESTAVO_PG_DIR;
  else process.env.RESTAVO_PG_DIR = prevPgDir;
  if (prevDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = prevDatabaseUrl;
  if (prevVaultKey === undefined) delete process.env.VAULT_MASTER_KEY;
  else process.env.VAULT_MASTER_KEY = prevVaultKey;

  if (tmpDir && fs.existsSync(tmpDir)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Chapter 06 (ARC-157): Granular RBAC, custom roles, field-level financial projection, DENY override, limits & simulator', async () => {
  // 1. Setup SuperAdmin
  const setup = await apiJson<{ token: string; user: { userId: string } }>('/api/v1/auth/setup', {
    method: 'POST',
    body: {
      name: 'Владелец RBAC',
      email: 'rbac-admin@kurorice.ru',
      password: 'StrongPassword2026!',
    },
  });
  assert.equal(setup.status, 201);
  const adminToken = setup.data.token;

  // Verify RBAC catalog contains 5 system roles
  const catalogRes = await apiJson<{
    roles: { id: string; isSystem: boolean }[];
    permissions: { key: string }[];
  }>('/api/v1/admin/rbac/catalog', { token: adminToken });
  assert.equal(catalogRes.status, 200);
  const systemRoleIds = catalogRes.data.roles.filter((r) => r.isSystem).map((r) => r.id);
  assert.ok(systemRoleIds.includes('role_super_admin'));
  assert.ok(systemRoleIds.includes('role_owner'));
  assert.ok(systemRoleIds.includes('role_branch_manager'));
  assert.ok(systemRoleIds.includes('role_kitchen_cook'));
  assert.ok(systemRoleIds.includes('role_courier'));

  // 2. Create deterministic test order in br-nevsky (independent of branch working hours)
  const orderCreate = await apiJson<{ order: { id: string; orderNumber: string; total: number } }>(
    '/api/v1/admin/orders/test',
    {
      method: 'POST',
      token: adminToken,
      body: {
        branchId: 'br-nevsky',
        customerName: 'Иван Финансовый',
      },
    },
  );
  assert.equal(orderCreate.status, 201);
  const orderA = orderCreate.data.order;

  // 3. Create cook employee and assign system role `role_kitchen_cook` (no finance.read_totals, no orders.refund)
  const cookCreate = await apiJson<{ member: { id: string } }>('/api/v1/admin/team/users', {
    method: 'POST',
    token: adminToken,
    body: {
      name: 'Повар Смены',
      email: 'cook@kurorice.ru',
      password: 'CookPassword2026!',
      role: 'BRANCH_MANAGER',
      branchIds: ['br-nevsky'],
    },
  });
  assert.equal(cookCreate.status, 201);
  const cookId = cookCreate.data.member.id;

  const assignCook = await apiJson('/api/v1/admin/rbac/users/' + cookId + '/roles', {
    method: 'PUT',
    token: adminToken,
    body: { roleIds: ['role_kitchen_cook'] },
  });
  assert.equal(assignCook.status, 200);

  const cookLogin = await apiJson<{ token: string }>('/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'cook@kurorice.ru', password: 'CookPassword2026!' },
  });
  assert.equal(cookLogin.status, 200);
  const cookToken = cookLogin.data.token;

  // Cook attempts refund -> 403 PERMISSION_DENIED
  const cookRefund = await apiJson<{ error: { code: string } }>(
    `/api/v1/admin/orders/${orderA.id}/refund`,
    {
      method: 'POST',
      token: cookToken,
      body: { amount: 100, reason: 'Попытка возврата поваром' },
    },
  );
  assert.equal(cookRefund.status, 403);
  assert.equal(cookRefund.data.error.code, 'PERMISSION_DENIED');

  // Cook reads order -> financial fields physically omitted (projection)
  const cookOrderGet = await apiJson<{ order: Record<string, unknown> }>(
    `/api/v1/admin/orders/${orderA.id}`,
    { token: cookToken },
  );
  assert.equal(cookOrderGet.status, 200);
  assert.equal('total' in cookOrderGet.data.order, false);
  assert.equal('subtotal' in cookOrderGet.data.order, false);
  assert.equal('discountAmount' in cookOrderGet.data.order, false);
  assert.equal('deliveryFee' in cookOrderGet.data.order, false);
  assert.equal('bonusSpent' in cookOrderGet.data.order, false);
  assert.equal('paymentSession' in cookOrderGet.data.order, false);

  // Cook searches orders -> financial fields omitted there too
  const cookSearch = await apiJson<{ orders: Record<string, unknown>[] }>(
    `/api/v1/admin/search?q=${encodeURIComponent(orderA.orderNumber)}`,
    { token: cookToken },
  );
  assert.equal(cookSearch.status, 200);
  assert.ok(cookSearch.data.orders.length >= 1);
  assert.equal('total' in cookSearch.data.orders[0], false);

  // 4. Custom role with orders.refund and limit 500 RUB
  const customRoleRes = await apiJson<{ role: { id: string } }>('/api/v1/admin/rbac/roles', {
    method: 'POST',
    token: adminToken,
    body: {
      name: 'Старший кассир смены',
      description: 'Возвраты до 500 ₽ в рамках филиала',
      branchScoped: true,
      permissions: ['orders.read', 'orders.refund', 'finance.read_totals'],
      limits: { maxRefundWithoutApproval: 500, maxBonusAdjustWithoutApproval: 200 },
    },
  });
  assert.equal(customRoleRes.status, 201);
  const cashierRoleId = customRoleRes.data.role.id;

  await apiJson('/api/v1/admin/rbac/users/' + cookId + '/roles', {
    method: 'PUT',
    token: adminToken,
    body: { roleIds: [cashierRoleId] },
  });

  // Refund above 500 RUB -> 403 APPROVAL_REQUIRED
  const overLimitRefund = await apiJson<{ error: { code: string } }>(
    `/api/v1/admin/orders/${orderA.id}/refund`,
    {
      method: 'POST',
      token: cookToken,
      body: { amount: 750, reason: 'Крупный возврат свыше лимита' },
    },
  );
  assert.equal(overLimitRefund.status, 403);
  assert.equal(overLimitRefund.data.error.code, 'APPROVAL_REQUIRED');

  // Simulator confirms APPROVAL_REQUIRED for 750 RUB and ALLOWED for 300 RUB
  const simOver = await apiJson<{ result: { allowed: boolean; reasonCode: string } }>(
    '/api/v1/admin/rbac/simulate',
    {
      method: 'POST',
      token: adminToken,
      body: { userId: cookId, permissionKey: 'orders.refund', branchId: 'br-nevsky', amount: 750 },
    },
  );
  assert.equal(simOver.status, 200);
  assert.equal(simOver.data.result.allowed, false);
  assert.equal(simOver.data.result.reasonCode, 'APPROVAL_REQUIRED');

  const simOk = await apiJson<{ result: { allowed: boolean; reasonCode: string } }>(
    '/api/v1/admin/rbac/simulate',
    {
      method: 'POST',
      token: adminToken,
      body: { userId: cookId, permissionKey: 'orders.refund', branchId: 'br-nevsky', amount: 300 },
    },
  );
  assert.equal(simOk.status, 200);
  assert.equal(simOk.data.result.allowed, true);
  assert.equal(simOk.data.result.reasonCode, 'ALLOWED');

  // Actual refund of 300 RUB succeeds
  const withinLimitRefund = await apiJson<{ ok: boolean; refundedAmount: number }>(
    `/api/v1/admin/orders/${orderA.id}/refund`,
    {
      method: 'POST',
      token: cookToken,
      body: { amount: 300, reason: 'Частичный возврат в пределах лимита' },
    },
  );
  assert.equal(withinLimitRefund.status, 200);
  assert.equal(withinLimitRefund.data.ok, true);

  // 5. Explicit DENY override ALWAYS beats role grant
  const denyOv = await apiJson<{ override: { id: string } }>(
    `/api/v1/admin/rbac/users/${cookId}/overrides`,
    {
      method: 'POST',
      token: adminToken,
      body: {
        permissionKey: 'orders.refund',
        effect: 'deny',
        reason: 'Временный запрет возвратов на время проверки',
      },
    },
  );
  assert.equal(denyOv.status, 201);

  const deniedRefund = await apiJson<{ error: { code: string } }>(
    `/api/v1/admin/orders/${orderA.id}/refund`,
    {
      method: 'POST',
      token: cookToken,
      body: { amount: 100, reason: 'Должен быть запрещён DENY' },
    },
  );
  assert.equal(deniedRefund.status, 403);
  assert.equal(deniedRefund.data.error.code, 'PERMISSION_DENIED');

  const simDeny = await apiJson<{ result: { allowed: boolean; reasonCode: string } }>(
    '/api/v1/admin/rbac/simulate',
    {
      method: 'POST',
      token: adminToken,
      body: { userId: cookId, permissionKey: 'orders.refund', branchId: 'br-nevsky', amount: 100 },
    },
  );
  assert.equal(simDeny.status, 200);
  assert.equal(simDeny.data.result.allowed, false);
  assert.equal(simDeny.data.result.reasonCode, 'DENIED_BY_OVERRIDE');
});

test('Chapter 06 (ARC-158): End-to-End Branch Scope Isolation across orders, analytics, CSV, search, and catalog', async () => {
  const adminLogin = await apiJson<{ token: string }>('/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'rbac-admin@kurorice.ru', password: 'StrongPassword2026!' },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.data.token;

  const storefront = await apiJson<{
    products: { id: string; price: number; inStock?: boolean; modifierGroups?: { required?: boolean }[] }[];
    branches: { id: string }[];
  }>('/api/v1/public/storefront');
  const prod =
    storefront.data.products.find(
      (p) => p.inStock !== false && !(p.modifierGroups ?? []).some((g) => g.required),
    ) ?? storefront.data.products[0];
  const branchA = storefront.data.branches[0].id;
  const branchB = storefront.data.branches[1]?.id ?? 'br-petrograd';
  assert.notEqual(branchA, branchB);

  // Create order in Branch B (deterministic, independent of working hours)
  const orderBCreate = await apiJson<{ order: { id: string; orderNumber: string } }>(
    '/api/v1/admin/orders/test',
    {
      method: 'POST',
      token: adminToken,
      body: {
        branchId: branchB,
        customerName: 'Гость Филиала Б',
      },
    },
  );
  assert.equal(orderBCreate.status, 201);
  const orderB = orderBCreate.data.order;

  // Create Branch A manager
  const mgrCreate = await apiJson<{ member: { id: string } }>('/api/v1/admin/team/users', {
    method: 'POST',
    token: adminToken,
    body: {
      name: 'Менеджер Филиала А',
      email: 'mgr-branch-a@kurorice.ru',
      password: 'ManagerPassword2026!',
      role: 'BRANCH_MANAGER',
      branchIds: [branchA],
    },
  });
  assert.equal(mgrCreate.status, 201);

  const mgrLogin = await apiJson<{ token: string }>('/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'mgr-branch-a@kurorice.ru', password: 'ManagerPassword2026!' },
  });
  assert.equal(mgrLogin.status, 200);
  const mgrToken = mgrLogin.data.token;

  // Foreign order GET -> 403 BRANCH_SCOPE_DENIED
  const getForeignOrder = await apiJson<{ error: { code: string } }>(
    `/api/v1/admin/orders/${orderB.id}`,
    { token: mgrToken },
  );
  assert.equal(getForeignOrder.status, 403);
  assert.equal(getForeignOrder.data.error.code, 'BRANCH_SCOPE_DENIED');

  // Foreign order status PATCH -> 403 BRANCH_SCOPE_DENIED
  const patchForeignOrder = await apiJson<{ error: { code: string } }>(
    `/api/v1/admin/orders/${orderB.id}/status`,
    {
      method: 'PATCH',
      token: mgrToken,
      body: { status: 'ACCEPTED' },
    },
  );
  assert.equal(patchForeignOrder.status, 403);
  assert.equal(patchForeignOrder.data.error.code, 'BRANCH_SCOPE_DENIED');

  // Foreign orders list filter -> 403 BRANCH_SCOPE_DENIED
  const listForeign = await apiJson<{ error: { code: string } }>(
    `/api/v1/admin/orders?branchId=${encodeURIComponent(branchB)}`,
    { token: mgrToken },
  );
  assert.equal(listForeign.status, 403);
  assert.equal(listForeign.data.error.code, 'BRANCH_SCOPE_DENIED');

  // Foreign analytics summary -> 403 BRANCH_SCOPE_DENIED
  const analyticsForeign = await apiJson<{ error: { code: string } }>(
    `/api/v1/admin/analytics/summary?branchId=${encodeURIComponent(branchB)}`,
    { token: mgrToken },
  );
  assert.equal(analyticsForeign.status, 403);
  assert.equal(analyticsForeign.data.error.code, 'BRANCH_SCOPE_DENIED');

  // Foreign CSV export -> 403 BRANCH_SCOPE_DENIED
  const csvForeign = await apiJson<{ error: { code: string } }>(
    `/api/v1/admin/export/orders.csv?branchId=${encodeURIComponent(branchB)}`,
    { token: mgrToken },
  );
  assert.equal(csvForeign.status, 403);
  assert.equal(csvForeign.data.error.code, 'BRANCH_SCOPE_DENIED');

  // Foreign search -> 403 BRANCH_SCOPE_DENIED
  const searchForeign = await apiJson<{ error: { code: string } }>(
    `/api/v1/admin/search?branchId=${encodeURIComponent(branchB)}&q=Гость`,
    { token: mgrToken },
  );
  assert.equal(searchForeign.status, 403);
  assert.equal(searchForeign.data.error.code, 'BRANCH_SCOPE_DENIED');

  // Global product price edit by branch manager -> 403 FORBIDDEN_FIELD_EDIT
  const globalPriceEdit = await apiJson<{ error: { code: string } }>(
    `/api/v1/admin/products/${prod.id}`,
    {
      method: 'PATCH',
      token: mgrToken,
      body: { price: 9999 },
    },
  );
  assert.equal(globalPriceEdit.status, 403);
  assert.equal(globalPriceEdit.data.error.code, 'FORBIDDEN_FIELD_EDIT');

  // Foreign branch override edit -> 403 BRANCH_SCOPE_DENIED
  const foreignOverrideEdit = await apiJson<{ error: { code: string } }>(
    `/api/v1/admin/products/${prod.id}`,
    {
      method: 'PATCH',
      token: mgrToken,
      body: { branchOverrides: [{ branchId: branchB, inStock: false }] },
    },
  );
  assert.equal(foreignOverrideEdit.status, 403);
  assert.equal(foreignOverrideEdit.data.error.code, 'BRANCH_SCOPE_DENIED');

  // Own branch override edit -> 200 OK
  const ownOverrideEdit = await apiJson<{ product: { id: string } }>(
    `/api/v1/admin/products/${prod.id}`,
    {
      method: 'PATCH',
      token: mgrToken,
      body: { branchOverrides: [{ branchId: branchA, inStock: false }] },
    },
  );
  assert.equal(ownOverrideEdit.status, 200);

  // Simulator confirms BRANCH_SCOPE_DENIED for branchB
  const simBranch = await apiJson<{ result: { allowed: boolean; reasonCode: string } }>(
    '/api/v1/admin/rbac/simulate',
    {
      method: 'POST',
      token: adminToken,
      body: { userId: mgrCreate.data.member.id, permissionKey: 'orders.read', branchId: branchB },
    },
  );
  assert.equal(simBranch.status, 200);
  assert.equal(simBranch.data.result.allowed, false);
  assert.equal(simBranch.data.result.reasonCode, 'BRANCH_SCOPE_DENIED');
});

test('Chapter 06 (ARC-159): Security headers, SSRF guard, magic-bytes/SVG XSS, webhook replay, and differentiated rate limits', async () => {
  const adminLogin = await apiJson<{ token: string }>('/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'rbac-admin@kurorice.ru', password: 'StrongPassword2026!' },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.data.token;

  // 1. Security Headers present on responses
  const health = await apiJson('/api/v1/health');
  assert.equal(health.status, 200);
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(health.headers.get('content-security-policy')?.includes("default-src 'self'"));
  assert.equal(health.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.ok(health.headers.get('permissions-policy')?.includes('camera=()'));

  // 2. SSRF Guard blocks loopback, private subnets, metadata, IPv6 loopback, decimal IP, allows HTTPS public
  const blockedUrls = [
    'http://127.0.0.1/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.1/internal',
    'http://192.168.1.10/router',
    'http://[::1]/secret',
    'http://2130706433/loopback',
    'file:///etc/passwd',
  ];
  for (const url of blockedUrls) {
    const verdict = checkOutboundUrlSsrf(url);
    assert.equal(verdict.allowed, false, `SSRF should block ${url}`);
  }
  const safeVerdict = checkOutboundUrlSsrf('https://hooks.restavo.ru/orders/callback');
  assert.equal(safeVerdict.allowed, true);

  // Also test live SSRF endpoint and verify anomaly logging
  const ssrfApi = await apiJson<{ result: { allowed: boolean } }>('/api/v1/admin/security/ssrf-check', {
    method: 'POST',
    token: adminToken,
    body: { url: 'http://169.254.169.254/latest/meta-data/' },
  });
  assert.equal(ssrfApi.status, 200);
  assert.equal(ssrfApi.data.result.allowed, false);

  // 3. Magic-bytes & SVG XSS protection
  const fakePngBuf = Buffer.from('<script>alert(1)</script>', 'utf8');
  const fakeCheck = validateMagicBytesImage(fakePngBuf, 'image/png');
  assert.equal(fakeCheck.ok, false);

  const svgXss = validateSvgSafety('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  assert.equal(svgXss.ok, false);

  const iconXssRes = await apiJson('/api/v1/admin/icons/custom', {
    method: 'POST',
    token: adminToken,
    body: {
      name: 'xss-icon',
      svg: '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><circle r="5"/></svg>',
    },
  });
  assert.equal(iconXssRes.status, 400);

  // 4. PostgreSQL Webhook Anti-Replay
  const db = await getDb();
  const firstEvent = await checkAndRecordWebhookReplay(db, {
    provider: 'yookassa',
    eventKey: 'yk-evt-replay-test-001',
    ipAddress: '127.0.0.1',
    path: '/api/v1/webhooks/yookassa',
  });
  assert.equal(firstEvent.ok, true);

  const secondEvent = await checkAndRecordWebhookReplay(db, {
    provider: 'yookassa',
    eventKey: 'yk-evt-replay-test-001',
    ipAddress: '127.0.0.1',
    path: '/api/v1/webhooks/yookassa',
  });
  assert.equal(secondEvent.ok, false);
  if (!secondEvent.ok) {
    assert.equal(secondEvent.code, 'WEBHOOK_REPLAY');
  }

  // 5. Differentiated Rate Limiting (auth bucket -> 429 RATE_LIMIT_EXCEEDED + Retry-After)
  const updateDefense = await apiJson('/api/v1/admin/security/defense', {
    method: 'PUT',
    token: adminToken,
    body: {
      rateLimits: {
        auth: { windowSec: 60, maxRequests: 2 },
      },
    },
  });
  assert.equal(updateDefense.status, 200);
  resetRateLimitBuckets();

  const req1 = await apiJson('/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'nobody@kurorice.ru', password: 'WrongPassword1!' },
  });
  const req2 = await apiJson('/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'nobody@kurorice.ru', password: 'WrongPassword1!' },
  });
  const req3 = await apiJson<{ error: { code: string } }>('/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'nobody@kurorice.ru', password: 'WrongPassword1!' },
  });
  assert.notEqual(req1.status, 429);
  assert.notEqual(req2.status, 429);
  assert.equal(req3.status, 429);
  assert.equal(req3.data.error.code, 'RATE_LIMIT_EXCEEDED');
  assert.ok(Number(req3.headers.get('retry-after')) >= 1);

  // Verify security anomalies were logged across categories
  const anomaliesRes = await apiJson<{ anomalies: { category: string }[] }>(
    '/api/v1/admin/security/anomalies',
    { token: adminToken },
  );
  assert.equal(anomaliesRes.status, 200);
  const categories = new Set(anomaliesRes.data.anomalies.map((a) => a.category));
  assert.ok(categories.has('branch_scope_violation'));
  assert.ok(categories.has('ssrf_blocked'));
  assert.ok(categories.has('webhook_replay'));
  assert.ok(categories.has('rate_limit_exceeded'));
});
