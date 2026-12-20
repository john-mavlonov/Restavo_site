/**
 * Chapter 25 (ARC-180..ARC-184):
 * Table Reservations, Real-Time Slot Availability, Best-Fit Table Allocation,
 * Atomic Conflict Prevention & Hostess Desk Engine.
 */

import crypto from 'node:crypto';
import type {
  AdminReservationsOverviewResponse,
  PublicReservationAvailabilityResponse,
  PublicReservationSummary,
  ReservationSlotAvailability,
  TableReservationRecord,
  TableReservationSource,
  TableReservationStatus,
} from '../../types/domain.ts';
import type { PgDatabase, PgQueryExecutor } from '../pg/client.ts';
import { getBranchById, insertAppLog, listBranches } from '../db.ts';
import { insertCabinetNotification } from './communicationsEngine.ts';

const ACTIVE_STATUSES: readonly TableReservationStatus[] = ['pending', 'confirmed', 'seated'];
const TERMINAL_STATUSES: readonly TableReservationStatus[] = ['completed', 'cancelled', 'no_show'];

function formatRuDateTime(date = new Date()): string {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}.${yyyy} ${hh}:${min}`;
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function normalizePhoneDigits(raw: string): string {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (digits.length === 11 && digits.startsWith('8')) {
    return `7${digits.slice(1)}`;
  }
  return digits;
}

export function verifyPhoneLast4ConstantTime(guestPhone: string, providedLast4: string): boolean {
  const digits = normalizePhoneDigits(guestPhone);
  const candidate = String(providedLast4 || '').replace(/\D+/g, '');
  if (digits.length < 4 || candidate.length !== 4) return false;
  const expectedBuf = Buffer.from(digits.slice(-4), 'utf8');
  const actualBuf = Buffer.from(candidate, 'utf8');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export function parseReservationWindow(
  reservationDate: string,
  startTime: string,
  durationMinutes: number,
): { startAtMs: number; endAtMs: number } | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(reservationDate.trim());
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(startTime.trim());
  if (!dateMatch || !timeMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);

  const startMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const check = new Date(startMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  const safeDuration = Math.max(30, Math.min(360, Math.round(durationMinutes)));
  return {
    startAtMs: startMs,
    endAtMs: startMs + safeDuration * 60_000,
  };
}

function parseHmToMinutes(raw: string | undefined, fallbackMinutes: number): number {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(raw ?? '').trim());
  if (!m) return fallbackMinutes;
  return Number(m[1]) * 60 + Number(m[2]);
}

function formatMinutesAsHm(totalMinutes: number): string {
  const clamped = ((totalMinutes % 1440) + 1440) % 1440;
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function generateConfirmationCode(): string {
  return `RSV-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function mapReservationRow(
  r: Record<string, unknown>,
  branchNameMap: Map<string, string>,
): TableReservationRecord {
  const branchId = String(r.branch_id);
  return {
    id: String(r.id),
    confirmationCode: String(r.confirmation_code),
    branchId,
    branchName: branchNameMap.get(branchId),
    tableId: r.table_id ? String(r.table_id) : null,
    tableNumber: String(r.table_number ?? ''),
    zoneName: String(r.zone_name ?? ''),
    customerId: r.customer_id ? String(r.customer_id) : null,
    guestName: String(r.guest_name ?? ''),
    guestPhone: String(r.guest_phone ?? ''),
    partySize: Number(r.party_size ?? 2),
    reservationDate: String(r.reservation_date ?? ''),
    startTime: String(r.start_time ?? ''),
    durationMinutes: Number(r.duration_minutes ?? 120),
    startAtMs: Number(r.start_at_ms ?? 0),
    endAtMs: Number(r.end_at_ms ?? 0),
    status: String(r.status ?? 'pending') as TableReservationStatus,
    source: String(r.source ?? 'storefront') as TableReservationSource,
    comment: String(r.comment ?? ''),
    staffNote: String(r.staff_note ?? ''),
    handledBy: String(r.handled_by ?? ''),
    createdAt: String(r.created_at ?? ''),
    createdAtMs: Number(r.created_at_ms ?? 0),
    updatedAt: String(r.updated_at ?? ''),
  };
}

