import React, { useRef, useState } from 'react';
import { apiRequest } from '../../api/client';
import type {
  BonusProgramConfig,
  GuestOrderSummary,
  GuestProfileSnapshot,
  OrderStatus,
  ContentPage,
} from '../../types/domain';
import type { PlacedOrderReceipt, StorefrontPalette, StorefrontViewRoute } from './storefrontTypes';
import { formatRub } from './storefrontTheme';
import {
  AltArrowLeftIcon,
  AltArrowRightIcon,
  Bag4Icon,
  ChatRoundDotsIcon,
  CupStarIcon,
  DocumentTextIcon,
  DownloadMinimalisticIcon,
  GiftIcon,
  HeartIcon,
  HistoryIcon,
  Login2Icon,
  Logout2Icon,
  MapPointWaveIcon,
  MedalRibbonStarIcon,
  MoonIcon,
  RefreshCircleIcon,
  RestartIcon,
  ShieldCheckIcon,
  StarShineIcon,
  Sun2Icon,
  TicketSaleIcon,
  UserCircleIcon,
} from '../icons/SolarIcons';

interface HistoryLoyaltyPageProps {
  brandName: string;
  palette: StorefrontPalette;
  guestProfile: GuestProfileSnapshot | null;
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
  onRepeatOrder: (order: GuestOrderSummary) => void;
  onSelectSavedAddress: (address: string) => void;
  onOpenCart: () => void;
}

