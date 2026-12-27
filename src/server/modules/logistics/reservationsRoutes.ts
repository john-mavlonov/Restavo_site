/**
 * Chapter 25 (ARC-180..ARC-182):
 * Public Storefront Table Reservation & Admin Hostess Desk Routes.
 */

import type { Express } from 'express';
import { requireAuth, requirePermission, type AuthenticatedRequest } from '../../auth.ts';
import { sendApiError } from '../../core/apiErrors.ts';
import {
  AdminReservationCreateSchema,
  AdminReservationPatchSchema,
  PublicReservationCancelSchema,
  PublicReservationCreateSchema,
} from '../../core/contracts.ts';
import { canAccessBranch, resolveAuthorizedBranchScope } from '../../core/rbac.ts';
import {
  cancelPublicReservation,
  checkTableAvailability,
  createReservation,
  getAdminReservationsOverview,
  getPublicReservationByCode,
  getReservationById,
  getTodayIsoDate,
  updateAdminReservation,
} from '../../core/reservationsEngine.ts';
import { sanitizeString } from '../../core/sanitize.ts';
import { parseZodOrRespond } from '../../core/validation.ts';
import { getAppSetting, getDb, setAppSetting } from '../../db.ts';
import type { BranchReservationOverride, ReservationSettings } from '../../../types/domain.ts';
import { resolveEffectiveReservationSettings } from '../../../utils/reservationSettings.ts';
import { sseHub } from '../../sseHub.ts';

const PUBLIC_BOOKING_RATE_WINDOW_MS = 60_000;
const PUBLIC_BOOKING_RATE_MAX = 10;
const PUBLIC_LOOKUP_RATE_MAX = 20;
const MAX_RATE_BUCKETS = 5_000;
const publicBookingRateBuckets = new Map<string, { count: number; resetAt: number }>();
const publicLookupRateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkIpRateLimit(
  buckets: Map<string, { count: number; resetAt: number }>,
  ip: string,
  maxRequests: number,
): boolean {
  const now = Date.now();
  if (buckets.size > MAX_RATE_BUCKETS) {
    for (const [key, entry] of buckets.entries()) {
      if (now >= entry.resetAt) buckets.delete(key);
    }
  }
  const bucket = buckets.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    buckets.set(ip, { count: 1, resetAt: now + PUBLIC_BOOKING_RATE_WINDOW_MS });
    return true;
  }
  if (bucket.count >= maxRequests) return false;
  bucket.count += 1;
  return true;
}

function checkPublicBookingRateLimit(ip: string): boolean {
  return checkIpRateLimit(publicBookingRateBuckets, ip, PUBLIC_BOOKING_RATE_MAX);
}

function checkPublicLookupRateLimit(ip: string): boolean {
  return checkIpRateLimit(publicLookupRateBuckets, ip, PUBLIC_LOOKUP_RATE_MAX);
}

export const DEFAULT_RESERVATION_SETTINGS: ReservationSettings = {
  enabled: true,
  durationOptions: [60, 90, 120, 180],
  defaultDurationMinutes: 120,
  blackoutDates: [],
  disabledWeekdays: [],
  maxGuests: 12,
  maxDaysAhead: 30,
  minLeadMinutes: 30,
  bookingOpenTime: '10:00',
  bookingCloseTime: '22:30',
  autoConfirm: true,
  guestPolicyNote: 'Стол удерживается 15 минут с момента начала брони. Если планы изменились — отмените бронь в пару кликов.',
};

