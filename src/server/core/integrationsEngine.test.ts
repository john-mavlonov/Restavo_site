import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../app.ts';
import { closeDb, initDb, listOrders } from '../db.ts';
import {
  dispatchOutgoingWebhookEvent,
  verifyWebhookSignature,
} from './integrationsEngine.ts';
import { enqueueJob } from './jobQueue.ts';
import { WorkerRunner } from './workerRunner.ts';
import type {
  OutgoingWebhookRecord,
  PosOrderSyncRecord,
  PosSyncConfigView,
  PosSyncOverviewResponse,
  WebhookDeliveryRecord,
} from '../../types/domain.ts';

interface CapturedWebhookRequest {
  url: string;
  method: string;
  headers: http.IncomingHttpHeaders;
  rawBody: string;
}

test('Chapter 16 (ARC-151..ARC-155): Outgoing Webhooks (HMAC-SHA256, SSRF Guard, Retry/Replay, Rotation) & POS Sync (iiko SKU Mapping + Order Push)', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch16-'));
  const prevPgDir = process.env.RESTAVO_PG_DIR;
  const prevDbUrl = process.env.DATABASE_URL;
  const prevAllowLocal = process.env.RESTAVO_ALLOW_LOCAL_WEBHOOKS;

  process.env.RESTAVO_PG_DIR = tmpDir;
  delete process.env.DATABASE_URL;
  delete process.env.RESTAVO_ALLOW_LOCAL_WEBHOOKS;

  let appServer: http.Server | null = null;
  let mockReceiver: http.Server | null = null;

  const capturedWebhooks: CapturedWebhookRequest[] = [];
  const capturedPosRequests: CapturedWebhookRequest[] = [];
  let webhookResponseStatus = 200;

  t.after(async () => {
    appServer?.closeAllConnections?.();
    if (appServer) {
      await new Promise<void>((resolve) => appServer!.close(() => resolve()));
    }
    mockReceiver?.closeAllConnections?.();
    if (mockReceiver) {
      await new Promise<void>((resolve) => mockReceiver!.close(() => resolve()));
    }
    await closeDb();
    if (prevPgDir === undefined) delete process.env.RESTAVO_PG_DIR;
    else process.env.RESTAVO_PG_DIR = prevPgDir;
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
    if (prevAllowLocal === undefined) delete process.env.RESTAVO_ALLOW_LOCAL_WEBHOOKS;
    else process.env.RESTAVO_ALLOW_LOCAL_WEBHOOKS = prevAllowLocal;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // Start local mock receiver for both Webhooks (/hook) and iiko POS (/iiko/create)
  mockReceiver = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const rec: CapturedWebhookRequest = {
        url: req.url ?? '/',
        method: req.method ?? 'POST',
        headers: req.headers,
        rawBody,
      };
      if ((req.url ?? '').startsWith('/iiko')) {
        capturedPosRequests.push(rec);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            orderInfo: { id: 'iiko-ext-order-98765', creationStatus: 'Success' },
          }),
        );
        return;
      }

      capturedWebhooks.push(rec);
      res.statusCode = webhookResponseStatus;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        webhookResponseStatus >= 200 && webhookResponseStatus < 300
          ? JSON.stringify({ received: true })
          : JSON.stringify({ error: 'simulated_downstream_failure' }),
      );
    });
  });

  await new Promise<void>((resolve) => mockReceiver!.listen(0, '127.0.0.1', resolve));
  const receiverAddr = mockReceiver.address() as AddressInfo;
  const receiverOrigin = `http://127.0.0.1:${receiverAddr.port}`;

  await closeDb();
  const db = await initDb();
  // Ensure branches are open 24/7 for deterministic test execution
  await db.query(`UPDATE branches SET open_time = '00:00', close_time = '23:59', status = 'open'`);

  const { app } = createApp();
  appServer = http.createServer(app);
  await new Promise<void>((resolve) => appServer!.listen(0, '127.0.0.1', resolve));
  const addr = appServer.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  async function api<T>(
    method: string,
    pathname: string,
    body?: unknown,
    token?: string,
  ): Promise<{ status: number; data: T }> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    return { status: res.status, data: data as T };
  }

  // Bootstrap initial Super Admin
  const setupRes = await api<{ token: string }>('POST', '/api/auth/setup', {
    name: 'Admin Ch16',
    email: 'admin-ch16@restavo.local',
    password: 'StrongPassword123!',
  });
  assert.equal(setupRes.status, 201);
  const adminToken = setupRes.data.token;

  // 1. SSRF Guard MUST reject loopback and cloud metadata URLs by default
  const ssrfLoopback = await api<{ error?: { code?: string; message?: string } }>(
    'POST',
    '/api/v1/admin/integrations/webhooks',
    {
      name: 'Blocked Loopback',
      url: `${receiverOrigin}/hook`,
      events: ['order.created'],
    },
    adminToken,
  );
  assert.equal(ssrfLoopback.status, 400);
  assert.equal(ssrfLoopback.data.error?.code, 'SSRF_BLOCKED');

  const ssrfMetadata = await api<{ error?: { code?: string } }>(
    'POST',
    '/api/v1/admin/integrations/webhooks',
    {
      name: 'Blocked AWS Metadata',
      url: 'http://169.254.169.254/latest/meta-data/',
      events: ['order.created'],
    },
    adminToken,
  );
  assert.equal(ssrfMetadata.status, 400);
  assert.equal(ssrfMetadata.data.error?.code, 'SSRF_BLOCKED');

  // Enable test-only loopback opt-in to exercise real HTTP delivery against local receiver
  process.env.RESTAVO_ALLOW_LOCAL_WEBHOOKS = '1';

  // 2. Create Outgoing Webhook and verify one-time secret + masked list view
  const createRes = await api<{ webhook: OutgoingWebhookRecord; signingSecret: string }>(
    'POST',
    '/api/v1/admin/integrations/webhooks',
    {
      name: 'CRM Order Sync',
      url: `${receiverOrigin}/hook`,
      events: ['order.created', 'order.status_changed'],
      timeoutMs: 4000,
      maxRetries: 3,
      enabled: true,
    },
    adminToken,
  );
  assert.equal(createRes.status, 201);
  assert.ok(createRes.data.signingSecret.startsWith('whsec_'));
  const webhookId = createRes.data.webhook.id;
  let activeSecret = createRes.data.signingSecret;

  const listRes = await api<{ webhooks: OutgoingWebhookRecord[] }>(
    'GET',
    '/api/v1/admin/integrations/webhooks',
    undefined,
    adminToken,
  );
  assert.equal(listRes.status, 200);
  const listed = listRes.data.webhooks.find((w) => w.id === webhookId);
  assert.ok(listed);
  assert.ok(listed.secretPreview.length > 0);
  assert.notEqual(listed.secretPreview, activeSecret, 'Secret must be masked in list API');

  // 3. Send Test Ping & verify genuine HMAC-SHA256 signature on receiver
  const testRes = await api<{ delivery: WebhookDeliveryRecord }>(
    'POST',
    `/api/v1/admin/integrations/webhooks/${webhookId}/test`,
    {},
    adminToken,
  );
  assert.equal(testRes.status, 200);
  assert.equal(testRes.data.delivery.status, 'delivered');
  assert.equal(testRes.data.delivery.httpStatus, 200);
  assert.equal(capturedWebhooks.length, 1);

  const pingReq = capturedWebhooks[0];
  const pingSig = String(pingReq.headers['x-restavo-signature'] ?? '');
  const pingTs = Number(pingReq.headers['x-restavo-timestamp'] ?? 0);
  assert.ok(pingSig.startsWith('sha256='));
  assert.ok(pingTs > 0);
  assert.equal(
    verifyWebhookSignature(activeSecret, pingTs, pingReq.rawBody, pingSig),
    true,
    'Receiver HMAC-SHA256 signature verification must succeed',
  );
  assert.equal(
    verifyWebhookSignature('whsec_wrong_secret', pingTs, pingReq.rawBody, pingSig),
    false,
    'Wrong secret must fail HMAC verification',
  );

  // 4. Simulate 503 failure -> verify scheduled retry -> Replay -> Delivered
  webhookResponseStatus = 503;
  const failedDeliveries = await dispatchOutgoingWebhookEvent(db, {
    eventType: 'order.created',
    payload: { orderId: 'ord-demo-1', orderNumber: '#DEMO-1', total: 1490 },
  });
  assert.equal(failedDeliveries.length, 1);
  assert.equal(failedDeliveries[0].status, 'failed');
  assert.equal(failedDeliveries[0].httpStatus, 503);
  assert.equal(failedDeliveries[0].attemptCount, 1);
  assert.ok(failedDeliveries[0].nextRetryAt, 'Failed delivery must schedule nextRetryAt');

  // Now receiver recovers -> Replay via API
  webhookResponseStatus = 200;
  const replayRes = await api<{ delivery: WebhookDeliveryRecord }>(
    'POST',
    `/api/v1/admin/integrations/webhooks/deliveries/${failedDeliveries[0].id}/replay`,
    {},
    adminToken,
  );
  assert.equal(replayRes.status, 200);
  assert.equal(replayRes.data.delivery.status, 'delivered');
  assert.equal(replayRes.data.delivery.attemptCount, 2);

  // 5. Verify WorkerRunner `integrations.retry_webhooks` picks up due retries automatically
  webhookResponseStatus = 503;
  const workerFailed = await dispatchOutgoingWebhookEvent(db, {
    eventType: 'order.status_changed',
    payload: { orderId: 'ord-demo-2', status: 'COOKING' },
  });
  assert.equal(workerFailed.length, 1);
  assert.equal(workerFailed[0].status, 'failed');

  // Force next_retry_at_ms into the past and recover receiver
  await db.query(
    'UPDATE webhook_deliveries SET next_retry_at_ms = $1 WHERE id = $2',
    [Date.now() - 5000, workerFailed[0].id],
  );
  webhookResponseStatus = 200;

  await enqueueJob(db, {
    jobType: 'integrations.retry_webhooks',
    queue: 'maintenance',
    priority: 50,
    idempotencyKey: `test-retry-webhooks-${Date.now()}`,
  });
  const worker = new WorkerRunner({
    workerId: 'test-ch16-worker',
    dbProvider: async () => db,
    enablePeriodicScheduler: false,
  });
  await worker.tickOnce(db);

  const afterWorkerDeliveries = await api<{ deliveries: WebhookDeliveryRecord[] }>(
    'GET',
    `/api/v1/admin/integrations/webhooks/deliveries?webhookId=${webhookId}`,
    undefined,
    adminToken,
  );
  assert.equal(afterWorkerDeliveries.status, 200);
  const retriedRow = afterWorkerDeliveries.data.deliveries.find((d) => d.id === workerFailed[0].id);
  assert.ok(retriedRow);
  assert.equal(retriedRow.status, 'delivered');
  assert.equal(retriedRow.attemptCount, 2);

  // 6. Secret rotation -> verify new HMAC signature matches rotated secret
  const rotateRes = await api<{ webhook: OutgoingWebhookRecord; rotatedSecret?: string }>(
    'PATCH',
    `/api/v1/admin/integrations/webhooks/${webhookId}`,
    { rotateSecret: true },
    adminToken,
  );
  assert.equal(rotateRes.status, 200);
  assert.ok(rotateRes.data.rotatedSecret);
  assert.notEqual(rotateRes.data.rotatedSecret, activeSecret);
  activeSecret = rotateRes.data.rotatedSecret!;

  const capturedBeforeRotateTest = capturedWebhooks.length;
  const postRotateTest = await api<{ delivery: WebhookDeliveryRecord }>(
    'POST',
    `/api/v1/admin/integrations/webhooks/${webhookId}/test`,
    {},
    adminToken,
  );
  assert.equal(postRotateTest.status, 200);
  assert.equal(postRotateTest.data.delivery.status, 'delivered');
  const postRotateReq = capturedWebhooks[capturedBeforeRotateTest];
  assert.equal(
    verifyWebhookSignature(
      activeSecret,
      Number(postRotateReq.headers['x-restavo-timestamp']),
      postRotateReq.rawBody,
      String(postRotateReq.headers['x-restavo-signature']),
    ),
    true,
    'Post-rotation webhook must be signed with rotated secret',
  );

  // 7. POS Sync (iiko): save config, verify honest 422 on unmapped SKU, map SKUs, push order -> 200 synced
  const posConfigRes = await api<{ config: PosSyncConfigView }>(
    'PUT',
    '/api/v1/admin/integrations/pos/config',
    {
      provider: 'iiko',
      enabled: true,
      autoPushOnNewOrder: true,
      autoPushOnPaid: false,
      apiBaseUrl: `${receiverOrigin}/iiko/deliveries/create`,
      organizationId: 'org-uuid-001',
      terminalGroupId: 'term-uuid-002',
      defaultPaymentCode: 'pay-card-1',
      secretKey: 'iiko-secret-token-xyz',
    },
    adminToken,
  );
  assert.equal(posConfigRes.status, 200);
  assert.equal(posConfigRes.data.config.provider, 'iiko');
  assert.equal(posConfigRes.data.config.enabled, true);
  assert.equal(posConfigRes.data.config.hasSecret, true);

  const orders = await listOrders(db);
  assert.ok(orders.length > 0, 'Seeded orders must exist for POS push test');
  const targetOrder = orders[0];
  assert.ok(targetOrder.items.length > 0);

  // Push BEFORE mapping SKUs -> honest 422 POS_SKU_UNMAPPED
  const unmappedPush = await api<{ error?: { code?: string; message?: string } }>(
    'POST',
    `/api/v1/admin/integrations/pos/orders/${targetOrder.id}/push`,
    {},
    adminToken,
  );
  assert.equal(unmappedPush.status, 422);
  assert.equal(unmappedPush.data.error?.code, 'POS_SKU_UNMAPPED');

  // Map every item's productId to an iiko UUID
  const uniqueProductIds = Array.from(new Set(targetOrder.items.map((it) => it.productId)));
  for (const pid of uniqueProductIds) {
    const mapRes = await api(
      'PUT',
      '/api/v1/admin/integrations/pos/mappings',
      {
        provider: 'iiko',
        productId: pid,
        externalSku: `iiko-sku-${pid}`,
        syncEnabled: true,
      },
      adminToken,
    );
    assert.equal(mapRes.status, 200);
  }

  // Push again -> must deliver to mock iiko server with Bearer token & mapped productIds
  const syncedPush = await api<{ record: PosOrderSyncRecord }>(
    'POST',
    `/api/v1/admin/integrations/pos/orders/${targetOrder.id}/push`,
    {},
    adminToken,
  );
  assert.equal(syncedPush.status, 200);
  assert.equal(syncedPush.data.record.status, 'synced');
  assert.equal(syncedPush.data.record.externalOrderId, 'iiko-ext-order-98765');
  assert.equal(capturedPosRequests.length, 1);

  const posReq = capturedPosRequests[0];
  assert.equal(posReq.headers.authorization, 'Bearer iiko-secret-token-xyz');
  const posJson = JSON.parse(posReq.rawBody) as {
    organizationId: string;
    terminalGroupId: string;
    order: { externalNumber: string; items: { productId: string; amount: number }[] };
  };
  assert.equal(posJson.organizationId, 'org-uuid-001');
  assert.equal(posJson.terminalGroupId, 'term-uuid-002');
  assert.equal(posJson.order.externalNumber, targetOrder.orderNumber);
  assert.equal(posJson.order.items.length, targetOrder.items.length);
  for (let i = 0; i < targetOrder.items.length; i++) {
    assert.equal(posJson.order.items[i].productId, `iiko-sku-${targetOrder.items[i].productId}`);
  }

  // Verify POS overview reflects coverage & synced log
  const posOverviewRes = await api<PosSyncOverviewResponse>(
    'GET',
    '/api/v1/admin/integrations/pos',
    undefined,
    adminToken,
  );
  assert.equal(posOverviewRes.status, 200);
  assert.ok(posOverviewRes.data.coverage.mappedProducts >= uniqueProductIds.length);
  assert.ok(
    posOverviewRes.data.syncLogs.some(
      (log) => log.orderId === targetOrder.id && log.status === 'synced',
    ),
  );
});
