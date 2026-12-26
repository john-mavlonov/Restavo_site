import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import type {
  BulkProductExecuteResult,
  BulkProductExecuteRow,
  BulkProductOperationInput,
  BulkProductPreviewResult,
  BulkProductPreviewRow,
  CatalogImportConflictPolicy,
  CatalogImportFieldKey,
  CatalogImportJobRecord,
  CatalogImportPreviewResult,
  CatalogImportPreviewRow,
  CatalogIoFormat,
  CatalogYmlFeedConfigView,
  EntityDependencyItem,
  EntityDependencyMap,
  Product,
  ProductBadge,
} from '../../types/domain.ts';
import type { PgDatabase, PgQueryExecutor } from '../pg/client.ts';
import {
  getAppSetting,
  getProductById,
  insertAppLog,
  listBranches,
  listCategories,
  listModifierGroups,
  listOrders,
  listProducts,
  listPromotions,
  replaceCategories,
  replaceProducts,
  setAppSetting,
} from '../db.ts';
import {
  getRecommendationsConfig,
  listCatalogCollections,
  normalizeSlug,
  saveRecommendationsConfig,
} from './catalogMerchandisingEngine.ts';
import { sanitizeString } from './sanitize.ts';
import {
  buildVaultAad,
  decryptWithVaultKey,
  encryptWithVaultKey,
  getVaultMeta,
  maskSecretPreview,
} from './secretVault.ts';

const YML_FEED_SETTING_KEY = 'catalog_yml_feed_config';

interface StoredYmlFeedConfig {
  enabled: boolean;
  requireToken: boolean;
  tokenEnc: string;
  shopName: string;
  companyName: string;
  siteUrl: string;
  includeOutOfStock: boolean;
  updatedAt: string | null;
}

const DEFAULT_YML_CONFIG: StoredYmlFeedConfig = {
  enabled: true,
  requireToken: false,
  tokenEnc: '',
  shopName: 'Restavo Delivery',
  companyName: 'Restavo',
  siteUrl: 'https://restavo.local',
  includeOutOfStock: false,
  updatedAt: null,
};

