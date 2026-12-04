import React, { useMemo } from 'react';
import { AppIcon } from '../icons/AppIcon';
import type { Branch, Order, OrderStatus } from '../../types/domain';
import { getNextOrderAction } from '../../utils/commerceEngine';

interface CourierBoardProps {
  orders: Order[];
  branches: Branch[];
  onAdvanceStatus: (order: Order, nextStatus: OrderStatus, label: string) => void;
  onSelectOrder: (order: Order) => void;
  onCopyAddress: (address: string) => void;
}

const PAYMENT_COLLECTION_LABEL: Record<Order['paymentMethod'], string> = {
  online_tbank_sbp: 'Т-Банк СБП',
  online_yookassa: 'ЮKassa',
  card_courier: 'Терминал курьеру',
  cash: 'Наличными курьеру',
  transfer: 'Перевод',
};

export function CourierBoard({
  orders,
  branches,
  onAdvanceStatus,
  onSelectOrder,
  onCopyAddress,
}: CourierBoardProps) {
  const readyOrders = useMemo(
    () => orders.filter((o) => o.status === 'READY_FOR_PICKUP'),
    [orders],
  );
  const enRouteOrders = useMemo(
    () => orders.filter((o) => o.status === 'OUT_FOR_DELIVERY'),
    [orders],
  );

  const renderCard = (order: Order) => {
    const branchName = branches.find((b) => b.id === order.branchId)?.name ?? order.branchId;
    const nextAction =
      order.status === 'READY_FOR_PICKUP' && order.fulfillment === 'delivery'
        ? { nextStatus: 'OUT_FOR_DELIVERY' as OrderStatus, label: 'Забрал в доставку' }
        : getNextOrderAction(order.status, order.fulfillment);
    const isPaidOnline = order.paymentStatus === 'paid';
    const cleanTel = order.customerPhone.replace(/[^\d+]/g, '');

    return (
      <article key={order.id} className="restavo-surface flex flex-col justify-between overflow-hidden">
        <div className="space-y-3 p-4">
          <div className="flex items-start justify-between gap-2">
            <button
              type="button"
              onClick={() => onSelectOrder(order)}
              className="text-left hover:opacity-80"
            >
              <div className="font-mono-tabular text-lg font-bold" style={{ color: 'var(--restavo-heading)' }}>
                {order.orderNumber}
              </div>
              <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                {branchName} · {order.fulfillment === 'pickup' ? 'Самовывоз' : 'Доставка'} · {order.createdAt}
              </div>
            </button>

            <div className="text-right">
              <div
                className="font-mono-tabular text-sm font-bold"
                style={{ color: isPaidOnline ? '#059669' : '#D97706' }}
              >
                {isPaidOnline ? 'Оплачен онлайн' : `К получению: ${order.total.toLocaleString('ru-RU')} ₽`}
              </div>
              <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                {PAYMENT_COLLECTION_LABEL[order.paymentMethod]}
              </div>
            </div>
          </div>

          {order.preorderSlot && (
            <div
              className="flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--restavo-accent-soft)',
                color: 'var(--restavo-accent)',
              }}
            >
              <AppIcon name="alarm" size={14} className="shrink-0" />
              <span>Ко времени: {order.preorderSlot}</span>
            </div>
          )}

          {/* Address & Contact */}
          <div
            className="space-y-2 rounded-xl p-3 text-xs"
            style={{ backgroundColor: 'var(--restavo-section)' }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                <AppIcon name="locationPin" size={14} className="mt-0.5 shrink-0" style={{ color: 'var(--restavo-accent)' }} />
                <div className="min-w-0">
                  <div className="font-semibold leading-snug" style={{ color: 'var(--restavo-heading)' }}>
                    {order.fulfillment === 'pickup'
                      ? `Самовывоз из филиала «${branchName}»`
                      : order.address || 'Адрес не указан'}
                  </div>
                  <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    {order.customerName} · {order.customerPhone}
                  </div>
                </div>
              </div>

              {order.address && order.fulfillment === 'delivery' && (
                <button
                  type="button"
                  onClick={() => onCopyAddress(order.address!)}
                  aria-label={`Скопировать адрес ${order.orderNumber}`}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  <AppIcon name="copy" size={12} />
                  <span>Адрес</span>
                </button>
              )}
            </div>

            {order.comment && (
              <div className="border-t pt-2 text-xs" style={{ borderColor: 'var(--restavo-border)', color: 'var(--restavo-text)' }}>
                <strong>Комментарий:</strong> {order.comment}
              </div>
            )}
          </div>

          {/* Compact Items Summary */}
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            {order.items.map((it) => `${it.quantity}× ${it.productName}`).join(' · ')}
          </div>
        </div>

        {/* Bottom 1-Tap Actions */}
        <div
          className="flex items-center gap-2 p-3"
          style={{
            backgroundColor: 'var(--restavo-section)',
            borderTop: '1px solid var(--restavo-border)',
          }}
        >
          {cleanTel && (
            <a
              href={`tel:${cleanTel}`}
              className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-opacity hover:opacity-85"
              style={{
                backgroundColor: 'var(--restavo-surface)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              <AppIcon name="phone" size={14} />
              <span>Позвонить</span>
            </a>
          )}

          {nextAction && (
            <button
              type="button"
              onClick={() => onAdvanceStatus(order, nextAction.nextStatus, nextAction.label)}
              className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl text-xs font-bold text-white transition-opacity hover:opacity-90"
              style={{
                backgroundColor:
                  order.status === 'OUT_FOR_DELIVERY' ? '#059669' : 'var(--restavo-accent)',
              }}
            >
              {order.status === 'OUT_FOR_DELIVERY' ? (
                <AppIcon name="check" size={15} />
              ) : (
                <AppIcon name="delivery" size={15} />
              )}
              <span>{nextAction.label}</span>
            </button>
          )}
        </div>
      </article>
    );
  };

  if (readyOrders.length === 0 && enRouteOrders.length === 0) {
    return (
      <div className="restavo-surface flex flex-col items-center justify-center gap-2 py-14 text-center">
        <AppIcon name="delivery" size={32} style={{ color: 'var(--restavo-muted)' }} />
        <div className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
          Нет активных доставок к выдаче
        </div>
        <p className="max-w-md text-xs" style={{ color: 'var(--restavo-muted)' }}>
          Как только кухня переведёт заказ в статус «Готов», он сразу появится здесь для забора курьером.
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
            Готовы к забору / выдаче
          </h3>
          <span className="font-mono-tabular text-xs font-semibold" style={{ color: 'var(--restavo-muted)' }}>
            {readyOrders.length}
          </span>
        </div>
        {readyOrders.length === 0 ? (
          <div className="restavo-surface p-6 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Все готовые заказы уже забраны курьерами.
          </div>
        ) : (
          <div className="space-y-3">{readyOrders.map(renderCard)}</div>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
            В пути у курьера
          </h3>
          <span className="font-mono-tabular text-xs font-semibold" style={{ color: 'var(--restavo-muted)' }}>
            {enRouteOrders.length}
          </span>
        </div>
        {enRouteOrders.length === 0 ? (
          <div className="restavo-surface p-6 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Сейчас нет заказов в пути.
          </div>
        ) : (
          <div className="space-y-3">{enRouteOrders.map(renderCard)}</div>
        )}
      </section>
    </div>
  );
}
