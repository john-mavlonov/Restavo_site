import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../api/client';
import { RefreshCircleIcon, Server2Icon, ShieldCheckIcon } from '../icons/SolarIcons';

interface DomainModuleView {
  id: string;
  name: string;
  owner: string;
  version: string;
  routePrefixes: string[];
  publicEntry: string;
  initializedAt: string;
  status: 'active';
}

interface QualityGateCheckView {
  id: 'typecheck' | 'boundaries' | 'tests' | 'build';
  label: string;
  command: string;
  passed: boolean;
  exitCode: number;
  durationMs: number;
  summary: string;
}

interface QualityGateArtifactView {
  schemaVersion: 1;
  passed: boolean;
  generatedAt: string;
  commitSha: string;
  nodeVersion: string;
  strictTsEnabled: boolean;
  totalDurationMs: number;
  checks: QualityGateCheckView[];
}

interface ArchitectureTelemetryResponse {
  architecture: {
    pattern: string;
    compositionRoot: string;
    strictTypeScript: boolean;
    boundaryPolicy: string;
    nodeVersion: string;
    modulesCount: number;
    modules: DomainModuleView[];
  };
  qualityGate: {
    available: boolean;
    artifact: QualityGateArtifactView | null;
    manualOverrideAllowed: boolean;
  };
  checkedAt: string;
}

function formatDurationMs(ms: number): string {
  if (ms < 1000) return `${ms} мс`;
  return `${(ms / 1000).toFixed(2)} с`;
}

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