function formatRuDateTime(date = new Date()): string {
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${d}.${m}.${date.getFullYear()} ${hh}:${mm}`;
}

function escapeXml(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(raw: string): string {
  return String(raw ?? '')
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

function csvSafeCell(value: unknown): string {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",;\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

// ---------------- GOVERNED DELETION WITH DEPENDENCY MAP (ARC-067) ----------------

export async function getProductDependencies(
  db: PgQueryExecutor,
  productId: string,
): Promise<EntityDependencyMap | null> {
  const product = await getProductById(db, productId);
  if (!product) return null;

  const [collections, promotions, recs, orders, posRes] = await Promise.all([
    listCatalogCollections(db),
    listPromotions(db),
    getRecommendationsConfig(db),
    listOrders(db),
    db.query<{ provider: string; external_sku: string }>(
      'SELECT provider, external_sku FROM pos_sku_mappings WHERE product_id = $1',
      [productId],
    ),
  ]);

  const refCols = collections.filter(
    (c) =>
      c.manualProductIds.includes(productId) ||
      c.pinnedProductIds.includes(productId) ||
      c.excludedProductIds.includes(productId),
  );
  const refPromos = promotions.filter((p) => p.giftProductId === productId);
  const refRecEngines: string[] = [];
  (['similar', 'related', 'cart'] as const).forEach((k) => {
    const r = recs[k];
    const inManual =
      Boolean(r.manualMap[productId]?.length) ||
      Object.values(r.manualMap).some((arr) => arr.includes(productId));
    if (inManual || r.globalProductIds.includes(productId)) {
      refRecEngines.push(k);
    }
  });

  const histOrders = orders.filter((o) => o.items.some((it) => it.productId === productId));

  const dependencies: EntityDependencyItem[] = [
    {
      kind: 'collections',
      label: 'Подборки витрины',
      count: refCols.length,
      blocking: false,
      samples: refCols.slice(0, 5).map((c) => c.name),
    },
    {
      kind: 'promotions',
      label: 'Акции (подарок / механики)',
      count: refPromos.length,
      blocking: false,
      samples: refPromos.slice(0, 5).map((p) => p.title),
    },
    {
      kind: 'recommendations',
      label: 'Правила рекомендаций',
      count: refRecEngines.length,
      blocking: false,
      samples: refRecEngines,
    },
    {
      kind: 'pos_mappings',
      label: 'Сопоставления POS SKU',
      count: posRes.rows.length,
      blocking: false,
      samples: posRes.rows.slice(0, 5).map((r) => `${r.provider}: ${r.external_sku}`),
    },
    {
      kind: 'historical_orders',
      label: 'Исторические заказы (снимки сохраняются)',
      count: histOrders.length,
      blocking: false,
      samples: histOrders.slice(0, 5).map((o) => o.orderNumber),
    },
  ];

  return {
    entityType: 'product',
    entityId: product.id,
    entityName: product.name,
    canDeleteDirectly: true,
    requiresTargetCategory: false,
    dependencies,
  };
}

export async function deleteProductGoverned(
  db: PgDatabase,
  productId: string,
  actorName: string,
): Promise<
  | { ok: true; deletedId: string; preservedOrdersCount: number; cleanedReferences: number }
  | { ok: false; status: number; code: string; error: string }
> {
  const deps = await getProductDependencies(db, productId);
  if (!deps) {
    return { ok: false, status: 404, code: 'PRODUCT_NOT_FOUND', error: 'Товар не найден.' };
  }

  let cleanedReferences = 0;

  // Clean up collection references
  const cols = await listCatalogCollections(db);
  for (const col of cols) {
    const nextManual = col.manualProductIds.filter((id) => id !== productId);
    const nextPinned = col.pinnedProductIds.filter((id) => id !== productId);
    const nextExcluded = col.excludedProductIds.filter((id) => id !== productId);
    if (
      nextManual.length !== col.manualProductIds.length ||
      nextPinned.length !== col.pinnedProductIds.length ||
      nextExcluded.length !== col.excludedProductIds.length
    ) {
      cleanedReferences += 1;
      await db.query(
        `UPDATE catalog_collections
         SET manual_product_ids_json = $2, pinned_product_ids_json = $3, excluded_product_ids_json = $4
         WHERE id = $1`,
        [col.id, JSON.stringify(nextManual), JSON.stringify(nextPinned), JSON.stringify(nextExcluded)],
      );
    }
  }

  // Clean up recommendations references
  const recs = await getRecommendationsConfig(db);
  let recChanged = false;
  for (const key of ['similar', 'related', 'cart'] as const) {
    const cfg = recs[key];
    if (cfg.globalProductIds.includes(productId)) {
      cfg.globalProductIds = cfg.globalProductIds.filter((id) => id !== productId);
      recChanged = true;
      cleanedReferences += 1;
    }
    if (cfg.manualMap[productId]) {
      delete cfg.manualMap[productId];
      recChanged = true;
      cleanedReferences += 1;
    }
    for (const [k, arr] of Object.entries(cfg.manualMap)) {
      if (arr.includes(productId)) {
        cfg.manualMap[k] = arr.filter((id) => id !== productId);
        recChanged = true;
        cleanedReferences += 1;
      }
    }
  }
  if (recChanged) {
    await saveRecommendationsConfig(db, recs, actorName);
  }

  // Clean up upsell references on other products and remove product
  const allProducts = await listProducts(db);
  const remaining = allProducts
    .filter((p) => p.id !== productId)
    .map((p) =>
      p.upsellProductIds.includes(productId)
        ? { ...p, upsellProductIds: p.upsellProductIds.filter((id) => id !== productId) }
        : p,
    );
  await replaceProducts(db, remaining);
  await db.query('DELETE FROM product_popularity_stats WHERE product_id = $1', [productId]);

  const preservedOrdersCount =
    deps.dependencies.find((d) => d.kind === 'historical_orders')?.count ?? 0;

  await insertAppLog(
    db,
    'AUDIT',
    'Catalog:Delete',
    `${actorName} удалил товар «${deps.entityName}» (очищено связей: ${cleanedReferences}, снимки в ${preservedOrdersCount} заказах сохранены)`,
  );

  return {
    ok: true,
    deletedId: productId,
    preservedOrdersCount,
    cleanedReferences,
  };
}

export async function getCategoryDependencies(
  db: PgQueryExecutor,
  categoryId: string,
): Promise<EntityDependencyMap | null> {
  const [categories, products, collections, promotions, orders] = await Promise.all([
    listCategories(db),
    listProducts(db),
    listCatalogCollections(db),
    listPromotions(db),
    listOrders(db),
  ]);

  const category = categories.find((c) => c.id === categoryId);
  if (!category) return null;

  const catProducts = products.filter((p) => p.categoryId === categoryId);
  const catProductIds = new Set(catProducts.map((p) => p.id));
  const refCols = collections.filter((c) =>
    c.rules.some((r) => r.field === 'categoryId' && String(r.value) === categoryId),
  );
  const refPromos = promotions.filter((p) => p.categoryIds.includes(categoryId));
  const histOrders = orders.filter((o) => o.items.some((it) => catProductIds.has(it.productId)));

  const dependencies: EntityDependencyItem[] = [
    {
      kind: 'products',
      label: 'Товары в основной категории',
      count: catProducts.length,
      blocking: catProducts.length > 0,
      samples: catProducts.slice(0, 6).map((p) => p.name),
    },
    {
      kind: 'collections',
      label: 'Автоподборки с фильтром по категории',
      count: refCols.length,
      blocking: false,
      samples: refCols.slice(0, 5).map((c) => c.name),
    },
    {
      kind: 'promotions',
      label: 'Акции, привязанные к категории',
      count: refPromos.length,
      blocking: false,
      samples: refPromos.slice(0, 5).map((p) => p.title),
    },
    {
      kind: 'historical_orders',
      label: 'Исторические заказы с блюдами категории (сохраняются)',
      count: histOrders.length,
      blocking: false,
      samples: histOrders.slice(0, 5).map((o) => o.orderNumber),
    },
  ];

  return {
    entityType: 'category',
    entityId: category.id,
    entityName: category.name,
    canDeleteDirectly: catProducts.length === 0,
    requiresTargetCategory: catProducts.length > 0,
    dependencies,
  };
}

export async function deleteCategoryGoverned(
  db: PgDatabase,
  categoryId: string,
  targetCategoryId: string | undefined,
  actorName: string,
): Promise<
  | { ok: true; deletedId: string; transferredProductsCount: number; targetCategoryId: string | null }
  | { ok: false; status: number; code: string; error: string }
> {
  const [categories, products] = await Promise.all([listCategories(db), listProducts(db)]);
  const category = categories.find((c) => c.id === categoryId);
  if (!category) {
    return { ok: false, status: 404, code: 'CATEGORY_NOT_FOUND', error: 'Категория не найдена.' };
  }

  const catProducts = products.filter((p) => p.categoryId === categoryId);
  const cleanTarget = (targetCategoryId ?? '').trim();

  if (catProducts.length > 0) {
    if (!cleanTarget) {
      return {
        ok: false,
        status: 422,
        code: 'CATEGORY_HAS_PRODUCTS_TRANSFER_REQUIRED',
        error: `Нельзя удалить категорию «${category.name}»: в ней ${catProducts.length} товаров. Выберите целевую категорию для переноса.`,
      };
    }
    if (cleanTarget === categoryId) {
      return {
        ok: false,
        status: 422,
        code: 'INVALID_TARGET_CATEGORY',
        error: 'Целевая категория для переноса не может совпадать с удаляемой.',
      };
    }
    const targetExists = categories.some((c) => c.id === cleanTarget);
    if (!targetExists) {
      return {
        ok: false,
        status: 404,
        code: 'TARGET_CATEGORY_NOT_FOUND',
        error: 'Выбранная целевая категория для переноса не найдена.',
      };
    }

    const updatedProducts = products.map((p) =>
      p.categoryId === categoryId ? { ...p, categoryId: cleanTarget } : p,
    );
    await replaceProducts(db, updatedProducts);
  }

  const nextCategories = categories
    .filter((c) => c.id !== categoryId)
    .map((c, idx) => ({ ...c, sortOrder: idx + 1 }));
  await replaceCategories(db, nextCategories);

  await insertAppLog(
    db,
    'AUDIT',
    'Catalog:Delete',
    `${actorName} удалил категорию «${category.name}»${catProducts.length > 0 ? ` с переносом ${catProducts.length} товаров в ${cleanTarget}` : ''}`,
  );

  return {
    ok: true,
    deletedId: categoryId,
    transferredProductsCount: catProducts.length,
    targetCategoryId: catProducts.length > 0 ? cleanTarget : null,
  };
}

// ---------------- BULK PRODUCT OPERATIONS WITH PREVIEW & ROW REPORT (ARC-070) ----------------

function roundPrice(raw: number, step: 1 | 5 | 10 | 50 = 1): number {
  const safe = Math.max(1, raw);
  return Math.max(1, Math.round(safe / step) * step);
}

export async function previewBulkProductOperation(
  db: PgQueryExecutor,
  input: BulkProductOperationInput,
): Promise<BulkProductPreviewResult> {
  const [products, categories, modifierGroups, branches] = await Promise.all([
    listProducts(db),
    listCategories(db),
    listModifierGroups(db),
    listBranches(db),
  ]);

  const productMap = new Map(products.map((p) => [p.id, p]));
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const modGroupMap = new Map(modifierGroups.map((m) => [m.id, m]));
  const branchMap = new Map(branches.map((b) => [b.id, b]));

  const rows: BulkProductPreviewRow[] = [];
  const uniqueIds = Array.from(new Set(input.productIds));

  for (const pid of uniqueIds) {
    const prod = productMap.get(pid);
    if (!prod) {
      rows.push({
        productId: pid,
        productName: pid,
        willChange: false,
        conflict: 'Товар не найден в каталоге',
        beforeSummary: '—',
        afterSummary: '—',
      });
      continue;
    }

    switch (input.operation) {
      case 'adjust_price_percent': {
        const pct = Number(input.percent ?? 0);
        const step = input.roundStep ?? 1;
        const nextPrice = roundPrice(prod.price * (1 + pct / 100), step);
        rows.push({
          productId: prod.id,
          productName: prod.name,
          willChange: nextPrice !== prod.price,
          beforeSummary: `${prod.price} ₽`,
          afterSummary: `${nextPrice} ₽`,
        });
        break;
      }
      case 'set_price': {
        const target = Number(input.price ?? 0);
        const invalid = !Number.isFinite(target) || target < 1;
        rows.push({
          productId: prod.id,
          productName: prod.name,
          willChange: !invalid && Math.round(target) !== prod.price,
          conflict: invalid ? 'Некорректная целевая цена' : undefined,
          beforeSummary: `${prod.price} ₽`,
          afterSummary: invalid ? '—' : `${Math.round(target)} ₽`,
        });
        break;
      }
      case 'set_category': {
        const targetCat = input.categoryId ? categoryMap.get(input.categoryId) : undefined;
        const currentCat = categoryMap.get(prod.categoryId);
        rows.push({
          productId: prod.id,
          productName: prod.name,
          willChange: Boolean(targetCat && prod.categoryId !== targetCat.id),
          conflict: !targetCat ? 'Целевая категория не найдена' : undefined,
          beforeSummary: currentCat?.name ?? prod.categoryId,
          afterSummary: targetCat?.name ?? '—',
        });
        break;
      }
      case 'set_in_stock': {
        const want = Boolean(input.inStock);
        rows.push({
          productId: prod.id,
          productName: prod.name,
          willChange: prod.inStock !== want,
          beforeSummary: prod.inStock ? 'В наличии' : 'Стоп-лист',
          afterSummary: want ? 'В наличии' : 'Стоп-лист',
        });
        break;
      }
      case 'set_branch_stock': {
        const branch = input.branchId ? branchMap.get(input.branchId) : undefined;
        const want = Boolean(input.inStock);
        const existingOv = prod.branchOverrides.find((o) => o.branchId === input.branchId);
        const curInStock = existingOv ? existingOv.inStock : prod.inStock;
        rows.push({
          productId: prod.id,
          productName: prod.name,
          willChange: Boolean(branch && curInStock !== want),
          conflict: !branch ? 'Филиал не найден' : undefined,
          beforeSummary: `${branch?.name ?? input.branchId ?? '—'}: ${curInStock ? 'В наличии' : 'Стоп'}`,
          afterSummary: `${branch?.name ?? input.branchId ?? '—'}: ${want ? 'В наличии' : 'Стоп'}`,
        });
        break;
      }
      case 'add_badge': {
        const badge = input.badge;
        const already = badge ? prod.badges.includes(badge) : false;
        rows.push({
          productId: prod.id,
          productName: prod.name,
          willChange: Boolean(badge && !already),
          conflict: !badge ? 'Не указан бейдж' : undefined,
          beforeSummary: prod.badges.join(', ') || 'нет',
          afterSummary: badge ? Array.from(new Set([...prod.badges, badge])).join(', ') : '—',
        });
        break;
      }
      case 'remove_badge': {
        const badge = input.badge;
        const has = badge ? prod.badges.includes(badge) : false;
        rows.push({
          productId: prod.id,
          productName: prod.name,
          willChange: Boolean(badge && has),
          conflict: !badge ? 'Не указан бейдж' : undefined,
          beforeSummary: prod.badges.join(', ') || 'нет',
          afterSummary: badge ? prod.badges.filter((b) => b !== badge).join(', ') || 'нет' : '—',
        });
        break;
      }
      case 'assign_modifier_group': {
        const grp = input.modifierGroupId ? modGroupMap.get(input.modifierGroupId) : undefined;
        const has = grp ? prod.modifierGroupIds.includes(grp.id) : false;
        rows.push({
          productId: prod.id,
          productName: prod.name,
          willChange: Boolean(grp && !has),
          conflict: !grp ? 'Группа модификаторов не найдена' : undefined,
          beforeSummary: `${prod.modifierGroupIds.length} групп`,
          afterSummary: grp ? `${has ? prod.modifierGroupIds.length : prod.modifierGroupIds.length + 1} групп (+${grp.name})` : '—',
        });
        break;
      }
      case 'remove_modifier_group': {
        const grp = input.modifierGroupId ? modGroupMap.get(input.modifierGroupId) : undefined;
        const has = grp ? prod.modifierGroupIds.includes(grp.id) : false;
        rows.push({
          productId: prod.id,
          productName: prod.name,
          willChange: Boolean(grp && has),
          conflict: !grp ? 'Группа модификаторов не найдена' : undefined,
          beforeSummary: `${prod.modifierGroupIds.length} групп`,
          afterSummary: grp ? `${has ? prod.modifierGroupIds.length - 1 : prod.modifierGroupIds.length} групп (-${grp.name})` : '—',
        });
        break;
      }
      case 'delete_products': {
        rows.push({
          productId: prod.id,
          productName: prod.name,
          willChange: true,
          beforeSummary: `${prod.price} ₽ (${prod.inStock ? 'в наличии' : 'стоп'})`,
          afterSummary: 'Будет удалён (снимки в заказах сохранятся)',
        });
        break;
      }
    }
  }

  return {
    operation: input.operation,
    totalSelected: uniqueIds.length,
    willChangeCount: rows.filter((r) => r.willChange && !r.conflict).length,
    conflictsCount: rows.filter((r) => Boolean(r.conflict)).length,
    rows,
  };
}

export async function executeBulkProductOperation(
  db: PgDatabase,
  input: BulkProductOperationInput,
  actorName: string,
): Promise<BulkProductExecuteResult> {
  const preview = await previewBulkProductOperation(db, input);

  if (input.operation === 'delete_products') {
    const resultRows: BulkProductExecuteRow[] = [];
    for (const row of preview.rows) {
      if (row.conflict) {
        resultRows.push({
          productId: row.productId,
          productName: row.productName,
          ok: false,
          beforeSummary: row.beforeSummary,
          afterSummary: row.afterSummary,
          error: row.conflict,
        });
        continue;
      }
      const del = await deleteProductGoverned(db, row.productId, actorName);
      if (del.ok) {
        resultRows.push({
          productId: row.productId,
          productName: row.productName,
          ok: true,
          beforeSummary: row.beforeSummary,
          afterSummary: 'Удалён',
        });
      } else {
        resultRows.push({
          productId: row.productId,
          productName: row.productName,
          ok: false,
          beforeSummary: row.beforeSummary,
          afterSummary: row.afterSummary,
          error: del.error,
        });
      }
    }
    return {
      operation: input.operation,
      totalSelected: preview.totalSelected,
      succeededCount: resultRows.filter((r) => r.ok).length,
      failedCount: resultRows.filter((r) => !r.ok).length,
      rows: resultRows,
    };
  }

  const products = await listProducts(db);
  const previewById = new Map(preview.rows.map((r) => [r.productId, r]));
  const resultRows: BulkProductExecuteRow[] = [];

  const updatedProducts = products.map((prod) => {
    const pv = previewById.get(prod.id);
    if (!pv) return prod;
    if (pv.conflict) return prod;

    switch (input.operation) {
      case 'adjust_price_percent': {
        const nextPrice = roundPrice(prod.price * (1 + Number(input.percent ?? 0) / 100), input.roundStep ?? 1);
        return { ...prod, price: nextPrice };
      }
      case 'set_price':
        return { ...prod, price: Math.max(1, Math.round(Number(input.price ?? prod.price))) };
      case 'set_category':
        return input.categoryId ? { ...prod, categoryId: input.categoryId } : prod;
      case 'set_in_stock':
        return { ...prod, inStock: Boolean(input.inStock) };
      case 'set_branch_stock': {
        if (!input.branchId) return prod;
        const exists = prod.branchOverrides.some((o) => o.branchId === input.branchId);
        const nextOverrides = exists
          ? prod.branchOverrides.map((o) =>
              o.branchId === input.branchId ? { ...o, inStock: Boolean(input.inStock) } : o,
            )
          : [...prod.branchOverrides, { branchId: input.branchId, inStock: Boolean(input.inStock) }];
        return { ...prod, branchOverrides: nextOverrides };
      }
      case 'add_badge':
        return input.badge
          ? { ...prod, badges: Array.from(new Set([...prod.badges, input.badge])) }
          : prod;
      case 'remove_badge':
        return input.badge
          ? { ...prod, badges: prod.badges.filter((b) => b !== input.badge) }
          : prod;
      case 'assign_modifier_group':
        return input.modifierGroupId
          ? {
              ...prod,
              modifierGroupIds: Array.from(new Set([...prod.modifierGroupIds, input.modifierGroupId])),
            }
          : prod;
      case 'remove_modifier_group':
        return input.modifierGroupId
          ? {
              ...prod,
              modifierGroupIds: prod.modifierGroupIds.filter((g) => g !== input.modifierGroupId),
            }
          : prod;
      default:
        return prod;
    }
  });

  await replaceProducts(db, updatedProducts);

  for (const pv of preview.rows) {
    resultRows.push({
      productId: pv.productId,
      productName: pv.productName,
      ok: !pv.conflict,
      beforeSummary: pv.beforeSummary,
      afterSummary: pv.conflict ? pv.beforeSummary : pv.afterSummary,
      error: pv.conflict,
    });
  }

  const succeededCount = resultRows.filter((r) => r.ok).length;
  const failedCount = resultRows.filter((r) => !r.ok).length;

  await insertAppLog(
    db,
    'AUDIT',
    'Catalog:BulkOps',
    `${actorName} выполнил массовую операцию ${input.operation}: успешно ${succeededCount}, ошибок ${failedCount}`,
  );

  return {
    operation: input.operation,
    totalSelected: preview.totalSelected,
    succeededCount,
    failedCount,
    rows: resultRows,
  };
}

// ---------------- 4-FORMAT CATALOG IMPORT & EXPORT (CSV / XLSX / YML / JSON) (ARC-080) ----------------

const EXPORT_COLUMNS = [
  'externalId',
  'name',
  'categoryId',
  'price',
  'oldPrice',
  'weightGrams',
  'kcal',
  'protein',
  'fat',
  'carbs',
  'shortDescription',
  'ingredients',
  'inStock',
  'badges',
  'tags',
  'image',
] as const;

const COLUMN_ALIASES: Record<string, string[]> = {
  externalId: ['externalId', 'external_id', 'id', 'sku', 'артикул', 'код'],
  name: ['name', 'title', 'название', 'блюдо', 'товар', 'наименование'],
  categoryId: ['categoryId', 'category_id', 'category', 'categoryName', 'категория', 'раздел'],
  price: ['price', 'цена', 'стоимость'],
  oldPrice: ['oldPrice', 'old_price', 'старая цена', 'цена до скидки'],
  weightGrams: ['weightGrams', 'weight_grams', 'weight', 'вес', 'вес (г)', 'граммовка'],
  kcal: ['kcal', 'calories', 'ккал', 'калории', 'калорийность', 'энергия'],
  protein: ['protein', 'proteins', 'белки', 'белки (г)', 'б'],
  fat: ['fat', 'fats', 'жиры', 'жиры (г)', 'ж'],
  carbs: ['carbs', 'carbohydrates', 'углеводы', 'углеводы (г)', 'у'],
  shortDescription: ['shortDescription', 'short_description', 'description', 'описание'],
  ingredients: ['ingredients', 'состав'],
  inStock: ['inStock', 'in_stock', 'available', 'наличие', 'в наличии'],
  badges: ['badges', 'метки', 'бейджи'],
  tags: ['tags', 'теги'],
  image: ['image', 'photo', 'picture', 'imageUrl', 'фото', 'изображение', 'картинка'],
};

function parseNumericCell(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  const cleaned = String(raw)
    .replace(/[\s\u00A0]+/g, '')
    .replace(/(₽|руб\.?|р\.?|ккал|kcal|г\.?|гр\.?)$/i, '')
    .replace(',', '.')
    .trim();
  if (!cleaned) return undefined;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : undefined;
}

export async function getYmlFeedConfigView(
  db: PgQueryExecutor,
): Promise<CatalogYmlFeedConfigView> {
  const saved = await getAppSetting<Partial<StoredYmlFeedConfig> | null>(
    db,
    YML_FEED_SETTING_KEY,
    null,
  );
  const cfg: StoredYmlFeedConfig = { ...DEFAULT_YML_CONFIG, ...(saved ?? {}) };
  const aad = buildVaultAad('catalog', 'yml_feed', 'access_token');
  const plain = cfg.tokenEnc ? decryptWithVaultKey(cfg.tokenEnc, aad) ?? '' : '';

  return {
    enabled: cfg.enabled,
    requireToken: cfg.requireToken,
    hasToken: Boolean(plain),
    tokenPreview: plain ? maskSecretPreview(plain) : '',
    shopName: cfg.shopName,
    companyName: cfg.companyName,
    siteUrl: cfg.siteUrl,
    includeOutOfStock: cfg.includeOutOfStock,
    feedPath: '/api/v1/public/catalog.yml',
    updatedAt: cfg.updatedAt,
  };
}

export async function saveYmlFeedConfig(
  db: PgDatabase,
  input: {
    enabled: boolean;
    requireToken: boolean;
    rotateToken?: boolean;
    accessToken?: string;
    shopName?: string;
    companyName?: string;
    siteUrl?: string;
    includeOutOfStock?: boolean;
  },
  actorName: string,
): Promise<{ config: CatalogYmlFeedConfigView; generatedToken?: string }> {
  const saved = await getAppSetting<Partial<StoredYmlFeedConfig> | null>(
    db,
    YML_FEED_SETTING_KEY,
    null,
  );
  const cur: StoredYmlFeedConfig = { ...DEFAULT_YML_CONFIG, ...(saved ?? {}) };

  let nextTokenEnc = cur.tokenEnc;
  let generatedToken: string | undefined;

  if (input.rotateToken || (input.requireToken && !cur.tokenEnc && !input.accessToken)) {
    generatedToken = `yml_${crypto.randomBytes(20).toString('hex')}`;
    const vaultMeta = await getVaultMeta(db);
    const aad = buildVaultAad('catalog', 'yml_feed', 'access_token');
    nextTokenEnc = encryptWithVaultKey(generatedToken, aad, vaultMeta.activeKeyVersion);
  } else if (input.accessToken && input.accessToken.trim()) {
    const vaultMeta = await getVaultMeta(db);
    const aad = buildVaultAad('catalog', 'yml_feed', 'access_token');
    nextTokenEnc = encryptWithVaultKey(input.accessToken.trim(), aad, vaultMeta.activeKeyVersion);
  }

  const next: StoredYmlFeedConfig = {
    enabled: input.enabled,
    requireToken: input.requireToken,
    tokenEnc: nextTokenEnc,
    shopName: sanitizeString(input.shopName ?? cur.shopName, 120) || DEFAULT_YML_CONFIG.shopName,
    companyName:
      sanitizeString(input.companyName ?? cur.companyName, 120) || DEFAULT_YML_CONFIG.companyName,
    siteUrl: sanitizeString(input.siteUrl ?? cur.siteUrl, 300) || DEFAULT_YML_CONFIG.siteUrl,
    includeOutOfStock: input.includeOutOfStock ?? cur.includeOutOfStock,
    updatedAt: formatRuDateTime(),
  };

  await setAppSetting(db, YML_FEED_SETTING_KEY, next);
  await insertAppLog(
    db,
    'AUDIT',
    'Catalog:YML',
    `${actorName} обновил настройки YML-фида (enabled=${next.enabled}, requireToken=${next.requireToken})`,
  );

  return {
    config: await getYmlFeedConfigView(db),
    generatedToken,
  };
}

export async function verifyYmlFeedAccess(
  db: PgQueryExecutor,
  providedToken: string,
): Promise<{ allowed: true; cfg: StoredYmlFeedConfig } | { allowed: false; status: number; error: string }> {
  const saved = await getAppSetting<Partial<StoredYmlFeedConfig> | null>(
    db,
    YML_FEED_SETTING_KEY,
    null,
  );
  const cfg: StoredYmlFeedConfig = { ...DEFAULT_YML_CONFIG, ...(saved ?? {}) };
  if (!cfg.enabled) {
    return { allowed: false, status: 404, error: 'YML-фид каталога отключён.' };
  }
  if (cfg.requireToken) {
    const aad = buildVaultAad('catalog', 'yml_feed', 'access_token');
    const expected = cfg.tokenEnc ? decryptWithVaultKey(cfg.tokenEnc, aad) ?? '' : '';
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(String(providedToken ?? ''), 'utf8');
    if (!expected || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { allowed: false, status: 401, error: 'Недействительный токен доступа к YML-фиду.' };
    }
  }
  return { allowed: true, cfg };
}

export async function exportCatalog(
  db: PgQueryExecutor,
  format: CatalogIoFormat,
  opts: { includeOutOfStock?: boolean } = {},
): Promise<{ filename: string; contentType: string; buffer: Buffer }> {
  const [productsAll, categories, ymlCfgView] = await Promise.all([
    listProducts(db),
    listCategories(db),
    getYmlFeedConfigView(db),
  ]);

  const products =
    opts.includeOutOfStock === false ? productsAll.filter((p) => p.inStock) : productsAll;

  if (format === 'json') {
    const payload = {
      exportedAt: new Date().toISOString(),
      categories: categories.map((c) => ({
        id: c.id,
        name: c.name,
        slug: c.slug,
        description: c.description ?? '',
        image: c.coverImage ?? '',
      })),
      products: products.map((p) => ({
        externalId: p.externalId || p.id,
        id: p.id,
        name: p.name,
        categoryId: p.categoryId,
        price: p.price,
        oldPrice: p.oldPrice ?? null,
        weightGrams: p.weightGrams,
        kcal: p.kcal ?? 0,
        protein: p.protein ?? 0,
        fat: p.fat ?? 0,
        carbs: p.carbs ?? 0,
        shortDescription: p.shortDescription,
        ingredients: p.ingredients,
        inStock: p.inStock,
        badges: p.badges,
        tags: p.tags ?? [],
        image: p.image ?? '',
      })),
    };
    return {
      filename: 'restavo-catalog.json',
      contentType: 'application/json; charset=utf-8',
      buffer: Buffer.from(JSON.stringify(payload, null, 2), 'utf8'),
    };
  }

  if (format === 'csv') {
    const header = EXPORT_COLUMNS.join(';');
    const lines = products.map((p) =>
      [
        p.externalId || p.id,
        p.name,
        p.categoryId,
        p.price,
        p.oldPrice ?? '',
        p.weightGrams,
        p.kcal ?? 0,
        p.protein ?? 0,
        p.fat ?? 0,
        p.carbs ?? 0,
        p.shortDescription,
        p.ingredients,
        p.inStock ? 'true' : 'false',
        p.badges.join(','),
        (p.tags ?? []).join(','),
        p.image ?? '',
      ]
        .map(csvSafeCell)
        .join(';'),
    );
    const bom = '\uFEFF';
    return {
      filename: 'restavo-catalog.csv',
      contentType: 'text/csv; charset=utf-8',
      buffer: Buffer.from(`${bom}${header}\n${lines.join('\n')}`, 'utf8'),
    };
  }

  if (format === 'xlsx') {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Restavo';
    workbook.created = new Date();
    const sheet = workbook.addWorksheet('Catalog');
    sheet.columns = EXPORT_COLUMNS.map((col) => ({
      header: col,
      key: col,
      width: col === 'name' || col === 'shortDescription' ? 28 : 18,
    }));
    for (const p of products) {
      sheet.addRow({
        externalId: p.externalId || p.id,
        name: p.name,
        categoryId: p.categoryId,
        price: p.price,
        oldPrice: p.oldPrice ?? '',
        weightGrams: p.weightGrams,
        kcal: p.kcal ?? 0,
        protein: p.protein ?? 0,
        fat: p.fat ?? 0,
        carbs: p.carbs ?? 0,
        shortDescription: p.shortDescription,
        ingredients: p.ingredients,
        inStock: p.inStock ? 'true' : 'false',
        badges: p.badges.join(','),
        tags: (p.tags ?? []).join(','),
        image: p.image ?? '',
      });
    }
    const rawBuf = await workbook.xlsx.writeBuffer();
    return {
      filename: 'restavo-catalog.xlsx',
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(rawBuf),
    };
  }

  // YML (Yandex Market Language XML)
  const dateStr = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const catIdNumMap = new Map<string, number>();
  categories.forEach((c, idx) => catIdNumMap.set(c.id, idx + 1));

  const catXml = categories
    .map(
      (c) =>
        `      <category id="${catIdNumMap.get(c.id)}" externalId="${escapeXml(c.id)}">${escapeXml(c.name)}</category>`,
    )
    .join('\n');

  const offersXml = products
    .map((p) => {
      const extId = p.externalId || p.id;
      const catNum = catIdNumMap.get(p.categoryId) ?? 1;
      const lines = [
        `      <offer id="${escapeXml(extId)}" available="${p.inStock ? 'true' : 'false'}">`,
        `        <name>${escapeXml(p.name)}</name>`,
        `        <price>${p.price}</price>`,
        ...(p.oldPrice && p.oldPrice > p.price ? [`        <oldprice>${p.oldPrice}</oldprice>`] : []),
        `        <currencyId>RUR</currencyId>`,
        `        <categoryId>${catNum}</categoryId>`,
        `        <param name="categorySlug">${escapeXml(p.categoryId)}</param>`,
        `        <param name="weightGrams">${p.weightGrams}</param>`,
        ...(p.kcal ? [`        <param name="kcal">${p.kcal}</param>`] : []),
        ...(p.protein ? [`        <param name="protein">${p.protein}</param>`] : []),
        ...(p.fat ? [`        <param name="fat">${p.fat}</param>`] : []),
        ...(p.carbs ? [`        <param name="carbs">${p.carbs}</param>`] : []),
        ...(p.shortDescription
          ? [`        <description>${escapeXml(p.shortDescription)}</description>`]
          : []),
        ...(p.ingredients
          ? [`        <param name="ingredients">${escapeXml(p.ingredients)}</param>`]
          : []),
        ...(p.badges.length > 0
          ? [`        <param name="badges">${escapeXml(p.badges.join(','))}</param>`]
          : []),
        ...(p.tags && p.tags.length > 0
          ? [`        <param name="tags">${escapeXml(p.tags.join(','))}</param>`]
          : []),
        ...(p.image ? [`        <picture>${escapeXml(p.image)}</picture>`] : []),
        `      </offer>`,
      ];
      return lines.join('\n');
    })
    .join('\n');

  const xml = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<yml_catalog date="${dateStr}">`,
    `  <shop>`,
    `    <name>${escapeXml(ymlCfgView.shopName)}</name>`,
    `    <company>${escapeXml(ymlCfgView.companyName)}</company>`,
    `    <url>${escapeXml(ymlCfgView.siteUrl)}</url>`,
    `    <currencies>`,
    `      <currency id="RUR" rate="1"/>`,
    `    </currencies>`,
    `    <categories>`,
    catXml,
    `    </categories>`,
    `    <offers>`,
    offersXml,
    `    </offers>`,
    `  </shop>`,
    `</yml_catalog>`,
  ].join('\n');

  return {
    filename: 'restavo-catalog.yml',
    contentType: 'application/xml; charset=utf-8',
    buffer: Buffer.from(xml, 'utf8'),
  };
}

