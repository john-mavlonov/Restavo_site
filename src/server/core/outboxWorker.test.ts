import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../app.ts';
import { hashPassword, signSessionToken } from '../auth.ts';
import {
  closeDb,
  createUserRecord,
  initDb,
  insertNewOrder,
  listBranches,
  updateOrderStatusWithRevision,
} from '../db.ts';
import type { PgDatabase } from '../pg/client.ts';
import {
  claimNextJob,
  enqueueJob,
  getJobById,
} from './jobQueue.ts';
import {
  appendOutboxEvent,
  getOutboxReplayEvents,
  getOutboxStats,
} from './outbox.ts';
import { WorkerRunner } from './workerRunner.ts';

interface ParsedSseEvent {
  id: string | null;
  event: string;
  data: unknown;
}

function connectSseStream(
  url: string,
  headers: Record<string, string> = {},
): {
  events: ParsedSseEvent[];
  waitForEvent: (eventName: string, timeoutMs?: number) => Promise<ParsedSseEvent>;
  waitForClose: (timeoutMs?: number) => Promise<void>;
  close: () => void;
} {
  const events: ParsedSseEvent[] = [];
  const listeners: Array<() => void> = [];
  let closed = false;
  let closeResolvers: Array<() => void> = [];

  const notify = () => {
    for (const fn of listeners.splice(0, listeners.length)) {
      fn();
    }
  };

  const parsedUrl = new URL(url);
  const req = http.request(
    {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port,
      path: `${parsedUrl.pathname}${parsedUrl.search}`,
      method: 'GET',
      headers,
    },
    (res) => {
      let buffer = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        buffer += chunk;
        let idx = buffer.indexOf('\n\n');
        while (idx !== -1) {
          const rawBlock = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          if (rawBlock.trim() && !rawBlock.startsWith(':')) {
            let id: string | null = null;
            let event = 'message';
            const dataLines: string[] = [];
            for (const line of rawBlock.split('\n')) {
              if (line.startsWith('id:')) id = line.slice(3).trim();
              else if (line.startsWith('event:')) event = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            const rawData = dataLines.join('\n');
            let data: unknown = rawData;
            try {
              data = JSON.parse(rawData);
            } catch {
              // keep raw string
            }
            events.push({ id, event, data });
            notify();
          }
          idx = buffer.indexOf('\n\n');
        }
      });
      res.on('end', () => {
        closed = true;
        for (const r of closeResolvers.splice(0, closeResolvers.length)) r();
      });
      res.on('close', () => {
        closed = true;
        for (const r of closeResolvers.splice(0, closeResolvers.length)) r();
      });
    },
  );
  req.on('error', () => {
    closed = true;
    for (const r of closeResolvers.splice(0, closeResolvers.length)) r();
  });
  req.end();

  return {
    events,
    waitForEvent(eventName: string, timeoutMs = 4000): Promise<ParsedSseEvent> {
      const existing = events.find((e) => e.event === eventName);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Timeout waiting for SSE event "${eventName}". Got: ${events.map((e) => e.event).join(', ')}`));
        }, timeoutMs);
        const check = () => {
          const found = events.find((e) => e.event === eventName);
          if (found) {
            clearTimeout(timer);
            resolve(found);
          } else {
            listeners.push(check);
          }
        };
        listeners.push(check);
      });
    },
    waitForClose(timeoutMs = 4000): Promise<void> {
      if (closed) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timeout waiting for SSE stream close')), timeoutMs);
        closeResolvers.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
    close() {
      req.destroy();
    },
  };
}

let tempDir = '';
let db: PgDatabase;
let server: http.Server;
let baseUrl = '';
let superAdminToken = '';
let ownerToken = '';
let managerUserId = '';
let managerToken = '';
let branchAId = '';
let branchBId = '';

let prevPgDir: string | undefined;
let prevDbUrl: string | undefined;

before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch04-'));
  prevPgDir = process.env.RESTAVO_PG_DIR;
  prevDbUrl = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  process.env.RESTAVO_PG_DIR = tempDir;
  await closeDb();
  db = await initDb();

  const branches = await listBranches(db);
  assert.ok(branches.length >= 2, 'Expected at least 2 seeded branches');
  branchAId = branches[0].id;
  branchBId = branches[1].id;

  const saUser = await createUserRecord(db, {
    email: 'sa-ch04@restavo.ru',
    name: 'Супер-Админ Ч04',
    passwordHash: hashPassword('StrongPass123!'),
    role: 'SUPER_ADMIN',
    branchIds: [],
    active: true,
  });
  const ownerUser = await createUserRecord(db, {
    email: 'owner-ch04@restavo.ru',
    name: 'Владелец Ч04',
    passwordHash: hashPassword('StrongPass123!'),
    role: 'OWNER',
    branchIds: [],
    active: true,
  });
  const mgrUser = await createUserRecord(db, {
    email: 'mgr-ch04@restavo.ru',
    name: 'Управляющий Филиалом А',
    passwordHash: hashPassword('StrongPass123!'),
    role: 'BRANCH_MANAGER',
    branchIds: [branchAId],
    active: true,
  });
  managerUserId = mgrUser.id;

  superAdminToken = signSessionToken({
    userId: saUser.id,
    email: saUser.email,
    name: saUser.name,
    role: 'SUPER_ADMIN',
    branchIds: [],
    authMethod: 'password',
  });
  ownerToken = signSessionToken({
    userId: ownerUser.id,
    email: ownerUser.email,
    name: ownerUser.name,
    role: 'OWNER',
    branchIds: [],
    authMethod: 'password',
  });
  managerToken = signSessionToken({
    userId: mgrUser.id,
    email: mgrUser.email,
    name: mgrUser.name,
    role: 'BRANCH_MANAGER',
    branchIds: [branchAId],
    authMethod: 'password',
  });

  const { app } = createApp();
  server = app.listen(0);
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await closeDb();
  if (prevPgDir === undefined) delete process.env.RESTAVO_PG_DIR;
  else process.env.RESTAVO_PG_DIR = prevPgDir;
  if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = prevDbUrl;
  if (tempDir) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Transactional Outbox atomically records order:created and order:updated with monotonic seq', async () => {
  const created = await insertNewOrder(
    db,
    {
      branchId: branchAId,
      customerName: 'Тест Outbox',
      customerPhone: '+7 (921) 555-01-01',
      fulfillment: 'pickup',
      status: 'NEW',
      paymentMethod: 'cash',
      paymentStatus: 'pending',
      items: [
        {
          id: 'item-obx-1',
          productId: 'prod-phila',
          productName: 'Филадельфия',
          quantity: 1,
          unitPrice: 690,
          modifiers: [],
        },
      ],
      subtotal: 690,
      discountAmount: 0,
      bonusSpent: 0,
      deliveryFee: 0,
      total: 690,
    },
    'Тест',
    'Создание заказа',
  );

  const createdRow = await db.queryOne<{ seq: string | number; event_type: string; branch_id: string }>(
    `SELECT seq, event_type, branch_id FROM outbox_events
     WHERE aggregate_id = $1 AND event_type = 'order:created'`,
    [created.id],
  );
  assert.ok(createdRow, 'order:created outbox row must exist atomically');
  assert.equal(createdRow.branch_id, branchAId);

  const updated = await updateOrderStatusWithRevision(db, created.id, 'ACCEPTED', 'Тест', {
    expectedRevision: 1,
  });
  assert.equal(updated.ok, true);

  const updatedRow = await db.queryOne<{ seq: string | number; event_type: string }>(
    `SELECT seq, event_type FROM outbox_events
     WHERE aggregate_id = $1 AND event_type = 'order:updated'`,
    [created.id],
  );
  assert.ok(updatedRow, 'order:updated outbox row must exist atomically');
  assert.ok(Number(updatedRow.seq) > Number(createdRow.seq), 'seq must increase monotonically');
});

test('Durable Job Queue enforces idempotency, depends_on ordering, and crash-recovery via lease expiry', async () => {
  const t0 = Date.now();
  const executionOrder: string[] = [];

  const firstParent = await enqueueJob(db, {
    jobType: 'test.parent',
    queue: 'default',
    priority: 90,
    idempotencyKey: 'idem-parent-crash-test',
    payload: { step: 1 },
    maxAttempts: 3,
    backoffSec: 1,
  });
  const duplicateParent = await enqueueJob(db, {
    jobType: 'test.parent',
    queue: 'default',
    priority: 90,
    idempotencyKey: 'idem-parent-crash-test',
    payload: { step: 1 },
    maxAttempts: 3,
    backoffSec: 1,
  });
  assert.equal(firstParent.deduplicated, false);
  assert.equal(duplicateParent.deduplicated, true);
  assert.equal(duplicateParent.job.id, firstParent.job.id);

  const childEnqueue = await enqueueJob(db, {
    jobType: 'test.child',
    queue: 'default',
    priority: 95,
    dependsOn: firstParent.job.id,
    payload: { step: 2 },
    maxAttempts: 3,
    backoffSec: 1,
  });

  // Worker A claims parent job (child cannot be claimed yet because parent is not completed)
  const claimAt = Math.max(t0, Date.now());
  const claimedByA = await claimNextJob(db, 'worker-crashed-A', 10, claimAt);
  assert.ok(claimedByA);
  assert.equal(claimedByA.id, firstParent.job.id);
  assert.equal(claimedByA.status, 'running');

  const blockedChildClaim = await claimNextJob(db, 'worker-crashed-A', 10, claimAt);
  assert.equal(blockedChildClaim, null, 'Child job must NOT run before parent completes');

  // Simulate Worker A crash: do NOT complete job. Advance clock past 10s lease and run Worker B!
  const workerB = new WorkerRunner({
    workerId: 'worker-recovery-B',
    dbProvider: async () => db,
    enablePeriodicScheduler: false,
  });
  workerB.registerHandler('test.parent', async ({ reportProgress }) => {
    await reportProgress(50);
    executionOrder.push('parent');
    return { recoveredBy: 'worker-recovery-B' };
  });
  workerB.registerHandler('test.child', async () => {
    executionOrder.push('child');
    return { ranAfterParent: true };
  });

  const tick1 = await workerB.tickOnce(db, t0 + 15_000);
  assert.ok(tick1.reclaimed >= 1, 'Expired lease from crashed Worker A must be reclaimed');

  // Next tick runs child now that parent is completed
  await workerB.tickOnce(db, t0 + 16_000);

  const parentAfter = await getJobById(db, firstParent.job.id);
  const childAfter = await getJobById(db, childEnqueue.job.id);
  assert.equal(parentAfter?.status, 'completed');
  assert.equal(childAfter?.status, 'completed');
  assert.deepEqual(executionOrder, ['parent', 'child']);
});

test('Failing job transitions to Dead-Letter Queue (DLQ) and succeeds after Admin retry', async () => {
  const t0 = Date.now() + 60_000;
  let shouldFail = true;

  const worker = new WorkerRunner({
    workerId: 'worker-dlq-test',
    dbProvider: async () => db,
    enablePeriodicScheduler: false,
  });
  worker.registerHandler('test.flaky', async () => {
    if (shouldFail) {
      throw new Error('Временная недоступность внешнего шлюза');
    }
    return { recovered: true };
  });

  const { job } = await enqueueJob(db, {
    jobType: 'test.flaky',
    queue: 'notifications',
    priority: 100,
    maxAttempts: 2,
    backoffSec: 1,
    runAtMs: t0,
  });

  // Attempt 1 -> re-queued with exponential backoff and recorded lastError
  await worker.tickOnce(db, t0 + 100);
  let state = await getJobById(db, job.id);
  assert.equal(state?.status, 'queued');
  assert.equal(state?.attempts, 1);
  assert.ok(state?.lastError?.includes('Временная недоступность'));

  // Attempt 2 -> dead_letter
  await worker.tickOnce(db, t0 + 5_000);
  state = await getJobById(db, job.id);
  assert.equal(state?.status, 'dead_letter');
  assert.equal(state?.attempts, 2);
  assert.ok(state?.lastError?.includes('Временная недоступность'));

  // Admin retries from DLQ via HTTP API
  const retryRes = await fetch(`${baseUrl}/api/v1/admin/ops/worker/jobs/${job.id}/retry`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${superAdminToken}` },
  });
  assert.equal(retryRes.status, 200);
  const retryBody = (await retryRes.json()) as { job: { status: string; attempts: number } };
  assert.equal(retryBody.job.status, 'queued');
  assert.equal(retryBody.job.attempts, 0);

  // Now handler succeeds on next tick
  shouldFail = false;
  await worker.tickOnce(db, t0 + 10_000);
  state = await getJobById(db, job.id);
  assert.equal(state?.status, 'completed');

  // Test cancel endpoint on a queued job
  const { job: cancelTarget } = await enqueueJob(db, {
    jobType: 'test.flaky',
    queue: 'notifications',
    runAtMs: t0 + 999_999,
  });
  const cancelRes = await fetch(`${baseUrl}/api/v1/admin/ops/worker/jobs/${cancelTarget.id}/cancel`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${superAdminToken}` },
  });
  assert.equal(cancelRes.status, 200);
  const cancelled = await getJobById(db, cancelTarget.id);
  assert.equal(cancelled?.status, 'cancelled');
});

test('SSE replays missed events by Last-Event-ID with RBAC branch isolation, supports resync_required, and revokes stream immediately on deactivation', async () => {
  const statsBefore = await getOutboxStats(db);
  const cursorBefore = statsBefore.latestSeq;

  // Create one order in Branch A (allowed for manager) and one in Branch B (forbidden for manager)
  const orderA = await insertNewOrder(
    db,
    {
      branchId: branchAId,
      customerName: 'Гость Филиала А',
      customerPhone: '+7 (921) 111-22-33',
      fulfillment: 'pickup',
      status: 'NEW',
      paymentMethod: 'cash',
      paymentStatus: 'pending',
      items: [
        {
          id: 'item-a',
          productId: 'prod-phila',
          productName: 'Филадельфия',
          quantity: 1,
          unitPrice: 690,
          modifiers: [],
        },
      ],
      subtotal: 690,
      discountAmount: 0,
      bonusSpent: 0,
      deliveryFee: 0,
      total: 690,
    },
    'Тест',
    'Филиал А',
  );
  const orderB = await insertNewOrder(
    db,
    {
      branchId: branchBId,
      customerName: 'Гость Филиала Б',
      customerPhone: '+7 (921) 444-55-66',
      fulfillment: 'pickup',
      status: 'NEW',
      paymentMethod: 'cash',
      paymentStatus: 'pending',
      items: [
        {
          id: 'item-b',
          productId: 'prod-phila',
          productName: 'Филадельфия',
          quantity: 1,
          unitPrice: 690,
          modifiers: [],
        },
      ],
      subtotal: 690,
      discountAmount: 0,
      bonusSpent: 0,
      deliveryFee: 0,
      total: 690,
    },
    'Тест',
    'Филиал Б',
  );

  // Issue SSE ticket for BRANCH_MANAGER (only assigned to branchAId)
  const ticketRes = await fetch(`${baseUrl}/api/v1/admin/sse-ticket`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(ticketRes.status, 200);
  const { ticket } = (await ticketRes.json()) as { ticket: string };

  const stream = connectSseStream(
    `${baseUrl}/api/v1/orders/stream?ticket=${encodeURIComponent(ticket)}`,
    { 'Last-Event-ID': String(cursorBefore) },
  );

  try {
    await stream.waitForEvent('connected');
    const replayedOrderEv = await stream.waitForEvent('order:created');
    assert.ok(replayedOrderEv.id && Number(replayedOrderEv.id) > cursorBefore, 'Replayed event must carry monotonic id');
    const replayedPayload = replayedOrderEv.data as { id: string; branchId: string };
    assert.equal(replayedPayload.id, orderA.id);
    assert.equal(replayedPayload.branchId, branchAId);

    // Give stream a short moment to ensure Branch B's order is NOT leaked
    await new Promise((r) => setTimeout(r, 120));
    const leakedB = stream.events.find(
      (e) => e.event === 'order:created' && (e.data as { id?: string })?.id === orderB.id,
    );
    assert.equal(leakedB, undefined, 'BRANCH_MANAGER must NEVER receive events from unassigned branches');

    // Now SUPER_ADMIN deactivates BRANCH_MANAGER -> SSE stream MUST immediately emit session_revoked and close
    const deactivateRes = await fetch(`${baseUrl}/api/v1/admin/team/users/${managerUserId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${superAdminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ active: false }),
    });
    assert.equal(deactivateRes.status, 200);
    const deactivateBody = (await deactivateRes.json()) as { revokedStreams: number };
    assert.ok(deactivateBody.revokedStreams >= 1, 'Expected at least 1 SSE stream revoked');

    const revokedEv = await stream.waitForEvent('session_revoked');
    assert.equal((revokedEv.data as { reason?: string }).reason, 'account_deactivated');
    await stream.waitForClose();
  } finally {
    stream.close();
  }

  // Verify resync_required when replay window is exceeded
  const windowReplay = await getOutboxReplayEvents(db, {
    visibility: 'admin',
    afterSeq: 0,
    role: 'SUPER_ADMIN',
    branchIds: [],
    maxReplayWindow: 1,
  });
  assert.equal(windowReplay.resyncRequired, true);
  if (windowReplay.resyncRequired) {
    assert.equal(windowReplay.reason, 'window_exceeded');
  }

  // Verify public SSE cursor replay with Last-Event-ID
  const pubBefore = await getOutboxStats(db);
  await appendOutboxEvent(db, {
    eventType: 'storefront:updated',
    aggregateType: 'storefront',
    aggregateId: 'storefront_config',
    visibility: 'public',
    payload: { marker: 'ch04-public-replay' },
  });
  const pubStream = connectSseStream(
    `${baseUrl}/api/v1/public/events?lastEventId=${pubBefore.latestSeq}`,
  );
  try {
    await pubStream.waitForEvent('connected');
    const pubEv = await pubStream.waitForEvent('storefront:updated');
    assert.equal((pubEv.data as { marker?: string }).marker, 'ch04-public-replay');
    assert.ok(pubEv.id && Number(pubEv.id) > pubBefore.latestSeq);
  } finally {
    pubStream.close();
  }
});

