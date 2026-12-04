import React, { useMemo, useState } from 'react';
import { Drawer, Switch } from '@mantine/core';
import { AddCircleIcon, CopyIcon } from '../icons/SolarIcons';
import { AppIcon } from '../icons/AppIcon';
import { usePlatform } from '../../context/PlatformContext';
import type { Product, ProductBadge } from '../../types/domain';
import { calculateProductPriceWithModifiers, type SelectedModifiersMap } from '../../utils/commerceEngine';
import { ImageUploadField } from '../common/ImageUploadField';
import { ThemedSelect } from '../ui/ThemedSelect';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';

const BADGE_LABELS: Record<ProductBadge, string> = {
  hit: 'Хит',
  new: 'Новинка',
  spicy: 'Острое',
  veg: 'Вегетарианское',
};

export function ProductsView() {
  const {
    products,
    setProducts,
    categories,
    modifierGroups,
    branches,
    effectiveRole,
    currentManagerBranchIds,
    selectedBranchId,
    notifySuccess,
  } = usePlatform();

  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkPricePercent, setBulkPricePercent] = useState(5);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [drawerTab, setDrawerTab] = useState<'main' | 'price' | 'modifiers' | 'branches'>('main');
  const [previewSelections, setPreviewSelections] = useState<SelectedModifiersMap>({});
  const [inlinePriceEdit, setInlinePriceEdit] = useState<{ id: string; value: string } | null>(null);

  const isManager = effectiveRole === 'BRANCH_MANAGER';
  const activeBranchForManager = selectedBranchId !== 'all' ? selectedBranchId : currentManagerBranchIds[0];

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (categoryFilter !== 'all' && p.categoryId !== categoryFilter) return false;
      if (!q) return true;
      return `${p.name} ${p.shortDescription} ${p.ingredients}`.toLowerCase().includes(q);
    });
  }, [products, categoryFilter, searchQuery]);

  const toggleProductStock = (product: Product) => {
    if (isManager && activeBranchForManager) {
      setProducts((prev) =>
        prev.map((p) => {
          if (p.id !== product.id) return p;
          const exists = p.branchOverrides.some((o) => o.branchId === activeBranchForManager);
          const nextOverrides = exists
            ? p.branchOverrides.map((o) =>
                o.branchId === activeBranchForManager ? { ...o, inStock: !o.inStock } : o,
              )
            : [...p.branchOverrides, { branchId: activeBranchForManager, inStock: !p.inStock }];
          return { ...p, branchOverrides: nextOverrides };
        }),
      );
      notifySuccess('Стоп-лист филиала обновлён', product.name);
      return;
    }

    setProducts((prev) => prev.map((p) => (p.id === product.id ? { ...p, inStock: !p.inStock } : p)));
    notifySuccess(product.inStock ? 'Блюдо поставлено в стоп-лист' : 'Блюдо возвращено в продажу', product.name);
  };

  const getEffectiveInStock = (product: Product): boolean => {
    if (selectedBranchId !== 'all') {
      const ov = product.branchOverrides.find((o) => o.branchId === selectedBranchId);
      return ov ? ov.inStock : product.inStock;
    }
    return product.inStock;
  };

  const handleDuplicate = (product: Product) => {
    const copy: Product = {
      ...product,
      id: `prod-${Date.now()}`,
      name: `${product.name} (копия)`,
      slug: `${product.slug}-copy-${Date.now().toString().slice(-3)}`,
    };
    setProducts((prev) => [copy, ...prev]);
    notifySuccess('Товар продублирован', copy.name);
  };

  const handleInlinePriceCommit = () => {
    if (!inlinePriceEdit) return;
    const numeric = Number(inlinePriceEdit.value);
    if (!Number.isNaN(numeric) && numeric > 0) {
      setProducts((prev) => prev.map((p) => (p.id === inlinePriceEdit.id ? { ...p, price: Math.round(numeric) } : p)));
      notifySuccess('Цена обновлена', `${Math.round(numeric)} ₽`);
    }
    setInlinePriceEdit(null);
  };

  const applyBulkPriceChange = () => {
    const factor = 1 + bulkPricePercent / 100;
    setProducts((prev) =>
      prev.map((p) =>
        selectedIds.includes(p.id) ? { ...p, price: Math.max(10, Math.round((p.price * factor) / 10) * 10) } : p,
      ),
    );
    notifySuccess('Массовое изменение цен', `Обновлено позиций: ${selectedIds.length} (${bulkPricePercent > 0 ? '+' : ''}${bulkPricePercent}%)`);
    setSelectedIds([]);
  };

  const applyBulkStop = (inStock: boolean) => {
    setProducts((prev) => prev.map((p) => (selectedIds.includes(p.id) ? { ...p, inStock } : p)));
    notifySuccess(inStock ? 'Возвращены в продажу' : 'Поставлены в стоп-лист', `Позиций: ${selectedIds.length}`);
    setSelectedIds([]);
  };

  const openNewProductDrawer = () => {
    const defaultCat = categoryFilter !== 'all' ? categoryFilter : categories[0]?.id ?? 'cat-signature';
    const fresh: Product = {
      id: `prod-${Date.now()}`,
      categoryId: defaultCat,
      name: '',
      slug: '',
      shortDescription: '',
      fullDescription: '',
      ingredients: '',
      allergens: [],
      accentGradient: 'linear-gradient(135deg, #1E1B4B 0%, #4F46E5 100%)',
      price: 550,
      weightGrams: 260,
      kcal: 410,
      protein: 18,
      fat: 14,
      carbs: 48,
      badges: ['new'],
      inStock: true,
      modifierGroupIds: [],
      upsellProductIds: [],
      branchOverrides: branches.map((b) => ({ branchId: b.id, inStock: true })),
    };
    setEditingProduct(fresh);
    setDrawerTab('main');
    setPreviewSelections({});
  };

  const saveEditingProduct = () => {
    if (!editingProduct || !editingProduct.name.trim()) return;
    const normalized: Product = {
      ...editingProduct,
      slug:
        editingProduct.slug.trim() ||
        editingProduct.name
          .toLowerCase()
          .replace(/[^a-zа-я0-9]+/gi, '-')
          .replace(/^-|-$/g, ''),
    };
    setProducts((prev) => {
      const exists = prev.some((p) => p.id === normalized.id);
      return exists ? prev.map((p) => (p.id === normalized.id ? normalized : p)) : [normalized, ...prev];
    });
    notifySuccess('Карточка товара сохранена', normalized.name);
    setEditingProduct(null);
  };

  const editingAttachedGroups = useMemo(() => {
    if (!editingProduct) return [];
    return modifierGroups.filter((g) => editingProduct.modifierGroupIds.includes(g.id));
  }, [editingProduct, modifierGroups]);

  const liveModifierPreview = useMemo(() => {
    if (!editingProduct) return null;
    return calculateProductPriceWithModifiers(editingProduct, editingAttachedGroups, previewSelections);
  }, [editingProduct, editingAttachedGroups, previewSelections]);

  return (
    <div className="space-y-5">
      {/* Top action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Меню и стоп-лист
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Инлайн-редактирование цены, мгновенный стоп-лист, дублирование и локальные цены филиалов
          </p>
        </div>

        {!isManager && (
          <button
            type="button"
            onClick={openNewProductDrawer}
            className="inline-flex h-10 items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 whitespace-nowrap"
            style={{
              backgroundColor: 'var(--restavo-accent)',
              color: 'var(--restavo-accent-contrast)',
            }}
          >
            <AddCircleIcon size={17} />
            <span>Добавить блюдо</span>
          </button>
        )}
      </div>

      {/* Main Split: Left Categories (horizontal rail on mobile) + Right Product List */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-5">
        {/* Category Panel */}
        <aside className="restavo-surface h-fit p-3 lg:col-span-3">
          <div className="hidden px-2.5 pb-2 text-xs font-semibold lg:block" style={{ color: 'var(--restavo-muted)' }}>
            Категории
          </div>
          <div className="flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:space-y-0.5 lg:overflow-visible lg:pb-0">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className="flex shrink-0 items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-medium transition-colors lg:w-full"
              style={{
                backgroundColor: categoryFilter === 'all' ? 'var(--restavo-accent-soft)' : 'transparent',
                color: categoryFilter === 'all' ? 'var(--restavo-accent)' : 'var(--restavo-text)',
              }}
            >
              <span>Все позиции</span>
              <span className="font-mono-tabular">{products.length}</span>
            </button>
            {categories.map((cat) => {
              const count = products.filter((p) => p.categoryId === cat.id).length;
              const active = categoryFilter === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryFilter(cat.id)}
                  className="flex shrink-0 items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors lg:w-full"
                  style={{
                    backgroundColor: active ? 'var(--restavo-accent-soft)' : 'transparent',
                    color: active ? 'var(--restavo-accent)' : 'var(--restavo-text)',
                  }}
                >
                  <span className="truncate">{cat.name}</span>
                  <span className="font-mono-tabular shrink-0">{count}</span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right Product List */}
        <div className="restavo-surface overflow-hidden lg:col-span-9">
          <div
            className="flex flex-wrap items-center justify-between gap-3 p-4"
            style={{ borderBottom: '1px solid var(--restavo-border)' }}
          >
            <div
              className="flex min-w-[200px] flex-1 max-w-md items-center gap-2 rounded-xl px-3 py-2"
              style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
            >
              <AppIcon name="search" size={15} style={{ color: 'var(--restavo-muted)' }} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Поиск блюда по названию или составу..."
                aria-label="Поиск блюда"
                className="w-full bg-transparent text-xs outline-none"
                style={{ color: 'var(--restavo-heading)' }}
              />
            </div>

            <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Найдено: <span className="font-mono-tabular font-semibold">{filteredProducts.length}</span>
            </div>
          </div>

          {/* Mobile Touch Card List (zero horizontal overflow on phones) */}
          <div className="divide-y md:hidden" style={{ borderColor: 'var(--restavo-border)' }}>
            {filteredProducts.map((product) => {
              const inStock = getEffectiveInStock(product);
              return (
                <div key={product.id} className="flex items-center gap-3 p-3.5">
                  {product.image ? (
                    <img
                      src={product.image}
                      alt={product.name}
                      className="h-14 w-14 shrink-0 rounded-xl object-cover"
                    />
                  ) : (
                    <div
                      className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl text-xs font-bold text-white"
                      style={{ background: product.accentGradient ?? 'var(--restavo-accent)' }}
                    >
                      {product.weightGrams}г
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      disabled={isManager}
                      onClick={() => {
                        setEditingProduct({ ...product });
                        setDrawerTab('main');
                        setPreviewSelections({});
                      }}
                      className="block w-full truncate text-left text-sm font-semibold"
                      style={{ color: 'var(--restavo-heading)' }}
                    >
                      {product.name}
                    </button>
                    <div className="mt-0.5 flex items-center gap-2 text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      <span className="font-mono-tabular font-bold" style={{ color: 'var(--restavo-heading)' }}>
                        {product.price.toLocaleString('ru-RU')} ₽
                      </span>
                      <span>·</span>
                      <span>{product.weightGrams} г</span>
                      {product.modifierGroupIds.length > 0 && (
                        <>
                          <span>·</span>
                          <span>{product.modifierGroupIds.length} опц.</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Switch
                      size="sm"
                      color="indigo"
                      checked={inStock}
                      onChange={() => toggleProductStock(product)}
                      aria-label={`Наличие ${product.name}`}
                    />
                    <span
                      className="text-[10px] font-semibold"
                      style={{ color: inStock ? '#059669' : '#DC2626' }}
                    >
                      {inStock ? 'В наличии' : 'Стоп'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-xs">
              <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                <tr>
                  {!isManager && (
                    <th className="w-9 px-3 py-3">
                      <ThemedCheckbox
                        checked={filteredProducts.length > 0 && selectedIds.length === filteredProducts.length}
                        onChange={(next) =>
                          setSelectedIds(next ? filteredProducts.map((p) => p.id) : [])
                        }
                      />
                    </th>
                  )}
                  <th className="px-3 py-3 font-medium">Блюдо</th>
                  <th className="whitespace-nowrap px-3 py-3 font-medium">Цена</th>
                  <th className="whitespace-nowrap px-3 py-3 font-medium">Опции</th>
                  <th className="whitespace-nowrap px-3 py-3 font-medium">Наличие</th>
                  {!isManager && <th className="whitespace-nowrap px-3 py-3 text-right font-medium">Действия</th>}
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                {filteredProducts.map((product) => {
                  const inStock = getEffectiveInStock(product);
                  const isEditingPrice = inlinePriceEdit?.id === product.id;

                  return (
                    <tr key={product.id} className="transition-colors">
                      {!isManager && (
                        <td className="px-3 py-3">
                          <ThemedCheckbox
                            checked={selectedIds.includes(product.id)}
                            onChange={(next) =>
                              setSelectedIds((prev) =>
                                next ? [...prev, product.id] : prev.filter((id) => id !== product.id),
                              )
                            }
                          />
                        </td>
                      )}
                      <td className="max-w-[270px] px-3 py-3">
                        <div className="flex items-center gap-2.5">
                          {product.image ? (
                            <img
                              src={product.image}
                              alt={product.name}
                              referrerPolicy="no-referrer"
                              className="h-10 w-12 shrink-0 rounded-lg object-cover"
                            />
                          ) : (
                            <div
                              className="flex h-10 w-12 shrink-0 items-center justify-center rounded-lg text-[10px] font-bold text-white"
                              style={{ background: product.accentGradient ?? 'var(--restavo-accent)' }}
                            >
                              {product.weightGrams}г
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              disabled={isManager}
                              onClick={() => {
                                setEditingProduct({ ...product });
                                setDrawerTab('main');
                                setPreviewSelections({});
                              }}
                              className="block w-full truncate text-left text-[13px] font-semibold hover:underline disabled:no-underline"
                              style={{ color: 'var(--restavo-heading)' }}
                            >
                              {product.name}
                            </button>
                            <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                              {product.weightGrams} г{product.piecesCount ? ` · ${product.piecesCount} шт` : ''} · {product.kcal} ккал
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Inline price edit */}
                      <td className="whitespace-nowrap px-3 py-3">
                        {isEditingPrice && !isManager ? (
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              autoFocus
                              value={inlinePriceEdit.value}
                              onChange={(e) => setInlinePriceEdit({ id: product.id, value: e.target.value })}
                              onBlur={handleInlinePriceCommit}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleInlinePriceCommit();
                                if (e.key === 'Escape') setInlinePriceEdit(null);
                              }}
                              aria-label={`Новая цена для ${product.name}`}
                              className="font-mono-tabular h-7 w-20 rounded-md px-2 text-xs font-semibold outline-none"
                              style={{
                                backgroundColor: 'var(--restavo-section)',
                                border: '1px solid var(--restavo-accent)',
                                color: 'var(--restavo-heading)',
                              }}
                            />
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isManager}
                            onClick={() => setInlinePriceEdit({ id: product.id, value: String(product.price) })}
                            title={isManager ? undefined : 'Нажмите для инлайн-изменения цены'}
                            className="font-mono-tabular text-sm font-semibold hover:underline disabled:no-underline"
                            style={{ color: 'var(--restavo-heading)' }}
                          >
                            {product.price.toLocaleString('ru-RU')} ₽
                          </button>
                        )}
                        {product.oldPrice && (
                          <div className="font-mono-tabular text-[11px] line-through" style={{ color: 'var(--restavo-muted)' }}>
                            {product.oldPrice.toLocaleString('ru-RU')} ₽
                          </div>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-3 py-3" style={{ color: 'var(--restavo-muted)' }}>
                        {product.modifierGroupIds.length > 0 ? (
                          <span>Групп: {product.modifierGroupIds.length}</span>
                        ) : (
                          <span>—</span>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-3 py-3">
                        <div className="flex items-center gap-2">
                          <Switch
                            size="sm"
                            color="indigo"
                            checked={inStock}
                            onChange={() => toggleProductStock(product)}
                            aria-label={`Наличие блюда ${product.name}`}
                          />
                          <span
                            className="text-xs font-semibold"
                            style={{ color: inStock ? '#059669' : '#DC2626' }}
                          >
                            {inStock ? 'В наличии' : 'Стоп'}
                          </span>
                        </div>
                      </td>

                      {!isManager && (
                        <td className="whitespace-nowrap px-3 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleDuplicate(product)}
                              aria-label={`Дублировать ${product.name}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors"
                              style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}
                            >
                              <CopyIcon size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingProduct({ ...product });
                                setDrawerTab('main');
                                setPreviewSelections({});
                              }}
                              className="rounded-lg px-2 py-1 text-xs font-semibold transition-colors hover:opacity-80"
                              style={{ color: 'var(--restavo-accent)' }}
                            >
                              Изменить
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Floating Bulk Action Bar */}
      {selectedIds.length > 0 && !isManager && (
        <div
          className="sticky bottom-16 lg:bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 shadow-lg"
          style={{
            backgroundColor: 'var(--restavo-surface)',
            border: '1px solid var(--restavo-accent)',
          }}
        >
          <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Выбрано блюд: <span className="font-mono-tabular">{selectedIds.length}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                value={bulkPricePercent}
                onChange={(e) => setBulkPricePercent(Number(e.target.value))}
                aria-label="Процент изменения цены"
                className="font-mono-tabular h-8 w-16 rounded-lg px-2 text-xs"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
              <button
                type="button"
                onClick={applyBulkPriceChange}
                className="h-8 rounded-lg px-3 text-xs font-semibold"
                style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
              >
                Изменить цену (%)
              </button>
            </div>
            <button
              type="button"
              onClick={() => applyBulkStop(false)}
              className="h-8 rounded-lg px-3 text-xs font-semibold"
              style={{ backgroundColor: 'rgba(220, 38, 38, 0.12)', color: '#DC2626' }}
            >
              В стоп-лист
            </button>
            <button
              type="button"
              onClick={() => applyBulkStop(true)}
              className="h-8 rounded-lg px-3 text-xs font-semibold"
              style={{ backgroundColor: 'rgba(5, 150, 105, 0.12)', color: '#059669' }}
            >
              Вернуть в продажу
            </button>
          </div>
        </div>
      )}

      {/* Wide 4-Tab Product Editor Drawer */}
      <Drawer
        opened={Boolean(editingProduct)}
        onClose={() => setEditingProduct(null)}
        position="right"
        size="xl"
        title={editingProduct?.name || 'Новое блюдо'}
      >
        {editingProduct && (
          <div className="flex h-full flex-col gap-5 py-2">
            {/* 4 Clean Tabs */}
            <div
              className="inline-flex flex-wrap gap-1 rounded-xl p-1"
              style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
            >
              {(
                [
                  { id: 'main', label: '1. Основное и фото' },
                  { id: 'price', label: '2. Цена, КБЖУ и бейджи' },
                  { id: 'modifiers', label: '3. Модификаторы' },
                  { id: 'branches', label: '4. Филиалы' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDrawerTab(tab.id)}
                  className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
                  style={{
                    backgroundColor: drawerTab === tab.id ? 'var(--restavo-surface)' : 'transparent',
                    color: drawerTab === tab.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {drawerTab === 'main' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="prod-name" className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                      Название блюда
                    </label>
                    <input
                      id="prod-name"
                      type="text"
                      value={editingProduct.name}
                      onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })}
                      className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  </div>
                  <ThemedSelect
                    id="prod-cat"
                    label="Категория"
                    value={editingProduct.categoryId}
                    onChange={(val) => val && setEditingProduct({ ...editingProduct, categoryId: val })}
                    data={categories.map((c) => ({ value: c.id, label: c.name }))}
                    allowDeselect={false}
                  />
                </div>

                <div>
                  <label htmlFor="prod-short" className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                    Краткое описание (витрина)
                  </label>
                  <input
                    id="prod-short"
                    type="text"
                    value={editingProduct.shortDescription}
                    onChange={(e) => setEditingProduct({ ...editingProduct, shortDescription: e.target.value })}
                    className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>

                <div>
                  <label htmlFor="prod-ingredients" className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                    Состав и аллергены
                  </label>
                  <textarea
                    id="prod-ingredients"
                    rows={3}
                    value={editingProduct.ingredients}
                    onChange={(e) => setEditingProduct({ ...editingProduct, ingredients: e.target.value })}
                    className="w-full rounded-xl p-3 text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>

                <ImageUploadField
                  label="Главное фото блюда"
                  description="Загрузите собственное фото с диска — оно сразу появится на витрине после сохранения"
                  value={editingProduct.image}
                  previewShape="landscape"
                  onChange={(nextUrl) => setEditingProduct({ ...editingProduct, image: nextUrl })}
                  onUploaded={() =>
                    notifySuccess('Фото блюда загружено', 'Нажмите «Сохранить блюдо», чтобы опубликовать на витрине')
                  }
                />
              </div>
            )}

            {drawerTab === 'price' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {(
                    [
                      { key: 'price', label: 'Цена (₽)' },
                      { key: 'oldPrice', label: 'Старая цена (₽)' },
                      { key: 'weightGrams', label: 'Вес (г)' },
                      { key: 'kcal', label: 'Ккал' },
                    ] as const
                  ).map((field) => (
                    <div key={field.key}>
                      <label htmlFor={`f-${field.key}`} className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                        {field.label}
                      </label>
                      <input
                        id={`f-${field.key}`}
                        type="number"
                        value={editingProduct[field.key] ?? ''}
                        onChange={(e) =>
                          setEditingProduct({
                            ...editingProduct,
                            [field.key]: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                        className="font-mono-tabular h-10 w-full rounded-xl px-3 text-sm outline-none"
                        style={{
                          backgroundColor: 'var(--restavo-section)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      />
                    </div>
                  ))}
                </div>

                <div>
                  <div className="mb-2 text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                    Отметки блюда
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {(['hit', 'new', 'spicy', 'veg'] as ProductBadge[]).map((badge) => {
                      const active = editingProduct.badges.includes(badge);
                      return (
                        <button
                          key={badge}
                          type="button"
                          onClick={() =>
                            setEditingProduct({
                              ...editingProduct,
                              badges: active
                                ? editingProduct.badges.filter((b) => b !== badge)
                                : [...editingProduct.badges, badge],
                            })
                          }
                          className="rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors"
                          style={{
                            backgroundColor: active ? 'var(--restavo-accent)' : 'var(--restavo-section)',
                            color: active ? 'var(--restavo-accent-contrast)' : 'var(--restavo-text)',
                            border: '1px solid var(--restavo-border)',
                          }}
                        >
                          {BADGE_LABELS[badge]}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {drawerTab === 'modifiers' && (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="space-y-2">
                  <div className="text-xs font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                    Привязанные группы модификаторов
                  </div>
                  {modifierGroups.map((group) => {
                    const checked = editingProduct.modifierGroupIds.includes(group.id);
                    return (
                        <div
                          key={group.id}
                          className="flex items-center justify-between rounded-xl px-3 py-2.5 text-xs"
                          style={{
                            backgroundColor: checked ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
                            border: '1px solid var(--restavo-border)',
                          }}
                        >
                          <ThemedCheckbox
                            checked={checked}
                            label={group.name}
                            description={`Опций: ${group.options.length}`}
                            onChange={(next) =>
                              setEditingProduct({
                                ...editingProduct,
                                modifierGroupIds: next
                                  ? [...editingProduct.modifierGroupIds, group.id]
                                  : editingProduct.modifierGroupIds.filter((id) => id !== group.id),
                              })
                            }
                          />
                        </div>
                    );
                  })}
                </div>

                {/* Live Guest Modifier Calculator Preview */}
                <div className="restavo-section-bg space-y-3 p-4">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      Живой предпросмотр цены гостя
                    </div>
                    <span className="font-mono-tabular text-base font-bold" style={{ color: 'var(--restavo-accent)' }}>
                      {(liveModifierPreview?.unitPrice ?? editingProduct.price).toLocaleString('ru-RU')} ₽
                    </span>
                  </div>
                  {editingAttachedGroups.length === 0 ? (
                    <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      Выберите хотя бы одну группу слева, чтобы проверить пересчёт цены.
                    </div>
                  ) : (
                    editingAttachedGroups.map((g) => (
                      <div key={g.id} className="space-y-1">
                        <div className="text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                          {g.name}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {g.options.map((opt) => {
                            const active = (previewSelections[g.id]?.[opt.id] ?? 0) > 0;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                disabled={!opt.inStock}
                                onClick={() => {
                                  setPreviewSelections((prev) => {
                                    const current = prev[g.id] ?? {};
                                    if (g.type === 'single_required' || g.type === 'single_optional') {
                                      return { ...prev, [g.id]: active ? {} : { [opt.id]: 1 } };
                                    }
                                    return {
                                      ...prev,
                                      [g.id]: { ...current, [opt.id]: active ? 0 : 1 },
                                    };
                                  });
                                }}
                                className="rounded-lg px-2 py-1 text-[11px] font-medium disabled:opacity-40"
                                style={{
                                  backgroundColor: active ? 'var(--restavo-accent)' : 'var(--restavo-surface)',
                                  color: active ? 'var(--restavo-accent-contrast)' : 'var(--restavo-text)',
                                  border: '1px solid var(--restavo-border)',
                                }}
                              >
                                {opt.name}
                                {opt.priceValue > 0 ? ` +${opt.priceValue}₽` : ''}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {drawerTab === 'branches' && (
              <div className="space-y-3">
                <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Управляйте наличием и локальной ценой для каждого филиала. Пустая цена наследует базовую ({editingProduct.price} ₽).
                </p>
                <div className="divide-y rounded-xl" style={{ border: '1px solid var(--restavo-border)' }}>
                  {branches.map((branch) => {
                    const ov = editingProduct.branchOverrides.find((o) => o.branchId === branch.id) ?? {
                      branchId: branch.id,
                      inStock: editingProduct.inStock,
                    };
                    const updateOv = (patch: Partial<typeof ov>) => {
                      const exists = editingProduct.branchOverrides.some((o) => o.branchId === branch.id);
                      const next = exists
                        ? editingProduct.branchOverrides.map((o) => (o.branchId === branch.id ? { ...o, ...patch } : o))
                        : [...editingProduct.branchOverrides, { ...ov, ...patch }];
                      setEditingProduct({ ...editingProduct, branchOverrides: next });
                    };

                    return (
                      <div key={branch.id} className="flex flex-wrap items-center justify-between gap-3 p-3.5 text-xs">
                        <div>
                          <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                            {branch.name}
                          </div>
                          <div style={{ color: 'var(--restavo-muted)' }}>{branch.address}</div>
                        </div>
                        <div className="flex items-center gap-3">
                          <input
                            type="number"
                            placeholder={`${editingProduct.price} ₽`}
                            value={ov.localPrice ?? ''}
                            onChange={(e) =>
                              updateOv({ localPrice: e.target.value ? Number(e.target.value) : undefined })
                            }
                            aria-label={`Локальная цена для ${branch.name}`}
                            className="font-mono-tabular h-8 w-24 rounded-lg px-2 text-xs outline-none"
                            style={{
                              backgroundColor: 'var(--restavo-section)',
                              border: '1px solid var(--restavo-border)',
                              color: 'var(--restavo-heading)',
                            }}
                          />
                          <Switch
                            size="sm"
                            color="indigo"
                            checked={ov.inStock}
                            onChange={() => updateOv({ inStock: !ov.inStock })}
                            aria-label={`Наличие в филиале ${branch.name}`}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Drawer Footer */}
            <div className="mt-auto flex justify-end gap-2 pt-4" style={{ borderTop: '1px solid var(--restavo-border)' }}>
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="h-10 rounded-xl px-4 text-xs font-semibold"
                style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-text)' }}
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={!editingProduct.name.trim()}
                onClick={saveEditingProduct}
                className="h-10 rounded-xl px-5 text-xs font-semibold disabled:opacity-40"
                style={{
                  backgroundColor: 'var(--restavo-accent)',
                  color: 'var(--restavo-accent-contrast)',
                }}
              >
                Сохранить блюдо
              </button>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