interface ImportedCategoryStub {
  id?: string;
  name: string;
  slug?: string;
  description?: string;
  image?: string;
}

interface NormalizedImportRow {
  rowIndex: number;
  externalId: string;
  name: string;
  categoryId: string;
  price: number;
  oldPrice?: number;
  weightGrams?: number;
  kcal?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
  shortDescription?: string;
  ingredients?: string;
  inStock?: boolean;
  badges?: ProductBadge[];
  tags?: string[];
  image?: string;
  parseError?: string;
}

function parseCsvText(rawText: string): { columns: string[]; records: Record<string, string>[] } {
  const text = rawText.replace(/^\uFEFF/, '').trim();
  if (!text) return { columns: [], records: [] };

  const firstLine = text.split(/\r?\n/)[0] ?? '';
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';

  const rows: string[][] = [];
  let curRow: string[] = [];
  let curCell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        curCell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        curCell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      curRow.push(curCell.trim());
      curCell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      curRow.push(curCell.trim());
      if (curRow.some((c) => c.length > 0)) rows.push(curRow);
      curRow = [];
      curCell = '';
    } else {
      curCell += ch;
    }
  }
  curRow.push(curCell.trim());
  if (curRow.some((c) => c.length > 0)) rows.push(curRow);

  if (rows.length === 0) return { columns: [], records: [] };
  const columns = rows[0].map((c) => c.trim());
  const records = rows.slice(1).map((vals) => {
    const obj: Record<string, string> = {};
    columns.forEach((col, idx) => {
      obj[col] = vals[idx] ?? '';
    });
    return obj;
  });
  return { columns, records };
}

