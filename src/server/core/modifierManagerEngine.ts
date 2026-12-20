import crypto from 'node:crypto';
import type {
  Category,
  ModifierConfigDiagnostic,
  ModifierDisplaySettings,
  ModifierGroup,
  ModifierGroupListItem,
  ModifierGroupUsageMap,
  ModifierSimulationRequest,
  ModifierSimulationResult,
  Product,
} from '../../types/domain.ts';
import {
  buildCanonicalCartKey,
  calculateProductPriceWithModifiers,
  diagnoseModifierGroupConfig,
  traceEffectiveModifierGroups,
} from '../../utils/commerceEngine.ts';
import {
  getAppSetting,
  listCategories,
  listModifierGroups,
  listProducts,
  replaceCategories,
  replaceModifierGroups,
  replaceProducts,
  setAppSetting,
} from '../db.ts';
import type { PgDatabase } from '../pg/client.ts';

const MODIFIER_DISPLAY_SETTINGS_KEY = 'modifier_display_settings_v1';

export const DEFAULT_MODIFIER_DISPLAY_SETTINGS: ModifierDisplaySettings = {
  defaultSlotLayout: 'chips',
  showPricesOnOptions: true,
  showNutritionDeltas: true,
  collapseOptionalGroups: false,
  showExclusionBadges: true,
  showFreeUnitsHint: true,
  updatedAt: null,
};

export class ModifierManagerError extends Error {
  status: number;
  code: string;
  context?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, context?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.context = context;
  }
}

export function buildModifierGroupUsageMap(
  group: ModifierGroup,
  categories: Category[],
  products: Product[],
): ModifierGroupUsageMap {
  const catHits = categories
    .filter((c) => (c.groupModifierIds ?? []).includes(group.id))
    .map((c) => ({ id: c.id, name: c.name }));

  const prodHits: ModifierGroupUsageMap['products'] = [];
  const variantHits: ModifierGroupUsageMap['variants'] = [];

  for (const p of products) {
    const direct = (p.modifierGroupIds ?? []).includes(group.id);
    const viaOverride = (p.modifierOverrides ?? []).some((r) => r.groupId === group.id);
    if (direct || viaOverride) {
      prodHits.push({
        id: p.id,
        name: p.name,
        categoryId: p.categoryId,
        viaOverride: !direct && viaOverride,
      });
    }

    for (const v of p.variants ?? []) {
      const vDirect = (v.modifierGroupIds ?? []).includes(group.id);
      const vOverride = (v.modifierOverrides ?? []).some((r) => r.groupId === group.id);
      if (vDirect || vOverride) {
        variantHits.push({
          productId: p.id,
          productName: p.name,
          variantId: v.id,
          variantName: v.name,
        });
      }
    }
  }

  const totalUsages = catHits.length + prodHits.length + variantHits.length;
  return {
    groupId: group.id,
    groupName: group.name,
    canDeleteDirectly: totalUsages === 0,
    totalUsages,
    categories: catHits,
    products: prodHits,
    variants: variantHits,
  };
}

export async function getModifierDisplaySettings(db: PgDatabase): Promise<ModifierDisplaySettings> {
  const saved = await getAppSetting<Partial<ModifierDisplaySettings> | null>(
    db,
    MODIFIER_DISPLAY_SETTINGS_KEY,
    null,
  );
  if (!saved || typeof saved !== 'object') {
    return { ...DEFAULT_MODIFIER_DISPLAY_SETTINGS };
  }
  return {
    defaultSlotLayout:
      saved.defaultSlotLayout === 'list' || saved.defaultSlotLayout === 'cards'
        ? saved.defaultSlotLayout
        : 'chips',
    showPricesOnOptions:
      typeof saved.showPricesOnOptions === 'boolean'
        ? saved.showPricesOnOptions
        : DEFAULT_MODIFIER_DISPLAY_SETTINGS.showPricesOnOptions,
    showNutritionDeltas:
      typeof saved.showNutritionDeltas === 'boolean'
        ? saved.showNutritionDeltas
        : DEFAULT_MODIFIER_DISPLAY_SETTINGS.showNutritionDeltas,
    collapseOptionalGroups:
      typeof saved.collapseOptionalGroups === 'boolean'
        ? saved.collapseOptionalGroups
        : DEFAULT_MODIFIER_DISPLAY_SETTINGS.collapseOptionalGroups,
    showExclusionBadges:
      typeof saved.showExclusionBadges === 'boolean'
        ? saved.showExclusionBadges
        : DEFAULT_MODIFIER_DISPLAY_SETTINGS.showExclusionBadges,
    showFreeUnitsHint:
      typeof saved.showFreeUnitsHint === 'boolean'
        ? saved.showFreeUnitsHint
        : DEFAULT_MODIFIER_DISPLAY_SETTINGS.showFreeUnitsHint,
    updatedAt: typeof saved.updatedAt === 'string' ? saved.updatedAt : null,
  };
}

