import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import type { PreorderSlotOption } from '../../types/domain';
import type { StorefrontPalette } from './storefrontTypes';
import { AppIcon } from '../icons/AppIcon';

interface IosWheelTimePickerProps {
  slots: PreorderSlotOption[];
  value: string;
  onChange: (slotValue: string) => void;
  palette: StorefrontPalette;
  /** Controlled solely by Admin Panel (default true). Guests cannot toggle it. */
  soundEnabled?: boolean;
  mode?: 'asap' | 'scheduled';
  onSelectAsap?: () => void;
  onSelectScheduled?: () => void;
  etaLabel?: string;
}

const ITEM_HEIGHT = 42;
const VISIBLE_ITEMS = 5;
const WHEEL_HEIGHT = ITEM_HEIGHT * VISIBLE_ITEMS; // 210px
const SPACER_HEIGHT = ITEM_HEIGHT * Math.floor(VISIBLE_ITEMS / 2); // 84px

/**
 * Synthesizes a subtle, crisp iPhone alarm-wheel mechanical tick via Web Audio API.
 * Zero external audio assets, zero latency.
 */
function playIosWheelTick(audioCtxRef: React.MutableRefObject<AudioContext | null>) {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioCtx();
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const now = ctx.currentTime;

    // Two-layer micro-click (crisp transient + soft wooden body) closely mimicking iOS UIPickerView
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1320, now);
    osc.frequency.exponentialRampToValueAtTime(380, now + 0.011);

    gain.gain.setValueAtTime(0.07, now);
    gain.gain.exponentialRampToValueAtTime(0.0006, now + 0.014);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.016);
  } catch {
    // Ignore autoplay/Web Audio restrictions silently
  }

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(6);
    }
  } catch {
    // Ignore unsupported haptics
  }
}

interface WheelColumnProps {
  items: { key: string; label: string }[];
  selectedIndex: number;
  onSelectIndex: (idx: number) => void;
  palette: StorefrontPalette;
  ariaLabel: string;
  align?: 'left' | 'center' | 'right';
}

function WheelColumn({
  items,
  selectedIndex,
  onSelectIndex,
  palette,
  ariaLabel,
  align = 'center',
}: WheelColumnProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const programmaticRef = useRef(false);
  const lastReportedRef = useRef(selectedIndex);
  const snapTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const targetTop = Math.max(0, selectedIndex) * ITEM_HEIGHT;
    if (Math.abs(el.scrollTop - targetTop) > 2) {
      programmaticRef.current = true;
      el.scrollTo({ top: targetTop, behavior: 'smooth' });
      const t = window.setTimeout(() => {
        programmaticRef.current = false;
      }, 220);
      return () => window.clearTimeout(t);
    }
    lastReportedRef.current = selectedIndex;
  }, [selectedIndex, items.length]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el || programmaticRef.current || items.length === 0) return;
    const rawIdx = Math.round(el.scrollTop / ITEM_HEIGHT);
    const clamped = Math.max(0, Math.min(items.length - 1, rawIdx));
    if (clamped !== lastReportedRef.current) {
      lastReportedRef.current = clamped;
      onSelectIndex(clamped);
    }
    if (snapTimerRef.current) window.clearTimeout(snapTimerRef.current);
    snapTimerRef.current = window.setTimeout(() => {
      if (!scrollRef.current) return;
      const snappedTop = lastReportedRef.current * ITEM_HEIGHT;
      if (Math.abs(scrollRef.current.scrollTop - snappedTop) > 1) {
        programmaticRef.current = true;
        scrollRef.current.scrollTo({ top: snappedTop, behavior: 'smooth' });
        window.setTimeout(() => {
          programmaticRef.current = false;
        }, 160);
      }
    }, 95);
  };

  const justifyClass =
    align === 'left' ? 'justify-start pl-4' : align === 'right' ? 'justify-end pr-4' : 'justify-center px-2';

  return (
    <div
      ref={scrollRef}
      onScroll={handleScroll}
      role="listbox"
      aria-label={ariaLabel}
      className="no-scrollbar relative overflow-y-auto overscroll-contain scroll-smooth"
      style={{
        height: WHEEL_HEIGHT,
        scrollSnapType: 'y mandatory',
        WebkitOverflowScrolling: 'touch',
        perspective: '520px',
      }}
    >
      <div style={{ height: SPACER_HEIGHT }} aria-hidden="true" />
      {items.map((item, idx) => {
        const diff = idx - selectedIndex;
        const dist = Math.abs(diff);
        const isSelected = dist === 0;
        const opacity = isSelected ? 1 : dist === 1 ? 0.54 : dist === 2 ? 0.22 : 0.08;
        const scale = isSelected ? 1 : dist === 1 ? 0.91 : 0.82;
        const rotateX = Math.max(-44, Math.min(44, diff * -18));

        return (
          <button
            key={item.key}
            type="button"
            role="option"
            aria-selected={isSelected}
            onClick={() => {
              lastReportedRef.current = idx;
              onSelectIndex(idx);
              scrollRef.current?.scrollTo({ top: idx * ITEM_HEIGHT, behavior: 'smooth' });
            }}
            className={`flex w-full items-center ${justifyClass} text-center transition-all duration-150 tabular-nums`}
            style={{
              height: ITEM_HEIGHT,
              scrollSnapAlign: 'center',
              opacity,
              transform: `rotateX(${rotateX}deg) scale(${scale})`,
              color: isSelected ? palette.heading : palette.muted,
              fontWeight: isSelected ? 700 : 500,
              fontSize: isSelected ? '14.5px' : '13px',
              letterSpacing: isSelected ? '-0.01em' : '0',
            }}
          >
            <span className="truncate">{item.label}</span>
          </button>
        );
      })}
      <div style={{ height: SPACER_HEIGHT }} aria-hidden="true" />
    </div>
  );
}

