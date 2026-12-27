import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal, Switch } from '@mantine/core';
import { apiV1 } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import type { BranchReservationOverride, ReservationSettings } from '../../types/domain';
import {
  FALLBACK_RESERVATION_SETTINGS,
  getBookableBranches,
  resolveEffectiveReservationSettings,
} from '../../utils/reservationSettings';
import { ReservationsHostessPanel } from '../branches/ReservationsHostessPanel';
import { TimeWheelInput } from '../ui/TimeWheelInput';
import { ThemedSelect } from '../ui/ThemedSelect';
import {
  AltArrowLeftIcon,
  AltArrowRightIcon,
  CalendarIcon,
  CloseMarkIcon,
  PlusMarkIcon,
  SettingsMinimalisticIcon,
} from '../icons/SolarIcons';
import { notifyError } from '../../utils/toastBus';

const DEFAULT_SETTINGS: ReservationSettings = FALLBACK_RESERVATION_SETTINGS;

const WEEKDAYS = [
  { id: 1, short: 'Пн' },
  { id: 2, short: 'Вт' },
  { id: 3, short: 'Ср' },
  { id: 4, short: 'Чт' },
  { id: 5, short: 'Пт' },
  { id: 6, short: 'Сб' },
  { id: 7, short: 'Вс' },
];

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

