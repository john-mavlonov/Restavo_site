import React, { useEffect, useMemo, useState } from 'react';
import type { Category, ModifierGroup, Product, ProductCardVariant } from '../../types/domain';
import {
  calculateProductPriceWithModifiers,
  formatModifierSummaryLabels,
  isModifierOptionAvailable,
  resolveModifierOptionPrice,
  type SelectedModifiersMap,
} from '../../utils/commerceEngine';
import type { StorefrontPalette } from './storefrontTypes';
import { formatRub, getDiscountPercent } from './storefrontTheme';
import { ProductCard } from './ProductCard';
import {
  AddCircleIcon,
  AltArrowLeftIcon,
  Bag4Icon,
  CheckCircleIcon,
  DangerTriangleIcon,
  HeartIcon,
  MinusCircleIcon,
  StarShineIcon,
} from '../icons/SolarIcons';

interface ProductDetailPageProps {
  product: Product;
  category?: Category;
  modifierGroups: ModifierGroup[];
  relatedProducts: Product[];
  branchId?: string;
  allergenNotice?: string;
  price: number;
  inStock: boolean;
  prepMinutes: number;
  isFavorite: boolean;
  favoriteIds: string[];
  palette: StorefrontPalette;
  productCardVariant?: ProductCardVariant;
  getProductPrice: (p: Product) => number;
  isProductAvailable: (p: Product) => boolean;
  getProductModifierGroups: (p: Product) => ModifierGroup[];
  getProductCartQty: (productId: string) => number;
  onNavigateBack: () => void;
  onNavigateCategory: (categoryId: string) => void;
  onOpenProduct: (p: Product) => void;
  onToggleFavorite: (productId: string) => void;
  onAddConfiguredToCart: (input: {
    product: Product;
    quantity: number;
    unitPrice: number;
    selections: SelectedModifiersMap;
    modifierLabels: string[];
    unitWeightGrams?: number;
    unitKcal?: number;
    missingNutritionData?: boolean;
    allergenWarnings?: string[];
  }) => void;
  onQuickAdd: (p: Product) => void;
  onQuickDecrement: (p: Product) => void;
}

function buildInitialSelections(groups: ModifierGroup[], branchId?: string): SelectedModifiersMap {
  const initial: SelectedModifiersMap = {};
  for (const g of groups) {
    if (g.type === 'single_required') {
      const def =
        g.options.find((o) => o.isDefault && isModifierOptionAvailable(o, branchId)) ??
        g.options.find((o) => isModifierOptionAvailable(o, branchId));
      if (def) initial[g.id] = { [def.id]: 1 };
    } else if (g.type === 'single_optional') {
      const def = g.options.find((o) => o.isDefault && isModifierOptionAvailable(o, branchId));
      if (def) initial[g.id] = { [def.id]: 1 };
    }
  }
  return initial;
}

