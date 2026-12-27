import React, { useEffect, useMemo, useRef, useState } from 'react';
import { NumericInput } from '../ui/NumericInput';
import { Switch } from '@mantine/core';
import { apiV1 } from '../../api/client';
import { useUnsavedChangesContext } from '../../context/UnsavedChangesContext';
import { clearActiveUpdate, readActiveUpdate, writeActiveUpdate } from '../../utils/activeUpdateState';
import {
  CalendarIcon,
  CheckCircleIcon,
  CodeSquareIcon,
  CopyIcon,
  DangerTriangleIcon,
  DownloadMinimalisticIcon,
  LinkRoundIcon,
  RefreshCircleIcon,
  RestartIcon,
  SettingsMinimalisticIcon,
  TagPriceIcon,
  UploadMinimalisticIcon,
} from '../icons/SolarIcons';

export interface ReleaseItem {
  tagName: string;
  name: string;
  body: string;
  publishedAt: string;
  htmlUrl: string;
  prerelease: boolean;
}

export interface UpdateStatusData {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  repoUrl: string;
  autoCheck: boolean;
  intervalMin: number;
  hasToken: boolean;
  lastCheckedAt: string;
  lastError: string;
  webhookEnabled: boolean;
  releases: ReleaseItem[];
}

export interface UpdateProgressData {
  webhookEnabled: boolean;
  agentReachable: boolean;
  status: 'idle' | 'running' | 'success' | 'failed';
  action: string;
  targetTag: string;
  startedAt: string;
  finishedAt: string;
  exitCode: number | null;
  logLines: string[];
}

function formatDateRu(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });
}

function parseSemver(v: string): [number, number, number] {
  let clean = v.trim().replace(/^v/i, '');
  const idx = clean.search(/[-+]/);
  if (idx >= 0) clean = clean.slice(0, idx);
  const parts = clean.split('.');
  return [
    Number.parseInt(parts[0] ?? '0', 10) || 0,
    Number.parseInt(parts[1] ?? '0', 10) || 0,
    Number.parseInt(parts[2] ?? '0', 10) || 0,
  ];
}

