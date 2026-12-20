import crypto from 'node:crypto';
import type {
  EntitlementModuleKey,
  InstanceIdentityRecord,
  LicenseControlPlaneSnapshot,
  LicenseEffectiveStatus,
  LicenseEmergencyOverride,
  LicenseEntitlements,
  LicenseLeasePayload,
  LicenseLeaseRecord,
  LicenseLimits,
  LicenseMode,
  LicenseModeHistoryEntry,
  LicenseState,
  LicenseUsageMetrics,
  PermissionKey,
  SsoTrustedKeyRecord,
  UserRole,
} from '../../types/domain.ts';
import type { PgDatabase } from '../pg/client.ts';
import { assertSafeOutboundUrl } from './defenseInDepth.ts';

const INSTANCE_ROW_ID = 'primary';
const EMERGENCY_OVERRIDE_SETTING_KEY = 'license_emergency_override';
const APP_VERSION = process.env.npm_package_version || '2.0.0';
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const WARNING_WINDOW_MS = 7 * DAY_MS;
const RESTRICTED_TO_SUSPENDED_WINDOW_MS = 7 * DAY_MS;
const CLOCK_ROLLBACK_TOLERANCE_MS = 60 * 1000;

export const ENTITLEMENT_MODULE_CATALOG: {
  key: EntitlementModuleKey;
  label: string;
  description: string;
}[] = [
  {
    key: 'ai_gateway',
    label: 'AI Стратег и Gateway',
    description: 'Анализ сети, меню и акций через серверный AI Gateway',
  },
  {
    key: 'telegram_mini_app',
    label: 'Telegram-бот и Mini App',
    description: 'Операционные уведомления филиалов и интерактивные кнопки заказов',
  },
  {
    key: 'pos_integrations',
    label: 'Интеграции POS (iiko / Frontpad)',
    description: 'Двусторонняя синхронизация меню, стоп-листов и заказов с кассой',
  },
  {
    key: 's3_storage',
    label: 'Объектное хранилище S3 / CDN',
    description: 'Вынос медиа-активов и резервных копий в S3-совместимое хранилище',
  },
  {
    key: 'design_studio',
    label: 'Студия тем и дизайн-токены',
    description: 'Конструктор тем витрины, типографики и SVG-иконок',
  },
  {
    key: 'loyalty_advanced',
    label: 'Продвинутая лояльность и RFM',
    description: 'Уровни кэшбэка, партии сгорания бонусов и сегментация гостей',
  },
  {
    key: 'delivery_zones_geo',
    label: 'Гео-зоны доставки и DaData',
    description: 'Полигоны доставки, авто-роутинг филиалов и подсказки адресов',
  },
];

export const DEFAULT_BOOTSTRAP_ENTITLEMENTS: LicenseEntitlements = {
  ai_gateway: true,
  telegram_mini_app: true,
  pos_integrations: true,
  s3_storage: true,
  design_studio: true,
  loyalty_advanced: true,
  delivery_zones_geo: true,
};

export const DEFAULT_BOOTSTRAP_LIMITS: LicenseLimits = {
  maxBranches: 10,
  maxProducts: 500,
  maxStaffUsers: 50,
};

function base64UrlDecode(input: string): Buffer {
  const padded =
    input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.trim()) return value;
  return new Date().toISOString();
}

function toIsoOrNull(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  return toIso(value);
}

function parseJsonObject<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
}

function normalizeEntitlements(raw?: Partial<LicenseEntitlements> | null): LicenseEntitlements {
  return {
    ai_gateway: raw?.ai_gateway !== undefined ? Boolean(raw.ai_gateway) : true,
    telegram_mini_app: raw?.telegram_mini_app !== undefined ? Boolean(raw.telegram_mini_app) : true,
    pos_integrations: raw?.pos_integrations !== undefined ? Boolean(raw.pos_integrations) : true,
    s3_storage: raw?.s3_storage !== undefined ? Boolean(raw.s3_storage) : true,
    design_studio: raw?.design_studio !== undefined ? Boolean(raw.design_studio) : true,
    loyalty_advanced: raw?.loyalty_advanced !== undefined ? Boolean(raw.loyalty_advanced) : true,
    delivery_zones_geo: raw?.delivery_zones_geo !== undefined ? Boolean(raw.delivery_zones_geo) : true,
  };
}

function normalizeLimitValue(val: unknown, fallback: number | null): number | null {
  if (val === null) return null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Math.max(0, Math.floor(val));
  }
  return fallback;
}

function normalizeLimits(raw?: Partial<LicenseLimits> | null): LicenseLimits {
  return {
    maxBranches: normalizeLimitValue(raw?.maxBranches, DEFAULT_BOOTSTRAP_LIMITS.maxBranches),
    maxProducts: normalizeLimitValue(raw?.maxProducts, DEFAULT_BOOTSTRAP_LIMITS.maxProducts),
    maxStaffUsers: normalizeLimitValue(raw?.maxStaffUsers, DEFAULT_BOOTSTRAP_LIMITS.maxStaffUsers),
  };
}

export function computePublicKeyFingerprint(publicKeyPem: string): string {
  return crypto
    .createHash('sha256')
    .update(publicKeyPem.trim(), 'utf8')
    .digest('hex')
    .slice(0, 16);
}

function mapIdentityRow(row: Record<string, unknown>): InstanceIdentityRecord {
  return {
    instanceId: String(row.instance_id),
    tenantId: String(row.tenant_id ?? 'tenant-default'),
    tenantName: String(row.tenant_name ?? 'Kuro & Rice'),
    subscriptionId: String(row.subscription_id ?? 'sub-bootstrap'),
    domain: String(row.domain ?? 'localhost'),
    appVersion: String(row.app_version ?? APP_VERSION),
    centralPlatformUrl: String(row.central_platform_url ?? ''),
    enrolledAt: toIso(row.enrolled_at),
    reboundAt: toIsoOrNull(row.rebound_at),
    heartbeatStatus: (String(row.heartbeat_status ?? 'unconfigured') as InstanceIdentityRecord['heartbeatStatus']),
    lastHeartbeatAt: toIsoOrNull(row.last_heartbeat_at),
    lastHeartbeatError: String(row.last_heartbeat_error ?? ''),
  };
}

