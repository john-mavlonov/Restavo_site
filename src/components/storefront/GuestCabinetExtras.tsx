import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiV1 } from '../../api/client';
import type {
  CabinetNotificationRecord,
  CustomerAddressRecord,
  GuestProfileSnapshot,
  GuestReferralSummary,
  MarketingCampaignChannel,
} from '../../types/domain';
import type { StorefrontPalette } from './storefrontTypes';
import {
  CheckCircleIcon,
  CopyIcon,
  GiftIcon,
  MapPointWaveIcon,
  RefreshCircleIcon,
  ShieldCheckIcon,
  TicketSaleIcon,
} from '../icons/SolarIcons';

function formatAddressLine(addr: CustomerAddressRecord): string {
  const parts = [addr.address];
  if (addr.apartment) parts.push(`кв. ${addr.apartment}`);
  if (addr.entrance) parts.push(`под. ${addr.entrance}`);
  if (addr.floor) parts.push(`эт. ${addr.floor}`);
  if (addr.intercom) parts.push(`дом. ${addr.intercom}`);
  return parts.filter(Boolean).join(', ');
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

// =========================================================================
// 1. GUEST CABINET INBOX (ARC-116)
// =========================================================================

export function GuestInboxSection({
  palette,
  cardRadius,
  guestToken,
  onApplyPromoCode,
  onUnreadChange,
}: {
  palette: StorefrontPalette;
  cardRadius: number;
  guestToken: string;
  onApplyPromoCode?: (code: string) => void;
  onUnreadChange?: (count: number) => void;
}) {
  const [items, setItems] = useState<CabinetNotificationRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadInbox = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiV1.getGuestInbox(guestToken, 40);
      setItems(res.notifications);
      setUnreadCount(res.unreadCount);
      onUnreadChange?.(res.unreadCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить уведомления.');
    } finally {
      setLoading(false);
    }
  }, [guestToken, onUnreadChange]);

  useEffect(() => {
    void loadInbox();
  }, [loadInbox]);

  const handleMarkRead = async (id: string) => {
    setBusyId(id);
    try {
      const res = await apiV1.markGuestInboxRead(id, guestToken);
      setItems((prev) =>
        prev.map((n) => (n.id === id ? { ...n, readAt: n.readAt ?? new Date().toISOString() } : n)),
      );
      setUnreadCount(res.unreadCount);
      onUnreadChange?.(res.unreadCount);
    } catch {
      // ignore
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAllRead = async () => {
    setBusyId('__all__');
    try {
      await apiV1.markAllGuestInboxRead(guestToken);
      const nowIso = new Date().toISOString();
      setItems((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? nowIso })));
      setUnreadCount(0);
      onUnreadChange?.(0);
    } catch {
      // ignore
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold sm:text-lg" style={{ color: palette.heading }}>
            Входящие уведомления
          </h2>
          <p className="text-xs" style={{ color: palette.muted }}>
            Персональные промокоды, бонусные начисления и новости заказов
          </p>
        </div>
        <div className="flex items-center gap-2">
          {unreadCount > 0 && (
            <button
              type="button"
              disabled={busyId === '__all__'}
              onClick={() => void handleMarkAllRead()}
              className="h-8 cursor-pointer whitespace-nowrap shrink-0 rounded-xl px-3 text-xs font-semibold transition-opacity hover:opacity-85 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2"
              style={{
                backgroundColor: palette.accentSoft,
                color: palette.accent,
              }}
            >
              Прочитать все ({unreadCount})
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadInbox()}
            disabled={loading}
            aria-label="Обновить уведомления"
            className="inline-flex h-8 cursor-pointer items-center gap-1 whitespace-nowrap shrink-0 rounded-xl px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2"
            style={{
              backgroundColor: palette.surface,
              border: `1px solid ${palette.border}`,
              color: palette.heading,
            }}
          >
            <RefreshCircleIcon size={14} className={loading ? 'animate-spin' : ''} />
            Обновить
          </button>
        </div>
      </div>

      {error && (
        <div
          className="rounded-xl px-3.5 py-2.5 text-xs font-medium"
          style={{ backgroundColor: 'rgba(220,38,38,0.1)', color: palette.danger }}
        >
          {error}
        </div>
      )}

      {loading ? (
        <div className="space-y-2.5">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="h-20 animate-pulse"
              style={{
                backgroundColor: palette.surface,
                border: `1px solid ${palette.border}`,
                borderRadius: `${cardRadius}px`,
              }}
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div
          className="p-8 text-center text-xs sm:text-sm"
          style={{
            backgroundColor: palette.surface,
            border: `1px solid ${palette.border}`,
            borderRadius: `${cardRadius}px`,
            color: palette.muted,
          }}
        >
          У вас пока нет входящих уведомлений. Здесь появятся персональные подарки, промокоды и реферальные бонусы.
        </div>
      ) : (
        <div className="space-y-2.5">
          {items.map((n) => {
            const isUnread = !n.readAt;
            return (
              <div
                key={n.id}
                className="p-4 transition-colors"
                style={{
                  backgroundColor: palette.surface,
                  border: `1px solid ${isUnread ? palette.accent : palette.border}`,
                  borderRadius: `${cardRadius}px`,
                }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold" style={{ color: palette.heading }}>
                        {n.title}
                      </span>
                      <span className="text-[11px]" style={{ color: palette.muted }}>
                        {n.category === 'operational' ? 'Заказ' : 'Предложение'} · {n.createdAt}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed" style={{ color: palette.text }}>
                      {n.body}
                    </p>
                  </div>
                  {isUnread && (
                    <button
                      type="button"
                      disabled={busyId === n.id}
                      onClick={() => void handleMarkRead(n.id)}
                      className="h-7 cursor-pointer whitespace-nowrap shrink-0 rounded-lg px-2.5 text-[11px] font-semibold transition-opacity hover:opacity-80 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2"
                      style={{
                        backgroundColor: palette.surfaceMuted,
                        color: palette.muted,
                      }}
                    >
                      Прочитано
                    </button>
                  )}
                </div>

                {n.promoCode && onApplyPromoCode && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-2.5" style={{ borderColor: palette.border }}>
                    <span className="font-mono-tabular text-xs font-bold" style={{ color: palette.accent }}>
                      Промокод: {n.promoCode}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (isUnread) void handleMarkRead(n.id);
                        onApplyPromoCode(n.promoCode!);
                      }}
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl px-3 text-xs font-semibold transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2"
                      style={{ backgroundColor: palette.accent, color: palette.accentText }}
                    >
                      <TicketSaleIcon size={14} />
                      Применить в корзине
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// =========================================================================
// 2. STRUCTURED GUEST ADDRESS BOOK (ARC-117)
// =========================================================================

const LABEL_PRESETS = ['Дом', 'Работа', 'Родители', 'Другое'] as const;

export function GuestAddressBookSection({
  palette,
  cardRadius,
  guestToken,
  legacyAddresses,
  onSelectSavedAddress,
  onOpenCart,
  onRefreshProfile,
}: {
  palette: StorefrontPalette;
  cardRadius: number;
  guestToken: string;
  legacyAddresses: string[];
  onSelectSavedAddress: (address: string) => void;
  onOpenCart: () => void;
  onRefreshProfile: () => Promise<void>;
}) {
  const [addresses, setAddresses] = useState<CustomerAddressRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [label, setLabel] = useState('Дом');
  const [address, setAddress] = useState('');
  const [apartment, setApartment] = useState('');
  const [entrance, setEntrance] = useState('');
  const [floor, setFloor] = useState('');
  const [intercom, setIntercom] = useState('');
  const [comment, setComment] = useState('');
  const [isDefault, setIsDefault] = useState(true);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAddresses = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiV1.listGuestAddresses(guestToken);
      setAddresses(res.addresses);
    } catch {
      setAddresses([]);
    } finally {
      setLoading(false);
    }
  }, [guestToken]);

  useEffect(() => {
    void loadAddresses();
  }, [loadAddresses]);

  const resetForm = () => {
    setEditingId(null);
    setLabel('Дом');
    setAddress('');
    setApartment('');
    setEntrance('');
    setFloor('');
    setIntercom('');
    setComment('');
    setIsDefault(addresses.length === 0);
    setError(null);
    setShowForm(false);
  };

  const openEdit = (item: CustomerAddressRecord) => {
    setEditingId(item.id);
    setLabel(item.label || 'Дом');
    setAddress(item.address);
    setApartment(item.apartment);
    setEntrance(item.entrance);
    setFloor(item.floor);
    setIntercom(item.intercom);
    setComment(item.comment);
    setIsDefault(item.isDefault);
    setError(null);
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (address.trim().length < 4) {
      setError('Укажите улицу и номер дома.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        label: label.trim() || 'Дом',
        address: address.trim(),
        apartment: apartment.trim(),
        entrance: entrance.trim(),
        floor: floor.trim(),
        intercom: intercom.trim(),
        comment: comment.trim(),
        isDefault,
      };
      const res = editingId
        ? await apiV1.updateGuestAddress(editingId, payload, guestToken)
        : await apiV1.createGuestAddress(payload, guestToken);
      setAddresses(res.addresses);
      resetForm();
      await onRefreshProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить адрес.');
    } finally {
      setSaving(false);
    }
  };

  const handleSetDefault = async (item: CustomerAddressRecord) => {
    try {
      const res = await apiV1.updateGuestAddress(item.id, { isDefault: true }, guestToken);
      setAddresses(res.addresses);
      await onRefreshProfile();
    } catch {
      // ignore
    }
  };

  const handleDelete = async (id: string) => {
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    try {
      const res = await apiV1.deleteGuestAddress(id, guestToken);
      setAddresses(res.addresses);
      setConfirmDeleteId(null);
      await onRefreshProfile();
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold sm:text-lg" style={{ color: palette.heading }}>
            Адресная книга ({addresses.length})
          </h2>
          <p className="text-xs" style={{ color: palette.muted }}>
            Сохраняйте детали подъезда и домофона для оформления за 10 секунд
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (showForm) {
              resetForm();
            } else {
              setEditingId(null);
              setIsDefault(addresses.length === 0);
              setShowForm(true);
            }
          }}
          className="h-9 cursor-pointer whitespace-nowrap shrink-0 rounded-xl px-3.5 text-xs font-semibold transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2"
          style={{
            backgroundColor: showForm ? palette.surfaceMuted : palette.accent,
            color: showForm ? palette.heading : palette.accentText,
          }}
        >
          {showForm ? 'Отмена' : '+ Добавить адрес'}
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="space-y-3 p-4"
          style={{
            backgroundColor: palette.surface,
            border: `1px solid ${palette.border}`,
            borderRadius: `${cardRadius}px`,
          }}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {LABEL_PRESETS.map((preset) => {
              const active = label === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setLabel(preset)}
                  className="h-8 cursor-pointer whitespace-nowrap shrink-0 rounded-lg px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2"
                  style={{
                    backgroundColor: active ? palette.accent : palette.surfaceMuted,
                    color: active ? palette.accentText : palette.heading,
                  }}
                >
                  {preset}
                </button>
              );
            })}
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold" style={{ color: palette.heading }}>
              Улица и дом
            </label>
            <input
              type="text"
              required
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="ул. Тверская, д. 12"
              className="h-10 w-full rounded-xl px-3 text-sm outline-none focus-visible:ring-2"
              style={{
                backgroundColor: palette.inputBg,
                border: `1px solid ${palette.border}`,
                color: palette.inputText,
              }}
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <input
              type="text"
              value={apartment}
              onChange={(e) => setApartment(e.target.value)}
              placeholder="Кв. / офис"
              className="h-9 rounded-xl px-3 text-xs outline-none focus-visible:ring-2"
              style={{
                backgroundColor: palette.inputBg,
                border: `1px solid ${palette.border}`,
                color: palette.inputText,
              }}
            />
            <input
              type="text"
              value={entrance}
              onChange={(e) => setEntrance(e.target.value)}
              placeholder="Подъезд"
              className="h-9 rounded-xl px-3 text-xs outline-none focus-visible:ring-2"
              style={{
                backgroundColor: palette.inputBg,
                border: `1px solid ${palette.border}`,
                color: palette.inputText,
              }}
            />
            <input
              type="text"
              value={floor}
              onChange={(e) => setFloor(e.target.value)}
              placeholder="Этаж"
              className="h-9 rounded-xl px-3 text-xs outline-none focus-visible:ring-2"
              style={{
                backgroundColor: palette.inputBg,
                border: `1px solid ${palette.border}`,
                color: palette.inputText,
              }}
            />
            <input
              type="text"
              value={intercom}
              onChange={(e) => setIntercom(e.target.value)}
              placeholder="Домофон"
              className="h-9 rounded-xl px-3 text-xs outline-none focus-visible:ring-2"
              style={{
                backgroundColor: palette.inputBg,
                border: `1px solid ${palette.border}`,
                color: palette.inputText,
              }}
            />
          </div>

          <input
            type="text"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Комментарий курьеру (например, шлагбаум во дворе)"
            className="h-9 w-full rounded-xl px-3 text-xs outline-none focus-visible:ring-2"
            style={{
              backgroundColor: palette.inputBg,
              border: `1px solid ${palette.border}`,
              color: palette.inputText,
            }}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              role="switch"
              aria-checked={isDefault}
              onClick={() => setIsDefault((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium focus-visible:outline-none focus-visible:ring-2"
              style={{ color: palette.heading }}
            >
              <span
                className="relative inline-flex h-5 w-9 items-center rounded-full p-0.5 transition-colors"
                style={{ backgroundColor: isDefault ? palette.accent : palette.border }}
              >
                <span
                  className="h-4 w-4 rounded-full shadow-xs transition-transform"
                  style={{
                    backgroundColor: palette.surface,
                    transform: isDefault ? 'translateX(16px)' : 'translateX(0px)',
                  }}
                />
              </span>
              Основной адрес доставки
            </button>

            <button
              type="submit"
              disabled={saving}
              className="h-9 cursor-pointer whitespace-nowrap shrink-0 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2"
              style={{ backgroundColor: palette.accent, color: palette.accentText }}
            >
              {saving ? 'Сохраняем…' : editingId ? 'Сохранить изменения' : 'Сохранить адрес'}
            </button>
          </div>

          {error && (
            <div
              className="rounded-xl px-3 py-2 text-xs font-medium"
              style={{ backgroundColor: 'rgba(220,38,38,0.1)', color: palette.danger }}
            >
              {error}
            </div>
          )}
        </form>
      )}

      {loading ? (
        <div className="space-y-2">
          {[0, 1].map((idx) => (
            <div
              key={idx}
              className="h-20 animate-pulse"
              style={{
                backgroundColor: palette.surface,
                border: `1px solid ${palette.border}`,
                borderRadius: `${cardRadius}px`,
              }}
            />
          ))}
        </div>
      ) : addresses.length === 0 ? (
        <div className="space-y-2.5">
          <div
            className="p-6 text-center text-xs sm:text-sm"
            style={{
              backgroundColor: palette.surface,
              border: `1px solid ${palette.border}`,
              borderRadius: `${cardRadius}px`,
              color: palette.muted,
            }}
          >
            Адресная книга пуста. Добавьте домашний или рабочий адрес, чтобы подставлять его в заказ в 1 клик.
          </div>
          {legacyAddresses.length > 0 && (
            <div
              className="divide-y overflow-hidden"
              style={{
                backgroundColor: palette.surface,
                border: `1px solid ${palette.border}`,
                borderRadius: `${cardRadius}px`,
                borderColor: palette.border,
              }}
            >
              {legacyAddresses.map((addr) => (
                <button
                  key={addr}
                  type="button"
                  onClick={() => {
                    onSelectSavedAddress(addr);
                    onOpenCart();
                  }}
                  className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left"
                >
                  <span className="truncate text-xs font-medium" style={{ color: palette.heading }}>
                    {addr}
                  </span>
                  <span className="whitespace-nowrap shrink-0 text-xs font-semibold" style={{ color: palette.accent }}>
                    Выбрать
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {addresses.map((item) => {
            const formatted = formatAddressLine(item);
            return (
              <div
                key={item.id}
                className="p-4 space-y-2.5"
                style={{
                  backgroundColor: palette.surface,
                  border: `1px solid ${item.isDefault ? palette.accent : palette.border}`,
                  borderRadius: `${cardRadius}px`,
                }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span
                      className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                      style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                    >
                      <MapPointWaveIcon size={16} />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-bold" style={{ color: palette.heading }}>
                          {item.label}
                        </span>
                        {item.isDefault && (
                          <span className="font-semibold" style={{ color: palette.accent }}>
                            · Основной
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-sm font-medium" style={{ color: palette.heading }}>
                        {formatted}
                      </div>
                      {item.comment && (
                        <div className="mt-0.5 text-xs" style={{ color: palette.muted }}>
                          {item.comment}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5" style={{ borderColor: palette.border }}>
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    {!item.isDefault && (
                      <button
                        type="button"
                        onClick={() => void handleSetDefault(item)}
                        className="cursor-pointer whitespace-nowrap font-medium hover:underline focus-visible:outline-none focus-visible:ring-2"
                        style={{ color: palette.muted }}
                      >
                        Сделать основным
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openEdit(item)}
                      className="cursor-pointer whitespace-nowrap font-medium hover:underline focus-visible:outline-none focus-visible:ring-2"
                      style={{ color: palette.heading }}
                    >
                      Изменить
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(item.id)}
                      className="cursor-pointer whitespace-nowrap font-semibold hover:underline focus-visible:outline-none focus-visible:ring-2"
                      style={{ color: palette.danger }}
                    >
                      {confirmDeleteId === item.id ? 'Подтвердить удаление' : 'Удалить'}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      onSelectSavedAddress(formatted);
                      onOpenCart();
                    }}
                    className="h-8 cursor-pointer whitespace-nowrap shrink-0 rounded-xl px-3.5 text-xs font-semibold transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2"
                    style={{ backgroundColor: palette.accent, color: palette.accentText }}
                  >
                    Выбрать для заказа
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// =========================================================================
// 3. GUEST PROFILE, BIRTHDAY (ANTI-REUSE), MARKETING CONSENTS & WEB PUSH (ARC-116)
// =========================================================================

const CHANNEL_CONSENT_OPTIONS: { key: MarketingCampaignChannel; label: string; hint: string }[] = [
  { key: 'cabinet_inbox', label: 'Входящие в кабинете', hint: 'Персональные акции и купоны' },
  { key: 'email_smtp', label: 'Email-рассылки', hint: 'Дайджесты и подарки ко дню рождения' },
  { key: 'telegram_bot', label: 'Telegram', hint: 'Статусы и быстрые акции в боте' },
  { key: 'sms_ru', label: 'SMS-уведомления', hint: 'Важные предложения по телефону' },
  { key: 'web_push', label: 'Web Push в браузере', hint: 'Мгновенные уведомления без SMS' },
];

export function GuestProfileSettingsSection({
  palette,
  cardRadius,
  guestProfile,
  guestToken,
  onRefreshProfile,
}: {
  palette: StorefrontPalette;
  cardRadius: number;
  guestProfile: GuestProfileSnapshot;
  guestToken: string;
  onRefreshProfile: () => Promise<void>;
}) {
  const [name, setName] = useState(guestProfile.customer.name);
  const [email, setEmail] = useState(guestProfile.customer.email ?? '');
  const [birthday, setBirthday] = useState(guestProfile.customer.birthday ?? '');
  const [optIn, setOptIn] = useState(guestProfile.customer.marketingOptIn ?? true);
  const [channels, setChannels] = useState<Record<string, boolean>>(() => ({
    cabinet_inbox: true,
    email_smtp: true,
    telegram_bot: true,
    sms_ru: true,
    web_push: true,
    ...(guestProfile.customer.marketingChannels ?? {}),
  }));

  const [savingProfile, setSavingProfile] = useState(false);
  const [savingBirthday, setSavingBirthday] = useState(false);
  const [savingConsent, setSavingConsent] = useState(false);
  const [pushSupported, setPushSupported] = useState(false);
  const [pushVapidEnabled, setPushVapidEnabled] = useState(false);
  const [pushVapidKey, setPushVapidKey] = useState('');
  const [pushBusy, setPushBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setName(guestProfile.customer.name);
    setEmail(guestProfile.customer.email ?? '');
    setBirthday(guestProfile.customer.birthday ?? '');
    setOptIn(guestProfile.customer.marketingOptIn ?? true);
    setChannels({
      cabinet_inbox: true,
      email_smtp: true,
      telegram_bot: true,
      sms_ru: true,
      web_push: true,
      ...(guestProfile.customer.marketingChannels ?? {}),
    });
  }, [guestProfile.customer]);

  useEffect(() => {
    const supported =
      typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window;
    setPushSupported(supported);
    if (!supported) return;
    apiV1
      .getPublicVapidKey()
      .then((res) => {
        setPushVapidEnabled(res.enabled);
        setPushVapidKey(res.publicKey);
      })
      .catch(() => {
        setPushVapidEnabled(false);
      });
  }, []);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setStatusMessage(null);
    try {
      await apiV1.updateGuestProfile({ name: name.trim(), email: email.trim() }, guestToken);
      await onRefreshProfile();
      setStatusMessage({ kind: 'ok', text: 'Контактные данные сохранены.' });
    } catch (err) {
      setStatusMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Не удалось обновить профиль.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveBirthday = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!birthday) return;
    setSavingBirthday(true);
    setStatusMessage(null);
    try {
      await apiV1.updateGuestBirthday(birthday, guestToken);
      await onRefreshProfile();
      setStatusMessage({ kind: 'ok', text: 'Дата рождения сохранена — подарки активируются автоматически.' });
    } catch (err) {
      setStatusMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Не удалось обновить дату рождения.',
      });
    } finally {
      setSavingBirthday(false);
    }
  };

  const handleSaveConsent = async (nextOptIn: boolean, nextChannels: Record<string, boolean>) => {
    setSavingConsent(true);
    setStatusMessage(null);
    try {
      await apiV1.updateGuestMarketingConsent(
        { marketingOptIn: nextOptIn, marketingChannels: nextChannels },
        guestToken,
      );
      await onRefreshProfile();
      setStatusMessage({ kind: 'ok', text: 'Настройки уведомлений обновлены.' });
    } catch (err) {
      setStatusMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Не удалось обновить согласия.',
      });
    } finally {
      setSavingConsent(false);
    }
  };

  const handleSubscribeWebPush = async () => {
    if (!pushSupported || !pushVapidEnabled || !pushVapidKey) return;
    setPushBusy(true);
    setStatusMessage(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setStatusMessage({ kind: 'err', text: 'Разрешите уведомления в настройках браузера.' });
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(pushVapidKey),
      });
      const json = sub.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        throw new Error('Браузер не вернул ключи Web Push подписки.');
      }
      await apiV1.subscribeWebPush(
        {
          endpoint: json.endpoint,
          keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
          phone: guestProfile.customer.phone,
        },
        guestToken,
      );
      setStatusMessage({ kind: 'ok', text: 'Push-уведомления в браузере подключены.' });
    } catch (err) {
      setStatusMessage({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Не удалось подключить Web Push.',
      });
    } finally {
      setPushBusy(false);
    }
  };

  const lockedUntil = guestProfile.customer.birthDateLockedUntil;
  const isBirthdayLocked = Boolean(lockedUntil && new Date(lockedUntil).getTime() > Date.now());

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-bold sm:text-lg" style={{ color: palette.heading }}>
          Профиль и уведомления
        </h2>
        <p className="text-xs" style={{ color: palette.muted }}>
          Контактные данные, дата рождения для подарков и управление каналами связи
        </p>
      </div>

      {statusMessage && (
        <div
          className="rounded-xl px-3.5 py-2.5 text-xs font-medium"
          style={{
            backgroundColor:
              statusMessage.kind === 'ok' ? 'rgba(5,150,105,0.12)' : 'rgba(220,38,38,0.1)',
            color: statusMessage.kind === 'ok' ? palette.success : palette.danger,
          }}
        >
          {statusMessage.text}
        </div>
      )}

      {/* Profile Form */}
      <form
        onSubmit={handleSaveProfile}
        className="space-y-3 p-4"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="text-sm font-bold" style={{ color: palette.heading }}>
          Личные данные
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold" style={{ color: palette.heading }}>
              Имя
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-10 w-full rounded-xl px-3 text-sm outline-none focus-visible:ring-2"
              style={{
                backgroundColor: palette.inputBg,
                border: `1px solid ${palette.border}`,
                color: palette.inputText,
              }}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold" style={{ color: palette.heading }}>
              Email (для чеков и акций)
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="guest@example.com"
              className="h-10 w-full rounded-xl px-3 text-sm outline-none focus-visible:ring-2"
              style={{
                backgroundColor: palette.inputBg,
                border: `1px solid ${palette.border}`,
                color: palette.inputText,
              }}
            />
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingProfile}
            className="h-9 cursor-pointer whitespace-nowrap shrink-0 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2"
            style={{ backgroundColor: palette.accent, color: palette.accentText }}
          >
            {savingProfile ? 'Сохраняем…' : 'Сохранить данные'}
          </button>
        </div>
      </form>

      {/* Birthday Form with Anti-Reuse */}
      <form
        onSubmit={handleSaveBirthday}
        className="space-y-3 p-4"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-sm font-bold" style={{ color: palette.heading }}>
              Дата рождения
            </div>
            <div className="text-xs" style={{ color: palette.muted }}>
              Начисляем праздничный подарок и персональную скидку ко дню рождения
            </div>
          </div>
          <GiftIcon size={20} style={{ color: palette.accent }} />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="date"
            value={birthday}
            disabled={isBirthdayLocked}
            onChange={(e) => setBirthday(e.target.value)}
            className="font-mono-tabular h-10 flex-1 min-w-[180px] rounded-xl px-3 text-sm outline-none disabled:opacity-60 focus-visible:ring-2"
            style={{
              backgroundColor: palette.inputBg,
              border: `1px solid ${palette.border}`,
              color: palette.inputText,
            }}
          />
          <button
            type="submit"
            disabled={savingBirthday || !birthday || isBirthdayLocked}
            className="h-10 cursor-pointer whitespace-nowrap shrink-0 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2"
            style={{ backgroundColor: palette.accent, color: palette.accentText }}
          >
            {savingBirthday ? 'Сохраняем…' : 'Сохранить дату'}
          </button>
        </div>

        {isBirthdayLocked && lockedUntil && (
          <div className="text-[11px]" style={{ color: palette.muted }}>
            Дата рождения зафиксирована после получения праздничного предложения до{' '}
            <strong className="font-mono-tabular" style={{ color: palette.heading }}>
              {new Date(lockedUntil).toLocaleDateString('ru-RU')}
            </strong>
            .
          </div>
        )}
      </form>

      {/* Marketing Consent & Channels */}
      <div
        className="space-y-3 p-4"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-sm font-bold" style={{ color: palette.heading }}>
              Персональные предложения и рассылки
            </div>
            <div className="text-xs" style={{ color: palette.muted }}>
              Вы всегда можете отключить маркетинговые сообщения в один клик
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={optIn}
            aria-label="Персональные предложения и рассылки"
            disabled={savingConsent}
            onClick={() => {
              const next = !optIn;
              setOptIn(next);
              void handleSaveConsent(next, channels);
            }}
            className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2"
            style={{ backgroundColor: optIn ? palette.accent : palette.border }}
          >
            <span
              className="h-5 w-5 rounded-full shadow-xs transition-transform"
              style={{
                backgroundColor: palette.surface,
                transform: optIn ? 'translateX(20px)' : 'translateX(0px)',
              }}
            />
          </button>
        </div>

        {optIn && (
          <div className="divide-y border-t pt-2" style={{ borderColor: palette.border }}>
            {CHANNEL_CONSENT_OPTIONS.map((ch) => {
              const enabled = channels[ch.key] !== false;
              return (
                <div
                  key={ch.key}
                  className="flex items-center justify-between gap-3 py-2.5"
                  style={{ borderColor: palette.border }}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold" style={{ color: palette.heading }}>
                      {ch.label}
                    </div>
                    <div className="text-[11px]" style={{ color: palette.muted }}>
                      {ch.hint}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    aria-label={`Канал уведомлений: ${ch.label}`}
                    disabled={savingConsent}
                    onClick={() => {
                      const next = { ...channels, [ch.key]: !enabled };
                      setChannels(next);
                      void handleSaveConsent(optIn, next);
                    }}
                    className="relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2"
                    style={{ backgroundColor: enabled ? palette.accent : palette.border }}
                  >
                    <span
                      className="h-4 w-4 rounded-full shadow-xs transition-transform"
                      style={{
                        backgroundColor: palette.surface,
                        transform: enabled ? 'translateX(16px)' : 'translateX(0px)',
                      }}
                    />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {pushSupported && pushVapidEnabled && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3" style={{ borderColor: palette.border }}>
            <div className="text-xs" style={{ color: palette.muted }}>
              Подключите браузерные Web Push-уведомления на этом устройстве
            </div>
            <button
              type="button"
              disabled={pushBusy}
              onClick={() => void handleSubscribeWebPush()}
              className="h-8 cursor-pointer whitespace-nowrap shrink-0 rounded-xl px-3 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2"
              style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
            >
              {pushBusy ? 'Подключаем…' : 'Включить Web Push'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// =========================================================================
// 4. GUEST REFERRAL PROGRAM ("ПРИГЛАСИ ДРУГА") (ARC-120)
// =========================================================================

export function GuestReferralSection({
  palette,
  cardRadius,
  guestToken,
  initialReferralCode,
  onRefreshProfile,
}: {
  palette: StorefrontPalette;
  cardRadius: number;
  guestToken: string;
  initialReferralCode?: string;
  onRefreshProfile: () => Promise<void>;
}) {
  const [summary, setSummary] = useState<GuestReferralSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [friendCode, setFriendCode] = useState(initialReferralCode ?? '');
  const [applying, setApplying] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'code' | 'link' | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const loadReferral = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiV1.getGuestReferral(guestToken);
      setSummary(res);
    } catch {
      setSummary(null);
    } finally {
      setLoading(false);
    }
  }, [guestToken]);

  useEffect(() => {
    void loadReferral();
  }, [loadReferral]);

  const appliedInitialRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (initialReferralCode && appliedInitialRef.current !== initialReferralCode) {
      appliedInitialRef.current = initialReferralCode;
      setFriendCode(initialReferralCode);
    }
  }, [initialReferralCode]);

  const handleCopy = async (kind: 'code' | 'link') => {
    if (!summary) return;
    const text =
      kind === 'code'
        ? summary.code
        : `${window.location.origin}${summary.sharePath}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(kind);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore
    }
  };

  const handleApplyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!friendCode.trim()) return;
    setApplying(true);
    setFeedback(null);
    try {
      const res = await apiV1.applyGuestReferral(friendCode.trim(), guestToken);
      setSummary(res.summary);
      setFriendCode('');
      await onRefreshProfile();
      setFeedback({
        kind: 'ok',
        text:
          res.refereeBonusGrantedNow > 0
            ? `Код принят! Начислено +${res.refereeBonusGrantedNow} Б на ваш бонусный счёт.`
            : `Код принят! Бонус +${res.redemption.refereeBonus} Б начислится после вашего первого заказа от ${res.summary.policy.minOrderTotal.toLocaleString('ru-RU')} ₽.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Не удалось применить реферальный код.',
      });
    } finally {
      setApplying(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-3">
        <div
          className="h-36 animate-pulse"
          style={{
            backgroundColor: palette.surface,
            border: `1px solid ${palette.border}`,
            borderRadius: `${cardRadius}px`,
          }}
        />
        <div
          className="h-24 animate-pulse"
          style={{
            backgroundColor: palette.surface,
            border: `1px solid ${palette.border}`,
            borderRadius: `${cardRadius}px`,
          }}
        />
      </div>
    );
  }

  if (!summary) {
    return (
      <div
        className="p-6 text-center text-xs"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
          color: palette.muted,
        }}
      >
        Не удалось загрузить данные реферальной программы.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-bold sm:text-lg" style={{ color: palette.heading }}>
          Пригласи друга — получите бонусы вместе
        </h2>
        <p className="text-xs" style={{ color: palette.muted }}>
          Другу +{summary.policy.refereeBonus} Б и вам +{summary.policy.referrerBonus} Б после первого заказа от{' '}
          {summary.policy.minOrderTotal.toLocaleString('ru-RU')} ₽
        </p>
      </div>

      {!summary.policy.enabled && (
        <div
          className="rounded-xl px-4 py-3 text-xs font-medium"
          style={{ backgroundColor: 'rgba(217,119,6,0.12)', color: palette.heading }}
        >
          Реферальная программа сейчас на паузе. Накопленные ранее бонусы сохраняются.
        </div>
      )}

      {/* Personal Code Card */}
      <div
        className="space-y-3 p-4 sm:p-5"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-medium" style={{ color: palette.muted }}>
              Ваш персональный код приглашения
            </div>
            <div className="font-mono-tabular mt-1 text-2xl font-extrabold tracking-wider" style={{ color: palette.accent }}>
              {summary.code}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopy('code')}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl px-3.5 text-xs font-semibold transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2"
              style={{
                backgroundColor: palette.surfaceMuted,
                border: `1px solid ${palette.border}`,
                color: palette.heading,
              }}
            >
              {copiedKey === 'code' ? <CheckCircleIcon size={14} /> : <CopyIcon size={14} />}
              {copiedKey === 'code' ? 'Скопировано' : 'Копировать код'}
            </button>
            <button
              type="button"
              onClick={() => void handleCopy('link')}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl px-3.5 text-xs font-semibold transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2"
              style={{ backgroundColor: palette.accent, color: palette.accentText }}
            >
              {copiedKey === 'link' ? 'Ссылка скопирована' : 'Поделиться ссылкой'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5 border-t pt-3 text-center" style={{ borderColor: palette.border }}>
          <div className="rounded-xl p-2.5" style={{ backgroundColor: palette.surfaceMuted }}>
            <div className="font-mono-tabular text-base font-bold" style={{ color: palette.heading }}>
              {summary.invitedCount}
            </div>
            <div className="text-[11px]" style={{ color: palette.muted }}>
              Приглашено
            </div>
          </div>
          <div className="rounded-xl p-2.5" style={{ backgroundColor: palette.surfaceMuted }}>
            <div className="font-mono-tabular text-base font-bold" style={{ color: palette.heading }}>
              {summary.rewardedCount}
            </div>
            <div className="text-[11px]" style={{ color: palette.muted }}>
              Оформили заказ
            </div>
          </div>
          <div className="rounded-xl p-2.5" style={{ backgroundColor: palette.surfaceMuted }}>
            <div className="font-mono-tabular text-base font-bold" style={{ color: palette.accent }}>
              +{summary.totalEarnedBonus.toLocaleString('ru-RU')} Б
            </div>
            <div className="text-[11px]" style={{ color: palette.muted }}>
              Заработано
            </div>
          </div>
        </div>
      </div>

      {/* Apply Friend Code */}
      <div
        className="space-y-3 p-4"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="flex items-center gap-2 text-sm font-bold" style={{ color: palette.heading }}>
          <ShieldCheckIcon size={17} style={{ color: palette.accent }} />
          Вас пригласил друг?
        </div>

        {summary.myAppliedReferral ? (
          <div className="text-xs leading-relaxed" style={{ color: palette.text }}>
            Вы активировали код{' '}
            <strong className="font-mono-tabular" style={{ color: palette.accent }}>
              {summary.myAppliedReferral.code}
            </strong>{' '}
            ({summary.myAppliedReferral.status === 'rewarded' ? 'бонусы начислены' : 'ожидает первый заказ'}).
          </div>
        ) : (
          <form onSubmit={handleApplyCode} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={friendCode}
              onChange={(e) => setFriendCode(e.target.value.toUpperCase())}
              placeholder="REF-XXXXXX"
              className="font-mono-tabular h-10 flex-1 min-w-[160px] rounded-xl px-3 text-sm font-semibold uppercase outline-none focus-visible:ring-2"
              style={{
                backgroundColor: palette.inputBg,
                border: `1px solid ${palette.border}`,
                color: palette.inputText,
              }}
            />
            <button
              type="submit"
              disabled={applying || !friendCode.trim() || !summary.policy.enabled}
              className="h-10 cursor-pointer whitespace-nowrap shrink-0 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2"
              style={{ backgroundColor: palette.accent, color: palette.accentText }}
            >
              {applying ? 'Проверяем…' : 'Активировать код'}
            </button>
          </form>
        )}

        {feedback && (
          <div
            className="rounded-xl px-3 py-2 text-xs font-medium"
            style={{
              backgroundColor:
                feedback.kind === 'ok' ? 'rgba(5,150,105,0.12)' : 'rgba(220,38,38,0.1)',
              color: feedback.kind === 'ok' ? palette.success : palette.danger,
            }}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {/* Invited Friends History */}
      {summary.redemptions.length > 0 && (
        <div
          className="divide-y overflow-hidden"
          style={{
            backgroundColor: palette.surface,
            border: `1px solid ${palette.border}`,
            borderRadius: `${cardRadius}px`,
            borderColor: palette.border,
          }}
        >
          {summary.redemptions.map((r) => (
            <div
              key={r.id}
              className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
              style={{ borderColor: palette.border }}
            >
              <div className="min-w-0">
                <div className="truncate font-semibold" style={{ color: palette.heading }}>
                  {r.refereeName || 'Приглашённый гость'}
                </div>
                <div className="text-[11px]" style={{ color: palette.muted }}>
                  {r.createdAt} ·{' '}
                  {r.status === 'rewarded'
                    ? 'Вознаграждение начислено'
                    : r.status === 'pending'
                      ? 'Ожидает первый заказ'
                      : 'Отменено'}
                </div>
              </div>
              <span
                className="font-mono-tabular shrink-0 font-bold"
                style={{ color: r.status === 'rewarded' ? palette.success : palette.muted }}
              >
                {r.status === 'rewarded' ? `+${r.referrerBonus} Б` : `${r.referrerBonus} Б`}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
