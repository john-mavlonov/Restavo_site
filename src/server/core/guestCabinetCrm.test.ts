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
  listProducts,
  replaceBranches,
  replaceProducts,
  upsertCustomerOnGuestAuth,
} from '../db.ts';
import { createManagedGuestSession } from './smsGuestAuth.ts';
import { insertCabinetNotification } from './communicationsEngine.ts';
import { settleReferralOnOrderEvent } from './guestCabinetEngine.ts';
import type {
  Customer,
  CustomerAddressRecord,
  GuestInboxResponse,
  GuestProfileSnapshot,
  GuestReferralSummary,
  ReferralProgramPolicy,
  ReferralRedemptionRecord,
} from '../../types/domain.ts';

test('Chapter 21 (ARC-116..ARC-120): Guest Profile & Inbox, Address Book CRUD, Cross-Device Favorites, Admin CRM 360° & Referral Program Anti-Fraud', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch21-'));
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

  // Open 24/7 branch & clean product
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
    price: 1500,
    inStock: true,
    hidden: false,
    soldOutBranchIds: [],
    variants: [],
    modifierGroupIds: [],
    modifierOverrides: [],
    branchOverrides: [{ branchId: openBranch.id, inStock: true, localPrice: 1500 }],
  };
  await replaceProducts(db, [prod, ...products.slice(1)]);

  const { app } = createApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  // Bootstrap Super Admin session
  const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Admin Ch21',
      email: 'admin-ch21@restavo.local',
      password: 'Ch21StrongPassword!99',
    }),
  });
  assert.equal(setupRes.status, 201);
  const setupBody = (await setupRes.json()) as { token: string };
  assert.ok(setupBody.token);

  const adminHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${setupBody.token}`,
  };

  // Create two distinct authenticated guests: Referrer (Guest A) and Referee (Guest B)
  const guestAUpsert = await upsertCustomerOnGuestAuth(db, '79991112233', 'Алина Реферер');
  const guestASession = await createManagedGuestSession(db, {
    customerId: guestAUpsert.customer.id,
    phoneDigits: '79991112233',
    userAgent: 'TestBrowser/A',
    ipAddress: '127.0.0.1',
  });
  const guestAHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${guestASession.token}`,
  };

  const guestBUpsert = await upsertCustomerOnGuestAuth(db, '79994445566', 'Борис Новичок');
  const guestBSession = await createManagedGuestSession(db, {
    customerId: guestBUpsert.customer.id,
    phoneDigits: '79994445566',
    userAgent: 'TestBrowser/B',
    ipAddress: '127.0.0.1',
  });
  const guestBHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${guestBSession.token}`,
  };

  // ---------------- ARC-116: AUTH GUARD, PROFILE UPDATE & INBOX ----------------
  const unauthProfile = await fetch(`${baseUrl}/api/v1/public/guest/profile`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Hacker' }),
  });
  assert.equal(unauthProfile.status, 401);

  const patchProfileRes = await fetch(`${baseUrl}/api/v1/public/guest/profile`, {
    method: 'PATCH',
    headers: guestAHeaders,
    body: JSON.stringify({ name: 'Алина Премиум', email: 'alina@example.com' }),
  });
  assert.equal(patchProfileRes.status, 200);
  const patchProfileBody = (await patchProfileRes.json()) as {
    customer: Customer;
    profile: GuestProfileSnapshot;
  };
  assert.equal(patchProfileBody.customer.name, 'Алина Премиум');
  assert.equal(patchProfileBody.customer.email, 'alina@example.com');

  const n1 = await insertCabinetNotification(db, {
    customerId: guestAUpsert.customer.id,
    category: 'marketing',
    title: 'Подарок для вас',
    body: 'Промокод CH21GIFT на следующий заказ.',
    promoCode: 'CH21GIFT',
  });
  await insertCabinetNotification(db, {
    customerId: guestAUpsert.customer.id,
    category: 'operational',
    title: 'Заказ принят',
    body: 'Кухня начала готовить.',
  });

  const inboxRes = await fetch(`${baseUrl}/api/v1/public/guest/inbox`, { headers: guestAHeaders });
  assert.equal(inboxRes.status, 200);
  const inboxBody = (await inboxRes.json()) as GuestInboxResponse;
  assert.equal(inboxBody.unreadCount, 2);
  assert.equal(inboxBody.notifications.length, 2);

  // Ownership check: Guest B cannot mark Guest A's notification read
  const crossRead = await fetch(`${baseUrl}/api/v1/public/guest/inbox/${n1.id}/read`, {
    method: 'POST',
    headers: guestBHeaders,
  });
  assert.equal(crossRead.status, 404);

  const markOneRes = await fetch(`${baseUrl}/api/v1/public/guest/inbox/${n1.id}/read`, {
    method: 'POST',
    headers: guestAHeaders,
  });
  assert.equal(markOneRes.status, 200);
  const markOneBody = (await markOneRes.json()) as { ok: boolean; unreadCount: number };
  assert.equal(markOneBody.unreadCount, 1);

  const markAllRes = await fetch(`${baseUrl}/api/v1/public/guest/inbox/read-all`, {
    method: 'POST',
    headers: guestAHeaders,
  });
  assert.equal(markAllRes.status, 200);
  const markAllBody = (await markAllRes.json()) as { ok: boolean; markedCount: number };
  assert.equal(markAllBody.markedCount, 1);

  // ---------------- ARC-117: STRUCTURED ADDRESS BOOK CRUD & OWNERSHIP ----------------
  const addAddr1Res = await fetch(`${baseUrl}/api/v1/public/guest/addresses`, {
    method: 'POST',
    headers: guestAHeaders,
    body: JSON.stringify({
      label: 'Дом',
      address: 'ул. Тверская, д. 12',
      apartment: '45',
      entrance: '2',
      floor: '7',
      intercom: '45К',
      comment: 'Код во двор 1234',
    }),
  });
  assert.equal(addAddr1Res.status, 201);
  const addAddr1Body = (await addAddr1Res.json()) as {
    address: CustomerAddressRecord;
    addresses: CustomerAddressRecord[];
  };
  assert.equal(addAddr1Body.address.isDefault, true);
  assert.equal(addAddr1Body.addresses.length, 1);

  const addAddr2Res = await fetch(`${baseUrl}/api/v1/public/guest/addresses`, {
    method: 'POST',
    headers: guestAHeaders,
    body: JSON.stringify({
      label: 'Работа',
      address: 'Пресненская наб., д. 8',
      apartment: 'Офис 301',
      isDefault: true,
    }),
  });
  assert.equal(addAddr2Res.status, 201);
  const addAddr2Body = (await addAddr2Res.json()) as {
    address: CustomerAddressRecord;
    addresses: CustomerAddressRecord[];
  };
  assert.equal(addAddr2Body.addresses.length, 2);
  assert.equal(addAddr2Body.addresses.filter((a) => a.isDefault).length, 1);
  assert.equal(addAddr2Body.addresses[0].id, addAddr2Body.address.id);

  // Ownership check: Guest B cannot delete Guest A's address
  const crossDelete = await fetch(
    `${baseUrl}/api/v1/public/guest/addresses/${addAddr1Body.address.id}`,
    { method: 'DELETE', headers: guestBHeaders },
  );
  assert.equal(crossDelete.status, 404);

  // Delete default address -> remaining address automatically becomes default
  const delDefaultRes = await fetch(
    `${baseUrl}/api/v1/public/guest/addresses/${addAddr2Body.address.id}`,
    { method: 'DELETE', headers: guestAHeaders },
  );
  assert.equal(delDefaultRes.status, 200);
  const delDefaultBody = (await delDefaultRes.json()) as { addresses: CustomerAddressRecord[] };
  assert.equal(delDefaultBody.addresses.length, 1);
  assert.equal(delDefaultBody.addresses[0].isDefault, true);

  // ---------------- ARC-118: CROSS-DEVICE FAVORITES SYNC ----------------
  const syncFavRes = await fetch(`${baseUrl}/api/v1/public/guest/favorites`, {
    method: 'PUT',
    headers: guestAHeaders,
    body: JSON.stringify({ productIds: [prod.id, 'extra-prod-2'], mode: 'merge' }),
  });
  assert.equal(syncFavRes.status, 200);
  const syncFavBody = (await syncFavRes.json()) as { productIds: string[] };
  assert.equal(syncFavBody.productIds.length, 2);

  const toggleFavRes = await fetch(
    `${baseUrl}/api/v1/public/guest/favorites/${encodeURIComponent('extra-prod-2')}/toggle`,
    { method: 'POST', headers: guestAHeaders },
  );
  assert.equal(toggleFavRes.status, 200);
  const toggleFavBody = (await toggleFavRes.json()) as { isFavorite: boolean; productIds: string[] };
  assert.equal(toggleFavBody.isFavorite, false);
  assert.deepEqual(toggleFavBody.productIds, [prod.id]);

  // Verify Guest /me snapshot includes addresses, favorites, unreadInboxCount & referralCode
  const meRes = await fetch(`${baseUrl}/api/v1/public/guest/me`, { headers: guestAHeaders });
  assert.equal(meRes.status, 200);
  const meBody = (await meRes.json()) as { profile: GuestProfileSnapshot };
  assert.equal(meBody.profile.addresses?.length, 1);
  assert.deepEqual(meBody.profile.favoriteProductIds, [prod.id]);
  assert.equal(meBody.profile.unreadInboxCount, 0);
  assert.ok(meBody.profile.referralCode?.startsWith('REF-'));

  // ---------------- ARC-119: ADMIN CRM 360° PROFILE UPDATE ----------------
  const crmPatchRes = await fetch(`${baseUrl}/api/v1/admin/customers/${guestAUpsert.customer.id}`, {
    method: 'PATCH',
    headers: adminHeaders,
    body: JSON.stringify({
      operatorNote: 'Любит соус спайси отдельно',
      tags: ['VIP-клуб', 'Без лука', 'VIP-клуб'],
      blacklisted: false,
    }),
  });
  assert.equal(crmPatchRes.status, 200);
  const crmPatchBody = (await crmPatchRes.json()) as { customer: Customer };
  assert.equal(crmPatchBody.customer.operatorNote, 'Любит соус спайси отдельно');
  assert.deepEqual(crmPatchBody.customer.tags, ['VIP-клуб', 'Без лука']);

  // ---------------- ARC-120: REFERRAL PROGRAM ANTI-FRAUD & BONUS LEDGER ACCRUAL ----------------
  const polPutRes = await fetch(`${baseUrl}/api/v1/admin/loyalty/referral-policy`, {
    method: 'PUT',
    headers: adminHeaders,
    body: JSON.stringify({
      enabled: true,
      referrerBonus: 350,
      refereeBonus: 250,
      minOrderTotal: 1000,
      requireDeliveredOrder: true,
      grantRefereeImmediately: false,
      bonusExpirationDays: 60,
    }),
  });
  assert.equal(polPutRes.status, 200);
  const polPutBody = (await polPutRes.json()) as { policy: ReferralProgramPolicy };
  assert.equal(polPutBody.policy.referrerBonus, 350);

  const refSummaryARes = await fetch(`${baseUrl}/api/v1/public/guest/referral`, {
    headers: guestAHeaders,
  });
  assert.equal(refSummaryARes.status, 200);
  const refSummaryA = (await refSummaryARes.json()) as GuestReferralSummary;
  const referrerCode = refSummaryA.code;
  assert.ok(referrerCode.startsWith('REF-'));

  // Self-referral must fail with 409
  const selfRefRes = await fetch(`${baseUrl}/api/v1/public/guest/referral/apply`, {
    method: 'POST',
    headers: guestAHeaders,
    body: JSON.stringify({ code: referrerCode }),
  });
  assert.equal(selfRefRes.status, 409);

  // Guest B (new guest) applies Guest A's referral code
  const applyBRes = await fetch(`${baseUrl}/api/v1/public/guest/referral/apply`, {
    method: 'POST',
    headers: guestBHeaders,
    body: JSON.stringify({ code: referrerCode }),
  });
  assert.equal(applyBRes.status, 201);
  const applyBBody = (await applyBRes.json()) as {
    redemption: ReferralRedemptionRecord;
    refereeBonusGrantedNow: number;
  };
  assert.equal(applyBBody.redemption.status, 'pending');
  assert.equal(applyBBody.refereeBonusGrantedNow, 0);

  // Second apply attempt must fail with 409
  const dupApplyRes = await fetch(`${baseUrl}/api/v1/public/guest/referral/apply`, {
    method: 'POST',
    headers: guestBHeaders,
    body: JSON.stringify({ code: referrerCode }),
  });
  assert.equal(dupApplyRes.status, 409);

  // Capture balances before qualifying order
  const balABefore = (
    (await (await fetch(`${baseUrl}/api/v1/public/guest/me`, { headers: guestAHeaders })).json()) as {
      profile: GuestProfileSnapshot;
    }
  ).profile.customer.bonusBalance;
  const balBBefore = (
    (await (await fetch(`${baseUrl}/api/v1/public/guest/me`, { headers: guestBHeaders })).json()) as {
      profile: GuestProfileSnapshot;
    }
  ).profile.customer.bonusBalance;

  // Guest B places a qualifying order (1500 ₽ >= 1000 ₽)
  const orderCreateRes = await fetch(`${baseUrl}/api/v1/public/orders`, {
    method: 'POST',
    headers: guestBHeaders,
    body: JSON.stringify({
      branchId: openBranch.id,
      customerName: 'Борис Новичок',
      customerPhone: '+7 (999) 444-55-66',
      fulfillment: 'pickup',
      paymentMethod: 'cash',
      items: [{ productId: prod.id, quantity: 1 }],
    }),
  });
  assert.equal(orderCreateRes.status, 201);
  const createdOrderBody = (await orderCreateRes.json()) as { order: { id: string; orderNumber: string; total: number } };

  // Because requireDeliveredOrder=true, referral must still be pending before DELIVERED
  const refBeforeDeliv = (await (
    await fetch(`${baseUrl}/api/v1/public/guest/referral`, { headers: guestAHeaders })
  ).json()) as GuestReferralSummary;
  assert.equal(refBeforeDeliv.pendingCount, 1);
  assert.equal(refBeforeDeliv.rewardedCount, 0);

  // Admin moves order to DELIVERED -> triggers referral reward accrual via FIFO bonus ledger
  const deliverRes = await fetch(`${baseUrl}/api/v1/admin/orders/${createdOrderBody.order.id}/status`, {
    method: 'PATCH',
    headers: adminHeaders,
    body: JSON.stringify({ status: 'DELIVERED', note: 'Выдан гостю' }),
  });
  assert.equal(deliverRes.status, 200);

  // Re-running settleReferralOnOrderEvent must be idempotent (0 extra payout)
  const idempotentCheck = await settleReferralOnOrderEvent(db, {
    id: createdOrderBody.order.id,
    orderNumber: createdOrderBody.order.orderNumber,
    customerId: guestBUpsert.customer.id,
    total: createdOrderBody.order.total,
    status: 'DELIVERED',
    isTest: false,
  });
  assert.equal(idempotentCheck.settled, false);

  const refAfterDeliv = (await (
    await fetch(`${baseUrl}/api/v1/public/guest/referral`, { headers: guestAHeaders })
  ).json()) as GuestReferralSummary;
  assert.equal(refAfterDeliv.pendingCount, 0);
  assert.equal(refAfterDeliv.rewardedCount, 1);
  assert.equal(refAfterDeliv.totalEarnedBonus, 350);

  // Verify balances actually grew in PostgreSQL FIFO ledger (Guest A +350, Guest B >= +250 + cashback)
  const balAAfter = (
    (await (await fetch(`${baseUrl}/api/v1/public/guest/me`, { headers: guestAHeaders })).json()) as {
      profile: GuestProfileSnapshot;
    }
  ).profile.customer.bonusBalance;
  const balBAfter = (
    (await (await fetch(`${baseUrl}/api/v1/public/guest/me`, { headers: guestBHeaders })).json()) as {
      profile: GuestProfileSnapshot;
    }
  ).profile.customer.bonusBalance;
  assert.equal(balAAfter, balABefore + 350);
  assert.ok(balBAfter >= balBBefore + 250);

  // Verify admin referral list & KPIs
  const adminRefRes = await fetch(`${baseUrl}/api/v1/admin/loyalty/referrals`, {
    headers: adminHeaders,
  });
  assert.equal(adminRefRes.status, 200);
  const adminRefBody = (await adminRefRes.json()) as {
    redemptions: ReferralRedemptionRecord[];
    stats: { totalInvited: number; pending: number; rewarded: number; totalBonusesIssued: number };
  };
  assert.equal(adminRefBody.stats.rewarded, 1);
  assert.equal(adminRefBody.stats.totalBonusesIssued, 600);
});
