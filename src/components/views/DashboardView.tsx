import React, { useEffect, useMemo, useState } from 'react';
import {
  Bag4Icon,
  BoltCircleIcon,
  ClipboardListIcon,
  PauseCircleIcon,
  PlayCircleIcon,
  Shop2Icon,
  StarShineIcon,
} from '../icons/SolarIcons';
import { usePlatform } from '../../context/PlatformContext';
import { apiV1 } from '../../api/client';
import type { AnalyticsPeriodKey, AnalyticsSummarySnapshot } from '../../types/domain';
import { filterOrdersForRole, getNextOrderAction, getSlaSeverity } from '../../utils/commerceEngine';
import { AiStrategistDrawer } from '../common/AiStrategistDrawer';

type DashboardPeriodKey = Extract<AnalyticsPeriodKey, 'today' | '7d' | '30d'>;

const PERIOD_LABELS: Record<DashboardPeriodKey, string> = {
  today: 'за сегодня',
  '7d': 'за 7 дней',
  '30d': 'за 30 дней',
};

const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  NEW: { label: 'Новый', color: '#4F46E5' },
  ACCEPTED: { label: 'Принят', color: '#2563EB' },
  PREPARING: { label: 'Готовится', color: '#D97706' },
  READY_FOR_PICKUP: { label: 'Готов к выдаче', color: '#059669' },
  OUT_FOR_DELIVERY: { label: 'У курьера', color: '#059669' },
  DELIVERED: { label: 'Выполнен', color: '#625E75' },
  CANCELLED: { label: 'Отменён', color: '#DC2626' },
};

