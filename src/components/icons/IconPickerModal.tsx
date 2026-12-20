import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal } from '@mantine/core';
import { apiRequest } from '../../api/client';
import type {
  CustomSvgIconRecord,
  IconCatalogSearchItem,
  IconLibraryId,
  IconStyleId,
  SanitizedSvgData,
} from '../../types/icons';
import { ICON_LIBRARIES, ICON_LIBRARY_IDS } from '../../icons/libraryRegistry';
import { SvgAstRenderer } from './SvgAstRenderer';
import { AppIcon } from './AppIcon';
import { ThemedSelect } from '../ui/ThemedSelect';

const RECENT_STORAGE_KEY = 'restavo_icon_picker_recent_v1';
const FAVORITES_STORAGE_KEY = 'restavo_icon_picker_favs_v1';

interface StoredIconRef {
  library: IconLibraryId;
  name: string;
  fullName: string;
  style: IconStyleId;
  svgData: SanitizedSvgData;
}

export type IconPickerSelection =
  | { source: 'library'; library: IconLibraryId; style: IconStyleId; iconName: string; svgData: SanitizedSvgData }
  | { source: 'custom'; customSvgId: string; name: string; svgData: SanitizedSvgData }
  | null;

interface IconPickerModalProps {
  opened: boolean;
  onClose: () => void;
  title?: string;
  initialLibrary?: IconLibraryId | 'all';
  customIcons: CustomSvgIconRecord[];
  onSelect: (selection: IconPickerSelection) => void;
  allowClear?: boolean;
}

function readStoredRefs(key: string): StoredIconRef[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredIconRef[]).slice(0, 36) : [];
  } catch {
    return [];
  }
}

function saveStoredRefs(key: string, list: StoredIconRef[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list.slice(0, 36)));
  } catch {
    // ignore storage quota errors
  }
}

