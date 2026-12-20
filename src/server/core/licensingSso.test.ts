import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../app.ts';
import { closeDb, initDb, insertNewOrder, listBranches } from '../db.ts';
import { saveSecurityDefenseConfig } from './defenseInDepth.ts';
import {
  applySignedLicenseLease,
  ensureInstanceIdentity,
  registerSsoTrustedKey,
  resolveEffectiveLicenseState,
  runLicenseHeartbeat,
} from './licensing.ts';
import type { LicenseLeasePayload } from '../../types/domain.ts';

function signEd25519Token(payload: Record<string, unknown>, privateKey: crypto.KeyObject): string {
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto.sign(null, Buffer.from(payloadB64, 'utf8'), privateKey).toString('base64url');
  return `${payloadB64}.${sigB64}`;
}

test('Chapter 07 (ARC-161..165): Instance Identity, Central Ed25519 SSO, Signed Lease, 5 Modes, Safe Downgrade & Real Heartbeat', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch07-'));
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

  // Central Platform Ed25519 keypair (private key NEVER exists on the instance)
  const centralKeys = crypto.generateKeyPairSync('ed25519');
  const centralPubPem = centralKeys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const centralKid = 'central-prod-2026-01';

  let mockCentralServer: http.Server | null = null;

  t.after(async () => {
    if (mockCentralServer) {
      mockCentralServer.closeAllConnections?.();
      await new Promise<void>((resolve) => mockCentralServer!.close(() => resolve()));
    }
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDb();
    if (prevPgDir !== undefined) process.env.RESTAVO_PG_DIR = prevPgDir;
    else delete process.env.RESTAVO_PG_DIR;
    if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // Setup initial SUPER_ADMIN and perform Step-Up
  const setupRes = await fetch(`${baseUrl}/api/v1/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'root@restavo.ru',
      name: 'Корневой Супер-Админ',
      password: 'StrongPassword#2026!',
    }),
  });
  assert.equal(setupRes.status, 201);
  const setupData = (await setupRes.json()) as { token: string };
  const adminToken = setupData.token;
  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${adminToken}`,
  };

  // Seed one active order before restricting license, so we verify active orders + refunds + CSV still work
  const existingOrder = await insertNewOrder(
    db,
    {
      branchId: 'br-nevsky',
      customerName: 'Иван Петров',
      customerPhone: '+79990001122',
      fulfillment: 'pickup',
      address: 'Самовывоз',
      comment: 'Тест активного заказа',
      paymentMethod: 'online_yookassa',
      paymentStatus: 'paid',
      status: 'NEW',
      subtotal: 1200,
      discountAmount: 0,
      deliveryFee: 0,
      bonusSpent: 0,
      total: 1200,
      items: [
        {
          id: 'item-1',
          productId: 'prod-phila',
          productName: 'Филадельфия Классик',
          quantity: 2,
          unitPrice: 600,
          modifiers: [],
        },
      ],
    },
    'Витрина',
    'Тест активного заказа',
  );

  // ---------------- 1. ARC-161: PERSISTENT INSTANCE IDENTITY ----------------
  const health1Res = await fetch(`${baseUrl}/api/v1/health`);
  assert.equal(health1Res.status, 200);
  const health1 = (await health1Res.json()) as { instanceUid: string; licenseMode: string };
  assert.ok(health1.instanceUid.startsWith('rst-inst-'));
  assert.equal(health1.licenseMode, 'active');

  const identity1 = await ensureInstanceIdentity(db);
  assert.equal(identity1.instanceId, health1.instanceUid);
  const identity2 = await ensureInstanceIdentity(db);
  assert.equal(identity2.instanceId, identity1.instanceId);

  // ---------------- 2. ARC-162: CENTRAL ED25519 SSO (NO LOCAL SELF-SIGNER) ----------------
  const removedIssueRes = await fetch(`${baseUrl}/api/v1/restavo/sso/issue`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ actorEmail: 'hacker@evil.com' }),
  });
  assert.equal(removedIssueRes.status, 404, 'Local /sso/issue self-signer must not exist');

  // Register trusted public key requires Step-Up first
  const keyNoStepUp = await fetch(`${baseUrl}/api/v1/admin/license/sso-keys`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ kid: centralKid, issuer: 'restavo-central', publicKeyPem: centralPubPem }),
  });
  assert.equal(keyNoStepUp.status, 403);

  const stepUpRes = await fetch(`${baseUrl}/api/v1/auth/step-up`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ password: 'StrongPassword#2026!' }),
  });
  assert.equal(stepUpRes.status, 200);

  const keyRegRes = await fetch(`${baseUrl}/api/v1/admin/license/sso-keys`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      kid: centralKid,
      issuer: 'restavo-central',
      label: 'Primary Central Key',
      publicKeyPem: centralPubPem,
    }),
  });
  assert.equal(keyRegRes.status, 201);

  const nowSec = Math.floor(Date.now() / 1000);
  const validSsoToken = signEd25519Token(
    {
      kid: centralKid,
      iss: 'restavo-central',
      aud: 'restavo-instance',
      instanceId: identity1.instanceId,
      purpose: 'delegated_support_sso',
      actorEmail: 'engineer@restavo.ru',
      actorName: 'Инженер Поддержки',
      reason: 'TICKET-742: диагностика POS интеграции',
      role: 'OWNER',
      sessionTtlSec: 1800,
      jti: crypto.randomUUID(),
      iat: nowSec,
      exp: nowSec + 60,
    },
    centralKeys.privateKey,
  );

  // Valid Central SSO verification succeeds with delegated role
  const ssoOkRes = await fetch(`${baseUrl}/api/v1/restavo/sso/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: validSsoToken }),
  });
  assert.equal(ssoOkRes.status, 200);
  const ssoOkBody = (await ssoOkRes.json()) as { ok: boolean; sessionRole: string; reason: string; token: string };
  assert.equal(ssoOkBody.ok, true);
  assert.equal(ssoOkBody.sessionRole, 'OWNER');
  assert.equal(ssoOkBody.reason, 'TICKET-742: диагностика POS интеграции');

  // Replay of same jti MUST be rejected with 409
  const ssoReplayRes = await fetch(`${baseUrl}/api/v1/restavo/sso/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: validSsoToken }),
  });
  assert.equal(ssoReplayRes.status, 409);

  // Foreign instanceId MUST be rejected with 403
  const foreignInstanceToken = signEd25519Token(
    {
      kid: centralKid,
      iss: 'restavo-central',
      aud: 'restavo-instance',
      instanceId: 'rst-inst-someone-else',
      purpose: 'delegated_support_sso',
      actorEmail: 'engineer@restavo.ru',
      actorName: 'Инженер Поддержки',
      reason: 'TICKET-743: чужой инстанс',
      role: 'SUPER_ADMIN',
      jti: crypto.randomUUID(),
      iat: nowSec,
      exp: nowSec + 60,
    },
    centralKeys.privateKey,
  );
  const foreignRes = await fetch(`${baseUrl}/api/v1/restavo/sso/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: foreignInstanceToken }),
  });
  assert.equal(foreignRes.status, 403);

  // Missing reason MUST be rejected with 400
  const noReasonToken = signEd25519Token(
    {
      kid: centralKid,
      iss: 'restavo-central',
      aud: 'restavo-instance',
      instanceId: identity1.instanceId,
      purpose: 'delegated_support_sso',
      actorEmail: 'engineer@restavo.ru',
      actorName: 'Инженер',
      reason: '',
      role: 'SUPER_ADMIN',
      jti: crypto.randomUUID(),
      iat: nowSec,
      exp: nowSec + 60,
    },
    centralKeys.privateKey,
  );
  const noReasonRes = await fetch(`${baseUrl}/api/v1/restavo/sso/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: noReasonToken }),
  });
  assert.equal(noReasonRes.status, 400);

  // Expired token MUST be rejected with 401
  const expiredSsoToken = signEd25519Token(
    {
      kid: centralKid,
      iss: 'restavo-central',
      aud: 'restavo-instance',
      instanceId: identity1.instanceId,
      purpose: 'delegated_support_sso',
      actorEmail: 'engineer@restavo.ru',
      actorName: 'Инженер',
      reason: 'TICKET-744: просрочен',
      role: 'SUPER_ADMIN',
      jti: crypto.randomUUID(),
      iat: nowSec - 120,
      exp: nowSec - 10,
    },
    centralKeys.privateKey,
  );
  const expiredRes = await fetch(`${baseUrl}/api/v1/restavo/sso/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: expiredSsoToken }),
  });
  assert.equal(expiredRes.status, 401);

  // ---------------- 3. ARC-163 & ARC-165: BLOCK LOCAL LICENSE OVERWRITE & TEST 5 MODES ----------------
  const localOverwriteRes = await fetch(`${baseUrl}/api/v1/admin/superadmin`, {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({ license: { status: 'active', enforcementMode: 'none', maxBranches: 999 } }),
  });
  assert.equal(localOverwriteRes.status, 403);

  const nowMs = Date.now();
  const DAY = 24 * 60 * 60 * 1000;
  const HOUR = 60 * 60 * 1000;

  const makeLease = (overrides: Partial<LicenseLeasePayload>): string => {
    const payload: LicenseLeasePayload = {
      leaseId: `lease-${crypto.randomUUID().slice(0, 8)}`,
      kid: centralKid,
      instanceId: identity1.instanceId,
      planCode: 'growth',
      planName: 'RESTAVO Growth',
      issuedAtMs: nowMs,
      paidUntilMs: nowMs + 30 * DAY,
      graceUntilMs: nowMs + 33 * DAY,
      suspended: false,
      entitlements: {
        ai_gateway: true,
        telegram_mini_app: true,
        pos_integrations: true,
        s3_storage: true,
        design_studio: true,
        loyalty_advanced: true,
        delivery_zones_geo: true,
      },
      limits: {
        maxBranches: 10,
        maxProducts: 500,
        maxStaffUsers: 50,
      },
      ...overrides,
    };
    return signEd25519Token(payload as unknown as Record<string, unknown>, centralKeys.privateKey);
  };

  // Mode: warning (< 7 days left)
  const warnRes = await fetch(`${baseUrl}/api/v1/admin/license/lease`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      leaseToken: makeLease({ paidUntilMs: nowMs + 3 * DAY, graceUntilMs: nowMs + 6 * DAY }),
    }),
  });
  assert.equal(warnRes.status, 200);
  const warnData = (await warnRes.json()) as { effective: { mode: string; newOrdersAllowed: boolean } };
  assert.equal(warnData.effective.mode, 'warning');
  assert.equal(warnData.effective.newOrdersAllowed, true);

  // Mode: grace (paidUntil passed, within graceUntil)
  const graceRes = await fetch(`${baseUrl}/api/v1/admin/license/lease`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      leaseToken: makeLease({ paidUntilMs: nowMs - 2 * HOUR, graceUntilMs: nowMs + 48 * HOUR }),
    }),
  });
  assert.equal(graceRes.status, 200);
  const graceData = (await graceRes.json()) as { effective: { mode: string; newOrdersAllowed: boolean } };
  assert.equal(graceData.effective.mode, 'grace');
  assert.equal(graceData.effective.newOrdersAllowed, true);

  // Clock anti-rollback detection: simulating system clock rolled back 2 hours behind monotonic_seen_at_ms
  const rollbackCheck = await resolveEffectiveLicenseState(db, nowMs - 2 * HOUR);
  assert.equal(rollbackCheck.clockRollbackDetected, true);
  assert.equal(rollbackCheck.mode, 'restricted');
  assert.equal(rollbackCheck.newOrdersAllowed, false);

  // Mode: restricted (graceUntil expired) -> NEW PUBLIC ORDERS BLOCKED (402), EXISTING ORDER FLOW + REFUND + CSV STILL WORK
  const restrictedRes = await fetch(`${baseUrl}/api/v1/admin/license/lease`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      leaseToken: makeLease({ paidUntilMs: nowMs - 5 * DAY, graceUntilMs: nowMs - 2 * HOUR }),
    }),
  });
  assert.equal(restrictedRes.status, 200);
  const restrictedData = (await restrictedRes.json()) as { effective: { mode: string; newOrdersAllowed: boolean } };
  assert.equal(restrictedData.effective.mode, 'restricted');
  assert.equal(restrictedData.effective.newOrdersAllowed, false);

  const blockedOrderRes = await fetch(`${baseUrl}/api/v1/public/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      branchId: 'br-nevsky',
      customerName: 'Гость',
      customerPhone: '+79991112233',
      fulfillment: 'pickup',
      paymentMethod: 'cash',
      items: [{ productId: 'prod-phila', quantity: 1 }],
    }),
  });
  assert.equal(blockedOrderRes.status, 402);
  const blockedOrderJson = (await blockedOrderRes.json()) as { error: { code: string } };
  assert.equal(blockedOrderJson.error.code, 'LICENSE_ORDERS_BLOCKED');

  // Verify existing active order status update, refund, list, and CSV export STILL WORK in restricted mode!
  const patchOrderRes = await fetch(`${baseUrl}/api/v1/admin/orders/${existingOrder.id}/status`, {
    method: 'PATCH',
    headers: authHeaders,
    body: JSON.stringify({ status: 'ACCEPTED', note: 'Обработка активного заказа при restricted' }),
  });
  assert.equal(patchOrderRes.status, 200);

  const refundOrderRes = await fetch(`${baseUrl}/api/v1/admin/orders/${existingOrder.id}/refund`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ amount: 500, reason: 'Возврат при restricted лицензии' }),
  });
  assert.equal(refundOrderRes.status, 200);

  const csvRes = await fetch(`${baseUrl}/api/v1/admin/export/orders.csv`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(csvRes.status, 200);
  const csvText = await csvRes.text();
  assert.ok(csvText.includes(existingOrder.orderNumber));

  // Step-Up Emergency Override temporarily restores grace, then clear it
  const overrideOnRes = await fetch(`${baseUrl}/api/v1/admin/license/emergency-override`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      active: true,
      forcedMode: 'grace',
      durationHours: 12,
      reason: 'INC-901: подтверждён платёж по безналу',
    }),
  });
  assert.equal(overrideOnRes.status, 200);
  const overrideOnData = (await overrideOnRes.json()) as { snapshot: { effective: { mode: string; newOrdersAllowed: boolean } } };
  assert.equal(overrideOnData.snapshot.effective.mode, 'grace');
  assert.equal(overrideOnData.snapshot.effective.newOrdersAllowed, true);

  const overrideOffRes = await fetch(`${baseUrl}/api/v1/admin/license/emergency-override`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ active: false, reason: 'Применение нового lease' }),
  });
  assert.equal(overrideOffRes.status, 200);

  // ---------------- 4. ARC-164: ENTITLEMENTS & SAFE DOWNGRADE ----------------
  const existingBranches = await listBranches(db);
  assert.ok(existingBranches.length >= 2);
  const downgradedLimit = existingBranches.length - 1; // Strictly less than existing branches!

  const downgradedLeaseRes = await fetch(`${baseUrl}/api/v1/admin/license/lease`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      leaseToken: makeLease({
        planCode: 'starter',
        planName: 'RESTAVO Starter',
        entitlements: {
          ai_gateway: false,
          telegram_mini_app: true,
          pos_integrations: false,
          s3_storage: false,
          design_studio: true,
          loyalty_advanced: false,
          delivery_zones_geo: true,
        },
        limits: {
          maxBranches: downgradedLimit,
          maxProducts: 500,
          maxStaffUsers: 1,
        },
      }),
    }),
  });
  assert.equal(downgradedLeaseRes.status, 200);

  // Safe Downgrade: editing existing over-limit branches (same count) SUCCEEDS without deleting data
  const safeEditRes = await fetch(`${baseUrl}/api/v1/admin/branches`, {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({ branches: existingBranches }),
  });
  assert.equal(safeEditRes.status, 200);

  // Adding a new branch above limit MUST fail with 402 LICENSE_LIMIT_EXCEEDED
  const extraBranch = {
    ...existingBranches[0],
    id: 'br-over-limit-test',
    name: 'Лишний филиал',
  };
  const overLimitBranchRes = await fetch(`${baseUrl}/api/v1/admin/branches`, {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({ branches: [...existingBranches, extraBranch] }),
  });
  assert.equal(overLimitBranchRes.status, 402);
  const overLimitJson = (await overLimitBranchRes.json()) as { error: { code: string } };
  assert.equal(overLimitJson.error.code, 'LICENSE_LIMIT_EXCEEDED');

  // Module entitlement disabled (`ai_gateway: false`) -> 402 LICENSE_MODULE_DISABLED
  const aiBlockedRes = await fetch(`${baseUrl}/api/v1/ai/strategy`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ question: 'Как поднять средний чек?' }),
  });
  assert.equal(aiBlockedRes.status, 402);
  const aiBlockedJson = (await aiBlockedRes.json()) as { error: { code: string } };
  assert.equal(aiBlockedJson.error.code, 'LICENSE_MODULE_DISABLED');

  // Staff limit (maxStaffUsers: 1, already 1 super admin) -> adding new staff returns 402
  const staffBlockedRes = await fetch(`${baseUrl}/api/v1/admin/team/users`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      name: 'Новый Менеджер',
      email: 'mgr-overlimit@restavo.ru',
      password: 'ManagerPassword#2026!',
      role: 'BRANCH_MANAGER',
      branchIds: ['br-nevsky'],
    }),
  });
  assert.equal(staffBlockedRes.status, 402);

  // ---------------- 5. ARC-161: REAL HEARTBEAT AGENT WITH SSRF GUARD ----------------
  let receivedHeartbeatPayload: Record<string, unknown> | null = null;
  const heartbeatLeaseToken = makeLease({
    leaseId: 'lease-from-central-hb',
    planCode: 'enterprise',
    planName: 'RESTAVO Enterprise (Heartbeat)',
    limits: { maxBranches: 50, maxProducts: 1000, maxStaffUsers: 100 },
  });

  mockCentralServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      try {
        receivedHeartbeatPayload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      } catch {
        receivedHeartbeatPayload = null;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, leaseToken: heartbeatLeaseToken }));
    });
  });
  await new Promise<void>((resolve) => mockCentralServer!.listen(0, '127.0.0.1', resolve));
  const mockCentralUrl = `http://127.0.0.1:${(mockCentralServer.address() as AddressInfo).port}`;

  // With default SSRF protection enabled, enrolling private loopback URL MUST be rejected
  const ssrfEnrollRes = await fetch(`${baseUrl}/api/v1/admin/license/enroll`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ centralPlatformUrl: mockCentralUrl }),
  });
  assert.equal(ssrfEnrollRes.status, 400);

  // Allow loopback specifically in test DB defense config to verify real HTTP heartbeat & lease sync
  await saveSecurityDefenseConfig(db, { ssrfBlockPrivateNetworks: false });
  const enrollOkRes = await fetch(`${baseUrl}/api/v1/admin/license/enroll`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      tenantName: 'Kuro & Rice Production',
      tenantId: 'tenant-kurorice',
      subscriptionId: 'sub-2026-ent',
      centralPlatformUrl: mockCentralUrl,
    }),
  });
  assert.equal(enrollOkRes.status, 200);

  const hbRes = await fetch(`${baseUrl}/api/v1/admin/license/heartbeat`, {
    method: 'POST',
    headers: authHeaders,
  });
  assert.equal(hbRes.status, 200);
  const hbData = (await hbRes.json()) as {
    ok: boolean;
    heartbeat: { status: string; leaseApplied: boolean; leaseId: string };
    snapshot: { activeLease: { planName: string } | null; identity: { heartbeatStatus: string } };
  };
  assert.equal(hbData.ok, true);
  assert.equal(hbData.heartbeat.status, 'ok');
  assert.equal(hbData.heartbeat.leaseApplied, true);
  assert.equal(hbData.heartbeat.leaseId, 'lease-from-central-hb');
  assert.equal(hbData.snapshot.activeLease?.planName, 'RESTAVO Enterprise (Heartbeat)');
  assert.equal(hbData.snapshot.identity.heartbeatStatus, 'ok');
  const hbReceived = receivedHeartbeatPayload as Record<string, unknown> | null;
  assert.ok(hbReceived);
  assert.equal(hbReceived.instanceId, identity1.instanceId);

  // ---------------- 6. KEY REVOCATION & INSTANCE REBIND ----------------
  const revokeRes = await fetch(`${baseUrl}/api/v1/admin/license/sso-keys/${encodeURIComponent(centralKid)}`, {
    method: 'DELETE',
    headers: authHeaders,
  });
  assert.equal(revokeRes.status, 200);

  // SSO token signed by revoked key MUST be rejected with 401
  const postRevokeToken = signEd25519Token(
    {
      kid: centralKid,
      iss: 'restavo-central',
      aud: 'restavo-instance',
      instanceId: identity1.instanceId,
      purpose: 'delegated_support_sso',
      actorEmail: 'engineer@restavo.ru',
      actorName: 'Инженер',
      reason: 'TICKET-745: после отзыва ключа',
      role: 'SUPER_ADMIN',
      jti: crypto.randomUUID(),
      iat: nowSec,
      exp: nowSec + 60,
    },
    centralKeys.privateKey,
  );
  const postRevokeRes = await fetch(`${baseUrl}/api/v1/restavo/sso/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: postRevokeToken }),
  });
  assert.equal(postRevokeRes.status, 401);

  // Rebind generates new instanceId and invalidates previous lease
  const rebindRes = await fetch(`${baseUrl}/api/v1/admin/license/enroll`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ rebindNewInstanceId: true }),
  });
  assert.equal(rebindRes.status, 200);
  const rebindData = (await rebindRes.json()) as {
    identity: { instanceId: string };
    snapshot: { activeLease: unknown };
  };
  assert.notEqual(rebindData.identity.instanceId, identity1.instanceId);
  assert.equal(rebindData.snapshot.activeLease, null);

  // Also verify direct helper sanity (unused imports guard)
  assert.equal(typeof applySignedLicenseLease, 'function');
  assert.equal(typeof registerSsoTrustedKey, 'function');
  assert.equal(typeof runLicenseHeartbeat, 'function');
});
