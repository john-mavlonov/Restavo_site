import React, { useCallback, useEffect, useState } from 'react';
import { Switch } from '@mantine/core';
import { apiV1 } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import type { SmsDeliveryLogRecord, SmsGatewayConfig } from '../../types/domain';
import { CheckCircleIcon, CloseCircleIcon, RefreshCircleIcon, ShieldKeyholeIcon } from '../icons/SolarIcons';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';

export function SmsGatewaySection() {
  const { notifySuccess, notifyInfo } = usePlatform();
  const [config, setConfig] = useState<SmsGatewayConfig | null>(null);
  const [logs, setLogs] = useState<SmsDeliveryLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  // Editable draft fields
  const [enabled, setEnabled] = useState(false);
  const [sender, setSender] = useState('RESTAVO');
  const [apiBaseUrl, setApiBaseUrl] = useState('https://sms.ru');
  const [apiIdInput, setApiIdInput] = useState('');
  const [clearApiId, setClearApiId] = useState(false);
  const [requireAuthForCheckout, setRequireAuthForCheckout] = useState(false);
  const [otpRateLimitPerPhone, setOtpRateLimitPerPhone] = useState(5);
  const [otpRateLimitPerIp, setOtpRateLimitPerIp] = useState(25);
  const [testPhone, setTestPhone] = useState('');
  const [testBanner, setTestBanner] = useState<{ ok: boolean; text: string; balanceRub?: number } | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cfgRes, logsRes] = await Promise.all([apiV1.getSmsGatewayConfig(), apiV1.getSmsDeliveryLogs(30)]);
      const c = cfgRes.config;
      setConfig(c);
      setEnabled(c.enabled);
      setSender(c.sender);
      setApiBaseUrl(c.apiBaseUrl);
      setRequireAuthForCheckout(c.requireAuthForCheckout);
      setOtpRateLimitPerPhone(c.otpRateLimitPerPhone);
      setOtpRateLimitPerIp(c.otpRateLimitPerIp);
      setApiIdInput('');
      setClearApiId(false);
      setLogs(logsRes.logs);
    } catch (err) {
      notifyInfo('Не удалось загрузить настройки SMS.ru', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [notifyInfo]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSave = async () => {
    setSaving(true);
    setTestBanner(null);
    try {
      const res = await apiV1.saveSmsGatewayConfig({
        enabled,
        sender: sender.trim() || 'RESTAVO',
        apiBaseUrl: apiBaseUrl.trim() || 'https://sms.ru',
        apiId: apiIdInput.trim() || undefined,
        clearApiId: clearApiId || undefined,
        requireAuthForCheckout,
        otpRateLimitPerPhone,
        otpRateLimitPerIp,
      });
      setConfig(res.config);
      setApiIdInput('');
      setClearApiId(false);
      notifySuccess(
        'Настройки SMS.ru сохранены',
        res.config.apiIdConfigured
          ? `Ключ зашифрован в Vault (${res.config.apiIdMasked})`
          : 'API-ключ не задан — отправка OTP недоступна (503)',
      );
    } catch (err) {
      notifyInfo('Ошибка сохранения SMS.ru', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestBanner(null);
    try {
      const res = await apiV1.testSmsGateway(testPhone.trim() || undefined);
      setConfig(res.config);
      setTestBanner({
        ok: res.result.ok,
        text: res.result.message || res.result.details,
        balanceRub: res.result.balanceRub,
      });
      const logsRes = await apiV1.getSmsDeliveryLogs(30);
      setLogs(logsRes.logs);
    } catch (err) {
      setTestBanner({
        ok: false,
        text: err instanceof Error ? err.message : 'Ошибка проверки подключения к SMS.ru',
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <section className="restavo-surface space-y-5 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold" style={{ color: 'var(--restavo-heading)' }}>
              SMS.ru · Авторизация гостей (OTP) и сессии
            </h2>
            {config && (
              <span
                className="rounded-md px-2 py-0.5 text-[11px] font-semibold"
                style={{
                  backgroundColor:
                    config.enabled && config.apiIdConfigured
                      ? 'rgba(5,150,105,0.12)'
                      : 'rgba(217,119,6,0.12)',
                  color: config.enabled && config.apiIdConfigured ? '#059669' : '#D97706',
                }}
              >
                {config.enabled && config.apiIdConfigured
                  ? 'Активен'
                  : config.apiIdConfigured
                    ? 'Ключ сохранён (выключен)'
                    : 'Не настроен (503)'}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Реальная доставка одноразовых кодов через SMS.ru без тестовых кодов в ответе. Секрет api_id хранится зашифрованным в Secret Vault.
          </p>
        </div>

        <Switch
          color="indigo"
          checked={enabled}
          onChange={(e) => setEnabled(e.currentTarget.checked)}
          label="Включить SMS.ru"
          aria-label="Включить отправку OTP через SMS.ru"
        />
      </div>

      {loading ? (
        <div className="p-4 text-xs" style={{ color: 'var(--restavo-muted)' }}>
          Загрузка конфигурации SMS.ru…
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Credentials & Settings */}
            <div className="space-y-3 lg:col-span-7">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <label htmlFor="sms-ru-api-id" className="flex items-center gap-1.5 font-medium" style={{ color: 'var(--restavo-heading)' }}>
                      <ShieldKeyholeIcon size={14} />
                      <span>SMS.ru api_id (секрет Vault)</span>
                    </label>
                    {config?.apiIdConfigured && (
                      <span className="font-mono-tabular text-[11px] text-emerald-600">
                        Сохранён: {config.apiIdMasked}
                      </span>
                    )}
                  </div>
                  <input
                    id="sms-ru-api-id"
                    type="password"
                    autoComplete="new-password"
                    value={apiIdInput}
                    onChange={(e) => {
                      setApiIdInput(e.target.value);
                      if (e.target.value) setClearApiId(false);
                    }}
                    placeholder={
                      config?.apiIdConfigured
                        ? 'Оставьте пустым, чтобы не менять текущий ключ'
                        : 'Вставьте api_id из личного кабинета sms.ru'
                    }
                    className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                  {config?.apiIdConfigured && (
                    <div className="mt-2">
                      <ThemedCheckbox
                        id="sms-clear-api-id"
                        checked={clearApiId}
                        onChange={setClearApiId}
                        label="Удалить сохранённый api_id из Vault при сохранении"
                      />
                    </div>
                  )}
                </div>

                <div>
                  <label htmlFor="sms-ru-sender" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Подпись отправителя (sender)
                  </label>
                  <input
                    id="sms-ru-sender"
                    type="text"
                    value={sender}
                    onChange={(e) => setSender(e.target.value)}
                    placeholder="RESTAVO"
                    className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>

                <div>
                  <label htmlFor="sms-ru-url" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    API Base URL
                  </label>
                  <input
                    id="sms-ru-url"
                    type="text"
                    value={apiBaseUrl}
                    onChange={(e) => setApiBaseUrl(e.target.value)}
                    placeholder="https://sms.ru"
                    className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>

                <div>
                  <label htmlFor="sms-limit-phone" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Лимит OTP на номер (в час)
                  </label>
                  <input
                    id="sms-limit-phone"
                    type="number"
                    min={1}
                    max={50}
                    value={otpRateLimitPerPhone}
                    onChange={(e) => setOtpRateLimitPerPhone(Math.max(1, Number(e.target.value)))}
                    className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>

                <div>
                  <label htmlFor="sms-limit-ip" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Лимит OTP с IP/подсети (в час)
                  </label>
                  <input
                    id="sms-limit-ip"
                    type="number"
                    min={3}
                    max={500}
                    value={otpRateLimitPerIp}
                    onChange={(e) => setOtpRateLimitPerIp(Math.max(3, Number(e.target.value)))}
                    className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
              </div>

              <div
                className="flex items-center justify-between gap-2 rounded-xl px-3 py-2.5"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
              >
                <div>
                  <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Обязательная авторизация гостя для чекаута
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Если включено, оформление заказа на витрине требует активной подтверждённой сессии гостя.
                  </div>
                </div>
                <Switch
                  color="indigo"
                  size="xs"
                  checked={requireAuthForCheckout}
                  onChange={(e) => setRequireAuthForCheckout(e.currentTarget.checked)}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave()}
                  className="h-9 rounded-xl px-4 text-xs font-semibold disabled:opacity-50"
                  style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
                >
                  {saving ? 'Сохраняем…' : 'Сохранить настройки SMS.ru'}
                </button>
              </div>
            </div>

            {/* Connection Test */}
            <div className="space-y-3 lg:col-span-5">
              <div
                className="space-y-3 rounded-xl p-4"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
              >
                <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Проверка шлюза SMS.ru
                </div>
                <p className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Без номера проверяет баланс (/my/balance). С номером отправляет реальную тестовую SMS (/sms/send).
                </p>
                <input
                  type="tel"
                  value={testPhone}
                  onChange={(e) => setTestPhone(e.target.value)}
                  placeholder="Телефон для тестовой SMS (опционально)"
                  className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
                <button
                  type="button"
                  disabled={testing}
                  onClick={() => void handleTest()}
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  <RefreshCircleIcon size={15} className={testing ? 'animate-spin' : ''} />
                  <span>{testing ? 'Проверяем…' : testPhone.trim() ? 'Отправить тестовую SMS' : 'Проверить баланс SMS.ru'}</span>
                </button>

                {testBanner && (
                  <div
                    className="flex items-start gap-2 rounded-xl px-3 py-2 text-xs"
                    style={{
                      backgroundColor: testBanner.ok ? 'rgba(22,163,74,0.1)' : 'rgba(220,38,38,0.1)',
                      color: testBanner.ok ? '#15803D' : '#DC2626',
                    }}
                  >
                    {testBanner.ok ? (
                      <CheckCircleIcon size={15} className="mt-0.5 shrink-0" />
                    ) : (
                      <CloseCircleIcon size={15} className="mt-0.5 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="font-semibold">{testBanner.text}</div>
                      {testBanner.balanceRub !== undefined && (
                        <div className="font-mono-tabular mt-0.5 text-[11px]">
                          Баланс: {testBanner.balanceRub.toFixed(2)} ₽
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {config?.lastHealthCheckAt && !testBanner && (
                  <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Последняя проверка: {new Date(config.lastHealthCheckAt).toLocaleString('ru-RU')} (
                    {config.healthStatus === 'ok' ? 'OK' : config.lastHealthError || config.healthStatus})
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Delivery & Rate-Limit Logs */}
          <div className="space-y-2 pt-3" style={{ borderTop: '1px solid var(--restavo-border)' }}>
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Журнал отправок и лимитов SMS ({logs.length})
              </div>
              <button
                type="button"
                onClick={() => void loadAll()}
                className="text-[11px] font-semibold"
                style={{ color: 'var(--restavo-accent)' }}
              >
                Обновить
              </button>
            </div>

            {logs.length === 0 ? (
              <div className="rounded-xl p-4 text-center text-xs" style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                Отправок SMS пока не было.
              </div>
            ) : (
              <div className="max-h-56 overflow-x-auto overflow-y-auto rounded-xl border" style={{ borderColor: 'var(--restavo-border)' }}>
                <table className="w-full text-left text-xs">
                  <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                    <tr className="border-b text-[11px]" style={{ borderColor: 'var(--restavo-border)' }}>
                      <th className="px-3 py-2 font-medium">Время</th>
                      <th className="px-3 py-2 font-medium">Телефон</th>
                      <th className="px-3 py-2 font-medium">Назначение</th>
                      <th className="px-3 py-2 font-medium">Статус</th>
                      <th className="px-3 py-2 font-medium">Детали</th>
                      <th className="px-3 py-2 font-medium">IP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                    {logs.map((log) => (
                      <tr key={log.id}>
                        <td className="font-mono-tabular whitespace-nowrap px-3 py-1.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {log.createdAt}
                        </td>
                        <td className="font-mono-tabular whitespace-nowrap px-3 py-1.5" style={{ color: 'var(--restavo-heading)' }}>
                          {log.phoneDigits}
                        </td>
                        <td className="px-3 py-1.5" style={{ color: 'var(--restavo-text)' }}>
                          {log.purpose}
                        </td>
                        <td
                          className="whitespace-nowrap px-3 py-1.5 font-semibold"
                          style={{
                            color:
                              log.status === 'sent'
                                ? '#059669'
                                : log.status === 'rate_limited'
                                  ? '#D97706'
                                  : '#DC2626',
                          }}
                        >
                          {log.status === 'sent'
                            ? 'Отправлено'
                            : log.status === 'rate_limited'
                              ? 'Лимит'
                              : 'Ошибка'}
                        </td>
                        <td className="max-w-xs truncate px-3 py-1.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {log.providerError || log.providerSmsId || log.providerCode || '—'}
                        </td>
                        <td className="font-mono-tabular whitespace-nowrap px-3 py-1.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {log.ipAddress || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