function buildPublicSummary(
  rec: TableReservationRecord,
  branchName: string,
  branchAddress: string,
): PublicReservationSummary {
  return {
    confirmationCode: rec.confirmationCode,
    branchId: rec.branchId,
    branchName,
    branchAddress,
    tableNumber: rec.tableNumber,
    zoneName: rec.zoneName,
    guestName: rec.guestName,
    partySize: rec.partySize,
    reservationDate: rec.reservationDate,
    startTime: rec.startTime,
    durationMinutes: rec.durationMinutes,
    status: rec.status,
    comment: rec.comment,
  };
}

async function resolveCustomerIdByPhone(
  tx: PgQueryExecutor,
  phone: string,
): Promise<string | null> {
  const normalized = normalizePhoneDigits(phone);
  if (normalized.length < 7) return null;
  const rows = await tx.query<{ id: string; phone: string }>(
    'SELECT id, phone FROM customers',
  );
  for (const row of rows.rows) {
    if (normalizePhoneDigits(row.phone) === normalized) {
      return String(row.id);
    }
  }
  return null;
}

type ActiveTableRow = {
  id: string;
  table_number: string;
  zone_name: string;
  seats: number;
};

async function listActiveBranchTables(
  tx: PgQueryExecutor,
  branchId: string,
): Promise<ActiveTableRow[]> {
  const res = await tx.query<ActiveTableRow>(
    `SELECT id, table_number, zone_name, seats
     FROM branch_tables
     WHERE branch_id = $1 AND active = TRUE
     ORDER BY seats ASC, table_number ASC`,
    [branchId],
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    table_number: String(r.table_number),
    zone_name: String(r.zone_name ?? 'Основной зал'),
    seats: Number(r.seats ?? 4),
  }));
}

export async function checkTableAvailability(
  db: PgDatabase,
  input: {
    branchId: string;
    date: string;
    partySize: number;
    durationMinutes?: number;
  },
): Promise<PublicReservationAvailabilityResponse | null> {
  const branch = await getBranchById(db, input.branchId);
  if (!branch) return null;

  const partySize = Math.max(1, Math.min(40, Math.round(input.partySize || 2)));
  const durationMinutes = Math.max(30, Math.min(360, Math.round(input.durationMinutes || 120)));

  const dayStartWindow = parseReservationWindow(input.date, '00:00', 60);
  if (!dayStartWindow) return null;
  const dayStartMs = dayStartWindow.startAtMs;
  const dayEndMs = dayStartMs + 24 * 60 * 60_000;

  const openMin = parseHmToMinutes(branch.openTime, 11 * 60);
  let closeMin = parseHmToMinutes(branch.closeTime, 22 * 60);
  if (closeMin <= openMin) {
    closeMin = Math.min(23 * 60 + 30, closeMin + 24 * 60);
  }
  const lastSlotMin = Math.max(openMin, Math.min(23 * 60 + 30, closeMin - 60));

  const allActiveTables = await listActiveBranchTables(db, branch.id);
  const hasConfiguredTables = allActiveTables.length > 0;
  const fittingTables = allActiveTables.filter((t) => t.seats >= partySize);

  const busyRes = await db.query<{
    table_id: string | null;
    start_at_ms: string | number;
    end_at_ms: string | number;
  }>(
    `SELECT table_id, start_at_ms, end_at_ms
     FROM table_reservations
     WHERE branch_id = $1
       AND status IN ('pending', 'confirmed', 'seated')
       AND start_at_ms < $2
       AND end_at_ms > $3`,
    [branch.id, dayEndMs + durationMinutes * 60_000, dayStartMs],
  );

  const existingWindows = busyRes.rows.map((r) => ({
    tableId: r.table_id ? String(r.table_id) : null,
    startAtMs: Number(r.start_at_ms),
    endAtMs: Number(r.end_at_ms),
  }));

  const slots: ReservationSlotAvailability[] = [];
  for (let mins = openMin; mins <= lastSlotMin; mins += 30) {
    if (mins >= 24 * 60) break;
    const timeStr = formatMinutesAsHm(mins);
    const win = parseReservationWindow(input.date, timeStr, durationMinutes);
    if (!win) continue;

    if (!hasConfiguredTables) {
      slots.push({
        time: timeStr,
        available: true,
        freeTablesCount: 1,
        matchingZones: ['Основной зал'],
      });
      continue;
    }

    const busyTableIds = new Set<string>();
    for (const ex of existingWindows) {
      if (ex.tableId && ex.startAtMs < win.endAtMs && ex.endAtMs > win.startAtMs) {
        busyTableIds.add(ex.tableId);
      }
    }

    const freeTables = fittingTables.filter((t) => !busyTableIds.has(t.id));
    const zoneSet = new Set<string>();
    for (const t of freeTables) {
      if (t.zone_name) zoneSet.add(t.zone_name);
    }

    slots.push({
      time: timeStr,
      available: freeTables.length > 0,
      freeTablesCount: freeTables.length,
      matchingZones: Array.from(zoneSet),
    });
  }

  return {
    branchId: branch.id,
    branchName: branch.name,
    date: input.date,
    partySize,
    durationMinutes,
    totalMatchingTables: fittingTables.length,
    slots,
  };
}