function normalizeReservationSettings(raw: Partial<ReservationSettings> | null | undefined): ReservationSettings {
  const base = { ...DEFAULT_RESERVATION_SETTINGS, ...(raw ?? {}) };
  const durations = Array.isArray(base.durationOptions)
    ? Array.from(
        new Set(
          base.durationOptions
            .map((n) => Math.round(Number(n)))
            .filter((n) => Number.isFinite(n) && n >= 15 && n <= 480),
        ),
      ).sort((a, b) => a - b)
    : DEFAULT_RESERVATION_SETTINGS.durationOptions;
  const safeDurations = durations.length > 0 ? durations : [60, 90, 120];
  const defaultDuration = safeDurations.includes(base.defaultDurationMinutes)
    ? base.defaultDurationMinutes
    : safeDurations[0];
  const blackoutDates = Array.isArray(base.blackoutDates)
    ? Array.from(
        new Set(
          base.blackoutDates.filter((d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)),
        ),
      ).sort()
    : [];
  const disabledWeekdays = Array.isArray(base.disabledWeekdays)
    ? Array.from(
        new Set(
          base.disabledWeekdays
            .map((n) => Number(n))
            .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7),
        ),
      ).sort((a, b) => a - b)
    : [];
  const normalizedOverrides: Record<string, BranchReservationOverride> = {};
  if (raw?.branchOverrides && typeof raw.branchOverrides === 'object') {
    for (const [bId, ov] of Object.entries(raw.branchOverrides)) {
      const cleanId = String(bId || '').trim();
      if (!cleanId || !ov || typeof ov !== 'object') continue;
      const entry: BranchReservationOverride = {};
      if (typeof ov.enabled === 'boolean') entry.enabled = ov.enabled;
      if (Array.isArray(ov.durationOptions)) {
        const d = Array.from(
          new Set(
            ov.durationOptions
              .map((n) => Math.round(Number(n)))
              .filter((n) => Number.isFinite(n) && n >= 15 && n <= 480),
          ),
        ).sort((a, b) => a - b);
        if (d.length > 0) entry.durationOptions = d;
      }
      if (typeof ov.defaultDurationMinutes === 'number' && Number.isFinite(ov.defaultDurationMinutes)) {
        entry.defaultDurationMinutes = Math.max(15, Math.min(480, Math.round(ov.defaultDurationMinutes)));
      }
      if (Array.isArray(ov.blackoutDates)) {
        entry.blackoutDates = Array.from(
          new Set(ov.blackoutDates.filter((d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d))),
        ).sort();
      }
      if (Array.isArray(ov.disabledWeekdays)) {
        entry.disabledWeekdays = Array.from(
          new Set(ov.disabledWeekdays.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7)),
        ).sort((a, b) => a - b);
      }
      if (typeof ov.maxGuests === 'number' && Number.isFinite(ov.maxGuests)) {
        entry.maxGuests = Math.max(1, Math.min(50, Math.round(ov.maxGuests)));
      }
      if (typeof ov.maxDaysAhead === 'number' && Number.isFinite(ov.maxDaysAhead)) {
        entry.maxDaysAhead = Math.max(1, Math.min(90, Math.round(ov.maxDaysAhead)));
      }
      if (typeof ov.minLeadMinutes === 'number' && Number.isFinite(ov.minLeadMinutes)) {
        entry.minLeadMinutes = Math.max(0, Math.min(1440, Math.round(ov.minLeadMinutes)));
      }
      if (typeof ov.bookingOpenTime === 'string' && /^\d{2}:\d{2}$/.test(ov.bookingOpenTime)) {
        entry.bookingOpenTime = ov.bookingOpenTime;
      }
      if (typeof ov.bookingCloseTime === 'string' && /^\d{2}:\d{2}$/.test(ov.bookingCloseTime)) {
        entry.bookingCloseTime = ov.bookingCloseTime;
      }
      if (typeof ov.autoConfirm === 'boolean') entry.autoConfirm = ov.autoConfirm;
      if (typeof ov.guestPolicyNote === 'string') entry.guestPolicyNote = ov.guestPolicyNote.slice(0, 400);
      if (Object.keys(entry).length > 0) {
        normalizedOverrides[cleanId] = entry;
      }
    }
  }

  return {
    enabled: base.enabled !== false,
    durationOptions: safeDurations,
    defaultDurationMinutes: defaultDuration,
    blackoutDates,
    disabledWeekdays,
    maxGuests: Math.max(1, Math.min(50, Math.round(Number(base.maxGuests) || 12))),
    maxDaysAhead: Math.max(1, Math.min(90, Math.round(Number(base.maxDaysAhead) || 30))),
    minLeadMinutes: Math.max(0, Math.min(1440, Math.round(Number(base.minLeadMinutes) || 30))),
    bookingOpenTime: /^\d{2}:\d{2}$/.test(String(base.bookingOpenTime || '')) ? String(base.bookingOpenTime) : '10:00',
    bookingCloseTime: /^\d{2}:\d{2}$/.test(String(base.bookingCloseTime || '')) ? String(base.bookingCloseTime) : '22:30',
    autoConfirm: base.autoConfirm !== false,
    guestPolicyNote: String(base.guestPolicyNote ?? '').slice(0, 400),
    branchOverrides: Object.keys(normalizedOverrides).length > 0 ? normalizedOverrides : undefined,
  };
}

