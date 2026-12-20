import React, { useCallback, useEffect, useState } from 'react';
import { Switch } from '@mantine/core';
import { AppIcon } from '../icons/AppIcon';
import { ThemedSelect } from '../ui/ThemedSelect';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';
import { apiV1 } from '../../api/client';
import type {
  CmsMenuItemRecord,
  CmsMenuSlot,
  CmsNavigationMenuRecord,
  CmsRedirectRecord,
  CmsSharedBlockCategory,
  CmsSharedBlockRecord,
} from '../../types/domain';

interface CmsExtrasProps {
  mode: 'redirects' | 'menus' | 'blocks';
  notifySuccess: (title: string, message?: string) => void;
}

const SLOT_LABELS: Record<CmsMenuSlot, string> = {
  desktop: 'Главное меню (Desktop)',
  mobile: 'Мобильное меню',
  footer: 'Подвал (Footer)',
};

const BLOCK_CATEGORY_OPTIONS: { value: CmsSharedBlockCategory; label: string }[] = [
  { value: 'info', label: 'Информация' },
  { value: 'delivery', label: 'Доставка и оплата' },
  { value: 'promo', label: 'Акции и предложения' },
  { value: 'legal', label: 'Юридическая информация' },
  { value: 'contact', label: 'Контакты' },
];