function parseYmlText(xml: string): {
  columns: string[];
  records: Record<string, string>[];
  categories: ImportedCategoryStub[];
} {
  const catNumToExternal = new Map<string, string>();
  const categories: ImportedCategoryStub[] = [];
  const catRe = /<category\s+([^>]+)>([\s\S]*?)<\/category>/gi;
  let cm: RegExpExecArray | null;
  while ((cm = catRe.exec(xml)) !== null) {
    const attrs = cm[1];
    const catName = unescapeXml((cm[2] ?? '').trim());
    const idMatch = attrs.match(/id="([^"]+)"/i);
    const extMatch = attrs.match(/externalId="([^"]+)"/i);
    if (idMatch) {
      const extId = unescapeXml(extMatch ? extMatch[1] : idMatch[1]);
      catNumToExternal.set(idMatch[1], extId);
      if (catName) {
        categories.push({ id: extId, name: catName });
      }
    }
  }

  const records: Record<string, string>[] = [];
  const offerRe = /<offer\s+([^>]+)>([\s\S]*?)<\/offer>/gi;
  let om: RegExpExecArray | null;
  while ((om = offerRe.exec(xml)) !== null) {
    const attrs = om[1];
    const body = om[2];
    const idMatch = attrs.match(/id="([^"]+)"/i);
    const availMatch = attrs.match(/available="([^"]+)"/i);

    const tagVal = (tag: string): string => {
      const m = body.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      return m ? unescapeXml(m[1].trim()) : '';
    };
    const paramVal = (name: string): string => {
      const m = body.match(new RegExp(`<param[^>]*name="${name}"[^>]*>([\\s\\S]*?)<\\/param>`, 'i'));
      return m ? unescapeXml(m[1].trim()) : '';
    };

    const rawCatNum = tagVal('categoryId');
    const resolvedCategory = paramVal('categorySlug') || catNumToExternal.get(rawCatNum) || rawCatNum;

    records.push({
      externalId: unescapeXml(idMatch?.[1] ?? ''),
      name: tagVal('name'),
      categoryId: resolvedCategory,
      price: tagVal('price'),
      oldPrice: tagVal('oldprice'),
      weightGrams: paramVal('weightGrams') || tagVal('weight'),
      kcal: paramVal('kcal') || paramVal('calories'),
      protein: paramVal('protein'),
      fat: paramVal('fat'),
      carbs: paramVal('carbs'),
      shortDescription: tagVal('description'),
      ingredients: paramVal('ingredients'),
      inStock: availMatch ? availMatch[1] : 'true',
      badges: paramVal('badges'),
      tags: paramVal('tags'),
      image: tagVal('picture'),
    });
  }

  return { columns: [...EXPORT_COLUMNS], records, categories };
}

