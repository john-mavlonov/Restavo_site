/**
 * Chapter 13 (ARC-136..ARC-140): Logistics, Branch Capacity & Dynamic ETA,
 * Courier Roster & Dispatch Assignment (COD Settlement), Real-Time SLA Watchdog,
 * and Load-Aware Geo-Routing Simulator.
 */
import crypto from 'node:crypto';
import type {
  Branch,
  BranchKitchenLoadSnapshot,
  BranchKitchenLoadStatus,
  CourierRecord,
  CourierStatus,
  CourierVehicleType,
  DeliveryCheckResult,
  DeliveryZonePolygon,
  GeoRoutingCandidateTrace,
  GeoRoutingSimulationResult,
  LogisticsOverviewResponse,
  Order,
  OrderDispatchRecord,
  OrderDispatchStatus,
  OrderStatus,
  PreorderSlotOption,
  SlaAlertRecord,
  SlaBreachLevel,
  SlaWatchdogRunResult,
} from '../../types/domain.ts';
import {
  computeZoneDeliveryFee,
  evaluateBranchAvailability,
  generatePreorderSlots,
  isPointInPolygon,
  normalizeAddressText,
  resolveDeliveryAutoBranch,
} from '../../utils/deliveryEngine.ts';
import {
  getBranchById,
  getOrderById,
  insertAppLog,
  listBranches,
} from '../db.ts';
import type { PgDatabase, PgQueryExecutor } from '../pg/client.ts';
import { appendOutboxEvent } from './outbox.ts';

function formatClock(ms = Date.now()): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function toBool(v: unknown): boolean {
  return v === true || v === 1 || v === 'true' || v === 't';
}

// ============================================================================
// ARC-136: POLYGON GEOMETRY VALIDATION & SERVER-AUTHORITATIVE BRANCH CRUD
// ============================================================================

