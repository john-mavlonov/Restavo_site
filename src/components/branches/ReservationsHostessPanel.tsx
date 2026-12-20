import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiV1 } from '../../api/client';
import { AppIcon } from '../icons/AppIcon';
import { ThemedSelect } from '../ui/ThemedSelect';
import { TimeWheelInput } from '../ui/TimeWheelInput';
import type {
  AdminReservationsOverviewResponse,
  Branch,
  BranchTableRecord,
  TableReservationRecord,
  TableReservationSource,
  TableReservationStatus,
} from '../../types/domain';
import { notifyError, notifySuccess } from '../../utils/toastBus';

interface ReservationsHostessPanelProps {
  branches: Branch[];
}

const STATUS_META: Record<
  TableReservationStatus,
  { label: string; bg: string; color: string; border: string }
> = {
  pending: {
    label: 'Ожидает',
    bg: 'rgba(217, 119, 6, 0.12)',
    color: '#D97706',
    border: 'rgba(217, 119, 6, 0.28)',
  },
  confirmed: {
    label: 'Подтверждена',
    bg: 'rgba(37, 99, 235, 0.12)',
    color: '#2563EB',
    border: 'rgba(37, 99, 235, 0.28)',
  },
  seated: {
    label: 'За столом',
    bg: 'rgba(5, 150, 105, 0.12)',
    color: '#059669',
    border: 'rgba(5, 150, 105, 0.28)',
  },
  completed: {
    label: 'Завершена',
    bg: 'rgba(100, 116, 139, 0.12)',
    color: '#64748B',
    border: 'rgba(100, 116, 139, 0.24)',
  },
  cancelled: {
    label: 'Отменена',
    bg: 'rgba(220, 38, 38, 0.10)',
    color: '#DC2626',
    border: 'rgba(220, 38, 38, 0.24)',
  },
  no_show: {
    label: 'Неявка',
    bg: 'rgba(220, 38, 38, 0.12)',
    color: '#B91C1C',
    border: 'rgba(220, 38, 38, 0.28)',
  },
};

const SOURCE_LABELS: Record<TableReservationSource, string> = {
  storefront: 'Онлайн-витрина',
  phone: 'По телефону',
  admin: 'Хостес',
};

const TIME_SLOTS: string[] = (() => {
  const arr: string[] = [];
  for (let mins = 10 * 60; mins <= 23 * 60; mins += 30) {
    const hh = String(Math.floor(mins / 60)).padStart(2, '0');
    const mm = String(mins % 60).padStart(2, '0');
    arr.push(`${hh}:${mm}`);
  }
  return arr;
})();

