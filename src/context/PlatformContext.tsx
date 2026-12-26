import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { pushToast } from '../utils/toastBus';
import { apiRequest, apiV1, getAuthToken, setAuthToken, type AuthUserSession } from '../api/client';
import type {
  AdminThemeSettings,
  AppLogEntry,
  BonusLotRecord,
  BonusProgramConfig,
  BonusTransaction,
  Branch,
  BrandSettings,
  Category,
  ContentPage,
  Customer,
  GuestOrderSummary,
  IntegrationsRuntimeStatus,
  LicenseState,
  LoyaltyTierOverrideRecord,
  MarketingCampaign,
  ModifierGroup,
  NavSectionId,
  Order,
  OrderStatus,
  Product,
  PromotionRule,
  RfmThresholds,
  StorefrontConfig,
  SuperAdminSecrets,
  TeamMember,
  TelegramNotificationRecord,
  UserRole,
} from '../types/domain';
import {
  INITIAL_ADMIN_THEME,
  INITIAL_BONUS_PROGRAM,
  INITIAL_BRAND_SETTINGS,
  INITIAL_LICENSE,
  INITIAL_RFM_THRESHOLDS,
  INITIAL_SA_SECRETS,
  INITIAL_STOREFRONT_CONFIG,
} from '../data/seedData';
import { ADMIN_THEME_PRESETS, buildAdminCssVars } from '../utils/themeEngine';
import { useUnsavedChangesContext } from './UnsavedChangesContext';

export type AppRoute = 'storefront' | 'admin';

interface SsoSessionInfo {
  active: boolean;
  actorEmail: string;
  actorName: string;
  jti: string;
  verifiedAt: string;
}

interface AuthStatusInfo {
  loading: boolean;
  needsInitialSetup: boolean;
  hasEnvPasscode: boolean;
}

interface PlatformContextValue {
  // SPA Routing & Auth
  appRoute: AppRoute;
  navigateToRoute: (route: AppRoute) => void;
  authUser: AuthUserSession | null;
  authStatus: AuthStatusInfo;
  isHydratingAdmin: boolean;
  isHydratingPublic: boolean;
  sseConnected: boolean;
  lastRemoteOrderTimestamp: number;
  setupInitialAdmin: (input: { name: string; email: string; password: string }) => Promise<void>;
  loginWithCredentials: (input: {
    email: string;
    password: string;
  }) => Promise<
    | { status: 'authenticated' }
    | {
        status: 'mfa_required';
        challengeToken: string;
        expiresAt: string;
        user: { email: string; name: string; role: UserRole };
      }
  >;
  verifyMfaLogin: (challengeToken: string, code: string) => Promise<void>;
  acceptStaffInvitation: (input: {
    inviteToken: string;
    password: string;
    name?: string;
  }) => Promise<void>;
  confirmStepUp: (input: { password?: string; code?: string }) => Promise<string>;
  logout: () => void;
  refreshPublicStorefront: () => Promise<void>;
  refreshAdminWorkspace: () => Promise<void>;

  // Navigation & RBAC
  activeSection: NavSectionId;
  setActiveSection: (section: NavSectionId) => void;
  role: UserRole;
  setRole: (role: UserRole) => void;
  effectiveRole: UserRole;
  viewAsOwner: boolean;
  setViewAsOwner: (val: boolean) => void;
  currentManagerBranchIds: string[];
  selectedBranchId: string | 'all';
  setSelectedBranchId: (id: string | 'all') => void;
  ssoSession: SsoSessionInfo;
  loginWithSsoToken: (token: string) => Promise<void>;
  exitSuperAdmin: () => void;
  storefrontOpen: boolean;
  setStorefrontOpen: (open: boolean) => void;
  quickSearchOpen: boolean;
  setQuickSearchOpen: (open: boolean) => void;

  // Isolated Admin Theme
  adminTheme: AdminThemeSettings;
  toggleAdminThemeMode: () => void;
  applyAdminPreset: (presetId: string) => void;
  setAdminCustomAccent: (hex: string) => void;
  updateAdminThemeTokens: (mode: 'light' | 'dark', patch: Partial<AdminThemeSettings['lightTokens']>) => void;

  // Domain State (persisted to server SQLite)
  brandSettings: BrandSettings;
  setBrandSettings: React.Dispatch<React.SetStateAction<BrandSettings>>;
  branches: Branch[];
  setBranches: React.Dispatch<React.SetStateAction<Branch[]>>;
  categories: Category[];
  setCategories: React.Dispatch<React.SetStateAction<Category[]>>;
  products: Product[];
  setProducts: React.Dispatch<React.SetStateAction<Product[]>>;
  modifierGroups: ModifierGroup[];
  setModifierGroups: React.Dispatch<React.SetStateAction<ModifierGroup[]>>;
  orders: Order[];
  setOrders: React.Dispatch<React.SetStateAction<Order[]>>;
  promotions: PromotionRule[];
  setPromotions: React.Dispatch<React.SetStateAction<PromotionRule[]>>;
  bonusProgram: BonusProgramConfig;
  setBonusProgram: React.Dispatch<React.SetStateAction<BonusProgramConfig>>;
  rfmThresholds: RfmThresholds;
  setRfmThresholds: React.Dispatch<React.SetStateAction<RfmThresholds>>;
  customers: Customer[];
  setCustomers: React.Dispatch<React.SetStateAction<Customer[]>>;
  campaigns: MarketingCampaign[];
  setCampaigns: React.Dispatch<React.SetStateAction<MarketingCampaign[]>>;
  pages: ContentPage[];
  setPages: React.Dispatch<React.SetStateAction<ContentPage[]>>;
  storefrontConfig: StorefrontConfig;
  setStorefrontConfig: React.Dispatch<React.SetStateAction<StorefrontConfig>>;
  syncStorefrontConfigLocal: (config: StorefrontConfig) => void;
  team: TeamMember[];
  setTeam: React.Dispatch<React.SetStateAction<TeamMember[]>>;
  createTeamUser: (input: {
    name: string;
    email: string;
    password: string;
    role: UserRole;
    branchIds: string[];
  }) => Promise<void>;
  toggleTeamUserActive: (memberId: string, nextActive: boolean) => Promise<void>;
  license: LicenseState;
  setLicense: React.Dispatch<React.SetStateAction<LicenseState>>;
  saSecrets: SuperAdminSecrets;
  setSaSecrets: React.Dispatch<React.SetStateAction<SuperAdminSecrets>>;
  appLogs: AppLogEntry[];
  appendLog: (level: AppLogEntry['level'], source: string, message: string) => void;
  integrationsStatus: IntegrationsRuntimeStatus;
  telegramNotifications: TelegramNotificationRecord[];
  refreshTelegramNotifications: () => Promise<void>;
  sendBranchTelegramTest: (branchId: string) => Promise<void>;
  registerTelegramWebhook: () => Promise<{ ok: boolean; webhookUrl: string; message: string }>;
  simulateTelegramInlineAction: (callbackData: string) => Promise<void>;

