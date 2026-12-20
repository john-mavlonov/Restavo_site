import React, { useCallback, useEffect, useState } from 'react';
import { apiV1 } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import type {
  BackgroundJobQueue,
  BackgroundJobStatus,
  WorkerOpsSnapshot,
  WorkerRuntimeConfig,
} from '../../types/domain';
import { RefreshCircleIcon, Server2Icon, ShieldCheckIcon } from '../icons/SolarIcons';
import { ThemedSelect } from '../ui/ThemedSelect';

const STATUS_LABELS: Record<'all' | BackgroundJobStatus, string> = {
  all: 'Все статусы',
  queued: 'В очереди',
  running: 'Выполняется',
  completed: 'Завершена',
  failed: 'Ошибка (повтор)',
  dead_letter: 'DLQ (остановлена)',
  cancelled: 'Отменена',
};

const QUEUE_LABELS: Record<'all' | BackgroundJobQueue, string> = {
  all: 'Все очереди',
  default: 'Общая',
  notifications: 'Уведомления',
  maintenance: 'Регламент',
  finance: 'Финансы',
};

const MAINTENANCE_JOB_OPTIONS = [
  { value: 'payments.reconcile_pending', label: 'Сверка зависших платежей (payments.reconcile_pending)' },
  { value: 'loyalty.expire_bonuses', label: 'Проверка бонусного пула (loyalty.expire_bonuses)' },
  { value: 'crm.recalculate_rfm', label: 'Пересчёт RFM-сегментов CRM (crm.recalculate_rfm)' },
  { value: 'ops.log_retention', label: 'Ротация outbox и ключей идемпотентности (ops.log_retention)' },
  { value: 'ops.license_heartbeat', label: 'Обновление heartbeat лицензии (ops.license_heartbeat)' },
  { value: 'ops.backup_verify', label: 'Проверка целостности PostgreSQL (ops.backup_verify)' },
];

const VISIBILITY_LABELS: Record<string, string> = {
  admin: 'Админка',
  public: 'Витрина',
  internal: 'Внутреннее',
};

