import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { DatabaseSync } from 'node:sqlite';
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
  StorefrontPreset,
  SuperAdminSecrets,
  TeamMember,
  TelegramInlineButton,
  TelegramNotificationRecord,
  UserRole,
} from '../types/domain.ts';
import { classifyRfmSegment } from '../utils/commerceEngine.ts';
import { computeOrderCashback, formatRussianPhone, normalizePhoneDigits } from './loyalty.ts';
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
  INITIAL_STOREFRONT_PRESETS,
} from '../data/seedData.ts';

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
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
let dbInstance: DatabaseSync | null = null;

function ensureDataDir(filePath: string): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function getDb(customDbPath?: string): DatabaseSync {
  if (dbInstance && !customDbPath) {
    return dbInstance;
  }

  const envDbPath = process.env.RESTAVO_DB_PATH?.trim();
  const effectiveCustomPath = customDbPath || envDbPath;

  const resolvedPath = effectiveCustomPath
    ? path.resolve(effectiveCustomPath)
    : path.resolve(DATA_DIR, 'restavo.db');

  if (!effectiveCustomPath && !resolvedPath.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Недопустимый путь к базе данных.');
  }

  ensureDataDir(resolvedPath);
  const db = new DatabaseSync(resolvedPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  seedIfEmpty(db);

  if (!customDbPath) {
    dbInstance = db;
  }
  return db;
}

export function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL,
      branch_ids_json TEXT NOT NULL DEFAULT '[]',
      active INTEGER NOT NULL DEFAULT 1,
      last_active_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS integrations_config (
      provider TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 1,
      public_config_json TEXT NOT NULL DEFAULT '{}',
      secrets_enc_json TEXT NOT NULL DEFAULT '{}',
      last_tested_at TEXT,
      last_test_ok INTEGER,
      last_test_message TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS branches (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      address TEXT NOT NULL,
      phone TEXT NOT NULL,
      timezone TEXT NOT NULL,
      status TEXT NOT NULL,
      schedule_summary TEXT NOT NULL,
      delivery_enabled INTEGER NOT NULL DEFAULT 1,
      pickup_enabled INTEGER NOT NULL DEFAULT 1,
      preorder_enabled INTEGER NOT NULL DEFAULT 1,
      prep_minutes INTEGER NOT NULL DEFAULT 25,
      payment_cash INTEGER NOT NULL DEFAULT 1,
      payment_terminal INTEGER NOT NULL DEFAULT 1,
      payment_transfer INTEGER NOT NULL DEFAULT 0,
      telegram_chat_id TEXT NOT NULL DEFAULT '',
      zones_json TEXT NOT NULL DEFAULT '[]',
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      visible INTEGER NOT NULL DEFAULT 1,
      cover_image TEXT,
      schedule_json TEXT NOT NULL,
      group_modifier_ids_json TEXT NOT NULL DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS modifier_groups (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      min_select INTEGER NOT NULL DEFAULT 0,
      max_select INTEGER NOT NULL DEFAULT 1,
      is_template INTEGER NOT NULL DEFAULT 0,
      template_category TEXT,
      options_json TEXT NOT NULL DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      category_id TEXT NOT NULL,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      short_description TEXT NOT NULL DEFAULT '',
      full_description TEXT NOT NULL DEFAULT '',
      ingredients TEXT NOT NULL DEFAULT '',
      allergens_json TEXT NOT NULL DEFAULT '[]',
      image TEXT,
      accent_gradient TEXT,
      price INTEGER NOT NULL,
      old_price INTEGER,
      weight_grams INTEGER NOT NULL DEFAULT 0,
      pieces_count INTEGER,
      kcal INTEGER NOT NULL DEFAULT 0,
      protein INTEGER NOT NULL DEFAULT 0,
      fat INTEGER NOT NULL DEFAULT 0,
      carbs INTEGER NOT NULL DEFAULT 0,
      badges_json TEXT NOT NULL DEFAULT '[]',
      in_stock INTEGER NOT NULL DEFAULT 1,
      modifier_group_ids_json TEXT NOT NULL DEFAULT '[]',
      upsell_product_ids_json TEXT NOT NULL DEFAULT '[]',
      branch_overrides_json TEXT NOT NULL DEFAULT '[]',
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      order_number TEXT NOT NULL UNIQUE,
      branch_id TEXT NOT NULL,
      customer_id TEXT,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      fulfillment TEXT NOT NULL,
      address TEXT,
      comment TEXT,
      preorder_slot TEXT,
      status TEXT NOT NULL,
      payment_method TEXT NOT NULL,
      payment_status TEXT NOT NULL,
      items_json TEXT NOT NULL,
      subtotal INTEGER NOT NULL,
      discount_amount INTEGER NOT NULL DEFAULT 0,
      bonus_spent INTEGER NOT NULL DEFAULT 0,
      delivery_fee INTEGER NOT NULL DEFAULT 0,
      total INTEGER NOT NULL,
      applied_promo_title TEXT,
      created_at TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL,
      sla_minutes INTEGER NOT NULL DEFAULT 1,
      cancel_reason TEXT,
      FOREIGN KEY (branch_id) REFERENCES branches(id)
    );

    CREATE TABLE IF NOT EXISTS order_status_events (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      status TEXT NOT NULL,
      at TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      note TEXT,
      seq INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      birthday TEXT,
      saved_addresses_json TEXT NOT NULL DEFAULT '[]',
      orders_count INTEGER NOT NULL DEFAULT 0,
      total_spent INTEGER NOT NULL DEFAULT 0,
      avg_check INTEGER NOT NULL DEFAULT 0,
      bonus_balance INTEGER NOT NULL DEFAULT 0,
      days_since_last_order INTEGER NOT NULL DEFAULT 0,
      favorite_dish TEXT NOT NULL DEFAULT '',
      operator_note TEXT NOT NULL DEFAULT '',
      telegram_connected INTEGER NOT NULL DEFAULT 0,
      segment TEXT NOT NULL DEFAULT 'new'
    );

    CREATE TABLE IF NOT EXISTS promotions (
      id TEXT PRIMARY KEY,
      data_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY,
      data_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS content_pages (
      id TEXT PRIMARY KEY,
      sort_order INTEGER NOT NULL DEFAULT 0,
      data_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_logs (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      level TEXT NOT NULL,
      source TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS used_sso_jtis (
      jti TEXT PRIMARY KEY,
      expires_at_sec INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      order_number TEXT NOT NULL,
      provider TEXT NOT NULL,
      mode TEXT NOT NULL,
      external_payment_id TEXT,
      amount INTEGER NOT NULL,
      status TEXT NOT NULL,
      confirmation_url TEXT,
      sandbox_token TEXT,
      qr_payload TEXT,
      refund_id TEXT,
      created_at TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS telegram_notifications (
      id TEXT PRIMARY KEY,
      order_id TEXT,
      order_number TEXT,
      branch_id TEXT NOT NULL,
      branch_name TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      message_id TEXT,
      text TEXT NOT NULL,
      buttons_json TEXT NOT NULL DEFAULT '[]',
      mode TEXT NOT NULL,
      delivery_status TEXT NOT NULL,
      error_text TEXT,
      created_at TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bonus_transactions (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      order_id TEXT,
      order_number TEXT,
      type TEXT NOT NULL,
      amount INTEGER NOT NULL,
      balance_after INTEGER NOT NULL,
      reason TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL,
      FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS funnel_events (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      branch_id TEXT,
      product_id TEXT,
      created_at_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guest_reviews (
      id TEXT PRIMARY KEY,
      order_id TEXT,
      order_number TEXT,
      branch_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      rating INTEGER NOT NULL,
      comment TEXT NOT NULL,
      published INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS custom_svg_icons (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      adapt_color INTEGER NOT NULL DEFAULT 1,
      svg_data_json TEXT NOT NULL,
      raw_sanitized_svg TEXT NOT NULL,
      byte_size INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS icon_revisions (
      id TEXT PRIMARY KEY,
      version INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      actor_name TEXT NOT NULL DEFAULT 'Система',
      config_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_orders_branch_status ON orders(branch_id, status);
    CREATE INDEX IF NOT EXISTS idx_orders_created_ms ON orders(created_at_ms DESC);
    CREATE INDEX IF NOT EXISTS idx_order_events_order ON order_status_events(order_id, seq);
    CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
    CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id);
    CREATE INDEX IF NOT EXISTS idx_payments_external ON payments(external_payment_id);
    CREATE INDEX IF NOT EXISTS idx_tg_branch_ms ON telegram_notifications(branch_id, created_at_ms DESC);
    CREATE INDEX IF NOT EXISTS idx_tg_order ON telegram_notifications(order_id);
    CREATE INDEX IF NOT EXISTS idx_bonus_tx_customer ON bonus_transactions(customer_id, created_at_ms DESC);
    CREATE INDEX IF NOT EXISTS idx_bonus_tx_order_type ON bonus_transactions(order_id, type);
    CREATE INDEX IF NOT EXISTS idx_funnel_type_ms ON funnel_events(event_type, created_at_ms DESC);
    CREATE INDEX IF NOT EXISTS idx_reviews_pub_ms ON guest_reviews(published, created_at_ms DESC);
    CREATE INDEX IF NOT EXISTS idx_icon_revisions_ver ON icon_revisions(version DESC);
  `);

  // Idempotent migration for Step 4 branch schedule & pre-order columns on existing SQLite DBs
  const branchCols = (db.prepare('PRAGMA table_info(branches)').all() as { name: string }[]).map((c) => c.name);
  if (!branchCols.includes('open_time')) {
    db.exec('ALTER TABLE branches ADD COLUMN open_time TEXT');
  }
  if (!branchCols.includes('close_time')) {
    db.exec('ALTER TABLE branches ADD COLUMN close_time TEXT');
  }
  if (!branchCols.includes('preorder_days_ahead')) {
    db.exec('ALTER TABLE branches ADD COLUMN preorder_days_ahead INTEGER NOT NULL DEFAULT 2');
  }
  if (!branchCols.includes('slot_interval_minutes')) {
    db.exec('ALTER TABLE branches ADD COLUMN slot_interval_minutes INTEGER NOT NULL DEFAULT 30');
  }
  if (!branchCols.includes('lat')) {
    db.exec('ALTER TABLE branches ADD COLUMN lat REAL');
  }
  if (!branchCols.includes('lon')) {
    db.exec('ALTER TABLE branches ADD COLUMN lon REAL');
  }

  // Idempotently seed 3 initial verified guest reviews on existing & fresh DBs (only if empty)
  const reviewCnt = (db.prepare('SELECT COUNT(*) as c FROM guest_reviews').get() as { c: number }).c;
  if (reviewCnt === 0) {
    const nowMs = Date.now();
    const seedReviews = [
      {
        id: 'rev-seed-1',
        orderNumber: 'KR-1041',
        branchId: 'br-nevsky',
        authorName: 'Алина К.',
        rating: 5,
        comment: 'Филадельфия с толстым срезом охлаждённого лосося — просто эталон. Привезли за 28 минут, тёплый рис и идеальный имбирь.',
        createdAt: '01.12.2026',
        createdAtMs: nowMs - 86400_000 * 2,
      },
      {
        id: 'rev-seed-2',
        orderNumber: 'KR-1043',
        branchId: 'br-petrograd',
        authorName: 'Михаил В.',
        rating: 5,
        comment: 'Заказывали Сет Токио Премиум на предзаказ к 19:30 — курьер приехал минута в минуту. Списали 300 приветственных бонусов!',
        createdAt: '02.12.2026',
        createdAtMs: nowMs - 86400_000,
      },
      {
        id: 'rev-seed-3',
        orderNumber: 'KR-1045',
        branchId: 'br-vasilyevsky',
        authorName: 'Екатерина С.',
        rating: 5,
        comment: 'Том Ям приехал обжигающе горячим в герметичном термоконтейнере, креветки крупные. Очень удобно, что сразу видно зону доставки.',
        createdAt: '02.12.2026',
        createdAtMs: nowMs - 3600_000 * 4,
      },
    ];
    const stmt = db.prepare(
      `INSERT INTO guest_reviews (id, order_id, order_number, branch_id, author_name, rating, comment, published, created_at, created_at_ms)
       VALUES (?, NULL, ?, ?, ?, ?, ?, 1, ?, ?)`,
    );
    for (const r of seedReviews) {
      stmt.run(r.id, r.orderNumber, r.branchId, r.authorName, r.rating, r.comment, r.createdAt, r.createdAtMs);
    }
  }
}

function seedIfEmpty(db: DatabaseSync): void {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM branches').get() as { cnt: number };
  if (row && row.cnt > 0) return;

  const nowIso = new Date().toISOString();
  db.exec('BEGIN');
  try {
    replaceBranches(db, INITIAL_BRANCHES);
    replaceCategories(db, INITIAL_CATEGORIES);
    replaceModifierGroups(db, INITIAL_MODIFIER_GROUPS);
    replaceProducts(db, INITIAL_PRODUCTS);
    replaceCustomers(db, INITIAL_CUSTOMERS);
    replacePromotions(db, INITIAL_PROMOTIONS);
    replaceCampaigns(db, INITIAL_CAMPAIGNS);
    replaceContentPages(db, INITIAL_PAGES);

    const insertOrder = db.prepare(`
      INSERT INTO orders (
        id, order_number, branch_id, customer_id, customer_name, customer_phone,
        fulfillment, address, comment, preorder_slot, status, payment_method,
        payment_status, items_json, subtotal, discount_amount, bonus_spent,
        delivery_fee, total, applied_promo_title, created_at, created_at_ms, sla_minutes, cancel_reason
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertEvent = db.prepare(`
      INSERT INTO order_status_events (id, order_id, status, at, actor_name, note, seq)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const baseMs = Date.now();
    INITIAL_ORDERS.forEach((o, idx) => {
      insertOrder.run(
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
        baseMs - idx * 60000,
        o.slaMinutes,
        o.cancelReason ?? null,
      );
      o.history.forEach((ev, seq) => {
        insertEvent.run(ev.id, o.id, ev.status, ev.at, ev.actorName, ev.note ?? null, seq);
      });
    });

    setAppSetting(db, 'brand_settings', INITIAL_BRAND_SETTINGS);
    setAppSetting(db, 'storefront_config', INITIAL_STOREFRONT_CONFIG);
    setAppSetting(db, 'storefront_presets', INITIAL_STOREFRONT_PRESETS);
    setAppSetting(db, 'bonus_program', INITIAL_BONUS_PROGRAM);
    setAppSetting(db, 'rfm_thresholds', INITIAL_RFM_THRESHOLDS);
    setAppSetting(db, 'license_state', INITIAL_LICENSE);
    setAppSetting(db, 'sa_secrets', INITIAL_SA_SECRETS);
    setAppSetting(db, 'order_seq', { lastNumber: 1048 });

    const insertLog = db.prepare(
      'INSERT INTO app_logs (id, timestamp, level, source, message, created_at_ms) VALUES (?, ?, ?, ?, ?, ?)',
    );
    INITIAL_APP_LOGS.forEach((l, idx) => {
      insertLog.run(l.id, l.timestamp, l.level, l.source, l.message, baseMs - idx * 1000);
    });
    insertLog.run(
      `log-seed-${crypto.randomUUID().slice(0, 8)}`,
      nowIso.slice(11, 19),
      'INFO',
      'Database',
      'Инициализирована база данных SQLite и загружен каталог Kuro & Rice',
      baseMs + 100,
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw new Error('Ошибка первичного заполнения базы данных.', { cause: err });
  }
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function getAppSetting<T>(db: DatabaseSync, key: string, fallback: T): T {
  const row = db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(key) as
    | { value_json: string }
    | undefined;
  return row ? parseJson<T>(row.value_json, fallback) : fallback;
}

export function setAppSetting<T>(db: DatabaseSync, key: string, value: T): void {
  db.prepare(
    `INSERT INTO app_settings (key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
  ).run(key, JSON.stringify(value), new Date().toISOString());
}

// ---------------- USERS ----------------

export function countSuperAdmins(db: DatabaseSync): number {
  const row = db
    .prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'SUPER_ADMIN' AND active = 1")
    .get() as { cnt: number };
  return row?.cnt ?? 0;
}

export function getUserByEmail(db: DatabaseSync, email: string): DbUserRecord | null {
  const row = db
    .prepare('SELECT * FROM users WHERE lower(email) = lower(?)')
    .get(email.trim()) as Record<string, unknown> | undefined;
  return row ? mapUserRow(row) : null;
}

export function getUserById(db: DatabaseSync, id: string): DbUserRecord | null {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapUserRow(row) : null;
}

export function listTeamMembers(db: DatabaseSync): TeamMember[] {
  const rows = db.prepare('SELECT * FROM users ORDER BY created_at ASC').all() as Record<
    string,
    unknown
  >[];
  return rows.map((r) => {
    const u = mapUserRow(r);
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      branchIds: u.branchIds,
      active: u.active,
      lastActiveAt: u.lastActiveAt,
    };
  });
}

export function createUserRecord(
  db: DatabaseSync,
  input: {
    id?: string;
    email: string;
    name: string;
    passwordHash: string;
    role: UserRole;
    branchIds: string[];
    active?: boolean;
  },
): DbUserRecord {
  const nowIso = new Date().toISOString();
  const id = input.id ?? `usr-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO users (id, email, name, password_hash, role, branch_ids_json, active, last_active_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.email.trim().toLowerCase(),
    input.name.trim(),
    input.passwordHash,
    input.role,
    JSON.stringify(input.branchIds),
    input.active === false ? 0 : 1,
    'Только что',
    nowIso,
  );
  return getUserById(db, id)!;
}

export function updateUserRecord(
  db: DatabaseSync,
  id: string,
  patch: Partial<{ name: string; role: UserRole; branchIds: string[]; active: boolean; lastActiveAt: string }>,
): DbUserRecord | null {
  const existing = getUserById(db, id);
  if (!existing) return null;
  db.prepare(
    `UPDATE users
     SET name = ?, role = ?, branch_ids_json = ?, active = ?, last_active_at = ?
     WHERE id = ?`,
  ).run(
    patch.name ?? existing.name,
    patch.role ?? existing.role,
    JSON.stringify(patch.branchIds ?? existing.branchIds),
    (patch.active ?? existing.active) ? 1 : 0,
    patch.lastActiveAt ?? existing.lastActiveAt,
    id,
  );
  return getUserById(db, id);
}

function mapUserRow(row: Record<string, unknown>): DbUserRecord {
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    passwordHash: String(row.password_hash),
    role: row.role as UserRole,
    branchIds: parseJson<string[]>(row.branch_ids_json, []),
    active: Number(row.active) === 1,
    lastActiveAt: String(row.last_active_at),
    createdAt: String(row.created_at),
  };
}

// ---------------- BRANCHES ----------------

const SEED_ZONE_KEYWORDS = new Map<string, string[]>();
const SEED_ZONE_GEOPOINTS = new Map<string, [number, number][]>();
const SEED_BRANCH_META = new Map<string, { openTime?: string; closeTime?: string; lat?: number; lon?: number }>();
for (const sb of INITIAL_BRANCHES) {
  SEED_BRANCH_META.set(sb.id, { openTime: sb.openTime, closeTime: sb.closeTime, lat: sb.lat, lon: sb.lon });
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
    wheelPickerSoundEnabled: raw.wheelPickerSoundEnabled !== false,
    promosPageConfig: {
      ...DEFAULT_PROMOS_PAGE_CONFIG,
      ...(raw.promosPageConfig ?? {}),
    },
  };
}

export function listBranches(db: DatabaseSync): Branch[] {
  const rows = db.prepare('SELECT * FROM branches ORDER BY sort_order ASC, id ASC').all() as Record<
    string,
    unknown
  >[];
  return rows.map((r) => {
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
      deliveryEnabled: Number(r.delivery_enabled) === 1,
      pickupEnabled: Number(r.pickup_enabled) === 1,
      preorderEnabled: Number(r.preorder_enabled) === 1,
      prepMinutes: Number(r.prep_minutes),
      paymentCash: Number(r.payment_cash) === 1,
      paymentTerminal: Number(r.payment_terminal) === 1,
      paymentTransfer: Number(r.payment_transfer) === 1,
      telegramChatId: String(r.telegram_chat_id),
      zones: enrichedZones,
    };
  });
}

export function replaceBranches(db: DatabaseSync, items: Branch[]): void {
  const upsert = db.prepare(`
    INSERT INTO branches (
      id, name, city, address, lat, lon, phone, timezone, status, schedule_summary,
      open_time, close_time, preorder_days_ahead, slot_interval_minutes,
      delivery_enabled, pickup_enabled, preorder_enabled, prep_minutes,
      payment_cash, payment_terminal, payment_transfer, telegram_chat_id, zones_json, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      city = excluded.city,
      address = excluded.address,
      lat = excluded.lat,
      lon = excluded.lon,
      phone = excluded.phone,
      timezone = excluded.timezone,
      status = excluded.status,
      schedule_summary = excluded.schedule_summary,
      open_time = excluded.open_time,
      close_time = excluded.close_time,
      preorder_days_ahead = excluded.preorder_days_ahead,
      slot_interval_minutes = excluded.slot_interval_minutes,
      delivery_enabled = excluded.delivery_enabled,
      pickup_enabled = excluded.pickup_enabled,
      preorder_enabled = excluded.preorder_enabled,
      prep_minutes = excluded.prep_minutes,
      payment_cash = excluded.payment_cash,
      payment_terminal = excluded.payment_terminal,
      payment_transfer = excluded.payment_transfer,
      telegram_chat_id = excluded.telegram_chat_id,
      zones_json = excluded.zones_json,
      sort_order = excluded.sort_order
  `);
  items.forEach((b, idx) => {
    upsert.run(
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
      b.deliveryEnabled ? 1 : 0,
      b.pickupEnabled ? 1 : 0,
      b.preorderEnabled ? 1 : 0,
      b.prepMinutes,
      b.paymentCash ? 1 : 0,
      b.paymentTerminal ? 1 : 0,
      b.paymentTransfer ? 1 : 0,
      b.telegramChatId,
      JSON.stringify(b.zones),
      idx,
    );
  });
}

// ---------------- CATEGORIES ----------------

export function listCategories(db: DatabaseSync): Category[] {
  const rows = db.prepare('SELECT * FROM categories ORDER BY sort_order ASC').all() as Record<
    string,
    unknown
  >[];
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    slug: String(r.slug),
    description: String(r.description),
    sortOrder: Number(r.sort_order),
    visible: Number(r.visible) === 1,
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

export function replaceCategories(db: DatabaseSync, items: Category[]): void {
  const upsert = db.prepare(`
    INSERT INTO categories (id, name, slug, description, sort_order, visible, cover_image, schedule_json, group_modifier_ids_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      slug = excluded.slug,
      description = excluded.description,
      sort_order = excluded.sort_order,
      visible = excluded.visible,
      cover_image = excluded.cover_image,
      schedule_json = excluded.schedule_json,
      group_modifier_ids_json = excluded.group_modifier_ids_json
  `);
  items.forEach((c) => {
    upsert.run(
      c.id,
      c.name,
      c.slug,
      c.description,
      c.sortOrder,
      c.visible ? 1 : 0,
      c.coverImage ?? null,
      JSON.stringify(c.schedule),
      JSON.stringify(c.groupModifierIds),
    );
  });
}

// ---------------- MODIFIERS ----------------

export function listModifierGroups(db: DatabaseSync): ModifierGroup[] {
  const rows = db.prepare('SELECT * FROM modifier_groups').all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    type: r.type as ModifierGroup['type'],
    minSelect: Number(r.min_select),
    maxSelect: Number(r.max_select),
    isTemplate: Number(r.is_template) === 1,
    templateCategory: (r.template_category as ModifierGroup['templateCategory']) ?? undefined,
    options: parseJson(r.options_json, []),
  }));
}

export function replaceModifierGroups(db: DatabaseSync, items: ModifierGroup[]): void {
  const keepIds = new Set(items.map((g) => g.id));
  const existing = db.prepare('SELECT id FROM modifier_groups').all() as { id: string }[];
  const del = db.prepare('DELETE FROM modifier_groups WHERE id = ?');
  for (const row of existing) {
    if (!keepIds.has(row.id)) del.run(row.id);
  }

  const upsert = db.prepare(`
    INSERT INTO modifier_groups (id, name, type, min_select, max_select, is_template, template_category, options_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      type = excluded.type,
      min_select = excluded.min_select,
      max_select = excluded.max_select,
      is_template = excluded.is_template,
      template_category = excluded.template_category,
      options_json = excluded.options_json
  `);
  items.forEach((g) => {
    upsert.run(
      g.id,
      g.name,
      g.type,
      g.minSelect,
      g.maxSelect,
      g.isTemplate ? 1 : 0,
      g.templateCategory ?? null,
      JSON.stringify(g.options),
    );
  });
}

// ---------------- PRODUCTS ----------------

export function listProducts(db: DatabaseSync): Product[] {
  const rows = db.prepare('SELECT * FROM products').all() as Record<string, unknown>[];
  return rows.map((r) => ({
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
    inStock: Number(r.in_stock) === 1,
    modifierGroupIds: parseJson(r.modifier_group_ids_json, []),
    upsellProductIds: parseJson(r.upsell_product_ids_json, []),
    branchOverrides: parseJson(r.branch_overrides_json, []),
  }));
}

export function replaceProducts(db: DatabaseSync, items: Product[]): void {
  const keepIds = new Set(items.map((p) => p.id));
  const existing = db.prepare('SELECT id FROM products').all() as { id: string }[];
  const del = db.prepare('DELETE FROM products WHERE id = ?');
  for (const row of existing) {
    if (!keepIds.has(row.id)) del.run(row.id);
  }

  const upsert = db.prepare(`
    INSERT INTO products (
      id, category_id, name, slug, short_description, full_description, ingredients,
      allergens_json, image, accent_gradient, price, old_price, weight_grams,
      pieces_count, kcal, protein, fat, carbs, badges_json, in_stock,
      modifier_group_ids_json, upsell_product_ids_json, branch_overrides_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      category_id = excluded.category_id,
      name = excluded.name,
      slug = excluded.slug,
      short_description = excluded.short_description,
      full_description = excluded.full_description,
      ingredients = excluded.ingredients,
      allergens_json = excluded.allergens_json,
      image = excluded.image,
      accent_gradient = excluded.accent_gradient,
      price = excluded.price,
      old_price = excluded.old_price,
      weight_grams = excluded.weight_grams,
      pieces_count = excluded.pieces_count,
      kcal = excluded.kcal,
      protein = excluded.protein,
      fat = excluded.fat,
      carbs = excluded.carbs,
      badges_json = excluded.badges_json,
      in_stock = excluded.in_stock,
      modifier_group_ids_json = excluded.modifier_group_ids_json,
      upsell_product_ids_json = excluded.upsell_product_ids_json,
      branch_overrides_json = excluded.branch_overrides_json
  `);
  items.forEach((p) => {
    upsert.run(
      p.id,
      p.categoryId,
      p.name,
      p.slug,
      p.shortDescription,
      p.fullDescription,
      p.ingredients,
      JSON.stringify(p.allergens),
      p.image ?? null,
      p.accentGradient ?? null,
      p.price,
      p.oldPrice ?? null,
      p.weightGrams,
      p.piecesCount ?? null,
      p.kcal,
      p.protein,
      p.fat,
      p.carbs,
      JSON.stringify(p.badges),
      p.inStock ? 1 : 0,
      JSON.stringify(p.modifierGroupIds),
      JSON.stringify(p.upsellProductIds),
      JSON.stringify(p.branchOverrides),
    );
  });
}

// ---------------- ORDERS & EVENTS ----------------

function hydrateOrderRow(db: DatabaseSync, r: Record<string, unknown>): Order {
  const events = db
    .prepare('SELECT id, status, at, actor_name, note FROM order_status_events WHERE order_id = ? ORDER BY seq ASC')
    .all(String(r.id)) as Record<string, unknown>[];

  const history: OrderStatusEvent[] = events.map((ev) => ({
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
  };
}

export function listOrders(db: DatabaseSync, allowedBranchIds?: string[]): Order[] {
  let rows: Record<string, unknown>[];
  if (allowedBranchIds && allowedBranchIds.length > 0) {
    const placeholders = allowedBranchIds.map(() => '?').join(', ');
    rows = db
      .prepare(`SELECT * FROM orders WHERE branch_id IN (${placeholders}) ORDER BY created_at_ms DESC`)
      .all(...allowedBranchIds) as Record<string, unknown>[];
  } else if (allowedBranchIds && allowedBranchIds.length === 0) {
    return [];
  } else {
    rows = db.prepare('SELECT * FROM orders ORDER BY created_at_ms DESC').all() as Record<
      string,
      unknown
    >[];
  }
  return rows.map((r) => hydrateOrderRow(db, r));
}

export function getOrderById(db: DatabaseSync, id: string): Order | null {
  const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? hydrateOrderRow(db, row) : null;
}

export function getOrderByNumber(db: DatabaseSync, orderNumber: string): Order | null {
  const row = db
    .prepare('SELECT * FROM orders WHERE upper(order_number) = upper(?)')
    .get(orderNumber.trim()) as Record<string, unknown> | undefined;
  return row ? hydrateOrderRow(db, row) : null;
}

export function formatNowHHMM(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function insertNewOrder(
  db: DatabaseSync,
  payload: Omit<Order, 'id' | 'orderNumber' | 'createdAt' | 'slaMinutes' | 'history'>,
  actorName: string,
  initialNote: string,
): Order {
  const brand = getAppSetting<BrandSettings>(db, 'brand_settings', INITIAL_BRAND_SETTINGS);
  const seqState = getAppSetting<{ lastNumber: number }>(db, 'order_seq', { lastNumber: 1048 });
  const nextNumber = seqState.lastNumber + 1;
  setAppSetting(db, 'order_seq', { lastNumber: nextNumber });

  const id = `ord-${crypto.randomUUID().slice(0, 8)}`;
  const orderNumber = `${brand.orderPrefix}-${nextNumber}`;
  const createdAt = formatNowHHMM();
  const createdAtMs = Date.now();

  const rfmThresholds = getAppSetting<RfmThresholds>(db, 'rfm_thresholds', INITIAL_RFM_THRESHOLDS);
  const normalizedPhone = payload.customerPhone.trim();
  const phoneDigits = normalizePhoneDigits(normalizedPhone);

  db.exec('BEGIN');
  try {
    // Resolve existing customer by explicit customerId or normalized phone digits
    let existingCust: Customer | null = null;
    if (payload.customerId) {
      existingCust = getCustomerById(db, payload.customerId);
    }
    if (!existingCust && phoneDigits) {
      existingCust = findCustomerByPhoneDigits(db, phoneDigits);
    }

    let resolvedCustomerId: string | null = existingCust?.id ?? null;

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

      if (payload.bonusSpent > 0) {
        const spendRes = db
          .prepare(
            `UPDATE customers
             SET bonus_balance = bonus_balance - ?,
                 orders_count = ?,
                 total_spent = ?,
                 avg_check = ?,
                 days_since_last_order = 0,
                 saved_addresses_json = ?,
                 segment = ?,
                 favorite_dish = CASE WHEN favorite_dish = '' THEN ? ELSE favorite_dish END
             WHERE id = ? AND bonus_balance >= ?`,
          )
          .run(
            payload.bonusSpent,
            nextCount,
            nextSpent,
            nextAvg,
            JSON.stringify(savedAddresses),
            nextSegment,
            payload.items[0]?.productName ?? '',
            existingCust.id,
            payload.bonusSpent,
          );
        if (Number(spendRes.changes) === 0) {
          throw new Error('INSUFFICIENT_BONUS_BALANCE');
        }
      } else {
        db.prepare(
          `UPDATE customers
           SET orders_count = ?,
               total_spent = ?,
               avg_check = ?,
               days_since_last_order = 0,
               saved_addresses_json = ?,
               segment = ?,
               favorite_dish = CASE WHEN favorite_dish = '' THEN ? ELSE favorite_dish END
           WHERE id = ?`,
        ).run(
          nextCount,
          nextSpent,
          nextAvg,
          JSON.stringify(savedAddresses),
          nextSegment,
          payload.items[0]?.productName ?? '',
          existingCust.id,
        );
      }
    } else if (normalizedPhone) {
      if (payload.bonusSpent > 0) {
        throw new Error('INSUFFICIENT_BONUS_BALANCE');
      }
      resolvedCustomerId = `cust-${crypto.randomUUID().slice(0, 8)}`;
      const nextSegment = classifyRfmSegment(
        { ordersCount: 1, totalSpent: payload.total, daysSinceLastOrder: 0 },
        rfmThresholds,
      );
      db.prepare(
        `INSERT INTO customers (
          id, name, phone, saved_addresses_json, orders_count, total_spent,
          avg_check, bonus_balance, days_since_last_order, favorite_dish,
          operator_note, telegram_connected, segment
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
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
        0,
        nextSegment,
      );
    }

    db.prepare(`
      INSERT INTO orders (
        id, order_number, branch_id, customer_id, customer_name, customer_phone,
        fulfillment, address, comment, preorder_slot, status, payment_method,
        payment_status, items_json, subtotal, discount_amount, bonus_spent,
        delivery_fee, total, applied_promo_title, created_at, created_at_ms, sla_minutes, cancel_reason
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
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
      1,
      payload.cancelReason ?? null,
    );

    db.prepare(
      'INSERT INTO order_status_events (id, order_id, status, at, actor_name, note, seq) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(`ev-${crypto.randomUUID().slice(0, 8)}`, id, payload.status, createdAt, actorName, initialNote, 0);

    if (payload.bonusSpent > 0 && resolvedCustomerId && existingCust) {
      const balanceAfter = Math.max(0, existingCust.bonusBalance - payload.bonusSpent);
      insertBonusTransactionRow(db, {
        customerId: resolvedCustomerId,
        orderId: id,
        orderNumber,
        type: 'spend',
        amount: -payload.bonusSpent,
        balanceAfter,
        reason: `Списание бонусов на заказ ${orderNumber}`,
        actorName,
      });
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    if (err instanceof Error && err.message === 'INSUFFICIENT_BONUS_BALANCE') {
      throw err;
    }
    throw new Error('Не удалось сохранить заказ.', { cause: err });
  }

  return getOrderById(db, id)!;
}

export function updateOrderStatus(
  db: DatabaseSync,
  orderId: string,
  nextStatus: OrderStatus,
  actorName: string,
  note?: string,
  cancelReason?: string,
): Order | null {
  const existing = getOrderById(db, orderId);
  if (!existing) return null;

  const nextPaymentStatus =
    nextStatus === 'CANCELLED' && existing.paymentStatus === 'paid'
      ? 'refunded'
      : existing.paymentStatus;

  const nextSeq = existing.history.length;
  db.exec('BEGIN');
  try {
    db.prepare(
      'UPDATE orders SET status = ?, payment_status = ?, cancel_reason = ? WHERE id = ?',
    ).run(nextStatus, nextPaymentStatus, cancelReason ?? existing.cancelReason ?? null, orderId);

    db.prepare(
      'INSERT INTO order_status_events (id, order_id, status, at, actor_name, note, seq) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(
      `ev-${crypto.randomUUID().slice(0, 8)}`,
      orderId,
      nextStatus,
      formatNowHHMM(),
      actorName,
      note ?? cancelReason ?? null,
      nextSeq,
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw new Error('Не удалось обновить статус заказа.', { cause: err });
  }

  return getOrderById(db, orderId);
}

export function transferOrderToBranch(
  db: DatabaseSync,
  orderId: string,
  newBranchId: string,
  actorName: string,
): Order | null {
  const existing = getOrderById(db, orderId);
  if (!existing) return null;

  const branchRow = db.prepare('SELECT name FROM branches WHERE id = ?').get(newBranchId) as
    | { name: string }
    | undefined;
  if (!branchRow) return null;

  const nextSeq = existing.history.length;
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE orders SET branch_id = ? WHERE id = ?').run(newBranchId, orderId);
    db.prepare(
      'INSERT INTO order_status_events (id, order_id, status, at, actor_name, note, seq) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(
      `ev-${crypto.randomUUID().slice(0, 8)}`,
      orderId,
      existing.status,
      formatNowHHMM(),
      actorName,
      `Перенесён в филиал: ${branchRow.name}`,
      nextSeq,
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw new Error('Не удалось перенести заказ в другой филиал.', { cause: err });
  }

  return getOrderById(db, orderId);
}

// ---------------- CUSTOMERS, MARKETING, PAGES, LOGS ----------------

function mapCustomerRow(r: Record<string, unknown>): Customer {
  return {
    id: String(r.id),
    name: String(r.name),
    phone: String(r.phone),
    birthday: r.birthday ? String(r.birthday) : undefined,
    savedAddresses: parseJson(r.saved_addresses_json, []),
    ordersCount: Number(r.orders_count),
    totalSpent: Number(r.total_spent),
    avgCheck: Number(r.avg_check),
    bonusBalance: Number(r.bonus_balance),
    daysSinceLastOrder: Number(r.days_since_last_order),
    favoriteDish: String(r.favorite_dish),
    operatorNote: String(r.operator_note),
    telegramConnected: Number(r.telegram_connected) === 1,
    segment: r.segment as Customer['segment'],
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

function insertBonusTransactionRow(
  db: DatabaseSync,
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
): BonusTransaction {
  const id = `btx-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date();
  const createdAt = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')} ${formatNowHHMM()}`;
  const createdAtMs = now.getTime();
  db.prepare(
    `INSERT INTO bonus_transactions (
      id, customer_id, order_id, order_number, type, amount, balance_after, reason, actor_name, created_at, created_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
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

export function listCustomers(db: DatabaseSync): Customer[] {
  const rows = db.prepare('SELECT * FROM customers ORDER BY total_spent DESC').all() as Record<
    string,
    unknown
  >[];
  return rows.map(mapCustomerRow);
}

export function getCustomerById(db: DatabaseSync, id: string): Customer | null {
  const row = db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? mapCustomerRow(row) : null;
}

export function findCustomerByPhoneDigits(db: DatabaseSync, phoneRawOrDigits: string): Customer | null {
  const target = normalizePhoneDigits(phoneRawOrDigits);
  if (!target) return null;
  const rows = db.prepare('SELECT * FROM customers').all() as Record<string, unknown>[];
  const matched = rows.find((r) => normalizePhoneDigits(String(r.phone)) === target);
  return matched ? mapCustomerRow(matched) : null;
}

export function upsertCustomerOnGuestAuth(
  db: DatabaseSync,
  phoneDigits: string,
  nameOptional?: string,
): { customer: Customer; welcomeGranted: number } {
  const existing = findCustomerByPhoneDigits(db, phoneDigits);
  const bonusProgram = getAppSetting<BonusProgramConfig>(db, 'bonus_program', INITIAL_BONUS_PROGRAM);

  if (existing) {
    const cleanName = nameOptional?.trim();
    if (cleanName && (!existing.name || existing.name === 'Гость')) {
      db.prepare('UPDATE customers SET name = ? WHERE id = ?').run(cleanName, existing.id);
      return { customer: getCustomerById(db, existing.id)!, welcomeGranted: 0 };
    }
    return { customer: existing, welcomeGranted: 0 };
  }

  const id = `cust-${crypto.randomUUID().slice(0, 8)}`;
  const formattedPhone = formatRussianPhone(phoneDigits);
  const welcomePoints = bonusProgram.enabled ? Math.max(0, Math.round(bonusProgram.welcomePoints)) : 0;
  const displayName = nameOptional?.trim() || 'Гость';

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO customers (
        id, name, phone, saved_addresses_json, orders_count, total_spent,
        avg_check, bonus_balance, days_since_last_order, favorite_dish,
        operator_note, telegram_connected, segment
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, displayName, formattedPhone, '[]', 0, 0, 0, welcomePoints, 0, '', '', 0, 'new');

    if (welcomePoints > 0) {
      insertBonusTransactionRow(db, {
        customerId: id,
        type: 'welcome',
        amount: welcomePoints,
        balanceAfter: welcomePoints,
        reason: 'Приветственные бонусы за регистрацию',
        actorName: 'Программа лояльности',
      });
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw new Error('Не удалось зарегистрировать профиль гостя.', { cause: err });
  }

  return { customer: getCustomerById(db, id)!, welcomeGranted: welcomePoints };
}

export function listCustomerBonusTransactions(
  db: DatabaseSync,
  customerId: string,
  limit = 30,
): BonusTransaction[] {
  const rows = db
    .prepare(
      'SELECT * FROM bonus_transactions WHERE customer_id = ? ORDER BY created_at_ms DESC LIMIT ?',
    )
    .all(customerId, limit) as Record<string, unknown>[];
  return rows.map(mapBonusTransactionRow);
}

export function listOrdersForCustomer(
  db: DatabaseSync,
  customerId: string,
  phoneDigits: string,
  limit = 20,
): GuestOrderSummary[] {
  const branchNameMap = new Map(listBranches(db).map((b) => [b.id, b.name]));
  const rows = db
    .prepare('SELECT * FROM orders ORDER BY created_at_ms DESC LIMIT 200')
    .all() as Record<string, unknown>[];

  const matching = rows.filter((r) => {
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

export function creditOrderCashbackOnDelivered(
  db: DatabaseSync,
  orderId: string,
  actorName: string,
): { credited: number; tierName: string; cashbackPercent: number; customer: Customer | null } {
  const order = getOrderById(db, orderId);
  if (!order) {
    return { credited: 0, tierName: '', cashbackPercent: 0, customer: null };
  }

  // Idempotent guard: never credit cashback twice for the same order
  const existingTx = db
    .prepare("SELECT id FROM bonus_transactions WHERE order_id = ? AND type = 'accrual'")
    .get(orderId);
  if (existingTx) {
    const cust = order.customerId
      ? getCustomerById(db, order.customerId)
      : findCustomerByPhoneDigits(db, order.customerPhone);
    return { credited: 0, tierName: '', cashbackPercent: 0, customer: cust };
  }

  const customer = order.customerId
    ? getCustomerById(db, order.customerId)
    : findCustomerByPhoneDigits(db, order.customerPhone);
  if (!customer) {
    return { credited: 0, tierName: '', cashbackPercent: 0, customer: null };
  }

  const bonusProgram = getAppSetting<BonusProgramConfig>(db, 'bonus_program', INITIAL_BONUS_PROGRAM);
  const rfmThresholds = getAppSetting<RfmThresholds>(db, 'rfm_thresholds', INITIAL_RFM_THRESHOLDS);
  const products = listProducts(db);
  const { cashback, tierName, cashbackPercent } = computeOrderCashback(
    order,
    products,
    customer.totalSpent,
    bonusProgram,
  );

  if (cashback <= 0) {
    return { credited: 0, tierName, cashbackPercent, customer };
  }

  const nextBalance = customer.bonusBalance + cashback;
  const nextSegment = classifyRfmSegment(
    {
      ordersCount: customer.ordersCount,
      totalSpent: customer.totalSpent,
      daysSinceLastOrder: 0,
    },
    rfmThresholds,
  );

  db.exec('BEGIN');
  try {
    db.prepare('UPDATE customers SET bonus_balance = ?, segment = ? WHERE id = ?').run(
      nextBalance,
      nextSegment,
      customer.id,
    );
    insertBonusTransactionRow(db, {
      customerId: customer.id,
      orderId: order.id,
      orderNumber: order.orderNumber,
      type: 'accrual',
      amount: cashback,
      balanceAfter: nextBalance,
      reason: `Кэшбэк ${cashbackPercent}% (${tierName}) за выполненный заказ ${order.orderNumber}`,
      actorName,
    });
    const nextSeq = order.history.length;
    db.prepare(
      'INSERT INTO order_status_events (id, order_id, status, at, actor_name, note, seq) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(
      `ev-${crypto.randomUUID().slice(0, 8)}`,
      order.id,
      order.status,
      formatNowHHMM(),
      'Программа лояльности',
      `Начислен кэшбэк +${cashback} Б (${cashbackPercent}%, уровень «${tierName}»)`,
      nextSeq,
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw new Error('Не удалось начислить кэшбэк за заказ.', { cause: err });
  }

  return {
    credited: cashback,
    tierName,
    cashbackPercent,
    customer: getCustomerById(db, customer.id),
  };
}

export function refundOrderBonusOnCancel(
  db: DatabaseSync,
  orderId: string,
  actorName: string,
  reason: string,
): { refunded: number; customer: Customer | null } {
  const order = getOrderById(db, orderId);
  if (!order || order.bonusSpent <= 0) {
    return { refunded: 0, customer: null };
  }

  const existingRefund = db
    .prepare("SELECT id FROM bonus_transactions WHERE order_id = ? AND type = 'refund'")
    .get(orderId);
  if (existingRefund) {
    return { refunded: 0, customer: null };
  }

  const customer = order.customerId
    ? getCustomerById(db, order.customerId)
    : findCustomerByPhoneDigits(db, order.customerPhone);
  if (!customer) {
    return { refunded: 0, customer: null };
  }

  const nextBalance = customer.bonusBalance + order.bonusSpent;
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE customers SET bonus_balance = ? WHERE id = ?').run(nextBalance, customer.id);
    insertBonusTransactionRow(db, {
      customerId: customer.id,
      orderId: order.id,
      orderNumber: order.orderNumber,
      type: 'refund',
      amount: order.bonusSpent,
      balanceAfter: nextBalance,
      reason: `Возврат бонусов при отмене ${order.orderNumber}: ${reason}`,
      actorName,
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw new Error('Не удалось вернуть бонусы при отмене заказа.', { cause: err });
  }

  return { refunded: order.bonusSpent, customer: getCustomerById(db, customer.id) };
}

export function adjustCustomerBonusAdmin(
  db: DatabaseSync,
  customerId: string,
  delta: number,
  reason: string,
  actorName: string,
): { customer: Customer; transaction: BonusTransaction } | null {
  const existing = getCustomerById(db, customerId);
  if (!existing) return null;

  const cleanDelta = Math.round(delta);
  const nextBalance = Math.max(0, existing.bonusBalance + cleanDelta);
  const actualDelta = nextBalance - existing.bonusBalance;
  const noteSuffix = `Бонусы ${actualDelta >= 0 ? '+' : ''}${actualDelta} (${reason})`;
  const nextNote = existing.operatorNote ? `${existing.operatorNote} · ${noteSuffix}` : noteSuffix;

  let tx!: BonusTransaction;
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE customers SET bonus_balance = ?, operator_note = ? WHERE id = ?').run(
      nextBalance,
      nextNote,
      customerId,
    );
    tx = insertBonusTransactionRow(db, {
      customerId,
      type: 'manual',
      amount: actualDelta,
      balanceAfter: nextBalance,
      reason,
      actorName,
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw new Error('Не удалось скорректировать бонусный баланс.', { cause: err });
  }

  return { customer: getCustomerById(db, customerId)!, transaction: tx };
}

export function replaceCustomers(db: DatabaseSync, items: Customer[]): void {
  const upsert = db.prepare(`
    INSERT INTO customers (
      id, name, phone, birthday, saved_addresses_json, orders_count, total_spent,
      avg_check, bonus_balance, days_since_last_order, favorite_dish, operator_note,
      telegram_connected, segment
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      phone = excluded.phone,
      birthday = excluded.birthday,
      saved_addresses_json = excluded.saved_addresses_json,
      orders_count = excluded.orders_count,
      total_spent = excluded.total_spent,
      avg_check = excluded.avg_check,
      bonus_balance = excluded.bonus_balance,
      days_since_last_order = excluded.days_since_last_order,
      favorite_dish = excluded.favorite_dish,
      operator_note = excluded.operator_note,
      telegram_connected = excluded.telegram_connected,
      segment = excluded.segment
  `);
  items.forEach((c) => {
    upsert.run(
      c.id,
      c.name,
      c.phone,
      c.birthday ?? null,
      JSON.stringify(c.savedAddresses),
      c.ordersCount,
      c.totalSpent,
      c.avgCheck,
      c.bonusBalance,
      c.daysSinceLastOrder,
      c.favoriteDish,
      c.operatorNote,
      c.telegramConnected ? 1 : 0,
      c.segment,
    );
  });
}

export function listPromotions(db: DatabaseSync): PromotionRule[] {
  const rows = db.prepare('SELECT data_json FROM promotions').all() as { data_json: string }[];
  return rows.map((r) => JSON.parse(r.data_json) as PromotionRule);
}

export function replacePromotions(db: DatabaseSync, items: PromotionRule[]): void {
  db.exec('DELETE FROM promotions');
  const ins = db.prepare('INSERT INTO promotions (id, data_json) VALUES (?, ?)');
  items.forEach((p) => ins.run(p.id, JSON.stringify(p)));
}

export function listCampaigns(db: DatabaseSync): MarketingCampaign[] {
  const rows = db.prepare('SELECT data_json FROM campaigns').all() as { data_json: string }[];
  return rows.map((r) => JSON.parse(r.data_json) as MarketingCampaign);
}

export function replaceCampaigns(db: DatabaseSync, items: MarketingCampaign[]): void {
  db.exec('DELETE FROM campaigns');
  const ins = db.prepare('INSERT INTO campaigns (id, data_json) VALUES (?, ?)');
  items.forEach((c) => ins.run(c.id, JSON.stringify(c)));
}

export function listContentPages(db: DatabaseSync): ContentPage[] {
  const rows = db.prepare('SELECT data_json FROM content_pages ORDER BY sort_order ASC').all() as {
    data_json: string;
  }[];
  return rows.map((r) => JSON.parse(r.data_json) as ContentPage);
}

export function replaceContentPages(db: DatabaseSync, items: ContentPage[]): void {
  db.exec('DELETE FROM content_pages');
  const ins = db.prepare('INSERT INTO content_pages (id, sort_order, data_json) VALUES (?, ?, ?)');
  items.forEach((p) => ins.run(p.id, p.sortOrder, JSON.stringify(p)));
}

export function listAppLogs(db: DatabaseSync, limit = 100): AppLogEntry[] {
  const rows = db
    .prepare('SELECT id, timestamp, level, source, message FROM app_logs ORDER BY created_at_ms DESC LIMIT ?')
    .all(limit) as Record<string, unknown>[];
  return rows.map((r) => ({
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
  catalog: ['Catalog', 'Branches', 'Design', 'Pages', 'Uploads', 'StateSync', 'PresetStudio', 'YmlExport'],
  loyalty: ['Loyalty', 'Reviews', 'Storefront', 'Marketing'],
  team: ['Team', 'Auth', 'AuthSetup', 'Ed25519SSO', 'Backup', 'SSO', 'Security', 'System', 'HealthCheck'],
};

export function listAppLogsFiltered(
  db: DatabaseSync,
  options?: {
    level?: string;
    category?: string;
    query?: string;
    limit?: number;
  },
): AppLogEntry[] {
  const clauses: string[] = [];
  const params: (string | number)[] = [];

  const level = options?.level?.trim().toUpperCase();
  if (level && ['INFO', 'WARN', 'ERROR', 'AUDIT'].includes(level)) {
    clauses.push('level = ?');
    params.push(level);
  }

  const category = options?.category?.trim().toLowerCase();
  if (category && category !== 'all' && AUDIT_CATEGORY_SOURCES[category]) {
    const sources = AUDIT_CATEGORY_SOURCES[category];
    clauses.push(`source IN (${sources.map(() => '?').join(', ')})`);
    params.push(...sources);
  }

  const q = options?.query?.trim();
  if (q) {
    const pattern = `%${q.slice(0, 120)}%`;
    clauses.push('(LOWER(message) LIKE LOWER(?) OR LOWER(source) LIKE LOWER(?))');
    params.push(pattern, pattern);
  }

  const safeLimit = Math.max(1, Math.min(300, Math.round(options?.limit ?? 150)));
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const sql = `SELECT id, timestamp, level, source, message FROM app_logs ${where} ORDER BY created_at_ms DESC LIMIT ?`;
  params.push(safeLimit);

  const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    timestamp: String(r.timestamp),
    level: r.level as AppLogEntry['level'],
    source: String(r.source),
    message: String(r.message),
  }));
}

/**
 * Produces a 100% consistent standalone SQLite snapshot using VACUUM INTO
 * inside the OS temp directory, reads the binary buffer, and immediately cleans up.
 */
export function createConsistentSqliteBackup(db: DatabaseSync): Buffer {
  const tmpBase = path.resolve(os.tmpdir());
  const filename = `restavo-backup-${crypto.randomBytes(12).toString('hex')}.db`;
  const targetPath = path.resolve(tmpBase, filename);
  if (!targetPath.startsWith(tmpBase + path.sep)) {
    throw new Error('Недопустимый временный путь резервной копии.');
  }

  try {
    db.prepare('VACUUM INTO ?').run(targetPath);
    return fs.readFileSync(targetPath);
  } finally {
    try {
      if (fs.existsSync(targetPath)) {
        fs.unlinkSync(targetPath);
      }
    } catch {
      // Best-effort temp cleanup
    }
  }
}

export function insertAppLog(
  db: DatabaseSync,
  level: AppLogEntry['level'],
  source: string,
  message: string,
): AppLogEntry {
  const now = new Date();
  const timestamp = now.toTimeString().slice(0, 8);
  const id = `log-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    'INSERT INTO app_logs (id, timestamp, level, source, message, created_at_ms) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, timestamp, level, source, message, now.getTime());
  return { id, timestamp, level, source, message };
}

export function isSsoJtiUsed(db: DatabaseSync, jti: string): boolean {
  const row = db.prepare('SELECT jti FROM used_sso_jtis WHERE jti = ?').get(jti);
  return Boolean(row);
}

export function markSsoJtiUsed(db: DatabaseSync, jti: string, expiresAtSec: number): void {
  db.prepare('INSERT OR IGNORE INTO used_sso_jtis (jti, expires_at_sec) VALUES (?, ?)').run(
    jti,
    expiresAtSec,
  );
  // Prune expired entries opportunistically
  const nowSec = Math.floor(Date.now() / 1000);
  db.prepare('DELETE FROM used_sso_jtis WHERE expires_at_sec < ?').run(nowSec - 300);
}

export function getPublicStorefrontSnapshot(db: DatabaseSync) {
  const branches = listBranches(db).map(({ telegramChatId: _ignored, ...safeBranch }) => safeBranch);
  const categories = listCategories(db).filter((c) => c.visible);
  const products = listProducts(db);
  const modifierGroups = listModifierGroups(db);
  const promotions = listPromotions(db).filter((p) => p.active);
  const pages = listContentPages(db).filter((p) => p.status === 'published');
  const storefrontConfig = normalizeStorefrontConfig(
    getAppSetting<StorefrontConfig>(
      db,
      'storefront_config',
      INITIAL_STOREFRONT_CONFIG,
    ),
  );
  const storefrontPresets = getAppSetting<StorefrontPreset[]>(
    db,
    'storefront_presets',
    INITIAL_STOREFRONT_PRESETS,
  );
  const brand = getAppSetting<BrandSettings>(db, 'brand_settings', INITIAL_BRAND_SETTINGS);
  const bonusProgram = getAppSetting<BonusProgramConfig>(
    db,
    'bonus_program',
    INITIAL_BONUS_PROGRAM,
  );

  return {
    branches,
    categories,
    products,
    modifierGroups,
    promotions,
    pages,
    storefrontConfig,
    storefrontPresets,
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
    confirmationUrl: r.confirmation_url ? String(r.confirmation_url) : undefined,
    sandboxToken: r.sandbox_token ? String(r.sandbox_token) : undefined,
    qrPayload: r.qr_payload ? String(r.qr_payload) : undefined,
    externalPaymentId: r.external_payment_id ? String(r.external_payment_id) : undefined,
    refundId: r.refund_id ? String(r.refund_id) : undefined,
    createdAt: String(r.created_at),
  };
}

export function insertPaymentRecord(
  db: DatabaseSync,
  input: {
    id?: string;
    orderId: string;
    orderNumber: string;
    provider: OnlinePaymentProvider;
    mode: 'live' | 'sandbox';
    externalPaymentId?: string;
    amount: number;
    status: PaymentSessionInfo['status'];
    confirmationUrl?: string;
    sandboxToken?: string;
    qrPayload?: string;
  },
): PaymentSessionInfo {
  const id = input.id ?? `pay-${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date();
  const createdAt = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const nowMs = Date.now();

  db.prepare(
    `INSERT INTO payments (
      id, order_id, order_number, provider, mode, external_payment_id,
      amount, status, confirmation_url, sandbox_token, qr_payload, refund_id,
      created_at, created_at_ms, updated_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
  ).run(
    id,
    input.orderId,
    input.orderNumber,
    input.provider,
    input.mode,
    input.externalPaymentId ?? null,
    input.amount,
    input.status,
    input.confirmationUrl ?? null,
    input.sandboxToken ?? null,
    input.qrPayload ?? null,
    createdAt,
    nowMs,
    nowMs,
  );

  return getPaymentById(db, id)!;
}

export function getPaymentById(db: DatabaseSync, id: string): PaymentSessionInfo | null {
  const row = db.prepare('SELECT * FROM payments WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? mapPaymentRow(row) : null;
}

export function getPaymentByExternalId(db: DatabaseSync, externalPaymentId: string): PaymentSessionInfo | null {
  const row = db
    .prepare('SELECT * FROM payments WHERE external_payment_id = ?')
    .get(externalPaymentId) as Record<string, unknown> | undefined;
  return row ? mapPaymentRow(row) : null;
}

export function getPaymentByOrderId(db: DatabaseSync, orderId: string): PaymentSessionInfo | null {
  const row = db
    .prepare('SELECT * FROM payments WHERE order_id = ? ORDER BY created_at_ms DESC LIMIT 1')
    .get(orderId) as Record<string, unknown> | undefined;
  return row ? mapPaymentRow(row) : null;
}

export function updateOrderPaymentStatus(
  db: DatabaseSync,
  orderId: string,
  nextPaymentStatus: PaymentStatus,
  actorName: string,
  note: string,
  paymentPatch?: {
    paymentId?: string;
    paymentRecordStatus?: PaymentSessionInfo['status'];
    refundId?: string;
    clearSandboxToken?: boolean;
  },
): Order | null {
  const existing = getOrderById(db, orderId);
  if (!existing) return null;

  const now = new Date();
  const at = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const nextSeq = existing.history.length;

  db.exec('BEGIN');
  try {
    db.prepare('UPDATE orders SET payment_status = ? WHERE id = ?').run(nextPaymentStatus, orderId);

    if (paymentPatch?.paymentId) {
      db.prepare(
        `UPDATE payments
         SET status = COALESCE(?, status),
             refund_id = COALESCE(?, refund_id),
             sandbox_token = CASE WHEN ? = 1 THEN NULL ELSE sandbox_token END,
             updated_at_ms = ?
         WHERE id = ?`,
      ).run(
        paymentPatch.paymentRecordStatus ?? null,
        paymentPatch.refundId ?? null,
        paymentPatch.clearSandboxToken ? 1 : 0,
        Date.now(),
        paymentPatch.paymentId,
      );
    }

    db.prepare(
      'INSERT INTO order_status_events (id, order_id, status, at, actor_name, note, seq) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(
      `ev-${crypto.randomUUID().slice(0, 8)}`,
      orderId,
      existing.status,
      at,
      actorName,
      note,
      nextSeq,
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw new Error('Не удалось обновить статус оплаты заказа.', { cause: err });
  }

  return getOrderById(db, orderId);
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

export function insertTelegramNotification(
  db: DatabaseSync,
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
): TelegramNotificationRecord {
  const id = `tg-${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date();
  const stamp = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
  const nowMs = Date.now();

  db.prepare(
    `INSERT INTO telegram_notifications (
      id, order_id, order_number, branch_id, branch_name, chat_id, message_id,
      text, buttons_json, mode, delivery_status, error_text, created_at, created_at_ms, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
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
  );

  const row = db.prepare('SELECT * FROM telegram_notifications WHERE id = ?').get(id) as Record<string, unknown>;
  return mapTelegramRow(row);
}

export function getTelegramNotificationByOrderId(
  db: DatabaseSync,
  orderId: string,
): TelegramNotificationRecord | null {
  const row = db
    .prepare('SELECT * FROM telegram_notifications WHERE order_id = ? ORDER BY created_at_ms DESC LIMIT 1')
    .get(orderId) as Record<string, unknown> | undefined;
  return row ? mapTelegramRow(row) : null;
}

export function updateTelegramNotification(
  db: DatabaseSync,
  id: string,
  patch: {
    text?: string;
    buttons?: TelegramInlineButton[];
    messageId?: string;
    deliveryStatus?: TelegramNotificationRecord['deliveryStatus'];
    errorText?: string | null;
  },
): TelegramNotificationRecord | null {
  const existing = db.prepare('SELECT * FROM telegram_notifications WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) return null;

  const now = new Date();
  const updatedAt = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;

  db.prepare(
    `UPDATE telegram_notifications
     SET text = ?, buttons_json = ?, message_id = ?, delivery_status = ?, error_text = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    patch.text ?? String(existing.text),
    patch.buttons ? JSON.stringify(patch.buttons) : String(existing.buttons_json),
    patch.messageId !== undefined ? patch.messageId : existing.message_id ? String(existing.message_id) : null,
    patch.deliveryStatus ?? String(existing.delivery_status),
    patch.errorText !== undefined ? patch.errorText : existing.error_text ? String(existing.error_text) : null,
    updatedAt,
    id,
  );

  const row = db.prepare('SELECT * FROM telegram_notifications WHERE id = ?').get(id) as Record<string, unknown>;
  return mapTelegramRow(row);
}

export function listTelegramNotifications(
  db: DatabaseSync,
  branchIds?: string[],
  limit = 40,
): TelegramNotificationRecord[] {
  let rows: Record<string, unknown>[];
  if (branchIds && branchIds.length > 0) {
    const placeholders = branchIds.map(() => '?').join(',');
    rows = db
      .prepare(
        `SELECT * FROM telegram_notifications WHERE branch_id IN (${placeholders}) ORDER BY created_at_ms DESC LIMIT ?`,
      )
      .all(...branchIds, limit) as Record<string, unknown>[];
  } else if (branchIds && branchIds.length === 0) {
    return [];
  } else {
    rows = db
      .prepare('SELECT * FROM telegram_notifications ORDER BY created_at_ms DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
  }
  return rows.map(mapTelegramRow);
}

export function getAdminBootstrapSnapshot(
  db: DatabaseSync,
  role: UserRole,
  branchIds: string[],
) {
  const allBranches = listBranches(db);
  const visibleBranches =
    role === 'BRANCH_MANAGER' ? allBranches.filter((b) => branchIds.includes(b.id)) : allBranches;
  const visibleOrders =
    role === 'BRANCH_MANAGER' ? listOrders(db, branchIds) : listOrders(db);
  const visibleTelegram =
    role === 'BRANCH_MANAGER'
      ? listTelegramNotifications(db, branchIds, 30)
      : listTelegramNotifications(db, undefined, 40);

  const brandSettings = getAppSetting<BrandSettings>(db, 'brand_settings', INITIAL_BRAND_SETTINGS);
  const storefrontConfig = normalizeStorefrontConfig(
    getAppSetting<StorefrontConfig>(
      db,
      'storefront_config',
      INITIAL_STOREFRONT_CONFIG,
    ),
  );
  const storefrontPresets = getAppSetting<StorefrontPreset[]>(
    db,
    'storefront_presets',
    INITIAL_STOREFRONT_PRESETS,
  );
  const bonusProgram = getAppSetting<BonusProgramConfig>(
    db,
    'bonus_program',
    INITIAL_BONUS_PROGRAM,
  );
  const rfmThresholds = getAppSetting<RfmThresholds>(db, 'rfm_thresholds', INITIAL_RFM_THRESHOLDS);
  const license = getAppSetting<LicenseState>(db, 'license_state', INITIAL_LICENSE);
  const saSecrets =
    role === 'SUPER_ADMIN'
      ? getAppSetting<SuperAdminSecrets>(db, 'sa_secrets', INITIAL_SA_SECRETS)
      : null;

  return {
    branches: visibleBranches,
    categories: listCategories(db),
    products: listProducts(db),
    modifierGroups: listModifierGroups(db),
    orders: visibleOrders,
    promotions: role === 'BRANCH_MANAGER' ? [] : listPromotions(db),
    bonusProgram,
    rfmThresholds,
    customers: role === 'BRANCH_MANAGER' ? [] : listCustomers(db),
    campaigns: role === 'BRANCH_MANAGER' ? [] : listCampaigns(db),
    pages: role === 'BRANCH_MANAGER' ? [] : listContentPages(db),
    storefrontPresets,
    storefrontConfig,
    brandSettings,
    team: role === 'BRANCH_MANAGER' ? [] : listTeamMembers(db),
    license,
    saSecrets,
    appLogs: role === 'SUPER_ADMIN' ? listAppLogs(db, 100) : [],
    telegramNotifications: visibleTelegram,
  };
}

export function recordFunnelEvent(
  db: DatabaseSync,
  eventType: FunnelEventType,
  branchId?: string,
  productId?: string,
): void {
  const id = `fn-${crypto.randomUUID().slice(0, 12)}`;
  db.prepare(
    `INSERT INTO funnel_events (id, event_type, branch_id, product_id, created_at_ms)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(id, eventType, branchId ?? null, productId ?? null, Date.now());
}

export function getFunnelCounts(
  db: DatabaseSync,
  branchIds?: string[],
): Record<FunnelEventType, number> {
  const result: Record<FunnelEventType, number> = {
    visit: 0,
    view_product: 0,
    add_to_cart: 0,
    checkout_start: 0,
    order_paid: 0,
  };

  let rows: { event_type: string; cnt: number }[];
  if (branchIds && branchIds.length > 0) {
    const placeholders = branchIds.map(() => '?').join(',');
    rows = db
      .prepare(
        `SELECT event_type, COUNT(*) as cnt FROM funnel_events
         WHERE branch_id IS NULL OR branch_id IN (${placeholders})
         GROUP BY event_type`,
      )
      .all(...branchIds) as { event_type: string; cnt: number }[];
  } else {
    rows = db
      .prepare('SELECT event_type, COUNT(*) as cnt FROM funnel_events GROUP BY event_type')
      .all() as { event_type: string; cnt: number }[];
  }

  for (const row of rows) {
    if (row.event_type in result) {
      result[row.event_type as FunnelEventType] = Number(row.cnt) || 0;
    }
  }
  return result;
}

export function listGuestReviews(
  db: DatabaseSync,
  options: { publishedOnly?: boolean; limit?: number } = {},
): GuestReview[] {
  const { publishedOnly = false, limit = 50 } = options;
  const branches = listBranches(db);
  const branchMap = new Map(branches.map((b) => [b.id, b.name]));

  const rows = (
    publishedOnly
      ? db
          .prepare('SELECT * FROM guest_reviews WHERE published = 1 ORDER BY created_at_ms DESC LIMIT ?')
          .all(limit)
      : db
          .prepare('SELECT * FROM guest_reviews ORDER BY created_at_ms DESC LIMIT ?')
          .all(limit)
  ) as Record<string, unknown>[];

  return rows.map((r) => {
    const bId = String(r.branch_id);
    return {
      id: String(r.id),
      orderId: r.order_id ? String(r.order_id) : undefined,
      orderNumber: r.order_number ? String(r.order_number) : undefined,
      branchId: bId,
      branchName: branchMap.get(bId) ?? 'Филиал',
      authorName: String(r.author_name),
      rating: Number(r.rating),
      comment: String(r.comment),
      published: Boolean(r.published),
      createdAt: String(r.created_at),
    };
  });
}

export function hasReviewForOrder(db: DatabaseSync, orderNumber: string): boolean {
  const row = db
    .prepare('SELECT id FROM guest_reviews WHERE UPPER(order_number) = UPPER(?) LIMIT 1')
    .get(orderNumber) as { id: string } | undefined;
  return Boolean(row);
}

export function insertGuestReview(
  db: DatabaseSync,
  input: {
    orderId?: string;
    orderNumber?: string;
    branchId: string;
    authorName: string;
    rating: number;
    comment: string;
  },
): GuestReview {
  const id = `rev-${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date();
  const createdAt = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}`;
  const clampedRating = Math.max(1, Math.min(5, Math.round(input.rating)));

  db.prepare(
    `INSERT INTO guest_reviews (id, order_id, order_number, branch_id, author_name, rating, comment, published, created_at, created_at_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
  ).run(
    id,
    input.orderId ?? null,
    input.orderNumber ?? null,
    input.branchId,
    input.authorName,
    clampedRating,
    input.comment,
    createdAt,
    Date.now(),
  );

  const branches = listBranches(db);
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
  };
}

export function setGuestReviewPublished(
  db: DatabaseSync,
  reviewId: string,
  published: boolean,
): GuestReview | null {
  const res = db
    .prepare('UPDATE guest_reviews SET published = ? WHERE id = ?')
    .run(published ? 1 : 0, reviewId);
  if (Number(res.changes) === 0) return null;
  const all = listGuestReviews(db, { publishedOnly: false, limit: 100 });
  return all.find((r) => r.id === reviewId) ?? null;
}

export function getDatabaseHealthSummary(db: DatabaseSync) {
  const branchesCount = (db.prepare('SELECT COUNT(*) as c FROM branches').get() as { c: number }).c;
  const productsCount = (db.prepare('SELECT COUNT(*) as c FROM products').get() as { c: number }).c;
  const ordersCount = (db.prepare('SELECT COUNT(*) as c FROM orders').get() as { c: number }).c;
  const usersCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  const paymentsCount = (db.prepare('SELECT COUNT(*) as c FROM payments').get() as { c: number }).c;
  const telegramCount = (db.prepare('SELECT COUNT(*) as c FROM telegram_notifications').get() as { c: number }).c;
  const bonusTxCount = (db.prepare('SELECT COUNT(*) as c FROM bonus_transactions').get() as { c: number }).c;
  const reviewsCount = (db.prepare('SELECT COUNT(*) as c FROM guest_reviews').get() as { c: number }).c;
  return {
    engine: 'SQLite 3 (WAL)',
    status: 'connected',
    tables: {
      branches: branchesCount,
      products: productsCount,
      orders: ordersCount,
      users: usersCount,
      payments: paymentsCount,
      telegramNotifications: telegramCount,
      bonusTransactions: bonusTxCount,
      guestReviews: reviewsCount,
    },
  };
}
