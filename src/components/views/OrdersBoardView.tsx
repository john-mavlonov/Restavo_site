import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Drawer } from '@mantine/core';
import {
  AddCircleIcon,
  CloseCircleIcon,
  PrinterIcon,
  VolumeCrossIcon,
  VolumeLoudIcon,
} from '../icons/SolarIcons';
import { AppIcon } from '../icons/AppIcon';
import { usePlatform } from '../../context/PlatformContext';
import type { Order, OrderStatus } from '../../types/domain';
import { filterOrdersForRole, getNextOrderAction, getSlaSeverity } from '../../utils/commerceEngine';
import { OrderPrintCenter } from '../orders/OrderPrintCenter';
import { KdsBoard } from '../orders/KdsBoard';
import { CourierBoard } from '../orders/CourierBoard';
import { ThemedSelect } from '../ui/ThemedSelect';

const KANBAN_COLUMNS: {
  id: string;
  title: string;
  statuses: OrderStatus[];
}[] = [
  { id: 'col-new', title: 'Новые', statuses: ['NEW'] },
  { id: 'col-kitchen', title: 'Приняты / Готовятся', statuses: ['ACCEPTED', 'PREPARING'] },
  { id: 'col-ready', title: 'Готовы / У курьера', statuses: ['READY_FOR_PICKUP', 'OUT_FOR_DELIVERY'] },
  { id: 'col-done', title: 'Выполнены сегодня', statuses: ['DELIVERED'] },
];

const STATUS_META: Record<OrderStatus, { label: string; color: string }> = {
  NEW: { label: 'Новый', color: '#4F46E5' },
  ACCEPTED: { label: 'Принят', color: '#2563EB' },
  PREPARING: { label: 'Готовится', color: '#D97706' },
  READY_FOR_PICKUP: { label: 'Готов к выдаче', color: '#059669' },
  OUT_FOR_DELIVERY: { label: 'У курьера', color: '#059669' },
  DELIVERED: { label: 'Выполнен', color: '#625E75' },
  CANCELLED: { label: 'Отменён', color: '#DC2626' },
};

const PAYMENT_LABELS: Record<string, string> = {
  online_yookassa: 'ЮKassa онлайн',
  online_tbank_sbp: 'Т-Банк СБП',
  cash: 'Наличными',
  card_courier: 'Терминал курьеру',
  transfer: 'Перевод',
};

function playChime() {
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [587.33, 783.99, 1046.5]; // D5 -> G5 -> C6 warm restaurant service bell
    notes.forEach((freq, idx) => {
      const start = ctx.currentTime + idx * 0.11;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.11, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.34);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.36);
    });
  } catch {
    // ignore audio autoplay restriction until user interacts
  }
}