export type CreateReservationOutcome =
  | { ok: true; reservation: TableReservationRecord; summary: PublicReservationSummary }
  | { ok: false; status: number; code: string; message: string };

export async function createReservation(
  db: PgDatabase,
  input: {
    branchId: string;
    guestName: string;
    guestPhone: string;
    partySize: number;
    reservationDate: string;
    startTime: string;
    durationMinutes?: number;
    zonePreference?: string;
    comment?: string;
  },
  options: {
    source: TableReservationSource;
    initialStatus: TableReservationStatus;
    explicitTableId?: string | null;
    staffNote?: string;
    actorName: string;
  },
): Promise<CreateReservationOutcome> {
  const branch = await getBranchById(db, input.branchId);
  if (!branch) {
    return {
      ok: false,
      status: 404,
      code: 'BRANCH_NOT_FOUND',
      message: 'Выбранный филиал не найден.',
    };
  }

  const durationMinutes = Math.max(30, Math.min(360, Math.round(input.durationMinutes ?? 120)));
  const win = parseReservationWindow(input.reservationDate, input.startTime, durationMinutes);
  if (!win) {
    return {
      ok: false,
      status: 422,
      code: 'INVALID_RESERVATION_DATE',
      message: 'Указана некорректная дата или время бронирования.',
    };
  }

  const phoneDigits = normalizePhoneDigits(input.guestPhone);
  if (phoneDigits.length < 7) {
    return {
      ok: false,
      status: 422,
      code: 'INVALID_PHONE',
      message: 'Укажите корректный номер телефона (минимум 7 цифр).',
    };
  }

  return db.transaction(async (tx) => {
    const activeTables = await listActiveBranchTables(tx, branch.id);
    const hasConfiguredTables = activeTables.length > 0;

    let assignedTable: ActiveTableRow | null = null;
    let zoneName = (input.zonePreference ?? '').trim() || 'Основной зал';

    if (options.explicitTableId) {
      const target = activeTables.find((t) => t.id === options.explicitTableId);
      if (!target) {
        return {
          ok: false,
          status: 404,
          code: 'TABLE_NOT_FOUND',
          message: 'Указанный стол не найден или отключён в этом филиале.',
        };
      }
      if (ACTIVE_STATUSES.includes(options.initialStatus)) {
        const conflict = await tx.queryOne<{ id: string; confirmation_code: string }>(
          `SELECT id, confirmation_code
           FROM table_reservations
           WHERE table_id = $1
             AND status IN ('pending', 'confirmed', 'seated')
             AND start_at_ms < $2
             AND end_at_ms > $3
           LIMIT 1`,
          [target.id, win.endAtMs, win.startAtMs],
        );
        if (conflict) {
          return {
            ok: false,
            status: 409,
            code: 'TABLE_TIME_CONFLICT',
            message: `Стол №${target.table_number} уже занят в выбранный интервал (бронь ${conflict.confirmation_code}).`,
          };
        }
      }
      assignedTable = target;
      zoneName = target.zone_name;
    } else if (hasConfiguredTables && ACTIVE_STATUSES.includes(options.initialStatus)) {
      const fittingTables = activeTables.filter((t) => t.seats >= input.partySize);
      if (fittingTables.length === 0) {
        return {
          ok: false,
          status: 409,
          code: 'NO_AVAILABLE_TABLE',
          message: `В филиале нет столов вместимостью на ${input.partySize} гостей. Свяжитесь с хостес для банкетной рассадки.`,
        };
      }

      const busyRes = await tx.query<{ table_id: string }>(
        `SELECT DISTINCT table_id
         FROM table_reservations
         WHERE branch_id = $1
           AND table_id IS NOT NULL
           AND status IN ('pending', 'confirmed', 'seated')
           AND start_at_ms < $2
           AND end_at_ms > $3`,
        [branch.id, win.endAtMs, win.startAtMs],
      );
      const busyIds = new Set(busyRes.rows.map((r) => String(r.table_id)));
      const freeTables = fittingTables.filter((t) => !busyIds.has(t.id));

      if (freeTables.length === 0) {
        return {
          ok: false,
          status: 409,
          code: 'NO_AVAILABLE_TABLE',
          message: 'На выбранное время все подходящие столы уже забронированы. Выберите другой слот.',
        };
      }

      const zonePref = (input.zonePreference ?? '').trim().toLowerCase();
      const zoneMatched = zonePref
        ? freeTables.filter((t) => t.zone_name.toLowerCase().includes(zonePref))
        : [];
      const pool = zoneMatched.length > 0 ? zoneMatched : freeTables;
      // Best-fit: smallest seats first (already sorted by seats ASC, table_number ASC)
      assignedTable = pool[0];
      zoneName = assignedTable.zone_name;
    }

    const customerId = await resolveCustomerIdByPhone(tx, input.guestPhone);
    const id = `rsv-${crypto.randomUUID().slice(0, 12)}`;
    const nowMs = Date.now();
    const nowStr = formatRuDateTime(new Date(nowMs));

    let confirmationCode = generateConfirmationCode();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const dup = await tx.queryOne<{ id: string }>(
        'SELECT id FROM table_reservations WHERE confirmation_code = $1',
        [confirmationCode],
      );
      if (!dup) break;
      confirmationCode = generateConfirmationCode();
    }

    await tx.query(
      `INSERT INTO table_reservations (
         id, confirmation_code, branch_id, table_id, table_number, zone_name,
         customer_id, guest_name, guest_phone, party_size,
         reservation_date, start_time, duration_minutes, start_at_ms, end_at_ms,
         status, source, comment, staff_note, handled_by,
         created_at, created_at_ms, updated_at
       ) VALUES (
         $1,$2,$3,$4,$5,$6,
         $7,$8,$9,$10,
         $11,$12,$13,$14,$15,
         $16,$17,$18,$19,$20,
         $21,$22,$23
       )`,
      [
        id,
        confirmationCode,
        branch.id,
        assignedTable ? assignedTable.id : null,
        assignedTable ? assignedTable.table_number : '',
        zoneName,
        customerId,
        input.guestName.trim(),
        input.guestPhone.trim(),
        input.partySize,
        input.reservationDate,
        input.startTime,
        durationMinutes,
        win.startAtMs,
        win.endAtMs,
        options.initialStatus,
        options.source,
        (input.comment ?? '').trim(),
        (options.staffNote ?? '').trim(),
        options.source === 'storefront' ? '' : options.actorName,
        nowStr,
        nowMs,
        nowStr,
      ],
    );

    if (customerId) {
      const tableDesc = assignedTable
        ? `Стол №${assignedTable.table_number} (${assignedTable.zone_name})`
        : zoneName;
      const title =
        options.initialStatus === 'confirmed'
          ? `Бронь ${confirmationCode} подтверждена`
          : `Заявка на бронь ${confirmationCode} принята`;
      await insertCabinetNotification(tx, {
        customerId,
        category: 'operational',
        title,
        body: `${branch.name}: ${input.reservationDate} в ${input.startTime} на ${input.partySize} гостей. ${tableDesc}.`,
      });
    }

    await insertAppLog(
      tx,
      'AUDIT',
      'Reservations',
      `${options.actorName} создал бронь ${confirmationCode} (${branch.name}, ${input.reservationDate} ${input.startTime}, ${input.partySize} гост., стол ${assignedTable ? `№${assignedTable.table_number}` : 'не назначен'})`,
    );

    const row = await tx.queryOne<Record<string, unknown>>(
      'SELECT * FROM table_reservations WHERE id = $1',
      [id],
    );
    const branchMap = new Map([[branch.id, branch.name]]);
    const reservation = mapReservationRow(row!, branchMap);
    const summary = buildPublicSummary(reservation, branch.name, branch.address);

    return { ok: true, reservation, summary };
  });
}

