import type React from 'react';
import type {
  ActiveNavStyle,
  CategoryCardVariant,
  ProductCardVariant,
  PromosPageVariant,
  SavedStorefrontTheme,
  StorefrontConfig,
  StorefrontPreset,
  StorefrontThemeColorSet,
  StorefrontThemeSettings,
} from '../../types/domain';
import { BUILT_IN_STOREFRONT_THEMES, DEFAULT_STOREFRONT_THEME_SETTINGS } from '../../data/seedData';
import type { StorefrontPalette } from './storefrontTypes';

function hexToRgb(hex: string): [number, number, number] | null {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

export function hexToRgba(hex: string, alpha: number): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return `rgba(217, 70, 10, ${alpha})`;
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0.2;
  const toLin = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLin(rgb[0]) + 0.7152 * toLin(rgb[1]) + 0.0722 * toLin(rgb[2]);
}

/**
 * Picks crisp white text on vibrant brand accents (like coral/orange/indigo/teal) and dark text only
 * on genuinely bright pastel/yellow accents so buttons never render muddy black-on-orange.
 */
export function resolveCleanAccentText(accentHex: string, explicit?: string): string {
  if (explicit && /^#[0-9a-fA-F]{3,6}$/.test(explicit.trim())) {
    return explicit.trim();
  }
  const lum = relativeLuminance(accentHex);
  return lum > 0.52 ? '#111827' : '#FFFFFF';
}

export function getEffectiveThemeSettings(config: StorefrontConfig): StorefrontThemeSettings {
  const raw = config.themeSettings;
  const lightEnabled = raw?.lightEnabled ?? DEFAULT_STOREFRONT_THEME_SETTINGS.lightEnabled;
  const darkEnabled = raw?.darkEnabled ?? DEFAULT_STOREFRONT_THEME_SETTINGS.darkEnabled;
  const safeLight = !lightEnabled && !darkEnabled ? true : lightEnabled;
  const defaultMode: 'light' | 'dark' =
    !safeLight && darkEnabled
      ? 'dark'
      : safeLight && !darkEnabled
        ? 'light'
        : raw?.defaultMode === 'dark'
          ? 'dark'
          : 'light';

  return {
    lightEnabled: safeLight,
    darkEnabled,
    defaultMode,
    lightColors: {
      ...DEFAULT_STOREFRONT_THEME_SETTINGS.lightColors,
      ...(raw?.lightColors ?? {}),
    },
    darkColors: {
      ...DEFAULT_STOREFRONT_THEME_SETTINGS.darkColors,
      ...(raw?.darkColors ?? {}),
    },
  };
}

/**
 * Resolves full storefront visual palette honoring Super Admin themeSettings (lightColors / darkColors)
 * with complete semantic coverage for every text, price, button, input, nav, badge, and status element.
 */
