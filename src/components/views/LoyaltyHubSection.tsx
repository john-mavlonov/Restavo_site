import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Switch } from '@mantine/core';
import { apiV1 } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import type {
  BonusCashbackRuleOverride,
  BonusExpirationMode,
  BonusLedgerEntryRecord,
  BonusLedgerEntryType,
  BonusProgramConfig,
  BonusReconciliationReport,
  BonusReversalPolicy,
  BonusTier,
  BonusMassAdjustPreviewItem,
  LoyaltyTierSimulationResult,
  OrderSourceChannel,
  RfmSegment,
} from '../../types/domain';
import { TrashBinTrashIcon } from '../icons/SolarIcons';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';
import { ThemedSelect } from '../ui/ThemedSelect';
import { ReferralProgramAdminCard } from '../marketing/ReferralProgramAdminCard';

const LEDGER_TYPE_LABELS: Record<BonusLedgerEntryType, { label: string; color: string }> = {
  earn: { label: 'Начисление', color: '#059669' },
  hold: { label: 'Резерв', color: '#D97706' },
  capture: { label: 'Списание резерва', color: '#DC2626' },
  release: { label: 'Снятие резерва', color: '#2563EB' },
  spend: { label: 'Списание', color: '#DC2626' },
  refund_restore: { label: 'Возврат бонусов', color: '#059669' },
  cashback_reversal: { label: 'Сторно кэшбэка', color: '#EA580C' },
  expire: { label: 'Сгорание', color: '#6B7280' },
  manual_adjust: { label: 'Корректировка', color: '#4F46E5' },
  migration_opening: { label: 'Входящий остаток', color: '#0284C7' },
};

const SEGMENT_OPTIONS: { value: RfmSegment | 'all'; label: string }[] = [
  { value: 'all', label: 'Все гости' },
  { value: 'vip', label: 'VIP' },
  { value: 'loyal', label: 'Постоянные' },
  { value: 'active', label: 'Активные' },
  { value: 'new', label: 'Новые' },
  { value: 'cooling', label: 'Остывающие' },
  { value: 'sleeping', label: 'Спящие' },
  { value: 'lost', label: 'Потерянные' },
  { value: 'birthday_week', label: 'Именинники недели' },
];

const CHANNEL_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'Любой канал' },
  { value: 'web', label: 'Сайт (Web)' },
  { value: 'pwa', label: 'PWA' },
  { value: 'telegram_mini_app', label: 'Telegram Mini App' },
  { value: 'phone_manual', label: 'Оператор / Телефон' },
];