export type PublicReservationLookupOutcome =
  | { ok: true; reservation: PublicReservationSummary }
  | { ok: false; status: number; code: string; message: string };

export async function getPublicReservationByCode(
  db: PgDatabase,
  code: string,
  phoneLast4: string,
): Promise<PublicReservationLookupOutcome> {
  const normalizedCode = code.trim().toUpperCase();
  if (!normalizedCode) {
    return {
      ok: false,
      status: 404,
      code: 'RESERVATION_NOT_FOUND',
      message: 'Бронь с таким кодом не найдена.',
    };
  }

  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM table_reservations WHERE UPPER(confirmation_code) = $1',
    [normalizedCode],
  );
  if (!row) {
    return {
      ok: false,
      status: 404,
      code: 'RESERVATION_NOT_FOUND',
      message: 'Бронь с таким кодом не найдена.',
    };
  }

  if (!verifyPhoneLast4ConstantTime(String(row.guest_phone ?? ''), phoneLast4)) {
    return {
      ok: false,
      status: 403,
      code: 'RESERVATION_PHONE_MISMATCH',
      message: 'Последние 4 цифры телефона не совпадают с данными брони.',
    };
  }

  const branch = await getBranchById(db, String(row.branch_id));
  const branchName = branch?.name ?? 'Ресторан';
  const branchAddress = branch?.address ?? '';
  const rec = mapReservationRow(row, new Map([[String(row.branch_id), branchName]]));
  return {
    ok: true,
    reservation: buildPublicSummary(rec, branchName, branchAddress),
  };
}

