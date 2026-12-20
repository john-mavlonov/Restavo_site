import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  consumeSseTicket,
  hasEnvAdminPasscode,
  hashPassword,
  issueSseTicket,
  signSessionToken,
  verifyEnvAdminPasscode,
  verifyPassword,
  verifySessionToken,
} from './auth.ts';
import {
  ensureInstanceIdentity,
  registerSsoTrustedKey,
  verifyCentralEd25519SsoToken,
} from './core/licensing.ts';
import {
  adjustCustomerBonusAdmin,
  countSuperAdmins,
  createLogicalPostgresBackup,
  createUserRecord,
  creditOrderCashbackOnDelivered,
  getAdminBootstrapSnapshot,
  getCustomerById,
  getDb,
  getFunnelCounts,
  getPaymentById,
  getPublicStorefrontSnapshot,
  hasReviewForOrder,
  insertAppLog,
  insertGuestReview,
  insertNewOrder,
  listAppLogsFiltered,
  listCustomerBonusTransactions,
  listGuestReviews,
  listOrders,
  listTelegramNotifications,
  recordFunnelEvent,
  refundOrderBonusOnCancel,
  setGuestReviewPublished,
  updateOrderPaymentStatus,
  updateOrderStatus,
  upsertCustomerOnGuestAuth,
  type PgDatabase,
} from './db.ts';
import {
  buildCustomersCsv,
  buildOrdersCsv,
  computeAnalyticsSummary,
  escapeCsvCell,
} from './analytics.ts';
import {
  computeMaxSpendableBonus,
  computeOrderCashback,
  normalizePhoneDigits,
  requestGuestOtp,
  signGuestToken,
  verifyGuestOtp,
  verifyGuestToken,
} from './loyalty.ts';
import {
  computeTbankToken,
  createPaymentSession,
  refundOrderPayment,
  verifyTbankWebhookToken,
} from './payments.ts';
import {
  parseTelegramCallbackData,
  sendOrderToBranchTelegram,
  syncOrderTelegramMessage,
  verifyTelegramWebhookSecret,
} from './telegram.ts';
import { INITIAL_BRANCHES } from '../data/seedData.ts';
import {
  evaluateBranchAvailability,
  generatePreorderSlots,
  isPointInPolygon,
  isValidPreorderSlot,
  resolveDeliveryAutoBranch,
  resolveDeliveryZoneForAddress,
} from '../utils/deliveryEngine.ts';
import { suggestAddressesLocal } from './dadata.ts';
import {
  BUILT_IN_STOREFRONT_THEMES,
  INITIAL_STOREFRONT_CONFIG,
} from '../data/seedData.ts';
import {
  parseThemeFromMarkdown,
  resolveStorefrontPalette,
  serializeThemeToMarkdown,
} from '../components/storefront/storefrontTheme.ts';
import {
  listIntegrationViews,
  resolveIntegrationSecret,
  saveIntegrationConfig,
} from './integrations.ts';
import { resolveUploadedImagePath, saveUploadedImage } from './uploads.ts';
import { sanitizeCustomSvg } from './svgSanitizer.ts';
import {
  buildIconBundle,
  createCustomSvgIcon,
  deleteCustomSvgIcon,
  exportIconConfiguration,
  getDraftIconConfig,
  getPublishedIconConfig,
  listIconRevisions,
  previewIconImport,
  publishIconConfig,
  revertIconConfigToRevision,
  runIconDiagnostics,
  saveDraftIconConfig,
  searchIconCatalog,
} from './iconService.ts';
import { DEFAULT_ICON_SYSTEM_CONFIG } from '../icons/libraryRegistry.ts';

test('scrypt password hashing verifies correct password and rejects wrong password', () => {
  const hash = hashPassword('StrongPass!2026');
  assert.ok(hash.startsWith('scrypt$'));
  assert.equal(verifyPassword('StrongPass!2026', hash), true);
  assert.equal(verifyPassword('WrongPass!2026', hash), false);
});

test('ADMIN_PASSCODE normalization ignores empty quotes/placeholders and verifies trimmed secrets', () => {
  const prev = process.env.ADMIN_PASSCODE;
  try {
    process.env.ADMIN_PASSCODE = '""';
    assert.equal(hasEnvAdminPasscode(), false);

    process.env.ADMIN_PASSCODE = 'MY_ADMIN_PASSCODE';
    assert.equal(hasEnvAdminPasscode(), false);

    process.env.ADMIN_PASSCODE = '"SuperSecret#2026"';
    assert.equal(hasEnvAdminPasscode(), true);
    assert.equal(verifyEnvAdminPasscode('SuperSecret#2026'), true);
    assert.equal(verifyEnvAdminPasscode('  SuperSecret#2026  '), true);
    assert.equal(verifyEnvAdminPasscode('WrongSecret'), false);
  } finally {
    if (prev === undefined) delete process.env.ADMIN_PASSCODE;
    else process.env.ADMIN_PASSCODE = prev;
  }
});

test('T-Bank EACQ SHA-256 token verification accepts valid webhook and rejects tampered payload', () => {
  const prevPwd = process.env.TBANK_PASSWORD;
  try {
    process.env.TBANK_PASSWORD = 'SecretTerminalPassword123';
    const payload: Record<string, unknown> = {
      TerminalKey: 'TinkoffBankTest',
      OrderId: 'ord-test-1',
      Success: true,
      Status: 'CONFIRMED',
      PaymentId: 987654321,
      Amount: 129000,
      Data: { ignoredNestedObject: true },
    };
    const token = computeTbankToken(payload, 'SecretTerminalPassword123');
    assert.equal(verifyTbankWebhookToken({ ...payload, Token: token }), true);

    // Tampered amount must fail signature check
    assert.equal(verifyTbankWebhookToken({ ...payload, Amount: 100, Token: token }), false);
    assert.equal(verifyTbankWebhookToken({ ...payload, Token: '0'.repeat(64) }), false);
  } finally {
    if (prevPwd === undefined) delete process.env.TBANK_PASSWORD;
    else process.env.TBANK_PASSWORD = prevPwd;
  }
});

test('Telegram webhook secret verification and callback data parsing reject malformed inputs', () => {
  const prevSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  try {
    process.env.TELEGRAM_WEBHOOK_SECRET = 'tg_secret_token_9988';
    assert.equal(verifyTelegramWebhookSecret('tg_secret_token_9988'), true);
    assert.equal(verifyTelegramWebhookSecret('wrong_secret'), false);
    assert.equal(verifyTelegramWebhookSecret(undefined), false);

    assert.deepEqual(parseTelegramCallbackData('ord:ord-1050:ACCEPTED'), {
      orderId: 'ord-1050',
      nextStatus: 'ACCEPTED',
    });
    assert.equal(parseTelegramCallbackData('ord:ord-1050:DROP_TABLE'), null);
    assert.equal(parseTelegramCallbackData('bad:payload'), null);
  } finally {
    if (prevSecret === undefined) delete process.env.TELEGRAM_WEBHOOK_SECRET;
    else process.env.TELEGRAM_WEBHOOK_SECRET = prevSecret;
  }
});

