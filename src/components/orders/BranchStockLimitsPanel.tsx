import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { NumericInput } from '../ui/NumericInput';
import { Switch } from '@mantine/core';
import { apiV1 } from '../../api/client';
import { AppIcon } from '../icons/AppIcon';
import { ThemedSelect } from '../ui/ThemedSelect';
import type { Branch, BranchStockLimitRecord, Product } from '../../types/domain';
import { notifyError, notifySuccess } from '../../utils/toastBus';

interface BranchStockLimitsPanelProps {
  branches: Branch[];
  products: Product[];
  selectedBranchId?: string;
  onRefreshWorkspace?: () => Promise<void> | void;
}

const AUTO_RESTORE_PRESETS: { value: string; label: string }[] = [
  { value: '', label: 'Без авто-возврата' },
  { value: '60', label: 'Через 1 час' },
  { value: '180', label: 'Через 3 часа' },
  { value: '360', label: 'Через 6 часов' },
  { value: '720', label: 'Через 12 часов' },
  { value: '1440', label: 'Завтра (24 часа)' },
];

export function BranchStockLimitsPanel({
  branches,
  products,
  selectedBranchId,
  onRefreshWorkspace,
}: BranchStockLimitsPanelProps) {
  const branchFilter = selectedBranchId && selectedBranchId !== 'all' ? selectedBranchId : undefined;
  const [limits, setLimits] = useState<BranchStockLimitRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sweeping, setSweeping] = useState(false);
  const [search, setSearch] = useState('');

  // Quick editor state
  const [formBranchId, setFormBranchId] = useState(branchFilter ?? branches[0]?.id ?? '');
  const [formProductId, setFormProductId] = useState(products[0]?.id ?? '');
  const [remainingQtyInput, setRemainingQtyInput] = useState('10');
  const [lowThresholdInput, setLowThresholdInput] = useState('3');
  const [forceStop, setForceStop] = useState(false);
  const [stopReason, setStopReason] = useState('');
  const [autoRestoreMinutes, setAutoRestoreMinutes] = useState('');

  useEffect(() => {
    if (branchFilter) {
      setFormBranchId(branchFilter);
    } else if (!formBranchId && branches[0]) {
      setFormBranchId(branches[0].id);
    }
  }, [branchFilter, branches, formBranchId]);

  useEffect(() => {
    if (!formProductId && products[0]) {
      setFormProductId(products[0].id);
    }
  }, [products, formProductId]);

  const loadLimits = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiV1.listBranchStockLimits(branchFilter);
      setLimits(res.limits);
    } catch (err) {
      notifyError('Не удалось загрузить лимиты', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [branchFilter]);

  useEffect(() => {
    void loadLimits();
  }, [loadLimits]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formBranchId || !formProductId) return;
    setSaving(true);
    try {
      const parsedQty =
        forceStop
          ? 0
          : remainingQtyInput.trim() === ''
            ? null
            : Math.max(0, Math.round(Number(remainingQtyInput) || 0));
      const parsedThreshold = Math.max(0, Math.min(500, Math.round(Number(lowThresholdInput) || 3)));
      const parsedRestore = autoRestoreMinutes ? Number(autoRestoreMinutes) : null;

      await apiV1.saveBranchStockLimit({
        branchId: formBranchId,
        productId: formProductId,
        remainingQty: parsedQty,
        lowStockThreshold: parsedThreshold,
        stopReason: stopReason.trim(),
        autoRestoreMinutes: parsedRestore,
        forceStop,
      });

      notifySuccess(
        'Лимит порций сохранён',
        forceStop || parsedQty === 0
          ? 'Блюдо переведено в стоп-лист выбранного филиала'
          : `Установлен остаток: ${parsedQty ?? 'без лимита'} порций`,
      );
      setStopReason('');
      setForceStop(false);
      await loadLimits();
      await onRefreshWorkspace?.();
    } catch (err) {
      notifyError('Ошибка сохранения лимита', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleQuickAdjust = async (item: BranchStockLimitRecord, delta: number) => {
    const nextQty = Math.max(0, (item.remainingQty ?? 0) + delta);
    try {
      await apiV1.saveBranchStockLimit({
        branchId: item.branchId,
        productId: item.productId,
        remainingQty: nextQty,
        lowStockThreshold: item.lowStockThreshold,
        stopReason: nextQty === 0 ? item.stopReason || 'Закончились порции' : '',
        autoRestoreAtMs: nextQty === 0 ? item.autoRestoreAtMs : null,
        forceStop: nextQty === 0,
      });
      await loadLimits();
      await onRefreshWorkspace?.();
    } catch (err) {
      notifyError('Не удалось обновить остаток', err instanceof Error ? err.message : undefined);
    }
  };

  const handleRemoveLimit = async (item: BranchStockLimitRecord) => {
    try {
      await apiV1.deleteBranchStockLimit(item.branchId, item.productId);
      notifySuccess('Ограничение снято', `${item.productName || item.productId} снова доступно к заказу`);
      await loadLimits();
      await onRefreshWorkspace?.();
    } catch (err) {
      notifyError('Не удалось снять лимит', err instanceof Error ? err.message : undefined);
    }
  };

  const handleSweep = async () => {
    setSweeping(true);
    try {
      const out = await apiV1.sweepBranchStockLimits();
      notifySuccess(
        'Проверка таймеров стоп-листа выполнена',
        out.restoredCount > 0
          ? `Возвращено в меню позиций: ${out.restoredCount}`
          : 'Истёкших временных стоп-листов нет',
      );
      await loadLimits();
      await onRefreshWorkspace?.();
    } catch (err) {
      notifyError('Ошибка авто-возврата', err instanceof Error ? err.message : undefined);
    } finally {
      setSweeping(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return limits;
    return limits.filter(
      (item) =>
        (item.productName ?? item.productId).toLowerCase().includes(q) ||
        (item.branchName ?? item.branchId).toLowerCase().includes(q) ||
        item.stopReason.toLowerCase().includes(q),
    );
  }, [limits, search]);

  const stats = useMemo(() => {
    const stopped = limits.filter((l) => !l.inStock).length;
    const low = limits.filter(
      (l) => l.inStock && l.remainingQty !== null && l.remainingQty <= l.lowStockThreshold,
    ).length;
    const timed = limits.filter((l) => l.autoRestoreAtMs !== null).length;
    return { total: limits.length, stopped, low, timed };
  }, [limits]);

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="restavo-surface p-4">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Под контролем порций
          </div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
            {stats.total}
          </div>
        </div>
        <div className="restavo-surface p-4">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            В стоп-листе филиалов
          </div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold text-rose-500">
            {stats.stopped}
          </div>
        </div>
        <div className="restavo-surface p-4">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Мало порций (ниже порога)
          </div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold text-amber-500">
            {stats.low}
          </div>
        </div>
        <div className="restavo-surface p-4">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            С таймером возврата
          </div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold" style={{ color: 'var(--restavo-accent)' }}>
            {stats.timed}
          </div>
        </div>
      </div>

      {/* Add / Update Portion Limit or Timed Stop-List */}
      <form onSubmit={handleSave} className="restavo-surface space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Авто-стоп по порциям и временный стоп-лист
            </h3>
            <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              При каждом заказе остаток уменьшается атомарно. На нуле блюдо автоматически уходит в стоп-лист филиала, а при отмене — возвращается.
            </p>
          </div>
          <button
            type="button"
            disabled={sweeping}
            onClick={() => void handleSweep()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3 text-xs font-medium transition-opacity hover:opacity-85 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            <AppIcon name="refresh" size={13} />
            {sweeping ? 'Проверяем…' : 'Проверить таймеры возврата'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Филиал
            </label>
            <ThemedSelect
              value={formBranchId}
              onChange={(val) => setFormBranchId(val)}
              options={branches.map((b) => ({ value: b.id, label: b.name }))}
              placeholder="Выберите филиал"
            />
          </div>
          <div className="lg:col-span-2">
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Блюдо
            </label>
            <ThemedSelect
              value={formProductId}
              onChange={(val) => setFormProductId(val)}
              options={products.map((p) => ({ value: p.id, label: p.name }))}
              placeholder="Выберите блюдо"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Остаток порций
            </label>
            <NumericInput
              min={0}
              max={10000}
              disabled={forceStop}
              value={forceStop ? '0' : remainingQtyInput}
              onChange={(e) => setRemainingQtyInput(e.target.value)}
              placeholder="Без лимита"
              className="font-mono-tabular h-9 w-full rounded-lg px-3 text-xs font-semibold outline-none disabled:opacity-60 focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Порог предупреждения
            </label>
            <NumericInput
              min={0}
              max={500}
              value={lowThresholdInput}
              onChange={(e) => setLowThresholdInput(e.target.value)}
              className="font-mono-tabular h-9 w-full rounded-lg px-3 text-xs font-semibold outline-none focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Авто-возврат в меню
            </label>
            <ThemedSelect
              value={autoRestoreMinutes}
              onChange={(val) => setAutoRestoreMinutes(val)}
              options={AUTO_RESTORE_PRESETS}
              placeholder="Без авто-возврата"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Причина ограничения / стоп-листа
            </label>
            <input
              type="text"
              value={stopReason}
              onChange={(e) => setStopReason(e.target.value)}
              placeholder="Например: ждём поставку лосося к 18:00"
              className="h-9 w-full rounded-lg px-3 text-xs outline-none focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <Switch
            checked={forceStop}
            onChange={(e) => setForceStop(e.currentTarget.checked)}
            color="red"
            size="sm"
            label="Поставить в стоп-лист немедленно (0 порций)"
          />
          <button
            type="submit"
            disabled={saving || !formBranchId || !formProductId}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 whitespace-nowrap shrink-0 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2"
            style={{
              backgroundColor: 'var(--restavo-accent)',
              color: 'var(--restavo-accent-contrast)',
            }}
          >
            <AppIcon name="save" size={14} />
            {saving ? 'Сохраняем…' : 'Сохранить ограничение'}
          </button>
        </div>
      </form>

      {/* Active Limits & Stop-List Table */}
      <div className="restavo-surface overflow-hidden">
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3.5"
          style={{ borderColor: 'var(--restavo-border)' }}
        >
          <span className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Активные лимиты и стоп-лист ({filtered.length})
          </span>
          <input
            type="search"
            aria-label="Поиск по активным лимитам и стоп-листу"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Поиск по блюду, филиалу или причине…"
            className="h-8 w-64 max-w-full rounded-lg px-3 text-xs outline-none focus-visible:ring-2"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          />
        </div>

        {loading ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="restavo-section-bg h-11 animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Нет активных лимитов порций или временных стоп-листов. Выберите блюдо выше, чтобы задать дневной остаток или временный стоп.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                <tr className="border-b" style={{ borderColor: 'var(--restavo-border)' }}>
                  <th className="px-4 py-2.5 font-medium">Блюдо</th>
                  <th className="px-4 py-2.5 font-medium">Филиал</th>
                  <th className="px-4 py-2.5 font-medium">Статус</th>
                  <th className="px-4 py-2.5 font-medium">Остаток</th>
                  <th className="px-4 py-2.5 font-medium">Причина / Авто-возврат</th>
                  <th className="px-4 py-2.5 text-right font-medium">Действия</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                {filtered.map((item) => {
                  const isLow =
                    item.inStock &&
                    item.remainingQty !== null &&
                    item.remainingQty <= item.lowStockThreshold;
                  return (
                    <tr key={`${item.branchId}:${item.productId}`}>
                      <td className="px-4 py-2.5 font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {item.productName || item.productId}
                      </td>
                      <td className="px-4 py-2.5" style={{ color: 'var(--restavo-text)' }}>
                        {item.branchName || item.branchId}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 font-semibold">
                        <span
                          className={
                            !item.inStock
                              ? 'text-rose-500'
                              : isLow
                                ? 'text-amber-500'
                                : 'text-emerald-500'
                          }
                        >
                          {!item.inStock
                            ? item.autoStopped
                              ? 'Авто-стоп (0)'
                              : 'Стоп-лист'
                            : isLow
                              ? 'Мало порций'
                              : 'В продаже'}
                        </span>
                      </td>
                      <td className="font-mono-tabular whitespace-nowrap px-4 py-2.5 font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {item.remainingQty === null ? '∞' : `${item.remainingQty} шт.`}
                      </td>
                      <td className="px-4 py-2.5" style={{ color: 'var(--restavo-muted)' }}>
                        <div>{item.stopReason || '—'}</div>
                        {item.autoRestoreAt && (
                          <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-accent)' }}>
                            Авто-возврат: {item.autoRestoreAt}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            aria-label={`Добавить 5 порций для ${item.productName || item.productId}`}
                            onClick={() => void handleQuickAdjust(item, 5)}
                            className="h-7 cursor-pointer whitespace-nowrap rounded-lg px-2 text-[11px] font-semibold focus-visible:outline-none focus-visible:ring-2"
                            style={{
                              backgroundColor: 'var(--restavo-section)',
                              border: '1px solid var(--restavo-border)',
                              color: 'var(--restavo-heading)',
                            }}
                          >
                            +5 порций
                          </button>
                          <button
                            type="button"
                            aria-label={`Снять лимит и стоп-лист для ${item.productName || item.productId}`}
                            onClick={() => void handleRemoveLimit(item)}
                            className="h-7 cursor-pointer whitespace-nowrap rounded-lg px-2 text-[11px] font-semibold text-emerald-500 hover:underline focus-visible:outline-none focus-visible:ring-2"
                          >
                            Снять лимит
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