type ProfileSectionKey = 'overview' | 'orders' | 'bonuses' | 'addresses';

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
  onRepeatOrder,
  onSelectSavedAddress,
  onOpenCart,
}: HistoryLoyaltyPageProps) {
  const [phone, setPhone] = useState(initialPhone);
  const [name, setName] = useState(initialName);
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [code, setCode] = useState('');
  const [demoCode, setDemoCode] = useState<string | null>(null);
  const [formattedPhone, setFormattedPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [section, setSection] = useState<ProfileSectionKey>('overview');
  const [refreshing, setRefreshing] = useState(false);
  const [showAuthForm, setShowAuthForm] = useState(false);
  const phoneInputRef = useRef<HTMLInputElement | null>(null);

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
        demoCode?: string;
      }>('/api/public/guest/request-code', {
        method: 'POST',
        body: JSON.stringify({ phone }),
      });
      setFormattedPhone(res.formattedPhone);
      setDemoCode(res.demoCode ?? null);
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
      setDemoCode(null);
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

  // Sub-views on mobile/desktop for Orders, Bonuses, Saved Addresses
  const renderSubView = () => {
    if (!guestProfile) return null;

    if (section === 'orders') {
      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold sm:text-lg" style={{ color: palette.heading }}>
              История заказов ({guestProfile.orders.length})
            </h2>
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
          </div>

          {guestProfile.orders.length === 0 ? (
            <div
              className="p-8 text-center text-xs sm:text-sm"
              style={{
                backgroundColor: palette.surface,
                border: `1px solid ${palette.border}`,
                borderRadius: `${cardRadius}px`,
                color: palette.muted,
              }}
            >
              У вас пока нет завершённых заказов. После первого заказа здесь появится история и повтор в один клик.
            </div>
          ) : (
            <div className="space-y-3">
              {guestProfile.orders.map((ord) => (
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
          )}
        </div>
      );
    }

    if (section === 'bonuses') {
      return (
        <div className="space-y-3">
          <h2 className="text-base font-bold sm:text-lg" style={{ color: palette.heading }}>
            Бонусные операции ({guestProfile.transactions.length})
          </h2>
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

    if (section === 'addresses') {
      return (
        <div className="space-y-3">
          <h2 className="text-base font-bold sm:text-lg" style={{ color: palette.heading }}>
            Сохранённые адреса ({guestProfile.customer.savedAddresses.length})
          </h2>
          {guestProfile.customer.savedAddresses.length === 0 ? (
            <div
              className="p-8 text-center text-xs sm:text-sm"
              style={{
                backgroundColor: palette.surface,
                border: `1px solid ${palette.border}`,
                borderRadius: `${cardRadius}px`,
                color: palette.muted,
              }}
            >
              После первого заказа с доставкой ваш адрес сохранится здесь для быстрого выбора.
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
              {guestProfile.customer.savedAddresses.map((addr) => (
                <button
                  key={addr}
                  type="button"
                  onClick={() => {
                    onSelectSavedAddress(addr);
                    onOpenCart();
                  }}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-opacity active:opacity-80"
                  style={{ borderColor: palette.border }}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                      style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                    >
                      <MapPointWaveIcon size={16} />
                    </span>
                    <span className="truncate text-[13px] font-medium" style={{ color: palette.heading }}>
                      {addr}
                    </span>
                  </div>
                  <span className="shrink-0 text-[11.5px] font-semibold" style={{ color: palette.accent }}>
                    Выбрать
                  </span>
                </button>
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

  return (
    <div className="mx-auto max-w-[980px] space-y-4 px-3.5 pb-16 pt-4 sm:space-y-6 sm:px-6 sm:pt-6 lg:px-8">
      {/* Mobile Sub-view Back Header */}
      {guestProfile && section !== 'overview' && (
        <div className="lg:hidden">
          <button
            type="button"
            onClick={() => setSection('overview')}
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold"
            style={{
              backgroundColor: palette.surface,
              border: `1px solid ${palette.border}`,
              color: palette.heading,
            }}
          >
            <AltArrowLeftIcon size={15} />
            Назад в профиль
          </button>
          <div className="mt-3">{renderSubView()}</div>
        </div>
      )}

      {/* Main Profile View (always visible on Desktop; visible on Mobile when section === 'overview') */}
      <div className={guestProfile && section !== 'overview' ? 'hidden lg:block' : 'block'}>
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

        {/* Active session receipt banner */}
        {lastReceipt && (
          <div
            className="mt-3 flex flex-wrap items-center justify-between gap-3 p-4"
            style={{
              backgroundColor: palette.surface,
              border: `1px solid ${palette.accent}`,
              borderRadius: `${cardRadius}px`,
            }}
          >
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: palette.accent }}>
                Активный заказ
              </div>
              <div className="mt-0.5 text-[15px] font-bold" style={{ color: palette.heading }}>
                {lastReceipt.orderNumber} · {formatRub(lastReceipt.total)}
              </div>
              <div className="text-[11.5px]" style={{ color: palette.muted }}>
                {ORDER_STATUS_LABELS[lastReceipt.status]}
                {lastReceipt.preorderSlot ? ` · ${lastReceipt.preorderSlot}` : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenCart}
              className="h-9 rounded-full px-4 text-xs font-semibold"
              style={{ backgroundColor: palette.accent, color: palette.accentText }}
            >
              Статус заказа
            </button>
          </div>
        )}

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
                  Введите 6-значный код для <strong style={{ color: palette.heading }}>{formattedPhone || phone}</strong>
                </div>

                {demoCode && (
                  <div
                    className="flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs"
                    style={{ backgroundColor: palette.accentSoft, border: `1px solid ${palette.accent}` }}
                  >
                    <span className="flex items-center gap-2 font-medium" style={{ color: palette.heading }}>
                      <ShieldCheckIcon size={16} style={{ color: palette.accent }} />
                      Тестовый код: <strong className="font-mono-tabular text-sm">{demoCode}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setCode(demoCode)}
                      className="rounded-full px-3 py-1 text-[11px] font-semibold"
                      style={{ backgroundColor: palette.accent, color: palette.accentText }}
                    >
                      Вставить
                    </button>
                  </div>
                )}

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
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
          {/* Left column: Loyalty Card + Native iOS-style grouped lists */}
          <div className={guestProfile ? 'space-y-4 lg:col-span-5' : 'space-y-4 lg:col-span-12'}>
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
                  </div>
                  <div className="rounded-2xl bg-white/15 px-3 py-2 text-right">
                    <div className="tabular-nums text-base font-bold">{guestProfile.customer.ordersCount}</div>
                    <div className="text-[10px] opacity-85">заказов</div>
                  </div>
                </div>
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
                    title: 'Мои заказы',
                    subtitle: guestProfile.orders.length
                      ? `Последний: ${guestProfile.orders[0].orderNumber}`
                      : 'Повторяйте любимые заказы в 1 клик',
                    trailing: (
                      <span
                        className="font-mono-tabular rounded-full px-2 py-0.5 text-[11px] font-bold"
                        style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
                      >
                        {guestProfile.orders.length}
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
                    key: 'addresses',
                    icon: <MapPointWaveIcon size={18} />,
                    title: 'Адреса доставки',
                    subtitle: guestProfile.customer.savedAddresses[0] || 'Сохраняются после заказа',
                    trailing: (
                      <span
                        className="font-mono-tabular rounded-full px-2 py-0.5 text-[11px] font-bold"
                        style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
                      >
                        {guestProfile.customer.savedAddresses.length}
                      </span>
                    ),
                    onClick: () => setSection('addresses'),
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
                {renderRow({
                  key: 'promos',
                  icon: <TicketSaleIcon size={18} />,
                  title: 'Акции и промокоды',
                  subtitle: 'Скидки, подарки и комбо',
                  onClick: () => onNavigate({ kind: 'promos' }),
                })}
                {renderRow({
                  key: 'favorites',
                  icon: <HeartIcon size={18} />,
                  title: 'Избранное',
                  subtitle: favoritesCount > 0 ? `Сохранено блюд: ${favoritesCount}` : 'Ваши любимые блюда',
                  trailing:
                    favoritesCount > 0 ? (
                      <span
                        className="font-mono-tabular rounded-full px-2 py-0.5 text-[11px] font-bold"
                        style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                      >
                        {favoritesCount}
                      </span>
                    ) : undefined,
                  onClick: () => onNavigate({ kind: 'favorites' }),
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
                    subtitle: 'Быстрый запуск с экрана телефона',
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
                      onClick: () => onNavigate({ kind: 'page', slug: pg.slug }),
                    }),
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Right column on Desktop when signed in: live detail pane (Orders / Bonuses / Addresses) */}
          {guestProfile && (
            <div className="hidden space-y-4 lg:col-span-7 lg:block">
              {/* Desktop quick tab bar */}
              <div
                className="inline-flex rounded-full p-1"
                style={{ backgroundColor: palette.surfaceMuted, border: `1px solid ${palette.border}` }}
              >
                {(
                  [
                    { key: 'orders', label: `Заказы (${guestProfile.orders.length})` },
                    { key: 'bonuses', label: `Бонусы (${guestProfile.transactions.length})` },
                    { key: 'addresses', label: `Адреса (${guestProfile.customer.savedAddresses.length})` },
                  ] as const
                ).map((tab) => {
                  const active = (section === 'overview' ? 'orders' : section) === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setSection(tab.key)}
                      className="rounded-full px-4 py-1.5 text-xs font-semibold transition-all"
                      style={{
                        backgroundColor: active ? palette.surface : 'transparent',
                        color: active ? palette.accent : palette.muted,
                      }}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* Render chosen tab (defaults to orders on desktop) */}
              {(() => {
                const desktopTab = section === 'overview' ? 'orders' : section;
                if (desktopTab === 'orders') {
                  return guestProfile.orders.length === 0 ? (
                    <div
                      className="p-10 text-center text-sm"
                      style={{
                        backgroundColor: palette.surface,
                        border: `1px solid ${palette.border}`,
                        borderRadius: `${cardRadius}px`,
                        color: palette.muted,
                      }}
                    >
                      У вас пока нет завершённых заказов. После первого заказа здесь появится история и повтор в 1 клик.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-2">
                      {guestProfile.orders.map((ord) => (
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
                            <div className="mt-1 text-xs" style={{ color: palette.muted }}>
                              {ord.branchName} · {ord.createdAt}
                            </div>
                            <div className="mt-2.5 text-xs leading-relaxed" style={{ color: palette.text }}>
                              {ord.items.map((i) => `${i.quantity}× ${i.productName}`).join(', ')}
                            </div>
                          </div>
                          <div
                            className="flex items-center justify-between border-t pt-3"
                            style={{ borderColor: palette.border }}
                          >
                            <span className="tabular-nums text-base font-bold" style={{ color: palette.priceText }}>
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
                  );
                }
                return renderSubView();
              })()}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export { HistoryLoyaltyPage as StorefrontProfileView };