export function resolveStorefrontPalette(
  config: StorefrontConfig,
  preset: StorefrontPreset | undefined,
  requestedDark: boolean,
): StorefrontPalette {
  const themeSettings = getEffectiveThemeSettings(config);
  const isDark =
    requestedDark && themeSettings.darkEnabled
      ? true
      : !requestedDark && themeSettings.lightEnabled
        ? false
        : themeSettings.defaultMode === 'dark';

  const isDefaultMinimal =
    !preset ||
    preset.id === 'preset-minimal-editorial' ||
    preset.templateId === 'minimal_editorial';

  const fontPair = config.fontPair || preset?.tokens.fontPair || 'onest';
  const bodyFont =
    fontPair === 'manrope' || fontPair === 'cormorant_manrope'
      ? '"Manrope", "Onest", -apple-system, sans-serif'
      : fontPair === 'plus_jakarta'
        ? '"Plus Jakarta Sans", "Onest", -apple-system, sans-serif'
        : '"Onest", -apple-system, sans-serif';

  const headingFont =
    fontPair === 'cormorant_manrope'
      ? '"Cormorant Garamond", Georgia, serif'
      : fontPair === 'plus_jakarta'
        ? '"Plus Jakarta Sans", "Onest", -apple-system, sans-serif'
        : '"Onest", "Manrope", -apple-system, sans-serif';

  const colors = isDark ? themeSettings.darkColors : themeSettings.lightColors;
  const defaults = isDark
    ? DEFAULT_STOREFRONT_THEME_SETTINGS.darkColors
    : DEFAULT_STOREFRONT_THEME_SETTINGS.lightColors;

  const isCustomBg = colors.bg.toLowerCase() !== defaults.bg.toLowerCase();
  const isCustomSurface = colors.surface.toLowerCase() !== defaults.surface.toLowerCase();
  const isCustomAccent = colors.accent.toLowerCase() !== defaults.accent.toLowerCase();

  const bg =
    isCustomBg || isDefaultMinimal
      ? colors.bg
      : (isDark ? preset?.tokens.darkBg : preset?.tokens.lightBg) || colors.bg;

  const surface =
    isCustomSurface || isDefaultMinimal
      ? colors.surface
      : (isDark ? preset?.tokens.darkCard : preset?.tokens.lightCard) || colors.surface;

  const rawPrimary = config.primaryColor || preset?.tokens.primary || colors.accent;
  const accent = isCustomAccent
    ? colors.accent
    : isDefaultMinimal && (rawPrimary.toUpperCase() === '#18181B' || !rawPrimary)
      ? colors.accent
      : rawPrimary;

  const accentText = resolveCleanAccentText(accent, colors.accentText);
  const accentSoft = hexToRgba(accent, isDark ? 0.2 : 0.11);
  const statusBarBg = colors.statusBarBg || accent;
  const statusBarText = resolveCleanAccentText(statusBarBg, colors.statusBarText);

  return {
    isDark,
    bg,
    surface,
    surfaceMuted: colors.surfaceMuted || defaults.surfaceMuted,
    border: colors.border || defaults.border,
    heading: colors.heading || defaults.heading,
    text: colors.text || defaults.text,
    muted: colors.muted || defaults.muted,
    accent,
    accentText,
    accentSoft,
    statusBarBg,
    statusBarText,
    priceText: colors.priceText || colors.heading || defaults.priceText,
    oldPriceText: colors.oldPriceText || colors.muted || defaults.oldPriceText,
    badgeBg: colors.badgeBg || accentSoft,
    badgeText: colors.badgeText || accent,
    buttonSecondaryBg: colors.buttonSecondaryBg || colors.surfaceMuted || defaults.buttonSecondaryBg,
    buttonSecondaryText: colors.buttonSecondaryText || colors.heading || defaults.buttonSecondaryText,
    inputBg: colors.inputBg || colors.surfaceMuted || defaults.inputBg,
    inputText: colors.inputText || colors.heading || defaults.inputText,
    inputPlaceholder: colors.inputPlaceholder || colors.muted || defaults.inputPlaceholder,
    navBg: colors.navBg || surface,
    navText: colors.navText || colors.muted || defaults.navText,
    navActiveBg: colors.navActiveBg || accentSoft,
    navActiveText: colors.navActiveText || accent,
    success: colors.success || defaults.success,
    warning: colors.warning || defaults.warning,
    danger: colors.danger || defaults.danger,
    radiusPx: config.radiusPx || preset?.tokens.radiusPx || 14,
    headingFont,
    bodyFont,
  };
}