export function computePolygonArea(points: [number, number][]): number {
  if (!Array.isArray(points) || points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

export function validateDeliveryZones(
  zones: DeliveryZonePolygon[],
): { ok: true } | { ok: false; message: string } {
  const seenIds = new Set<string>();
  for (const z of zones) {
    if (!z.id || !z.id.trim()) {
      return { ok: false, message: 'У каждой зоны доставки должен быть непустой идентификатор.' };
    }
    if (seenIds.has(z.id)) {
      return { ok: false, message: `Дублирующийся идентификатор зоны доставки «${z.id}».` };
    }
    seenIds.add(z.id);

    if (!z.name || !z.name.trim()) {
      return { ok: false, message: 'Укажите название зоны доставки.' };
    }
    if (z.deliveryFee < 0 || z.minOrderAmount < 0 || z.freeFromAmount < 0) {
      return {
        ok: false,
        message: `В зоне «${z.name}» стоимость доставки и пороги не могут быть отрицательными.`,
      };
    }
    if (z.geoPoints && z.geoPoints.length > 0) {
      if (z.geoPoints.length < 3) {
        return {
          ok: false,
          message: `GPS-полигон зоны «${z.name}» должен содержать минимум 3 вершины.`,
        };
      }
      for (const [lat, lon] of z.geoPoints) {
        if (
          !Number.isFinite(lat) ||
          !Number.isFinite(lon) ||
          lat < -90 ||
          lat > 90 ||
          lon < -180 ||
          lon > 180
        ) {
          return {
            ok: false,
            message: `Некорректные WGS-84 координаты в зоне «${z.name}».`,
          };
        }
      }
      if (computePolygonArea(z.geoPoints) < 1e-10) {
        return {
          ok: false,
          message: `GPS-полигон зоны «${z.name}» имеет нулевую площадь (все точки лежат на одной прямой).`,
        };
      }
    }
  }
  return { ok: true };
}

export async function createBranchServer(
  db: PgDatabase,
  input: Omit<Branch, 'id' | 'revision'> & { id?: string },
): Promise<
  | { ok: true; branch: Branch }
  | { ok: false; status: number; code: string; message: string }
> {
  const zoneCheck = validateDeliveryZones(input.zones ?? []);
  if (!zoneCheck.ok) {
    return { ok: false, status: 422, code: 'INVALID_DELIVERY_ZONE', message: zoneCheck.message };
  }

  const slaWarn = input.slaWarnMinutes ?? 25;
  const slaCrit = input.slaCriticalMinutes ?? 40;
  if (slaWarn >= slaCrit) {
    return {
      ok: false,
      status: 422,
      code: 'INVALID_SLA_THRESHOLDS',
      message: 'Порог предупреждения SLA должен быть строго меньше критического порога.',
    };
  }

  const existingBranches = await listBranches(db);
  const id = (input.id?.trim() || `br-${crypto.randomUUID().slice(0, 8)}`).toLowerCase();
  if (existingBranches.some((b) => b.id === id)) {
    return {
      ok: false,
      status: 409,
      code: 'BRANCH_ID_EXISTS',
      message: `Филиал с идентификатором «${id}» уже существует.`,
    };
  }

  const sortOrder = existingBranches.length;
  await db.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO branches (
        id, name, city, address, lat, lon, phone, timezone, status, schedule_summary,
        open_time, close_time, preorder_days_ahead, slot_interval_minutes,
        delivery_enabled, pickup_enabled, preorder_enabled, prep_minutes,
        max_active_kitchen_orders, warn_load_percent, overload_extra_minutes,
        auto_pause_on_overload, max_orders_per_preorder_slot, sla_warn_minutes, sla_critical_minutes,
        payment_cash, payment_terminal, payment_transfer, telegram_chat_id, zones_json, sort_order, revision
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,1)`,
      [
        id,
        input.name.trim(),
        input.city.trim(),
        input.address.trim(),
        typeof input.lat === 'number' && Number.isFinite(input.lat) ? input.lat : null,
        typeof input.lon === 'number' && Number.isFinite(input.lon) ? input.lon : null,
        input.phone.trim(),
        input.timezone.trim() || 'Europe/Moscow',
        input.status,
        input.scheduleSummary.trim(),
        input.openTime ?? '11:00',
        input.closeTime ?? '23:00',
        input.preorderDaysAhead ?? 2,
        input.slotIntervalMinutes ?? 30,
        Boolean(input.deliveryEnabled),
        Boolean(input.pickupEnabled),
        Boolean(input.preorderEnabled),
        Number(input.prepMinutes ?? 25),
        input.maxActiveKitchenOrders ?? null,
        Number(input.warnLoadPercent ?? 75),
        Number(input.overloadExtraMinutes ?? 15),
        Boolean(input.autoPauseOnOverload),
        input.maxOrdersPerPreorderSlot ?? null,
        slaWarn,
        slaCrit,
        Boolean(input.paymentCash),
        Boolean(input.paymentTerminal),
        Boolean(input.paymentTransfer),
        input.telegramChatId.trim(),
        JSON.stringify(input.zones ?? []),
        sortOrder,
      ],
    );
    await appendOutboxEvent(tx, {
      eventType: 'branches:updated',
      aggregateType: 'branch',
      aggregateId: id,
      branchId: id,
      visibility: 'admin',
      payload: { branchId: id, action: 'created', ts: Date.now() },
    });
  });

  const created = await getBranchById(db, id);
  if (!created) {
    return {
      ok: false,
      status: 500,
      code: 'BRANCH_CREATE_FAILED',
      message: 'Филиал создан, но не удалось загрузить его запись.',
    };
  }
  return { ok: true, branch: created };
}

export async function deleteBranchServer(
  db: PgDatabase,
  branchId: string,
): Promise<
  | { ok: true; id: string; name: string }
  | { ok: false; status: number; code: string; message: string }
> {
  const branches = await listBranches(db);
  const target = branches.find((b) => b.id === branchId);
  if (!target) {
    return { ok: false, status: 404, code: 'BRANCH_NOT_FOUND', message: 'Филиал не найден.' };
  }
  if (branches.length <= 1) {
    return {
      ok: false,
      status: 409,
      code: 'LAST_BRANCH_DELETE_FORBIDDEN',
      message: 'Нельзя удалить единственный филиал сети. При необходимости поставьте его на паузу.',
    };
  }

  const activeOrdersRow = await db.queryOne<{ cnt: string | number }>(
    `SELECT COUNT(*) AS cnt FROM orders
     WHERE branch_id = $1 AND COALESCE(is_test, FALSE) = FALSE
       AND status NOT IN ('DELIVERED', 'CANCELLED')`,
    [branchId],
  );
  const activeCount = Number(activeOrdersRow?.cnt ?? 0);
  if (activeCount > 0) {
    return {
      ok: false,
      status: 409,
      code: 'BRANCH_HAS_ACTIVE_ORDERS',
      message: `Нельзя удалить филиал «${target.name}»: в работе ещё ${activeCount} активных заказов. Переведите их в другой филиал или завершите.`,
    };
  }

  const totalOrdersRow = await db.queryOne<{ cnt: string | number }>(
    `SELECT COUNT(*) AS cnt FROM orders WHERE branch_id = $1`,
    [branchId],
  );
  const totalOrderCount = Number(totalOrdersRow?.cnt ?? 0);
  if (totalOrderCount > 0) {
    return {
      ok: false,
      status: 409,
      code: 'BRANCH_HAS_ORDER_HISTORY',
      message: `Нельзя удалить филиал «${target.name}»: к нему привязано ${totalOrderCount} заказов в истории. Переведите филиал в статус «Закрыт» или «Пауза», чтобы сохранить финансовую отчётность.`,
    };
  }

  await db.transaction(async (tx) => {
    await tx.query('DELETE FROM branches WHERE id = $1', [branchId]);
    await appendOutboxEvent(tx, {
      eventType: 'branches:updated',
      aggregateType: 'branch',
      aggregateId: branchId,
      visibility: 'admin',
      payload: { branchId, action: 'deleted', ts: Date.now() },
    });
  });

  return { ok: true, id: target.id, name: target.name };
}

// ============================================================================
// ARC-137 & ARC-140: KITCHEN LOAD, DYNAMIC ETA & PRE-ORDER SLOT CAPACITY
// ============================================================================

export async function computeBranchKitchenLoads(
  db: PgQueryExecutor,
  branches: Branch[],
  nowMs = Date.now(),
): Promise<BranchKitchenLoadSnapshot[]> {
  if (branches.length === 0) return [];
  const branchIds = branches.map((b) => b.id);
  const placeholders = branchIds.map((_, i) => `$${i + 1}`).join(', ');

  const [ordersRes, couriersRes] = await Promise.all([
    db.query<{
      branch_id: string;
      status: string;
      created_at_ms: string | number;
      sla_minutes: string | number;
    }>(
      `SELECT branch_id, status, created_at_ms, sla_minutes
       FROM orders
       WHERE branch_id IN (${placeholders})
         AND COALESCE(is_test, FALSE) = FALSE
         AND status NOT IN ('DELIVERED', 'CANCELLED')`,
      branchIds,
    ),
    db.query<{
      branch_id: string;
      status: string;
      active: boolean;
    }>(
      `SELECT branch_id, status, active FROM couriers
       WHERE branch_id IN (${placeholders}) AND active = TRUE`,
      branchIds,
    ),
  ]);

  const ordersByBranch = new Map<
    string,
    { status: string; elapsedMin: number }[]
  >();
  for (const row of ordersRes.rows) {
    const bid = String(row.branch_id);
    const createdMs = Number(row.created_at_ms ?? nowMs);
    const elapsedMin = Math.max(
      Number(row.sla_minutes ?? 0),
      Math.max(0, Math.floor((nowMs - createdMs) / 60_000)),
    );
    const list = ordersByBranch.get(bid) ?? [];
    list.push({ status: String(row.status), elapsedMin });
    ordersByBranch.set(bid, list);
  }

  const couriersByBranch = new Map<string, { available: number; total: number }>();
  for (const c of couriersRes.rows) {
    const bid = String(c.branch_id);
    const cur = couriersByBranch.get(bid) ?? { available: 0, total: 0 };
    cur.total += 1;
    if (String(c.status) === 'available') cur.available += 1;
    couriersByBranch.set(bid, cur);
  }

  return branches.map((branch) => {
    const activeList = ordersByBranch.get(branch.id) ?? [];
    const activeKitchenOrders = activeList.filter(
      (o) => o.status === 'NEW' || o.status === 'ACCEPTED' || o.status === 'PREPARING',
    ).length;
    const readyOrders = activeList.filter((o) => o.status === 'READY_FOR_PICKUP').length;
    const outForDeliveryOrders = activeList.filter((o) => o.status === 'OUT_FOR_DELIVERY').length;

    const maxCap =
      typeof branch.maxActiveKitchenOrders === 'number' && branch.maxActiveKitchenOrders > 0
        ? branch.maxActiveKitchenOrders
        : null;
    const warnPct = Math.max(10, Math.min(100, branch.warnLoadPercent ?? 75));
    const extraMinCfg = Math.max(0, branch.overloadExtraMinutes ?? 15);
    const autoPause = Boolean(branch.autoPauseOnOverload);
    const slaWarnMin = Math.max(5, branch.slaWarnMinutes ?? 25);
    const slaCritMin = Math.max(slaWarnMin + 1, branch.slaCriticalMinutes ?? 40);

    const loadPercent =
      maxCap !== null ? Math.min(200, Math.round((activeKitchenOrders / maxCap) * 100)) : 0;

    let loadStatus: BranchKitchenLoadStatus = 'normal';
    let extraMinutes = 0;
    if (maxCap !== null && activeKitchenOrders >= maxCap) {
      loadStatus = 'overloaded';
      extraMinutes = extraMinCfg;
    } else if (maxCap !== null && loadPercent >= warnPct) {
      loadStatus = 'busy';
      extraMinutes = Math.round(extraMinCfg * 0.6);
    }

    const basePrepMinutes = Math.max(5, Number(branch.prepMinutes || 25));
    const dynamicPrepMinutes = basePrepMinutes + extraMinutes;
    const canAcceptAsap = !(autoPause && loadStatus === 'overloaded');

    let slaWarnCount = 0;
    let slaBreachedCount = 0;
    for (const o of activeList) {
      if (o.elapsedMin >= slaCritMin) slaBreachedCount += 1;
      else if (o.elapsedMin >= slaWarnMin) slaWarnCount += 1;
    }

    const courierStats = couriersByBranch.get(branch.id) ?? { available: 0, total: 0 };

    return {
      branchId: branch.id,
      branchName: branch.name,
      branchStatus: branch.status,
      loadStatus,
      activeKitchenOrders,
      readyOrders,
      outForDeliveryOrders,
      maxActiveKitchenOrders: maxCap,
      loadPercent,
      basePrepMinutes,
      dynamicPrepMinutes,
      extraMinutes,
      canAcceptAsap,
      autoPauseOnOverload: autoPause,
      slaWarnMinutes: slaWarnMin,
      slaCriticalMinutes: slaCritMin,
      slaWarnCount,
      slaBreachedCount,
      availableCouriersCount: courierStats.available,
      totalActiveCouriersCount: courierStats.total,
    };
  });
}

export async function getPreorderSlotsWithCapacity(
  db: PgQueryExecutor,
  branch: Branch,
  nowDate: Date = new Date(),
): Promise<PreorderSlotOption[]> {
  const slots = generatePreorderSlots(branch, nowDate);
  if (slots.length === 0) return [];

  const capacity =
    typeof branch.maxOrdersPerPreorderSlot === 'number' && branch.maxOrdersPerPreorderSlot > 0
      ? branch.maxOrdersPerPreorderSlot
      : null;

  const usageRes = await db.query<{ preorder_slot: string; cnt: string | number }>(
    `SELECT preorder_slot, COUNT(*) AS cnt
     FROM orders
     WHERE branch_id = $1
       AND preorder_slot IS NOT NULL
       AND preorder_slot <> ''
       AND COALESCE(is_test, FALSE) = FALSE
       AND status <> 'CANCELLED'
     GROUP BY preorder_slot`,
    [branch.id],
  );
  const usedMap = new Map(usageRes.rows.map((r) => [String(r.preorder_slot), Number(r.cnt ?? 0)]));

  return slots.map((slot) => {
    const usedCount = usedMap.get(slot.value) ?? 0;
    const remaining = capacity !== null ? Math.max(0, capacity - usedCount) : null;
    const full = capacity !== null && usedCount >= capacity;
    return {
      ...slot,
      usedCount,
      capacity,
      remaining,
      full,
    };
  });
}

export async function checkPreorderSlotCapacity(
  db: PgQueryExecutor,
  branch: Branch,
  slotValue: string,
): Promise<{ ok: true } | { ok: false; usedCount: number; capacity: number }> {
  const capacity =
    typeof branch.maxOrdersPerPreorderSlot === 'number' && branch.maxOrdersPerPreorderSlot > 0
      ? branch.maxOrdersPerPreorderSlot
      : null;
  if (capacity === null) return { ok: true };

  const row = await db.queryOne<{ cnt: string | number }>(
    `SELECT COUNT(*) AS cnt FROM orders
     WHERE branch_id = $1
       AND preorder_slot = $2
       AND COALESCE(is_test, FALSE) = FALSE
       AND status <> 'CANCELLED'`,
    [branch.id, slotValue.trim()],
  );
  const usedCount = Number(row?.cnt ?? 0);
  if (usedCount >= capacity) {
    return { ok: false, usedCount, capacity };
  }
  return { ok: true };
}

// ============================================================================
// ARC-140: LOAD-AWARE GEO-ROUTING ENGINE & SIMULATOR
// ============================================================================

export async function simulateDeliveryRouting(
  db: PgQueryExecutor,
  input: {
    address?: string;
    lat?: number | null;
    lon?: number | null;
    subtotal?: number;
    isPreorder?: boolean;
  },
  nowDate: Date = new Date(),
): Promise<GeoRoutingSimulationResult> {
  const branches = await listBranches(db);
  const loads = await computeBranchKitchenLoads(db, branches, nowDate.getTime());
  const loadMap = new Map(loads.map((l) => [l.branchId, l]));

  const address = (input.address ?? '').trim();
  const subtotal = Math.max(0, Math.floor(input.subtotal ?? 1500));
  const hasCoords =
    input.lat != null &&
    input.lon != null &&
    Number.isFinite(input.lat) &&
    Number.isFinite(input.lon);
  const coords = hasCoords ? { lat: input.lat!, lon: input.lon! } : undefined;
  const normAddr = normalizeAddressText(address);

  // Determine eligible branches (open, deliveryEnabled, and not ASAP-overloaded unless preorder)
  const eligibleBranches: Branch[] = [];
  const candidates: GeoRoutingCandidateTrace[] = [];

  for (const branch of branches) {
    const load = loadMap.get(branch.id)!;
    const avail = evaluateBranchAvailability(branch, nowDate);
    let eligible = true;
    let reason = '';
    let matchedZone: DeliveryZonePolygon | null = null;
    let matchMethod: 'polygon' | 'keyword' | 'fallback' | undefined;

    if (branch.status === 'paused') {
      eligible = false;
      reason = 'Филиал поставлен на паузу';
    } else if (!branch.deliveryEnabled) {
      eligible = false;
      reason = 'Доставка отключена в настройках филиала';
    } else if (!input.isPreorder && !avail.canOrderNow) {
      eligible = false;
      reason = `Закрыт по графику (${avail.label})`;
    } else if (!input.isPreorder && !load.canAcceptAsap) {
      eligible = false;
      reason = `Кухня перегружена (${load.activeKitchenOrders}/${load.maxActiveKitchenOrders}, авто-пауза ASAP)`;
    }

    const activeZones = branch.zones.filter((z) => z.active !== false);
    if (eligible && activeZones.length === 0) {
      eligible = false;
      reason = 'Нет активных зон доставки';
    }

    if (eligible) {
      // Check polygon match first
      if (hasCoords) {
        const polyHits = activeZones
          .filter((z) => z.geoPoints && z.geoPoints.length >= 3 && isPointInPolygon([coords!.lat, coords!.lon], z.geoPoints))
          .sort((a, b) => computeZoneDeliveryFee(a, subtotal).deliveryFee - computeZoneDeliveryFee(b, subtotal).deliveryFee);
        if (polyHits.length > 0) {
          matchedZone = polyHits[0];
          matchMethod = 'polygon';
          reason = `Попадание в GPS-полигон «${matchedZone.name}»`;
        }
      }
      // Keyword match fallback
      if (!matchedZone && normAddr.length >= 3) {
        for (const z of activeZones) {
          const hit = (z.streetKeywords ?? []).find(
            (kw) => normalizeAddressText(kw).length >= 3 && normAddr.includes(normalizeAddressText(kw)),
          );
          if (hit) {
            matchedZone = z;
            matchMethod = 'keyword';
            reason = `Совпадение по улице («${hit}») в зоне «${z.name}»`;
            break;
          }
        }
      }

      if (matchedZone) {
        eligibleBranches.push(branch);
      } else if (hasCoords && activeZones.some((z) => z.geoPoints && z.geoPoints.length >= 3)) {
        eligible = false;
        reason = 'Координаты вне GPS-полигонов филиала';
      } else {
        eligibleBranches.push(branch);
        matchedZone = activeZones[1] ?? activeZones[0] ?? null;
        matchMethod = 'fallback';
        reason = matchedZone ? `Стандартный тариф «${matchedZone.name}»` : 'Стандартный тариф';
      }
    }

    const feeCalc = matchedZone ? computeZoneDeliveryFee(matchedZone, subtotal) : null;
    candidates.push({
      branchId: branch.id,
      branchName: branch.name,
      eligible,
      selected: false,
      reason,
      zoneName: matchedZone?.name,
      matchMethod,
      deliveryFee: feeCalc?.deliveryFee,
      kitchenLoadStatus: load.loadStatus,
      dynamicPrepMinutes: load.dynamicPrepMinutes,
      activeKitchenOrders: load.activeKitchenOrders,
    });
  }

  // Run auto-branch resolver strictly on eligible branches (with dynamic prepMinutes!)
  const routingBranches =
    eligibleBranches.length > 0
      ? eligibleBranches.map((b) => ({
          ...b,
          prepMinutes: loadMap.get(b.id)?.dynamicPrepMinutes ?? b.prepMinutes,
        }))
      : branches;

  const baseResult: DeliveryCheckResult = resolveDeliveryAutoBranch(
    routingBranches,
    address,
    coords,
    subtotal,
  );

  // If no branches were eligible (all paused/overloaded/closed), mark honestly
  const resolvedId = baseResult.resolvedBranchId ?? baseResult.branchId;
  const resolvedLoad = resolvedId ? loadMap.get(resolvedId) : undefined;

  const enrichedResult: DeliveryCheckResult = {
    ...baseResult,
    kitchenLoadStatus: resolvedLoad?.loadStatus,
    dynamicPrepMinutes: resolvedLoad?.dynamicPrepMinutes,
    canAcceptAsap: resolvedLoad?.canAcceptAsap,
    etaMinutes:
      resolvedLoad && resolvedLoad.extraMinutes > 0 && !baseResult.outOfZone
        ? `${baseResult.etaMinutes} (+${resolvedLoad.extraMinutes} мин из-за загрузки кухни)`
        : baseResult.etaMinutes,
  };

  if (!enrichedResult.outOfZone && resolvedId) {
    for (const c of candidates) {
      if (c.branchId === resolvedId && c.eligible) {
        c.selected = true;
      }
    }
  }

  return {
    result: enrichedResult,
    candidates,
    simulatedAt: nowDate.toISOString(),
  };
}

// ============================================================================
// ARC-138: COURIER ROSTER, DISPATCH ASSIGNMENT & COD CASH SETTLEMENT
// ============================================================================

function mapDispatchRow(r: Record<string, unknown>): OrderDispatchRecord {
  return {
    id: String(r.id),
    orderId: String(r.order_id),
    orderNumber: String(r.order_number ?? ''),
    branchId: String(r.branch_id),
    courierId: r.courier_id ? String(r.courier_id) : null,
    courierName: String(r.courier_name ?? ''),
    courierPhone: String(r.courier_phone ?? ''),
    status: String(r.status) as OrderDispatchStatus,
    assignedBy: String(r.assigned_by ?? 'system'),
    assignedAt: String(r.assigned_at ?? ''),
    assignedAtMs: Number(r.assigned_at_ms ?? 0),
    pickedUpAt: r.picked_up_at ? String(r.picked_up_at) : null,
    pickedUpAtMs: r.picked_up_at_ms != null ? Number(r.picked_up_at_ms) : null,
    deliveredAt: r.delivered_at ? String(r.delivered_at) : null,
    deliveredAtMs: r.delivered_at_ms != null ? Number(r.delivered_at_ms) : null,
    codExpected: Number(r.cod_expected ?? 0),
    codCollected: Number(r.cod_collected ?? 0),
    codMethod: String(r.cod_method ?? ''),
    note: String(r.note ?? ''),
  };
}

export async function listCouriersWithStats(
  db: PgQueryExecutor,
  allowedBranchIds?: string[],
): Promise<CourierRecord[]> {
  let rows: Record<string, unknown>[];
  if (allowedBranchIds && allowedBranchIds.length === 0) {
    return [];
  }
  if (allowedBranchIds && allowedBranchIds.length > 0) {
    const placeholders = allowedBranchIds.map((_, i) => `$${i + 1}`).join(', ');
    const res = await db.query<Record<string, unknown>>(
      `SELECT * FROM couriers WHERE branch_id IN (${placeholders}) ORDER BY active DESC, name ASC`,
      allowedBranchIds,
    );
    rows = res.rows;
  } else {
    const res = await db.query<Record<string, unknown>>(
      'SELECT * FROM couriers ORDER BY active DESC, name ASC',
    );
    rows = res.rows;
  }

  if (rows.length === 0) return [];
  const courierIds = rows.map((r) => String(r.id));
  const idPh = courierIds.map((_, i) => `$${i + 1}`).join(', ');

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const startOfDayMs = startOfDay.getTime();

  const dispatchRes = await db.query<{
    courier_id: string;
    status: string;
    delivered_at_ms: string | number | null;
    cod_expected: string | number;
    cod_collected: string | number;
  }>(
    `SELECT courier_id, status, delivered_at_ms, cod_expected, cod_collected
     FROM order_dispatches
     WHERE courier_id IN (${idPh})
       AND status IN ('assigned', 'picked_up', 'delivered')`,
    courierIds,
  );

  const statsMap = new Map<
    string,
    { active: number; deliveredToday: number; codExpected: number; codCollected: number }
  >();
  for (const d of dispatchRes.rows) {
    const cid = String(d.courier_id);
    const s = statsMap.get(cid) ?? { active: 0, deliveredToday: 0, codExpected: 0, codCollected: 0 };
    if (d.status === 'assigned' || d.status === 'picked_up') {
      s.active += 1;
      s.codExpected += Number(d.cod_expected ?? 0);
    } else if (d.status === 'delivered') {
      const delMs = Number(d.delivered_at_ms ?? 0);
      if (delMs >= startOfDayMs) {
        s.deliveredToday += 1;
        s.codCollected += Number(d.cod_collected ?? 0);
      }
    }
    statsMap.set(cid, s);
  }

  return rows.map((r) => {
    const id = String(r.id);
    const st = statsMap.get(id) ?? { active: 0, deliveredToday: 0, codExpected: 0, codCollected: 0 };
    return {
      id,
      branchId: String(r.branch_id),
      name: String(r.name),
      phone: String(r.phone ?? ''),
      vehicleType: String(r.vehicle_type) as CourierVehicleType,
      status: String(r.status) as CourierStatus,
      active: toBool(r.active),
      maxConcurrentOrders: Number(r.max_concurrent_orders ?? 3),
      activeOrdersCount: st.active,
      deliveredTodayCount: st.deliveredToday,
      codExpectedTotal: Math.round(st.codExpected),
      codCollectedTotal: Math.round(st.codCollected),
      revision: Number(r.revision ?? 1),
      createdAt: String(r.created_at ?? ''),
      updatedAt: String(r.updated_at ?? ''),
    };
  });
}

export async function createCourierServer(
  db: PgDatabase,
  input: {
    branchId: string;
    name: string;
    phone: string;
    vehicleType: CourierVehicleType;
    status: CourierStatus;
    active: boolean;
    maxConcurrentOrders: number;
  },
): Promise<{ ok: true; courier: CourierRecord } | { ok: false; status: number; code: string; message: string }> {
  const branch = await getBranchById(db, input.branchId);
  if (!branch) {
    return { ok: false, status: 404, code: 'BRANCH_NOT_FOUND', message: 'Указанный филиал не найден.' };
  }
  const id = `cour-${crypto.randomUUID().slice(0, 8)}`;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  await db.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO couriers (
        id, branch_id, name, phone, vehicle_type, status, active, max_concurrent_orders,
        revision, created_at, created_at_ms, updated_at, updated_at_ms
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1,$9,$10,$11,$12)`,
      [
        id,
        input.branchId,
        input.name.trim(),
        input.phone.trim(),
        input.vehicleType,
        input.status,
        Boolean(input.active),
        input.maxConcurrentOrders,
        nowIso,
        nowMs,
        nowIso,
        nowMs,
      ],
    );
    await appendOutboxEvent(tx, {
      eventType: 'logistics:updated',
      aggregateType: 'courier',
      aggregateId: id,
      branchId: input.branchId,
      visibility: 'admin',
      payload: { courierId: id, branchId: input.branchId, action: 'created', ts: nowMs },
    });
  });

  const all = await listCouriersWithStats(db, [input.branchId]);
  const created = all.find((c) => c.id === id)!;
  return { ok: true, courier: created };
}

