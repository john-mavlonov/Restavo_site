import crypto from 'node:crypto';
import path from 'node:path';
import type {
  AppLogEntry,
  BonusProgramConfig,
  BonusTransaction,
  BonusTransactionType,
  Branch,
  BrandSettings,
  Category,
  ContentPage,
  Customer,
  FunnelEventType,
  GuestOrderSummary,
  GuestReview,
  LicenseState,
  MarketingCampaign,
  ModifierGroup,
  OnlinePaymentProvider,
  Order,
  OrderStatus,
  OrderStatusEvent,
  PaymentSessionInfo,
  PaymentStatus,
  Product,
  PromotionRule,
  RfmThresholds,
  StorefrontConfig,
  SuperAdminSecrets,
  TeamMember,
  TelegramInlineButton,
  TelegramNotificationRecord,
  UserRole,
} from '../types/domain.ts';
import { classifyRfmSegment } from '../utils/commerceEngine.ts';
import { appendOutboxEvent } from './core/outbox.ts';
import {
  captureOrderBonusHold,
  computeItemizedOrderCashback,
  computeLotExpirationMs,
  creditBonusLotTx,
  debitBonusFromLotsTx,
  holdBonusForOrderTx,
  normalizeBonusProgramConfig,
  releaseOrderBonusHold,
  resolveEffectiveLoyaltyTier,
} from './core/bonusLedger.ts';
import { ensureVerifiedIdentity } from './core/smsGuestAuth.ts';
import { formatRussianPhone, normalizePhoneDigits } from './loyalty.ts';
import {
  DEFAULT_PROMOS_PAGE_CONFIG,
  DEFAULT_STOREFRONT_THEME_SETTINGS,
  INITIAL_APP_LOGS,
  INITIAL_BONUS_PROGRAM,
  INITIAL_BRANCHES,
  INITIAL_BRAND_SETTINGS,
  INITIAL_CAMPAIGNS,
  INITIAL_CATEGORIES,
  INITIAL_CUSTOMERS,
  INITIAL_LICENSE,
  INITIAL_MODIFIER_GROUPS,
  INITIAL_ORDERS,
  INITIAL_PAGES,
  INITIAL_PRODUCTS,
  INITIAL_PROMOTIONS,
  INITIAL_RFM_THRESHOLDS,
  INITIAL_SA_SECRETS,
  INITIAL_STOREFRONT_CONFIG,
} from '../data/seedData.ts';
import {
  createPgDatabase,
  type PgDatabase,
  type PgPoolStats,
  type PgQueryExecutor,
} from './pg/client.ts';
import {
  DOMAIN_TABLE_NAMES,
  listAppliedMigrations,
  runMigrations,
} from './pg/migrations.ts';

export type { PgDatabase, PgPoolStats, PgQueryExecutor };

export interface DbUserRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  role: UserRole;
  branchIds: string[];
  active: boolean;
  lastActiveAt: string;
  createdAt: string;
  mfaEnabled: boolean;
  mfaSecretEnc: string | null;
  mfaLastTotpStep: number | null;
  failedLoginAttempts: number;
  lockedUntilMs: number | null;
  accessExpiresAtMs: number | null;
  archivedAt: string | null;
  isBreakGlass: boolean;
}

export interface PostgresLogicalBackupResult {
  jsonBuffer: Buffer;
  sha256: string;
  engineVersion: string;
  migrationsCount: number;
  tableCounts: Record<string, number>;
}

let dbInstance: PgDatabase | null = null;
let dbInitPromise: Promise<PgDatabase> | null = null;

export async function getDb(customDataDir?: string): Promise<PgDatabase> {
  if (customDataDir) {
    const resolvedDir =
      customDataDir === 'memory://' ? 'memory://' : path.resolve(customDataDir);
    const isolatedDb = await createPgDatabase({ dataDir: resolvedDir });
    await initSchema(isolatedDb);
    await seedIfEmpty(isolatedDb);
    return isolatedDb;
  }

  if (dbInstance) return dbInstance;
  if (dbInitPromise) return dbInitPromise;

  dbInitPromise = (async () => {
    const db = await createPgDatabase();
    await initSchema(db);
    await seedIfEmpty(db);
    dbInstance = db;
    return db;
  })();

  try {
    return await dbInitPromise;
  } catch (err) {
    dbInitPromise = null;
    throw err;
  }
}

export async function initDb(): Promise<PgDatabase> {
  return getDb();
}

export async function closeDb(): Promise<void> {
  const current = dbInstance;
  dbInstance = null;
  dbInitPromise = null;
  if (current) {
    await current.close();
  }
}

export async function initSchema(db: PgDatabase): Promise<void> {
  await runMigrations(db);
  await seedInitialReviewsIfEmpty(db);
}

async function seedInitialReviewsIfEmpty(db: PgDatabase): Promise<void> {
  const row = await db.queryOne<{ c: string | number }>('SELECT COUNT(*) AS c FROM guest_reviews');
  if (Number(row?.c ?? 0) > 0) return;

  const nowMs = Date.now();
  const seedReviews = [
    {
      id: 'rev-seed-1',
      orderNumber: 'KR-1041',
      branchId: 'br-nevsky',
      authorName: 'Алина К.',
      rating: 5,
      comment:
        'Филадельфия с толстым срезом охлаждённого лосося — просто эталон. Привезли за 28 минут, тёплый рис и идеальный имбирь.',
      createdAt: '01.12.2026',
      createdAtMs: nowMs - 86400_000 * 2,
    },
    {
      id: 'rev-seed-2',
      orderNumber: 'KR-1043',
      branchId: 'br-petrograd',
      authorName: 'Михаил В.',
      rating: 5,
      comment:
        'Заказывали Сет Токио Премиум на предзаказ к 19:30 — курьер приехал минута в минуту. Списали 300 приветственных бонусов!',
      createdAt: '02.12.2026',
      createdAtMs: nowMs - 86400_000,
    },
    {
      id: 'rev-seed-3',
      orderNumber: 'KR-1045',
      branchId: 'br-vasilyevsky',
      authorName: 'Екатерина С.',
      rating: 5,
      comment:
        'Том Ям приехал обжигающе горячим в герметичном термоконтейнере, креветки крупные. Очень удобно, что сразу видно зону доставки.',
      createdAt: '02.12.2026',
      createdAtMs: nowMs - 3600_000 * 4,
    },
  ];

  for (const r of seedReviews) {
    await db.query(
      `INSERT INTO guest_reviews (id, order_id, order_number, branch_id, author_name, rating, comment, published, created_at, created_at_ms)
       VALUES ($1, NULL, $2, $3, $4, $5, $6, TRUE, $7, $8)
       ON CONFLICT (id) DO NOTHING`,
      [r.id, r.orderNumber, r.branchId, r.authorName, r.rating, r.comment, r.createdAt, r.createdAtMs],
    );
  }
}

