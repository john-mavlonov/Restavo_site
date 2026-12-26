import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Switch } from '@mantine/core';
import { apiRequest } from '../../api/client';
import { DesignStudioBar } from '../common/DesignStudioBar';
import { IconsManagerView } from './IconsManagerView';
import { useIconSystem } from '../../context/IconContext';
import { ICON_LIBRARIES } from '../../icons/libraryRegistry';
import type { IconBundleResponse, IconLibraryId, IconStyleId, IconSystemConfig } from '../../types/icons';
import { AppIcon } from '../icons/AppIcon';
import {
  CheckCircleIcon,
  CloseMarkIcon,
  CrownStarIcon,
  DocumentTextIcon,
  DownloadMinimalisticIcon,
  MoonIcon,
  PlusMarkIcon,
  RestartIcon,
  ShieldCheckIcon,
  Sun2Icon,
  TrashBinTrashIcon,
  Tuning2Icon,
  UploadMinimalisticIcon,
} from '../icons/SolarIcons';
import { usePlatform } from '../../context/PlatformContext';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import type {
  ActiveNavStyle,
  BrandNameStyle,
  CategoryCardVariant,
  HomepageSectionId,
  PreorderSlotOption,
  ProductCardVariant,
  PromosPageConfig,
  PromosPageVariant,
  SavedStorefrontTheme,
  StorefrontConfig,
  StorefrontThemeColorSet,
} from '../../types/domain';
import { DEFAULT_PROMOS_PAGE_CONFIG, DEFAULT_STOREFRONT_THEME_SETTINGS } from '../../data/seedData';
import { contrastRatio, getAccessibleOnAccent } from '../../utils/themeEngine';
import {
  ACTIVE_NAV_STYLE_OPTIONS,
  BRAND_NAME_STYLE_OPTIONS,
  CATEGORY_CARD_STYLE_OPTIONS,
  PRODUCT_CARD_STYLE_OPTIONS,
  PROMOS_PAGE_STYLE_OPTIONS,
  getEffectiveThemeSettings,
  getMergedSavedThemes,
  parseThemeFromMarkdown,
  resolveStorefrontPalette,
  serializeThemeToMarkdown,
} from '../storefront/storefrontTheme';
import {
  getDesktopNavItemPresentation,
  getMobileNavItemPresentation,
} from '../storefront/activeNavStyles';
import { BrandNameLockup } from '../storefront/BrandNameLockup';
import { CategoryCardItem } from '../storefront/CategoryCardItem';
import { ProductCard } from '../storefront/ProductCard';
import { PromoCardItem, getPromoGridClass } from '../storefront/PromoCardItem';
import { IosWheelTimePicker } from '../storefront/IosWheelTimePicker';
import { ImageUploadField, isSafeImageSrc } from '../common/ImageUploadField';
import { ThemedSelect } from '../ui/ThemedSelect';

const PREVIEW_WHEEL_SLOTS: PreorderSlotOption[] = [
  { value: 'today_1400', dayKey: 'today', dayLabel: 'Сегодня', timeLabel: '14:00–14:30' },
  { value: 'today_1430', dayKey: 'today', dayLabel: 'Сегодня', timeLabel: '14:30–15:00' },
  { value: 'today_1500', dayKey: 'today', dayLabel: 'Сегодня', timeLabel: '15:00–15:30' },
  { value: 'today_1530', dayKey: 'today', dayLabel: 'Сегодня', timeLabel: '15:30–16:00' },
  { value: 'today_1600', dayKey: 'today', dayLabel: 'Сегодня', timeLabel: '16:00–16:30' },
  { value: 'tomorrow_1100', dayKey: 'tomorrow', dayLabel: 'Завтра', timeLabel: '11:00–11:30' },
  { value: 'tomorrow_1130', dayKey: 'tomorrow', dayLabel: 'Завтра', timeLabel: '11:30–12:00' },
  { value: 'tomorrow_1200', dayKey: 'tomorrow', dayLabel: 'Завтра', timeLabel: '12:00–12:30' },
];

const SECTION_LABELS: Record<HomepageSectionId, string> = {
  banners: 'Главный баннер и акции',
  categories: 'Сетка категорий меню',
  hits: 'Хиты и популярные блюда',
  promos: 'Акции и спецпредложения',
  combos: 'Комбо-наборы и сеты',
  about: 'О бренде и качестве',
  zones: 'Зоны и условия доставки',
  reviews: 'Отзывы гостей',
};

const FONT_FAMILIES: Record<StorefrontConfig['fontPair'], { heading: string; body: string; label: string }> = {
  onest: { heading: '"Onest", sans-serif', body: '"Onest", sans-serif', label: 'Onest (Современный)' },
  manrope: { heading: '"Manrope", sans-serif', body: '"Manrope", sans-serif', label: 'Manrope (Геометричный)' },
  cormorant_manrope: {
    heading: '"Cormorant Garamond", Georgia, serif',
    body: '"Manrope", sans-serif',
    label: 'Cormorant + Manrope (Гастро)',
  },
  plus_jakarta: {
    heading: '"Plus Jakarta Sans", sans-serif',
    body: '"Plus Jakarta Sans", sans-serif',
    label: 'Plus Jakarta Sans (Динамичный)',
  },
};

type ColorGroupId = 'surfaces' | 'typography' | 'actions' | 'nav_inputs' | 'statuses';

const COLOR_GROUPS: {
  id: ColorGroupId;
  label: string;
  fields: { key: keyof StorefrontThemeColorSet; label: string }[];
}[] = [
  {
    id: 'surfaces',
    label: 'Поверхности',
    fields: [
      { key: 'bg', label: 'Фон сайта' },
      { key: 'surface', label: 'Карточки / Корзина' },
      { key: 'surfaceMuted', label: 'Подложки и секции' },
      { key: 'border', label: 'Границы и линии' },
      { key: 'statusBarBg', label: 'Верхняя полоса (фон)' },
      { key: 'statusBarText', label: 'Верхняя полоса (текст)' },
    ],
  },
  {
    id: 'typography',
    label: 'Тексты и цены',
    fields: [
      { key: 'heading', label: 'Заголовки' },
      { key: 'text', label: 'Основной текст' },
      { key: 'muted', label: 'Вторичный текст' },
      { key: 'priceText', label: 'Цена товара' },
      { key: 'oldPriceText', label: 'Старая цена' },
    ],
  },
  {
    id: 'actions',
    label: 'Кнопки и акценты',
    fields: [
      { key: 'accent', label: 'Главный акцент' },
      { key: 'accentText', label: 'Текст на акценте' },
      { key: 'buttonSecondaryBg', label: 'Вторичная кнопка (фон)' },
      { key: 'buttonSecondaryText', label: 'Вторичная кнопка (текст)' },
      { key: 'badgeBg', label: 'Бейдж / чип (фон)' },
      { key: 'badgeText', label: 'Бейдж / чип (текст)' },
    ],
  },
  {
    id: 'nav_inputs',
    label: 'Навигация и поля',
    fields: [
      { key: 'navBg', label: 'Фон навигации' },
      { key: 'navText', label: 'Текст разделов' },
      { key: 'navActiveBg', label: 'Активный раздел (фон)' },
      { key: 'navActiveText', label: 'Активный раздел (текст)' },
      { key: 'inputBg', label: 'Поля ввода (фон)' },
      { key: 'inputText', label: 'Поля ввода (текст)' },
      { key: 'inputPlaceholder', label: 'Подсказка (placeholder)' },
    ],
  },
  {
    id: 'statuses',
    label: 'Статусы',
    fields: [
      { key: 'success', label: 'Успех / В наличии' },
      { key: 'warning', label: 'Внимание / Предзаказ' },
      { key: 'danger', label: 'Ошибка / Вне зоны' },
    ],
  },
];