export function buildStorefrontCssVars(palette: StorefrontPalette): React.CSSProperties {
  return {
    '--sf-bg': palette.bg,
    '--sf-surface': palette.surface,
    '--sf-surface-muted': palette.surfaceMuted,
    '--sf-border': palette.border,
    '--sf-heading': palette.heading,
    '--sf-text': palette.text,
    '--sf-muted': palette.muted,
    '--sf-accent': palette.accent,
    '--sf-accent-text': palette.accentText,
    '--sf-accent-soft': palette.accentSoft,
    '--sf-status-bg': palette.statusBarBg,
    '--sf-status-text': palette.statusBarText,
    '--sf-price': palette.priceText,
    '--sf-old-price': palette.oldPriceText,
    '--sf-badge-bg': palette.badgeBg,
    '--sf-badge-text': palette.badgeText,
    '--sf-btn-sec-bg': palette.buttonSecondaryBg,
    '--sf-btn-sec-text': palette.buttonSecondaryText,
    '--sf-input-bg': palette.inputBg,
    '--sf-input-text': palette.inputText,
    '--sf-input-placeholder': palette.inputPlaceholder,
    '--sf-nav-bg': palette.navBg,
    '--sf-nav-text': palette.navText,
    '--sf-nav-active-bg': palette.navActiveBg,
    '--sf-nav-active-text': palette.navActiveText,
    '--sf-success': palette.success,
    '--sf-warning': palette.warning,
    '--sf-danger': palette.danger,
    '--sf-radius': `${palette.radiusPx}px`,
    '--sf-radius-sm': `${Math.max(8, palette.radiusPx - 4)}px`,
  } as React.CSSProperties;
}

export function formatRub(amount: number): string {
  return `${Math.round(amount).toLocaleString('ru-RU')} ₽`;
}

export function getDiscountPercent(price: number, oldPrice?: number): number | null {
  if (!oldPrice || oldPrice <= price) return null;
  const pct = Math.round(((oldPrice - price) / oldPrice) * 100);
  return pct >= 3 ? pct : null;
}

export interface ActiveNavStyleMeta {
  id: ActiveNavStyle;
  label: string;
  hint: string;
}

export const ACTIVE_NAV_STYLE_OPTIONS: ActiveNavStyleMeta[] = [
  { id: 'underline_glow', label: 'Линия со свечением', hint: 'Тонкая акцентная черта снизу (Linear / Vercel)' },
  { id: 'soft_pill', label: 'Мягкая капсула', hint: 'Полупрозрачная подложка с акцентным текстом' },
  { id: 'solid_accent', label: 'Сплошной акцент', hint: 'Яркая акцентная заливка с белым текстом' },
  { id: 'floating_dot', label: 'Акцентная точка', hint: 'Чистый текст + аккуратная точка снизу' },
  { id: 'top_rail', label: 'Верхняя рейка', hint: 'Полоска сверху + мягкий градиент (iOS)' },
  { id: 'outlined_frame', label: 'Контурная рамка', hint: 'Тонкая акцентная рамка с прозрачным фоном' },
  { id: 'elevated_card', label: 'Приподнятая клавиша', hint: 'Объёмный сегмент на общей подложке (macOS)' },
  { id: 'gradient_badge', label: 'Мягкий градиент', hint: 'Двухтоновый акцентный градиент с тенью' },
  { id: 'left_accent_bar', label: 'Боковой маркер', hint: 'Вертикальный штрих слева + лёгкая подсветка' },
  { id: 'bold_minimal', label: 'Чистый минимализм', hint: 'Контрастный текст и тонкий штрих без плашек' },
];

export function getMergedSavedThemes(config: StorefrontConfig): SavedStorefrontTheme[] {
  const custom = config.savedThemes ?? [];
  const customIds = new Set(custom.map((t) => t.id));
  const missingBuiltIns = BUILT_IN_STOREFRONT_THEMES.filter((b) => !customIds.has(b.id));
  return [...missingBuiltIns, ...custom];
}

const COLOR_KEYS: (keyof StorefrontThemeColorSet)[] = [
  'bg',
  'surface',
  'surfaceMuted',
  'border',
  'heading',
  'text',
  'muted',
  'accent',
  'accentText',
  'statusBarBg',
  'statusBarText',
  'priceText',
  'oldPriceText',
  'badgeBg',
  'badgeText',
  'buttonSecondaryBg',
  'buttonSecondaryText',
  'inputBg',
  'inputText',
  'inputPlaceholder',
  'navBg',
  'navText',
  'navActiveBg',
  'navActiveText',
  'success',
  'warning',
  'danger',
];

