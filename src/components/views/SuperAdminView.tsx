import React, { useState } from 'react';
import { Switch } from '@mantine/core';
import {
  CodeSquareIcon,
  CopyIcon,
  DownloadMinimalisticIcon,
  KeyMinimalisticIcon,
  Palette2Icon,
  RefreshCircleIcon,
  Server2Icon,
  ShieldCheckIcon,
} from '../icons/SolarIcons';
import { usePlatform } from '../../context/PlatformContext';
import { autoContrastGuard } from '../../utils/themeEngine';
import { AuditLogPanel } from '../common/AuditLogPanel';
import { ApiDiagnosticsPanel } from '../common/ApiDiagnosticsPanel';
import { ArchitectureQualityPanel } from '../common/ArchitectureQualityPanel';
import { DatabaseBackupCard } from '../common/DatabaseBackupCard';
import { DatabaseInfraPanel } from '../common/DatabaseInfraPanel';
import { LicenseControlPanel } from '../common/LicenseControlPanel';
import { SecretVaultPanel } from '../common/SecretVaultPanel';
import { WorkerQueuePanel } from '../common/WorkerQueuePanel';
import { UpdatesPanel } from './UpdatesPanel';
import { ThemedSelect } from '../ui/ThemedSelect';

interface HealthReport {
  status: string;
  instanceUid: string;
  licenseMode?: string;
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
  caddy: { autoHttps: boolean; sslDaysRemaining: number };
  memoryMb: number;
}

