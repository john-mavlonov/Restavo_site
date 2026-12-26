import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Switch } from '@mantine/core';
import { TimeWheelInput } from '../ui/TimeWheelInput';
import { ApiError, apiV1, getAuthToken } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import type {
  CatalogCollectionPreview,
  CatalogCollectionRecord,
  CatalogImportConflictPolicy,
  CatalogImportFieldKey,
  CatalogImportJobRecord,
  CatalogImportPreviewResult,
  CatalogIoFormat,
  CatalogRecommendationsConfig,
  CatalogSortOption,
  CatalogSortingConfig,
  CatalogYmlFeedConfigView,
  CollectionMatchMode,
  CollectionMode,
  CollectionRule,
  CollectionRuleField,
  CollectionRuleOperator,
  ProductPopularityStatRecord,
  RecommendationEngineRuleConfig,
  RecommendationKind,
  ResolvedRecommendationsResult,
} from '../../types/domain';
import { notifyError, notifySuccess } from '../../utils/toastBus';
import {
  CheckCircleIcon,
  CloseCircleIcon,
  DownloadMinimalisticIcon,
  RefreshCircleIcon,
  ShieldKeyholeIcon,
  TrashBinTrashIcon,
} from '../icons/SolarIcons';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';
import { ThemedSelect } from '../ui/ThemedSelect';

export type CatalogMerchandisingTab = 'collections' | 'recommendations' | 'import_export';

const MODE_OPTIONS = [
  { value: 'manual', label: 'Ручная подборка' },
  { value: 'auto', label: 'Автоматическая по правилам' },
  { value: 'hybrid', label: 'Комбинированная (правила + ручные)' },
];

const MATCH_MODE_OPTIONS = [
  { value: 'all', label: 'Все правила (AND)' },
  { value: 'any', label: 'Любое правило (OR)' },
];

const RULE_FIELD_OPTIONS = [
  { value: 'categoryId', label: 'Категория' },
  { value: 'price', label: 'Цена (₽)' },
  { value: 'badge', label: 'Метка (hit / new / spicy / veg)' },
  { value: 'tag', label: 'Тег товара' },
  { value: 'inStock', label: 'В наличии (true/false)' },
  { value: 'hasDiscount', label: 'Есть скидка (true/false)' },
];

const RULE_OPERATOR_OPTIONS = [
  { value: 'eq', label: 'Равно (=)' },
  { value: 'neq', label: 'Не равно (≠)' },
  { value: 'gte', label: 'Больше или равно (≥)' },
  { value: 'lte', label: 'Меньше или равно (≤)' },
  { value: 'contains', label: 'Содержит' },
];

const SORT_LABELS: Record<CatalogSortOption, string> = {
  manual: 'Ручной порядок',
  popular: 'По реальным продажам (популярные)',
  price_asc: 'Сначала дешевле',
  price_desc: 'Сначала дороже',
  name_asc: 'По алфавиту (А–Я)',
  newest: 'Новинки',
};

const ALL_SORT_OPTIONS: CatalogSortOption[] = [
  'manual',
  'popular',
  'price_asc',
  'price_desc',
  'name_asc',
  'newest',
];

const IO_FORMAT_OPTIONS = [
  { value: 'csv', label: 'CSV (UTF-8 / Excel)' },
  { value: 'xlsx', label: 'XLSX (ExcelJS)' },
  { value: 'yml', label: 'YML (Яндекс.Маркет XML)' },
  { value: 'json', label: 'JSON (структурированный)' },
];

const CONFLICT_POLICY_OPTIONS = [
  { value: 'upsert_by_external_id', label: 'Обновлять по externalId, новые создавать (без дублей)' },
  { value: 'update_only', label: 'Только обновлять существующие по externalId' },
  { value: 'create_only', label: 'Только создавать новые (существующие пропускать)' },
];

const IMPORT_FIELD_DEFS: { key: CatalogImportFieldKey; label: string }[] = [
  { key: 'name', label: 'Название' },
  { key: 'categoryId', label: 'Категория' },
  { key: 'price', label: 'Цена' },
  { key: 'oldPrice', label: 'Старая цена' },
  { key: 'weightGrams', label: 'Вес (г)' },
  { key: 'kcal', label: 'Ккал' },
  { key: 'protein', label: 'Белки' },
  { key: 'fat', label: 'Жиры' },
  { key: 'carbs', label: 'Углеводы' },
  { key: 'shortDescription', label: 'Описание' },
  { key: 'ingredients', label: 'Состав' },
  { key: 'inStock', label: 'Наличие' },
  { key: 'badges', label: 'Метки' },
  { key: 'tags', label: 'Теги' },
  { key: 'image', label: 'Изображение' },
];