/**
 * Exports a SavedStorefrontTheme into a clean, human-readable Markdown (.md) document.
 */
export function serializeThemeToMarkdown(theme: SavedStorefrontTheme): string {
  const formatTable = (colors: StorefrontThemeColorSet) =>
    COLOR_KEYS.map((key) => {
      const val = colors[key] ?? '';
      return `| \`${key}\` | \`${val}\` |`;
    }).join('\n');

  return [
    `# Тема витрины: ${theme.name}`,
    '',
    theme.description ? `> ${theme.description}` : '> Пользовательская тема витрины RESTAVO',
    '',
    '## Основные параметры',
    '',
    `- **id**: \`${theme.id}\``,
    `- **name**: \`${theme.name}\``,
    `- **fontPair**: \`${theme.fontPair}\``,
    `- **radiusPx**: \`${theme.radiusPx}\``,
    `- **productCardVariant**: \`${theme.productCardVariant}\``,
    `- **categoryCardVariant**: \`${theme.categoryCardVariant}\``,
    `- **promosPageVariant**: \`${theme.promosPageVariant}\``,
    `- **activeNavStyle**: \`${theme.activeNavStyle}\``,
    `- **showDesktopFooter**: \`${theme.showDesktopFooter !== false}\``,
    `- **lightEnabled**: \`${theme.themeSettings.lightEnabled}\``,
    `- **darkEnabled**: \`${theme.themeSettings.darkEnabled}\``,
    `- **defaultMode**: \`${theme.themeSettings.defaultMode}\``,
    '',
    '## Светлая тема (Light Colors)',
    '',
    '| Token | HEX |',
    '| --- | --- |',
    formatTable(theme.themeSettings.lightColors),
    '',
    '## Тёмная тема (Dark Colors)',
    '',
    '| Token | HEX |',
    '| --- | --- |',
    formatTable(theme.themeSettings.darkColors),
    '',
  ].join('\n');
}

const VALID_FONTS = new Set(['onest', 'manrope', 'cormorant_manrope', 'plus_jakarta']);
const VALID_PRODUCT_CARDS = new Set<ProductCardVariant>([
  'editorial_classic',
  'boutique_overlay',
  'compact_delivery',
  'square_showcase',
]);
const VALID_CATEGORY_CARDS = new Set<CategoryCardVariant>([
  'photo_overlay',
  'clean_caption',
  'compact_chip',
  'square_tile',
]);
const VALID_PROMOS = new Set<PromosPageVariant>([
  'promo_grid_2col',
  'editorial_banners',
  'ticket_coupons',
]);
const VALID_NAV_STYLES = new Set<ActiveNavStyle>(ACTIVE_NAV_STYLE_OPTIONS.map((o) => o.id));
const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/**
 * Safely parses and validates a Markdown (.md) storefront theme document.
 * Strictly validates HEX colors and enum tokens without executing any dynamic code.
 */
