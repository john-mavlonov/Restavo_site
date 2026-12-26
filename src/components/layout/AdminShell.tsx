import React, { useMemo, useState } from 'react';
import {
  Bag4Icon,
  BoltCircleIcon,
  CalendarIcon,
  Chart2Icon,
  ClipboardListIcon,
  EyeClosedIcon,
  EyeIcon,
  Home2Icon,
  MoonIcon,
  Palette2Icon,
  PlugCircleIcon,
  Server2Icon,
  SettingsMinimalisticIcon,
  ShieldCheckIcon,
  Shop2Icon,
  Sun2Icon,
} from '../icons/SolarIcons';
import { AppIcon } from '../icons/AppIcon';
import { IconScope } from '../../context/IconContext';
import { usePlatform } from '../../context/PlatformContext';
import type { NavSectionId, UserRole } from '../../types/domain';
import { filterOrdersForRole, getAccessibleBranchesForRole } from '../../utils/commerceEngine';
import { ThemedSelect } from '../ui/ThemedSelect';
import { NotificationsPopoverButton } from './NotificationsPopoverButton';
import { ACTIVE_UPDATE_EVENT, clearActiveUpdate, readActiveUpdate } from '../../utils/activeUpdateState';
import { apiV1 } from '../../api/client';

interface SubTabDef {
  id: NavSectionId;
  label: string;
  roles: UserRole[];
  anyPermission?: string[];
}

interface TopNavDef {
  key: string;
  label: string;
  defaultSection: NavSectionId;
  sections: SubTabDef[];
  icon: React.ComponentType<{ size?: number | string; className?: string }>;
  roles: UserRole[];
  anyPermission?: string[];
  badge?: number;
  saOnly?: boolean;
  saSectionStart?: boolean;
}

const SECTION_META: Record<NavSectionId, { group: string; title: string }> = {
  dashboard: { group: 'Обзор', title: 'Сводка смены' },
  orders: { group: 'Заказы', title: 'Доска заказов, KDS и курьер' },
  reservations: { group: 'Бронирование столиков', title: 'Бронирования, посадка и настройки' },
  products: { group: 'Меню', title: 'Товары и стоп-лист' },
  categories: { group: 'Меню', title: 'Категории и расписание' },
  modifiers: { group: 'Меню', title: 'Конструктор модификаторов' },
  collections: { group: 'Меню', title: 'Подборки блюд' },
  recommendations: { group: 'Меню', title: 'Рекомендации и сортировка' },
  catalog_io: { group: 'Меню', title: 'Импорт / Экспорт и YML' },
  marketing: { group: 'Маркетинг', title: 'Акции, бонусы и гости' },
  analytics: { group: 'Аналитика', title: 'Выручка, ABC и отчёты' },
  design: { group: 'Дизайн сайта', title: 'Темы, стили и иконки' },
  icons: { group: 'Дизайн сайта', title: 'Иконки и библиотеки' },
  branches: { group: 'Филиалы и сайт', title: 'Филиалы, график и зоны' },
  brand_site: { group: 'Филиалы и сайт', title: 'Бренд, контакты и главный экран' },
  pages: { group: 'Филиалы и сайт', title: 'Страницы, медиа и отзывы' },
  team: { group: 'Управление', title: 'Команда и журнал действий' },
  settings: { group: 'Управление', title: 'Настройки и бэкапы' },
  integrations: { group: 'Система', title: 'Интеграции и API-ключи' },
  superadmin: { group: 'Система', title: 'Системное управление' },
};

const ROLE_LABELS: Record<UserRole, string> = {
  SUPER_ADMIN: 'Супер-админ',
  OWNER: 'Владелец',
  BRANCH_MANAGER: 'Оператор',
};