export function IconPickerModal({
  opened,
  onClose,
  title = 'Выбор иконки',
  initialLibrary = 'all',
  customIcons,
  onSelect,
  allowClear = true,
}: IconPickerModalProps) {
  const [tab, setTab] = useState<'catalog' | 'custom' | 'saved'>('catalog');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [libraryFilter, setLibraryFilter] = useState<IconLibraryId | 'all'>(initialLibrary);
  const [styleFilter, setStyleFilter] = useState<IconStyleId | 'all'>('all');
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<IconCatalogSearchItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [recent, setRecent] = useState<StoredIconRef[]>(() => readStoredRefs(RECENT_STORAGE_KEY));
  const [favorites, setFavorites] = useState<StoredIconRef[]>(() => readStoredRefs(FAVORITES_STORAGE_KEY));
  const [highlighted, setHighlighted] = useState<IconPickerSelection>(null);

  useEffect(() => {
    if (opened) {
      setLibraryFilter(initialLibrary);
      setStyleFilter('all');
      setPage(1);
      setHighlighted(null);
    }
  }, [opened, initialLibrary]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
      setPage(1);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [query]);

  const fetchCatalog = useCallback(async () => {
    if (!opened || tab !== 'catalog') return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        q: debouncedQuery,
        library: libraryFilter,
        style: styleFilter,
        page: String(page),
        pageSize: '48',
      });
      const res = await apiRequest<{
        items: IconCatalogSearchItem[];
        total: number;
        page: number;
        totalPages: number;
      }>(`/api/admin/icons/catalog?${qs.toString()}`, { auth: true });
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(Math.max(1, res.totalPages));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить каталог иконок');
    } finally {
      setLoading(false);
    }
  }, [opened, tab, debouncedQuery, libraryFilter, styleFilter, page]);

  useEffect(() => {
    void fetchCatalog();
  }, [fetchCatalog]);

  const styleOptions = useMemo(() => {
    if (libraryFilter === 'all') {
      return [{ value: 'all', label: 'Все стили' }];
    }
    const def = ICON_LIBRARIES[libraryFilter];
    return [
      { value: 'all', label: 'Все стили' },
      ...def.styles.map((s) => ({ value: s.id, label: s.label })),
    ];
  }, [libraryFilter]);

  const favoriteKeys = useMemo(() => new Set(favorites.map((f) => f.fullName)), [favorites]);

  const toggleFavorite = (item: StoredIconRef) => {
    setFavorites((prev) => {
      const exists = prev.some((x) => x.fullName === item.fullName);
      const next = exists
        ? prev.filter((x) => x.fullName !== item.fullName)
        : [item, ...prev.filter((x) => x.fullName !== item.fullName)].slice(0, 36);
      saveStoredRefs(FAVORITES_STORAGE_KEY, next);
      return next;
    });
  };

  const pushRecent = (item: StoredIconRef) => {
    setRecent((prev) => {
      const next = [item, ...prev.filter((x) => x.fullName !== item.fullName)].slice(0, 24);
      saveStoredRefs(RECENT_STORAGE_KEY, next);
      return next;
    });
  };

  const handleConfirmLibraryItem = (item: IconCatalogSearchItem) => {
    pushRecent(item);
    onSelect({
      source: 'library',
      library: item.library,
      style: item.style,
      iconName: item.name,
      svgData: item.svgData,
    });
    onClose();
  };

  const handleConfirmCustomItem = (ci: CustomSvgIconRecord) => {
    onSelect({
      source: 'custom',
      customSvgId: ci.id,
      name: ci.name,
      svgData: ci.svgData,
    });
    onClose();
  };

  const filteredCustomIcons = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return customIcons;
    return customIcons.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.slug.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q),
    );
  }, [customIcons, query]);

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={title}
      size="xl"
      radius="lg"
      centered
      styles={{
        content: {
          backgroundColor: 'var(--restavo-surface)',
          border: '1px solid var(--restavo-border)',
        },
        header: {
          backgroundColor: 'var(--restavo-surface)',
          borderBottom: '1px solid var(--restavo-border)',
          color: 'var(--restavo-heading)',
        },
      }}
    >
      <div className="space-y-4 pt-3">
        {/* Source Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="inline-flex rounded-xl p-1"
            style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
          >
            {(
              [
                { id: 'catalog', label: 'Каталог библиотек (8)' },
                { id: 'custom', label: `Мои SVG (${customIcons.length})` },
                { id: 'saved', label: `Избранное и недавние (${favorites.length + recent.length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
                style={{
                  backgroundColor: tab === t.id ? 'var(--restavo-surface)' : 'transparent',
                  color: tab === t.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                }}
              >
                {t.label}
              </button>
            ))}
          </div>

          {allowClear && (
            <button
              type="button"
              onClick={() => {
                onSelect(null);
                onClose();
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-opacity hover:opacity-80"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-muted)',
              }}
            >
              <AppIcon name="restart" size={13} />
              <span>Сбросить к стандартной</span>
            </button>
          )}
        </div>

        {/* Search & Filters */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
          <div
            className="flex h-10 items-center gap-2 rounded-xl px-3 sm:col-span-6"
            style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
          >
            <AppIcon name="search" size={15} style={{ color: 'var(--restavo-muted)' }} />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Поиск на RU или EN: корзина, доставка, cart, fire…"
              aria-label="Поиск иконок"
              className="w-full bg-transparent text-xs outline-none"
              style={{ color: 'var(--restavo-heading)' }}
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Очистить поиск"
                className="opacity-60 hover:opacity-100"
              >
                <AppIcon name="closeMark" size={13} />
              </button>
            )}
          </div>

          {tab === 'catalog' && (
            <>
              <div className="sm:col-span-3">
                <ThemedSelect
                  size="sm"
                  aria-label="Библиотека иконок"
                  value={libraryFilter}
                  onChange={(val) => {
                    const nextLib = (val || 'all') as IconLibraryId | 'all';
                    setLibraryFilter(nextLib);
                    setStyleFilter('all');
                    setPage(1);
                  }}
                  data={[
                    { value: 'all', label: 'Все 8 библиотек' },
                    ...ICON_LIBRARY_IDS.map((id) => ({
                      value: id,
                      label: ICON_LIBRARIES[id].name,
                    })),
                  ]}
                  allowDeselect={false}
                />
              </div>

              <div className="sm:col-span-3">
                <ThemedSelect
                  size="sm"
                  aria-label="Стиль иконок"
                  value={styleFilter}
                  onChange={(val) => {
                    setStyleFilter((val || 'all') as IconStyleId | 'all');
                    setPage(1);
                  }}
                  data={styleOptions}
                  allowDeselect={false}
                />
              </div>
            </>
          )}
        </div>

        {/* Main Content Grid */}
        {tab === 'catalog' && (
          <div className="space-y-3">
            {error && (
              <div className="rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-600">{error}</div>
            )}

            <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
              <span>
                Найдено: <strong className="font-mono-tabular" style={{ color: 'var(--restavo-heading)' }}>{total.toLocaleString('ru-RU')}</strong>
              </span>
              <span className="font-mono-tabular">
                Страница {page} из {totalPages}
              </span>
            </div>

            {loading ? (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {Array.from({ length: 18 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-20 animate-pulse rounded-xl"
                    style={{ backgroundColor: 'var(--restavo-section)' }}
                  />
                ))}
              </div>
            ) : items.length === 0 ? (
              <div
                className="rounded-2xl py-12 text-center text-xs"
                style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}
              >
                По запросу «{debouncedQuery}» иконки не найдены. Попробуйте другое слово на русском или английском.
              </div>
            ) : (
              <div className="grid max-h-[360px] grid-cols-3 gap-2 overflow-y-auto pr-1 sm:grid-cols-6">
                {items.map((item) => {
                  const isFav = favoriteKeys.has(item.fullName);
                  const isSelected =
                    highlighted?.source === 'library' &&
                    highlighted.library === item.library &&
                    highlighted.iconName === item.name;
                  return (
                    <div
                      key={item.fullName}
                      className="group relative flex flex-col items-center justify-between rounded-xl p-2.5 text-center transition-all"
                      style={{
                        backgroundColor: isSelected ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
                        border: `1px solid ${isSelected ? 'var(--restavo-accent)' : 'var(--restavo-border)'}`,
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => toggleFavorite(item)}
                        aria-label={isFav ? 'Убрать из избранного' : 'В избранное'}
                        className="absolute right-1.5 top-1.5 opacity-60 transition-opacity hover:opacity-100"
                        style={{ color: isFav ? '#F59E0B' : 'var(--restavo-muted)' }}
                      >
                        <AppIcon name="star" size={12} />
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setHighlighted({
                            source: 'library',
                            library: item.library,
                            style: item.style,
                            iconName: item.name,
                            svgData: item.svgData,
                          })
                        }
                        onDoubleClick={() => handleConfirmLibraryItem(item)}
                        className="flex w-full flex-col items-center gap-1.5 pt-1"
                      >
                        <span
                          className="flex h-9 w-9 items-center justify-center rounded-lg"
                          style={{ color: 'var(--restavo-heading)' }}
                        >
                          <SvgAstRenderer data={item.svgData} width={22} height={22} />
                        </span>
                        <span
                          className="w-full truncate text-[10px] font-medium"
                          style={{ color: 'var(--restavo-heading)' }}
                          title={item.fullName}
                        >
                          {item.name}
                        </span>
                        <span className="text-[9px]" style={{ color: 'var(--restavo-muted)' }}>
                          {ICON_LIBRARIES[item.library].shortName}
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex h-8 items-center gap-1 rounded-lg px-3 text-xs font-semibold disabled:opacity-40"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  <AppIcon name="chevronLeft" size={13} />
                  <span>Назад</span>
                </button>
                <span className="font-mono-tabular text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  {page} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages || loading}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex h-8 items-center gap-1 rounded-lg px-3 text-xs font-semibold disabled:opacity-40"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  <span>Вперёд</span>
                  <AppIcon name="chevronRight" size={13} />
                </button>
              </div>
            )}
          </div>
        )}

        {tab === 'custom' && (
          <div>
            {filteredCustomIcons.length === 0 ? (
              <div
                className="rounded-2xl py-12 text-center text-xs"
                style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}
              >
                Пользовательских SVG-иконок пока нет. Загрузите их на вкладке «Пользовательские SVG».
              </div>
            ) : (
              <div className="grid max-h-[360px] grid-cols-3 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-5">
                {filteredCustomIcons.map((ci) => {
                  const isSelected = highlighted?.source === 'custom' && highlighted.customSvgId === ci.id;
                  return (
                    <button
                      key={ci.id}
                      type="button"
                      onClick={() =>
                        setHighlighted({
                          source: 'custom',
                          customSvgId: ci.id,
                          name: ci.name,
                          svgData: ci.svgData,
                        })
                      }
                      onDoubleClick={() => handleConfirmCustomItem(ci)}
                      className="flex flex-col items-center gap-2 rounded-xl p-3 text-center transition-all"
                      style={{
                        backgroundColor: isSelected ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
                        border: `1px solid ${isSelected ? 'var(--restavo-accent)' : 'var(--restavo-border)'}`,
                        color: 'var(--restavo-heading)',
                      }}
                    >
                      <SvgAstRenderer data={ci.svgData} width={24} height={24} />
                      <div className="w-full truncate text-[11px] font-semibold">{ci.name}</div>
                      <div className="w-full truncate font-mono text-[9px]" style={{ color: 'var(--restavo-muted)' }}>
                        custom:{ci.slug}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === 'saved' && (
          <div className="max-h-[360px] space-y-4 overflow-y-auto pr-1">
            <div>
              <div className="mb-2 text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Избранные ({favorites.length})
              </div>
              {favorites.length === 0 ? (
                <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Нажмите на звёздочку в каталоге, чтобы сохранить часто используемые иконки.
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                  {favorites.map((item) => (
                    <button
                      key={item.fullName}
                      type="button"
                      onClick={() =>
                        setHighlighted({
                          source: 'library',
                          library: item.library,
                          style: item.style,
                          iconName: item.name,
                          svgData: item.svgData,
                        })
                      }
                      onDoubleClick={() => handleConfirmLibraryItem(item)}
                      className="flex flex-col items-center gap-1.5 rounded-xl p-2.5"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    >
                      <SvgAstRenderer data={item.svgData} width={20} height={20} />
                      <span className="w-full truncate text-[10px]">{item.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="mb-2 text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Недавно выбранные ({recent.length})
              </div>
              {recent.length === 0 ? (
                <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Здесь появятся последние выбранные иконки.
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                  {recent.map((item) => (
                    <button
                      key={item.fullName}
                      type="button"
                      onClick={() =>
                        setHighlighted({
                          source: 'library',
                          library: item.library,
                          style: item.style,
                          iconName: item.name,
                          svgData: item.svgData,
                        })
                      }
                      onDoubleClick={() => handleConfirmLibraryItem(item)}
                      className="flex flex-col items-center gap-1.5 rounded-xl p-2.5"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    >
                      <SvgAstRenderer data={item.svgData} width={20} height={20} />
                      <span className="w-full truncate text-[10px]">{item.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Preview & Confirm Footer */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3"
          style={{
            backgroundColor: 'var(--restavo-section)',
            border: '1px solid var(--restavo-border)',
          }}
        >
          {highlighted ? (
            <div className="flex items-center gap-3 min-w-0">
              <div
                className="flex items-center gap-2 rounded-xl px-3 py-2"
                style={{ backgroundColor: 'var(--restavo-surface)', color: 'var(--restavo-heading)' }}
              >
                <SvgAstRenderer data={highlighted.svgData} width={16} height={16} />
                <SvgAstRenderer data={highlighted.svgData} width={22} height={22} />
                <SvgAstRenderer data={highlighted.svgData} width={28} height={28} />
              </div>
              <div className="min-w-0">
                <div className="truncate text-xs font-bold" style={{ color: 'var(--restavo-heading)' }}>
                  {highlighted.source === 'custom'
                    ? highlighted.name
                    : `${highlighted.library}:${highlighted.iconName}`}
                </div>
                <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  {highlighted.source === 'custom'
                    ? 'Пользовательский SVG'
                    : `${ICON_LIBRARIES[highlighted.library].name} · ${highlighted.style}`}
                </div>
              </div>
            </div>
          ) : (
            <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Нажмите на иконку для предпросмотра (двойной клик — быстрый выбор)
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-xl px-3.5 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--restavo-surface)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              Отмена
            </button>
            <button
              type="button"
              disabled={!highlighted}
              onClick={() => {
                if (!highlighted) return;
                if (highlighted.source === 'library') {
                  pushRecent({
                    library: highlighted.library,
                    name: highlighted.iconName,
                    fullName: `${highlighted.library}:${highlighted.iconName}`,
                    style: highlighted.style,
                    svgData: highlighted.svgData,
                  });
                }
                onSelect(highlighted);
                onClose();
              }}
              className="h-9 rounded-xl px-4 text-xs font-semibold disabled:opacity-40"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              Применить иконку
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
