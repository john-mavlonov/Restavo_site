import React, { useEffect, useMemo, useState } from 'react';
import { Switch } from '@mantine/core';
import { usePlatform } from '../../context/PlatformContext';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import { DEFAULT_PROMOS_PAGE_CONFIG } from '../../data/seedData';
import type { BrandSettings, HomepageSectionId, PromosPageConfig, StorefrontConfig } from '../../types/domain';
import { ImageUploadField } from '../common/ImageUploadField';
import { AltArrowDownIcon, CheckCircleIcon } from '../icons/SolarIcons';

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

const SOCIAL_FIELDS = [
  { key: 'telegram', label: 'Telegram', placeholder: 'https://t.me/your_restaurant' },
  { key: 'vk', label: 'ВКонтакте', placeholder: 'https://vk.com/your_restaurant' },
  { key: 'yandexMaps', label: 'Яндекс.Карты', placeholder: 'https://yandex.ru/maps/...' },
  { key: 'twoGis', label: '2ГИС', placeholder: 'https://2gis.ru/...' },
  { key: 'whatsapp', label: 'WhatsApp', placeholder: 'https://wa.me/79001234567' },
] as const;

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

  const [brandDraft, setBrandDraft] = useState<BrandSettings>(brandSettings);
  const [sfDraft, setSfDraft] = useState<StorefrontConfig>(storefrontConfig);

  // Keep drafts synced when server hydration updates live settings (only if clean)
  const isDirty = useMemo(
    () =>
      JSON.stringify(brandDraft) !== JSON.stringify(brandSettings) ||
      JSON.stringify(sfDraft) !== JSON.stringify(storefrontConfig),
    [brandDraft, brandSettings, sfDraft, storefrontConfig],
  );

  useEffect(() => {
    setBrandDraft(brandSettings);
  }, [brandSettings]);

  useEffect(() => {
    setSfDraft(storefrontConfig);
  }, [storefrontConfig]);

  useUnsavedChanges('brand_site_settings', isDirty, 'Настройки бренда и витрины');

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
    const base = Array.isArray(sfDraft.sectionOrder) && sfDraft.sectionOrder.length > 0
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

  const heroImageUrl = sfDraft.banners?.[0]?.imageDesktop ?? '';
  const setHeroImageUrl = (nextUrl: string) => {
    setSfDraft((prev) => {
      const list = Array.isArray(prev.banners) && prev.banners.length > 0 ? [...prev.banners] : [];
      if (list.length === 0) {
        list.push({
          id: 'banner-main',
          title: prev.brandName || 'Главный баннер',
          subtitle: prev.brandTagline || '',
          ctaLabel: 'Открыть меню',
          imageDesktop: nextUrl,
          active: true,
        });
      } else {
        list[0] = { ...list[0], imageDesktop: nextUrl };
      }
      return { ...prev, banners: list };
    });
  };

  const handleSave = () => {
    const syncedSf: StorefrontConfig = {
      ...sfDraft,
      brandName: brandDraft.brandName.trim() || sfDraft.brandName,
    };
    setBrandSettings(brandDraft);
    setStorefrontConfig(syncedSf);
    notifySuccess('Данные бренда и витрины сохранены', 'Изменения сразу применены на сайте');
  };

  const handleReset = () => {
    setBrandDraft(brandSettings);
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
            Название, контакты, соцсети, главный баннер, порядок секций и тексты страницы акций — без риска сломать дизайн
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

      {/* TAB 1: Brand, Contacts, Socials */}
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

            <div className="space-y-3 pt-3" style={{ borderTop: '1px solid var(--restavo-border)' }}>
              <div className="text-xs font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                Соцсети и геосервисы РФ/СНГ
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {SOCIAL_FIELDS.map((social) => (
                  <div key={social.key}>
                    <label
                      htmlFor={`bs-soc-${social.key}`}
                      className="mb-1 block text-[11px]"
                      style={{ color: 'var(--restavo-muted)' }}
                    >
                      {social.label}
                    </label>
                    <input
                      id={`bs-soc-${social.key}`}
                      type="url"
                      value={brandDraft.links?.[social.key] ?? ''}
                      placeholder={social.placeholder}
                      onChange={(e) =>
                        setBrandDraft((prev) => ({
                          ...prev,
                          links: {
                            ...prev.links,
                            [social.key]: e.target.value,
                          },
                        }))
                      }
                      className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="restavo-surface lg:col-span-5 p-5 space-y-4">
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Логотип бренда
            </h3>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--restavo-muted)' }}>
              Отображается в шапке витрины, футере и чеках заказов. Рекомендуется PNG/SVG с прозрачным фоном.
            </p>
            <ImageUploadField
              label="Изображение логотипа"
              value={sfDraft.logoUrl ?? ''}
              onChange={(url) => setSfDraft((prev) => ({ ...prev, logoUrl: url }))}
            />
          </section>
        </div>
      )}

      {/* TAB 2: Announcement, Hero Banner, Homepage Sections Order */}
      {tab === 'home' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <section className="restavo-surface lg:col-span-6 p-5 space-y-5">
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

            <div className="space-y-2">
              <ImageUploadField
                label="Фото главного баннера"
                value={heroImageUrl}
                onChange={setHeroImageUrl}
              />
            </div>
          </section>

          <section className="restavo-surface lg:col-span-6 p-5 space-y-3">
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
