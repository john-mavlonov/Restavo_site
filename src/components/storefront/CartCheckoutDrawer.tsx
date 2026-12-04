import React from 'react';
import type {
  AddressSuggestion,
  BonusProgramConfig,
  Branch,
  BranchAvailability,
  DeliveryCheckResult,
  FulfillmentType,
  GuestProfileSnapshot,
  OrderStatus,
  PaymentMethod,
  PaymentSessionInfo,
  PreorderSlotOption,
  Product,
} from '../../types/domain';
import type { EvaluatedPromotionResult } from '../../utils/commerceEngine';
import type { CartLine, PlacedOrderReceipt, StorefrontPalette } from './storefrontTypes';
import { formatRub } from './storefrontTheme';
import { AddressAutocompleteInput } from './AddressAutocompleteInput';
import { IosWheelTimePicker } from './IosWheelTimePicker';
import { ThemedSelect } from '../ui/ThemedSelect';
import {
  Bag4Icon,
  Card2Icon,
  CheckCircleIcon,
  ClockCircleIcon,
  CloseMarkIcon,
  DangerTriangleIcon,
  DeliveryIcon,
  GiftIcon,
  MapPointWaveIcon,
  MedalRibbonStarIcon,
  MinusMarkIcon,
  PlusMarkIcon,
  RefreshCircleIcon,
  Routing2Icon,
  Shop2Icon,
  StarShineIcon,
  TrashBinTrashIcon,
} from '../icons/SolarIcons';

export interface CartBranchConflict {
  unavailableKeys: string[];
  unavailableNames: string[];
  priceChangesCount: number;
}

interface CartCheckoutDrawerProps {
  opened: boolean;
  onClose: () => void;
  palette: StorefrontPalette;
  cart: CartLine[];
  upsellProducts: Product[];
  getProductPrice: (p: Product) => number;
  onUpdateQty: (lineKey: string, delta: number) => void;
  onRemoveLine: (lineKey: string) => void;
  onQuickAddUpsell: (p: Product) => void;
  branches: Branch[];
  activeBranch: Branch | undefined;
  activeBranchId: string;
  onSelectBranch: (branchId: string) => void;
  branchAvailability: BranchAvailability | null;
  fulfillment: FulfillmentType;
  setFulfillment: (f: FulfillmentType) => void;
  deliveryTiming: 'asap' | 'preorder';
  setDeliveryTiming: (t: 'asap' | 'preorder') => void;
  preorderSlots: PreorderSlotOption[];
  selectedPreorderSlot: string;
  setSelectedPreorderSlot: (s: string) => void;
  wheelPickerSoundEnabled?: boolean;
  guestName: string;
  setGuestName: (v: string) => void;
  guestPhone: string;
  setGuestPhone: (v: string) => void;
  guestAddress: string;
  setGuestAddress: (v: string) => void;
  onSelectAddressSuggestion: (s: AddressSuggestion) => void;
  guestComment: string;
  setGuestComment: (v: string) => void;
  promoCode: string;
  setPromoCode: (v: string) => void;
  paymentMethod: PaymentMethod;
  setPaymentMethod: (m: PaymentMethod) => void;
  deliveryCheck: DeliveryCheckResult;
  checkingAddress: boolean;
  promoEval: EvaluatedPromotionResult;
  deliveryFee: number;
  total: number;
  guestProfile: GuestProfileSnapshot | null;
  bonusProgram: BonusProgramConfig;
  maxRedeemableBonus: number;
  useBonuses: boolean;
  setUseBonuses: (v: boolean) => void;
  appliedBonusSpend: number;
  onOpenGuestAuth: () => void;
  checkoutBlockReason: string | null;
  checkoutError: string | null;
  submitting: boolean;
  onSubmitOrder: (e: React.FormEvent) => void;
  lastReceipt: PlacedOrderReceipt | null;
  onRefreshOrderStatus: () => void;
  trackingLoading: boolean;
  onOpenReviewForReceipt: () => void;
  activePaymentSession: PaymentSessionInfo | null;
  onConfirmSandboxPayment: (action: 'succeed' | 'fail') => void;
  sandboxSubmitting: boolean;
  onDismissPaymentSession: () => void;
  cartConflict?: CartBranchConflict | null;
  onResolveCartConflicts?: () => void;
}