async function seedIfEmpty(db: PgDatabase): Promise<void> {
  // Never re-seed an already initialized instance (protects products, categories, orders, settings)
  const seededFlag = await getAppSetting<boolean>(db, 'bootstrap_seeded_v1', false);
  if (seededFlag) return;

  const counts = await db.queryOne<{
    branches_cnt: string | number;
    categories_cnt: string | number;
    products_cnt: string | number;
    orders_cnt: string | number;
  }>(`
    SELECT
      (SELECT COUNT(*) FROM branches) AS branches_cnt,
      (SELECT COUNT(*) FROM categories) AS categories_cnt,
      (SELECT COUNT(*) FROM products) AS products_cnt,
      (SELECT COUNT(*) FROM orders) AS orders_cnt
  `);
  const existingTotal =
    Number(counts?.branches_cnt ?? 0) +
    Number(counts?.categories_cnt ?? 0) +
    Number(counts?.products_cnt ?? 0) +
    Number(counts?.orders_cnt ?? 0);
  if (existingTotal > 0) {
    await setAppSetting(db, 'bootstrap_seeded_v1', true);
    return;
  }

  const nowIso = new Date().toISOString();
  await db.transaction(async (tx) => {
    await replaceBranchesExec(tx, INITIAL_BRANCHES);
    await replaceCategoriesExec(tx, INITIAL_CATEGORIES);
    await replaceModifierGroupsExec(tx, INITIAL_MODIFIER_GROUPS);
    await replaceProductsExec(tx, INITIAL_PRODUCTS);
    await replaceCustomersExec(tx, INITIAL_CUSTOMERS);
    await replacePromotionsExec(tx, INITIAL_PROMOTIONS);
    await replaceCampaignsExec(tx, INITIAL_CAMPAIGNS);
    await replaceContentPagesExec(tx, INITIAL_PAGES);

    const baseMs = Date.now();
    for (let idx = 0; idx < INITIAL_ORDERS.length; idx += 1) {
      const o = INITIAL_ORDERS[idx];
      const orderMs = baseMs - idx * 60_000;
      await tx.query(
        `INSERT INTO orders (
          id, order_number, branch_id, customer_id, customer_name, customer_phone,
          fulfillment, address, comment, preorder_slot, status, payment_method,
          payment_status, items_json, subtotal, discount_amount, bonus_spent,
          delivery_fee, total, applied_promo_title, created_at, created_at_ms, created_at_ts,
          sla_minutes, cancel_reason
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)`,
        [
          o.id,
          o.orderNumber,
          o.branchId,
          o.customerId ?? null,
          o.customerName,
          o.customerPhone,
          o.fulfillment,
          o.address ?? null,
          o.comment ?? null,
          o.preorderSlot ?? null,
          o.status,
          o.paymentMethod,
          o.paymentStatus,
          JSON.stringify(o.items),
          o.subtotal,
          o.discountAmount,
          o.bonusSpent,
          o.deliveryFee,
          o.total,
          o.appliedPromoTitle ?? null,
          o.createdAt,
          orderMs,
          new Date(orderMs).toISOString(),
          o.slaMinutes,
          o.cancelReason ?? null,
        ],
      );
      for (let seq = 0; seq < o.history.length; seq += 1) {
        const ev = o.history[seq];
        await tx.query(
          `INSERT INTO order_status_events (id, order_id, status, at, actor_name, note, seq)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [ev.id, o.id, ev.status, ev.at, ev.actorName, ev.note ?? null, seq],
        );
      }
    }

    await setAppSettingExec(tx, 'brand_settings', INITIAL_BRAND_SETTINGS);
    await setAppSettingExec(tx, 'bootstrap_seeded_v1', true);
    await setAppSettingExec(tx, 'storefront_config', INITIAL_STOREFRONT_CONFIG);
    await setAppSettingExec(tx, 'bonus_program', INITIAL_BONUS_PROGRAM);
    await setAppSettingExec(tx, 'rfm_thresholds', INITIAL_RFM_THRESHOLDS);
    await setAppSettingExec(tx, 'license_state', INITIAL_LICENSE);
    await setAppSettingExec(tx, 'sa_secrets', INITIAL_SA_SECRETS);
    await setAppSettingExec(tx, 'order_seq', { lastNumber: 1048 });

    for (let idx = 0; idx < INITIAL_APP_LOGS.length; idx += 1) {
      const l = INITIAL_APP_LOGS[idx];
      await tx.query(
        'INSERT INTO app_logs (id, timestamp, level, source, message, created_at_ms) VALUES ($1, $2, $3, $4, $5, $6)',
        [l.id, l.timestamp, l.level, l.source, l.message, baseMs - idx * 1000],
      );
    }

    await tx.query(
      'INSERT INTO app_logs (id, timestamp, level, source, message, created_at_ms) VALUES ($1, $2, $3, $4, $5, $6)',
      [
        `log-seed-${crypto.randomUUID().slice(0, 8)}`,
        nowIso.slice(11, 19),
        'INFO',
        'Database',
        'Инициализирована база данных PostgreSQL и загружен каталог Kuro & Rice',
        baseMs + 100,
      ],
    );
  });
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function toBool(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  return Number(v) === 1 || v === 'true' || v === 't';
}

async function setAppSettingExec<T>(
  exec: PgQueryExecutor,
  key: string,
  value: T,
): Promise<void> {
  await exec.query(
    `INSERT INTO app_settings (key, value_json, updated_at, revision)
     VALUES ($1, $2, NOW(), 1)
     ON CONFLICT (key) DO UPDATE SET
       value_json = EXCLUDED.value_json,
       updated_at = NOW(),
       revision = app_settings.revision + 1`,
    [key, JSON.stringify(value)],
  );
}

export async function getAppSetting<T>(
  db: PgQueryExecutor,
  key: string,
  fallback: T,
): Promise<T> {
  const row = await db.queryOne<{ value_json: string }>(
    'SELECT value_json FROM app_settings WHERE key = $1',
    [key],
  );
  return row ? parseJson<T>(row.value_json, fallback) : fallback;
}

export async function setAppSetting<T>(
  db: PgQueryExecutor,
  key: string,
  value: T,
): Promise<void> {
  await setAppSettingExec(db, key, value);
}

// ---------------- USERS ----------------

function mapUserRow(row: Record<string, unknown>): DbUserRecord {
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    passwordHash: String(row.password_hash),
    role: row.role as UserRole,
    branchIds: parseJson<string[]>(row.branch_ids_json, []),
    active: toBool(row.active),
    lastActiveAt: String(row.last_active_at),
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    mfaEnabled: toBool(row.mfa_enabled),
    mfaSecretEnc: row.mfa_secret_enc ? String(row.mfa_secret_enc) : null,
    mfaLastTotpStep:
      row.mfa_last_totp_step === null || row.mfa_last_totp_step === undefined
        ? null
        : Number(row.mfa_last_totp_step),
    failedLoginAttempts: Number(row.failed_login_attempts ?? 0),
    lockedUntilMs:
      row.locked_until_ms === null || row.locked_until_ms === undefined
        ? null
        : Number(row.locked_until_ms),
    accessExpiresAtMs:
      row.access_expires_at_ms === null || row.access_expires_at_ms === undefined
        ? null
        : Number(row.access_expires_at_ms),
    archivedAt:
      row.archived_at instanceof Date
        ? row.archived_at.toISOString()
        : row.archived_at
          ? String(row.archived_at)
          : null,
    isBreakGlass: toBool(row.is_break_glass),
  };
}

export async function countSuperAdmins(db: PgQueryExecutor): Promise<number> {
  const row = await db.queryOne<{ cnt: string | number }>(
    "SELECT COUNT(*) AS cnt FROM users WHERE role = 'SUPER_ADMIN' AND active = TRUE AND archived_at IS NULL",
  );
  return Number(row?.cnt ?? 0);
}

export async function getUserByEmail(
  db: PgQueryExecutor,
  email: string,
): Promise<DbUserRecord | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM users WHERE LOWER(email) = LOWER($1)',
    [email.trim()],
  );
  return row ? mapUserRow(row) : null;
}

export async function getUserById(
  db: PgQueryExecutor,
  id: string,
): Promise<DbUserRecord | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM users WHERE id = $1',
    [id],
  );
  return row ? mapUserRow(row) : null;
}

export async function listTeamMembers(db: PgQueryExecutor): Promise<TeamMember[]> {
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM users ORDER BY created_at ASC',
  );
  return res.rows.map((r) => {
    const u = mapUserRow(r);
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      branchIds: u.branchIds,
      active: u.active,
      lastActiveAt: u.lastActiveAt,
      mfaEnabled: u.mfaEnabled,
      accessExpiresAt: u.accessExpiresAtMs ? new Date(u.accessExpiresAtMs).toISOString() : null,
      archived: Boolean(u.archivedAt),
      isBreakGlass: u.isBreakGlass,
      lockedUntil:
        u.lockedUntilMs && u.lockedUntilMs > Date.now()
          ? new Date(u.lockedUntilMs).toISOString()
          : null,
    };
  });
}

export async function createUserRecord(
  db: PgQueryExecutor,
  input: {
    id?: string;
    email: string;
    name: string;
    passwordHash: string;
    role: UserRole;
    branchIds: string[];
    active?: boolean;
    accessExpiresAtMs?: number | null;
    isBreakGlass?: boolean;
  },
): Promise<DbUserRecord> {
  const id = input.id ?? `usr-${crypto.randomUUID().slice(0, 8)}`;
  await db.query(
    `INSERT INTO users (
       id, email, name, password_hash, role, branch_ids_json, active, last_active_at,
       access_expires_at_ms, is_break_glass, revision, created_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, NOW())`,
    [
      id,
      input.email.trim().toLowerCase(),
      input.name.trim(),
      input.passwordHash,
      input.role,
      JSON.stringify(input.branchIds),
      input.active !== false,
      'Только что',
      input.accessExpiresAtMs ?? null,
      Boolean(input.isBreakGlass),
    ],
  );
  return (await getUserById(db, id))!;
}

export async function updateUserRecord(
  db: PgQueryExecutor,
  id: string,
  patch: Partial<{
    name: string;
    role: UserRole;
    branchIds: string[];
    active: boolean;
    lastActiveAt: string;
    passwordHash: string;
    mfaEnabled: boolean;
    mfaSecretEnc: string | null;
    mfaLastTotpStep: number | null;
    failedLoginAttempts: number;
    lockedUntilMs: number | null;
    accessExpiresAtMs: number | null;
    archivedAt: string | null;
    isBreakGlass: boolean;
  }>,
): Promise<DbUserRecord | null> {
  const existing = await getUserById(db, id);
  if (!existing) return null;
  await db.query(
    `UPDATE users
     SET name = $1,
         role = $2,
         branch_ids_json = $3,
         active = $4,
         last_active_at = $5,
         password_hash = $6,
         mfa_enabled = $7,
         mfa_secret_enc = $8,
         mfa_last_totp_step = $9,
         failed_login_attempts = $10,
         locked_until_ms = $11,
         access_expires_at_ms = $12,
         archived_at = $13,
         is_break_glass = $14,
         revision = revision + 1
     WHERE id = $15`,
    [
      patch.name ?? existing.name,
      patch.role ?? existing.role,
      JSON.stringify(patch.branchIds ?? existing.branchIds),
      patch.active ?? existing.active,
      patch.lastActiveAt ?? existing.lastActiveAt,
      patch.passwordHash ?? existing.passwordHash,
      patch.mfaEnabled !== undefined ? patch.mfaEnabled : existing.mfaEnabled,
      patch.mfaSecretEnc !== undefined ? patch.mfaSecretEnc : existing.mfaSecretEnc,
      patch.mfaLastTotpStep !== undefined ? patch.mfaLastTotpStep : existing.mfaLastTotpStep,
      patch.failedLoginAttempts !== undefined ? patch.failedLoginAttempts : existing.failedLoginAttempts,
      patch.lockedUntilMs !== undefined ? patch.lockedUntilMs : existing.lockedUntilMs,
      patch.accessExpiresAtMs !== undefined ? patch.accessExpiresAtMs : existing.accessExpiresAtMs,
      patch.archivedAt !== undefined ? patch.archivedAt : existing.archivedAt,
      patch.isBreakGlass !== undefined ? patch.isBreakGlass : existing.isBreakGlass,
      id,
    ],
  );
  return getUserById(db, id);
}

// ---------------- BRANCHES ----------------

const SEED_ZONE_KEYWORDS = new Map<string, string[]>();
const SEED_ZONE_GEOPOINTS = new Map<string, [number, number][]>();
const SEED_BRANCH_META = new Map<
  string,
  { openTime?: string; closeTime?: string; lat?: number; lon?: number }
>();
for (const sb of INITIAL_BRANCHES) {
  SEED_BRANCH_META.set(sb.id, {
    openTime: sb.openTime,
    closeTime: sb.closeTime,
    lat: sb.lat,
    lon: sb.lon,
  });
  for (const sz of sb.zones) {
    if (sz.streetKeywords && sz.streetKeywords.length > 0) {
      SEED_ZONE_KEYWORDS.set(sz.id, sz.streetKeywords);
    }
    if (sz.geoPoints && sz.geoPoints.length >= 3) {
      SEED_ZONE_GEOPOINTS.set(sz.id, sz.geoPoints);
    }
  }
}

export function normalizeStorefrontConfig(raw: StorefrontConfig): StorefrontConfig {
  const theme = raw.themeSettings;
  const lightEnabled = theme?.lightEnabled ?? DEFAULT_STOREFRONT_THEME_SETTINGS.lightEnabled;
  const darkEnabled = theme?.darkEnabled ?? DEFAULT_STOREFRONT_THEME_SETTINGS.darkEnabled;
  const safeLight = !lightEnabled && !darkEnabled ? true : lightEnabled;
  const safeDefault: 'light' | 'dark' =
    !safeLight && darkEnabled
      ? 'dark'
      : safeLight && !darkEnabled
        ? 'light'
        : theme?.defaultMode === 'dark'
          ? 'dark'
          : 'light';

  return {
    ...INITIAL_STOREFRONT_CONFIG,
    ...raw,
    themeSettings: {
      lightEnabled: safeLight,
      darkEnabled,
      defaultMode: safeDefault,
      lightColors: {
        ...DEFAULT_STOREFRONT_THEME_SETTINGS.lightColors,
        ...(theme?.lightColors ?? {}),
      },
      darkColors: {
        ...DEFAULT_STOREFRONT_THEME_SETTINGS.darkColors,
        ...(theme?.darkColors ?? {}),
      },
    },
    productCardVariant: raw.productCardVariant ?? 'editorial_classic',
    categoryCardVariant: raw.categoryCardVariant ?? 'photo_overlay',
    brandNameStyle: raw.brandNameStyle ?? 'clean_bold',
    wheelPickerSoundEnabled: raw.wheelPickerSoundEnabled !== false,
    promosPageConfig: {
      ...DEFAULT_PROMOS_PAGE_CONFIG,
      ...(raw.promosPageConfig ?? {}),
    },
  };
}

export async function listBranches(db: PgQueryExecutor): Promise<Branch[]> {
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM branches ORDER BY sort_order ASC, id ASC',
  );
  return res.rows.map((r) => {
    const id = String(r.id);
    const seedMeta = SEED_BRANCH_META.get(id);
    const rawZones = parseJson<Branch['zones']>(r.zones_json, []);
    const enrichedZones = rawZones.map((z) => {
      const next = { ...z };
      if (next.streetKeywords === undefined && SEED_ZONE_KEYWORDS.has(next.id)) {
        next.streetKeywords = SEED_ZONE_KEYWORDS.get(next.id);
      }
      if ((!next.geoPoints || next.geoPoints.length < 3) && SEED_ZONE_GEOPOINTS.has(next.id)) {
        next.geoPoints = SEED_ZONE_GEOPOINTS.get(next.id);
      }
      return next;
    });

    return {
      id,
      name: String(r.name),
      city: String(r.city),
      address: String(r.address),
      lat: r.lat != null ? Number(r.lat) : seedMeta?.lat,
      lon: r.lon != null ? Number(r.lon) : seedMeta?.lon,
      phone: String(r.phone),
      timezone: String(r.timezone),
      status: r.status as Branch['status'],
      scheduleSummary: String(r.schedule_summary),
      openTime: r.open_time ? String(r.open_time) : seedMeta?.openTime,
      closeTime: r.close_time ? String(r.close_time) : seedMeta?.closeTime,
      preorderDaysAhead: r.preorder_days_ahead ? Number(r.preorder_days_ahead) : 2,
      slotIntervalMinutes: r.slot_interval_minutes ? Number(r.slot_interval_minutes) : 30,
      deliveryEnabled: toBool(r.delivery_enabled),
      pickupEnabled: toBool(r.pickup_enabled),
      preorderEnabled: toBool(r.preorder_enabled),
      prepMinutes: Number(r.prep_minutes),
      maxActiveKitchenOrders:
        r.max_active_kitchen_orders != null ? Number(r.max_active_kitchen_orders) : null,
      warnLoadPercent: r.warn_load_percent != null ? Number(r.warn_load_percent) : 75,
      overloadExtraMinutes:
        r.overload_extra_minutes != null ? Number(r.overload_extra_minutes) : 15,
      autoPauseOnOverload: toBool(r.auto_pause_on_overload),
      maxOrdersPerPreorderSlot:
        r.max_orders_per_preorder_slot != null ? Number(r.max_orders_per_preorder_slot) : null,
      slaWarnMinutes: r.sla_warn_minutes != null ? Number(r.sla_warn_minutes) : 25,
      slaCriticalMinutes: r.sla_critical_minutes != null ? Number(r.sla_critical_minutes) : 40,
      paymentCash: toBool(r.payment_cash),
      paymentTerminal: toBool(r.payment_terminal),
      paymentTransfer: toBool(r.payment_transfer),
      telegramChatId: String(r.telegram_chat_id),
      zones: enrichedZones,
      revision: Number(r.revision ?? 1),
    };
  });
}

export async function getBranchById(db: PgQueryExecutor, id: string): Promise<Branch | null> {
  const branches = await listBranches(db);
  return branches.find((b) => b.id === id) ?? null;
}

export type OptimisticUpdateResult<T> =
  | { ok: true; record: T }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'conflict'; current: T };

export async function updateBranchWithRevision(
  db: PgDatabase,
  id: string,
  patch: Partial<Omit<Branch, 'id' | 'revision' | 'lat' | 'lon'>> & {
    lat?: number | null;
    lon?: number | null;
  },
  expectedRevision?: number,
): Promise<OptimisticUpdateResult<Branch>> {
  const existing = await getBranchById(db, id);
  if (!existing) return { ok: false, reason: 'not_found' };
  const currentRev = existing.revision ?? 1;
  if (expectedRevision !== undefined && currentRev !== expectedRevision) {
    return { ok: false, reason: 'conflict', current: existing };
  }

  const next = {
    name: patch.name ?? existing.name,
    city: patch.city ?? existing.city,
    address: patch.address ?? existing.address,
    lat: patch.lat !== undefined ? patch.lat : (existing.lat ?? null),
    lon: patch.lon !== undefined ? patch.lon : (existing.lon ?? null),
    phone: patch.phone ?? existing.phone,
    timezone: patch.timezone ?? existing.timezone,
    status: patch.status ?? existing.status,
    scheduleSummary: patch.scheduleSummary ?? existing.scheduleSummary,
    openTime: patch.openTime ?? existing.openTime ?? '10:00',
    closeTime: patch.closeTime ?? existing.closeTime ?? '23:30',
    preorderDaysAhead: patch.preorderDaysAhead ?? existing.preorderDaysAhead ?? 2,
    slotIntervalMinutes: patch.slotIntervalMinutes ?? existing.slotIntervalMinutes ?? 30,
    deliveryEnabled: patch.deliveryEnabled ?? existing.deliveryEnabled,
    pickupEnabled: patch.pickupEnabled ?? existing.pickupEnabled,
    preorderEnabled: patch.preorderEnabled ?? existing.preorderEnabled,
    prepMinutes: patch.prepMinutes ?? existing.prepMinutes,
    maxActiveKitchenOrders:
      patch.maxActiveKitchenOrders !== undefined
        ? patch.maxActiveKitchenOrders
        : (existing.maxActiveKitchenOrders ?? null),
    warnLoadPercent: patch.warnLoadPercent ?? existing.warnLoadPercent ?? 75,
    overloadExtraMinutes: patch.overloadExtraMinutes ?? existing.overloadExtraMinutes ?? 15,
    autoPauseOnOverload: patch.autoPauseOnOverload ?? existing.autoPauseOnOverload ?? false,
    maxOrdersPerPreorderSlot:
      patch.maxOrdersPerPreorderSlot !== undefined
        ? patch.maxOrdersPerPreorderSlot
        : (existing.maxOrdersPerPreorderSlot ?? null),
    slaWarnMinutes: patch.slaWarnMinutes ?? existing.slaWarnMinutes ?? 25,
    slaCriticalMinutes: patch.slaCriticalMinutes ?? existing.slaCriticalMinutes ?? 40,
    paymentCash: patch.paymentCash ?? existing.paymentCash,
    paymentTerminal: patch.paymentTerminal ?? existing.paymentTerminal,
    paymentTransfer: patch.paymentTransfer ?? existing.paymentTransfer,
    telegramChatId: patch.telegramChatId ?? existing.telegramChatId,
    zones: patch.zones !== undefined ? patch.zones : existing.zones,
  };

  const whereClause =
    expectedRevision !== undefined ? 'WHERE id = $30 AND revision = $31' : 'WHERE id = $30';
  const params: unknown[] = [
    next.name,
    next.city,
    next.address,
    next.lat,
    next.lon,
    next.phone,
    next.timezone,
    next.status,
    next.scheduleSummary,
    next.openTime,
    next.closeTime,
    next.preorderDaysAhead,
    next.slotIntervalMinutes,
    Boolean(next.deliveryEnabled),
    Boolean(next.pickupEnabled),
    Boolean(next.preorderEnabled),
    Number(next.prepMinutes),
    next.maxActiveKitchenOrders ?? null,
    Number(next.warnLoadPercent),
    Number(next.overloadExtraMinutes),
    Boolean(next.autoPauseOnOverload),
    next.maxOrdersPerPreorderSlot ?? null,
    Number(next.slaWarnMinutes),
    Number(next.slaCriticalMinutes),
    Boolean(next.paymentCash),
    Boolean(next.paymentTerminal),
    Boolean(next.paymentTransfer),
    next.telegramChatId,
    JSON.stringify(next.zones ?? []),
    id,
  ];
  if (expectedRevision !== undefined) {
    params.push(expectedRevision);
  }

  let updatedRowCount = 0;
  await db.transaction(async (tx) => {
    const res = await tx.query(
      `UPDATE branches SET
        name = $1, city = $2, address = $3, lat = $4, lon = $5, phone = $6,
        timezone = $7, status = $8, schedule_summary = $9, open_time = $10, close_time = $11,
        preorder_days_ahead = $12, slot_interval_minutes = $13,
        delivery_enabled = $14, pickup_enabled = $15, preorder_enabled = $16,
        prep_minutes = $17,
        max_active_kitchen_orders = $18, warn_load_percent = $19, overload_extra_minutes = $20,
        auto_pause_on_overload = $21, max_orders_per_preorder_slot = $22,
        sla_warn_minutes = $23, sla_critical_minutes = $24,
        payment_cash = $25, payment_terminal = $26,
        payment_transfer = $27, telegram_chat_id = $28, zones_json = $29, revision = revision + 1
       ${whereClause}`,
      params,
    );
    updatedRowCount = res.rowCount;
    if (updatedRowCount === 0) return;
    await appendOutboxEvent(tx, {
      eventType: 'branches:updated',
      aggregateType: 'branch',
      aggregateId: id,
      branchId: id,
      visibility: 'admin',
      payload: {
        branchId: id,
        revision: currentRev + 1,
        ts: Date.now(),
      },
    });
  });

  if (updatedRowCount === 0) {
    const fresh = await getBranchById(db, id);
    if (!fresh) return { ok: false, reason: 'not_found' };
    return { ok: false, reason: 'conflict', current: fresh };
  }

  const updated = await getBranchById(db, id);
  if (!updated) return { ok: false, reason: 'not_found' };
  return { ok: true, record: updated };
}

async function replaceBranchesExec(exec: PgQueryExecutor, items: Branch[]): Promise<void> {
  for (let idx = 0; idx < items.length; idx += 1) {
    const b = items[idx];
    await exec.query(
      `INSERT INTO branches (
        id, name, city, address, lat, lon, phone, timezone, status, schedule_summary,
        open_time, close_time, preorder_days_ahead, slot_interval_minutes,
        delivery_enabled, pickup_enabled, preorder_enabled, prep_minutes,
        max_active_kitchen_orders, warn_load_percent, overload_extra_minutes,
        auto_pause_on_overload, max_orders_per_preorder_slot, sla_warn_minutes, sla_critical_minutes,
        payment_cash, payment_terminal, payment_transfer, telegram_chat_id, zones_json, sort_order, revision
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,1)
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        city = EXCLUDED.city,
        address = EXCLUDED.address,
        lat = EXCLUDED.lat,
        lon = EXCLUDED.lon,
        phone = EXCLUDED.phone,
        timezone = EXCLUDED.timezone,
        status = EXCLUDED.status,
        schedule_summary = EXCLUDED.schedule_summary,
        open_time = EXCLUDED.open_time,
        close_time = EXCLUDED.close_time,
        preorder_days_ahead = EXCLUDED.preorder_days_ahead,
        slot_interval_minutes = EXCLUDED.slot_interval_minutes,
        delivery_enabled = EXCLUDED.delivery_enabled,
        pickup_enabled = EXCLUDED.pickup_enabled,
        preorder_enabled = EXCLUDED.preorder_enabled,
        prep_minutes = EXCLUDED.prep_minutes,
        max_active_kitchen_orders = EXCLUDED.max_active_kitchen_orders,
        warn_load_percent = EXCLUDED.warn_load_percent,
        overload_extra_minutes = EXCLUDED.overload_extra_minutes,
        auto_pause_on_overload = EXCLUDED.auto_pause_on_overload,
        max_orders_per_preorder_slot = EXCLUDED.max_orders_per_preorder_slot,
        sla_warn_minutes = EXCLUDED.sla_warn_minutes,
        sla_critical_minutes = EXCLUDED.sla_critical_minutes,
        payment_cash = EXCLUDED.payment_cash,
        payment_terminal = EXCLUDED.payment_terminal,
        payment_transfer = EXCLUDED.payment_transfer,
        telegram_chat_id = EXCLUDED.telegram_chat_id,
        zones_json = EXCLUDED.zones_json,
        sort_order = EXCLUDED.sort_order,
        revision = branches.revision + 1`,
      [
        b.id,
        b.name,
        b.city,
        b.address,
        typeof b.lat === 'number' && Number.isFinite(b.lat) ? b.lat : null,
        typeof b.lon === 'number' && Number.isFinite(b.lon) ? b.lon : null,
        b.phone,
        b.timezone,
        b.status,
        b.scheduleSummary,
        b.openTime ?? null,
        b.closeTime ?? null,
        b.preorderDaysAhead ?? 2,
        b.slotIntervalMinutes ?? 30,
        Boolean(b.deliveryEnabled),
        Boolean(b.pickupEnabled),
        Boolean(b.preorderEnabled),
        Number(b.prepMinutes ?? 25),
        b.maxActiveKitchenOrders ?? null,
        Number(b.warnLoadPercent ?? 75),
        Number(b.overloadExtraMinutes ?? 15),
        Boolean(b.autoPauseOnOverload),
        b.maxOrdersPerPreorderSlot ?? null,
        Number(b.slaWarnMinutes ?? 25),
        Number(b.slaCriticalMinutes ?? 40),
        Boolean(b.paymentCash),
        Boolean(b.paymentTerminal),
        Boolean(b.paymentTransfer),
        b.telegramChatId ?? '',
        JSON.stringify(b.zones ?? []),
        idx,
      ],
    );
  }
}

export async function replaceBranches(db: PgDatabase, items: Branch[]): Promise<void> {
  await db.transaction((tx) => replaceBranchesExec(tx, items));
}

// ---------------- CATEGORIES ----------------

export async function listCategories(db: PgQueryExecutor): Promise<Category[]> {
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM categories ORDER BY sort_order ASC',
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    slug: String(r.slug),
    description: String(r.description),
    sortOrder: Number(r.sort_order),
    visible: toBool(r.visible),
    coverImage: r.cover_image ? String(r.cover_image) : undefined,
    schedule: parseJson(r.schedule_json, {
      enabled: false,
      days: [1, 2, 3, 4, 5],
      startTime: '11:30',
      endTime: '16:00',
      label: '',
    }),
    groupModifierIds: parseJson(r.group_modifier_ids_json, []),
  }));
}

async function replaceCategoriesExec(exec: PgQueryExecutor, items: Category[]): Promise<void> {
  for (const c of items) {
    await exec.query(
      `INSERT INTO categories (id, name, slug, description, sort_order, visible, cover_image, schedule_json, group_modifier_ids_json, revision)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,1)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         slug = EXCLUDED.slug,
         description = EXCLUDED.description,
         sort_order = EXCLUDED.sort_order,
         visible = EXCLUDED.visible,
         cover_image = EXCLUDED.cover_image,
         schedule_json = EXCLUDED.schedule_json,
         group_modifier_ids_json = EXCLUDED.group_modifier_ids_json,
         revision = categories.revision + 1`,
      [
        c.id,
        c.name,
        c.slug,
        c.description ?? '',
        Number(c.sortOrder ?? 0),
        Boolean(c.visible),
        c.coverImage ?? null,
        JSON.stringify(c.schedule ?? {}),
        JSON.stringify(c.groupModifierIds ?? []),
      ],
    );
  }
  const keepIds = new Set(items.map((c) => c.id));
  const existing = await exec.query<{ id: string }>('SELECT id FROM categories');
  for (const r of existing.rows) {
    if (!keepIds.has(r.id)) {
      await exec.query('DELETE FROM categories WHERE id = $1', [r.id]);
    }
  }
}

export async function replaceCategories(db: PgDatabase, items: Category[]): Promise<void> {
  await db.transaction((tx) => replaceCategoriesExec(tx, items));
}

// ---------------- MODIFIERS ----------------

export async function listModifierGroups(db: PgQueryExecutor): Promise<ModifierGroup[]> {
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM modifier_groups ORDER BY sort_order ASC, id ASC',
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    description: r.description ? String(r.description) : undefined,
    type: r.type as ModifierGroup['type'],
    minSelect: Number(r.min_select),
    maxSelect: Number(r.max_select),
    freeUnitsIncluded: r.free_units_included != null ? Number(r.free_units_included) : 0,
    isTemplate: toBool(r.is_template),
    templateCategory: (r.template_category as ModifierGroup['templateCategory']) ?? undefined,
    dependsOn: r.depends_on_json ? parseJson(r.depends_on_json, undefined) : undefined,
    options: parseJson(r.options_json, []),
  }));
}

async function replaceModifierGroupsExec(
  exec: PgQueryExecutor,
  items: ModifierGroup[],
): Promise<void> {
  const keepIds = new Set(items.map((g) => g.id));
  const existing = await exec.query<{ id: string }>('SELECT id FROM modifier_groups');
  for (const row of existing.rows) {
    if (!keepIds.has(row.id)) {
      await exec.query('DELETE FROM modifier_groups WHERE id = $1', [row.id]);
    }
  }

  for (let idx = 0; idx < items.length; idx += 1) {
    const g = items[idx];
    await exec.query(
      `INSERT INTO modifier_groups (
         id, name, description, type, min_select, max_select, free_units_included,
         is_template, template_category, depends_on_json, options_json, sort_order, revision
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,1)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         description = EXCLUDED.description,
         type = EXCLUDED.type,
         min_select = EXCLUDED.min_select,
         max_select = EXCLUDED.max_select,
         free_units_included = EXCLUDED.free_units_included,
         is_template = EXCLUDED.is_template,
         template_category = EXCLUDED.template_category,
         depends_on_json = EXCLUDED.depends_on_json,
         options_json = EXCLUDED.options_json,
         sort_order = EXCLUDED.sort_order,
         revision = modifier_groups.revision + 1`,
      [
        g.id,
        g.name,
        g.description ?? '',
        g.type,
        Number(g.minSelect ?? 0),
        Number(g.maxSelect ?? 1),
        Number(g.freeUnitsIncluded ?? 0),
        Boolean(g.isTemplate),
        g.templateCategory ?? null,
        g.dependsOn ? JSON.stringify(g.dependsOn) : null,
        JSON.stringify(g.options ?? []),
        idx,
      ],
    );
  }
}

export async function replaceModifierGroups(db: PgDatabase, items: ModifierGroup[]): Promise<void> {
  await db.transaction((tx) => replaceModifierGroupsExec(tx, items));
}

// ---------------- PRODUCTS ----------------

export async function listProducts(db: PgQueryExecutor): Promise<Product[]> {
  const res = await db.query<Record<string, unknown>>('SELECT * FROM products');
  return res.rows.map((r) => ({
    id: String(r.id),
    categoryId: String(r.category_id),
    name: String(r.name),
    slug: String(r.slug),
    shortDescription: String(r.short_description),
    fullDescription: String(r.full_description),
    ingredients: String(r.ingredients),
    allergens: parseJson(r.allergens_json, []),
    image: r.image ? String(r.image) : undefined,
    accentGradient: r.accent_gradient ? String(r.accent_gradient) : undefined,
    price: Number(r.price),
    oldPrice: r.old_price != null ? Number(r.old_price) : undefined,
    weightGrams: Number(r.weight_grams),
    piecesCount: r.pieces_count != null ? Number(r.pieces_count) : undefined,
    kcal: Number(r.kcal),
    protein: Number(r.protein),
    fat: Number(r.fat),
    carbs: Number(r.carbs),
    badges: parseJson(r.badges_json, []),
    inStock: toBool(r.in_stock),
    lifecycleStatus: (r.lifecycle_status as Product['lifecycleStatus']) || 'published',
    hardBlock: toBool(r.hard_block),
    hardBlockReason: r.hard_block_reason ? String(r.hard_block_reason) : undefined,
    stopUntil: r.stop_until ? String(r.stop_until) : null,
    attributes: parseJson(r.attributes_json, []),
    modifierGroupIds: parseJson(r.modifier_group_ids_json, []),
    upsellProductIds: parseJson(r.upsell_product_ids_json, []),
    branchOverrides: parseJson(r.branch_overrides_json, []),
    externalId: r.external_id ? String(r.external_id) : undefined,
    sortOrder: r.sort_order != null ? Number(r.sort_order) : 0,
    popularityScore: r.popularity_score != null ? Number(r.popularity_score) : 0,
    tags: parseJson(r.tags_json, []),
    revision: Number(r.revision ?? 1),
  }));
}

export async function getProductById(db: PgQueryExecutor, id: string): Promise<Product | null> {
  const r = await db.queryOne<Record<string, unknown>>('SELECT * FROM products WHERE id = $1', [id]);
  if (!r) return null;
  return {
    id: String(r.id),
    categoryId: String(r.category_id),
    name: String(r.name),
    slug: String(r.slug),
    shortDescription: String(r.short_description),
    fullDescription: String(r.full_description),
    ingredients: String(r.ingredients),
    allergens: parseJson(r.allergens_json, []),
    image: r.image ? String(r.image) : undefined,
    accentGradient: r.accent_gradient ? String(r.accent_gradient) : undefined,
    price: Number(r.price),
    oldPrice: r.old_price != null ? Number(r.old_price) : undefined,
    weightGrams: Number(r.weight_grams),
    piecesCount: r.pieces_count != null ? Number(r.pieces_count) : undefined,
    kcal: Number(r.kcal),
    protein: Number(r.protein),
    fat: Number(r.fat),
    carbs: Number(r.carbs),
    badges: parseJson(r.badges_json, []),
    inStock: toBool(r.in_stock),
    lifecycleStatus: (r.lifecycle_status as Product['lifecycleStatus']) || 'published',
    hardBlock: toBool(r.hard_block),
    hardBlockReason: r.hard_block_reason ? String(r.hard_block_reason) : undefined,
    stopUntil: r.stop_until ? String(r.stop_until) : null,
    attributes: parseJson(r.attributes_json, []),
    modifierGroupIds: parseJson(r.modifier_group_ids_json, []),
    upsellProductIds: parseJson(r.upsell_product_ids_json, []),
    branchOverrides: parseJson(r.branch_overrides_json, []),
    externalId: r.external_id ? String(r.external_id) : undefined,
    sortOrder: r.sort_order != null ? Number(r.sort_order) : 0,
    popularityScore: r.popularity_score != null ? Number(r.popularity_score) : 0,
    tags: parseJson(r.tags_json, []),
    revision: Number(r.revision ?? 1),
  };
}

export async function updateProductWithRevision(
  db: PgDatabase,
  id: string,
  patch: Partial<Omit<Product, 'id' | 'branchOverrides' | 'revision' | 'oldPrice' | 'piecesCount'>> & {
    oldPrice?: number | null;
    piecesCount?: number | null;
  },
  expectedRevision?: number,
): Promise<OptimisticUpdateResult<Product>> {
  const existing = await getProductById(db, id);
  if (!existing) return { ok: false, reason: 'not_found' };
  const currentRev = existing.revision ?? 1;
  if (expectedRevision !== undefined && currentRev !== expectedRevision) {
    return { ok: false, reason: 'conflict', current: existing };
  }

  const next = {
    categoryId: patch.categoryId ?? existing.categoryId,
    name: patch.name ?? existing.name,
    slug: patch.slug ?? existing.slug,
    shortDescription: patch.shortDescription ?? existing.shortDescription,
    fullDescription: patch.fullDescription ?? existing.fullDescription,
    ingredients: patch.ingredients ?? existing.ingredients,
    allergens: patch.allergens ?? existing.allergens,
    image: patch.image !== undefined ? patch.image : (existing.image ?? null),
    accentGradient:
      patch.accentGradient !== undefined ? patch.accentGradient : (existing.accentGradient ?? null),
    price: patch.price !== undefined ? Number(patch.price) : existing.price,
    oldPrice: patch.oldPrice !== undefined ? patch.oldPrice : (existing.oldPrice ?? null),
    weightGrams: patch.weightGrams !== undefined ? Number(patch.weightGrams) : existing.weightGrams,
    piecesCount: patch.piecesCount !== undefined ? patch.piecesCount : (existing.piecesCount ?? null),
    kcal: patch.kcal !== undefined ? Number(patch.kcal) : existing.kcal,
    protein: patch.protein !== undefined ? Number(patch.protein) : existing.protein,
    fat: patch.fat !== undefined ? Number(patch.fat) : existing.fat,
    carbs: patch.carbs !== undefined ? Number(patch.carbs) : existing.carbs,
    badges: patch.badges ?? existing.badges,
    inStock: patch.inStock !== undefined ? Boolean(patch.inStock) : existing.inStock,
    modifierGroupIds: patch.modifierGroupIds ?? existing.modifierGroupIds,
    upsellProductIds: patch.upsellProductIds ?? existing.upsellProductIds,
    lifecycleStatus: patch.lifecycleStatus ?? existing.lifecycleStatus ?? 'published',
    hardBlock: patch.hardBlock !== undefined ? Boolean(patch.hardBlock) : Boolean(existing.hardBlock),
    hardBlockReason:
      patch.hardBlockReason !== undefined ? patch.hardBlockReason : (existing.hardBlockReason ?? ''),
    stopUntil: patch.stopUntil !== undefined ? patch.stopUntil : (existing.stopUntil ?? null),
    attributes: patch.attributes ?? existing.attributes ?? [],
  };

  const whereClause =
    expectedRevision !== undefined ? 'WHERE id = $27 AND revision = $28' : 'WHERE id = $27';
  const params: unknown[] = [
    next.categoryId,
    next.name,
    next.slug,
    next.shortDescription,
    next.fullDescription,
    next.ingredients,
    JSON.stringify(next.allergens),
    next.image,
    next.accentGradient,
    next.price,
    next.oldPrice,
    next.weightGrams,
    next.piecesCount,
    next.kcal,
    next.protein,
    next.fat,
    next.carbs,
    JSON.stringify(next.badges),
    next.inStock,
    JSON.stringify(next.modifierGroupIds),
    JSON.stringify(next.upsellProductIds),
    next.lifecycleStatus,
    next.hardBlock,
    next.hardBlockReason,
    next.stopUntil,
    JSON.stringify(next.attributes),
    id,
  ];
  if (expectedRevision !== undefined) {
    params.push(expectedRevision);
  }

  let updatedRowCount = 0;
  await db.transaction(async (tx) => {
    const res = await tx.query(
      `UPDATE products SET
        category_id = $1, name = $2, slug = $3, short_description = $4,
        full_description = $5, ingredients = $6, allergens_json = $7,
        image = $8, accent_gradient = $9, price = $10, old_price = $11,
        weight_grams = $12, pieces_count = $13, kcal = $14, protein = $15,
        fat = $16, carbs = $17, badges_json = $18, in_stock = $19,
        modifier_group_ids_json = $20, upsell_product_ids_json = $21,
        lifecycle_status = $22, hard_block = $23, hard_block_reason = $24,
        stop_until = $25, attributes_json = $26::jsonb,
        revision = revision + 1
       ${whereClause}`,
      params,
    );
    updatedRowCount = res.rowCount;
    if (updatedRowCount === 0) return;
    await appendOutboxEvent(tx, {
      eventType: 'catalog:updated',
      aggregateType: 'product',
      aggregateId: id,
      visibility: 'admin',
      payload: {
        scope: 'products',
        productId: id,
        revision: currentRev + 1,
        ts: Date.now(),
      },
    });
  });

  if (updatedRowCount === 0) {
    const fresh = await getProductById(db, id);
    if (!fresh) return { ok: false, reason: 'not_found' };
    return { ok: false, reason: 'conflict', current: fresh };
  }

  const updated = await getProductById(db, id);
  if (!updated) return { ok: false, reason: 'not_found' };
  return { ok: true, record: updated };
}

async function replaceProductsExec(exec: PgQueryExecutor, items: Product[]): Promise<void> {
  const keepIds = new Set(items.map((p) => p.id));
  const existing = await exec.query<{ id: string }>('SELECT id FROM products');
  for (const row of existing.rows) {
    if (!keepIds.has(row.id)) {
      await exec.query('DELETE FROM products WHERE id = $1', [row.id]);
    }
  }

  for (const p of items) {
    await exec.query(
      `INSERT INTO products (
        id, category_id, name, slug, short_description, full_description, ingredients,
        allergens_json, image, accent_gradient, price, old_price, weight_grams,
        pieces_count, kcal, protein, fat, carbs, badges_json, in_stock,
        modifier_group_ids_json, upsell_product_ids_json, branch_overrides_json,
        external_id, sort_order, popularity_score, tags_json,
        lifecycle_status, hard_block, hard_block_reason, stop_until, attributes_json, revision
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32::jsonb,1)
      ON CONFLICT (id) DO UPDATE SET
        category_id = EXCLUDED.category_id,
        name = EXCLUDED.name,
        slug = EXCLUDED.slug,
        short_description = EXCLUDED.short_description,
        full_description = EXCLUDED.full_description,
        ingredients = EXCLUDED.ingredients,
        allergens_json = EXCLUDED.allergens_json,
        image = EXCLUDED.image,
        accent_gradient = EXCLUDED.accent_gradient,
        price = EXCLUDED.price,
        old_price = EXCLUDED.old_price,
        weight_grams = EXCLUDED.weight_grams,
        pieces_count = EXCLUDED.pieces_count,
        kcal = EXCLUDED.kcal,
        protein = EXCLUDED.protein,
        fat = EXCLUDED.fat,
        carbs = EXCLUDED.carbs,
        badges_json = EXCLUDED.badges_json,
        in_stock = EXCLUDED.in_stock,
        modifier_group_ids_json = EXCLUDED.modifier_group_ids_json,
        upsell_product_ids_json = EXCLUDED.upsell_product_ids_json,
        branch_overrides_json = EXCLUDED.branch_overrides_json,
        external_id = EXCLUDED.external_id,
        sort_order = EXCLUDED.sort_order,
        popularity_score = EXCLUDED.popularity_score,
        tags_json = EXCLUDED.tags_json,
        lifecycle_status = EXCLUDED.lifecycle_status,
        hard_block = EXCLUDED.hard_block,
        hard_block_reason = EXCLUDED.hard_block_reason,
        stop_until = EXCLUDED.stop_until,
        attributes_json = EXCLUDED.attributes_json,
        revision = products.revision + 1`,
      [
        p.id,
        p.categoryId,
        p.name,
        p.slug,
        p.shortDescription ?? '',
        p.fullDescription ?? '',
        p.ingredients ?? '',
        JSON.stringify(p.allergens ?? []),
        p.image ?? null,
        p.accentGradient ?? null,
        Number(p.price ?? 0),
        p.oldPrice ?? null,
        Number(p.weightGrams ?? 0),
        p.piecesCount ?? null,
        Number(p.kcal ?? 0),
        Number(p.protein ?? 0),
        Number(p.fat ?? 0),
        Number(p.carbs ?? 0),
        JSON.stringify(p.badges ?? []),
        Boolean(p.inStock),
        JSON.stringify(p.modifierGroupIds ?? []),
        JSON.stringify(p.upsellProductIds ?? []),
        JSON.stringify(p.branchOverrides ?? []),
        p.externalId ?? null,
        Number(p.sortOrder ?? 0),
        Number(p.popularityScore ?? 0),
        JSON.stringify(p.tags ?? []),
        p.lifecycleStatus ?? 'published',
        Boolean(p.hardBlock),
        p.hardBlockReason ?? '',
        p.stopUntil ?? null,
        JSON.stringify(p.attributes ?? []),
      ],
    );
  }
}

export async function replaceProducts(db: PgDatabase, items: Product[]): Promise<void> {
  await db.transaction((tx) => replaceProductsExec(tx, items));
}

// ---------------- ORDERS & EVENTS ----------------

async function hydrateOrderRow(
  db: PgQueryExecutor,
  r: Record<string, unknown>,
): Promise<Order> {
  const eventsRes = await db.query<Record<string, unknown>>(
    'SELECT id, status, at, actor_name, note FROM order_status_events WHERE order_id = $1 ORDER BY seq ASC',
    [String(r.id)],
  );

  const history: OrderStatusEvent[] = eventsRes.rows.map((ev) => ({
    id: String(ev.id),
    status: ev.status as OrderStatus,
    at: String(ev.at),
    actorName: String(ev.actor_name),
    note: ev.note ? String(ev.note) : undefined,
  }));

  return {
    id: String(r.id),
    orderNumber: String(r.order_number),
    branchId: String(r.branch_id),
    customerId: r.customer_id ? String(r.customer_id) : undefined,
    customerName: String(r.customer_name),
    customerPhone: String(r.customer_phone),
    fulfillment: r.fulfillment as Order['fulfillment'],
    address: r.address ? String(r.address) : undefined,
    comment: r.comment ? String(r.comment) : undefined,
    preorderSlot: r.preorder_slot ? String(r.preorder_slot) : undefined,
    status: r.status as OrderStatus,
    paymentMethod: r.payment_method as Order['paymentMethod'],
    paymentStatus: r.payment_status as Order['paymentStatus'],
    items: parseJson(r.items_json, []),
    subtotal: Number(r.subtotal),
    discountAmount: Number(r.discount_amount),
    bonusSpent: Number(r.bonus_spent),
    deliveryFee: Number(r.delivery_fee),
    total: Number(r.total),
    appliedPromoTitle: r.applied_promo_title ? String(r.applied_promo_title) : undefined,
    createdAt: String(r.created_at),
    slaMinutes: Number(r.sla_minutes),
    cancelReason: r.cancel_reason ? String(r.cancel_reason) : undefined,
    history,
    revision: Number(r.revision ?? 1),
    isTest: toBool(r.is_test),
    quoteId: r.quote_id ? String(r.quote_id) : undefined,
    sourceChannel: (r.source_channel ? String(r.source_channel) : 'web') as Order['sourceChannel'],
    paymentExpiresAtMs: r.payment_expires_at_ms != null ? Number(r.payment_expires_at_ms) : undefined,
    customerConsentRequired: toBool(r.customer_consent_required),
    refundedAmount: Number(r.refunded_amount ?? 0),
    createdAtMs: r.created_at_ms != null ? Number(r.created_at_ms) : undefined,
    courierId: r.courier_id ? String(r.courier_id) : undefined,
    courierName: r.courier_name ? String(r.courier_name) : undefined,
    courierPhone: r.courier_phone ? String(r.courier_phone) : undefined,
  };
}

export async function listOrders(
  db: PgQueryExecutor,
  allowedBranchIds?: string[],
): Promise<Order[]> {
  let rows: Record<string, unknown>[];
  if (allowedBranchIds && allowedBranchIds.length > 0) {
    const placeholders = allowedBranchIds.map((_, i) => `$${i + 1}`).join(', ');
    const res = await db.query<Record<string, unknown>>(
      `SELECT * FROM orders WHERE branch_id IN (${placeholders}) ORDER BY created_at_ms DESC`,
      allowedBranchIds,
    );
    rows = res.rows;
  } else if (allowedBranchIds && allowedBranchIds.length === 0) {
    return [];
  } else {
    const res = await db.query<Record<string, unknown>>(
      'SELECT * FROM orders ORDER BY created_at_ms DESC',
    );
    rows = res.rows;
  }

  // Batch fetch all order_status_events to avoid N+1 queries
  if (rows.length === 0) return [];
  const orderIds = rows.map((r) => String(r.id));
  const idPlaceholders = orderIds.map((_, i) => `$${i + 1}`).join(', ');
  const eventsRes = await db.query<Record<string, unknown>>(
    `SELECT id, order_id, status, at, actor_name, note
     FROM order_status_events
     WHERE order_id IN (${idPlaceholders})
     ORDER BY seq ASC`,
    orderIds,
  );
  const eventsByOrder = new Map<string, OrderStatusEvent[]>();
  for (const ev of eventsRes.rows) {
    const oid = String(ev.order_id);
    const list = eventsByOrder.get(oid) ?? [];
    list.push({
      id: String(ev.id),
      status: ev.status as OrderStatus,
      at: String(ev.at),
      actorName: String(ev.actor_name),
      note: ev.note ? String(ev.note) : undefined,
    });
    eventsByOrder.set(oid, list);
  }

  return rows.map((r) => ({
    id: String(r.id),
    orderNumber: String(r.order_number),
    branchId: String(r.branch_id),
    customerId: r.customer_id ? String(r.customer_id) : undefined,
    customerName: String(r.customer_name),
    customerPhone: String(r.customer_phone),
    fulfillment: r.fulfillment as Order['fulfillment'],
    address: r.address ? String(r.address) : undefined,
    comment: r.comment ? String(r.comment) : undefined,
    preorderSlot: r.preorder_slot ? String(r.preorder_slot) : undefined,
    status: r.status as OrderStatus,
    paymentMethod: r.payment_method as Order['paymentMethod'],
    paymentStatus: r.payment_status as Order['paymentStatus'],
    items: parseJson(r.items_json, []),
    subtotal: Number(r.subtotal),
    discountAmount: Number(r.discount_amount),
    bonusSpent: Number(r.bonus_spent),
    deliveryFee: Number(r.delivery_fee),
    total: Number(r.total),
    appliedPromoTitle: r.applied_promo_title ? String(r.applied_promo_title) : undefined,
    createdAt: String(r.created_at),
    slaMinutes: Number(r.sla_minutes),
    cancelReason: r.cancel_reason ? String(r.cancel_reason) : undefined,
    history: eventsByOrder.get(String(r.id)) ?? [],
    revision: Number(r.revision ?? 1),
    isTest: toBool(r.is_test),
    quoteId: r.quote_id ? String(r.quote_id) : undefined,
    sourceChannel: (r.source_channel ? String(r.source_channel) : 'web') as Order['sourceChannel'],
    paymentExpiresAtMs: r.payment_expires_at_ms != null ? Number(r.payment_expires_at_ms) : undefined,
    customerConsentRequired: toBool(r.customer_consent_required),
    refundedAmount: Number(r.refunded_amount ?? 0),
    createdAtMs: r.created_at_ms != null ? Number(r.created_at_ms) : undefined,
    courierId: r.courier_id ? String(r.courier_id) : undefined,
    courierName: r.courier_name ? String(r.courier_name) : undefined,
    courierPhone: r.courier_phone ? String(r.courier_phone) : undefined,
  }));
}

export async function getOrderById(db: PgQueryExecutor, id: string): Promise<Order | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM orders WHERE id = $1',
    [id],
  );
  return row ? hydrateOrderRow(db, row) : null;
}

export async function getOrderByNumber(
  db: PgQueryExecutor,
  orderNumber: string,
): Promise<Order | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM orders WHERE UPPER(order_number) = UPPER($1)',
    [orderNumber.trim()],
  );
  return row ? hydrateOrderRow(db, row) : null;
}

export function formatNowHHMM(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export async function insertNewOrder(
  db: PgDatabase,
  payload: Omit<Order, 'id' | 'orderNumber' | 'createdAt' | 'slaMinutes' | 'history'>,
  actorName: string,
  initialNote: string,
): Promise<Order> {
  const id = `ord-${crypto.randomUUID().slice(0, 8)}`;
  const createdAt = formatNowHHMM();
  const createdAtMs = Date.now();
  const normalizedPhone = payload.customerPhone.trim();
  const phoneDigits = normalizePhoneDigits(normalizedPhone);

  await db.transaction(async (tx) => {
    const brand = await getAppSetting<BrandSettings>(tx, 'brand_settings', INITIAL_BRAND_SETTINGS);
    const rfmThresholds = await getAppSetting<RfmThresholds>(
      tx,
      'rfm_thresholds',
      INITIAL_RFM_THRESHOLDS,
    );

    // Lock sequence row for concurrency-safe order numbering
    const seqRow = await tx.queryOne<{ value_json: string }>(
      'SELECT value_json FROM app_settings WHERE key = $1 FOR UPDATE',
      ['order_seq'],
    );
    const seqState = seqRow
      ? parseJson<{ lastNumber: number }>(seqRow.value_json, { lastNumber: 1048 })
      : { lastNumber: 1048 };
    const nextNumber = seqState.lastNumber + 1;
    await setAppSettingExec(tx, 'order_seq', { lastNumber: nextNumber });

    const isTestOrder = Boolean(payload.isTest);
    const sourceChannel = payload.sourceChannel ?? (isTestOrder ? 'sandbox_preview' : 'web');
    const orderNumber = isTestOrder
      ? `TEST-${brand.orderPrefix}-${nextNumber}`
      : `${brand.orderPrefix}-${nextNumber}`;

    // Resolve existing customer by explicit customerId or normalized phone digits.
    // ARC-108: Test orders NEVER mutate customer CRM counters, RFM segment, or bonus balance!
    let existingCust: Customer | null = null;
    let resolvedCustomerId: string | null = null;

    if (!isTestOrder) {
      if (payload.customerId) {
        const custRow = await tx.queryOne<Record<string, unknown>>(
          'SELECT * FROM customers WHERE id = $1 FOR UPDATE',
          [payload.customerId],
        );
        if (custRow) existingCust = mapCustomerRow(custRow);
      }
      if (!existingCust && phoneDigits) {
        const found = await findCustomerByPhoneDigits(tx, phoneDigits);
        if (found) {
          const locked = await tx.queryOne<Record<string, unknown>>(
            'SELECT * FROM customers WHERE id = $1 FOR UPDATE',
            [found.id],
          );
          if (locked) existingCust = mapCustomerRow(locked);
        }
      }

      resolvedCustomerId = existingCust?.id ?? null;

      if (existingCust) {
        const nextCount = existingCust.ordersCount + 1;
        const nextSpent = existingCust.totalSpent + payload.total;
        const nextAvg = Math.round(nextSpent / nextCount);
        const nextSegment = classifyRfmSegment(
          { ordersCount: nextCount, totalSpent: nextSpent, daysSinceLastOrder: 0 },
          rfmThresholds,
        );
        const savedAddresses = [...existingCust.savedAddresses];
        const trimmedAddr = payload.address?.trim();
        if (trimmedAddr && !savedAddresses.includes(trimmedAddr)) {
          savedAddresses.unshift(trimmedAddr);
          if (savedAddresses.length > 5) savedAddresses.length = 5;
        }

        if (payload.bonusSpent > 0 && !existingCust) {
          throw new Error('INSUFFICIENT_BONUS_BALANCE');
        }
        await tx.query(
          `UPDATE customers
           SET orders_count = $1,
               total_spent = $2,
               avg_check = $3,
               days_since_last_order = 0,
               saved_addresses_json = $4,
               segment = $5,
               favorite_dish = CASE WHEN favorite_dish = '' THEN $6 ELSE favorite_dish END,
               revision = revision + 1
           WHERE id = $7`,
          [
            nextCount,
            nextSpent,
            nextAvg,
            JSON.stringify(savedAddresses),
            nextSegment,
            payload.items[0]?.productName ?? '',
            existingCust.id,
          ],
        );
      } else if (normalizedPhone) {
        if (payload.bonusSpent > 0) {
          throw new Error('INSUFFICIENT_BONUS_BALANCE');
        }
        resolvedCustomerId = `cust-${crypto.randomUUID().slice(0, 8)}`;
        const nextSegment = classifyRfmSegment(
          { ordersCount: 1, totalSpent: payload.total, daysSinceLastOrder: 0 },
          rfmThresholds,
        );
        await tx.query(
          `INSERT INTO customers (
            id, name, phone, saved_addresses_json, orders_count, total_spent,
            avg_check, bonus_balance, days_since_last_order, favorite_dish,
            operator_note, telegram_connected, segment, revision
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,1)`,
          [
            resolvedCustomerId,
            payload.customerName,
            phoneDigits ? formatRussianPhone(phoneDigits) : normalizedPhone,
            JSON.stringify(payload.address ? [payload.address.trim()] : []),
            1,
            payload.total,
            payload.total,
            0,
            0,
            payload.items[0]?.productName ?? '',
            '',
            false,
            nextSegment,
          ],
        );
      }
    }

    await tx.query(
      `INSERT INTO orders (
        id, order_number, branch_id, customer_id, customer_name, customer_phone,
        fulfillment, address, comment, preorder_slot, status, payment_method,
        payment_status, items_json, subtotal, discount_amount, bonus_spent,
        delivery_fee, total, applied_promo_title, created_at, created_at_ms, created_at_ts,
        sla_minutes, cancel_reason, revision, is_test, quote_id, source_channel,
        payment_expires_at_ms, customer_consent_required
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,1,$26,$27,$28,$29,$30)`,
      [
        id,
        orderNumber,
        payload.branchId,
        resolvedCustomerId,
        payload.customerName,
        payload.customerPhone,
        payload.fulfillment,
        payload.address ?? null,
        payload.comment ?? null,
        payload.preorderSlot ?? null,
        payload.status,
        payload.paymentMethod,
        payload.paymentStatus,
        JSON.stringify(payload.items),
        payload.subtotal,
        payload.discountAmount,
        payload.bonusSpent,
        payload.deliveryFee,
        payload.total,
        payload.appliedPromoTitle ?? null,
        createdAt,
        createdAtMs,
        new Date(createdAtMs).toISOString(),
        1,
        payload.cancelReason ?? null,
        isTestOrder,
        payload.quoteId ?? null,
        sourceChannel,
        payload.paymentExpiresAtMs ?? null,
        Boolean(payload.customerConsentRequired),
      ],
    );

    const initialEventId = `ev-${crypto.randomUUID().slice(0, 8)}`;
    await tx.query(
      'INSERT INTO order_status_events (id, order_id, status, at, actor_name, note, seq) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [initialEventId, id, payload.status, createdAt, actorName, initialNote, 0],
    );

    if (!isTestOrder && payload.bonusSpent > 0 && resolvedCustomerId && existingCust) {
      await holdBonusForOrderTx(tx, {
        customerId: resolvedCustomerId,
        orderId: id,
        orderNumber,
        amount: payload.bonusSpent,
        actorName,
        reason: `Резерв бонусов на заказ ${orderNumber}`,
      });
    }

    const outboxOrder: Order = {
      id,
      orderNumber,
      branchId: payload.branchId,
      customerId: resolvedCustomerId ?? undefined,
      customerName: payload.customerName,
      customerPhone: payload.customerPhone,
      fulfillment: payload.fulfillment,
      address: payload.address,
      comment: payload.comment,
      preorderSlot: payload.preorderSlot,
      status: payload.status,
      paymentMethod: payload.paymentMethod,
      paymentStatus: payload.paymentStatus,
      items: payload.items,
      subtotal: payload.subtotal,
      discountAmount: payload.discountAmount,
      bonusSpent: payload.bonusSpent,
      deliveryFee: payload.deliveryFee,
      total: payload.total,
      appliedPromoTitle: payload.appliedPromoTitle,
      createdAt,
      slaMinutes: 1,
      cancelReason: payload.cancelReason,
      history: [{ id: initialEventId, status: payload.status, at: createdAt, actorName, note: initialNote }],
      revision: 1,
      isTest: isTestOrder,
      quoteId: payload.quoteId,
      sourceChannel,
      paymentExpiresAtMs: payload.paymentExpiresAtMs,
      customerConsentRequired: Boolean(payload.customerConsentRequired),
    };

    await appendOutboxEvent(tx, {
      eventType: 'order:created',
      aggregateType: 'order',
      aggregateId: id,
      branchId: payload.branchId,
      visibility: 'admin',
      payload: outboxOrder as unknown as Record<string, unknown>,
    });
  });

  return (await getOrderById(db, id))!;
}

export async function updateOrderStatusWithRevision(
  db: PgDatabase,
  orderId: string,
  nextStatus: OrderStatus,
  actorName: string,
  opts: {
    note?: string;
    cancelReason?: string;
    expectedRevision?: number;
  } = {},
): Promise<OptimisticUpdateResult<Order>> {
  const existing = await getOrderById(db, orderId);
  if (!existing) return { ok: false, reason: 'not_found' };

  const currentRev = existing.revision ?? 1;
  if (opts.expectedRevision !== undefined && currentRev !== opts.expectedRevision) {
    return { ok: false, reason: 'conflict', current: existing };
  }

  const nextPaymentStatus =
    nextStatus === 'CANCELLED' && existing.paymentStatus === 'paid'
      ? 'refunded'
      : existing.paymentStatus;

  const nextSeq = existing.history.length;
  let updatedRowCount = 0;

  await db.transaction(async (tx) => {
    const params: unknown[] = [
      nextStatus,
      nextPaymentStatus,
      opts.cancelReason ?? existing.cancelReason ?? null,
      orderId,
    ];
    let sql =
      'UPDATE orders SET status = $1, payment_status = $2, cancel_reason = $3, revision = revision + 1 WHERE id = $4';
    if (opts.expectedRevision !== undefined) {
      params.push(opts.expectedRevision);
      sql += ' AND revision = $5';
    }
    const res = await tx.query(sql, params);
    updatedRowCount = res.rowCount;
    if (updatedRowCount === 0) return;

    const eventId = `ev-${crypto.randomUUID().slice(0, 8)}`;
    const eventAt = formatNowHHMM();
    const eventNote = opts.note ?? opts.cancelReason ?? null;
    await tx.query(
      'INSERT INTO order_status_events (id, order_id, status, at, actor_name, note, seq) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [
        eventId,
        orderId,
        nextStatus,
        eventAt,
        actorName,
        eventNote,
        nextSeq,
      ],
    );

    if (nextStatus === 'CANCELLED') {
      await tx.query(
        `UPDATE checkout_holds SET status = 'released', updated_at_ms = $1 WHERE order_id = $2 AND status = 'active'`,
        [Date.now(), orderId],
      );
    }

    const outboxOrder: Order = {
      ...existing,
      status: nextStatus,
      paymentStatus: nextPaymentStatus,
      cancelReason: opts.cancelReason ?? existing.cancelReason,
      revision: currentRev + 1,
      history: [
        ...existing.history,
        { id: eventId, status: nextStatus, at: eventAt, actorName, note: eventNote ?? undefined },
      ],
    };

    await appendOutboxEvent(tx, {
      eventType: 'order:updated',
      aggregateType: 'order',
      aggregateId: orderId,
      branchId: existing.branchId,
      visibility: 'admin',
      payload: outboxOrder as unknown as Record<string, unknown>,
    });
  });

  if (updatedRowCount === 0) {
    const fresh = await getOrderById(db, orderId);
    if (!fresh) return { ok: false, reason: 'not_found' };
    return { ok: false, reason: 'conflict', current: fresh };
  }

  const updated = await getOrderById(db, orderId);
  if (!updated) return { ok: false, reason: 'not_found' };
  return { ok: true, record: updated };
}

export async function updateOrderStatus(
  db: PgDatabase,
  orderId: string,
  nextStatus: OrderStatus,
  actorName: string,
  note?: string,
  cancelReason?: string,
): Promise<Order | null> {
  const result = await updateOrderStatusWithRevision(db, orderId, nextStatus, actorName, {
    note,
    cancelReason,
  });
  return result.ok ? result.record : null;
}

export async function transferOrderToBranchWithRevision(
  db: PgDatabase,
  orderId: string,
  newBranchId: string,
  actorName: string,
  expectedRevision?: number,
): Promise<OptimisticUpdateResult<Order>> {
  const existing = await getOrderById(db, orderId);
  if (!existing) return { ok: false, reason: 'not_found' };

  const currentRev = existing.revision ?? 1;
  if (expectedRevision !== undefined && currentRev !== expectedRevision) {
    return { ok: false, reason: 'conflict', current: existing };
  }

  const branchRow = await db.queryOne<{ name: string }>(
    'SELECT name FROM branches WHERE id = $1',
    [newBranchId],
  );
  if (!branchRow) return { ok: false, reason: 'not_found' };

  const nextSeq = existing.history.length;
  let updatedRowCount = 0;

  await db.transaction(async (tx) => {
    const params: unknown[] = [newBranchId, orderId];
    let sql = 'UPDATE orders SET branch_id = $1, revision = revision + 1 WHERE id = $2';
    if (expectedRevision !== undefined) {
      params.push(expectedRevision);
      sql += ' AND revision = $3';
    }
    const res = await tx.query(sql, params);
    updatedRowCount = res.rowCount;
    if (updatedRowCount === 0) return;

    const eventId = `ev-${crypto.randomUUID().slice(0, 8)}`;
    const eventAt = formatNowHHMM();
    const transferNote = `Перенесён в филиал: ${branchRow.name}`;
    await tx.query(
      'INSERT INTO order_status_events (id, order_id, status, at, actor_name, note, seq) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [
        eventId,
        orderId,
        existing.status,
        eventAt,
        actorName,
        transferNote,
        nextSeq,
      ],
    );

    const outboxOrder: Order = {
      ...existing,
      branchId: newBranchId,
      revision: currentRev + 1,
      history: [
        ...existing.history,
        { id: eventId, status: existing.status, at: eventAt, actorName, note: transferNote },
      ],
    };

    await appendOutboxEvent(tx, {
      eventType: 'order:updated',
      aggregateType: 'order',
      aggregateId: orderId,
      branchId: newBranchId,
      visibility: 'admin',
      payload: outboxOrder as unknown as Record<string, unknown>,
    });
  });

  if (updatedRowCount === 0) {
    const fresh = await getOrderById(db, orderId);
    if (!fresh) return { ok: false, reason: 'not_found' };
    return { ok: false, reason: 'conflict', current: fresh };
  }

  const updated = await getOrderById(db, orderId);
  if (!updated) return { ok: false, reason: 'not_found' };
  return { ok: true, record: updated };
}

export async function transferOrderToBranch(
  db: PgDatabase,
  orderId: string,
  newBranchId: string,
  actorName: string,
): Promise<Order | null> {
  const result = await transferOrderToBranchWithRevision(db, orderId, newBranchId, actorName);
  return result.ok ? result.record : null;
}

export async function updateOrderPaymentMethod(
  db: PgDatabase,
  orderId: string,
  nextPaymentMethod: Order['paymentMethod'],
  actorName: string,
  note: string,
  nextPaymentExpiresAtMs: number | null,
): Promise<Order | null> {
  const existing = await getOrderById(db, orderId);
  if (!existing) return null;

  const eventId = `ev-${crypto.randomUUID().slice(0, 8)}`;
  const eventAt = formatNowHHMM();
  const nextSeq = existing.history.length;

  await db.transaction(async (tx) => {
    await tx.query(
      `UPDATE orders
       SET payment_method = $1, payment_expires_at_ms = $2, revision = revision + 1
       WHERE id = $3`,
      [nextPaymentMethod, nextPaymentExpiresAtMs, orderId],
    );
    await tx.query(
      `UPDATE payments
       SET status = 'cancelled', sandbox_token = NULL, updated_at_ms = $1
       WHERE order_id = $2 AND status = 'pending'`,
      [Date.now(), orderId],
    );
    await tx.query(
      'INSERT INTO order_status_events (id, order_id, status, at, actor_name, note, seq) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [eventId, orderId, existing.status, eventAt, actorName, note, nextSeq],
    );
    const outboxOrder: Order = {
      ...existing,
      paymentMethod: nextPaymentMethod,
      paymentExpiresAtMs: nextPaymentExpiresAtMs ?? undefined,
      revision: (existing.revision ?? 1) + 1,
      history: [
        ...existing.history,
        { id: eventId, status: existing.status, at: eventAt, actorName, note },
      ],
    };
    await appendOutboxEvent(tx, {
      eventType: 'order:updated',
      aggregateType: 'order',
      aggregateId: orderId,
      branchId: existing.branchId,
      visibility: 'admin',
      payload: outboxOrder as unknown as Record<string, unknown>,
    });
  });

  return getOrderById(db, orderId);
}

export async function updateOrderCompositionWithRevision(
  db: PgDatabase,
  orderId: string,
  patch: {
    items: Order['items'];
    fulfillment: Order['fulfillment'];
    address?: string;
    comment?: string;
    subtotal: number;
    discountAmount: number;
    deliveryFee: number;
    total: number;
    appliedPromoTitle?: string;
    customerConsentRequired: boolean;
  },
  actorName: string,
  note: string,
  expectedRevision?: number,
): Promise<OptimisticUpdateResult<Order>> {
  const existing = await getOrderById(db, orderId);
  if (!existing) return { ok: false, reason: 'not_found' };

  const currentRev = existing.revision ?? 1;
  if (expectedRevision !== undefined && currentRev !== expectedRevision) {
    return { ok: false, reason: 'conflict', current: existing };
  }

  const nextSeq = existing.history.length;
  let updatedRowCount = 0;

  await db.transaction(async (tx) => {
    const params: unknown[] = [
      JSON.stringify(patch.items),
      patch.fulfillment,
      patch.address ?? null,
      patch.comment ?? null,
      patch.subtotal,
      patch.discountAmount,
      patch.deliveryFee,
      patch.total,
      patch.appliedPromoTitle ?? null,
      patch.customerConsentRequired,
      orderId,
    ];
    let sql = `UPDATE orders
      SET items_json = $1,
          fulfillment = $2,
          address = $3,
          comment = $4,
          subtotal = $5,
          discount_amount = $6,
          delivery_fee = $7,
          total = $8,
          applied_promo_title = $9,
          customer_consent_required = $10,
          revision = revision + 1
      WHERE id = $11`;
    if (expectedRevision !== undefined) {
      params.push(expectedRevision);
      sql += ' AND revision = $12';
    }
    const res = await tx.query(sql, params);
    updatedRowCount = res.rowCount;
    if (updatedRowCount === 0) return;

    const eventId = `ev-${crypto.randomUUID().slice(0, 8)}`;
    const eventAt = formatNowHHMM();
    await tx.query(
      'INSERT INTO order_status_events (id, order_id, status, at, actor_name, note, seq) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [eventId, orderId, existing.status, eventAt, actorName, note, nextSeq],
    );

    const outboxOrder: Order = {
      ...existing,
      items: patch.items,
      fulfillment: patch.fulfillment,
      address: patch.address,
      comment: patch.comment,
      subtotal: patch.subtotal,
      discountAmount: patch.discountAmount,
      deliveryFee: patch.deliveryFee,
      total: patch.total,
      appliedPromoTitle: patch.appliedPromoTitle,
      customerConsentRequired: patch.customerConsentRequired,
      revision: currentRev + 1,
      history: [
        ...existing.history,
        { id: eventId, status: existing.status, at: eventAt, actorName, note },
      ],
    };

    await appendOutboxEvent(tx, {
      eventType: 'order:updated',
      aggregateType: 'order',
      aggregateId: orderId,
      branchId: existing.branchId,
      visibility: 'admin',
      payload: outboxOrder as unknown as Record<string, unknown>,
    });
  });

  if (updatedRowCount === 0) {
    const fresh = await getOrderById(db, orderId);
    if (!fresh) return { ok: false, reason: 'not_found' };
    return { ok: false, reason: 'conflict', current: fresh };
  }

  const updated = await getOrderById(db, orderId);
  if (!updated) return { ok: false, reason: 'not_found' };
  return { ok: true, record: updated };
}

// ---------------- CUSTOMERS, MARKETING, PAGES, LOGS ----------------

function mapCustomerRow(r: Record<string, unknown>): Customer {
  return {
    id: String(r.id),
    name: String(r.name),
    phone: String(r.phone),
    email: r.email ? String(r.email) : undefined,
    birthday: r.birthday ? String(r.birthday) : undefined,
    birthDateLockedUntil: r.birth_date_locked_until ? String(r.birth_date_locked_until) : undefined,
    birthDateChangesCount: Number(r.birth_date_changes_count ?? 0),
    marketingOptIn: r.marketing_opt_in === undefined ? true : toBool(r.marketing_opt_in),
    marketingChannels: parseJson<Partial<Record<Customer['marketingChannels'] extends infer _ ? never : string, boolean>>>(
      r.marketing_channels_json,
      {},
    ) as Customer['marketingChannels'],
    timezone: r.timezone ? String(r.timezone) : 'Europe/Moscow',
    savedAddresses: parseJson(r.saved_addresses_json, []),
    ordersCount: Number(r.orders_count),
    totalSpent: Number(r.total_spent),
    avgCheck: Number(r.avg_check),
    bonusBalance: Number(r.bonus_balance),
    bonusHeld: Number(r.bonus_held ?? 0),
    daysSinceLastOrder: Number(r.days_since_last_order),
    favoriteDish: String(r.favorite_dish),
    operatorNote: String(r.operator_note),
    tags: parseJson<string[]>(r.tags_json, []),
    blacklisted: toBool(r.blacklisted),
    blacklistReason: r.blacklist_reason ? String(r.blacklist_reason) : '',
    telegramConnected: toBool(r.telegram_connected),
    segment: r.segment as Customer['segment'],
    revision: Number(r.revision ?? 1),
  };
}

function mapBonusTransactionRow(r: Record<string, unknown>): BonusTransaction {
  return {
    id: String(r.id),
    customerId: String(r.customer_id),
    orderId: r.order_id ? String(r.order_id) : undefined,
    orderNumber: r.order_number ? String(r.order_number) : undefined,
    type: String(r.type) as BonusTransactionType,
    amount: Number(r.amount),
    balanceAfter: Number(r.balance_after),
    reason: String(r.reason),
    actorName: String(r.actor_name),
    createdAt: String(r.created_at),
  };
}

async function insertBonusTransactionRow(
  exec: PgQueryExecutor,
  input: {
    customerId: string;
    orderId?: string;
    orderNumber?: string;
    type: BonusTransactionType;
    amount: number;
    balanceAfter: number;
    reason: string;
    actorName: string;
  },
): Promise<BonusTransaction> {
  const id = `btx-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date();
  const createdAt = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')} ${formatNowHHMM()}`;
  const createdAtMs = now.getTime();
  await exec.query(
    `INSERT INTO bonus_transactions (
      id, customer_id, order_id, order_number, type, amount, balance_after, reason, actor_name, created_at, created_at_ms
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      id,
      input.customerId,
      input.orderId ?? null,
      input.orderNumber ?? null,
      input.type,
      input.amount,
      input.balanceAfter,
      input.reason,
      input.actorName,
      createdAt,
      createdAtMs,
    ],
  );
  return {
    id,
    customerId: input.customerId,
    orderId: input.orderId,
    orderNumber: input.orderNumber,
    type: input.type,
    amount: input.amount,
    balanceAfter: input.balanceAfter,
    reason: input.reason,
    actorName: input.actorName,
    createdAt,
  };
}

export async function listCustomers(db: PgQueryExecutor): Promise<Customer[]> {
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM customers ORDER BY total_spent DESC',
  );
  return res.rows.map(mapCustomerRow);
}

export async function getCustomerById(
  db: PgQueryExecutor,
  id: string,
): Promise<Customer | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM customers WHERE id = $1',
    [id],
  );
  return row ? mapCustomerRow(row) : null;
}

export async function findCustomerByPhoneDigits(
  db: PgQueryExecutor,
  phoneRawOrDigits: string,
): Promise<Customer | null> {
  const target = normalizePhoneDigits(phoneRawOrDigits);
  if (!target) return null;
  const res = await db.query<Record<string, unknown>>('SELECT * FROM customers');
  const matched = res.rows.find((r) => normalizePhoneDigits(String(r.phone)) === target);
  return matched ? mapCustomerRow(matched) : null;
}

export async function upsertCustomerOnGuestAuth(
  db: PgDatabase,
  phoneDigits: string,
  nameOptional?: string,
): Promise<{ customer: Customer; welcomeGranted: number }> {
  const existing = await findCustomerByPhoneDigits(db, phoneDigits);
  const rawProgram = await getAppSetting<BonusProgramConfig>(
    db,
    'bonus_program',
    INITIAL_BONUS_PROGRAM,
  );
  const bonusProgram = normalizeBonusProgramConfig(rawProgram);

  if (existing) {
    const cleanName = nameOptional?.trim();
    if (cleanName && (!existing.name || existing.name === 'Гость')) {
      await db.query(
        'UPDATE customers SET name = $1, revision = revision + 1 WHERE id = $2',
        [cleanName, existing.id],
      );
    }
    await ensureVerifiedIdentity(db, {
      customerId: existing.id,
      identityType: 'phone',
      identityValue: phoneDigits,
      isPrimary: true,
    });
    return { customer: (await getCustomerById(db, existing.id))!, welcomeGranted: 0 };
  }

  const id = `cust-${crypto.randomUUID().slice(0, 8)}`;
  const formattedPhone = formatRussianPhone(phoneDigits);
  const welcomePoints = bonusProgram.enabled
    ? Math.max(0, Math.round(bonusProgram.welcomePoints))
    : 0;
  const displayName = nameOptional?.trim() || 'Гость';

  await db.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO customers (
        id, name, phone, saved_addresses_json, orders_count, total_spent,
        avg_check, bonus_balance, bonus_held, days_since_last_order, favorite_dish,
        operator_note, telegram_connected, segment, revision
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,0,0,$8,$9,$10,$11,$12,1)`,
      [id, displayName, formattedPhone, '[]', 0, 0, 0, 0, '', '', false, 'new'],
    );

    await ensureVerifiedIdentity(tx, {
      customerId: id,
      identityType: 'phone',
      identityValue: phoneDigits,
      isPrimary: true,
    });

    if (welcomePoints > 0) {
      await creditBonusLotTx(tx, {
        customerId: id,
        amount: welcomePoints,
        entryType: 'earn',
        sourceType: 'welcome',
        sourceRef: id,
        idempotencyKey: `welcome:${id}`,
        reason: 'Приветственные бонусы за регистрацию',
        actorName: 'Программа лояльности',
        expiresAtMs: computeLotExpirationMs(bonusProgram),
        legacyTxType: 'welcome',
      });
    }
  });

  return { customer: (await getCustomerById(db, id))!, welcomeGranted: welcomePoints };
}

export async function listCustomerBonusTransactions(
  db: PgQueryExecutor,
  customerId: string,
  limit = 30,
): Promise<BonusTransaction[]> {
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM bonus_transactions WHERE customer_id = $1 ORDER BY created_at_ms DESC LIMIT $2',
    [customerId, limit],
  );
  return res.rows.map(mapBonusTransactionRow);
}

export async function listOrdersForCustomer(
  db: PgQueryExecutor,
  customerId: string,
  phoneDigits: string,
  limit = 20,
): Promise<GuestOrderSummary[]> {
  const branchNameMap = new Map((await listBranches(db)).map((b) => [b.id, b.name]));
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM orders ORDER BY created_at_ms DESC LIMIT 200',
  );

  const matching = res.rows.filter((r) => {
    if (r.customer_id && String(r.customer_id) === customerId) return true;
    return phoneDigits && normalizePhoneDigits(String(r.customer_phone)) === phoneDigits;
  });

  return matching.slice(0, limit).map((r) => {
    const items = parseJson<Order['items']>(r.items_json, []);
    return {
      id: String(r.id),
      orderNumber: String(r.order_number),
      branchName: branchNameMap.get(String(r.branch_id)) ?? 'Филиал',
      status: String(r.status) as OrderStatus,
      fulfillment: String(r.fulfillment) as Order['fulfillment'],
      paymentMethod: String(r.payment_method) as Order['paymentMethod'],
      paymentStatus: String(r.payment_status) as Order['paymentStatus'],
      subtotal: Number(r.subtotal),
      discountAmount: Number(r.discount_amount),
      bonusSpent: Number(r.bonus_spent),
      deliveryFee: Number(r.delivery_fee),
      total: Number(r.total),
      preorderSlot: r.preorder_slot ? String(r.preorder_slot) : undefined,
      createdAt: String(r.created_at),
      items: items.map((i) => ({
        productId: i.productId,
        productName: i.productName,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
      })),
    };
  });
}