test('Admin Worker Ops API enforces SUPER_ADMIN RBAC, persists config, and runs ops.backup_verify', async () => {
  // 401 unauthenticated
  const unauthRes = await fetch(`${baseUrl}/api/v1/admin/ops/worker`);
  assert.equal(unauthRes.status, 401);

  // 403 OWNER forbidden
  const ownerRes = await fetch(`${baseUrl}/api/v1/admin/ops/worker`, {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(ownerRes.status, 403);

  // 200 SUPER_ADMIN snapshot
  const saRes = await fetch(`${baseUrl}/api/v1/admin/ops/worker`, {
    headers: { Authorization: `Bearer ${superAdminToken}` },
  });
  assert.equal(saRes.status, 200);
  const snapshot = (await saRes.json()) as {
    worker: { workerId: string };
    config: { concurrency: number };
    outboxStats: { totalEvents: number; latestSeq: number };
  };
  assert.ok(snapshot.worker.workerId.length > 0);
  assert.ok(snapshot.outboxStats.totalEvents >= 1);

  // PUT config persistence
  const cfgRes = await fetch(`${baseUrl}/api/v1/admin/ops/worker/config`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${superAdminToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      concurrency: 4,
      leaseDurationSec: 90,
      schedules: { backupVerifyMin: 180 },
    }),
  });
  assert.equal(cfgRes.status, 200);
  const cfgBody = (await cfgRes.json()) as {
    config: { concurrency: number; leaseDurationSec: number; schedules: { backupVerifyMin: number } };
  };
  assert.equal(cfgBody.config.concurrency, 4);
  assert.equal(cfgBody.config.leaseDurationSec, 90);
  assert.equal(cfgBody.config.schedules.backupVerifyMin, 180);

  // Enqueue real ops.backup_verify maintenance job and execute it via WorkerRunner
  const enqRes = await fetch(`${baseUrl}/api/v1/admin/ops/worker/jobs`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${superAdminToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ jobType: 'ops.backup_verify', priority: 95 }),
  });
  assert.equal(enqRes.status, 201);
  const enqBody = (await enqRes.json()) as { job: { id: string; jobType: string } };

  const worker = new WorkerRunner({
    workerId: 'worker-ops-verify',
    dbProvider: async () => db,
    enablePeriodicScheduler: false,
  });
  await worker.tickOnce(db);

  const completed = await getJobById(db, enqBody.job.id);
  assert.equal(completed?.status, 'completed');
  assert.equal((completed?.result as { ok?: boolean } | null)?.ok, true);
});
