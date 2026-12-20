import React, { useCallback, useEffect, useState } from 'react';
import { apiV1 } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import type {
  EntitlementModuleKey,
  LicenseControlPlaneSnapshot,
  LicenseMode,
} from '../../types/domain';
import {
  CheckCircleIcon,
  CopyIcon,
  KeyMinimalisticIcon,
  RefreshCircleIcon,
  Server2Icon,
  ShieldCheckIcon,
} from '../icons/SolarIcons';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';
import { ThemedSelect } from '../ui/ThemedSelect';

const MODE_META: Record<
  LicenseMode,
  { label: string; description: string; color: string; bg: string }
> = {
  active: {
    label: 'Активна (active)',
    description: 'Все оплаченные модули и приём новых заказов работают без ограничений.',
    color: '#059669',
    bg: 'rgba(5, 150, 105, 0.12)',
  },
  warning: {
    label: 'Предупреждение (warning)',
    description: 'До завершения оплаченного периода осталось менее 7 дней. Работа не ограничена.',
    color: '#D97706',
    bg: 'rgba(217, 119, 6, 0.12)',
  },
  grace: {
    label: 'Offline Grace (grace)',
    description: 'Оплаченный срок истёк, но действует защитный offline grace-период. Заказы принимаются.',
    color: '#D97706',
    bg: 'rgba(217, 119, 6, 0.14)',
  },
  restricted: {
    label: 'Ограничена (restricted)',
    description:
      'Приём новых заказов на витрине остановлен (HTTP 402). Обработка текущих заказов, возвраты и экспорт CSV доступны.',
    color: '#DC2626',
    bg: 'rgba(220, 38, 38, 0.12)',
  },
  suspended: {
    label: 'Приостановлена (suspended)',
    description:
      'Лицензия приостановлена. Новые заказы и платные модули заблокированы, история и возвраты сохранены.',
    color: '#DC2626',
    bg: 'rgba(220, 38, 38, 0.16)',
  },
};

const HEARTBEAT_LABELS: Record<string, { label: string; color: string }> = {
  ok: { label: 'Синхронизирован', color: '#059669' },
  offline: { label: 'Офлайн / нет связи', color: '#D97706' },
  unconfigured: { label: 'URL центра не задан', color: 'var(--restavo-muted)' },
  error: { label: 'Ошибка синхронизации', color: '#DC2626' },
};

