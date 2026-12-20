import type {
  Branch,
  CartCheckoutPolicy,
  Category,
  Customer,
  FulfillmentType,
  KitchenModification,
  LicenseState,
  ModifierConfigDiagnostic,
  ModifierGroup,
  ModifierInheritanceOrigin,
  ModifierOption,
  Order,
  OrderStatus,
  Product,
  ProductModifierOverrideRule,
  PromotionRule,
  ResolvedModifierGroupTrace,
  RfmSegment,
  RfmThresholds,
  UserRole,
} from '../types/domain';

export interface SelectedModifiersMap {
  // groupId -> record of optionId -> selected quantity (1 for radio/checkbox/exclude, 1..N for quantity)
  [groupId: string]: Record<string, number>;
}

export type ModifierValidationErrorCode =
  | 'UNKNOWN_GROUP'
  | 'UNKNOWN_OPTION'
  | 'INVALID_QUANTITY'
  | 'MAX_QTY_EXCEEDED'
  | 'OPTION_OUT_OF_STOCK'
  | 'REQUIRED_MISSING'
  | 'MAX_SELECT_EXCEEDED'
  | 'MIN_SELECT_NOT_MET'
  | 'MULTIPLE_BASE_OVERRIDES'
  | 'MUTUALLY_EXCLUSIVE_OPTIONS'
  | 'CONDITIONAL_RULE_VIOLATION'
  | 'IMMUTABLE_INGREDIENT';

export interface ModifierCalculationOptions {
  branchLocalPrice?: number;
  branchId?: string;
  nowMs?: number;
  variantId?: string;
}

export interface CalculatedPriceResult {
  unitPrice: number;
  baseApplied: number;
  deltaApplied: number;
  weightGrams: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  missingNutritionData: boolean;
  allergenWarnings: string[];
  kitchenModifications: KitchenModification[];
  normalizedSelections: SelectedModifiersMap;
  valid: boolean;
  validationErrors: string[];
  validationErrorCodes: ModifierValidationErrorCode[];
  summaryLines: {
    groupName: string;
    optionLabel: string;
    quantity?: number;
    priceDelta: number;
    isExclusion?: boolean;
  }[];
}

export const DEFAULT_CART_CHECKOUT_POLICY: CartCheckoutPolicy = {
  priceChangeConfirmThresholdPercent: 5,
  priceChangeConfirmThresholdRub: 30,
  repeatOrderUnavailablePolicy: 'require_confirm',
  allergenWarningText:
    'Блюда готовятся на кухне, где используются орехи, глютен, соя, кунжут, рыба и молочные продукты. При выраженной аллергии уточните состав у оператора.',
  showMissingNutritionNotice: true,
};

/**
 * Checks whether a modifier option is currently available in the target branch,
 * supporting tri-state overrides (inherit / force_on / force_off), hard stop,
 * and temporary stopUntil timestamps (ARC-085).
 */
export function isModifierOptionAvailable(
  option: ModifierOption,
  branchId?: string,
  nowMs: number = Date.now(),
): boolean {
  const isTemporarilyStopped = (stopUntil?: string | null): boolean => {
    if (!stopUntil) return false;
    const untilMs = Date.parse(stopUntil);
    return Number.isFinite(untilMs) && untilMs > nowMs;
  };

  if (branchId && option.branchAvailability && option.branchAvailability[branchId]) {
    const branchRule = option.branchAvailability[branchId];
    if (branchRule.availabilityMode === 'force_off') return false;
    if (branchRule.availabilityMode === 'force_on') return true;
    if (!branchRule.inStock) return false;
    if (isTemporarilyStopped(branchRule.stopUntil)) return false;
  }

  if (option.availabilityMode === 'force_off') return false;
  if (option.availabilityMode === 'force_on') return true;
  if (!option.inStock) return false;
  if (isTemporarilyStopped(option.stopUntil)) return false;
  return true;
}

/**
 * Resolves effective option price with branch-level override and 'free' mode (ARC-084).
 */
export function resolveModifierOptionPrice(option: ModifierOption, branchId?: string): number {
  if (option.priceMode === 'free') return 0;
  if (
    branchId &&
    option.branchPrices &&
    typeof option.branchPrices[branchId] === 'number' &&
    Number.isFinite(option.branchPrices[branchId])
  ) {
    return Math.max(0, option.branchPrices[branchId]);
  }
  return Math.max(0, option.priceValue);
}

function applyModifierOverrideRules(
  currentIds: string[],
  overridesByGroupId: Map<string, Partial<Omit<ModifierGroup, 'id'>>>,
  rules: ProductModifierOverrideRule[] | undefined,
): string[] {
  if (!rules || rules.length === 0) return currentIds;
  let nextIds = [...currentIds];
  const hasReplace = rules.some((r) => r.mode === 'replace');
  if (hasReplace) {
    nextIds = [];
    overridesByGroupId.clear();
  }

  for (const rule of rules) {
    if (rule.mode === 'exclude') {
      nextIds = nextIds.filter((id) => id !== rule.groupId);
      overridesByGroupId.delete(rule.groupId);
    } else if (rule.mode === 'add' || rule.mode === 'replace' || rule.mode === 'inherit') {
      if (!nextIds.includes(rule.groupId)) {
        nextIds.push(rule.groupId);
      }
      if (rule.overrideGroup) {
        overridesByGroupId.set(rule.groupId, {
          ...(overridesByGroupId.get(rule.groupId) ?? {}),
          ...rule.overrideGroup,
        });
      }
    } else if (rule.mode === 'override') {
      if (!nextIds.includes(rule.groupId)) {
        nextIds.push(rule.groupId);
      }
      if (rule.overrideGroup) {
        overridesByGroupId.set(rule.groupId, {
          ...(overridesByGroupId.get(rule.groupId) ?? {}),
          ...rule.overrideGroup,
        });
      }
    }
  }
  return nextIds;
}

/**
 * Unified Category -> Product -> Variant modifier group inheritance resolver (ARC-082).
 * Must be used identically on both storefront and server order validation.
 */
