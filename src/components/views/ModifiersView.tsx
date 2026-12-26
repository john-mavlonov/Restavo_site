import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Drawer, Switch } from '@mantine/core';
import {
  AddCircleIcon,
  AltArrowDownIcon,
  CheckCircleIcon,
  CopyIcon,
  DangerTriangleIcon,
  LayersMinimalisticIcon,
  MagnifierIcon,
  RefreshCircleIcon,
  SettingsMinimalisticIcon,
  StarShineIcon,
  TrashBinTrashIcon,
  Tuning2Icon,
} from '../icons/SolarIcons';
import { usePlatform } from '../../context/PlatformContext';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import type {
  ModifierAiSuggestionResult,
  ModifierDisplaySettings,
  ModifierGroup,
  ModifierGroupListItem,
  ModifierGroupType,
  ModifierGroupUsageMap,
  ModifierNutritionMode,
  ModifierOption,
  ModifierPriceMode,
  ModifierSimulationResult,
  ModifierSlotLayout,
} from '../../types/domain';
import {
  diagnoseModifierGroupConfig,
  isModifierOptionAvailable,
  traceEffectiveModifierGroups,
  type SelectedModifiersMap,
} from '../../utils/commerceEngine';
import { ThemedSelect } from '../ui/ThemedSelect';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';
import {
  DEFAULT_CLIENT_MODIFIER_DISPLAY_SETTINGS,
  ModifierSlotsRenderer,
} from '../modifiers/ModifierSlotsRenderer';
import { apiV1 } from '../../api/client';
import { notifyError } from '../../utils/toastBus';

const GROUP_TYPE_LABELS: Record<ModifierGroupType, string> = {
  single_required: 'Одиночный обязательный (радио)',
  single_optional: 'Одиночный необязательный',
  multi: 'Множественный выбор (чекбоксы)',
  quantity: 'Счётчик количества (− / +)',
  exclude: 'Исключение ингредиентов («Убрать»)',
};

const LAYOUT_OPTIONS: { value: ModifierSlotLayout; label: string }[] = [
  { value: 'chips', label: 'Чипы (компактные теги)' },
  { value: 'list', label: 'Список (построчно)' },
  { value: 'cards', label: 'Карточки (сетка 2 колонки)' },
];

type MainTab = 'registry' | 'display';
type EditorTab = 'rules' | 'options' | 'usage' | 'simulator';

function buildEmptyGroup(): ModifierGroup {
  return {
    id: '',
    name: 'Новая группа модификаторов',
    description: '',
    type: 'multi',
    minSelect: 0,
    maxSelect: 3,
    freeUnitsIncluded: 0,
    isTemplate: false,
    options: [
      {
        id: `mo-${Date.now()}-1`,
        name: 'Дополнительный соус',
        priceMode: 'delta',
        priceValue: 50,
        inStock: true,
        weightDeltaGrams: 30,
        kcalDelta: 45,
      },
    ],
  };
}

