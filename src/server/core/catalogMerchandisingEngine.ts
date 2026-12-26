import crypto from 'node:crypto';
import type {
  CatalogCollectionPreview,
  CatalogCollectionRecord,
  CatalogRecommendationsConfig,
  CatalogSortOption,
  CatalogSortingConfig,
  CollectionMatchMode,
  CollectionMode,
  CollectionRule,
  CollectionSchedule,
  Product,
  ProductPopularityStatRecord,
  RecommendationEngineRuleConfig,
  RecommendationKind,
  ResolvedRecommendationsResult,
} from '../../types/domain.ts';
import type { PgDatabase, PgQueryExecutor } from '../pg/client.ts';
import {
  getAppSetting,
  insertAppLog,
  listOrders,
  listProducts,
  setAppSetting,
} from '../db.ts';
import { sanitizeString } from './sanitize.ts';

const SORTING_SETTING_KEY = 'catalog_sorting_config';
const RECOMMENDATIONS_SETTING_KEY = 'catalog_recommendations_config';

const DEFAULT_SCHEDULE: CollectionSchedule = {
  enabled: false,
  days: [1, 2, 3, 4, 5, 6, 7],
  startTime: '00:00',
  endTime: '23:59',
};

const DEFAULT_SORTING_CONFIG: CatalogSortingConfig = {
  defaultSort: 'manual',
  allowedSorts: ['manual', 'popular', 'price_asc', 'price_desc', 'name_asc', 'newest'],
  categoryPinnedIds: {},
  branchSortOverrides: {},
  updatedAt: null,
};

function defaultRuleConfig(overrides: Partial<RecommendationEngineRuleConfig>): RecommendationEngineRuleConfig {
  return {
    enabled: true,
    maxItems: 4,
    useCoPurchase: true,
    useSameCategory: true,
    fallbackToPopular: true,
    manualMap: {},
    globalProductIds: [],
    globalCategoryIds: [],
    minPrice: null,
    maxPrice: null,
    ...overrides,
  };
}

export const DEFAULT_RECOMMENDATIONS_CONFIG: CatalogRecommendationsConfig = {
  similar: defaultRuleConfig({
    maxItems: 4,
    useCoPurchase: false,
    useSameCategory: true,
    fallbackToPopular: true,
  }),
  related: defaultRuleConfig({
    maxItems: 4,
    useCoPurchase: true,
    useSameCategory: false,
    fallbackToPopular: true,
  }),
  cart: defaultRuleConfig({
    maxItems: 4,
    useCoPurchase: true,
    useSameCategory: false,
    fallbackToPopular: true,
    minPrice: null,
    maxPrice: null,
  }),
  updatedAt: null,
};