export async function cancelPublicReservation(
  db: PgDatabase,
  code: string,
  phoneLast4: string,
): Promise<PublicReservationLookupOutcome> {
  const normalizedCode = code.trim().toUpperCase();
  return db.transaction(async (tx) => {
    const row = await tx.queryOne<Record<string, unknown>>(
      'SELECT * FROM table_reservations WHERE UPPER(confirmation_code) = $1',
      [normalizedCode],
    );
    if (!row) {
      return {
        ok: false,
        status: 404,
        code: 'RESERVATION_NOT_FOUND',
        message: 'Бронь с таким кодом не найдена.',
      };
    }

    if (!verifyPhoneLast4ConstantTime(String(row.guest_phone ?? ''), phoneLast4)) {
      return {
        ok: false,
        status: 403,
        code: 'RESERVATION_PHONE_MISMATCH',
        message: 'Последние 4 цифры телефона не совпадают с данными брони.',
      };
    }

    const currentStatus = String(row.status) as TableReservationStatus;
    if (TERMINAL_STATUSES.includes(currentStatus)) {
      return {
        ok: false,
        status: 409,
        code: 'RESERVATION_CANNOT_CANCEL',
        message: 'Эту бронь уже нельзя отменить.',
      };
    }

    const updatedAt = formatRuDateTime();
    await tx.query(
      `UPDATE table_reservations
       SET status = 'cancelled', updated_at = $2
       WHERE id = $1`,
      [String(row.id), updatedAt],
    );

    const branch = await getBranchById(tx, String(row.branch_id));
    const branchName = branch?.name ?? 'Ресторан';
    const branchAddress = branch?.address ?? '';

    if (row.customer_id) {
      await insertCabinetNotification(tx, {
        customerId: String(row.customer_id),
        category: 'operational',
        title: `Бронь ${String(row.confirmation_code)} отменена`,
        body: `${branchName}: бронирование на ${String(row.reservation_date)} в ${String(row.start_time)} отменено гостем.`,
      });
    }

    await insertAppLog(
      tx,
      'AUDIT',
      'Reservations',
      `Гость отменил бронь ${String(row.confirmation_code)} (${branchName}, ${String(row.reservation_date)} ${String(row.start_time)})`,
    );

    const updatedRow = await tx.queryOne<Record<string, unknown>>(
      'SELECT * FROM table_reservations WHERE id = $1',
      [String(row.id)],
    );
    const rec = mapReservationRow(updatedRow!, new Map([[String(row.branch_id), branchName]]));
    return {
      ok: true,
      reservation: buildPublicSummary(rec, branchName, branchAddress),
    };
  });
}

