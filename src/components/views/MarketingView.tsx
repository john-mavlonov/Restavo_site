import React, { useEffect, useMemo, useState } from 'react';
import { Drawer, Switch } from '@mantine/core';
import { AddCircleIcon } from '../icons/SolarIcons';
import { usePlatform } from '../../context/PlatformContext';
import type {
  BonusTransaction,
  Customer,
  GuestOrderSummary,
  PromotionMechanic,
  PromotionRule,
  PromotionStacking,
  RfmSegment,
} from '../../types/domain';
import { describePromotionRule } from '../../utils/commerceEngine';
import { ThemedSelect } from '../ui/ThemedSelect';

const MECHANIC_LABELS: Record<PromotionMechanic, string> = {
  percent_discount: 'Скидка % на чек или категории',
  fixed_discount: 'Фиксированная скидка ₽',
  pickup_discount: 'Скидка на самовывоз',
  gift_from_amount: 'Подарок к заказу от суммы',
  n_plus_one: 'Механика 2+1 (3-е блюдо в подарок)',
  first_order: 'Скидка на первый заказ',
  birthday: 'Скидка имениннику (±N дней)',
  happy_hours: 'Счастливые часы по расписанию',
  free_delivery: 'Бесплатная доставка',
  combo_fixed: 'Комбо-набор по фикс. цене',
  double_cashback: 'Повышенный кэшбэк баллами',
  partner_promo: 'Партнёрский / блогерский промокод',
};

const RFM_LABELS: Record<RfmSegment, { label: string; color: string }> = {
  vip: { label: 'VIP', color: '#4F46E5' },
  loyal: { label: 'Постоянные', color: '#059669' },
  active: { label: 'Активные', color: '#2563EB' },
  new: { label: 'Новые', color: '#0284C7' },
  cooling: { label: 'Остывающие', color: '#D97706' },
  sleeping: { label: 'Спящие', color: '#EA580C' },
  lost: { label: 'Потерянные', color: '#DC2626' },
  birthday_week: { label: 'Именинники недели', color: '#9333EA' },
};