export function resolveEffectiveModifierGroups(
  product: Pick<Product, 'modifierGroupIds' | 'modifierOverrides' | 'variants'>,
  category: Pick<Category, 'groupModifierIds'> | undefined | null,
  allGroups: ModifierGroup[],
  variantId?: string,
): ModifierGroup[] {
  const byId = new Map(allGroups.map((g) => [g.id, g]));
  const overridesByGroupId = new Map<string, Partial<Omit<ModifierGroup, 'id'>>>();

  // Base inheritance: Category groups + Product direct groups (deduplicated, preserving order)
  let effectiveIds = Array.from(
    new Set([...(category?.groupModifierIds ?? []), ...(product.modifierGroupIds ?? [])]),
  );

  // Apply Product-level inherit/add/exclude/override/replace rules
  effectiveIds = applyModifierOverrideRules(effectiveIds, overridesByGroupId, product.modifierOverrides);

  // Apply Variant-level additions and rules if variantId is specified
  if (variantId && product.variants && product.variants.length > 0) {
    const variant = product.variants.find((v) => v.id === variantId);
    if (variant) {
      if (variant.modifierGroupIds && variant.modifierGroupIds.length > 0) {
        effectiveIds = Array.from(new Set([...effectiveIds, ...variant.modifierGroupIds]));
      }
      effectiveIds = applyModifierOverrideRules(
        effectiveIds,
        overridesByGroupId,
        variant.modifierOverrides,
      );
    }
  }

  const resolved: ModifierGroup[] = [];
  for (const id of effectiveIds) {
    const base = byId.get(id);
    if (!base) continue;
    const patch = overridesByGroupId.get(id);
    resolved.push(patch ? { ...base, ...patch, id: base.id } : base);
  }
  return resolved;
}

/**
 * Full Category -> Product -> Variant inheritance tracer with source provenance
 * and per-group diagnostics for the Modifier Simulator (ARC-081, ARC-082).
 */
export function traceEffectiveModifierGroups(
  product: Pick<Product, 'name' | 'modifierGroupIds' | 'modifierOverrides' | 'variants'>,
  category: Pick<Category, 'name' | 'groupModifierIds'> | undefined | null,
  allGroups: ModifierGroup[],
  variantId?: string,
  branchId?: string,
  nowMs: number = Date.now(),
): ResolvedModifierGroupTrace[] {
  const byId = new Map(allGroups.map((g) => [g.id, g]));
  const originById = new Map<string, { origin: ModifierInheritanceOrigin; sourceLabel: string }>();
  const overriddenById = new Map<string, Set<ModifierInheritanceOrigin>>();
  const excludedById = new Map<string, ModifierInheritanceOrigin>();
  const overridesByGroupId = new Map<string, Partial<Omit<ModifierGroup, 'id'>>>();

  let effectiveIds: string[] = [];

  for (const gid of category?.groupModifierIds ?? []) {
    if (!effectiveIds.includes(gid)) {
      effectiveIds.push(gid);
      originById.set(gid, {
        origin: 'category',
        sourceLabel: category ? `Категория «${category.name}»` : 'Категория',
      });
    }
  }

  for (const gid of product.modifierGroupIds ?? []) {
    if (!effectiveIds.includes(gid)) {
      effectiveIds.push(gid);
      originById.set(gid, {
        origin: 'product',
        sourceLabel: `Товар «${product.name}»`,
      });
    }
  }

  const applyTraceRules = (
    rules: ProductModifierOverrideRule[] | undefined,
    level: ModifierInheritanceOrigin,
    levelLabel: string,
  ) => {
    if (!rules || rules.length === 0) return;
    for (const rule of rules) {
      if (rule.mode === 'replace') {
        for (const prevId of effectiveIds) {
          if (prevId !== rule.groupId) excludedById.set(prevId, level);
        }
        effectiveIds = [rule.groupId];
        originById.set(rule.groupId, { origin: level, sourceLabel: levelLabel });
        if (rule.overrideGroup) {
          overridesByGroupId.set(rule.groupId, {
            ...(overridesByGroupId.get(rule.groupId) ?? {}),
            ...rule.overrideGroup,
          });
          if (!overriddenById.has(rule.groupId)) overriddenById.set(rule.groupId, new Set());
          overriddenById.get(rule.groupId)!.add(level);
        }
      } else if (rule.mode === 'exclude') {
        effectiveIds = effectiveIds.filter((id) => id !== rule.groupId);
        excludedById.set(rule.groupId, level);
      } else if (rule.mode === 'add') {
        if (!effectiveIds.includes(rule.groupId)) {
          effectiveIds.push(rule.groupId);
          originById.set(rule.groupId, { origin: level, sourceLabel: levelLabel });
        }
        excludedById.delete(rule.groupId);
        if (rule.overrideGroup) {
          overridesByGroupId.set(rule.groupId, {
            ...(overridesByGroupId.get(rule.groupId) ?? {}),
            ...rule.overrideGroup,
          });
          if (!overriddenById.has(rule.groupId)) overriddenById.set(rule.groupId, new Set());
          overriddenById.get(rule.groupId)!.add(level);
        }
      } else if (rule.mode === 'override') {
        if (!effectiveIds.includes(rule.groupId)) {
          effectiveIds.push(rule.groupId);
          originById.set(rule.groupId, { origin: level, sourceLabel: levelLabel });
        }
        if (rule.overrideGroup) {
          overridesByGroupId.set(rule.groupId, {
            ...(overridesByGroupId.get(rule.groupId) ?? {}),
            ...rule.overrideGroup,
          });
          if (!overriddenById.has(rule.groupId)) overriddenById.set(rule.groupId, new Set());
          overriddenById.get(rule.groupId)!.add(level);
        }
      }
    }
  };

  applyTraceRules(product.modifierOverrides, 'product', `Товар «${product.name}»`);

  if (variantId && product.variants && product.variants.length > 0) {
    const variant = product.variants.find((v) => v.id === variantId);
    if (variant) {
      const variantLabel = `Вариант «${variant.name}»`;
      for (const gid of variant.modifierGroupIds ?? []) {
        if (!effectiveIds.includes(gid)) {
          effectiveIds.push(gid);
          originById.set(gid, { origin: 'variant', sourceLabel: variantLabel });
        }
      }
      applyTraceRules(variant.modifierOverrides, 'variant', variantLabel);
    }
  }

  const traces: ResolvedModifierGroupTrace[] = [];
  const seen = new Set<string>();
  for (const id of effectiveIds) {
    const base = byId.get(id);
    if (!base) continue;
    seen.add(id);
    const patch = overridesByGroupId.get(id);
    const effectiveGroup = patch ? { ...base, ...patch, id: base.id } : base;
    const originMeta = originById.get(id) ?? { origin: 'product' as const, sourceLabel: `Товар «${product.name}»` };
    traces.push({
      groupId: id,
      group: effectiveGroup,
      origin: originMeta.origin,
      sourceLabel: originMeta.sourceLabel,
      overriddenAt: Array.from(overriddenById.get(id) ?? []),
      diagnostics: diagnoseModifierGroupConfig(effectiveGroup, branchId, nowMs, allGroups),
    });
  }

  // Also append explicitly excluded groups so simulator can visualize inheritance exclusions
  for (const [id, excludedAt] of excludedById.entries()) {
    if (seen.has(id)) continue;
    const base = byId.get(id);
    if (!base) continue;
    const originMeta = originById.get(id) ?? {
      origin: 'category' as const,
      sourceLabel: category ? `Категория «${category.name}»` : 'Категория',
    };
    traces.push({
      groupId: id,
      group: base,
      origin: originMeta.origin,
      sourceLabel: originMeta.sourceLabel,
      overriddenAt: Array.from(overriddenById.get(id) ?? []),
      excludedAt,
      diagnostics: [],
    });
  }

  return traces;
}