export function AdminShell({ children }: { children: React.ReactNode }) {
  const {
    activeSection,
    setActiveSection,
    role,
    setRole,
    effectiveRole,
    currentManagerBranchIds,
    selectedBranchId,
    setSelectedBranchId,
    branches,
    orders,
    brandSettings,
    adminTheme,
    toggleAdminThemeMode,
    setQuickSearchOpen,
    authUser,
    logout,
    navigateToRoute,
  } = usePlatform();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [activeUpdateTag, setActiveUpdateTag] = useState<string | null>(() => readActiveUpdate()?.targetTag ?? null);

  React.useEffect(() => {
    const sync = () => setActiveUpdateTag(readActiveUpdate()?.targetTag ?? null);
    window.addEventListener(ACTIVE_UPDATE_EVENT, sync);
    return () => window.removeEventListener(ACTIVE_UPDATE_EVENT, sync);
  }, []);

  // Background poll when update is running while admin is on another tab/section
  React.useEffect(() => {
    if (!activeUpdateTag || effectiveRole !== 'SUPER_ADMIN') return;
    let alive = true;
    const check = async () => {
      try {
        const prog = await apiV1.getUpdateProgress();
        if (!alive) return;
        if (prog.status === 'success' || prog.status === 'failed') {
          clearActiveUpdate();
          setActiveUpdateTag(null);
        } else if (prog.status === 'idle') {
          const stored = readActiveUpdate();
          if (!stored || Date.now() - stored.startedAt > 15_000) {
            clearActiveUpdate();
            setActiveUpdateTag(null);
          }
        }
      } catch {
        // Container may be restarting — retry next tick
      }
    };
    const timer = window.setInterval(() => void check(), 4000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [activeUpdateTag, effectiveRole]);

  const accessibleBranches = useMemo(
    () => getAccessibleBranchesForRole(branches, effectiveRole, currentManagerBranchIds),
    [branches, effectiveRole, currentManagerBranchIds],
  );

  const activeOrdersCount = useMemo(() => {
    const visible = filterOrdersForRole(orders, effectiveRole, currentManagerBranchIds, selectedBranchId);
    return visible.filter((o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED').length;
  }, [orders, effectiveRole, currentManagerBranchIds, selectedBranchId]);

  // Consolidated 7-section commercial SaaS navigation (+ SA contour when SUPER_ADMIN)
  const topNavItems: TopNavDef[] = useMemo(
    () => [
      {
        key: 'overview',
        label: 'Обзор',
        defaultSection: 'dashboard',
        sections: [{ id: 'dashboard', label: 'Сводка смены', roles: ['SUPER_ADMIN', 'OWNER', 'BRANCH_MANAGER'] }],
        icon: Home2Icon,
        roles: ['SUPER_ADMIN', 'OWNER', 'BRANCH_MANAGER'],
      },
      {
        key: 'orders',
        label: 'Заказы',
        defaultSection: 'orders',
        sections: [
          {
            id: 'orders',
            label: 'Заказы',
            roles: ['SUPER_ADMIN', 'OWNER', 'BRANCH_MANAGER'],
            anyPermission: ['orders.read', 'orders.update_status'],
          },
        ],
        icon: ClipboardListIcon,
        roles: ['SUPER_ADMIN', 'OWNER', 'BRANCH_MANAGER'],
        anyPermission: ['orders.read', 'orders.update_status'],
        badge: activeOrdersCount,
      },
      {
        key: 'reservations',
        label: 'Бронирование столиков',
        defaultSection: 'reservations',
        sections: [
          {
            id: 'reservations',
            label: 'Бронирование столиков',
            roles: ['SUPER_ADMIN', 'OWNER', 'BRANCH_MANAGER'],
            anyPermission: ['branches.read', 'branches.edit_local', 'branches.edit_global'],
          },
        ],
        icon: CalendarIcon,
        roles: ['SUPER_ADMIN', 'OWNER', 'BRANCH_MANAGER'],
        anyPermission: ['branches.read', 'branches.edit_local', 'branches.edit_global'],
      },
      {
        key: 'menu',
        label: 'Меню',
        defaultSection: 'products',
        sections: [
          {
            id: 'products',
            label: 'Товары и стоп-лист',
            roles: ['SUPER_ADMIN', 'OWNER', 'BRANCH_MANAGER'],
            anyPermission: ['catalog.read', 'catalog.edit_branch_stock', 'catalog.edit_global'],
          },
          {
            id: 'categories',
            label: 'Категории',
            roles: ['SUPER_ADMIN', 'OWNER'],
            anyPermission: ['catalog.edit_global'],
          },
          {
            id: 'modifiers',
            label: 'Модификаторы',
            roles: ['SUPER_ADMIN', 'OWNER'],
            anyPermission: ['catalog.edit_global'],
          },
          {
            id: 'collections',
            label: 'Подборки',
            roles: ['SUPER_ADMIN', 'OWNER'],
            anyPermission: ['catalog.edit_global'],
          },
          {
            id: 'recommendations',
            label: 'Рекомендации и сортировка',
            roles: ['SUPER_ADMIN', 'OWNER'],
            anyPermission: ['catalog.edit_global'],
          },
          {
            id: 'catalog_io',
            label: 'Импорт / Экспорт',
            roles: ['SUPER_ADMIN', 'OWNER'],
            anyPermission: ['catalog.edit_global'],
          },
        ],
        icon: Bag4Icon,
        roles: ['SUPER_ADMIN', 'OWNER', 'BRANCH_MANAGER'],
        anyPermission: ['catalog.read', 'catalog.edit_branch_stock', 'catalog.edit_global'],
      },
      {
        key: 'marketing',
        label: 'Маркетинг',
        defaultSection: 'marketing',
        sections: [
          {
            id: 'marketing',
            label: 'Акции и гости',
            roles: ['SUPER_ADMIN', 'OWNER'],
            anyPermission: ['marketing.manage', 'crm.read', 'crm.manage_bonuses'],
          },
        ],
        icon: BoltCircleIcon,
        roles: ['SUPER_ADMIN', 'OWNER'],
        anyPermission: ['marketing.manage', 'crm.read', 'crm.manage_bonuses'],
      },
      {
        key: 'analytics',
        label: 'Аналитика',
        defaultSection: 'analytics',
        sections: [
          {
            id: 'analytics',
            label: 'Аналитика',
            roles: ['SUPER_ADMIN', 'OWNER'],
            anyPermission: ['analytics.read', 'finance.read_totals'],
          },
        ],
        icon: Chart2Icon,
        roles: ['SUPER_ADMIN', 'OWNER'],
        anyPermission: ['analytics.read', 'finance.read_totals'],
      },
      {
        key: 'storefront',
        label: 'Филиалы и сайт',
        defaultSection: 'branches',
        sections: [
          {
            id: 'branches',
            label: 'Филиалы и зоны',
            roles: ['SUPER_ADMIN', 'OWNER'],
            anyPermission: ['branches.read', 'branches.edit_local', 'branches.edit_global'],
          },
          {
            id: 'brand_site',
            label: 'Бренд и витрина',
            roles: ['SUPER_ADMIN', 'OWNER'],
            anyPermission: ['storefront.manage', 'cms.manage'],
          },
          {
            id: 'pages',
            label: 'Страницы и контент',
            roles: ['SUPER_ADMIN', 'OWNER'],
            anyPermission: ['cms.manage'],
          },
        ],
        icon: Shop2Icon,
        roles: ['SUPER_ADMIN', 'OWNER'],
        anyPermission: ['branches.edit_global', 'storefront.manage', 'cms.manage'],
      },
      {
        key: 'manage',
        label: 'Управление',
        defaultSection: 'team',
        sections: [
          {
            id: 'team',
            label: 'Команда и роли',
            roles: ['SUPER_ADMIN', 'OWNER'],
            anyPermission: ['team.read', 'team.manage', 'rbac.manage'],
          },
          {
            id: 'settings',
            label: 'Настройки бизнеса',
            roles: ['SUPER_ADMIN', 'OWNER'],
            anyPermission: ['storefront.manage', 'security.manage'],
          },
        ],
        icon: SettingsMinimalisticIcon,
        roles: ['SUPER_ADMIN', 'OWNER'],
        anyPermission: ['team.read', 'team.manage', 'rbac.manage', 'storefront.manage', 'security.manage'],
      },
      {
        key: 'site_design',
        label: 'Дизайн сайта',
        defaultSection: 'design',
        sections: [{ id: 'design', label: 'Дизайн сайта', roles: ['SUPER_ADMIN'] }],
        icon: Palette2Icon,
        roles: ['SUPER_ADMIN'],
        saOnly: true,
        saSectionStart: true,
      },
      {
        key: 'integrations',
        label: 'Интеграции',
        defaultSection: 'integrations',
        sections: [{ id: 'integrations', label: 'API и ключи', roles: ['SUPER_ADMIN'] }],
        icon: PlugCircleIcon,
        roles: ['SUPER_ADMIN'],
        saOnly: true,
      },
      {
        key: 'superadmin',
        label: 'Система',
        defaultSection: 'superadmin',
        sections: [{ id: 'superadmin', label: 'Системное управление', roles: ['SUPER_ADMIN'] }],
        icon: Server2Icon,
        roles: ['SUPER_ADMIN'],
        saOnly: true,
      },
    ],
    [activeOrdersCount],
  );

  const useLiveRbacPerms = Boolean(
    authUser &&
      effectiveRole === authUser.role &&
      effectiveRole !== 'SUPER_ADMIN' &&
      Array.isArray(authUser.effectivePermissions) &&
      authUser.effectivePermissions.length > 0,
  );
  const permSet = useMemo(
    () => new Set(authUser?.effectivePermissions ?? []),
    [authUser?.effectivePermissions],
  );

  const canSeeNavEntry = (entry: { roles: UserRole[]; anyPermission?: string[]; saOnly?: boolean }) => {
    if (entry.saOnly) return effectiveRole === 'SUPER_ADMIN';
    if (effectiveRole === 'SUPER_ADMIN') return true;
    if (useLiveRbacPerms) {
      if (!entry.anyPermission || entry.anyPermission.length === 0) return true;
      return entry.anyPermission.some((p) => permSet.has(p));
    }
    return entry.roles.includes(effectiveRole);
  };

  const visibleNavItems = useMemo(
    () => topNavItems.filter((item) => canSeeNavEntry(item)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [topNavItems, effectiveRole, useLiveRbacPerms, permSet],
  );

  const activeTopGroup = useMemo(
    () => visibleNavItems.find((item) => item.sections.some((s) => s.id === activeSection)),
    [visibleNavItems, activeSection],
  );

  const visibleSubTabs = useMemo(() => {
    if (!activeTopGroup) return [];
    const allowed = activeTopGroup.sections.filter((s) => canSeeNavEntry(s));
    return allowed.length > 1 ? allowed : [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTopGroup, effectiveRole, useLiveRbacPerms, permSet]);

  const meta = SECTION_META[activeSection];
  const initials = (authUser?.name || 'AD')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');

  const renderSidebarBody = (compact: boolean) => (
    <div className="flex h-full flex-col">
      {/* Brand Lockup */}
      <div
        className={
          compact
            ? 'flex flex-col items-center gap-2 px-2 py-3'
            : 'flex h-[60px] items-center justify-between px-4'
        }
        style={{ borderBottom: '1px solid var(--restavo-border)' }}
      >
        <button
          type="button"
          onClick={() => {
            setActiveSection('dashboard');
            setMobileDrawerOpen(false);
          }}
          className="flex min-w-0 items-center gap-2.5 text-left"
        >
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold shadow-xs"
            style={{
              backgroundColor: 'var(--restavo-accent)',
              color: 'var(--restavo-accent-contrast)',
            }}
          >
            R
          </span>
          {!compact && (
            <div className="min-w-0">
              <div className="truncate text-[14.5px] font-bold leading-tight" style={{ color: 'var(--restavo-heading)' }}>
                {brandSettings.brandName}
              </div>
              <div className="truncate text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Кабинет управления
              </div>
            </div>
          )}
        </button>

        <button
          type="button"
          onClick={() => setSidebarCollapsed((c) => !c)}
          aria-label={compact ? 'Развернуть панель' : 'Свернуть панель'}
          title={compact ? 'Развернуть панель' : 'Свернуть панель'}
          className="hidden h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-colors hover:opacity-80 lg:flex"
          style={{
            color: 'var(--restavo-heading)',
            backgroundColor: compact ? 'var(--restavo-section)' : 'transparent',
            border: compact ? '1px solid var(--restavo-border)' : '1px solid transparent',
          }}
        >
          {compact ? <AppIcon name="chevronRight" size={16} /> : <AppIcon name="chevronLeft" size={16} />}
        </button>

        <button
          type="button"
          onClick={() => setMobileDrawerOpen(false)}
          aria-label="Закрыть меню"
          className="flex h-8 w-8 items-center justify-center rounded-lg lg:hidden"
          style={{ color: 'var(--restavo-muted)', backgroundColor: 'var(--restavo-section)' }}
        >
          <AppIcon name="closeMark" size={16} />
        </button>
      </div>

      {/* 7 Consolidated Navigation Items */}
      <nav aria-label="Разделы админки" className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {visibleNavItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTopGroup?.key === item.key;

          return (
            <div
              key={item.key}
              className={item.saSectionStart ? 'mt-3 border-t pt-3' : ''}
              style={item.saSectionStart ? { borderColor: 'var(--restavo-border)' } : undefined}
            >
              {item.saSectionStart && !compact && (
                <div
                  className="mb-1.5 px-3 text-[10px] font-bold uppercase tracking-wider"
                  style={{ color: 'var(--restavo-muted)' }}
                >
                  Платформа и дизайн
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  setActiveSection(item.defaultSection);
                  setMobileDrawerOpen(false);
                }}
                title={compact ? item.label : undefined}
                className="flex h-10 w-full items-center justify-between rounded-xl px-3 text-[13.5px] font-medium transition-all"
                style={{
                  backgroundColor: isActive ? 'var(--restavo-accent-soft)' : 'transparent',
                  color: isActive ? 'var(--restavo-accent)' : 'var(--restavo-text)',
                }}
              >
                <span className="flex min-w-0 items-center gap-3">
                  <Icon size={19} className="shrink-0" />
                  {!compact && <span className="truncate font-semibold">{item.label}</span>}
                </span>

                {!compact && typeof item.badge === 'number' && item.badge > 0 && (
                  <span
                    className="font-mono-tabular rounded-full px-2 py-0.5 text-[11px] font-bold"
                    style={{
                      backgroundColor: 'var(--restavo-accent)',
                      color: 'var(--restavo-accent-contrast)',
                    }}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            </div>
          );
        })}

        {/* Mobile Quick Storefront Link inside Drawer */}
        {!compact && (
          <div className="pt-4 lg:hidden">
            <button
              type="button"
              onClick={() => {
                setMobileDrawerOpen(false);
                navigateToRoute('storefront');
              }}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-xl text-xs font-semibold"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              <Shop2Icon size={16} />
              <span>Открыть витрину гостя</span>
              <AppIcon name="externalLink" size={12} />
            </button>
          </div>
        )}
      </nav>

      {/* User Profile & Role Footer */}
      <div
        className="p-3"
        style={{ borderTop: '1px solid var(--restavo-border)', backgroundColor: 'var(--restavo-section)' }}
      >
        {!compact ? (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  {initials}
                </span>
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    {authUser?.name ?? 'Администратор'}
                  </div>
                  <div className="truncate text-[10.5px]" style={{ color: 'var(--restavo-muted)' }}>
                    {ROLE_LABELS[effectiveRole]}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={logout}
                aria-label="Выйти из аккаунта"
                title="Выйти"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors hover:opacity-80"
                style={{
                  backgroundColor: 'var(--restavo-surface)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-muted)',
                }}
              >
                <AppIcon name="logout" size={14} />
              </button>
            </div>

            {authUser?.role === 'SUPER_ADMIN' && (
              <ThemedSelect
                size="xs"
                aria-label="Предпросмотр роли"
                value={role}
                onChange={(val) => val && setRole(val as UserRole)}
                data={[
                  { value: 'SUPER_ADMIN', label: 'Роль: Супер-админ' },
                  { value: 'OWNER', label: 'Роль: Владелец сети' },
                  { value: 'BRANCH_MANAGER', label: 'Роль: Оператор филиала' },
                ]}
                allowDeselect={false}
              />
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={logout}
            aria-label="Выйти"
            className="mx-auto flex h-9 w-9 items-center justify-center rounded-xl"
            style={{ color: 'var(--restavo-muted)' }}
          >
            <AppIcon name="logout" size={16} />
          </button>
        )}
      </div>
    </div>
  );

  return (
    <IconScope area="admin">
    <div
      className="flex min-h-screen flex-col"
      style={{ backgroundColor: 'var(--restavo-bg)', color: 'var(--restavo-text)' }}
    >
      <div className="flex min-h-0 flex-1">
        {/* Desktop Sidebar */}
        <aside
          className={`hidden shrink-0 transition-[width] duration-150 lg:block ${
            sidebarCollapsed ? 'w-[72px]' : 'w-[244px]'
          }`}
          style={{
            backgroundColor: 'var(--restavo-surface)',
            borderRight: '1px solid var(--restavo-border)',
          }}
        >
          <div className="sticky top-0 h-screen">
            {renderSidebarBody(sidebarCollapsed)}
          </div>
        </aside>

        {/* Custom Clean Mobile Slide-Over Drawer */}
        {mobileDrawerOpen && (
          <div
            className="fixed inset-0 z-50 flex bg-black/45 backdrop-blur-[2px] lg:hidden"
            onClick={() => setMobileDrawerOpen(false)}
          >
            <div
              className="h-full w-[280px] max-w-[85vw] shadow-2xl"
              style={{
                backgroundColor: 'var(--restavo-surface)',
                borderRight: '1px solid var(--restavo-border)',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {renderSidebarBody(false)}
            </div>
          </div>
        )}

        {/* Workspace Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Clean Top Bar */}
          <header
            className="sticky top-0 z-20 flex h-[60px] items-center justify-between gap-2 px-3 sm:gap-4 sm:px-5 lg:px-7"
            style={{
              backgroundColor: 'var(--restavo-surface)',
              borderBottom: '1px solid var(--restavo-border)',
            }}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                aria-label="Открыть разделы"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl lg:hidden"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                <AppIcon name="menu" size={18} />
              </button>

              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="hidden text-xs font-medium sm:inline" style={{ color: 'var(--restavo-muted)' }}>
                    {meta.group}
                  </span>
                  <span className="hidden text-xs sm:inline" style={{ color: 'var(--restavo-muted)' }}>
                    /
                  </span>
                  <h1 className="truncate text-[14.5px] font-bold sm:text-[15.5px]" style={{ color: 'var(--restavo-heading)' }}>
                    {meta.title}
                  </h1>
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <div className="w-[148px] sm:w-[195px]">
                <ThemedSelect
                  size="xs"
                  aria-label="Фильтр по филиалу"
                  value={selectedBranchId}
                  onChange={(val) => val && setSelectedBranchId(val)}
                  data={[
                    ...(effectiveRole !== 'BRANCH_MANAGER'
                      ? [{ value: 'all', label: `Все точки (${branches.length})` }]
                      : []),
                    ...accessibleBranches.map((b) => ({
                      value: b.id,
                      label: b.name,
                    })),
                  ]}
                  allowDeselect={false}
                />
              </div>

              <button
                type="button"
                onClick={() => setQuickSearchOpen(true)}
                aria-label="Быстрый поиск"
                className="hidden h-9 items-center gap-2 rounded-xl px-3 text-xs font-medium md:inline-flex"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-muted)',
                }}
              >
                <AppIcon name="search" size={14} />
                <span>Поиск</span>
                <kbd
                  className="font-mono-tabular rounded px-1 py-0.5 text-[10px]"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                  }}
                >
                  ⌘K
                </kbd>
              </button>

              {effectiveRole === 'SUPER_ADMIN' && activeUpdateTag && (
                <button
                  type="button"
                  onClick={() => {
                    try {
                      window.sessionStorage.setItem('restavo_tab_v1:sa_tab', 'updates');
                    } catch {
                      // ignore
                    }
                    setActiveSection('superadmin');
                  }}
                  className="inline-flex h-9 items-center gap-2 rounded-xl px-3 text-xs font-semibold transition-opacity hover:opacity-90"
                  style={{
                    backgroundColor: 'var(--restavo-accent-soft)',
                    border: '1px solid var(--restavo-accent)',
                    color: 'var(--restavo-accent)',
                  }}
                  title="Вернуться к живому логу обновления"
                >
                  <span className="h-2 w-2 animate-pulse rounded-full" style={{ backgroundColor: 'var(--restavo-accent)' }} />
                  <span className="hidden sm:inline">Обновление {activeUpdateTag}…</span>
                  <span className="sm:hidden">{activeUpdateTag}…</span>
                </button>
              )}

              <NotificationsPopoverButton onNavigateSection={setActiveSection} />

              <button
                type="button"
                onClick={toggleAdminThemeMode}
                aria-label={adminTheme.mode === 'dark' ? 'Светлая тема' : 'Тёмная тема'}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                {adminTheme.mode === 'dark' ? <Sun2Icon size={17} /> : <MoonIcon size={17} />}
              </button>

              <button
                type="button"
                onClick={() => navigateToRoute('storefront')}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold transition-opacity hover:opacity-90 sm:px-3.5"
                style={{
                  backgroundColor: 'var(--restavo-accent)',
                  color: 'var(--restavo-accent-contrast)',
                }}
              >
                <Shop2Icon size={16} />
                <span className="hidden sm:inline">Витрина</span>
                <AppIcon name="externalLink" size={12} className="hidden sm:inline" />
              </button>
            </div>
          </header>

          {/* Sub-Tabs Bar for grouped SaaS sections (Меню / Витрина и точки / Управление) */}
          {visibleSubTabs.length > 0 && (
            <div
              className="overflow-x-auto px-3 sm:px-5 lg:px-7"
              style={{
                backgroundColor: 'var(--restavo-surface)',
                borderBottom: '1px solid var(--restavo-border)',
              }}
            >
              <div className="mx-auto flex max-w-[1380px] items-center gap-1 py-2">
                {visibleSubTabs.map((tab) => {
                  const active = activeSection === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveSection(tab.id)}
                      className="h-8 shrink-0 rounded-lg px-3.5 text-xs font-semibold transition-all"
                      style={{
                        backgroundColor: active ? 'var(--restavo-accent-soft)' : 'transparent',
                        color: active ? 'var(--restavo-accent)' : 'var(--restavo-muted)',
                      }}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Main scrollable workspace */}
          <main className="flex-1 px-3.5 py-5 pb-24 sm:px-5 lg:px-7 lg:py-6 lg:pb-10">
            <div key={activeSection} className="restavo-page-enter mx-auto max-w-[1380px]">
              {children}
            </div>
          </main>
        </div>
      </div>

      {/* Responsive 4-Button Mobile Operator Bottom Bar */}
      <nav
        aria-label="Мобильная навигация админки"
        className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around px-1 pt-1 backdrop-blur-md lg:hidden"
        style={{
          backgroundColor: 'var(--restavo-surface)',
          borderTop: '1px solid var(--restavo-border)',
          paddingBottom: 'max(6px, env(safe-area-inset-bottom))',
        }}
      >
        {(
          [
            {
              key: 'orders',
              label: 'Заказы',
              icon: ClipboardListIcon,
              active: activeSection === 'orders',
              badge: activeOrdersCount,
              onClick: () => setActiveSection('orders'),
            },
            {
              key: 'menu',
              label: 'Меню',
              icon: Bag4Icon,
              active: ['products', 'categories', 'modifiers'].includes(activeSection),
              onClick: () => setActiveSection('products'),
            },
            {
              key: 'dashboard',
              label: 'Обзор',
              icon: Home2Icon,
              active: activeSection === 'dashboard',
              onClick: () => setActiveSection('dashboard'),
            },
            {
              key: 'more',
              label: 'Ещё',
              icon: ({ size }: { size?: number | string }) => <AppIcon name="menu" size={Number(size) || 20} />,
              active: mobileDrawerOpen,
              onClick: () => setMobileDrawerOpen(true),
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={tab.onClick}
              className="flex min-h-[48px] flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium"
              style={{ color: tab.active ? 'var(--restavo-accent)' : 'var(--restavo-muted)' }}
            >
              <span className="relative">
                <Icon size={20} />
                {'badge' in tab && tab.badge > 0 && (
                  <span
                    className="font-mono-tabular absolute -right-2.5 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9px] font-bold"
                    style={{
                      backgroundColor: 'var(--restavo-accent)',
                      color: 'var(--restavo-accent-contrast)',
                    }}
                  >
                    {tab.badge}
                  </span>
                )}
              </span>
              <span className={tab.active ? 'font-bold' : ''}>{tab.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
    </IconScope>
  );
}