export function MarketingView() {
  const {
    promotions,
    setPromotions,
    bonusProgram,
    setBonusProgram,
    rfmThresholds,
    recalculateRfmSegments,
    customers,
    campaigns,
    setCampaigns,
    brandSettings,
    setBrandSettings,
    products,
    adjustCustomerBonus,
    fetchCustomerLedger,
    notifySuccess,
  } = usePlatform();

  const [activeTab, setActiveTab] = useState<'promos' | 'bonus' | 'rfm' | 'campaigns'>('promos');
  const [wizardOpen, setWizardOpen] = useState(false);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [customerLedger, setCustomerLedger] = useState<{
    loading: boolean;
    transactions: BonusTransaction[];
    orders: GuestOrderSummary[];
  }>({ loading: false, transactions: [], orders: [] });
  const [bonusAdjustDelta, setBonusAdjustDelta] = useState(200);
  const [bonusAdjustReason, setBonusAdjustReason] = useState('Компенсация за задержку курьера');
  const [rfmFilter, setRfmFilter] = useState<string>('all');
  const [draftThresholds, setDraftThresholds] = useState(rfmThresholds);

  // Promo Wizard State
  const [draftPromo, setDraftPromo] = useState<Partial<PromotionRule>>({
    title: 'Обеденная скидка самовывоз −15%',
    mechanic: 'pickup_discount',
    value: 15,
    fulfillment: 'pickup',
    minSubtotal: 800,
    timeFrom: '12:00',
    timeTo: '16:00',
    code: '',
    stacking: 'exclusive',
    priority: 10,
  });

  // Campaign Builder State
  const [campName, setCampName] = useState('Возврат остывающих гостей: −200 ₽');
  const [campSegment, setCampSegment] = useState<RfmSegment>('cooling');
  const [campMessage, setCampMessage] = useState('Давно не виделись! Дарим 200 бонусов на ваш любимый заказ в Kuro & Rice.');
  const [campCode, setCampCode] = useState('BACK200');

  const selectedCustomer: Customer | null = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) ?? null,
    [customers, selectedCustomerId],
  );

  const rfmCounts = useMemo(() => {
    return customers.reduce<Record<string, number>>((acc, c) => {
      acc[c.segment] = (acc[c.segment] ?? 0) + 1;
      return acc;
    }, {});
  }, [customers]);

  const handleSavePromo = () => {
    if (!draftPromo.title?.trim()) return;
    const rule: PromotionRule = {
      id: `promo-${Date.now()}`,
      title: draftPromo.title.trim(),
      mechanic: draftPromo.mechanic ?? 'percent_discount',
      active: true,
      value: Number(draftPromo.value) || 0,
      giftProductId: draftPromo.giftProductId,
      code: draftPromo.code?.trim() ? draftPromo.code.trim().toUpperCase() : undefined,
      fulfillment: draftPromo.fulfillment ?? 'all',
      branchIds: [],
      categoryIds: [],
      minSubtotal: Number(draftPromo.minSubtotal) || 0,
      rfmSegments: [],
      daysOfWeek: [],
      timeFrom: draftPromo.timeFrom || undefined,
      timeTo: draftPromo.timeTo || undefined,
      stacking: draftPromo.stacking ?? 'exclusive',
      priority: Number(draftPromo.priority) || 5,
      usageCount: 0,
      revenueAttributed: 0,
    };
    setPromotions((prev) => [rule, ...prev]);
    setWizardOpen(false);
    notifySuccess('Акция опубликована', describePromotionRule(rule));
  };

  const handleLaunchCampaign = () => {
    if (!campName.trim() || !campMessage.trim()) return;
    const audienceCount = Math.max(12, (rfmCounts[campSegment] ?? 1) * 28);
    const created = {
      id: `camp-${Date.now()}`,
      name: campName.trim(),
      targetSegment: campSegment,
      channel: 'telegram_bot' as const,
      message: campMessage.trim(),
      promoCode: campCode.trim() ? campCode.trim().toUpperCase() : undefined,
      sentCount: audienceCount,
      ordersConverted: Math.round(audienceCount * 0.18),
      revenueGenerated: Math.round(audienceCount * 0.18 * 1890),
      status: 'sent' as const,
      createdAt: '01.12.2026',
    };
    setCampaigns((prev) => [created, ...prev]);
    notifySuccess('Рассылка отправлена в Telegram', `Охват сегмента «${RFM_LABELS[campSegment].label}»: ${audienceCount} гостей`);
  };

  useEffect(() => {
    if (!selectedCustomerId) {
      setCustomerLedger({ loading: false, transactions: [], orders: [] });
      return;
    }
    let cancelled = false;
    setCustomerLedger((prev) => ({ ...prev, loading: true }));
    fetchCustomerLedger(selectedCustomerId).then((res) => {
      if (cancelled) return;
      if (res) {
        setCustomerLedger({ loading: false, transactions: res.transactions, orders: res.orders });
      } else {
        setCustomerLedger({ loading: false, transactions: [], orders: [] });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedCustomerId, fetchCustomerLedger]);

  const applyManualBonus = async () => {
    if (!selectedCustomer || !bonusAdjustReason.trim() || bonusAdjustDelta === 0) return;
    const res = await adjustCustomerBonus(selectedCustomer.id, bonusAdjustDelta, bonusAdjustReason.trim());
    if (!res) return;
    setCustomerLedger((prev) => ({
      ...prev,
      transactions: [res.transaction, ...prev.transactions],
    }));
    notifySuccess(
      'Баланс бонусов обновлён',
      `${res.customer.name}: ${res.transaction.amount >= 0 ? '+' : ''}${res.transaction.amount} Б (баланс ${res.customer.bonusBalance} Б)`,
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Маркетинг, лояльность и RFM
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Единый центр роста: конструктор акций с защитой маржи, уровни кэшбэка, RFM-сегменты и Telegram-кампании
          </p>
        </div>

        <div
          className="inline-flex flex-wrap gap-1 rounded-xl p-1"
          style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
        >
          {(
            [
              { id: 'promos', label: 'Акции и промокоды' },
              { id: 'bonus', label: 'Бонусная программа' },
              { id: 'rfm', label: 'Клиенты и RFM' },
              { id: 'campaigns', label: 'Кампании' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
              style={{
                backgroundColor: activeTab === t.id ? 'var(--restavo-surface)' : 'transparent',
                color: activeTab === t.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: PROMOTIONS */}
      {activeTab === 'promos' && (
        <div className="space-y-4">
          <div className="restavo-surface flex flex-wrap items-center justify-between gap-4 p-4">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Глобальная защита маржи (потолок скидки в чеке):
              </span>
              <input
                type="number"
                min={5}
                max={80}
                value={brandSettings.maxDiscountCapPercent}
                onChange={(e) =>
                  setBrandSettings((prev) => ({ ...prev, maxDiscountCapPercent: Math.max(5, Math.min(80, Number(e.target.value))) }))
                }
                aria-label="Максимальный процент скидки в чеке"
                className="font-mono-tabular h-8 w-16 rounded-lg px-2 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
              <span style={{ color: 'var(--restavo-muted)' }}>% от суммы заказа</span>
            </div>

            <button
              type="button"
              onClick={() => setWizardOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold whitespace-nowrap"
              style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
            >
              <AddCircleIcon size={16} />
              <span>Создать акцию</span>
            </button>
          </div>

          <div className="restavo-surface divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
            {promotions.map((promo) => (
              <div key={promo.id} className="flex flex-wrap items-center justify-between gap-4 p-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      {promo.title}
                    </span>
                    {promo.code && (
                      <span className="font-mono-tabular text-xs font-semibold" style={{ color: 'var(--restavo-accent)' }}>
                        · Код {promo.code}
                      </span>
                    )}
                  </div>
                  <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    {describePromotionRule(promo)}
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Совместимость: {promo.stacking === 'exclusive' ? 'Не суммируется' : promo.stacking === 'stackable' ? 'Суммируется' : 'Лучшая для гостя'} ·
                    Применений: <span className="font-mono-tabular">{promo.usageCount}</span> · Приведённая выручка:{' '}
                    <span className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-text)' }}>
                      {promo.revenueAttributed.toLocaleString('ru-RU')} ₽
                    </span>
                  </div>
                </div>

                <Switch
                  size="sm"
                  color="indigo"
                  checked={promo.active}
                  onChange={() =>
                    setPromotions((prev) => prev.map((p) => (p.id === promo.id ? { ...p, active: !p.active } : p)))
                  }
                  aria-label={`Переключить акцию ${promo.title}`}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 2: BONUS PROGRAM */}
      {activeTab === 'bonus' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="restavo-surface lg:col-span-7 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Параметры начисления и списания
                </h3>
                <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Начисление происходит строго после перехода заказа в статус «Выполнен» (DELIVERED)
                </p>
              </div>
              <Switch
                color="indigo"
                checked={bonusProgram.enabled}
                onChange={() => setBonusProgram((prev) => ({ ...prev, enabled: !prev.enabled }))}
                aria-label="Включить бонусную программу"
              />
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {[
                { key: 'maxPayPercent', label: 'Макс. оплата баллами (%)' },
                { key: 'welcomePoints', label: 'Приветственные баллы' },
                { key: 'birthdayPoints', label: 'Бонус ко Дню рождения' },
                { key: 'expirationDays', label: 'Сгорание (дн. неактивности)' },
                { key: 'notifyBeforeExpirationDays', label: 'Авто-напоминание за (дн.)' },
              ].map((item) => (
                <div key={item.key}>
                  <label htmlFor={`bp-${item.key}`} className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    {item.label}
                  </label>
                  <input
                    id={`bp-${item.key}`}
                    type="number"
                    value={bonusProgram[item.key as keyof typeof bonusProgram] as number}
                    onChange={(e) =>
                      setBonusProgram((prev) => ({ ...prev, [item.key]: Math.max(0, Number(e.target.value)) }))
                    }
                    className="font-mono-tabular h-9 w-full rounded-xl px-3 text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={() => notifySuccess('Бонусная программа сохранена', 'Новые правила кэшбэка активны на витрине')}
              className="h-9 rounded-xl px-4 text-xs font-semibold"
              style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
            >
              Сохранить настройки бонусов
            </button>
          </div>

          <div className="restavo-surface lg:col-span-5 p-5 space-y-3">
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Лестница уровней кэшбэка
            </h3>
            <div className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
              {bonusProgram.tiers.map((tier) => (
                <div key={tier.id} className="flex items-center justify-between py-3 text-xs">
                  <div>
                    <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      {tier.name}
                    </div>
                    <div style={{ color: 'var(--restavo-muted)' }}>
                      от <span className="font-mono-tabular">{tier.minSpentTotal.toLocaleString('ru-RU')} ₽</span> суммы заказов
                    </div>
                  </div>
                  <div className="font-mono-tabular text-base font-bold" style={{ color: 'var(--restavo-accent)' }}>
                    {tier.cashbackPercent}%
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: CUSTOMERS & RFM */}
      {activeTab === 'rfm' && (
        <div className="space-y-4">
          {/* Customizable RFM thresholds */}
          <div className="restavo-surface p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Настраиваемые пороги RFM-матрицы
              </div>
              <button
                type="button"
                onClick={() => recalculateRfmSegments(draftThresholds)}
                className="h-8 rounded-lg px-3 text-xs font-semibold"
                style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
              >
                Пересчитать сегменты
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {[
                { key: 'coolingDays', label: 'Остывающие (дн.)' },
                { key: 'sleepingDays', label: 'Спящие (дн.)' },
                { key: 'lostDays', label: 'Потерянные (дн.)' },
                { key: 'vipMinLtv', label: 'VIP порог LTV (₽)' },
                { key: 'loyalMinOrders', label: 'Постоянный (заказов)' },
              ].map((f) => (
                <div key={f.key}>
                  <label htmlFor={`rfm-${f.key}`} className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    {f.label}
                  </label>
                  <input
                    id={`rfm-${f.key}`}
                    type="number"
                    value={draftThresholds[f.key as keyof typeof draftThresholds]}
                    onChange={(e) =>
                      setDraftThresholds((prev) => ({ ...prev, [f.key]: Math.max(1, Number(e.target.value)) }))
                    }
                    className="font-mono-tabular h-8 w-full rounded-lg px-2 text-xs"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Segment Filter Buttons */}
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setRfmFilter('all')}
              className="rounded-lg px-3 py-1.5 text-xs font-medium"
              style={{
                backgroundColor: rfmFilter === 'all' ? 'var(--restavo-accent)' : 'var(--restavo-surface)',
                color: rfmFilter === 'all' ? 'var(--restavo-accent-contrast)' : 'var(--restavo-text)',
                border: '1px solid var(--restavo-border)',
              }}
            >
              Все гости ({customers.length})
            </button>
            {Object.entries(RFM_LABELS).map(([key, meta]) => (
              <button
                key={key}
                type="button"
                onClick={() => setRfmFilter(key)}
                className="rounded-lg px-3 py-1.5 text-xs font-medium"
                style={{
                  backgroundColor: rfmFilter === key ? 'var(--restavo-accent)' : 'var(--restavo-surface)',
                  color: rfmFilter === key ? 'var(--restavo-accent-contrast)' : 'var(--restavo-text)',
                  border: '1px solid var(--restavo-border)',
                }}
              >
                {meta.label} ({rfmCounts[key] ?? 0})
              </button>
            ))}
          </div>

          {/* Customers List: Mobile Cards + Desktop Table */}
          <div className="restavo-surface overflow-hidden">
            <div className="divide-y md:hidden" style={{ borderColor: 'var(--restavo-border)' }}>
              {customers
                .filter((c) => rfmFilter === 'all' || c.segment === rfmFilter)
                .map((c) => {
                  const seg = RFM_LABELS[c.segment];
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedCustomerId(c.id)}
                      className="flex w-full flex-col gap-2 p-4 text-left"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          {c.name}
                        </span>
                        <span className="text-xs font-semibold" style={{ color: seg.color }}>
                          {seg.label}
                        </span>
                      </div>
                      <div className="font-mono-tabular text-xs" style={{ color: 'var(--restavo-muted)' }}>
                        {c.phone} · заказов: {c.ordersCount}
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          LTV: {c.totalSpent.toLocaleString('ru-RU')} ₽
                        </span>
                        <span className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-accent)' }}>
                          Бонусы: {c.bonusBalance} Б
                        </span>
                      </div>
                    </button>
                  );
                })}
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-xs">
              <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                <tr>
                  <th className="px-4 py-3 font-medium">Гость</th>
                  <th className="px-4 py-3 font-medium">RFM-сегмент</th>
                  <th className="px-4 py-3 text-right font-medium">Заказов</th>
                  <th className="px-4 py-3 text-right font-medium">LTV</th>
                  <th className="px-4 py-3 text-right font-medium">Бонусы</th>
                  <th className="px-4 py-3 text-right font-medium">Давность</th>
                  <th className="px-4 py-3 text-right font-medium">Карточка</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                {customers
                  .filter((c) => rfmFilter === 'all' || c.segment === rfmFilter)
                  .map((c) => {
                    const seg = RFM_LABELS[c.segment];
                    return (
                      <tr key={c.id}>
                        <td className="px-4 py-3">
                          <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                            {c.name}
                          </div>
                          <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            {c.phone} · {c.telegramConnected ? 'Telegram подключён' : 'Только телефон'}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-semibold" style={{ color: seg.color }}>
                          {seg.label}
                        </td>
                        <td className="font-mono-tabular px-4 py-3 text-right">{c.ordersCount}</td>
                        <td className="font-mono-tabular px-4 py-3 text-right font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          {c.totalSpent.toLocaleString('ru-RU')} ₽
                        </td>
                        <td className="font-mono-tabular px-4 py-3 text-right font-semibold" style={{ color: 'var(--restavo-accent)' }}>
                          {c.bonusBalance} ₽
                        </td>
                        <td className="font-mono-tabular px-4 py-3 text-right" style={{ color: 'var(--restavo-muted)' }}>
                          {c.daysSinceLastOrder === 0 ? 'Сегодня' : `${c.daysSinceLastOrder} дн.`}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => setSelectedCustomerId(c.id)}
                            className="font-semibold"
                            style={{ color: 'var(--restavo-accent)' }}
                          >
                            Открыть
                          </button>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: CAMPAIGNS */}
      {activeTab === 'campaigns' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="restavo-surface lg:col-span-5 p-5 space-y-4 h-fit">
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Новая рассылка по сегменту RFM
            </h3>
            <div>
              <label htmlFor="camp-name" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Название кампании
              </label>
              <input
                id="camp-name"
                type="text"
                value={campName}
                onChange={(e) => setCampName(e.target.value)}
                className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <ThemedSelect
                id="camp-seg"
                label="Целевой RFM-сегмент"
                size="xs"
                value={campSegment}
                onChange={(val) => val && setCampSegment(val as RfmSegment)}
                data={Object.entries(RFM_LABELS).map(([k, m]) => ({
                  value: k,
                  label: m.label,
                }))}
                allowDeselect={false}
              />
              <div>
                <label htmlFor="camp-code" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Промокод (опц.)
                </label>
                <input
                  id="camp-code"
                  type="text"
                  value={campCode}
                  onChange={(e) => setCampCode(e.target.value)}
                  className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs uppercase outline-none"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                />
              </div>
            </div>

            <div>
              <label htmlFor="camp-msg" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Сообщение в Telegram-бот / Mini App
              </label>
              <textarea
                id="camp-msg"
                rows={3}
                value={campMessage}
                onChange={(e) => setCampMessage(e.target.value)}
                className="w-full rounded-xl p-3 text-xs outline-none"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              />
            </div>

            <button
              type="button"
              onClick={handleLaunchCampaign}
              className="h-10 w-full rounded-xl text-xs font-semibold"
              style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
            >
              Запустить рассылку в Telegram
            </button>
          </div>

          <div className="restavo-surface lg:col-span-7 p-5 space-y-3">
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              История кампаний и конверсия в выручку
            </h3>
            <div className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
              {campaigns.map((camp) => (
                <div key={camp.id} className="space-y-1.5 py-3.5 first:pt-1">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      {camp.name}
                    </span>
                    <span className="font-mono-tabular text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      {camp.createdAt}
                    </span>
                  </div>
                  <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    {camp.message}
                  </p>
                  <div className="flex flex-wrap gap-4 pt-1 text-xs">
                    <span>
                      Сегмент: <strong style={{ color: RFM_LABELS[camp.targetSegment].color }}>{RFM_LABELS[camp.targetSegment].label}</strong>
                    </span>
                    <span>
                      Отправлено: <strong className="font-mono-tabular">{camp.sentCount}</strong>
                    </span>
                    <span>
                      Заказов: <strong className="font-mono-tabular">{camp.ordersConverted}</strong>
                    </span>
                    <span>
                      Выручка:{' '}
                      <strong className="font-mono-tabular" style={{ color: '#059669' }}>
                        {camp.revenueGenerated.toLocaleString('ru-RU')} ₽
                      </strong>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 3-Block Promotion Rule Wizard Drawer */}
      <Drawer
        opened={wizardOpen}
        onClose={() => setWizardOpen(false)}
        position="right"
        size="lg"
        title="Мастер создания акции (PromotionRule)"
      >
        <div className="space-y-5 py-2">
          {/* Live natural Russian summary */}
          <div
            className="rounded-xl p-3.5 text-sm font-medium"
            style={{ backgroundColor: 'var(--restavo-accent-soft)', color: 'var(--restavo-heading)' }}
          >
            {describePromotionRule(draftPromo)}
          </div>

          {/* Block 1: What we give */}
          <div className="space-y-3">
            <div className="text-xs font-semibold" style={{ color: 'var(--restavo-muted)' }}>
              1. Что даём гостю
            </div>
            <input
              type="text"
              value={draftPromo.title ?? ''}
              onChange={(e) => setDraftPromo({ ...draftPromo, title: e.target.value })}
              placeholder="Название акции"
              aria-label="Название акции"
              className="h-10 w-full rounded-xl px-3 text-sm outline-none"
              style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <ThemedSelect
                aria-label="Механика акции"
                value={draftPromo.mechanic ?? 'percent_discount'}
                onChange={(val) => val && setDraftPromo({ ...draftPromo, mechanic: val as PromotionMechanic })}
                data={Object.entries(MECHANIC_LABELS).map(([k, label]) => ({
                  value: k,
                  label,
                }))}
                allowDeselect={false}
              />

              {draftPromo.mechanic === 'gift_from_amount' ? (
                <ThemedSelect
                  aria-label="Блюдо в подарок"
                  value={draftPromo.giftProductId ?? products[0]?.id ?? ''}
                  onChange={(val) => val && setDraftPromo({ ...draftPromo, giftProductId: val })}
                  data={products.map((p) => ({
                    value: p.id,
                    label: `Подарок: ${p.name}`,
                  }))}
                  allowDeselect={false}
                />
              ) : (
                <input
                  type="number"
                  value={draftPromo.value ?? 0}
                  onChange={(e) => setDraftPromo({ ...draftPromo, value: Number(e.target.value) })}
                  aria-label="Размер скидки или значения"
                  className="font-mono-tabular h-10 rounded-xl px-3 text-sm outline-none"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                />
              )}
            </div>
          </div>

          {/* Block 2: When it triggers */}
          <div className="space-y-3 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
            <div className="text-xs font-semibold" style={{ color: 'var(--restavo-muted)' }}>
              2. Когда срабатывает
            </div>
            <div className="grid grid-cols-2 gap-3">
              <ThemedSelect
                id="pw-fulfill"
                label="Способ получения"
                size="xs"
                value={draftPromo.fulfillment ?? 'all'}
                onChange={(val) => val && setDraftPromo({ ...draftPromo, fulfillment: val as 'all' | 'delivery' | 'pickup' })}
                data={[
                  { value: 'all', label: 'Любой' },
                  { value: 'delivery', label: 'Только доставка' },
                  { value: 'pickup', label: 'Только самовывоз' },
                ]}
                allowDeselect={false}
              />
              <div>
                <label htmlFor="pw-min" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Мин. сумма корзины (₽)
                </label>
                <input
                  id="pw-min"
                  type="number"
                  value={draftPromo.minSubtotal ?? 0}
                  onChange={(e) => setDraftPromo({ ...draftPromo, minSubtotal: Number(e.target.value) })}
                  className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                />
              </div>
              <div>
                <label htmlFor="pw-from" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Время от
                </label>
                <input
                  id="pw-from"
                  type="time"
                  value={draftPromo.timeFrom ?? ''}
                  onChange={(e) => setDraftPromo({ ...draftPromo, timeFrom: e.target.value })}
                  className="font-mono-tabular h-9 w-full rounded-xl px-2.5 text-xs outline-none"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                />
              </div>
              <div>
                <label htmlFor="pw-to" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Время до
                </label>
                <input
                  id="pw-to"
                  type="time"
                  value={draftPromo.timeTo ?? ''}
                  onChange={(e) => setDraftPromo({ ...draftPromo, timeTo: e.target.value })}
                  className="font-mono-tabular h-9 w-full rounded-xl px-2.5 text-xs outline-none"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                />
              </div>
            </div>
            <div>
              <label htmlFor="pw-code" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Промокод (оставьте пустым для автоприменения)
              </label>
              <input
                id="pw-code"
                type="text"
                value={draftPromo.code ?? ''}
                onChange={(e) => setDraftPromo({ ...draftPromo, code: e.target.value })}
                placeholder="Например: LUNCH15"
                className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs uppercase outline-none"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              />
            </div>
          </div>

          {/* Block 3: Compatibility */}
          <div className="space-y-2 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
            <div className="text-xs font-semibold" style={{ color: 'var(--restavo-muted)' }}>
              3. Совместимость и защита маржи
            </div>
            <ThemedSelect
              aria-label="Правило совместимости акции"
              size="xs"
              value={draftPromo.stacking ?? 'exclusive'}
              onChange={(val) => val && setDraftPromo({ ...draftPromo, stacking: val as PromotionStacking })}
              data={[
                { value: 'exclusive', label: 'Не суммируется с другими акциями' },
                { value: 'stackable', label: `Суммируется с выбранными (до потолка ${brandSettings.maxDiscountCapPercent}%)` },
                { value: 'best_for_guest', label: 'Выбрать самую выгодную для гостя' },
              ]}
              allowDeselect={false}
            />
          </div>

          <div className="flex justify-end gap-2 pt-3">
            <button
              type="button"
              onClick={() => setWizardOpen(false)}
              className="h-10 rounded-xl px-4 text-xs font-semibold"
              style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-text)' }}
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={handleSavePromo}
              className="h-10 rounded-xl px-5 text-xs font-semibold"
              style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
            >
              Опубликовать акцию
            </button>
          </div>
        </div>
      </Drawer>

      {/* Customer Profile Drawer */}
      <Drawer
        opened={Boolean(selectedCustomer)}
        onClose={() => setSelectedCustomerId(null)}
        position="right"
        size="md"
        title={selectedCustomer?.name ?? ''}
      >
        {selectedCustomer && (
          <div className="space-y-4 py-2 text-xs">
            <div className="space-y-1">
              <div className="font-mono-tabular text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                {selectedCustomer.phone}
              </div>
              <div style={{ color: 'var(--restavo-muted)' }}>
                Сегмент: <strong style={{ color: RFM_LABELS[selectedCustomer.segment].color }}>{RFM_LABELS[selectedCustomer.segment].label}</strong> · Любимое блюдо: {selectedCustomer.favoriteDish}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="restavo-section-bg p-3">
                <div style={{ color: 'var(--restavo-muted)' }}>LTV</div>
                <div className="font-mono-tabular mt-1 text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                  {selectedCustomer.totalSpent.toLocaleString('ru-RU')} ₽
                </div>
              </div>
              <div className="restavo-section-bg p-3">
                <div style={{ color: 'var(--restavo-muted)' }}>Ср. чек</div>
                <div className="font-mono-tabular mt-1 text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                  {selectedCustomer.avgCheck.toLocaleString('ru-RU')} ₽
                </div>
              </div>
              <div className="restavo-section-bg p-3">
                <div style={{ color: 'var(--restavo-muted)' }}>Бонусы</div>
                <div className="font-mono-tabular mt-1 text-sm font-bold" style={{ color: 'var(--restavo-accent)' }}>
                  {selectedCustomer.bonusBalance} ₽
                </div>
              </div>
            </div>

            <div className="restavo-section-bg space-y-2.5 p-3.5">
              <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Ручная корректировка бонусов (с обязательной причиной)
              </div>
              <div className="flex gap-2">
                <input
                  type="number"
                  value={bonusAdjustDelta}
                  onChange={(e) => setBonusAdjustDelta(Number(e.target.value))}
                  aria-label="Сумма корректировки бонусов"
                  className="font-mono-tabular h-9 w-24 rounded-lg px-2 text-xs"
                  style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                />
                <input
                  type="text"
                  value={bonusAdjustReason}
                  onChange={(e) => setBonusAdjustReason(e.target.value)}
                  aria-label="Причина корректировки бонусов"
                  className="h-9 flex-1 rounded-lg px-2.5 text-xs"
                  style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                />
              </div>
              <button
                type="button"
                onClick={applyManualBonus}
                className="h-8 rounded-lg px-3 text-xs font-semibold"
                style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
              >
                Применить корректировку
              </button>
            </div>

            {selectedCustomer.operatorNote && (
              <div className="space-y-1">
                <div className="font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                  Заметка оператора
                </div>
                <div style={{ color: 'var(--restavo-text)' }}>{selectedCustomer.operatorNote}</div>
              </div>
            )}

            {/* Real SQLite Bonus Transaction Ledger */}
            <div className="space-y-2 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
              <div className="flex items-center justify-between">
                <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  История бонусных операций
                </span>
                <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  {customerLedger.transactions.length} зап.
                </span>
              </div>
              {customerLedger.loading ? (
                <div className="restavo-section-bg p-3 text-center" style={{ color: 'var(--restavo-muted)' }}>
                  Загрузка операций…
                </div>
              ) : customerLedger.transactions.length === 0 ? (
                <div className="restavo-section-bg p-3 text-center" style={{ color: 'var(--restavo-muted)' }}>
                  Бонусных операций пока нет — начисления появятся после выполнения заказа или корректировки.
                </div>
              ) : (
                <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                  {customerLedger.transactions.map((tx) => (
                    <div
                      key={tx.id}
                      className="restavo-section-bg flex items-start justify-between gap-2 p-2.5"
                    >
                      <div className="min-w-0">
                        <div className="font-medium leading-snug" style={{ color: 'var(--restavo-heading)' }}>
                          {tx.reason}
                        </div>
                        <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {tx.createdAt} · {tx.actorName} · остаток {tx.balanceAfter} Б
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

            {/* Guest Recent Orders */}
            {customerLedger.orders.length > 0 && (
              <div className="space-y-2 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
                <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Последние заказы гостя ({customerLedger.orders.length})
                </div>
                <div className="space-y-1.5">
                  {customerLedger.orders.slice(0, 5).map((ord) => (
                    <div
                      key={ord.id}
                      className="restavo-section-bg flex items-center justify-between gap-2 p-2.5"
                    >
                      <div className="min-w-0">
                        <div className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          {ord.orderNumber} · {ord.branchName}
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {ord.createdAt} · {ord.items.map((i) => `${i.quantity}× ${i.productName}`).join(', ')}
                        </div>
                      </div>
                      <div className="shrink-0 text-right font-mono-tabular">
                        <div className="font-bold" style={{ color: 'var(--restavo-heading)' }}>
                          {ord.total.toLocaleString('ru-RU')} ₽
                        </div>
                        {ord.bonusSpent > 0 && (
                          <div className="text-[10px]" style={{ color: 'var(--restavo-accent)' }}>
                            −{ord.bonusSpent} Б
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
}
