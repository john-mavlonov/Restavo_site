import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { createApp } from '../app.ts';
import { closeDb, getDb, initDb } from '../db.ts';
import { resolveIntegrationSecret, saveIntegrationConfig } from '../integrations.ts';
import {
  buildVaultAad,
  decryptWithVaultKey,
  encryptWithVaultKey,
} from './secretVault.ts';
import { generateTotpCode, generateTotpCodeForStep, getTotpStep } from './totp.ts';

let tmpDir = '';
let server: http.Server;
let baseUrl = '';
const prevPgDir = process.env.RESTAVO_PG_DIR;
const prevDatabaseUrl = process.env.DATABASE_URL;
const prevVaultKey = process.env.VAULT_MASTER_KEY;
const prevAdminPasscode = process.env.ADMIN_PASSCODE;
const prevNodeEnv = process.env.NODE_ENV;

async function apiJson<T = Record<string, unknown>>(
  pathname: string,
  options?: { method?: string; token?: string; body?: unknown },
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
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
  return { status: res.status, data: data as T };
}

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch05-security-'));
  process.env.RESTAVO_PG_DIR = tmpDir;
  delete process.env.DATABASE_URL;
  process.env.VAULT_MASTER_KEY = 'ch05-super-secret-master-key-not-in-postgres-2026!';
  delete process.env.ADMIN_PASSCODE;

  await closeDb();
  await initDb();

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
  if (prevAdminPasscode === undefined) delete process.env.ADMIN_PASSCODE;
  else process.env.ADMIN_PASSCODE = prevAdminPasscode;
  if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = prevNodeEnv;

  if (tmpDir && fs.existsSync(tmpDir)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Chapter 05: Managed staff_sessions, logout revocation, and live SSE disconnect on user block', async () => {
  // 1. Initial SuperAdmin setup creates a managed staff_sessions record
  const setup = await apiJson<{ token: string; sessionId: string; user: { userId: string } }>(
    '/api/v1/auth/setup',
    {
      method: 'POST',
      body: {
        name: 'Админ Безопасности',
        email: 'sec-admin@kurorice.ru',
        password: 'StrongPassword2026',
      },
    },
  );
  assert.equal(setup.status, 201);
  assert.ok(setup.data.token);
  assert.ok(setup.data.sessionId);

  // Active session appears in registry
  const sessionsRes = await apiJson<{ sessions: Array<{ id: string; isCurrent: boolean }> }>(
    '/api/v1/admin/security/sessions',
    { token: setup.data.token },
  );
  assert.equal(sessionsRes.status, 200);
  assert.ok(sessionsRes.data.sessions.some((s) => s.id === setup.data.sessionId && s.isCurrent));

  // 2. Create a branch manager, log in, open live SSE, then block the manager
  const createMgr = await apiJson<{ member: { id: string } }>('/api/v1/admin/team/users', {
    method: 'POST',
    token: setup.data.token,
    body: {
      name: 'Оператор Невский',
      email: 'ops-nevsky@kurorice.ru',
      password: 'OpsPassword2026',
      role: 'BRANCH_MANAGER',
      branchIds: ['br-nevsky'],
    },
  });
  assert.equal(createMgr.status, 201);
  const managerId = createMgr.data.member.id;

  const mgrLogin = await apiJson<{ token: string; sessionId: string }>('/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'ops-nevsky@kurorice.ru', password: 'OpsPassword2026' },
  });
  assert.equal(mgrLogin.status, 200);
  const mgrToken = mgrLogin.data.token;

  // Open SSE stream with single-use ticket
  const ticketRes = await apiJson<{ ticket: string }>('/api/v1/admin/sse-ticket', {
    method: 'POST',
    token: mgrToken,
  });
  assert.equal(ticketRes.status, 200);

  const sseReceived: string[] = [];
  const sseClosed = new Promise<void>((resolve) => {
    const req = http.get(
      `${baseUrl}/api/v1/orders/stream?ticket=${encodeURIComponent(ticketRes.data.ticket)}`,
      (res) => {
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          sseReceived.push(chunk);
        });
        res.on('end', () => resolve());
        res.on('close', () => resolve());
      },
    );
    req.on('error', () => resolve());
  });

  // Give stream a moment to attach and receive `connected`
  await new Promise((r) => setTimeout(r, 80));

  // Block manager account -> must revoke managed session AND send session_revoked on SSE
  const blockRes = await apiJson<{ revokedSessions: number; revokedStreams: number }>(
    `/api/v1/admin/team/users/${managerId}`,
    {
      method: 'PATCH',
      token: setup.data.token,
      body: { active: false },
    },
  );
  assert.equal(blockRes.status, 200);
  assert.ok(blockRes.data.revokedSessions >= 1);
  assert.ok(blockRes.data.revokedStreams >= 1);

  await sseClosed;
  const fullStream = sseReceived.join('');
  assert.match(fullStream, /event:\s*session_revoked/);

  // Next request with blocked manager's token MUST fail with 401 immediately
  const afterBlockMe = await apiJson('/api/v1/auth/me', { token: mgrToken });
  assert.equal(afterBlockMe.status, 401);

  // 3. Explicit logout revokes current session immediately
  const secondLogin = await apiJson<{ token: string }>('/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'sec-admin@kurorice.ru', password: 'StrongPassword2026' },
  });
  assert.equal(secondLogin.status, 200);
  const logoutRes = await apiJson<{ ok: boolean }>('/api/v1/auth/logout', {
    method: 'POST',
    token: secondLogin.data.token,
  });
  assert.equal(logoutRes.status, 200);
  const afterLogoutMe = await apiJson('/api/v1/auth/me', { token: secondLogin.data.token });
  assert.equal(afterLogoutMe.status, 401);
});

