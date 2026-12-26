import React, { useEffect, useMemo, useState } from 'react';
import { Switch } from '@mantine/core';
import { usePlatform } from '../../context/PlatformContext';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import { DEFAULT_PROMOS_PAGE_CONFIG } from '../../data/seedData';
import type {
  BrandSettings,
  HeroBannerAction,
  HeroBannerStyle,
  HomepageSectionId,
  PromosPageConfig,
  SocialChannelItem,
  SocialChannelType,
  StorefrontBanner,
  StorefrontConfig,
} from '../../types/domain';
import { ImageUploadField } from '../common/ImageUploadField';
import { ThemedSelect } from '../ui/ThemedSelect';
import { BrandNameLockup } from '../storefront/BrandNameLockup';
import { resolveStorefrontPalette } from '../storefront/storefrontTheme';
import {
  AddCircleIcon,
  AltArrowDownIcon,
  CheckCircleIcon,
  TelegramAppIcon,
  TrashBinTrashIcon,
  TwoGisAppIcon,
  VkAppIcon,
  WhatsAppAppIcon,
  YandexMapsAppIcon,
} from '../icons/SolarIcons';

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

const ALL_HOME_SECTIONS: HomepageSectionId[] = [
  'banners',
  'categories',
  'hits',
  'promos',
  'combos',
  'zones',
  'reviews',
  'about',
];

const SOCIAL_CATALOG: { type: SocialChannelType; defaultLabel: string; placeholder: string }[] = [
  { type: 'telegram', defaultLabel: 'Telegram', placeholder: 'https://t.me/your_restaurant' },
  { type: 'vk', defaultLabel: 'ВКонтакте', placeholder: 'https://vk.com/your_restaurant' },
  { type: 'whatsapp', defaultLabel: 'WhatsApp', placeholder: 'https://wa.me/79001234567' },
  { type: 'yandexMaps', defaultLabel: 'Яндекс Карты', placeholder: 'https://yandex.ru/maps/...' },
  { type: 'twoGis', defaultLabel: '2ГИС', placeholder: 'https://2gis.ru/...' },
  { type: 'instagram', defaultLabel: 'Instagram', placeholder: 'https://instagram.com/...' },
  { type: 'youtube', defaultLabel: 'YouTube', placeholder: 'https://youtube.com/@...' },
  { type: 'rutube', defaultLabel: 'Rutube', placeholder: 'https://rutube.ru/channel/...' },
  { type: 'website', defaultLabel: 'Сайт', placeholder: 'https://example.ru' },
];

const BANNER_STYLE_OPTIONS: { value: HeroBannerStyle; label: string }[] = [
  { value: 'hero_gradient', label: 'Полноширинный с фото и градиентом' },
  { value: 'split_media', label: 'Разделённый 50/50 (текст + фото)' },
  { value: 'compact_banner', label: 'Компактная строка с кнопкой' },
  { value: 'dark_spotlight', label: 'Тёмный с акцентным свечением' },
];

const BANNER_ACTION_OPTIONS: { value: HeroBannerAction; label: string }[] = [
  { value: 'catalog', label: 'Перейти в Меню' },
  { value: 'promos', label: 'Открыть Акции' },
  { value: 'booking', label: 'Открыть Бронирование столика' },
  { value: 'custom', label: 'Своя ссылка (URL)' },
];

function buildInitialChannels(brand: BrandSettings): SocialChannelItem[] {
  if (Array.isArray(brand.socialChannels)) {
    return brand.socialChannels;
  }
  const items: SocialChannelItem[] = [];
  const legacy: { key: keyof BrandSettings['links']; type: SocialChannelType; label: string }[] = [
    { key: 'telegram', type: 'telegram', label: 'Telegram' },
    { key: 'vk', type: 'vk', label: 'ВКонтакте' },
    { key: 'whatsapp', type: 'whatsapp', label: 'WhatsApp' },
    { key: 'yandexMaps', type: 'yandexMaps', label: 'Яндекс Карты' },
    { key: 'twoGis', type: 'twoGis', label: '2ГИС' },
  ];
  for (const row of legacy) {
    const url = brand.links?.[row.key]?.trim() ?? '';
    if (url) {
      items.push({ id: `soc-${row.key}`, type: row.type, label: row.label, url, enabled: true });
    }
  }
  return items;
}

