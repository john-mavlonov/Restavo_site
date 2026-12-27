import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { NumericInput } from '../ui/NumericInput';
import { AddCircleIcon, TrashBinTrashIcon } from '../icons/SolarIcons';
import { AppIcon } from '../icons/AppIcon';
import { apiV1 } from '../../api/client';
import type {
  Branch,
  CourierRecord,
  CourierStatus,
  CourierVehicleType,
  Order,
  OrderStatus,
} from '../../types/domain';
import { getNextOrderAction } from '../../utils/commerceEngine';
import { notifyError, notifySuccess } from '../../utils/toastBus';
import { ThemedSelect } from '../ui/ThemedSelect';

interface CourierBoardProps {
  orders: Order[];
  branches: Branch[];
  selectedBranchId?: string;
  onAdvanceStatus: (order: Order, nextStatus: OrderStatus, label: string) => void;
  onSelectOrder: (order: Order) => void;
  onCopyAddress: (address: string) => void;
  onRefreshWorkspace?: () => Promise<void> | void;
}

const PAYMENT_COLLECTION_LABEL: Record<Order['paymentMethod'], string> = {
  online_tbank_sbp: 'Т-Банк СБП',
  online_yookassa: 'ЮKassa',
  card_courier: 'Терминал курьеру',
  cash: 'Наличными курьеру',
  transfer: 'Перевод',
};

const VEHICLE_LABELS: Record<CourierVehicleType, string> = {
  walk: 'Пеший',
  bike: 'Велосипед',
  scooter: 'Самокат / Мопед',
  car: 'Авто',
};

const COURIER_STATUS_META: Record<CourierStatus, { label: string; color: string }> = {
  available: { label: 'На смене', color: '#059669' },
  on_delivery: { label: 'На доставке', color: '#2563EB' },
  offline: { label: 'Офлайн', color: '#625E75' },
};

