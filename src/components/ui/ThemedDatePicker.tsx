import React, { useEffect, useMemo, useState } from 'react';
import { Popover } from '@mantine/core';
import {
  AltArrowLeftIcon,
  AltArrowRightIcon,
  CalendarIcon,
  CloseMarkIcon,
} from '../icons/SolarIcons';

export interface ThemedDatePickerProps {
  value: string; // YYYY-MM-DD or ''
  onChange: (isoDate: string) => void;
  variant?: 'admin' | 'storefront';
  placeholder?: string;
  clearable?: boolean;
  disabled?: boolean;
  minDate?: string;
  maxDate?: string;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
  id?: string;
  'aria-label'?: string;
}

const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const MONTHS = [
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

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toIsoDate(year: number, month0: number, day: number): string {
  return `${year}-${pad2(month0 + 1)}-${pad2(day)}`;
}

function getTodayIso(): string {
  const d = new Date();
  return toIsoDate(d.getFullYear(), d.getMonth(), d.getDate());
}

function parseIsoDate(iso: string): { y: number; m0: number; d: number } | null {
  const m = (iso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const m0 = Number(m[2]) - 1;
  const d = Number(m[3]);
  if (m0 < 0 || m0 > 11 || d < 1 || d > 31) return null;
  return { y, m0, d };
}

function formatDisplayDate(iso: string): string {
  const parsed = parseIsoDate(iso);
  if (!parsed) return '';
  return `${pad2(parsed.d)}.${pad2(parsed.m0 + 1)}.${parsed.y}`;
}

export function ThemedDatePicker({
  value,
  onChange,
  variant = 'admin',
  placeholder = 'Выберите дату',
  clearable = true,
  disabled = false,
  minDate,
  maxDate,
  size = 'sm',
  className = '',
  id,
  'aria-label': ariaLabel,
}: ThemedDatePickerProps) {
  const isStorefront = variant === 'storefront';
  const [opened, setOpened] = useState(false);
  const [pickingYear, setPickingYear] = useState(false);

  const todayIso = useMemo(() => getTodayIso(), []);
  const parsedVal = useMemo(() => parseIsoDate(value), [value]);

  const now = useMemo(() => new Date(), []);
  const [viewYear, setViewYear] = useState<number>(parsedVal?.y ?? now.getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(parsedVal?.m0 ?? now.getMonth());

  useEffect(() => {
    if (opened) {
      const p = parseIsoDate(value);
      if (p) {
        setViewYear(p.y);
        setViewMonth(p.m0);
      } else {
        const t = new Date();
        setViewYear(t.getFullYear());
        setViewMonth(t.getMonth());
      }
      setPickingYear(false);
    }
  }, [opened, value]);

  const tokens = useMemo(() => {
    if (isStorefront) {
      return {
        inputBg: 'var(--sf-input-bg, var(--sf-surface-muted, var(--sf-surface)))',
        surface: 'var(--sf-surface)',
        section: 'var(--sf-surface-muted, var(--sf-surface))',
        border: 'var(--sf-border)',
        heading: 'var(--sf-heading)',
        text: 'var(--sf-input-text, var(--sf-heading))',
        muted: 'var(--sf-muted)',
        accent: 'var(--sf-accent)',
        accentText: 'var(--sf-accent-text, #ffffff)',
        accentSoft: 'var(--sf-accent-soft, rgba(99,102,241,0.14))',
      };
    }
    return {
      inputBg: 'var(--restavo-section)',
      surface: 'var(--restavo-surface)',
      section: 'var(--restavo-section)',
      border: 'var(--restavo-border)',
      heading: 'var(--restavo-heading)',
      text: 'var(--restavo-heading)',
      muted: 'var(--restavo-muted)',
      accent: 'var(--restavo-accent)',
      accentText: 'var(--restavo-accent-contrast, #ffffff)',
      accentSoft: 'color-mix(in srgb, var(--restavo-accent) 14%, transparent)',
    };
  }, [isStorefront]);

  const heightCls = size === 'xs' ? 'h-8 text-xs' : size === 'md' ? 'h-11 text-sm' : 'h-9.5 text-xs';

  const cells = useMemo(() => {
    const first = new Date(viewYear, viewMonth, 1);
    const offset = (first.getDay() + 6) % 7; // Mon = 0
    const days = new Date(viewYear, viewMonth + 1, 0).getDate();
    const arr: (number | null)[] = [];
    for (let i = 0; i < offset; i++) arr.push(null);
    for (let d = 1; d <= days; d++) arr.push(d);
    return arr;
  }, [viewYear, viewMonth]);

  const years = useMemo(() => {
    const curY = now.getFullYear();
    const minY = minDate ? Number(minDate.slice(0, 4)) || 1930 : 1930;
    const maxY = maxDate ? Number(maxDate.slice(0, 4)) || curY + 5 : curY + 5;
    const list: number[] = [];
    for (let y = maxY; y >= minY; y--) list.push(y);
    return list;
  }, [now, minDate, maxDate]);

  const isDayDisabled = (iso: string): boolean => {
    if (minDate && iso < minDate) return true;
    if (maxDate && iso > maxDate) return true;
    return false;
  };

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const display = formatDisplayDate(value);

  return (
    <Popover
      opened={opened && !disabled}
      onChange={setOpened}
      position="bottom-start"
      withArrow={false}
      shadow="lg"
      withinPortal
      zIndex={500}
      radius="lg"
    >
      <Popover.Target>
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-label={ariaLabel || placeholder}
          onClick={() => setOpened((v) => !v)}
          className={`inline-flex items-center justify-between gap-2 rounded-xl px-3 font-medium transition-colors disabled:opacity-50 ${heightCls} ${className}`}
          style={{
            backgroundColor: tokens.inputBg,
            border: opened ? `1.5px solid ${tokens.accent}` : `1px solid ${tokens.border}`,
            color: display ? tokens.text : tokens.muted,
          }}
        >
          <span className="inline-flex min-w-0 items-center gap-2 truncate">
            <CalendarIcon size={15} style={{ color: tokens.accent }} className="shrink-0" />
            <span className="font-mono-tabular truncate">{display || placeholder}</span>
          </span>
          {clearable && value && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              aria-label="Очистить дату"
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
              }}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full opacity-60 transition-opacity hover:opacity-100"
              style={{ color: tokens.muted }}
            >
              <CloseMarkIcon size={11} />
            </span>
          )}
        </button>
      </Popover.Target>

      <Popover.Dropdown
        p={0}
        style={{
          backgroundColor: tokens.surface,
          border: `1px solid ${tokens.border}`,
          borderRadius: '16px',
          width: '286px',
          overflow: 'hidden',
        }}
      >
        <div className="p-3 space-y-2.5">
          {/* Header: Prev / Month + Year / Next */}
          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={prevMonth}
              aria-label="Предыдущий месяц"
              className="flex h-8 w-8 items-center justify-center rounded-xl transition-opacity hover:opacity-80"
              style={{
                backgroundColor: tokens.section,
                border: `1px solid ${tokens.border}`,
                color: tokens.heading,
              }}
            >
              <AltArrowLeftIcon size={14} />
            </button>

            <button
              type="button"
              onClick={() => setPickingYear((v) => !v)}
              className="rounded-xl px-2.5 py-1 text-xs font-bold transition-colors"
              style={{
                backgroundColor: pickingYear ? tokens.accentSoft : 'transparent',
                color: pickingYear ? tokens.accent : tokens.heading,
              }}
            >
              {MONTHS[viewMonth]} {viewYear} ▾
            </button>

            <button
              type="button"
              onClick={nextMonth}
              aria-label="Следующий месяц"
              className="flex h-8 w-8 items-center justify-center rounded-xl transition-opacity hover:opacity-80"
              style={{
                backgroundColor: tokens.section,
                border: `1px solid ${tokens.border}`,
                color: tokens.heading,
              }}
            >
              <AltArrowRightIcon size={14} />
            </button>
          </div>

          {pickingYear ? (
            <div className="grid max-h-52 grid-cols-4 gap-1 overflow-y-auto pr-0.5">
              {years.map((y) => {
                const active = y === viewYear;
                return (
                  <button
                    key={y}
                    type="button"
                    onClick={() => {
                      setViewYear(y);
                      setPickingYear(false);
                    }}
                    className="font-mono-tabular h-8 rounded-lg text-xs font-semibold transition-all"
                    style={{
                      backgroundColor: active ? tokens.accent : tokens.section,
                      color: active ? tokens.accentText : tokens.heading,
                      border: `1px solid ${active ? tokens.accent : tokens.border}`,
                    }}
                  >
                    {y}
                  </button>
                );
              })}
            </div>
          ) : (
            <>
              {/* Weekday labels */}
              <div
                className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase"
                style={{ color: tokens.muted }}
              >
                {WEEKDAYS.map((w) => (
                  <div key={w} className="py-0.5">
                    {w}
                  </div>
                ))}
              </div>

              {/* Calendar days grid */}
              <div className="grid grid-cols-7 gap-1">
                {cells.map((day, idx) => {
                  if (!day) return <div key={`e-${idx}`} className="h-8" />;
                  const iso = toIsoDate(viewYear, viewMonth, day);
                  const selected = iso === value;
                  const isToday = iso === todayIso;
                  const isDis = isDayDisabled(iso);
                  return (
                    <button
                      key={iso}
                      type="button"
                      disabled={isDis}
                      onClick={() => {
                        onChange(iso);
                        setOpened(false);
                      }}
                      className="font-mono-tabular h-8 rounded-lg text-xs font-semibold transition-all disabled:cursor-not-allowed"
                      style={{
                        backgroundColor: selected
                          ? tokens.accent
                          : isToday
                            ? tokens.accentSoft
                            : 'transparent',
                        color: selected
                          ? tokens.accentText
                          : isDis
                            ? tokens.muted
                            : isToday
                              ? tokens.accent
                              : tokens.heading,
                        border:
                          isToday && !selected
                            ? `1.5px solid ${tokens.accent}`
                            : selected
                              ? `1px solid ${tokens.accent}`
                              : '1px solid transparent',
                        opacity: isDis ? 0.35 : 1,
                      }}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {/* Footer actions */}
          <div
            className="flex items-center justify-between gap-2 pt-2"
            style={{ borderTop: `1px solid ${tokens.border}` }}
          >
            {clearable ? (
              <button
                type="button"
                onClick={() => {
                  onChange('');
                  setOpened(false);
                }}
                className="rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-opacity hover:opacity-80"
                style={{ color: tokens.muted }}
              >
                Очистить
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              disabled={isDayDisabled(todayIso)}
              onClick={() => {
                onChange(todayIso);
                setOpened(false);
              }}
              className="rounded-lg px-2.5 py-1 text-[11px] font-bold transition-opacity hover:opacity-85 disabled:opacity-40"
              style={{
                backgroundColor: tokens.accentSoft,
                color: tokens.accent,
              }}
            >
              Сегодня
            </button>
          </div>
        </div>
      </Popover.Dropdown>
    </Popover>
  );
}