export async function updateCourierServer(
  db: PgDatabase,
  courierId: string,
  patch: Partial<{
    branchId: string;
    name: string;
    phone: string;
    vehicleType: CourierVehicleType;
    status: CourierStatus;
    active: boolean;
    maxConcurrentOrders: number;
  }>,
): Promise<{ ok: true; courier: CourierRecord } | { ok: false; status: number; code: string; message: string }> {
  const existingRow = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM couriers WHERE id = $1',
    [courierId],
  );
  if (!existingRow) {
    return { ok: false, status: 404, code: 'COURIER_NOT_FOUND', message: 'Курьер не найден.' };
  }

  const nextBranchId = patch.branchId ?? String(existingRow.branch_id);
  if (patch.branchId && patch.branchId !== String(existingRow.branch_id)) {
    const branch = await getBranchById(db, patch.branchId);
    if (!branch) {
      return { ok: false, status: 404, code: 'BRANCH_NOT_FOUND', message: 'Целевой филиал не найден.' };
    }
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  await db.transaction(async (tx) => {
    await tx.query(
      `UPDATE couriers SET
        branch_id = $1, name = $2, phone = $3, vehicle_type = $4, status = $5,
        active = $6, max_concurrent_orders = $7, revision = revision + 1,
        updated_at = $8, updated_at_ms = $9
       WHERE id = $10`,
      [
        nextBranchId,
        patch.name !== undefined ? patch.name.trim() : String(existingRow.name),
        patch.phone !== undefined ? patch.phone.trim() : String(existingRow.phone),
        patch.vehicleType ?? String(existingRow.vehicle_type),
        patch.status ?? String(existingRow.status),
        patch.active !== undefined ? Boolean(patch.active) : toBool(existingRow.active),
        patch.maxConcurrentOrders ?? Number(existingRow.max_concurrent_orders ?? 3),
        nowIso,
        nowMs,
        courierId,
      ],
    );
    await appendOutboxEvent(tx, {
      eventType: 'logistics:updated',
      aggregateType: 'courier',
      aggregateId: courierId,
      branchId: nextBranchId,
      visibility: 'admin',
      payload: { courierId, branchId: nextBranchId, action: 'updated', ts: nowMs },
    });
  });

  const list = await listCouriersWithStats(db, [nextBranchId]);
  const updated = list.find((c) => c.id === courierId)!;
  return { ok: true, courier: updated };
}

