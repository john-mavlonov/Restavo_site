import crypto from 'node:crypto';
import type {
  ComboPartialRefundPreview,
  ComboSetRecord,
  ComboSlotDefinition,
  PromotionCompatibilityMatrixConfig,
  PromotionRule,
  PromotionStatus,
} from '../../types/domain.ts';
import {
  DEFAULT_PROMOTION_COMPATIBILITY_MATRIX,
  allocateComboLines,
  calculateComboPartialRefund,
  isPromotionPubliclyVisible,
} from '../../utils/promotionAstEngine.ts';
import type { PgDatabase, PgQueryExecutor } from '../pg/client.ts';
import { getAppSetting, listProducts, listPromotions, setAppSetting } from '../db.ts';

const COMPATIBILITY_MATRIX_SETTING_KEY = 'promotion_compatibility_matrix_v1';

function slugifyRu(input: string): string {
  const translitMap: Record<string, string> = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z',
    и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
    с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch',
    ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  };
  const lower = input.toLowerCase();
  let out = '';
  for (const ch of lower) {
    out += translitMap[ch] ?? ch;
  }
  const cleaned = out.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  return cleaned || `combo-${crypto.randomUUID().slice(0, 6)}`;
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapComboRow(row: Record<string, unknown>): ComboSetRecord {
  const createdAt =
    row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at ?? '');
  const updatedAt =
    row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at ?? '');

  return {
    id: String(row.id),
    name: String(row.name),
    slug: String(row.slug),
    description: String(row.description ?? ''),
    status: String(row.status ?? 'active') as PromotionStatus,
    mode: (String(row.mode ?? 'fixed') === 'configurable' ? 'configurable' : 'fixed'),
    pricingMode: (
      ['fixed_price', 'percent_off', 'fixed_discount'].includes(String(row.pricing_mode))
        ? String(row.pricing_mode)
        : 'fixed_price'
    ) as ComboSetRecord['pricingMode'],
    priceValue: Number(row.price_value ?? 0),
    imageUrl: String(row.image_url ?? ''),
    branchIds: parseJsonSafe<string[]>(row.branch_ids_json, []),
    slots: parseJsonSafe<ComboSlotDefinition[]>(row.slots_json, []),
    autoBundleEnabled: Boolean(row.auto_bundle_enabled),
    sortOrder: Number(row.sort_order ?? 0),
    revision: Number(row.revision ?? 1),
    createdAt,
    updatedAt,
  };
}

export async function getCompatibilityMatrixConfig(
  db: PgQueryExecutor,
): Promise<PromotionCompatibilityMatrixConfig> {
  const saved = await getAppSetting<Partial<PromotionCompatibilityMatrixConfig> | null>(
    db,
    COMPATIBILITY_MATRIX_SETTING_KEY,
    null,
  );
  if (!saved || !Array.isArray(saved.groups) || saved.groups.length === 0) {
    const brand = await getAppSetting<Partial<{ maxDiscountCapPercent: number }>>(
      db,
      'brand_settings',
      {},
    );
    const capPercent =
      typeof brand.maxDiscountCapPercent === 'number' && brand.maxDiscountCapPercent > 0
        ? brand.maxDiscountCapPercent
        : DEFAULT_PROMOTION_COMPATIBILITY_MATRIX.maxTotalDiscountPercent;
    return {
      ...DEFAULT_PROMOTION_COMPATIBILITY_MATRIX,
      maxTotalDiscountPercent: capPercent,
    };
  }
  return {
    ...DEFAULT_PROMOTION_COMPATIBILITY_MATRIX,
    ...saved,
    groups: saved.groups,
    pairs: Array.isArray(saved.pairs) ? saved.pairs : DEFAULT_PROMOTION_COMPATIBILITY_MATRIX.pairs,
  };
}

export async function saveCompatibilityMatrixConfig(
  db: PgDatabase,
  config: PromotionCompatibilityMatrixConfig,
): Promise<PromotionCompatibilityMatrixConfig> {
  await setAppSetting(db, COMPATIBILITY_MATRIX_SETTING_KEY, config);
  return config;
}

