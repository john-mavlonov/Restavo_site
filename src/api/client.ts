import type {
  AnalyticsPeriodKey,
  AnalyticsSnapshotBuildResult,
  AnalyticsSummarySnapshot,
  ApiDiagnosticsPayload,
  ApiErrorCategory,
  ApiFieldError,
  ApiPlatformConfig,
  DailyAnalyticsSnapshotRecord,
  FinancialReportResponse,
  BackgroundJobRecord,
  BonusLedgerEntryRecord,
  BonusLedgerEntryType,
  BonusLotRecord,
  BonusMassAdjustPreviewItem,
  BonusMassAdjustResult,
  BonusProgramConfig,
  BonusReconciliationReport,
  Branch,
  BranchKitchenLoadSnapshot,
  BulkProductExecuteResult,
  BulkProductOperationInput,
  BulkProductPreviewResult,
  Customer,
  CustomerAddressRecord,
  GuestInboxResponse,
  GuestProfileSnapshot,
  GuestReferralSummary,
  ReferralProgramPolicy,
  ReferralRedemptionRecord,
  BranchStockLimitRecord,
  CashShiftMovementRecord,
  CashShiftMovementType,
  CashShiftRecord,
  KdsBoardResponse,
  KdsItemStatus,
  KitchenStationRecord,
  OrderKdsItemRecord,
  BranchTableRecord,
  CmsMenuItemRecord,
  CmsMenuSlot,
  CmsNavigationMenuRecord,
  CmsRedirectRecord,
  CmsRouteResolutionResult,
  CmsSharedBlockCategory,
  CmsSharedBlockRecord,
  PublicTableContext,
  QualityCompensationType,
  QualityIncidentCategory,
  QualityIncidentRecord,
  QualityIncidentSeverity,
  QualityIncidentStatus,
  QualityOverviewResponse,
  TableServiceCallRecord,
  TableServiceCallType,
  CampaignAttributionReport,
  CampaignAudiencePreview,
  CampaignDeliveryRecord,
  CartCheckoutPolicy,
  CartRevalidateResponse,
  CatalogCollectionPreview,
  CatalogCollectionRecord,
  CatalogImportConflictPolicy,
  CatalogImportFieldKey,
  CatalogImportJobRecord,
  CatalogImportPreviewResult,
  CatalogIoFormat,
  CatalogRecommendationsConfig,
  CatalogSortingConfig,
  CatalogYmlFeedConfigView,
  CollectionMatchMode,
  CollectionMode,
  CollectionRule,
  CollectionSchedule,
  EntityDependencyMap,
  ProductPopularityStatRecord,
  RecommendationEngineRuleConfig,
  RecommendationKind,
  ResolvedRecommendationsResult,
  CheckoutConfirmResponse,
  CheckoutPolicyConfig,
  CheckoutQuoteSnapshot,
  CourierRecord,
  CourierStatus,
  CourierVehicleType,
  CustomerIdentityRecord,
  FulfillmentType,
  GeoRoutingSimulationResult,
  GuestAuthMethod,
  GuestSessionRecord,
  IdempotencyStats,
  InstanceIdentityRecord,
  LicenseControlPlaneSnapshot,
  LicenseEffectiveStatus,
  LicenseEmergencyOverride,
  LicenseLeaseRecord,
  LogisticsOverviewResponse,
  LoyaltyTierOverrideRecord,
  LoyaltyTierSimulationResult,
  ManualOrderPricePolicy,
  MarketingCampaign,
  MarketingCampaignChannel,
  MfaEnrollmentStartResponse,
  MfaStatusView,
  ModifierAiSuggestionResult,
  ModifierConfigDiagnostic,
  ModifierDisplaySettings,
  ModifierGroup,
  ModifierGroupListItem,
  ModifierGroupUsageMap,
  ModifierSimulationRequest,
  ModifierSimulationResult,
  Order,
  OrderDispatchRecord,
  OrderPaymentRecoveryResponse,
  OrderRevisionRecord,
  OrderSourceChannel,
  OnlinePaymentProvider,
  PaginatedResponse,
  PaymentAccountMode,
  PaymentAccountRecord,
  PaymentMethod,
  PaymentMethodsConfig,
  PaymentReconcileResult,
  PaymentSessionInfo,
  PaymentWebhookLogRecord,
  PermissionKey,
  PermissionSimulationResult,
  PreorderSlotOption,
  ComboAppliedSummary,
  ComboPartialRefundPreview,
  ComboSetRecord,
  Product,
  PromotionAiDraftResult,
  PromotionCompatibilityMatrixConfig,
  PromotionRedemptionRecord,
  PromotionRule,
  PromotionSimulationResult,
  PromotionTemplateDefinition,
  PromotionWithStats,
  RbacCatalogPayload,
  RbacRoleLimits,
  RbacRoleRecord,
  RbacUserOverrideRecord,
  RefundOperationItemInput,
  RefundOperationRecord,
  RepeatOrderResponse,
  RfmRecalculationResult,
  RfmSegment,
  RfmSummaryResponse,
  RfmThresholds,
  SecurityAnomalyCategory,
  SecurityAnomalyEvent,
  SecurityDefenseConfig,
  SecurityPolicyConfig,
  SlaWatchdogRunResult,
  SmsDeliveryLogRecord,
  SmsGatewayConfig,
  SsoTrustedKeyRecord,
  SsrfCheckResult,
  StaffInvitationView,
  StaffSessionView,
  ContentPage,
  ContentPageBlock,
  ContentPagePlacement,
  ContentPageRevisionRecord,
  GuestReview,
  MediaAssetRecord,
  OutgoingWebhookEventType,
  OutgoingWebhookRecord,
  PosOrderSyncRecord,
  PosSkuMappingRecord,
  PosSyncConfigView,
  PosSyncOverviewResponse,
  PosSyncProvider,
  SeoDiagnosticsReport,
  WebhookDeliveryRecord,
  WebhookDeliveryStatus,
  TeamMember,
  UserRole,
  VaultStatusSnapshot,
  WorkerOpsSnapshot,
  WorkerRuntimeConfig,
  PromoCodeKind,
  PromoCodeStatus,
  PromoCodeRecord,
  PromoCodeReservationRecord,
  PromoCodeImportResult,
  PersonalOfferPolicyConfig,
  CommunicationChannelSettings,
  ChannelReadinessSummary,
  WebPushSubscriptionRecord,
  AutomationTriggerEvent,
  AutomationStatus,
  AutomationConditionRule,
  AutomationStepNode,
  MarketingAutomationRecord,
  AutomationRunRecord,
  AutomationDryRunResult,
  StorefrontPersonalOffersResponse,
  TableReservationStatus,
  TableReservationSource,
  TableReservationRecord,
  PublicReservationAvailabilityResponse,
  PublicReservationSummary,
  AdminReservationsOverviewResponse,
} from '../types/domain';

export interface AuthUserSession {
  userId: string;
  email: string;
  name: string;
  role: UserRole;
  branchIds: string[];
  authMethod: 'password' | 'passcode' | 'ed25519_sso' | 'invitation';
  sessionId?: string;
  mfaVerified?: boolean;
  mfaEnabled?: boolean;
  stepUpActive?: boolean;
  effectivePermissions?: string[];
  effectiveRoleNames?: string[];
}

const ADMIN_SESSION_STORAGE_KEY = 'restavo_admin_session_token_v1';

function readPersistedAuthToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ADMIN_SESSION_STORAGE_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