  // Server-backed Order & CRM Loyalty Helpers
  advanceOrderStatus: (orderId: string, nextStatus: OrderStatus, note?: string) => void;
  cancelOrder: (orderId: string, reason: string) => void;
  transferOrderBranch: (orderId: string, newBranchId: string) => void;
  createIncomingOrder: (order: Omit<Order, 'id' | 'orderNumber' | 'createdAt' | 'slaMinutes' | 'history'>) => Promise<Order | null>;
  recalculateRfmSegments: (thresholds: RfmThresholds) => void;
  adjustCustomerBonus: (
    customerId: string,
    delta: number,
    reason: string,
  ) => Promise<{ customer: Customer; transaction: BonusTransaction } | null>;
  fetchCustomerLedger: (customerId: string) => Promise<{
    customer: Customer;
    transactions: BonusTransaction[];
    orders: GuestOrderSummary[];
    lots?: BonusLotRecord[];
    tierOverrides?: LoyaltyTierOverrideRecord[];
  } | null>;
  notifySuccess: (title: string, message?: string) => void;
  notifyInfo: (title: string, message?: string) => void;
  notifyError: (title: string, message?: string) => void;
}

const PlatformContext = createContext<PlatformContextValue | null>(null);

function formatNowHHMM(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function resolveRouteFromPath(pathname: string): AppRoute {
  return pathname.startsWith('/admin') ? 'admin' : 'storefront';
}

const STOREFRONT_CACHE_KEY = 'restavo_cached_storefront_config_v1';

const BRAND_CACHE_KEY = 'restavo_brand_settings_cache_v1';

function readCachedStorefrontConfig(): StorefrontConfig {
  if (typeof window === 'undefined') return INITIAL_STOREFRONT_CONFIG;
  const ssrCfg = (
    window as unknown as { __RESTAVO_BOOTSTRAP__?: { storefrontConfig?: Partial<StorefrontConfig> } }
  ).__RESTAVO_BOOTSTRAP__?.storefrontConfig;
  if (ssrCfg && typeof ssrCfg === 'object') {
    return { ...INITIAL_STOREFRONT_CONFIG, ...ssrCfg };
  }
  try {
    const raw = window.localStorage.getItem(STOREFRONT_CACHE_KEY);
    if (!raw) return INITIAL_STOREFRONT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<StorefrontConfig>;
    if (parsed && typeof parsed === 'object' && parsed.brandName) {
      return { ...INITIAL_STOREFRONT_CONFIG, ...parsed };
    }
  } catch {
    // ignore storage errors
  }
  return INITIAL_STOREFRONT_CONFIG;
}

function readCachedBrandSettings(): BrandSettings {
  if (typeof window === 'undefined') return INITIAL_BRAND_SETTINGS;
  const ssrBrand = (
    window as unknown as { __RESTAVO_BOOTSTRAP__?: { brandSettings?: Partial<BrandSettings> } }
  ).__RESTAVO_BOOTSTRAP__?.brandSettings;
  if (ssrBrand && typeof ssrBrand === 'object') {
    return { ...INITIAL_BRAND_SETTINGS, ...ssrBrand };
  }
  try {
    const raw = window.localStorage.getItem(BRAND_CACHE_KEY);
    if (!raw) return INITIAL_BRAND_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<BrandSettings>;
    if (parsed && typeof parsed === 'object') {
      return { ...INITIAL_BRAND_SETTINGS, ...parsed };
    }
  } catch {
    // ignore storage errors
  }
  return INITIAL_BRAND_SETTINGS;
}

function writeCachedBrandSettings(b: Partial<BrandSettings>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BRAND_CACHE_KEY, JSON.stringify(b));
  } catch {
    // ignore quota errors
  }
}

function writeCachedStorefrontConfig(cfg: StorefrontConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STOREFRONT_CACHE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore quota errors
  }
}

function readSsrPublicStorefront(): {
  branches?: Branch[];
  categories?: Category[];
  products?: Product[];
  modifierGroups?: ModifierGroup[];
  promotions?: PromotionRule[];
  bonusProgram?: BonusProgramConfig;
  pages?: ContentPage[];
} | null {
  if (typeof window === 'undefined') return null;
  const pub = (
    window as unknown as {
      __RESTAVO_BOOTSTRAP__?: {
        publicStorefront?: {
          branches?: Branch[];
          categories?: Category[];
          products?: Product[];
          modifierGroups?: ModifierGroup[];
          promotions?: PromotionRule[];
          bonusProgram?: BonusProgramConfig;
          pages?: ContentPage[];
        };
      };
    }
  ).__RESTAVO_BOOTSTRAP__?.publicStorefront;
  return pub && typeof pub === 'object' ? pub : null;
}

const INITIAL_SSR_PUBLIC = readSsrPublicStorefront();

