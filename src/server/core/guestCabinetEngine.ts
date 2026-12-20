/**
 * Chapter 21 (ARC-116..ARC-120):
 * Guest Self-Service Profile & Inbox, Structured Address Book, Cross-Device Favorites,
 * Admin CRM 360° Profile Enrichment, and Honest Referral Program ("Пригласи друга").
 */

import crypto from 'node:crypto';
import type {
  CabinetNotificationRecord,
  Customer,
  CustomerAddressRecord,
  GuestInboxResponse,
  GuestReferralSummary,
  Order,
  ReferralProgramPolicy,
  ReferralRedemptionRecord,
  ReferralRedemptionStatus,
} from '../../types/domain.ts';
import type { PgDatabase, PgQueryExecutor } from '../pg/client.ts';
import { getAppSetting, getCustomerById, insertAppLog, setAppSetting } from '../db.ts';
import { normalizePhoneDigits } from '../loyalty.ts';
import { creditBonusLotTx } from './bonusLedger.ts';
import { insertCabinetNotification, listCustomerCabinetNotifications } from './communicationsEngine.ts';

const REFERRAL_POLICY_KEY = 'referral_program_policy_v1';

export const DEFAULT_REFERRAL_POLICY: ReferralProgramPolicy = {
  enabled: true,
  referrerBonus: 300,
  refereeBonus: 200,
  minOrderTotal: 1000,
  maxRewardsPerReferrer: 25,
  requireDeliveredOrder: true,
  grantRefereeImmediately: false,
  bonusExpirationDays: 90,
  shareMessageTemplate:
    'Заказывай вкусную еду со скидкой! Используй мой код {code} — получишь {refereeBonus} бонусов на заказ.',
};