export async function creditOrderCashbackOnDelivered(
  db: PgDatabase,
  orderId: string,
  actorName: string,
): Promise<{
  credited: number;
  tierName: string;
  cashbackPercent: number;
  customer: Customer | null;
}> {
  const order = await getOrderById(db, orderId);
  if (!order || order.isTest || order.status === 'CANCELLED') {
    return { credited: 0, tierName: '', cashbackPercent: 0, customer: null };
  }

  const customer = order.customerId
    ? await getCustomerById(db, order.customerId)
    : await findCustomerByPhoneDigits(db, order.customerPhone);
  if (!customer) {
    return { credited: 0, tierName: '', cashbackPercent: 0, customer: null };
  }

  // ARC-127: Strict paid-only gate! Unpaid online orders NEVER earn cashback.
  const isOnlineMethod =
    order.paymentMethod === 'online_yookassa' || order.paymentMethod === 'online_tbank_sbp';
  if (isOnlineMethod) {
    if (order.paymentStatus !== 'paid' && order.paymentStatus !== 'partially_refunded') {
      return { credited: 0, tierName: '', cashbackPercent: 0, customer };
    }
  } else {
    if (order.status !== 'DELIVERED' || order.paymentStatus === 'refunded') {
      return { credited: 0, tierName: '', cashbackPercent: 0, customer };
    }
  }

  // Finalize any held bonuses for this order (idempotent no-op if already captured on payment)
  if (order.bonusSpent > 0) {
    await captureOrderBonusHold(db, order.id, actorName);
  }

  const existingLedger = await db.queryOne<{ id: string }>(
    'SELECT id FROM bonus_ledger_entries WHERE idempotency_key = $1',
    [`cashback:${orderId}`],
  );
  const existingTx = await db.queryOne<{ id: string }>(
    "SELECT id FROM bonus_transactions WHERE order_id = $1 AND type = 'accrual'",
    [orderId],
  );
  if (existingLedger || existingTx) {
    return { credited: 0, tierName: '', cashbackPercent: 0, customer: await getCustomerById(db, customer.id) };
  }

  const rawProgram = await getAppSetting<BonusProgramConfig>(
    db,
    'bonus_program',
    INITIAL_BONUS_PROGRAM,
  );
  const bonusProgram = normalizeBonusProgramConfig(rawProgram);
  const rfmThresholds = await getAppSetting<RfmThresholds>(
    db,
    'rfm_thresholds',
    INITIAL_RFM_THRESHOLDS,
  );
  const products = await listProducts(db);

  // ARC-127: Resolve effective tier strictly from confirmed paid orders + active manual overrides
  const effectiveTier = await resolveEffectiveLoyaltyTier(db, customer.id, bonusProgram);
  const { cashback, effectivePercent, eligibleSubtotal, tierName } = computeItemizedOrderCashback(
    order,
    products,
    effectiveTier,
    bonusProgram,
    customer.segment,
  );

  if (cashback <= 0) {
    return { credited: 0, tierName, cashbackPercent: effectivePercent, customer };
  }

  const nextSegment = classifyRfmSegment(
    {
      ordersCount: customer.ordersCount,
      totalSpent: customer.totalSpent,
      daysSinceLastOrder: 0,
    },
    rfmThresholds,
  );

  await db.transaction(async (tx) => {
    await creditBonusLotTx(tx, {
      customerId: customer.id,
      amount: cashback,
      entryType: 'earn',
      sourceType: 'order_cashback',
      sourceRef: order.id,
      orderId: order.id,
      orderNumber: order.orderNumber,
      idempotencyKey: `cashback:${order.id}`,
      reason: `Кэшбэк ${effectivePercent}% (${tierName}) за оплаченный заказ ${order.orderNumber}`,
      actorName,
      expiresAtMs: computeLotExpirationMs(bonusProgram),
      legacyTxType: 'accrual',
      meta: {
        tierName,
        cashbackPercent: effectivePercent,
        eligibleSubtotal,
        paidSpentTotal: effectiveTier.paidSpentTotal,
      },
    });

    await tx.query(
      'UPDATE customers SET segment = $1, revision = revision + 1 WHERE id = $2',
      [nextSegment, customer.id],
    );
    await tx.query(
      'UPDATE orders SET loyalty_snapshot_json = $1 WHERE id = $2',
      [
        JSON.stringify({
          tierName,
          cashbackPercent: effectivePercent,
          cashbackCredited: cashback,
          eligibleSubtotal,
          paidSpentTotal: effectiveTier.paidSpentTotal,
          creditedAt: new Date().toISOString(),
        }),
        order.id,
      ],
    );

    const nextSeq = order.history.length;
    await tx.query(
      'INSERT INTO order_status_events (id, order_id, status, at, actor_name, note, seq) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [
        `ev-${crypto.randomUUID().slice(0, 8)}`,
        order.id,
        order.status,
        formatNowHHMM(),
        'Программа лояльности',
        `Начислен кэшбэк +${cashback} Б (${effectivePercent}%, уровень «${tierName}»)`,
        nextSeq,
      ],
    );
  });

  return {
    credited: cashback,
    tierName,
    cashbackPercent: effectivePercent,
    customer: await getCustomerById(db, customer.id),
  };
}

