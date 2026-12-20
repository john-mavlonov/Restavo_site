import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AppIcon } from '../icons/AppIcon';
import type { Branch, BrandSettings, Order, Product } from '../../types/domain';

export type PrintDocumentFormat = 'receipt_80mm' | 'kitchen_80mm' | 'stickers_58x40';

interface OrderPrintCenterProps {
  order: Order;
  branch?: Branch;
  brandSettings: BrandSettings;
  products: Product[];
}

const PAYMENT_METHOD_TEXT: Record<Order['paymentMethod'], string> = {
  online_yookassa: 'ЮKassa онлайн',
  online_tbank_sbp: 'Т-Банк СБП',
  cash: 'Наличными',
  card_courier: 'Картой курьеру',
  transfer: 'Перевод',
};

const PAYMENT_STATUS_LABEL: Record<Order['paymentStatus'], string> = {
  paid: 'ОПЛАЧЕНО ОНЛАЙН',
  pending: 'К ОПЛАТЕ ПРИ ПОЛУЧЕНИИ',
  authorized: 'СРЕДСТВА ЗАХОЛДИРОВАНЫ',
  partially_refunded: 'ЧАСТИЧНЫЙ ВОЗВРАТ',
  refunded: 'ВОЗВРАТ СРЕДСТВ',
  unknown: 'ТРЕБУЕТ СВЕРКИ ОПЛАТЫ',
};

interface StickerUnit {
  key: string;
  unitIndex: number;
  totalUnits: number;
  productName: string;
  weightGrams?: number;
  kcal?: number;
  modifiers: Order['items'][number]['modifiers'];
}

