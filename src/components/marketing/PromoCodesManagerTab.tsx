import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Drawer, Switch } from '@mantine/core';
import {
  AddCircleIcon,
  BoltCircleIcon,
  CheckCircleIcon,
  CopyIcon,
  DownloadMinimalisticIcon,
  GiftIcon,
  HistoryIcon,
  LinkRoundIcon,
  MagnifierIcon,
  PauseCircleIcon,
  PlayCircleIcon,
  RefreshCircleIcon,
  TicketSaleIcon,
  TrashBinTrashIcon,
  UploadMinimalisticIcon,
} from '../icons/SolarIcons';
import { ThemedSelect } from '../ui/ThemedSelect';
import { apiV1 } from '../../api/client';
import type {
  PersonalOfferPolicyConfig,
  PromoCodeKind,
  PromoCodeRecord,
  PromoCodeReservationRecord,
  PromoCodeStatus,
  PromotionWithStats,
} from '../../types/domain';

interface PromoCodesManagerTabProps {
  promotions: PromotionWithStats[];
  notifySuccess: (title: string, description?: string) => void;
  notifyInfo: (title: string, description?: string) => void;
}

const KIND_LABELS: Record<PromoCodeKind, string> = {
  public: 'Публичный',
  private: 'Скрытый',
  personal: 'Персональный',
  single_use: 'Одноразовый',
  partner: 'Партнёрский / UTM',
};

const STATUS_META: Record<PromoCodeStatus, { label: string; color: string }> = {
  active: { label: 'Активен', color: '#059669' },
  paused: { label: 'На паузе', color: '#D97706' },
  exhausted: { label: 'Исчерпан', color: '#DC2626' },
  expired: { label: 'Истёк', color: 'var(--restavo-muted)' },
  archived: { label: 'Архив', color: 'var(--restavo-muted)' },
};

const RESERVATION_STATUS_META: Record<
  PromoCodeReservationRecord['status'],
  { label: string; color: string }
> = {
  held: { label: 'В резерве', color: '#D97706' },
  redeemed: { label: 'Применён', color: '#059669' },
  released: { label: 'Освобождён', color: 'var(--restavo-muted)' },
};

const DEFAULT_POLICY: PersonalOfferPolicyConfig = {
  firstOrderEnabled: true,
  firstOrderPromotionId: undefined,
  firstOrderAllowedCountedStatuses: ['NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY', 'DELIVERED'],
  firstOrderRequireVerifiedIdentity: true,
  birthdayEnabled: true,
  birthdayPromotionId: undefined,
  birthdayDaysBefore: 3,
  birthdayDaysAfter: 3,
  birthdayRequireVerifiedIdentity: true,
  birthdayLockDaysAfterClaim: 300,
};

