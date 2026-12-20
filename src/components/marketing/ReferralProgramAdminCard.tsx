import React, { useCallback, useEffect, useState } from 'react';
import { Switch } from '@mantine/core';
import { apiV1 } from '../../api/client';
import { AppIcon } from '../icons/AppIcon';
import type { ReferralProgramPolicy, ReferralRedemptionRecord } from '../../types/domain';

interface ReferralProgramAdminCardProps {
  notifySuccess: (title: string, message?: string) => void;
  notifyInfo: (title: string, message?: string) => void;
}

export function ReferralProgramAdminCard({
  notifySuccess,
  notifyInfo,
}: ReferralProgramAdminCardProps) {
  const [policy, setPolicy] = useState<ReferralProgramPolicy | null>(null);
  const [redemptions, setRedemptions] = useState<ReferralRedemptionRecord[]>([]);
  const [stats, setStats] = useState({
    totalInvited: 0,
    pending: 0,
    rewarded: 0,
    totalBonusesIssued: 0,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [polRes, listRes] = await Promise.all([
        apiV1.getReferralProgramPolicy(),
        apiV1.listAdminReferrals(100),
      ]);
      setPolicy(polRes.policy);
      setRedemptions(listRes.redemptions);
      setStats(listRes.stats);
    } catch (err) {
      notifyInfo(
        'Не удалось загрузить реферальную программу',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setLoading(false);
    }
  }, [notifyInfo]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSave = async () => {
    if (!policy) return;
    setSaving(true);
    try {
      const res = await apiV1.saveReferralProgramPolicy(policy);
      setPolicy(res.policy);
      notifySuccess(
        'Реферальная программа сохранена',
        res.policy.enabled
          ? `Пригласившему +${res.policy.referrerBonus} Б, другу +${res.policy.refereeBonus} Б`
          : 'Программа переведена на паузу',
      );
    } catch (err) {
      notifyInfo('Не удалось сохранить настройки', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  if (loading || !policy) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="restavo-surface h-20 animate-pulse p-4" />
          ))}
        </div>
        <div className="restavo-surface h-64 animate-pulse p-5" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="restavo-surface p-4">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Приглашено гостей
          </div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
            {stats.totalInvited}
          </div>
        </div>
        <div className="restavo-surface p-4">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Ожидают первый заказ
          </div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
            {stats.pending}
          </div>
        </div>
        <div className="restavo-surface p-4">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Вознаграждено
          </div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold text-emerald-500">
            {stats.rewarded}
          </div>
        </div>
        <div className="restavo-surface p-4">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Выдано бонусов
          </div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold" style={{ color: 'var(--restavo-accent)' }}>
            {stats.totalBonusesIssued.toLocaleString('ru-RU')} Б
          </div>
        </div>
      </div>

      {/* Policy Settings */}
      <div className="restavo-surface space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Реферальная программа «Пригласи друга»
            </h3>
            <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Антифрод автоматически блокирует саморефералы, дубли по телефону и повторные активации
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Switch
              checked={policy.enabled}
              onChange={(e) => setPolicy({ ...policy, enabled: e.currentTarget.checked })}
              label={policy.enabled ? 'Программа активна' : 'На паузе'}
              size="sm"
            />
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              <AppIcon name="save" size={14} />
              {saving ? 'Сохраняем…' : 'Сохранить политику'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Бонус пригласившему (Б)
            </label>
            <input
              type="number"
              min={0}
              max={50000}
              value={policy.referrerBonus}
              onChange={(e) => setPolicy({ ...policy, referrerBonus: Math.max(0, Number(e.target.value) || 0) })}
              className="font-mono-tabular h-9 w-full rounded-lg px-3 text-xs font-semibold outline-none focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Бонус другу (Б)
            </label>
            <input
              type="number"
              min={0}
              max={50000}
              value={policy.refereeBonus}
              onChange={(e) => setPolicy({ ...policy, refereeBonus: Math.max(0, Number(e.target.value) || 0) })}
              className="font-mono-tabular h-9 w-full rounded-lg px-3 text-xs font-semibold outline-none focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Мин. сумма заказа (₽)
            </label>
            <input
              type="number"
              min={0}
              max={200000}
              value={policy.minOrderTotal}
              onChange={(e) => setPolicy({ ...policy, minOrderTotal: Math.max(0, Number(e.target.value) || 0) })}
              className="font-mono-tabular h-9 w-full rounded-lg px-3 text-xs font-semibold outline-none focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Лимит друзей на гостя
            </label>
            <input
              type="number"
              min={1}
              max={10000}
              value={policy.maxRewardsPerReferrer ?? ''}
              placeholder="Без лимита"
              onChange={(e) =>
                setPolicy({
                  ...policy,
                  maxRewardsPerReferrer: e.target.value === '' ? null : Math.max(1, Number(e.target.value) || 1),
                })
              }
              className="font-mono-tabular h-9 w-full rounded-lg px-3 text-xs font-semibold outline-none focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Срок жизни бонусов (дн.)
            </label>
            <input
              type="number"
              min={1}
              max={730}
              value={policy.bonusExpirationDays ?? ''}
              placeholder="Бессрочно"
              onChange={(e) =>
                setPolicy({
                  ...policy,
                  bonusExpirationDays: e.target.value === '' ? null : Math.max(1, Number(e.target.value) || 1),
                })
              }
              className="font-mono-tabular h-9 w-full rounded-lg px-3 text-xs font-semibold outline-none focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-6 pt-1">
          <Switch
            checked={policy.requireDeliveredOrder}
            onChange={(e) => setPolicy({ ...policy, requireDeliveredOrder: e.currentTarget.checked })}
            label="Начислять только после доставки заказа (DELIVERED)"
            size="sm"
          />
          <Switch
            checked={policy.grantRefereeImmediately}
            onChange={(e) => setPolicy({ ...policy, grantRefereeImmediately: e.currentTarget.checked })}
            label="Начислить приветственный бонус другу сразу при вводе кода"
            size="sm"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
            Шаблон приглашения (переменные: {'{code}'}, {'{refereeBonus}'})
          </label>
          <input
            type="text"
            value={policy.shareMessageTemplate}
            onChange={(e) => setPolicy({ ...policy, shareMessageTemplate: e.target.value })}
            className="h-9 w-full rounded-lg px-3 text-xs outline-none focus-visible:ring-2"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          />
        </div>
      </div>

      {/* Redemptions Table */}
      <div className="restavo-surface overflow-hidden">
        <div
          className="flex items-center justify-between gap-2 border-b px-5 py-3.5"
          style={{ borderColor: 'var(--restavo-border)' }}
        >
          <span className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Журнал приглашений ({redemptions.length})
          </span>
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            <AppIcon name="refresh" size={13} />
            Обновить
          </button>
        </div>

        {redemptions.length === 0 ? (
          <div className="p-8 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Пока нет активаций реферальных кодов. Гости найдут свой персональный код в разделе «Пригласи друга» личного кабинета.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                <tr className="border-b" style={{ borderColor: 'var(--restavo-border)' }}>
                  <th className="px-4 py-2.5 font-medium">Дата</th>
                  <th className="px-4 py-2.5 font-medium">Код</th>
                  <th className="px-4 py-2.5 font-medium">Пригласил</th>
                  <th className="px-4 py-2.5 font-medium">Приглашённый друг</th>
                  <th className="px-4 py-2.5 font-medium">Статус</th>
                  <th className="px-4 py-2.5 text-right font-medium">Бонусы</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                {redemptions.map((r) => (
                  <tr key={r.id}>
                    <td className="font-mono-tabular whitespace-nowrap px-4 py-2.5" style={{ color: 'var(--restavo-muted)' }}>
                      {r.createdAt}
                    </td>
                    <td className="font-mono-tabular whitespace-nowrap px-4 py-2.5 font-semibold" style={{ color: 'var(--restavo-accent)' }}>
                      {r.code}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium" style={{ color: 'var(--restavo-heading)' }}>
                        {r.referrerName || r.referrerCustomerId}
                      </div>
                      {r.referrerPhone && (
                        <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {r.referrerPhone}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium" style={{ color: 'var(--restavo-heading)' }}>
                        {r.refereeName || r.refereeCustomerId}
                      </div>
                      {r.refereePhone && (
                        <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {r.refereePhone}
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-semibold">
                      <span
                        className={
                          r.status === 'rewarded'
                            ? 'text-emerald-500'
                            : r.status === 'pending'
                              ? 'text-amber-500'
                              : 'text-rose-500'
                        }
                      >
                        {r.status === 'rewarded'
                          ? 'Вознаграждено'
                          : r.status === 'pending'
                            ? 'Ожидает заказ'
                            : 'Отклонено'}
                      </span>
                    </td>
                    <td className="font-mono-tabular whitespace-nowrap px-4 py-2.5 text-right font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      +{r.referrerBonus} / +{r.refereeBonus} Б
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
