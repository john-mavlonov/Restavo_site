import React from 'react';
import type { PromotionRule, PromosPageVariant } from '../../types/domain';
import { describePromotionRule } from '../../utils/commerceEngine';
import type { StorefrontPalette } from './storefrontTypes';
import { formatRub } from './storefrontTheme';
import { CheckCircleIcon, CopyIcon, GiftIcon, SaleIcon } from '../icons/SolarIcons';

interface PromoCardItemProps {
  promo: PromotionRule;
  variant?: PromosPageVariant;
  palette: StorefrontPalette;
  isCopied?: boolean;
  isApplied?: boolean;
  oneClickApply?: boolean;
  onCopyCode?: (code: string) => void;
  onApplyCode?: (code: string) => void;
}

export function getPromoBenefitLabel(promo: PromotionRule): string {
  if (
    promo.mechanic === 'percent_discount' ||
    promo.mechanic === 'pickup_discount' ||
    promo.mechanic === 'first_order' ||
    promo.mechanic === 'happy_hours' ||
    promo.mechanic === 'birthday' ||
    promo.mechanic === 'partner_promo'
  ) {
    return `−${promo.value}%`;
  }
  if (promo.mechanic === 'fixed_discount') return `−${formatRub(promo.value)}`;
  if (promo.mechanic === 'combo_fixed') return `Комбо ${formatRub(promo.value)}`;
  if (promo.mechanic === 'free_delivery') return '0 ₽ доставка';
  if (promo.mechanic === 'gift_from_amount') return 'Подарок';
  if (promo.mechanic === 'n_plus_one') return 'N+1';
  if (promo.mechanic === 'double_cashback') return `×${promo.value || 2} бонусы`;
  return 'Спецпредложение';
}

export function getPromoGridClass(variant?: PromosPageVariant): string {
  switch (variant) {
    case 'editorial_banners':
    case 'minimal_rows':
    case 'boarding_pass':
    case 'split_showcase':
    case 'clean_divider':
      return 'grid grid-cols-1 gap-3.5';
    case 'bento_mosaic':
      return 'grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3';
    default:
      return 'grid grid-cols-1 gap-4 md:grid-cols-2';
  }
}

