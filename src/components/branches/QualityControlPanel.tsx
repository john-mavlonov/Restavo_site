import React, { useCallback, useEffect, useState } from 'react';
import { apiV1 } from '../../api/client';
import { AppIcon } from '../icons/AppIcon';
import { ThemedSelect } from '../ui/ThemedSelect';
import type {
  Branch,
  QualityCompensationType,
  QualityIncidentCategory,
  QualityIncidentRecord,
  QualityIncidentSeverity,
  QualityIncidentStatus,
  QualityOverviewResponse,
} from '../../types/domain';
import { notifyError, notifySuccess } from '../../utils/toastBus';

interface QualityControlPanelProps {
  branches: Branch[];
}

const CATEGORY_LABELS: Record<QualityIncidentCategory, string> = {
  missing_item: 'Недовоз позиции',
  cold_food: 'Остывшее блюдо',
  late_delivery: 'Опоздание доставки',
  wrong_item: 'Перепутан состав',
  packaging: 'Упаковка / пролив',
  service: 'Сервис / общение',
  other: 'Прочее',
};

const SEVERITY_LABELS: Record<QualityIncidentSeverity, string> = {
  low: 'Низкая',
  medium: 'Средняя',
  high: 'Высокая',
  critical: 'Критическая',
};

const STATUS_LABELS: Record<QualityIncidentStatus, string> = {
  open: 'Открыт',
  in_progress: 'В работе',
  resolved: 'Решён',
  dismissed: 'Отклонён',
};