/**
 * Admin-time & pre-save diagnostics for impossible modifier group configurations (ARC-081, ARC-083).
 */
export function diagnoseModifierGroupConfig(
  group: ModifierGroup,
  branchId?: string,
  nowMs: number = Date.now(),
  allGroups?: ModifierGroup[],
): ModifierConfigDiagnostic[] {
  const diagnostics: ModifierConfigDiagnostic[] = [];
  const availableOptions = group.options.filter((opt) => isModifierOptionAvailable(opt, branchId, nowMs));

  if (group.options.length === 0) {
    const isRequiredEmpty = group.type === 'single_required' || group.minSelect > 0;
    diagnostics.push({
      severity: isRequiredEmpty ? 'error' : 'warning',
      code: isRequiredEmpty ? 'EMPTY_REQUIRED_GROUP' : 'EMPTY_OPTIONS',
      groupId: group.id,
      groupName: group.name,
      message: isRequiredEmpty
        ? `Обязательная группа «${group.name}» не содержит опций — невозможно выполнить требование выбора (minSelect=${group.type === 'single_required' ? Math.max(1, group.minSelect) : group.minSelect}).`
        : `Группа «${group.name}» не содержит ни одной опции.`,
    });
  } else if (availableOptions.length === 0) {
    diagnostics.push({
      severity: group.type === 'single_required' || group.minSelect > 0 ? 'error' : 'warning',
      code: 'ALL_OPTIONS_STOPPED',
      groupId: group.id,
      groupName: group.name,
      message: `В группе «${group.name}» все опции находятся в стоп-листе.`,
    });
  }

  if (group.minSelect < 0 || group.maxSelect < 0) {
    diagnostics.push({
      severity: 'error',
      code: 'NEGATIVE_LIMITS',
      groupId: group.id,
      groupName: group.name,
      message: `В группе «${group.name}» значения minSelect/maxSelect не могут быть отрицательными.`,
    });
  }

  if (group.maxSelect > 0 && group.minSelect > group.maxSelect) {
    diagnostics.push({
      severity: 'error',
      code: 'MIN_GT_MAX',
      groupId: group.id,
      groupName: group.name,
      message: `Невозможная конфигурация в «${group.name}»: минимум (${group.minSelect}) больше максимума (${group.maxSelect}).`,
    });
  }

  if (group.type === 'single_required' && group.options.length > 0 && availableOptions.length === 0) {
    diagnostics.push({
      severity: 'error',
      code: 'SINGLE_REQUIRED_NO_AVAILABLE_OPTIONS',
      groupId: group.id,
      groupName: group.name,
      message: `Обязательная группа «${group.name}» не имеет доступных опций — гость не сможет оформить блюдо.`,
    });
  }

  if (group.type === 'multi' && group.minSelect > availableOptions.length) {
    diagnostics.push({
      severity: 'error',
      code: 'MIN_EXCEEDS_AVAILABLE',
      groupId: group.id,
      groupName: group.name,
      message: `В группе «${group.name}» требуется минимум ${group.minSelect}, но доступно только ${availableOptions.length} опц.`,
    });
  }

  if (group.type === 'quantity' && group.minSelect > 0) {
    const maxCapacity = availableOptions.reduce((sum, opt) => sum + (opt.maxQty ?? 10), 0);
    if (group.minSelect > maxCapacity) {
      diagnostics.push({
        severity: 'error',
        code: 'MIN_EXCEEDS_CAPACITY',
        groupId: group.id,
        groupName: group.name,
        message: `В группе «${group.name}» минимум (${group.minSelect}) превышает суммарный лимит доступных опций (${maxCapacity}).`,
      });
    }
  }

  const defaultOverrides = group.options.filter((o) => o.isDefault && o.priceMode === 'override');
  if (defaultOverrides.length > 1) {
    diagnostics.push({
      severity: 'error',
      code: 'MULTIPLE_DEFAULT_OVERRIDES',
      groupId: group.id,
      groupName: group.name,
      message: `В группе «${group.name}» выбрано несколько опций по умолчанию с заменой базовой цены.`,
    });
  }

  for (const opt of group.options) {
    if (!Number.isFinite(opt.priceValue) || opt.priceValue < 0) {
      diagnostics.push({
        severity: 'error',
        code: 'NEGATIVE_PRICE',
        groupId: group.id,
        groupName: group.name,
        message: `Опция «${opt.name}» имеет некорректную отрицательную цену.`,
      });
    }
    if (opt.maxQty !== undefined && (!Number.isInteger(opt.maxQty) || opt.maxQty < 1)) {
      diagnostics.push({
        severity: 'error',
        code: 'INVALID_MAX_QTY',
        groupId: group.id,
        groupName: group.name,
        message: `Опция «${opt.name}» имеет некорректный maxQty (${opt.maxQty}).`,
      });
    }
  }

  if (group.freeUnitsIncluded !== undefined && (!Number.isInteger(group.freeUnitsIncluded) || group.freeUnitsIncluded < 0)) {
    diagnostics.push({
      severity: 'error',
      code: 'INVALID_FREE_UNITS',
      groupId: group.id,
      groupName: group.name,
      message: `Поле «бесплатных единиц» в группе «${group.name}» должно быть целым неотрицательным числом.`,
    });
  }

  // Validate cross-group dependency rules when full catalog context is provided
  if (group.dependsOn) {
    if (group.dependsOn.groupId === group.id) {
      diagnostics.push({
        severity: 'error',
        code: 'SELF_DEPENDENCY',
        groupId: group.id,
        groupName: group.name,
        message: `Группа «${group.name}» не может зависеть сама от себя (dependsOn).`,
      });
    } else if (allGroups && allGroups.length > 0) {
      const depGroup = allGroups.find((g) => g.id === group.dependsOn!.groupId);
      if (!depGroup) {
        diagnostics.push({
          severity: 'error',
          code: 'BROKEN_DEPENDS_ON_GROUP',
          groupId: group.id,
          groupName: group.name,
          message: `Условие dependsOn в группе «${group.name}» ссылается на несуществующую группу «${group.dependsOn.groupId}».`,
        });
      } else if (!depGroup.options.some((o) => o.id === group.dependsOn!.optionId)) {
        diagnostics.push({
          severity: 'error',
          code: 'BROKEN_DEPENDS_ON_OPTION',
          groupId: group.id,
          groupName: group.name,
          message: `Условие dependsOn в группе «${group.name}» ссылается на несуществующую опцию в «${depGroup.name}».`,
        });
      }
    }
  }

  return diagnostics;
}