test('Chapter 05: Full RFC 6238 TOTP MFA enrollment, login challenge, replay guard, and one-time recovery codes', async () => {
  const login = await apiJson<{ token: string }>('/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'sec-admin@kurorice.ru', password: 'StrongPassword2026' },
  });
  assert.equal(login.status, 200);
  const adminToken = login.data.token;

  // Start MFA enrollment
  const start = await apiJson<{ secret: string; otpAuthUri: string; qrCodeDataUrl: string }>(
    '/api/v1/auth/mfa/enroll/start',
    { method: 'POST', token: adminToken },
  );
  assert.equal(start.status, 200);
  assert.ok(start.data.secret.length >= 16);
  assert.match(start.data.otpAuthUri, /^otpauth:\/\/totp\//);
  assert.match(start.data.qrCodeDataUrl, /^data:image\/png;base64,/);

  // Confirm with previous step TOTP (-1 window) so current step is free for next test
  const prevStep = getTotpStep(Date.now()) - 1;
  const enrollCode = generateTotpCodeForStep(start.data.secret, prevStep);
  const confirm = await apiJson<{ enabled: boolean; recoveryCodes: string[] }>(
    '/api/v1/auth/mfa/enroll/confirm',
    {
      method: 'POST',
      token: adminToken,
      body: { secret: start.data.secret, code: enrollCode },
    },
  );
  assert.equal(confirm.status, 200);
  assert.equal(confirm.data.enabled, true);
  assert.equal(confirm.data.recoveryCodes.length, 10);

  // Next login MUST return mfa_required and NO token
  const mfaLogin1 = await apiJson<{
    status: string;
    challengeToken: string;
    token?: string;
  }>('/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'sec-admin@kurorice.ru', password: 'StrongPassword2026' },
  });
  assert.equal(mfaLogin1.status, 200);
  assert.equal(mfaLogin1.data.status, 'mfa_required');
  assert.equal(mfaLogin1.data.token, undefined);
  assert.ok(mfaLogin1.data.challengeToken);

  // Verify MFA with current TOTP step -> authenticated
  const currentCode = generateTotpCode(start.data.secret);
  const verify1 = await apiJson<{ status: string; token: string; user: { mfaVerified: boolean } }>(
    '/api/v1/auth/mfa/verify',
    {
      method: 'POST',
      body: { challengeToken: mfaLogin1.data.challengeToken, code: currentCode },
    },
  );
  assert.equal(verify1.status, 200);
  assert.equal(verify1.data.status, 'authenticated');
  assert.equal(verify1.data.user.mfaVerified, true);
  assert.ok(verify1.data.token);

  // Replay guard: reusing the exact same TOTP code on a new challenge MUST be rejected
  const mfaLogin2 = await apiJson<{ status: string; challengeToken: string }>('/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'sec-admin@kurorice.ru', password: 'StrongPassword2026' },
  });
  const replay = await apiJson<{ error?: { code?: string } }>('/api/v1/auth/mfa/verify', {
    method: 'POST',
    body: { challengeToken: mfaLogin2.data.challengeToken, code: currentCode },
  });
  assert.equal(replay.status, 401);

  // One-time recovery code succeeds ONCE
  const recoveryCode = confirm.data.recoveryCodes[0];
  const verifyRc = await apiJson<{ status: string; usedRecoveryCode: boolean; token: string }>(
    '/api/v1/auth/mfa/verify',
    {
      method: 'POST',
      body: { challengeToken: mfaLogin2.data.challengeToken, code: recoveryCode },
    },
  );
  assert.equal(verifyRc.status, 200);
  assert.equal(verifyRc.data.usedRecoveryCode, true);
  assert.ok(verifyRc.data.token);

  // Second use of the SAME recovery code MUST fail with 401
  const mfaLogin3 = await apiJson<{ challengeToken: string }>('/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'sec-admin@kurorice.ru', password: 'StrongPassword2026' },
  });
  const secondRc = await apiJson('/api/v1/auth/mfa/verify', {
    method: 'POST',
    body: { challengeToken: mfaLogin3.data.challengeToken, code: recoveryCode },
  });
  assert.equal(secondRc.status, 401);
});