function extractMsg(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export function CatalogMerchandisingHub({ activeTab }: { activeTab: CatalogMerchandisingTab }) {
  const { products, categories, branches, refreshAdminWorkspace } = usePlatform();

  // ---------------- COLLECTIONS STATE ----------------
  const [collections, setCollections] = useState<CatalogCollectionRecord[]>([]);
  const [loadingCollections, setLoadingCollections] = useState(false);
  const [colName, setColName] = useState('');
  const [colSlug, setColSlug] = useState('');
  const [colMode, setColMode] = useState<CollectionMode>('auto');
  const [colMatchMode, setColMatchMode] = useState<CollectionMatchMode>('all');
  const [colRules, setColRules] = useState<CollectionRule[]>([
    { field: 'inStock', operator: 'eq', value: true },
  ]);
  const [colManualIds, setColManualIds] = useState<string[]>([]);
  const [colBranchIds, setColBranchIds] = useState<string[]>([]);
  const [colScheduleEnabled, setColScheduleEnabled] = useState(false);
  const [colStartTime, setColStartTime] = useState('11:00');
  const [colEndTime, setColEndTime] = useState('16:00');
  const [colPreview, setColPreview] = useState<CatalogCollectionPreview | null>(null);
  const [savingCollection, setSavingCollection] = useState(false);
  const [confirmDeleteColId, setConfirmDeleteColId] = useState<string | null>(null);

  // ---------------- SORTING & RECOMMENDATIONS STATE ----------------
  const [sortingConfig, setSortingConfig] = useState<CatalogSortingConfig | null>(null);
  const [popularityStats, setPopularityStats] = useState<ProductPopularityStatRecord[]>([]);
  const [recalculatingPop, setRecalculatingPop] = useState(false);
  const [savingSorting, setSavingSorting] = useState(false);

  const [recsConfig, setRecsConfig] = useState<CatalogRecommendationsConfig | null>(null);
  const [activeRecKind, setActiveRecKind] = useState<RecommendationKind>('cart');
  const [savingRecs, setSavingRecs] = useState(false);
  const [recPreviewProductId, setRecPreviewProductId] = useState<string>('');
  const [recPreviewResult, setRecPreviewResult] = useState<ResolvedRecommendationsResult | null>(null);

  // ---------------- IMPORT / EXPORT & YML STATE ----------------
  const [exportingFormat, setExportingFormat] = useState<CatalogIoFormat | null>(null);
  const [importFormat, setImportFormat] = useState<CatalogIoFormat>('csv');
  const [conflictPolicy, setConflictPolicy] =
    useState<CatalogImportConflictPolicy>('upsert_by_external_id');
  const [importContent, setImportContent] = useState('');
  const [importIsBase64, setImportIsBase64] = useState(false);
  const [importFileName, setImportFileName] = useState('');
  const [selectedImportFields, setSelectedImportFields] = useState<CatalogImportFieldKey[]>(
    IMPORT_FIELD_DEFS.map((f) => f.key),
  );
  const [importPreview, setImportPreview] = useState<CatalogImportPreviewResult | null>(null);
  const [importJobs, setImportJobs] = useState<CatalogImportJobRecord[]>([]);
  const [runningImport, setRunningImport] = useState(false);

  const [ymlConfig, setYmlConfig] = useState<CatalogYmlFeedConfigView | null>(null);
  const [ymlForm, setYmlForm] = useState({
    enabled: true,
    requireToken: false,
    shopName: 'Restavo Delivery',
    companyName: 'Restavo',
    siteUrl: 'https://restavo.local',
    includeOutOfStock: false,
  });
  const [revealedYmlToken, setRevealedYmlToken] = useState<string | null>(null);
  const [savingYml, setSavingYml] = useState(false);

  const loadTabData = useCallback(async () => {
    if (activeTab === 'collections') {
      setLoadingCollections(true);
      try {
        const res = await apiV1.listCatalogCollections();
        setCollections(res.collections);
      } catch (err) {
        notifyError(extractMsg(err, 'Не удалось загрузить подборки'));
      } finally {
        setLoadingCollections(false);
      }
    } else if (activeTab === 'recommendations') {
      try {
        const [sortRes, recRes] = await Promise.all([
          apiV1.getCatalogSorting(),
          apiV1.getCatalogRecommendations(),
        ]);
        setSortingConfig(sortRes.config);
        setPopularityStats(sortRes.stats);
        setRecsConfig(recRes.config);
      } catch (err) {
        notifyError(extractMsg(err, 'Не удалось загрузить сортировку и рекомендации'));
      }
    } else if (activeTab === 'import_export') {
      try {
        const [jobsRes, ymlRes] = await Promise.all([
          apiV1.listCatalogImportJobs(),
          apiV1.getCatalogYmlFeedConfig(),
        ]);
        setImportJobs(jobsRes.jobs);
        setYmlConfig(ymlRes.config);
        setYmlForm({
          enabled: ymlRes.config.enabled,
          requireToken: ymlRes.config.requireToken,
          shopName: ymlRes.config.shopName,
          companyName: ymlRes.config.companyName,
          siteUrl: ymlRes.config.siteUrl,
          includeOutOfStock: ymlRes.config.includeOutOfStock,
        });
      } catch (err) {
        notifyError(extractMsg(err, 'Не удалось загрузить данные импорта и YML-фида'));
      }
    }
  }, [activeTab]);

  useEffect(() => {
    void loadTabData();
  }, [loadTabData]);

  // ---------------- COLLECTIONS HANDLERS ----------------

  const handlePreviewCollection = async () => {
    try {
      const res = await apiV1.previewCatalogCollection({
        mode: colMode,
        matchMode: colMatchMode,
        rules: colRules,
        manualProductIds: colManualIds,
        branchIds: colBranchIds,
        schedule: {
          enabled: colScheduleEnabled,
          days: [1, 2, 3, 4, 5, 6, 7],
          startTime: colStartTime,
          endTime: colEndTime,
        },
      });
      setColPreview(res.preview);
    } catch (err) {
      notifyError(extractMsg(err, 'Не удалось выполнить предпросмотр подборки'));
    }
  };

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!colName.trim()) {
      notifyError('Введите название подборки');
      return;
    }
    setSavingCollection(true);
    try {
      const res = await apiV1.createCatalogCollection({
        name: colName.trim(),
        slug: colSlug.trim(),
        mode: colMode,
        matchMode: colMatchMode,
        rules: colRules,
        manualProductIds: colManualIds,
        branchIds: colBranchIds,
        schedule: {
          enabled: colScheduleEnabled,
          days: [1, 2, 3, 4, 5, 6, 7],
          startTime: colStartTime,
          endTime: colEndTime,
        },
        visible: true,
      });
      setCollections((prev) => [...prev, res.collection]);
      setColName('');
      setColSlug('');
      setColManualIds([]);
      setColPreview(null);
      notifySuccess(`Подборка «${res.collection.name}» создана`);
    } catch (err) {
      notifyError(extractMsg(err, 'Не удалось создать подборку'));
    } finally {
      setSavingCollection(false);
    }
  };

  const handleToggleCollectionVisible = async (col: CatalogCollectionRecord, visible: boolean) => {
    try {
      const res = await apiV1.updateCatalogCollection(col.id, { visible });
      setCollections((prev) => prev.map((c) => (c.id === col.id ? res.collection : c)));
      notifySuccess(visible ? `Подборка «${col.name}» включена` : `Подборка «${col.name}» скрыта`);
    } catch (err) {
      notifyError(extractMsg(err, 'Не удалось обновить подборку'));
    }
  };

  const handleDeleteCollection = async (col: CatalogCollectionRecord) => {
    try {
      await apiV1.deleteCatalogCollection(col.id);
      setCollections((prev) => prev.filter((c) => c.id !== col.id));
      setConfirmDeleteColId(null);
      notifySuccess(`Подборка «${col.name}» удалена`);
    } catch (err) {
      notifyError(extractMsg(err, 'Не удалось удалить подборку'));
    }
  };

  // ---------------- SORTING & RECOMMENDATIONS HANDLERS ----------------

  const handleSaveSorting = async () => {
    if (!sortingConfig) return;
    setSavingSorting(true);
    try {
      const res = await apiV1.saveCatalogSorting({
        defaultSort: sortingConfig.defaultSort,
        allowedSorts: sortingConfig.allowedSorts,
        categoryPinnedIds: sortingConfig.categoryPinnedIds,
        branchSortOverrides: sortingConfig.branchSortOverrides,
      });
      setSortingConfig(res.config);
      notifySuccess('Настройки сортировки каталога сохранены');
    } catch (err) {
      notifyError(extractMsg(err, 'Не удалось сохранить сортировку'));
    } finally {
      setSavingSorting(false);
    }
  };

  const handleRecalculatePopularity = async () => {
    setRecalculatingPop(true);
    try {
      const res = await apiV1.recalculateCatalogPopularity();
      const fresh = await apiV1.getCatalogSorting();
      setPopularityStats(fresh.stats);
      notifySuccess(
        `Популярность пересчитана по ${res.scannedOrders} заказам (${res.updatedProducts} блюд)`,
      );
    } catch (err) {
      notifyError(extractMsg(err, 'Не удалось пересчитать популярность'));
    } finally {
      setRecalculatingPop(false);
    }
  };

  const updateActiveRecRule = (patch: Partial<RecommendationEngineRuleConfig>) => {
    setRecsConfig((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        [activeRecKind]: {
          ...prev[activeRecKind],
          ...patch,
        },
      };
    });
  };

  const handleSaveRecs = async () => {
    if (!recsConfig) return;
    setSavingRecs(true);
    try {
      const res = await apiV1.saveCatalogRecommendations({
        similar: recsConfig.similar,
        related: recsConfig.related,
        cart: recsConfig.cart,
      });
      setRecsConfig(res.config);
      notifySuccess('Настройки рекомендаций сохранены');
    } catch (err) {
      notifyError(extractMsg(err, 'Не удалось сохранить настройки рекомендаций'));
    } finally {
      setSavingRecs(false);
    }
  };

  const handleTestRecommendations = async () => {
    try {
      const fallbackProd = recPreviewProductId || products[0]?.id;
      const res = await apiV1.getPublicRecommendations({
        kind: activeRecKind,
        productId: activeRecKind !== 'cart' ? fallbackProd : undefined,
        cartProductIds: activeRecKind === 'cart' && fallbackProd ? [fallbackProd] : undefined,
      });
      setRecPreviewResult(res);
    } catch (err) {
      notifyError(extractMsg(err, 'Не удалось выполнить тестовый подбор'));
    }
  };

  // ---------------- IMPORT / EXPORT & YML HANDLERS ----------------

  const handleDownloadExport = async (format: CatalogIoFormat) => {
    setExportingFormat(format);
    try {
      const token = getAuthToken();
      const res = await fetch(`/api/v1/admin/catalog/export?format=${format}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        credentials: 'include',
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `restavo-catalog.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notifySuccess(`Каталог экспортирован в ${format.toUpperCase()}`);
    } catch (err) {
      notifyError(extractMsg(err, 'Не удалось скачать экспорт'));
    } finally {
      setExportingFormat(null);
    }
  };

  const handleImportFileSelect = (file: File | null) => {
    if (!file) return;
    setImportFileName(file.name);
    const lower = file.name.toLowerCase();
    let detectedFmt: CatalogIoFormat = importFormat;
    if (lower.endsWith('.xlsx')) detectedFmt = 'xlsx';
    else if (lower.endsWith('.yml') || lower.endsWith('.xml')) detectedFmt = 'yml';
    else if (lower.endsWith('.json')) detectedFmt = 'json';
    else if (lower.endsWith('.csv')) detectedFmt = 'csv';
    setImportFormat(detectedFmt);

    const reader = new FileReader();
    if (detectedFmt === 'xlsx') {
      reader.onload = () => {
        const res = String(reader.result ?? '');
        const b64 = res.includes(',') ? res.split(',')[1] : res;
        setImportContent(b64);
        setImportIsBase64(true);
        setImportPreview(null);
      };
      reader.readAsDataURL(file);
    } else {
      reader.onload = () => {
        setImportContent(String(reader.result ?? ''));
        setImportIsBase64(false);
        setImportPreview(null);
      };
      reader.readAsText(file, 'utf-8');
    }
  };

  const handlePreviewImport = async () => {
    if (!importContent.trim()) {
      notifyError('Загрузите файл или вставьте содержимое для импорта');
      return;
    }
    setRunningImport(true);
    try {
      const res = await apiV1.previewCatalogImport({
        format: importFormat,
        content: importContent,
        isBase64: importIsBase64,
        conflictPolicy,
        selectedFields: selectedImportFields,
      });
      setImportPreview(res.preview);
    } catch (err) {
      notifyError(extractMsg(err, 'Ошибка разбора файла импорта'));
    } finally {
      setRunningImport(false);
    }
  };

  const handleExecuteImport = async () => {
    if (!importContent.trim()) return;
    setRunningImport(true);
    try {
      const res = await apiV1.executeCatalogImport({
        format: importFormat,
        content: importContent,
        isBase64: importIsBase64,
        conflictPolicy,
        selectedFields: selectedImportFields,
      });
      setImportPreview(res.preview);
      setImportJobs((prev) => [res.job, ...prev]);
      await refreshAdminWorkspace();
      notifySuccess(
        `Импорт завершён: создано ${res.job.createdCount}, обновлено ${res.job.updatedCount}, пропущено ${res.job.skippedCount}`,
      );
    } catch (err) {
      notifyError(extractMsg(err, 'Не удалось выполнить импорт'));
    } finally {
      setRunningImport(false);
    }
  };

  const handleSaveYmlConfig = async (rotateToken = false) => {
    setSavingYml(true);
    try {
      const res = await apiV1.saveCatalogYmlFeedConfig({
        ...ymlForm,
        rotateToken,
      });
      setYmlConfig(res.config);
      if (res.generatedToken) {
        setRevealedYmlToken(res.generatedToken);
      }
      notifySuccess('Настройки YML-фида сохранены');
    } catch (err) {
      notifyError(extractMsg(err, 'Не удалось сохранить настройки YML-фида'));
    } finally {
      setSavingYml(false);
    }
  };

  const productSelectOptions = useMemo(
    () => products.map((p) => ({ value: p.id, label: `${p.name} (${p.price} ₽)` })),
    [products],
  );

  const activeRecRule = recsConfig ? recsConfig[activeRecKind] : null;

  // ================= TAB 1: COLLECTIONS =================
  if (activeTab === 'collections') {
    return (
      <div className="space-y-5">
        <form
          onSubmit={handleCreateCollection}
          className="flex flex-col gap-4 rounded-2xl p-5"
          style={{
            backgroundColor: 'var(--restavo-surface)',
            border: '1px solid var(--restavo-border)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                Конструктор подборки товаров
              </h3>
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Подборки не дублируют позиции и не меняют их основную категорию — используются как коллекции витрины
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handlePreviewCollection()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              <RefreshCircleIcon size={14} />
              <span>Предпросмотр состава</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <div className="md:col-span-4">
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                Название подборки
              </label>
              <input
                type="text"
                value={colName}
                onChange={(e) => setColName(e.target.value)}
                placeholder="Напр., Хиты до 700 ₽"
                className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            <div className="md:col-span-3">
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                Slug (опционально)
              </label>
              <input
                type="text"
                value={colSlug}
                onChange={(e) => setColSlug(e.target.value)}
                placeholder="hits-under-700"
                className="h-9 w-full rounded-xl px-3 font-mono-tabular text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            <div className="md:col-span-3">
              <ThemedSelect
                label="Режим формирования"
                size="sm"
                value={colMode}
                onChange={(val) => setColMode(val as CollectionMode)}
                options={MODE_OPTIONS}
              />
            </div>

            <div className="md:col-span-2">
              <ThemedSelect
                label="Логика правил"
                size="sm"
                value={colMatchMode}
                onChange={(val) => setColMatchMode(val as CollectionMatchMode)}
                options={MATCH_MODE_OPTIONS}
              />
            </div>
          </div>

          {/* Rules Builder */}
          {(colMode === 'auto' || colMode === 'hybrid') && (
            <div
              className="flex flex-col gap-2.5 rounded-xl p-3.5"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
              }}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Автоматические правила отбора
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setColRules((prev) => [
                      ...prev,
                      { field: 'price', operator: 'lte', value: 700 },
                    ])
                  }
                  className="text-xs font-semibold"
                  style={{ color: 'var(--restavo-accent)' }}
                >
                  + Добавить правило
                </button>
              </div>
              {colRules.map((rule, idx) => (
                <div key={idx} className="grid grid-cols-1 gap-2 md:grid-cols-12 items-center">
                  <div className="md:col-span-4">
                    <ThemedSelect
                      size="sm"
                      ariaLabel="Поле правила"
                      value={rule.field}
                      onChange={(val) =>
                        setColRules((prev) =>
                          prev.map((r, i) =>
                            i === idx ? { ...r, field: val as CollectionRuleField } : r,
                          ),
                        )
                      }
                      options={RULE_FIELD_OPTIONS}
                    />
                  </div>
                  <div className="md:col-span-3">
                    <ThemedSelect
                      size="sm"
                      ariaLabel="Оператор правила"
                      value={rule.operator}
                      onChange={(val) =>
                        setColRules((prev) =>
                          prev.map((r, i) =>
                            i === idx ? { ...r, operator: val as CollectionRuleOperator } : r,
                          ),
                        )
                      }
                      options={RULE_OPERATOR_OPTIONS}
                    />
                  </div>
                  <div className="md:col-span-4">
                    {rule.field === 'categoryId' ? (
                      <ThemedSelect
                        size="sm"
                        ariaLabel="Категория"
                        value={String(rule.value)}
                        onChange={(val) =>
                          setColRules((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, value: val } : r)),
                          )
                        }
                        options={categories.map((c) => ({ value: c.id, label: c.name }))}
                      />
                    ) : (
                      <input
                        type="text"
                        value={String(rule.value)}
                        onChange={(e) => {
                          const raw = e.target.value;
                          const val: string | number | boolean =
                            rule.field === 'price'
                              ? Number(raw) || 0
                              : rule.field === 'inStock' || rule.field === 'hasDiscount'
                                ? raw === 'true'
                                : raw;
                          setColRules((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, value: val } : r)),
                          );
                        }}
                        className="h-9 w-full rounded-xl px-3 font-mono-tabular text-xs outline-none"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      />
                    )}
                  </div>
                  <div className="md:col-span-1 text-right">
                    <button
                      type="button"
                      onClick={() => setColRules((prev) => prev.filter((_, i) => i !== idx))}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg"
                      style={{ backgroundColor: 'rgba(220,38,38,0.08)', color: '#DC2626' }}
                      aria-label="Удалить правило"
                    >
                      <TrashBinTrashIcon size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Manual product picker */}
          {(colMode === 'manual' || colMode === 'hybrid') && (
            <div
              className="rounded-xl p-3.5"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
              }}
            >
              <div className="mb-2 text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Ручные позиции в подборке ({colManualIds.length})
              </div>
              <div className="grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
                {products.map((p) => (
                  <ThemedCheckbox
                    key={p.id}
                    checked={colManualIds.includes(p.id)}
                    onChange={(checked) =>
                      setColManualIds((prev) =>
                        checked ? [...prev, p.id] : prev.filter((id) => id !== p.id),
                      )
                    }
                    label={`${p.name} (${p.price} ₽)`}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Branch filter & Schedule */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-2">
                <Switch
                  size="sm"
                  checked={colScheduleEnabled}
                  onChange={(e) => setColScheduleEnabled(e.currentTarget.checked)}
                  aria-label="Расписание показа подборки"
                />
                <span className="text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                  Показ по расписанию
                </span>
              </div>
              {colScheduleEnabled && (
                <div className="flex items-center gap-2">
                  <TimeWheelInput
                    aria-label="Время начала показа подборки"
                    value={colStartTime}
                    onChange={setColStartTime}
                    className="w-32"
                  />
                  <span className="text-xs" style={{ color: 'var(--restavo-muted)' }}>—</span>
                  <TimeWheelInput
                    aria-label="Время окончания показа подборки"
                    value={colEndTime}
                    onChange={setColEndTime}
                    className="w-32"
                  />
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {branches.map((b) => (
                  <ThemedCheckbox
                    key={b.id}
                    checked={colBranchIds.includes(b.id)}
                    onChange={(checked) =>
                      setColBranchIds((prev) =>
                        checked ? [...prev, b.id] : prev.filter((id) => id !== b.id),
                      )
                    }
                    label={b.name}
                  />
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={savingCollection}
              className="inline-flex h-9 items-center rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              {savingCollection ? 'Сохраняем…' : 'Создать подборку'}
            </button>
          </div>

          {colPreview && (
            <div
              className="rounded-xl p-3.5"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--restavo-accent) 8%, var(--restavo-section))',
                border: '1px solid color-mix(in srgb, var(--restavo-accent) 30%, var(--restavo-border))',
              }}
            >
              <div className="text-xs font-bold" style={{ color: 'var(--restavo-heading)' }}>
                Предпросмотр: найдено <span className="font-mono-tabular">{colPreview.totalMatched}</span> позиций{' '}
                ({colPreview.activeNow ? 'активна сейчас' : 'вне окна расписания'})
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {colPreview.products.slice(0, 12).map((p) => (
                  <span
                    key={p.id}
                    className="rounded-lg px-2.5 py-1 text-xs"
                    style={{
                      backgroundColor: 'var(--restavo-surface)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  >
                    {p.name} · <span className="font-mono-tabular font-semibold">{p.price} ₽</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </form>

        {/* Collections List */}
        <div
          className="rounded-2xl p-5"
          style={{
            backgroundColor: 'var(--restavo-surface)',
            border: '1px solid var(--restavo-border)',
          }}
        >
          <div className="mb-3 flex items-center justify-between">
            <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--restavo-muted)' }}>
              Сохранённые подборки ({collections.length})
            </div>
            <button
              type="button"
              onClick={() => void loadTabData()}
              disabled={loadingCollections}
              className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              <RefreshCircleIcon size={13} className={loadingCollections ? 'animate-spin' : ''} />
              <span>Обновить</span>
            </button>
          </div>

          {collections.length === 0 ? (
            <div
              className="rounded-xl px-4 py-6 text-center text-xs"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px dashed var(--restavo-border)',
                color: 'var(--restavo-muted)',
              }}
            >
              Подборок ещё нет. Создайте первую подборку выше (например, «Хиты», «До 600 ₽» или «Бизнес-ланч»).
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {collections.map((col) => (
                <div
                  key={col.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl p-3.5"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                  }}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                        {col.name}
                      </span>
                      <span
                        className="rounded-md px-2 py-0.5 font-mono-tabular text-[11px]"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-muted)',
                        }}
                      >
                        /{col.slug}
                      </span>
                      <span
                        className="rounded-md px-2 py-0.5 text-[11px] font-semibold"
                        style={{
                          backgroundColor: 'color-mix(in srgb, var(--restavo-accent) 12%, transparent)',
                          color: 'var(--restavo-accent)',
                        }}
                      >
                        {col.mode} · {col.matchedCount ?? 0} позиций
                      </span>
                    </div>
                    <div className="mt-1 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      Правил: {col.rules.length} ({col.matchMode.toUpperCase()}) · Ручных: {col.manualProductIds.length}
                      {col.schedule.enabled ? ` · Расписание: ${col.schedule.startTime}–${col.schedule.endTime}` : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <Switch
                      size="sm"
                      checked={col.visible}
                      onChange={(e) => void handleToggleCollectionVisible(col, e.currentTarget.checked)}
                      aria-label={`Видимость подборки ${col.name}`}
                    />
                    {confirmDeleteColId === col.id ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleDeleteCollection(col)}
                          className="h-8 rounded-lg px-2.5 text-xs font-semibold"
                          style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
                        >
                          Удалить
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteColId(null)}
                          className="h-8 rounded-lg px-2 text-xs font-semibold"
                          style={{
                            backgroundColor: 'var(--restavo-surface)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-muted)',
                          }}
                        >
                          Отмена
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteColId(col.id)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold"
                        style={{ backgroundColor: 'rgba(220,38,38,0.08)', color: '#DC2626' }}
                      >
                        <TrashBinTrashIcon size={13} />
                        <span>Удалить</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // ================= TAB 2: SORTING & 3 RECOMMENDATION ENGINES =================
  if (activeTab === 'recommendations') {
    return (
      <div className="space-y-5">
        {/* Sorting & Popularity */}
        <div
          className="flex flex-col gap-4 rounded-2xl p-5"
          style={{
            backgroundColor: 'var(--restavo-surface)',
            border: '1px solid var(--restavo-border)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                Сортировка витрины и рейтинг реальных продаж
              </h3>
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Популярность рассчитывается исключительно по подтверждённым реальным заказам в PostgreSQL
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={recalculatingPop}
                onClick={() => void handleRecalculatePopularity()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                <RefreshCircleIcon size={14} className={recalculatingPop ? 'animate-spin' : ''} />
                <span>Пересчитать по продажам</span>
              </button>
              <button
                type="button"
                disabled={savingSorting || !sortingConfig}
                onClick={() => void handleSaveSorting()}
                className="inline-flex h-9 items-center rounded-xl px-4 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--restavo-accent)',
                  color: 'var(--restavo-accent-contrast)',
                }}
              >
                {savingSorting ? 'Сохраняем…' : 'Сохранить сортировку'}
              </button>
            </div>
          </div>

          {sortingConfig && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
              <div className="md:col-span-4">
                <ThemedSelect
                  label="Сортировка по умолчанию"
                  size="sm"
                  value={sortingConfig.defaultSort}
                  onChange={(val) =>
                    setSortingConfig((prev) =>
                      prev ? { ...prev, defaultSort: val as CatalogSortOption } : prev,
                    )
                  }
                  options={ALL_SORT_OPTIONS.map((k) => ({ value: k, label: SORT_LABELS[k] }))}
                />
              </div>
              <div className="md:col-span-8">
                <div className="mb-1.5 text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                  Доступные гостю варианты сортировки
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {ALL_SORT_OPTIONS.map((opt) => (
                    <ThemedCheckbox
                      key={opt}
                      checked={sortingConfig.allowedSorts.includes(opt)}
                      onChange={(checked) =>
                        setSortingConfig((prev) => {
                          if (!prev) return prev;
                          const next = checked
                            ? Array.from(new Set([...prev.allowedSorts, opt]))
                            : prev.allowedSorts.filter((s) => s !== opt);
                          return {
                            ...prev,
                            allowedSorts: next.length > 0 ? next : [prev.defaultSort],
                          };
                        })
                      }
                      label={SORT_LABELS[opt]}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}

          {popularityStats.length > 0 && (
            <div
              className="overflow-x-auto rounded-xl"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
              }}
            >
              <table className="w-full min-w-[560px] border-collapse text-left text-xs">
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--restavo-border)' }}>
                    <th className="px-3.5 py-2 font-semibold" style={{ color: 'var(--restavo-muted)' }}>Блюдо</th>
                    <th className="px-3.5 py-2 font-semibold" style={{ color: 'var(--restavo-muted)' }}>Продано шт.</th>
                    <th className="px-3.5 py-2 font-semibold" style={{ color: 'var(--restavo-muted)' }}>В заказах</th>
                    <th className="px-3.5 py-2 font-semibold" style={{ color: 'var(--restavo-muted)' }}>Выручка</th>
                    <th className="px-3.5 py-2 text-right font-semibold" style={{ color: 'var(--restavo-muted)' }}>Индекс популярности</th>
                  </tr>
                </thead>
                <tbody>
                  {popularityStats.slice(0, 8).map((st) => (
                    <tr key={st.productId} style={{ borderBottom: '1px solid var(--restavo-border)' }}>
                      <td className="px-3.5 py-2 font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {st.productName}
                      </td>
                      <td className="px-3.5 py-2 font-mono-tabular" style={{ color: 'var(--restavo-heading)' }}>
                        {st.confirmedUnitsSold}
                      </td>
                      <td className="px-3.5 py-2 font-mono-tabular" style={{ color: 'var(--restavo-heading)' }}>
                        {st.confirmedOrdersCount}
                      </td>
                      <td className="px-3.5 py-2 font-mono-tabular" style={{ color: 'var(--restavo-heading)' }}>
                        {Math.round(st.confirmedRevenue).toLocaleString('ru-RU')} ₽
                      </td>
                      <td className="px-3.5 py-2 text-right font-mono-tabular font-bold" style={{ color: 'var(--restavo-accent)' }}>
                        {st.popularityScore}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* 3 Independent Recommendation Engines */}
        <div
          className="flex flex-col gap-4 rounded-2xl p-5"
          style={{
            backgroundColor: 'var(--restavo-surface)',
            border: '1px solid var(--restavo-border)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                Три независимых движка рекомендаций
              </h3>
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Настраивайте отдельно «Похожие товары», «Связанные (с этим берут)» и «Рекомендации в корзине» без хардкода цены
              </p>
            </div>
            <button
              type="button"
              disabled={savingRecs || !recsConfig}
              onClick={() => void handleSaveRecs()}
              className="inline-flex h-9 items-center rounded-xl px-4 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              {savingRecs ? 'Сохраняем…' : 'Сохранить рекомендации'}
            </button>
          </div>

          <div
            className="inline-flex w-fit flex-wrap rounded-xl p-1"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
            }}
          >
            {(
              [
                { id: 'similar', label: 'Похожие товары' },
                { id: 'related', label: 'Связанные (с этим берут)' },
                { id: 'cart', label: 'Рекомендации в корзине' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveRecKind(tab.id);
                  setRecPreviewResult(null);
                }}
                className="h-8 rounded-lg px-3 text-xs font-semibold transition-all"
                style={
                  activeRecKind === tab.id
                    ? {
                        backgroundColor: 'var(--restavo-accent)',
                        color: 'var(--restavo-accent-contrast)',
                      }
                    : { color: 'var(--restavo-muted)' }
                }
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeRecRule && (
            <div
              className="flex flex-col gap-4 rounded-xl p-4"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
              }}
            >
              <div className="flex flex-wrap items-center gap-5">
                <div className="flex items-center gap-2">
                  <Switch
                    size="sm"
                    checked={activeRecRule.enabled}
                    onChange={(e) => updateActiveRecRule({ enabled: e.currentTarget.checked })}
                    aria-label="Включить блок рекомендаций"
                  />
                  <span className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Блок активен
                  </span>
                </div>
                <ThemedCheckbox
                  checked={activeRecRule.useCoPurchase}
                  onChange={(v) => updateActiveRecRule({ useCoPurchase: v })}
                  label="Учитывать совместные покупки"
                />
                <ThemedCheckbox
                  checked={activeRecRule.useSameCategory}
                  onChange={(v) => updateActiveRecRule({ useSameCategory: v })}
                  label="Из той же категории"
                />
                <ThemedCheckbox
                  checked={activeRecRule.fallbackToPopular}
                  onChange={(v) => updateActiveRecRule({ fallbackToPopular: v })}
                  label="Дополнять популярными"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                    Максимум позиций
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={16}
                    value={activeRecRule.maxItems}
                    onChange={(e) =>
                      updateActiveRecRule({ maxItems: Math.max(1, Math.min(16, Number(e.target.value) || 4)) })
                    }
                    className="h-9 w-full rounded-xl px-3 font-mono-tabular text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-surface)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                    Мин. цена фильтра (₽, опционально)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={activeRecRule.minPrice ?? ''}
                    onChange={(e) =>
                      updateActiveRecRule({
                        minPrice: e.target.value.trim() === '' ? null : Number(e.target.value),
                      })
                    }
                    placeholder="Без нижней границы"
                    className="h-9 w-full rounded-xl px-3 font-mono-tabular text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-surface)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                    Макс. цена фильтра (₽, опционально)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={activeRecRule.maxPrice ?? ''}
                    onChange={(e) =>
                      updateActiveRecRule({
                        maxPrice: e.target.value.trim() === '' ? null : Number(e.target.value),
                      })
                    }
                    placeholder="Без верхней границы"
                    className="h-9 w-full rounded-xl px-3 font-mono-tabular text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-surface)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
              </div>

              {activeRecKind === 'cart' && (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <div className="mb-1.5 text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      Приоритетные товары допродажи в корзине ({activeRecRule.globalProductIds.length})
                    </div>
                    <div className="grid max-h-36 grid-cols-1 gap-1.5 overflow-y-auto rounded-lg p-2" style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)' }}>
                      {products.map((p) => (
                        <ThemedCheckbox
                          key={p.id}
                          checked={activeRecRule.globalProductIds.includes(p.id)}
                          onChange={(checked) =>
                            updateActiveRecRule({
                              globalProductIds: checked
                                ? [...activeRecRule.globalProductIds, p.id]
                                : activeRecRule.globalProductIds.filter((id) => id !== p.id),
                            })
                          }
                          label={`${p.name} (${p.price} ₽)`}
                        />
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="mb-1.5 text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      Категории допродажи (например, напитки / соусы)
                    </div>
                    <div className="grid max-h-36 grid-cols-1 gap-1.5 overflow-y-auto rounded-lg p-2" style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)' }}>
                      {categories.map((c) => (
                        <ThemedCheckbox
                          key={c.id}
                          checked={activeRecRule.globalCategoryIds.includes(c.id)}
                          onChange={(checked) =>
                            updateActiveRecRule({
                              globalCategoryIds: checked
                                ? [...activeRecRule.globalCategoryIds, c.id]
                                : activeRecRule.globalCategoryIds.filter((id) => id !== c.id),
                            })
                          }
                          label={c.name}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Live simulator */}
              <div
                className="flex flex-wrap items-end justify-between gap-3 pt-3"
                style={{ borderTop: '1px solid var(--restavo-border)' }}
              >
                <div className="w-72">
                  <ThemedSelect
                    label={activeRecKind === 'cart' ? 'Тестовый товар в корзине' : 'Тестовый товар-якорь'}
                    size="sm"
                    value={recPreviewProductId || products[0]?.id || ''}
                    onChange={setRecPreviewProductId}
                    options={productSelectOptions}
                    searchable
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleTestRecommendations()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  <RefreshCircleIcon size={14} />
                  <span>Проверить подбор</span>
                </button>
              </div>

              {recPreviewResult && (
                <div className="flex flex-wrap gap-2">
                  {recPreviewResult.items.length === 0 ? (
                    <span className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      По текущим правилам позиции не подобраны.
                    </span>
                  ) : (
                    recPreviewResult.items.map((it) => (
                      <span
                        key={it.productId}
                        className="rounded-lg px-2.5 py-1.5 text-xs"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      >
                        <strong>{it.name}</strong> ·{' '}
                        <span className="font-mono-tabular">{it.price} ₽</span> ·{' '}
                        <span className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {it.reason}
                        </span>
                      </span>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // ================= TAB 3: IMPORT / EXPORT 4 FORMATS & YML FEED =================
  return (
    <div className="space-y-5">
      {/* Export 4 Formats */}
      <div
        className="flex flex-col gap-3 rounded-2xl p-5"
        style={{
          backgroundColor: 'var(--restavo-surface)',
          border: '1px solid var(--restavo-border)',
        }}
      >
        <div>
          <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
            Экспорт каталога в 4 форматах
          </h3>
          <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Выгружайте актуальный каталог с <span className="font-mono-tabular">externalId</span> в CSV, настоящий Excel (.xlsx), YML или JSON
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(['csv', 'xlsx', 'yml', 'json'] as CatalogIoFormat[]).map((fmt) => (
            <button
              key={fmt}
              type="button"
              disabled={exportingFormat !== null}
              onClick={() => void handleDownloadExport(fmt)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-85 disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              <RefreshCircleIcon size={14} className={exportingFormat === fmt ? 'animate-spin' : ''} />
              <span>Скачать {fmt.toUpperCase()}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Import Wizard */}
      <div
        className="flex flex-col gap-4 rounded-2xl p-5"
        style={{
          backgroundColor: 'var(--restavo-surface)',
          border: '1px solid var(--restavo-border)',
        }}
      >
        <div>
          <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
            Мастер импорта каталога (CSV / XLSX / YML / JSON)
          </h3>
          <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Дедупликация по <span className="font-mono-tabular">externalId</span>, выборочное обновление полей, валидация и предпросмотр до записи в БД
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="md:col-span-3">
            <ThemedSelect
              label="Формат импорта"
              size="sm"
              value={importFormat}
              onChange={(val) => {
                setImportFormat(val as CatalogIoFormat);
                setImportPreview(null);
              }}
              options={IO_FORMAT_OPTIONS}
            />
          </div>
          <div className="md:col-span-5">
            <ThemedSelect
              label="Политика конфликтов по externalId"
              size="sm"
              value={conflictPolicy}
              onChange={(val) => {
                setConflictPolicy(val as CatalogImportConflictPolicy);
                setImportPreview(null);
              }}
              options={CONFLICT_POLICY_OPTIONS}
            />
          </div>
          <div className="md:col-span-4">
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
              Загрузить файл ({importFileName || 'не выбран'})
            </label>
            <input
              type="file"
              accept=".csv,.xlsx,.yml,.xml,.json"
              onChange={(e) => handleImportFileSelect(e.target.files?.[0] ?? null)}
              className="block h-9 w-full rounded-xl px-2.5 py-1.5 text-xs"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
        </div>

        {importFormat !== 'xlsx' && (
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
              Или вставьте содержимое {importFormat.toUpperCase()} напрямую
            </label>
            <textarea
              rows={4}
              value={importContent}
              onChange={(e) => {
                setImportContent(e.target.value);
                setImportIsBase64(false);
                setImportPreview(null);
              }}
              placeholder={
                importFormat === 'csv'
                  ? 'externalId;name;categoryId;price;oldPrice;weightGrams;kcal;protein;fat;carbs;inStock\nsku-101;Филадельфия Лайт;Фирменные роллы;590;;240;380;16;14;42;true'
                  : 'Вставьте JSON (с categories и products) или YML…'
              }
              className="w-full rounded-xl p-3 font-mono-tabular text-xs outline-none"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
        )}

        <div>
          <div className="mb-1.5 text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
            Обновляемые поля при совпадении externalId
          </div>
          <div className="flex flex-wrap gap-3">
            {IMPORT_FIELD_DEFS.map((f) => (
              <ThemedCheckbox
                key={f.key}
                checked={selectedImportFields.includes(f.key)}
                onChange={(checked) =>
                  setSelectedImportFields((prev) =>
                    checked ? [...prev, f.key] : prev.filter((k) => k !== f.key),
                  )
                }
                label={f.label}
              />
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const sampleCsv =
                '\uFEFFexternalId;name;categoryId;price;oldPrice;weightGrams;kcal;protein;fat;carbs;shortDescription;ingredients;inStock;badges;tags;image\n' +
                'sku-demo-1;Филадельфия Классик;Фирменные роллы;640;720;260;410;18;16;44;Нежный ролл с лососем и сливочным сыром;Лосось, сыр филадельфия, рис, нори;true;hit;лосось,ролл;\n' +
                'sku-demo-2;Том Ям с креветками;Горячие супы;590;;350;310;21;14;24;Острый тайский суп на кокосовом молоке;Креветки, кокосовое молоко, шампиньоны, лайм;true;spicy;суп,острое;\n';
              const blob = new Blob([sampleCsv], { type: 'text/csv;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = 'restavo-import-template.csv';
              document.body.appendChild(a);
              a.click();
              a.remove();
              URL.revokeObjectURL(url);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            <DownloadMinimalisticIcon size={14} />
            <span>Шаблон CSV (с КБЖУ)</span>
          </button>

          <button
            type="button"
            disabled={runningImport || !importContent.trim()}
            onClick={() => void handlePreviewImport()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold disabled:opacity-50"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            <RefreshCircleIcon size={14} className={runningImport ? 'animate-spin' : ''} />
            <span>Проверить и предпросмотреть</span>
          </button>

          <button
            type="button"
            disabled={runningImport || !importContent.trim()}
            onClick={() => void handleExecuteImport()}
            className="inline-flex h-9 items-center rounded-xl px-4 text-xs font-semibold disabled:opacity-50"
            style={{
              backgroundColor: 'var(--restavo-accent)',
              color: 'var(--restavo-accent-contrast)',
            }}
          >
            <span>Выполнить импорт</span>
          </button>
        </div>

        {importPreview && (
          <div
            className="rounded-xl p-3.5"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
            }}
          >
            <div className="flex flex-wrap items-center gap-3 text-xs font-semibold">
              <span style={{ color: 'var(--restavo-heading)' }}>
                Всего строк: <span className="font-mono-tabular">{importPreview.totalRows}</span>
              </span>
              <span style={{ color: '#059669' }}>
                Создать: <span className="font-mono-tabular">{importPreview.createCount}</span>
              </span>
              <span style={{ color: '#2563EB' }}>
                Обновить: <span className="font-mono-tabular">{importPreview.updateCount}</span>
              </span>
              <span style={{ color: 'var(--restavo-muted)' }}>
                Пропустить: <span className="font-mono-tabular">{importPreview.skipCount}</span>
              </span>
              <span style={{ color: '#DC2626' }}>
                Ошибок: <span className="font-mono-tabular">{importPreview.errorCount}</span>
              </span>
              {(importPreview.createdCategoriesCount ?? 0) > 0 && (
                <span style={{ color: 'var(--restavo-accent)' }}>
                  Новых категорий: <span className="font-mono-tabular">{importPreview.createdCategoriesCount}</span>
                </span>
              )}
            </div>

            {importPreview.rows.length > 0 && (
              <div className="mt-2.5 max-h-48 overflow-y-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--restavo-border)' }}>
                      <th className="py-1.5 pr-3" style={{ color: 'var(--restavo-muted)' }}>#</th>
                      <th className="py-1.5 pr-3" style={{ color: 'var(--restavo-muted)' }}>externalId</th>
                      <th className="py-1.5 pr-3" style={{ color: 'var(--restavo-muted)' }}>Блюдо</th>
                      <th className="py-1.5 pr-3" style={{ color: 'var(--restavo-muted)' }}>Цена</th>
                      <th className="py-1.5" style={{ color: 'var(--restavo-muted)' }}>Действие</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importPreview.rows.slice(0, 30).map((row) => (
                      <tr key={row.rowIndex} style={{ borderBottom: '1px solid var(--restavo-border)' }}>
                        <td className="py-1.5 pr-3 font-mono-tabular">{row.rowIndex}</td>
                        <td className="py-1.5 pr-3 font-mono-tabular">{row.externalId}</td>
                        <td className="py-1.5 pr-3 font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          {row.name || '—'}
                        </td>
                        <td className="py-1.5 pr-3 font-mono-tabular">{row.price} ₽</td>
                        <td className="py-1.5">
                          <span
                            className="font-semibold"
                            style={{
                              color:
                                row.action === 'create'
                                  ? '#059669'
                                  : row.action === 'update'
                                    ? '#2563EB'
                                    : row.action === 'error'
                                      ? '#DC2626'
                                      : 'var(--restavo-muted)',
                            }}
                          >
                            {row.action === 'error' ? row.error || 'Ошибка' : row.action}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* YML Feed Config */}
      <div
        className="flex flex-col gap-4 rounded-2xl p-5"
        style={{
          backgroundColor: 'var(--restavo-surface)',
          border: '1px solid var(--restavo-border)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
              Публичный / защищённый YML-фид каталога
            </h3>
            <p className="font-mono-tabular text-xs" style={{ color: 'var(--restavo-muted)' }}>
              {ymlConfig?.feedPath ?? '/api/v1/public/catalog.yml'}
              {ymlForm.requireToken ? '?token=<секретный_токен>' : ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Switch
              size="sm"
              checked={ymlForm.enabled}
              onChange={(e) => setYmlForm((p) => ({ ...p, enabled: e.currentTarget.checked }))}
              aria-label="Включить YML-фид"
            />
            <span className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Фид активен
            </span>
          </div>
        </div>

        {revealedYmlToken && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl p-3"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--restavo-accent) 10%, var(--restavo-section))',
              border: '1px solid color-mix(in srgb, var(--restavo-accent) 30%, var(--restavo-border))',
            }}
          >
            <div className="min-w-0 flex-1 text-xs">
              <div className="flex items-center gap-1.5 font-bold" style={{ color: 'var(--restavo-heading)' }}>
                <ShieldKeyholeIcon size={15} />
                <span>Токен YML-фида (показывается один раз):</span>
              </div>
              <div className="mt-1 break-all font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                {revealedYmlToken}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(revealedYmlToken);
                notifySuccess('Токен YML-фида скопирован');
              }}
              className="h-8 rounded-lg px-3 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              Скопировать
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
              Название магазина
            </label>
            <input
              type="text"
              value={ymlForm.shopName}
              onChange={(e) => setYmlForm((p) => ({ ...p, shopName: e.target.value }))}
              className="h-9 w-full rounded-xl px-3 text-xs outline-none"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
              Компания
            </label>
            <input
              type="text"
              value={ymlForm.companyName}
              onChange={(e) => setYmlForm((p) => ({ ...p, companyName: e.target.value }))}
              className="h-9 w-full rounded-xl px-3 text-xs outline-none"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
              URL витрины
            </label>
            <input
              type="url"
              value={ymlForm.siteUrl}
              onChange={(e) => setYmlForm((p) => ({ ...p, siteUrl: e.target.value }))}
              className="h-9 w-full rounded-xl px-3 font-mono-tabular text-xs outline-none"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <ThemedCheckbox
              checked={ymlForm.requireToken}
              onChange={(v) => setYmlForm((p) => ({ ...p, requireToken: v }))}
              label={`Защитить фид токеном${ymlConfig?.hasToken ? ` (${ymlConfig.tokenPreview})` : ''}`}
            />
            <ThemedCheckbox
              checked={ymlForm.includeOutOfStock}
              onChange={(v) => setYmlForm((p) => ({ ...p, includeOutOfStock: v }))}
              label="Включать позиции в стоп-листе"
            />
          </div>
          <div className="flex items-center gap-2">
            {ymlForm.requireToken && (
              <button
                type="button"
                disabled={savingYml}
                onClick={() => void handleSaveYmlConfig(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                <ShieldKeyholeIcon size={14} />
                <span>Ротация токена</span>
              </button>
            )}
            <button
              type="button"
              disabled={savingYml}
              onClick={() => void handleSaveYmlConfig(false)}
              className="inline-flex h-9 items-center rounded-xl px-4 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              {savingYml ? 'Сохраняем…' : 'Сохранить YML-фид'}
            </button>
          </div>
        </div>
      </div>

      {/* Import History */}
      <div
        className="rounded-2xl p-5"
        style={{
          backgroundColor: 'var(--restavo-surface)',
          border: '1px solid var(--restavo-border)',
        }}
      >
        <div className="mb-3 text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--restavo-muted)' }}>
          Журнал импортов ({importJobs.length})
        </div>
        {importJobs.length === 0 ? (
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Запусков импорта ещё не было.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[540px] border-collapse text-left text-xs">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--restavo-border)' }}>
                  <th className="py-2 pr-3" style={{ color: 'var(--restavo-muted)' }}>Дата / Автор</th>
                  <th className="py-2 pr-3" style={{ color: 'var(--restavo-muted)' }}>Формат</th>
                  <th className="py-2 pr-3" style={{ color: 'var(--restavo-muted)' }}>Статус</th>
                  <th className="py-2 pr-3" style={{ color: 'var(--restavo-muted)' }}>Результат</th>
                </tr>
              </thead>
              <tbody>
                {importJobs.map((job) => (
                  <tr key={job.id} style={{ borderBottom: '1px solid var(--restavo-border)' }}>
                    <td className="py-2 pr-3">
                      <div className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {job.createdAt}
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>{job.actorName}</div>
                    </td>
                    <td className="py-2 pr-3 font-mono-tabular uppercase font-semibold">{job.format}</td>
                    <td className="py-2 pr-3">
                      <span
                        className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold"
                        style={{
                          backgroundColor:
                            job.status === 'completed'
                              ? 'rgba(5,150,105,0.12)'
                              : job.status === 'partial'
                                ? 'rgba(217,119,6,0.12)'
                                : 'rgba(220,38,38,0.12)',
                          color:
                            job.status === 'completed'
                              ? '#059669'
                              : job.status === 'partial'
                                ? '#D97706'
                                : '#DC2626',
                        }}
                      >
                        {job.status === 'completed' ? (
                          <CheckCircleIcon size={12} />
                        ) : job.status === 'failed' ? (
                          <CloseCircleIcon size={12} />
                        ) : null}
                        {job.status}
                      </span>
                    </td>
                    <td className="py-2 pr-3 font-mono-tabular" style={{ color: 'var(--restavo-heading)' }}>
                      +{job.createdCount} созд. · {job.updatedCount} обн. · {job.skippedCount} проп. · {job.errorCount} ош.
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