export function PromoCardItem({
  promo,
  variant = 'promo_grid_2col',
  palette,
  isCopied = false,
  isApplied = false,
  oneClickApply = true,
  onCopyCode,
  onApplyCode,
}: PromoCardItemProps) {
  const benefit = getPromoBenefitLabel(promo);
  const cardRadius = Math.min(22, Math.max(10, palette.radiusPx));
  const code = promo.code?.trim();
  const promoDesc = promo.description || describePromotionRule(promo);
  const minAmount = promo.minSubtotal || 0;

  const renderActions = (inverted = false) => {
    if (!code) {
      return (
        <span
          className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold"
          style={{
            backgroundColor: inverted ? 'rgba(255,255,255,0.18)' : palette.accentSoft,
            color: inverted ? '#FFFFFF' : palette.accent,
          }}
        >
          <GiftIcon size={12} />
          Применяется автоматически
        </span>
      );
    }

    return (
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onCopyCode?.(code)}
          className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-mono text-[12px] font-bold transition-opacity hover:opacity-85"
          style={{
            backgroundColor: inverted ? 'rgba(255,255,255,0.16)' : palette.surfaceMuted,
            color: inverted ? '#FFFFFF' : palette.heading,
            border: `1px dashed ${inverted ? 'rgba(255,255,255,0.45)' : palette.border}`,
          }}
        >
          <span>{code}</span>
          {isCopied ? <CheckCircleIcon size={13} /> : <CopyIcon size={13} />}
        </button>
        {oneClickApply && onApplyCode && (
          <button
            type="button"
            onClick={() => onApplyCode(code)}
            className="cursor-pointer h-8 rounded-lg px-3 text-xs font-semibold whitespace-nowrap transition-opacity hover:opacity-90 active:scale-95"
            style={{
              backgroundColor: inverted ? '#FFFFFF' : isApplied ? palette.success : palette.accent,
              color: inverted ? palette.accent : isApplied ? '#FFFFFF' : palette.accentText,
            }}
          >
            {isApplied ? 'Применён ✓' : 'Применить'}
          </button>
        )}
      </div>
    );
  };

  // 1. editorial_banners
  if (variant === 'editorial_banners') {
    return (
      <article
        className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center"
        style={{
          background: `linear-gradient(125deg, ${palette.surface} 0%, ${palette.accentSoft} 100%)`,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="space-y-1.5">
          <span
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold"
            style={{ backgroundColor: palette.accent, color: palette.accentText }}
          >
            <SaleIcon size={12} />
            {benefit}
          </span>
          <h3 className="text-lg font-bold" style={{ color: palette.heading, fontFamily: palette.headingFont }}>
            {promo.title}
          </h3>
          {promoDesc && (
            <p className="max-w-xl text-[13px]" style={{ color: palette.muted }}>
              {promoDesc}
            </p>
          )}
        </div>
        <div className="shrink-0">{renderActions()}</div>
      </article>
    );
  }

  // 2. ticket_coupons
  if (variant === 'ticket_coupons') {
    return (
      <article
        className="relative flex overflow-hidden"
        style={{
          backgroundColor: palette.surface,
          border: `1.5px dashed ${palette.accent}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div
          className="flex w-24 shrink-0 flex-col items-center justify-center p-3 text-center"
          style={{
            backgroundColor: palette.accentSoft,
            borderRight: `1.5px dashed ${palette.accent}`,
          }}
        >
          <span className="text-base font-extrabold leading-tight" style={{ color: palette.accent }}>
            {benefit}
          </span>
          {minAmount > 0 && (
            <span className="mt-1 text-[10px]" style={{ color: palette.muted }}>
              от {formatRub(minAmount)}
            </span>
          )}
        </div>
        <div className="flex flex-1 flex-col justify-between gap-3 p-4">
          <div>
            <h3 className="text-[15px] font-bold" style={{ color: palette.heading }}>
              {promo.title}
            </h3>
            {promoDesc && (
              <p className="mt-1 text-[12.5px]" style={{ color: palette.muted }}>
                {promoDesc}
              </p>
            )}
          </div>
          {renderActions()}
        </div>
      </article>
    );
  }

  // 3. glass_cards
  if (variant === 'glass_cards') {
    return (
      <article
        className="flex flex-col justify-between gap-3.5 p-5 backdrop-blur-xl"
        style={{
          backgroundColor: `color-mix(in srgb, ${palette.surface} 74%, ${palette.accent} 8%)`,
          border: `1px solid color-mix(in srgb, ${palette.accent} 28%, ${palette.border})`,
          borderRadius: `${cardRadius}px`,
          boxShadow: `0 8px 24px color-mix(in srgb, ${palette.accent} 10%, transparent)`,
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-[16px] font-bold" style={{ color: palette.heading }}>
            {promo.title}
          </h3>
          <span
            className="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold"
            style={{ backgroundColor: palette.accent, color: palette.accentText }}
          >
            {benefit}
          </span>
        </div>
        {promoDesc && (
          <p className="text-[13px]" style={{ color: palette.text }}>
            {promoDesc}
          </p>
        )}
        {renderActions()}
      </article>
    );
  }

  // 4. gradient_hero
  if (variant === 'gradient_hero') {
    return (
      <article
        className="flex flex-col justify-between gap-3.5 p-5 text-white shadow-md"
        style={{
          background: `linear-gradient(135deg, ${palette.accent} 0%, color-mix(in srgb, ${palette.accent} 62%, #000000) 100%)`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-[17px] font-extrabold leading-snug text-white">{promo.title}</h3>
          <span className="shrink-0 rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] font-bold text-white backdrop-blur-sm">
            {benefit}
          </span>
        </div>
        {promoDesc && <p className="text-[13px] text-white/85">{promoDesc}</p>}
        {renderActions(true)}
      </article>
    );
  }

  // 5. minimal_rows
  if (variant === 'minimal_rows') {
    return (
      <article
        className="flex flex-col justify-between gap-3 px-4 py-3.5 sm:flex-row sm:items-center"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${Math.min(16, cardRadius)}px`,
        }}
      >
        <div className="flex items-center gap-3">
          <span
            className="shrink-0 rounded-lg px-2.5 py-1 text-[12px] font-extrabold"
            style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
          >
            {benefit}
          </span>
          <div>
            <div className="text-[14px] font-bold" style={{ color: palette.heading }}>
              {promo.title}
            </div>
            {promoDesc && (
              <div className="text-[12px]" style={{ color: palette.muted }}>
                {promoDesc}
              </div>
            )}
          </div>
        </div>
        <div className="shrink-0">{renderActions()}</div>
      </article>
    );
  }

  // 6. accent_sidebar
  if (variant === 'accent_sidebar') {
    return (
      <article
        className="flex overflow-hidden"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="w-2 shrink-0" style={{ backgroundColor: palette.accent }} />
        <div className="flex flex-1 flex-col justify-between gap-3 p-4">
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-[15.5px] font-bold" style={{ color: palette.heading }}>
              {promo.title}
            </h3>
            <span className="shrink-0 text-[12px] font-extrabold" style={{ color: palette.accent }}>
              {benefit}
            </span>
          </div>
          {promoDesc && (
            <p className="text-[12.5px]" style={{ color: palette.muted }}>
              {promoDesc}
            </p>
          )}
          {renderActions()}
        </div>
      </article>
    );
  }

  // 7. boarding_pass
  if (variant === 'boarding_pass') {
    return (
      <article
        className="flex flex-col overflow-hidden sm:flex-row"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="flex-1 space-y-1.5 p-4 sm:p-5">
          <div className="text-[10px] font-bold uppercase tracking-widest" style={{ color: palette.accent }}>
            PROMO PASS · {minAmount > 0 ? `ОТ ${formatRub(minAmount)}` : 'БЕЗ ПОРОГА'}
          </div>
          <h3 className="text-[16px] font-bold" style={{ color: palette.heading }}>
            {promo.title}
          </h3>
          {promoDesc && (
            <p className="text-[12.5px]" style={{ color: palette.muted }}>
              {promoDesc}
            </p>
          )}
        </div>
        <div
          className="flex flex-col items-start justify-center gap-2.5 p-4 sm:w-56 sm:items-end"
          style={{
            backgroundColor: palette.surfaceMuted,
            borderLeft: `2px dotted ${palette.border}`,
          }}
        >
          <span className="text-xl font-black" style={{ color: palette.accent }}>
            {benefit}
          </span>
          {renderActions()}
        </div>
      </article>
    );
  }

  // 8. floating_badge
  if (variant === 'floating_badge') {
    return (
      <article
        className="relative flex flex-col justify-between gap-3 p-5 pt-6"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <span
          className="absolute right-4 top-4 rounded-2xl px-3 py-1.5 text-[12px] font-extrabold shadow-sm"
          style={{ backgroundColor: palette.accent, color: palette.accentText }}
        >
          {benefit}
        </span>
        <div className="pr-24">
          <h3 className="text-[16px] font-bold" style={{ color: palette.heading }}>
            {promo.title}
          </h3>
          {promoDesc && (
            <p className="mt-1.5 text-[12.5px]" style={{ color: palette.muted }}>
              {promoDesc}
            </p>
          )}
        </div>
        {renderActions()}
      </article>
    );
  }

  // 9. outlined_luxury
  if (variant === 'outlined_luxury') {
    return (
      <article
        className="flex flex-col justify-between gap-4 p-5"
        style={{
          backgroundColor: 'transparent',
          border: `1.5px solid color-mix(in srgb, ${palette.accent} 55%, ${palette.border})`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="space-y-1">
          <div className="text-[11px] font-bold uppercase tracking-[0.18em]" style={{ color: palette.accent }}>
            {benefit}
          </div>
          <h3 className="text-[17px] font-semibold" style={{ color: palette.heading, fontFamily: palette.headingFont }}>
            {promo.title}
          </h3>
          {promoDesc && (
            <p className="text-[12.5px]" style={{ color: palette.muted }}>
              {promoDesc}
            </p>
          )}
        </div>
        {renderActions()}
      </article>
    );
  }

  // 10. split_showcase
  if (variant === 'split_showcase') {
    return (
      <article
        className="grid grid-cols-1 overflow-hidden sm:grid-cols-[180px_1fr]"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div
          className="flex flex-col items-center justify-center p-4 text-center"
          style={{ backgroundColor: palette.accent, color: palette.accentText }}
        >
          <span className="text-2xl font-black leading-none">{benefit}</span>
          {minAmount > 0 && (
            <span className="mt-1.5 text-[11px] opacity-85">от {formatRub(minAmount)}</span>
          )}
        </div>
        <div className="flex flex-col justify-between gap-3 p-4 sm:p-5">
          <div>
            <h3 className="text-[16px] font-bold" style={{ color: palette.heading }}>
              {promo.title}
            </h3>
            {promoDesc && (
              <p className="mt-1 text-[13px]" style={{ color: palette.muted }}>
                {promoDesc}
              </p>
            )}
          </div>
          {renderActions()}
        </div>
      </article>
    );
  }

  // 11. bento_mosaic
  if (variant === 'bento_mosaic') {
    return (
      <article
        className="flex flex-col justify-between gap-3 p-4"
        style={{
          backgroundColor: palette.surfaceMuted,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="space-y-1.5">
          <span
            className="inline-block rounded-lg px-2 py-0.5 text-[11px] font-extrabold"
            style={{ backgroundColor: palette.accent, color: palette.accentText }}
          >
            {benefit}
          </span>
          <h3 className="text-[14.5px] font-bold leading-snug" style={{ color: palette.heading }}>
            {promo.title}
          </h3>
          {promoDesc && (
            <p className="line-clamp-2 text-[12px]" style={{ color: palette.muted }}>
              {promoDesc}
            </p>
          )}
        </div>
        {renderActions()}
      </article>
    );
  }

  // 12. ribbon_corner
  if (variant === 'ribbon_corner') {
    return (
      <article
        className="relative flex flex-col justify-between gap-3 overflow-hidden p-5"
        style={{
          backgroundColor: palette.surface,
          border: `1px solid ${palette.border}`,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div
          className="absolute right-0 top-0 rounded-bl-2xl px-3 py-1 text-[11px] font-extrabold"
          style={{ backgroundColor: palette.accent, color: palette.accentText }}
        >
          {benefit}
        </div>
        <div className="pr-20">
          <h3 className="text-[15.5px] font-bold" style={{ color: palette.heading }}>
            {promo.title}
          </h3>
          {promoDesc && (
            <p className="mt-1 text-[12.5px]" style={{ color: palette.muted }}>
              {promoDesc}
            </p>
          )}
        </div>
        {renderActions()}
      </article>
    );
  }

  // 13. soft_card_elevated
  if (variant === 'soft_card_elevated') {
    return (
      <article
        className="flex flex-col justify-between gap-3.5 p-5"
        style={{
          backgroundColor: palette.surface,
          borderRadius: `${cardRadius}px`,
          boxShadow: palette.isDark
            ? '0 10px 28px rgba(0,0,0,0.42)'
            : '0 10px 28px rgba(15,23,42,0.08)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <span
            className="rounded-full px-3 py-1 text-[11.5px] font-bold"
            style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
          >
            {benefit}
          </span>
          {minAmount > 0 && (
            <span className="text-[11px]" style={{ color: palette.muted }}>
              от {formatRub(minAmount)}
            </span>
          )}
        </div>
        <div>
          <h3 className="text-[16px] font-bold" style={{ color: palette.heading }}>
            {promo.title}
          </h3>
          {promoDesc && (
            <p className="mt-1 text-[12.5px]" style={{ color: palette.muted }}>
              {promoDesc}
            </p>
          )}
        </div>
        {renderActions()}
      </article>
    );
  }

  // 14. dark_contrast
  if (variant === 'dark_contrast') {
    return (
      <article
        className="flex flex-col justify-between gap-3.5 p-5"
        style={{
          backgroundColor: palette.heading,
          color: palette.bg,
          borderRadius: `${cardRadius}px`,
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-[16px] font-bold" style={{ color: palette.bg }}>
            {promo.title}
          </h3>
          <span
            className="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold"
            style={{ backgroundColor: palette.accent, color: palette.accentText }}
          >
            {benefit}
          </span>
        </div>
        {promoDesc && (
          <p className="text-[12.5px] opacity-80" style={{ color: palette.bg }}>
            {promoDesc}
          </p>
        )}
        {renderActions(true)}
      </article>
    );
  }

  // 15. clean_divider
  if (variant === 'clean_divider') {
    return (
      <article
        className="flex flex-col justify-between gap-3 py-4 sm:flex-row sm:items-center"
        style={{ borderBottom: `1px solid ${palette.border}` }}
      >
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-[12px] font-extrabold" style={{ color: palette.accent }}>
              {benefit}
            </span>
            <span className="text-[15px] font-bold" style={{ color: palette.heading }}>
              {promo.title}
            </span>
          </div>
          {promoDesc && (
            <p className="text-[12.5px]" style={{ color: palette.muted }}>
              {promoDesc}
            </p>
          )}
        </div>
        <div className="shrink-0">{renderActions()}</div>
      </article>
    );
  }

  // 16. promo_grid_2col (default)
  return (
    <article
      className="flex flex-col justify-between gap-3.5 p-5"
      style={{
        backgroundColor: palette.surface,
        border: `1px solid ${palette.border}`,
        borderRadius: `${cardRadius}px`,
      }}
    >
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold"
            style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
          >
            <SaleIcon size={12} />
            {benefit}
          </span>
          {minAmount > 0 && (
            <span className="text-[11px]" style={{ color: palette.muted }}>
              от {formatRub(minAmount)}
            </span>
          )}
        </div>
        <h3 className="text-[16px] font-bold" style={{ color: palette.heading }}>
          {promo.title}
        </h3>
        {promoDesc && (
          <p className="text-[12.5px] leading-relaxed" style={{ color: palette.muted }}>
            {promoDesc}
          </p>
        )}
      </div>
      {renderActions()}
    </article>
  );
}
