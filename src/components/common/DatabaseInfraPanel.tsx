import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import { AppIcon } from '../icons/AppIcon';
import { RefreshCircleIcon, Server2Icon, ShieldCheckIcon } from '../icons/SolarIcons';
import { DatabaseBackupCard } from './DatabaseBackupCard';

interface PoolStatsView {
  mode: 'pg_pool' | 'embedded_pglite';
  total: number;
  idle: number;
  waiting: number;
  active: number;
  max: number;
}

interface AppliedMigrationView {
  version: string;
  name: string;
  checksumSha256: string;
  appliedAt: string;
}

interface DatabaseOpsTelemetry {
  engineVersion: string;
  mode: 'pg_pool' | 'embedded_pglite';
  databaseUrlConfigured: boolean;
  pool: PoolStatsView;
  migrations: AppliedMigrationView[];
  tableCounts: Record<string, number>;
  checkedAt: string;
}

interface IntegrityCheckItemView {
  id: string;
  label: string;
  passed: boolean;
  details: string;
}

interface DatabaseIntegrityReportView {
  ok: boolean;
  checkedAt: string;
  engineVersion: string;
  mode: 'pg_pool' | 'embedded_pglite';
  appliedMigrationsCount: number;
  checks: IntegrityCheckItemView[];
  tableCounts: Record<string, number>;
  financialTotals: {
    ordersCount: number;
    ordersTotalSum: number;
    ordersBonusSpentSum: number;
    customersCount: number;
    customersBonusBalanceSum: number;
    paymentsCount: number;
    paymentsAmountSum: number;
  };
}

const TABLE_LABELS: Record<string, string> = {
  users: 'Сотрудники',
  integrations_config: 'Интеграции',
  branches: 'Филиалы',
  categories: 'Категории',
  modifier_groups: 'Модификаторы',
  products: 'Блюда меню',
  customers: 'Клиенты CRM',
  orders: 'Заказы',
  order_status_events: 'История статусов',
  promotions: 'Акции',
  campaigns: 'Кампании',
  content_pages: 'Страницы CMS',
  app_settings: 'Настройки',
  app_logs: 'Журнал аудита',
  used_sso_jtis: 'Использованные SSO jti',
  payments: 'Платежи',
  telegram_notifications: 'Telegram Outbox',
  bonus_transactions: 'Бонусные операции',
  funnel_events: 'События воронки',
  guest_reviews: 'Отзывы гостей',
  custom_svg_icons: 'Свои SVG-иконки',
  icon_revisions: 'Ревизии иконок',
  idempotency_keys: 'Ключи идемпотентности API',
  api_error_events: 'Журнал ошибок API',
  outbox_events: 'События Outbox',
  background_jobs: 'Очередь фоновых задач',
  staff_sessions: 'Сессии персонала',
  staff_mfa_recovery_codes: 'Резервные коды 2FA',
  mfa_challenges: 'Вызовы MFA',
  staff_invitations: 'Приглашения команды',
  password_reset_tokens: 'Токены сброса пароля',
  vault_secrets: 'Секреты Vault (шифр)',
  vault_audit_logs: 'Аудит Secret Vault',
  rbac_roles: 'Роли RBAC',
  rbac_user_roles: 'Назначения ролей',
  rbac_user_overrides: 'Индивидуальные права',
  rbac_approval_requests: 'Запросы согласования',
  security_anomaly_events: 'Аномалии безопасности',
  webhook_replay_guard: 'Защита вебхуков (Replay)',
  instance_identity: 'Идентичность инстанса',
  sso_trusted_keys: 'Доверенные ключи SSO',
  license_leases: 'Подписанные Lease лицензии',
  license_mode_history: 'История режимов лицензии',
};