function syncLegacyLinksFromChannels(channels: SocialChannelItem[], prevLinks: BrandSettings['links']): BrandSettings['links'] {
  const findUrl = (type: SocialChannelType) =>
    channels.find((c) => c.type === type && c.enabled && c.url.trim())?.url.trim() ?? '';
  return {
    ...prevLinks,
    telegram: findUrl('telegram'),
    vk: findUrl('vk'),
    whatsapp: findUrl('whatsapp'),
    yandexMaps: findUrl('yandexMaps'),
    twoGis: findUrl('twoGis'),
  };
}

function renderSocialIcon(type: SocialChannelType) {
  if (type === 'telegram') return <TelegramAppIcon size={18} />;
  if (type === 'vk') return <VkAppIcon size={18} />;
  if (type === 'whatsapp') return <WhatsAppAppIcon size={18} />;
  if (type === 'yandexMaps') return <YandexMapsAppIcon size={18} />;
  if (type === 'twoGis') return <TwoGisAppIcon size={18} />;
  return (
    <span
      className="flex h-[18px] w-[18px] items-center justify-center rounded-full text-[10px] font-bold"
      style={{ backgroundColor: 'var(--restavo-accent-soft)', color: 'var(--restavo-accent)' }}
    >
      {type.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function BrandSiteView() {
  const {
    brandSettings,
    setBrandSettings,
    storefrontConfig,
    setStorefrontConfig,
    notifySuccess,
  } = usePlatform();

  const [tab, setTab] = usePersistedTab<'brand' | 'home' | 'promos'>({
    storageKey: 'brand_site_tab',
    queryParam: 'tab',
    defaultValue: 'brand',
    allowedValues: ['brand', 'home', 'promos'],
  });

  const [brandDraft, setBrandDraft] = useState<BrandSettings>(() => ({
    ...brandSettings,
    socialChannels: buildInitialChannels(brandSettings),
  }));
  const [sfDraft, setSfDraft] = useState<StorefrontConfig>(storefrontConfig);
  const [newChannelType, setNewChannelType] = useState<SocialChannelType>('telegram');

  const initialBrandNorm = useMemo(
    () => ({ ...brandSettings, socialChannels: buildInitialChannels(brandSettings) }),
    [brandSettings],
  );

  const isDirty = useMemo(
    () =>
      JSON.stringify(brandDraft) !== JSON.stringify(initialBrandNorm) ||
      JSON.stringify(sfDraft) !== JSON.stringify(storefrontConfig),
    [brandDraft, initialBrandNorm, sfDraft, storefrontConfig],
  );

  useEffect(() => {
    setBrandDraft({ ...brandSettings, socialChannels: buildInitialChannels(brandSettings) });
  }, [brandSettings]);

  useEffect(() => {
    setSfDraft(storefrontConfig);
  }, [storefrontConfig]);

  useUnsavedChanges('brand_site_settings', isDirty, 'Настройки бренда и витрины');

  const previewPalette = useMemo(
    () => resolveStorefrontPalette(sfDraft, sfDraft.themeSettings?.defaultMode === 'dark'),
    [sfDraft],
  );

  const channels = brandDraft.socialChannels ?? [];

  const updateChannels = (updater: (prev: SocialChannelItem[]) => SocialChannelItem[]) => {
    setBrandDraft((prev) => {
      const nextChannels = updater(prev.socialChannels ?? []);
      return {
        ...prev,
        socialChannels: nextChannels,
        links: syncLegacyLinksFromChannels(nextChannels, prev.links),
      };
    });
  };

  const addSocialChannel = () => {
    const meta = SOCIAL_CATALOG.find((c) => c.type === newChannelType) ?? SOCIAL_CATALOG[0];
    updateChannels((prev) => [
      ...prev,
      {
        id: `soc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: meta.type,
        label: meta.defaultLabel,
        url: '',
        enabled: true,
      },
    ]);
  };

  const moveChannel = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= channels.length) return;
    updateChannels((prev) => {
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const promosCfg: PromosPageConfig = sfDraft.promosPageConfig ?? DEFAULT_PROMOS_PAGE_CONFIG;
  const updatePromos = (patch: Partial<PromosPageConfig>) => {
    setSfDraft((prev) => ({
      ...prev,
      promosPageConfig: {
        ...(prev.promosPageConfig ?? DEFAULT_PROMOS_PAGE_CONFIG),
        ...patch,
      },
    }));
  };

  const orderedSections: HomepageSectionId[] = useMemo(() => {
    const base =
      Array.isArray(sfDraft.sectionOrder) && sfDraft.sectionOrder.length > 0
        ? sfDraft.sectionOrder
        : ALL_HOME_SECTIONS;
    const missing = ALL_HOME_SECTIONS.filter((s) => !base.includes(s));
    return [...base, ...missing];
  }, [sfDraft.sectionOrder]);

  const moveSection = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= orderedSections.length) return;
    const next = [...orderedSections];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    setSfDraft((prev) => ({ ...prev, sectionOrder: next }));
  };

  const toggleSection = (id: HomepageSectionId, visible: boolean) => {
    setSfDraft((prev) => {
      const hidden = new Set(prev.hiddenSections ?? []);
      if (visible) hidden.delete(id);
      else hidden.add(id);
      return { ...prev, hiddenSections: Array.from(hidden) };
    });
  };

  const mainBanner: StorefrontBanner = sfDraft.banners?.[0] ?? {
    id: 'banner-main',
    title: sfDraft.brandName || '',
    subtitle: sfDraft.brandTagline || '',
    ctaLabel: 'Открыть меню',
    imageDesktop: '',
    active: true,
    style: 'hero_gradient',
    ctaAction: 'catalog',
  };

  const updateMainBanner = (patch: Partial<StorefrontBanner>) => {
    setSfDraft((prev) => {
      const list = Array.isArray(prev.banners) && prev.banners.length > 0 ? [...prev.banners] : [mainBanner];
      list[0] = { ...list[0], ...patch, active: true };
      return { ...prev, banners: list };
    });
  };

  const handleSave = () => {
    const nextChannels = brandDraft.socialChannels ?? [];
    const normalizedBrand: BrandSettings = {
      ...brandDraft,
      socialChannels: nextChannels,
      links: syncLegacyLinksFromChannels(nextChannels, brandDraft.links),
    };
    const syncedSf: StorefrontConfig = {
      ...sfDraft,
      brandName: normalizedBrand.brandName.trim() || sfDraft.brandName,
    };
    setBrandSettings(normalizedBrand);
    setStorefrontConfig(syncedSf);
    notifySuccess('Данные бренда и витрины сохранены', 'Изменения сразу применены на сайте');
  };

  const handleReset = () => {
    setBrandDraft(initialBrandNorm);
    setSfDraft(storefrontConfig);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Бренд и витрина
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Название, контакты, соцсети, логотип, главный баннер, порядок секций и тексты страницы акций
          </p>
        </div>

        <div className="flex items-center gap-2">
          {isDirty && (
            <button
              type="button"
              onClick={handleReset}
              className="h-10 rounded-xl px-3.5 text-xs font-semibold transition-opacity hover:opacity-80"
              style={{
                backgroundColor: 'var(--restavo-surface)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-muted)',
              }}
            >
              Отменить
            </button>
          )}
          <button
            type="button"
            disabled={!isDirty}
            onClick={handleSave}
            className="inline-flex h-10 items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-45"
            style={{
              backgroundColor: 'var(--restavo-accent)',
              color: 'var(--restavo-accent-contrast)',
            }}
          >
            <CheckCircleIcon size={15} />
            Сохранить изменения
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div
        className="inline-flex flex-wrap gap-1 rounded-2xl p-1"
        style={{
          backgroundColor: 'var(--restavo-section)',
          border: '1px solid var(--restavo-border)',
        }}
      >
        {(
          [
            { id: 'brand', label: 'Бренд и контакты' },
            { id: 'home', label: 'Главный экран и секции' },
            { id: 'promos', label: 'Страница акций' },
          ] as const
        ).map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className="rounded-xl px-3.5 py-2 text-xs font-semibold transition-all"
              style={{
                backgroundColor: active ? 'var(--restavo-surface)' : 'transparent',
                color: active ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                boxShadow: active ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
              }}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Brand, Contacts, Managed Social Channels, Logo with Live Preview */}
      {tab === 'brand' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <section className="restavo-surface lg:col-span-7 p-5 space-y-5">
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Основные данные и контакты
            </h3>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="bs-brand" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Название компании / ресторана
                </label>
                <input
                  id="bs-brand"
                  type="text"
                  value={brandDraft.brandName}
                  onChange={(e) => {
                    const v = e.target.value;
                    setBrandDraft((prev) => ({ ...prev, brandName: v }));
                    setSfDraft((prev) => ({ ...prev, brandName: v }));
                  }}
                  className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <div>
                <label htmlFor="bs-prefix" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Префикс номеров заказов
                </label>
                <input
                  id="bs-prefix"
                  type="text"
                  maxLength={5}
                  value={brandDraft.orderPrefix}
                  onChange={(e) =>
                    setBrandDraft((prev) => ({ ...prev, orderPrefix: e.target.value.toUpperCase() }))
                  }
                  className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm uppercase outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="bs-tagline" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Слоган / подзаголовок в шапке и футере
                </label>
                <input
                  id="bs-tagline"
                  type="text"
                  value={sfDraft.brandTagline}
                  onChange={(e) => setSfDraft((prev) => ({ ...prev, brandTagline: e.target.value }))}
                  placeholder="Например: Авторская кухня с доставкой за 35 минут"
                  className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <div>
                <label htmlFor="bs-phone" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Телефон поддержки
                </label>
                <input
                  id="bs-phone"
                  type="text"
                  value={brandDraft.supportPhone}
                  onChange={(e) => setBrandDraft((prev) => ({ ...prev, supportPhone: e.target.value }))}
                  className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <div>
                <label htmlFor="bs-email" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Email для гостей
                </label>
                <input
                  id="bs-email"
                  type="email"
                  value={brandDraft.supportEmail}
                  onChange={(e) => setBrandDraft((prev) => ({ ...prev, supportEmail: e.target.value }))}
                  className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
            </div>

            {/* Managed Social Channels Constructor */}
            <div className="space-y-3 pt-4" style={{ borderTop: '1px solid var(--restavo-border)' }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Соцсети и каналы связи
                  </div>
                  <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    На сайте отображаются только включённые каналы с указанной ссылкой
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-40">
                    <ThemedSelect
                      value={newChannelType}
                      onChange={(v) => setNewChannelType(v as SocialChannelType)}
                      options={SOCIAL_CATALOG.map((c) => ({ value: c.type, label: c.defaultLabel }))}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={addSocialChannel}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-opacity hover:opacity-90"
                    style={{
                      backgroundColor: 'var(--restavo-accent)',
                      color: 'var(--restavo-accent-contrast)',
                    }}
                  >
                    <AddCircleIcon size={14} />
                    Добавить
                  </button>
                </div>
              </div>

              {channels.length === 0 ? (
                <div
                  className="rounded-xl p-4 text-center text-xs"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px dashed var(--restavo-border)',
                    color: 'var(--restavo-muted)',
                  }}
                >
                  Соцсети не добавлены. Выберите площадку выше и нажмите «Добавить».
                </div>
              ) : (
                <div className="space-y-2">
                  {channels.map((ch, idx) => {
                    const meta = SOCIAL_CATALOG.find((c) => c.type === ch.type);
                    return (
                      <div
                        key={ch.id}
                        className="flex flex-wrap items-center gap-2 rounded-xl p-2.5"
                        style={{
                          backgroundColor: 'var(--restavo-section)',
                          border: '1px solid var(--restavo-border)',
                        }}
                      >
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveChannel(idx, -1)}
                            aria-label="Выше"
                            className="flex h-6 w-6 items-center justify-center rounded-md disabled:opacity-30"
                            style={{ color: 'var(--restavo-muted)' }}
                          >
                            <AltArrowDownIcon size={13} className="rotate-180" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === channels.length - 1}
                            onClick={() => moveChannel(idx, 1)}
                            aria-label="Ниже"
                            className="flex h-6 w-6 items-center justify-center rounded-md disabled:opacity-30"
                            style={{ color: 'var(--restavo-muted)' }}
                          >
                            <AltArrowDownIcon size={13} />
                          </button>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">{renderSocialIcon(ch.type)}</div>

                        <input
                          type="text"
                          value={ch.label}
                          onChange={(e) =>
                            updateChannels((prev) =>
                              prev.map((item) => (item.id === ch.id ? { ...item, label: e.target.value } : item)),
                            )
                          }
                          aria-label="Подпись кнопки"
                          className="h-8 w-28 rounded-lg px-2 text-xs font-medium outline-none"
                          style={{
                            backgroundColor: 'var(--restavo-surface)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        />

                        <input
                          type="url"
                          value={ch.url}
                          placeholder={meta?.placeholder ?? 'https://...'}
                          onChange={(e) =>
                            updateChannels((prev) =>
                              prev.map((item) => (item.id === ch.id ? { ...item, url: e.target.value } : item)),
                            )
                          }
                          aria-label="Ссылка"
                          className="h-8 min-w-[180px] flex-1 rounded-lg px-2.5 text-xs outline-none"
                          style={{
                            backgroundColor: 'var(--restavo-surface)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        />

                        <Switch
                          size="xs"
                          checked={ch.enabled}
                          onChange={(e) => {
                            const checked = e.currentTarget.checked;
                            updateChannels((prev) =>
                              prev.map((item) => (item.id === ch.id ? { ...item, enabled: checked } : item)),
                            );
                          }}
                        />

                        <button
                          type="button"
                          onClick={() => updateChannels((prev) => prev.filter((item) => item.id !== ch.id))}
                          aria-label="Удалить канал"
                          className="flex h-7 w-7 items-center justify-center rounded-lg text-red-500 transition-opacity hover:opacity-80"
                        >
                          <TrashBinTrashIcon size={15} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* Right: Logo with Live Preview */}
          <section className="restavo-surface lg:col-span-5 p-5 space-y-4">
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Логотип бренда
            </h3>

            {/* Live Preview of how Logo looks on storefront right now */}
            <div
              className="rounded-2xl p-4 space-y-2"
              style={{
                backgroundColor: previewPalette.bg,
                border: `1px solid ${previewPalette.border}`,
              }}
            >
              <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider" style={{ color: previewPalette.muted }}>
                <span>Сейчас на сайте</span>
                <span>{sfDraft.logoUrl ? 'Графический логотип' : 'Текстовый логотип'}</span>
              </div>
              <div className="py-1">
                <BrandNameLockup
                  name={brandDraft.brandName || sfDraft.brandName || 'Ваш ресторан'}
                  tagline={sfDraft.brandTagline}
                  logoUrl={sfDraft.logoUrl}
                  styleVariant={sfDraft.brandNameStyle ?? 'clean_bold'}
                  palette={previewPalette}
                  size="lg"
                />
              </div>
            </div>

            <p className="text-xs leading-relaxed" style={{ color: 'var(--restavo-muted)' }}>
              {sfDraft.logoUrl
                ? 'Загружен графический логотип — он отображается в шапке и футере сайта.'
                : 'Изображение не загружено — сейчас на сайте используется стилизованный текстовый логотип. Загрузите PNG/WebP, чтобы заменить его.'}
            </p>

            <ImageUploadField
              label="Изображение логотипа"
              value={sfDraft.logoUrl ?? ''}
              onChange={(url) => setSfDraft((prev) => ({ ...prev, logoUrl: url }))}
            />
          </section>
        </div>
      )}

      {/* TAB 2: Announcement, Hero Banner (Preview + Text + Style), Homepage Sections Order */}
      {tab === 'home' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <section className="restavo-surface lg:col-span-7 p-5 space-y-5">
            {/* Announcement bar */}
            <div
              className="rounded-2xl p-4 space-y-3"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
              }}
            >
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Плашка объявления в шапке
                </span>
                <Switch
                  checked={Boolean(sfDraft.announcementEnabled)}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    setSfDraft((prev) => ({ ...prev, announcementEnabled: checked }));
                  }}
                />
              </div>
              <input
                type="text"
                value={sfDraft.announcementText}
                onChange={(e) => setSfDraft((prev) => ({ ...prev, announcementText: e.target.value }))}
                placeholder="Например: Скидка 10% на самовывоз и 300 бонусов при первом заказе"
                className="h-10 w-full rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-surface)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            {/* Hero Banner Editor + Live Mini-Preview */}
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Главный баннер витрины
                </h3>
                <p className="text-xs mt-0.5" style={{ color: 'var(--restavo-muted)' }}>
                  Настройте фото, текст, кнопку и стиль отображения баннера на главной странице
                </p>
              </div>

              {/* Live Mini-Preview */}
              <div
                className="relative overflow-hidden rounded-2xl p-5"
                style={{
                  backgroundColor:
                    mainBanner.style === 'split_media' || mainBanner.style === 'compact_banner'
                      ? previewPalette.surface
                      : mainBanner.style === 'dark_spotlight'
                        ? '#111114'
                        : '#19120D',
                  border: `1px solid ${previewPalette.border}`,
                  minHeight: mainBanner.style === 'compact_banner' ? 110 : 168,
                }}
              >
                {mainBanner.imageDesktop && (
                  <img
                    src={mainBanner.imageDesktop}
                    alt="Превью баннера"
                    className={`absolute inset-0 h-full w-full object-cover ${
                      mainBanner.style === 'compact_banner'
                        ? 'opacity-20'
                        : mainBanner.style === 'split_media'
                          ? 'left-auto w-2/5 opacity-95'
                          : 'opacity-60'
                    }`}
                  />
                )}
                {mainBanner.style !== 'split_media' && mainBanner.style !== 'compact_banner' && (
                  <div
                    className="absolute inset-0"
                    style={{
                      background:
                        'linear-gradient(95deg, rgba(16,12,9,0.9) 0%, rgba(16,12,9,0.65) 55%, rgba(16,12,9,0.2) 100%)',
                    }}
                  />
                )}
                <div className="relative z-10 max-w-[65%] space-y-2">
                  <div
                    className="text-lg font-extrabold leading-tight"
                    style={{
                      color:
                        mainBanner.style === 'split_media' || mainBanner.style === 'compact_banner'
                          ? previewPalette.heading
                          : '#FAF7F2',
                    }}
                  >
                    {mainBanner.title?.trim() || brandDraft.brandName || 'Заголовок баннера'}
                  </div>
                  <div
                    className="text-xs font-medium line-clamp-2"
                    style={{
                      color:
                        mainBanner.style === 'split_media' || mainBanner.style === 'compact_banner'
                          ? previewPalette.muted
                          : previewPalette.accent,
                    }}
                  >
                    {mainBanner.subtitle?.trim() || sfDraft.brandTagline || 'Подзаголовок баннера'}
                  </div>
                  <div className="pt-1">
                    <span
                      className="inline-flex h-8 items-center rounded-full px-3.5 text-[11px] font-bold"
                      style={{ backgroundColor: previewPalette.accent, color: previewPalette.accentText }}
                    >
                      {mainBanner.ctaLabel?.trim() || 'Открыть меню'}
                    </span>
                  </div>
                </div>
              </div>

              <ImageUploadField
                label="Фото главного баннера"
                value={mainBanner.imageDesktop ?? ''}
                onChange={(nextUrl) => updateMainBanner({ imageDesktop: nextUrl })}
              />

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="bs-hero-title" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Заголовок баннера
                  </label>
                  <input
                    id="bs-hero-title"
                    type="text"
                    value={mainBanner.title}
                    onChange={(e) => updateMainBanner({ title: e.target.value })}
                    placeholder={brandDraft.brandName || 'Название ресторана'}
                    className="h-10 w-full rounded-xl px-3 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
                <div>
                  <label htmlFor="bs-hero-style" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Стиль баннера
                  </label>
                  <ThemedSelect
                    value={mainBanner.style ?? 'hero_gradient'}
                    onChange={(v) => updateMainBanner({ style: v as HeroBannerStyle })}
                    options={BANNER_STYLE_OPTIONS}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="bs-hero-sub" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Подзаголовок баннера
                  </label>
                  <input
                    id="bs-hero-sub"
                    type="text"
                    value={mainBanner.subtitle}
                    onChange={(e) => updateMainBanner({ subtitle: e.target.value })}
                    placeholder={sfDraft.brandTagline || 'Свежие блюда с доставкой за 45 минут'}
                    className="h-10 w-full rounded-xl px-3 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
                <div>
                  <label htmlFor="bs-hero-cta" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Текст кнопки
                  </label>
                  <input
                    id="bs-hero-cta"
                    type="text"
                    value={mainBanner.ctaLabel}
                    onChange={(e) => updateMainBanner({ ctaLabel: e.target.value })}
                    placeholder="Открыть меню"
                    className="h-10 w-full rounded-xl px-3 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Действие кнопки
                  </label>
                  <ThemedSelect
                    value={mainBanner.ctaAction ?? 'catalog'}
                    onChange={(v) => updateMainBanner({ ctaAction: v as HeroBannerAction })}
                    options={BANNER_ACTION_OPTIONS}
                  />
                </div>
                {(mainBanner.ctaAction ?? 'catalog') === 'custom' && (
                  <div className="sm:col-span-2">
                    <label htmlFor="bs-hero-url" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      Ссылка кнопки (URL)
                    </label>
                    <input
                      id="bs-hero-url"
                      type="text"
                      value={mainBanner.ctaUrl ?? ''}
                      onChange={(e) => updateMainBanner({ ctaUrl: e.target.value })}
                      placeholder="/page/delivery или https://..."
                      className="h-10 w-full rounded-xl px-3 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  </div>
                )}
              </div>
            </div>
          </section>

          <section className="restavo-surface lg:col-span-5 p-5 space-y-3">
            <div>
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Порядок секций главной страницы
              </h3>
              <p className="text-xs mt-0.5" style={{ color: 'var(--restavo-muted)' }}>
                Включайте, скрывайте и меняйте порядок блоков на главной странице сайта
              </p>
            </div>

            <div className="space-y-2">
              {orderedSections.map((secId, idx) => {
                const isVisible = !(sfDraft.hiddenSections ?? []).includes(secId);
                return (
                  <div
                    key={secId}
                    className="flex items-center justify-between gap-3 rounded-xl px-3 py-2.5"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                    }}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveSection(idx, -1)}
                          aria-label="Переместить выше"
                          className="flex h-7 w-7 items-center justify-center rounded-lg transition-opacity hover:opacity-80 disabled:opacity-30"
                          style={{ color: 'var(--restavo-muted)' }}
                        >
                          <AltArrowDownIcon size={15} className="rotate-180" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === orderedSections.length - 1}
                          onClick={() => moveSection(idx, 1)}
                          aria-label="Переместить ниже"
                          className="flex h-7 w-7 items-center justify-center rounded-lg transition-opacity hover:opacity-80 disabled:opacity-30"
                          style={{ color: 'var(--restavo-muted)' }}
                        >
                          <AltArrowDownIcon size={15} />
                        </button>
                      </div>
                      <span
                        className="truncate text-xs font-medium"
                        style={{
                          color: isVisible ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                        }}
                      >
                        {SECTION_LABELS[secId]}
                      </span>
                    </div>

                    <Switch
                      checked={isVisible}
                      onChange={(e) => toggleSection(secId, e.currentTarget.checked)}
                    />
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: Promos Page Texts & Toggles */}
      {tab === 'promos' && (
        <section className="restavo-surface max-w-3xl p-5 space-y-4">
          <div>
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Тексты и блоки страницы акций
            </h3>
            <p className="text-xs mt-0.5" style={{ color: 'var(--restavo-muted)' }}>
              Управляет заголовками и отображаемыми блоками на странице /aktsii
            </p>
          </div>

          <div className="space-y-3">
            <div>
              <label htmlFor="bs-promo-title" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Заголовок страницы акций
              </label>
              <input
                id="bs-promo-title"
                type="text"
                value={promosCfg.title}
                onChange={(e) => updatePromos({ title: e.target.value })}
                className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            <div>
              <label htmlFor="bs-promo-sub" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Подзаголовок
              </label>
              <input
                id="bs-promo-sub"
                type="text"
                value={promosCfg.subtitle}
                onChange={(e) => updatePromos({ subtitle: e.target.value })}
                className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
              {(
                [
                  { key: 'showAutoDiscounts', label: 'Автоскидки' },
                  { key: 'showPromoCodes', label: 'Промокоды' },
                  { key: 'showGiftBlocks', label: 'Подарки от суммы' },
                  { key: 'oneClickApply', label: 'Кнопка в корзину / применить' },
                ] as const
              ).map((toggle) => (
                <div
                  key={toggle.key}
                  className="flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                  }}
                >
                  <span className="text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                    {toggle.label}
                  </span>
                  <Switch
                    checked={Boolean(promosCfg[toggle.key])}
                    onChange={(e) => updatePromos({ [toggle.key]: e.currentTarget.checked })}
                  />
                </div>
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
