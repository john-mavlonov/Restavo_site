import React, { useState } from 'react';
import { Drawer } from '@mantine/core';
import { AppIcon } from '../icons/AppIcon';
import { apiRequest } from '../../api/client';
import type {
  BonusProgramConfig,
  GuestOrderSummary,
  GuestProfileSnapshot,
  OrderStatus,
} from '../../types/domain';

interface GuestCabinetDrawerProps {
  opened: boolean;
  onClose: () => void;
  guestProfile: GuestProfileSnapshot | null;
  bonusProgram: BonusProgramConfig;
  primaryColor: string;
  initialPhone: string;
  initialName: string;
  onSignedIn: (token: string, profile: GuestProfileSnapshot, welcomeGranted: number) => void;
  onRefreshProfile: () => Promise<void>;
  onSignOut: () => void;
  onRepeatOrder: (order: GuestOrderSummary) => void;
  onSelectSavedAddress: (address: string) => void;
}

const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  NEW: 'Передан на кухню',
  ACCEPTED: 'Принят',
  PREPARING: 'Готовится',
  READY_FOR_PICKUP: 'Готов к выдаче',
  OUT_FOR_DELIVERY: 'У курьера',
  DELIVERED: 'Выполнен',
  CANCELLED: 'Отменён',
};

export function GuestCabinetDrawer({
  opened,
  onClose,
  guestProfile,
  bonusProgram,
  primaryColor,
  initialPhone,
  initialName,
  onSignedIn,
  onRefreshProfile,
  onSignOut,
  onRepeatOrder,
  onSelectSavedAddress,
}: GuestCabinetDrawerProps) {
  const [phone, setPhone] = useState(initialPhone);
  const [name, setName] = useState(initialName);
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [code, setCode] = useState('');
  const [formattedPhone, setFormattedPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'orders' | 'bonuses'>('orders');
  const [refreshing, setRefreshing] = useState(false);

  const maxCashback = Math.max(
    ...bonusProgram.tiers.map((t) => t.cashbackPercent),
    5,
  );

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

  const cabinetBody = (
    <>
      {!guestProfile ? (
        <div className="space-y-4 py-2">
          {/* Loyalty Benefits Banner */}
          <div
            className="rounded-xl p-4 space-y-2.5"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
            }}
          >
            <div className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
              <AppIcon name="gift" size={16} style={{ color: primaryColor }} />
              <span>Клуб лояльности</span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg p-2" style={{ backgroundColor: 'var(--restavo-surface)' }}>
                <div className="font-mono-tabular text-sm font-bold" style={{ color: primaryColor }}>
                  +{bonusProgram.welcomePoints} Б
                </div>
                <div className="text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                  за первый вход
                </div>
              </div>
              <div className="rounded-lg p-2" style={{ backgroundColor: 'var(--restavo-surface)' }}>
                <div className="font-mono-tabular text-sm font-bold" style={{ color: primaryColor }}>
                  до {maxCashback}%
                </div>
                <div className="text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                  кэшбэк баллами
                </div>
              </div>
              <div className="rounded-lg p-2" style={{ backgroundColor: 'var(--restavo-surface)' }}>
                <div className="font-mono-tabular text-sm font-bold" style={{ color: primaryColor }}>
                  до {bonusProgram.maxPayPercent}%
                </div>
                <div className="text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                  оплата чека
                </div>
              </div>
            </div>
          </div>

          {step === 'phone' ? (
            <form onSubmit={handleRequestCode} className="space-y-3">
              <div className="space-y-1">
                <label className="block text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Номер телефона
                </label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+7 (999) 000-00-00"
                  className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Ваше имя (для новых гостей)
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Например, Дарья"
                  className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              {error && (
                <div className="rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="h-11 w-full rounded-xl text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                style={{ backgroundColor: primaryColor }}
              >
                {busy ? 'Отправляем код…' : 'Получить код подтверждения'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyCode} className="space-y-3">
              <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Одноразовый 6-значный код отправлен по SMS на номер{' '}
                <strong style={{ color: 'var(--restavo-heading)' }}>{formattedPhone || phone}</strong>
              </div>

              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Введите 6 цифр"
                aria-label="Код подтверждения"
                className="font-mono-tabular h-11 w-full rounded-xl px-3 text-center text-lg font-bold tracking-[0.3em] outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />

              {error && (
                <div className="rounded-xl bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600">
                  {error}
                </div>
              )}

              <div className="space-y-2">
                <button
                  type="submit"
                  disabled={busy || code.length !== 6}
                  className="h-11 w-full rounded-xl text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                  style={{ backgroundColor: primaryColor }}
                >
                  {busy ? 'Проверяем код…' : 'Подтвердить и войти'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStep('phone');
                    setError(null);
                  }}
                  className="h-9 w-full rounded-xl text-xs font-medium"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    color: 'var(--restavo-muted)',
                  }}
                >
                  Изменить номер телефона
                </button>
              </div>
            </form>
          )}
        </div>
      ) : (
        <div className="space-y-4 py-2">
          {/* Loyalty Card */}
          <div
            className="rounded-2xl p-4 text-white space-y-3"
            style={{
              background: `linear-gradient(135deg, ${primaryColor} 0%, #1F1B3A 100%)`,
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-base font-bold leading-tight">{guestProfile.customer.name}</div>
                <div className="font-mono-tabular text-xs opacity-80">{guestProfile.customer.phone}</div>
              </div>
              <span className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-semibold">
                <AppIcon name="award" size={14} />
                {guestProfile.tier.name} · {guestProfile.tier.cashbackPercent}%
              </span>
            </div>

            <div className="flex items-end justify-between pt-1">
              <div>
                <div className="text-[11px] opacity-75">Доступно бонусов</div>
                <div className="font-mono-tabular text-3xl font-bold leading-none mt-1">
                  {guestProfile.customer.bonusBalance.toLocaleString('ru-RU')} Б
                </div>
                {(guestProfile.customer.bonusHeld ?? 0) > 0 && (
                  <div className="font-mono-tabular mt-1 text-[11px] opacity-85">
                    В резерве: {guestProfile.customer.bonusHeld!.toLocaleString('ru-RU')} Б
                  </div>
                )}
              </div>
              <div className="text-right text-[11px] opacity-80">
                <div>1 Б = 1 ₽</div>
                <div>Заказов: {guestProfile.customer.ordersCount}</div>
              </div>
            </div>

            {guestProfile.tier.nextTierName && guestProfile.tier.amountToNextTier !== undefined && (
              <div className="rounded-xl bg-black/20 px-3 py-2 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="opacity-85">До уровня «{guestProfile.tier.nextTierName}»</span>
                  <span className="font-mono-tabular font-semibold">
                    {guestProfile.tier.amountToNextTier.toLocaleString('ru-RU')} ₽
                  </span>
                </div>
              </div>
            )}
          </div>

          {guestProfile.expiringSoon && guestProfile.expiringSoon.amount > 0 && (
            <div
              className="rounded-xl px-3 py-2.5 text-xs"
              style={{
                backgroundColor: 'rgba(217, 119, 6, 0.12)',
                border: '1px solid rgba(217, 119, 6, 0.3)',
                color: 'var(--restavo-heading)',
              }}
            >
              Скоро сгорит{' '}
              <strong className="font-mono-tabular">
                {guestProfile.expiringSoon.amount.toLocaleString('ru-RU')} Б
              </strong>{' '}
              (ближайшее сгорание: {new Date(guestProfile.expiringSoon.earliestExpiresAt).toLocaleDateString('ru-RU')}).
            </div>
          )}

          {/* Saved Addresses */}
          {guestProfile.customer.savedAddresses.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                Сохранённые адреса (нажмите для подстановки)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {guestProfile.customer.savedAddresses.map((addr) => (
                  <button
                    key={addr}
                    type="button"
                    onClick={() => {
                      onSelectSavedAddress(addr);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-opacity hover:opacity-80"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  >
                    <AppIcon name="locationPin" size={12} style={{ color: primaryColor }} />
                    <span>{addr}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Tabs: Orders / Bonus Ledger */}
          <div className="flex items-center justify-between gap-2">
            <div
              className="inline-flex rounded-xl p-1"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
              }}
            >
              <button
                type="button"
                onClick={() => setActiveTab('orders')}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
                style={{
                  backgroundColor: activeTab === 'orders' ? 'var(--restavo-surface)' : 'transparent',
                  color: activeTab === 'orders' ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                }}
              >
                <AppIcon name="bag" size={14} />
                <span>Заказы ({guestProfile.orders.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('bonuses')}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
                style={{
                  backgroundColor: activeTab === 'bonuses' ? 'var(--restavo-surface)' : 'transparent',
                  color: activeTab === 'bonuses' ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                }}
              >
                <AppIcon name="history" size={14} />
                <span>Бонусы ({guestProfile.transactions.length})</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              aria-label="Обновить данные кабинета"
              className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              <AppIcon name="refresh" size={14} className={refreshing ? 'animate-spin' : ''} />
            </button>
          </div>

          {activeTab === 'orders' ? (
            guestProfile.orders.length === 0 ? (
              <div
                className="rounded-xl p-6 text-center text-xs"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  color: 'var(--restavo-muted)',
                }}
              >
                У вас пока нет заказов. Оформите первый заказ — после доставки начислим{' '}
                {guestProfile.tier.cashbackPercent}% кэшбэка баллами.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
                {guestProfile.orders.map((ord) => (
                  <div
                    key={ord.id}
                    className="rounded-xl p-3 space-y-2 text-xs"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono-tabular font-bold" style={{ color: 'var(--restavo-heading)' }}>
                          {ord.orderNumber}
                        </span>
                        <span className="ml-2 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {ord.branchName} · {ord.createdAt}
                        </span>
                      </div>
                      <span
                        className="rounded-md px-2 py-0.5 text-[10px] font-semibold"
                        style={{
                          backgroundColor:
                            ord.status === 'DELIVERED'
                              ? 'rgba(5, 150, 105, 0.14)'
                              : ord.status === 'CANCELLED'
                                ? 'rgba(220, 38, 38, 0.12)'
                                : 'rgba(112, 71, 235, 0.14)',
                          color:
                            ord.status === 'DELIVERED'
                              ? '#059669'
                              : ord.status === 'CANCELLED'
                                ? '#DC2626'
                                : primaryColor,
                        }}
                      >
                        {ORDER_STATUS_LABELS[ord.status]}
                      </span>
                    </div>

                    {ord.preorderSlot && (
                      <div
                        className="font-mono-tabular text-[11px] font-semibold"
                        style={{ color: primaryColor }}
                      >
                        Предзаказ ко времени: {ord.preorderSlot}
                      </div>
                    )}

                    <div className="text-[11px] leading-relaxed" style={{ color: 'var(--restavo-muted)' }}>
                      {ord.items.map((i) => `${i.quantity}× ${i.productName}`).join(', ')}
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <div className="font-mono-tabular">
                        <span className="font-bold" style={{ color: 'var(--restavo-heading)' }}>
                          {ord.total.toLocaleString('ru-RU')} ₽
                        </span>
                        {ord.bonusSpent > 0 && (
                          <span className="ml-1.5 text-[11px]" style={{ color: primaryColor }}>
                            (−{ord.bonusSpent} Б)
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onRepeatOrder(ord);
                          onClose();
                        }}
                        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-opacity hover:opacity-85"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      >
                        <AppIcon name="restart" size={12} />
                        <span>Повторить</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : (
            <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
              {guestProfile.lots && guestProfile.lots.filter((l) => l.status === 'active' && l.remainingAmount > 0).length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                    Активные бонусные партии (FIFO)
                  </div>
                  {guestProfile.lots
                    .filter((l) => l.status === 'active' && l.remainingAmount > 0)
                    .map((lot) => (
                      <div
                        key={lot.id}
                        className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-[11px]"
                        style={{
                          backgroundColor: 'var(--restavo-section)',
                          border: '1px solid var(--restavo-border)',
                        }}
                      >
                        <div className="min-w-0">
                          <div className="font-medium truncate" style={{ color: 'var(--restavo-heading)' }}>
                            {lot.sourceRef || lot.sourceType}
                          </div>
                          <div style={{ color: 'var(--restavo-muted)' }}>
                            {lot.expiresAt
                              ? `Действует до ${new Date(lot.expiresAt).toLocaleDateString('ru-RU')}`
                              : 'Бессрочно'}
                            {lot.heldAmount > 0 ? ` · в резерве ${lot.heldAmount} Б` : ''}
                          </div>
                        </div>
                        <span className="font-mono-tabular shrink-0 font-bold" style={{ color: primaryColor }}>
                          {lot.availableAmount} Б
                        </span>
                      </div>
                    ))}
                </div>
              )}

              {guestProfile.transactions.length === 0 ? (
                <div
                  className="rounded-xl p-6 text-center text-xs"
                  style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}
                >
                  История бонусных операций пока пуста.
                </div>
              ) : (
                <div className="space-y-2">
                  {guestProfile.transactions.map((tx) => (
                    <div
                      key={tx.id}
                      className="flex items-start justify-between gap-2 rounded-xl p-3 text-xs"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                      }}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-medium" style={{ color: 'var(--restavo-heading)' }}>
                          <AppIcon name="ai" size={14} className="shrink-0" style={{ color: primaryColor }} />
                          <span className="leading-snug">{tx.reason}</span>
                        </div>
                        <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {tx.createdAt} · остаток {tx.balanceAfter} Б
                        </div>
                      </div>
                      <span
                        className="font-mono-tabular shrink-0 font-bold"
                        style={{ color: tx.amount >= 0 ? '#059669' : '#DC2626' }}
                      >
                        {tx.amount >= 0 ? `+${tx.amount}` : tx.amount} Б
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Sign Out */}
          <div className="border-t pt-3" style={{ borderColor: 'var(--restavo-border)' }}>
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl text-xs font-medium"
              style={{
                backgroundColor: 'var(--restavo-section)',
                color: 'var(--restavo-muted)',
              }}
            >
              <AppIcon name="logout" size={14} />
              <span>Выйти из кабинета</span>
            </button>
          </div>
        </div>
      )}
    </>
  );

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position="right"
      size="md"
      title={guestProfile ? 'Личный кабинет и бонусы' : 'Вход в бонусную программу'}
    >
      {cabinetBody}
    </Drawer>
  );
}
