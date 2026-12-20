import React, { useCallback, useEffect, useState } from 'react';
import { apiV1 } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import type { VaultStatusSnapshot } from '../../types/domain';
import { KeyMinimalisticIcon, RefreshCircleIcon, ShieldCheckIcon } from '../icons/SolarIcons';

function formatRuDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

const ACTION_LABELS: Record<string, string> = {
  secret_encrypted: 'Шифрование секрета',
  secret_deleted: 'Удаление секрета',
  key_rotated: 'Ротация ключей Vault',
};

export function SecretVaultPanel() {
  const { authUser, confirmStepUp, notifySuccess, notifyInfo } = usePlatform();
  const [snapshot, setSnapshot] = useState<VaultStatusSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [stepUpPassword, setStepUpPassword] = useState('');
  const [stepUpCode, setStepUpCode] = useState('');
  const [stepUpBusy, setStepUpBusy] = useState(false);
  const [rotating, setRotating] = useState(false);

  const loadVault = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiV1.getVaultStatus();
      setSnapshot(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить состояние Secret Vault');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadVault();
  }, [loadVault]);

  const handleStepUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setStepUpBusy(true);
    try {
      await confirmStepUp({
        ...(stepUpPassword ? { password: stepUpPassword } : {}),
        ...(stepUpCode ? { code: stepUpCode.trim() } : {}),
      });
      setStepUpPassword('');
      setStepUpCode('');
      await loadVault();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Step-Up подтверждение не пройдено');
    } finally {
      setStepUpBusy(false);
    }
  };

  const handleRotate = async () => {
    setError(null);
    setRotating(true);
    try {
      const res = await apiV1.rotateVaultKeys();
      setSnapshot(res.vault);
      notifySuccess(
        `Ключи Vault переведены на v${res.report.newKeyVersion}`,
        `Перешифровано: секретов ${res.report.reencryptedVaultSecrets}, интеграций ${res.report.reencryptedIntegrations}, 2FA ${res.report.reencryptedMfaSecrets}`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Не удалось выполнить ротацию ключей';
      setError(msg);
      notifyInfo('Ротация не выполнена', msg);
    } finally {
      setRotating(false);
    }
  };

  const masterSourceLabel =
    snapshot?.masterKeySource === 'env_vault_master_key'
      ? 'ENV: VAULT_MASTER_KEY'
      : snapshot?.masterKeySource === 'env_integrations_master_key'
        ? 'ENV: INTEGRATIONS_MASTER_KEY'
        : 'Dev-ключ в ОЗУ (без БД)';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Централизованное хранилище секретов (Secret Vault)
          </h3>
          <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            AES-256-GCM + HKDF-SHA256 + привязанный AAD · Мастер-ключ никогда не хранится в PostgreSQL
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadVault()}
          disabled={loading}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold"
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

      {error && (
        <div
          role="alert"
          className="rounded-xl px-4 py-3 text-xs font-medium"
          style={{
            backgroundColor: 'rgba(220, 38, 38, 0.1)',
            border: '1px solid rgba(220, 38, 38, 0.25)',
            color: '#DC2626',
          }}
        >
          {error}
        </div>
      )}

      {/* 4-KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="restavo-surface p-4 space-y-1">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Источник мастер-ключа
          </div>
          <div
            className="text-sm font-bold"
            style={{ color: snapshot?.masterKeyConfiguredInEnv ? '#059669' : '#D97706' }}
          >
            {snapshot ? masterSourceLabel : '—'}
          </div>
          <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
            Хранение в PostgreSQL: отключено
          </div>
        </div>

        <div className="restavo-surface p-4 space-y-1">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Активная версия ключа
          </div>
          <div className="font-mono-tabular text-xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
            {snapshot ? `v${snapshot.activeKeyVersion}` : '—'}
          </div>
          <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
            {snapshot?.algorithm ?? 'AES-256-GCM+HKDF-SHA256+AAD'}
          </div>
        </div>

        <div className="restavo-surface p-4 space-y-1">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Секретов в Vault
          </div>
          <div className="font-mono-tabular text-xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
            {snapshot ? snapshot.totalSecrets : '—'}
          </div>
          <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
            Интеграции, ключи платёжных шлюзов и TOTP
          </div>
        </div>

        <div className="restavo-surface p-4 space-y-1">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Последняя ротация
          </div>
          <div className="font-mono-tabular text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
            {snapshot?.lastRotatedAt ? formatRuDateTime(snapshot.lastRotatedAt) : 'Ещё не выполнялась'}
          </div>
          <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
            {snapshot?.lastRotatedBy ? `Инициатор: ${snapshot.lastRotatedBy}` : 'Доступна после Step-Up'}
          </div>
        </div>
      </div>

      {/* Key Rotation & Step-Up Card */}
      <section className="restavo-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <KeyMinimalisticIcon size={18} style={{ color: 'var(--restavo-accent)' }} />
            <div>
              <h4 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Транзакционная ротация ключей шифрования (Step-Up)
              </h4>
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Атомарно перешифровывает все записи Vault, интеграций и 2FA на новую версию ключа без простоя.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={rotating || !snapshot?.stepUpActive}
            onClick={() => void handleRotate()}
            className="inline-flex h-10 items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-45"
            style={{
              backgroundColor: 'var(--restavo-accent)',
              color: 'var(--restavo-accent-contrast)',
            }}
          >
            <ShieldCheckIcon size={15} />
            <span>
              {rotating
                ? 'Выполняется ротация…'
                : `Ротировать на v${(snapshot?.activeKeyVersion ?? 1) + 1}`}
            </span>
          </button>
        </div>

        {!snapshot?.stepUpActive ? (
          <form
            onSubmit={handleStepUp}
            className="restavo-section-bg grid grid-cols-1 gap-3 p-4 sm:grid-cols-12 sm:items-end"
          >
            <div className="sm:col-span-5">
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                {authUser?.mfaEnabled
                  ? '6-значный код 2FA для Step-Up'
                  : 'Текущий пароль для Step-Up'}
              </label>
              {authUser?.mfaEnabled ? (
                <input
                  type="text"
                  value={stepUpCode}
                  onChange={(e) => setStepUpCode(e.target.value)}
                  placeholder="123456"
                  className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              ) : (
                <input
                  type="password"
                  value={stepUpPassword}
                  onChange={(e) => setStepUpPassword(e.target.value)}
                  placeholder="Введите ваш пароль"
                  className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              )}
            </div>
            <div className="sm:col-span-4 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
              Критичные операции с ключами требуют свежего Step-Up подтверждения активной сессии.
            </div>
            <div className="sm:col-span-3 flex sm:justify-end">
              <button
                type="submit"
                disabled={stepUpBusy}
                className="h-9 w-full sm:w-auto rounded-xl px-4 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--restavo-surface)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                {stepUpBusy ? 'Проверка…' : 'Подтвердить Step-Up'}
              </button>
            </div>
          </form>
        ) : (
          <div
            className="rounded-xl px-3.5 py-2.5 text-xs font-medium"
            style={{
              backgroundColor: 'rgba(16, 185, 129, 0.08)',
              border: '1px solid rgba(16, 185, 129, 0.25)',
              color: '#059669',
            }}
          >
            Step-Up подтверждение активно — ротация ключей Secret Vault разблокирована.
          </div>
        )}
      </section>

      {/* Masked Secrets Table */}
      <section className="restavo-surface overflow-hidden">
        <div
          className="flex items-center justify-between px-5 py-3.5"
          style={{ borderBottom: '1px solid var(--restavo-border)' }}
        >
          <h4 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Реестр зашифрованных секретов (только метаданные и маски)
          </h4>
          <span className="font-mono-tabular text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Всего: {snapshot?.secrets.length ?? 0}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead>
              <tr style={{ borderBottom: '1px solid var(--restavo-border)', color: 'var(--restavo-muted)' }}>
                <th className="px-4 py-2.5 font-medium">Контур / Провайдер</th>
                <th className="px-4 py-2.5 font-medium">Ключ</th>
                <th className="px-4 py-2.5 font-medium">Версия</th>
                <th className="px-4 py-2.5 font-medium">Маска</th>
                <th className="px-4 py-2.5 font-medium">Обновил</th>
                <th className="px-4 py-2.5 font-medium">Обновлено</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
              {!snapshot || snapshot.secrets.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center" style={{ color: 'var(--restavo-muted)' }}>
                    В хранилище пока нет сохранённых секретов. Они появятся при настройке интеграций или подключении 2FA.
                  </td>
                </tr>
              ) : (
                snapshot.secrets.map((sec) => (
                  <tr key={sec.id}>
                    <td className="px-4 py-2.5 font-medium" style={{ color: 'var(--restavo-heading)' }}>
                      {sec.scope}:{sec.provider}
                    </td>
                    <td className="px-4 py-2.5 font-mono-tabular">{sec.secretKey}</td>
                    <td className="px-4 py-2.5 font-mono-tabular font-semibold">v{sec.keyVersion}</td>
                    <td className="px-4 py-2.5 font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
                      {sec.maskedPreview}
                    </td>
                    <td className="px-4 py-2.5">{sec.updatedBy}</td>
                    <td className="px-4 py-2.5 font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
                      {formatRuDateTime(sec.rotatedAt ?? sec.updatedAt)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Vault Audit Log */}
      <section className="restavo-surface overflow-hidden">
        <div
          className="px-5 py-3.5"
          style={{ borderBottom: '1px solid var(--restavo-border)' }}
        >
          <h4 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Журнал аудита Secret Vault
          </h4>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead>
              <tr style={{ borderBottom: '1px solid var(--restavo-border)', color: 'var(--restavo-muted)' }}>
                <th className="px-4 py-2.5 font-medium">Событие</th>
                <th className="px-4 py-2.5 font-medium">Инициатор</th>
                <th className="px-4 py-2.5 font-medium">Объект</th>
                <th className="px-4 py-2.5 font-medium">Подробности</th>
                <th className="px-4 py-2.5 font-medium">Время</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
              {!snapshot || snapshot.recentAudit.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center" style={{ color: 'var(--restavo-muted)' }}>
                    Событий аудита Vault пока нет.
                  </td>
                </tr>
              ) : (
                snapshot.recentAudit.map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-4 py-2.5 font-medium" style={{ color: 'var(--restavo-heading)' }}>
                      {ACTION_LABELS[entry.action] ?? entry.action}
                    </td>
                    <td className="px-4 py-2.5">{entry.actorName}</td>
                    <td className="px-4 py-2.5 font-mono-tabular">
                      {entry.scope}/{entry.secretKey}
                    </td>
                    <td className="px-4 py-2.5" style={{ color: 'var(--restavo-muted)' }}>
                      {entry.details}
                    </td>
                    <td className="px-4 py-2.5 font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
                      {formatRuDateTime(entry.createdAt)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
