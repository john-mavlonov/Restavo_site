import React from 'react';
import { CheckCircleIcon, MoonIcon, Sun2Icon } from '../icons/SolarIcons';
import { usePlatform } from '../../context/PlatformContext';
import { ADMIN_THEME_PRESETS, contrastRatio, getAccessibleOnAccent } from '../../utils/themeEngine';
import { DatabaseBackupCard } from '../common/DatabaseBackupCard';

export function SettingsView() {
  const {
    brandSettings,
    setBrandSettings,
    adminTheme,
    toggleAdminThemeMode,
    applyAdminPreset,
    setAdminCustomAccent,
    saSecrets,
    integrationsStatus,
    license,
    branches,
    notifySuccess,
  } = usePlatform();

  const accentContrast = contrastRatio(getAccessibleOnAccent(adminTheme.customAccent), adminTheme.customAccent);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
          Настройки владельца и тема админки
        </h2>
        <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
          Только безопасные и понятные параметры бренда — технические ключи и логи скрыты в контуре Супер-админа
        </p>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Brand & Russian Social Links */}
        <section className="restavo-surface lg:col-span-7 p-5 space-y-5">
          <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Бренд, префикс заказов и каналы связи
          </h3>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="st-brand" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Название бренда (White-label)
              </label>
              <input
                id="st-brand"
                type="text"
                value={brandSettings.brandName}
                onChange={(e) => setBrandSettings((prev) => ({ ...prev, brandName: e.target.value }))}
                className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              />
            </div>
            <div>
              <label htmlFor="st-prefix" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Префикс номеров заказов
              </label>
              <input
                id="st-prefix"
                type="text"
                maxLength={5}
                value={brandSettings.orderPrefix}
                onChange={(e) => setBrandSettings((prev) => ({ ...prev, orderPrefix: e.target.value.toUpperCase() }))}
                className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm uppercase outline-none"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              />
            </div>
            <div>
              <label htmlFor="st-phone" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Телефон поддержки
              </label>
              <input
                id="st-phone"
                type="text"
                value={brandSettings.supportPhone}
                onChange={(e) => setBrandSettings((prev) => ({ ...prev, supportPhone: e.target.value }))}
                className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm outline-none"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              />
            </div>
            <div>
              <label htmlFor="st-email" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Email для гостей
              </label>
              <input
                id="st-email"
                type="email"
                value={brandSettings.supportEmail}
                onChange={(e) => setBrandSettings((prev) => ({ ...prev, supportEmail: e.target.value }))}
                className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              />
            </div>
          </div>

          <div className="space-y-3 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
            <div className="text-xs font-semibold" style={{ color: 'var(--restavo-muted)' }}>
              Соцсети и геосервисы РФ/СНГ
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {(
                [
                  { key: 'telegram', label: 'Telegram' },
                  { key: 'vk', label: 'ВКонтакте' },
                  { key: 'yandexMaps', label: 'Яндекс.Карты' },
                  { key: 'twoGis', label: '2ГИС' },
                  { key: 'whatsapp', label: 'WhatsApp' },
                ] as const
              ).map((social) => (
                <div key={social.key}>
                  <label htmlFor={`soc-${social.key}`} className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    {social.label}
                  </label>
                  <input
                    id={`soc-${social.key}`}
                    type="url"
                    value={brandSettings.links[social.key]}
                    onChange={(e) =>
                      setBrandSettings((prev) => ({
                        ...prev,
                        links: { ...prev.links, [social.key]: e.target.value },
                      }))
                    }
                    className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                    style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                  />
                </div>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => notifySuccess('Настройки бренда сохранены', 'Обновлены контакты и ссылки на витрине')}
            className="h-10 rounded-xl px-5 text-xs font-semibold"
            style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
          >
            Сохранить настройки
          </button>
        </section>

        {/* Right: Isolated Admin Panel Theme + Integrations Status */}
        <div className="lg:col-span-5 space-y-5">
          <section className="restavo-surface p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Тема самой админ-панели
                </h3>
                <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Не влияет на дизайн клиентской витрины
                </p>
              </div>
              <button
                type="button"
                onClick={toggleAdminThemeMode}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              >
                {adminTheme.mode === 'dark' ? <Sun2Icon size={16} /> : <MoonIcon size={16} />}
                <span>{adminTheme.mode === 'dark' ? 'Светлая' : 'Тёмная'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {ADMIN_THEME_PRESETS.map((preset) => {
                const active = adminTheme.presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyAdminPreset(preset.id)}
                    className="flex items-center gap-2.5 rounded-xl p-3 text-left text-xs transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
                      border: active ? '1px solid var(--restavo-accent)' : '1px solid var(--restavo-border)',
                    }}
                  >
                    <span className="h-4 w-4 shrink-0 rounded-full" style={{ backgroundColor: preset.accent }} />
                    <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      {preset.name}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between pt-2 text-xs" style={{ borderTop: '1px solid var(--restavo-border)' }}>
              <label htmlFor="admin-accent-picker" className="font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Свой акцент админки (WCAG {accentContrast.toFixed(1)}:1)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="admin-accent-picker"
                  type="color"
                  value={adminTheme.customAccent}
                  onChange={(e) => setAdminCustomAccent(e.target.value)}
                  className="h-8 w-10 cursor-pointer rounded border-0 bg-transparent"
                />
                <span className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  {adminTheme.customAccent.toUpperCase()}
                </span>
              </div>
            </div>
          </section>

          {/* Safe Integration Status (no API keys shown to Owner) */}
          <section className="restavo-surface p-5 space-y-3">
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Подключённые модули и тариф
            </h3>
            <div className="divide-y text-xs" style={{ borderColor: 'var(--restavo-border)' }}>
              {[
                {
                  name: 'Эквайринг ЮKassa + 54-ФЗ',
                  ok: integrationsStatus.yookassaConfigured,
                  label: integrationsStatus.yookassaConfigured ? 'Боевой API' : 'Тест-шлюз',
                },
                {
                  name: 'Т-Банк СБП',
                  ok: integrationsStatus.tbankConfigured,
                  label: integrationsStatus.tbankConfigured ? 'Боевой API' : 'Тест-шлюз',
                },
                {
                  name: 'Telegram Bot (уведомления филиалам)',
                  ok: integrationsStatus.telegramConfigured,
                  label: integrationsStatus.telegramConfigured ? 'Бот активен' : 'Outbox-превью',
                },
                {
                  name: 'Яндекс.Доставка (автовызов)',
                  ok: saSecrets.yandexDeliveryConnected,
                  label: saSecrets.yandexDeliveryConnected ? 'Подключено' : 'Не активно',
                },
                {
                  name: `POS-синхронизация (${saSecrets.posProvider.toUpperCase()})`,
                  ok: saSecrets.posProvider !== 'none',
                  label: saSecrets.posProvider !== 'none' ? 'Подключено' : 'Не активно',
                },
              ].map((item) => (
                <div key={item.name} className="flex items-center justify-between py-2.5">
                  <span style={{ color: 'var(--restavo-text)' }}>{item.name}</span>
                  <span
                    className="inline-flex items-center gap-1 font-semibold"
                    style={{ color: item.ok ? '#059669' : 'var(--restavo-accent)' }}
                  >
                    {item.ok && <CheckCircleIcon size={14} />}
                    {item.label}
                  </span>
                </div>
              ))}
            </div>
            <div className="pt-2 text-xs" style={{ color: 'var(--restavo-muted)' }}>
              План: <strong style={{ color: 'var(--restavo-heading)' }}>{license.planName}</strong> · Филиалы:{' '}
              <span className="font-mono-tabular">
                {branches.length}/{license.maxBranches === null ? '∞' : license.maxBranches}
              </span>
            </div>
          </section>

          <DatabaseBackupCard />
        </div>
      </div>
    </div>
  );
}
