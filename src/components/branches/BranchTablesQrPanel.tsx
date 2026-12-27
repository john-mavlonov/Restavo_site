import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { NumericInput } from '../ui/NumericInput';
import { Modal, Switch } from '@mantine/core';
import { apiV1 } from '../../api/client';
import { AppIcon } from '../icons/AppIcon';
import { ThemedSelect } from '../ui/ThemedSelect';
import type {
  Branch,
  BranchTableRecord,
  TableServiceCallRecord,
  TableServiceCallType,
} from '../../types/domain';
import { notifyError, notifySuccess } from '../../utils/toastBus';

interface BranchTablesQrPanelProps {
  branches: Branch[];
}

const CALL_TYPE_LABELS: Record<TableServiceCallType, string> = {
  waiter: 'Вызов официанта',
  bill: 'Принести счёт',
  cutlery: 'Приборы / салфетки',
  assistance: 'Помощь персонала',
};

export function BranchTablesQrPanel({ branches }: BranchTablesQrPanelProps) {
  const [selectedBranchId, setSelectedBranchId] = useState<string>('all');
  const [tables, setTables] = useState<BranchTableRecord[]>([]);
  const [calls, setCalls] = useState<TableServiceCallRecord[]>([]);
  const [loading, setLoading] = useState(true);

  // Create table form
  const [formBranchId, setFormBranchId] = useState(branches[0]?.id ?? '');
  const [tableNumber, setTableNumber] = useState('');
  const [zoneName, setZoneName] = useState('Основной зал');
  const [seats, setSeats] = useState('4');
  const [creating, setCreating] = useState(false);

  // QR Preview Modal
  const [qrModal, setQrModal] = useState<{
    table: BranchTableRecord;
    targetUrl: string;
    qrDataUrl: string;
  } | null>(null);
  const [loadingQrId, setLoadingQrId] = useState<string | null>(null);
  const [busyCallId, setBusyCallId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!formBranchId && branches[0]) {
      setFormBranchId(branches[0].id);
    }
  }, [branches, formBranchId]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const branchParam = selectedBranchId === 'all' ? undefined : selectedBranchId;
      const [tablesRes, callsRes] = await Promise.all([
        apiV1.listBranchTables(branchParam),
        apiV1.listTableServiceCalls(branchParam, false),
      ]);
      setTables(tablesRes.tables);
      setCalls(callsRes.calls);
    } catch (err) {
      notifyError('Не удалось загрузить QR-столы', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [selectedBranchId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formBranchId || !tableNumber.trim()) return;
    setCreating(true);
    try {
      const res = await apiV1.createBranchTable({
        branchId: formBranchId,
        tableNumber: tableNumber.trim(),
        zoneName: zoneName.trim() || 'Основной зал',
        seats: Math.max(1, Math.min(60, Number(seats) || 4)),
      });
      notifySuccess('Стол добавлен', `Стол №${res.table.tableNumber} готов к печати QR-кода`);
      setTableNumber('');
      await loadData();
    } catch (err) {
      notifyError('Не удалось добавить стол', err instanceof Error ? err.message : undefined);
    } finally {
      setCreating(false);
    }
  };

  const handleOpenQr = async (table: BranchTableRecord) => {
    setLoadingQrId(table.id);
    try {
      const res = await apiV1.getBranchTableQr(table.id);
      setQrModal(res);
    } catch (err) {
      notifyError('Ошибка генерации QR', err instanceof Error ? err.message : undefined);
    } finally {
      setLoadingQrId(null);
    }
  };

  const handleRegenerateQr = async (table: BranchTableRecord) => {
    try {
      await apiV1.updateBranchTable(table.id, { regenerateQr: true });
      notifySuccess('QR-токен обновлён', `Старый QR стола №${table.tableNumber} деактивирован`);
      const refreshed = await apiV1.getBranchTableQr(table.id);
      setQrModal(refreshed);
      await loadData();
    } catch (err) {
      notifyError('Не удалось перевыпустить QR', err instanceof Error ? err.message : undefined);
    }
  };

  const handleToggleActive = async (table: BranchTableRecord, active: boolean) => {
    try {
      await apiV1.updateBranchTable(table.id, { active });
      await loadData();
    } catch (err) {
      notifyError('Не удалось обновить статус стола', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDeleteTable = async (table: BranchTableRecord) => {
    try {
      await apiV1.deleteBranchTable(table.id);
      setConfirmDeleteId(null);
      notifySuccess('Стол удалён', `Стол №${table.tableNumber}`);
      await loadData();
    } catch (err) {
      notifyError('Не удалось удалить стол', err instanceof Error ? err.message : undefined);
    }
  };

  const handleCallStatus = async (call: TableServiceCallRecord, status: 'acknowledged' | 'resolved') => {
    setBusyCallId(call.id);
    try {
      await apiV1.updateTableServiceCall(call.id, status);
      notifySuccess(
        status === 'acknowledged' ? 'Вызов принят официантом' : 'Вызов закрыт',
        `Стол №${call.tableNumber} · ${CALL_TYPE_LABELS[call.callType]}`,
      );
      await loadData();
    } catch (err) {
      notifyError('Не удалось обновить вызов', err instanceof Error ? err.message : undefined);
    } finally {
      setBusyCallId(null);
    }
  };

  const handleCopyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      notifySuccess('Ссылка QR-меню скопирована', url);
    } catch {
      notifyError('Не удалось скопировать ссылку');
    }
  };

  const stats = useMemo(
    () => ({
      totalTables: tables.length,
      activeTables: tables.filter((t) => t.active).length,
      totalSeats: tables.filter((t) => t.active).reduce((s, t) => s + t.seats, 0),
      openCalls: calls.filter((c) => c.status === 'open').length,
    }),
    [tables, calls],
  );

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="restavo-surface p-4">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Столов с QR-меню
          </div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
            {stats.activeTables} <span className="text-xs font-normal" style={{ color: 'var(--restavo-muted)' }}>/ {stats.totalTables}</span>
          </div>
        </div>
        <div className="restavo-surface p-4">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Посадочных мест
          </div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
            {stats.totalSeats}
          </div>
        </div>
        <div className="restavo-surface p-4">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Новых вызовов официанта
          </div>
          <div className={`font-mono-tabular mt-1 text-2xl font-bold ${stats.openCalls > 0 ? 'text-rose-500' : 'text-emerald-500'}`}>
            {stats.openCalls}
          </div>
        </div>
        <div className="restavo-surface flex flex-col justify-between p-4">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Фильтр филиала
          </div>
          <div className="mt-1">
            <ThemedSelect
              value={selectedBranchId}
              onChange={(val) => setSelectedBranchId(val)}
              options={[
                { value: 'all', label: 'Все филиалы' },
                ...branches.map((b) => ({ value: b.id, label: b.name })),
              ]}
            />
          </div>
        </div>
      </div>

      {/* Live Waiter Call Queue */}
      <div className="restavo-surface overflow-hidden">
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3.5"
          style={{ borderColor: 'var(--restavo-border)' }}
        >
          <div className="flex items-center gap-2">
            <AppIcon
              name="notification"
              size={16}
              className={stats.openCalls > 0 ? 'text-rose-500' : undefined}
              style={stats.openCalls > 0 ? undefined : { color: 'var(--restavo-accent)' }}
            />
            <span className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Активные вызовы со столов ({calls.length})
            </span>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            <AppIcon name="refresh" size={13} />
            Обновить
          </button>
        </div>

        {calls.length === 0 ? (
          <div className="p-6 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Активных вызовов от гостей в зале сейчас нет. Новые запросы со столиков появятся здесь мгновенно.
          </div>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
            {calls.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono-tabular text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                      Стол №{c.tableNumber}
                    </span>
                    <span style={{ color: 'var(--restavo-muted)' }}>· {c.zoneName} · {c.branchName || c.branchId}</span>
                    <span className={`font-semibold ${c.status === 'open' ? 'text-rose-500' : 'text-amber-500'}`}>
                      · {CALL_TYPE_LABELS[c.callType]}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    {c.createdAt}
                    {c.handledBy ? ` · Принял: ${c.handledBy}` : ''}
                    {c.note ? ` · «${c.note}»` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {c.status === 'open' && (
                    <button
                      type="button"
                      disabled={busyCallId === c.id}
                      onClick={() => void handleCallStatus(c, 'acknowledged')}
                      className="h-8 cursor-pointer whitespace-nowrap rounded-lg px-3 text-xs font-semibold disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    >
                      Иду к столу
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyCallId === c.id}
                    onClick={() => void handleCallStatus(c, 'resolved')}
                    className="h-8 cursor-pointer whitespace-nowrap rounded-lg px-3 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2"
                    style={{
                      backgroundColor: 'var(--restavo-accent)',
                      color: 'var(--restavo-accent-contrast)',
                    }}
                  >
                    Выполнено
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Create New Dining Table Form */}
      <form onSubmit={handleCreateTable} className="restavo-surface space-y-3 p-5">
        <div>
          <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Добавить стол и сгенерировать QR-меню
          </h3>
          <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Каждый стол получает уникальный защищённый QR-токен. При сканировании витрина автоматически выбирает филиал и включает кнопки вызова официанта и счёта.
          </p>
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
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Номер стола
            </label>
            <input
              type="text"
              required
              aria-label="Номер стола"
              value={tableNumber}
              onChange={(e) => setTableNumber(e.target.value)}
              placeholder="Например: 12 или VIP-1"
              className="h-9 w-full rounded-lg px-3 text-xs font-semibold outline-none focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Зона зала
            </label>
            <input
              type="text"
              aria-label="Зона зала"
              value={zoneName}
              onChange={(e) => setZoneName(e.target.value)}
              placeholder="Основной зал, Терраса…"
              className="h-9 w-full rounded-lg px-3 text-xs outline-none focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
              Мест
            </label>
            <NumericInput
              min={1}
              max={60}
              aria-label="Количество посадочных мест"
              value={seats}
              onChange={(e) => setSeats(e.target.value)}
              className="font-mono-tabular h-9 w-full rounded-lg px-3 text-xs font-semibold outline-none focus-visible:ring-2"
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
              disabled={creating || !formBranchId || !tableNumber.trim()}
              className="h-9 w-full cursor-pointer whitespace-nowrap rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              {creating ? 'Создаём…' : '+ Добавить стол'}
            </button>
          </div>
        </div>
      </form>

      {/* Tables Registry */}
      <div className="restavo-surface overflow-hidden">
        <div className="border-b px-5 py-3.5" style={{ borderColor: 'var(--restavo-border)' }}>
          <span className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Реестр столов и QR-кодов ({tables.length})
          </span>
        </div>

        {loading ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="restavo-section-bg h-11 animate-pulse" />
            ))}
          </div>
        ) : tables.length === 0 ? (
          <div className="p-8 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Столы ещё не созданы. Добавьте первый столик выше, чтобы сгенерировать печатный QR-код для гостей.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                <tr className="border-b" style={{ borderColor: 'var(--restavo-border)' }}>
                  <th className="px-4 py-2.5 font-medium">Стол</th>
                  <th className="px-4 py-2.5 font-medium">Филиал / Зона</th>
                  <th className="px-4 py-2.5 font-medium">Мест</th>
                  <th className="px-4 py-2.5 font-medium">Активен</th>
                  <th className="px-4 py-2.5 text-right font-medium">Действия</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                {tables.map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-2.5 font-bold" style={{ color: 'var(--restavo-heading)' }}>
                      <span className="font-mono-tabular">№{t.tableNumber}</span>
                      {(t.openCallsCount ?? 0) > 0 && (
                        <span className="ml-2 text-[11px] font-semibold text-rose-500">
                          · вызов ({t.openCallsCount})
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5" style={{ color: 'var(--restavo-text)' }}>
                      <div className="font-medium" style={{ color: 'var(--restavo-heading)' }}>
                        {t.branchName || t.branchId}
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        {t.zoneName}
                      </div>
                    </td>
                    <td className="font-mono-tabular px-4 py-2.5 font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      {t.seats}
                    </td>
                    <td className="px-4 py-2.5">
                      <Switch
                        checked={t.active}
                        onChange={(e) => void handleToggleActive(t, e.currentTarget.checked)}
                        size="xs"
                        aria-label={`Активность стола №${t.tableNumber}`}
                      />
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={loadingQrId === t.id}
                          onClick={() => void handleOpenQr(t)}
                          className="h-7 cursor-pointer whitespace-nowrap rounded-lg px-2.5 text-[11px] font-semibold focus-visible:outline-none focus-visible:ring-2"
                          style={{
                            backgroundColor: 'var(--restavo-section)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        >
                          {loadingQrId === t.id ? 'Генерация…' : 'QR-код'}
                        </button>
                        {confirmDeleteId === t.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleDeleteTable(t)}
                              className="h-7 cursor-pointer whitespace-nowrap rounded-lg bg-rose-500/15 px-2.5 text-[11px] font-semibold text-rose-500 focus-visible:outline-none focus-visible:ring-2"
                            >
                              Подтвердить
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="h-7 cursor-pointer whitespace-nowrap rounded-lg px-2 text-[11px] font-medium"
                              style={{ color: 'var(--restavo-muted)' }}
                            >
                              Отмена
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Удалить стол №${t.tableNumber}`}
                            onClick={() => setConfirmDeleteId(t.id)}
                            className="h-7 cursor-pointer whitespace-nowrap rounded-lg px-2 text-[11px] font-semibold text-rose-500 hover:underline focus-visible:outline-none focus-visible:ring-2"
                          >
                            Удалить
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Printable QR Modal */}
      <Modal
        opened={qrModal !== null}
        onClose={() => setQrModal(null)}
        title={qrModal ? `QR-код · Стол №${qrModal.table.tableNumber}` : 'QR-код стола'}
        centered
      >
        {qrModal && (
          <div className="space-y-4 text-center">
            <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              {qrModal.table.branchName || qrModal.table.branchId} · {qrModal.table.zoneName} ({qrModal.table.seats} мест)
            </div>
            <div
              className="mx-auto inline-block rounded-2xl p-4"
              style={{ backgroundColor: '#FFFFFF', border: '1px solid var(--restavo-border)' }}
            >
              <img
                src={qrModal.qrDataUrl}
                alt={`QR-код стола №${qrModal.table.tableNumber}`}
                className="h-56 w-56"
              />
            </div>
            <div
              className="truncate rounded-lg px-3 py-2 font-mono text-[11px]"
              style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}
            >
              {qrModal.targetUrl}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyLink(qrModal.targetUrl)}
                className="h-9 cursor-pointer whitespace-nowrap rounded-lg px-3.5 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                Копировать ссылку
              </button>
              <a
                href={qrModal.qrDataUrl}
                download={`table-${qrModal.table.tableNumber}-qr.png`}
                className="inline-flex h-9 items-center whitespace-nowrap rounded-lg px-4 text-xs font-semibold transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--restavo-accent)',
                  color: 'var(--restavo-accent-contrast)',
                }}
              >
                Скачать PNG
              </a>
              <button
                type="button"
                onClick={() => void handleRegenerateQr(qrModal.table)}
                className="h-9 cursor-pointer whitespace-nowrap rounded-lg px-3 text-xs font-medium text-amber-500 hover:underline"
              >
                Перевыпустить токен
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
