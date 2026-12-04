import React, { useState } from 'react';
import { AddCircleIcon } from '../icons/SolarIcons';
import { usePlatform } from '../../context/PlatformContext';
import type { UserRole } from '../../types/domain';
import { AuditLogPanel } from '../common/AuditLogPanel';
import { ThemedSelect } from '../ui/ThemedSelect';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';

export function TeamView() {
  const { team, branches, createTeamUser, toggleTeamUserActive } = usePlatform();
  const [activeTab, setActiveTab] = useState<'members' | 'audit'>('members');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('BRANCH_MANAGER');
  const [assignedBranches, setAssignedBranches] = useState<string[]>([branches[0]?.id ?? 'br-nevsky']);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const addOperator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim() || password.length < 8) return;
    setError(null);
    setSubmitting(true);
    try {
      await createTeamUser({
        name: name.trim(),
        email: email.trim(),
        password,
        role: newRole,
        branchIds: newRole === 'BRANCH_MANAGER' ? (assignedBranches.length > 0 ? assignedBranches : [branches[0]?.id ?? 'br-nevsky']) : [],
      });
      setName('');
      setEmail('');
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось создать сотрудника');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Команда и права доступа
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Учётные записи сотрудников с проверкой прав на сервере и живой журнал всех изменений
          </p>
        </div>

        <div
          className="inline-flex rounded-xl p-1"
          style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
        >
          <button
            type="button"
            onClick={() => setActiveTab('members')}
            className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
            style={{
              backgroundColor: activeTab === 'members' ? 'var(--restavo-surface)' : 'transparent',
              color: activeTab === 'members' ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
            }}
          >
            Сотрудники ({team.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('audit')}
            className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
            style={{
              backgroundColor: activeTab === 'audit' ? 'var(--restavo-surface)' : 'transparent',
              color: activeTab === 'audit' ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
            }}
          >
            Журнал действий
          </button>
        </div>
      </div>

      {activeTab === 'audit' ? (
        <AuditLogPanel />
      ) : (
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <form onSubmit={addOperator} className="restavo-surface lg:col-span-4 p-5 space-y-4 h-fit">
          <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Новый сотрудник
          </h3>
          {error && (
            <div
              role="alert"
              className="rounded-xl px-3 py-2 text-xs font-medium"
              style={{ backgroundColor: 'rgba(220,38,38,0.1)', color: '#DC2626' }}
            >
              {error}
            </div>
          )}
          <div>
            <label htmlFor="tm-name" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Имя и фамилия
            </label>
            <input
              id="tm-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Например: Светлана Орлова"
              className="h-9 w-full rounded-xl px-3 text-xs outline-none"
              style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
            />
          </div>
          <div>
            <label htmlFor="tm-email" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Логин / Email
            </label>
            <input
              id="tm-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="svetlana@kurorice.ru"
              className="h-9 w-full rounded-xl px-3 text-xs outline-none"
              style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
            />
          </div>
          <div>
            <label htmlFor="tm-pass" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Пароль для входа (минимум 8 символов)
            </label>
            <input
              id="tm-pass"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="h-9 w-full rounded-xl px-3 text-xs outline-none"
              style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
            />
          </div>
          <ThemedSelect
            id="tm-role"
            label="Роль в системе"
            size="xs"
            value={newRole}
            onChange={(val) => val && setNewRole(val as UserRole)}
            data={[
              { value: 'BRANCH_MANAGER', label: 'Оператор филиала (BRANCH_MANAGER)' },
              { value: 'OWNER', label: 'Владелец / Управляющий сетью (OWNER)' },
            ]}
            allowDeselect={false}
          />

          {newRole === 'BRANCH_MANAGER' && (
            <div className="space-y-1.5">
              <div className="text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Доступные филиалы (изоляция на сервере)
              </div>
              {branches.map((b) => {
                const checked = assignedBranches.includes(b.id);
                return (
                  <div
                    key={b.id}
                    className="flex items-center justify-between rounded-xl px-3 py-2 text-xs"
                    style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                  >
                    <ThemedCheckbox
                      checked={checked}
                      label={b.name}
                      onChange={(next) =>
                        setAssignedBranches((prev) =>
                          next ? [...prev, b.id] : prev.filter((id) => id !== b.id),
                        )
                      }
                    />
                  </div>
                );
              })}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl text-xs font-semibold disabled:opacity-50"
            style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
          >
            <AddCircleIcon size={16} />
            <span>{submitting ? 'Сохранение…' : 'Создать учётную запись'}</span>
          </button>
        </form>

        <section className="restavo-surface lg:col-span-8 divide-y">
          {team.length === 0 ? (
            <div className="p-8 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Пока нет добавленных сотрудников в базе данных. Создайте оператора филиала или управляющего слева.
            </div>
          ) : (
            team.map((member) => (
              <div key={member.id} className="flex flex-wrap items-center justify-between gap-4 p-4 text-xs">
                <div>
                  <div className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    {member.name}
                  </div>
                  <div className="mt-0.5" style={{ color: 'var(--restavo-muted)' }}>
                    {member.email} ·{' '}
                    {member.role === 'SUPER_ADMIN'
                      ? 'Супер-админ'
                      : member.role === 'OWNER'
                        ? 'Владелец'
                        : 'Оператор филиала'}
                    {member.role === 'BRANCH_MANAGER' && member.branchIds.length > 0
                      ? ` · ${member.branchIds.map((id) => branches.find((b) => b.id === id)?.name ?? id).join(', ')}`
                      : ' · Все филиалы'}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-semibold" style={{ color: member.active ? '#059669' : '#DC2626' }}>
                    {member.active ? 'Активен' : 'Заблокирован'}
                  </span>
                  {member.role !== 'SUPER_ADMIN' && (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={member.active}
                      aria-label={`Статус доступа ${member.name}`}
                      onClick={() => {
                        void toggleTeamUserActive(member.id, !member.active);
                      }}
                      className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors"
                      style={{
                        backgroundColor: member.active ? 'var(--restavo-accent)' : 'var(--restavo-border)',
                      }}
                    >
                      <span
                        className="inline-block h-5 w-5 rounded-full bg-white shadow transition-transform"
                        style={{
                          transform: member.active ? 'translateX(20px)' : 'translateX(0px)',
                        }}
                      />
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </section>
      </div>
      )}
    </div>
  );
}