export function ModifiersView() {
  const {
    modifierGroups: ctxGroups,
    categories,
    products,
    branches,
    notifySuccess,
    refreshAdminWorkspace,
  } = usePlatform();

  const [mainTab, setMainTab] = usePersistedTab<MainTab>({
    storageKey: 'modifiers_main_tab',
    queryParam: 'tab',
    defaultValue: 'registry',
  });
  const [items, setItems] = useState<ModifierGroupListItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [errorGroupsCount, setErrorGroupsCount] = useState(0);
  const [loading, setLoading] = useState(false);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<ModifierGroupType | 'all'>('all');
  const [branchFilter, setBranchFilter] = useState<string>('all');
  const [onlyErrors, setOnlyErrors] = useState(false);

  // Drag-and-drop reorder state
  const [draggingId, setDraggingId] = useState<string | null>(null);

  // Display settings
  const [displaySettings, setDisplaySettings] = useState<ModifierDisplaySettings>(
    DEFAULT_CLIENT_MODIFIER_DISPLAY_SETTINGS,
  );
  const [savingDisplay, setSavingDisplay] = useState(false);
  const [displayPreviewSelections, setDisplayPreviewSelections] = useState<SelectedModifiersMap>({});

  // EntityEditorDrawer state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorIsNew, setEditorIsNew] = useState(false);
  const [editorTab, setEditorTab] = useState<EditorTab>('rules');
  const [draft, setDraft] = useState<ModifierGroup | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const initialModSnapshotRef = React.useRef<string>('');
  const prevModOpenRef = React.useRef<boolean>(false);
  if (editorOpen && draft && !prevModOpenRef.current) {
    prevModOpenRef.current = true;
    initialModSnapshotRef.current = JSON.stringify(draft);
  } else if (!editorOpen && prevModOpenRef.current) {
    prevModOpenRef.current = false;
    initialModSnapshotRef.current = '';
  }
  const isModifierDirty = Boolean(
    editorOpen && draft && initialModSnapshotRef.current && JSON.stringify(draft) !== initialModSnapshotRef.current,
  );
  useUnsavedChanges('modifiers_editor', isModifierDirty, 'Редактор группы модификаторов');
  const [expandedOptionId, setExpandedOptionId] = useState<string | null>(null);
  const [newOptionName, setNewOptionName] = useState('');
  const [newOptionPrice, setNewOptionPrice] = useState(60);
  const [newOptionMode, setNewOptionMode] = useState<ModifierPriceMode>('delta');

  // Usage map for active draft
  const [draftUsage, setDraftUsage] = useState<ModifierGroupUsageMap | null>(null);
  const [draftUsageLoading, setDraftUsageLoading] = useState(false);

  // AI Assistant state
  const [aiDishName, setAiDishName] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiSuggestion, setAiSuggestion] = useState<ModifierAiSuggestionResult | null>(null);

  // Simulator state inside Editor Drawer
  const [simProductId, setSimProductId] = useState<string>('__sandbox__');
  const [simBranchId, setSimBranchId] = useState<string>('all');
  const [simVariantId, setSimVariantId] = useState<string>('');
  const [simSelections, setSimSelections] = useState<SelectedModifiersMap>({});
  const [serverSim, setServerSim] = useState<ModifierSimulationResult | null>(null);
  const [serverSimLoading, setServerSimLoading] = useState(false);

  // Governed Delete Drawer state
  const [deleteTarget, setDeleteTarget] = useState<ModifierGroup | null>(null);
  const [deleteUsage, setDeleteUsage] = useState<ModifierGroupUsageMap | null>(null);
  const [deleteUsageLoading, setDeleteUsageLoading] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const loadRegistry = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiV1.listModifiers({
        q: searchQuery.trim() || undefined,
        type: typeFilter,
        hasErrors: onlyErrors || undefined,
        branchId: branchFilter !== 'all' ? branchFilter : undefined,
      });
      setItems(res.items);
      setTotalCount(res.total);
      setErrorGroupsCount(res.errorGroupsCount);
      setDisplaySettings(res.displaySettings);
    } catch (err) {
      notifyError(
        'Не удалось загрузить модификаторы',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setLoading(false);
    }
  }, [searchQuery, typeFilter, onlyErrors, branchFilter]);

  useEffect(() => {
    void loadRegistry();
  }, [loadRegistry]);

  const allKnownGroups = useMemo(() => {
    if (items.length > 0 && !searchQuery && typeFilter === 'all' && !onlyErrors) {
      return items.map((i) => i.group);
    }
    return ctxGroups;
  }, [items, ctxGroups, searchQuery, typeFilter, onlyErrors]);

  // Live diagnostics for draft (including cross-group dependsOn checks)
  const draftDiagnostics = useMemo(() => {
    if (!draft) return [];
    const peerGroups = editorIsNew
      ? [draft, ...allKnownGroups]
      : allKnownGroups.map((g) => (g.id === draft.id ? draft : g));
    return diagnoseModifierGroupConfig(
      draft,
      branchFilter !== 'all' ? branchFilter : undefined,
      Date.now(),
      peerGroups,
    );
  }, [draft, editorIsNew, allKnownGroups, branchFilter]);

  const hasBlockingDraftError = useMemo(
    () => draftDiagnostics.some((d) => d.severity === 'error'),
    [draftDiagnostics],
  );

  const openCreateDrawer = () => {
    const fresh = buildEmptyGroup();
    setDraft(fresh);
    setEditorIsNew(true);
    setEditorTab('rules');
    setExpandedOptionId(fresh.options[0]?.id ?? null);
    setDraftUsage(null);
    setAiSuggestion(null);
    setAiDishName('');
    setSimProductId(products[0]?.id ?? '__sandbox__');
    setSimBranchId(branches[0]?.id ?? 'all');
    setSimVariantId('');
    setSimSelections({});
    setServerSim(null);
    setEditorOpen(true);
  };

  const openEditDrawer = async (group: ModifierGroup, initialTab: EditorTab = 'rules') => {
    const cloned: ModifierGroup = {
      ...group,
      dependsOn: group.dependsOn ? { ...group.dependsOn } : undefined,
      options: group.options.map((o) => ({
        ...o,
        branchPrices: o.branchPrices ? { ...o.branchPrices } : undefined,
        branchAvailability: o.branchAvailability ? { ...o.branchAvailability } : undefined,
        allergens: o.allergens ? [...o.allergens] : undefined,
        mutuallyExclusiveWith: o.mutuallyExclusiveWith ? [...o.mutuallyExclusiveWith] : undefined,
        dependsOn: o.dependsOn ? { ...o.dependsOn } : undefined,
      })),
    };
    setDraft(cloned);
    setEditorIsNew(false);
    setEditorTab(initialTab);
    setExpandedOptionId(null);
    setAiSuggestion(null);
    setAiDishName(group.name);
    setSimProductId(products[0]?.id ?? '__sandbox__');
    setSimBranchId(branches[0]?.id ?? 'all');
    setSimVariantId('');
    setSimSelections({});
    setServerSim(null);
    setEditorOpen(true);

    setDraftUsageLoading(true);
    try {
      const res = await apiV1.getModifierDependencies(group.id);
      setDraftUsage(res.usage);
    } catch {
      setDraftUsage(null);
    } finally {
      setDraftUsageLoading(false);
    }
  };

  const handleSaveDraft = async () => {
    if (!draft || !draft.name.trim() || hasBlockingDraftError) return;
    setSavingDraft(true);
    try {
      if (editorIsNew) {
        const { id: _emptyId, ...payload } = draft;
        const created = await apiV1.createModifierGroup(payload);
        notifySuccess('Группа модификаторов создана', created.group.name);
      } else {
        const { id, ...patch } = draft;
        const updated = await apiV1.updateModifierGroup(id, patch);
        notifySuccess(
          'Изменения сохранены',
          `Обновлено для всех связанных товаров (${updated.group.name})`,
        );
      }
      setEditorOpen(false);
      await Promise.all([loadRegistry(), refreshAdminWorkspace()]);
    } catch (err) {
      notifyError(
        'Ошибка сохранения группы',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSavingDraft(false);
    }
  };

  const handleDuplicateGroup = async (group: ModifierGroup) => {
    try {
      const res = await apiV1.duplicateModifierGroup(group.id);
      notifySuccess('Группа продублирована', res.group.name);
      await Promise.all([loadRegistry(), refreshAdminWorkspace()]);
    } catch (err) {
      notifyError(
        'Не удалось дублировать группу',
        err instanceof Error ? err.message : undefined,
      );
    }
  };

  const handleReorderMove = async (fromIndex: number, toIndex: number) => {
    if (toIndex < 0 || toIndex >= items.length || fromIndex === toIndex) return;
    const nextItems = [...items];
    const [moved] = nextItems.splice(fromIndex, 1);
    nextItems.splice(toIndex, 0, moved);
    setItems(nextItems);
    try {
      await apiV1.reorderModifierGroups(nextItems.map((i) => i.group.id));
      await refreshAdminWorkspace();
      notifySuccess('Порядок групп обновлён', moved.group.name);
    } catch (err) {
      notifyError(
        'Не удалось сохранить порядок',
        err instanceof Error ? err.message : undefined,
      );
      await loadRegistry();
    }
  };

  const openGovernedDelete = async (group: ModifierGroup) => {
    setDeleteTarget(group);
    setDeleteUsage(null);
    setDeleteUsageLoading(true);
    try {
      const res = await apiV1.getModifierDependencies(group.id);
      setDeleteUsage(res.usage);
    } catch (err) {
      notifyError(
        'Не удалось проверить связи группы',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setDeleteUsageLoading(false);
    }
  };

  const confirmGovernedDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      const forceDetach = deleteUsage ? !deleteUsage.canDeleteDirectly : false;
      const res = await apiV1.deleteModifierGroup(deleteTarget.id, forceDetach);
      notifySuccess(
        'Группа модификаторов удалена',
        res.detachedCategoriesCount + res.detachedProductsCount + res.detachedVariantsCount > 0
          ? `Отвязано: категорий ${res.detachedCategoriesCount}, блюд ${res.detachedProductsCount}, вариантов ${res.detachedVariantsCount}`
          : deleteTarget.name,
      );
      setDeleteTarget(null);
      setDeleteUsage(null);
      await Promise.all([loadRegistry(), refreshAdminWorkspace()]);
    } catch (err) {
      notifyError(
        'Удаление заблокировано',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setDeleteBusy(false);
    }
  };

  // Draft option helpers
  const addOptionToDraft = () => {
    if (!draft || !newOptionName.trim()) return;
    const nextOption: ModifierOption = {
      id: `mo-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      name: newOptionName.trim(),
      priceMode: draft.type === 'exclude' ? 'free' : newOptionMode,
      priceValue: draft.type === 'exclude' ? 0 : Math.max(0, Number(newOptionPrice) || 0),
      inStock: true,
      maxQty: draft.type === 'quantity' ? 5 : undefined,
      weightDeltaGrams: 0,
      kcalDelta: 0,
    };
    setDraft({ ...draft, options: [...draft.options, nextOption] });
    setNewOptionName('');
    setExpandedOptionId(nextOption.id);
  };

  const updateDraftOption = (optionId: string, patch: Partial<ModifierOption>) => {
    if (!draft) return;
    setDraft({
      ...draft,
      options: draft.options.map((o) => (o.id === optionId ? { ...o, ...patch } : o)),
    });
  };

  const removeDraftOption = (optionId: string) => {
    if (!draft) return;
    setDraft({
      ...draft,
      options: draft.options.filter((o) => o.id !== optionId),
    });
    if (expandedOptionId === optionId) setExpandedOptionId(null);
  };

  const handleRequestAiSuggestions = async () => {
    if (!draft) return;
    const dishQuery = aiDishName.trim() || draft.name.trim();
    if (!dishQuery) return;
    setAiLoading(true);
    setAiSuggestion(null);
    try {
      const res = await apiV1.suggestModifiersAi({
        dishName: dishQuery,
        existingGroupNames: allKnownGroups.map((g) => g.name).slice(0, 20),
        mode: 'suggest_group',
      });
      setAiSuggestion(res.suggestion);
      notifySuccess('ИИ подготовил варианты опций', `Подобрано опций: ${res.suggestion.options.length}`);
    } catch (err) {
      notifyError(
        'ИИ-помощник недоступен',
        err instanceof Error ? err.message : 'Не удалось получить рекомендации ИИ.',
      );
    } finally {
      setAiLoading(false);
    }
  };

  const applyAiSuggestionToDraft = () => {
    if (!draft || !aiSuggestion) return;
    const existingNames = new Set(draft.options.map((o) => o.name.trim().toLowerCase()));
    const suffix = Date.now().toString().slice(-4);
    const addedOptions: ModifierOption[] = aiSuggestion.options
      .filter((opt) => !existingNames.has(opt.name.trim().toLowerCase()))
      .map((opt, idx) => ({
        id: `mo-ai-${suffix}-${idx + 1}`,
        name: opt.name,
        priceMode: opt.priceMode,
        priceValue: opt.priceValue,
        inStock: true,
        weightDeltaGrams: opt.weightDelta,
        kcalDelta: opt.kcalDelta,
        proteinDelta: opt.proteinDelta,
        fatDelta: opt.fatDelta,
        carbsDelta: opt.carbsDelta,
        allergens: opt.allergensDelta,
        maxQty: draft.type === 'quantity' ? (opt.maxQty ?? 5) : undefined,
      }));

    setDraft({
      ...draft,
      minSelect: aiSuggestion.minSelect,
      maxSelect: aiSuggestion.maxSelect,
      freeUnitsIncluded: aiSuggestion.freeUnitsIncluded,
      options: [...draft.options, ...addedOptions],
    });
    notifySuccess('Рекомендации применены', `Добавлено опций: ${addedOptions.length}`);
  };

  // Simulator data for Editor Drawer
  const simProduct = useMemo(
    () => (simProductId !== '__sandbox__' ? products.find((p) => p.id === simProductId) ?? null : null),
    [simProductId, products],
  );
  const simCategory = useMemo(
    () => (simProduct ? categories.find((c) => c.id === simProduct.categoryId) ?? null : null),
    [simProduct, categories],
  );
  const simEffectiveBranch = simBranchId !== 'all' ? simBranchId : undefined;

  const simGroupsAndTrace = useMemo(() => {
    if (!draft) return { groups: [] as ModifierGroup[], trace: [] };
    const mergedAllGroups = editorIsNew
      ? [draft, ...allKnownGroups]
      : allKnownGroups.map((g) => (g.id === draft.id ? draft : g));

    if (simProduct) {
      const trace = traceEffectiveModifierGroups(
        simProduct,
        simCategory,
        mergedAllGroups,
        simVariantId || undefined,
        simEffectiveBranch,
      );
      const active = trace.filter((t) => !t.excludedAt).map((t) => t.group);
      // Ensure draft itself is visible in preview even if not yet attached to this product
      const hasDraft = active.some((g) => g.id === draft.id);
      return {
        groups: hasDraft ? active : [draft, ...active],
        trace: hasDraft
          ? trace
          : [
              {
                groupId: draft.id || '__draft__',
                group: draft,
                origin: 'product' as const,
                sourceLabel: 'Редактируемый черновик',
                overriddenAt: [],
                diagnostics: draftDiagnostics,
              },
              ...trace,
            ],
      };
    }

    return {
      groups: [draft],
      trace: [
        {
          groupId: draft.id || '__draft__',
          group: draft,
          origin: 'product' as const,
          sourceLabel: 'Песочница (690 ₽)',
          overriddenAt: [],
          diagnostics: draftDiagnostics,
        },
      ],
    };
  }, [
    draft,
    editorIsNew,
    allKnownGroups,
    simProduct,
    simCategory,
    simVariantId,
    simEffectiveBranch,
    draftDiagnostics,
  ]);

  const simBaseProductSnapshot = useMemo(() => {
    if (simProduct) {
      const ov = simEffectiveBranch
        ? simProduct.branchOverrides.find((o) => o.branchId === simEffectiveBranch)
        : undefined;
      return {
        ...simProduct,
        price: typeof ov?.localPrice === 'number' && ov.localPrice > 0 ? ov.localPrice : simProduct.price,
      };
    }
    return {
      price: 690,
      weightGrams: 280,
      kcal: 465,
      protein: 24,
      fat: 18,
      carbs: 42,
      allergens: [],
    };
  }, [simProduct, simEffectiveBranch]);

  const runServerSimulation = async () => {
    setServerSimLoading(true);
    try {
      const res = await apiV1.simulateModifiers({
        productId: simProduct?.id,
        variantId: simVariantId || undefined,
        branchId: simEffectiveBranch,
        modifierGroupIds: !simProduct && draft?.id ? [draft.id] : undefined,
        selections: simSelections,
      });
      setServerSim(res.simulation);
      notifySuccess('Серверный расчёт выполнен', `Итого: ${res.simulation.unitPrice} ₽`);
    } catch (err) {
      notifyError(
        'Ошибка серверной симуляции',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setServerSimLoading(false);
    }
  };

  // Save display settings
  const handleSaveDisplaySettings = async () => {
    setSavingDisplay(true);
    try {
      const { updatedAt: _u, ...payload } = displaySettings;
      const res = await apiV1.saveModifierDisplaySettings(payload);
      setDisplaySettings(res.settings);
      notifySuccess('Настройки отображения сохранены', 'Применяется ко всем слотам витрины');
    } catch (err) {
      notifyError(
        'Не удалось сохранить настройки',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setSavingDisplay(false);
    }
  };

  const canReorder = !searchQuery.trim() && typeFilter === 'all' && !onlyErrors;

  return (
    <div className="space-y-5">
      {/* Header + Main Segmented Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Менеджер модификаторов
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Единый реестр групп, сложные правила и КБЖУ, симулятор наследования и JSX-слоты
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-xl p-1"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
            }}
          >
            {(
              [
                { id: 'registry', label: `Реестр (${totalCount})`, icon: LayersMinimalisticIcon },
                { id: 'display', label: 'Отображение слотов', icon: SettingsMinimalisticIcon },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = mainTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMainTab(tab.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
                  style={{
                    backgroundColor: active ? 'var(--restavo-surface)' : 'transparent',
                    color: active ? 'var(--restavo-accent)' : 'var(--restavo-muted)',
                  }}
                >
                  <Icon size={14} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {mainTab === 'registry' && (
            <button
              type="button"
              onClick={openCreateDrawer}
              className="inline-flex h-10 items-center gap-2 rounded-xl px-4 text-xs font-semibold whitespace-nowrap"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              <AddCircleIcon size={16} />
              <span>Создать группу</span>
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: REGISTRY */}
      {mainTab === 'registry' && (
        <div className="space-y-5">
          {/* Search & Filters Bar */}
          <section className="restavo-surface p-4 space-y-3">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
              <div className="md:col-span-4">
                <label
                  htmlFor="mod-search"
                  className="mb-1 block text-[11px] font-medium"
                  style={{ color: 'var(--restavo-muted)' }}
                >
                  Поиск по группе или опции
                </label>
                <div className="relative">
                  <MagnifierIcon
                    size={15}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                    style={{ color: 'var(--restavo-muted)' }}
                  />
                  <input
                    id="mod-search"
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Сыр, прожарка, размер, соус..."
                    className="h-9 w-full rounded-xl pl-9 pr-3 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
              </div>

              <div className="md:col-span-3">
                <ThemedSelect
                  size="sm"
                  label="Тип поведения"
                  value={typeFilter}
                  onChange={(val) => setTypeFilter((val as ModifierGroupType | 'all') || 'all')}
                  data={[
                    { value: 'all', label: 'Все типы' },
                    ...Object.entries(GROUP_TYPE_LABELS).map(([k, label]) => ({
                      value: k,
                      label,
                    })),
                  ]}
                  allowDeselect={false}
                />
              </div>

              <div className="md:col-span-3">
                <ThemedSelect
                  size="sm"
                  label="Диагностика по филиалу"
                  value={branchFilter}
                  onChange={(val) => setBranchFilter(val || 'all')}
                  data={[
                    { value: 'all', label: 'Глобально (все филиалы)' },
                    ...branches.map((b) => ({ value: b.id, label: b.name })),
                  ]}
                  allowDeselect={false}
                />
              </div>

              <div className="flex items-center justify-between gap-2 md:col-span-2">
                <ThemedCheckbox
                  checked={onlyErrors}
                  onChange={setOnlyErrors}
                  label={`Ошибки (${errorGroupsCount})`}
                />
                <button
                  type="button"
                  onClick={() => void loadRegistry()}
                  aria-label="Обновить список"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-text)',
                  }}
                >
                  <RefreshCircleIcon size={16} />
                </button>
              </div>
            </div>

            {!canReorder && (
              <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Сортировка перетаскиванием активна, когда сброшены фильтры поиска и типа.
              </div>
            )}

            {/* Registry List */}
            {loading && items.length === 0 ? (
              <div
                className="rounded-xl p-6 text-center text-xs"
                style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}
              >
                Загружаем реестр модификаторов…
              </div>
            ) : items.length === 0 ? (
              <div
                className="rounded-xl p-6 text-center text-xs"
                style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}
              >
                По текущим фильтрам групп модификаторов не найдено.
              </div>
            ) : (
              <div className="space-y-2">
                {items.map((item, idx) => {
                  const { group, usageCounts, diagnostics, hasErrors } = item;
                  const stoppedCount = group.options.filter(
                    (o) => !isModifierOptionAvailable(o, branchFilter !== 'all' ? branchFilter : undefined),
                  ).length;

                  return (
                    <div
                      key={group.id}
                      draggable={canReorder}
                      onDragStart={() => setDraggingId(group.id)}
                      onDragOver={(e) => {
                        if (canReorder) e.preventDefault();
                      }}
                      onDrop={() => {
                        if (!canReorder || !draggingId || draggingId === group.id) return;
                        const fromIdx = items.findIndex((x) => x.group.id === draggingId);
                        setDraggingId(null);
                        if (fromIdx >= 0) void handleReorderMove(fromIdx, idx);
                      }}
                      onDragEnd={() => setDraggingId(null)}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl p-3.5 transition-colors"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: hasErrors
                          ? '1px solid rgba(220, 38, 38, 0.4)'
                          : draggingId === group.id
                            ? '1px dashed var(--restavo-accent)'
                            : '1px solid var(--restavo-border)',
                      }}
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        {/* Sort order controls */}
                        <div className="flex shrink-0 flex-col items-center gap-0.5 pt-0.5">
                          <button
                            type="button"
                            disabled={!canReorder || idx === 0}
                            onClick={() => void handleReorderMove(idx, idx - 1)}
                            aria-label={`Поднять ${group.name}`}
                            className="inline-flex h-5 w-6 items-center justify-center rounded text-[10px] font-bold disabled:opacity-30"
                            style={{
                              backgroundColor: 'var(--restavo-surface)',
                              border: '1px solid var(--restavo-border)',
                              color: 'var(--restavo-text)',
                            }}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            disabled={!canReorder || idx === items.length - 1}
                            onClick={() => void handleReorderMove(idx, idx + 1)}
                            aria-label={`Опустить ${group.name}`}
                            className="inline-flex h-5 w-6 items-center justify-center rounded text-[10px] font-bold disabled:opacity-30"
                            style={{
                              backgroundColor: 'var(--restavo-surface)',
                              border: '1px solid var(--restavo-border)',
                              color: 'var(--restavo-text)',
                            }}
                          >
                            ↓
                          </button>
                        </div>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className="text-sm font-semibold"
                              style={{ color: 'var(--restavo-heading)' }}
                            >
                              {group.name}
                            </span>
                            <span
                              className="rounded-md px-2 py-0.5 text-[10px] font-semibold"
                              style={{
                                backgroundColor: 'var(--restavo-surface)',
                                border: '1px solid var(--restavo-border)',
                                color: 'var(--restavo-muted)',
                              }}
                            >
                              {GROUP_TYPE_LABELS[group.type]}
                            </span>
                            {(group.freeUnitsIncluded ?? 0) > 0 && (
                              <span
                                className="rounded-md px-2 py-0.5 text-[10px] font-semibold"
                                style={{
                                  backgroundColor: 'rgba(5, 150, 105, 0.12)',
                                  color: '#059669',
                                }}
                              >
                                {group.freeUnitsIncluded} шт. бесплатно
                              </span>
                            )}
                            {group.dependsOn && (
                              <span
                                className="rounded-md px-2 py-0.5 text-[10px] font-semibold"
                                style={{
                                  backgroundColor: 'var(--restavo-accent-soft)',
                                  color: 'var(--restavo-accent)',
                                }}
                              >
                                Условие dependsOn
                              </span>
                            )}
                            {hasErrors && (
                              <span
                                className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold"
                                style={{
                                  backgroundColor: 'rgba(220, 38, 38, 0.12)',
                                  color: '#DC2626',
                                }}
                              >
                                <DangerTriangleIcon size={11} />
                                <span>Ошибка ({diagnostics.filter((d) => d.severity === 'error').length})</span>
                              </span>
                            )}
                          </div>

                          <div
                            className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]"
                            style={{ color: 'var(--restavo-muted)' }}
                          >
                            <span className="font-mono-tabular">
                              Опций: {group.options.length}
                              {stoppedCount > 0 ? ` (в стопе: ${stoppedCount})` : ''}
                            </span>
                            <span className="font-mono-tabular">
                              Лимит: {group.minSelect}..{group.maxSelect || '∞'}
                            </span>
                            <span className="font-mono-tabular">
                              Связи: категорий {usageCounts.categories} · блюд {usageCounts.products}
                              {usageCounts.variants > 0 ? ` · вариантов ${usageCounts.variants}` : ''}
                            </span>
                          </div>

                          {diagnostics.length > 0 && (
                            <div
                              className="text-[11px] font-medium"
                              style={{ color: hasErrors ? '#DC2626' : '#D97706' }}
                            >
                              {diagnostics[0].message}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Row actions */}
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void openEditDrawer(group, 'rules')}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold"
                          style={{
                            backgroundColor: 'var(--restavo-surface)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        >
                          <Tuning2Icon size={14} />
                          <span>Редактировать</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void openEditDrawer(group, 'simulator')}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold"
                          style={{
                            backgroundColor: 'var(--restavo-accent-soft)',
                            color: 'var(--restavo-accent)',
                          }}
                        >
                          <span>Симулятор</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDuplicateGroup(group)}
                          aria-label={`Дублировать ${group.name}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg"
                          style={{
                            backgroundColor: 'var(--restavo-surface)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-text)',
                          }}
                        >
                          <CopyIcon size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void openGovernedDelete(group)}
                          aria-label={`Удалить ${group.name}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg"
                          style={{
                            backgroundColor: 'var(--restavo-surface)',
                            border: '1px solid var(--restavo-border)',
                            color: '#DC2626',
                          }}
                        >
                          <TrashBinTrashIcon size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: DISPLAY SETTINGS & TYPED JSX SLOTS PREVIEW */}
      {mainTab === 'display' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <section className="restavo-surface lg:col-span-5 p-5 space-y-4 h-fit">
            <div>
              <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Настройки отображения JSX-слотов
              </h3>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Управляет 5 стабильными слотами витрины (modifier-block, modifier-group, modifier-option, modifier-counter, modifier-exclusion) без обхода валидатора цен.
              </p>
            </div>

            <ThemedSelect
              label="Раскладка опций по умолчанию"
              value={displaySettings.defaultSlotLayout}
              onChange={(val) =>
                val &&
                setDisplaySettings((prev) => ({
                  ...prev,
                  defaultSlotLayout: val as ModifierSlotLayout,
                }))
              }
              data={LAYOUT_OPTIONS}
              allowDeselect={false}
            />

            <div className="space-y-3 pt-1">
              {(
                [
                  {
                    key: 'showPricesOnOptions',
                    label: 'Показывать цены/доплаты на опциях',
                    desc: 'Выводит +₽ и замещающую цену рядом с названием опции',
                  },
                  {
                    key: 'showNutritionDeltas',
                    label: 'Показывать дельту веса и КБЖУ',
                    desc: 'Отображает +г и +ккал прямо в слоте опции',
                  },
                  {
                    key: 'collapseOptionalGroups',
                    label: 'Сворачивать необязательные группы по умолчанию',
                    desc: 'Обязательные группы всегда остаются раскрытыми',
                  },
                  {
                    key: 'showExclusionBadges',
                    label: 'Бейдж «УБРАТЬ» на исключениях',
                    desc: 'Визуально выделяет исключённые ингредиенты',
                  },
                  {
                    key: 'showFreeUnitsHint',
                    label: 'Подсказка «Первые N шт. бесплатно»',
                    desc: 'Показывает доступный лимит бесплатных добавок',
                  },
                ] as const
              ).map((row) => (
                <div
                  key={row.key}
                  className="flex items-center justify-between gap-3 rounded-xl px-3 py-2.5"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                  }}
                >
                  <div>
                    <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      {row.label}
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      {row.desc}
                    </div>
                  </div>
                  <Switch
                    size="sm"
                    color="indigo"
                    checked={displaySettings[row.key]}
                    onChange={(e) =>
                      setDisplaySettings((prev) => ({ ...prev, [row.key]: e.currentTarget.checked }))
                    }
                    aria-label={row.label}
                  />
                </div>
              ))}
            </div>

            <button
              type="button"
              disabled={savingDisplay}
              onClick={() => void handleSaveDisplaySettings()}
              className="h-10 w-full rounded-xl text-xs font-semibold disabled:opacity-40"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              {savingDisplay ? 'Сохраняем…' : 'Сохранить настройки слотов'}
            </button>
          </section>

          <section className="restavo-surface lg:col-span-7 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Живой предпросмотр слотов витрины
                </h3>
                <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Демонстрация первых 3 групп с текущими настройками отображения
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDisplayPreviewSelections({})}
                className="h-8 rounded-lg px-2.5 text-xs font-medium"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-text)',
                }}
              >
                Сбросить выбор
              </button>
            </div>

            <ModifierSlotsRenderer
              baseProduct={{ price: 690, weightGrams: 320, kcal: 540, protein: 26, fat: 22, carbs: 48 }}
              groups={allKnownGroups.slice(0, 3)}
              selections={displayPreviewSelections}
              onSelectionsChange={setDisplayPreviewSelections}
              displaySettings={displaySettings}
            />
          </section>
        </div>
      )}

      {/* 4-TAB ENTITY EDITOR DRAWER */}
      <Drawer
        opened={editorOpen}
        onClose={() => {
          if (!savingDraft) setEditorOpen(false);
        }}
        position="right"
        size="xl"
        title={
          draft
            ? editorIsNew
              ? 'Новая группа модификаторов'
              : `Редактирование: ${draft.name}`
            : 'Модификаторы'
        }
      >
        {draft && (
          <div className="flex h-full flex-col gap-4 pb-4">
            {/* Drawer 4 Tabs */}
            <div
              className="flex flex-wrap gap-1.5 border-b pb-3"
              style={{ borderColor: 'var(--restavo-border)' }}
            >
              {(
                [
                  { id: 'rules', label: '1. Правила и условия' },
                  { id: 'options', label: `2. Опции, КБЖУ и филиалы (${draft.options.length})` },
                  { id: 'usage', label: '3. Связи в каталоге' },
                  { id: 'simulator', label: '4. Симулятор (филиал / товар)' },
                ] as const
              ).map((t) => {
                const active = editorTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setEditorTab(t.id)}
                    className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
                      color: active ? 'var(--restavo-accent)' : 'var(--restavo-muted)',
                    }}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>

            {/* Blocking Diagnostics Banner */}
            {draftDiagnostics.length > 0 && (
              <div
                className="space-y-1 rounded-xl p-3 text-xs"
                style={{
                  backgroundColor: hasBlockingDraftError
                    ? 'rgba(220, 38, 38, 0.08)'
                    : 'rgba(217, 119, 6, 0.08)',
                  border: hasBlockingDraftError
                    ? '1px solid rgba(220, 38, 38, 0.35)'
                    : '1px solid rgba(217, 119, 6, 0.35)',
                }}
              >
                <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  <DangerTriangleIcon
                    size={15}
                    style={{ color: hasBlockingDraftError ? '#DC2626' : '#D97706' }}
                  />
                  <span>
                    {hasBlockingDraftError
                      ? 'Сохранение заблокировано до исправления противоречий:'
                      : 'Предупреждения конфигурации:'}
                  </span>
                </div>
                {draftDiagnostics.map((d, idx) => (
                  <div
                    key={`${d.code}-${idx}`}
                    style={{ color: d.severity === 'error' ? '#DC2626' : '#D97706' }}
                  >
                    {d.message}
                  </div>
                ))}
              </div>
            )}

            {/* DRAWER TAB 1: RULES */}
            {editorTab === 'rules' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="draft-mg-name"
                      className="mb-1 block text-xs font-medium"
                      style={{ color: 'var(--restavo-muted)' }}
                    >
                      Название группы
                    </label>
                    <input
                      id="draft-mg-name"
                      type="text"
                      value={draft.name}
                      onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                      className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  </div>

                  <ThemedSelect
                    label="Поведение (5 типов)"
                    value={draft.type}
                    onChange={(val) => {
                      if (!val) return;
                      const nextType = val as ModifierGroupType;
                      setDraft({
                        ...draft,
                        type: nextType,
                        minSelect: nextType === 'single_required' ? 1 : draft.minSelect,
                        maxSelect:
                          nextType === 'single_required' || nextType === 'single_optional'
                            ? 1
                            : draft.maxSelect,
                      });
                    }}
                    data={Object.entries(GROUP_TYPE_LABELS).map(([k, label]) => ({
                      value: k,
                      label,
                    }))}
                    allowDeselect={false}
                  />
                </div>

                <div>
                  <label
                    htmlFor="draft-mg-desc"
                    className="mb-1 block text-xs font-medium"
                    style={{ color: 'var(--restavo-muted)' }}
                  >
                    Подсказка для гостя (необязательно)
                  </label>
                  <input
                    id="draft-mg-desc"
                    type="text"
                    value={draft.description ?? ''}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                    placeholder="Например: Выберите до 3 соусов, первый — бесплатно"
                    className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="draft-mg-min"
                      className="mb-1 block text-[11px] font-medium"
                      style={{ color: 'var(--restavo-muted)' }}
                    >
                      Минимум (minSelect)
                    </label>
                    <input
                      id="draft-mg-min"
                      type="number"
                      min={0}
                      max={50}
                      value={draft.minSelect}
                      onChange={(e) =>
                        setDraft({ ...draft, minSelect: Math.max(0, Number(e.target.value) || 0) })
                      }
                      className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="draft-mg-max"
                      className="mb-1 block text-[11px] font-medium"
                      style={{ color: 'var(--restavo-muted)' }}
                    >
                      Максимум (0 = без лимита)
                    </label>
                    <input
                      id="draft-mg-max"
                      type="number"
                      min={0}
                      max={50}
                      value={draft.maxSelect}
                      onChange={(e) =>
                        setDraft({ ...draft, maxSelect: Math.max(0, Number(e.target.value) || 0) })
                      }
                      className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="draft-mg-free"
                      className="mb-1 block text-[11px] font-medium"
                      style={{ color: 'var(--restavo-muted)' }}
                    >
                      Первые N шт. бесплатно
                    </label>
                    <input
                      id="draft-mg-free"
                      type="number"
                      min={0}
                      max={20}
                      value={draft.freeUnitsIncluded ?? 0}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          freeUnitsIncluded: Math.max(0, Math.round(Number(e.target.value) || 0)),
                        })
                      }
                      className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  </div>
                </div>

                {/* Cross-group dependsOn rule */}
                <div
                  className="rounded-xl p-3.5 space-y-3"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                  }}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        Условная видимость (dependsOn)
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        Показывать или скрывать эту группу в зависимости от выбранной опции в другой группе
                      </div>
                    </div>
                    <Switch
                      size="sm"
                      color="indigo"
                      checked={Boolean(draft.dependsOn)}
                      onChange={(e) => {
                        if (!e.currentTarget.checked) {
                          setDraft({ ...draft, dependsOn: undefined });
                        } else {
                          const other = allKnownGroups.find((g) => g.id !== draft.id && g.options.length > 0);
                          if (other) {
                            setDraft({
                              ...draft,
                              dependsOn: {
                                groupId: other.id,
                                optionId: other.options[0].id,
                                mode: 'show_if_selected',
                              },
                            });
                          }
                        }
                      }}
                      aria-label="Включить условную видимость dependsOn"
                    />
                  </div>

                  {draft.dependsOn && (
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                      <ThemedSelect
                        size="xs"
                        label="Родительская группа"
                        value={draft.dependsOn.groupId}
                        onChange={(val) => {
                          if (!val) return;
                          const target = allKnownGroups.find((g) => g.id === val);
                          setDraft({
                            ...draft,
                            dependsOn: {
                              groupId: val,
                              optionId: target?.options[0]?.id ?? '',
                              mode: draft.dependsOn?.mode ?? 'show_if_selected',
                            },
                          });
                        }}
                        data={allKnownGroups
                          .filter((g) => g.id !== draft.id)
                          .map((g) => ({ value: g.id, label: g.name }))}
                        allowDeselect={false}
                      />
                      <ThemedSelect
                        size="xs"
                        label="Опция-триггер"
                        value={draft.dependsOn.optionId}
                        onChange={(val) =>
                          val &&
                          setDraft({
                            ...draft,
                            dependsOn: { ...draft.dependsOn!, optionId: val },
                          })
                        }
                        data={(
                          allKnownGroups.find((g) => g.id === draft.dependsOn?.groupId)?.options ?? []
                        ).map((o) => ({ value: o.id, label: o.name }))}
                        allowDeselect={false}
                      />
                      <ThemedSelect
                        size="xs"
                        label="Действие"
                        value={draft.dependsOn.mode ?? 'show_if_selected'}
                        onChange={(val) =>
                          val &&
                          setDraft({
                            ...draft,
                            dependsOn: {
                              ...draft.dependsOn!,
                              mode: val as 'show_if_selected' | 'hide_if_selected',
                            },
                          })
                        }
                        data={[
                          { value: 'show_if_selected', label: 'Показать, если выбрано' },
                          { value: 'hide_if_selected', label: 'Скрыть, если выбрано' },
                        ]}
                        allowDeselect={false}
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* DRAWER TAB 2: OPTIONS, KBJU, BRANCHES & AI */}
            {editorTab === 'options' && (
              <div className="space-y-4">
                {/* AI Assistant Bar */}
                <div
                  className="rounded-xl p-3.5 space-y-2.5"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      <StarShineIcon size={15} style={{ color: 'var(--restavo-accent)' }} />
                      <span>ИИ-подбор опций, цен, веса и КБЖУ</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={aiDishName}
                      onChange={(e) => setAiDishName(e.target.value)}
                      placeholder="Блюдо или контекст (например: Пицца Маргарита 30 см)"
                      aria-label="Контекст блюда для ИИ-подбора"
                      className="h-9 min-w-[200px] flex-1 rounded-xl px-3 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-surface)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                    <button
                      type="button"
                      disabled={aiLoading}
                      onClick={() => void handleRequestAiSuggestions()}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-40"
                      style={{
                        backgroundColor: 'var(--restavo-accent)',
                        color: 'var(--restavo-accent-contrast)',
                      }}
                    >
                      <StarShineIcon size={14} />
                      <span>{aiLoading ? 'Подбираем…' : 'Подобрать опции (ИИ)'}</span>
                    </button>
                  </div>

                  {aiSuggestion && (
                    <div
                      className="space-y-2 rounded-xl p-3 text-xs"
                      style={{
                        backgroundColor: 'var(--restavo-surface)',
                        border: '1px solid var(--restavo-border)',
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          {aiSuggestion.suggestedGroupName} ({aiSuggestion.options.length} опций)
                        </div>
                        <button
                          type="button"
                          onClick={applyAiSuggestionToDraft}
                          className="inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold"
                          style={{
                            backgroundColor: 'rgba(5, 150, 105, 0.14)',
                            color: '#059669',
                          }}
                        >
                          <CheckCircleIcon size={13} />
                          <span>Применить опции</span>
                        </button>
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        {aiSuggestion.rationale}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {aiSuggestion.options.map((opt, idx) => (
                          <span
                            key={idx}
                            className="font-mono-tabular rounded-lg px-2 py-1 text-[11px]"
                            style={{
                              backgroundColor: 'var(--restavo-section)',
                              color: 'var(--restavo-heading)',
                            }}
                          >
                            {opt.name} · {opt.priceValue > 0 ? `+${opt.priceValue} ₽` : '0 ₽'} ·{' '}
                            {opt.weightDelta} г / {opt.kcalDelta} ккал
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Options List with Expandable Advanced Editor */}
                <div className="space-y-2">
                  {draft.options.map((opt) => {
                    const expanded = expandedOptionId === opt.id;
                    const available = isModifierOptionAvailable(opt);
                    const tempStopped = Boolean(opt.stopUntil && Date.parse(opt.stopUntil) > Date.now());

                    return (
                      <div
                        key={opt.id}
                        className="rounded-xl overflow-hidden"
                        style={{
                          backgroundColor: 'var(--restavo-section)',
                          border: '1px solid var(--restavo-border)',
                        }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                          <button
                            type="button"
                            onClick={() => setExpandedOptionId(expanded ? null : opt.id)}
                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          >
                            <AltArrowDownIcon
                              size={14}
                              style={{
                                color: 'var(--restavo-muted)',
                                transform: expanded ? 'rotate(0deg)' : 'rotate(-90deg)',
                              }}
                            />
                            <div className="min-w-0">
                              <div className="truncate font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                                {opt.name}
                                {opt.isDefault ? ' ★' : ''}
                              </div>
                              <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                                {opt.priceMode === 'free'
                                  ? 'Бесплатно'
                                  : opt.priceMode === 'override'
                                    ? `Замена → ${opt.priceValue} ₽`
                                    : `+${opt.priceValue} ₽`}
                                {(opt.weightDeltaGrams ?? 0) !== 0 ? ` · ${opt.weightDeltaGrams} г` : ''}
                                {(opt.kcalDelta ?? 0) !== 0 ? ` · ${opt.kcalDelta} ккал` : ''}
                                {opt.mutuallyExclusiveWith && opt.mutuallyExclusiveWith.length > 0
                                  ? ` · взаимоискл.(${opt.mutuallyExclusiveWith.length})`
                                  : ''}
                                {opt.isImmutable ? ' · защищён' : ''}
                              </div>
                            </div>
                          </button>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                updateDraftOption(opt.id, {
                                  stopUntil: tempStopped
                                    ? null
                                    : new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
                                })
                              }
                              className="h-7 rounded-lg px-2 text-[11px] font-medium"
                              style={{
                                backgroundColor: tempStopped
                                  ? 'rgba(217, 119, 6, 0.14)'
                                  : 'var(--restavo-surface)',
                                border: '1px solid var(--restavo-border)',
                                color: tempStopped ? '#D97706' : 'var(--restavo-muted)',
                              }}
                            >
                              {tempStopped ? 'Снять 2ч' : 'Стоп 2ч'}
                            </button>
                            <Switch
                              size="sm"
                              color="indigo"
                              checked={opt.inStock}
                              onChange={() =>
                                updateDraftOption(opt.id, { inStock: !opt.inStock, stopUntil: null })
                              }
                              aria-label={`Наличие опции ${opt.name}`}
                            />
                            <span
                              className="w-16 text-right text-[11px] font-semibold"
                              style={{ color: available ? '#059669' : '#DC2626' }}
                            >
                              {available ? 'В наличии' : 'Стоп'}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeDraftOption(opt.id)}
                              aria-label={`Удалить опцию ${opt.name}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg"
                              style={{
                                backgroundColor: 'var(--restavo-surface)',
                                border: '1px solid var(--restavo-border)',
                                color: '#DC2626',
                              }}
                            >
                              <TrashBinTrashIcon size={13} />
                            </button>
                          </div>
                        </div>

                        {expanded && (
                          <div
                            className="space-y-3 border-t p-3.5 text-xs"
                            style={{
                              backgroundColor: 'var(--restavo-surface)',
                              borderColor: 'var(--restavo-border)',
                            }}
                          >
                            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
                              <div className="sm:col-span-2">
                                <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                                  Название опции
                                </label>
                                <input
                                  type="text"
                                  value={opt.name}
                                  onChange={(e) => updateDraftOption(opt.id, { name: e.target.value })}
                                  className="h-8 w-full rounded-lg px-2.5 text-xs outline-none"
                                  style={{
                                    backgroundColor: 'var(--restavo-section)',
                                    border: '1px solid var(--restavo-border)',
                                    color: 'var(--restavo-heading)',
                                  }}
                                />
                              </div>
                              <ThemedSelect
                                size="xs"
                                label="Режим цены"
                                value={opt.priceMode}
                                onChange={(val) =>
                                  val && updateDraftOption(opt.id, { priceMode: val as ModifierPriceMode })
                                }
                                data={[
                                  { value: 'delta', label: 'Доплата (+₽)' },
                                  { value: 'override', label: 'Замена цены' },
                                  { value: 'free', label: 'Бесплатно' },
                                ]}
                                allowDeselect={false}
                              />
                              <div>
                                <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                                  Цена (₽)
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  value={opt.priceValue}
                                  onChange={(e) =>
                                    updateDraftOption(opt.id, {
                                      priceValue: Math.max(0, Number(e.target.value) || 0),
                                    })
                                  }
                                  className="font-mono-tabular h-8 w-full rounded-lg px-2.5 text-xs outline-none"
                                  style={{
                                    backgroundColor: 'var(--restavo-section)',
                                    border: '1px solid var(--restavo-border)',
                                    color: 'var(--restavo-heading)',
                                  }}
                                />
                              </div>
                            </div>

                            {/* Rules: maxQty, mutexGroup, nutritionMode, default, locked */}
                            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                              <div>
                                <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                                  maxQty (счётчик)
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  max={50}
                                  value={opt.maxQty ?? 10}
                                  onChange={(e) =>
                                    updateDraftOption(opt.id, {
                                      maxQty: Math.max(1, Math.min(50, Number(e.target.value) || 1)),
                                    })
                                  }
                                  className="font-mono-tabular h-8 w-full rounded-lg px-2.5 text-xs outline-none"
                                  style={{
                                    backgroundColor: 'var(--restavo-section)',
                                    border: '1px solid var(--restavo-border)',
                                    color: 'var(--restavo-heading)',
                                  }}
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                                  Взаимоисключения (ID опций)
                                </label>
                                <input
                                  type="text"
                                  value={(opt.mutuallyExclusiveWith ?? []).join(', ')}
                                  onChange={(e) => {
                                    const ids = e.target.value
                                      .split(',')
                                      .map((s) => s.trim())
                                      .filter(Boolean);
                                    updateDraftOption(opt.id, {
                                      mutuallyExclusiveWith: ids.length > 0 ? ids : undefined,
                                    });
                                  }}
                                  placeholder="mo-1, mo-2"
                                  className="h-8 w-full rounded-lg px-2.5 text-xs outline-none"
                                  style={{
                                    backgroundColor: 'var(--restavo-section)',
                                    border: '1px solid var(--restavo-border)',
                                    color: 'var(--restavo-heading)',
                                  }}
                                />
                              </div>
                              <ThemedSelect
                                size="xs"
                                label="Режим КБЖУ"
                                value={opt.nutritionMode ?? (draft.type === 'exclude' ? 'subtract' : 'add')}
                                onChange={(val) =>
                                  val &&
                                  updateDraftOption(opt.id, {
                                    nutritionMode: val as ModifierNutritionMode,
                                  })
                                }
                                data={[
                                  { value: 'add', label: 'Прибавить (add)' },
                                  { value: 'subtract', label: 'Вычесть (subtract)' },
                                  { value: 'replace', label: 'Заменить (replace)' },
                                ]}
                                allowDeselect={false}
                              />
                              <div className="flex flex-col justify-end gap-1.5 pb-1">
                                <ThemedCheckbox
                                  checked={Boolean(opt.isDefault)}
                                  label="Выбрано по умолчанию"
                                  onChange={(v) => updateDraftOption(opt.id, { isDefault: v })}
                                />
                                {draft.type === 'exclude' && (
                                  <ThemedCheckbox
                                    checked={Boolean(opt.isImmutable)}
                                    label="Запретить убирать"
                                    onChange={(v) => updateDraftOption(opt.id, { isImmutable: v })}
                                  />
                                )}
                              </div>
                            </div>

                            {/* Weight & KBJU */}
                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                              {(
                                [
                                  { key: 'weightDeltaGrams', label: 'Вес (г)' },
                                  { key: 'kcalDelta', label: 'Ккал' },
                                  { key: 'proteinDelta', label: 'Белки' },
                                  { key: 'fatDelta', label: 'Жиры' },
                                  { key: 'carbsDelta', label: 'Углеводы' },
                                ] as const
                              ).map((nf) => (
                                <div key={nf.key}>
                                  <label className="mb-1 block text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                                    {nf.label}
                                  </label>
                                  <input
                                    type="number"
                                    value={opt[nf.key] ?? 0}
                                    onChange={(e) =>
                                      updateDraftOption(opt.id, { [nf.key]: Number(e.target.value) || 0 })
                                    }
                                    className="font-mono-tabular h-8 w-full rounded-lg px-2 text-xs outline-none"
                                    style={{
                                      backgroundColor: 'var(--restavo-section)',
                                      border: '1px solid var(--restavo-border)',
                                      color: 'var(--restavo-heading)',
                                    }}
                                  />
                                </div>
                              ))}
                            </div>

                            {/* Per-Branch Price & Stock Overrides */}
                            {branches.length > 0 && (
                              <div className="space-y-1.5 pt-1">
                                <div className="text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                                  Локальные цены и стоп-лист по филиалам
                                </div>
                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                  {branches.map((branch) => {
                                    const bPrice = opt.branchPrices?.[branch.id];
                                    const bAvail = opt.branchAvailability?.[branch.id]?.inStock ?? true;
                                    return (
                                      <div
                                        key={branch.id}
                                        className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5"
                                        style={{
                                          backgroundColor: 'var(--restavo-section)',
                                          border: '1px solid var(--restavo-border)',
                                        }}
                                      >
                                        <span className="truncate text-[11px] font-medium" style={{ color: 'var(--restavo-heading)' }}>
                                          {branch.name}
                                        </span>
                                        <div className="flex items-center gap-2">
                                          <input
                                            type="number"
                                            placeholder={`${opt.priceValue} ₽`}
                                            value={bPrice ?? ''}
                                            onChange={(e) => {
                                              const nextPrices = { ...(opt.branchPrices ?? {}) };
                                              if (e.target.value === '') {
                                                delete nextPrices[branch.id];
                                              } else {
                                                nextPrices[branch.id] = Math.max(0, Number(e.target.value) || 0);
                                              }
                                              updateDraftOption(opt.id, {
                                                branchPrices:
                                                  Object.keys(nextPrices).length > 0 ? nextPrices : undefined,
                                              });
                                            }}
                                            aria-label={`Цена опции ${opt.name} в филиале ${branch.name}`}
                                            className="font-mono-tabular h-7 w-20 rounded-md px-2 text-[11px] outline-none"
                                            style={{
                                              backgroundColor: 'var(--restavo-surface)',
                                              border: '1px solid var(--restavo-border)',
                                              color: 'var(--restavo-heading)',
                                            }}
                                          />
                                          <Switch
                                            size="xs"
                                            color="indigo"
                                            checked={bAvail}
                                            onChange={() => {
                                              const nextAvail = {
                                                ...(opt.branchAvailability ?? {}),
                                                [branch.id]: {
                                                  inStock: !bAvail,
                                                  availabilityMode: !bAvail
                                                    ? ('inherit' as const)
                                                    : ('force_off' as const),
                                                },
                                              };
                                              updateDraftOption(opt.id, { branchAvailability: nextAvail });
                                            }}
                                            aria-label={`Наличие опции ${opt.name} в филиале ${branch.name}`}
                                          />
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Add option inline bar */}
                <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-12">
                  <input
                    type="text"
                    value={newOptionName}
                    onChange={(e) => setNewOptionName(e.target.value)}
                    placeholder="Название новой опции..."
                    aria-label="Название новой опции"
                    className="h-9 rounded-xl px-3 text-xs outline-none sm:col-span-5"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                  {draft.type !== 'exclude' && (
                    <>
                      <div className="sm:col-span-3">
                        <ThemedSelect
                          size="xs"
                          aria-label="Режим цены новой опции"
                          value={newOptionMode}
                          onChange={(val) => val && setNewOptionMode(val as ModifierPriceMode)}
                          data={[
                            { value: 'delta', label: 'Доплата (+₽)' },
                            { value: 'override', label: 'Замена цены' },
                            { value: 'free', label: 'Бесплатно' },
                          ]}
                          allowDeselect={false}
                        />
                      </div>
                      <input
                        type="number"
                        value={newOptionPrice}
                        onChange={(e) => setNewOptionPrice(Number(e.target.value))}
                        aria-label="Цена новой опции"
                        className="font-mono-tabular h-9 rounded-xl px-3 text-xs outline-none sm:col-span-2"
                        style={{
                          backgroundColor: 'var(--restavo-section)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      />
                    </>
                  )}
                  <button
                    type="button"
                    disabled={!newOptionName.trim()}
                    onClick={addOptionToDraft}
                    className="h-9 rounded-xl px-3 text-xs font-semibold disabled:opacity-40 sm:col-span-2"
                    style={{
                      backgroundColor: 'var(--restavo-accent)',
                      color: 'var(--restavo-accent-contrast)',
                    }}
                  >
                    Добавить
                  </button>
                </div>
              </div>
            )}

            {/* DRAWER TAB 3: USAGE MAP */}
            {editorTab === 'usage' && (
              <div className="space-y-3">
                {editorIsNew ? (
                  <div
                    className="rounded-xl p-4 text-xs"
                    style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}
                  >
                    Сохраните группу, чтобы увидеть её привязки к категориям и блюдам.
                  </div>
                ) : draftUsageLoading ? (
                  <div
                    className="rounded-xl p-4 text-xs"
                    style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}
                  >
                    Загружаем карту использования…
                  </div>
                ) : draftUsage ? (
                  <div className="space-y-3">
                    <div
                      className="rounded-xl p-3.5 text-xs"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                      }}
                    >
                      <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        Всего связей в каталоге: {draftUsage.totalUsages}
                      </span>
                      <span className="ml-2" style={{ color: 'var(--restavo-muted)' }}>
                        (любое изменение цены или правила в этой группе мгновенно применяется ко всем связанным позициям)
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="restavo-section-bg p-3 space-y-1.5">
                        <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          Категории ({draftUsage.categories.length})
                        </div>
                        {draftUsage.categories.length === 0 ? (
                          <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            Нет привязок
                          </div>
                        ) : (
                          draftUsage.categories.map((c) => (
                            <div key={c.id} className="text-xs" style={{ color: 'var(--restavo-text)' }}>
                              {c.name}
                            </div>
                          ))
                        )}
                      </div>

                      <div className="restavo-section-bg p-3 space-y-1.5">
                        <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          Блюда ({draftUsage.products.length})
                        </div>
                        {draftUsage.products.length === 0 ? (
                          <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            Нет прямых привязок
                          </div>
                        ) : (
                          draftUsage.products.map((p) => (
                            <div key={p.id} className="text-xs" style={{ color: 'var(--restavo-text)' }}>
                              {p.name}
                              {p.viaOverride ? ' (override)' : ''}
                            </div>
                          ))
                        )}
                      </div>

                      <div className="restavo-section-bg p-3 space-y-1.5">
                        <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          Варианты ({draftUsage.variants.length})
                        </div>
                        {draftUsage.variants.length === 0 ? (
                          <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            Нет привязок к вариантам
                          </div>
                        ) : (
                          draftUsage.variants.map((v) => (
                            <div
                              key={`${v.productId}-${v.variantId}`}
                              className="text-xs"
                              style={{ color: 'var(--restavo-text)' }}
                            >
                              {v.productName} · {v.variantName}
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            )}

            {/* DRAWER TAB 4: SIMULATOR */}
            {editorTab === 'simulator' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <ThemedSelect
                    size="xs"
                    label="Блюдо для теста"
                    value={simProductId}
                    onChange={(val) => {
                      setSimProductId(val || '__sandbox__');
                      setSimVariantId('');
                      setSimSelections({});
                      setServerSim(null);
                    }}
                    data={[
                      { value: '__sandbox__', label: 'Песочница (база 690 ₽)' },
                      ...products.map((p) => ({ value: p.id, label: `${p.name} (${p.price} ₽)` })),
                    ]}
                    allowDeselect={false}
                  />
                  <ThemedSelect
                    size="xs"
                    label="Филиал (цены и стоп-лист)"
                    value={simBranchId}
                    onChange={(val) => {
                      setSimBranchId(val || 'all');
                      setServerSim(null);
                    }}
                    data={[
                      { value: 'all', label: 'Базовый (без переопределений)' },
                      ...branches.map((b) => ({ value: b.id, label: b.name })),
                    ]}
                    allowDeselect={false}
                  />
                  {simProduct?.variants && simProduct.variants.length > 0 ? (
                    <ThemedSelect
                      size="xs"
                      label="Вариант блюда"
                      value={simVariantId}
                      onChange={(val) => {
                        setSimVariantId(val || '');
                        setServerSim(null);
                      }}
                      data={[
                        { value: '', label: 'Базовый вариант' },
                        ...simProduct.variants.map((v) => ({ value: v.id, label: v.name })),
                      ]}
                      allowDeselect={false}
                    />
                  ) : (
                    <div className="flex items-end">
                      <button
                        type="button"
                        disabled={serverSimLoading || editorIsNew}
                        onClick={() => void runServerSimulation()}
                        className="h-8 w-full rounded-lg px-3 text-xs font-semibold disabled:opacity-40"
                        style={{
                          backgroundColor: 'var(--restavo-section)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-accent)',
                        }}
                      >
                        {serverSimLoading ? 'Проверяем…' : 'Сверить с сервером'}
                      </button>
                    </div>
                  )}
                </div>

                {simProduct?.variants && simProduct.variants.length > 0 && !editorIsNew && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={serverSimLoading}
                      onClick={() => void runServerSimulation()}
                      className="h-8 rounded-lg px-3 text-xs font-semibold disabled:opacity-40"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-accent)',
                      }}
                    >
                      {serverSimLoading ? 'Проверяем…' : 'Сверить расчёт на сервере'}
                    </button>
                  </div>
                )}

                <ModifierSlotsRenderer
                  baseProduct={simBaseProductSnapshot}
                  groups={simGroupsAndTrace.groups}
                  selections={simSelections}
                  onSelectionsChange={(next) => {
                    setSimSelections(next);
                    setServerSim(null);
                  }}
                  branchId={simEffectiveBranch}
                  branchLocalPrice={simBaseProductSnapshot.price}
                  variantId={simVariantId || undefined}
                  displaySettings={displaySettings}
                  inheritanceTrace={simGroupsAndTrace.trace}
                />

                {serverSim && (
                  <div
                    className="space-y-1.5 rounded-xl p-3.5 text-xs"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                    }}
                  >
                    <div className="flex items-center justify-between font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      <span>Ответ серверного симулятора (POST /api/v1/admin/modifiers/simulate)</span>
                      <span className="font-mono-tabular" style={{ color: 'var(--restavo-accent)' }}>
                        {serverSim.unitPrice.toLocaleString('ru-RU')} ₽
                      </span>
                    </div>
                    <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      Ключ корзины: {serverSim.canonicalCartKey}
                    </div>
                    <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      Вес: {serverSim.weightGrams} г · {serverSim.kcal} ккал · Б/Ж/У:{' '}
                      {serverSim.protein}/{serverSim.fat}/{serverSim.carbs}
                    </div>
                    {serverSim.kitchenModifications.length > 0 && (
                      <div className="text-[11px]" style={{ color: 'var(--restavo-text)' }}>
                        Кухня:{' '}
                        {serverSim.kitchenModifications
                          .map((m) => `${m.kind}:${m.ingredient}${m.quantity && m.quantity > 1 ? ` ×${m.quantity}` : ''}`)
                          .join(', ')}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Drawer Footer */}
            <div
              className="mt-auto flex items-center justify-end gap-2 pt-3"
              style={{ borderTop: '1px solid var(--restavo-border)' }}
            >
              <button
                type="button"
                disabled={savingDraft}
                onClick={() => setEditorOpen(false)}
                className="h-10 rounded-xl px-4 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  color: 'var(--restavo-text)',
                }}
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={savingDraft || !draft.name.trim() || hasBlockingDraftError}
                onClick={() => void handleSaveDraft()}
                className="h-10 rounded-xl px-5 text-xs font-semibold disabled:opacity-40"
                style={{
                  backgroundColor: 'var(--restavo-accent)',
                  color: 'var(--restavo-accent-contrast)',
                }}
              >
                {savingDraft
                  ? 'Сохраняем…'
                  : editorIsNew
                    ? 'Создать группу'
                    : 'Сохранить изменения'}
              </button>
            </div>
          </div>
        )}
      </Drawer>

      {/* GOVERNED DELETE DRAWER */}
      <Drawer
        opened={Boolean(deleteTarget)}
        onClose={() => {
          if (!deleteBusy) {
            setDeleteTarget(null);
            setDeleteUsage(null);
          }
        }}
        position="right"
        size="md"
        title={deleteTarget ? `Удаление: ${deleteTarget.name}` : 'Удаление группы'}
      >
        {deleteTarget && (
          <div className="space-y-4 py-2">
            <p className="text-xs leading-relaxed" style={{ color: 'var(--restavo-muted)' }}>
              Перед удалением проверяются все привязки группы в категориях, блюдах и вариантах.
              Если группа используется, система потребует явного подтверждения отвязки.
            </p>

            {deleteUsageLoading ? (
              <div
                className="rounded-xl p-4 text-xs"
                style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}
              >
                Проверяем связи группы в каталоге…
              </div>
            ) : deleteUsage ? (
              deleteUsage.canDeleteDirectly ? (
                <div
                  className="rounded-xl p-3.5 text-xs"
                  style={{
                    backgroundColor: 'rgba(5, 150, 105, 0.1)',
                    color: '#059669',
                    border: '1px solid rgba(5, 150, 105, 0.25)',
                  }}
                >
                  Группа не используется ни в одной категории или блюде — можно удалить напрямую.
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div
                    className="rounded-xl p-3 text-xs"
                    style={{
                      backgroundColor: 'rgba(217, 119, 6, 0.1)',
                      color: '#D97706',
                      border: '1px solid rgba(217, 119, 6, 0.3)',
                    }}
                  >
                    Найдено связей: {deleteUsage.totalUsages}. При подтверждении группа будет автоматически отвязана от перечисленных позиций.
                  </div>
                  {deleteUsage.categories.length > 0 && (
                    <div className="restavo-section-bg p-3 text-xs">
                      <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        Категории ({deleteUsage.categories.length})
                      </div>
                      <div className="mt-1 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        {deleteUsage.categories.map((c) => c.name).join(' · ')}
                      </div>
                    </div>
                  )}
                  {deleteUsage.products.length > 0 && (
                    <div className="restavo-section-bg p-3 text-xs">
                      <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        Блюда ({deleteUsage.products.length})
                      </div>
                      <div className="mt-1 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        {deleteUsage.products.map((p) => p.name).join(' · ')}
                      </div>
                    </div>
                  )}
                  {deleteUsage.variants.length > 0 && (
                    <div className="restavo-section-bg p-3 text-xs">
                      <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        Варианты ({deleteUsage.variants.length})
                      </div>
                      <div className="mt-1 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        {deleteUsage.variants.map((v) => `${v.productName}: ${v.variantName}`).join(' · ')}
                      </div>
                    </div>
                  )}
                </div>
              )
            ) : null}

            <div
              className="flex justify-end gap-2 pt-3"
              style={{ borderTop: '1px solid var(--restavo-border)' }}
            >
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteUsage(null);
                }}
                className="h-9 rounded-xl px-4 text-xs font-semibold"
                style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-text)' }}
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={deleteBusy || deleteUsageLoading}
                onClick={() => void confirmGovernedDelete()}
                className="h-9 rounded-xl px-4 text-xs font-semibold disabled:opacity-40"
                style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
              >
                {deleteBusy
                  ? 'Удаляем…'
                  : deleteUsage && !deleteUsage.canDeleteDirectly
                    ? 'Отвязать и удалить'
                    : 'Удалить группу'}
              </button>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
