import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiV1 } from '../../api/client';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import { getBrowserTimezone, getTimezoneShortLabel, getZonedDateParts } from '../../utils/timezones';
import {
  FALLBACK_RESERVATION_SETTINGS,
  getBookableBranches,
  resolveEffectiveReservationSettings,
} from '../../utils/reservationSettings';
import { ThemedSelect } from '../ui/ThemedSelect';
import {
  AltArrowLeftIcon,
  AltArrowRightIcon,
  CalendarIcon,
  CheckCircleIcon,
  ClockCircleIcon,
  CloseMarkIcon,
  DangerTriangleIcon,
  MagnifierIcon,
  UsersGroupRoundedIcon,
} from '../icons/SolarIcons';
import type {
  Branch,
  PublicReservationAvailabilityResponse,
  PublicReservationSummary,
  ReservationSettings,
  TableReservationStatus,
} from '../../types/domain';
import type { StorefrontPalette } from './storefrontTypes';
import {
  formatBookingDateRu,
  isActiveFutureBooking,
  PUBLIC_BOOKING_STATUS_LABELS,
  readBookingHistory,
  writeBookingHistory,
  type StoredBookingHistoryItem,
} from './bookingHistoryStorage';

interface TableBookingModalProps {
  opened: boolean;
  onClose: () => void;
  branches: Branch[];
  defaultBranchId?: string;
  initialGuestName?: string;
  initialGuestPhone?: string;
  palette: StorefrontPalette;
  reservationSettings?: ReservationSettings | null;
  onOpenAllBookings?: () => void;
}

const DEFAULT_SETTINGS: ReservationSettings = FALLBACK_RESERVATION_SETTINGS;

const PUBLIC_STATUS_LABELS: Record<TableReservationStatus, string> = {
  pending: 'Ожидает подтверждения',
  confirmed: 'Бронь подтверждена',
  seated: 'Вы уже за столом',
  completed: 'Визит завершён',
  cancelled: 'Бронь отменена',
  no_show: 'Неявка',
};

const WEEKDAY_LABELS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const MONTH_NAMES = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];

function getTodayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function toIsoDate(year: number, month0: number, day: number): string {
  return `${year}-${String(month0 + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function formatDateRu(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', weekday: 'short' });
}

function formatDurationRu(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m} мин`;
  if (m === 0) return `${h} ч`;
  return `${h} ч ${m} мин`;
}

function computeDefaultBookingTime(
  openTime: string,
  closeTime: string,
  timezone?: string,
): { h: number; m: number } {
  const o = parseHHMM(openTime || '10:00');
  const c = parseHHMM(closeTime || '22:30');
  const openMin = o.h * 60 + o.m;
  const closeMin = Math.max(openMin, c.h * 60 + c.m);

  const target = new Date(Date.now() + 2 * 60 * 60 * 1000);
  const zoned = getZonedDateParts(timezone, target);
  const rawMin = zoned.hour * 60 + zoned.minute;
  // Round up to nearest 30 minutes (:00 or :30)
  const roundedMin = Math.ceil(rawMin / 30) * 30;
  const clampedMin = Math.min(closeMin, Math.max(openMin, roundedMin));
  return {
    h: Math.min(23, Math.floor(clampedMin / 60)),
    m: clampedMin % 60 >= 30 ? 30 : 0,
  };
}

function parseHHMM(val: string): { h: number; m: number } {
  const match = val.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return { h: 19, m: 0 };
  return { h: Number(match[1]), m: Number(match[2]) };
}

const WHEEL_ITEM_H = 34;

interface StorefrontWheelColProps {
  items: number[];
  value: number;
  onChange: (val: number) => void;
  label: string;
  palette: StorefrontPalette;
}