test('PostgreSQL db seeds Kuro & Rice idempotently, isolates BRANCH_MANAGER, and persists orders + events', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-pg-test-'));
  let db: PgDatabase | null = null;

  try {
    db = await getDb(tmpDir);
    const pub = await getPublicStorefrontSnapshot(db);
    assert.ok(pub.branches.length >= 3);
    assert.ok(pub.products.length >= 6);
    assert.equal(await countSuperAdmins(db), 0);

    // Create SUPER_ADMIN and BRANCH_MANAGER
    const sa = await createUserRecord(db, {
      email: 'owner@kurorice.ru',
      name: 'Владелец Сети',
      passwordHash: hashPassword('OwnerSecret99'),
      role: 'SUPER_ADMIN',
      branchIds: [],
    });
    const manager = await createUserRecord(db, {
      email: 'manager@kurorice.ru',
      name: 'Менеджер Невский',
      passwordHash: hashPassword('ManagerSecret99'),
      role: 'BRANCH_MANAGER',
      branchIds: ['br-nevsky'],
    });

    assert.equal(await countSuperAdmins(db), 1);

    // Verify Bearer session token validation against DB
    const saToken = signSessionToken({
      userId: sa.id,
      email: sa.email,
      name: sa.name,
      role: sa.role,
      branchIds: sa.branchIds,
      authMethod: 'password',
    });
    const decoded = await verifySessionToken(saToken, db);
    assert.equal(decoded?.role, 'SUPER_ADMIN');

    // Insert new order and verify order_status_events & BRANCH_MANAGER isolation
    const created = await insertNewOrder(
      db,
      {
        branchId: 'br-petrograd',
        customerName: 'Тест Гость',
        customerPhone: '+7 (999) 111-22-33',
        fulfillment: 'delivery',
        address: 'Большой пр. П.С., 10',
        status: 'NEW',
        paymentMethod: 'online_tbank_sbp',
        paymentStatus: 'paid',
        items: [
          {
            id: 'itm-1',
            productId: 'prod-phila',
            productName: 'Филадельфия с охлаждённым лососем',
            quantity: 1,
            unitPrice: 690,
            modifiers: [],
          },
        ],
        subtotal: 690,
        discountAmount: 0,
        bonusSpent: 0,
        deliveryFee: 190,
        total: 880,
      },
      'Витрина гостя',
      'Тест создания заказа',
    );
    assert.equal(created.status, 'NEW');
    assert.equal(created.history.length, 1);

    const updated = await updateOrderStatus(db, created.id, 'ACCEPTED', sa.name, 'Принят на кухне');
    assert.equal(updated?.status, 'ACCEPTED');
    assert.equal(updated?.history.length, 2);

    // Manager assigned only to br-nevsky must NOT see br-petrograd orders
    const mgrBootstrap = await getAdminBootstrapSnapshot(db, manager.role, manager.branchIds);
    assert.equal(mgrBootstrap.branches.length, 1);
    assert.equal(mgrBootstrap.branches[0].id, 'br-nevsky');
    assert.ok(mgrBootstrap.orders.every((o) => o.branchId === 'br-nevsky'));
    assert.equal(mgrBootstrap.saSecrets, null);
    assert.ok((await listOrders(db)).some((o) => o.id === created.id));

    // Verify Central Ed25519 SSO verification (no local private key) and persistent jti anti-replay
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const identity = await ensureInstanceIdentity(db);
    await registerSsoTrustedKey(db, {
      kid: 'test-central-key-1',
      issuer: 'restavo-central',
      publicKeyPem: pubPem,
      label: 'Test Central Key',
    });
    const payloadB64 = Buffer.from(
      JSON.stringify({
        kid: 'test-central-key-1',
        iss: 'restavo-central',
        aud: 'restavo-instance',
        instanceId: identity.instanceId,
        purpose: 'superadmin_sso',
        actorEmail: 'support@restavo.ru',
        actorName: 'Алексей Орлов',
        reason: 'INC-100: проверка SSO',
        role: 'SUPER_ADMIN',
        jti: crypto.randomUUID(),
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 60,
      }),
    ).toString('base64url');
    const sigB64 = crypto.sign(null, Buffer.from(payloadB64), privateKey).toString('base64url');
    const ssoToken = `${payloadB64}.${sigB64}`;
    const firstVerify = await verifyCentralEd25519SsoToken(db, ssoToken);
    assert.equal(firstVerify.ok, true);
    const replayVerify = await verifyCentralEd25519SsoToken(db, ssoToken);
    assert.equal(replayVerify.ok, false);
    if (!replayVerify.ok) {
      assert.equal(replayVerify.status, 409);
    }

    // Verify single-use SSE ticket
    const ticket = issueSseTicket({
      userId: manager.id,
      email: manager.email,
      name: manager.name,
      role: manager.role,
      branchIds: manager.branchIds,
      authMethod: 'password',
    });
    assert.equal(consumeSseTicket(ticket)?.role, 'BRANCH_MANAGER');
    assert.equal(consumeSseTicket(ticket), null);
  } finally {
    await db?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Sandbox payment lifecycle (create -> pay -> refund) and Telegram outbox sync work end-to-end', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-pg-step2-'));
  const prevTbankKey = process.env.TBANK_TERMINAL_KEY;
  const prevTbankPwd = process.env.TBANK_PASSWORD;
  const prevTgToken = process.env.TELEGRAM_BOT_TOKEN;
  let db: PgDatabase | null = null;

  try {
    delete process.env.TBANK_TERMINAL_KEY;
    delete process.env.TBANK_PASSWORD;
    delete process.env.TELEGRAM_BOT_TOKEN;

    db = await getDb(tmpDir);
    const adminSnap = await getAdminBootstrapSnapshot(db, 'SUPER_ADMIN', []);
    const branch = adminSnap.branches.find((b) => b.id === 'br-nevsky') ?? adminSnap.branches[0];

    const order = await insertNewOrder(
      db,
      {
        branchId: branch.id,
        customerName: 'Анна Тестова',
        customerPhone: '+7 (999) 555-66-77',
        fulfillment: 'delivery',
        address: 'Невский пр., 22',
        status: 'NEW',
        paymentMethod: 'online_tbank_sbp',
        paymentStatus: 'pending',
        items: [
          {
            id: 'itm-sbx',
            productId: 'prod-phila',
            productName: 'Филадельфия с охлаждённым лососем',
            quantity: 2,
            unitPrice: 690,
            modifiers: [
              {
                groupName: 'Исключить',
                optionLabel: 'Без огурца',
                priceDelta: 0,
                isExclusion: true,
              },
            ],
          },
        ],
        subtotal: 1380,
        discountAmount: 0,
        bonusSpent: 0,
        deliveryFee: 0,
        total: 1380,
      },
      'Витрина гостя',
      'Ожидание онлайн-оплаты',
    );

    // 1. Create sandbox payment session
    const session = await createPaymentSession(db, order, 'tbank_sbp', 'http://localhost:3000');
    assert.equal(session.mode, 'sandbox');
    assert.equal(session.provider, 'tbank_sbp');
    assert.equal(session.amount, 1380);
    assert.ok(session.sandboxToken && session.sandboxToken.length >= 32);
    assert.ok(session.qrPayload?.includes('qr.nspk.ru/AD1000RESTAVO'));

    // 2. Confirm payment and ensure sandboxToken is cleared (single-use)
    const paidOrder = await updateOrderPaymentStatus(
      db,
      order.id,
      'paid',
      'Тест-шлюз Т-Банк СБП',
      'Оплата подтверждена в Sandbox',
      {
        paymentId: session.id,
        paymentRecordStatus: 'paid',
        clearSandboxToken: true,
      },
    );
    assert.equal(paidOrder?.paymentStatus, 'paid');
    const savedPayment = await getPaymentById(db, session.id);
    assert.equal(savedPayment?.status, 'paid');
    assert.equal(savedPayment?.sandboxToken, undefined);

    // 3. Dispatch Telegram kitchen card in preview outbox mode
    const notif = await sendOrderToBranchTelegram(db, paidOrder!, branch);
    assert.equal(notif.mode, 'preview');
    assert.equal(notif.deliveryStatus, 'queued_preview');
    assert.ok(notif.text.includes('❗ БЕЗ ОГУРЦА'));
    assert.equal(notif.buttons.length, 1);
    assert.equal(notif.buttons[0].nextStatus, 'ACCEPTED');

    // 4. Advance order to ACCEPTED and sync Telegram card button
    const acceptedOrder = await updateOrderStatus(db, order.id, 'ACCEPTED', 'Telegram · Шеф', 'Принято из Telegram');
    const synced = await syncOrderTelegramMessage(db, acceptedOrder!, branch);
    assert.ok(synced);
    assert.equal(synced?.buttons[0]?.nextStatus, 'PREPARING');
    assert.ok((await listTelegramNotifications(db, [branch.id])).length >= 1);

    // 5. Refund paid order on cancellation
    const refund = await refundOrderPayment(db, acceptedOrder!, 'Гость отменил заказ', 'Администратор');
    assert.equal(refund.refunded, true);
    assert.ok(refund.refundId);
    assert.equal((await getPaymentById(db, session.id))?.status, 'refunded');
  } finally {
    await db?.close();
    if (prevTbankKey !== undefined) process.env.TBANK_TERMINAL_KEY = prevTbankKey;
    if (prevTbankPwd !== undefined) process.env.TBANK_PASSWORD = prevTbankPwd;
    if (prevTgToken !== undefined) process.env.TELEGRAM_BOT_TOKEN = prevTgToken;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Guest OTP auth normalizes Russian phones, enforces attempt cap, and strictly isolates guest vs admin tokens', async () => {
  assert.equal(normalizePhoneDigits('+7 (999) 123-45-67'), '79991234567');
  assert.equal(normalizePhoneDigits('89991234567'), '79991234567');
  assert.equal(normalizePhoneDigits('9991234567'), '79991234567');
  assert.equal(normalizePhoneDigits('12345'), '');

  const req1 = requestGuestOtp('+7 (999) 700-11-22');
  assert.equal(req1.ok, true);
  if (!req1.ok) return;
  assert.ok(req1.demoCode && /^\d{6}$/.test(req1.demoCode));

  // Wrong code fails, correct code succeeds once, replay fails
  const wrong = verifyGuestOtp('89997001122', '000000');
  assert.equal(wrong.ok, false);

  const ok = verifyGuestOtp('89997001122', req1.demoCode!);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.phoneDigits, '79997001122');
  }

  const replay = verifyGuestOtp('+7 (999) 700-11-22', req1.demoCode!);
  assert.equal(replay.ok, false);

  // Brute-force lockout after 5 wrong attempts
  const req2 = requestGuestOtp('+7 (999) 700-33-44');
  assert.equal(req2.ok, true);
  if (!req2.ok) return;
  const badCode = req2.demoCode === '111111' ? '222222' : '111111';
  for (let i = 0; i < 5; i++) {
    const attempt = verifyGuestOtp('+7 (999) 700-33-44', badCode);
    assert.equal(attempt.ok, false);
  }
  const afterLockout = verifyGuestOtp('+7 (999) 700-33-44', req2.demoCode!);
  assert.equal(afterLockout.ok, false);

  // Strict guest vs admin token isolation
  const guestToken = signGuestToken({ customerId: 'cust-iso-1', phoneDigits: '79997001122' });
  const guestPrincipal = verifyGuestToken(guestToken);
  assert.equal(guestPrincipal?.customerId, 'cust-iso-1');
  assert.equal(guestPrincipal?.phoneDigits, '79997001122');
  // Guest token MUST NOT authenticate admin verifySessionToken
  assert.equal(await verifySessionToken(guestToken), null);

  // Admin token MUST NOT authenticate guest verifyGuestToken
  const adminToken = signSessionToken({
    userId: 'usr-admin-1',
    email: 'admin@kurorice.ru',
    name: 'Админ',
    role: 'SUPER_ADMIN',
    branchIds: [],
    authMethod: 'password',
  });
  assert.equal(verifyGuestToken(adminToken), null);
});