export function PromoCodesManagerTab({
  promotions,
  notifySuccess,
  notifyInfo,
}: PromoCodesManagerTabProps) {
  const [codes, setCodes] = useState<PromoCodeRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [promoFilter, setPromoFilter] = useState<string>('all');

  // Create single code form
  const [mode, setMode] = useState<'single' | 'batch'>('single');
  const [selectedPromoId, setSelectedPromoId] = useState<string>(promotions[0]?.id ?? '');
  const [codeValue, setCodeValue] = useState('');
  const [kind, setKind] = useState<PromoCodeKind>('single_use');
  const [maxUses, setMaxUses] = useState<string>('1');
  const [maxUsesPerCustomer, setMaxUsesPerCustomer] = useState<string>('1');
  const [partnerName, setPartnerName] = useState('');
  const [utmSource, setUtmSource] = useState('');
  const [utmCampaign, setUtmCampaign] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [batchPrefix, setBatchPrefix] = useState('VIP');
  const [batchCount, setBatchCount] = useState<number>(10);
  const [batchLength, setBatchLength] = useState<number>(6);
  const [creating, setCreating] = useState(false);

  // Import/export
  const [exportBusy, setExportBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Reservations drawer & safe delete confirm
  const [reservationsOpen, setReservationsOpen] = useState(false);
  const [reservationsCode, setReservationsCode] = useState<PromoCodeRecord | null>(null);
  const [reservations, setReservations] = useState<PromoCodeReservationRecord[]>([]);
  const [reservationsLoading, setReservationsLoading] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Personal Offers Policy (ARC-100)
  const [policy, setPolicy] = useState<PersonalOfferPolicyConfig>(DEFAULT_POLICY);
  const [policySaving, setPolicySaving] = useState(false);

  useEffect(() => {
    if (!selectedPromoId && promotions.length > 0) {
      setSelectedPromoId(promotions[0].id);
    }
  }, [promotions, selectedPromoId]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [codesRes, policyRes] = await Promise.all([
        apiV1.listPromoCodes({
          promotionId: promoFilter !== 'all' ? promoFilter : undefined,
          kind: kindFilter !== 'all' ? (kindFilter as PromoCodeKind) : undefined,
          status: statusFilter !== 'all' ? (statusFilter as PromoCodeStatus) : undefined,
          q: search.trim() || undefined,
        }),
        apiV1.getPersonalOfferPolicy().catch(() => ({ policy: DEFAULT_POLICY })),
      ]);
      setCodes(codesRes.promoCodes);
      setPolicy(policyRes.policy);
    } catch (err) {
      notifyInfo(
        'Не удалось загрузить промокоды',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setLoading(false);
    }
  }, [promoFilter, kindFilter, statusFilter, search, notifyInfo]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const promoSelectOptions = useMemo(
    () =>
      promotions.map((p) => ({
        value: p.id,
        label: `${p.title}${p.code ? ` (${p.code})` : ''}`,
      })),
    [promotions],
  );

  const handleCreateSingle = async () => {
    if (!selectedPromoId) {
      notifyInfo('Выберите акцию', 'Промокод должен быть привязан к существующей акции.');
      return;
    }
    const cleanCode = codeValue.trim().toUpperCase();
    if (cleanCode.length < 3) {
      notifyInfo('Введите код', 'Код должен содержать минимум 3 символа.');
      return;
    }
    setCreating(true);
    try {
      const res = await apiV1.createPromoCode({
        promotionId: selectedPromoId,
        code: cleanCode,
        kind,
        maxUses: maxUses.trim() ? Math.max(1, Number(maxUses)) : null,
        maxUsesPerCustomer: maxUsesPerCustomer.trim() ? Math.max(1, Number(maxUsesPerCustomer)) : null,
        partnerName: partnerName.trim() || undefined,
        utmSource: utmSource.trim() || undefined,
        utmCampaign: utmCampaign.trim() || undefined,
        expiresAt: expiresAt.trim() || null,
      });
      setCodes((prev) => [res.promoCode, ...prev]);
      setCodeValue('');
      notifySuccess('Промокод создан', `${res.promoCode.code} (${KIND_LABELS[res.promoCode.kind]})`);
    } catch (err) {
      notifyInfo('Ошибка создания промокода', err instanceof Error ? err.message : undefined);
    } finally {
      setCreating(false);
    }
  };

  const handleBatchGenerate = async () => {
    if (!selectedPromoId) {
      notifyInfo('Выберите акцию', 'Укажите акцию для генерации пакета промокодов.');
      return;
    }
    setCreating(true);
    try {
      const res = await apiV1.batchGeneratePromoCodes({
        promotionId: selectedPromoId,
        prefix: batchPrefix.trim().toUpperCase() || undefined,
        count: Math.max(1, Math.min(500, Math.round(batchCount))),
        length: Math.max(4, Math.min(14, Math.round(batchLength))),
        kind,
        maxUses: kind === 'single_use' ? 1 : maxUses.trim() ? Math.max(1, Number(maxUses)) : null,
        maxUsesPerCustomer: maxUsesPerCustomer.trim() ? Math.max(1, Number(maxUsesPerCustomer)) : null,
        partnerName: partnerName.trim() || undefined,
        utmSource: utmSource.trim() || undefined,
        utmCampaign: utmCampaign.trim() || undefined,
        expiresAt: expiresAt.trim() || null,
      });
      setCodes((prev) => [...res.promoCodes, ...prev]);
      notifySuccess(
        'Пакет промокодов сгенерирован',
        `Создано ${res.count} кодов (партия ${res.batchId})`,
      );
    } catch (err) {
      notifyInfo('Ошибка генерации пакета', err instanceof Error ? err.message : undefined);
    } finally {
      setCreating(false);
    }
  };

  const handleToggleStatus = async (item: PromoCodeRecord) => {
    const nextStatus: PromoCodeStatus = item.status === 'active' ? 'paused' : 'active';
    try {
      const res = await apiV1.updatePromoCode(item.id, { status: nextStatus });
      setCodes((prev) => prev.map((c) => (c.id === item.id ? res.promoCode : c)));
      notifySuccess(
        nextStatus === 'active' ? 'Промокод активирован' : 'Промокод на паузе',
        item.code,
      );
    } catch (err) {
      notifyInfo('Не удалось обновить статус', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDelete = async (item: PromoCodeRecord) => {
    if (confirmDeleteId !== item.id) {
      setConfirmDeleteId(item.id);
      return;
    }
    setConfirmDeleteId(null);
    try {
      await apiV1.deletePromoCode(item.id);
      setCodes((prev) => prev.filter((c) => c.id !== item.id));
      notifyInfo('Промокод удалён', item.code);
    } catch (err) {
      notifyInfo('Не удалось удалить промокод', err instanceof Error ? err.message : undefined);
    }
  };

  const handleCopyDeepLink = async (item: PromoCodeRecord) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const link = `${origin}${item.deepLinkPath}`;
    try {
      await navigator.clipboard.writeText(link);
      notifySuccess('Ссылка скопирована', link);
    } catch {
      notifyInfo('Диплинк промокода', link);
    }
  };

  const handleExport = async (format: 'csv' | 'xlsx') => {
    setExportBusy(true);
    try {
      const blob = await apiV1.exportPromoCodesFile(
        format,
        promoFilter !== 'all' ? promoFilter : undefined,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `promo-codes.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notifySuccess('Экспорт готов', `Файл promo-codes.${format} загружен`);
    } catch (err) {
      notifyInfo('Не удалось экспортировать промокоды', err instanceof Error ? err.message : undefined);
    } finally {
      setExportBusy(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const isXlsx = file.name.toLowerCase().endsWith('.xlsx');
    setImportBusy(true);
    try {
      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 1) {
        binary += String.fromCharCode(bytes[i]);
      }
      const base64 = btoa(binary);
      const targetPromoId = selectedPromoId || promotions[0]?.id;
      if (!targetPromoId) {
        notifyInfo('Сначала создайте акцию для привязки импортируемых кодов');
        return;
      }
      const res = await apiV1.importPromoCodes({
        format: isXlsx ? 'xlsx' : 'csv',
        contentBase64: base64,
        defaultPromotionId: targetPromoId,
      });
      notifySuccess(
        'Импорт завершён',
        `Создано: ${res.result.createdCount}, обновлено: ${res.result.updatedCount}, ошибок: ${res.result.errors.length}`,
      );
      await loadData();
    } catch (err) {
      notifyInfo('Ошибка импорта файла', err instanceof Error ? err.message : undefined);
    } finally {
      setImportBusy(false);
    }
  };

  const openReservations = async (item: PromoCodeRecord | null) => {
    setReservationsCode(item);
    setReservationsOpen(true);
    setReservationsLoading(true);
    try {
      const res = await apiV1.listPromoCodeReservations({
        promoCodeId: item?.id,
        limit: 120,
      });
      setReservations(res.reservations);
    } catch (err) {
      notifyInfo('Не удалось загрузить резервы', err instanceof Error ? err.message : undefined);
    } finally {
      setReservationsLoading(false);
    }
  };

  const handleSavePolicy = async () => {
    setPolicySaving(true);
    try {
      const res = await apiV1.savePersonalOfferPolicy(policy);
      setPolicy(res.policy);
      notifySuccess(
        'Политика персональных предложений сохранена',
        'Антифрод первого заказа и защита даты рождения активны на сервере.',
      );
    } catch (err) {
      notifyInfo('Не удалось сохранить политику', err instanceof Error ? err.message : undefined);
    } finally {
      setPolicySaving(false);
    }
  };

  const stats = useMemo(() => {
    let active = 0;
    let singleUse = 0;
    let totalUsed = 0;
    for (const c of codes) {
      if (c.status === 'active') active += 1;
      if (c.kind === 'single_use') singleUse += 1;
      totalUsed += c.usedCount;
    }
    return { total: codes.length, active, singleUse, totalUsed };
  }, [codes]);

  return (
    <div className="space-y-5">
      {/* KPI summary */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: 'Всего кодов', value: stats.total, color: 'var(--restavo-heading)' },
          { label: 'Активные', value: stats.active, color: '#059669' },
          { label: 'Одноразовые', value: stats.singleUse, color: 'var(--restavo-accent)' },
          { label: 'Погашений', value: stats.totalUsed, color: 'var(--restavo-heading)' },
        ].map((kpi) => (
          <div key={kpi.label} className="restavo-surface p-3.5">
            <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
              {kpi.label}
            </div>
            <div className="font-mono-tabular mt-1 text-lg font-bold" style={{ color: kpi.color }}>
              {kpi.value}
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Creation / Batch Generator + Personal Offers Policy */}
        <div className="space-y-5 lg:col-span-5">
          <div className="restavo-surface space-y-3.5 p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <TicketSaleIcon size={18} style={{ color: 'var(--restavo-accent)' }} />
                <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Выпуск промокодов
                </h3>
              </div>
              <div
                className="inline-flex rounded-lg p-0.5 text-[11px]"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                }}
              >
                <button
                  type="button"
                  onClick={() => setMode('single')}
                  className="rounded-md px-2.5 py-1 font-semibold transition-colors"
                  style={{
                    backgroundColor: mode === 'single' ? 'var(--restavo-surface)' : 'transparent',
                    color: mode === 'single' ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                  }}
                >
                  Один код
                </button>
                <button
                  type="button"
                  onClick={() => setMode('batch')}
                  className="rounded-md px-2.5 py-1 font-semibold transition-colors"
                  style={{
                    backgroundColor: mode === 'batch' ? 'var(--restavo-surface)' : 'transparent',
                    color: mode === 'batch' ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
                  }}
                >
                  Пакет (до 500)
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Привязанная акция
              </label>
              <ThemedSelect
                size="xs"
                value={selectedPromoId}
                onChange={(v) => v && setSelectedPromoId(v)}
                data={promoSelectOptions}
                placeholder="Выберите акцию"
                allowDeselect={false}
              />
            </div>

            {mode === 'single' ? (
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="pc-code" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Промокод
                  </label>
                  <input
                    id="pc-code"
                    type="text"
                    value={codeValue}
                    onChange={(e) => setCodeValue(e.target.value.toUpperCase())}
                    placeholder="SUMMER20"
                    className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs uppercase outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Тип кода
                  </label>
                  <ThemedSelect
                    size="xs"
                    value={kind}
                    onChange={(v) => {
                      if (!v) return;
                      const next = v as PromoCodeKind;
                      setKind(next);
                      if (next === 'single_use') {
                        setMaxUses('1');
                        setMaxUsesPerCustomer('1');
                      }
                    }}
                    data={Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label }))}
                    allowDeselect={false}
                  />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label htmlFor="pc-prefix" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Префикс
                  </label>
                  <input
                    id="pc-prefix"
                    type="text"
                    value={batchPrefix}
                    onChange={(e) => setBatchPrefix(e.target.value.toUpperCase())}
                    placeholder="VIP"
                    className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs uppercase outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
                <div>
                  <label htmlFor="pc-count" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Количество
                  </label>
                  <input
                    id="pc-count"
                    type="number"
                    min={1}
                    max={500}
                    value={batchCount}
                    onChange={(e) => setBatchCount(Math.max(1, Math.min(500, Number(e.target.value) || 1)))}
                    className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
                <div>
                  <label htmlFor="pc-len" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Длина хвоста
                  </label>
                  <input
                    id="pc-len"
                    type="number"
                    min={4}
                    max={14}
                    value={batchLength}
                    onChange={(e) => setBatchLength(Math.max(4, Math.min(14, Number(e.target.value) || 6)))}
                    className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-[var(--restavo-accent)]/35"
                    style={{
                      backgroundColor: 'var(--restavo-section)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label htmlFor="pc-max-uses" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Лимит всего
                </label>
                <input
                  id="pc-max-uses"
                  type="number"
                  min={1}
                  value={maxUses}
                  onChange={(e) => setMaxUses(e.target.value)}
                  placeholder="∞"
                  className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <div>
                <label htmlFor="pc-max-cust" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  На гостя
                </label>
                <input
                  id="pc-max-cust"
                  type="number"
                  min={1}
                  value={maxUsesPerCustomer}
                  onChange={(e) => setMaxUsesPerCustomer(e.target.value)}
                  placeholder="∞"
                  className="font-mono-tabular h-[34px] w-full rounded-xl px-2.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
              <div>
                <label htmlFor="pc-expires" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Истекает
                </label>
                <input
                  id="pc-expires"
                  type="date"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                  className="font-mono-tabular h-[34px] w-full rounded-xl px-2 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--restavo-section)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                value={partnerName}
                onChange={(e) => setPartnerName(e.target.value)}
                placeholder="Партнёр / блогер"
                aria-label="Партнёр"
                className="h-[34px] rounded-xl px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
              <input
                type="text"
                value={utmSource}
                onChange={(e) => setUtmSource(e.target.value)}
                placeholder="utm_source"
                aria-label="utm_source"
                className="font-mono-tabular h-[34px] rounded-xl px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
              <input
                type="text"
                value={utmCampaign}
                onChange={(e) => setUtmCampaign(e.target.value)}
                placeholder="utm_campaign"
                aria-label="utm_campaign"
                className="font-mono-tabular h-[34px] rounded-xl px-2.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>

            <button
              type="button"
              disabled={creating || !selectedPromoId}
              onClick={() => void (mode === 'single' ? handleCreateSingle() : handleBatchGenerate())}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl text-xs font-semibold disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-accent)',
                color: 'var(--restavo-accent-contrast)',
              }}
            >
              {mode === 'single' ? <AddCircleIcon size={15} /> : <BoltCircleIcon size={15} />}
              <span>
                {creating
                  ? 'Выпускаем…'
                  : mode === 'single'
                    ? 'Создать промокод'
                    : `Сгенерировать ${batchCount} кодов`}
              </span>
            </button>
          </div>

          {/* Personal Offers Policy (ARC-100) */}
          <div className="restavo-surface space-y-3.5 p-5">
            <div className="flex items-center gap-2">
              <GiftIcon size={18} style={{ color: 'var(--restavo-accent)' }} />
              <div>
                <h3 className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Персональные предложения (1-й заказ и ДР)
                </h3>
                <p className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                  Серверный антифрод: привязка к verified identity, освобождение при отмене и блокировка смены ДР.
                </p>
              </div>
            </div>

            <div className="restavo-section-bg space-y-2.5 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Скидка на первый заказ
                </span>
                <Switch
                  size="sm"
                  color="indigo"
                  checked={policy.firstOrderEnabled}
                  onChange={(e) =>
                    setPolicy((p) => ({ ...p, firstOrderEnabled: e.currentTarget.checked }))
                  }
                  aria-label="Включить предложение на первый заказ"
                />
              </div>
              <ThemedSelect
                size="xs"
                value={policy.firstOrderPromotionId ?? ''}
                onChange={(v) => setPolicy((p) => ({ ...p, firstOrderPromotionId: v || undefined }))}
                data={[{ value: '', label: 'Без привязанной акции' }, ...promoSelectOptions]}
                placeholder="Акция на 1-й заказ"
              />
              <div className="flex items-center justify-between gap-2 text-xs">
                <span style={{ color: 'var(--restavo-muted)' }}>
                  Требовать подтверждённый телефон / Telegram
                </span>
                <Switch
                  size="xs"
                  color="indigo"
                  checked={policy.firstOrderRequireVerifiedIdentity}
                  onChange={(e) =>
                    setPolicy((p) => ({
                      ...p,
                      firstOrderRequireVerifiedIdentity: e.currentTarget.checked,
                    }))
                  }
                  aria-label="Требовать подтверждение личности для первого заказа"
                />
              </div>
            </div>

            <div className="restavo-section-bg space-y-2.5 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Подарок / скидка ко дню рождения
                </span>
                <Switch
                  size="sm"
                  color="indigo"
                  checked={policy.birthdayEnabled}
                  onChange={(e) =>
                    setPolicy((p) => ({ ...p, birthdayEnabled: e.currentTarget.checked }))
                  }
                  aria-label="Включить предложение ко дню рождения"
                />
              </div>
              <ThemedSelect
                size="xs"
                value={policy.birthdayPromotionId ?? ''}
                onChange={(v) => setPolicy((p) => ({ ...p, birthdayPromotionId: v || undefined }))}
                data={[{ value: '', label: 'Без привязанной акции' }, ...promoSelectOptions]}
                placeholder="Акция ко Дню рождения"
              />
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label htmlFor="bd-before" className="mb-1 block text-[10.5px]" style={{ color: 'var(--restavo-muted)' }}>
                    Дней до ДР
                  </label>
                  <input
                    id="bd-before"
                    type="number"
                    min={0}
                    max={30}
                    value={policy.birthdayDaysBefore}
                    onChange={(e) =>
                      setPolicy((p) => ({
                        ...p,
                        birthdayDaysBefore: Math.max(0, Math.min(30, Number(e.target.value) || 0)),
                      }))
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
                  <label htmlFor="bd-after" className="mb-1 block text-[10.5px]" style={{ color: 'var(--restavo-muted)' }}>
                    Дней после ДР
                  </label>
                  <input
                    id="bd-after"
                    type="number"
                    min={0}
                    max={30}
                    value={policy.birthdayDaysAfter}
                    onChange={(e) =>
                      setPolicy((p) => ({
                        ...p,
                        birthdayDaysAfter: Math.max(0, Math.min(30, Number(e.target.value) || 0)),
                      }))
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
                  <label htmlFor="bd-lock" className="mb-1 block text-[10.5px]" style={{ color: 'var(--restavo-muted)' }}>
                    Блок смены (дн.)
                  </label>
                  <input
                    id="bd-lock"
                    type="number"
                    min={30}
                    max={365}
                    value={policy.birthdayLockDaysAfterClaim}
                    onChange={(e) =>
                      setPolicy((p) => ({
                        ...p,
                        birthdayLockDaysAfterClaim: Math.max(
                          30,
                          Math.min(365, Number(e.target.value) || 300),
                        ),
                      }))
                    }
                    className="font-mono-tabular h-8 w-full rounded-lg px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-[var(--restavo-accent)]/35"
                    style={{
                      backgroundColor: 'var(--restavo-surface)',
                      border: '1px solid var(--restavo-border)',
                      color: 'var(--restavo-heading)',
                    }}
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs pt-0.5">
                <span style={{ color: 'var(--restavo-muted)' }}>
                  Требовать подтверждённый аккаунт для подарка ко ДР
                </span>
                <Switch
                  size="xs"
                  color="indigo"
                  checked={policy.birthdayRequireVerifiedIdentity}
                  onChange={(e) =>
                    setPolicy((p) => ({
                      ...p,
                      birthdayRequireVerifiedIdentity: e.currentTarget.checked,
                    }))
                  }
                  aria-label="Требовать подтверждение личности для дня рождения"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={policySaving}
              onClick={() => void handleSavePolicy()}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-50"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              <CheckCircleIcon size={14} />
              <span>{policySaving ? 'Сохраняем…' : 'Сохранить политику антифрода'}</span>
            </button>
          </div>
        </div>

        {/* Right: Managed Promo Codes Registry + CSV/XLSX I/O */}
        <div className="restavo-surface space-y-4 p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Реестр промокодов и резервов
              </h3>
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Атомарная блокировка при одновременных чекаутах, диплинки ?promo=КОД и экспорт CSV / XLSX.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void openReservations(null)}
                className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                <HistoryIcon size={14} />
                <span>Резервы</span>
              </button>
              <button
                type="button"
                disabled={exportBusy}
                onClick={() => void handleExport('csv')}
                className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                <DownloadMinimalisticIcon size={14} />
                <span>CSV</span>
              </button>
              <button
                type="button"
                disabled={exportBusy}
                onClick={() => void handleExport('xlsx')}
                className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                <DownloadMinimalisticIcon size={14} />
                <span>XLSX</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx"
                className="hidden"
                onChange={(e) => void handleImportFile(e)}
              />
              <button
                type="button"
                disabled={importBusy}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              >
                <UploadMinimalisticIcon size={14} />
                <span>{importBusy ? 'Импорт…' : 'Импорт'}</span>
              </button>
              <button
                type="button"
                onClick={() => void loadData()}
                disabled={loading}
                aria-label="Обновить список промокодов"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg disabled:opacity-50"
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

          {/* Filters — unified single responsive row */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-12">
            <div className="relative sm:col-span-2 xl:col-span-4">
              <MagnifierIcon
                size={14}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"
                style={{ color: 'var(--restavo-muted)' }}
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Поиск по коду, партнёру, UTM…"
                aria-label="Поиск промокодов"
                className="h-[34px] w-full rounded-xl pl-8 pr-3 text-xs outline-none focus-visible:ring-2 focus-visible:ring-[var(--restavo-accent)]/35"
                style={{
                  backgroundColor: 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                  color: 'var(--restavo-heading)',
                }}
              />
            </div>
            <div className="xl:col-span-3">
              <ThemedSelect
                size="xs"
                value={kindFilter}
                onChange={(v) => setKindFilter(v || 'all')}
                data={[
                  { value: 'all', label: 'Все типы' },
                  ...Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label })),
                ]}
                allowDeselect={false}
              />
            </div>
            <div className="xl:col-span-2">
              <ThemedSelect
                size="xs"
                value={statusFilter}
                onChange={(v) => setStatusFilter(v || 'all')}
                data={[
                  { value: 'all', label: 'Все статусы' },
                  ...Object.entries(STATUS_META).map(([value, meta]) => ({
                    value,
                    label: meta.label,
                  })),
                ]}
                allowDeselect={false}
              />
            </div>
            {promotions.length > 0 && (
              <div className="xl:col-span-3">
                <ThemedSelect
                  size="xs"
                  value={promoFilter}
                  onChange={(v) => setPromoFilter(v || 'all')}
                  data={[{ value: 'all', label: 'Все акции' }, ...promoSelectOptions]}
                  allowDeselect={false}
                />
              </div>
            )}
          </div>

          {loading ? (
            <div className="space-y-2 py-2" aria-busy="true">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-11 animate-pulse rounded-xl"
                  style={{ backgroundColor: 'var(--restavo-section)' }}
                />
              ))}
            </div>
          ) : codes.length === 0 ? (
            <div className="restavo-section-bg p-6 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Промокодов по выбранным фильтрам пока нет. Создайте один код или сгенерируйте пакет слева.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border" style={{ borderColor: 'var(--restavo-border)' }}>
              <table className="w-full text-left text-xs">
                <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                  <tr className="border-b text-[11px]" style={{ borderColor: 'var(--restavo-border)' }}>
                    <th className="px-3 py-2.5 font-medium">Код / Акция</th>
                    <th className="px-3 py-2.5 font-medium">Тип / UTM</th>
                    <th className="px-3 py-2.5 font-medium">Использование</th>
                    <th className="px-3 py-2.5 font-medium">Статус</th>
                    <th className="px-3 py-2.5 text-right font-medium">Действия</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                  {codes.map((item) => {
                    const st = STATUS_META[item.status] ?? STATUS_META.active;
                    return (
                      <tr key={item.id}>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="font-mono-tabular rounded-md px-1.5 py-0.5 text-[11px] font-bold"
                              style={{
                                backgroundColor: 'var(--restavo-accent-soft)',
                                color: 'var(--restavo-accent)',
                              }}
                            >
                              {item.code}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleCopyDeepLink(item)}
                              title={`Скопировать диплинк ${item.deepLinkPath}`}
                              aria-label={`Скопировать ссылку ${item.code}`}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md"
                              style={{ color: 'var(--restavo-muted)' }}
                            >
                              <LinkRoundIcon size={13} />
                            </button>
                          </div>
                          <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                            {item.promotionTitle ?? item.promotionId}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-medium" style={{ color: 'var(--restavo-heading)' }}>
                            {KIND_LABELS[item.kind]}
                          </div>
                          {(item.partnerName || item.utmCampaign || item.utmSource) && (
                            <div className="font-mono-tabular text-[10.5px]" style={{ color: 'var(--restavo-muted)' }}>
                              {[item.partnerName, item.utmSource, item.utmCampaign]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          )}
                        </td>
                        <td className="font-mono-tabular whitespace-nowrap px-3 py-2.5">
                          <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                            {item.usedCount}
                            {item.maxUses ? ` / ${item.maxUses}` : ' / ∞'}
                          </span>
                          {(item.activeHeldCount ?? 0) > 0 && (
                            <div className="text-[10px] text-amber-600">
                              резерв: {item.activeHeldCount}
                            </div>
                          )}
                          {item.expiresAt && (
                            <div className="text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                              до {item.expiresAt}
                            </div>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-semibold" style={{ color: st.color }}>
                          {st.label}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(item.code).catch(() => undefined);
                                notifySuccess('Код скопирован', item.code);
                              }}
                              aria-label={`Скопировать код ${item.code}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg"
                              style={{
                                backgroundColor: 'var(--restavo-section)',
                                border: '1px solid var(--restavo-border)',
                                color: 'var(--restavo-heading)',
                              }}
                            >
                              <CopyIcon size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => void openReservations(item)}
                              aria-label={`История резервов ${item.code}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg"
                              style={{
                                backgroundColor: 'var(--restavo-section)',
                                border: '1px solid var(--restavo-border)',
                                color: 'var(--restavo-heading)',
                              }}
                            >
                              <HistoryIcon size={13} />
                            </button>
                            {(item.status === 'active' || item.status === 'paused') && (
                              <button
                                type="button"
                                onClick={() => void handleToggleStatus(item)}
                                aria-label={item.status === 'active' ? `Приостановить ${item.code}` : `Активировать ${item.code}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg"
                                style={{
                                  backgroundColor: 'var(--restavo-section)',
                                  border: '1px solid var(--restavo-border)',
                                  color: 'var(--restavo-heading)',
                                }}
                              >
                                {item.status === 'active' ? (
                                  <PauseCircleIcon size={13} />
                                ) : (
                                  <PlayCircleIcon size={13} />
                                )}
                              </button>
                            )}
                            {confirmDeleteId === item.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void handleDelete(item)}
                                  className="cursor-pointer h-7 rounded-lg px-2 text-[11px] font-semibold text-white whitespace-nowrap transition-opacity hover:opacity-90"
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
                                onClick={() => void handleDelete(item)}
                                aria-label={`Удалить ${item.code}`}
                                className="cursor-pointer inline-flex h-7 w-7 items-center justify-center rounded-lg text-red-600 transition-opacity hover:opacity-80"
                                style={{
                                  backgroundColor: 'var(--restavo-section)',
                                  border: '1px solid var(--restavo-border)',
                                }}
                              >
                                <TrashBinTrashIcon size={13} />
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
          )}
        </div>
      </div>

      {/* Reservations Drawer */}
      <Drawer
        opened={reservationsOpen}
        onClose={() => setReservationsOpen(false)}
        position="right"
        size="lg"
        title={
          reservationsCode
            ? `Резервы и погашения: ${reservationsCode.code}`
            : 'Журнал резервирований промокодов'
        }
      >
        <div className="space-y-3 py-2 text-xs">
          {reservationsLoading ? (
            <div className="p-6 text-center" style={{ color: 'var(--restavo-muted)' }}>
              Загрузка журнала…
            </div>
          ) : reservations.length === 0 ? (
            <div className="restavo-section-bg p-4 text-center" style={{ color: 'var(--restavo-muted)' }}>
              Резервирований пока нет.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border" style={{ borderColor: 'var(--restavo-border)' }}>
              <table className="w-full text-left text-xs">
                <thead style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}>
                  <tr className="border-b text-[11px]" style={{ borderColor: 'var(--restavo-border)' }}>
                    <th className="px-3 py-2 font-medium">Время</th>
                    <th className="px-3 py-2 font-medium">Код</th>
                    <th className="px-3 py-2 font-medium">Телефон</th>
                    <th className="px-3 py-2 font-medium">Статус</th>
                    <th className="px-3 py-2 text-right font-medium">Скидка</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                  {reservations.map((r) => {
                    const st = RESERVATION_STATUS_META[r.status];
                    return (
                      <tr key={r.id}>
                        <td className="font-mono-tabular whitespace-nowrap px-3 py-2 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {r.createdAt}
                        </td>
                        <td className="font-mono-tabular px-3 py-2 font-semibold" style={{ color: 'var(--restavo-accent)' }}>
                          {r.code}
                        </td>
                        <td className="font-mono-tabular px-3 py-2" style={{ color: 'var(--restavo-text)' }}>
                          {r.phoneDigits || '—'}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 font-semibold" style={{ color: st.color }}>
                          {st.label}
                        </td>
                        <td className="font-mono-tabular whitespace-nowrap px-3 py-2 text-right text-emerald-600 font-semibold">
                          {r.discountAmount > 0 ? `−${r.discountAmount.toLocaleString('ru-RU')} ₽` : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Drawer>
    </div>
  );
}