export function QualityControlPanel({ branches }: QualityControlPanelProps) {
  const [branchFilter, setBranchFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<QualityIncidentStatus | 'all'>('all');
  const [overview, setOverview] = useState<QualityOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);

  // Create incident form
  const [showCreate, setShowCreate] = useState(false);
  const [formBranchId, setFormBranchId] = useState(branches[0]?.id ?? '');
  const [formOrderNumber, setFormOrderNumber] = useState('');
  const [formCustomerName, setFormCustomerName] = useState('');
  const [formCustomerPhone, setFormCustomerPhone] = useState('');
  const [formCategory, setFormCategory] = useState<QualityIncidentCategory>('late_delivery');
  const [formSeverity, setFormSeverity] = useState<QualityIncidentSeverity>('medium');
  const [formSummary, setFormSummary] = useState('');
  const [creating, setCreating] = useState(false);

  // Inline compensation panel state
  const [compIncidentId, setCompIncidentId] = useState<string | null>(null);
  const [compType, setCompType] = useState<QualityCompensationType>('bonus');
  const [compBonusAmount, setCompBonusAmount] = useState('300');
  const [compPromoPercent, setCompPromoPercent] = useState('15');
  const [compMessage, setCompMessage] = useState('');
  const [compensating, setCompensating] = useState(false);

  useEffect(() => {
    if (!formBranchId && branches[0]) setFormBranchId(branches[0].id);
  }, [branches, formBranchId]);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiV1.getQualityOverview(branchFilter, statusFilter);
      setOverview(data);
    } catch (err) {
      notifyError('Не удалось загрузить контроль качества', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [branchFilter, statusFilter]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formBranchId || formSummary.trim().length < 4) return;
    setCreating(true);
    try {
      await apiV1.createQualityIncident({
        branchId: formBranchId,
        orderNumber: formOrderNumber.trim(),
        customerName: formCustomerName.trim(),
        customerPhone: formCustomerPhone.trim(),
        category: formCategory,
        severity: formSeverity,
        summary: formSummary.trim(),
      });
      notifySuccess('Инцидент зарегистрирован', 'Передан в очередь разбора службы качества');
      setFormOrderNumber('');
      setFormCustomerName('');
      setFormCustomerPhone('');
      setFormSummary('');
      setShowCreate(false);
      await loadOverview();
    } catch (err) {
      notifyError('Не удалось создать инцидент', err instanceof Error ? err.message : undefined);
    } finally {
      setCreating(false);
    }
  };

  const handleUpdateStatus = async (incident: QualityIncidentRecord, nextStatus: QualityIncidentStatus) => {
    try {
      await apiV1.updateQualityIncident(incident.id, { status: nextStatus });
      notifySuccess('Статус обновлён', STATUS_LABELS[nextStatus]);
      await loadOverview();
    } catch (err) {
      notifyError('Не удалось обновить статус', err instanceof Error ? err.message : undefined);
    }
  };

  const handleCompensate = async (e: React.FormEvent, incident: QualityIncidentRecord) => {
    e.preventDefault();
    setCompensating(true);
    try {
      const res = await apiV1.compensateQualityIncident(incident.id, {
        type: compType,
        bonusAmount: compType === 'bonus' ? Math.max(10, Number(compBonusAmount) || 300) : undefined,
        promoDiscountPercent:
          compType === 'promo_code' ? Math.max(5, Math.min(50, Number(compPromoPercent) || 15)) : undefined,
        message: compMessage.trim(),
        resolveIncident: true,
      });
      notifySuccess(
        'Компенсация оформлена и отправлена гостю',
        res.promoCode
          ? `Промокод ${res.promoCode} доставлен в личный кабинет`
          : `Бонусы зачислены (новый баланс: ${res.newBonusBalance?.toLocaleString('ru-RU') ?? '—'} ₽)`,
      );
      setCompIncidentId(null);
      setCompMessage('');
      await loadOverview();
    } catch (err) {
      notifyError('Не удалось выдать компенсацию', err instanceof Error ? err.message : undefined);
    } finally {
      setCompensating(false);
    }
  };

  const nps = overview?.nps;
  const incidents = overview?.incidents ?? [];

  return (
    <div className="space-y-5">
      {/* NPS & Quality KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="restavo-surface p-4">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Индекс NPS (по отзывам)
          </div>
          <div
            className={`font-mono-tabular mt-1 text-2xl font-bold ${
              (nps?.npsScore ?? 0) >= 50
                ? 'text-emerald-500'
                : (nps?.npsScore ?? 0) >= 0
                  ? 'text-amber-500'
                  : 'text-rose-500'
            }`}
          >
            {nps ? `${nps.npsScore > 0 ? '+' : ''}${nps.npsScore}` : '—'}
          </div>
          {nps && (
            <div className="mt-1 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
              5★: {nps.promotersCount} · 4★: {nps.passivesCount} · ≤3★: {nps.detractorsCount}
            </div>
          )}
        </div>
        <div className="restavo-surface p-4">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Средняя оценка
          </div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
            {nps ? `${nps.avgRating.toFixed(1)} ★` : '—'}
          </div>
          <div className="mt-1 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
            Отзывов: {nps?.totalReviews ?? 0}
          </div>
        </div>
        <div className="restavo-surface p-4">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Открытые инциденты
          </div>
          <div className={`font-mono-tabular mt-1 text-2xl font-bold ${(nps?.openIncidentsCount ?? 0) > 0 ? 'text-rose-500' : 'text-emerald-500'}`}>
            {nps?.openIncidentsCount ?? 0}
          </div>
        </div>
        <div className="restavo-surface p-4">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Выдано компенсаций
          </div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold" style={{ color: 'var(--restavo-accent)' }}>
            {nps?.compensatedCount ?? 0}
          </div>
          <div className="font-mono-tabular mt-1 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
            Бонусами: {(nps?.totalBonusCompensated ?? 0).toLocaleString('ru-RU')} ₽
          </div>
        </div>
        <div className="restavo-surface p-4">
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Ср. время решения
          </div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold" style={{ color: 'var(--restavo-heading)' }}>
            {nps?.avgResolutionMinutes != null ? `${nps.avgResolutionMinutes} мин` : '—'}
          </div>
        </div>
      </div>

      {/* Top Complaint Causes Breakdown */}
      {nps && nps.topCategories.length > 0 && (
        <div className="restavo-surface flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-2.5 text-xs">
          <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Основные причины обращений:
          </span>
          {nps.topCategories.map((item) => (
            <span key={item.category} style={{ color: 'var(--restavo-muted)' }}>
              {CATEGORY_LABELS[item.category]}:{' '}
              <strong className="font-mono-tabular" style={{ color: 'var(--restavo-heading)' }}>
                {item.count}
              </strong>
            </span>
          ))}
        </div>
      )}

      {/* Filters & Actions Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-52">
            <ThemedSelect
              value={branchFilter}
              onChange={(val) => setBranchFilter(val)}
              options={[
                { value: 'all', label: 'Все филиалы' },
                ...branches.map((b) => ({ value: b.id, label: b.name })),
              ]}
            />
          </div>
          <div className="w-44">
            <ThemedSelect
              value={statusFilter}
              onChange={(val) => setStatusFilter(val as QualityIncidentStatus | 'all')}
              options={[
                { value: 'all', label: 'Все статусы' },
                { value: 'open', label: 'Открытые' },
                { value: 'in_progress', label: 'В работе' },
                { value: 'resolved', label: 'Решённые' },
                { value: 'dismissed', label: 'Отклонённые' },
              ]}
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            <AppIcon name="refresh" size={13} />
            Обновить
          </button>
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2"
            style={{
              backgroundColor: 'var(--restavo-accent)',
              color: 'var(--restavo-accent-contrast)',
            }}
          >
            {showCreate ? 'Скрыть форму' : '+ Зафиксировать обращение'}
          </button>
        </div>
      </div>

      {/* Create Manual Incident Form */}
      {showCreate && (
        <form onSubmit={handleCreate} className="restavo-surface space-y-3 p-5">
          <div className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Регистрация обращения контроля качества
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Филиал
              </label>
              <ThemedSelect
                value={formBranchId}
                onChange={(val) => setFormBranchId(val)}
                options={branches.map((b) => ({ value: b.id, label: b.name }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Номер заказа (необязательно)
              </label>
              <input
                type="text"
                aria-label="Номер заказа"
                value={formOrderNumber}
                onChange={(e) => setFormOrderNumber(e.target.value)}
                placeholder="RR-1042"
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
                Категория проблемы
              </label>
              <ThemedSelect
                value={formCategory}
                onChange={(val) => setFormCategory(val as QualityIncidentCategory)}
                options={Object.entries(CATEGORY_LABELS).map(([value, label]) => ({ value, label }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Критичность
              </label>
              <ThemedSelect
                value={formSeverity}
                onChange={(val) => setFormSeverity(val as QualityIncidentSeverity)}
                options={Object.entries(SEVERITY_LABELS).map(([value, label]) => ({ value, label }))}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <input
              type="text"
              aria-label="Имя гостя"
              value={formCustomerName}
              onChange={(e) => setFormCustomerName(e.target.value)}
              placeholder="Имя гостя (подтянется из заказа)"
              className="h-9 rounded-lg px-3 text-xs outline-none focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
            <input
              type="text"
              aria-label="Телефон гостя"
              value={formCustomerPhone}
              onChange={(e) => setFormCustomerPhone(e.target.value)}
              placeholder="Телефон гостя (+7…)"
              className="h-9 rounded-lg px-3 text-xs outline-none focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
            <input
              type="text"
              required
              aria-label="Описание жалобы или обращения"
              value={formSummary}
              onChange={(e) => setFormSummary(e.target.value)}
              placeholder="Что случилось (краткое описание)…"
              className="h-9 rounded-lg px-3 text-xs outline-none focus-visible:ring-2"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="h-9 cursor-pointer whitespace-nowrap rounded-lg px-3 text-xs font-medium"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-muted)',
              }}
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={creating || formSummary.trim().length < 4}
              className="h-9 cursor-pointer whitespace-nowrap rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              {creating ? 'Сохраняем…' : 'Создать инцидент'}
            </button>
          </div>
        </form>
      )}

      {/* Incidents Queue */}
      <div className="restavo-surface overflow-hidden">
        <div className="border-b px-5 py-3.5" style={{ borderColor: 'var(--restavo-border)' }}>
          <span className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Реестр инцидентов и возврата лояльности ({incidents.length})
          </span>
        </div>

        {loading ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="restavo-section-bg h-14 animate-pulse" />
            ))}
          </div>
        ) : incidents.length === 0 ? (
          <div className="p-8 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Инцидентов качества по выбранному фильтру нет. Негативные отзывы гостей (≤ 3★) попадают сюда автоматически.
          </div>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
            {incidents.map((inc) => {
              const sevColor =
                inc.severity === 'critical'
                  ? 'text-rose-500'
                  : inc.severity === 'high'
                    ? 'text-amber-500'
                    : 'text-emerald-500';
              return (
                <div key={inc.id} className="space-y-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-bold" style={{ color: 'var(--restavo-heading)' }}>
                          {CATEGORY_LABELS[inc.category]}
                        </span>
                        <span className={`font-semibold ${sevColor}`}>· {SEVERITY_LABELS[inc.severity]}</span>
                        <span style={{ color: 'var(--restavo-muted)' }}>
                          · {inc.branchName || inc.branchId}
                          {inc.orderNumber ? ` · Заказ ${inc.orderNumber}` : ''}
                          {inc.rating != null ? ` · Оценка ${inc.rating}★` : ''}
                        </span>
                      </div>
                      <p className="text-xs leading-relaxed" style={{ color: 'var(--restavo-text)' }}>
                        {inc.summary}
                      </p>
                      <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        {inc.customerName || 'Гость'} {inc.customerPhone ? `(${inc.customerPhone})` : ''} · Создал:{' '}
                        {inc.createdBy} · {inc.createdAt} · Статус:{' '}
                        <strong style={{ color: 'var(--restavo-heading)' }}>{STATUS_LABELS[inc.status]}</strong>
                      </div>
                      {inc.resolutionNote && (
                        <div className="text-[11px]" style={{ color: 'var(--restavo-text)' }}>
                          Итог разбора: {inc.resolutionNote}
                        </div>
                      )}
                      {inc.compensationType && (
                        <div className="text-[11px] font-semibold text-emerald-500">
                          Компенсация выдана ({inc.compensatedBy}, {inc.compensatedAt}):{' '}
                          {inc.compensationType === 'bonus'
                            ? `+${inc.compensationAmount?.toLocaleString('ru-RU')} бонусов`
                            : `промокод ${inc.compensationCode} (−${inc.compensationAmount}%)`}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {!inc.compensationType && (
                        <button
                          type="button"
                          onClick={() => {
                            setCompIncidentId(compIncidentId === inc.id ? null : inc.id);
                            setCompType(inc.customerId ? 'bonus' : 'promo_code');
                          }}
                          className="h-8 cursor-pointer whitespace-nowrap rounded-lg px-3 text-xs font-semibold transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2"
                          style={{
                            backgroundColor: 'var(--restavo-accent)',
                            color: 'var(--restavo-accent-contrast)',
                          }}
                        >
                          Компенсация гостю
                        </button>
                      )}
                      {inc.status === 'open' && (
                        <button
                          type="button"
                          onClick={() => void handleUpdateStatus(inc, 'in_progress')}
                          className="h-8 cursor-pointer whitespace-nowrap rounded-lg px-2.5 text-xs font-medium"
                          style={{
                            backgroundColor: 'var(--restavo-section)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        >
                          В работу
                        </button>
                      )}
                      {(inc.status === 'open' || inc.status === 'in_progress') && (
                        <button
                          type="button"
                          onClick={() => void handleUpdateStatus(inc, 'resolved')}
                          className="h-8 cursor-pointer whitespace-nowrap rounded-lg px-2.5 text-xs font-medium text-emerald-500 hover:underline"
                        >
                          Закрыть
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Inline Compensation Form */}
                  {compIncidentId === inc.id && (
                    <form
                      onSubmit={(e) => void handleCompensate(e, inc)}
                      className="restavo-section-bg grid grid-cols-1 gap-3 p-4 sm:grid-cols-4"
                    >
                      <ThemedSelect
                        value={compType}
                        onChange={(val) => setCompType(val as QualityCompensationType)}
                        options={[
                          { value: 'bonus', label: 'Начислить бонусы (FIFO)' },
                          { value: 'promo_code', label: 'Персональный промокод' },
                        ]}
                      />
                      {compType === 'bonus' ? (
                        <input
                          type="number"
                          min={10}
                          max={50000}
                          required
                          aria-label="Сумма компенсации в бонусах"
                          value={compBonusAmount}
                          onChange={(e) => setCompBonusAmount(e.target.value)}
                          placeholder="Бонусов (₽)"
                          className="font-mono-tabular h-9 rounded-lg px-3 text-xs font-semibold outline-none focus-visible:ring-2"
                          style={{
                            backgroundColor: 'var(--restavo-surface)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        />
                      ) : (
                        <input
                          type="number"
                          min={5}
                          max={50}
                          required
                          aria-label="Процент скидки по промокоду"
                          value={compPromoPercent}
                          onChange={(e) => setCompPromoPercent(e.target.value)}
                          placeholder="Скидка (%)"
                          className="font-mono-tabular h-9 rounded-lg px-3 text-xs font-semibold outline-none focus-visible:ring-2"
                          style={{
                            backgroundColor: 'var(--restavo-surface)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        />
                      )}
                      <input
                        type="text"
                        aria-label="Текст извинения для гостя"
                        value={compMessage}
                        onChange={(e) => setCompMessage(e.target.value)}
                        placeholder="Сообщение гостю в кабинет…"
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
                          disabled={compensating}
                          className="h-9 flex-1 cursor-pointer whitespace-nowrap rounded-lg px-3 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
                          style={{
                            backgroundColor: 'var(--restavo-accent)',
                            color: 'var(--restavo-accent-contrast)',
                          }}
                        >
                          {compensating ? 'Выдаём…' : 'Выдать'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setCompIncidentId(null)}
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
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