/**
 * Strips zero-quantity entries and sorts keys canonically (ARC-089).
 */
export function normalizeSelections(selections: SelectedModifiersMap | undefined | null): SelectedModifiersMap {
  if (!selections || typeof selections !== 'object') return {};
  const normalized: SelectedModifiersMap = {};
  const sortedGroupIds = Object.keys(selections).sort();
  for (const groupId of sortedGroupIds) {
    const rawOpts = selections[groupId];
    if (!rawOpts || typeof rawOpts !== 'object') continue;
    const sortedOptIds = Object.keys(rawOpts).sort();
    const cleanOpts: Record<string, number> = {};
    for (const optId of sortedOptIds) {
      const qty = rawOpts[optId];
      if (typeof qty === 'number' && Number.isFinite(qty) && qty > 0) {
        cleanOpts[optId] = qty;
      }
    }
    if (Object.keys(cleanOpts).length > 0) {
      normalized[groupId] = cleanOpts;
    }
  }
  return normalized;
}

/**
 * Deterministic canonical cart line key independent of JS key insertion order (ARC-089).
 */
export function buildCanonicalCartKey(
  productId: string,
  selections: SelectedModifiersMap | undefined | null,
  variantId?: string,
): string {
  const normalized = normalizeSelections(selections);
  const parts: string[] = [];
  for (const groupId of Object.keys(normalized).sort()) {
    const opts = normalized[groupId];
    const optStr = Object.keys(opts)
      .sort()
      .map((optId) => `${optId}:${opts[optId]}`)
      .join(',');
    if (optStr) {
      parts.push(`${groupId}=${optStr}`);
    }
  }
  const variantSuffix = variantId ? `@${variantId}` : '';
  return `${productId}${variantSuffix}::${parts.join('|')}`;
}

export function formatModifierSummaryLabels(
  summaryLines: CalculatedPriceResult['summaryLines'],
): string[] {
  return summaryLines.map((line) => {
    if (line.isExclusion) return `Без: ${line.optionLabel.replace(/^Без\s+/i, '')}`;
    if (line.quantity && line.quantity > 1) return `${line.optionLabel} ×${line.quantity}`;
    return line.optionLabel;
  });
}

function isOptionSelectedInMap(selections: SelectedModifiersMap, groupId: string, optionId: string): boolean {
  const val = selections[groupId]?.[optionId];
  return typeof val === 'number' && Number.isFinite(val) && val > 0;
}

/**
 * Unified strict modifier price, validation, kitchen modification & nutrition engine
 * (ARC-082, ARC-083, ARC-084, ARC-085, ARC-086, ARC-087).
 *
 * Strictly rejects:
 * - unknown groupId or optionId (NO silent ignore)
 * - negative, NaN, non-integer, or > maxQty quantities (NO silent clamping)
 * - multiple active base price overrides
 * - out-of-stock / temporarily stopped options
 * - mutex / conditional dependency violations
 * - exclusion of locked / immutable ingredients
 */
