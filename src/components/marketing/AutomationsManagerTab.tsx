import React, { useCallback, useEffect, useState } from 'react';
import { Drawer, Switch } from '@mantine/core';
import {
  AddCircleIcon,
  BoltCircleIcon,
  CheckCircleIcon,
  ClockCircleIcon,
  GiftIcon,
  HistoryIcon,
  PlayCircleIcon,
  RefreshCircleIcon,
  SendSquareIcon,
  TrashBinTrashIcon,
} from '../icons/SolarIcons';
import { ThemedSelect } from '../ui/ThemedSelect';
import { apiV1 } from '../../api/client';
import type {
  AutomationConditionRule,
  AutomationDryRunResult,
  AutomationRunRecord,
  AutomationStatus,
  AutomationStepNode,
  AutomationTriggerEvent,
  MarketingAutomationRecord,
  MarketingCampaignChannel,
} from '../../types/domain';

interface AutomationsManagerTabProps {
  notifySuccess: (title: string, description?: string) => void;
  notifyInfo: (title: string, description?: string) => void;
}

const TRIGGER_LABELS: Record<AutomationTriggerEvent, string> = {
  order_completed: 'Заказ доставлен / завершён',
  abandoned_cart: 'Брошенная корзина / неактивный чекаут',
  segment_changed: 'Смена RFM-сегмента (cooling / sleeping)',
  birthday_upcoming: 'Скоро день рождения гостя',
  bonus_expiring: 'Скоро сгорят бонусы (FIFO-партии)',
};

const CHANNEL_OPTIONS: { value: MarketingCampaignChannel; label: string }[] = [
  { value: 'cabinet_inbox', label: 'Кабинет гостя (Inbox)' },
  { value: 'telegram_bot', label: 'Telegram-бот' },
  { value: 'telegram_mini_app', label: 'Telegram Mini App' },
  { value: 'sms_ru', label: 'SMS.ru' },
  { value: 'email_smtp', label: 'Email (SMTP)' },
  { value: 'web_push', label: 'Web Push (VAPID)' },
];

const RUN_STATUS_META: Record<AutomationRunRecord['status'], { label: string; color: string }> = {
  scheduled: { label: 'Запланирован', color: '#2563EB' },
  sent: { label: 'Выполнен', color: '#059669' },
  skipped: { label: 'Пропущен', color: '#D97706' },
  stopped_goal: { label: 'Цель достигнута', color: '#4F46E5' },
  failed: { label: 'Ошибка', color: '#DC2626' },
  dry_run: { label: 'Тест (Dry-Run)', color: 'var(--restavo-muted)' },
};

function makeStepId() {
  return `step_${Math.random().toString(36).slice(2, 8)}`;
}

