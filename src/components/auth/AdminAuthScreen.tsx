import React, { useState } from 'react';
import { AppIcon } from '../icons/AppIcon';
import { MoonIcon, Sun2Icon } from '../icons/SolarIcons';
import { usePlatform } from '../../context/PlatformContext';

export function AdminAuthScreen() {
  const {
    authStatus,
    brandSettings,
    adminTheme,
    toggleAdminThemeMode,
    setupInitialAdmin,
    loginWithCredentials,
    loginWithSsoToken,
    navigateToRoute,
  } = usePlatform();

  const [name, setName] = useState('Виктор Андреев');
  const [email, setEmail] = useState('owner@kurorice.ru');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [ssoOpen, setSsoOpen] = useState(false);
  const [ssoToken, setSsoToken] = useState('');
  const [ssoLoading, setSsoLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSetupMode = authStatus.needsInitialSetup;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (isSetupMode) {
        await setupInitialAdmin({ name, email, password });
      } else {
        await loginWithCredentials({ email, password });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось выполнить вход');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSsoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSsoLoading(true);
    try {
      await loginWithSsoToken(ssoToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка проверки Ed25519 SSO');
    } finally {
      setSsoLoading(false);
    }
  };

  return (
    <div
      className="flex min-h-screen flex-col justify-between px-4 py-6"
      style={{ backgroundColor: 'var(--restavo-bg)', color: 'var(--restavo-text)' }}
    >
      {/* Top bar */}
      <div className="mx-auto flex w-full max-w-[1160px] items-center justify-between">
        <button
          type="button"
          onClick={() => navigateToRoute('storefront')}
          className="inline-flex h-9 items-center gap-2 rounded-xl px-3 text-xs font-medium transition-colors"
          style={{
            backgroundColor: 'var(--restavo-surface)',
            border: '1px solid var(--restavo-border)',
            color: 'var(--restavo-heading)',
          }}
        >
          <AppIcon name="arrowLeft" size={14} />
          <span>На витрину {brandSettings.brandName}</span>
        </button>

        <button
          type="button"
          onClick={toggleAdminThemeMode}
          aria-label="Переключить тему админки"
          className="flex h-9 w-9 items-center justify-center rounded-xl"
          style={{
            backgroundColor: 'var(--restavo-surface)',
            border: '1px solid var(--restavo-border)',
            color: 'var(--restavo-heading)',
          }}
        >
          {adminTheme.mode === 'dark' ? <Sun2Icon size={18} /> : <MoonIcon size={18} />}
        </button>
      </div>

      {/* Centered Auth Card */}
      <div className="mx-auto my-8 w-full max-w-[440px]">
        <div className="restavo-surface p-7 sm:p-8 space-y-6">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <span
                className="flex h-9 w-9 items-center justify-center rounded-xl text-sm font-bold"
                style={{
                  backgroundColor: 'var(--restavo-accent)',
                  color: 'var(--restavo-accent-contrast)',
                }}
              >
                R
              </span>
              <div>
                <div className="text-sm font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
                  RESTAVO · {brandSettings.brandName}
                </div>
                <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Панель управления сетью доставки
                </div>
              </div>
            </div>

            <h1 className="pt-2 text-2xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
              {isSetupMode ? 'Первичная настройка владельца' : 'Вход для команды'}
            </h1>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--restavo-muted)' }}>
              {isSetupMode
                ? 'Создайте первую учётную запись Супер-админа. После создания форма первичной настройки автоматически заблокируется, а новых операторов можно добавлять в разделе «Команда».'
                : 'Войдите под своей учётной записью владельца или оператора филиала. Права доступа проверяются на сервере.'}
            </p>
          </div>

          {!isSetupMode && authStatus.hasEnvPasscode && (
            <div
              className="rounded-xl px-3.5 py-2.5 text-xs leading-relaxed"
              style={{
                backgroundColor: 'rgba(112, 71, 235, 0.08)',
                border: '1px solid rgba(112, 71, 235, 0.25)',
                color: 'var(--restavo-heading)',
              }}
            >
              <div className="font-semibold" style={{ color: 'var(--restavo-accent)' }}>
                Активен серверный пароль ADMIN_PASSCODE
              </div>
              <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Введите значение <span className="font-mono font-semibold">ADMIN_PASSCODE</span> в поле «Пароль» для входа как Супер-админ (Email можно оставить по умолчанию), либо используйте email и пароль сотрудника из базы данных.
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl px-3.5 py-2.5 text-xs font-medium"
              style={{
                backgroundColor: 'rgba(220, 38, 38, 0.1)',
                border: '1px solid rgba(220, 38, 38, 0.28)',
                color: '#DC2626',
              }}
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {isSetupMode && (
              <div>
                <label htmlFor="auth-name" className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                  Имя и фамилия
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                {!isSetupMode && authStatus.hasEnvPasscode ? 'Email (необязательно для ADMIN_PASSCODE)' : 'Email'}
              </label>
              <input
                id="auth-email"
                type="email"
                required={!authStatus.hasEnvPasscode}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="owner@kurorice.ru"
                autoComplete="email"
                className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                {isSetupMode
                  ? 'Придумайте пароль (минимум 8 символов)'
                  : authStatus.hasEnvPasscode
                    ? 'Пароль сотрудника или ADMIN_PASSCODE'
                    : 'Пароль'}
              </label>
              <input
                id="auth-password"
                type="password"
                required
                minLength={isSetupMode ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete={isSetupMode ? 'new-password' : 'current-password'}
                className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            <button
              type="submit"
              disabled={submitting || authStatus.loading}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              <AppIcon name="lock" size={15} />
              <span>
                {submitting
                  ? 'Проверка…'
                  : authStatus.loading
                    ? 'Загрузка статуса…'
                    : isSetupMode
                      ? 'Создать Супер-админа и войти'
                      : 'Войти в панель управления'}
              </span>
            </button>
          </form>

          <div className="relative py-1">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t" style={{ borderColor: 'var(--restavo-border)' }} />
            </div>
            <div className="relative flex justify-center text-[11px]">
              <span className="px-2.5" style={{ backgroundColor: 'var(--restavo-surface)', color: 'var(--restavo-muted)' }}>
                Контур поддержки RESTAVO
              </span>
            </div>
          </div>

          {!ssoOpen ? (
            <button
              type="button"
              onClick={() => setSsoOpen(true)}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl text-xs font-semibold transition-colors"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              <AppIcon name="shield" size={15} style={{ color: 'var(--restavo-accent)' }} />
              <span>Войти по подписанному Ed25519 SSO-токену</span>
            </button>
          ) : (
            <form onSubmit={handleSsoSubmit} className="space-y-2.5">
              <textarea
                rows={2}
                value={ssoToken}
                onChange={(e) => setSsoToken(e.target.value)}
                placeholder="Вставьте одноразовый Ed25519 токен из RESTAVO Control Plane…"
                className="w-full rounded-xl p-2.5 font-mono text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={ssoLoading || !ssoToken.trim()}
                  className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--restavo-accent)',
                    color: 'var(--restavo-accent-contrast)',
                  }}
                >
                  <AppIcon name="shield" size={14} />
                  <span>{ssoLoading ? 'Проверка подписи…' : 'Проверить Ed25519'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSsoOpen(false);
                    setSsoToken('');
                  }}
                  className="inline-flex h-9 items-center justify-center rounded-xl px-3 text-xs font-medium"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-muted)',
                  }}
                >
                  Отмена
                </button>
              </div>
            </form>
          )}

          <div className="flex items-start gap-2 text-[11px] leading-relaxed" style={{ color: 'var(--restavo-muted)' }}>
            <AppIcon name="key" size={14} className="mt-0.5 shrink-0" />
            <span>
              Сессионный токен хранится только в оперативной памяти вкладки. Пароли сотрудников защищены на сервере через scrypt.
            </span>
          </div>
        </div>
      </div>

      <div className="text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
        RESTAVO Platform · Серверный RBAC · Заказы и меню синхронизируются в реальном времени
      </div>
    </div>
  );
}
