import type { AdminThemePreset, AdminThemeSettings, AdminThemeTokens } from '../types/domain';

export const DEFAULT_LIGHT_TOKENS: AdminThemeTokens = {
  bg: '#F7F7F5',
  section: '#F0EFEA',
  surface: '#FFFFFF',
  border: '#E5E4DE',
  heading: '#141413',
  text: '#2C2B28',
  muted: '#6F6D66',
  accent: '#4F46E5',
  accentHover: '#4338CA',
};

export const DEFAULT_DARK_TOKENS: AdminThemeTokens = {
  bg: '#0E1013',
  section: '#14171D',
  surface: '#1A1E26',
  border: '#282D38',
  heading: '#F5F6F8',
  text: '#D8DCE3',
  muted: '#8E95A5',
  accent: '#6366F1',
  accentHover: '#818CF8',
};

export const ADMIN_THEME_PRESETS: AdminThemePreset[] = [
  {
    id: 'restavo_signature',
    name: 'RESTAVO Классический',
    description: 'Спокойная коммерческая палитра для ежедневной работы сети',
    accent: '#4F46E5',
    accentHoverLight: '#4338CA',
    accentHoverDark: '#818CF8',
  },
  {
    id: 'strict_cobalt',
    name: 'Строгий Кобальт',
    description: 'Деловой синий акцент для сетей и операторов',
    accent: '#2563EB',
    accentHoverLight: '#3B82F6',
    accentHoverDark: '#60A5FA',
  },
  {
    id: 'emerald_graphite',
    name: 'Изумруд и Графит',
    description: 'Спокойный изумрудный акцент с высокой читаемостью',
    accent: '#059669',
    accentHoverLight: '#10B981',
    accentHoverDark: '#34D399',
  },
  {
    id: 'bistro_graphite',
    name: 'Тёплый Терракот',
    description: 'Тёплый гастрономический акцент без утечки в витрину',
    accent: '#EA580C',
    accentHoverLight: '#C2410C',
    accentHoverDark: '#F97316',
  },
];

export function parseHexColor(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [112, 71, 235];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexColor(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * WCAG AA 4.5:1 automatic contrast guard.
 * Guarantees foreground text remains readable against its surface and computes
 * accessible button label color (#FFFFFF or #14121F) on top of any accent color.
 */
export function autoContrastGuard(
  foregroundHex: string,
  backgroundHex: string,
  minRatio = 4.5,
): { color: string; adjusted: boolean; ratio: number } {
  const initialRatio = contrastRatio(foregroundHex, backgroundHex);
  if (initialRatio >= minRatio) {
    return { color: foregroundHex.toUpperCase(), adjusted: false, ratio: Number(initialRatio.toFixed(2)) };
  }

  const bgLum = relativeLuminance(backgroundHex);
  const target: [number, number, number] = bgLum > 0.5 ? [20, 18, 31] : [255, 255, 255];
  const [fr, fg, fb] = parseHexColor(foregroundHex);

  for (let step = 1; step <= 20; step += 1) {
    const t = step / 20;
    const candidate = rgbToHex(
      fr + (target[0] - fr) * t,
      fg + (target[1] - fg) * t,
      fb + (target[2] - fb) * t,
    );
    const ratio = contrastRatio(candidate, backgroundHex);
    if (ratio >= minRatio) {
      return { color: candidate, adjusted: true, ratio: Number(ratio.toFixed(2)) };
    }
  }

  const fallback = bgLum > 0.5 ? '#14121F' : '#FFFFFF';
  return {
    color: fallback,
    adjusted: true,
    ratio: Number(contrastRatio(fallback, backgroundHex).toFixed(2)),
  };
}

export function getAccessibleOnAccent(accentHex: string): '#FFFFFF' | '#14121F' {
  const whiteRatio = contrastRatio('#FFFFFF', accentHex);
  const darkRatio = contrastRatio('#14121F', accentHex);
  return whiteRatio >= darkRatio ? '#FFFFFF' : '#14121F';
}

export function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHexColor(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Generates isolated CSS custom properties exclusively from AdminThemeSettings.
 * Storefront design tokens are NEVER accepted or read here.
 */
export function buildAdminCssVars(settings: AdminThemeSettings): Record<string, string> {
  const raw = settings.mode === 'dark' ? settings.darkTokens : settings.lightTokens;
  const accent = settings.customAccent || raw.accent;
  const guardedHeading = autoContrastGuard(raw.heading, raw.surface, 4.5).color;
  const guardedText = autoContrastGuard(raw.text, raw.surface, 4.5).color;
  const guardedMuted = autoContrastGuard(raw.muted, raw.surface, 4.5).color;
  const onAccent = getAccessibleOnAccent(accent);

  return {
    '--restavo-bg': raw.bg,
    '--restavo-section': raw.section,
    '--restavo-surface': raw.surface,
    '--restavo-border': raw.border,
    '--restavo-heading': guardedHeading,
    '--restavo-text': guardedText,
    '--restavo-muted': guardedMuted,
    '--restavo-accent': accent,
    '--restavo-accent-hover': raw.accentHover || accent,
    '--restavo-accent-contrast': onAccent,
    '--restavo-accent-soft': hexToRgba(accent, settings.mode === 'dark' ? 0.18 : 0.1),
  };
}