test('PostgreSQL loyalty lifecycle: idempotent welcome points, atomic spend guard, DELIVERED cashback, CANCELLED refund, and admin adjustment', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-pg-step3-'));
  let db: PgDatabase | null = null;

  try {
    db = await getDb(tmpDir);
    const adminSnap = await getAdminBootstrapSnapshot(db, 'SUPER_ADMIN', []);
    const bonusProgram = adminSnap.bonusProgram;
    const welcomeExpected = bonusProgram.welcomePoints;
    assert.ok(welcomeExpected > 0);

    // 1. First guest auth grants welcome bonus once (idempotent on second auth)
    const firstAuth = await upsertCustomerOnGuestAuth(db, '79998887766', 'Мария Гость');
    assert.equal(firstAuth.welcomeGranted, welcomeExpected);
    assert.equal(firstAuth.customer.bonusBalance, welcomeExpected);

    const secondAuth = await upsertCustomerOnGuestAuth(db, '79998887766', 'Мария Гость');
    assert.equal(secondAuth.welcomeGranted, 0);
    assert.equal(secondAuth.customer.bonusBalance, welcomeExpected);

    // 2. Atomic guard rejects spending more than current balance
    await assert.rejects(async () => {
      await insertNewOrder(
        db!,
        {
          branchId: 'br-nevsky',
          customerId: firstAuth.customer.id,
          customerName: 'Мария Гость',
          customerPhone: '+7 (999) 888-77-66',
          fulfillment: 'delivery',
          address: 'Невский пр., 55',
          status: 'NEW',
          paymentMethod: 'card_courier',
          paymentStatus: 'pending',
          items: [
            {
              id: 'itm-over',
              productId: 'prod-phila',
              productName: 'Филадельфия с охлаждённым лососем',
              quantity: 2,
              unitPrice: 690,
              modifiers: [],
            },
          ],
          subtotal: 1380,
          discountAmount: 0,
          bonusSpent: welcomeExpected + 250, // exceeds current balance!
          deliveryFee: 0,
          total: 1380 - (welcomeExpected + 250),
        },
        'Витрина гостя',
        'Проверка защиты от перерасхода',
      );
    }, /INSUFFICIENT_BONUS_BALANCE/);

    // Balance must remain unchanged after failed atomic deduction
    assert.equal((await getCustomerById(db, firstAuth.customer.id))?.bonusBalance, welcomeExpected);

    // 3. Valid order spending 120 bonus points succeeds and links customer
    const spend1 = 120;
    const maxSpend = computeMaxSpendableBonus(1380, welcomeExpected, bonusProgram);
    assert.equal(maxSpend, welcomeExpected);

    const order1 = await insertNewOrder(
      db,
      {
        branchId: 'br-nevsky',
        customerId: firstAuth.customer.id,
        customerName: 'Мария Гость',
        customerPhone: '+7 (999) 888-77-66',
        fulfillment: 'delivery',
        address: 'Невский пр., 55',
        status: 'NEW',
        paymentMethod: 'card_courier',
        paymentStatus: 'pending',
        items: [
          {
            id: 'itm-ok1',
            productId: 'prod-phila',
            productName: 'Филадельфия с охлаждённым лососем',
            quantity: 2,
            unitPrice: 690,
            modifiers: [],
          },
        ],
        subtotal: 1380,
        discountAmount: 0,
        bonusSpent: spend1,
        deliveryFee: 0,
        total: 1380 - spend1,
      },
      'Витрина гостя',
      'Заказ со списанием бонусов',
    );
    const balAfterOrder1 = welcomeExpected - spend1;
    assert.equal(order1.customerId, firstAuth.customer.id);
    const customerAfterOrder1 = await getCustomerById(db, firstAuth.customer.id);
    assert.equal(customerAfterOrder1?.bonusBalance, balAfterOrder1);
    assert.ok(customerAfterOrder1?.savedAddresses.includes('Невский пр., 55'));

    // 4. Delivering order credits cashback ONCE (idempotent on repeated call)
    const expectedCashback = computeOrderCashback(
      order1,
      adminSnap.products,
      customerAfterOrder1!.totalSpent,
      bonusProgram,
    ).cashback;
    assert.ok(expectedCashback > 0);

    await updateOrderStatus(db, order1.id, 'DELIVERED', 'Кухня', 'Доставлен');
    const accrual1 = await creditOrderCashbackOnDelivered(db, order1.id, 'Кухня');
    assert.equal(accrual1.credited, expectedCashback);
    const balAfterAccrual = balAfterOrder1 + expectedCashback;
    assert.equal((await getCustomerById(db, firstAuth.customer.id))?.bonusBalance, balAfterAccrual);

    const accrual2 = await creditOrderCashbackOnDelivered(db, order1.id, 'Кухня');
    assert.equal(accrual2.credited, 0);
    assert.equal((await getCustomerById(db, firstAuth.customer.id))?.bonusBalance, balAfterAccrual);

    // 5. Cancelling a second order that spent 80 B refunds 80 B ONCE (idempotent)
    const spend2 = 80;
    const order2 = await insertNewOrder(
      db,
      {
        branchId: 'br-nevsky',
        customerId: firstAuth.customer.id,
        customerName: 'Мария Гость',
        customerPhone: '+7 (999) 888-77-66',
        fulfillment: 'pickup',
        status: 'NEW',
        paymentMethod: 'card_courier',
        paymentStatus: 'pending',
        items: [
          {
            id: 'itm-ok2',
            productId: 'prod-phila',
            productName: 'Филадельфия с охлаждённым лососем',
            quantity: 1,
            unitPrice: 690,
            modifiers: [],
          },
        ],
        subtotal: 690,
        discountAmount: 0,
        bonusSpent: spend2,
        deliveryFee: 0,
        total: 690 - spend2,
      },
      'Витрина гостя',
      'Заказ для теста отмены',
    );
    assert.equal((await getCustomerById(db, firstAuth.customer.id))?.bonusBalance, balAfterAccrual - spend2);

    await updateOrderStatus(db, order2.id, 'CANCELLED', 'Админ', 'Отмена', 'Тест возврата бонусов');
    const refund1 = await refundOrderBonusOnCancel(db, order2.id, 'Админ', 'Тест возврата бонусов');
    assert.equal(refund1.refunded, spend2);
    assert.equal((await getCustomerById(db, firstAuth.customer.id))?.bonusBalance, balAfterAccrual);

    const refund2 = await refundOrderBonusOnCancel(db, order2.id, 'Админ', 'Повторный вызов');
    assert.equal(refund2.refunded, 0);

    // 6. Admin manual bonus adjustment persists transactionally + writes ledger row
    const adjusted = await adjustCustomerBonusAdmin(
      db,
      firstAuth.customer.id,
      150,
      'Компенсация опоздания',
      'Владелец Сети',
    );
    assert.equal(adjusted?.customer.bonusBalance, balAfterAccrual + 150);
    assert.equal(adjusted?.transaction.type, 'manual');

    const ledger = await listCustomerBonusTransactions(db, firstAuth.customer.id);
    const types = new Set(ledger.map((t) => t.type));
    assert.ok(types.has('welcome'));
    assert.ok(types.has('spend'));
    assert.ok(types.has('accrual'));
    assert.ok(types.has('refund'));
    assert.ok(types.has('manual'));
  } finally {
    await db?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Delivery engine: branch working hours, pre-order slots, and strict slot validation', () => {
  const nevsky = INITIAL_BRANCHES[0]; // 10:00–23:30 Europe/Moscow (UTC+3)

  // 15:00 MSK (12:00 UTC) -> open
  const openTime = new Date('2026-10-15T12:00:00Z');
  const openAvail = evaluateBranchAvailability(nevsky, openTime);
  assert.equal(openAvail.state, 'open');
  assert.equal(openAvail.canOrderNow, true);
  assert.equal(openAvail.canPreorder, true);

  // 04:00 MSK (01:00 UTC) -> closed outside hours, pre-order still available
  const nightTime = new Date('2026-10-15T01:00:00Z');
  const nightAvail = evaluateBranchAvailability(nevsky, nightTime);
  assert.equal(nightAvail.state, 'closed_hours');
  assert.equal(nightAvail.canOrderNow, false);
  assert.equal(nightAvail.canPreorder, true);

  // Paused branch -> neither immediate nor pre-order allowed
  const pausedAvail = evaluateBranchAvailability({ ...nevsky, status: 'paused' }, openTime);
  assert.equal(pausedAvail.state, 'paused');
  assert.equal(pausedAvail.canOrderNow, false);
  assert.equal(pausedAvail.canPreorder, false);

  // Pre-order slots respect prepMinutes + interval and reject tampered strings
  const slots = generatePreorderSlots(nevsky, openTime);
  assert.ok(slots.length > 10);
  assert.equal(slots[0].dayKey, 'today');
  assert.ok(slots.some((s) => s.dayKey === 'tomorrow'));
  assert.equal(isValidPreorderSlot(nevsky, slots[0].value, openTime), true);
  assert.equal(isValidPreorderSlot(nevsky, 'Сегодня, 03:17', openTime), false);
  assert.equal(isValidPreorderSlot(nevsky, '<script>alert(1)</script>', openTime), false);
});

