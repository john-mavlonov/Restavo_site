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

interface TopNavDef {
  key: string;
  label: string;
  defaultSection: NavSectionId;
  sections: { id: NavSectionId; label: string; roles: UserRole[] }[];
  icon: React.ComponentType<{ size?: number | string; className?: string }>;
  roles: UserRole[];
  badge?: number;
  saOnly?: boolean;
}

const SECTION_META: Record<NavSectionId, { group: string; title: string }> = {
  dashboard: { group: 'Обзор', title: 'Сводка смены' },
  orders: { group: 'Заказы', title: 'Доска заказов, KDS и курьер' },
  reservations: { group: 'Бронирование столиков', title: 'Бронирования, посадка и настройки' },
  products: { group: 'Меню', title: 'Товары и стоп-лист' },
  categories: { group: 'Меню', title: 'Категории и расписание' },
  modifiers: { group: 'Меню', title: 'Конструктор модификаторов' },
  marketing: { group: 'Маркетинг', title: 'Акции, бонусы и гости' },
  analytics: { group: 'Аналитика', title: 'Выручка, ABC и отчёты' },
  design: { group: 'Дизайн сайта', title: 'Темы, стили, иконки и бренд' },
  icons: { group: 'Дизайн сайта', title: 'Иконки и библиотеки' },
  branches: { group: 'Филиалы и контент', title: 'Филиалы, график и зоны' },
  pages: { group: 'Филиалы и контент', title: 'Страницы сайта' },
  team: { group: 'Управление', title: 'Команда и журнал действий' },
  settings: { group: 'Управление', title: 'Настройки и бэкапы' },
  integrations: { group: 'Платформа SA', title: 'Интеграции и API-ключи' },
  superadmin: { group: 'Платформа SA', title: 'Контур Супер-админа' },
  journal: { group: 'Платформа SA', title: 'Журнал сайта и SLO' },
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
    viewAsOwner,
    setViewAsOwner,
    currentManagerBranchIds,
    selectedBranchId,
    setSelectedBranchId,
    branches,
    orders,
    brandSettings,
    adminTheme,
    toggleAdminThemeMode,
    setQuickSearchOpen,
    ssoSession,
    exitSuperAdmin,
    authUser,
    logout,
    navigateToRoute,
  } = usePlatform();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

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
        sections: [{ id: 'orders', label: 'Заказы', roles: ['SUPER_ADMIN', 'OWNER', 'BRANCH_MANAGER'] }],
        icon: ClipboardListIcon,
        roles: ['SUPER_ADMIN', 'OWNER', 'BRANCH_MANAGER'],
        badge: activeOrdersCount,
      },
      {
        key: 'reservations',
        label: 'Бронирование столиков',
        defaultSection: 'reservations',
        sections: [{ id: 'reservations', label: 'Бронирование столиков', roles: ['SUPER_ADMIN', 'OWNER', 'BRANCH_MANAGER'] }],
        icon: CalendarIcon,
        roles: ['SUPER_ADMIN', 'OWNER', 'BRANCH_MANAGER'],
      },
      {
        key: 'menu',
        label: 'Меню',
        defaultSection: 'products',
        sections: [
          { id: 'products', label: 'Товары и стоп-лист', roles: ['SUPER_ADMIN', 'OWNER', 'BRANCH_MANAGER'] },
          { id: 'categories', label: 'Категории', roles: ['SUPER_ADMIN', 'OWNER'] },
          { id: 'modifiers', label: 'Модификаторы', roles: ['SUPER_ADMIN', 'OWNER'] },
        ],
        icon: Bag4Icon,
        roles: ['SUPER_ADMIN', 'OWNER', 'BRANCH_MANAGER'],
      },
      {
        key: 'marketing',
        label: 'Маркетинг',
        defaultSection: 'marketing',
        sections: [{ id: 'marketing', label: 'Акции и гости', roles: ['SUPER_ADMIN', 'OWNER'] }],
        icon: BoltCircleIcon,
        roles: ['SUPER_ADMIN', 'OWNER'],
      },
      {
        key: 'analytics',
        label: 'Аналитика',
        defaultSection: 'analytics',
        sections: [{ id: 'analytics', label: 'Аналитика', roles: ['SUPER_ADMIN', 'OWNER'] }],
        icon: Chart2Icon,
        roles: ['SUPER_ADMIN', 'OWNER'],
      },
      {
        key: 'site_design',
        label: 'Дизайн сайта',
        defaultSection: 'design',
        sections: [{ id: 'design', label: 'Дизайн сайта', roles: ['SUPER_ADMIN', 'OWNER'] }],
        icon: Palette2Icon,
        roles: ['SUPER_ADMIN', 'OWNER'],
      },
      {
        key: 'storefront',
        label: 'Филиалы и контент',
        defaultSection: 'branches',
        sections: [
          { id: 'branches', label: 'Филиалы и зоны', roles: ['SUPER_ADMIN', 'OWNER'] },
          { id: 'pages', label: 'Страницы сайта', roles: ['SUPER_ADMIN', 'OWNER'] },
        ],
        icon: Shop2Icon,
        roles: ['SUPER_ADMIN', 'OWNER'],
      },
      {
        key: 'manage',
        label: 'Управление',
        defaultSection: 'team',
        sections: [
          { id: 'team', label: 'Команда и аудит', roles: ['SUPER_ADMIN', 'OWNER'] },
          { id: 'settings', label: 'Настройки и бэкапы', roles: ['SUPER_ADMIN', 'OWNER'] },
        ],
        icon: SettingsMinimalisticIcon,
        roles: ['SUPER_ADMIN', 'OWNER'],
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
        label: 'Платформа SA',
        defaultSection: 'superadmin',
        sections: [
          { id: 'superadmin', label: 'Система SA', roles: ['SUPER_ADMIN'] },
          { id: 'journal', label: 'Журнал и SLO', roles: ['SUPER_ADMIN'] },
        ],
        icon: Server2Icon,
        roles: ['SUPER_ADMIN'],
      },
    ],
    [activeOrdersCount],
  );

  const visibleNavItems = useMemo(
    () => topNavItems.filter((item) => item.roles.includes(effectiveRole)),
    [topNavItems, effectiveRole],
  );

  const activeTopGroup = useMemo(
    () => visibleNavItems.find((item) => item.sections.some((s) => s.id === activeSection)),
    [visibleNavItems, activeSection],
  );

  const visibleSubTabs = useMemo(() => {
    if (!activeTopGroup) return [];
    const allowed = activeTopGroup.sections.filter((s) => s.roles.includes(effectiveRole));
    return allowed.length > 1 ? allowed : [];
  }, [activeTopGroup, effectiveRole]);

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
        className="flex h-[60px] items-center justify-between px-4"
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
          className="hidden h-7 w-7 items-center justify-center rounded-lg transition-colors hover:opacity-75 lg:flex"
          style={{ color: 'var(--restavo-muted)' }}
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
              className={item.saOnly ? 'mt-3 border-t pt-3' : ''}
              style={item.saOnly ? { borderColor: 'var(--restavo-border)' } : undefined}
            >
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
      {/* Super Admin thin support bar (only for SUPER_ADMIN) */}
      {role === 'SUPER_ADMIN' && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-1.5 text-xs"
          style={{
            backgroundColor: 'var(--restavo-accent)',
            color: 'var(--restavo-accent-contrast)',
          }}
        >
          <div className="flex items-center gap-2">
            <ShieldCheckIcon size={15} />
            <span className="font-medium">Поддержка RESTAVO · {ssoSession.actorName}</span>
            {viewAsOwner && <span className="opacity-85">· Глазами владельца</span>}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setViewAsOwner(!viewAsOwner)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-2.5 py-1 text-xs font-medium hover:bg-white/25 whitespace-nowrap"
            >
              {viewAsOwner ? <EyeClosedIcon size={14} /> : <EyeIcon size={14} />}
              <span className="hidden sm:inline">{viewAsOwner ? 'Контур SA' : 'Глазами владельца'}</span>
            </button>
            <button
              type="button"
              onClick={exitSuperAdmin}
              className="rounded-lg bg-black/20 px-2.5 py-1 text-xs font-medium hover:bg-black/30"
            >
              Выйти
            </button>
          </div>
        </div>
      )}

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
          <div className={`sticky top-0 ${role === 'SUPER_ADMIN' ? 'h-[calc(100vh-36px)]' : 'h-screen'}`}>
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
