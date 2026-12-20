import React, { useCallback, useEffect, useState } from 'react';
import { apiV1 } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import type {
  SecurityAnomalyCategory,
  SecurityAnomalyEvent,
  SecurityDefenseConfig,
  SsrfCheckResult,
} from '../../types/domain';
import { RefreshCircleIcon, ShieldCheckIcon } from '../icons/SolarIcons';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';
import { ThemedSelect } from '../ui/ThemedSelect';

const BUCKET_LABELS: Record<keyof SecurityDefenseConfig['rateLimits'], { title: string; hint: string }> = {
  auth: { title: 'Вход и восстановление пароля', hint: '/api/auth/login, password-reset' },
  otp: { title: 'OTP / 2FA и Step-Up', hint: '/api/auth/mfa/*, /api/auth/step-up' },
  checkout: { title: 'Публичный чекаут и заказы', hint: '/api/public/orders' },
  webhooks: { title: 'Входящие вебхуки', hint: '/api/webhooks/*' },
  admin: { title: 'Админ-операции', hint: '/api/admin/*' },
};

const ANOMALY_CATEGORY_LABELS: Record<SecurityAnomalyCategory, string> = {
  rate_limit_exceeded: 'Rate Limit',
  ssrf_blocked: 'SSRF',
  branch_scope_violation: 'Branch Scope',
  permission_denied: 'RBAC',
  webhook_replay: 'Replay',
  upload_rejected: 'Upload',
};

const SSRF_PRESETS = [
  'http://127.0.0.1:8080/internal',
  'http://169.254.169.254/latest/meta-data/',
  'https://hooks.restavo.ru/orders/callback',
];