function formatRuDateTime(date = new Date()): string {
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${d}.${m}.${date.getFullYear()} ${hh}:${mm}`;
}

export function normalizeSlug(raw: string, fallbackPrefix = 'col'): string {
  const map: Record<string, string> = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z',
    и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
    с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch',
    ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  };
  const lowered = String(raw ?? '')
    .trim()
    .toLowerCase()
    .split('')
    .map((ch) => (ch in map ? map[ch] : ch))
    .join('');
  const slug = lowered
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || `${fallbackPrefix}-${crypto.randomBytes(3).toString('hex')}`;
}

function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapCollectionRow(row: Record<string, unknown>): CatalogCollectionRecord {
  const schedule = safeParseJson<Partial<CollectionSchedule>>(row.schedule_json, {});
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    slug: String(row.slug ?? ''),
    description: String(row.description ?? ''),
    mode: (row.mode as CollectionMode) ?? 'manual',
    matchMode: (row.match_mode as CollectionMatchMode) ?? 'all',
    rules: safeParseJson<CollectionRule[]>(row.rules_json, []),
    manualProductIds: safeParseJson<string[]>(row.manual_product_ids_json, []),
    excludedProductIds: safeParseJson<string[]>(row.excluded_product_ids_json, []),
    pinnedProductIds: safeParseJson<string[]>(row.pinned_product_ids_json, []),
    branchIds: safeParseJson<string[]>(row.branch_ids_json, []),
    schedule: {
      enabled: Boolean(schedule.enabled),
      days: Array.isArray(schedule.days) && schedule.days.length > 0 ? schedule.days : DEFAULT_SCHEDULE.days,
      startTime: typeof schedule.startTime === 'string' && schedule.startTime ? schedule.startTime : '00:00',
      endTime: typeof schedule.endTime === 'string' && schedule.endTime ? schedule.endTime : '23:59',
    },
    sortOrder: Number(row.sort_order ?? 100),
    visible: Boolean(row.visible),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  };
}

export function isCollectionActiveAt(schedule: CollectionSchedule, now = new Date()): boolean {
  if (!schedule.enabled) return true;
  const jsDay = now.getDay(); // 0=Sun..6=Sat
  const isoDay = jsDay === 0 ? 7 : jsDay; // 1=Mon..7=Sun
  if (schedule.days.length > 0 && !schedule.days.includes(isoDay)) {
    return false;
  }
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const cur = `${hh}:${mm}`;
  if (schedule.startTime <= schedule.endTime) {
    return cur >= schedule.startTime && cur <= schedule.endTime;
  }
  // Overnight window (e.g., 22:00..04:00)
  return cur >= schedule.startTime || cur <= schedule.endTime;
}

function isProductAvailableInBranch(product: Product, branchId?: string): boolean {
  if (!branchId || branchId === 'all') return product.inStock;
  const ov = product.branchOverrides.find((o) => o.branchId === branchId);
  if (ov) return ov.inStock;
  return product.inStock;
}

function evaluateSingleRule(product: Product, rule: CollectionRule, branchId?: string): boolean {
  const effectivePrice = (() => {
    if (branchId && branchId !== 'all') {
      const ov = product.branchOverrides.find((o) => o.branchId === branchId);
      if (typeof ov?.localPrice === 'number' && ov.localPrice > 0) {
        return ov.localPrice;
      }
    }
    return product.price;
  })();

  switch (rule.field) {
    case 'categoryId': {
      const target = String(rule.value);
      return rule.operator === 'neq' ? product.categoryId !== target : product.categoryId === target;
    }
    case 'price': {
      const num = Number(rule.value);
      if (!Number.isFinite(num)) return false;
      if (rule.operator === 'gte') return effectivePrice >= num;
      if (rule.operator === 'lte') return effectivePrice <= num;
      if (rule.operator === 'neq') return effectivePrice !== num;
      return effectivePrice === num;
    }
    case 'badge': {
      const target = String(rule.value);
      const has = product.badges.includes(target as Product['badges'][number]);
      return rule.operator === 'neq' ? !has : has;
    }
    case 'tag': {
      const target = String(rule.value).toLowerCase();
      const tags = (product.tags ?? []).map((t) => t.toLowerCase());
      const has =
        rule.operator === 'contains'
          ? tags.some((t) => t.includes(target))
          : tags.includes(target);
      return rule.operator === 'neq' ? !has : has;
    }
    case 'inStock': {
      const want = Boolean(rule.value === true || rule.value === 'true');
      const actual = isProductAvailableInBranch(product, branchId);
      return rule.operator === 'neq' ? actual !== want : actual === want;
    }
    case 'hasDiscount': {
      const want = Boolean(rule.value === true || rule.value === 'true');
      const hasDiscount = typeof product.oldPrice === 'number' && product.oldPrice > effectivePrice;
      return rule.operator === 'neq' ? hasDiscount !== want : hasDiscount === want;
    }
    default:
      return false;
  }
}

export function evaluateCollectionAgainstProducts(
  spec: {
    id?: string | null;
    mode: CollectionMode;
    matchMode: CollectionMatchMode;
    rules: CollectionRule[];
    manualProductIds: string[];
    excludedProductIds: string[];
    pinnedProductIds: string[];
    branchIds: string[];
    schedule: CollectionSchedule;
  },
  products: Product[],
  popularityMap: Map<string, number>,
  opts: { branchId?: string; now?: Date } = {},
): CatalogCollectionPreview {
  const activeNow = isCollectionActiveAt(spec.schedule, opts.now);
  const branchAllowed =
    !opts.branchId ||
    opts.branchId === 'all' ||
    spec.branchIds.length === 0 ||
    spec.branchIds.includes(opts.branchId);

  if (!branchAllowed) {
    return {
      collectionId: spec.id ?? null,
      activeNow,
      totalMatched: 0,
      products: [],
    };
  }

  const excludedSet = new Set(spec.excludedProductIds);
  const manualSet = new Set(spec.manualProductIds);
  const pinnedOrder = new Map<string, number>();
  spec.pinnedProductIds.forEach((pid, idx) => pinnedOrder.set(pid, idx));

  const matched: Product[] = [];
  for (const prod of products) {
    if (excludedSet.has(prod.id)) continue;

    let include = false;
    const ruleMatched =
      spec.rules.length > 0
        ? spec.matchMode === 'any'
          ? spec.rules.some((r) => evaluateSingleRule(prod, r, opts.branchId))
          : spec.rules.every((r) => evaluateSingleRule(prod, r, opts.branchId))
        : false;

    if (spec.mode === 'manual') {
      include = manualSet.has(prod.id);
    } else if (spec.mode === 'auto') {
      include = ruleMatched;
    } else {
      // hybrid: manual OR rules (excluding excludedSet)
      include = manualSet.has(prod.id) || ruleMatched;
    }

    if (include) {
      matched.push(prod);
    }
  }

  matched.sort((a, b) => {
    const pinA = pinnedOrder.has(a.id) ? pinnedOrder.get(a.id)! : Number.MAX_SAFE_INTEGER;
    const pinB = pinnedOrder.has(b.id) ? pinnedOrder.get(b.id)! : Number.MAX_SAFE_INTEGER;
    if (pinA !== pinB) return pinA - pinB;

    const popA = popularityMap.get(a.id) ?? a.popularityScore ?? 0;
    const popB = popularityMap.get(b.id) ?? b.popularityScore ?? 0;
    if (popA !== popB) return popB - popA;

    const sortA = a.sortOrder ?? 1000;
    const sortB = b.sortOrder ?? 1000;
    if (sortA !== sortB) return sortA - sortB;
    return a.name.localeCompare(b.name, 'ru');
  });

  return {
    collectionId: spec.id ?? null,
    activeNow,
    totalMatched: matched.length,
    products: matched.map((p) => ({
      id: p.id,
      name: p.name,
      categoryId: p.categoryId,
      price: p.price,
      inStock: isProductAvailableInBranch(p, opts.branchId),
      pinned: pinnedOrder.has(p.id),
      popularityScore: popularityMap.get(p.id) ?? p.popularityScore ?? 0,
    })),
  };
}

// ---------------- COLLECTIONS CRUD (ARC-069, ARC-078) ----------------

export async function getPopularityScoreMap(db: PgQueryExecutor): Promise<Map<string, number>> {
  const res = await db.query<{ product_id: string; popularity_score: string | number }>(
    'SELECT product_id, popularity_score FROM product_popularity_stats',
  );
  const map = new Map<string, number>();
  for (const row of res.rows) {
    map.set(String(row.product_id), Number(row.popularity_score ?? 0));
  }
  return map;
}

export async function listCatalogCollections(
  db: PgQueryExecutor,
  opts: { onlyVisible?: boolean; branchId?: string } = {},
): Promise<CatalogCollectionRecord[]> {
  const [rowsRes, products, popMap] = await Promise.all([
    opts.onlyVisible
      ? db.query<Record<string, unknown>>(
          'SELECT * FROM catalog_collections WHERE visible = TRUE ORDER BY sort_order ASC, name ASC',
        )
      : db.query<Record<string, unknown>>(
          'SELECT * FROM catalog_collections ORDER BY sort_order ASC, name ASC',
        ),
    listProducts(db),
    getPopularityScoreMap(db),
  ]);

  const records = rowsRes.rows.map(mapCollectionRow);
  const filtered = opts.onlyVisible
    ? records.filter((col) => {
        if (!isCollectionActiveAt(col.schedule)) return false;
        if (opts.branchId && opts.branchId !== 'all' && col.branchIds.length > 0) {
          return col.branchIds.includes(opts.branchId);
        }
        return true;
      })
    : records;

  return filtered.map((col) => {
    const preview = evaluateCollectionAgainstProducts(col, products, popMap, {
      branchId: opts.branchId,
    });
    return {
      ...col,
      matchedCount: preview.totalMatched,
    };
  });
}

export async function getCatalogCollectionById(
  db: PgQueryExecutor,
  id: string,
): Promise<CatalogCollectionRecord | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM catalog_collections WHERE id = $1',
    [id],
  );
  return row ? mapCollectionRow(row) : null;
}

export async function createCatalogCollection(
  db: PgDatabase,
  input: {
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
  },
  actorName: string,
): Promise<
  | { ok: true; collection: CatalogCollectionRecord }
  | { ok: false; status: number; code: string; error: string }
> {
  const name = sanitizeString(input.name, 120);
  const slug = normalizeSlug(input.slug || name, 'col');
  const existingSlug = await db.queryOne<{ id: string }>(
    'SELECT id FROM catalog_collections WHERE slug = $1',
    [slug],
  );
  if (existingSlug) {
    return {
      ok: false,
      status: 409,
      code: 'COLLECTION_SLUG_EXISTS',
      error: `Подборка со slug «${slug}» уже существует.`,
    };
  }

  const id = `col-${crypto.randomUUID().slice(0, 10)}`;
  const nowStr = formatRuDateTime();
  const row = await db.queryOne<Record<string, unknown>>(
    `INSERT INTO catalog_collections
      (id, name, slug, description, mode, match_mode, rules_json, manual_product_ids_json, excluded_product_ids_json, pinned_product_ids_json, branch_ids_json, schedule_json, sort_order, visible, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
     RETURNING *`,
    [
      id,
      name,
      slug,
      sanitizeString(input.description ?? '', 600),
      input.mode,
      input.matchMode,
      JSON.stringify(input.rules ?? []),
      JSON.stringify(Array.from(new Set(input.manualProductIds ?? []))),
      JSON.stringify(Array.from(new Set(input.excludedProductIds ?? []))),
      JSON.stringify(Array.from(new Set(input.pinnedProductIds ?? []))),
      JSON.stringify(Array.from(new Set(input.branchIds ?? []))),
      JSON.stringify(input.schedule ?? DEFAULT_SCHEDULE),
      input.sortOrder ?? 100,
      input.visible ?? true,
      nowStr,
      nowStr,
    ],
  );

  await insertAppLog(db, 'AUDIT', 'Catalog:Collections', `${actorName} создал подборку «${name}» (${input.mode})`);
  const col = mapCollectionRow(row!);
  const [products, popMap] = await Promise.all([listProducts(db), getPopularityScoreMap(db)]);
  col.matchedCount = evaluateCollectionAgainstProducts(col, products, popMap).totalMatched;
  return { ok: true, collection: col };
}

export async function updateCatalogCollection(
  db: PgDatabase,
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
  actorName: string,
): Promise<
  | { ok: true; collection: CatalogCollectionRecord }
  | { ok: false; status: number; code: string; error: string }
> {
  const existing = await getCatalogCollectionById(db, id);
  if (!existing) {
    return { ok: false, status: 404, code: 'COLLECTION_NOT_FOUND', error: 'Подборка не найдена.' };
  }

  const nextName = patch.name !== undefined ? sanitizeString(patch.name, 120) : existing.name;
  const nextSlug =
    patch.slug !== undefined && patch.slug.trim()
      ? normalizeSlug(patch.slug, 'col')
      : existing.slug;

  if (nextSlug !== existing.slug) {
    const conflict = await db.queryOne<{ id: string }>(
      'SELECT id FROM catalog_collections WHERE slug = $1 AND id <> $2',
      [nextSlug, id],
    );
    if (conflict) {
      return {
        ok: false,
        status: 409,
        code: 'COLLECTION_SLUG_EXISTS',
        error: `Подборка со slug «${nextSlug}» уже существует.`,
      };
    }
  }

  const nowStr = formatRuDateTime();
  const row = await db.queryOne<Record<string, unknown>>(
    `UPDATE catalog_collections SET
      name = $2,
      slug = $3,
      description = $4,
      mode = $5,
      match_mode = $6,
      rules_json = $7,
      manual_product_ids_json = $8,
      excluded_product_ids_json = $9,
      pinned_product_ids_json = $10,
      branch_ids_json = $11,
      schedule_json = $12,
      sort_order = $13,
      visible = $14,
      updated_at = $15
     WHERE id = $1
     RETURNING *`,
    [
      id,
      nextName,
      nextSlug,
      patch.description !== undefined ? sanitizeString(patch.description, 600) : existing.description,
      patch.mode ?? existing.mode,
      patch.matchMode ?? existing.matchMode,
      JSON.stringify(patch.rules ?? existing.rules),
      JSON.stringify(Array.from(new Set(patch.manualProductIds ?? existing.manualProductIds))),
      JSON.stringify(Array.from(new Set(patch.excludedProductIds ?? existing.excludedProductIds))),
      JSON.stringify(Array.from(new Set(patch.pinnedProductIds ?? existing.pinnedProductIds))),
      JSON.stringify(Array.from(new Set(patch.branchIds ?? existing.branchIds))),
      JSON.stringify(patch.schedule ?? existing.schedule),
      patch.sortOrder ?? existing.sortOrder,
      patch.visible ?? existing.visible,
      nowStr,
    ],
  );

  await insertAppLog(db, 'AUDIT', 'Catalog:Collections', `${actorName} обновил подборку «${nextName}»`);
  const col = mapCollectionRow(row!);
  const [products, popMap] = await Promise.all([listProducts(db), getPopularityScoreMap(db)]);
  col.matchedCount = evaluateCollectionAgainstProducts(col, products, popMap).totalMatched;
  return { ok: true, collection: col };
}

export async function deleteCatalogCollection(
  db: PgDatabase,
  id: string,
  actorName: string,
): Promise<boolean> {
  const existing = await getCatalogCollectionById(db, id);
  if (!existing) return false;
  await db.query('DELETE FROM catalog_collections WHERE id = $1', [id]);
  await insertAppLog(db, 'AUDIT', 'Catalog:Collections', `${actorName} удалил подборку «${existing.name}»`);
  return true;
}

export async function previewCatalogCollection(
  db: PgQueryExecutor,
  input: {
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
  },
): Promise<CatalogCollectionPreview> {
  const existing = input.collectionId ? await getCatalogCollectionById(db, input.collectionId) : null;
  const [products, popMap] = await Promise.all([listProducts(db), getPopularityScoreMap(db)]);

  return evaluateCollectionAgainstProducts(
    {
      id: existing?.id ?? input.collectionId ?? null,
      mode: input.mode ?? existing?.mode ?? 'manual',
      matchMode: input.matchMode ?? existing?.matchMode ?? 'all',
      rules: input.rules ?? existing?.rules ?? [],
      manualProductIds: input.manualProductIds ?? existing?.manualProductIds ?? [],
      excludedProductIds: input.excludedProductIds ?? existing?.excludedProductIds ?? [],
      pinnedProductIds: input.pinnedProductIds ?? existing?.pinnedProductIds ?? [],
      branchIds: input.branchIds ?? existing?.branchIds ?? [],
      schedule: input.schedule ?? existing?.schedule ?? DEFAULT_SCHEDULE,
    },
    products,
    popMap,
    { branchId: input.branchId },
  );
}

// ---------------- SORTING & REAL SALES POPULARITY (ARC-075) ----------------

export async function getCatalogSortingConfig(
  db: PgQueryExecutor,
): Promise<CatalogSortingConfig> {
  const saved = await getAppSetting<Partial<CatalogSortingConfig> | null>(
    db,
    SORTING_SETTING_KEY,
    null,
  );
  return {
    ...DEFAULT_SORTING_CONFIG,
    ...(saved ?? {}),
    allowedSorts:
      Array.isArray(saved?.allowedSorts) && saved!.allowedSorts.length > 0
        ? saved!.allowedSorts
        : DEFAULT_SORTING_CONFIG.allowedSorts,
    categoryPinnedIds: saved?.categoryPinnedIds ?? {},
    branchSortOverrides: saved?.branchSortOverrides ?? {},
  };
}

export async function saveCatalogSortingConfig(
  db: PgDatabase,
  input: {
    defaultSort: CatalogSortOption;
    allowedSorts: CatalogSortOption[];
    categoryPinnedIds?: Record<string, string[]>;
    branchSortOverrides?: Record<string, Record<string, number>>;
  },
  actorName: string,
): Promise<CatalogSortingConfig> {
  const cur = await getCatalogSortingConfig(db);
  const allowed = Array.from(new Set<CatalogSortOption>([...input.allowedSorts, input.defaultSort]));
  const updated: CatalogSortingConfig = {
    defaultSort: input.defaultSort,
    allowedSorts: allowed,
    categoryPinnedIds: input.categoryPinnedIds ?? cur.categoryPinnedIds,
    branchSortOverrides: input.branchSortOverrides ?? cur.branchSortOverrides,
    updatedAt: formatRuDateTime(),
  };
  await setAppSetting(db, SORTING_SETTING_KEY, updated);
  await insertAppLog(
    db,
    'AUDIT',
    'Catalog:Sorting',
    `${actorName} обновил сортировку каталога (по умолчанию: ${updated.defaultSort})`,
  );
  return updated;
}

export async function recalculateProductPopularity(
  db: PgDatabase,
  actorName = 'System',
): Promise<{
  scannedOrders: number;
  updatedProducts: number;
  recalculatedAt: string;
  topProducts: ProductPopularityStatRecord[];
}> {
  const [products, orders] = await Promise.all([listProducts(db), listOrders(db)]);
  const productById = new Map(products.map((p) => [p.id, p]));

  const statsMap = new Map<
    string,
    {
      units: number;
      ordersCount: number;
      revenue: number;
      coPurchase: Map<string, number>;
    }
  >();

  for (const p of products) {
    statsMap.set(p.id, { units: 0, ordersCount: 0, revenue: 0, coPurchase: new Map() });
  }

  let scannedOrders = 0;
  for (const order of orders) {
    if (order.isTest) continue;
    if (order.status === 'CANCELLED') continue;
    scannedOrders += 1;

    const distinctInOrder = new Set<string>();
    for (const item of order.items) {
      if (!productById.has(item.productId)) continue;
      const entry = statsMap.get(item.productId);
      if (!entry) continue;
      const qty = Math.max(0, Number(item.quantity ?? 0));
      const unitPrice = Math.max(0, Number(item.unitPrice ?? 0));
      entry.units += qty;
      entry.revenue += qty * unitPrice;
      distinctInOrder.add(item.productId);
    }

    const orderProductIds = Array.from(distinctInOrder);
    for (const pid of orderProductIds) {
      const entry = statsMap.get(pid)!;
      entry.ordersCount += 1;
      for (const otherId of orderProductIds) {
        if (otherId === pid) continue;
        entry.coPurchase.set(otherId, (entry.coPurchase.get(otherId) ?? 0) + 1);
      }
    }
  }

  const nowStr = formatRuDateTime();
  const records: ProductPopularityStatRecord[] = [];

  await db.transaction(async (tx) => {
    await tx.query('DELETE FROM product_popularity_stats WHERE product_id NOT IN (SELECT id FROM products)');
    for (const [productId, st] of statsMap.entries()) {
      // Weighted real-sales popularity score: units * 10 + confirmedOrders * 25 + revenue / 250
      const score = Number((st.units * 10 + st.ordersCount * 25 + st.revenue / 250).toFixed(2));
      const coObj: Record<string, number> = {};
      const sortedCo = Array.from(st.coPurchase.entries()).sort((a, b) => b[1] - a[1]);
      for (const [oid, cnt] of sortedCo.slice(0, 20)) {
        coObj[oid] = cnt;
      }

      await tx.query(
        `INSERT INTO product_popularity_stats
          (product_id, confirmed_units_sold, confirmed_orders_count, confirmed_revenue, co_purchase_json, popularity_score, recalculated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (product_id) DO UPDATE SET
           confirmed_units_sold = EXCLUDED.confirmed_units_sold,
           confirmed_orders_count = EXCLUDED.confirmed_orders_count,
           confirmed_revenue = EXCLUDED.confirmed_revenue,
           co_purchase_json = EXCLUDED.co_purchase_json,
           popularity_score = EXCLUDED.popularity_score,
           recalculated_at = EXCLUDED.recalculated_at`,
        [
          productId,
          st.units,
          st.ordersCount,
          Number(st.revenue.toFixed(2)),
          JSON.stringify(coObj),
          score,
          nowStr,
        ],
      );

      records.push({
        productId,
        productName: productById.get(productId)?.name ?? productId,
        confirmedUnitsSold: st.units,
        confirmedOrdersCount: st.ordersCount,
        confirmedRevenue: Number(st.revenue.toFixed(2)),
        popularityScore: score,
        topCoPurchasedIds: sortedCo.slice(0, 5).map(([oid]) => oid),
        recalculatedAt: nowStr,
      });
    }
  });

  records.sort((a, b) => b.popularityScore - a.popularityScore);
  await insertAppLog(
    db,
    'INFO',
    'Catalog:Popularity',
    `${actorName} пересчитал рейтинг популярности по ${scannedOrders} подтверждённым заказам (${records.length} позиций)`,
  );

  return {
    scannedOrders,
    updatedProducts: records.length,
    recalculatedAt: nowStr,
    topProducts: records.slice(0, 20),
  };
}

export async function listProductPopularityStats(
  db: PgQueryExecutor,
): Promise<ProductPopularityStatRecord[]> {
  const [products, res] = await Promise.all([
    listProducts(db),
    db.query<Record<string, unknown>>(
      'SELECT * FROM product_popularity_stats ORDER BY popularity_score DESC',
    ),
  ]);
  const productById = new Map(products.map((p) => [p.id, p]));
  return res.rows
    .filter((r) => productById.has(String(r.product_id)))
    .map((r) => {
      const co = safeParseJson<Record<string, number>>(r.co_purchase_json, {});
      const topCo = Object.entries(co)
        .filter(([k]) => productById.has(k))
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([k]) => k);
      const pid = String(r.product_id);
      return {
        productId: pid,
        productName: productById.get(pid)?.name ?? pid,
        confirmedUnitsSold: Number(r.confirmed_units_sold ?? 0),
      confirmedOrdersCount: Number(r.confirmed_orders_count ?? 0),
      confirmedRevenue: Number(r.confirmed_revenue ?? 0),
      popularityScore: Number(r.popularity_score ?? 0),
      topCoPurchasedIds: topCo,
      recalculatedAt: String(r.recalculated_at ?? ''),
    };
  });
}

// ---------------- 3 INDEPENDENT RECOMMENDATION ENGINES (ARC-079) ----------------

export async function getRecommendationsConfig(
  db: PgQueryExecutor,
): Promise<CatalogRecommendationsConfig> {
  const saved = await getAppSetting<Partial<CatalogRecommendationsConfig> | null>(
    db,
    RECOMMENDATIONS_SETTING_KEY,
    null,
  );
  return {
    similar: { ...DEFAULT_RECOMMENDATIONS_CONFIG.similar, ...(saved?.similar ?? {}) },
    related: { ...DEFAULT_RECOMMENDATIONS_CONFIG.related, ...(saved?.related ?? {}) },
    cart: { ...DEFAULT_RECOMMENDATIONS_CONFIG.cart, ...(saved?.cart ?? {}) },
    updatedAt: saved?.updatedAt ?? null,
  };
}

export async function saveRecommendationsConfig(
  db: PgDatabase,
  patch: Partial<{
    similar: RecommendationEngineRuleConfig;
    related: RecommendationEngineRuleConfig;
    cart: RecommendationEngineRuleConfig;
  }>,
  actorName: string,
): Promise<CatalogRecommendationsConfig> {
  const current = await getRecommendationsConfig(db);
  const next: CatalogRecommendationsConfig = {
    similar: patch.similar ? { ...current.similar, ...patch.similar } : current.similar,
    related: patch.related ? { ...current.related, ...patch.related } : current.related,
    cart: patch.cart ? { ...current.cart, ...patch.cart } : current.cart,
    updatedAt: formatRuDateTime(),
  };
  await setAppSetting(db, RECOMMENDATIONS_SETTING_KEY, next);
  await insertAppLog(
    db,
    'AUDIT',
    'Catalog:Recommendations',
    `${actorName} обновил правила рекомендаций (похожие / связанные / корзина)`,
  );
  return next;
}

export async function resolveRecommendations(
  db: PgQueryExecutor,
  opts: {
    kind: RecommendationKind;
    productId?: string;
    cartProductIds?: string[];
    branchId?: string;
    limit?: number;
  },
): Promise<ResolvedRecommendationsResult> {
  const [cfg, products, popRows] = await Promise.all([
    getRecommendationsConfig(db),
    listProducts(db),
    db.query<Record<string, unknown>>('SELECT * FROM product_popularity_stats'),
  ]);

  const rule = cfg[opts.kind];
  const limit = Math.max(1, Math.min(16, opts.limit ?? rule.maxItems ?? 4));
  if (!rule.enabled) {
    return { kind: opts.kind, source: 'disabled', items: [] };
  }

  const productById = new Map(products.map((p) => [p.id, p]));
  const popularityMap = new Map<string, number>();
  const coPurchaseMap = new Map<string, Record<string, number>>();
  for (const r of popRows.rows) {
    const pid = String(r.product_id);
    popularityMap.set(pid, Number(r.popularity_score ?? 0));
    coPurchaseMap.set(pid, safeParseJson<Record<string, number>>(r.co_purchase_json, {}));
  }

  const excludedIds = new Set<string>();
  if (opts.productId) excludedIds.add(opts.productId);
  for (const cid of opts.cartProductIds ?? []) excludedIds.add(cid);

  const isEligible = (p: Product): boolean => {
    if (excludedIds.has(p.id)) return false;
    if (!isProductAvailableInBranch(p, opts.branchId)) return false;
    if (rule.minPrice !== null && p.price < rule.minPrice) return false;
    if (rule.maxPrice !== null && p.price > rule.maxPrice) return false;
    return true;
  };

  const picked: { product: Product; reason: string }[] = [];
  const pickedIds = new Set<string>();
  const pushUnique = (p: Product | undefined, reason: string) => {
    if (!p || pickedIds.has(p.id) || !isEligible(p)) return;
    if (picked.length >= limit) return;
    pickedIds.add(p.id);
    picked.push({ product: p, reason });
  };

  if (opts.kind === 'similar') {
    const anchor = opts.productId ? productById.get(opts.productId) : undefined;
    // 1. Manual similar overrides for this product
    if (anchor && Array.isArray(rule.manualMap[anchor.id])) {
      for (const targetId of rule.manualMap[anchor.id]) {
        pushUnique(productById.get(targetId), 'manual_similar');
      }
    }
    // 2. Same primary category sorted by closest price + real popularity
    if (anchor && rule.useSameCategory && picked.length < limit) {
      const sameCat = products
        .filter((p) => p.categoryId === anchor.categoryId && isEligible(p) && !pickedIds.has(p.id))
        .sort((a, b) => {
          const diffA = Math.abs(a.price - anchor.price);
          const diffB = Math.abs(b.price - anchor.price);
          if (diffA !== diffB) return diffA - diffB;
          return (popularityMap.get(b.id) ?? 0) - (popularityMap.get(a.id) ?? 0);
        });
      for (const p of sameCat) pushUnique(p, 'same_category');
    }
  } else if (opts.kind === 'related') {
    const anchor = opts.productId ? productById.get(opts.productId) : undefined;
    // 1. Manual related overrides (both engine manualMap and product.upsellProductIds)
    if (anchor) {
      const manualIds = [
        ...(rule.manualMap[anchor.id] ?? []),
        ...(anchor.upsellProductIds ?? []),
      ];
      for (const targetId of manualIds) {
        pushUnique(productById.get(targetId), 'manual_related');
      }
    }
    // 2. Real co-purchase affinity from confirmed orders
    if (anchor && rule.useCoPurchase && picked.length < limit) {
      const co = coPurchaseMap.get(anchor.id) ?? {};
      const coSorted = Object.entries(co).sort((a, b) => b[1] - a[1]);
      for (const [otherId] of coSorted) {
        pushUnique(productById.get(otherId), 'co_purchase');
      }
    }
    // 3. Global related picks if configured
    for (const gid of rule.globalProductIds) {
      pushUnique(productById.get(gid), 'global_related');
    }
  } else {
    // 'cart' recommendations — completely independent from 'similar', zero hardcoded 490!
    const cartIds = opts.cartProductIds ?? [];
    // 1. Explicit per-product cart upsells from cart.manualMap + upsellProductIds
    for (const cid of cartIds) {
      for (const targetId of rule.manualMap[cid] ?? []) {
        pushUnique(productById.get(targetId), 'cart_manual_for_item');
      }
      const itemProd = productById.get(cid);
      for (const upId of itemProd?.upsellProductIds ?? []) {
        pushUnique(productById.get(upId), 'product_upsell');
      }
    }
    // 2. Admin-configured global cart recommendation products
    for (const gid of rule.globalProductIds) {
      pushUnique(productById.get(gid), 'cart_global_product');
    }
    // 3. Real co-purchase affinity across all items currently in cart
    if (rule.useCoPurchase && cartIds.length > 0 && picked.length < limit) {
      const aggregateCo = new Map<string, number>();
      for (const cid of cartIds) {
        const co = coPurchaseMap.get(cid) ?? {};
        for (const [otherId, count] of Object.entries(co)) {
          aggregateCo.set(otherId, (aggregateCo.get(otherId) ?? 0) + count);
        }
      }
      const sorted = Array.from(aggregateCo.entries()).sort((a, b) => b[1] - a[1]);
      for (const [otherId] of sorted) {
        pushUnique(productById.get(otherId), 'cart_co_purchase');
      }
    }
    // 4. Admin-configured global cart recommendation categories (e.g. drinks / sauces / desserts)
    if (rule.globalCategoryIds.length > 0 && picked.length < limit) {
      const catSet = new Set(rule.globalCategoryIds);
      const fromCats = products
        .filter((p) => catSet.has(p.categoryId) && isEligible(p) && !pickedIds.has(p.id))
        .sort((a, b) => (popularityMap.get(b.id) ?? 0) - (popularityMap.get(a.id) ?? 0));
      for (const p of fromCats) pushUnique(p, 'cart_global_category');
    }
  }

  // Optional popularity fallback (governed strictly by rule.fallbackToPopular, no price hardcoding)
  if (rule.fallbackToPopular && picked.length < limit) {
    const byPopularity = products
      .filter((p) => isEligible(p) && !pickedIds.has(p.id))
      .sort((a, b) => (popularityMap.get(b.id) ?? 0) - (popularityMap.get(a.id) ?? 0));
    for (const p of byPopularity) pushUnique(p, 'popular_fallback');
  }

  return {
    kind: opts.kind,
    source: picked.length > 0 ? picked[0].reason : 'empty',
    items: picked.map(({ product, reason }) => ({
      productId: product.id,
      name: product.name,
      price: product.price,
      categoryId: product.categoryId,
      reason,
      popularityScore: popularityMap.get(product.id) ?? 0,
    })),
  };
}