function isNewerSemver(candidate: string, current: string): boolean {
  const a = parseSemver(candidate);
  const b = parseSemver(current);
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

function detectStepProgress(progress: UpdateProgressData | null): { step: number; label: string; pct: number } {
  if (!progress) return { step: 0, label: 'Подготовка…', pct: 0 };
  if (progress.status === 'success') return { step: 4, label: 'Готово', pct: 100 };
  const joined = progress.logLines.join('\n');
  if (joined.includes('[4/4]') || joined.includes('/api/health')) {
    return { step: 4, label: 'Шаг 4/4 · Проверка /api/health', pct: 90 };
  }
  if (joined.includes('[3/4]') || joined.includes('Пересобираем')) {
    return { step: 3, label: 'Шаг 3/4 · Сборка и перезапуск app + worker', pct: 65 };
  }
  if (joined.includes('[2/4]') || joined.includes('Загружаем код')) {
    return { step: 2, label: 'Шаг 2/4 · Загрузка версии с GitHub', pct: 40 };
  }
  if (joined.includes('[1/4]') || joined.includes('бэкап')) {
    return { step: 1, label: 'Шаг 1/4 · Автобэкап PostgreSQL', pct: 20 };
  }
  return { step: 1, label: 'Запуск процесса обновления…', pct: 10 };
}

export function UpdatesPanel({
  onNotify,
  onStatusChange,
}: {
  onNotify?: (title: string, detail?: string, type?: 'success' | 'error' | 'warning' | 'info') => void;
  onStatusChange?: (status: UpdateStatusData) => void;
}) {
  const [data, setData] = useState<UpdateStatusData | null>(null);
  const [checking, setChecking] = useState(false);
  const [savingCfg, setSavingCfg] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [repoUrl, setRepoUrl] = useState('https://github.com/john-mavlonov/Restavo_site');
  const [autoCheck, setAutoCheck] = useState(true);
  const [intervalMin, setIntervalMin] = useState('10');
  const [githubToken, setGithubToken] = useState('');
  const [manualCmd, setManualCmd] = useState('');
  const [copiedCmd, setCopiedCmd] = useState(false);
  const initialActive = useMemo(() => readActiveUpdate(), []);
  const [progress, setProgress] = useState<UpdateProgressData | null>(() =>
    initialActive
      ? {
          webhookEnabled: true,
          agentReachable: true,
          status: 'running',
          action: 'update',
          targetTag: initialActive.targetTag,
          startedAt: new Date(initialActive.startedAt).toISOString(),
          finishedAt: '',
          exitCode: null,
          logLines: ['Восстанавливаем подключение к живому логу обновления…'],
        }
      : null,
  );
  const [polling, setPolling] = useState<boolean>(() => Boolean(initialActive));
  const [reconnecting, setReconnecting] = useState(false);
  const [applyingTag, setApplyingTag] = useState<string | null>(() => initialActive?.targetTag ?? null);
  const [reloadCountdown, setReloadCountdown] = useState<number | null>(null);
  const consoleRef = useRef<HTMLPreElement | null>(null);
  const { allowNextUnload } = useUnsavedChangesContext();

  const isUpdating = Boolean(applyingTag) || progress?.status === 'running' || polling;

  const syncFromResponse = (res: UpdateStatusData) => {
    setData(res);
    setRepoUrl(res.repoUrl || 'https://github.com/john-mavlonov/Restavo_site');
    setAutoCheck(res.autoCheck !== false);
    setIntervalMin(String(res.intervalMin || 10));
    onStatusChange?.(res);
  };

  useEffect(() => {
    let cancelled = false;
    void Promise.allSettled([apiV1.getUpdateStatus(), apiV1.getUpdateProgress()]).then(
      ([statusResult, progResult]) => {
        if (cancelled) return;
        let currentVersion = '';
        if (statusResult.status === 'fulfilled') {
          currentVersion = statusResult.value.currentVersion || '';
          syncFromResponse(statusResult.value);
        }

        if (progResult.status !== 'fulfilled') {
          // If sessionStorage has an active update, polling stays active and shows reconnecting
          return;
        }

        const prog = progResult.value;
        if (prog.status === 'running') {
          setProgress(prog);
          const tag = prog.targetTag || 'update';
          setApplyingTag(tag);
          writeActiveUpdate(tag);
          setPolling(true);
        } else if (prog.status === 'failed') {
          clearActiveUpdate();
          setPolling(false);
          setApplyingTag(null);
          setProgress(prog);
        } else if (prog.status === 'success') {
          clearActiveUpdate();
          setPolling(false);
          setApplyingTag(null);
          const alreadyOnTarget =
            Boolean(currentVersion) && Boolean(prog.targetTag) && prog.targetTag === currentVersion;
          const finishedMs = prog.finishedAt ? Date.parse(prog.finishedAt) : 0;
          const isStale = finishedMs > 0 && Date.now() - finishedMs > 120_000;
          if (!alreadyOnTarget && !isStale && prog.targetTag) {
            setProgress(prog);
          } else {
            setProgress(null);
          }
        } else if (prog.status === 'idle') {
          const stored = readActiveUpdate();
          // Keep polling for up to 15s right after start in case agent hasn't written state yet
          if (stored && Date.now() - stored.startedAt > 15_000) {
            clearActiveUpdate();
            setPolling(false);
            setApplyingTag(null);
            setProgress(null);
          }
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  // Auto-scroll live terminal console to bottom whenever new lines arrive
  useEffect(() => {
    if (consoleRef.current) {
      consoleRef.current.scrollTop = consoleRef.current.scrollHeight;
    }
  }, [progress?.logLines?.length]);

  // Live 1.5s polling of updater-agent progress (survives container restart)
  useEffect(() => {
    if (!polling) return;
    let active = true;
    const poll = async () => {
      try {
        const prog = await apiV1.getUpdateProgress();
        if (!active) return;
        setReconnecting(false);
        setProgress(prog);
        if (prog.status === 'success') {
          clearActiveUpdate();
          setPolling(false);
          setApplyingTag(null);
          setReloadCountdown(2);
          apiV1.getUpdateStatus().then(syncFromResponse).catch(() => null);
          onNotify?.(
            `Обновление ${prog.targetTag} завершено`,
            'Товары, категории и заказы сохранены. Страница обновится автоматически.',
            'success',
          );
        } else if (prog.status === 'failed') {
          clearActiveUpdate();
          setPolling(false);
          setApplyingTag(null);
          onNotify?.('Ошибка обновления', 'Выполнен автооткат на предыдущую версию. См. лог ниже.', 'error');
        } else if (prog.status === 'idle') {
          const stored = readActiveUpdate();
          if (!stored || Date.now() - stored.startedAt > 15_000) {
            clearActiveUpdate();
            setPolling(false);
            setApplyingTag(null);
            setProgress(null);
          }
        }
      } catch {
        // Container app restarts for 2-5 sec during update — keep polling gracefully
        if (active) setReconnecting(true);
      }
    };
    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, 1500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [polling]);

  // Auto-reload page countdown after successful update
  useEffect(() => {
    if (reloadCountdown === null) return;
    if (reloadCountdown <= 0) {
      allowNextUnload();
      window.location.reload();
      return;
    }
    const t = window.setTimeout(() => {
      setReloadCountdown((c) => (c !== null ? c - 1 : null));
    }, 1000);
    return () => window.clearTimeout(t);
  }, [reloadCountdown, allowNextUnload]);

  const handleCheckNow = async () => {
    if (isUpdating) return;
    setChecking(true);
    try {
      const res = await apiV1.checkUpdatesNow();
      syncFromResponse(res);
      if (res.lastError) {
        onNotify?.('Проверка обновлений', res.lastError, 'warning');
      } else if (res.updateAvailable) {
        onNotify?.(`Доступно обновление ${res.latestVersion}`, `Текущая версия: ${res.currentVersion}`, 'info');
      } else {
        onNotify?.(`Установлена актуальная версия ${res.currentVersion}`, 'Новых релизов не найдено', 'success');
      }
    } catch (e) {
      onNotify?.('Ошибка проверки обновлений', e instanceof Error ? e.message : '', 'error');
    } finally {
      setChecking(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isUpdating) return;
    setSavingCfg(true);
    try {
      const res = await apiV1.saveUpdateConfig({
        repoUrl: repoUrl.trim(),
        autoCheck,
        intervalMin: Math.max(1, Math.min(1440, Number.parseInt(intervalMin, 10) || 10)),
        githubToken: githubToken.trim() || undefined,
      });
      syncFromResponse(res);
      setGithubToken('');
      onNotify?.('Настройки обновлений сохранены', res.repoUrl, 'success');
    } catch (err) {
      onNotify?.('Ошибка сохранения настроек', err instanceof Error ? err.message : '', 'error');
    } finally {
      setSavingCfg(false);
    }
  };

  const handleClearToken = async () => {
    if (isUpdating) return;
    setSavingCfg(true);
    try {
      const res = await apiV1.saveUpdateConfig({
        repoUrl: repoUrl.trim(),
        autoCheck,
        intervalMin: Math.max(1, Math.min(1440, Number.parseInt(intervalMin, 10) || 10)),
        githubToken: '__clear__',
      });
      syncFromResponse(res);
      setGithubToken('');
      onNotify?.('GitHub Token очищен', 'Используется публичный доступ tags.atom', 'info');
    } catch (err) {
      onNotify?.('Ошибка очистки токена', err instanceof Error ? err.message : '', 'error');
    } finally {
      setSavingCfg(false);
    }
  };

  const handleApply = async (tag: string, action: 'update' | 'rollback') => {
    if (isUpdating) return;
    setApplyingTag(tag);
    setReloadCountdown(null);
    try {
      const res = await apiV1.applyUpdate(tag, action);
      setManualCmd(res.command);
      if (res.triggered) {
        writeActiveUpdate(tag);
        setProgress({
          webhookEnabled: true,
          agentReachable: true,
          status: 'running',
          action,
          targetTag: tag,
          startedAt: new Date().toISOString(),
          finishedAt: '',
          exitCode: null,
          logLines: [`[${new Date().toLocaleTimeString('ru-RU')}] Запуск ${action} → ${tag} (создаётся автобэкап БД, товары и категории не затрагиваются)…`],
        });
        setPolling(true);
      } else {
        clearActiveUpdate();
        setApplyingTag(null);
      }
      onNotify?.(
        res.triggered ? 'Обновление запущено в 1 клик' : 'Команда готова',
        res.message,
        res.triggered ? 'success' : 'info',
      );
    } catch (err) {
      setApplyingTag(null);
      onNotify?.('Ошибка запуска обновления', err instanceof Error ? err.message : '', 'error');
    }
  };

  const copyCommand = (cmd: string) => {
    navigator.clipboard?.writeText(cmd).catch(() => null);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1800);
    onNotify?.('Команда скопирована', cmd, 'success');
  };

  const current = data?.currentVersion || 'v1.0.0';
  const releases = data?.releases || [];
  const stepMeta = useMemo(() => detectStepProgress(progress), [progress]);

  return (
    <div className="space-y-4">
      {/* Header Status Card */}
      <section className="restavo-surface space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <div
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[15px] font-bold"
              style={{
                backgroundColor: 'var(--restavo-accent-soft)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-accent)',
              }}
            >
              RS
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[16px] font-bold" style={{ color: 'var(--restavo-heading)' }}>
                  RESTAVO Platform
                </h3>
                {data?.updateAvailable ? (
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold"
                    style={{
                      backgroundColor: 'var(--restavo-accent-soft)',
                      border: '1px solid var(--restavo-accent)',
                      color: 'var(--restavo-accent)',
                    }}
                  >
                    <UploadMinimalisticIcon size={14} />
                    Доступно {data.latestVersion}
                  </span>
                ) : (
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold"
                    style={{
                      backgroundColor: 'rgba(16, 185, 129, 0.12)',
                      border: '1px solid rgba(16, 185, 129, 0.3)',
                      color: '#059669',
                    }}
                  >
                    <CheckCircleIcon size={14} />
                    Актуальная версия
                  </span>
                )}
              </div>

              <div
                className="mt-1 flex flex-wrap items-center gap-2 text-[12px]"
                style={{ color: 'var(--restavo-muted)' }}
              >
                <span>
                  Текущая версия:{' '}
                  <b className="font-mono-tabular" style={{ color: 'var(--restavo-heading)' }}>
                    {current}
                  </b>
                </span>
                <span>·</span>
                <span>
                  Автопроверка: {autoCheck ? `вкл. (раз в ${intervalMin} мин)` : 'выкл.'}
                </span>
                {data?.lastCheckedAt && !data.lastCheckedAt.startsWith('0001') && (
                  <>
                    <span>·</span>
                    <span>
                      Проверено:{' '}
                      {new Date(data.lastCheckedAt).toLocaleTimeString('ru-RU', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </>
                )}
                {data?.webhookEnabled && (
                  <>
                    <span>·</span>
                    <span style={{ color: '#059669' }}>1-клик агент активен</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={repoUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl px-3.5 text-[12.5px] font-semibold transition-colors"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              <span>GitHub</span>
              <LinkRoundIcon size={14} />
            </a>
            <button
              type="button"
              disabled={isUpdating}
              onClick={() => setShowConfig((v) => !v)}
              className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3 text-[12.5px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50"
              style={{
                backgroundColor: showConfig ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
                border: `1px solid ${showConfig ? 'var(--restavo-accent)' : 'var(--restavo-border)'}`,
                color: showConfig ? 'var(--restavo-accent)' : 'var(--restavo-heading)',
              }}
            >
              <SettingsMinimalisticIcon size={15} />
              <span>Источник</span>
            </button>
            <button
              type="button"
              onClick={handleCheckNow}
              disabled={checking || isUpdating}
              className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3.5 text-[12.5px] font-semibold transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
              style={{
                backgroundColor: data?.updateAvailable ? 'var(--restavo-section)' : 'var(--restavo-accent)',
                border: data?.updateAvailable ? '1px solid var(--restavo-border)' : undefined,
                color: data?.updateAvailable ? 'var(--restavo-heading)' : '#FFFFFF',
              }}
            >
              <RefreshCircleIcon size={15} className={checking ? 'animate-spin' : ''} />
              <span>{checking ? 'Проверка…' : 'Проверить'}</span>
            </button>
            {data?.updateAvailable && data.latestVersion && (
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => handleApply(data.latestVersion, 'update')}
                className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-4 text-[12.5px] font-bold shadow-xs transition-opacity disabled:cursor-not-allowed disabled:opacity-55"
                style={{
                  backgroundColor: 'var(--restavo-accent)',
                  color: '#FFFFFF',
                }}
              >
                {isUpdating ? (
                  <RefreshCircleIcon size={15} className="animate-spin" />
                ) : (
                  <DownloadMinimalisticIcon size={15} />
                )}
                <span>{isUpdating ? 'Обновление…' : `Обновить до ${data.latestVersion}`}</span>
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Source & Auto-check Configuration */}
        {showConfig && (
          <form
            onSubmit={handleSaveConfig}
            className="space-y-3.5 border-t pt-4 text-[13px]"
            style={{ borderColor: 'var(--restavo-border)' }}
          >
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="space-y-1.5">
                <label className="block text-[12px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                  URL репозитория GitHub или JSON-манифеста
                </label>
                <input
                  value={repoUrl}
                  onChange={(e) => setRepoUrl(e.target.value)}
                  spellCheck={false}
                  placeholder="https://github.com/john-mavlonov/Restavo_site"
                  className="h-9.5 w-full rounded-xl px-3 font-mono text-[12.5px] outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[12px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                    GitHub Token (опционально, для приватного репо){data?.hasToken ? ' · сохранён' : ''}
                  </label>
                  {data?.hasToken && (
                    <button
                      type="button"
                      onClick={handleClearToken}
                      disabled={savingCfg || isUpdating}
                      className="cursor-pointer text-[11px] font-semibold underline"
                      style={{ color: '#DC2626' }}
                    >
                      Очистить токен
                    </button>
                  )}
                </div>
                <input
                  type="password"
                  value={githubToken}
                  onChange={(e) => setGithubToken(e.target.value)}
                  placeholder={data?.hasToken ? '•••••••• (оставьте пустым чтобы не менять)' : 'ghp_...'}
                  className="h-9.5 w-full rounded-xl px-3 font-mono text-[12.5px] outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4">
                <Switch
                  checked={autoCheck}
                  onChange={(e) => setAutoCheck(e.currentTarget.checked)}
                  label="Автопроверка обновлений"
                  size="sm"
                />
                <div className="inline-flex items-center gap-2 text-[12.5px]" style={{ color: 'var(--restavo-muted)' }}>
                  <span>Интервал:</span>
                  <NumericInput
                    min={1}
                    max={1440}
                    step={5}
                    value={intervalMin}
                    onChange={(e) => setIntervalMin(e.target.value)}
                    className="font-mono-tabular h-8 w-20 rounded-lg px-2.5 text-center text-[12.5px] font-semibold outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                  <span>мин</span>
                </div>
              </div>

              <button
                type="submit"
                disabled={savingCfg || isUpdating}
                className="inline-flex h-9 cursor-pointer items-center justify-center rounded-xl px-4 text-[12.5px] font-semibold disabled:opacity-55"
                style={{
                  backgroundColor: 'var(--restavo-accent)',
                  color: '#FFFFFF',
                }}
              >
                {savingCfg ? 'Сохранение…' : 'Сохранить и проверить'}
              </button>
            </div>
          </form>
        )}

        {data?.lastError && (
          <div
            className="flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-[12.5px]"
            style={{
              backgroundColor: 'rgba(245, 158, 11, 0.12)',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              color: 'var(--restavo-heading)',
            }}
          >
            <DangerTriangleIcon size={16} className="mt-0.5 shrink-0" style={{ color: '#D97706' }} />
            <span>{data.lastError}</span>
          </div>
        )}

        {/* Data-safety guarantee banner */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-[12px]"
          style={{
            backgroundColor: 'rgba(16, 185, 129, 0.08)',
            border: '1px solid rgba(16, 185, 129, 0.25)',
            color: 'var(--restavo-heading)',
          }}
        >
          <div className="flex items-center gap-2">
            <CheckCircleIcon size={15} className="shrink-0" style={{ color: '#059669' }} />
            <span>
              Обновления не затрагивают товары, категории, фото и заказы — перед стартом автоматически создаётся бэкап PostgreSQL и проверяется <code className="font-mono">/api/health</code> с автооткатом.
            </span>
          </div>
          {!data?.webhookEnabled && (
            <button
              type="button"
              onClick={() => copyCommand('sudo bash /opt/restavo_site/deploy/install-updater-agent.sh')}
              className="shrink-0 cursor-pointer rounded-lg px-2.5 py-1 text-[11.5px] font-semibold"
              style={{
                backgroundColor: 'var(--restavo-surface)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-accent)',
              }}
            >
              Подключить 1-клик на VPS
            </button>
          )}
        </div>

        {/* Live Real-Time Terminal Console & Step Progress (themed for Light & Dark admin) */}
        {progress && progress.status !== 'idle' && (
          <div
            className="space-y-3 rounded-2xl p-4"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: `1px solid ${
                progress.status === 'success'
                  ? 'rgba(16, 185, 129, 0.45)'
                  : progress.status === 'failed'
                    ? 'rgba(220, 38, 38, 0.45)'
                    : 'var(--restavo-accent)'
              }`,
              color: 'var(--restavo-text)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 text-[13px] font-bold">
                {progress.status === 'running' && (
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold"
                    style={{
                      backgroundColor: 'var(--restavo-accent-soft)',
                      color: 'var(--restavo-accent)',
                    }}
                  >
                    <span
                      className="h-2 w-2 animate-pulse rounded-full"
                      style={{ backgroundColor: 'var(--restavo-accent)' }}
                    />
                    {reconnecting ? 'ПЕРЕЗАПУСК…' : 'LIVE'}
                  </span>
                )}
                {progress.status === 'success' && (
                  <CheckCircleIcon size={17} style={{ color: '#059669' }} />
                )}
                {progress.status === 'failed' && (
                  <DangerTriangleIcon size={17} style={{ color: '#DC2626' }} />
                )}
                <span style={{ color: 'var(--restavo-heading)' }}>
                  {progress.status === 'running'
                    ? `${progress.action === 'rollback' ? 'Откат' : 'Обновление'} → ${progress.targetTag} · ${stepMeta.label}`
                    : progress.status === 'success'
                      ? `Готово: ${progress.action === 'rollback' ? 'откат' : 'обновление'} → ${progress.targetTag} завершён`
                      : `Ошибка (${progress.action} → ${progress.targetTag}, код ${progress.exitCode ?? 'err'})`}
                </span>
              </div>

              {progress.status === 'success' && (
                <div className="flex items-center gap-2">
                  {reloadCountdown !== null && (
                    <span className="font-mono-tabular text-[11.5px] font-semibold" style={{ color: '#059669' }}>
                      Автообновление через {reloadCountdown} сек…
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-[11.5px] font-semibold text-white transition-opacity hover:opacity-90"
                    style={{ backgroundColor: '#059669' }}
                  >
                    <RefreshCircleIcon size={13} />
                    <span>Обновить сейчас</span>
                  </button>
                  {reloadCountdown !== null && (
                    <button
                      type="button"
                      onClick={() => setReloadCountdown(null)}
                      className="h-7 cursor-pointer rounded-lg px-2 text-[11px] font-medium"
                      style={{
                        backgroundColor: 'var(--restavo-surface)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-muted)',
                      }}
                    >
                      Отмена
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Step Progress Bar */}
            <div
              className="h-1.5 w-full overflow-hidden rounded-full"
              style={{ backgroundColor: 'var(--restavo-border)' }}
            >
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${stepMeta.pct}%`,
                  backgroundColor:
                    progress.status === 'failed'
                      ? '#DC2626'
                      : progress.status === 'success'
                        ? '#059669'
                        : 'var(--restavo-accent)',
                }}
              />
            </div>

            {/* Live scrolling terminal log */}
            <pre
              ref={consoleRef}
              className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-xl p-3 font-mono text-[11.5px] leading-relaxed"
              style={{
                backgroundColor: 'var(--restavo-surface)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-text)',
              }}
            >
              {progress.logLines.length > 0
                ? progress.logLines.slice(-60).join('\n')
                : 'Ожидание вывода от агента обновлений…'}
            </pre>
          </div>
        )}

        {/* Manual CLI command bar */}
        {manualCmd && (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl p-3.5"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-accent)',
            }}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <CodeSquareIcon size={18} className="shrink-0" style={{ color: 'var(--restavo-accent)' }} />
              <code className="truncate font-mono text-[12.5px] font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                {manualCmd}
              </code>
            </div>
            <button
              type="button"
              onClick={() => copyCommand(manualCmd)}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-[12px] font-semibold"
              style={{
                backgroundColor: 'var(--restavo-surface)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              {copiedCmd ? (
                <CheckCircleIcon size={14} style={{ color: '#059669' }} />
              ) : (
                <CopyIcon size={14} />
              )}
              <span>{copiedCmd ? 'Скопировано' : 'Копировать'}</span>
            </button>
          </div>
        )}
      </section>

      {/* Releases Changelog Feed */}
      <div className="space-y-3">
        {releases.length === 0 ? (
          <section className="restavo-surface space-y-2 p-8 text-center">
            <p className="text-[14px] font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Релизы в репозитории пока не опубликованы
            </p>
            <p className="mx-auto max-w-xl text-[12.5px]" style={{ color: 'var(--restavo-muted)' }}>
              Как только вы создадите тег{' '}
              <code className="font-mono font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                v1.0.0
              </code>{' '}
              на GitHub, список изменений появится здесь автоматически.
            </p>
          </section>
        ) : (
          releases.map((rel) => {
            const isCurrent = rel.tagName === current;
            const isNewer = !isCurrent && isNewerSemver(rel.tagName, current);
            const isThisActive = applyingTag === rel.tagName && isUpdating;
            return (
              <article
                key={rel.tagName}
                className="restavo-surface space-y-3 p-5"
                style={{
                  borderColor: isCurrent ? 'rgba(16, 185, 129, 0.45)' : undefined,
                }}
              >
                <div
                  className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5"
                  style={{ borderColor: 'var(--restavo-border)' }}
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <TagPriceIcon size={16} style={{ color: 'var(--restavo-accent)' }} />
                    <span className="font-mono text-[14.5px] font-bold" style={{ color: 'var(--restavo-heading)' }}>
                      {rel.tagName}
                    </span>
                    {isCurrent && (
                      <span
                        className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                        style={{ backgroundColor: 'rgba(16, 185, 129, 0.14)', color: '#059669' }}
                      >
                        Установлена
                      </span>
                    )}
                    {rel.prerelease && (
                      <span
                        className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                        style={{ backgroundColor: 'rgba(245, 158, 11, 0.15)', color: '#D97706' }}
                      >
                        Pre-release
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    {rel.publishedAt && (
                      <span
                        className="inline-flex items-center gap-1 text-[12px]"
                        style={{ color: 'var(--restavo-muted)' }}
                      >
                        <CalendarIcon size={14} />
                        {formatDateRu(rel.publishedAt)}
                      </span>
                    )}
                    {!isCurrent && (
                      <button
                        type="button"
                        disabled={isUpdating}
                        onClick={() => handleApply(rel.tagName, isNewer ? 'update' : 'rollback')}
                        className="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 text-[12px] font-semibold transition-opacity disabled:cursor-not-allowed disabled:opacity-45"
                        style={
                          isNewer
                            ? {
                                backgroundColor: 'var(--restavo-accent)',
                                color: '#FFFFFF',
                              }
                            : {
                                backgroundColor: 'var(--restavo-section)',
                                border: '1px solid var(--restavo-border)',
                                color: 'var(--restavo-heading)',
                              }
                        }
                      >
                        {isThisActive ? (
                          <RefreshCircleIcon size={14} className="animate-spin" />
                        ) : isNewer ? (
                          <DownloadMinimalisticIcon size={14} />
                        ) : (
                          <RestartIcon size={14} />
                        )}
                        <span>
                          {isThisActive ? 'Выполняется…' : isNewer ? 'Установить' : 'Откатиться'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                <div
                  className="restavo-section-bg max-h-60 overflow-y-auto whitespace-pre-wrap rounded-xl p-3.5 text-[12.5px] leading-relaxed"
                  style={{ color: 'var(--restavo-text)' }}
                >
                  {rel.body?.trim() || 'Описание изменений не указано.'}
                </div>

                {rel.htmlUrl && (
                  <div>
                    <a
                      href={rel.htmlUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[12px] font-semibold hover:underline"
                      style={{ color: 'var(--restavo-accent)' }}
                    >
                      <span>Полный список изменений на GitHub</span>
                      <LinkRoundIcon size={13} />
                    </a>
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>

      {/* Quick VPS Management Cheat-sheet */}
      <section className="restavo-surface flex flex-wrap items-center justify-between gap-3 p-4 text-[12.5px]">
        <div style={{ color: 'var(--restavo-muted)' }}>
          Ручное управление на VPS (с автобэкапом БД):{' '}
          <code className="font-mono font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            sudo restavo update
          </code>{' '}
          ·{' '}
          <code className="font-mono font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            sudo restavo rollback v1.0.0
          </code>{' '}
          ·{' '}
          <code className="font-mono font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            sudo restavo backup
          </code>
        </div>
        <button
          type="button"
          onClick={() => copyCommand('sudo restavo update')}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-[12px] font-semibold"
          style={{
            backgroundColor: 'var(--restavo-section)',
            border: '1px solid var(--restavo-border)',
            color: 'var(--restavo-heading)',
          }}
        >
          <CopyIcon size={14} />
          <span>Копировать update</span>
        </button>
      </section>
    </div>
  );
}
