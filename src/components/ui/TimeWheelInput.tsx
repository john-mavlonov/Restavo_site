import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Popover } from '@mantine/core';
import { ClockCircleIcon, CloseMarkIcon } from '../icons/SolarIcons';

export interface TimeWheelInputProps {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  placeholder?: string;
  clearable?: boolean;
  disabled?: boolean;
  minuteStep?: 1 | 5 | 10 | 15;
  className?: string;
  'aria-label'?: string;
}

const ITEM_HEIGHT = 34;
const VISIBLE_ITEMS = 5;
const WHEEL_HEIGHT = ITEM_HEIGHT * VISIBLE_ITEMS;
const PAD_Y = ITEM_HEIGHT * 2;

function parseTime(raw: string): { hour: number; minute: number } | null {
  const m = raw?.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hour = Math.min(23, Math.max(0, Number(m[1])));
  const minute = Math.min(59, Math.max(0, Number(m[2])));
  return { hour, minute };
}

function formatTime(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

interface WheelColumnProps {
  items: number[];
  selectedValue: number;
  onSelect: (val: number) => void;
  unitLabel: string;
}

function WheelColumn({ items, selectedValue, onSelect, unitLabel }: WheelColumnProps) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const scrollTimerRef = useRef<number | null>(null);
  const isProgrammaticRef = useRef(false);

  const selectedIndex = useMemo(() => {
    const exact = items.indexOf(selectedValue);
    if (exact >= 0) return exact;
    let bestIdx = 0;
    let bestDiff = Infinity;
    items.forEach((v, idx) => {
      const d = Math.abs(v - selectedValue);
      if (d < bestDiff) {
        bestDiff = d;
        bestIdx = idx;
      }
    });
    return bestIdx;
  }, [items, selectedValue]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const targetTop = selectedIndex * ITEM_HEIGHT;
    if (Math.abs(el.scrollTop - targetTop) > 2) {
      isProgrammaticRef.current = true;
      el.scrollTo({ top: targetTop, behavior: 'smooth' });
      window.setTimeout(() => {
        isProgrammaticRef.current = false;
      }, 220);
    }
  }, [selectedIndex]);

  const handleScroll = () => {
    if (isProgrammaticRef.current) return;
    if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = window.setTimeout(() => {
      const el = listRef.current;
      if (!el) return;
      const idx = Math.round(el.scrollTop / ITEM_HEIGHT);
      const clamped = Math.max(0, Math.min(items.length - 1, idx));
      if (items[clamped] !== selectedValue) {
        onSelect(items[clamped]);
      }
    }, 90);
  };

  return (
    <div className="flex flex-col items-center">
      <div
        className="mb-1 text-[10px] font-bold uppercase tracking-wider"
        style={{ color: 'var(--restavo-muted)' }}
      >
        {unitLabel}
      </div>
      <div
        className="relative w-[78px] overflow-hidden rounded-xl"
        style={{
          height: `${WHEEL_HEIGHT}px`,
          backgroundColor: 'var(--restavo-section)',
          border: '1px solid var(--restavo-border)',
        }}
      >
        {/* Center Alarm-Clock Selection Band */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-1.5 z-10 rounded-lg"
          style={{
            top: `${PAD_Y}px`,
            height: `${ITEM_HEIGHT}px`,
            backgroundColor: 'var(--restavo-accent-soft)',
            border: '1px solid color-mix(in srgb, var(--restavo-accent) 42%, transparent)',
          }}
        />
        {/* Top & Bottom Fade Masks */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-20 h-10"
          style={{
            background: 'linear-gradient(180deg, var(--restavo-section) 10%, transparent 100%)',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-10"
          style={{
            background: 'linear-gradient(0deg, var(--restavo-section) 10%, transparent 100%)',
          }}
        />

        <div
          ref={listRef}
          onScroll={handleScroll}
          className="relative z-10 h-full overflow-y-auto snap-y snap-mandatory"
          style={{
            scrollbarWidth: 'none',
            paddingTop: `${PAD_Y}px`,
            paddingBottom: `${PAD_Y}px`,
          }}
        >
          {items.map((val, idx) => {
            const isSelected = idx === selectedIndex;
            return (
              <button
                key={val}
                type="button"
                onClick={() => {
                  onSelect(val);
                  listRef.current?.scrollTo({ top: idx * ITEM_HEIGHT, behavior: 'smooth' });
                }}
                className="flex w-full snap-center items-center justify-center font-mono-tabular transition-all"
                style={{
                  height: `${ITEM_HEIGHT}px`,
                  fontSize: isSelected ? '16px' : '13px',
                  fontWeight: isSelected ? 800 : 500,
                  color: isSelected ? 'var(--restavo-accent)' : 'var(--restavo-muted)',
                  opacity: isSelected ? 1 : 0.65,
                }}
              >
                {String(val).padStart(2, '0')}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function TimeWheelInput({
  value,
  onChange,
  label,
  placeholder = 'Выбрать время',
  clearable = false,
  disabled = false,
  minuteStep = 5,
  className = '',
  'aria-label': ariaLabel,
}: TimeWheelInputProps) {
  const [opened, setOpened] = useState(false);
  const parsed = useMemo(() => parseTime(value), [value]);
  const [exactMinutes, setExactMinutes] = useState(minuteStep === 1);

  const hours = useMemo(() => Array.from({ length: 24 }, (_, i) => i), []);
  const minutes = useMemo(() => {
    const step = exactMinutes ? 1 : minuteStep;
    const arr: number[] = [];
    for (let m = 0; m < 60; m += step) arr.push(m);
    if (parsed && !arr.includes(parsed.minute)) {
      arr.push(parsed.minute);
      arr.sort((a, b) => a - b);
    }
    return arr;
  }, [exactMinutes, minuteStep, parsed]);

  const currentHour = parsed?.hour ?? 10;
  const currentMinute = parsed?.minute ?? 0;

  const commit = (h: number, m: number) => {
    onChange(formatTime(h, m));
  };

  return (
    <div className={className}>
      {label && (
        <label
          className="mb-1 block text-xs font-semibold"
          style={{ color: 'var(--restavo-heading)' }}
        >
          {label}
        </label>
      )}
      <Popover
        opened={opened && !disabled}
        onChange={setOpened}
        position="bottom-start"
        shadow="lg"
        radius="lg"
        withinPortal
        zIndex={420}
      >
        <Popover.Target>
          <div className="relative flex items-center">
            <button
              type="button"
              disabled={disabled}
              aria-label={ariaLabel || label || 'Выбор времени'}
              onClick={() => {
                if (!disabled) {
                  if (!parsed) {
                    commit(currentHour, currentMinute);
                  }
                  setOpened((o) => !o);
                }
              }}
              className="flex h-10 w-full items-center justify-between gap-2 rounded-xl px-3 text-left text-sm transition-colors disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: opened
                  ? '1.5px solid var(--restavo-accent)'
                  : '1px solid var(--restavo-border)',
                color: parsed ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
              }}
            >
              <span className="font-mono-tabular font-semibold">
                {parsed ? formatTime(parsed.hour, parsed.minute) : placeholder}
              </span>
              <ClockCircleIcon
                size={16}
                style={{ color: opened ? 'var(--restavo-accent)' : 'var(--restavo-muted)' }}
                className={clearable && parsed ? 'mr-5 shrink-0' : 'shrink-0'}
              />
            </button>
            {clearable && parsed && !disabled && (
              <button
                type="button"
                aria-label="Очистить время"
                onClick={(e) => {
                  e.stopPropagation();
                  onChange('');
                  setOpened(false);
                }}
                className="absolute right-2 flex h-6 w-6 items-center justify-center rounded-md transition-colors hover:opacity-80"
                style={{ color: 'var(--restavo-muted)' }}
              >
                <CloseMarkIcon size={13} />
              </button>
            )}
          </div>
        </Popover.Target>

        <Popover.Dropdown
          p="sm"
          style={{
            backgroundColor: 'var(--restavo-surface)',
            border: '1px solid var(--restavo-border)',
            color: 'var(--restavo-text)',
          }}
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div
                className="font-mono-tabular text-base font-extrabold"
                style={{ color: 'var(--restavo-heading)' }}
              >
                {formatTime(currentHour, currentMinute)}
              </div>
              {minuteStep !== 1 && (
                <button
                  type="button"
                  onClick={() => setExactMinutes((v) => !v)}
                  className="rounded-lg px-2 py-0.5 text-[10.5px] font-semibold transition-colors"
                  style={{
                    backgroundColor: exactMinutes ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
                    color: exactMinutes ? 'var(--restavo-accent)' : 'var(--restavo-muted)',
                    border: '1px solid var(--restavo-border)',
                  }}
                >
                  {exactMinutes ? 'Шаг 1 мин' : `Шаг ${minuteStep} мин`}
                </button>
              )}
            </div>

            <div className="flex items-center justify-center gap-2.5">
              <WheelColumn
                items={hours}
                selectedValue={currentHour}
                onSelect={(h) => commit(h, currentMinute)}
                unitLabel="Часы"
              />
              <span
                className="mt-4 text-lg font-black"
                style={{ color: 'var(--restavo-accent)' }}
              >
                :
              </span>
              <WheelColumn
                items={minutes}
                selectedValue={currentMinute}
                onSelect={(m) => commit(currentHour, m)}
                unitLabel="Минуты"
              />
            </div>

            {/* Quick minute presets + Done */}
            <div className="flex items-center justify-between gap-1.5 pt-1" style={{ borderTop: '1px solid var(--restavo-border)' }}>
              <div className="flex items-center gap-1">
                {[0, 15, 30, 45].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => commit(currentHour, m)}
                    className="rounded-md px-1.5 py-1 font-mono-tabular text-[10.5px] font-semibold transition-colors"
                    style={{
                      backgroundColor:
                        currentMinute === m ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
                      color:
                        currentMinute === m ? 'var(--restavo-accent)' : 'var(--restavo-muted)',
                    }}
                  >
                    :{String(m).padStart(2, '0')}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setOpened(false)}
                className="rounded-lg px-3 py-1 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--restavo-accent)',
                  color: '#FFFFFF',
                }}
              >
                Готово
              </button>
            </div>
          </div>
        </Popover.Dropdown>
      </Popover>
    </div>
  );
}
