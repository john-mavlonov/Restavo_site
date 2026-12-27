import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { NumericInput } from '../ui/NumericInput';
import { apiV1 } from '../../api/client';
import { AppIcon } from '../icons/AppIcon';
import type {
  Branch,
  Category,
  KdsBoardResponse,
  KdsItemStatus,
  Order,
  OrderKdsItemRecord,
  OrderStatus,
} from '../../types/domain';
import { getNextOrderAction } from '../../utils/commerceEngine';
import { notifyError, notifySuccess } from '../../utils/toastBus';

interface KdsBoardProps {
  orders: Order[];
  branches: Branch[];
  categories?: Category[];
  selectedBranchId?: string;
  onAdvanceStatus: (order: Order, nextStatus: OrderStatus, label: string) => void;
  onSelectOrder: (order: Order) => void;
  onQuickPrint: (order: Order) => void;
}

const STAGE_LABEL: Record<string, string> = {
  NEW: 'Новый тикет',
  ACCEPTED: 'Принят кухней',
  PREPARING: 'Готовится',
};

function computeLiveElapsedSec(order: Order, nowMs: number, fallbackExtraSec: number): number {
  if (typeof order.createdAtMs === 'number' && order.createdAtMs > 0) {
    const liveSec = Math.max(0, Math.floor((nowMs - order.createdAtMs) / 1000));
    const floorSec = Math.max(0, Math.round(order.slaMinutes * 60));
    return Math.max(liveSec, floorSec);
  }
  return Math.max(0, Math.round(order.slaMinutes * 60) + fallbackExtraSec);
}

