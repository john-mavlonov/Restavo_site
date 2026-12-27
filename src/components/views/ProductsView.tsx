import React, { useMemo, useState } from 'react';
import { NumericInput } from '../ui/NumericInput';
import { Drawer, Switch } from '@mantine/core';
import { AddCircleIcon, CopyIcon, TrashBinTrashIcon } from '../icons/SolarIcons';
import { AppIcon } from '../icons/AppIcon';
import { usePlatform } from '../../context/PlatformContext';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import type {
  BulkProductExecuteResult,
  BulkProductOperationInput,
  BulkProductOperationType,
  BulkProductPreviewResult,
  EntityDependencyMap,
  Product,
  ProductBadge,
} from '../../types/domain';
import {
  traceEffectiveModifierGroups,
  type SelectedModifiersMap,
} from '../../utils/commerceEngine';
import { ModifierSlotsRenderer } from '../modifiers/ModifierSlotsRenderer';
import { ImageUploadField } from '../common/ImageUploadField';
import { ThemedSelect } from '../ui/ThemedSelect';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';
import { ThemedDatePicker } from '../ui/ThemedDatePicker';
import { TimeWheelInput } from '../ui/TimeWheelInput';
import { CatalogMerchandisingHub, type CatalogMerchandisingTab } from './CatalogMerchandisingHub';
import { apiV1 } from '../../api/client';
import { notifyError } from '../../utils/toastBus';

const BADGE_LABELS: Record<ProductBadge, string> = {
  hit: 'Хит',
  new: 'Новинка',
  spicy: 'Острое',
  veg: 'Вегетарианское',
};

