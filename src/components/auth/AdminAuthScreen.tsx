import React, { useState } from 'react';
import { apiV1 } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import { AppIcon } from '../icons/AppIcon';
import { MoonIcon, Sun2Icon } from '../icons/SolarIcons';

type AuthScreenMode = 'login' | 'mfa' | 'invite' | 'reset';

export function AdminAuthScreen() {
  const {
    authStatus,
    brandSettings,
    adminTheme,
    toggleAdminThemeMode,
    setupInitialAdmin,
    loginWithCredentials,
    verifyMfaLogin,
    acceptStaffInvitation,
    loginWithSsoToken,
    navigateToRoute,
  } = usePlatform();

  const [mode, setMode] = useState<AuthScreenMode>('login');
  const [name, setName] = useState('Виктор Андреев');
  const [email, setEmail] = useState('owner@kurorice.ru');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // 2-step MFA state
  const [mfaChallengeToken, setMfaChallengeToken] = useState('');
  const [mfaUserLabel, setMfaUserLabel] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);

  // Invitation acceptance state
  const [inviteToken, setInviteToken] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [invitePassword, setInvitePassword] = useState('');

  // Password recovery state
  const [resetEmail, setResetEmail] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetNotice, setResetNotice] = useState<string | null>(null);

  // Ed25519 SSO state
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
        const res = await loginWithCredentials({ email, password });
        if (res.status === 'mfa_required') {
          setMfaChallengeToken(res.challengeToken);
          setMfaUserLabel(`${res.user.name} (${res.user.email})`);
          setMfaCode('');
          setUseRecoveryCode(false);
          setMode('mfa');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось выполнить вход');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMfaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await verifyMfaLogin(mfaChallengeToken, mfaCode.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Неверный код 2FA');
    } finally {
      setSubmitting(false);
    }
  };

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await acceptStaffInvitation({
        inviteToken: inviteToken.trim(),
        password: invitePassword,
        name: inviteName.trim() || undefined,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось принять приглашение');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestReset = async () => {
    if (!resetEmail.trim()) {
      setError('Укажите email для запроса токена восстановления.');
      return;
    }
    setError(null);
    setResetNotice(null);
    setSubmitting(true);
    try {
      const res = await apiV1.requestPasswordReset(resetEmail.trim());
      if (res.resetToken) {
        setResetToken(res.resetToken);
        setResetNotice('Токен восстановления сформирован и подставлен ниже (действует 30 мин).');
      } else {
        setResetNotice(res.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось запросить сброс пароля');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiV1.confirmPasswordReset(resetToken.trim(), resetNewPassword);
      setResetNotice('Пароль успешно обновлён, все прошлые сессии отозваны. Войдите с новым паролем.');
      setEmail(resetEmail.trim() || email);
      setPassword('');
      setResetToken('');
      setResetNewPassword('');
      setMode('login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось обновить пароль');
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
      <div className="mx-auto my-8 w-full max-w-[450px]">
        <div className="restavo-surface space-y-6 p-7 sm:p-8">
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
              {mode === 'mfa'
                ? 'Двухфакторная проверка (2FA)'
                : mode === 'invite'
                  ? 'Активация приглашения'
                  : mode === 'reset'
                    ? 'Восстановление пароля'
                    : isSetupMode
                      ? 'Первичная настройка владельца'
                      : 'Вход для команды'}
            </h1>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--restavo-muted)' }}>
              {mode === 'mfa'
                ? `Учётная запись ${mfaUserLabel} защищена TOTP. Введите 6-значный код из приложения-аутентификатора или один из резервных кодов.`
                : mode === 'invite'
                  ? 'Вставьте токен приглашения, полученный от владельца сети, и задайте личный пароль.'
                  : mode === 'reset'
                    ? 'После смены пароля все предыдущие активные сессии сотрудника будут немедленно отозваны.'
                    : isSetupMode
                      ? 'Создайте первую учётную запись Супер-админа. После создания форма первичной настройки автоматически заблокируется.'
                      : 'Войдите под своей учётной записью владельца или оператора филиала. Сессии и права доступа контролируются на сервере.'}
            </p>
          </div>

          {!isSetupMode && mode === 'login' && authStatus.hasEnvPasscode && (
            <div
              className="rounded-xl px-3.5 py-2.5 text-xs leading-relaxed"
              style={{
                backgroundColor: 'rgba(112, 71, 235, 0.08)',
                border: '1px solid rgba(112, 71, 235, 0.25)',
                color: 'var(--restavo-heading)',
              }}
            >
              <div className="font-semibold" style={{ color: 'var(--restavo-accent)' }}>
                Dev-режим: активен ADMIN_PASSCODE
              </div>
              <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                В production-режиме обход по passcode автоматически отключён. Введите пароль сотрудника или dev-код.
              </div>
            </div>
          )}

          {resetNotice && (
            <div
              className="rounded-xl px-3.5 py-2.5 text-xs font-medium"
              style={{
                backgroundColor: 'rgba(16, 185, 129, 0.1)',
                border: '1px solid rgba(16, 185, 129, 0.28)',
                color: '#059669',
              }}
            >
              {resetNotice}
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

          {mode === 'mfa' ? (
            <form onSubmit={handleMfaSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="auth-mfa-code"
                  className="mb-1.5 block text-xs font-medium"
                  style={{ color: 'var(--restavo-muted)' }}
                >
                  {useRecoveryCode ? 'Одноразовый резервный код (XXXX-XXXX)' : '6-значный код TOTP'}
                </label>
                <input
                  id="auth-mfa-code"
                  type="text"
                  required
                  autoFocus
                  autoComplete="one-time-code"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder={useRecoveryCode ? 'ABCD-EFGH' : '123456'}
                  className="font-mono-tabular h-11 w-full rounded-xl px-3.5 text-center text-lg font-bold tracking-[0.22em] outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <button
                type="submit"
                disabled={submitting || mfaCode.trim().length < 6}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-accent)',
                  color: 'var(--restavo-accent-contrast)',
                }}
              >
                <AppIcon name="shield" size={15} />
                <span>{submitting ? 'Проверка кода…' : 'Подтвердить и войти'}</span>
              </button>

              <div className="flex items-center justify-between pt-1 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setUseRecoveryCode((v) => !v);
                    setMfaCode('');
                    setError(null);
                  }}
                  className="font-medium underline-offset-2 hover:underline"
                  style={{ color: 'var(--restavo-accent)' }}
                >
                  {useRecoveryCode ? 'Использовать код TOTP' : 'Использовать резервный код'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setMfaChallengeToken('');
                    setMfaCode('');
                    setError(null);
                  }}
                  style={{ color: 'var(--restavo-muted)' }}
                >
                  Назад ко входу
                </button>
              </div>
            </form>
          ) : mode === 'invite' ? (
            <form onSubmit={handleInviteSubmit} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                  Токен приглашения
                </label>
                <input
                  type="text"
                  required
                  value={inviteToken}
                  onChange={(e) => setInviteToken(e.target.value)}
                  placeholder="rinv_..."
                  className="h-10 w-full rounded-xl px-3 font-mono text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                  Имя (необязательно, если указано в приглашении)
                </label>
                <input
                  type="text"
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  placeholder="Анна Смирнова"
                  className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                  Задайте пароль (минимум 8 символов и цифра)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={invitePassword}
                  onChange={(e) => setInvitePassword(e.target.value)}
                  placeholder="••••••••"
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
                disabled={submitting}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-accent)',
                  color: 'var(--restavo-accent-contrast)',
                }}
              >
                <span>{submitting ? 'Активация…' : 'Активировать аккаунт и войти'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className="w-full text-center text-xs font-medium"
                style={{ color: 'var(--restavo-muted)' }}
              >
                Вернуться ко входу
              </button>
            </form>
          ) : mode === 'reset' ? (
            <form onSubmit={handleConfirmReset} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                  Email учётной записи
                </label>
                <div className="flex gap-2">
                  <input
                    type="email"
                    required
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    placeholder="owner@kurorice.ru"
                    className="h-10 flex-1 rounded-xl px-3 text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                  <button
                    type="button"
                    onClick={handleRequestReset}
                    disabled={submitting}
                    className="h-10 rounded-xl px-3 text-xs font-semibold"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  >
                    Получить токен
                  </button>
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                  Токен восстановления
                </label>
                <input
                  type="text"
                  required
                  value={resetToken}
                  onChange={(e) => setResetToken(e.target.value)}
                  placeholder="rpwd_..."
                  className="h-10 w-full rounded-xl px-3 font-mono text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                  Новый пароль
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={resetNewPassword}
                  onChange={(e) => setResetNewPassword(e.target.value)}
                  placeholder="••••••••"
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
                disabled={submitting || !resetToken.trim()}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-accent)',
                  color: 'var(--restavo-accent-contrast)',
                }}
              >
                <span>{submitting ? 'Сохранение…' : 'Сменить пароль и отозвать сессии'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className="w-full text-center text-xs font-medium"
                style={{ color: 'var(--restavo-muted)' }}
              >
                Вернуться ко входу
              </button>
            </form>
          ) : (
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
                  {!isSetupMode && authStatus.hasEnvPasscode ? 'Email (необязательно для dev-пароля)' : 'Email'}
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
                  {isSetupMode ? 'Придумайте пароль (минимум 8 символов и цифра)' : 'Пароль'}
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

              {!isSetupMode && (
                <div className="flex items-center justify-between pt-1 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('invite');
                      setError(null);
                    }}
                    className="font-medium hover:underline"
                    style={{ color: 'var(--restavo-accent)' }}
                  >
                    Принять приглашение
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('reset');
                      setResetEmail(email);
                      setError(null);
                    }}
                    className="font-medium hover:underline"
                    style={{ color: 'var(--restavo-muted)' }}
                  >
                    Забыли пароль?
                  </button>
                </div>
              )}
            </form>
          )}

          {mode === 'login' && (
            <>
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
            </>
          )}

          <div className="flex items-start gap-2 text-[11px] leading-relaxed" style={{ color: 'var(--restavo-muted)' }}>
            <AppIcon name="key" size={14} className="mt-0.5 shrink-0" />
            <span>
              Все сессии регистрируются в PostgreSQL с мгновенным отзывом. Секреты 2FA шифруются в Secret Vault (AES-256-GCM + AAD).
            </span>
          </div>
        </div>
      </div>

      <div className="text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
        RESTAVO Platform · Серверный RBAC и 2FA · Заказы и меню синхронизируются в реальном времени
      </div>
    </div>
  );
}