async function parseImportInput(
  format: CatalogIoFormat,
  content: string,
  isBase64: boolean,
  columnMapping?: Record<string, string>,
): Promise<{
  detectedColumns: string[];
  rows: NormalizedImportRow[];
  importedCategories: ImportedCategoryStub[];
}> {
  let detectedColumns: string[] = [];
  let rawRecords: Record<string, unknown>[] = [];
  let importedCategories: ImportedCategoryStub[] = [];

  if (format === 'csv') {
    const text = isBase64 ? Buffer.from(content, 'base64').toString('utf8') : content;
    const parsed = parseCsvText(text);
    detectedColumns = parsed.columns;
    rawRecords = parsed.records;
  } else if (format === 'yml') {
    const text = isBase64 ? Buffer.from(content, 'base64').toString('utf8') : content;
    const parsed = parseYmlText(text);
    detectedColumns = parsed.columns;
    rawRecords = parsed.records;
    importedCategories = parsed.categories;
  } else if (format === 'json') {
    const text = isBase64 ? Buffer.from(content, 'base64').toString('utf8') : content;
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { categories?: unknown }).categories)) {
      importedCategories = ((parsed as { categories: unknown[] }).categories)
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c) => ({
          id: c.id ? sanitizeString(String(c.id), 80) : undefined,
          name: sanitizeString(String(c.name ?? ''), 120),
          slug: c.slug ? sanitizeString(String(c.slug), 80) : undefined,
          description: c.description ? sanitizeString(String(c.description), 400) : undefined,
          image: c.image ? sanitizeString(String(c.image), 500) : undefined,
        }))
        .filter((c) => Boolean(c.name));
    }
    const arr = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { products?: unknown }).products)
        ? (parsed as { products: unknown[] }).products
        : [];
    rawRecords = arr.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
    if (rawRecords.length > 0) {
      detectedColumns = Object.keys(rawRecords[0]);
    }
  } else if (format === 'xlsx') {
    const buf = Buffer.from(content, 'base64');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const sheet = wb.worksheets[0];
    if (sheet) {
      const headerRow = sheet.getRow(1);
      const colNames: string[] = [];
      headerRow.eachCell((cell, colNumber) => {
        colNames[colNumber - 1] = String(cell.value ?? '').trim();
      });
      detectedColumns = colNames.filter(Boolean);
      sheet.eachRow((row, rowNumber) => {
        if (rowNumber === 1) return;
        const obj: Record<string, unknown> = {};
        let hasAny = false;
        colNames.forEach((colName, idx) => {
          if (!colName) return;
          const cellVal = row.getCell(idx + 1).value;
          const primitive =
            cellVal && typeof cellVal === 'object' && 'text' in cellVal
              ? String((cellVal as { text: unknown }).text)
              : cellVal;
          if (primitive !== null && primitive !== undefined && String(primitive).trim() !== '') {
            hasAny = true;
          }
          obj[colName] = primitive ?? '';
        });
        if (hasAny) rawRecords.push(obj);
      });
    }
  }

  const pick = (rec: Record<string, unknown>, field: string): unknown => {
    const mappedCol = columnMapping?.[field];
    if (mappedCol && mappedCol in rec) return rec[mappedCol];
    if (field in rec) return rec[field];
    const aliases = COLUMN_ALIASES[field] ?? [field];
    const lowerAliases = new Set(aliases.map((a) => a.toLowerCase()));
    for (const [k, v] of Object.entries(rec)) {
      if (lowerAliases.has(k.trim().toLowerCase())) return v;
    }
    return undefined;
  };

  const validBadges = new Set<ProductBadge>(['hit', 'new', 'spicy', 'veg']);
  const rows: NormalizedImportRow[] = rawRecords.map((rec, idx) => {
    const externalId = sanitizeString(String(pick(rec, 'externalId') ?? ''), 120);
    const name = sanitizeString(String(pick(rec, 'name') ?? ''), 160);
    const categoryId = sanitizeString(String(pick(rec, 'categoryId') ?? ''), 120);
    const priceNum = parseNumericCell(pick(rec, 'price'));
    const priceRaw = priceNum ?? NaN;
    const oldPriceNum = parseNumericCell(pick(rec, 'oldPrice'));
    const weightParsed = parseNumericCell(pick(rec, 'weightGrams'));
    const weightNum = weightParsed !== undefined ? Math.max(0, Math.round(weightParsed)) : undefined;
    const kcalParsed = parseNumericCell(pick(rec, 'kcal'));
    const kcalNum = kcalParsed !== undefined ? Math.max(0, Math.round(kcalParsed)) : undefined;
    const proteinParsed = parseNumericCell(pick(rec, 'protein'));
    const proteinNum = proteinParsed !== undefined ? Math.max(0, Math.round(proteinParsed * 10) / 10) : undefined;
    const fatParsed = parseNumericCell(pick(rec, 'fat'));
    const fatNum = fatParsed !== undefined ? Math.max(0, Math.round(fatParsed * 10) / 10) : undefined;
    const carbsParsed = parseNumericCell(pick(rec, 'carbs'));
    const carbsNum = carbsParsed !== undefined ? Math.max(0, Math.round(carbsParsed * 10) / 10) : undefined;

    const inStockRaw = pick(rec, 'inStock');
    let inStock: boolean | undefined;
    if (inStockRaw !== undefined && String(inStockRaw).trim() !== '') {
      const lowered = String(inStockRaw).trim().toLowerCase();
      inStock = lowered === 'true' || lowered === '1' || lowered === 'да' || lowered === 'yes';
    }

    const badgesRaw = pick(rec, 'badges');
    const badgesList = Array.isArray(badgesRaw)
      ? badgesRaw.map(String)
      : typeof badgesRaw === 'string' && badgesRaw.trim()
        ? badgesRaw.split(',').map((s) => s.trim())
        : undefined;
    const badges = badgesList
      ? (badgesList.filter((b): b is ProductBadge => validBadges.has(b as ProductBadge)))
      : undefined;

    const tagsRaw = pick(rec, 'tags');
    const tags = Array.isArray(tagsRaw)
      ? tagsRaw.map((t) => sanitizeString(String(t), 40)).filter(Boolean)
      : typeof tagsRaw === 'string' && tagsRaw.trim()
        ? tagsRaw
            .split(',')
            .map((t) => sanitizeString(t, 40))
            .filter(Boolean)
        : undefined;

    let parseError: string | undefined;
    if (!name) parseError = 'Отсутствует название блюда (name).';
    else if (!Number.isFinite(priceRaw) || priceRaw <= 0) parseError = 'Некорректная цена (price > 0).';

    return {
      rowIndex: idx + 1,
      externalId: externalId || normalizeSlug(name, 'ext'),
      name,
      categoryId,
      price: Number.isFinite(priceRaw) ? Math.round(priceRaw) : 0,
      oldPrice:
        oldPriceNum !== undefined && Number.isFinite(oldPriceNum) && oldPriceNum > 0
          ? Math.round(oldPriceNum)
          : undefined,
      weightGrams: Number.isFinite(weightNum ?? NaN) ? weightNum : undefined,
      kcal: kcalNum,
      protein: proteinNum,
      fat: fatNum,
      carbs: carbsNum,
      shortDescription:
        pick(rec, 'shortDescription') !== undefined
          ? sanitizeString(String(pick(rec, 'shortDescription')), 400)
          : undefined,
      ingredients:
        pick(rec, 'ingredients') !== undefined
          ? sanitizeString(String(pick(rec, 'ingredients')), 600)
          : undefined,
      inStock,
      badges,
      tags,
      image:
        pick(rec, 'image') !== undefined ? sanitizeString(String(pick(rec, 'image')), 500) : undefined,
      parseError,
    };
  });

  return { detectedColumns, rows, importedCategories };
}