export async function deleteCourierServer(
  db: PgDatabase,
  courierId: string,
): Promise<{ ok: true; id: string; branchId: string; name: string } | { ok: false; status: number; code: string; message: string }> {
  const existingRow = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM couriers WHERE id = $1',
    [courierId],
  );
  if (!existingRow) {
    return { ok: false, status: 404, code: 'COURIER_NOT_FOUND', message: 'Курьер не найден.' };
  }

  const activeRow = await db.queryOne<{ cnt: string | number }>(
    `SELECT COUNT(*) AS cnt FROM order_dispatches
     WHERE courier_id = $1 AND status IN ('assigned', 'picked_up')`,
    [courierId],
  );
  const activeCount = Number(activeRow?.cnt ?? 0);
  if (activeCount > 0) {
    return {
      ok: false,
      status: 409,
      code: 'COURIER_HAS_ACTIVE_ORDERS',
      message: `Нельзя удалить курьера «${String(existingRow.name)}»: на нём закреплено ${activeCount} активных доставок.`,
    };
  }

  const branchId = String(existingRow.branch_id);
  await db.transaction(async (tx) => {
    await tx.query('DELETE FROM couriers WHERE id = $1', [courierId]);
    await appendOutboxEvent(tx, {
      eventType: 'logistics:updated',
      aggregateType: 'courier',
      aggregateId: courierId,
      branchId,
      visibility: 'admin',
      payload: { courierId, branchId, action: 'deleted', ts: Date.now() },
    });
  });

  return { ok: true, id: courierId, branchId, name: String(existingRow.name) };
}