export async function getReservationById(
  db: PgDatabase,
  id: string,
): Promise<TableReservationRecord | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM table_reservations WHERE id = $1',
    [id],
  );
  if (!row) return null;
  const branch = await getBranchById(db, String(row.branch_id));
  const map = new Map<string, string>();
  if (branch) map.set(branch.id, branch.name);
  return mapReservationRow(row, map);
}

export async function getAdminReservationsOverview(
  db: PgDatabase,
  allowedBranchIds: string[] | null,
  filters: {
    branchId?: string;
    date?: string;
    status?: string;
  },
): Promise<AdminReservationsOverviewResponse> {
  const branches = await listBranches(db);
  const branchNameMap = new Map(branches.map((b) => [b.id, b.name]));

  const targetDate = filters.date && filters.date.trim() ? filters.date.trim() : getTodayIsoDate();

  const whereParts: string[] = [];
  const params: unknown[] = [];

  if (targetDate !== 'all') {
    params.push(targetDate);
    whereParts.push(`reservation_date = $${params.length}`);
  }

  const effectiveBranchFilter =
    filters.branchId && filters.branchId !== 'all' ? filters.branchId : null;

  if (effectiveBranchFilter) {
    params.push(effectiveBranchFilter);
    whereParts.push(`branch_id = $${params.length}`);
  } else if (allowedBranchIds && allowedBranchIds.length > 0) {
    params.push(allowedBranchIds);
    whereParts.push(`branch_id = ANY($${params.length}::text[])`);
  } else if (allowedBranchIds && allowedBranchIds.length === 0) {
    return {
      date: targetDate,
      kpis: {
        totalCount: 0,
        pendingCount: 0,
        confirmedCount: 0,
        seatedCount: 0,
        noShowCount: 0,
        expectedGuests: 0,
        totalActiveTables: 0,
        occupancyPercent: 0,
      },
      reservations: [],
    };
  }

  const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
  const allDayRows = await db.query<Record<string, unknown>>(
    `SELECT * FROM table_reservations
     ${whereSql}
     ORDER BY start_at_ms ASC, created_at_ms ASC`,
    params,
  );

  const allDayReservations = allDayRows.rows.map((r) => mapReservationRow(r, branchNameMap));

  // Count active tables in scope
  const tableParams: unknown[] = [];
  const tableWhere: string[] = ['active = TRUE'];
  if (effectiveBranchFilter) {
    tableParams.push(effectiveBranchFilter);
    tableWhere.push(`branch_id = $${tableParams.length}`);
  } else if (allowedBranchIds && allowedBranchIds.length > 0) {
    tableParams.push(allowedBranchIds);
    tableWhere.push(`branch_id = ANY($${tableParams.length}::text[])`);
  }
  const tablesCountRow = await db.queryOne<{ cnt: string | number }>(
    `SELECT COUNT(*) AS cnt FROM branch_tables WHERE ${tableWhere.join(' AND ')}`,
    tableParams,
  );
  const totalActiveTables = Number(tablesCountRow?.cnt ?? 0);

  let pendingCount = 0;
  let confirmedCount = 0;
  let seatedCount = 0;
  let noShowCount = 0;
  let expectedGuests = 0;
  const activeDistinctTables = new Set<string>();

  for (const r of allDayReservations) {
    if (r.status === 'pending') pendingCount += 1;
    if (r.status === 'confirmed') confirmedCount += 1;
    if (r.status === 'seated') seatedCount += 1;
    if (r.status === 'no_show') noShowCount += 1;
    if (ACTIVE_STATUSES.includes(r.status)) {
      expectedGuests += r.partySize;
      if (r.tableId) activeDistinctTables.add(r.tableId);
    }
  }

  const occupancyPercent =
    totalActiveTables > 0
      ? Math.min(100, Math.round((activeDistinctTables.size / totalActiveTables) * 100))
      : 0;

  const statusFilter = filters.status && filters.status !== 'all' ? filters.status : null;
  const reservations = statusFilter
    ? allDayReservations.filter((r) => r.status === statusFilter)
    : allDayReservations;

  return {
    date: targetDate,
    kpis: {
      totalCount: allDayReservations.length,
      pendingCount,
      confirmedCount,
      seatedCount,
      noShowCount,
      expectedGuests,
      totalActiveTables,
      occupancyPercent,
    },
    reservations,
  };
}