export async function listComboSets(
  db: PgQueryExecutor,
  opts?: { activeOnly?: boolean; branchId?: string },
): Promise<ComboSetRecord[]> {
  const res = opts?.activeOnly
    ? await db.query<Record<string, unknown>>(
        `SELECT * FROM promotion_combos WHERE status = 'active' ORDER BY sort_order ASC, id ASC`,
      )
    : await db.query<Record<string, unknown>>(
        `SELECT * FROM promotion_combos ORDER BY sort_order ASC, id ASC`,
      );
  const all = res.rows.map(mapComboRow);
  if (opts?.branchId) {
    return all.filter((c) => c.branchIds.length === 0 || c.branchIds.includes(opts.branchId!));
  }
  return all;
}

export async function getComboSetById(
  db: PgQueryExecutor,
  id: string,
): Promise<ComboSetRecord | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM promotion_combos WHERE id = $1',
    [id],
  );
  return row ? mapComboRow(row) : null;
}

export async function createComboSet(
  db: PgDatabase,
  input: {
    id?: string;
    name: string;
    slug?: string;
    description?: string;
    status?: PromotionStatus;
    mode?: 'fixed' | 'configurable';
    pricingMode?: 'fixed_price' | 'percent_off' | 'fixed_discount';
    priceValue: number;
    imageUrl?: string;
    branchIds?: string[];
    slots: ComboSlotDefinition[];
    autoBundleEnabled?: boolean;
    sortOrder?: number;
  },
): Promise<{ ok: true; combo: ComboSetRecord } | { ok: false; status: number; code: string; message: string }> {
  const id = input.id?.trim() || `combo-${crypto.randomUUID().slice(0, 8)}`;
  const slug = input.slug?.trim() || `${slugifyRu(input.name)}-${id.slice(-4)}`;

  const existingSlug = await db.queryOne<{ id: string }>(
    'SELECT id FROM promotion_combos WHERE slug = $1 AND id <> $2',
    [slug, id],
  );
  if (existingSlug) {
    return {
      ok: false,
      status: 409,
      code: 'COMBO_SLUG_DUPLICATE',
      message: `Комбо со slug «${slug}» уже существует.`,
    };
  }

  await db.query(
    `INSERT INTO promotion_combos (
       id, name, slug, description, status, mode, pricing_mode, price_value,
       image_url, branch_ids_json, slots_json, auto_bundle_enabled, sort_order, revision
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,1)`,
    [
      id,
      input.name.trim(),
      slug,
      (input.description ?? '').trim(),
      input.status ?? 'active',
      input.mode ?? 'fixed',
      input.pricingMode ?? 'fixed_price',
      Math.max(0, Number(input.priceValue)),
      (input.imageUrl ?? '').trim(),
      JSON.stringify(input.branchIds ?? []),
      JSON.stringify(input.slots),
      Boolean(input.autoBundleEnabled),
      Math.round(input.sortOrder ?? 0),
    ],
  );

  const created = await getComboSetById(db, id);
  return { ok: true, combo: created! };
}