function mapKeyRow(row: Record<string, unknown>): SsoTrustedKeyRecord {
  const pem = String(row.public_key_pem ?? '');
  return {
    kid: String(row.kid),
    issuer: String(row.issuer ?? 'restavo-central'),
    publicKeyPem: pem,
    fingerprint: computePublicKeyFingerprint(pem),
    status: String(row.status ?? 'active') as SsoTrustedKeyRecord['status'],
    label: String(row.label ?? ''),
    createdAt: toIso(row.created_at),
    revokedAt: toIsoOrNull(row.revoked_at),
  };
}

function mapLeaseRow(row: Record<string, unknown>): LicenseLeaseRecord {
  return {
    id: String(row.id),
    leaseId: String(row.lease_id),
    kid: String(row.kid),
    instanceId: String(row.instance_id),
    planCode: String(row.plan_code ?? 'growth'),
    planName: String(row.plan_name ?? 'RESTAVO Growth'),
    issuedAt: new Date(Number(row.issued_at_ms)).toISOString(),
    paidUntil: new Date(Number(row.paid_until_ms)).toISOString(),
    graceUntil: new Date(Number(row.grace_until_ms)).toISOString(),
    monotonicSeenAt: new Date(Number(row.monotonic_seen_at_ms)).toISOString(),
    suspended: Boolean(row.suspended),
    entitlements: normalizeEntitlements(parseJsonObject(row.entitlements_json, {})),
    limits: normalizeLimits(parseJsonObject(row.limits_json, {})),
    source: String(row.source ?? 'enrollment_bootstrap') as LicenseLeaseRecord['source'],
    createdAt: toIso(row.created_at),
  };
}

// ---------------- ARC-161: PERSISTENT INSTANCE IDENTITY & ENROLLMENT ----------------

export async function ensureInstanceIdentity(db: PgDatabase): Promise<InstanceIdentityRecord> {
  const existing = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM instance_identity WHERE id = $1',
    [INSTANCE_ROW_ID],
  );
  if (existing) {
    return mapIdentityRow(existing);
  }

  const envInstanceId = process.env.RESTAVO_INSTANCE_ID?.trim();
  const instanceId =
    envInstanceId && envInstanceId.length >= 6
      ? envInstanceId
      : `rst-inst-${crypto.randomBytes(6).toString('hex')}`;
  const centralUrl = process.env.RESTAVO_CENTRAL_URL?.trim() || '';
  const appDomain = (() => {
    const rawUrl = process.env.APP_URL?.trim();
    if (!rawUrl || rawUrl === 'MY_APP_URL') return 'localhost';
    try {
      return new URL(rawUrl).hostname || 'localhost';
    } catch {
      return rawUrl.slice(0, 120);
    }
  })();

  await db.query(
    `INSERT INTO instance_identity (
       id, instance_id, tenant_id, tenant_name, subscription_id, domain,
       app_version, central_platform_url, enrolled_at, heartbeat_status, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), $9, NOW())
     ON CONFLICT (id) DO NOTHING`,
    [
      INSTANCE_ROW_ID,
      instanceId,
      process.env.RESTAVO_TENANT_ID?.trim() || 'tenant-primary',
      process.env.RESTAVO_TENANT_NAME?.trim() || 'Kuro & Rice',
      process.env.RESTAVO_SUBSCRIPTION_ID?.trim() || 'sub-bootstrap',
      appDomain,
      APP_VERSION,
      centralUrl,
      centralUrl ? 'offline' : 'unconfigured',
    ],
  );

  // Sync env-provided central Ed25519 public key if configured
  await syncEnvTrustedPublicKey(db);

  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM instance_identity WHERE id = $1',
    [INSTANCE_ROW_ID],
  );
  if (!row) throw new Error('Не удалось инициализировать instance_identity в PostgreSQL.');
  return mapIdentityRow(row);
}

export async function getInstanceId(db: PgDatabase): Promise<string> {
  const identity = await ensureInstanceIdentity(db);
  return identity.instanceId;
}

export async function enrollOrRebindInstance(
  db: PgDatabase,
  input: {
    tenantName?: string;
    tenantId?: string;
    subscriptionId?: string;
    domain?: string;
    centralPlatformUrl?: string;
    rebindNewInstanceId?: boolean;
    actor: string;
  },
): Promise<InstanceIdentityRecord> {
  const current = await ensureInstanceIdentity(db);

  if (input.centralPlatformUrl && input.centralPlatformUrl.trim()) {
    const ssrf = await assertSafeOutboundUrl(input.centralPlatformUrl.trim(), {
      db,
      path: '/api/admin/license/enroll',
    });
    if (!ssrf.allowed) {
      throw new Error(`URL центральной платформы отклонён SSRF-фильтром: ${ssrf.reason}`);
    }
  }

  const nextInstanceId = input.rebindNewInstanceId
    ? `rst-inst-${crypto.randomBytes(6).toString('hex')}`
    : current.instanceId;
  const nextCentralUrl =
    input.centralPlatformUrl !== undefined ? input.centralPlatformUrl.trim() : current.centralPlatformUrl;

  await db.query(
    `UPDATE instance_identity
     SET instance_id = $2,
         tenant_id = $3,
         tenant_name = $4,
         subscription_id = $5,
         domain = $6,
         central_platform_url = $7,
         heartbeat_status = CASE WHEN $7 = '' THEN 'unconfigured' ELSE heartbeat_status END,
         rebound_at = CASE WHEN $8 THEN NOW() ELSE rebound_at END,
         updated_at = NOW()
     WHERE id = $1`,
    [
      INSTANCE_ROW_ID,
      nextInstanceId,
      input.tenantId?.trim() || current.tenantId,
      input.tenantName?.trim() || current.tenantName,
      input.subscriptionId?.trim() || current.subscriptionId,
      input.domain?.trim() || current.domain,
      nextCentralUrl,
      Boolean(input.rebindNewInstanceId),
    ],
  );

  if (input.rebindNewInstanceId) {
    // Rebind invalidates old leases tied to previous instance_id
    await db.query('UPDATE license_leases SET is_active = 0 WHERE is_active = 1');
    await recordLicenseModeTransition(
      db,
      'active',
      'active',
      `Перепривязка инстанса: ${current.instanceId} -> ${nextInstanceId}`,
      input.actor,
      null,
    );
  }

  return ensureInstanceIdentity(db);
}

