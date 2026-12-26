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

  const renderFavoriteHeart = (size = 16) =>
    isFavorite ? (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden="true"
      >
        <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
      </svg>
    ) : (
      <HeartIcon size={size} />
    );

  const renderFavoriteBtn = () => (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggleFavorite(product.id);
      }}
      aria-label={isFavorite ? 'Убрать из избранного' : 'Добавить в избранное'}
      aria-pressed={isFavorite}
      className="absolute right-2 top-2 z-10 flex h-8 w-8 items-center justify-center rounded-full backdrop-blur-md transition-all active:scale-90 sm:right-2.5 sm:top-2.5 sm:h-9 sm:w-9"
      style={{
        backgroundColor: isFavorite
          ? palette.isDark
            ? 'rgba(225, 29, 72, 0.22)'
            : 'rgba(255, 241, 242, 0.96)'
          : palette.isDark
            ? 'rgba(15, 22, 20, 0.72)'
            : 'rgba(255, 255, 255, 0.88)',
        border: `1px solid ${isFavorite ? 'rgba(225, 29, 72, 0.45)' : palette.border}`,
        color: isFavorite ? '#E11D48' : palette.muted,
        boxShadow: isFavorite ? '0 4px 12px rgba(225, 29, 72, 0.2)' : undefined,
      }}
    >
      {renderFavoriteHeart(16)}
    </button>
  );

  const renderImage = (aspectClass = 'aspect-[4/3]') => (
    <button
      type="button"
      onClick={() => onOpenProduct(product)}
      className={`relative block w-full overflow-hidden text-left ${aspectClass}`}
      style={{ backgroundColor: palette.surfaceMuted }}
    >
      {product.image ? (
        <img
          src={product.image}
          alt={product.name}
          loading="lazy"
          className={`h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04] ${
            !inStock ? 'grayscale opacity-60' : ''
          }`}
        />
      ) : (
        <div
          className="flex h-full w-full items-center justify-center text-xs font-semibold"
          style={{ color: palette.muted }}
        >
          {product.name}
        </div>
      )}
      {!inStock && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/35">
          <span className="rounded-full bg-black/70 px-3 py-1 text-[11px] font-semibold text-white">
            Временно нет
          </span>
        </div>
      )}
    </button>
  );

  const renderPrice = (sizeClass = 'text-[15px] sm:text-[16px]', lightOnDark = false) => (
    <div className="flex flex-wrap items-baseline gap-1.5">
      <span
        className={`tabular-nums font-bold ${sizeClass}`}
        style={{ color: lightOnDark ? '#FFFFFF' : palette.priceText }}
      >
        {formatRub(price)}
      </span>
      {product.oldPrice && product.oldPrice > price && (
        <span
          className="tabular-nums text-[11.5px] line-through"
          style={{ color: lightOnDark ? 'rgba(255,255,255,0.68)' : palette.oldPriceText }}
        >
          {formatRub(product.oldPrice)}
        </span>
      )}
    </div>
  );

  const renderCtaButton = (mode: 'full' | 'compact' | 'circle' = 'full', forceAccent = false) => {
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

    const isAccentPrimary = forceAccent || variant === 'boutique_overlay' || variant === 'neon_accent_border';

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

  const metaLine = `${product.weightGrams} г${product.piecesCount ? ` · ${product.piecesCount} шт` : ''}${product.kcal ? ` · ${product.kcal} ккал` : ''}`;

  // 1. boutique_overlay
  if (variant === 'boutique_overlay') {
    return (
      <article
        className="group relative flex flex-col overflow-hidden transition-all duration-200 hover:-translate-y-0.5"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="relative">
          {renderBadge()}
          {renderFavoriteBtn()}
          {renderImage('aspect-[4/3]')}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/60 to-transparent" />
          <div className="pointer-events-none absolute bottom-2 left-3 text-[11px] font-medium text-white/90">
            {metaLine}
          </div>
        </div>
        <div className="flex flex-1 flex-col justify-between gap-2.5 p-3.5">
          <div>
            <button
              type="button"
              onClick={() => onOpenProduct(product)}
              className="line-clamp-2 text-left text-[14.5px] font-bold leading-snug hover:opacity-80"
              style={{ color: palette.heading, fontFamily: palette.headingFont }}
            >
              {product.name}
            </button>
            {product.shortDescription && (
              <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed" style={{ color: palette.muted }}>
                {product.shortDescription}
              </p>
            )}
          </div>
          <div className="space-y-2 pt-1">
            {renderPrice('text-[16px]')}
            {renderCtaButton('full', true)}
          </div>
        </div>
      </article>
    );
  }

  // 2. compact_delivery
  if (variant === 'compact_delivery') {
    return (
      <article
        className="group relative flex flex-col overflow-hidden transition-all"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${Math.min(16, cardRadius)}px`,
        }}
      >
        <div className="relative">
          {renderBadge()}
          {renderFavoriteBtn()}
          {renderImage('aspect-[16/11]')}
        </div>
        <div className="flex flex-1 flex-col justify-between gap-2 p-2.5 sm:p-3">
          <div>
            <button
              type="button"
              onClick={() => onOpenProduct(product)}
              className="line-clamp-2 text-left text-[13.5px] font-semibold leading-tight"
              style={{ color: palette.heading }}
            >
              {product.name}
            </button>
            <div className="mt-0.5 text-[11px]" style={{ color: palette.muted }}>
              {product.weightGrams} г{hasAnyModifiers ? ' · опции' : ''}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            {renderPrice('text-[14.5px]')}
            {renderCtaButton('compact')}
          </div>
        </div>
      </article>
    );
  }

  // 3. square_showcase
  if (variant === 'square_showcase') {
    return (
      <article
        className="group relative flex flex-col overflow-hidden transition-all hover:-translate-y-0.5"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="relative">
          {renderBadge()}
          {renderFavoriteBtn()}
          {renderImage('aspect-square')}
        </div>
        <div className="flex flex-1 flex-col justify-between gap-2 p-3">
          <div>
            <button
              type="button"
              onClick={() => onOpenProduct(product)}
              className="line-clamp-2 text-left text-[14px] font-semibold leading-snug"
              style={{ color: palette.heading }}
            >
              {product.name}
            </button>
            <div className="mt-0.5 text-[11px]" style={{ color: palette.muted }}>
              {product.weightGrams} г
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            {renderPrice('text-[15px]')}
            {renderCtaButton('circle')}
          </div>
        </div>
      </article>
    );
  }

  // 4. glass_float
  if (variant === 'glass_float') {
    return (
      <article
        className="group relative flex flex-col overflow-hidden backdrop-blur-xl transition-all hover:-translate-y-0.5"
        style={{
          backgroundColor: `color-mix(in srgb, ${palette.surface} 74%, ${palette.accent} 6%)`,
          border: `1px solid color-mix(in srgb, ${palette.accent} 26%, ${palette.border})`,
          borderRadius: `${cardRadius}px`,
          boxShadow: palette.isDark
            ? '0 10px 28px rgba(0,0,0,0.35)'
            : '0 8px 24px rgba(15,23,42,0.06)',
        }}
      >
        <div className="relative p-2 pb-0">
          <div className="relative overflow-hidden" style={{ borderRadius: `${Math.max(8, cardRadius - 6)}px` }}>
            {renderBadge()}
            {renderFavoriteBtn()}
            {renderImage('aspect-[4/3]')}
          </div>
        </div>
        <div className="flex flex-1 flex-col justify-between gap-2.5 p-3.5">
          <div>
            <button
              type="button"
              onClick={() => onOpenProduct(product)}
              className="line-clamp-2 text-left text-[14px] font-bold leading-snug"
              style={{ color: palette.heading }}
            >
              {product.name}
            </button>
            <p className="mt-1 line-clamp-2 text-[11.5px]" style={{ color: palette.muted }}>
              {product.shortDescription || metaLine}
            </p>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            {renderPrice('text-[15.5px]')}
            {renderCtaButton('circle')}
          </div>
        </div>
      </article>
    );
  }

  // 5. minimal_gallery
  if (variant === 'minimal_gallery') {
    return (
      <article className="group relative flex flex-col transition-all">
        <div className="relative overflow-hidden" style={{ borderRadius: `${cardRadius}px` }}>
          {renderBadge()}
          {renderFavoriteBtn()}
          {renderImage('aspect-[4/3]')}
        </div>
        <div className="flex flex-1 flex-col justify-between gap-2 px-1 pt-2.5">
          <div>
            <button
              type="button"
              onClick={() => onOpenProduct(product)}
              className="line-clamp-2 text-left text-[14.5px] font-semibold leading-snug"
              style={{ color: palette.heading }}
            >
              {product.name}
            </button>
            <div className="mt-0.5 text-[11.5px]" style={{ color: palette.muted }}>
              {metaLine}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            {renderPrice('text-[15px]')}
            {renderCtaButton('circle')}
          </div>
        </div>
      </article>
    );
  }

  // 6. split_horizontal
  if (variant === 'split_horizontal') {
    return (
      <article
        className="group relative flex items-stretch gap-3 overflow-hidden p-2.5 transition-all hover:-translate-y-0.5"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="relative w-28 shrink-0 overflow-hidden rounded-xl sm:w-32">
          {renderImage('h-full min-h-[108px]')}
          {discountPct && (
            <span
              className="absolute left-1.5 top-1.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold"
              style={{ backgroundColor: palette.accent, color: palette.accentText }}
            >
              −{discountPct}%
            </span>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col justify-between gap-2 py-0.5">
          <div>
            <div className="flex items-start justify-between gap-2">
              <button
                type="button"
                onClick={() => onOpenProduct(product)}
                className="line-clamp-2 text-left text-[14px] font-bold leading-snug"
                style={{ color: palette.heading }}
              >
                {product.name}
              </button>
              <button
                type="button"
                onClick={() => onToggleFavorite(product.id)}
                className="shrink-0 rounded-full p-1 transition-transform active:scale-90"
                style={{ color: isFavorite ? '#E11D48' : palette.muted }}
                aria-label={isFavorite ? 'Убрать из избранного' : 'Добавить в избранное'}
                aria-pressed={isFavorite}
              >
                {renderFavoriteHeart(16)}
              </button>
            </div>
            {product.shortDescription && (
              <p className="mt-0.5 line-clamp-2 text-[11.5px]" style={{ color: palette.muted }}>
                {product.shortDescription}
              </p>
            )}
          </div>
          <div className="flex items-center justify-between gap-2">
            {renderPrice('text-[15px]')}
            {renderCtaButton('circle')}
          </div>
        </div>
      </article>
    );
  }

  // 7. price_pill_hero
  if (variant === 'price_pill_hero') {
    return (
      <article
        className="group relative flex flex-col overflow-hidden transition-all hover:-translate-y-0.5"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="relative">
          {renderBadge()}
          {renderFavoriteBtn()}
          {renderImage('aspect-[4/3]')}
          <div
            className="pointer-events-none absolute bottom-2.5 left-2.5 rounded-full px-3 py-1 shadow-md backdrop-blur-md"
            style={{ backgroundColor: palette.accent, color: palette.accentText }}
          >
            <span className="tabular-nums text-[13px] font-extrabold">{formatRub(price)}</span>
          </div>
        </div>
        <div className="flex flex-1 flex-col justify-between gap-2.5 p-3.5">
          <div>
            <button
              type="button"
              onClick={() => onOpenProduct(product)}
              className="line-clamp-2 text-left text-[14.5px] font-bold leading-snug"
              style={{ color: palette.heading }}
            >
              {product.name}
            </button>
            <div className="mt-0.5 text-[11.5px]" style={{ color: palette.muted }}>
              {metaLine}
            </div>
          </div>
          {renderCtaButton('full')}
        </div>
      </article>
    );
  }

  // 8. neon_accent_border
  if (variant === 'neon_accent_border') {
    return (
      <article
        className="group relative flex flex-col overflow-hidden transition-all hover:-translate-y-0.5"
        style={{
          backgroundColor: palette.surface,
          border: `1.5px solid color-mix(in srgb, ${palette.accent} 48%, ${palette.border})`,
          borderRadius: `${cardRadius}px`,
          boxShadow: `0 0 0 1px color-mix(in srgb, ${palette.accent} 10%, transparent)`,
        }}
      >
        <div className="relative">
          {renderBadge()}
          {renderFavoriteBtn()}
          {renderImage('aspect-[4/3]')}
        </div>
        <div className="flex flex-1 flex-col justify-between gap-2.5 p-3.5">
          <div>
            <button
              type="button"
              onClick={() => onOpenProduct(product)}
              className="line-clamp-2 text-left text-[14.5px] font-bold leading-snug"
              style={{ color: palette.heading }}
            >
              {product.name}
            </button>
            <div className="mt-0.5 text-[11px]" style={{ color: palette.muted }}>
              {metaLine}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            {renderPrice('text-[15.5px]')}
            {renderCtaButton('compact', true)}
          </div>
        </div>
      </article>
    );
  }

  // 9. soft_elevated
  if (variant === 'soft_elevated') {
    return (
      <article
        className="group relative flex flex-col overflow-hidden p-2.5 transition-all hover:-translate-y-1"
        style={{
          backgroundColor: palette.surface,
          borderRadius: `${cardRadius}px`,
          boxShadow: palette.isDark
            ? '0 12px 30px rgba(0,0,0,0.45)'
            : '0 10px 28px rgba(15,23,42,0.08)',
        }}
      >
        <div className="relative overflow-hidden" style={{ borderRadius: `${Math.max(8, cardRadius - 6)}px` }}>
          {renderBadge()}
          {renderFavoriteBtn()}
          {renderImage('aspect-[4/3]')}
        </div>
        <div className="flex flex-1 flex-col justify-between gap-2.5 px-1.5 pb-1 pt-3">
          <div>
            <button
              type="button"
              onClick={() => onOpenProduct(product)}
              className="line-clamp-2 text-left text-[14.5px] font-bold leading-snug"
              style={{ color: palette.heading }}
            >
              {product.name}
            </button>
            {product.shortDescription && (
              <p className="mt-1 line-clamp-2 text-[11.5px]" style={{ color: palette.muted }}>
                {product.shortDescription}
              </p>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            {renderPrice('text-[15.5px]')}
            {renderCtaButton('circle')}
          </div>
        </div>
      </article>
    );
  }

  // 10. chef_magazine
  if (variant === 'chef_magazine') {
    return (
      <article
        className="group relative flex flex-col overflow-hidden transition-all"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="relative">
          {renderBadge()}
          {renderFavoriteBtn()}
          {renderImage('aspect-[4/3]')}
        </div>
        <div className="flex flex-1 flex-col justify-between gap-2.5 p-4">
          <div>
            <div className="text-[10.5px] font-bold uppercase tracking-widest" style={{ color: palette.accent }}>
              {metaLine}
            </div>
            <button
              type="button"
              onClick={() => onOpenProduct(product)}
              className="mt-1 line-clamp-2 text-left text-[16px] font-bold leading-snug"
              style={{ color: palette.heading, fontFamily: palette.headingFont }}
            >
              {product.name}
            </button>
            {product.shortDescription && (
              <p className="mt-1.5 line-clamp-2 text-[12px]" style={{ color: palette.muted }}>
                {product.shortDescription}
              </p>
            )}
          </div>
          <div
            className="flex items-center justify-between gap-2 pt-2.5"
            style={{ borderTop: `1px solid ${palette.border}` }}
          >
            {renderPrice('text-[16px]')}
            {renderCtaButton('compact')}
          </div>
        </div>
      </article>
    );
  }

  // 11. badge_ribbon
  if (variant === 'badge_ribbon') {
    return (
      <article
        className="group relative flex flex-col overflow-hidden transition-all hover:-translate-y-0.5"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="h-1.5 w-full" style={{ backgroundColor: palette.accent }} />
        <div className="relative">
          {renderBadge()}
          {renderFavoriteBtn()}
          {renderImage('aspect-[4/3]')}
        </div>
        <div className="flex flex-1 flex-col justify-between gap-2.5 p-3.5">
          <div>
            <button
              type="button"
              onClick={() => onOpenProduct(product)}
              className="line-clamp-2 text-left text-[14.5px] font-bold leading-snug"
              style={{ color: palette.heading }}
            >
              {product.name}
            </button>
            <div className="mt-0.5 text-[11px]" style={{ color: palette.muted }}>
              {metaLine}
            </div>
          </div>
          <div className="space-y-2">
            {renderPrice('text-[15.5px]')}
            {renderCtaButton('full')}
          </div>
        </div>
      </article>
    );
  }

  // 12. darkroom_cinema
  if (variant === 'darkroom_cinema') {
    return (
      <article
        className="group relative aspect-[4/5] overflow-hidden transition-all hover:-translate-y-0.5"
        style={{
          borderRadius: `${cardRadius}px`,
          border: `1px solid ${palette.border}`,
        }}
      >
        {renderBadge()}
        {renderFavoriteBtn()}
        <button
          type="button"
          onClick={() => onOpenProduct(product)}
          className="absolute inset-0 h-full w-full"
        >
          {product.image ? (
            <img
              src={product.image}
              alt={product.name}
              loading="lazy"
              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
            />
          ) : (
            <div className="h-full w-full" style={{ backgroundColor: palette.surfaceMuted }} />
          )}
        </button>
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 space-y-2 p-3.5">
          <button
            type="button"
            onClick={() => onOpenProduct(product)}
            className="line-clamp-2 text-left text-[15px] font-bold leading-snug text-white"
            style={{ fontFamily: palette.headingFont }}
          >
            {product.name}
          </button>
          <div className="flex items-center justify-between gap-2">
            {renderPrice('text-[15.5px]', true)}
            {renderCtaButton('circle')}
          </div>
        </div>
      </article>
    );
  }

  // 13. bento_micro
  if (variant === 'bento_micro') {
    return (
      <article
        className="group relative flex flex-col overflow-hidden transition-all hover:-translate-y-0.5"
        style={{
          backgroundColor: palette.surfaceMuted,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="relative">
          {renderBadge()}
          {renderFavoriteBtn()}
          {renderImage('aspect-[4/3]')}
        </div>
        <div className="flex flex-1 flex-col justify-between gap-2 p-3">
          <div className="space-y-1">
            <span
              className="inline-block rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold"
              style={{ backgroundColor: palette.surface, color: palette.muted }}
            >
              {product.weightGrams} г
            </span>
            <button
              type="button"
              onClick={() => onOpenProduct(product)}
              className="block line-clamp-2 text-left text-[13.5px] font-bold leading-snug"
              style={{ color: palette.heading }}
            >
              {product.name}
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            {renderPrice('text-[15px]')}
            {renderCtaButton('circle')}
          </div>
        </div>
      </article>
    );
  }

  // 14. underline_clean
  if (variant === 'underline_clean') {
    return (
      <article
        className="group relative flex flex-col pb-3.5 transition-all"
        style={{ borderBottom: `1.5px solid ${palette.border}` }}
      >
        <div className="relative overflow-hidden" style={{ borderRadius: `${Math.min(14, cardRadius)}px` }}>
          {renderBadge()}
          {renderFavoriteBtn()}
          {renderImage('aspect-[4/3]')}
        </div>
        <div className="flex flex-1 flex-col justify-between gap-2 pt-3">
          <div>
            <button
              type="button"
              onClick={() => onOpenProduct(product)}
              className="line-clamp-2 text-left text-[14.5px] font-bold leading-snug"
              style={{ color: palette.heading }}
            >
              {product.name}
            </button>
            <div className="mt-0.5 text-[11.5px]" style={{ color: palette.muted }}>
              {metaLine}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            {renderPrice('text-[15.5px]')}
            {renderCtaButton('compact')}
          </div>
        </div>
      </article>
    );
  }

  // 15. duo_tone_footer
  if (variant === 'duo_tone_footer') {
    return (
      <article
        className="group relative flex flex-col overflow-hidden transition-all hover:-translate-y-0.5"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="relative">
          {renderBadge()}
          {renderFavoriteBtn()}
          {renderImage('aspect-[4/3]')}
        </div>
        <div className="flex-1 p-3.5 pb-2.5">
          <button
            type="button"
            onClick={() => onOpenProduct(product)}
            className="line-clamp-2 text-left text-[14.5px] font-bold leading-snug"
            style={{ color: palette.heading }}
          >
            {product.name}
          </button>
          <div className="mt-1 text-[11px]" style={{ color: palette.muted }}>
            {metaLine}
          </div>
        </div>
        <div
          className="flex items-center justify-between gap-2 px-3.5 py-2.5"
          style={{ backgroundColor: palette.surfaceMuted, borderTop: `1px solid ${palette.border}` }}
        >
          {renderPrice('text-[15.5px]')}
          {renderCtaButton('circle')}
        </div>
      </article>
    );
  }

  // 16. editorial_classic (default)
  return (
    <article
      className="group relative flex flex-col overflow-hidden transition-all duration-200 hover:-translate-y-0.5"
      style={{
        backgroundColor: palette.surface,
        border: `1px solid ${palette.border}`,
        borderRadius: `${cardRadius}px`,
      }}
    >
      <div className="relative">
        {renderBadge()}
        {renderFavoriteBtn()}
        {renderImage('aspect-[4/3]')}
      </div>
      <div className="flex flex-1 flex-col justify-between gap-2.5 p-3.5">
        <div>
          <div className="text-[11px]" style={{ color: palette.muted }}>
            {metaLine}
          </div>
          <button
            type="button"
            onClick={() => onOpenProduct(product)}
            className="mt-0.5 line-clamp-2 text-left text-[14.5px] font-bold leading-snug hover:opacity-80"
            style={{ color: palette.heading, fontFamily: palette.headingFont }}
          >
            {product.name}
          </button>
          {product.shortDescription && (
            <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed" style={{ color: palette.muted }}>
              {product.shortDescription}
            </p>
          )}
        </div>
        <div className="space-y-2.5 pt-1">
          {renderPrice('text-[15.5px]')}
          {renderCtaButton('full')}
        </div>
      </div>
    </article>
  );
}