export function calculateProductPriceWithModifiers(
  product: Pick<Product, 'price' | 'weightGrams' | 'kcal'> &
    Partial<Pick<Product, 'protein' | 'fat' | 'carbs' | 'allergens' | 'lockedIngredients' | 'variants'>>,
  groups: ModifierGroup[],
  selections: SelectedModifiersMap,
  branchLocalPriceOrOptions?: number | ModifierCalculationOptions,
): CalculatedPriceResult {
  const opts: ModifierCalculationOptions =
    typeof branchLocalPriceOrOptions === 'number'
      ? { branchLocalPrice: branchLocalPriceOrOptions }
      : (branchLocalPriceOrOptions ?? {});

  const nowMs = opts.nowMs ?? Date.now();
  const branchId = opts.branchId;
  const activeVariant =
    opts.variantId && product.variants
      ? product.variants.find((v) => v.id === opts.variantId)
      : undefined;

  let baseApplied =
    typeof opts.branchLocalPrice === 'number'
      ? opts.branchLocalPrice
      : typeof activeVariant?.priceOverride === 'number'
        ? activeVariant.priceOverride
        : product.price;
  let deltaApplied = 0;
  let weightGrams = activeVariant?.weightGrams ?? product.weightGrams;
  let kcal = activeVariant?.kcal ?? product.kcal;
  let protein = product.protein ?? 0;
  let fat = product.fat ?? 0;
  let carbs = product.carbs ?? 0;
  let missingNutritionData = false;

  const validationErrors: string[] = [];
  const validationErrorCodes: ModifierValidationErrorCode[] = [];
  const summaryLines: CalculatedPriceResult['summaryLines'] = [];
  const kitchenModifications: KitchenModification[] = [];
  const normalizedSelections: SelectedModifiersMap = {};
  const allergenSet = new Set<string>(product.allergens ?? []);
  const lockedIngredientsNormalized = new Set(
    (product.lockedIngredients ?? []).map((s) => s.trim().toLowerCase()),
  );

  const pushError = (code: ModifierValidationErrorCode, message: string) => {
    validationErrorCodes.push(code);
    validationErrors.push(message);
  };

  const groupsById = new Map(groups.map((g) => [g.id, g]));
  const safeSelections = selections && typeof selections === 'object' ? selections : {};

  // 1. Strict check: reject unknown groupIds that carry any non-zero selection
  for (const [incomingGroupId, incomingOpts] of Object.entries(safeSelections)) {
    if (!incomingOpts || typeof incomingOpts !== 'object') continue;
    const hasNonZero = Object.values(incomingOpts).some(
      (v) => typeof v !== 'number' || !Number.isFinite(v) || v !== 0,
    );
    if (!hasNonZero) continue;
    if (!groupsById.has(incomingGroupId)) {
      pushError('UNKNOWN_GROUP', `Неизвестная группа модификаторов «${incomingGroupId}».`);
    }
  }

  let activeBaseOverrideCount = 0;
  const allSelectedOptionIds = new Set<string>();

  // Pre-collect valid selected option IDs for mutex / conditional checks
  for (const group of groups) {
    const selectedForGroup = safeSelections[group.id] ?? {};
    for (const [optId, rawQty] of Object.entries(selectedForGroup)) {
      if (typeof rawQty === 'number' && Number.isInteger(rawQty) && rawQty > 0) {
        allSelectedOptionIds.add(optId);
      }
    }
  }

  for (const group of groups) {
    const selectedForGroup = safeSelections[group.id] ?? {};
    const optionsById = new Map(group.options.map((o) => [o.id, o]));

    // Check group-level conditional rule
    const groupConditionMet =
      !group.dependsOn ||
      isOptionSelectedInMap(safeSelections, group.dependsOn.groupId, group.dependsOn.optionId);

    // 2. Strict check: reject unknown optionIds or malformed quantities inside this group
    for (const [optId, rawQty] of Object.entries(selectedForGroup)) {
      if (rawQty === 0) continue;
      if (!optionsById.has(optId)) {
        pushError('UNKNOWN_OPTION', `Неизвестная опция «${optId}» в группе «${group.name}».`);
        continue;
      }
      if (typeof rawQty !== 'number' || !Number.isFinite(rawQty) || !Number.isInteger(rawQty) || rawQty < 0) {
        pushError(
          'INVALID_QUANTITY',
          `Некорректное количество для опции «${optionsById.get(optId)!.name}».`,
        );
        continue;
      }
      if (!groupConditionMet) {
        pushError(
          'CONDITIONAL_RULE_VIOLATION',
          `Группа «${group.name}» недоступна для текущей комбинации опций.`,
        );
      }
    }

    if (!groupConditionMet) {
      continue;
    }

    const validEntries: { option: ModifierOption; qty: number }[] = [];

    for (const option of group.options) {
      const rawQty = selectedForGroup[option.id] ?? 0;
      if (rawQty === 0) continue;
      if (typeof rawQty !== 'number' || !Number.isFinite(rawQty) || !Number.isInteger(rawQty) || rawQty < 0) {
        // Already recorded INVALID_QUANTITY above
        continue;
      }

      if (!isModifierOptionAvailable(option, branchId, nowMs)) {
        pushError('OPTION_OUT_OF_STOCK', `Опция «${option.name}» сейчас в стоп-листе.`);
        continue;
      }

      // 3. Strict maxQty validation — NEVER silently clamp!
      if (group.type === 'quantity') {
        const effectiveMaxQty = option.maxQty ?? 10;
        if (rawQty > effectiveMaxQty) {
          pushError(
            'MAX_QTY_EXCEEDED',
            `Для опции «${option.name}» максимум ${effectiveMaxQty} шт. (передано ${rawQty}).`,
          );
          continue;
        }
      } else if (rawQty > 1) {
        pushError(
          'MAX_QTY_EXCEEDED',
          `Для опции «${option.name}» в группе «${group.name}» можно выбрать не более 1 шт.`,
        );
        continue;
      }

      // 4. Conditional dependency on option
      if (
        option.dependsOn &&
        !isOptionSelectedInMap(safeSelections, option.dependsOn.groupId, option.dependsOn.optionId)
      ) {
        pushError(
          'CONDITIONAL_RULE_VIOLATION',
          `Опция «${option.name}» требует выбора связанной опции.`,
        );
        continue;
      }

      // 5. Mutual exclusion check
      if (option.mutuallyExclusiveWith && option.mutuallyExclusiveWith.length > 0) {
        const conflicting = option.mutuallyExclusiveWith.find(
          (otherId) => otherId !== option.id && allSelectedOptionIds.has(otherId),
        );
        if (conflicting) {
          pushError(
            'MUTUALLY_EXCLUSIVE_OPTIONS',
            `Опция «${option.name}» несовместима с другой выбранной опцией.`,
          );
          continue;
        }
      }

      // 6. Immutable / mandatory ingredient protection on exclusions (ARC-086)
      if (group.type === 'exclude') {
        const ingName = (option.ingredientName ?? option.name.replace(/^Без\s+/i, '')).trim();
        if (option.isImmutable || lockedIngredientsNormalized.has(ingName.toLowerCase())) {
          pushError(
            'IMMUTABLE_INGREDIENT',
            `Ингредиент «${ingName}» обязателен для рецептуры и не может быть исключён.`,
          );
          continue;
        }
      }

      validEntries.push({ option, qty: rawQty });
      if (!normalizedSelections[group.id]) normalizedSelections[group.id] = {};
      normalizedSelections[group.id][option.id] = rawQty;
    }

    const totalSelectedCount =
      group.type === 'quantity'
        ? validEntries.reduce((acc, item) => acc + item.qty, 0)
        : validEntries.length;

    if (group.type === 'single_required' && totalSelectedCount !== 1) {
      pushError('REQUIRED_MISSING', `Выберите обязательную опцию в группе «${group.name}».`);
    }
    if (group.type === 'single_optional' && totalSelectedCount > 1) {
      pushError('MAX_SELECT_EXCEEDED', `В группе «${group.name}» можно выбрать не более 1 опции.`);
    }
    if (group.type === 'multi' || group.type === 'quantity' || group.type === 'exclude') {
      if (group.minSelect > 0 && totalSelectedCount < group.minSelect) {
        pushError(
          'MIN_SELECT_NOT_MET',
          `В группе «${group.name}» нужно выбрать минимум ${group.minSelect}.`,
        );
      }
      if (group.maxSelect > 0 && totalSelectedCount > group.maxSelect) {
        pushError(
          'MAX_SELECT_EXCEEDED',
          `В группе «${group.name}» можно выбрать максимум ${group.maxSelect}.`,
        );
      }
      if (group.maxTotalSelections && group.maxTotalSelections > 0 && totalSelectedCount > group.maxTotalSelections) {
        pushError(
          'MAX_SELECT_EXCEEDED',
          `В группе «${group.name}» превышен общий лимит опций (${group.maxTotalSelections}).`,
        );
      }
    }

    // Track free units included in group (ARC-084)
    let remainingFreeUnits = Math.max(0, group.freeUnitsIncluded ?? 0);

    for (const { option, qty } of validEntries) {
      // Nutrition recalculation (ARC-087)
      if (option.nutritionKnown === false) {
        missingNutritionData = true;
      } else {
        const mode = option.nutritionMode ?? (group.type === 'exclude' ? 'subtract' : 'add');
        const applyMetric = (baseVal: number, delta: number | undefined): number => {
          if (typeof delta !== 'number' || !Number.isFinite(delta)) return baseVal;
          if (mode === 'replace') return delta;
          if (mode === 'subtract') return baseVal - Math.abs(delta) * qty;
          return baseVal + delta * qty;
        };
        weightGrams = applyMetric(weightGrams, option.weightDeltaGrams);
        kcal = applyMetric(kcal, option.kcalDelta);
        protein = applyMetric(protein, option.proteinDelta);
        fat = applyMetric(fat, option.fatDelta);
        carbs = applyMetric(carbs, option.carbsDelta);
      }

      if (group.type === 'exclude') {
        const ingredient = (option.ingredientName ?? option.name.replace(/^Без\s+/i, '')).trim();
        summaryLines.push({
          groupName: group.name,
          optionLabel: option.name,
          priceDelta: 0,
          isExclusion: true,
        });
        kitchenModifications.push({
          kind: 'exclude',
          groupName: group.name,
          ingredient,
        });
        continue;
      }

      // Add allergens from selected added/substituted options
      if (option.allergens && option.allergens.length > 0) {
        for (const alg of option.allergens) {
          if (alg.trim()) allergenSet.add(alg.trim());
        }
      }

      // Kitchen modification for substitution or addition
      if (option.isSubstitution && option.replacementIngredient) {
        kitchenModifications.push({
          kind: 'substitute',
          groupName: group.name,
          ingredient: option.ingredientName ?? option.name,
          replacement: option.replacementIngredient,
          quantity: qty > 1 ? qty : undefined,
        });
      } else {
        kitchenModifications.push({
          kind: 'add',
          groupName: group.name,
          ingredient: option.ingredientName ?? option.name,
          quantity: group.type === 'quantity' ? qty : undefined,
        });
      }

      const resolvedPrice = resolveModifierOptionPrice(option, branchId);

      if (option.priceMode === 'override') {
        activeBaseOverrideCount += 1;
        if (activeBaseOverrideCount > 1) {
          pushError(
            'MULTIPLE_BASE_OVERRIDES',
            `Нельзя выбрать более одной опции с заменой базовой цены («${option.name}»).`,
          );
          continue;
        }
        baseApplied = resolvedPrice;
        summaryLines.push({
          groupName: group.name,
          optionLabel: option.name,
          priceDelta: 0,
        });
      } else if (option.priceMode === 'free') {
        summaryLines.push({
          groupName: group.name,
          optionLabel: option.name,
          quantity: group.type === 'quantity' ? qty : undefined,
          priceDelta: 0,
        });
      } else {
        const freeUsed = Math.min(qty, remainingFreeUnits);
        remainingFreeUnits -= freeUsed;
        const paidQty = Math.max(0, qty - freeUsed);
        const lineDelta = resolvedPrice * paidQty;
        deltaApplied += lineDelta;
        summaryLines.push({
          groupName: group.name,
          optionLabel: option.name,
          quantity: group.type === 'quantity' ? qty : undefined,
          priceDelta: lineDelta,
        });
      }
    }
  }

  return {
    unitPrice: Math.max(0, Math.round(baseApplied + deltaApplied)),
    baseApplied,
    deltaApplied,
    weightGrams: Math.max(0, Math.round(weightGrams)),
    kcal: Math.max(0, Math.round(kcal)),
    protein: Math.max(0, Math.round(protein * 10) / 10),
    fat: Math.max(0, Math.round(fat * 10) / 10),
    carbs: Math.max(0, Math.round(carbs * 10) / 10),
    missingNutritionData,
    allergenWarnings: Array.from(allergenSet),
    kitchenModifications,
    normalizedSelections,
    valid: validationErrors.length === 0,
    validationErrors,
    validationErrorCodes,
    summaryLines,
  };
}

