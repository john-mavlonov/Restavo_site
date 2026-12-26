import React, { useState } from 'react';
import { Drawer, Switch } from '@mantine/core';
import { AddCircleIcon, TrashBinTrashIcon } from '../icons/SolarIcons';
import { AppIcon } from '../icons/AppIcon';
import { usePlatform } from '../../context/PlatformContext';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import type { Category, EntityDependencyMap } from '../../types/domain';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';
import { ThemedSelect } from '../ui/ThemedSelect';
import { TimeWheelInput } from '../ui/TimeWheelInput';
import { ImageUploadField } from '../common/ImageUploadField';
import { apiV1 } from '../../api/client';
import { notifyError } from '../../utils/toastBus';

export function CategoriesView() {
  const { categories, setCategories, products, modifierGroups, notifySuccess, refreshAdminWorkspace } = usePlatform();
  const [editing, setEditing] = useState<Category | null>(null);
  const isCategoryDirty = Boolean(
    editing &&
      (() => {
        const orig = categories.find((c) => c.id === editing.id);
        if (!orig) return Boolean(editing.name.trim());
        return JSON.stringify(editing) !== JSON.stringify(orig);
      })(),
  );
  useUnsavedChanges('categories_editor', isCategoryDirty, `Категория «${editing?.name || 'Новая категория'}»`);
  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null);
  const [deleteDeps, setDeleteDeps] = useState<EntityDependencyMap | null>(null);
  const [deleteDepsLoading, setDeleteDepsLoading] = useState(false);
  const [targetCategoryId, setTargetCategoryId] = useState<string>('');
  const [deleteBusy, setDeleteBusy] = useState(false);

  const openDeleteDrawer = async (cat: Category) => {
    setDeleteTarget(cat);
    setDeleteDeps(null);
    setTargetCategoryId('');
    setDeleteDepsLoading(true);
    try {
      const res = await apiV1.getCategoryDependencies(cat.id);
      setDeleteDeps(res.dependencies);
      const fallbackOther = categories.find((c) => c.id !== cat.id);
      if (res.dependencies.requiresTargetCategory && fallbackOther) {
        setTargetCategoryId(fallbackOther.id);
      }
    } catch (err) {
      notifyError('Не удалось загрузить зависимости категории', err instanceof Error ? err.message : undefined);
    } finally {
      setDeleteDepsLoading(false);
    }
  };

  const confirmDeleteCategory = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      const res = await apiV1.deleteCategoryGoverned(
        deleteTarget.id,
        deleteDeps?.requiresTargetCategory ? targetCategoryId : undefined,
      );
      await refreshAdminWorkspace();
      notifySuccess(
        'Категория удалена',
        res.transferredProductsCount > 0
          ? `Перенесено блюд: ${res.transferredProductsCount}`
          : `Раздел «${deleteTarget.name}» удалён`,
      );
      setDeleteTarget(null);
      setDeleteDeps(null);
      setTargetCategoryId('');
    } catch (err) {
      notifyError('Не удалось удалить категорию', err instanceof Error ? err.message : undefined);
    } finally {
      setDeleteBusy(false);
    }
  };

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
                <button
                  type="button"
                  onClick={() => openDeleteDrawer(cat)}
                  aria-label={`Удалить категорию ${cat.name}`}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors"
                  style={{ backgroundColor: 'rgba(220, 38, 38, 0.1)', color: '#DC2626' }}
                >
                  <TrashBinTrashIcon size={14} />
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

            <ImageUploadField
              label="Фотография категории"
              description="Показывается в сетке и карточках категорий на витрине (PNG, JPEG, WebP до 3 МБ)."
              previewShape="landscape"
              allowClear
              value={editing.coverImage}
              onChange={(nextUrl) => setEditing({ ...editing, coverImage: nextUrl || undefined })}
            />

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
                    <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      Начало показа
                    </label>
                    <TimeWheelInput
                      aria-label="Начало показа"
                      value={editing.schedule.startTime}
                      onChange={(val) =>
                        setEditing({
                          ...editing,
                          schedule: { ...editing.schedule, startTime: val, label: `${val}–${editing.schedule.endTime}` },
                        })
                      }
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      Окончание показа
                    </label>
                    <TimeWheelInput
                      aria-label="Окончание показа"
                      value={editing.schedule.endTime}
                      onChange={(val) =>
                        setEditing({
                          ...editing,
                          schedule: { ...editing.schedule, endTime: val, label: `${editing.schedule.startTime}–${val}` },
                        })
                      }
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

      {/* Governed Category Deletion Drawer (ARC-067) */}
      <Drawer
        opened={Boolean(deleteTarget)}
        onClose={() => {
          if (!deleteBusy) {
            setDeleteTarget(null);
            setDeleteDeps(null);
            setTargetCategoryId('');
          }
        }}
        position="right"
        size="md"
        title={deleteTarget ? `Удаление категории: ${deleteTarget.name}` : 'Удаление категории'}
      >
        {deleteTarget && (
          <div className="space-y-4 py-2">
            <p className="text-xs leading-relaxed" style={{ color: 'var(--restavo-muted)' }}>
              Непустую категорию нельзя удалить без переноса блюд в другой раздел — это защищает витрину от «осиротевших» позиций.
            </p>

            {deleteDepsLoading ? (
              <div
                className="rounded-xl p-4 text-xs"
                style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}
              >
                Проверяем зависимости категории…
              </div>
            ) : deleteDeps ? (
              <div className="space-y-3">
                {deleteDeps.dependencies.length === 0 ? (
                  <div
                    className="rounded-xl p-3.5 text-xs"
                    style={{
                      backgroundColor: 'rgba(5, 150, 105, 0.1)',
                      color: '#059669',
                      border: '1px solid rgba(5, 150, 105, 0.25)',
                    }}
                  >
                    В категории нет привязанных блюд — можно удалить напрямую.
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
                        <span
                          className="font-mono-tabular font-bold"
                          style={{ color: dep.blocking ? '#DC2626' : 'var(--restavo-accent)' }}
                        >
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

                {deleteDeps.requiresTargetCategory && (
                  <div
                    className="space-y-2.5 rounded-xl p-3.5"
                    style={{
                      backgroundColor: 'rgba(217, 119, 6, 0.08)',
                      border: '1px solid rgba(217, 119, 6, 0.3)',
                    }}
                  >
                    <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      Требуется перенос блюд в другую категорию
                    </div>
                    {categories.filter((c) => c.id !== deleteTarget.id).length === 0 ? (
                      <div className="text-xs" style={{ color: '#DC2626' }}>
                        Нет другой категории для переноса. Сначала создайте новую категорию.
                      </div>
                    ) : (
                      <ThemedSelect
                        label="Категория-получатель"
                        size="sm"
                        value={targetCategoryId}
                        onChange={(val) => setTargetCategoryId(val ?? '')}
                        data={categories
                          .filter((c) => c.id !== deleteTarget.id)
                          .map((c) => ({ value: c.id, label: c.name }))}
                        allowDeselect={false}
                      />
                    )}
                  </div>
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
                  setTargetCategoryId('');
                }}
                className="h-9 rounded-xl px-4 text-xs font-semibold"
                style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-text)' }}
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={
                  deleteBusy ||
                  deleteDepsLoading ||
                  !deleteDeps ||
                  (deleteDeps.requiresTargetCategory && !targetCategoryId)
                }
                onClick={confirmDeleteCategory}
                className="h-9 rounded-xl px-4 text-xs font-semibold disabled:opacity-40"
                style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
              >
                {deleteBusy
                  ? 'Удаляем…'
                  : deleteDeps?.requiresTargetCategory
                    ? 'Перенести блюда и удалить'
                    : 'Удалить категорию'}
              </button>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