export function registerReservationsRoutes(app: Express): void {
  // =========================================================================
  // PUBLIC STOREFRONT TABLE RESERVATIONS
  // =========================================================================

  // IMPORTANT: Register /settings and /availability BEFORE /:code
  app.get('/api/public/reservations/settings', async (_req, res) => {
    try {
      const db = await getDb();
      const raw = await getAppSetting<Partial<ReservationSettings>>(
        db,
        'reservation_settings',
        DEFAULT_RESERVATION_SETTINGS,
      );
      res.json({ settings: normalizeReservationSettings(raw) });
    } catch (err) {
      console.error('Public reservation settings failed:', err);
      res.json({ settings: DEFAULT_RESERVATION_SETTINGS });
    }
  });

  app.get(
    '/api/admin/reservations/settings',
    requireAuth,
    requirePermission('branches.read', 'orders.read'),
    async (_req, res) => {
      try {
        const db = await getDb();
        const raw = await getAppSetting<Partial<ReservationSettings>>(
          db,
          'reservation_settings',
          DEFAULT_RESERVATION_SETTINGS,
        );
        res.json({ settings: normalizeReservationSettings(raw) });
      } catch (err) {
        console.error('Admin reservation settings load failed:', err);
        res.status(500).json({ error: 'Не удалось загрузить настройки бронирования.' });
      }
    },
  );

  app.put(
    '/api/admin/reservations/settings',
    requireAuth,
    requirePermission('branches.edit_local', 'branches.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const normalized = normalizeReservationSettings(req.body?.settings ?? req.body ?? {});
        await setAppSetting<ReservationSettings>(db, 'reservation_settings', normalized);
        sseHub.broadcastEvent('branches:updated', {
          type: 'reservation_settings_updated',
          ts: Date.now(),
        });
        res.json({ ok: true, settings: normalized });
      } catch (err) {
        console.error('Admin reservation settings save failed:', err);
        res.status(500).json({ error: 'Не удалось сохранить настройки бронирования.' });
      }
    },
  );

  // IMPORTANT: Register /availability BEFORE /:code
  app.get('/api/public/reservations/availability', async (req, res) => {
    try {
      const branchId = sanitizeString(req.query.branchId, 64);
      if (!branchId) {
        sendApiError(req, res, {
          status: 422,
          code: 'BRANCH_ID_REQUIRED',
          category: 'validation',
          message: 'Укажите филиал (branchId).',
        });
        return;
      }

      const rawDate = sanitizeString(req.query.date, 16) || getTodayIsoDate();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
        sendApiError(req, res, {
          status: 422,
          code: 'INVALID_DATE',
          category: 'validation',
          message: 'Дата должна быть в формате ГГГГ-ММ-ДД.',
        });
        return;
      }

      const partySize = Math.max(1, Math.min(40, Math.round(Number(req.query.partySize) || 2)));
      const durationMinutes = Math.max(
        30,
        Math.min(360, Math.round(Number(req.query.durationMinutes) || 120)),
      );

      const db = await getDb();
      const rawSettings = await getAppSetting<Partial<ReservationSettings>>(
        db,
        'reservation_settings',
        DEFAULT_RESERVATION_SETTINGS,
      );
      const effectiveSettings = resolveEffectiveReservationSettings(
        normalizeReservationSettings(rawSettings),
        branchId,
      );
      if (!effectiveSettings.enabled) {
        sendApiError(req, res, {
          status: 403,
          code: 'RESERVATIONS_DISABLED',
          category: 'forbidden',
          message: 'Бронирование столиков временно отключено.',
        });
        return;
      }

      const availability = await checkTableAvailability(db, {
        branchId,
        date: rawDate,
        partySize,
        durationMinutes,
      });

      if (!availability) {
        sendApiError(req, res, {
          status: 404,
          code: 'BRANCH_NOT_FOUND',
          category: 'not_found',
          message: 'Филиал не найден или дата некорректна.',
        });
        return;
      }

      res.json(availability);
    } catch (err) {
      console.error('Public reservations availability failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'RESERVATIONS_AVAILABILITY_FAILED',
        category: 'internal',
        message: 'Не удалось проверить свободные столы.',
      });
    }
  });

  app.post('/api/public/reservations', async (req, res) => {
    try {
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      if (!checkPublicBookingRateLimit(clientIp)) {
        sendApiError(req, res, {
          status: 429,
          code: 'RATE_LIMIT_EXCEEDED',
          category: 'rate_limit',
          message: 'Слишком много попыток бронирования. Подождите минуту.',
        });
        return;
      }

      const parsed = parseZodOrRespond(PublicReservationCreateSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;

      const db = await getDb();
      const rawSettings = await getAppSetting<Partial<ReservationSettings>>(
        db,
        'reservation_settings',
        DEFAULT_RESERVATION_SETTINGS,
      );
      const effectiveSettings = resolveEffectiveReservationSettings(
        normalizeReservationSettings(rawSettings),
        parsed.data.branchId,
      );
      if (!effectiveSettings.enabled) {
        sendApiError(req, res, {
          status: 403,
          code: 'RESERVATIONS_DISABLED',
          category: 'forbidden',
          message: 'Бронирование столиков временно отключено.',
        });
        return;
      }
      if (parsed.data.partySize > effectiveSettings.maxGuests) {
        sendApiError(req, res, {
          status: 422,
          code: 'MAX_GUESTS_EXCEEDED',
          category: 'validation',
          message: `Максимум гостей для онлайн-брони в этом филиале: ${effectiveSettings.maxGuests}.`,
        });
        return;
      }
      if (effectiveSettings.blackoutDates.includes(parsed.data.reservationDate)) {
        sendApiError(req, res, {
          status: 422,
          code: 'RESERVATION_DATE_BLACKED_OUT',
          category: 'validation',
          message: 'На выбранную дату бронирование в этом филиале недоступно.',
        });
        return;
      }
      const dateMatch = parsed.data.reservationDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (dateMatch) {
        const dt = new Date(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3]));
        const wd = dt.getDay() === 0 ? 7 : dt.getDay();
        if (effectiveSettings.disabledWeekdays.includes(wd)) {
          sendApiError(req, res, {
            status: 422,
            code: 'RESERVATION_WEEKDAY_DISABLED',
            category: 'validation',
            message: 'В выбранный день недели бронирование в этом филиале недоступно.',
          });
          return;
        }
      }

      const out = await createReservation(db, parsed.data, {
        source: 'storefront',
        initialStatus: effectiveSettings.autoConfirm ? 'confirmed' : 'pending',
        actorName: 'Онлайн-витрина',
      });

      if (!out.ok) {
        sendApiError(req, res, {
          status: out.status,
          code: out.code,
          category:
            out.status === 404 ? 'not_found' : out.status === 409 ? 'conflict' : 'validation',
          message: out.message,
        });
        return;
      }

      sseHub.broadcastEvent('branches:updated', {
        branchId: out.reservation.branchId,
        reservationId: out.reservation.id,
        confirmationCode: out.reservation.confirmationCode,
        ts: Date.now(),
      });

      res.status(201).json({ reservation: out.summary });
    } catch (err) {
      console.error('Public reservation create failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'RESERVATION_CREATE_FAILED',
        category: 'internal',
        message: 'Не удалось создать бронирование.',
      });
    }
  });

  app.get('/api/public/reservations/:code', async (req, res) => {
    try {
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      if (!checkPublicLookupRateLimit(clientIp)) {
        sendApiError(req, res, {
          status: 429,
          code: 'RATE_LIMIT_EXCEEDED',
          category: 'rate_limit',
          message: 'Слишком много попыток проверки брони. Подождите минуту.',
        });
        return;
      }

      const code = sanitizeString(req.params.code, 32);
      const phoneLast4 = sanitizeString(req.query.phoneLast4, 8);
      if (!/^\d{4}$/.test(phoneLast4)) {
        sendApiError(req, res, {
          status: 422,
          code: 'PHONE_LAST4_REQUIRED',
          category: 'validation',
          message: 'Укажите последние 4 цифры телефона (phoneLast4).',
        });
        return;
      }

      const db = await getDb();
      const out = await getPublicReservationByCode(db, code, phoneLast4);
      if (!out.ok) {
        sendApiError(req, res, {
          status: out.status,
          code: out.code,
          category: out.status === 403 ? 'forbidden' : 'not_found',
          message: out.message,
        });
        return;
      }

      res.json({ reservation: out.reservation });
    } catch (err) {
      console.error('Public reservation lookup failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'RESERVATION_LOOKUP_FAILED',
        category: 'internal',
        message: 'Не удалось найти бронирование.',
      });
    }
  });

  app.post('/api/public/reservations/:code/cancel', async (req, res) => {
    try {
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      if (!checkPublicLookupRateLimit(clientIp)) {
        sendApiError(req, res, {
          status: 429,
          code: 'RATE_LIMIT_EXCEEDED',
          category: 'rate_limit',
          message: 'Слишком много запросов. Подождите минуту.',
        });
        return;
      }

      const parsed = parseZodOrRespond(PublicReservationCancelSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;

      const code = sanitizeString(req.params.code, 32);
      const db = await getDb();
      const out = await cancelPublicReservation(db, code, parsed.data.phoneLast4);
      if (!out.ok) {
        sendApiError(req, res, {
          status: out.status,
          code: out.code,
          category:
            out.status === 403 ? 'forbidden' : out.status === 409 ? 'conflict' : 'not_found',
          message: out.message,
        });
        return;
      }

      sseHub.broadcastEvent('branches:updated', {
        branchId: out.reservation.branchId,
        confirmationCode: out.reservation.confirmationCode,
        status: 'cancelled',
        ts: Date.now(),
      });

      res.json({ reservation: out.reservation });
    } catch (err) {
      console.error('Public reservation cancel failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'RESERVATION_CANCEL_FAILED',
        category: 'internal',
        message: 'Не удалось отменить бронирование.',
      });
    }
  });

  // =========================================================================
  // ADMIN HOSTESS DESK API
  // =========================================================================

  app.get(
    '/api/admin/reservations',
    requireAuth,
    requirePermission('branches.read', 'orders.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const access = req.access!;
        const requestedBranchRaw = sanitizeString(req.query.branchId, 64);
        const requestedBranch =
          requestedBranchRaw && requestedBranchRaw !== 'all' ? requestedBranchRaw : undefined;
        const scope = resolveAuthorizedBranchScope(access, requestedBranch);
        if (!scope.ok) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к бронированиям чужого филиала.',
          });
          return;
        }

        const date = sanitizeString(req.query.date, 16) || getTodayIsoDate();
        const status = sanitizeString(req.query.status, 24) || undefined;

        const overview = await getAdminReservationsOverview(db, scope.branchIds, {
          branchId: requestedBranch,
          date,
          status,
        });

        res.json(overview);
      } catch (err) {
        console.error('Admin reservations list failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'RESERVATIONS_LIST_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить журнал бронирований.',
        });
      }
    },
  );

  app.post(
    '/api/admin/reservations',
    requireAuth,
    requirePermission('orders.update_status', 'branches.edit_local', 'branches.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(AdminReservationCreateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        if (!canAccessBranch(req.access!, parsed.data.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нельзя создавать бронирования в чужом филиале.',
          });
          return;
        }

        const db = await getDb();
        const out = await createReservation(db, parsed.data, {
          source: parsed.data.source ?? 'phone',
          initialStatus: parsed.data.status ?? 'confirmed',
          explicitTableId: parsed.data.tableId ?? null,
          staffNote: parsed.data.staffNote ?? '',
          actorName: req.principal!.name,
        });

        if (!out.ok) {
          sendApiError(req, res, {
            status: out.status,
            code: out.code,
            category:
              out.status === 404 ? 'not_found' : out.status === 409 ? 'conflict' : 'validation',
            message: out.message,
          });
          return;
        }

        sseHub.broadcastEvent('branches:updated', {
          branchId: out.reservation.branchId,
          reservationId: out.reservation.id,
          ts: Date.now(),
        });

        res.status(201).json({ reservation: out.reservation });
      } catch (err) {
        console.error('Admin reservation create failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'RESERVATION_CREATE_FAILED',
          category: 'internal',
          message: 'Не удалось создать бронирование.',
        });
      }
    },
  );

  app.patch(
    '/api/admin/reservations/:id',
    requireAuth,
    requirePermission('orders.update_status', 'branches.edit_local', 'branches.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(AdminReservationPatchSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const existing = await getReservationById(db, id);
        if (!existing) {
          sendApiError(req, res, {
            status: 404,
            code: 'RESERVATION_NOT_FOUND',
            category: 'not_found',
            message: 'Бронирование не найдено.',
          });
          return;
        }

        if (!canAccessBranch(req.access!, existing.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к редактированию брони чужого филиала.',
          });
          return;
        }

        const out = await updateAdminReservation(db, id, parsed.data, req.principal!.name);
        if (!out.ok) {
          sendApiError(req, res, {
            status: out.status,
            code: out.code,
            category:
              out.status === 404 ? 'not_found' : out.status === 409 ? 'conflict' : 'validation',
            message: out.message,
          });
          return;
        }

        sseHub.broadcastEvent('branches:updated', {
          branchId: out.reservation.branchId,
          reservationId: out.reservation.id,
          status: out.reservation.status,
          ts: Date.now(),
        });

        res.json({ reservation: out.reservation });
      } catch (err) {
        console.error('Admin reservation update failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'RESERVATION_UPDATE_FAILED',
          category: 'internal',
          message: 'Не удалось обновить бронирование.',
        });
      }
    },
  );
}