export function CmsExtrasPanels({ mode, notifySuccess }: CmsExtrasProps) {
  // ---------------- REDIRECTS 301/302 ----------------
  const [redirects, setRedirects] = useState<CmsRedirectRecord[]>([]);
  const [loadingRedirects, setLoadingRedirects] = useState(false);
  const [redirectError, setRedirectError] = useState<string | null>(null);
  const [fromPath, setFromPath] = useState('');
  const [toPath, setToPath] = useState('');
  const [statusCode, setStatusCode] = useState<'301' | '302'>('301');
  const [redirectNote, setRedirectNote] = useState('');
  const [savingRedirect, setSavingRedirect] = useState(false);

  // ---------------- NAVIGATION MENUS ----------------
  const [menus, setMenus] = useState<CmsNavigationMenuRecord[]>([]);
  const [activeSlot, setActiveSlot] = useState<CmsMenuSlot>('desktop');
  const [loadingMenus, setLoadingMenus] = useState(false);
  const [savingMenu, setSavingMenu] = useState(false);
  const [menuError, setMenuError] = useState<string | null>(null);

  // ---------------- SHARED BLOCKS ----------------
  const [sharedBlocks, setSharedBlocks] = useState<CmsSharedBlockRecord[]>([]);
  const [loadingBlocks, setLoadingBlocks] = useState(false);
  const [blockError, setBlockError] = useState<string | null>(null);
  const [blockSlug, setBlockSlug] = useState('');
  const [blockTitle, setBlockTitle] = useState('');
  const [blockCategory, setBlockCategory] = useState<CmsSharedBlockCategory>('info');
  const [blockBody, setBlockBody] = useState('');
  const [savingBlock, setSavingBlock] = useState(false);

  const loadRedirects = useCallback(async () => {
    setLoadingRedirects(true);
    setRedirectError(null);
    try {
      const res = await apiV1.listCmsRedirects();
      setRedirects(res.redirects);
    } catch (err) {
      setRedirectError(err instanceof Error ? err.message : 'Не удалось загрузить редиректы');
    } finally {
      setLoadingRedirects(false);
    }
  }, []);

  const loadMenus = useCallback(async () => {
    setLoadingMenus(true);
    setMenuError(null);
    try {
      const res = await apiV1.listCmsMenus();
      setMenus(res.menus);
    } catch (err) {
      setMenuError(err instanceof Error ? err.message : 'Не удалось загрузить меню навигации');
    } finally {
      setLoadingMenus(false);
    }
  }, []);

  const loadSharedBlocks = useCallback(async () => {
    setLoadingBlocks(true);
    setBlockError(null);
    try {
      const res = await apiV1.listCmsSharedBlocks();
      setSharedBlocks(res.blocks);
    } catch (err) {
      setBlockError(err instanceof Error ? err.message : 'Не удалось загрузить общие блоки');
    } finally {
      setLoadingBlocks(false);
    }
  }, []);

  useEffect(() => {
    if (mode === 'redirects') void loadRedirects();
    if (mode === 'menus') void loadMenus();
    if (mode === 'blocks') void loadSharedBlocks();
  }, [mode, loadRedirects, loadMenus, loadSharedBlocks]);

  const handleAddRedirect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fromPath.trim() || !toPath.trim()) return;
    setSavingRedirect(true);
    setRedirectError(null);
    try {
      await apiV1.saveCmsRedirect({
        fromPath: fromPath.trim(),
        toPath: toPath.trim(),
        statusCode: statusCode === '302' ? 302 : 301,
        enabled: true,
        note: redirectNote.trim(),
      });
      setFromPath('');
      setToPath('');
      setRedirectNote('');
      notifySuccess('Редирект сохранён', 'Правило маршрутизации активно на витрине');
      await loadRedirects();
    } catch (err) {
      setRedirectError(err instanceof Error ? err.message : 'Ошибка сохранения редиректа');
    } finally {
      setSavingRedirect(false);
    }
  };

  const handleToggleRedirect = async (item: CmsRedirectRecord, enabled: boolean) => {
    try {
      await apiV1.saveCmsRedirect({
        id: item.id,
        fromPath: item.fromPath,
        toPath: item.toPath,
        statusCode: item.statusCode,
        enabled,
        note: item.note,
      });
      await loadRedirects();
    } catch (err) {
      setRedirectError(err instanceof Error ? err.message : 'Ошибка обновления');
    }
  };

  const handleDeleteRedirect = async (id: string) => {
    try {
      await apiV1.deleteCmsRedirect(id);
      notifySuccess('Редирект удалён');
      await loadRedirects();
    } catch (err) {
      setRedirectError(err instanceof Error ? err.message : 'Ошибка удаления');
    }
  };

  const currentMenu = menus.find((m) => m.slot === activeSlot);

  const updateCurrentMenuItems = (updater: (items: CmsMenuItemRecord[]) => CmsMenuItemRecord[]) => {
    setMenus((prev) =>
      prev.map((m) => (m.slot === activeSlot ? { ...m, items: updater(m.items) } : m)),
    );
  };

  const handleSaveCurrentMenu = async () => {
    if (!currentMenu) return;
    setSavingMenu(true);
    setMenuError(null);
    try {
      await apiV1.saveCmsMenu(activeSlot, {
        title: currentMenu.title,
        items: currentMenu.items.map((it, idx) => ({ ...it, sortOrder: idx + 1 })),
      });
      notifySuccess('Меню сохранено', `${SLOT_LABELS[activeSlot]} обновлено на витрине`);
      await loadMenus();
    } catch (err) {
      setMenuError(err instanceof Error ? err.message : 'Ошибка сохранения меню');
    } finally {
      setSavingMenu(false);
    }
  };

  const handleAddSharedBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!blockSlug.trim() || !blockTitle.trim()) return;
    setSavingBlock(true);
    setBlockError(null);
    try {
      await apiV1.saveCmsSharedBlock({
        slug: blockSlug.trim(),
        title: blockTitle.trim(),
        category: blockCategory,
        enabled: true,
        blocks: blockBody.trim()
          ? [{ id: `blk-${Date.now()}`, type: 'paragraph', body: blockBody.trim() }]
          : [],
      });
      setBlockSlug('');
      setBlockTitle('');
      setBlockBody('');
      notifySuccess('Общий блок создан', 'Блок доступен для переиспользования на страницах');
      await loadSharedBlocks();
    } catch (err) {
      setBlockError(err instanceof Error ? err.message : 'Ошибка сохранения блока');
    } finally {
      setSavingBlock(false);
    }
  };

  const handleDeleteSharedBlock = async (id: string) => {
    try {
      await apiV1.deleteCmsSharedBlock(id);
      notifySuccess('Общий блок удалён');
      await loadSharedBlocks();
    } catch (err) {
      setBlockError(err instanceof Error ? err.message : 'Ошибка удаления блока');
    }
  };

  if (mode === 'redirects') {
    return (
      <div className="space-y-4">
        <form onSubmit={handleAddRedirect} className="restavo-surface p-5 space-y-4">
          <div>
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Редиректы 301 / 302 и защита от битых ссылок
            </h3>
            <p className="text-xs mt-0.5" style={{ color: 'var(--restavo-muted)' }}>
              Неизвестные адреса на витрине возвращают честную страницу 404, если для них не задан редирект.
            </p>
          </div>

          {redirectError && (
            <div
              className="rounded-xl px-3.5 py-2.5 text-xs font-medium"
              style={{ backgroundColor: 'rgba(220,38,38,0.08)', color: '#DC2626', border: '1px solid rgba(220,38,38,0.25)' }}
            >
              {redirectError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <div className="md:col-span-4">
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Старый путь (откуда)
              </label>
              <input
                type="text"
                value={fromPath}
                onChange={(e) => setFromPath(e.target.value)}
                placeholder="/old-promo"
                className="h-10 w-full rounded-xl px-3 text-sm"
                style={{
                  backgroundColor: 'var(--restavo-bg)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>
            <div className="md:col-span-4">
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Новый путь (куда)
              </label>
              <input
                type="text"
                value={toPath}
                onChange={(e) => setToPath(e.target.value)}
                placeholder="/aktsii"
                className="h-10 w-full rounded-xl px-3 text-sm"
                style={{
                  backgroundColor: 'var(--restavo-bg)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>
            <div className="md:col-span-2">
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Код
              </label>
              <ThemedSelect
                size="sm"
                value={statusCode}
                onChange={(v) => setStatusCode(v === '302' ? '302' : '301')}
                data={[
                  { value: '301', label: '301 Постоянный' },
                  { value: '302', label: '302 Временный' },
                ]}
              />
            </div>
            <div className="md:col-span-2 flex items-end">
              <button
                type="submit"
                disabled={savingRedirect}
                className="h-10 w-full rounded-xl px-4 text-xs font-semibold whitespace-nowrap"
                style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
              >
                {savingRedirect ? 'Сохранение…' : 'Добавить'}
              </button>
            </div>
          </div>

          <div>
            <input
              type="text"
              value={redirectNote}
              onChange={(e) => setRedirectNote(e.target.value)}
              placeholder="Комментарий (например: смена URL страницы доставки)"
              className="h-9 w-full rounded-xl px-3 text-xs"
              style={{
                backgroundColor: 'var(--restavo-bg)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-text)',
              }}
            />
          </div>
        </form>

        <div className="restavo-surface p-5">
          {loadingRedirects ? (
            <div className="py-6 text-center text-sm" style={{ color: 'var(--restavo-muted)' }}>
              Загрузка редиректов…
            </div>
          ) : redirects.length === 0 ? (
            <div className="py-8 text-center text-sm" style={{ color: 'var(--restavo-muted)' }}>
              Редиректов пока нет. Добавьте правило выше при смене URL страниц.
            </div>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
              {redirects.map((item) => (
                <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <code className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {item.fromPath}
                      </code>
                      <span style={{ color: 'var(--restavo-muted)' }}>→</span>
                      <code className="font-mono-tabular" style={{ color: 'var(--restavo-accent)' }}>
                        {item.toPath}
                      </code>
                      <span className="font-mono-tabular text-xs" style={{ color: 'var(--restavo-muted)' }}>
                        · HTTP {item.statusCode} · переходов: {item.hitsCount}
                      </span>
                    </div>
                    {item.note && (
                      <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                        {item.note}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <Switch
                      checked={item.enabled}
                      onChange={(e) => void handleToggleRedirect(item, e.currentTarget.checked)}
                      size="sm"
                      color="indigo"
                    />
                    <button
                      type="button"
                      onClick={() => void handleDeleteRedirect(item.id)}
                      className="rounded-lg px-2.5 py-1.5 text-xs font-medium"
                      style={{ color: '#DC2626', border: '1px solid var(--restavo-border)' }}
                    >
                      Удалить
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (mode === 'menus') {
    return (
      <div className="space-y-4">
        <div className="restavo-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Библиотека меню навигации (Desktop / Mobile / Footer)
              </h3>
              <p className="text-xs mt-0.5" style={{ color: 'var(--restavo-muted)' }}>
                Независимые пункты навигации для шапки, мобильного меню и подвала витрины.
              </p>
            </div>
            <div
              className="inline-flex rounded-xl p-1"
              style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
            >
              {(['desktop', 'mobile', 'footer'] as CmsMenuSlot[]).map((slot) => (
                <button
                  key={slot}
                  type="button"
                  onClick={() => setActiveSlot(slot)}
                  className="rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap"
                  style={{
                    backgroundColor: activeSlot === slot ? 'var(--restavo-surface)' : 'transparent',
                    color: activeSlot === slot ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                  }}
                >
                  {SLOT_LABELS[slot]}
                </button>
              ))}
            </div>
          </div>

          {menuError && (
            <div
              className="rounded-xl px-3.5 py-2.5 text-xs font-medium"
              style={{ backgroundColor: 'rgba(220,38,38,0.08)', color: '#DC2626', border: '1px solid rgba(220,38,38,0.25)' }}
            >
              {menuError}
            </div>
          )}

          {loadingMenus || !currentMenu ? (
            <div className="py-6 text-center text-sm" style={{ color: 'var(--restavo-muted)' }}>
              Загрузка меню…
            </div>
          ) : (
            <div className="space-y-3">
              {currentMenu.items.map((item, idx) => (
                <div
                  key={item.id}
                  className="grid grid-cols-1 gap-2.5 rounded-xl p-3 md:grid-cols-12 items-center"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                >
                  <div className="md:col-span-4">
                    <input
                      type="text"
                      value={item.label}
                      onChange={(e) =>
                        updateCurrentMenuItems((arr) =>
                          arr.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)),
                        )
                      }
                      placeholder="Название пункта"
                      className="h-9 w-full rounded-lg px-3 text-sm"
                      style={{
                        backgroundColor: 'var(--restavo-surface)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  </div>
                  <div className="md:col-span-4">
                    <input
                      type="text"
                      value={item.href}
                      onChange={(e) =>
                        updateCurrentMenuItems((arr) =>
                          arr.map((x, i) => (i === idx ? { ...x, href: e.target.value } : x)),
                        )
                      }
                      placeholder="/catalog или /page/delivery"
                      className="h-9 w-full rounded-lg px-3 text-sm font-mono-tabular"
                      style={{
                        backgroundColor: 'var(--restavo-surface)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-text)',
                      }}
                    />
                  </div>
                  <div className="md:col-span-2 flex items-center gap-2">
                    <ThemedCheckbox
                      checked={item.openInNewTab}
                      onChange={(checked) =>
                        updateCurrentMenuItems((arr) =>
                          arr.map((x, i) => (i === idx ? { ...x, openInNewTab: checked } : x)),
                        )
                      }
                      label="Нов. вкладка"
                    />
                  </div>
                  <div className="md:col-span-2 flex items-center justify-end gap-2">
                    <Switch
                      checked={item.enabled}
                      onChange={(e) =>
                        updateCurrentMenuItems((arr) =>
                          arr.map((x, i) => (i === idx ? { ...x, enabled: e.currentTarget.checked } : x)),
                        )
                      }
                      size="sm"
                      color="indigo"
                    />
                    <button
                      type="button"
                      onClick={() => updateCurrentMenuItems((arr) => arr.filter((_, i) => i !== idx))}
                      className="rounded-lg px-2 py-1 text-xs"
                      style={{ color: '#DC2626' }}
                      title="Удалить пункт"
                    >
                      <AppIcon name="delete" size={14} />
                    </button>
                  </div>
                </div>
              ))}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  onClick={() =>
                    updateCurrentMenuItems((arr) => [
                      ...arr,
                      {
                        id: `item-${Date.now()}`,
                        label: 'Новый пункт',
                        href: '/catalog',
                        openInNewTab: false,
                        enabled: true,
                        sortOrder: arr.length + 1,
                      },
                    ])
                  }
                  className="rounded-xl px-3.5 py-2 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  + Добавить пункт меню
                </button>

                <button
                  type="button"
                  disabled={savingMenu}
                  onClick={() => void handleSaveCurrentMenu()}
                  className="rounded-xl px-4 py-2 text-xs font-semibold"
                  style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
                >
                  {savingMenu ? 'Сохранение…' : 'Сохранить меню'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // mode === 'blocks'
  return (
    <div className="space-y-4">
      <form onSubmit={handleAddSharedBlock} className="restavo-surface p-5 space-y-4">
        <div>
          <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Общие контентные блоки (ARC-058)
          </h3>
          <p className="text-xs mt-0.5" style={{ color: 'var(--restavo-muted)' }}>
            Повторно используемые информационные блоки (условия доставки, юридические реквизиты, акции), которые редактируются в одном месте.
          </p>
        </div>

        {blockError && (
          <div
            className="rounded-xl px-3.5 py-2.5 text-xs font-medium"
            style={{ backgroundColor: 'rgba(220,38,38,0.08)', color: '#DC2626', border: '1px solid rgba(220,38,38,0.25)' }}
          >
            {blockError}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="md:col-span-4">
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Название блока
            </label>
            <input
              type="text"
              value={blockTitle}
              onChange={(e) => setBlockTitle(e.target.value)}
              placeholder="Условия бесплатной доставки"
              className="h-10 w-full rounded-xl px-3 text-sm"
              style={{
                backgroundColor: 'var(--restavo-bg)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
          <div className="md:col-span-3">
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Ключ (slug)
            </label>
            <input
              type="text"
              value={blockSlug}
              onChange={(e) => setBlockSlug(e.target.value)}
              placeholder="free-delivery-terms"
              className="h-10 w-full rounded-xl px-3 text-sm font-mono-tabular"
              style={{
                backgroundColor: 'var(--restavo-bg)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-text)',
              }}
            />
          </div>
          <div className="md:col-span-3">
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Категория
            </label>
            <ThemedSelect
              size="sm"
              value={blockCategory}
              onChange={(v) => setBlockCategory((v as CmsSharedBlockCategory) || 'info')}
              data={BLOCK_CATEGORY_OPTIONS}
            />
          </div>
          <div className="md:col-span-2 flex items-end">
            <button
              type="submit"
              disabled={savingBlock}
              className="h-10 w-full rounded-xl px-4 text-xs font-semibold whitespace-nowrap"
              style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
            >
              {savingBlock ? 'Сохранение…' : 'Создать'}
            </button>
          </div>
        </div>

        <div>
          <textarea
            rows={3}
            value={blockBody}
            onChange={(e) => setBlockBody(e.target.value)}
            placeholder="Текст общего контентного блока…"
            className="w-full rounded-xl p-3 text-sm"
            style={{
              backgroundColor: 'var(--restavo-bg)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-text)',
            }}
          />
        </div>
      </form>

      <div className="restavo-surface p-5">
        {loadingBlocks ? (
          <div className="py-6 text-center text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Загрузка общих блоков…
          </div>
        ) : sharedBlocks.length === 0 ? (
          <div className="py-8 text-center text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Общих блоков пока нет. Создайте первый блок выше.
          </div>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
            {sharedBlocks.map((blk) => (
              <div key={blk.id} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      {blk.title}
                    </span>
                    <code className="font-mono-tabular text-xs" style={{ color: 'var(--restavo-accent)' }}>
                      {blk.slug}
                    </code>
                    <span className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      · {BLOCK_CATEGORY_OPTIONS.find((o) => o.value === blk.category)?.label ?? blk.category}
                    </span>
                  </div>
                  {blk.blocks[0]?.body && (
                    <p className="text-xs line-clamp-2" style={{ color: 'var(--restavo-muted)' }}>
                      {blk.blocks[0].body}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void handleDeleteSharedBlock(blk.id)}
                  className="rounded-lg px-2.5 py-1.5 text-xs font-medium"
                  style={{ color: '#DC2626', border: '1px solid var(--restavo-border)' }}
                >
                  Удалить
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