function formatRuDateTime(date = new Date()): string {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}.${yyyy} ${hh}:${min}`;
}

export function formatAddressSummary(addr: {
  address: string;
  apartment?: string;
  entrance?: string;
  floor?: string;
  intercom?: string;
}): string {
  const parts = [addr.address.trim()];
  if (addr.apartment?.trim()) parts.push(`кв. ${addr.apartment.trim()}`);
  if (addr.entrance?.trim()) parts.push(`подъезд ${addr.entrance.trim()}`);
  if (addr.floor?.trim()) parts.push(`эт. ${addr.floor.trim()}`);
  if (addr.intercom?.trim()) parts.push(`домофон ${addr.intercom.trim()}`);
  return parts.filter(Boolean).join(', ');
}

function mapAddressRow(r: Record<string, unknown>): CustomerAddressRecord {
  return {
    id: String(r.id),
    customerId: String(r.customer_id),
    label: String(r.label ?? 'Дом'),
    address: String(r.address ?? ''),
    apartment: String(r.apartment ?? ''),
    entrance: String(r.entrance ?? ''),
    floor: String(r.floor ?? ''),
    intercom: String(r.intercom ?? ''),
    comment: String(r.comment ?? ''),
    isDefault: Boolean(r.is_default),
    createdAt: String(r.created_at ?? ''),
    updatedAt: String(r.updated_at ?? ''),
  };
}

function mapReferralRedemptionRow(r: Record<string, unknown>): ReferralRedemptionRecord {
  return {
    id: String(r.id),
    referrerCustomerId: String(r.referrer_customer_id),
    referrerName: r.referrer_name ? String(r.referrer_name) : undefined,
    referrerPhone: r.referrer_phone ? String(r.referrer_phone) : undefined,
    refereeCustomerId: String(r.referee_customer_id),
    refereeName: r.referee_name ? String(r.referee_name) : undefined,
    refereePhone: r.referee_phone ? String(r.referee_phone) : undefined,
    code: String(r.code),
    orderId: r.order_id ? String(r.order_id) : null,
    status: String(r.status) as ReferralRedemptionStatus,
    referrerBonus: Number(r.referrer_bonus ?? 0),
    refereeBonus: Number(r.referee_bonus ?? 0),
    refereeBonusGranted: Boolean(r.referee_bonus_granted),
    rejectionReason: r.rejection_reason ? String(r.rejection_reason) : undefined,
    createdAt: String(r.created_at ?? ''),
    rewardedAt: r.rewarded_at ? String(r.rewarded_at) : null,
  };
}

// =========================================================================
// ARC-116: GUEST SELF-SERVICE PROFILE & CABINET INBOX
// =========================================================================

export async function updateGuestProfile(
  db: PgDatabase,
  customerId: string,
  patch: {
    name?: string;
    email?: string;
    timezone?: string;
  },
): Promise<Customer | null> {
  const existing = await getCustomerById(db, customerId);
  if (!existing) return null;

  const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
  const nextEmail = patch.email !== undefined ? patch.email.trim().toLowerCase() : (existing.email ?? '');
  const nextTz = patch.timezone !== undefined ? patch.timezone.trim() : (existing.timezone ?? 'Europe/Moscow');

  await db.query(
    `UPDATE customers
     SET name = $2,
         email = $3,
         timezone = $4,
         revision = COALESCE(revision, 1) + 1
     WHERE id = $1`,
    [customerId, nextName, nextEmail, nextTz],
  );

  return getCustomerById(db, customerId);
}

export async function getGuestInbox(
  db: PgQueryExecutor,
  customerId: string,
  limit = 40,
): Promise<GuestInboxResponse> {
  const notifications: CabinetNotificationRecord[] = await listCustomerCabinetNotifications(
    db,
    customerId,
    limit,
  );
  const unreadRow = await db.queryOne<{ cnt: string }>(
    'SELECT COUNT(*)::text AS cnt FROM cabinet_notifications WHERE customer_id = $1 AND read_at IS NULL',
    [customerId],
  );
  return {
    notifications,
    unreadCount: Number(unreadRow?.cnt ?? 0),
  };
}

export async function markCabinetNotificationRead(
  db: PgQueryExecutor,
  customerId: string,
  notificationId: string,
): Promise<{ ok: boolean; unreadCount: number }> {
  const nowIso = new Date().toISOString();
  const updated = await db.queryOne<{ id: string }>(
    `UPDATE cabinet_notifications
     SET read_at = COALESCE(read_at, $3)
     WHERE id = $1 AND customer_id = $2
     RETURNING id`,
    [notificationId, customerId, nowIso],
  );
  const unreadRow = await db.queryOne<{ cnt: string }>(
    'SELECT COUNT(*)::text AS cnt FROM cabinet_notifications WHERE customer_id = $1 AND read_at IS NULL',
    [customerId],
  );
  return {
    ok: Boolean(updated),
    unreadCount: Number(unreadRow?.cnt ?? 0),
  };
}

export async function markAllCabinetNotificationsRead(
  db: PgQueryExecutor,
  customerId: string,
): Promise<{ markedCount: number }> {
  const nowIso = new Date().toISOString();
  const res = await db.query<{ id: string }>(
    `UPDATE cabinet_notifications
     SET read_at = $2
     WHERE customer_id = $1 AND read_at IS NULL
     RETURNING id`,
    [customerId, nowIso],
  );
  return { markedCount: res.rows.length };
}

// =========================================================================
// ARC-117: STRUCTURED GUEST ADDRESS BOOK (WITH LEGACY SYNC)
// =========================================================================

async function syncCustomerSavedAddressesTx(tx: PgQueryExecutor, customerId: string): Promise<void> {
  const rows = await tx.query<Record<string, unknown>>(
    `SELECT address, apartment, entrance, floor, intercom
     FROM customer_addresses
     WHERE customer_id = $1
     ORDER BY is_default DESC, created_at_ms DESC
     LIMIT 20`,
    [customerId],
  );
  const formatted = rows.rows
    .map((r) =>
      formatAddressSummary({
        address: String(r.address ?? ''),
        apartment: String(r.apartment ?? ''),
        entrance: String(r.entrance ?? ''),
        floor: String(r.floor ?? ''),
        intercom: String(r.intercom ?? ''),
      }),
    )
    .filter(Boolean);

  await tx.query(
    `UPDATE customers
     SET saved_addresses_json = $2,
         revision = COALESCE(revision, 1) + 1
     WHERE id = $1`,
    [customerId, JSON.stringify(formatted)],
  );
}

export async function listCustomerAddresses(
  db: PgQueryExecutor,
  customerId: string,
): Promise<CustomerAddressRecord[]> {
  const res = await db.query<Record<string, unknown>>(
    `SELECT * FROM customer_addresses
     WHERE customer_id = $1
     ORDER BY is_default DESC, created_at_ms DESC`,
    [customerId],
  );
  return res.rows.map(mapAddressRow);
}

export async function createCustomerAddress(
  db: PgDatabase,
  customerId: string,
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
): Promise<CustomerAddressRecord> {
  return db.transaction(async (tx) => {
    const existingCountRow = await tx.queryOne<{ cnt: string }>(
      'SELECT COUNT(*)::text AS cnt FROM customer_addresses WHERE customer_id = $1',
      [customerId],
    );
    const existingCount = Number(existingCountRow?.cnt ?? 0);
    if (existingCount >= 20) {
      throw new Error('Достигнут лимит сохранённых адресов (20). Удалите неиспользуемый адрес.');
    }

    const shouldBeDefault = Boolean(input.isDefault) || existingCount === 0;
    if (shouldBeDefault) {
      await tx.query('UPDATE customer_addresses SET is_default = FALSE WHERE customer_id = $1', [customerId]);
    }

    const id = `caddr-${crypto.randomUUID().slice(0, 10)}`;
    const nowIso = new Date().toISOString();
    const nowMs = Date.now();
    const row = await tx.queryOne<Record<string, unknown>>(
      `INSERT INTO customer_addresses (
         id, customer_id, label, address, apartment, entrance, floor, intercom, comment,
         is_default, created_at, updated_at, created_at_ms
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$12)
       RETURNING *`,
      [
        id,
        customerId,
        (input.label ?? 'Дом').trim() || 'Дом',
        input.address.trim(),
        (input.apartment ?? '').trim(),
        (input.entrance ?? '').trim(),
        (input.floor ?? '').trim(),
        (input.intercom ?? '').trim(),
        (input.comment ?? '').trim(),
        shouldBeDefault,
        nowIso,
        nowMs,
      ],
    );

    await syncCustomerSavedAddressesTx(tx, customerId);
    return mapAddressRow(row!);
  });
}

export async function updateCustomerAddress(
  db: PgDatabase,
  customerId: string,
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
): Promise<CustomerAddressRecord | null> {
  return db.transaction(async (tx) => {
    const existing = await tx.queryOne<Record<string, unknown>>(
      'SELECT * FROM customer_addresses WHERE id = $1 AND customer_id = $2',
      [addressId, customerId],
    );
    if (!existing) return null;

    const current = mapAddressRow(existing);
    const nextIsDefault = patch.isDefault !== undefined ? Boolean(patch.isDefault) : current.isDefault;
    if (nextIsDefault) {
      await tx.query('UPDATE customer_addresses SET is_default = FALSE WHERE customer_id = $1 AND id <> $2', [
        customerId,
        addressId,
      ]);
    }

    const nowIso = new Date().toISOString();
    const row = await tx.queryOne<Record<string, unknown>>(
      `UPDATE customer_addresses
       SET label = $3,
           address = $4,
           apartment = $5,
           entrance = $6,
           floor = $7,
           intercom = $8,
           comment = $9,
           is_default = $10,
           updated_at = $11
       WHERE id = $1 AND customer_id = $2
       RETURNING *`,
      [
        addressId,
        customerId,
        patch.label !== undefined ? patch.label.trim() || 'Дом' : current.label,
        patch.address !== undefined ? patch.address.trim() : current.address,
        patch.apartment !== undefined ? patch.apartment.trim() : current.apartment,
        patch.entrance !== undefined ? patch.entrance.trim() : current.entrance,
        patch.floor !== undefined ? patch.floor.trim() : current.floor,
        patch.intercom !== undefined ? patch.intercom.trim() : current.intercom,
        patch.comment !== undefined ? patch.comment.trim() : current.comment,
        nextIsDefault,
        nowIso,
      ],
    );

    await syncCustomerSavedAddressesTx(tx, customerId);
    return row ? mapAddressRow(row) : null;
  });
}

export async function deleteCustomerAddress(
  db: PgDatabase,
  customerId: string,
  addressId: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const deleted = await tx.queryOne<{ id: string; is_default: boolean }>(
      'DELETE FROM customer_addresses WHERE id = $1 AND customer_id = $2 RETURNING id, is_default',
      [addressId, customerId],
    );
    if (!deleted) return false;

    if (deleted.is_default) {
      await tx.query(
        `UPDATE customer_addresses
         SET is_default = TRUE
         WHERE id = (
           SELECT id FROM customer_addresses
           WHERE customer_id = $1
           ORDER BY created_at_ms DESC
           LIMIT 1
         )`,
        [customerId],
      );
    }

    await syncCustomerSavedAddressesTx(tx, customerId);
    return true;
  });
}

// =========================================================================
// ARC-118: SERVER-SYNCED CROSS-DEVICE GUEST FAVORITES
// =========================================================================

export async function listCustomerFavorites(
  db: PgQueryExecutor,
  customerId: string,
): Promise<string[]> {
  const res = await db.query<{ product_id: string }>(
    `SELECT product_id FROM customer_favorites
     WHERE customer_id = $1
     ORDER BY created_at_ms DESC`,
    [customerId],
  );
  return res.rows.map((r) => String(r.product_id));
}

export async function syncCustomerFavorites(
  db: PgDatabase,
  customerId: string,
  productIds: string[],
  mode: 'merge' | 'replace' = 'merge',
): Promise<string[]> {
  const deduped = Array.from(new Set(productIds.map((p) => p.trim()).filter(Boolean))).slice(0, 200);

  return db.transaction(async (tx) => {
    if (mode === 'replace') {
      await tx.query('DELETE FROM customer_favorites WHERE customer_id = $1', [customerId]);
    }
    const baseMs = Date.now();
    for (let i = 0; i < deduped.length; i += 1) {
      await tx.query(
        `INSERT INTO customer_favorites (customer_id, product_id, created_at_ms)
         VALUES ($1, $2, $3)
         ON CONFLICT (customer_id, product_id) DO NOTHING`,
        [customerId, deduped[i], baseMs - i],
      );
    }
    return listCustomerFavorites(tx, customerId);
  });
}

export async function toggleCustomerFavorite(
  db: PgDatabase,
  customerId: string,
  productId: string,
): Promise<{ isFavorite: boolean; productIds: string[] }> {
  const cleanId = productId.trim();
  return db.transaction(async (tx) => {
    const existing = await tx.queryOne<{ product_id: string }>(
      'SELECT product_id FROM customer_favorites WHERE customer_id = $1 AND product_id = $2',
      [customerId, cleanId],
    );
    let isFavorite: boolean;
    if (existing) {
      await tx.query('DELETE FROM customer_favorites WHERE customer_id = $1 AND product_id = $2', [
        customerId,
        cleanId,
      ]);
      isFavorite = false;
    } else {
      await tx.query(
        `INSERT INTO customer_favorites (customer_id, product_id, created_at_ms)
         VALUES ($1, $2, $3)
         ON CONFLICT (customer_id, product_id) DO NOTHING`,
        [customerId, cleanId, Date.now()],
      );
      isFavorite = true;
    }
    const productIds = await listCustomerFavorites(tx, customerId);
    return { isFavorite, productIds };
  });
}

// =========================================================================
// ARC-119: ADMIN CRM 360° PROFILE UPDATE (TAGS, NOTE, EMAIL, BLACKLIST)
// =========================================================================

export async function updateCustomerAdminProfile(
  db: PgDatabase,
  customerId: string,
  patch: {
    name?: string;
    email?: string;
    operatorNote?: string;
    tags?: string[];
    blacklisted?: boolean;
    blacklistReason?: string;
  },
  actorName: string,
): Promise<Customer | null> {
  const existing = await getCustomerById(db, customerId);
  if (!existing) return null;

  const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
  const nextEmail = patch.email !== undefined ? patch.email.trim().toLowerCase() : (existing.email ?? '');
  const nextNote = patch.operatorNote !== undefined ? patch.operatorNote.trim() : existing.operatorNote;
  const nextTags =
    patch.tags !== undefined
      ? Array.from(new Set(patch.tags.map((t) => t.trim()).filter(Boolean))).slice(0, 20)
      : (existing.tags ?? []);
  const nextBlacklisted = patch.blacklisted !== undefined ? Boolean(patch.blacklisted) : Boolean(existing.blacklisted);
  const nextBlacklistReason = nextBlacklisted
    ? patch.blacklistReason !== undefined
      ? patch.blacklistReason.trim()
      : (existing.blacklistReason ?? '')
    : '';

  await db.query(
    `UPDATE customers
     SET name = $2,
         email = $3,
         operator_note = $4,
         tags_json = $5,
         blacklisted = $6,
         blacklist_reason = $7,
         revision = COALESCE(revision, 1) + 1
     WHERE id = $1`,
    [
      customerId,
      nextName,
      nextEmail,
      nextNote,
      JSON.stringify(nextTags),
      nextBlacklisted,
      nextBlacklistReason,
    ],
  );

  const changes: string[] = [];
  if (patch.tags !== undefined) changes.push(`теги: [${nextTags.join(', ')}]`);
  if (patch.operatorNote !== undefined) changes.push('заметка обновлена');
  if (patch.blacklisted !== undefined) {
    changes.push(nextBlacklisted ? `в чёрном списке (${nextBlacklistReason || 'без причины'})` : 'удалён из ЧС');
  }
  if (patch.email !== undefined) changes.push(`email: ${nextEmail || 'очищен'}`);
  if (patch.name !== undefined) changes.push(`имя: ${nextName}`);

  await insertAppLog(
    db,
    'AUDIT',
    'CRM',
    `${actorName} обновил карточку гостя ${nextName} (${existing.phone}): ${changes.join(', ') || 'без изменений'}`,
  );

  return getCustomerById(db, customerId);
}

// =========================================================================
// ARC-120: HONEST REFERRAL PROGRAM ("ПРИГЛАСИ ДРУГА") & BONUS ACCRUAL
// =========================================================================

export async function getReferralProgramPolicy(db: PgQueryExecutor): Promise<ReferralProgramPolicy> {
  const raw = await getAppSetting<Partial<ReferralProgramPolicy>>(
    db,
    REFERRAL_POLICY_KEY,
    DEFAULT_REFERRAL_POLICY,
  );
  return {
    enabled: raw.enabled ?? DEFAULT_REFERRAL_POLICY.enabled,
    referrerBonus: Math.max(0, Math.round(Number(raw.referrerBonus ?? DEFAULT_REFERRAL_POLICY.referrerBonus))),
    refereeBonus: Math.max(0, Math.round(Number(raw.refereeBonus ?? DEFAULT_REFERRAL_POLICY.refereeBonus))),
    minOrderTotal: Math.max(0, Math.round(Number(raw.minOrderTotal ?? DEFAULT_REFERRAL_POLICY.minOrderTotal))),
    maxRewardsPerReferrer:
      raw.maxRewardsPerReferrer === null
        ? null
        : raw.maxRewardsPerReferrer === undefined
          ? DEFAULT_REFERRAL_POLICY.maxRewardsPerReferrer
          : Math.max(1, Math.round(Number(raw.maxRewardsPerReferrer))),
    requireDeliveredOrder: raw.requireDeliveredOrder ?? DEFAULT_REFERRAL_POLICY.requireDeliveredOrder,
    grantRefereeImmediately: raw.grantRefereeImmediately ?? DEFAULT_REFERRAL_POLICY.grantRefereeImmediately,
    bonusExpirationDays:
      raw.bonusExpirationDays === null
        ? null
        : raw.bonusExpirationDays === undefined
          ? DEFAULT_REFERRAL_POLICY.bonusExpirationDays
          : Math.max(1, Math.round(Number(raw.bonusExpirationDays))),
    shareMessageTemplate:
      typeof raw.shareMessageTemplate === 'string' && raw.shareMessageTemplate.trim().length > 0
        ? raw.shareMessageTemplate.trim()
        : DEFAULT_REFERRAL_POLICY.shareMessageTemplate,
  };
}

export async function saveReferralProgramPolicy(
  db: PgDatabase,
  patch: Partial<ReferralProgramPolicy>,
): Promise<ReferralProgramPolicy> {
  const current = await getReferralProgramPolicy(db);
  const next: ReferralProgramPolicy = {
    ...current,
    ...patch,
    referrerBonus: Math.max(0, Math.round(Number(patch.referrerBonus ?? current.referrerBonus))),
    refereeBonus: Math.max(0, Math.round(Number(patch.refereeBonus ?? current.refereeBonus))),
    minOrderTotal: Math.max(0, Math.round(Number(patch.minOrderTotal ?? current.minOrderTotal))),
  };
  await setAppSetting(db, REFERRAL_POLICY_KEY, next);
  return next;
}

function generateReferralCodeCandidate(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += alphabet[bytes[i] % alphabet.length];
  }
  return `REF-${suffix}`;
}

export async function ensureGuestReferralCode(
  db: PgQueryExecutor,
  customerId: string,
): Promise<string> {
  const existing = await db.queryOne<{ code: string }>(
    'SELECT code FROM customer_referrals WHERE customer_id = $1',
    [customerId],
  );
  if (existing?.code) return existing.code;

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = generateReferralCodeCandidate();
    const inserted = await db.queryOne<{ code: string }>(
      `INSERT INTO customer_referrals (customer_id, code, created_at, created_at_ms)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (customer_id) DO NOTHING
       RETURNING code`,
      [customerId, candidate, formatRuDateTime(), Date.now()],
    );
    if (inserted?.code) return inserted.code;

    const afterRace = await db.queryOne<{ code: string }>(
      'SELECT code FROM customer_referrals WHERE customer_id = $1',
      [customerId],
    );
    if (afterRace?.code) return afterRace.code;
  }

  throw new Error('Не удалось сгенерировать уникальный реферальный код.');
}

export async function getGuestReferralSummary(
  db: PgQueryExecutor,
  customerId: string,
): Promise<GuestReferralSummary> {
  const [policy, code, redemptionsRes, myAppliedRow] = await Promise.all([
    getReferralProgramPolicy(db),
    ensureGuestReferralCode(db, customerId),
    db.query<Record<string, unknown>>(
      `SELECT rr.*,
              c_ref.name AS referee_name,
              c_ref.phone AS referee_phone
       FROM referral_redemptions rr
       LEFT JOIN customers c_ref ON c_ref.id = rr.referee_customer_id
       WHERE rr.referrer_customer_id = $1
       ORDER BY rr.created_at_ms DESC
       LIMIT 50`,
      [customerId],
    ),
    db.queryOne<Record<string, unknown>>(
      `SELECT rr.*,
              c_own.name AS referrer_name,
              c_own.phone AS referrer_phone
       FROM referral_redemptions rr
       LEFT JOIN customers c_own ON c_own.id = rr.referrer_customer_id
       WHERE rr.referee_customer_id = $1`,
      [customerId],
    ),
  ]);

  const redemptions = redemptionsRes.rows.map(mapReferralRedemptionRow);
  const pendingCount = redemptions.filter((r) => r.status === 'pending').length;
  const rewardedCount = redemptions.filter((r) => r.status === 'rewarded').length;
  const totalEarnedBonus = redemptions
    .filter((r) => r.status === 'rewarded')
    .reduce((sum, r) => sum + r.referrerBonus, 0);

  return {
    policy,
    code,
    sharePath: `/?ref=${encodeURIComponent(code)}`,
    invitedCount: redemptions.length,
    pendingCount,
    rewardedCount,
    totalEarnedBonus,
    redemptions,
    myAppliedReferral: myAppliedRow ? mapReferralRedemptionRow(myAppliedRow) : null,
  };
}

export async function applyReferralCode(
  db: PgDatabase,
  refereeCustomerId: string,
  codeRaw: string,
): Promise<
  | { ok: true; redemption: ReferralRedemptionRecord; refereeBonusGrantedNow: number }
  | { ok: false; status: number; code: string; message: string }
> {
  const policy = await getReferralProgramPolicy(db);
  if (!policy.enabled) {
    return {
      ok: false,
      status: 409,
      code: 'REFERRAL_DISABLED',
      message: 'Реферальная программа временно отключена.',
    };
  }

  const normalizedCode = codeRaw.trim().toUpperCase();
  const codeRow = await db.queryOne<{ customer_id: string; code: string }>(
    'SELECT customer_id, code FROM customer_referrals WHERE UPPER(code) = $1',
    [normalizedCode],
  );
  if (!codeRow) {
    return {
      ok: false,
      status: 404,
      code: 'REFERRAL_CODE_NOT_FOUND',
      message: 'Реферальный код не найден. Проверьте правильность ввода.',
    };
  }

  const referrerCustomerId = String(codeRow.customer_id);
  if (referrerCustomerId === refereeCustomerId) {
    return {
      ok: false,
      status: 409,
      code: 'REFERRAL_SELF_FORBIDDEN',
      message: 'Нельзя применить собственный реферальный код.',
    };
  }

  const [referrer, referee] = await Promise.all([
    getCustomerById(db, referrerCustomerId),
    getCustomerById(db, refereeCustomerId),
  ]);
  if (!referrer || !referee) {
    return {
      ok: false,
      status: 404,
      code: 'CUSTOMER_NOT_FOUND',
      message: 'Профиль гостя не найден.',
    };
  }

  if (referee.blacklisted || referrer.blacklisted) {
    return {
      ok: false,
      status: 403,
      code: 'REFERRAL_CUSTOMER_BLOCKED',
      message: 'Применение реферального кода недоступно для этого профиля.',
    };
  }

  if (normalizePhoneDigits(referrer.phone) === normalizePhoneDigits(referee.phone)) {
    return {
      ok: false,
      status: 409,
      code: 'REFERRAL_SELF_PHONE_FORBIDDEN',
      message: 'Нельзя использовать реферальный код, привязанный к вашему номеру телефона.',
    };
  }

  // Anti-fraud: referee must be a new buyer with 0 non-cancelled orders
  const priorOrdersRow = await db.queryOne<{ cnt: string }>(
    `SELECT COUNT(*)::text AS cnt
     FROM orders
     WHERE (customer_id = $1 OR REGEXP_REPLACE(customer_phone, '[^0-9]', '', 'g') = $2)
       AND status <> 'CANCELLED'
       AND COALESCE(is_test, FALSE) = FALSE`,
    [refereeCustomerId, normalizePhoneDigits(referee.phone)],
  );
  if (Number(priorOrdersRow?.cnt ?? 0) > 0 || referee.ordersCount > 0) {
    return {
      ok: false,
      status: 409,
      code: 'REFERRAL_EXISTING_CUSTOMER',
      message: 'Реферальный код действует только для новых гостей до первого заказа.',
    };
  }

  // Check referrer cap
  if (policy.maxRewardsPerReferrer !== null) {
    const capRow = await db.queryOne<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt
       FROM referral_redemptions
       WHERE referrer_customer_id = $1 AND status IN ('pending', 'rewarded')`,
      [referrerCustomerId],
    );
    if (Number(capRow?.cnt ?? 0) >= policy.maxRewardsPerReferrer) {
      return {
        ok: false,
        status: 409,
        code: 'REFERRAL_CAP_REACHED',
        message: 'По этому коду уже достигнут лимит приглашений.',
      };
    }
  }

  return db.transaction(async (tx) => {
    const existing = await tx.queryOne<Record<string, unknown>>(
      'SELECT * FROM referral_redemptions WHERE referee_customer_id = $1',
      [refereeCustomerId],
    );
    if (existing) {
      return {
        ok: false as const,
        status: 409,
        code: 'REFERRAL_ALREADY_APPLIED',
        message: 'Вы уже активировали реферальный код ранее.',
      };
    }

    const id = `rred-${crypto.randomUUID().slice(0, 10)}`;
    const nowStr = formatRuDateTime();
    const nowMs = Date.now();
    const grantNow = policy.grantRefereeImmediately && policy.refereeBonus > 0;

    const inserted = await tx.queryOne<Record<string, unknown>>(
      `INSERT INTO referral_redemptions (
         id, referrer_customer_id, referee_customer_id, code, order_id, status,
         referrer_bonus, referee_bonus, referee_bonus_granted, rejection_reason,
         created_at, created_at_ms, rewarded_at
       ) VALUES ($1,$2,$3,$4,NULL,'pending',$5,$6,$7,'',$8,$9,NULL)
       RETURNING *`,
      [
        id,
        referrerCustomerId,
        refereeCustomerId,
        codeRow.code,
        policy.referrerBonus,
        policy.refereeBonus,
        grantNow,
        nowStr,
        nowMs,
      ],
    );

    let refereeBonusGrantedNow = 0;
    if (grantNow) {
      const expiresAtMs =
        policy.bonusExpirationDays && policy.bonusExpirationDays > 0
          ? nowMs + policy.bonusExpirationDays * 24 * 60 * 60 * 1000
          : null;
      await creditBonusLotTx(tx, {
        customerId: refereeCustomerId,
        amount: policy.refereeBonus,
        entryType: 'earn',
        sourceType: 'referral_referee',
        sourceRef: `Код друга ${codeRow.code}`,
        idempotencyKey: `referral:referee:${id}`,
        reason: `Бонус за активацию реферального кода ${codeRow.code}`,
        actorName: 'Реферальная программа',
        expiresAtMs,
        legacyTxType: 'accrual',
      });
      refereeBonusGrantedNow = policy.refereeBonus;
    }

    await insertCabinetNotification(tx, {
      customerId: referrerCustomerId,
      category: 'marketing',
      title: 'Друг активировал ваш код',
      body: `${referee.name} присоединился по вашему коду ${codeRow.code}. После первого заказа от ${policy.minOrderTotal.toLocaleString('ru-RU')} ₽ начислим +${policy.referrerBonus} Б.`,
      promoCode: codeRow.code,
    });

    return {
      ok: true as const,
      redemption: mapReferralRedemptionRow({
        ...inserted!,
        referrer_name: referrer.name,
        referee_name: referee.name,
      }),
      refereeBonusGrantedNow,
    };
  });
}