// ---------------- ARC-162: TRUSTED CENTRAL ED25519 PUBLIC KEYS & SSO VERIFICATION ----------------

export async function syncEnvTrustedPublicKey(db: PgDatabase): Promise<void> {
  const rawPem = process.env.RESTAVO_CENTRAL_PUBLIC_KEY_PEM?.trim();
  if (!rawPem) return;
  const normalizedPem = rawPem.replace(/\\n/g, '\n');
  const kid = process.env.RESTAVO_CENTRAL_KEY_ID?.trim() || 'central-env-key-1';
  try {
    crypto.createPublicKey(normalizedPem);
  } catch {
    return;
  }
  await db.query(
    `INSERT INTO sso_trusted_keys (kid, issuer, public_key_pem, status, label, created_at)
     VALUES ($1, 'restavo-central', $2, 'active', 'Ключ из окружения RESTAVO_CENTRAL_PUBLIC_KEY_PEM', NOW())
     ON CONFLICT (kid) DO UPDATE SET public_key_pem = EXCLUDED.public_key_pem, status = 'active', revoked_at = NULL`,
    [kid, normalizedPem],
  );
}

export async function listSsoTrustedKeys(db: PgDatabase): Promise<SsoTrustedKeyRecord[]> {
  await syncEnvTrustedPublicKey(db);
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM sso_trusted_keys ORDER BY created_at DESC',
  );
  return res.rows.map(mapKeyRow);
}

export async function registerSsoTrustedKey(
  db: PgDatabase,
  input: { kid: string; issuer?: string; publicKeyPem: string; label?: string },
): Promise<SsoTrustedKeyRecord> {
  const normalizedPem = input.publicKeyPem.trim().replace(/\\n/g, '\n');
  let keyObj: crypto.KeyObject;
  try {
    keyObj = crypto.createPublicKey(normalizedPem);
  } catch {
    throw new Error('Некорректный формат публичного ключа PEM.');
  }
  if (keyObj.asymmetricKeyType !== 'ed25519') {
    throw new Error('Ожидается публичный ключ алгоритма Ed25519.');
  }

  await db.query(
    `INSERT INTO sso_trusted_keys (kid, issuer, public_key_pem, status, label, created_at, revoked_at)
     VALUES ($1, $2, $3, 'active', $4, NOW(), NULL)
     ON CONFLICT (kid) DO UPDATE SET
       issuer = EXCLUDED.issuer,
       public_key_pem = EXCLUDED.public_key_pem,
       status = 'active',
       label = EXCLUDED.label,
       revoked_at = NULL`,
    [input.kid.trim(), input.issuer?.trim() || 'restavo-central', normalizedPem, input.label?.trim() || ''],
  );

  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM sso_trusted_keys WHERE kid = $1',
    [input.kid.trim()],
  );
  if (!row) throw new Error('Не удалось сохранить публичный ключ SSO.');
  return mapKeyRow(row);
}

export async function revokeSsoTrustedKey(db: PgDatabase, kid: string): Promise<boolean> {
  const res = await db.query(
    `UPDATE sso_trusted_keys SET status = 'revoked', revoked_at = NOW() WHERE kid = $1 AND status <> 'revoked'`,
    [kid.trim()],
  );
  return res.rowCount > 0;
}

export type CentralSsoVerifyOutcome =
  | {
      ok: true;
      kid: string;
      issuer: string;
      actorEmail: string;
      actorName: string;
      jti: string;
      reason: string;
      delegatedRole: UserRole;
      delegatedPermissions: PermissionKey[];
      sessionTtlSec: number;
      instanceId: string;
      verifiedAt: string;
    }
  | {
      ok: false;
      status: number;
      code: string;
      error: string;
    };

/**
 * ARC-162: Strictly verifies an Ed25519 SSO token signed by the Central RESTAVO Platform.
 * Private keys NEVER exist on the instance. Validates kid, signature, iss, aud, instanceId,
 * purpose, exp, mandatory reason, and atomic jti anti-replay in PostgreSQL.
 */
