import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Drawer, Switch } from '@mantine/core';
import { AddCircleIcon, TrashBinTrashIcon } from '../icons/SolarIcons';
import { AppIcon } from '../icons/AppIcon';
import { apiRequest, apiV1 } from '../../api/client';
import { usePlatform } from '../../context/PlatformContext';
import { usePersistedTab } from '../../hooks/usePersistedTab';
import { useUnsavedChanges } from '../../context/UnsavedChangesContext';
import { BRANCH_TIMEZONE_OPTIONS } from '../../utils/timezones';
import type {
  Branch,
  BranchKitchenLoadSnapshot,
  DeliveryZonePolygon,
  GeoRoutingSimulationResult,
  LogisticsOverviewResponse,
} from '../../types/domain';
import { canCreateBranch } from '../../utils/commerceEngine';
import { notifyError } from '../../utils/toastBus';
import { DeliveryZoneMapEditor } from '../admin/DeliveryZoneMapEditor';
import { BranchTablesQrPanel } from '../branches/BranchTablesQrPanel';
import { QualityControlPanel } from '../branches/QualityControlPanel';
import { TimeWheelInput } from '../ui/TimeWheelInput';
import { ThemedSelect } from '../ui/ThemedSelect';

const LOAD_STATUS_META: Record<
  BranchKitchenLoadSnapshot['loadStatus'],
  { label: string; color: string }
> = {
  normal: { label: 'В норме', color: '#059669' },
  busy: { label: 'Высокая загрузка', color: '#D97706' },
  overloaded: { label: 'Перегружена', color: '#DC2626' },
};