export function CourierBoard({
  orders,
  branches,
  selectedBranchId,
  onAdvanceStatus,
  onSelectOrder,
  onCopyAddress,
  onRefreshWorkspace,
}: CourierBoardProps) {
  const [couriers, setCouriers] = useState<CourierRecord[]>([]);
  const [loadingCouriers, setLoadingCouriers] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('+7 ');
  const [newBranchId, setNewBranchId] = useState('');
  const [newVehicle, setNewVehicle] = useState<CourierVehicleType>('car');
  const [newMaxOrders, setNewMaxOrders] = useState(3);
  const [savingCourier, setSavingCourier] = useState(false);
  const [assigningOrderId, setAssigningOrderId] = useState<string | null>(null);

  const branchFilter = selectedBranchId && selectedBranchId !== 'all' ? selectedBranchId : undefined;

  const loadCouriers = useCallback(async () => {
    setLoadingCouriers(true);
    try {
      const res = await apiV1.listCouriers(branchFilter);
      setCouriers(res.couriers);
    } catch {
      // silent fallback; orders still work
    } finally {
      setLoadingCouriers(false);
    }
  }, [branchFilter]);

  useEffect(() => {
    loadCouriers();
  }, [loadCouriers, orders.length]);

  useEffect(() => {
    if (!newBranchId && branches.length > 0) {
      setNewBranchId(branchFilter ?? branches[0].id);
    }
  }, [branches, branchFilter, newBranchId]);

  const readyOrders = useMemo(
    () => orders.filter((o) => o.status === 'READY_FOR_PICKUP'),
    [orders],
  );
  const enRouteOrders = useMemo(
    () => orders.filter((o) => o.status === 'OUT_FOR_DELIVERY'),
    [orders],
  );

  const handleCreateCourier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newPhone.trim() || !newBranchId) return;
    setSavingCourier(true);
    try {
      const res = await apiV1.createCourier({
        branchId: newBranchId,
        name: newName.trim(),
        phone: newPhone.trim(),
        vehicleType: newVehicle,
        status: 'available',
        active: true,
        maxConcurrentOrders: Math.max(1, Math.min(20, Number(newMaxOrders) || 3)),
      });
      notifySuccess('Курьер добавлен', `${res.courier.name} (${VEHICLE_LABELS[res.courier.vehicleType]})`);
      setNewName('');
      setNewPhone('+7 ');
      setShowAddForm(false);
      await loadCouriers();
    } catch (err) {
      notifyError('Не удалось добавить курьера', err instanceof Error ? err.message : 'Ошибка сервера');
    } finally {
      setSavingCourier(false);
    }
  };

  const handleToggleShiftStatus = async (courier: CourierRecord) => {
    const nextStatus: CourierStatus = courier.status === 'offline' ? 'available' : 'offline';
    try {
      await apiV1.updateCourier(courier.id, { status: nextStatus });
      notifySuccess(courier.name, nextStatus === 'available' ? 'Вышел на смену' : 'Переведён в офлайн');
      await loadCouriers();
    } catch (err) {
      notifyError('Не удалось обновить статус', err instanceof Error ? err.message : 'Ошибка');
    }
  };

  const handleDeleteCourier = async (courier: CourierRecord) => {
    try {
      await apiV1.deleteCourier(courier.id);
      notifySuccess('Курьер удалён', courier.name);
      await loadCouriers();
    } catch (err) {
      notifyError('Удаление заблокировано', err instanceof Error ? err.message : 'Ошибка');
    }
  };

  const handleAssignCourier = async (order: Order, courierId: string) => {
    setAssigningOrderId(order.id);
    try {
      if (!courierId) {
        await apiV1.unassignCourierFromOrder(order.id, 'Снят оператором');
        notifySuccess(order.orderNumber, 'Курьер снят с заказа');
      } else {
        const res = await apiV1.assignCourierToOrder(order.id, courierId);
        notifySuccess(order.orderNumber, `Назначен курьер: ${res.dispatch.courierName}`);
      }
      await Promise.all([loadCouriers(), onRefreshWorkspace?.()]);
    } catch (err) {
      notifyError('Не удалось назначить курьера', err instanceof Error ? err.message : 'Ошибка');
    } finally {
      setAssigningOrderId(null);
    }
  };

  const renderCard = (order: Order) => {
    const branchName = branches.find((b) => b.id === order.branchId)?.name ?? order.branchId;
    const nextAction =
      order.status === 'READY_FOR_PICKUP' && order.fulfillment === 'delivery'
        ? { nextStatus: 'OUT_FOR_DELIVERY' as OrderStatus, label: 'Забрал в доставку' }
        : getNextOrderAction(order.status, order.fulfillment);
    const isPaidOnline = order.paymentStatus === 'paid';
    const cleanTel = order.customerPhone.replace(/[^\d+]/g, '');

    const branchCouriers = couriers.filter(
      (c) =>
        c.branchId === order.branchId &&
        c.active &&
        (c.status !== 'offline' || c.id === order.courierId),
    );

    return (
      <article key={order.id} className="restavo-surface flex flex-col justify-between overflow-hidden">
        <div className="space-y-3 p-4">
          <div className="flex items-start justify-between gap-2">
            <button
              type="button"
              onClick={() => onSelectOrder(order)}
              className="text-left hover:opacity-80"
            >
              <div className="font-mono-tabular text-lg font-bold" style={{ color: 'var(--restavo-heading)' }}>
                {order.orderNumber}
              </div>
              <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                {branchName} · {order.fulfillment === 'pickup' ? 'Самовывоз' : 'Доставка'} · {order.createdAt}
              </div>
            </button>

            <div className="text-right">
              <div
                className="font-mono-tabular text-sm font-bold"
                style={{ color: isPaidOnline ? '#059669' : '#D97706' }}
              >
                {isPaidOnline ? 'Оплачен онлайн' : `К получению: ${order.total.toLocaleString('ru-RU')} ₽`}
              </div>
              <div className="text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                {PAYMENT_COLLECTION_LABEL[order.paymentMethod]}
              </div>
            </div>
          </div>

          {order.preorderSlot && (
            <div
              className="flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--restavo-accent-soft)',
                color: 'var(--restavo-accent)',
              }}
            >
              <AppIcon name="alarm" size={14} className="shrink-0" />
              <span>Ко времени: {order.preorderSlot}</span>
            </div>
          )}

          {/* Courier Assignment Selector (delivery orders only) */}
          {order.fulfillment === 'delivery' && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
              }}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <AppIcon name="delivery" size={14} style={{ color: 'var(--restavo-accent)' }} />
                <span className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                  Курьер:
                </span>
                {order.courierName ? (
                  <span className="truncate" style={{ color: 'var(--restavo-text)' }}>
                    {order.courierName}
                    {order.courierPhone ? ` · ${order.courierPhone}` : ''}
                  </span>
                ) : (
                  <span style={{ color: 'var(--restavo-muted)' }}>Не назначен</span>
                )}
              </div>

              <div className="w-52 shrink-0">
                <ThemedSelect
                  ariaLabel={`Назначить курьера для ${order.orderNumber}`}
                  variant="admin"
                  size="sm"
                  disabled={assigningOrderId === order.id}
                  value={order.courierId ?? ''}
                  onChange={(val) => handleAssignCourier(order, val)}
                  options={[
                    { value: '', label: order.courierId ? '— Снять курьера —' : 'Назначить курьера...' },
                    ...branchCouriers.map((c) => ({
                      value: c.id,
                      label: `${c.name} (${c.activeOrdersCount}/${c.maxConcurrentOrders} · ${VEHICLE_LABELS[c.vehicleType]})`,
                    })),
                  ]}
                />
              </div>
            </div>
          )}

          {/* Address & Contact */}
          <div
            className="space-y-2 rounded-xl p-3 text-xs"
            style={{ backgroundColor: 'var(--restavo-section)' }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                <AppIcon name="locationPin" size={14} className="mt-0.5 shrink-0" style={{ color: 'var(--restavo-accent)' }} />
                <div className="min-w-0">
                  <div className="font-semibold leading-snug" style={{ color: 'var(--restavo-heading)' }}>
                    {order.fulfillment === 'pickup'
                      ? `Самовывоз из филиала «${branchName}»`
                      : order.address || 'Адрес не указан'}
                  </div>
                  <div className="mt-0.5 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                    {order.customerName} · {order.customerPhone}
                  </div>
                </div>
              </div>

              {order.address && order.fulfillment === 'delivery' && (
                <button
                  type="button"
                  onClick={() => onCopyAddress(order.address!)}
                  aria-label={`Скопировать адрес ${order.orderNumber}`}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold"
                  style={{
                    backgroundColor: 'var(--restavo-surface)',
                    border: '1px solid var(--restavo-border)',
                    color: 'var(--restavo-heading)',
                  }}
                >
                  <AppIcon name="copy" size={12} />
                  <span>Адрес</span>
                </button>
              )}
            </div>

            {order.comment && (
              <div className="border-t pt-2 text-xs" style={{ borderColor: 'var(--restavo-border)', color: 'var(--restavo-text)' }}>
                <strong>Комментарий:</strong> {order.comment}
              </div>
            )}
          </div>

          {/* Compact Items Summary */}
          <div className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
            {order.items.map((it) => `${it.quantity}× ${it.productName}`).join(' · ')}
          </div>
        </div>

        {/* Bottom 1-Tap Actions */}
        <div
          className="flex items-center gap-2 p-3"
          style={{
            backgroundColor: 'var(--restavo-section)',
            borderTop: '1px solid var(--restavo-border)',
          }}
        >
          {cleanTel && (
            <a
              href={`tel:${cleanTel}`}
              className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-opacity hover:opacity-85"
              style={{
                backgroundColor: 'var(--restavo-surface)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            >
              <AppIcon name="phone" size={14} />
              <span>Позвонить</span>
            </a>
          )}

          {nextAction && (
            <button
              type="button"
              onClick={() => onAdvanceStatus(order, nextAction.nextStatus, nextAction.label)}
              className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl text-xs font-bold text-white transition-opacity hover:opacity-90"
              style={{
                backgroundColor:
                  order.status === 'OUT_FOR_DELIVERY' ? '#059669' : 'var(--restavo-accent)',
              }}
            >
              {order.status === 'OUT_FOR_DELIVERY' ? (
                <AppIcon name="check" size={15} />
              ) : (
                <AppIcon name="delivery" size={15} />
              )}
              <span>{nextAction.label}</span>
            </button>
          )}
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-5">
      {/* Courier Roster & COD Settlement Strip */}
      <section className="restavo-surface p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
              Штат курьеров и расчёты COD за смену
            </h3>
            <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
              Назначайте курьеров на готовые заказы — при завершении доставки автоматически фиксируется сумма к сдаче в кассу
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold whitespace-nowrap"
            style={{
              backgroundColor: showAddForm ? 'var(--restavo-section)' : 'var(--restavo-accent)',
              color: showAddForm ? 'var(--restavo-heading)' : 'var(--restavo-accent-contrast)',
              border: showAddForm ? '1px solid var(--restavo-border)' : 'none',
            }}
          >
            <AddCircleIcon size={15} />
            <span>{showAddForm ? 'Скрыть форму' : 'Добавить курьера'}</span>
          </button>
        </div>

        {showAddForm && (
          <form
            onSubmit={handleCreateCourier}
            className="grid grid-cols-1 gap-2.5 rounded-xl p-3 sm:grid-cols-2 lg:grid-cols-6"
            style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
          >
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Имя курьера *"
              aria-label="Имя курьера"
              required
              className="h-9 rounded-xl px-3 text-xs outline-none"
              style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
            />
            <input
              type="text"
              value={newPhone}
              onChange={(e) => setNewPhone(e.target.value)}
              placeholder="+7 (999) 000-00-00 *"
              aria-label="Телефон курьера"
              required
              className="font-mono-tabular h-9 rounded-xl px-3 text-xs outline-none"
              style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
            />
            <ThemedSelect
              ariaLabel="Филиал курьера"
              variant="admin"
              size="sm"
              value={newBranchId}
              onChange={setNewBranchId}
              options={branches.map((b) => ({ value: b.id, label: b.name }))}
            />
            <ThemedSelect
              ariaLabel="Транспорт курьера"
              variant="admin"
              size="sm"
              value={newVehicle}
              onChange={(v) => setNewVehicle(v as CourierVehicleType)}
              options={[
                { value: 'car', label: 'Авто' },
                { value: 'scooter', label: 'Самокат / Мопед' },
                { value: 'bike', label: 'Велосипед' },
                { value: 'walk', label: 'Пеший' },
              ]}
            />
            <NumericInput
              min={1}
              max={20}
              value={newMaxOrders}
              onChange={(e) => setNewMaxOrders(Number(e.target.value))}
              placeholder="Лимит заказов"
              aria-label="Максимум одновременных заказов"
              className="font-mono-tabular h-9 rounded-xl px-3 text-xs outline-none"
              style={{ backgroundColor: 'var(--restavo-surface)', border: '1px solid var(--restavo-border)', color: 'var(--restavo-heading)' }}
            />
            <button
              type="submit"
              disabled={savingCourier}
              className="h-9 rounded-xl px-3 text-xs font-semibold"
              style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
            >
              {savingCourier ? 'Сохранение...' : 'Сохранить'}
            </button>
          </form>
        )}

        {loadingCouriers && couriers.length === 0 ? (
          <div className="py-4 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Загрузка списка курьеров...
          </div>
        ) : couriers.length === 0 ? (
          <div
            className="rounded-xl p-4 text-center text-xs"
            style={{ backgroundColor: 'var(--restavo-section)', color: 'var(--restavo-muted)' }}
          >
            Курьеры ещё не добавлены. Нажмите «Добавить курьера», чтобы вести диспетчеризацию и расчёт наличных за смену.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--restavo-border)', color: 'var(--restavo-muted)' }}>
                  <th className="px-3 py-2 font-semibold">Курьер</th>
                  <th className="px-3 py-2 font-semibold">Филиал</th>
                  <th className="px-3 py-2 font-semibold">Статус</th>
                  <th className="px-3 py-2 font-semibold text-right">В работе</th>
                  <th className="px-3 py-2 font-semibold text-right">Доставлено сегодня</th>
                  <th className="px-3 py-2 font-semibold text-right">COD в пути / собрано</th>
                  <th className="px-3 py-2 font-semibold text-right">Действия</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--restavo-border)' }}>
                {couriers.map((c) => {
                  const st = COURIER_STATUS_META[c.status];
                  const bName = branches.find((b) => b.id === c.branchId)?.name ?? c.branchId;
                  return (
                    <tr key={c.id}>
                      <td className="px-3 py-2">
                        <div className="font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                          {c.name}
                        </div>
                        <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
                          {c.phone} · {VEHICLE_LABELS[c.vehicleType]}
                        </div>
                      </td>
                      <td className="px-3 py-2" style={{ color: 'var(--restavo-text)' }}>
                        {bName}
                      </td>
                      <td className="px-3 py-2">
                        <span className="font-semibold" style={{ color: st.color }}>
                          {st.label}
                        </span>
                      </td>
                      <td className="font-mono-tabular px-3 py-2 text-right font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                        {c.activeOrdersCount} / {c.maxConcurrentOrders}
                      </td>
                      <td className="font-mono-tabular px-3 py-2 text-right" style={{ color: 'var(--restavo-text)' }}>
                        {c.deliveredTodayCount}
                      </td>
                      <td className="font-mono-tabular px-3 py-2 text-right">
                        <span style={{ color: c.codExpectedTotal > 0 ? '#D97706' : 'var(--restavo-muted)' }}>
                          {c.codExpectedTotal.toLocaleString('ru-RU')} ₽
                        </span>
                        <span style={{ color: 'var(--restavo-muted)' }}> / </span>
                        <span className="font-semibold" style={{ color: '#059669' }}>
                          {c.codCollectedTotal.toLocaleString('ru-RU')} ₽
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleToggleShiftStatus(c)}
                            className="font-medium hover:opacity-80"
                            style={{ color: c.status === 'offline' ? '#059669' : '#D97706' }}
                          >
                            {c.status === 'offline' ? 'На смену' : 'Офлайн'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteCourier(c)}
                            aria-label={`Удалить курьера ${c.name}`}
                            className="rounded p-1 hover:opacity-80"
                            style={{ color: '#DC2626' }}
                          >
                            <TrashBinTrashIcon size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Active Ready & En-Route Orders */}
      {readyOrders.length === 0 && enRouteOrders.length === 0 ? (
        <div className="restavo-surface flex flex-col items-center justify-center gap-2 py-12 text-center">
          <AppIcon name="delivery" size={32} style={{ color: 'var(--restavo-muted)' }} />
          <div className="text-base font-semibold" style={{ color: 'var(--restavo-heading)' }}>
            Нет активных доставок к выдаче
          </div>
          <p className="max-w-md text-xs" style={{ color: 'var(--restavo-muted)' }}>
            Как только кухня переведёт заказ в статус «Готов», он сразу появится здесь для назначения курьера.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                Готовы к забору / выдаче
              </h3>
              <span className="font-mono-tabular text-xs font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                {readyOrders.length}
              </span>
            </div>
            {readyOrders.length === 0 ? (
              <div className="restavo-surface p-6 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Все готовые заказы уже забраны курьерами.
              </div>
            ) : (
              <div className="space-y-3">{readyOrders.map(renderCard)}</div>
            )}
          </section>

          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold" style={{ color: 'var(--restavo-heading)' }}>
                В пути у курьера
              </h3>
              <span className="font-mono-tabular text-xs font-semibold" style={{ color: 'var(--restavo-muted)' }}>
                {enRouteOrders.length}
              </span>
            </div>
            {enRouteOrders.length === 0 ? (
              <div className="restavo-surface p-6 text-center text-xs" style={{ color: 'var(--restavo-muted)' }}>
                Сейчас нет заказов в пути.
              </div>
            ) : (
              <div className="space-y-3">{enRouteOrders.map(renderCard)}</div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
