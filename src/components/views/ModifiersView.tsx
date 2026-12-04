import React, { useMemo, useState } from 'react';
import { Switch } from '@mantine/core';
import { AddCircleIcon, CopyIcon } from '../icons/SolarIcons';
import { usePlatform } from '../../context/PlatformContext';
import { MODIFIER_TEMPLATES_LIBRARY } from '../../data/seedData';
import type { ModifierGroup, ModifierGroupType, ModifierPriceMode } from '../../types/domain';
import { calculateProductPriceWithModifiers, type SelectedModifiersMap } from '../../utils/commerceEngine';
import { ThemedSelect } from '../ui/ThemedSelect';

const GROUP_TYPE_LABELS: Record<ModifierGroupType, string> = {
  single_required: 'Одиночный обязательный (радио)',
  single_optional: 'Одиночный необязательный',
  multi: 'Множественный выбор (чекбоксы)',
  quantity: 'Счётчик количества (− / +)',
  exclude: 'Исключение ингредиентов («Убрать»)',
};

export function ModifiersView() {
  const { modifierGroups, setModifierGroups, notifySuccess } = usePlatform();
  const [activeGroupId, setActiveGroupId] = useState<string>(modifierGroups[0]?.id ?? '');
  const [newOptionName, setNewOptionName] = useState('');
  const [newOptionPrice, setNewOptionPrice] = useState(60);
  const [newOptionMode, setNewOptionMode] = useState<ModifierPriceMode>('delta');
  const [simSelections, setSimSelections] = useState<SelectedModifiersMap>({});

  const activeGroup = useMemo(
    () => modifierGroups.find((g) => g.id === activeGroupId) ?? modifierGroups[0] ?? null,
    [modifierGroups, activeGroupId],
  );

  const cloneTemplate = (template: ModifierGroup) => {
    const created: ModifierGroup = {
      ...template,
      id: `mg-${Date.now()}`,
      isTemplate: false,
      options: template.options.map((o, idx) => ({ ...o, id: `mo-${Date.now()}-${idx}` })),
    };
    setModifierGroups((prev) => [created, ...prev]);
    setActiveGroupId(created.id);
    notifySuccess('Шаблон добавлен в меню', created.name);
  };

  const createEmptyGroup = () => {
    const fresh: ModifierGroup = {
      id: `mg-${Date.now()}`,
      name: 'Новая группа опций',
      type: 'multi',
      minSelect: 0,
      maxSelect: 3,
      options: [{ id: `mo-${Date.now()}`, name: 'Дополнительный соус', priceMode: 'delta', priceValue: 50, inStock: true }],
    };
    setModifierGroups((prev) => [fresh, ...prev]);
    setActiveGroupId(fresh.id);
    notifySuccess('Группа модификаторов создана', fresh.name);
  };

  const updateActiveGroup = (patch: Partial<ModifierGroup>) => {
    if (!activeGroup) return;
    setModifierGroups((prev) => prev.map((g) => (g.id === activeGroup.id ? { ...g, ...patch } : g)));
  };

  const addOptionToActive = () => {
    if (!activeGroup || !newOptionName.trim()) return;
    const nextOption = {
      id: `mo-${Date.now()}`,
      name: newOptionName.trim(),
      priceMode: activeGroup.type === 'exclude' ? ('delta' as const) : newOptionMode,
      priceValue: activeGroup.type === 'exclude' ? 0 : Math.max(0, Number(newOptionPrice) || 0),
      inStock: true,
      maxQty: activeGroup.type === 'quantity' ? 5 : undefined,
    };
    updateActiveGroup({ options: [...activeGroup.options, nextOption] });
    setNewOptionName('');
    notifySuccess('Опция добавлена', nextOption.name);
  };

  const toggleOptionStock = (optionId: string) => {
    if (!activeGroup) return;
    updateActiveGroup({
      options: activeGroup.options.map((o) => (o.id === optionId ? { ...o, inStock: !o.inStock } : o)),
    });
    notifySuccess('Стоп-лист опции обновлён', 'Изменение применилось ко всем связанным блюдам');
  };

  const simResult = useMemo(() => {
    if (!activeGroup) return null;
    return calculateProductPriceWithModifiers({ price: 690, weightGrams: 280, kcal: 465 }, [activeGroup], simSelections);
  }, [activeGroup, simSelections]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Конструктор модификаторов
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            5 типов поведения, библиотека готовых решений для ресторанов и глобальный стоп-лист отдельного ингредиента
          </p>
        </div>

        <button
          type="button"
          onClick={createEmptyGroup}
          className="inline-flex h-10 items-center gap-2 rounded-xl px-4 text-xs font-semibold whitespace-nowrap"
          style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
        >
          <AddCircleIcon size={17} />
          <span>Создать группу</span>
        </button>
      </div>

      {/* Templates Library Strip */}
      <section className="restavo-surface p-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Библиотека готовых шаблонов (импорт в 1 клик)
          </h3>
          <span className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Пиццерия · Бургерная · Суши · Кофейня
          </span>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {MODIFIER_TEMPLATES_LIBRARY.map((tpl) => (
            <div key={tpl.id} className="restavo-section-bg flex flex-col justify-between gap-3 p-3.5">
              <div>
                <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  {tpl.name}
                </div>
                <div className="mt-1 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  {GROUP_TYPE_LABELS[tpl.type]} · {tpl.options.length} опций
                </div>
              </div>
              <button
                type="button"
                onClick={() => cloneTemplate(tpl)}
                className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors"
                style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-accent)' }}
              >
                <CopyIcon size={14} />
                <span>Добавить в ресторан</span>
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Main Builder: Left Groups + Right Editor + Guest Simulator */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <aside className="restavo-surface lg:col-span-4 p-3 space-y-1 h-fit">
          <div className="px-2.5 pb-2 text-xs font-semibold" style={{ color: 'var(--restavo-muted)' }}>
            Активные группы ({modifierGroups.length})
          </div>
          {modifierGroups.map((group) => {
            const active = activeGroup?.id === group.id;
            const stoppedCount = group.options.filter((o) => !o.inStock).length;
            return (
              <button
                key={group.id}
                type="button"
                onClick={() => {
                  setActiveGroupId(group.id);
                  setSimSelections({});
                }}
                className="flex w-full flex-col rounded-xl px-3 py-2.5 text-left transition-colors"
                style={{
                  backgroundColor: active ? 'var(--restavo-accent-soft)' : 'transparent',
                }}
              >
                <span className="text-xs font-semibold" style={{ color: active ? 'var(--restavo-accent)' : 'var(--restavo-heading)' }}>
                  {group.name}
                </span>
                <span className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  {GROUP_TYPE_LABELS[group.type]} · {group.options.length} опций
                  {stoppedCount > 0 ? ` · ${stoppedCount} в стопе` : ''}
                </span>
              </button>
            );
          })}
        </aside>

        {activeGroup && (
          <section className="restavo-surface lg:col-span-8 p-5 space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="mg-name" className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                  Название группы
                </label>
                <input
                  id="mg-name"
                  type="text"
                  value={activeGroup.name}
                  onChange={(e) => updateActiveGroup({ name: e.target.value })}
                  className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <ThemedSelect
                id="mg-type"
                label="Поведение (5 типов)"
                value={activeGroup.type}
                onChange={(val) => val && updateActiveGroup({ type: val as ModifierGroupType })}
                data={Object.entries(GROUP_TYPE_LABELS).map(([k, label]) => ({
                  value: k,
                  label,
                }))}
                allowDeselect={false}
              />
            </div>

            {/* Options Table */}
            <div className="space-y-2">
              <div className="text-xs font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                Опции группы и глобальный стоп-лист
              </div>
              <div className="divide-y rounded-xl" style={{ border: '1px solid var(--restavo-border)' }}>
                {activeGroup.options.map((opt) => (
                  <div key={opt.id} className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                    <div>
                      <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {opt.name}
                      </div>
                      <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        {activeGroup.type === 'exclude'
                          ? 'Бесплатно · крупно на чеке кухни'
                          : opt.priceMode === 'override'
                            ? `Заменяет базовую цену → ${opt.priceValue} ₽`
                            : opt.priceValue === 0
                              ? 'Включено (+0 ₽)'
                              : `Доплата +${opt.priceValue} ₽`}
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <Switch
                        size="sm"
                        color="indigo"
                        checked={opt.inStock}
                        onChange={() => toggleOptionStock(opt.id)}
                        aria-label={`Наличие опции ${opt.name}`}
                      />
                      <span className="w-16 text-right font-semibold" style={{ color: opt.inStock ? '#059669' : '#DC2626' }}>
                        {opt.inStock ? 'Доступна' : 'В стопе'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Add option inline form */}
              <div className="grid grid-cols-1 gap-2 pt-2 sm:grid-cols-12">
                <input
                  type="text"
                  value={newOptionName}
                  onChange={(e) => setNewOptionName(e.target.value)}
                  placeholder="Новая опция (например: Соус манго-чили)"
                  aria-label="Название новой опции"
                  className="h-9 rounded-xl px-3 text-xs outline-none sm:col-span-5"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
                {activeGroup.type !== 'exclude' && (
                  <>
                    <div className="sm:col-span-3">
                      <ThemedSelect
                        size="xs"
                        aria-label="Режим цены опции"
                        value={newOptionMode}
                        onChange={(val) => val && setNewOptionMode(val as ModifierPriceMode)}
                        data={[
                          { value: 'delta', label: 'Доплата (+₽)' },
                          { value: 'override', label: 'Замена цены' },
                        ]}
                        allowDeselect={false}
                      />
                    </div>
                    <input
                      type="number"
                      value={newOptionPrice}
                      onChange={(e) => setNewOptionPrice(Number(e.target.value))}
                      aria-label="Стоимость опции в рублях"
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
                  onClick={addOptionToActive}
                  disabled={!newOptionName.trim()}
                  className="h-9 rounded-xl px-3 text-xs font-semibold disabled:opacity-40 sm:col-span-2"
                  style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
                >
                  Добавить
                </button>
              </div>
            </div>

            {/* Live Guest Interactive Preview */}
            <div className="restavo-section-bg space-y-3 p-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Симулятор выбора гостя (база 690 ₽)
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Проверьте пересчёт цены и правила валидации
                  </div>
                </div>
                <div className="font-mono-tabular text-lg font-bold" style={{ color: 'var(--restavo-accent)' }}>
                  {(simResult?.unitPrice ?? 690).toLocaleString('ru-RU')} ₽
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {activeGroup.options.map((opt) => {
                  const qty = simSelections[activeGroup.id]?.[opt.id] ?? 0;
                  if (activeGroup.type === 'quantity') {
                    return (
                      <div
                        key={opt.id}
                        className="inline-flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          opacity: opt.inStock ? 1 : 0.45,
                        }}
                      >
                        <span style={{ color: 'var(--restavo-heading)' }}>
                          {opt.name} (+{opt.priceValue}₽)
                        </span>
                        <button
                          type="button"
                          disabled={!opt.inStock || qty <= 0}
                          onClick={() =>
                            setSimSelections((prev) => ({
                              ...prev,
                              [activeGroup.id]: { ...(prev[activeGroup.id] ?? {}), [opt.id]: Math.max(0, qty - 1) },
                            }))
                          }
                          className="h-6 w-6 rounded-md font-bold"
                          style={{ backgroundColor: 'var(--restavo-section)' }}
                        >
                          −
                        </button>
                        <span className="font-mono-tabular w-4 text-center font-semibold">{qty}</span>
                        <button
                          type="button"
                          disabled={!opt.inStock}
                          onClick={() =>
                            setSimSelections((prev) => ({
                              ...prev,
                              [activeGroup.id]: { ...(prev[activeGroup.id] ?? {}), [opt.id]: qty + 1 },
                            }))
                          }
                          className="h-6 w-6 rounded-md font-bold"
                          style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
                        >
                          +
                        </button>
                      </div>
                    );
                  }

                  const selected = qty > 0;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={!opt.inStock}
                      onClick={() =>
                        setSimSelections((prev) => {
                          const cur = prev[activeGroup.id] ?? {};
                          if (activeGroup.type === 'single_required' || activeGroup.type === 'single_optional') {
                            return { ...prev, [activeGroup.id]: selected ? {} : { [opt.id]: 1 } };
                          }
                          return { ...prev, [activeGroup.id]: { ...cur, [opt.id]: selected ? 0 : 1 } };
                        })
                      }
                      className="rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-40"
                      style={{
                        backgroundColor: selected ? 'var(--restavo-accent)' : 'var(--restavo-surface)',
                        color: selected ? 'var(--restavo-accent-contrast)' : 'var(--restavo-heading)',
                        border: '1px solid var(--restavo-border)',
                      }}
                    >
                      {opt.name}
                      {opt.priceValue > 0 ? (opt.priceMode === 'override' ? ` (${opt.priceValue}₽)` : ` +${opt.priceValue}₽`) : ''}
                    </button>
                  );
                })}
              </div>

              {simResult && !simResult.valid && (
                <div className="text-xs font-medium" style={{ color: '#D97706' }}>
                  {simResult.validationErrors[0]}
                </div>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
