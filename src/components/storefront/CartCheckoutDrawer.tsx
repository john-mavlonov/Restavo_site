import React, { useEffect, useMemo, useState } from 'react';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import type {
  AddressSuggestion,
  BonusProgramConfig,
  Branch,
  BranchAvailability,
  CartRevalidateResponse,
  CustomerAddressRecord,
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
  SaleIcon,
  Shop2Icon,
  StarShineIcon,
  TicketSaleIcon,
  TrashBinTrashIcon,
} from '../icons/SolarIcons';

export interface CartBranchConflict {
  unavailableKeys: string[];
  unavailableNames: string[];
  priceChangesCount: number;
}

interface CartCheckoutDrawerProps {
  opened: boolean;
  presentation?: 'drawer' | 'page';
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
  serverRevalidation?: CartRevalidateResponse | null;
  revalidatingCart?: boolean;
  priceChangeConfirmed?: boolean;
  onConfirmPriceChange?: () => void;
  onApplyServerRevalidation?: () => void;
  allergenNotice?: string;
  onRecoverPaymentSession?: () => void;
  onSwitchReceiptPaymentMethod?: (nextMethod: PaymentMethod) => void;
  savedAddresses?: CustomerAddressRecord[];
  selectedAddressId?: string | null;
  onSelectSavedAddress?: (addr: CustomerAddressRecord) => void;
  onOpenAddAddressModal?: () => void;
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
  serverRevalidation,
  revalidatingCart,
  priceChangeConfirmed,
  onConfirmPriceChange,
  onApplyServerRevalidation,
  allergenNotice,
  onRecoverPaymentSession,
  onSwitchReceiptPaymentMethod,
  savedAddresses = [],
  selectedAddressId = null,
  onSelectSavedAddress,
  onOpenAddAddressModal,
  presentation = 'drawer',
}: CartCheckoutDrawerProps) {
  const [timePickerOpen, setTimePickerOpen] = useState(false);
  const initialCheckoutRef = React.useRef<{ name: string; phone: string; comment: string } | null>(null);
  useEffect(() => {
    if (opened && !initialCheckoutRef.current) {
      initialCheckoutRef.current = {
        name: guestName,
        phone: guestPhone,
        comment: guestComment,
      };
    } else if (!opened) {
      initialCheckoutRef.current = null;
    }
  }, [opened, guestName, guestPhone, guestComment]);
  const isCheckoutDirty = Boolean(
    opened &&
      cart.length > 0 &&
      !lastReceipt &&
      initialCheckoutRef.current &&
      (guestComment.trim() !== initialCheckoutRef.current.comment.trim() ||
        (!guestProfile &&
          (guestName.trim() !== initialCheckoutRef.current.name.trim() ||
            guestPhone.trim() !== initialCheckoutRef.current.phone.trim()))),
  );
  useUnsavedChanges('storefront_checkout_form', isCheckoutDirty, 'Оформление заказа');
  const [draftSlot, setDraftSlot] = useState<string>(selectedPreorderSlot);
  const [addressDropdownOpen, setAddressDropdownOpen] = useState(false);

  const availablePreorderSlots = useMemo(
    () => preorderSlots.filter((s) => !s.full),
    [preorderSlots],
  );

  const groupedSlots = useMemo(() => {
    const map = new Map<string, { dayKey: string; dayLabel: string; slots: PreorderSlotOption[] }>();
    for (const s of availablePreorderSlots) {
      const ex = map.get(s.dayKey);
      if (ex) ex.slots.push(s);
      else map.set(s.dayKey, { dayKey: s.dayKey, dayLabel: s.dayLabel, slots: [s] });
    }
    return Array.from(map.values());
  }, [availablePreorderSlots]);

  useEffect(() => {
    setDraftSlot(selectedPreorderSlot);
  }, [selectedPreorderSlot]);

  if (!opened && presentation === 'drawer' && !activePaymentSession) return null;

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

  const paymentSessionModalNode = activePaymentSession ? (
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
      ) : null;

  const cartItemsSlotContent = (
    <div className="space-y-4">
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
                    <span>
                      {lastReceipt.paymentStatus === 'paid'
                        ? 'Оплачен'
                        : lastReceipt.paymentMethod === 'online_tbank_sbp' || lastReceipt.paymentMethod === 'online_yookassa'
                          ? 'Ожидает онлайн-оплаты'
                          : 'Оплата при получении'}
                    </span>
                  </div>
                  {lastReceipt.preorderSlot && (
                    <div className="text-xs font-medium" style={{ color: palette.accent }}>
                      Предзаказ: {lastReceipt.preorderSlot}
                    </div>
                  )}
                  {lastReceipt.paymentStatus === 'pending' &&
                    lastReceipt.status !== 'CANCELLED' &&
                    (lastReceipt.paymentMethod === 'online_tbank_sbp' ||
                      lastReceipt.paymentMethod === 'online_yookassa') && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {onRecoverPaymentSession && (
                          <button
                            type="button"
                            onClick={onRecoverPaymentSession}
                            className="inline-flex h-8 flex-1 items-center justify-center rounded-xl px-3 text-xs font-semibold"
                            style={{ backgroundColor: palette.accent, color: palette.accentText }}
                          >
                            Перейти к оплате
                          </button>
                        )}
                        {onSwitchReceiptPaymentMethod && activeBranch?.paymentCash !== false && (
                          <button
                            type="button"
                            onClick={() => onSwitchReceiptPaymentMethod('cash')}
                            className="inline-flex h-8 flex-1 items-center justify-center rounded-xl px-3 text-xs font-semibold"
                            style={{
                              backgroundColor: palette.surfaceMuted,
                              color: palette.heading,
                              border: `1px solid ${palette.border}`,
                            }}
                          >
                            Оплатить наличными
                          </button>
                        )}
                      </div>
                    )}
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={onRefreshOrderStatus}
                      disabled={trackingLoading}
                      className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold"
                      style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
                    >
                      <RefreshCircleIcon size={15} className={trackingLoading ? 'animate-spin' : ''} />
                      Обновить статус
                    </button>
                    <button
                      type="button"
                      onClick={onOpenReviewForReceipt}
                      className="inline-flex h-8 flex-1 items-center justify-center rounded-xl text-xs font-semibold"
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
                <div className="space-y-5">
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

                  {/* Server Cart Revalidation Diff Banner (ARC-090) */}
                  {serverRevalidation &&
                    (serverRevalidation.hasBlockingIssues ||
                      (serverRevalidation.requiresPriceConfirmation && !priceChangeConfirmed)) && (
                      <div
                        className="space-y-2.5 rounded-2xl p-3.5 text-xs"
                        style={{
                          backgroundColor: serverRevalidation.hasBlockingIssues
                            ? 'rgba(220, 38, 38, 0.1)'
                            : 'rgba(217, 119, 6, 0.12)',
                          border: serverRevalidation.hasBlockingIssues
                            ? '1px solid rgba(220, 38, 38, 0.35)'
                            : '1px solid rgba(217, 119, 6, 0.35)',
                          color: palette.heading,
                        }}
                      >
                        <div className="flex items-start gap-2">
                          <DangerTriangleIcon
                            size={17}
                            style={{ color: serverRevalidation.hasBlockingIssues ? '#DC2626' : '#D97706' }}
                            className="mt-0.5 shrink-0"
                          />
                          <div className="space-y-1">
                            <div className="font-bold">
                              {serverRevalidation.hasBlockingIssues
                                ? 'Требуется обновить состав корзины'
                                : 'Изменились актуальные цены филиала'}
                            </div>
                            {serverRevalidation.items
                              .filter((it) => it.status !== 'ok')
                              .slice(0, 4)
                              .map((it) => (
                                <div key={it.cartKey} style={{ color: palette.muted }}>
                                  {it.messages[0] || `${it.productName}: требуется проверка`}
                                </div>
                              ))}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {onApplyServerRevalidation && (
                            <button
                              type="button"
                              onClick={onApplyServerRevalidation}
                              className="inline-flex h-8 items-center justify-center rounded-lg px-3.5 text-xs font-semibold"
                              style={{ backgroundColor: palette.accent, color: palette.accentText }}
                            >
                              {serverRevalidation.hasBlockingIssues
                                ? 'Удалить недоступное и обновить цены'
                                : 'Применить актуальные цены'}
                            </button>
                          )}
                          {!serverRevalidation.hasBlockingIssues &&
                            serverRevalidation.requiresPriceConfirmation &&
                            onConfirmPriceChange && (
                              <button
                                type="button"
                                onClick={onConfirmPriceChange}
                                className="inline-flex h-8 items-center justify-center rounded-lg px-3 text-xs font-semibold"
                                style={{
                                  backgroundColor: palette.surface,
                                  color: palette.heading,
                                  border: `1px solid ${palette.border}`,
                                }}
                              >
                                Подтвердить новую сумму ({formatRub(serverRevalidation.currentSubtotal)})
                              </button>
                            )}
                        </div>
                      </div>
                    )}

                  {revalidatingCart && (
                    <div className="text-[11px]" style={{ color: palette.muted }}>
                      Проверяем актуальные цены и наличие на кухне…
                    </div>
                  )}

                  {/* Branch stop-list / local price mismatch banner */}
                  {!serverRevalidation &&
                    cartConflict &&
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
                            className="inline-flex h-8 items-center justify-center rounded-lg px-3.5 text-xs font-semibold"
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
                    {cart.map((line) => {
                      const baseUnitPrice =
                        line.product.oldPrice && line.product.oldPrice > line.unitPrice
                          ? line.product.oldPrice
                          : null;
                      const itemDiscountAmount = baseUnitPrice
                        ? (baseUnitPrice - line.unitPrice) * line.quantity
                        : 0;
                      const itemDiscountPct = baseUnitPrice
                        ? Math.round(((baseUnitPrice - line.unitPrice) / baseUnitPrice) * 100)
                        : 0;
                      return (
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
                          <div className="mt-2.5 flex items-center justify-between gap-2">
                            <div className="flex flex-wrap items-baseline gap-1.5">
                              <span className="tabular-nums text-sm font-bold" style={{ color: palette.priceText }}>
                                {formatRub(line.unitPrice * line.quantity)}
                              </span>
                              {baseUnitPrice && (
                                <>
                                  <span
                                    className="tabular-nums text-[11.5px] line-through"
                                    style={{ color: palette.oldPriceText }}
                                  >
                                    {formatRub(baseUnitPrice * line.quantity)}
                                  </span>
                                  <span
                                    className="tabular-nums rounded-full px-1.5 py-0.5 text-[10px] font-bold"
                                    style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                                    title={`Скидка ${formatRub(itemDiscountAmount)}`}
                                  >
                                    −{itemDiscountPct}%
                                  </span>
                                </>
                              )}
                            </div>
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
                      );
                    })}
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

                </div>
              )}
    </div>
  );

  const checkoutFormFieldsContent = cart.length > 0 ? (
    <form id="storefront-checkout-form" onSubmit={onSubmitOrder} className="space-y-4">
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
                      <div className="space-y-2">
                        <label className="block text-xs font-semibold" style={{ color: palette.muted }}>
                          Адрес доставки
                        </label>

                        {savedAddresses.length > 0 && onSelectSavedAddress && onOpenAddAddressModal ? (
                          <div className="relative">
                            <button
                              type="button"
                              onClick={() => setAddressDropdownOpen((v) => !v)}
                              className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-2xl px-3.5 py-2 text-left text-xs transition-colors"
                              style={{
                                backgroundColor: palette.inputBg,
                                border: addressDropdownOpen
                                  ? `1.5px solid ${palette.accent}`
                                  : `1px solid ${deliveryCheck.outOfZone ? palette.danger : palette.border}`,
                                color: palette.inputText,
                              }}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <MapPointWaveIcon size={16} style={{ color: palette.accent }} className="shrink-0" />
                                <span className="truncate font-semibold" style={{ color: palette.heading }}>
                                  {guestAddress || savedAddresses[0]?.address || 'Выберите адрес'}
                                </span>
                              </span>
                              <span className="shrink-0 text-[11px] font-semibold" style={{ color: palette.accent }}>
                                {addressDropdownOpen ? 'Скрыть' : 'Изменить'}
                              </span>
                            </button>

                            {addressDropdownOpen && (
                              <div
                                className="mt-1.5 overflow-hidden rounded-2xl shadow-lg"
                                style={{
                                  backgroundColor: palette.surface,
                                  border: `1px solid ${palette.border}`,
                                }}
                              >
                                <div className="max-h-56 divide-y overflow-y-auto" style={{ borderColor: palette.border }}>
                                  {savedAddresses.map((addr) => {
                                    const active =
                                      selectedAddressId === addr.id ||
                                      (!selectedAddressId && guestAddress === addr.address);
                                    const details = [
                                      addr.entrance ? `под. ${addr.entrance}` : '',
                                      addr.apartment ? `кв. ${addr.apartment}` : '',
                                      addr.floor ? `эт. ${addr.floor}` : '',
                                    ]
                                      .filter(Boolean)
                                      .join(', ');
                                    return (
                                      <button
                                        key={addr.id}
                                        type="button"
                                        onClick={() => {
                                          onSelectSavedAddress(addr);
                                          setAddressDropdownOpen(false);
                                        }}
                                        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs transition-colors"
                                        style={{
                                          backgroundColor: active ? palette.accentSoft : 'transparent',
                                          color: palette.heading,
                                        }}
                                      >
                                        <div className="min-w-0">
                                          <div className="truncate font-semibold">{addr.address}</div>
                                          {details && (
                                            <div className="text-[11px]" style={{ color: palette.muted }}>
                                              {details}
                                            </div>
                                          )}
                                        </div>
                                        {active && (
                                          <CheckCircleIcon size={15} style={{ color: palette.accent }} className="shrink-0" />
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAddressDropdownOpen(false);
                                    onOpenAddAddressModal();
                                  }}
                                  className="flex w-full items-center gap-2 border-t px-3.5 py-2.5 text-left text-xs font-bold transition-opacity hover:opacity-85"
                                  style={{
                                    borderColor: palette.border,
                                    color: palette.accent,
                                    backgroundColor: palette.surfaceMuted,
                                  }}
                                >
                                  <PlusMarkIcon size={14} />
                                  <span>+ Добавить адрес</span>
                                </button>
                              </div>
                            )}
                          </div>
                        ) : onOpenAddAddressModal ? (
                          <button
                            type="button"
                            onClick={onOpenAddAddressModal}
                            className="flex h-11 w-full items-center justify-between gap-2 rounded-2xl px-3.5 text-xs font-semibold transition-colors"
                            style={{
                              backgroundColor: palette.inputBg,
                              border: `1px dashed ${palette.accent}`,
                              color: palette.heading,
                            }}
                          >
                            <span className="inline-flex items-center gap-2 truncate">
                              <MapPointWaveIcon size={16} style={{ color: palette.accent }} className="shrink-0" />
                              <span className="truncate">{guestAddress || 'Добавить адрес доставки'}</span>
                            </span>
                            <span className="shrink-0 font-bold" style={{ color: palette.accent }}>
                              {guestAddress ? 'Изменить' : '+ Добавить'}
                            </span>
                          </button>
                        ) : (
                          <AddressAutocompleteInput
                            label="Адрес доставки"
                            required
                            value={guestAddress}
                            onChange={setGuestAddress}
                            onSelectSuggestion={onSelectAddressSuggestion}
                            palette={palette}
                          />
                        )}

                        {/* Compact warning ONLY when out of zone or address error */}
                        {deliveryCheck.outOfZone && !checkingAddress && (
                          <div
                            className="flex items-start gap-2 rounded-xl px-3 py-2 text-xs font-medium"
                            style={{
                              backgroundColor: 'rgba(220, 38, 38, 0.1)',
                              border: '1px solid rgba(220, 38, 38, 0.25)',
                              color: '#DC2626',
                            }}
                          >
                            <DangerTriangleIcon size={15} className="mt-0.5 shrink-0" />
                            <span>{deliveryCheck.message || 'Адрес вне зоны доставки — выберите другой адрес.'}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Timing: ASAP vs Preorder ("Ко времени") */}
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: palette.muted }}>
                        <ClockCircleIcon size={15} />
                        <span>Время получения</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={!branchAvailability?.canOrderNow}
                          onClick={() => {
                            setDeliveryTiming('asap');
                            setTimePickerOpen(false);
                          }}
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
                          disabled={availablePreorderSlots.length === 0}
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
                        <div className="text-[11.5px]" style={{ color: palette.muted }}>
                          Ориентировочное время: ~{String(deliveryCheck.etaMinutes || activeBranch?.prepMinutes || 30).replace(/\s*мин$/i, '')} мин
                        </div>
                      )}

                      {deliveryTiming === 'preorder' && (
                        availablePreorderSlots.length === 0 ? (
                          <div
                            className="rounded-xl px-3 py-2 text-xs font-medium"
                            style={{
                              backgroundColor: palette.surfaceMuted,
                              color: palette.muted,
                              border: `1px solid ${palette.border}`,
                            }}
                          >
                            Нет доступных слотов предзаказа на ближайшее время для выбранного филиала.
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <button
                              type="button"
                              onClick={() => {
                                setDraftSlot(selectedPreorderSlot || availablePreorderSlots[0]?.value || '');
                                setTimePickerOpen((v) => !v);
                              }}
                              className="flex h-11 w-full items-center justify-between gap-2 rounded-2xl px-3.5 text-xs font-semibold transition-colors"
                              style={{
                                backgroundColor: palette.inputBg,
                                border: timePickerOpen
                                  ? `1.5px solid ${palette.accent}`
                                  : `1px solid ${palette.border}`,
                                color: palette.inputText,
                              }}
                            >
                              <span className="inline-flex min-w-0 items-center gap-2">
                                <ClockCircleIcon size={16} style={{ color: palette.accent }} className="shrink-0" />
                                <span className="truncate font-bold" style={{ color: palette.heading }}>
                                  {selectedPreorderSlot || availablePreorderSlots[0]?.value}
                                </span>
                              </span>
                              <span className="shrink-0 font-semibold" style={{ color: palette.accent }}>
                                {timePickerOpen ? 'Скрыть' : 'Выбрать'}
                              </span>
                            </button>

                            {timePickerOpen && (
                              <div
                                className="space-y-3 rounded-2xl p-3"
                                style={{
                                  backgroundColor: palette.bg,
                                  border: `1px solid ${palette.border}`,
                                }}
                              >
                                <div className="max-h-56 space-y-3 overflow-y-auto pr-1">
                                  {groupedSlots.map((grp) => (
                                    <div key={grp.dayKey} className="space-y-1.5">
                                      <div
                                        className="text-[11px] font-bold uppercase tracking-wider"
                                        style={{ color: palette.muted }}
                                      >
                                        {grp.dayLabel}
                                      </div>
                                      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                                        {grp.slots.map((s) => {
                                          const active = draftSlot === s.value;
                                          return (
                                            <button
                                              key={s.value}
                                              type="button"
                                              onClick={() => setDraftSlot(s.value)}
                                              className="h-9 rounded-xl px-2 font-mono-tabular text-xs font-bold transition-all"
                                              style={{
                                                backgroundColor: active ? palette.accent : palette.surface,
                                                color: active ? palette.accentText : palette.heading,
                                                border: `1px solid ${active ? palette.accent : palette.border}`,
                                              }}
                                            >
                                              {s.timeLabel}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (draftSlot) setSelectedPreorderSlot(draftSlot);
                                    setTimePickerOpen(false);
                                  }}
                                  className="h-10 w-full rounded-full text-xs font-bold transition-transform active:scale-[0.99]"
                                  style={{ backgroundColor: palette.accent, color: palette.accentText }}
                                >
                                  Подтвердить
                                </button>
                              </div>
                            )}
                          </div>
                        )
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

                  {/* Detailed Order & Discounts Breakdown */}
                  {(() => {
                    const productDiscountTotal = cart.reduce((sum, line) => {
                      if (line.product.oldPrice && line.product.oldPrice > line.unitPrice) {
                        return sum + (line.product.oldPrice - line.unitPrice) * line.quantity;
                      }
                      return sum;
                    }, 0);
                    const totalSavings =
                      productDiscountTotal + promoEval.discountAmount + appliedBonusSpend;
                    const rulesWithSavings = promoEval.appliedRules.filter((r) => r.savings > 0);
                    return (
                      <div
                        className="space-y-2 rounded-2xl p-4 text-xs"
                        style={{
                          backgroundColor: palette.surface,
                          border: `1px solid ${palette.border}`,
                        }}
                      >
                        <div className="flex justify-between" style={{ color: palette.muted }}>
                          <span>
                            {productDiscountTotal > 0 ? 'Блюда (без скидок)' : 'Блюда'}
                          </span>
                          <span className="tabular-nums font-semibold" style={{ color: palette.heading }}>
                            {formatRub(promoEval.subtotal + productDiscountTotal)}
                          </span>
                        </div>

                        {productDiscountTotal > 0 && (
                          <div className="flex justify-between" style={{ color: palette.success }}>
                            <span className="inline-flex items-center gap-1.5 font-medium">
                              <SaleIcon size={15} />
                              <span>Скидка на товары</span>
                            </span>
                            <span className="tabular-nums font-bold">
                              −{formatRub(productDiscountTotal)}
                            </span>
                          </div>
                        )}

                        {rulesWithSavings.length > 0 ? (
                          rulesWithSavings.map((rule) => (
                            <div
                              key={rule.id}
                              className="flex items-start justify-between gap-3"
                              style={{ color: palette.success }}
                            >
                              <span className="inline-flex items-center gap-1.5 font-medium">
                                <TicketSaleIcon size={15} className="shrink-0" />
                                <span>{rule.title}</span>
                              </span>
                              <span className="tabular-nums shrink-0 font-bold">
                                −{formatRub(rule.savings)}
                              </span>
                            </div>
                          ))
                        ) : (
                          promoEval.discountAmount > 0 && (
                            <div className="flex justify-between" style={{ color: palette.success }}>
                              <span className="inline-flex items-center gap-1.5 font-medium">
                                <TicketSaleIcon size={15} />
                                <span>Скидка по акции</span>
                              </span>
                              <span className="tabular-nums font-bold">
                                −{formatRub(promoEval.discountAmount)}
                              </span>
                            </div>
                          )
                        )}

                        {promoEval.giftProductId && (
                          <div className="flex justify-between" style={{ color: palette.accent }}>
                            <span className="inline-flex items-center gap-1.5 font-medium">
                              <GiftIcon size={15} />
                              <span>Подарок к заказу</span>
                            </span>
                            <span className="font-bold">Включён</span>
                          </div>
                        )}

                        {appliedBonusSpend > 0 && (
                          <div className="flex justify-between" style={{ color: palette.accent }}>
                            <span className="inline-flex items-center gap-1.5 font-medium">
                              <MedalRibbonStarIcon size={15} />
                              <span>Списание бонусов</span>
                            </span>
                            <span className="tabular-nums font-bold">
                              −{formatRub(appliedBonusSpend)}
                            </span>
                          </div>
                        )}

                        <div className="flex justify-between" style={{ color: palette.muted }}>
                          <span>Доставка</span>
                          <span
                            className="tabular-nums font-semibold"
                            style={{ color: deliveryFee === 0 ? palette.success : palette.heading }}
                          >
                            {deliveryFee === 0 ? 'Бесплатно' : formatRub(deliveryFee)}
                          </span>
                        </div>

                        <div
                          className="flex items-center justify-between pt-2.5"
                          style={{ borderTop: `1px solid ${palette.border}` }}
                        >
                          <div>
                            <div className="text-sm font-extrabold" style={{ color: palette.heading }}>
                              Итого к оплате
                            </div>
                            {totalSavings > 0 && (
                              <div className="mt-0.5 text-[11px] font-semibold" style={{ color: palette.success }}>
                                Общая выгода: −{formatRub(totalSavings)}
                              </div>
                            )}
                          </div>
                          <span
                            className="tabular-nums text-lg font-extrabold"
                            style={{ color: palette.priceText }}
                          >
                            {formatRub(total)}
                          </span>
                        </div>
                      </div>
                    );
                  })()}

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
  ) : null;

  const totalItemsCount = cart.reduce((s, c) => s + c.quantity, 0);

  if (presentation === 'page') {
    return (
      <>
        {paymentSessionModalNode}
        <div
          className="mx-auto max-w-[820px] px-3.5 pb-6 pt-4 sm:px-6 sm:pt-6 md:pb-12"
          style={{ color: palette.text, fontFamily: palette.bodyFont }}
        >
          {/* Clean Full-Page Header (square icon, aligned title & badge, no duplicate subtitle or "В меню") */}
          <div className="mb-5 flex items-center gap-3">
            <span
              className="flex aspect-square h-10 w-10 shrink-0 items-center justify-center rounded-xl"
              style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
            >
              <Bag4Icon size={20} />
            </span>
            <div className="flex items-center gap-2">
              <h1
                className="text-xl font-extrabold leading-none tracking-tight sm:text-2xl"
                style={{ color: palette.heading, fontFamily: palette.headingFont }}
              >
                Корзина
              </h1>
              {totalItemsCount > 0 && (
                <span
                  className="tabular-nums rounded-full px-2.5 py-0.5 text-xs font-bold"
                  style={{ backgroundColor: palette.accent, color: palette.accentText }}
                >
                  {totalItemsCount}
                </span>
              )}
            </div>
          </div>

          <div className="space-y-5">
            {cartItemsSlotContent}
            {checkoutFormFieldsContent}
          </div>

          {cart.length > 0 && (
            <div className="mt-6 pb-4">
              <button
                type="submit"
                form="storefront-checkout-form"
                disabled={submitting || Boolean(checkoutBlockReason)}
                className="flex h-[54px] w-full items-center justify-between rounded-2xl px-6 text-[15px] font-bold shadow-lg transition-all hover:opacity-95 active:scale-[0.99] disabled:opacity-45"
                style={{
                  backgroundColor: palette.accent,
                  color: palette.accentText,
                }}
              >
                <span>
                  {submitting
                    ? 'Оформляем заказ…'
                    : total === 0
                      ? 'Подтвердить за 0 ₽ (бонусы/скидка)'
                      : 'Оформить заказ'}
                </span>
                <span className="tabular-nums rounded-xl bg-black/15 px-3 py-1 text-sm font-extrabold">
                  {formatRub(total)}
                </span>
              </button>
            </div>
          )}
        </div>
      </>
    );
  }

  return (
    <>
      {paymentSessionModalNode}
      {opened && (
        <div
          className="fixed inset-0 z-[100] flex justify-end bg-black/50 backdrop-blur-xs"
          onClick={onClose}
        >
            <aside
              aria-label="Корзина и оформление заказа"
              className="flex h-full w-full max-w-[520px] flex-col overflow-hidden rounded-l-3xl shadow-2xl"
              style={{
                backgroundColor: palette.bg,
                color: palette.text,
                borderLeft: `1px solid ${palette.border}`,
                fontFamily: palette.bodyFont,
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Refined Desktop Header */}
              <div
                className="flex shrink-0 items-center justify-between px-6 py-4"
                style={{ backgroundColor: palette.surface, borderBottom: `1px solid ${palette.border}` }}
              >
                <div className="flex items-center gap-3">
                  <span
                    className="flex h-10 w-10 items-center justify-center rounded-2xl"
                    style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                  >
                    <Bag4Icon size={20} />
                  </span>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2
                        className="text-lg font-extrabold leading-none"
                        style={{ color: palette.heading, fontFamily: palette.headingFont }}
                      >
                        Корзина
                      </h2>
                      {totalItemsCount > 0 && (
                        <span
                          className="tabular-nums rounded-full px-2 py-0.5 text-[11px] font-bold"
                          style={{ backgroundColor: palette.accent, color: palette.accentText }}
                        >
                          {totalItemsCount}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px]" style={{ color: palette.muted }}>
                      {totalItemsCount > 0
                        ? deliveryFee === 0
                          ? 'Бесплатная доставка активирована'
                          : `Доставка ${formatRub(deliveryFee)}`
                        : 'Ваш заказ пока пуст'}
                    </p>
                  </div>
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
              <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
                {cartItemsSlotContent}
                {checkoutFormFieldsContent}
              </div>

              {/* Sticky Submit Footer */}
              {cart.length > 0 && (
                <div
                  className="shrink-0 px-6 py-4"
                  style={{
                    backgroundColor: palette.surface,
                    borderTop: `1px solid ${palette.border}`,
                    paddingBottom: 'max(16px, env(safe-area-inset-bottom))',
                  }}
                >
                  <div className="mb-2.5 flex items-center justify-between text-xs" style={{ color: palette.muted }}>
                    <span>
                      {totalItemsCount} поз. · {deliveryFee === 0 ? 'Доставка 0 ₽' : `Доставка ${formatRub(deliveryFee)}`}
                    </span>
                    {(promoEval.discountAmount + appliedBonusSpend) > 0 && (
                      <span className="font-semibold" style={{ color: palette.success }}>
                        Экономия −{formatRub(promoEval.discountAmount + appliedBonusSpend)}
                      </span>
                    )}
                  </div>
                  <button
                    type="submit"
                    form="storefront-checkout-form"
                    disabled={submitting || Boolean(checkoutBlockReason)}
                    className="flex h-[52px] w-full items-center justify-between rounded-full px-6 text-[15px] font-bold shadow-md transition-all active:scale-[0.99] disabled:opacity-45"
                    style={{ backgroundColor: palette.accent, color: palette.accentText }}
                  >
                    <span>
                      {submitting
                        ? 'Оформляем заказ…'
                        : total === 0
                          ? 'Подтвердить за 0 ₽ (бонусы/скидка)'
                          : 'Оформить заказ'}
                    </span>
                    <span className="tabular-nums font-extrabold">{formatRub(total)}</span>
                  </button>
                </div>
              )}
            </aside>
        </div>
      )}
    </>
  );
}
