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
  getDb,
  initDb,
  listBranches,
  listProducts,
  replaceBranches,
  replaceProducts,
} from '../db.ts';
import {
  claimPersonalOfferAtomic,
  updateCustomerBirthDateWithAntiReuse,
} from './promoCodesEngine.ts';
import { dispatchCustomerNotification } from './communicationsEngine.ts';
import type {
  AutomationDryRunResult,
  CampaignDeliveryRecord,
  ChannelReadinessSummary,
  CommunicationChannelSettings,
  MarketingAutomationRecord,
  MarketingCampaign,
  PromoCodeImportResult,
  PromoCodeRecord,
  PromoCodeReservationRecord,
  StorefrontPersonalOffersResponse,
} from '../../types/domain.ts';

test('Chapter 20 (ARC-096, ARC-100..ARC-105): Atomic Single-Use Promo Codes, Personal Offers Anti-Fraud, Real Channels & Consent, Automations, Refund-Adjusted Attribution', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch20-'));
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

  // Ensure open 24/7 branch & clean product without required modifiers
  const branches = await listBranches(db);
  assert.ok(branches.length > 0);
  const openBranch = {
    ...branches[0],
    status: 'open' as const,
    openTime: '00:00',
    closeTime: '23:59',
    acceptingOrders: true,
  };
  await replaceBranches(db, [openBranch, ...branches.slice(1)]);

  const products = await listProducts(db);
  const prod = {
    ...products[0],
    price: 1200,
    inStock: true,
    hidden: false,
    soldOutBranchIds: [],
    variants: [],
    modifierGroupIds: [],
    modifierOverrides: [],
    branchOverrides: [{ branchId: openBranch.id, inStock: true, localPrice: 1200 }],
  };
  await replaceProducts(db, [prod, ...products.slice(1)]);

  const { app } = createApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  // Setup initial Super Admin in fresh DB
  const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Admin Ch20',
      email: 'admin20@restavo.test',
      password: 'StrongPassword123!',
    }),
  });
  assert.equal(setupRes.status, 201);
  const loginData = (await setupRes.json()) as { token: string };
  const adminToken = loginData.token;
  assert.ok(adminToken);

  const adminHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${adminToken}`,
  };

  // Create a dedicated active promotion for managed promo codes
  const promoCreateRes = await fetch(`${baseUrl}/api/v1/admin/marketing/promotions`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      title: 'Скидка 250 ₽ по промокоду (Ch20)',
      mechanic: 'fixed_discount',
      active: true,
      value: 250,
      fulfillment: 'all',
      branchIds: [],
      categoryIds: [],
      minSubtotal: 500,
      rfmSegments: [],
      daysOfWeek: [],
      stacking: 'best_for_guest',
      priority: 90,
      visibility: 'private',
    }),
  });
  assert.equal(promoCreateRes.status, 201);
  const { promotion: promoRule } = (await promoCreateRes.json()) as { promotion: { id: string } };

  // =========================================================================
  // DoD #1: Single-use promo code under two simultaneous checkouts
  // =========================================================================
  const codeCreateRes = await fetch(`${baseUrl}/api/v1/admin/marketing/promo-codes`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      promotionId: promoRule.id,
      code: 'RACE1X',
      kind: 'single_use',
      maxUses: 1,
      maxUsesPerCustomer: 1,
      utmSource: 'telegram',
      utmCampaign: 'race_test',
    }),
  });
  assert.equal(codeCreateRes.status, 201);
  const { promoCode: singleCode } = (await codeCreateRes.json()) as { promoCode: PromoCodeRecord };
  assert.equal(singleCode.code, 'RACE1X');
  assert.equal(singleCode.deepLinkPath, '/?promo=RACE1X');

  const makeOrderPayload = (phone: string, guestName: string) => ({
    branchId: openBranch.id,
    fulfillment: 'pickup',
    paymentMethod: 'cash',
    customerName: guestName,
    customerPhone: phone,
    promoCode: 'RACE1X',
    items: [{ productId: prod.id, quantity: 1 }],
  });

  // Fire TWO concurrent checkouts simultaneously!
  const [r1, r2] = await Promise.all([
    fetch(`${baseUrl}/api/v1/public/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeOrderPayload('+7 (999) 111-00-01', 'Гость Первый')),
    }),
    fetch(`${baseUrl}/api/v1/public/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeOrderPayload('+7 (999) 111-00-02', 'Гость Второй')),
    }),
  ]);

  const statuses = [r1.status, r2.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [201, 409], 'Exactly one simultaneous checkout must win (201) and the other must be rejected (409)');

  const winnerRes = r1.status === 201 ? r1 : r2;
  const loserRes = r1.status === 409 ? r1 : r2;
  const winnerBody = (await winnerRes.json()) as { order: { id: string; discountAmount: number; promoCode?: string } };
  const loserBody = (await loserRes.json()) as { error?: { code?: string } };

  assert.equal(loserBody.error?.code, 'PROMO_CODE_EXHAUSTED');
  assert.equal(winnerBody.order.discountAmount, 250);

  // Cancel winning order -> reservation must be released so another guest can use RACE1X
  const cancelRes = await fetch(
    `${baseUrl}/api/v1/admin/orders/${encodeURIComponent(winnerBody.order.id)}/cancel`,
    {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ reason: 'Тест освобождения промокода' }),
    },
  );
  assert.equal(cancelRes.status, 200);

  const reservationsRes = await fetch(
    `${baseUrl}/api/v1/admin/marketing/promo-codes/reservations?promoCodeId=${encodeURIComponent(singleCode.id)}`,
    { headers: adminHeaders },
  );
  assert.equal(reservationsRes.status, 200);
  const { reservations } = (await reservationsRes.json()) as {
    reservations: PromoCodeReservationRecord[];
  };
  assert.ok(reservations.some((r) => r.status === 'released'));

  const retryRes = await fetch(`${baseUrl}/api/v1/public/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(makeOrderPayload('+7 (999) 111-00-03', 'Гость Третий')),
  });
  assert.equal(retryRes.status, 201, 'Released single-use code must become usable again after order cancellation');

  // =========================================================================
  // ARC-096: Batch generation + CSV & XLSX export/import round-trip
  // =========================================================================
  const batchRes = await fetch(`${baseUrl}/api/v1/admin/marketing/promo-codes/batch`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      promotionId: promoRule.id,
      prefix: 'PARTNER',
      count: 4,
      length: 6,
      kind: 'partner',
      partnerName: '=HYPERLINK("http://evil.test","Click")',
      utmSource: 'blogger_a',
    }),
  });
  assert.equal(batchRes.status, 201);
  const batchBody = (await batchRes.json()) as { count: number; promoCodes: PromoCodeRecord[] };
  assert.equal(batchBody.count, 4);

  const csvExportRes = await fetch(
    `${baseUrl}/api/v1/admin/marketing/promo-codes/export?format=csv&promotionId=${encodeURIComponent(promoRule.id)}`,
    { headers: { Authorization: `Bearer ${adminToken}` } },
  );
  assert.equal(csvExportRes.status, 200);
  const csvText = await csvExportRes.text();
  assert.ok(csvText.includes('RACE1X'));
  // Formula-injection neutralization check: leading '=' must be prefixed with single quote
  assert.ok(csvText.includes("'=HYPERLINK"), 'CSV export must neutralize Excel formula injection');

  const xlsxExportRes = await fetch(
    `${baseUrl}/api/v1/admin/marketing/promo-codes/export?format=xlsx&promotionId=${encodeURIComponent(promoRule.id)}`,
    { headers: { Authorization: `Bearer ${adminToken}` } },
  );
  assert.equal(xlsxExportRes.status, 200);
  const xlsxBuf = Buffer.from(await xlsxExportRes.arrayBuffer());
  assert.ok(xlsxBuf.length > 500);

  const csvImportRes = await fetch(`${baseUrl}/api/v1/admin/marketing/promo-codes/import`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      format: 'csv',
      defaultPromotionId: promoRule.id,
      contentBase64: Buffer.from(
        'code,kind,max_uses,partner_name\nIMPORTED10,public,10,PartnerImport\n',
        'utf-8',
      ).toString('base64'),
    }),
  });
  assert.equal(csvImportRes.status, 200);
  const { result: importRes } = (await csvImportRes.json()) as { result: PromoCodeImportResult };
  assert.equal(importRes.createdCount, 1);

  // =========================================================================
  // DoD #3: Unconfigured channel provider blocks campaign launch explicitly
  // =========================================================================
  const blockedSmtpRes = await fetch(`${baseUrl}/api/v1/admin/marketing/campaigns`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      name: 'Попытка без SMTP',
      targetSegment: 'lost',
      channel: 'email_smtp',
      message: 'Тестовое письмо',
      strictProviderCheck: true,
    }),
  });
  assert.equal(blockedSmtpRes.status, 422, 'Unconfigured email_smtp must block campaign launch with 422');
  const blockedSmtpBody = (await blockedSmtpRes.json()) as { error?: { code?: string } };
  assert.equal(blockedSmtpBody.error?.code, 'CHANNEL_PROVIDER_NOT_CONFIGURED');

  const blockedSmsRes = await fetch(`${baseUrl}/api/v1/admin/marketing/campaigns`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      name: 'Попытка без SMS.ru',
      targetSegment: 'lost',
      channel: 'sms_ru',
      message: 'Тестовое SMS',
      strictProviderCheck: true,
    }),
  });
  assert.equal(blockedSmsRes.status, 422, 'Unconfigured sms_ru with strictProviderCheck must block launch with 422');
  const blockedSmsBody = (await blockedSmsRes.json()) as { error?: { code?: string } };
  assert.equal(blockedSmsBody.error?.code, 'CHANNEL_PROVIDER_NOT_CONFIGURED');

  // =========================================================================
  // DoD #2: 2 test customers (1 subscribed, 1 unsubscribed) + refund reduces attributed revenue
  // =========================================================================
  // Isolate segment 'lost' to strictly 2 test customers
  await db.query("UPDATE customers SET segment = 'active' WHERE segment = 'lost'");
  await db.query(
    `INSERT INTO customers (
      id, name, phone, email, segment, orders_count, total_spent, avg_check,
      days_since_last_order, bonus_balance, favorite_dish, marketing_opt_in, marketing_channels_json, timezone
    ) VALUES
      ('cust-ch20-sub', 'Подписанный Гость', '+79992220001', 'sub@example.com', 'lost', 2, 3000, 1500, 95, 0, 'Ролл', TRUE, '{}', 'Europe/Moscow'),
      ('cust-ch20-unsub', 'Отписанный Гость', '+79992220002', 'unsub@example.com', 'lost', 2, 3000, 1500, 95, 0, 'Ролл', FALSE, '{}', 'Europe/Moscow')`,
  );

  // Operational vs marketing consent separation check (ARC-102):
  // Unsubscribed customer must still receive operational notifications, but NOT marketing ones
  const unsubCustomerObj = {
    id: 'cust-ch20-unsub',
    name: 'Отписанный Гость',
    phone: '+79992220002',
    email: 'unsub@example.com',
    segment: 'lost' as const,
    ordersCount: 2,
    totalSpent: 3000,
    avgCheck: 1500,
    daysSinceLastOrder: 95,
    bonusBalance: 0,
    favoriteDish: 'Ролл',
    savedAddresses: [] as string[],
    operatorNote: '',
    telegramConnected: false,
  };

  const unsubMarketing = await dispatchCustomerNotification(db, {
    customer: unsubCustomerObj,
    category: 'marketing',
    channel: 'cabinet_inbox',
    subject: 'Промо',
    message: 'Скидка',
    ignoreQuietHours: true,
    ignoreFrequencyCap: true,
  });
  assert.equal(unsubMarketing.status, 'skipped_unsubscribed');

  const unsubOperational = await dispatchCustomerNotification(db, {
    customer: unsubCustomerObj,
    category: 'operational',
    channel: 'cabinet_inbox',
    subject: 'Заказ готов',
    message: 'Курьер выехал',
    ignoreQuietHours: true,
    ignoreFrequencyCap: true,
  });
  assert.equal(unsubOperational.status, 'delivered');

  // Launch honest campaign to segment 'lost' (2 customers: 1 subscribed, 1 unsubscribed)
  const campLaunchRes = await fetch(`${baseUrl}/api/v1/admin/marketing/campaigns`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      name: 'Возврат Lost (Ch20 DoD #2)',
      targetSegment: 'lost',
      channel: 'cabinet_inbox',
      subject: 'Возвращайтесь!',
      message: 'Персональное предложение для вас!',
      utmCampaign: 'ch20_winback',
      budgetRub: 500,
      attributionWindowDays: 14,
      strictProviderCheck: true,
      ignoreQuietHours: true,
      ignoreFrequencyCap: true,
    }),
  });
  assert.equal(campLaunchRes.status, 201);
  const { campaign: launchedCamp } = (await campLaunchRes.json()) as {
    campaign: MarketingCampaign;
  };
  assert.equal(launchedCamp.sentCount, 1, 'Exactly 1 subscribed customer must be delivered');
  assert.equal(launchedCamp.skippedCount, 1, 'Exactly 1 unsubscribed customer must be skipped');

  const delivRes = await fetch(
    `${baseUrl}/api/v1/admin/marketing/campaigns/${encodeURIComponent(launchedCamp.id)}/deliveries`,
    { headers: adminHeaders },
  );
  assert.equal(delivRes.status, 200);
  const { deliveries } = (await delivRes.json()) as { deliveries: CampaignDeliveryRecord[] };
  assert.equal(deliveries.length, 2);
  assert.ok(deliveries.some((d) => d.customerId === 'cust-ch20-sub' && (d.status === 'delivered' || d.status === 'sent')));
  assert.ok(deliveries.some((d) => d.customerId === 'cust-ch20-unsub' && d.status === 'skipped_unsubscribed'));

  // Subscribed customer places an attributed order
  const attrOrderRes = await fetch(`${baseUrl}/api/v1/public/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      branchId: openBranch.id,
      fulfillment: 'pickup',
      paymentMethod: 'cash',
      customerName: 'Подписанный Гость',
      customerPhone: '+7 (999) 222-00-01',
      utmCampaign: 'ch20_winback',
      items: [{ productId: prod.id, quantity: 2 }],
    }),
  });
  assert.equal(attrOrderRes.status, 201);
  const { order: attrOrder } = (await attrOrderRes.json()) as {
    order: { id: string; orderNumber: string; total: number };
  };

  // Reconcile attribution before refund
  const recBeforeRes = await fetch(`${baseUrl}/api/v1/admin/marketing/campaigns/reconcile-attribution`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ campaignId: launchedCamp.id }),
  });
  assert.equal(recBeforeRes.status, 200);
  const recBeforeBody = (await recBeforeRes.json()) as {
    report: { updatedCampaigns: MarketingCampaign[] };
  };
  const campBeforeRefund = recBeforeBody.report.updatedCampaigns[0];
  assert.equal(campBeforeRefund.ordersConverted, 1);
  assert.equal(campBeforeRefund.revenueGenerated, attrOrder.total);
  assert.equal(campBeforeRefund.refundedRevenue ?? 0, 0);

  // Record a real partial refund of 700 ₽ on that attributed order
  const nowMs = Date.now();
  await db.query(
    `INSERT INTO refund_operations (
      id, order_id, order_number, payment_id, provider, mode, idempotency_key,
      amount_rub, currency, reason_code, reason, items_json, status,
      bonus_restored, cashback_reversed, discount_adjusted, actor_name,
      created_at, created_at_ms, updated_at_ms
    ) VALUES ($1, $2, $3, $4, 'offline', 'live', $5, 700, 'RUB', 'partial', 'Возврат части заказа', '[]', 'succeeded', 0, 0, 0, 'Admin', $6, $7, $7)`,
    [
      'ref-ch20-1',
      attrOrder.id,
      attrOrder.orderNumber,
      null,
      'idem-ref-ch20-1',
      new Date(nowMs).toISOString(),
      nowMs,
    ],
  );

  // Reconcile attribution after refund -> attributed net revenue MUST decrease by 700 ₽!
  const recAfterRes = await fetch(`${baseUrl}/api/v1/admin/marketing/campaigns/reconcile-attribution`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ campaignId: launchedCamp.id }),
  });
  assert.equal(recAfterRes.status, 200);
  const recAfterBody = (await recAfterRes.json()) as {
    report: { updatedCampaigns: MarketingCampaign[] };
  };
  const campAfterRefund = recAfterBody.report.updatedCampaigns[0];
  assert.equal(campAfterRefund.refundedRevenue, 700);
  assert.equal(
    campAfterRefund.netRevenueGenerated,
    attrOrder.total - 700,
    'Refunding an attributed order must reduce campaign net attributed revenue',
  );
  assert.equal(campAfterRefund.revenueGenerated, attrOrder.total - 700);

  // =========================================================================
  // ARC-100: Personal offers anti-fraud (birthday lock after claim)
  // =========================================================================
  const todayIso = new Date().toISOString().slice(0, 10);
  await db.query('UPDATE customers SET birthday = $1 WHERE id = $2', [todayIso, 'cust-ch20-sub']);
  const bdClaim = await claimPersonalOfferAtomic(db, {
    offerType: 'birthday',
    customerId: 'cust-ch20-sub',
    phoneDigits: '79992220001',
    orderId: attrOrder.id,
    status: 'redeemed',
    verifiedOverride: true,
  });
  assert.equal(bdClaim.ok, true);

  // Attempting to change birth date immediately after claiming birthday offer MUST be blocked (409)
  const bdChange = await updateCustomerBirthDateWithAntiReuse(db, 'cust-ch20-sub', '1995-05-15');
  assert.equal(bdChange.ok, false);
  if (!bdChange.ok) {
    assert.equal(bdChange.status, 409);
    assert.equal(bdChange.code, 'BIRTH_DATE_LOCKED_ANTI_REUSE');
  }

  // =========================================================================
  // ARC-102: VAPID key generation into encrypted Vault (private key never exposed)
  // =========================================================================
  const vapidGenRes = await fetch(`${baseUrl}/api/v1/admin/marketing/channels/generate-vapid`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ subject: 'mailto:push@restavo.local' }),
  });
  assert.equal(vapidGenRes.status, 200);
  const vapidGenBody = (await vapidGenRes.json()) as {
    settings: CommunicationChannelSettings & { vapidPrivateKey?: string };
    readiness: ChannelReadinessSummary[];
  };
  assert.ok(vapidGenBody.settings.vapidPublicKey.length > 20);
  assert.equal(vapidGenBody.settings.vapidPrivateKeyConfigured, true);
  assert.equal(vapidGenBody.settings.vapidPrivateKey, undefined, 'VAPID private key must never be returned by API');

  // =========================================================================
  // ARC-103: Idempotent trigger automation sweep + dry-run
  // =========================================================================
  const autoCreateRes = await fetch(`${baseUrl}/api/v1/admin/marketing/automations`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      name: 'День рождения Ch20',
      description: 'Идемпотентное поздравление',
      status: 'active',
      triggerEvent: 'birthday_upcoming',
      conditions: [],
      stopOnGoal: 'none',
      steps: [
        {
          id: 'bd_step_1',
          type: 'send_message',
          label: 'Поздравление в Inbox',
          channel: 'cabinet_inbox',
          subject: 'С днём рождения!',
          messageTemplate: 'Подарок ждёт вас в корзине!',
        },
      ],
    }),
  });
  assert.equal(autoCreateRes.status, 201);
  const { automation } = (await autoCreateRes.json()) as { automation: MarketingAutomationRecord };

  const dryRes = await fetch(
    `${baseUrl}/api/v1/admin/marketing/automations/${encodeURIComponent(automation.id)}/dry-run`,
    { method: 'POST', headers: adminHeaders },
  );
  assert.equal(dryRes.status, 200);
  const { preview: dryPreview } = (await dryRes.json()) as { preview: AutomationDryRunResult };
  assert.ok(dryPreview.matchedCustomers >= 1);

  const sweep1Res = await fetch(`${baseUrl}/api/v1/admin/marketing/automations/run-now`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ automationId: automation.id, ignoreQuietHours: true }),
  });
  assert.equal(sweep1Res.status, 200);
  const sweep1 = (await sweep1Res.json()) as {
    summary: { evaluatedAutomations: number; executedSteps: number; skippedDuplicates: number; stoppedByGoal: number };
  };
  assert.ok(sweep1.summary.executedSteps >= 1);

  // Second immediate sweep MUST NOT double-send (idempotency via UNIQUE dedupe key)
  const sweep2Res = await fetch(`${baseUrl}/api/v1/admin/marketing/automations/run-now`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ automationId: automation.id, ignoreQuietHours: true }),
  });
  assert.equal(sweep2Res.status, 200);
  const sweep2 = (await sweep2Res.json()) as {
    summary: { evaluatedAutomations: number; executedSteps: number; skippedDuplicates: number; stoppedByGoal: number };
  };
  assert.equal(sweep2.summary.executedSteps, 0, 'Idempotent automation sweep must not resend the same step twice');

  // =========================================================================
  // ARC-104: Public storefront personal offers + dismissal
  // =========================================================================
  const offersRes = await fetch(
    `${baseUrl}/api/v1/public/offers?branchId=${encodeURIComponent(openBranch.id)}&guestKey=guest-ch20&cartSubtotal=600`,
  );
  assert.equal(offersRes.status, 200);
  const offersData = (await offersRes.json()) as StorefrontPersonalOffersResponse;
  assert.ok(Array.isArray(offersData.offers));

  if (offersData.offers.length > 0) {
    const firstKey = offersData.offers[0].offerKey;
    const dismissRes = await fetch(`${baseUrl}/api/v1/public/offers/dismiss`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ offerKey: firstKey, guestKey: 'guest-ch20' }),
    });
    assert.equal(dismissRes.status, 200);

    const offersAfterRes = await fetch(
      `${baseUrl}/api/v1/public/offers?branchId=${encodeURIComponent(openBranch.id)}&guestKey=guest-ch20&cartSubtotal=600`,
    );
    const offersAfterData = (await offersAfterRes.json()) as StorefrontPersonalOffersResponse;
    assert.ok(
      !offersAfterData.offers.some((o) => o.offerKey === firstKey),
      'Dismissed storefront offer must not reappear for the same guest',
    );
  }
});
