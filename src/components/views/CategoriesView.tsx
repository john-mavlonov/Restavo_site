import React, { useState } from 'react';
import { Drawer, Switch } from '@mantine/core';
import { AddCircleIcon } from '../icons/SolarIcons';
import { AppIcon } from '../icons/AppIcon';
import { usePlatform } from '../../context/PlatformContext';
import type { Category } from '../../types/domain';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';

export function CategoriesView() {
  const { categories, setCategories, products, modifierGroups, notifySuccess } = usePlatform();
  const [editing, setEditing] = useState<Category | null>(null);

  const sorted = [...categories].sort((a, b) => a.sortOrder - b.sortOrder);

  const moveCategory = (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= sorted.length) return;
    const copy = [...sorted];
    const [moved] = copy.splice(index, 1);
    copy.splice(targetIdx, 0, moved);
    setCategories(copy.map((c, i) => ({ ...c, sortOrder: i + 1 })));
    notifySuccess('Порядок категорий обновлён', `Раздел «${moved.name}» перемещён`);
  };

  const toggleVisible = (id: string) => {
    setCategories((prev) => prev.map((c) => (c.id === id ? { ...c, visible: !c.visible } : c)));
  };

  const openNew = () => {
    setEditing({
      id: `cat-${Date.now()}`,
      name: '',
      slug: '',
      description: '',
      sortOrder: categories.length + 1,
      visible: true,
      schedule: { enabled: false, days: [1, 2, 3, 4, 5], startTime: '08:00', endTime: '12:00', label: 'Пн–Пт 08:00–12:00' },
      groupModifierIds: [],
    });
  };

  const saveCategory = () => {
    if (!editing || !editing.name.trim()) return;
    const label = editing.schedule.enabled
      ? `${editing.schedule.startTime}–${editing.schedule.endTime}`
      : '';
    const nextCat: Category = {
      ...editing,
      slug: editing.slug.trim() || editing.name.toLowerCase().replace(/[^a-zа-я0-9]+/gi, '-'),
      schedule: { ...editing.schedule, label: editing.schedule.label || label },
    };
    setCategories((prev) => {
      const exists = prev.some((c) => c.id === nextCat.id);
      return exists ? prev.map((c) => (c.id === nextCat.id ? nextCat : c)) : [...prev, nextCat];
    });
    notifySuccess('Категория сохранена', nextCat.name);
    setEditing(null);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Категории и расписание показа
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Управляйте порядком секций на витрине, временными меню («Завтраки / Ланчи») и групповыми модификаторами
          </p>
        </div>

        <button
          type="button"
          onClick={openNew}
          className="inline-flex h-10 items-center gap-2 rounded-xl px-4 text-xs font-semibold whitespace-nowrap"
          style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
        >
          <AddCircleIcon size={17} />
          <span>Новая категория</span>
        </button>
      </div>

      <div className="restavo-surface divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
        {sorted.map((cat, idx) => {
          const activeCount = products.filter((p) => p.categoryId === cat.id && p.inStock).length;
          const totalCount = products.filter((p) => p.categoryId === cat.id).length;

          return (
            <div key={cat.id} className="flex flex-wrap items-center justify-between gap-4 p-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveCategory(idx, -1)}
                    aria-label={`Поднять категорию ${cat.name}`}
                    className="flex h-6 w-6 items-center justify-center rounded-md disabled:opacity-30"
                    style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-heading)' }}
                  >
                    <AppIcon name="arrowUp" size={12} />
                  </button>
                  <button
                    type="button"
                    disabled={idx === sorted.length - 1}
                    onClick={() => moveCategory(idx, 1)}
                    aria-label={`Опустить категорию ${cat.name}`}
                    className="flex h-6 w-6 items-center justify-center rounded-md disabled:opacity-30"
                    style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-heading)' }}
                  >
                    <AppIcon name="arrowDown" size={12} />
                  </button>
                </div>

                {cat.coverImage ? (
                  <img
                    src={cat.coverImage}
                    alt={cat.name}
                    referrerPolicy="no-referrer"
                    className="h-12 w-16 shrink-0 rounded-xl object-cover"
                  />
                ) : (
                  <div
                    className="font-mono-tabular flex h-12 w-16 shrink-0 items-center justify-center rounded-xl text-xs font-bold"
                    style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-accent)' }}
                  >
                    #{cat.sortOrder}
                  </div>
                )}

                <div className="min-w-0">
                  <div className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    {cat.name}
                  </div>
                  <div className="mt-0.5 text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Активных блюд: <span className="font-mono-tabular">{activeCount}/{totalCount}</span>
                    {cat.schedule.enabled && (
                      <>
                        {' · '}
                        <span style={{ color: 'var(--restavo-accent)' }}>Расписание: {cat.schedule.label}</span>
                      </>
                    )}
                    {cat.groupModifierIds.length > 0 && ` · Шаблонов модификаторов: ${cat.groupModifierIds.length}`}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-4">
                <div className="flex items-center gap-2">
                  <Switch
                    size="sm"
                    color="indigo"
                    checked={cat.visible}
                    onChange={() => toggleVisible(cat.id)}
                    aria-label={`Видимость категории ${cat.name}`}
                  />
                  <span className="text-xs font-medium" style={{ color: cat.visible ? '#059669' : 'var(--restavo-muted)' }}>
                    {cat.visible ? 'Показана' : 'Скрыта'}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setEditing({ ...cat, schedule: { ...cat.schedule } })}
                  className="text-xs font-semibold"
                  style={{ color: 'var(--restavo-accent)' }}
                >
                  Настроить
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <Drawer
        opened={Boolean(editing)}
        onClose={() => setEditing(null)}
        position="right"
        size="md"
        title={editing?.name || 'Новая категория'}
      >
        {editing && (
          <div className="space-y-4 py-2">
            <div>
              <label htmlFor="cat-name" className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Название категории
              </label>
              <input
                id="cat-name"
                type="text"
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                className="h-10 w-full rounded-xl px-3 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            <div>
              <label htmlFor="cat-desc" className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Описание раздела
              </label>
              <textarea
                id="cat-desc"
                rows={2}
                value={editing.description}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                className="w-full rounded-xl p-3 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            <div className="restavo-section-bg space-y-3 p-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Расписание видимости (Завтраки / Ланчи)
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Автоматический показ по часовому поясу филиала
                  </div>
                </div>
                <Switch
                  size="sm"
                  color="indigo"
                  checked={editing.schedule.enabled}
                  onChange={() =>
                    setEditing({
                      ...editing,
                      schedule: { ...editing.schedule, enabled: !editing.schedule.enabled },
                    })
                  }
                  aria-label="Включить расписание категории"
                />
              </div>

              {editing.schedule.enabled && (
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div>
                    <label htmlFor="cat-from" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      Начало показа
                    </label>
                    <input
                      id="cat-from"
                      type="time"
                      value={editing.schedule.startTime}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          schedule: { ...editing.schedule, startTime: e.target.value, label: `${e.target.value}–${editing.schedule.endTime}` },
                        })
                      }
                      className="font-mono-tabular h-9 w-full rounded-lg px-2 text-xs"
                      style={{
                        backgroundColor: 'var(--restavo-surface)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  </div>
                  <div>
                    <label htmlFor="cat-to" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      Окончание показа
                    </label>
                    <input
                      id="cat-to"
                      type="time"
                      value={editing.schedule.endTime}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          schedule: { ...editing.schedule, endTime: e.target.value, label: `${editing.schedule.startTime}–${e.target.value}` },
                        })
                      }
                      className="font-mono-tabular h-9 w-full rounded-lg px-2 text-xs"
                      style={{
                        backgroundColor: 'var(--restavo-surface)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                Групповые модификаторы для всей категории
              </div>
              {modifierGroups.map((g) => {
                const bound = editing.groupModifierIds.includes(g.id);
                return (
                  <div
                    key={g.id}
                    className="flex items-center justify-between rounded-xl px-3 py-2 text-xs"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                    }}
                  >
                    <ThemedCheckbox
                      checked={bound}
                      label={g.name}
                      onChange={(next) =>
                        setEditing({
                          ...editing,
                          groupModifierIds: next
                            ? [...editing.groupModifierIds, g.id]
                            : editing.groupModifierIds.filter((id) => id !== g.id),
                        })
                      }
                    />
                  </div>
                );
              })}
            </div>

            <div className="flex justify-end gap-2 pt-3">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="h-9 rounded-xl px-4 text-xs font-semibold"
                style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-text)' }}
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={!editing.name.trim()}
                onClick={saveCategory}
                className="h-9 rounded-xl px-5 text-xs font-semibold disabled:opacity-40"
                style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
              >
                Сохранить
              </button>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
