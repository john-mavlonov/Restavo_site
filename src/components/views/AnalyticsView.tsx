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
import { ThemedSelect } from '../ui/ThemedSelect';
import { usePlatform } from '../../context/PlatformContext';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import { apiV1, getAuthToken } from '../../api/client';
import type {
  AnalyticsPeriodKey,
  AnalyticsSummarySnapshot,
  FinancialReportResponse,
} from '../../types/domain';
import { AiStrategistDrawer } from '../common/AiStrategistDrawer';

const PERIOD_OPTIONS: { value: AnalyticsPeriodKey; label: string }[] = [
  { value: 'all', label: 'За всё время' },
  { value: 'today', label: 'Сегодня' },
  { value: '7d', label: 'Последние 7 дней' },
  { value: '30d', label: 'Последние 30 дней' },
  { value: '90d', label: 'Последние 90 дней' },
];

export function AnalyticsView() {
  const {
    selectedBranchId,
    effectiveRole,
    brandSettings,
    setBrandSettings,
    notifySuccess,
    notifyInfo,
  } = usePlatform();

  const [tab, setTab] = usePersistedTab<'overview' | 'finance' | 'sla' | 'trackers'>({
    storageKey: 'analytics_tab',
    queryParam: 'tab',
    defaultValue: 'overview',
    allowedValues: ['overview', 'finance', 'sla', 'trackers'],
  });
  const [period, setPeriod] = useState<AnalyticsPeriodKey>('all');
  const [aiOpen, setAiOpen] = useState(false);
  const [summary, setSummary] = useState<AnalyticsSummarySnapshot | null>(null);
  const [financeReport, setFinanceReport] = useState<FinancialReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [rebuildingSnapshots, setRebuildingSnapshots] = useState(false);
  const [exporting, setExporting] = useState<'orders' | 'customers' | 'finance' | null>(null);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    try {
      const params = {
        branchId: selectedBranchId && selectedBranchId !== 'all' ? selectedBranchId : undefined,
        period,
      };
      const [summaryRes, financeRes] = await Promise.all([
        apiV1.getAnalyticsSummary(params),
        apiV1.getFinancialReport(params),
      ]);
      setSummary(summaryRes.summary);
      setFinanceReport(financeRes.report);
    } catch (err) {
      notifyInfo(
        'Не удалось обновить аналитику',
        err instanceof Error ? err.message : 'Повторите попытку позже',
      );
    } finally {
      setLoading(false);
    }
  }, [selectedBranchId, period, notifyInfo]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const handleRebuildSnapshots = async () => {
    setRebuildingSnapshots(true);
    try {
      const { result } = await apiV1.rebuildAnalyticsSnapshots(30);
      notifySuccess(
        'Дневные срезы пересчитаны',
        `Обработано дней: ${result.daysProcessed}, записей обновлено: ${result.rowsUpserted}`,
      );
      await loadAnalytics();
    } catch (err) {
      notifyInfo(
        'Ошибка пересчёта срезов',
        err instanceof Error ? err.message : 'Повторите попытку позже',
      );
    } finally {
      setRebuildingSnapshots(false);
    }
  };

  const downloadCsv = async (kind: 'orders' | 'customers' | 'finance') => {
    const token = getAuthToken();
    if (!token) return;
    setExporting(kind);
    try {
      const qs = new URLSearchParams();
      if (kind !== 'customers') {
        if (selectedBranchId && selectedBranchId !== 'all') {
          qs.set('branchId', selectedBranchId);
        }
        if (period && period !== 'all') {
          qs.set('period', period);
        }
      }
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      const response = await fetch(`/api/v1/admin/export/${kind}.csv${suffix}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(
          typeof data?.error === 'string'
            ? data.error
            : data?.error?.message || `Ошибка выгрузки (${response.status})`,
        );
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
        kind === 'finance'
          ? 'Финансовый CSV (P&L и сверка) выгружен'
          : kind === 'orders'
            ? 'CSV заказов выгружен'
            : 'База клиентов выгружена в CSV',
        'Файл готов для открытия в Excel (UTF-8 BOM)',
      );
    } catch (err) {
      notifyInfo('Ошибка экспорта CSV', err instanceof Error ? err.message : '');
    } finally {
      setExporting(null);
    }
  };

  const canExportCustomers = effectiveRole === 'SUPER_ADMIN' || effectiveRole === 'OWNER';
  const displayedNetRevenue = summary?.netRevenue ?? summary?.totalRevenue ?? 0;
  const displayedRefunded = summary?.refundedTotal ?? 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Живая аналитика, финансы и экспорт
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Реальные показатели из PostgreSQL: P&amp;L, возвраты, сверка оплат и COD, воронка и ABC-анализ
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="w-44">
            <ThemedSelect
              ariaLabel="Период аналитики"
              variant="admin"
              size="sm"
              value={period}
              onChange={(val) => setPeriod(val as AnalyticsPeriodKey)}
              options={PERIOD_OPTIONS}
            />
          </div>

          <div
            className="inline-flex rounded-xl p-1"
            style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
          >
            {(
              [
                { id: 'overview', label: 'Выручка и воронка' },
                { id: 'finance', label: 'Финансы и сверка' },
                { id: 'sla', label: 'SLA и ABC-анализ' },
                { id: 'trackers', label: 'Счётчики' },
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
            onClick={() => void downloadCsv('finance')}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold whitespace-nowrap disabled:opacity-50"
            style={{
              backgroundColor: 'var(--restavo-surface)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            <AppIcon name="download" size={14} />
            <span>{exporting === 'finance' ? 'Выгрузка…' : 'Финансы CSV'}</span>
          </button>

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
              Чистая выручка (Net)
            </div>
            <div className="font-mono-tabular mt-1 text-xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
              {displayedNetRevenue.toLocaleString('ru-RU')} ₽
            </div>
            <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
              Заказов: <span className="font-mono-tabular font-semibold">{summary.totalOrders}</span> · Отмены:{' '}
              <span className="font-mono-tabular font-semibold">{summary.cancelRatePercent}%</span>
              {displayedRefunded > 0 && (
                <span>
                  {' '}
                  · Возвраты:{' '}
                  <span className="font-mono-tabular font-semibold" style={{ color: '#DC2626' }}>
                    -{displayedRefunded.toLocaleString('ru-RU')} ₽
                  </span>
                </span>
              )}
            </div>
          </div>

          <div className="restavo-surface p-4">
            <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Средний чистый чек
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
                    labelStyle={{ color: 'var(--restavo-heading)', fontWeight: 600 }}
                    itemStyle={{ color: 'var(--restavo-text)' }}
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

      {tab === 'finance' && (
        <div className="space-y-5">
          {/* P&L Waterfall KPI Strip */}
          {financeReport ? (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                <div className="restavo-surface p-4">
                  <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Брутто (еда + доставка)
                  </div>
                  <div className="font-mono-tabular mt-1 text-lg font-bold" style={{ color: 'var(--restavo-heading)' }}>
                    {financeReport.pnl.grossRevenue.toLocaleString('ru-RU')} ₽
                  </div>
                  <div className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Доставка: {financeReport.pnl.deliveryFees.toLocaleString('ru-RU')} ₽
                  </div>
                </div>

                <div className="restavo-surface p-4">
                  <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Промо-скидки
                  </div>
                  <div className="font-mono-tabular mt-1 text-lg font-bold" style={{ color: '#D97706' }}>
                    -{financeReport.pnl.promoDiscounts.toLocaleString('ru-RU')} ₽
                  </div>
                  <div className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Активаций: {financeReport.promoAttribution.reduce((s, p) => s + p.redemptionsCount, 0)}
                  </div>
                </div>

                <div className="restavo-surface p-4">
                  <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Списано бонусов
                  </div>
                  <div className="font-mono-tabular mt-1 text-lg font-bold" style={{ color: '#D97706' }}>
                    -{financeReport.pnl.bonusDiscounts.toLocaleString('ru-RU')} ₽
                  </div>
                  <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    По программе лояльности
                  </div>
                </div>

                <div className="restavo-surface p-4">
                  <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Выставлено к оплате
                  </div>
                  <div className="font-mono-tabular mt-1 text-lg font-bold" style={{ color: 'var(--restavo-heading)' }}>
                    {financeReport.pnl.billedTotal.toLocaleString('ru-RU')} ₽
                  </div>
                  <div className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Оплачено: {financeReport.pnl.paidOrdersCount} / {financeReport.pnl.ordersCount}
                  </div>
                </div>

                <div className="restavo-surface p-4">
                  <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Возвраты (Refunds)
                  </div>
                  <div
                    className="font-mono-tabular mt-1 text-lg font-bold"
                    style={{ color: financeReport.pnl.refundedTotal > 0 ? '#DC2626' : 'var(--restavo-heading)' }}
                  >
                    -{financeReport.pnl.refundedTotal.toLocaleString('ru-RU')} ₽
                  </div>
                  <div className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Отмены: {financeReport.pnl.cancelledOrdersCount} ({financeReport.pnl.cancelledAmount.toLocaleString('ru-RU')} ₽)
                  </div>
                </div>

                <div className="restavo-surface p-4">
                  <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Чистая выручка (Net)
                  </div>
                  <div className="font-mono-tabular mt-1 text-lg font-bold" style={{ color: '#059669' }}>
                    {financeReport.pnl.netRevenue.toLocaleString('ru-RU')} ₽
                  </div>
                  <div className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Ср. чистый чек: {financeReport.pnl.avgCheckNet.toLocaleString('ru-RU')} ₽
                  </div>
                </div>
              </div>

              {/* Payment & Courier COD Reconciliation Table */}
              <section className="restavo-surface p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      Сверка оплат и курьерского COD
                    </h3>
                    <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      Сопоставление выставленных сумм с подтверждёнными оплатами и фактически сданной курьерами выручкой
                    </p>
                  </div>
                </div>

                <div className="divide-y md:hidden" style={{ borderColor: 'var(--restavo-border)' }}>
                  {financeReport.paymentReconciliation.map((row) => (
                    <div key={row.method} className="space-y-1 py-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          {row.label}
                        </span>
                        <span className="font-mono-tabular font-semibold" style={{ color: '#059669' }}>
                          {row.netAmount.toLocaleString('ru-RU')} ₽
                        </span>
                      </div>
                      <div className="font-mono-tabular flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        <span>Заказов: {row.ordersCount} · Выст.: {row.billedAmount.toLocaleString('ru-RU')} ₽</span>
                        <span style={{ color: row.discrepancyAmount > 0 ? '#D97706' : '#059669' }}>
                          Расхождение: {row.discrepancyAmount.toLocaleString('ru-RU')} ₽
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full text-left text-xs">
                    <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                      <tr>
                        <th className="px-3 py-2.5 font-medium">Способ оплаты</th>
                        <th className="px-3 py-2.5 text-right font-medium">Заказов</th>
                        <th className="px-3 py-2.5 text-right font-medium">Выставлено</th>
                        <th className="px-3 py-2.5 text-right font-medium">Подтверждено</th>
                        <th className="px-3 py-2.5 text-right font-medium">COD ожид. / сдано</th>
                        <th className="px-3 py-2.5 text-right font-medium">Возвраты</th>
                        <th className="px-3 py-2.5 text-right font-medium">Чистая сумма</th>
                        <th className="px-3 py-2.5 text-right font-medium">Расхождение</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                      {financeReport.paymentReconciliation.map((row) => {
                        const isCod = row.method === 'cash' || row.method === 'card_courier';
                        return (
                          <tr key={row.method}>
                            <td className="px-3 py-2.5 font-medium" style={{ color: 'var(--restavo-heading)' }}>
                              {row.label}
                            </td>
                            <td className="font-mono-tabular px-3 py-2.5 text-right">{row.ordersCount}</td>
                            <td className="font-mono-tabular px-3 py-2.5 text-right">
                              {row.billedAmount.toLocaleString('ru-RU')} ₽
                            </td>
                            <td className="font-mono-tabular px-3 py-2.5 text-right">
                              {row.confirmedPaidAmount.toLocaleString('ru-RU')} ₽
                            </td>
                            <td className="font-mono-tabular px-3 py-2.5 text-right" style={{ color: 'var(--restavo-muted)' }}>
                              {isCod
                                ? `${row.codExpectedAmount.toLocaleString('ru-RU')} / ${row.codCollectedAmount.toLocaleString('ru-RU')} ₽`
                                : '—'}
                            </td>
                            <td
                              className="font-mono-tabular px-3 py-2.5 text-right"
                              style={{ color: row.refundedAmount > 0 ? '#DC2626' : 'var(--restavo-muted)' }}
                            >
                              {row.refundedAmount > 0 ? `-${row.refundedAmount.toLocaleString('ru-RU')} ₽` : '0 ₽'}
                            </td>
                            <td className="font-mono-tabular px-3 py-2.5 text-right font-semibold" style={{ color: '#059669' }}>
                              {row.netAmount.toLocaleString('ru-RU')} ₽
                            </td>
                            <td
                              className="font-mono-tabular px-3 py-2.5 text-right font-semibold"
                              style={{ color: row.discrepancyAmount > 0 ? '#D97706' : '#059669' }}
                            >
                              {row.discrepancyAmount.toLocaleString('ru-RU')} ₽
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Hourly Demand Chart + Channel & Retention Mix */}
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <section className="restavo-surface lg:col-span-8 p-5">
                  <div className="mb-4">
                    <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      Почасовой спрос (00:00–23:00)
                    </h3>
                    <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      Распределение чистой выручки и количества заказов по часам суток (без тестовых и отменённых)
                    </p>
                  </div>
                  <div className="h-[260px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={financeReport.hourlyDemand}
                        margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--restavo-border)" vertical={false} />
                        <XAxis
                          dataKey="label"
                          tick={{ fontSize: 10, fill: 'var(--restavo-muted)' }}
                          axisLine={false}
                          tickLine={false}
                          interval={2}
                        />
                        <YAxis
                          tickFormatter={(v) => `${Number(v).toLocaleString('ru-RU')} ₽`}
                          tick={{ fontSize: 11, fill: 'var(--restavo-muted)' }}
                          axisLine={false}
                          tickLine={false}
                          width={70}
                        />
                        <Tooltip
                          formatter={(val, name) =>
                            name === 'Чистая выручка'
                              ? [`${Number(val ?? 0).toLocaleString('ru-RU')} ₽`, name]
                              : [String(val ?? 0), name]
                          }
                          contentStyle={{
                            backgroundColor: 'var(--restavo-surface)',
                            border: '1px solid var(--restavo-border)',
                            borderRadius: '12px',
                            fontSize: '12px',
                          }}
                          labelStyle={{ color: 'var(--restavo-heading)', fontWeight: 600 }}
                          itemStyle={{ color: 'var(--restavo-text)' }}
                        />
                        <Bar
                          dataKey="netRevenue"
                          name="Чистая выручка"
                          fill="#4F46E5"
                          radius={[6, 6, 0, 0]}
                          maxBarSize={28}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </section>

                <section className="restavo-surface lg:col-span-4 p-5 space-y-4">
                  <div>
                    <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      Каналы и удержание гостей
                    </h3>
                    <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      Источники заказов, доставка/самовывоз и повторная база
                    </p>
                  </div>

                  <div className="space-y-2.5">
                    {financeReport.channelMix.length === 0 ? (
                      <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                        За выбранный период заказов не найдено
                      </div>
                    ) : (
                      financeReport.channelMix.map((ch) => (
                        <div key={ch.channel} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span style={{ color: 'var(--restavo-text)' }}>{ch.label}</span>
                            <span className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                              {ch.ordersCount} ({ch.sharePercent}%) · {ch.netRevenue.toLocaleString('ru-RU')} ₽
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--restavo-section)' }}>
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${Math.max(4, Math.min(100, ch.sharePercent))}%`, backgroundColor: 'var(--restavo-accent)' }}
                            />
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 pt-2 border-t" style={{ borderColor: 'var(--restavo-border)' }}>
                    <div className="rounded-xl p-3" style={{ backgroundColor: 'var(--restavo-section)' }}>
                      <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        Доставка / Самовывоз
                      </div>
                      <div className="font-mono-tabular mt-0.5 text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                        {financeReport.fulfillmentMix.deliveryOrders} / {financeReport.fulfillmentMix.pickupOrders}
                      </div>
                      <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        Предзаказов: {financeReport.fulfillmentMix.preorderOrders}
                      </div>
                    </div>

                    <div className="rounded-xl p-3" style={{ backgroundColor: 'var(--restavo-section)' }}>
                      <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        Уникальных гостей
                      </div>
                      <div className="font-mono-tabular mt-0.5 text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                        {financeReport.retention.uniqueGuests}
                      </div>
                      <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        Повторных: {financeReport.retention.returningGuests} ({financeReport.retention.repeatGuestSharePercent}%)
                      </div>
                    </div>
                  </div>
                </section>
              </div>

              {/* Branch Financial Breakdown */}
              <section className="restavo-surface p-5 space-y-3">
                <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Финансовый P&amp;L и SLA по филиалам
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                      <tr>
                        <th className="px-3 py-2.5 font-medium">Филиал</th>
                        <th className="px-3 py-2.5 text-right font-medium">Заказов</th>
                        <th className="px-3 py-2.5 text-right font-medium">Отмен</th>
                        <th className="px-3 py-2.5 text-right font-medium">Брутто</th>
                        <th className="px-3 py-2.5 text-right font-medium">Скидки + Бонусы</th>
                        <th className="px-3 py-2.5 text-right font-medium">Возвраты</th>
                        <th className="px-3 py-2.5 text-right font-medium">Чистая выручка</th>
                        <th className="px-3 py-2.5 text-right font-medium">COD сдано/ожид.</th>
                        <th className="px-3 py-2.5 text-right font-medium">SLA-нарушения</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                      {financeReport.branchFinancials.map((br) => (
                        <tr key={br.branchId}>
                          <td className="px-3 py-2.5 font-medium" style={{ color: 'var(--restavo-heading)' }}>
                            {br.branchName}
                          </td>
                          <td className="font-mono-tabular px-3 py-2.5 text-right">{br.ordersCount}</td>
                          <td className="font-mono-tabular px-3 py-2.5 text-right">{br.cancelledCount}</td>
                          <td className="font-mono-tabular px-3 py-2.5 text-right">
                            {br.grossRevenue.toLocaleString('ru-RU')} ₽
                          </td>
                          <td className="font-mono-tabular px-3 py-2.5 text-right" style={{ color: '#D97706' }}>
                            -{(br.promoDiscounts + br.bonusDiscounts).toLocaleString('ru-RU')} ₽
                          </td>
                          <td
                            className="font-mono-tabular px-3 py-2.5 text-right"
                            style={{ color: br.refundedTotal > 0 ? '#DC2626' : 'var(--restavo-muted)' }}
                          >
                            {br.refundedTotal > 0 ? `-${br.refundedTotal.toLocaleString('ru-RU')} ₽` : '0 ₽'}
                          </td>
                          <td className="font-mono-tabular px-3 py-2.5 text-right font-semibold" style={{ color: '#059669' }}>
                            {br.netRevenue.toLocaleString('ru-RU')} ₽
                          </td>
                          <td className="font-mono-tabular px-3 py-2.5 text-right" style={{ color: 'var(--restavo-muted)' }}>
                            {br.codCollected.toLocaleString('ru-RU')} / {br.codExpected.toLocaleString('ru-RU')} ₽
                          </td>
                          <td
                            className="font-mono-tabular px-3 py-2.5 text-right font-semibold"
                            style={{ color: br.slaBreachesCount > 0 ? '#DC2626' : '#059669' }}
                          >
                            {br.slaBreachesCount}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Materialized Daily Analytics Snapshots */}
              <section className="restavo-surface p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      Дневные финансовые срезы (PostgreSQL Snapshots)
                    </h3>
                    <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      Материализованные суточные итоги по дням, обновляются фоновым воркером каждые 60 минут и по запросу
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={rebuildingSnapshots}
                    onClick={() => void handleRebuildSnapshots()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  >
                    <AppIcon name="refresh" size={14} className={rebuildingSnapshots ? 'animate-spin' : ''} />
                    <span>{rebuildingSnapshots ? 'Пересчёт…' : 'Пересчитать срезы (30 дн.)'}</span>
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                      <tr>
                        <th className="px-3 py-2.5 font-medium">Дата</th>
                        <th className="px-3 py-2.5 text-right font-medium">Заказов</th>
                        <th className="px-3 py-2.5 text-right font-medium">Отмен</th>
                        <th className="px-3 py-2.5 text-right font-medium">Брутто</th>
                        <th className="px-3 py-2.5 text-right font-medium">Возвраты</th>
                        <th className="px-3 py-2.5 text-right font-medium">Чистая выручка</th>
                        <th className="px-3 py-2.5 text-right font-medium">Онлайн / COD</th>
                        <th className="px-3 py-2.5 text-right font-medium">Гостей</th>
                        <th className="px-3 py-2.5 text-right font-medium">SLA</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                      {financeReport.snapshots.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="px-4 py-6 text-center" style={{ color: 'var(--restavo-muted)' }}>
                            Дневные срезы ещё не сформированы — нажмите «Пересчитать срезы (30 дн.)»
                          </td>
                        </tr>
                      ) : (
                        (() => {
                          const multiBranchSnapshots =
                            new Set(financeReport.snapshots.map((s) => s.branchId)).size > 1;
                          const branchNameById = new Map(
                            financeReport.branchFinancials.map((b) => [b.branchId, b.branchName]),
                          );
                          return financeReport.snapshots.slice(0, 30).map((sn) => (
                            <tr key={`${sn.snapshotDate}_${sn.branchId}`}>
                              <td className="font-mono-tabular whitespace-nowrap px-3 py-2.5 font-medium" style={{ color: 'var(--restavo-heading)' }}>
                                <span>{sn.snapshotDate}</span>
                                {multiBranchSnapshots && sn.branchId !== '__all__' && (
                                  <span
                                    className="ml-2 rounded-md px-1.5 py-0.5 text-[10px] font-sans font-medium"
                                    style={{
                                      backgroundColor: 'var(--restavo-section)',
                                      color: 'var(--restavo-muted)',
                                    }}
                                  >
                                    {branchNameById.get(sn.branchId) ?? sn.branchId}
                                  </span>
                                )}
                              </td>
                              <td className="font-mono-tabular whitespace-nowrap px-3 py-2.5 text-right">{sn.ordersCount}</td>
                              <td className="font-mono-tabular whitespace-nowrap px-3 py-2.5 text-right">{sn.cancelledCount}</td>
                              <td className="font-mono-tabular whitespace-nowrap px-3 py-2.5 text-right">
                                {sn.grossRevenue.toLocaleString('ru-RU')} ₽
                              </td>
                              <td
                                className="font-mono-tabular whitespace-nowrap px-3 py-2.5 text-right"
                                style={{ color: sn.refundedTotal > 0 ? '#DC2626' : 'var(--restavo-muted)' }}
                              >
                                {sn.refundedTotal > 0 ? `-${sn.refundedTotal.toLocaleString('ru-RU')} ₽` : '0 ₽'}
                              </td>
                              <td className="font-mono-tabular whitespace-nowrap px-3 py-2.5 text-right font-semibold" style={{ color: '#059669' }}>
                                {sn.netRevenue.toLocaleString('ru-RU')} ₽
                              </td>
                              <td className="font-mono-tabular whitespace-nowrap px-3 py-2.5 text-right" style={{ color: 'var(--restavo-muted)' }}>
                                {sn.onlinePaidRevenue.toLocaleString('ru-RU')} / {sn.codRevenue.toLocaleString('ru-RU')} ₽
                              </td>
                              <td className="font-mono-tabular whitespace-nowrap px-3 py-2.5 text-right">{sn.uniqueGuests}</td>
                              <td
                                className="font-mono-tabular whitespace-nowrap px-3 py-2.5 text-right font-semibold"
                                style={{ color: sn.slaBreachesCount > 0 ? '#DC2626' : '#059669' }}
                              >
                                {sn.slaBreachesCount}
                              </td>
                            </tr>
                          ));
                        })()
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          ) : (
            <div className="restavo-surface p-8 text-center text-sm" style={{ color: 'var(--restavo-muted)' }}>
              Загрузка финансового отчёта…
            </div>
          )}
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