test('Delivery engine: zone keyword matching, free-from threshold, min order, out-of-zone suburbs, and cross-branch suggestion', () => {
  // 1. Exact green zone match on Nevsky
  const greenUnderFree = resolveDeliveryZoneForAddress(
    INITIAL_BRANCHES,
    'br-nevsky',
    'Невский пр., 72, кв. 14',
    950,
  );
  assert.equal(greenUnderFree.matched, true);
  assert.equal(greenUnderFree.outOfZone, false);
  assert.equal(greenUnderFree.zone?.id, 'z-nv-green');
  assert.equal(greenUnderFree.deliveryFee, 0);
  assert.equal(greenUnderFree.belowMinOrder, false);

  // 2. Yellow zone on Nevsky with subtotal below minOrderAmount (1100) and below freeFromAmount (1800)
  const yellowLow = resolveDeliveryZoneForAddress(
    INITIAL_BRANCHES,
    'br-nevsky',
    'Лиговский пр., 40',
    800,
  );
  assert.equal(yellowLow.zone?.id, 'z-nv-yellow');
  assert.equal(yellowLow.deliveryFee, 190);
  assert.equal(yellowLow.belowMinOrder, true);
  assert.equal(yellowLow.remainingForFree, 1000);

  // Yellow zone above freeFromAmount -> free delivery
  const yellowFree = resolveDeliveryZoneForAddress(
    INITIAL_BRANCHES,
    'br-nevsky',
    'Лиговский пр., 40',
    2500,
  );
  assert.equal(yellowFree.deliveryFee, 0);
  assert.equal(yellowFree.belowMinOrder, false);
  assert.equal(yellowFree.remainingForFree, 0);

  // 3. Cross-branch suggestion: Petrograd street while selected branch is Nevsky
  const cross = resolveDeliveryZoneForAddress(
    INITIAL_BRANCHES,
    'br-nevsky',
    'Большой пр. П.С., 42',
    1500,
  );
  assert.equal(cross.suggestedBranchId, 'br-petrograd');
  assert.ok(cross.suggestedBranchName?.includes('Петроград'));

  // 4. Out-of-zone suburb is explicitly blocked
  const out = resolveDeliveryZoneForAddress(
    INITIAL_BRANCHES,
    'br-nevsky',
    'г. Пушкин, Московская ул., 12',
    2000,
  );
  assert.equal(out.outOfZone, true);
  assert.equal(out.matched, false);
});

