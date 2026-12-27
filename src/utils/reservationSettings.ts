import type { Branch, BranchReservationOverride, ReservationSettings } from '../types/domain';

export const FALLBACK_RESERVATION_SETTINGS: ReservationSettings = {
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
  guestPolicyNote:
    'Стол удерживается 15 минут с момента начала брони. Если планы изменились — отмените бронь в пару кликов.',
};

/**
 * Resolves effective reservation settings for a specific branch by merging
 * global network defaults with optional per-branch overrides.
 * If global `enabled === false`, booking is disabled for ALL branches.
 */
export function resolveEffectiveReservationSettings(
  settings: ReservationSettings | null | undefined,
  branchId?: string | null,
): Omit<ReservationSettings, 'branchOverrides'> {
  const base = settings ?? FALLBACK_RESERVATION_SETTINGS;
  const ov: BranchReservationOverride | undefined =
    branchId && base.branchOverrides ? base.branchOverrides[branchId] : undefined;

  const globalEnabled = base.enabled !== false;
  const effectiveEnabled = globalEnabled && ov?.enabled !== false;

  const merged: Omit<ReservationSettings, 'branchOverrides'> = {
    enabled: effectiveEnabled,
    durationOptions: ov?.durationOptions ?? base.durationOptions,
    defaultDurationMinutes: ov?.defaultDurationMinutes ?? base.defaultDurationMinutes,
    blackoutDates: ov?.blackoutDates ?? base.blackoutDates,
    disabledWeekdays: ov?.disabledWeekdays ?? base.disabledWeekdays,
    maxGuests: ov?.maxGuests ?? base.maxGuests,
    maxDaysAhead: ov?.maxDaysAhead ?? base.maxDaysAhead,
    minLeadMinutes: ov?.minLeadMinutes ?? base.minLeadMinutes,
    bookingOpenTime: ov?.bookingOpenTime ?? base.bookingOpenTime,
    bookingCloseTime: ov?.bookingCloseTime ?? base.bookingCloseTime,
    autoConfirm: ov?.autoConfirm ?? base.autoConfirm,
    guestPolicyNote: ov?.guestPolicyNote ?? base.guestPolicyNote,
  };
  return merged;
}

/**
 * Returns only branches where table reservations are enabled.
 */
export function getBookableBranches(
  settings: ReservationSettings | null | undefined,
  branches: Branch[],
): Branch[] {
  if (!settings) return branches;
  if (settings.enabled === false) return [];
  return branches.filter((b) => resolveEffectiveReservationSettings(settings, b.id).enabled);
}

/**
 * True if reservations are globally enabled AND at least one branch accepts bookings.
 */
export function isReservationsEffectivelyEnabled(
  settings: ReservationSettings | null | undefined,
  branches: Branch[],
): boolean {
  if (!settings) return true;
  if (settings.enabled === false) return false;
  if (branches.length === 0) return true;
  return getBookableBranches(settings, branches).length > 0;
}