/**
 * Settles pending referral reward when a referee's qualifying order is created or delivered.
 * Safe to invoke multiple times — atomic status transition + ledger idempotency keys prevent double payout.
 */
export async function settleReferralOnOrderEvent(
  db: PgDatabase,
  order: Pick<Order, 'id' | 'orderNumber' | 'customerId' | 'total' | 'status' | 'isTest'>,
): Promise<{ settled: boolean; referrerBonus: number; refereeBonus: number }> {
  if (!order.customerId || order.isTest || order.status === 'CANCELLED') {
    return { settled: false, referrerBonus: 0, refereeBonus: 0 };
  }

  const policy = await getReferralProgramPolicy(db);
  if (!policy.enabled) {
    return { settled: false, referrerBonus: 0, refereeBonus: 0 };
  }

  if (policy.requireDeliveredOrder && order.status !== 'DELIVERED') {
    return { settled: false, referrerBonus: 0, refereeBonus: 0 };
  }

  if (order.total < policy.minOrderTotal) {
    return { settled: false, referrerBonus: 0, refereeBonus: 0 };
  }

  return db.transaction(async (tx) => {
    const nowStr = formatRuDateTime();
    const nowMs = Date.now();
    const claimed = await tx.queryOne<Record<string, unknown>>(
      `UPDATE referral_redemptions
       SET status = 'rewarded',
           order_id = $2,
           rewarded_at = $3,
           referee_bonus_granted = TRUE
       WHERE referee_customer_id = $1 AND status = 'pending'
       RETURNING *`,
      [order.customerId, order.id, nowStr],
    );
    if (!claimed) {
      return { settled: false, referrerBonus: 0, refereeBonus: 0 };
    }

    const redemptionId = String(claimed.id);
    const referrerId = String(claimed.referrer_customer_id);
    const refereeId = String(claimed.referee_customer_id);
    const code = String(claimed.code);
    const referrerBonus = Number(claimed.referrer_bonus ?? 0);
    const refereeBonus = Number(claimed.referee_bonus ?? 0);
    // Notice: if grantRefereeImmediately was already true, idempotencyKey `referral:referee:${redemptionId}` makes this a safe no-op!
    const expiresAtMs =
      policy.bonusExpirationDays && policy.bonusExpirationDays > 0
        ? nowMs + policy.bonusExpirationDays * 24 * 60 * 60 * 1000
        : null;

    const [referrerCustomer, refereeCustomer] = await Promise.all([
      tx.queryOne<{ blacklisted: boolean }>('SELECT COALESCE(blacklisted, FALSE) AS blacklisted FROM customers WHERE id = $1', [referrerId]),
      tx.queryOne<{ blacklisted: boolean }>('SELECT COALESCE(blacklisted, FALSE) AS blacklisted FROM customers WHERE id = $1', [refereeId]),
    ]);

    let awardedReferrer = 0;
    if (referrerBonus > 0 && !referrerCustomer?.blacklisted) {
      const credit = await creditBonusLotTx(tx, {
        customerId: referrerId,
        amount: referrerBonus,
        entryType: 'earn',
        sourceType: 'referral_referrer',
        sourceRef: `Приглашение по коду ${code}`,
        orderId: order.id,
        orderNumber: order.orderNumber,
        idempotencyKey: `referral:referrer:${redemptionId}`,
        reason: `Реферальный бонус за заказ друга ${order.orderNumber}`,
        actorName: 'Реферальная программа',
        expiresAtMs,
        legacyTxType: 'accrual',
      });
      if (credit.created) awardedReferrer = referrerBonus;

      await insertCabinetNotification(tx, {
        customerId: referrerId,
        category: 'marketing',
        title: `Начислено +${referrerBonus} Б за друга`,
        body: `Ваш приглашённый друг оформил заказ ${order.orderNumber}. Бонусы уже на вашем счёте!`,
      });
    }

    let awardedReferee = 0;
    if (refereeBonus > 0 && !refereeCustomer?.blacklisted) {
      const credit = await creditBonusLotTx(tx, {
        customerId: refereeId,
        amount: refereeBonus,
        entryType: 'earn',
        sourceType: 'referral_referee',
        sourceRef: `Код друга ${code}`,
        orderId: order.id,
        orderNumber: order.orderNumber,
        idempotencyKey: `referral:referee:${redemptionId}`,
        reason: `Приветственный реферальный бонус по коду ${code}`,
        actorName: 'Реферальная программа',
        expiresAtMs,
        legacyTxType: 'accrual',
      });
      if (credit.created) {
        awardedReferee = refereeBonus;
        await insertCabinetNotification(tx, {
          customerId: refereeId,
          category: 'marketing',
          title: `Начислено +${refereeBonus} Б по коду друга`,
          body: `Ваш первый заказ ${order.orderNumber} выполнен — реферальные бонусы зачислены на баланс.`,
        });
      }
    }

    return {
      settled: true,
      referrerBonus: awardedReferrer,
      refereeBonus: awardedReferee,
    };
  });
}