export function StorefrontDesignView() {
  const {
    effectiveRole,
    storefrontConfig: liveStorefrontConfig,
    syncStorefrontConfigLocal,
    notifySuccess,
    notifyInfo,
  } = usePlatform();

  const isSuperAdmin = effectiveRole === 'SUPER_ADMIN';

  const { config: iconConfig, applyBundle } = useIconSystem();
  const [studioSection, setStudioSection] = useState<'themes_brand' | 'icons'>('themes_brand');
  const [draftConfig, setDraftConfig] = useState<StorefrontConfig>(liveStorefrontConfig);
  const draftLoadedRef = useRef(false);
  const previewIframeRef = useRef<HTMLIFrameElement | null>(null);

  // All controls in Design Studio edit ONLY draftConfig; nothing goes Live until "Опубликовать в Live"
  const storefrontConfig = draftConfig;
  const setStorefrontConfig = setDraftConfig;

  const [savedDraftSnapshot, setSavedDraftSnapshot] = useState<string>(() =>
    JSON.stringify(liveStorefrontConfig),
  );

  const hasLocalDraftChanges = useMemo(
    () => JSON.stringify(draftConfig) !== JSON.stringify(liveStorefrontConfig),
    [draftConfig, liveStorefrontConfig],
  );

  const hasUnsavedSessionEdits = useMemo(
    () => JSON.stringify(draftConfig) !== savedDraftSnapshot,
    [draftConfig, savedDraftSnapshot],
  );

  const handleLoadedStudio = useCallback((serverDraft: StorefrontConfig | null) => {
    if (draftLoadedRef.current) return;
    draftLoadedRef.current = true;
    if (serverDraft && serverDraft.brandName) {
      setDraftConfig((prev) => {
        const merged = { ...prev, ...serverDraft };
        setSavedDraftSnapshot(JSON.stringify(merged));
        return merged;
      });
    } else {
      setSavedDraftSnapshot(JSON.stringify(liveStorefrontConfig));
    }
  }, [liveStorefrontConfig]);

  const [tab, setTab] = usePersistedTab<'brand' | 'sections' | 'sa_themes'>({
    storageKey: 'storefront_design_tab',
    queryParam: 'tab',
    defaultValue: 'brand',
    allowedValues: ['brand', 'sections', 'sa_themes'],
  });
  useUnsavedChanges('storefront_design_draft', hasUnsavedSessionEdits, 'Несохранённые правки дизайна витрины');
  const [saColorEditMode, setSaColorEditMode] = useState<'light' | 'dark'>('light');
  const [colorGroup, setColorGroup] = useState<ColorGroupId>('surfaces');
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'phone'>('desktop');
  const [previewMode, setPreviewMode] = useState<'light' | 'dark'>('light');
  const [previewPage, setPreviewPage] = useState<'home' | 'catalog' | 'promos' | 'cart' | 'profile'>('home');
  const [previewTiming, setPreviewTiming] = useState<'asap' | 'preorder'>('asap');
  const [previewSlot, setPreviewSlot] = useState<string>('today_1430');
  const [recommendedIconPrompt, setRecommendedIconPrompt] = useState<{
    themeName: string;
    library: IconLibraryId;
    style: IconStyleId;
  } | null>(null);
  const [applyingRecIcon, setApplyingRecIcon] = useState(false);

  // Saved Themes Library + Markdown I/O state
  const [newThemeName, setNewThemeName] = useState('');
  const [renamingThemeId, setRenamingThemeId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [mdImportOpen, setMdImportOpen] = useState(false);
  const [mdImportText, setMdImportText] = useState('');
  const [mdImportError, setMdImportError] = useState<string | null>(null);
  const mdFileInputRef = useRef<HTMLInputElement | null>(null);

  const themeSettings = useMemo(
    () => getEffectiveThemeSettings(storefrontConfig),
    [storefrontConfig],
  );
  const promosConfig: PromosPageConfig = useMemo(
    () => ({
      ...DEFAULT_PROMOS_PAGE_CONFIG,
      ...(storefrontConfig.promosPageConfig ?? {}),
    }),
    [storefrontConfig.promosPageConfig],
  );
  const productVariant: ProductCardVariant = storefrontConfig.productCardVariant ?? 'editorial_classic';
  const categoryVariant: CategoryCardVariant = storefrontConfig.categoryCardVariant ?? 'photo_overlay';
  const activeNavStyle: ActiveNavStyle = storefrontConfig.activeNavStyle ?? 'underline_glow';
  const brandNameStyle: BrandNameStyle = storefrontConfig.brandNameStyle ?? 'clean_bold';
  const showDesktopFooter = storefrontConfig.showDesktopFooter !== false;
  const wheelPickerSoundEnabled = storefrontConfig.wheelPickerSoundEnabled !== false;

  const mergedThemes = useMemo(
    () => getMergedSavedThemes(storefrontConfig),
    [storefrontConfig],
  );

  const buildCurrentThemeSnapshot = (name: string, id?: string): SavedStorefrontTheme => ({
    id: id || `theme-custom-${Date.now().toString(36)}`,
    name: name.trim() || 'Моя тема',
    description: 'Сохранено в конструкторе тем RESTAVO',
    builtIn: false,
    fontPair: storefrontConfig.fontPair,
    radiusPx: storefrontConfig.radiusPx,
    productCardVariant: productVariant,
    categoryCardVariant: categoryVariant,
    promosPageVariant: promosConfig.variant,
    activeNavStyle,
    showDesktopFooter,
    themeSettings: {
      ...themeSettings,
      lightColors: { ...themeSettings.lightColors },
      darkColors: { ...themeSettings.darkColors },
    },
    updatedAt: new Date().toISOString(),
  });

  const applySavedTheme = (theme: SavedStorefrontTheme) => {
    if (!isSuperAdmin) return;
    setStorefrontConfig((prev) => ({
      ...prev,
      activeThemeId: theme.id,
      fontPair: theme.fontPair,
      radiusPx: theme.radiusPx,
      primaryColor: theme.themeSettings.lightColors.accent,
      secondaryColor: theme.themeSettings.darkColors.accent,
      productCardVariant: theme.productCardVariant,
      categoryCardVariant: theme.categoryCardVariant,
      activeNavStyle: theme.activeNavStyle,
      showDesktopFooter: theme.showDesktopFooter !== false,
      promosPageConfig: {
        ...DEFAULT_PROMOS_PAGE_CONFIG,
        ...(prev.promosPageConfig ?? {}),
        variant: theme.promosPageVariant,
      },
      themeSettings: {
        ...theme.themeSettings,
        lightColors: { ...DEFAULT_STOREFRONT_THEME_SETTINGS.lightColors, ...theme.themeSettings.lightColors },
        darkColors: { ...DEFAULT_STOREFRONT_THEME_SETTINGS.darkColors, ...theme.themeSettings.darkColors },
      },
    }));
    setPreviewMode(theme.themeSettings.defaultMode);
    if (
      theme.recommendedIconLibrary &&
      theme.recommendedIconLibrary in ICON_LIBRARIES
    ) {
      const recLib = theme.recommendedIconLibrary as IconLibraryId;
      const recStyle = (theme.recommendedIconStyle ?? ICON_LIBRARIES[recLib].defaultStyle) as IconStyleId;
      if (iconConfig.global.library !== recLib || iconConfig.global.style !== recStyle) {
        setRecommendedIconPrompt({ themeName: theme.name, library: recLib, style: recStyle });
      } else {
        setRecommendedIconPrompt(null);
      }
    } else {
      setRecommendedIconPrompt(null);
    }
    notifySuccess(`Тема «${theme.name}» применена`, 'Обновлены палитры, карточки и стиль навигации');
  };

  const applyRecommendedIcons = async () => {
    if (!recommendedIconPrompt) return;
    setApplyingRecIcon(true);
    try {
      const nextCfg: IconSystemConfig = {
        ...iconConfig,
        global: {
          ...iconConfig.global,
          library: recommendedIconPrompt.library,
          style: recommendedIconPrompt.style,
        },
      };
      const res = await apiRequest<{ bundle: IconBundleResponse }>('/api/admin/icons/publish', {
        method: 'POST',
        body: JSON.stringify({
          config: nextCfg,
          note: `Рекомендованный стиль иконок для темы «${recommendedIconPrompt.themeName}»`,
        }),
      });
      applyBundle(res.bundle);
      setRecommendedIconPrompt(null);
      notifySuccess(
        'Иконки синхронизированы с темой',
        `${ICON_LIBRARIES[recommendedIconPrompt.library].name} · ${recommendedIconPrompt.style}`,
      );
    } catch (err) {
      notifyInfo('Не удалось обновить стиль иконок', err instanceof Error ? err.message : undefined);
    } finally {
      setApplyingRecIcon(false);
    }
  };

  const handleSaveCurrentTheme = () => {
    if (!isSuperAdmin) return;
    const cleanName = newThemeName.trim();
    if (!cleanName) {
      notifyInfo('Введите название темы перед сохранением');
      return;
    }
    const created = buildCurrentThemeSnapshot(cleanName);
    setStorefrontConfig((prev) => ({
      ...prev,
      activeThemeId: created.id,
      savedThemes: [...(prev.savedThemes ?? []), created],
    }));
    setNewThemeName('');
    notifySuccess(`Тема «${cleanName}» сохранена в библиотеку`);
  };

  const handleRenameCustomTheme = (themeId: string) => {
    const clean = renameDraft.trim();
    if (!clean) {
      setRenamingThemeId(null);
      return;
    }
    setStorefrontConfig((prev) => ({
      ...prev,
      savedThemes: (prev.savedThemes ?? []).map((t) =>
        t.id === themeId ? { ...t, name: clean, updatedAt: new Date().toISOString() } : t,
      ),
    }));
    setRenamingThemeId(null);
    notifySuccess('Название темы обновлено');
  };

  const handleDeleteCustomTheme = (themeId: string) => {
    setStorefrontConfig((prev) => ({
      ...prev,
      activeThemeId: prev.activeThemeId === themeId ? undefined : prev.activeThemeId,
      savedThemes: (prev.savedThemes ?? []).filter((t) => t.id !== themeId),
    }));
    notifyInfo('Пользовательская тема удалена');
  };

  const handleExportMarkdown = (theme?: SavedStorefrontTheme) => {
    const target =
      theme ??
      buildCurrentThemeSnapshot(
        mergedThemes.find((t) => t.id === storefrontConfig.activeThemeId)?.name ||
          `${storefrontConfig.brandName} Theme`,
        storefrontConfig.activeThemeId,
      );
    const md = serializeThemeToMarkdown(target);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug = target.name
      .toLowerCase()
      .replace(/[^a-z0-9а-яё]+/gi, '-')
      .replace(/^-+|-+$/g, '') || 'storefront-theme';
    a.href = url;
    a.download = `${slug}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    notifySuccess('Markdown-тема экспортирована', `Файл ${slug}.md скачан`);
  };

  const handleImportMarkdownContent = (rawText: string) => {
    setMdImportError(null);
    const parsed = parseThemeFromMarkdown(rawText);
    if (!parsed.ok) {
      setMdImportError(parsed.error);
      notifyInfo('Ошибка импорта .md темы', parsed.error);
      return;
    }
    const imported = parsed.theme;
    setStorefrontConfig((prev) => ({
      ...prev,
      activeThemeId: imported.id,
      fontPair: imported.fontPair,
      radiusPx: imported.radiusPx,
      primaryColor: imported.themeSettings.lightColors.accent,
      secondaryColor: imported.themeSettings.darkColors.accent,
      productCardVariant: imported.productCardVariant,
      categoryCardVariant: imported.categoryCardVariant,
      activeNavStyle: imported.activeNavStyle,
      showDesktopFooter: imported.showDesktopFooter !== false,
      promosPageConfig: {
        ...DEFAULT_PROMOS_PAGE_CONFIG,
        ...(prev.promosPageConfig ?? {}),
        variant: imported.promosPageVariant,
      },
      themeSettings: imported.themeSettings,
      savedThemes: [...(prev.savedThemes ?? []), imported],
    }));
    setPreviewMode(imported.themeSettings.defaultMode);
    setMdImportText('');
    setMdImportOpen(false);
    notifySuccess(`Тема «${imported.name}» импортирована`, 'Сохранена в библиотеку и сразу применена');
  };

  const handleMdFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      handleImportMarkdownContent(text);
    } catch {
      setMdImportError('Не удалось прочитать файл .md');
    } finally {
      e.target.value = '';
    }
  };

  const updateThemeSettings = (patch: Partial<typeof themeSettings>) => {
    if (!isSuperAdmin) return;
    setStorefrontConfig((prev) => {
      const cur = getEffectiveThemeSettings(prev);
      const next = { ...cur, ...patch };
      if (!next.lightEnabled && !next.darkEnabled) {
        notifyInfo('Должна остаться хотя бы одна активная тема витрины');
        return prev;
      }
      if (!next.lightEnabled) next.defaultMode = 'dark';
      if (!next.darkEnabled) next.defaultMode = 'light';
      return {
        ...prev,
        themeSettings: next,
      };
    });
  };

  const updateColorToken = (mode: 'light' | 'dark', key: keyof StorefrontThemeColorSet, value: string) => {
    if (!isSuperAdmin) return;
    setStorefrontConfig((prev) => {
      const cur = getEffectiveThemeSettings(prev);
      if (mode === 'light') {
        return {
          ...prev,
          primaryColor: key === 'accent' ? value : prev.primaryColor,
          themeSettings: {
            ...cur,
            lightColors: { ...cur.lightColors, [key]: value },
          },
        };
      }
      return {
        ...prev,
        themeSettings: {
          ...cur,
          darkColors: { ...cur.darkColors, [key]: value },
        },
      };
    });
  };

  const resetPaletteColors = (mode: 'light' | 'dark') => {
    if (!isSuperAdmin) return;
    setStorefrontConfig((prev) => {
      const cur = getEffectiveThemeSettings(prev);
      return {
        ...prev,
        themeSettings: {
          ...cur,
          ...(mode === 'light'
            ? { lightColors: { ...DEFAULT_STOREFRONT_THEME_SETTINGS.lightColors } }
            : { darkColors: { ...DEFAULT_STOREFRONT_THEME_SETTINGS.darkColors } }),
        },
      };
    });
    notifySuccess(mode === 'light' ? 'Светлая палитра сброшена' : 'Тёмная палитра сброшена');
  };

  const updatePromosConfig = (patch: Partial<PromosPageConfig>) => {
    if (!isSuperAdmin) return;
    setStorefrontConfig((prev) => ({
      ...prev,
      promosPageConfig: {
        ...DEFAULT_PROMOS_PAGE_CONFIG,
        ...(prev.promosPageConfig ?? {}),
        ...patch,
      },
    }));
  };

  const moveSection = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= storefrontConfig.sectionOrder.length) return;
    const copy = [...storefrontConfig.sectionOrder];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    setStorefrontConfig((prev) => ({ ...prev, sectionOrder: copy }));
  };

  const toggleSectionHidden = (id: HomepageSectionId) => {
    setStorefrontConfig((prev) => ({
      ...prev,
      hiddenSections: prev.hiddenSections.includes(id)
        ? prev.hiddenSections.filter((s) => s !== id)
        : [...prev.hiddenSections, id],
    }));
  };

  const effectivePreviewDark =
    previewMode === 'dark' && themeSettings.darkEnabled
      ? true
      : previewMode === 'light' && themeSettings.lightEnabled
        ? false
        : themeSettings.defaultMode === 'dark';

  const pushDraftToPreviewIframe = useCallback(() => {
    const win = previewIframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(
        {
          type: 'restavo:design-draft-preview',
          payload: {
            storefrontConfig: draftConfig,
            darkMode: effectivePreviewDark,
            page: previewPage,
          },
        },
        window.location.origin,
      );
    } catch {
      // ignore cross-frame errors
    }
  }, [draftConfig, effectivePreviewDark, previewPage]);

  useEffect(() => {
    pushDraftToPreviewIframe();
  }, [pushDraftToPreviewIframe]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      if (e.data?.type === 'restavo:design-preview-ready') {
        pushDraftToPreviewIframe();
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [pushDraftToPreviewIframe]);

  const pvPalette = useMemo(
    () => resolveStorefrontPalette(storefrontConfig, effectivePreviewDark),
    [storefrontConfig, effectivePreviewDark],
  );

  const pvFont = FONT_FAMILIES[storefrontConfig.fontPair];
  const activeEditColors =
    saColorEditMode === 'dark' ? themeSettings.darkColors : themeSettings.lightColors;
  const headingContrast = contrastRatio(activeEditColors.heading, activeEditColors.surface);
  const accentContrast = contrastRatio(
    activeEditColors.accentText || getAccessibleOnAccent(activeEditColors.accent),
    activeEditColors.accent,
  );
  const primaryContrast = contrastRatio(
    getAccessibleOnAccent(storefrontConfig.primaryColor),
    storefrontConfig.primaryColor,
  );

  const visibleSections = storefrontConfig.sectionOrder.filter(
    (s) => !storefrontConfig.hiddenSections.includes(s),
  );

  const activeColorGroup = COLOR_GROUPS.find((g) => g.id === colorGroup) ?? COLOR_GROUPS[0];

  const tabItems = isSuperAdmin
    ? ([
        { id: 'brand', label: 'Бренд' },
        { id: 'sections', label: 'Главная' },
        { id: 'sa_themes', label: 'Темы SA' },
      ] as const)
    : ([
        { id: 'brand', label: 'Бренд и цвета' },
        { id: 'sections', label: 'Секции главной' },
      ] as const);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Дизайн сайта и Design Studio
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Единый черновик Draft → атомарная публикация в Live: темы, стили карточек, навигация, иконки и бренд
          </p>
        </div>

        {/* Top-level Site Design Tabs */}
        <div
          className="inline-flex flex-wrap items-center gap-1 rounded-xl p-1"
          style={{
            backgroundColor: 'var(--restavo-section)',
            border: '1px solid var(--restavo-border)',
          }}
        >
          {(
            [
              { id: 'themes_brand', label: 'Темы и бренд' },
              { id: 'icons', label: 'Иконки' },
            ] as const
          ).map((sec) => (
            <button
              key={sec.id}
              type="button"
              onClick={() => setStudioSection(sec.id)}
              className="rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors"
              style={{
                backgroundColor:
                  studioSection === sec.id ? 'var(--restavo-surface)' : 'transparent',
                color:
                  studioSection === sec.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
              }}
            >
              {sec.label}
            </button>
          ))}
        </div>
      </div>

      {studioSection !== 'icons' && (
        <DesignStudioBar
          currentConfig={draftConfig}
          hasLocalChanges={hasLocalDraftChanges}
          onLoadedStudio={handleLoadedStudio}
          onDraftSaved={(saved) => {
            setSavedDraftSnapshot(JSON.stringify(saved));
          }}
          onRestoreDraft={(draft) => {
            setDraftConfig(draft);
            setSavedDraftSnapshot(JSON.stringify(draft));
          }}
          onPublished={(published) => {
            setDraftConfig(published);
            setSavedDraftSnapshot(JSON.stringify(published));
            syncStorefrontConfigLocal(published);
          }}
          notifySuccess={notifySuccess}
          notifyInfo={notifyInfo}
        />
      )}

      {studioSection === 'icons' && <IconsManagerView />}

      {/* 2-Column Visual Studio (Themes & Brand) */}
      {studioSection === 'themes_brand' && (
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12 items-start">
        {/* Left: Settings Tabs */}
        <section className="restavo-surface xl:col-span-5 p-5 space-y-5">
          <div
            className={`grid gap-1 rounded-xl p-1 ${isSuperAdmin ? 'grid-cols-3' : 'grid-cols-2'}`}
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
            }}
          >
            {tabItems.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className="inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
                style={{
                  backgroundColor: tab === t.id ? 'var(--restavo-surface)' : 'transparent',
                  color: tab === t.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                }}
              >
                {t.id === 'sa_themes' && (
                  <CrownStarIcon size={13} style={{ color: 'var(--restavo-accent)' }} />
                )}
                <span>{t.label}</span>
              </button>
            ))}
          </div>

          {tab === 'brand' && (
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="sf-brand"
                  className="mb-1 block text-xs font-medium"
                  style={{ color: 'var(--restavo-muted)' }}
                >
                  Название на витрине
                </label>
                <input
                  id="sf-brand"
                  type="text"
                  value={storefrontConfig.brandName}
                  onChange={(e) =>
                    setStorefrontConfig((prev) => ({ ...prev, brandName: e.target.value }))
                  }
                  className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <ImageUploadField
                label="Логотип бренда на витрине"
                description="Отображается в шапке витрины вместо буквы-монограммы"
                value={storefrontConfig.logoUrl}
                previewShape="square"
                onChange={(nextUrl) =>
                  setStorefrontConfig((prev) => ({ ...prev, logoUrl: nextUrl || undefined }))
                }
                onUploaded={() =>
                  notifySuccess('Логотип бренда загружен', 'Отображается на витрине и в предпросмотре')
                }
              />

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="sf-primary"
                    className="mb-1 block text-xs font-medium"
                    style={{ color: 'var(--restavo-muted)' }}
                  >
                    Основной цвет витрины
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="sf-primary"
                      type="color"
                      value={storefrontConfig.primaryColor}
                      onChange={(e) =>
                        setStorefrontConfig((prev) => ({ ...prev, primaryColor: e.target.value }))
                      }
                      className="h-9 w-11 cursor-pointer rounded-lg border-0 bg-transparent"
                    />
                    <span className="font-mono-tabular text-xs" style={{ color: 'var(--restavo-heading)' }}>
                      {storefrontConfig.primaryColor.toUpperCase()}
                    </span>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="sf-secondary"
                    className="mb-1 block text-xs font-medium"
                    style={{ color: 'var(--restavo-muted)' }}
                  >
                    Вторичный акцент
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="sf-secondary"
                      type="color"
                      value={storefrontConfig.secondaryColor}
                      onChange={(e) =>
                        setStorefrontConfig((prev) => ({ ...prev, secondaryColor: e.target.value }))
                      }
                      className="h-9 w-11 cursor-pointer rounded-lg border-0 bg-transparent"
                    />
                    <span className="font-mono-tabular text-xs" style={{ color: 'var(--restavo-heading)' }}>
                      {storefrontConfig.secondaryColor.toUpperCase()}
                    </span>
                  </div>
                </div>
              </div>

              <div className="text-xs" style={{ color: primaryContrast >= 4.5 ? '#059669' : '#D97706' }}>
                Авто-проверка контраста кнопок WCAG AA:{' '}
                <span className="font-mono-tabular font-semibold">{primaryContrast.toFixed(2)}:1</span>
              </div>

              <div>
                <label
                  htmlFor="sf-font"
                  className="mb-1 block text-xs font-medium"
                  style={{ color: 'var(--restavo-muted)' }}
                >
                  Шрифтовая пара витрины
                </label>
                <ThemedSelect
                  id="sf-font"
                  ariaLabel="Шрифтовая пара витрины"
                  variant="admin"
                  size="sm"
                  value={storefrontConfig.fontPair}
                  onChange={(val) =>
                    setStorefrontConfig((prev) => ({
                      ...prev,
                      fontPair: val as StorefrontConfig['fontPair'],
                    }))
                  }
                  options={Object.entries(FONT_FAMILIES).map(([key, item]) => ({
                    value: key,
                    label: item.label,
                  }))}
                />
              </div>

              <div>
                <div className="mb-1.5 text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                  Радиус скруглений карточек и кнопок
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {([8, 14, 22] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setStorefrontConfig((prev) => ({ ...prev, radiusPx: r }))}
                      className="h-9 rounded-xl text-xs font-mono-tabular font-semibold"
                      style={{
                        backgroundColor:
                          storefrontConfig.radiusPx === r
                            ? 'var(--restavo-accent)'
                            : 'var(--restavo-section)',
                        color:
                          storefrontConfig.radiusPx === r
                            ? 'var(--restavo-accent-contrast)'
                            : 'var(--restavo-heading)',
                        border: '1px solid var(--restavo-border)',
                      }}
                    >
                      {r} px
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'sections' && (
            <div className="space-y-4">
              <div className="restavo-section-bg space-y-2.5 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Плашка объявления в шапке
                  </span>
                  <Switch
                    size="sm"
                    color="indigo"
                    checked={storefrontConfig.announcementEnabled}
                    onChange={() =>
                      setStorefrontConfig((prev) => ({
                        ...prev,
                        announcementEnabled: !prev.announcementEnabled,
                      }))
                    }
                    aria-label="Показать плашку объявления на витрине"
                  />
                </div>
                <input
                  type="text"
                  value={storefrontConfig.announcementText}
                  onChange={(e) =>
                    setStorefrontConfig((prev) => ({ ...prev, announcementText: e.target.value }))
                  }
                  aria-label="Текст объявления на витрине"
                  className="h-9 w-full rounded-lg px-2.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              {storefrontConfig.banners[0] && (
                <ImageUploadField
                  label="Фото главного баннера"
                  description="Загрузите горизонтальное фото для главного баннера витрины"
                  value={storefrontConfig.banners[0].imageDesktop}
                  previewShape="landscape"
                  allowClear={false}
                  onChange={(nextUrl) =>
                    setStorefrontConfig((prev) => ({
                      ...prev,
                      banners: prev.banners.map((b, idx) =>
                        idx === 0 ? { ...b, imageDesktop: nextUrl } : b,
                      ),
                    }))
                  }
                  onUploaded={() =>
                    notifySuccess('Баннер обновлён', 'Новое изображение применено в предпросмотре')
                  }
                />
              )}

              <div className="space-y-1.5">
                <div className="text-xs font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                  Порядок секций главной страницы
                </div>
                {storefrontConfig.sectionOrder.map((secId, idx) => {
                  const hidden = storefrontConfig.hiddenSections.includes(secId);
                  return (
                    <div
                      key={secId}
                      className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                      }}
                    >
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveSection(idx, -1)}
                          aria-label={`Поднять секцию ${SECTION_LABELS[secId]}`}
                          className="rounded p-1 disabled:opacity-30"
                        >
                          <AppIcon name="arrowUp" size={13} />
                        </button>
                        <button
                          type="button"
                          disabled={idx === storefrontConfig.sectionOrder.length - 1}
                          onClick={() => moveSection(idx, 1)}
                          aria-label={`Опустить секцию ${SECTION_LABELS[secId]}`}
                          className="rounded p-1 disabled:opacity-30"
                        >
                          <AppIcon name="arrowDown" size={13} />
                        </button>
                        <span
                          style={{
                            color: hidden ? 'var(--restavo-muted)' : 'var(--restavo-heading)',
                            fontWeight: 500,
                          }}
                        >
                          {SECTION_LABELS[secId]}
                        </span>
                      </div>
                      <Switch
                        size="xs"
                        color="indigo"
                        checked={!hidden}
                        onChange={() => toggleSectionHidden(secId)}
                        aria-label={`Видимость секции ${SECTION_LABELS[secId]}`}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* SUPER_ADMIN ONLY: Saved Themes Library, MD Export/Import, 27 Color Tokens, 10 Nav Styles, Square Cards, Footer Toggle */}
          {tab === 'sa_themes' && isSuperAdmin && (
            <div className="space-y-5">
              {/* Role Badge Header */}
              <div
                className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-xs"
                style={{
                  backgroundColor: 'var(--restavo-accent-soft)',
                  color: 'var(--restavo-accent)',
                }}
              >
                <ShieldCheckIcon size={16} />
                <span className="font-semibold">
                  Конструктор тем Супер-администратора · полная токенизация витрины
                </span>
              </div>

              {/* 0. SAVED THEMES LIBRARY & MARKDOWN (.md) EXPORT / IMPORT */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--restavo-muted)' }}>
                    Библиотека тем ({mergedThemes.length})
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleExportMarkdown()}
                      className="inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold transition-opacity hover:opacity-85"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    >
                      <DownloadMinimalisticIcon size={13} />
                      <span>Экспорт .md</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMdImportOpen((v) => !v);
                        setMdImportError(null);
                      }}
                      className="inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold transition-opacity hover:opacity-85"
                      style={{
                        backgroundColor: mdImportOpen ? 'var(--restavo-accent)' : 'var(--restavo-section)',
                        border: `1px solid ${mdImportOpen ? 'var(--restavo-accent)' : 'var(--restavo-border)'}`,
                        color: mdImportOpen ? 'var(--restavo-accent-contrast)' : 'var(--restavo-heading)',
                      }}
                    >
                      <UploadMinimalisticIcon size={13} />
                      <span>Импорт .md</span>
                    </button>
                  </div>
                </div>

                {/* Markdown Import Panel */}
                {mdImportOpen && (
                  <div
                    className="space-y-2.5 rounded-xl p-3"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-accent)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        <DocumentTextIcon size={15} style={{ color: 'var(--restavo-accent)' }} />
                        Импорт темы из Markdown (.md)
                      </span>
                      <button
                        type="button"
                        onClick={() => setMdImportOpen(false)}
                        aria-label="Закрыть импорт"
                        className="rounded p-1"
                        style={{ color: 'var(--restavo-muted)' }}
                      >
                        <CloseMarkIcon size={12} />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        ref={mdFileInputRef}
                        type="file"
                        accept=".md,.markdown,.txt"
                        onChange={handleMdFileChange}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => mdFileInputRef.current?.click()}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[11px] font-semibold"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      >
                        <UploadMinimalisticIcon size={13} />
                        Выбрать файл .md
                      </button>
                      <span className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        или вставьте текст ниже
                      </span>
                    </div>

                    <textarea
                      rows={4}
                      value={mdImportText}
                      onChange={(e) => setMdImportText(e.target.value)}
                      placeholder="# Тема витрины: Моя тема&#10;| `bg` | `#FAF7F2` | ..."
                      className="font-mono-tabular w-full rounded-lg p-2.5 text-[11px] outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-surface)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />

                    {mdImportError && (
                      <div className="text-[11px] font-medium text-red-500">{mdImportError}</div>
                    )}

                    <button
                      type="button"
                      disabled={!mdImportText.trim()}
                      onClick={() => handleImportMarkdownContent(mdImportText)}
                      className="h-8 w-full rounded-lg text-xs font-semibold disabled:opacity-45"
                      style={{
                        backgroundColor: 'var(--restavo-accent)',
                        color: 'var(--restavo-accent-contrast)',
                      }}
                    >
                      Проверить и применить .md тему
                    </button>
                  </div>
                )}

                {/* Themes Grid */}
                <div className="grid grid-cols-1 gap-2">
                  {mergedThemes.map((t) => {
                    const isActive = storefrontConfig.activeThemeId === t.id;
                    const isRenaming = renamingThemeId === t.id;
                    return (
                      <div
                        key={t.id}
                        className="flex items-center justify-between gap-2 rounded-xl p-2.5 transition-colors"
                        style={{
                          backgroundColor: isActive ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
                          border: isActive
                            ? '1.5px solid var(--restavo-accent)'
                            : '1px solid var(--restavo-border)',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => applySavedTheme(t)}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          <div className="flex shrink-0 -space-x-1">
                            <span
                              className="h-5 w-5 rounded-full border border-black/15"
                              style={{ backgroundColor: t.themeSettings.lightColors.bg }}
                            />
                            <span
                              className="h-5 w-5 rounded-full border border-black/15"
                              style={{ backgroundColor: t.themeSettings.lightColors.accent }}
                            />
                            <span
                              className="h-5 w-5 rounded-full border border-black/15"
                              style={{ backgroundColor: t.themeSettings.darkColors.bg }}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            {isRenaming ? (
                              <input
                                type="text"
                                autoFocus
                                value={renameDraft}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') handleRenameCustomTheme(t.id);
                                  if (e.key === 'Escape') setRenamingThemeId(null);
                                }}
                                onBlur={() => handleRenameCustomTheme(t.id)}
                                className="h-6 w-full rounded px-1.5 text-xs font-semibold outline-none"
                                style={{
                                  backgroundColor: 'var(--restavo-surface)',
                                  border: '1px solid var(--restavo-accent)',
                                  color: 'var(--restavo-heading)',
                                }}
                              />
                            ) : (
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-xs font-bold" style={{ color: 'var(--restavo-heading)' }}>
                                  {t.name}
                                </span>
                                {t.builtIn && (
                                  <span
                                    className="rounded px-1.5 py-0.5 text-[9.5px] font-semibold"
                                    style={{
                                      backgroundColor: 'var(--restavo-surface)',
                                      color: 'var(--restavo-muted)',
                                    }}
                                  >
                                    Встроенная
                                  </span>
                                )}
                              </div>
                            )}
                            {t.description && !isRenaming && (
                              <div className="truncate text-[10.5px]" style={{ color: 'var(--restavo-muted)' }}>
                                {t.description}
                              </div>
                            )}
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleExportMarkdown(t)}
                            title="Скачать .md"
                            aria-label={`Экспортировать тему ${t.name}`}
                            className="flex h-7 w-7 items-center justify-center rounded-lg hover:opacity-80"
                            style={{ color: 'var(--restavo-muted)' }}
                          >
                            <DownloadMinimalisticIcon size={14} />
                          </button>
                          {!t.builtIn && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingThemeId(t.id);
                                  setRenameDraft(t.name);
                                }}
                                title="Переименовать"
                                aria-label={`Переименовать тему ${t.name}`}
                                className="flex h-7 w-7 items-center justify-center rounded-lg hover:opacity-80"
                                style={{ color: 'var(--restavo-muted)' }}
                              >
                                <Tuning2Icon size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteCustomTheme(t.id)}
                                title="Удалить тему"
                                aria-label={`Удалить тему ${t.name}`}
                                className="flex h-7 w-7 items-center justify-center rounded-lg text-red-500 hover:opacity-80"
                              >
                                <TrashBinTrashIcon size={14} />
                              </button>
                            </>
                          )}
                          {isActive && <CheckCircleIcon size={15} style={{ color: 'var(--restavo-accent)' }} />}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Save Current Configuration as Named Theme */}
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newThemeName}
                    onChange={(e) => setNewThemeName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleSaveCurrentTheme();
                      }
                    }}
                    placeholder="Название для новой сохранённой темы…"
                    className="h-9 flex-1 rounded-xl px-3 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                  <button
                    type="button"
                    onClick={handleSaveCurrentTheme}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
                    style={{
                      backgroundColor: 'var(--restavo-accent)',
                      color: 'var(--restavo-accent-contrast)',
                    }}
                  >
                    <PlusMarkIcon size={12} />
                    <span>Сохранить</span>
                  </button>
                </div>
              </div>

              {/* 1. Light & Dark Theme Availability + Footer Toggle */}
              <div className="space-y-2.5 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
                <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--restavo-muted)' }}>
                  Режимы витрины и футер
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div
                    className="flex items-center justify-between rounded-xl px-3 py-2.5 text-xs"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <Sun2Icon size={15} style={{ color: '#D97706' }} />
                      <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        Светлая тема
                      </span>
                    </div>
                    <Switch
                      size="xs"
                      color="indigo"
                      checked={themeSettings.lightEnabled}
                      onChange={() =>
                        updateThemeSettings({ lightEnabled: !themeSettings.lightEnabled })
                      }
                      aria-label="Включить светлую тему витрины"
                    />
                  </div>
                  <div
                    className="flex items-center justify-between rounded-xl px-3 py-2.5 text-xs"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <MoonIcon size={15} style={{ color: 'var(--restavo-accent)' }} />
                      <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        Тёмная тема
                      </span>
                    </div>
                    <Switch
                      size="xs"
                      color="indigo"
                      checked={themeSettings.darkEnabled}
                      onChange={() =>
                        updateThemeSettings({ darkEnabled: !themeSettings.darkEnabled })
                      }
                      aria-label="Включить тёмную тему витрины"
                    />
                  </div>
                </div>

                <div
                  className="flex items-center justify-between rounded-xl px-3 py-2.5 text-xs"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                  }}
                >
                  <div>
                    <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      Показывать футер на десктопе
                    </div>
                    <div className="text-[10.5px]" style={{ color: 'var(--restavo-muted)' }}>
                      На мобильных всегда используется компактный «Профиль»
                    </div>
                  </div>
                  <Switch
                    size="xs"
                    color="indigo"
                    checked={showDesktopFooter}
                    onChange={() =>
                      setStorefrontConfig((prev) => ({
                        ...prev,
                        showDesktopFooter: !showDesktopFooter,
                      }))
                    }
                    aria-label="Показывать футер на десктопе"
                  />
                </div>

                <div
                  className="flex items-center justify-between rounded-xl px-3 py-2.5 text-xs"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                  }}
                >
                  <div>
                    <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      Звук барабана времени доставки (iOS-щелчки)
                    </div>
                    <div className="text-[10.5px]" style={{ color: 'var(--restavo-muted)' }}>
                      По умолчанию включён · управляется только администратором
                    </div>
                  </div>
                  <Switch
                    size="xs"
                    color="indigo"
                    checked={wheelPickerSoundEnabled}
                    onChange={() =>
                      setStorefrontConfig((prev) => ({
                        ...prev,
                        wheelPickerSoundEnabled: !wheelPickerSoundEnabled,
                      }))
                    }
                    aria-label="Звук барабана выбора времени доставки"
                  />
                </div>

                {recommendedIconPrompt && (
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-xs"
                    style={{
                      backgroundColor: 'var(--restavo-accent-soft)',
                      border: '1px solid var(--restavo-accent)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        Рекомендуемые иконки для «{recommendedIconPrompt.themeName}»
                      </div>
                      <div className="text-[10.5px]" style={{ color: 'var(--restavo-muted)' }}>
                        {ICON_LIBRARIES[recommendedIconPrompt.library].name} ({recommendedIconPrompt.style})
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={applyingRecIcon}
                        onClick={() => void applyRecommendedIcons()}
                        className="h-7 rounded-lg px-2.5 text-[11px] font-semibold"
                        style={{
                          backgroundColor: 'var(--restavo-accent)',
                          color: 'var(--restavo-accent-contrast)',
                        }}
                      >
                        {applyingRecIcon ? 'Применяем…' : 'Применить иконки'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setRecommendedIconPrompt(null)}
                        className="h-7 rounded-lg px-2 text-[11px]"
                        style={{ color: 'var(--restavo-muted)' }}
                      >
                        Скрыть
                      </button>
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="sa-default-theme"
                    className="mb-1 block text-xs font-medium"
                    style={{ color: 'var(--restavo-muted)' }}
                  >
                    Тема по умолчанию для новых гостей
                  </label>
                  <ThemedSelect
                    id="sa-default-theme"
                    ariaLabel="Тема витрины по умолчанию"
                    variant="admin"
                    size="sm"
                    value={themeSettings.defaultMode}
                    onChange={(val) => {
                      const nextMode = val === 'dark' ? 'dark' : 'light';
                      updateThemeSettings({ defaultMode: nextMode });
                      setPreviewMode(nextMode);
                    }}
                    options={[
                      { value: 'light', label: 'Светлая тема', disabled: !themeSettings.lightEnabled },
                      { value: 'dark', label: 'Тёмная тема', disabled: !themeSettings.darkEnabled },
                    ]}
                  />
                </div>
              </div>

              {/* 2. FULL 27-TOKEN PALETTE EDITOR PER LIGHT / DARK */}
              <div className="space-y-2.5 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
                <div className="flex items-center justify-between gap-2">
                  <div
                    className="inline-flex rounded-lg p-0.5 text-xs"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSaColorEditMode('light');
                        if (themeSettings.lightEnabled) setPreviewMode('light');
                      }}
                      className="rounded-md px-2.5 py-1 font-semibold"
                      style={{
                        backgroundColor:
                          saColorEditMode === 'light' ? 'var(--restavo-surface)' : 'transparent',
                        color:
                          saColorEditMode === 'light'
                            ? 'var(--restavo-heading)'
                            : 'var(--restavo-muted)',
                      }}
                    >
                      Светлая (27)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSaColorEditMode('dark');
                        if (themeSettings.darkEnabled) setPreviewMode('dark');
                      }}
                      className="rounded-md px-2.5 py-1 font-semibold"
                      style={{
                        backgroundColor:
                          saColorEditMode === 'dark' ? 'var(--restavo-surface)' : 'transparent',
                        color:
                          saColorEditMode === 'dark'
                            ? 'var(--restavo-heading)'
                            : 'var(--restavo-muted)',
                      }}
                    >
                      Тёмная (27)
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => resetPaletteColors(saColorEditMode)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
                    style={{ color: 'var(--restavo-muted)' }}
                  >
                    <RestartIcon size={13} />
                    <span>Сброс</span>
                  </button>
                </div>

                {/* Color group tabs */}
                <div className="flex flex-wrap gap-1">
                  {COLOR_GROUPS.map((grp) => {
                    const active = colorGroup === grp.id;
                    return (
                      <button
                        key={grp.id}
                        type="button"
                        onClick={() => setColorGroup(grp.id)}
                        className="rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors"
                        style={{
                          backgroundColor: active ? 'var(--restavo-accent)' : 'var(--restavo-section)',
                          color: active ? 'var(--restavo-accent-contrast)' : 'var(--restavo-muted)',
                        }}
                      >
                        {grp.label}
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {activeColorGroup.fields.map((field) => {
                    const currentVal = activeEditColors[field.key] ?? '#EA580C';
                    return (
                      <div
                        key={field.key}
                        className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5"
                        style={{
                          backgroundColor: 'var(--restavo-section)',
                          border: '1px solid var(--restavo-border)',
                        }}
                      >
                        <div className="min-w-0">
                          <div className="truncate text-[11px] font-medium" style={{ color: 'var(--restavo-heading)' }}>
                            {field.label}
                          </div>
                          <div className="font-mono-tabular text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                            {currentVal.toUpperCase()}
                          </div>
                        </div>
                        <input
                          type="color"
                          value={/^#[0-9a-fA-F]{6}$/.test(currentVal) ? currentVal : '#D9460A'}
                          onChange={(e) =>
                            updateColorToken(saColorEditMode, field.key, e.target.value)
                          }
                          aria-label={`${field.label} (${saColorEditMode})`}
                          className="h-7 w-8 shrink-0 cursor-pointer rounded border-0 bg-transparent"
                        />
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span style={{ color: headingContrast >= 4.5 ? '#059669' : '#D97706' }}>
                    Текст на карточке: <strong className="font-mono-tabular">{headingContrast.toFixed(1)}:1</strong>
                  </span>
                  <span style={{ color: accentContrast >= 4.5 ? '#059669' : '#D97706' }}>
                    Кнопка акцента: <strong className="font-mono-tabular">{accentContrast.toFixed(1)}:1</strong>
                  </span>
                </div>
              </div>

              {/* 3. COMPACT STYLE SELECTORS (16 VARIANTS EACH) */}
              <div className="space-y-3.5 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
                <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--restavo-muted)' }}>
                  Стили элементов витрины (по 16 вариантов)
                </div>

                {/* 3a. Brand Name Style */}
                <div className="space-y-1">
                  <label className="block text-[11.5px] font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Стиль отображения имени компании
                  </label>
                  <ThemedSelect
                    size="sm"
                    searchable
                    allowDeselect={false}
                    value={brandNameStyle}
                    onChange={(val) =>
                      val && setStorefrontConfig((prev) => ({ ...prev, brandNameStyle: val as BrandNameStyle }))
                    }
                    data={BRAND_NAME_STYLE_OPTIONS.map((o) => ({
                      value: o.id,
                      label: `${o.label} — ${o.hint}`,
                    }))}
                  />
                </div>

                {/* 3b. Active Nav Style */}
                <div className="space-y-1">
                  <label className="block text-[11.5px] font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Стиль активного раздела навигации
                  </label>
                  <ThemedSelect
                    size="sm"
                    searchable
                    allowDeselect={false}
                    value={activeNavStyle}
                    onChange={(val) =>
                      val && setStorefrontConfig((prev) => ({ ...prev, activeNavStyle: val as ActiveNavStyle }))
                    }
                    data={ACTIVE_NAV_STYLE_OPTIONS.map((o) => ({
                      value: o.id,
                      label: `${o.label} — ${o.hint}`,
                    }))}
                  />
                </div>

                {/* 3c. Product Card Style */}
                <div className="space-y-1">
                  <label className="block text-[11.5px] font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Стиль карточек товаров
                  </label>
                  <ThemedSelect
                    size="sm"
                    searchable
                    allowDeselect={false}
                    value={productVariant}
                    onChange={(val) =>
                      val && setStorefrontConfig((prev) => ({ ...prev, productCardVariant: val as ProductCardVariant }))
                    }
                    data={PRODUCT_CARD_STYLE_OPTIONS.map((o) => ({
                      value: o.id,
                      label: `${o.label} — ${o.hint}`,
                    }))}
                  />
                </div>

                {/* 3d. Category Card Style */}
                <div className="space-y-1">
                  <label className="block text-[11.5px] font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Стиль карточек категорий
                  </label>
                  <ThemedSelect
                    size="sm"
                    searchable
                    allowDeselect={false}
                    value={categoryVariant}
                    onChange={(val) =>
                      val && setStorefrontConfig((prev) => ({ ...prev, categoryCardVariant: val as CategoryCardVariant }))
                    }
                    data={CATEGORY_CARD_STYLE_OPTIONS.map((o) => ({
                      value: o.id,
                      label: `${o.label} — ${o.hint}`,
                    }))}
                  />
                </div>

                {/* 3e. Promos Page Style */}
                <div className="space-y-1">
                  <label className="block text-[11.5px] font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Стиль карточек «Акции и промокоды»
                  </label>
                  <ThemedSelect
                    size="sm"
                    searchable
                    allowDeselect={false}
                    value={promosConfig.variant}
                    onChange={(val) => val && updatePromosConfig({ variant: val as PromosPageVariant })}
                    data={PROMOS_PAGE_STYLE_OPTIONS.map((o) => ({
                      value: o.id,
                      label: `${o.label} — ${o.hint}`,
                    }))}
                  />
                </div>
              </div>

              {/* 4. Promos Page Texts & Toggles */}
              <div className="space-y-2.5 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
                <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--restavo-muted)' }}>
                  Тексты и блоки страницы акций
                </div>

                <div className="space-y-2">
                  <input
                    type="text"
                    value={promosConfig.title}
                    onChange={(e) => updatePromosConfig({ title: e.target.value })}
                    placeholder="Заголовок страницы акций"
                    aria-label="Заголовок страницы акций"
                    className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                  <input
                    type="text"
                    value={promosConfig.subtitle}
                    onChange={(e) => updatePromosConfig({ subtitle: e.target.value })}
                    placeholder="Подзаголовок страницы акций"
                    aria-label="Подзаголовок страницы акций"
                    className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>

                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  {(
                    [
                      { key: 'showAutoDiscounts', label: 'Автоскидки' },
                      { key: 'showPromoCodes', label: 'Промокоды' },
                      { key: 'showGiftBlocks', label: 'Подарки от суммы' },
                      { key: 'oneClickApply', label: 'Кнопка в корзину' },
                    ] as const
                  ).map((item) => (
                    <div
                      key={item.key}
                      className="flex items-center justify-between rounded-xl px-2.5 py-2"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                      }}
                    >
                      <span style={{ color: 'var(--restavo-heading)' }}>{item.label}</span>
                      <Switch
                        size="xs"
                        color="indigo"
                        checked={promosConfig[item.key]}
                        onChange={() => updatePromosConfig({ [item.key]: !promosConfig[item.key] })}
                        aria-label={item.label}
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Right: Isolated Live Interactive Storefront Preview */}
        <section className="restavo-surface xl:col-span-7 overflow-hidden xl:sticky xl:top-20">
          <div
            className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
            style={{ borderBottom: '1px solid var(--restavo-border)' }}
          >
            <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Живой предпросмотр · {ACTIVE_NAV_STYLE_OPTIONS.find((x) => x.id === activeNavStyle)?.label}
            </div>

            <div className="flex items-center gap-2">
              <div
                className="inline-flex rounded-lg p-0.5"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                }}
              >
                <button
                  type="button"
                  onClick={() => setPreviewDevice('desktop')}
                  aria-label="Предпросмотр Десктоп"
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium"
                  style={{
                    backgroundColor:
                      previewDevice === 'desktop' ? 'var(--restavo-surface)' : 'transparent',
                    color:
                      previewDevice === 'desktop'
                        ? 'var(--restavo-heading)'
                        : 'var(--restavo-muted)',
                  }}
                >
                  <AppIcon name="monitor" size={13} />
                  <span>Десктоп</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewDevice('phone')}
                  aria-label="Предпросмотр Телефон"
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium"
                  style={{
                    backgroundColor:
                      previewDevice === 'phone' ? 'var(--restavo-surface)' : 'transparent',
                    color:
                      previewDevice === 'phone'
                        ? 'var(--restavo-heading)'
                        : 'var(--restavo-muted)',
                  }}
                >
                  <AppIcon name="smartphone" size={13} />
                  <span>390px</span>
                </button>
              </div>

              {themeSettings.lightEnabled && themeSettings.darkEnabled && (
                <button
                  type="button"
                  onClick={() => setPreviewMode((m) => (m === 'light' ? 'dark' : 'light'))}
                  aria-label="Переключить тему предпросмотра витрины"
                  className="inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11px] font-medium"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  {effectivePreviewDark ? <Sun2Icon size={13} /> : <MoonIcon size={13} />}
                  <span>{effectivePreviewDark ? 'Тёмная' : 'Светлая'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Quick Interactive Page Bar */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-[11px]"
            style={{
              borderBottom: '1px solid var(--restavo-border)',
              backgroundColor: 'var(--restavo-surface)',
            }}
          >
            <span className="font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Интерактивная страница:
            </span>
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { id: 'home', label: 'Главная' },
                  { id: 'catalog', label: 'Каталог' },
                  { id: 'promos', label: 'Акции' },
                  { id: 'cart', label: 'Корзина и время' },
                  { id: 'profile', label: 'Профиль' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPreviewPage(p.id)}
                  className="rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors"
                  style={{
                    backgroundColor:
                      previewPage === p.id ? 'var(--restavo-accent-soft)' : 'transparent',
                    color:
                      previewPage === p.id ? 'var(--restavo-accent)' : 'var(--restavo-muted)',
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Real Live Storefront Iframe Preview (Draft-Only until Publish) */}
          <div className="flex justify-center p-4" style={{ backgroundColor: 'var(--restavo-section)' }}>
            <div
              className="overflow-hidden transition-[width] duration-200 shadow-md"
              style={{
                width: previewDevice === 'phone' ? '390px' : '100%',
                height: previewDevice === 'phone' ? '740px' : '680px',
                borderRadius: previewDevice === 'phone' ? '28px' : `${pvPalette.radiusPx}px`,
                border:
                  previewDevice === 'phone'
                    ? `6px solid ${effectivePreviewDark ? '#27272A' : '#18181B'}`
                    : `1px solid var(--restavo-border)`,
                backgroundColor: pvPalette.bg,
              }}
            >
              <iframe
                ref={previewIframeRef}
                title="Живой предпросмотр витрины (Черновик)"
                src="/?preview=design-draft"
                onLoad={pushDraftToPreviewIframe}
                className="h-full w-full border-0"
              />
            </div>
          </div>
        </section>
      </div>
      )}
    </div>
  );
}
