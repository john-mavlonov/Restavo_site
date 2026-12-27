import React, { useState } from 'react';
import { NumericInput } from '../ui/NumericInput';
import {
  AddCircleIcon,
  CheckCircleIcon,
  DangerTriangleIcon,
  GiftIcon,
  PlayCircleIcon,
  TrashBinTrashIcon,
} from '../icons/SolarIcons';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';
import { ThemedSelect } from '../ui/ThemedSelect';
import { apiV1 } from '../../api/client';
import type {
  Branch,
  FulfillmentType,
  Product,
  PromotionSimulationResult,
  RfmSegment,
} from '../../types/domain';

interface PromotionSimulatorPanelProps {
  branches: Branch[];
  products: Product[];
  maxDiscountCapPercent: number;
  notifyInfo: (msg: string) => void;
}

const RFM_OPTIONS: { value: RfmSegment; label: string }[] = [
  { value: 'new', label: 'Новые' },
  { value: 'active', label: 'Активные' },
  { value: 'loyal', label: 'Постоянные' },
  { value: 'vip', label: 'VIP' },
  { value: 'cooling', label: 'Остывающие' },
  { value: 'sleeping', label: 'Спящие' },
  { value: 'lost', label: 'Потерянные' },
  { value: 'birthday_week', label: 'Именинники' },
];

