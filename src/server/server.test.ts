import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  consumeSseTicket,
  hasEnvAdminPasscode,
  hashPassword,
  issueEd25519SsoToken,
  issueSseTicket,
  signSessionToken,
  verifyEd25519SsoToken,
  verifyEnvAdminPasscode,
  verifyPassword,
  verifySessionToken,
} from './auth.ts';
import {
  adjustCustomerBonusAdmin,
  countSuperAdmins,
  createConsistentSqliteBackup,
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
  INITIAL_STOREFRONT_PRESETS,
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

test('SQLite db seeds Kuro & Rice idempotently, isolates BRANCH_MANAGER, and persists orders + events', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-test-'));
  const tmpDbPath = path.join(tmpDir, 'test.db');

  try {
    const db = getDb(tmpDbPath);
    const pub = getPublicStorefrontSnapshot(db);
    assert.ok(pub.branches.length >= 3);
    assert.ok(pub.products.length >= 6);
    assert.equal(countSuperAdmins(db), 0);

    // Create SUPER_ADMIN and BRANCH_MANAGER
    const sa = createUserRecord(db, {
      email: 'owner@kurorice.ru',
      name: 'Владелец Сети',
      passwordHash: hashPassword('OwnerSecret99'),
      role: 'SUPER_ADMIN',
      branchIds: [],
    });
    const manager = createUserRecord(db, {
      email: 'manager@kurorice.ru',
      name: 'Менеджер Невский',
      passwordHash: hashPassword('ManagerSecret99'),
      role: 'BRANCH_MANAGER',
      branchIds: ['br-nevsky'],
    });

    assert.equal(countSuperAdmins(db), 1);

    // Verify Bearer session token validation against DB
    const saToken = signSessionToken({
      userId: sa.id,
      email: sa.email,
      name: sa.name,
      role: sa.role,
      branchIds: sa.branchIds,
      authMethod: 'password',
    });
    const decoded = verifySessionToken(saToken, db);
    assert.equal(decoded?.role, 'SUPER_ADMIN');

    // Insert new order and verify order_status_events & BRANCH_MANAGER isolation
    const created = insertNewOrder(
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

    const updated = updateOrderStatus(db, created.id, 'ACCEPTED', sa.name, 'Принят на кухне');
    assert.equal(updated?.status, 'ACCEPTED');
    assert.equal(updated?.history.length, 2);

    // Manager assigned only to br-nevsky must NOT see br-petrograd orders
    const mgrBootstrap = getAdminBootstrapSnapshot(db, manager.role, manager.branchIds);
    assert.equal(mgrBootstrap.branches.length, 1);
    assert.equal(mgrBootstrap.branches[0].id, 'br-nevsky');
    assert.ok(mgrBootstrap.orders.every((o) => o.branchId === 'br-nevsky'));
    assert.equal(mgrBootstrap.saSecrets, null);
    assert.ok(listOrders(db).some((o) => o.id === created.id));

    // Verify Ed25519 SSO verification and persistent jti anti-replay
    const sso = issueEd25519SsoToken('support@restavo.ru', 'Алексей Орлов');
    const firstVerify = verifyEd25519SsoToken(sso.token, db);
    assert.equal(firstVerify.ok, true);
    const replayVerify = verifyEd25519SsoToken(sso.token, db);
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
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Sandbox payment lifecycle (create -> pay -> refund) and Telegram outbox sync work end-to-end', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-step2-'));
  const tmpDbPath = path.join(tmpDir, 'test.db');
  const prevTbankKey = process.env.TBANK_TERMINAL_KEY;
  const prevTbankPwd = process.env.TBANK_PASSWORD;
  const prevTgToken = process.env.TELEGRAM_BOT_TOKEN;

  try {
    delete process.env.TBANK_TERMINAL_KEY;
    delete process.env.TBANK_PASSWORD;
    delete process.env.TELEGRAM_BOT_TOKEN;

    const db = getDb(tmpDbPath);
    const adminSnap = getAdminBootstrapSnapshot(db, 'SUPER_ADMIN', []);
    const branch = adminSnap.branches.find((b) => b.id === 'br-nevsky') ?? adminSnap.branches[0];

    const order = insertNewOrder(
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
    const paidOrder = updateOrderPaymentStatus(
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
    const savedPayment = getPaymentById(db, session.id);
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
    const acceptedOrder = updateOrderStatus(db, order.id, 'ACCEPTED', 'Telegram · Шеф', 'Принято из Telegram');
    const synced = await syncOrderTelegramMessage(db, acceptedOrder!, branch);
    assert.ok(synced);
    assert.equal(synced?.buttons[0]?.nextStatus, 'PREPARING');
    assert.ok(listTelegramNotifications(db, [branch.id]).length >= 1);

    // 5. Refund paid order on cancellation
    const refund = await refundOrderPayment(db, acceptedOrder!, 'Гость отменил заказ', 'Администратор');
    assert.equal(refund.refunded, true);
    assert.ok(refund.refundId);
    assert.equal(getPaymentById(db, session.id)?.status, 'refunded');
  } finally {
    if (prevTbankKey !== undefined) process.env.TBANK_TERMINAL_KEY = prevTbankKey;
    if (prevTbankPwd !== undefined) process.env.TBANK_PASSWORD = prevTbankPwd;
    if (prevTgToken !== undefined) process.env.TELEGRAM_BOT_TOKEN = prevTgToken;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Guest OTP auth normalizes Russian phones, enforces attempt cap, and strictly isolates guest vs admin tokens', () => {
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
  assert.equal(verifySessionToken(guestToken), null);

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

test('SQLite loyalty lifecycle: idempotent welcome points, atomic spend guard, DELIVERED cashback, CANCELLED refund, and admin adjustment', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-step3-'));
  const tmpDbPath = path.join(tmpDir, 'test.db');

  try {
    const db = getDb(tmpDbPath);
    const adminSnap = getAdminBootstrapSnapshot(db, 'SUPER_ADMIN', []);
    const bonusProgram = adminSnap.bonusProgram;
    const welcomeExpected = bonusProgram.welcomePoints;
    assert.ok(welcomeExpected > 0);

    // 1. First guest auth grants welcome bonus once (idempotent on second auth)
    const firstAuth = upsertCustomerOnGuestAuth(db, '79998887766', 'Мария Гость');
    assert.equal(firstAuth.welcomeGranted, welcomeExpected);
    assert.equal(firstAuth.customer.bonusBalance, welcomeExpected);

    const secondAuth = upsertCustomerOnGuestAuth(db, '79998887766', 'Мария Гость');
    assert.equal(secondAuth.welcomeGranted, 0);
    assert.equal(secondAuth.customer.bonusBalance, welcomeExpected);

    // 2. Atomic guard rejects spending more than current balance
    assert.throws(() => {
      insertNewOrder(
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
    assert.equal(getCustomerById(db, firstAuth.customer.id)?.bonusBalance, welcomeExpected);

    // 3. Valid order spending 120 bonus points succeeds and links customer
    const spend1 = 120;
    const maxSpend = computeMaxSpendableBonus(1380, welcomeExpected, bonusProgram);
    assert.equal(maxSpend, welcomeExpected);

    const order1 = insertNewOrder(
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
    assert.equal(getCustomerById(db, firstAuth.customer.id)?.bonusBalance, balAfterOrder1);
    assert.ok(getCustomerById(db, firstAuth.customer.id)?.savedAddresses.includes('Невский пр., 55'));

    // 4. Delivering order credits cashback ONCE (idempotent on repeated call)
    const expectedCashback = computeOrderCashback(
      order1,
      adminSnap.products,
      getCustomerById(db, firstAuth.customer.id)!.totalSpent,
      bonusProgram,
    ).cashback;
    assert.ok(expectedCashback > 0);

    updateOrderStatus(db, order1.id, 'DELIVERED', 'Кухня', 'Доставлен');
    const accrual1 = creditOrderCashbackOnDelivered(db, order1.id, 'Кухня');
    assert.equal(accrual1.credited, expectedCashback);
    const balAfterAccrual = balAfterOrder1 + expectedCashback;
    assert.equal(getCustomerById(db, firstAuth.customer.id)?.bonusBalance, balAfterAccrual);

    const accrual2 = creditOrderCashbackOnDelivered(db, order1.id, 'Кухня');
    assert.equal(accrual2.credited, 0);
    assert.equal(getCustomerById(db, firstAuth.customer.id)?.bonusBalance, balAfterAccrual);

    // 5. Cancelling a second order that spent 80 B refunds 80 B ONCE (idempotent)
    const spend2 = 80;
    const order2 = insertNewOrder(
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
    assert.equal(getCustomerById(db, firstAuth.customer.id)?.bonusBalance, balAfterAccrual - spend2);

    updateOrderStatus(db, order2.id, 'CANCELLED', 'Админ', 'Отмена', 'Тест возврата бонусов');
    const refund1 = refundOrderBonusOnCancel(db, order2.id, 'Админ', 'Тест возврата бонусов');
    assert.equal(refund1.refunded, spend2);
    assert.equal(getCustomerById(db, firstAuth.customer.id)?.bonusBalance, balAfterAccrual);

    const refund2 = refundOrderBonusOnCancel(db, order2.id, 'Админ', 'Повторный вызов');
    assert.equal(refund2.refunded, 0);

    // 6. Admin manual bonus adjustment persists transactionally + writes ledger row
    const adjusted = adjustCustomerBonusAdmin(
      db,
      firstAuth.customer.id,
      150,
      'Компенсация опоздания',
      'Владелец Сети',
    );
    assert.equal(adjusted?.customer.bonusBalance, balAfterAccrual + 150);
    assert.equal(adjusted?.transaction.type, 'manual');

    const ledger = listCustomerBonusTransactions(db, firstAuth.customer.id);
    const types = new Set(ledger.map((t) => t.type));
    assert.ok(types.has('welcome'));
    assert.ok(types.has('spend'));
    assert.ok(types.has('accrual'));
    assert.ok(types.has('refund'));
    assert.ok(types.has('manual'));
  } finally {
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

test('CSV export neutralizes spreadsheet formula injection and outputs UTF-8 BOM Russian Excel CSV', () => {
  assert.equal(escapeCsvCell("=CMD|'/C calc'!A0"), "'=CMD|'/C calc'!A0");
  assert.equal(escapeCsvCell('+2+2'), "'+2+2");
  assert.equal(escapeCsvCell('-1+1'), "'-1+1");
  assert.equal(escapeCsvCell('@SUM(A1:A10)'), "'@SUM(A1:A10)");
  assert.equal(escapeCsvCell('  =HYPERLINK("http://evil")'), '"\'  =HYPERLINK(""http://evil"")"');
  assert.equal(escapeCsvCell('Филадельфия; с лососем'), '"Филадельфия; с лососем"');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-csv-'));
  try {
    const db = getDb(path.join(tmpDir, 'test.db'));
    const snap = getAdminBootstrapSnapshot(db, 'SUPER_ADMIN', []);
    const ordersCsv = buildOrdersCsv(snap.orders, snap.branches);
    assert.ok(ordersCsv.startsWith('\uFEFFНомер заказа;'));
    assert.ok(ordersCsv.includes('Невский'));

    const customersCsv = buildCustomersCsv(snap.customers);
    assert.ok(customersCsv.startsWith('\uFEFFID;Имя гостя;'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Live analytics summary, storefront funnel tracking, and verified guest reviews persist in SQLite', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-step5-'));
  try {
    const db = getDb(path.join(tmpDir, 'test.db'));

    // 1. Seeded guest reviews exist idempotently
    const initialReviews = listGuestReviews(db, { publishedOnly: true });
    assert.ok(initialReviews.length >= 3);

    // 2. Record storefront funnel events and verify branch scoping
    recordFunnelEvent(db, 'visit', 'br-nevsky');
    recordFunnelEvent(db, 'visit', 'br-nevsky');
    recordFunnelEvent(db, 'view_product', 'br-nevsky', 'prod-phila');
    recordFunnelEvent(db, 'add_to_cart', 'br-nevsky', 'prod-phila');
    recordFunnelEvent(db, 'checkout_start', 'br-nevsky');
    recordFunnelEvent(db, 'visit', 'br-petrograd');

    const nevskyFunnel = getFunnelCounts(db, ['br-nevsky']);
    assert.equal(nevskyFunnel.visit, 2);
    assert.equal(nevskyFunnel.view_product, 1);
    assert.equal(nevskyFunnel.add_to_cart, 1);
    assert.equal(nevskyFunnel.checkout_start, 1);

    const allFunnel = getFunnelCounts(db);
    assert.equal(allFunnel.visit, 3);

    // 3. Insert verified guest review, enforce duplicate check, and toggle published state
    const existingOrder = listOrders(db)[0];
    assert.equal(hasReviewForOrder(db, existingOrder.orderNumber), false);
    const createdReview = insertGuestReview(db, {
      orderId: existingOrder.id,
      orderNumber: existingOrder.orderNumber,
      branchId: existingOrder.branchId,
      authorName: 'Елена',
      rating: 5,
      comment: 'Очень свежие роллы и быстрая доставка!',
    });
    assert.equal(createdReview.published, true);
    assert.equal(hasReviewForOrder(db, existingOrder.orderNumber), true);

    const hidden = setGuestReviewPublished(db, createdReview.id, false);
    assert.equal(hidden?.published, false);
    assert.equal(
      listGuestReviews(db, { publishedOnly: true }).some((r) => r.id === createdReview.id),
      false,
    );
    assert.equal(
      listGuestReviews(db, { publishedOnly: false }).some((r) => r.id === createdReview.id),
      true,
    );

    // 4. Compute live analytics summary and verify invariants
    const snap = getAdminBootstrapSnapshot(db, 'SUPER_ADMIN', []);
    const summary = computeAnalyticsSummary({
      orders: snap.orders,
      branches: snap.branches,
      products: snap.products,
      promotions: snap.promotions,
      funnelCounts: allFunnel,
      reviews: listGuestReviews(db, { publishedOnly: false }),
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
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Step 6: createConsistentSqliteBackup produces valid SQLite 3 snapshot and listAppLogsFiltered filters by category/level/query', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-step6-'));
  const tmpDbPath = path.join(tmpDir, 'source.db');
  const verifyBackupPath = path.join(tmpDir, 'verified-backup.db');

  try {
    const db = getDb(tmpDbPath);

    // 1. Append varied audit logs and test server-side filtered queries
    insertAppLog(db, 'AUDIT', 'Backup', 'Владелец скачал резервную копию БД');
    insertAppLog(db, 'AUDIT', 'OrdersAPI', 'Заказ KR-9999 переведён в статус PREPARING');
    insertAppLog(db, 'WARN', 'Loyalty', 'Отклонён неверный OTP-код');

    const teamLogs = listAppLogsFiltered(db, { category: 'team', limit: 50 });
    assert.ok(teamLogs.some((l) => l.source === 'Backup' && l.message.includes('резервную копию')));
    assert.equal(teamLogs.some((l) => l.source === 'OrdersAPI'), false);

    const orderSearch = listAppLogsFiltered(db, { category: 'orders', query: 'KR-9999' });
    assert.equal(orderSearch.length, 1);
    assert.equal(orderSearch[0].source, 'OrdersAPI');

    const warnLogs = listAppLogsFiltered(db, { level: 'WARN', query: 'OTP' });
    assert.equal(warnLogs.length, 1);
    assert.equal(warnLogs[0].source, 'Loyalty');

    // 2. Create consistent SQLite snapshot via VACUUM INTO
    const beforeTmpFiles = fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('restavo-backup-'));
    const snapshotBuf = createConsistentSqliteBackup(db);
    const afterTmpFiles = fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('restavo-backup-'));

    assert.equal(afterTmpFiles.length, beforeTmpFiles.length, 'Temp backup file must be cleaned up');
    assert.ok(snapshotBuf.length > 4096, 'Backup buffer should contain full SQLite database');
    assert.equal(
      snapshotBuf.subarray(0, 16).toString('utf8'),
      'SQLite format 3\0',
      'Snapshot must start with valid SQLite 3 magic header',
    );

    // 3. Open the snapshot independently and verify persisted data integrity
    fs.writeFileSync(verifyBackupPath, snapshotBuf);
    const restoredDb = new DatabaseSync(verifyBackupPath);
    try {
      const orderCount = restoredDb.prepare('SELECT COUNT(*) AS cnt FROM orders').get() as { cnt: number };
      const productCount = restoredDb.prepare('SELECT COUNT(*) AS cnt FROM products').get() as { cnt: number };
      const logRow = restoredDb
        .prepare("SELECT message FROM app_logs WHERE source = 'Backup' LIMIT 1")
        .get() as { message: string } | undefined;

      const sourceOrdersCount = listOrders(db).length;
      assert.ok(sourceOrdersCount > 0, 'Source DB has seeded orders');
      assert.equal(orderCount.cnt, sourceOrdersCount, 'Restored snapshot preserves exact order count');
      assert.ok(productCount.cnt >= 5, 'Restored snapshot preserves products');
      assert.ok(logRow?.message.includes('резервную копию'), 'Restored snapshot preserves recent WAL writes');
    } finally {
      restoredDb.close();
    }
  } finally {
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
  const preset = INITIAL_STOREFRONT_PRESETS[0];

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
  const pal1 = resolveStorefrontPalette(lightOnlyCfg, preset, true);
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
  const pal2 = resolveStorefrontPalette(darkOnlyCfg, preset, false);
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

test('Encrypted server integrations vault encrypts secrets at rest, masks views, and falls back to env', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-int-'));
  const prevEnv = process.env.DADATA_API_KEY;
  try {
    process.env.DADATA_API_KEY = 'env_fallback_dadata_9999';
    const db = getDb(path.join(tmpDir, 'test.db'));

    const envRes = resolveIntegrationSecret(db, 'dadata', 'apiKey');
    assert.equal(envRes.value, 'env_fallback_dadata_9999');
    assert.equal(envRes.source, 'env');

    const rawSecret = 'super_secret_dadata_live_token_4242';
    const saved = saveIntegrationConfig(db, 'dadata', {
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

    const row = db
      .prepare('SELECT secrets_enc_json FROM integrations_config WHERE provider = ?')
      .get('dadata') as { secrets_enc_json: string };
    assert.ok(row.secrets_enc_json.length > 20);
    assert.equal(row.secrets_enc_json.includes(rawSecret), false);

    const dbRes = resolveIntegrationSecret(db, 'dadata', 'apiKey');
    assert.equal(dbRes.value, rawSecret);
    assert.equal(dbRes.source, 'database');

    const allViews = listIntegrationViews(db);
    assert.equal(allViews.length, 5);
    assert.equal(JSON.stringify(allViews).includes(rawSecret), false);

    // When explicitly disabled in DB, resolver blocks secret resolution cleanly
    saveIntegrationConfig(db, 'dadata', { enabled: false });
    const disabledRes = resolveIntegrationSecret(db, 'dadata', 'apiKey');
    assert.equal(disabledRes.value, '');
    assert.equal(disabledRes.source, 'none');

    // Clearing the DB secret while re-enabling falls back to process.env
    saveIntegrationConfig(db, 'dadata', { enabled: true, clearSecrets: ['apiKey'] });
    const fallbackRes = resolveIntegrationSecret(db, 'dadata', 'apiKey');
    assert.equal(fallbackRes.value, 'env_fallback_dadata_9999');
    assert.equal(fallbackRes.source, 'env');
  } finally {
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

test('Centralized Iconify icon service resolves 7-level hierarchy across all 8 libraries, supports draft/publish/revert, custom SVGs, bilingual search, diagnostics, and JSON export/import', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-icons-'));
  try {
    const db = getDb(path.join(tmpDir, 'test.db'));

    // 1. Diagnostics verify 100% coverage across all 8 local Iconify libraries
    const diag = runIconDiagnostics(db);
    assert.equal(diag.supportedLibrariesCount, 8);
    assert.equal(diag.libraryCoverage.length, 8);
    assert.equal(diag.missingMappingsCount, 0);
    for (const cov of diag.libraryCoverage) {
      assert.equal(cov.available, true);
      assert.equal(cov.coveragePercent, 100, `Library ${cov.library} should have 100% semantic coverage`);
    }

    // 2. Custom SVG create + assign via override + delete cleanup
    const createdSvg = createCustomSvgIcon(db, {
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
    saveDraftIconConfig(db, draftCfg, 'Тест-Админ');
    assert.equal(getPublishedIconConfig(db).global.library, 'solar');
    assert.equal(getDraftIconConfig(db)?.global.library, 'ph');

    // 4. Publish atomically bumps version, clears draft, creates revision, and resolves 7-level priority
    const published = publishIconConfig(db, draftCfg, 'Тест-Админ', 'Переход на Phosphor Duotone');
    assert.equal(published.global.library, 'ph');
    assert.equal(getDraftIconConfig(db), null);
    const revs = listIconRevisions(db);
    assert.ok(revs.length >= 1);

    const bundle = buildIconBundle(db);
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
    const exported = exportIconConfiguration(db, true);
    assert.equal(exported.format, 'restavo-icons-v1');
    const preview = previewIconImport(db, exported, 'merge');
    assert.equal(preview.ok, true);

    // 7. Revision rollback restores earlier state & deleting custom SVG clears active override cleanly
    const delOutcome = deleteCustomSvgIcon(db, createdSvg.icon.id);
    assert.equal(delOutcome.deleted, true);
    assert.ok(delOutcome.clearedSemanticIds.includes('bag'));

    const reverted = revertIconConfigToRevision(db, revs[0].id, 'Тест-Админ');
    assert.ok(reverted && reverted.configVersion > published.configVersion);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});





