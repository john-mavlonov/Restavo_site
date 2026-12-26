import React, { useEffect, useState } from 'react';
import {
  Palette2Icon,
  RefreshCircleIcon,
  Server2Icon,
  ShieldCheckIcon,
} from '../icons/SolarIcons';
import { apiV1 } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import { autoContrastGuard } from '../../utils/themeEngine';
import { AuditLogPanel } from '../common/AuditLogPanel';
import { DatabaseBackupCard } from '../common/DatabaseBackupCard';
import { DatabaseInfraPanel } from '../common/DatabaseInfraPanel';
import { UpdatesPanel } from './UpdatesPanel';

interface HealthReport {
  status: string;
  uptimeSec: number;
  database: {
    engine: string;
    mode?: string;
    extensions: string[];
    status: string;
    poolActive: number;
    poolIdle: number;
    poolTotal?: number;
    poolMax?: number;
    appliedMigrations?: number;
  };
  memoryMb: number;
}

export function SuperAdminView() {
  const {
    adminTheme,
    updateAdminThemeTokens,
    appendLog,
    notifySuccess,
    notifyInfo,
  } = usePlatform();

  const [tab, setTabState] = useState<'updates' | 'database' | 'audit' | 'admin_palette'>(() => {
    try {
      const saved = window.sessionStorage.getItem('restavo_sa_tab_v1');
      if (saved === 'updates' || saved === 'database' || saved === 'audit' || saved === 'admin_palette') {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'updates';
  });
  const setTab = (next: 'updates' | 'database' | 'audit' | 'admin_palette') => {
    setTabState(next);
    try {
      window.sessionStorage.setItem('restavo_sa_tab_v1', next);
    } catch {
      // ignore
    }
  };
  const [updateAvailableBadge, setUpdateAvailableBadge] = useState(false);
  const [health, setHealth] = useState<HealthReport | null>(null);
  const [slo, setSlo] = useState<{
    status: 'healthy' | 'degraded';
    uptimeSeconds: number;
    nodeVersion: string;
    memoryMb: { rss: number; heapUsed: number; heapTotal: number };
    queues: { pendingJobs: number; failedJobs: number; pendingOutbox: number };
  } | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [paletteEditMode, setPaletteEditMode] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    if (tab !== 'database') return;
    apiV1.getOpsSloSnapshot().then(setSlo).catch(() => null);
  }, [tab]);

  const checkHealth = async () => {
    setHealthLoading(true);
    try {
      const [res, sloData] = await Promise.all([
        fetch('/api/health'),
        apiV1.getOpsSloSnapshot().catch(() => null),
      ]);
      const data = (await res.json()) as HealthReport;
      setHealth(data);
      if (sloData) setSlo(sloData);
      appendLog('INFO', 'HealthCheck', `Проверка /api/health: ${data.database.engine}, RAM ${data.memoryMb} MB`);
    } catch {
      notifyInfo('Ошибка /api/health', 'Не удалось получить ответ от сервера');
    } finally {
      setHealthLoading(false);
    }
  };

  const currentTokens = paletteEditMode === 'light' ? adminTheme.lightTokens : adminTheme.darkTokens;
  const contrastCheck = autoContrastGuard(currentTokens.text, currentTokens.surface, 4.5);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Системное управление
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Обновления платформы, резервное копирование PostgreSQL, журнал действий и палитра админки
          </p>
        </div>

        <div
          className="inline-flex flex-wrap gap-1 rounded-xl p-1"
          style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
        >
          {(
            [
              { id: 'updates', label: updateAvailableBadge ? 'Обновления •' : 'Обновления', icon: RefreshCircleIcon },
              { id: 'database', label: 'БД и бэкапы', icon: Server2Icon },
              { id: 'audit', label: 'Журнал действий', icon: ShieldCheckIcon },
              { id: 'admin_palette', label: 'Палитра админки', icon: Palette2Icon },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className="cursor-pointer whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors"
              style={{
                backgroundColor: tab === t.id ? 'var(--restavo-surface)' : 'transparent',
                color: tab === t.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: One-Click Updates */}
      {tab === 'updates' && (
        <UpdatesPanel
          onStatusChange={(st) => setUpdateAvailableBadge(Boolean(st.updateAvailable))}
          onNotify={(title, detail, type) => {
            if (type === 'success') notifySuccess(title, detail);
            else notifyInfo(title, detail);
          }}
        />
      )}

      {/* TAB 2: Database, Health & Backups */}
      {tab === 'database' && (
        <div className="space-y-5">
          <section className="restavo-surface space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Server2Icon size={20} style={{ color: 'var(--restavo-accent)' }} />
                <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Состояние сервера и PostgreSQL
                </h3>
              </div>
              <button
                type="button"
                onClick={checkHealth}
                disabled={healthLoading}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl px-3 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                <RefreshCircleIcon size={16} className={healthLoading ? 'animate-spin' : ''} />
                <span>{healthLoading ? 'Проверка…' : 'Проверить /api/health'}</span>
              </button>
            </div>

            {slo && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="restavo-section-bg p-3 text-xs">
                  <div style={{ color: 'var(--restavo-muted)' }}>Состояние узла</div>
                  <div
                    className="mt-1 text-sm font-bold"
                    style={{ color: slo.status === 'degraded' ? '#DC2626' : '#059669' }}
                  >
                    {slo.status === 'healthy' ? 'Healthy' : 'Degraded'}
                  </div>
                  <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    {slo.nodeVersion} · {Math.floor(slo.uptimeSeconds / 60)} мин
                  </div>
                </div>
                <div className="restavo-section-bg p-3 text-xs">
                  <div style={{ color: 'var(--restavo-muted)' }}>Память Node.js</div>
                  <div className="font-mono-tabular mt-1 text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                    {slo.memoryMb.rss} MB
                  </div>
                  <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Heap: {slo.memoryMb.heapUsed}/{slo.memoryMb.heapTotal} MB
                  </div>
                </div>
                <div className="restavo-section-bg p-3 text-xs">
                  <div style={{ color: 'var(--restavo-muted)' }}>Очередь воркера</div>
                  <div className="font-mono-tabular mt-1 text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                    {slo.queues.pendingJobs} в работе
                  </div>
                  <div
                    className="font-mono-tabular text-[11px]"
                    style={{ color: slo.queues.failedJobs > 0 ? '#DC2626' : 'var(--restavo-muted)' }}
                  >
                    Ошибок: {slo.queues.failedJobs}
                  </div>
                </div>
                <div className="restavo-section-bg p-3 text-xs">
                  <div style={{ color: 'var(--restavo-muted)' }}>События Outbox</div>
                  <div className="font-mono-tabular mt-1 text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                    {slo.queues.pendingOutbox} ожидают
                  </div>
                </div>
              </div>
            )}

            {health ? (
              <div className="restavo-section-bg grid grid-cols-1 gap-3 p-4 text-xs sm:grid-cols-3">
                <div>
                  <div style={{ color: 'var(--restavo-muted)' }}>База данных</div>
                  <div className="font-mono-tabular font-semibold" style={{ color: '#059669' }}>
                    {health.database.engine}
                    {typeof health.database.appliedMigrations === 'number'
                      ? ` · v${String(health.database.appliedMigrations).padStart(3, '0')}`
                      : ''}
                  </div>
                  <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Пул: {health.database.poolActive}/{health.database.poolMax ?? health.database.poolTotal ?? 1}
                  </div>
                </div>
                <div>
                  <div style={{ color: 'var(--restavo-muted)' }}>Память процесса</div>
                  <div className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    {health.memoryMb} MB
                  </div>
                  <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Аптайм: {Math.floor(health.uptimeSec / 60)} мин
                  </div>
                </div>
                <div>
                  <div style={{ color: 'var(--restavo-muted)' }}>Статус</div>
                  <div className="font-mono-tabular font-semibold" style={{ color: '#059669' }}>
                    {health.status === 'ok' ? 'Работает штатно' : health.status}
                  </div>
                </div>
              </div>
            ) : (
              <div className="restavo-section-bg p-3 text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Нажмите «Проверить /api/health», чтобы получить актуальные метрики PostgreSQL, пула соединений и памяти.
              </div>
            )}
          </section>

          <DatabaseBackupCard />
          <DatabaseInfraPanel />
        </div>
      )}

      {/* TAB 3: Audit Log */}
      {tab === 'audit' && <AuditLogPanel />}

      {/* TAB 4: Admin Palette */}
      {tab === 'admin_palette' && (
        <section className="restavo-surface max-w-3xl space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Палитра админ-панели
              </h3>
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Автоматическая защита контраста WCAG AA 4.5:1 (текущий контраст текста: {contrastCheck.ratio}:1)
              </p>
            </div>

            <div
              className="inline-flex rounded-xl p-1"
              style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
            >
              {(['light', 'dark'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPaletteEditMode(m)}
                  className="cursor-pointer rounded-lg px-3 py-1 text-xs font-semibold"
                  style={{
                    backgroundColor: paletteEditMode === m ? 'var(--restavo-surface)' : 'transparent',
                    color: paletteEditMode === m ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                  }}
                >
                  {m === 'light' ? 'Светлая схема' : 'Тёмная схема'}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {(
              [
                { key: 'bg', label: 'Фон страницы' },
                { key: 'section', label: 'Фон секций' },
                { key: 'surface', label: 'Поверхность карточек' },
                { key: 'border', label: 'Границы (1px)' },
                { key: 'heading', label: 'Заголовки' },
                { key: 'text', label: 'Основной текст' },
                { key: 'muted', label: 'Вторичный текст' },
                { key: 'accent', label: 'Акцент' },
                { key: 'accentHover', label: 'Акцент (hover)' },
              ] as const
            ).map((token) => (
              <div key={token.key} className="restavo-section-bg flex items-center justify-between gap-2 p-3 text-xs">
                <div>
                  <div className="font-medium" style={{ color: 'var(--restavo-heading)' }}>
                    {token.label}
                  </div>
                  <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    {currentTokens[token.key]}
                  </div>
                </div>
                <input
                  type="color"
                  value={currentTokens[token.key]}
                  onChange={(e) => updateAdminThemeTokens(paletteEditMode, { [token.key]: e.target.value })}
                  aria-label={`${token.label} (${paletteEditMode})`}
                  className="h-8 w-8 cursor-pointer rounded border-0 bg-transparent"
                />
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