function formatRuTimestamp(iso: string): string {
  try {
    return new Intl.DateTimeFormat('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function formatRub(amount: number): string {
  return `${Math.round(amount).toLocaleString('ru-RU')} ₽`;
}

export function DatabaseInfraPanel() {
  const { notifySuccess, notifyInfo } = usePlatform();
  const [data, setData] = useState<DatabaseOpsTelemetry | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [report, setReport] = useState<DatabaseIntegrityReportView | null>(null);

  const loadTelemetry = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await apiRequest<DatabaseOpsTelemetry>('/api/admin/ops/database');
      setData(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить телеметрию PostgreSQL.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTelemetry();
  }, [loadTelemetry]);

  const runIntegrityCheck = async () => {
    setVerifying(true);
    try {
      const response = await apiRequest<{ report: DatabaseIntegrityReportView }>(
        '/api/admin/ops/database/verify',
        { method: 'POST' },
      );
      setReport(response.report);
      if (response.report.ok) {
        notifySuccess(
          'Целостность PostgreSQL подтверждена',
          `Пройдено проверок: ${response.report.checks.length}/${response.report.checks.length}`,
        );
      } else {
        notifyInfo(
          'Обнаружены расхождения в БД',
          'Проверьте детали в таблице проверки целостности ниже.',
        );
      }
      await loadTelemetry();
    } catch (err) {
      notifyInfo(
        'Ошибка проверки целостности',
        err instanceof Error ? err.message : 'Не удалось выполнить проверку БД.',
      );
    } finally {
      setVerifying(false);
    }
  };

  const latestMigration =
    data && data.migrations.length > 0 ? data.migrations[data.migrations.length - 1] : null;
  const totalRows = data
    ? Object.values(data.tableCounts).reduce((sum, count) => sum + count, 0)
    : 0;

  return (
    <div className="space-y-5">
      {/* Main PostgreSQL Status & Pool KPI Strip */}
      <section className="restavo-surface p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <AppIcon name="database" size={18} style={{ color: 'var(--restavo-accent)' }} />
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Инфраструктура PostgreSQL и версионированные миграции
              </h3>
            </div>
            <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Единое хранилище данных RESTAVO без SQLite в рантайме. Строка подключения DATABASE_URL и пароли хранятся только в серверных переменных окружения.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={verifying}
              onClick={() => void runIntegrityCheck()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              <ShieldCheckIcon size={15} />
              <span>{verifying ? 'Проверка целостности…' : 'Проверить целостность БД'}</span>
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={() => void loadTelemetry()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-opacity disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              <RefreshCircleIcon size={15} />
              <span>{loading ? 'Обновление…' : 'Обновить'}</span>
            </button>
          </div>
        </div>

        {error && (
          <div
            className="rounded-xl p-3 text-xs font-medium"
            style={{ backgroundColor: 'rgba(220, 38, 38, 0.08)', color: '#DC2626' }}
          >
            {error}
          </div>
        )}

        {loading && !data && (
          <div className="restavo-section-bg p-4 text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Загрузка статуса PostgreSQL, пула соединений и таблицы миграций…
          </div>
        )}

        {data && (
          <div
            className="grid grid-cols-1 gap-px sm:grid-cols-2 lg:grid-cols-4 rounded-xl overflow-hidden"
            style={{
              backgroundColor: 'var(--restavo-border)',
              border: '1px solid var(--restavo-border)',
            }}
          >
            <div className="p-3.5" style={{ backgroundColor: 'var(--restavo-section)' }}>
              <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Движок СУБД
              </div>
              <div className="mt-1 font-mono-tabular text-sm font-semibold" style={{ color: '#059669' }}>
                {data.engineVersion}
              </div>
              <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                {data.mode === 'pg_pool' ? 'Внешний сервер (pg.Pool)' : 'Встроенный PostgreSQL (PGlite)'}
              </div>
            </div>

            <div className="p-3.5" style={{ backgroundColor: 'var(--restavo-section)' }}>
              <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Переменная DATABASE_URL
              </div>
              <div
                className="mt-1 text-sm font-semibold"
                style={{ color: data.databaseUrlConfigured ? '#059669' : 'var(--restavo-heading)' }}
              >
                {data.databaseUrlConfigured ? 'Подключена (ENV)' : 'Локальный PG-каталог'}
              </div>
              <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Учётные данные скрыты от клиента
              </div>
            </div>

            <div className="p-3.5" style={{ backgroundColor: 'var(--restavo-section)' }}>
              <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Пул соединений
              </div>
              <div className="mt-1 font-mono-tabular text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                {data.pool.active} акт. · {data.pool.idle} своб. · {data.pool.total} всего
              </div>
              <div className="mt-0.5 font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Лимит: {data.pool.max} · Очередь: {data.pool.waiting}
              </div>
            </div>

            <div className="p-3.5" style={{ backgroundColor: 'var(--restavo-section)' }}>
              <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Версия схемы БД
              </div>
              <div className="mt-1 font-mono-tabular text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                {latestMigration ? `v${latestMigration.version} (${data.migrations.length} мигр.)` : 'Нет миграций'}
              </div>
              <div className="mt-0.5 font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Всего записей: {totalRows.toLocaleString('ru-RU')}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Integrity Verification Report */}
      {report && (
        <section className="restavo-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Отчёт проверки целостности и сверки данных
              </h4>
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Проверено: {formatRuTimestamp(report.checkedAt)} · {report.engineVersion}
              </p>
            </div>
            <span
              className="font-mono-tabular text-xs font-semibold"
              style={{ color: report.ok ? '#059669' : '#DC2626' }}
            >
              {report.ok ? 'ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ' : 'ТРЕБУЕТСЯ ВНИМАНИЕ'} (
              {report.checks.filter((c) => c.passed).length}/{report.checks.length})
            </span>
          </div>

          <div
            className="grid grid-cols-1 gap-px sm:grid-cols-3 rounded-xl overflow-hidden"
            style={{
              backgroundColor: 'var(--restavo-border)',
              border: '1px solid var(--restavo-border)',
            }}
          >
            <div className="p-3.5" style={{ backgroundColor: 'var(--restavo-section)' }}>
              <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Оборот заказов в БД ({report.financialTotals.ordersCount} шт.)
              </div>
              <div className="mt-1 font-mono-tabular text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                {formatRub(report.financialTotals.ordersTotalSum)}
              </div>
              <div className="mt-0.5 font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Списано бонусами: {report.financialTotals.ordersBonusSpentSum.toLocaleString('ru-RU')} Б
              </div>
            </div>

            <div className="p-3.5" style={{ backgroundColor: 'var(--restavo-section)' }}>
              <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Бонусный фонд гостей ({report.financialTotals.customersCount} чел.)
              </div>
              <div className="mt-1 font-mono-tabular text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                {report.financialTotals.customersBonusBalanceSum.toLocaleString('ru-RU')} Б
              </div>
              <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Отрицательные балансы запрещены CHECK
              </div>
            </div>

            <div className="p-3.5" style={{ backgroundColor: 'var(--restavo-section)' }}>
              <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Зафиксировано платежей ({report.financialTotals.paymentsCount} шт.)
              </div>
              <div className="mt-1 font-mono-tabular text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                {formatRub(report.financialTotals.paymentsAmountSum)}
              </div>
              <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Сверка FK с таблицей orders
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--restavo-border)', color: 'var(--restavo-muted)' }}>
                  <th className="py-2 pr-3 font-medium">Инвариант</th>
                  <th className="py-2 pr-3 font-medium">Статус</th>
                  <th className="py-2 font-medium">Результат проверки</th>
                </tr>
              </thead>
              <tbody>
                {report.checks.map((check) => (
                  <tr key={check.id} style={{ borderBottom: '1px solid var(--restavo-border)' }}>
                    <td className="py-2.5 pr-3 font-semibold whitespace-nowrap" style={{ color: 'var(--restavo-heading)' }}>
                      {check.label}
                    </td>
                    <td
                      className="py-2.5 pr-3 font-mono-tabular font-semibold whitespace-nowrap"
                      style={{ color: check.passed ? '#059669' : '#DC2626' }}
                    >
                      {check.passed ? 'PASS' : 'FAIL'}
                    </td>
                    <td className="py-2.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      {check.details}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Versioned Migrations Table */}
      {data && (
        <section className="restavo-surface p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Server2Icon size={18} style={{ color: 'var(--restavo-accent)' }} />
            <div>
              <h4 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Применённые SQL-миграции ({data.migrations.length})
              </h4>
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Каждая миграция защищена advisory-блокировкой PostgreSQL и контрольной суммой SHA-256 от несанкционированного изменения.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--restavo-border)', color: 'var(--restavo-muted)' }}>
                  <th className="py-2 pr-3 font-medium">Версия</th>
                  <th className="py-2 pr-3 font-medium">Идентификатор миграции</th>
                  <th className="py-2 pr-3 font-medium">SHA-256</th>
                  <th className="py-2 font-medium text-right">Применена</th>
                </tr>
              </thead>
              <tbody>
                {data.migrations.map((mig) => (
                  <tr key={mig.version} style={{ borderBottom: '1px solid var(--restavo-border)' }}>
                    <td className="py-2.5 pr-3 font-mono-tabular font-semibold whitespace-nowrap" style={{ color: 'var(--restavo-heading)' }}>
                      v{mig.version}
                    </td>
                    <td className="py-2.5 pr-3 font-mono-tabular" style={{ color: 'var(--restavo-text)' }}>
                      {mig.name}
                    </td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      {mig.checksumSha256.slice(0, 16)}…
                    </td>
                    <td className="py-2.5 font-mono-tabular text-right text-[11px] whitespace-nowrap" style={{ color: 'var(--restavo-muted)' }}>
                      {formatRuTimestamp(mig.appliedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Domain Tables Row Counts + Logical Backup Card */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {data && (
          <section className="restavo-surface lg:col-span-7 p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Доменные таблицы PostgreSQL ({Object.keys(data.tableCounts).length})
              </h4>
              <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Обновлено: {formatRuTimestamp(data.checkedAt)}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {Object.entries(data.tableCounts).map(([tableName, count]) => (
                <div
                  key={tableName}
                  className="restavo-section-bg flex items-center justify-between gap-2 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium" style={{ color: 'var(--restavo-heading)' }}>
                      {TABLE_LABELS[tableName] ?? tableName}
                    </div>
                    <div className="truncate font-mono-tabular text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                      {tableName}
                    </div>
                  </div>
                  <span className="font-mono-tabular shrink-0 font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    {count}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        <div className="lg:col-span-5 space-y-5">
          <DatabaseBackupCard />

          <section className="restavo-surface p-5 space-y-2.5">
            <h4 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Офлайн-перенос старого файла SQLite
            </h4>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--restavo-muted)' }}>
              Для одноразовой миграции данных со старого VPS выполните серверный скрипт — он перенесёт все 22 таблицы в PostgreSQL и выведет отчёт сверки строк и финансовых сумм:
            </p>
            <pre
              className="font-mono-tabular overflow-x-auto rounded-xl p-3 text-[11px]"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              npm run db:migrate-sqlite -- ./data/restavo.db
            </pre>
          </section>
        </div>
      </div>
    </div>
  );
}
