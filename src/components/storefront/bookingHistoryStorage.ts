import type { TableReservationStatus } from '../../types/domain';

export interface StoredBookingHistoryItem {
  confirmationCode: string;
  phoneLast4: string;
  branchName: string;
  reservationDate: string;
  startTime: string;
  partySize: number;
  tableNumber?: string | null;
  status: TableReservationStatus;
  savedAt: string;
}

const BOOKING_HISTORY_KEY = 'restavo_guest_booking_history_v1';

export const PUBLIC_BOOKING_STATUS_LABELS: Record<TableReservationStatus, string> = {
  pending: 'Ожидает подтверждения',
  confirmed: 'Бронь подтверждена',
  seated: 'Вы уже за столом',
  completed: 'Визит завершён',
  cancelled: 'Бронь отменена',
  no_show: 'Неявка',
};

export function readBookingHistory(): StoredBookingHistoryItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(BOOKING_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 30) : [];
  } catch {
    return [];
  }
}

export function writeBookingHistory(items: StoredBookingHistoryItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BOOKING_HISTORY_KEY, JSON.stringify(items.slice(0, 30)));
  } catch {
    // ignore storage errors
  }
}

/**
 * Returns true only if the reservation is active (pending/confirmed/seated)
 * AND its scheduled date+time has not passed yet.
 */
export function isActiveFutureBooking(item: StoredBookingHistoryItem, nowMs: number = Date.now()): boolean {
  if (item.status === 'cancelled' || item.status === 'completed' || item.status === 'no_show') {
    return false;
  }
  const mDate = item.reservationDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const mTime = item.startTime.match(/^(\d{1,2}):(\d{2})$/);
  if (!mDate || !mTime) return false;
  const scheduled = new Date(
    Number(mDate[1]),
    Number(mDate[2]) - 1,
    Number(mDate[3]),
    Number(mTime[1]),
    Number(mTime[2]),
    0,
    0,
  );
  // Allow 30 minutes grace after start time (e.g. seated / arriving)
  return scheduled.getTime() + 30 * 60_000 >= nowMs;
}

export function formatBookingDateRu(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', weekday: 'short' });
}
