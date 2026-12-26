import React, { useCallback, useEffect, useState } from 'react';
import { Switch } from '@mantine/core';
import { apiRequest } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import type {
  IntegrationConfigView,
  IntegrationProviderId,
  IntegrationTestResult,
} from '../../types/domain';
import {
  CheckCircleIcon,
  CloseCircleIcon,
  PlugCircleIcon,
  RefreshCircleIcon,
  ShieldKeyholeIcon,
  TelegramAppIcon,
} from '../icons/SolarIcons';

import { ThemedSelect } from '../ui/ThemedSelect';
import { PaymentGatewaySection } from './PaymentGatewaySection';
import { SmsGatewaySection } from './SmsGatewaySection';
import { WebhooksAndPosSection } from './WebhooksAndPosSection';
import { ExternalApiAndTmaPanel } from '../common/ExternalApiAndTmaPanel';

interface ProviderFieldDef {
  key: string;
  label: string;
  placeholder: string;
  secret?: boolean;
  type?: 'text' | 'select';
  options?: { value: string; label: string }[];
  hint?: string;
}

interface ProviderMeta {
  id: IntegrationProviderId;
  title: string;
  subtitle: string;
  badge: string;
  fields: ProviderFieldDef[];
}

const PROVIDERS: ProviderMeta[] = [
  {
    id: 'telegram',
    title: 'Telegram Bot',
    subtitle: 'Уведомления о новых заказах в чат кухни, статусы по inline-кнопкам и привязка вебхуков',
    badge: 'Мессенджер',
    fields: [
      {
        key: 'botToken',
        label: 'Токен бота (BotFather)',
        placeholder: '123456789:AAH...',
        secret: true,
        hint: 'Получается у @BotFather',
      },
      {
        key: 'webhookSecret',
        label: 'Секрет Webhook',
        placeholder: 'Случайная строка для X-Telegram-Bot-Api-Secret-Token',
        secret: true,
      },
      {
        key: 'botUsername',
        label: 'Username бота (публичный)',
        placeholder: '@kuro_rice_bot',
        type: 'text',
      },
      {
        key: 'webhookMode',
        label: 'Режим Webhook',
        placeholder: 'Выберите режим',
        type: 'select',
        options: [
          { value: 'auto', label: 'Автоматический' },
          { value: 'manual', label: 'Ручная настройка' },
        ],
      },
    ],
  },
  {
    id: 'dadata',
    title: 'DaData · Подсказки адресов',
    subtitle: 'Автодополнение улиц и домов с точными координатами (lat/lon) для автовыбора зоны доставки',
    badge: 'Геолокация',
    fields: [
      {
        key: 'apiKey',
        label: 'API-ключ (Token)',
        placeholder: '40-значный ключ DaData',
        secret: true,
        hint: 'Используется только на сервере (/api/public/address/suggest)',
      },
      {
        key: 'cityHint',
        label: 'Город по умолчанию',
        placeholder: 'Санкт-Петербург',
        type: 'text',
      },
    ],
  },
  {
    id: 'tbank',
    title: 'Т-Банк (СБП и карты)',
    subtitle: 'Онлайн-оплата заказов через СБП и банковские карты с проверкой статуса',
    badge: 'Эквайринг',
    fields: [
      {
        key: 'terminalKey',
        label: 'TerminalKey',
        placeholder: '1700000000000DEMO',
        secret: true,
      },
      {
        key: 'password',
        label: 'Пароль терминала (Secret)',
        placeholder: 'Секретный пароль из ЛК Т-Бизнес',
        secret: true,
      },
      {
        key: 'mode',
        label: 'Среда работы',
        placeholder: 'Выберите режим',
        type: 'select',
        options: [
          { value: 'live', label: 'Боевой режим (Live)' },
          { value: 'test', label: 'Тестовый режим (Sandbox)' },
        ],
      },
    ],
  },
  {
    id: 'yookassa',
    title: 'ЮKassa',
    subtitle: 'Приём онлайн-оплаты через ЮKassa (карты РФ, ЮMoney, SberPay)',
    badge: 'Эквайринг',
    fields: [
      {
        key: 'shopId',
        label: 'Shop ID',
        placeholder: '123456',
        secret: true,
      },
      {
        key: 'secretKey',
        label: 'Секретный ключ API',
        placeholder: 'live_... или test_...',
        secret: true,
      },
      {
        key: 'mode',
        label: 'Среда работы',
        placeholder: 'Выберите режим',
        type: 'select',
        options: [
          { value: 'live', label: 'Боевой магазин (Live)' },
          { value: 'test', label: 'Тестовый магазин (Test)' },
        ],
      },
    ],
  },
];

