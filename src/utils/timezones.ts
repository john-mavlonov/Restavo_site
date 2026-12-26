export interface TimezoneOption {
  value: string;
  label: string;
  shortLabel: string;
}

export const BRANCH_TIMEZONE_OPTIONS: TimezoneOption[] = [
  { value: 'Europe/Kaliningrad', label: 'Калининград (UTC+2)', shortLabel: 'Калининград, UTC+2' },
  { value: 'Europe/Moscow', label: 'Москва / Санкт-Петербург (UTC+3)', shortLabel: 'Москва, UTC+3' },
  { value: 'Europe/Minsk', label: 'Минск (UTC+3)', shortLabel: 'Минск, UTC+3' },
  { value: 'Europe/Samara', label: 'Самара (UTC+4)', shortLabel: 'Самара, UTC+4' },
  { value: 'Asia/Yekaterinburg', label: 'Екатеринбург / Челябинск / Уфа (UTC+5)', shortLabel: 'Екатеринбург, UTC+5' },
  { value: 'Asia/Almaty', label: 'Алматы / Астана (UTC+5)', shortLabel: 'Алматы, UTC+5' },
  { value: 'Asia/Tashkent', label: 'Ташкент (UTC+5)', shortLabel: 'Ташкент, UTC+5' },
  { value: 'Asia/Omsk', label: 'Омск (UTC+6)', shortLabel: 'Омск, UTC+6' },
  { value: 'Asia/Novosibirsk', label: 'Новосибирск / Томск / Барнаул (UTC+7)', shortLabel: 'Новосибирск, UTC+7' },
  { value: 'Asia/Krasnoyarsk', label: 'Красноярск / Кемерово (UTC+7)', shortLabel: 'Красноярск, UTC+7' },
  { value: 'Asia/Irkutsk', label: 'Иркутск / Улан-Удэ (UTC+8)', shortLabel: 'Иркутск, UTC+8' },
  { value: 'Asia/Yakutsk', label: 'Якутск / Чита (UTC+9)', shortLabel: 'Якутск, UTC+9' },
  { value: 'Asia/Vladivostok', label: 'Владивосток / Хабаровск (UTC+10)', shortLabel: 'Владивосток, UTC+10' },
  { value: 'Asia/Magadan', label: 'Магадан / Сахалин (UTC+11)', shortLabel: 'Магадан, UTC+11' },
  { value: 'Asia/Kamchatka', label: 'Петропавловск-Камчатский (UTC+12)', shortLabel: 'Камчатка, UTC+12' },
];

export function getTimezoneShortLabel(tz?: string): string {
  const clean = (tz || 'Europe/Moscow').trim();
  const found = BRANCH_TIMEZONE_OPTIONS.find((o) => o.value === clean);
  return found ? found.shortLabel : clean;
}

export function getBrowserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    return '';
  }
}

export function getZonedDateParts(tz?: string, now: Date = new Date()): {
  year: number;
  month: number; // 1..12
  day: number;
  hour: number;
  minute: number;
  isoDate: string;
} {
  const safeTz = (tz || 'Europe/Moscow').trim();
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: safeTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0');
    const year = get('year');
    const month = get('month');
    const day = get('day');
    const rawHour = get('hour');
    const hour = rawHour === 24 ? 0 : rawHour;
    const minute = get('minute');
    return {
      year,
      month,
      day,
      hour,
      minute,
      isoDate: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    };
  } catch {
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const day = now.getDate();
    return {
      year,
      month,
      day,
      hour: now.getHours(),
      minute: now.getMinutes(),
      isoDate: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    };
  }
}