export function LoyaltyHubSection() {
  const {
    bonusProgram,
    setBonusProgram,
    branches,
    categories,
    refreshAdminWorkspace,
    notifySuccess,
    notifyInfo,
  } = usePlatform();

  const [subTab, setSubTab] = usePersistedTab<'rules' | 'ledger' | 'mass' | 'referrals'>({
    storageKey: 'loyalty_sub_tab',
    queryParam: 'sub',
    defaultValue: 'rules',
    allowedValues: ['rules', 'ledger', 'mass', 'referrals'],
  });
  const [draft, setDraft] = useState<BonusProgramConfig>(bonusProgram);
  const [savingProgram, setSavingProgram] = useState(false);
  const isLoyaltyDirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(bonusProgram), [draft, bonusProgram]);
  useUnsavedChanges('loyalty_program_draft', isLoyaltyDirty, 'Настройки программы лояльности');

  // Simulator state (ARC-127)
  const [simPaidSpent, setSimPaidSpent] = useState(18500);
  const [simPaidOrders, setSimPaidOrders] = useState(6);
  const [simOrderTotal, setSimOrderTotal] = useState(2400);
  const [simBranchId, setSimBranchId] = useState('');
  const [simChannel, setSimChannel] = useState('');
  const [simSegment, setSimSegment] = useState('');
  const [simBusy, setSimBusy] = useState(false);
  const [simResult, setSimResult] = useState<LoyaltyTierSimulationResult | null>(null);

  // Ledger & Reconciliation state (ARC-128, ARC-129, ARC-130)
  const [ledgerEntries, setLedgerEntries] = useState<BonusLedgerEntryRecord[]>([]);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerTypeFilter, setLedgerTypeFilter] = useState<BonusLedgerEntryType | ''>('');
  const [reconcileReport, setReconcileReport] = useState<BonusReconciliationReport | null>(null);
  const [reconcileLoading, setReconcileLoading] = useState(false);
  const [expireRunning, setExpireRunning] = useState(false);

  // Mass Adjust state (ARC-130)
  const [massSegment, setMassSegment] = useState<RfmSegment | 'all'>('cooling');
  const [massDelta, setMassDelta] = useState(150);
  const [massReason, setMassReason] = useState('Сезонная акция возврата гостей');
  const [massExpDays, setMassExpDays] = useState<string>('30');
  const [massPreview, setMassPreview] = useState<{
    affectedCount: number;
    totalNetDelta: number;
    items: BonusMassAdjustPreviewItem[];
  } | null>(null);
  const [massBusy, setMassBusy] = useState(false);

  const loadProgram = useCallback(async () => {
    try {
      const res = await apiV1.getLoyaltyProgram();
      setDraft(res.program);
      setBonusProgram(res.program);
    } catch {
      setDraft(bonusProgram);
    }
  }, [bonusProgram, setBonusProgram]);

  useEffect(() => {
    void loadProgram();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadLedger = useCallback(async () => {
    setLedgerLoading(true);
    try {
      const res = await apiV1.getLoyaltyLedger({
        entryType: ledgerTypeFilter || undefined,
        limit: 100,
      });
      setLedgerEntries(res.entries);
    } catch (err) {
      notifyInfo('Не удалось загрузить журнал Ledger', err instanceof Error ? err.message : undefined);
    } finally {
      setLedgerLoading(false);
    }
  }, [ledgerTypeFilter, notifyInfo]);

  const runReconcile = useCallback(async () => {
    setReconcileLoading(true);
    try {
      const res = await apiV1.reconcileLoyaltyLedger();
      setReconcileReport(res.report);
    } catch (err) {
      notifyInfo('Не удалось выполнить сверку', err instanceof Error ? err.message : undefined);
    } finally {
      setReconcileLoading(false);
    }
  }, [notifyInfo]);

  useEffect(() => {
    if (subTab === 'ledger') {
      void loadLedger();
      void runReconcile();
    }
  }, [subTab, loadLedger, runReconcile]);

  const handleSaveProgram = async () => {
    setSavingProgram(true);
    try {
      const res = await apiV1.saveLoyaltyProgram(draft);
      setDraft(res.program);
      setBonusProgram(res.program);
      notifySuccess(
        'Правила лояльности сохранены',
        `Уровней: ${res.program.tiers.length}, сгорание: ${
          res.program.expirationMode === 'never' ? 'отключено' : `${res.program.expirationDays} дн.`
        }`,
      );
    } catch (err) {
      notifyInfo('Ошибка сохранения правил', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingProgram(false);
    }
  };

  const handleSimulate = async () => {
    setSimBusy(true);
    try {
      const res = await apiV1.simulateLoyaltyTier({
        paidSpentTotal: Math.max(0, Number(simPaidSpent) || 0),
        paidOrdersCount: Math.max(0, Math.round(Number(simPaidOrders) || 0)),
        sampleOrderTotal: Math.max(0, Number(simOrderTotal) || 0),
        branchId: simBranchId || undefined,
        channel: (simChannel || undefined) as OrderSourceChannel | undefined,
        segment: (simSegment || undefined) as RfmSegment | undefined,
      });
      setSimResult(res.simulation);
    } catch (err) {
      notifyInfo('Ошибка симуляции', err instanceof Error ? err.message : undefined);
    } finally {
      setSimBusy(false);
    }
  };

  const handleRunExpireNow = async () => {
    setExpireRunning(true);
    try {
      const res = await apiV1.runBonusExpirationNow();
      notifySuccess(
        'Проверка сгорания выполнена',
        `Сгорело ${res.result.expiredPointsTotal} Б (${res.result.expiredLotsCount} партий), защищено в резервах: ${res.result.protectedHeldPoints} Б`,
      );
      await Promise.all([loadLedger(), runReconcile()]);
    } catch (err) {
      notifyInfo('Ошибка сгорания бонусов', err instanceof Error ? err.message : undefined);
    } finally {
      setExpireRunning(false);
    }
  };

  const handlePreviewMass = async () => {
    if (!massReason.trim() || !massDelta) return;
    setMassBusy(true);
    try {
      const expNum = massExpDays.trim() === '' ? null : Math.max(0, Math.round(Number(massExpDays)));
      const res = await apiV1.previewMassBonusAdjust({
        segment: massSegment,
        delta: Math.round(massDelta),
        reason: massReason.trim(),
        expirationDays: expNum,
      });
      setMassPreview(res.preview);
    } catch (err) {
      notifyInfo('Ошибка предпросмотра', err instanceof Error ? err.message : undefined);
    } finally {
      setMassBusy(false);
    }
  };

  const handleExecuteMass = async () => {
    if (!massReason.trim() || !massDelta) return;
    setMassBusy(true);
    try {
      const expNum = massExpDays.trim() === '' ? null : Math.max(0, Math.round(Number(massExpDays)));
      const res = await apiV1.executeMassBonusAdjust({
        segment: massSegment,
        delta: Math.round(massDelta),
        reason: massReason.trim(),
        expirationDays: expNum,
      });
      notifySuccess(
        `Массовая операция ${res.result.batchId} выполнена`,
        `Обновлено гостей: ${res.result.appliedCount}, итог: ${res.result.totalDelta >= 0 ? '+' : ''}${res.result.totalDelta} Б`,
      );
      setMassPreview(null);
      await refreshAdminWorkspace();
    } catch (err) {
      notifyInfo('Не удалось выполнить массовую корректировку', err instanceof Error ? err.message : undefined);
    } finally {
      setMassBusy(false);
    }
  };

  const updateTier = (idx: number, patch: Partial<BonusTier>) => {
    setDraft((prev) => ({
      ...prev,
      tiers: prev.tiers.map((t, i) => (i === idx ? { ...t, ...patch } : t)),
    }));
  };

  const addTier = () => {
    const nextIdx = draft.tiers.length + 1;
    setDraft((prev) => ({
      ...prev,
      tiers: [
        ...prev.tiers,
        {
          id: `tier-${Date.now()}`,
          name: `Уровень ${nextIdx}`,
          minSpentTotal: (prev.tiers[prev.tiers.length - 1]?.minSpentTotal ?? 0) + 10000,
          minPaidOrders: 0,
          cashbackPercent: Math.min(20, (prev.tiers[prev.tiers.length - 1]?.cashbackPercent ?? 5) + 2),
          allowDowngrade: false,
        },
      ],
    }));
  };

  const removeTier = (idx: number) => {
    if (draft.tiers.length <= 1) return;
    setDraft((prev) => ({
      ...prev,
      tiers: prev.tiers.filter((_, i) => i !== idx),
    }));
  };

  const addOverride = () => {
    const item: BonusCashbackRuleOverride = {
      id: `ovr-${Date.now()}`,
      label: 'Повышенный кэшбэк',
      cashbackBonusPercent: 3,
      enabled: true,
    };
    setDraft((prev) => ({
      ...prev,
      cashbackOverrides: [...(prev.cashbackOverrides ?? []), item],
    }));
  };

  const updateOverride = (idx: number, patch: Partial<BonusCashbackRuleOverride>) => {
    setDraft((prev) => ({
      ...prev,
      cashbackOverrides: (prev.cashbackOverrides ?? []).map((o, i) => (i === idx ? { ...o, ...patch } : o)),
    }));
  };

  const removeOverride = (idx: number) => {
    setDraft((prev) => ({
      ...prev,
      cashbackOverrides: (prev.cashbackOverrides ?? []).filter((_, i) => i !== idx),
    }));
  };

  const toggleExcludedCategory = (catId: string) => {
    setDraft((prev) => {
      const current = prev.excludedCategoryIds ?? [];
      const exists = current.includes(catId);
      return {
        ...prev,
        excludedCategoryIds: exists ? current.filter((c) => c !== catId) : [...current, catId],
      };
    });
  };

  return (
    <div className="space-y-4">
      {/* Sub-navigation */}
      <div
        className="inline-flex flex-wrap gap-1 rounded-xl p-1"
        style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
      >
        {(
          [
            { id: 'rules', label: 'Правила, уровни и симулятор' },
            { id: 'ledger', label: 'Журнал Ledger, партии и сверка' },
            { id: 'mass', label: 'Массовые операции' },
            { id: 'referrals', label: 'Реферальная программа' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id)}
            className="cursor-pointer whitespace-nowrap shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2"
            style={{
              backgroundColor: subTab === tab.id ? 'var(--restavo-surface)' : 'transparent',
              color: subTab === tab.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* SUBTAB 1: RULES, TIERS & SIMULATOR */}
      {subTab === 'rules' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left: Program Rules + Tiers + Overrides */}
          <div className="space-y-5 lg:col-span-8">
            <div className="restavo-surface space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Правила бонусной программы и защиты баланса
                  </h3>
                  <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Уровни рассчитываются только по подтверждённым оплаченным заказам. При чекауте бонусы резервируются с блокировкой (hold → capture / release).
                  </p>
                </div>
                <Switch
                  color="indigo"
                  checked={draft.enabled}
                  onChange={() => setDraft((prev) => ({ ...prev, enabled: !prev.enabled }))}
                  aria-label="Включить бонусную программу"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Макс. оплата баллами (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={draft.maxPayPercent}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, maxPayPercent: Math.min(100, Math.max(0, Number(e.target.value))) }))
                    }
                    className="font-mono-tabular h-9 w-full rounded-xl px-3 text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Приветственные баллы
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={draft.welcomePoints}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, welcomePoints: Math.max(0, Number(e.target.value)) }))
                    }
                    className="font-mono-tabular h-9 w-full rounded-xl px-3 text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Бонус ко Дню рождения
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={draft.birthdayPoints}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, birthdayPoints: Math.max(0, Number(e.target.value)) }))
                    }
                    className="font-mono-tabular h-9 w-full rounded-xl px-3 text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Режим сгорания партий
                  </label>
                  <ThemedSelect
                    size="xs"
                    value={draft.expirationMode ?? 'fixed_days'}
                    onChange={(val) =>
                      val && setDraft((prev) => ({ ...prev, expirationMode: val as BonusExpirationMode }))
                    }
                    data={[
                      { value: 'fixed_days', label: 'Фикс. срок с даты начисления' },
                      { value: 'inactivity', label: 'При неактивности гостя' },
                      { value: 'never', label: 'Бонусы не сгорают' },
                    ]}
                    allowDeselect={false}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Срок действия (дней)
                  </label>
                  <input
                    type="number"
                    min={0}
                    disabled={draft.expirationMode === 'never'}
                    value={draft.expirationDays}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, expirationDays: Math.max(0, Number(e.target.value)) }))
                    }
                    className="font-mono-tabular h-9 w-full rounded-xl px-3 text-sm outline-none disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Напоминание о сгорании (за дн.)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={draft.notifyBeforeExpirationDays}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        notifyBeforeExpirationDays: Math.max(0, Number(e.target.value)),
                      }))
                    }
                    className="font-mono-tabular h-9 w-full rounded-xl px-3 text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Отложенное начисление (ч.)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={168}
                    value={draft.delayedAccrualHours ?? 0}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        delayedAccrualHours: Math.min(168, Math.max(0, Number(e.target.value))),
                      }))
                    }
                    className="font-mono-tabular h-9 w-full rounded-xl px-3 text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
                <div className="col-span-2">
                  <label className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Политика сторно при нехватке баллов на возврате
                  </label>
                  <ThemedSelect
                    size="xs"
                    value={draft.insufficientReversalPolicy ?? 'clamp_zero'}
                    onChange={(val) =>
                      val &&
                      setDraft((prev) => ({ ...prev, insufficientReversalPolicy: val as BonusReversalPolicy }))
                    }
                    data={[
                      { value: 'clamp_zero', label: 'Списать до 0 Б (без отрицательного баланса)' },
                      { value: 'allow_negative', label: 'Разрешить отрицательный баланс при сторно' },
                    ]}
                    allowDeselect={false}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
                <div
                  className="flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                  }}
                >
                  <span className="text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                    Списание бонусов вместе с промокодами
                  </span>
                  <Switch
                    color="indigo"
                    size="xs"
                    checked={draft.allowSpendingWithPromos ?? true}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, allowSpendingWithPromos: e.currentTarget.checked }))
                    }
                    aria-label="Списание бонусов вместе с промокодами"
                  />
                </div>
                <div
                  className="flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                  }}
                >
                  <span className="text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                    Разрешить оплату доставки бонусами
                  </span>
                  <Switch
                    color="indigo"
                    size="xs"
                    checked={draft.allowSpendingOnDelivery ?? false}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, allowSpendingOnDelivery: e.currentTarget.checked }))
                    }
                    aria-label="Разрешить оплату доставки бонусами"
                  />
                </div>
              </div>

              {/* Excluded Categories */}
              {categories.length > 0 && (
                <div className="space-y-2 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
                  <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Исключённые категории (кэшбэк не начисляется)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {categories.map((cat) => {
                      const excluded = (draft.excludedCategoryIds ?? []).includes(cat.id);
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => toggleExcludedCategory(cat.id)}
                          className="rounded-lg px-2.5 py-1 text-xs font-medium transition-colors"
                          style={{
                            backgroundColor: excluded ? 'rgba(220,38,38,0.12)' : 'var(--restavo-section)',
                            border: `1px solid ${excluded ? '#DC2626' : 'var(--restavo-border)'}`,
                            color: excluded ? '#DC2626' : 'var(--restavo-text)',
                          }}
                        >
                          {cat.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Tiers Table */}
            <div className="restavo-surface space-y-3 p-5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Лестница уровней кэшбэка (только оплаченные заказы)
                  </h3>
                  <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Пороги применяются исключительно к подтверждённым оплаченным заказам (отменённые и тестовые не учитываются).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addTier}
                  className="h-8 rounded-lg px-3 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  + Добавить уровень
                </button>
              </div>

              <div className="space-y-2">
                {draft.tiers.map((tier, idx) => (
                  <div
                    key={tier.id}
                    className="grid grid-cols-2 gap-2 rounded-xl p-3 sm:grid-cols-12 sm:items-end"
                    style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                  >
                    <div className="sm:col-span-4">
                      <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        Название
                      </label>
                      <input
                        type="text"
                        value={tier.name}
                        onChange={(e) => updateTier(idx, { name: e.target.value })}
                        className="h-8 w-full rounded-lg px-2.5 text-xs outline-none"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        От суммы (₽)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={tier.minSpentTotal}
                        onChange={(e) => updateTier(idx, { minSpentTotal: Math.max(0, Number(e.target.value)) })}
                        className="font-mono-tabular h-8 w-full rounded-lg px-2.5 text-xs outline-none"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        Мин. заказов
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={tier.minPaidOrders ?? 0}
                        onChange={(e) => updateTier(idx, { minPaidOrders: Math.max(0, Number(e.target.value)) })}
                        className="font-mono-tabular h-8 w-full rounded-lg px-2.5 text-xs outline-none"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-heading)',
                        }}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                        Кэшбэк (%)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={50}
                        step={0.5}
                        value={tier.cashbackPercent}
                        onChange={(e) =>
                          updateTier(idx, { cashbackPercent: Math.min(50, Math.max(0, Number(e.target.value))) })
                        }
                        className="font-mono-tabular h-8 w-full rounded-lg px-2.5 text-xs font-bold outline-none"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: 'var(--restavo-accent)',
                        }}
                      />
                    </div>
                    <div className="flex justify-end sm:col-span-1">
                      <button
                        type="button"
                        disabled={draft.tiers.length <= 1}
                        onClick={() => removeTier(idx)}
                        aria-label={`Удалить уровень ${tier.name}`}
                        title="Удалить уровень"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg transition-opacity hover:opacity-80 disabled:opacity-30"
                        style={{
                          backgroundColor: 'var(--restavo-surface)',
                          border: '1px solid var(--restavo-border)',
                          color: '#DC2626',
                        }}
                      >
                        <TrashBinTrashIcon size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Cashback Overrides */}
            <div className="restavo-surface space-y-3 p-5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Надбавки кэшбэка по филиалу, каналу или сегменту
                  </h3>
                  <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Суммируются к базовой ставке уровня при выполнении условий заказа.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addOverride}
                  className="h-8 rounded-lg px-3 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  + Добавить правило
                </button>
              </div>

              {(draft.cashbackOverrides ?? []).length === 0 ? (
                <div className="rounded-xl p-3 text-xs" style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                  Дополнительных правил нет — используется базовая ставка уровня.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {(draft.cashbackOverrides ?? []).map((ovr, idx) => (
                    <div
                      key={ovr.id}
                      className="space-y-2.5 rounded-xl p-3"
                      style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                    >
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-end">
                        <div className="sm:col-span-3">
                          <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            Название
                          </label>
                          <input
                            type="text"
                            value={ovr.label}
                            onChange={(e) => updateOverride(idx, { label: e.target.value })}
                            className="h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                            style={{
                              backgroundColor: 'var(--restavo-surface)',
                              border: '1px solid var(--restavo-border)',
                              color: 'var(--restavo-heading)',
                            }}
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            Филиал
                          </label>
                          <ThemedSelect
                            size="xs"
                            value={ovr.branchId ?? ''}
                            onChange={(val) => updateOverride(idx, { branchId: val || undefined })}
                            data={[
                              { value: '', label: 'Все филиалы' },
                              ...branches.map((b) => ({ value: b.id, label: b.name })),
                            ]}
                            allowDeselect={false}
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            Канал
                          </label>
                          <ThemedSelect
                            size="xs"
                            value={ovr.channel ?? ''}
                            onChange={(val) =>
                              updateOverride(idx, { channel: (val || undefined) as OrderSourceChannel | undefined })
                            }
                            data={CHANNEL_OPTIONS}
                            allowDeselect={false}
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            Сегмент
                          </label>
                          <ThemedSelect
                            size="xs"
                            value={ovr.segment ?? ''}
                            onChange={(val) =>
                              updateOverride(idx, { segment: (val || undefined) as RfmSegment | undefined })
                            }
                            data={[
                              { value: '', label: 'Любой' },
                              ...SEGMENT_OPTIONS.filter((s) => s.value !== 'all'),
                            ]}
                            allowDeselect={false}
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            Надбавка %
                          </label>
                          <input
                            type="number"
                            step={0.5}
                            value={ovr.cashbackBonusPercent}
                            onChange={(e) => updateOverride(idx, { cashbackBonusPercent: Number(e.target.value) })}
                            className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs font-semibold outline-none"
                            style={{
                              backgroundColor: 'var(--restavo-surface)',
                              border: '1px solid var(--restavo-border)',
                              color: 'var(--restavo-heading)',
                            }}
                          />
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <ThemedCheckbox
                          id={`ovr-enabled-${ovr.id}`}
                          checked={ovr.enabled !== false}
                          onChange={(checked) => updateOverride(idx, { enabled: checked })}
                          label="Правило активно"
                        />
                        <button
                          type="button"
                          onClick={() => removeOverride(idx)}
                          aria-label={`Удалить правило ${ovr.label}`}
                          title="Удалить правило"
                          className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold transition-opacity hover:opacity-80"
                          style={{
                            backgroundColor: 'var(--restavo-surface)',
                            border: '1px solid var(--restavo-border)',
                            color: '#DC2626',
                          }}
                        >
                          <TrashBinTrashIcon size={13} />
                          <span>Удалить</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="pt-2">
                <button
                  type="button"
                  disabled={savingProgram}
                  onClick={() => void handleSaveProgram()}
                  className="h-9 rounded-xl px-5 text-xs font-semibold disabled:opacity-50"
                  style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
                >
                  {savingProgram ? 'Сохраняем…' : 'Сохранить правила программы лояльности'}
                </button>
              </div>
            </div>
          </div>

          {/* Right: Tier & Cashback Simulator (ARC-127) */}
          <div className="space-y-4 lg:col-span-4">
            <div className="restavo-surface space-y-3 p-5">
              <div>
                <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Симулятор уровня и кэшбэка
                </h3>
                <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Проверьте, какой уровень и кэшбэк получит гость по сохранённым правилам.
                </p>
              </div>

              <div className="space-y-2.5 text-xs">
                <div>
                  <label className="mb-1 block" style={{ color: 'var(--restavo-muted)' }}>
                    Сумма оплаченных заказов гостя (₽)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={simPaidSpent}
                    onChange={(e) => setSimPaidSpent(Number(e.target.value))}
                    className="font-mono-tabular h-9 w-full rounded-xl px-3 outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block" style={{ color: 'var(--restavo-muted)' }}>
                      Оплаченных заказов
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={simPaidOrders}
                      onChange={(e) => setSimPaidOrders(Number(e.target.value))}
                      className="font-mono-tabular h-9 w-full rounded-xl px-3 outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block" style={{ color: 'var(--restavo-muted)' }}>
                      Чек заказа (₽)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={simOrderTotal}
                      onChange={(e) => setSimOrderTotal(Number(e.target.value))}
                      className="font-mono-tabular h-9 w-full rounded-xl px-3 outline-none"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                        color: 'var(--restavo-heading)',
                      }}
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block" style={{ color: 'var(--restavo-muted)' }}>
                    Филиал (опционально)
                  </label>
                  <ThemedSelect
                    size="xs"
                    value={simBranchId}
                    onChange={(val) => setSimBranchId(val ?? '')}
                    data={[
                      { value: '', label: 'Любой филиал' },
                      ...branches.map((b) => ({ value: b.id, label: b.name })),
                    ]}
                    allowDeselect={false}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block" style={{ color: 'var(--restavo-muted)' }}>
                      Канал
                    </label>
                    <ThemedSelect
                      size="xs"
                      value={simChannel}
                      onChange={(val) => setSimChannel(val ?? '')}
                      data={CHANNEL_OPTIONS}
                      allowDeselect={false}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block" style={{ color: 'var(--restavo-muted)' }}>
                      Сегмент
                    </label>
                    <ThemedSelect
                      size="xs"
                      value={simSegment}
                      onChange={(val) => setSimSegment(val ?? '')}
                      data={[
                        { value: '', label: 'Любой' },
                        ...SEGMENT_OPTIONS.filter((s) => s.value !== 'all'),
                      ]}
                      allowDeselect={false}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  disabled={simBusy}
                  onClick={() => void handleSimulate()}
                  className="h-9 w-full rounded-xl text-xs font-semibold disabled:opacity-50"
                  style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
                >
                  {simBusy ? 'Считаем…' : 'Рассчитать уровень и кэшбэк'}
                </button>
              </div>

              {simResult && (
                <div
                  className="space-y-2 rounded-xl p-3.5 text-xs"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                >
                  <div className="flex items-center justify-between">
                    <span style={{ color: 'var(--restavo-muted)' }}>Уровень</span>
                    <strong style={{ color: 'var(--restavo-heading)' }}>{simResult.tierName}</strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span style={{ color: 'var(--restavo-muted)' }}>Эффективная ставка</span>
                    <strong className="font-mono-tabular" style={{ color: 'var(--restavo-accent)' }}>
                      {simResult.cashbackPercent}%
                    </strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span style={{ color: 'var(--restavo-muted)' }}>Кэшбэк с заказа</span>
                    <strong className="font-mono-tabular text-emerald-600">
                      +{simResult.estimatedOrderCashback.toLocaleString('ru-RU')} Б
                    </strong>
                  </div>
                  {simResult.nextTierName && (
                    <div className="border-t pt-2 text-[11px]" style={{ borderColor: 'var(--restavo-border)', color: 'var(--restavo-muted)' }}>
                      До «{simResult.nextTierName}»: {simResult.amountToNextTier?.toLocaleString('ru-RU') ?? 0} ₽
                      {simResult.ordersToNextTier ? ` / ${simResult.ordersToNextTier} зак.` : ''}
                    </div>
                  )}
                  <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    {simResult.reason}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 2: IMMUTABLE LEDGER & RECONCILIATION */}
      {subTab === 'ledger' && (
        <div className="space-y-4">
          <div className="restavo-surface space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Сверка бонусного пула (Ledger vs FIFO-партии)
                </h3>
                <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Проверяет соответствие балансов и резервов каждого гостя сумме активных партий bonus_lots.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={reconcileLoading}
                  onClick={() => void runReconcile()}
                  className="h-9 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  {reconcileLoading ? 'Сверяем…' : 'Выполнить сверку'}
                </button>
                <button
                  type="button"
                  disabled={expireRunning}
                  onClick={() => void handleRunExpireNow()}
                  className="h-9 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-50"
                  style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
                >
                  {expireRunning ? 'Списание…' : 'Списать просроченные партии'}
                </button>
              </div>
            </div>

            {reconcileReport && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  <div className="restavo-section-bg p-3">
                    <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>Доступный пул</div>
                    <div className="font-mono-tabular mt-1 text-base font-bold" style={{ color: 'var(--restavo-heading)' }}>
                      {reconcileReport.totalAvailablePool.toLocaleString('ru-RU')} Б
                    </div>
                  </div>
                  <div className="restavo-section-bg p-3">
                    <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>В резервах (Hold)</div>
                    <div className="font-mono-tabular mt-1 text-base font-bold text-amber-600">
                      {reconcileReport.totalHeldPool.toLocaleString('ru-RU')} Б
                    </div>
                  </div>
                  <div className="restavo-section-bg p-3">
                    <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>Сгорело всего</div>
                    <div className="font-mono-tabular mt-1 text-base font-bold" style={{ color: 'var(--restavo-muted)' }}>
                      {reconcileReport.totalExpiredPool.toLocaleString('ru-RU')} Б
                    </div>
                  </div>
                  <div className="restavo-section-bg p-3">
                    <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>Активных партий</div>
                    <div className="font-mono-tabular mt-1 text-base font-bold" style={{ color: 'var(--restavo-heading)' }}>
                      {reconcileReport.activeLotsCount}
                    </div>
                  </div>
                  <div className="restavo-section-bg p-3">
                    <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>Расхождения</div>
                    <div
                      className="font-mono-tabular mt-1 text-base font-bold"
                      style={{ color: reconcileReport.discrepanciesCount === 0 ? '#059669' : '#DC2626' }}
                    >
                      {reconcileReport.discrepanciesCount === 0
                        ? '0 (OK)'
                        : `${reconcileReport.discrepanciesCount} расх.`}
                    </div>
                  </div>
                </div>

                {reconcileReport.discrepancies.length > 0 && (
                  <div className="overflow-x-auto rounded-xl border border-red-500/30 bg-red-500/5 p-3 text-xs">
                    <div className="mb-2 font-semibold text-red-600">Обнаружены расхождения:</div>
                    <table className="w-full text-left">
                      <thead>
                        <tr className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          <th className="py-1 pr-3">Гость</th>
                          <th className="py-1 pr-3">Проекция</th>
                          <th className="py-1 pr-3">Партии (доступно)</th>
                          <th className="py-1 pr-3">Дельта</th>
                        </tr>
                      </thead>
                      <tbody>
                        {reconcileReport.discrepancies.map((d) => (
                          <tr key={d.customerId} className="font-mono-tabular">
                            <td className="py-1 pr-3 font-sans">{d.customerName}</td>
                            <td className="py-1 pr-3">{d.projectedBalance} Б (рез. {d.projectedHeld})</td>
                            <td className="py-1 pr-3">{d.lotsAvailableBalance} Б (рез. {d.lotsHeld})</td>
                            <td className="py-1 pr-3 font-bold text-red-600">{d.delta}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Immutable Ledger Entries */}
          <div className="restavo-surface space-y-3 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Неизменяемый журнал операций (Bonus Ledger)
              </h3>
              <div className="flex items-center gap-2">
                <div className="w-48">
                  <ThemedSelect
                    size="xs"
                    value={ledgerTypeFilter}
                    onChange={(val) => setLedgerTypeFilter((val ?? '') as BonusLedgerEntryType | '')}
                    data={[
                      { value: '', label: 'Все типы операций' },
                      ...Object.entries(LEDGER_TYPE_LABELS).map(([k, v]) => ({ value: k, label: v.label })),
                    ]}
                    allowDeselect={false}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void loadLedger()}
                  className="h-8 rounded-lg px-3 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  Обновить
                </button>
              </div>
            </div>

            {ledgerLoading ? (
              <div className="p-6 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Загрузка журнала…
              </div>
            ) : ledgerEntries.length === 0 ? (
              <div className="p-6 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Записей по выбранному фильтру пока нет.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border" style={{ borderColor: 'var(--restavo-border)' }}>
                <table className="w-full text-left text-xs">
                  <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                    <tr className="border-b text-[11px]" style={{ borderColor: 'var(--restavo-border)' }}>
                      <th className="px-3 py-2.5 font-medium">Время</th>
                      <th className="px-3 py-2.5 font-medium">Тип</th>
                      <th className="px-3 py-2.5 font-medium">Гость / Заказ</th>
                      <th className="px-3 py-2.5 font-medium">Причина</th>
                      <th className="px-3 py-2.5 text-right font-medium">Сумма</th>
                      <th className="px-3 py-2.5 text-right font-medium">Баланс после</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                    {ledgerEntries.map((entry) => {
                      const meta = LEDGER_TYPE_LABELS[entry.entryType] ?? {
                        label: entry.entryType,
                        color: 'var(--restavo-heading)',
                      };
                      return (
                        <tr key={entry.id}>
                          <td className="font-mono-tabular whitespace-nowrap px-3 py-2 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            {entry.createdAt}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-semibold" style={{ color: meta.color }}>
                            {meta.label}
                          </td>
                          <td className="px-3 py-2">
                            <div className="font-medium" style={{ color: 'var(--restavo-heading)' }}>
                              {entry.customerName || entry.customerId}
                            </div>
                            {entry.orderNumber && (
                              <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                                {entry.orderNumber}
                              </div>
                            )}
                          </td>
                          <td className="max-w-xs px-3 py-2" style={{ color: 'var(--restavo-text)' }}>
                            <div>{entry.reason}</div>
                            <div className="text-[10.5px]" style={{ color: 'var(--restavo-muted)' }}>
                              {entry.actorName}
                            </div>
                          </td>
                          <td
                            className="font-mono-tabular whitespace-nowrap px-3 py-2 text-right font-bold"
                            style={{ color: entry.amount >= 0 ? '#059669' : '#DC2626' }}
                          >
                            {entry.amount >= 0 ? `+${entry.amount}` : entry.amount} Б
                          </td>
                          <td className="font-mono-tabular whitespace-nowrap px-3 py-2 text-right" style={{ color: 'var(--restavo-heading)' }}>
                            {entry.balanceAfter} Б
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
      )}

      {/* SUBTAB 3: MASS BONUS ADJUSTMENT (ARC-130) */}
      {subTab === 'mass' && (
        <div className="restavo-surface space-y-4 p-5">
          <div>
            <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Массовое начисление или списание бонусов
            </h3>
            <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Двухшаговая операция с обязательным предпросмотром, созданием FIFO-партий, аудитом и контролем лимитов роли.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Целевой сегмент
              </label>
              <ThemedSelect
                size="xs"
                value={massSegment}
                onChange={(val) => {
                  if (val) {
                    setMassSegment(val as RfmSegment | 'all');
                    setMassPreview(null);
                  }
                }}
                data={SEGMENT_OPTIONS}
                allowDeselect={false}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Сумма на гостя (+ / − Б)
              </label>
              <input
                type="number"
                value={massDelta}
                onChange={(e) => {
                  setMassDelta(Number(e.target.value));
                  setMassPreview(null);
                }}
                className="font-mono-tabular h-9 w-full rounded-xl px-3 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Срок жизни партии (дн., пусто = по правилам)
              </label>
              <input
                type="number"
                min={0}
                placeholder="По правилам"
                value={massExpDays}
                onChange={(e) => setMassExpDays(e.target.value)}
                className="font-mono-tabular h-9 w-full rounded-xl px-3 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Причина операции (для аудита)
              </label>
              <input
                type="text"
                value={massReason}
                onChange={(e) => setMassReason(e.target.value)}
                className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={massBusy || !massDelta || massReason.trim().length < 3}
              onClick={() => void handlePreviewMass()}
              className="h-9 rounded-xl px-4 text-xs font-semibold disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              {massBusy ? 'Расчёт…' : '1. Предпросмотр операции'}
            </button>

            {massPreview && massPreview.affectedCount > 0 && (
              <button
                type="button"
                disabled={massBusy}
                onClick={() => void handleExecuteMass()}
                className="h-9 rounded-xl px-5 text-xs font-semibold disabled:opacity-50"
                style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
              >
                {massBusy
                  ? 'Выполняем…'
                  : `2. Применить (${massPreview.affectedCount} гостей, ${massPreview.totalNetDelta >= 0 ? '+' : ''}${massPreview.totalNetDelta} Б)`}
              </button>
            )}
          </div>

          {massPreview && (
            <div className="space-y-2 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span style={{ color: 'var(--restavo-muted)' }}>
                  Затронуто гостей: <strong style={{ color: 'var(--restavo-heading)' }}>{massPreview.affectedCount}</strong>
                </span>
                <span className="font-mono-tabular font-bold" style={{ color: massPreview.totalNetDelta >= 0 ? '#059669' : '#DC2626' }}>
                  Суммарное изменение: {massPreview.totalNetDelta >= 0 ? '+' : ''}{massPreview.totalNetDelta} Б
                </span>
              </div>

              {massPreview.items.length > 0 && (
                <div className="max-h-64 overflow-y-auto rounded-xl border" style={{ borderColor: 'var(--restavo-border)' }}>
                  <table className="w-full text-left text-xs">
                    <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                      <tr className="border-b text-[11px]" style={{ borderColor: 'var(--restavo-border)' }}>
                        <th className="px-3 py-2 font-medium">Гость</th>
                        <th className="px-3 py-2 font-medium">Телефон</th>
                        <th className="px-3 py-2 text-right font-medium">Текущий</th>
                        <th className="px-3 py-2 text-right font-medium">Дельта</th>
                        <th className="px-3 py-2 text-right font-medium">После</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                      {massPreview.items.map((item) => (
                        <tr key={item.customerId}>
                          <td className="px-3 py-1.5 font-medium" style={{ color: 'var(--restavo-heading)' }}>
                            {item.customerName}
                          </td>
                          <td className="font-mono-tabular px-3 py-1.5" style={{ color: 'var(--restavo-muted)' }}>
                            {item.phone}
                          </td>
                          <td className="font-mono-tabular px-3 py-1.5 text-right">{item.currentBalance} Б</td>
                          <td
                            className="font-mono-tabular px-3 py-1.5 text-right font-semibold"
                            style={{ color: item.delta >= 0 ? '#059669' : '#DC2626' }}
                          >
                            {item.delta >= 0 ? `+${item.delta}` : item.delta} Б
                          </td>
                          <td className="font-mono-tabular px-3 py-1.5 text-right font-bold" style={{ color: 'var(--restavo-heading)' }}>
                            {item.projectedBalance} Б
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {subTab === 'referrals' && (
        <ReferralProgramAdminCard notifySuccess={notifySuccess} notifyInfo={notifyInfo} />
      )}
    </div>
  );
}