export async function verifyCentralEd25519SsoToken(
  db: PgDatabase,
  token: string,
): Promise<CentralSsoVerifyOutcome> {
  if (!token || typeof token !== 'string' || !token.includes('.')) {
    return {
      ok: false,
      status: 400,
      code: 'SSO_TOKEN_MALFORMED',
      error: 'Некорректный формат Ed25519 SSO-токена.',
    };
  }

  const parts = token.trim().split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return {
      ok: false,
      status: 400,
      code: 'SSO_TOKEN_MALFORMED',
      error: 'Ожидается формат <payloadB64>.<signatureB64>.',
    };
  }
  const [payloadB64, sigB64] = parts;

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as Record<string, unknown>;
  } catch {
    return {
      ok: false,
      status: 400,
      code: 'SSO_PAYLOAD_INVALID',
      error: 'Не удалось декодировать полезную нагрузку SSO-токена.',
    };
  }

  const kid = typeof payload.kid === 'string' ? payload.kid.trim() : '';
  if (!kid) {
    return {
      ok: false,
      status: 401,
      code: 'SSO_KID_MISSING',
      error: 'В токене отсутствует идентификатор публичного ключа (kid).',
    };
  }

  await syncEnvTrustedPublicKey(db);
  const keyRow = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM sso_trusted_keys WHERE kid = $1',
    [kid],
  );
  if (!keyRow) {
    return {
      ok: false,
      status: 401,
      code: 'SSO_KEY_UNKNOWN',
      error: `Доверенный публичный ключ "${kid}" не зарегистрирован на этом инстансе.`,
    };
  }
  const key = mapKeyRow(keyRow);
  if (key.status === 'revoked') {
    return {
      ok: false,
      status: 401,
      code: 'SSO_KEY_REVOKED',
      error: `Публичный ключ "${kid}" отозван и больше не принимается.`,
    };
  }

  let signatureValid = false;
  try {
    const pubKey = crypto.createPublicKey(key.publicKeyPem);
    signatureValid = crypto.verify(null, Buffer.from(payloadB64), pubKey, base64UrlDecode(sigB64));
  } catch {
    signatureValid = false;
  }
  if (!signatureValid) {
    return {
      ok: false,
      status: 401,
      code: 'SSO_SIGNATURE_INVALID',
      error: 'Цифровая подпись Ed25519 не прошла проверку.',
    };
  }

  const identity = await ensureInstanceIdentity(db);
  const nowSec = Math.floor(Date.now() / 1000);

  if (payload.iss !== key.issuer) {
    return {
      ok: false,
      status: 403,
      code: 'SSO_ISSUER_MISMATCH',
      error: `Недопустимый издатель токена (iss="${String(payload.iss ?? '')}").`,
    };
  }

  if (payload.aud !== 'restavo-instance') {
    return {
      ok: false,
      status: 403,
      code: 'SSO_AUDIENCE_MISMATCH',
      error: 'Недопустимая аудитория SSO-токена (aud).',
    };
  }

  const purpose = String(payload.purpose ?? '');
  if (purpose !== 'superadmin_sso' && purpose !== 'delegated_support_sso') {
    return {
      ok: false,
      status: 403,
      code: 'SSO_PURPOSE_INVALID',
      error: 'Недопустимое назначение SSO-токена.',
    };
  }

  const tokenInstanceId = String(payload.instanceId ?? payload.instanceUid ?? '');
  if (!tokenInstanceId || tokenInstanceId !== identity.instanceId) {
    return {
      ok: false,
      status: 403,
      code: 'SSO_INSTANCE_MISMATCH',
      error: `Токен выпущен для другого инстанса ("${tokenInstanceId || 'не указан'}"), текущий: "${identity.instanceId}".`,
    };
  }

  const exp = Number(payload.exp);
  const iat = Number(payload.iat ?? nowSec);
  if (!Number.isFinite(exp) || nowSec > exp) {
    return {
      ok: false,
      status: 401,
      code: 'SSO_TOKEN_EXPIRED',
      error: 'Срок действия одноразового SSO-токена истёк.',
    };
  }
  if (Number.isFinite(iat) && iat > nowSec + 60) {
    return {
      ok: false,
      status: 401,
      code: 'SSO_IAT_IN_FUTURE',
      error: 'Время выпуска токена (iat) находится в будущем.',
    };
  }

  const reason = typeof payload.reason === 'string' ? payload.reason.trim() : '';
  if (reason.length < 3) {
    return {
      ok: false,
      status: 400,
      code: 'SSO_REASON_REQUIRED',
      error: 'Делегированный SSO-вход требует указания причины обращения (reason).',
    };
  }

  const jti = typeof payload.jti === 'string' ? payload.jti.trim() : '';
  if (!jti || jti.length < 8) {
    return {
      ok: false,
      status: 400,
      code: 'SSO_JTI_MISSING',
      error: 'В SSO-токене отсутствует уникальный идентификатор jti.',
    };
  }

  // Atomic jti anti-replay in PostgreSQL (safe under concurrent requests)
  const insertedJti = await db.queryOne<{ jti: string }>(
    `INSERT INTO used_sso_jtis (jti, expires_at_sec)
     VALUES ($1, $2)
     ON CONFLICT (jti) DO NOTHING
     RETURNING jti`,
    [jti, Math.floor(exp)],
  );
  if (!insertedJti) {
    return {
      ok: false,
      status: 409,
      code: 'SSO_TOKEN_REPLAYED',
      error: 'SSO-токен уже был использован ранее (защита от повтора jti).',
    };
  }

  const rawRole = String(payload.role ?? 'SUPER_ADMIN');
  const delegatedRole: UserRole =
    rawRole === 'OWNER' || rawRole === 'BRANCH_MANAGER' ? rawRole : 'SUPER_ADMIN';
  const delegatedPermissions = Array.isArray(payload.permissions)
    ? (payload.permissions.filter((p): p is PermissionKey => typeof p === 'string') as PermissionKey[])
    : [];
  const rawTtl = Number(payload.sessionTtlSec ?? 3600);
  const sessionTtlSec = Number.isFinite(rawTtl)
    ? Math.max(60, Math.min(7200, Math.floor(rawTtl)))
    : 3600;

  return {
    ok: true,
    kid,
    issuer: key.issuer,
    actorEmail: String(payload.actorEmail ?? 'support@restavo.ru'),
    actorName: String(payload.actorName ?? 'Инженер поддержки RESTAVO'),
    jti,
    reason,
    delegatedRole,
    delegatedPermissions,
    sessionTtlSec,
    instanceId: identity.instanceId,
    verifiedAt: new Date().toISOString(),
  };
}

// ---------------- ARC-163 & ARC-165: SIGNED LICENSE LEASE, ANTI-ROLLBACK & 5 MODES ----------------

async function recordLicenseModeTransition(
  db: PgDatabase,
  previousMode: string,
  nextMode: string,
  reason: string,
  actor: string,
  leaseId: string | null,
): Promise<void> {
  await db.query(
    `INSERT INTO license_mode_history (id, previous_mode, next_mode, reason, actor, lease_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, NOW())`,
    [`lmh-${crypto.randomUUID().slice(0, 12)}`, previousMode, nextMode, reason, actor, leaseId],
  );
}

async function getEmergencyOverride(db: PgDatabase, nowMs: number): Promise<LicenseEmergencyOverride | null> {
  const row = await db.queryOne<{ value_json: string }>(
    'SELECT value_json FROM app_settings WHERE key = $1',
    [EMERGENCY_OVERRIDE_SETTING_KEY],
  );
  if (!row) return null;
  const parsed = parseJsonObject<LicenseEmergencyOverride | null>(row.value_json, null);
  if (!parsed || !parsed.active) return null;
  if (typeof parsed.expiresAtMs !== 'number' || nowMs > parsed.expiresAtMs) {
    return null;
  }
  return parsed;
}

export async function setLicenseEmergencyOverride(
  db: PgDatabase,
  input: {
    active: boolean;
    forcedMode?: 'active' | 'warning' | 'grace';
    durationHours?: number;
    reason: string;
    actor: string;
  },
): Promise<LicenseEmergencyOverride | null> {
  const before = await resolveEffectiveLicenseState(db);
  if (!input.active) {
    await db.query('DELETE FROM app_settings WHERE key = $1', [EMERGENCY_OVERRIDE_SETTING_KEY]);
    const after = await resolveEffectiveLicenseState(db);
    await recordLicenseModeTransition(
      db,
      before.mode,
      after.mode,
      `Снято аварийное переопределение: ${input.reason}`,
      input.actor,
      null,
    );
    return null;
  }

  const now = Date.now();
  const hours = Math.max(1, Math.min(72, Math.floor(input.durationHours ?? 24)));
  const override: LicenseEmergencyOverride = {
    active: true,
    forcedMode: input.forcedMode ?? 'grace',
    reason: input.reason.trim(),
    actor: input.actor,
    activatedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + hours * HOUR_MS).toISOString(),
    expiresAtMs: now + hours * HOUR_MS,
  };

  await db.query(
    `INSERT INTO app_settings (key, value_json, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = NOW()`,
    [EMERGENCY_OVERRIDE_SETTING_KEY, JSON.stringify(override)],
  );

  await recordLicenseModeTransition(
    db,
    before.mode,
    override.forcedMode,
    `Аварийное переопределение (${hours}ч): ${override.reason}`,
    input.actor,
    null,
  );
  await syncLegacyLicenseStateSetting(db);
  return override;
}

