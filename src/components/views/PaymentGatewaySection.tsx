import React, { useCallback, useEffect, useState } from 'react';
import { apiV1 } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import type {
  OnlinePaymentProvider,
  PaymentAccountMode,
  PaymentAccountRecord,
  PaymentMethodsConfig,
  PaymentSessionInfo,
  PaymentWebhookLogRecord,
  RefundOperationRecord,
} from '../../types/domain';
import { notifyError, notifySuccess } from '../../utils/toastBus';
import {
  CheckCircleIcon,
  CloseCircleIcon,
  RefreshCircleIcon,
  ShieldKeyholeIcon,
  TrashBinTrashIcon,
} from '../icons/SolarIcons';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';
import { ThemedSelect } from '../ui/ThemedSelect';

type SectionTab = 'accounts' | 'methods' | 'reconcile';

const PAYMENT_STATUS_META: Record<PaymentSessionInfo['status'], { label: string; color: string }> = {
  pending: { label: 'Ожидает оплаты', color: '#D97706' },
  authorized: { label: 'Холд (не списано)', color: '#2563EB' },
  paid: { label: 'Оплачен', color: '#059669' },
  partially_refunded: { label: 'Частичный возврат', color: '#7C3AED' },
  refunded: { label: 'Возвращён', color: '#64748B' },
  failed: { label: 'Отклонён', color: '#DC2626' },
  unknown: { label: 'Требует сверки', color: '#EA580C' },
  cancelled: { label: 'Отменён', color: '#64748B' },
};

const WEBHOOK_OUTCOME_META: Record<PaymentWebhookLogRecord['outcome'], { label: string; color: string }> = {
  processed: { label: 'Обработан', color: '#059669' },
  ignored_non_final: { label: 'Промежуточный', color: '#2563EB' },
  duplicate: { label: 'Дубликат', color: '#64748B' },
  rejected_signature: { label: 'Отклонён (подпись)', color: '#DC2626' },
  rejected_mismatch: { label: 'Отклонён (расхождение)', color: '#DC2626' },
  not_found: { label: 'Не найден', color: '#D97706' },
  error: { label: 'Ошибка', color: '#DC2626' },
};

interface PaymentGatewaySectionProps {
  defaultTab?: SectionTab;
  showAccountsTab?: boolean;
}