const BULK_OP_OPTIONS: { value: BulkProductOperationType; label: string }[] = [
  { value: 'adjust_price_percent', label: 'Изменить цену на процент (%)' },
  { value: 'set_price', label: 'Установить фиксированную цену (₽)' },
  { value: 'set_category', label: 'Перенести в другую категорию' },
  { value: 'set_in_stock', label: 'Глобальный стоп-лист / наличие' },
  { value: 'set_branch_stock', label: 'Наличие в конкретном филиале' },
  { value: 'add_badge', label: 'Добавить бейдж' },
  { value: 'remove_badge', label: 'Убрать бейдж' },
  { value: 'assign_modifier_group', label: 'Привязать группу модификаторов' },
  { value: 'remove_modifier_group', label: 'Отвязать группу модификаторов' },
  { value: 'delete_products', label: 'Удалить выбранные блюда (управляемо)' },
];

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
    refreshAdminWorkspace,
  } = usePlatform();

  const [activeCatalogTab, setActiveCatalogTab] = usePersistedTab<
    'products' | CatalogMerchandisingTab
  >({
    storageKey: 'products_catalog_tab',
    queryParam: 'tab',
    defaultValue: 'products',
  });
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkPricePercent, setBulkPricePercent] = useState(5);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const isProductDirty = useMemo(() => {
    if (!editingProduct) return false;
    const orig = products.find((p) => p.id === editingProduct.id);
    if (!orig) return Boolean(editingProduct.name.trim());
    return JSON.stringify(editingProduct) !== JSON.stringify(orig);
  }, [editingProduct, products]);
  useUnsavedChanges('products_editor', isProductDirty, `Карточка товара «${editingProduct?.name || 'Новый товар'}»`);
  const [drawerTab, setDrawerTab] = useState<'main' | 'price' | 'modifiers' | 'branches'>('main');
  const [previewSelections, setPreviewSelections] = useState<SelectedModifiersMap>({});
  const [simBranchId, setSimBranchId] = useState<string>('all');
  const [simVariantId, setSimVariantId] = useState<string>('');
  const [inlinePriceEdit, setInlinePriceEdit] = useState<{ id: string; value: string } | null>(null);

  // Governed product deletion drawer state (ARC-067)
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [deleteDeps, setDeleteDeps] = useState<EntityDependencyMap | null>(null);
  const [deleteDepsLoading, setDeleteDepsLoading] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Server-side bulk operations drawer state (ARC-070)
  const [bulkDrawerOpen, setBulkDrawerOpen] = useState(false);
  const [bulkOp, setBulkOp] = useState<BulkProductOperationType>('adjust_price_percent');
  const [bulkPercent, setBulkPercent] = useState<number>(10);
  const [bulkRoundStep, setBulkRoundStep] = useState<'1' | '5' | '10' | '50'>('10');
  const [bulkPriceValue, setBulkPriceValue] = useState<number>(590);
  const [bulkCategoryId, setBulkCategoryId] = useState<string>('');
  const [bulkInStockVal, setBulkInStockVal] = useState<'true' | 'false'>('false');
  const [bulkBranchId, setBulkBranchId] = useState<string>('');
  const [bulkBadge, setBulkBadge] = useState<ProductBadge>('hit');
  const [bulkModGroupId, setBulkModGroupId] = useState<string>('');
  const [bulkPreview, setBulkPreview] = useState<BulkProductPreviewResult | null>(null);
  const [bulkReport, setBulkReport] = useState<BulkProductExecuteResult | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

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

  const openGovernedDelete = async (product: Product) => {
    setDeleteTarget(product);
    setDeleteDeps(null);
    setDeleteDepsLoading(true);
    try {
      const res = await apiV1.getProductDependencies(product.id);
      setDeleteDeps(res.dependencies);
    } catch (err) {
      notifyError('Не удалось проверить зависимости', err instanceof Error ? err.message : undefined);
    } finally {
      setDeleteDepsLoading(false);
    }
  };

  const confirmGovernedDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      const res = await apiV1.deleteProductGoverned(deleteTarget.id);
      await refreshAdminWorkspace();
      setSelectedIds((prev) => prev.filter((id) => id !== deleteTarget.id));
      notifySuccess(
        'Блюдо удалено',
        res.preservedOrdersCount > 0
          ? `«${deleteTarget.name}» удалено. Снимки в ${res.preservedOrdersCount} исторических заказах сохранены`
          : `«${deleteTarget.name}» удалено из каталога`,
      );
      setDeleteTarget(null);
      setDeleteDeps(null);
    } catch (err) {
      notifyError('Ошибка удаления блюда', err instanceof Error ? err.message : undefined);
    } finally {
      setDeleteBusy(false);
    }
  };

  const buildBulkPayload = (): BulkProductOperationInput => {
    const base: BulkProductOperationInput = {
      operation: bulkOp,
      productIds: selectedIds,
    };
    if (bulkOp === 'adjust_price_percent') {
      base.percent = bulkPercent;
      base.roundStep = Number(bulkRoundStep) as 1 | 5 | 10 | 50;
    } else if (bulkOp === 'set_price') {
      base.price = bulkPriceValue;
    } else if (bulkOp === 'set_category') {
      base.categoryId = bulkCategoryId || categories[0]?.id || '';
    } else if (bulkOp === 'set_in_stock') {
      base.inStock = bulkInStockVal === 'true';
    } else if (bulkOp === 'set_branch_stock') {
      base.branchId = bulkBranchId || branches[0]?.id || '';
      base.inStock = bulkInStockVal === 'true';
    } else if (bulkOp === 'add_badge' || bulkOp === 'remove_badge') {
      base.badge = bulkBadge;
    } else if (bulkOp === 'assign_modifier_group' || bulkOp === 'remove_modifier_group') {
      base.modifierGroupId = bulkModGroupId || modifierGroups[0]?.id || '';
    }
    return base;
  };

  const openBulkDrawer = (presetOp?: BulkProductOperationType) => {
    if (presetOp) setBulkOp(presetOp);
    if (!bulkCategoryId && categories[0]) setBulkCategoryId(categories[0].id);
    if (!bulkBranchId && branches[0]) setBulkBranchId(branches[0].id);
    if (!bulkModGroupId && modifierGroups[0]) setBulkModGroupId(modifierGroups[0].id);
    setBulkPreview(null);
    setBulkReport(null);
    setBulkDrawerOpen(true);
  };

  const handleBulkPreview = async () => {
    if (selectedIds.length === 0) return;
    setBulkBusy(true);
    setBulkReport(null);
    try {
      const res = await apiV1.previewBulkProductOp(buildBulkPayload());
      setBulkPreview(res.preview);
    } catch (err) {
      notifyError('Ошибка предпросмотра операции', err instanceof Error ? err.message : undefined);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkExecute = async () => {
    if (selectedIds.length === 0) return;
    setBulkBusy(true);
    try {
      const res = await apiV1.executeBulkProductOp(buildBulkPayload());
      setBulkReport(res.result);
      await refreshAdminWorkspace();
      notifySuccess(
        'Массовая операция завершена',
        `Успешно: ${res.result.succeededCount}, ошибок: ${res.result.failedCount}`,
      );
      if (bulkOp === 'delete_products' && res.result.succeededCount > 0) {
        setSelectedIds([]);
      }
    } catch (err) {
      notifyError('Ошибка выполнения массовой операции', err instanceof Error ? err.message : undefined);
    } finally {
      setBulkBusy(false);
    }
  };

  const applyBulkPriceChange = () => {
    setBulkPercent(bulkPricePercent);
    openBulkDrawer('adjust_price_percent');
  };

  const applyBulkStop = (inStock: boolean) => {
    setBulkInStockVal(inStock ? 'true' : 'false');
    openBulkDrawer('set_in_stock');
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

  const editingCategory = useMemo(
    () => (editingProduct ? categories.find((c) => c.id === editingProduct.categoryId) ?? null : null),
    [editingProduct, categories],
  );

  const effectiveSimBranchId = simBranchId !== 'all' ? simBranchId : undefined;

  const editingInheritanceTrace = useMemo(() => {
    if (!editingProduct) return [];
    return traceEffectiveModifierGroups(
      editingProduct,
      editingCategory,
      modifierGroups,
      simVariantId || undefined,
      effectiveSimBranchId,
    );
  }, [editingProduct, editingCategory, modifierGroups, simVariantId, effectiveSimBranchId]);

  const editingEffectiveGroups = useMemo(
    () => editingInheritanceTrace.filter((t) => !t.excludedAt).map((t) => t.group),
    [editingInheritanceTrace],
  );

  const editingSimBasePrice = useMemo(() => {
    if (!editingProduct) return 0;
    if (effectiveSimBranchId) {
      const ov = editingProduct.branchOverrides.find((o) => o.branchId === effectiveSimBranchId);
      if (typeof ov?.localPrice === 'number' && ov.localPrice > 0) return ov.localPrice;
    }
    return editingProduct.price;
  }, [editingProduct, effectiveSimBranchId]);

  return (
    <div className="space-y-5">
      {/* Top action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Меню, подборки и каталог
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Управление блюдами, автоподборками, рекомендациями, массовыми операциями и импортом/экспортом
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

      {activeCatalogTab !== 'products' ? (
        <CatalogMerchandisingHub activeTab={activeCatalogTab} />
      ) : (
        <>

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
                            <NumericInput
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
                              onClick={() => openGovernedDelete(product)}
                              aria-label={`Удалить ${product.name}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors"
                              style={{ backgroundColor: 'rgba(220, 38, 38, 0.1)', color: '#DC2626' }}
                            >
                              <TrashBinTrashIcon size={14} />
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
              <NumericInput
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
                Цена (%) с Preview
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
            <button
              type="button"
              onClick={() => openBulkDrawer()}
              className="h-8 rounded-lg px-3 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--restavo-section)',
                color: 'var(--restavo-heading)',
                border: '1px solid var(--restavo-border)',
              }}
            >
              Все массовые операции…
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

                {/* ARC-066 / ARC-071 / ARC-074: Lifecycle, Global Hard Block & Timed Stop */}
                <div
                  className="rounded-xl p-3.5 space-y-3"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                >
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <ThemedSelect
                      id="prod-lifecycle"
                      label="Жизненный цикл"
                      size="sm"
                      value={editingProduct.lifecycleStatus ?? 'published'}
                      onChange={(val) =>
                        val &&
                        setEditingProduct({
                          ...editingProduct,
                          lifecycleStatus: val as Product['lifecycleStatus'],
                        })
                      }
                      data={[
                        { value: 'published', label: 'Опубликован на витрине' },
                        { value: 'draft', label: 'Черновик (скрыт)' },
                        { value: 'unpublished', label: 'Снят с публикации' },
                        { value: 'archived', label: 'В архиве' },
                      ]}
                      allowDeselect={false}
                    />
                    <div>
                      <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                        Временный стоп до (автоснятие)
                      </label>
                      <div className="flex items-center gap-1.5">
                        <ThemedDatePicker
                          aria-label="Дата автоснятия стопа"
                          size="sm"
                          placeholder="Дата"
                          value={editingProduct.stopUntil ? editingProduct.stopUntil.slice(0, 10) : ''}
                          onChange={(isoDate) => {
                            if (!isoDate) {
                              setEditingProduct({ ...editingProduct, stopUntil: null });
                              return;
                            }
                            const timePart = editingProduct.stopUntil
                              ? editingProduct.stopUntil.slice(11, 16)
                              : '12:00';
                            setEditingProduct({
                              ...editingProduct,
                              stopUntil: new Date(`${isoDate}T${timePart}`).toISOString(),
                            });
                          }}
                          className="h-[38px] flex-1"
                        />
                        <div className="w-[110px] shrink-0">
                          <TimeWheelInput
                            aria-label="Время автоснятия стопа"
                            value={editingProduct.stopUntil ? editingProduct.stopUntil.slice(11, 16) : ''}
                            placeholder="12:00"
                            clearable
                            onChange={(timeVal) => {
                              const datePart =
                                editingProduct.stopUntil?.slice(0, 10) ||
                                new Date().toISOString().slice(0, 10);
                              if (!timeVal) {
                                setEditingProduct({ ...editingProduct, stopUntil: null });
                                return;
                              }
                              setEditingProduct({
                                ...editingProduct,
                                stopUntil: new Date(`${datePart}T${timeVal}`).toISOString(),
                              });
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div>
                      <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        Глобальный запрет продажи (Hard Block)
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        Блокирует заказ во всех филиалах; локальное «Доступно» не может его обойти
                      </div>
                    </div>
                    <Switch
                      size="sm"
                      color="red"
                      checked={Boolean(editingProduct.hardBlock)}
                      onChange={(e) =>
                        setEditingProduct({ ...editingProduct, hardBlock: e.currentTarget.checked })
                      }
                    />
                  </div>
                  {editingProduct.hardBlock && (
                    <input
                      type="text"
                      value={editingProduct.hardBlockReason ?? ''}
                      onChange={(e) => setEditingProduct({ ...editingProduct, hardBlockReason: e.target.value })}
                      placeholder="Причина запрета продажи (видна в диагностике и на витрине)"
                      className="h-9 w-full rounded-lg px-3 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-surface)',
                        border: '1px solid rgba(220, 38, 38, 0.35)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  )}
                </div>

                {/* ARC-076: Typed Product Attributes */}
                <div
                  className="rounded-xl p-3.5 space-y-2.5"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      Характеристики блюда
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setEditingProduct({
                          ...editingProduct,
                          attributes: [
                            ...(editingProduct.attributes ?? []),
                            { key: `attr_${Date.now()}`, label: '', value: '', unit: '' },
                          ],
                        })
                      }
                      className="rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                      style={{
                        backgroundColor: 'var(--restavo-surface)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-accent)',
                      }}
                    >
                      + Характеристика
                    </button>
                  </div>
                  {(editingProduct.attributes ?? []).map((attr, idx) => (
                    <div key={attr.key} className="grid grid-cols-12 gap-2 items-center">
                      <input
                        type="text"
                        value={attr.label}
                        onChange={(e) => {
                          const next = [...(editingProduct.attributes ?? [])];
                          next[idx] = { ...attr, label: e.target.value };
                          setEditingProduct({ ...editingProduct, attributes: next });
                        }}
                        placeholder="Параметр (напр. Острота)"
                        className="col-span-5 h-8 rounded-lg px-2.5 text-xs outline-none"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      />
                      <input
                        type="text"
                        value={attr.value}
                        onChange={(e) => {
                          const next = [...(editingProduct.attributes ?? [])];
                          next[idx] = { ...attr, value: e.target.value };
                          setEditingProduct({ ...editingProduct, attributes: next });
                        }}
                        placeholder="Значение"
                        className="col-span-4 h-8 rounded-lg px-2.5 text-xs outline-none"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-text)',
                        }}
                      />
                      <input
                        type="text"
                        value={attr.unit ?? ''}
                        onChange={(e) => {
                          const next = [...(editingProduct.attributes ?? [])];
                          next[idx] = { ...attr, unit: e.target.value || undefined };
                          setEditingProduct({ ...editingProduct, attributes: next });
                        }}
                        placeholder="Ед."
                        className="col-span-2 h-8 rounded-lg px-2 text-xs outline-none"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-muted)',
                        }}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setEditingProduct({
                            ...editingProduct,
                            attributes: (editingProduct.attributes ?? []).filter((_, i) => i !== idx),
                          })
                        }
                        className="col-span-1 text-center text-xs"
                        style={{ color: '#DC2626' }}
                        title="Удалить"
                      >
                        ×
                      </button>
                    </div>
                  ))}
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
                      { key: 'piecesCount', label: 'Кол-во (шт.)' },
                    ] as const
                  ).map((field) => (
                    <div key={field.key}>
                      <label htmlFor={`f-${field.key}`} className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                        {field.label}
                      </label>
                      <NumericInput allowEmpty
                        id={`f-${field.key}`}
                        min={0}
                        value={editingProduct[field.key] ?? ''}
                        onChange={(e) =>
                          setEditingProduct({
                            ...editingProduct,
                            [field.key]: e.target.value !== '' ? Number(e.target.value) : undefined,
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
                    Пищевая ценность (КБЖУ)
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {(
                      [
                        { key: 'kcal', label: 'Энергия (ккал)' },
                        { key: 'protein', label: 'Белки (г)' },
                        { key: 'fat', label: 'Жиры (г)' },
                        { key: 'carbs', label: 'Углеводы (г)' },
                      ] as const
                    ).map((field) => (
                      <div key={field.key}>
                        <label htmlFor={`f-${field.key}`} className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                          {field.label}
                        </label>
                        <NumericInput allowEmpty
                          id={`f-${field.key}`}
                          min={0}
                          step="0.1"
                          value={editingProduct[field.key] ?? ''}
                          onChange={(e) =>
                            setEditingProduct({
                              ...editingProduct,
                              [field.key]: e.target.value !== '' ? Number(e.target.value) : 0,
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
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div className="space-y-2 lg:col-span-5">
                  <div className="text-xs font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                    Группы модификаторов блюда (наследование + прямая привязка)
                  </div>
                  {modifierGroups.map((group) => {
                    const checked = editingProduct.modifierGroupIds.includes(group.id);
                    const inheritedFromCategory = Boolean(
                      editingCategory?.groupModifierIds?.includes(group.id),
                    );
                    return (
                      <div
                        key={group.id}
                        className="flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-xs"
                        style={{
                          backgroundColor:
                            checked || inheritedFromCategory
                              ? 'var(--restavo-accent-soft)'
                              : 'var(--restavo-section)',
                          border: '1px solid var(--restavo-border)',
                        }}
                      >
                        <ThemedCheckbox
                          checked={checked}
                          label={group.name}
                          description={
                            inheritedFromCategory
                              ? `Опций: ${group.options.length} · унаследовано от категории`
                              : `Опций: ${group.options.length}`
                          }
                          onChange={(next) =>
                            setEditingProduct({
                              ...editingProduct,
                              modifierGroupIds: next
                                ? [...editingProduct.modifierGroupIds, group.id]
                                : editingProduct.modifierGroupIds.filter((id) => id !== group.id),
                            })
                          }
                        />
                        {inheritedFromCategory && (
                          <span
                            className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                            style={{
                              backgroundColor: 'var(--restavo-surface)',
                              color: 'var(--restavo-accent)',
                            }}
                          >
                            Категория
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Live Branch & Variant Modifier Simulator with Provenance (ARC-081, ARC-088) */}
                <div className="restavo-section-bg space-y-3 p-4 lg:col-span-7">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        Симулятор модификаторов (филиал, вариант, наследование)
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        Показывает происхождение групп (Категория / Товар / Вариант) и единый расчёт цены и КБЖУ
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPreviewSelections({})}
                      className="h-7 rounded-lg px-2.5 text-[11px] font-medium"
                      style={{
                        backgroundColor: 'var(--restavo-surface)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-text)',
                      }}
                    >
                      Сбросить
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <ThemedSelect
                      size="xs"
                      label="Филиал симуляции"
                      value={simBranchId}
                      onChange={(val) => setSimBranchId(val || 'all')}
                      data={[
                        { value: 'all', label: 'Базовый (без локальных цен)' },
                        ...branches.map((b) => ({ value: b.id, label: b.name })),
                      ]}
                      allowDeselect={false}
                    />
                    {editingProduct.variants && editingProduct.variants.length > 0 && (
                      <ThemedSelect
                        size="xs"
                        label="Вариант блюда"
                        value={simVariantId}
                        onChange={(val) => setSimVariantId(val || '')}
                        data={[
                          { value: '', label: 'Базовый вариант' },
                          ...editingProduct.variants.map((v) => ({ value: v.id, label: v.name })),
                        ]}
                        allowDeselect={false}
                      />
                    )}
                  </div>

                  {editingEffectiveGroups.length === 0 ? (
                    <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      Выберите хотя бы одну группу слева или привяжите группу к категории блюда, чтобы проверить пересчёт.
                    </div>
                  ) : (
                    <ModifierSlotsRenderer
                      baseProduct={editingProduct}
                      groups={editingEffectiveGroups}
                      selections={previewSelections}
                      onSelectionsChange={setPreviewSelections}
                      branchId={effectiveSimBranchId}
                      branchLocalPrice={editingSimBasePrice}
                      variantId={simVariantId || undefined}
                      inheritanceTrace={editingInheritanceTrace}
                    />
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

                    const currentMode = ov.availabilityMode ?? (ov.inStock ? 'available' : 'stop');

                    return (
                      <div key={branch.id} className="space-y-2 p-3.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                              {branch.name}
                            </div>
                            <div style={{ color: 'var(--restavo-muted)' }}>{branch.address}</div>
                          </div>
                          <div className="w-40">
                            <ThemedSelect
                              size="xs"
                              value={currentMode}
                              onChange={(val) => {
                                const nextMode = (val as 'inherit' | 'available' | 'stop') || 'inherit';
                                updateOv({
                                  availabilityMode: nextMode,
                                  inStock: nextMode === 'stop' ? false : nextMode === 'available' ? true : editingProduct.inStock,
                                });
                              }}
                              data={[
                                { value: 'inherit', label: 'Наследовать' },
                                { value: 'available', label: 'Доступно' },
                                { value: 'stop', label: 'В стопе' },
                              ]}
                              allowDeselect={false}
                            />
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <NumericInput allowEmpty
                            placeholder={`Цена: ${editingProduct.price} ₽`}
                            value={ov.localPrice ?? ''}
                            onChange={(e) =>
                              updateOv({ localPrice: e.target.value ? Number(e.target.value) : undefined })
                            }
                            aria-label={`Локальная цена для ${branch.name}`}
                            className="font-mono-tabular h-8 w-28 rounded-lg px-2 text-xs outline-none"
                            style={{
                              backgroundColor: 'var(--restavo-section)',
                              border: '1px solid var(--restavo-border)',
                              color: 'var(--restavo-heading)',
                            }}
                          />
                          <NumericInput allowEmpty
                            placeholder={`Старая: ${editingProduct.oldPrice ?? '—'} ₽`}
                            value={ov.localOldPrice ?? ''}
                            onChange={(e) =>
                              updateOv({ localOldPrice: e.target.value ? Number(e.target.value) : undefined })
                            }
                            aria-label={`Локальная старая цена для ${branch.name}`}
                            className="font-mono-tabular h-8 w-32 rounded-lg px-2 text-xs outline-none"
                            style={{
                              backgroundColor: 'var(--restavo-section)',
                              border: '1px solid var(--restavo-border)',
                              color: 'var(--restavo-muted)',
                            }}
                          />
                          {currentMode === 'stop' && (
                            <div className="flex items-center gap-1.5">
                              <ThemedDatePicker
                                aria-label={`Дата автоснятия стопа для ${branch.name}`}
                                size="xs"
                                placeholder="До даты"
                                value={ov.stopUntil ? ov.stopUntil.slice(0, 10) : ''}
                                onChange={(isoDate) => {
                                  if (!isoDate) {
                                    updateOv({ stopUntil: null });
                                    return;
                                  }
                                  const timePart = ov.stopUntil ? ov.stopUntil.slice(11, 16) : '12:00';
                                  updateOv({ stopUntil: new Date(`${isoDate}T${timePart}`).toISOString() });
                                }}
                                className="h-8 min-w-[132px]"
                              />
                              <div className="w-[96px] shrink-0">
                                <TimeWheelInput
                                  aria-label={`Время автоснятия стопа для ${branch.name}`}
                                  value={ov.stopUntil ? ov.stopUntil.slice(11, 16) : ''}
                                  placeholder="12:00"
                                  clearable
                                  onChange={(timeVal) => {
                                    if (!timeVal) {
                                      updateOv({ stopUntil: null });
                                      return;
                                    }
                                    const datePart =
                                      ov.stopUntil?.slice(0, 10) || new Date().toISOString().slice(0, 10);
                                    updateOv({ stopUntil: new Date(`${datePart}T${timeVal}`).toISOString() });
                                  }}
                                />
                              </div>
                            </div>
                          )}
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

      {/* Governed Product Delete Drawer (ARC-067) */}
      <Drawer
        opened={Boolean(deleteTarget)}
        onClose={() => {
          if (!deleteBusy) {
            setDeleteTarget(null);
            setDeleteDeps(null);
          }
        }}
        position="right"
        size="md"
        title={deleteTarget ? `Удаление: ${deleteTarget.name}` : 'Удаление блюда'}
      >
        {deleteTarget && (
          <div className="space-y-4 py-2">
            <p className="text-xs leading-relaxed" style={{ color: 'var(--restavo-muted)' }}>
              Перед удалением система проверяет все связи блюда в каталоге, подборках, акциях, рекомендациях и заказах.
              Исторические заказы всегда сохраняют неизменяемый снимок позиции.
            </p>

            {deleteDepsLoading ? (
              <div
                className="rounded-xl p-4 text-xs"
                style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}
              >
                Проверяем карту зависимостей…
              </div>
            ) : deleteDeps ? (
              <div className="space-y-2.5">
                {deleteDeps.dependencies.length === 0 ? (
                  <div
                    className="rounded-xl p-3.5 text-xs"
                    style={{
                      backgroundColor: 'rgba(5, 150, 105, 0.1)',
                      color: '#059669',
                      border: '1px solid rgba(5, 150, 105, 0.25)',
                    }}
                  >
                    Связанных объектов не найдено — блюдо можно безопасно удалить.
                  </div>
                ) : (
                  deleteDeps.dependencies.map((dep) => (
                    <div
                      key={dep.kind}
                      className="rounded-xl p-3 text-xs"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          {dep.label}
                        </span>
                        <span className="font-mono-tabular font-bold" style={{ color: 'var(--restavo-accent)' }}>
                          {dep.count}
                        </span>
                      </div>
                      {dep.samples.length > 0 && (
                        <div className="mt-1 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {dep.samples.join(' · ')}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            ) : null}

            <div className="flex justify-end gap-2 pt-3" style={{ borderTop: '1px solid var(--restavo-border)' }}>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteDeps(null);
                }}
                className="h-9 rounded-xl px-4 text-xs font-semibold"
                style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-text)' }}
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={deleteBusy || deleteDepsLoading}
                onClick={confirmGovernedDelete}
                className="h-9 rounded-xl px-4 text-xs font-semibold disabled:opacity-40"
                style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
              >
                {deleteBusy ? 'Удаляем…' : 'Подтвердить удаление'}
              </button>
            </div>
          </div>
        )}
      </Drawer>

      {/* Server-Side Bulk Operations Drawer with Preview & Report (ARC-070) */}
      <Drawer
        opened={bulkDrawerOpen}
        onClose={() => {
          if (!bulkBusy) setBulkDrawerOpen(false);
        }}
        position="right"
        size="lg"
        title={`Массовые операции (выбрано: ${selectedIds.length})`}
      >
        <div className="space-y-4 py-2">
          <ThemedSelect
            label="Действие"
            size="sm"
            value={bulkOp}
            onChange={(val) => {
              if (val) {
                setBulkOp(val as BulkProductOperationType);
                setBulkPreview(null);
                setBulkReport(null);
              }
            }}
            data={BULK_OP_OPTIONS}
            allowDeselect={false}
          />

          {bulkOp === 'adjust_price_percent' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                  Процент изменения (%)
                </label>
                <NumericInput
                  value={bulkPercent}
                  onChange={(e) => {
                    setBulkPercent(Number(e.target.value));
                    setBulkPreview(null);
                  }}
                  className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <ThemedSelect
                label="Округление цены до"
                size="sm"
                value={bulkRoundStep}
                onChange={(val) => {
                  if (val) {
                    setBulkRoundStep(val as '1' | '5' | '10' | '50');
                    setBulkPreview(null);
                  }
                }}
                data={[
                  { value: '1', label: '1 ₽' },
                  { value: '5', label: '5 ₽' },
                  { value: '10', label: '10 ₽' },
                  { value: '50', label: '50 ₽' },
                ]}
                allowDeselect={false}
              />
            </div>
          )}

          {bulkOp === 'set_price' && (
            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Новая цена (₽)
              </label>
              <NumericInput
                min={1}
                value={bulkPriceValue}
                onChange={(e) => {
                  setBulkPriceValue(Number(e.target.value));
                  setBulkPreview(null);
                }}
                className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>
          )}

          {bulkOp === 'set_category' && (
            <ThemedSelect
              label="Целевая категория"
              size="sm"
              value={bulkCategoryId}
              onChange={(val) => {
                if (val) {
                  setBulkCategoryId(val);
                  setBulkPreview(null);
                }
              }}
              data={categories.map((c) => ({ value: c.id, label: c.name }))}
              allowDeselect={false}
            />
          )}

          {(bulkOp === 'set_in_stock' || bulkOp === 'set_branch_stock') && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {bulkOp === 'set_branch_stock' && (
                <ThemedSelect
                  label="Филиал"
                  size="sm"
                  value={bulkBranchId}
                  onChange={(val) => {
                    if (val) {
                      setBulkBranchId(val);
                      setBulkPreview(null);
                    }
                  }}
                  data={branches.map((b) => ({ value: b.id, label: b.name }))}
                  allowDeselect={false}
                />
              )}
              <ThemedSelect
                label="Статус наличия"
                size="sm"
                value={bulkInStockVal}
                onChange={(val) => {
                  if (val) {
                    setBulkInStockVal(val as 'true' | 'false');
                    setBulkPreview(null);
                  }
                }}
                data={[
                  { value: 'true', label: 'В наличии (вернуть в продажу)' },
                  { value: 'false', label: 'Поставить в стоп-лист' },
                ]}
                allowDeselect={false}
              />
            </div>
          )}

          {(bulkOp === 'add_badge' || bulkOp === 'remove_badge') && (
            <ThemedSelect
              label="Бейдж"
              size="sm"
              value={bulkBadge}
              onChange={(val) => {
                if (val) {
                  setBulkBadge(val as ProductBadge);
                  setBulkPreview(null);
                }
              }}
              data={(['hit', 'new', 'spicy', 'veg'] as ProductBadge[]).map((b) => ({
                value: b,
                label: BADGE_LABELS[b],
              }))}
              allowDeselect={false}
            />
          )}

          {(bulkOp === 'assign_modifier_group' || bulkOp === 'remove_modifier_group') && (
            <ThemedSelect
              label="Группа модификаторов"
              size="sm"
              value={bulkModGroupId}
              onChange={(val) => {
                if (val) {
                  setBulkModGroupId(val);
                  setBulkPreview(null);
                }
              }}
              data={modifierGroups.map((g) => ({ value: g.id, label: g.name }))}
              allowDeselect={false}
            />
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={bulkBusy || selectedIds.length === 0}
              onClick={handleBulkPreview}
              className="h-9 rounded-xl px-4 text-xs font-semibold disabled:opacity-40"
              style={{
                backgroundColor: 'var(--restavo-section)',
                color: 'var(--restavo-heading)',
                border: '1px solid var(--restavo-border)',
              }}
            >
              {bulkBusy ? 'Считаем…' : 'Предпросмотр (Before / After)'}
            </button>
            <button
              type="button"
              disabled={bulkBusy || selectedIds.length === 0}
              onClick={handleBulkExecute}
              className="h-9 rounded-xl px-4 text-xs font-semibold disabled:opacity-40"
              style={{
                backgroundColor: bulkOp === 'delete_products' ? '#DC2626' : 'var(--restavo-accent)',
                color: bulkOp === 'delete_products' ? '#FFFFFF' : 'var(--restavo-accent-contrast)',
              }}
            >
              {bulkBusy ? 'Выполняем…' : 'Применить изменения'}
            </button>
          </div>

          {bulkPreview && (
            <div
              className="space-y-3 rounded-2xl p-3.5"
              style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Предпросмотр изменений
                </span>
                <div className="font-mono-tabular flex gap-3">
                  <span style={{ color: '#059669' }}>Изменятся: {bulkPreview.willChangeCount}</span>
                  <span style={{ color: bulkPreview.conflictsCount > 0 ? '#DC2626' : 'var(--restavo-muted)' }}>
                    Конфликтов: {bulkPreview.conflictsCount}
                  </span>
                </div>
              </div>
              <div className="max-h-64 divide-y overflow-y-auto rounded-xl" style={{ border: '1px solid var(--restavo-border)', backgroundColor: 'var(--restavo-surface)' }}>
                {bulkPreview.rows.map((row) => (
                  <div key={row.productId} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <div className="truncate font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {row.productName}
                      </div>
                      <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        {row.beforeSummary} → {row.afterSummary}
                      </div>
                    </div>
                    {row.conflict ? (
                      <span className="shrink-0 text-[11px] font-semibold" style={{ color: '#DC2626' }}>
                        {row.conflict}
                      </span>
                    ) : (
                      <span
                        className="shrink-0 text-[11px] font-semibold"
                        style={{ color: row.willChange ? '#059669' : 'var(--restavo-muted)' }}
                      >
                        {row.willChange ? 'Изменится' : 'Без изменений'}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {bulkReport && (
            <div
              className="space-y-2.5 rounded-2xl p-3.5"
              style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Отчёт выполнения
                </span>
                <div className="font-mono-tabular flex gap-3">
                  <span style={{ color: '#059669' }}>Успешно: {bulkReport.succeededCount}</span>
                  <span style={{ color: bulkReport.failedCount > 0 ? '#DC2626' : 'var(--restavo-muted)' }}>
                    Ошибок: {bulkReport.failedCount}
                  </span>
                </div>
              </div>
              <div className="max-h-60 divide-y overflow-y-auto rounded-xl" style={{ border: '1px solid var(--restavo-border)', backgroundColor: 'var(--restavo-surface)' }}>
                {bulkReport.rows.map((row) => (
                  <div key={row.productId} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <div className="truncate font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {row.productName}
                      </div>
                      <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        {row.error || `${row.beforeSummary} → ${row.afterSummary}`}
                      </div>
                    </div>
                    <span
                      className="shrink-0 text-[11px] font-semibold"
                      style={{ color: row.ok ? '#059669' : '#DC2626' }}
                    >
                      {row.ok ? 'OK' : 'Ошибка'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Drawer>
        </>
      )}
    </div>
  );
}
