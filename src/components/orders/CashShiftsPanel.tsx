import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiV1 } from '../../api/client';
import { AppIcon } from '../icons/AppIcon';
import { ThemedSelect } from '../ui/ThemedSelect';
import type { Branch, CashShiftMovementType, CashShiftRecord } from '../../types/domain';
import { notifyError, notifySuccess } from '../../utils/toastBus';

interface CashShiftsPanelProps {
  branches: Branch[];
  selectedBranchId?: string;
}

export function CashShiftsPanel({ branches, selectedBranchId }: CashShiftsPanelProps) {
  const branchFilter = selectedBranchId && selectedBranchId !== 'all' ? selectedBranchId : undefined;
  const [shifts, setShifts] = useState<CashShiftRecord[]>([]);
  const [loading, setLoading] = useState(true);

  // Open shift form
  const [openBranchId, setOpenBranchId] = useState(branchFilter ?? branches[0]?.id ?? '');
  const [openingFloat, setOpeningFloat] = useState('5000');
  const [openNote, setOpenNote] = useState('');
  const [opening, setOpening] = useState(false);

  // Movement form state per shift
  const [activeMovementShiftId, setActiveMovementShiftId] = useState<string | null>(null);
  const [movType, setMovType] = useState<CashShiftMovementType>('pay_out');
  const [movAmount, setMovAmount] = useState('');
  const [movReason, setMovReason] = useState('');
  const [savingMov, setSavingMov] = useState(false);

  // Close Z-report form state per shift
  const [closingShiftId, setClosingShiftId] = useState<string | null>(null);
  const [actualCashInput, setActualCashInput] = useState('');
  const [closeNote, setCloseNote] = useState('');
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (branchFilter) setOpenBranchId(branchFilter);
    else if (!openBranchId && branches[0]) setOpenBranchId(branches[0].id);
  }, [branchFilter, branches, openBranchId]);

  const loadShifts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiV1.listCashShifts(branchFilter, 40);
      setShifts(res.shifts);
    } catch (err) {
      notifyError('Не удалось загрузить кассовые смены', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [branchFilter]);

  useEffect(() => {
    void loadShifts();
  }, [loadShifts]);

  const openShifts = useMemo(() => shifts.filter((s) => s.status === 'open'), [shifts]);
  const closedShifts = useMemo(() => shifts.filter((s) => s.status === 'closed'), [shifts]);

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openBranchId) return;
    setOpening(true);
    try {
      const floatNum = Math.max(0, Number(openingFloat) || 0);
      const res = await apiV1.openCashShift({
        branchId: openBranchId,
        openingFloat: floatNum,
        note: openNote.trim(),
      });
      notifySuccess(
        'Кассовая смена открыта',
        `${res.shift.branchName || res.shift.branchId} · размен ${floatNum.toLocaleString('ru-RU')} ₽`,
      );
      setOpenNote('');
      await loadShifts();
    } catch (err) {
      notifyError('Не удалось открыть смену', err instanceof Error ? err.message : undefined);
    } finally {
      setOpening(false);
    }
  };

  const handleAddMovement = async (e: React.FormEvent, shiftId: string) => {
    e.preventDefault();
    const amount = Number(movAmount);
    if (!Number.isFinite(amount) || amount <= 0 || movReason.trim().length < 2) return;
    setSavingMov(true);
    try {
      await apiV1.addCashShiftMovement(shiftId, {
        type: movType,
        amount,
        reason: movReason.trim(),
      });
      notifySuccess(
        movType === 'pay_in' ? 'Внесение проведено' : 'Выдача / инкассация проведена',
        `${amount.toLocaleString('ru-RU')} ₽`,
      );
      setMovAmount('');
      setMovReason('');
      setActiveMovementShiftId(null);
      await loadShifts();
    } catch (err) {
      notifyError('Ошибка кассовой операции', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingMov(false);
    }
  };

  const handleCloseShift = async (e: React.FormEvent, shift: CashShiftRecord) => {
    e.preventDefault();
    const actual = Number(actualCashInput);
    if (!Number.isFinite(actual) || actual < 0) return;
    setClosing(true);
    try {
      const res = await apiV1.closeCashShift(shift.id, {
        actualCash: actual,
        note: closeNote.trim(),
      });
      const diff = res.shift.discrepancy ?? 0;
      notifySuccess(
        'Z-отчёт сформирован — смена закрыта',
        diff === 0
          ? 'Касса сошлась точно (0 ₽)'
          : `Расхождение: ${diff > 0 ? '+' : ''}${diff.toLocaleString('ru-RU')} ₽`,
      );
      setClosingShiftId(null);
      setActualCashInput('');
      setCloseNote('');
      await loadShifts();
    } catch (err) {
      notifyError('Не удалось закрыть смену', err instanceof Error ? err.message : undefined);
    } finally {
      setClosing(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Open Shift Toolbar Card */}
      <form onSubmit={handleOpenShift} className="restavo-surface space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Открыть кассовую смену филиала
            </h3>
            <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Фиксирует разменный фонд, автоматически суммирует выручку по видам оплаты и сверяет наличные при закрытии Z-отчёта.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadShifts()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            <AppIcon name="refresh" size={13} />
            Обновить X-отчёт
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Филиал
            </label>
            <ThemedSelect
              value={openBranchId}
              onChange={(val) => setOpenBranchId(val)}
              options={branches.map((b) => ({ value: b.id, label: b.name }))}
              placeholder="Выберите филиал"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Разменный фонд (₽)
            </label>
            <input
              type="number"
              min={0}
              max={5000000}
              step="1"
              required
              value={openingFloat}
              onChange={(e) => setOpeningFloat(e.target.value)}
              className="font-mono-tabular h-9 w-full rounded-lg px-3 text-xs font-semibold outline-none focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Комментарий к смене
            </label>
            <input
              type="text"
              value={openNote}
              onChange={(e) => setOpenNote(e.target.value)}
              placeholder="Утренняя смена, кассир…"
              className="h-9 w-full rounded-lg px-3 text-xs outline-none focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={opening || !openBranchId}
              className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              {opening ? 'Открываем…' : 'Открыть смену'}
            </button>
          </div>
        </div>
      </form>

      {/* Open Shifts (Live X-Reports) */}
      {loading ? (
        <div className="restavo-surface h-44 animate-pulse p-5" />
      ) : openShifts.length > 0 ? (
        <div className="space-y-4">
          {openShifts.map((shift) => {
            const previewActual = Number(actualCashInput);
            const previewDiff =
              closingShiftId === shift.id && actualCashInput !== '' && Number.isFinite(previewActual)
                ? Math.round((previewActual - shift.expectedCash) * 100) / 100
                : null;

            return (
              <div key={shift.id} className="restavo-surface space-y-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-base font-bold" style={{ color: 'var(--restavo-heading)' }}>
                        {shift.branchName || shift.branchId}
                      </span>
                      <span className="font-semibold text-emerald-500">· Смена открыта (X-отчёт)</span>
                    </div>
                    <div className="mt-0.5 text-xs" style={{ color: 'var(--restavo-muted)' }}>
                      Открыл: {shift.openedBy} · {shift.openedAt} · Заказов: <strong className="font-mono-tabular">{shift.ordersCount}</strong>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveMovementShiftId(activeMovementShiftId === shift.id ? null : shift.id);
                        setClosingShiftId(null);
                      }}
                      className="h-8 cursor-pointer whitespace-nowrap shrink-0 rounded-lg px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    >
                      Внесение / Инкассация
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setClosingShiftId(closingShiftId === shift.id ? null : shift.id);
                        setActiveMovementShiftId(null);
                        setActualCashInput(String(shift.expectedCash));
                      }}
                      className="h-8 cursor-pointer whitespace-nowrap shrink-0 rounded-lg px-3.5 text-xs font-semibold transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2"
                      style={{
                        backgroundColor: 'var(--restavo-accent)',
                        color: 'var(--restavo-accent-contrast)',
                      }}
                    >
                      Закрыть смену (Z-отчёт)
                    </button>
                  </div>
                </div>

                {/* Live X-Report Financial Grid */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  <div className="restavo-section-bg p-3">
                    <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      Разменный фонд
                    </div>
                    <div className="font-mono-tabular mt-1 text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                      {shift.openingFloat.toLocaleString('ru-RU')} ₽
                    </div>
                  </div>
                  <div className="restavo-section-bg p-3">
                    <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      Наличные продажи
                    </div>
                    <div className="font-mono-tabular mt-1 text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                      +{shift.cashSales.toLocaleString('ru-RU')} ₽
                    </div>
                  </div>
                  <div className="restavo-section-bg p-3">
                    <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      Терминал / Перевод
                    </div>
                    <div className="font-mono-tabular mt-1 text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                      {shift.cardCourierSales.toLocaleString('ru-RU')} ₽
                    </div>
                  </div>
                  <div className="restavo-section-bg p-3">
                    <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      Онлайн-оплаты
                    </div>
                    <div className="font-mono-tabular mt-1 text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                      {shift.onlineSales.toLocaleString('ru-RU')} ₽
                    </div>
                  </div>
                  <div className="restavo-section-bg p-3">
                    <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      Внесения / Выдачи
                    </div>
                    <div className="font-mono-tabular mt-1 text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                      +{shift.payInTotal.toLocaleString('ru-RU')} / −{shift.payOutTotal.toLocaleString('ru-RU')} ₽
                    </div>
                  </div>
                  <div className="restavo-section-bg p-3">
                    <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      Ожидается в кассе
                    </div>
                    <div className="font-mono-tabular mt-1 text-sm font-bold" style={{ color: 'var(--restavo-accent)' }}>
                      {shift.expectedCash.toLocaleString('ru-RU')} ₽
                    </div>
                  </div>
                </div>

                {/* Cash Movement Form */}
                {activeMovementShiftId === shift.id && (
                  <form
                    onSubmit={(e) => void handleAddMovement(e, shift.id)}
                    className="restavo-section-bg grid grid-cols-1 gap-3 p-4 sm:grid-cols-4"
                  >
                    <ThemedSelect
                      value={movType}
                      onChange={(val) => setMovType(val as CashShiftMovementType)}
                      options={[
                        { value: 'pay_out', label: 'Выдача / Инкассация (−)' },
                        { value: 'pay_in', label: 'Внесение наличных (+)' },
                      ]}
                    />
                    <input
                      type="number"
                      min={1}
                      max={5000000}
                      required
                      aria-label="Сумма кассовой операции в рублях"
                      value={movAmount}
                      onChange={(e) => setMovAmount(e.target.value)}
                      placeholder="Сумма (₽)"
                      className="font-mono-tabular h-9 rounded-lg px-3 text-xs font-semibold outline-none focus-visible:ring-2"
                      style={{
                        backgroundColor: 'var(--restavo-surface)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                    <input
                      type="text"
                      required
                      aria-label="Основание кассовой операции"
                      value={movReason}
                      onChange={(e) => setMovReason(e.target.value)}
                      placeholder="Основание (инкассация, хознужды…)"
                      className="h-9 rounded-lg px-3 text-xs outline-none focus-visible:ring-2"
                      style={{
                        backgroundColor: 'var(--restavo-surface)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="submit"
                        disabled={savingMov}
                        className="h-9 flex-1 cursor-pointer whitespace-nowrap rounded-lg px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
                        style={{
                          backgroundColor: 'var(--restavo-accent)',
                          color: 'var(--restavo-accent-contrast)',
                        }}
                      >
                        {savingMov ? 'Проводим…' : 'Провести'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveMovementShiftId(null)}
                        className="h-9 cursor-pointer whitespace-nowrap rounded-lg px-3 text-xs font-medium"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-muted)',
                        }}
                      >
                        Отмена
                      </button>
                    </div>
                  </form>
                )}

                {/* Close Shift Z-Report Form */}
                {closingShiftId === shift.id && (
                  <form
                    onSubmit={(e) => void handleCloseShift(e, shift)}
                    className="restavo-section-bg space-y-3 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        Сверка наличности при закрытии (Z-отчёт)
                      </span>
                      {previewDiff !== null && (
                        <span
                          className={`font-mono-tabular font-bold ${
                            previewDiff === 0
                              ? 'text-emerald-500'
                              : previewDiff > 0
                                ? 'text-amber-500'
                                : 'text-rose-500'
                          }`}
                        >
                          {previewDiff === 0
                            ? 'Сходится точно (0 ₽)'
                            : `Расхождение: ${previewDiff > 0 ? '+' : ''}${previewDiff.toLocaleString('ru-RU')} ₽`}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <input
                        type="number"
                        min={0}
                        max={10000000}
                        step="0.01"
                        required
                        aria-label="Фактическая наличность в кассе при закрытии смены"
                        value={actualCashInput}
                        onChange={(e) => setActualCashInput(e.target.value)}
                        placeholder="Фактическая наличность в кассе (₽)"
                        className="font-mono-tabular h-9 rounded-lg px-3 text-xs font-semibold outline-none focus-visible:ring-2"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      />
                      <input
                        type="text"
                        aria-label="Комментарий к Z-отчёту"
                        value={closeNote}
                        onChange={(e) => setCloseNote(e.target.value)}
                        placeholder="Комментарий к Z-отчёту (при расхождении)"
                        className="h-9 rounded-lg px-3 text-xs outline-none focus-visible:ring-2"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="submit"
                          disabled={closing}
                          className="h-9 flex-1 cursor-pointer whitespace-nowrap rounded-lg px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
                          style={{
                            backgroundColor: 'var(--restavo-accent)',
                            color: 'var(--restavo-accent-contrast)',
                          }}
                        >
                          {closing ? 'Закрываем…' : 'Подтвердить Z-отчёт'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setClosingShiftId(null)}
                          className="h-9 cursor-pointer whitespace-nowrap rounded-lg px-3 text-xs font-medium"
                          style={{
                            backgroundColor: 'var(--restavo-surface)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-muted)',
                          }}
                        >
                          Отмена
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                {/* Shift Cash Movements List */}
                {shift.movements.length > 0 && (
                  <div className="border-t pt-3" style={{ borderColor: 'var(--restavo-border)' }}>
                    <div className="mb-1.5 text-[11px] font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                      Движения наличных по смене ({shift.movements.length})
                    </div>
                    <div className="divide-y text-xs" style={{ borderColor: 'var(--restavo-border)' }}>
                      {shift.movements.map((m) => (
                        <div key={m.id} className="flex items-center justify-between gap-2 py-1.5">
                          <div className="min-w-0">
                            <span className="font-medium" style={{ color: 'var(--restavo-heading)' }}>
                              {m.reason}
                            </span>
                            <span className="ml-2 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                              {m.actorName} · {m.createdAt}
                            </span>
                          </div>
                          <span
                            className={`font-mono-tabular shrink-0 font-bold ${
                              m.type === 'pay_in' ? 'text-emerald-500' : 'text-rose-500'
                            }`}
                          >
                            {m.type === 'pay_in' ? '+' : '−'}
                            {m.amount.toLocaleString('ru-RU')} ₽
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="restavo-surface p-6 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
          Сейчас нет открытых кассовых смен. Откройте смену выше, чтобы вести X/Z-учёт наличности филиала.
        </div>
      )}

      {/* Closed Shifts History (Z-Reports) */}
      <div className="restavo-surface overflow-hidden">
        <div className="border-b px-5 py-3.5" style={{ borderColor: 'var(--restavo-border)' }}>
          <span className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Архив Z-отчётов ({closedShifts.length})
          </span>
        </div>
        {closedShifts.length === 0 ? (
          <div className="p-8 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Закрытых смен пока нет.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                <tr className="border-b" style={{ borderColor: 'var(--restavo-border)' }}>
                  <th className="px-4 py-2.5 font-medium">Филиал</th>
                  <th className="px-4 py-2.5 font-medium">Период</th>
                  <th className="px-4 py-2.5 font-medium">Закрыл</th>
                  <th className="px-4 py-2.5 text-right font-medium">Заказы</th>
                  <th className="px-4 py-2.5 text-right font-medium">Ожидалось</th>
                  <th className="px-4 py-2.5 text-right font-medium">Фактически</th>
                  <th className="px-4 py-2.5 text-right font-medium">Расхождение</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                {closedShifts.map((s) => {
                  const diff = s.discrepancy ?? 0;
                  return (
                    <tr key={s.id}>
                      <td className="px-4 py-2.5 font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {s.branchName || s.branchId}
                      </td>
                      <td className="font-mono-tabular whitespace-nowrap px-4 py-2.5" style={{ color: 'var(--restavo-muted)' }}>
                        {s.openedAt} — {s.closedAt}
                      </td>
                      <td className="px-4 py-2.5" style={{ color: 'var(--restavo-text)' }}>
                        {s.closedBy || '—'}
                      </td>
                      <td className="font-mono-tabular px-4 py-2.5 text-right" style={{ color: 'var(--restavo-heading)' }}>
                        {s.ordersCount}
                      </td>
                      <td className="font-mono-tabular whitespace-nowrap px-4 py-2.5 text-right" style={{ color: 'var(--restavo-heading)' }}>
                        {s.expectedCash.toLocaleString('ru-RU')} ₽
                      </td>
                      <td className="font-mono-tabular whitespace-nowrap px-4 py-2.5 text-right font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {(s.actualCash ?? 0).toLocaleString('ru-RU')} ₽
                      </td>
                      <td className="font-mono-tabular whitespace-nowrap px-4 py-2.5 text-right font-bold">
                        <span
                          className={
                            diff === 0 ? 'text-emerald-500' : diff > 0 ? 'text-amber-500' : 'text-rose-500'
                          }
                        >
                          {diff > 0 ? '+' : ''}
                          {diff.toLocaleString('ru-RU')} ₽
                        </span>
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