let inMemoryToken: string | null = readPersistedAuthToken();

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      window.localStorage.setItem(ADMIN_SESSION_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function getAuthToken(): string | null {
  if (!inMemoryToken) {
    inMemoryToken = readPersistedAuthToken();
  }
  return inMemoryToken;
}

export interface ApiErrorDetails {
  code?: string;
  category?: ApiErrorCategory;
  requestId?: string;
  fieldErrors?: ApiFieldError[];
  warnings?: string[];
  context?: Record<string, unknown>;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  category?: ApiErrorCategory;
  requestId?: string;
  fieldErrors?: ApiFieldError[];
  warnings?: string[];
  context?: Record<string, unknown>;

  constructor(message: string, status: number, details: ApiErrorDetails = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = details.code;
    this.category = details.category;
    this.requestId = details.requestId;
    this.fieldErrors = details.fieldErrors;
    this.warnings = details.warnings;
    this.context = details.context;
  }
}

export interface ApiRequestOptions extends RequestInit {
  auth?: boolean;
  idempotencyKey?: string;
  expectedRevision?: number;
}

function parseErrorFromPayload(
  data: unknown,
  status: number,
  fallbackRequestId?: string,
): { message: string; details: ApiErrorDetails } {
  if (data && typeof data === 'object' && 'error' in data) {
    const rawErr = (data as { error?: unknown }).error;
    if (typeof rawErr === 'string' && rawErr) {
      return {
        message: rawErr,
        details: { requestId: fallbackRequestId },
      };
    }
    if (rawErr && typeof rawErr === 'object') {
      const structured = rawErr as {
        code?: string;
        category?: ApiErrorCategory;
        message?: string;
        requestId?: string;
        fieldErrors?: ApiFieldError[];
        warnings?: string[];
        context?: Record<string, unknown>;
      };
      return {
        message: structured.message || `Ошибка сервера (${status})`,
        details: {
          code: structured.code,
          category: structured.category,
          requestId: structured.requestId || fallbackRequestId,
          fieldErrors: structured.fieldErrors,
          warnings: structured.warnings,
          context: structured.context,
        },
      };
    }
  }
  return {
    message: `Ошибка сервера (${status})`,
    details: { requestId: fallbackRequestId },
  };
}

export async function apiRequest<T>(
  url: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const { auth = false, idempotencyKey, expectedRevision, headers, ...rest } = options;
  const mergedHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(headers as Record<string, string> | undefined),
  };

  if (auth && inMemoryToken) {
    mergedHeaders.Authorization = `Bearer ${inMemoryToken}`;
  }
  if (idempotencyKey) {
    mergedHeaders['Idempotency-Key'] = idempotencyKey;
  }
  if (expectedRevision !== undefined && Number.isInteger(expectedRevision) && expectedRevision > 0) {
    mergedHeaders['If-Match'] = `"rev-${expectedRevision}"`;
  }

  const response = await fetch(url, {
    ...rest,
    headers: mergedHeaders,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const headerRequestId = response.headers.get('X-Request-Id') ?? undefined;
    const { message, details } = parseErrorFromPayload(data, response.status, headerRequestId);
    throw new ApiError(message, response.status, details);
  }

  return data as T;
}

export const apiV1 = {
  getApiDiagnostics(filters?: { requestId?: string; code?: string; category?: string; limit?: number }) {
    const params = new URLSearchParams();
    if (filters?.requestId) params.set('requestId', filters.requestId);
    if (filters?.code) params.set('code', filters.code);
    if (filters?.category) params.set('category', filters.category);
    if (filters?.limit) params.set('limit', String(filters.limit));
    const qs = params.toString();
    return apiRequest<ApiDiagnosticsPayload>(
      `/api/v1/admin/ops/api-diagnostics${qs ? `?${qs}` : ''}`,
      { auth: true },
    );
  },

  getOpenApiSpec() {
    return apiRequest<Record<string, unknown>>('/api/v1/admin/ops/openapi.json', { auth: true });
  },

  updateApiSettings(config: ApiPlatformConfig) {
    return apiRequest<{ config: ApiPlatformConfig }>('/api/v1/admin/ops/api-settings', {
      method: 'PUT',
      auth: true,
      body: JSON.stringify(config),
    });
  },

  purgeExpiredIdempotency() {
    return apiRequest<{ purgedCount: number; idempotencyStats: IdempotencyStats }>(
      '/api/v1/admin/ops/idempotency/purge',
      { method: 'POST', auth: true },
    );
  },

  listProducts(query?: {
    page?: number;
    pageSize?: number;
    sort?: string;
    order?: 'asc' | 'desc';
    categoryId?: string;
    q?: string;
  }) {
    const params = new URLSearchParams();
    if (query?.page) params.set('page', String(query.page));
    if (query?.pageSize) params.set('pageSize', String(query.pageSize));
    if (query?.sort) params.set('sort', query.sort);
    if (query?.order) params.set('order', query.order);
    if (query?.categoryId) params.set('categoryId', query.categoryId);
    if (query?.q) params.set('q', query.q);
    const qs = params.toString();
    return apiRequest<PaginatedResponse<Product>>(`/api/v1/admin/products${qs ? `?${qs}` : ''}`, {
      auth: true,
    });
  },

  patchProduct(id: string, patch: Partial<Product>, expectedRevision?: number) {
    return apiRequest<{ product: Product }>(`/api/v1/admin/products/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      auth: true,
      expectedRevision,
      body: JSON.stringify(patch),
    });
  },

  listBranches(query?: { page?: number; pageSize?: number; sort?: string; order?: 'asc' | 'desc'; q?: string }) {
    const params = new URLSearchParams();
    if (query?.page) params.set('page', String(query.page));
    if (query?.pageSize) params.set('pageSize', String(query.pageSize));
    if (query?.sort) params.set('sort', query.sort);
    if (query?.order) params.set('order', query.order);
    if (query?.q) params.set('q', query.q);
    const qs = params.toString();
    return apiRequest<PaginatedResponse<Branch>>(`/api/v1/admin/branches${qs ? `?${qs}` : ''}`, {
      auth: true,
    });
  },

  patchBranch(
    id: string,
    patch: Partial<Omit<Branch, 'lat' | 'lon'>> & { lat?: number | null; lon?: number | null },
    expectedRevision?: number,
  ) {
    return apiRequest<{ branch: Branch }>(`/api/v1/admin/branches/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      auth: true,
      expectedRevision,
      body: JSON.stringify(patch),
    });
  },

  listOrders(query?: {
    page?: number;
    pageSize?: number;
    sort?: string;
    order?: 'asc' | 'desc';
    status?: string;
    branchId?: string;
    q?: string;
  }) {
    const params = new URLSearchParams();
    if (query?.page) params.set('page', String(query.page));
    if (query?.pageSize) params.set('pageSize', String(query.pageSize));
    if (query?.sort) params.set('sort', query.sort);
    if (query?.order) params.set('order', query.order);
    if (query?.status) params.set('status', query.status);
    if (query?.branchId) params.set('branchId', query.branchId);
    if (query?.q) params.set('q', query.q);
    const qs = params.toString();
    return apiRequest<PaginatedResponse<Order>>(`/api/v1/admin/orders${qs ? `?${qs}` : ''}`, {
      auth: true,
    });
  },

  getWorkerOps(filters?: { status?: string; queue?: string; limit?: number }) {
    const params = new URLSearchParams();
    if (filters?.status && filters.status !== 'all') params.set('status', filters.status);
    if (filters?.queue && filters.queue !== 'all') params.set('queue', filters.queue);
    if (filters?.limit) params.set('limit', String(filters.limit));
    const qs = params.toString();
    return apiRequest<WorkerOpsSnapshot>(`/api/v1/admin/ops/worker${qs ? `?${qs}` : ''}`, {
      auth: true,
    });
  },

  enqueueMaintenanceJob(jobType: string, priority?: number) {
    return apiRequest<{ job: BackgroundJobRecord }>('/api/v1/admin/ops/worker/jobs', {
      method: 'POST',
      auth: true,
      body: JSON.stringify({ jobType, ...(priority !== undefined ? { priority } : {}) }),
    });
  },

  retryWorkerJob(id: string) {
    return apiRequest<{ job: BackgroundJobRecord }>(
      `/api/v1/admin/ops/worker/jobs/${encodeURIComponent(id)}/retry`,
      { method: 'POST', auth: true },
    );
  },

  cancelWorkerJob(id: string) {
    return apiRequest<{ job: BackgroundJobRecord }>(
      `/api/v1/admin/ops/worker/jobs/${encodeURIComponent(id)}/cancel`,
      { method: 'POST', auth: true },
    );
  },

  updateWorkerConfig(patch: Partial<Omit<WorkerRuntimeConfig, 'schedules'>> & {
    schedules?: Partial<WorkerRuntimeConfig['schedules']>;
  }) {
    return apiRequest<{ config: WorkerRuntimeConfig }>('/api/v1/admin/ops/worker/config', {
      method: 'PUT',
      auth: true,
      body: JSON.stringify(patch),
    });
  },

  // Chapter 05 (ARC-156, ARC-160): Auth Lifecycle, MFA, Step-Up, Sessions, Invitations & Secret Vault
  verifyMfaLogin(challengeToken: string, code: string) {
    return apiRequest<{
      status: 'authenticated';
      token: string;
      sessionId: string;
      user: AuthUserSession;
      usedRecoveryCode?: boolean;
    }>('/api/v1/auth/mfa/verify', {
      method: 'POST',
      body: JSON.stringify({ challengeToken, code }),
    });
  },

  logoutSession() {
    return apiRequest<{ ok: boolean; revokedStreams: number }>('/api/v1/auth/logout', {
      method: 'POST',
      auth: true,
    });
  },

  confirmStepUp(input: { password?: string; code?: string }) {
    return apiRequest<{ ok: boolean; stepUpActive: boolean; stepUpExpiresAt: string }>(
      '/api/v1/auth/step-up',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  getMfaStatus() {
    return apiRequest<MfaStatusView>('/api/v1/auth/mfa/status', { auth: true });
  },

  startMfaEnrollment() {
    return apiRequest<MfaEnrollmentStartResponse>('/api/v1/auth/mfa/enroll/start', {
      method: 'POST',
      auth: true,
    });
  },

  confirmMfaEnrollment(secret: string, code: string) {
    return apiRequest<{ enabled: boolean; recoveryCodes: string[]; unusedRecoveryCodes: number }>(
      '/api/v1/auth/mfa/enroll/confirm',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify({ secret, code }),
      },
    );
  },

  disableMfa() {
    return apiRequest<{ enabled: boolean }>('/api/v1/auth/mfa/disable', {
      method: 'POST',
      auth: true,
    });
  },

  getSecurityPolicy() {
    return apiRequest<{ policy: SecurityPolicyConfig }>('/api/v1/admin/security/policy', {
      auth: true,
    });
  },

  updateSecurityPolicy(patch: Partial<SecurityPolicyConfig>) {
    return apiRequest<{ policy: SecurityPolicyConfig }>('/api/v1/admin/security/policy', {
      method: 'PUT',
      auth: true,
      body: JSON.stringify(patch),
    });
  },

  listStaffSessions() {
    return apiRequest<{ sessions: StaffSessionView[] }>('/api/v1/admin/security/sessions', {
      auth: true,
    });
  },

  revokeStaffSession(id: string) {
    return apiRequest<{ ok: boolean; revokedStreams: number; sessions: StaffSessionView[] }>(
      `/api/v1/admin/security/sessions/${encodeURIComponent(id)}`,
      { method: 'DELETE', auth: true },
    );
  },

  revokeOtherStaffSessions() {
    return apiRequest<{
      ok: boolean;
      revokedCount: number;
      revokedStreams: number;
      sessions: StaffSessionView[];
    }>('/api/v1/admin/security/sessions/revoke-others', {
      method: 'POST',
      auth: true,
    });
  },

  listStaffInvitations() {
    return apiRequest<{ invitations: StaffInvitationView[] }>('/api/v1/admin/team/invitations', {
      auth: true,
    });
  },

  createStaffInvitation(input: {
    name: string;
    email: string;
    role: UserRole;
    branchIds?: string[];
    ttlHours?: number;
    accessExpiresAt?: string | null;
    isBreakGlass?: boolean;
  }) {
    return apiRequest<{
      invitation: StaffInvitationView;
      inviteToken: string;
      invitations: StaffInvitationView[];
    }>('/api/v1/admin/team/invitations', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  revokeStaffInvitation(id: string) {
    return apiRequest<{ ok: boolean; invitations: StaffInvitationView[] }>(
      `/api/v1/admin/team/invitations/${encodeURIComponent(id)}`,
      { method: 'DELETE', auth: true },
    );
  },

  acceptStaffInvitation(input: { inviteToken: string; password: string; name?: string }) {
    return apiRequest<{
      status: 'authenticated';
      token: string;
      sessionId: string;
      user: AuthUserSession;
      mfaEnrollmentRecommended?: boolean;
    }>('/api/v1/auth/invites/accept', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  requestPasswordReset(email: string) {
    return apiRequest<{
      ok: boolean;
      message: string;
      expiresAt?: string;
      resetToken?: string;
    }>('/api/v1/auth/password-reset/request', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  confirmPasswordReset(resetToken: string, newPassword: string) {
    return apiRequest<{ ok: boolean; revokedSessions: number; revokedStreams: number }>(
      '/api/v1/auth/password-reset/confirm',
      {
        method: 'POST',
        body: JSON.stringify({ resetToken, newPassword }),
      },
    );
  },

  resetUserMfa(userId: string) {
    return apiRequest<{
      ok: boolean;
      revokedSessions: number;
      revokedStreams: number;
      team: TeamMember[];
    }>(`/api/v1/admin/team/users/${encodeURIComponent(userId)}/reset-mfa`, {
      method: 'POST',
      auth: true,
    });
  },

  getVaultStatus() {
    return apiRequest<VaultStatusSnapshot>('/api/v1/admin/ops/vault', { auth: true });
  },

  rotateVaultKeys() {
    return apiRequest<{
      ok: boolean;
      report: {
        previousKeyVersion: number;
        newKeyVersion: number;
        reencryptedVaultSecrets: number;
        reencryptedIntegrations: number;
        reencryptedMfaSecrets: number;
        rotatedAt: string;
      };
      vault: VaultStatusSnapshot;
    }>('/api/v1/admin/ops/vault/rotate', {
      method: 'POST',
      auth: true,
    });
  },

  // ---------------- CHAPTER 06: GRANULAR RBAC & API DEFENSE ----------------

  getRbacCatalog() {
    return apiRequest<RbacCatalogPayload>('/api/v1/admin/rbac/catalog', { auth: true });
  },

  createRbacRole(input: {
    name: string;
    description?: string;
    branchScoped?: boolean;
    permissions: PermissionKey[];
    limits?: Partial<RbacRoleLimits>;
  }) {
    return apiRequest<{ role: RbacRoleRecord; catalog: RbacCatalogPayload }>(
      '/api/v1/admin/rbac/roles',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  updateRbacRole(
    roleId: string,
    patch: {
      name?: string;
      description?: string;
      branchScoped?: boolean;
      permissions?: PermissionKey[];
      limits?: Partial<RbacRoleLimits>;
    },
  ) {
    return apiRequest<{ role: RbacRoleRecord; catalog: RbacCatalogPayload }>(
      `/api/v1/admin/rbac/roles/${encodeURIComponent(roleId)}`,
      {
        method: 'PUT',
        auth: true,
        body: JSON.stringify(patch),
      },
    );
  },

  deleteRbacRole(roleId: string) {
    return apiRequest<{ ok: boolean; catalog: RbacCatalogPayload }>(
      `/api/v1/admin/rbac/roles/${encodeURIComponent(roleId)}`,
      {
        method: 'DELETE',
        auth: true,
      },
    );
  },

  assignUserRbacRoles(userId: string, roleIds: string[], expiresAtMs?: number | null) {
    return apiRequest<{
      ok: boolean;
      roleIds: string[];
      revokedStreams: number;
      catalog: RbacCatalogPayload;
    }>(`/api/v1/admin/rbac/users/${encodeURIComponent(userId)}/roles`, {
      method: 'PUT',
      auth: true,
      body: JSON.stringify({ roleIds, expiresAtMs: expiresAtMs ?? null }),
    });
  },

  addUserPermissionOverride(
    userId: string,
    input: {
      permissionKey: PermissionKey;
      effect: 'allow' | 'deny';
      reason?: string;
      expiresAtMs?: number | null;
    },
  ) {
    return apiRequest<{
      override: RbacUserOverrideRecord;
      revokedStreams: number;
      catalog: RbacCatalogPayload;
    }>(`/api/v1/admin/rbac/users/${encodeURIComponent(userId)}/overrides`, {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  deleteUserPermissionOverride(overrideId: string) {
    return apiRequest<{ ok: boolean; catalog: RbacCatalogPayload }>(
      `/api/v1/admin/rbac/overrides/${encodeURIComponent(overrideId)}`,
      {
        method: 'DELETE',
        auth: true,
      },
    );
  },

  simulatePermission(input: {
    userId: string;
    permissionKey: PermissionKey;
    branchId?: string | null;
    amount?: number | null;
  }) {
    return apiRequest<{ result: PermissionSimulationResult }>('/api/v1/admin/rbac/simulate', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  getSecurityDefense() {
    return apiRequest<{ config: SecurityDefenseConfig; anomalies: SecurityAnomalyEvent[] }>(
      '/api/v1/admin/security/defense',
      { auth: true },
    );
  },

  saveSecurityDefense(patch: Partial<SecurityDefenseConfig>) {
    return apiRequest<{ config: SecurityDefenseConfig; anomalies: SecurityAnomalyEvent[] }>(
      '/api/v1/admin/security/defense',
      {
        method: 'PUT',
        auth: true,
        body: JSON.stringify(patch),
      },
    );
  },

  testSsrfUrl(url: string) {
    return apiRequest<{ result: SsrfCheckResult; anomalies: SecurityAnomalyEvent[] }>(
      '/api/v1/admin/security/ssrf-check',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify({ url }),
      },
    );
  },

  listSecurityAnomalies(category?: SecurityAnomalyCategory | 'all', limit = 80) {
    const query = new URLSearchParams();
    if (category && category !== 'all') query.set('category', category);
    query.set('limit', String(limit));
    return apiRequest<{ anomalies: SecurityAnomalyEvent[] }>(
      `/api/v1/admin/security/anomalies?${query.toString()}`,
      { auth: true },
    );
  },

  refundOrder(orderId: string, amount: number, reason: string) {
    return apiRequest<{ ok: boolean; order: Order; refundedAmount: number }>(
      `/api/v1/admin/orders/${encodeURIComponent(orderId)}/refund`,
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify({ amount, reason }),
      },
    );
  },

  // ---------------- CHAPTER 07: LICENSE, ENTITLEMENTS & CENTRAL ED25519 SSO ----------------

  getLicenseStatus() {
    return apiRequest<LicenseControlPlaneSnapshot & { readOnlySummary?: boolean }>(
      '/api/v1/admin/license/status',
      { auth: true },
    );
  },

  enrollInstance(input: {
    tenantName?: string;
    tenantId?: string;
    subscriptionId?: string;
    domain?: string;
    centralPlatformUrl?: string;
    rebindNewInstanceId?: boolean;
  }) {
    return apiRequest<{
      ok: boolean;
      identity: InstanceIdentityRecord;
      snapshot: LicenseControlPlaneSnapshot;
    }>('/api/v1/admin/license/enroll', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  registerSsoTrustedKey(input: {
    kid: string;
    issuer?: string;
    publicKeyPem: string;
    label?: string;
  }) {
    return apiRequest<{
      ok: boolean;
      key: SsoTrustedKeyRecord;
      snapshot: LicenseControlPlaneSnapshot;
    }>('/api/v1/admin/license/sso-keys', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  revokeSsoTrustedKey(kid: string) {
    return apiRequest<{
      ok: boolean;
      kid: string;
      snapshot: LicenseControlPlaneSnapshot;
    }>(`/api/v1/admin/license/sso-keys/${encodeURIComponent(kid)}`, {
      method: 'DELETE',
      auth: true,
    });
  },

  applySignedLease(leaseToken: string) {
    return apiRequest<{
      ok: boolean;
      lease: LicenseLeaseRecord;
      effective: LicenseEffectiveStatus;
      snapshot: LicenseControlPlaneSnapshot;
    }>('/api/v1/admin/license/lease', {
      method: 'POST',
      auth: true,
      body: JSON.stringify({ leaseToken }),
    });
  },

  triggerLicenseHeartbeat() {
    return apiRequest<{
      ok: boolean;
      heartbeat: {
        status: 'ok' | 'offline' | 'unconfigured' | 'error';
        instanceId: string;
        leaseApplied: boolean;
        leaseId: string | null;
        mode: string;
        error?: string;
      };
      snapshot: LicenseControlPlaneSnapshot;
    }>('/api/v1/admin/license/heartbeat', {
      method: 'POST',
      auth: true,
    });
  },

  setLicenseEmergencyOverride(input: {
    active: boolean;
    forcedMode?: 'active' | 'warning' | 'grace';
    durationHours?: number;
    reason: string;
  }) {
    return apiRequest<{
      ok: boolean;
      override: LicenseEmergencyOverride | null;
      snapshot: LicenseControlPlaneSnapshot;
    }>('/api/v1/admin/license/emergency-override', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  // Chapter 08 (ARC-082..ARC-090): Cart Revalidation, Repeat Order & Policy
  revalidateCart(input: {
    branchId?: string;
    fulfillment?: FulfillmentType;
    items: {
      cartKey?: string;
      productId: string;
      variantId?: string;
      quantity: number;
      expectedUnitPrice?: number;
      selections?: Record<string, Record<string, number>>;
    }[];
  }) {
    return apiRequest<CartRevalidateResponse>('/api/v1/public/cart/revalidate', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  repeatOrderCart(
    input: { orderId?: string; orderNumber?: string; branchId?: string },
    guestToken?: string | null,
  ) {
    return apiRequest<RepeatOrderResponse>('/api/v1/public/cart/repeat-order', {
      method: 'POST',
      headers: guestToken ? { Authorization: `Bearer ${guestToken}` } : undefined,
      body: JSON.stringify(input),
    });
  },

  getPublicCartPolicy() {
    return apiRequest<{ policy: CartCheckoutPolicy }>('/api/v1/public/cart/policy');
  },

  getAdminCartPolicy() {
    return apiRequest<{ policy: CartCheckoutPolicy }>('/api/v1/admin/settings/cart-policy', {
      auth: true,
    });
  },

  saveAdminCartPolicy(patch: Partial<CartCheckoutPolicy>) {
    return apiRequest<{ ok: boolean; policy: CartCheckoutPolicy }>(
      '/api/v1/admin/settings/cart-policy',
      {
        method: 'PUT',
        auth: true,
        body: JSON.stringify(patch),
      },
    );
  },

  // Chapter 09 (ARC-108, ARC-113, ARC-115): Unified Checkout Pipeline (Quote -> Holds -> Idempotent Confirm)
  getPublicCheckoutPolicy() {
    return apiRequest<{ policy: CheckoutPolicyConfig }>('/api/v1/public/checkout/policy');
  },

  getAdminCheckoutPolicy() {
    return apiRequest<{ policy: CheckoutPolicyConfig }>('/api/v1/admin/settings/checkout-policy', {
      auth: true,
    });
  },

  saveAdminCheckoutPolicy(patch: Partial<CheckoutPolicyConfig>) {
    return apiRequest<{ policy: CheckoutPolicyConfig }>('/api/v1/admin/settings/checkout-policy', {
      method: 'PUT',
      auth: true,
      body: JSON.stringify(patch),
    });
  },

  createCheckoutQuote(
    input: {
      branchId?: string;
      fulfillment: FulfillmentType;
      address?: string;
      lat?: number | null;
      lon?: number | null;
      promoCode?: string;
      paymentMethod: PaymentMethod;
      bonusToSpend?: number;
      preorderSlot?: string;
      customerPhone?: string;
      sourceChannel?: OrderSourceChannel;
      isTest?: boolean;
      items: {
        productId: string;
        variantId?: string;
        quantity: number;
        selections?: Record<string, Record<string, number>>;
      }[];
    },
    guestToken?: string | null,
  ) {
    return apiRequest<{ quote: CheckoutQuoteSnapshot }>('/api/v1/public/quote', {
      method: 'POST',
      headers: guestToken ? { Authorization: `Bearer ${guestToken}` } : undefined,
      body: JSON.stringify(input),
    });
  },

  confirmCheckout(
    input: {
      quoteId: string;
      quoteHash: string;
      customerName: string;
      customerPhone: string;
      email?: string;
      address?: string;
      comment?: string;
      paymentMethod?: PaymentMethod;
      utmSource?: string;
      utmMedium?: string;
      utmCampaign?: string;
    },
    opts: { idempotencyKey: string; guestToken?: string | null },
  ) {
    return apiRequest<CheckoutConfirmResponse>('/api/v1/public/checkout/confirm', {
      method: 'POST',
      idempotencyKey: opts.idempotencyKey,
      headers: opts.guestToken ? { Authorization: `Bearer ${opts.guestToken}` } : undefined,
      body: JSON.stringify(input),
    });
  },

  getOrderPaymentSession(orderNumber: string, opts?: { phoneLast4?: string; guestToken?: string | null }) {
    const qs = opts?.phoneLast4 ? `?phoneLast4=${encodeURIComponent(opts.phoneLast4)}` : '';
    return apiRequest<OrderPaymentRecoveryResponse>(
      `/api/v1/public/orders/${encodeURIComponent(orderNumber)}/payment-session${qs}`,
      {
        headers: opts?.guestToken ? { Authorization: `Bearer ${opts.guestToken}` } : undefined,
      },
    );
  },

  switchOrderPaymentMethod(
    orderNumber: string,
    input: { paymentMethod: PaymentMethod; phoneLast4?: string },
    guestToken?: string | null,
  ) {
    return apiRequest<{
      order: {
        id: string;
        orderNumber: string;
        paymentMethod: PaymentMethod;
        paymentStatus: Order['paymentStatus'];
        paymentExpiresAtMs: number | null;
      };
      paymentSession: PaymentSessionInfo | null;
    }>(`/api/v1/public/orders/${encodeURIComponent(orderNumber)}/payment-method`, {
      method: 'POST',
      headers: guestToken ? { Authorization: `Bearer ${guestToken}` } : undefined,
      body: JSON.stringify(input),
    });
  },

  createManualOrder(input: {
    branchId: string;
    customerName: string;
    customerPhone: string;
    fulfillment: FulfillmentType;
    address?: string;
    comment?: string;
    promoCode?: string;
    paymentMethod: PaymentMethod;
    preorderSlot?: string;
    isTest?: boolean;
    items: {
      productId: string;
      variantId?: string;
      quantity: number;
      selections?: Record<string, Record<string, number>>;
    }[];
  }) {
    return apiRequest<CheckoutConfirmResponse & { fullOrder?: Order }>('/api/v1/admin/orders/manual', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  editAdminOrder(
    orderId: string,
    input: {
      items: {
        productId: string;
        variantId?: string;
        quantity: number;
        selections?: Record<string, Record<string, number>>;
      }[];
      fulfillment?: FulfillmentType;
      address?: string;
      comment?: string;
      promoCode?: string;
      reason: string;
      pricePolicy?: ManualOrderPricePolicy;
      expectedRevision?: number;
    },
  ) {
    return apiRequest<{ order: Order; revisionRecord: OrderRevisionRecord }>(
      `/api/v1/admin/orders/${encodeURIComponent(orderId)}/edit`,
      {
        method: 'PATCH',
        auth: true,
        expectedRevision: input.expectedRevision,
        body: JSON.stringify(input),
      },
    );
  },

  getOrderRevisions(orderId: string) {
    return apiRequest<{ revisions: OrderRevisionRecord[] }>(
      `/api/v1/admin/orders/${encodeURIComponent(orderId)}/revisions`,
      { auth: true },
    );
  },

  // ---------------- CHAPTER 10: MULTI-ACCOUNT PAYMENTS, RULES, WEBHOOKS, RECONCILE & REFUNDS ----------------

  getPublicPaymentMethods() {
    return apiRequest<{ config: PaymentMethodsConfig }>('/api/v1/public/payments/methods');
  },

  getPaymentAccounts() {
    return apiRequest<{ accounts: PaymentAccountRecord[] }>('/api/v1/admin/payments/accounts', {
      auth: true,
    });
  },

  upsertPaymentAccount(input: {
    id?: string;
    provider: OnlinePaymentProvider;
    label: string;
    mode: PaymentAccountMode;
    enabled: boolean;
    priority: number;
    branchIds: string[];
    apiBaseUrl?: string;
    shopId?: string;
    terminalKey?: string;
    secretValue?: string;
  }) {
    return apiRequest<{ account: PaymentAccountRecord }>('/api/v1/admin/payments/accounts', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  deletePaymentAccount(id: string) {
    return apiRequest<{ ok: boolean; id: string }>(
      `/api/v1/admin/payments/accounts/${encodeURIComponent(id)}`,
      { method: 'DELETE', auth: true },
    );
  },

  testPaymentAccount(id: string) {
    return apiRequest<{
      ok: boolean;
      account: PaymentAccountRecord | null;
      details: string;
      httpStatus?: number;
    }>(`/api/v1/admin/payments/accounts/${encodeURIComponent(id)}/test`, {
      method: 'POST',
      auth: true,
    });
  },

  getPaymentMethodsConfig() {
    return apiRequest<{ config: PaymentMethodsConfig }>('/api/v1/admin/payments/methods', {
      auth: true,
    });
  },

  savePaymentMethodsConfig(input: PaymentMethodsConfig) {
    return apiRequest<{ config: PaymentMethodsConfig }>('/api/v1/admin/payments/methods', {
      method: 'PUT',
      auth: true,
      body: JSON.stringify({
        rules: input.rules,
        refundReasons: input.refundReasons,
        allowPartialRefunds: input.allowPartialRefunds,
        defaultRefundReasonCode: input.defaultRefundReasonCode,
      }),
    });
  },

  getPaymentWebhooks(limit = 80) {
    return apiRequest<{ logs: PaymentWebhookLogRecord[] }>(
      `/api/v1/admin/payments/webhooks?limit=${encodeURIComponent(String(limit))}`,
      { auth: true },
    );
  },

  getPaymentTransactions(limit = 80) {
    return apiRequest<{ payments: PaymentSessionInfo[]; refunds: RefundOperationRecord[] }>(
      `/api/v1/admin/payments/transactions?limit=${encodeURIComponent(String(limit))}`,
      { auth: true },
    );
  },

  reconcilePayment(paymentId: string) {
    return apiRequest<{ result: PaymentReconcileResult }>(
      `/api/v1/admin/payments/${encodeURIComponent(paymentId)}/reconcile`,
      { method: 'POST', auth: true },
    );
  },

  getOrderRefunds(orderId: string) {
    return apiRequest<{ refunds: RefundOperationRecord[] }>(
      `/api/v1/admin/orders/${encodeURIComponent(orderId)}/refunds`,
      { auth: true },
    );
  },

  createOrderRefund(
    orderId: string,
    input: {
      amount: number;
      reasonCode?: string;
      reason: string;
      items?: RefundOperationItemInput[];
    },
  ) {
    return apiRequest<{
      ok: boolean;
      refundedAmount: number;
      operation: RefundOperationRecord;
      order: Order;
    }>(`/api/v1/admin/orders/${encodeURIComponent(orderId)}/refund`, {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  // ---------------- CHAPTER 11: BONUS LEDGER, LOTS, TIERS, MASS ADJUST & SMS.RU GUEST AUTH ----------------

  getGuestSessions(guestToken: string) {
    return apiRequest<{ sessions: GuestSessionRecord[] }>('/api/v1/public/guest/sessions', {
      headers: { Authorization: `Bearer ${guestToken}` },
    });
  },

  revokeGuestSession(guestToken: string, sessionId: string) {
    return apiRequest<{ ok: boolean; revokedSessionId: string }>(
      `/api/v1/public/guest/sessions/${encodeURIComponent(sessionId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${guestToken}` },
      },
    );
  },

  logoutGuest(guestToken: string, allDevices = false) {
    return apiRequest<{ ok: boolean; revokedCount: number }>('/api/v1/public/guest/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${guestToken}` },
      body: JSON.stringify({ allDevices }),
    });
  },

  getGuestIdentities(guestToken: string) {
    return apiRequest<{ identities: CustomerIdentityRecord[] }>('/api/v1/public/guest/identities', {
      headers: { Authorization: `Bearer ${guestToken}` },
    });
  },

  getLoyaltyProgram() {
    return apiRequest<{ program: BonusProgramConfig }>('/api/v1/admin/loyalty/program', {
      auth: true,
    });
  },

  saveLoyaltyProgram(input: Partial<BonusProgramConfig>) {
    return apiRequest<{ program: BonusProgramConfig }>('/api/v1/admin/loyalty/program', {
      method: 'PUT',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  simulateLoyaltyTier(input: {
    paidSpentTotal: number;
    paidOrdersCount: number;
    sampleOrderTotal: number;
    branchId?: string;
    channel?: OrderSourceChannel;
    segment?: RfmSegment;
  }) {
    return apiRequest<{ simulation: LoyaltyTierSimulationResult }>(
      '/api/v1/admin/loyalty/tiers/simulate',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  setCustomerTierOverride(
    customerId: string,
    input: { tierName: string; reason: string; expiresInDays?: number | null },
  ) {
    return apiRequest<{ override: LoyaltyTierOverrideRecord }>(
      `/api/v1/admin/customers/${encodeURIComponent(customerId)}/tier-override`,
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  getLoyaltyLedger(params: { customerId?: string; entryType?: BonusLedgerEntryType | ''; limit?: number } = {}) {
    const qs = new URLSearchParams();
    if (params.customerId) qs.set('customerId', params.customerId);
    if (params.entryType) qs.set('entryType', params.entryType);
    if (params.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ entries: BonusLedgerEntryRecord[]; lots: BonusLotRecord[] }>(
      `/api/v1/admin/loyalty/ledger${suffix}`,
      { auth: true },
    );
  },

  reconcileLoyaltyLedger() {
    return apiRequest<{ report: BonusReconciliationReport }>('/api/v1/admin/loyalty/reconcile', {
      auth: true,
    });
  },

  runBonusExpirationNow() {
    return apiRequest<{
      result: {
        expiredLotsCount: number;
        expiredPointsTotal: number;
        protectedHeldPoints: number;
        expiringSoonCustomers: { customerId: string; amount: number; earliestExpiresAt: string }[];
      };
    }>('/api/v1/admin/loyalty/expire-now', {
      method: 'POST',
      auth: true,
    });
  },

  previewMassBonusAdjust(input: {
    segment?: RfmSegment | 'all';
    customerIds?: string[];
    delta: number;
    reason: string;
    expirationDays?: number | null;
  }) {
    return apiRequest<{
      preview: {
        affectedCount: number;
        totalNetDelta: number;
        items: BonusMassAdjustPreviewItem[];
      };
    }>('/api/v1/admin/loyalty/mass-adjust/preview', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  executeMassBonusAdjust(input: {
    segment?: RfmSegment | 'all';
    customerIds?: string[];
    delta: number;
    reason: string;
    expirationDays?: number | null;
  }) {
    return apiRequest<{ result: BonusMassAdjustResult }>('/api/v1/admin/loyalty/mass-adjust/execute', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  getSmsGatewayConfig() {
    return apiRequest<{ config: SmsGatewayConfig }>('/api/v1/admin/integrations/sms', {
      auth: true,
    });
  },

  saveSmsGatewayConfig(input: {
    enabled?: boolean;
    sender?: string;
    apiBaseUrl?: string;
    apiId?: string;
    clearApiId?: boolean;
    requireAuthForCheckout?: boolean;
    enabledAuthMethods?: GuestAuthMethod[];
    otpRateLimitPerPhone?: number;
    otpRateLimitPerIp?: number;
  }) {
    return apiRequest<{ config: SmsGatewayConfig }>('/api/v1/admin/integrations/sms', {
      method: 'PUT',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  testSmsGateway(testPhone?: string) {
    return apiRequest<{
      result: { ok: boolean; balanceRub?: number; details: string; message: string };
      config: SmsGatewayConfig;
    }>('/api/v1/admin/integrations/sms/test', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(testPhone ? { testPhone } : {}),
    });
  },

  getSmsDeliveryLogs(limit = 50) {
    return apiRequest<{ logs: SmsDeliveryLogRecord[] }>(
      `/api/v1/admin/integrations/sms/logs?limit=${encodeURIComponent(String(limit))}`,
      { auth: true },
    );
  },

  // ---------------- CHAPTER 12: PROMOTIONS ENGINE, RFM & HONEST CAMPAIGNS ----------------

  listPromotions() {
    return apiRequest<{ promotions: PromotionWithStats[] }>('/api/v1/admin/marketing/promotions', {
      auth: true,
    });
  },

  createPromotion(
    input: Omit<
      PromotionRule,
      'id' | 'usageCount' | 'revenueAttributed' | 'revision' | 'usageLimitTotal' | 'usageLimitPerCustomer'
    > & {
      usageLimitTotal?: number | null;
      usageLimitPerCustomer?: number | null;
    },
  ) {
    return apiRequest<{ promotion: PromotionWithStats }>('/api/v1/admin/marketing/promotions', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  updatePromotion(
    id: string,
    patch: Partial<
      Omit<
        PromotionRule,
        'id' | 'usageCount' | 'revenueAttributed' | 'revision' | 'usageLimitTotal' | 'usageLimitPerCustomer'
      >
    > & {
      usageLimitTotal?: number | null;
      usageLimitPerCustomer?: number | null;
    },
  ) {
    return apiRequest<{ promotion: PromotionWithStats }>(
      `/api/v1/admin/marketing/promotions/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify(patch),
      },
    );
  },

  deletePromotion(id: string) {
    return apiRequest<{ ok: boolean; id: string }>(
      `/api/v1/admin/marketing/promotions/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
        auth: true,
      },
    );
  },

  simulatePromotions(input: {
    branchId: string;
    fulfillment: FulfillmentType;
    promoCode?: string;
    customerId?: string;
    customerPhone?: string;
    customerSegment?: RfmSegment;
    ordersCount?: number;
    isBirthdayWindow?: boolean;
    paymentMethod?: string;
    sourceChannel?: string;
    selectedGiftProductIds?: string[];
    previouslyGrantedGiftProductIds?: string[];
    explicitComboIds?: string[];
    includeCombos?: boolean;
    baseDeliveryFee?: number;
    currentDayOfWeek?: number;
    currentTimeHHMM?: string;
    items: {
      lineId?: string;
      productId: string;
      variantId?: string;
      categoryId?: string;
      unitPrice?: number;
      modifierSurcharge?: number;
      quantity: number;
    }[];
  }) {
    return apiRequest<{ simulation: PromotionSimulationResult }>(
      '/api/v1/admin/marketing/promotions/simulate',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  listPromotionRedemptions(params: { promotionId?: string; limit?: number } = {}) {
    const qs = new URLSearchParams();
    if (params.promotionId) qs.set('promotionId', params.promotionId);
    if (params.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ redemptions: PromotionRedemptionRecord[] }>(
      `/api/v1/admin/marketing/promotions/redemptions${suffix}`,
      { auth: true },
    );
  },

  getRfmSummary() {
    return apiRequest<RfmSummaryResponse>('/api/v1/admin/marketing/rfm', { auth: true });
  },

  recalculateRfm(thresholds?: RfmThresholds) {
    return apiRequest<{ result: RfmRecalculationResult }>('/api/v1/admin/marketing/rfm/recalculate', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(thresholds ?? {}),
    });
  },

  listCampaigns() {
    return apiRequest<{ campaigns: MarketingCampaign[] }>('/api/v1/admin/marketing/campaigns', {
      auth: true,
    });
  },

  previewCampaign(input: {
    targetSegment: RfmSegment;
    channel: MarketingCampaignChannel;
    burningBonusAmount?: number;
  }) {
    return apiRequest<{ preview: CampaignAudiencePreview }>(
      '/api/v1/admin/marketing/campaigns/preview',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  launchCampaign(input: {
    name: string;
    targetSegment: RfmSegment;
    channel: MarketingCampaignChannel;
    fallbackChannel?: MarketingCampaignChannel;
    subject?: string;
    message: string;
    promoCode?: string;
    utmCampaign?: string;
    budgetRub?: number;
    attributionWindowDays?: number;
    burningBonusAmount?: number;
    burningBonusDays?: number;
    strictProviderCheck?: boolean;
    ignoreQuietHours?: boolean;
    ignoreFrequencyCap?: boolean;
  }) {
    return apiRequest<{ campaign: MarketingCampaign; deliveriesCount: number }>(
      '/api/v1/admin/marketing/campaigns',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  listCampaignDeliveries(campaignId: string, limit = 200) {
    return apiRequest<{ deliveries: CampaignDeliveryRecord[] }>(
      `/api/v1/admin/marketing/campaigns/${encodeURIComponent(campaignId)}/deliveries?limit=${encodeURIComponent(String(limit))}`,
      { auth: true },
    );
  },

  reconcileCampaignAttribution(campaignId?: string) {
    return apiRequest<{ report: CampaignAttributionReport }>(
      '/api/v1/admin/marketing/campaigns/reconcile-attribution',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(campaignId ? { campaignId } : {}),
      },
    );
  },

  // ---------------- CHAPTER 13: LOGISTICS, KITCHEN LOAD, COURIERS & SLA ----------------

  getPublicBranchSlots(branchId: string) {
    return apiRequest<{
      branchId: string;
      preorderEnabled: boolean;
      maxOrdersPerPreorderSlot: number | null;
      kitchenLoad: BranchKitchenLoadSnapshot | null;
      slots: PreorderSlotOption[];
    }>(`/api/v1/public/branches/${encodeURIComponent(branchId)}/slots`);
  },

  createBranch(input: Omit<Branch, 'id' | 'revision'> & { id?: string }) {
    return apiRequest<{ branch: Branch }>('/api/v1/admin/branches', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  deleteBranch(id: string) {
    return apiRequest<{ ok: boolean; id: string }>(
      `/api/v1/admin/branches/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
        auth: true,
      },
    );
  },

  getLogisticsOverview(branchId?: string) {
    const qs = branchId && branchId !== 'all' ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return apiRequest<LogisticsOverviewResponse>(`/api/v1/admin/logistics/overview${qs}`, {
      auth: true,
    });
  },

  simulateGeoRouting(input: {
    address?: string;
    lat?: number | null;
    lon?: number | null;
    subtotal?: number;
    isPreorder?: boolean;
  }) {
    return apiRequest<{ simulation: GeoRoutingSimulationResult }>(
      '/api/v1/admin/logistics/routing/simulate',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  listCouriers(branchId?: string) {
    const qs = branchId && branchId !== 'all' ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return apiRequest<{ couriers: CourierRecord[] }>(`/api/v1/admin/logistics/couriers${qs}`, {
      auth: true,
    });
  },

  createCourier(input: {
    branchId: string;
    name: string;
    phone: string;
    vehicleType?: CourierVehicleType;
    status?: CourierStatus;
    active?: boolean;
    maxConcurrentOrders?: number;
  }) {
    return apiRequest<{ courier: CourierRecord }>('/api/v1/admin/logistics/couriers', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  updateCourier(
    id: string,
    patch: Partial<{
      branchId: string;
      name: string;
      phone: string;
      vehicleType: CourierVehicleType;
      status: CourierStatus;
      active: boolean;
      maxConcurrentOrders: number;
    }>,
  ) {
    return apiRequest<{ courier: CourierRecord }>(
      `/api/v1/admin/logistics/couriers/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify(patch),
      },
    );
  },

  deleteCourier(id: string) {
    return apiRequest<{ ok: boolean; id: string }>(
      `/api/v1/admin/logistics/couriers/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
        auth: true,
      },
    );
  },

  listDispatches(params: { branchId?: string; courierId?: string; activeOnly?: boolean; limit?: number } = {}) {
    const qs = new URLSearchParams();
    if (params.branchId && params.branchId !== 'all') qs.set('branchId', params.branchId);
    if (params.courierId) qs.set('courierId', params.courierId);
    if (params.activeOnly) qs.set('activeOnly', 'true');
    if (params.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ dispatches: OrderDispatchRecord[] }>(
      `/api/v1/admin/logistics/dispatches${suffix}`,
      { auth: true },
    );
  },

  assignCourierToOrder(orderId: string, courierId: string, note?: string) {
    return apiRequest<{ order: Order; dispatch: OrderDispatchRecord }>(
      `/api/v1/admin/logistics/orders/${encodeURIComponent(orderId)}/assign-courier`,
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify({ courierId, note: note ?? '' }),
      },
    );
  },

  unassignCourierFromOrder(orderId: string, reason?: string) {
    return apiRequest<{ order: Order }>(
      `/api/v1/admin/logistics/orders/${encodeURIComponent(orderId)}/unassign-courier`,
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify({ reason: reason ?? '' }),
      },
    );
  },

  runSlaCheck() {
    return apiRequest<{ result: SlaWatchdogRunResult }>('/api/v1/admin/logistics/sla-check', {
      method: 'POST',
      auth: true,
      body: JSON.stringify({}),
    });
  },

  // ---------------- CHAPTER 14: FINANCIAL BI, RECONCILIATION & DAILY SNAPSHOTS ----------------

  getAnalyticsSummary(params: {
    branchId?: string;
    period?: AnalyticsPeriodKey;
    from?: string;
    to?: string;
  } = {}) {
    const qs = new URLSearchParams();
    if (params.branchId && params.branchId !== 'all') qs.set('branchId', params.branchId);
    if (params.period) qs.set('period', params.period);
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ summary: AnalyticsSummarySnapshot }>(
      `/api/v1/admin/analytics/summary${suffix}`,
      { auth: true },
    );
  },

  getFinancialReport(params: {
    branchId?: string;
    period?: AnalyticsPeriodKey;
    from?: string;
    to?: string;
  } = {}) {
    const qs = new URLSearchParams();
    if (params.branchId && params.branchId !== 'all') qs.set('branchId', params.branchId);
    if (params.period) qs.set('period', params.period);
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ report: FinancialReportResponse }>(
      `/api/v1/admin/analytics/finance${suffix}`,
      { auth: true },
    );
  },

  listAnalyticsSnapshots(params: {
    branchId?: string;
    period?: AnalyticsPeriodKey;
    from?: string;
    to?: string;
  } = {}) {
    const qs = new URLSearchParams();
    if (params.branchId && params.branchId !== 'all') qs.set('branchId', params.branchId);
    if (params.period) qs.set('period', params.period);
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ snapshots: DailyAnalyticsSnapshotRecord[] }>(
      `/api/v1/admin/analytics/snapshots${suffix}`,
      { auth: true },
    );
  },

  rebuildAnalyticsSnapshots(daysBack = 30) {
    return apiRequest<{ result: AnalyticsSnapshotBuildResult }>(
      '/api/v1/admin/analytics/snapshots/rebuild',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify({ daysBack }),
      },
    );
  },

  // ---------------- CHAPTER 15: CMS, MEDIA LIBRARY, REVISIONS, REVIEW REPLIES & SEO ----------------

  saveCmsPage(input: {
    id?: string;
    title: string;
    slug: string;
    status: 'published' | 'draft';
    placement: ContentPagePlacement;
    sortOrder?: number;
    seoTitle?: string;
    seoDescription?: string;
    blocks: ContentPageBlock[];
    note?: string;
  }) {
    return apiRequest<{ page: ContentPage; revision: ContentPageRevisionRecord }>(
      '/api/v1/admin/cms/pages',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  deleteCmsPage(pageId: string) {
    return apiRequest<{ ok: boolean; id: string }>(
      `/api/v1/admin/cms/pages/${encodeURIComponent(pageId)}`,
      {
        method: 'DELETE',
        auth: true,
      },
    );
  },

  listCmsPageRevisions(pageId: string) {
    return apiRequest<{ revisions: ContentPageRevisionRecord[] }>(
      `/api/v1/admin/cms/pages/${encodeURIComponent(pageId)}/revisions`,
      { auth: true },
    );
  },

  restoreCmsPageRevision(pageId: string, revision: number) {
    return apiRequest<{ page: ContentPage; revision: ContentPageRevisionRecord }>(
      `/api/v1/admin/cms/pages/${encodeURIComponent(pageId)}/revisions/${encodeURIComponent(String(revision))}/restore`,
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify({}),
      },
    );
  },

  getCmsSeoDiagnostics() {
    return apiRequest<{ report: SeoDiagnosticsReport }>('/api/v1/admin/cms/seo-diagnostics', {
      auth: true,
    });
  },

  listMediaAssets(params: { folder?: string; search?: string } = {}) {
    const qs = new URLSearchParams();
    if (params.folder && params.folder !== 'all') qs.set('folder', params.folder);
    if (params.search) qs.set('search', params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ assets: MediaAssetRecord[] }>(`/api/v1/admin/media${suffix}`, {
      auth: true,
    });
  },

  uploadMediaAsset(input: { dataBase64: string; altText?: string; folder?: string }) {
    return apiRequest<{
      url: string;
      filename: string;
      mimeType: string;
      sizeBytes: number;
      asset: MediaAssetRecord;
    }>('/api/v1/admin/uploads', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  updateMediaAsset(id: string, patch: { altText?: string; folder?: string }) {
    return apiRequest<{ asset: MediaAssetRecord }>(
      `/api/v1/admin/media/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify(patch),
      },
    );
  },

  deleteMediaAsset(id: string, force = false) {
    const suffix = force ? '?force=true' : '';
    return apiRequest<{
      ok: boolean;
      deletedId: string;
      filename: string;
      fileRemovedFromDisk: boolean;
    }>(`/api/v1/admin/media/${encodeURIComponent(id)}${suffix}`, {
      method: 'DELETE',
      auth: true,
    });
  },

  replyToReview(reviewId: string, input: { replyText: string; published?: boolean }) {
    return apiRequest<{ review: GuestReview }>(
      `/api/v1/admin/reviews/${encodeURIComponent(reviewId)}/reply`,
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  deleteReview(reviewId: string) {
    return apiRequest<{ ok: boolean; id: string }>(
      `/api/v1/admin/reviews/${encodeURIComponent(reviewId)}`,
      {
        method: 'DELETE',
        auth: true,
      },
    );
  },

  // ---------------- CHAPTER 16: OUTGOING WEBHOOKS & POS SYNC ----------------

  listOutgoingWebhooks() {
    return apiRequest<{ webhooks: OutgoingWebhookRecord[] }>(
      '/api/v1/admin/integrations/webhooks',
      { auth: true },
    );
  },

  createOutgoingWebhook(input: {
    name: string;
    url: string;
    events: OutgoingWebhookEventType[];
    branchIds?: string[];
    enabled?: boolean;
    timeoutMs?: number;
    maxRetries?: number;
    signingSecret?: string;
  }) {
    return apiRequest<{ webhook: OutgoingWebhookRecord; signingSecret: string }>(
      '/api/v1/admin/integrations/webhooks',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  updateOutgoingWebhook(
    id: string,
    patch: {
      name?: string;
      url?: string;
      events?: OutgoingWebhookEventType[];
      branchIds?: string[];
      enabled?: boolean;
      timeoutMs?: number;
      maxRetries?: number;
      rotateSecret?: boolean;
    },
  ) {
    return apiRequest<{ webhook: OutgoingWebhookRecord; rotatedSecret?: string }>(
      `/api/v1/admin/integrations/webhooks/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify(patch),
      },
    );
  },

  deleteOutgoingWebhook(id: string) {
    return apiRequest<{ ok: boolean; id: string }>(
      `/api/v1/admin/integrations/webhooks/${encodeURIComponent(id)}`,
      { method: 'DELETE', auth: true },
    );
  },

  testOutgoingWebhook(id: string) {
    return apiRequest<{ delivery: WebhookDeliveryRecord }>(
      `/api/v1/admin/integrations/webhooks/${encodeURIComponent(id)}/test`,
      { method: 'POST', auth: true, body: JSON.stringify({}) },
    );
  },

  listWebhookDeliveries(params: {
    webhookId?: string;
    status?: WebhookDeliveryStatus | '';
    limit?: number;
  } = {}) {
    const qs = new URLSearchParams();
    if (params.webhookId) qs.set('webhookId', params.webhookId);
    if (params.status) qs.set('status', params.status);
    if (params.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ deliveries: WebhookDeliveryRecord[] }>(
      `/api/v1/admin/integrations/webhooks/deliveries${suffix}`,
      { auth: true },
    );
  },

  replayWebhookDelivery(deliveryId: string) {
    return apiRequest<{ delivery: WebhookDeliveryRecord }>(
      `/api/v1/admin/integrations/webhooks/deliveries/${encodeURIComponent(deliveryId)}/replay`,
      { method: 'POST', auth: true, body: JSON.stringify({}) },
    );
  },

  getPosSyncOverview() {
    return apiRequest<PosSyncOverviewResponse>('/api/v1/admin/integrations/pos', {
      auth: true,
    });
  },

  savePosSyncConfig(input: {
    provider: PosSyncProvider;
    enabled: boolean;
    autoPushOnNewOrder?: boolean;
    autoPushOnPaid?: boolean;
    apiBaseUrl?: string;
    organizationId?: string;
    terminalGroupId?: string;
    defaultPaymentCode?: string;
    secretKey?: string;
    clearSecret?: boolean;
  }) {
    return apiRequest<{ config: PosSyncConfigView }>('/api/v1/admin/integrations/pos/config', {
      method: 'PUT',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  upsertPosSkuMapping(input: {
    provider: 'iiko' | 'frontpad';
    productId: string;
    externalSku: string;
    externalName?: string;
    externalPrice?: number | null;
    syncEnabled?: boolean;
  }) {
    return apiRequest<{ mapping: PosSkuMappingRecord }>('/api/v1/admin/integrations/pos/mappings', {
      method: 'PUT',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  deletePosSkuMapping(id: string) {
    return apiRequest<{ ok: boolean; id: string }>(
      `/api/v1/admin/integrations/pos/mappings/${encodeURIComponent(id)}`,
      { method: 'DELETE', auth: true },
    );
  },

  pushOrderToPos(orderId: string) {
    return apiRequest<{ record: PosOrderSyncRecord }>(
      `/api/v1/admin/integrations/pos/orders/${encodeURIComponent(orderId)}/push`,
      { method: 'POST', auth: true, body: JSON.stringify({}) },
    );
  },

  // ---------------- CHAPTER 17 (ARC-067, 069, 070, 075, 078, 079, 080): MERCHANDISING, BULK OPS & 4-FORMAT I/O ----------------

  listCatalogCollections(branchId?: string) {
    const qs = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return apiRequest<{ collections: CatalogCollectionRecord[] }>(
      `/api/v1/admin/catalog/collections${qs}`,
      { auth: true },
    );
  },

  createCatalogCollection(input: {
    name: string;
    slug?: string;
    description?: string;
    mode: CollectionMode;
    matchMode: CollectionMatchMode;
    rules?: CollectionRule[];
    manualProductIds?: string[];
    excludedProductIds?: string[];
    pinnedProductIds?: string[];
    branchIds?: string[];
    schedule?: CollectionSchedule;
    sortOrder?: number;
    visible?: boolean;
  }) {
    return apiRequest<{ collection: CatalogCollectionRecord }>('/api/v1/admin/catalog/collections', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  updateCatalogCollection(
    id: string,
    patch: Partial<{
      name: string;
      slug: string;
      description: string;
      mode: CollectionMode;
      matchMode: CollectionMatchMode;
      rules: CollectionRule[];
      manualProductIds: string[];
      excludedProductIds: string[];
      pinnedProductIds: string[];
      branchIds: string[];
      schedule: CollectionSchedule;
      sortOrder: number;
      visible: boolean;
    }>,
  ) {
    return apiRequest<{ collection: CatalogCollectionRecord }>(
      `/api/v1/admin/catalog/collections/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify(patch),
      },
    );
  },

  deleteCatalogCollection(id: string) {
    return apiRequest<{ ok: boolean; id: string }>(
      `/api/v1/admin/catalog/collections/${encodeURIComponent(id)}`,
      { method: 'DELETE', auth: true },
    );
  },

  previewCatalogCollection(input: {
    collectionId?: string;
    mode?: CollectionMode;
    matchMode?: CollectionMatchMode;
    rules?: CollectionRule[];
    manualProductIds?: string[];
    excludedProductIds?: string[];
    pinnedProductIds?: string[];
    branchIds?: string[];
    schedule?: CollectionSchedule;
    branchId?: string;
  }) {
    return apiRequest<{ preview: CatalogCollectionPreview }>(
      '/api/v1/admin/catalog/collections/preview',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  getPublicCollections(branchId?: string) {
    const qs = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return apiRequest<{
      collections: {
        id: string;
        name: string;
        slug: string;
        description: string;
        mode: CollectionMode;
        sortOrder: number;
        productIds: string[];
      }[];
    }>(`/api/v1/public/collections${qs}`);
  },

  getCatalogSorting() {
    return apiRequest<{ config: CatalogSortingConfig; stats: ProductPopularityStatRecord[] }>(
      '/api/v1/admin/catalog/sorting',
      { auth: true },
    );
  },

  saveCatalogSorting(input: {
    defaultSort: CatalogSortingConfig['defaultSort'];
    allowedSorts: CatalogSortingConfig['allowedSorts'];
    categoryPinnedIds?: Record<string, string[]>;
    branchSortOverrides?: Record<string, Record<string, number>>;
  }) {
    return apiRequest<{ config: CatalogSortingConfig }>('/api/v1/admin/catalog/sorting', {
      method: 'PUT',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  recalculateCatalogPopularity() {
    return apiRequest<{
      scannedOrders: number;
      updatedProducts: number;
      recalculatedAt: string;
      topProducts: ProductPopularityStatRecord[];
    }>('/api/v1/admin/catalog/popularity/recalculate', {
      method: 'POST',
      auth: true,
      body: JSON.stringify({}),
    });
  },

  getCatalogRecommendations() {
    return apiRequest<{ config: CatalogRecommendationsConfig }>(
      '/api/v1/admin/catalog/recommendations',
      { auth: true },
    );
  },

  saveCatalogRecommendations(
    patch: Partial<{
      similar: RecommendationEngineRuleConfig;
      related: RecommendationEngineRuleConfig;
      cart: RecommendationEngineRuleConfig;
    }>,
  ) {
    return apiRequest<{ config: CatalogRecommendationsConfig }>(
      '/api/v1/admin/catalog/recommendations',
      {
        method: 'PUT',
        auth: true,
        body: JSON.stringify(patch),
      },
    );
  },

  getPublicRecommendations(params: {
    kind: RecommendationKind;
    productId?: string;
    cartProductIds?: string[];
    branchId?: string;
    limit?: number;
  }) {
    const qs = new URLSearchParams();
    qs.set('kind', params.kind);
    if (params.productId) qs.set('productId', params.productId);
    if (params.cartProductIds && params.cartProductIds.length > 0) {
      qs.set('cartProductIds', params.cartProductIds.join(','));
    }
    if (params.branchId) qs.set('branchId', params.branchId);
    if (params.limit) qs.set('limit', String(params.limit));
    return apiRequest<ResolvedRecommendationsResult>(
      `/api/v1/public/recommendations?${qs.toString()}`,
    );
  },

  getProductDependencies(productId: string) {
    return apiRequest<{ dependencies: EntityDependencyMap }>(
      `/api/v1/admin/products/${encodeURIComponent(productId)}/dependencies`,
      { auth: true },
    );
  },

  deleteProductGoverned(productId: string) {
    return apiRequest<{
      ok: boolean;
      deletedId: string;
      preservedOrdersCount: number;
      cleanedReferences: number;
    }>(`/api/v1/admin/products/${encodeURIComponent(productId)}`, {
      method: 'DELETE',
      auth: true,
    });
  },

  getCategoryDependencies(categoryId: string) {
    return apiRequest<{ dependencies: EntityDependencyMap }>(
      `/api/v1/admin/categories/${encodeURIComponent(categoryId)}/dependencies`,
      { auth: true },
    );
  },

  deleteCategoryGoverned(categoryId: string, targetCategoryId?: string) {
    return apiRequest<{
      ok: boolean;
      deletedId: string;
      transferredProductsCount: number;
      targetCategoryId: string | null;
    }>(`/api/v1/admin/categories/${encodeURIComponent(categoryId)}`, {
      method: 'DELETE',
      auth: true,
      body: JSON.stringify(targetCategoryId ? { targetCategoryId } : {}),
    });
  },

  previewBulkProductOp(input: BulkProductOperationInput) {
    return apiRequest<{ preview: BulkProductPreviewResult }>(
      '/api/v1/admin/products/bulk/preview',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  executeBulkProductOp(input: BulkProductOperationInput) {
    return apiRequest<{ result: BulkProductExecuteResult }>(
      '/api/v1/admin/products/bulk/execute',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  previewCatalogImport(input: {
    format: CatalogIoFormat;
    content: string;
    isBase64?: boolean;
    conflictPolicy?: CatalogImportConflictPolicy;
    columnMapping?: Record<string, string>;
    selectedFields?: CatalogImportFieldKey[];
  }) {
    return apiRequest<{ preview: CatalogImportPreviewResult }>(
      '/api/v1/admin/catalog/import/preview',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  executeCatalogImport(input: {
    format: CatalogIoFormat;
    content: string;
    isBase64?: boolean;
    conflictPolicy?: CatalogImportConflictPolicy;
    columnMapping?: Record<string, string>;
    selectedFields?: CatalogImportFieldKey[];
  }) {
    return apiRequest<{ job: CatalogImportJobRecord; preview: CatalogImportPreviewResult }>(
      '/api/v1/admin/catalog/import/execute',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  listCatalogImportJobs() {
    return apiRequest<{ jobs: CatalogImportJobRecord[] }>('/api/v1/admin/catalog/import/jobs', {
      auth: true,
    });
  },

  getCatalogYmlFeedConfig() {
    return apiRequest<{ config: CatalogYmlFeedConfigView }>(
      '/api/v1/admin/catalog/yml-feed/config',
      { auth: true },
    );
  },

  saveCatalogYmlFeedConfig(input: {
    enabled: boolean;
    requireToken: boolean;
    rotateToken?: boolean;
    accessToken?: string;
    shopName?: string;
    companyName?: string;
    siteUrl?: string;
    includeOutOfStock?: boolean;
  }) {
    return apiRequest<{ config: CatalogYmlFeedConfigView; generatedToken?: string }>(
      '/api/v1/admin/catalog/yml-feed/config',
      {
        method: 'PUT',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  // ---------------- CHAPTER 18 (ARC-081, ARC-088): FULL MODIFIER MANAGER ----------------

  listModifiers(filters?: {
    q?: string;
    type?: ModifierGroup['type'] | 'all';
    hasErrors?: boolean;
    branchId?: string;
  }) {
    const qs = new URLSearchParams();
    if (filters?.q) qs.set('q', filters.q);
    if (filters?.type && filters.type !== 'all') qs.set('type', filters.type);
    if (filters?.hasErrors) qs.set('hasErrors', 'true');
    if (filters?.branchId && filters.branchId !== 'all') qs.set('branchId', filters.branchId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{
      items: ModifierGroupListItem[];
      total: number;
      errorGroupsCount: number;
      displaySettings: ModifierDisplaySettings;
    }>(`/api/v1/admin/modifiers${suffix}`, { auth: true });
  },

  createModifierGroup(input: Omit<ModifierGroup, 'id'> & { id?: string }) {
    return apiRequest<{ group: ModifierGroup; diagnostics: ModifierConfigDiagnostic[] }>(
      '/api/v1/admin/modifiers',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  updateModifierGroup(id: string, patch: Partial<Omit<ModifierGroup, 'id'>>) {
    return apiRequest<{ group: ModifierGroup; diagnostics: ModifierConfigDiagnostic[] }>(
      `/api/v1/admin/modifiers/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify(patch),
      },
    );
  },

  duplicateModifierGroup(id: string, name?: string) {
    return apiRequest<{ group: ModifierGroup }>(
      `/api/v1/admin/modifiers/${encodeURIComponent(id)}/duplicate`,
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(name ? { name } : {}),
      },
    );
  },

  reorderModifierGroups(orderedIds: string[]) {
    return apiRequest<{ ok: boolean; orderedIds: string[] }>('/api/v1/admin/modifiers/reorder', {
      method: 'POST',
      auth: true,
      body: JSON.stringify({ orderedIds }),
    });
  },

  getModifierDependencies(id: string) {
    return apiRequest<{ usage: ModifierGroupUsageMap }>(
      `/api/v1/admin/modifiers/${encodeURIComponent(id)}/dependencies`,
      { auth: true },
    );
  },

  deleteModifierGroup(id: string, forceDetach = false) {
    return apiRequest<{
      ok: boolean;
      deletedId: string;
      detachedCategoriesCount: number;
      detachedProductsCount: number;
      detachedVariantsCount: number;
    }>(`/api/v1/admin/modifiers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      auth: true,
      body: JSON.stringify({ forceDetach }),
    });
  },

  simulateModifiers(input: ModifierSimulationRequest) {
    return apiRequest<{ simulation: ModifierSimulationResult }>('/api/v1/admin/modifiers/simulate', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  getModifierDisplaySettings() {
    return apiRequest<{ settings: ModifierDisplaySettings }>(
      '/api/v1/admin/modifiers/display-settings',
      { auth: true },
    );
  },

  saveModifierDisplaySettings(input: Omit<ModifierDisplaySettings, 'updatedAt'>) {
    return apiRequest<{ settings: ModifierDisplaySettings }>(
      '/api/v1/admin/modifiers/display-settings',
      {
        method: 'PUT',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  getPublicModifierDisplaySettings() {
    return apiRequest<{ settings: ModifierDisplaySettings }>(
      '/api/v1/public/modifiers/display-settings',
    );
  },

  suggestModifiersAi(input: {
    dishName: string;
    categoryName?: string;
    ingredients?: string;
    existingGroupNames?: string[];
    mode?: 'suggest_group' | 'estimate_nutrition';
  }) {
    return apiRequest<{ suggestion: ModifierAiSuggestionResult }>('/api/v1/ai/modifiers/suggest', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  // ---------------- Chapter 19 (ARC-091..099): AST Promotions, Matrix, Combos & AI Draft ----------------

  listPromotionTemplates() {
    return apiRequest<{ templates: PromotionTemplateDefinition[] }>(
      '/api/v1/admin/marketing/promotion-templates',
      { auth: true },
    );
  },

  getPromotionCompatibilityMatrix() {
    return apiRequest<{ matrix: PromotionCompatibilityMatrixConfig }>(
      '/api/v1/admin/marketing/compatibility-matrix',
      { auth: true },
    );
  },

  savePromotionCompatibilityMatrix(matrix: PromotionCompatibilityMatrixConfig) {
    return apiRequest<{ matrix: PromotionCompatibilityMatrixConfig }>(
      '/api/v1/admin/marketing/compatibility-matrix',
      {
        method: 'PUT',
        auth: true,
        body: JSON.stringify(matrix),
      },
    );
  },

  listCombos(branchId?: string) {
    const suffix = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return apiRequest<{ combos: ComboSetRecord[] }>(`/api/v1/admin/marketing/combos${suffix}`, {
      auth: true,
    });
  },

  createCombo(payload: Omit<ComboSetRecord, 'id' | 'slug' | 'revision' | 'createdAt' | 'updatedAt'> & { id?: string; slug?: string }) {
    return apiRequest<{ combo: ComboSetRecord }>('/api/v1/admin/marketing/combos', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(payload),
    });
  },

  updateCombo(
    id: string,
    patch: Partial<Omit<ComboSetRecord, 'id' | 'revision' | 'createdAt' | 'updatedAt'>>,
  ) {
    return apiRequest<{ combo: ComboSetRecord }>(
      `/api/v1/admin/marketing/combos/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify(patch),
      },
    );
  },

  deleteCombo(id: string) {
    return apiRequest<{ ok: true; id: string }>(
      `/api/v1/admin/marketing/combos/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
        auth: true,
      },
    );
  },

  previewComboPartialRefund(input: {
    comboId: string;
    items: {
      lineId: string;
      slotId?: string;
      productId: string;
      unitPrice?: number;
      modifierSurcharge?: number;
      quantity: number;
    }[];
    refundedLineIds: string[];
  }) {
    return apiRequest<{ preview: ComboPartialRefundPreview; allocation: ComboAppliedSummary }>(
      '/api/v1/admin/marketing/combos/refund-preview',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  listPublicPromotions(branchId?: string) {
    const suffix = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return apiRequest<{ promotions: PromotionRule[] }>(`/api/v1/public/promotions${suffix}`);
  },

  listPublicCombos(branchId?: string) {
    const suffix = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return apiRequest<{ combos: ComboSetRecord[] }>(`/api/v1/public/combos${suffix}`);
  },

  suggestPromotionAi(input: {
    brief: string;
    branchNames?: string[];
    categoryNames?: string[];
    averageCheckRub?: number;
    maxMarginDiscountPercent?: number;
  }) {
    return apiRequest<{ draft: PromotionAiDraftResult }>('/api/v1/ai/promotions/suggest', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  // ---------------- Chapter 20 (ARC-096, ARC-100..ARC-105): Promo Codes, Personal Offers, Channels & Automations ----------------

  listPromoCodes(params?: {
    promotionId?: string;
    kind?: PromoCodeKind;
    status?: PromoCodeStatus;
    q?: string;
  }) {
    const qs = new URLSearchParams();
    if (params?.promotionId) qs.set('promotionId', params.promotionId);
    if (params?.kind) qs.set('kind', params.kind);
    if (params?.status) qs.set('status', params.status);
    if (params?.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ promoCodes: PromoCodeRecord[] }>(
      `/api/v1/admin/marketing/promo-codes${suffix}`,
      { auth: true },
    );
  },

  createPromoCode(input: {
    promotionId: string;
    code: string;
    kind?: PromoCodeKind;
    maxUses?: number | null;
    maxUsesPerCustomer?: number | null;
    assignedCustomerId?: string | null;
    partnerName?: string;
    utmSource?: string;
    utmMedium?: string;
    utmCampaign?: string;
    expiresAt?: string | null;
  }) {
    return apiRequest<{ promoCode: PromoCodeRecord }>('/api/v1/admin/marketing/promo-codes', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  batchGeneratePromoCodes(input: {
    promotionId: string;
    prefix?: string;
    count: number;
    length?: number;
    kind?: PromoCodeKind;
    maxUses?: number | null;
    maxUsesPerCustomer?: number | null;
    partnerName?: string;
    utmSource?: string;
    utmMedium?: string;
    utmCampaign?: string;
    expiresAt?: string | null;
  }) {
    return apiRequest<{ batchId: string; promoCodes: PromoCodeRecord[]; count: number }>(
      '/api/v1/admin/marketing/promo-codes/batch',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  updatePromoCode(
    id: string,
    patch: Partial<{
      status: PromoCodeStatus;
      maxUses: number | null;
      maxUsesPerCustomer: number | null;
      partnerName: string;
      utmSource: string;
      utmMedium: string;
      utmCampaign: string;
      expiresAt: string | null;
    }>,
  ) {
    return apiRequest<{ promoCode: PromoCodeRecord }>(
      `/api/v1/admin/marketing/promo-codes/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify(patch),
      },
    );
  },

  deletePromoCode(id: string) {
    return apiRequest<{ ok: true; id: string }>(
      `/api/v1/admin/marketing/promo-codes/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
        auth: true,
      },
    );
  },

  listPromoCodeReservations(params?: { promoCodeId?: string; limit?: number }) {
    const qs = new URLSearchParams();
    if (params?.promoCodeId) qs.set('promoCodeId', params.promoCodeId);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ reservations: PromoCodeReservationRecord[] }>(
      `/api/v1/admin/marketing/promo-codes/reservations${suffix}`,
      { auth: true },
    );
  },

  async exportPromoCodesFile(format: 'csv' | 'xlsx', promotionId?: string): Promise<Blob> {
    const qs = new URLSearchParams({ format });
    if (promotionId) qs.set('promotionId', promotionId);
    const headers: Record<string, string> = {};
    if (inMemoryToken) {
      headers.Authorization = `Bearer ${inMemoryToken}`;
    }
    const response = await fetch(`/api/v1/admin/marketing/promo-codes/export?${qs.toString()}`, {
      headers,
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      const { message, details } = parseErrorFromPayload(data, response.status);
      throw new ApiError(message, response.status, details);
    }
    return response.blob();
  },

  importPromoCodes(input: {
    format: 'csv' | 'xlsx';
    contentBase64: string;
    defaultPromotionId: string;
  }) {
    return apiRequest<{ result: PromoCodeImportResult }>(
      '/api/v1/admin/marketing/promo-codes/import',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  getPersonalOfferPolicy() {
    return apiRequest<{ policy: PersonalOfferPolicyConfig }>(
      '/api/v1/admin/marketing/personal-offers/policy',
      { auth: true },
    );
  },

  savePersonalOfferPolicy(policy: Partial<PersonalOfferPolicyConfig>) {
    return apiRequest<{ policy: PersonalOfferPolicyConfig }>(
      '/api/v1/admin/marketing/personal-offers/policy',
      {
        method: 'PUT',
        auth: true,
        body: JSON.stringify(policy),
      },
    );
  },

  getCommunicationChannels() {
    return apiRequest<{
      settings: CommunicationChannelSettings;
      readiness: ChannelReadinessSummary[];
    }>('/api/v1/admin/marketing/channels', { auth: true });
  },

  saveCommunicationChannels(
    patch: Partial<CommunicationChannelSettings> & { smtpPassword?: string },
  ) {
    return apiRequest<{
      settings: CommunicationChannelSettings;
      readiness: ChannelReadinessSummary[];
    }>('/api/v1/admin/marketing/channels', {
      method: 'PUT',
      auth: true,
      body: JSON.stringify(patch),
    });
  },

  generateVapidKeys(subject?: string) {
    return apiRequest<{
      settings: CommunicationChannelSettings;
      readiness: ChannelReadinessSummary[];
    }>('/api/v1/admin/marketing/channels/generate-vapid', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(subject ? { subject } : {}),
    });
  },

  listMarketingAutomations() {
    return apiRequest<{ automations: MarketingAutomationRecord[] }>(
      '/api/v1/admin/marketing/automations',
      { auth: true },
    );
  },

  createMarketingAutomation(input: {
    name: string;
    description?: string;
    status?: AutomationStatus;
    triggerEvent: AutomationTriggerEvent;
    conditions?: AutomationConditionRule[];
    steps: AutomationStepNode[];
    stopOnGoal?: 'order_created' | 'none';
    priority?: number;
  }) {
    return apiRequest<{ automation: MarketingAutomationRecord }>(
      '/api/v1/admin/marketing/automations',
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  updateMarketingAutomation(
    id: string,
    patch: Partial<{
      name: string;
      description: string;
      status: AutomationStatus;
      triggerEvent: AutomationTriggerEvent;
      conditions: AutomationConditionRule[];
      steps: AutomationStepNode[];
      stopOnGoal: 'order_created' | 'none';
      priority: number;
    }>,
  ) {
    return apiRequest<{ automation: MarketingAutomationRecord }>(
      `/api/v1/admin/marketing/automations/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify(patch),
      },
    );
  },

  deleteMarketingAutomation(id: string) {
    return apiRequest<{ ok: true; id: string }>(
      `/api/v1/admin/marketing/automations/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
        auth: true,
      },
    );
  },

  dryRunMarketingAutomation(id: string) {
    return apiRequest<{ preview: AutomationDryRunResult }>(
      `/api/v1/admin/marketing/automations/${encodeURIComponent(id)}/dry-run`,
      {
        method: 'POST',
        auth: true,
      },
    );
  },

  runMarketingAutomationsNow(input?: { automationId?: string; ignoreQuietHours?: boolean }) {
    return apiRequest<{
      summary: {
        evaluatedAutomations: number;
        executedSteps: number;
        skippedDuplicates: number;
        stoppedByGoal: number;
      };
    }>('/api/v1/admin/marketing/automations/run-now', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input ?? {}),
    });
  },

  listAutomationRuns(params?: { automationId?: string; limit?: number }) {
    const qs = new URLSearchParams();
    if (params?.automationId) qs.set('automationId', params.automationId);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<{ runs: AutomationRunRecord[] }>(
      `/api/v1/admin/marketing/automations/runs${suffix}`,
      { auth: true },
    );
  },

  getPublicOffers(params?: {
    branchId?: string;
    guestKey?: string;
    cartSubtotal?: number;
    guestToken?: string;
  }) {
    const qs = new URLSearchParams();
    if (params?.branchId) qs.set('branchId', params.branchId);
    if (params?.guestKey) qs.set('guestKey', params.guestKey);
    if (typeof params?.cartSubtotal === 'number') qs.set('cartSubtotal', String(params.cartSubtotal));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<StorefrontPersonalOffersResponse>(`/api/v1/public/offers${suffix}`, {
      headers: params?.guestToken ? { Authorization: `Bearer ${params.guestToken}` } : undefined,
    });
  },

  dismissPublicOffer(offerKey: string, opts?: { guestKey?: string; guestToken?: string }) {
    return apiRequest<{ dismissed: boolean }>('/api/v1/public/offers/dismiss', {
      method: 'POST',
      headers: opts?.guestToken ? { Authorization: `Bearer ${opts.guestToken}` } : undefined,
      body: JSON.stringify({ offerKey, guestKey: opts?.guestKey }),
    });
  },

  getPublicVapidKey() {
    return apiRequest<{ enabled: boolean; publicKey: string }>('/api/v1/public/push/vapid-key');
  },

  subscribeWebPush(
    input: {
      endpoint: string;
      keys: { p256dh: string; auth: string };
      phone?: string;
    },
    guestToken?: string,
  ) {
    return apiRequest<{ subscription: WebPushSubscriptionRecord }>('/api/v1/public/push/subscribe', {
      method: 'POST',
      headers: guestToken ? { Authorization: `Bearer ${guestToken}` } : undefined,
      body: JSON.stringify(input),
    });
  },

  updateGuestMarketingConsent(
    input: {
      marketingOptIn?: boolean;
      email?: string;
      timezone?: string;
      marketingChannels?: Record<string, boolean>;
    },
    guestToken: string,
  ) {
    return apiRequest<{
      marketingOptIn: boolean;
      marketingChannels: Record<string, boolean>;
      email: string;
      timezone: string;
    }>('/api/v1/public/guest/marketing-consent', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${guestToken}` },
      body: JSON.stringify(input),
    });
  },

  updateGuestBirthday(birthday: string, guestToken: string) {
    return apiRequest<{ ok: true; birthday: string; changesCount: number }>(
      '/api/v1/public/guest/birthday',
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${guestToken}` },
        body: JSON.stringify({ birthday }),
      },
    );
  },

  // ---------------- CHAPTER 21 (ARC-116..ARC-120): GUEST CABINET, ADDRESS BOOK, FAVORITES, CRM & REFERRALS ----------------
  updateGuestProfile(
    input: { name?: string; email?: string; timezone?: string },
    guestToken: string,
  ) {
    return apiRequest<{ customer: Customer; profile: GuestProfileSnapshot | null }>(
      '/api/v1/public/guest/profile',
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${guestToken}` },
        body: JSON.stringify(input),
      },
    );
  },
  getGuestInbox(guestToken: string, limit = 40) {
    return apiRequest<GuestInboxResponse>(`/api/v1/public/guest/inbox?limit=${encodeURIComponent(String(limit))}`, {
      headers: { Authorization: `Bearer ${guestToken}` },
    });
  },
  markGuestInboxRead(notificationId: string, guestToken: string) {
    return apiRequest<{ ok: boolean; unreadCount: number }>(
      `/api/v1/public/guest/inbox/${encodeURIComponent(notificationId)}/read`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${guestToken}` },
      },
    );
  },
  markAllGuestInboxRead(guestToken: string) {
    return apiRequest<{ ok: true; markedCount: number }>('/api/v1/public/guest/inbox/read-all', {
      method: 'POST',
      headers: { Authorization: `Bearer ${guestToken}` },
    });
  },
  listGuestAddresses(guestToken: string) {
    return apiRequest<{ addresses: CustomerAddressRecord[] }>('/api/v1/public/guest/addresses', {
      headers: { Authorization: `Bearer ${guestToken}` },
    });
  },
  createGuestAddress(
    input: {
      label?: string;
      address: string;
      apartment?: string;
      entrance?: string;
      floor?: string;
      intercom?: string;
      comment?: string;
      isDefault?: boolean;
    },
    guestToken: string,
  ) {
    return apiRequest<{ address: CustomerAddressRecord; addresses: CustomerAddressRecord[] }>(
      '/api/v1/public/guest/addresses',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${guestToken}` },
        body: JSON.stringify(input),
      },
    );
  },
  updateGuestAddress(
    addressId: string,
    patch: {
      label?: string;
      address?: string;
      apartment?: string;
      entrance?: string;
      floor?: string;
      intercom?: string;
      comment?: string;
      isDefault?: boolean;
    },
    guestToken: string,
  ) {
    return apiRequest<{ address: CustomerAddressRecord; addresses: CustomerAddressRecord[] }>(
      `/api/v1/public/guest/addresses/${encodeURIComponent(addressId)}`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${guestToken}` },
        body: JSON.stringify(patch),
      },
    );
  },
  deleteGuestAddress(addressId: string, guestToken: string) {
    return apiRequest<{ ok: true; addresses: CustomerAddressRecord[] }>(
      `/api/v1/public/guest/addresses/${encodeURIComponent(addressId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${guestToken}` },
      },
    );
  },
  getGuestFavorites(guestToken: string) {
    return apiRequest<{ productIds: string[] }>('/api/v1/public/guest/favorites', {
      headers: { Authorization: `Bearer ${guestToken}` },
    });
  },
  syncGuestFavorites(productIds: string[], guestToken: string, mode: 'merge' | 'replace' = 'merge') {
    return apiRequest<{ productIds: string[] }>('/api/v1/public/guest/favorites', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${guestToken}` },
      body: JSON.stringify({ productIds, mode }),
    });
  },
  toggleGuestFavorite(productId: string, guestToken: string) {
    return apiRequest<{ isFavorite: boolean; productIds: string[] }>(
      `/api/v1/public/guest/favorites/${encodeURIComponent(productId)}/toggle`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${guestToken}` },
      },
    );
  },
  getGuestReferral(guestToken: string) {
    return apiRequest<GuestReferralSummary>('/api/v1/public/guest/referral', {
      headers: { Authorization: `Bearer ${guestToken}` },
    });
  },
  applyGuestReferral(code: string, guestToken: string) {
    return apiRequest<{
      redemption: ReferralRedemptionRecord;
      refereeBonusGrantedNow: number;
      summary: GuestReferralSummary;
    }>('/api/v1/public/guest/referral/apply', {
      method: 'POST',
      headers: { Authorization: `Bearer ${guestToken}` },
      body: JSON.stringify({ code }),
    });
  },
  updateCustomerCrmAdmin(
    customerId: string,
    patch: {
      name?: string;
      email?: string;
      operatorNote?: string;
      tags?: string[];
      blacklisted?: boolean;
      blacklistReason?: string;
    },
  ) {
    return apiRequest<{ customer: Customer }>(`/api/v1/admin/customers/${encodeURIComponent(customerId)}`, {
      method: 'PATCH',
      auth: true,
      body: JSON.stringify(patch),
    });
  },
  getReferralProgramPolicy() {
    return apiRequest<{ policy: ReferralProgramPolicy }>('/api/v1/admin/loyalty/referral-policy', {
      auth: true,
    });
  },
  saveReferralProgramPolicy(patch: Partial<ReferralProgramPolicy>) {
    return apiRequest<{ policy: ReferralProgramPolicy }>('/api/v1/admin/loyalty/referral-policy', {
      method: 'PUT',
      auth: true,
      body: JSON.stringify(patch),
    });
  },
  listAdminReferrals(limit = 100) {
    return apiRequest<{
      redemptions: ReferralRedemptionRecord[];
      stats: {
        totalInvited: number;
        pending: number;
        rewarded: number;
        totalBonusesIssued: number;
      };
    }>(`/api/v1/admin/loyalty/referrals?limit=${encodeURIComponent(String(limit))}`, {
      auth: true,
    });
  },

  // Chapter 22 (ARC-121..ARC-125): KDS Stations, Branch Stock Limits & Cash Shifts
  listKdsStations(branchId?: string) {
    const q = branchId && branchId !== 'all' ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return apiRequest<{ stations: KitchenStationRecord[] }>(`/api/v1/admin/kds/stations${q}`, {
      auth: true,
    });
  },
  createKdsStation(input: {
    name: string;
    code?: string;
    branchId?: string | null;
    categoryIds?: string[];
    targetPrepMinutes?: number;
    displayOrder?: number;
    active?: boolean;
  }) {
    return apiRequest<{ station: KitchenStationRecord }>('/api/v1/admin/kds/stations', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },
  updateKdsStation(
    id: string,
    patch: Partial<{
      name: string;
      code: string;
      branchId: string | null;
      categoryIds: string[];
      targetPrepMinutes: number;
      displayOrder: number;
      active: boolean;
    }>,
  ) {
    return apiRequest<{ station: KitchenStationRecord }>(
      `/api/v1/admin/kds/stations/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify(patch),
      },
    );
  },
  deleteKdsStation(id: string) {
    return apiRequest<{ ok: boolean; id: string }>(
      `/api/v1/admin/kds/stations/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
        auth: true,
      },
    );
  },
  getKdsBoard(branchId?: string) {
    const q = branchId && branchId !== 'all' ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return apiRequest<KdsBoardResponse>(`/api/v1/admin/kds/board${q}`, { auth: true });
  },
  bumpKdsOrderItem(orderId: string, lineKey: string, status: KdsItemStatus, stationId?: string) {
    return apiRequest<{
      item: OrderKdsItemRecord;
      allItemsReady: boolean;
      readyCount: number;
      totalCount: number;
    }>(
      `/api/v1/admin/kds/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(lineKey)}`,
      {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify(stationId ? { status, stationId } : { status }),
      },
    );
  },
  listBranchStockLimits(branchId?: string) {
    const q = branchId && branchId !== 'all' ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return apiRequest<{ limits: BranchStockLimitRecord[] }>(`/api/v1/admin/kds/stock-limits${q}`, {
      auth: true,
    });
  },
  saveBranchStockLimit(input: {
    branchId: string;
    productId: string;
    remainingQty: number | null;
    lowStockThreshold?: number;
    stopReason?: string;
    autoRestoreMinutes?: number | null;
    autoRestoreAtMs?: number | null;
    forceStop?: boolean;
  }) {
    return apiRequest<{ limit: BranchStockLimitRecord }>('/api/v1/admin/kds/stock-limits', {
      method: 'PUT',
      auth: true,
      body: JSON.stringify(input),
    });
  },
  deleteBranchStockLimit(branchId: string, productId: string) {
    return apiRequest<{ ok: boolean; branchId: string; productId: string }>(
      `/api/v1/admin/kds/stock-limits/${encodeURIComponent(branchId)}/${encodeURIComponent(productId)}`,
      {
        method: 'DELETE',
        auth: true,
      },
    );
  },
  sweepBranchStockLimits() {
    return apiRequest<{ restoredCount: number; restored: { branchId: string; productId: string }[] }>(
      '/api/v1/admin/kds/stock-limits/sweep',
      {
        method: 'POST',
        auth: true,
      },
    );
  },
  listCashShifts(branchId?: string, limit = 40) {
    const params = new URLSearchParams();
    if (branchId && branchId !== 'all') params.set('branchId', branchId);
    params.set('limit', String(limit));
    return apiRequest<{ shifts: CashShiftRecord[] }>(`/api/v1/admin/shifts?${params.toString()}`, {
      auth: true,
    });
  },
  openCashShift(input: { branchId: string; openingFloat: number; note?: string }) {
    return apiRequest<{ shift: CashShiftRecord }>('/api/v1/admin/shifts/open', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },
  addCashShiftMovement(
    shiftId: string,
    input: { type: CashShiftMovementType; amount: number; reason: string },
  ) {
    return apiRequest<{ shift: CashShiftRecord; movement: CashShiftMovementRecord }>(
      `/api/v1/admin/shifts/${encodeURIComponent(shiftId)}/movements`,
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },
  closeCashShift(shiftId: string, input: { actualCash: number; note?: string }) {
    return apiRequest<{ shift: CashShiftRecord }>(
      `/api/v1/admin/shifts/${encodeURIComponent(shiftId)}/close`,
      {
        method: 'POST',
        auth: true,
        body: JSON.stringify(input),
      },
    );
  },

  // =========================================================================
  // Chapter 23 (ARC-170..ARC-174): QR Dining Tables & Quality Control / NPS
  // =========================================================================

  resolvePublicTableQr(token: string) {
    return apiRequest<{ table: PublicTableContext }>(
      `/api/v1/public/tables/${encodeURIComponent(token)}`,
    );
  },
  sendPublicTableCall(token: string, input: { callType: TableServiceCallType; note?: string }) {
    return apiRequest<{ call: TableServiceCallRecord; deduplicated: boolean }>(
      `/api/v1/public/tables/${encodeURIComponent(token)}/call`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },
  listBranchTables(branchId?: string) {
    const qs = branchId && branchId !== 'all' ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return apiRequest<{ tables: BranchTableRecord[] }>(`/api/v1/admin/tables${qs}`, {
      auth: true,
    });
  },
  createBranchTable(input: {
    branchId: string;
    tableNumber: string;
    zoneName?: string;
    seats?: number;
    active?: boolean;
    notes?: string;
  }) {
    return apiRequest<{ table: BranchTableRecord }>('/api/v1/admin/tables', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },
  updateBranchTable(
    id: string,
    patch: {
      tableNumber?: string;
      zoneName?: string;
      seats?: number;
      active?: boolean;
      notes?: string;
      regenerateQr?: boolean;
    },
  ) {
    return apiRequest<{ table: BranchTableRecord }>(
      `/api/v1/admin/tables/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify(patch),
      },
    );
  },
  deleteBranchTable(id: string) {
    return apiRequest<{ ok: boolean; id: string }>(
      `/api/v1/admin/tables/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
        auth: true,
      },
    );
  },
  getBranchTableQr(id: string) {
    return apiRequest<{ table: BranchTableRecord; targetUrl: string; qrDataUrl: string }>(
      `/api/v1/admin/tables/${encodeURIComponent(id)}/qr`,
      { auth: true },
    );
  },
  listTableServiceCalls(branchId?: string, includeResolved = false) {
    const params = new URLSearchParams();
    if (branchId && branchId !== 'all') params.set('branchId', branchId);
    if (includeResolved) params.set('includeResolved', 'true');
    const qs = params.toString() ? `?${params.toString()}` : '';
    return apiRequest<{ calls: TableServiceCallRecord[] }>(`/api/v1/admin/tables/calls${qs}`, {
      auth: true,
    });
  },
  updateTableServiceCall(id: string, status: 'acknowledged' | 'resolved') {
    return apiRequest<{ call: TableServiceCallRecord }>(
      `/api/v1/admin/tables/calls/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify({ status }),
      },
    );
  },
  getQualityOverview(branchId?: string, status?: QualityIncidentStatus | 'all') {
    const params = new URLSearchParams();
    if (branchId && branchId !== 'all') params.set('branchId', branchId);
    if (status && status !== 'all') params.set('status', status);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return apiRequest<QualityOverviewResponse>(`/api/v1/admin/quality/overview${qs}`, {
      auth: true,
    });
  },
  createQualityIncident(input: {
    branchId: string;
    orderNumber?: string;
    customerName?: string;
    customerPhone?: string;
    rating?: number | null;
    category?: QualityIncidentCategory;
    severity?: QualityIncidentSeverity;
    summary: string;
  }) {
    return apiRequest<{ incident: QualityIncidentRecord }>('/api/v1/admin/quality/incidents', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },
  updateQualityIncident(
    id: string,
    patch: {
      status?: QualityIncidentStatus;
      severity?: QualityIncidentSeverity;
      category?: QualityIncidentCategory;
      resolutionNote?: string;
    },
  ) {
    return apiRequest<{ incident: QualityIncidentRecord }>(
      `/api/v1/admin/quality/incidents/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify(patch),
      },
    );
  },
  compensateQualityIncident(
    id: string,
    input: {
      type: QualityCompensationType;
      bonusAmount?: number;
      promoDiscountPercent?: number;
      message?: string;
      resolveIncident?: boolean;
    },
  ) {
    return apiRequest<{
      incident: QualityIncidentRecord;
      promoCode?: string;
      newBonusBalance?: number;
    }>(`/api/v1/admin/quality/incidents/${encodeURIComponent(id)}/compensate`, {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  // Chapter 25 (ARC-180..ARC-184): Table Reservations & Hostess Floor Timeline
  getPublicReservationAvailability(params: {
    branchId: string;
    date: string;
    partySize: number;
    durationMinutes?: number;
  }) {
    const qs = new URLSearchParams({
      branchId: params.branchId,
      date: params.date,
      partySize: String(params.partySize),
    });
    if (params.durationMinutes) {
      qs.set('durationMinutes', String(params.durationMinutes));
    }
    return apiRequest<PublicReservationAvailabilityResponse>(
      `/api/v1/public/reservations/availability?${qs.toString()}`,
    );
  },
  createPublicReservation(input: {
    branchId: string;
    guestName: string;
    guestPhone: string;
    partySize: number;
    reservationDate: string;
    startTime: string;
    durationMinutes?: number;
    zonePreference?: string;
    comment?: string;
  }) {
    return apiRequest<{ reservation: PublicReservationSummary }>('/api/v1/public/reservations', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  getPublicReservationByCode(code: string, phoneLast4: string) {
    const qs = new URLSearchParams({ phoneLast4 });
    return apiRequest<{ reservation: PublicReservationSummary }>(
      `/api/v1/public/reservations/${encodeURIComponent(code)}?${qs.toString()}`,
    );
  },
  cancelPublicReservation(code: string, phoneLast4: string) {
    return apiRequest<{ reservation: PublicReservationSummary }>(
      `/api/v1/public/reservations/${encodeURIComponent(code)}/cancel`,
      {
        method: 'POST',
        body: JSON.stringify({ phoneLast4 }),
      },
    );
  },
  getAdminReservations(params: { branchId?: string; date?: string; status?: string } = {}) {
    const qs = new URLSearchParams();
    if (params.branchId && params.branchId !== 'all') qs.set('branchId', params.branchId);
    if (params.date) qs.set('date', params.date);
    if (params.status && params.status !== 'all') qs.set('status', params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<AdminReservationsOverviewResponse>(`/api/v1/admin/reservations${suffix}`, {
      auth: true,
    });
  },
  createAdminReservation(input: {
    branchId: string;
    guestName: string;
    guestPhone: string;
    partySize: number;
    reservationDate: string;
    startTime: string;
    durationMinutes?: number;
    zonePreference?: string;
    comment?: string;
    tableId?: string | null;
    status?: TableReservationStatus;
    source?: TableReservationSource;
    staffNote?: string;
  }) {
    return apiRequest<{ reservation: TableReservationRecord }>('/api/v1/admin/reservations', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },
  updateAdminReservation(
    id: string,
    patch: Partial<{
      status: TableReservationStatus;
      tableId: string | null;
      partySize: number;
      reservationDate: string;
      startTime: string;
      durationMinutes: number;
      comment: string;
      staffNote: string;
    }>,
  ) {
    return apiRequest<{ reservation: TableReservationRecord }>(
      `/api/v1/admin/reservations/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        auth: true,
        body: JSON.stringify(patch),
      },
    );
  },

  // ---------------- CHAPTER 24: CMS REDIRECTS, SHARED BLOCKS & MENUS ----------------
  resolvePublicCmsRoute(path: string) {
    return apiRequest<{ resolution: CmsRouteResolutionResult }>(
      `/api/v1/public/pages/resolve?path=${encodeURIComponent(path)}`,
    );
  },
  getPublicCmsMenus() {
    return apiRequest<{ menus: CmsNavigationMenuRecord[] }>('/api/v1/public/menus');
  },
  getPublicCmsSharedBlocks() {
    return apiRequest<{ blocks: CmsSharedBlockRecord[] }>('/api/v1/public/shared-blocks');
  },
  listCmsRedirects() {
    return apiRequest<{ redirects: CmsRedirectRecord[] }>('/api/v1/admin/cms/redirects', { auth: true });
  },
  saveCmsRedirect(input: {
    id?: string;
    fromPath: string;
    toPath: string;
    statusCode?: 301 | 302;
    enabled?: boolean;
    note?: string;
  }) {
    return apiRequest<{ redirect: CmsRedirectRecord }>('/api/v1/admin/cms/redirects', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },
  deleteCmsRedirect(id: string) {
    return apiRequest<{ ok: true }>(`/api/v1/admin/cms/redirects/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      auth: true,
    });
  },
  listCmsSharedBlocks() {
    return apiRequest<{ blocks: CmsSharedBlockRecord[] }>('/api/v1/admin/cms/shared-blocks', { auth: true });
  },
  saveCmsSharedBlock(input: {
    id?: string;
    slug: string;
    title: string;
    category?: CmsSharedBlockCategory;
    blocks: ContentPageBlock[];
    enabled?: boolean;
  }) {
    return apiRequest<{ block: CmsSharedBlockRecord }>('/api/v1/admin/cms/shared-blocks', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },
  deleteCmsSharedBlock(id: string) {
    return apiRequest<{ ok: true }>(`/api/v1/admin/cms/shared-blocks/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      auth: true,
    });
  },
  listCmsMenus() {
    return apiRequest<{ menus: CmsNavigationMenuRecord[] }>('/api/v1/admin/cms/menus', { auth: true });
  },
  saveCmsMenu(slot: CmsMenuSlot, input: { title?: string; items: CmsMenuItemRecord[] }) {
    return apiRequest<{ menu: CmsNavigationMenuRecord }>(`/api/v1/admin/cms/menus/${encodeURIComponent(slot)}`, {
      method: 'PUT',
      auth: true,
      body: JSON.stringify(input),
    });
  },
  anonymizeCustomer(customerId: string) {
    return apiRequest<{ ok: true; customerId: string; anonymizedAt: string }>(
      `/api/v1/admin/customers/${encodeURIComponent(customerId)}/anonymize`,
      {
        method: 'POST',
        auth: true,
      },
    );
  },

  // ---------------- CHAPTER 14–15: NOTIFICATION CENTER & SINGLE-OWNER CONFIG REGISTRY ----------------
  getOperationalNotifications() {
    return apiRequest<{
      items: {
        id: string;
        severity: 'critical' | 'warning' | 'info';
        category: string;
        title: string;
        message: string;
        targetSection: string;
        acknowledged: boolean;
      }[];
      unreadCount: number;
      generatedAt: string;
    }>('/api/v1/admin/workspace/notifications', { auth: true });
  },
  acknowledgeOperationalNotifications(ids: string[]) {
    return apiRequest<{ ok: true; acknowledgedCount: number }>('/api/v1/admin/workspace/notifications/ack', {
      method: 'POST',
      auth: true,
      body: JSON.stringify({ ids }),
    });
  },
  getConfigRegistry() {
    return apiRequest<{
      registry: {
        key: string;
        owner: string;
        section: string;
        storage: string;
        updatedAt: string | null;
      }[];
      totalKeysInDb: number;
    }>('/api/v1/admin/config/registry', { auth: true });
  },

  // ---------------- CHAPTER 26: AI GATEWAY PATCHES & UNDO ----------------
  listAiGatewayRuns() {
    return apiRequest<{
      runs: {
        id: string;
        taskType: string;
        entityType: string;
        entityId: string;
        model: string;
        promptSummary: string;
        status: 'proposed' | 'applied' | 'undone' | 'rejected';
        patch: Record<string, unknown>;
        previousSnapshot: Record<string, unknown> | null;
        actorName: string;
        createdAt: string;
        appliedAt: string | null;
        undoneAt: string | null;
      }[];
    }>('/api/v1/admin/ai/runs', { auth: true });
  },
  proposeAiPatch(input: { entityType: 'product' | 'page'; entityId: string; instruction?: string }) {
    return apiRequest<{ run: Record<string, unknown> }>('/api/v1/admin/ai/propose-patch', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },
  applyAiPatch(runId: string) {
    return apiRequest<{ ok: true; id: string; status: string }>(`/api/v1/admin/ai/runs/${encodeURIComponent(runId)}/apply`, {
      method: 'POST',
      auth: true,
    });
  },
  undoAiPatch(runId: string) {
    return apiRequest<{ ok: true; id: string; status: string }>(`/api/v1/admin/ai/runs/${encodeURIComponent(runId)}/undo`, {
      method: 'POST',
      auth: true,
    });
  },

  // ---------------- CHAPTERS 27–28: DESIGN STUDIO DRAFT/LIVE ----------------
  getDesignStudio() {
    return apiRequest<{
      draft: Record<string, unknown>;
      live: Record<string, unknown>;
      draftRevision: number;
      liveRevision: number;
      undoDepth: number;
      hasUnpublishedChanges: boolean;
      updatedAt: string;
      publishedAt: string | null;
    }>('/api/v1/admin/design/studio', { auth: true });
  },
  saveDesignStudioDraft(draft: Record<string, unknown>) {
    return apiRequest<{ ok: true; draftRevision: number; undoDepth: number; updatedAt: string }>(
      '/api/v1/admin/design/studio/draft',
      { method: 'PUT', auth: true, body: JSON.stringify({ draft }) },
    );
  },
  undoDesignStudioDraft() {
    return apiRequest<{ ok: true; draft: Record<string, unknown>; draftRevision: number; undoDepth: number }>(
      '/api/v1/admin/design/studio/undo',
      { method: 'POST', auth: true },
    );
  },
  discardDesignStudioDraft() {
    return apiRequest<{ ok: true; draft: Record<string, unknown>; draftRevision: number; undoDepth: number }>(
      '/api/v1/admin/design/studio/discard',
      { method: 'POST', auth: true },
    );
  },
  publishDesignStudio() {
    return apiRequest<{ ok: true; liveRevision: number; publishedAt: string }>(
      '/api/v1/admin/design/studio/publish',
      { method: 'POST', auth: true },
    );
  },
  listJsxCustomCategories() {
    return apiRequest<{
      categories: { id: string; label: string; description: string; sortOrder: number; createdAt: string }[];
    }>('/api/admin/templates/categories', { auth: true });
  },
  createJsxCustomCategory(input: { label: string; description?: string }) {
    return apiRequest<{
      category: { id: string; label: string; description: string; sortOrder: number; createdAt: string };
    }>('/api/admin/templates/categories', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },
  deleteJsxCustomCategory(id: string) {
    return apiRequest<{ ok: true; reassignedCount: number }>(
      `/api/admin/templates/categories/${encodeURIComponent(id)}`,
      { method: 'DELETE', auth: true },
    );
  },

  // ---------------- CHAPTERS 30, 33: EXTERNAL API KEYS & SLO ----------------
  listExternalApiKeys() {
    return apiRequest<{
      keys: {
        id: string;
        name: string;
        keyPrefix: string;
        scopes: string[];
        enabled: boolean;
        lastUsedAt: string | null;
        createdBy: string;
        createdAt: string;
      }[];
    }>('/api/v1/admin/integrations/api-keys', { auth: true });
  },
  createExternalApiKey(input: { name: string; scopes: string[] }) {
    return apiRequest<{
      id: string;
      name: string;
      keyPrefix: string;
      rawKey: string;
      scopes: string[];
      createdAt: string;
    }>('/api/v1/admin/integrations/api-keys', {
      method: 'POST',
      auth: true,
      body: JSON.stringify(input),
    });
  },
  deleteExternalApiKey(id: string) {
    return apiRequest<{ ok: true; id: string }>(
      `/api/v1/admin/integrations/api-keys/${encodeURIComponent(id)}`,
      { method: 'DELETE', auth: true },
    );
  },
  getOpsSloSnapshot() {
    return apiRequest<{
      status: 'healthy' | 'degraded';
      uptimeSeconds: number;
      nodeVersion: string;
      memoryMb: { rss: number; heapUsed: number; heapTotal: number };
      queues: { pendingJobs: number; failedJobs: number; pendingOutbox: number };
      checkedAt: string;
    }>('/api/v1/admin/ops/slo', { auth: true });
  },

  getPublicReservationSettings() {
    return apiRequest<{ settings: import('../types/domain').ReservationSettings }>(
      '/api/v1/public/reservations/settings',
    );
  },
  getAdminReservationSettings() {
    return apiRequest<{ settings: import('../types/domain').ReservationSettings }>(
      '/api/v1/admin/reservations/settings',
      { auth: true },
    );
  },
  updateAdminReservationSettings(settings: import('../types/domain').ReservationSettings) {
    return apiRequest<{ ok: true; settings: import('../types/domain').ReservationSettings }>(
      '/api/v1/admin/reservations/settings',
      {
        method: 'PUT',
        auth: true,
        body: JSON.stringify({ settings }),
      },
    );
  },

  // ---------------- TRAXIO-STYLE AUTO-UPDATER (SUPER_ADMIN) ----------------
  getUpdateStatus() {
    return apiRequest<{
      currentVersion: string;
      latestVersion: string;
      updateAvailable: boolean;
      repoUrl: string;
      autoCheck: boolean;
      intervalMin: number;
      hasToken: boolean;
      lastCheckedAt: string;
      lastError: string;
      webhookEnabled: boolean;
      releases: {
        tagName: string;
        name: string;
        body: string;
        publishedAt: string;
        htmlUrl: string;
        prerelease: boolean;
      }[];
    }>('/api/v1/admin/ops/updates/status', { auth: true });
  },

  checkUpdatesNow() {
    return apiRequest<{
      currentVersion: string;
      latestVersion: string;
      updateAvailable: boolean;
      repoUrl: string;
      autoCheck: boolean;
      intervalMin: number;
      hasToken: boolean;
      lastCheckedAt: string;
      lastError: string;
      webhookEnabled: boolean;
      releases: {
        tagName: string;
        name: string;
        body: string;
        publishedAt: string;
        htmlUrl: string;
        prerelease: boolean;
      }[];
    }>('/api/v1/admin/ops/updates/check', {
      method: 'POST',
      auth: true,
    });
  },

  saveUpdateConfig(input: {
    repoUrl: string;
    autoCheck: boolean;
    intervalMin: number;
    githubToken?: string;
  }) {
    return apiRequest<{
      currentVersion: string;
      latestVersion: string;
      updateAvailable: boolean;
      repoUrl: string;
      autoCheck: boolean;
      intervalMin: number;
      hasToken: boolean;
      lastCheckedAt: string;
      lastError: string;
      webhookEnabled: boolean;
      releases: {
        tagName: string;
        name: string;
        body: string;
        publishedAt: string;
        htmlUrl: string;
        prerelease: boolean;
      }[];
    }>('/api/v1/admin/ops/updates/config', {
      method: 'PUT',
      auth: true,
      body: JSON.stringify(input),
    });
  },

  applyUpdate(tag: string, action: 'update' | 'rollback' = 'update') {
    return apiRequest<{
      triggered: boolean;
      command: string;
      message: string;
    }>('/api/v1/admin/ops/updates/apply', {
      method: 'POST',
      auth: true,
      body: JSON.stringify({ tag, action }),
    });
  },

  getUpdateProgress() {
    return apiRequest<{
      webhookEnabled: boolean;
      agentReachable: boolean;
      status: 'idle' | 'running' | 'success' | 'failed';
      action: string;
      targetTag: string;
      startedAt: string;
      finishedAt: string;
      exitCode: number | null;
      logLines: string[];
    }>('/api/v1/admin/ops/updates/progress', { auth: true });
  },
};