function formatTimeRu(iso: string): string {
  try {
    return new Date(iso).toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function ApiDefensePanel() {
  const { notifySuccess } = usePlatform();

  const [config, setConfig] = useState<SecurityDefenseConfig | null>(null);
  const [anomalies, setAnomalies] = useState<SecurityAnomalyEvent[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<SecurityAnomalyCategory | 'all'>('all');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // SSRF test state
  const [ssrfUrl, setSsrfUrl] = useState('http://169.254.169.254/latest/meta-data/');
  const [ssrfTesting, setSsrfTesting] = useState(false);
  const [ssrfResult, setSsrfResult] = useState<SsrfCheckResult | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiV1.getSecurityDefense();
      setConfig(data.config);
      setAnomalies(data.anomalies);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить настройки защиты API.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleFilterChange = async (nextCategory: string) => {
    const typed = nextCategory as SecurityAnomalyCategory | 'all';
    setCategoryFilter(typed);
    try {
      const res = await apiV1.listSecurityAnomalies(typed, 80);
      setAnomalies(res.anomalies);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отфильтровать журнал.');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!config) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiV1.saveSecurityDefense(config);
      setConfig(res.config);
      setAnomalies(res.anomalies);
      notifySuccess('Защита API сохранена', 'Новые лимиты и защитные политики активны');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить настройки.');
    } finally {
      setSaving(false);
    }
  };

  const handleTestSsrf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ssrfUrl.trim()) return;
    setSsrfTesting(true);
    setError(null);
    try {
      const res = await apiV1.testSsrfUrl(ssrfUrl.trim());
      setSsrfResult(res.result);
      setAnomalies(res.anomalies);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка проверки URL.');
    } finally {
      setSsrfTesting(false);
    }
  };

  const updateBucket = (
    bucket: keyof SecurityDefenseConfig['rateLimits'],
    field: 'windowSec' | 'maxRequests',
    value: number,
  ) => {
    setConfig((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        rateLimits: {
          ...prev.rateLimits,
          [bucket]: {
            ...prev.rateLimits[bucket],
            [field]: Math.max(1, value || 1),
          },
        },
      };
    });
  };

  if (loading && !config) {
    return (
      <div className="restavo-surface p-6 text-sm" style={{ color: 'var(--restavo-muted)' }}>
        Загрузка параметров защиты API…
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {error && (
        <div
          role="alert"
          className="rounded-xl px-4 py-2.5 text-xs font-medium"
          style={{
            backgroundColor: 'rgba(220, 38, 38, 0.1)',
            border: '1px solid rgba(220, 38, 38, 0.25)',
            color: '#DC2626',
          }}
        >
          {error}
        </div>
      )}

      {config && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Rate Limits & Defense Toggles */}
          <form onSubmit={handleSave} className="restavo-surface lg:col-span-7 p-5 space-y-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheckIcon className="h-5 w-5" style={{ color: 'var(--restavo-accent)' }} />
                <div>
                  <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Эшелонированная защита API (Defense in Depth)
                  </h3>
                  <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Заголовки CSP/HSTS, дифференцированные лимиты, SSRF-фильтр, проверка magic-bytes и анти-повтор вебхуков.
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div
                className="rounded-xl p-3"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
              >
                <ThemedCheckbox
                  size="sm"
                  checked={config.cspEnabled}
                  onChange={(checked) => setConfig({ ...config, cspEnabled: checked })}
                  label="Заголовки CSP и X-Content-Type-Options"
                />
              </div>
              <div
                className="rounded-xl p-3"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
              >
                <ThemedCheckbox
                  size="sm"
                  checked={config.ssrfBlockPrivateNetworks}
                  onChange={(checked) => setConfig({ ...config, ssrfBlockPrivateNetworks: checked })}
                  label="SSRF-блокировка приватных IP и metadata"
                />
              </div>
              <div
                className="rounded-xl p-3"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
              >
                <ThemedCheckbox
                  size="sm"
                  checked={config.strictUploadMagicBytes}
                  onChange={(checked) => setConfig({ ...config, strictUploadMagicBytes: checked })}
                  label="Строгая проверка magic-bytes и SVG XSS"
                />
              </div>
              <div
                className="flex items-center justify-between gap-2 rounded-xl px-3 py-2"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
              >
                <span className="text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                  Окно анти-повтора (сек)
                </span>
                <input
                  type="number"
                  min={60}
                  max={86400}
                  value={config.webhookReplayWindowSec}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      webhookReplayWindowSec: Math.max(60, Number(e.target.value) || 600),
                    })
                  }
                  className="font-mono-tabular h-8 w-24 rounded-lg px-2 text-right text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--restavo-muted)' }}>
                Лимиты частоты запросов (Sliding Window)
              </div>
              <div className="space-y-2">
                {(Object.keys(BUCKET_LABELS) as (keyof SecurityDefenseConfig['rateLimits'])[]).map((bucket) => (
                  <div
                    key={bucket}
                    className="grid grid-cols-1 gap-2 rounded-xl p-3 sm:grid-cols-12 sm:items-center"
                    style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                  >
                    <div className="sm:col-span-6">
                      <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {BUCKET_LABELS[bucket].title}
                      </div>
                      <div className="font-mono text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        {BUCKET_LABELS[bucket].hint}
                      </div>
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                        Макс. запросов
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={config.rateLimits[bucket].maxRequests}
                        onChange={(e) => updateBucket(bucket, 'maxRequests', Number(e.target.value))}
                        className="font-mono-tabular mt-0.5 h-8 w-full rounded-lg px-2 text-xs outline-none"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                        Окно (сек)
                      </label>
                      <input
                        type="number"
                        min={5}
                        value={config.rateLimits[bucket].windowSec}
                        onChange={(e) => updateBucket(bucket, 'windowSec', Number(e.target.value))}
                        className="font-mono-tabular mt-0.5 h-8 w-full rounded-lg px-2 text-xs outline-none"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="h-10 rounded-xl px-5 text-xs font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-accent)',
                  color: 'var(--restavo-accent-contrast)',
                }}
              >
                {saving ? 'Сохранение…' : 'Сохранить политику защиты'}
              </button>
            </div>
          </form>

          {/* SSRF Live Tester */}
          <form onSubmit={handleTestSsrf} className="restavo-surface lg:col-span-5 p-5 space-y-4 h-fit">
            <div>
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Проверка исходящих URL (SSRF Guard)
              </h3>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Проверьте любой URL вебхука перед сохранением: фильтр блокирует loopback, RFC 1918, IPv6 ULA и облачный metadata-сервис.
              </p>
            </div>

            <div className="space-y-2">
              <input
                type="text"
                value={ssrfUrl}
                onChange={(e) => setSsrfUrl(e.target.value)}
                placeholder="https://example.com/webhook"
                className="font-mono h-10 w-full rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
              <div className="flex flex-wrap gap-1.5">
                {SSRF_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setSsrfUrl(preset)}
                    className="rounded-lg px-2 py-1 font-mono text-[11px] transition-colors"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-muted)',
                    }}
                  >
                    {preset.replace(/^https?:\/\//, '').slice(0, 26)}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={ssrfTesting}
              className="h-10 w-full rounded-xl text-xs font-semibold disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              {ssrfTesting ? 'Проверка…' : 'Проверить URL'}
            </button>

            {ssrfResult && (
              <div
                className="rounded-xl p-3.5 text-xs space-y-1"
                style={{
                  backgroundColor: ssrfResult.allowed
                    ? 'rgba(16, 185, 129, 0.09)'
                    : 'rgba(220, 38, 38, 0.09)',
                  border: `1px solid ${ssrfResult.allowed ? 'rgba(16, 185, 129, 0.28)' : 'rgba(220, 38, 38, 0.28)'}`,
                }}
              >
                <div
                  className="font-bold"
                  style={{ color: ssrfResult.allowed ? '#059669' : '#DC2626' }}
                >
                  {ssrfResult.allowed ? 'URL разрешён для исходящего запроса' : 'Запрос заблокирован SSRF-фильтром'}
                </div>
                <div style={{ color: 'var(--restavo-heading)' }}>{ssrfResult.reason}</div>
                {ssrfResult.normalizedHost && (
                  <div className="font-mono text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Host: {ssrfResult.normalizedHost}
                  </div>
                )}
              </div>
            )}
          </form>
        </div>
      )}

      {/* Security Anomalies Table */}
      <section className="restavo-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Журнал аномалий безопасности ({anomalies.length})
            </h3>
            <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Фиксируются блокировки Rate Limit, попытки SSRF, нарушения Branch Scope, отказы RBAC и повторы вебхуков.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-48">
              <ThemedSelect
                value={categoryFilter}
                onChange={(val) => void handleFilterChange(val)}
                options={[
                  { value: 'all', label: 'Все категории' },
                  { value: 'rate_limit_exceeded', label: 'Rate Limit' },
                  { value: 'ssrf_blocked', label: 'SSRF' },
                  { value: 'branch_scope_violation', label: 'Branch Scope' },
                  { value: 'permission_denied', label: 'RBAC' },
                  { value: 'webhook_replay', label: 'Replay вебхуков' },
                  { value: 'upload_rejected', label: 'Загрузка файлов' },
                ]}
              />
            </div>
            <button
              type="button"
              onClick={() => void loadData()}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              <RefreshCircleIcon className="h-4 w-4" />
            </button>
          </div>
        </div>

        {anomalies.length === 0 ? (
          <div className="rounded-xl p-4 text-xs" style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
            Аномалии безопасности не зафиксированы.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--restavo-border)', color: 'var(--restavo-muted)' }}>
                  <th className="py-2 pr-3 font-medium">Время</th>
                  <th className="py-2 pr-3 font-medium">Категория</th>
                  <th className="py-2 pr-3 font-medium">Маршрут / IP</th>
                  <th className="py-2 font-medium">Подробности</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                {anomalies.map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
                      {formatTimeRu(ev.createdAt)}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap font-semibold" style={{ color: ev.severity === 'critical' ? '#DC2626' : 'var(--restavo-heading)' }}>
                      {ANOMALY_CATEGORY_LABELS[ev.category] ?? ev.category}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      <div>{ev.path || '—'}</div>
                      <div>{ev.ipAddress || '—'}</div>
                    </td>
                    <td className="py-2.5" style={{ color: 'var(--restavo-heading)' }}>
                      {ev.details}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