export type UpdateReservationOutcome =
  | { ok: true; reservation: TableReservationRecord }
  | { ok: false; status: number; code: string; message: string };

export async function updateAdminReservation(
  db: PgDatabase,
  id: string,
  patch: {
    status?: TableReservationStatus;
    tableId?: string | null;
    partySize?: number;
    reservationDate?: string;
    startTime?: string;
    durationMinutes?: number;
    comment?: string;
    staffNote?: string;
  },
  actorName: string,
): Promise<UpdateReservationOutcome> {
  return db.transaction(async (tx) => {
    const existingRow = await tx.queryOne<Record<string, unknown>>(
      'SELECT * FROM table_reservations WHERE id = $1',
      [id],
    );
    if (!existingRow) {
      return {
        ok: false,
        status: 404,
        code: 'RESERVATION_NOT_FOUND',
        message: 'Бронирование не найдено.',
      };
    }

    const branchId = String(existingRow.branch_id);
    const branch = await getBranchById(tx, branchId);
    const branchName = branch?.name ?? 'Филиал';

    const nextDate = patch.reservationDate ?? String(existingRow.reservation_date);
    const nextStartTime = patch.startTime ?? String(existingRow.start_time);
    const nextDuration = patch.durationMinutes ?? Number(existingRow.duration_minutes);
    const nextStatus = patch.status ?? (String(existingRow.status) as TableReservationStatus);
    const nextPartySize = patch.partySize ?? Number(existingRow.party_size);
    const nextComment = patch.comment !== undefined ? patch.comment.trim() : String(existingRow.comment ?? '');
    const nextStaffNote =
      patch.staffNote !== undefined ? patch.staffNote.trim() : String(existingRow.staff_note ?? '');

    const win = parseReservationWindow(nextDate, nextStartTime, nextDuration);
    if (!win) {
      return {
        ok: false,
        status: 422,
        code: 'INVALID_RESERVATION_DATE',
        message: 'Некорректная дата или время бронирования.',
      };
    }

    let nextTableId: string | null = existingRow.table_id ? String(existingRow.table_id) : null;
    let nextTableNumber = String(existingRow.table_number ?? '');
    let nextZoneName = String(existingRow.zone_name ?? '');

    if (patch.tableId !== undefined) {
      if (patch.tableId === null) {
        nextTableId = null;
        nextTableNumber = '';
      } else {
        const tbl = await tx.queryOne<ActiveTableRow>(
          `SELECT id, table_number, zone_name, seats
           FROM branch_tables
           WHERE id = $1 AND branch_id = $2`,
          [patch.tableId, branchId],
        );
        if (!tbl) {
          return {
            ok: false,
            status: 404,
            code: 'TABLE_NOT_FOUND',
            message: 'Выбранный стол не найден в этом филиале.',
          };
        }
        nextTableId = String(tbl.id);
        nextTableNumber = String(tbl.table_number);
        nextZoneName = String(tbl.zone_name ?? 'Основной зал');
      }
    }

    if (nextTableId && ACTIVE_STATUSES.includes(nextStatus)) {
      const conflict = await tx.queryOne<{ id: string; confirmation_code: string }>(
        `SELECT id, confirmation_code
         FROM table_reservations
         WHERE table_id = $1
           AND id <> $2
           AND status IN ('pending', 'confirmed', 'seated')
           AND start_at_ms < $3
           AND end_at_ms > $4
         LIMIT 1`,
        [nextTableId, id, win.endAtMs, win.startAtMs],
      );
      if (conflict) {
        return {
          ok: false,
          status: 409,
          code: 'TABLE_TIME_CONFLICT',
          message: `Стол №${nextTableNumber} занят в выбранный интервал бронью ${conflict.confirmation_code}.`,
        };
      }
    }

    const updatedAt = formatRuDateTime();
    await tx.query(
      `UPDATE table_reservations
       SET status = $2,
           table_id = $3,
           table_number = $4,
           zone_name = $5,
           party_size = $6,
           reservation_date = $7,
           start_time = $8,
           duration_minutes = $9,
           start_at_ms = $10,
           end_at_ms = $11,
           comment = $12,
           staff_note = $13,
           handled_by = $14,
           updated_at = $15
       WHERE id = $1`,
      [
        id,
        nextStatus,
        nextTableId,
        nextTableNumber,
        nextZoneName,
        nextPartySize,
        nextDate,
        nextStartTime,
        nextDuration,
        win.startAtMs,
        win.endAtMs,
        nextComment,
        nextStaffNote,
        actorName,
        updatedAt,
      ],
    );

    const prevStatus = String(existingRow.status) as TableReservationStatus;
    const customerId = existingRow.customer_id ? String(existingRow.customer_id) : null;
    const code = String(existingRow.confirmation_code);

    if (customerId && prevStatus !== nextStatus && (nextStatus === 'confirmed' || nextStatus === 'cancelled')) {
      const tableDesc = nextTableNumber ? `Стол №${nextTableNumber} (${nextZoneName})` : nextZoneName;
      await insertCabinetNotification(tx, {
        customerId,
        category: 'operational',
        title:
          nextStatus === 'confirmed'
            ? `Бронь ${code} подтверждена`
            : `Бронь ${code} отменена`,
        body:
          nextStatus === 'confirmed'
            ? `${branchName}: ждём вас ${nextDate} в ${nextStartTime} (${nextPartySize} гост.). ${tableDesc}.`
            : `${branchName}: бронирование на ${nextDate} в ${nextStartTime} отменено администратором.`,
      });
    }

    await insertAppLog(
      tx,
      'AUDIT',
      'Reservations',
      `${actorName} обновил бронь ${code}: статус ${prevStatus} → ${nextStatus}, стол ${nextTableNumber ? `№${nextTableNumber}` : 'не назначен'}`,
    );

    const updatedRow = await tx.queryOne<Record<string, unknown>>(
      'SELECT * FROM table_reservations WHERE id = $1',
      [id],
    );
    return {
      ok: true,
      reservation: mapReservationRow(updatedRow!, new Map([[branchId, branchName]])),
    };
  });
}
