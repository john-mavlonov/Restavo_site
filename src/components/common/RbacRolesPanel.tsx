import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiV1 } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import type {
  PermissionDefinition,
  PermissionKey,
  PermissionSimulationResult,
  RbacCatalogPayload,
  RbacRoleRecord,
} from '../../types/domain';
import { AddCircleIcon, RefreshCircleIcon, ShieldCheckIcon } from '../icons/SolarIcons';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';
import { ThemedSelect } from '../ui/ThemedSelect';

const MODULE_LABELS: Record<string, string> = {
  orders: 'Заказы',
  finance: 'Финансы и аналитика',
  catalog: 'Каталог и меню',
  branches: 'Филиалы и доставка',
  crm: 'Клиенты и бонусы',
  marketing: 'Маркетинг и витрина',
  team: 'Команда и RBAC',
  system: 'Интеграции и платформа',
};

const REASON_LABELS: Record<PermissionSimulationResult['reasonCode'], string> = {
  ALLOWED: 'Доступ разрешён',
  DENIED_BY_OVERRIDE: 'Запрещено исключением DENY',
  MISSING_PERMISSION: 'Нет требуемого права',
  BRANCH_SCOPE_DENIED: 'Блокировка Branch Scope',
  APPROVAL_REQUIRED: 'Превышен финансовый лимит',
  USER_INACTIVE: 'Аккаунт неактивен',
};