export async function assignCourierToOrder(
  db: PgDatabase,
  input: {
    orderId: string;
    courierId: string;
    actorName: string;
    note?: string;
  },
): Promise<
  | { ok: true; order: Order; dispatch: OrderDispatchRecord }
  | { ok: false; status: number; code: string; message: string }
> {
  const order = await getOrderById(db, input.orderId);
  if (!order) {
    return { ok: false, status: 404, code: 'ORDER_NOT_FOUND', message: 'Заказ не найден.' };
  }
  if (order.status === 'DELIVERED' || order.status === 'CANCELLED') {
    return {
      ok: false,
      status: 409,
      code: 'ORDER_FINALIZED',
      message: 'Нельзя назначить курьера на завершённый или отменённый заказ.',
    };
  }
  if (order.fulfillment !== 'delivery') {
    return {
      ok: false,
      status: 422,
      code: 'PICKUP_ORDER_NO_COURIER',
      message: 'На заказ с самовывозом нельзя назначить курьера.',
    };
  }

  const courierRow = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM couriers WHERE id = $1',
    [input.courierId],
  );
  if (!courierRow) {
    return { ok: false, status: 404, code: 'COURIER_NOT_FOUND', message: 'Курьер не найден.' };
  }
  if (!toBool(courierRow.active) || String(courierRow.status) === 'offline') {
    return {
      ok: false,
      status: 422,
      code: 'COURIER_UNAVAILABLE',
      message: `Курьер «${String(courierRow.name)}» сейчас не на смене (офлайн или отключён).`,
    };
  }
  if (String(courierRow.branch_id) !== order.branchId) {
    return {
      ok: false,
      status: 422,
      code: 'COURIER_BRANCH_MISMATCH',
      message: 'Курьер привязан к другому филиалу и не может принять этот заказ.',
    };
  }

  const maxConcurrent = Number(courierRow.max_concurrent_orders ?? 3);
  const activeCountRow = await db.queryOne<{ cnt: string | number }>(
    `SELECT COUNT(*) AS cnt FROM order_dispatches
     WHERE courier_id = $1 AND status IN ('assigned', 'picked_up') AND order_id <> $2`,
    [input.courierId, order.id],
  );
  const currentActive = Number(activeCountRow?.cnt ?? 0);
  if (currentActive >= maxConcurrent) {
    return {
      ok: false,
      status: 409,
      code: 'COURIER_AT_CAPACITY',
      message: `Курьер «${String(courierRow.name)}» уже везёт максимум заказов (${currentActive}/${maxConcurrent}).`,
    };
  }

  const nowMs = Date.now();
  const nowClock = formatClock(nowMs);
  const dispatchId = `dsp-${crypto.randomUUID().slice(0, 8)}`;
  const courierName = String(courierRow.name);
  const courierPhone = String(courierRow.phone ?? '');
  const codExpected = order.paymentStatus === 'paid' ? 0 : Math.max(0, Number(order.total ?? 0));
  const initialDispatchStatus: OrderDispatchStatus =
    order.status === 'OUT_FOR_DELIVERY' ? 'picked_up' : 'assigned';

  await db.transaction(async (tx) => {
    // Find any previous courier assigned to this order so we can free them if idle
    const prevDispatches = await tx.query<{ id: string; courier_id: string | null }>(
      `SELECT id, courier_id FROM order_dispatches
       WHERE order_id = $1 AND status IN ('assigned', 'picked_up')`,
      [order.id],
    );
    await tx.query(
      `UPDATE order_dispatches SET status = 'reassigned'
       WHERE order_id = $1 AND status IN ('assigned', 'picked_up')`,
      [order.id],
    );

    await tx.query(
      `INSERT INTO order_dispatches (
        id, order_id, order_number, branch_id, courier_id, courier_name, courier_phone,
        status, assigned_by, assigned_at, assigned_at_ms, picked_up_at, picked_up_at_ms,
        cod_expected, cod_collected, cod_method, note
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,0,$15,$16)`,
      [
        dispatchId,
        order.id,
        order.orderNumber,
        order.branchId,
        input.courierId,
        courierName,
        courierPhone,
        initialDispatchStatus,
        input.actorName,
        nowClock,
        nowMs,
        initialDispatchStatus === 'picked_up' ? nowClock : null,
        initialDispatchStatus === 'picked_up' ? nowMs : null,
        codExpected,
        order.paymentMethod,
        (input.note ?? '').trim(),
      ],
    );

    await tx.query(
      `UPDATE orders SET courier_id = $1, courier_name = $2, courier_phone = $3, revision = revision + 1
       WHERE id = $4`,
      [input.courierId, courierName, courierPhone, order.id],
    );

    await tx.query(
      `INSERT INTO order_status_events (id, order_id, status, at, actor_name, note)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        `ev-${crypto.randomUUID().slice(0, 8)}`,
        order.id,
        order.status,
        nowClock,
        input.actorName,
        `Назначен курьер: ${courierName}${courierPhone ? ` (${courierPhone})` : ''}${codExpected > 0 ? ` · к получению ${codExpected} ₽` : ''}`,
      ],
    );

    await tx.query(
      `UPDATE couriers SET status = 'on_delivery', updated_at = $1, updated_at_ms = $2 WHERE id = $3`,
      [new Date(nowMs).toISOString(), nowMs, input.courierId],
    );

    // Free previous courier if they have no other active dispatches
    for (const prev of prevDispatches.rows) {
      if (prev.courier_id && prev.courier_id !== input.courierId) {
        const rem = await tx.queryOne<{ cnt: string | number }>(
          `SELECT COUNT(*) AS cnt FROM order_dispatches
           WHERE courier_id = $1 AND status IN ('assigned', 'picked_up')`,
          [prev.courier_id],
        );
        if (Number(rem?.cnt ?? 0) === 0) {
          await tx.query(
            `UPDATE couriers SET status = 'available', updated_at = $1, updated_at_ms = $2
             WHERE id = $3 AND status = 'on_delivery'`,
            [new Date(nowMs).toISOString(), nowMs, prev.courier_id],
          );
        }
      }
    }

    await appendOutboxEvent(tx, {
      eventType: 'logistics:updated',
      aggregateType: 'dispatch',
      aggregateId: dispatchId,
      branchId: order.branchId,
      visibility: 'admin',
      payload: {
        orderId: order.id,
        courierId: input.courierId,
        action: 'assigned',
        ts: nowMs,
      },
    });
  });

  const [freshOrder, dispatchRow] = await Promise.all([
    getOrderById(db, order.id),
    db.queryOne<Record<string, unknown>>('SELECT * FROM order_dispatches WHERE id = $1', [dispatchId]),
  ]);

  if (freshOrder) {
    await appendOutboxEvent(db, {
      eventType: 'order:updated',
      aggregateType: 'order',
      aggregateId: freshOrder.id,
      branchId: freshOrder.branchId,
      visibility: 'admin',
      payload: freshOrder as unknown as Record<string, unknown>,
    });
  }

  return {
    ok: true,
    order: freshOrder ?? order,
    dispatch: mapDispatchRow(dispatchRow!),
  };
}

export async function unassignCourierFromOrder(
  db: PgDatabase,
  input: { orderId: string; actorName: string; reason?: string },
): Promise<{ ok: true; order: Order } | { ok: false; status: number; code: string; message: string }> {
  const order = await getOrderById(db, input.orderId);
  if (!order) {
    return { ok: false, status: 404, code: 'ORDER_NOT_FOUND', message: 'Заказ не найден.' };
  }
  const nowMs = Date.now();
  const nowClock = formatClock(nowMs);

  await db.transaction(async (tx) => {
    const activeDispatches = await tx.query<{ courier_id: string | null }>(
      `SELECT courier_id FROM order_dispatches
       WHERE order_id = $1 AND status IN ('assigned', 'picked_up')`,
      [order.id],
    );
    await tx.query(
      `UPDATE order_dispatches SET status = 'cancelled', note = CASE WHEN $2 <> '' THEN $2 ELSE note END
       WHERE order_id = $1 AND status IN ('assigned', 'picked_up')`,
      [order.id, (input.reason ?? '').trim()],
    );
    await tx.query(
      `UPDATE orders SET courier_id = NULL, courier_name = NULL, courier_phone = NULL, revision = revision + 1
       WHERE id = $1`,
      [order.id],
    );
    await tx.query(
      `INSERT INTO order_status_events (id, order_id, status, at, actor_name, note)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        `ev-${crypto.randomUUID().slice(0, 8)}`,
        order.id,
        order.status,
        nowClock,
        input.actorName,
        `Снят курьер${input.reason ? `: ${input.reason}` : ''}`,
      ],
    );

    for (const d of activeDispatches.rows) {
      if (!d.courier_id) continue;
      const rem = await tx.queryOne<{ cnt: string | number }>(
        `SELECT COUNT(*) AS cnt FROM order_dispatches
         WHERE courier_id = $1 AND status IN ('assigned', 'picked_up')`,
        [d.courier_id],
      );
      if (Number(rem?.cnt ?? 0) === 0) {
        await tx.query(
          `UPDATE couriers SET status = 'available', updated_at = $1, updated_at_ms = $2
           WHERE id = $3 AND status = 'on_delivery'`,
          [new Date(nowMs).toISOString(), nowMs, d.courier_id],
        );
      }
    }

    await appendOutboxEvent(tx, {
      eventType: 'logistics:updated',
      aggregateType: 'dispatch',
      aggregateId: order.id,
      branchId: order.branchId,
      visibility: 'admin',
      payload: { orderId: order.id, action: 'unassigned', ts: nowMs },
    });
  });

  const freshOrder = (await getOrderById(db, order.id)) ?? order;
  await appendOutboxEvent(db, {
    eventType: 'order:updated',
    aggregateType: 'order',
    aggregateId: freshOrder.id,
    branchId: freshOrder.branchId,
    visibility: 'admin',
    payload: freshOrder as unknown as Record<string, unknown>,
  });
  return { ok: true, order: freshOrder };
}