test('Chapter 05: Invitations TTL, failed-login lockout, and production passcode bypass block', async () => {
  // Log in as SuperAdmin using recovery code #2 (since MFA is enabled)
  const db = await getDb();
  const invAdmin = await apiJson<{ token: string }>('/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'sec-admin@kurorice.ru', password: 'StrongPassword2026' },
  });
  assert.equal(invAdmin.status, 200);

  // Create invitation via an invited owner or directly by unlocking a clean test superadmin
  const { createUserRecord } = await import('../db.ts');
  const { hashPassword } = await import('../auth.ts');
  await createUserRecord(db, {
    email: 'owner-no-mfa@kurorice.ru',
    name: 'Владелец Тест',
    passwordHash: hashPassword('OwnerPass2026'),
    role: 'OWNER',
    branchIds: [],
    active: true,
  });

  const ownerLogin = await apiJson<{ token: string }>('/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'owner-no-mfa@kurorice.ru', password: 'OwnerPass2026' },
  });
  assert.equal(ownerLogin.status, 200);

  // 1. Invitation create -> accept
  const inviteRes = await apiJson<{ inviteToken: string; invitation: { id: string } }>(
    '/api/v1/admin/team/invitations',
    {
      method: 'POST',
      token: ownerLogin.data.token,
      body: {
        name: 'Приглашённый Менеджер',
        email: 'invited-mgr@kurorice.ru',
        role: 'BRANCH_MANAGER',
        branchIds: ['br-nevsky'],
        ttlHours: 24,
      },
    },
  );
  assert.equal(inviteRes.status, 201);
  assert.ok(inviteRes.data.inviteToken.startsWith('rinv_'));

  const acceptRes = await apiJson<{ status: string; token: string }>('/api/v1/auth/invites/accept', {
    method: 'POST',
    body: {
      inviteToken: inviteRes.data.inviteToken,
      password: 'InvitedPass2026',
    },
  });
  assert.equal(acceptRes.status, 201);
  assert.equal(acceptRes.data.status, 'authenticated');
  assert.ok(acceptRes.data.token);

  // 2. Failed-login brute-force lockout (default 5 attempts -> 423)
  let lastStatus = 0;
  for (let i = 0; i < 5; i += 1) {
    const attempt = await apiJson('/api/v1/auth/login', {
      method: 'POST',
      body: { email: 'invited-mgr@kurorice.ru', password: 'WrongPassword999' },
    });
    lastStatus = attempt.status;
  }
  assert.equal(lastStatus, 423);

  // 3. Uncontrolled ADMIN_PASSCODE bypass is strictly rejected in production
  process.env.ADMIN_PASSCODE = 'ProdBypassSecret999';
  process.env.NODE_ENV = 'production';
  try {
    const prodPasscode = await apiJson<{ error?: { code?: string } }>('/api/v1/auth/login', {
      method: 'POST',
      body: { email: 'owner@kurorice.ru', password: 'ProdBypassSecret999' },
    });
    assert.equal(prodPasscode.status, 403);
    assert.equal(prodPasscode.data.error?.code, 'PASSCODE_BYPASS_DISABLED');
  } finally {
    process.env.NODE_ENV = prevNodeEnv ?? 'test';
    delete process.env.ADMIN_PASSCODE;
  }
});

