import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { NumericInput } from '../ui/NumericInput';
import { Switch } from '@mantine/core';
import { ApiError, apiV1 } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import type {
  OutgoingWebhookEventType,
  OutgoingWebhookRecord,
  PosOrderSyncRecord,
  PosOrderSyncStatus,
  PosSkuMappingRecord,
  PosSyncConfigView,
  PosSyncOverviewResponse,
  PosSyncProvider,
  WebhookDeliveryRecord,
  WebhookDeliveryStatus,
} from '../../types/domain';
import { notifyError, notifySuccess } from '../../utils/toastBus';
import {
  CheckCircleIcon,
  CloseCircleIcon,
  PlugCircleIcon,
  RefreshCircleIcon,
  ShieldKeyholeIcon,
  TrashBinTrashIcon,
} from '../icons/SolarIcons';
import { ThemedCheckbox } from '../ui/ThemedCheckbox';
import { ThemedSelect } from '../ui/ThemedSelect';

type HubTab = 'webhooks' | 'pos';

const ALL_WEBHOOK_EVENTS: { id: OutgoingWebhookEventType; label: string; hint: string }[] = [
  { id: 'order.created', label: 'order.created', hint: 'Создан новый заказ' },
  { id: 'order.status_changed', label: 'order.status_changed', hint: 'Изменён статус заказа' },
  { id: 'order.paid', label: 'order.paid', hint: 'Заказ оплачен онлайн' },
  { id: 'order.cancelled', label: 'order.cancelled', hint: 'Заказ отменён' },
  { id: 'review.created', label: 'review.created', hint: 'Опубликован отзыв гостя' },
];

const DELIVERY_STATUS_META: Record<WebhookDeliveryStatus, { label: string; color: string }> = {
  pending: { label: 'В очереди', color: '#2563EB' },
  delivered: { label: 'Доставлен', color: '#059669' },
  failed: { label: 'Повтор запланирован', color: '#D97706' },
  dead: { label: 'Dead-letter', color: '#DC2626' },
};

const POS_STATUS_META: Record<PosOrderSyncStatus, { label: string; color: string }> = {
  queued: { label: 'В очереди', color: '#2563EB' },
  synced: { label: 'Отправлен в POS', color: '#059669' },
  failed: { label: 'Ошибка отправки', color: '#DC2626' },
  skipped: { label: 'Пропущен', color: '#64748B' },
};

const POS_PROVIDER_OPTIONS = [
  { value: 'none', label: 'Отключена (none)' },
  { value: 'iiko', label: 'iiko Cloud API' },
  { value: 'frontpad', label: 'Frontpad API' },
];

const DELIVERY_FILTER_OPTIONS = [
  { value: '', label: 'Все статусы доставок' },
  { value: 'delivered', label: 'Доставлен' },
  { value: 'failed', label: 'Ошибка (ожидает повтор)' },
  { value: 'dead', label: 'Dead-letter' },
  { value: 'pending', label: 'В очереди' },
];

