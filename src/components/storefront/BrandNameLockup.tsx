import React from 'react';
import type { BrandNameStyle } from '../../types/domain';
import type { StorefrontPalette } from './storefrontTypes';

interface BrandNameLockupProps {
  name: string;
  tagline?: string;
  logoUrl?: string;
  styleVariant?: BrandNameStyle;
  palette: StorefrontPalette;
  size?: 'sm' | 'md' | 'lg';
}

export function BrandNameLockup({
  name,
  tagline,
  logoUrl,
  styleVariant = 'clean_bold',
  palette,
  size = 'md',
}: BrandNameLockupProps) {
  const safeName = (name || 'RESTAVO').trim();
  const initial = safeName.charAt(0).toUpperCase();
  const textSizeClass =
    size === 'sm' ? 'text-[14px]' : size === 'lg' ? 'text-[22px]' : 'text-[17px] sm:text-[18px]';
  const words = safeName.split(/\s+/);
  const firstPart = words.length > 1 ? words.slice(0, Math.ceil(words.length / 2)).join(' ') : safeName.slice(0, Math.ceil(safeName.length / 2));
  const secondPart = words.length > 1 ? ` ${words.slice(Math.ceil(words.length / 2)).join(' ')}` : safeName.slice(Math.ceil(safeName.length / 2));

  const renderLogo = logoUrl ? (
    <img
      src={logoUrl}
      alt={safeName}
      className={size === 'sm' ? 'h-6 w-6 rounded-md object-cover' : 'h-8 w-8 rounded-lg object-cover'}
    />
  ) : null;

  switch (styleVariant) {
    case 'editorial_serif':
      return (
        <span className="inline-flex items-center gap-2">
          {renderLogo}
          <span
            className={`${textSizeClass} font-semibold italic tracking-[0.02em]`}
            style={{ color: palette.heading, fontFamily: '"Cormorant Garamond", Georgia, serif', fontSize: size === 'sm' ? '18px' : '23px' }}
          >
            {safeName}
          </span>
        </span>
      );

    case 'uppercase_tracked':
      return (
        <span className="inline-flex items-center gap-2">
          {renderLogo}
          <span
            className={`${size === 'sm' ? 'text-[12px]' : 'text-[14px] sm:text-[15px]'} font-extrabold uppercase tracking-[0.22em]`}
            style={{ color: palette.heading, fontFamily: palette.headingFont }}
          >
            {safeName}
          </span>
        </span>
      );

    case 'accent_gradient':
      return (
        <span className="inline-flex items-center gap-2">
          {renderLogo}
          <span
            className={`${textSizeClass} font-extrabold tracking-tight bg-clip-text text-transparent`}
            style={{
              backgroundImage: `linear-gradient(120deg, ${palette.accent} 0%, ${palette.heading} 100%)`,
              fontFamily: palette.headingFont,
            }}
          >
            {safeName}
          </span>
        </span>
      );

    case 'pill_badge':
      return (
        <span
          className="inline-flex items-center gap-2 rounded-full px-3 py-1"
          style={{
            backgroundColor: palette.accentSoft,
            border: `1px solid color-mix(in srgb, ${palette.accent} 28%, transparent)`,
          }}
        >
          {renderLogo}
          <span
            className={`${size === 'sm' ? 'text-[13px]' : 'text-[15px]'} font-bold tracking-tight`}
            style={{ color: palette.accent, fontFamily: palette.headingFont }}
          >
            {safeName}
          </span>
        </span>
      );

    case 'solid_stamp':
      return (
        <span
          className="inline-flex items-center gap-2 rounded-lg px-2.5 py-1 shadow-sm"
          style={{ backgroundColor: palette.accent, color: palette.accentText }}
        >
          {renderLogo}
          <span
            className={`${size === 'sm' ? 'text-[12px]' : 'text-[14px]'} font-extrabold uppercase tracking-wider`}
            style={{ fontFamily: palette.headingFont }}
          >
            {safeName}
          </span>
        </span>
      );

    case 'outlined_box':
      return (
        <span
          className="inline-flex items-center gap-2 rounded-lg px-2.5 py-1"
          style={{
            border: `1.5px solid ${palette.accent}`,
            backgroundColor: palette.surface,
          }}
        >
          {renderLogo}
          <span
            className={`${size === 'sm' ? 'text-[13px]' : 'text-[15px]'} font-bold tracking-tight`}
            style={{ color: palette.heading, fontFamily: palette.headingFont }}
          >
            {safeName}
          </span>
        </span>
      );

    case 'dot_accent':
      return (
        <span className="inline-flex items-center gap-2">
          {renderLogo}
          <span
            className={`${textSizeClass} inline-flex items-baseline gap-0.5 font-extrabold tracking-tight`}
            style={{ color: palette.heading, fontFamily: palette.headingFont }}
          >
            <span>{safeName}</span>
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: palette.accent }}
            />
          </span>
        </span>
      );

    case 'vertical_bar':
      return (
        <span className="inline-flex items-center gap-2.5">
          {renderLogo}
          <span
            className="h-6 w-[3px] shrink-0 rounded-full"
            style={{ backgroundColor: palette.accent }}
          />
          <span className="flex flex-col text-left leading-tight">
            <span
              className={`${size === 'sm' ? 'text-[13px]' : 'text-[16px]'} font-bold tracking-tight`}
              style={{ color: palette.heading, fontFamily: palette.headingFont }}
            >
              {safeName}
            </span>
            {tagline && size !== 'sm' && (
              <span className="max-w-[170px] truncate text-[10px] font-medium" style={{ color: palette.muted }}>
                {tagline}
              </span>
            )}
          </span>
        </span>
      );

    case 'underline_mark':
      return (
        <span className="inline-flex items-center gap-2">
          {renderLogo}
          <span className="relative inline-block pb-1">
            <span
              className={`${textSizeClass} font-extrabold tracking-tight`}
              style={{ color: palette.heading, fontFamily: palette.headingFont }}
            >
              {safeName}
            </span>
            <span
              className="absolute inset-x-0 bottom-0 h-[2.5px] rounded-full"
              style={{ backgroundColor: palette.accent }}
            />
          </span>
        </span>
      );

    case 'monogram_lockup':
      return (
        <span className="inline-flex items-center gap-2.5">
          {renderLogo || (
            <span
              className={`${size === 'sm' ? 'h-6 w-6 text-[11px]' : 'h-8 w-8 text-[14px]'} flex shrink-0 items-center justify-center rounded-xl font-extrabold shadow-sm`}
              style={{ backgroundColor: palette.accent, color: palette.accentText }}
            >
              {initial}
            </span>
          )}
          <span
            className={`${textSizeClass} font-bold tracking-tight`}
            style={{ color: palette.heading, fontFamily: palette.headingFont }}
          >
            {safeName}
          </span>
        </span>
      );

    case 'split_two_tone':
      return (
        <span className="inline-flex items-center gap-2">
          {renderLogo}
          <span
            className={`${textSizeClass} font-extrabold tracking-tight`}
            style={{ fontFamily: palette.headingFont }}
          >
            <span style={{ color: palette.heading }}>{firstPart}</span>
            <span style={{ color: palette.accent }}>{secondPart}</span>
          </span>
        </span>
      );

    case 'luxury_spaced':
      return (
        <span className="inline-flex items-center gap-2">
          {renderLogo}
          <span className="flex flex-col text-left leading-none">
            <span
              className={`${size === 'sm' ? 'text-[13px]' : 'text-[16px]'} font-light uppercase tracking-[0.28em]`}
              style={{ color: palette.heading, fontFamily: palette.headingFont }}
            >
              {safeName}
            </span>
            {size !== 'sm' && (
              <span
                className="mt-1 text-[9px] font-semibold uppercase tracking-[0.22em]"
                style={{ color: palette.accent }}
              >
                EST · KITCHEN
              </span>
            )}
          </span>
        </span>
      );

    case 'bracket_emblem':
      return (
        <span className="inline-flex items-center gap-1.5">
          {renderLogo}
          <span className="font-mono text-sm font-bold" style={{ color: palette.accent }}>
            [
          </span>
          <span
            className={`${size === 'sm' ? 'text-[13px]' : 'text-[16px]'} font-extrabold tracking-tight`}
            style={{ color: palette.heading, fontFamily: palette.headingFont }}
          >
            {safeName}
          </span>
          <span className="font-mono text-sm font-bold" style={{ color: palette.accent }}>
            ]
          </span>
        </span>
      );

    case 'glass_tag':
      return (
        <span
          className="inline-flex items-center gap-2 rounded-xl px-3 py-1 backdrop-blur-md"
          style={{
            backgroundColor: `color-mix(in srgb, ${palette.surface} 74%, ${palette.accent} 10%)`,
            border: `1px solid ${palette.border}`,
            boxShadow: palette.isDark ? '0 4px 14px rgba(0,0,0,0.35)' : '0 4px 14px rgba(15,23,42,0.08)',
          }}
        >
          {renderLogo}
          <span
            className={`${size === 'sm' ? 'text-[13px]' : 'text-[15px]'} font-bold tracking-tight`}
            style={{ color: palette.heading, fontFamily: palette.headingFont }}
          >
            {safeName}
          </span>
        </span>
      );

    case 'neon_signature':
      return (
        <span className="inline-flex items-center gap-2">
          {renderLogo}
          <span
            className={`${textSizeClass} font-extrabold tracking-tight`}
            style={{
              color: palette.accent,
              fontFamily: palette.headingFont,
              textShadow: `0 0 18px color-mix(in srgb, ${palette.accent} 48%, transparent)`,
            }}
          >
            {safeName}
          </span>
        </span>
      );

    case 'clean_bold':
    default:
      return (
        <span className="inline-flex items-center gap-2">
          {renderLogo}
          <span
            className={`${textSizeClass} font-bold tracking-tight`}
            style={{ color: palette.heading, fontFamily: palette.headingFont }}
          >
            {safeName}
          </span>
        </span>
      );
  }
}