function StorefrontWheelCol({ items, value, onChange, label, palette }: StorefrontWheelColProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const progRef = useRef(false);

  const selectedIdx = useMemo(() => {
    const idx = items.indexOf(value);
    return idx >= 0 ? idx : 0;
  }, [items, value]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const target = selectedIdx * WHEEL_ITEM_H;
    if (Math.abs(el.scrollTop - target) > 2) {
      progRef.current = true;
      el.scrollTo({ top: target, behavior: 'smooth' });
      window.setTimeout(() => {
        progRef.current = false;
      }, 200);
    }
  }, [selectedIdx]);

  const handleScroll = () => {
    if (progRef.current) return;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      const el = ref.current;
      if (!el) return;
      const idx = Math.max(0, Math.min(items.length - 1, Math.round(el.scrollTop / WHEEL_ITEM_H)));
      if (items[idx] !== value) onChange(items[idx]);
    }, 80);
  };

  return (
    <div className="flex flex-col items-center">
      <div className="mb-1 text-[10px] font-bold uppercase tracking-wider" style={{ color: palette.muted }}>
        {label}
      </div>
      <div
        className="relative w-[76px] overflow-hidden rounded-2xl"
        style={{
          height: `${WHEEL_ITEM_H * 3}px`,
          backgroundColor: palette.surfaceMuted,
          border: `1px solid ${palette.border}`,
        }}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-1.5 z-10 rounded-xl"
          style={{
            top: `${WHEEL_ITEM_H}px`,
            height: `${WHEEL_ITEM_H}px`,
            backgroundColor: palette.accentSoft,
            border: `1px solid color-mix(in srgb, ${palette.accent} 45%, transparent)`,
          }}
        />
        <div
          ref={ref}
          onScroll={handleScroll}
          className="relative z-10 h-full overflow-y-auto snap-y snap-mandatory"
          style={{
            scrollbarWidth: 'none',
            paddingTop: `${WHEEL_ITEM_H}px`,
            paddingBottom: `${WHEEL_ITEM_H}px`,
          }}
        >
          {items.map((v, idx) => {
            const active = idx === selectedIdx;
            return (
              <button
                key={v}
                type="button"
                onClick={() => {
                  onChange(v);
                  ref.current?.scrollTo({ top: idx * WHEEL_ITEM_H, behavior: 'smooth' });
                }}
                className="flex w-full snap-center items-center justify-center font-mono-tabular transition-all"
                style={{
                  height: `${WHEEL_ITEM_H}px`,
                  fontSize: active ? '16px' : '13px',
                  fontWeight: active ? 800 : 500,
                  color: active ? palette.accent : palette.muted,
                  opacity: active ? 1 : 0.6,
                }}
              >
                {String(v).padStart(2, '0')}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function TableBookingModal({
  opened,
  onClose,
  branches,
  defaultBranchId,
  initialGuestName = '',
  initialGuestPhone = '',
  palette,
  reservationSettings: propSettings,
  onOpenAllBookings,
}: TableBookingModalProps) {
  const todayIso = useMemo(() => getTodayIso(), []);
  const [settings, setSettings] = useState<ReservationSettings>(propSettings ?? DEFAULT_SETTINGS);
  const [mode, setMode] = useState<'book' | 'lookup'>('book');

  const bookableBranches = useMemo(
    () => getBookableBranches(settings, branches),
    [settings, branches],
  );

  const [branchId, setBranchId] = useState<string>(() => {
    const initialList = getBookableBranches(propSettings ?? DEFAULT_SETTINGS, branches);
    if (defaultBranchId && initialList.some((b) => b.id === defaultBranchId)) return defaultBranchId;
    return initialList[0]?.id || '';
  });

  useEffect(() => {
    if (bookableBranches.length === 0) return;
    if (!bookableBranches.some((b) => b.id === branchId)) {
      const nextId =
        defaultBranchId && bookableBranches.some((b) => b.id === defaultBranchId)
          ? defaultBranchId
          : bookableBranches[0].id;
      setBranchId(nextId);
    }
  }, [bookableBranches, branchId, defaultBranchId]);

  const effectiveSettings = useMemo(
    () => resolveEffectiveReservationSettings(settings, branchId),
    [settings, branchId],
  );

  const initialDefaultTime = useMemo(
    () =>
      computeDefaultBookingTime(
        effectiveSettings.bookingOpenTime,
        effectiveSettings.bookingCloseTime,
      ),
    [effectiveSettings.bookingOpenTime, effectiveSettings.bookingCloseTime],
  );

  const activeBranchObj = useMemo(
    () => bookableBranches.find((b) => b.id === branchId) ?? bookableBranches[0] ?? branches[0],
    [bookableBranches, branches, branchId],
  );
  const activeBranchTz = activeBranchObj?.timezone || 'Europe/Moscow';
  const branchTodayIso = useMemo(() => getZonedDateParts(activeBranchTz).isoDate, [activeBranchTz]);
  const browserTz = useMemo(() => getBrowserTimezone(), []);
  const showTzHint = Boolean(browserTz && activeBranchTz && browserTz !== activeBranchTz);
  const [date, setDate] = useState<string>(() => getZonedDateParts(activeBranchTz).isoDate);
  const [calendarOpen, setCalendarOpen] = useState<boolean>(false);
  const [timePickerOpen, setTimePickerOpen] = useState<boolean>(false);
  const [partySize, setPartySize] = useState<number>(2);
  const [durationMinutes, setDurationMinutes] = useState<number>(
    propSettings?.defaultDurationMinutes ?? 120,
  );
  const [selectedHour, setSelectedHour] = useState<number>(initialDefaultTime.h);
  const [selectedMinute, setSelectedMinute] = useState<number>(initialDefaultTime.m);
  const [draftHour, setDraftHour] = useState<number>(initialDefaultTime.h);
  const [draftMinute, setDraftMinute] = useState<number>(initialDefaultTime.m);
  const [guestName, setGuestName] = useState<string>(initialGuestName);
  const [guestPhone, setGuestPhone] = useState<string>(initialGuestPhone);
  const [comment, setComment] = useState<string>('');
  const [confirmed, setConfirmed] = useState<PublicReservationSummary | null>(null);
  const isBookingDirty =
    opened &&
    !confirmed &&
    mode === 'book' &&
    (comment.trim().length > 0 ||
      guestName.trim() !== initialGuestName.trim() ||
      guestPhone.trim() !== initialGuestPhone.trim());
  useUnsavedChanges('storefront_table_booking', isBookingDirty, 'Форма бронирования столика');

  const [availability, setAvailability] = useState<PublicReservationAvailabilityResponse | null>(null);
  const [checkingSlots, setCheckingSlots] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [confirmedPhoneLast4, setConfirmedPhoneLast4] = useState<string>('');
  const [confirmingCancel, setConfirmingCancel] = useState<boolean>(false);
  const [cancelling, setCancelling] = useState<boolean>(false);

  const [lookupCode, setLookupCode] = useState<string>('');
  const [lookupPhoneLast4, setLookupPhoneLast4] = useState<string>('');
  const [lookupLoading, setLookupLoading] = useState<boolean>(false);
  const [history, setHistory] = useState<StoredBookingHistoryItem[]>(readBookingHistory);

  const nowDate = useMemo(() => new Date(), []);
  const [calYear, setCalYear] = useState(nowDate.getFullYear());
  const [calMonth, setCalMonth] = useState(nowDate.getMonth());

  // Sync settings from prop or API once when opened
  useEffect(() => {
    if (propSettings) {
      setSettings(propSettings);
      return;
    }
    if (!opened) return;
    let cancelled = false;
    apiV1
      .getPublicReservationSettings()
      .then((res) => {
        if (!cancelled && res.settings) {
          setSettings(res.settings);
          setDurationMinutes((prev) =>
            res.settings.durationOptions.includes(prev) ? prev : res.settings.defaultDurationMinutes,
          );
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [opened, propSettings]);

  // Sync branch-specific duration and maxGuests when switching branch
  useEffect(() => {
    setDurationMinutes((prev) =>
      effectiveSettings.durationOptions.includes(prev) ? prev : effectiveSettings.defaultDurationMinutes,
    );
    setPartySize((prev) => Math.min(effectiveSettings.maxGuests || 12, Math.max(1, prev)));
  }, [effectiveSettings.durationOptions, effectiveSettings.defaultDurationMinutes, effectiveSettings.maxGuests]);

  // Initialize defaults once on open (without flickering or resetting user edits)
  useEffect(() => {
    if (!opened) return;
    if (!branchId && bookableBranches[0]?.id) {
      const preferred =
        defaultBranchId && bookableBranches.some((b) => b.id === defaultBranchId)
          ? defaultBranchId
          : bookableBranches[0].id;
      setBranchId(preferred);
    }
    if (!guestName && initialGuestName) setGuestName(initialGuestName);
    if (!guestPhone && initialGuestPhone) setGuestPhone(initialGuestPhone);
    const defT = computeDefaultBookingTime(
      effectiveSettings.bookingOpenTime,
      effectiveSettings.bookingCloseTime,
      activeBranchTz,
    );
    setSelectedHour(defT.h);
    setSelectedMinute(defT.m);
    setDraftHour(defT.h);
    setDraftMinute(defT.m);
    if (date < branchTodayIso) setDate(branchTodayIso);
    setTimePickerOpen(false);
    setCalendarOpen(false);
    setHistory(readBookingHistory());
  }, [opened]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeBookings = useMemo(() => history.filter((item) => isActiveFutureBooking(item)), [history]);

  const selectedTime = `${String(selectedHour).padStart(2, '0')}:${String(selectedMinute).padStart(2, '0')}`;

  const openBounds = useMemo(() => {
    const o = parseHHMM(effectiveSettings.bookingOpenTime || '10:00');
    const c = parseHHMM(effectiveSettings.bookingCloseTime || '22:30');
    const minH = Math.max(0, Math.min(23, o.h));
    const maxH = Math.max(minH, Math.min(23, c.h));
    const hours: number[] = [];
    for (let h = minH; h <= maxH; h++) hours.push(h);
    return { hours, minutes: [0, 15, 30, 45] };
  }, [effectiveSettings.bookingOpenTime, effectiveSettings.bookingCloseTime]);

  const isDateDisabled = useCallback(
    (iso: string): boolean => {
      if (iso < branchTodayIso) return true;
      const maxDate = new Date();
      maxDate.setDate(maxDate.getDate() + (effectiveSettings.maxDaysAhead || 30));
      const maxIso = getZonedDateParts(activeBranchTz, maxDate).isoDate;
      if (iso > maxIso) return true;
      if (effectiveSettings.blackoutDates.includes(iso)) return true;
      const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (m) {
        const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        const wd = d.getDay() === 0 ? 7 : d.getDay(); // 1=Mon..7=Sun
        if (effectiveSettings.disabledWeekdays.includes(wd)) return true;
      }
      return false;
    },
    [
      branchTodayIso,
      activeBranchTz,
      effectiveSettings.maxDaysAhead,
      effectiveSettings.blackoutDates,
      effectiveSettings.disabledWeekdays,
    ],
  );

  // Silent background availability check — NEVER unmounts or flickers form!
  const loadAvailability = useCallback(async () => {
    if (!opened || mode !== 'book' || !branchId || !date || isDateDisabled(date)) return;
    setCheckingSlots(true);
    try {
      const data = await apiV1.getPublicReservationAvailability({
        branchId,
        date,
        partySize,
        durationMinutes,
      });
      setAvailability(data);
    } catch {
      // Keep previous availability silently to avoid jarring flicker
    } finally {
      setCheckingSlots(false);
    }
  }, [opened, mode, branchId, date, partySize, durationMinutes, isDateDisabled]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadAvailability();
    }, 140);
    return () => window.clearTimeout(t);
  }, [loadAvailability]);

  const selectedSlotInfo = useMemo(() => {
    if (!availability) return null;
    return availability.slots.find((s) => s.time === selectedTime) ?? null;
  }, [availability, selectedTime]);

  const calendarCells = useMemo(() => {
    const first = new Date(calYear, calMonth, 1);
    const offset = (first.getDay() + 6) % 7;
    const total = new Date(calYear, calMonth + 1, 0).getDate();
    const cells: (number | null)[] = [];
    for (let i = 0; i < offset; i++) cells.push(null);
    for (let d = 1; d <= total; d++) cells.push(d);
    return cells;
  }, [calYear, calMonth]);

  const upsertHistory = (summary: PublicReservationSummary, phoneLast4: string) => {
    const item: StoredBookingHistoryItem = {
      confirmationCode: summary.confirmationCode,
      phoneLast4,
      branchName: summary.branchName,
      reservationDate: summary.reservationDate,
      startTime: summary.startTime,
      partySize: summary.partySize,
      tableNumber: summary.tableNumber,
      status: summary.status,
      savedAt: new Date().toISOString(),
    };
    setHistory((prev) => {
      const next = [item, ...prev.filter((x) => x.confirmationCode !== item.confirmationCode)].slice(0, 15);
      writeBookingHistory(next);
      return next;
    });
  };

  const handleSubmitBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!branchId) {
      setErrorMsg('Выберите филиал.');
      return;
    }
    if (isDateDisabled(date)) {
      setErrorMsg('На выбранную дату бронирование недоступно. Выберите другую дату в календаре.');
      return;
    }
    if (!guestName.trim() || guestPhone.replace(/\D/g, '').length < 10) {
      setErrorMsg('Укажите имя и корректный номер телефона.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiV1.createPublicReservation({
        branchId,
        guestName: guestName.trim(),
        guestPhone: guestPhone.trim(),
        partySize,
        reservationDate: date,
        startTime: selectedTime,
        durationMinutes,
        comment: comment.trim() || undefined,
      });
      const last4 = guestPhone.replace(/\D/g, '').slice(-4);
      setConfirmed(res.reservation);
      setConfirmedPhoneLast4(last4);
      upsertHistory(res.reservation, last4);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Не удалось создать бронирование.');
    } finally {
      setSubmitting(false);
    }
  };

  const performLookup = async (codeRaw: string, last4Raw: string) => {
    const code = codeRaw.trim().toUpperCase();
    const last4 = last4Raw.replace(/\D/g, '').slice(-4);
    if (!code || last4.length !== 4) {
      setErrorMsg('Укажите код брони и последние 4 цифры телефона.');
      return;
    }
    setErrorMsg(null);
    setLookupLoading(true);
    try {
      const res = await apiV1.getPublicReservationByCode(code, last4);
      setConfirmed(res.reservation);
      setConfirmedPhoneLast4(last4);
      upsertHistory(res.reservation, last4);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Бронирование не найдено.');
    } finally {
      setLookupLoading(false);
    }
  };

  const handleCancelReservation = async (codeArg?: string, last4Arg?: string) => {
    const code = codeArg || confirmed?.confirmationCode;
    const last4 = last4Arg || confirmedPhoneLast4;
    if (!code || !last4) return;
    setCancelling(true);
    setErrorMsg(null);
    try {
      const res = await apiV1.cancelPublicReservation(code, last4);
      setConfirmed(res.reservation);
      setConfirmingCancel(false);
      upsertHistory(res.reservation, last4);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Не удалось отменить бронь.');
    } finally {
      setCancelling(false);
    }
  };

  if (!opened) return null;

  const modalRadius = Math.min(28, Math.max(16, palette.radiusPx + 4));

  return (
    <div
      className="fixed inset-0 z-[115] flex items-center justify-center bg-black/55 p-3 backdrop-blur-xs sm:p-5"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Бронирование столика"
        className="flex max-h-[92vh] w-full max-w-[540px] flex-col overflow-hidden shadow-2xl"
        style={{
          backgroundColor: palette.surface,
          color: palette.text,
          border: `1px solid ${palette.border}`,
          borderRadius: `${modalRadius}px`,
          fontFamily: palette.bodyFont,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex shrink-0 items-center justify-between gap-3 px-5 py-4"
          style={{
            backgroundColor: palette.surface,
            borderBottom: `1px solid ${palette.border}`,
          }}
        >
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-9 w-9 items-center justify-center rounded-xl"
              style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
            >
              <CalendarIcon size={19} />
            </span>
            <div>
              <h2
                className="text-base font-bold leading-tight sm:text-lg"
                style={{ color: palette.heading, fontFamily: palette.headingFont }}
              >
                Бронирование столика
              </h2>
              <p className="text-[11px]" style={{ color: palette.muted }}>
                Мгновенный подбор стола и подтверждение
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно бронирования"
            className="flex h-8 w-8 items-center justify-center rounded-full transition-opacity hover:opacity-80"
            style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
          >
            <CloseMarkIcon size={15} />
          </button>
        </div>

        {/* Mode Tabs */}
        {!confirmed && (
          <div className="shrink-0 px-5 pt-3.5">
            <div
              className="grid grid-cols-2 gap-1 rounded-2xl p-1"
              style={{ backgroundColor: palette.surfaceMuted, border: `1px solid ${palette.border}` }}
            >
              <button
                type="button"
                onClick={() => {
                  setMode('book');
                  setErrorMsg(null);
                }}
                className="h-9 rounded-xl text-xs font-bold transition-all"
                style={{
                  backgroundColor: mode === 'book' ? palette.accent : 'transparent',
                  color: mode === 'book' ? palette.accentText : palette.muted,
                }}
              >
                Забронировать стол
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('lookup');
                  setErrorMsg(null);
                }}
                className="h-9 rounded-xl text-xs font-bold transition-all"
                style={{
                  backgroundColor: mode === 'lookup' ? palette.accent : 'transparent',
                  color: mode === 'lookup' ? palette.accentText : palette.muted,
                }}
              >
                Проверить / отменить {activeBookings.length > 0 ? `(${activeBookings.length})` : ''}
              </button>
            </div>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {errorMsg && (
            <div
              className="flex items-start gap-2 rounded-2xl p-3 text-xs font-medium"
              style={{
                backgroundColor: `color-mix(in srgb, ${palette.danger} 14%, transparent)`,
                border: `1px solid color-mix(in srgb, ${palette.danger} 45%, transparent)`,
                color: palette.danger,
              }}
            >
              <DangerTriangleIcon size={16} className="mt-0.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* CONFIRMED / LOOKUP RESULT CARD */}
          {confirmed ? (
            <div className="space-y-4">
              <div
                className="rounded-2xl p-4 space-y-3"
                style={{
                  backgroundColor: palette.surfaceMuted,
                  border: `1px solid ${palette.border}`,
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold"
                    style={{
                      backgroundColor:
                        confirmed.status === 'cancelled'
                          ? `color-mix(in srgb, ${palette.danger} 16%, transparent)`
                          : palette.accentSoft,
                      color: confirmed.status === 'cancelled' ? palette.danger : palette.accent,
                    }}
                  >
                    <CheckCircleIcon size={14} />
                    {PUBLIC_STATUS_LABELS[confirmed.status]}
                  </span>
                  <span className="font-mono-tabular text-sm font-extrabold" style={{ color: palette.heading }}>
                    {confirmed.confirmationCode}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div>
                    <div style={{ color: palette.muted }}>Филиал</div>
                    <div className="font-bold" style={{ color: palette.heading }}>{confirmed.branchName}</div>
                  </div>
                  <div>
                    <div style={{ color: palette.muted }}>Дата и время</div>
                    <div className="font-bold" style={{ color: palette.heading }}>
                      {formatDateRu(confirmed.reservationDate)}, {confirmed.startTime}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: palette.muted }}>Гостей</div>
                    <div className="font-bold" style={{ color: palette.heading }}>{confirmed.partySize} чел.</div>
                  </div>
                  <div>
                    <div style={{ color: palette.muted }}>Стол</div>
                    <div className="font-bold" style={{ color: palette.heading }}>
                      {confirmed.tableNumber ? `Стол №${confirmed.tableNumber}` : 'Подбирается хостес'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmed(null);
                    setConfirmingCancel(false);
                  }}
                  className="h-10 rounded-full px-4 text-xs font-semibold"
                  style={{
                    backgroundColor: palette.surfaceMuted,
                    border: `1px solid ${palette.border}`,
                    color: palette.heading,
                  }}
                >
                  ← Назад
                </button>

                {confirmed.status !== 'cancelled' && confirmed.status !== 'completed' && (
                  confirmingCancel ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={cancelling}
                        onClick={() => void handleCancelReservation()}
                        className="h-10 rounded-full px-4 text-xs font-bold text-white disabled:opacity-50"
                        style={{ backgroundColor: palette.danger }}
                      >
                        {cancelling ? 'Отмена…' : 'Да, отменить бронь'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingCancel(false)}
                        className="h-10 rounded-full px-3 text-xs font-semibold"
                        style={{ color: palette.muted }}
                      >
                        Нет
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmingCancel(true)}
                      className="h-10 rounded-full px-4 text-xs font-semibold"
                      style={{
                        backgroundColor: `color-mix(in srgb, ${palette.danger} 14%, transparent)`,
                        color: palette.danger,
                      }}
                    >
                      Отменить бронь
                    </button>
                  )
                )}
              </div>
            </div>
          ) : mode === 'book' ? (
            <form onSubmit={handleSubmitBooking} className="space-y-4">
              {showTzHint && (
                <div
                  className="rounded-xl px-3 py-2 text-[11px] font-medium"
                  style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                >
                  Время указано по часовому поясу филиала ({getTimezoneShortLabel(activeBranchTz)})
                </div>
              )}
              {/* Branch */}
              <div>
                <label className="mb-1 block text-xs font-semibold" style={{ color: palette.muted }}>
                  Филиал
                </label>
                <ThemedSelect
                  variant="storefront"
                  size="sm"
                  allowDeselect={false}
                  value={branchId}
                  onChange={(v) => v && setBranchId(v)}
                  data={bookableBranches.map((b) => ({
                    value: b.id,
                    label: `${b.name} — ${b.address}`,
                  }))}
                />
              </div>

              {/* Stylish Theme-Aware Date Calendar Selector */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold" style={{ color: palette.muted }}>
                  Дата визита
                </label>
                <button
                  type="button"
                  onClick={() => setCalendarOpen((v) => !v)}
                  className="flex h-11 w-full items-center justify-between rounded-2xl px-3.5 text-sm font-semibold transition-colors"
                  style={{
                    backgroundColor: palette.inputBg,
                    border: calendarOpen ? `1.5px solid ${palette.accent}` : `1px solid ${palette.border}`,
                    color: palette.inputText,
                  }}
                >
                  <span className="inline-flex items-center gap-2">
                    <CalendarIcon size={17} style={{ color: palette.accent }} />
                    <span>{formatDateRu(date)}</span>
                  </span>
                  <span className="text-[11px] font-semibold" style={{ color: palette.accent }}>
                    {calendarOpen ? 'Скрыть' : 'Изменить'}
                  </span>
                </button>

                {calendarOpen && (
                  <div
                    className="rounded-2xl p-3.5 space-y-2.5"
                    style={{
                      backgroundColor: palette.surfaceMuted,
                      border: `1px solid ${palette.border}`,
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => {
                          if (calMonth === 0) {
                            setCalMonth(11);
                            setCalYear((y) => y - 1);
                          } else {
                            setCalMonth((m) => m - 1);
                          }
                        }}
                        className="flex h-8 w-8 items-center justify-center rounded-xl"
                        style={{ backgroundColor: palette.surface, border: `1px solid ${palette.border}`, color: palette.heading }}
                      >
                        <AltArrowLeftIcon size={15} />
                      </button>
                      <span className="text-xs font-bold" style={{ color: palette.heading }}>
                        {MONTH_NAMES[calMonth]} {calYear}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (calMonth === 11) {
                            setCalMonth(0);
                            setCalYear((y) => y + 1);
                          } else {
                            setCalMonth((m) => m + 1);
                          }
                        }}
                        className="flex h-8 w-8 items-center justify-center rounded-xl"
                        style={{ backgroundColor: palette.surface, border: `1px solid ${palette.border}`, color: palette.heading }}
                      >
                        <AltArrowRightIcon size={15} />
                      </button>
                    </div>

                    <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase" style={{ color: palette.muted }}>
                      {WEEKDAY_LABELS.map((w) => (
                        <div key={w} className="py-0.5">{w}</div>
                      ))}
                    </div>

                    <div className="grid grid-cols-7 gap-1">
                      {calendarCells.map((day, i) => {
                        if (!day) return <div key={`e-${i}`} className="h-9" />;
                        const iso = toIsoDate(calYear, calMonth, day);
                        const disabled = isDateDisabled(iso);
                        const selected = iso === date;
                        const isToday = iso === todayIso;
                        return (
                          <button
                            key={iso}
                            type="button"
                            disabled={disabled}
                            onClick={() => {
                              setDate(iso);
                              setCalendarOpen(false);
                            }}
                            className="h-9 rounded-xl text-xs font-bold transition-all disabled:cursor-not-allowed"
                            style={{
                              backgroundColor: selected
                                ? palette.accent
                                : isToday
                                  ? palette.accentSoft
                                  : palette.surface,
                              color: selected
                                ? palette.accentText
                                : disabled
                                  ? palette.muted
                                  : palette.heading,
                              border: isToday && !selected
                                ? `1.5px solid ${palette.accent}`
                                : `1px solid ${selected ? palette.accent : palette.border}`,
                              opacity: disabled ? 0.35 : 1,
                              textDecoration: disabled && effectiveSettings.blackoutDates.includes(iso) ? 'line-through' : 'none',
                            }}
                          >
                            {day}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Guests & Duration */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold" style={{ color: palette.muted }}>
                    Гостей
                  </label>
                  <div
                    className="flex h-11 items-center justify-between rounded-2xl px-2"
                    style={{ backgroundColor: palette.inputBg, border: `1px solid ${palette.border}` }}
                  >
                    <button
                      type="button"
                      onClick={() => setPartySize((n) => Math.max(1, n - 1))}
                      className="flex h-8 w-8 items-center justify-center rounded-xl text-base font-bold"
                      style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
                    >
                      −
                    </button>
                    <span className="inline-flex items-center gap-1.5 text-sm font-bold" style={{ color: palette.heading }}>
                      <UsersGroupRoundedIcon size={15} style={{ color: palette.accent }} />
                      {partySize}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPartySize((n) => Math.min(effectiveSettings.maxGuests || 12, n + 1))}
                      className="flex h-8 w-8 items-center justify-center rounded-xl text-base font-bold"
                      style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
                    >
                      +
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold" style={{ color: palette.muted }}>
                    Длительность
                  </label>
                  <ThemedSelect
                    variant="storefront"
                    size="sm"
                    allowDeselect={false}
                    value={String(durationMinutes)}
                    onChange={(v) => v && setDurationMinutes(Number(v))}
                    data={effectiveSettings.durationOptions.map((d) => ({
                      value: String(d),
                      label: formatDurationRu(d),
                    }))}
                  />
                </div>
              </div>

              {/* Collapsible Alarm-Clock Time Wheel Picker (Zero Flicker!) */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold" style={{ color: palette.muted }}>
                  Время визита
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setDraftHour(selectedHour);
                    setDraftMinute(selectedMinute);
                    setTimePickerOpen((v) => !v);
                  }}
                  className="flex h-11 w-full items-center justify-between gap-2 rounded-2xl px-3.5 text-sm font-semibold transition-colors"
                  style={{
                    backgroundColor: palette.inputBg,
                    border: timePickerOpen ? `1.5px solid ${palette.accent}` : `1px solid ${palette.border}`,
                    color: palette.inputText,
                  }}
                >
                  <span className="inline-flex items-center gap-2">
                    <ClockCircleIcon size={17} style={{ color: palette.accent }} />
                    <span className="font-mono-tabular font-bold">{selectedTime}</span>
                  </span>
                  <div className="flex items-center gap-2">
                    <span
                      className="rounded-full px-2.5 py-0.5 text-[10.5px] font-bold"
                      style={{
                        backgroundColor: checkingSlots
                          ? palette.surfaceMuted
                          : selectedSlotInfo && !selectedSlotInfo.available
                            ? `color-mix(in srgb, ${palette.warning} 18%, transparent)`
                            : `color-mix(in srgb, ${palette.success} 16%, transparent)`,
                        color: checkingSlots
                          ? palette.muted
                          : selectedSlotInfo && !selectedSlotInfo.available
                            ? palette.warning
                            : palette.success,
                      }}
                    >
                      {checkingSlots
                        ? 'Проверяем…'
                        : selectedSlotInfo && !selectedSlotInfo.available
                          ? 'Загрузка'
                          : 'Свободно'}
                    </span>
                    <span className="text-[11px] font-semibold" style={{ color: palette.accent }}>
                      {timePickerOpen ? 'Скрыть' : 'Выбрать'}
                    </span>
                  </div>
                </button>

                {timePickerOpen && (
                  <div
                    className="rounded-2xl p-3.5 space-y-3"
                    style={{
                      backgroundColor: palette.bg,
                      border: `1px solid ${palette.border}`,
                    }}
                  >
                    <div className="flex items-center justify-center gap-3">
                      <StorefrontWheelCol
                        items={openBounds.hours}
                        value={draftHour}
                        onChange={setDraftHour}
                        label="Часы"
                        palette={palette}
                      />
                      <span className="mt-4 text-xl font-black" style={{ color: palette.accent }}>
                        :
                      </span>
                      <StorefrontWheelCol
                        items={openBounds.minutes}
                        value={draftMinute}
                        onChange={setDraftMinute}
                        label="Минуты"
                        palette={palette}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedHour(draftHour);
                        setSelectedMinute(draftMinute);
                        setTimePickerOpen(false);
                      }}
                      className="h-10 w-full rounded-full text-xs font-bold transition-transform active:scale-[0.99]"
                      style={{ backgroundColor: palette.accent, color: palette.accentText }}
                    >
                      Подтвердить ({String(draftHour).padStart(2, '0')}:{String(draftMinute).padStart(2, '0')})
                    </button>
                  </div>
                )}
              </div>

              {/* Contact Info */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <input
                  type="text"
                  required
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  placeholder="Ваше имя"
                  className="sf-input h-11 rounded-2xl px-3.5 text-sm outline-none"
                  style={{
                    backgroundColor: palette.inputBg,
                    border: `1px solid ${palette.border}`,
                    color: palette.inputText,
                  }}
                />
                <input
                  type="tel"
                  required
                  value={guestPhone}
                  onChange={(e) => setGuestPhone(e.target.value)}
                  placeholder="+7 (999) 000-00-00"
                  className="sf-input h-11 rounded-2xl px-3.5 text-sm outline-none"
                  style={{
                    backgroundColor: palette.inputBg,
                    border: `1px solid ${palette.border}`,
                    color: palette.inputText,
                  }}
                />
              </div>

              <input
                type="text"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Пожелания (у окна, детский стульчик, день рождения…)"
                className="sf-input h-10 w-full rounded-2xl px-3.5 text-xs outline-none"
                style={{
                  backgroundColor: palette.inputBg,
                  border: `1px solid ${palette.border}`,
                  color: palette.inputText,
                }}
              />

              {effectiveSettings.guestPolicyNote && (
                <p className="text-[11px] leading-relaxed" style={{ color: palette.muted }}>
                  {effectiveSettings.guestPolicyNote}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="flex h-12 w-full items-center justify-center rounded-full text-sm font-bold shadow-md transition-transform active:scale-[0.99] disabled:opacity-50"
                style={{ backgroundColor: palette.accent, color: palette.accentText }}
              >
                {submitting ? 'Бронируем столик…' : `Забронировать на ${selectedTime}`}
              </button>
            </form>
          ) : (
            /* LOOKUP + ACTIVE BOOKINGS ONLY (max 2 + "Ещё" if > 2) */
            <div className="space-y-4">
              {activeBookings.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-bold uppercase tracking-wider" style={{ color: palette.muted }}>
                      Активные брони ({activeBookings.length})
                    </div>
                    {activeBookings.length > 2 && onOpenAllBookings && (
                      <button
                        type="button"
                        onClick={onOpenAllBookings}
                        className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold transition-opacity hover:opacity-85"
                        style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                      >
                        <span>Ещё</span>
                        <AltArrowRightIcon size={13} />
                      </button>
                    )}
                  </div>
                  <div className="space-y-2">
                    {activeBookings.slice(0, 2).map((item) => (
                      <div
                        key={item.confirmationCode}
                        className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl p-3"
                        style={{
                          backgroundColor: palette.surfaceMuted,
                          border: `1px solid ${palette.border}`,
                        }}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono-tabular text-xs font-extrabold" style={{ color: palette.heading }}>
                              {item.confirmationCode}
                            </span>
                            <span
                              className="rounded-full px-2 py-0.5 text-[10px] font-bold"
                              style={{
                                backgroundColor: palette.accentSoft,
                                color: palette.accent,
                              }}
                            >
                              {PUBLIC_BOOKING_STATUS_LABELS[item.status]}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px]" style={{ color: palette.muted }}>
                            {item.branchName} · {formatBookingDateRu(item.reservationDate)}, {item.startTime} · {item.partySize} чел.
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void performLookup(item.confirmationCode, item.phoneLast4)}
                            className="h-8 rounded-full px-3 text-[11px] font-bold"
                            style={{ backgroundColor: palette.accent, color: palette.accentText }}
                          >
                            Проверить
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCancelReservation(item.confirmationCode, item.phoneLast4)}
                            className="h-8 rounded-full px-2.5 text-[11px] font-semibold"
                            style={{
                              backgroundColor: `color-mix(in srgb, ${palette.danger} 14%, transparent)`,
                              color: palette.danger,
                            }}
                          >
                            Отменить
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Manual search form */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void performLookup(lookupCode, lookupPhoneLast4);
                }}
                className="space-y-3 rounded-2xl p-4"
                style={{
                  backgroundColor: palette.bg,
                  border: `1px solid ${palette.border}`,
                }}
              >
                <div className="flex items-center gap-1.5 text-xs font-bold" style={{ color: palette.heading }}>
                  <MagnifierIcon size={15} style={{ color: palette.accent }} />
                  <span>Поиск по коду брони</span>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <input
                    type="text"
                    required
                    value={lookupCode}
                    onChange={(e) => setLookupCode(e.target.value.toUpperCase())}
                    placeholder="Код брони (напр. RSV-8421)"
                    className="sf-input h-10 rounded-xl px-3 font-mono-tabular text-xs outline-none"
                    style={{
                      backgroundColor: palette.inputBg,
                      border: `1px solid ${palette.border}`,
                      color: palette.inputText,
                    }}
                  />
                  <input
                    type="text"
                    required
                    maxLength={4}
                    value={lookupPhoneLast4}
                    onChange={(e) => setLookupPhoneLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="Посл. 4 цифры телефона"
                    className="sf-input h-10 rounded-xl px-3 font-mono-tabular text-xs outline-none"
                    style={{
                      backgroundColor: palette.inputBg,
                      border: `1px solid ${palette.border}`,
                      color: palette.inputText,
                    }}
                  />
                </div>
                <button
                  type="submit"
                  disabled={lookupLoading}
                  className="h-10 w-full rounded-full text-xs font-bold transition-transform active:scale-[0.99] disabled:opacity-50"
                  style={{ backgroundColor: palette.accent, color: palette.accentText }}
                >
                  {lookupLoading ? 'Ищем бронь…' : 'Найти бронирование'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