/**
 * Syncs active courier dispatch status & COD settlement whenever an order transitions to
 * OUT_FOR_DELIVERY, DELIVERED, or CANCELLED.
 */
export async function syncDispatchOnOrderStatusChange(
  db: PgDatabase,
  order: Pick<Order, 'id' | 'branchId' | 'paymentStatus' | 'total'>,
  nextStatus: OrderStatus,
): Promise<void> {
  if (
    nextStatus !== 'OUT_FOR_DELIVERY' &&
    nextStatus !== 'DELIVERED' &&
    nextStatus !== 'CANCELLED'
  ) {
    return;
  }

  const activeRows = await db.query<{ id: string; courier_id: string | null; cod_expected: string | number }>(
    `SELECT id, courier_id, cod_expected FROM order_dispatches
     WHERE order_id = $1 AND status IN ('assigned', 'picked_up')`,
    [order.id],
  );
  if (activeRows.rows.length === 0) return;

  const nowMs = Date.now();
  const nowClock = formatClock(nowMs);
  const nowIso = new Date(nowMs).toISOString();

  await db.transaction(async (tx) => {
    if (nextStatus === 'OUT_FOR_DELIVERY') {
      await tx.query(
        `UPDATE order_dispatches
         SET status = 'picked_up', picked_up_at = COALESCE(picked_up_at, $1), picked_up_at_ms = COALESCE(picked_up_at_ms, $2)
         WHERE order_id = $3 AND status = 'assigned'`,
        [nowClock, nowMs, order.id],
      );
    } else if (nextStatus === 'DELIVERED') {
      await tx.query(
        `UPDATE order_dispatches
         SET status = 'delivered',
             picked_up_at = COALESCE(picked_up_at, $1),
             picked_up_at_ms = COALESCE(picked_up_at_ms, $2),
             delivered_at = $1,
             delivered_at_ms = $2,
             cod_collected = cod_expected
         WHERE order_id = $3 AND status IN ('assigned', 'picked_up')`,
        [nowClock, nowMs, order.id],
      );
    } else if (nextStatus === 'CANCELLED') {
      await tx.query(
        `UPDATE order_dispatches SET status = 'cancelled'
         WHERE order_id = $1 AND status IN ('assigned', 'picked_up')`,
        [order.id],
      );
    }

    if (nextStatus === 'DELIVERED' || nextStatus === 'CANCELLED') {
      for (const row of activeRows.rows) {
        if (!row.courier_id) continue;
        const rem = await tx.queryOne<{ cnt: string | number }>(
          `SELECT COUNT(*) AS cnt FROM order_dispatches
           WHERE courier_id = $1 AND status IN ('assigned', 'picked_up')`,
          [row.courier_id],
        );
        if (Number(rem?.cnt ?? 0) === 0) {
          await tx.query(
            `UPDATE couriers SET status = 'available', updated_at = $1, updated_at_ms = $2
             WHERE id = $3 AND status = 'on_delivery'`,
            [nowIso, nowMs, row.courier_id],
          );
        }
      }
    }

    await appendOutboxEvent(tx, {
      eventType: 'logistics:updated',
      aggregateType: 'dispatch',
      aggregateId: order.id,
      branchId: order.branchId,
      visibility: 'admin',
      payload: { orderId: order.id, nextStatus, ts: nowMs },
    });
  });
}