function buildCategoryResolver(
  existingCategories: Awaited<ReturnType<typeof listCategories>>,
  importedCategories: ImportedCategoryStub[],
) {
  const nextCategories = [...existingCategories];
  const byId = new Map<string, string>();
  const bySlug = new Map<string, string>();
  const byName = new Map<string, string>();

  const indexCategory = (c: { id: string; slug: string; name: string }) => {
    byId.set(c.id, c.id);
    if (c.slug) bySlug.set(c.slug.toLowerCase(), c.id);
    if (c.name) byName.set(c.name.trim().toLowerCase(), c.id);
  };
  nextCategories.forEach(indexCategory);

  let createdCategoriesCount = 0;

  const ensureCategory = (rawRef: string, stub?: ImportedCategoryStub): string => {
    const trimmed = rawRef.trim();
    const lookupKey = trimmed.toLowerCase();
    const matched =
      byId.get(trimmed) ??
      bySlug.get(lookupKey) ??
      byName.get(lookupKey) ??
      (stub?.id ? byId.get(stub.id) : undefined) ??
      (stub?.slug ? bySlug.get(stub.slug.toLowerCase()) : undefined) ??
      (stub?.name ? byName.get(stub.name.trim().toLowerCase()) : undefined);
    if (matched) return matched;

    const label = (stub?.name || trimmed || 'Новая категория').slice(0, 120);
    const slug = stub?.slug || normalizeSlug(label, 'cat');
    const newId =
      stub?.id && !byId.has(stub.id)
        ? stub.id
        : !byId.has(`cat-${slug}`)
          ? `cat-${slug}`
          : `cat-${slug}-${crypto.randomUUID().slice(0, 4)}`;

    const created = {
      id: newId,
      name: label,
      slug,
      description: stub?.description ?? '',
      coverImage: stub?.image || undefined,
      sortOrder: nextCategories.length + 1,
      visible: true,
      schedule: {
        enabled: false,
        days: [1, 2, 3, 4, 5, 6, 7],
        startTime: '00:00',
        endTime: '23:59',
        label: '',
      },
      groupModifierIds: [],
    };
    nextCategories.push(created);
    indexCategory(created);
    createdCategoriesCount += 1;
    return created.id;
  };

  // Pre-register categories explicitly listed in JSON/YML file
  const stubById = new Map<string, ImportedCategoryStub>();
  for (const stub of importedCategories) {
    if (stub.id) stubById.set(stub.id, stub);
    if (stub.name) {
      ensureCategory(stub.id || stub.name, stub);
    }
  }

  return {
    nextCategories,
    getCreatedCount: () => createdCategoriesCount,
    resolveOrCreate(rawCategory: string, fallbackCategoryId: string): string {
      const cleaned = rawCategory.trim();
      if (!cleaned) return fallbackCategoryId;
      return ensureCategory(cleaned, stubById.get(cleaned));
    },
  };
}