export interface CartEvaluationInput {
  items: { productId: string; categoryId: string; unitPrice: number; quantity: number }[];
  fulfillment: FulfillmentType;
  branchId: string;
  promoCode?: string;
  customerSegment?: RfmSegment;
  currentDayOfWeek?: number; // 1..7
  currentTimeHHMM?: string; // "13:30"
  baseDeliveryFee: number;
  maxDiscountCapPercent: number;
}

export interface EvaluatedPromotionResult {
  subtotal: number;
  discountAmount: number;
  deliveryFee: number;
  appliedRules: { id: string; title: string; savings: number }[];
  giftProductId?: string;
  cappedByMarginGuard: boolean;
}

function isTimeInRange(current: string, from?: string, to?: string): boolean {
  if (!from || !to) return true;
  return current >= from && current <= to;
}

/**
 * Evaluates active PromotionRules against a cart with compatibility matrix
 * (exclusive / stackable / best_for_guest) and global max discount margin guard.
 */
export function evaluatePromotions(
  rules: PromotionRule[],
  input: CartEvaluationInput,
): EvaluatedPromotionResult {
  const subtotal = input.items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  const normalizedCode = (input.promoCode ?? '').trim().toUpperCase();
  const day = input.currentDayOfWeek ?? 3;
  const time = input.currentTimeHHMM ?? '13:00';

  const candidates: { rule: PromotionRule; savings: number; freeDelivery: boolean; giftProductId?: string }[] = [];

  for (const rule of rules) {
    if (!rule.active) continue;
    if (rule.code && rule.code.trim().toUpperCase() !== normalizedCode) continue;
    if (rule.fulfillment !== 'all' && rule.fulfillment !== input.fulfillment) continue;
    if (rule.branchIds.length > 0 && !rule.branchIds.includes(input.branchId)) continue;
    if (subtotal < rule.minSubtotal) continue;
    if (rule.rfmSegments.length > 0 && (!input.customerSegment || !rule.rfmSegments.includes(input.customerSegment))) {
      continue;
    }
    if (rule.daysOfWeek.length > 0 && !rule.daysOfWeek.includes(day)) continue;
    if (!isTimeInRange(time, rule.timeFrom, rule.timeTo)) continue;

    const eligibleItems =
      rule.categoryIds.length > 0
        ? input.items.filter((i) => rule.categoryIds.includes(i.categoryId))
        : input.items;
    const eligibleSubtotal = eligibleItems.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);
    if (eligibleSubtotal <= 0 && rule.mechanic !== 'free_delivery') continue;

    let savings = 0;
    let freeDelivery = false;
    let giftProductId: string | undefined;

    switch (rule.mechanic) {
      case 'percent_discount':
      case 'pickup_discount':
      case 'first_order':
      case 'birthday':
      case 'happy_hours':
      case 'partner_promo':
        savings = Math.round((eligibleSubtotal * rule.value) / 100);
        break;
      case 'fixed_discount':
        savings = Math.min(eligibleSubtotal, Math.round(rule.value));
        break;
      case 'n_plus_one': {
        // Every 3rd item (2+1) cheapest unit free
        const unitPrices: number[] = [];
        for (const item of eligibleItems) {
          for (let q = 0; q < item.quantity; q += 1) unitPrices.push(item.unitPrice);
        }
        unitPrices.sort((a, b) => a - b);
        const freeCount = Math.floor(unitPrices.length / 3);
        savings = unitPrices.slice(0, freeCount).reduce((a, b) => a + b, 0);
        break;
      }
      case 'combo_fixed': {
        const totalUnits = eligibleItems.reduce((s, i) => s + i.quantity, 0);
        if (totalUnits >= 2 && eligibleSubtotal > rule.value) {
          savings = Math.round(eligibleSubtotal - rule.value);
        }
        break;
      }
      case 'free_delivery':
        if (input.fulfillment === 'delivery' && input.baseDeliveryFee > 0) {
          freeDelivery = true;
          savings = input.baseDeliveryFee;
        }
        break;
      case 'gift_from_amount':
        giftProductId = rule.giftProductId;
        savings = 0;
        break;
      case 'double_cashback':
        savings = 0;
        break;
    }

    if (savings > 0 || freeDelivery || giftProductId) {
      candidates.push({ rule, savings, freeDelivery, giftProductId });
    }
  }

  candidates.sort((a, b) => b.rule.priority - a.rule.priority || b.savings - a.savings);

  const stackableSelected: typeof candidates = [];
  let bestExclusive: (typeof candidates)[number] | null = null;

  for (const c of candidates) {
    if (c.rule.stacking === 'stackable') {
      stackableSelected.push(c);
    } else if (!bestExclusive || c.savings > bestExclusive.savings) {
      bestExclusive = c;
    }
  }

  const stackableTotal = stackableSelected.reduce((s, c) => s + c.savings, 0);
  const exclusiveTotal = bestExclusive ? bestExclusive.savings : 0;

  const chosen =
    exclusiveTotal > stackableTotal && bestExclusive
      ? [bestExclusive]
      : stackableSelected.length > 0
        ? stackableSelected
        : bestExclusive
          ? [bestExclusive]
          : [];

  let deliveryFee = input.fulfillment === 'delivery' ? input.baseDeliveryFee : 0;
  let rawDiscount = 0;
  let giftProductId: string | undefined;

  for (const item of chosen) {
    if (item.freeDelivery) {
      deliveryFee = 0;
    } else {
      rawDiscount += item.savings;
    }
    if (item.giftProductId) {
      giftProductId = item.giftProductId;
    }
  }

  const maxAllowedDiscount = Math.round((subtotal * input.maxDiscountCapPercent) / 100);
  const cappedByMarginGuard = rawDiscount > maxAllowedDiscount && maxAllowedDiscount > 0;
  const discountAmount = cappedByMarginGuard ? maxAllowedDiscount : rawDiscount;

  return {
    subtotal,
    discountAmount,
    deliveryFee,
    appliedRules: chosen.map((c) => ({ id: c.rule.id, title: c.rule.title, savings: c.savings })),
    giftProductId,
    cappedByMarginGuard,
  };
}