export async function listOrderDispatches(
  db: PgQueryExecutor,
  opts: {
    allowedBranchIds?: string[];
    courierId?: string;
    activeOnly?: boolean;
    limit?: number;
  } = {},
): Promise<OrderDispatchRecord[]> {
  if (opts.allowedBranchIds && opts.allowedBranchIds.length === 0) return [];
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (opts.allowedBranchIds && opts.allowedBranchIds.length > 0) {
    const startIdx = params.length + 1;
    const ph = opts.allowedBranchIds.map((_, i) => `$${startIdx + i}`).join(', ');
    clauses.push(`branch_id IN (${ph})`);
    params.push(...opts.allowedBranchIds);
  }
  if (opts.courierId) {
    params.push(opts.courierId);
    clauses.push(`courier_id = $${params.length}`);
  }
  if (opts.activeOnly) {
    clauses.push(`status IN ('assigned', 'picked_up')`);
  }

  const limit = Math.max(1, Math.min(300, opts.limit ?? 100));
  params.push(limit);
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const res = await db.query<Record<string, unknown>>(
    `SELECT * FROM order_dispatches ${where} ORDER BY assigned_at_ms DESC LIMIT $${params.length}`,
    params,
  );
  return res.rows.map(mapDispatchRow);
}

// ============================================================================
// ARC-139: REAL-TIME SLA WATCHDOG & IDEMPOTENT ESCALATION
// ============================================================================