function formatDateRu(iso: string | null | undefined): string {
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

export function RbacRolesPanel() {
  const { branches, notifySuccess, notifyInfo } = usePlatform();

  const [catalog, setCatalog] = useState<RbacCatalogPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [subSection, setSubSection] = useState<'roles' | 'assignments' | 'simulator'>('roles');

  // Role Editor state
  const [selectedRoleId, setSelectedRoleId] = useState<string | 'new'>('');
  const [roleName, setRoleName] = useState('');
  const [roleDescription, setRoleDescription] = useState('');
  const [roleBranchScoped, setRoleBranchScoped] = useState(true);
  const [rolePermissions, setRolePermissions] = useState<PermissionKey[]>([]);
  const [maxRefundLimit, setMaxRefundLimit] = useState<string>('0');
  const [maxBonusLimit, setMaxBonusLimit] = useState<string>('0');
  const [roleSaving, setRoleSaving] = useState(false);

  // User assignment & override state
  const [selectedUserId, setSelectedUserId] = useState('');
  const [userRoleDraft, setUserRoleDraft] = useState<string[]>([]);
  const [assignSaving, setAssignSaving] = useState(false);
  const [overridePerm, setOverridePerm] = useState<PermissionKey>('orders.refund');
  const [overrideEffect, setOverrideEffect] = useState<'allow' | 'deny'>('deny');
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideSaving, setOverrideSaving] = useState(false);

  // Simulator state
  const [simUserId, setSimUserId] = useState('');
  const [simPermission, setSimPermission] = useState<PermissionKey>('orders.read');
  const [simBranchId, setSimBranchId] = useState<string>('');
  const [simAmount, setSimAmount] = useState<string>('');
  const [simBusy, setSimBusy] = useState(false);
  const [simResult, setSimResult] = useState<PermissionSimulationResult | null>(null);

  const hydrateRoleForm = useCallback((role: RbacRoleRecord | null) => {
    if (!role) {
      setRoleName('');
      setRoleDescription('');
      setRoleBranchScoped(true);
      setRolePermissions(['orders.read', 'catalog.read']);
      setMaxRefundLimit('1500');
      setMaxBonusLimit('500');
      return;
    }
    setRoleName(role.name);
    setRoleDescription(role.description);
    setRoleBranchScoped(role.branchScoped);
    setRolePermissions([...role.permissions]);
    setMaxRefundLimit(String(role.limits.maxRefundWithoutApproval));
    setMaxBonusLimit(String(role.limits.maxBonusAdjustWithoutApproval));
  }, []);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiV1.getRbacCatalog();
      setCatalog(data);
      if (data.roles.length > 0 && !selectedRoleId) {
        const first = data.roles[0];
        setSelectedRoleId(first.id);
        hydrateRoleForm(first);
      }
      if (data.users.length > 0) {
        if (!selectedUserId) {
          setSelectedUserId(data.users[0].userId);
          setUserRoleDraft(data.users[0].assignedRoleIds);
        }
        if (!simUserId) {
          setSimUserId(data.users[0].userId);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить матрицу ролей и прав.');
    } finally {
      setLoading(false);
    }
  }, [hydrateRoleForm, selectedRoleId, selectedUserId, simUserId]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const selectedRole = useMemo(() => {
    if (!catalog || selectedRoleId === 'new') return null;
    return catalog.roles.find((r) => r.id === selectedRoleId) ?? null;
  }, [catalog, selectedRoleId]);

  const selectedUserSummary = useMemo(() => {
    if (!catalog || !selectedUserId) return null;
    return catalog.users.find((u) => u.userId === selectedUserId) ?? null;
  }, [catalog, selectedUserId]);

  const groupedPermissions = useMemo(() => {
    if (!catalog) return [] as [string, PermissionDefinition[]][];
    const groups = new Map<string, PermissionDefinition[]>();
    for (const perm of catalog.permissions) {
      const existing = groups.get(perm.module) ?? [];
      existing.push(perm);
      groups.set(perm.module, existing);
    }
    return Array.from(groups.entries());
  }, [catalog]);

  const handleSelectRole = (id: string | 'new') => {
    setSelectedRoleId(id);
    if (id === 'new') {
      hydrateRoleForm(null);
    } else {
      const found = catalog?.roles.find((r) => r.id === id) ?? null;
      hydrateRoleForm(found);
    }
  };

  const handleTogglePerm = (key: PermissionKey, checked: boolean) => {
    setRolePermissions((prev) =>
      checked ? Array.from(new Set([...prev, key])) : prev.filter((item) => item !== key),
    );
  };

  const handleSaveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleName.trim()) return;
    setRoleSaving(true);
    setError(null);
    try {
      const limits = {
        maxRefundWithoutApproval: Math.max(0, Number(maxRefundLimit) || 0),
        maxBonusAdjustWithoutApproval: Math.max(0, Number(maxBonusLimit) || 0),
      };
      if (selectedRoleId === 'new') {
        const res = await apiV1.createRbacRole({
          name: roleName.trim(),
          description: roleDescription.trim(),
          branchScoped: roleBranchScoped,
          permissions: rolePermissions,
          limits,
        });
        setCatalog(res.catalog);
        setSelectedRoleId(res.role.id);
        hydrateRoleForm(res.role);
        notifySuccess('Роль создана', `«${res.role.name}» добавлена в матрицу RBAC`);
      } else if (selectedRole) {
        const res = await apiV1.updateRbacRole(selectedRole.id, {
          name: roleName.trim(),
          description: roleDescription.trim(),
          branchScoped: roleBranchScoped,
          permissions: rolePermissions,
          limits,
        });
        setCatalog(res.catalog);
        hydrateRoleForm(res.role);
        notifySuccess('Роль обновлена', `Права роли «${res.role.name}» сохранены`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить роль.');
    } finally {
      setRoleSaving(false);
    }
  };

  const handleDeleteRole = async () => {
    if (!selectedRole || selectedRole.isSystem) return;
    setRoleSaving(true);
    setError(null);
    try {
      const res = await apiV1.deleteRbacRole(selectedRole.id);
      setCatalog(res.catalog);
      const next = res.catalog.roles[0] ?? null;
      setSelectedRoleId(next ? next.id : 'new');
      hydrateRoleForm(next);
      notifySuccess('Роль удалена', `Роль «${selectedRole.name}» удалена`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось удалить роль.');
    } finally {
      setRoleSaving(false);
    }
  };

  const handleSelectUser = (userId: string) => {
    setSelectedUserId(userId);
    const summary = catalog?.users.find((u) => u.userId === userId);
    setUserRoleDraft(summary ? [...summary.assignedRoleIds] : []);
  };

  const handleSaveUserRoles = async () => {
    if (!selectedUserId) return;
    setAssignSaving(true);
    setError(null);
    try {
      const res = await apiV1.assignUserRbacRoles(selectedUserId, userRoleDraft);
      setCatalog(res.catalog);
      notifySuccess(
        'Роли сотрудника обновлены',
        res.revokedStreams > 0
          ? `SSE-потоки переподключены (${res.revokedStreams})`
          : 'Права вступили в силу немедленно',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить роли сотрудника.');
    } finally {
      setAssignSaving(false);
    }
  };

  const handleAddOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUserId) return;
    setOverrideSaving(true);
    setError(null);
    try {
      const res = await apiV1.addUserPermissionOverride(selectedUserId, {
        permissionKey: overridePerm,
        effect: overrideEffect,
        reason: overrideReason.trim(),
      });
      setCatalog(res.catalog);
      setOverrideReason('');
      notifySuccess(
        'Исключение добавлено',
        `${overrideEffect === 'deny' ? 'DENY' : 'ALLOW'} ${overridePerm}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось добавить исключение.');
    } finally {
      setOverrideSaving(false);
    }
  };

  const handleDeleteOverride = async (overrideId: string) => {
    setError(null);
    try {
      const res = await apiV1.deleteUserPermissionOverride(overrideId);
      setCatalog(res.catalog);
      notifyInfo('Исключение удалено', 'Эффективные права пересчитаны');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось удалить исключение.');
    }
  };

  const handleSimulate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!simUserId) return;
    setSimBusy(true);
    setError(null);
    try {
      const amountVal = simAmount.trim() !== '' ? Number(simAmount) : null;
      const res = await apiV1.simulatePermission({
        userId: simUserId,
        permissionKey: simPermission,
        branchId: simBranchId || null,
        amount: amountVal !== null && Number.isFinite(amountVal) ? amountVal : null,
      });
      setSimResult(res.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка симуляции прав.');
    } finally {
      setSimBusy(false);
    }
  };

  if (loading && !catalog) {
    return (
      <div className="restavo-surface p-6 text-sm" style={{ color: 'var(--restavo-muted)' }}>
        Загрузка матрицы ролей и прав RBAC…
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex flex-wrap gap-1 rounded-xl p-1"
          style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
        >
          {(
            [
              { id: 'roles', label: `Матрица ролей (${catalog?.roles.length ?? 0})` },
              { id: 'assignments', label: 'Назначения и Allow/Deny' },
              { id: 'simulator', label: 'Симулятор прав' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubSection(item.id)}
              className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
              style={{
                backgroundColor: subSection === item.id ? 'var(--restavo-surface)' : 'transparent',
                color: subSection === item.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
              }}
            >
              {item.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => void loadCatalog()}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors"
          style={{
            backgroundColor: 'var(--restavo-section)',
            border: '1px solid var(--restavo-border)',
            color: 'var(--restavo-heading)',
          }}
        >
          <RefreshCircleIcon className="h-4 w-4" />
          Обновить
        </button>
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

      {/* SUB-SECTION 1: ROLES CONSTRUCTOR & PERMISSION MATRIX */}
      {subSection === 'roles' && catalog && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="restavo-surface lg:col-span-4 p-4 space-y-3 h-fit">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Системные и кастомные роли
              </h3>
              <button
                type="button"
                onClick={() => handleSelectRole('new')}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--restavo-accent)',
                  color: 'var(--restavo-accent-contrast)',
                }}
              >
                <AddCircleIcon className="h-3.5 w-3.5" />
                Новая роль
              </button>
            </div>

            <div className="space-y-1.5">
              {catalog.roles.map((role) => {
                const isSelected = selectedRoleId === role.id;
                return (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => handleSelectRole(role.id)}
                    className="w-full rounded-xl p-3 text-left transition-colors"
                    style={{
                      backgroundColor: isSelected ? 'var(--restavo-section)' : 'transparent',
                      border: `1px solid ${isSelected ? 'var(--restavo-accent)' : 'var(--restavo-border)'}`,
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {role.name}
                      </span>
                      <span
                        className="font-mono-tabular text-[11px]"
                        style={{ color: 'var(--restavo-muted)' }}
                      >
                        {role.permissions.length} прав
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      <span>{role.isSystem ? 'Системная' : 'Кастомная'}</span>
                      <span>{role.branchScoped ? 'Филиал-скоуп' : 'Все филиалы'}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <form onSubmit={handleSaveRole} className="restavo-surface lg:col-span-8 p-5 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  {selectedRoleId === 'new'
                    ? 'Создание кастомной роли'
                    : `Настройка роли: ${selectedRole?.name ?? ''}`}
                </h3>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Изменения матрицы применяются на сервере в реальном времени для всех сотрудников с этой ролью.
                </p>
              </div>
              {selectedRole && !selectedRole.isSystem && (
                <button
                  type="button"
                  onClick={() => void handleDeleteRole()}
                  disabled={roleSaving}
                  className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors"
                  style={{
                    backgroundColor: 'rgba(220, 38, 38, 0.1)',
                    border: '1px solid rgba(220, 38, 38, 0.25)',
                    color: '#DC2626',
                  }}
                >
                  Удалить роль
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                  Название роли
                </label>
                <input
                  type="text"
                  required
                  value={roleName}
                  onChange={(e) => setRoleName(e.target.value)}
                  placeholder="Например: Старший кассир"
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
                  Описание
                </label>
                <input
                  type="text"
                  value={roleDescription}
                  onChange={(e) => setRoleDescription(e.target.value)}
                  placeholder="Краткое описание зоны ответственности"
                  className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div
                className="flex items-center rounded-xl px-3 py-2.5"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
              >
                <ThemedCheckbox
                  size="sm"
                  checked={roleBranchScoped}
                  onChange={(checked) => setRoleBranchScoped(checked)}
                  label="Изоляция по филиалам (Branch Scope)"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                  Лимит возврата без согласования (₽)
                </label>
                <input
                  type="number"
                  min={0}
                  value={maxRefundLimit}
                  onChange={(e) => setMaxRefundLimit(e.target.value)}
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
                  Лимит бонусов без согласования (₽)
                </label>
                <input
                  type="number"
                  min={0}
                  value={maxBonusLimit}
                  onChange={(e) => setMaxBonusLimit(e.target.value)}
                  className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--restavo-muted)' }}>
                  Матрица разрешений ({rolePermissions.length} из {catalog.permissions.length})
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setRolePermissions(catalog.permissions.map((p) => p.key))}
                    className="text-xs font-medium underline"
                    style={{ color: 'var(--restavo-heading)' }}
                  >
                    Выбрать все
                  </button>
                  <button
                    type="button"
                    onClick={() => setRolePermissions([])}
                    className="text-xs font-medium underline"
                    style={{ color: 'var(--restavo-muted)' }}
                  >
                    Сбросить
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {groupedPermissions.map(([moduleKey, perms]) => (
                  <div
                    key={moduleKey}
                    className="rounded-xl p-3.5 space-y-2.5"
                    style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                  >
                    <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      {MODULE_LABELS[moduleKey] ?? moduleKey}
                    </div>
                    <div className="space-y-2">
                      {perms.map((perm) => (
                        <div key={perm.key} className="space-y-0.5">
                          <ThemedCheckbox
                            size="sm"
                            checked={rolePermissions.includes(perm.key)}
                            onChange={(checked) => handleTogglePerm(perm.key, checked)}
                            label={perm.label}
                          />
                          <div className="pl-6 font-mono text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            {perm.key}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={roleSaving}
                className="h-10 rounded-xl px-5 text-xs font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-accent)',
                  color: 'var(--restavo-accent-contrast)',
                }}
              >
                {roleSaving ? 'Сохранение…' : selectedRoleId === 'new' ? 'Создать роль' : 'Сохранить изменения'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SUB-SECTION 2: USER ROLE ASSIGNMENTS & ALLOW/DENY OVERRIDES */}
      {subSection === 'assignments' && catalog && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="restavo-surface lg:col-span-4 p-4 space-y-2 h-fit">
            <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Сотрудники ({catalog.users.length})
            </h3>
            <div className="space-y-1.5">
              {catalog.users.map((u) => {
                const isSelected = u.userId === selectedUserId;
                return (
                  <button
                    key={u.userId}
                    type="button"
                    onClick={() => handleSelectUser(u.userId)}
                    className="w-full rounded-xl p-3 text-left transition-colors"
                    style={{
                      backgroundColor: isSelected ? 'var(--restavo-section)' : 'transparent',
                      border: `1px solid ${isSelected ? 'var(--restavo-accent)' : 'var(--restavo-border)'}`,
                    }}
                  >
                    <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      {u.name}
                    </div>
                    <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      {u.email}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      <span className="font-mono-tabular">Прав: {u.effectivePermissions.length}</span>
                      <span>
                        {u.overrides.length > 0 ? `Исключений: ${u.overrides.length}` : u.branchScoped ? 'Филиал-скоуп' : 'Все филиалы'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-8 space-y-5">
            {selectedUserSummary && (
              <>
                <section className="restavo-surface p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        Назначенные роли — {selectedUserSummary.name}
                      </h3>
                      <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                        Сотруднику можно назначить несколько ролей одновременно; итоговые права объединяются с учётом Branch Scope.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleSaveUserRoles()}
                      disabled={assignSaving}
                      className="h-9 rounded-xl px-4 text-xs font-semibold disabled:opacity-50"
                      style={{
                        backgroundColor: 'var(--restavo-accent)',
                        color: 'var(--restavo-accent-contrast)',
                      }}
                    >
                      {assignSaving ? 'Сохранение…' : 'Сохранить роли'}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {catalog.roles.map((role) => (
                      <div
                        key={role.id}
                        className="rounded-xl p-3"
                        style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                      >
                        <ThemedCheckbox
                          size="sm"
                          checked={userRoleDraft.includes(role.id)}
                          onChange={(checked) =>
                            setUserRoleDraft((prev) =>
                              checked ? Array.from(new Set([...prev, role.id])) : prev.filter((id) => id !== role.id),
                            )
                          }
                          label={role.name}
                        />
                        <div className="mt-1 pl-6 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {role.permissions.length} прав • {role.branchScoped ? 'Филиал-скоуп' : 'Все филиалы'}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="restavo-surface p-5 space-y-4">
                  <div>
                    <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      Индивидуальные исключения (Allow / Deny)
                    </h3>
                    <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      Явное правило DENY всегда перекрывает разрешение из любой назначенной роли.
                    </p>
                  </div>

                  <form onSubmit={handleAddOverride} className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                    <div className="sm:col-span-5">
                      <ThemedSelect
                        value={overridePerm}
                        onChange={(val) => setOverridePerm(val as PermissionKey)}
                        options={catalog.permissions.map((p) => ({
                          value: p.key,
                          label: `${p.label} (${p.key})`,
                        }))}
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <ThemedSelect
                        value={overrideEffect}
                        onChange={(val) => setOverrideEffect(val as 'allow' | 'deny')}
                        options={[
                          { value: 'deny', label: 'Запретить (DENY)' },
                          { value: 'allow', label: 'Разрешить (ALLOW)' },
                        ]}
                      />
                    </div>
                    <div className="sm:col-span-4 flex gap-2">
                      <input
                        type="text"
                        value={overrideReason}
                        onChange={(e) => setOverrideReason(e.target.value)}
                        placeholder="Причина"
                        className="h-10 min-w-0 flex-1 rounded-xl px-3 text-xs outline-none"
                        style={{
                          backgroundColor: 'var(--restavo-section)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      />
                      <button
                        type="submit"
                        disabled={overrideSaving}
                        className="h-10 rounded-xl px-3.5 text-xs font-semibold shrink-0 disabled:opacity-50"
                        style={{
                          backgroundColor: 'var(--restavo-accent)',
                          color: 'var(--restavo-accent-contrast)',
                        }}
                      >
                        Добавить
                      </button>
                    </div>
                  </form>

                  {selectedUserSummary.overrides.length === 0 ? (
                    <div className="rounded-xl p-4 text-xs" style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                      У сотрудника нет индивидуальных исключений — действуют только права назначенных ролей.
                    </div>
                  ) : (
                    <div className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                      {selectedUserSummary.overrides.map((ov) => (
                        <div key={ov.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span
                                className="font-mono font-semibold"
                                style={{ color: ov.effect === 'deny' ? '#DC2626' : '#059669' }}
                              >
                                {ov.effect.toUpperCase()}
                              </span>
                              <span className="font-mono" style={{ color: 'var(--restavo-heading)' }}>
                                {ov.permissionKey}
                              </span>
                            </div>
                            <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                              {ov.reason || 'Без комментария'} • {ov.createdBy} • {formatDateRu(ov.createdAt)}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleDeleteOverride(ov.id)}
                            className="rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                            style={{
                              backgroundColor: 'var(--restavo-section)',
                              border: '1px solid var(--restavo-border)',
                              color: 'var(--restavo-heading)',
                            }}
                          >
                            Удалить
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        </div>
      )}

      {/* SUB-SECTION 3: PERMISSION SIMULATOR & APPROVAL REQUESTS */}
      {subSection === 'simulator' && catalog && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <form onSubmit={handleSimulate} className="restavo-surface lg:col-span-5 p-5 space-y-4 h-fit">
            <div className="flex items-center gap-2">
              <ShieldCheckIcon className="h-5 w-5" style={{ color: 'var(--restavo-accent)' }} />
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Симулятор прав доступа
              </h3>
            </div>
            <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Проверьте, сможет ли конкретный сотрудник выполнить действие в выбранном филиале и на указанную сумму.
            </p>

            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Сотрудник
              </label>
              <ThemedSelect
                value={simUserId}
                onChange={setSimUserId}
                options={catalog.users.map((u) => ({
                  value: u.userId,
                  label: `${u.name} (${u.email})`,
                }))}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Проверяемое действие
              </label>
              <ThemedSelect
                value={simPermission}
                onChange={(val) => setSimPermission(val as PermissionKey)}
                options={catalog.permissions.map((p) => ({
                  value: p.key,
                  label: `${p.label} — ${p.key}`,
                }))}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                  Филиал (опционально)
                </label>
                <ThemedSelect
                  value={simBranchId}
                  onChange={setSimBranchId}
                  options={[
                    { value: '', label: 'Без привязки к филиалу' },
                    ...branches.map((b) => ({ value: b.id, label: b.name })),
                  ]}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                  Сумма операции, ₽
                </label>
                <input
                  type="number"
                  min={0}
                  value={simAmount}
                  onChange={(e) => setSimAmount(e.target.value)}
                  placeholder="Напр. 3000"
                  className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={simBusy || !simUserId}
              className="h-10 w-full rounded-xl text-xs font-semibold disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              {simBusy ? 'Проверка…' : 'Запустить симуляцию'}
            </button>
          </form>

          <div className="lg:col-span-7 space-y-5">
            <section className="restavo-surface p-5 space-y-4">
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Вердикт движка RBAC
              </h3>

              {!simResult ? (
                <div className="rounded-xl p-4 text-xs" style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                  Выберите параметры слева и нажмите «Запустить симуляцию», чтобы получить подробное объяснение решения.
                </div>
              ) : (
                <div className="space-y-4">
                  <div
                    className="rounded-xl p-4 space-y-1.5"
                    style={{
                      backgroundColor: simResult.allowed
                        ? 'rgba(16, 185, 129, 0.09)'
                        : 'rgba(220, 38, 38, 0.09)',
                      border: `1px solid ${simResult.allowed ? 'rgba(16, 185, 129, 0.28)' : 'rgba(220, 38, 38, 0.28)'}`,
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className="text-sm font-bold"
                        style={{ color: simResult.allowed ? '#059669' : '#DC2626' }}
                      >
                        {REASON_LABELS[simResult.reasonCode]}
                      </span>
                      <span className="font-mono text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        {simResult.reasonCode}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed" style={{ color: 'var(--restavo-heading)' }}>
                      {simResult.explanation}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                    <div className="rounded-xl p-3" style={{ backgroundColor: 'var(--restavo-section)' }}>
                      <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>Совпавшие роли</div>
                      <div className="mt-1 font-medium" style={{ color: 'var(--restavo-heading)' }}>
                        {simResult.matchedRoles.length > 0 ? simResult.matchedRoles.join(', ') : 'Нет'}
                      </div>
                    </div>
                    <div className="rounded-xl p-3" style={{ backgroundColor: 'var(--restavo-section)' }}>
                      <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>Branch Scope</div>
                      <div className="mt-1 font-medium" style={{ color: 'var(--restavo-heading)' }}>
                        {simResult.branchScoped
                          ? `Ограничен: ${simResult.allowedBranchIds.join(', ') || 'нет'}`
                          : 'Все филиалы'}
                      </div>
                    </div>
                    <div className="rounded-xl p-3" style={{ backgroundColor: 'var(--restavo-section)' }}>
                      <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>Лимит возврата</div>
                      <div className="mt-1 font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {simResult.effectiveLimits.maxRefundWithoutApproval.toLocaleString('ru-RU')} ₽
                      </div>
                    </div>
                    <div className="rounded-xl p-3" style={{ backgroundColor: 'var(--restavo-section)' }}>
                      <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>Лимит бонусов</div>
                      <div className="mt-1 font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {simResult.effectiveLimits.maxBonusAdjustWithoutApproval.toLocaleString('ru-RU')} ₽
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </section>

            {catalog.approvalRequests.length > 0 && (
              <section className="restavo-surface p-5 space-y-3">
                <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Заявки на согласование лимитов ({catalog.approvalRequests.length})
                </h3>
                <div className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                  {catalog.approvalRequests.map((req) => (
                    <div key={req.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                      <div>
                        <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          {catalog.users.find((u) => u.userId === req.userId)?.name ?? req.userId} • {req.actionKey} ({req.amount.toLocaleString('ru-RU')} ₽)
                        </div>
                        <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {req.resourceType}:{req.resourceId} • {formatDateRu(req.createdAt)}
                        </div>
                      </div>
                      <span className="font-mono text-[11px] font-semibold" style={{ color: 'var(--restavo-accent)' }}>
                        {req.status}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