/**
 * Modern iPhone Alarm-style dual scroll drum picker for pre-order Day & Time slots.
 * Sound is ON by default and governed centrally from Admin Panel (never guest-toggleable).
 * Automatically adapts to Light & Dark storefront theme tokens.
 */
export function IosWheelTimePicker({
  slots,
  value,
  onChange,
  palette,
  soundEnabled = true,
  mode = 'scheduled',
  onSelectAsap,
  onSelectScheduled,
  etaLabel = '~30–40 мин',
}: IosWheelTimePickerProps) {
  const audioCtxRef = useRef<AudioContext | null>(null);

  const dayGroups = useMemo(() => {
    const map = new Map<string, { dayKey: string; dayLabel: string; slots: PreorderSlotOption[] }>();
    for (const s of slots) {
      const existing = map.get(s.dayKey);
      if (existing) {
        existing.slots.push(s);
      } else {
        map.set(s.dayKey, { dayKey: s.dayKey, dayLabel: s.dayLabel, slots: [s] });
      }
    }
    return Array.from(map.values());
  }, [slots]);

  const activeSlot = useMemo(
    () => slots.find((s) => s.value === value) ?? slots[0] ?? null,
    [slots, value],
  );

  const selectedDayIndex = useMemo(() => {
    if (!activeSlot || dayGroups.length === 0) return 0;
    const idx = dayGroups.findIndex((g) => g.dayKey === activeSlot.dayKey);
    return idx >= 0 ? idx : 0;
  }, [dayGroups, activeSlot]);

  const activeDaySlots = dayGroups[selectedDayIndex]?.slots ?? [];

  const selectedTimeIndex = useMemo(() => {
    if (!activeSlot || activeDaySlots.length === 0) return 0;
    const idx = activeDaySlots.findIndex((s) => s.value === activeSlot.value);
    return idx >= 0 ? idx : 0;
  }, [activeDaySlots, activeSlot]);

  const triggerTick = useCallback(() => {
    if (soundEnabled) {
      playIosWheelTick(audioCtxRef);
    }
  }, [soundEnabled]);

  const handleDayChange = (nextDayIdx: number) => {
    const group = dayGroups[nextDayIdx];
    if (!group || group.slots.length === 0) return;
    triggerTick();
    const sameTime = activeSlot
      ? group.slots.find((s) => s.timeLabel === activeSlot.timeLabel)
      : undefined;
    onChange((sameTime ?? group.slots[0]).value);
  };

  const handleTimeChange = (nextTimeIdx: number) => {
    const nextSlot = activeDaySlots[nextTimeIdx];
    if (!nextSlot) return;
    triggerTick();
    onChange(nextSlot.value);
  };

  if (slots.length === 0) {
    return (
      <div
        className="rounded-2xl border px-3.5 py-3 text-xs"
        style={{
          backgroundColor: palette.surfaceMuted,
          borderColor: palette.border,
          color: palette.muted,
        }}
      >
        На ближайшие смены свободных слотов предзаказа пока нет.
      </div>
    );
  }

  const cardRadius = Math.min(20, Math.max(14, palette.radiusPx));
  const lensBg = palette.isDark
    ? `color-mix(in srgb, ${palette.accent} 16%, ${palette.surfaceMuted})`
    : `color-mix(in srgb, ${palette.accent} 10%, ${palette.surfaceMuted})`;
  const lensBorder = `color-mix(in srgb, ${palette.accent} 32%, ${palette.border})`;

  const nativeWheel = (
    <div
      className="overflow-hidden border transition-colors"
      style={{
        backgroundColor: palette.surface,
        borderColor: palette.border,
        borderRadius: `${cardRadius}px`,
        boxShadow: palette.isDark
          ? 'inset 0 1px 0 rgba(255,255,255,0.04)'
          : '0 4px 18px rgba(15, 23, 42, 0.04)',
      }}
    >
      {/* Sleek summary header showing chosen day & interval (no guest sound toggle) */}
      <div
        className="flex items-center justify-between gap-2 border-b px-3.5 py-2.5"
        style={{
          borderColor: palette.border,
          backgroundColor: palette.surfaceMuted,
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg"
            style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
          >
            <AppIcon name="alarm" size={14} section="checkout" />
          </span>
          <span className="truncate text-[12.5px] font-bold tabular-nums" style={{ color: palette.heading }}>
            {activeSlot ? `${activeSlot.dayLabel} · ${activeSlot.timeLabel}` : 'Выберите слот'}
          </span>
        </div>
        <span className="shrink-0 text-[10.5px] font-medium" style={{ color: palette.muted }}>
          Прокрутите барабан
        </span>
      </div>

      {/* Column headers */}
      <div
        className="grid grid-cols-2 border-b px-4 py-1.5 text-[10.5px] font-semibold tracking-wide"
        style={{ borderColor: palette.border, color: palette.muted }}
      >
        <span className="text-center">День</span>
        <span className="text-center">Интервал доставки</span>
      </div>

      {/* Dual cylindrical drum with frosted central selection lens */}
      <div className="relative select-none px-2.5">
        {/* Central floating iOS lens */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-3 top-1/2 -translate-y-1/2 rounded-xl border transition-colors"
          style={{
            height: ITEM_HEIGHT,
            backgroundColor: lensBg,
            borderColor: lensBorder,
          }}
        />
        {/* Subtle vertical divider inside lens */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1/2 z-[6] h-5 w-px -translate-x-1/2 -translate-y-1/2 opacity-40"
          style={{ backgroundColor: palette.border }}
        />

        {/* Smooth top gradient fade */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-10 h-16"
          style={{
            background: `linear-gradient(to bottom, ${palette.surface} 16%, transparent 100%)`,
          }}
        />
        {/* Smooth bottom gradient fade */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-16"
          style={{
            background: `linear-gradient(to top, ${palette.surface} 16%, transparent 100%)`,
          }}
        />

        <div className="relative z-[5] grid grid-cols-2">
          <WheelColumn
            items={dayGroups.map((g) => ({ key: g.dayKey, label: g.dayLabel }))}
            selectedIndex={selectedDayIndex}
            onSelectIndex={handleDayChange}
            palette={palette}
            ariaLabel="Выбор дня предзаказа"
          />
          <WheelColumn
            items={activeDaySlots.map((s) => ({ key: s.value, label: s.timeLabel }))}
            selectedIndex={selectedTimeIndex}
            onSelectIndex={handleTimeChange}
            palette={palette}
            ariaLabel="Выбор интервала времени"
          />
        </div>
      </div>
    </div>
  );

  return nativeWheel;
}