export function ArchitectureQualityPanel() {
  const [data, setData] = useState<ArchitectureTelemetryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadTelemetry = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await apiRequest<ArchitectureTelemetryResponse>('/api/admin/ops/architecture');
      setData(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить телеметрию архитектуры.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTelemetry();
  }, [loadTelemetry]);

  const artifact = data?.qualityGate.artifact ?? null;

  return (
    <div className="space-y-5">
      {/* Header & Refresh Bar */}
      <section className="restavo-surface p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheckIcon size={20} style={{ color: 'var(--restavo-accent)' }} />
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Модульный монолит и CI Quality Gate
              </h3>
            </div>
            <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Живой реестр инициализированных доменных модулей и автоматический отчёт сборочных проверок (только чтение, ручное переключение статусов запрещено).
            </p>
          </div>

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
            <span>{loading ? 'Обновление…' : 'Обновить статус'}</span>
          </button>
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
          <div
            className="restavo-section-bg p-4 text-xs"
            style={{ color: 'var(--restavo-muted)' }}
          >
            Загрузка статуса модулей и артефакта Quality Gate…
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
                Архитектура ядра
              </div>
              <div className="mt-1 text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Модульный монолит
              </div>
              <div className="mt-0.5 font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                {data.architecture.compositionRoot}
              </div>
            </div>

            <div className="p-3.5" style={{ backgroundColor: 'var(--restavo-section)' }}>
              <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Активных доменов
              </div>
              <div className="mt-1 font-mono-tabular text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                {data.architecture.modulesCount} модулей
              </div>
              <div className="mt-0.5 font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Node {data.architecture.nodeVersion}
              </div>
            </div>

            <div className="p-3.5" style={{ backgroundColor: 'var(--restavo-section)' }}>
              <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Strict TypeScript
              </div>
              <div
                className="mt-1 text-sm font-semibold"
                style={{ color: data.architecture.strictTypeScript ? '#059669' : '#DC2626' }}
              >
                {data.architecture.strictTypeScript ? 'Активен (strict: true)' : 'Отключён'}
              </div>
              <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Границы через index.ts
              </div>
            </div>

            <div className="p-3.5" style={{ backgroundColor: 'var(--restavo-section)' }}>
              <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Последний Quality Gate
              </div>
              <div
                className="mt-1 text-sm font-semibold"
                style={{
                  color: !artifact ? '#D97706' : artifact.passed ? '#059669' : '#DC2626',
                }}
              >
                {!artifact ? 'Артефакт не собран' : artifact.passed ? 'Пройден (PASS)' : 'Есть сбои (FAIL)'}
              </div>
              <div className="mt-0.5 font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                {artifact
                  ? `${artifact.commitSha} · ${formatDurationMs(artifact.totalDurationMs)}`
                  : 'Запустите npm run quality:gate'}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Quality Gate Artifact Checks */}
      <section className="restavo-surface p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Автоматические проверки Quality Gate (ARC-155)
            </h4>
            <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              {artifact
                ? `Собран: ${formatRuTimestamp(artifact.generatedAt)} · Коммит ${artifact.commitSha} · Node ${artifact.nodeVersion}`
                : 'Артефакт data/quality-gate-artifact.json отсутствует. Выполните npm run quality:gate на сервере или в CI.'}
            </p>
          </div>
          {artifact && (
            <span
              className="font-mono-tabular text-xs font-semibold"
              style={{ color: artifact.passed ? '#059669' : '#DC2626' }}
            >
              {artifact.checks.filter((c) => c.passed).length}/{artifact.checks.length} успешно
            </span>
          )}
        </div>

        {artifact ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--restavo-border)', color: 'var(--restavo-muted)' }}>
                  <th className="py-2 pr-3 font-medium">Проверка</th>
                  <th className="py-2 pr-3 font-medium">Команда</th>
                  <th className="py-2 pr-3 font-medium">Результат</th>
                  <th className="py-2 pr-3 font-medium text-right">Время</th>
                  <th className="py-2 font-medium">Сводка</th>
                </tr>
              </thead>
              <tbody>
                {artifact.checks.map((check) => (
                  <tr
                    key={check.id}
                    style={{ borderBottom: '1px solid var(--restavo-border)' }}
                  >
                    <td className="py-2.5 pr-3 font-semibold whitespace-nowrap" style={{ color: 'var(--restavo-heading)' }}>
                      {check.label}
                    </td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-[11px] whitespace-nowrap" style={{ color: 'var(--restavo-muted)' }}>
                      {check.command}
                    </td>
                    <td
                      className="py-2.5 pr-3 font-mono-tabular font-semibold whitespace-nowrap"
                      style={{ color: check.passed ? '#059669' : '#DC2626' }}
                    >
                      {check.passed ? 'PASS (0)' : `FAIL (${check.exitCode})`}
                    </td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-right whitespace-nowrap" style={{ color: 'var(--restavo-text)' }}>
                      {formatDurationMs(check.durationMs)}
                    </td>
                    <td className="py-2.5 text-[11px] max-w-md truncate" style={{ color: 'var(--restavo-muted)' }} title={check.summary}>
                      {check.summary}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div
            className="restavo-section-bg p-4 text-xs"
            style={{ color: 'var(--restavo-muted)' }}
          >
            Для формирования подтверждённого артефакта выполните <code className="font-mono-tabular">npm run quality:gate</code>.
          </div>
        )}
      </section>

      {/* Live Domain Modules Registry */}
      {data && (
        <section className="restavo-surface p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Server2Icon size={18} style={{ color: 'var(--restavo-accent)' }} />
            <div>
              <h4 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Реестр доменных модулей ({data.architecture.modulesCount})
              </h4>
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Межмодульный импорт разрешён исключительно через публичный файл <span className="font-mono-tabular">index.ts</span> каждого домена.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--restavo-border)', color: 'var(--restavo-muted)' }}>
                  <th className="py-2 pr-3 font-medium">Домен</th>
                  <th className="py-2 pr-3 font-medium">Назначение</th>
                  <th className="py-2 pr-3 font-medium">Точка входа</th>
                  <th className="py-2 pr-3 font-medium">Маршруты API</th>
                  <th className="py-2 font-medium text-right">Статус</th>
                </tr>
              </thead>
              <tbody>
                {data.architecture.modules.map((mod) => (
                  <tr
                    key={mod.id}
                    style={{ borderBottom: '1px solid var(--restavo-border)' }}
                  >
                    <td className="py-2.5 pr-3 font-mono-tabular font-semibold whitespace-nowrap" style={{ color: 'var(--restavo-heading)' }}>
                      {mod.id}
                    </td>
                    <td className="py-2.5 pr-3" style={{ color: 'var(--restavo-text)' }}>
                      {mod.name}
                    </td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-[11px] whitespace-nowrap" style={{ color: 'var(--restavo-muted)' }}>
                      {mod.publicEntry}
                    </td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      {mod.routePrefixes.join(', ')}
                    </td>
                    <td className="py-2.5 text-right font-semibold whitespace-nowrap" style={{ color: '#059669' }}>
                      Активен
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
