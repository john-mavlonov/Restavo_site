import React, { useMemo, useState } from 'react';
import { Drawer, Switch } from '@mantine/core';
import { AddCircleIcon, TrashBinTrashIcon } from '../icons/SolarIcons';
import { AppIcon } from '../icons/AppIcon';
import { usePlatform } from '../../context/PlatformContext';
import type { Branch, DeliveryZonePolygon } from '../../types/domain';
import { canCreateBranch } from '../../utils/commerceEngine';
import { DeliveryZoneMapEditor } from '../admin/DeliveryZoneMapEditor';
import { ThemedSelect } from '../ui/ThemedSelect';

export function BranchesView() {
  const { branches, setBranches, orders, license, notifySuccess, notifyInfo } = usePlatform();
  const [search, setSearch] = useState('');
  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);
  const [activeZoneId, setActiveZoneId] = useState<string | null>(null);

  const branchQuota = canCreateBranch(branches.length, license);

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
    setEditingBranch(fresh);
    setActiveZoneId(fresh.zones[0].id);
  };

  const saveBranch = () => {
    if (!editingBranch || !editingBranch.name.trim()) return;
    setBranches((prev) => {
      const exists = prev.some((b) => b.id === editingBranch.id);
      return exists ? prev.map((b) => (b.id === editingBranch.id ? editingBranch : b)) : [...prev, editingBranch];
    });
    notifySuccess('Филиал сохранён', `${editingBranch.name} · зон доставки: ${editingBranch.zones.length}`);
    setEditingBranch(null);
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
            Филиалы и полигоны доставки (1…N)
          </h2>
          <p className="text-sm" style={{ color: 'var(--restavo-muted)' }}>
            Неограниченная мультифилиальность с мягким лимитом лицензии RESTAVO:{' '}
            <span className="font-mono-tabular font-semibold" style={{ color: 'var(--restavo-heading)' }}>
              {branches.length} / {license.maxBranches === null ? '∞' : license.maxBranches}
            </span>
          </p>
        </div>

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
          const activeOrdersCount = orders.filter(
            (o) => o.branchId === branch.id && o.status !== 'DELIVERED' && o.status !== 'CANCELLED',
          ).length;
          const statusColor =
            branch.status === 'open' ? '#059669' : branch.status === 'paused' ? '#D97706' : '#DC2626';
          const statusText =
            branch.status === 'open' ? 'Открыт' : branch.status === 'paused' ? 'На паузе' : 'Закрыт';

          return (
            <div key={branch.id} className="restavo-surface flex flex-col justify-between gap-4 p-5">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    {branch.name}
                  </h3>
                  <span className="text-xs font-semibold" style={{ color: statusColor }}>
                    {statusText}
                  </span>
                </div>
                <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  {branch.address} · {branch.scheduleSummary}
                </div>
                <div className="text-xs" style={{ color: 'var(--restavo-text)' }}>
                  Активных заказов: <strong className="font-mono-tabular">{activeOrdersCount}</strong> · Зон доставки:{' '}
                  <strong className="font-mono-tabular">{branch.zones.length}</strong> · Готовка:{' '}
                  <strong className="font-mono-tabular">{branch.prepMinutes} мин</strong>
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 text-xs" style={{ borderTop: '1px solid var(--restavo-border)' }}>
                <button
                  type="button"
                  onClick={() => {
                    const next = branch.status === 'open' ? 'paused' : 'open';
                    setBranches((prev) => prev.map((b) => (b.id === branch.id ? { ...b, status: next } : b)));
                    notifyInfo(branch.name, next === 'paused' ? 'Приём заказов на паузе' : 'Приём заказов открыт');
                  }}
                  className="font-medium"
                  style={{ color: branch.status === 'open' ? '#D97706' : '#059669' }}
                >
                  {branch.status === 'open' ? 'Поставить на паузу' : 'Возобновить работу'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingBranch({
                      ...branch,
                      openTime: branch.openTime ?? '10:00',
                      closeTime: branch.closeTime ?? '23:30',
                      preorderDaysAhead: branch.preorderDaysAhead ?? 2,
                      slotIntervalMinutes: branch.slotIntervalMinutes ?? 30,
                      zones: branch.zones.map((z) => ({
                        ...z,
                        streetKeywords: z.streetKeywords ? [...z.streetKeywords] : [],
                        geoPoints: z.geoPoints ? z.geoPoints.map(([la, lo]) => [la, lo] as [number, number]) : [],
                      })),
                    });
                    setActiveZoneId(branch.zones[0]?.id ?? null);
                  }}
                  className="font-semibold"
                  style={{ color: 'var(--restavo-accent)' }}
                >
                  Настроить и зоны
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Branch & Delivery Polygon Drawer */}
      <Drawer
        opened={Boolean(editingBranch)}
        onClose={() => setEditingBranch(null)}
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
                  Время приготовления (мин)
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
                <label htmlFor="br-open" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Открытие кухни
                </label>
                <input
                  id="br-open"
                  type="time"
                  value={editingBranch.openTime ?? '10:00'}
                  onChange={(e) => {
                    const nextOpen = e.target.value || '10:00';
                    const closeVal = editingBranch.closeTime ?? '23:30';
                    setEditingBranch({
                      ...editingBranch,
                      openTime: nextOpen,
                      scheduleSummary: `Ежедневно ${nextOpen}–${closeVal}`,
                    });
                  }}
                  className="font-mono-tabular h-9 w-full rounded-xl px-3 text-sm outline-none"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
                />
              </div>
              <div>
                <label htmlFor="br-close" className="mb-1 block text-xs" style={{ color: 'var(--restavo-muted)' }}>
                  Закрытие кухни
                </label>
                <input
                  id="br-close"
                  type="time"
                  value={editingBranch.closeTime ?? '23:30'}
                  onChange={(e) => {
                    const nextClose = e.target.value || '23:30';
                    const openVal = editingBranch.openTime ?? '10:00';
                    setEditingBranch({
                      ...editingBranch,
                      closeTime: nextClose,
                      scheduleSummary: `Ежедневно ${openVal}–${nextClose}`,
                    });
                  }}
                  className="font-mono-tabular h-9 w-full rounded-xl px-3 text-sm outline-none"
                  style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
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
                  ]}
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
                    Нарисуйте зоны для этого филиала: система автоматически отправит заказ доставки на нужную точку по координатам DaData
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
                onChangeBranchCoords={(lat, lon) =>
                  setEditingBranch((prev) => (prev ? { ...prev, lat, lon } : prev))
                }
              />

              {/* Zones list & inspector */}
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {editingBranch.zones.map((zone) => {
                  const selected = activeZoneId === zone.id;
                  return (
                    <div
                      key={zone.id}
                      onClick={() => setActiveZoneId(zone.id)}
                      className="cursor-pointer rounded-xl p-3 text-xs space-y-2 transition-colors"
                      style={{
                        backgroundColor: selected ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
                        border: selected ? `1.5px solid ${zone.color}` : '1px solid var(--restavo-border)',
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
                        <div className="flex items-center gap-1.5 shrink-0">
                          <input
                            type="text"
                            value={zone.etaMinutes}
                            onClick={(e) => e.stopPropagation()}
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
                              onClick={(e) => {
                                e.stopPropagation();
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
                onClick={() => setEditingBranch(null)}
                className="h-10 rounded-xl px-4 text-xs font-semibold"
                style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-text)' }}
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={saveBranch}
                className="h-10 rounded-xl px-5 text-xs font-semibold"
                style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
              >
                Сохранить филиал
              </button>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