export function PlatformProvider({ children }: { children: React.ReactNode }) {
  const [appRoute, setAppRoute] = useState<AppRoute>(() =>
    resolveRouteFromPath(window.location.pathname),
  );
  const [authUser, setAuthUser] = useState<AuthUserSession | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatusInfo>({
    loading: true,
    needsInitialSetup: false,
    hasEnvPasscode: false,
  });
  const [isHydratingPublic, setIsHydratingPublic] = useState(!INITIAL_SSR_PUBLIC);
  const [isHydratingAdmin, setIsHydratingAdmin] = useState<boolean>(() => Boolean(getAuthToken()));
  const [sseConnected, setSseConnected] = useState(false);
  const [lastRemoteOrderTimestamp, setLastRemoteOrderTimestamp] = useState(0);

  const { confirmIfDirty } = useUnsavedChangesContext();

  const [activeSection, setActiveSectionState] = useState<NavSectionId>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const fromUrl = params.get('section') as NavSectionId | null;
      if (fromUrl && fromUrl !== ('journal' as string)) return fromUrl;
      const saved = window.sessionStorage.getItem('restavo_admin_section_v1') as NavSectionId | null;
      if (saved && saved !== ('journal' as string)) return saved;
    } catch {
      // ignore storage failure
    }
    return 'dashboard';
  });

  const applyActiveSection = useCallback((next: NavSectionId, clearSubParams: boolean) => {
    setActiveSectionState(next);
    try {
      window.sessionStorage.setItem('restavo_admin_section_v1', next);
      if (window.location.pathname.startsWith('/admin')) {
        const url = new URL(window.location.href);
        url.searchParams.set('section', next);
        if (clearSubParams) {
          url.searchParams.delete('tab');
          url.searchParams.delete('sub');
          url.searchParams.delete('mode');
          url.searchParams.delete('view');
        }
        window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
      }
    } catch {
      // ignore storage failure
    }
  }, []);

  const setActiveSection = useCallback(
    (next: NavSectionId) => {
      if (next === activeSection) return;
      confirmIfDirty(() => {
        applyActiveSection(next, true);
      });
    },
    [activeSection, confirmIfDirty, applyActiveSection],
  );

  // Sync current section into URL on mount when inside /admin
  useEffect(() => {
    if (appRoute !== 'admin') return;
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get('section') !== activeSection) {
        url.searchParams.set('section', activeSection);
        window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
      }
    } catch {
      // ignore
    }
  }, [appRoute, activeSection]);
  const [previewRoleOverride, setPreviewRoleOverride] = useState<UserRole | null>(null);
  const [viewAsOwner, setViewAsOwner] = useState(false);
  const [selectedBranchId, setSelectedBranchId] = useState<string | 'all'>('all');
  const [storefrontOpen, setStorefrontOpen] = useState(false);
  const [quickSearchOpen, setQuickSearchOpen] = useState(false);

  const [ssoSession, setSsoSession] = useState<SsoSessionInfo>({
    active: false,
    actorEmail: 'support@restavo.ru',
    actorName: 'Алексей Орлов (RESTAVO)',
    jti: '',
    verifiedAt: '',
  });

  const [adminTheme, setAdminTheme] = useState<AdminThemeSettings>(() => {
    try {
      const saved = localStorage.getItem('restavo_admin_theme_v1');
      if (saved) return JSON.parse(saved) as AdminThemeSettings;
    } catch {
      // ignore storage failure
    }
    return INITIAL_ADMIN_THEME;
  });

  // Domain State hydrated from PostgreSQL server (seeded synchronously from SSR/localStorage for 0-flash paint)
  const [brandSettings, setBrandSettingsState] = useState<BrandSettings>(readCachedBrandSettings);
  const [branches, setBranchesState] = useState<Branch[]>(() => INITIAL_SSR_PUBLIC?.branches ?? []);
  const [categories, setCategoriesState] = useState<Category[]>(() => INITIAL_SSR_PUBLIC?.categories ?? []);
  const [products, setProductsState] = useState<Product[]>(() => INITIAL_SSR_PUBLIC?.products ?? []);
  const [modifierGroups, setModifierGroupsState] = useState<ModifierGroup[]>(
    () => INITIAL_SSR_PUBLIC?.modifierGroups ?? [],
  );
  const [orders, setOrders] = useState<Order[]>([]);
  const [promotions, setPromotionsState] = useState<PromotionRule[]>(() => INITIAL_SSR_PUBLIC?.promotions ?? []);
  const [bonusProgram, setBonusProgramState] = useState<BonusProgramConfig>(
    () => INITIAL_SSR_PUBLIC?.bonusProgram ?? INITIAL_BONUS_PROGRAM,
  );
  const [rfmThresholds, setRfmThresholdsState] = useState<RfmThresholds>(INITIAL_RFM_THRESHOLDS);
  const [customers, setCustomersState] = useState<Customer[]>([]);
  const [campaigns, setCampaignsState] = useState<MarketingCampaign[]>([]);
  const [pages, setPagesState] = useState<ContentPage[]>(() => INITIAL_SSR_PUBLIC?.pages ?? []);
  const [storefrontConfig, setStorefrontConfigState] = useState<StorefrontConfig>(
    readCachedStorefrontConfig,
  );
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [license, setLicenseState] = useState<LicenseState>(INITIAL_LICENSE);
  const [saSecrets, setSaSecretsState] = useState<SuperAdminSecrets>(INITIAL_SA_SECRETS);
  const [appLogs, setAppLogs] = useState<AppLogEntry[]>([]);
  const [telegramNotifications, setTelegramNotifications] = useState<TelegramNotificationRecord[]>([]);
  const [integrationsStatus, setIntegrationsStatus] = useState<IntegrationsRuntimeStatus>({
    yookassaConfigured: false,
    tbankConfigured: false,
    telegramConfigured: false,
    telegramWebhookSecretConfigured: false,
    appUrlConfigured: false,
  });

  const role: UserRole = previewRoleOverride ?? authUser?.role ?? 'OWNER';
  const effectiveRole: UserRole = role === 'SUPER_ADMIN' && viewAsOwner ? 'OWNER' : role;
  const currentManagerBranchIds = useMemo(() => {
    if (authUser?.role === 'BRANCH_MANAGER' && authUser.branchIds.length > 0) {
      return authUser.branchIds;
    }
    return branches[0] ? [branches[0].id] : ['br-nevsky'];
  }, [authUser, branches]);

  const notifySuccess = useCallback((title: string, message?: string) => {
    pushToast({
      title,
      message: message ?? 'Сохранено на сервере',
      tone: 'success',
      durationMs: 2800,
    });
  }, []);

  const notifyInfo = useCallback((title: string, message?: string) => {
    pushToast({
      title,
      message: message ?? '',
      tone: 'info',
      durationMs: 3200,
    });
  }, []);

  const notifyError = useCallback((title: string, message?: string) => {
    pushToast({
      title,
      message: message ?? 'Проверьте данные и повторите попытку',
      tone: 'warning',
      durationMs: 4200,
    });
  }, []);

  const navigateToRoute = useCallback((nextRoute: AppRoute) => {
    setAppRoute(nextRoute);
    const targetPath = nextRoute === 'admin' ? '/admin' : '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setAppRoute(resolveRouteFromPath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Apply isolated RESTAVO Admin theme CSS vars
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', adminTheme.mode === 'dark');
    const vars = buildAdminCssVars(adminTheme);
    Object.entries(vars).forEach(([key, value]) => {
      root.style.setProperty(key, value);
    });
    try {
      localStorage.setItem('restavo_admin_theme_v1', JSON.stringify(adminTheme));
    } catch {
      // ignore storage errors
    }
  }, [adminTheme]);

  // Global Cmd+K / Ctrl+K shortcut inside authenticated admin
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && authUser && appRoute === 'admin') {
        e.preventDefault();
        setQuickSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [authUser, appRoute]);

  // Guard active section when role changes (wait until admin auth hydration completes!)
  useEffect(() => {
    if (isHydratingAdmin || !authUser) return;
    if (effectiveRole === 'BRANCH_MANAGER') {
      const hasCustomPerms =
        !previewRoleOverride &&
        !viewAsOwner &&
        Array.isArray(authUser.effectivePermissions) &&
        authUser.effectivePermissions.length > 0;
      if (
        !hasCustomPerms &&
        activeSection !== 'orders' &&
        activeSection !== 'products' &&
        activeSection !== 'dashboard' &&
        activeSection !== 'reservations'
      ) {
        applyActiveSection('orders', true);
      }
      if (selectedBranchId === 'all' && currentManagerBranchIds[0]) {
        setSelectedBranchId(currentManagerBranchIds[0]);
      }
    } else if (
      effectiveRole === 'OWNER' &&
      (activeSection === 'superadmin' ||
        activeSection === 'integrations' ||
        activeSection === 'design' ||
        activeSection === 'icons')
    ) {
      applyActiveSection('dashboard', true);
    }
  }, [
    isHydratingAdmin,
    authUser,
    effectiveRole,
    previewRoleOverride,
    viewAsOwner,
    activeSection,
    selectedBranchId,
    currentManagerBranchIds,
    applyActiveSection,
  ]);

  const hasPublicHydratedRef = useRef<boolean>(Boolean(INITIAL_SSR_PUBLIC));

  const refreshPublicStorefront = useCallback(async () => {
    if (!hasPublicHydratedRef.current) {
      setIsHydratingPublic(true);
    }
    try {
      const data = await apiRequest<{
        branches: Branch[];
        categories: Category[];
        products: Product[];
        modifierGroups: ModifierGroup[];
        promotions: PromotionRule[];
        pages: ContentPage[];
        storefrontConfig: StorefrontConfig;
        brandSettings: Partial<BrandSettings>;
        bonusProgram?: Partial<BonusProgramConfig>;
      }>('/api/public/storefront');

      // Only overwrite full admin state when not signed in; otherwise keep public fields fresh
      setBranchesState((prev) => (prev.length === 0 || !getAuthToken() ? data.branches.map((b) => ({ ...b, telegramChatId: b.telegramChatId ?? '' })) : prev));
      setCategoriesState((prev) => (prev.length === 0 || !getAuthToken() ? data.categories : prev));
      setProductsState((prev) => (prev.length === 0 || !getAuthToken() ? data.products : prev));
      setModifierGroupsState((prev) => (prev.length === 0 || !getAuthToken() ? data.modifierGroups : prev));
      setPromotionsState((prev) => (prev.length === 0 || !getAuthToken() ? data.promotions : prev));
      setPagesState((prev) => (prev.length === 0 || !getAuthToken() ? data.pages : prev));
      setStorefrontConfigState(data.storefrontConfig);
      writeCachedStorefrontConfig(data.storefrontConfig);
      setBrandSettingsState((prev) => ({ ...prev, ...data.brandSettings }));
      if (data.bonusProgram) {
        setBonusProgramState((prev) => ({ ...prev, ...data.bonusProgram }));
      }
    } catch (err) {
      console.error('Failed to load public storefront:', err);
    } finally {
      hasPublicHydratedRef.current = true;
      setIsHydratingPublic(false);
    }
  }, []);

  const refreshAdminWorkspace = useCallback(async () => {
    if (!getAuthToken()) return;
    setIsHydratingAdmin(true);
    try {
      const res = await apiRequest<{
        user: AuthUserSession;
        integrationsStatus?: IntegrationsRuntimeStatus;
        data: {
          branches: Branch[];
          categories: Category[];
          products: Product[];
          modifierGroups: ModifierGroup[];
          orders: Order[];
          promotions: PromotionRule[];
          bonusProgram: BonusProgramConfig;
          rfmThresholds: RfmThresholds;
          customers: Customer[];
          campaigns: MarketingCampaign[];
          pages: ContentPage[];
          storefrontConfig: StorefrontConfig;
          brandSettings: BrandSettings;
          team: TeamMember[];
          license: LicenseState;
          saSecrets: SuperAdminSecrets | null;
          appLogs: AppLogEntry[];
          telegramNotifications?: TelegramNotificationRecord[];
        };
      }>('/api/admin/bootstrap', { auth: true });

      setAuthUser(res.user);
      if (res.integrationsStatus) setIntegrationsStatus(res.integrationsStatus);
      setBranchesState(res.data.branches);
      setCategoriesState(res.data.categories);
      setProductsState(res.data.products);
      setModifierGroupsState(res.data.modifierGroups);
      setOrders(res.data.orders);
      setPromotionsState(res.data.promotions);
      setBonusProgramState(res.data.bonusProgram);
      setRfmThresholdsState(res.data.rfmThresholds);
      setCustomersState(res.data.customers);
      setCampaignsState(res.data.campaigns);
      setPagesState(res.data.pages);
      setStorefrontConfigState(res.data.storefrontConfig);
      writeCachedStorefrontConfig(res.data.storefrontConfig);
      setBrandSettingsState(res.data.brandSettings);
      writeCachedBrandSettings(res.data.brandSettings);
      setTeam(res.data.team);
      setLicenseState(res.data.license);
      if (res.data.saSecrets) setSaSecretsState(res.data.saSecrets);
      setAppLogs(res.data.appLogs);
      if (res.data.telegramNotifications) setTelegramNotifications(res.data.telegramNotifications);

      if (res.user.role === 'BRANCH_MANAGER' && res.data.branches[0]) {
        setSelectedBranchId(res.data.branches[0].id);
      }
    } catch (err) {
      console.error('Admin bootstrap error:', err);
      const status = (err as { status?: number })?.status;
      if (status === 401) {
        setAuthToken(null);
        setAuthUser(null);
      } else {
        notifyInfo('Ошибка загрузки данных', err instanceof Error ? err.message : 'Повторите вход');
      }
    } finally {
      setIsHydratingAdmin(false);
    }
  }, [notifyInfo]);

  const refreshTelegramNotifications = useCallback(async () => {
    if (!getAuthToken()) return;
    try {
      const res = await apiRequest<{ notifications: TelegramNotificationRecord[] }>(
        '/api/admin/telegram/notifications',
        { auth: true },
      );
      setTelegramNotifications(res.notifications);
    } catch {
      // non-fatal
    }
  }, []);

  const refreshCustomers = useCallback(async () => {
    if (!getAuthToken()) return;
    try {
      const res = await apiRequest<{ customers: Customer[] }>('/api/admin/customers', { auth: true });
      setCustomersState(res.customers);
    } catch {
      // non-fatal (e.g. BRANCH_MANAGER does not access global CRM)
    }
  }, []);

  const refreshAuthStatus = useCallback(async () => {
    try {
      const status = await apiRequest<{
        needsInitialSetup: boolean;
        hasEnvPasscode: boolean;
      }>('/api/auth/status');
      setAuthStatus({
        loading: false,
        needsInitialSetup: status.needsInitialSetup,
        hasEnvPasscode: status.hasEnvPasscode,
      });
    } catch {
      setAuthStatus({ loading: false, needsInitialSetup: false, hasEnvPasscode: false });
    }
  }, []);

  // Initial load: auth status + public storefront + restore persisted admin session
  useEffect(() => {
    refreshAuthStatus();
    refreshPublicStorefront();
    if (getAuthToken()) {
      void refreshAdminWorkspace();
    }
  }, [refreshAuthStatus, refreshPublicStorefront, refreshAdminWorkspace]);

  // Live storefront config/theme updates via public SSE without full reload or clearing cart/form state
  useEffect(() => {
    const onStorefrontUpdated = () => {
      if (getAuthToken()) return; // Admin workspace already syncs via its own stream
      void apiRequest<{
        storefrontConfig: StorefrontConfig;
        brandSettings: Partial<BrandSettings>;
      }>('/api/public/storefront')
        .then((data) => {
          setStorefrontConfigState(data.storefrontConfig);
      writeCachedStorefrontConfig(data.storefrontConfig);
          setBrandSettingsState((prev) => ({ ...prev, ...data.brandSettings }));
        })
        .catch(() => {
          // Keep current state intact on transient error
        });
    };
    window.addEventListener('restavo:storefront-updated', onStorefrontUpdated);
    return () => window.removeEventListener('restavo:storefront-updated', onStorefrontUpdated);
  }, []);

  // Always re-sync auth status when visiting /admin unauthenticated (handles newly added Secrets)
  useEffect(() => {
    if (appRoute === 'admin' && !authUser) {
      refreshAuthStatus();
    }
  }, [appRoute, authUser, refreshAuthStatus]);

  // Authenticated multi-device SSE stream with auto-reconnect and idempotent event handling
  const sseRetryTimer = useRef<number | null>(null);
  const lastSseEventIdRef = useRef<number>(0);
  useEffect(() => {
    if (!authUser || !getAuthToken()) {
      setSseConnected(false);
      lastSseEventIdRef.current = 0;
      return;
    }

    let closed = false;
    let source: EventSource | null = null;

    const trackEventSeq = (ev: Event) => {
      const msg = ev as MessageEvent;
      if (msg.lastEventId && /^\d+$/.test(msg.lastEventId)) {
        const parsed = Number(msg.lastEventId);
        if (parsed > lastSseEventIdRef.current) {
          lastSseEventIdRef.current = parsed;
        }
      }
    };

    const connect = async () => {
      if (closed || !getAuthToken()) return;
      try {
        const { ticket } = await apiRequest<{ ticket: string }>('/api/admin/sse-ticket', {
          method: 'POST',
          auth: true,
        });
        if (closed) return;

        const cursorQuery =
          lastSseEventIdRef.current > 0
            ? `&lastEventId=${encodeURIComponent(String(lastSseEventIdRef.current))}`
            : '';
        source = new EventSource(
          `/api/orders/stream?ticket=${encodeURIComponent(ticket)}${cursorQuery}`,
        );

        source.addEventListener('connected', (event) => {
          setSseConnected(true);
          try {
            const payload = JSON.parse((event as MessageEvent).data) as { latestSeq?: number };
            if (
              typeof payload.latestSeq === 'number' &&
              payload.latestSeq > lastSseEventIdRef.current &&
              lastSseEventIdRef.current === 0
            ) {
              lastSseEventIdRef.current = payload.latestSeq;
            }
          } catch {
            // ignore malformed payload
          }
        });
        source.addEventListener('heartbeat', () => {
          setSseConnected(true);
        });
        source.addEventListener('resync_required', (event) => {
          try {
            const payload = JSON.parse((event as MessageEvent).data) as { latestSeq?: number };
            if (typeof payload.latestSeq === 'number' && payload.latestSeq > 0) {
              lastSseEventIdRef.current = payload.latestSeq;
            }
          } catch {
            // ignore
          }
          refreshAdminWorkspace();
        });
        source.addEventListener('session_revoked', () => {
          closed = true;
          setSseConnected(false);
          source?.close();
          setAuthToken(null);
          setAuthUser(null);
          pushToast({
            title: 'Сессия завершена',
            message: 'Права доступа или статус учётной записи были изменены. Войдите снова.',
            tone: 'warning',
            durationMs: 5000,
          });
        });
        source.addEventListener('order:created', (event) => {
          trackEventSeq(event);
          try {
            const incoming = JSON.parse((event as MessageEvent).data) as Order;
            // Idempotent insert: guard against duplicate broadcasts or reconnect races
            setOrders((prev) =>
              prev.some((o) => o.id === incoming.id) ? prev : [incoming, ...prev],
            );
            setLastRemoteOrderTimestamp(Date.now());
            pushToast({
              title: `Новый заказ ${incoming.orderNumber}`,
              message: `${incoming.customerName} · ${incoming.total.toLocaleString('ru-RU')} ₽`,
              tone: 'success',
              durationMs: 3800,
            });
          } catch {
            // ignore malformed event
          }
        });
        source.addEventListener('order:updated', (event) => {
          trackEventSeq(event);
          try {
            const updated = JSON.parse((event as MessageEvent).data) as Order;
            setOrders((prev) => {
              const exists = prev.some((o) => o.id === updated.id);
              return exists
                ? prev.map((o) => (o.id === updated.id ? updated : o))
                : [updated, ...prev];
            });
          } catch {
            // ignore malformed event
          }
        });
        source.addEventListener('catalog:updated', (event) => {
          trackEventSeq(event);
          refreshAdminWorkspace();
        });
        source.addEventListener('branches:updated', (event) => {
          trackEventSeq(event);
          refreshAdminWorkspace();
        });
        source.addEventListener('telegram:updated', (event) => {
          trackEventSeq(event);
          refreshTelegramNotifications();
        });
        source.addEventListener('customers:updated', (event) => {
          trackEventSeq(event);
          refreshCustomers();
        });
        source.addEventListener('marketing:updated', (event) => {
          trackEventSeq(event);
          refreshAdminWorkspace();
        });
        source.addEventListener('logistics:updated', (event) => {
          trackEventSeq(event);
          refreshAdminWorkspace();
        });
        source.addEventListener('logistics:sla_breach', (event) => {
          trackEventSeq(event);
          refreshAdminWorkspace();
        });
        source.addEventListener('templates:updated', () => {
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('restavo:templates-updated'));
          }
        });

        source.onerror = () => {
          setSseConnected(false);
          source?.close();
          if (!closed) {
            sseRetryTimer.current = window.setTimeout(() => {
              connect();
            }, 3500);
          }
        };
      } catch {
        setSseConnected(false);
        if (!closed) {
          sseRetryTimer.current = window.setTimeout(() => {
            connect();
          }, 5000);
        }
      }
    };

    connect();

    return () => {
      closed = true;
      if (sseRetryTimer.current) window.clearTimeout(sseRetryTimer.current);
      source?.close();
    };
  }, [authUser, refreshAdminWorkspace, refreshTelegramNotifications, refreshCustomers]);

  // ---------------- AUTH ACTIONS ----------------

  const setupInitialAdmin = async (input: { name: string; email: string; password: string }) => {
    try {
      const res = await apiRequest<{ token: string; user: AuthUserSession }>('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      setAuthToken(res.token);
      setAuthUser(res.user);
      setAuthStatus((prev) => ({
        loading: false,
        needsInitialSetup: false,
        hasEnvPasscode: prev.hasEnvPasscode,
      }));
      setPreviewRoleOverride(null);
      setViewAsOwner(false);
      setSsoSession({
        active: true,
        actorEmail: res.user.email,
        actorName: res.user.name,
        jti: 'initial-setup',
        verifiedAt: formatNowHHMM(),
      });
      await refreshAdminWorkspace();
      notifySuccess('Супер-администратор создан', `Вы вошли как ${res.user.email}`);
    } catch (err) {
      await refreshAuthStatus();
      throw err;
    }
  };

  const loginWithCredentials = async (input: { email: string; password: string }) => {
    const res = await apiRequest<
      | {
          status?: 'authenticated';
          token: string;
          sessionId?: string;
          user: AuthUserSession;
          mfaEnrollmentRecommended?: boolean;
        }
      | {
          status: 'mfa_required';
          challengeToken: string;
          expiresAt: string;
          user: { email: string; name: string; role: UserRole };
        }
    >('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    });

    if (res.status === 'mfa_required' && 'challengeToken' in res) {
      return {
        status: 'mfa_required' as const,
        challengeToken: res.challengeToken,
        expiresAt: res.expiresAt,
        user: res.user,
      };
    }

    const authRes = res as {
      token: string;
      user: AuthUserSession;
      mfaEnrollmentRecommended?: boolean;
    };
    setAuthToken(authRes.token);
    setAuthUser(authRes.user);
    setPreviewRoleOverride(null);
    setViewAsOwner(false);
    if (authRes.user.role === 'SUPER_ADMIN') {
      setSsoSession({
        active: true,
        actorEmail: authRes.user.email,
        actorName: authRes.user.name,
        jti: 'password-auth',
        verifiedAt: formatNowHHMM(),
      });
    }
    await refreshAdminWorkspace();
    notifySuccess('Вход выполнен', `${authRes.user.name} (${authRes.user.role})`);
    if (authRes.mfaEnrollmentRecommended && !authRes.user.mfaEnabled) {
      notifyInfo(
        'Рекомендуется подключить 2FA (TOTP)',
        'Откройте раздел «Команда» → «Моя 2FA», чтобы защитить учётную запись.',
      );
    }
    return { status: 'authenticated' as const };
  };

  const verifyMfaLogin = async (challengeToken: string, code: string) => {
    const res = await apiRequest<{
      status: 'authenticated';
      token: string;
      sessionId: string;
      user: AuthUserSession;
      usedRecoveryCode?: boolean;
    }>('/api/v1/auth/mfa/verify', {
      method: 'POST',
      body: JSON.stringify({ challengeToken, code }),
    });
    setAuthToken(res.token);
    setAuthUser(res.user);
    setPreviewRoleOverride(null);
    setViewAsOwner(false);
    if (res.user.role === 'SUPER_ADMIN') {
      setSsoSession({
        active: true,
        actorEmail: res.user.email,
        actorName: res.user.name,
        jti: 'mfa-verified',
        verifiedAt: formatNowHHMM(),
      });
    }
    await refreshAdminWorkspace();
    notifySuccess(
      '2FA подтверждена',
      res.usedRecoveryCode
        ? `${res.user.name}: выполнен вход по одноразовому резервному коду`
        : `${res.user.name} (${res.user.role})`,
    );
  };

  const acceptStaffInvitation = async (input: {
    inviteToken: string;
    password: string;
    name?: string;
  }) => {
    const res = await apiRequest<{
      status: 'authenticated';
      token: string;
      sessionId: string;
      user: AuthUserSession;
    }>('/api/v1/auth/invites/accept', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    setAuthToken(res.token);
    setAuthUser(res.user);
    setPreviewRoleOverride(null);
    setViewAsOwner(false);
    await refreshAdminWorkspace();
    notifySuccess('Приглашение принято', `Добро пожаловать, ${res.user.name}`);
  };

  const confirmStepUp = async (input: { password?: string; code?: string }) => {
    const res = await apiRequest<{ ok: boolean; stepUpActive: boolean; stepUpExpiresAt: string }>(
      '/api/v1/auth/step-up',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
    setAuthUser((prev) => (prev ? { ...prev, stepUpActive: true } : prev));
    notifySuccess('Подтверждение Step-Up активно', 'Доступ к критичным операциям открыт.');
    return res.stepUpExpiresAt;
  };

  const logout = () => {
    if (getAuthToken()) {
      void apiRequest('/api/v1/auth/logout', { method: 'POST', auth: true }).catch(() => null);
    }
    setAuthToken(null);
    setAuthUser(null);
    setPreviewRoleOverride(null);
    setViewAsOwner(false);
    setSseConnected(false);
    setSsoSession((prev) => ({ ...prev, active: false }));
    setActiveSection('dashboard');
    notifyInfo('Вы вышли из системы', 'Серверная сессия и SSE-поток завершены');
  };

  const loginWithSsoToken = async (token: string) => {
    const trimmed = token.trim();
    if (!trimmed) {
      throw new Error('Вставьте подписанный Ed25519 SSO-токен от центральной платформы.');
    }
    const verified = await apiRequest<{
      ok: boolean;
      actorEmail: string;
      actorName: string;
      sessionRole?: UserRole;
      reason?: string;
      jti: string;
      token: string;
      user: AuthUserSession;
    }>('/api/v1/restavo/sso/verify', {
      method: 'POST',
      body: JSON.stringify({ token: trimmed }),
    });

    setAuthToken(verified.token);
    setAuthUser(verified.user);
    setPreviewRoleOverride(null);
    setViewAsOwner(false);
    setSsoSession({
      active: true,
      actorEmail: verified.actorEmail,
      actorName: verified.actorName,
      jti: verified.jti,
      verifiedAt: formatNowHHMM(),
    });
    await refreshAdminWorkspace();
    notifySuccess(
      'Центральный Ed25519 SSO подтверждён',
      `Открыта сессия ${verified.sessionRole ?? verified.user.role} (${verified.actorEmail})`,
    );
  };

  const exitSuperAdmin = () => {
    if (authUser?.authMethod === 'ed25519_sso') {
      logout();
      return;
    }
    setViewAsOwner(true);
    if (activeSection === 'superadmin') setActiveSection('dashboard');
    notifyInfo('Режим поддержки скрыт', 'Активирован просмотр глазами владельца');
  };

  const setRole = (nextRole: UserRole) => {
    // Only SUPER_ADMIN can preview other roles in UI
    if (authUser?.role !== 'SUPER_ADMIN') return;
    setPreviewRoleOverride(nextRole === authUser.role ? null : nextRole);
    setViewAsOwner(false);
    if (nextRole === 'BRANCH_MANAGER') {
      setSelectedBranchId(currentManagerBranchIds[0] ?? 'br-nevsky');
      setActiveSection('orders');
    } else {
      setSelectedBranchId('all');
    }
  };

  // ---------------- PERSISTENT STATE WRAPPERS ----------------

  const persistAsync = useCallback(
    async (url: string, body: Record<string, unknown>, method: 'PUT' | 'POST' = 'PUT') => {
      if (!getAuthToken()) return;
      try {
        await apiRequest(url, { method, auth: true, body: JSON.stringify(body) });
      } catch (err) {
        console.error(`Failed to persist ${url}:`, err);
        notifyInfo('Ошибка сохранения', err instanceof Error ? err.message : 'Проверьте соединение');
      }
    },
    [notifyInfo],
  );

  const setProducts: React.Dispatch<React.SetStateAction<Product[]>> = useCallback(
    (updater) => {
      setProductsState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        void persistAsync('/api/admin/products', { products: next });
        return next;
      });
    },
    [persistAsync],
  );

  const setCategories: React.Dispatch<React.SetStateAction<Category[]>> = useCallback(
    (updater) => {
      setCategoriesState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        void persistAsync('/api/admin/categories', { categories: next });
        return next;
      });
    },
    [persistAsync],
  );

  const setModifierGroups: React.Dispatch<React.SetStateAction<ModifierGroup[]>> = useCallback(
    (updater) => {
      setModifierGroupsState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        void persistAsync('/api/admin/modifiers', { modifierGroups: next });
        return next;
      });
    },
    [persistAsync],
  );

  const setBranches: React.Dispatch<React.SetStateAction<Branch[]>> = useCallback(
    (updater) => {
      setBranchesState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        void persistAsync('/api/admin/branches', { branches: next });
        return next;
      });
    },
    [persistAsync],
  );

  const setPromotions: React.Dispatch<React.SetStateAction<PromotionRule[]>> = useCallback(
    (updater) => {
      setPromotionsState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        void persistAsync('/api/admin/marketing', { promotions: next });
        return next;
      });
    },
    [persistAsync],
  );

  const setBonusProgram: React.Dispatch<React.SetStateAction<BonusProgramConfig>> = useCallback(
    (updater) => {
      setBonusProgramState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        void persistAsync('/api/admin/marketing', { bonusProgram: next });
        return next;
      });
    },
    [persistAsync],
  );

  const setRfmThresholds: React.Dispatch<React.SetStateAction<RfmThresholds>> = useCallback(
    (updater) => {
      setRfmThresholdsState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        void persistAsync('/api/admin/marketing', { rfmThresholds: next });
        return next;
      });
    },
    [persistAsync],
  );

  const setCustomers: React.Dispatch<React.SetStateAction<Customer[]>> = useCallback(
    (updater) => {
      setCustomersState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        void persistAsync('/api/admin/marketing', { customers: next });
        return next;
      });
    },
    [persistAsync],
  );

  const setCampaigns: React.Dispatch<React.SetStateAction<MarketingCampaign[]>> = useCallback(
    (updater) => {
      setCampaignsState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        void persistAsync('/api/admin/marketing', { campaigns: next });
        return next;
      });
    },
    [persistAsync],
  );

  const setPages: React.Dispatch<React.SetStateAction<ContentPage[]>> = useCallback(
    (updater) => {
      setPagesState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        void persistAsync('/api/admin/pages', { pages: next });
        return next;
      });
    },
    [persistAsync],
  );

  const syncStorefrontConfigLocal = useCallback((config: StorefrontConfig) => {
    setStorefrontConfigState(config);
    writeCachedStorefrontConfig(config);
  }, []);

  const setStorefrontConfig: React.Dispatch<React.SetStateAction<StorefrontConfig>> = useCallback(
    (updater) => {
      setStorefrontConfigState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        writeCachedStorefrontConfig(next);
        void persistAsync('/api/admin/storefront', { storefrontConfig: next });
        return next;
      });
    },
    [persistAsync],
  );

  const setBrandSettings: React.Dispatch<React.SetStateAction<BrandSettings>> = useCallback(
    (updater) => {
      setBrandSettingsState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        void persistAsync('/api/admin/settings', { brandSettings: next });
        return next;
      });
    },
    [persistAsync],
  );

  const setLicense: React.Dispatch<React.SetStateAction<LicenseState>> = useCallback(
    (updater) => {
      // ARC-165: License state is server-authoritative via signed Ed25519 leases; never PUT local overrides
      setLicenseState((prev) => (typeof updater === 'function' ? updater(prev) : updater));
    },
    [],
  );

  const setSaSecrets: React.Dispatch<React.SetStateAction<SuperAdminSecrets>> = useCallback(
    (updater) => {
      setSaSecretsState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        void persistAsync('/api/admin/superadmin', { saSecrets: next });
        return next;
      });
    },
    [persistAsync],
  );

  const appendLog = useCallback(
    (level: AppLogEntry['level'], source: string, message: string) => {
      const d = new Date();
      const ts = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
      setAppLogs((prev) => [{ id: `log-${Date.now()}`, timestamp: ts, level, source, message }, ...prev].slice(0, 80));
      void persistAsync('/api/admin/logs', { level, source, message }, 'POST');
    },
    [persistAsync],
  );

  // ---------------- TEAM USER CREATION ----------------

  const createTeamUser = async (input: {
    name: string;
    email: string;
    password: string;
    role: UserRole;
    branchIds: string[];
  }) => {
    const res = await apiRequest<{ team: TeamMember[] }>('/api/admin/team/users', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
    setTeam(res.team);
    notifySuccess('Сотрудник создан', `${input.name} теперь может войти в админ-панель`);
  };

  const toggleTeamUserActive = async (memberId: string, nextActive: boolean) => {
    const res = await apiRequest<{ team: TeamMember[] }>(`/api/admin/team/users/${memberId}`, {
      method: 'PATCH',
      auth: true,
      body: JSON.stringify({ active: nextActive }),
    });
    setTeam(res.team);
    notifySuccess(nextActive ? 'Доступ восстановлен' : 'Сотрудник заблокирован');
  };

  // ---------------- SERVER-BACKED ORDER MUTATIONS ----------------

  const advanceOrderStatus = (orderId: string, nextStatus: OrderStatus, note?: string) => {
    const snapshot = orders;
    const time = formatNowHHMM();
    const actor = authUser?.name ?? 'Оператор';
    setOrders((prev) =>
      prev.map((order) =>
        order.id !== orderId
          ? order
          : {
              ...order,
              status: nextStatus,
              history: [
                ...order.history,
                { id: `ev-${Date.now()}`, status: nextStatus, at: time, actorName: actor, note },
              ],
            },
      ),
    );
    apiRequest<{ order: Order }>(`/api/admin/orders/${orderId}/status`, {
      method: 'PATCH',
      auth: true,
      body: JSON.stringify({ status: nextStatus, note }),
    })
      .then((res) => {
        setOrders((prev) => prev.map((o) => (o.id === res.order.id ? res.order : o)));
      })
      .catch((err) => {
        setOrders(snapshot);
        notifyInfo('Не удалось обновить статус', err instanceof Error ? err.message : '');
      });
  };

  const cancelOrder = (orderId: string, reason: string) => {
    const snapshot = orders;
    apiRequest<{ order: Order }>(`/api/admin/orders/${orderId}/cancel`, {
      method: 'POST',
      auth: true,
      body: JSON.stringify({ reason }),
    })
      .then((res) => {
        setOrders((prev) => prev.map((o) => (o.id === res.order.id ? res.order : o)));
        notifyInfo('Заказ отменён', reason);
      })
      .catch((err) => {
        setOrders(snapshot);
        notifyInfo('Не удалось отменить заказ', err instanceof Error ? err.message : '');
      });
  };

  const transferOrderBranch = (orderId: string, newBranchId: string) => {
    const snapshot = orders;
    const target = branches.find((b) => b.id === newBranchId);
    apiRequest<{ order: Order }>(`/api/admin/orders/${orderId}/transfer`, {
      method: 'PATCH',
      auth: true,
      body: JSON.stringify({ branchId: newBranchId }),
    })
      .then((res) => {
        setOrders((prev) => prev.map((o) => (o.id === res.order.id ? res.order : o)));
        notifySuccess('Заказ перенаправлен', `Новый филиал: ${target?.name ?? newBranchId}`);
      })
      .catch((err) => {
        setOrders(snapshot);
        notifyInfo('Не удалось перенаправить заказ', err instanceof Error ? err.message : '');
      });
  };

  const createIncomingOrder = async (
    draft: Omit<Order, 'id' | 'orderNumber' | 'createdAt' | 'slaMinutes' | 'history'>,
  ): Promise<Order | null> => {
    try {
      const res = await apiRequest<{ order: Order }>('/api/admin/orders/test', {
        method: 'POST',
        auth: true,
        body: JSON.stringify(draft),
      });
      setOrders((prev) =>
        prev.some((o) => o.id === res.order.id) ? prev : [res.order, ...prev],
      );
      return res.order;
    } catch (err) {
      notifyInfo('Ошибка создания заказа', err instanceof Error ? err.message : '');
      return null;
    }
  };

  const recalculateRfmSegments = (thresholds: RfmThresholds) => {
    setRfmThresholdsState(thresholds);
    void apiV1
      .recalculateRfm(thresholds)
      .then(({ result }) => {
        setRfmThresholdsState(result.thresholds);
        void refreshCustomers();
        notifySuccess(
          'RFM-матрица пересчитана на сервере',
          `Проверено гостей: ${result.scannedCount}, изменили сегмент: ${result.updatedCount}`,
        );
      })
      .catch((err) => {
        notifyInfo(
          'Не удалось пересчитать RFM-сегменты',
          err instanceof Error ? err.message : undefined,
        );
      });
  };

  // ---------------- THEME ----------------

  const toggleAdminThemeMode = () => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.add('theme-switching');
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          document.documentElement.classList.remove('theme-switching');
        });
      });
    }
    setAdminTheme((prev) => ({ ...prev, mode: prev.mode === 'light' ? 'dark' : 'light' }));
  };

  const applyAdminPreset = (presetId: string) => {
    const found = ADMIN_THEME_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setAdminTheme((prev) => ({
      ...prev,
      presetId: found.id,
      customAccent: found.accent,
      lightTokens: { ...prev.lightTokens, accent: found.accent, accentHover: found.accentHoverLight },
      darkTokens: { ...prev.darkTokens, accent: found.accent, accentHover: found.accentHoverDark },
    }));
    notifySuccess('Палитра админки обновлена', `Применена тема «${found.name}» (витрина не затронута)`);
  };

  const setAdminCustomAccent = (hex: string) => {
    setAdminTheme((prev) => ({
      ...prev,
      customAccent: hex,
      lightTokens: { ...prev.lightTokens, accent: hex, accentHover: hex },
      darkTokens: { ...prev.darkTokens, accent: hex, accentHover: hex },
    }));
  };

  const updateAdminThemeTokens = (mode: 'light' | 'dark', patch: Partial<AdminThemeSettings['lightTokens']>) => {
    setAdminTheme((prev) => ({
      ...prev,
      lightTokens: mode === 'light' ? { ...prev.lightTokens, ...patch } : prev.lightTokens,
      darkTokens: mode === 'dark' ? { ...prev.darkTokens, ...patch } : prev.darkTokens,
    }));
  };

  const sendBranchTelegramTest = async (branchId: string) => {
    const res = await apiRequest<{ notification: TelegramNotificationRecord }>('/api/admin/telegram/test', {
      method: 'POST',
      auth: true,
      body: JSON.stringify({ branchId }),
    });
    setTelegramNotifications((prev) => [res.notification, ...prev]);
    notifySuccess(
      res.notification.mode === 'live' ? 'Отправлено в Telegram' : 'Сохранено в Telegram Outbox',
      res.notification.mode === 'live'
        ? `Филиал: ${res.notification.branchName}`
        : 'Превью карточки доступно в журнале Outbox (добавьте TELEGRAM_BOT_TOKEN для реальной отправки)',
    );
  };

  const registerTelegramWebhook = async () => {
    const res = await apiRequest<{ ok: boolean; webhookUrl: string; message: string }>(
      '/api/admin/telegram/register-webhook',
      {
        method: 'POST',
        auth: true,
      },
    );
    return res;
  };

  const simulateTelegramInlineAction = async (callbackData: string) => {
    const res = await apiRequest<{ order: Order; notification: TelegramNotificationRecord | null }>(
      '/api/admin/telegram/simulate-callback',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify({ callbackData }),
      },
    );
    setOrders((prev) => prev.map((o) => (o.id === res.order.id ? res.order : o)));
    if (res.notification) {
      setTelegramNotifications((prev) =>
        prev.map((n) => (n.id === res.notification!.id ? res.notification! : n)),
      );
    }
    notifySuccess(`Telegram inline: ${res.order.orderNumber}`, `Новый статус: ${res.order.status}`);
  };

  const adjustCustomerBonus = async (
    customerId: string,
    delta: number,
    reason: string,
  ): Promise<{ customer: Customer; transaction: BonusTransaction } | null> => {
    try {
      const res = await apiRequest<{ customer: Customer; transaction: BonusTransaction }>(
        `/api/admin/customers/${encodeURIComponent(customerId)}/bonus`,
        {
          method: 'POST',
          auth: true,
          body: JSON.stringify({ delta, reason }),
        },
      );
      setCustomersState((prev) => prev.map((c) => (c.id === res.customer.id ? res.customer : c)));
      return res;
    } catch (err) {
      notifyInfo('Ошибка корректировки бонусов', err instanceof Error ? err.message : 'Повторите попытку');
      return null;
    }
  };

  const fetchCustomerLedger = async (
    customerId: string,
  ): Promise<{
    customer: Customer;
    transactions: BonusTransaction[];
    orders: GuestOrderSummary[];
    lots?: BonusLotRecord[];
    tierOverrides?: LoyaltyTierOverrideRecord[];
  } | null> => {
    try {
      return await apiRequest<{
        customer: Customer;
        transactions: BonusTransaction[];
        orders: GuestOrderSummary[];
        lots?: BonusLotRecord[];
        tierOverrides?: LoyaltyTierOverrideRecord[];
      }>(`/api/admin/customers/${encodeURIComponent(customerId)}/transactions`, { auth: true });
    } catch {
      return null;
    }
  };

  return (
    <PlatformContext.Provider
      value={{
        appRoute,
        navigateToRoute,
        authUser,
        authStatus,
        isHydratingAdmin,
        isHydratingPublic,
        sseConnected,
        lastRemoteOrderTimestamp,
        setupInitialAdmin,
        loginWithCredentials,
        verifyMfaLogin,
        acceptStaffInvitation,
        confirmStepUp,
        logout,
        refreshPublicStorefront,
        refreshAdminWorkspace,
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
        ssoSession,
        loginWithSsoToken,
        exitSuperAdmin,
        storefrontOpen,
        setStorefrontOpen,
        quickSearchOpen,
        setQuickSearchOpen,
        adminTheme,
        toggleAdminThemeMode,
        applyAdminPreset,
        setAdminCustomAccent,
        updateAdminThemeTokens,
        brandSettings,
        setBrandSettings,
        branches,
        setBranches,
        categories,
        setCategories,
        products,
        setProducts,
        modifierGroups,
        setModifierGroups,
        orders,
        setOrders,
        promotions,
        setPromotions,
        bonusProgram,
        setBonusProgram,
        rfmThresholds,
        setRfmThresholds,
        customers,
        setCustomers,
        campaigns,
        setCampaigns,
        pages,
        setPages,
        storefrontConfig,
        setStorefrontConfig,
        syncStorefrontConfigLocal,
        team,
        setTeam,
        createTeamUser,
        toggleTeamUserActive,
        license,
        setLicense,
        saSecrets,
        setSaSecrets,
        appLogs,
        appendLog,
        integrationsStatus,
        telegramNotifications,
        refreshTelegramNotifications,
        sendBranchTelegramTest,
        registerTelegramWebhook,
        simulateTelegramInlineAction,
        advanceOrderStatus,
        cancelOrder,
        transferOrderBranch,
        createIncomingOrder,
        recalculateRfmSegments,
        adjustCustomerBonus,
        fetchCustomerLedger,
        notifySuccess,
        notifyInfo,
        notifyError,
      }}
    >
      {children}
    </PlatformContext.Provider>
  );
}

export function usePlatform() {
  const ctx = useContext(PlatformContext);
  if (!ctx) throw new Error('usePlatform must be used within PlatformProvider');
  return ctx;
}