test('Secure image uploads: accepts real PNG/JPEG/WebP, rejects SVG/oversized, and blocks path traversal', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-uploads-'));
  const prevDbPath = process.env.RESTAVO_DB_PATH;
  process.env.RESTAVO_DB_PATH = path.join(tmpDir, 'test.db');

  try {
    // Minimal valid 1x1 PNG binary
    const pngBase64 =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
    const saved = saveUploadedImage(pngBase64);
    assert.equal(saved.ok, true);
    if (!saved.ok) return;
    assert.ok(saved.url.startsWith('/uploads/img-'));
    assert.ok(saved.filename.endsWith('.png'));
    assert.equal(saved.mimeType, 'image/png');

    // Resolving saved filename works and stays inside tmpDir/uploads
    const resolved = resolveUploadedImagePath(saved.filename);
    assert.ok(resolved);
    assert.equal(resolved?.mimeType, 'image/png');
    assert.ok(fs.existsSync(resolved!.filePath));

    // Reject disguised SVG XSS payload
    const svgBase64 =
      'data:image/png;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
    const badSvg = saveUploadedImage(svgBase64);
    assert.equal(badSvg.ok, false);
    if (!badSvg.ok) {
      assert.equal(badSvg.status, 400);
    }

    // Reject oversized > 3 MB payload with 413
    const hugeBuf = Buffer.alloc(3 * 1024 * 1024 + 64, 0);
    hugeBuf[0] = 0x89;
    hugeBuf[1] = 0x50;
    hugeBuf[2] = 0x4e;
    hugeBuf[3] = 0x47;
    hugeBuf[4] = 0x0d;
    hugeBuf[5] = 0x0a;
    hugeBuf[6] = 0x1a;
    hugeBuf[7] = 0x0a;
    const tooBig = saveUploadedImage(hugeBuf.toString('base64'));
    assert.equal(tooBig.ok, false);
    if (!tooBig.ok) {
      assert.equal(tooBig.status, 413);
    }

    // Path traversal attempts return null
    assert.equal(resolveUploadedImagePath('../../etc/passwd'), null);
    assert.equal(resolveUploadedImagePath('../test.db'), null);
    assert.equal(resolveUploadedImagePath('evil.svg'), null);
  } finally {
    if (prevDbPath === undefined) {
      delete process.env.RESTAVO_DB_PATH;
    } else {
      process.env.RESTAVO_DB_PATH = prevDbPath;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CSV export neutralizes spreadsheet formula injection and outputs UTF-8 BOM Russian Excel CSV', async () => {
  assert.equal(escapeCsvCell("=CMD|'/C calc'!A0"), "'=CMD|'/C calc'!A0");
  assert.equal(escapeCsvCell('+2+2'), "'+2+2");
  assert.equal(escapeCsvCell('-1+1'), "'-1+1");
  assert.equal(escapeCsvCell('@SUM(A1:A10)'), "'@SUM(A1:A10)");
  assert.equal(escapeCsvCell('  =HYPERLINK("http://evil")'), '"\'  =HYPERLINK(""http://evil"")"');
  assert.equal(escapeCsvCell('Филадельфия; с лососем'), '"Филадельфия; с лососем"');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-pg-csv-'));
  let db: PgDatabase | null = null;
  try {
    db = await getDb(tmpDir);
    const snap = await getAdminBootstrapSnapshot(db, 'SUPER_ADMIN', []);
    const ordersCsv = buildOrdersCsv(snap.orders, snap.branches);
    assert.ok(ordersCsv.startsWith('\uFEFFНомер заказа;'));
    assert.ok(ordersCsv.includes('Невский'));

    const customersCsv = buildCustomersCsv(snap.customers);
    assert.ok(customersCsv.startsWith('\uFEFFID;Имя гостя;'));
  } finally {
    await db?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Live analytics summary, storefront funnel tracking, and verified guest reviews persist in PostgreSQL', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-pg-step5-'));
  let db: PgDatabase | null = null;
  try {
    db = await getDb(tmpDir);

    // 1. Seeded guest reviews exist idempotently
    const initialReviews = await listGuestReviews(db, { publishedOnly: true });
    assert.ok(initialReviews.length >= 3);

    // 2. Record storefront funnel events and verify branch scoping
    await recordFunnelEvent(db, 'visit', 'br-nevsky');
    await recordFunnelEvent(db, 'visit', 'br-nevsky');
    await recordFunnelEvent(db, 'view_product', 'br-nevsky', 'prod-phila');
    await recordFunnelEvent(db, 'add_to_cart', 'br-nevsky', 'prod-phila');
    await recordFunnelEvent(db, 'checkout_start', 'br-nevsky');
    await recordFunnelEvent(db, 'visit', 'br-petrograd');

    const nevskyFunnel = await getFunnelCounts(db, ['br-nevsky']);
    assert.equal(nevskyFunnel.visit, 2);
    assert.equal(nevskyFunnel.view_product, 1);
    assert.equal(nevskyFunnel.add_to_cart, 1);
    assert.equal(nevskyFunnel.checkout_start, 1);

    const allFunnel = await getFunnelCounts(db);
    assert.equal(allFunnel.visit, 3);

    // 3. Insert verified guest review, enforce duplicate check, and toggle published state
    const existingOrder = (await listOrders(db))[0];
    assert.equal(await hasReviewForOrder(db, existingOrder.orderNumber), false);
    const createdReview = await insertGuestReview(db, {
      orderId: existingOrder.id,
      orderNumber: existingOrder.orderNumber,
      branchId: existingOrder.branchId,
      authorName: 'Елена',
      rating: 5,
      comment: 'Очень свежие роллы и быстрая доставка!',
    });
    assert.equal(createdReview.published, true);
    assert.equal(await hasReviewForOrder(db, existingOrder.orderNumber), true);

    const hidden = await setGuestReviewPublished(db, createdReview.id, false);
    assert.equal(hidden?.published, false);
    assert.equal(
      (await listGuestReviews(db, { publishedOnly: true })).some((r) => r.id === createdReview.id),
      false,
    );
    assert.equal(
      (await listGuestReviews(db, { publishedOnly: false })).some((r) => r.id === createdReview.id),
      true,
    );

    // 4. Compute live analytics summary and verify invariants
    const snap = await getAdminBootstrapSnapshot(db, 'SUPER_ADMIN', []);
    const summary = computeAnalyticsSummary({
      orders: snap.orders,
      branches: snap.branches,
      products: snap.products,
      promotions: snap.promotions,
      funnelCounts: allFunnel,
      reviews: await listGuestReviews(db, { publishedOnly: false }),
    });
    assert.ok(summary.totalOrders > 0);
    assert.ok(summary.totalRevenue > 0);
    assert.equal(summary.avgCheck, Math.round(summary.totalRevenue / summary.totalOrders));
    assert.equal(summary.branchBreakdown.length, snap.branches.length);
    assert.ok(summary.abcMenu.length > 0);
    assert.ok(summary.abcMenu.some((row) => row.abc === 'A'));
    // Monotonic funnel invariant: visit >= view >= cart >= checkout >= paid
    for (let i = 1; i < summary.funnel.length; i++) {
      assert.ok(summary.funnel[i - 1].count >= summary.funnel[i].count);
    }
  } finally {
    await db?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Step 6: createLogicalPostgresBackup produces verified JSON snapshot with SHA-256 and listAppLogsFiltered filters by category/level/query', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-pg-step6-'));
  let db: PgDatabase | null = null;

  try {
    db = await getDb(tmpDir);

    // 1. Append varied audit logs and test server-side filtered queries
    await insertAppLog(db, 'AUDIT', 'Backup', 'Владелец скачал резервную копию БД');
    await insertAppLog(db, 'AUDIT', 'OrdersAPI', 'Заказ KR-9999 переведён в статус PREPARING');
    await insertAppLog(db, 'WARN', 'Loyalty', 'Отклонён неверный OTP-код');

    const teamLogs = await listAppLogsFiltered(db, { category: 'team', limit: 50 });
    assert.ok(teamLogs.some((l) => l.source === 'Backup' && l.message.includes('резервную копию')));
    assert.equal(teamLogs.some((l) => l.source === 'OrdersAPI'), false);

    const orderSearch = await listAppLogsFiltered(db, { category: 'orders', query: 'KR-9999' });
    assert.equal(orderSearch.length, 1);
    assert.equal(orderSearch[0].source, 'OrdersAPI');

    const warnLogs = await listAppLogsFiltered(db, { level: 'WARN', query: 'OTP' });
    assert.equal(warnLogs.length, 1);
    assert.equal(warnLogs[0].source, 'Loyalty');

    // 2. Create consistent PostgreSQL logical snapshot in REPEATABLE READ transaction
    const backup = await createLogicalPostgresBackup(db);
    assert.ok(backup.jsonBuffer.length > 4096, 'Backup buffer should contain full PostgreSQL logical snapshot');
    assert.ok(backup.engineVersion.startsWith('PostgreSQL'));
    assert.ok(backup.migrationsCount >= 2);

    const computedSha = crypto.createHash('sha256').update(backup.jsonBuffer).digest('hex');
    assert.equal(backup.sha256, computedSha, 'Backup SHA-256 checksum must match payload');

    const snapshot = JSON.parse(backup.jsonBuffer.toString('utf8')) as {
      format: string;
      tables: Record<string, Record<string, unknown>[]>;
    };
    assert.equal(snapshot.format, 'restavo-postgresql-snapshot-v1');

    const sourceOrdersCount = (await listOrders(db)).length;
    assert.ok(sourceOrdersCount > 0, 'Source DB has seeded orders');
    assert.equal(snapshot.tables.orders.length, sourceOrdersCount, 'Snapshot preserves exact order count');
    assert.ok(snapshot.tables.products.length >= 5, 'Snapshot preserves products');
    assert.ok(
      snapshot.tables.app_logs.some(
        (row) => row.source === 'Backup' && String(row.message).includes('резервную копию'),
      ),
      'Snapshot preserves recent PostgreSQL writes',
    );
  } finally {
    await db?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Geo-polygon automatic delivery router selects branch by GPS coordinates and rejects out-of-zone suburbs', () => {
  // Ray-casting point-in-polygon sanity check
  const square: [number, number][] = [
    [59.92, 30.30],
    [59.95, 30.30],
    [59.95, 30.37],
    [59.92, 30.37],
  ];
  assert.equal(isPointInPolygon([59.935, 30.335], square), true);
  assert.equal(isPointInPolygon([60.05, 30.45], square), false);

  // 1. Marata St (59.9278, 30.3518) -> auto-routes to Nevsky branch
  const nevskyAuto = resolveDeliveryAutoBranch(
    INITIAL_BRANCHES,
    'Санкт-Петербург, ул. Марата, 24',
    { lat: 59.9278, lon: 30.3518 },
    1200,
  );
  assert.equal(nevskyAuto.outOfZone, false);
  assert.equal(nevskyAuto.matchMethod, 'polygon');
  assert.equal(nevskyAuto.resolvedBranchId, 'br-nevsky');

  // 2. Bolshoy pr. P.S. (59.9614, 30.3055) -> auto-routes to Petrograd branch
  const petroAuto = resolveDeliveryAutoBranch(
    INITIAL_BRANCHES,
    'Санкт-Петербург, Большой пр. П.С., 42',
    { lat: 59.9614, lon: 30.3055 },
    1200,
  );
  assert.equal(petroAuto.outOfZone, false);
  assert.equal(petroAuto.matchMethod, 'polygon');
  assert.equal(petroAuto.resolvedBranchId, 'br-petrograd');

  // 3. 6-ya liniya V.O. (59.9426, 30.2815) -> auto-routes to Vasilyevsky branch
  const voAuto = resolveDeliveryAutoBranch(
    INITIAL_BRANCHES,
    'Санкт-Петербург, 6-я линия В.О., 29',
    { lat: 59.9426, lon: 30.2815 },
    1200,
  );
  assert.equal(voAuto.outOfZone, false);
  assert.equal(voAuto.matchMethod, 'polygon');
  assert.equal(voAuto.resolvedBranchId, 'br-vasilyevsky');

  // 4. Murino (60.0505, 30.4430) -> outside all polygons -> outOfZone: true
  const murino = resolveDeliveryAutoBranch(
    INITIAL_BRANCHES,
    'г. Мурино, бульвар Менделеева, 10',
    { lat: 60.0505, lon: 30.443 },
    2500,
  );
  assert.equal(murino.outOfZone, true);
  assert.equal(murino.matched, false);

  // 5. DaData local fallback returns Saint Petersburg street suggestions with real GPS coordinates
  const suggestions = suggestAddressesLocal('Марата', 5);
  assert.ok(suggestions.length >= 1);
  assert.ok(suggestions[0].value.toLowerCase().includes('марата'));
  assert.equal(typeof suggestions[0].lat, 'number');
  assert.equal(typeof suggestions[0].lon, 'number');
});