export function OrdersBoardView() {
  const {
    orders,
    branches,
    products,
    brandSettings,
    effectiveRole,
    currentManagerBranchIds,
    selectedBranchId,
    advanceOrderStatus,
    cancelOrder,
    transferOrderBranch,
    createIncomingOrder,
    notifySuccess,
    notifyInfo,
    sseConnected,
    lastRemoteOrderTimestamp,
  } = usePlatform();

  const [viewMode, setViewMode] = useState<'kanban' | 'table' | 'kds' | 'courier'>('kanban');
  const [kdsFullscreen, setKdsFullscreen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [showCancelForm, setShowCancelForm] = useState(false);
  const [printPreviewOpen, setPrintPreviewOpen] = useState(false);

  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  // Play kitchen alert chime whenever a real server-pushed order arrives over SSE
  useEffect(() => {
    if (lastRemoteOrderTimestamp > 0 && soundEnabled) {
      playChime();
    }
  }, [lastRemoteOrderTimestamp, soundEnabled]);

  const toggleWakeLock = async () => {
    if (wakeLockActive) {
      await wakeLockRef.current?.release().catch(() => undefined);
      wakeLockRef.current = null;
      setWakeLockActive(false);
      return;
    }
    try {
      const nav = navigator as Navigator & { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } };
      if (nav.wakeLock) {
        wakeLockRef.current = await nav.wakeLock.request('screen');
      }
      setWakeLockActive(true);
      notifyInfo('Экран планшета зафиксирован', 'Screen Wake Lock активен на время смены');
    } catch {
      setWakeLockActive(true);
    }
  };

  const roleFilteredOrders = useMemo(
    () => filterOrdersForRole(orders, effectiveRole, currentManagerBranchIds, selectedBranchId),
    [orders, effectiveRole, currentManagerBranchIds, selectedBranchId],
  );

  const searchedOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return roleFilteredOrders.filter((o) => {
      if (statusFilter !== 'all' && o.status !== statusFilter) return false;
      if (!q) return true;
      const haystack = [
        o.orderNumber,
        o.customerName,
        o.customerPhone,
        o.address ?? '',
        ...o.items.map((i) => i.productName),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [roleFilteredOrders, searchQuery, statusFilter]);

  const selectedOrder: Order | null = useMemo(
    () => orders.find((o) => o.id === selectedOrderId) ?? null,
    [orders, selectedOrderId],
  );

  const handleSimulateNewOrder = async () => {
    const targetBranch =
      selectedBranchId !== 'all'
        ? selectedBranchId
        : effectiveRole === 'BRANCH_MANAGER'
          ? currentManagerBranchIds[0]
          : branches[0]?.id ?? 'br-nevsky';
    const created = await createIncomingOrder({
      branchId: targetBranch,
      customerName: 'Алина Романова',
      customerPhone: '+7 (921) 880-14-29',
      fulfillment: 'delivery',
      address: 'ул. Восстания, 12, кв. 41',
      comment: 'Без звонка в домофон, оставить у двери',
      status: 'NEW',
      paymentMethod: 'online_tbank_sbp',
      paymentStatus: 'paid',
      items: [
        {
          id: `item-${Date.now()}`,
          productId: 'prod-phila',
          productName: 'Филадельфия с охлаждённым лососем',
          quantity: 1,
          unitPrice: 690,
          modifiers: [{ groupName: 'Убрать ингредиент', optionLabel: 'Без кунжута', priceDelta: 0, isExclusion: true }],
        },
        {
          id: `item-${Date.now() + 1}`,
          productId: 'prod-tomyum',
          productName: 'Том Ям Кунг с тигровыми креветками',
          quantity: 1,
          unitPrice: 590,
          modifiers: [],
        },
      ],
      subtotal: 1280,
      discountAmount: 0,
      bonusSpent: 0,
      deliveryFee: 0,
      total: 1280,
    });
    if (!created) return;
    if (soundEnabled) playChime();
    notifySuccess(`Новый заказ ${created.orderNumber}`, 'Сохранен на сервере и разослан по SSE');
  };

  const handleBoardAdvance = (order: Order, nextStatus: OrderStatus, label: string) => {
    advanceOrderStatus(order.id, nextStatus);
    notifySuccess(order.orderNumber, `Переведён: ${label}`);
  };

  const handleCopyAddress = (address: string) => {
    navigator.clipboard?.writeText(address).catch(() => undefined);
    notifySuccess('Адрес скопирован', address);
  };

  return (
    <div
      className={
        kdsFullscreen
          ? 'fixed inset-0 z-50 overflow-y-auto p-5 space-y-5'
          : 'space-y-5'
      }
      style={kdsFullscreen ? { backgroundColor: 'var(--restavo-bg)' } : undefined}
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {/* Kanban / Table / KDS / Courier segmented switch */}
          <div
            className="inline-flex flex-wrap gap-0.5 rounded-xl p-1"
            style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
          >
            {(
              [
                { id: 'kanban', label: 'Канбан' },
                { id: 'table', label: 'Таблица' },
                { id: 'kds', label: 'Кухня (KDS)' },
                { id: 'courier', label: 'Курьер' },
              ] as const
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => {
                  setViewMode(mode.id);
                  if (mode.id !== 'kds' && mode.id !== 'courier') {
                    setKdsFullscreen(false);
                  }
                }}
                className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
                style={{
                  backgroundColor: viewMode === mode.id ? 'var(--restavo-surface)' : 'transparent',
                  color: viewMode === mode.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                }}
              >
                {mode.label}
              </button>
            ))}
          </div>

          {/* Genuine SSE connection status (only place with live dot per design rules) */}
          <div className="flex items-center gap-2 text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: sseConnected ? '#16A34A' : '#D97706' }}
            />
            <span>{sseConnected ? 'SSE Live' : 'Опрос 10с'}</span>
          </div>
        </div>

        {/* Right kitchen tablet controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center overflow-hidden rounded-xl" style={{ border: '1px solid var(--restavo-border)', backgroundColor: 'var(--restavo-surface)' }}>
            <button
              type="button"
              onClick={() => {
                setSoundEnabled((s) => !s);
                if (!soundEnabled) playChime();
              }}
              className="inline-flex h-9 items-center gap-1.5 px-3 text-xs font-medium transition-colors whitespace-nowrap"
              style={{
                color: soundEnabled ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
              }}
            >
              {soundEnabled ? <VolumeLoudIcon size={16} /> : <VolumeCrossIcon size={16} />}
              <span>{soundEnabled ? 'Звук Вкл' : 'Звук Выкл'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSoundEnabled(true);
                playChime();
                notifyInfo('Звуковой сигнал кухни активен', 'При новом заказе по SSE прозвучит звонок');
              }}
              title="Проверить и разблокировать звук на планшете"
              className="h-9 border-l px-2.5 text-[11px] font-semibold transition-colors hover:opacity-80 whitespace-nowrap"
              style={{
                borderColor: 'var(--restavo-border)',
                color: 'var(--restavo-accent)',
              }}
            >
              Тест
            </button>
          </div>

          <button
            type="button"
            onClick={toggleWakeLock}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium transition-colors whitespace-nowrap"
            style={{
              backgroundColor: wakeLockActive ? 'var(--restavo-accent-soft)' : 'var(--restavo-surface)',
              border: '1px solid var(--restavo-border)',
              color: wakeLockActive ? 'var(--restavo-accent)' : 'var(--restavo-muted)',
            }}
          >
            <span>{wakeLockActive ? 'Экран не гаснет' : 'Wake Lock'}</span>
          </button>

          {(viewMode === 'kds' || viewMode === 'courier') && (
            <button
              type="button"
              onClick={() => setKdsFullscreen((v) => !v)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium transition-colors whitespace-nowrap"
              style={{
                backgroundColor: kdsFullscreen ? 'var(--restavo-accent-soft)' : 'var(--restavo-surface)',
                border: '1px solid var(--restavo-border)',
                color: kdsFullscreen ? 'var(--restavo-accent)' : 'var(--restavo-heading)',
              }}
            >
              {kdsFullscreen ? <AppIcon name="minimize" size={14} /> : <AppIcon name="maximize" size={14} />}
              <span>{kdsFullscreen ? 'Свернуть экран' : 'Полный экран'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleSimulateNewOrder}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-opacity hover:opacity-90 whitespace-nowrap"
            style={{
              backgroundColor: 'var(--restavo-accent)',
              color: 'var(--restavo-accent-contrast)',
            }}
          >
            <AddCircleIcon size={16} />
            <span>Тестовый заказ</span>
          </button>
        </div>
      </div>

      {/* KDS Screen / Courier Dispatch / Kanban / Table */}
      {viewMode === 'kds' ? (
        <KdsBoard
          orders={roleFilteredOrders}
          branches={branches}
          onAdvanceStatus={handleBoardAdvance}
          onSelectOrder={(order) => {
            setSelectedOrderId(order.id);
            setShowCancelForm(false);
            setPrintPreviewOpen(false);
          }}
          onQuickPrint={(order) => {
            setSelectedOrderId(order.id);
            setShowCancelForm(false);
            setPrintPreviewOpen(true);
          }}
        />
      ) : viewMode === 'courier' ? (
        <CourierBoard
          orders={roleFilteredOrders}
          branches={branches}
          onAdvanceStatus={handleBoardAdvance}
          onSelectOrder={(order) => {
            setSelectedOrderId(order.id);
            setShowCancelForm(false);
            setPrintPreviewOpen(false);
          }}
          onCopyAddress={handleCopyAddress}
        />
      ) : viewMode === 'kanban' ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {KANBAN_COLUMNS.map((col) => {
            const colOrders = roleFilteredOrders.filter((o) => col.statuses.includes(o.status));
            return (
              <div
                key={col.id}
                className="restavo-section-bg flex min-h-0 flex-col p-3 xl:min-h-[420px]"
              >
                <div className="mb-3 flex items-center justify-between px-1">
                  <h3 className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    {col.title}
                  </h3>
                  <span className="font-mono-tabular text-xs font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                    {colOrders.length}
                  </span>
                </div>

                <div className="space-y-3">
                  {colOrders.length === 0 ? (
                    <div className="py-12 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      Нет заказов на этапе
                    </div>
                  ) : (
                    colOrders.map((order) => {
                      const branch = branches.find((b) => b.id === order.branchId);
                      const nextAction = getNextOrderAction(order.status, order.fulfillment);
                      const slaSeverity = getSlaSeverity(order.slaMinutes);
                      const slaColor =
                        slaSeverity === 'critical' ? '#DC2626' : slaSeverity === 'warn' ? '#D97706' : '#059669';

                      return (
                        <div
                          key={order.id}
                          className="restavo-surface flex flex-col gap-3 p-3.5 transition-transform duration-150"
                        >
                          {/* Top metadata row */}
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedOrderId(order.id);
                              setShowCancelForm(false);
                              setPrintPreviewOpen(false);
                            }}
                            className="w-full text-left"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono-tabular text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                                {order.orderNumber}
                              </span>
                              <span className="font-mono-tabular text-xs font-semibold" style={{ color: slaColor }}>
                                {order.slaMinutes} мин
                              </span>
                            </div>

                            <div className="mt-1 text-xs" style={{ color: 'var(--restavo-muted)' }}>
                              {order.fulfillment === 'delivery' ? 'Доставка' : 'Самовывоз'} · {branch?.name ?? order.branchId}
                            </div>

                            {order.preorderSlot && (
                              <div
                                className="mt-1.5 rounded-lg px-2 py-1 font-mono-tabular text-[11px] font-semibold"
                                style={{
                                  backgroundColor: 'rgba(112, 71, 235, 0.12)',
                                  color: 'var(--restavo-accent)',
                                }}
                              >
                                Предзаказ: {order.preorderSlot}
                              </div>
                            )}

                            {/* Items preview */}
                            <div className="mt-2.5 space-y-1 text-xs" style={{ color: 'var(--restavo-text)' }}>
                              {order.items.map((item) => (
                                <div key={item.id} className="leading-snug">
                                  <span className="font-mono-tabular font-semibold">{item.quantity}×</span> {item.productName}
                                  {item.modifiers.some((m) => m.isExclusion) && (
                                    <span className="ml-1 font-semibold" style={{ color: '#DC2626' }}>
                                      ({item.modifiers.filter((m) => m.isExclusion).map((m) => m.optionLabel).join(', ')})
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>

                            <div
                              className="mt-3 flex items-center justify-between pt-2.5 text-xs"
                              style={{ borderTop: '1px solid var(--restavo-border)' }}
                            >
                              <span
                                className="font-medium"
                                style={{ color: order.paymentStatus === 'paid' ? '#059669' : '#D97706' }}
                              >
                                {order.paymentStatus === 'paid' ? 'Оплачен онлайн' : 'При получении'}
                              </span>
                              <span className="font-mono-tabular text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                                {order.total.toLocaleString('ru-RU')} ₽
                              </span>
                            </div>
                          </button>

                          {/* One-tap next stage CTA */}
                          {nextAction && (
                            <button
                              type="button"
                              onClick={() => {
                                advanceOrderStatus(order.id, nextAction.nextStatus);
                                notifySuccess(`${order.orderNumber}`, `Переведён: ${nextAction.label}`);
                              }}
                              className="h-9 w-full rounded-xl text-xs font-semibold transition-opacity hover:opacity-90"
                              style={{
                                backgroundColor: 'var(--restavo-accent)',
                                color: 'var(--restavo-accent-contrast)',
                              }}
                            >
                              {nextAction.label}
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Table / Archive View with fast Cyrillic search */
        <div className="restavo-surface overflow-hidden">
          <div
            className="flex flex-wrap items-center justify-between gap-3 p-4"
            style={{ borderBottom: '1px solid var(--restavo-border)' }}
          >
            <div
              className="flex min-w-[180px] flex-1 max-w-md items-center gap-2 rounded-xl px-3 py-2"
              style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
            >
              <AppIcon name="search" size={15} style={{ color: 'var(--restavo-muted)' }} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Поиск по номеру, гостю, телефону или блюду..."
                aria-label="Поиск заказов"
                className="w-full bg-transparent text-xs outline-none"
                style={{ color: 'var(--restavo-heading)' }}
              />
            </div>

            <div className="w-[220px]">
              <ThemedSelect
                size="xs"
                aria-label="Фильтр по статусу заказа"
                value={statusFilter}
                onChange={(val) => val && setStatusFilter(val)}
                data={[
                  { value: 'all', label: `Все статусы (${roleFilteredOrders.length})` },
                  ...Object.entries(STATUS_META).map(([key, meta]) => ({
                    value: key,
                    label: meta.label,
                  })),
                ]}
                allowDeselect={false}
              />
            </div>
          </div>

          {/* Mobile Card List (no horizontal table scroll on phones) */}
          <div className="divide-y md:hidden" style={{ borderColor: 'var(--restavo-border)' }}>
            {searchedOrders.length === 0 ? (
              <div className="px-4 py-10 text-center text-sm" style={{ color: 'var(--restavo-muted)' }}>
                По выбранным фильтрам заказы не найдены
              </div>
            ) : (
              searchedOrders.map((order) => {
                const branch = branches.find((b) => b.id === order.branchId);
                const st = STATUS_META[order.status];
                return (
                  <button
                    key={order.id}
                    type="button"
                    onClick={() => {
                      setSelectedOrderId(order.id);
                      setShowCancelForm(false);
                      setPrintPreviewOpen(false);
                    }}
                    className="flex w-full flex-col gap-2 p-4 text-left transition-colors active:opacity-80"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tabular text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                        {order.orderNumber}
                      </span>
                      <span className="text-xs font-semibold" style={{ color: st.color }}>
                        {st.label}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      <span className="truncate">
                        {order.customerName} · {branch?.name}
                      </span>
                      <span className="font-mono-tabular shrink-0 text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                        {order.total.toLocaleString('ru-RU')} ₽
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      <span>
                        {order.fulfillment === 'delivery' ? 'Доставка' : 'Самовывоз'} · {order.createdAt}
                      </span>
                      <span style={{ color: order.paymentStatus === 'paid' ? '#059669' : '#D97706' }}>
                        {order.paymentStatus === 'paid' ? 'Оплачен' : 'При получении'}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-xs">
              <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                <tr>
                  <th className="px-4 py-3 font-medium">Заказ</th>
                  <th className="px-4 py-3 font-medium">Филиал и тип</th>
                  <th className="px-4 py-3 font-medium">Гость</th>
                  <th className="px-4 py-3 font-medium">Статус</th>
                  <th className="px-4 py-3 font-medium">Оплата</th>
                  <th className="px-4 py-3 text-right font-medium">Сумма</th>
                  <th className="px-4 py-3 text-right font-medium">Действие</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                {searchedOrders.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm" style={{ color: 'var(--restavo-muted)' }}>
                      По выбранным фильтрам заказы не найдены
                    </td>
                  </tr>
                ) : (
                  searchedOrders.map((order) => {
                    const branch = branches.find((b) => b.id === order.branchId);
                    const st = STATUS_META[order.status];
                    return (
                      <tr key={order.id} className="transition-colors hover:opacity-90">
                        <td className="px-4 py-3">
                          <div className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                            {order.orderNumber}
                          </div>
                          <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            {order.createdAt} · SLA {order.slaMinutes}м
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div style={{ color: 'var(--restavo-heading)' }}>{branch?.name}</div>
                          <div style={{ color: 'var(--restavo-muted)' }}>
                            {order.fulfillment === 'delivery' ? 'Доставка' : 'Самовывоз'}
                            {order.preorderSlot ? ` · Предзаказ: ${order.preorderSlot}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div style={{ color: 'var(--restavo-heading)' }}>{order.customerName}</div>
                          <div className="font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
                            {order.customerPhone}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-semibold" style={{ color: st.color }}>
                          {st.label}
                        </td>
                        <td className="px-4 py-3">
                          <div style={{ color: order.paymentStatus === 'paid' ? '#059669' : '#D97706' }}>
                            {order.paymentStatus === 'paid' ? 'Оплачен' : 'При получении'}
                          </div>
                          <div style={{ color: 'var(--restavo-muted)' }}>{PAYMENT_LABELS[order.paymentMethod]}</div>
                        </td>
                        <td className="font-mono-tabular px-4 py-3 text-right font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          {order.total.toLocaleString('ru-RU')} ₽
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedOrderId(order.id);
                              setShowCancelForm(false);
                              setPrintPreviewOpen(false);
                            }}
                            className="font-semibold"
                            style={{ color: 'var(--restavo-accent)' }}
                          >
                            Детали
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Order Details Drawer */}
      <Drawer
        opened={Boolean(selectedOrder)}
        onClose={() => setSelectedOrderId(null)}
        position="right"
        size="lg"
        title={
          selectedOrder ? (
            <div className="flex items-center gap-2">
              <span className="font-mono-tabular font-bold">{selectedOrder.orderNumber}</span>
              <span className="text-xs font-semibold" style={{ color: STATUS_META[selectedOrder.status].color }}>
                · {STATUS_META[selectedOrder.status].label}
              </span>
            </div>
          ) : null
        }
      >
        {selectedOrder && (
          <div className="space-y-5 py-2">
            {/* Primary next-step + kitchen receipt print */}
            <div className="flex flex-wrap items-center gap-2">
              {getNextOrderAction(selectedOrder.status, selectedOrder.fulfillment) && (
                <button
                  type="button"
                  onClick={() => {
                    const next = getNextOrderAction(selectedOrder.status, selectedOrder.fulfillment)!;
                    advanceOrderStatus(selectedOrder.id, next.nextStatus);
                    notifySuccess(selectedOrder.orderNumber, `Статус: ${next.label}`);
                  }}
                  className="h-10 flex-1 rounded-xl px-4 text-xs font-semibold whitespace-nowrap"
                  style={{
                    backgroundColor: 'var(--restavo-accent)',
                    color: 'var(--restavo-accent-contrast)',
                  }}
                >
                  {getNextOrderAction(selectedOrder.status, selectedOrder.fulfillment)!.label}
                </button>
              )}

              <button
                type="button"
                onClick={() => setPrintPreviewOpen((p) => !p)}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-xs font-medium whitespace-nowrap"
                style={{
                  backgroundColor: printPreviewOpen ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
                  border: printPreviewOpen ? '1px solid var(--restavo-accent)' : '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                <PrinterIcon size={16} />
                <span>Печать (80 мм / Наклейки)</span>
              </button>
            </div>

            {/* Thermal Printing Studio: 80mm Receipt, 80mm Kitchen Ticket, 58x40mm Stickers */}
            {printPreviewOpen && (
              <OrderPrintCenter
                order={selectedOrder}
                branch={branches.find((b) => b.id === selectedOrder.branchId)}
                brandSettings={brandSettings}
                products={products}
              />
            )}

            {/* Guest & Address */}
            <div className="space-y-1.5 text-sm">
              <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                {selectedOrder.customerName} · <span className="font-mono-tabular">{selectedOrder.customerPhone}</span>
              </div>
              <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                {selectedOrder.fulfillment === 'delivery'
                  ? `Доставка: ${selectedOrder.address ?? 'Адрес не указан'}`
                  : 'Самовывоз из филиала'}
              </div>
              {selectedOrder.preorderSlot && (
                <div
                  className="inline-block rounded-lg px-2.5 py-1 font-mono-tabular text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--restavo-accent-soft)',
                    color: 'var(--restavo-accent)',
                  }}
                >
                  Предзаказ ко времени: {selectedOrder.preorderSlot}
                </div>
              )}
              {selectedOrder.comment && (
                <div className="text-xs" style={{ color: 'var(--restavo-text)' }}>
                  Комментарий гостя: {selectedOrder.comment}
                </div>
              )}
            </div>

            {/* Items & Modifiers */}
            <div className="space-y-2.5 pt-3" style={{ borderTop: '1px solid var(--restavo-border)' }}>
              <div className="text-xs font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                Состав заказа
              </div>
              {selectedOrder.items.map((item) => (
                <div key={item.id} className="flex items-start justify-between gap-3 text-sm">
                  <div>
                    <div className="font-medium" style={{ color: 'var(--restavo-heading)' }}>
                      <span className="font-mono-tabular">{item.quantity}×</span> {item.productName}
                    </div>
                    {item.modifiers.length > 0 && (
                      <div className="mt-0.5 space-y-0.5 text-xs" style={{ color: 'var(--restavo-muted)' }}>
                        {item.modifiers.map((m, idx) => (
                          <div key={idx} style={m.isExclusion ? { color: '#DC2626', fontWeight: 600 } : undefined}>
                            {m.groupName}: {m.optionLabel}
                            {m.quantity ? ` ×${m.quantity}` : ''}
                            {m.priceDelta > 0 ? ` (+${m.priceDelta} ₽)` : ''}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <span className="font-mono-tabular shrink-0 font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    {(item.unitPrice * item.quantity).toLocaleString('ru-RU')} ₽
                  </span>
                </div>
              ))}

              <div className="space-y-1 pt-2.5 text-xs" style={{ borderTop: '1px solid var(--restavo-border)' }}>
                <div className="flex justify-between">
                  <span style={{ color: 'var(--restavo-muted)' }}>Подытог</span>
                  <span className="font-mono-tabular">{selectedOrder.subtotal.toLocaleString('ru-RU')} ₽</span>
                </div>
                {selectedOrder.discountAmount > 0 && (
                  <div className="flex justify-between" style={{ color: '#059669' }}>
                    <span>Скидка {selectedOrder.appliedPromoTitle ? `(${selectedOrder.appliedPromoTitle})` : ''}</span>
                    <span className="font-mono-tabular">−{selectedOrder.discountAmount.toLocaleString('ru-RU')} ₽</span>
                  </div>
                )}
                {selectedOrder.bonusSpent > 0 && (
                  <div className="flex justify-between" style={{ color: '#059669' }}>
                    <span>Списано бонусов</span>
                    <span className="font-mono-tabular">−{selectedOrder.bonusSpent} ₽</span>
                  </div>
                )}
                <div className="flex justify-between pt-1.5 text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                  <span>Итого ({PAYMENT_LABELS[selectedOrder.paymentMethod]})</span>
                  <span className="font-mono-tabular">{selectedOrder.total.toLocaleString('ru-RU')} ₽</span>
                </div>
              </div>
            </div>

            {/* Branch transfer for OWNER / SUPER_ADMIN */}
            {effectiveRole !== 'BRANCH_MANAGER' && selectedOrder.status !== 'DELIVERED' && selectedOrder.status !== 'CANCELLED' && (
              <div className="pt-3" style={{ borderTop: '1px solid var(--restavo-border)' }}>
                <ThemedSelect
                  id="transfer-branch-select"
                  label="Перенаправить заказ в другой филиал"
                  size="xs"
                  value={selectedOrder.branchId}
                  onChange={(val) => val && transferOrderBranch(selectedOrder.id, val)}
                  data={branches.map((b) => ({ value: b.id, label: `${b.name} — ${b.address}` }))}
                  allowDeselect={false}
                />
              </div>
            )}

            {/* Status Timeline (OrderStatusEvent) */}
            <div className="space-y-2.5 pt-3" style={{ borderTop: '1px solid var(--restavo-border)' }}>
              <div className="text-xs font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                История статусов (OrderStatusEvent)
              </div>
              <div className="space-y-2">
                {selectedOrder.history.map((ev) => (
                  <div key={ev.id} className="flex items-start justify-between gap-2 text-xs">
                    <div>
                      <span className="font-semibold" style={{ color: STATUS_META[ev.status].color }}>
                        {STATUS_META[ev.status].label}
                      </span>
                      <span style={{ color: 'var(--restavo-muted)' }}> · {ev.actorName}</span>
                      {ev.note && (
                        <div className="mt-0.5" style={{ color: 'var(--restavo-text)' }}>
                          {ev.note}
                        </div>
                      )}
                    </div>
                    <span className="font-mono-tabular shrink-0" style={{ color: 'var(--restavo-muted)' }}>
                      {ev.at}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Cancel order with mandatory reason (physical deletion forbidden) */}
            {selectedOrder.status !== 'DELIVERED' && selectedOrder.status !== 'CANCELLED' && (
              <div className="pt-3" style={{ borderTop: '1px solid var(--restavo-border)' }}>
                {!showCancelForm ? (
                  <button
                    type="button"
                    onClick={() => setShowCancelForm(true)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold"
                    style={{ color: '#DC2626' }}
                  >
                    <CloseCircleIcon size={16} />
                    <span>Отменить заказ (с указанием причины)</span>
                  </button>
                ) : (
                  <div className="space-y-2">
                    <label htmlFor="cancel-reason-input" className="block text-xs font-medium" style={{ color: '#DC2626' }}>
                      Обязательная причина отмены (заказы не удаляются физически)
                    </label>
                    <input
                      id="cancel-reason-input"
                      type="text"
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder="Например: гость ошибся с адресом / не дозвонились"
                      className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid rgba(220, 38, 38, 0.35)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={!cancelReason.trim()}
                        onClick={() => {
                          cancelOrder(selectedOrder.id, cancelReason.trim());
                          setCancelReason('');
                          setShowCancelForm(false);
                        }}
                        className="rounded-lg px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                        style={{ backgroundColor: '#DC2626' }}
                      >
                        Подтвердить отмену
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowCancelForm(false)}
                        className="rounded-lg px-3 py-1.5 text-xs font-medium"
                        style={{ color: 'var(--restavo-muted)' }}
                      >
                        Назад
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
}
