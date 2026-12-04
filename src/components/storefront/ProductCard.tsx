import React from 'react';
import type { Product, ProductCardVariant } from '../../types/domain';
import type { StorefrontPalette } from './storefrontTypes';
import { formatRub, getDiscountPercent } from './storefrontTheme';
import {
  Bag4Icon,
  FireIcon,
  HeartIcon,
  MinusMarkIcon,
  PlusMarkIcon,
  Tuning2Icon,
} from '../icons/SolarIcons';

interface ProductCardProps {
  product: Product;
  price: number;
  inStock: boolean;
  hasRequiredModifiers: boolean;
  hasAnyModifiers: boolean;
  cartQuantity: number;
  isFavorite: boolean;
  palette: StorefrontPalette;
  variant?: ProductCardVariant;
  onOpenProduct: (product: Product) => void;
  onToggleFavorite: (productId: string) => void;
  onQuickAdd: (product: Product) => void;
  onQuickDecrement: (product: Product) => void;
}

const BADGE_LABELS: Record<string, string> = {
  hit: 'Хит',
  new: 'Новинка',
  spicy: 'Острое',
  veg: 'Веган',
};

export function ProductCard({
  product,
  price,
  inStock,
  hasRequiredModifiers,
  hasAnyModifiers,
  cartQuantity,
  isFavorite,
  palette,
  variant = 'editorial_classic',
  onOpenProduct,
  onToggleFavorite,
  onQuickAdd,
  onQuickDecrement,
}: ProductCardProps) {
  const discountPct = getDiscountPercent(price, product.oldPrice);
  const cardRadius = Math.min(22, Math.max(10, palette.radiusPx));

  const getBadgeStyle = (badgeKey: string) => {
    if (badgeKey === 'new') return { backgroundColor: palette.success, color: '#FFFFFF' };
    if (badgeKey === 'spicy') return { backgroundColor: palette.danger, color: '#FFFFFF' };
    return { backgroundColor: palette.badgeBg, color: palette.badgeText };
  };

  const renderBadge = () => (
    <div className="pointer-events-none absolute left-2 top-2 z-10 flex flex-wrap gap-1 sm:left-2.5 sm:top-2.5">
      {discountPct && (
        <span
          className="font-mono-tabular inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10.5px] font-bold shadow-sm sm:px-2.5 sm:text-[11px]"
          style={{ backgroundColor: palette.accent, color: palette.accentText }}
        >
          <FireIcon size={11} />
          −{discountPct}%
        </span>
      )}
      {!discountPct && product.badges[0] && BADGE_LABELS[product.badges[0]] && (
        <span
          className="rounded-full px-2 py-0.5 text-[10.5px] font-semibold shadow-sm sm:px-2.5 sm:text-[11px]"
          style={getBadgeStyle(product.badges[0])}
        >
          {BADGE_LABELS[product.badges[0]]}
        </span>
      )}
    </div>
  );

  const renderFavoriteBtn = () => (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggleFavorite(product.id);
      }}
      aria-label={isFavorite ? 'Убрать из избранного' : 'Добавить в избранное'}
      className="absolute right-2 top-2 z-10 flex h-8 w-8 items-center justify-center rounded-full backdrop-blur-md transition-transform active:scale-90 sm:right-2.5 sm:top-2.5 sm:h-9 sm:w-9"
      style={{
        backgroundColor: palette.isDark ? 'rgba(15, 22, 20, 0.72)' : 'rgba(255, 255, 255, 0.88)',
        border: `1px solid ${palette.border}`,
        color: isFavorite ? palette.accent : palette.muted,
      }}
    >
      <HeartIcon size={16} />
    </button>
  );

  const renderCtaButton = (mode: 'full' | 'compact' | 'circle' = 'full') => {
    if (!inStock) {
      return (
        <button
          type="button"
          disabled
          className={`flex items-center justify-center rounded-full text-[11.5px] font-semibold opacity-55 ${
            mode === 'circle' ? 'h-8 px-2.5' : mode === 'compact' ? 'h-8 px-3 sm:h-9' : 'h-9 w-full sm:h-10'
          }`}
          style={{ backgroundColor: palette.surfaceMuted, color: palette.muted }}
        >
          Нет
        </button>
      );
    }

    if (cartQuantity > 0 && !hasRequiredModifiers) {
      return (
        <div
          className={`flex items-center justify-between rounded-full px-1 ${
            mode === 'circle'
              ? 'h-8 min-w-[82px] sm:h-9 sm:min-w-[92px]'
              : mode === 'compact'
                ? 'h-8 min-w-[86px] sm:h-9 sm:min-w-[96px]'
                : 'h-9 w-full px-1.5 sm:h-10'
          }`}
          style={{
            backgroundColor: palette.accent,
            color: palette.accentText,
          }}
        >
          <button
            type="button"
            onClick={() => onQuickDecrement(product)}
            aria-label="Уменьшить количество"
            className="flex h-6 w-6 items-center justify-center rounded-full transition-colors hover:bg-black/15 sm:h-7 sm:w-7"
          >
            <MinusMarkIcon size={14} />
          </button>
          <span className="tabular-nums text-[12.5px] font-bold sm:text-sm">{cartQuantity}</span>
          <button
            type="button"
            onClick={() => onQuickAdd(product)}
            aria-label="Увеличить количество"
            className="flex h-6 w-6 items-center justify-center rounded-full transition-colors hover:bg-black/15 sm:h-7 sm:w-7"
          >
            <PlusMarkIcon size={14} />
          </button>
        </div>
      );
    }

    if (mode === 'circle') {
      return (
        <button
          type="button"
          onClick={() => (hasRequiredModifiers ? onOpenProduct(product) : onQuickAdd(product))}
          aria-label={hasRequiredModifiers ? `Настроить ${product.name}` : `Добавить ${product.name} в корзину`}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-transform active:scale-90 sm:h-9 sm:w-9"
          style={{
            backgroundColor: palette.accent,
            color: palette.accentText,
          }}
        >
          {hasRequiredModifiers ? <Tuning2Icon size={15} /> : <PlusMarkIcon size={16} />}
        </button>
      );
    }

    const isAccentPrimary = variant === 'boutique_overlay';

    return (
      <button
        type="button"
        onClick={() => (hasRequiredModifiers ? onOpenProduct(product) : onQuickAdd(product))}
        className={`flex items-center justify-center gap-1.5 rounded-full text-[12px] font-semibold transition-all active:scale-[0.98] sm:text-[13px] ${
          mode === 'compact' ? 'h-8 px-3 sm:h-9 sm:px-3.5' : 'h-9 w-full sm:h-10'
        }`}
        style={{
          backgroundColor: isAccentPrimary ? palette.accent : palette.buttonSecondaryBg,
          color: isAccentPrimary ? palette.accentText : palette.buttonSecondaryText,
          border: `1px solid ${isAccentPrimary ? palette.accent : palette.border}`,
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.backgroundColor = palette.accent;
          e.currentTarget.style.color = palette.accentText;
          e.currentTarget.style.borderColor = palette.accent;
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.backgroundColor = isAccentPrimary
            ? palette.accent
            : palette.buttonSecondaryBg;
          e.currentTarget.style.color = isAccentPrimary
            ? palette.accentText
            : palette.buttonSecondaryText;
          e.currentTarget.style.borderColor = isAccentPrimary ? palette.accent : palette.border;
        }}
      >
        {hasRequiredModifiers ? (
          <>
            <Tuning2Icon size={14} />
            <span>Выбрать</span>
          </>
        ) : (
          <>
            <Bag4Icon size={14} />
            <span>{mode === 'compact' ? 'Добавить' : 'В корзину'}</span>
          </>
        )}
      </button>
    );
  };

  /* VARIANT 4: Square Showcase 1:1 — crisp square photo, compact mobile proportions, unboxed + CTA */
  if (variant === 'square_showcase') {
    return (
      <article
        className="group flex flex-col overflow-hidden transition-all duration-200 hover:-translate-y-0.5"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="relative aspect-square w-full overflow-hidden">
          <button
            type="button"
            onClick={() => onOpenProduct(product)}
            className="block h-full w-full text-left focus-visible:outline-none"
            aria-label={`Открыть страницу товара ${product.name}`}
          >
            {product.image ? (
              <img
                src={product.image}
                alt={product.name}
                loading="lazy"
                className={`h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.05] ${
                  !inStock ? 'grayscale opacity-55' : ''
                }`}
              />
            ) : (
              <div
                className="flex h-full w-full items-center justify-center text-sm font-semibold"
                style={{ background: product.accentGradient || palette.surfaceMuted, color: palette.muted }}
              >
                {product.name.slice(0, 2).toUpperCase()}
              </div>
            )}
          </button>
          {renderBadge()}
          {renderFavoriteBtn()}
          {!inStock && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/45">
              <span className="rounded-full bg-black/80 px-2.5 py-1 text-[11px] font-semibold text-white">
                Нет в наличии
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-1 flex-col p-2.5 sm:p-3.5">
          <button
            type="button"
            onClick={() => onOpenProduct(product)}
            className="text-left focus-visible:outline-none"
          >
            <h3
              className="line-clamp-2 text-[13px] font-semibold leading-snug sm:text-[14.5px]"
              style={{ color: palette.heading, fontFamily: palette.headingFont }}
            >
              {product.name}
            </h3>
          </button>

          <div
            className="mt-1 flex items-center gap-1.5 text-[11px] sm:text-[11.5px]"
            style={{ color: palette.muted }}
          >
            <span>{product.weightGrams} г</span>
            {product.piecesCount ? (
              <>
                <span>·</span>
                <span>{product.piecesCount} шт.</span>
              </>
            ) : null}
          </div>

          <div className="mt-auto flex items-center justify-between gap-2 pt-2.5 sm:pt-3">
            <div className="min-w-0">
              <div
                className="tabular-nums text-[15px] font-bold sm:text-[17px]"
                style={{ color: palette.priceText }}
              >
                {formatRub(price)}
              </div>
              {product.oldPrice && product.oldPrice > price && (
                <div
                  className="tabular-nums text-[10.5px] line-through sm:text-[11.5px]"
                  style={{ color: palette.oldPriceText }}
                >
                  {formatRub(product.oldPrice)}
                </div>
              )}
            </div>
            <div className="shrink-0">{renderCtaButton('circle')}</div>
          </div>
        </div>
      </article>
    );
  }

  /* VARIANT 2: Boutique Overlay — dramatic food photography with editorial bottom scrim */
  if (variant === 'boutique_overlay') {
    return (
      <article
        className="group flex flex-col overflow-hidden transition-all duration-300 hover:-translate-y-0.5"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="relative aspect-square w-full overflow-hidden sm:aspect-[4/3.8]">
          <button
            type="button"
            onClick={() => onOpenProduct(product)}
            className="block h-full w-full text-left focus-visible:outline-none"
            aria-label={`Открыть страницу товара ${product.name}`}
          >
            {product.image ? (
              <img
                src={product.image}
                alt={product.name}
                loading="lazy"
                className={`h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.06] ${
                  !inStock ? 'grayscale opacity-55' : ''
                }`}
              />
            ) : (
              <div
                className="flex h-full w-full items-center justify-center text-sm font-medium"
                style={{ background: product.accentGradient || palette.surfaceMuted, color: palette.muted }}
              >
                {product.name.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'linear-gradient(180deg, rgba(12,10,9,0.04) 30%, rgba(12,10,9,0.5) 68%, rgba(12,10,9,0.9) 100%)',
              }}
            />
            <div className="absolute inset-x-0 bottom-0 p-2.5 text-white sm:p-4">
              <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-white/80 sm:text-[11px]">
                <span>{product.weightGrams} г</span>
                {product.piecesCount ? (
                  <>
                    <span>·</span>
                    <span>{product.piecesCount} шт.</span>
                  </>
                ) : null}
              </div>
              <h3
                className="mt-0.5 line-clamp-2 text-[13.5px] font-bold leading-snug text-white sm:text-[15.5px]"
                style={{ fontFamily: palette.headingFont }}
              >
                {product.name}
              </h3>
            </div>
          </button>

          {renderBadge()}
          {renderFavoriteBtn()}

          {!inStock && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/45">
              <span className="rounded-full bg-black/80 px-3 py-1 text-xs font-semibold text-white">
                Временно нет
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 p-2.5 sm:px-3.5 sm:py-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-1.5">
              <span
                className="tabular-nums text-[15px] font-bold sm:text-[17px]"
                style={{ color: palette.priceText }}
              >
                {formatRub(price)}
              </span>
              {product.oldPrice && product.oldPrice > price && (
                <span
                  className="tabular-nums text-[10.5px] line-through sm:text-[11.5px]"
                  style={{ color: palette.oldPriceText }}
                >
                  {formatRub(product.oldPrice)}
                </span>
              )}
            </div>
            {hasAnyModifiers && (
              <div className="mt-0.5 hidden items-center gap-1 text-[11px] sm:inline-flex" style={{ color: palette.accent }}>
                <Tuning2Icon size={12} />
                <span>Настройка состава</span>
              </div>
            )}
          </div>
          <div className="shrink-0">{renderCtaButton('circle')}</div>
        </div>
      </article>
    );
  }

  /* VARIANT 3: Compact Delivery — high-density conversion grid for fast ordering */
  if (variant === 'compact_delivery') {
    return (
      <article
        className="group flex flex-col overflow-hidden transition-all duration-200 hover:shadow-md"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${Math.max(10, cardRadius - 2)}px`,
        }}
      >
        <div className="relative aspect-[16/11] w-full overflow-hidden">
          <button
            type="button"
            onClick={() => onOpenProduct(product)}
            className="block h-full w-full text-left focus-visible:outline-none"
            aria-label={`Открыть страницу товара ${product.name}`}
          >
            {product.image ? (
              <img
                src={product.image}
                alt={product.name}
                loading="lazy"
                className={`h-full w-full object-cover transition-transform duration-400 group-hover:scale-[1.04] ${
                  !inStock ? 'grayscale opacity-55' : ''
                }`}
              />
            ) : (
              <div
                className="flex h-full w-full items-center justify-center text-xs font-medium"
                style={{ background: product.accentGradient || palette.surfaceMuted, color: palette.muted }}
              >
                {product.name.slice(0, 2).toUpperCase()}
              </div>
            )}
          </button>
          {renderBadge()}
          {renderFavoriteBtn()}
        </div>

        <div className="flex flex-1 flex-col p-2.5 sm:p-3">
          <button
            type="button"
            onClick={() => onOpenProduct(product)}
            className="text-left focus-visible:outline-none"
          >
            <h3
              className="line-clamp-2 text-[12.5px] font-bold leading-snug sm:text-[13.5px]"
              style={{ color: palette.heading, fontFamily: palette.headingFont }}
            >
              {product.name}
            </h3>
          </button>

          <div className="mt-1 flex items-center gap-1.5 text-[11px]" style={{ color: palette.muted }}>
            <span>{product.weightGrams} г</span>
            {product.piecesCount ? (
              <>
                <span>·</span>
                <span>{product.piecesCount} шт.</span>
              </>
            ) : null}
          </div>

          <div className="mt-auto flex items-center justify-between gap-2 pt-2.5">
            <div className="min-w-0">
              <div
                className="tabular-nums text-[14.5px] font-bold sm:text-[16px]"
                style={{ color: palette.priceText }}
              >
                {formatRub(price)}
              </div>
              {product.oldPrice && product.oldPrice > price && (
                <div
                  className="tabular-nums text-[10.5px] line-through"
                  style={{ color: palette.oldPriceText }}
                >
                  {formatRub(product.oldPrice)}
                </div>
              )}
            </div>
            <div className="shrink-0">{renderCtaButton('circle')}</div>
          </div>
        </div>
      </article>
    );
  }

  /* VARIANT 1: Editorial Classic (default) */
  return (
    <article
      className="group flex flex-col overflow-hidden transition-all duration-200 hover:-translate-y-0.5"
      style={{
        backgroundColor: palette.surface,
        border: `1px solid ${palette.border}`,
        borderRadius: `${cardRadius}px`,
      }}
    >
      <div className="relative aspect-[4/3] w-full overflow-hidden">
        <button
          type="button"
          onClick={() => onOpenProduct(product)}
          className="block h-full w-full text-left focus-visible:outline-none"
          aria-label={`Открыть страницу товара ${product.name}`}
        >
          {product.image ? (
            <img
              src={product.image}
              alt={product.name}
              loading="lazy"
              className={`h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04] ${
                !inStock ? 'grayscale opacity-55' : ''
              }`}
            />
          ) : (
            <div
              className="flex h-full w-full items-center justify-center text-sm font-medium"
              style={{
                background: product.accentGradient || palette.surfaceMuted,
                color: palette.muted,
              }}
            >
              {product.name.slice(0, 2).toUpperCase()}
            </div>
          )}
        </button>

        {renderBadge()}
        {renderFavoriteBtn()}

        {!inStock && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/45">
            <span className="rounded-full bg-black/75 px-3 py-1 text-xs font-semibold text-white">
              Временно нет
            </span>
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col p-2.5 sm:p-4">
        <button
          type="button"
          onClick={() => onOpenProduct(product)}
          className="text-left focus-visible:outline-none"
        >
          <h3
            className="line-clamp-2 text-[13px] font-semibold leading-snug transition-opacity group-hover:opacity-80 sm:text-[15px]"
            style={{ color: palette.heading, fontFamily: palette.headingFont }}
          >
            {product.name}
          </h3>
        </button>

        <div
          className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] sm:text-[12px]"
          style={{ color: palette.muted }}
        >
          <span>{product.weightGrams} г</span>
          {product.piecesCount ? (
            <>
              <span>·</span>
              <span>{product.piecesCount} шт.</span>
            </>
          ) : null}
          {hasAnyModifiers && (
            <>
              <span>·</span>
              <span className="inline-flex items-center gap-0.5" style={{ color: palette.accent }}>
                <Tuning2Icon size={12} />
                опции
              </span>
            </>
          )}
        </div>

        <p
          className="mt-2 hidden line-clamp-2 text-[12.5px] leading-relaxed sm:block"
          style={{ color: palette.muted }}
        >
          {product.shortDescription}
        </p>

        <div className="mt-auto pt-2.5 sm:pt-3.5">
          <div className="mb-2 flex items-baseline gap-1.5 sm:mb-2.5 sm:gap-2">
            <span
              className="tabular-nums text-[15.5px] font-bold sm:text-[18px]"
              style={{ color: palette.priceText }}
            >
              {formatRub(price)}
            </span>
            {product.oldPrice && product.oldPrice > price && (
              <span
                className="tabular-nums text-[11px] line-through sm:text-[12.5px]"
                style={{ color: palette.oldPriceText }}
              >
                {formatRub(product.oldPrice)}
              </span>
            )}
          </div>

          {renderCtaButton('full')}
        </div>
      </div>
    </article>
  );
}
