import React, { useCallback, useEffect, useState } from 'react';
import { Switch } from '@mantine/core';
import {
  BellRingIcon,
  CheckCircleIcon,
  ClockCircleIcon,
  DangerTriangleIcon,
  KeyMinimalisticIcon,
  LetterIcon,
  RefreshCircleIcon,
  ShieldCheckIcon,
} from '../icons/SolarIcons';
import { ThemedSelect } from '../ui/ThemedSelect';
import { TimeWheelInput } from '../ui/TimeWheelInput';
import { apiV1 } from '../../api/client';
import type {
  ChannelReadinessSummary,
  CommunicationChannelSettings,
  MarketingCampaignChannel,
} from '../../types/domain';

interface ChannelsSettingsTabProps {
  notifySuccess: (title: string, description?: string) => void;
  notifyInfo: (title: string, description?: string) => void;
}

const DEFAULT_SETTINGS: CommunicationChannelSettings = {
  quietHoursEnabled: true,
  quietHoursStart: '22:00',
  quietHoursEnd: '09:00',
  defaultTimezone: 'Europe/Moscow',
  maxMarketingPerCustomerPerDay: 2,
  maxMarketingPerCustomerPerWeek: 6,
  defaultFallbackChannel: 'cabinet_inbox',
  unsubscribeFooterText: 'Чтобы отписаться от промо-рассылок, отключите маркетинг в личном кабинете.',
  smtpEnabled: false,
  smtpHost: '',
  smtpPort: 587,
  smtpSecure: false,
  smtpUser: '',
  smtpFrom: '',
  smtpPasswordConfigured: false,
  webPushEnabled: false,
  vapidSubject: 'mailto:marketing@restavo.local',
  vapidPublicKey: '',
  vapidPrivateKeyConfigured: false,
  cabinetInboxEnabled: true,
};

const FALLBACK_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'Без резервного канала' },
  { value: 'cabinet_inbox', label: 'Кабинет гостя (Inbox)' },
  { value: 'telegram_bot', label: 'Telegram-бот' },
  { value: 'sms_ru', label: 'SMS.ru' },
  { value: 'email_smtp', label: 'Email (SMTP)' },
  { value: 'web_push', label: 'Web Push (VAPID)' },
];