test('Chapter 05: Secret Vault (zero master key in PostgreSQL, AAD integrity, Step-Up transactional rotation)', async () => {
  const db = await getDb();

  // 1. Encrypt an integration secret and verify zero plaintext & zero master key in PostgreSQL
  const botToken = '777777777:AAH-test-secret-vault-token-9999';
  await saveIntegrationConfig(db, 'telegram', {
    enabled: true,
    secrets: { botToken },
  });

  const legacySeed = await db.queryOne(
    "SELECT * FROM app_settings WHERE key = '__integrations_vault_seed'",
  );
  assert.equal(legacySeed, null, 'Legacy DB vault seed must NEVER exist in PostgreSQL');

  const allSettings = await db.query<{ key: string; value_json: string }>(
    'SELECT key, value_json FROM app_settings',
  );
  for (const row of allSettings.rows) {
    assert.ok(
      !row.value_json.includes(process.env.VAULT_MASTER_KEY!),
      'VAULT_MASTER_KEY must never be persisted in app_settings',
    );
  }

  const vaultRow = await db.queryOne<{ ciphertext: string; key_version: number; aad: string }>(
    "SELECT ciphertext, key_version, aad FROM vault_secrets WHERE scope = 'integration' AND provider = 'telegram' AND secret_key = 'botToken'",
  );
  assert.ok(vaultRow);
  assert.equal(Number(vaultRow.key_version), 1);
  assert.ok(vaultRow.ciphertext.startsWith('v2:1:'));
  assert.ok(!vaultRow.ciphertext.includes(botToken));

  // Verify AAD binding: decryption with wrong AAD MUST fail
  const wrongAadDecrypt = decryptWithVaultKey(
    vaultRow.ciphertext,
    buildVaultAad('integration', 'yookassa', 'secretKey'),
  );
  assert.equal(wrongAadDecrypt, null);
  const directEnc = encryptWithVaultKey('hello-aad', 'aad-1', 1);
  assert.equal(decryptWithVaultKey(directEnc, 'aad-2'), null);
  assert.equal(decryptWithVaultKey(directEnc, 'aad-1'), 'hello-aad');

  // 2. Create a SuperAdmin session WITHOUT step-up and verify rotate returns 403 STEP_UP_REQUIRED
  const { createUserRecord } = await import('../db.ts');
  const { hashPassword } = await import('../auth.ts');
  await createUserRecord(db, {
    email: 'vault-sa@kurorice.ru',
    name: 'СуперАдмин Vault',
    passwordHash: hashPassword('VaultPass2026'),
    role: 'SUPER_ADMIN',
    branchIds: [],
    active: true,
  });

  const saLogin = await apiJson<{ token: string }>('/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'vault-sa@kurorice.ru', password: 'VaultPass2026' },
  });
  assert.equal(saLogin.status, 200);

  const rotateBlocked = await apiJson<{ code?: string }>('/api/v1/admin/ops/vault/rotate', {
    method: 'POST',
    token: saLogin.data.token,
  });
  assert.equal(rotateBlocked.status, 403);
  assert.equal(rotateBlocked.data.code, 'STEP_UP_REQUIRED');

  // 3. Complete Step-Up -> transactional rotation bumps key_version 1 -> 2
  const stepUpRes = await apiJson<{ ok: boolean; stepUpActive: boolean }>('/api/v1/auth/step-up', {
    method: 'POST',
    token: saLogin.data.token,
    body: { password: 'VaultPass2026' },
  });
  assert.equal(stepUpRes.status, 200);
  assert.equal(stepUpRes.data.stepUpActive, true);

  const rotateOk = await apiJson<{
    ok: boolean;
    report: { previousKeyVersion: number; newKeyVersion: number; reencryptedVaultSecrets: number };
    vault: { activeKeyVersion: number; masterKeyStoredInDatabase: boolean };
  }>('/api/v1/admin/ops/vault/rotate', {
    method: 'POST',
    token: saLogin.data.token,
  });
  assert.equal(rotateOk.status, 200);
  assert.equal(rotateOk.data.report.previousKeyVersion, 1);
  assert.equal(rotateOk.data.report.newKeyVersion, 2);
  assert.ok(rotateOk.data.report.reencryptedVaultSecrets >= 1);
  assert.equal(rotateOk.data.vault.activeKeyVersion, 2);
  assert.equal(rotateOk.data.vault.masterKeyStoredInDatabase, false);

  // 4. After rotation to v2, integration secret STILL decrypts cleanly to exact original value!
  const resolved = await resolveIntegrationSecret(db, 'telegram', 'botToken');
  assert.equal(resolved.value, botToken);
  assert.equal(resolved.source, 'database');
});