export function BranchesView() {
  const {
    branches,
    orders,
    license,
    notifySuccess,
    notifyInfo,
    refreshAdminWorkspace,
  } = usePlatform();
  const [branchTab, setBranchTab] = usePersistedTab<'branches' | 'tables' | 'quality'>({
    storageKey: 'branches_tab',
    queryParam: 'tab',
    defaultValue: 'branches',
    allowedValues: ['branches', 'tables', 'quality'],
  });
  const [search, setSearch] = useState('');
  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);
  const initialBranchSnapshotRef = React.useRef<string>('');
  const prevBranchIdRef = React.useRef<string | null>(null);
  if ((editingBranch?.id ?? null) !== prevBranchIdRef.current) {
    prevBranchIdRef.current = editingBranch?.id ?? null;
    initialBranchSnapshotRef.current = editingBranch ? JSON.stringify(editingBranch) : '';
  }
  const isBranchDirty = Boolean(editingBranch && JSON.stringify(editingBranch) !== initialBranchSnapshotRef.current);
  useUnsavedChanges('branches_editor', isBranchDirty, `Редактирование филиала «${editingBranch?.name || 'Новый'}»`);
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [activeZoneId, setActiveZoneId] = useState<string | null>(null);
  const [savingBranch, setSavingBranch] = useState(false);
  const [deletingBranchId, setDeletingBranchId] = useState<string | null>(null);

  // Chapter 13: Live logistics overview (kitchen loads, couriers, SLA)
  const [overview, setOverview] = useState<LogisticsOverviewResponse | null>(null);
  const [checkingSla, setCheckingSla] = useState(false);

  // Chapter 13: Geo-Routing & Load-Balancing Simulator
  const [showSimulator, setShowSimulator] = useState(false);
  const [simAddress, setSimAddress] = useState('Невский проспект, 55');
  const [simLat, setSimLat] = useState('');
  const [simLon, setSimLon] = useState('');
  const [simSuggestions, setSimSuggestions] = useState<
    { value: string; lat?: number | null; lon?: number | null }[]
  >([]);
  const [simSuggestOpen, setSimSuggestOpen] = useState(false);

  useEffect(() => {
    const q = simAddress.trim();
    if (!showSimulator || q.length < 3) {
      setSimSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const dd = await apiRequest<{
          suggestions?: { value: string; lat?: number | null; lon?: number | null }[];
        }>('/api/public/address/suggest', {
          method: 'POST',
          body: JSON.stringify({ query: q }),
        });
        if (!cancelled && dd.suggestions && dd.suggestions.length > 0) {
          setSimSuggestions(dd.suggestions.slice(0, 5));
          return;
        }
      } catch {
        // Fallback to free Nominatim
      }
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&limit=5&accept-language=ru&q=${encodeURIComponent(q)}`,
        );
        if (!cancelled && res.ok) {
          const list = (await res.json()) as { lat?: string; lon?: string; display_name?: string }[];
          setSimSuggestions(
            list
              .filter((item) => item.display_name)
              .map((item) => ({
                value: item.display_name || '',
                lat: item.lat ? Number(Number(item.lat).toFixed(5)) : null,
                lon: item.lon ? Number(Number(item.lon).toFixed(5)) : null,
              })),
          );
        }
      } catch {
        // ignore
      }
    }, 320);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [simAddress, showSimulator]);
  const [simSubtotal, setSimSubtotal] = useState(1600);
  const [simPreorder, setSimPreorder] = useState(false);
  const [simLoading, setSimLoading] = useState(false);
  const [simResult, setSimResult] = useState<GeoRoutingSimulationResult | null>(null);

  const branchQuota = canCreateBranch(branches.length, license);

  const loadOverview = useCallback(async () => {
    try {
      const data = await apiV1.getLogisticsOverview();
      setOverview(data);
    } catch {
      // keep fallback metrics from orders
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, branches.length, orders.length]);

  const loadByBranchId = useMemo(() => {
    const map = new Map<string, BranchKitchenLoadSnapshot>();
    for (const item of overview?.branches ?? []) {
      map.set(item.branchId, item);
    }
    return map;
  }, [overview]);

  const filteredBranches = useMemo(() => {
    const q = search.trim().toLowerCase();
    return branches.filter((b) => !q || `${b.name} ${b.address} ${b.city}`.toLowerCase().includes(q));
  }, [branches, search]);

  const openNewBranch = () => {
    if (!branchQuota.allowed) {
      notifyInfo(
        `Достигнут лимит тарифа (${license.maxBranches} филиалов)`,
        'Докупите дополнительную точку в личном кабинете RESTAVO — ограничений в архитектуре нет',
      );
      return;
    }
    const fresh: Branch = {
      id: `br-${Date.now()}`,
      name: `Новый филиал #${branches.length + 1}`,
      city: 'Санкт-Петербург',
      address: '',
      lat: 59.9386,
      lon: 30.3141,
      phone: '+7 (812) 409-32-19',
      timezone: 'Europe/Moscow',
      status: 'open',
      scheduleSummary: 'Ежедневно 11:00–23:00',
      openTime: '11:00',
      closeTime: '23:00',
      preorderDaysAhead: 2,
      slotIntervalMinutes: 30,
      deliveryEnabled: true,
      pickupEnabled: true,
      preorderEnabled: true,
      prepMinutes: 25,
      maxActiveKitchenOrders: 15,
      warnLoadPercent: 75,
      overloadExtraMinutes: 15,
      autoPauseOnOverload: false,
      maxOrdersPerPreorderSlot: null,
      slaWarnMinutes: 25,
      slaCriticalMinutes: 40,
      paymentCash: true,
      paymentTerminal: true,
      paymentTransfer: false,
      telegramChatId: '',
      zones: [
        {
          id: `z-${Date.now()}`,
          name: 'Зелёная зона (базовая)',
          color: '#16A34A',
          deliveryFee: 0,
          freeFromAmount: 900,
          minOrderAmount: 900,
          etaMinutes: '25–35 мин',
          active: true,
          streetKeywords: [],
          points: [
            [30, 30],
            [70, 30],
            [70, 70],
            [30, 70],
          ],
          geoPoints: [
            [59.95, 30.29],
            [59.95, 30.34],
            [59.925, 30.34],
            [59.925, 30.29],
          ],
        },
      ],
    };
    setIsCreatingNew(true);
    setEditingBranch(fresh);
    setActiveZoneId(fresh.zones[0].id);
  };

  const saveBranch = async () => {
    if (!editingBranch || !editingBranch.name.trim()) return;
    setSavingBranch(true);
    try {
      const sanitizedZones: DeliveryZonePolygon[] = editingBranch.zones.map((z) => ({
        id: z.id,
        name: z.name.trim(),
        color: z.color || '#16A34A',
        deliveryFee: Math.max(0, Number(z.deliveryFee) || 0),
        freeFromAmount: Math.max(0, Number(z.freeFromAmount) || 0),
        minOrderAmount: Math.max(0, Number(z.minOrderAmount) || 0),
        etaMinutes: z.etaMinutes.trim() || '30–45 мин',
        active: z.active !== false,
        streetKeywords: z.streetKeywords ?? [],
        points: z.points ?? [],
        geoPoints: z.geoPoints && z.geoPoints.length > 0 ? z.geoPoints : undefined,
      }));

      if (isCreatingNew) {
        const res = await apiV1.createBranch({
          id: editingBranch.id,
          name: editingBranch.name.trim(),
          city: editingBranch.city.trim() || 'Санкт-Петербург',
          address: editingBranch.address.trim(),
          lat: editingBranch.lat,
          lon: editingBranch.lon,
          phone: editingBranch.phone.trim() || '+7 (812) 409-32-19',
          timezone: editingBranch.timezone || 'Europe/Moscow',
          status: editingBranch.status,
          scheduleSummary: editingBranch.scheduleSummary.trim(),
          openTime: editingBranch.openTime ?? '11:00',
          closeTime: editingBranch.closeTime ?? '23:00',
          preorderDaysAhead: editingBranch.preorderDaysAhead ?? 2,
          slotIntervalMinutes: editingBranch.slotIntervalMinutes ?? 30,
          deliveryEnabled: editingBranch.deliveryEnabled,
          pickupEnabled: editingBranch.pickupEnabled,
          preorderEnabled: editingBranch.preorderEnabled,
          prepMinutes: Math.max(5, Number(editingBranch.prepMinutes) || 25),
          maxActiveKitchenOrders:
            editingBranch.maxActiveKitchenOrders && editingBranch.maxActiveKitchenOrders > 0
              ? Math.round(editingBranch.maxActiveKitchenOrders)
              : null,
          warnLoadPercent: Math.max(10, Math.min(100, Number(editingBranch.warnLoadPercent) || 75)),
          overloadExtraMinutes: Math.max(0, Number(editingBranch.overloadExtraMinutes) || 15),
          autoPauseOnOverload: Boolean(editingBranch.autoPauseOnOverload),
          maxOrdersPerPreorderSlot:
            editingBranch.maxOrdersPerPreorderSlot && editingBranch.maxOrdersPerPreorderSlot > 0
              ? Math.round(editingBranch.maxOrdersPerPreorderSlot)
              : null,
          slaWarnMinutes: Math.max(5, Number(editingBranch.slaWarnMinutes) || 25),
          slaCriticalMinutes: Math.max(10, Number(editingBranch.slaCriticalMinutes) || 40),
          paymentCash: editingBranch.paymentCash,
          paymentTerminal: editingBranch.paymentTerminal,
          paymentTransfer: editingBranch.paymentTransfer,
          telegramChatId: editingBranch.telegramChatId.trim(),
          zones: sanitizedZones,
        });
        notifySuccess('Филиал создан', `${res.branch.name} · зон доставки: ${res.branch.zones.length}`);
      } else {
        const res = await apiV1.patchBranch(
          editingBranch.id,
          {
            name: editingBranch.name.trim(),
            city: editingBranch.city.trim(),
            address: editingBranch.address.trim(),
            lat: editingBranch.lat ?? null,
            lon: editingBranch.lon ?? null,
            phone: editingBranch.phone.trim(),
            timezone: editingBranch.timezone,
            status: editingBranch.status,
            scheduleSummary: editingBranch.scheduleSummary.trim(),
            openTime: editingBranch.openTime ?? '10:00',
            closeTime: editingBranch.closeTime ?? '23:30',
            preorderDaysAhead: editingBranch.preorderDaysAhead ?? 2,
            slotIntervalMinutes: editingBranch.slotIntervalMinutes ?? 30,
            deliveryEnabled: editingBranch.deliveryEnabled,
            pickupEnabled: editingBranch.pickupEnabled,
            preorderEnabled: editingBranch.preorderEnabled,
            prepMinutes: Math.max(5, Number(editingBranch.prepMinutes) || 25),
            maxActiveKitchenOrders:
              editingBranch.maxActiveKitchenOrders && editingBranch.maxActiveKitchenOrders > 0
                ? Math.round(editingBranch.maxActiveKitchenOrders)
                : null,
            warnLoadPercent: Math.max(10, Math.min(100, Number(editingBranch.warnLoadPercent) || 75)),
            overloadExtraMinutes: Math.max(0, Number(editingBranch.overloadExtraMinutes) || 15),
            autoPauseOnOverload: Boolean(editingBranch.autoPauseOnOverload),
            maxOrdersPerPreorderSlot:
              editingBranch.maxOrdersPerPreorderSlot && editingBranch.maxOrdersPerPreorderSlot > 0
                ? Math.round(editingBranch.maxOrdersPerPreorderSlot)
                : null,
            slaWarnMinutes: Math.max(5, Number(editingBranch.slaWarnMinutes) || 25),
            slaCriticalMinutes: Math.max(10, Number(editingBranch.slaCriticalMinutes) || 40),
            paymentCash: editingBranch.paymentCash,
            paymentTerminal: editingBranch.paymentTerminal,
            paymentTransfer: editingBranch.paymentTransfer,
            telegramChatId: editingBranch.telegramChatId.trim(),
            zones: sanitizedZones,
          },
          editingBranch.revision,
        );
        notifySuccess('Филиал обновлён', `${res.branch.name} · ревизия #${res.branch.revision ?? 1}`);
      }

      setEditingBranch(null);
      setIsCreatingNew(false);
      await Promise.all([refreshAdminWorkspace(), loadOverview()]);
    } catch (err) {
      notifyError('Не удалось сохранить филиал', err instanceof Error ? err.message : 'Ошибка сервера');
    } finally {
      setSavingBranch(false);
    }
  };

  const handleToggleBranchPause = async (branch: Branch) => {
    const next = branch.status === 'open' ? 'paused' : 'open';
    try {
      await apiV1.patchBranch(branch.id, { status: next }, branch.revision);
      notifyInfo(branch.name, next === 'paused' ? 'Приём заказов на паузе' : 'Приём заказов открыт');
      await Promise.all([refreshAdminWorkspace(), loadOverview()]);
    } catch (err) {
      notifyError('Не удалось изменить статус филиала', err instanceof Error ? err.message : 'Ошибка');
    }
  };

  const handleDeleteBranch = async (branch: Branch) => {
    setDeletingBranchId(branch.id);
    try {
      await apiV1.deleteBranch(branch.id);
      notifySuccess('Филиал удалён', branch.name);
      await Promise.all([refreshAdminWorkspace(), loadOverview()]);
    } catch (err) {
      notifyError('Удаление заблокировано', err instanceof Error ? err.message : 'Ошибка');
    } finally {
      setDeletingBranchId(null);
    }
  };

  const handleRunSlaCheck = async () => {
    setCheckingSla(true);
    try {
      const { result } = await apiV1.runSlaCheck();
      notifySuccess(
        'Проверка SLA завершена',
        `Проверено заказов: ${result.checkedOrders} · новых алертов: ${result.newAlertsCount} (критичных: ${result.criticalCount})`,
      );
      await loadOverview();
    } catch (err) {
      notifyError('Ошибка проверки SLA', err instanceof Error ? err.message : 'Ошибка');
    } finally {
      setCheckingSla(false);
    }
  };

  const handleRunGeoSimulation = async (e: React.FormEvent) => {
    e.preventDefault();
    setSimLoading(true);
    try {
      const parsedLat = simLat.trim() ? Number(simLat.trim()) : null;
      const parsedLon = simLon.trim() ? Number(simLon.trim()) : null;
      const { simulation } = await apiV1.simulateGeoRouting({
        address: simAddress.trim(),
        lat: Number.isFinite(parsedLat) ? parsedLat : null,
        lon: Number.isFinite(parsedLon) ? parsedLon : null,
        subtotal: Math.max(0, Number(simSubtotal) || 0),
        isPreorder: simPreorder,
      });
      setSimResult(simulation);
    } catch (err) {
      notifyError('Ошибка симуляции маршрутизации', err instanceof Error ? err.message : 'Ошибка');
    } finally {
      setSimLoading(false);
    }
  };

  const addZonePolygon = () => {
    if (!editingBranch) return;
    const palette = ['#16A34A', '#D97706', '#4F46E5', '#2563EB'];
    const color = palette[editingBranch.zones.length % palette.length];
    const inset = Math.max(6, 26 - editingBranch.zones.length * 6);
    const cLat = editingBranch.lat ?? 59.9386;
    const cLon = editingBranch.lon ?? 30.3141;
    const deltaLat = 0.012 + editingBranch.zones.length * 0.008;
    const deltaLon = 0.022 + editingBranch.zones.length * 0.012;
    const nextZone: DeliveryZonePolygon = {
      id: `z-${Date.now()}`,
      name: `Новая зона #${editingBranch.zones.length + 1}`,
      color,
      deliveryFee: 200,
      freeFromAmount: 1800,
      minOrderAmount: 1000,
      etaMinutes: '40–55 мин',
      active: true,
      streetKeywords: [],
      points: [
        [inset, inset],
        [100 - inset, inset],
        [100 - inset, 100 - inset],
        [inset, 100 - inset],
      ],
      geoPoints: [
        [Number((cLat + deltaLat).toFixed(5)), Number((cLon - deltaLon).toFixed(5))],
        [Number((cLat + deltaLat).toFixed(5)), Number((cLon + deltaLon).toFixed(5))],
        [Number((cLat - deltaLat).toFixed(5)), Number((cLon + deltaLon).toFixed(5))],
        [Number((cLat - deltaLat).toFixed(5)), Number((cLon - deltaLon).toFixed(5))],
      ],
    };
    setEditingBranch({ ...editingBranch, zones: [...editingBranch.zones, nextZone] });
    setActiveZoneId(nextZone.id);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--restavo-heading)' }}>
            Филиалы, загрузка кухонь и полигоны доставки
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Мультифилиальность с контролем мощности кухни и SLA · точек:{' '}
            <span className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              {branches.length} / {license.maxBranches === null ? '∞' : license.maxBranches}
            </span>
          </p>
        </div>

        {branchTab === 'branches' && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowSimulator((v) => !v)}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold whitespace-nowrap"
              style={{
                backgroundColor: showSimulator ? 'var(--restavo-accent-soft)' : 'var(--restavo-surface)',
                border: '1px solid var(--restavo-border)',
                color: showSimulator ? 'var(--restavo-accent)' : 'var(--restavo-heading)',
              }}
            >
              <AppIcon name="locationPin" size={15} />
              <span>Симулятор маршрутизации</span>
            </button>

            <button
              type="button"
              onClick={handleRunSlaCheck}
              disabled={checkingSla}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold whitespace-nowrap"
              style={{
                backgroundColor: 'var(--restavo-surface)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              <AppIcon name="clock" size={15} />
              <span>{checkingSla ? 'Проверка...' : 'Проверить SLA'}</span>
            </button>

            <button
              type="button"
              onClick={openNewBranch}
              className="inline-flex h-10 items-center gap-2 rounded-xl px-4 text-xs font-semibold whitespace-nowrap"
              style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
            >
              <AddCircleIcon size={17} />
              <span>{branchQuota.allowed ? 'Добавить филиал' : 'Докупить точку в RESTAVO'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Chapter 23: Branch Operations Tabs */}
      <div
        className="inline-flex flex-wrap gap-1 rounded-xl p-1"
        style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
      >
        {(
          [
            { id: 'branches', label: 'Филиалы и зоны доставки' },
            { id: 'tables', label: 'QR-столы и вызовы' },
            { id: 'quality', label: 'Качество и NPS' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setBranchTab(tab.id)}
            className="cursor-pointer whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2"
            style={{
              backgroundColor: branchTab === tab.id ? 'var(--restavo-surface)' : 'transparent',
              color: branchTab === tab.id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {branchTab === 'tables' && <BranchTablesQrPanel branches={branches} />}

      {branchTab === 'quality' && <QualityControlPanel branches={branches} />}

      {branchTab === 'branches' && (
        <>
          {/* Chapter 13: Geo-Routing & Load-Balancing Simulator */}
          {showSimulator && (
        <section className="restavo-surface p-5 space-y-4">
          <div>
            <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
              Симулятор гео-маршрутизации и балансировки загрузки
            </h3>
            <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Проверьте, какой филиал и зона доставки будут выбраны для адреса с учётом GPS-полигонов, активных зон и текущей загрузки кухонь
            </p>
          </div>

          <form onSubmit={handleRunGeoSimulation} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <div className="relative lg:col-span-4">
              <label htmlFor="sim-addr" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Адрес гостя (выберите из подсказки — координаты подставятся автоматически)
              </label>
              <input
                id="sim-addr"
                type="text"
                autoComplete="off"
                value={simAddress}
                onFocus={() => setSimSuggestOpen(true)}
                onBlur={() => window.setTimeout(() => setSimSuggestOpen(false), 180)}
                onChange={(e) => {
                  setSimAddress(e.target.value);
                  setSimLat('');
                  setSimLon('');
                  setSimSuggestOpen(true);
                }}
                placeholder="Начните вводить город, улицу и дом…"
                className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              />
              {simSuggestOpen && simSuggestions.length > 0 && (
                <div
                  className="absolute inset-x-0 top-full z-30 mt-1 max-h-52 overflow-y-auto rounded-xl p-1 shadow-xl"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                  }}
                >
                  {simSuggestions.map((item, idx) => (
                    <button
                      key={`${item.value}-${idx}`}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setSimAddress(item.value);
                        setSimLat(typeof item.lat === 'number' ? String(item.lat) : '');
                        setSimLon(typeof item.lon === 'number' ? String(item.lon) : '');
                        setSimSuggestOpen(false);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:opacity-85"
                      style={{ color: 'var(--restavo-heading)' }}
                    >
                      <span className="truncate">{item.value}</span>
                      {typeof item.lat === 'number' && (
                        <span className="shrink-0 text-[10px] font-semibold" style={{ color: 'var(--restavo-accent)' }}>
                          GPS ✓
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div>
              <label htmlFor="sim-sub" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                Сумма заказа (₽)
              </label>
              <input
                id="sim-sub"
                type="number"
                value={simSubtotal}
                onChange={(e) => setSimSubtotal(Number(e.target.value))}
                className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
              />
            </div>
            <div className="flex items-end gap-2">
              <button
                type="submit"
                disabled={simLoading}
                className="h-9 flex-1 rounded-xl px-3 text-xs font-semibold"
                style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
              >
                {simLoading ? 'Расчёт...' : 'Проверить'}
              </button>
            </div>
          </form>

          <div className="flex items-center gap-2 text-xs">
            <Switch
              size="xs"
              color="indigo"
              checked={simPreorder}
              onChange={(e) => setSimPreorder(e.currentTarget.checked)}
              label="Режим предзаказа (игнорирует закрытые часы и перегруз ASAP)"
            />
          </div>

          {simResult && (
            <div className="space-y-3 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
              <div
                className="rounded-xl p-3 text-xs"
                style={{
                  backgroundColor: simResult.result.outOfZone
                    ? 'rgba(220,38,38,0.08)'
                    : 'var(--restavo-section)',
                  border: '1px solid var(--restavo-border)',
                }}
              >
                <div className="font-semibold" style={{ color: simResult.result.outOfZone ? '#DC2626' : 'var(--restavo-heading)' }}>
                  {simResult.result.outOfZone
                    ? 'Адрес вне зон доставки'
                    : `Выбран филиал: ${simResult.result.resolvedBranchName ?? simResult.result.branchId} · ${simResult.result.message}`}
                </div>
                {!simResult.result.outOfZone && (
                  <div className="mt-1 font-mono-tabular" style={{ color: 'var(--restavo-muted)' }}>
                    Метод: {simResult.result.matchMethod ?? 'fallback'} · Доставка:{' '}
                    <strong style={{ color: 'var(--restavo-heading)' }}>{simResult.result.deliveryFee} ₽</strong> ·
                    Динамическая готовка:{' '}
                    <strong style={{ color: 'var(--restavo-heading)' }}>
                      {simResult.result.dynamicPrepMinutes ?? '—'} мин
                    </strong>
                  </div>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--restavo-border)', color: 'var(--restavo-muted)' }}>
                      <th className="px-3 py-2 font-semibold">Филиал</th>
                      <th className="px-3 py-2 font-semibold">Статус отбора</th>
                      <th className="px-3 py-2 font-semibold">Зона / причина</th>
                      <th className="px-3 py-2 font-semibold text-right">Доставка</th>
                      <th className="px-3 py-2 font-semibold text-right">Загрузка кухни</th>
                      <th className="px-3 py-2 font-semibold text-right">Динам. готовка</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                    {simResult.candidates.map((cand) => {
                      const lm = LOAD_STATUS_META[cand.kitchenLoadStatus];
                      return (
                        <tr key={cand.branchId}>
                          <td className="px-3 py-2 font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                            {cand.branchName}
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className="font-semibold"
                              style={{
                                color: cand.selected
                                  ? '#059669'
                                  : cand.eligible
                                    ? 'var(--restavo-text)'
                                    : '#DC2626',
                              }}
                            >
                              {cand.selected ? 'Победитель' : cand.eligible ? 'Кандидат' : 'Отклонён'}
                            </span>
                          </td>
                          <td className="px-3 py-2" style={{ color: 'var(--restavo-text)' }}>
                            {cand.reason}
                          </td>
                          <td className="font-mono-tabular px-3 py-2 text-right" style={{ color: 'var(--restavo-heading)' }}>
                            {cand.deliveryFee != null ? `${cand.deliveryFee} ₽` : '—'}
                          </td>
                          <td className="font-mono-tabular px-3 py-2 text-right" style={{ color: lm.color }}>
                            {lm.label} ({cand.activeKitchenOrders})
                          </td>
                          <td className="font-mono-tabular px-3 py-2 text-right" style={{ color: 'var(--restavo-heading)' }}>
                            {cand.dynamicPrepMinutes} мин
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Fast Branch Search */}
      <div
        className="flex max-w-md items-center gap-2 rounded-xl px-3 py-2"
        style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)' }}
      >
        <AppIcon name="search" size={15} style={{ color: 'var(--restavo-muted)' }} />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Быстрый поиск по филиалам (удобно и для 25+ точек)..."
          aria-label="Поиск филиалов"
          className="w-full bg-transparent text-xs outline-none"
          style={{ color: 'var(--restavo-heading)' }}
        />
      </div>

      {/* Branches Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {filteredBranches.map((branch) => {
          const load = loadByBranchId.get(branch.id);
          const activeOrdersCount =
            load?.activeKitchenOrders ??
            orders.filter(
              (o) => o.branchId === branch.id && o.status !== 'DELIVERED' && o.status !== 'CANCELLED',
            ).length;
          const statusColor =
            branch.status === 'open' ? '#059669' : branch.status === 'paused' ? '#D97706' : '#DC2626';
          const statusText =
            branch.status === 'open' ? 'Открыт' : branch.status === 'paused' ? 'На паузе' : 'Закрыт';
          const loadMeta = load ? LOAD_STATUS_META[load.loadStatus] : null;
          const barPct = load?.maxActiveKitchenOrders
            ? Math.min(100, load.loadPercent)
            : Math.min(100, activeOrdersCount * 10);

          return (
            <div key={branch.id} className="restavo-surface flex flex-col justify-between gap-4 p-5">
              <div className="space-y-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                      {branch.name}
                    </h3>
                    <span className="text-xs font-semibold" style={{ color: statusColor }}>
                      {statusText}
                    </span>
                  </div>
                  <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    {branch.address || 'Адрес не указан'} · {branch.scheduleSummary}
                  </div>
                </div>

                {/* Kitchen Load Telemetry Bar */}
                <div
                  className="space-y-1.5 rounded-xl p-3 text-xs"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span style={{ color: 'var(--restavo-muted)' }}>Загрузка кухни</span>
                    <span className="font-mono-tabular font-semibold" style={{ color: loadMeta?.color ?? 'var(--restavo-heading)' }}>
                      {activeOrdersCount}
                      {load?.maxActiveKitchenOrders ? ` / ${load.maxActiveKitchenOrders}` : ''} ·{' '}
                      {loadMeta?.label ?? 'В норме'}
                    </span>
                  </div>
                  <div
                    className="h-1.5 w-full overflow-hidden rounded-full"
                    style={{ backgroundColor: 'var(--restavo-border)' }}
                  >
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${barPct}%`,
                        backgroundColor: loadMeta?.color ?? '#059669',
                      }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    <span className="font-mono-tabular">
                      Готовка:{' '}
                      <strong style={{ color: 'var(--restavo-heading)' }}>
                        {load ? load.dynamicPrepMinutes : branch.prepMinutes} мин
                      </strong>
                      {load && load.extraMinutes > 0 ? ` (+${load.extraMinutes})` : ''}
                    </span>
                    <span className="font-mono-tabular">
                      Курьеров: <strong style={{ color: 'var(--restavo-heading)' }}>{load?.availableCouriersCount ?? 0}/{load?.totalActiveCouriersCount ?? 0}</strong>
                    </span>
                    <span className="font-mono-tabular">
                      SLA просрочек:{' '}
                      <strong style={{ color: (load?.slaBreachedCount ?? 0) > 0 ? '#DC2626' : '#059669' }}>
                        {load?.slaBreachedCount ?? 0}
                      </strong>
                    </span>
                  </div>
                </div>

                <div className="text-xs" style={{ color: 'var(--restavo-text)' }}>
                  Зон доставки:{' '}
                  <strong className="font-mono-tabular">
                    {branch.zones.filter((z) => z.active !== false).length}/{branch.zones.length}
                  </strong>
                  {branch.maxOrdersPerPreorderSlot ? (
                    <>
                      {' · '}Слот предзаказа: <strong className="font-mono-tabular">до {branch.maxOrdersPerPreorderSlot}</strong>
                    </>
                  ) : null}
                  {branch.autoPauseOnOverload ? ' · Авто-пауза ASAP' : ''}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-3 text-xs" style={{ borderTop: '1px solid var(--restavo-border)' }}>
                <button
                  type="button"
                  onClick={() => handleToggleBranchPause(branch)}
                  className="font-medium hover:opacity-80"
                  style={{ color: branch.status === 'open' ? '#D97706' : '#059669' }}
                >
                  {branch.status === 'open' ? 'На паузу' : 'Возобновить'}
                </button>
                <div className="flex items-center gap-3">
                  {branches.length > 1 && (
                    <button
                      type="button"
                      disabled={deletingBranchId === branch.id}
                      onClick={() => handleDeleteBranch(branch)}
                      aria-label={`Удалить филиал ${branch.name}`}
                      className="rounded p-1 hover:opacity-80"
                      style={{ color: '#DC2626' }}
                    >
                      <TrashBinTrashIcon size={14} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setIsCreatingNew(false);
                      setEditingBranch({
                        ...branch,
                        openTime: branch.openTime ?? '10:00',
                        closeTime: branch.closeTime ?? '23:30',
                        preorderDaysAhead: branch.preorderDaysAhead ?? 2,
                        slotIntervalMinutes: branch.slotIntervalMinutes ?? 30,
                        warnLoadPercent: branch.warnLoadPercent ?? 75,
                        overloadExtraMinutes: branch.overloadExtraMinutes ?? 15,
                        autoPauseOnOverload: Boolean(branch.autoPauseOnOverload),
                        slaWarnMinutes: branch.slaWarnMinutes ?? 25,
                        slaCriticalMinutes: branch.slaCriticalMinutes ?? 40,
                        zones: branch.zones.map((z) => ({
                          ...z,
                          active: z.active !== false,
                          streetKeywords: z.streetKeywords ? [...z.streetKeywords] : [],
                          geoPoints: z.geoPoints ? z.geoPoints.map(([la, lo]) => [la, lo] as [number, number]) : [],
                        })),
                      });
                      setActiveZoneId(branch.zones[0]?.id ?? null);
                    }}
                    className="font-semibold hover:opacity-80"
                    style={{ color: 'var(--restavo-accent)' }}
                  >
                    Настроить и зоны
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
        </>
      )}

      {/* Branch & Delivery Polygon Drawer */}
      <Drawer
        opened={Boolean(editingBranch)}
        onClose={() => {
          setEditingBranch(null);
          setIsCreatingNew(false);
        }}
        position="right"
        size="xl"
        title={editingBranch?.name || 'Новый филиал'}
      >
        {editingBranch && (
          <div className="space-y-5 py-2">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="br-name" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Название точки
                </label>
                <input
                  id="br-name"
                  type="text"
                  value={editingBranch.name}
                  onChange={(e) => setEditingBranch({ ...editingBranch, name: e.target.value })}
                  className="h-9 w-full rounded-xl px-3 text-sm outline-none"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                />
              </div>
              <div>
                <label htmlFor="br-addr" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Адрес филиала
                </label>
                <input
                  id="br-addr"
                  type="text"
                  value={editingBranch.address}
                  onChange={(e) => setEditingBranch({ ...editingBranch, address: e.target.value })}
                  className="h-9 w-full rounded-xl px-3 text-sm outline-none"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                />
              </div>
              <div>
                <label htmlFor="br-prep" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Базовое время приготовления (мин)
                </label>
                <input
                  id="br-prep"
                  type="number"
                  value={editingBranch.prepMinutes}
                  onChange={(e) => setEditingBranch({ ...editingBranch, prepMinutes: Number(e.target.value) })}
                  className="font-mono-tabular h-9 w-full rounded-xl px-3 text-sm outline-none"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                />
              </div>
              <div>
                <label htmlFor="br-tg" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Telegram Chat ID кухни
                </label>
                <input
                  id="br-tg"
                  type="text"
                  value={editingBranch.telegramChatId}
                  onChange={(e) => setEditingBranch({ ...editingBranch, telegramChatId: e.target.value })}
                  className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Открытие кухни
                </label>
                <TimeWheelInput
                  aria-label="Открытие кухни"
                  value={editingBranch.openTime ?? '10:00'}
                  onChange={(val) => {
                    const nextOpen = val || '10:00';
                    const closeVal = editingBranch.closeTime ?? '23:30';
                    setEditingBranch({
                      ...editingBranch,
                      openTime: nextOpen,
                      scheduleSummary: `Ежедневно ${nextOpen}–${closeVal}`,
                    });
                  }}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Закрытие кухни
                </label>
                <TimeWheelInput
                  aria-label="Закрытие кухни"
                  value={editingBranch.closeTime ?? '23:30'}
                  onChange={(val) => {
                    const nextClose = val || '23:30';
                    const openVal = editingBranch.openTime ?? '10:00';
                    setEditingBranch({
                      ...editingBranch,
                      closeTime: nextClose,
                      scheduleSummary: `Ежедневно ${openVal}–${nextClose}`,
                    });
                  }}
                />
              </div>
              <div>
                <label htmlFor="br-slot-step" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Шаг слотов предзаказа
                </label>
                <ThemedSelect
                  id="br-slot-step"
                  ariaLabel="Шаг слотов предзаказа"
                  variant="admin"
                  size="sm"
                  value={String(editingBranch.slotIntervalMinutes ?? 30)}
                  onChange={(val) =>
                    setEditingBranch({ ...editingBranch, slotIntervalMinutes: Number(val) })
                  }
                  options={[
                    { value: '15', label: 'Каждые 15 мин' },
                    { value: '30', label: 'Каждые 30 мин' },
                    { value: '60', label: 'Каждый час (60 мин)' },
                  ]}
                />
              </div>
              <div>
                <label htmlFor="br-preorder-days" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Горизонт предзаказа
                </label>
                <ThemedSelect
                  id="br-preorder-days"
                  ariaLabel="Горизонт предзаказа"
                  variant="admin"
                  size="sm"
                  value={String(editingBranch.preorderDaysAhead ?? 2)}
                  onChange={(val) =>
                    setEditingBranch({ ...editingBranch, preorderDaysAhead: Number(val) })
                  }
                  options={[
                    { value: '1', label: 'Только на сегодня' },
                    { value: '2', label: 'Сегодня и завтра (2 дня)' },
                    { value: '3', label: 'На 3 дня вперёд' },
                    { value: '7', label: 'На неделю (7 дней)' },
                    { value: '30', label: 'На месяц (30 дней)' },
                  ]}
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="br-timezone" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Часовой пояс филиала (для графика, предзаказа и бронирования)
                </label>
                <ThemedSelect
                  id="br-timezone"
                  ariaLabel="Часовой пояс филиала"
                  variant="admin"
                  size="sm"
                  value={editingBranch.timezone || 'Europe/Moscow'}
                  onChange={(val) =>
                    setEditingBranch({ ...editingBranch, timezone: val || 'Europe/Moscow' })
                  }
                  options={BRANCH_TIMEZONE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                />
              </div>
            </div>

            {/* Chapter 13: Kitchen Capacity, Preorder Slot Limit & SLA Thresholds */}
            <div className="space-y-3 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
              <div className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                Мощность кухни, лимиты слотов и SLA
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="br-max-orders" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Макс. заказов на кухне (пусто = ∞)
                  </label>
                  <input
                    id="br-max-orders"
                    type="number"
                    min={1}
                    max={500}
                    value={editingBranch.maxActiveKitchenOrders ?? ''}
                    onChange={(e) =>
                      setEditingBranch({
                        ...editingBranch,
                        maxActiveKitchenOrders: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                    placeholder="Без лимита"
                    className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                    style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                  />
                </div>
                <div>
                  <label htmlFor="br-warn-pct" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Порог высокой загрузки (%)
                  </label>
                  <input
                    id="br-warn-pct"
                    type="number"
                    min={10}
                    max={100}
                    value={editingBranch.warnLoadPercent ?? 75}
                    onChange={(e) =>
                      setEditingBranch({ ...editingBranch, warnLoadPercent: Number(e.target.value) })
                    }
                    className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                    style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                  />
                </div>
                <div>
                  <label htmlFor="br-extra-min" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Доп. минуты при загрузке (+мин)
                  </label>
                  <input
                    id="br-extra-min"
                    type="number"
                    min={0}
                    max={180}
                    value={editingBranch.overloadExtraMinutes ?? 15}
                    onChange={(e) =>
                      setEditingBranch({
                        ...editingBranch,
                        overloadExtraMinutes: Number(e.target.value),
                      })
                    }
                    className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                    style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                  />
                </div>
                <div>
                  <label htmlFor="br-slot-cap" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Лимит на слот предзаказа
                  </label>
                  <input
                    id="br-slot-cap"
                    type="number"
                    min={1}
                    max={500}
                    value={editingBranch.maxOrdersPerPreorderSlot ?? ''}
                    onChange={(e) =>
                      setEditingBranch({
                        ...editingBranch,
                        maxOrdersPerPreorderSlot: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                    placeholder="Без лимита"
                    className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                    style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                  />
                </div>
                <div>
                  <label htmlFor="br-sla-warn" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    SLA предупреждение (мин)
                  </label>
                  <input
                    id="br-sla-warn"
                    type="number"
                    min={5}
                    max={360}
                    value={editingBranch.slaWarnMinutes ?? 25}
                    onChange={(e) =>
                      setEditingBranch({ ...editingBranch, slaWarnMinutes: Number(e.target.value) })
                    }
                    className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                    style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                  />
                </div>
                <div>
                  <label htmlFor="br-sla-crit" className="mb-1 block text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    SLA критично (мин)
                  </label>
                  <input
                    id="br-sla-crit"
                    type="number"
                    min={10}
                    max={720}
                    value={editingBranch.slaCriticalMinutes ?? 40}
                    onChange={(e) =>
                      setEditingBranch({
                        ...editingBranch,
                        slaCriticalMinutes: Number(e.target.value),
                      })
                    }
                    className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs outline-none"
                    style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                  />
                </div>
              </div>

              <div
                className="flex items-center justify-between rounded-xl px-3 py-2.5 text-xs"
                style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
              >
                <div>
                  <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Авто-пауза срочных (ASAP) заказов при перегрузе кухни
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    Когда активных заказов ≥ лимита, витрина предложит гостю оформить предзаказ на свободный слот
                  </div>
                </div>
                <Switch
                  size="xs"
                  color="indigo"
                  checked={Boolean(editingBranch.autoPauseOnOverload)}
                  onChange={(e) =>
                    setEditingBranch({ ...editingBranch, autoPauseOnOverload: e.currentTarget.checked })
                  }
                  aria-label="Авто-пауза ASAP при перегрузе"
                />
              </div>
            </div>

            {/* Fulfillment & Payment Toggles */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 text-xs">
              {(
                [
                  { key: 'deliveryEnabled', label: 'Доставка' },
                  { key: 'pickupEnabled', label: 'Самовывоз' },
                  { key: 'preorderEnabled', label: 'Предзаказ по слотам' },
                  { key: 'paymentCash', label: 'Наличные курьеру' },
                  { key: 'paymentTerminal', label: 'Терминал курьеру' },
                  { key: 'paymentTransfer', label: 'Перевод при получении' },
                ] as const
              ).map((toggle) => (
                <div
                  key={toggle.key}
                  className="flex items-center justify-between rounded-xl px-3 py-2.5"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
                >
                  <span style={{ color: 'var(--restavo-heading)' }}>{toggle.label}</span>
                  <Switch
                    size="xs"
                    color="indigo"
                    checked={editingBranch[toggle.key]}
                    onChange={() => setEditingBranch({ ...editingBranch, [toggle.key]: !editingBranch[toggle.key] })}
                    aria-label={toggle.label}
                  />
                </div>
              ))}
            </div>

            {/* Interactive Real Map Delivery Zone Polygons Editor */}
            <div className="space-y-3 pt-2" style={{ borderTop: '1px solid var(--restavo-border)' }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    Карта и полигоны зон доставки (GPS)
                  </div>
                  <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                    Нарисуйте зоны для этого филиала: сервер проверяет корректность GPS-полигонов и учитывает паузу зон при маршрутизации
                  </div>
                </div>
                <button
                  type="button"
                  onClick={addZonePolygon}
                  className="h-8 rounded-lg px-3 text-xs font-semibold whitespace-nowrap"
                  style={{ backgroundColor: 'var(--restavo-accent-soft)', color: 'var(--restavo-accent)' }}
                >
                  + Добавить зону
                </button>
              </div>

              <DeliveryZoneMapEditor
                branch={editingBranch}
                allBranches={branches}
                activeZoneId={activeZoneId}
                onSelectZone={(zId) => setActiveZoneId(zId)}
                onChangeZoneGeoPoints={(zId, nextGeoPoints) =>
                  setEditingBranch((prev) =>
                    prev
                      ? {
                          ...prev,
                          zones: prev.zones.map((z) =>
                            z.id === zId ? { ...z, geoPoints: nextGeoPoints } : z,
                          ),
                        }
                      : prev,
                  )
                }
                onChangeBranchCoords={(lat, lon, resolvedAddress) =>
                  setEditingBranch((prev) =>
                    prev
                      ? {
                          ...prev,
                          lat,
                          lon,
                          ...(resolvedAddress ? { address: resolvedAddress } : {}),
                        }
                      : prev,
                  )
                }
              />

              {/* Zones list & inspector */}
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {editingBranch.zones.map((zone) => {
                  const selected = activeZoneId === zone.id;
                  const zoneActive = zone.active !== false;
                  return (
                    <div
                      key={zone.id}
                      onClick={() => setActiveZoneId(zone.id)}
                      className="cursor-pointer rounded-xl p-3 text-xs space-y-2 transition-colors"
                      style={{
                        backgroundColor: selected ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
                        border: selected ? `1.5px solid ${zone.color}` : '1px solid var(--restavo-border)',
                        opacity: zoneActive ? 1 : 0.65,
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <input
                            type="color"
                            value={zone.color}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              setEditingBranch({
                                ...editingBranch,
                                zones: editingBranch.zones.map((z) =>
                                  z.id === zone.id ? { ...z, color: e.target.value } : z,
                                ),
                              })
                            }
                            aria-label={`Цвет зоны ${zone.name}`}
                            className="h-5 w-6 shrink-0 cursor-pointer rounded border-0 bg-transparent"
                          />
                          <input
                            type="text"
                            value={zone.name}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              setEditingBranch({
                                ...editingBranch,
                                zones: editingBranch.zones.map((z) =>
                                  z.id === zone.id ? { ...z, name: e.target.value } : z,
                                ),
                              })
                            }
                            aria-label="Название зоны"
                            className="min-w-0 flex-1 bg-transparent font-semibold outline-none"
                            style={{ color: 'var(--restavo-heading)' }}
                          />
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                          <Switch
                            size="xs"
                            color="indigo"
                            checked={zoneActive}
                            onChange={(e) =>
                              setEditingBranch({
                                ...editingBranch,
                                zones: editingBranch.zones.map((z) =>
                                  z.id === zone.id ? { ...z, active: e.currentTarget.checked } : z,
                                ),
                              })
                            }
                            aria-label={`Активность зоны ${zone.name}`}
                          />
                          <input
                            type="text"
                            value={zone.etaMinutes}
                            onChange={(e) =>
                              setEditingBranch({
                                ...editingBranch,
                                zones: editingBranch.zones.map((z) =>
                                  z.id === zone.id ? { ...z, etaMinutes: e.target.value } : z,
                                ),
                              })
                            }
                            aria-label="Время доставки зоны"
                            className="font-mono-tabular w-20 rounded px-1.5 py-0.5 text-right text-[11px] outline-none"
                            style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                          />
                          {editingBranch.zones.length > 1 && (
                            <button
                              type="button"
                              onClick={() => {
                                const remaining = editingBranch.zones.filter((z) => z.id !== zone.id);
                                setEditingBranch({ ...editingBranch, zones: remaining });
                                if (activeZoneId === zone.id) {
                                  setActiveZoneId(remaining[0]?.id ?? null);
                                }
                              }}
                              aria-label={`Удалить зону ${zone.name}`}
                              className="rounded p-1 hover:opacity-80"
                              style={{ color: '#DC2626' }}
                            >
                              <TrashBinTrashIcon size={14} />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <div className="text-[10px]" style={{ color: 'var(--restavo-muted)' }}>Доставка (₽)</div>
                          <input
                            type="number"
                            value={zone.deliveryFee}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              setEditingBranch({
                                ...editingBranch,
                                zones: editingBranch.zones.map((z) =>
                                  z.id === zone.id ? { ...z, deliveryFee: Number(e.target.value) } : z,
                                ),
                              })
                            }
                            aria-label={`Стоимость доставки ${zone.name}`}
                            className="font-mono-tabular mt-0.5 h-7 w-full rounded px-1.5 text-xs"
                            style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                          />
                        </div>
                        <div>
                          <div className="text-[10px]" style={{ color: 'var(--restavo-muted)' }}>Беспл. от (₽)</div>
                          <input
                            type="number"
                            value={zone.freeFromAmount}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              setEditingBranch({
                                ...editingBranch,
                                zones: editingBranch.zones.map((z) =>
                                  z.id === zone.id ? { ...z, freeFromAmount: Number(e.target.value) } : z,
                                ),
                              })
                            }
                            aria-label={`Бесплатная доставка от ${zone.name}`}
                            className="font-mono-tabular mt-0.5 h-7 w-full rounded px-1.5 text-xs"
                            style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                          />
                        </div>
                        <div>
                          <div className="text-[10px]" style={{ color: 'var(--restavo-muted)' }}>Мин. заказ</div>
                          <input
                            type="number"
                            value={zone.minOrderAmount}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              setEditingBranch({
                                ...editingBranch,
                                zones: editingBranch.zones.map((z) =>
                                  z.id === zone.id ? { ...z, minOrderAmount: Number(e.target.value) } : z,
                                ),
                              })
                            }
                            aria-label={`Минимальный заказ ${zone.name}`}
                            className="font-mono-tabular mt-0.5 h-7 w-full rounded px-1.5 text-xs"
                            style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                          />
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px]" style={{ color: 'var(--restavo-muted)' }}>
                          Ключевые улицы (резерв без координат, через запятую)
                        </div>
                        <input
                          type="text"
                          value={(zone.streetKeywords ?? []).join(', ')}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const parsed = e.target.value
                              .split(',')
                              .map((s) => s.trim())
                              .filter(Boolean);
                            setEditingBranch({
                              ...editingBranch,
                              zones: editingBranch.zones.map((z) =>
                                z.id === zone.id ? { ...z, streetKeywords: parsed } : z,
                              ),
                            });
                          }}
                          placeholder="невский, рубинштейна, восстания..."
                          aria-label={`Улицы и ориентиры ${zone.name}`}
                          className="mt-0.5 h-7 w-full rounded px-2 text-[11px] outline-none"
                          style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3">
              <button
                type="button"
                onClick={() => {
                  setEditingBranch(null);
                  setIsCreatingNew(false);
                }}
                className="h-10 rounded-xl px-4 text-xs font-semibold"
                style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-text)' }}
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={savingBranch}
                onClick={saveBranch}
                className="h-10 rounded-xl px-5 text-xs font-semibold"
                style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
              >
                {savingBranch ? 'Сохранение...' : isCreatingNew ? 'Создать филиал' : 'Сохранить филиал'}
              </button>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