export function ChannelsSettingsTab({
  notifySuccess,
  notifyInfo,
}: ChannelsSettingsTabProps) {
  const [settings, setSettings] = useState<CommunicationChannelSettings>(DEFAULT_SETTINGS);
  const [readiness, setReadiness] = useState<ChannelReadinessSummary[]>([]);
  const [smtpPassword, setSmtpPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [vapidBusy, setVapidBusy] = useState(false);

  const loadChannels = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiV1.getCommunicationChannels();
      setSettings(res.settings);
      setReadiness(res.readiness);
    } catch (err) {
      notifyInfo('Не удалось загрузить каналы связи', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [notifyInfo]);

  useEffect(() => {
    void loadChannels();
  }, [loadChannels]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await apiV1.saveCommunicationChannels({
        ...settings,
        smtpPassword: smtpPassword.trim() || undefined,
      });
      setSettings(res.settings);
      setReadiness(res.readiness);
      setSmtpPassword('');
      notifySuccess(
        'Настройки каналов сохранены',
        'Секреты SMTP и VAPID хранятся в зашифрованном Vault на сервере.',
      );
    } catch (err) {
      notifyInfo('Ошибка сохранения каналов', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateVapid = async () => {
    setVapidBusy(true);
    try {
      const res = await apiV1.generateVapidKeys(settings.vapidSubject.trim() || undefined);
      setSettings(res.settings);
      setReadiness(res.readiness);
      notifySuccess(
        'VAPID-ключи сгенерированы',
        'Приватный ключ сохранён в зашифрованном Vault, Web Push готов к подпискам.',
      );
    } catch (err) {
      notifyInfo('Не удалось сгенерировать VAPID', err instanceof Error ? err.message : undefined);
    } finally {
      setVapidBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Real-time readiness cards across all 6 channels */}
      <div className="restavo-surface space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Готовность каналов доставки (6 провайдеров)
            </h3>
            <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Ненастроенный канал блокирует запуск кампании с понятной ошибкой вместо фиктивной отправки.
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadChannels()}
            className="cursor-pointer inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold whitespace-nowrap shrink-0 transition-opacity hover:opacity-85 disabled:opacity-50"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            <RefreshCircleIcon size={14} />
            <span>{loading ? 'Проверяем…' : 'Проверить готовность'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {loading && readiness.length === 0
            ? [0, 1, 2, 3, 4, 5].map((i) => (
                <div
                  key={i}
                  className="h-20 animate-pulse rounded-xl"
                  style={{ backgroundColor: 'var(--restavo-section)' }}
                />
              ))
            : readiness.map((ch) => (
                <div key={ch.channel} className="restavo-section-bg space-y-1.5 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      {ch.label}
                    </span>
                    {ch.ready ? (
                      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-emerald-600 whitespace-nowrap">
                        <CheckCircleIcon size={13} />
                        Готов
                      </span>
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-amber-600 whitespace-nowrap">
                        <DangerTriangleIcon size={13} />
                        Не настроен
                      </span>
                    )}
                  </div>
                  <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Доступно подписчиков: <strong style={{ color: 'var(--restavo-heading)' }}>{ch.subscribersCount}</strong>
                  </div>
                  {ch.reason && (
                    <div className="text-[11px] leading-snug text-amber-600">{ch.reason}</div>
                  )}
                </div>
              ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Quiet hours, frequency caps, consent & fallback */}
        <div className="restavo-surface space-y-4 p-5 lg:col-span-6">
          <div className="flex items-center gap-2">
            <ClockCircleIcon size={18} style={{ color: 'var(--restavo-accent)' }} />
            <div>
              <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Тихие часы, frequency cap и согласия
              </h3>
              <p className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Операционные уведомления по заказам не блокируются маркетинговой отпиской.
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
              Соблюдать тихие часы в часовом поясе гостя
            </span>
            <Switch
              size="sm"
              color="indigo"
              checked={settings.quietHoursEnabled}
              onChange={(e) =>
                setSettings((s) => ({ ...s, quietHoursEnabled: e.currentTarget.checked }))
              }
              aria-label="Включить тихие часы"
            />
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Начало тишины
              </label>
              <TimeWheelInput
                aria-label="Начало тишины"
                value={settings.quietHoursStart}
                onChange={(val) => setSettings((s) => ({ ...s, quietHoursStart: val }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Конец тишины
              </label>
              <TimeWheelInput
                aria-label="Конец тишины"
                value={settings.quietHoursEnd}
                onChange={(val) => setSettings((s) => ({ ...s, quietHoursEnd: val }))}
              />
            </div>
            <div>
              <label htmlFor="qh-tz" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Часовой пояс
              </label>
              <input
                id="qh-tz"
                type="text"
                value={settings.defaultTimezone}
                onChange={(e) => setSettings((s) => ({ ...s, defaultTimezone: e.target.value }))}
                className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="fc-day" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Лимит промо в сутки на гостя
              </label>
              <input
                id="fc-day"
                type="number"
                min={1}
                max={20}
                value={settings.maxMarketingPerCustomerPerDay}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    maxMarketingPerCustomerPerDay: Math.max(1, Math.min(20, Number(e.target.value) || 1)),
                  }))
                }
                className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>
            <div>
              <label htmlFor="fc-week" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Лимит промо в неделю на гостя
              </label>
              <input
                id="fc-week"
                type="number"
                min={1}
                max={50}
                value={settings.maxMarketingPerCustomerPerWeek}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    maxMarketingPerCustomerPerWeek: Math.max(1, Math.min(50, Number(e.target.value) || 1)),
                  }))
                }
                className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Резервный канал доставки (Fallback)
            </label>
            <ThemedSelect
              size="xs"
              value={settings.defaultFallbackChannel ?? ''}
              onChange={(v) =>
                setSettings((s) => ({
                  ...s,
                  defaultFallbackChannel: (v || '') as MarketingCampaignChannel | '',
                }))
              }
              data={FALLBACK_OPTIONS}
              allowDeselect={false}
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
              Внутренний Inbox личного кабинета гостя
            </span>
            <Switch
              size="sm"
              color="indigo"
              checked={settings.cabinetInboxEnabled}
              onChange={(e) =>
                setSettings((s) => ({ ...s, cabinetInboxEnabled: e.currentTarget.checked }))
              }
              aria-label="Включить Inbox личного кабинета"
            />
          </div>

          <div>
            <label htmlFor="unsub-footer" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Подпись с инструкцией отписки
            </label>
            <input
              id="unsub-footer"
              type="text"
              value={settings.unsubscribeFooterText}
              onChange={(e) =>
                setSettings((s) => ({ ...s, unsubscribeFooterText: e.target.value }))
              }
              className="h-9 w-full rounded-xl px-3 text-xs outline-none"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
        </div>

        {/* SMTP & Web Push VAPID Providers (Vault-backed) */}
        <div className="space-y-5 lg:col-span-6">
          {/* Email SMTP */}
          <div className="restavo-surface space-y-3.5 p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <LetterIcon size={18} style={{ color: 'var(--restavo-accent)' }} />
                <div>
                  <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Email-рассылки (SMTP)
                  </h3>
                  <p className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Пароль шифруется в Vault и никогда не возвращается в браузер.
                  </p>
                </div>
              </div>
              <Switch
                size="sm"
                color="indigo"
                checked={settings.smtpEnabled}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, smtpEnabled: e.currentTarget.checked }))
                }
                aria-label="Включить SMTP"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                value={settings.smtpHost}
                onChange={(e) => setSettings((s) => ({ ...s, smtpHost: e.target.value }))}
                placeholder="smtp.yandex.ru"
                aria-label="SMTP Host"
                className="col-span-2 font-mono-tabular h-[34px] rounded-xl px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
              <input
                type="number"
                value={settings.smtpPort}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, smtpPort: Math.max(1, Number(e.target.value) || 587) }))
                }
                placeholder="587"
                aria-label="SMTP Port"
                className="font-mono-tabular h-[34px] rounded-xl px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={settings.smtpUser}
                onChange={(e) => setSettings((s) => ({ ...s, smtpUser: e.target.value }))}
                placeholder="SMTP логин"
                aria-label="SMTP логин"
                className="h-[34px] rounded-xl px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
              <input
                type="password"
                value={smtpPassword}
                onChange={(e) => setSmtpPassword(e.target.value)}
                placeholder={
                  settings.smtpPasswordConfigured
                    ? '•••••••• (сохранён в Vault)'
                    : 'Пароль SMTP (в Vault)'
                }
                aria-label="Пароль SMTP"
                className="h-[34px] rounded-xl px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                type="email"
                value={settings.smtpFrom}
                onChange={(e) => setSettings((s) => ({ ...s, smtpFrom: e.target.value }))}
                placeholder="Отправитель (promo@restaurant.ru)"
                aria-label="SMTP From"
                className="h-[34px] flex-1 rounded-xl px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
              <div className="flex items-center gap-2 text-xs">
                <span style={{ color: 'var(--restavo-muted)' }}>TLS/SSL</span>
                <Switch
                  size="xs"
                  color="indigo"
                  checked={settings.smtpSecure}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, smtpSecure: e.currentTarget.checked }))
                  }
                  aria-label="SMTP TLS"
                />
              </div>
            </div>
          </div>

          {/* Web Push VAPID */}
          <div className="restavo-surface space-y-3.5 p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BellRingIcon size={18} style={{ color: 'var(--restavo-accent)' }} />
                <div>
                  <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Web Push (VAPID)
                  </h3>
                  <p className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Браузерные push-уведомления с приватным ключом в серверном Vault.
                  </p>
                </div>
              </div>
              <Switch
                size="sm"
                color="indigo"
                checked={settings.webPushEnabled}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, webPushEnabled: e.currentTarget.checked }))
                }
                aria-label="Включить Web Push"
              />
            </div>

            <div>
              <label htmlFor="vapid-subj" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                VAPID Subject (mailto: или https://)
              </label>
              <input
                id="vapid-subj"
                type="text"
                value={settings.vapidSubject}
                onChange={(e) => setSettings((s) => ({ ...s, vapidSubject: e.target.value }))}
                className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            {settings.vapidPublicKey && (
              <div className="restavo-section-bg space-y-1 p-2.5 text-[11px]">
                <div className="flex items-center justify-between">
                  <span style={{ color: 'var(--restavo-muted)' }}>Публичный VAPID-ключ:</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-600">
                    <ShieldCheckIcon size={12} />
                    {settings.vapidPrivateKeyConfigured ? 'Приватный ключ в Vault' : 'Нет приватного ключа'}
                  </span>
                </div>
                <div className="font-mono-tabular break-all text-[10.5px]" style={{ color: 'var(--restavo-heading)' }}>
                  {settings.vapidPublicKey}
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={vapidBusy}
              onClick={() => void handleGenerateVapid()}
              className="cursor-pointer inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold whitespace-nowrap transition-opacity hover:opacity-85 disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              <KeyMinimalisticIcon size={14} />
              <span>{vapidBusy ? 'Генерируем…' : 'Сгенерировать пару VAPID-ключей'}</span>
            </button>
          </div>
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="cursor-pointer inline-flex h-10 items-center gap-2 rounded-xl px-5 text-xs font-semibold whitespace-nowrap transition-opacity hover:opacity-90 disabled:opacity-50"
          style={{
            backgroundColor: 'var(--restavo-accent)',
            color: 'var(--restavo-accent-contrast)',
          }}
        >
          <CheckCircleIcon size={15} />
          <span>{saving ? 'Сохраняем…' : 'Сохранить настройки каналов'}</span>
        </button>
      </div>
    </div>
  );
}