const MODULE_LIST: { key: EntitlementModuleKey; label: string; desc: string }[] = [
  { key: 'ai_gateway', label: 'AI Стратег и Gateway', desc: 'Анализ сети, меню и акций через серверный AI Gateway' },
  { key: 'telegram_mini_app', label: 'Telegram-бот и Mini App', desc: 'Операционные уведомления филиалов и inline-действия' },
  { key: 'pos_integrations', label: 'Интеграции POS (iiko / Frontpad)', desc: 'Обмен меню, стоп-листами и заказами с кассой' },
  { key: 's3_storage', label: 'Объектное хранилище S3 / CDN', desc: 'Медиа-активы и резервные копии в S3' },
  { key: 'design_studio', label: 'Студия тем и дизайн-токены', desc: 'Реестр тем витрины и конструктор токенов' },
  { key: 'loyalty_advanced', label: 'Продвинутая лояльность и RFM', desc: 'Кэшбэк-уровни, партии сгорания и RFM-сегменты' },
  { key: 'delivery_zones_geo', label: 'Гео-зоны доставки и DaData', desc: 'Полигоны доставки и авто-роутинг филиалов' },
];

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  return new Date(ts).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function LicenseControlPanel() {
  const {
    ssoSession,
    loginWithSsoToken,
    confirmStepUp,
    refreshAdminWorkspace,
    notifySuccess,
    notifyInfo,
  } = usePlatform();

  const [snapshot, setSnapshot] = useState<LicenseControlPlaneSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Enrollment form
  const [tenantName, setTenantName] = useState('');
  const [tenantId, setTenantId] = useState('');
  const [subscriptionId, setSubscriptionId] = useState('');
  const [domain, setDomain] = useState('');
  const [centralPlatformUrl, setCentralPlatformUrl] = useState('');
  const [rebindNewInstanceId, setRebindNewInstanceId] = useState(false);

  // Signed Lease form
  const [leaseToken, setLeaseToken] = useState('');

  // Central SSO key registration
  const [newKid, setNewKid] = useState('');
  const [newIssuer, setNewIssuer] = useState('restavo-central');
  const [newKeyLabel, setNewKeyLabel] = useState('');
  const [newPublicKeyPem, setNewPublicKeyPem] = useState('');

  // Incoming Central SSO Token verification
  const [incomingSsoToken, setIncomingSsoToken] = useState('');

  // Emergency override (Step-Up)
  const [overrideMode, setOverrideMode] = useState<'active' | 'warning' | 'grace'>('grace');
  const [overrideHours, setOverrideHours] = useState('24');
  const [overrideReason, setOverrideReason] = useState('');

  // Inline Step-Up modal/strip helper
  const [stepUpPassword, setStepUpPassword] = useState('');
  const [stepUpCode, setStepUpCode] = useState('');
  const [needsStepUpHint, setNeedsStepUpHint] = useState(false);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiV1.getLicenseStatus();
      setSnapshot(data);
      setTenantName(data.identity.tenantName);
      setTenantId(data.identity.tenantId);
      setSubscriptionId(data.identity.subscriptionId);
      setDomain(data.identity.domain);
      setCentralPlatformUrl(data.identity.centralPlatformUrl);
    } catch (err) {
      notifyInfo(
        'Ошибка загрузки лицензии',
        err instanceof Error ? err.message : 'Не удалось получить статус инстанса',
      );
    } finally {
      setLoading(false);
    }
  }, [notifyInfo]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const handleStepUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stepUpPassword.trim() && !stepUpCode.trim()) {
      notifyInfo('Введите пароль или 2FA-код', 'Для Step-Up подтверждения укажите пароль или 6-значный код TOTP.');
      return;
    }
    setBusyAction('step-up');
    try {
      await confirmStepUp({
        password: stepUpPassword.trim() || undefined,
        code: stepUpCode.trim() || undefined,
      });
      setStepUpPassword('');
      setStepUpCode('');
      setNeedsStepUpHint(false);
    } catch (err) {
      notifyInfo('Step-Up отклонён', err instanceof Error ? err.message : 'Проверьте пароль или код 2FA');
    } finally {
      setBusyAction(null);
    }
  };

  const handleEnrollSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('enroll');
    try {
      const res = await apiV1.enrollInstance({
        tenantName: tenantName.trim() || undefined,
        tenantId: tenantId.trim() || undefined,
        subscriptionId: subscriptionId.trim() || undefined,
        domain: domain.trim() || undefined,
        centralPlatformUrl: centralPlatformUrl.trim(),
        rebindNewInstanceId,
      });
      setSnapshot(res.snapshot);
      setRebindNewInstanceId(false);
      notifySuccess(
        rebindNewInstanceId ? 'Выполнен Rebind инстанса' : 'Идентичность инстанса обновлена',
        `Instance ID: ${res.identity.instanceId}`,
      );
    } catch (err) {
      notifyInfo('Ошибка привязки инстанса', err instanceof Error ? err.message : 'Проверьте параметры');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunHeartbeat = async () => {
    setBusyAction('heartbeat');
    try {
      const res = await apiV1.triggerLicenseHeartbeat();
      setSnapshot(res.snapshot);
      if (res.heartbeat.status === 'ok') {
        notifySuccess(
          'Heartbeat выполнен',
          res.heartbeat.leaseApplied
            ? `Применён подписанный lease ${res.heartbeat.leaseId}`
            : `Режим лицензии: ${res.heartbeat.mode}`,
        );
        await refreshAdminWorkspace();
      } else {
        notifyInfo(
          `Heartbeat: ${res.heartbeat.status}`,
          res.heartbeat.error || 'Центральная платформа недоступна или URL не задан.',
        );
      }
    } catch (err) {
      notifyInfo('Ошибка heartbeat', err instanceof Error ? err.message : 'Сбой запроса');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApplyLease = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaseToken.trim()) {
      notifyInfo('Вставьте токен', 'Укажите подписанный Ed25519 lease в формате <payload>.<signature>.');
      return;
    }
    setBusyAction('lease');
    try {
      const res = await apiV1.applySignedLease(leaseToken.trim());
      setSnapshot(res.snapshot);
      setLeaseToken('');
      notifySuccess(
        'Подписанный lease применён',
        `План «${res.lease.planName}», режим: ${res.effective.mode}`,
      );
      await refreshAdminWorkspace();
    } catch (err) {
      notifyInfo('Lease отклонён', err instanceof Error ? err.message : 'Ошибка проверки подписи Ed25519');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRegisterKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKid.trim() || !newPublicKeyPem.trim()) {
      notifyInfo('Заполните поля ключа', 'Укажите kid и публичный ключ Ed25519 в формате PEM.');
      return;
    }
    setBusyAction('register-key');
    try {
      const res = await apiV1.registerSsoTrustedKey({
        kid: newKid.trim(),
        issuer: newIssuer.trim() || 'restavo-central',
        label: newKeyLabel.trim(),
        publicKeyPem: newPublicKeyPem.trim(),
      });
      setSnapshot(res.snapshot);
      setNewKid('');
      setNewKeyLabel('');
      setNewPublicKeyPem('');
      notifySuccess('Публичный ключ Ed25519 добавлен', `kid=${res.key.kid}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка добавления ключа';
      if (msg.toLowerCase().includes('step-up') || msg.toLowerCase().includes('подтвержден')) {
        setNeedsStepUpHint(true);
      }
      notifyInfo('Не удалось добавить ключ', msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevokeKey = async (kid: string) => {
    setBusyAction(`revoke-${kid}`);
    try {
      const res = await apiV1.revokeSsoTrustedKey(kid);
      setSnapshot(res.snapshot);
      notifySuccess('Ключ отозван', `kid=${kid} больше не принимается для SSO и lease.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка отзыва ключа';
      if (msg.toLowerCase().includes('step-up') || msg.toLowerCase().includes('подтвержден')) {
        setNeedsStepUpHint(true);
      }
      notifyInfo('Не удалось отозвать ключ', msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerifyIncomingSso = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!incomingSsoToken.trim()) {
      notifyInfo('Введите SSO-токен', 'Вставьте токен, выданный центральной платформой RESTAVO.');
      return;
    }
    setBusyAction('verify-sso');
    try {
      await loginWithSsoToken(incomingSsoToken.trim());
      setIncomingSsoToken('');
      await loadSnapshot();
    } catch (err) {
      notifyInfo('SSO-токен отклонён', err instanceof Error ? err.message : 'Ошибка проверки подписи');
    } finally {
      setBusyAction(null);
    }
  };

  const handleEmergencyOverride = async (activate: boolean) => {
    if (overrideReason.trim().length < 5) {
      notifyInfo('Укажите причину', 'Причина аварийного переопределения обязательна для аудита (минимум 5 символов).');
      return;
    }
    setBusyAction('override');
    try {
      const res = await apiV1.setLicenseEmergencyOverride({
        active: activate,
        forcedMode: activate ? overrideMode : undefined,
        durationHours: activate ? Math.max(1, Math.min(72, Number(overrideHours) || 24)) : undefined,
        reason: overrideReason.trim(),
      });
      setSnapshot(res.snapshot);
      setOverrideReason('');
      notifySuccess(
        activate ? 'Аварийное переопределение активировано' : 'Переопределение снято',
        activate
          ? `Режим ${res.override?.forcedMode} до ${formatDateTime(res.override?.expiresAt)}`
          : 'Возвращён расчётный режим подписанного lease.',
      );
      await refreshAdminWorkspace();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка переопределения';
      if (msg.toLowerCase().includes('step-up') || msg.toLowerCase().includes('подтвержден')) {
        setNeedsStepUpHint(true);
      }
      notifyInfo('Операция отклонена', msg);
    } finally {
      setBusyAction(null);
    }
  };

  if (loading && !snapshot) {
    return (
      <div className="restavo-surface p-6 text-sm" style={{ color: 'var(--restavo-muted)' }}>
        Загрузка состояния лицензии, Ed25519 ключей и идентичности инстанса…
      </div>
    );
  }

  if (!snapshot) return null;

  const modeMeta = MODE_META[snapshot.effective.mode];
  const hbMeta = HEARTBEAT_LABELS[snapshot.identity.heartbeatStatus] ?? HEARTBEAT_LABELS.unconfigured;

  const limitRows = [
    {
      label: 'Филиалы',
      current: snapshot.usage.branchesCount,
      limit: snapshot.effective.limits.maxBranches,
    },
    {
      label: 'Блюда в каталоге',
      current: snapshot.usage.productsCount,
      limit: snapshot.effective.limits.maxProducts,
    },
    {
      label: 'Активные сотрудники',
      current: snapshot.usage.activeStaffCount,
      limit: snapshot.effective.limits.maxStaffUsers,
    },
  ];

  return (
    <div className="space-y-5">
      {/* Step-Up inline banner when needed */}
      {needsStepUpHint && (
        <form
          onSubmit={handleStepUpSubmit}
          className="restavo-surface flex flex-wrap items-end justify-between gap-3 p-4"
          style={{ borderColor: '#D97706' }}
        >
          <div className="space-y-1">
            <div className="text-xs font-semibold" style={{ color: '#D97706' }}>
              Требуется Step-Up подтверждение для изменения ключей Ed25519 или аварийного режима
            </div>
            <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Подтвердите текущий пароль или 6-значный код TOTP, после чего повторите действие.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="password"
              value={stepUpPassword}
              onChange={(e) => setStepUpPassword(e.target.value)}
              placeholder="Текущий пароль"
              className="h-9 w-44 rounded-xl px-3 text-xs outline-none"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
            <input
              type="text"
              value={stepUpCode}
              onChange={(e) => setStepUpCode(e.target.value)}
              placeholder="Код 2FA (если вкл.)"
              className="font-mono-tabular h-9 w-36 rounded-xl px-3 text-xs outline-none"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
            <button
              type="submit"
              disabled={busyAction === 'step-up'}
              className="h-9 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              {busyAction === 'step-up' ? 'Проверка…' : 'Подтвердить Step-Up'}
            </button>
          </div>
        </form>
      )}

      {/* Row 1: Effective License Mode + Instance Identity & Heartbeat */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Signed License Lease & 5 Modes */}
        <section className="restavo-surface lg:col-span-6 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheckIcon size={20} style={{ color: 'var(--restavo-accent)' }} />
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Подписанный Ed25519 Lease и режим лицензии
              </h3>
            </div>
            <span
              className="rounded-lg px-2.5 py-1 text-xs font-semibold"
              style={{ backgroundColor: modeMeta.bg, color: modeMeta.color }}
            >
              {modeMeta.label}
            </span>
          </div>

          <div className="restavo-section-bg space-y-2 p-3.5 text-xs">
            <p style={{ color: 'var(--restavo-heading)' }}>
              {snapshot.effective.warningMessage || modeMeta.description}
            </p>
            <div className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-3">
              <div>
                <div style={{ color: 'var(--restavo-muted)' }}>Тарифный план</div>
                <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  {snapshot.activeLease?.planName ?? 'Bootstrap Trial'}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--restavo-muted)' }}>Оплачен до</div>
                <div className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  {snapshot.activeLease ? formatDateTime(snapshot.activeLease.paidUntil) : 'Не привязан'}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--restavo-muted)' }}>Offline Grace до</div>
                <div className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  {snapshot.activeLease ? formatDateTime(snapshot.activeLease.graceUntil) : '72 ч'}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--restavo-muted)' }}>Новые заказы</div>
                <div
                  className="font-semibold"
                  style={{ color: snapshot.effective.newOrdersAllowed ? '#059669' : '#DC2626' }}
                >
                  {snapshot.effective.newOrdersAllowed ? 'Разрешены' : 'Заблокированы (HTTP 402)'}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--restavo-muted)' }}>Anti-Rollback часов</div>
                <div
                  className="font-semibold"
                  style={{ color: snapshot.effective.clockRollbackDetected ? '#DC2626' : '#059669' }}
                >
                  {snapshot.effective.clockRollbackDetected ? 'Обнаружен откат' : 'Норма'}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--restavo-muted)' }}>Lease ID / kid</div>
                <div className="font-mono-tabular truncate" style={{ color: 'var(--restavo-heading)' }}>
                  {snapshot.activeLease ? `${snapshot.activeLease.leaseId} (${snapshot.activeLease.kid})` : '—'}
                </div>
              </div>
            </div>
          </div>

          {/* Apply Signed Lease Token */}
          <form onSubmit={handleApplyLease} className="space-y-2.5 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
            <label htmlFor="signed-lease-input" className="block text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Применить подписанный Ed25519 Lease (ручная загрузка офлайн)
            </label>
            <textarea
              id="signed-lease-input"
              rows={2}
              value={leaseToken}
              onChange={(e) => setLeaseToken(e.target.value)}
              placeholder="Вставьте подписанный центром токен формата <payloadBase64Url>.<ed25519SignatureBase64Url>"
              className="font-mono-tabular w-full rounded-xl p-2.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Прямое локальное изменение лицензии заблокировано. Принимается только валидная Ed25519-подпись.
              </span>
              <button
                type="submit"
                disabled={busyAction === 'lease'}
                className="h-8 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-accent)',
                  color: 'var(--restavo-accent-contrast)',
                }}
              >
                {busyAction === 'lease' ? 'Проверка подписи…' : 'Применить lease'}
              </button>
            </div>
          </form>

          {/* Step-Up Emergency Override */}
          <div className="space-y-2.5 pt-3" style={{ borderTop: '1px solid var(--restavo-border)' }}>
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Аварийное переопределение (Step-Up, макс. 72 ч, с аудитом)
              </h4>
              {snapshot.effective.emergencyOverride?.active && (
                <span className="rounded-lg px-2 py-0.5 text-[11px] font-semibold" style={{ backgroundColor: 'rgba(217,119,6,0.14)', color: '#D97706' }}>
                  До {formatDateTime(snapshot.effective.emergencyOverride.expiresAt)}
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <ThemedSelect
                id="override-mode"
                label="Временный режим"
                size="xs"
                value={overrideMode}
                onChange={(val) => setOverrideMode(val as 'active' | 'warning' | 'grace')}
                data={[
                  { value: 'grace', label: 'grace (защитный)' },
                  { value: 'warning', label: 'warning (предупреждение)' },
                  { value: 'active', label: 'active (полный)' },
                ]}
              />
              <div>
                <label htmlFor="override-hours" className="mb-1 block text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                  Длительность (1–72 ч)
                </label>
                <input
                  id="override-hours"
                  type="number"
                  min={1}
                  max={72}
                  value={overrideHours}
                  onChange={(e) => setOverrideHours(e.target.value)}
                  className="font-mono-tabular h-[34px] w-full rounded-xl px-3 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <div>
                <label htmlFor="override-reason" className="mb-1 block text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                  Причина / тикет (аудит)
                </label>
                <input
                  id="override-reason"
                  type="text"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="INC-402: задержка платежа по счёту"
                  className="h-[34px] w-full rounded-xl px-3 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busyAction === 'override'}
                onClick={() => void handleEmergencyOverride(true)}
                className="h-8 rounded-xl px-3 text-xs font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                Активировать Emergency Override
              </button>
              {snapshot.effective.emergencyOverride?.active && (
                <button
                  type="button"
                  disabled={busyAction === 'override'}
                  onClick={() => void handleEmergencyOverride(false)}
                  className="h-8 rounded-xl px-3 text-xs font-semibold disabled:opacity-50"
                  style={{
                    backgroundColor: 'rgba(220, 38, 38, 0.1)',
                    color: '#DC2626',
                  }}
                >
                  Снять переопределение
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Instance Identity, Enrollment & Real Heartbeat Agent */}
        <section className="restavo-surface lg:col-span-6 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Server2Icon size={20} style={{ color: 'var(--restavo-accent)' }} />
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Идентичность инстанса и Heartbeat Agent
              </h3>
            </div>
            <button
              type="button"
              disabled={busyAction === 'heartbeat'}
              onClick={() => void handleRunHeartbeat()}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              <RefreshCircleIcon size={15} />
              <span>{busyAction === 'heartbeat' ? 'Отправка…' : 'Запустить Heartbeat'}</span>
            </button>
          </div>

          <div className="restavo-section-bg space-y-2 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span style={{ color: 'var(--restavo-muted)' }}>Постоянный Instance ID (PostgreSQL): </span>
                <strong className="font-mono-tabular" style={{ color: 'var(--restavo-heading)' }}>
                  {snapshot.identity.instanceId}
                </strong>
              </div>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(snapshot.identity.instanceId);
                  notifySuccess('Instance ID скопирован');
                }}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold"
                style={{
                  backgroundColor: 'var(--restavo-surface)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                <CopyIcon size={12} />
                <span>Копировать</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <div>
                <div style={{ color: 'var(--restavo-muted)' }}>Статус Heartbeat</div>
                <div className="font-semibold" style={{ color: hbMeta.color }}>
                  {hbMeta.label}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--restavo-muted)' }}>Последний Heartbeat</div>
                <div className="font-mono-tabular" style={{ color: 'var(--restavo-heading)' }}>
                  {formatDateTime(snapshot.identity.lastHeartbeatAt)}
                </div>
              </div>
            </div>
            {snapshot.identity.lastHeartbeatError && (
              <div className="rounded-lg p-2 text-[11px]" style={{ backgroundColor: 'rgba(220,38,38,0.08)', color: '#DC2626' }}>
                Последняя ошибка: {snapshot.identity.lastHeartbeatError}
              </div>
            )}
          </div>

          <form onSubmit={handleEnrollSave} className="space-y-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label htmlFor="inst-tenant-name" className="mb-1 block text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                  Клиент / Сеть (tenantName)
                </label>
                <input
                  id="inst-tenant-name"
                  type="text"
                  value={tenantName}
                  onChange={(e) => setTenantName(e.target.value)}
                  className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <div>
                <label htmlFor="inst-tenant-id" className="mb-1 block text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                  Tenant ID
                </label>
                <input
                  id="inst-tenant-id"
                  type="text"
                  value={tenantId}
                  onChange={(e) => setTenantId(e.target.value)}
                  className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <div>
                <label htmlFor="inst-sub-id" className="mb-1 block text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                  Subscription ID
                </label>
                <input
                  id="inst-sub-id"
                  type="text"
                  value={subscriptionId}
                  onChange={(e) => setSubscriptionId(e.target.value)}
                  className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <div>
                <label htmlFor="inst-domain" className="mb-1 block text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                  Домен инстанса
                </label>
                <input
                  id="inst-domain"
                  type="text"
                  value={domain}
                  onChange={(e) => setDomain(e.target.value)}
                  className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
            </div>

            <div>
              <label htmlFor="inst-central-url" className="mb-1 block text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                URL центральной платформы RESTAVO (проверяется SSRF-фильтром)
              </label>
              <input
                id="inst-central-url"
                type="url"
                value={centralPlatformUrl}
                onChange={(e) => setCentralPlatformUrl(e.target.value)}
                placeholder="https://control.restavo.ru"
                className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <ThemedCheckbox
                checked={rebindNewInstanceId}
                onChange={setRebindNewInstanceId}
                label="Выполнить Rebind (перевыпустить Instance ID при переносе VPS)"
              />
              <button
                type="submit"
                disabled={busyAction === 'enroll'}
                className="h-9 rounded-xl px-4 text-xs font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                {busyAction === 'enroll' ? 'Сохранение…' : 'Сохранить привязку'}
              </button>
            </div>
          </form>
        </section>
      </div>

      {/* Row 2: Central Ed25519 SSO Trusted Keys & Incoming Token Verifier */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="restavo-surface lg:col-span-7 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <KeyMinimalisticIcon size={20} style={{ color: 'var(--restavo-accent)' }} />
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Доверенные публичные ключи Ed25519 (SSO и Lease)
              </h3>
            </div>
            <span className="font-mono-tabular text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Приватный ключ на инстансе отсутствует
            </span>
          </div>

          {snapshot.trustedKeys.length === 0 ? (
            <div className="restavo-section-bg p-3.5 text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Доверенные публичные ключи центральной платформы ещё не добавлены. Зарегистрируйте PEM-ключ ниже или задайте переменную{' '}
              <code className="font-mono-tabular">RESTAVO_CENTRAL_PUBLIC_KEY_PEM</code>.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--restavo-border)', color: 'var(--restavo-muted)' }}>
                    <th className="py-2 pr-3 font-semibold">Key ID (kid)</th>
                    <th className="py-2 pr-3 font-semibold">Издатель</th>
                    <th className="py-2 pr-3 font-semibold">Отпечаток</th>
                    <th className="py-2 pr-3 font-semibold">Статус</th>
                    <th className="py-2 text-right font-semibold">Действие</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.trustedKeys.map((k) => (
                    <tr key={k.kid} style={{ borderBottom: '1px solid var(--restavo-border)' }}>
                      <td className="font-mono-tabular py-2 pr-3 font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {k.kid}
                        {k.label && (
                          <div className="font-sans text-[11px] font-normal" style={{ color: 'var(--restavo-muted)' }}>
                            {k.label}
                          </div>
                        )}
                      </td>
                      <td className="font-mono-tabular py-2 pr-3" style={{ color: 'var(--restavo-muted)' }}>
                        {k.issuer}
                      </td>
                      <td className="font-mono-tabular py-2 pr-3" style={{ color: 'var(--restavo-muted)' }}>
                        {k.fingerprint}
                      </td>
                      <td className="py-2 pr-3">
                        <span
                          className="rounded-md px-2 py-0.5 text-[11px] font-semibold"
                          style={{
                            backgroundColor:
                              k.status === 'active'
                                ? 'rgba(5, 150, 105, 0.12)'
                                : k.status === 'revoked'
                                  ? 'rgba(220, 38, 38, 0.12)'
                                  : 'rgba(217, 119, 6, 0.12)',
                            color:
                              k.status === 'active'
                                ? '#059669'
                                : k.status === 'revoked'
                                  ? '#DC2626'
                                  : '#D97706',
                          }}
                        >
                          {k.status === 'active' ? 'Активен' : k.status === 'revoked' ? 'Отозван' : 'Ротация'}
                        </span>
                      </td>
                      <td className="py-2 text-right">
                        {k.status !== 'revoked' ? (
                          <button
                            type="button"
                            disabled={busyAction === `revoke-${k.kid}`}
                            onClick={() => void handleRevokeKey(k.kid)}
                            className="rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                            style={{ backgroundColor: 'rgba(220,38,38,0.1)', color: '#DC2626' }}
                          >
                            Отозвать
                          </button>
                        ) : (
                          <span className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            {formatDateTime(k.revokedAt)}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <form onSubmit={handleRegisterKey} className="space-y-2.5 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
            <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Добавить доверенный публичный ключ Ed25519 (Step-Up)
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input
                type="text"
                value={newKid}
                onChange={(e) => setNewKid(e.target.value)}
                placeholder="kid (напр. central-2026-q4)"
                className="font-mono-tabular h-8 rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
              <input
                type="text"
                value={newIssuer}
                onChange={(e) => setNewIssuer(e.target.value)}
                placeholder="issuer (restavo-central)"
                className="font-mono-tabular h-8 rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
              <input
                type="text"
                value={newKeyLabel}
                onChange={(e) => setNewKeyLabel(e.target.value)}
                placeholder="Комментарий к ключу"
                className="h-8 rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>
            <textarea
              rows={3}
              value={newPublicKeyPem}
              onChange={(e) => setNewPublicKeyPem(e.target.value)}
              placeholder="-----BEGIN PUBLIC KEY-----&#10;...&#10;-----END PUBLIC KEY-----"
              className="font-mono-tabular w-full rounded-xl p-2.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busyAction === 'register-key'}
                className="h-8 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-accent)',
                  color: 'var(--restavo-accent-contrast)',
                }}
              >
                {busyAction === 'register-key' ? 'Сохранение…' : 'Зарегистрировать публичный ключ'}
              </button>
            </div>
          </form>
        </section>

        {/* Central SSO Session & Token Verifier */}
        <section className="restavo-surface lg:col-span-5 p-5 space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheckIcon size={20} style={{ color: 'var(--restavo-accent)' }} />
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Центральный Ed25519 SSO (anti-replay jti)
            </h3>
          </div>

          <div className="restavo-section-bg space-y-1.5 p-3.5 text-xs">
            <div>
              Текущая сессия:{' '}
              <strong style={{ color: 'var(--restavo-heading)' }}>{ssoSession.actorName}</strong> (
              {ssoSession.actorEmail})
            </div>
            <div className="font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
              Последний jti: {ssoSession.jti} · Проверен: {ssoSession.verifiedAt}
            </div>
            <p className="pt-1 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
              Инстанс проверяет подпись Ed25519 по kid, iss, aud, instanceId, сроку жизни (exp), обязательной причине обращения (reason) и одноразовому jti в PostgreSQL.
            </p>
          </div>

          <form onSubmit={handleVerifyIncomingSso} className="space-y-2.5">
            <label htmlFor="central-sso-token" className="block text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Принять входящий SSO-токен поддержки
            </label>
            <textarea
              id="central-sso-token"
              rows={3}
              value={incomingSsoToken}
              onChange={(e) => setIncomingSsoToken(e.target.value)}
              placeholder="Вставьте подписанный центральной платформой Ed25519 SSO-токен..."
              className="font-mono-tabular w-full rounded-xl p-2.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
            <button
              type="submit"
              disabled={busyAction === 'verify-sso'}
              className="h-9 w-full rounded-xl text-xs font-semibold disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              {busyAction === 'verify-sso' ? 'Проверка Ed25519…' : 'Проверить и открыть делегированную сессию'}
            </button>
          </form>
        </section>
      </div>

      {/* Row 3: Entitlements, Limits (Safe Downgrade) & Mode History */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="restavo-surface lg:col-span-6 p-5 space-y-4">
          <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Лимиты тарифа и модули (Entitlements)
          </h3>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {limitRows.map((row) => {
              const overLimit = row.limit !== null && row.current > row.limit;
              const atLimit = row.limit !== null && row.current === row.limit;
              return (
                <div key={row.label} className="restavo-section-bg space-y-1 p-3 text-xs">
                  <div style={{ color: 'var(--restavo-muted)' }}>{row.label}</div>
                  <div
                    className="font-mono-tabular text-lg font-bold"
                    style={{
                      color: overLimit ? '#DC2626' : atLimit ? '#D97706' : 'var(--restavo-heading)',
                    }}
                  >
                    {row.current} / {row.limit === null ? '∞' : row.limit}
                  </div>
                  <div className="text-[11px]" style={{ color: overLimit ? '#DC2626' : 'var(--restavo-muted)' }}>
                    {overLimit
                      ? 'Safe Downgrade: правка открыта, создание новых заблокировано'
                      : atLimit
                        ? 'Достигнут лимит тарифа'
                        : 'В пределах тарифа'}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="space-y-1.5">
            {MODULE_LIST.map((mod) => {
              const enabled = Boolean(snapshot.effective.entitlements[mod.key]);
              return (
                <div
                  key={mod.key}
                  className="restavo-section-bg flex items-center justify-between gap-3 px-3 py-2 text-xs"
                >
                  <div>
                    <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      {mod.label}
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      {mod.desc}
                    </div>
                  </div>
                  <span
                    className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold"
                    style={{
                      backgroundColor: enabled ? 'rgba(5, 150, 105, 0.12)' : 'rgba(220, 38, 38, 0.1)',
                      color: enabled ? '#059669' : '#DC2626',
                    }}
                  >
                    {enabled && <CheckCircleIcon size={12} />}
                    {enabled ? 'Включён' : 'Отключён'}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        <section className="restavo-surface lg:col-span-6 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              История переходов режимов лицензии
            </h3>
            <button
              type="button"
              onClick={() => void loadSnapshot()}
              className="inline-flex h-8 items-center gap-1 rounded-xl px-2.5 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              <RefreshCircleIcon size={14} />
              <span>Обновить</span>
            </button>
          </div>

          {snapshot.modeHistory.length === 0 ? (
            <div className="restavo-section-bg p-4 text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Переходы режимов лицензии ещё не зафиксированы. Примените подписанный lease или выполните heartbeat.
            </div>
          ) : (
            <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
              {snapshot.modeHistory.map((item) => (
                <div key={item.id} className="restavo-section-bg space-y-1 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      {item.previousMode} → {item.nextMode}
                    </span>
                    <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      {formatDateTime(item.createdAt)}
                    </span>
                  </div>
                  <div style={{ color: 'var(--restavo-heading)' }}>{item.reason}</div>
                  <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Инициатор: {item.actor}
                    {item.leaseId ? ` · Lease: ${item.leaseId}` : ''}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