export async function refundOrderBonusOnCancel(
  db: PgDatabase,
  orderId: string,
  actorName: string,
  reason: string,
): Promise<{ refunded: number; customer: Customer | null }> {
  const order = await getOrderById(db, orderId);
  if (!order || order.isTest || order.bonusSpent <= 0) {
    return { refunded: 0, customer: null };
  }

  const customer = order.customerId
    ? await getCustomerById(db, order.customerId)
    : await findCustomerByPhoneDigits(db, order.customerPhone);
  if (!customer) {
    return { refunded: 0, customer: null };
  }

  const res = await releaseOrderBonusHold(
    db,
    order.id,
    customer.id,
    order.orderNumber,
    order.bonusSpent,
    actorName,
    reason,
  );

  return { refunded: res.released, customer: await getCustomerById(db, customer.id) };
}

export async function adjustCustomerBonusAdmin(
  db: PgDatabase,
  customerId: string,
  delta: number,
  reason: string,
  actorName: string,
): Promise<{ customer: Customer; transaction: BonusTransaction } | null> {
  const existing = await getCustomerById(db, customerId);
  if (!existing) return null;

  const rawProgram = await getAppSetting<BonusProgramConfig>(
    db,
    'bonus_program',
    INITIAL_BONUS_PROGRAM,
  );
  const bonusProgram = normalizeBonusProgramConfig(rawProgram);
  const cleanDelta = Math.round(delta);
  let actualDelta = 0;
  let balanceAfter = existing.bonusBalance;
  const now = new Date();
  const createdAt = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')} ${formatNowHHMM()}`;

  await db.transaction(async (tx) => {
    const idemKey = `manual:${customerId}:${Date.now()}:${crypto.randomUUID().slice(0, 6)}`;
    if (cleanDelta > 0) {
      const creditRes = await creditBonusLotTx(tx, {
        customerId,
        amount: cleanDelta,
        entryType: 'manual_adjust',
        sourceType: 'manual_admin',
        idempotencyKey: idemKey,
        reason,
        actorName,
        expiresAtMs: computeLotExpirationMs(bonusProgram),
        legacyTxType: 'manual',
      });
      actualDelta = creditRes.created ? cleanDelta : 0;
      balanceAfter = creditRes.availableBalance;
    } else if (cleanDelta < 0) {
      const debitRes = await debitBonusFromLotsTx(tx, {
        customerId,
        amount: Math.abs(cleanDelta),
        entryType: 'manual_adjust',
        idempotencyKey: idemKey,
        reason,
        actorName,
        legacyTxType: 'manual',
        clampToAvailable: true,
      });
      actualDelta = -debitRes.deducted;
      balanceAfter = debitRes.availableBalance;
    }

    const locked = await tx.queryOne<{ operator_note: string }>(
      'SELECT operator_note FROM customers WHERE id = $1',
      [customerId],
    );
    const currentNote = String(locked?.operator_note ?? existing.operatorNote);
    const noteSuffix = `Бонусы ${actualDelta >= 0 ? '+' : ''}${actualDelta} (${reason})`;
    const nextNote = currentNote ? `${currentNote} · ${noteSuffix}` : noteSuffix;
    await tx.query('UPDATE customers SET operator_note = $1 WHERE id = $2', [nextNote, customerId]);
  });

  const latestTxs = await listCustomerBonusTransactions(db, customerId, 1);
  const txRecord: BonusTransaction = latestTxs[0] ?? {
    id: `btx-${crypto.randomUUID().slice(0, 8)}`,
    customerId,
    type: 'manual',
    amount: actualDelta,
    balanceAfter,
    reason,
    actorName,
    createdAt,
  };

  return { customer: (await getCustomerById(db, customerId))!, transaction: txRecord };
}