export function describePromotionRule(rule: Partial<PromotionRule>): string {
  const parts: string[] = [];
  switch (rule.mechanic) {
    case 'percent_discount':
      parts.push(`Гость получит −${rule.value ?? 10}%`);
      break;
    case 'fixed_discount':
      parts.push(`Гость получит скидку ${rule.value ?? 200} ₽`);
      break;
    case 'pickup_discount':
      parts.push(`Гость получит −${rule.value ?? 15}% на самовывоз`);
      break;
    case 'gift_from_amount':
      parts.push('Гость получит блюдо в подарок за 0 ₽');
      break;
    case 'n_plus_one':
      parts.push('Механика 2+1: каждое 3-е блюдо бесплатно');
      break;
    case 'first_order':
      parts.push(`Скидка −${rule.value ?? 15}% на первый заказ`);
      break;
    case 'birthday':
      parts.push(`Скидка имениннику −${rule.value ?? 20}%`);
      break;
    case 'happy_hours':
      parts.push(`Счастливые часы: −${rule.value ?? 15}%`);
      break;
    case 'free_delivery':
      parts.push('Бесплатная доставка');
      break;
    case 'combo_fixed':
      parts.push(`Комбо по фиксированной цене ${rule.value ?? 1490} ₽`);
      break;
    case 'double_cashback':
      parts.push(`Повышенный кэшбэк ×${rule.value ?? 2} баллами`);
      break;
    case 'partner_promo':
      parts.push(`Партнёрский промокод −${rule.value ?? 10}%`);
      break;
    default:
      parts.push('Специальное предложение');
  }

  if (rule.fulfillment === 'pickup' && rule.mechanic !== 'pickup_discount') {
    parts.push('при самовывозе');
  } else if (rule.fulfillment === 'delivery') {
    parts.push('на доставку');
  }

  if (rule.timeFrom && rule.timeTo) {
    parts.push(`с ${rule.timeFrom} до ${rule.timeTo}`);
  }

  if (rule.minSubtotal && rule.minSubtotal > 0) {
    parts.push(`при заказе от ${rule.minSubtotal.toLocaleString('ru-RU')} ₽`);
  }

  if (rule.code && rule.code.trim()) {
    parts.push(`по коду ${rule.code.trim().toUpperCase()}`);
  } else {
    parts.push('(применяется автоматически)');
  }

  return parts.join(' ');
}

export function classifyRfmSegment(
  customer: Pick<Customer, 'ordersCount' | 'totalSpent' | 'daysSinceLastOrder'>,
  thresholds: RfmThresholds,
): RfmSegment {
  if (customer.daysSinceLastOrder >= thresholds.lostDays) return 'lost';
  if (customer.daysSinceLastOrder >= thresholds.sleepingDays) return 'sleeping';
  if (customer.daysSinceLastOrder >= thresholds.coolingDays) return 'cooling';
  if (customer.totalSpent >= thresholds.vipMinLtv) return 'vip';
  if (customer.ordersCount >= thresholds.loyalMinOrders) return 'loyal';
  if (customer.ordersCount <= 1) return 'new';
  return 'active';
}