export function AutomationsManagerTab({
  notifySuccess,
  notifyInfo,
}: AutomationsManagerTabProps) {
  const [automations, setAutomations] = useState<MarketingAutomationRecord[]>([]);
  const [runs, setRuns] = useState<AutomationRunRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [runBusy, setRunBusy] = useState(false);

  // Builder state
  const [name, setName] = useState('Возврат гостей после паузы');
  const [description, setDescription] = useState('Отправляет персональное сообщение и бонусы при остывании гостя');
  const [triggerEvent, setTriggerEvent] = useState<AutomationTriggerEvent>('segment_changed');
  const [stopOnGoal, setStopOnGoal] = useState<'order_created' | 'none'>('order_created');
  const [conditions, setConditions] = useState<AutomationConditionRule[]>([]);
  const [steps, setSteps] = useState<AutomationStepNode[]>([
    {
      id: makeStepId(),
      type: 'send_message',
      label: 'Приветственное сообщение',
      channel: 'cabinet_inbox',
      fallbackChannel: 'telegram_bot',
      subject: 'Мы скучали по вам!',
      messageTemplate: 'Оформите заказ сегодня — для вас действует персональное предложение.',
      promoCode: '',
    },
  ]);
  const [saving, setSaving] = useState(false);

  // Dry-Run Drawer & safe delete confirm
  const [dryRunResult, setDryRunResult] = useState<AutomationDryRunResult | null>(null);
  const [dryRunName, setDryRunName] = useState<string>('');
  const [dryRunBusyId, setDryRunBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [autoRes, runsRes] = await Promise.all([
        apiV1.listMarketingAutomations(),
        apiV1.listAutomationRuns({ limit: 80 }),
      ]);
      setAutomations(autoRes.automations);
      setRuns(runsRes.runs);
    } catch (err) {
      notifyInfo('Не удалось загрузить автоматизации', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [notifyInfo]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const addStep = (type: AutomationStepNode['type']) => {
    const newStep: AutomationStepNode =
      type === 'delay'
        ? { id: makeStepId(), type: 'delay', label: 'Пауза 24 часа', delayMinutes: 1440 }
        : type === 'grant_bonus'
          ? { id: makeStepId(), type: 'grant_bonus', label: 'Начислить сгораемые бонусы', bonusAmount: 200, bonusDays: 7 }
          : type === 'branch_condition'
            ? {
                id: makeStepId(),
                type: 'branch_condition',
                label: 'Проверка условия',
                condition: { field: 'orders_count', operator: 'gte', value: 1 },
              }
            : {
                id: makeStepId(),
                type: 'send_message',
                label: 'Отправить сообщение',
                channel: 'cabinet_inbox',
                subject: 'Персональное предложение',
                messageTemplate: 'Ждём ваш заказ!',
              };
    setSteps((prev) => [...prev, newStep]);
  };

  const updateStep = (id: string, patch: Partial<AutomationStepNode>) => {
    setSteps((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const removeStep = (id: string) => {
    setSteps((prev) => (prev.length > 1 ? prev.filter((s) => s.id !== id) : prev));
  };

  const handleCreate = async () => {
    if (!name.trim() || steps.length === 0) {
      notifyInfo('Заполните цепочку', 'Укажите название и хотя бы один шаг.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiV1.createMarketingAutomation({
        name: name.trim(),
        description: description.trim(),
        status: 'active',
        triggerEvent,
        conditions,
        steps,
        stopOnGoal,
        priority: 50,
      });
      setAutomations((prev) => [res.automation, ...prev]);
      notifySuccess('Автоматизация создана', res.automation.name);
    } catch (err) {
      notifyInfo('Не удалось создать автоматизацию', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (item: MarketingAutomationRecord) => {
    const nextStatus: AutomationStatus = item.status === 'active' ? 'paused' : 'active';
    try {
      const res = await apiV1.updateMarketingAutomation(item.id, { status: nextStatus });
      setAutomations((prev) => prev.map((a) => (a.id === item.id ? res.automation : a)));
      notifySuccess(
        nextStatus === 'active' ? 'Сценарий активирован' : 'Сценарий на паузе',
        item.name,
      );
    } catch (err) {
      notifyInfo('Не удалось изменить статус', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDelete = async (item: MarketingAutomationRecord) => {
    if (confirmDeleteId !== item.id) {
      setConfirmDeleteId(item.id);
      return;
    }
    setConfirmDeleteId(null);
    try {
      await apiV1.deleteMarketingAutomation(item.id);
      setAutomations((prev) => prev.filter((a) => a.id !== item.id));
      notifyInfo('Сценарий удалён', item.name);
    } catch (err) {
      notifyInfo('Не удалось удалить сценарий', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDryRun = async (item: MarketingAutomationRecord) => {
    setDryRunBusyId(item.id);
    try {
      const res = await apiV1.dryRunMarketingAutomation(item.id);
      setDryRunName(item.name);
      setDryRunResult(res.preview);
    } catch (err) {
      notifyInfo('Ошибка тестового прогона', err instanceof Error ? err.message : undefined);
    } finally {
      setDryRunBusyId(null);
    }
  };

  const handleRunSweepNow = async (automationId?: string) => {
    setRunBusy(true);
    try {
      const res = await apiV1.runMarketingAutomationsNow({ automationId });
      const s = res.summary;
      notifySuccess(
        'Прогон автоматизаций завершён',
        `Сценариев: ${s.evaluatedAutomations}, выполнено шагов: ${s.executedSteps}, дублей пропущено: ${s.skippedDuplicates}, остановлено по цели: ${s.stoppedByGoal}`,
      );
      await loadData();
    } catch (err) {
      notifyInfo('Ошибка выполнения автоматизаций', err instanceof Error ? err.message : undefined);
    } finally {
      setRunBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Visual Trigger Chain Builder */}
        <div className="restavo-surface space-y-4 p-5 lg:col-span-5">
          <div className="flex items-center gap-2">
            <BoltCircleIcon size={18} style={{ color: 'var(--restavo-accent)' }} />
            <div>
              <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Конструктор триггерной цепочки
              </h3>
              <p className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Идемпотентный запуск по событиям, задержка, бонусы, отправка и стоп при оформлении заказа.
              </p>
            </div>
          </div>

          <div className="space-y-2.5">
            <div>
              <label htmlFor="auto-name" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Название сценария
              </label>
              <input
                id="auto-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            <div>
              <label htmlFor="auto-desc" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Описание
              </label>
              <input
                id="auto-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Триггерное событие
                </label>
                <ThemedSelect
                  size="xs"
                  value={triggerEvent}
                  onChange={(v) => v && setTriggerEvent(v as AutomationTriggerEvent)}
                  data={Object.entries(TRIGGER_LABELS).map(([value, label]) => ({ value, label }))}
                  allowDeselect={false}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Остановка по цели
                </label>
                <ThemedSelect
                  size="xs"
                  value={stopOnGoal}
                  onChange={(v) => v && setStopOnGoal(v as 'order_created' | 'none')}
                  data={[
                    { value: 'order_created', label: 'Стоп, если гость оформил заказ' },
                    { value: 'none', label: 'Выполнять все шаги' },
                  ]}
                  allowDeselect={false}
                />
              </div>
            </div>
          </div>

          {/* Entry Conditions */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Условия входа ({conditions.length})
              </span>
              <button
                type="button"
                onClick={() =>
                  setConditions((prev) => [
                    ...prev,
                    { field: 'orders_count', operator: 'gte', value: 1 },
                  ])
                }
                className="inline-flex items-center gap-1 text-[11px] font-semibold"
                style={{ color: 'var(--restavo-accent)' }}
              >
                <AddCircleIcon size={13} />
                <span>Добавить условие</span>
              </button>
            </div>
            {conditions.map((cond, idx) => (
              <div key={idx} className="restavo-section-bg grid grid-cols-12 items-center gap-1.5 p-2">
                <div className="col-span-5">
                  <ThemedSelect
                    size="xs"
                    value={cond.field}
                    onChange={(v) =>
                      v &&
                      setConditions((prev) =>
                        prev.map((c, i) =>
                          i === idx ? { ...c, field: v as AutomationConditionRule['field'] } : c,
                        ),
                      )
                    }
                    data={[
                      { value: 'segment', label: 'RFM-сегмент' },
                      { value: 'orders_count', label: 'Заказов' },
                      { value: 'total_spent', label: 'LTV (₽)' },
                      { value: 'bonus_balance', label: 'Бонусов' },
                      { value: 'days_since_last_order', label: 'Дней без заказа' },
                    ]}
                    allowDeselect={false}
                  />
                </div>
                <div className="col-span-3">
                  <ThemedSelect
                    size="xs"
                    value={cond.operator}
                    onChange={(v) =>
                      v &&
                      setConditions((prev) =>
                        prev.map((c, i) =>
                          i === idx
                            ? { ...c, operator: v as AutomationConditionRule['operator'] }
                            : c,
                        ),
                      )
                    }
                    data={[
                      { value: 'eq', label: '=' },
                      { value: 'neq', label: '≠' },
                      { value: 'gte', label: '≥' },
                      { value: 'lte', label: '≤' },
                    ]}
                    allowDeselect={false}
                  />
                </div>
                <input
                  type="text"
                  value={String(cond.value)}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const parsed = cond.field === 'segment' ? raw : Number(raw) || 0;
                    setConditions((prev) =>
                      prev.map((c, i) => (i === idx ? { ...c, value: parsed } : c)),
                    );
                  }}
                  aria-label="Значение условия"
                  className="col-span-3 font-mono-tabular h-[30px] rounded-lg px-2 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
                <button
                  type="button"
                  onClick={() => setConditions((prev) => prev.filter((_, i) => i !== idx))}
                  aria-label="Удалить условие"
                  className="col-span-1 flex items-center justify-center text-red-600"
                >
                  <TrashBinTrashIcon size={13} />
                </button>
              </div>
            ))}
          </div>

          {/* Ordered Steps */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Шаги цепочки ({steps.length})
              </span>
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => addStep('send_message')}
                  className="rounded-lg px-2 py-1 text-[11px] font-semibold"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  + Сообщение
                </button>
                <button
                  type="button"
                  onClick={() => addStep('delay')}
                  className="rounded-lg px-2 py-1 text-[11px] font-semibold"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  + Пауза
                </button>
                <button
                  type="button"
                  onClick={() => addStep('grant_bonus')}
                  className="cursor-pointer rounded-lg px-2 py-1 text-[11px] font-semibold whitespace-nowrap transition-opacity hover:opacity-85"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  + Бонусы
                </button>
                <button
                  type="button"
                  onClick={() => addStep('branch_condition')}
                  className="cursor-pointer rounded-lg px-2 py-1 text-[11px] font-semibold whitespace-nowrap transition-opacity hover:opacity-85"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  + Ветка
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {steps.map((step, index) => (
                <div
                  key={step.id}
                  className="restavo-section-bg space-y-2 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      <span
                        className="font-mono-tabular inline-flex h-5 w-5 items-center justify-center rounded-md text-[10.5px]"
                        style={{
                          backgroundColor: 'var(--restavo-accent-soft)',
                          color: 'var(--restavo-accent)',
                        }}
                      >
                        {index + 1}
                      </span>
                      {step.type === 'delay' && <ClockCircleIcon size={14} />}
                      {step.type === 'send_message' && <SendSquareIcon size={14} />}
                      {step.type === 'grant_bonus' && <GiftIcon size={14} />}
                      <input
                        type="text"
                        value={step.label}
                        onChange={(e) => updateStep(step.id, { label: e.target.value })}
                        aria-label="Название шага"
                        className="bg-transparent text-xs font-semibold outline-none"
                        style={{ color: 'var(--restavo-heading)' }}
                      />
                    </div>
                    {steps.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeStep(step.id)}
                        aria-label="Удалить шаг"
                        className="text-red-600"
                      >
                        <TrashBinTrashIcon size={13} />
                      </button>
                    )}
                  </div>

                  {step.type === 'delay' && (
                    <div className="flex items-center gap-2 text-xs">
                      <span style={{ color: 'var(--restavo-muted)' }}>Задержка (минут):</span>
                      <input
                        type="number"
                        min={5}
                        max={43200}
                        value={step.delayMinutes ?? 60}
                        onChange={(e) =>
                          updateStep(step.id, {
                            delayMinutes: Math.max(5, Number(e.target.value) || 60),
                          })
                        }
                        className="font-mono-tabular h-8 w-24 rounded-lg px-2 text-xs outline-none"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      />
                    </div>
                  )}

                  {step.type === 'grant_bonus' && (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="mb-1 block text-[10.5px]" style={{ color: 'var(--restavo-muted)' }}>
                          Начислить бонусов (Б)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={50000}
                          value={step.bonusAmount ?? 200}
                          onChange={(e) =>
                            updateStep(step.id, {
                              bonusAmount: Math.max(1, Number(e.target.value) || 100),
                            })
                          }
                          className="font-mono-tabular h-8 w-full rounded-lg px-2 text-xs outline-none"
                          style={{
                            backgroundColor: 'var(--restavo-surface)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[10.5px]" style={{ color: 'var(--restavo-muted)' }}>
                          Срок действия (дн.)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={365}
                          value={step.bonusDays ?? 7}
                          onChange={(e) =>
                            updateStep(step.id, {
                              bonusDays: Math.max(1, Number(e.target.value) || 7),
                            })
                          }
                          className="font-mono-tabular h-8 w-full rounded-lg px-2 text-xs outline-none"
                          style={{
                            backgroundColor: 'var(--restavo-surface)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {step.type === 'send_message' && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <ThemedSelect
                          size="xs"
                          value={step.channel ?? 'cabinet_inbox'}
                          onChange={(v) =>
                            v && updateStep(step.id, { channel: v as MarketingCampaignChannel })
                          }
                          data={CHANNEL_OPTIONS}
                          allowDeselect={false}
                        />
                        <input
                          type="text"
                          value={step.promoCode ?? ''}
                          onChange={(e) =>
                            updateStep(step.id, { promoCode: e.target.value.toUpperCase() })
                          }
                          placeholder="Промокод (необяз.)"
                          className="font-mono-tabular h-[34px] rounded-lg px-2 text-xs uppercase outline-none"
                          style={{
                            backgroundColor: 'var(--restavo-surface)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        />
                      </div>
                      <textarea
                        rows={2}
                        value={step.messageTemplate ?? ''}
                        onChange={(e) => updateStep(step.id, { messageTemplate: e.target.value })}
                        placeholder="Текст сообщения для гостя"
                        className="w-full rounded-lg p-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-[var(--restavo-accent)]/35"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      />
                    </div>
                  )}

                  {step.type === 'branch_condition' && (
                    <div className="grid grid-cols-12 items-center gap-1.5">
                      <div className="col-span-5">
                        <ThemedSelect
                          size="xs"
                          value={step.condition?.field ?? 'orders_count'}
                          onChange={(v) =>
                            v &&
                            updateStep(step.id, {
                              condition: {
                                field: v as AutomationConditionRule['field'],
                                operator: step.condition?.operator ?? 'gte',
                                value: step.condition?.value ?? 1,
                              },
                            })
                          }
                          data={[
                            { value: 'segment', label: 'RFM-сегмент' },
                            { value: 'orders_count', label: 'Заказов' },
                            { value: 'total_spent', label: 'LTV (₽)' },
                            { value: 'bonus_balance', label: 'Бонусов' },
                            { value: 'days_since_last_order', label: 'Дней без заказа' },
                          ]}
                          allowDeselect={false}
                        />
                      </div>
                      <div className="col-span-3">
                        <ThemedSelect
                          size="xs"
                          value={step.condition?.operator ?? 'gte'}
                          onChange={(v) =>
                            v &&
                            updateStep(step.id, {
                              condition: {
                                field: step.condition?.field ?? 'orders_count',
                                operator: v as AutomationConditionRule['operator'],
                                value: step.condition?.value ?? 1,
                              },
                            })
                          }
                          data={[
                            { value: 'eq', label: '=' },
                            { value: 'neq', label: '≠' },
                            { value: 'gte', label: '≥' },
                            { value: 'lte', label: '≤' },
                          ]}
                          allowDeselect={false}
                        />
                      </div>
                      <input
                        type="text"
                        value={String(step.condition?.value ?? 1)}
                        onChange={(e) => {
                          const raw = e.target.value;
                          const field = step.condition?.field ?? 'orders_count';
                          updateStep(step.id, {
                            condition: {
                              field,
                              operator: step.condition?.operator ?? 'gte',
                              value: field === 'segment' ? raw : Number(raw) || 0,
                            },
                          });
                        }}
                        aria-label="Значение ветки"
                        className="col-span-4 font-mono-tabular h-[30px] rounded-lg px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-[var(--restavo-accent)]/35"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <button
            type="button"
            disabled={saving || !name.trim()}
            onClick={() => void handleCreate()}
            className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl text-xs font-semibold disabled:opacity-50"
            style={{
              backgroundColor: 'var(--restavo-accent)',
              color: 'var(--restavo-accent-contrast)',
            }}
          >
            <AddCircleIcon size={15} />
            <span>{saving ? 'Сохраняем…' : 'Опубликовать автоматизацию'}</span>
          </button>
        </div>

        {/* Right: Active Automations List + Execution Runs Log */}
        <div className="space-y-5 lg:col-span-7">
          <div className="restavo-surface space-y-3.5 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Автоматические триггерные сценарии ({automations.length})
                </h3>
                <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Фоновый воркер marketing.run_automations выполняет активные сценарии каждые 15 минут.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={runBusy}
                  onClick={() => void handleRunSweepNow()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--restavo-accent)',
                    color: 'var(--restavo-accent-contrast)',
                  }}
                >
                  <PlayCircleIcon size={14} />
                  <span>{runBusy ? 'Выполняем…' : 'Запустить сейчас'}</span>
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void loadData()}
                  aria-label="Обновить автоматизации"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  <RefreshCircleIcon size={14} />
                </button>
              </div>
            </div>

            {automations.length === 0 ? (
              <div className="restavo-section-bg p-6 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Автоматизаций пока нет. Создайте первую триггерную цепочку в конструкторе слева.
              </div>
            ) : (
              <div className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                {automations.map((auto) => (
                  <div key={auto.id} className="space-y-2 py-3.5 first:pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <span className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                            {auto.name}
                          </span>
                          <span className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                            · {TRIGGER_LABELS[auto.triggerEvent]}
                          </span>
                        </div>
                        {auto.description && (
                          <p className="mt-0.5 text-xs" style={{ color: 'var(--restavo-muted)' }}>
                            {auto.description}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={dryRunBusyId === auto.id}
                          onClick={() => void handleDryRun(auto)}
                          className="cursor-pointer h-7 rounded-lg px-2.5 text-[11px] font-semibold whitespace-nowrap transition-opacity hover:opacity-85 disabled:opacity-50"
                          style={{
                            backgroundColor: 'var(--restavo-section)',
                            border: '1px solid var(--restavo-border)',
                            color: 'var(--restavo-heading)',
                          }}
                        >
                          {dryRunBusyId === auto.id ? 'Тест…' : 'Dry-Run'}
                        </button>
                        {confirmDeleteId === auto.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleDelete(auto)}
                              className="cursor-pointer h-7 rounded-lg px-2 text-[11px] font-semibold text-white whitespace-nowrap"
                              style={{ backgroundColor: '#DC2626' }}
                            >
                              Удалить
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="cursor-pointer h-7 rounded-lg px-1.5 text-[11px] font-medium whitespace-nowrap"
                              style={{
                                backgroundColor: 'var(--restavo-section)',
                                border: '1px solid var(--restavo-border)',
                                color: 'var(--restavo-muted)',
                              }}
                            >
                              Нет
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleDelete(auto)}
                            aria-label={`Удалить ${auto.name}`}
                            className="cursor-pointer inline-flex h-7 w-7 items-center justify-center rounded-lg text-red-600 transition-opacity hover:opacity-80"
                            style={{
                              backgroundColor: 'var(--restavo-section)',
                              border: '1px solid var(--restavo-border)',
                            }}
                          >
                            <TrashBinTrashIcon size={13} />
                          </button>
                        )}
                        <Switch
                          size="sm"
                          color="indigo"
                          checked={auto.status === 'active'}
                          onChange={() => void handleToggleStatus(auto)}
                          aria-label={`Переключить автоматизацию ${auto.name}`}
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      <span>
                        Шагов: <strong className="font-mono-tabular" style={{ color: 'var(--restavo-heading)' }}>{auto.steps.length}</strong>
                      </span>
                      <span>
                        Выполнений: <strong className="font-mono-tabular" style={{ color: 'var(--restavo-heading)' }}>{auto.runsCount}</strong>
                      </span>
                      <span>
                        Стоп по цели:{' '}
                        <strong style={{ color: 'var(--restavo-text)' }}>
                          {auto.stopOnGoal === 'order_created' ? 'при заказе' : 'выкл.'}
                        </strong>
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Idempotent Execution Log */}
          <div className="restavo-surface space-y-3 p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HistoryIcon size={16} style={{ color: 'var(--restavo-accent)' }} />
                <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Журнал идемпотентных запусков
                </h3>
              </div>
              <span className="font-mono-tabular text-xs" style={{ color: 'var(--restavo-muted)' }}>
                {runs.length} зап.
              </span>
            </div>

            {runs.length === 0 ? (
              <div className="restavo-section-bg p-4 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Запусков автоматизаций пока не зафиксировано.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border" style={{ borderColor: 'var(--restavo-border)' }}>
                <table className="w-full text-left text-xs">
                  <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                    <tr className="border-b text-[11px]" style={{ borderColor: 'var(--restavo-border)' }}>
                      <th className="px-3 py-2 font-medium">Время</th>
                      <th className="px-3 py-2 font-medium">Сценарий / Гость</th>
                      <th className="px-3 py-2 font-medium">Статус</th>
                      <th className="px-3 py-2 font-medium">Детали</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                    {runs.slice(0, 30).map((run) => {
                      const st = RUN_STATUS_META[run.status] ?? RUN_STATUS_META.skipped;
                      return (
                        <tr key={run.id}>
                          <td className="font-mono-tabular whitespace-nowrap px-3 py-2 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            {run.createdAt}
                          </td>
                          <td className="px-3 py-2">
                            <div className="font-medium" style={{ color: 'var(--restavo-heading)' }}>
                              {run.automationName ?? run.automationId}
                            </div>
                            <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                              {run.customerName ?? run.customerId} · шаг #{run.stepIndex + 1}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-semibold" style={{ color: st.color }}>
                            {st.label}
                          </td>
                          <td className="px-3 py-2 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            {run.errorMessage || (run.channel ? `Канал: ${run.channel}` : 'OK')}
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
      </div>

      {/* Dry-Run Preview Drawer */}
      <Drawer
        opened={Boolean(dryRunResult)}
        onClose={() => setDryRunResult(null)}
        position="right"
        size="lg"
        title={`Тестовый прогон (Dry-Run): ${dryRunName}`}
      >
        {dryRunResult && (
          <div className="space-y-4 py-2 text-xs">
            <div className="grid grid-cols-3 gap-2">
              <div className="restavo-section-bg p-3">
                <div style={{ color: 'var(--restavo-muted)' }}>Подошли по триггеру</div>
                <div className="font-mono-tabular mt-1 text-base font-bold" style={{ color: 'var(--restavo-heading)' }}>
                  {dryRunResult.matchedCustomers}
                </div>
              </div>
              <div className="restavo-section-bg p-3">
                <div style={{ color: 'var(--restavo-muted)' }}>Готовы к выполнению</div>
                <div className="font-mono-tabular mt-1 text-base font-bold text-emerald-600">
                  {dryRunResult.eligibleCustomers}
                </div>
              </div>
              <div className="restavo-section-bg p-3">
                <div style={{ color: 'var(--restavo-muted)' }}>Будут пропущены</div>
                <div className="font-mono-tabular mt-1 text-base font-bold text-amber-600">
                  {dryRunResult.skippedCustomers}
                </div>
              </div>
            </div>

            {dryRunResult.stepsPreview.length === 0 ? (
              <div className="restavo-section-bg p-4 text-center" style={{ color: 'var(--restavo-muted)' }}>
                Нет подходящих гостей на текущий момент.
              </div>
            ) : (
              <div className="space-y-2">
                {dryRunResult.stepsPreview.map((item, idx) => (
                  <div
                    key={`${item.customerId}-${item.stepId}-${idx}`}
                    className="restavo-section-bg flex items-center justify-between gap-2 p-2.5"
                  >
                    <div className="min-w-0">
                      <div className="font-medium" style={{ color: 'var(--restavo-heading)' }}>
                        {item.customerName} — {item.stepLabel}
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        {item.action}
                        {item.reason ? ` · ${item.reason}` : ''}
                      </div>
                    </div>
                    <span
                      className="inline-flex shrink-0 items-center gap-1 font-semibold"
                      style={{ color: item.wouldExecute ? '#059669' : '#D97706' }}
                    >
                      {item.wouldExecute && <CheckCircleIcon size={13} />}
                      <span>{item.wouldExecute ? 'Выполнится' : 'Пропуск'}</span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
}
