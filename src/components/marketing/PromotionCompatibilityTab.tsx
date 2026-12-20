import React, { useState } from 'react';
import { Switch } from '@mantine/core';
import { AddCircleIcon, CheckCircleIcon, ShieldCheckIcon, TrashBinTrashIcon } from '../icons/SolarIcons';
import { ThemedSelect } from '../ui/ThemedSelect';
import { apiV1 } from '../../api/client';
import type {
  PromotionCompatibilityMatrixConfig,
  PromotionDiscountBase,
} from '../../types/domain';

interface PromotionCompatibilityTabProps {
  matrix: PromotionCompatibilityMatrixConfig;
  setMatrix: React.Dispatch<React.SetStateAction<PromotionCompatibilityMatrixConfig>>;
  notifySuccess: (msg: string) => void;
  notifyInfo: (msg: string) => void;
}

export function PromotionCompatibilityTab({
  matrix,
  setMatrix,
  notifySuccess,
  notifyInfo,
}: PromotionCompatibilityTabProps) {
  const [saving, setSaving] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupPriority, setNewGroupPriority] = useState(45);

  const isPairCompatible = (groupA: string, groupB: string): boolean => {
    if (groupA === groupB) return true;
    const found = matrix.pairs.find(
      (p) =>
        (p.groupA === groupA && p.groupB === groupB) ||
        (p.groupA === groupB && p.groupB === groupA),
    );
    return found ? found.compatible : false;
  };

  const togglePair = (groupA: string, groupB: string) => {
    if (groupA === groupB) return;
    const current = isPairCompatible(groupA, groupB);
    setMatrix((prev) => {
      const rest = prev.pairs.filter(
        (p) =>
          !(
            (p.groupA === groupA && p.groupB === groupB) ||
            (p.groupA === groupB && p.groupB === groupA)
          ),
      );
      return {
        ...prev,
        pairs: [...rest, { groupA, groupB, compatible: !current }],
      };
    });
  };

  const addGroup = () => {
    const trimmed = newGroupName.trim();
    if (trimmed.length < 2) return;
    const id = `grp_${Date.now().toString(36)}`;
    setMatrix((prev) => ({
      ...prev,
      groups: [...prev.groups, { id, name: trimmed, priority: newGroupPriority }],
    }));
    setNewGroupName('');
  };

  const removeGroup = (id: string) => {
    if (matrix.groups.length <= 1) return;
    setMatrix((prev) => ({
      ...prev,
      groups: prev.groups.filter((g) => g.id !== id),
      pairs: prev.pairs.filter((p) => p.groupA !== id && p.groupB !== id),
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await apiV1.savePromotionCompatibilityMatrix(matrix);
      setMatrix(res.matrix);
      notifySuccess('Матрица совместимости акций сохранена на сервере.');
    } catch (err) {
      notifyInfo(err instanceof Error ? err.message : 'Не удалось сохранить матрицу.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Global Caps & Stacking Controls */}
      <div className="restavo-surface space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheckIcon size={18} />
            <div>
              <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Матрица совместимости и защита маржи
              </h3>
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Управляет порядком применения групп акций, оптимальным подбором и глобальными потолками скидок.
              </p>
            </div>
          </div>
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
            <CheckCircleIcon size={15} />
            <span>{saving ? 'Сохраняем…' : 'Сохранить матрицу'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
              Потолок суммарной скидки (%)
            </label>
            <input
              type="number"
              min={0}
              max={100}
              value={matrix.maxTotalDiscountPercent}
              onChange={(e) =>
                setMatrix((prev) => ({
                  ...prev,
                  maxTotalDiscountPercent: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                }))
              }
              className="font-mono-tabular h-[34px] w-full rounded-xl px-3 text-xs outline-none"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
              Потолок суммарной скидки (₽, пусто = без лимита)
            </label>
            <input
              type="number"
              min={0}
              placeholder="Без лимита ₽"
              value={matrix.maxTotalDiscountRub ?? ''}
              onChange={(e) =>
                setMatrix((prev) => ({
                  ...prev,
                  maxTotalDiscountRub: e.target.value ? Math.max(0, Number(e.target.value)) : null,
                }))
              }
              className="font-mono-tabular h-[34px] w-full rounded-xl px-3 text-xs outline-none"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
          <ThemedSelect
            label="База расчёта по умолчанию"
            size="xs"
            value={matrix.defaultDiscountBase}
            onChange={(v) =>
              v && setMatrix((prev) => ({ ...prev, defaultDiscountBase: v as PromotionDiscountBase }))
            }
            data={[
              { value: 'original', label: 'От исходной цены' },
              { value: 'after_previous', label: 'После предыдущей скидки' },
            ]}
            allowDeselect={false}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 pt-1 text-xs sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex items-center justify-between gap-2 rounded-xl p-3" style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}>
            <span style={{ color: 'var(--restavo-heading)' }}>Автовыбор лучшей комбинации</span>
            <Switch
              size="sm"
              color="indigo"
              checked={matrix.autoSelectBestForGuest}
              onChange={(e) =>
                setMatrix((prev) => ({ ...prev, autoSelectBestForGuest: e.currentTarget.checked }))
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2 rounded-xl p-3" style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}>
            <span style={{ color: 'var(--restavo-heading)' }}>Суммировать с бонусами</span>
            <Switch
              size="sm"
              color="indigo"
              checked={matrix.allowStackWithBonuses}
              onChange={(e) =>
                setMatrix((prev) => ({ ...prev, allowStackWithBonuses: e.currentTarget.checked }))
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2 rounded-xl p-3" style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}>
            <span style={{ color: 'var(--restavo-heading)' }}>Суммировать с доставкой</span>
            <Switch
              size="sm"
              color="indigo"
              checked={matrix.allowStackWithDeliveryDiscount}
              onChange={(e) =>
                setMatrix((prev) => ({
                  ...prev,
                  allowStackWithDeliveryDiscount: e.currentTarget.checked,
                }))
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2 rounded-xl p-3" style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}>
            <span style={{ color: 'var(--restavo-heading)' }}>Суммировать с подарками</span>
            <Switch
              size="sm"
              color="indigo"
              checked={matrix.allowStackWithGifts}
              onChange={(e) =>
                setMatrix((prev) => ({ ...prev, allowStackWithGifts: e.currentTarget.checked }))
              }
            />
          </div>
        </div>
      </div>

      {/* Interactive N x N Matrix Grid */}
      <div className="restavo-surface space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Совместимость групп акций (нажмите на ячейку для переключения)
            </h4>
            <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Приоритет определяет порядок применения совместимых групп в чеке.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="Новая группа акций"
              className="h-8 rounded-lg px-2.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
            <input
              type="number"
              min={1}
              max={999}
              value={newGroupPriority}
              onChange={(e) => setNewGroupPriority(Number(e.target.value) || 50)}
              aria-label="Приоритет новой группы"
              className="font-mono-tabular h-8 w-16 rounded-lg px-2 text-xs outline-none"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
            <button
              type="button"
              onClick={addGroup}
              className="inline-flex h-8 items-center gap-1 rounded-lg px-3 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--restavo-accent-soft)',
                color: 'var(--restavo-accent)',
              }}
            >
              <AddCircleIcon size={14} />
              <span>Группа</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border" style={{ borderColor: 'var(--restavo-border)' }}>
          <table className="w-full text-left text-xs">
            <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
              <tr className="border-b" style={{ borderColor: 'var(--restavo-border)' }}>
                <th className="px-3 py-2.5 font-medium">Группа / Приоритет</th>
                {matrix.groups.map((g) => (
                  <th key={g.id} className="px-2 py-2.5 text-center font-medium">
                    <div className="truncate">{g.name}</div>
                    <div className="font-mono-tabular text-[10px]">P:{g.priority}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
              {matrix.groups.map((rowGroup) => (
                <tr key={rowGroup.id}>
                  <td className="px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          {rowGroup.name}
                        </div>
                        <div className="font-mono-tabular text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                          id: {rowGroup.id} · приоритет {rowGroup.priority}
                        </div>
                      </div>
                      {matrix.groups.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeGroup(rowGroup.id)}
                          aria-label={`Удалить группу ${rowGroup.name}`}
                          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-red-600"
                          style={{ border: '1px solid var(--restavo-border)' }}
                        >
                          <TrashBinTrashIcon size={12} />
                        </button>
                      )}
                    </div>
                  </td>
                  {matrix.groups.map((colGroup) => {
                    const isSelf = rowGroup.id === colGroup.id;
                    const compat = isPairCompatible(rowGroup.id, colGroup.id);
                    return (
                      <td key={colGroup.id} className="px-2 py-2 text-center">
                        {isSelf ? (
                          <span className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            —
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => togglePair(rowGroup.id, colGroup.id)}
                            className="h-7 min-w-[74px] rounded-lg px-2 text-[11px] font-semibold transition-colors"
                            style={{
                              backgroundColor: compat
                                ? 'var(--restavo-accent-soft)'
                                : 'var(--restavo-section)',
                              color: compat ? 'var(--restavo-accent)' : 'var(--restavo-muted)',
                              border: '1px solid var(--restavo-border)',
                            }}
                          >
                            {compat ? 'Сумм.' : 'Нет'}
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