export async function getActiveLicenseLease(db: PgDatabase): Promise<LicenseLeaseRecord | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM license_leases WHERE is_active = 1 ORDER BY created_at DESC LIMIT 1',
  );
  return row ? mapLeaseRow(row) : null;
}

export async function applySignedLicenseLease(
  db: PgDatabase,
  signedLeaseToken: string,
  source: 'central_heartbeat' | 'manual_upload',
  actor: string,
): Promise<
  | { ok: true; lease: LicenseLeaseRecord; effective: LicenseEffectiveStatus }
  | { ok: false; status: number; code: string; error: string }
> {
  if (!signedLeaseToken || !signedLeaseToken.includes('.')) {
    return {
      ok: false,
      status: 400,
      code: 'LEASE_MALFORMED',
      error: 'Некорректный формат подписанного lease-токена.',
    };
  }

  const parts = signedLeaseToken.trim().split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return {
      ok: false,
      status: 400,
      code: 'LEASE_MALFORMED',
      error: 'Ожидается формат <payloadB64>.<signatureB64>.',
    };
  }
  const [payloadB64, sigB64] = parts;

  let payload: LicenseLeasePayload;
  try {
    payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as LicenseLeasePayload;
  } catch {
    return {
      ok: false,
      status: 400,
      code: 'LEASE_PAYLOAD_INVALID',
      error: 'Не удалось декодировать JSON подписанного lease.',
    };
  }

  const kid = typeof payload.kid === 'string' ? payload.kid.trim() : '';
  if (!kid) {
    return { ok: false, status: 401, code: 'LEASE_KID_MISSING', error: 'Отсутствует kid в lease.' };
  }

  await syncEnvTrustedPublicKey(db);
  const keyRow = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM sso_trusted_keys WHERE kid = $1',
    [kid],
  );
  if (!keyRow) {
    return {
      ok: false,
      status: 401,
      code: 'LEASE_KEY_UNKNOWN',
      error: `Публичный ключ "${kid}" не найден среди доверенных ключей.`,
    };
  }
  const key = mapKeyRow(keyRow);
  if (key.status === 'revoked') {
    return {
      ok: false,
      status: 401,
      code: 'LEASE_KEY_REVOKED',
      error: `Публичный ключ "${kid}" отозван.`,
    };
  }

  let validSig = false;
  try {
    const pubKey = crypto.createPublicKey(key.publicKeyPem);
    validSig = crypto.verify(null, Buffer.from(payloadB64), pubKey, base64UrlDecode(sigB64));
  } catch {
    validSig = false;
  }
  if (!validSig) {
    return {
      ok: false,
      status: 401,
      code: 'LEASE_SIGNATURE_INVALID',
      error: 'Цифровая подпись Ed25519 лицензионного lease недействительна.',
    };
  }

  const identity = await ensureInstanceIdentity(db);
  if (payload.instanceId !== identity.instanceId) {
    return {
      ok: false,
      status: 403,
      code: 'LEASE_INSTANCE_MISMATCH',
      error: `Лицензионный lease выдан для другого инстанса ("${payload.instanceId}"), текущий: "${identity.instanceId}".`,
    };
  }

  if (
    !payload.leaseId ||
    typeof payload.issuedAtMs !== 'number' ||
    typeof payload.paidUntilMs !== 'number' ||
    typeof payload.graceUntilMs !== 'number' ||
    payload.graceUntilMs < payload.paidUntilMs
  ) {
    return {
      ok: false,
      status: 400,
      code: 'LEASE_FIELDS_INVALID',
      error: 'В lease отсутствуют обязательные временные метки paidUntilMs / graceUntilMs.',
    };
  }

  const before = await resolveEffectiveLicenseState(db);
  const prevRow = await db.queryOne<{ monotonic_seen_at_ms: string | number; issued_at_ms: string | number }>(
    'SELECT monotonic_seen_at_ms, issued_at_ms FROM license_leases WHERE is_active = 1 ORDER BY created_at DESC LIMIT 1',
  );
  const nowMs = Date.now();
  const prevMonotonic = prevRow ? Number(prevRow.monotonic_seen_at_ms) : 0;
  const monotonicSeenAtMs = Math.max(nowMs, prevMonotonic);

  const normalizedEntitlements = normalizeEntitlements(payload.entitlements);
  const normalizedLimits = normalizeLimits(payload.limits);
  const id = `lease-${crypto.randomUUID().slice(0, 12)}`;

  await db.transaction(async (tx) => {
    await tx.query('UPDATE license_leases SET is_active = 0 WHERE is_active = 1');
    await tx.query(
      `INSERT INTO license_leases (
         id, lease_id, kid, instance_id, plan_code, plan_name,
         issued_at_ms, paid_until_ms, grace_until_ms, monotonic_seen_at_ms,
         suspended, entitlements_json, limits_json, signature_b64, raw_payload_b64,
         is_active, source, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 1, $16, NOW())
       ON CONFLICT (lease_id) DO UPDATE SET
         monotonic_seen_at_ms = GREATEST(license_leases.monotonic_seen_at_ms, EXCLUDED.monotonic_seen_at_ms),
         is_active = 1`,
      [
        id,
        payload.leaseId,
        kid,
        identity.instanceId,
        payload.planCode || 'growth',
        payload.planName || 'RESTAVO Growth',
        Math.floor(payload.issuedAtMs),
        Math.floor(payload.paidUntilMs),
        Math.floor(payload.graceUntilMs),
        Math.floor(monotonicSeenAtMs),
        Boolean(payload.suspended),
        JSON.stringify(normalizedEntitlements),
        JSON.stringify(normalizedLimits),
        sigB64,
        payloadB64,
        source,
      ],
    );
  });

  const lease = await getActiveLicenseLease(db);
  if (!lease) {
    return { ok: false, status: 500, code: 'LEASE_PERSIST_FAILED', error: 'Не удалось сохранить lease.' };
  }

  const effective = await resolveEffectiveLicenseState(db);
  await recordLicenseModeTransition(
    db,
    before.mode,
    effective.mode,
    `Применён подписанный lease ${lease.leaseId} (${source}, план ${lease.planName})`,
    actor,
    lease.leaseId,
  );
  await syncLegacyLicenseStateSetting(db);

  return { ok: true, lease, effective };
}

