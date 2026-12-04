import React, { forwardRef } from 'react';
import type {
  IconAreaId,
  IconColorToken,
  IconSectionId,
  IconSemanticId,
  IconSizeToken,
} from '../../types/icons';
import { useIconScope, useIconSystem } from '../../context/IconContext';
import { SvgAstRenderer } from './SvgAstRenderer';

const SEMANTIC_COLOR_MAP: Record<IconColorToken, string> = {
  currentColor: 'currentColor',
  heading: 'var(--restavo-heading, currentColor)',
  text: 'var(--restavo-text, currentColor)',
  muted: 'var(--restavo-muted, currentColor)',
  accent: 'var(--restavo-accent, currentColor)',
  success: '#16A34A',
  warning: '#D97706',
  error: '#DC2626',
};

export interface AppIconProps {
  name: IconSemanticId;
  /** Pixel number, CSS string, or named global scale token ('xs' | 'sm' | 'md' | 'lg' | 'xl') */
  size?: number | string | IconSizeToken;
  width?: number | string;
  height?: number | string;
  /** Semantic token ('error' | 'success' | 'warning' | 'accent' | ...) or any CSS color */
  color?: IconColorToken | (string & {});
  strokeWidth?: number;
  className?: string;
  style?: React.CSSProperties;
  opacity?: number;
  rotate?: 0 | 90 | 180 | 270;
  flip?: 'horizontal' | 'vertical' | 'both';
  area?: IconAreaId;
  section?: IconSectionId;
  'aria-label'?: string;
  'aria-hidden'?: boolean | 'true' | 'false';
  role?: string;
  /** Legacy compatibility prop — safely ignored so it never leaks to DOM */
  weight?: string;
}

function resolveColorValue(tokenOrColor?: string): string | undefined {
  if (!tokenOrColor) return undefined;
  if (tokenOrColor in SEMANTIC_COLOR_MAP) {
    return SEMANTIC_COLOR_MAP[tokenOrColor as IconColorToken];
  }
  return tokenOrColor;
}

export const AppIcon = forwardRef<SVGSVGElement, AppIconProps>(function AppIcon(
  {
    name,
    size,
    width,
    height,
    color,
    strokeWidth,
    className,
    style,
    opacity,
    rotate,
    flip,
    area,
    section,
    'aria-label': ariaLabel,
    'aria-hidden': ariaHidden,
    role,
  },
  ref,
) {
  const { config, resolveEntry } = useIconSystem();
  const scope = useIconScope();

  const effectiveArea = area ?? scope.area;
  const effectiveSection = section ?? scope.section;
  const entry = resolveEntry(name, effectiveArea, effectiveSection);

  // Size resolution: preserve explicit numeric/string sizes; resolve named tokens from global scale
  let resolvedSize: number | string;
  if (typeof size === 'string' && size in config.global.sizes) {
    resolvedSize = config.global.sizes[size as IconSizeToken];
  } else if (size !== undefined) {
    resolvedSize = size;
  } else {
    resolvedSize = config.global.sizes.md;
  }

  const finalWidth = width ?? resolvedSize;
  const finalHeight = height ?? resolvedSize;

  // StrokeWidth: apply ONLY when the active library/style truly supports stroke adjustment
  const requestedStroke =
    strokeWidth ?? entry.overrideStyle?.strokeWidth ?? config.global.strokeWidth;
  const strokeWidthOverride =
    entry.supportsStrokeWidth && requestedStroke !== undefined ? requestedStroke : undefined;

  // Color priority: explicit prop > per-icon/scope override > global color mode (only when not inherit)
  let resolvedColor = resolveColorValue(color);
  if (!resolvedColor && entry.overrideStyle?.color) {
    resolvedColor = resolveColorValue(entry.overrideStyle.color);
  }
  if (!resolvedColor && !style?.color) {
    if (config.global.color.mode === 'custom' && config.global.color.customColor) {
      resolvedColor = config.global.color.customColor;
    } else if (config.global.color.mode === 'token' && config.global.color.token !== 'currentColor') {
      resolvedColor = resolveColorValue(config.global.color.token);
    }
  }

  // Transform composition (rotate + flip)
  const effectiveRotate = rotate ?? entry.overrideStyle?.rotate ?? 0;
  const flipH = flip === 'horizontal' || flip === 'both' || Boolean(entry.overrideStyle?.flipHorizontal);
  const flipV = flip === 'vertical' || flip === 'both' || Boolean(entry.overrideStyle?.flipVertical);

  const transforms: string[] = [];
  if (effectiveRotate) transforms.push(`rotate(${effectiveRotate}deg)`);
  if (flipH || flipV) transforms.push(`scale(${flipH ? -1 : 1}, ${flipV ? -1 : 1})`);
  if (style?.transform) transforms.push(style.transform);

  const effectiveOpacity =
    opacity ?? entry.overrideStyle?.opacity ?? (config.global.opacity < 1 ? config.global.opacity : undefined);

  const mergedStyle: React.CSSProperties = {
    display: 'inline-block',
    flexShrink: 0,
    verticalAlign: 'middle',
    ...style,
    ...(resolvedColor ? { color: resolvedColor } : {}),
    ...(effectiveOpacity !== undefined ? { opacity: effectiveOpacity } : {}),
    ...(transforms.length > 0 ? { transform: transforms.join(' ') } : {}),
  };

  return (
    <SvgAstRenderer
      svgRef={ref}
      data={entry.svgData}
      width={finalWidth}
      height={finalHeight}
      strokeWidthOverride={strokeWidthOverride}
      className={className}
      style={mergedStyle}
      aria-label={ariaLabel}
      aria-hidden={ariaHidden}
      role={role}
    />
  );
});
