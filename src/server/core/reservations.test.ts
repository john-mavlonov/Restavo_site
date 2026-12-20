import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../app.ts';
import { closeDb, initDb, listBranches, listCustomers, replaceBranches } from '../db.ts';
import type {
  AdminReservationsOverviewResponse,
  BranchTableRecord,
  PublicReservationAvailabilityResponse,
  PublicReservationSummary,
  TableReservationRecord,
} from '../../types/domain.ts';

test('Chapter 25 (ARC-180..ARC-184): Table Reservations, Best-Fit Allocation, Atomic Conflict Checks, Constant-Time Cancel & Branch RBAC', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch25-'));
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

  // Ensure two open branches with predictable schedule
  const branches = await listBranches(db);
  assert.ok(branches.length >= 2, 'Expected at least 2 seeded branches');
  const branchA = {
    ...branches[0],
    status: 'open' as const,
    openTime: '11:00',
    closeTime: '22:00',
  };
  const branchB = {
    ...branches[1],
    status: 'open' as const,
    openTime: '11:00',
    closeTime: '22:00',
  };
  await replaceBranches(db, [branchA, branchB, ...branches.slice(2)]);

  // Use an existing seeded customer to verify automatic Guest Cabinet Inbox notifications
  const customers = await listCustomers(db);
  assert.ok(customers.length >= 1, 'Expected at least 1 seeded customer');
  const seededGuest = customers[0];
  const guestCustomerId = seededGuest.id;
  const guestName1 = seededGuest.name;
  const guestPhone1 = seededGuest.phone;

  const { app } = createApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  // Bootstrap Super Admin
  const setupRes = await fetch(`${baseUrl}/api/v1/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Super Admin Ch25',
      email: 'admin-ch25@restavo.local',
      password: 'Ch25StrongPassword!99',
    }),
  });
  assert.equal(setupRes.status, 201);
  const { token: adminToken } = (await setupRes.json()) as { token: string };
  const adminHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${adminToken}`,
  };

  // Create Branch Manager scoped strictly to branchA
  const mgrCreateRes = await fetch(`${baseUrl}/api/v1/admin/team/users`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      name: 'Хостес Филиала А',
      email: 'mgr-a-ch25@restavo.local',
      password: 'BranchMgrPassword!25',
      role: 'BRANCH_MANAGER',
      branchIds: [branchA.id],
    }),
  });
  assert.equal(mgrCreateRes.status, 201);

  const mgrLoginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'mgr-a-ch25@restavo.local',
      password: 'BranchMgrPassword!25',
    }),
  });
  assert.equal(mgrLoginRes.status, 200);
  const { token: mgrToken } = (await mgrLoginRes.json()) as { token: string };
  const mgrHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${mgrToken}`,
  };

  // Create two active tables in branchA: T1 (2 seats, Окно) and T2 (4 seats, Терраса)
  const createT1 = await fetch(`${baseUrl}/api/v1/admin/tables`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      branchId: branchA.id,
      tableNumber: '1',
      zoneName: 'У окна',
      seats: 2,
    }),
  });
  assert.equal(createT1.status, 201);
  const { table: table1 } = (await createT1.json()) as { table: BranchTableRecord };

  const createT2 = await fetch(`${baseUrl}/api/v1/admin/tables`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      branchId: branchA.id,
      tableNumber: '2',
      zoneName: 'Терраса',
      seats: 4,
    }),
  });
  assert.equal(createT2.status, 201);
  const { table: table2 } = (await createT2.json()) as { table: BranchTableRecord };

  const targetDate = '2026-12-20';

  // 1. Check availability for 2 guests -> both T1 and T2 fit
  const availRes1 = await fetch(
    `${baseUrl}/api/v1/public/reservations/availability?branchId=${encodeURIComponent(branchA.id)}&date=${targetDate}&partySize=2&durationMinutes=120`,
  );
  assert.equal(availRes1.status, 200);
  const avail1 = (await availRes1.json()) as PublicReservationAvailabilityResponse;
  assert.equal(avail1.totalMatchingTables, 2);
  const slot1900 = avail1.slots.find((s) => s.time === '19:00');
  assert.ok(slot1900 && slot1900.available && slot1900.freeTablesCount === 2);

  // 2. Public booking for 2 guests at 19:00 -> best-fit auto-assigns T1 (2 seats, NOT 4-seat T2!)
  const pubBook1Res = await fetch(`${baseUrl}/api/v1/public/reservations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      branchId: branchA.id,
      guestName: guestName1,
      guestPhone: guestPhone1,
      partySize: 2,
      reservationDate: targetDate,
      startTime: '19:00',
      durationMinutes: 120,
      comment: 'Стол у окна',
    }),
  });
  assert.equal(pubBook1Res.status, 201);
  const { reservation: pubSummary1 } = (await pubBook1Res.json()) as {
    reservation: PublicReservationSummary;
  };
  assert.match(pubSummary1.confirmationCode, /^RSV-[A-F0-9]{6}$/);
  assert.equal(pubSummary1.tableNumber, '1');
  assert.equal(pubSummary1.status, 'pending');
  // Ensure PII/internal fields are NOT leaked on public summary
  assert.equal('guestPhone' in pubSummary1, false);
  assert.equal('staffNote' in pubSummary1, false);

  // 3. Public booking for 4 guests at 19:30 (overlaps 19:00..21:00) -> auto-assigns T2 (4 seats)
  const pubBook2Res = await fetch(`${baseUrl}/api/v1/public/reservations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      branchId: branchA.id,
      guestName: 'Иван Петров',
      guestPhone: '+7 911 222 98 76',
      partySize: 4,
      reservationDate: targetDate,
      startTime: '19:30',
      durationMinutes: 120,
    }),
  });
  assert.equal(pubBook2Res.status, 201);
  const { reservation: pubSummary2 } = (await pubBook2Res.json()) as {
    reservation: PublicReservationSummary;
  };
  assert.equal(pubSummary2.tableNumber, '2');

  // 4. Third overlapping booking for 4 guests at 20:00 -> 409 NO_AVAILABLE_TABLE (T2 is busy 19:30..21:30, T1 has only 2 seats)
  const pubBookConflict = await fetch(`${baseUrl}/api/v1/public/reservations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      branchId: branchA.id,
      guestName: 'Ольга Смирнова',
      guestPhone: '+7 921 333 44 55',
      partySize: 4,
      reservationDate: targetDate,
      startTime: '20:00',
      durationMinutes: 90,
    }),
  });
  assert.equal(pubBookConflict.status, 409);
  const conflictErr = (await pubBookConflict.json()) as { error: { code: string } };
  assert.equal(conflictErr.error.code, 'NO_AVAILABLE_TABLE');

  // 5. Public lookup & cancel enforce constant-time phoneLast4 verification
  const badLookup = await fetch(
    `${baseUrl}/api/v1/public/reservations/${encodeURIComponent(pubSummary2.confirmationCode)}?phoneLast4=0000`,
  );
  assert.equal(badLookup.status, 403);

  const goodLookup = await fetch(
    `${baseUrl}/api/v1/public/reservations/${encodeURIComponent(pubSummary2.confirmationCode)}?phoneLast4=9876`,
  );
  assert.equal(goodLookup.status, 200);
  const { reservation: lookedUp } = (await goodLookup.json()) as {
    reservation: PublicReservationSummary;
  };
  assert.equal(lookedUp.confirmationCode, pubSummary2.confirmationCode);

  const badCancel = await fetch(
    `${baseUrl}/api/v1/public/reservations/${encodeURIComponent(pubSummary2.confirmationCode)}/cancel`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phoneLast4: '1111' }),
    },
  );
  assert.equal(badCancel.status, 403);

  const goodCancel = await fetch(
    `${baseUrl}/api/v1/public/reservations/${encodeURIComponent(pubSummary2.confirmationCode)}/cancel`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phoneLast4: '9876' }),
    },
  );
  assert.equal(goodCancel.status, 200);
  const { reservation: cancelledRes } = (await goodCancel.json()) as {
    reservation: PublicReservationSummary;
  };
  assert.equal(cancelledRes.status, 'cancelled');

  // Cancelling T2 frees the 20:00 4-guest slot!
  const retryBook = await fetch(`${baseUrl}/api/v1/public/reservations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      branchId: branchA.id,
      guestName: 'Ольга Смирнова',
      guestPhone: '+7 921 333 44 55',
      partySize: 4,
      reservationDate: targetDate,
      startTime: '20:00',
      durationMinutes: 90,
    }),
  });
  assert.equal(retryBook.status, 201);

  // 6. Admin Hostess Desk: list overview, confirm pending reservation -> inbox notification, test PATCH conflict
  const listAdminRes = await fetch(
    `${baseUrl}/api/v1/admin/reservations?branchId=${encodeURIComponent(branchA.id)}&date=${targetDate}`,
    { headers: adminHeaders },
  );
  assert.equal(listAdminRes.status, 200);
  const overview = (await listAdminRes.json()) as AdminReservationsOverviewResponse;
  assert.equal(overview.kpis.totalCount, 3);
  assert.equal(overview.kpis.pendingCount, 2);
  assert.equal(overview.kpis.totalActiveTables, 2);
  assert.equal(overview.kpis.occupancyPercent, 100);

  const mariaRec = overview.reservations.find(
    (r) => r.confirmationCode === pubSummary1.confirmationCode,
  )!;
  const olgaRec = overview.reservations.find((r) => r.guestName === 'Ольга Смирнова')!;
  assert.ok(mariaRec && olgaRec);

  // Confirm Maria's reservation -> should write confirmation notification into cabinet_notifications
  const confirmRes = await fetch(`${baseUrl}/api/v1/admin/reservations/${encodeURIComponent(mariaRec.id)}`, {
    method: 'PATCH',
    headers: mgrHeaders, // Branch manager of branchA IS allowed
    body: JSON.stringify({ status: 'confirmed' }),
  });
  assert.equal(confirmRes.status, 200);
  const { reservation: confirmedMaria } = (await confirmRes.json()) as {
    reservation: TableReservationRecord;
  };
  assert.equal(confirmedMaria.status, 'confirmed');

  const inboxRow = await db.queryOne<{ title: string }>(
    `SELECT title FROM cabinet_notifications WHERE customer_id = $1 ORDER BY created_at_ms DESC LIMIT 1`,
    [guestCustomerId],
  );
  assert.ok(inboxRow && inboxRow.title.includes('подтверждена'));

  // Attempt to reassign Olga (20:00..21:30) onto Table 1 where Maria sits (19:00..21:00) -> 409 TABLE_TIME_CONFLICT
  const conflictPatch = await fetch(
    `${baseUrl}/api/v1/admin/reservations/${encodeURIComponent(olgaRec.id)}`,
    {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ tableId: table1.id }),
    },
  );
  assert.equal(conflictPatch.status, 409);
  const patchErr = (await conflictPatch.json()) as { error: { code: string } };
  assert.equal(patchErr.error.code, 'TABLE_TIME_CONFLICT');

  // Seat and complete Maria's visit
  const seatRes = await fetch(`${baseUrl}/api/v1/admin/reservations/${encodeURIComponent(mariaRec.id)}`, {
    method: 'PATCH',
    headers: mgrHeaders,
    body: JSON.stringify({ status: 'seated' }),
  });
  assert.equal(seatRes.status, 200);

  const completeRes = await fetch(`${baseUrl}/api/v1/admin/reservations/${encodeURIComponent(mariaRec.id)}`, {
    method: 'PATCH',
    headers: mgrHeaders,
    body: JSON.stringify({ status: 'completed' }),
  });
  assert.equal(completeRes.status, 200);

  // 7. Strict Branch-Scoped RBAC: branchA manager cannot read, create, or patch branchB reservations
  const createBRes = await fetch(`${baseUrl}/api/v1/admin/reservations`, {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      branchId: branchB.id,
      guestName: 'Дмитрий ФилиалБ',
      guestPhone: '+7 999 000 11 22',
      partySize: 3,
      reservationDate: targetDate,
      startTime: '18:00',
      durationMinutes: 120,
      source: 'phone',
    }),
  });
  assert.equal(createBRes.status, 201);
  const { reservation: recB } = (await createBRes.json()) as {
    reservation: TableReservationRecord;
  };

  const mgrListB = await fetch(
    `${baseUrl}/api/v1/admin/reservations?branchId=${encodeURIComponent(branchB.id)}&date=${targetDate}`,
    { headers: mgrHeaders },
  );
  assert.equal(mgrListB.status, 403);

  const mgrCreateB = await fetch(`${baseUrl}/api/v1/admin/reservations`, {
    method: 'POST',
    headers: mgrHeaders,
    body: JSON.stringify({
      branchId: branchB.id,
      guestName: 'Попытка Вторжения',
      guestPhone: '+7 999 000 33 44',
      partySize: 2,
      reservationDate: targetDate,
      startTime: '17:00',
    }),
  });
  assert.equal(mgrCreateB.status, 403);

  const mgrPatchB = await fetch(`${baseUrl}/api/v1/admin/reservations/${encodeURIComponent(recB.id)}`, {
    method: 'PATCH',
    headers: mgrHeaders,
    body: JSON.stringify({ status: 'cancelled' }),
  });
  assert.equal(mgrPatchB.status, 403);

  // Ensure table2 was referenced in test (avoid unused var lint)
  assert.ok(table2.id);
});
