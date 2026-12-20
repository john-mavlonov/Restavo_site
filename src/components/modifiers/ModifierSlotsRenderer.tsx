import React, { useMemo, useState } from 'react';
import type {
  ModifierDisplaySettings,
  ModifierGroup,
  ModifierInheritanceOrigin,
  ModifierOption,
  ModifierSlotContext,
  Product,
  ResolvedModifierGroupTrace,
} from '../../types/domain';
import {
  calculateProductPriceWithModifiers,
  isModifierOptionAvailable,
  resolveModifierOptionPrice,
  type CalculatedPriceResult,
  type SelectedModifiersMap,
} from '../../utils/commerceEngine';
import {
  AltArrowDownIcon,
  CheckCircleIcon,
  CloseCircleIcon,
  DangerTriangleIcon,
  LockKeyholeIcon,
  MinusMarkIcon,
  PlusMarkIcon,
} from '../icons/SolarIcons';

export const DEFAULT_CLIENT_MODIFIER_DISPLAY_SETTINGS: ModifierDisplaySettings = {
  defaultSlotLayout: 'chips',
  showPricesOnOptions: true,
  showNutritionDeltas: true,
  collapseOptionalGroups: false,
  showExclusionBadges: true,
  showFreeUnitsHint: true,
  updatedAt: null,
};

export interface ModifierBlockSlotProps {
  context: ModifierSlotContext;
  calculation: CalculatedPriceResult;
  children: React.ReactNode;
}

export interface ModifierGroupSlotProps {
  group: ModifierGroup;
  trace?: ResolvedModifierGroupTrace;
  selectedCount: number;
  isRequired: boolean;
  collapsed: boolean;
  onToggleCollapse: () => void;
  displaySettings: ModifierDisplaySettings;
  children: React.ReactNode;
}

export interface ModifierOptionSlotProps {
  group: ModifierGroup;
  option: ModifierOption;
  selected: boolean;
  available: boolean;
  effectivePrice: number;
  displaySettings: ModifierDisplaySettings;
  onToggle: () => void;
}

export interface ModifierCounterSlotProps {
  group: ModifierGroup;
  option: ModifierOption;
  quantity: number;
  maxQty: number;
  available: boolean;
  effectivePrice: number;
  displaySettings: ModifierDisplaySettings;
  onDecrement: () => void;
  onIncrement: () => void;
}

export interface ModifierExclusionSlotProps {
  group: ModifierGroup;
  option: ModifierOption;
  selected: boolean;
  available: boolean;
  locked: boolean;
  displaySettings: ModifierDisplaySettings;
  onToggle: () => void;
}

/**
 * Stable typed JSX slot contract (ARC-088):
 * Any storefront template or JSX override can customize visual slots while
 * always delegating validation and price/nutrition math to commerceEngine.ts.
 */
export interface ModifierSlotRenderers {
  'modifier-block': (props: ModifierBlockSlotProps) => React.ReactNode;
  'modifier-group': (props: ModifierGroupSlotProps) => React.ReactNode;
  'modifier-option': (props: ModifierOptionSlotProps) => React.ReactNode;
  'modifier-counter': (props: ModifierCounterSlotProps) => React.ReactNode;
  'modifier-exclusion': (props: ModifierExclusionSlotProps) => React.ReactNode;
}

const ORIGIN_BADGE_LABELS: Record<ModifierInheritanceOrigin, string> = {
  category: 'Категория',
  product: 'Товар',
  variant: 'Вариант',
};

function formatOptionPriceTag(option: ModifierOption, effectivePrice: number): string {
  if (option.priceMode === 'free' || effectivePrice <= 0) {
    return option.priceMode === 'override' ? `${effectivePrice} ₽` : '';
  }
  if (option.priceMode === 'override') {
    return `${effectivePrice} ₽`;
  }
  return `+${effectivePrice} ₽`;
}

