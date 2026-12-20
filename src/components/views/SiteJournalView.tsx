import React, { useCallback, useEffect, useState } from 'react';
import { apiV1 } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import { AppIcon } from '../icons/AppIcon';

interface SloSnapshot {
  status: 'healthy' | 'degraded';
  uptimeSeconds: number;
  nodeVersion: string;
  memoryMb: { rss: number; heapUsed: number; heapTotal: number };
  queues: { pendingJobs: number; failedJobs: number; pendingOutbox: number };
  checkedAt: string;
}

export function SiteJournalView() {
  const { appLogs } = usePlatform();
  const [slo, setSlo] = useState<SloSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [levelFilter, setLevelFilter] = useState<'ALL' | 'ERROR' | 'WARN' | 'AUDIT' | 'INFO'>('ALL');
  const [search, setSearch] = useState('');

  const loadSlo = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiV1.getOpsSloSnapshot();
      setSlo(res);
    } catch {
      // keep previous snapshot
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSlo();
    const timer = window.setInterval(() => void loadSlo(), 30_000);
    return () => window.clearInterval(timer);
  }, [loadSlo]);

  const filteredLogs = appLogs.filter((entry) => {
    if (levelFilter !== 'ALL' && entry.level !== levelFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return `${entry.source} ${entry.message} ${entry.level}`.toLowerCase().includes(q);
  });

  const formatUptime = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${h}ч ${m}м ${s}с`;
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Журнал сайта (SiteJournal) и метрики SLO
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Состояние PostgreSQL, очередей воркера/Outbox, потребление памяти Node.js и системный журнал событий (ARC-168, ARC-170)
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadSlo()}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
          style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
        >
          <AppIcon name="refresh" size={14} />
          {loading ? 'Обновляем…' : 'Обновить SLO'}
        </button>
      </div>

      {/* SLO KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <div className="restavo-surface p-4">
          <div className="text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>Состояние узла</div>
          <div
            className="mt-2 text-xl font-bold"
            style={{ color: slo?.status === 'degraded' ? '#DC2626' : '#16A34A' }}
          >
            {slo ? (slo.status === 'healthy' ? 'Healthy' : 'Degraded') : '—'}
          </div>
          <div className="font-mono-tabular mt-1 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
            {slo ? `Uptime: ${formatUptime(slo.uptimeSeconds)} · ${slo.nodeVersion}` : 'Загрузка…'}
          </div>
        </div>

        <div className="restavo-surface p-4">
          <div className="text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>Память процесса (RSS / Heap)</div>
          <div className="font-mono-tabular mt-2 text-xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
            {slo ? `${slo.memoryMb.rss} МБ` : '—'}
          </div>
          <div className="font-mono-tabular mt-1 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
            {slo ? `Heap: ${slo.memoryMb.heapUsed} / ${slo.memoryMb.heapTotal} МБ` : '—'}
          </div>
        </div>

        <div className="restavo-surface p-4">
          <div className="text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>Фоновые задачи (Worker)</div>
          <div className="font-mono-tabular mt-2 text-xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
            {slo ? `${slo.queues.pendingJobs} в очереди` : '—'}
          </div>
          <div
            className="font-mono-tabular mt-1 text-[11px]"
            style={{ color: (slo?.queues.failedJobs ?? 0) > 0 ? '#DC2626' : '#16A34A' }}
          >
            {slo ? `Сбоев (DLQ): ${slo.queues.failedJobs}` : '—'}
          </div>
        </div>

        <div className="restavo-surface p-4">
          <div className="text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>Transactional Outbox</div>
          <div className="font-mono-tabular mt-2 text-xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
            {slo ? `${slo.queues.pendingOutbox} ожид.` : '—'}
          </div>
          <div className="font-mono-tabular mt-1 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
            {slo ? `Проверка: ${new Date(slo.checkedAt).toLocaleTimeString('ru-RU')}` : '—'}
          </div>
        </div>
      </div>

      {/* Live Journal Feed */}
      <section className="restavo-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            className="inline-flex flex-wrap rounded-xl p-1"
            style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
          >
            {(['ALL', 'ERROR', 'WARN', 'AUDIT', 'INFO'] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setLevelFilter(lvl)}
                className="rounded-lg px-3 py-1 text-xs font-semibold"
                style={{
                  backgroundColor: levelFilter === lvl ? 'var(--restavo-surface)' : 'transparent',
                  color: levelFilter === lvl ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                }}
              >
                {lvl === 'ALL' ? `Все (${appLogs.length})` : lvl}
              </button>
            ))}
          </div>

          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск по источнику или тексту события…"
            className="h-9 w-full sm:w-72 rounded-xl px-3 text-xs outline-none"
            style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
          />
        </div>

        <div className="divide-y max-h-[520px] overflow-y-auto" style={{ borderColor: 'var(--restavo-border)' }}>
          {filteredLogs.length === 0 ? (
            <div className="py-8 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Записей по выбранному фильтру нет.
            </div>
          ) : (
            filteredLogs.slice(0, 100).map((entry) => {
              const color =
                entry.level === 'ERROR'
                  ? '#DC2626'
                  : entry.level === 'WARN'
                    ? '#D97706'
                    : entry.level === 'AUDIT'
                      ? 'var(--restavo-accent)'
                      : '#16A34A';
              return (
                <div key={entry.id} className="py-2.5 text-xs space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-tabular font-bold" style={{ color }}>{entry.level}</span>
                    <span style={{ color: 'var(--restavo-muted)' }}>·</span>
                    <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>{entry.source}</span>
                    <span style={{ color: 'var(--restavo-muted)' }}>·</span>
                    <span className="font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>{entry.timestamp}</span>
                  </div>
                  <div style={{ color: 'var(--restavo-text)' }}>{entry.message}</div>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
