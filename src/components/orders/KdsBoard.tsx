import React, { useEffect, useMemo, useState } from 'react';
import { AppIcon } from '../icons/AppIcon';
import type { Branch, Order, OrderStatus } from '../../types/domain';
import { getNextOrderAction, getSlaSeverity } from '../../utils/commerceEngine';

interface KdsBoardProps {
  orders: Order[];
  branches: Branch[];
  onAdvanceStatus: (order: Order, nextStatus: OrderStatus, label: string) => void;
  onSelectOrder: (order: Order) => void;
  onQuickPrint: (order: Order) => void;
}

const STAGE_LABEL: Record<string, string> = {
  NEW: 'Новый тикет',
  ACCEPTED: 'Принят кухней',
  PREPARING: 'Готовится',
};

function formatElapsedClock(baseMinutes: number, extraSec: number): string {
  const totalSec = Math.max(0, Math.round(baseMinutes * 60) + extraSec);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function KdsBoard({
  orders,
  branches,
  onAdvanceStatus,
  onSelectOrder,
  onQuickPrint,
}: KdsBoardProps) {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [stageFilter, setStageFilter] = useState<'all' | 'NEW' | 'ACCEPTED' | 'PREPARING'>('all');

  useEffect(() => {
    const id = window.setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const kitchenOrders = useMemo(() => {
    const active = orders.filter((o) =>
      stageFilter === 'all'
        ? o.status === 'NEW' || o.status === 'ACCEPTED' || o.status === 'PREPARING'
        : o.status === stageFilter,
    );

    const severityRank = (o: Order) => {
      const sev = getSlaSeverity(o.slaMinutes);
      if (sev === 'critical') return 0;
      if (sev === 'warn') return 1;
      return 2;
    };

    return [...active].sort((a, b) => {
      const sevDiff = severityRank(a) - severityRank(b);
      if (sevDiff !== 0) return sevDiff;
      return b.slaMinutes - a.slaMinutes;
    });
  }, [orders, stageFilter]);

  const counts = useMemo(() => {
    const allActive = orders.filter(
      (o) => o.status === 'NEW' || o.status === 'ACCEPTED' || o.status === 'PREPARING',
    );
    return {
      all: allActive.length,
      NEW: allActive.filter((o) => o.status === 'NEW').length,
      ACCEPTED: allActive.filter((o) => o.status === 'ACCEPTED').length,
      PREPARING: allActive.filter((o) => o.status === 'PREPARING').length,
      overdue: allActive.filter((o) => getSlaSeverity(o.slaMinutes) === 'critical').length,
    };
  }, [orders]);

  return (
    <div className="space-y-4">
      {/* KDS Stage Filter & Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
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
              className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
              style={{
                backgroundColor: stageFilter === item.id ? 'var(--restavo-surface)' : 'transparent',
                color: stageFilter === item.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
              }}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-xs" style={{ color: 'var(--restavo-muted)' }}>
          <span className="font-mono-tabular">
            Активных тикетов: <strong style={{ color: 'var(--restavo-heading)' }}>{counts.all}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-tabular">
            Просрочка SLA:{' '}
            <strong style={{ color: counts.overdue > 0 ? '#DC2626' : '#059669' }}>
              {counts.overdue}
            </strong>
          </span>
        </div>
      </div>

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
            const branchName = branches.find((b) => b.id === order.branchId)?.name ?? order.branchId;
            const severity = getSlaSeverity(order.slaMinutes);
            const nextAction = getNextOrderAction(order.status, order.fulfillment);
            const hasExclusions = order.items.some((it) => it.modifiers.some((m) => m.isExclusion));

            const slaColor =
              severity === 'critical' ? '#DC2626' : severity === 'warn' ? '#D97706' : '#059669';
            const slaText =
              severity === 'critical' ? 'Просрочка' : severity === 'warn' ? 'Внимание' : 'В норме';

            return (
              <article
                key={order.id}
                className="restavo-surface flex flex-col justify-between overflow-hidden"
                style={{
                  borderColor: severity === 'critical' ? '#DC2626' : 'var(--restavo-border)',
                  borderWidth: severity === 'critical' ? '2px' : '1px',
                }}
              >
                {/* Ticket Header */}
                <div className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectOrder(order)}
                      className="text-left hover:opacity-80"
                    >
                      <div className="font-mono-tabular text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
                        {order.orderNumber}
                      </div>
                      <div className="mt-0.5 text-xs" style={{ color: 'var(--restavo-muted)' }}>
                        {STAGE_LABEL[order.status] ?? order.status} · {branchName} ·{' '}
                        {order.fulfillment === 'pickup' ? 'Самовывоз' : 'Доставка'}
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5">
                      <div className="text-right">
                        <div
                          className="font-mono-tabular inline-flex items-center gap-1 text-base font-bold"
                          style={{ color: slaColor }}
                        >
                          <AppIcon name="clock" size={14} />
                          <span>{formatElapsedClock(order.slaMinutes, elapsedSeconds)}</span>
                        </div>
                        <div className="text-[11px] font-semibold" style={{ color: slaColor }}>
                          {slaText}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onQuickPrint(order)}
                        aria-label={`Печать бегунка ${order.orderNumber}`}
                        className="flex h-9 w-9 items-center justify-center rounded-xl transition-colors"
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

                  {/* Dishes List */}
                  <div className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                    {order.items.map((item) => (
                      <div key={item.id} className="py-2.5 first:pt-1 last:pb-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-sm font-bold leading-snug" style={{ color: 'var(--restavo-heading)' }}>
                            <span className="font-mono-tabular mr-1.5" style={{ color: 'var(--restavo-accent)' }}>
                              {item.quantity}×
                            </span>
                            {item.productName}
                          </span>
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
                    ))}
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
                      className="h-12 w-full rounded-xl text-sm font-bold transition-opacity hover:opacity-90 active:scale-[0.99]"
                      style={{
                        backgroundColor:
                          order.status === 'PREPARING'
                            ? '#059669'
                            : 'var(--restavo-accent)',
                        color: '#FFFFFF',
                      }}
                    >
                      {nextAction.label}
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