async function replaceCustomersExec(exec: PgQueryExecutor, items: Customer[]): Promise<void> {
  for (const c of items) {
    await exec.query(
      `INSERT INTO customers (
        id, name, phone, birthday, saved_addresses_json, orders_count, total_spent,
        avg_check, bonus_balance, days_since_last_order, favorite_dish, operator_note,
        telegram_connected, segment, revision
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,1)
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        phone = EXCLUDED.phone,
        birthday = EXCLUDED.birthday,
        saved_addresses_json = EXCLUDED.saved_addresses_json,
        orders_count = EXCLUDED.orders_count,
        total_spent = EXCLUDED.total_spent,
        avg_check = EXCLUDED.avg_check,
        bonus_balance = EXCLUDED.bonus_balance,
        days_since_last_order = EXCLUDED.days_since_last_order,
        favorite_dish = EXCLUDED.favorite_dish,
        operator_note = EXCLUDED.operator_note,
        telegram_connected = EXCLUDED.telegram_connected,
        segment = EXCLUDED.segment,
        revision = customers.revision + 1`,
      [
        c.id,
        c.name,
        c.phone,
        c.birthday ?? null,
        JSON.stringify(c.savedAddresses ?? []),
        Number(c.ordersCount ?? 0),
        Number(c.totalSpent ?? 0),
        Number(c.avgCheck ?? 0),
        Number(c.bonusBalance ?? 0),
        Number(c.daysSinceLastOrder ?? 0),
        c.favoriteDish ?? '',
        c.operatorNote ?? '',
        Boolean(c.telegramConnected),
        c.segment ?? 'new',
      ],
    );
  }
}