function formatDurationRu(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m} мин`;
  if (m === 0) return `${h} ч`;
  return `${h} ч ${m} мин`;
}

function toIsoDate(year: number, month0: number, day: number): string {
  return `${year}-${String(month0 + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function ReservationsView() {
  const { branches, notifySuccess } = usePlatform();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsScope, setSettingsScope] = useState<'global' | string>('global');
  const [settings, setSettings] = useState<ReservationSettings>(DEFAULT_SETTINGS);
  const [savedSettings, setSavedSettings] = useState<ReservationSettings>(DEFAULT_SETTINGS);
  const [loadingSettings, setLoadingSettings] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [newDurationInput, setNewDurationInput] = useState('');

  const isBranchScope = settingsScope !== 'global';
  const activeBranchOverride = isBranchScope ? settings.branchOverrides?.[settingsScope] : undefined;
  const hasBranchCustomOverride = Boolean(activeBranchOverride && Object.keys(activeBranchOverride).length > 0);
  const viewSettings = useMemo(
    () => (isBranchScope ? resolveEffectiveReservationSettings(settings, settingsScope) : settings),
    [isBranchScope, settings, settingsScope],
  );
  const bookableBranchesCount = useMemo(() => getBookableBranches(settings, branches).length, [settings, branches]);

  const patchScopedSettings = useCallback(
    (patch: Partial<BranchReservationOverride>) => {
      if (!isBranchScope) {
        setSettings((s) => ({ ...s, ...patch }));
        return;
      }
      setSettings((s) => {
        const nextOverrides = { ...(s.branchOverrides ?? {}) };
        const prevBranch = nextOverrides[settingsScope] ?? {};
        nextOverrides[settingsScope] = { ...prevBranch, ...patch };
        return { ...s, branchOverrides: nextOverrides };
      });
    },
    [isBranchScope, settingsScope],
  );

  const resetBranchOverride = useCallback(() => {
    if (!isBranchScope) return;
    setSettings((s) => {
      if (!s.branchOverrides?.[settingsScope]) return s;
      const nextOverrides = { ...s.branchOverrides };
      delete nextOverrides[settingsScope];
      return { ...s, branchOverrides: nextOverrides };
    });
  }, [isBranchScope, settingsScope]);
  const isResSettingsDirty = useMemo(
    () => settingsOpen && !loadingSettings && JSON.stringify(settings) !== JSON.stringify(savedSettings),
    [settingsOpen, loadingSettings, settings, savedSettings],
  );
  useUnsavedChanges('reservations_settings', isResSettingsDirty, 'Настройки бронирования столиков');

  const now = useMemo(() => new Date(), []);
  const [calYear, setCalYear] = useState(now.getFullYear());
  const [calMonth, setCalMonth] = useState(now.getMonth());

  const loadSettings = useCallback(async () => {
    setLoadingSettings(true);
    try {
      const res = await apiV1.getAdminReservationSettings();
      if (res.settings) {
        setSettings(res.settings);
        setSavedSettings(res.settings);
      }
    } catch (err) {
      console.error('Failed to load reservation settings:', err);
    } finally {
      setLoadingSettings(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSaveSettings = async () => {
    setSavingSettings(true);
    try {
      const res = await apiV1.updateAdminReservationSettings(settings);
      setSettings(res.settings);
      setSavedSettings(res.settings);
      notifySuccess('Настройки бронирования сохранены');
      setSettingsOpen(false);
    } catch (err) {
      notifyError('Не удалось сохранить настройки', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingSettings(false);
    }
  };

  const addCustomDuration = () => {
    const num = Math.round(Number(newDurationInput));
    if (!Number.isFinite(num) || num < 15 || num > 480) {
      notifyError('Укажите длительность от 15 до 480 минут');
      return;
    }
    if (viewSettings.durationOptions.includes(num)) {
      setNewDurationInput('');
      return;
    }
    const next = [...viewSettings.durationOptions, num].sort((a, b) => a - b);
    patchScopedSettings({ durationOptions: next });
    setNewDurationInput('');
  };

  const removeDuration = (min: number) => {
    if (viewSettings.durationOptions.length <= 1) return;
    const next = viewSettings.durationOptions.filter((d) => d !== min);
    patchScopedSettings({
      durationOptions: next,
      defaultDurationMinutes: next.includes(viewSettings.defaultDurationMinutes)
        ? viewSettings.defaultDurationMinutes
        : next[0],
    });
  };

  const toggleWeekday = (wd: number) => {
    const current = viewSettings.disabledWeekdays;
    patchScopedSettings({
      disabledWeekdays: current.includes(wd)
        ? current.filter((d) => d !== wd)
        : [...current, wd].sort((a, b) => a - b),
    });
  };

  const toggleBlackoutDate = (iso: string) => {
    const current = viewSettings.blackoutDates;
    patchScopedSettings({
      blackoutDates: current.includes(iso)
        ? current.filter((d) => d !== iso)
        : [...current, iso].sort(),
    });
  };

  const calendarCells = useMemo(() => {
    const firstDay = new Date(calYear, calMonth, 1);
    const startOffset = (firstDay.getDay() + 6) % 7; // Mon = 0
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    const cells: (number | null)[] = [];
    for (let i = 0; i < startOffset; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(d);
    return cells;
  }, [calYear, calMonth]);

  const prevMonth = () => {
    if (calMonth === 0) {
      setCalMonth(11);
      setCalYear((y) => y - 1);
    } else {
      setCalMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (calMonth === 11) {
      setCalMonth(0);
      setCalYear((y) => y + 1);
    } else {
      setCalMonth((m) => m + 1);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
              Бронирование столиков
            </h2>
            <span
              className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
              style={{
                backgroundColor:
                  settings.enabled && bookableBranchesCount > 0
                    ? 'rgba(16,185,129,0.14)'
                    : 'rgba(239,68,68,0.14)',
                color: settings.enabled && bookableBranchesCount > 0 ? '#059669' : '#DC2626',
              }}
            >
              {!settings.enabled || bookableBranchesCount === 0
                ? 'Отключено на сайте'
                : bookableBranchesCount < branches.length
                  ? `Включено (${bookableBranchesCount} из ${branches.length} филиалов)`
                  : 'Включено на сайте'}
            </span>
          </div>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Управление бронями гостей, посадкой за столы, графиком и правилами бронирования
          </p>
        </div>

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          aria-label="Настройки бронирования столиков"
          className="inline-flex h-10 items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-colors"
          style={{
            backgroundColor: 'var(--restavo-surface)',
            border: '1px solid var(--restavo-border)',
            color: 'var(--restavo-heading)',
          }}
        >
          <SettingsMinimalisticIcon size={17} style={{ color: 'var(--restavo-accent)' }} />
          <span>Настройки бронирования</span>
        </button>
      </div>

      <ReservationsHostessPanel branches={branches} />

      <Modal
        opened={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        title={
          <div className="flex items-center gap-2">
            <SettingsMinimalisticIcon size={18} style={{ color: 'var(--restavo-accent)' }} />
            <span className="text-base font-bold" style={{ color: 'var(--restavo-heading)' }}>
              Настройки бронирования столиков
            </span>
          </div>
        }
        size="lg"
        radius="lg"
        centered
        styles={{
          content: {
            backgroundColor: 'var(--restavo-surface)',
            border: '1px solid var(--restavo-border)',
            color: 'var(--restavo-text)',
          },
          header: {
            backgroundColor: 'var(--restavo-surface)',
            borderBottom: '1px solid var(--restavo-border)',
          },
        }}
      >
        {loadingSettings ? (
          <div className="py-10 text-center text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Загрузка настроек…
          </div>
        ) : (
          <div className="space-y-5 pt-3">
            {/* Scope switcher: Network-wide default vs Individual Branch override */}
            <div
              className="space-y-2.5 rounded-xl p-3.5"
              style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold" style={{ color: 'var(--restavo-heading)' }}>
                    Область настроек
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Настройте общие правила сети или переопределите их для конкретного филиала
                  </div>
                </div>
                {isBranchScope && hasBranchCustomOverride && (
                  <button
                    type="button"
                    onClick={resetBranchOverride}
                    className="rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-opacity hover:opacity-85"
                    style={{
                      backgroundColor: 'var(--restavo-surface)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-accent)',
                    }}
                  >
                    Сбросить к общим
                  </button>
                )}
              </div>

              <ThemedSelect
                size="sm"
                allowDeselect={false}
                value={settingsScope}
                onChange={(val) => val && setSettingsScope(val)}
                data={[
                  { value: 'global', label: 'Общие настройки сети (по умолчанию для всех филиалов)' },
                  ...branches.map((b) => {
                    const ov = settings.branchOverrides?.[b.id];
                    const hasOv = Boolean(ov && Object.keys(ov).length > 0);
                    const suffix =
                      ov?.enabled === false
                        ? ' — бронь отключена'
                        : hasOv
                          ? ' — свои настройки'
                          : ' — по общим';
                    return {
                      value: b.id,
                      label: `${b.name}${suffix}`,
                    };
                  }),
                ]}
              />

              {isBranchScope && !settings.enabled && (
                <div
                  className="rounded-lg px-3 py-2 text-[11px] font-medium"
                  style={{
                    backgroundColor: 'rgba(239,68,68,0.12)',
                    color: '#DC2626',
                  }}
                >
                  Глобальное бронирование сейчас отключено в общих настройках сети — витрина скрывает бронь для всех филиалов.
                </div>
              )}
            </div>

            {/* Master toggle + auto confirm */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div
                className="flex items-center justify-between gap-3 rounded-xl p-3.5"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
              >
                <div>
                  <div className="text-xs font-bold" style={{ color: 'var(--restavo-heading)' }}>
                    {isBranchScope ? 'Бронирование в этом филиале' : 'Бронирование на сайте'}
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    {isBranchScope
                      ? 'Разрешить гостям бронировать столики в выбранном филиале'
                      : 'Показывать кнопку «Бронь» и вкладку бронирований'}
                  </div>
                </div>
                <Switch
                  checked={isBranchScope ? activeBranchOverride?.enabled !== false : settings.enabled}
                  onChange={(e) => patchScopedSettings({ enabled: e.currentTarget.checked })}
                  color="indigo"
                />
              </div>

              <div
                className="flex items-center justify-between gap-3 rounded-xl p-3.5"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
              >
                <div>
                  <div className="text-xs font-bold" style={{ color: 'var(--restavo-heading)' }}>
                    Автоподтверждение
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Сразу подтверждать при свободном столе
                  </div>
                </div>
                <Switch
                  checked={viewSettings.autoConfirm}
                  onChange={(e) => patchScopedSettings({ autoConfirm: e.currentTarget.checked })}
                  color="indigo"
                />
              </div>
            </div>

            {/* Duration options manager */}
            <div
              className="space-y-3 rounded-xl p-3.5"
              style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold" style={{ color: 'var(--restavo-heading)' }}>
                    Варианты длительности брони
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Добавляйте свои значения (в минутах) — они сразу появятся у гостей
                  </div>
                </div>
                <div className="w-44">
                  <ThemedSelect
                    size="xs"
                    allowDeselect={false}
                    value={String(viewSettings.defaultDurationMinutes)}
                    onChange={(val) =>
                      val && patchScopedSettings({ defaultDurationMinutes: Number(val) })
                    }
                    data={viewSettings.durationOptions.map((d) => ({
                      value: String(d),
                      label: `По умолч.: ${formatDurationRu(d)}`,
                    }))}
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {viewSettings.durationOptions.map((min) => (
                  <span
                    key={min}
                    className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
                    style={{
                      backgroundColor: 'var(--restavo-surface)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  >
                    <span>{formatDurationRu(min)} ({min} мин)</span>
                    {viewSettings.durationOptions.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeDuration(min)}
                        aria-label={`Удалить ${min} минут`}
                        className="rounded-full p-0.5 hover:opacity-75"
                        style={{ color: 'var(--restavo-muted)' }}
                      >
                        <CloseMarkIcon size={12} />
                      </button>
                    )}
                  </span>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={15}
                  max={480}
                  step={15}
                  value={newDurationInput}
                  onChange={(e) => setNewDurationInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addCustomDuration();
                    }
                  }}
                  placeholder="Например: 150 (мин)"
                  className="h-9 flex-1 rounded-xl px-3 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
                <button
                  type="button"
                  onClick={addCustomDuration}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold text-white"
                  style={{ backgroundColor: 'var(--restavo-accent)' }}
                >
                  <PlusMarkIcon size={14} />
                  <span>Добавить</span>
                </button>
              </div>
            </div>

            {/* Hours & limits */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                  Приём броней с
                </label>
                <TimeWheelInput
                  value={viewSettings.bookingOpenTime}
                  onChange={(v) => patchScopedSettings({ bookingOpenTime: v })}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                  Приём броней до
                </label>
                <TimeWheelInput
                  value={viewSettings.bookingCloseTime}
                  onChange={(v) => patchScopedSettings({ bookingCloseTime: v })}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                  Макс. гостей
                </label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={viewSettings.maxGuests}
                  onChange={(e) =>
                    patchScopedSettings({ maxGuests: Math.max(1, Number(e.target.value) || 1) })
                  }
                  className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                  Горизонт (дней)
                </label>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={viewSettings.maxDaysAhead}
                  onChange={(e) =>
                    patchScopedSettings({
                      maxDaysAhead: Math.max(1, Math.min(90, Number(e.target.value) || 30)),
                    })
                  }
                  className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
            </div>

            {/* Disabled Weekdays */}
            <div className="space-y-2">
              <div className="text-xs font-bold" style={{ color: 'var(--restavo-heading)' }}>
                Дни недели без бронирования (выходные)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAYS.map((wd) => {
                  const isOff = viewSettings.disabledWeekdays.includes(wd.id);
                  return (
                    <button
                      key={wd.id}
                      type="button"
                      onClick={() => toggleWeekday(wd.id)}
                      className="h-9 min-w-[44px] rounded-xl px-3 text-xs font-semibold transition-colors"
                      style={{
                        backgroundColor: isOff ? 'rgba(239,68,68,0.14)' : 'var(--restavo-section)',
                        border: isOff ? '1.5px solid #EF4444' : '1px solid var(--restavo-border)',
                        color: isOff ? '#DC2626' : 'var(--restavo-heading)',
                      }}
                    >
                      {wd.short}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Interactive Blackout Dates Calendar */}
            <div
              className="space-y-3 rounded-xl p-3.5"
              style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CalendarIcon size={16} style={{ color: 'var(--restavo-accent)' }} />
                  <div>
                    <div className="text-xs font-bold" style={{ color: 'var(--restavo-heading)' }}>
                      Календарь недоступных дат (закрытые дни)
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      Нажмите на дату, чтобы закрыть или снова открыть её для бронирования
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={prevMonth}
                    className="flex h-7 w-7 items-center justify-center rounded-lg"
                    style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)' }}
                  >
                    <AltArrowLeftIcon size={14} />
                  </button>
                  <span className="min-w-[116px] text-center text-xs font-bold" style={{ color: 'var(--restavo-heading)' }}>
                    {MONTH_NAMES[calMonth]} {calYear}
                  </span>
                  <button
                    type="button"
                    onClick={nextMonth}
                    className="flex h-7 w-7 items-center justify-center rounded-lg"
                    style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)' }}
                  >
                    <AltArrowRightIcon size={14} />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase" style={{ color: 'var(--restavo-muted)' }}>
                {WEEKDAYS.map((w) => (
                  <div key={w.id} className="py-1">{w.short}</div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1">
                {calendarCells.map((day, idx) => {
                  if (!day) return <div key={`empty-${idx}`} className="h-8" />;
                  const iso = toIsoDate(calYear, calMonth, day);
                  const isBlackout = viewSettings.blackoutDates.includes(iso);
                  return (
                    <button
                      key={iso}
                      type="button"
                      onClick={() => toggleBlackoutDate(iso)}
                      className="h-8 rounded-lg text-xs font-semibold transition-all"
                      style={{
                        backgroundColor: isBlackout ? 'rgba(239,68,68,0.16)' : 'var(--restavo-surface)',
                        border: isBlackout ? '1.5px solid #EF4444' : '1px solid var(--restavo-border)',
                        color: isBlackout ? '#DC2626' : 'var(--restavo-heading)',
                        textDecoration: isBlackout ? 'line-through' : 'none',
                      }}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>

              {viewSettings.blackoutDates.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                    Закрыто дат: {viewSettings.blackoutDates.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => patchScopedSettings({ blackoutDates: [] })}
                    className="text-[11px] font-semibold underline"
                    style={{ color: 'var(--restavo-accent)' }}
                  >
                    Очистить все
                  </button>
                </div>
              )}
            </div>

            {/* Guest policy note */}
            <div>
              <label className="mb-1 block text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Памятка для гостей в окне бронирования
              </label>
              <textarea
                rows={2}
                value={viewSettings.guestPolicyNote}
                onChange={(e) => patchScopedSettings({ guestPolicyNote: e.target.value })}
                placeholder="Например: Стол удерживается 15 минут с начала брони..."
                className="w-full rounded-xl p-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="h-10 rounded-xl px-4 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={savingSettings}
                onClick={handleSaveSettings}
                className="h-10 rounded-xl px-5 text-xs font-semibold text-white disabled:opacity-50"
                style={{ backgroundColor: 'var(--restavo-accent)' }}
              >
                {savingSettings ? 'Сохранение…' : 'Сохранить настройки'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