function formatClockFromSec(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getBranchSlaSeverity(
  elapsedMin: number,
  branch?: Branch,
): 'ok' | 'warn' | 'critical' {
  const warnMin = branch?.slaWarnMinutes ?? 25;
  const critMin = branch?.slaCriticalMinutes ?? 40;
  if (elapsedMin >= critMin) return 'critical';
  if (elapsedMin >= warnMin) return 'warn';
  return 'ok';
}

function nextBumpStatus(current: KdsItemStatus): KdsItemStatus {
  if (current === 'queued') return 'cooking';
  if (current === 'cooking') return 'ready';
  return 'queued';
}

export function KdsBoard({
  orders,
  branches,
  categories = [],
  selectedBranchId,
  onAdvanceStatus,
  onSelectOrder,
  onQuickPrint,
}: KdsBoardProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [stageFilter, setStageFilter] = useState<'all' | 'NEW' | 'ACCEPTED' | 'PREPARING'>('all');
  const [stationFilter, setStationFilter] = useState<string>('all');
  const [board, setBoard] = useState<KdsBoardResponse | null>(null);
  const [bumpingKey, setBumpingKey] = useState<string | null>(null);

  // Quick station creator
  const [showStationForm, setShowStationForm] = useState(false);
  const [newStationName, setNewStationName] = useState('');
  const [newStationTargetMin, setNewStationTargetMin] = useState('12');
  const [newStationCategoryIds, setNewStationCategoryIds] = useState<string[]>([]);
  const [savingStation, setSavingStation] = useState(false);

  const branchFilter = selectedBranchId && selectedBranchId !== 'all' ? selectedBranchId : undefined;

  const loadKdsBoard = useCallback(async () => {
    try {
      const res = await apiV1.getKdsBoard(branchFilter);
      setBoard(res);
    } catch {
      // KDS works with fallback order lines even if telemetry is temporarily unavailable
    }
  }, [branchFilter]);

  useEffect(() => {
    void loadKdsBoard();
  }, [loadKdsBoard, orders.length]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const branchById = useMemo(
    () => new Map(branches.map((b) => [b.id, b])),
    [branches],
  );

  const handleBumpItem = async (order: Order, kdsItem: OrderKdsItemRecord) => {
    const next = nextBumpStatus(kdsItem.status);
    const key = `${order.id}:${kdsItem.lineKey}`;
    setBumpingKey(key);
    try {
      const out = await apiV1.bumpKdsOrderItem(order.id, kdsItem.lineKey, next, kdsItem.stationId);
      setBoard((prev) => {
        if (!prev) return prev;
        const currentList = prev.itemsByOrderId[order.id] ?? [];
        const updatedList = currentList.map((it) =>
          it.lineKey === kdsItem.lineKey ? out.item : it,
        );
        return {
          ...prev,
          itemsByOrderId: {
            ...prev.itemsByOrderId,
            [order.id]: updatedList,
          },
        };
      });
      if (out.allItemsReady) {
        notifySuccess(
          `Все позиции ${order.orderNumber} готовы`,
          'Можно переводить заказ на выдачу / курьеру',
        );
      }
      void loadKdsBoard();
    } catch (err) {
      notifyError('Не удалось обновить позицию KDS', err instanceof Error ? err.message : undefined);
    } finally {
      setBumpingKey(null);
    }
  };

  const handleCreateStation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newStationName.trim().length < 2) return;
    setSavingStation(true);
    try {
      await apiV1.createKdsStation({
        name: newStationName.trim(),
        branchId: branchFilter ?? null,
        categoryIds: newStationCategoryIds,
        targetPrepMinutes: Math.max(1, Math.min(180, Number(newStationTargetMin) || 12)),
      });
      notifySuccess('Цех KDS добавлен', newStationName.trim());
      setNewStationName('');
      setNewStationCategoryIds([]);
      setShowStationForm(false);
      await loadKdsBoard();
    } catch (err) {
      notifyError('Не удалось создать цех', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingStation(false);
    }
  };

  const kitchenOrders = useMemo(() => {
    const active = orders.filter((o) => {
      const stageOk =
        stageFilter === 'all'
          ? o.status === 'NEW' || o.status === 'ACCEPTED' || o.status === 'PREPARING'
          : o.status === stageFilter;
      if (!stageOk) return false;
      if (stationFilter !== 'all' && board?.itemsByOrderId[o.id]) {
        return board.itemsByOrderId[o.id].some((it) => it.stationId === stationFilter);
      }
      return true;
    });

    const severityRank = (o: Order) => {
      const sec = computeLiveElapsedSec(o, nowMs, elapsedSeconds);
      const sev = getBranchSlaSeverity(Math.floor(sec / 60), branchById.get(o.branchId));
      if (sev === 'critical') return 0;
      if (sev === 'warn') return 1;
      return 2;
    };

    return [...active].sort((a, b) => {
      const sevDiff = severityRank(a) - severityRank(b);
      if (sevDiff !== 0) return sevDiff;
      return (
        computeLiveElapsedSec(b, nowMs, elapsedSeconds) -
        computeLiveElapsedSec(a, nowMs, elapsedSeconds)
      );
    });
  }, [orders, stageFilter, stationFilter, board, nowMs, elapsedSeconds, branchById]);

  const counts = useMemo(() => {
    const allActive = orders.filter(
      (o) => o.status === 'NEW' || o.status === 'ACCEPTED' || o.status === 'PREPARING',
    );
    return {
      all: allActive.length,
      NEW: allActive.filter((o) => o.status === 'NEW').length,
      ACCEPTED: allActive.filter((o) => o.status === 'ACCEPTED').length,
      PREPARING: allActive.filter((o) => o.status === 'PREPARING').length,
      overdue: allActive.filter((o) => {
        const sec = computeLiveElapsedSec(o, nowMs, elapsedSeconds);
        return getBranchSlaSeverity(Math.floor(sec / 60), branchById.get(o.branchId)) === 'critical';
      }).length,
    };
  }, [orders, nowMs, elapsedSeconds, branchById]);

  const stations = board?.stations.filter((s) => s.active) ?? [];
  const telemetry = board?.telemetry ?? [];

  return (
    <div className="space-y-4">
      {/* KDS Station Telemetry Strip (ARC-121) */}
      {telemetry.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {telemetry.map((t) => {
            const selected = stationFilter === t.stationId;
            return (
              <button
                key={t.stationId}
                type="button"
                aria-pressed={selected}
                onClick={() => setStationFilter(selected ? 'all' : t.stationId)}
                className="restavo-surface cursor-pointer p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2"
                style={{
                  borderColor: selected ? 'var(--restavo-accent)' : 'var(--restavo-border)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold" style={{ color: 'var(--restavo-heading)' }}>
                    {t.stationName}
                  </span>
                  <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    цель {t.targetPrepMinutes}м
                  </span>
                </div>
                <div className="mt-1.5 flex items-center gap-3 text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  <span className="font-mono-tabular">
                    Очередь: <strong style={{ color: 'var(--restavo-heading)' }}>{t.queuedCount}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">
                    В работе: <strong className="text-amber-500">{t.cookingCount}</strong>
                  </span>
                  {t.avgPrepSeconds !== null && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">
                        Ср.: <strong className="text-emerald-500">{formatClockFromSec(t.avgPrepSeconds)}</strong>
                      </span>
                    </>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* KDS Stage Filter, Station Filter & Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex flex-wrap gap-1 rounded-xl p-1"
            style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
          >
            {(
              [
                { id: 'all', label: `Все на кухне (${counts.all})` },
                { id: 'NEW', label: `Новые (${counts.NEW})` },
                { id: 'ACCEPTED', label: `Приняты (${counts.ACCEPTED})` },
                { id: 'PREPARING', label: `Готовятся (${counts.PREPARING})` },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setStageFilter(item.id)}
                className="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
                style={{
                  backgroundColor: stageFilter === item.id ? 'var(--restavo-surface)' : 'transparent',
                  color: stageFilter === item.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                }}
              >
                {item.label}
              </button>
            ))}
          </div>

          {stations.length > 0 && (
            <div
              className="inline-flex flex-wrap gap-1 rounded-xl p-1"
              style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
            >
              <button
                type="button"
                onClick={() => setStationFilter('all')}
                className="cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
                style={{
                  backgroundColor: stationFilter === 'all' ? 'var(--restavo-surface)' : 'transparent',
                  color: stationFilter === 'all' ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                }}
              >
                Все цеха
              </button>
              {stations.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStationFilter(st.id)}
                  className="cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
                  style={{
                    backgroundColor: stationFilter === st.id ? 'var(--restavo-surface)' : 'transparent',
                    color: stationFilter === st.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                  }}
                >
                  {st.name}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs" style={{ color: 'var(--restavo-muted)' }}>
          <span className="font-mono-tabular">
            Активных тикетов: <strong style={{ color: 'var(--restavo-heading)' }}>{counts.all}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-tabular">
            Просрочка SLA:{' '}
            <strong className={counts.overdue > 0 ? 'text-rose-500' : 'text-emerald-500'}>
              {counts.overdue}
            </strong>
          </span>
          <button
            type="button"
            onClick={() => setShowStationForm((v) => !v)}
            className="h-8 cursor-pointer whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            {showStationForm ? 'Скрыть форму цеха' : '+ Цех KDS'}
          </button>
        </div>
      </div>

      {/* Quick Create Kitchen Station Form */}
      {showStationForm && (
        <form onSubmit={handleCreateStation} className="restavo-surface space-y-3 p-4">
          <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Новый производственный цех KDS
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <input
              type="text"
              required
              aria-label="Название производственного цеха KDS"
              value={newStationName}
              onChange={(e) => setNewStationName(e.target.value)}
              placeholder="Название цеха (например: Вок-станция)"
              className="h-9 rounded-lg px-3 text-xs outline-none focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
            <NumericInput
              min={1}
              max={180}
              aria-label="Целевое время приготовления в минутах"
              value={newStationTargetMin}
              onChange={(e) => setNewStationTargetMin(e.target.value)}
              placeholder="Целевое время (мин)"
              className="font-mono-tabular h-9 rounded-lg px-3 text-xs font-semibold outline-none focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
            <button
              type="submit"
              disabled={savingStation}
              className="h-9 cursor-pointer whitespace-nowrap rounded-lg px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              {savingStation ? 'Создаём…' : 'Добавить цех'}
            </button>
          </div>
          {categories.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Категории цеха:
              </span>
              {categories.map((cat) => {
                const picked = newStationCategoryIds.includes(cat.id);
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() =>
                      setNewStationCategoryIds((prev) =>
                        picked ? prev.filter((id) => id !== cat.id) : [...prev, cat.id],
                      )
                    }
                    className="h-7 cursor-pointer whitespace-nowrap rounded-md px-2.5 text-[11px] font-medium transition-colors"
                    style={{
                      backgroundColor: picked ? 'var(--restavo-accent)' : 'var(--restavo-section)',
                      color: picked ? 'var(--restavo-accent-contrast)' : 'var(--restavo-heading)',
                      border: `1px solid ${picked ? 'var(--restavo-accent)' : 'var(--restavo-border)'}`,
                    }}
                  >
                    {cat.name}
                  </button>
                );
              })}
            </div>
          )}
        </form>
      )}

      {kitchenOrders.length === 0 ? (
        <div className="restavo-surface flex flex-col items-center justify-center gap-2 py-14 text-center">
          <AppIcon name="chef" size={32} style={{ color: 'var(--restavo-muted)' }} />
          <div className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Все заказы отданы — кухня свободна
          </div>
          <p className="max-w-md text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Новые заказы с витрины появятся здесь автоматически по SSE со звуковым сигналом.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {kitchenOrders.map((order) => {
            const branch = branchById.get(order.branchId);
            const branchName = branch?.name ?? order.branchId;
            const liveSec = computeLiveElapsedSec(order, nowMs, elapsedSeconds);
            const severity = getBranchSlaSeverity(Math.floor(liveSec / 60), branch);
            const nextAction = getNextOrderAction(order.status, order.fulfillment);
            const hasExclusions = order.items.some((it) => it.modifiers.some((m) => m.isExclusion));
            const kdsItems = board?.itemsByOrderId[order.id] ?? [];
            const readyCount = kdsItems.filter((it) => it.status === 'ready').length;
            const allItemsReady = kdsItems.length > 0 && readyCount === kdsItems.length;

            const slaColor =
              severity === 'critical' ? '#DC2626' : severity === 'warn' ? '#D97706' : '#059669';
            const slaText =
              severity === 'critical'
                ? `Просрочка (> ${branch?.slaCriticalMinutes ?? 40}м)`
                : severity === 'warn'
                  ? `Внимание (> ${branch?.slaWarnMinutes ?? 25}м)`
                  : 'В норме';

            return (
              <article
                key={order.id}
                className="restavo-surface flex flex-col justify-between overflow-hidden"
                style={{
                  borderColor:
                    severity === 'critical'
                      ? '#DC2626'
                      : allItemsReady
                        ? '#10B981'
                        : 'var(--restavo-border)',
                  borderWidth: severity === 'critical' || allItemsReady ? '2px' : '1px',
                }}
              >
                {/* Ticket Header */}
                <div className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectOrder(order)}
                      className="cursor-pointer text-left hover:opacity-80"
                    >
                      <div className="font-mono-tabular text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
                        {order.orderNumber}
                      </div>
                      <div className="mt-0.5 text-xs" style={{ color: 'var(--restavo-muted)' }}>
                        {STAGE_LABEL[order.status] ?? order.status} · {branchName} ·{' '}
                        {order.fulfillment === 'pickup' ? 'Самовывоз' : 'Доставка'}
                        {kdsItems.length > 0 && (
                          <>
                            {' '}·{' '}
                            <strong className={`font-mono-tabular ${allItemsReady ? 'text-emerald-500' : ''}`}>
                              {readyCount}/{kdsItems.length} готовы
                            </strong>
                          </>
                        )}
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5">
                      <div className="text-right">
                        <div
                          className="font-mono-tabular inline-flex items-center gap-1 text-base font-bold"
                          style={{ color: slaColor }}
                        >
                          <AppIcon name="clock" size={14} />
                          <span>{formatClockFromSec(liveSec)}</span>
                        </div>
                        <div className="text-[11px] font-semibold" style={{ color: slaColor }}>
                          {slaText}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onQuickPrint(order)}
                        aria-label={`Печать бегунка ${order.orderNumber}`}
                        className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl transition-colors"
                        style={{
                          backgroundColor: 'var(--restavo-section)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      >
                        <AppIcon name="print" size={15} />
                      </button>
                    </div>
                  </div>

                  {/* Pre-order prominent alert */}
                  {order.preorderSlot && (
                    <div
                      className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold"
                      style={{
                        backgroundColor: 'var(--restavo-accent-soft)',
                        color: 'var(--restavo-accent)',
                      }}
                    >
                      <AppIcon name="alarm" size={15} className="shrink-0" />
                      <span>Предзаказ ко времени: {order.preorderSlot}</span>
                    </div>
                  )}

                  {/* Exclusions warning banner */}
                  {hasExclusions && (
                    <div
                      className="flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs font-bold"
                      style={{ backgroundColor: 'rgba(220,38,38,0.1)', color: '#DC2626' }}
                    >
                      <AppIcon name="warning" size={14} className="shrink-0" />
                      <span>ВНИМАНИЕ: есть исключения по составу</span>
                    </div>
                  )}

                  {/* Dishes List with Per-Item KDS Station Bump (ARC-121) */}
                  <div className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                    {order.items.map((item, idx) => {
                      const kdsItem = kdsItems[idx];
                      if (stationFilter !== 'all' && kdsItem && kdsItem.stationId !== stationFilter) {
                        return null;
                      }
                      const status: KdsItemStatus = kdsItem?.status ?? 'queued';
                      const isBumping = kdsItem ? bumpingKey === `${order.id}:${kdsItem.lineKey}` : false;

                      return (
                        <div key={item.id} className="py-2.5 first:pt-1 last:pb-1">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <span
                                className={`text-sm font-bold leading-snug ${status === 'ready' ? 'line-through opacity-60' : ''}`}
                                style={{ color: 'var(--restavo-heading)' }}
                              >
                                <span className="font-mono-tabular mr-1.5" style={{ color: 'var(--restavo-accent)' }}>
                                  {item.quantity}×
                                </span>
                                {item.productName}
                              </span>
                              {kdsItem && (
                                <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                                  {kdsItem.stationName}
                                  {kdsItem.prepSeconds !== null && ` · ${formatClockFromSec(kdsItem.prepSeconds)}`}
                                </div>
                              )}
                            </div>

                            {kdsItem && (
                              <button
                                type="button"
                                disabled={isBumping}
                                onClick={() => void handleBumpItem(order, kdsItem)}
                                className="h-7 cursor-pointer whitespace-nowrap shrink-0 rounded-lg px-2.5 text-[11px] font-semibold transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2"
                                style={{
                                  backgroundColor:
                                    status === 'ready'
                                      ? 'rgba(16,185,129,0.14)'
                                      : status === 'cooking'
                                        ? 'rgba(245,158,11,0.14)'
                                        : 'var(--restavo-section)',
                                  border: '1px solid var(--restavo-border)',
                                  color:
                                    status === 'ready'
                                      ? '#10B981'
                                      : status === 'cooking'
                                        ? '#F59E0B'
                                        : 'var(--restavo-heading)',
                                }}
                              >
                                {status === 'ready'
                                  ? 'Готово'
                                  : status === 'cooking'
                                    ? 'В работе'
                                    : 'Начать'}
                              </button>
                            )}
                          </div>
                          {item.modifiers.length > 0 && (
                            <ul className="mt-1 space-y-1 pl-5">
                              {item.modifiers.map((mod, mIdx) => (
                                <li
                                  key={mIdx}
                                  className={`text-xs ${mod.isExclusion ? 'font-bold' : 'font-medium'}`}
                                  style={{
                                    color: mod.isExclusion ? '#DC2626' : 'var(--restavo-muted)',
                                  }}
                                >
                                  {mod.isExclusion
                                    ? `ИСКЛЮЧЕНИЕ: ${mod.optionLabel}`
                                    : `+ ${mod.optionLabel}${mod.quantity && mod.quantity > 1 ? ` ×${mod.quantity}` : ''}`}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {order.comment && (
                    <div
                      className="rounded-xl px-3 py-2 text-xs"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        color: 'var(--restavo-text)',
                      }}
                    >
                      <span className="font-semibold">Комментарий: </span>
                      {order.comment}
                    </div>
                  )}
                </div>

                {/* Large >=48px 1-tap Kitchen Stage Action */}
                <div
                  className="p-3"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    borderTop: '1px solid var(--restavo-border)',
                  }}
                >
                  {nextAction && (
                    <button
                      type="button"
                      onClick={() => onAdvanceStatus(order, nextAction.nextStatus, nextAction.label)}
                      className="h-12 w-full cursor-pointer rounded-xl text-sm font-bold transition-opacity hover:opacity-90 active:scale-[0.99]"
                      style={{
                        backgroundColor:
                          order.status === 'PREPARING' || allItemsReady
                            ? '#059669'
                            : 'var(--restavo-accent)',
                        color:
                          order.status === 'PREPARING' || allItemsReady
                            ? '#FFFFFF'
                            : 'var(--restavo-accent-contrast)',
                      }}
                    >
                      {allItemsReady && order.status !== 'PREPARING'
                        ? `Все позиции готовы — ${nextAction.label}`
                        : nextAction.label}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
