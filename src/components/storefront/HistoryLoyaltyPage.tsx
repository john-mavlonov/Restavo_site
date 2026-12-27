import React, { useEffect, useRef, useState } from 'react';
import { apiV1, apiRequest } from '../../api/client';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import type {
  BonusProgramConfig,
  CustomerAddressRecord,
  GuestOrderSummary,
  GuestProfileSnapshot,
  GuestSessionRecord,
  OrderStatus,
  ContentPage,
} from '../../types/domain';
import type { PlacedOrderReceipt, StorefrontPalette, StorefrontViewRoute } from './storefrontTypes';
import { formatRub } from './storefrontTheme';
import {
  formatBookingDateRu,
  isActiveFutureBooking,
  PUBLIC_BOOKING_STATUS_LABELS,
  readBookingHistory,
  writeBookingHistory,
  type StoredBookingHistoryItem,
} from './bookingHistoryStorage';
import {
  AltArrowLeftIcon,
  AltArrowRightIcon,
  Bag4Icon,
  BellRingIcon,
  ChatRoundDotsIcon,
  CupStarIcon,
  DocumentTextIcon,
  DownloadMinimalisticIcon,
  GiftIcon,
  HeartIcon,
  HistoryIcon,
  Login2Icon,
  TrashBinTrashIcon,
  Logout2Icon,
  MapPointWaveIcon,
  MedalRibbonStarIcon,
  MoonIcon,
  RefreshCircleIcon,
  RestartIcon,
  SettingsMinimalisticIcon,
  ShieldCheckIcon,
  StarShineIcon,
  Sun2Icon,
  TicketSaleIcon,
  Tuning2Icon,
  UserCircleIcon,
  UsersGroupRoundedIcon,
} from '../icons/SolarIcons';
import {
  GuestAddressBookSection,
  GuestInboxSection,
  GuestProfileSettingsSection,
  GuestReferralSection,
} from './GuestCabinetExtras';

interface HistoryLoyaltyPageProps {
  brandName: string;
  palette: StorefrontPalette;
  guestProfile: GuestProfileSnapshot | null;
  guestToken?: string | null;
  bonusProgram: BonusProgramConfig;
  initialPhone: string;
  initialName: string;
  lastReceipt: PlacedOrderReceipt | null;
  favoritesCount: number;
  publishedPages?: ContentPage[];
  canToggleTheme?: boolean;
  isDark?: boolean;
  onToggleTheme?: () => void;
  canInstallPwa: boolean;
  onInstallPwa: () => void;
  onNavigate: (route: StorefrontViewRoute) => void;
  onOpenReviewModal: () => void;
  onSignedIn: (token: string, profile: GuestProfileSnapshot, welcomeGranted: number) => void;
  onRefreshProfile: () => Promise<void>;
  onSignOut: () => void;
  onSignOutAll?: () => void;
  onRepeatOrder: (order: GuestOrderSummary) => void;
  onSelectSavedAddress: (address: string) => void;
  savedAddresses?: CustomerAddressRecord[];
  selectedAddressId?: string;
  onSelectSavedAddressRecord?: (addr: CustomerAddressRecord) => void;
  onOpenAddAddressModal?: () => void;
  onEditSavedAddress?: (addr: CustomerAddressRecord) => void;
  onDeleteSavedAddress?: (addressId: string) => Promise<void> | void;
  onOpenCart: () => void;
  onApplyPromoCode?: (code: string) => void;
  initialReferralCode?: string;
  initialSection?: string;
  initialOrdersTab?: 'orders' | 'bookings';
  reservationsEnabled?: boolean;
}

type ProfileSectionKey =
  | 'overview'
  | 'orders'
  | 'bonuses'
  | 'inbox'
  | 'addresses'
  | 'referral'
  | 'profile'
  | 'sessions';

const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  NEW: 'Передан на кухню',
  ACCEPTED: 'Принят',
  PREPARING: 'Готовится',
  READY_FOR_PICKUP: 'Готов к выдаче',
  OUT_FOR_DELIVERY: 'У курьера',
  DELIVERED: 'Выполнен',
  CANCELLED: 'Отменён',
};