export async function previewCatalogImport(
  db: PgQueryExecutor,
  input: {
    format: CatalogIoFormat;
    content: string;
    isBase64?: boolean;
    conflictPolicy: CatalogImportConflictPolicy;
    columnMapping?: Record<string, string>;
  },
): Promise<CatalogImportPreviewResult> {
  const [products, categories] = await Promise.all([listProducts(db), listCategories(db)]);
  const { detectedColumns, rows, importedCategories } = await parseImportInput(
    input.format,
    input.content,
    Boolean(input.isBase64),
    input.columnMapping,
  );

  const byExternalId = new Map<string, Product>();
  for (const p of products) {
    if (p.externalId) byExternalId.set(p.externalId, p);
    byExternalId.set(p.id, p);
  }
  const defaultCatId = categories[0]?.id ?? 'cat-rolls';
  const catResolver = buildCategoryResolver(categories, importedCategories);

  const previewRows: CatalogImportPreviewRow[] = rows.map((r) => {
    if (r.parseError) {
      return {
        rowIndex: r.rowIndex,
        externalId: r.externalId,
        name: r.name,
        categoryId: r.categoryId || defaultCatId,
        price: r.price,
        action: 'error',
        error: r.parseError,
      };
    }

    const matched = byExternalId.get(r.externalId);
    const resolvedCat = catResolver.resolveOrCreate(r.categoryId, matched?.categoryId ?? defaultCatId);

    if (matched) {
      if (input.conflictPolicy === 'create_only') {
        return {
          rowIndex: r.rowIndex,
          externalId: r.externalId,
          name: r.name,
          categoryId: resolvedCat,
          price: r.price,
          action: 'skip',
          matchedProductId: matched.id,
        };
      }
      return {
        rowIndex: r.rowIndex,
        externalId: r.externalId,
        name: r.name,
        categoryId: resolvedCat,
        price: r.price,
        action: 'update',
        matchedProductId: matched.id,
      };
    }

    if (input.conflictPolicy === 'update_only') {
      return {
        rowIndex: r.rowIndex,
        externalId: r.externalId,
        name: r.name,
        categoryId: resolvedCat,
        price: r.price,
        action: 'skip',
      };
    }

    return {
      rowIndex: r.rowIndex,
      externalId: r.externalId,
      name: r.name,
      categoryId: resolvedCat,
      price: r.price,
      action: 'create',
    };
  });

  return {
    format: input.format,
    conflictPolicy: input.conflictPolicy,
    detectedColumns,
    totalRows: previewRows.length,
    createCount: previewRows.filter((r) => r.action === 'create').length,
    updateCount: previewRows.filter((r) => r.action === 'update').length,
    skipCount: previewRows.filter((r) => r.action === 'skip').length,
    errorCount: previewRows.filter((r) => r.action === 'error').length,
    createdCategoriesCount: catResolver.getCreatedCount(),
    rows: previewRows,
  };
}