export async function saveModifierDisplaySettings(
  db: PgDatabase,
  input: Omit<ModifierDisplaySettings, 'updatedAt'>,
): Promise<ModifierDisplaySettings> {
  const next: ModifierDisplaySettings = {
    ...input,
    updatedAt: new Date().toISOString(),
  };
  await setAppSetting(db, MODIFIER_DISPLAY_SETTINGS_KEY, next);
  return next;
}

export async function listModifierGroupsWithUsage(
  db: PgDatabase,
  filters: {
    q?: string;
    type?: ModifierGroup['type'] | 'all';
    hasErrors?: boolean;
    branchId?: string;
  } = {},
): Promise<{
  items: ModifierGroupListItem[];
  total: number;
  errorGroupsCount: number;
  displaySettings: ModifierDisplaySettings;
}> {
  const [groups, categories, products, displaySettings] = await Promise.all([
    listModifierGroups(db),
    listCategories(db),
    listProducts(db),
    getModifierDisplaySettings(db),
  ]);

  const nowMs = Date.now();
  const mapped: ModifierGroupListItem[] = groups.map((group, idx) => {
    const usage = buildModifierGroupUsageMap(group, categories, products);
    const diagnostics = diagnoseModifierGroupConfig(group, filters.branchId, nowMs, groups);
    const hasErrors = diagnostics.some((d) => d.severity === 'error');
    return {
      group,
      sortIndex: idx,
      usageCounts: {
        categories: usage.categories.length,
        products: usage.products.length,
        variants: usage.variants.length,
        total: usage.totalUsages,
      },
      diagnostics,
      hasErrors,
    };
  });

  const errorGroupsCount = mapped.filter((m) => m.hasErrors).length;
  const q = (filters.q ?? '').trim().toLowerCase();

  const filtered = mapped.filter((item) => {
    if (filters.type && filters.type !== 'all' && item.group.type !== filters.type) return false;
    if (filters.hasErrors === true && !item.hasErrors) return false;
    if (q) {
      const hay = [
        item.group.name,
        item.group.description ?? '',
        ...item.group.options.map((o) => o.name),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return {
    items: filtered,
    total: mapped.length,
    errorGroupsCount,
    displaySettings,
  };
}

function assertGroupDiagnosticsPass(group: ModifierGroup, allGroups: ModifierGroup[]): ModifierConfigDiagnostic[] {
  const diagnostics = diagnoseModifierGroupConfig(group, undefined, Date.now(), allGroups);
  const blocking = diagnostics.filter((d) => d.severity === 'error');
  if (blocking.length > 0) {
    throw new ModifierManagerError(
      422,
      'INVALID_MODIFIER_CONFIG',
      blocking[0].message,
      { diagnostics: blocking },
    );
  }
  return diagnostics;
}

export async function createModifierGroup(
  db: PgDatabase,
  input: Omit<ModifierGroup, 'id'> & { id?: string },
): Promise<{ group: ModifierGroup; diagnostics: ModifierConfigDiagnostic[] }> {
  const existing = await listModifierGroups(db);
  const id = input.id?.trim() || `mg-${crypto.randomBytes(5).toString('hex')}`;
  if (existing.some((g) => g.id === id)) {
    throw new ModifierManagerError(409, 'MODIFIER_GROUP_ID_EXISTS', `Группа модификаторов «${id}» уже существует.`);
  }

  const created: ModifierGroup = {
    id,
    name: input.name.trim(),
    description: input.description?.trim() || undefined,
    type: input.type,
    minSelect: input.minSelect,
    maxSelect: input.maxSelect,
    freeUnitsIncluded: input.freeUnitsIncluded ?? 0,
    isTemplate: input.isTemplate ?? false,
    templateCategory: input.templateCategory,
    dependsOn: input.dependsOn,
    options: input.options,
  };

  const nextAll = [created, ...existing];
  const diagnostics = assertGroupDiagnosticsPass(created, nextAll);
  await replaceModifierGroups(db, nextAll);
  return { group: created, diagnostics };
}

export async function updateModifierGroup(
  db: PgDatabase,
  id: string,
  patch: Partial<Omit<ModifierGroup, 'id'>>,
): Promise<{ group: ModifierGroup; diagnostics: ModifierConfigDiagnostic[] }> {
  const existing = await listModifierGroups(db);
  const targetIdx = existing.findIndex((g) => g.id === id);
  if (targetIdx < 0) {
    throw new ModifierManagerError(404, 'MODIFIER_GROUP_NOT_FOUND', `Группа модификаторов «${id}» не найдена.`);
  }

  const prev = existing[targetIdx];
  const updated: ModifierGroup = {
    ...prev,
    ...patch,
    id: prev.id,
    name: patch.name !== undefined ? patch.name.trim() : prev.name,
  };

  const nextAll = existing.map((g, idx) => (idx === targetIdx ? updated : g));
  const diagnostics = assertGroupDiagnosticsPass(updated, nextAll);
  await replaceModifierGroups(db, nextAll);
  return { group: updated, diagnostics };
}

export async function duplicateModifierGroup(
  db: PgDatabase,
  id: string,
  customName?: string,
): Promise<{ group: ModifierGroup }> {
  const existing = await listModifierGroups(db);
  const source = existing.find((g) => g.id === id);
  if (!source) {
    throw new ModifierManagerError(404, 'MODIFIER_GROUP_NOT_FOUND', `Группа модификаторов «${id}» не найдена.`);
  }

  const suffix = crypto.randomBytes(3).toString('hex');
  const cloned: ModifierGroup = {
    ...source,
    id: `mg-${crypto.randomBytes(5).toString('hex')}`,
    name: customName?.trim() || `${source.name} (копия)`,
    isTemplate: false,
    options: source.options.map((opt, idx) => ({
      ...opt,
      id: `mo-${suffix}-${idx + 1}`,
      branchPrices: opt.branchPrices ? { ...opt.branchPrices } : undefined,
      branchAvailability: opt.branchAvailability ? { ...opt.branchAvailability } : undefined,
      allergens: opt.allergens ? [...opt.allergens] : undefined,
      mutuallyExclusiveWith: opt.mutuallyExclusiveWith ? [...opt.mutuallyExclusiveWith] : undefined,
      dependsOn: opt.dependsOn ? { ...opt.dependsOn } : undefined,
    })),
  };

  const nextAll = [cloned, ...existing];
  await replaceModifierGroups(db, nextAll);
  return { group: cloned };
}

export async function reorderModifierGroups(
  db: PgDatabase,
  orderedIds: string[],
): Promise<{ orderedIds: string[] }> {
  const existing = await listModifierGroups(db);
  const byId = new Map(existing.map((g) => [g.id, g]));
  const seen = new Set<string>();
  const reordered: ModifierGroup[] = [];

  for (const id of orderedIds) {
    const g = byId.get(id);
    if (g && !seen.has(id)) {
      seen.add(id);
      reordered.push(g);
    }
  }
  for (const g of existing) {
    if (!seen.has(g.id)) {
      seen.add(g.id);
      reordered.push(g);
    }
  }

  await replaceModifierGroups(db, reordered);
  return { orderedIds: reordered.map((g) => g.id) };
}

export async function getModifierGroupDependencies(
  db: PgDatabase,
  id: string,
): Promise<ModifierGroupUsageMap> {
  const [groups, categories, products] = await Promise.all([
    listModifierGroups(db),
    listCategories(db),
    listProducts(db),
  ]);
  const group = groups.find((g) => g.id === id);
  if (!group) {
    throw new ModifierManagerError(404, 'MODIFIER_GROUP_NOT_FOUND', `Группа модификаторов «${id}» не найдена.`);
  }
  return buildModifierGroupUsageMap(group, categories, products);
}

export async function deleteModifierGroupGoverned(
  db: PgDatabase,
  id: string,
  forceDetach = false,
): Promise<{
  ok: true;
  deletedId: string;
  detachedCategoriesCount: number;
  detachedProductsCount: number;
  detachedVariantsCount: number;
}> {
  const [groups, categories, products] = await Promise.all([
    listModifierGroups(db),
    listCategories(db),
    listProducts(db),
  ]);
  const group = groups.find((g) => g.id === id);
  if (!group) {
    throw new ModifierManagerError(404, 'MODIFIER_GROUP_NOT_FOUND', `Группа модификаторов «${id}» не найдена.`);
  }

  const usage = buildModifierGroupUsageMap(group, categories, products);
  if (!usage.canDeleteDirectly && !forceDetach) {
    throw new ModifierManagerError(
      422,
      'MODIFIER_GROUP_IN_USE',
      `Группа «${group.name}» используется в каталоге (связей: ${usage.totalUsages}). Подтвердите отвязку (forceDetach) для удаления.`,
      { usage },
    );
  }

  let detachedCategoriesCount = 0;
  let detachedProductsCount = 0;
  let detachedVariantsCount = 0;

  if (usage.categories.length > 0) {
    const nextCategories = categories.map((c) => {
      if (!(c.groupModifierIds ?? []).includes(id)) return c;
      detachedCategoriesCount += 1;
      return {
        ...c,
        groupModifierIds: c.groupModifierIds.filter((gid) => gid !== id),
      };
    });
    await replaceCategories(db, nextCategories);
  }

  if (usage.products.length > 0 || usage.variants.length > 0) {
    const nextProducts = products.map((p) => {
      let changed = false;
      let nextGroupIds = p.modifierGroupIds;
      let nextOverrides = p.modifierOverrides;
      let nextVariants = p.variants;

      if ((p.modifierGroupIds ?? []).includes(id)) {
        nextGroupIds = p.modifierGroupIds.filter((gid) => gid !== id);
        changed = true;
      }
      if ((p.modifierOverrides ?? []).some((r) => r.groupId === id)) {
        nextOverrides = p.modifierOverrides?.filter((r) => r.groupId !== id);
        changed = true;
      }
      if (changed) detachedProductsCount += 1;

      if (p.variants && p.variants.length > 0) {
        nextVariants = p.variants.map((v) => {
          const hadDirect = (v.modifierGroupIds ?? []).includes(id);
          const hadOv = (v.modifierOverrides ?? []).some((r) => r.groupId === id);
          if (!hadDirect && !hadOv) return v;
          detachedVariantsCount += 1;
          changed = true;
          return {
            ...v,
            modifierGroupIds: v.modifierGroupIds?.filter((gid) => gid !== id),
            modifierOverrides: v.modifierOverrides?.filter((r) => r.groupId !== id),
          };
        });
      }

      if (!changed) return p;
      return {
        ...p,
        modifierGroupIds: nextGroupIds,
        modifierOverrides: nextOverrides,
        variants: nextVariants,
      };
    });
    await replaceProducts(db, nextProducts);
  }

  // Also strip broken cross-group dependsOn references from remaining groups
  const remainingGroups = groups
    .filter((g) => g.id !== id)
    .map((g) => {
      const cleanedGroupDep = g.dependsOn?.groupId === id ? undefined : g.dependsOn;
      const cleanedOptions = g.options.map((opt) =>
        opt.dependsOn?.groupId === id ? { ...opt, dependsOn: undefined } : opt,
      );
      return { ...g, dependsOn: cleanedGroupDep, options: cleanedOptions };
    });

  await replaceModifierGroups(db, remainingGroups);

  return {
    ok: true,
    deletedId: id,
    detachedCategoriesCount,
    detachedProductsCount,
    detachedVariantsCount,
  };
}

export async function simulateModifiersServer(
  db: PgDatabase,
  input: ModifierSimulationRequest,
): Promise<ModifierSimulationResult> {
  const [groups, categories, products] = await Promise.all([
    listModifierGroups(db),
    listCategories(db),
    listProducts(db),
  ]);

  const branchId = input.branchId && input.branchId !== 'all' ? input.branchId : undefined;
  const nowMs = Date.now();

  let product: Product | null = null;
  let category: Category | null = null;
  if (input.productId) {
    product = products.find((p) => p.id === input.productId) ?? null;
    if (!product) {
      throw new ModifierManagerError(404, 'PRODUCT_NOT_FOUND', `Товар «${input.productId}» не найден.`);
    }
    category = categories.find((c) => c.id === product!.categoryId) ?? null;
  }

  let inheritanceTrace = product
    ? traceEffectiveModifierGroups(product, category, groups, input.variantId, branchId, nowMs)
    : [];

  if (!product) {
    const requestedIds = input.modifierGroupIds ?? [];
    const byId = new Map(groups.map((g) => [g.id, g]));
    inheritanceTrace = requestedIds
      .map((gid) => byId.get(gid))
      .filter((g): g is ModifierGroup => Boolean(g))
      .map((g) => ({
        groupId: g.id,
        group: g,
        origin: 'product' as const,
        sourceLabel: 'Прямой тест группы',
        overriddenAt: [],
        diagnostics: diagnoseModifierGroupConfig(g, branchId, nowMs, groups),
      }));
  }

  const activeGroups = inheritanceTrace.filter((t) => !t.excludedAt).map((t) => t.group);
  const selectedVariant = product?.variants?.find((v) => v.id === input.variantId);

  const effectiveBasePrice = (() => {
    if (selectedVariant && typeof selectedVariant.priceOverride === 'number') {
      return selectedVariant.priceOverride;
    }
    if (product) {
      if (branchId) {
        const ov = product.branchOverrides.find((o) => o.branchId === branchId);
        if (typeof ov?.localPrice === 'number' && ov.localPrice > 0) return ov.localPrice;
      }
      return product.price;
    }
    return input.basePrice ?? 690;
  })();

  const baseSnapshot = {
    price: effectiveBasePrice,
    weightGrams: selectedVariant?.weightGrams ?? product?.weightGrams ?? input.weightGrams ?? 280,
    kcal: selectedVariant?.kcal ?? product?.kcal ?? input.kcal ?? 465,
    protein: product?.protein ?? input.protein ?? 24,
    fat: product?.fat ?? input.fat ?? 18,
    carbs: product?.carbs ?? input.carbs ?? 42,
    allergens: product?.allergens ?? [],
    lockedIngredients: product?.lockedIngredients ?? [],
  };

  const calc = calculateProductPriceWithModifiers(
    baseSnapshot,
    activeGroups,
    input.selections ?? {},
    { branchId, nowMs, branchLocalPrice: effectiveBasePrice },
  );

  const canonicalCartKey = buildCanonicalCartKey(
    product?.id ?? 'sandbox-product',
    calc.normalizedSelections,
    selectedVariant?.id,
  );

  const diagnostics = inheritanceTrace.flatMap((t) => t.diagnostics);

  return {
    productId: product?.id ?? null,
    productName: product?.name ?? 'Тестовое блюдо',
    variantId: selectedVariant?.id ?? null,
    branchId: branchId ?? null,
    basePrice: effectiveBasePrice,
    unitPrice: calc.unitPrice,
    weightGrams: calc.weightGrams,
    kcal: calc.kcal,
    protein: calc.protein,
    fat: calc.fat,
    carbs: calc.carbs,
    allergens: calc.allergenWarnings,
    valid: calc.valid,
    validationErrors: calc.validationErrors,
    validationErrorCodes: calc.validationErrorCodes,
    canonicalCartKey,
    summaryLines: calc.summaryLines,
    kitchenModifications: calc.kitchenModifications,
    inheritanceTrace,
    diagnostics,
  };
}