function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export function WebhooksAndPosSection() {
  const { products, orders } = usePlatform();

  const [activeTab, setActiveTab] = usePersistedTab<HubTab>({
    storageKey: 'webhooks_pos_tab',
    queryParam: 'sub',
    defaultValue: 'webhooks',
  });
  const [loading, setLoading] = useState(true);

  // Webhooks state
  const [webhooks, setWebhooks] = useState<OutgoingWebhookRecord[]>([]);
  const [deliveries, setDeliveries] = useState<WebhookDeliveryRecord[]>([]);
  const [deliveryStatusFilter, setDeliveryStatusFilter] = useState<string>('');
  const [revealedSecret, setRevealedSecret] = useState<{
    webhookName: string;
    secret: string;
    mode: 'created' | 'rotated';
  } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  // Create webhook form state
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newTimeoutMs, setNewTimeoutMs] = useState('5000');
  const [newMaxRetries, setNewMaxRetries] = useState('5');
  const [newEvents, setNewEvents] = useState<OutgoingWebhookEventType[]>([
    'order.created',
    'order.status_changed',
  ]);
  const [creatingWebhook, setCreatingWebhook] = useState(false);

  // Per-row actions
  const [busyWebhookId, setBusyWebhookId] = useState<string | null>(null);
  const [confirmDeleteWebhookId, setConfirmDeleteWebhookId] = useState<string | null>(null);
  const [replayingDeliveryId, setReplayingDeliveryId] = useState<string | null>(null);

  // POS Sync state
  const [posOverview, setPosOverview] = useState<PosSyncOverviewResponse | null>(null);
  const [posForm, setPosForm] = useState<{
    provider: PosSyncProvider;
    enabled: boolean;
    autoPushOnNewOrder: boolean;
    autoPushOnPaid: boolean;
    apiBaseUrl: string;
    organizationId: string;
    terminalGroupId: string;
    defaultPaymentCode: string;
    secretKey: string;
    clearSecret: boolean;
  }>({
    provider: 'none',
    enabled: false,
    autoPushOnNewOrder: true,
    autoPushOnPaid: false,
    apiBaseUrl: '',
    organizationId: '',
    terminalGroupId: '',
    defaultPaymentCode: '1',
    secretKey: '',
    clearSecret: false,
  });
  const [savingPosConfig, setSavingPosConfig] = useState(false);
  const [skuDrafts, setSkuDrafts] = useState<Record<string, string>>({});
  const [savingSkuProductId, setSavingSkuProductId] = useState<string | null>(null);
  const [deletingMappingId, setDeletingMappingId] = useState<string | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string>('');
  const [pushingOrderId, setPushingOrderId] = useState<string | null>(null);

  const syncPosFormFromConfig = useCallback((cfg: PosSyncConfigView) => {
    setPosForm({
      provider: cfg.provider,
      enabled: cfg.enabled,
      autoPushOnNewOrder: cfg.autoPushOnNewOrder,
      autoPushOnPaid: cfg.autoPushOnPaid,
      apiBaseUrl: cfg.apiBaseUrl,
      organizationId: cfg.organizationId,
      terminalGroupId: cfg.terminalGroupId,
      defaultPaymentCode: cfg.defaultPaymentCode,
      secretKey: '',
      clearSecret: false,
    });
  }, []);

  const loadAll = useCallback(
    async (statusFilter = deliveryStatusFilter) => {
      setLoading(true);
      try {
        const [whRes, delRes, posRes] = await Promise.all([
          apiV1.listOutgoingWebhooks(),
          apiV1.listWebhookDeliveries({
            status: (statusFilter || '') as WebhookDeliveryStatus | '',
            limit: 50,
          }),
          apiV1.getPosSyncOverview(),
        ]);
        setWebhooks(whRes.webhooks);
        setDeliveries(delRes.deliveries);
        setPosOverview(posRes);
        syncPosFormFromConfig(posRes.config);

        const drafts: Record<string, string> = {};
        for (const m of posRes.mappings) {
          drafts[m.productId] = m.externalSku;
        }
        setSkuDrafts(drafts);
      } catch (err) {
        notifyError(extractErrorMessage(err, 'Не удалось загрузить настройки Webhooks и POS'));
      } finally {
        setLoading(false);
      }
    },
    [deliveryStatusFilter, syncPosFormFromConfig],
  );

  useEffect(() => {
    void loadAll('');
  }, []);

  const reloadDeliveries = useCallback(async (nextStatus: string) => {
    setDeliveryStatusFilter(nextStatus);
    try {
      const res = await apiV1.listWebhookDeliveries({
        status: (nextStatus || '') as WebhookDeliveryStatus | '',
        limit: 50,
      });
      setDeliveries(res.deliveries);
    } catch (err) {
      notifyError(extractErrorMessage(err, 'Не удалось обновить журнал доставок'));
    }
  }, []);

  const toggleNewEvent = (ev: OutgoingWebhookEventType, checked: boolean) => {
    setNewEvents((prev) => {
      if (checked) {
        return prev.includes(ev) ? prev : [...prev, ev];
      }
      return prev.filter((item) => item !== ev);
    });
  };

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newUrl.trim()) {
      notifyError('Укажите название и URL получателя webhook');
      return;
    }
    if (newEvents.length === 0) {
      notifyError('Выберите хотя бы одно событие для подписки');
      return;
    }
    setCreatingWebhook(true);
    try {
      const timeoutMs = Math.max(1000, Math.min(15000, Number(newTimeoutMs) || 5000));
      const maxRetries = Math.max(0, Math.min(10, Number(newMaxRetries) || 5));
      const res = await apiV1.createOutgoingWebhook({
        name: newName.trim(),
        url: newUrl.trim(),
        events: newEvents,
        timeoutMs,
        maxRetries,
        enabled: true,
      });
      setWebhooks((prev) => [res.webhook, ...prev]);
      setRevealedSecret({
        webhookName: res.webhook.name,
        secret: res.signingSecret,
        mode: 'created',
      });
      setCopiedSecret(false);
      setNewName('');
      setNewUrl('');
      notifySuccess(`Webhook «${res.webhook.name}» создан`);
    } catch (err) {
      notifyError(extractErrorMessage(err, 'Ошибка создания webhook'));
    } finally {
      setCreatingWebhook(false);
    }
  };

  const handleToggleWebhookEnabled = async (wh: OutgoingWebhookRecord, enabled: boolean) => {
    setBusyWebhookId(wh.id);
    try {
      const res = await apiV1.updateOutgoingWebhook(wh.id, { enabled });
      setWebhooks((prev) => prev.map((item) => (item.id === wh.id ? res.webhook : item)));
      notifySuccess(enabled ? `Webhook «${wh.name}» включён` : `Webhook «${wh.name}» приостановлен`);
    } catch (err) {
      notifyError(extractErrorMessage(err, 'Не удалось обновить статус webhook'));
    } finally {
      setBusyWebhookId(null);
    }
  };

  const handleTestWebhook = async (wh: OutgoingWebhookRecord) => {
    setBusyWebhookId(wh.id);
    try {
      const res = await apiV1.testOutgoingWebhook(wh.id);
      setDeliveries((prev) => [res.delivery, ...prev.slice(0, 49)]);
      const whRes = await apiV1.listOutgoingWebhooks();
      setWebhooks(whRes.webhooks);
      if (res.delivery.status === 'delivered') {
        notifySuccess(
          `Тестовый ping доставлен (${res.delivery.httpStatus ?? 200}, ${res.delivery.durationMs ?? 0} мс)`,
        );
      } else {
        notifyError(
          res.delivery.errorMessage ||
            `Тестовый ping не доставлен (HTTP ${res.delivery.httpStatus ?? 'ERR'})`,
        );
      }
    } catch (err) {
      notifyError(extractErrorMessage(err, 'Не удалось отправить тестовый webhook'));
    } finally {
      setBusyWebhookId(null);
    }
  };

  const handleRotateSecret = async (wh: OutgoingWebhookRecord) => {
    setBusyWebhookId(wh.id);
    try {
      const res = await apiV1.updateOutgoingWebhook(wh.id, { rotateSecret: true });
      setWebhooks((prev) => prev.map((item) => (item.id === wh.id ? res.webhook : item)));
      if (res.rotatedSecret) {
        setRevealedSecret({
          webhookName: res.webhook.name,
          secret: res.rotatedSecret,
          mode: 'rotated',
        });
        setCopiedSecret(false);
      }
      notifySuccess(`Секрет подписи HMAC для «${wh.name}» обновлён`);
    } catch (err) {
      notifyError(extractErrorMessage(err, 'Не удалось выполнить ротацию секрета'));
    } finally {
      setBusyWebhookId(null);
    }
  };

  const handleDeleteWebhook = async (wh: OutgoingWebhookRecord) => {
    setBusyWebhookId(wh.id);
    try {
      await apiV1.deleteOutgoingWebhook(wh.id);
      setWebhooks((prev) => prev.filter((item) => item.id !== wh.id));
      setDeliveries((prev) => prev.filter((d) => d.webhookId !== wh.id));
      setConfirmDeleteWebhookId(null);
      notifySuccess(`Webhook «${wh.name}» удалён`);
    } catch (err) {
      notifyError(extractErrorMessage(err, 'Не удалось удалить webhook'));
    } finally {
      setBusyWebhookId(null);
    }
  };

  const handleReplayDelivery = async (delivery: WebhookDeliveryRecord) => {
    setReplayingDeliveryId(delivery.id);
    try {
      const res = await apiV1.replayWebhookDelivery(delivery.id);
      setDeliveries((prev) => prev.map((d) => (d.id === delivery.id ? res.delivery : d)));
      const whRes = await apiV1.listOutgoingWebhooks();
      setWebhooks(whRes.webhooks);
      if (res.delivery.status === 'delivered') {
        notifySuccess(
          `Повторная доставка успешна (HTTP ${res.delivery.httpStatus ?? 200}, ${res.delivery.durationMs ?? 0} мс)`,
        );
      } else {
        notifyError(res.delivery.errorMessage || 'Повторная доставка завершилась ошибкой');
      }
    } catch (err) {
      notifyError(extractErrorMessage(err, 'Не удалось повторить доставку'));
    } finally {
      setReplayingDeliveryId(null);
    }
  };

  const handleCopySecret = async () => {
    if (!revealedSecret) return;
    try {
      await navigator.clipboard.writeText(revealedSecret.secret);
      setCopiedSecret(true);
      notifySuccess('Секретный ключ скопирован в буфер обмена');
    } catch {
      notifyError('Не удалось скопировать ключ автоматически');
    }
  };

  const handleSavePosConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPosConfig(true);
    try {
      const res = await apiV1.savePosSyncConfig({
        provider: posForm.provider,
        enabled: posForm.provider === 'none' ? false : posForm.enabled,
        autoPushOnNewOrder: posForm.autoPushOnNewOrder,
        autoPushOnPaid: posForm.autoPushOnPaid,
        apiBaseUrl: posForm.apiBaseUrl.trim(),
        organizationId: posForm.organizationId.trim(),
        terminalGroupId: posForm.terminalGroupId.trim(),
        defaultPaymentCode: posForm.defaultPaymentCode.trim() || '1',
        secretKey: posForm.secretKey.trim() || undefined,
        clearSecret: posForm.clearSecret,
      });
      syncPosFormFromConfig(res.config);
      const freshOverview = await apiV1.getPosSyncOverview();
      setPosOverview(freshOverview);
      notifySuccess('Настройки POS-синхронизации сохранены');
    } catch (err) {
      notifyError(extractErrorMessage(err, 'Не удалось сохранить настройки POS'));
    } finally {
      setSavingPosConfig(false);
    }
  };

  const activePosProvider: 'iiko' | 'frontpad' =
    posForm.provider === 'frontpad' ? 'frontpad' : 'iiko';

  const mappingByProductId = useMemo(() => {
    const map = new Map<string, PosSkuMappingRecord>();
    if (!posOverview) return map;
    for (const m of posOverview.mappings) {
      if (m.provider === activePosProvider) {
        map.set(m.productId, m);
      }
    }
    return map;
  }, [posOverview, activePosProvider]);

  const handleSaveSkuMapping = async (productId: string) => {
    const sku = (skuDrafts[productId] ?? '').trim();
    if (!sku) {
      notifyError('Введите внешний SKU / артикул в POS');
      return;
    }
    setSavingSkuProductId(productId);
    try {
      await apiV1.upsertPosSkuMapping({
        provider: activePosProvider,
        productId,
        externalSku: sku,
        syncEnabled: true,
      });
      const fresh = await apiV1.getPosSyncOverview();
      setPosOverview(fresh);
      notifySuccess('Сопоставление SKU сохранено');
    } catch (err) {
      notifyError(extractErrorMessage(err, 'Не удалось сохранить SKU'));
    } finally {
      setSavingSkuProductId(null);
    }
  };

  const handleDeleteSkuMapping = async (mapping: PosSkuMappingRecord) => {
    setDeletingMappingId(mapping.id);
    try {
      await apiV1.deletePosSkuMapping(mapping.id);
      setSkuDrafts((prev) => {
        const next = { ...prev };
        delete next[mapping.productId];
        return next;
      });
      const fresh = await apiV1.getPosSyncOverview();
      setPosOverview(fresh);
      notifySuccess('Сопоставление SKU удалено');
    } catch (err) {
      notifyError(extractErrorMessage(err, 'Не удалось удалить сопоставление SKU'));
    } finally {
      setDeletingMappingId(null);
    }
  };

  const handlePushOrder = async (orderId: string) => {
    if (!orderId) {
      notifyError('Выберите заказ для отправки в POS');
      return;
    }
    setPushingOrderId(orderId);
    try {
      const res = await apiV1.pushOrderToPos(orderId);
      const fresh = await apiV1.getPosSyncOverview();
      setPosOverview(fresh);
      if (res.record.status === 'synced') {
        notifySuccess(
          `Заказ ${res.record.orderNumber} отправлен в POS (${res.record.externalOrderId || 'OK'})`,
        );
      } else {
        notifyError(res.record.errorMessage || 'POS отклонил заказ');
      }
    } catch (err) {
      const fresh = await apiV1.getPosSyncOverview().catch(() => null);
      if (fresh) setPosOverview(fresh);
      notifyError(extractErrorMessage(err, 'Ошибка отправки заказа в POS'));
    } finally {
      setPushingOrderId(null);
    }
  };

  const recentOrderOptions = useMemo(
    () =>
      orders.slice(0, 30).map((ord) => ({
        value: ord.id,
        label: `${ord.orderNumber} · ${ord.customerName} · ${ord.total} ₽ (${ord.status})`,
      })),
    [orders],
  );

  const mappedCoveragePercent = posOverview?.coverage.coveragePercent ?? 0;

  return (
    <section
      className="flex flex-col gap-5 rounded-2xl p-5"
      style={{
        backgroundColor: 'var(--restavo-surface)',
        border: '1px solid var(--restavo-border)',
      }}
    >
      {/* Header & Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-accent)',
            }}
          >
            <PlugCircleIcon size={20} />
          </div>
          <div>
            <h2 className="text-base font-bold" style={{ color: 'var(--restavo-heading)' }}>
              Исходящие Webhooks и POS-синхронизация
            </h2>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--restavo-muted)' }}>
              HMAC-SHA256 подпись событий, защита от SSRF, ретраи доставки и интеграция кассы iiko / Frontpad
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-xl p-1"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
            }}
          >
            <button
              type="button"
              onClick={() => setActiveTab('webhooks')}
              className="h-8 rounded-lg px-3 text-xs font-semibold transition-all"
              style={
                activeTab === 'webhooks'
                  ? {
                      backgroundColor: 'var(--restavo-accent)',
                      color: 'var(--restavo-accent-contrast)',
                    }
                  : { color: 'var(--restavo-muted)' }
              }
            >
              Webhooks ({webhooks.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('pos')}
              className="h-8 rounded-lg px-3 text-xs font-semibold transition-all"
              style={
                activeTab === 'pos'
                  ? {
                      backgroundColor: 'var(--restavo-accent)',
                      color: 'var(--restavo-accent-contrast)',
                    }
                  : { color: 'var(--restavo-muted)' }
              }
            >
              POS-синхронизация ({posOverview?.config.provider === 'none' ? 'выкл' : posOverview?.config.provider ?? 'выкл'})
            </button>
          </div>

          <button
            type="button"
            onClick={() => void loadAll(deliveryStatusFilter)}
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-opacity hover:opacity-85 disabled:opacity-50"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
          >
            <RefreshCircleIcon size={15} className={loading ? 'animate-spin' : ''} />
            <span>Обновить</span>
          </button>
        </div>
      </div>

      {/* ================= WEBHOOKS TAB ================= */}
      {activeTab === 'webhooks' && (
        <div className="flex flex-col gap-5">
          {/* One-time Secret Reveal Banner */}
          {revealedSecret && (
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl p-4"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--restavo-accent) 10%, var(--restavo-section))',
                border: '1px solid color-mix(in srgb, var(--restavo-accent) 35%, var(--restavo-border))',
              }}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-xs font-bold" style={{ color: 'var(--restavo-heading)' }}>
                  <ShieldKeyholeIcon size={16} style={{ color: 'var(--restavo-accent)' }} />
                  <span>
                    {revealedSecret.mode === 'created'
                      ? `Секретный ключ подписи для «${revealedSecret.webhookName}» (показывается один раз)`
                      : `Новый ключ подписи после ротации для «${revealedSecret.webhookName}»`}
                  </span>
                </div>
                <p className="mt-1 font-mono-tabular break-all text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  {revealedSecret.secret}
                </p>
                <p className="mt-1 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Проверяйте заголовок <span className="font-mono-tabular">X-Restavo-Signature</span> (HMAC-SHA256 от{' '}
                  <span className="font-mono-tabular">{'<X-Restavo-Timestamp>.<rawBody>'}</span>).
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopySecret()}
                  className="inline-flex h-9 items-center rounded-xl px-3.5 text-xs font-semibold transition-opacity hover:opacity-90"
                  style={{
                    backgroundColor: 'var(--restavo-accent)',
                    color: 'var(--restavo-accent-contrast)',
                  }}
                >
                  {copiedSecret ? 'Скопировано' : 'Скопировать ключ'}
                </button>
                <button
                  type="button"
                  onClick={() => setRevealedSecret(null)}
                  className="inline-flex h-9 items-center rounded-xl px-3 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-muted)',
                  }}
                >
                  Скрыть
                </button>
              </div>
            </div>
          )}

          {/* Create Webhook Form */}
          <form
            onSubmit={handleCreateWebhook}
            className="flex flex-col gap-4 rounded-xl p-4"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
            }}
          >
            <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--restavo-muted)' }}>
              Новая подписка на события
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="md:col-span-3">
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                  Название
                </label>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Напр., CRM-коннектор"
                  className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <div className="md:col-span-5">
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                  URL получателя (HTTPS)
                </label>
                <input
                  type="url"
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  placeholder="https://api.example.com/webhooks/restavo"
                  className="h-9 w-full rounded-xl px-3 font-mono-tabular text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <div className="md:col-span-2">
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                  Таймаут (мс)
                </label>
                <NumericInput
                  min={1000}
                  max={15000}
                  step={500}
                  value={newTimeoutMs}
                  onChange={(e) => setNewTimeoutMs(e.target.value)}
                  className="h-9 w-full rounded-xl px-3 font-mono-tabular text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <div className="md:col-span-2">
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                  Повторы
                </label>
                <NumericInput
                  min={0}
                  max={10}
                  value={newMaxRetries}
                  onChange={(e) => setNewMaxRetries(e.target.value)}
                  className="h-9 w-full rounded-xl px-3 font-mono-tabular text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
            </div>

            <div>
              <div className="mb-2 text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                Подписанные события
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {ALL_WEBHOOK_EVENTS.map((ev) => (
                  <ThemedCheckbox
                    key={ev.id}
                    checked={newEvents.includes(ev.id)}
                    onChange={(checked) => toggleNewEvent(ev.id, checked)}
                    label={<span className="font-mono-tabular text-xs">{ev.label}</span>}
                    description={ev.hint}
                  />
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Приватные подсети и localhost автоматически блокируются SSRF-фильтром.
              </span>
              <button
                type="submit"
                disabled={creatingWebhook}
                className="inline-flex h-9 items-center rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-accent)',
                  color: 'var(--restavo-accent-contrast)',
                }}
              >
                {creatingWebhook ? 'Создаём…' : 'Добавить webhook'}
              </button>
            </div>
          </form>

          {/* Registered Webhooks List */}
          <div className="flex flex-col gap-3">
            <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--restavo-muted)' }}>
              Активные подписки ({webhooks.length})
            </div>

            {webhooks.length === 0 ? (
              <div
                className="rounded-xl px-4 py-6 text-center text-xs"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px dashed var(--restavo-border)',
                  color: 'var(--restavo-muted)',
                }}
              >
                Исходящие webhooks ещё не настроены. Добавьте endpoint выше, чтобы получать события заказов в реальном времени.
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {webhooks.map((wh) => {
                  const isBusy = busyWebhookId === wh.id;
                  const isConfirmingDelete = confirmDeleteWebhookId === wh.id;
                  return (
                    <div
                      key={wh.id}
                      className="flex flex-col gap-3 rounded-xl p-4"
                      style={{
                        backgroundColor: 'var(--restavo-section)',
                        border: '1px solid var(--restavo-border)',
                      }}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                              {wh.name}
                            </span>
                            {wh.lastStatusCode !== null && (
                              <span
                                className="rounded-md px-2 py-0.5 font-mono-tabular text-[11px] font-semibold"
                                style={{
                                  backgroundColor:
                                    wh.lastStatusCode >= 200 && wh.lastStatusCode < 300
                                      ? 'rgba(5,150,105,0.12)'
                                      : 'rgba(220,38,38,0.12)',
                                  color:
                                    wh.lastStatusCode >= 200 && wh.lastStatusCode < 300
                                      ? '#059669'
                                      : '#DC2626',
                                }}
                              >
                                HTTP {wh.lastStatusCode}
                              </span>
                            )}
                            {wh.consecutiveFailures > 0 && (
                              <span
                                className="rounded-md px-2 py-0.5 font-mono-tabular text-[11px] font-semibold"
                                style={{
                                  backgroundColor: 'rgba(217,119,6,0.12)',
                                  color: '#D97706',
                                }}
                              >
                                Ошибок подряд: {wh.consecutiveFailures}
                              </span>
                            )}
                          </div>
                          <div
                            className="mt-1 break-all font-mono-tabular text-xs"
                            style={{ color: 'var(--restavo-muted)' }}
                          >
                            {wh.url}
                          </div>
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            {wh.events.map((ev) => (
                              <span
                                key={ev}
                                className="rounded-md px-2 py-0.5 font-mono-tabular text-[11px]"
                                style={{
                                  backgroundColor: 'var(--restavo-surface)',
                                  border: '1px solid var(--restavo-border)',
                                  color: 'var(--restavo-heading)',
                                }}
                              >
                                {ev}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center gap-3">
                          <Switch
                            checked={wh.enabled}
                            disabled={isBusy}
                            onChange={(e) => void handleToggleWebhookEnabled(wh, e.currentTarget.checked)}
                            size="sm"
                            aria-label={`Включить webhook ${wh.name}`}
                          />
                        </div>
                      </div>

                      <div
                        className="flex flex-wrap items-center justify-between gap-2 pt-3"
                        style={{ borderTop: '1px solid var(--restavo-border)' }}
                      >
                        <div className="flex flex-wrap items-center gap-3 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          <span>
                            Ключ: <strong className="font-mono-tabular">{wh.secretPreview || 'скрыт'}</strong>
                          </span>
                          <span className="font-mono-tabular">
                            Таймаут: {wh.timeoutMs} мс · Повторы: {wh.maxRetries}
                          </span>
                          {wh.lastDeliveredAt && <span>Последняя доставка: {wh.lastDeliveredAt}</span>}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleTestWebhook(wh)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-opacity hover:opacity-85 disabled:opacity-50"
                            style={{
                              backgroundColor: 'var(--restavo-surface)',
                              border: '1px solid var(--restavo-border)',
                              color: 'var(--restavo-heading)',
                            }}
                          >
                            <RefreshCircleIcon size={14} className={isBusy ? 'animate-spin' : ''} />
                            <span>Тест</span>
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRotateSecret(wh)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-opacity hover:opacity-85 disabled:opacity-50"
                            style={{
                              backgroundColor: 'var(--restavo-surface)',
                              border: '1px solid var(--restavo-border)',
                              color: 'var(--restavo-heading)',
                            }}
                          >
                            <ShieldKeyholeIcon size={14} />
                            <span>Ротация ключа</span>
                          </button>

                          {isConfirmingDelete ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDeleteWebhook(wh)}
                                className="inline-flex h-8 items-center rounded-lg px-3 text-xs font-semibold"
                                style={{
                                  backgroundColor: '#DC2626',
                                  color: '#FFFFFF',
                                }}
                              >
                                Подтвердить
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteWebhookId(null)}
                                className="inline-flex h-8 items-center rounded-lg px-2.5 text-xs font-semibold"
                                style={{
                                  backgroundColor: 'var(--restavo-surface)',
                                  border: '1px solid var(--restavo-border)',
                                  color: 'var(--restavo-muted)',
                                }}
                              >
                                Отмена
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteWebhookId(wh.id)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition-opacity hover:opacity-85 disabled:opacity-50"
                              style={{
                                backgroundColor: 'rgba(220,38,38,0.08)',
                                color: '#DC2626',
                              }}
                            >
                              <TrashBinTrashIcon size={14} />
                              <span>Удалить</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Delivery Log */}
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--restavo-muted)' }}>
                Журнал доставок ({deliveries.length})
              </div>
              <div className="w-56">
                <ThemedSelect
                  size="sm"
                  ariaLabel="Фильтр доставок по статусу"
                  value={deliveryStatusFilter}
                  onChange={(val) => void reloadDeliveries(val)}
                  options={DELIVERY_FILTER_OPTIONS}
                />
              </div>
            </div>

            {deliveries.length === 0 ? (
              <div
                className="rounded-xl px-4 py-5 text-center text-xs"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px dashed var(--restavo-border)',
                  color: 'var(--restavo-muted)',
                }}
              >
                Записей доставок по выбранному фильтру пока нет.
              </div>
            ) : (
              <div
                className="overflow-x-auto rounded-xl"
                style={{
                  border: '1px solid var(--restavo-border)',
                  backgroundColor: 'var(--restavo-section)',
                }}
              >
                <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--restavo-border)' }}>
                      <th className="px-3.5 py-2.5 font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                        Событие / Подписка
                      </th>
                      <th className="px-3.5 py-2.5 font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                        Статус
                      </th>
                      <th className="px-3.5 py-2.5 font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                        HTTP / Латентность
                      </th>
                      <th className="px-3.5 py-2.5 font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                        Попытки / Время
                      </th>
                      <th className="px-3.5 py-2.5 text-right font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                        Действие
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {deliveries.map((d) => {
                      const meta = DELIVERY_STATUS_META[d.status];
                      const isReplaying = replayingDeliveryId === d.id;
                      return (
                        <tr
                          key={d.id}
                          style={{ borderBottom: '1px solid var(--restavo-border)' }}
                        >
                          <td className="px-3.5 py-2.5">
                            <div className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                              {d.eventType}
                            </div>
                            <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                              {d.webhookName || d.webhookId}
                            </div>
                            {d.errorMessage && (
                              <div className="mt-0.5 max-w-xs truncate text-[11px]" style={{ color: '#DC2626' }}>
                                {d.errorMessage}
                              </div>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <span
                              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold"
                              style={{
                                backgroundColor: `color-mix(in srgb, ${meta.color} 12%, transparent)`,
                                color: meta.color,
                              }}
                            >
                              {d.status === 'delivered' ? (
                                <CheckCircleIcon size={12} />
                              ) : d.status === 'dead' ? (
                                <CloseCircleIcon size={12} />
                              ) : null}
                              {meta.label}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5 font-mono-tabular" style={{ color: 'var(--restavo-heading)' }}>
                            {d.httpStatus !== null ? `HTTP ${d.httpStatus}` : '—'}
                            {d.durationMs !== null ? ` · ${d.durationMs} мс` : ''}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <div className="font-mono-tabular" style={{ color: 'var(--restavo-heading)' }}>
                              Попыток: {d.attemptCount}
                            </div>
                            <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                              {d.deliveredAt || d.createdAt}
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5 text-right">
                            <button
                              type="button"
                              disabled={isReplaying}
                              onClick={() => void handleReplayDelivery(d)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition-opacity hover:opacity-85 disabled:opacity-50"
                              style={{
                                backgroundColor: 'var(--restavo-surface)',
                                border: '1px solid var(--restavo-border)',
                                color: 'var(--restavo-heading)',
                              }}
                            >
                              <RefreshCircleIcon size={13} className={isReplaying ? 'animate-spin' : ''} />
                              <span>Повторить</span>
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
        </div>
      )}

      {/* ================= POS SYNC TAB ================= */}
      {activeTab === 'pos' && (
        <div className="flex flex-col gap-5">
          {/* POS Config Card */}
          <form
            onSubmit={handleSavePosConfig}
            className="flex flex-col gap-4 rounded-xl p-4"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--restavo-muted)' }}>
                  Конфигурация кассовой системы (POS)
                </div>
                {posOverview?.config.updatedAt && (
                  <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Обновлено: {posOverview.config.updatedAt}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                <span className="text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                  Интеграция активна
                </span>
                <Switch
                  checked={posForm.provider !== 'none' && posForm.enabled}
                  disabled={posForm.provider === 'none'}
                  onChange={(e) => setPosForm((p) => ({ ...p, enabled: e.currentTarget.checked }))}
                  size="sm"
                  aria-label="Включить интеграцию POS"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="md:col-span-4">
                <ThemedSelect
                  label="Провайдер POS"
                  size="sm"
                  value={posForm.provider}
                  onChange={(val) =>
                    setPosForm((p) => ({
                      ...p,
                      provider: val as PosSyncProvider,
                      enabled: val === 'none' ? false : p.enabled,
                    }))
                  }
                  options={POS_PROVIDER_OPTIONS}
                />
              </div>

              <div className="md:col-span-5">
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                  Base API URL
                </label>
                <input
                  type="url"
                  value={posForm.apiBaseUrl}
                  onChange={(e) => setPosForm((p) => ({ ...p, apiBaseUrl: e.target.value }))}
                  placeholder={
                    posForm.provider === 'frontpad'
                      ? 'https://app.frontpad.ru/api/index.php?new_order'
                      : 'https://api-ru.iiko.services/api/1/deliveries/create'
                  }
                  className="h-9 w-full rounded-xl px-3 font-mono-tabular text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <div className="md:col-span-3">
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                  Код оплаты по умолчанию
                </label>
                <input
                  type="text"
                  value={posForm.defaultPaymentCode}
                  onChange={(e) => setPosForm((p) => ({ ...p, defaultPaymentCode: e.target.value }))}
                  placeholder="1"
                  className="h-9 w-full rounded-xl px-3 font-mono-tabular text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <div className="md:col-span-4">
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                  Organization ID (iiko)
                </label>
                <input
                  type="text"
                  value={posForm.organizationId}
                  onChange={(e) => setPosForm((p) => ({ ...p, organizationId: e.target.value }))}
                  placeholder="UUID организации"
                  className="h-9 w-full rounded-xl px-3 font-mono-tabular text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <div className="md:col-span-4">
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                  Terminal Group ID (iiko)
                </label>
                <input
                  type="text"
                  value={posForm.terminalGroupId}
                  onChange={(e) => setPosForm((p) => ({ ...p, terminalGroupId: e.target.value }))}
                  placeholder="UUID терминальной группы"
                  className="h-9 w-full rounded-xl px-3 font-mono-tabular text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>

              <div className="md:col-span-4">
                <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--restavo-heading)' }}>
                  API-ключ / Secret ({posOverview?.config.hasSecret ? `сохранён: ${posOverview.config.secretPreview}` : 'не задан'})
                </label>
                <input
                  type="password"
                  value={posForm.secretKey}
                  onChange={(e) => setPosForm((p) => ({ ...p, secretKey: e.target.value, clearSecret: false }))}
                  placeholder={posOverview?.config.hasSecret ? 'Оставьте пустым, чтобы не менять' : 'Введите секрет API'}
                  className="h-9 w-full rounded-xl px-3 font-mono-tabular text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
              <div className="flex flex-wrap items-center gap-5">
                <div className="flex items-center gap-2">
                  <Switch
                    checked={posForm.autoPushOnNewOrder}
                    onChange={(e) => setPosForm((p) => ({ ...p, autoPushOnNewOrder: e.currentTarget.checked }))}
                    size="sm"
                    aria-label="Автоотправка при новом заказе"
                  />
                  <span className="text-xs" style={{ color: 'var(--restavo-heading)' }}>
                    Автоотправка при новом заказе
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <Switch
                    checked={posForm.autoPushOnPaid}
                    onChange={(e) => setPosForm((p) => ({ ...p, autoPushOnPaid: e.currentTarget.checked }))}
                    size="sm"
                    aria-label="Автоотправка после оплаты"
                  />
                  <span className="text-xs" style={{ color: 'var(--restavo-heading)' }}>
                    Автоотправка после онлайн-оплаты
                  </span>
                </div>

                {posOverview?.config.hasSecret && (
                  <ThemedCheckbox
                    checked={posForm.clearSecret}
                    onChange={(checked) => setPosForm((p) => ({ ...p, clearSecret: checked }))}
                    label="Очистить сохранённый ключ"
                  />
                )}
              </div>

              <button
                type="submit"
                disabled={savingPosConfig}
                className="inline-flex h-9 items-center rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-accent)',
                  color: 'var(--restavo-accent-contrast)',
                }}
              >
                {savingPosConfig ? 'Сохраняем…' : 'Сохранить настройки POS'}
              </button>
            </div>
          </form>

          {/* SKU Mapping Table */}
          <div
            className="flex flex-col gap-3 rounded-xl p-4"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--restavo-muted)' }}>
                  Сопоставление SKU меню ({activePosProvider.toUpperCase()})
                </div>
                <div className="mt-0.5 text-xs" style={{ color: 'var(--restavo-heading)' }}>
                  Сопоставлено{' '}
                  <strong className="font-mono-tabular">
                    {posOverview?.coverage.mappedProducts ?? 0} из {posOverview?.coverage.totalProducts ?? products.length}
                  </strong>{' '}
                  блюд (<strong className="font-mono-tabular">{mappedCoveragePercent}%</strong>)
                </div>
              </div>
              <div className="w-48">
                <div
                  className="h-2 w-full overflow-hidden rounded-full"
                  style={{ backgroundColor: 'var(--restavo-border)' }}
                >
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${Math.min(100, Math.max(0, mappedCoveragePercent))}%`,
                      backgroundColor: 'var(--restavo-accent)',
                    }}
                  />
                </div>
              </div>
            </div>

            <div
              className="max-h-72 overflow-y-auto rounded-xl"
              style={{
                border: '1px solid var(--restavo-border)',
                backgroundColor: 'var(--restavo-surface)',
              }}
            >
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--restavo-border)' }}>
                    <th className="px-3.5 py-2.5 font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                      Блюдо в каталоге
                    </th>
                    <th className="px-3.5 py-2.5 font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                      Внешний SKU / UUID в {activePosProvider}
                    </th>
                    <th className="px-3.5 py-2.5 text-right font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                      Действие
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((prod) => {
                    const existing = mappingByProductId.get(prod.id);
                    const draft = skuDrafts[prod.id] ?? existing?.externalSku ?? '';
                    const isSaving = savingSkuProductId === prod.id;
                    const isDeleting = existing ? deletingMappingId === existing.id : false;
                    return (
                      <tr key={prod.id} style={{ borderBottom: '1px solid var(--restavo-border)' }}>
                        <td className="px-3.5 py-2">
                          <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                            {prod.name}
                          </div>
                          <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            {prod.price} ₽ · ID: {prod.id}
                          </div>
                        </td>
                        <td className="px-3.5 py-2">
                          <input
                            type="text"
                            value={draft}
                            onChange={(e) =>
                              setSkuDrafts((prev) => ({ ...prev, [prod.id]: e.target.value }))
                            }
                            placeholder={activePosProvider === 'frontpad' ? 'Артикул, напр. 1042' : 'UUID товара в iiko'}
                            className="h-8 w-full max-w-xs rounded-lg px-2.5 font-mono-tabular text-xs outline-none"
                            style={{
                              backgroundColor: 'var(--restavo-section)',
                              border: '1px solid var(--restavo-border)',
                              color: 'var(--restavo-heading)',
                            }}
                          />
                        </td>
                        <td className="px-3.5 py-2 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isSaving || !draft.trim()}
                              onClick={() => void handleSaveSkuMapping(prod.id)}
                              className="inline-flex h-8 items-center rounded-lg px-3 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-45"
                              style={{
                                backgroundColor: 'var(--restavo-accent)',
                                color: 'var(--restavo-accent-contrast)',
                              }}
                            >
                              {isSaving ? '…' : 'Сохранить'}
                            </button>
                            {existing && (
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => void handleDeleteSkuMapping(existing)}
                                className="inline-flex h-8 items-center rounded-lg px-2 text-xs font-semibold"
                                style={{
                                  backgroundColor: 'rgba(220,38,38,0.08)',
                                  color: '#DC2626',
                                }}
                                aria-label={`Удалить SKU для ${prod.name}`}
                              >
                                <TrashBinTrashIcon size={14} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Manual Push & Sync Logs */}
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--restavo-muted)' }}>
                Диагностика и журнал синхронизации заказов ({posOverview?.syncLogs.length ?? 0})
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-72">
                  <ThemedSelect
                    size="sm"
                    ariaLabel="Выберите заказ для отправки в POS"
                    placeholder="Выберите заказ…"
                    value={selectedOrderId}
                    onChange={(val) => setSelectedOrderId(val)}
                    options={recentOrderOptions}
                    searchable
                  />
                </div>
                <button
                  type="button"
                  disabled={!selectedOrderId || pushingOrderId !== null}
                  onClick={() => void handlePushOrder(selectedOrderId)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-45"
                  style={{
                    backgroundColor: 'var(--restavo-accent)',
                    color: 'var(--restavo-accent-contrast)',
                  }}
                >
                  <RefreshCircleIcon
                    size={14}
                    className={pushingOrderId === selectedOrderId ? 'animate-spin' : ''}
                  />
                  <span>Отправить заказ в POS</span>
                </button>
              </div>
            </div>

            {!posOverview || posOverview.syncLogs.length === 0 ? (
              <div
                className="rounded-xl px-4 py-5 text-center text-xs"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px dashed var(--restavo-border)',
                  color: 'var(--restavo-muted)',
                }}
              >
                Отправок заказов в POS ещё не было. Выберите заказ выше и нажмите «Отправить заказ в POS» для проверки.
              </div>
            ) : (
              <div
                className="overflow-x-auto rounded-xl"
                style={{
                  border: '1px solid var(--restavo-border)',
                  backgroundColor: 'var(--restavo-section)',
                }}
              >
                <table className="w-full min-w-[660px] border-collapse text-left text-xs">
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--restavo-border)' }}>
                      <th className="px-3.5 py-2.5 font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                        Заказ / Провайдер
                      </th>
                      <th className="px-3.5 py-2.5 font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                        Статус
                      </th>
                      <th className="px-3.5 py-2.5 font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                        Внешний ID / Ошибка
                      </th>
                      <th className="px-3.5 py-2.5 font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                        Попытки
                      </th>
                      <th className="px-3.5 py-2.5 text-right font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                        Действие
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {posOverview.syncLogs.map((log: PosOrderSyncRecord) => {
                      const meta = POS_STATUS_META[log.status];
                      const isPushing = pushingOrderId === log.orderId;
                      return (
                        <tr key={log.id} style={{ borderBottom: '1px solid var(--restavo-border)' }}>
                          <td className="px-3.5 py-2.5">
                            <div className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                              {log.orderNumber}
                            </div>
                            <div className="text-[11px] uppercase" style={{ color: 'var(--restavo-muted)' }}>
                              {log.provider}
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5">
                            <span
                              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold"
                              style={{
                                backgroundColor: `color-mix(in srgb, ${meta.color} 12%, transparent)`,
                                color: meta.color,
                              }}
                            >
                              {log.status === 'synced' ? (
                                <CheckCircleIcon size={12} />
                              ) : log.status === 'failed' ? (
                                <CloseCircleIcon size={12} />
                              ) : null}
                              {meta.label}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5">
                            {log.externalOrderId ? (
                              <div className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                                {log.externalOrderId}
                              </div>
                            ) : null}
                            {log.errorMessage ? (
                              <div className="max-w-sm text-[11px]" style={{ color: '#DC2626' }}>
                                {log.errorMessage}
                              </div>
                            ) : null}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <div className="font-mono-tabular" style={{ color: 'var(--restavo-heading)' }}>
                              {log.attemptCount}
                            </div>
                            <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                              {log.syncedAt || log.createdAt}
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5 text-right">
                            <button
                              type="button"
                              disabled={isPushing}
                              onClick={() => void handlePushOrder(log.orderId)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition-opacity hover:opacity-85 disabled:opacity-50"
                              style={{
                                backgroundColor: 'var(--restavo-surface)',
                                border: '1px solid var(--restavo-border)',
                                color: 'var(--restavo-heading)',
                              }}
                            >
                              <RefreshCircleIcon size={13} className={isPushing ? 'animate-spin' : ''} />
                              <span>Повторить</span>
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
        </div>
      )}
    </section>
  );
}