/**
 * ARC-163 & ARC-165: Deterministic evaluation of the 5 license modes (`active`, `warning`,
 * `grace`, `restricted`, `suspended`) with monotonic clock anti-rollback enforcement.
 */
export async function resolveEffectiveLicenseState(
  db: PgDatabase,
  nowMs = Date.now(),
): Promise<LicenseEffectiveStatus> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM license_leases WHERE is_active = 1 ORDER BY created_at DESC LIMIT 1',
  );
  const emergencyOverride = await getEmergencyOverride(db, nowMs);

  // Fresh instance before first central lease: active bootstrap trial (30d)
  if (!row) {
    return {
      mode: emergencyOverride ? emergencyOverride.forcedMode : 'active',
      newOrdersAllowed: true,
      clockRollbackDetected: false,
      daysUntilPaidExpiry: 30,
      hoursUntilGraceExpiry: 72,
      warningMessage: emergencyOverride
        ? `Активно аварийное переопределение (${emergencyOverride.reason})`
        : null,
      entitlements: { ...DEFAULT_BOOTSTRAP_ENTITLEMENTS },
      limits: { ...DEFAULT_BOOTSTRAP_LIMITS },
      emergencyOverride,
    };
  }

  const paidUntilMs = Number(row.paid_until_ms);
  const graceUntilMs = Number(row.grace_until_ms);
  const prevMonotonicMs = Number(row.monotonic_seen_at_ms);
  const suspendedFlag = Boolean(row.suspended);
  const entitlements = normalizeEntitlements(parseJsonObject(row.entitlements_json, {}));
  const limits = normalizeLimits(parseJsonObject(row.limits_json, {}));

  // Anti-rollback check: detect if system clock moved backwards past tolerance
  const clockRollbackDetected = nowMs + CLOCK_ROLLBACK_TOLERANCE_MS < prevMonotonicMs;
  if (!clockRollbackDetected && nowMs > prevMonotonicMs + 5_000) {
    await db.query('UPDATE license_leases SET monotonic_seen_at_ms = $2 WHERE id = $1', [
      String(row.id),
      Math.floor(nowMs),
    ]);
  }

  const effectiveNowMs = Math.max(nowMs, prevMonotonicMs);
  const daysUntilPaidExpiry = Math.ceil((paidUntilMs - effectiveNowMs) / DAY_MS);
  const hoursUntilGraceExpiry = Math.max(0, Math.ceil((graceUntilMs - effectiveNowMs) / HOUR_MS));

  let mode: LicenseMode = 'active';
  let warningMessage: string | null = null;

  if (suspendedFlag) {
    mode = 'suspended';
    warningMessage = 'Лицензия приостановлена центральной платформой RESTAVO. Приём новых заказов остановлен.';
  } else if (clockRollbackDetected) {
    mode = 'restricted';
    warningMessage = 'Обнаружен откат системных часов (anti-rollback). Приём новых заказов ограничен до синхронизации с центром.';
  } else if (effectiveNowMs > graceUntilMs + RESTRICTED_TO_SUSPENDED_WINDOW_MS) {
    mode = 'suspended';
    warningMessage = 'Оплаченный период и offline grace-период истекли. Приём новых заказов приостановлен; обработка активных заказов и возвраты доступны.';
  } else if (effectiveNowMs > graceUntilMs) {
    mode = 'restricted';
    warningMessage = 'Истёк offline grace-период лицензии. Новые заказы временно заблокированы, история, возвраты и текущие заказы доступны.';
  } else if (effectiveNowMs > paidUntilMs) {
    mode = 'grace';
    warningMessage = `Оплаченный период завершён. Активен offline grace-период (осталось ${hoursUntilGraceExpiry} ч).`;
  } else if (paidUntilMs - effectiveNowMs <= WARNING_WINDOW_MS) {
    mode = 'warning';
    warningMessage = `Срок оплаченного периода заканчивается через ${Math.max(1, daysUntilPaidExpiry)} дн.`;
  }

  if (emergencyOverride) {
    mode = emergencyOverride.forcedMode;
    warningMessage = `Аварийное переопределение до ${emergencyOverride.expiresAt}: ${emergencyOverride.reason}`;
  }

  const newOrdersAllowed = mode === 'active' || mode === 'warning' || mode === 'grace';

  return {
    mode,
    newOrdersAllowed,
    clockRollbackDetected,
    daysUntilPaidExpiry,
    hoursUntilGraceExpiry,
    warningMessage,
    entitlements,
    limits,
    emergencyOverride,
  };
}

/**
 * Syncs a read-only summary into legacy `license_state` in app_settings so existing dashboard
 * widgets stay in sync without ever allowing arbitrary client overwrite.
 */
async function syncLegacyLicenseStateSetting(db: PgDatabase): Promise<void> {
  const [effective, lease] = await Promise.all([
    resolveEffectiveLicenseState(db),
    getActiveLicenseLease(db),
  ]);
  const modeToLegacyEnforcement: Record<LicenseMode, LicenseState['enforcementMode']> = {
    active: 'none',
    warning: 'owner_banner',
    grace: 'owner_banner',
    restricted: 'orders_disabled',
    suspended: 'suspended',
  };
  const modeToLegacyStatus: Record<LicenseMode, LicenseState['status']> = {
    active: 'active',
    warning: 'active',
    grace: 'grace_72h',
    restricted: 'expired',
    suspended: 'expired',
  };
  const legacy: LicenseState = {
    planName: lease?.planName ?? 'RESTAVO Growth',
    status: modeToLegacyStatus[effective.mode],
    enforcementMode: modeToLegacyEnforcement[effective.mode],
    maxBranches: effective.limits.maxBranches,
    addons: {
      onlinePayments: effective.mode !== 'suspended',
      rfmMarketing: effective.entitlements.loyalty_advanced,
      telegramMiniApp: effective.entitlements.telegram_mini_app,
      posSync: effective.entitlements.pos_integrations,
      yandexDelivery: effective.entitlements.delivery_zones_geo,
    },
    offlineLeaseHoursRemaining: effective.hoursUntilGraceExpiry,
    currentVersion: APP_VERSION,
    targetVersion: APP_VERSION,
  };
  await db.query(
    `INSERT INTO app_settings (key, value_json, updated_at)
     VALUES ('license_state', $1, NOW())
     ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = NOW()`,
    [JSON.stringify(legacy)],
  );
}

