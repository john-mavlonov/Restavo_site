import React, { useState } from 'react';
import { NumericInput } from '../ui/NumericInput';
import { Drawer, Switch } from '@mantine/core';
import {
  AddCircleIcon,
  CheckCircleIcon,
  LayersMinimalisticIcon,
  PlayCircleIcon,
  TrashBinTrashIcon,
  Tuning2Icon,
} from '../icons/SolarIcons';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';
import { ThemedSelect } from '../ui/ThemedSelect';
import { apiV1 } from '../../api/client';
import type {
  Category,
  ComboAppliedSummary,
  ComboPartialRefundPreview,
  ComboSetRecord,
  ComboSlotDefinition,
  Product,
  PromotionStatus,
} from '../../types/domain';

interface ComboManagerTabProps {
  combos: ComboSetRecord[];
  onRefreshCombos: () => Promise<void>;
  categories: Category[];
  products: Product[];
  notifySuccess: (msg: string) => void;
  notifyInfo: (msg: string) => void;
}

function createEmptyComboDraft(): Omit<ComboSetRecord, 'id' | 'slug' | 'revision' | 'createdAt' | 'updatedAt'> {
  return {
    name: '',
    description: '',
    status: 'active',
    mode: 'configurable',
    pricingMode: 'fixed_price',
    priceValue: 990,
    imageUrl: '',
    branchIds: [],
    autoBundleEnabled: true,
    sortOrder: 10,
    slots: [
      {
        id: 'slot-1',
        label: 'Основное блюдо',
        required: true,
        minQty: 1,
        maxQty: 1,
        allowedProductIds: [],
        allowedCategoryIds: [],
        variantSurchargePolicy: 'pass_through',
        modifierSurchargePolicy: 'pass_through',
      },
      {
        id: 'slot-2',
        label: 'Напиток или десерт',
        required: true,
        minQty: 1,
        maxQty: 1,
        allowedProductIds: [],
        allowedCategoryIds: [],
        variantSurchargePolicy: 'pass_through',
        modifierSurchargePolicy: 'pass_through',
      },
    ],
  };
}