function mapSlaAlertRow(r: Record<string, unknown>): SlaAlertRecord {
  return {
    id: String(r.id),
    orderId: String(r.order_id),
    orderNumber: String(r.order_number ?? ''),
    branchId: String(r.branch_id),
    level: String(r.level) as SlaBreachLevel,
    elapsedMinutes: Number(r.elapsed_minutes ?? 0),
    thresholdMinutes: Number(r.threshold_minutes ?? 25),
    statusAtAlert: String(r.status_at_alert) as OrderStatus,
    notifiedTelegram: toBool(r.notified_telegram),
    createdAt: String(r.created_at ?? ''),
    createdAtMs: Number(r.created_at_ms ?? 0),
  };
}

export async function listRecentSlaAlerts(
  db: PgQueryExecutor,
  allowedBranchIds?: string[],
  limit = 50,
): Promise<SlaAlertRecord[]> {
  if (allowedBranchIds && allowedBranchIds.length === 0) return [];
  const safeLimit = Math.max(1, Math.min(200, limit));
  if (allowedBranchIds && allowedBranchIds.length > 0) {
    const ph = allowedBranchIds.map((_, i) => `$${i + 1}`).join(', ');
    const res = await db.query<Record<string, unknown>>(
      `SELECT * FROM sla_alerts WHERE branch_id IN (${ph}) ORDER BY created_at_ms DESC LIMIT $${allowedBranchIds.length + 1}`,
      [...allowedBranchIds, safeLimit],
    );
    return res.rows.map(mapSlaAlertRow);
  }
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM sla_alerts ORDER BY created_at_ms DESC LIMIT $1',
    [safeLimit],
  );
  return res.rows.map(mapSlaAlertRow);
}

export async function runSlaWatchdog(
  db: PgDatabase,
  nowMs = Date.now(),
): Promise<SlaWatchdogRunResult> {
  const branches = await listBranches(db);
  const branchMap = new Map(branches.map((b) => [b.id, b]));

  const activeRes = await db.query<{
    id: string;
    order_number: string;
    branch_id: string;
    status: string;
    created_at_ms: string | number;
    sla_minutes: string | number;
  }>(
    `SELECT id, order_number, branch_id, status, created_at_ms, sla_minutes
     FROM orders
     WHERE COALESCE(is_test, FALSE) = FALSE
       AND status NOT IN ('DELIVERED', 'CANCELLED')`,
  );

  const newAlerts: SlaAlertRecord[] = [];
  let warnCount = 0;
  let criticalCount = 0;
  const nowIso = new Date(nowMs).toISOString();

  for (const row of activeRes.rows) {
    const branch = branchMap.get(String(row.branch_id));
    const warnThreshold = Math.max(5, branch?.slaWarnMinutes ?? 25);
    const critThreshold = Math.max(warnThreshold + 1, branch?.slaCriticalMinutes ?? 40);

    const createdMs = Number(row.created_at_ms ?? nowMs);
    const elapsed = Math.max(
      Number(row.sla_minutes ?? 0),
      Math.max(0, Math.floor((nowMs - createdMs) / 60_000)),
    );

    // Keep persisted sla_minutes synced with live elapsed time
    if (elapsed !== Number(row.sla_minutes ?? 0)) {
      await db.query('UPDATE orders SET sla_minutes = $1 WHERE id = $2', [elapsed, String(row.id)]);
    }

    const triggeredLevels: { level: SlaBreachLevel; threshold: number }[] = [];
    if (elapsed >= critThreshold) {
      criticalCount += 1;
      triggeredLevels.push({ level: 'critical', threshold: critThreshold });
    } else if (elapsed >= warnThreshold) {
      warnCount += 1;
      triggeredLevels.push({ level: 'warn', threshold: warnThreshold });
    }

    for (const trig of triggeredLevels) {
      const alertId = `sla-${crypto.randomUUID().slice(0, 8)}`;
      const insertRes = await db.query(
        `INSERT INTO sla_alerts (
          id, order_id, order_number, branch_id, level, elapsed_minutes,
          threshold_minutes, status_at_alert, notified_telegram, created_at, created_at_ms
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,FALSE,$9,$10)
        ON CONFLICT (order_id, level) DO NOTHING`,
        [
          alertId,
          String(row.id),
          String(row.order_number),
          String(row.branch_id),
          trig.level,
          elapsed,
          trig.threshold,
          String(row.status),
          nowIso,
          nowMs,
        ],
      );

      if (insertRes.rowCount > 0) {
        const alert: SlaAlertRecord = {
          id: alertId,
          orderId: String(row.id),
          orderNumber: String(row.order_number),
          branchId: String(row.branch_id),
          level: trig.level,
          elapsedMinutes: elapsed,
          thresholdMinutes: trig.threshold,
          statusAtAlert: String(row.status) as OrderStatus,
          notifiedTelegram: false,
          createdAt: nowIso,
          createdAtMs: nowMs,
        };
        newAlerts.push(alert);

        await insertAppLog(
          db,
          'WARN',
          'SlaWatchdog',
          `SLA ${trig.level === 'critical' ? 'КРИТИЧНО' : 'ВНИМАНИЕ'}: заказ ${alert.orderNumber} (${branch?.name ?? alert.branchId}) в статусе ${alert.statusAtAlert} уже ${elapsed} мин (порог ${trig.threshold} мин)`,
        );

        await appendOutboxEvent(db, {
          eventType: 'logistics:sla_breach',
          aggregateType: 'order',
          aggregateId: alert.orderId,
          branchId: alert.branchId,
          visibility: 'admin',
          payload: alert as unknown as Record<string, unknown>,
        });
      }
    }
  }

  return {
    checkedOrders: activeRes.rows.length,
    newAlertsCount: newAlerts.length,
    warnCount,
    criticalCount,
    alerts: newAlerts,
    checkedAt: nowIso,
  };
}

export async function getLogisticsOverview(
  db: PgQueryExecutor,
  allowedBranchIds?: string[],
): Promise<LogisticsOverviewResponse> {
  const allBranches = await listBranches(db);
  const scopedBranches =
    allowedBranchIds !== undefined
      ? allBranches.filter((b) => allowedBranchIds.includes(b.id))
      : allBranches;
  const scopedIds = scopedBranches.map((b) => b.id);

  const [branchLoads, couriers, activeDispatches, recentSlaAlerts] = await Promise.all([
    computeBranchKitchenLoads(db, scopedBranches),
    listCouriersWithStats(db, allowedBranchIds !== undefined ? scopedIds : undefined),
    listOrderDispatches(db, {
      allowedBranchIds: allowedBranchIds !== undefined ? scopedIds : undefined,
      activeOnly: true,
      limit: 100,
    }),
    listRecentSlaAlerts(db, allowedBranchIds !== undefined ? scopedIds : undefined, 40),
  ]);

  return {
    branches: branchLoads,
    couriers,
    activeDispatches,
    recentSlaAlerts,
    generatedAt: new Date().toISOString(),
  };
}