// ---------------- ARC-164 & ARC-165: SERVER-SIDE GUARDS ----------------

export async function assertNewOrderAllowedByLicense(
  db: PgDatabase,
  nowMs = Date.now(),
): Promise<
  | { allowed: true; mode: LicenseMode }
  | {
      allowed: false;
      mode: LicenseMode;
      code: 'LICENSE_ORDERS_BLOCKED';
      message: string;
      clockRollbackDetected: boolean;
    }
> {
  const effective = await resolveEffectiveLicenseState(db, nowMs);
  if (effective.newOrdersAllowed) {
    return { allowed: true, mode: effective.mode };
  }
  return {
    allowed: false,
    mode: effective.mode,
    code: 'LICENSE_ORDERS_BLOCKED',
    message:
      effective.warningMessage ||
      'Приём новых заказов временно приостановлен из-за статуса лицензии. Ранее принятые заказы и возвраты продолжают работать.',
    clockRollbackDetected: effective.clockRollbackDetected,
  };
}

export async function getLicenseUsageMetrics(db: PgDatabase): Promise<LicenseUsageMetrics> {
  const [br, pr, st] = await Promise.all([
    db.queryOne<{ cnt: string | number }>('SELECT COUNT(*) AS cnt FROM branches'),
    db.queryOne<{ cnt: string | number }>('SELECT COUNT(*) AS cnt FROM products'),
    db.queryOne<{ cnt: string | number }>(
      'SELECT COUNT(*) AS cnt FROM users WHERE active = TRUE AND archived_at IS NULL',
    ),
  ]);
  return {
    branchesCount: Number(br?.cnt ?? 0),
    productsCount: Number(pr?.cnt ?? 0),
    activeStaffCount: Number(st?.cnt ?? 0),
  };
}

/**
 * ARC-164: Server-side transactional entitlement limit guard with SAFE DOWNGRADE.
 * If existing records already exceed the downgraded limit, editing/reducing records
 * is permitted without data deletion, while creating any new record above the limit is blocked.
 */
export async function assertEntitlementLimit(
  db: PgDatabase,
  resource: 'branches' | 'products' | 'staff',
  nextCount: number,
  nowMs = Date.now(),
): Promise<
  | { allowed: true; limit: number | null; currentCount: number }
  | {
      allowed: false;
      code: 'LICENSE_LIMIT_EXCEEDED';
      resource: 'branches' | 'products' | 'staff';
      limit: number;
      currentCount: number;
      requestedCount: number;
      message: string;
    }
> {
  const [effective, usage] = await Promise.all([
    resolveEffectiveLicenseState(db, nowMs),
    getLicenseUsageMetrics(db),
  ]);

  const limitMap: Record<'branches' | 'products' | 'staff', { limit: number | null; current: number; label: string }> = {
    branches: { limit: effective.limits.maxBranches, current: usage.branchesCount, label: 'филиалов' },
    products: { limit: effective.limits.maxProducts, current: usage.productsCount, label: 'блюд в каталоге' },
    staff: { limit: effective.limits.maxStaffUsers, current: usage.activeStaffCount, label: 'активных сотрудников' },
  };
  const info = limitMap[resource];

  if (info.limit === null) {
    return { allowed: true, limit: null, currentCount: info.current };
  }

  // Safe downgrade rule: never block updates that do not increase count above existing over-limit records
  if (nextCount <= info.limit || nextCount <= info.current) {
    return { allowed: true, limit: info.limit, currentCount: info.current };
  }

  return {
    allowed: false,
    code: 'LICENSE_LIMIT_EXCEEDED',
    resource,
    limit: info.limit,
    currentCount: info.current,
    requestedCount: nextCount,
    message: `Превышен лимит тарифа по количеству ${info.label}: доступно ${info.limit}, запрошено ${nextCount}. Существующие записи сохраняются, но создание новых заблокировано до расширения тарифа.`,
  };
}

export async function assertModuleEntitled(
  db: PgDatabase,
  moduleKey: EntitlementModuleKey,
  nowMs = Date.now(),
): Promise<
  | { allowed: true }
  | { allowed: false; code: 'LICENSE_MODULE_DISABLED'; moduleKey: EntitlementModuleKey; message: string }
> {
  const effective = await resolveEffectiveLicenseState(db, nowMs);
  if (effective.mode === 'suspended') {
    return {
      allowed: false,
      code: 'LICENSE_MODULE_DISABLED',
      moduleKey,
      message: 'Модуль недоступен: лицензия находится в статусе suspended.',
    };
  }
  if (!effective.entitlements[moduleKey]) {
    const meta = ENTITLEMENT_MODULE_CATALOG.find((m) => m.key === moduleKey);
    return {
      allowed: false,
      code: 'LICENSE_MODULE_DISABLED',
      moduleKey,
      message: `Модуль «${meta?.label ?? moduleKey}» не включён в текущий тарифный план.`,
    };
  }
  return { allowed: true };
}

export async function listLicenseModeHistory(db: PgDatabase, limit = 40): Promise<LicenseModeHistoryEntry[]> {
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM license_mode_history ORDER BY created_at DESC LIMIT $1',
    [Math.max(1, Math.min(200, limit))],
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    previousMode: String(r.previous_mode),
    nextMode: String(r.next_mode),
    reason: String(r.reason ?? ''),
    actor: String(r.actor ?? 'system'),
    leaseId: r.lease_id ? String(r.lease_id) : null,
    createdAt: toIso(r.created_at),
  }));
}

