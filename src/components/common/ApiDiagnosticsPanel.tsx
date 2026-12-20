import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiV1 } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import type { ApiContour, ApiDiagnosticsPayload, ApiErrorCategory } from '../../types/domain';
import {
  CodeSquareIcon,
  CopyIcon,
  DownloadMinimalisticIcon,
  RefreshCircleIcon,
  ShieldCheckIcon,
} from '../icons/SolarIcons';

const CONTOUR_LABELS: Record<'all' | ApiContour, string> = {
  all: 'Все контуры',
  public: 'Public',
  admin: 'Admin',
  system: 'System',
  integration: 'Integration',
};

const AUTH_LABELS: Record<'public' | 'authenticated' | 'super_admin', string> = {
  public: 'Публичный',
  authenticated: 'Сессия админки',
  super_admin: 'Супер-админ',
};

const CATEGORY_LABELS: Record<string, string> = {
  all: 'Все категории',
  validation: 'Валидация (422)',
  conflict: 'Конфликт (409)',
  auth: 'Авторизация (401)',
  forbidden: 'Доступ (403)',
  not_found: 'Не найдено (404)',
  business: 'Бизнес-правило (400)',
  rate_limit: 'Лимит (429)',
  internal: 'Серверная (500)',
};

function formatRuDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function ApiDiagnosticsPanel() {
  const { notifySuccess, notifyInfo } = usePlatform();
  const [data, setData] = useState<ApiDiagnosticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters for API error log
  const [requestIdFilter, setRequestIdFilter] = useState('');
  const [codeFilter, setCodeFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | ApiErrorCategory>('all');

  // Contour filter for contracts table
  const [contourFilter, setContourFilter] = useState<'all' | ApiContour>('all');

  // Configurable idempotency TTL setting
  const [ttlHoursInput, setTtlHoursInput] = useState<string>('24');
  const [savingSettings, setSavingSettings] = useState(false);
  const [purging, setPurging] = useState(false);

  // Inline OpenAPI 3.1 viewer (never uses window.open for iframe safety)
  const [openApiVisible, setOpenApiVisible] = useState(false);
  const [openApiJson, setOpenApiJson] = useState<string | null>(null);
  const [openApiLoading, setOpenApiLoading] = useState(false);

  const loadDiagnostics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const payload = await apiV1.getApiDiagnostics({
        requestId: requestIdFilter.trim() || undefined,
        code: codeFilter.trim() || undefined,
        category: categoryFilter === 'all' ? undefined : categoryFilter,
        limit: 50,
      });
      setData(payload);
      setTtlHoursInput(String(payload.config.idempotencyTtlHours));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить диагностику API.');
    } finally {
      setLoading(false);
    }
  }, [requestIdFilter, codeFilter, categoryFilter]);

  useEffect(() => {
    void loadDiagnostics();
  }, [loadDiagnostics]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseInt(ttlHoursInput, 10);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 168) {
      notifyInfo('Некорректный TTL', 'Укажите целое число часов от 1 до 168 (7 суток).');
      return;
    }
    setSavingSettings(true);
    try {
      const res = await apiV1.updateApiSettings({ idempotencyTtlHours: parsed });
      setData((prev) => (prev ? { ...prev, config: res.config } : prev));
      setTtlHoursInput(String(res.config.idempotencyTtlHours));
      notifySuccess(
        'Настройки API сохранены',
        `Время жизни ключей идемпотентности установлено: ${res.config.idempotencyTtlHours} ч`,
      );
    } catch (err) {
      notifyInfo(
        'Не удалось сохранить настройки',
        err instanceof Error ? err.message : 'Ошибка сохранения параметров API.',
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const handlePurgeExpired = async () => {
    setPurging(true);
    try {
      const res = await apiV1.purgeExpiredIdempotency();
      setData((prev) => (prev ? { ...prev, idempotencyStats: res.idempotencyStats } : prev));
      notifySuccess(
        'Очистка завершена',
        res.purgedCount > 0
          ? `Удалено истёкших ключей идемпотентности: ${res.purgedCount}`
          : 'Истёкших ключей идемпотентности не найдено.',
      );
    } catch (err) {
      notifyInfo(
        'Ошибка очистки',
        err instanceof Error ? err.message : 'Не удалось очистить ключи идемпотентности.',
      );
    } finally {
      setPurging(false);
    }
  };

  const handleToggleOpenApi = async () => {
    if (openApiVisible) {
      setOpenApiVisible(false);
      return;
    }
    setOpenApiVisible(true);
    if (openApiJson) return;
    setOpenApiLoading(true);
    try {
      const spec = await apiV1.getOpenApiSpec();
      setOpenApiJson(JSON.stringify(spec, null, 2));
    } catch (err) {
      notifyInfo(
        'Ошибка загрузки OpenAPI',
        err instanceof Error ? err.message : 'Не удалось получить спецификацию OpenAPI 3.1.',
      );
      setOpenApiVisible(false);
    } finally {
      setOpenApiLoading(false);
    }
  };

  const handleDownloadOpenApi = async () => {
    try {
      const raw = openApiJson ?? JSON.stringify(await apiV1.getOpenApiSpec(), null, 2);
      if (!openApiJson) setOpenApiJson(raw);
      const blob = new Blob([raw], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'restavo-openapi-3.1.json';
      a.click();
      URL.revokeObjectURL(url);
      notifySuccess('OpenAPI 3.1.0 скачан', 'Спецификация сохранена в файл restavo-openapi-3.1.json');
    } catch (err) {
      notifyInfo(
        'Ошибка выгрузки OpenAPI',
        err instanceof Error ? err.message : 'Не удалось скачать спецификацию.',
      );
    }
  };

  const handleCopyOpenApi = async () => {
    if (!openApiJson) return;
    try {
      await navigator.clipboard.writeText(openApiJson);
      notifySuccess('Скопировано', 'Спецификация OpenAPI 3.1.0 скопирована в буфер обмена.');
    } catch {
      notifyInfo('Буфер недоступен', 'Скопируйте текст вручную из области просмотра.');
    }
  };

  const filteredContracts = useMemo(() => {
    if (!data) return [];
    if (contourFilter === 'all') return data.contracts;
    return data.contracts.filter((c) => c.contour === contourFilter);
  }, [data, contourFilter]);

  const zodValidatedCount = useMemo(
    () => (data ? data.contracts.filter((c) => c.validatedByZod).length : 0),
    [data],
  );

  const totalErrorsRecorded = useMemo(() => {
    if (!data) return 0;
    return Object.values(data.errorCountsByCategory).reduce((sum, n) => sum + n, 0);
  }, [data]);

  return (
    <div className="space-y-5">
      {/* Header card + action bar */}
      <section className="restavo-surface p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <CodeSquareIcon size={20} style={{ color: 'var(--restavo-accent)' }} />
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                API-платформа, контракты OpenAPI 3.1 и диагностика
              </h3>
            </div>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--restavo-muted)' }}>
              Единый версионированный REST API (<span className="font-mono-tabular">/api/v1</span>), runtime-валидация Zod,
              идемпотентность в PostgreSQL и оптимистичная блокировка по ревизии (<span className="font-mono-tabular">If-Match</span>).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleToggleOpenApi}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors"
              style={{
                backgroundColor: 'var(--restavo-section)',
                color: 'var(--restavo-heading)',
                border: '1px solid var(--restavo-border)',
              }}
            >
              <CodeSquareIcon size={15} />
              {openApiVisible ? 'Скрыть OpenAPI' : 'Открыть OpenAPI 3.1'}
            </button>
            <button
              type="button"
              onClick={handleDownloadOpenApi}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors"
              style={{
                backgroundColor: 'var(--restavo-section)',
                color: 'var(--restavo-heading)',
                border: '1px solid var(--restavo-border)',
              }}
            >
              <DownloadMinimalisticIcon size={15} />
              Скачать JSON
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadDiagnostics()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              <RefreshCircleIcon size={15} />
              {loading ? 'Обновление…' : 'Обновить'}
            </button>
          </div>
        </div>

        {error && (
          <div
            className="rounded-xl p-3 text-xs font-medium"
            style={{
              backgroundColor: 'rgba(220, 38, 38, 0.08)',
              border: '1px solid rgba(220, 38, 38, 0.25)',
              color: '#dc2626',
            }}
          >
            {error}
          </div>
        )}

        {/* Hairline 4-KPI strip */}
        {data && (
          <div
            className="grid grid-cols-1 gap-px overflow-hidden rounded-xl sm:grid-cols-2 lg:grid-cols-4"
            style={{
              backgroundColor: 'var(--restavo-border)',
              border: '1px solid var(--restavo-border)',
            }}
          >
            <div className="p-3.5" style={{ backgroundColor: 'var(--restavo-surface)' }}>
              <div className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Каноническая версия API
              </div>
              <div
                className="mt-1 font-mono-tabular text-lg font-bold"
                style={{ color: 'var(--restavo-heading)' }}
              >
                {data.canonicalPrefix} · v{data.apiVersion}
              </div>
              <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                OpenAPI {data.openApiVersion} (живая генерация)
              </div>
            </div>

            <div className="p-3.5" style={{ backgroundColor: 'var(--restavo-surface)' }}>
              <div className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Документированные маршруты
              </div>
              <div
                className="mt-1 font-mono-tabular text-lg font-bold"
                style={{ color: 'var(--restavo-heading)' }}
              >
                {data.contractsCount}
              </div>
              <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Zod-контрактов: {zodValidatedCount}
              </div>
            </div>

            <div className="p-3.5" style={{ backgroundColor: 'var(--restavo-surface)' }}>
              <div className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Ключи идемпотентности
              </div>
              <div
                className="mt-1 font-mono-tabular text-lg font-bold"
                style={{ color: 'var(--restavo-heading)' }}
              >
                {data.idempotencyStats.activeKeys}
                <span className="ml-1.5 text-xs font-normal" style={{ color: 'var(--restavo-muted)' }}>
                  активных
                </span>
              </div>
              <div className="mt-0.5 text-[11px] font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
                Всего: {data.idempotencyStats.totalKeys} · истекло: {data.idempotencyStats.expiredKeys}
              </div>
            </div>

            <div className="p-3.5" style={{ backgroundColor: 'var(--restavo-surface)' }}>
              <div className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Ошибки API в журнале
              </div>
              <div
                className="mt-1 font-mono-tabular text-lg font-bold"
                style={{ color: 'var(--restavo-heading)' }}
              >
                {totalErrorsRecorded}
              </div>
              <div className="mt-0.5 text-[11px] font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
                Валидация: {data.errorCountsByCategory.validation ?? 0} · конфликты: {data.errorCountsByCategory.conflict ?? 0}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Inline OpenAPI 3.1.0 Viewer */}
      {openApiVisible && (
        <section className="restavo-surface p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Спецификация OpenAPI 3.1.0 (<span className="font-mono-tabular">/api/v1/admin/ops/openapi.json</span>)
              </h4>
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Схемы запросов генерируются напрямую из активных Zod-контрактов сервера.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!openApiJson}
                onClick={() => void handleCopyOpenApi()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  color: 'var(--restavo-heading)',
                  border: '1px solid var(--restavo-border)',
                }}
              >
                <CopyIcon size={14} />
                Копировать
              </button>
              <button
                type="button"
                onClick={() => setOpenApiVisible(false)}
                className="h-8 rounded-lg px-2.5 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  color: 'var(--restavo-muted)',
                  border: '1px solid var(--restavo-border)',
                }}
              >
                Свернуть
              </button>
            </div>
          </div>

          {openApiLoading ? (
            <div className="restavo-section-bg p-4 text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Формирование OpenAPI 3.1.0 из Zod-схем…
            </div>
          ) : (
            <pre
              className="max-h-96 overflow-auto rounded-xl p-3.5 font-mono-tabular text-[11px] leading-relaxed"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-text)',
              }}
            >
              {openApiJson}
            </pre>
          )}
        </section>
      )}

      {/* Settings + Idempotency Maintenance */}
      {data && (
        <section className="restavo-surface p-5">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <form onSubmit={handleSaveSettings} className="lg:col-span-7 space-y-3">
              <div className="flex items-center gap-2">
                <ShieldCheckIcon size={18} style={{ color: 'var(--restavo-accent)' }} />
                <h4 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Политика идемпотентности (PostgreSQL)
                </h4>
              </div>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--restavo-muted)' }}>
                Повторные запросы создания заказа или начисления бонусов с одинаковым заголовком{' '}
                <span className="font-mono-tabular">Idempotency-Key</span> возвращают сохранённый ответ без дублирования
                операций. Изменение тела запроса при том же ключе отклоняется с кодом <span className="font-mono-tabular">409</span>.
              </p>

              <div className="flex flex-wrap items-end gap-3 pt-1">
                <label className="space-y-1">
                  <span className="block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                    TTL ключей идемпотентности (часов, 1–168)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={168}
                    value={ttlHoursInput}
                    onChange={(e) => setTtlHoursInput(e.target.value)}
                    className="h-9 w-40 rounded-xl px-3 font-mono-tabular text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </label>

                <button
                  type="submit"
                  disabled={savingSettings}
                  className="h-9 rounded-xl px-4 text-xs font-semibold disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--restavo-accent)',
                    color: 'var(--restavo-accent-contrast)',
                  }}
                >
                  {savingSettings ? 'Сохранение…' : 'Сохранить TTL'}
                </button>
              </div>
            </form>

            <div
              className="lg:col-span-5 flex flex-col justify-between gap-3 rounded-xl p-4"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
              }}
            >
              <div className="space-y-1">
                <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Обслуживание таблицы <span className="font-mono-tabular">idempotency_keys</span>
                </div>
                <div className="font-mono-tabular text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Завершено: {data.idempotencyStats.completedKeys} · В обработке: {data.idempotencyStats.inProgressKeys} · Истекло: {data.idempotencyStats.expiredKeys}
                </div>
              </div>

              <button
                type="button"
                disabled={purging}
                onClick={() => void handlePurgeExpired()}
                className="inline-flex h-9 w-fit items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-surface)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                {purging ? 'Очистка…' : 'Очистить истёкшие ключи'}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Recent API Errors Table with live filters */}
      <section className="restavo-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Журнал ошибок API и трассировка по Request ID
            </h4>
            <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Автоматическая фиксация ошибок валидации (422), конфликтов ревизии (409) и отказов доступа. Тела запросов и секреты не сохраняются.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <input
            type="text"
            value={requestIdFilter}
            onChange={(e) => setRequestIdFilter(e.target.value)}
            placeholder="Фильтр по X-Request-Id…"
            className="h-9 rounded-xl px-3 font-mono-tabular text-xs outline-none"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          />
          <input
            type="text"
            value={codeFilter}
            onChange={(e) => setCodeFilter(e.target.value)}
            placeholder="Код ошибки (например, REVISION_CONFLICT)…"
            className="h-9 rounded-xl px-3 font-mono-tabular text-xs outline-none"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          />
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'all' | ApiErrorCategory)}
            className="h-9 rounded-xl px-3 text-xs font-medium outline-none"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <div
          className="overflow-x-auto rounded-xl"
          style={{ border: '1px solid var(--restavo-border)' }}
        >
          <table className="w-full min-w-[720px] border-collapse text-left text-xs">
            <thead>
              <tr
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  borderBottom: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-muted)',
                }}
              >
                <th className="px-3 py-2.5 font-semibold">Время</th>
                <th className="px-3 py-2.5 font-semibold">Request ID</th>
                <th className="px-3 py-2.5 font-semibold">Маршрут</th>
                <th className="px-3 py-2.5 font-semibold">Код / HTTP</th>
                <th className="px-3 py-2.5 font-semibold">Описание</th>
              </tr>
            </thead>
            <tbody>
              {!data || data.recentErrors.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-6 text-center text-xs"
                    style={{ color: 'var(--restavo-muted)' }}
                  >
                    Ошибок API по выбранным фильтрам не зафиксировано.
                  </td>
                </tr>
              ) : (
                data.recentErrors.map((ev) => (
                  <tr
                    key={ev.id}
                    style={{ borderBottom: '1px solid var(--restavo-border)' }}
                  >
                    <td
                      className="px-3 py-2.5 font-mono-tabular whitespace-nowrap"
                      style={{ color: 'var(--restavo-muted)' }}
                    >
                      {formatRuDateTime(ev.createdAt)}
                    </td>
                    <td
                      className="px-3 py-2.5 font-mono-tabular whitespace-nowrap"
                      style={{ color: 'var(--restavo-heading)' }}
                    >
                      {ev.requestId.slice(0, 14)}
                    </td>
                    <td className="px-3 py-2.5 font-mono-tabular whitespace-nowrap">
                      <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {ev.method}
                      </span>{' '}
                      <span style={{ color: 'var(--restavo-muted)' }}>{ev.path}</span>
                    </td>
                    <td className="px-3 py-2.5 font-mono-tabular whitespace-nowrap">
                      <span
                        className="font-semibold"
                        style={{
                          color:
                            ev.statusCode >= 500
                              ? '#dc2626'
                              : ev.statusCode === 409
                                ? '#d97706'
                                : 'var(--restavo-heading)',
                        }}
                      >
                        {ev.statusCode}
                      </span>{' '}
                      <span style={{ color: 'var(--restavo-muted)' }}>{ev.errorCode}</span>
                    </td>
                    <td className="px-3 py-2.5" style={{ color: 'var(--restavo-text)' }}>
                      <div>{ev.message}</div>
                      {ev.fieldErrors && ev.fieldErrors.length > 0 && (
                        <div className="mt-1 font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          Поля: {ev.fieldErrors.map((f) => `${f.field} (${f.message})`).join('; ')}
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Documented API Route Contracts Matrix */}
      {data && (
        <section className="restavo-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Реестр контрактов REST API ({filteredContracts.length})
              </h4>
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Каждый маршрут из реестра проверен на соответствие реальным обработчикам Express и схеме OpenAPI 3.1.0.
              </p>
            </div>

            <div
              className="inline-flex flex-wrap gap-1 rounded-xl p-1"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
              }}
            >
              {(['all', 'public', 'admin', 'system', 'integration'] as const).map((contour) => (
                <button
                  key={contour}
                  type="button"
                  onClick={() => setContourFilter(contour)}
                  className="rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors"
                  style={{
                    backgroundColor:
                      contourFilter === contour ? 'var(--restavo-surface)' : 'transparent',
                    color:
                      contourFilter === contour ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                  }}
                >
                  {CONTOUR_LABELS[contour]}
                </button>
              ))}
            </div>
          </div>

          <div
            className="overflow-x-auto rounded-xl"
            style={{ border: '1px solid var(--restavo-border)' }}
          >
            <table className="w-full min-w-[760px] border-collapse text-left text-xs">
              <thead>
                <tr
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    borderBottom: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-muted)',
                  }}
                >
                  <th className="px-3 py-2.5 font-semibold">Метод и путь</th>
                  <th className="px-3 py-2.5 font-semibold">Доступ</th>
                  <th className="px-3 py-2.5 font-semibold">Механизмы защиты</th>
                  <th className="px-3 py-2.5 font-semibold">Назначение</th>
                </tr>
              </thead>
              <tbody>
                {filteredContracts.map((c) => {
                  const caps: string[] = [];
                  if (c.validatedByZod) caps.push('Zod');
                  if (c.idempotent) caps.push('Idempotency-Key');
                  if (c.optimisticConcurrency) caps.push('If-Match');
                  if (c.paginated) caps.push('Пагинация');

                  return (
                    <tr key={c.id} style={{ borderBottom: '1px solid var(--restavo-border)' }}>
                      <td className="px-3 py-2.5 font-mono-tabular whitespace-nowrap">
                        <span
                          className="mr-2 font-bold"
                          style={{ color: 'var(--restavo-accent)' }}
                        >
                          {c.method}
                        </span>
                        <span style={{ color: 'var(--restavo-heading)' }}>{c.path}</span>
                      </td>
                      <td
                        className="px-3 py-2.5 whitespace-nowrap"
                        style={{ color: 'var(--restavo-muted)' }}
                      >
                        {AUTH_LABELS[c.auth]}
                      </td>
                      <td
                        className="px-3 py-2.5 font-mono-tabular whitespace-nowrap"
                        style={{ color: 'var(--restavo-heading)' }}
                      >
                        {caps.length > 0 ? caps.join(' · ') : '—'}
                      </td>
                      <td className="px-3 py-2.5" style={{ color: 'var(--restavo-text)' }}>
                        {c.summary}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