export function canCreateBranch(
  currentBranchCount: number,
  license: Pick<LicenseState, 'maxBranches'>,
): { allowed: boolean; remaining: number | null } {
  if (license.maxBranches === null) {
    return { allowed: true, remaining: null };
  }
  const remaining = Math.max(0, license.maxBranches - currentBranchCount);
  return {
    allowed: currentBranchCount < license.maxBranches,
    remaining,
  };
}

export function getNextOrderAction(
  status: OrderStatus,
  fulfillment: FulfillmentType,
): { nextStatus: OrderStatus; label: string } | null {
  switch (status) {
    case 'NEW':
      return { nextStatus: 'ACCEPTED', label: 'Принять заказ' };
    case 'ACCEPTED':
      return { nextStatus: 'PREPARING', label: 'В работу на кухню' };
    case 'PREPARING':
      return fulfillment === 'pickup'
        ? { nextStatus: 'READY_FOR_PICKUP', label: 'Готов к выдаче' }
        : { nextStatus: 'OUT_FOR_DELIVERY', label: 'Передать курьеру' };
    case 'READY_FOR_PICKUP':
      return { nextStatus: 'DELIVERED', label: 'Выдан гостю' };
    case 'OUT_FOR_DELIVERY':
      return { nextStatus: 'DELIVERED', label: 'Доставлен' };
    default:
      return null;
  }
}

export function getSlaSeverity(minutes: number): 'ok' | 'warn' | 'critical' {
  if (minutes >= 40) return 'critical';
  if (minutes >= 20) return 'warn';
  return 'ok';
}

export function filterOrdersForRole(
  orders: Order[],
  role: UserRole,
  assignedBranchIds: string[],
  selectedBranchId: string | 'all',
): Order[] {
  let result = orders;
  if (role === 'BRANCH_MANAGER') {
    result = result.filter((o) => assignedBranchIds.includes(o.branchId));
  }
  if (selectedBranchId !== 'all') {
    result = result.filter((o) => o.branchId === selectedBranchId);
  }
  return result;
}

export function getAccessibleBranchesForRole(
  branches: Branch[],
  role: UserRole,
  assignedBranchIds: string[],
): Branch[] {
  if (role === 'BRANCH_MANAGER') {
    return branches.filter((b) => assignedBranchIds.includes(b.id));
  }
  return branches;
}

// ---------------- CHAPTER 16 (ARC-066, ARC-071, ARC-073, ARC-074): PRODUCT AVAILABILITY & BRANCH PRICING ----------------

export interface ResolvedProductAvailability {
  visibleOnStorefront: boolean;
  orderable: boolean;
  reason: 'ok' | 'lifecycle_hidden' | 'hard_block' | 'branch_stop' | 'global_stop';
  message?: string;
  stopUntil?: string | null;
}

function isTimedStopActive(stopUntil: string | null | undefined, nowMs: number): boolean {
  if (!stopUntil) return false;
  const ts = Date.parse(stopUntil);
  if (!Number.isFinite(ts)) return false;
  return ts > nowMs;
}

export function resolveProductAvailability(
  product: Pick<
    Product,
    'inStock' | 'branchOverrides' | 'lifecycleStatus' | 'hardBlock' | 'hardBlockReason' | 'stopUntil'
  >,
  branchId?: string,
  nowMs: number = Date.now(),
): ResolvedProductAvailability {
  const lifecycle = product.lifecycleStatus ?? 'published';
  if (lifecycle !== 'published') {
    return {
      visibleOnStorefront: false,
      orderable: false,
      reason: 'lifecycle_hidden',
      message: 'Блюдо снято с публикации.',
    };
  }

  // ARC-071: Global hard block CANNOT be overridden by local branch availability
  if (product.hardBlock) {
    return {
      visibleOnStorefront: true,
      orderable: false,
      reason: 'hard_block',
      message: product.hardBlockReason?.trim() || 'Продажа блюда временно заблокирована по всей сети.',
    };
  }

  const override = branchId
    ? (product.branchOverrides ?? []).find((o) => o.branchId === branchId)
    : undefined;

  if (override) {
    const mode = override.availabilityMode ?? (override.inStock ? 'available' : 'stop');
    if (mode === 'stop') {
      // ARC-074: Timed stop lifts automatically once stopUntil passes
      if (override.stopUntil && !isTimedStopActive(override.stopUntil, nowMs)) {
        return { visibleOnStorefront: true, orderable: true, reason: 'ok' };
      }
      return {
        visibleOnStorefront: true,
        orderable: false,
        reason: 'branch_stop',
        message: override.stopReason?.trim() || 'Блюдо временно в стоп-листе филиала.',
        stopUntil: override.stopUntil ?? null,
      };
    }
    if (mode === 'available') {
      return { visibleOnStorefront: true, orderable: true, reason: 'ok' };
    }
  }

  if (!product.inStock) {
    if (product.stopUntil && !isTimedStopActive(product.stopUntil, nowMs)) {
      return { visibleOnStorefront: true, orderable: true, reason: 'ok' };
    }
    return {
      visibleOnStorefront: true,
      orderable: false,
      reason: 'global_stop',
      message: 'Блюдо временно в стоп-листе.',
      stopUntil: product.stopUntil ?? null,
    };
  }

  if (product.stopUntil && isTimedStopActive(product.stopUntil, nowMs)) {
    return {
      visibleOnStorefront: true,
      orderable: false,
      reason: 'global_stop',
      message: 'Блюдо на временном стопе.',
      stopUntil: product.stopUntil,
    };
  }

  return { visibleOnStorefront: true, orderable: true, reason: 'ok' };
}

/**
 * ARC-073: Independent inheritance of current price and oldPrice per branch.
 */
export function resolveProductPricingForBranch(
  product: Pick<Product, 'price' | 'oldPrice' | 'branchOverrides'>,
  branchId?: string,
): { price: number; oldPrice?: number } {
  const override = branchId
    ? (product.branchOverrides ?? []).find((o) => o.branchId === branchId)
    : undefined;
  const price = typeof override?.localPrice === 'number' ? override.localPrice : product.price;
  const oldPrice = typeof override?.localOldPrice === 'number' ? override.localOldPrice : product.oldPrice;
  return { price, oldPrice };
}