export function PromotionSimulatorPanel({
  branches,
  products,
  maxDiscountCapPercent,
  notifyInfo,
}: PromotionSimulatorPanelProps) {
  const [branchId, setBranchId] = useState<string>(() => branches[0]?.id ?? '');
  const [fulfillment, setFulfillment] = useState<FulfillmentType>('delivery');
  const [segment, setSegment] = useState<RfmSegment>('new');
  const [ordersCount, setOrdersCount] = useState<number>(0);
  const [isBirthdayWindow, setIsBirthdayWindow] = useState<boolean>(false);
  const [promoCode, setPromoCode] = useState<string>('');
  const [cartLines, setCartLines] = useState<{ id: string; productId: string; quantity: number }[]>(
    () => [
      {
        id: 'sim-1',
        productId: products[0]?.id ?? '',
        quantity: 2,
      },
    ],
  );
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PromotionSimulationResult | null>(null);

  const addLine = () => {
    const nextProd = products[cartLines.length % Math.max(1, products.length)]?.id ?? '';
    setCartLines((prev) => [
      ...prev,
      { id: `sim-${Date.now()}`, productId: nextProd, quantity: 1 },
    ]);
  };

  const runSimulation = async () => {
    const validLines = cartLines.filter((l) => l.productId);
    if (!branchId || validLines.length === 0) {
      notifyInfo('Выберите филиал и хотя бы одну позицию.');
      return;
    }
    setBusy(true);
    try {
      const previouslyGrantedGiftProductIds =
        result?.gifts?.map((g) => g.productId) ?? [];
      const res = await apiV1.simulatePromotions({
        branchId,
        fulfillment,
        customerSegment: segment,
        ordersCount,
        isBirthdayWindow,
        promoCode: promoCode.trim() || undefined,
        previouslyGrantedGiftProductIds,
        includeCombos: true,
        baseDeliveryFee: fulfillment === 'delivery' ? 249 : 0,
        items: validLines.map((l) => ({
          lineId: l.id,
          productId: l.productId,
          quantity: l.quantity,
        })),
      });
      setResult(res.simulation);
    } catch (err) {
      notifyInfo(err instanceof Error ? err.message : 'Ошибка симуляции акций.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="restavo-surface space-y-3 p-4">
      <div>
        <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
          Симулятор корзины (AST, аллокация, подарки, комбо)
        </h3>
        <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
          Проверяет дерево AST, исключения категорий, автоудаление подарков, комбо и потолок {maxDiscountCapPercent}%.
        </p>
      </div>

      <div className="space-y-2.5 text-xs">
        <ThemedSelect
          label="Филиал"
          size="xs"
          value={branchId}
          onChange={(v) => v && setBranchId(v)}
          data={branches.map((b) => ({ value: b.id, label: b.name }))}
          allowDeselect={false}
        />

        <div className="grid grid-cols-2 gap-2">
          <ThemedSelect
            label="Получение"
            size="xs"
            value={fulfillment}
            onChange={(v) => v && setFulfillment(v as FulfillmentType)}
            data={[
              { value: 'delivery', label: 'Доставка' },
              { value: 'pickup', label: 'Самовывоз' },
            ]}
            allowDeselect={false}
          />
          <ThemedSelect
            label="RFM-сегмент"
            size="xs"
            value={segment}
            onChange={(v) => v && setSegment(v as RfmSegment)}
            data={RFM_OPTIONS}
            allowDeselect={false}
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
              Прошлых заказов
            </label>
            <NumericInput
              min={0}
              max={500}
              value={ordersCount}
              onChange={(e) => setOrdersCount(Math.max(0, Number(e.target.value) || 0))}
              className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
              Промокод
            </label>
            <input
              type="text"
              value={promoCode}
              onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
              placeholder="WELCOME15"
              className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs uppercase outline-none"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
        </div>

        <ThemedCheckbox
          size="sm"
          label="Гость в окне дня рождения (±7 дней)"
          checked={isBirthdayWindow}
          onChange={setIsBirthdayWindow}
        />

        {/* Multi-line Cart Builder */}
        <div className="space-y-1.5 pt-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
              Позиции корзины ({cartLines.length})
            </span>
            <button
              type="button"
              onClick={addLine}
              className="inline-flex items-center gap-1 text-[11px] font-semibold"
              style={{ color: 'var(--restavo-accent)' }}
            >
              <AddCircleIcon size={13} />
              <span>Позиция</span>
            </button>
          </div>
          {cartLines.map((line, idx) => (
            <div key={line.id} className="grid grid-cols-12 gap-1.5">
              <div className="col-span-8">
                <ThemedSelect
                  size="xs"
                  value={line.productId}
                  onChange={(v) => {
                    if (!v) return;
                    setCartLines((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, productId: v } : x)),
                    );
                  }}
                  data={products.slice(0, 50).map((p) => ({
                    value: p.id,
                    label: `${p.name} (${p.price} ₽)`,
                  }))}
                  allowDeselect={false}
                />
              </div>
              <div className="col-span-3">
                <NumericInput
                  min={1}
                  max={20}
                  value={line.quantity}
                  onChange={(e) => {
                    const q = Math.max(1, Math.min(20, Number(e.target.value) || 1));
                    setCartLines((prev) =>
                      prev.map((x, i) => (i === idx ? { ...x, quantity: q } : x)),
                    );
                  }}
                  className="font-mono-tabular h-[34px] w-full rounded-xl px-2 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <div className="col-span-1 flex items-center justify-end">
                {cartLines.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setCartLines((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label="Удалить позицию"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-red-600"
                    style={{ border: '1px solid var(--restavo-border)' }}
                  >
                    <TrashBinTrashIcon size={12} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => void runSimulation()}
          className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl text-xs font-semibold disabled:opacity-50"
          style={{
            backgroundColor: 'var(--restavo-accent)',
            color: 'var(--restavo-accent-contrast)',
          }}
        >
          <PlayCircleIcon size={15} />
          <span>{busy ? 'Вычисляем AST…' : 'Симулировать расчёт'}</span>
        </button>

        {/* Results */}
        {result && (
          <div className="space-y-2.5 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
            {result.promoCodeError && (
              <div className="flex items-start gap-1.5 rounded-lg p-2 text-[11px] text-amber-600" style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}>
                <DangerTriangleIcon size={14} className="mt-0.5 shrink-0" />
                <span>{result.promoCodeError}</span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg p-2.5" style={{ backgroundColor: 'var(--restavo-section)' }}>
                <div className="text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                  Скидка / Кэшбэк-база
                </div>
                <div className="font-mono-tabular mt-0.5 text-sm font-bold text-emerald-600">
                  −{result.discountAmount.toLocaleString('ru-RU')} ₽
                </div>
                <div className="font-mono-tabular text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                  База кэшбэка: {(result.totalCashbackBase ?? 0).toLocaleString('ru-RU')} ₽
                </div>
              </div>
              <div className="rounded-lg p-2.5" style={{ backgroundColor: 'var(--restavo-section)' }}>
                <div className="text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                  Итого к оплате
                </div>
                <div className="font-mono-tabular mt-0.5 text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                  {result.finalTotal.toLocaleString('ru-RU')} ₽
                </div>
                <div className="font-mono-tabular text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                  Доставка: {result.deliveryFee} ₽
                </div>
              </div>
            </div>

            {result.cappedByMarginGuard && (
              <div className="text-[11px] font-medium text-amber-600">
                {result.cappedReason || 'Сработала защита маржи.'}
              </div>
            )}

            {result.appliedRules.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-semibold text-emerald-600">Применённые правила:</div>
                {result.appliedRules.map((r) => (
                  <div key={r.id} className="flex items-center justify-between text-[11px]">
                    <span className="flex items-center gap-1" style={{ color: 'var(--restavo-heading)' }}>
                      <CheckCircleIcon size={12} />
                      {r.title}
                    </span>
                    <span className="font-mono-tabular font-semibold text-emerald-600">
                      −{r.savings.toLocaleString('ru-RU')} ₽
                    </span>
                  </div>
                ))}
              </div>
            )}

            {result.gifts && result.gifts.length > 0 && (
              <div className="space-y-1 rounded-lg p-2" style={{ backgroundColor: 'var(--restavo-accent-soft)' }}>
                <div className="flex items-center gap-1 text-[11px] font-semibold" style={{ color: 'var(--restavo-accent)' }}>
                  <GiftIcon size={13} />
                  <span>Выданные подарки (0 ₽):</span>
                </div>
                {result.gifts.map((g) => (
                  <div key={`${g.promotionId}-${g.productId}`} className="text-[11px]" style={{ color: 'var(--restavo-heading)' }}>
                    {g.productName || g.productId} ({g.status === 'auto_replaced' ? 'автозамена' : g.mode})
                  </div>
                ))}
              </div>
            )}

            {result.removedGifts && result.removedGifts.length > 0 && (
              <div className="space-y-1 rounded-lg p-2 text-[11px] text-amber-600" style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}>
                <div className="font-semibold">Автоудалённые подарки:</div>
                {result.removedGifts.map((rg) => (
                  <div key={`${rg.promotionId}-${rg.productId}`}>
                    {rg.productId}: {rg.reason}
                  </div>
                ))}
              </div>
            )}

            {/* Per-line Allocation Breakdown */}
            {result.lineAllocations && result.lineAllocations.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                  Попозиционное распределение (ARC-094):
                </div>
                <div className="space-y-1">
                  {result.lineAllocations.map((line) => (
                    <div
                      key={line.lineId}
                      className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-[11px]"
                      style={{ backgroundColor: 'var(--restavo-section)' }}
                    >
                      <div className="min-w-0 truncate">
                        <span className="font-medium" style={{ color: 'var(--restavo-heading)' }}>
                          {line.isGift ? 'Подарок: ' : ''}
                          {line.productName || line.productId}
                        </span>
                        {line.excludedFromDiscount && !line.isGift && (
                          <span className="ml-1 text-[10px] text-amber-600">(исключён)</span>
                        )}
                      </div>
                      <div className="font-mono-tabular shrink-0 text-right">
                        <span className="text-emerald-600">−{line.discountAllocated} ₽</span>
                        <span className="mx-1" style={{ color: 'var(--restavo-muted)' }}>→</span>
                        <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          {line.netLineTotal} ₽
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {result.rejectedRules.length > 0 && (
              <div className="space-y-1 pt-1">
                <div className="text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                  Отклонённые правила ({result.rejectedRules.length}):
                </div>
                {result.rejectedRules.slice(0, 5).map((rr) => (
                  <div key={`${rr.promotionId}-${rr.reason}`} className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    · <strong style={{ color: 'var(--restavo-text)' }}>{rr.title}</strong>: {rr.reason}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
