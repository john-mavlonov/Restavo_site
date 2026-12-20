import assert from 'node:assert/strict';
import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { AddressInfo } from 'node:net';
import { createApp } from '../app.ts';
import { hashPassword, signSessionToken } from '../auth.ts';
import { closeDb, createUserRecord, getDb } from '../db.ts';
import { API_ROUTE_CONTRACTS } from './openapi.ts';

function collectMountedExpressRoutes(app: ReturnType<typeof createApp>['app']): Set<string> {
  const routes = new Set<string>();
  const router = (app as unknown as { _router?: { stack?: unknown[] } })._router;
  const stack = router?.stack ?? [];
  for (const layer of stack as { route?: { path?: string; methods?: Record<string, boolean> } }[]) {
    if (!layer.route?.path || !layer.route.methods) continue;
    for (const [method, enabled] of Object.entries(layer.route.methods)) {
      if (enabled) {
        routes.add(`${method.toUpperCase()} ${layer.route.path}`);
      }
    }
  }
  return routes;
}

test('Chapter 03 API Platform: /api/v1, Zod validation, Optimistic Concurrency, Idempotency, Pagination, OpenAPI 3.1', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch03-api-'));
  const prevPgDir = process.env.RESTAVO_PG_DIR;
  const prevDbUrl = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  process.env.RESTAVO_PG_DIR = tmpDir;

  await closeDb();
  const db = await getDb();

  const saUser = await createUserRecord(db, {
    email: 'sa-ch03@restavo.ru',
    name: 'SuperAdmin Ch03',
    passwordHash: hashPassword('Ch03Super!2026'),
    role: 'SUPER_ADMIN',
    branchIds: [],
  });
  const ownerUser = await createUserRecord(db, {
    email: 'owner-ch03@kurorice.ru',
    name: 'Owner Ch03',
    passwordHash: hashPassword('Ch03Owner!2026'),
    role: 'OWNER',
    branchIds: [],
  });

  const superAdminAuth = `Bearer ${signSessionToken({
    userId: saUser.id,
    email: saUser.email,
    name: saUser.name,
    role: saUser.role,
    branchIds: [],
    authMethod: 'password',
  })}`;
  const ownerAuth = `Bearer ${signSessionToken({
    userId: ownerUser.id,
    email: ownerUser.email,
    name: ownerUser.name,
    role: ownerUser.role,
    branchIds: [],
    authMethod: 'password',
  })}`;

  const { app } = createApp();
  const server: http.Server = await new Promise((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDb();
    if (prevPgDir === undefined) delete process.env.RESTAVO_PG_DIR;
    else process.env.RESTAVO_PG_DIR = prevPgDir;
    if (prevDbUrl !== undefined) process.env.DATABASE_URL = prevDbUrl;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // 1. Canonical /api/v1 prefix & tracing headers
  const healthRes = await fetch(`${baseUrl}/api/v1/health`, {
    headers: { 'X-Request-Id': 'req-ch03-health-1' },
  });
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.headers.get('x-request-id'), 'req-ch03-health-1');
  assert.equal(healthRes.headers.get('x-api-version'), '1.0');
  assert.equal(healthRes.headers.get('x-api-lifecycle'), 'canonical-v1');

  // 2. Strict Zod validation — NO silent fallback on invalid paymentMethod
  const badOrderRes = await fetch(`${baseUrl}/api/v1/public/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Request-Id': 'req-ch03-bad-payment',
    },
    body: JSON.stringify({
      customerName: 'Тест Гость',
      customerPhone: '+7 (921) 555-00-01',
      fulfillment: 'pickup',
      paymentMethod: 'bitcoin_unknown',
      items: [{ productId: 'prod-phila', quantity: 1 }],
    }),
  });
  assert.equal(badOrderRes.status, 422, 'Unknown paymentMethod must fail with 422, never silently fallback');
  const badOrderBody = (await badOrderRes.json()) as {
    error: { code: string; category: string; requestId: string; fieldErrors?: { field: string }[] };
  };
  assert.equal(badOrderBody.error.code, 'VALIDATION_ERROR');
  assert.equal(badOrderBody.error.category, 'validation');
  assert.equal(badOrderBody.error.requestId, 'req-ch03-bad-payment');
  assert.ok(
    badOrderBody.error.fieldErrors?.some((f) => f.field === 'paymentMethod'),
    'fieldErrors must include paymentMethod',
  );

  // 3. Strict Zod validation on product patch (negative price rejected with 422)
  const badProductRes = await fetch(`${baseUrl}/api/v1/admin/products/prod-phila`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: ownerAuth,
    },
    body: JSON.stringify({ price: -120 }),
  });
  assert.equal(badProductRes.status, 422);
  const badProductBody = (await badProductRes.json()) as {
    error: { code: string; fieldErrors?: { field: string }[] };
  };
  assert.equal(badProductBody.error.code, 'VALIDATION_ERROR');
  assert.ok(badProductBody.error.fieldErrors?.some((f) => f.field === 'price'));

  // 4. Optimistic concurrency on Product (two competing edits with same If-Match)
  const getProdRes = await fetch(`${baseUrl}/api/v1/admin/products/prod-phila`, {
    headers: { Authorization: ownerAuth },
  });
  assert.equal(getProdRes.status, 200);
  const initialEtag = getProdRes.headers.get('etag');
  const { product: initialProduct } = (await getProdRes.json()) as {
    product: { id: string; price: number; revision: number };
  };
  assert.equal(initialEtag, `"rev-${initialProduct.revision}"`);

  const firstEditRes = await fetch(`${baseUrl}/api/v1/admin/products/prod-phila`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: ownerAuth,
      'If-Match': initialEtag!,
    },
    body: JSON.stringify({ price: initialProduct.price + 50 }),
  });
  assert.equal(firstEditRes.status, 200);
  const { product: updatedProduct } = (await firstEditRes.json()) as {
    product: { price: number; revision: number };
  };
  assert.equal(updatedProduct.price, initialProduct.price + 50);
  assert.equal(updatedProduct.revision, initialProduct.revision + 1);
  assert.equal(firstEditRes.headers.get('etag'), `"rev-${updatedProduct.revision}"`);

  // Second edit with stale ETag must fail with 409 REVISION_CONFLICT & diff
  const staleEditRes = await fetch(`${baseUrl}/api/v1/admin/products/prod-phila`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: ownerAuth,
      'If-Match': initialEtag!,
      'X-Request-Id': 'req-ch03-rev-conflict',
    },
    body: JSON.stringify({ price: initialProduct.price + 200 }),
  });
  assert.equal(staleEditRes.status, 409);
  const staleBody = (await staleEditRes.json()) as {
    error: {
      code: string;
      category: string;
      context?: { currentRevision?: number; expectedRevision?: number; diff?: Record<string, unknown> };
    };
  };
  assert.equal(staleBody.error.code, 'REVISION_CONFLICT');
  assert.equal(staleBody.error.category, 'conflict');
  assert.equal(staleBody.error.context?.currentRevision, updatedProduct.revision);
  assert.equal(staleBody.error.context?.expectedRevision, initialProduct.revision);
  assert.ok(staleBody.error.context?.diff && 'price' in staleBody.error.context.diff);

  // Verify first edit stayed intact in PostgreSQL
  const verifyProdRes = await fetch(`${baseUrl}/api/v1/admin/products/prod-phila`, {
    headers: { Authorization: ownerAuth },
  });
  const { product: persistedProd } = (await verifyProdRes.json()) as {
    product: { price: number; revision: number };
  };
  assert.equal(persistedProd.price, initialProduct.price + 50);
  assert.equal(persistedProd.revision, updatedProduct.revision);

  // 5. Optimistic concurrency on Order status update
  const testOrderRes = await fetch(`${baseUrl}/api/v1/admin/orders/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: ownerAuth },
    body: JSON.stringify({ customerName: 'Проверка ревизии' }),
  });
  assert.equal(testOrderRes.status, 201);
  const { order: createdOrder } = (await testOrderRes.json()) as {
    order: { id: string; revision: number };
  };
  const orderRev1Etag = `"rev-${createdOrder.revision}"`;

  const statusOkRes = await fetch(`${baseUrl}/api/v1/admin/orders/${createdOrder.id}/status`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: ownerAuth,
      'If-Match': orderRev1Etag,
    },
    body: JSON.stringify({ status: 'ACCEPTED', note: 'Принято в работу' }),
  });
  assert.equal(statusOkRes.status, 200);

  const statusConflictRes = await fetch(`${baseUrl}/api/v1/admin/orders/${createdOrder.id}/status`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: ownerAuth,
      'If-Match': orderRev1Etag,
    },
    body: JSON.stringify({ status: 'PREPARING' }),
  });
  assert.equal(statusConflictRes.status, 409);

  // 6. PostgreSQL Idempotency-Key on admin bonus adjustment (no double-credit!)
  const customersRes = await fetch(`${baseUrl}/api/v1/admin/customers`, {
    headers: { Authorization: ownerAuth },
  });
  const { customers } = (await customersRes.json()) as {
    customers: { id: string; bonusBalance: number }[];
  };
  const targetCustomer = customers[0]!;
  const balanceBefore = targetCustomer.bonusBalance;
  const bonusKey = 'idem-bonus-ch03-001';

  const bonus1Res = await fetch(`${baseUrl}/api/v1/admin/customers/${targetCustomer.id}/bonus`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: ownerAuth,
      'Idempotency-Key': bonusKey,
    },
    body: JSON.stringify({ delta: 150, reason: 'Компенсация за задержку' }),
  });
  assert.equal(bonus1Res.status, 200);
  assert.equal(bonus1Res.headers.get('x-idempotency-replayed'), null);
  const bonus1Body = (await bonus1Res.json()) as {
    customer: { bonusBalance: number };
    transaction: { id: string };
  };
  assert.equal(bonus1Body.customer.bonusBalance, balanceBefore + 150);

  // Exact retry with same Idempotency-Key must replay cached response and NOT add another +150
  const bonus2Res = await fetch(`${baseUrl}/api/v1/admin/customers/${targetCustomer.id}/bonus`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: ownerAuth,
      'Idempotency-Key': bonusKey,
    },
    body: JSON.stringify({ delta: 150, reason: 'Компенсация за задержку' }),
  });
  assert.equal(bonus2Res.status, 200);
  assert.equal(bonus2Res.headers.get('x-idempotency-replayed'), 'true');
  const bonus2Body = (await bonus2Res.json()) as {
    customer: { bonusBalance: number };
    transaction: { id: string };
  };
  assert.equal(bonus2Body.transaction.id, bonus1Body.transaction.id);
  assert.equal(bonus2Body.customer.bonusBalance, balanceBefore + 150);

  // Reusing same Idempotency-Key with a different payload must fail with 409
  const bonusConflictRes = await fetch(`${baseUrl}/api/v1/admin/customers/${targetCustomer.id}/bonus`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: ownerAuth,
      'Idempotency-Key': bonusKey,
    },
    body: JSON.stringify({ delta: 300, reason: 'Другая сумма с тем же ключом' }),
  });
  assert.equal(bonusConflictRes.status, 409);
  const bonusConflictBody = (await bonusConflictRes.json()) as { error: { code: string } };
  assert.equal(bonusConflictBody.error.code, 'IDEMPOTENCY_KEY_CONFLICT');

  // 7. Branch optimistic concurrency + PostgreSQL Idempotency-Key on POST /api/v1/public/orders
  const storefrontRes = await fetch(`${baseUrl}/api/v1/public/storefront`);
  assert.equal(storefrontRes.status, 200);
  const storefront = (await storefrontRes.json()) as {
    branches: { id: string; revision?: number }[];
    products: { id: string; inStock: boolean; modifierGroupIds: string[] }[];
    modifierGroups: { id: string; type: string; minSelect: number; options: { id: string; inStock: boolean }[] }[];
  };
  const activeBranchId = storefront.branches[0]!.id;

  // Fetch branch with ETag and update openTime/closeTime via optimistic PATCH so checkout works at any UTC/local hour
  const getBranchRes = await fetch(`${baseUrl}/api/v1/admin/branches/${activeBranchId}`, {
    headers: { Authorization: ownerAuth },
  });
  assert.equal(getBranchRes.status, 200);
  const branchEtag = getBranchRes.headers.get('etag')!;
  const patchBranchOk = await fetch(`${baseUrl}/api/v1/admin/branches/${activeBranchId}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: ownerAuth,
      'If-Match': branchEtag,
    },
    body: JSON.stringify({ openTime: '00:00', closeTime: '23:59', pickupEnabled: true }),
  });
  assert.equal(patchBranchOk.status, 200);
  const patchBranchConflict = await fetch(`${baseUrl}/api/v1/admin/branches/${activeBranchId}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: ownerAuth,
      'If-Match': branchEtag,
    },
    body: JSON.stringify({ prepMinutes: 45 }),
  });
  assert.equal(patchBranchConflict.status, 409);

  // Pick an in-stock product and supply any required single_required modifier options
  const orderProd = storefront.products.find((p) => p.inStock)!;
  const selections: Record<string, Record<string, number>> = {};
  for (const gid of orderProd.modifierGroupIds) {
    const grp = storefront.modifierGroups.find((g) => g.id === gid);
    if (grp && grp.minSelect > 0) {
      const opt = grp.options.find((o) => o.inStock);
      if (opt) {
        selections[gid] = { [opt.id]: 1 };
      }
    }
  }

  const publicOrderPayload = {
    branchId: activeBranchId,
    customerName: 'Идемпотентный Гость',
    customerPhone: '+7 (921) 777-88-99',
    fulfillment: 'pickup',
    paymentMethod: 'cash',
    items: [{ productId: orderProd.id, quantity: 1, selections }],
  };
  const orderIdemKey = 'idem-public-order-001';
  const order1Res = await fetch(`${baseUrl}/api/v1/public/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': orderIdemKey,
    },
    body: JSON.stringify(publicOrderPayload),
  });
  assert.equal(order1Res.status, 201);
  const order1Body = (await order1Res.json()) as { order: { id: string; orderNumber: string } };

  const order2Res = await fetch(`${baseUrl}/api/v1/public/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': orderIdemKey,
    },
    body: JSON.stringify(publicOrderPayload),
  });
  assert.equal(order2Res.status, 201);
  assert.equal(order2Res.headers.get('x-idempotency-replayed'), 'true');
  const order2Body = (await order2Res.json()) as { order: { id: string; orderNumber: string } };
  assert.equal(order2Body.order.id, order1Body.order.id);
  assert.equal(order2Body.order.orderNumber, order1Body.order.orderNumber);

  // Reusing same order Idempotency-Key with modified payload must fail with 409
  const orderConflictRes = await fetch(`${baseUrl}/api/v1/public/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': orderIdemKey,
    },
    body: JSON.stringify({
      ...publicOrderPayload,
      items: [{ productId: orderProd.id, quantity: 2, selections }],
    }),
  });
  assert.equal(orderConflictRes.status, 409);

  // 8. Pagination & sorting on products and orders
  const prodPageRes = await fetch(
    `${baseUrl}/api/v1/admin/products?page=1&pageSize=3&sort=price&order=desc`,
    { headers: { Authorization: ownerAuth } },
  );
  assert.equal(prodPageRes.status, 200);
  const prodPage = (await prodPageRes.json()) as {
    items: { price: number }[];
    meta: { page: number; pageSize: number; total: number; totalPages: number; sort: string; order: string };
  };
  assert.equal(prodPage.items.length, 3);
  assert.equal(prodPage.meta.page, 1);
  assert.equal(prodPage.meta.pageSize, 3);
  assert.ok(prodPage.meta.total >= 3);
  assert.ok(prodPage.items[0].price >= prodPage.items[1].price);

  const badPageRes = await fetch(`${baseUrl}/api/v1/admin/products?pageSize=999`, {
    headers: { Authorization: ownerAuth },
  });
  assert.equal(badPageRes.status, 422);

  const ordersPageRes = await fetch(`${baseUrl}/api/v1/admin/orders?page=1&pageSize=2`, {
    headers: { Authorization: ownerAuth },
  });
  assert.equal(ordersPageRes.status, 200);
  const ordersPage = (await ordersPageRes.json()) as {
    items: unknown[];
    meta: { total: number; pageSize: number };
  };
  assert.equal(ordersPage.meta.pageSize, 2);
  assert.ok(ordersPage.meta.total >= 2);

  // 9. OpenAPI 3.1.0 RBAC + Live Contract Parity Check
  const unauthSpecRes = await fetch(`${baseUrl}/api/v1/admin/ops/openapi.json`);
  assert.equal(unauthSpecRes.status, 401);

  const ownerSpecRes = await fetch(`${baseUrl}/api/v1/admin/ops/openapi.json`, {
    headers: { Authorization: ownerAuth },
  });
  assert.equal(ownerSpecRes.status, 403);

  const saSpecRes = await fetch(`${baseUrl}/api/v1/admin/ops/openapi.json`, {
    headers: { Authorization: superAdminAuth },
  });
  assert.equal(saSpecRes.status, 200);
  const spec = (await saSpecRes.json()) as {
    openapi: string;
    paths: Record<string, Record<string, { requestBody?: { content?: Record<string, { schema?: Record<string, unknown> }> } }>>;
  };
  assert.equal(spec.openapi, '3.1.0');

  const mountedRoutes = collectMountedExpressRoutes(app);
  for (const contract of API_ROUTE_CONTRACTS) {
    assert.ok(spec.paths[contract.path], `OpenAPI spec must document ${contract.path}`);
    const op = spec.paths[contract.path][contract.method.toLowerCase()];
    assert.ok(op, `OpenAPI spec must document ${contract.method} ${contract.path}`);
    if (contract.requestSchema) {
      const schema = op.requestBody?.content?.['application/json']?.schema;
      assert.ok(schema && typeof schema === 'object', `Zod JSON schema missing for ${contract.id}`);
    }
    assert.ok(
      mountedRoutes.has(`${contract.method} ${contract.expressPath}`),
      `Documented contract ${contract.method} ${contract.expressPath} is NOT mounted in Express app!`,
    );
  }

  // 10. Admin API Settings persistence & API Diagnostics error tracing
  const saveTtlRes = await fetch(`${baseUrl}/api/v1/admin/ops/api-settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: superAdminAuth },
    body: JSON.stringify({ idempotencyTtlHours: 48 }),
  });
  assert.equal(saveTtlRes.status, 200);

  // Allow fire-and-forget api_error_events writes to settle before querying diagnostics
  await new Promise((r) => setTimeout(r, 80));

  const diagRes = await fetch(
    `${baseUrl}/api/v1/admin/ops/api-diagnostics?requestId=req-ch03-rev-conflict`,
    { headers: { Authorization: superAdminAuth } },
  );
  assert.equal(diagRes.status, 200);
  const diag = (await diagRes.json()) as {
    apiVersion: string;
    openApiVersion: string;
    config: { idempotencyTtlHours: number };
    idempotencyStats: { activeKeys: number; completedKeys: number };
    recentErrors: { requestId: string; errorCode: string; statusCode: number }[];
  };
  assert.equal(diag.apiVersion, '1.0');
  assert.equal(diag.openApiVersion, '3.1.0');
  assert.equal(diag.config.idempotencyTtlHours, 48);
  assert.ok(diag.idempotencyStats.activeKeys >= 2, 'Expected active idempotency keys from tests');
  assert.ok(
    diag.recentErrors.some(
      (e) => e.requestId === 'req-ch03-rev-conflict' && e.errorCode === 'REVISION_CONFLICT' && e.statusCode === 409,
    ),
    'Expected REVISION_CONFLICT error event to be traceable by requestId in diagnostics',
  );
});
