import React, { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AppIcon } from '../icons/AppIcon';
import { StarShineIcon } from '../icons/SolarIcons';
import { usePlatform } from '../../context/PlatformContext';
import { apiRequest, getAuthToken } from '../../api/client';
import type { AnalyticsSummarySnapshot } from '../../types/domain';
import { AiStrategistDrawer } from '../common/AiStrategistDrawer';

export function AnalyticsView() {
  const {
    selectedBranchId,
    effectiveRole,
    brandSettings,
    setBrandSettings,
    notifySuccess,
    notifyInfo,
  } = usePlatform();

  const [tab, setTab] = useState<'overview' | 'sla' | 'trackers'>('overview');
  const [aiOpen, setAiOpen] = useState(false);
  const [summary, setSummary] = useState<AnalyticsSummarySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState<'orders' | 'customers' | null>(null);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    try {
      const qs =
        selectedBranchId && selectedBranchId !== 'all'
          ? `?branchId=${encodeURIComponent(selectedBranchId)}`
          : '';
      const res = await apiRequest<{ summary: AnalyticsSummarySnapshot }>(
        `/api/admin/analytics/summary${qs}`,
        { auth: true },
      );
      setSummary(res.summary);
    } catch (err) {
      notifyInfo(
        'Не удалось обновить аналитику',
        err instanceof Error ? err.message : 'Повторите попытку позже',
      );
    } finally {
      setLoading(false);
    }
  }, [selectedBranchId, notifyInfo]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const downloadCsv = async (kind: 'orders' | 'customers') => {
    const token = getAuthToken();
    if (!token) return;
    setExporting(kind);
    try {
      const qs =
        kind === 'orders' && selectedBranchId && selectedBranchId !== 'all'
          ? `?branchId=${encodeURIComponent(selectedBranchId)}`
          : '';
      const response = await fetch(`/api/admin/export/${kind}.csv${qs}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data?.error || `Ошибка выгрузки (${response.status})`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `restavo-${kind}-${stamp}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notifySuccess(
        kind === 'orders' ? 'CSV заказов выгружен' : 'База клиентов выгружена в CSV',
        'Файл готов для открытия в Excel (UTF-8)',
      );
    } catch (err) {
      notifyInfo('Ошибка экспорта CSV', err instanceof Error ? err.message : '');
    } finally {
      setExporting(null);
    }
  };

  const canExportCustomers = effectiveRole === 'SUPER_ADMIN' || effectiveRole === 'OWNER';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Живая аналитика, SLA и экспорт
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Реальные показатели из SQLite по филиалам, воронка витрины, ABC-анализ и выгрузка в Excel
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-xl p-1"
            style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
          >
            {(
              [
                { id: 'overview', label: 'Выручка и воронка' },
                { id: 'sla', label: 'SLA и ABC-анализ' },
                { id: 'trackers', label: 'Счётчики (Метрика / VK)' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
                style={{
                  backgroundColor: tab === t.id ? 'var(--restavo-surface)' : 'transparent',
                  color: tab === t.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                }}
              >
                {t.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => void downloadCsv('orders')}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold whitespace-nowrap disabled:opacity-50"
            style={{
              backgroundColor: 'var(--restavo-surface)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            <AppIcon name="download" size={14} />
            <span>{exporting === 'orders' ? 'Выгрузка…' : 'Заказы CSV'}</span>
          </button>

          {canExportCustomers && (
            <button
              type="button"
              disabled={exporting !== null}
              onClick={() => void downloadCsv('customers')}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold whitespace-nowrap disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-surface)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              <AppIcon name="download" size={14} />
              <span>{exporting === 'customers' ? 'Выгрузка…' : 'Клиенты CSV'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void loadAnalytics()}
            disabled={loading}
            aria-label="Обновить аналитику"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl"
            style={{
              backgroundColor: 'var(--restavo-surface)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            <AppIcon name="refresh" size={14} className={loading ? 'animate-spin' : ''} />
          </button>

          <button
            type="button"
            onClick={() => setAiOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold whitespace-nowrap"
            style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
          >
            <StarShineIcon size={15} />
            <span>Глубокий AI-разбор</span>
          </button>
        </div>
      </div>

      {/* Live KPI Summary Strip */}
      {summary && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="restavo-surface p-4">
            <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Выручка (без отмен)
            </div>
            <div className="font-mono-tabular mt-1 text-xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
              {summary.totalRevenue.toLocaleString('ru-RU')} ₽
            </div>
            <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
              Заказов: <span className="font-mono-tabular font-semibold">{summary.totalOrders}</span> · Отмены:{' '}
              <span className="font-mono-tabular font-semibold">{summary.cancelRatePercent}%</span>
            </div>
          </div>

          <div className="restavo-surface p-4">
            <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Средний чек
            </div>
            <div className="font-mono-tabular mt-1 text-xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
              {summary.avgCheck.toLocaleString('ru-RU')} ₽
            </div>
            <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
              Доставка {summary.deliverySharePercent}% · Самовывоз {100 - summary.deliverySharePercent}%
            </div>
          </div>

          <div className="restavo-surface p-4">
            <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Онлайн-оплата и повторные
            </div>
            <div className="font-mono-tabular mt-1 text-xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
              {summary.onlinePaymentSharePercent}% онлайн
            </div>
            <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
              Повторные гости: <span className="font-mono-tabular font-semibold">{summary.repeatGuestSharePercent}%</span>
            </div>
          </div>

          <div className="restavo-surface p-4">
            <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Рейтинг гостей
            </div>
            <div className="mt-1 flex items-center gap-1.5">
              <AppIcon name="star" size={18} className="fill-amber-400 text-amber-400" />
              <span className="font-mono-tabular text-xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
                {summary.reviewsSummary.avgRating.toFixed(1)}
              </span>
            </div>
            <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
              Опубликовано отзывов: <span className="font-mono-tabular font-semibold">{summary.reviewsSummary.totalCount}</span>
            </div>
          </div>
        </div>
      )}

      {tab === 'overview' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Multi-branch Real Revenue Chart */}
          <section className="restavo-surface lg:col-span-8 p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Выручка по филиалам (живые данные БД, ₽)
                </h3>
                <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  {summary
                    ? `Доставка ${summary.deliverySharePercent}% · Самовывоз ${100 - summary.deliverySharePercent}% · Онлайн-оплата ${summary.onlinePaymentSharePercent}%`
                    : 'Загрузка агрегатов...'}
                </p>
              </div>
            </div>

            <div className="h-[290px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={summary?.branchBreakdown ?? []}
                  margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--restavo-border)" vertical={false} />
                  <XAxis
                    dataKey="branchName"
                    tick={{ fontSize: 12, fill: 'var(--restavo-muted)' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={(v) => `${Number(v).toLocaleString('ru-RU')} ₽`}
                    tick={{ fontSize: 11, fill: 'var(--restavo-muted)' }}
                    axisLine={false}
                    tickLine={false}
                    width={72}
                  />
                  <Tooltip
                    formatter={(val, name) =>
                      name === 'Выручка'
                        ? [`${Number(val ?? 0).toLocaleString('ru-RU')} ₽`, name]
                        : [String(val ?? 0), name]
                    }
                    contentStyle={{
                      backgroundColor: 'var(--restavo-surface)',
                      border: '1px solid var(--restavo-border)',
                      borderRadius: '12px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="revenue" name="Выручка" fill="#4F46E5" radius={[8, 8, 0, 0]} maxBarSize={64} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* Live Funnel Stats */}
          <section className="restavo-surface lg:col-span-4 p-5 space-y-4">
            <div>
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Воронка витрины
              </h3>
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Реальные события витрины и оформленные заказы
              </p>
            </div>

            <div className="space-y-3">
              {(summary?.funnel ?? []).map((row) => (
                <div key={row.key} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span style={{ color: 'var(--restavo-text)' }}>{row.step}</span>
                    <span className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      {row.count.toLocaleString('ru-RU')} ({row.pct}%)
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--restavo-section)' }}>
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{ width: `${Math.max(4, Math.min(100, row.pct))}%`, backgroundColor: 'var(--restavo-accent)' }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Promo & UTM ROI */}
          <section className="restavo-surface lg:col-span-12 p-5">
            <h3 className="mb-3 text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Эффективность акций и промокодов (ROI)
            </h3>
            <div className="divide-y md:hidden" style={{ borderColor: 'var(--restavo-border)' }}>
              {(summary?.promoRoi ?? []).length === 0 ? (
                <div className="py-6 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Нет данных по акциям для выбранного филиала
                </div>
              ) : (
                (summary?.promoRoi ?? []).map((p) => (
                  <div key={p.id} className="space-y-1 py-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {p.title}
                      </span>
                      <span className="font-mono-tabular font-semibold" style={{ color: '#059669' }}>
                        {p.revenueAttributed.toLocaleString('ru-RU')} ₽
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      <span>
                        {p.code ? `Код ${p.code} · ` : ''}Применений: {p.usageCount}
                      </span>
                      <span className="font-mono-tabular">
                        Ср. чек: {p.avgCheck > 0 ? `${p.avgCheck.toLocaleString('ru-RU')} ₽` : '—'}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-xs">
                <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Акция / Код</th>
                    <th className="px-4 py-2.5 text-right font-medium">Применений</th>
                    <th className="px-4 py-2.5 text-right font-medium">Выручка</th>
                    <th className="px-4 py-2.5 text-right font-medium">Средний чек</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                  {(summary?.promoRoi ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center" style={{ color: 'var(--restavo-muted)' }}>
                        Нет данных по акциям для выбранного филиала
                      </td>
                    </tr>
                  ) : (
                    (summary?.promoRoi ?? []).map((p) => (
                      <tr key={p.id}>
                        <td className="px-4 py-2.5 font-medium" style={{ color: 'var(--restavo-heading)' }}>
                          {p.title}
                          {p.code && (
                            <span className="ml-2 font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-accent)' }}>
                              {p.code}
                            </span>
                          )}
                        </td>
                        <td className="font-mono-tabular px-4 py-2.5 text-right">{p.usageCount}</td>
                        <td className="font-mono-tabular px-4 py-2.5 text-right font-semibold" style={{ color: '#059669' }}>
                          {p.revenueAttributed.toLocaleString('ru-RU')} ₽
                        </td>
                        <td className="font-mono-tabular px-4 py-2.5 text-right">
                          {p.avgCheck > 0 ? `${p.avgCheck.toLocaleString('ru-RU')} ₽` : '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {tab === 'sla' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <section className="restavo-surface lg:col-span-6 p-5 space-y-3">
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Операционный SLA по филиалам
            </h3>
            <div className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
              {(summary?.branchBreakdown ?? []).map((b) => (
                <div key={b.branchId} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                  <div>
                    <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      {b.branchName}
                    </div>
                    <div style={{ color: 'var(--restavo-muted)' }}>
                      Заказов: <span className="font-mono-tabular font-semibold">{b.ordersCount}</span> · Средний SLA:{' '}
                      <span className="font-mono-tabular">{b.avgSlaMinutes} мин</span> · Норма готовки:{' '}
                      <span className="font-mono-tabular">{b.prepMinutes} мин</span>
                    </div>
                  </div>
                  <div className="text-right">
                    <div
                      className="font-mono-tabular font-semibold"
                      style={{ color: b.cancelRatePercent > 5 ? '#DC2626' : b.cancelRatePercent > 2 ? '#D97706' : '#059669' }}
                    >
                      Отмены: {b.cancelRatePercent}% ({b.cancelledCount})
                    </div>
                    <div style={{ color: 'var(--restavo-muted)' }}>
                      Причина: {b.topCancelReason}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="restavo-surface lg:col-span-6 p-5 space-y-3">
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Живой ABC-анализ меню (Парето)
            </h3>
            <div className="divide-y md:hidden" style={{ borderColor: 'var(--restavo-border)' }}>
              {(summary?.abcMenu ?? []).map((row) => (
                <div key={row.productId} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="truncate font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      {row.dish}
                    </div>
                    <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      {row.qtySold} шт · {row.revenue.toLocaleString('ru-RU')} ₽ ({row.shareRevenuePct}%)
                    </div>
                  </div>
                  <span
                    className="font-mono-tabular shrink-0 rounded-lg px-2 py-0.5 text-xs font-bold"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      color: row.abc === 'A' ? '#059669' : row.abc === 'B' ? '#2563EB' : '#D97706',
                    }}
                  >
                    {row.abc}
                  </span>
                </div>
              ))}
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-xs">
                <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                  <tr>
                    <th className="px-3 py-2 font-medium">Блюдо</th>
                    <th className="px-3 py-2 text-right font-medium">Шт.</th>
                    <th className="px-3 py-2 text-right font-medium">Выручка</th>
                    <th className="px-3 py-2 text-right font-medium">Доля</th>
                    <th className="px-3 py-2 text-right font-medium">Группа</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                  {(summary?.abcMenu ?? []).map((row) => (
                    <tr key={row.productId}>
                      <td className="px-3 py-2.5 font-medium" style={{ color: 'var(--restavo-heading)' }}>
                        {row.dish}
                      </td>
                      <td className="font-mono-tabular px-3 py-2.5 text-right">{row.qtySold}</td>
                      <td className="font-mono-tabular px-3 py-2.5 text-right">
                        {row.revenue.toLocaleString('ru-RU')} ₽
                      </td>
                      <td className="font-mono-tabular px-3 py-2.5 text-right">{row.shareRevenuePct}%</td>
                      <td
                        className="font-mono-tabular px-3 py-2.5 text-right font-bold"
                        style={{ color: row.abc === 'A' ? '#059669' : row.abc === 'B' ? '#2563EB' : '#D97706' }}
                      >
                        {row.abc}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {tab === 'trackers' && (
        <section className="restavo-surface max-w-2xl p-5 space-y-4">
          <div>
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Счётчики и нативная E-commerce аналитика
            </h3>
            <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Витрина автоматически фиксирует воронку в базе и передаёт события detail, add и purchase в Яндекс.Метрику и VK Пиксель
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="ym-id" className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                ID счётчика Яндекс.Метрики
              </label>
              <input
                id="ym-id"
                type="text"
                value={brandSettings.yandexMetrikaId}
                onChange={(e) => setBrandSettings((prev) => ({ ...prev, yandexMetrikaId: e.target.value }))}
                className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm outline-none"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              />
            </div>
            <div>
              <label htmlFor="vk-id" className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                ID VK Пикселя (Ретаргетинг)
              </label>
              <input
                id="vk-id"
                type="text"
                value={brandSettings.vkPixelId}
                onChange={(e) => setBrandSettings((prev) => ({ ...prev, vkPixelId: e.target.value }))}
                className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm outline-none"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => notifySuccess('Счётчики сохранены', 'E-commerce события активны на витрине')}
            className="h-9 rounded-xl px-4 text-xs font-semibold"
            style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
          >
            Сохранить счётчики
          </button>
        </section>
      )}

      <AiStrategistDrawer opened={aiOpen} onClose={() => setAiOpen(false)} />
    </div>
  );
}