export async function updateComboSet(
  db: PgDatabase,
  id: string,
  patch: Partial<{
    name: string;
    slug: string;
    description: string;
    status: PromotionStatus;
    mode: 'fixed' | 'configurable';
    pricingMode: 'fixed_price' | 'percent_off' | 'fixed_discount';
    priceValue: number;
    imageUrl: string;
    branchIds: string[];
    slots: ComboSlotDefinition[];
    autoBundleEnabled: boolean;
    sortOrder: number;
  }>,
): Promise<{ ok: true; combo: ComboSetRecord } | { ok: false; status: number; code: string; message: string }> {
  const existing = await getComboSetById(db, id);
  if (!existing) {
    return {
      ok: false,
      status: 404,
      code: 'COMBO_NOT_FOUND',
      message: 'Комбо-набор не найден.',
    };
  }

  const nextSlug = patch.slug !== undefined ? patch.slug.trim() || existing.slug : existing.slug;
  if (nextSlug !== existing.slug) {
    const dup = await db.queryOne<{ id: string }>(
      'SELECT id FROM promotion_combos WHERE slug = $1 AND id <> $2',
      [nextSlug, id],
    );
    if (dup) {
      return {
        ok: false,
        status: 409,
        code: 'COMBO_SLUG_DUPLICATE',
        message: `Комбо со slug «${nextSlug}» уже существует.`,
      };
    }
  }

  await db.query(
    `UPDATE promotion_combos
     SET name = $1,
         slug = $2,
         description = $3,
         status = $4,
         mode = $5,
         pricing_mode = $6,
         price_value = $7,
         image_url = $8,
         branch_ids_json = $9,
         slots_json = $10,
         auto_bundle_enabled = $11,
         sort_order = $12,
         revision = revision + 1,
         updated_at = NOW()
     WHERE id = $13`,
    [
      patch.name !== undefined ? patch.name.trim() : existing.name,
      nextSlug,
      patch.description !== undefined ? patch.description.trim() : existing.description,
      patch.status ?? existing.status,
      patch.mode ?? existing.mode,
      patch.pricingMode ?? existing.pricingMode,
      patch.priceValue !== undefined ? Math.max(0, Number(patch.priceValue)) : existing.priceValue,
      patch.imageUrl !== undefined ? patch.imageUrl.trim() : existing.imageUrl,
      JSON.stringify(patch.branchIds ?? existing.branchIds),
      JSON.stringify(patch.slots ?? existing.slots),
      patch.autoBundleEnabled !== undefined ? Boolean(patch.autoBundleEnabled) : existing.autoBundleEnabled,
      patch.sortOrder !== undefined ? Math.round(patch.sortOrder) : existing.sortOrder,
      id,
    ],
  );

  const updated = await getComboSetById(db, id);
  return { ok: true, combo: updated! };
}

export async function deleteComboSet(
  db: PgDatabase,
  id: string,
): Promise<{ deleted: boolean }> {
  const res = await db.query('DELETE FROM promotion_combos WHERE id = $1', [id]);
  return { deleted: res.rowCount > 0 };
}

export async function previewComboPartialRefundServer(
  db: PgQueryExecutor,
  input: {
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
  },
): Promise<
  | { ok: true; preview: ComboPartialRefundPreview; allocation: ReturnType<typeof allocateComboLines> }
  | { ok: false; status: number; code: string; message: string }
> {
  const combo = await getComboSetById(db, input.comboId);
  if (!combo) {
    return {
      ok: false,
      status: 404,
      code: 'COMBO_NOT_FOUND',
      message: 'Комбо-набор не найден.',
    };
  }

  const products = await listProducts(db);
  const productMap = new Map(products.map((p) => [p.id, p]));

  const matchedEntries = input.items.map((item, idx) => {
    const prod = productMap.get(item.productId);
    const slot = combo.slots.find((s) => s.id === item.slotId) ?? combo.slots[idx];
    const unitPrice = typeof item.unitPrice === 'number' ? item.unitPrice : (prod?.price ?? 0);
    const qty = Math.max(1, item.quantity);
    return {
      lineId: item.lineId,
      slotId: slot?.id ?? `slot-${idx + 1}`,
      productId: item.productId,
      productName: prod?.name,
      quantity: qty,
      baseLineTotal: Math.round(unitPrice * qty),
      modifierSurcharge: Math.round((item.modifierSurcharge ?? 0) * qty),
      passThroughModifiers: (slot?.modifierSurchargePolicy ?? 'pass_through') === 'pass_through',
    };
  });

  const allocation = allocateComboLines(combo, matchedEntries, 'explicit');
  const preview = calculateComboPartialRefund(allocation, input.refundedLineIds);
  return { ok: true, preview, allocation };
}

export async function listPublicVisiblePromotions(
  db: PgQueryExecutor,
  opts?: { branchId?: string; nowMs?: number },
): Promise<PromotionRule[]> {
  const promos = await listPromotions(db);
  const nowMs = opts?.nowMs ?? Date.now();
  return promos
    .filter((rule) => {
      if (!isPromotionPubliclyVisible(rule)) return false;
      if (opts?.branchId && rule.branchIds.length > 0 && !rule.branchIds.includes(opts.branchId)) {
        return false;
      }
      if (rule.startsAt) {
        const ms = Date.parse(rule.startsAt);
        if (Number.isFinite(ms) && nowMs < ms) return false;
      }
      if (rule.endsAt) {
        const ms = Date.parse(rule.endsAt);
        if (Number.isFinite(ms) && nowMs > ms) return false;
      }
      return true;
    })
    .sort((a, b) => b.priority - a.priority);
}