export async function replaceCustomers(db: PgDatabase, items: Customer[]): Promise<void> {
  await db.transaction((tx) => replaceCustomersExec(tx, items));
}

export async function listPromotions(db: PgQueryExecutor): Promise<PromotionRule[]> {
  const res = await db.query<{ data_json: string }>('SELECT data_json FROM promotions');
  return res.rows.map((r) => JSON.parse(r.data_json) as PromotionRule);
}

async function replacePromotionsExec(exec: PgQueryExecutor, items: PromotionRule[]): Promise<void> {
  await exec.exec('DELETE FROM promotions');
  for (const p of items) {
    await exec.query('INSERT INTO promotions (id, data_json, revision) VALUES ($1, $2, 1)', [
      p.id,
      JSON.stringify(p),
    ]);
  }
}

export async function replacePromotions(db: PgDatabase, items: PromotionRule[]): Promise<void> {
  await db.transaction((tx) => replacePromotionsExec(tx, items));
}

export async function listCampaigns(db: PgQueryExecutor): Promise<MarketingCampaign[]> {
  const res = await db.query<{ data_json: string }>('SELECT data_json FROM campaigns');
  return res.rows.map((r) => JSON.parse(r.data_json) as MarketingCampaign);
}

async function replaceCampaignsExec(
  exec: PgQueryExecutor,
  items: MarketingCampaign[],
): Promise<void> {
  await exec.exec('DELETE FROM campaigns');
  for (const c of items) {
    await exec.query('INSERT INTO campaigns (id, data_json) VALUES ($1, $2)', [
      c.id,
      JSON.stringify(c),
    ]);
  }
}

export async function replaceCampaigns(
  db: PgDatabase,
  items: MarketingCampaign[],
): Promise<void> {
  await db.transaction((tx) => replaceCampaignsExec(tx, items));
}

export async function listContentPages(db: PgQueryExecutor): Promise<ContentPage[]> {
  const res = await db.query<{ data_json: string }>(
    'SELECT data_json FROM content_pages ORDER BY sort_order ASC',
  );
  return res.rows.map((r) => JSON.parse(r.data_json) as ContentPage);
}

async function replaceContentPagesExec(exec: PgQueryExecutor, items: ContentPage[]): Promise<void> {
  const keepIds = items.map((p) => p.id);
  if (keepIds.length === 0) {
    await exec.exec('DELETE FROM content_pages');
    return;
  }
  await exec.query('DELETE FROM content_pages WHERE NOT (id = ANY($1::text[]))', [keepIds]);
  for (const p of items) {
    await exec.query(
      `INSERT INTO content_pages (id, sort_order, data_json, revision)
       VALUES ($1, $2, $3, 1)
       ON CONFLICT (id) DO UPDATE SET
         sort_order = EXCLUDED.sort_order,
         data_json = EXCLUDED.data_json,
         revision = content_pages.revision + 1`,
      [p.id, p.sortOrder, JSON.stringify(p)],
    );
  }
}

export async function replaceContentPages(db: PgDatabase, items: ContentPage[]): Promise<void> {
  await db.transaction((tx) => replaceContentPagesExec(tx, items));
}

export async function listAppLogs(db: PgQueryExecutor, limit = 100): Promise<AppLogEntry[]> {
  const res = await db.query<Record<string, unknown>>(
    'SELECT id, timestamp, level, source, message FROM app_logs ORDER BY created_at_ms DESC LIMIT $1',
    [limit],
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    timestamp: String(r.timestamp),
    level: r.level as AppLogEntry['level'],
    source: String(r.source),
    message: String(r.message),
  }));
}

const AUDIT_CATEGORY_SOURCES: Record<string, string[]> = {
  orders: [
    'Orders',
    'OrdersAPI',
    'OrderBoard',
    'Telegram',
    'TelegramBot',
    'TelegramOutbox',
    'Payments',
    'PaymentsSandbox',
    'TBank',
    'YooKassa',
    'Kitchen',
    'Courier',
  ],
  catalog: [
    'Catalog',
    'Branches',
    'Design',
    'Pages',
    'Uploads',
    'StateSync',
    'PresetStudio',
    'YmlExport',
  ],
  loyalty: ['Loyalty', 'Reviews', 'Storefront', 'Marketing'],
  team: [
    'Team',
    'Auth',
    'AuthSetup',
    'Ed25519SSO',
    'Backup',
    'Database',
    'SSO',
    'Security',
    'System',
    'HealthCheck',
  ],
};