test('Super Admin storefront theme settings enforce light-only, dark-only, and custom color palettes', () => {
  // Light-only forces light palette even if requestedDark = true
  const lightOnlyCfg = {
    ...INITIAL_STOREFRONT_CONFIG,
    themeSettings: {
      ...INITIAL_STOREFRONT_CONFIG.themeSettings!,
      lightEnabled: true,
      darkEnabled: false,
      lightColors: {
        ...INITIAL_STOREFRONT_CONFIG.themeSettings!.lightColors,
        accent: '#0F766E',
      },
    },
  };
  const pal1 = resolveStorefrontPalette(lightOnlyCfg, true);
  assert.equal(pal1.isDark, false);
  assert.equal(pal1.accent, '#0F766E');

  // Dark-only forces dark palette even if requestedDark = false
  const darkOnlyCfg = {
    ...INITIAL_STOREFRONT_CONFIG,
    themeSettings: {
      ...INITIAL_STOREFRONT_CONFIG.themeSettings!,
      lightEnabled: false,
      darkEnabled: true,
      darkColors: {
        ...INITIAL_STOREFRONT_CONFIG.themeSettings!.darkColors,
        bg: '#101418',
      },
    },
  };
  const pal2 = resolveStorefrontPalette(darkOnlyCfg, false);
  assert.equal(pal2.isDark, true);
  assert.equal(pal2.bg, '#101418');
});