export function OrderPrintCenter({ order, branch, brandSettings, products }: OrderPrintCenterProps) {
  const [format, setFormat] = useState<PrintDocumentFormat>('receipt_80mm');
  const [printHost, setPrintHost] = useState<HTMLElement | null>(null);

  useEffect(() => {
    let host = document.getElementById('restavo-print-root');
    if (!host) {
      host = document.createElement('div');
      host.id = 'restavo-print-root';
      document.body.appendChild(host);
    }
    setPrintHost(host);
  }, []);

  const stickers = useMemo<StickerUnit[]>(() => {
    const rawUnits: Omit<StickerUnit, 'unitIndex' | 'totalUnits'>[] = [];
    for (const item of order.items) {
      const catalogProduct = products.find((p) => p.id === item.productId);
      for (let q = 0; q < item.quantity; q += 1) {
        rawUnits.push({
          key: `${item.id}-u${q}`,
          productName: item.productName,
          weightGrams: catalogProduct?.weightGrams,
          kcal: catalogProduct?.kcal,
          modifiers: item.modifiers,
        });
      }
    }
    return rawUnits.map((unit, idx) => ({
      ...unit,
      unitIndex: idx + 1,
      totalUnits: rawUnits.length,
    }));
  }, [order.items, products]);

  const triggerPrint = () => {
    document.body.setAttribute('data-print-format', format);
    window.print();
  };

  const renderReceipt80mm = () => (
    <div className="restavo-thermal-80 mx-auto bg-white p-4 font-mono-tabular text-[11px] leading-relaxed text-black shadow-sm border border-neutral-300">
      <div className="text-center">
        <div className="text-sm font-bold tracking-wide uppercase">{brandSettings.brandName}</div>
        {branch && <div className="text-[10px]">{branch.name} · {branch.address}</div>}
        <div className="text-[10px]">{brandSettings.supportPhone}</div>
      </div>

      <div className="my-2 border-t border-dashed border-black" />

      <div className="flex items-center justify-between font-bold text-xs">
        <span>ЧЕК {order.orderNumber}</span>
        <span>{order.createdAt}</span>
      </div>
      <div className="mt-0.5 text-[10px] font-semibold uppercase">
        {order.fulfillment === 'delivery' ? 'ДОСТАВКА КУРЬЕРОМ' : 'САМОВЫВОЗ ИЗ ФИЛИАЛА'}
      </div>
      {order.preorderSlot && (
        <div className="mt-1.5 border border-black px-2 py-1 text-[10px] font-black uppercase">
          ПРЕДЗАКАЗ КО ВРЕМЕНИ: {order.preorderSlot}
        </div>
      )}
      <div className="mt-1 text-[10px]">
        <div>Гость: {order.customerName}</div>
        <div>Тел.: {order.customerPhone}</div>
        {order.fulfillment === 'delivery' && order.address && <div>Адрес: {order.address}</div>}
      </div>

      <div className="my-2 border-t border-dashed border-black" />

      <div className="space-y-1.5">
        {order.items.map((item) => (
          <div key={item.id}>
            <div className="flex items-start justify-between gap-2 font-semibold">
              <span>
                {item.quantity} × {item.productName}
              </span>
              <span className="shrink-0">{(item.unitPrice * item.quantity).toLocaleString('ru-RU')} ₽</span>
            </div>
            {item.modifiers.map((m, idx) => (
              <div key={idx} className="pl-3 text-[10px]">
                {m.isExclusion ? `! ${m.optionLabel.toUpperCase()}` : `+ ${m.optionLabel}${m.quantity && m.quantity > 1 ? ` ×${m.quantity}` : ''}`}
              </div>
            ))}
          </div>
        ))}
      </div>

      <div className="my-2 border-t border-dashed border-black" />

      <div className="space-y-0.5 text-[11px]">
        <div className="flex justify-between">
          <span>Подытог</span>
          <span>{order.subtotal.toLocaleString('ru-RU')} ₽</span>
        </div>
        {order.discountAmount > 0 && (
          <div className="flex justify-between">
            <span>Скидка{order.appliedPromoTitle ? ` (${order.appliedPromoTitle})` : ''}</span>
            <span>−{order.discountAmount.toLocaleString('ru-RU')} ₽</span>
          </div>
        )}
        {order.bonusSpent > 0 && (
          <div className="flex justify-between">
            <span>Списано бонусов</span>
            <span>−{order.bonusSpent} ₽</span>
          </div>
        )}
        <div className="flex justify-between">
          <span>Доставка</span>
          <span>{order.deliveryFee === 0 ? '0 ₽' : `${order.deliveryFee} ₽`}</span>
        </div>
        <div className="flex justify-between pt-1 text-sm font-bold border-t border-black">
          <span>ИТОГО</span>
          <span>{order.total.toLocaleString('ru-RU')} ₽</span>
        </div>
      </div>

      <div className="my-2 border-t border-dashed border-black" />

      <div className="space-y-0.5 text-center text-[10px]">
        <div className="font-bold">{PAYMENT_STATUS_LABEL[order.paymentStatus]}</div>
        <div>Способ: {PAYMENT_METHOD_TEXT[order.paymentMethod]}</div>
        {order.comment && (
          <div className="mt-1 border border-black p-1 text-left font-semibold">
            Комментарий: {order.comment}
          </div>
        )}
        <div className="pt-1.5 text-[9px]">Спасибо за заказ! Приятного аппетита.</div>
      </div>
    </div>
  );

  const renderKitchenTicket80mm = () => (
    <div className="restavo-thermal-80 mx-auto bg-white p-4 font-mono-tabular text-xs leading-snug text-black shadow-sm border border-neutral-300">
      <div className="flex items-center justify-between border-b-2 border-black pb-2">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider">КУХОННЫЙ БЕГУНОК</div>
          <div className="text-2xl font-black tracking-tight">{order.orderNumber}</div>
        </div>
        <div className="text-right">
          <div className="inline-block border-2 border-black px-2 py-0.5 text-xs font-black uppercase">
            {order.fulfillment === 'delivery' ? 'ДОСТАВКА' : 'САМОВЫВОЗ'}
          </div>
          <div className="mt-1 text-[10px] font-bold">Принят: {order.createdAt}</div>
        </div>
      </div>

      {branch && (
        <div className="mt-1.5 text-[10px] font-semibold">
          Филиал: {branch.name} · Позиций: {stickers.length} шт.
        </div>
      )}

      {order.preorderSlot && (
        <div className="mt-2 border-2 border-black bg-black px-2 py-1 text-center text-xs font-black uppercase text-white">
          ПРЕДЗАКАЗ: {order.preorderSlot}
        </div>
      )}

      <div className="my-2.5 border-t border-dashed border-black" />

      <div className="space-y-3">
        {order.items.map((item) => (
          <div key={item.id} className="border-b border-dashed border-neutral-400 pb-2 last:border-b-0">
            <div className="text-sm font-black">
              {item.quantity} × {item.productName}
            </div>
            {item.modifiers.length > 0 && (
              <div className="mt-1 space-y-1 pl-2">
                {item.modifiers.map((m, idx) =>
                  m.isExclusion ? (
                    <div
                      key={idx}
                      className="inline-block bg-black px-1.5 py-0.5 text-[11px] font-black uppercase text-white"
                    >
                      ! {m.optionLabel}
                    </div>
                  ) : (
                    <div key={idx} className="text-xs font-bold">
                      + {m.optionLabel}
                      {m.quantity && m.quantity > 1 ? ` ×${m.quantity}` : ''}
                    </div>
                  ),
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {order.comment && (
        <div className="mt-3 border-2 border-black p-2 text-xs font-bold">
          <div className="text-[10px] uppercase">КОММЕНТАРИЙ ГОСТЯ:</div>
          <div>{order.comment}</div>
        </div>
      )}

      <div className="mt-3 border-t border-dashed border-black pt-2 text-[10px] flex justify-between">
        <span>Сборщик: _________</span>
        <span>Упаковано: __:__</span>
      </div>
    </div>
  );

  const renderStickers58x40 = () => (
    <div className="restavo-stickers-grid grid grid-cols-1 gap-3 sm:grid-cols-2">
      {stickers.map((unit) => (
        <div
          key={unit.key}
          className="restavo-sticker-58x40 mx-auto flex w-full max-w-[240px] flex-col justify-between bg-white p-2.5 font-mono-tabular text-[10px] leading-tight text-black border border-black"
        >
          <div>
            <div className="flex items-center justify-between border-b border-black pb-1">
              <span className="text-xs font-black">{order.orderNumber}</span>
              <span className="font-bold">
                Контейнер {unit.unitIndex}/{unit.totalUnits}
              </span>
            </div>
            <div className="mt-1.5 text-[11px] font-black leading-snug">{unit.productName}</div>
            {unit.modifiers.length > 0 && (
              <div className="mt-1 space-y-0.5">
                {unit.modifiers.map((m, idx) => (
                  <div
                    key={idx}
                    className={
                      m.isExclusion
                        ? 'inline-block bg-black px-1 text-[9px] font-black uppercase text-white'
                        : 'text-[9px] font-semibold'
                    }
                  >
                    {m.isExclusion ? `! ${m.optionLabel}` : `+ ${m.optionLabel}${m.quantity && m.quantity > 1 ? ` ×${m.quantity}` : ''}`}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mt-2 border-t border-dashed border-black pt-1 text-[8.5px]">
            <div className="flex justify-between font-semibold">
              <span>{brandSettings.brandName}</span>
              <span>
                {unit.weightGrams ? `${unit.weightGrams} г` : ''}
                {unit.weightGrams && unit.kcal ? ' · ' : ''}
                {unit.kcal ? `${unit.kcal} ккал` : ''}
              </span>
            </div>
            <div className="mt-0.5 flex justify-between">
              <span>Приг.: {order.createdAt}</span>
              <span>+2…+6 °C · годен 2 ч</span>
            </div>
          </div>
        </div>
      ))}
    </div>
  );

  const activeDocument =
    format === 'receipt_80mm'
      ? renderReceipt80mm()
      : format === 'kitchen_80mm'
        ? renderKitchenTicket80mm()
        : renderStickers58x40();

  return (
    <div
      className="rounded-xl p-3.5 space-y-3"
      style={{
        backgroundColor: 'var(--restavo-section)',
        border: '1px solid var(--restavo-border)',
      }}
    >
      {/* Format Tabs + Print CTA */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex flex-wrap gap-1 rounded-xl p-1"
          style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)' }}
        >
          {(
            [
              { id: 'receipt_80mm', label: 'Чек 80 мм', icon: 'receipt' as const },
              { id: 'kitchen_80mm', label: 'Бегунок 80 мм', icon: 'utensils' as const },
              { id: 'stickers_58x40', label: `Наклейки 58×40 (${stickers.length})`, icon: 'tag' as const },
            ] as const
          ).map((t) => {
            const active = format === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setFormat(t.id)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-semibold transition-colors"
                style={{
                  backgroundColor: active ? 'var(--restavo-accent)' : 'transparent',
                  color: active ? 'var(--restavo-accent-contrast)' : 'var(--restavo-muted)',
                }}
              >
                <AppIcon name={t.icon} size={13} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={triggerPrint}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
          style={{
            backgroundColor: 'var(--restavo-accent)',
            color: 'var(--restavo-accent-contrast)',
          }}
        >
          <AppIcon name="print" size={14} />
          <span>Напечатать</span>
        </button>
      </div>

      {/* Live Preview */}
      <div className="max-h-[380px] overflow-y-auto rounded-lg p-2">
        {activeDocument}
      </div>

      {/* Dedicated print-only portal so window.print() outputs strictly the clean monochrome thermal document */}
      {printHost && createPortal(<div className="restavo-print-payload">{activeDocument}</div>, printHost)}
    </div>
  );
}
