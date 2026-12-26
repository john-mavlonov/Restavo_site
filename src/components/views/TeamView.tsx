import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest, apiV1 } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import type {
  MfaEnrollmentStartResponse,
  MfaStatusView,
  RbacCatalogPayload,
  SecurityPolicyConfig,
  StaffInvitationView,
  StaffSessionView,
  TeamMember,
  UserRole,
} from '../../types/domain';
import { ApiDefensePanel } from '../common/ApiDefensePanel';
import { AuditLogPanel } from '../common/AuditLogPanel';
import { RbacRolesPanel } from '../common/RbacRolesPanel';
import { AddCircleIcon, CopyIcon, KeyMinimalisticIcon, RefreshCircleIcon, ShieldCheckIcon } from '../icons/SolarIcons';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';
import { ThemedSelect } from '../ui/ThemedSelect';

type TeamTab = 'members' | 'rbac' | 'policy' | 'defense' | 'sessions' | 'mfa' | 'audit';

function formatRuShort(iso: string | null | undefined): string {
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

export function TeamView() {
  const {
    authUser,
    effectiveRole,
    team,
    setTeam,
    branches,
    createTeamUser,
    toggleTeamUserActive,
    confirmStepUp,
    notifySuccess,
    notifyInfo,
  } = usePlatform();

  const [activeTab, setActiveTab] = usePersistedTab<TeamTab>({
    storageKey: 'team_tab',
    queryParam: 'tab',
    defaultValue: 'members',
  });
  const [createMode, setCreateMode] = useState<'direct' | 'invite'>('direct');

  // Direct create / invite form
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [createFormTouched, setCreateFormTouched] = useState(false);
  useUnsavedChanges(
    'team_create_form',
    createFormTouched && Boolean(name.trim() || email.trim() || password.trim()),
    'Форма добавления сотрудника',
  );
  const [selectedRbacRoleId, setSelectedRbacRoleId] = useState<string>('role_branch_manager');
  const [rbacCatalog, setRbacCatalog] = useState<RbacCatalogPayload | null>(null);
  const [assignedBranches, setAssignedBranches] = useState<string[]>([branches[0]?.id ?? 'br-nevsky']);
  const [inviteTtlHours, setInviteTtlHours] = useState(48);
  const [accessExpiryDate, setAccessExpiryDate] = useState('');
  const [isBreakGlass, setIsBreakGlass] = useState(false);
  const [generatedInviteToken, setGeneratedInviteToken] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Invitations
  const [invitations, setInvitations] = useState<StaffInvitationView[]>([]);

  // Security Policy
  const [policy, setPolicy] = useState<SecurityPolicyConfig | null>(null);
  const [policySaving, setPolicySaving] = useState(false);

  // Managed Sessions
  const [sessions, setSessions] = useState<StaffSessionView[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);

  // My 2FA (TOTP)
  const [mfaStatus, setMfaStatus] = useState<MfaStatusView | null>(null);
  const [enrollData, setEnrollData] = useState<MfaEnrollmentStartResponse | null>(null);
  const [enrollCode, setEnrollCode] = useState('');
  const [recoveryCodesOnce, setRecoveryCodesOnce] = useState<string[] | null>(null);
  const [mfaBusy, setMfaBusy] = useState(false);

  // Step-Up inline confirmation
  const [stepUpPassword, setStepUpPassword] = useState('');
  const [stepUpCode, setStepUpCode] = useState('');
  const [stepUpBusy, setStepUpBusy] = useState(false);

  const canManageSecurity = effectiveRole === 'SUPER_ADMIN' || effectiveRole === 'OWNER';

  const loadInvitations = useCallback(async () => {
    if (!canManageSecurity) return;
    try {
      const [invRes, rbacRes] = await Promise.all([
        apiV1.listStaffInvitations(),
        apiV1.getRbacCatalog().catch(() => null),
      ]);
      setInvitations(invRes.invitations);
      if (rbacRes) setRbacCatalog(rbacRes);
    } catch {
      // ignore if restricted
    }
  }, [canManageSecurity]);

  const loadPolicy = useCallback(async () => {
    if (!canManageSecurity) return;
    try {
      const res = await apiV1.getSecurityPolicy();
      setPolicy(res.policy);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить политику безопасности');
    }
  }, [canManageSecurity]);

  const loadSessions = useCallback(async () => {
    setSessionsLoading(true);
    try {
      const res = await apiV1.listStaffSessions();
      setSessions(res.sessions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить активные сессии');
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  const loadMfaStatus = useCallback(async () => {
    try {
      const status = await apiV1.getMfaStatus();
      setMfaStatus(status);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'members') void loadInvitations();
    if (activeTab === 'policy') void loadPolicy();
    if (activeTab === 'sessions') void loadSessions();
    if (activeTab === 'mfa') void loadMfaStatus();
  }, [activeTab, loadInvitations, loadPolicy, loadSessions, loadMfaStatus]);

  const resolveBaseUserRole = (roleId: string): UserRole => {
    if (roleId === 'role_super_admin' || roleId === 'SUPER_ADMIN') return 'SUPER_ADMIN';
    if (roleId === 'role_owner' || roleId === 'OWNER') return 'OWNER';
    return 'BRANCH_MANAGER';
  };

  const selectedRoleDef = rbacCatalog?.roles.find((r) => r.id === selectedRbacRoleId) ?? null;
  const selectedIsBranchScoped = selectedRoleDef
    ? selectedRoleDef.branchScoped
    : resolveBaseUserRole(selectedRbacRoleId) === 'BRANCH_MANAGER';

  const handleCreateOrInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setGeneratedInviteToken(null);
    setSubmitting(true);
    try {
      const baseRole = resolveBaseUserRole(selectedRbacRoleId);
      const branchIds = selectedIsBranchScoped
        ? assignedBranches.length > 0
          ? assignedBranches
          : [branches[0]?.id ?? 'br-nevsky']
        : [];
      const accessExpiresAt = accessExpiryDate
        ? new Date(`${accessExpiryDate}T23:59:59Z`).toISOString()
        : null;

      if (createMode === 'direct') {
        const res = await apiRequest<{ member?: TeamMember; team: TeamMember[] }>('/api/admin/team/users', {
          method: 'POST',
          auth: true,
          body: JSON.stringify({
            name: name.trim(),
            email: email.trim(),
            password,
            role: baseRole,
            branchIds,
          }),
        });
        setTeam(res.team);
        const createdId =
          res.member?.id ??
          res.team.find((m) => m.email.toLowerCase() === email.trim().toLowerCase())?.id;
        if (createdId && selectedRoleDef) {
          try {
            const assignRes = await apiV1.assignUserRbacRoles(createdId, [selectedRoleDef.id]);
            setRbacCatalog(assignRes.catalog);
          } catch {
            // Keep base role if custom RBAC assignment fails
          }
        }
        notifySuccess(
          'Сотрудник создан',
          `${name.trim()} (${selectedRoleDef?.name ?? baseRole}) теперь может войти в админ-панель`,
        );
      } else {
        const res = await apiV1.createStaffInvitation({
          name: name.trim(),
          email: email.trim(),
          role: baseRole,
          branchIds,
          ttlHours: inviteTtlHours,
          accessExpiresAt,
          isBreakGlass: effectiveRole === 'SUPER_ADMIN' ? isBreakGlass : false,
        });
        setInvitations(res.invitations);
        setGeneratedInviteToken(res.inviteToken);
        notifySuccess('Приглашение создано', `Токен для ${res.invitation.email} действует ${inviteTtlHours} ч`);
      }

      setName('');
      setEmail('');
      setPassword('');
      setCreateFormTouched(false);
      setAccessExpiryDate('');
      setIsBreakGlass(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось выполнить операцию');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUnlockUser = async (member: TeamMember) => {
    try {
      const res = await apiRequest<{ team: TeamMember[] }>(`/api/v1/admin/team/users/${member.id}`, {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify({ unlock: true }),
      });
      setTeam(res.team);
      notifySuccess('Блокировка снята', member.email);
    } catch (err) {
      notifyInfo('Ошибка', err instanceof Error ? err.message : 'Не удалось снять блокировку');
    }
  };

  const handleResetUserMfa = async (member: TeamMember) => {
    try {
      const res = await apiV1.resetUserMfa(member.id);
      setTeam(res.team);
      notifySuccess('2FA сброшена', `Для ${member.email} отозвано сессий: ${res.revokedSessions}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Не удалось сбросить 2FA';
      setError(msg);
      notifyInfo('Требуется Step-Up', msg);
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!policy) return;
    setPolicySaving(true);
    setError(null);
    try {
      const res = await apiV1.updateSecurityPolicy(policy);
      setPolicy(res.policy);
      notifySuccess('Политика безопасности сохранена', 'Новые правила действуют немедленно');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить политику безопасности');
    } finally {
      setPolicySaving(false);
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    try {
      const res = await apiV1.revokeStaffSession(sessionId);
      setSessions(res.sessions);
      notifySuccess('Сессия завершена', `Закрыто SSE-потоков: ${res.revokedStreams}`);
    } catch (err) {
      notifyInfo('Ошибка', err instanceof Error ? err.message : 'Не удалось завершить сессию');
    }
  };

  const handleRevokeOtherSessions = async () => {
    try {
      const res = await apiV1.revokeOtherStaffSessions();
      setSessions(res.sessions);
      notifySuccess(
        'Остальные сессии завершены',
        `Отозвано сессий: ${res.revokedCount}, закрыто SSE: ${res.revokedStreams}`,
      );
    } catch (err) {
      notifyInfo('Ошибка', err instanceof Error ? err.message : 'Не удалось завершить сессии');
    }
  };

  const handleStartMfa = async () => {
    setError(null);
    setMfaBusy(true);
    setRecoveryCodesOnce(null);
    try {
      const res = await apiV1.startMfaEnrollment();
      setEnrollData(res);
      setEnrollCode('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось запустить настройку 2FA');
    } finally {
      setMfaBusy(false);
    }
  };

  const handleConfirmMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enrollData) return;
    setError(null);
    setMfaBusy(true);
    try {
      const res = await apiV1.confirmMfaEnrollment(enrollData.secret, enrollCode.trim());
      setRecoveryCodesOnce(res.recoveryCodes);
      setEnrollData(null);
      setEnrollCode('');
      await loadMfaStatus();
      notifySuccess('2FA активирована', 'Сохраните 10 одноразовых резервных кодов в надёжном месте');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Код TOTP не прошёл проверку');
    } finally {
      setMfaBusy(false);
    }
  };

  const handleStepUpSubmit = async (e: React.FormEvent) => {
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
      await loadMfaStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Step-Up подтверждение не пройдено');
    } finally {
      setStepUpBusy(false);
    }
  };

  const copyText = (text: string, label: string) => {
    void navigator.clipboard?.writeText(text);
    notifySuccess('Скопировано', label);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Команда и безопасность
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Сотрудники, приглашения с TTL, политика паролей и 2FA (TOTP), управляемые сессии и журнал действий
          </p>
        </div>

        <div
          className="inline-flex flex-wrap gap-1 rounded-xl p-1"
          style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
        >
          {(
            [
              { id: 'members', label: `Сотрудники (${team.length})` },
              ...(canManageSecurity ? [{ id: 'rbac' as const, label: 'Роли и права' }] : []),
              ...(canManageSecurity ? [{ id: 'policy' as const, label: 'Политики безопасности' }] : []),
              ...(canManageSecurity ? [{ id: 'defense' as const, label: 'Защита API' }] : []),
              { id: 'sessions', label: 'Активные сессии' },
              { id: 'mfa', label: 'Моя 2FA (TOTP)' },
              { id: 'audit', label: 'Журнал действий' },
            ] as { id: TeamTab; label: string }[]
          ).map((tabItem) => (
            <button
              key={tabItem.id}
              type="button"
              onClick={() => {
                setActiveTab(tabItem.id);
                setError(null);
              }}
              className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
              style={{
                backgroundColor: activeTab === tabItem.id ? 'var(--restavo-surface)' : 'transparent',
                color: activeTab === tabItem.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
              }}
            >
              {tabItem.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl px-4 py-2.5 text-xs font-medium"
          style={{
            backgroundColor: 'rgba(220, 38, 38, 0.1)',
            border: '1px solid rgba(220, 38, 38, 0.25)',
            color: '#DC2626',
          }}
        >
          {error}
        </div>
      )}

      {activeTab === 'rbac' && <RbacRolesPanel />}
      {activeTab === 'defense' && <ApiDefensePanel />}
      {activeTab === 'audit' && <AuditLogPanel />}

      {/* TAB 1: MEMBERS & INVITATIONS */}
      {activeTab === 'members' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <form onSubmit={handleCreateOrInvite} className="restavo-surface lg:col-span-4 p-5 space-y-4 h-fit">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                {createMode === 'direct' ? 'Новый сотрудник' : 'Приглашение с TTL'}
              </h3>
              <div
                className="inline-flex rounded-lg p-0.5 text-[11px]"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
              >
                <button
                  type="button"
                  onClick={() => setCreateMode('direct')}
                  className="rounded-md px-2 py-1 font-semibold"
                  style={{
                    backgroundColor: createMode === 'direct' ? 'var(--restavo-surface)' : 'transparent',
                    color: createMode === 'direct' ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                  }}
                >
                  Сразу
                </button>
                <button
                  type="button"
                  onClick={() => setCreateMode('invite')}
                  className="rounded-md px-2 py-1 font-semibold"
                  style={{
                    backgroundColor: createMode === 'invite' ? 'var(--restavo-surface)' : 'transparent',
                    color: createMode === 'invite' ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                  }}
                >
                  Инвайт
                </button>
              </div>
            </div>

            {generatedInviteToken && (
              <div
                className="rounded-xl p-3 text-xs space-y-2"
                style={{
                  backgroundColor: 'rgba(16, 185, 129, 0.09)',
                  border: '1px solid rgba(16, 185, 129, 0.28)',
                }}
              >
                <div className="font-semibold" style={{ color: '#059669' }}>
                  Токен приглашения сформирован (передайте сотруднику):
                </div>
                <div className="break-all font-mono text-[11px]" style={{ color: 'var(--restavo-heading)' }}>
                  {generatedInviteToken}
                </div>
                <button
                  type="button"
                  onClick={() => copyText(generatedInviteToken, 'Токен приглашения')}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-semibold"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  <CopyIcon size={13} />
                  <span>Копировать токен</span>
                </button>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Имя и фамилия
              </label>
              <input
                type="text"
                required
                autoComplete="off"
                name="restavo-new-staff-name"
                value={name}
                onKeyDown={() => setCreateFormTouched(true)}
                onPaste={() => setCreateFormTouched(true)}
                onChange={(e) => setName(e.target.value)}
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
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Email
              </label>
              <input
                type="email"
                required
                autoComplete="off"
                name="restavo-new-staff-email"
                value={email}
                onKeyDown={() => setCreateFormTouched(true)}
                onPaste={() => setCreateFormTouched(true)}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="anna@kurorice.ru"
                className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            {createMode === 'direct' ? (
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                  Пароль (минимум 8 символов и цифра)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  name="restavo-new-staff-password"
                  value={password}
                  onKeyDown={() => setCreateFormTouched(true)}
                  onPaste={() => setCreateFormTouched(true)}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                    TTL инвайта (ч)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={168}
                    value={inviteTtlHours}
                    onChange={(e) => setInviteTtlHours(Number(e.target.value) || 48)}
                    className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                    Доступ до (опц.)
                  </label>
                  <input
                    type="date"
                    value={accessExpiryDate}
                    onChange={(e) => setAccessExpiryDate(e.target.value)}
                    className="h-10 w-full rounded-xl px-2.5 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Роль
              </label>
              <ThemedSelect
                value={selectedRbacRoleId}
                onChange={(val) => {
                  if (val) setSelectedRbacRoleId(val);
                }}
                data={
                  rbacCatalog && rbacCatalog.roles.length > 0
                    ? rbacCatalog.roles
                        .filter((r) => effectiveRole === 'SUPER_ADMIN' || r.id !== 'role_super_admin')
                        .map((r) => ({
                          value: r.id,
                          label: `${r.name}${r.isSystem ? '' : ' (кастомная)'}`,
                        }))
                    : [
                        { value: 'role_branch_manager', label: 'Менеджер филиала' },
                        { value: 'role_kitchen_kds', label: 'Повар кухни (KDS)' },
                        { value: 'role_courier', label: 'Курьер доставки' },
                        { value: 'role_owner', label: 'Владелец сети' },
                        ...(effectiveRole === 'SUPER_ADMIN'
                          ? [{ value: 'role_super_admin', label: 'Суперадмин платформы' }]
                          : []),
                      ]
                }
                allowDeselect={false}
              />
            </div>

            {selectedIsBranchScoped && (
              <div className="space-y-1.5">
                <div className="text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                  Доступные филиалы
                </div>
                {branches.map((b) => {
                  const checked = assignedBranches.includes(b.id);
                  return (
                    <div
                      key={b.id}
                      className="rounded-xl px-3 py-2"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                      }}
                    >
                      <ThemedCheckbox
                        size="sm"
                        checked={checked}
                        onChange={(isChecked) => {
                          setAssignedBranches((prev) =>
                            isChecked ? [...prev, b.id] : prev.filter((id) => id !== b.id),
                          );
                        }}
                        label={b.name}
                      />
                    </div>
                  );
                })}
              </div>
            )}

            {createMode === 'invite' && effectiveRole === 'SUPER_ADMIN' && (
              <div
                className="rounded-xl px-3 py-2"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                }}
              >
                <ThemedCheckbox
                  size="sm"
                  checked={isBreakGlass}
                  onChange={(checked) => setIsBreakGlass(checked)}
                  label="Аварийная учётная запись (Break-glass)"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl text-xs font-semibold disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              <AddCircleIcon size={16} />
              <span>
                {submitting
                  ? 'Сохранение…'
                  : createMode === 'direct'
                    ? 'Добавить сотрудника'
                    : 'Сформировать приглашение'}
              </span>
            </button>
          </form>

          <div className="lg:col-span-8 space-y-5">
            <div className="restavo-surface overflow-hidden">
              <div
                className="px-5 py-3.5"
                style={{ borderBottom: '1px solid var(--restavo-border)' }}
              >
                <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Учётные записи команды
                </h3>
              </div>
              <div className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                {team.map((member) => (
                  <div key={member.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          {member.name}
                        </span>
                        <span
                          className="text-[11px] font-semibold"
                          style={{ color: member.mfaEnabled ? '#059669' : '#D97706' }}
                        >
                          · {member.mfaEnabled ? '2FA активна' : 'без 2FA'}
                        </span>
                        {member.isBreakGlass && (
                          <span className="text-[11px] font-semibold" style={{ color: '#DC2626' }}>
                            · Break-glass
                          </span>
                        )}
                      </div>
                      <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                        {member.email} ·{' '}
                        {(() => {
                          const userRbac = rbacCatalog?.users.find((u) => u.userId === member.id);
                          const roleNames = userRbac?.effectiveRoleNames ?? [];
                          if (roleNames.length > 0) return roleNames.join(', ');
                          return member.role === 'OWNER'
                            ? 'Владелец сети'
                            : member.role === 'SUPER_ADMIN'
                              ? 'Суперадмин платформы'
                              : 'Менеджер филиала';
                        })()}
                      </div>
                      <div className="mt-1 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        Доступ:{' '}
                        {member.branchIds.length === 0
                          ? 'Все филиалы'
                          : member.branchIds
                              .map((id) => branches.find((b) => b.id === id)?.name ?? id)
                              .join(', ')}
                        {member.accessExpiresAt ? ` · до ${formatRuShort(member.accessExpiresAt)}` : ''}
                        {member.lockedUntil ? ` · заблокирован до ${formatRuShort(member.lockedUntil)}` : ''}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {member.lockedUntil && (
                        <button
                          type="button"
                          onClick={() => void handleUnlockUser(member)}
                          className="h-8 rounded-lg px-2.5 text-xs font-semibold"
                          style={{
                            backgroundColor: 'var(--restavo-section)',
                            border: '1px solid var(--restavo-border)',
                            color: '#059669',
                          }}
                        >
                          Снять блокировку
                        </button>
                      )}
                      {member.mfaEnabled && canManageSecurity && (
                        <button
                          type="button"
                          onClick={() => void handleResetUserMfa(member)}
                          className="h-8 rounded-lg px-2.5 text-xs font-semibold"
                          style={{
                            backgroundColor: 'var(--restavo-section)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        >
                          Сбросить 2FA
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void toggleTeamUserActive(member.id, !member.active)}
                        className="h-8 rounded-lg px-3 text-xs font-semibold"
                        style={{
                          backgroundColor: member.active ? 'var(--restavo-section)' : 'rgba(220,38,38,0.1)',
                          border: '1px solid var(--restavo-border)',
                          color: member.active ? 'var(--restavo-heading)' : '#DC2626',
                        }}
                      >
                        {member.active ? 'Заблокировать' : 'Активировать'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {canManageSecurity && (
              <div className="restavo-surface overflow-hidden">
                <div
                  className="flex items-center justify-between px-5 py-3.5"
                  style={{ borderBottom: '1px solid var(--restavo-border)' }}
                >
                  <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Приглашения сотрудников
                  </h3>
                  <span className="font-mono-tabular text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    {invitations.length}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[540px] text-left text-xs">
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--restavo-border)', color: 'var(--restavo-muted)' }}>
                        <th className="px-4 py-2.5 font-medium">Сотрудник</th>
                        <th className="px-4 py-2.5 font-medium">Роль</th>
                        <th className="px-4 py-2.5 font-medium">Действует до</th>
                        <th className="px-4 py-2.5 font-medium">Статус</th>
                        <th className="px-4 py-2.5 font-medium text-right">Действие</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                      {invitations.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-5 text-center" style={{ color: 'var(--restavo-muted)' }}>
                            Приглашений пока нет. Переключите форму слева на «Инвайт», чтобы создать ссылку с TTL.
                          </td>
                        </tr>
                      ) : (
                        invitations.map((inv) => (
                          <tr key={inv.id}>
                            <td className="px-4 py-2.5">
                              <div className="font-medium" style={{ color: 'var(--restavo-heading)' }}>
                                {inv.name}
                              </div>
                              <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                                {inv.email}
                              </div>
                            </td>
                            <td className="px-4 py-2.5">{inv.role}</td>
                            <td className="px-4 py-2.5 font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
                              {formatRuShort(inv.expiresAt)}
                            </td>
                            <td className="px-4 py-2.5 font-semibold">
                              {inv.status === 'pending'
                                ? 'Ожидает'
                                : inv.status === 'accepted'
                                  ? 'Принято'
                                  : inv.status === 'revoked'
                                    ? 'Отозвано'
                                    : 'Истекло'}
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              {inv.status === 'pending' && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const res = await apiV1.revokeStaffInvitation(inv.id);
                                    setInvitations(res.invitations);
                                    notifySuccess('Приглашение отозвано', inv.email);
                                  }}
                                  className="text-xs font-semibold hover:underline"
                                  style={{ color: '#DC2626' }}
                                >
                                  Отозвать
                                </button>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: SECURITY POLICIES */}
      {activeTab === 'policy' && policy && (
        <form onSubmit={handleSavePolicy} className="restavo-surface p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Корпоративная политика безопасности
              </h3>
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Управляет требованиями к 2FA, сложности паролей, блокировке перебора и времени жизни серверных сессий.
              </p>
            </div>
            <button
              type="submit"
              disabled={policySaving}
              className="h-10 rounded-xl px-4 text-xs font-semibold disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              {policySaving ? 'Сохранение…' : 'Сохранить политику'}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <div className="restavo-section-bg p-4 space-y-3">
              <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Обязательная 2FA (TOTP) для ролей
              </div>
              {(['SUPER_ADMIN', 'OWNER', 'BRANCH_MANAGER'] as UserRole[]).map((r) => (
                <ThemedCheckbox
                  key={r}
                  size="sm"
                  checked={policy.mandatoryMfaRoles.includes(r)}
                  onChange={(checked) => {
                    setPolicy((prev) =>
                      prev
                        ? {
                            ...prev,
                            mandatoryMfaRoles: checked
                              ? [...new Set([...prev.mandatoryMfaRoles, r])]
                              : prev.mandatoryMfaRoles.filter((x) => x !== r),
                          }
                        : prev,
                    );
                  }}
                  label={
                    r === 'SUPER_ADMIN'
                      ? 'Супер-админ (SUPER_ADMIN)'
                      : r === 'OWNER'
                        ? 'Владелец сети (OWNER)'
                        : 'Менеджер филиала (BRANCH_MANAGER)'
                  }
                />
              ))}

              <div className="pt-2 space-y-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
                <ThemedCheckbox
                  size="sm"
                  checked={policy.requirePasswordDigit}
                  onChange={(checked) =>
                    setPolicy((prev) => (prev ? { ...prev, requirePasswordDigit: checked } : prev))
                  }
                  label="Требовать минимум 1 цифру в пароле"
                />
                <ThemedCheckbox
                  size="sm"
                  checked={policy.requirePasswordMixedCase}
                  onChange={(checked) =>
                    setPolicy((prev) =>
                      prev ? { ...prev, requirePasswordMixedCase: checked } : prev,
                    )
                  }
                  label="Требовать заглавные и строчные буквы"
                />
                <ThemedCheckbox
                  size="sm"
                  checked={policy.allowEnvPasscodeInDev}
                  onChange={(checked) =>
                    setPolicy((prev) => (prev ? { ...prev, allowEnvPasscodeInDev: checked } : prev))
                  }
                  label="Разрешать ADMIN_PASSCODE только в dev-режиме (в production всегда выкл.)"
                />
              </div>
            </div>

            <div className="restavo-section-bg grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
              {(
                [
                  { key: 'minPasswordLength', label: 'Мин. длина пароля', min: 8, max: 32 },
                  { key: 'maxFailedLoginAttempts', label: 'Попыток входа до блокировки', min: 3, max: 20 },
                  { key: 'lockoutMinutes', label: 'Блокировка после перебора (мин)', min: 1, max: 180 },
                  { key: 'sessionIdleTtlHours', label: 'Idle TTL сессии (ч)', min: 1, max: 168 },
                  { key: 'sessionAbsoluteTtlHours', label: 'Абсолютный TTL сессии (ч)', min: 4, max: 720 },
                  { key: 'maxConcurrentSessionsPerUser', label: 'Макс. активных устройств', min: 1, max: 20 },
                  { key: 'stepUpTtlMinutes', label: 'Окно Step-Up (мин)', min: 1, max: 60 },
                ] as const
              ).map((field) => (
                <div key={field.key}>
                  <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                    {field.label}
                  </label>
                  <input
                    type="number"
                    min={field.min}
                    max={field.max}
                    value={policy[field.key]}
                    onChange={(e) =>
                      setPolicy((prev) =>
                        prev ? { ...prev, [field.key]: Number(e.target.value) || field.min } : prev,
                      )
                    }
                    className="font-mono-tabular h-9 w-full rounded-xl px-3 text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-surface)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
              ))}
            </div>
          </div>
        </form>
      )}

      {/* TAB 3: ACTIVE SESSIONS */}
      {activeTab === 'sessions' && (
        <div className="restavo-surface overflow-hidden">
          <div
            className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
            style={{ borderBottom: '1px solid var(--restavo-border)' }}
          >
            <div>
              <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Активные серверные сессии ({sessions.length})
              </h3>
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Отзыв сессии мгновенно блокирует API-запросы (401) и разрывает живой SSE-поток заказов.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void loadSessions()}
                disabled={sessionsLoading}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                <RefreshCircleIcon size={15} />
                <span>Обновить</span>
              </button>
              <button
                type="button"
                onClick={() => void handleRevokeOtherSessions()}
                className="h-9 rounded-xl px-3 text-xs font-semibold"
                style={{
                  backgroundColor: 'rgba(220, 38, 38, 0.1)',
                  border: '1px solid rgba(220, 38, 38, 0.25)',
                  color: '#DC2626',
                }}
              >
                Завершить все кроме текущей
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--restavo-border)', color: 'var(--restavo-muted)' }}>
                  <th className="px-4 py-2.5 font-medium">Сотрудник</th>
                  <th className="px-4 py-2.5 font-medium">IP / Устройство</th>
                  <th className="px-4 py-2.5 font-medium">Вход / 2FA</th>
                  <th className="px-4 py-2.5 font-medium">Последняя активность</th>
                  <th className="px-4 py-2.5 font-medium">Истекает</th>
                  <th className="px-4 py-2.5 font-medium text-right">Управление</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                {sessions.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center" style={{ color: 'var(--restavo-muted)' }}>
                      Активных серверных сессий не найдено.
                    </td>
                  </tr>
                ) : (
                  sessions.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-3">
                        <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          {s.userName} {s.isCurrent ? '(текущая)' : ''}
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {s.userEmail} · {s.userRole}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-mono-tabular">{s.ipAddress}</div>
                        <div className="max-w-[220px] truncate text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {s.userAgent}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div>{s.authMethod}</div>
                        <div className="text-[11px]" style={{ color: s.mfaVerified ? '#059669' : 'var(--restavo-muted)' }}>
                          {s.mfaVerified ? '2FA пройдена' : 'без 2FA'}
                          {s.stepUpActive ? ' · Step-Up' : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
                        {formatRuShort(s.lastActiveAt)}
                      </td>
                      <td className="px-4 py-3 font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
                        {formatRuShort(s.idleExpiresAt)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => void handleRevokeSession(s.id)}
                          className="h-8 rounded-lg px-2.5 text-xs font-semibold"
                          style={{
                            backgroundColor: 'var(--restavo-section)',
                            border: '1px solid var(--restavo-border)',
                            color: '#DC2626',
                          }}
                        >
                          Завершить
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: MY 2FA (TOTP) & STEP-UP */}
      {activeTab === 'mfa' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <section className="restavo-surface lg:col-span-7 p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ShieldCheckIcon size={18} style={{ color: 'var(--restavo-accent)' }} />
                <div>
                  <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Двухфакторная защита (RFC 6238 TOTP)
                  </h3>
                  <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Совместима с Google Authenticator, Яндекс Ключ, 1Password и Bitwarden.
                  </p>
                </div>
              </div>
              <span
                className="text-xs font-bold"
                style={{ color: mfaStatus?.enabled ? '#059669' : '#D97706' }}
              >
                {mfaStatus?.enabled ? '2FA включена' : '2FA не подключена'}
              </span>
            </div>

            <div className="restavo-section-bg grid grid-cols-2 gap-3 p-4 text-xs">
              <div>
                <div style={{ color: 'var(--restavo-muted)' }}>Политика для роли {authUser?.role}</div>
                <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  {mfaStatus?.mandatoryForRole ? 'Обязательная 2FA' : 'Рекомендуемая 2FA'}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--restavo-muted)' }}>Неиспользованных резервных кодов</div>
                <div className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  {mfaStatus?.unusedRecoveryCodes ?? 0} из 10
                </div>
              </div>
            </div>

            {recoveryCodesOnce && (
              <div
                className="rounded-xl p-4 space-y-3"
                style={{
                  backgroundColor: 'rgba(16, 185, 129, 0.08)',
                  border: '1px solid rgba(16, 185, 129, 0.3)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold" style={{ color: '#059669' }}>
                    Одноразовые резервные коды (показываются только сейчас — сохраните их!)
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(recoveryCodesOnce.join('\n'), '10 резервных кодов 2FA')}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold"
                    style={{
                      backgroundColor: 'var(--restavo-surface)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  >
                    <CopyIcon size={13} />
                    <span>Копировать все</span>
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {recoveryCodesOnce.map((code) => (
                    <div
                      key={code}
                      className="font-mono-tabular rounded-lg px-2.5 py-1.5 text-center text-xs font-bold"
                      style={{
                        backgroundColor: 'var(--restavo-surface)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    >
                      {code}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {!enrollData ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={mfaBusy}
                  onClick={() => void handleStartMfa()}
                  className="inline-flex h-10 items-center gap-2 rounded-xl px-4 text-xs font-semibold disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--restavo-accent)',
                    color: 'var(--restavo-accent-contrast)',
                  }}
                >
                  <KeyMinimalisticIcon size={15} />
                  <span>{mfaStatus?.enabled ? 'Перевыпустить TOTP и резервные коды' : 'Подключить 2FA (TOTP)'}</span>
                </button>
              </div>
            ) : (
              <form onSubmit={handleConfirmMfa} className="restavo-section-bg space-y-4 p-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-12 items-center">
                  <div className="sm:col-span-5 flex justify-center">
                    <img
                      src={enrollData.qrCodeDataUrl}
                      alt="QR-код для подключения TOTP 2FA"
                      className="h-44 w-44 rounded-xl bg-white p-2"
                    />
                  </div>
                  <div className="sm:col-span-7 space-y-3 text-xs">
                    <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      Шаг 1. Отсканируйте QR-код в приложении-аутентификаторе
                    </div>
                    <div>
                      <div className="mb-1" style={{ color: 'var(--restavo-muted)' }}>
                        Или введите секретный ключ вручную:
                      </div>
                      <div className="flex items-center gap-2">
                        <code
                          className="font-mono-tabular flex-1 break-all rounded-lg px-2.5 py-1.5 text-[11px]"
                          style={{
                            backgroundColor: 'var(--restavo-surface)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        >
                          {enrollData.secret}
                        </code>
                        <button
                          type="button"
                          onClick={() => copyText(enrollData.secret, 'Секрет TOTP')}
                          className="flex h-8 w-8 items-center justify-center rounded-lg"
                          style={{
                            backgroundColor: 'var(--restavo-surface)',
                            border: '1px solid var(--restavo-border)',
                          }}
                        >
                          <CopyIcon size={14} />
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block font-medium" style={{ color: 'var(--restavo-muted)' }}>
                        Шаг 2. Введите 6-значный код из приложения
                      </label>
                      <input
                        type="text"
                        required
                        value={enrollCode}
                        onChange={(e) => setEnrollCode(e.target.value)}
                        placeholder="123456"
                        className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm font-bold tracking-[0.2em] outline-none"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      />
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="submit"
                        disabled={mfaBusy || enrollCode.trim().length < 6}
                        className="h-9 flex-1 rounded-xl text-xs font-semibold disabled:opacity-50"
                        style={{
                          backgroundColor: 'var(--restavo-accent)',
                          color: 'var(--restavo-accent-contrast)',
                        }}
                      >
                        {mfaBusy ? 'Проверка…' : 'Активировать 2FA'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEnrollData(null)}
                        className="h-9 rounded-xl px-3 text-xs font-medium"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-muted)',
                        }}
                      >
                        Отмена
                      </button>
                    </div>
                  </div>
                </div>
              </form>
            )}
          </section>

          <section className="restavo-surface lg:col-span-5 p-5 space-y-4 h-fit">
            <div>
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Подтверждение критичных действий (Step-Up)
              </h3>
              <p className="mt-1 text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Требуется для ротации ключей Secret Vault, сброса чужой 2FA и других чувствительных операций.
              </p>
            </div>

            {mfaStatus?.stepUpActive ? (
              <div
                className="rounded-xl p-3.5 text-xs font-medium"
                style={{
                  backgroundColor: 'rgba(16, 185, 129, 0.08)',
                  border: '1px solid rgba(16, 185, 129, 0.28)',
                  color: '#059669',
                }}
              >
                Step-Up подтверждение активно до {formatRuShort(mfaStatus.stepUpExpiresAt)}.
              </div>
            ) : (
              <form onSubmit={handleStepUpSubmit} className="space-y-3">
                {mfaStatus?.enabled ? (
                  <div>
                    <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                      6-значный код TOTP
                    </label>
                    <input
                      type="text"
                      required
                      value={stepUpCode}
                      onChange={(e) => setStepUpCode(e.target.value)}
                      placeholder="123456"
                      className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  </div>
                ) : (
                  <div>
                    <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                      Текущий пароль
                    </label>
                    <input
                      type="password"
                      required
                      value={stepUpPassword}
                      onChange={(e) => setStepUpPassword(e.target.value)}
                      placeholder="••••••••"
                      className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={stepUpBusy}
                  className="h-10 w-full rounded-xl text-xs font-semibold disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--restavo-accent)',
                    color: 'var(--restavo-accent-contrast)',
                  }}
                >
                  {stepUpBusy ? 'Проверка…' : 'Активировать Step-Up'}
                </button>
              </form>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