export function SuperAdminView() {
  const {
    adminTheme,
    updateAdminThemeTokens,
    saSecrets,
    setSaSecrets,
    appendLog,
    products,
    branches,
    integrationsStatus,
    telegramNotifications,
    sendBranchTelegramTest,
    registerTelegramWebhook,
    simulateTelegramInlineAction,
    notifySuccess,
    notifyInfo,
  } = usePlatform();

  const [tab, setTab] = useState<'sso' | 'updates' | 'secret_vault' | 'database' | 'api_diagnostics' | 'worker_queue' | 'architecture' | 'telegram_payments' | 'admin_palette' | 'secrets_logs'>('sso');
  const [updateAvailableBadge, setUpdateAvailableBadge] = useState(false);
  const [health, setHealth] = useState<HealthReport | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [testBranchId, setTestBranchId] = useState<string>('');
  const [tgBusy, setTgBusy] = useState(false);
  const [webhookStatusMsg, setWebhookStatusMsg] = useState<string | null>(null);

  const [paletteEditMode, setPaletteEditMode] = useState<'light' | 'dark'>('light');

  const checkHealth = async () => {
    setHealthLoading(true);
    try {
      const res = await fetch('/api/health');
      const data = (await res.json()) as HealthReport;
      setHealth(data);
      appendLog('INFO', 'HealthCheck', `Проверка /api/health: ${data.database.engine}, RAM ${data.memoryMb} MB`);
    } catch {
      notifyInfo('Ошибка /api/health', 'Не удалось получить ответ от сервера');
    } finally {
      setHealthLoading(false);
    }
  };

  const exportYmlCatalog = () => {
    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<yml_catalog date="2026-12-01 14:20">',
      '  <shop><offers>',
      ...products.map(
        (p) => `    <offer id="${p.id}" available="${p.inStock}"><name>${p.name}</name><price>${p.price}</price></offer>`,
      ),
      '  </offers></shop>',
      '</yml_catalog>',
    ].join('\n');
    const blob = new Blob([xml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'restavo-catalog.yml.xml';
    a.click();
    URL.revokeObjectURL(url);
    appendLog('INFO', 'YmlExport', `Экспортирован YML-каталог (${products.length} позиций)`);
    notifySuccess('YML-каталог выгружен', `Позиций в файле: ${products.length}`);
  };

  const installCommand = `curl -fsSL https://get.restavo.ru/install.sh | sudo bash -s -- --enroll rst_enroll_8f3a92d1 --domain kurorice.ru --pg16`;

  const currentTokens = paletteEditMode === 'light' ? adminTheme.lightTokens : adminTheme.darkTokens;
  const contrastCheck = autoContrastGuard(currentTokens.text, currentTokens.surface, 4.5);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Скрытый контур Супер-админа RESTAVO
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Недоступен владельцу и операторам: Ed25519 SSO, API-ключи, лицензия и диагностика VPS
          </p>
        </div>

        <div
          className="inline-flex flex-wrap gap-1 rounded-xl p-1"
          style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
        >
          {(
            [
              { id: 'sso', label: 'SSO, Лицензия и VPS', icon: ShieldCheckIcon },
              { id: 'updates', label: updateAvailableBadge ? 'Обновления •' : 'Обновления', icon: RefreshCircleIcon },
              { id: 'secret_vault', label: 'Хранилище секретов (Vault)', icon: KeyMinimalisticIcon },
              { id: 'database', label: 'Инфраструктура и БД', icon: Server2Icon },
              { id: 'api_diagnostics', label: 'API и Диагностика', icon: CodeSquareIcon },
              { id: 'worker_queue', label: 'Очередь задач и События', icon: Server2Icon },
              { id: 'architecture', label: 'Архитектура и Качество', icon: Server2Icon },
              { id: 'telegram_payments', label: `Telegram и Платежи (${telegramNotifications.length})`, icon: Server2Icon },
              { id: 'admin_palette', label: 'Палитра админки', icon: Palette2Icon },
              { id: 'secrets_logs', label: 'Ключи, YML и AppLog', icon: KeyMinimalisticIcon },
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
      </div>

      {/* TAB: TRAXIO-style Auto-Updater */}
      {tab === 'updates' && (
        <UpdatesPanel
          onStatusChange={(st) => setUpdateAvailableBadge(Boolean(st.updateAvailable))}
          onNotify={(title, detail, type) => {
            if (type === 'success') notifySuccess(title, detail);
            else notifyInfo(title, detail);
          }}
        />
      )}

      {/* TAB 1: Central Ed25519 SSO, Signed License Lease, Entitlements & VPS Diagnostics */}
      {tab === 'sso' && (
        <div className="space-y-5">
          <LicenseControlPanel />

          <section className="restavo-surface p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Server2Icon size={20} style={{ color: 'var(--restavo-accent)' }} />
                <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Диагностика VPS, Docker + Caddy 2 + PostgreSQL 16
                </h3>
              </div>
              <button
                type="button"
                onClick={checkHealth}
                disabled={healthLoading}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              >
                <RefreshCircleIcon size={16} />
                <span>{healthLoading ? 'Пинг…' : 'Проверить /api/health'}</span>
              </button>
            </div>

            {health ? (
              <div className="restavo-section-bg grid grid-cols-2 gap-3 p-4 text-xs">
                <div>
                  <div style={{ color: 'var(--restavo-muted)' }}>База данных</div>
                  <div className="font-mono-tabular font-semibold" style={{ color: '#059669' }}>
                    {health.database.engine}
                    {typeof health.database.appliedMigrations === 'number'
                      ? ` · v${String(health.database.appliedMigrations).padStart(3, '0')}`
                      : ''}
                  </div>
                  <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Пул: {health.database.poolActive}/{health.database.poolMax ?? health.database.poolTotal ?? 1} · {health.database.extensions.slice(0, 2).join(', ')}
                  </div>
                </div>
                <div>
                  <div style={{ color: 'var(--restavo-muted)' }}>Caddy 2 Auto-HTTPS</div>
                  <div className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    SSL активен · {health.caddy.sslDaysRemaining} дн.
                  </div>
                </div>
                <div>
                  <div style={{ color: 'var(--restavo-muted)' }}>Память процесса</div>
                  <div className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    {health.memoryMb} MB RSS
                  </div>
                </div>
                <div>
                  <div style={{ color: 'var(--restavo-muted)' }}>Uptime узла и лицензия</div>
                  <div className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    {health.uptimeSec} сек · {health.instanceUid}
                    {health.licenseMode ? ` · ${health.licenseMode}` : ''}
                  </div>
                </div>
              </div>
            ) : (
              <div className="restavo-section-bg p-4 text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Нажмите «Проверить /api/health», чтобы получить живую сводку Docker-узла, PostgreSQL 16 и Caddy SSL.
              </div>
            )}

            <div className="space-y-2 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  1-строчный bash-инсталлятор VPS (restavo-install.sh)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(installCommand).catch(() => undefined);
                    notifySuccess('Команда скопирована', 'Готова к запуску на Ubuntu 22/24 LTS');
                  }}
                  className="inline-flex items-center gap-1 font-semibold"
                  style={{ color: 'var(--restavo-accent)' }}
                >
                  <CopyIcon size={14} />
                  <span>Копировать</span>
                </button>
              </div>
              <pre
                className="font-mono-tabular overflow-x-auto rounded-xl p-3 text-[11px]"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              >
                {installCommand}
              </pre>
            </div>
          </section>
        </div>
      )}

      {/* TAB: SECRET VAULT & KEY ROTATION (CHAPTER 05) */}
      {tab === 'secret_vault' && <SecretVaultPanel />}

      {/* TAB: POSTGRESQL INFRASTRUCTURE & MIGRATIONS (CHAPTER 02) */}
      {tab === 'database' && <DatabaseInfraPanel />}

      {/* TAB: API PLATFORM, OPENAPI 3.1 & DIAGNOSTICS (CHAPTER 03) */}
      {tab === 'api_diagnostics' && <ApiDiagnosticsPanel />}

      {/* TAB: BACKGROUND JOB QUEUE, WORKER & TRANSACTIONAL OUTBOX (CHAPTER 04) */}
      {tab === 'worker_queue' && <WorkerQueuePanel />}

      {/* TAB: ARCHITECTURE & QUALITY GATE (CHAPTER 01) */}
      {tab === 'architecture' && <ArchitectureQualityPanel />}

      {/* TAB: TELEGRAM BOT OUTBOX & PAYMENTS RUNTIME STATUS */}
      {tab === 'telegram_payments' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <section className="restavo-surface lg:col-span-5 p-5 space-y-4 h-fit">
            <div>
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Серверные секреты эквайринга и Telegram
              </h3>
              <p className="text-xs mt-1" style={{ color: 'var(--restavo-muted)' }}>
                Ключи задаются в <strong>Settings → Secrets</strong> и никогда не передаются в браузер. Без ключей автоматически активны Тест-шлюз оплаты и Telegram Outbox.
              </p>
            </div>

            <div className="divide-y text-xs" style={{ borderColor: 'var(--restavo-border)' }}>
              {[
                {
                  label: 'ЮKassa (YOOKASSA_SHOP_ID + SECRET_KEY)',
                  active: integrationsStatus.yookassaConfigured,
                  fallback: 'Тест-шлюз активен',
                },
                {
                  label: 'Т-Банк СБП (TBANK_TERMINAL_KEY + PASSWORD)',
                  active: integrationsStatus.tbankConfigured,
                  fallback: 'Тест-шлюз активен',
                },
                {
                  label: 'Telegram Bot (TELEGRAM_BOT_TOKEN)',
                  active: integrationsStatus.telegramConfigured,
                  fallback: 'Режим Outbox-превью',
                },
                {
                  label: 'Секрет Telegram Webhook (TELEGRAM_WEBHOOK_SECRET)',
                  active: integrationsStatus.telegramWebhookSecretConfigured,
                  fallback: 'Не задан',
                },
                {
                  label: 'DaData подсказки адресов (DADATA_API_KEY)',
                  active: Boolean(integrationsStatus.dadataConfigured),
                  fallback: 'Встроенный справочник города',
                },
              ].map((row) => (
                <div key={row.label} className="flex items-center justify-between gap-2 py-2.5">
                  <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-text)' }}>
                    {row.label}
                  </span>
                  <span
                    className="shrink-0 font-semibold"
                    style={{ color: row.active ? '#059669' : 'var(--restavo-accent)' }}
                  >
                    {row.active ? 'Боевой режим' : row.fallback}
                  </span>
                </div>
              ))}
            </div>

            <div className="space-y-2.5 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
              <label htmlFor="tg-test-branch" className="block text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Тестовое уведомление в чат филиала
              </label>
              <div className="flex items-center gap-2">
                <div className="flex-1">
                  <ThemedSelect
                    id="tg-test-branch"
                    size="xs"
                    value={testBranchId || branches[0]?.id || ''}
                    onChange={(val) => val && setTestBranchId(val)}
                    data={branches.map((b) => ({
                      value: b.id,
                      label: `${b.name} (${b.telegramChatId || 'chat_id не задан'})`,
                    }))}
                    allowDeselect={false}
                  />
                </div>
                <button
                  type="button"
                  disabled={tgBusy}
                  onClick={async () => {
                    setTgBusy(true);
                    try {
                      await sendBranchTelegramTest(testBranchId || branches[0]?.id || 'br-nevsky');
                    } catch (err) {
                      notifyInfo('Ошибка отправки', err instanceof Error ? err.message : '');
                    } finally {
                      setTgBusy(false);
                    }
                  }}
                  className="h-9 rounded-xl px-3.5 text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--restavo-accent)',
                    color: 'var(--restavo-accent-contrast)',
                  }}
                >
                  Отправить тест
                </button>
              </div>

              <button
                type="button"
                disabled={tgBusy}
                onClick={async () => {
                  setTgBusy(true);
                  setWebhookStatusMsg(null);
                  try {
                    const res = await registerTelegramWebhook();
                    setWebhookStatusMsg(`${res.ok ? 'OK' : 'Внимание'}: ${res.message}`);
                    if (res.ok) notifySuccess('Telegram Webhook зарегистрирован', res.webhookUrl);
                  } catch (err) {
                    setWebhookStatusMsg(err instanceof Error ? err.message : 'Ошибка регистрации Webhook');
                  } finally {
                    setTgBusy(false);
                  }
                }}
                className="h-9 w-full rounded-xl text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                Зарегистрировать Telegram Webhook (/api/webhooks/telegram)
              </button>

              {webhookStatusMsg && (
                <div
                  className="rounded-xl p-2.5 text-[11px]"
                  style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-text)' }}
                >
                  {webhookStatusMsg}
                </div>
              )}
            </div>
          </section>

          <section className="restavo-surface lg:col-span-7 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Telegram Outbox и inline-кнопки кухни
                </h3>
                <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Карточки заказов, отправленные в чаты филиалов. Нажмите inline-кнопку под карточкой, чтобы проверить смену статуса и синхронизацию с доской кухни по SSE.
                </p>
              </div>
            </div>

            {telegramNotifications.length === 0 ? (
              <div
                className="rounded-xl p-6 text-center text-xs"
                style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}
              >
                Пока нет отправленных карточек. Оформите заказ на витрине или нажмите «Отправить тест» слева.
              </div>
            ) : (
              <div className="max-h-[460px] space-y-3 overflow-y-auto pr-1">
                {telegramNotifications.map((msg) => (
                  <div
                    key={msg.id}
                    className="rounded-xl p-3.5 space-y-2.5"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {msg.branchName} · chat {msg.chatId}
                      </span>
                      <span
                        className="font-mono-tabular font-semibold"
                        style={{
                          color:
                            msg.deliveryStatus === 'sent'
                              ? '#059669'
                              : msg.deliveryStatus === 'failed'
                                ? '#DC2626'
                                : 'var(--restavo-accent)',
                        }}
                      >
                        {msg.deliveryStatus === 'sent'
                          ? 'Доставлено в Telegram'
                          : msg.deliveryStatus === 'failed'
                            ? `Ошибка: ${msg.errorText || 'API'}`
                            : 'Outbox-превью'}{' '}
                        · {msg.updatedAt}
                      </span>
                    </div>

                    <pre
                      className="whitespace-pre-wrap rounded-lg p-3 font-sans text-xs leading-relaxed"
                      style={{
                        backgroundColor: 'var(--restavo-surface)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-text)',
                      }}
                    >
                      {msg.text}
                    </pre>

                    {msg.buttons.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {msg.buttons.map((btn) => (
                          <button
                            key={btn.callbackData}
                            type="button"
                            onClick={() => simulateTelegramInlineAction(btn.callbackData)}
                            className="h-8 rounded-lg px-3 text-xs font-semibold transition-opacity hover:opacity-90"
                            style={{
                              backgroundColor: 'var(--restavo-accent)',
                              color: 'var(--restavo-accent-contrast)',
                            }}
                          >
                            {btn.text}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB: FULL ADMIN PALETTE TOKENS */}
      {tab === 'admin_palette' && (
        <section className="restavo-surface max-w-3xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Полный редактор токенов админ-панели (AdminThemeSettings)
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
                  className="rounded-lg px-3 py-1 text-xs font-semibold"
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

      {/* TAB 4: SECRETS, YML & APPLOG */}
      {tab === 'secrets_logs' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <section className="restavo-surface lg:col-span-6 p-5 space-y-4">
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Интеграции, эквайринг 54-ФЗ и adminPath
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              <div>
                <label htmlFor="sa-path" className="mb-1 block" style={{ color: 'var(--restavo-muted)' }}>
                  Скрытый URL (adminPath)
                </label>
                <input
                  id="sa-path"
                  type="text"
                  value={saSecrets.adminPath}
                  onChange={(e) => setSaSecrets((p) => ({ ...p, adminPath: e.target.value }))}
                  className="font-mono-tabular h-9 w-full rounded-xl px-3 outline-none"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                />
              </div>
              <div>
                <label htmlFor="sa-yk" className="mb-1 block" style={{ color: 'var(--restavo-muted)' }}>
                  ЮKassa Shop ID
                </label>
                <input
                  id="sa-yk"
                  type="text"
                  value={saSecrets.yookassaShopId}
                  onChange={(e) => setSaSecrets((p) => ({ ...p, yookassaShopId: e.target.value }))}
                  className="font-mono-tabular h-9 w-full rounded-xl px-3 outline-none"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                />
              </div>
              <ThemedSelect
                id="sa-pos"
                label="POS-система"
                size="xs"
                value={saSecrets.posProvider}
                onChange={(val) => val && setSaSecrets((p) => ({ ...p, posProvider: val as 'none' | 'frontpad' | 'iiko' }))}
                data={[
                  { value: 'none', label: 'Отключена' },
                  { value: 'frontpad', label: 'Frontpad API' },
                  { value: 'iiko', label: 'iiko Cloud API + iikoCard' },
                ]}
                allowDeselect={false}
              />
              <div>
                <label htmlFor="sa-cf" className="mb-1 block" style={{ color: 'var(--restavo-muted)' }}>
                  Cloudflare Worker Telegram Proxy
                </label>
                <input
                  id="sa-cf"
                  type="text"
                  value={saSecrets.telegramWorkerUrl}
                  onChange={(e) => setSaSecrets((p) => ({ ...p, telegramWorkerUrl: e.target.value }))}
                  className="font-mono-tabular h-9 w-full rounded-xl px-3 outline-none"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
              <div className="flex items-center gap-2 text-xs">
                <Switch
                  size="sm"
                  color="indigo"
                  checked={saSecrets.fiscal54FzEnabled}
                  onChange={() => setSaSecrets((p) => ({ ...p, fiscal54FzEnabled: !p.fiscal54FzEnabled }))}
                  aria-label="Онлайн-чеки 54-ФЗ"
                />
                <span>Чеки 54-ФЗ (ЮKassa / Т-Банк)</span>
              </div>

              <button
                type="button"
                onClick={exportYmlCatalog}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              >
                <DownloadMinimalisticIcon size={15} />
                <span>Экспорт YML</span>
              </button>
            </div>
          </section>

          <div className="lg:col-span-6 space-y-5">
            <DatabaseBackupCard />
          </div>

          <div className="lg:col-span-12">
            <AuditLogPanel />
          </div>
        </div>
      )}
    </div>
  );
}