export function parseThemeFromMarkdown(
  rawMd: string,
): { ok: true; theme: SavedStorefrontTheme } | { ok: false; error: string } {
  const text = String(rawMd ?? '').trim();
  if (!text || text.length > 50_000) {
    return { ok: false, error: 'Файл пустой или превышает допустимый размер (50 КБ).' };
  }

  const meta: Record<string, string> = {};
  const lightColors: Partial<StorefrontThemeColorSet> = {};
  const darkColors: Partial<StorefrontThemeColorSet> = {};

  let section: 'none' | 'light' | 'dark' = 'none';
  let titleFromH1 = '';
  let descFromQuote = '';

  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('# ')) {
      titleFromH1 = line.replace(/^#\s*(?:Тема витрины:\s*)?/i, '').trim();
      continue;
    }
    if (line.startsWith('> ') && !descFromQuote) {
      descFromQuote = line.replace(/^>\s*/, '').trim();
      continue;
    }
    if (/^##\s+.*light|светл/i.test(line)) {
      section = 'light';
      continue;
    }
    if (/^##\s+.*dark|т[её]мн/i.test(line)) {
      section = 'dark';
      continue;
    }
    if (line.startsWith('## ')) {
      section = 'none';
      continue;
    }

    // Bullet metadata: - **key**: `value` or - key: value
    const metaMatch = line.match(/^[-*]\s+\*{0,2}([a-zA-Z0-9_]+)\*{0,2}\s*:\s*`?([^`]+)`?$/);
    if (metaMatch) {
      meta[metaMatch[1].trim()] = metaMatch[2].trim();
      continue;
    }

    // Markdown table row: | `token` | `#HEX` |
    if (line.startsWith('|') && (section === 'light' || section === 'dark')) {
      const cells = line
        .split('|')
        .map((c) => c.replace(/`/g, '').trim())
        .filter(Boolean);
      if (cells.length >= 2) {
        const key = cells[0] as keyof StorefrontThemeColorSet;
        const val = cells[1];
        if (COLOR_KEYS.includes(key) && HEX_RE.test(val)) {
          if (section === 'light') lightColors[key] = val;
          else darkColors[key] = val;
        }
      }
    }
  }

  const parsedCount = Object.keys(lightColors).length + Object.keys(darkColors).length;
  if (parsedCount < 4) {
    return {
      ok: false,
      error: 'В Markdown-файле не найдены таблицы HEX-токенов Светлой или Тёмной темы.',
    };
  }

  const rawName = (meta.name || titleFromH1 || 'Импортированная тема').slice(0, 48);
  const safeSlug = rawName
    .toLowerCase()
    .replace(/[^a-z0-9а-яё]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  const id = `theme-md-${safeSlug || 'custom'}-${Date.now().toString(36)}`;

  const rawRadius = Number(meta.radiusPx);
  const radiusPx: 8 | 14 | 22 = rawRadius === 8 ? 8 : rawRadius === 22 ? 22 : 14;
  const fontPair = (VALID_FONTS.has(meta.fontPair) ? meta.fontPair : 'onest') as SavedStorefrontTheme['fontPair'];
  const productCardVariant = (
    VALID_PRODUCT_CARDS.has(meta.productCardVariant as ProductCardVariant)
      ? meta.productCardVariant
      : 'editorial_classic'
  ) as ProductCardVariant;
  const categoryCardVariant = (
    VALID_CATEGORY_CARDS.has(meta.categoryCardVariant as CategoryCardVariant)
      ? meta.categoryCardVariant
      : 'photo_overlay'
  ) as CategoryCardVariant;
  const promosPageVariant = (
    VALID_PROMOS.has(meta.promosPageVariant as PromosPageVariant)
      ? meta.promosPageVariant
      : 'promo_grid_2col'
  ) as PromosPageVariant;
  const activeNavStyle = (
    VALID_NAV_STYLES.has(meta.activeNavStyle as ActiveNavStyle)
      ? meta.activeNavStyle
      : 'underline_glow'
  ) as ActiveNavStyle;

  const lightEnabled = meta.lightEnabled !== 'false';
  const darkEnabled = meta.darkEnabled !== 'false';
  const defaultMode: 'light' | 'dark' = meta.defaultMode === 'dark' ? 'dark' : 'light';

  const theme: SavedStorefrontTheme = {
    id,
    name: rawName,
    description: descFromQuote || 'Импортировано из Markdown (.md)',
    builtIn: false,
    fontPair,
    radiusPx,
    productCardVariant,
    categoryCardVariant,
    promosPageVariant,
    activeNavStyle,
    showDesktopFooter: meta.showDesktopFooter !== 'false',
    themeSettings: {
      lightEnabled: !lightEnabled && !darkEnabled ? true : lightEnabled,
      darkEnabled,
      defaultMode,
      lightColors: {
        ...DEFAULT_STOREFRONT_THEME_SETTINGS.lightColors,
        ...lightColors,
      },
      darkColors: {
        ...DEFAULT_STOREFRONT_THEME_SETTINGS.darkColors,
        ...darkColors,
      },
    },
    updatedAt: new Date().toISOString(),
  };

  return { ok: true, theme };
}
