import type React from 'react';
import type {
  ActiveNavStyle,
  BrandNameStyle,
  CategoryCardVariant,
  ProductCardVariant,
  PromosPageVariant,
  SavedStorefrontTheme,
  StorefrontConfig,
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
  requestedDark: boolean,
): StorefrontPalette {
  const themeSettings = getEffectiveThemeSettings(config);
  const isDark =
    requestedDark && themeSettings.darkEnabled
      ? true
      : !requestedDark && themeSettings.lightEnabled
        ? false
        : themeSettings.defaultMode === 'dark';

  const fontPair = config.fontPair || 'onest';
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

  const isCustomAccent = colors.accent.toLowerCase() !== defaults.accent.toLowerCase();

  const bg = colors.bg;
  const surface = colors.surface;

  const rawPrimary = config.primaryColor || colors.accent;
  const accent = isCustomAccent
    ? colors.accent
    : rawPrimary.toUpperCase() === '#18181B' || !rawPrimary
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
    surfaceMuted: colors.surfaceMuted || defaults.surfaceMuted || colors.bg,
    border: colors.border || defaults.border || '#E5E4DE',
    heading: colors.heading || defaults.heading || '#141413',
    text: colors.text || defaults.text || '#2C2B28',
    muted: colors.muted || defaults.muted || '#6F6D66',
    accent,
    accentText,
    accentSoft,
    statusBarBg,
    statusBarText,
    priceText: colors.priceText || colors.heading || defaults.priceText || '#141413',
    oldPriceText: colors.oldPriceText || colors.muted || defaults.oldPriceText || '#6F6D66',
    badgeBg: colors.badgeBg || accentSoft,
    badgeText: colors.badgeText || accent,
    buttonSecondaryBg: colors.buttonSecondaryBg || colors.surfaceMuted || defaults.buttonSecondaryBg || '#F1EFEA',
    buttonSecondaryText: colors.buttonSecondaryText || colors.heading || defaults.buttonSecondaryText || '#141413',
    inputBg: colors.inputBg || colors.surfaceMuted || defaults.inputBg || '#F5F4F0',
    inputText: colors.inputText || colors.heading || defaults.inputText || '#141413',
    inputPlaceholder: colors.inputPlaceholder || colors.muted || defaults.inputPlaceholder || '#6F6D66',
    navBg: colors.navBg || surface,
    navText: colors.navText || colors.muted || defaults.navText || '#6F6D66',
    navActiveBg: colors.navActiveBg || accentSoft,
    navActiveText: colors.navActiveText || accent,
    success: colors.success || defaults.success || '#16A34A',
    warning: colors.warning || defaults.warning || '#D97706',
    danger: colors.danger || defaults.danger || '#DC2626',
    radiusPx: config.radiusPx || 14,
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

export function paletteToThemeTokens(palette: StorefrontPalette): Record<string, string> {
  return {
    mode: palette.isDark ? 'dark' : 'light',
    bg: palette.bg,
    background: palette.bg,
    surface: palette.surface,
    surfaceMuted: palette.surfaceMuted,
    border: palette.border,
    heading: palette.heading,
    text: palette.text,
    muted: palette.muted,
    accent: palette.accent,
    accentText: palette.accentText,
    accentSoft: palette.accentSoft,
    statusBarBg: palette.statusBarBg,
    statusBarText: palette.statusBarText,
    price: palette.priceText,
    priceText: palette.priceText,
    oldPrice: palette.oldPriceText,
    oldPriceText: palette.oldPriceText,
    badgeBg: palette.badgeBg,
    badgeText: palette.badgeText,
    buttonSecondaryBg: palette.buttonSecondaryBg,
    buttonSecondaryText: palette.buttonSecondaryText,
    inputBg: palette.inputBg,
    inputText: palette.inputText,
    inputPlaceholder: palette.inputPlaceholder,
    navBg: palette.navBg,
    navText: palette.navText,
    navActiveBg: palette.navActiveBg,
    navActiveText: palette.navActiveText,
    success: palette.success,
    warning: palette.warning,
    danger: palette.danger,
    radius: `${palette.radiusPx}px`,
    headingFont: palette.headingFont,
    bodyFont: palette.bodyFont,
  };
}

export function formatRub(amount: number): string {
  return `${Math.round(amount).toLocaleString('ru-RU')} ₽`;
}

export function getDiscountPercent(price: number, oldPrice?: number): number | null {
  if (!oldPrice || oldPrice <= price) return null;
  const pct = Math.round(((oldPrice - price) / oldPrice) * 100);
  return pct >= 3 ? pct : null;
}

export interface StyleOptionMeta<T extends string = string> {
  id: T;
  label: string;
  hint: string;
}

export type ActiveNavStyleMeta = StyleOptionMeta<ActiveNavStyle>;

export const ACTIVE_NAV_STYLE_OPTIONS: StyleOptionMeta<ActiveNavStyle>[] = [
  { id: 'underline_glow', label: 'Линия со свечением', hint: 'Тонкая акцентная черта снизу (Linear / Vercel)' },
  { id: 'soft_pill', label: 'Мягкая капсула', hint: 'Полупрозрачная подложка с акцентным текстом' },
  { id: 'solid_accent', label: 'Сплошной акцент', hint: 'Яркая акцентная заливка с контрастным текстом' },
  { id: 'floating_dot', label: 'Акцентная точка', hint: 'Чистый текст + аккуратная точка снизу' },
  { id: 'top_rail', label: 'Верхняя рейка', hint: 'Полоска сверху + мягкая подсветка (iOS)' },
  { id: 'outlined_frame', label: 'Контурная рамка', hint: 'Тонкая акцентная рамка с чистым фоном' },
  { id: 'elevated_card', label: 'Приподнятая клавиша', hint: 'Объёмный сегмент на общей подложке (macOS)' },
  { id: 'gradient_badge', label: 'Мягкий градиент', hint: 'Двухтоновый акцентный градиент с тенью' },
  { id: 'left_accent_bar', label: 'Боковой маркер', hint: 'Вертикальный штрих слева + лёгкая подсветка' },
  { id: 'bold_minimal', label: 'Чистый минимализм', hint: 'Контрастный текст и строгий акцент без плашек' },
  { id: 'glass_capsule', label: 'Стеклянная капсула', hint: 'Матовое стекло с тонким акцентным ободком' },
  { id: 'double_underline', label: 'Двойная линия', hint: 'Двойной графичный акцентный штрих снизу' },
  { id: 'bracket_focus', label: 'Скобки фокуса', hint: 'Акцентные боковые бордеры в стиле редактора' },
  { id: 'soft_glow_halo', label: 'Мягкий ореол', hint: 'Рассеянное акцентное свечение вокруг пункта' },
  { id: 'bottom_pill_bar', label: 'Нижняя пилюля', hint: 'Скруглённый акцентный штрих-пилюля внизу' },
  { id: 'invert_contrast', label: 'Контрастная инверсия', hint: 'Строгая тёмная/светлая инверсия активного раздела' },
];

export const PRODUCT_CARD_STYLE_OPTIONS: StyleOptionMeta<ProductCardVariant>[] = [
  { id: 'editorial_classic', label: 'Классическая витрина', hint: 'Фото 4:3, описание, вес и акцентная кнопка' },
  { id: 'boutique_overlay', label: 'Бутик-карточка', hint: 'Фото-акцент с мягким градиентом и выделенной ценой' },
  { id: 'compact_delivery', label: 'Быстрая доставка', hint: 'Компактная плотная карточка для молниеносного выбора' },
  { id: 'square_showcase', label: 'Квадратная 1:1', hint: 'Стильная квадратная витрина с бейджем и плюсом' },
  { id: 'glass_float', label: 'Стеклянная карточка', hint: 'Полупрозрачная подложка, тонкий контур и глубина' },
  { id: 'minimal_gallery', label: 'Галерейный минимал', hint: 'Без лишних рамок, фокус на фото и чистой типографике' },
  { id: 'split_horizontal', label: 'Горизонтальный сплит', hint: 'Фото слева, состав и кнопка добавления справа' },
  { id: 'price_pill_hero', label: 'Цена на фото', hint: 'Плавающая ценовая капсула прямо на фотографии блюда' },
  { id: 'neon_accent_border', label: 'Контурный акцент', hint: 'Акцентная тонкая рамка и выразительная кнопка' },
  { id: 'soft_elevated', label: 'Мягкий объём', hint: 'Глубокая мягкая тень и фото со внутренним отступом' },
  { id: 'chef_magazine', label: 'Журнальная подача', hint: 'Крупный заголовок, тонкий разделитель и бейдж КБЖУ' },
  { id: 'badge_ribbon', label: 'Акцентная лента', hint: 'Фирменная полоса сверху и яркий маркер выгоды' },
  { id: 'darkroom_cinema', label: 'Кино-постер 4:5', hint: 'Высокое фото с тёмным градиентом и контентом поверх' },
  { id: 'bento_micro', label: 'Бенто-модуль', hint: 'Модульная карточка с контрастным чипом веса и плюсом' },
  { id: 'underline_clean', label: 'Чистая линия', hint: 'Прозрачный фон и строгая нижняя разделительная черта' },
  { id: 'duo_tone_footer', label: 'Двухцветный футер', hint: 'Отдельная тонированная нижняя панель с ценой и CTA' },
];

export const CATEGORY_CARD_STYLE_OPTIONS: StyleOptionMeta<CategoryCardVariant>[] = [
  { id: 'photo_overlay', label: 'Фото-плитки', hint: 'Яркое фото категории с названием на нижнем градиенте' },
  { id: 'clean_caption', label: 'Чистая карточка', hint: 'Фото сверху и аккуратная подпись на поверхности снизу' },
  { id: 'compact_chip', label: 'Компактные плашки', hint: 'Миниатюрное фото слева и лаконичная подпись' },
  { id: 'square_tile', label: 'Квадратные плитки 1:1', hint: 'Ровные квадратные карточки для современного каталога' },
  { id: 'circle_avatar', label: 'Круглые аватары', hint: 'Круглое фото в акцентной оправе и подпись по центру' },
  { id: 'glass_caption', label: 'Стеклянная подпись', hint: 'Фото и матовая стеклянная плашка с названием' },
  { id: 'polaroid_frame', label: 'Полароид-рамка', hint: 'Выраженная рамка с фото и широкой нижней подписью' },
  { id: 'horizontal_banner', label: 'Горизонтальный баннер', hint: 'Название и счётчик слева, аккуратное фото справа' },
  { id: 'accent_border_tile', label: 'Контурный акцент', hint: 'Тонкая акцентная рамка и бейдж количества позиций' },
  { id: 'minimal_text_badge', label: 'Минимал со стрелкой', hint: 'Чистая карточка с превью, названием и стрелкой' },
  { id: 'editorial_tall', label: 'Высокий постер 3:4', hint: 'Крупная журнальная вертикальная карточка категории' },
  { id: 'floating_pill', label: 'Парящая капсула', hint: 'Скруглённая капсула с круглым превью и мягкой тенью' },
  { id: 'duotone_strip', label: 'Двухцветная лента', hint: 'Акцентная боковая полоса, фото и крупное название' },
  { id: 'soft_inset', label: 'Утопленное фото', hint: 'Мягкая подложка с внутренним отступом вокруг фото' },
  { id: 'center_spotlight', label: 'Центральный фокус', hint: 'Затемнённое фото с крупным названием по центру' },
  { id: 'bento_count', label: 'Бенто со счётчиком', hint: 'Модульная плитка с отдельным счётчиком блюд' },
];

export const PROMOS_PAGE_STYLE_OPTIONS: StyleOptionMeta<PromosPageVariant>[] = [
  { id: 'promo_grid_2col', label: 'Сетка 2 колонки', hint: 'Современные карточки с копированием и 1-клик применением' },
  { id: 'editorial_banners', label: 'Крупные баннеры', hint: 'Широкие акцентные баннеры для флагманских предложений' },
  { id: 'ticket_coupons', label: 'Купоны-билеты', hint: 'Стиль купонов с пунктирным отрывом и кодом промокода' },
  { id: 'glass_cards', label: 'Стеклянные карточки', hint: 'Полупрозрачные карточки с мягким свечением' },
  { id: 'gradient_hero', label: 'Градиентные постеры', hint: 'Насыщенный двухтоновый акцентный градиент' },
  { id: 'minimal_rows', label: 'Строгий список', hint: 'Компактные горизонтальные строки с быстрым действием' },
  { id: 'accent_sidebar', label: 'Боковая полоса', hint: 'Толстая акцентная линия слева и чёткая иерархия' },
  { id: 'boarding_pass', label: 'Посадочный талон', hint: 'Билетная вёрстка с зоной перфорации и бейджем' },
  { id: 'floating_badge', label: 'Парящий бейдж', hint: 'Крупная акцентная плашка скидки в верхнем углу' },
  { id: 'outlined_luxury', label: 'Люкс-контур', hint: 'Благородная тонкая акцентная рамка и чистый воздух' },
  { id: 'split_showcase', label: 'Сплит-витрина', hint: 'Акцентная левая колонка выгоды + правая с условиями' },
  { id: 'bento_mosaic', label: 'Бенто-мозаика (3 кол.)', hint: 'Компактная трёхколоночная модульная сетка акций' },
  { id: 'ribbon_corner', label: 'Угловая лента', hint: 'Диагональный акцентный маркер и выразительная кнопка' },
  { id: 'soft_card_elevated', label: 'Мягкий объём', hint: 'Глубокая мягкая тень и скруглённый чип промокода' },
  { id: 'dark_contrast', label: 'Контрастный блок', hint: 'Инвертированный контрастный фон для максимума внимания' },
  { id: 'clean_divider', label: 'Чистые разделители', hint: 'Без лишних рамок — фокус на предложении и кнопке' },
];

export const BRAND_NAME_STYLE_OPTIONS: StyleOptionMeta<BrandNameStyle>[] = [
  { id: 'clean_bold', label: 'Классический жирный', hint: 'Чёткое чистое название бренда без лишних деталей' },
  { id: 'editorial_serif', label: 'Журнальная антиква', hint: 'Благородный шрифт с засечками и лёгким трекингом' },
  { id: 'uppercase_tracked', label: 'Капитель с разрядкой', hint: 'Прописные буквы с широким межбуквенным интервалом' },
  { id: 'accent_gradient', label: 'Акцентный градиент', hint: 'Плавный цветовой градиент на основе акцента темы' },
  { id: 'pill_badge', label: 'Мягкая капсула', hint: 'Название в аккуратной полупрозрачной акцентной плашке' },
  { id: 'solid_stamp', label: 'Контрастный штамп', hint: 'Сплошная акцентная подложка с контрастным текстом' },
  { id: 'outlined_box', label: 'Контурная рамка', hint: 'Строгая тонкая рамка с акцентным контуром' },
  { id: 'dot_accent', label: 'Акцентная точка', hint: 'Крупное название и фирменная цветная точка справа' },
  { id: 'vertical_bar', label: 'Вертикальный штрих', hint: 'Цветная вертикальная черта слева + компактный слоган' },
  { id: 'underline_mark', label: 'Подчёркивание бренда', hint: 'Стильная акцентная линия под названием компании' },
  { id: 'monogram_lockup', label: 'Монограмма + текст', hint: 'Фирменная иконка-инициал слева от названия' },
  { id: 'split_two_tone', label: 'Двухцветное имя', hint: 'Первая часть базовым цветом, вторая — акцентным' },
  { id: 'luxury_spaced', label: 'Премиум-бутик', hint: 'Изящное лёгкое начертание и тонкий подзаголовок' },
  { id: 'bracket_emblem', label: 'Дизайнерские скобки', hint: 'Акцентные квадратные скобки вокруг названия' },
  { id: 'glass_tag', label: 'Стеклянный бейдж', hint: 'Матовая стеклянная плашка с мягкой тенью' },
  { id: 'neon_signature', label: 'Светящаяся подпись', hint: 'Выразительное название с мягким акцентным свечением' },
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
const VALID_PRODUCT_CARDS = new Set<ProductCardVariant>(PRODUCT_CARD_STYLE_OPTIONS.map((o) => o.id));
const VALID_CATEGORY_CARDS = new Set<CategoryCardVariant>(CATEGORY_CARD_STYLE_OPTIONS.map((o) => o.id));
const VALID_PROMOS = new Set<PromosPageVariant>(PROMOS_PAGE_STYLE_OPTIONS.map((o) => o.id));
const VALID_NAV_STYLES = new Set<ActiveNavStyle>(ACTIVE_NAV_STYLE_OPTIONS.map((o) => o.id));
const VALID_BRAND_STYLES = new Set<BrandNameStyle>(BRAND_NAME_STYLE_OPTIONS.map((o) => o.id));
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
  const brandNameStyle = (
    VALID_BRAND_STYLES.has(meta.brandNameStyle as BrandNameStyle)
      ? meta.brandNameStyle
      : 'clean_bold'
  ) as BrandNameStyle;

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
    brandNameStyle,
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