function isGroupVisibleByDependency(
  group: ModifierGroup,
  selections: SelectedModifiersMap,
): boolean {
  if (!group.dependsOn) return true;
  const targetQty = selections[group.dependsOn.groupId]?.[group.dependsOn.optionId] ?? 0;
  const isTargetSelected = targetQty > 0;
  return group.dependsOn.mode === 'hide_if_selected' ? !isTargetSelected : isTargetSelected;
}

function isOptionVisibleByDependency(
  option: ModifierOption,
  selections: SelectedModifiersMap,
): boolean {
  if (!option.dependsOn) return true;
  const targetQty = selections[option.dependsOn.groupId]?.[option.dependsOn.optionId] ?? 0;
  const isTargetSelected = targetQty > 0;
  return option.dependsOn.mode === 'hide_if_selected' ? !isTargetSelected : isTargetSelected;
}

export const defaultModifierSlotRenderers: ModifierSlotRenderers = {
  'modifier-block': ({ context, calculation, children }) => (
    <div data-slot="modifier-block" className="space-y-3">
      {children}
      {!context.valid && calculation.validationErrors.length > 0 && (
        <div
          className="space-y-1 rounded-xl p-3 text-xs"
          style={{
            backgroundColor: 'rgba(220, 38, 38, 0.08)',
            border: '1px solid rgba(220, 38, 38, 0.28)',
            color: '#DC2626',
          }}
        >
          <div className="flex items-center gap-1.5 font-semibold">
            <DangerTriangleIcon size={14} />
            <span>Проверьте выбор модификаторов:</span>
          </div>
          {calculation.validationErrors.map((err, idx) => (
            <div key={idx}>{err}</div>
          ))}
        </div>
      )}
    </div>
  ),

  'modifier-group': ({
    group,
    trace,
    selectedCount,
    isRequired,
    collapsed,
    onToggleCollapse,
    displaySettings,
    children,
  }) => {
    const canCollapse = !isRequired;
    const ruleBadge =
      group.type === 'single_required'
        ? 'Обязательно: 1'
        : group.minSelect > 0 || group.maxSelect > 0
          ? `Выбор: ${group.minSelect}–${group.maxSelect > 0 ? group.maxSelect : '∞'}`
          : group.type === 'exclude'
            ? 'Убрать ингредиенты'
            : 'Опционально';

    return (
      <section
        data-slot="modifier-group"
        data-group-id={group.id}
        data-group-type={group.type}
        className="rounded-xl p-3.5"
        style={{
          backgroundColor: 'var(--restavo-surface)',
          border: '1px solid var(--restavo-border)',
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                {group.name}
              </span>
              <span
                className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                style={{
                  backgroundColor: isRequired ? 'rgba(220, 38, 38, 0.1)' : 'var(--restavo-section)',
                  color: isRequired ? '#DC2626' : 'var(--restavo-muted)',
                }}
              >
                {ruleBadge}
              </span>
              {displaySettings.showFreeUnitsHint && (group.freeUnitsIncluded ?? 0) > 0 && (
                <span
                  className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                  style={{
                    backgroundColor: 'rgba(5, 150, 105, 0.12)',
                    color: '#059669',
                  }}
                >
                  Первые {group.freeUnitsIncluded} шт. бесплатно
                </span>
              )}
              {trace && (
                <span
                  className="rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                  style={{
                    backgroundColor: 'var(--restavo-accent-soft)',
                    color: 'var(--restavo-accent)',
                  }}
                  title={trace.sourceLabel}
                >
                  {ORIGIN_BADGE_LABELS[trace.origin]}
                  {trace.overriddenAt.length > 0 ? ' · переопр.' : ''}
                </span>
              )}
            </div>
            {group.description && (
              <p className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                {group.description}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2">
            {selectedCount > 0 && (
              <span
                className="font-mono-tabular text-[11px] font-semibold"
                style={{ color: 'var(--restavo-accent)' }}
              >
                Выбрано: {selectedCount}
              </span>
            )}
            {canCollapse && (
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label={collapsed ? `Развернуть ${group.name}` : `Свернуть ${group.name}`}
                className="inline-flex h-6 w-6 items-center justify-center rounded-md transition-transform"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  color: 'var(--restavo-muted)',
                  transform: collapsed ? 'rotate(-90deg)' : 'rotate(0deg)',
                }}
              >
                <AltArrowDownIcon size={13} />
              </button>
            )}
          </div>
        </div>

        {!collapsed && (
          <div
            className={
              displaySettings.defaultSlotLayout === 'list'
                ? 'mt-2.5 flex flex-col gap-1.5'
                : displaySettings.defaultSlotLayout === 'cards'
                  ? 'mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2'
                  : 'mt-2.5 flex flex-wrap gap-2'
            }
          >
            {children}
          </div>
        )}
      </section>
    );
  },

  'modifier-option': ({
    option,
    selected,
    available,
    effectivePrice,
    displaySettings,
    onToggle,
  }) => {
    const priceTag = displaySettings.showPricesOnOptions
      ? formatOptionPriceTag(option, effectivePrice)
      : '';
    const hasNutrition =
      displaySettings.showNutritionDeltas &&
      ((option.weightDeltaGrams ?? 0) !== 0 || (option.kcalDelta ?? 0) !== 0);
    const isListOrCards =
      displaySettings.defaultSlotLayout === 'list' || displaySettings.defaultSlotLayout === 'cards';

    return (
      <button
        type="button"
        data-slot="modifier-option"
        data-option-id={option.id}
        data-selected={selected ? 'true' : 'false'}
        disabled={!available}
        onClick={onToggle}
        className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
          isListOrCards ? 'w-full' : ''
        }`}
        style={{
          backgroundColor: selected ? 'var(--restavo-accent)' : 'var(--restavo-section)',
          color: selected ? 'var(--restavo-accent-contrast)' : 'var(--restavo-heading)',
          border: selected ? '1px solid var(--restavo-accent)' : '1px solid var(--restavo-border)',
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          {selected && <CheckCircleIcon size={14} />}
          <div className="min-w-0">
            <div className="truncate">{option.name}</div>
            {hasNutrition && (
              <div
                className="font-mono-tabular text-[10px]"
                style={{ opacity: selected ? 0.85 : 0.7 }}
              >
                {(option.weightDeltaGrams ?? 0) !== 0
                  ? `${(option.weightDeltaGrams ?? 0) > 0 ? '+' : ''}${option.weightDeltaGrams} г`
                  : ''}
                {(option.weightDeltaGrams ?? 0) !== 0 && (option.kcalDelta ?? 0) !== 0 ? ' · ' : ''}
                {(option.kcalDelta ?? 0) !== 0
                  ? `${(option.kcalDelta ?? 0) > 0 ? '+' : ''}${option.kcalDelta} ккал`
                  : ''}
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {!available && (
            <span className="text-[10px] font-semibold" style={{ color: '#DC2626' }}>
              Стоп
            </span>
          )}
          {priceTag && (
            <span className="font-mono-tabular text-[11px] font-semibold">{priceTag}</span>
          )}
        </div>
      </button>
    );
  },

  'modifier-counter': ({
    option,
    quantity,
    maxQty,
    available,
    effectivePrice,
    displaySettings,
    onDecrement,
    onIncrement,
  }) => {
    const priceTag = displaySettings.showPricesOnOptions
      ? formatOptionPriceTag(option, effectivePrice)
      : '';
    const isListOrCards =
      displaySettings.defaultSlotLayout === 'list' || displaySettings.defaultSlotLayout === 'cards';

    return (
      <div
        data-slot="modifier-counter"
        data-option-id={option.id}
        data-qty={quantity}
        className={`flex items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-xs ${
          isListOrCards ? 'w-full' : ''
        }`}
        style={{
          backgroundColor: quantity > 0 ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
          border:
            quantity > 0 ? '1px solid var(--restavo-accent)' : '1px solid var(--restavo-border)',
          opacity: available ? 1 : 0.45,
        }}
      >
        <div className="min-w-0">
          <div className="truncate font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            {option.name}
          </div>
          <div className="font-mono-tabular text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
            {priceTag || 'Бесплатно'}
            {displaySettings.showNutritionDeltas && (option.weightDeltaGrams ?? 0) !== 0
              ? ` · +${option.weightDeltaGrams} г`
              : ''}
            {!available ? ' · в стопе' : ''}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={!available || quantity <= 0}
            onClick={onDecrement}
            aria-label={`Уменьшить ${option.name}`}
            className="inline-flex h-6 w-6 items-center justify-center rounded-md disabled:opacity-35"
            style={{
              backgroundColor: 'var(--restavo-surface)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            <MinusMarkIcon size={12} />
          </button>
          <span
            className="font-mono-tabular w-5 text-center text-xs font-bold"
            style={{ color: 'var(--restavo-heading)' }}
          >
            {quantity}
          </span>
          <button
            type="button"
            disabled={!available || quantity >= maxQty}
            onClick={onIncrement}
            aria-label={`Увеличить ${option.name}`}
            className="inline-flex h-6 w-6 items-center justify-center rounded-md disabled:opacity-35"
            style={{
              backgroundColor: 'var(--restavo-accent)',
              color: 'var(--restavo-accent-contrast)',
            }}
          >
            <PlusMarkIcon size={12} />
          </button>
        </div>
      </div>
    );
  },

  'modifier-exclusion': ({ option, selected, available, locked, displaySettings, onToggle }) => {
    const disabled = !available || locked;
    return (
      <button
        type="button"
        data-slot="modifier-exclusion"
        data-option-id={option.id}
        data-selected={selected ? 'true' : 'false'}
        disabled={disabled}
        onClick={onToggle}
        className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45"
        style={{
          backgroundColor: selected ? 'rgba(220, 38, 38, 0.12)' : 'var(--restavo-section)',
          color: selected ? '#DC2626' : 'var(--restavo-heading)',
          border: selected ? '1px solid rgba(220, 38, 38, 0.45)' : '1px solid var(--restavo-border)',
        }}
      >
        {locked ? (
          <LockKeyholeIcon size={13} />
        ) : (
          <CloseCircleIcon size={13} />
        )}
        <span className={selected ? 'line-through' : ''}>{option.name}</span>
        {displaySettings.showExclusionBadges && selected && (
          <span className="rounded px-1 text-[10px] font-bold">УБРАТЬ</span>
        )}
        {locked && (
          <span className="text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
            базовый
          </span>
        )}
      </button>
    );
  },
};

export interface ModifierSlotsRendererProps {
  baseProduct: Pick<Product, 'price' | 'weightGrams' | 'kcal'> &
    Partial<Pick<Product, 'protein' | 'fat' | 'carbs' | 'allergens' | 'lockedIngredients' | 'variants'>>;
  groups: ModifierGroup[];
  selections: SelectedModifiersMap;
  onSelectionsChange: (next: SelectedModifiersMap) => void;
  branchId?: string;
  branchLocalPrice?: number;
  variantId?: string;
  displaySettings?: Partial<ModifierDisplaySettings>;
  inheritanceTrace?: ResolvedModifierGroupTrace[];
  slots?: Partial<ModifierSlotRenderers>;
  showSummaryHeader?: boolean;
}

export function ModifierSlotsRenderer({
  baseProduct,
  groups,
  selections,
  onSelectionsChange,
  branchId,
  branchLocalPrice,
  variantId,
  displaySettings: settingsProp,
  inheritanceTrace,
  slots: customSlots,
  showSummaryHeader = true,
}: ModifierSlotsRendererProps) {
  const displaySettings: ModifierDisplaySettings = useMemo(
    () => ({
      ...DEFAULT_CLIENT_MODIFIER_DISPLAY_SETTINGS,
      ...settingsProp,
    }),
    [settingsProp],
  );

  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});

  const traceByGroupId = useMemo(() => {
    const map = new Map<string, ResolvedModifierGroupTrace>();
    for (const tr of inheritanceTrace ?? []) {
      map.set(tr.groupId, tr);
    }
    return map;
  }, [inheritanceTrace]);

  const calculation = useMemo(
    () =>
      calculateProductPriceWithModifiers(baseProduct, groups, selections, {
        branchId,
        branchLocalPrice,
        variantId,
      }),
    [baseProduct, groups, selections, branchId, branchLocalPrice, variantId],
  );

  const mergedSlots: ModifierSlotRenderers = useMemo(
    () => ({
      ...defaultModifierSlotRenderers,
      ...customSlots,
    }),
    [customSlots],
  );

  const slotContext: ModifierSlotContext = useMemo(
    () => ({
      branchId,
      displaySettings,
      selections,
      valid: calculation.valid,
      validationErrors: calculation.validationErrors,
      unitPrice: calculation.unitPrice,
      weightGrams: calculation.weightGrams,
      kcal: calculation.kcal,
    }),
    [branchId, displaySettings, selections, calculation],
  );

  const handleToggleOption = (group: ModifierGroup, option: ModifierOption) => {
    const currentGroupSel = { ...(selections[group.id] ?? {}) };
    const isSelected = (currentGroupSel[option.id] ?? 0) > 0;

    if (group.type === 'single_required' || group.type === 'single_optional') {
      if (isSelected && group.type === 'single_optional') {
        const next = { ...selections };
        delete next[group.id];
        onSelectionsChange(next);
        return;
      }
      onSelectionsChange({
        ...selections,
        [group.id]: { [option.id]: 1 },
      });
      return;
    }

    if (isSelected) {
      delete currentGroupSel[option.id];
      const next = { ...selections };
      if (Object.keys(currentGroupSel).length === 0) {
        delete next[group.id];
      } else {
        next[group.id] = currentGroupSel;
      }
      onSelectionsChange(next);
      return;
    }

    // Clear mutually exclusive options inside the same group
    if (option.mutuallyExclusiveWith && option.mutuallyExclusiveWith.length > 0) {
      for (const exId of option.mutuallyExclusiveWith) {
        delete currentGroupSel[exId];
      }
    }
    for (const peer of group.options) {
      if (peer.mutuallyExclusiveWith?.includes(option.id)) {
        delete currentGroupSel[peer.id];
      }
    }

    currentGroupSel[option.id] = 1;
    onSelectionsChange({
      ...selections,
      [group.id]: currentGroupSel,
    });
  };

  const handleStepCounter = (group: ModifierGroup, option: ModifierOption, delta: number) => {
    const currentGroupSel = { ...(selections[group.id] ?? {}) };
    const currentQty = currentGroupSel[option.id] ?? 0;
    const maxQty = option.maxQty ?? 10;
    const nextQty = Math.max(0, Math.min(maxQty, currentQty + delta));

    if (nextQty === 0) {
      delete currentGroupSel[option.id];
    } else {
      currentGroupSel[option.id] = nextQty;
    }

    const next = { ...selections };
    if (Object.keys(currentGroupSel).length === 0) {
      delete next[group.id];
    } else {
      next[group.id] = currentGroupSel;
    }
    onSelectionsChange(next);
  };

  const lockedSet = useMemo(
    () => new Set((baseProduct.lockedIngredients ?? []).map((s) => s.trim().toLowerCase())),
    [baseProduct.lockedIngredients],
  );

  const visibleGroups = groups.filter((g) => isGroupVisibleByDependency(g, selections));

  return (
    <div className="space-y-3">
      {showSummaryHeader && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl px-3.5 py-2.5"
          style={{
            backgroundColor: 'var(--restavo-section)',
            border: '1px solid var(--restavo-border)',
          }}
        >
          <div className="space-y-0.5">
            <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Итоговый расчёт (единый движок)
            </div>
            <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
              {calculation.weightGrams} г · {calculation.kcal} ккал · Б/Ж/У:{' '}
              {calculation.protein}/{calculation.fat}/{calculation.carbs}
            </div>
          </div>
          <div className="text-right">
            <div className="font-mono-tabular text-base font-bold" style={{ color: 'var(--restavo-accent)' }}>
              {calculation.unitPrice.toLocaleString('ru-RU')} ₽
            </div>
            <div className="text-[10px]" style={{ color: calculation.valid ? '#059669' : '#DC2626' }}>
              {calculation.valid ? 'Готово к корзине' : 'Требуется выбор'}
            </div>
          </div>
        </div>
      )}

      {mergedSlots['modifier-block']({
        context: slotContext,
        calculation,
        children:
          visibleGroups.length === 0 ? (
            <div
              className="rounded-xl p-4 text-xs"
              style={{
                backgroundColor: 'var(--restavo-section)',
                color: 'var(--restavo-muted)',
              }}
            >
              Нет активных групп модификаторов для текущего набора правил.
            </div>
          ) : (
            visibleGroups.map((group) => {
              const groupSel = selections[group.id] ?? {};
              const selectedCount = Object.values(groupSel).reduce((acc, q) => acc + (q > 0 ? q : 0), 0);
              const isRequired = group.type === 'single_required' || group.minSelect > 0;
              const isCollapsed =
                !isRequired &&
                (collapsedMap[group.id] ?? displaySettings.collapseOptionalGroups);
              const visibleOptions = group.options.filter((opt) =>
                isOptionVisibleByDependency(opt, selections),
              );

              return (
                <React.Fragment key={group.id}>
                  {mergedSlots['modifier-group']({
                    group,
                    trace: traceByGroupId.get(group.id),
                    selectedCount,
                    isRequired,
                    collapsed: isCollapsed,
                    onToggleCollapse: () =>
                      setCollapsedMap((prev) => ({ ...prev, [group.id]: !isCollapsed })),
                    displaySettings,
                    children: visibleOptions.map((option) => {
                      const qty = groupSel[option.id] ?? 0;
                      const available = isModifierOptionAvailable(option, branchId);
                      const effectivePrice = resolveModifierOptionPrice(option, branchId);

                      if (group.type === 'quantity') {
                        return (
                          <React.Fragment key={option.id}>
                            {mergedSlots['modifier-counter']({
                              group,
                              option,
                              quantity: qty,
                              maxQty: option.maxQty ?? 10,
                              available,
                              effectivePrice,
                              displaySettings,
                              onDecrement: () => handleStepCounter(group, option, -1),
                              onIncrement: () => handleStepCounter(group, option, 1),
                            })}
                          </React.Fragment>
                        );
                      }

                      if (group.type === 'exclude') {
                        const normalizedOptName = option.name.replace(/^Без\s+/i, '').trim().toLowerCase();
                        const locked =
                          Boolean(option.isImmutable) || lockedSet.has(normalizedOptName);
                        return (
                          <React.Fragment key={option.id}>
                            {mergedSlots['modifier-exclusion']({
                              group,
                              option,
                              selected: qty > 0,
                              available,
                              locked,
                              displaySettings,
                              onToggle: () => handleToggleOption(group, option),
                            })}
                          </React.Fragment>
                        );
                      }

                      return (
                        <React.Fragment key={option.id}>
                          {mergedSlots['modifier-option']({
                            group,
                            option,
                            selected: qty > 0,
                            available,
                            effectivePrice,
                            displaySettings,
                            onToggle: () => handleToggleOption(group, option),
                          })}
                        </React.Fragment>
                      );
                    }),
                  })}
                </React.Fragment>
              );
            })
          ),
      })}
    </div>
  );
}