export function ProductDetailPage({
  product,
  category,
  modifierGroups,
  relatedProducts,
  branchId,
  allergenNotice,
  price,
  inStock,
  prepMinutes,
  isFavorite,
  favoriteIds,
  palette,
  productCardVariant = 'editorial_classic',
  getProductPrice,
  isProductAvailable,
  getProductModifierGroups,
  getProductCartQty,
  onNavigateBack,
  onNavigateCategory,
  onOpenProduct,
  onToggleFavorite,
  onAddConfiguredToCart,
  onQuickAdd,
  onQuickDecrement,
}: ProductDetailPageProps) {
  const [selections, setSelections] = useState<SelectedModifiersMap>(() =>
    buildInitialSelections(modifierGroups, branchId),
  );
  const [quantity, setQuantity] = useState(1);
  const [justAdded, setJustAdded] = useState(false);

  // Reset local builder state whenever the guest navigates to another product
  useEffect(() => {
    setSelections(buildInitialSelections(modifierGroups, branchId));
    setQuantity(1);
    setJustAdded(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [product.id, modifierGroups, branchId]);

  const calc = useMemo(
    () =>
      calculateProductPriceWithModifiers(product, modifierGroups, selections, {
        branchLocalPrice: price,
        branchId,
      }),
    [product, modifierGroups, selections, price, branchId],
  );

  const discountPct = getDiscountPercent(price, product.oldPrice);
  const totalPrice = calc.unitPrice * quantity;

  const handleRadioSelect = (group: ModifierGroup, optionId: string) => {
    setSelections((prev) => {
      const current = prev[group.id] ?? {};
      const already = (current[optionId] ?? 0) > 0;
      if (group.type === 'single_optional' && already) {
        return { ...prev, [group.id]: {} };
      }
      return { ...prev, [group.id]: { [optionId]: 1 } };
    });
  };

  const handleToggleOption = (group: ModifierGroup, optionId: string) => {
    setSelections((prev) => {
      const current = { ...(prev[group.id] ?? {}) };
      if ((current[optionId] ?? 0) > 0) {
        delete current[optionId];
      } else {
        const selectedCount = Object.keys(current).length;
        if (group.maxSelect > 0 && selectedCount >= group.maxSelect) {
          return prev;
        }
        current[optionId] = 1;
      }
      return { ...prev, [group.id]: current };
    });
  };

  const handleQtyOption = (group: ModifierGroup, optionId: string, delta: number, maxQty = 10) => {
    setSelections((prev) => {
      const current = { ...(prev[group.id] ?? {}) };
      const currVal = current[optionId] ?? 0;
      const totalInGroup = Object.values(current).reduce((s, n) => s + n, 0);
      if (delta > 0 && group.maxSelect > 0 && totalInGroup >= group.maxSelect) {
        return prev;
      }
      const nextVal = Math.max(0, Math.min(maxQty, currVal + delta));
      if (nextVal === 0) {
        delete current[optionId];
      } else {
        current[optionId] = nextVal;
      }
      return { ...prev, [group.id]: current };
    });
  };

  const handleSubmit = () => {
    if (!inStock || !calc.valid) return;
    const labels = formatModifierSummaryLabels(calc.summaryLines);
    onAddConfiguredToCart({
      product,
      quantity,
      unitPrice: calc.unitPrice,
      selections: calc.normalizedSelections,
      modifierLabels: labels,
      unitWeightGrams: calc.weightGrams,
      unitKcal: calc.kcal,
      missingNutritionData: calc.missingNutritionData,
      allergenWarnings: calc.allergenWarnings,
    });
    setJustAdded(true);
    window.setTimeout(() => setJustAdded(false), 1400);
  };

  const modifiersSection = modifierGroups.length > 0 ? (
    <div
      className="mt-6 space-y-5 border-t pt-6"
      style={{ borderColor: palette.border }}
    >
      {modifierGroups.map((group) => {
        const selectedForGroup = selections[group.id] ?? {};
        const groupHint =
          group.type === 'single_required'
            ? 'Обязательно · выберите 1'
            : group.type === 'single_optional'
              ? 'По желанию · до 1'
              : group.type === 'exclude'
                ? 'Исключить ингредиенты'
                : group.maxSelect > 0
                  ? `Можно выбрать до ${group.maxSelect}`
                  : 'Любое количество';

        return (
          <section key={group.id} className="space-y-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-[15px] font-semibold" style={{ color: palette.heading }}>
                {group.name}
              </h2>
              <span
                className="text-[12px] font-medium"
                style={{
                  color: group.type === 'single_required' ? palette.accent : palette.muted,
                }}
              >
                {groupHint}
              </span>
            </div>

            {group.type === 'quantity' ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {group.options.map((opt) => {
                  const qty = selectedForGroup[opt.id] ?? 0;
                  const active = qty > 0;
                  const available = isModifierOptionAvailable(opt, branchId);
                  const optPrice = resolveModifierOptionPrice(opt, branchId);
                  return (
                    <div
                      key={opt.id}
                      className="flex min-h-[48px] items-center justify-between gap-3 rounded-2xl px-3.5 py-2 transition-colors"
                      style={{
                        backgroundColor: active ? palette.accentSoft : palette.surface,
                        border: `1px solid ${active ? palette.accent : palette.border}`,
                        opacity: available ? 1 : 0.45,
                      }}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[13.5px] font-medium" style={{ color: palette.heading }}>
                          {opt.name}
                        </div>
                        <div className="tabular-nums text-[12px]" style={{ color: palette.muted }}>
                          {!available
                            ? 'В стоп-листе'
                            : optPrice > 0
                              ? `+${formatRub(optPrice)}`
                              : 'Бесплатно'}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={!available || qty === 0}
                          onClick={() => handleQtyOption(group, opt.id, -1, opt.maxQty ?? 10)}
                          aria-label={`Уменьшить ${opt.name}`}
                          className="flex h-8 w-8 items-center justify-center rounded-full disabled:opacity-35"
                          style={{
                            backgroundColor: palette.surfaceMuted,
                            color: palette.heading,
                          }}
                        >
                          <MinusCircleIcon size={16} />
                        </button>
                        <span className="tabular-nums min-w-[18px] text-center text-xs font-semibold" style={{ color: palette.heading }}>
                          {qty}
                        </span>
                        <button
                          type="button"
                          disabled={!available || (opt.maxQty ? qty >= opt.maxQty : false)}
                          onClick={() => handleQtyOption(group, opt.id, 1, opt.maxQty ?? 10)}
                          aria-label={`Увеличить ${opt.name}`}
                          className="flex h-8 w-8 items-center justify-center rounded-full disabled:opacity-35"
                          style={{
                            backgroundColor: active ? palette.accent : palette.surfaceMuted,
                            color: active ? palette.accentText : palette.heading,
                          }}
                        >
                          <AddCircleIcon size={16} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {group.options.map((opt) => {
                  const selected = (selectedForGroup[opt.id] ?? 0) > 0;
                  const available = isModifierOptionAvailable(opt, branchId);
                  const optPrice = resolveModifierOptionPrice(opt, branchId);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={!available}
                      onClick={() => handleToggleOption(group, opt.id)}
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 py-2 text-[13.5px] font-medium transition-colors disabled:opacity-45"
                      style={{
                        backgroundColor: selected ? palette.accent : palette.surface,
                        color: selected ? palette.accentText : palette.heading,
                        border: `1px solid ${selected ? palette.accent : palette.border}`,
                      }}
                    >
                      <span>{opt.name}</span>
                      {optPrice > 0 && (
                        <span className="tabular-nums text-[12px] opacity-85">+{formatRub(optPrice)}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}
    </div>
  ) : null;

  const upsellsSection = relatedProducts.length > 0 ? (
    <section className="mt-14 border-t pt-10" style={{ borderColor: palette.border }}>
      <div className="text-[11px] font-bold uppercase tracking-[0.14em]" style={{ color: palette.muted }}>
        Ещё из этой категории
      </div>
      <h2
        className="mt-1 text-2xl font-bold tracking-tight"
        style={{ color: palette.heading, fontFamily: palette.headingFont }}
      >
        С этим часто выбирают
      </h2>
      <div className="mt-5 grid grid-cols-2 gap-3.5 sm:gap-5 lg:grid-cols-4">
        {relatedProducts.slice(0, 4).map((rel) => {
          const relGroups = getProductModifierGroups(rel);
          const hasReq = relGroups.some((g) => g.type === 'single_required');
          return (
            <ProductCard
              key={rel.id}
              product={rel}
              price={getProductPrice(rel)}
              inStock={isProductAvailable(rel)}
              hasRequiredModifiers={hasReq}
              hasAnyModifiers={relGroups.length > 0}
              cartQuantity={getProductCartQty(rel.id)}
              isFavorite={favoriteIds.includes(rel.id)}
              palette={palette}
              variant={productCardVariant}
              onOpenProduct={onOpenProduct}
              onToggleFavorite={onToggleFavorite}
              onQuickAdd={onQuickAdd}
              onQuickDecrement={onQuickDecrement}
            />
          );
        })}
      </div>
    </section>
  ) : null;

  const nativePdp = (
    <div className="mx-auto max-w-[1280px] px-4 pb-8 pt-5 sm:px-6 md:pb-16 lg:px-8">
      {/* Breadcrumb navigation — exactly like original Rice&Roll */}
      <nav
        aria-label="Хлебные крошки"
        className="mb-5 flex flex-wrap items-center gap-2 text-[13px]"
        style={{ color: palette.muted }}
      >
        <button
          type="button"
          onClick={onNavigateBack}
          className="inline-flex items-center gap-1.5 font-medium transition-opacity hover:opacity-75"
          style={{ color: palette.heading }}
        >
          <AltArrowLeftIcon size={16} />
          <span>Меню</span>
        </button>
        {category && (
          <>
            <span>/</span>
            <button
              type="button"
              onClick={() => onNavigateCategory(category.id)}
              className="transition-opacity hover:opacity-75"
              style={{ color: palette.muted }}
            >
              {category.name}
            </button>
          </>
        )}
        <span>/</span>
        <span className="truncate font-medium" style={{ color: palette.heading }}>
          {product.name}
        </span>
      </nav>

      {/* Main 2-column split on desktop, clean stacked flow on mobile */}
      <div className="grid grid-cols-1 gap-7 lg:grid-cols-12 lg:gap-12">
        {/* Left: Large editorial rounded photo */}
        <div className="lg:col-span-6">
          <div
            className="relative aspect-[4/3] w-full overflow-hidden lg:sticky lg:top-24 lg:aspect-square"
            style={{
              borderRadius: '26px',
              backgroundColor: palette.surfaceMuted,
              border: `1px solid ${palette.border}`,
            }}
          >
            {product.image ? (
              <img
                src={product.image}
                alt={product.name}
                className={`h-full w-full object-cover ${!inStock ? 'grayscale opacity-55' : ''}`}
              />
            ) : (
              <div
                className="flex h-full w-full items-center justify-center text-4xl font-bold"
                style={{ background: product.accentGradient || palette.surfaceMuted, color: palette.muted }}
              >
                {product.name.slice(0, 2).toUpperCase()}
              </div>
            )}

            {discountPct && (
              <span
                className="font-mono-tabular absolute left-4 top-4 rounded-full px-3 py-1 text-xs font-bold shadow-sm"
                style={{ backgroundColor: palette.accent, color: palette.accentText }}
              >
                −{discountPct}%
              </span>
            )}

            {!inStock && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/45">
                <span className="rounded-full bg-black/80 px-4 py-1.5 text-sm font-semibold text-white">
                  Временно нет в наличии
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Right: Product details + Inline Modifiers + Purchase Bar */}
        <div className="flex flex-col lg:col-span-6">
          {/* Eyebrow category */}
          {category && (
            <div
              className="text-[11px] font-bold uppercase tracking-[0.14em]"
              style={{ color: palette.muted }}
            >
              {category.name}
            </div>
          )}

          {/* Title + Favorite circle button */}
          <div className="mt-1.5 flex items-start justify-between gap-4">
            <h1
              className="text-2xl font-bold leading-tight tracking-tight sm:text-4xl"
              style={{ color: palette.heading, fontFamily: palette.headingFont }}
            >
              {product.name}
            </h1>
            <button
              type="button"
              onClick={() => onToggleFavorite(product.id)}
              aria-label={isFavorite ? 'Убрать из избранного' : 'В избранное'}
              aria-pressed={isFavorite}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-all active:scale-90"
              style={{
                backgroundColor: isFavorite
                  ? palette.isDark
                    ? 'rgba(225, 29, 72, 0.22)'
                    : 'rgba(255, 241, 242, 0.96)'
                  : palette.surface,
                border: `1px solid ${isFavorite ? 'rgba(225, 29, 72, 0.45)' : palette.border}`,
                color: isFavorite ? '#E11D48' : palette.heading,
                boxShadow: isFavorite ? '0 4px 12px rgba(225, 29, 72, 0.18)' : undefined,
              }}
            >
              {isFavorite ? (
                <svg width={20} height={20} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
                </svg>
              ) : (
                <HeartIcon size={20} />
              )}
            </button>
          </div>

          {/* Description */}
          <p className="mt-3.5 text-[15px] leading-relaxed" style={{ color: palette.muted }}>
            {product.fullDescription || product.shortDescription}
          </p>

          {/* Subtle offer / badges row */}
          {(discountPct || product.badges.length > 0) && (
            <div className="mt-4 flex flex-wrap gap-2">
              {discountPct && (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold"
                  style={{ backgroundColor: palette.accent, color: palette.accentText }}
                >
                  <StarShineIcon size={15} />
                  Спецпредложение
                </span>
              )}
              {product.badges.map((b) => (
                <span
                  key={b}
                  className="rounded-full px-3 py-1 text-xs font-medium"
                  style={{
                    backgroundColor: palette.surfaceMuted,
                    color: palette.heading,
                    border: `1px solid ${palette.border}`,
                  }}
                >
                  {b === 'hit' ? 'Хит продаж' : b === 'new' ? 'Новинка' : b === 'spicy' ? 'Острое' : 'Веган'}
                </span>
              ))}
            </div>
          )}

          {/* Hairline specification grid (Вес / Количество / Калории / БЖУ) */}
          {(() => {
            const hasKcal = calc.kcal > 0;
            const hasMacros = calc.protein > 0 || calc.fat > 0 || calc.carbs > 0;
            const hasWeight = calc.weightGrams > 0;
            const hasPieces = Boolean(product.piecesCount);
            if (!hasWeight && !hasPieces && !hasKcal && !hasMacros) return null;
            return (
              <div
                className="mt-6 grid grid-cols-2 gap-4 border-y py-4 sm:grid-cols-4"
                style={{ borderColor: palette.border }}
              >
                {hasWeight && (
                  <div>
                    <div className="text-[12px]" style={{ color: palette.muted }}>
                      Вес
                    </div>
                    <div className="tabular-nums mt-0.5 text-[15px] font-semibold" style={{ color: palette.heading }}>
                      {calc.weightGrams} г
                    </div>
                  </div>
                )}
                {hasPieces && (
                  <div>
                    <div className="text-[12px]" style={{ color: palette.muted }}>
                      Количество
                    </div>
                    <div className="tabular-nums mt-0.5 text-[15px] font-semibold" style={{ color: palette.heading }}>
                      {product.piecesCount} шт.
                    </div>
                  </div>
                )}
                {hasKcal && (
                  <div>
                    <div className="text-[12px]" style={{ color: palette.muted }}>
                      Энергия
                    </div>
                    <div className="tabular-nums mt-0.5 text-[15px] font-semibold" style={{ color: palette.heading }}>
                      {calc.kcal} ккал
                    </div>
                  </div>
                )}
                {hasMacros && (
                  <div>
                    <div className="text-[12px]" style={{ color: palette.muted }}>
                      Б / Ж / У
                    </div>
                    <div className="tabular-nums mt-0.5 text-[14px] font-semibold" style={{ color: palette.heading }}>
                      {calc.protein} / {calc.fat} / {calc.carbs} г
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {calc.missingNutritionData && (
            <div className="mt-2 text-[12px]" style={{ color: palette.muted }}>
              Для части выбранных добавок КБЖУ не указано производителем — показаны базовые значения без вымышленного пересчёта.
            </div>
          )}

          {/* Ingredients & allergens */}
          {product.ingredients && (
            <div className="mt-4 text-[13.5px] leading-relaxed" style={{ color: palette.text }}>
              <span className="font-semibold" style={{ color: palette.heading }}>
                Состав:{' '}
              </span>
              <span style={{ color: palette.muted }}>{product.ingredients}</span>
            </div>
          )}

          {calc.allergenWarnings.length > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[12px]" style={{ color: palette.muted }}>
              <span className="font-medium">Аллергены:</span>
              {calc.allergenWarnings.map((alg) => (
                <span
                  key={alg}
                  className="rounded-md px-2 py-0.5"
                  style={{ backgroundColor: palette.surfaceMuted, color: palette.text }}
                >
                  {alg}
                </span>
              ))}
            </div>
          )}
          {allergenNotice && (
            <p className="mt-2 text-[11.5px] leading-relaxed" style={{ color: palette.muted }}>
              {allergenNotice}
            </p>
          )}

          {/* INLINE MODIFIERS & EXCLUSIONS — directly on the product page, NO modal! */}
          {modifierGroups.length > 0 && (
            <div
              className="mt-6 space-y-5 border-t pt-6"
              style={{ borderColor: palette.border }}
            >
              {modifierGroups.map((group) => {
                const selectedForGroup = selections[group.id] ?? {};
                const groupHint =
                  group.type === 'single_required'
                    ? 'Обязательно · выберите 1'
                    : group.type === 'single_optional'
                      ? 'По желанию · до 1'
                      : group.type === 'exclude'
                        ? 'Исключить ингредиенты'
                        : group.maxSelect > 0
                          ? `Можно выбрать до ${group.maxSelect}`
                          : 'Любое количество';

                return (
                  <section key={group.id} className="space-y-2.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h2 className="text-[15px] font-semibold" style={{ color: palette.heading }}>
                        {group.name}
                      </h2>
                      <span
                        className="text-[12px] font-medium"
                        style={{
                          color: group.type === 'single_required' ? palette.accent : palette.muted,
                        }}
                      >
                        {groupHint}
                      </span>
                    </div>

                    {/* Quantity modifier rows */}
                    {group.type === 'quantity' ? (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {group.options.map((opt) => {
                          const qty = selectedForGroup[opt.id] ?? 0;
                          const active = qty > 0;
                          const available = isModifierOptionAvailable(opt, branchId);
                          const optPrice = resolveModifierOptionPrice(opt, branchId);
                          return (
                            <div
                              key={opt.id}
                              className="flex min-h-[48px] items-center justify-between gap-3 rounded-2xl px-3.5 py-2 transition-colors"
                              style={{
                                backgroundColor: active ? palette.accentSoft : palette.surface,
                                border: `1px solid ${active ? palette.accent : palette.border}`,
                                opacity: available ? 1 : 0.45,
                              }}
                            >
                              <div className="min-w-0">
                                <div className="truncate text-[13.5px] font-medium" style={{ color: palette.heading }}>
                                  {opt.name}
                                </div>
                                <div className="tabular-nums text-[12px]" style={{ color: palette.muted }}>
                                  {!available
                                    ? 'В стоп-листе'
                                    : optPrice > 0
                                      ? `+${formatRub(optPrice)}`
                                      : 'Бесплатно'}
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={!available || qty === 0}
                                  onClick={() => handleQtyOption(group, opt.id, -1, opt.maxQty ?? 10)}
                                  aria-label={`Уменьшить ${opt.name}`}
                                  className="flex h-8 w-8 items-center justify-center rounded-full disabled:opacity-35"
                                  style={{
                                    backgroundColor: palette.surfaceMuted,
                                    color: palette.heading,
                                  }}
                                >
                                  <MinusCircleIcon size={16} />
                                </button>
                                <span
                                  className="tabular-nums w-5 text-center text-sm font-semibold"
                                  style={{ color: palette.heading }}
                                >
                                  {qty}
                                </span>
                                <button
                                  type="button"
                                  disabled={!available || qty >= (opt.maxQty ?? 10)}
                                  onClick={() => handleQtyOption(group, opt.id, 1, opt.maxQty ?? 10)}
                                  aria-label={`Добавить ${opt.name}`}
                                  className="flex h-8 w-8 items-center justify-center rounded-full disabled:opacity-35"
                                  style={{
                                    backgroundColor: palette.accent,
                                    color: palette.accentText,
                                  }}
                                >
                                  <AddCircleIcon size={16} />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      /* Single / Multi / Exclude tactile selector cards */
                      <div className="flex flex-wrap gap-2">
                        {group.options.map((opt) => {
                          const isSelected = (selectedForGroup[opt.id] ?? 0) > 0;
                          const isRadio =
                            group.type === 'single_required' || group.type === 'single_optional';
                          const isExclude = group.type === 'exclude';
                          const available = isModifierOptionAvailable(opt, branchId);
                          const optPrice = resolveModifierOptionPrice(opt, branchId);

                          return (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={!available}
                              onClick={() =>
                                isRadio
                                  ? handleRadioSelect(group, opt.id)
                                  : handleToggleOption(group, opt.id)
                              }
                              className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl px-3.5 py-2 text-left text-[13.5px] font-medium transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"
                              style={{
                                backgroundColor: isSelected ? palette.accent : palette.surface,
                                color: isSelected ? palette.accentText : palette.heading,
                                border: `1px solid ${isSelected ? palette.accent : palette.border}`,
                              }}
                            >
                              {isSelected && <CheckCircleIcon size={15} className="shrink-0" />}
                              <span className={isExclude && isSelected ? 'line-through' : ''}>
                                {opt.name}
                              </span>
                              {!isExclude && optPrice > 0 && (
                                <span
                                  className="tabular-nums text-[12px]"
                                  style={{
                                    color: isSelected ? 'rgba(255,255,255,0.88)' : palette.muted,
                                  }}
                                >
                                  {opt.priceMode === 'override'
                                    ? formatRub(optPrice)
                                    : `+${formatRub(optPrice)}`}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}

          {/* Validation alert if any required modifier is missing */}
          {!calc.valid && calc.validationErrors.length > 0 && (
            <div
              className="mt-5 flex items-start gap-2 rounded-2xl px-3.5 py-2.5 text-xs font-medium"
              style={{
                backgroundColor: 'rgba(220, 38, 38, 0.1)',
                border: '1px solid rgba(220, 38, 38, 0.28)',
                color: '#DC2626',
              }}
            >
              <DangerTriangleIcon size={17} className="mt-0.5 shrink-0" />
              <span>{calc.validationErrors[0]}</span>
            </div>
          )}

          {/* Purchase Bar (Price + Quantity Stepper + Full-Width Add Button) */}
          <div className="mt-8 space-y-4">
            <div className="flex items-end justify-between gap-4">
              <div>
                {product.oldPrice && product.oldPrice > price && (
                  <div
                    className="tabular-nums text-sm line-through"
                    style={{ color: palette.muted }}
                  >
                    {formatRub(product.oldPrice * quantity)}
                  </div>
                )}
                <div
                  className="tabular-nums text-3xl font-bold tracking-tight"
                  style={{ color: palette.heading }}
                >
                  {formatRub(totalPrice)}
                </div>
              </div>

              {/* Quantity pill stepper matching reference */}
              <div
                className="inline-flex h-11 items-center gap-3 rounded-full px-2"
                style={{
                  backgroundColor: palette.surface,
                  border: `1px solid ${palette.border}`,
                }}
              >
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  aria-label="Уменьшить количество"
                  className="flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:opacity-75"
                  style={{ color: palette.heading }}
                >
                  <MinusCircleIcon size={18} />
                </button>
                <span
                  className="tabular-nums min-w-[20px] text-center text-[15px] font-semibold"
                  style={{ color: palette.heading }}
                >
                  {quantity}
                </span>
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.min(20, q + 1))}
                  aria-label="Увеличить количество"
                  className="flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:opacity-75"
                  style={{ color: palette.heading }}
                >
                  <AddCircleIcon size={18} />
                </button>
              </div>
            </div>

            <button
              type="button"
              disabled={!inStock || !calc.valid}
              onClick={handleSubmit}
              className="flex h-[54px] w-full items-center justify-between rounded-full px-6 text-[15px] font-semibold shadow-sm transition-all active:scale-[0.99] disabled:opacity-45"
              style={{
                backgroundColor: justAdded ? '#15803D' : palette.accent,
                color: palette.accentText,
              }}
            >
              <span className="inline-flex items-center gap-2.5">
                {justAdded ? <CheckCircleIcon size={20} /> : <Bag4Icon size={20} />}
                <span>{justAdded ? 'Добавлено в корзину' : 'Добавить в корзину'}</span>
              </span>
              <span className="tabular-nums font-bold">{formatRub(totalPrice)}</span>
            </button>

            <p className="text-center text-[12.5px]" style={{ color: palette.muted }}>
              Соберём после оформления и уточним время доставки · готовка ~{prepMinutes} мин
            </p>
          </div>
        </div>
      </div>

      {/* Related dishes section — "ЕЩЁ ИЗ ЭТОЙ КАТЕГОРИИ" */}
      {upsellsSection}
    </div>
  );

  return nativePdp;
}