test('Markdown (.md) storefront theme export and import round-trip accurately and reject invalid payloads', () => {
  const sourceTheme = BUILT_IN_STOREFRONT_THEMES[2]; // Tokyo Midnight
  const md = serializeThemeToMarkdown(sourceTheme);
  assert.ok(md.includes('# Тема витрины:'));
  assert.ok(md.includes('## Светлая тема'));
  assert.ok(md.includes('## Тёмная тема'));

  const parsed = parseThemeFromMarkdown(md);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.theme.name, sourceTheme.name);
  assert.equal(parsed.theme.activeNavStyle, sourceTheme.activeNavStyle);
  assert.equal(parsed.theme.productCardVariant, sourceTheme.productCardVariant);
  assert.equal(parsed.theme.categoryCardVariant, sourceTheme.categoryCardVariant);
  assert.equal(
    parsed.theme.themeSettings.darkColors.accent.toLowerCase(),
    sourceTheme.themeSettings.darkColors.accent.toLowerCase(),
  );
  assert.equal(
    (parsed.theme.themeSettings.lightColors.priceText ?? '').toLowerCase(),
    (sourceTheme.themeSettings.lightColors.priceText ?? '').toLowerCase(),
  );

  const emptyRes = parseThemeFromMarkdown('');
  assert.equal(emptyRes.ok, false);
  const badRes = parseThemeFromMarkdown('# Random text\nNo tables or hex values here');
  assert.equal(badRes.ok, false);
});

