import React, { useCallback, useEffect, useState } from 'react';
import { AppIcon } from '../icons/AppIcon';
import { apiRequest } from '../../api/client';
import type { AppLogEntry } from '../../types/domain';

const CATEGORIES = [
  { id: 'all', label: 'Все события' },
  { id: 'orders', label: 'Заказы и оплата' },
  { id: 'catalog', label: 'Меню и филиалы' },
  { id: 'loyalty', label: 'Бонусы и отзывы' },
  { id: 'team', label: 'Команда и бэкапы' },
] as const;

export function AuditLogPanel() {
  const [logs, setLogs] = useState<AppLogEntry[]>([]);
  const [category, setCategory] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (category !== 'all') params.set('category', category);
      if (query.trim()) params.set('q', query.trim());
      params.set('limit', '150');
      const res = await apiRequest<{ logs: AppLogEntry[]; total: number }>(
        `/api/admin/audit-logs?${params.toString()}`,
        { auth: true },
      );
      setLogs(res.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить журнал действий');
    } finally {
      setLoading(false);
    }
  }, [category, query]);

  useEffect(() => {
    const delay = query.trim() ? 180 : 0;
    if (delay === 0) {
      void loadLogs();
      return;
    }
    const timer = window.setTimeout(() => {
      void loadLogs();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [loadLogs, query]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex flex-wrap gap-1 rounded-xl p-1"
          style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
        >
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategory(cat.id)}
              className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
              style={{
                backgroundColor: category === cat.id ? 'var(--restavo-surface)' : 'transparent',
                color: category === cat.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
              }}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div
            className="flex h-9 w-56 items-center gap-2 rounded-xl px-3"
            style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
          >
            <AppIcon name="search" size={14} style={{ color: 'var(--restavo-muted)' }} />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Поиск по сотруднику или KR-…"
              aria-label="Поиск по журналу действий"
              className="w-full bg-transparent text-xs outline-none"
              style={{ color: 'var(--restavo-heading)' }}
            />
          </div>

          <button
            type="button"
            onClick={() => void loadLogs()}
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold"
            style={{
              backgroundColor: 'var(--restavo-surface)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            <AppIcon name="refresh" size={13} className={loading ? 'animate-spin' : ''} />
            <span>Обновить</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl px-4 py-3 text-xs font-medium"
          style={{ backgroundColor: 'rgba(220,38,38,0.1)', color: '#DC2626' }}
        >
          {error}
        </div>
      )}

      <div className="restavo-surface overflow-hidden">
        {loading && logs.length === 0 ? (
          <div className="p-8 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Загружаем журнал действий команды…
          </div>
        ) : logs.length === 0 ? (
          <div className="flex flex-col items-center gap-2 p-10 text-center">
            <AppIcon name="shield" size={24} style={{ color: 'var(--restavo-muted)' }} />
            <div className="text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              По выбранному фильтру записей не найдено.
            </div>
          </div>
        ) : (
          <div className="max-h-[520px] divide-y overflow-y-auto" style={{ borderColor: 'var(--restavo-border)' }}>
            {logs.map((entry) => {
              const levelColor =
                entry.level === 'ERROR'
                  ? '#DC2626'
                  : entry.level === 'WARN'
                    ? '#D97706'
                    : entry.level === 'AUDIT'
                      ? 'var(--restavo-accent)'
                      : '#059669';
              return (
                <div key={entry.id} className="flex flex-col gap-1 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-tabular font-semibold" style={{ color: levelColor }}>
                        {entry.level}
                      </span>
                      <span aria-hidden="true" style={{ color: 'var(--restavo-muted)' }}>·</span>
                      <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {entry.source}
                      </span>
                    </div>
                    <div style={{ color: 'var(--restavo-text)' }}>{entry.message}</div>
                  </div>
                  <span className="font-mono-tabular shrink-0 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    {entry.timestamp}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