function toIsoDate(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function ReservationsHostessPanel({ branches }: ReservationsHostessPanelProps) {
  const todayIso = useMemo(() => toIsoDate(0), []);
  const tomorrowIso = useMemo(() => toIsoDate(1), []);

  const [selectedBranchId, setSelectedBranchId] = useState<string>('all');
  const [selectedDate, setSelectedDate] = useState<string>(todayIso);
  const [selectedStatus, setSelectedStatus] = useState<string>('all');

  const [overview, setOverview] = useState<AdminReservationsOverviewResponse | null>(null);
  const [tables, setTables] = useState<BranchTableRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  // New phone / walk-in booking form
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [formBranchId, setFormBranchId] = useState<string>(branches[0]?.id ?? '');
  const [formDate, setFormDate] = useState<string>(todayIso);
  const [formStartTime, setFormStartTime] = useState<string>('19:00');
  const [formDuration, setFormDuration] = useState<string>('120');
  const [formPartySize, setFormPartySize] = useState<string>('2');
  const [formTableId, setFormTableId] = useState<string>('auto');
  const [formGuestName, setFormGuestName] = useState<string>('');
  const [formGuestPhone, setFormGuestPhone] = useState<string>('');
  const [formComment, setFormComment] = useState<string>('');
  const [formStaffNote, setFormStaffNote] = useState<string>('');
  const [formSource, setFormSource] = useState<TableReservationSource>('phone');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!formBranchId && branches[0]) {
      setFormBranchId(branches[0].id);
    }
  }, [branches, formBranchId]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const branchParam = selectedBranchId === 'all' ? undefined : selectedBranchId;
      const [resOverview, resTables] = await Promise.all([
        apiV1.getAdminReservations({
          branchId: branchParam,
          date: selectedDate,
          status: selectedStatus === 'all' ? undefined : selectedStatus,
        }),
        apiV1.listBranchTables(branchParam),
      ]);
      setOverview(resOverview);
      setTables(resTables.tables);
    } catch (err) {
      notifyError('Не удалось загрузить бронирования', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [selectedBranchId, selectedDate, selectedStatus]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const tablesByBranch = useMemo(() => {
    const map = new Map<string, BranchTableRecord[]>();
    for (const t of tables) {
      if (!t.active) continue;
      const list = map.get(t.branchId) ?? [];
      list.push(t);
      map.set(t.branchId, list);
    }
    return map;
  }, [tables]);

  const formBranchTables = useMemo(
    () => tablesByBranch.get(formBranchId) ?? [],
    [tablesByBranch, formBranchId],
  );

  const handleCreateReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formBranchId || !formGuestName.trim() || !formGuestPhone.trim()) return;
    setCreating(true);
    try {
      const res = await apiV1.createAdminReservation({
        branchId: formBranchId,
        guestName: formGuestName.trim(),
        guestPhone: formGuestPhone.trim(),
        partySize: Math.max(1, Math.min(40, Number(formPartySize) || 2)),
        reservationDate: formDate,
        startTime: formStartTime,
        durationMinutes: Math.max(30, Math.min(360, Number(formDuration) || 120)),
        tableId: formTableId === 'auto' ? null : formTableId,
        status: 'confirmed',
        source: formSource,
        comment: formComment.trim(),
        staffNote: formStaffNote.trim(),
      });
      notifySuccess(
        `Бронь ${res.reservation.confirmationCode} создана`,
        `${res.reservation.guestName} · ${res.reservation.startTime} · ${res.reservation.tableNumber ? `Стол №${res.reservation.tableNumber}` : 'Без стола'}`,
      );
      setFormGuestName('');
      setFormGuestPhone('');
      setFormComment('');
      setFormStaffNote('');
      setFormTableId('auto');
      setShowCreateForm(false);
      if (selectedDate !== 'all' && selectedDate !== formDate) {
        setSelectedDate(formDate);
      } else {
        await loadData();
      }
    } catch (err) {
      notifyError('Не удалось создать бронь', err instanceof Error ? err.message : undefined);
    } finally {
      setCreating(false);
    }
  };

  const handlePatch = async (
    reservation: TableReservationRecord,
    patch: { status?: TableReservationStatus; tableId?: string | null },
    successTitle: string,
  ) => {
    setBusyId(reservation.id);
    try {
      await apiV1.updateAdminReservation(reservation.id, patch);
      notifySuccess(successTitle, `${reservation.confirmationCode} · ${reservation.guestName}`);
      await loadData();
    } catch (err) {
      notifyError('Не удалось обновить бронь', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyId(null);
    }
  };

  const kpis = overview?.kpis ?? {
    totalCount: 0,
    pendingCount: 0,
    confirmedCount: 0,
    seatedCount: 0,
    noShowCount: 0,
    expectedGuests: 0,
    totalActiveTables: 0,
    occupancyPercent: 0,
  };
  const reservations = overview?.reservations ?? [];

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="restavo-surface p-4">
          <p className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
            Бронирований за дату
          </p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono-tabular text-2xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
              {kpis.totalCount}
            </span>
            <span className="font-mono-tabular text-xs" style={{ color: 'var(--restavo-muted)' }}>
              · {kpis.expectedGuests} гост.
            </span>
          </div>
        </div>

        <div className="restavo-surface p-4">
          <p className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
            Ожидают / Подтверждено
          </p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono-tabular text-2xl font-bold" style={{ color: '#D97706' }}>
              {kpis.pendingCount}
            </span>
            <span className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              /
            </span>
            <span className="font-mono-tabular text-2xl font-bold" style={{ color: '#2563EB' }}>
              {kpis.confirmedCount}
            </span>
          </div>
        </div>

        <div className="restavo-surface p-4">
          <p className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
            Посажены в зале
          </p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono-tabular text-2xl font-bold" style={{ color: '#059669' }}>
              {kpis.seatedCount}
            </span>
            {kpis.noShowCount > 0 && (
              <span className="font-mono-tabular text-xs" style={{ color: '#DC2626' }}>
                · неявок: {kpis.noShowCount}
              </span>
            )}
          </div>
        </div>

        <div className="restavo-surface p-4">
          <p className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
            Загрузка столов
          </p>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono-tabular text-2xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
              {kpis.occupancyPercent}%
            </span>
            <span className="font-mono-tabular text-xs" style={{ color: 'var(--restavo-muted)' }}>
              из {kpis.totalActiveTables} активн.
            </span>
          </div>
        </div>
      </div>

      {/* Controls & Filters */}
      <section className="restavo-surface p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-xl p-1" style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}>
              {[
                { label: 'Сегодня', value: todayIso },
                { label: 'Завтра', value: tomorrowIso },
                { label: 'Все даты', value: 'all' },
              ].map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => setSelectedDate(preset.value)}
                  className="cursor-pointer rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors"
                  style={{
                    backgroundColor: selectedDate === preset.value ? 'var(--restavo-surface)' : 'transparent',
                    color: selectedDate === preset.value ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                  }}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <input
              type="date"
              aria-label="Дата бронирования"
              value={selectedDate === 'all' ? todayIso : selectedDate}
              onChange={(e) => setSelectedDate(e.target.value || todayIso)}
              className="h-9 rounded-xl px-3 text-xs font-medium outline-none"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />

            <div className="w-48">
              <ThemedSelect
                ariaLabel="Фильтр по филиалу"
                size="xs"
                value={selectedBranchId}
                onChange={setSelectedBranchId}
                options={[
                  { value: 'all', label: 'Все филиалы' },
                  ...branches.map((b) => ({ value: b.id, label: b.name })),
                ]}
              />
            </div>

            <div className="w-44">
              <ThemedSelect
                ariaLabel="Фильтр по статусу"
                size="xs"
                value={selectedStatus}
                onChange={setSelectedStatus}
                options={[
                  { value: 'all', label: 'Все статусы' },
                  { value: 'pending', label: 'Ожидает' },
                  { value: 'confirmed', label: 'Подтверждена' },
                  { value: 'seated', label: 'За столом' },
                  { value: 'completed', label: 'Завершена' },
                  { value: 'cancelled', label: 'Отменена' },
                  { value: 'no_show', label: 'Неявка' },
                ]}
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl px-3 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              <AppIcon name="refresh" size={14} />
              <span>Обновить</span>
            </button>

            <button
              type="button"
              onClick={() => setShowCreateForm((v) => !v)}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              <AppIcon name="plus" size={14} />
              <span>{showCreateForm ? 'Скрыть форму' : 'Новая бронь'}</span>
            </button>
          </div>
        </div>

        {/* Inline Hostess / Phone Booking Creation Form */}
        {showCreateForm && (
          <form
            onSubmit={handleCreateReservation}
            className="rounded-xl p-4 space-y-3"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
            }}
          >
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--restavo-heading)' }}>
                Запись гостя по телефону / у входа
              </h4>
              <div className="w-40">
                <ThemedSelect
                  ariaLabel="Источник брони"
                  size="xs"
                  value={formSource}
                  onChange={(v) => setFormSource(v as TableReservationSource)}
                  options={[
                    { value: 'phone', label: 'По телефону' },
                    { value: 'admin', label: 'Хостес (вход)' },
                  ]}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
              <div>
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Филиал
                </label>
                <ThemedSelect
                  size="xs"
                  value={formBranchId}
                  onChange={(v) => {
                    setFormBranchId(v);
                    setFormTableId('auto');
                  }}
                  options={branches.map((b) => ({ value: b.id, label: b.name }))}
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Дата
                </label>
                <input
                  type="date"
                  required
                  value={formDate}
                  onChange={(e) => setFormDate(e.target.value)}
                  className="h-8 w-full rounded-lg px-2.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Время начала
                </label>
                <TimeWheelInput
                  aria-label="Время начала"
                  value={formStartTime}
                  onChange={setFormStartTime}
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Длительность
                </label>
                <ThemedSelect
                  size="xs"
                  value={formDuration}
                  onChange={setFormDuration}
                  options={[
                    { value: '60', label: '1 час' },
                    { value: '90', label: '1.5 часа' },
                    { value: '120', label: '2 часа' },
                    { value: '180', label: '3 часа' },
                  ]}
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Гостей
                </label>
                <input
                  type="number"
                  min={1}
                  max={40}
                  required
                  value={formPartySize}
                  onChange={(e) => setFormPartySize(e.target.value)}
                  className="h-8 w-full rounded-lg px-2.5 text-xs font-mono-tabular outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Стол
                </label>
                <ThemedSelect
                  size="xs"
                  value={formTableId}
                  onChange={setFormTableId}
                  options={[
                    { value: 'auto', label: 'Автоподбор (лучший)' },
                    ...formBranchTables.map((t) => ({
                      value: t.id,
                      label: `№${t.tableNumber} (${t.seats} м. · ${t.zoneName})`,
                    })),
                  ]}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Имя гостя *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Анна Соколова"
                  value={formGuestName}
                  onChange={(e) => setFormGuestName(e.target.value)}
                  className="h-8 w-full rounded-lg px-2.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Телефон *
                </label>
                <input
                  type="tel"
                  required
                  placeholder="+7 (999) 123-45-67"
                  value={formGuestPhone}
                  onChange={(e) => setFormGuestPhone(e.target.value)}
                  className="h-8 w-full rounded-lg px-2.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Пожелание гостя
                </label>
                <input
                  type="text"
                  placeholder="У окна, детский стульчик..."
                  value={formComment}
                  onChange={(e) => setFormComment(e.target.value)}
                  className="h-8 w-full rounded-lg px-2.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Заметка хостес (внутренняя)
                </label>
                <input
                  type="text"
                  placeholder="VIP-гость, депозит не нужен"
                  value={formStaffNote}
                  onChange={(e) => setFormStaffNote(e.target.value)}
                  className="h-8 w-full rounded-lg px-2.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="h-8 cursor-pointer rounded-lg px-3 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--restavo-surface)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-muted)',
                }}
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={creating}
                className="h-8 cursor-pointer rounded-lg px-4 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--restavo-accent)',
                  color: 'var(--restavo-accent-contrast)',
                }}
              >
                {creating ? 'Сохранение...' : 'Забронировать'}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Hostess Floor Queue */}
      <section className="restavo-surface overflow-hidden">
        <div
          className="flex items-center justify-between px-4 py-3"
          style={{ borderBottom: '1px solid var(--restavo-border)' }}
        >
          <div className="flex items-center gap-2">
            <AppIcon name="calendar" size={16} />
            <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
              Лента хостес · {selectedDate === 'all' ? 'Все даты' : selectedDate}
            </h3>
          </div>
          <span className="font-mono-tabular text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Показано: {reservations.length}
          </span>
        </div>

        {loading && reservations.length === 0 ? (
          <div className="p-8 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Загрузка журнала бронирований...
          </div>
        ) : reservations.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              На выбранную дату бронирований нет
            </p>
            <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Новые онлайн-заявки с витрины появятся здесь автоматически, либо нажмите «Новая бронь» для записи по телефону.
            </p>
          </div>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
            {reservations.map((r) => {
              const statusMeta = STATUS_META[r.status];
              const branchTables = tablesByBranch.get(r.branchId) ?? [];
              const isBusy = busyId === r.id;

              return (
                <div
                  key={r.id}
                  className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between"
                  style={{ borderColor: 'var(--restavo-border)' }}
                >
                  {/* Time + Code + Guest Details */}
                  <div className="flex flex-wrap items-start gap-4 min-w-0">
                    <div
                      className="w-24 shrink-0 rounded-xl p-2.5 text-center"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                      }}
                    >
                      <div className="font-mono-tabular text-base font-bold" style={{ color: 'var(--restavo-heading)' }}>
                        {r.startTime}
                      </div>
                      <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        {r.durationMinutes} мин
                      </div>
                      {selectedDate === 'all' && (
                        <div className="font-mono-tabular mt-0.5 text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                          {r.reservationDate}
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-tabular text-xs font-bold" style={{ color: 'var(--restavo-accent)' }}>
                          {r.confirmationCode}
                        </span>
                        <span
                          className="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold"
                          style={{
                            backgroundColor: statusMeta.bg,
                            color: statusMeta.color,
                            border: `1px solid ${statusMeta.border}`,
                          }}
                        >
                          {statusMeta.label}
                        </span>
                        <span className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {SOURCE_LABELS[r.source]}
                        </span>
                        {r.branchName && (
                          <span className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            · {r.branchName}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-sm">
                        <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          {r.guestName}
                        </span>
                        <span className="font-mono-tabular text-xs" style={{ color: 'var(--restavo-muted)' }}>
                          {r.guestPhone}
                        </span>
                        <span
                          className="inline-flex items-center gap-1 font-mono-tabular text-xs font-semibold"
                          style={{ color: 'var(--restavo-heading)' }}
                        >
                          <AppIcon name="users" size={13} />
                          <span>{r.partySize} гост.</span>
                        </span>
                      </div>

                      {(r.comment || r.staffNote) && (
                        <div className="flex flex-wrap gap-3 text-xs">
                          {r.comment && (
                            <span style={{ color: 'var(--restavo-text)' }}>
                              Пожелание: {r.comment}
                            </span>
                          )}
                          {r.staffNote && (
                            <span style={{ color: 'var(--restavo-muted)' }}>
                              Заметка: {r.staffNote}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Table Reassignment + 1-Click Lifecycle Actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {branchTables.length > 0 ? (
                      <div className="w-44">
                        <ThemedSelect
                          ariaLabel={`Стол для брони ${r.confirmationCode}`}
                          size="xs"
                          disabled={isBusy}
                          value={r.tableId ?? 'none'}
                          onChange={(val) =>
                            void handlePatch(
                              r,
                              { tableId: val === 'none' ? null : val },
                              'Стол переназначен',
                            )
                          }
                          options={[
                            { value: 'none', label: 'Без стола' },
                            ...branchTables.map((t) => ({
                              value: t.id,
                              label: `Стол №${t.tableNumber} (${t.seats} м.)`,
                            })),
                          ]}
                        />
                      </div>
                    ) : (
                      <span className="text-xs px-2" style={{ color: 'var(--restavo-muted)' }}>
                        {r.zoneName || 'Основной зал'}
                      </span>
                    )}

                    {r.status === 'pending' && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handlePatch(r, { status: 'confirmed' }, 'Бронь подтверждена')}
                          className="h-8 cursor-pointer rounded-lg px-3 text-xs font-semibold"
                          style={{
                            backgroundColor: 'var(--restavo-accent)',
                            color: 'var(--restavo-accent-contrast)',
                          }}
                        >
                          Подтвердить
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handlePatch(r, { status: 'seated' }, 'Гости посажены за стол')}
                          className="h-8 cursor-pointer rounded-lg px-3 text-xs font-semibold"
                          style={{
                            backgroundColor: 'rgba(5, 150, 105, 0.14)',
                            color: '#059669',
                            border: '1px solid rgba(5, 150, 105, 0.3)',
                          }}
                        >
                          Посадить
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handlePatch(r, { status: 'cancelled' }, 'Бронь отменена')}
                          className="h-8 cursor-pointer rounded-lg px-2.5 text-xs font-semibold"
                          style={{
                            backgroundColor: 'var(--restavo-section)',
                            color: '#DC2626',
                            border: '1px solid var(--restavo-border)',
                          }}
                        >
                          Отменить
                        </button>
                      </>
                    )}

                    {r.status === 'confirmed' && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handlePatch(r, { status: 'seated' }, 'Гости посажены за стол')}
                          className="h-8 cursor-pointer rounded-lg px-3 text-xs font-semibold"
                          style={{
                            backgroundColor: '#059669',
                            color: '#FFFFFF',
                          }}
                        >
                          Посадить
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handlePatch(r, { status: 'no_show' }, 'Отмечена неявка')}
                          className="h-8 cursor-pointer rounded-lg px-2.5 text-xs font-semibold"
                          style={{
                            backgroundColor: 'var(--restavo-section)',
                            color: '#D97706',
                            border: '1px solid var(--restavo-border)',
                          }}
                        >
                          Неявка
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handlePatch(r, { status: 'cancelled' }, 'Бронь отменена')}
                          className="h-8 cursor-pointer rounded-lg px-2.5 text-xs font-semibold"
                          style={{
                            backgroundColor: 'var(--restavo-section)',
                            color: '#DC2626',
                            border: '1px solid var(--restavo-border)',
                          }}
                        >
                          Отменить
                        </button>
                      </>
                    )}

                    {r.status === 'seated' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handlePatch(r, { status: 'completed' }, 'Визит завершён')}
                        className="h-8 cursor-pointer rounded-lg px-3 text-xs font-semibold"
                        style={{
                          backgroundColor: 'var(--restavo-section)',
                          color: 'var(--restavo-heading)',
                          border: '1px solid var(--restavo-border)',
                        }}
                      >
                        Завершить визит
                      </button>
                    )}

                    {(r.status === 'cancelled' || r.status === 'no_show') && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handlePatch(r, { status: 'confirmed' }, 'Бронь восстановлена')}
                        className="h-8 cursor-pointer rounded-lg px-3 text-xs font-semibold"
                        style={{
                          backgroundColor: 'var(--restavo-section)',
                          color: 'var(--restavo-heading)',
                          border: '1px solid var(--restavo-border)',
                        }}
                      >
                        Восстановить
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