const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  NEW: 'Передан на кухню',
  ACCEPTED: 'Принят оператором',
  PREPARING: 'Готовится на кухне',
  READY_FOR_PICKUP: 'Готов к самовывозу',
  OUT_FOR_DELIVERY: 'Передан курьеру',
  DELIVERED: 'Доставлен',
  CANCELLED: 'Отменён',
};

export function CartCheckoutDrawer({
  opened,
  onClose,
  palette,
  cart,
  upsellProducts,
  getProductPrice,
  onUpdateQty,
  onRemoveLine,
  onQuickAddUpsell,
  branches,
  activeBranch,
  activeBranchId,
  onSelectBranch,
  branchAvailability,
  fulfillment,
  setFulfillment,
  deliveryTiming,
  setDeliveryTiming,
  preorderSlots,
  selectedPreorderSlot,
  setSelectedPreorderSlot,
  wheelPickerSoundEnabled = true,
  guestName,
  setGuestName,
  guestPhone,
  setGuestPhone,
  guestAddress,
  setGuestAddress,
  onSelectAddressSuggestion,
  guestComment,
  setGuestComment,
  promoCode,
  setPromoCode,
  paymentMethod,
  setPaymentMethod,
  deliveryCheck,
  checkingAddress,
  promoEval,
  deliveryFee,
  total,
  guestProfile,
  bonusProgram,
  maxRedeemableBonus,
  useBonuses,
  setUseBonuses,
  appliedBonusSpend,
  onOpenGuestAuth,
  checkoutBlockReason,
  checkoutError,
  submitting,
  onSubmitOrder,
  lastReceipt,
  onRefreshOrderStatus,
  trackingLoading,
  onOpenReviewForReceipt,
  activePaymentSession,
  onConfirmSandboxPayment,
  sandboxSubmitting,
  onDismissPaymentSession,
  cartConflict,
  onResolveCartConflicts,
}: CartCheckoutDrawerProps) {
  if (!opened && !activePaymentSession) return null;

  const availablePayments: { id: PaymentMethod; label: string; sub: string }[] = [
    { id: 'online_tbank_sbp', label: 'СБП онлайн', sub: 'Мгновенно без комиссии' },
    { id: 'online_yookassa', label: 'Картой онлайн', sub: 'ЮKassa' },
    ...(activeBranch?.paymentTerminal !== false
      ? [{ id: 'card_courier' as PaymentMethod, label: 'Картой при получении', sub: 'Терминал' }]
      : []),
    ...(activeBranch?.paymentCash !== false
      ? [{ id: 'cash' as PaymentMethod, label: 'Наличными', sub: 'Курьеру или на кассе' }]
      : []),
  ];

  const todaySlots = preorderSlots.filter((s) => s.dayKey === 'today');
  const tomorrowSlots = preorderSlots.filter((s) => s.dayKey === 'tomorrow');
  const preorderSelectData = [
    ...(todaySlots.length > 0
      ? [{ group: 'Сегодня', items: todaySlots.map((s) => ({ value: s.value, label: s.value })) }]
      : []),
    ...(tomorrowSlots.length > 0
      ? [{ group: 'Завтра', items: tomorrowSlots.map((s) => ({ value: s.value, label: s.value })) }]
      : []),
  ];

  const pickupBranches = branches.filter((b) => b.pickupEnabled);
  const pickupBranchOptions = (pickupBranches.length > 0 ? pickupBranches : branches).map((b) => ({
    value: b.id,
    label: `${b.name} · ${b.address}`,
  }));

  // Free delivery progress calculation
  const freeTarget = deliveryCheck.freeFromAmount || 0;
  const showFreeDeliveryBar =
    fulfillment === 'delivery' &&
    cart.length > 0 &&
    !deliveryCheck.outOfZone &&
    freeTarget > 0;
  const freeProgressPct = showFreeDeliveryBar
    ? Math.min(100, Math.round((promoEval.subtotal / freeTarget) * 100))
    : 0;

  const inputStyle: React.CSSProperties = {
    backgroundColor: palette.inputBg,
    color: palette.inputText,
    border: `1px solid ${palette.border}`,
    borderRadius: Math.min(14, Math.max(10, palette.radiusPx - 2)),
  };

  return (
    <>
      {/* Sandbox Online Payment Modal */}
      {activePaymentSession && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={onDismissPaymentSession}
        >
          <div
            className="w-full max-w-[440px] space-y-4 rounded-3xl p-6 shadow-2xl"
            style={{
              backgroundColor: palette.surface,
              color: palette.text,
              border: `1px solid ${palette.border}`,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider" style={{ color: palette.accent }}>
                  Онлайн-оплата · {activePaymentSession.provider === 'tbank_sbp' ? 'СБП Т-Банк' : 'ЮKassa'}
                </div>
                <h3 className="mt-1 text-xl font-bold" style={{ color: palette.heading }}>
                  Заказ {activePaymentSession.orderNumber}
                </h3>
              </div>
              <button
                type="button"
                onClick={onDismissPaymentSession}
                aria-label="Закрыть окно оплаты"
                className="flex h-9 w-9 items-center justify-center rounded-full"
                style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
              >
                <CloseMarkIcon size={17} />
              </button>
            </div>

            <div
              className="rounded-2xl p-4 text-center"
              style={{ backgroundColor: palette.surfaceMuted, border: `1px solid ${palette.border}` }}
            >
              <div className="text-xs" style={{ color: palette.muted }}>
                К оплате
              </div>
              <div className="tabular-nums mt-1 text-3xl font-bold" style={{ color: palette.heading }}>
                {formatRub(activePaymentSession.amount)}
              </div>
              <div className="mt-2 text-xs" style={{ color: palette.muted }}>
                {activePaymentSession.mode === 'sandbox'
                  ? 'Демо-режим платёжного шлюза (ключи провайдера настраиваются в админке)'
                  : 'Защищённая платёжная сессия создана'}
              </div>
            </div>

            {activePaymentSession.mode === 'sandbox' ? (
              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={sandboxSubmitting}
                  onClick={() => onConfirmSandboxPayment('succeed')}
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                  style={{ backgroundColor: '#15803D' }}
                >
                  <CheckCircleIcon size={18} />
                  <span>{sandboxSubmitting ? 'Подтверждаем…' : 'Оплатить заказ'}</span>
                </button>
                <button
                  type="button"
                  disabled={sandboxSubmitting}
                  onClick={() => onConfirmSandboxPayment('fail')}
                  className="flex h-11 w-full items-center justify-center rounded-full text-xs font-semibold"
                  style={{
                    backgroundColor: palette.surfaceMuted,
                    color: palette.muted,
                  }}
                >
                  Отменить оплату
                </button>
              </div>
            ) : (
              activePaymentSession.confirmationUrl && (
                <a
                  href={activePaymentSession.confirmationUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold"
                  style={{ backgroundColor: palette.accent, color: palette.accentText }}
                >
                  <Card2Icon size={18} />
                  Перейти к оплате
                </a>
              )
            )}
          </div>
        </div>
      )}

      {/* Slide-Over Cart & Checkout Drawer — 100% Unified with Storefront Palette */}
      {opened && (
        <div
          className="fixed inset-0 z-[100] flex justify-end bg-black/45 backdrop-blur-[2px]"
          onClick={onClose}
        >
          <aside
            aria-label="Корзина и оформление заказа"
            className="flex h-full w-full max-w-[470px] flex-col shadow-2xl"
            style={{
              backgroundColor: palette.bg,
              color: palette.text,
              borderLeft: `1px solid ${palette.border}`,
              fontFamily: palette.bodyFont,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div
              className="flex shrink-0 items-center justify-between px-5 py-4"
              style={{ backgroundColor: palette.surface, borderBottom: `1px solid ${palette.border}` }}
            >
              <div className="flex items-center gap-2.5">
                <Bag4Icon size={22} style={{ color: palette.accent }} />
                <h2
                  className="text-lg font-bold"
                  style={{ color: palette.heading, fontFamily: palette.headingFont }}
                >
                  Корзина
                </h2>
                {cart.length > 0 && (
                  <span
                    className="tabular-nums rounded-full px-2.5 py-0.5 text-xs font-bold"
                    style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                  >
                    {cart.reduce((s, c) => s + c.quantity, 0)}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Закрыть корзину"
                className="flex h-9 w-9 items-center justify-center rounded-full transition-opacity hover:opacity-80"
                style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
              >
                <CloseMarkIcon size={17} />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
              {/* Active placed order receipt banner */}
              {lastReceipt && (
                <div
                  className="space-y-2.5 rounded-2xl p-4"
                  style={{
                    backgroundColor: palette.surface,
                    border: `1px solid ${palette.accent}`,
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <CheckCircleIcon size={18} style={{ color: '#16A34A' }} />
                      <span className="font-mono-tabular text-sm font-bold" style={{ color: palette.heading }}>
                        Заказ {lastReceipt.orderNumber}
                      </span>
                    </div>
                    <span
                      className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                      style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                    >
                      {ORDER_STATUS_LABELS[lastReceipt.status]}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs" style={{ color: palette.muted }}>
                    <span>Сумма: {formatRub(lastReceipt.total)}</span>
                    <span>{lastReceipt.paymentStatus === 'paid' ? 'Оплачен' : 'Оплата при получении'}</span>
                  </div>
                  {lastReceipt.preorderSlot && (
                    <div className="text-xs font-medium" style={{ color: palette.accent }}>
                      Предзаказ: {lastReceipt.preorderSlot}
                    </div>
                  )}
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={onRefreshOrderStatus}
                      disabled={trackingLoading}
                      className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-full text-xs font-semibold"
                      style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
                    >
                      <RefreshCircleIcon size={15} className={trackingLoading ? 'animate-spin' : ''} />
                      Обновить статус
                    </button>
                    <button
                      type="button"
                      onClick={onOpenReviewForReceipt}
                      className="inline-flex h-8 flex-1 items-center justify-center rounded-full text-xs font-semibold"
                      style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                    >
                      Оценить заказ
                    </button>
                  </div>
                </div>
              )}

              {cart.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-14 text-center">
                  <div
                    className="flex h-16 w-16 items-center justify-center rounded-full"
                    style={{ backgroundColor: palette.surfaceMuted, color: palette.accent }}
                  >
                    <Bag4Icon size={30} />
                  </div>
                  <h3 className="mt-4 text-base font-bold" style={{ color: palette.heading }}>
                    В корзине пока пусто
                  </h3>
                  <p className="mt-1 max-w-[260px] text-xs leading-relaxed" style={{ color: palette.muted }}>
                    Выберите роллы, сеты или боулы из меню — мы приготовим всё свежим под ваш заказ.
                  </p>
                  <button
                    type="button"
                    onClick={onClose}
                    className="mt-5 h-11 rounded-full px-6 text-sm font-semibold"
                    style={{ backgroundColor: palette.accent, color: palette.accentText }}
                  >
                    Перейти к меню
                  </button>
                </div>
              ) : (
                <form id="storefront-checkout-form" onSubmit={onSubmitOrder} className="space-y-5">
                  {/* Free delivery progress bar */}
                  {showFreeDeliveryBar && (
                    <div
                      className="rounded-2xl p-3.5"
                      style={{ backgroundColor: palette.surface, border: `1px solid ${palette.border}` }}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: palette.heading }}>
                          <DeliveryIcon size={16} style={{ color: palette.accent }} />
                          {deliveryCheck.remainingForFree > 0
                            ? `До бесплатной доставки: ${formatRub(deliveryCheck.remainingForFree)}`
                            : 'Бесплатная доставка активирована!'}
                        </span>
                        <span className="tabular-nums text-[11px] font-bold" style={{ color: palette.accent }}>
                          {freeProgressPct}%
                        </span>
                      </div>
                      <div
                        className="mt-2 h-2 w-full overflow-hidden rounded-full"
                        style={{ backgroundColor: palette.surfaceMuted }}
                      >
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${freeProgressPct}%`,
                            backgroundColor: deliveryCheck.remainingForFree <= 0 ? '#16A34A' : palette.accent,
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Branch stop-list / local price mismatch banner */}
                  {cartConflict &&
                    (cartConflict.unavailableKeys.length > 0 || cartConflict.priceChangesCount > 0) && (
                      <div
                        className="space-y-2 rounded-2xl p-3.5 text-xs"
                        style={{
                          backgroundColor: 'rgba(217, 119, 6, 0.12)',
                          border: '1px solid rgba(217, 119, 6, 0.35)',
                          color: palette.heading,
                        }}
                      >
                        <div className="flex items-start gap-2">
                          <DangerTriangleIcon size={17} style={{ color: '#D97706' }} className="mt-0.5 shrink-0" />
                          <div className="space-y-1">
                            <div className="font-bold">Обновился состав для вашей кухни</div>
                            {cartConflict.unavailableNames.length > 0 && (
                              <div style={{ color: palette.muted }}>
                                Сейчас нет в наличии: {cartConflict.unavailableNames.join(', ')}.
                              </div>
                            )}
                            {cartConflict.priceChangesCount > 0 && (
                              <div style={{ color: palette.muted }}>
                                Актуальные локальные цены отличаются для {cartConflict.priceChangesCount} поз.
                              </div>
                            )}
                          </div>
                        </div>
                        {onResolveCartConflicts && (
                          <button
                            type="button"
                            onClick={onResolveCartConflicts}
                            className="inline-flex h-8 items-center justify-center rounded-full px-3.5 text-xs font-semibold"
                            style={{ backgroundColor: palette.accent, color: palette.accentText }}
                          >
                            {cartConflict.unavailableKeys.length > 0
                              ? 'Убрать недоступное и обновить'
                              : 'Обновить цены'}
                          </button>
                        )}
                      </div>
                    )}

                  {/* Cart items list */}
                  <div className="space-y-2.5">
                    {cart.map((line) => (
                      <div
                        key={line.key}
                        className="flex gap-3 rounded-2xl p-3"
                        style={{ backgroundColor: palette.surface, border: `1px solid ${palette.border}` }}
                      >
                        {line.product.image && (
                          <img
                            src={line.product.image}
                            alt={line.product.name}
                            className="h-16 w-16 shrink-0 rounded-xl object-cover"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <div className="text-[13.5px] font-semibold leading-snug" style={{ color: palette.heading }}>
                              {line.product.name}
                            </div>
                            <button
                              type="button"
                              onClick={() => onRemoveLine(line.key)}
                              aria-label="Удалить позицию"
                              className="p-1 opacity-55 transition-opacity hover:opacity-100"
                              style={{ color: palette.muted }}
                            >
                              <TrashBinTrashIcon size={16} />
                            </button>
                          </div>
                          {line.modifierLabels.length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {line.modifierLabels.map((lbl) => (
                                <span
                                  key={lbl}
                                  className="rounded-md px-1.5 py-0.5 text-[10.5px]"
                                  style={{ backgroundColor: palette.surfaceMuted, color: palette.muted }}
                                >
                                  {lbl}
                                </span>
                              ))}
                            </div>
                          )}
                          <div className="mt-2.5 flex items-center justify-between">
                            <span className="tabular-nums text-sm font-bold" style={{ color: palette.heading }}>
                              {formatRub(line.unitPrice * line.quantity)}
                            </span>
                            <div
                              className="inline-flex h-8 items-center gap-2 rounded-full px-1.5"
                              style={{ backgroundColor: palette.surfaceMuted, border: `1px solid ${palette.border}` }}
                            >
                              <button
                                type="button"
                                onClick={() => onUpdateQty(line.key, -1)}
                                aria-label="Уменьшить"
                                className="flex h-6 w-6 items-center justify-center rounded-full transition-opacity hover:opacity-75"
                                style={{ color: palette.heading }}
                              >
                                <MinusMarkIcon size={14} />
                              </button>
                              <span
                                className="tabular-nums min-w-[16px] text-center text-xs font-bold"
                                style={{ color: palette.heading }}
                              >
                                {line.quantity}
                              </span>
                              <button
                                type="button"
                                onClick={() => onUpdateQty(line.key, 1)}
                                aria-label="Увеличить"
                                className="flex h-6 w-6 items-center justify-center rounded-full transition-opacity hover:opacity-75"
                                style={{ color: palette.heading }}
                              >
                                <PlusMarkIcon size={14} />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Upsells — Responsive 2-column grid with ZERO horizontal scrollbar */}
                  {upsellProducts.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="text-xs font-semibold uppercase tracking-wider" style={{ color: palette.muted }}>
                        Добавить к заказу
                      </div>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        {upsellProducts.slice(0, 4).map((up) => (
                          <div
                            key={up.id}
                            className="flex min-w-0 items-center gap-2.5 rounded-2xl p-2.5"
                            style={{ backgroundColor: palette.surface, border: `1px solid ${palette.border}` }}
                          >
                            {up.image && (
                              <img
                                src={up.image}
                                alt={up.name}
                                className="h-12 w-12 shrink-0 rounded-xl object-cover"
                              />
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-semibold" style={{ color: palette.heading }}>
                                {up.name}
                              </div>
                              <div className="mt-1 flex items-center justify-between gap-1.5">
                                <span className="tabular-nums text-xs font-bold" style={{ color: palette.muted }}>
                                  {formatRub(getProductPrice(up))}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => onQuickAddUpsell(up)}
                                  aria-label={`Добавить ${up.name}`}
                                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-transform active:scale-90"
                                  style={{ backgroundColor: palette.accent, color: palette.accentText }}
                                >
                                  <PlusMarkIcon size={15} />
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Fulfillment Toggle */}
                  <div
                    className="grid grid-cols-2 gap-1.5 rounded-2xl p-1"
                    style={{ backgroundColor: palette.surfaceMuted, border: `1px solid ${palette.border}` }}
                  >
                    <button
                      type="button"
                      onClick={() => setFulfillment('delivery')}
                      className="flex h-10 items-center justify-center gap-2 rounded-xl text-xs font-semibold transition-all"
                      style={{
                        backgroundColor: fulfillment === 'delivery' ? palette.accent : 'transparent',
                        color: fulfillment === 'delivery' ? palette.accentText : palette.muted,
                      }}
                    >
                      <DeliveryIcon size={17} />
                      Доставка
                    </button>
                    <button
                      type="button"
                      onClick={() => setFulfillment('pickup')}
                      className="flex h-10 items-center justify-center gap-2 rounded-xl text-xs font-semibold transition-all"
                      style={{
                        backgroundColor: fulfillment === 'pickup' ? palette.accent : 'transparent',
                        color: fulfillment === 'pickup' ? palette.accentText : palette.muted,
                      }}
                    >
                      <Shop2Icon size={17} />
                      Самовывоз −15%
                    </button>
                  </div>

                  {/* Delivery Address (Auto-routed, NO manual branch picker) OR Pickup Branch Selector */}
                  <div
                    className="space-y-3 rounded-2xl p-4"
                    style={{ backgroundColor: palette.surface, border: `1px solid ${palette.border}` }}
                  >
                    {fulfillment === 'pickup' ? (
                      <div className="space-y-2">
                        <ThemedSelect
                          variant="storefront"
                          label="Точка самовывоза"
                          value={activeBranchId}
                          onChange={(val) => val && onSelectBranch(val)}
                          data={pickupBranchOptions}
                          allowDeselect={false}
                        />
                        {activeBranch && (
                          <div className="flex items-center gap-1.5 text-xs" style={{ color: palette.muted }}>
                            <ClockCircleIcon size={15} style={{ color: palette.accent }} />
                            <span>
                              Сегодня {activeBranch.openTime}–{activeBranch.closeTime} · готовность ~{activeBranch.prepMinutes} мин
                            </span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <AddressAutocompleteInput
                          label="Адрес доставки"
                          required
                          value={guestAddress}
                          onChange={setGuestAddress}
                          onSelectSuggestion={onSelectAddressSuggestion}
                          palette={palette}
                        />

                        {/* Auto-routed zone & kitchen feedback */}
                        <div
                          className="rounded-xl px-3.5 py-2.5 text-xs leading-relaxed"
                          style={{
                            backgroundColor: deliveryCheck.outOfZone
                              ? 'rgba(220, 38, 38, 0.1)'
                              : palette.surfaceMuted,
                            border: `1px solid ${
                              deliveryCheck.outOfZone ? 'rgba(220, 38, 38, 0.25)' : palette.border
                            }`,
                            color: deliveryCheck.outOfZone ? '#DC2626' : palette.text,
                          }}
                        >
                          <div className="flex items-start gap-2">
                            {deliveryCheck.matchMethod === 'polygon' ? (
                              <Routing2Icon
                                size={16}
                                className="mt-0.5 shrink-0"
                                style={{ color: deliveryCheck.outOfZone ? '#DC2626' : palette.accent }}
                              />
                            ) : (
                              <MapPointWaveIcon
                                size={16}
                                className="mt-0.5 shrink-0"
                                style={{ color: deliveryCheck.outOfZone ? '#DC2626' : palette.accent }}
                              />
                            )}
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="font-semibold" style={{ color: deliveryCheck.outOfZone ? '#DC2626' : palette.heading }}>
                                {checkingAddress ? 'Определяем ближайшую кухню и зону…' : deliveryCheck.message}
                              </div>
                              {!deliveryCheck.outOfZone &&
                                !checkingAddress &&
                                (deliveryCheck.resolvedBranchName || activeBranch?.name) && (
                                  <div className="text-[11px]" style={{ color: palette.muted }}>
                                    Кухня определяется автоматически: {deliveryCheck.resolvedBranchName || activeBranch?.name}
                                    {deliveryCheck.etaMinutes ? ` · ~${deliveryCheck.etaMinutes} мин` : ''}
                                  </div>
                                )}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Timing: ASAP vs Preorder */}
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: palette.muted }}>
                        <ClockCircleIcon size={15} />
                        <span>Время получения</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={!branchAvailability?.canOrderNow}
                          onClick={() => setDeliveryTiming('asap')}
                          className="h-9 rounded-xl text-xs font-semibold transition-all disabled:opacity-40"
                          style={{
                            backgroundColor:
                              deliveryTiming === 'asap' ? palette.accent : palette.surfaceMuted,
                            color: deliveryTiming === 'asap' ? palette.accentText : palette.heading,
                            border: `1px solid ${deliveryTiming === 'asap' ? palette.accent : palette.border}`,
                          }}
                        >
                          Ближайшее
                        </button>
                        <button
                          type="button"
                          disabled={preorderSlots.length === 0}
                          onClick={() => setDeliveryTiming('preorder')}
                          className="h-9 rounded-xl text-xs font-semibold transition-all disabled:opacity-40"
                          style={{
                            backgroundColor:
                              deliveryTiming === 'preorder' ? palette.accent : palette.surfaceMuted,
                            color: deliveryTiming === 'preorder' ? palette.accentText : palette.heading,
                            border: `1px solid ${deliveryTiming === 'preorder' ? palette.accent : palette.border}`,
                          }}
                        >
                          Ко времени
                        </button>
                      </div>

                      {deliveryTiming === 'asap' && branchAvailability?.canOrderNow && (
                        <div className="text-[11px]" style={{ color: palette.muted }}>
                          Ориентировочное время: ~{deliveryCheck.etaMinutes || activeBranch?.prepMinutes || 30} мин
                        </div>
                      )}

                      {deliveryTiming === 'preorder' && (
                        <IosWheelTimePicker
                          slots={preorderSlots}
                          value={selectedPreorderSlot}
                          onChange={(val) => val && setSelectedPreorderSlot(val)}
                          palette={palette}
                          soundEnabled={wheelPickerSoundEnabled}
                        />
                      )}
                    </div>
                  </div>

                  {/* Promo code & Loyalty bonuses */}
                  <div
                    className="space-y-3 rounded-2xl p-4"
                    style={{ backgroundColor: palette.surface, border: `1px solid ${palette.border}` }}
                  >
                    <input
                      type="text"
                      value={promoCode}
                      onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                      placeholder="Промокод (например WELCOME15)"
                      className="h-10 w-full px-3 text-xs font-semibold uppercase outline-none"
                      style={inputStyle}
                    />
                    {promoEval.appliedRules.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {promoEval.appliedRules.map((r) => (
                          <span
                            key={r.id}
                            className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                            style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                          >
                            <StarShineIcon size={13} />
                            {r.title}
                          </span>
                        ))}
                      </div>
                    )}

                    {bonusProgram.enabled && (
                      <div
                        className="flex items-center justify-between gap-3 rounded-xl px-3 py-2.5"
                        style={{ backgroundColor: palette.surfaceMuted, border: `1px solid ${palette.border}` }}
                      >
                        {guestProfile ? (
                          <>
                            <div className="min-w-0 text-xs">
                              <div className="font-semibold" style={{ color: palette.heading }}>
                                Бонусы: {guestProfile.customer.bonusBalance} Б
                              </div>
                              <div style={{ color: palette.muted }}>
                                Можно списать до {maxRedeemableBonus} Б
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={maxRedeemableBonus <= 0}
                              onClick={() => setUseBonuses(!useBonuses)}
                              className="h-8 shrink-0 rounded-full px-3.5 text-xs font-semibold disabled:opacity-40"
                              style={{
                                backgroundColor: useBonuses ? palette.accent : palette.surface,
                                color: useBonuses ? palette.accentText : palette.heading,
                                border: `1px solid ${useBonuses ? palette.accent : palette.border}`,
                              }}
                            >
                              {useBonuses ? `−${appliedBonusSpend} ₽` : 'Списать'}
                            </button>
                          </>
                        ) : (
                          <>
                            <div className="flex items-center gap-2 text-xs">
                              <MedalRibbonStarIcon size={18} style={{ color: palette.accent }} className="shrink-0" />
                              <span style={{ color: palette.text }}>
                                Войдите и получите <strong>+{bonusProgram.welcomePoints} Б</strong>
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={onOpenGuestAuth}
                              className="h-8 shrink-0 rounded-full px-3.5 text-xs font-semibold"
                              style={{ backgroundColor: palette.accent, color: palette.accentText }}
                            >
                              Войти
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Contact & Payment */}
                  <div
                    className="space-y-3 rounded-2xl p-4"
                    style={{ backgroundColor: palette.surface, border: `1px solid ${palette.border}` }}
                  >
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <input
                        type="text"
                        required
                        value={guestName}
                        onChange={(e) => setGuestName(e.target.value)}
                        placeholder="Ваше имя"
                        className="h-10 px-3 text-sm outline-none"
                        style={inputStyle}
                      />
                      <input
                        type="tel"
                        required
                        value={guestPhone}
                        onChange={(e) => setGuestPhone(e.target.value)}
                        placeholder="+7 (999) 000-00-00"
                        className="h-10 px-3 text-sm outline-none"
                        style={inputStyle}
                      />
                    </div>
                    <input
                      type="text"
                      value={guestComment}
                      onChange={(e) => setGuestComment(e.target.value)}
                      placeholder="Комментарий: количество приборов, домофон…"
                      className="h-10 w-full px-3 text-sm outline-none"
                      style={inputStyle}
                    />

                    {/* Payment methods */}
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      {availablePayments.map((pm) => {
                        const active = paymentMethod === pm.id;
                        return (
                          <button
                            key={pm.id}
                            type="button"
                            onClick={() => setPaymentMethod(pm.id)}
                            className="rounded-xl p-2.5 text-left transition-all"
                            style={{
                              backgroundColor: active ? palette.accentSoft : palette.surfaceMuted,
                              border: `1px solid ${active ? palette.accent : palette.border}`,
                            }}
                          >
                            <div className="text-xs font-semibold" style={{ color: palette.heading }}>
                              {pm.label}
                            </div>
                            <div className="text-[10.5px]" style={{ color: palette.muted }}>
                              {pm.sub}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Summary lines */}
                  <div className="space-y-1.5 px-1 text-xs">
                    <div className="flex justify-between" style={{ color: palette.muted }}>
                      <span>Блюда</span>
                      <span className="tabular-nums font-medium" style={{ color: palette.heading }}>
                        {formatRub(promoEval.subtotal)}
                      </span>
                    </div>
                    {promoEval.discountAmount > 0 && (
                      <div className="flex justify-between text-emerald-600">
                        <span className="inline-flex items-center gap-1">
                          <GiftIcon size={15} />
                          Скидка по акциям
                        </span>
                        <span className="tabular-nums font-semibold">−{formatRub(promoEval.discountAmount)}</span>
                      </div>
                    )}
                    {appliedBonusSpend > 0 && (
                      <div className="flex justify-between" style={{ color: palette.accent }}>
                        <span>Оплата бонусами</span>
                        <span className="tabular-nums font-semibold">−{formatRub(appliedBonusSpend)}</span>
                      </div>
                    )}
                    <div className="flex justify-between" style={{ color: palette.muted }}>
                      <span>Доставка</span>
                      <span className="tabular-nums font-medium" style={{ color: palette.heading }}>
                        {deliveryFee === 0 ? 'Бесплатно' : formatRub(deliveryFee)}
                      </span>
                    </div>
                  </div>

                  {(checkoutBlockReason || checkoutError) && (
                    <div
                      className="flex items-start gap-2 rounded-2xl px-3.5 py-2.5 text-xs font-medium"
                      style={{
                        backgroundColor: 'rgba(220, 38, 38, 0.1)',
                        border: '1px solid rgba(220, 38, 38, 0.25)',
                        color: '#DC2626',
                      }}
                    >
                      <DangerTriangleIcon size={17} className="mt-0.5 shrink-0" />
                      <span>{checkoutError || checkoutBlockReason}</span>
                    </div>
                  )}
                </form>
              )}
            </div>

            {/* Sticky Submit Footer */}
            {cart.length > 0 && (
              <div
                className="shrink-0 p-4"
                style={{
                  backgroundColor: palette.surface,
                  borderTop: `1px solid ${palette.border}`,
                  paddingBottom: 'max(16px, env(safe-area-inset-bottom))',
                }}
              >
                <button
                  type="submit"
                  form="storefront-checkout-form"
                  disabled={submitting || Boolean(checkoutBlockReason)}
                  className="flex h-[52px] w-full items-center justify-between rounded-full px-6 text-[15px] font-semibold transition-all active:scale-[0.99] disabled:opacity-45"
                  style={{ backgroundColor: palette.accent, color: palette.accentText }}
                >
                  <span>{submitting ? 'Оформляем заказ…' : 'Оформить заказ'}</span>
                  <span className="tabular-nums font-bold">{formatRub(total)}</span>
                </button>
              </div>
            )}
          </aside>
        </div>
      )}
    </>
  );
}