function formatRuDateTime(iso: string | null): string {
  if (!iso) return '—';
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

function statusTextColor(status: BackgroundJobStatus): string {
  switch (status) {
    case 'completed':
      return '#059669';
    case 'running':
      return 'var(--restavo-accent)';
    case 'dead_letter':
    case 'failed':
      return '#DC2626';
    case 'cancelled':
      return 'var(--restavo-muted)';
    default:
      return 'var(--restavo-heading)';
  }
}

export function WorkerQueuePanel() {
  const { notifySuccess, notifyInfo } = usePlatform();
  const [data, setData] = useState<WorkerOpsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'all' | BackgroundJobStatus>('all');
  const [queueFilter, setQueueFilter] = useState<'all' | BackgroundJobQueue>('all');

  const [selectedJobType, setSelectedJobType] = useState<string>('ops.backup_verify');
  const [enqueuing, setEnqueuing] = useState(false);
  const [actionJobId, setActionJobId] = useState<string | null>(null);

  // Worker runtime configuration form
  const [draftConfig, setDraftConfig] = useState<WorkerRuntimeConfig | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const snapshot = await apiV1.getWorkerOps({
        status: statusFilter,
        queue: queueFilter,
        limit: 50,
      });
      setData(snapshot);
      setDraftConfig((prev) => prev ?? snapshot.config);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить состояние воркера и очереди.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, queueFilter]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const handleEnqueueJob = async () => {
    setEnqueuing(true);
    try {
      const { job } = await apiV1.enqueueMaintenanceJob(selectedJobType, 70);
      notifySuccess(
        'Задача поставлена в очередь',
        `${job.jobType} (${job.id}) будет выполнена воркером PostgreSQL.`,
      );
      await loadSnapshot();
    } catch (err) {
      notifyInfo(
        'Ошибка постановки задачи',
        err instanceof Error ? err.message : 'Не удалось добавить задачу в очередь.',
      );
    } finally {
      setEnqueuing(false);
    }
  };

  const handleRetryJob = async (id: string) => {
    setActionJobId(id);
    try {
      const { job } = await apiV1.retryWorkerJob(id);
      notifySuccess('Задача возвращена в очередь', `${job.jobType} сброшена в статус queued.`);
      await loadSnapshot();
    } catch (err) {
      notifyInfo('Не удалось перезапустить', err instanceof Error ? err.message : 'Ошибка перезапуска.');
    } finally {
      setActionJobId(null);
    }
  };

  const handleCancelJob = async (id: string) => {
    setActionJobId(id);
    try {
      const { job } = await apiV1.cancelWorkerJob(id);
      notifySuccess('Задача отменена', `${job.jobType} переведена в статус cancelled.`);
      await loadSnapshot();
    } catch (err) {
      notifyInfo('Не удалось отменить', err instanceof Error ? err.message : 'Ошибка отмены задачи.');
    } finally {
      setActionJobId(null);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftConfig) return;
    setSavingConfig(true);
    try {
      const { config } = await apiV1.updateWorkerConfig(draftConfig);
      setDraftConfig(config);
      setData((prev) => (prev ? { ...prev, config } : prev));
      notifySuccess(
        'Конфигурация воркера сохранена',
        `Потоков: ${config.concurrency}, опрос: ${config.pollIntervalMs} мс, lease: ${config.leaseDurationSec} с.`,
      );
    } catch (err) {
      notifyInfo(
        'Ошибка сохранения параметров',
        err instanceof Error ? err.message : 'Проверьте допустимые диапазоны значений.',
      );
    } finally {
      setSavingConfig(false);
    }
  };

  const dlqCount = (data?.countsByStatus.dead_letter ?? 0) + (data?.countsByStatus.failed ?? 0);

  return (
    <div className="space-y-5">
      {/* Header bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Очередь фоновых задач, Воркер и Transactional Outbox
          </h3>
          <p className="text-xs mt-0.5" style={{ color: 'var(--restavo-muted)' }}>
            PostgreSQL-очередь (SKIP LOCKED + lease crash-recovery + DLQ) и курсорный SSE-поток событий с Last-Event-ID
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadSnapshot()}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-colors disabled:opacity-50"
          style={{
            backgroundColor: 'var(--restavo-section)',
            border: '1px solid var(--restavo-border)',
            color: 'var(--restavo-heading)',
          }}
        >
          <RefreshCircleIcon size={15} />
          {loading ? 'Обновление…' : 'Обновить'}
        </button>
      </div>

      {error && (
        <div
          className="rounded-xl p-3.5 text-xs font-medium"
          style={{
            backgroundColor: 'rgba(220, 38, 38, 0.08)',
            border: '1px solid rgba(220, 38, 38, 0.28)',
            color: '#DC2626',
          }}
        >
          {error}
        </div>
      )}

      {/* 4-KPI Hairline Strip */}
      {data && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="restavo-surface p-4 space-y-1">
            <div className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Воркер ({data.worker.workerId})
            </div>
            <div
              className="text-lg font-semibold font-mono-tabular"
              style={{ color: data.worker.running ? '#059669' : 'var(--restavo-muted)' }}
            >
              {data.worker.running ? 'Активен' : 'Остановлен'}
            </div>
            <div className="text-[11px] font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
              Выполнено: {data.worker.processedTotal} · Возврат lease: {data.worker.reclaimedTotal}
            </div>
          </div>

          <div className="restavo-surface p-4 space-y-1">
            <div className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Очередь PostgreSQL
            </div>
            <div
              className="text-lg font-semibold font-mono-tabular"
              style={{ color: 'var(--restavo-heading)' }}
            >
              {data.countsByStatus.queued} в очереди · {data.countsByStatus.running} в работе
            </div>
            <div className="text-[11px] font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
              Завершено: {data.countsByStatus.completed} · Отменено: {data.countsByStatus.cancelled}
            </div>
          </div>

          <div className="restavo-surface p-4 space-y-1">
            <div className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Ошибки и Dead-Letter Queue
            </div>
            <div
              className="text-lg font-semibold font-mono-tabular"
              style={{ color: dlqCount > 0 ? '#DC2626' : '#059669' }}
            >
              {data.countsByStatus.dead_letter} DLQ · {data.countsByStatus.failed} повтор
            </div>
            <div className="text-[11px] font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
              Сбоев за сессию воркера: {data.worker.failedTotal}
            </div>
          </div>

          <div className="restavo-surface p-4 space-y-1">
            <div className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Outbox и SSE-потоки
            </div>
            <div
              className="text-lg font-semibold font-mono-tabular"
              style={{ color: 'var(--restavo-heading)' }}
            >
              seq #{data.outboxStats.latestSeq}
            </div>
            <div className="text-[11px] font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
              Событий: {data.outboxStats.totalEvents} · SSE адм/витр: {data.outboxStats.sseAdminClients}/{data.outboxStats.ssePublicClients}
            </div>
          </div>
        </div>
      )}

      {/* Manual Maintenance Job Enqueue Bar */}
      <section className="restavo-surface p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Server2Icon size={17} style={{ color: 'var(--restavo-accent)' }} />
          <h4 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Запуск регламентной задачи вручную
          </h4>
        </div>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="flex-1">
            <ThemedSelect
              size="xs"
              value={selectedJobType}
              onChange={(val) => val && setSelectedJobType(val)}
              data={MAINTENANCE_JOB_OPTIONS}
              allowDeselect={false}
            />
          </div>
          <button
            type="button"
            disabled={enqueuing}
            onClick={() => void handleEnqueueJob()}
            className="h-9 rounded-xl px-4 text-xs font-semibold whitespace-nowrap disabled:opacity-50"
            style={{
              backgroundColor: 'var(--restavo-accent)',
              color: 'var(--restavo-accent-contrast)',
            }}
          >
            {enqueuing ? 'Постановка…' : 'Поставить в очередь'}
          </button>
        </div>
      </section>

      {/* Background Jobs Table */}
      <section className="restavo-surface p-4 space-y-3">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h4 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Журнал фоновых задач (background_jobs)
            </h4>
            <p className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
              Последний тик воркера: {formatRuDateTime(data?.worker.lastTickAt ?? null)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-44">
              <ThemedSelect
                size="xs"
                value={statusFilter}
                onChange={(val) => val && setStatusFilter(val as 'all' | BackgroundJobStatus)}
                data={(Object.keys(STATUS_LABELS) as ('all' | BackgroundJobStatus)[]).map((k) => ({
                  value: k,
                  label: STATUS_LABELS[k],
                }))}
                allowDeselect={false}
              />
            </div>
            <div className="w-40">
              <ThemedSelect
                size="xs"
                value={queueFilter}
                onChange={(val) => val && setQueueFilter(val as 'all' | BackgroundJobQueue)}
                data={(Object.keys(QUEUE_LABELS) as ('all' | BackgroundJobQueue)[]).map((k) => ({
                  value: k,
                  label: QUEUE_LABELS[k],
                }))}
                allowDeselect={false}
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr
                style={{
                  borderBottom: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-muted)',
                }}
              >
                <th className="py-2 pr-3 font-medium">Задача / Очередь</th>
                <th className="py-2 pr-3 font-medium">Статус</th>
                <th className="py-2 pr-3 font-medium">Прогресс</th>
                <th className="py-2 pr-3 font-medium">Попытки</th>
                <th className="py-2 pr-3 font-medium">Создана / Завершена</th>
                <th className="py-2 text-right font-medium">Действия</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
              {(!data || data.jobs.length === 0) && (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Нет задач, соответствующих выбранным фильтрам.
                  </td>
                </tr>
              )}
              {data?.jobs.map((job) => {
                const canRetry =
                  job.status === 'failed' || job.status === 'dead_letter' || job.status === 'cancelled';
                const canCancel = job.status === 'queued' || job.status === 'failed';
                return (
                  <tr key={job.id}>
                    <td className="py-2.5 pr-3 align-top">
                      <div className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {job.jobType}
                      </div>
                      <div className="text-[11px] font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
                        {QUEUE_LABELS[job.queue]} · {job.id}
                      </div>
                      {job.lastError && (
                        <div className="mt-1 text-[11px] break-all" style={{ color: '#DC2626' }}>
                          {job.lastError}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 align-top whitespace-nowrap">
                      <span className="font-semibold" style={{ color: statusTextColor(job.status) }}>
                        {STATUS_LABELS[job.status]}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 align-top">
                      <div className="flex items-center gap-2">
                        <div
                          className="h-1.5 w-16 overflow-hidden rounded-full"
                          style={{ backgroundColor: 'var(--restavo-section)' }}
                        >
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${Math.max(0, Math.min(100, job.progress))}%`,
                              backgroundColor:
                                job.status === 'dead_letter' || job.status === 'failed'
                                  ? '#DC2626'
                                  : 'var(--restavo-accent)',
                            }}
                          />
                        </div>
                        <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {job.progress}%
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 align-top font-mono-tabular whitespace-nowrap">
                      {job.attempts}/{job.maxAttempts}
                    </td>
                    <td className="py-2.5 pr-3 align-top font-mono-tabular text-[11px] whitespace-nowrap" style={{ color: 'var(--restavo-muted)' }}>
                      <div>{formatRuDateTime(job.createdAt)}</div>
                      {job.completedAtMs && (
                        <div>→ {formatRuDateTime(new Date(job.completedAtMs).toISOString())}</div>
                      )}
                    </td>
                    <td className="py-2.5 align-top text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {canRetry && (
                          <button
                            type="button"
                            disabled={actionJobId === job.id}
                            onClick={() => void handleRetryJob(job.id)}
                            className="rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-50"
                            style={{
                              backgroundColor: 'var(--restavo-accent)',
                              color: 'var(--restavo-accent-contrast)',
                            }}
                          >
                            {job.status === 'dead_letter' ? 'Из DLQ' : 'Повторить'}
                          </button>
                        )}
                        {canCancel && (
                          <button
                            type="button"
                            disabled={actionJobId === job.id}
                            onClick={() => void handleCancelJob(job.id)}
                            className="rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-50"
                            style={{
                              backgroundColor: 'var(--restavo-section)',
                              border: '1px solid var(--restavo-border)',
                              color: 'var(--restavo-heading)',
                            }}
                          >
                            Отменить
                          </button>
                        )}
                        {!canRetry && !canCancel && (
                          <span className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            —
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Worker Runtime Config + Transactional Outbox Log */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Runtime Config Form */}
        {draftConfig && (
          <form onSubmit={handleSaveConfig} className="restavo-surface lg:col-span-5 p-4 space-y-4 h-fit">
            <div className="flex items-center gap-2">
              <ShieldCheckIcon size={17} style={{ color: 'var(--restavo-accent)' }} />
              <h4 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Параметры воркера и расписания
              </h4>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="wrk-conc" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Потоки (1–16)
                </label>
                <input
                  id="wrk-conc"
                  type="number"
                  min={1}
                  max={16}
                  value={draftConfig.concurrency}
                  onChange={(e) =>
                    setDraftConfig({ ...draftConfig, concurrency: Number(e.target.value) || 1 })
                  }
                  className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <div>
                <label htmlFor="wrk-poll" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Опрос, мс (500–60000)
                </label>
                <input
                  id="wrk-poll"
                  type="number"
                  min={500}
                  max={60000}
                  step={250}
                  value={draftConfig.pollIntervalMs}
                  onChange={(e) =>
                    setDraftConfig({ ...draftConfig, pollIntervalMs: Number(e.target.value) || 2000 })
                  }
                  className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <div>
                <label htmlFor="wrk-lease" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Lease-таймаут, сек
                </label>
                <input
                  id="wrk-lease"
                  type="number"
                  min={15}
                  max={600}
                  value={draftConfig.leaseDurationSec}
                  onChange={(e) =>
                    setDraftConfig({ ...draftConfig, leaseDurationSec: Number(e.target.value) || 60 })
                  }
                  className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <div>
                <label htmlFor="wrk-outbox" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Хранение Outbox, ч
                </label>
                <input
                  id="wrk-outbox"
                  type="number"
                  min={1}
                  max={720}
                  value={draftConfig.outboxRetentionHours}
                  onChange={(e) =>
                    setDraftConfig({
                      ...draftConfig,
                      outboxRetentionHours: Number(e.target.value) || 72,
                    })
                  }
                  className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
            </div>

            <div className="space-y-2.5 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
              <div className="text-[11px] font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Интервалы регламентных задач (в минутах)
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {(
                  [
                    ['paymentsReconcileMin', 'Сверка платежей'],
                    ['loyaltyExpireMin', 'Проверка бонусов'],
                    ['crmRfmRecalcMin', 'Пересчёт RFM'],
                    ['logRetentionMin', 'Ротация логов'],
                    ['licenseHeartbeatMin', 'Лицензия heartbeat'],
                    ['backupVerifyMin', 'Проверка целостности'],
                  ] as const
                ).map(([key, label]) => (
                  <div key={key}>
                    <label
                      htmlFor={`sched-${key}`}
                      className="mb-1 block text-[11px]"
                      style={{ color: 'var(--restavo-muted)' }}
                    >
                      {label}
                    </label>
                    <input
                      id={`sched-${key}`}
                      type="number"
                      min={1}
                      max={10080}
                      value={draftConfig.schedules[key]}
                      onChange={(e) =>
                        setDraftConfig({
                          ...draftConfig,
                          schedules: {
                            ...draftConfig.schedules,
                            [key]: Math.max(1, Number(e.target.value) || 1),
                          },
                        })
                      }
                      className="font-mono-tabular h-8 w-full rounded-lg px-2.5 text-xs outline-none"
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

            <button
              type="submit"
              disabled={savingConfig}
              className="h-9 w-full rounded-xl text-xs font-semibold disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              {savingConfig ? 'Сохранение…' : 'Сохранить настройки воркера'}
            </button>
          </form>
        )}

        {/* Recent Outbox Events */}
        <section className="restavo-surface lg:col-span-7 p-4 space-y-3">
          <div>
            <h4 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Последние события Transactional Outbox
            </h4>
            <p className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
              Записываются атомарно в одной PostgreSQL-транзакции с мутациями заказов, каталога и филиалов
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr
                  style={{
                    borderBottom: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-muted)',
                  }}
                >
                  <th className="py-2 pr-2.5 font-medium">Seq</th>
                  <th className="py-2 pr-2.5 font-medium">Событие</th>
                  <th className="py-2 pr-2.5 font-medium">Канал</th>
                  <th className="py-2 pr-2.5 font-medium">Агрегат / Филиал</th>
                  <th className="py-2 text-right font-medium">Доставка</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                {(!data || data.recentOutbox.length === 0) && (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      События Transactional Outbox появятся после создания или изменения заказов.
                    </td>
                  </tr>
                )}
                {data?.recentOutbox.map((ev) => (
                  <tr key={ev.seq}>
                    <td className="py-2 pr-2.5 font-mono-tabular font-semibold whitespace-nowrap">
                      #{ev.seq}
                    </td>
                    <td className="py-2 pr-2.5 font-mono-tabular whitespace-nowrap" style={{ color: 'var(--restavo-heading)' }}>
                      {ev.eventType}
                    </td>
                    <td className="py-2 pr-2.5 whitespace-nowrap" style={{ color: 'var(--restavo-muted)' }}>
                      {VISIBILITY_LABELS[ev.visibility] ?? ev.visibility}
                    </td>
                    <td className="py-2 pr-2.5 font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      {ev.aggregateType}:{ev.aggregateId}
                      {ev.branchId ? ` · ${ev.branchId}` : ''}
                    </td>
                    <td className="py-2 text-right font-mono-tabular text-[11px] whitespace-nowrap">
                      <span style={{ color: ev.publishedAt ? '#059669' : 'var(--restavo-accent)' }}>
                        {ev.publishedAt ? formatRuDateTime(ev.publishedAt) : 'Ожидает'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
