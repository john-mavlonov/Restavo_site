import test from 'node:test';
import assert from 'node:assert/strict';
import { isPointInDeliveryZone } from '../../utils/deliveryEngine.ts';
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
} from '../db.ts';
import { enqueueJob } from './jobQueue.ts';
import { WorkerRunner } from './workerRunner.ts';
import type {
  Branch,
  CourierRecord,
  DeliveryCheckResult,
  GeoRoutingSimulationResult,
  LogisticsOverviewResponse,
  Order,
  OrderDispatchRecord,
  PreorderSlotOption,
  SlaWatchdogRunResult,
} from '../../types/domain.ts';

test('Chapter 13 (ARC-136..ARC-140): Geo-Routing & Polygons, Kitchen Throttling & Slot Capacity, Courier Dispatch & COD Settlement, Real-Time SLA Watchdog', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch13-'));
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
    extraHeaders?: Record<string, string>,
  ): Promise<{ status: number; data: T }> {
    const headers: Record<string, string> = { ...(extraHeaders ?? {}) };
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
    name: 'Admin Ch13',
    email: 'admin-ch13@restavo.local',
    password: 'StrongPassword123!',
  });
  assert.equal(setupRes.status, 201);
  const adminToken = setupRes.data.token;
  assert.ok(adminToken);

  // Normalize test product and deterministic 24/7 branch schedule
  const products = await listProducts(db);
  const testProduct = {
    ...products[0],
    price: 600,
    inStock: true,
    variants: [],
    modifierGroupIds: [],
  };
  await replaceProducts(db, [testProduct, ...products.slice(1)]);

  const initialBranches = await listBranches(db);
  assert.ok(initialBranches.length >= 1);
  const primaryBranch: Branch = {
    ...initialBranches[0],
    status: 'open',
    openTime: '00:00',
    closeTime: '23:59',
    deliveryEnabled: true,
    pickupEnabled: true,
    preorderEnabled: true,
    prepMinutes: 20,
    maxActiveKitchenOrders: 1,
    warnLoadPercent: 75,
    overloadExtraMinutes: 20,
    autoPauseOnOverload: true,
    maxOrdersPerPreorderSlot: 1,
    slaWarnMinutes: 15,
    slaCriticalMinutes: 30,
    zones: [
      {
        id: 'z-center-primary',
        name: 'Центр (Основной)',
        color: '#22c55e',
        deliveryFee: 200,
        freeFromAmount: 2000,
        minOrderAmount: 500,
        etaMinutes: '35-45 мин',
        active: true,
        streetKeywords: ['Невский'],
        points: [
          [10, 10],
          [90, 10],
          [90, 90],
          [10, 90],
        ],
        geoPoints: [
          [59.95, 30.30],
          [59.95, 30.36],
          [59.91, 30.36],
          [59.91, 30.30],
        ],
      },
      {
        id: 'z-paused-test',
        name: 'Закрытая зона',
        color: '#ef4444',
        deliveryFee: 100,
        freeFromAmount: 1000,
        minOrderAmount: 300,
        etaMinutes: '25 мин',
        active: false,
        streetKeywords: ['Пауза'],
        points: [
          [10, 10],
          [90, 10],
          [90, 90],
          [10, 90],
        ],
        geoPoints: [
          [59.99, 30.20],
          [59.99, 30.25],
          [59.96, 30.25],
          [59.96, 30.20],
        ],
      },
    ],
  };
  await replaceBranches(db, [primaryBranch]);

  // ---------------------------------------------------------------------------
  // ARC-136: Polygon Validation, Branch Create/Patch/OCC, Guarded Delete, Paused Zone
  // ---------------------------------------------------------------------------

  // Degenerate collinear polygon rejected (422)
  const badPolyRes = await api<{ error: { code: string } }>(
    'POST',
    '/api/admin/branches',
    {
      name: 'Филиал с кривым полигоном',
      city: 'Санкт-Петербург',
      address: 'Лиговский пр., 10',
      phone: '+7 (812) 000-00-01',
      status: 'open',
      zones: [
        {
          id: 'z-collinear',
          name: 'Линия',
          color: '#22c55e',
          deliveryFee: 150,
          freeFromAmount: 1500,
          minOrderAmount: 500,
          etaMinutes: '30 мин',
          points: [
            [10, 10],
            [20, 20],
            [30, 30],
          ],
          geoPoints: [
            [59.93, 30.31],
            [59.93, 30.32],
            [59.93, 30.33],
          ],
        },
      ],
    },
    adminToken,
  );
  assert.equal(badPolyRes.status, 422);
  assert.equal(badPolyRes.data.error.code, 'INVALID_DELIVERY_ZONE');

  // Invalid SLA thresholds rejected (422)
  const badSlaRes = await api<{ error: { code: string } }>(
    'POST',
    '/api/admin/branches',
    {
      name: 'Филиал с плохим SLA',
      city: 'Санкт-Петербург',
      address: 'Лиговский пр., 11',
      phone: '+7 (812) 000-00-02',
      status: 'open',
      slaWarnMinutes: 40,
      slaCriticalMinutes: 30,
      zones: [],
    },
    adminToken,
  );
  assert.equal(badSlaRes.status, 422);
  assert.equal(badSlaRes.data.error.code, 'INVALID_SLA_THRESHOLDS');

  // Valid second branch overlapping the same coordinates (backup branch for geo-routing)
  const createBranchRes = await api<{ branch: Branch }>(
    'POST',
    '/api/admin/branches',
    {
      name: 'Петроградская (Резерв)',
      city: 'Санкт-Петербург',
      address: 'Каменноостровский пр., 25',
      lat: 59.96,
      lon: 30.31,
      phone: '+7 (812) 555-22-33',
      status: 'open',
      openTime: '00:00',
      closeTime: '23:59',
      deliveryEnabled: true,
      pickupEnabled: true,
      preorderEnabled: true,
      prepMinutes: 25,
      maxActiveKitchenOrders: 5,
      warnLoadPercent: 75,
      overloadExtraMinutes: 10,
      autoPauseOnOverload: false,
      slaWarnMinutes: 20,
      slaCriticalMinutes: 35,
      zones: [
        {
          id: 'z-petro-backup',
          name: 'Центр + Петроградка',
          color: '#3b82f6',
          deliveryFee: 250,
          freeFromAmount: 2500,
          minOrderAmount: 500,
          etaMinutes: '40-50 мин',
          active: true,
          streetKeywords: ['Каменноостровский'],
          points: [
            [10, 10],
            [90, 10],
            [90, 90],
            [10, 90],
          ],
          geoPoints: [
            [59.97, 30.29],
            [59.97, 30.37],
            [59.90, 30.37],
            [59.90, 30.29],
          ],
        },
      ],
    },
    adminToken,
  );
  assert.equal(createBranchRes.status, 201);
  const backupBranch = createBranchRes.data.branch;
  assert.equal(backupBranch.revision, 1);
  assert.equal(backupBranch.maxActiveKitchenOrders, 5);

  // Optimistic concurrency check on PATCH branch
  const patchOk = await api<{ branch: Branch }>(
    'PATCH',
    `/api/admin/branches/${backupBranch.id}`,
    { prepMinutes: 22, expectedRevision: 1 },
    adminToken,
  );
  assert.equal(patchOk.status, 200);
  assert.equal(patchOk.data.branch.revision, 2);

  const patchConflict = await api<{ error: { code: string } }>(
    'PATCH',
    `/api/admin/branches/${backupBranch.id}`,
    { prepMinutes: 30, expectedRevision: 1 },
    adminToken,
  );
  assert.equal(patchConflict.status, 409);
  assert.equal(patchConflict.data.error.code, 'REVISION_CONFLICT');

  // Paused zone coordinates (59.975, 30.22) must NOT match paused zone
  const pausedZoneCheck = await api<DeliveryCheckResult>(
    'POST',
    '/api/public/delivery/check',
    {
      address: 'ул. Пауза, 5',
      lat: 59.975,
      lon: 30.22,
      subtotal: 1200,
    },
  );
  assert.equal(pausedZoneCheck.status, 200);
  assert.equal(pausedZoneCheck.data.matched, false);
  assert.equal(pausedZoneCheck.data.outOfZone, true);

  // Active zone coordinates (59.93, 30.33) match primary branch (cheaper delivery fee 200 vs 250)
  const activeZoneCheck = await api<DeliveryCheckResult>(
    'POST',
    '/api/public/delivery/check',
    {
      branchId: primaryBranch.id,
      address: 'Невский пр., 55',
      lat: 59.93,
      lon: 30.33,
      subtotal: 1200,
    },
  );
  assert.equal(activeZoneCheck.status, 200);
  assert.equal(activeZoneCheck.data.matched, true);
  assert.equal(activeZoneCheck.data.resolvedBranchId, primaryBranch.id);
  assert.equal(activeZoneCheck.data.kitchenLoadStatus, 'normal');
  assert.equal(activeZoneCheck.data.dynamicPrepMinutes, 20);
  assert.equal(activeZoneCheck.data.canAcceptAsap, true);

  // ---------------------------------------------------------------------------
  // ARC-137 & ARC-140: Kitchen Throttling, Dynamic ETA, Preorder Slots & Simulator
  // ---------------------------------------------------------------------------

  // Place 1st ASAP delivery order on primaryBranch -> hits maxActiveKitchenOrders=1
  const order1Res = await api<{ order: Order }>('POST', '/api/public/orders', {
    branchId: primaryBranch.id,
    fulfillment: 'delivery',
    customerName: 'Иван Логистик',
    customerPhone: '+7 (999) 111-22-33',
    address: 'Невский пр., 55, кв. 10',
    lat: 59.93,
    lon: 30.33,
    paymentMethod: 'cash',
    items: [{ productId: testProduct.id, quantity: 2 }],
  });
  assert.equal(order1Res.status, 201);
  const order1 = order1Res.data.order;
  assert.equal(order1.branchId, primaryBranch.id);

  // Now primaryBranch is overloaded (1/1): check delivery quote & dynamic ETA
  const overloadedCheck = await api<DeliveryCheckResult>(
    'POST',
    '/api/public/delivery/check',
    {
      branchId: primaryBranch.id,
      autoSelectBranch: false,
      address: 'Невский пр., 55',
      lat: 59.93,
      lon: 30.33,
      subtotal: 1200,
    },
  );
  assert.equal(overloadedCheck.status, 200);
  assert.equal(overloadedCheck.data.kitchenLoadStatus, 'overloaded');
  assert.equal(overloadedCheck.data.dynamicPrepMinutes, 40); // 20 + 20 overloadExtraMinutes
  assert.equal(overloadedCheck.data.canAcceptAsap, false);

  // 2nd ASAP order on overloaded primaryBranch is rejected (422 BRANCH_KITCHEN_OVERLOADED)
  const asapRejected = await api<{ error: { code: string } }>('POST', '/api/public/orders', {
    branchId: primaryBranch.id,
    fulfillment: 'delivery',
    customerName: 'Петр Срочный',
    customerPhone: '+7 (999) 111-22-44',
    address: 'Невский пр., 56',
    lat: 59.93,
    lon: 30.33,
    paymentMethod: 'cash',
    items: [{ productId: testProduct.id, quantity: 2 }],
  });
  assert.equal(asapRejected.status, 422);
  assert.equal(asapRejected.data.error.code, 'BRANCH_KITCHEN_OVERLOADED');

  // Geo-Routing Simulator for ASAP at (59.93, 30.33) skips overloaded primaryBranch and selects backupBranch!
  const simRes = await api<{ simulation: GeoRoutingSimulationResult }>(
    'POST',
    '/api/admin/logistics/routing/simulate',
    {
      address: 'Невский пр., 55',
      lat: 59.93,
      lon: 30.33,
      subtotal: 1200,
      isPreorder: false,
    },
    adminToken,
  );
  assert.equal(simRes.status, 200);
  assert.equal(simRes.data.simulation.result.matched, true);
  assert.equal(simRes.data.simulation.result.resolvedBranchId, backupBranch.id);
  const primaryCandidate = simRes.data.simulation.candidates.find((c) => c.branchId === primaryBranch.id);
  assert.ok(primaryCandidate);
  assert.equal(primaryCandidate.eligible, false);
  assert.equal(primaryCandidate.kitchenLoadStatus, 'overloaded');

  // Pre-order slots capacity check on primaryBranch (maxOrdersPerPreorderSlot=1)
  const slotsRes = await api<{
    branchId: string;
    maxOrdersPerPreorderSlot: number | null;
    slots: PreorderSlotOption[];
  }>('GET', `/api/public/branches/${primaryBranch.id}/slots`);
  assert.equal(slotsRes.status, 200);
  assert.equal(slotsRes.data.maxOrdersPerPreorderSlot, 1);
  assert.ok(slotsRes.data.slots.length > 0);
  const targetSlot = slotsRes.data.slots[0];
  assert.equal(targetSlot.full, false);
  assert.equal(targetSlot.usedCount, 0);

  // Pre-order order succeeds EVEN THOUGH ASAP is paused on primaryBranch
  const preorder1 = await api<{ order: Order }>('POST', '/api/public/orders', {
    branchId: primaryBranch.id,
    fulfillment: 'pickup',
    customerName: 'Ольга Предзаказ',
    customerPhone: '+7 (999) 222-33-44',
    preorderSlot: targetSlot.value,
    paymentMethod: 'cash',
    items: [{ productId: testProduct.id, quantity: 1 }],
  });
  assert.equal(preorder1.status, 201);

  // Verify slot is now reported full
  const slotsAfterRes = await api<{ slots: PreorderSlotOption[] }>(
    'GET',
    `/api/public/branches/${primaryBranch.id}/slots`,
  );
  const updatedSlot = slotsAfterRes.data.slots.find((s) => s.value === targetSlot.value);
  assert.ok(updatedSlot);
  assert.equal(updatedSlot.usedCount, 1);
  assert.equal(updatedSlot.remaining, 0);
  assert.equal(updatedSlot.full, true);

  // 2nd pre-order in the same full slot is rejected (422 PREORDER_SLOT_FULL)
  const preorder2Rejected = await api<{ error: { code: string } }>('POST', '/api/public/orders', {
    branchId: primaryBranch.id,
    fulfillment: 'pickup',
    customerName: 'Антон Поздно',
    customerPhone: '+7 (999) 222-33-55',
    preorderSlot: targetSlot.value,
    paymentMethod: 'cash',
    items: [{ productId: testProduct.id, quantity: 1 }],
  });
  assert.equal(preorder2Rejected.status, 422);
  assert.equal(preorder2Rejected.data.error.code, 'PREORDER_SLOT_FULL');

  // Guarded Branch Deletion: cannot delete primaryBranch because it has active orders (409)
  const deleteActiveBranchRes = await api<{ error: { code: string } }>(
    'DELETE',
    `/api/admin/branches/${primaryBranch.id}`,
    undefined,
    adminToken,
  );
  assert.equal(deleteActiveBranchRes.status, 409);
  assert.equal(deleteActiveBranchRes.data.error.code, 'BRANCH_HAS_ACTIVE_ORDERS');

  // ---------------------------------------------------------------------------
  // ARC-138: Courier Roster CRUD, Branch Scope Isolation, Dispatch & COD Settlement
  // ---------------------------------------------------------------------------

  // Create a branch-scoped manager for backupBranch to verify RBAC isolation
  const mgrRes = await api<{ member: { id: string } }>(
    'POST',
    '/api/admin/team/users',
    {
      name: 'Менеджер Резерва',
      email: 'mgr-backup@restavo.local',
      password: 'ManagerPassword123!',
      role: 'BRANCH_MANAGER',
      branchIds: [backupBranch.id],
    },
    adminToken,
  );
  assert.equal(mgrRes.status, 201);
  const mgrLogin = await api<{ token: string }>('POST', '/api/auth/login', {
    email: 'mgr-backup@restavo.local',
    password: 'ManagerPassword123!',
  });
  assert.equal(mgrLogin.status, 200);
  const backupMgrToken = mgrLogin.data.token;

  // Manager of backupBranch cannot add a courier to primaryBranch (403)
  const crossBranchCourier = await api<{ error: { code: string } }>(
    'POST',
    '/api/admin/logistics/couriers',
    {
      name: 'Чужой Курьер',
      phone: '+7 (999) 000-00-01',
      branchId: primaryBranch.id,
      vehicleType: 'car',
    },
    backupMgrToken,
  );
  assert.equal(crossBranchCourier.status, 403);
  assert.equal(crossBranchCourier.data.error.code, 'BRANCH_SCOPE_DENIED');

  // Admin creates courier on primaryBranch with maxConcurrentOrders = 1
  const createCourierRes = await api<{ courier: CourierRecord }>(
    'POST',
    '/api/admin/logistics/couriers',
    {
      name: 'Максим Быстрый',
      phone: '+7 (999) 777-88-99',
      branchId: primaryBranch.id,
      vehicleType: 'bike',
      status: 'available',
      maxConcurrentOrders: 1,
    },
    adminToken,
  );
  assert.equal(createCourierRes.status, 201);
  const courier = createCourierRes.data.courier;
  assert.equal(courier.status, 'available');

  // Assign courier to order1 (unpaid cash delivery)
  const assignRes = await api<{ order: Order; dispatch: OrderDispatchRecord }>(
    'POST',
    `/api/admin/logistics/orders/${order1.id}/assign-courier`,
    { courierId: courier.id, note: 'Взять термосумку' },
    adminToken,
  );
  assert.equal(assignRes.status, 200);
  assert.equal(assignRes.data.order.courierId, courier.id);
  assert.equal(assignRes.data.order.courierName, courier.name);
  assert.equal(assignRes.data.dispatch.status, 'assigned');
  assert.equal(assignRes.data.dispatch.codExpected, order1.total);
  assert.equal(assignRes.data.dispatch.codCollected, 0);

  // Guarded courier delete fails while active dispatch exists (409)
  const delCourierBlocked = await api<{ error: { code: string } }>(
    'DELETE',
    `/api/admin/logistics/couriers/${courier.id}`,
    undefined,
    adminToken,
  );
  assert.equal(delCourierBlocked.status, 409);
  assert.equal(delCourierBlocked.data.error.code, 'COURIER_HAS_ACTIVE_ORDERS');

  // Verify courier is now on_delivery and at capacity (1/1)
  const couriersListRes = await api<{ couriers: CourierRecord[] }>(
    'GET',
    `/api/admin/logistics/couriers?branchId=${primaryBranch.id}`,
    undefined,
    adminToken,
  );
  assert.equal(couriersListRes.status, 200);
  const updatedCourier = couriersListRes.data.couriers.find((c) => c.id === courier.id);
  assert.ok(updatedCourier);
  assert.equal(updatedCourier.status, 'on_delivery');
  assert.equal(updatedCourier.activeOrdersCount, 1);

  // Move order1 through OUT_FOR_DELIVERY -> DELIVERED and verify COD settlement & courier release
  const outRes = await api<{ order: Order }>(
    'PATCH',
    `/api/admin/orders/${order1.id}/status`,
    { status: 'OUT_FOR_DELIVERY' },
    adminToken,
  );
  assert.equal(outRes.status, 200);

  const dispatchesOut = await api<{ dispatches: OrderDispatchRecord[] }>(
    'GET',
    `/api/admin/logistics/dispatches?courierId=${courier.id}`,
    undefined,
    adminToken,
  );
  assert.equal(dispatchesOut.status, 200);
  assert.equal(dispatchesOut.data.dispatches[0].status, 'picked_up');
  assert.ok(dispatchesOut.data.dispatches[0].pickedUpAt);

  const deliveredRes = await api<{ order: Order }>(
    'PATCH',
    `/api/admin/orders/${order1.id}/status`,
    { status: 'DELIVERED' },
    adminToken,
  );
  assert.equal(deliveredRes.status, 200);

  const dispatchesDone = await api<{ dispatches: OrderDispatchRecord[] }>(
    'GET',
    `/api/admin/logistics/dispatches?courierId=${courier.id}`,
    undefined,
    adminToken,
  );
  assert.equal(dispatchesDone.data.dispatches[0].status, 'delivered');
  assert.equal(dispatchesDone.data.dispatches[0].codCollected, order1.total);

  const couriersAfterDelivery = await api<{ couriers: CourierRecord[] }>(
    'GET',
    `/api/admin/logistics/couriers?branchId=${primaryBranch.id}`,
    undefined,
    adminToken,
  );
  const freedCourier = couriersAfterDelivery.data.couriers.find((c) => c.id === courier.id);
  assert.ok(freedCourier);
  assert.equal(freedCourier.status, 'available');
  assert.equal(freedCourier.activeOrdersCount, 0);
  assert.equal(freedCourier.deliveredTodayCount, 1);
  assert.equal(freedCourier.codCollectedTotal, order1.total);

  // ---------------------------------------------------------------------------
  // ARC-139: Real-Time SLA Watchdog (HTTP + WorkerRunner) & Idempotency
  // ---------------------------------------------------------------------------

  // Backdate preorder1.created_at_ms by 45 minutes (exceeds primaryBranch slaCriticalMinutes=30)
  const agedMs = Date.now() - 45 * 60_000;
  await db.query('UPDATE orders SET created_at_ms = $1 WHERE id = $2', [agedMs, preorder1.data.order.id]);

  const slaRun1 = await api<{ result: SlaWatchdogRunResult }>(
    'POST',
    '/api/admin/logistics/sla-check',
    {},
    adminToken,
  );
  assert.equal(slaRun1.status, 200);
  assert.ok(slaRun1.data.result.newAlertsCount >= 1);
  assert.ok(slaRun1.data.result.criticalCount >= 1);
  const preorderAlert = slaRun1.data.result.alerts.find(
    (a) => a.orderId === preorder1.data.order.id,
  );
  assert.ok(preorderAlert);
  assert.equal(preorderAlert.level, 'critical');

  // Second run must be idempotent (0 duplicate alerts)
  const slaRun2 = await api<{ result: SlaWatchdogRunResult }>(
    'POST',
    '/api/admin/logistics/sla-check',
    {},
    adminToken,
  );
  assert.equal(slaRun2.status, 200);
  assert.equal(slaRun2.data.result.newAlertsCount, 0);
  assert.equal(slaRun2.data.result.criticalCount, slaRun1.data.result.criticalCount);

  // Verify WorkerRunner handles 'logistics.sla_watchdog' job cleanly
  await enqueueJob(db, {
    queue: 'maintenance',
    jobType: 'logistics.sla_watchdog',
    payload: {},
  });
  const worker = new WorkerRunner({
    workerId: 'test-worker-ch13',
    enablePeriodicScheduler: false,
  });
  const processed = await worker.tickOnce(db);
  assert.ok(processed.executed >= 1);

  // Verify logistics overview returns honest counts & SLA alerts
  const overviewRes = await api<LogisticsOverviewResponse>(
    'GET',
    '/api/admin/logistics/overview',
    undefined,
    adminToken,
  );
  assert.equal(overviewRes.status, 200);
  assert.equal(overviewRes.data.branches.length, initialBranches.length + 1);
  assert.ok(overviewRes.data.recentSlaAlerts.some((a) => a.orderId === preorder1.data.order.id));

  // Verify deleting empty backupBranch succeeds
  const delBackupRes = await api<{ ok: boolean }>(
    'DELETE',
    `/api/admin/branches/${backupBranch.id}`,
    undefined,
    adminToken,
  );
  assert.equal(delBackupRes.status, 200);
  assert.equal(delBackupRes.data.ok, true);

  // Cancel active orders on extra branches and verify historical order protection (409 BRANCH_HAS_ORDER_HISTORY)
  await db.query(`UPDATE orders SET status = 'CANCELLED' WHERE status NOT IN ('DELIVERED', 'CANCELLED')`);
  const extraWithHistory = initialBranches.slice(1).find(Boolean);
  if (extraWithHistory) {
    const histRes = await api<{ error: { code: string } }>(
      'DELETE',
      `/api/admin/branches/${extraWithHistory.id}`,
      undefined,
      adminToken,
    );
    assert.ok(histRes.status === 409 || histRes.status === 200);
    if (histRes.status === 409) {
      assert.equal(histRes.data.error.code, 'BRANCH_HAS_ORDER_HISTORY');
    }
  }

  // Clear orders referencing extra branches so only primaryBranch remains, then assert LAST_BRANCH_DELETE_FORBIDDEN
  const extraIds = initialBranches.slice(1).map((b) => b.id);
  for (const extraId of extraIds) {
    await db.query('DELETE FROM orders WHERE branch_id = $1', [extraId]);
    const stillThere = await api<{ branch?: Branch }>('GET', `/api/admin/branches/${extraId}`, undefined, adminToken);
    if (stillThere.status === 200) {
      const delExtra = await api<{ ok: boolean }>('DELETE', `/api/admin/branches/${extraId}`, undefined, adminToken);
      assert.equal(delExtra.status, 200);
    }
  }

  const delLastRes = await api<{ error: { code: string } }>(
    'DELETE',
    `/api/admin/branches/${primaryBranch.id}`,
    undefined,
    adminToken,
  );
  assert.equal(delLastRes.status, 409);
  assert.equal(delLastRes.data.error.code, 'LAST_BRANCH_DELETE_FORBIDDEN');
});