export function HistoryLoyaltyPage({
  brandName,
  palette,
  guestProfile,
  guestToken,
  bonusProgram,
  initialPhone,
  initialName,
  lastReceipt,
  favoritesCount,
  publishedPages = [],
  canToggleTheme = false,
  isDark = false,
  onToggleTheme,
  canInstallPwa,
  onInstallPwa,
  onNavigate,
  onOpenReviewModal,
  onSignedIn,
  onRefreshProfile,
  onSignOut,
  onSignOutAll,
  onRepeatOrder,
  onSelectSavedAddress,
  savedAddresses = [],
  selectedAddressId = '',
  onSelectSavedAddressRecord,
  onOpenAddAddressModal,
  onEditSavedAddress,
  onDeleteSavedAddress,
  onOpenCart,
  onApplyPromoCode,
  initialReferralCode,
  initialSection,
  initialOrdersTab,
  reservationsEnabled = true,
}: HistoryLoyaltyPageProps) {
  const [phone, setPhone] = useState(initialPhone);
  const [name, setName] = useState(initialName);
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [code, setCode] = useState('');
  const [formattedPhone, setFormattedPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [section, setSection] = usePersistedTab<ProfileSectionKey>({
    storageKey: 'storefront_profile_section',
    queryParam: 'view',
    defaultValue: (initialSection as ProfileSectionKey) || 'overview',
  });
  const [ordersTab, setOrdersTab] = usePersistedTab<'orders' | 'bookings'>({
    storageKey: 'storefront_profile_orders_tab',
    queryParam: 'tab',
    defaultValue: initialOrdersTab || 'orders',
    allowedValues: ['orders', 'bookings'],
  });
  const [bookingHistory, setBookingHistory] = useState<StoredBookingHistoryItem[]>(readBookingHistory);
  const [bookingActionCode, setBookingActionCode] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmDeleteAddrId, setConfirmDeleteAddrId] = useState<string | null>(null);
  const [deletingAddrId, setDeletingAddrId] = useState<string | null>(null);

  const effectiveOrdersTab: 'orders' | 'bookings' = reservationsEnabled ? ordersTab : 'orders';

  useEffect(() => {
    if (initialSection) {
      setSection(initialSection as ProfileSectionKey);
    }
    if (initialOrdersTab) {
      setOrdersTab(reservationsEnabled ? initialOrdersTab : 'orders');
    }
    setBookingHistory(readBookingHistory());
  }, [initialSection, initialOrdersTab, reservationsEnabled]);

  const handleRefreshBooking = async (item: StoredBookingHistoryItem) => {
    setBookingActionCode(item.confirmationCode);
    try {
      const res = await apiV1.getPublicReservationByCode(item.confirmationCode, item.phoneLast4);
      setBookingHistory((prev) => {
        const next = prev.map((b) =>
          b.confirmationCode === item.confirmationCode
            ? { ...b, status: res.reservation.status, tableNumber: res.reservation.tableNumber }
            : b,
        );
        writeBookingHistory(next);
        return next;
      });
    } catch {
      // ignore lookup errors
    } finally {
      setBookingActionCode(null);
    }
  };

  const handleCancelBooking = async (item: StoredBookingHistoryItem) => {
    setBookingActionCode(item.confirmationCode);
    try {
      const res = await apiV1.cancelPublicReservation(item.confirmationCode, item.phoneLast4);
      setBookingHistory((prev) => {
        const next = prev.map((b) =>
          b.confirmationCode === item.confirmationCode
            ? { ...b, status: res.reservation.status }
            : b,
        );
        writeBookingHistory(next);
        return next;
      });
    } catch {
      // ignore cancel errors
    } finally {
      setBookingActionCode(null);
    }
  };
  const [showAuthForm, setShowAuthForm] = useState(false);
  const [sessions, setSessions] = useState<GuestSessionRecord[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [liveUnreadCount, setLiveUnreadCount] = useState<number | null>(null);
  const phoneInputRef = useRef<HTMLInputElement | null>(null);
  const effectiveUnreadCount = liveUnreadCount ?? guestProfile?.unreadInboxCount ?? 0;

  useEffect(() => {
    setLiveUnreadCount(null);
  }, [guestProfile?.customer.id, guestProfile?.unreadInboxCount]);

  useEffect(() => {
    if (section !== 'sessions' || !guestToken) return;
    let cancelled = false;
    setSessionsLoading(true);
    apiV1
      .getGuestSessions(guestToken)
      .then((res) => {
        if (!cancelled) setSessions(res.sessions);
      })
      .catch(() => {
        if (!cancelled) setSessions([]);
      })
      .finally(() => {
        if (!cancelled) setSessionsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [section, guestToken]);

  const handleRevokeSession = async (sessionId: string) => {
    if (!guestToken) return;
    setRevokingId(sessionId);
    try {
      await apiV1.revokeGuestSession(guestToken, sessionId);
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      await onRefreshProfile();
    } catch {
      // ignore
    } finally {
      setRevokingId(null);
    }
  };

  const maxCashback = Math.max(...bonusProgram.tiers.map((t) => t.cashbackPercent), 5);
  const cardRadius = Math.min(22, Math.max(14, palette.radiusPx));

  const openLoginFlow = () => {
    setShowAuthForm(true);
    window.setTimeout(() => {
      phoneInputRef.current?.focus();
    }, 60);
  };

  const handleRequestCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        formattedPhone: string;
        expiresInSec: number;
      }>('/api/public/guest/request-code', {
        method: 'POST',
        body: JSON.stringify({ phone }),
      });
      setFormattedPhone(res.formattedPhone);
      setStep('code');
      setCode('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отправить код');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiRequest<{
        token: string;
        welcomeGranted: number;
        profile: GuestProfileSnapshot;
      }>('/api/public/guest/verify-code', {
        method: 'POST',
        body: JSON.stringify({ phone, code, name: name.trim() || undefined }),
      });
      setStep('phone');
      setCode('');
      setShowAuthForm(false);
      onSignedIn(res.token, res.profile, res.welcomeGranted);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Неверный код подтверждения');
    } finally {
      setBusy(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshProfile();
    } finally {
      setRefreshing(false);
    }
  };

  const renderRow = ({
    key,
    icon,
    title,
    subtitle,
    trailing,
    onClick,
    accentIcon = false,
  }: {
    key: string;
    icon: React.ReactNode;
    title: string;
    subtitle?: string;
    trailing?: React.ReactNode;
    onClick: () => void;
    accentIcon?: boolean;
  }) => (
    <button
      key={key}
      type="button"
      onClick={onClick}
      className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors active:opacity-80"
      style={{ color: palette.heading }}
    >
      <div className="flex min-w-0 items-center gap-3">
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
          style={{
            backgroundColor: accentIcon ? palette.accent : palette.accentSoft,
            color: accentIcon ? palette.accentText : palette.accent,
          }}
        >
          {icon}
        </span>
        <div className="min-w-0">
          <div className="truncate text-[13.5px] font-semibold leading-snug" style={{ color: palette.heading }}>
            {title}
          </div>
          {subtitle && (
            <div className="truncate text-[11.5px] leading-snug" style={{ color: palette.muted }}>
              {subtitle}
            </div>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {trailing}
        <AltArrowRightIcon size={16} style={{ color: palette.muted }} />
      </div>
    </button>
  );

  // Sub-views on mobile/desktop for Orders & Bookings, Bonuses, Saved Addresses
  const renderOrdersAndBookingsContent = () => {
    const ordersList = guestProfile?.orders ?? [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold sm:text-lg" style={{ color: palette.heading }}>
            {reservationsEnabled ? 'Заказы и бронирования' : 'Мои заказы'}
          </h2>
          {effectiveOrdersTab === 'orders' && guestProfile && (
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium"
              style={{
                backgroundColor: palette.surface,
                border: `1px solid ${palette.border}`,
                color: palette.heading,
              }}
            >
              <RefreshCircleIcon size={15} className={refreshing ? 'animate-spin' : ''} />
              Обновить
            </button>
          )}
        </div>

        {/* Two tabs: История заказов / История бронирований (shown only when reservations are enabled) */}
        {reservationsEnabled && (
          <div
            className="grid grid-cols-2 gap-1.5 rounded-2xl p-1.5"
            style={{ backgroundColor: palette.surfaceMuted, border: `1px solid ${palette.border}` }}
          >
            <button
              type="button"
              onClick={() => setOrdersTab('orders')}
              className="h-10 cursor-pointer rounded-xl text-xs font-bold transition-all focus:outline-none focus-visible:ring-2"
              style={{
                backgroundColor: effectiveOrdersTab === 'orders' ? palette.accent : 'transparent',
                color: effectiveOrdersTab === 'orders' ? palette.accentText : palette.muted,
                boxShadow: effectiveOrdersTab === 'orders' ? '0 2px 8px rgba(0, 0, 0, 0.12)' : undefined,
              }}
            >
              История заказов ({ordersList.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setBookingHistory(readBookingHistory());
                setOrdersTab('bookings');
              }}
              className="h-10 cursor-pointer rounded-xl text-xs font-bold transition-all focus:outline-none focus-visible:ring-2"
              style={{
                backgroundColor: effectiveOrdersTab === 'bookings' ? palette.accent : 'transparent',
                color: effectiveOrdersTab === 'bookings' ? palette.accentText : palette.muted,
                boxShadow: effectiveOrdersTab === 'bookings' ? '0 2px 8px rgba(0, 0, 0, 0.12)' : undefined,
              }}
            >
              История бронирований ({bookingHistory.length})
            </button>
          </div>
        )}

        {effectiveOrdersTab === 'orders' ? (
          ordersList.length === 0 ? (
            <div
              className="p-8 text-center text-xs sm:text-sm"
              style={{
                backgroundColor: palette.surface,
                border: `1px solid ${palette.border}`,
                borderRadius: `${cardRadius}px`,
                color: palette.muted,
              }}
            >
              {guestProfile
                ? 'У вас пока нет заказов. После первого заказа здесь появится история и повтор в один клик.'
                : 'Войдите по номеру телефона, чтобы видеть историю заказов и повторять их в 1 клик.'}
            </div>
          ) : (
            <div className="space-y-3">
              {ordersList.map((ord) => (
                <div
                  key={ord.id}
                  className="flex flex-col justify-between gap-3 p-4"
                  style={{
                    backgroundColor: palette.surface,
                    border: `1px solid ${palette.border}`,
                    borderRadius: `${cardRadius}px`,
                  }}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tabular text-sm font-bold" style={{ color: palette.heading }}>
                        {ord.orderNumber}
                      </span>
                      <span
                        className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                        style={{ backgroundColor: palette.badgeBg, color: palette.badgeText }}
                      >
                        {ORDER_STATUS_LABELS[ord.status]}
                      </span>
                    </div>
                    <div className="mt-1 text-[11.5px]" style={{ color: palette.muted }}>
                      {ord.branchName} · {ord.createdAt}
                    </div>
                    <div className="mt-2.5 text-xs leading-relaxed" style={{ color: palette.text }}>
                      {ord.items.map((i) => `${i.quantity}× ${i.productName}`).join(', ')}
                    </div>
                  </div>
                  <div
                    className="flex items-center justify-between border-t pt-2.5"
                    style={{ borderColor: palette.border }}
                  >
                    <span className="tabular-nums text-[15px] font-bold" style={{ color: palette.priceText }}>
                      {formatRub(ord.total)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onRepeatOrder(ord);
                        onOpenCart();
                      }}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold"
                      style={{ backgroundColor: palette.accent, color: palette.accentText }}
                    >
                      <RestartIcon size={14} />
                      Повторить
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : bookingHistory.length === 0 ? (
          <div
            className="p-8 text-center text-xs sm:text-sm"
            style={{
              backgroundColor: palette.surface,
              border: `1px solid ${palette.border}`,
              borderRadius: `${cardRadius}px`,
              color: palette.muted,
            }}
          >
            У вас пока нет бронирований столиков. Все созданные брони появятся здесь.
          </div>
        ) : (
          <div className="space-y-3">
            {bookingHistory.map((bk) => {
              const activeFuture = isActiveFutureBooking(bk);
              const busyThis = bookingActionCode === bk.confirmationCode;
              return (
                <div
                  key={bk.confirmationCode}
                  className="flex flex-col gap-3 p-4"
                  style={{
                    backgroundColor: palette.surface,
                    border: activeFuture ? `1px solid ${palette.accent}` : `1px solid ${palette.border}`,
                    borderRadius: `${cardRadius}px`,
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono-tabular text-sm font-extrabold" style={{ color: palette.heading }}>
                      {bk.confirmationCode}
                    </span>
                    <span
                      className="rounded-full px-2.5 py-0.5 text-[11px] font-bold"
                      style={{
                        backgroundColor:
                          bk.status === 'cancelled'
                            ? `color-mix(in srgb, ${palette.danger} 15%, transparent)`
                            : activeFuture
                              ? palette.accentSoft
                              : palette.surfaceMuted,
                        color:
                          bk.status === 'cancelled'
                            ? palette.danger
                            : activeFuture
                              ? palette.accent
                              : palette.muted,
                      }}
                    >
                      {PUBLIC_BOOKING_STATUS_LABELS[bk.status]}
                    </span>
                  </div>
                  <div className="text-xs" style={{ color: palette.text }}>
                    <span className="font-semibold">{bk.branchName}</span> · {formatBookingDateRu(bk.reservationDate)},{' '}
                    <span className="font-mono-tabular font-bold">{bk.startTime}</span> · {bk.partySize} чел.
                    {bk.tableNumber ? ` · Стол №${bk.tableNumber}` : ''}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1" style={{ borderTop: `1px solid ${palette.border}` }}>
                    <button
                      type="button"
                      disabled={busyThis}
                      onClick={() => void handleRefreshBooking(bk)}
                      className="h-8 rounded-full px-3 text-xs font-semibold disabled:opacity-50"
                      style={{
                        backgroundColor: palette.surfaceMuted,
                        border: `1px solid ${palette.border}`,
                        color: palette.heading,
                      }}
                    >
                      {busyThis ? 'Проверяем…' : 'Обновить статус'}
                    </button>
                    {activeFuture && (
                      <button
                        type="button"
                        disabled={busyThis}
                        onClick={() => void handleCancelBooking(bk)}
                        className="h-8 rounded-full px-3 text-xs font-semibold disabled:opacity-50"
                        style={{
                          backgroundColor: `color-mix(in srgb, ${palette.danger} 14%, transparent)`,
                          color: palette.danger,
                        }}
                      >
                        Отменить бронь
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const renderSubView = () => {
    if (section === 'orders') {
      return renderOrdersAndBookingsContent();
    }
    if (section === 'addresses') {
      return renderAddressesContent();
    }
    if (!guestProfile) return null;

    if (section === 'bonuses') {
      const activeLots = (guestProfile.lots ?? []).filter((l) => l.status === 'active' && l.remainingAmount > 0);
      return (
        <div className="space-y-4">
          <h2 className="text-base font-bold sm:text-lg" style={{ color: palette.heading }}>
            Бонусные операции ({guestProfile.transactions.length})
          </h2>

          {activeLots.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: palette.muted }}>
                Активные бонусные партии (FIFO)
              </div>
              <div
                className="divide-y overflow-hidden"
                style={{
                  backgroundColor: palette.surface,
                  border: `1px solid ${palette.border}`,
                  borderRadius: `${cardRadius}px`,
                  borderColor: palette.border,
                }}
              >
                {activeLots.map((lot) => (
                  <div
                    key={lot.id}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                    style={{ borderColor: palette.border }}
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium" style={{ color: palette.heading }}>
                        {lot.sourceRef || lot.sourceType}
                      </div>
                      <div className="text-[11px]" style={{ color: palette.muted }}>
                        {lot.expiresAt
                          ? `Сгорает ${new Date(lot.expiresAt).toLocaleDateString('ru-RU')}`
                          : 'Без срока действия'}
                        {lot.heldAmount > 0 ? ` · в резерве ${lot.heldAmount} Б` : ''}
                      </div>
                    </div>
                    <span className="font-mono-tabular shrink-0 font-bold" style={{ color: palette.accent }}>
                      {lot.availableAmount} Б
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {guestProfile.transactions.length === 0 ? (
            <div
              className="p-8 text-center text-xs sm:text-sm"
              style={{
                backgroundColor: palette.surface,
                border: `1px solid ${palette.border}`,
                borderRadius: `${cardRadius}px`,
                color: palette.muted,
              }}
            >
              История бонусных операций пока пуста.
            </div>
          ) : (
            <div
              className="divide-y overflow-hidden"
              style={{
                backgroundColor: palette.surface,
                border: `1px solid ${palette.border}`,
                borderRadius: `${cardRadius}px`,
                borderColor: palette.border,
              }}
            >
              {guestProfile.transactions.map((tx) => (
                <div
                  key={tx.id}
                  className="flex items-center justify-between gap-3 px-4 py-3"
                  style={{ borderColor: palette.border }}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[13px] font-medium" style={{ color: palette.heading }}>
                      <StarShineIcon size={16} style={{ color: palette.accent }} />
                      <span className="truncate">{tx.reason}</span>
                    </div>
                    <div className="mt-0.5 text-[11px]" style={{ color: palette.muted }}>
                      {tx.createdAt} · остаток {tx.balanceAfter} Б
                    </div>
                  </div>
                  <span
                    className="font-mono-tabular shrink-0 text-[13px] font-bold"
                    style={{ color: tx.amount >= 0 ? palette.success : palette.danger }}
                  >
                    {tx.amount >= 0 ? `+${tx.amount}` : tx.amount} Б
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }

    if (section === 'inbox' && guestToken) {
      return (
        <GuestInboxSection
          palette={palette}
          cardRadius={cardRadius}
          guestToken={guestToken}
          onApplyPromoCode={onApplyPromoCode}
          onUnreadChange={(cnt) => setLiveUnreadCount(cnt)}
        />
      );
    }

  function renderAddressesContent() {
    return (
      <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold sm:text-lg" style={{ color: palette.heading }}>
                Мои адреса
              </h2>
              <p className="text-xs" style={{ color: palette.muted }}>
                Выбранный адрес автоматически подставляется при оформлении доставки
              </p>
            </div>
            {onOpenAddAddressModal && (
              <button
                type="button"
                onClick={onOpenAddAddressModal}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-4 text-xs font-bold shadow-xs transition-opacity hover:opacity-90"
                style={{ backgroundColor: palette.accent, color: palette.accentText }}
              >
                <span>+ Добавить адрес</span>
              </button>
            )}
          </div>

          {savedAddresses.length === 0 ? (
            <div
              className="space-y-3 p-8 text-center"
              style={{
                backgroundColor: palette.surface,
                border: `1px solid ${palette.border}`,
                borderRadius: `${cardRadius}px`,
              }}
            >
              <div
                className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl"
                style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
              >
                <MapPointWaveIcon size={24} />
              </div>
              <div className="text-sm font-bold" style={{ color: palette.heading }}>
                Сохранённых адресов пока нет
              </div>
              <p className="mx-auto max-w-sm text-xs leading-relaxed" style={{ color: palette.muted }}>
                Добавьте дом или офис один раз — и при заказе мы сразу определим ближайшую кухню и точное время доставки.
              </p>
              {onOpenAddAddressModal && (
                <button
                  type="button"
                  onClick={onOpenAddAddressModal}
                  className="inline-flex h-10 cursor-pointer items-center justify-center rounded-full px-5 text-xs font-bold"
                  style={{ backgroundColor: palette.accent, color: palette.accentText }}
                >
                  Добавить первый адрес
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {savedAddresses.map((addr) => {
                const isSelected =
                  selectedAddressId ? addr.id === selectedAddressId : Boolean(addr.isDefault);
                const details = [
                  addr.entrance ? `под. ${addr.entrance}` : '',
                  addr.apartment ? `кв. ${addr.apartment}` : '',
                  addr.floor ? `эт. ${addr.floor}` : '',
                  addr.intercom ? `дом. ${addr.intercom}` : '',
                ]
                  .filter(Boolean)
                  .join(' · ');
                const confirming = confirmDeleteAddrId === addr.id;
                const deleting = deletingAddrId === addr.id;
                return (
                  <div
                    key={addr.id}
                    className="flex items-center gap-2.5 px-3 py-2.5 transition-colors sm:gap-3 sm:px-3.5 sm:py-3"
                    style={{
                      backgroundColor: palette.surface,
                      border: `1px solid ${isSelected ? palette.accent : palette.border}`,
                      borderRadius: `${cardRadius}px`,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectSavedAddressRecord?.(addr)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left focus:outline-none sm:gap-3"
                    >
                      <span
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl sm:h-9 sm:w-9"
                        style={{
                          backgroundColor: isSelected ? palette.accent : palette.accentSoft,
                          color: isSelected ? palette.accentText : palette.accent,
                        }}
                      >
                        <MapPointWaveIcon size={16} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className="truncate text-[13px] font-semibold leading-snug sm:text-[13.5px]"
                            style={{ color: palette.heading }}
                          >
                            {addr.address}
                          </span>
                          {isSelected && (
                            <span
                              className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold"
                              style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                            >
                              Выбран
                            </span>
                          )}
                        </div>
                        {details && (
                          <div className="mt-0.5 truncate text-[11.5px]" style={{ color: palette.muted }}>
                            {details}
                          </div>
                        )}
                        {addr.comment && (
                          <div className="mt-0.5 truncate text-[11px] italic" style={{ color: palette.muted }}>
                            {addr.comment}
                          </div>
                        )}
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {onEditSavedAddress && !confirming && (
                        <button
                          type="button"
                          onClick={() => onEditSavedAddress(addr)}
                          aria-label="Изменить адрес"
                          title="Изменить адрес"
                          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full transition-opacity hover:opacity-80"
                          style={{
                            backgroundColor: palette.surfaceMuted,
                            border: `1px solid ${palette.border}`,
                            color: palette.heading,
                          }}
                        >
                          <Tuning2Icon size={14} />
                        </button>
                      )}
                      {onDeleteSavedAddress && (
                        confirming ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deleting}
                              onClick={async () => {
                                setDeletingAddrId(addr.id);
                                try {
                                  await onDeleteSavedAddress(addr.id);
                                } finally {
                                  setDeletingAddrId(null);
                                  setConfirmDeleteAddrId(null);
                                }
                              }}
                              className="h-7 cursor-pointer rounded-full px-2.5 text-[11px] font-bold disabled:opacity-50"
                              style={{ backgroundColor: palette.danger, color: '#FFFFFF' }}
                            >
                              {deleting ? '…' : 'Да'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteAddrId(null)}
                              aria-label="Отмена"
                              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-xs font-semibold"
                              style={{ backgroundColor: palette.surfaceMuted, color: palette.muted }}
                            >
                              ✕
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteAddrId(addr.id)}
                            aria-label="Удалить адрес"
                            title="Удалить адрес"
                            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full transition-opacity hover:opacity-80"
                            style={{
                              backgroundColor: palette.surfaceMuted,
                              border: `1px solid ${palette.border}`,
                              color: palette.muted,
                            }}
                          >
                            <TrashBinTrashIcon size={14} />
                          </button>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    if (section === 'referral' && guestToken) {
      return (
        <GuestReferralSection
          palette={palette}
          cardRadius={cardRadius}
          guestToken={guestToken}
          initialReferralCode={initialReferralCode}
          onRefreshProfile={onRefreshProfile}
        />
      );
    }

    if (section === 'profile' && guestToken) {
      return (
        <GuestProfileSettingsSection
          palette={palette}
          cardRadius={cardRadius}
          guestProfile={guestProfile}
          guestToken={guestToken}
          onRefreshProfile={onRefreshProfile}
        />
      );
    }

    if (section === 'sessions') {
      return (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold sm:text-lg" style={{ color: palette.heading }}>
              Активные устройства ({sessions.length || guestProfile.activeSessionsCount || 1})
            </h2>
            {onSignOutAll && (
              <button
                type="button"
                onClick={onSignOutAll}
                className="h-8 rounded-full px-3 text-xs font-semibold"
                style={{
                  backgroundColor: 'rgba(220,38,38,0.1)',
                  color: palette.danger,
                }}
              >
                Выйти со всех устройств
              </button>
            )}
          </div>
          {sessionsLoading ? (
            <div
              className="p-6 text-center text-xs"
              style={{
                backgroundColor: palette.surface,
                border: `1px solid ${palette.border}`,
                borderRadius: `${cardRadius}px`,
                color: palette.muted,
              }}
            >
              Загрузка активных сессий…
            </div>
          ) : sessions.length === 0 ? (
            <div
              className="p-6 text-center text-xs"
              style={{
                backgroundColor: palette.surface,
                border: `1px solid ${palette.border}`,
                borderRadius: `${cardRadius}px`,
                color: palette.muted,
              }}
            >
              Активна только текущая сессия.
            </div>
          ) : (
            <div
              className="divide-y overflow-hidden"
              style={{
                backgroundColor: palette.surface,
                border: `1px solid ${palette.border}`,
                borderRadius: `${cardRadius}px`,
                borderColor: palette.border,
              }}
            >
              {sessions.map((sess) => (
                <div
                  key={sess.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                  style={{ borderColor: palette.border }}
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold" style={{ color: palette.heading }}>
                      {sess.userAgent || 'Браузер'}
                      {sess.isCurrent && (
                        <span className="ml-2 text-[10px] font-bold" style={{ color: palette.accent }}>
                          (текущее)
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px]" style={{ color: palette.muted }}>
                      {sess.ipAddress || 'IP скрыт'} · вход {new Date(sess.createdAt).toLocaleString('ru-RU')}
                    </div>
                  </div>
                  {!sess.isCurrent && (
                    <button
                      type="button"
                      disabled={revokingId === sess.id}
                      onClick={() => void handleRevokeSession(sess.id)}
                      className="shrink-0 rounded-full px-3 py-1 text-[11px] font-semibold disabled:opacity-50"
                      style={{
                        backgroundColor: 'rgba(220,38,38,0.1)',
                        color: palette.danger,
                      }}
                    >
                      {revokingId === sess.id ? 'Отзыв…' : 'Завершить'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }

    return null;
  };

  const guestInitials = guestProfile
    ? guestProfile.customer.name
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p[0]?.toUpperCase() || '')
        .join('') || 'Г'
    : '';

  const nativeContent = (
    <div className="space-y-4 sm:space-y-6">
      {/* Unified Sub-view Page with Back Button on Mobile, Tablet & Desktop */}
      {section !== 'overview' && (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => setSection('overview')}
            className="group inline-flex cursor-pointer items-center gap-2 py-1 text-[13px] font-semibold transition-opacity hover:opacity-80 focus:outline-none"
            style={{ color: palette.heading }}
          >
            <span
              className="flex h-8 w-8 items-center justify-center rounded-full transition-transform group-hover:-translate-x-0.5"
              style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
            >
              <AltArrowLeftIcon size={15} />
            </span>
            <span>Назад в профиль</span>
          </button>
          <div>{renderSubView()}</div>
        </div>
      )}

      {/* Main Profile View (shown when section === 'overview' on all viewports) */}
      <div className={section !== 'overview' ? 'hidden' : 'block'}>
        {/* 1. COMPACT APP PROFILE HEADER CARD */}
        <div
          className="flex items-center justify-between gap-3 p-4 sm:p-5"
          style={{
            backgroundColor: palette.surface,
            border: `1px solid ${palette.border}`,
            borderRadius: `${cardRadius}px`,
          }}
        >
          <div className="flex min-w-0 items-center gap-3">
            <div
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-base font-extrabold sm:h-14 sm:w-14"
              style={{
                backgroundColor: guestProfile ? palette.accent : palette.accentSoft,
                color: guestProfile ? palette.accentText : palette.accent,
              }}
            >
              {guestProfile ? guestInitials : <UserCircleIcon size={26} />}
            </div>
            <div className="min-w-0">
              <div className="truncate text-[16px] font-bold leading-tight sm:text-lg" style={{ color: palette.heading }}>
                {guestProfile ? guestProfile.customer.name : 'Личный профиль'}
              </div>
              <div className="mt-0.5 truncate text-xs" style={{ color: palette.muted }}>
                {guestProfile
                  ? `${guestProfile.customer.phone} · ${guestProfile.tier.name}`
                  : `Войдите, чтобы копить до ${maxCashback}% бонусами`}
              </div>
            </div>
          </div>

          {guestProfile ? (
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                aria-label="Обновить профиль"
                className="flex h-9 w-9 items-center justify-center rounded-full"
                style={{
                  backgroundColor: palette.surfaceMuted,
                  border: `1px solid ${palette.border}`,
                  color: palette.heading,
                }}
              >
                <RefreshCircleIcon size={17} className={refreshing ? 'animate-spin' : ''} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setSection('overview');
                  onSignOut();
                }}
                aria-label="Выйти"
                className="flex h-9 w-9 items-center justify-center rounded-full"
                style={{
                  backgroundColor: palette.surfaceMuted,
                  border: `1px solid ${palette.border}`,
                  color: palette.muted,
                }}
              >
                <Logout2Icon size={17} />
              </button>
            </div>
          ) : (
            !showAuthForm && (
              <button
                type="button"
                onClick={openLoginFlow}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-xs font-bold shadow-xs transition-transform active:scale-95 sm:h-10 sm:px-5"
                style={{ backgroundColor: palette.accent, color: palette.accentText }}
              >
                <Login2Icon size={16} />
                <span>Войти</span>
              </button>
            )
          )}
        </div>

        {/* Active orders only (max 2 shown; "Ещё" button appears ONLY when > 2 active orders) */}
        {(() => {
          const isOrderActive = (st: OrderStatus) => st !== 'DELIVERED' && st !== 'CANCELLED';
          const activeList: {
            id: string;
            orderNumber: string;
            status: OrderStatus;
            total: number;
            meta: string;
          }[] = [];
          const seenNums = new Set<string>();
          if (lastReceipt && isOrderActive(lastReceipt.status)) {
            seenNums.add(lastReceipt.orderNumber);
            activeList.push({
              id: lastReceipt.id,
              orderNumber: lastReceipt.orderNumber,
              status: lastReceipt.status,
              total: lastReceipt.total,
              meta: lastReceipt.preorderSlot
                ? `${ORDER_STATUS_LABELS[lastReceipt.status]} · ${lastReceipt.preorderSlot}`
                : ORDER_STATUS_LABELS[lastReceipt.status],
            });
          }
          if (guestProfile) {
            for (const ord of guestProfile.orders) {
              if (!isOrderActive(ord.status) || seenNums.has(ord.orderNumber)) continue;
              seenNums.add(ord.orderNumber);
              activeList.push({
                id: ord.id,
                orderNumber: ord.orderNumber,
                status: ord.status,
                total: ord.total,
                meta: `${ORDER_STATUS_LABELS[ord.status]} · ${ord.branchName}`,
              });
            }
          }
          if (activeList.length === 0) return null;
          const displayed = activeList.slice(0, 2);
          return (
            <div className="mt-3 space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: palette.accent }}>
                  Активные заказы ({activeList.length})
                </span>
                {activeList.length > 2 && (
                  <button
                    type="button"
                    onClick={() => {
                      setOrdersTab('orders');
                      setSection('orders');
                    }}
                    className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold transition-opacity hover:opacity-85"
                    style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                  >
                    <span>Ещё</span>
                    <AltArrowRightIcon size={13} />
                  </button>
                )}
              </div>
              {displayed.map((ao) => (
                <div
                  key={ao.id}
                  className="flex flex-wrap items-center justify-between gap-3 p-4"
                  style={{
                    backgroundColor: palette.surface,
                    border: `1px solid ${palette.accent}`,
                    borderRadius: `${cardRadius}px`,
                  }}
                >
                  <div className="min-w-0">
                    <div className="text-[15px] font-bold" style={{ color: palette.heading }}>
                      {ao.orderNumber} · {formatRub(ao.total)}
                    </div>
                    <div className="text-[11.5px]" style={{ color: palette.muted }}>
                      {ao.meta}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setOrdersTab('orders');
                      setSection('orders');
                    }}
                    className="h-9 rounded-full px-4 text-xs font-semibold"
                    style={{ backgroundColor: palette.accent, color: palette.accentText }}
                  >
                    Подробнее
                  </button>
                </div>
              ))}
            </div>
          );
        })()}

        {/* Inline Phone OTP Auth Form (when guest clicks Войти) */}
        {!guestProfile && showAuthForm && (
          <div
            className="mt-3 p-4 sm:p-5"
            style={{
              backgroundColor: palette.surface,
              border: `1px solid ${palette.border}`,
              borderRadius: `${cardRadius}px`,
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold" style={{ color: palette.heading }}>
                Вход по номеру телефона
              </h2>
              <button
                type="button"
                onClick={() => {
                  setShowAuthForm(false);
                  setStep('phone');
                  setError(null);
                }}
                className="text-xs font-medium underline opacity-75 hover:opacity-100"
                style={{ color: palette.muted }}
              >
                Отмена
              </button>
            </div>
            <p className="mt-1 text-xs leading-relaxed" style={{ color: palette.muted }}>
              Без пароля — подтвердите номер одноразовым кодом, чтобы видеть заказы, адреса и бонусы.
            </p>

            {step === 'phone' ? (
              <form onSubmit={handleRequestCode} className="mt-4 space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold" style={{ color: palette.heading }}>
                      Номер телефона
                    </label>
                    <input
                      ref={phoneInputRef}
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+7 (999) 000-00-00"
                      className="sf-input h-10 w-full rounded-xl px-3.5 text-sm outline-none"
                      style={{
                        backgroundColor: palette.inputBg,
                        border: `1px solid ${palette.border}`,
                        color: palette.inputText,
                      }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold" style={{ color: palette.heading }}>
                      Ваше имя
                    </label>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Например, Анна"
                      className="sf-input h-10 w-full rounded-xl px-3.5 text-sm outline-none"
                      style={{
                        backgroundColor: palette.inputBg,
                        border: `1px solid ${palette.border}`,
                        color: palette.inputText,
                      }}
                    />
                  </div>
                </div>

                {error && (
                  <div
                    className="rounded-xl px-3 py-2 text-xs font-medium"
                    style={{ backgroundColor: 'rgba(220,38,38,0.1)', color: palette.danger }}
                  >
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="h-11 w-full rounded-full text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
                  style={{ backgroundColor: palette.accent, color: palette.accentText }}
                >
                  {busy ? 'Отправляем код…' : 'Получить код подтверждения'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyCode} className="mt-4 space-y-3">
                <div className="text-xs" style={{ color: palette.muted }}>
                  Введите 6-значный код из SMS для{' '}
                  <strong style={{ color: palette.heading }}>{formattedPhone || phone}</strong>
                </div>

                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="sf-input font-mono-tabular h-11 w-full rounded-xl px-4 text-center text-lg font-bold tracking-[0.35em] outline-none"
                  style={{
                    backgroundColor: palette.inputBg,
                    border: `1px solid ${palette.border}`,
                    color: palette.inputText,
                  }}
                />

                {error && (
                  <div
                    className="rounded-xl px-3 py-2 text-xs font-medium"
                    style={{ backgroundColor: 'rgba(220,38,38,0.1)', color: palette.danger }}
                  >
                    {error}
                  </div>
                )}

                <div className="flex flex-col gap-2 sm:flex-row">
                  <button
                    type="submit"
                    disabled={busy || code.length !== 6}
                    className="h-11 flex-1 rounded-full text-sm font-semibold disabled:opacity-50"
                    style={{ backgroundColor: palette.accent, color: palette.accentText }}
                  >
                    {busy ? 'Проверяем…' : 'Подтвердить'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStep('phone');
                      setError(null);
                    }}
                    className="h-11 rounded-full px-5 text-xs font-medium"
                    style={{ backgroundColor: palette.surfaceMuted, color: palette.muted }}
                  >
                    Другой номер
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* 2. LOYALTY CARD / PERKS STRIP */}
        <div className="mt-4 space-y-4">
          {/* Unified Profile Groups */}
          <div className="space-y-4">
            {guestProfile ? (
              <div
                className="relative overflow-hidden p-5 text-white shadow-sm"
                style={{
                  background: `linear-gradient(135deg, ${palette.accent} 0%, color-mix(in srgb, ${palette.accent} 42%, #111615) 100%)`,
                  borderRadius: `${cardRadius}px`,
                }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold">
                      <MedalRibbonStarIcon size={14} />
                      {guestProfile.tier.name} · {guestProfile.tier.cashbackPercent}% кэшбэк
                    </div>
                    <div className="mt-3 text-[11px] opacity-80">Баланс бонусов</div>
                    <div className="tabular-nums text-3xl font-extrabold leading-tight">
                      {guestProfile.customer.bonusBalance.toLocaleString('ru-RU')} Б
                    </div>
                    {(guestProfile.customer.bonusHeld ?? 0) > 0 && (
                      <div className="tabular-nums mt-1 text-[11px] opacity-85">
                        В резерве: {guestProfile.customer.bonusHeld!.toLocaleString('ru-RU')} Б
                      </div>
                    )}
                  </div>
                  <div className="rounded-2xl bg-white/15 px-3 py-2 text-right">
                    <div className="tabular-nums text-base font-bold">{guestProfile.customer.ordersCount}</div>
                    <div className="text-[10px] opacity-85">заказов</div>
                  </div>
                </div>
                {guestProfile.tier.nextTierName && guestProfile.tier.amountToNextTier !== undefined && (
                  <div className="mt-2.5 flex items-center justify-between rounded-xl bg-black/20 px-3 py-1.5 text-[11px]">
                    <span className="opacity-85">До «{guestProfile.tier.nextTierName}»</span>
                    <span className="tabular-nums font-semibold">
                      {guestProfile.tier.amountToNextTier.toLocaleString('ru-RU')} ₽
                    </span>
                  </div>
                )}
                <div className="mt-3 flex items-center justify-between border-t border-white/15 pt-2.5 text-[11px] opacity-85">
                  <span>1 бонус = 1 ₽</span>
                  <span>Оплата до {bonusProgram.maxPayPercent}% чека</span>
                </div>
              </div>
            ) : (
              <div
                className="p-4 sm:p-5"
                style={{
                  backgroundColor: palette.surface,
                  border: `1px solid ${palette.border}`,
                  borderRadius: `${cardRadius}px`,
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold"
                    style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                  >
                    <GiftIcon size={14} />
                    Бонусный клуб {brandName}
                  </span>
                  <span className="text-[11px]" style={{ color: palette.muted }}>
                    1 Б = 1 ₽
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2">
                  <div className="rounded-2xl p-2.5 text-center" style={{ backgroundColor: palette.surfaceMuted }}>
                    <div className="tabular-nums text-sm font-extrabold sm:text-base" style={{ color: palette.accent }}>
                      +{bonusProgram.welcomePoints} Б
                    </div>
                    <div className="mt-0.5 text-[10.5px]" style={{ color: palette.muted }}>
                      за вход
                    </div>
                  </div>
                  <div className="rounded-2xl p-2.5 text-center" style={{ backgroundColor: palette.surfaceMuted }}>
                    <div className="tabular-nums text-sm font-extrabold sm:text-base" style={{ color: palette.accent }}>
                      до {maxCashback}%
                    </div>
                    <div className="mt-0.5 text-[10.5px]" style={{ color: palette.muted }}>
                      кэшбэк
                    </div>
                  </div>
                  <div className="rounded-2xl p-2.5 text-center" style={{ backgroundColor: palette.surfaceMuted }}>
                    <div className="tabular-nums text-sm font-extrabold sm:text-base" style={{ color: palette.accent }}>
                      до {bonusProgram.maxPayPercent}%
                    </div>
                    <div className="mt-0.5 text-[10.5px]" style={{ color: palette.muted }}>
                      оплата
                    </div>
                  </div>
                </div>
              </div>
            )}

            {guestProfile?.expiringSoon && guestProfile.expiringSoon.amount > 0 && (
              <div
                className="px-4 py-3 text-xs"
                style={{
                  backgroundColor: 'rgba(217, 119, 6, 0.12)',
                  border: '1px solid rgba(217, 119, 6, 0.3)',
                  borderRadius: `${cardRadius}px`,
                  color: palette.heading,
                }}
              >
                Скоро сгорит{' '}
                <strong className="font-mono-tabular">
                  {guestProfile.expiringSoon.amount.toLocaleString('ru-RU')} Б
                </strong>{' '}
                — ближайшее списание {new Date(guestProfile.expiringSoon.earliestExpiresAt).toLocaleDateString('ru-RU')}.
              </div>
            )}

            {/* GROUP 1: Personal Data (Orders, Bonuses, Addresses) when signed in */}
            {guestProfile && (
              <div className="space-y-1.5">
                <div className="px-1 text-[11px] font-bold uppercase tracking-wider" style={{ color: palette.muted }}>
                  Мои данные
                </div>
                <div
                  className="divide-y overflow-hidden"
                  style={{
                    backgroundColor: palette.surface,
                    border: `1px solid ${palette.border}`,
                    borderRadius: `${cardRadius}px`,
                    borderColor: palette.border,
                  }}
                >
                  {renderRow({
                    key: 'orders',
                    icon: <Bag4Icon size={18} />,
                    title: reservationsEnabled ? 'Заказы и бронирования' : 'Заказы',
                    subtitle: reservationsEnabled
                      ? guestProfile.orders.length || bookingHistory.length
                        ? `Заказов: ${guestProfile.orders.length} · Броней: ${bookingHistory.length}`
                        : 'История заказов и бронирований столов'
                      : guestProfile.orders.length
                        ? `Заказов: ${guestProfile.orders.length}`
                        : 'История ваших заказов',
                    trailing: (
                      <span
                        className="font-mono-tabular rounded-full px-2 py-0.5 text-[11px] font-bold"
                        style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
                      >
                        {reservationsEnabled
                          ? guestProfile.orders.length + bookingHistory.length
                          : guestProfile.orders.length}
                      </span>
                    ),
                    onClick: () => setSection('orders'),
                  })}
                  {renderRow({
                    key: 'bonuses',
                    icon: <HistoryIcon size={18} />,
                    title: 'История бонусов',
                    subtitle: `${guestProfile.customer.bonusBalance.toLocaleString('ru-RU')} Б на счёте`,
                    trailing: (
                      <span
                        className="font-mono-tabular rounded-full px-2 py-0.5 text-[11px] font-bold"
                        style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
                      >
                        {guestProfile.transactions.length}
                      </span>
                    ),
                    onClick: () => setSection('bonuses'),
                  })}
                  {renderRow({
                    key: 'inbox',
                    icon: <BellRingIcon size={18} />,
                    title: 'Входящие уведомления',
                    subtitle:
                      effectiveUnreadCount > 0
                        ? `Непрочитанных: ${effectiveUnreadCount}`
                        : 'Промокоды и персональные сообщения',
                    trailing:
                      effectiveUnreadCount > 0 ? (
                        <span
                          className="font-mono-tabular rounded-full px-2 py-0.5 text-[11px] font-bold"
                          style={{ backgroundColor: palette.accent, color: palette.accentText }}
                        >
                          {effectiveUnreadCount}
                        </span>
                      ) : undefined,
                    onClick: () => setSection('inbox'),
                  })}
                  {renderRow({
                    key: 'addresses',
                    icon: <MapPointWaveIcon size={18} />,
                    title: 'Мои адреса',
                    subtitle:
                      savedAddresses[0]?.address ||
                      guestProfile.addresses?.[0]?.address ||
                      'Добавить дом или офис',
                    trailing: (
                      <span
                        className="font-mono-tabular rounded-full px-2 py-0.5 text-[11px] font-bold"
                        style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
                      >
                        {savedAddresses.length}
                      </span>
                    ),
                    onClick: () => setSection('addresses'),
                  })}
                  {renderRow({
                    key: 'referral',
                    icon: <UsersGroupRoundedIcon size={18} />,
                    title: 'Пригласи друга',
                    subtitle: guestProfile.referralCode
                      ? `Ваш код: ${guestProfile.referralCode}`
                      : 'Бонусы вам и друзьям',
                    onClick: () => setSection('referral'),
                  })}
                  {renderRow({
                    key: 'profile',
                    icon: <SettingsMinimalisticIcon size={18} />,
                    title: 'Профиль и уведомления',
                    subtitle: guestProfile.customer.birthday
                      ? `ДР: ${guestProfile.customer.birthday} · каналы связи`
                      : 'Имя, email, дата рождения и рассылки',
                    onClick: () => setSection('profile'),
                  })}
                  {renderRow({
                    key: 'sessions',
                    icon: <ShieldCheckIcon size={18} />,
                    title: 'Активные устройства',
                    subtitle: 'Управление сессиями входа',
                    trailing: (
                      <span
                        className="font-mono-tabular rounded-full px-2 py-0.5 text-[11px] font-bold"
                        style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
                      >
                        {guestProfile.activeSessionsCount ?? 1}
                      </span>
                    ),
                    onClick: () => setSection('sessions'),
                  })}
                </div>
              </div>
            )}

            {/* GROUP 2: Storefront Services */}
            <div className="space-y-1.5">
              <div className="px-1 text-[11px] font-bold uppercase tracking-wider" style={{ color: palette.muted }}>
                Сервисы и настройки
              </div>
              <div
                className="divide-y overflow-hidden"
                style={{
                  backgroundColor: palette.surface,
                  border: `1px solid ${palette.border}`,
                  borderRadius: `${cardRadius}px`,
                  borderColor: palette.border,
                }}
              >
                {!guestProfile &&
                  renderRow({
                    key: 'guest_orders_bookings',
                    icon: <Bag4Icon size={18} />,
                    title: reservationsEnabled ? 'Заказы и бронирования' : 'Заказы',
                    subtitle: reservationsEnabled
                      ? bookingHistory.length > 0
                        ? `Бронирований: ${bookingHistory.length}`
                        : 'История заказов и броней столиков'
                      : 'История ваших заказов',
                    trailing:
                      reservationsEnabled && bookingHistory.length > 0 ? (
                        <span
                          className="font-mono-tabular rounded-full px-2 py-0.5 text-[11px] font-bold"
                          style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
                        >
                          {bookingHistory.length}
                        </span>
                      ) : undefined,
                    onClick: () => {
                      setOrdersTab(reservationsEnabled ? 'bookings' : 'orders');
                      setSection('orders');
                    },
                  })}
                {!guestProfile &&
                  renderRow({
                    key: 'guest_addresses',
                    icon: <MapPointWaveIcon size={18} />,
                    title: 'Мои адреса',
                    subtitle:
                      savedAddresses[0]?.address || 'Добавить адрес для быстрой доставки',
                    trailing:
                      savedAddresses.length > 0 ? (
                        <span
                          className="font-mono-tabular rounded-full px-2 py-0.5 text-[11px] font-bold"
                          style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
                        >
                          {savedAddresses.length}
                        </span>
                      ) : undefined,
                    onClick: () => setSection('addresses'),
                  })}
                {renderRow({
                  key: 'promos',
                  icon: <TicketSaleIcon size={18} />,
                  title: 'Акции и промокоды',
                  subtitle: 'Скидки, подарки и комбо',
                  onClick: () => onNavigate({ kind: 'promos', fromProfile: true }),
                })}
                {renderRow({
                  key: 'review',
                  icon: <ChatRoundDotsIcon size={18} />,
                  title: 'Оставить отзыв',
                  subtitle: 'Оцените вкус и доставку',
                  onClick: onOpenReviewModal,
                })}

                {/* Theme switcher row (when both light and dark modes are allowed) */}
                {canToggleTheme && onToggleTheme && (
                  <button
                    type="button"
                    onClick={onToggleTheme}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors"
                    style={{ color: palette.heading }}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                        style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                      >
                        {isDark ? <MoonIcon size={18} /> : <Sun2Icon size={18} />}
                      </span>
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-semibold" style={{ color: palette.heading }}>
                          Тема оформления
                        </div>
                        <div className="text-[11.5px]" style={{ color: palette.muted }}>
                          {isDark ? 'Тёмная тема' : 'Светлая тема'}
                        </div>
                      </div>
                    </div>
                    <span
                      className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors"
                      style={{ backgroundColor: isDark ? palette.accent : palette.border }}
                    >
                      <span
                        className="h-5 w-5 rounded-full bg-white shadow-xs transition-transform"
                        style={{ transform: isDark ? 'translateX(20px)' : 'translateX(0px)' }}
                      />
                    </span>
                  </button>
                )}

                {canInstallPwa &&
                  renderRow({
                    key: 'pwa',
                    icon: <DownloadMinimalisticIcon size={18} />,
                    title: 'Установить приложение',
                    subtitle: 'Быстрый запуск с рабочего стола или экрана телефона',
                    trailing: <CupStarIcon size={16} style={{ color: palette.accent }} />,
                    onClick: onInstallPwa,
                    accentIcon: true,
                  })}
              </div>
            </div>

            {/* GROUP 3: Mobile Info & Legal Links (so mobile has clean access even with compact/hidden footer) */}
            {publishedPages.length > 0 && (
              <div className="space-y-1.5 md:hidden">
                <div className="px-1 text-[11px] font-bold uppercase tracking-wider" style={{ color: palette.muted }}>
                  Информация и документы
                </div>
                <div
                  className="divide-y overflow-hidden"
                  style={{
                    backgroundColor: palette.surface,
                    border: `1px solid ${palette.border}`,
                    borderRadius: `${cardRadius}px`,
                    borderColor: palette.border,
                  }}
                >
                  {publishedPages.map((pg) =>
                    renderRow({
                      key: pg.id,
                      icon: <DocumentTextIcon size={17} />,
                      title: pg.title,
                      onClick: () => onNavigate({ kind: 'page', slug: pg.slug, fromProfile: true }),
                    }),
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="mx-auto max-w-[980px] px-3.5 pb-8 pt-4 sm:px-6 sm:pt-6 md:pb-16 lg:px-8">
      {nativeContent}
    </div>
  );
}

export { HistoryLoyaltyPage as StorefrontProfileView };