export const PaymentGatewaySection: React.FC<PaymentGatewaySectionProps> = ({
  defaultTab = 'accounts',
  showAccountsTab = true,
}) => {
  const { branches } = usePlatform();
  const [activeTab, setActiveTab] = usePersistedTab<SectionTab>({
    storageKey: 'payment_gateway_tab',
    queryParam: 'sub',
    defaultValue: showAccountsTab ? defaultTab : 'methods',
  });
  const [loading, setLoading] = useState(false);

  const [accounts, setAccounts] = useState<PaymentAccountRecord[]>([]);
  const [methodsCfg, setMethodsCfg] = useState<PaymentMethodsConfig | null>(null);
  const [webhooks, setWebhooks] = useState<PaymentWebhookLogRecord[]>([]);
  const [payments, setPayments] = useState<PaymentSessionInfo[]>([]);
  const [refunds, setRefunds] = useState<RefundOperationRecord[]>([]);

  const [savingAccount, setSavingAccount] = useState(false);
  const [testingAccountId, setTestingAccountId] = useState<string | null>(null);
  const [savingMethods, setSavingMethods] = useState(false);
  const [reconcilingPaymentId, setReconcilingPaymentId] = useState<string | null>(null);

  // Account creation / edit form
  const [accForm, setAccForm] = useState<{
    id?: string;
    provider: OnlinePaymentProvider;
    label: string;
    mode: PaymentAccountMode;
    enabled: boolean;
    priority: number;
    branchIds: string[];
    shopId: string;
    terminalKey: string;
    secretValue: string;
    apiBaseUrl: string;
  }>({
    provider: 'yookassa',
    label: '',
    mode: 'test',
    enabled: true,
    priority: 100,
    branchIds: [],
    shopId: '',
    terminalKey: '',
    secretValue: '',
    apiBaseUrl: '',
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [methodsRes, txRes] = await Promise.all([
        apiV1.getPaymentMethodsConfig().catch(() => null),
        apiV1.getPaymentTransactions(50).catch(() => null),
      ]);
      if (methodsRes?.config) setMethodsCfg(methodsRes.config);
      if (txRes) {
        setPayments(txRes.payments);
        setRefunds(txRes.refunds);
      }
      if (showAccountsTab) {
        const [accRes, whRes] = await Promise.all([
          apiV1.getPaymentAccounts().catch(() => null),
          apiV1.getPaymentWebhooks(60).catch(() => null),
        ]);
        if (accRes?.accounts) setAccounts(accRes.accounts);
        if (whRes?.logs) setWebhooks(whRes.logs);
      }
    } finally {
      setLoading(false);
    }
  }, [showAccountsTab]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accForm.label.trim()) {
      notifyError('Укажите название', 'Введите понятное название аккаунта эквайринга');
      return;
    }
    setSavingAccount(true);
    try {
      const res = await apiV1.upsertPaymentAccount({
        id: accForm.id,
        provider: accForm.provider,
        label: accForm.label.trim(),
        mode: accForm.mode,
        enabled: accForm.enabled,
        priority: accForm.priority,
        branchIds: accForm.branchIds,
        shopId: accForm.provider === 'yookassa' ? accForm.shopId.trim() : '',
        terminalKey: accForm.provider === 'tbank_sbp' ? accForm.terminalKey.trim() : '',
        secretValue: accForm.secretValue.trim() || undefined,
        apiBaseUrl: accForm.apiBaseUrl.trim() || undefined,
      });
      notifySuccess(
        'Аккаунт сохранён',
        `«${res.account.label}» сохранён; ключ зашифрован в Secret Vault`,
      );
      setAccForm({
        provider: accForm.provider,
        label: '',
        mode: 'test',
        enabled: true,
        priority: 100,
        branchIds: [],
        shopId: '',
        terminalKey: '',
        secretValue: '',
        apiBaseUrl: '',
      });
      await loadAll();
    } catch (err) {
      notifyError('Ошибка сохранения аккаунта', err instanceof Error ? err.message : 'Не удалось сохранить аккаунт');
    } finally {
      setSavingAccount(false);
    }
  };

  const handleTestAccount = async (id: string) => {
    setTestingAccountId(id);
    try {
      const res = await apiV1.testPaymentAccount(id);
      if (res.ok) {
        notifySuccess('Соединение подтверждено', res.details);
      } else {
        notifyError('Ошибка проверки провайдера', res.details);
      }
      await loadAll();
    } catch (err) {
      notifyError('Ошибка проверки', err instanceof Error ? err.message : 'Провайдер не ответил');
    } finally {
      setTestingAccountId(null);
    }
  };

  const handleDeleteAccount = async (id: string) => {
    try {
      await apiV1.deletePaymentAccount(id);
      notifySuccess('Аккаунт удалён', 'Запись и секретный ключ удалены из Secret Vault');
      await loadAll();
    } catch (err) {
      notifyError('Ошибка удаления', err instanceof Error ? err.message : 'Не удалось удалить аккаунт');
    }
  };

  const handleSaveMethods = async () => {
    if (!methodsCfg) return;
    setSavingMethods(true);
    try {
      const res = await apiV1.savePaymentMethodsConfig(methodsCfg);
      setMethodsCfg(res.config);
      notifySuccess('Правила оплаты сохранены', 'Серверный резолвер применяет обновлённые ограничения немедленно');
    } catch (err) {
      notifyError('Ошибка сохранения правил', err instanceof Error ? err.message : 'Проверьте параметры правил');
    } finally {
      setSavingMethods(false);
    }
  };

  const handleReconcile = async (paymentId: string) => {
    setReconcilingPaymentId(paymentId);
    try {
      const res = await apiV1.reconcilePayment(paymentId);
      notifySuccess(
        res.result.changed ? 'Статус обновлён по API' : 'Сверка завершена',
        res.result.details,
      );
      await loadAll();
    } catch (err) {
      notifyError('Ошибка сверки', err instanceof Error ? err.message : 'Не удалось выполнить запрос к провайдеру');
    } finally {
      setReconcilingPaymentId(null);
    }
  };

  return (
    <section className="restavo-surface p-5 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Платёжный шлюз: мультиаккаунты, способы оплаты, сверка и вебхуки
          </h3>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Несколько аккаунтов ЮKassa и Т-Банк с привязкой к филиалам (секреты в Secret Vault), единые правила доступности и независимая серверная API-сверка.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-opacity hover:opacity-85 disabled:opacity-50"
          style={{
            backgroundColor: 'var(--restavo-section)',
            border: '1px solid var(--restavo-border)',
            color: 'var(--restavo-heading)',
          }}
        >
          <RefreshCircleIcon size={14} className={loading ? 'animate-spin' : ''} />
          <span>Обновить</span>
        </button>
      </div>

      {/* Section tabs (sharp underline / flat buttons, zero pill spam) */}
      <div
        className="flex flex-wrap gap-2 border-b pb-3"
        style={{ borderColor: 'var(--restavo-border)' }}
      >
        {showAccountsTab && (
          <button
            type="button"
            onClick={() => setActiveTab('accounts')}
            className="h-8 rounded-lg px-3 text-xs font-semibold transition-colors"
            style={{
              backgroundColor: activeTab === 'accounts' ? 'var(--restavo-accent)' : 'var(--restavo-section)',
              color: activeTab === 'accounts' ? 'var(--restavo-accent-contrast)' : 'var(--restavo-text)',
            }}
          >
            Аккаунты эквайринга ({accounts.length})
          </button>
        )}
        <button
          type="button"
          onClick={() => setActiveTab('methods')}
          className="h-8 rounded-lg px-3 text-xs font-semibold transition-colors"
          style={{
            backgroundColor: activeTab === 'methods' ? 'var(--restavo-accent)' : 'var(--restavo-section)',
            color: activeTab === 'methods' ? 'var(--restavo-accent-contrast)' : 'var(--restavo-text)',
          }}
        >
          Способы оплаты и возвраты
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('reconcile')}
          className="h-8 rounded-lg px-3 text-xs font-semibold transition-colors"
          style={{
            backgroundColor: activeTab === 'reconcile' ? 'var(--restavo-accent)' : 'var(--restavo-section)',
            color: activeTab === 'reconcile' ? 'var(--restavo-accent-contrast)' : 'var(--restavo-text)',
          }}
        >
          Сверка платежей ({payments.length}) и вебхуки ({webhooks.length})
        </button>
      </div>

      {/* TAB 1: MULTI-ACCOUNT REGISTRY */}
      {activeTab === 'accounts' && showAccountsTab && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-7 space-y-3">
            {accounts.length === 0 ? (
              <div
                className="rounded-xl p-4 text-xs"
                style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}
              >
                Отдельные мультиаккаунты пока не добавлены — используются базовые ключи интеграции или интерактивный тест-шлюз.
              </div>
            ) : (
              accounts.map((acc) => (
                <div
                  key={acc.id}
                  className="rounded-xl p-3.5 space-y-2.5"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {acc.label}
                      </span>
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase"
                        style={{ backgroundColor: 'var(--restavo-surface)', color: 'var(--restavo-text)', border: '1px solid var(--restavo-border)' }}
                      >
                        {acc.provider === 'yookassa' ? 'ЮKassa' : 'Т-Банк'}
                      </span>
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase"
                        style={{
                          backgroundColor: acc.mode === 'live' ? 'rgba(5,150,105,0.12)' : 'rgba(217,119,6,0.12)',
                          color: acc.mode === 'live' ? '#059669' : '#D97706',
                        }}
                      >
                        {acc.mode === 'live' ? 'Боевой (live)' : 'Тест (test)'}
                      </span>
                      {!acc.enabled && (
                        <span className="text-[11px] font-medium" style={{ color: '#DC2626' }}>
                          Отключён
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setAccForm({
                            id: acc.id,
                            provider: acc.provider,
                            label: acc.label,
                            mode: acc.mode,
                            enabled: acc.enabled,
                            priority: acc.priority,
                            branchIds: acc.branchIds,
                            shopId: acc.shopId ?? '',
                            terminalKey: acc.terminalKey ?? '',
                            secretValue: '',
                            apiBaseUrl: acc.apiBaseUrl ?? '',
                          })
                        }
                        className="h-7 rounded-lg px-2.5 text-[11px] font-semibold"
                        style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                      >
                        Изменить
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleTestAccount(acc.id)}
                        disabled={testingAccountId === acc.id}
                        className="inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold disabled:opacity-50"
                        style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-accent)' }}
                      >
                        <RefreshCircleIcon size={12} className={testingAccountId === acc.id ? 'animate-spin' : ''} />
                        <span>Тест API</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteAccount(acc.id)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg"
                        style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: '#DC2626' }}
                        title="Удалить аккаунт"
                      >
                        <TrashBinTrashIcon size={13} />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    <div>
                      Идентификатор:{' '}
                      <span className="font-mono-tabular font-medium" style={{ color: 'var(--restavo-text)' }}>
                        {acc.provider === 'yookassa' ? acc.shopId || '—' : acc.terminalKey || '—'}
                      </span>
                    </div>
                    <div>
                      Секрет в Vault:{' '}
                      <span className="font-mono-tabular font-medium" style={{ color: acc.secretConfigured ? '#059669' : '#DC2626' }}>
                        {acc.secretConfigured ? acc.secretMasked : 'не задан'}
                      </span>
                    </div>
                    <div>
                      Филиалы:{' '}
                      <span style={{ color: 'var(--restavo-text)' }}>
                        {acc.branchIds.length === 0
                          ? 'Все филиалы (по умолчанию)'
                          : acc.branchIds
                              .map((bid) => branches.find((b) => b.id === bid)?.name ?? bid)
                              .join(', ')}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <span>Здоровье:</span>
                      {acc.healthStatus === 'ok' ? (
                        <span className="inline-flex items-center gap-1 font-semibold" style={{ color: '#059669' }}>
                          <CheckCircleIcon size={12} /> ОК
                        </span>
                      ) : acc.healthStatus === 'error' ? (
                        <span className="inline-flex items-center gap-1 font-semibold" style={{ color: '#DC2626' }}>
                          <CloseCircleIcon size={12} /> Ошибка
                        </span>
                      ) : (
                        <span>Не проверялся</span>
                      )}
                      <span className="font-mono-tabular">· приор. {acc.priority}</span>
                    </div>
                  </div>
                  {acc.lastHealthError && (
                    <div className="text-[11px]" style={{ color: '#DC2626' }}>
                      {acc.lastHealthError}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={handleSaveAccount}
            className="lg:col-span-5 rounded-xl p-4 space-y-3"
            style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
          >
            <div className="flex items-center justify-between">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                <ShieldKeyholeIcon size={14} />
                <span>{accForm.id ? 'Редактирование аккаунта' : 'Добавить платёжный аккаунт'}</span>
              </div>
              {accForm.id && (
                <button
                  type="button"
                  onClick={() =>
                    setAccForm({
                      provider: 'yookassa',
                      label: '',
                      mode: 'test',
                      enabled: true,
                      priority: 100,
                      branchIds: [],
                      shopId: '',
                      terminalKey: '',
                      secretValue: '',
                      apiBaseUrl: '',
                    })
                  }
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--restavo-muted)' }}
                >
                  Сбросить
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <ThemedSelect
                id="pacc-provider"
                label="Провайдер"
                size="xs"
                value={accForm.provider}
                onChange={(v) => v && setAccForm((prev) => ({ ...prev, provider: v as OnlinePaymentProvider }))}
                data={[
                  { value: 'yookassa', label: 'ЮKassa v3' },
                  { value: 'tbank_sbp', label: 'Т-Банк / СБП' },
                ]}
                allowDeselect={false}
              />
              <ThemedSelect
                id="pacc-mode"
                label="Режим"
                size="xs"
                value={accForm.mode}
                onChange={(v) => v && setAccForm((prev) => ({ ...prev, mode: v as PaymentAccountMode }))}
                data={[
                  { value: 'live', label: 'Боевой (live)' },
                  { value: 'test', label: 'Тестовый (test)' },
                ]}
                allowDeselect={false}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Название аккаунта
              </label>
              <input
                value={accForm.label}
                onChange={(e) => setAccForm((p) => ({ ...p, label: e.target.value }))}
                placeholder="Например: ЮKassa — Невский / ИП Иванов"
                className="h-9 w-full rounded-lg px-3 text-xs"
                style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-text)' }}
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                  {accForm.provider === 'yookassa' ? 'Shop ID' : 'TerminalKey'}
                </label>
                <input
                  value={accForm.provider === 'yookassa' ? accForm.shopId : accForm.terminalKey}
                  onChange={(e) =>
                    setAccForm((p) =>
                      p.provider === 'yookassa'
                        ? { ...p, shopId: e.target.value }
                        : { ...p, terminalKey: e.target.value },
                    )
                  }
                  placeholder={accForm.provider === 'yookassa' ? '394810' : '1700000000000DEMO'}
                  className="h-9 w-full rounded-lg px-3 text-xs font-mono-tabular"
                  style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-text)' }}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                  Приоритет (1–1000)
                </label>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={accForm.priority}
                  onChange={(e) => setAccForm((p) => ({ ...p, priority: Number(e.target.value) || 100 }))}
                  className="h-9 w-full rounded-lg px-3 text-xs font-mono-tabular"
                  style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-text)' }}
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                {accForm.provider === 'yookassa' ? 'Секретный ключ (Vault)' : 'Пароль терминала (Vault)'}
              </label>
              <input
                type="password"
                value={accForm.secretValue}
                onChange={(e) => setAccForm((p) => ({ ...p, secretValue: e.target.value }))}
                placeholder={accForm.id ? 'Оставьте пустым, чтобы не менять ключ' : 'Сохраняется зашифрованным AES-256-GCM'}
                className="h-9 w-full rounded-lg px-3 text-xs font-mono-tabular"
                style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-text)' }}
              />
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-medium" style={{ color: 'var(--restavo-muted)' }}>
                Привязка к филиалам (пусто = глобальный для всех)
              </div>
              <div className="flex flex-wrap gap-3">
                {branches.map((b) => (
                  <ThemedCheckbox
                    key={b.id}
                    label={b.name}
                    checked={accForm.branchIds.includes(b.id)}
                    onChange={(checked) =>
                      setAccForm((p) => ({
                        ...p,
                        branchIds: checked
                          ? [...p.branchIds, b.id]
                          : p.branchIds.filter((id) => id !== b.id),
                      }))
                    }
                  />
                ))}
              </div>
            </div>

            <ThemedCheckbox
              label="Аккаунт активен для приёма платежей"
              checked={accForm.enabled}
              onChange={(checked) => setAccForm((p) => ({ ...p, enabled: checked }))}
            />

            <button
              type="submit"
              disabled={savingAccount}
              className="h-9 w-full rounded-xl text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              {savingAccount ? 'Сохраняем в Secret Vault…' : accForm.id ? 'Обновить аккаунт' : 'Сохранить аккаунт'}
            </button>
          </form>
        </div>
      )}

      {/* TAB 2: PAYMENT METHOD RULES & REFUND REASONS */}
      {activeTab === 'methods' && methodsCfg && (
        <div className="space-y-4">
          <div className="space-y-2.5">
            {methodsCfg.rules.map((rule) => (
              <div
                key={rule.method}
                className="rounded-xl p-3.5 space-y-3"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <ThemedCheckbox
                      label={rule.label}
                      checked={rule.enabled}
                      onChange={(checked) =>
                        setMethodsCfg((prev) =>
                          prev
                            ? {
                                ...prev,
                                rules: prev.rules.map((r) =>
                                  r.method === rule.method ? { ...r, enabled: checked } : r,
                                ),
                              }
                            : prev,
                        )
                      }
                    />
                    <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                      {rule.method}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <ThemedCheckbox
                      label="По умолчанию"
                      checked={rule.isDefault}
                      onChange={(checked) =>
                        setMethodsCfg((prev) =>
                          prev
                            ? {
                                ...prev,
                                rules: prev.rules.map((r) => ({
                                  ...r,
                                  isDefault: r.method === rule.method ? checked : checked ? false : r.isDefault,
                                })),
                              }
                            : prev,
                        )
                      }
                    />
                    <ThemedCheckbox
                      label="Предзаказ"
                      checked={rule.allowPreorder}
                      onChange={(checked) =>
                        setMethodsCfg((prev) =>
                          prev
                            ? {
                                ...prev,
                                rules: prev.rules.map((r) =>
                                  r.method === rule.method ? { ...r, allowPreorder: checked } : r,
                                ),
                              }
                            : prev,
                        )
                      }
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="flex items-center gap-2">
                    <ThemedCheckbox
                      label="Доставка"
                      checked={rule.allowedFulfillments.includes('delivery')}
                      onChange={(checked) =>
                        setMethodsCfg((prev) => {
                          if (!prev) return prev;
                          return {
                            ...prev,
                            rules: prev.rules.map((r) => {
                              if (r.method !== rule.method) return r;
                              const next = checked
                                ? Array.from(new Set([...r.allowedFulfillments, 'delivery' as const]))
                                : r.allowedFulfillments.filter((f) => f !== 'delivery');
                              return { ...r, allowedFulfillments: next.length > 0 ? next : ['pickup'] };
                            }),
                          };
                        })
                      }
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <ThemedCheckbox
                      label="Самовывоз"
                      checked={rule.allowedFulfillments.includes('pickup')}
                      onChange={(checked) =>
                        setMethodsCfg((prev) => {
                          if (!prev) return prev;
                          return {
                            ...prev,
                            rules: prev.rules.map((r) => {
                              if (r.method !== rule.method) return r;
                              const next = checked
                                ? Array.from(new Set([...r.allowedFulfillments, 'pickup' as const]))
                                : r.allowedFulfillments.filter((f) => f !== 'pickup');
                              return { ...r, allowedFulfillments: next.length > 0 ? next : ['delivery'] };
                            }),
                          };
                        })
                      }
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                      Мин. сумма (₽)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={rule.minOrderRub ?? ''}
                      placeholder="без порога"
                      onChange={(e) =>
                        setMethodsCfg((prev) =>
                          prev
                            ? {
                                ...prev,
                                rules: prev.rules.map((r) =>
                                  r.method === rule.method
                                    ? { ...r, minOrderRub: e.target.value ? Number(e.target.value) : undefined }
                                    : r,
                                ),
                              }
                            : prev,
                        )
                      }
                      className="h-8 w-full rounded-lg px-2.5 text-xs font-mono-tabular"
                      style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-text)' }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                      Макс. сумма (₽)
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={rule.maxOrderRub ?? ''}
                      placeholder="без лимита"
                      onChange={(e) =>
                        setMethodsCfg((prev) =>
                          prev
                            ? {
                                ...prev,
                                rules: prev.rules.map((r) =>
                                  r.method === rule.method
                                    ? { ...r, maxOrderRub: e.target.value ? Number(e.target.value) : undefined }
                                    : r,
                                ),
                              }
                            : prev,
                        )
                      }
                      className="h-8 w-full rounded-lg px-2.5 text-xs font-mono-tabular"
                      style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-text)' }}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl p-3.5"
            style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
          >
            <div className="space-y-1">
              <ThemedCheckbox
                label="Разрешить частичные и повторные возвраты по заказу"
                checked={methodsCfg.allowPartialRefunds}
                onChange={(checked) =>
                  setMethodsCfg((prev) => (prev ? { ...prev, allowPartialRefunds: checked } : prev))
                }
              />
              <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Причины возврата в справочнике: {methodsCfg.refundReasons.map((r) => r.label).join(' · ')}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleSaveMethods()}
              disabled={savingMethods}
              className="h-9 rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              {savingMethods ? 'Сохраняем…' : 'Сохранить правила оплаты'}
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: RECONCILIATION & WEBHOOK LOG */}
      {activeTab === 'reconcile' && (
        <div className="space-y-5">
          {/* Payments table with Reconcile button */}
          <div className="space-y-2">
            <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              Платёжные транзакции и принудительная серверная сверка с API провайдера
            </div>
            {payments.length === 0 ? (
              <div className="rounded-xl p-3 text-xs" style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                Онлайн-платежей пока нет.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl" style={{ border: '1px solid var(--restavo-border)' }}>
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                      <th className="px-3 py-2 font-semibold">Заказ</th>
                      <th className="px-3 py-2 font-semibold">Провайдер / режим</th>
                      <th className="px-3 py-2 font-semibold">Сумма</th>
                      <th className="px-3 py-2 font-semibold">Возвращено</th>
                      <th className="px-3 py-2 font-semibold">Статус</th>
                      <th className="px-3 py-2 text-right font-semibold">Сверка</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                    {payments.slice(0, 15).map((pay) => {
                      const meta = PAYMENT_STATUS_META[pay.status] ?? { label: pay.status, color: 'var(--restavo-text)' };
                      return (
                        <tr key={pay.id}>
                          <td className="px-3 py-2 font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                            {pay.orderNumber}
                          </td>
                          <td className="px-3 py-2" style={{ color: 'var(--restavo-text)' }}>
                            {pay.provider === 'yookassa' ? 'ЮKassa' : 'Т-Банк'} · {pay.mode === 'live' ? 'API' : 'Тест'}
                          </td>
                          <td className="px-3 py-2 font-mono-tabular" style={{ color: 'var(--restavo-heading)' }}>
                            {pay.amount.toLocaleString('ru-RU')} ₽
                          </td>
                          <td className="px-3 py-2 font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
                            {(pay.refundedAmount ?? 0).toLocaleString('ru-RU')} ₽
                          </td>
                          <td className="px-3 py-2 font-semibold" style={{ color: meta.color }}>
                            {meta.label}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => void handleReconcile(pay.id)}
                              disabled={reconcilingPaymentId === pay.id}
                              className="inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold disabled:opacity-50"
                              style={{
                                backgroundColor: 'var(--restavo-section)',
                                border: '1px solid var(--restavo-border)',
                                color: 'var(--restavo-heading)',
                              }}
                            >
                              <RefreshCircleIcon
                                size={12}
                                className={reconcilingPaymentId === pay.id ? 'animate-spin' : ''}
                              />
                              <span>Сверить с API</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Refund operations ledger */}
          {refunds.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Операции возвратов ({refunds.length})
              </div>
              <div className="overflow-x-auto rounded-xl" style={{ border: '1px solid var(--restavo-border)' }}>
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                      <th className="px-3 py-2 font-semibold">Заказ</th>
                      <th className="px-3 py-2 font-semibold">Сумма</th>
                      <th className="px-3 py-2 font-semibold">Статус</th>
                      <th className="px-3 py-2 font-semibold">Бонусы / кэшбэк</th>
                      <th className="px-3 py-2 font-semibold">Причина / ошибка</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                    {refunds.slice(0, 15).map((rf) => (
                      <tr key={rf.id}>
                        <td className="px-3 py-2 font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          {rf.orderNumber}
                        </td>
                        <td className="px-3 py-2 font-mono-tabular" style={{ color: 'var(--restavo-heading)' }}>
                          {rf.amountRub.toLocaleString('ru-RU')} ₽
                        </td>
                        <td
                          className="px-3 py-2 font-semibold"
                          style={{
                            color:
                              rf.status === 'succeeded'
                                ? '#059669'
                                : rf.status === 'failed'
                                  ? '#DC2626'
                                  : '#D97706',
                          }}
                        >
                          {rf.status === 'succeeded'
                            ? 'Подтверждён'
                            : rf.status === 'failed'
                              ? 'Отклонён провайдером'
                              : rf.status === 'unknown'
                                ? 'Unknown (сверка)'
                                : 'В обработке'}
                        </td>
                        <td className="px-3 py-2 font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
                          +{rf.bonusRestored} Б / −{rf.cashbackReversed} Б
                        </td>
                        <td className="px-3 py-2" style={{ color: rf.providerError ? '#DC2626' : 'var(--restavo-text)' }}>
                          {rf.providerError || rf.reason}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Webhook verification log */}
          {showAccountsTab && (
            <div className="space-y-2">
              <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Журнал входящих вебхуков эквайринга ({webhooks.length})
              </div>
              {webhooks.length === 0 ? (
                <div className="rounded-xl p-3 text-xs" style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                  Входящих вебхуков от ЮKassa и Т-Банк пока не поступало.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl" style={{ border: '1px solid var(--restavo-border)' }}>
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                        <th className="px-3 py-2 font-semibold">Провайдер</th>
                        <th className="px-3 py-2 font-semibold">Статус провайдера</th>
                        <th className="px-3 py-2 font-semibold">Сумма</th>
                        <th className="px-3 py-2 font-semibold">Результат</th>
                        <th className="px-3 py-2 font-semibold">Комментарий</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                      {webhooks.slice(0, 15).map((wh) => {
                        const meta = WEBHOOK_OUTCOME_META[wh.outcome] ?? { label: wh.outcome, color: 'var(--restavo-text)' };
                        return (
                          <tr key={wh.id}>
                            <td className="px-3 py-2 font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                              {wh.provider}
                            </td>
                            <td className="px-3 py-2 font-mono-tabular" style={{ color: 'var(--restavo-text)' }}>
                              {wh.providerStatus || '—'}
                            </td>
                            <td className="px-3 py-2 font-mono-tabular" style={{ color: 'var(--restavo-text)' }}>
                              {wh.amountRub != null ? `${wh.amountRub.toLocaleString('ru-RU')} ${wh.currency}` : '—'}
                            </td>
                            <td className="px-3 py-2 font-semibold" style={{ color: meta.color }}>
                              {meta.label}
                            </td>
                            <td className="px-3 py-2" style={{ color: 'var(--restavo-muted)' }}>
                              {wh.reason}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