test('Encrypted server integrations vault encrypts secrets at rest, masks views, and falls back to env', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-pg-int-'));
  const prevEnv = process.env.DADATA_API_KEY;
  let db: PgDatabase | null = null;
  try {
    process.env.DADATA_API_KEY = 'env_fallback_dadata_9999';
    db = await getDb(tmpDir);

    const envRes = await resolveIntegrationSecret(db, 'dadata', 'apiKey');
    assert.equal(envRes.value, 'env_fallback_dadata_9999');
    assert.equal(envRes.source, 'env');

    const rawSecret = 'super_secret_dadata_live_token_4242';
    const saved = await saveIntegrationConfig(db, 'dadata', {
      enabled: true,
      publicConfig: { cityHint: 'Санкт-Петербург' },
      secrets: { apiKey: rawSecret },
    });

    assert.equal(saved.enabled, true);
    assert.equal(saved.source, 'database');
    const apiKeyView = saved.secrets.find((s) => s.key === 'apiKey');
    assert.equal(apiKeyView?.configured, true);
    assert.ok(apiKeyView?.maskedPreview?.endsWith('4242'));
    assert.equal(apiKeyView?.maskedPreview?.includes('super_secret'), false);

    const row = await db.queryOne<{ secrets_enc_json: string }>(
      'SELECT secrets_enc_json FROM integrations_config WHERE provider = $1',
      ['dadata'],
    );
    assert.ok(row && row.secrets_enc_json.length > 20);
    assert.equal(row?.secrets_enc_json.includes(rawSecret), false);

    const dbRes = await resolveIntegrationSecret(db, 'dadata', 'apiKey');
    assert.equal(dbRes.value, rawSecret);
    assert.equal(dbRes.source, 'database');

    const allViews = await listIntegrationViews(db);
    assert.equal(allViews.length, 5);
    assert.equal(JSON.stringify(allViews).includes(rawSecret), false);

    // When explicitly disabled in DB, resolver blocks secret resolution cleanly
    await saveIntegrationConfig(db, 'dadata', { enabled: false });
    const disabledRes = await resolveIntegrationSecret(db, 'dadata', 'apiKey');
    assert.equal(disabledRes.value, '');
    assert.equal(disabledRes.source, 'none');

    // Clearing the DB secret while re-enabling falls back to process.env
    await saveIntegrationConfig(db, 'dadata', { enabled: true, clearSecrets: ['apiKey'] });
    const fallbackRes = await resolveIntegrationSecret(db, 'dadata', 'apiKey');
    assert.equal(fallbackRes.value, 'env_fallback_dadata_9999');
    assert.equal(fallbackRes.source, 'env');
  } finally {
    await db?.close();
    if (prevEnv === undefined) delete process.env.DADATA_API_KEY;
    else process.env.DADATA_API_KEY = prevEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SVG sanitizer accepts clean vector icons with currentColor adaptation and blocks XSS / XXE / external URLs / oversized payloads', () => {
  const clean = sanitizeCustomSvg(
    '<svg viewBox="0 0 24 24" width="24" height="24"><path d="M4 12h16" stroke="#FF0000" stroke-width="2" fill="none"/></svg>',
    { adaptColor: true },
  );
  assert.equal(clean.ok, true);
  if (clean.ok) {
    assert.equal(clean.svgData.viewBox, '0 0 24 24');
    assert.equal(clean.svgData.nodes.length, 1);
    assert.equal(clean.svgData.nodes[0].attrs.stroke, 'currentColor');
  }

  // Reject <script>, inline on* handlers, <foreignObject>, <!DOCTYPE>, external URLs, and >32KB
  assert.equal(
    sanitizeCustomSvg('<svg viewBox="0 0 24 24"><script>alert(1)</script><path d="M0 0h10"/></svg>').ok,
    false,
  );
  assert.equal(
    sanitizeCustomSvg('<svg viewBox="0 0 24 24"><path d="M0 0h10" onclick="alert(1)"/></svg>').ok,
    false,
  );
  assert.equal(
    sanitizeCustomSvg('<svg viewBox="0 0 24 24"><foreignObject><div>xss</div></foreignObject></svg>').ok,
    false,
  );
  assert.equal(
    sanitizeCustomSvg('<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg viewBox="0 0 24 24"><path d="M0 0"/></svg>').ok,
    false,
  );
  assert.equal(
    sanitizeCustomSvg('<svg viewBox="0 0 24 24"><path d="M0 0" fill="url(https://evil.com/x)"/></svg>').ok,
    false,
  );
  const oversized = `<svg viewBox="0 0 24 24"><path d="${'M0 0 '.repeat(8000)}"/></svg>`;
  assert.equal(sanitizeCustomSvg(oversized).ok, false);
});

test('Centralized Iconify icon service resolves 7-level hierarchy across all 8 libraries, supports draft/publish/revert, custom SVGs, bilingual search, diagnostics, and JSON export/import', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-pg-icons-'));
  let db: PgDatabase | null = null;
  try {
    db = await getDb(tmpDir);

    // 1. Diagnostics verify 100% coverage across all 8 local Iconify libraries
    const diag = await runIconDiagnostics(db);
    assert.equal(diag.supportedLibrariesCount, 8);
    assert.equal(diag.libraryCoverage.length, 8);
    assert.equal(diag.missingMappingsCount, 0);
    for (const cov of diag.libraryCoverage) {
      assert.equal(cov.available, true);
      assert.equal(cov.coveragePercent, 100, `Library ${cov.library} should have 100% semantic coverage`);
    }

    // 2. Custom SVG create + assign via override + delete cleanup
    const createdSvg = await createCustomSvgIcon(db, {
      name: 'Брендовый ролл',
      slug: 'brand-roll',
      description: 'Тестовый SVG',
      rawSvg: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" stroke="#111" fill="none"/></svg>',
      adaptColor: true,
    });
    assert.equal(createdSvg.ok, true);
    if (!createdSvg.ok) return;

    // 3. Draft save does not mutate published config
    const draftCfg = {
      ...DEFAULT_ICON_SYSTEM_CONFIG,
      global: {
        ...DEFAULT_ICON_SYSTEM_CONFIG.global,
        library: 'ph' as const,
        style: 'duotone' as const,
      },
      areas: {
        ...DEFAULT_ICON_SYSTEM_CONFIG.areas,
        admin: { inherit: false, library: 'lucide' as const, style: 'outline' as const },
      },
      sections: {
        bottomNav: { inherit: false, library: 'mingcute' as const, style: 'fill' as const },
      },
      overrides: {
        bag: { source: 'custom' as const, customSvgId: createdSvg.icon.id },
      },
    };
    await saveDraftIconConfig(db, draftCfg, 'Тест-Админ');
    assert.equal((await getPublishedIconConfig(db)).global.library, 'solar');
    assert.equal((await getDraftIconConfig(db))?.global.library, 'ph');

    // 4. Publish atomically bumps version, clears draft, creates revision, and resolves 7-level priority
    const published = await publishIconConfig(db, draftCfg, 'Тест-Админ', 'Переход на Phosphor Duotone');
    assert.equal(published.global.library, 'ph');
    assert.equal(await getDraftIconConfig(db), null);
    const revs = await listIconRevisions(db);
    assert.ok(revs.length >= 1);

    const bundle = await buildIconBundle(db);
    // Global resolution -> ph duotone
    assert.equal(bundle.resolved['default::home']?.library, 'ph');
    assert.equal(bundle.resolved['default::home']?.appliedLevel, 'global');
    // Area override -> admin uses lucide
    assert.equal(bundle.resolved['area:admin::home']?.library, 'lucide');
    assert.equal(bundle.resolved['area:admin::home']?.appliedLevel, 'area');
    // Section override -> bottomNav uses mingcute
    assert.equal(bundle.resolved['section:bottomNav::home']?.library, 'mingcute');
    assert.equal(bundle.resolved['section:bottomNav::home']?.appliedLevel, 'section');
    // Per-icon custom SVG override wins over everything
    assert.equal(bundle.resolved['section:bottomNav::bag']?.source, 'custom');
    assert.equal(bundle.resolved['section:bottomNav::bag']?.appliedLevel, 'override');

    // 5. Bilingual Russian & English paginated catalog search works locally
    const ruSearch = searchIconCatalog({ query: 'корзина', library: 'all', style: 'all', page: 1, pageSize: 12 });
    assert.ok(ruSearch.total > 0);
    assert.ok(ruSearch.items.length > 0 && ruSearch.items.length <= 12);

    // 6. Export & Import preview round-trip
    const exported = await exportIconConfiguration(db, true);
    assert.equal(exported.format, 'restavo-icons-v1');
    const preview = await previewIconImport(db, exported, 'merge');
    assert.equal(preview.ok, true);

    // 7. Revision rollback restores earlier state & deleting custom SVG clears active override cleanly
    const delOutcome = await deleteCustomSvgIcon(db, createdSvg.icon.id);
    assert.equal(delOutcome.deleted, true);
    assert.ok(delOutcome.clearedSemanticIds.includes('bag'));

    const reverted = await revertIconConfigToRevision(db, revs[0].id, 'Тест-Админ');
    assert.ok(reverted && reverted.configVersion > published.configVersion);
  } finally {
    await db?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