export async function listAdminReferralRedemptions(
  db: PgQueryExecutor,
  limit = 100,
): Promise<{
  redemptions: ReferralRedemptionRecord[];
  stats: {
    totalInvited: number;
    pending: number;
    rewarded: number;
    totalBonusesIssued: number;
  };
}> {
  const safeLimit = Math.min(300, Math.max(10, Math.round(limit)));
  const [rowsRes, statsRow] = await Promise.all([
    db.query<Record<string, unknown>>(
      `SELECT rr.*,
              c_own.name AS referrer_name,
              c_own.phone AS referrer_phone,
              c_ref.name AS referee_name,
              c_ref.phone AS referee_phone
       FROM referral_redemptions rr
       LEFT JOIN customers c_own ON c_own.id = rr.referrer_customer_id
       LEFT JOIN customers c_ref ON c_ref.id = rr.referee_customer_id
       ORDER BY rr.created_at_ms DESC
       LIMIT $1`,
      [safeLimit],
    ),
    db.queryOne<{
      total_invited: string;
      pending: string;
      rewarded: string;
      total_bonuses: string;
    }>(
      `SELECT
         COUNT(*)::text AS total_invited,
         COUNT(*) FILTER (WHERE status = 'pending')::text AS pending,
         COUNT(*) FILTER (WHERE status = 'rewarded')::text AS rewarded,
         COALESCE(SUM(CASE WHEN status = 'rewarded' THEN referrer_bonus + referee_bonus WHEN referee_bonus_granted THEN referee_bonus ELSE 0 END), 0)::text AS total_bonuses
       FROM referral_redemptions`,
    ),
  ]);

  return {
    redemptions: rowsRes.rows.map(mapReferralRedemptionRow),
    stats: {
      totalInvited: Number(statsRow?.total_invited ?? 0),
      pending: Number(statsRow?.pending ?? 0),
      rewarded: Number(statsRow?.rewarded ?? 0),
      totalBonusesIssued: Number(statsRow?.total_bonuses ?? 0),
    },
  };
}