export async function listAppLogsFiltered(
  db: PgQueryExecutor,
  options?: {
    level?: string;
    category?: string;
    query?: string;
    limit?: number;
  },
): Promise<AppLogEntry[]> {
  const clauses: string[] = [];
  const params: (string | number)[] = [];
  let idx = 1;

  const level = options?.level?.trim().toUpperCase();
  if (level && ['INFO', 'WARN', 'ERROR', 'AUDIT'].includes(level)) {
    clauses.push(`level = $${idx++}`);
    params.push(level);
  }

  const category = options?.category?.trim().toLowerCase();
  if (category && category !== 'all' && AUDIT_CATEGORY_SOURCES[category]) {
    const sources = AUDIT_CATEGORY_SOURCES[category];
    const placeholders = sources.map(() => `$${idx++}`).join(', ');
    clauses.push(`source IN (${placeholders})`);
    params.push(...sources);
  }

  const q = options?.query?.trim();
  if (q) {
    const pattern = `%${q.slice(0, 120)}%`;
    clauses.push(`(LOWER(message) LIKE LOWER($${idx++}) OR LOWER(source) LIKE LOWER($${idx++}))`);
    params.push(pattern, pattern);
  }

  const safeLimit = Math.max(1, Math.min(300, Math.round(options?.limit ?? 150)));
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const sql = `SELECT id, timestamp, level, source, message FROM app_logs ${where} ORDER BY created_at_ms DESC LIMIT $${idx++}`;
  params.push(safeLimit);

  const res = await db.query<Record<string, unknown>>(sql, params);
  return res.rows.map((r) => ({
    id: String(r.id),
    timestamp: String(r.timestamp),
    level: r.level as AppLogEntry['level'],
    source: String(r.source),
    message: String(r.message),
  }));
}

/**
 * Produces a consistent PostgreSQL logical snapshot (JSON) with SHA-256 integrity hash
 * across all 22 domain tables and applied schema_migrations without blocking order intake.
 */
export async function createLogicalPostgresBackup(
  db: PgDatabase,
): Promise<PostgresLogicalBackupResult> {
  const engineVersion = await db.getServerVersion();
  const snapshot = await db.transaction(async (tx) => {
    const migrations = await tx.query<Record<string, unknown>>(
      'SELECT version, name, checksum_sha256, applied_at FROM schema_migrations ORDER BY version ASC',
    );
    const tables: Record<string, Record<string, unknown>[]> = {};
    const tableCounts: Record<string, number> = {};

    for (const table of DOMAIN_TABLE_NAMES) {
      const res = await tx.query<Record<string, unknown>>(`SELECT * FROM ${table}`);
      tables[table] = res.rows;
      tableCounts[table] = res.rows.length;
    }

    return {
      migrations: migrations.rows,
      tables,
      tableCounts,
    };
  }, 'SERIALIZABLE');

  const tablesJson = JSON.stringify(snapshot.tables);
  const tablesSha256 = crypto.createHash('sha256').update(tablesJson, 'utf8').digest('hex');

  const envelope = {
    format: 'restavo-postgresql-snapshot-v1',
    createdAt: new Date().toISOString(),
    engineVersion,
    mode: db.mode,
    tablesSha256,
    migrations: snapshot.migrations,
    tableCounts: snapshot.tableCounts,
    tables: snapshot.tables,
  };

  const jsonBuffer = Buffer.from(JSON.stringify(envelope, null, 2), 'utf8');
  const sha256 = crypto.createHash('sha256').update(jsonBuffer).digest('hex');

  return {
    jsonBuffer,
    sha256,
    engineVersion,
    migrationsCount: snapshot.migrations.length,
    tableCounts: snapshot.tableCounts,
  };
}

export async function insertAppLog(
  db: PgQueryExecutor,
  level: AppLogEntry['level'],
  source: string,
  message: string,
): Promise<AppLogEntry> {
  const now = new Date();
  const timestamp = now.toTimeString().slice(0, 8);
  const id = `log-${crypto.randomUUID().slice(0, 8)}`;
  await db.query(
    'INSERT INTO app_logs (id, timestamp, level, source, message, created_at_ms) VALUES ($1,$2,$3,$4,$5,$6)',
    [id, timestamp, level, source, message, now.getTime()],
  );
  return { id, timestamp, level, source, message };
}

export async function isSsoJtiUsed(db: PgQueryExecutor, jti: string): Promise<boolean> {
  const row = await db.queryOne<{ jti: string }>(
    'SELECT jti FROM used_sso_jtis WHERE jti = $1',
    [jti],
  );
  return Boolean(row);
}

export async function markSsoJtiUsed(
  db: PgQueryExecutor,
  jti: string,
  expiresAtSec: number,
): Promise<void> {
  await db.query(
    'INSERT INTO used_sso_jtis (jti, expires_at_sec) VALUES ($1, $2) ON CONFLICT (jti) DO NOTHING',
    [jti, expiresAtSec],
  );
  const nowSec = Math.floor(Date.now() / 1000);
  await db.query('DELETE FROM used_sso_jtis WHERE expires_at_sec < $1', [nowSec - 300]);
}

export async function getPublicStorefrontSnapshot(db: PgQueryExecutor) {
  const [
    branchesRaw,
    categoriesRaw,
    products,
    modifierGroups,
    promotionsRaw,
    pagesRaw,
    storefrontConfigRaw,
    brand,
    bonusProgram,
  ] = await Promise.all([
    listBranches(db),
    listCategories(db),
    listProducts(db),
    listModifierGroups(db),
    listPromotions(db),
    listContentPages(db),
    getAppSetting<StorefrontConfig>(db, 'storefront_config', INITIAL_STOREFRONT_CONFIG),
    getAppSetting<BrandSettings>(db, 'brand_settings', INITIAL_BRAND_SETTINGS),
    getAppSetting<BonusProgramConfig>(db, 'bonus_program', INITIAL_BONUS_PROGRAM),
  ]);

  const branches = branchesRaw.map(({ telegramChatId: _ignored, ...safeBranch }) => safeBranch);
  const categories = categoriesRaw.filter((c) => c.visible);
  // ARC-066: Only published products are visible on the public storefront
  const visibleProducts = products.filter((p) => (p.lifecycleStatus ?? 'published') === 'published');
  const promotions = promotionsRaw.filter((p) => p.active);
  const pages = pagesRaw.filter((p) => p.status === 'published');
  const storefrontConfig = normalizeStorefrontConfig(storefrontConfigRaw);

  return {
    branches,
    categories,
    products: visibleProducts,
    modifierGroups,
    promotions,
    pages,
    storefrontConfig,
    brandSettings: {
      brandName: brand.brandName,
      orderPrefix: brand.orderPrefix,
      supportPhone: brand.supportPhone,
      supportEmail: brand.supportEmail,
      links: brand.links,
      maxDiscountCapPercent: brand.maxDiscountCapPercent,
    },
    bonusProgram: {
      enabled: bonusProgram.enabled,
      maxPayPercent: bonusProgram.maxPayPercent,
      welcomePoints: bonusProgram.welcomePoints,
      tiers: bonusProgram.tiers,
    },
  };
}

// ---------------- PAYMENTS PERSISTENCE ----------------

function mapPaymentRow(r: Record<string, unknown>): PaymentSessionInfo {
  return {
    id: String(r.id),
    orderId: String(r.order_id),
    orderNumber: String(r.order_number),
    provider: String(r.provider) as OnlinePaymentProvider,
    mode: String(r.mode) as 'live' | 'sandbox',
    status: String(r.status) as PaymentSessionInfo['status'],
    amount: Number(r.amount),
    currency: r.currency ? String(r.currency) : 'RUB',
    accountId: r.account_id ? String(r.account_id) : undefined,
    confirmationUrl: r.confirmation_url ? String(r.confirmation_url) : undefined,
    sandboxToken: r.sandbox_token ? String(r.sandbox_token) : undefined,
    qrPayload: r.qr_payload ? String(r.qr_payload) : undefined,
    externalPaymentId: r.external_payment_id ? String(r.external_payment_id) : undefined,
    refundId: r.refund_id ? String(r.refund_id) : undefined,
    refundedAmount: Number(r.refunded_amount ?? 0),
    providerStatus: r.provider_status ? String(r.provider_status) : undefined,
    lastError: r.last_error ? String(r.last_error) : undefined,
    reconciledAtMs: r.reconciled_at_ms != null ? Number(r.reconciled_at_ms) : undefined,
    createdAt: String(r.created_at),
  };
}