export async function executeCatalogImport(
  db: PgDatabase,
  input: {
    format: CatalogIoFormat;
    content: string;
    isBase64?: boolean;
    conflictPolicy: CatalogImportConflictPolicy;
    columnMapping?: Record<string, string>;
    selectedFields?: CatalogImportFieldKey[];
  },
  actorName: string,
): Promise<{ job: CatalogImportJobRecord; preview: CatalogImportPreviewResult }> {
  const [products, categories] = await Promise.all([listProducts(db), listCategories(db)]);
  const { detectedColumns, rows, importedCategories } = await parseImportInput(
    input.format,
    input.content,
    Boolean(input.isBase64),
    input.columnMapping,
  );

  const selectedSet =
    input.selectedFields && input.selectedFields.length > 0
      ? new Set<CatalogImportFieldKey>(input.selectedFields)
      : null;
  const allowField = (f: CatalogImportFieldKey) => !selectedSet || selectedSet.has(f);

  const defaultCatId = categories[0]?.id ?? 'cat-rolls';
  const catResolver = buildCategoryResolver(categories, importedCategories);
  const nextProducts = [...products];
  const indexByExternalId = new Map<string, number>();
  nextProducts.forEach((p, idx) => {
    if (p.externalId) indexByExternalId.set(p.externalId, idx);
    indexByExternalId.set(p.id, idx);
  });

  let createdCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  const errors: { rowIndex: number; externalId: string; message: string }[] = [];
  const previewRows: CatalogImportPreviewRow[] = [];

  for (const r of rows) {
    if (r.parseError) {
      errors.push({ rowIndex: r.rowIndex, externalId: r.externalId, message: r.parseError });
      previewRows.push({
        rowIndex: r.rowIndex,
        externalId: r.externalId,
        name: r.name,
        categoryId: r.categoryId || defaultCatId,
        price: r.price,
        action: 'error',
        error: r.parseError,
      });
      continue;
    }

    const existingIdx = indexByExternalId.get(r.externalId);
    if (existingIdx !== undefined) {
      const existing = nextProducts[existingIdx];
      if (input.conflictPolicy === 'create_only') {
        skippedCount += 1;
        previewRows.push({
          rowIndex: r.rowIndex,
          externalId: r.externalId,
          name: r.name,
          categoryId: existing.categoryId,
          price: r.price,
          action: 'skip',
          matchedProductId: existing.id,
        });
        continue;
      }

      const resolvedCat = allowField('categoryId')
        ? catResolver.resolveOrCreate(r.categoryId, existing.categoryId)
        : existing.categoryId;

      const merged: Product = {
        ...existing,
        externalId: r.externalId,
        name: allowField('name') ? r.name : existing.name,
        categoryId: resolvedCat,
        price: allowField('price') ? r.price : existing.price,
        oldPrice:
          allowField('oldPrice') && r.oldPrice !== undefined ? r.oldPrice : existing.oldPrice,
        weightGrams:
          allowField('weightGrams') && r.weightGrams !== undefined
            ? r.weightGrams
            : existing.weightGrams,
        kcal: allowField('kcal') && r.kcal !== undefined ? r.kcal : existing.kcal,
        protein: allowField('protein') && r.protein !== undefined ? r.protein : existing.protein,
        fat: allowField('fat') && r.fat !== undefined ? r.fat : existing.fat,
        carbs: allowField('carbs') && r.carbs !== undefined ? r.carbs : existing.carbs,
        shortDescription:
          allowField('shortDescription') && r.shortDescription !== undefined
            ? r.shortDescription
            : existing.shortDescription,
        ingredients:
          allowField('ingredients') && r.ingredients !== undefined
            ? r.ingredients
            : existing.ingredients,
        inStock: allowField('inStock') && r.inStock !== undefined ? r.inStock : existing.inStock,
        badges: allowField('badges') && r.badges !== undefined ? r.badges : existing.badges,
        tags: allowField('tags') && r.tags !== undefined ? r.tags : existing.tags,
        image: allowField('image') && r.image ? r.image : existing.image,
      };
      nextProducts[existingIdx] = merged;
      updatedCount += 1;
      previewRows.push({
        rowIndex: r.rowIndex,
        externalId: r.externalId,
        name: merged.name,
        categoryId: merged.categoryId,
        price: merged.price,
        action: 'update',
        matchedProductId: existing.id,
      });
      continue;
    }

    if (input.conflictPolicy === 'update_only') {
      skippedCount += 1;
      previewRows.push({
        rowIndex: r.rowIndex,
        externalId: r.externalId,
        name: r.name,
        categoryId: r.categoryId || defaultCatId,
        price: r.price,
        action: 'skip',
      });
      continue;
    }

    const newId = `prod-${crypto.randomUUID().slice(0, 8)}`;
    const resolvedCat = catResolver.resolveOrCreate(r.categoryId, defaultCatId);
    const created: Product = {
      id: newId,
      externalId: r.externalId,
      categoryId: resolvedCat,
      name: r.name,
      slug: `${normalizeSlug(r.name, 'item')}-${newId.slice(-4)}`,
      shortDescription: r.shortDescription ?? '',
      fullDescription: r.shortDescription ?? '',
      ingredients: r.ingredients ?? '',
      allergens: [],
      image: r.image || undefined,
      price: r.price,
      oldPrice: r.oldPrice,
      weightGrams: r.weightGrams ?? 250,
      kcal: r.kcal ?? 0,
      protein: r.protein ?? 0,
      fat: r.fat ?? 0,
      carbs: r.carbs ?? 0,
      badges: r.badges ?? [],
      tags: r.tags ?? [],
      inStock: r.inStock ?? true,
      modifierGroupIds: [],
      upsellProductIds: [],
      branchOverrides: [],
    };
    const newIdx = nextProducts.length;
    nextProducts.push(created);
    indexByExternalId.set(r.externalId, newIdx);
    indexByExternalId.set(newId, newIdx);
    createdCount += 1;
    previewRows.push({
      rowIndex: r.rowIndex,
      externalId: r.externalId,
      name: created.name,
      categoryId: created.categoryId,
      price: created.price,
      action: 'create',
      matchedProductId: newId,
    });
  }

  if (catResolver.getCreatedCount() > 0) {
    await replaceCategories(db, catResolver.nextCategories);
  }
  if (createdCount > 0 || updatedCount > 0) {
    await replaceProducts(db, nextProducts);
  }

  const status: CatalogImportJobRecord['status'] =
    errors.length === 0
      ? 'completed'
      : createdCount > 0 || updatedCount > 0
        ? 'partial'
        : 'failed';
  const jobId = `imp-${crypto.randomUUID().slice(0, 10)}`;
  const nowStr = formatRuDateTime();
  const nowMs = Date.now();

  await db.query(
    `INSERT INTO catalog_import_jobs
      (id, format, conflict_policy, status, total_rows, created_count, updated_count, skipped_count, error_count, errors_json, actor_name, created_at, created_at_ms)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      jobId,
      input.format,
      input.conflictPolicy,
      status,
      rows.length,
      createdCount,
      updatedCount,
      skippedCount,
      errors.length,
      JSON.stringify(errors),
      actorName,
      nowStr,
      nowMs,
    ],
  );

  await insertAppLog(
    db,
    errors.length > 0 ? 'WARN' : 'AUDIT',
    'Catalog:Import',
    `${actorName} импортировал каталог (${input.format.toUpperCase()}): создано ${createdCount}, обновлено ${updatedCount}, пропущено ${skippedCount}, ошибок ${errors.length}`,
  );

  const job: CatalogImportJobRecord = {
    id: jobId,
    format: input.format,
    conflictPolicy: input.conflictPolicy,
    status,
    totalRows: rows.length,
    createdCount,
    updatedCount,
    skippedCount,
    errorCount: errors.length,
    errors,
    actorName,
    createdAt: nowStr,
  };

  return {
    job,
    preview: {
      format: input.format,
      conflictPolicy: input.conflictPolicy,
      detectedColumns,
      totalRows: rows.length,
      createCount: createdCount,
      updateCount: updatedCount,
      skipCount: skippedCount,
      errorCount: errors.length,
      rows: previewRows,
    },
  };
}

export async function listCatalogImportJobs(
  db: PgQueryExecutor,
  limit = 30,
): Promise<CatalogImportJobRecord[]> {
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM catalog_import_jobs ORDER BY created_at_ms DESC LIMIT $1',
    [Math.max(1, Math.min(100, limit))],
  );
  return res.rows.map((r) => {
    let errors: { rowIndex: number; externalId: string; message: string }[] = [];
    try {
      errors = JSON.parse(String(r.errors_json ?? '[]'));
    } catch {
      errors = [];
    }
    return {
      id: String(r.id),
      format: r.format as CatalogIoFormat,
      conflictPolicy: r.conflict_policy as CatalogImportConflictPolicy,
      status: r.status as CatalogImportJobRecord['status'],
      totalRows: Number(r.total_rows ?? 0),
      createdCount: Number(r.created_count ?? 0),
      updatedCount: Number(r.updated_count ?? 0),
      skippedCount: Number(r.skipped_count ?? 0),
      errorCount: Number(r.error_count ?? 0),
      errors,
      actorName: String(r.actor_name ?? 'system'),
      createdAt: String(r.created_at ?? ''),
    };
  });
}