interface ProviderDraft {
  enabled: boolean;
  publicConfig: Record<string, string | boolean>;
  secrets: Record<string, string>;
  clearSecrets: Record<string, boolean>;
}

export function IntegrationsView() {
  const { notifySuccess, notifyInfo } = usePlatform();
  const [views, setViews] = useState<Record<IntegrationProviderId, IntegrationConfigView> | null>(null);
  const [drafts, setDrafts] = useState<Record<IntegrationProviderId, ProviderDraft>>({} as Record<
    IntegrationProviderId,
    ProviderDraft
  >);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<IntegrationProviderId | null>(null);
  const [testingId, setTestingId] = useState<IntegrationProviderId | null>(null);
  const [testResults, setTestResults] = useState<Partial<Record<IntegrationProviderId, IntegrationTestResult>>>({});

  const isIntegrationsDirty = Boolean(
    views &&
      Object.entries(drafts).some(([providerId, d]) => {
        const v = views[providerId as IntegrationProviderId];
        if (!v || !d) return false;
        if (d.enabled !== v.enabled) return true;
        if (JSON.stringify(d.publicConfig) !== JSON.stringify(v.publicConfig)) return true;
        if (Object.values(d.secrets || {}).some((s) => typeof s === 'string' && s.trim().length > 0)) return true;
        if (Object.values(d.clearSecrets || {}).some(Boolean)) return true;
        return false;
      }),
  );
  useUnsavedChanges('integrations_drafts', isIntegrationsDirty, 'Настройки интеграций и API-ключей');

  const syncDraftsFromViews = useCallback((items: IntegrationConfigView[]) => {
    const viewMap = {} as Record<IntegrationProviderId, IntegrationConfigView>;
    const draftMap = {} as Record<IntegrationProviderId, ProviderDraft>;
    for (const item of items) {
      viewMap[item.provider] = item;
      draftMap[item.provider] = {
        enabled: item.enabled,
        publicConfig: { ...item.publicConfig },
        secrets: {},
        clearSecrets: {},
      };
    }
    setViews(viewMap);
    setDrafts(draftMap);
  }, []);

  const loadIntegrations = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ integrations: IntegrationConfigView[] }>('/api/admin/integrations', { auth: true });
      syncDraftsFromViews(res.integrations);
    } catch (err) {
      notifyInfo('Не удалось загрузить интеграции', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [notifyInfo, syncDraftsFromViews]);

  useEffect(() => {
    void loadIntegrations();
  }, [loadIntegrations]);

  const updateDraft = (provider: IntegrationProviderId, updater: (prev: ProviderDraft) => ProviderDraft) => {
    setDrafts((prev) => ({
      ...prev,
      [provider]: updater(
        prev[provider] ?? {
          enabled: false,
          publicConfig: {},
          secrets: {},
          clearSecrets: {},
        },
      ),
    }));
  };

  const handleSave = async (provider: IntegrationProviderId) => {
    const draft = drafts[provider];
    if (!draft) return;
    setSavingId(provider);
    try {
      const secretsPayload: Record<string, string | null> = {};
      const clearSecretsList: string[] = [];
      for (const [k, shouldClear] of Object.entries(draft.clearSecrets)) {
        if (shouldClear) {
          secretsPayload[k] = null;
          clearSecretsList.push(k);
        }
      }
      for (const [k, val] of Object.entries(draft.secrets)) {
        if (val.trim().length > 0) {
          secretsPayload[k] = val.trim();
        }
      }

      const res = await apiRequest<{ integration: IntegrationConfigView }>(`/api/admin/integrations/${provider}`, {
        method: 'PUT',
        auth: true,
        body: JSON.stringify({
          enabled: draft.enabled,
          publicConfig: draft.publicConfig,
          secrets: secretsPayload,
          clearSecrets: clearSecretsList,
        }),
      });

      setViews((prev) => (prev ? { ...prev, [provider]: res.integration } : prev));
      updateDraft(provider, () => ({
        enabled: res.integration.enabled,
        publicConfig: { ...res.integration.publicConfig },
        secrets: {},
        clearSecrets: {},
      }));
      notifySuccess('Интеграция сохранена', 'Секретные ключи зашифрованы (AES-256-GCM) на сервере');
    } catch (err) {
      notifyInfo('Ошибка сохранения интеграции', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingId(null);
    }
  };

  const handleTest = async (provider: IntegrationProviderId) => {
    setTestingId(provider);
    try {
      const res = await apiRequest<{
        result: IntegrationTestResult;
        integration?: IntegrationConfigView;
      }>(`/api/admin/integrations/${provider}/test`, {
        method: 'POST',
        auth: true,
      });
      setTestResults((prev) => ({ ...prev, [provider]: res.result }));
      if (res.integration) {
        setViews((prev) => (prev ? { ...prev, [provider]: res.integration! } : prev));
      }
      if (res.result.ok) {
        notifySuccess('Проверка пройдена', res.result.message);
      } else {
        notifyInfo('Проверка не пройдена', res.result.message);
      }
    } catch (err) {
      notifyInfo('Ошибка проверки подключения', err instanceof Error ? err.message : undefined);
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Интеграции и API-ключи
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Централизованное управление ключами Telegram, DaData, платёжных шлюзов и SMS. Секреты хранятся в зашифрованном виде на сервере и никогда не возвращаются в браузер.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadIntegrations()}
          disabled={loading}
          className="inline-flex h-10 items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-85 disabled:opacity-50"
          style={{
            backgroundColor: 'var(--restavo-surface)',
            border: '1px solid var(--restavo-border)',
            color: 'var(--restavo-heading)',
          }}
        >
          <RefreshCircleIcon size={16} className={loading ? 'animate-spin' : ''} />
          <span>Обновить статусы</span>
        </button>
      </div>

      {loading && !views ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-64 animate-pulse rounded-2xl"
              style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)' }}
            />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {PROVIDERS.map((meta) => {
            const view = views?.[meta.id];
            const draft = drafts[meta.id] ?? {
              enabled: false,
              publicConfig: {},
              secrets: {},
              clearSecrets: {},
            };
            const testRes = testResults[meta.id];
            const isSaving = savingId === meta.id;
            const isTesting = testingId === meta.id;
            const hasConfiguredSecrets = Boolean(view?.secrets.some((s) => s.configured));

            const statusBadge = (() => {
              if (!view) return { label: 'Не настроено', bg: 'var(--restavo-section)', color: 'var(--restavo-muted)' };
              if (!view.enabled) {
                return { label: 'Отключено', bg: 'rgba(217,119,6,0.12)', color: '#D97706' };
              }
              if (view.status === 'error') {
                return { label: 'Ошибка проверки', bg: 'rgba(220,38,38,0.12)', color: '#DC2626' };
              }
              if (view.source === 'database' && hasConfiguredSecrets) {
                return { label: 'Активно (БД)', bg: 'rgba(22,163,74,0.12)', color: '#15803D' };
              }
              if (view.source === 'env' && hasConfiguredSecrets) {
                return { label: 'Активно (.env)', bg: 'rgba(37,99,235,0.12)', color: '#2563EB' };
              }
              return { label: 'Демо / не задано', bg: 'var(--restavo-section)', color: 'var(--restavo-muted)' };
            })();

            const bannerOk = testRes ? testRes.ok : view?.lastTestOk === true;
            const bannerMessage = testRes ? testRes.message : view?.lastTestMessage;
            const bannerTime = testRes?.testedAt ?? view?.lastTestedAt;

            return (
              <section key={meta.id} className="restavo-surface flex flex-col justify-between p-5 space-y-4">
                <div className="space-y-4">
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                        style={{
                          backgroundColor: 'var(--restavo-accent-soft)',
                          color: 'var(--restavo-accent)',
                        }}
                      >
                        {meta.id === 'telegram' ? <TelegramAppIcon size={22} /> : <PlugCircleIcon size={20} />}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-[15px] font-bold" style={{ color: 'var(--restavo-heading)' }}>
                            {meta.title}
                          </h3>
                          <span
                            className="rounded-full px-2 py-0.5 text-[10.5px] font-bold"
                            style={{ backgroundColor: statusBadge.bg, color: statusBadge.color }}
                          >
                            {statusBadge.label}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs leading-relaxed" style={{ color: 'var(--restavo-muted)' }}>
                          {meta.subtitle}
                        </p>
                      </div>
                    </div>

                    <Switch
                      size="sm"
                      color="indigo"
                      checked={draft.enabled}
                      onChange={() =>
                        updateDraft(meta.id, (prev) => ({ ...prev, enabled: !prev.enabled }))
                      }
                      aria-label={`Включить интеграцию ${meta.title}`}
                    />
                  </div>

                  {/* Fields */}
                  <div className="space-y-3">
                    {meta.fields.map((field) => {
                      if (field.secret) {
                        const secretView = view?.secrets.find((s) => s.key === field.key);
                        const masked = secretView?.maskedPreview ?? null;
                        const isClearing = Boolean(draft.clearSecrets[field.key]);
                        const inputVal = draft.secrets[field.key] ?? '';
                        return (
                          <div key={field.key} className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <label
                                htmlFor={`int-${meta.id}-${field.key}`}
                                className="text-xs font-semibold"
                                style={{ color: 'var(--restavo-heading)' }}
                              >
                                {field.label}
                              </label>
                              {masked && !isClearing && (
                                <div className="flex items-center gap-2 text-[11px]">
                                  <span
                                    className="font-mono-tabular rounded px-1.5 py-0.5"
                                    style={{
                                      backgroundColor: 'var(--restavo-section)',
                                      color: 'var(--restavo-muted)',
                                    }}
                                  >
                                    {masked}
                                    {secretView?.source === 'env' ? ' (.env)' : ''}
                                  </span>
                                  {secretView?.source === 'database' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateDraft(meta.id, (prev) => ({
                                          ...prev,
                                          secrets: { ...prev.secrets, [field.key]: '' },
                                          clearSecrets: { ...prev.clearSecrets, [field.key]: true },
                                        }))
                                      }
                                      className="text-[11px] font-medium text-red-500 hover:underline"
                                    >
                                      Очистить
                                    </button>
                                  )}
                                </div>
                              )}
                              {isClearing && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDraft(meta.id, (prev) => ({
                                      ...prev,
                                      clearSecrets: { ...prev.clearSecrets, [field.key]: false },
                                    }))
                                  }
                                  className="text-[11px] font-medium underline"
                                  style={{ color: 'var(--restavo-accent)' }}
                                >
                                  Отменить удаление
                                </button>
                              )}
                            </div>

                            <input
                              id={`int-${meta.id}-${field.key}`}
                              type="password"
                              autoComplete="new-password"
                              value={inputVal}
                              disabled={isClearing}
                              onChange={(e) =>
                                updateDraft(meta.id, (prev) => ({
                                  ...prev,
                                  secrets: { ...prev.secrets, [field.key]: e.target.value },
                                  clearSecrets: { ...prev.clearSecrets, [field.key]: false },
                                }))
                              }
                              placeholder={
                                isClearing
                                  ? 'Ключ будет удалён при сохранении'
                                  : masked
                                    ? 'Оставьте пустым, чтобы не менять сохранённый ключ'
                                    : field.placeholder
                              }
                              className="h-9 w-full rounded-xl px-3 text-xs outline-none disabled:opacity-50"
                              style={{
                                backgroundColor: 'var(--restavo-section)',
                                border: '1px solid var(--restavo-border)',
                                color: 'var(--restavo-heading)',
                              }}
                            />
                            {field.hint && (
                              <div className="text-[10.5px]" style={{ color: 'var(--restavo-muted)' }}>
                                {field.hint}
                              </div>
                            )}
                          </div>
                        );
                      }

                      if (field.type === 'select' && field.options) {
                        const currentVal = String(draft.publicConfig[field.key] ?? field.options[0]?.value ?? '');
                        return (
                          <div key={field.key} className="space-y-1">
                            <label
                              className="block text-xs font-semibold"
                              style={{ color: 'var(--restavo-heading)' }}
                            >
                              {field.label}
                            </label>
                            <ThemedSelect
                              value={currentVal}
                              onChange={(val) =>
                                updateDraft(meta.id, (prev) => ({
                                  ...prev,
                                  publicConfig: { ...prev.publicConfig, [field.key]: val },
                                }))
                              }
                              data={field.options}
                              size="sm"
                            />
                          </div>
                        );
                      }

                      return (
                        <div key={field.key} className="space-y-1">
                          <label
                            htmlFor={`int-${meta.id}-${field.key}`}
                            className="block text-xs font-semibold"
                            style={{ color: 'var(--restavo-heading)' }}
                          >
                            {field.label}
                          </label>
                          <input
                            id={`int-${meta.id}-${field.key}`}
                            type="text"
                            value={String(draft.publicConfig[field.key] ?? '')}
                            onChange={(e) =>
                              updateDraft(meta.id, (prev) => ({
                                ...prev,
                                publicConfig: { ...prev.publicConfig, [field.key]: e.target.value },
                              }))
                            }
                            placeholder={field.placeholder}
                            className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                            style={{
                              backgroundColor: 'var(--restavo-section)',
                              border: '1px solid var(--restavo-border)',
                              color: 'var(--restavo-heading)',
                            }}
                          />
                        </div>
                      );
                    })}
                  </div>

                  {/* Last Test Result Banner */}
                  {bannerMessage && (
                    <div
                      className="flex items-start gap-2 rounded-xl px-3 py-2.5 text-xs"
                      style={{
                        backgroundColor: bannerOk
                          ? 'rgba(22,163,74,0.1)'
                          : 'rgba(220,38,38,0.1)',
                        color: bannerOk ? '#15803D' : '#DC2626',
                      }}
                    >
                      {bannerOk ? (
                        <CheckCircleIcon size={16} className="mt-0.5 shrink-0" />
                      ) : (
                        <CloseCircleIcon size={16} className="mt-0.5 shrink-0" />
                      )}
                      <div className="min-w-0 flex-1 leading-snug">
                        <div className="font-semibold">{bannerMessage}</div>
                        {bannerTime && (
                          <div className="mt-0.5 text-[10.5px] opacity-80">
                            {new Date(bannerTime).toLocaleString('ru-RU')}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Actions Footer */}
                <div
                  className="flex flex-wrap items-center justify-between gap-2 pt-3"
                  style={{ borderTop: '1px solid var(--restavo-border)' }}
                >
                  <button
                    type="button"
                    onClick={() => void handleTest(meta.id)}
                    disabled={isTesting || isSaving}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-opacity hover:opacity-85 disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  >
                    <RefreshCircleIcon size={15} className={isTesting ? 'animate-spin' : ''} />
                    <span>{isTesting ? 'Проверяем…' : 'Проверить подключение'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleSave(meta.id)}
                    disabled={isSaving || isTesting}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--restavo-accent)',
                      color: 'var(--restavo-accent-contrast)',
                    }}
                  >
                    <span>{isSaving ? 'Сохраняем…' : 'Сохранить'}</span>
                  </button>
                </div>
              </section>
            );
          })}
        </div>
      )}

      <SmsGatewaySection />
      <PaymentGatewaySection defaultTab="accounts" showAccountsTab={true} />
      <WebhooksAndPosSection />
      <ExternalApiAndTmaPanel />
    </div>
  );
}