export function ComboManagerTab({
  combos,
  onRefreshCombos,
  categories,
  products,
  notifySuccess,
  notifyInfo,
}: ComboManagerTabProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState(createEmptyComboDraft);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Partial refund & allocation preview state
  const [previewComboId, setPreviewComboId] = useState<string>('');
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewResult, setPreviewResult] = useState<{
    preview: ComboPartialRefundPreview;
    allocation: ComboAppliedSummary;
  } | null>(null);

  const openCreate = () => {
    setEditingId(null);
    setDraft(createEmptyComboDraft());
    setDrawerOpen(true);
  };

  const openEdit = (combo: ComboSetRecord) => {
    setEditingId(combo.id);
    setDraft({
      name: combo.name,
      description: combo.description,
      status: combo.status,
      mode: combo.mode,
      pricingMode: combo.pricingMode,
      priceValue: combo.priceValue,
      imageUrl: combo.imageUrl,
      branchIds: combo.branchIds,
      slots: combo.slots,
      autoBundleEnabled: combo.autoBundleEnabled,
      sortOrder: combo.sortOrder,
    });
    setDrawerOpen(true);
  };

  const handleSave = async () => {
    if (draft.name.trim().length < 2) {
      notifyInfo('Укажите название комбо (от 2 символов).');
      return;
    }
    setSaving(true);
    try {
      if (editingId) {
        await apiV1.updateCombo(editingId, draft);
        notifySuccess(`Комбо «${draft.name}» обновлено.`);
      } else {
        await apiV1.createCombo(draft);
        notifySuccess(`Комбо «${draft.name}» создано.`);
      }
      setDrawerOpen(false);
      await onRefreshCombos();
    } catch (err) {
      notifyInfo(err instanceof Error ? err.message : 'Не удалось сохранить комбо.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiV1.deleteCombo(id);
      setConfirmDeleteId(null);
      notifySuccess('Комбо-набор удалён.');
      await onRefreshCombos();
    } catch (err) {
      notifyInfo(err instanceof Error ? err.message : 'Не удалось удалить комбо.');
    }
  };

  const runRefundPreview = async (combo: ComboSetRecord) => {
    setPreviewComboId(combo.id);
    setPreviewBusy(true);
    try {
      const demoItems = combo.slots.map((slot, idx) => {
        const matchedProd =
          products.find((p) => slot.allowedProductIds.includes(p.id)) ??
          products.find((p) => slot.allowedCategoryIds.includes(p.categoryId)) ??
          products[idx % Math.max(1, products.length)];
        return {
          lineId: `combo-line-${idx + 1}`,
          slotId: slot.id,
          productId: matchedProd?.id ?? `prod-${idx + 1}`,
          unitPrice: matchedProd?.price ?? (idx === 0 ? 690 : 310),
          modifierSurcharge: 0,
          quantity: Math.max(1, slot.minQty),
        };
      });
      const res = await apiV1.previewComboPartialRefund({
        comboId: combo.id,
        items: demoItems,
        refundedLineIds: [demoItems[0].lineId],
      });
      setPreviewResult(res);
    } catch (err) {
      notifyInfo(err instanceof Error ? err.message : 'Не удалось выполнить расчёт возврата по комбо.');
    } finally {
      setPreviewBusy(false);
    }
  };

  const updateSlot = (idx: number, patch: Partial<ComboSlotDefinition>) => {
    setDraft((prev) => ({
      ...prev,
      slots: prev.slots.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
    }));
  };

  return (
    <div className="space-y-4">
      <div className="restavo-surface flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-2">
          <LayersMinimalisticIcon size={18} />
          <div>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Комбо-наборы и автобандлинг
            </h3>
            <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Фиксированные и настраиваемые комбо с точным пропорциональным распределением цены для кухни, чеков и частичных возвратов.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold"
          style={{
            backgroundColor: 'var(--restavo-accent)',
            color: 'var(--restavo-accent-contrast)',
          }}
        >
          <AddCircleIcon size={15} />
          <span>Создать комбо</span>
        </button>
      </div>

      {/* Combos List */}
      <div className="restavo-surface divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
        {combos.length === 0 ? (
          <div className="p-6 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Комбо-наборов пока нет. Создайте первый комбо-набор с автоматическим распределением цены по слотам.
          </div>
        ) : (
          combos.map((combo) => (
            <div key={combo.id} className="flex flex-wrap items-center justify-between gap-4 p-4">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    {combo.name}
                  </span>
                  <span
                    className="font-mono-tabular rounded-md px-1.5 py-0.5 text-[11px] font-semibold"
                    style={{
                      backgroundColor: 'var(--restavo-accent-soft)',
                      color: 'var(--restavo-accent)',
                    }}
                  >
                    {combo.pricingMode === 'fixed_price'
                      ? `${combo.priceValue.toLocaleString('ru-RU')} ₽`
                      : combo.pricingMode === 'percent_off'
                        ? `−${combo.priceValue}%`
                        : `−${combo.priceValue.toLocaleString('ru-RU')} ₽`}
                  </span>
                  {combo.autoBundleEnabled && (
                    <span
                      className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-text)',
                      }}
                    >
                      Автобандл из корзины
                    </span>
                  )}
                </div>
                <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Слотов: {combo.slots.length} ({combo.slots.map((s) => s.label).join(' + ')}) · Режим:{' '}
                  {combo.mode === 'fixed' ? 'Фиксированное' : 'Конструктор'}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={previewBusy && previewComboId === combo.id}
                  onClick={() => void runRefundPreview(combo)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  <PlayCircleIcon size={14} />
                  <span>Тест аллокации</span>
                </button>
                <button
                  type="button"
                  onClick={() => openEdit(combo)}
                  aria-label={`Редактировать комбо ${combo.name}`}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  <Tuning2Icon size={14} />
                </button>
                {confirmDeleteId === combo.id ? (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleDelete(combo.id)}
                      className="h-8 rounded-lg bg-red-600 px-2 text-[11px] font-semibold text-white"
                    >
                      Удалить
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="h-8 rounded-lg px-2 text-[11px]"
                      style={{ border: '1px solid var(--restavo-border)', color: 'var(--restavo-muted)' }}
                    >
                      Нет
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(combo.id)}
                    aria-label={`Удалить комбо ${combo.name}`}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-red-600"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                    }}
                  >
                    <TrashBinTrashIcon size={14} />
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Allocation & Partial Refund Preview Result */}
      {previewResult && (
        <div className="restavo-surface space-y-3 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Распределение цены комбо «{previewResult.preview.comboName}» и тест частичного возврата 1-й позиции
              </div>
              <div style={{ color: 'var(--restavo-muted)' }}>
                Исходно: {previewResult.allocation.originalTotal.toLocaleString('ru-RU')} ₽ → Комбо:{' '}
                <strong className="font-mono-tabular" style={{ color: 'var(--restavo-heading)' }}>
                  {previewResult.allocation.comboFinalPrice.toLocaleString('ru-RU')} ₽
                </strong>{' '}
                (выгода {previewResult.allocation.savings.toLocaleString('ru-RU')} ₽)
              </div>
            </div>
            <div className="font-mono-tabular rounded-lg px-2.5 py-1 font-semibold" style={{ backgroundColor: 'var(--restavo-accent-soft)', color: 'var(--restavo-accent)' }}>
              Возврат 1-й позиции: {previewResult.preview.refundedAmount.toLocaleString('ru-RU')} ₽ · Остаток:{' '}
              {previewResult.preview.remainingAmount.toLocaleString('ru-RU')} ₽
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border" style={{ borderColor: 'var(--restavo-border)' }}>
            <table className="w-full text-left text-xs">
              <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                <tr className="border-b text-[11px]" style={{ borderColor: 'var(--restavo-border)' }}>
                  <th className="px-3 py-2 font-medium">Позиция</th>
                  <th className="px-3 py-2 text-right font-medium">Базовая цена</th>
                  <th className="px-3 py-2 text-right font-medium">Доля скидки</th>
                  <th className="px-3 py-2 text-right font-medium">Аллоцированная цена</th>
                  <th className="px-3 py-2 text-right font-medium">Частичный возврат</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                {previewResult.allocation.lineAllocations.map((line) => {
                  const refunded = previewResult.preview.refundedLineIds.includes(line.lineId);
                  return (
                    <tr key={line.lineId}>
                      <td className="px-3 py-2 font-medium" style={{ color: 'var(--restavo-heading)' }}>
                        {line.productName || line.productId} ×{line.quantity}
                      </td>
                      <td className="font-mono-tabular px-3 py-2 text-right" style={{ color: 'var(--restavo-muted)' }}>
                        {line.originalLineTotal.toLocaleString('ru-RU')} ₽
                      </td>
                      <td className="font-mono-tabular px-3 py-2 text-right text-emerald-600">
                        −{line.discountShare.toLocaleString('ru-RU')} ₽
                      </td>
                      <td className="font-mono-tabular px-3 py-2 text-right font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {line.allocatedComboPrice.toLocaleString('ru-RU')} ₽
                      </td>
                      <td className="px-3 py-2 text-right font-semibold" style={{ color: refunded ? '#DC2626' : 'var(--restavo-muted)' }}>
                        {refunded ? `К возврату ${line.allocatedComboPrice} ₽` : 'Остаётся в чеке'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Combo Editor Drawer */}
      <Drawer
        opened={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        position="right"
        size="lg"
        title={editingId ? 'Редактирование комбо-набора' : 'Новый комбо-набор'}
      >
        <div className="space-y-4 py-2 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Название комбо
              </label>
              <input
                type="text"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder="Например: Комбо для двоих"
                className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>
            <ThemedSelect
              label="Статус"
              size="xs"
              value={draft.status}
              onChange={(v) => v && setDraft({ ...draft, status: v as PromotionStatus })}
              data={[
                { value: 'active', label: 'Активен' },
                { value: 'draft', label: 'Черновик' },
                { value: 'paused', label: 'На паузе' },
              ]}
              allowDeselect={false}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <ThemedSelect
              label="Тип комбо"
              size="xs"
              value={draft.mode}
              onChange={(v) => v && setDraft({ ...draft, mode: v as 'fixed' | 'configurable' })}
              data={[
                { value: 'fixed', label: 'Фиксированный состав' },
                { value: 'configurable', label: 'Настраиваемые слоты' },
              ]}
              allowDeselect={false}
            />
            <ThemedSelect
              label="Ценообразование"
              size="xs"
              value={draft.pricingMode}
              onChange={(v) =>
                v &&
                setDraft({
                  ...draft,
                  pricingMode: v as 'fixed_price' | 'percent_off' | 'fixed_discount',
                })
              }
              data={[
                { value: 'fixed_price', label: 'Фикс. цена комбо (₽)' },
                { value: 'percent_off', label: 'Скидка % от суммы' },
                { value: 'fixed_discount', label: 'Фикс. скидка (₽)' },
              ]}
              allowDeselect={false}
            />
            <div>
              <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Значение ({draft.pricingMode === 'percent_off' ? '%' : '₽'})
              </label>
              <NumericInput
                min={0}
                value={draft.priceValue}
                onChange={(e) => setDraft({ ...draft, priceValue: Number(e.target.value) || 0 })}
                className="font-mono-tabular h-[34px] w-full rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>
          </div>

          <div className="flex items-center justify-between rounded-xl p-3" style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}>
            <div>
              <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Автоматический бандлинг из корзины
              </div>
              <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Если гость добавил блюда по отдельности, движок автоматически соберёт их в комбо.
              </div>
            </div>
            <Switch
              size="sm"
              color="indigo"
              checked={draft.autoBundleEnabled}
              onChange={(e) => setDraft({ ...draft, autoBundleEnabled: e.currentTarget.checked })}
            />
          </div>

          {/* Slots */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Слоты комбо ({draft.slots.length})
              </span>
              <button
                type="button"
                onClick={() =>
                  setDraft((prev) => ({
                    ...prev,
                    slots: [
                      ...prev.slots,
                      {
                        id: `slot-${prev.slots.length + 1}`,
                        label: `Слот ${prev.slots.length + 1}`,
                        required: true,
                        minQty: 1,
                        maxQty: 1,
                        allowedProductIds: [],
                        allowedCategoryIds: [],
                        variantSurchargePolicy: 'pass_through',
                        modifierSurchargePolicy: 'pass_through',
                      },
                    ],
                  }))
                }
                className="inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold"
                style={{
                  backgroundColor: 'var(--restavo-accent-soft)',
                  color: 'var(--restavo-accent)',
                }}
              >
                <AddCircleIcon size={13} />
                <span>Добавить слот</span>
              </button>
            </div>

            {draft.slots.map((slot, idx) => (
              <div
                key={slot.id}
                className="space-y-2 rounded-xl p-3"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <input
                    type="text"
                    value={slot.label}
                    onChange={(e) => updateSlot(idx, { label: e.target.value })}
                    className="h-8 flex-1 rounded-lg px-2.5 text-xs font-semibold outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-surface)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                  <ThemedSelect
                    size="xs"
                    value={slot.modifierSurchargePolicy}
                    onChange={(v) =>
                      v &&
                      updateSlot(idx, { modifierSurchargePolicy: v as 'included' | 'pass_through' })
                    }
                    data={[
                      { value: 'pass_through', label: 'Модификаторы: доплата' },
                      { value: 'included', label: 'Модификаторы: включены' },
                    ]}
                    allowDeselect={false}
                  />
                  {draft.slots.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          slots: prev.slots.filter((_, i) => i !== idx),
                        }))
                      }
                      aria-label="Удалить слот"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-red-600"
                      style={{ border: '1px solid var(--restavo-border)' }}
                    >
                      <TrashBinTrashIcon size={13} />
                    </button>
                  )}
                </div>

                <div className="grid max-h-24 grid-cols-2 gap-1 overflow-y-auto pt-1">
                  {categories.map((cat) => (
                    <ThemedCheckbox
                      key={`${slot.id}-${cat.id}`}
                      size="sm"
                      label={cat.name}
                      checked={slot.allowedCategoryIds.includes(cat.id)}
                      onChange={(checked) => {
                        const set = new Set(slot.allowedCategoryIds);
                        if (checked) set.add(cat.id);
                        else set.delete(cat.id);
                        updateSlot(idx, { allowedCategoryIds: Array.from(set) });
                      }}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="h-9 rounded-xl px-4 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-text)',
              }}
            >
              Отмена
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              <CheckCircleIcon size={14} />
              <span>{saving ? 'Сохраняем…' : 'Сохранить комбо'}</span>
            </button>
          </div>
        </div>
      </Drawer>
    </div>
  );
}