export function DashboardView() {
  const {
    orders,
    branches,
    setBranches,
    products,
    effectiveRole,
    currentManagerBranchIds,
    selectedBranchId,
    setActiveSection,
    navigateToRoute,
    advanceOrderStatus,
    license,
    notifyInfo,
    notifySuccess,
  } = usePlatform();

  const [period, setPeriod] = useState<DashboardPeriodKey>('today');
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [serverSummary, setServerSummary] = useState<AnalyticsSummarySnapshot | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoadingSummary(true);
    apiV1
      .getAnalyticsSummary({
        period,
        branchId: selectedBranchId !== 'all' ? selectedBranchId : undefined,
      })
      .then((res) => {
        if (!cancelled) {
          setServerSummary(res.summary);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setServerSummary(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingSummary(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [period, selectedBranchId, orders.length]);

  const visibleOrders = useMemo(
    () => filterOrdersForRole(orders, effectiveRole, currentManagerBranchIds, selectedBranchId),
    [orders, effectiveRole, currentManagerBranchIds, selectedBranchId],
  );

  const activeOrders = useMemo(
    () => visibleOrders.filter((o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED'),
    [visibleOrders],
  );

  const metrics = useMemo(() => {
    // ARC-108 & ARC-125: Truthful metrics from server PostgreSQL analytics (no fake multipliers)
    const validOrders = visibleOrders.filter((o) => o.status !== 'CANCELLED' && !o.isTest);
    const localRevenue = validOrders.reduce((sum, o) => sum + o.total, 0);
    const localOrdersCount = validOrders.length;
    const localAvgCheck = localOrdersCount > 0 ? Math.round(localRevenue / localOrdersCount) : 0;

    const revenue = serverSummary ? Math.round(serverSummary.netRevenue ?? serverSummary.totalRevenue) : localRevenue;
    const grossRevenue = serverSummary?.grossRevenue ?? revenue;
    const refundedTotal = serverSummary?.refundedTotal ?? 0;
    const ordersCount = serverSummary ? serverSummary.totalOrders : localOrdersCount;
    const avgCheck = serverSummary ? Math.round(serverSummary.avgCheck) : localAvgCheck;
    const deliveryShare = serverSummary
      ? Math.round(serverSummary.deliverySharePercent)
      : localOrdersCount > 0
        ? Math.round((validOrders.filter((o) => o.fulfillment === 'delivery').length / localOrdersCount) * 100)
        : 0;
    const onlineShare = serverSummary ? Math.round(serverSummary.onlinePaymentSharePercent) : 0;
    const cancelRate = serverSummary ? Math.round(serverSummary.cancelRatePercent) : 0;
    const repeatShare = serverSummary ? Math.round(serverSummary.repeatGuestSharePercent) : 0;
    const avgSla =
      activeOrders.length > 0
        ? Math.round(activeOrders.reduce((sum, o) => sum + o.slaMinutes, 0) / activeOrders.length)
        : null;

    return {
      revenue,
      grossRevenue,
      refundedTotal,
      ordersCount,
      avgCheck,
      deliveryShare,
      onlineShare,
      cancelRate,
      repeatShare,
      avgSla,
    };
  }, [serverSummary, visibleOrders, activeOrders]);

  const pausedBranches = branches.filter((b) => b.status === 'paused');
  const stoppedProductsCount = products.filter((p) => !p.inStock).length;

  const toggleFirstBranchPause = () => {
    const targetId = selectedBranchId === 'all' ? branches[0]?.id : selectedBranchId;
    if (!targetId) return;
    const target = branches.find((b) => b.id === targetId);
    if (!target) return;
    const nextStatus = target.status === 'paused' ? 'open' : 'paused';
    setBranches((prev) => prev.map((b) => (b.id === targetId ? { ...b, status: nextStatus } : b)));
    notifyInfo(
      nextStatus === 'paused' ? `Приём заказов на паузе` : `Приём заказов возобновлён`,
      `Филиал «${target.name}» переведён в статус «${nextStatus === 'paused' ? 'Пауза' : 'Открыт'}»`,
    );
  };

  return (
    <div className="space-y-6">
      {/* Header row with period switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Операционная сводка
          </h2>
          <p className="mt-0.5 text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Ключевые показатели сети, текущая загрузка кухни и быстрые действия
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div
            className="inline-flex rounded-xl p-1"
            style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
          >
            {(
              [
                { id: 'today', label: 'Сегодня' },
                { id: '7d', label: '7 дней' },
                { id: '30d', label: 'Месяц' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPeriod(opt.id)}
                className="rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap"
                style={{
                  backgroundColor: period === opt.id ? 'var(--restavo-surface)' : 'transparent',
                  color: period === opt.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setAiDrawerOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-opacity hover:opacity-90 whitespace-nowrap"
            style={{
              backgroundColor: 'var(--restavo-accent-soft)',
              color: 'var(--restavo-accent)',
            }}
          >
            <StarShineIcon size={16} />
            AI-аудит сети
          </button>
        </div>
      </div>

      {/* Contextual actionable alert strip (only when an actual operational condition exists) */}
      {(pausedBranches.length > 0 || license.enforcementMode !== 'none') && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm"
          style={{
            backgroundColor: 'rgba(217, 119, 6, 0.08)',
            border: '1px solid rgba(217, 119, 6, 0.25)',
            color: 'var(--restavo-heading)',
          }}
        >
          <div>
            {pausedBranches.length > 0 && (
              <span>
                Приём заказов на паузе: <strong>{pausedBranches.map((b) => b.name).join(', ')}</strong>. Гости видят уведомление на витрине.
              </span>
            )}
            {license.enforcementMode !== 'none' && (
              <span>
                {' '}
                Статус подписки RESTAVO:{' '}
                <strong>
                  {license.enforcementMode === 'owner_banner'
                    ? 'истекает срок оплаты / активен grace-период'
                    : license.enforcementMode === 'orders_disabled'
                      ? 'ограничена (приём новых заказов остановлен, обработка текущих и возвраты доступны)'
                      : license.enforcementMode === 'suspended'
                        ? 'приостановлена (новые заказы заблокированы, история и возвраты сохранены)'
                        : 'ограничена по модулям'}
                </strong>
                .
              </span>
            )}
          </div>
          {pausedBranches.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setBranches((prev) => prev.map((b) => (b.status === 'paused' ? { ...b, status: 'open' } : b)));
                notifySuccess('Все филиалы открыты', 'Приём заказов на витрине возобновлён');
              }}
              className="rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap"
              style={{ backgroundColor: '#D97706', color: '#FFFFFF' }}
            >
              Возобновить приём
            </button>
          )}
        </div>
      )}

      {/* 4 Compact KPI Strip (2x2 on mobile, 4x1 on desktop) */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {[
          {
            label: 'Чистая выручка',
            value: `${metrics.revenue.toLocaleString('ru-RU')} ₽`,
            badge: loadingSummary ? 'обновл…' : PERIOD_LABELS[period],
            badgeColor: 'var(--restavo-muted)',
            meta:
              metrics.refundedTotal > 0
                ? `валовая ${metrics.grossRevenue.toLocaleString('ru-RU')} ₽ · возвраты ${metrics.refundedTotal.toLocaleString('ru-RU')} ₽`
                : 'подтверждённые заказы без тестовых',
          },
          {
            label: 'Заказы',
            value: metrics.ordersCount.toLocaleString('ru-RU'),
            badge: `доставка ${metrics.deliveryShare}%`,
            badgeColor: '#059669',
            meta: `онлайн-оплата ${metrics.onlineShare}% · отмены ${metrics.cancelRate}%`,
          },
          {
            label: 'Средний чек',
            value: `${metrics.avgCheck.toLocaleString('ru-RU')} ₽`,
            badge: `повторн. ${metrics.repeatShare}%`,
            badgeColor: 'var(--restavo-accent)',
            meta: 'факт по серверной аналитике',
          },
          {
            label: 'На кухне / SLA',
            value: `${activeOrders.length} активн.`,
            badge: metrics.avgSla !== null ? `${metrics.avgSla} мин` : 'нет очереди',
            badgeColor: metrics.avgSla !== null && metrics.avgSla >= 35 ? '#DC2626' : '#059669',
            meta: `в стоп-листе: ${stoppedProductsCount} поз.`,
          },
        ].map((kpi) => (
          <div key={kpi.label} className="restavo-surface p-5">
            <div className="flex items-center justify-between gap-2 text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              <span>{kpi.label}</span>
              <span className="font-mono-tabular font-semibold" style={{ color: kpi.badgeColor }}>
                {kpi.badge}
              </span>
            </div>
            <div className="font-mono-tabular mt-2.5 text-2xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
              {kpi.value}
            </div>
            <div className="mt-1.5 text-xs" style={{ color: 'var(--restavo-muted)' }}>
              {kpi.meta}
            </div>
          </div>
        ))}
      </div>

      {/* 2-Column Main Workspace: Active Orders Feed + Quick Owner Actions */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Active Orders Mini-Feed */}
        <section className="restavo-surface lg:col-span-8 p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Активные заказы на кухне
              </h3>
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Переводите заказы по этапам прямо отсюда или откройте полную Канбан-доску
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveSection('orders')}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
              style={{
                backgroundColor: 'var(--restavo-accent-soft)',
                color: 'var(--restavo-accent)',
              }}
            >
              <ClipboardListIcon size={15} />
              Открыть доску
            </button>
          </div>

          {activeOrders.length === 0 ? (
            <div className="py-10 text-center text-sm" style={{ color: 'var(--restavo-muted)' }}>
              Все текущие заказы выполнены. Откройте витрину, чтобы оформить тестовый заказ.
            </div>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
              {activeOrders.slice(0, 6).map((order) => {
                const branchName = branches.find((b) => b.id === order.branchId)?.name ?? order.branchId;
                const nextAction = getNextOrderAction(order.status, order.fulfillment);
                const slaState = getSlaSeverity(order.slaMinutes);
                const st = STATUS_LABELS[order.status] ?? { label: order.status, color: '#625E75' };

                return (
                  <div key={order.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-1 last:pb-0">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          {order.orderNumber}
                        </span>
                        <span aria-hidden="true" style={{ color: 'var(--restavo-muted)' }}>·</span>
                        <span className="font-medium" style={{ color: st.color }}>
                          {st.label}
                        </span>
                        <span aria-hidden="true" style={{ color: 'var(--restavo-muted)' }}>·</span>
                        <span
                          className="font-mono-tabular text-xs font-medium"
                          style={{
                            color: slaState === 'critical' ? '#DC2626' : slaState === 'warn' ? '#D97706' : '#059669',
                          }}
                        >
                          {order.slaMinutes} мин
                        </span>
                      </div>
                      <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                        {branchName} · {order.fulfillment === 'delivery' ? 'Доставка' : 'Самовывоз'} · {order.customerName} ·{' '}
                        <span className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-text)' }}>
                          {order.total.toLocaleString('ru-RU')} ₽
                        </span>
                      </div>
                    </div>

                    {nextAction && (
                      <button
                        type="button"
                        onClick={() => {
                          advanceOrderStatus(order.id, nextAction.nextStatus);
                          notifySuccess(`Заказ ${order.orderNumber}`, `Новый статус: ${nextAction.label}`);
                        }}
                        className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90 whitespace-nowrap"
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
              })}
            </div>
          )}
        </section>

        {/* Right: Quick Owner Actions */}
        <aside className="restavo-surface lg:col-span-4 flex flex-col justify-between p-5">
          <div className="space-y-3">
            <div>
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Быстрые действия
              </h3>
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Частые операции смены в 1 клик
              </p>
            </div>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => setActiveSection('products')}
                className="flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-left transition-colors"
                style={{ backgroundColor: 'var(--restavo-section)' }}
              >
                <Bag4Icon size={20} style={{ color: 'var(--restavo-accent)' }} />
                <div className="min-w-0">
                  <div className="text-sm font-medium" style={{ color: 'var(--restavo-heading)' }}>
                    Управление стоп-листом
                  </div>
                  <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Сейчас в стопе: {stoppedProductsCount} поз.
                  </div>
                </div>
              </button>

              {effectiveRole !== 'BRANCH_MANAGER' && (
                <button
                  type="button"
                  onClick={() => setActiveSection('marketing')}
                  className="flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-left transition-colors"
                  style={{ backgroundColor: 'var(--restavo-section)' }}
                >
                  <BoltCircleIcon size={20} style={{ color: 'var(--restavo-accent)' }} />
                  <div className="min-w-0">
                    <div className="text-sm font-medium" style={{ color: 'var(--restavo-heading)' }}>
                      Создать акцию или промокод
                    </div>
                    <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      Мастер из 3 блоков + защита маржи
                    </div>
                  </div>
                </button>
              )}

              <button
                type="button"
                onClick={toggleFirstBranchPause}
                className="flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-left transition-colors"
                style={{ backgroundColor: 'var(--restavo-section)' }}
              >
                {pausedBranches.length > 0 ? (
                  <PlayCircleIcon size={20} style={{ color: '#059669' }} />
                ) : (
                  <PauseCircleIcon size={20} style={{ color: '#D97706' }} />
                )}
                <div className="min-w-0">
                  <div className="text-sm font-medium" style={{ color: 'var(--restavo-heading)' }}>
                    {pausedBranches.length > 0 ? 'Снять филиал с паузы' : 'Пауза приёма заказов'}
                  </div>
                  <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    {selectedBranchId === 'all' ? branches[0]?.name : branches.find((b) => b.id === selectedBranchId)?.name}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => navigateToRoute('storefront')}
                className="flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-left transition-colors"
                style={{ backgroundColor: 'var(--restavo-section)' }}
              >
                <Shop2Icon size={20} style={{ color: 'var(--restavo-accent)' }} />
                <div className="min-w-0">
                  <div className="text-sm font-medium" style={{ color: 'var(--restavo-heading)' }}>
                    Открыть витрину гостя
                  </div>
                  <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Проверить меню, модификаторы и чекаут
                  </div>
                </div>
              </button>
            </div>
          </div>

          <div
            className="mt-5 pt-4 text-xs"
            style={{ borderTop: '1px solid var(--restavo-border)', color: 'var(--restavo-muted)' }}
          >
            Тариф RESTAVO: <strong style={{ color: 'var(--restavo-heading)' }}>{license.planName}</strong> · Филиалы:{' '}
            <span className="font-mono-tabular">
              {branches.length}/{license.maxBranches === null ? '∞' : license.maxBranches}
            </span>
          </div>
        </aside>
      </div>

      <AiStrategistDrawer opened={aiDrawerOpen} onClose={() => setAiDrawerOpen(false)} />
    </div>
  );
}