export async function getLicenseControlPlaneSnapshot(
  db: PgDatabase,
  nowMs = Date.now(),
): Promise<LicenseControlPlaneSnapshot> {
  const [identity, effective, activeLease, usage, trustedKeys, modeHistory] = await Promise.all([
    ensureInstanceIdentity(db),
    resolveEffectiveLicenseState(db, nowMs),
    getActiveLicenseLease(db),
    getLicenseUsageMetrics(db),
    listSsoTrustedKeys(db),
    listLicenseModeHistory(db, 40),
  ]);

  return {
    identity,
    effective,
    activeLease,
    usage,
    trustedKeys,
    modeHistory,
    evaluatedAt: new Date(nowMs).toISOString(),
  };
}

// ---------------- ARC-161: REAL HEARTBEAT AGENT ----------------

export async function runLicenseHeartbeat(
  db: PgDatabase,
  options?: { actor?: string; timeoutMs?: number },
): Promise<{
  status: 'ok' | 'offline' | 'unconfigured' | 'error';
  instanceId: string;
  leaseApplied: boolean;
  leaseId: string | null;
  mode: LicenseMode;
  error?: string;
}> {
  const identity = await ensureInstanceIdentity(db);
  const usage = await getLicenseUsageMetrics(db);
  const currentLease = await getActiveLicenseLease(db);
  const effectiveBefore = await resolveEffectiveLicenseState(db);

  if (!identity.centralPlatformUrl.trim()) {
    await db.query(
      `UPDATE instance_identity
       SET heartbeat_status = 'unconfigured',
           last_heartbeat_at = NOW(),
           last_heartbeat_error = '',
           updated_at = NOW()
       WHERE id = $1`,
      [INSTANCE_ROW_ID],
    );
    await syncLegacyLicenseStateSetting(db);
    return {
      status: 'unconfigured',
      instanceId: identity.instanceId,
      leaseApplied: false,
      leaseId: currentLease?.leaseId ?? null,
      mode: effectiveBefore.mode,
    };
  }

  const base = identity.centralPlatformUrl.replace(/\/+$/, '');
  const endpoint = base.endsWith('/heartbeat') ? base : `${base}/api/v1/instances/heartbeat`;

  const ssrf = await assertSafeOutboundUrl(endpoint, {
    db,
    path: 'worker:ops.license_heartbeat',
  });
  if (!ssrf.allowed) {
    const errMsg = `SSRF-фильтр заблокировал heartbeat URL: ${ssrf.reason}`;
    await db.query(
      `UPDATE instance_identity
       SET heartbeat_status = 'error',
           last_heartbeat_at = NOW(),
           last_heartbeat_error = $2,
           updated_at = NOW()
       WHERE id = $1`,
      [INSTANCE_ROW_ID, errMsg],
    );
    return {
      status: 'error',
      instanceId: identity.instanceId,
      leaseApplied: false,
      leaseId: currentLease?.leaseId ?? null,
      mode: effectiveBefore.mode,
      error: errMsg,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options?.timeoutMs ?? 6000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Restavo-Instance-Id': identity.instanceId,
      },
      body: JSON.stringify({
        instanceId: identity.instanceId,
        tenantId: identity.tenantId,
        subscriptionId: identity.subscriptionId,
        domain: identity.domain,
        appVersion: identity.appVersion,
        currentLeaseId: currentLease?.leaseId ?? null,
        currentMode: effectiveBefore.mode,
        usage,
        sentAt: new Date().toISOString(),
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errMsg = `Центр вернул HTTP ${res.status}`;
      await db.query(
        `UPDATE instance_identity
         SET heartbeat_status = 'error',
             last_heartbeat_at = NOW(),
             last_heartbeat_error = $2,
             updated_at = NOW()
         WHERE id = $1`,
        [INSTANCE_ROW_ID, errMsg],
      );
      return {
        status: 'error',
        instanceId: identity.instanceId,
        leaseApplied: false,
        leaseId: currentLease?.leaseId ?? null,
        mode: effectiveBefore.mode,
        error: errMsg,
      };
    }

    const body = (await res.json().catch(() => ({}))) as { leaseToken?: string };
    let leaseApplied = false;
    let appliedLeaseId = currentLease?.leaseId ?? null;
    if (typeof body.leaseToken === 'string' && body.leaseToken.trim()) {
      const applied = await applySignedLicenseLease(
        db,
        body.leaseToken.trim(),
        'central_heartbeat',
        options?.actor ?? 'HeartbeatAgent',
      );
      if (!applied.ok) {
        await db.query(
          `UPDATE instance_identity
           SET heartbeat_status = 'error',
               last_heartbeat_at = NOW(),
               last_heartbeat_error = $2,
               updated_at = NOW()
           WHERE id = $1`,
          [INSTANCE_ROW_ID, `Подпись lease отклонена: ${applied.error}`],
        );
        return {
          status: 'error',
          instanceId: identity.instanceId,
          leaseApplied: false,
          leaseId: appliedLeaseId,
          mode: effectiveBefore.mode,
          error: applied.error,
        };
      }
      leaseApplied = true;
      appliedLeaseId = applied.lease.leaseId;
    }

    const effectiveAfter = await resolveEffectiveLicenseState(db);
    await db.query(
      `UPDATE instance_identity
       SET heartbeat_status = 'ok',
           last_heartbeat_at = NOW(),
           last_heartbeat_error = '',
           updated_at = NOW()
       WHERE id = $1`,
      [INSTANCE_ROW_ID],
    );
    await syncLegacyLicenseStateSetting(db);

    return {
      status: 'ok',
      instanceId: identity.instanceId,
      leaseApplied,
      leaseId: appliedLeaseId,
      mode: effectiveAfter.mode,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Сбой сети при отправке heartbeat';
    await db.query(
      `UPDATE instance_identity
       SET heartbeat_status = 'offline',
           last_heartbeat_at = NOW(),
           last_heartbeat_error = $2,
           updated_at = NOW()
       WHERE id = $1`,
      [INSTANCE_ROW_ID, errMsg.slice(0, 300)],
    );
    const effectiveAfter = await resolveEffectiveLicenseState(db);
    return {
      status: 'offline',
      instanceId: identity.instanceId,
      leaseApplied: false,
      leaseId: currentLease?.leaseId ?? null,
      mode: effectiveAfter.mode,
      error: errMsg,
    };
  } finally {
    clearTimeout(timer);
  }
}