export async function insertPaymentRecord(
  db: PgQueryExecutor,
  input: {
    id?: string;
    orderId: string;
    orderNumber: string;
    provider: OnlinePaymentProvider;
    mode: 'live' | 'sandbox';
    accountId?: string;
    currency?: string;
    idempotencyKey?: string;
    externalPaymentId?: string;
    amount: number;
    status: PaymentSessionInfo['status'];
    providerStatus?: string;
    lastError?: string;
    confirmationUrl?: string;
    sandboxToken?: string;
    qrPayload?: string;
  },
): Promise<PaymentSessionInfo> {
  const id = input.id ?? `pay-${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date();
  const createdAt = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const nowMs = Date.now();

  await db.query(
    `INSERT INTO payments (
      id, order_id, order_number, provider, mode, account_id, currency, idempotency_key,
      external_payment_id, amount, status, provider_status, last_error,
      confirmation_url, sandbox_token, qr_payload, refund_id, refunded_amount,
      created_at, created_at_ms, updated_at_ms
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,NULL,0,$17,$18,$19)`,
    [
      id,
      input.orderId,
      input.orderNumber,
      input.provider,
      input.mode,
      input.accountId ?? null,
      input.currency ?? 'RUB',
      input.idempotencyKey ?? null,
      input.externalPaymentId ?? null,
      input.amount,
      input.status,
      input.providerStatus ?? '',
      (input.lastError ?? '').slice(0, 400),
      input.confirmationUrl ?? null,
      input.sandboxToken ?? null,
      input.qrPayload ?? null,
      createdAt,
      nowMs,
      nowMs,
    ],
  );

  return (await getPaymentById(db, id))!;
}

export async function listPayments(
  db: PgQueryExecutor,
  limit = 100,
): Promise<PaymentSessionInfo[]> {
  const safeLimit = Math.max(1, Math.min(500, Math.round(limit)));
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM payments ORDER BY created_at_ms DESC LIMIT $1',
    [safeLimit],
  );
  return res.rows.map(mapPaymentRow);
}

export async function listPendingOrUnknownPayments(
  db: PgQueryExecutor,
  limit = 50,
): Promise<PaymentSessionInfo[]> {
  const safeLimit = Math.max(1, Math.min(200, Math.round(limit)));
  const res = await db.query<Record<string, unknown>>(
    `SELECT * FROM payments
     WHERE mode = 'live'
       AND status IN ('pending', 'authorized', 'unknown')
       AND external_payment_id IS NOT NULL
     ORDER BY updated_at_ms ASC
     LIMIT $1`,
    [safeLimit],
  );
  return res.rows.map(mapPaymentRow);
}

export async function updatePaymentGatewayFields(
  db: PgQueryExecutor,
  paymentId: string,
  patch: {
    status?: PaymentSessionInfo['status'];
    externalPaymentId?: string;
    confirmationUrl?: string;
    providerStatus?: string;
    lastError?: string;
    reconciledAtMs?: number;
    refundedAmount?: number;
  },
): Promise<PaymentSessionInfo | null> {
  await db.query(
    `UPDATE payments
     SET status = COALESCE($1, status),
         external_payment_id = COALESCE($2, external_payment_id),
         confirmation_url = COALESCE($3, confirmation_url),
         provider_status = COALESCE($4, provider_status),
         last_error = COALESCE($5, last_error),
         reconciled_at_ms = COALESCE($6, reconciled_at_ms),
         refunded_amount = COALESCE($7, refunded_amount),
         updated_at_ms = $8
     WHERE id = $9`,
    [
      patch.status ?? null,
      patch.externalPaymentId ?? null,
      patch.confirmationUrl ?? null,
      patch.providerStatus ?? null,
      patch.lastError !== undefined ? patch.lastError.slice(0, 400) : null,
      patch.reconciledAtMs ?? null,
      patch.refundedAmount ?? null,
      Date.now(),
      paymentId,
    ],
  );
  return getPaymentById(db, paymentId);
}

export async function getPaymentById(
  db: PgQueryExecutor,
  id: string,
): Promise<PaymentSessionInfo | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM payments WHERE id = $1',
    [id],
  );
  return row ? mapPaymentRow(row) : null;
}

export async function getPaymentByExternalId(
  db: PgQueryExecutor,
  externalPaymentId: string,
): Promise<PaymentSessionInfo | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM payments WHERE external_payment_id = $1',
    [externalPaymentId],
  );
  return row ? mapPaymentRow(row) : null;
}

export async function getPaymentByOrderId(
  db: PgQueryExecutor,
  orderId: string,
): Promise<PaymentSessionInfo | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM payments WHERE order_id = $1 ORDER BY created_at_ms DESC LIMIT 1',
    [orderId],
  );
  return row ? mapPaymentRow(row) : null;
}

export async function updateOrderPaymentStatus(
  db: PgDatabase,
  orderId: string,
  nextPaymentStatus: PaymentStatus,
  actorName: string,
  note: string,
  paymentPatch?: {
    paymentId?: string;
    paymentRecordStatus?: PaymentSessionInfo['status'];
    refundId?: string;
    refundedAmount?: number;
    providerStatus?: string;
    lastError?: string;
    reconciledAtMs?: number;
    clearSandboxToken?: boolean;
  },
): Promise<Order | null> {
  const existing = await getOrderById(db, orderId);
  if (!existing) return null;

  const now = new Date();
  const at = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const nextSeq = existing.history.length;

  await db.transaction(async (tx) => {
    await tx.query(
      `UPDATE orders
       SET payment_status = $1,
           refunded_amount = COALESCE($2, refunded_amount),
           revision = revision + 1
       WHERE id = $3`,
      [nextPaymentStatus, paymentPatch?.refundedAmount ?? null, orderId],
    );

    if (nextPaymentStatus === 'paid') {
      await tx.query(
        `UPDATE checkout_holds SET status = 'captured', updated_at_ms = $1 WHERE order_id = $2 AND status = 'active'`,
        [Date.now(), orderId],
      );
    }

    if (paymentPatch?.paymentId) {
      await tx.query(
        `UPDATE payments
         SET status = COALESCE($1, status),
             refund_id = COALESCE($2, refund_id),
             refunded_amount = COALESCE($3, refunded_amount),
             provider_status = COALESCE($4, provider_status),
             last_error = COALESCE($5, last_error),
             reconciled_at_ms = COALESCE($6, reconciled_at_ms),
             sandbox_token = CASE WHEN $7 = TRUE THEN NULL ELSE sandbox_token END,
             updated_at_ms = $8
         WHERE id = $9`,
        [
          paymentPatch.paymentRecordStatus ?? null,
          paymentPatch.refundId ?? null,
          paymentPatch.refundedAmount ?? null,
          paymentPatch.providerStatus ?? null,
          paymentPatch.lastError !== undefined ? paymentPatch.lastError.slice(0, 400) : null,
          paymentPatch.reconciledAtMs ?? null,
          Boolean(paymentPatch.clearSandboxToken),
          Date.now(),
          paymentPatch.paymentId,
        ],
      );
    }

    await tx.query(
      'INSERT INTO order_status_events (id, order_id, status, at, actor_name, note, seq) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [
        `ev-${crypto.randomUUID().slice(0, 8)}`,
        orderId,
        existing.status,
        at,
        actorName,
        note,
        nextSeq,
      ],
    );
  });

  if (nextPaymentStatus === 'paid' && !existing.isTest) {
    if (existing.bonusSpent > 0) {
      await captureOrderBonusHold(db, orderId, actorName);
    }
    await db.query(
      "UPDATE promotion_redemptions SET status = 'redeemed', updated_at_ms = $1 WHERE order_id = $2 AND status = 'held'",
      [Date.now(), orderId],
    );
  }

  return getOrderById(db, orderId);
}

/**
 * ARC-109 + ARC-128: Proportional discount, spent-bonus restoration & earned-cashback reversal
 * routed through the immutable bonus ledger strictly AFTER a refund is confirmed.
 */
export async function applyProportionalRefundAdjustments(
  db: PgDatabase,
  order: Order,
  refundAmountRub: number,
  actorName: string,
  reason: string,
): Promise<{
  bonusRestored: number;
  cashbackReversed: number;
  discountAdjusted: number;
  customer: Customer | null;
}> {
  const ratio = order.total > 0 ? Math.min(1, Math.max(0, refundAmountRub / order.total)) : 1;
  const discountAdjusted = Math.round(order.discountAmount * ratio * 100) / 100;

  if (order.isTest) {
    return { bonusRestored: 0, cashbackReversed: 0, discountAdjusted, customer: null };
  }

  const customer = order.customerId
    ? await getCustomerById(db, order.customerId)
    : await findCustomerByPhoneDigits(db, order.customerPhone);
  if (!customer) {
    return { bonusRestored: 0, cashbackReversed: 0, discountAdjusted, customer: null };
  }

  const rawProgram = await getAppSetting<BonusProgramConfig>(
    db,
    'bonus_program',
    INITIAL_BONUS_PROGRAM,
  );
  const bonusProgram = normalizeBonusProgramConfig(rawProgram);

  let bonusRestored = 0;
  let cashbackReversed = 0;
  const opToken = `${Math.round(refundAmountRub)}:${Date.now()}:${crypto.randomUUID().slice(0, 6)}`;

  await db.transaction(async (tx) => {
    // 1. Proportional restoration of spent bonuses (capped by total bonusSpent)
    if (order.bonusSpent > 0) {
      const restoredLedger = await tx.queryOne<{ restored: string | number }>(
        `SELECT COALESCE(SUM(amount), 0) AS restored
         FROM bonus_ledger_entries
         WHERE order_id = $1 AND entry_type IN ('refund_restore', 'release') AND amount > 0`,
        [order.id],
      );
      const alreadyRestored = Number(restoredLedger?.restored ?? 0);
      const remainingSpent = Math.max(0, order.bonusSpent - alreadyRestored);
      const targetRestore = Math.min(remainingSpent, Math.round(order.bonusSpent * ratio));
      if (targetRestore > 0) {
        const res = await creditBonusLotTx(tx, {
          customerId: customer.id,
          amount: targetRestore,
          entryType: 'refund_restore',
          sourceType: 'order_refund_restore',
          sourceRef: order.id,
          orderId: order.id,
          orderNumber: order.orderNumber,
          idempotencyKey: `refund_restore:${order.id}:${opToken}`,
          reason: `Пропорциональный возврат бонусов (${refundAmountRub} ₽): ${reason}`,
          actorName,
          expiresAtMs: computeLotExpirationMs(bonusProgram),
          legacyTxType: 'refund',
        });
        if (res.created) bonusRestored = targetRestore;
      }
    }

    // 2. Proportional reversal of earned cashback (if order already accrued cashback)
    const earnedLedger = await tx.queryOne<{ earned: string | number }>(
      `SELECT COALESCE(SUM(amount), 0) AS earned
       FROM bonus_ledger_entries
       WHERE order_id = $1 AND entry_type = 'earn' AND amount > 0`,
      [order.id],
    );
    const earnedLegacy = await tx.queryOne<{ earned: string | number }>(
      `SELECT COALESCE(SUM(amount), 0) AS earned
       FROM bonus_transactions
       WHERE order_id = $1 AND type = 'accrual' AND amount > 0`,
      [order.id],
    );
    const totalEarned = Math.max(
      Number(earnedLedger?.earned ?? 0),
      Number(earnedLegacy?.earned ?? 0),
    );
    if (totalEarned > 0) {
      const reversedAgg = await tx.queryOne<{ reversed: string | number }>(
        `SELECT COALESCE(SUM(ABS(amount)), 0) AS reversed
         FROM bonus_ledger_entries
         WHERE order_id = $1 AND entry_type = 'cashback_reversal' AND amount < 0`,
        [order.id],
      );
      const alreadyReversed = Number(reversedAgg?.reversed ?? 0);
      const remainingCashback = Math.max(0, totalEarned - alreadyReversed);
      const targetReverse = Math.min(remainingCashback, Math.round(totalEarned * ratio));
      if (targetReverse > 0) {
        const debitRes = await debitBonusFromLotsTx(tx, {
          customerId: customer.id,
          amount: targetReverse,
          entryType: 'cashback_reversal',
          orderId: order.id,
          orderNumber: order.orderNumber,
          idempotencyKey: `cashback_reversal:${order.id}:${opToken}`,
          reason: `Сторнирование кэшбэка при возврате ${refundAmountRub} ₽: ${reason}`,
          actorName,
          legacyTxType: 'manual',
          clampToAvailable: bonusProgram.insufficientReversalPolicy !== 'allow_negative',
        });
        cashbackReversed = debitRes.deducted;
      }
    }
  });

  return {
    bonusRestored,
    cashbackReversed,
    discountAdjusted,
    customer: await getCustomerById(db, customer.id),
  };
}

// ---------------- TELEGRAM OUTBOX PERSISTENCE ----------------

function mapTelegramRow(r: Record<string, unknown>): TelegramNotificationRecord {
  return {
    id: String(r.id),
    orderId: r.order_id ? String(r.order_id) : undefined,
    orderNumber: r.order_number ? String(r.order_number) : undefined,
    branchId: String(r.branch_id),
    branchName: String(r.branch_name),
    chatId: String(r.chat_id),
    messageId: r.message_id ? String(r.message_id) : undefined,
    text: String(r.text),
    buttons: JSON.parse(String(r.buttons_json || '[]')) as TelegramInlineButton[],
    mode: String(r.mode) as 'live' | 'preview',
    deliveryStatus: String(r.delivery_status) as TelegramNotificationRecord['deliveryStatus'],
    errorText: r.error_text ? String(r.error_text) : undefined,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export async function insertTelegramNotification(
  db: PgQueryExecutor,
  input: {
    orderId?: string;
    orderNumber?: string;
    branchId: string;
    branchName: string;
    chatId: string;
    messageId?: string;
    text: string;
    buttons: TelegramInlineButton[];
    mode: 'live' | 'preview';
    deliveryStatus: TelegramNotificationRecord['deliveryStatus'];
    errorText?: string;
  },
): Promise<TelegramNotificationRecord> {
  const id = `tg-${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date();
  const stamp = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
  const nowMs = Date.now();

  await db.query(
    `INSERT INTO telegram_notifications (
      id, order_id, order_number, branch_id, branch_name, chat_id, message_id,
      text, buttons_json, mode, delivery_status, error_text, created_at, created_at_ms, updated_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    [
      id,
      input.orderId ?? null,
      input.orderNumber ?? null,
      input.branchId,
      input.branchName,
      input.chatId,
      input.messageId ?? null,
      input.text,
      JSON.stringify(input.buttons),
      input.mode,
      input.deliveryStatus,
      input.errorText ?? null,
      stamp,
      nowMs,
      stamp,
    ],
  );

  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM telegram_notifications WHERE id = $1',
    [id],
  );
  return mapTelegramRow(row!);
}

export async function getTelegramNotificationByOrderId(
  db: PgQueryExecutor,
  orderId: string,
): Promise<TelegramNotificationRecord | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM telegram_notifications WHERE order_id = $1 ORDER BY created_at_ms DESC LIMIT 1',
    [orderId],
  );
  return row ? mapTelegramRow(row) : null;
}

export async function updateTelegramNotification(
  db: PgQueryExecutor,
  id: string,
  patch: {
    text?: string;
    buttons?: TelegramInlineButton[];
    messageId?: string;
    deliveryStatus?: TelegramNotificationRecord['deliveryStatus'];
    errorText?: string | null;
  },
): Promise<TelegramNotificationRecord | null> {
  const existing = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM telegram_notifications WHERE id = $1',
    [id],
  );
  if (!existing) return null;

  const now = new Date();
  const updatedAt = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;

  await db.query(
    `UPDATE telegram_notifications
     SET text = $1, buttons_json = $2, message_id = $3, delivery_status = $4, error_text = $5, updated_at = $6
     WHERE id = $7`,
    [
      patch.text ?? String(existing.text),
      patch.buttons ? JSON.stringify(patch.buttons) : String(existing.buttons_json),
      patch.messageId !== undefined
        ? patch.messageId
        : existing.message_id
          ? String(existing.message_id)
          : null,
      patch.deliveryStatus ?? String(existing.delivery_status),
      patch.errorText !== undefined
        ? patch.errorText
        : existing.error_text
          ? String(existing.error_text)
          : null,
      updatedAt,
      id,
    ],
  );

  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM telegram_notifications WHERE id = $1',
    [id],
  );
  return row ? mapTelegramRow(row) : null;
}

export async function listTelegramNotifications(
  db: PgQueryExecutor,
  branchIds?: string[],
  limit = 40,
): Promise<TelegramNotificationRecord[]> {
  let rows: Record<string, unknown>[];
  if (branchIds && branchIds.length > 0) {
    const placeholders = branchIds.map((_, i) => `$${i + 1}`).join(', ');
    const res = await db.query<Record<string, unknown>>(
      `SELECT * FROM telegram_notifications WHERE branch_id IN (${placeholders}) ORDER BY created_at_ms DESC LIMIT $${branchIds.length + 1}`,
      [...branchIds, limit],
    );
    rows = res.rows;
  } else if (branchIds && branchIds.length === 0) {
    return [];
  } else {
    const res = await db.query<Record<string, unknown>>(
      'SELECT * FROM telegram_notifications ORDER BY created_at_ms DESC LIMIT $1',
      [limit],
    );
    rows = res.rows;
  }
  return rows.map(mapTelegramRow);
}

export async function getAdminBootstrapSnapshot(
  db: PgQueryExecutor,
  role: UserRole,
  branchIds: string[],
) {
  const allBranches = await listBranches(db);
  const visibleBranches =
    role === 'BRANCH_MANAGER'
      ? allBranches.filter((b) => branchIds.includes(b.id))
      : allBranches;
  const visibleOrders =
    role === 'BRANCH_MANAGER' ? await listOrders(db, branchIds) : await listOrders(db);
  const visibleTelegram =
    role === 'BRANCH_MANAGER'
      ? await listTelegramNotifications(db, branchIds, 30)
      : await listTelegramNotifications(db, undefined, 40);

  const [
    brandSettings,
    storefrontConfigRaw,
    bonusProgram,
    rfmThresholds,
    license,
    saSecrets,
    categories,
    products,
    modifierGroups,
    promotions,
    customers,
    campaigns,
    pages,
    team,
    appLogs,
  ] = await Promise.all([
    getAppSetting<BrandSettings>(db, 'brand_settings', INITIAL_BRAND_SETTINGS),
    getAppSetting<StorefrontConfig>(db, 'storefront_config', INITIAL_STOREFRONT_CONFIG),
    getAppSetting<BonusProgramConfig>(db, 'bonus_program', INITIAL_BONUS_PROGRAM),
    getAppSetting<RfmThresholds>(db, 'rfm_thresholds', INITIAL_RFM_THRESHOLDS),
    getAppSetting<LicenseState>(db, 'license_state', INITIAL_LICENSE),
    role === 'SUPER_ADMIN'
      ? getAppSetting<SuperAdminSecrets>(db, 'sa_secrets', INITIAL_SA_SECRETS)
      : Promise.resolve(null),
    listCategories(db),
    listProducts(db),
    listModifierGroups(db),
    role === 'BRANCH_MANAGER' ? Promise.resolve([]) : listPromotions(db),
    role === 'BRANCH_MANAGER' ? Promise.resolve([]) : listCustomers(db),
    role === 'BRANCH_MANAGER' ? Promise.resolve([]) : listCampaigns(db),
    role === 'BRANCH_MANAGER' ? Promise.resolve([]) : listContentPages(db),
    role === 'BRANCH_MANAGER' ? Promise.resolve([]) : listTeamMembers(db),
    role === 'SUPER_ADMIN' ? listAppLogs(db, 100) : Promise.resolve([]),
  ]);

  return {
    branches: visibleBranches,
    categories,
    products,
    modifierGroups,
    orders: visibleOrders,
    promotions,
    bonusProgram,
    rfmThresholds,
    customers,
    campaigns,
    pages,
    storefrontConfig: normalizeStorefrontConfig(storefrontConfigRaw),
    brandSettings,
    team,
    license,
    saSecrets,
    appLogs,
    telegramNotifications: visibleTelegram,
  };
}

export async function recordFunnelEvent(
  db: PgQueryExecutor,
  eventType: FunnelEventType,
  branchId?: string,
  productId?: string,
): Promise<void> {
  const id = `fn-${crypto.randomUUID().slice(0, 12)}`;
  await db.query(
    `INSERT INTO funnel_events (id, event_type, branch_id, product_id, created_at_ms)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, eventType, branchId ?? null, productId ?? null, Date.now()],
  );
}

export async function getFunnelCounts(
  db: PgQueryExecutor,
  branchIds?: string[],
): Promise<Record<FunnelEventType, number>> {
  const result: Record<FunnelEventType, number> = {
    visit: 0,
    view_product: 0,
    add_to_cart: 0,
    checkout_start: 0,
    order_paid: 0,
  };

  let rows: { event_type: string; cnt: string | number }[];
  if (branchIds && branchIds.length > 0) {
    const placeholders = branchIds.map((_, i) => `$${i + 1}`).join(', ');
    const res = await db.query<{ event_type: string; cnt: string | number }>(
      `SELECT event_type, COUNT(*) AS cnt FROM funnel_events
       WHERE branch_id IS NULL OR branch_id IN (${placeholders})
       GROUP BY event_type`,
      branchIds,
    );
    rows = res.rows;
  } else {
    const res = await db.query<{ event_type: string; cnt: string | number }>(
      'SELECT event_type, COUNT(*) AS cnt FROM funnel_events GROUP BY event_type',
    );
    rows = res.rows;
  }

  for (const row of rows) {
    if (row.event_type in result) {
      result[row.event_type as FunnelEventType] = Number(row.cnt) || 0;
    }
  }
  return result;
}

export async function listGuestReviews(
  db: PgQueryExecutor,
  options: { publishedOnly?: boolean; limit?: number } = {},
): Promise<GuestReview[]> {
  const { publishedOnly = false, limit = 50 } = options;
  const branches = await listBranches(db);
  const branchMap = new Map(branches.map((b) => [b.id, b.name]));

  const res = publishedOnly
    ? await db.query<Record<string, unknown>>(
        'SELECT * FROM guest_reviews WHERE published = TRUE ORDER BY created_at_ms DESC LIMIT $1',
        [limit],
      )
    : await db.query<Record<string, unknown>>(
        'SELECT * FROM guest_reviews ORDER BY created_at_ms DESC LIMIT $1',
        [limit],
      );

  return res.rows.map((r) => {
    const bId = String(r.branch_id);
    const replyText = r.reply_text ? String(r.reply_text) : '';
    return {
      id: String(r.id),
      orderId: r.order_id ? String(r.order_id) : undefined,
      orderNumber: r.order_number ? String(r.order_number) : undefined,
      branchId: bId,
      branchName: branchMap.get(bId) ?? 'Филиал',
      authorName: String(r.author_name),
      rating: Number(r.rating),
      comment: String(r.comment),
      published: toBool(r.published),
      createdAt: String(r.created_at),
      replyText: replyText || undefined,
      repliedBy: r.replied_by ? String(r.replied_by) : null,
      repliedAt: r.replied_at ? String(r.replied_at) : null,
    };
  });
}

export async function hasReviewForOrder(
  db: PgQueryExecutor,
  orderNumber: string,
): Promise<boolean> {
  const row = await db.queryOne<{ id: string }>(
    'SELECT id FROM guest_reviews WHERE UPPER(order_number) = UPPER($1) LIMIT 1',
    [orderNumber],
  );
  return Boolean(row);
}

export async function insertGuestReview(
  db: PgQueryExecutor,
  input: {
    orderId?: string;
    orderNumber?: string;
    branchId: string;
    authorName: string;
    rating: number;
    comment: string;
  },
): Promise<GuestReview> {
  const id = `rev-${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date();
  const createdAt = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}`;
  const clampedRating = Math.max(1, Math.min(5, Math.round(input.rating)));

  await db.query(
    `INSERT INTO guest_reviews (id, order_id, order_number, branch_id, author_name, rating, comment, published, created_at, created_at_ms)
     VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE,$8,$9)`,
    [
      id,
      input.orderId ?? null,
      input.orderNumber ?? null,
      input.branchId,
      input.authorName,
      clampedRating,
      input.comment,
      createdAt,
      Date.now(),
    ],
  );

  const branches = await listBranches(db);
  const branchName = branches.find((b) => b.id === input.branchId)?.name ?? 'Филиал';
  return {
    id,
    orderId: input.orderId,
    orderNumber: input.orderNumber,
    branchId: input.branchId,
    branchName,
    authorName: input.authorName,
    rating: clampedRating,
    comment: input.comment,
    published: true,
    createdAt,
    replyText: undefined,
    repliedBy: null,
    repliedAt: null,
  };
}

export async function setGuestReviewPublished(
  db: PgQueryExecutor,
  reviewId: string,
  published: boolean,
): Promise<GuestReview | null> {
  const res = await db.query('UPDATE guest_reviews SET published = $1 WHERE id = $2', [
    published,
    reviewId,
  ]);
  if (res.rowCount === 0) return null;
  const all = await listGuestReviews(db, { publishedOnly: false, limit: 100 });
  return all.find((r) => r.id === reviewId) ?? null;
}

export async function getDatabaseHealthSummary(db: PgDatabase) {
  const [
    engineVersion,
    migrations,
    branchesRow,
    productsRow,
    ordersRow,
    usersRow,
    paymentsRow,
    telegramRow,
    bonusTxRow,
    reviewsRow,
  ] = await Promise.all([
    db.getServerVersion(),
    listAppliedMigrations(db),
    db.queryOne<{ c: string | number }>('SELECT COUNT(*) AS c FROM branches'),
    db.queryOne<{ c: string | number }>('SELECT COUNT(*) AS c FROM products'),
    db.queryOne<{ c: string | number }>('SELECT COUNT(*) AS c FROM orders'),
    db.queryOne<{ c: string | number }>('SELECT COUNT(*) AS c FROM users'),
    db.queryOne<{ c: string | number }>('SELECT COUNT(*) AS c FROM payments'),
    db.queryOne<{ c: string | number }>('SELECT COUNT(*) AS c FROM telegram_notifications'),
    db.queryOne<{ c: string | number }>('SELECT COUNT(*) AS c FROM bonus_transactions'),
    db.queryOne<{ c: string | number }>('SELECT COUNT(*) AS c FROM guest_reviews'),
  ]);

  const pool = db.getPoolStats();
  return {
    engine: engineVersion,
    mode: db.mode,
    status: 'connected',
    appliedMigrations: migrations.length,
    pool,
    tables: {
      branches: Number(branchesRow?.c ?? 0),
      products: Number(productsRow?.c ?? 0),
      orders: Number(ordersRow?.c ?? 0),
      users: Number(usersRow?.c ?? 0),
      payments: Number(paymentsRow?.c ?? 0),
      telegramNotifications: Number(telegramRow?.c ?? 0),
      bonusTransactions: Number(bonusTxRow?.c ?? 0),
      guestReviews: Number(reviewsRow?.c ?? 0),
    },
  };
}
