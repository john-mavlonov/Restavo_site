import React from 'react';
import type { Category, CategoryCardVariant } from '../../types/domain';
import type { StorefrontPalette } from './storefrontTypes';
import { AltArrowRightIcon } from '../icons/SolarIcons';

interface CategoryCardItemProps {
  category: Category;
  count: number;
  image?: string;
  variant?: CategoryCardVariant;
  palette: StorefrontPalette;
  onClick: () => void;
}

export function CategoryCardItem({
  category,
  count,
  image,
  variant = 'photo_overlay',
  palette,
  onClick,
}: CategoryCardItemProps) {
  const cardRadius = Math.min(22, Math.max(10, palette.radiusPx));
  const fallbackBg = `linear-gradient(135deg, ${palette.accentSoft} 0%, ${palette.surfaceMuted} 100%)`;

  const renderImg = (className = 'h-full w-full object-cover transition-transform duration-500 group-hover:scale-105') =>
    image ? (
      <img src={image} alt={category.name} loading="lazy" className={className} />
    ) : (
      <div className="flex h-full w-full items-center justify-center text-xs font-bold" style={{ background: fallbackBg, color: palette.accent }}>
        {category.name.slice(0, 2).toUpperCase()}
      </div>
    );

  // 1. compact_chip
  if (variant === 'compact_chip') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group flex items-center gap-2.5 p-2 text-left transition-all hover:-translate-y-0.5"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${Math.min(16, cardRadius)}px`,
        }}
      >
        <div className="h-11 w-11 shrink-0 overflow-hidden rounded-xl" style={{ backgroundColor: palette.surfaceMuted }}>
          {renderImg()}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold" style={{ color: palette.heading }}>
            {category.name}
          </div>
          <div className="text-[11px]" style={{ color: palette.muted }}>
            {count} поз.
          </div>
        </div>
      </button>
    );
  }

  // 2. clean_caption
  if (variant === 'clean_caption') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group flex flex-col overflow-hidden text-left transition-all hover:-translate-y-0.5"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="aspect-[4/3] w-full overflow-hidden" style={{ backgroundColor: palette.surfaceMuted }}>
          {renderImg()}
        </div>
        <div className="flex items-center justify-between gap-2 px-3 py-2.5">
          <span className="truncate text-[13px] font-semibold" style={{ color: palette.heading }}>
            {category.name}
          </span>
          <span className="shrink-0 text-[11px] font-medium" style={{ color: palette.muted }}>
            {count}
          </span>
        </div>
      </button>
    );
  }

  // 3. square_tile
  if (variant === 'square_tile') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group relative aspect-square w-full overflow-hidden text-left transition-all hover:-translate-y-0.5"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        {renderImg()}
        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 p-3">
          <div className="line-clamp-2 text-[13.5px] font-bold leading-tight text-white">{category.name}</div>
          <div className="mt-0.5 text-[11px] text-white/75">{count} блюд</div>
        </div>
      </button>
    );
  }

  // 4. circle_avatar
  if (variant === 'circle_avatar') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group flex flex-col items-center gap-2 p-2.5 text-center transition-all hover:-translate-y-0.5"
      >
        <div
          className="h-24 w-24 overflow-hidden rounded-full p-1 transition-transform duration-300 group-hover:scale-105 sm:h-28 sm:w-28"
          style={{
            border: `2px solid color-mix(in srgb, ${palette.accent} 45%, ${palette.border})`,
            backgroundColor: palette.surface,
          }}
        >
          <div className="h-full w-full overflow-hidden rounded-full">{renderImg()}</div>
        </div>
        <div>
          <div className="line-clamp-1 text-[13px] font-semibold" style={{ color: palette.heading }}>
            {category.name}
          </div>
          <div className="text-[11px]" style={{ color: palette.muted }}>
            {count} поз.
          </div>
        </div>
      </button>
    );
  }

  // 5. glass_caption
  if (variant === 'glass_caption') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group relative aspect-[4/3] w-full overflow-hidden text-left transition-all hover:-translate-y-0.5"
        style={{
          borderRadius: `${cardRadius}px`,
          border: `1px solid ${palette.border}`,
        }}
      >
        {renderImg()}
        <div
          className="absolute inset-x-2 bottom-2 flex items-center justify-between rounded-xl px-3 py-2 backdrop-blur-md"
          style={{
            backgroundColor: palette.isDark ? 'rgba(15, 22, 20, 0.72)' : 'rgba(255, 255, 255, 0.82)',
            border: `1px solid ${palette.border}`,
          }}
        >
          <span className="truncate text-[12.5px] font-bold" style={{ color: palette.heading }}>
            {category.name}
          </span>
          <span
            className="ml-2 shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold"
            style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
          >
            {count}
          </span>
        </div>
      </button>
    );
  }

  // 6. polaroid_frame
  if (variant === 'polaroid_frame') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group flex flex-col p-2 pb-3 text-left transition-all hover:-translate-y-1"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${Math.min(16, cardRadius)}px`,
          boxShadow: palette.isDark ? '0 8px 20px rgba(0,0,0,0.35)' : '0 8px 22px rgba(15,23,42,0.08)',
        }}
      >
        <div className="aspect-square w-full overflow-hidden rounded-lg" style={{ backgroundColor: palette.surfaceMuted }}>
          {renderImg()}
        </div>
        <div className="mt-2.5 px-1 text-center">
          <div className="truncate text-[13px] font-bold" style={{ color: palette.heading, fontFamily: palette.headingFont }}>
            {category.name}
          </div>
          <div className="mt-0.5 text-[10.5px]" style={{ color: palette.muted }}>
            {count} блюд
          </div>
        </div>
      </button>
    );
  }

  // 7. horizontal_banner
  if (variant === 'horizontal_banner') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group flex items-center justify-between gap-3 overflow-hidden pl-4 pr-2 py-2 text-left transition-all hover:-translate-y-0.5"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="min-w-0 flex-1 py-1">
          <div className="line-clamp-2 text-[14px] font-bold leading-snug" style={{ color: palette.heading }}>
            {category.name}
          </div>
          <div className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold" style={{ color: palette.accent }}>
            <span>{count} блюд</span>
            <AltArrowRightIcon size={12} />
          </div>
        </div>
        <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl sm:h-20 sm:w-20">
          {renderImg()}
        </div>
      </button>
    );
  }

  // 8. accent_border_tile
  if (variant === 'accent_border_tile') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group flex flex-col overflow-hidden text-left transition-all hover:-translate-y-0.5"
        style={{
          backgroundColor: palette.surface,
          border: `1.5px solid color-mix(in srgb, ${palette.accent} 45%, ${palette.border})`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="relative aspect-[16/10] w-full overflow-hidden">
          {renderImg()}
          <span
            className="absolute right-2 top-2 rounded-full px-2 py-0.5 text-[10px] font-bold"
            style={{ backgroundColor: palette.accent, color: palette.accentText }}
          >
            {count}
          </span>
        </div>
        <div className="px-3 py-2.5">
          <div className="truncate text-[13px] font-bold" style={{ color: palette.heading }}>
            {category.name}
          </div>
        </div>
      </button>
    );
  }

  // 9. minimal_text_badge
  if (variant === 'minimal_text_badge') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group flex items-center justify-between gap-2.5 px-3 py-2.5 text-left transition-all hover:opacity-90"
        style={{
          backgroundColor: palette.surfaceMuted,
          borderRadius: `${Math.min(14, cardRadius)}px`,
        }}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="h-9 w-9 shrink-0 overflow-hidden rounded-lg">{renderImg()}</div>
          <span className="truncate text-[13px] font-semibold" style={{ color: palette.heading }}>
            {category.name}
          </span>
        </div>
        <AltArrowRightIcon size={14} style={{ color: palette.accent }} className="shrink-0 transition-transform group-hover:translate-x-0.5" />
      </button>
    );
  }

  // 10. editorial_tall
  if (variant === 'editorial_tall') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group relative aspect-[3/4] w-full overflow-hidden text-left transition-all hover:-translate-y-0.5"
        style={{
          borderRadius: `${cardRadius}px`,
          border: `1px solid ${palette.border}`,
        }}
      >
        {renderImg()}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 p-3.5">
          <div className="text-[10px] font-bold uppercase tracking-widest text-white/75">{count} позиций</div>
          <div className="mt-0.5 line-clamp-2 text-[15px] font-bold leading-tight text-white" style={{ fontFamily: palette.headingFont }}>
            {category.name}
          </div>
        </div>
      </button>
    );
  }

  // 11. floating_pill
  if (variant === 'floating_pill') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group flex items-center gap-2.5 rounded-full py-1.5 pl-1.5 pr-4 text-left transition-all hover:-translate-y-0.5"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          boxShadow: palette.isDark ? '0 4px 14px rgba(0,0,0,0.3)' : '0 4px 14px rgba(15,23,42,0.06)',
        }}
      >
        <div className="h-10 w-10 shrink-0 overflow-hidden rounded-full">{renderImg()}</div>
        <div className="min-w-0">
          <div className="truncate text-[13px] font-bold" style={{ color: palette.heading }}>
            {category.name}
          </div>
          <div className="text-[10.5px]" style={{ color: palette.accent }}>
            {count} блюд
          </div>
        </div>
      </button>
    );
  }

  // 12. duotone_strip
  if (variant === 'duotone_strip') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group flex items-stretch overflow-hidden text-left transition-all hover:-translate-y-0.5"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <span className="w-1.5 shrink-0" style={{ backgroundColor: palette.accent }} />
        <div className="flex flex-1 items-center gap-3 p-2.5">
          <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl">{renderImg()}</div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13.5px] font-bold" style={{ color: palette.heading }}>
              {category.name}
            </div>
            <div className="text-[11px]" style={{ color: palette.muted }}>
              {count} блюд
            </div>
          </div>
        </div>
      </button>
    );
  }

  // 13. soft_inset
  if (variant === 'soft_inset') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group flex flex-col p-2 text-left transition-all hover:-translate-y-0.5"
        style={{
          backgroundColor: palette.surfaceMuted,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="aspect-[4/3] w-full overflow-hidden" style={{ borderRadius: `${Math.max(8, cardRadius - 6)}px` }}>
          {renderImg()}
        </div>
        <div className="mt-2 flex items-center justify-between px-1 pb-0.5">
          <span className="truncate text-[13px] font-semibold" style={{ color: palette.heading }}>
            {category.name}
          </span>
          <span className="text-[11px] font-bold" style={{ color: palette.accent }}>
            {count}
          </span>
        </div>
      </button>
    );
  }

  // 14. center_spotlight
  if (variant === 'center_spotlight') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group relative aspect-[4/3] w-full overflow-hidden text-center transition-all hover:-translate-y-0.5"
        style={{
          borderRadius: `${cardRadius}px`,
          border: `1px solid ${palette.border}`,
        }}
      >
        {renderImg()}
        <div className="absolute inset-0 bg-black/50 transition-colors group-hover:bg-black/40" />
        <div className="absolute inset-0 flex flex-col items-center justify-center p-3">
          <div className="line-clamp-2 text-[14.5px] font-extrabold leading-tight text-white" style={{ fontFamily: palette.headingFont }}>
            {category.name}
          </div>
          <span
            className="mt-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-bold"
            style={{ backgroundColor: palette.accent, color: palette.accentText }}
          >
            {count} блюд
          </span>
        </div>
      </button>
    );
  }

  // 15. bento_count
  if (variant === 'bento_count') {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group flex flex-col justify-between overflow-hidden p-3 text-left transition-all hover:-translate-y-0.5"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="h-12 w-12 overflow-hidden rounded-xl">{renderImg()}</div>
          <span
            className="rounded-lg px-2 py-1 font-mono text-[11px] font-bold"
            style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
          >
            {count}
          </span>
        </div>
        <div className="mt-3 truncate text-[13.5px] font-bold" style={{ color: palette.heading }}>
          {category.name}
        </div>
      </button>
    );
  }

  // 16. photo_overlay (default)
  return (
    <button
      type="button"
      onClick={onClick}
      className="group relative aspect-[4/3] w-full overflow-hidden text-left transition-all hover:-translate-y-0.5"
      style={{
        backgroundColor: palette.surface,
        border: `1px solid ${palette.border}`,
        borderRadius: `${cardRadius}px`,
      }}
    >
      {renderImg()}
      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 p-3">
        <div className="line-clamp-2 text-[13.5px] font-bold leading-tight text-white">{category.name}</div>
        <div className="mt-0.5 text-[11px] text-white/75">{count} блюд</div>
      </div>
    </button>
  );
}