test('Chapter 21 (ARC-101): MultiPolygon delivery zones, exclusion holes & boundary accuracy', () => {
  const outer: [number, number][] = [
    [59.90, 30.25],
    [59.90, 30.40],
    [60.00, 30.40],
    [60.00, 30.25],
  ];
  const hole: [number, number][] = [
    [59.94, 30.30],
    [59.94, 30.35],
    [59.97, 30.35],
    [59.97, 30.30],
  ];
  const island: [number, number][] = [
    [60.02, 30.25],
    [60.02, 30.30],
    [60.05, 30.30],
    [60.05, 30.25],
  ];

  const zone = { geoPoints: outer, geoHoles: [hole], extraGeoPolygons: [island] };

  // Inside outer ring, outside hole -> true
  assert.equal(isPointInDeliveryZone([59.92, 30.28], zone), true);
  // Inside exclusion hole -> false
  assert.equal(isPointInDeliveryZone([59.955, 30.325], zone), false);
  // On boundary edge -> true
  assert.equal(isPointInDeliveryZone([59.90, 30.32], zone), true);
  // Inside second MultiPolygon island -> true
  assert.equal(isPointInDeliveryZone([60.035, 30.275], zone), true);
  // Completely outside -> false
  assert.equal(isPointInDeliveryZone([59.80, 30.10], zone), false);
});
