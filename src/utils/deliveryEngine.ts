import type {
  Branch,
  BranchAvailability,
  DeliveryCheckResult,
  DeliveryZonePolygon,
  PreorderSlotOption,
} from '../types/domain.ts';

const OUT_OF_ZONE_SUBURBS = [
  'пушкин',
  'петергоф',
  'гатчина',
  'кронштадт',
  'сестрорецк',
  'всеволожск',
  'колпино',
  'ломоносов',
  'павловск',
  'зеленогорск',
  'москва',
  'казань',
  'сочи',
  'шушары',
  'мурино',
  'кудрово',
];

function parseTimeToMinutes(hhmm: string | undefined, fallbackMinutes: number): number {
  if (!hhmm) return fallbackMinutes;
  const match = String(hhmm).trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return fallbackMinutes;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (Number.isNaN(h) || Number.isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return fallbackMinutes;
  }
  return h * 60 + m;
}

function formatMinutesHHMM(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Extracts open/close times from branch.openTime/closeTime or parses branch.scheduleSummary (e.g. "10:00–23:30").
 */
export function parseBranchHours(branch: Pick<Branch, 'openTime' | 'closeTime' | 'scheduleSummary'>): {
  openTime: string;
  closeTime: string;
  openMinutes: number;
  closeMinutes: number;
} {
  let openStr = branch.openTime;
  let closeStr = branch.closeTime;

  if (!openStr || !closeStr) {
    const m = (branch.scheduleSummary ?? '').match(/(\d{1,2}:\d{2})\s*[–—-]\s*(\d{1,2}:\d{2})/);
    if (m) {
      openStr = openStr || m[1];
      closeStr = closeStr || m[2];
    }
  }

  const openMinutes = parseTimeToMinutes(openStr, 11 * 60);
  const closeMinutes = parseTimeToMinutes(closeStr, 23 * 60);

  return {
    openTime: formatMinutesHHMM(openMinutes),
    closeTime: formatMinutesHHMM(closeMinutes),
    openMinutes,
    closeMinutes,
  };
}

/**
 * Returns local wall-clock time in the branch's IANA timezone (e.g. "Europe/Moscow").
 */
export function getBranchLocalClock(
  timezone: string,
  nowDate: Date = new Date(),
): { hour: number; minute: number; totalMinutes: number; dateLabelToday: string; dateLabelTomorrow: string } {
  const tz = timezone || 'Europe/Moscow';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      hour12: false,
    }).formatToParts(nowDate);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
    const rawHour = get('hour');
    const hour = rawHour === 24 ? 0 : rawHour;
    const minute = get('minute');
    const day = String(get('day')).padStart(2, '0');
    const month = String(get('month')).padStart(2, '0');

    const tomorrowDate = new Date(nowDate.getTime() + 24 * 60 * 60 * 1000);
    const tParts = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      day: '2-digit',
      month: '2-digit',
    }).formatToParts(tomorrowDate);
    const tDay = String(tParts.find((p) => p.type === 'day')?.value ?? '01').padStart(2, '0');
    const tMonth = String(tParts.find((p) => p.type === 'month')?.value ?? '01').padStart(2, '0');

    return {
      hour,
      minute,
      totalMinutes: hour * 60 + minute,
      dateLabelToday: `${day}.${month}`,
      dateLabelTomorrow: `${tDay}.${tMonth}`,
    };
  } catch {
    const hour = nowDate.getHours();
    const minute = nowDate.getMinutes();
    const day = String(nowDate.getDate()).padStart(2, '0');
    const month = String(nowDate.getMonth() + 1).padStart(2, '0');
    const t = new Date(nowDate.getTime() + 24 * 60 * 60 * 1000);
    return {
      hour,
      minute,
      totalMinutes: hour * 60 + minute,
      dateLabelToday: `${day}.${month}`,
      dateLabelTomorrow: `${String(t.getDate()).padStart(2, '0')}.${String(t.getMonth() + 1).padStart(2, '0')}`,
    };
  }
}

export function evaluateBranchAvailability(
  branch: Branch,
  nowDate: Date = new Date(),
): BranchAvailability {
  const { openTime, closeTime, openMinutes, closeMinutes } = parseBranchHours(branch);

  if (branch.status === 'paused') {
    return {
      state: 'paused',
      canOrderNow: false,
      canPreorder: false,
      openTime,
      closeTime,
      label: 'Приём заказов на паузе',
      hint: 'Кухня временно не принимает заказы. Выберите другой филиал сети.',
    };
  }

  if (branch.status === 'closed') {
    return {
      state: 'closed',
      canOrderNow: false,
      canPreorder: branch.preorderEnabled,
      openTime,
      closeTime,
      label: branch.preorderEnabled ? `Закрыто · предзаказ с ${openTime}` : 'Филиал временно закрыт',
      hint: branch.preorderEnabled
        ? `Сейчас кухня закрыта, но можно оформить предзаказ на удобное время.`
        : 'Выберите другой открытый филиал сети.',
    };
  }

  const clock = getBranchLocalClock(branch.timezone, nowDate);
  const nowMin = clock.totalMinutes;
  const isOvernight = closeMinutes <= openMinutes;
  const isOpenNow = isOvernight
    ? nowMin >= openMinutes || nowMin < closeMinutes
    : nowMin >= openMinutes && nowMin < closeMinutes;

  if (isOpenNow) {
    return {
      state: 'open',
      canOrderNow: true,
      canPreorder: branch.preorderEnabled,
      openTime,
      closeTime,
      label: `Открыто до ${closeTime}`,
      hint: `Готовим ~${branch.prepMinutes} мин · график ${openTime}–${closeTime}`,
    };
  }

  return {
    state: 'closed_hours',
    canOrderNow: false,
    canPreorder: branch.preorderEnabled,
    openTime,
    closeTime,
    label: `Закрыто до ${openTime}`,
    hint: branch.preorderEnabled
      ? `Откроемся в ${openTime}. Доступен предзаказ ко времени.`
      : `Приём заказов с ${openTime} до ${closeTime}.`,
  };
}

/**
 * Generates valid 15/30/60-minute pre-order slots up to branch.preorderDaysAhead (1..30 days).
 */
export function generatePreorderSlots(
  branch: Branch,
  nowDate: Date = new Date(),
): PreorderSlotOption[] {
  if (!branch.preorderEnabled || branch.status === 'paused') {
    return [];
  }

  const { openMinutes, closeMinutes } = parseBranchHours(branch);
  const interval = Math.max(15, Math.min(60, branch.slotIntervalMinutes ?? 30));
  const daysAhead = Math.max(1, Math.min(30, branch.preorderDaysAhead ?? 2));
  const prepBuffer = Math.max(20, (branch.prepMinutes || 25) + 15);
  const clock = getBranchLocalClock(branch.timezone, nowDate);
  const tz = branch.timezone || 'Europe/Moscow';

  // Normalize effective end minute (if overnight like 11:00-01:00, clamp today's slots to 23:30)
  const effectiveEnd = closeMinutes <= openMinutes ? 23 * 60 + 30 : closeMinutes;
  const firstWindowStart = Math.min(effectiveEnd, openMinutes + interval);

  const slots: PreorderSlotOption[] = [];

  // Day 0: Today
  const earliestTodayRaw = Math.max(firstWindowStart, clock.totalMinutes + prepBuffer);
  const earliestTodayAligned = Math.ceil(earliestTodayRaw / interval) * interval;

  if (branch.status !== 'closed') {
    for (let m = earliestTodayAligned; m + interval <= effectiveEnd; m += interval) {
      const timeLabel = `${formatMinutesHHMM(m)}–${formatMinutesHHMM(m + interval)}`;
      slots.push({
        value: `Сегодня (${clock.dateLabelToday}), ${timeLabel}`,
        dayKey: 'today',
        dayLabel: `Сегодня, ${clock.dateLabelToday}`,
        timeLabel,
      });
    }
  }

  // Day 1: Tomorrow
  if (daysAhead >= 2) {
    for (let m = firstWindowStart; m + interval <= effectiveEnd; m += interval) {
      const timeLabel = `${formatMinutesHHMM(m)}–${formatMinutesHHMM(m + interval)}`;
      slots.push({
        value: `Завтра (${clock.dateLabelTomorrow}), ${timeLabel}`,
        dayKey: 'tomorrow',
        dayLabel: `Завтра, ${clock.dateLabelTomorrow}`,
        timeLabel,
      });
    }
  }

  // Days 2..(daysAhead - 1): up to 30 days ahead (week / month)
  if (daysAhead >= 3) {
    let dateFmt: Intl.DateTimeFormat;
    let weekdayFmt: Intl.DateTimeFormat;
    try {
      dateFmt = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: tz });
      weekdayFmt = new Intl.DateTimeFormat('ru-RU', { weekday: 'short', timeZone: tz });
    } catch {
      dateFmt = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
      weekdayFmt = new Intl.DateTimeFormat('ru-RU', { weekday: 'short' });
    }

    for (let offset = 2; offset < daysAhead; offset += 1) {
      const futureDate = new Date(nowDate.getTime() + offset * 86_400_000);
      const dateStr = dateFmt.format(futureDate).replace(/\.$/, '');
      const wdStr = weekdayFmt.format(futureDate).replace(/\.$/, '');
      const dayKey = `day_${offset}`;
      const dayLabel = `${dateStr}, ${wdStr}`;
      for (let m = firstWindowStart; m + interval <= effectiveEnd; m += interval) {
        const timeLabel = `${formatMinutesHHMM(m)}–${formatMinutesHHMM(m + interval)}`;
        slots.push({
          value: `${dateStr} (${wdStr}), ${timeLabel}`,
          dayKey,
          dayLabel,
          timeLabel,
        });
      }
    }
  }

  return slots;
}

export function isValidPreorderSlot(
  branch: Branch,
  slotValue: string,
  nowDate: Date = new Date(),
): boolean {
  const trimmed = String(slotValue ?? '').trim();
  if (!trimmed) return false;
  const allowed = generatePreorderSlots(branch, nowDate);
  return allowed.some((s) => s.value === trimmed);
}

export function normalizeAddressText(raw: string): string {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[.,/#№()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findBestZoneInBranch(
  branch: Branch,
  normalizedAddr: string,
): { zone: DeliveryZonePolygon; keyword: string; score: number } | null {
  let best: { zone: DeliveryZonePolygon; keyword: string; score: number } | null = null;
  for (let idx = 0; idx < branch.zones.length; idx += 1) {
    const zone = branch.zones[idx];
    if (zone.active === false) continue;
    const keywords = zone.streetKeywords ?? [];
    for (const kw of keywords) {
      const normKw = normalizeAddressText(kw);
      if (normKw.length < 3) continue;
      if (normalizedAddr.includes(normKw)) {
        // Prefer longer keyword match; tie-break by inner/cheaper zone
        const score = normKw.length * 100 - idx * 5;
        if (!best || score > best.score) {
          best = { zone, keyword: kw, score };
        }
      }
    }
  }
  return best;
}

export function computeZoneDeliveryFee(
  zone: DeliveryZonePolygon | null,
  subtotal: number,
): {
  deliveryFee: number;
  freeFromAmount: number;
  minOrderAmount: number;
  remainingForFree: number;
  belowMinOrder: boolean;
} {
  if (!zone) {
    return {
      deliveryFee: 190,
      freeFromAmount: 1500,
      minOrderAmount: 900,
      remainingForFree: Math.max(0, 1500 - subtotal),
      belowMinOrder: subtotal > 0 && subtotal < 900,
    };
  }
  const deliveryFee = subtotal >= zone.freeFromAmount ? 0 : zone.deliveryFee;
  return {
    deliveryFee,
    freeFromAmount: zone.freeFromAmount,
    minOrderAmount: zone.minOrderAmount,
    remainingForFree: Math.max(0, zone.freeFromAmount - subtotal),
    belowMinOrder: subtotal > 0 && subtotal < zone.minOrderAmount,
  };
}

/**
 * Resolves the delivery zone for an address against the selected branch and checks if another
 * open branch covers the address closer/cheaper.
 */
export function resolveDeliveryZoneForAddress(
  branches: Branch[],
  branchId: string,
  addressRaw: string,
  subtotal = 0,
): DeliveryCheckResult {
  const branch = branches.find((b) => b.id === branchId) ?? branches[0];
  const fallbackZone = branch?.zones[0] ?? null;
  const normalizedAddr = normalizeAddressText(addressRaw);

  if (!branch || normalizedAddr.length < 3) {
    const fee = computeZoneDeliveryFee(fallbackZone, subtotal);
    return {
      matched: false,
      matchConfidence: 'empty',
      outOfZone: false,
      branchId: branch?.id ?? branchId,
      zone: fallbackZone,
      ...fee,
      etaMinutes: fallbackZone?.etaMinutes ?? `${branch?.prepMinutes ?? 30}–45 мин`,
      message: 'Введите улицу и дом — мы автоматически определим зону и стоимость доставки.',
    };
  }

  // Check explicit out-of-zone suburbs first
  const suburbHit = OUT_OF_ZONE_SUBURBS.find((s) => normalizedAddr.includes(s));
  if (suburbHit) {
    return {
      matched: false,
      matchConfidence: 'out_of_zone',
      outOfZone: true,
      branchId: branch.id,
      zone: null,
      deliveryFee: 0,
      freeFromAmount: 0,
      minOrderAmount: 0,
      etaMinutes: '—',
      remainingForFree: 0,
      belowMinOrder: false,
      message: 'Этот адрес находится за пределами зон доставки. Вы можете оформить самовывоз со скидкой −15%.',
    };
  }

  const currentMatch = findBestZoneInBranch(branch, normalizedAddr);

  // Also check other open delivery-enabled branches for a closer/cheaper match
  let betterOther: { branch: Branch; zone: DeliveryZonePolygon; keyword: string; score: number } | null = null;
  for (const other of branches) {
    if (other.id === branch.id || other.status === 'paused' || !other.deliveryEnabled) continue;
    const m = findBestZoneInBranch(other, normalizedAddr);
    if (m && (!betterOther || m.score > betterOther.score)) {
      betterOther = { branch: other, ...m };
    }
  }

  // Case 1: Current branch matched directly
  if (currentMatch) {
    const fee = computeZoneDeliveryFee(currentMatch.zone, subtotal);
    const shouldSuggestOther =
      betterOther &&
      betterOther.zone.deliveryFee < currentMatch.zone.deliveryFee &&
      betterOther.score >= currentMatch.score;

    return {
      matched: true,
      matchConfidence: 'exact',
      outOfZone: false,
      branchId: branch.id,
      zone: currentMatch.zone,
      matchedKeyword: currentMatch.keyword,
      ...fee,
      etaMinutes: currentMatch.zone.etaMinutes,
      suggestedBranchId: shouldSuggestOther ? betterOther!.branch.id : undefined,
      suggestedBranchName: shouldSuggestOther ? betterOther!.branch.name : undefined,
      suggestedZoneName: shouldSuggestOther ? betterOther!.zone.name : undefined,
      suggestedEtaMinutes: shouldSuggestOther ? betterOther!.zone.etaMinutes : undefined,
      suggestedDeliveryFee: shouldSuggestOther ? betterOther!.zone.deliveryFee : undefined,
      message: `${currentMatch.zone.name} · ${currentMatch.zone.etaMinutes}`,
    };
  }

  // Case 2: No match in current branch, but another branch matches cleanly!
  if (betterOther) {
    const outerZone = branch.zones[branch.zones.length - 1] ?? fallbackZone;
    const fee = computeZoneDeliveryFee(outerZone, subtotal);
    return {
      matched: false,
      matchConfidence: 'other_branch',
      outOfZone: false,
      branchId: branch.id,
      zone: outerZone,
      ...fee,
      etaMinutes: outerZone?.etaMinutes ?? '45–60 мин',
      suggestedBranchId: betterOther.branch.id,
      suggestedBranchName: betterOther.branch.name,
      suggestedZoneName: betterOther.zone.name,
      suggestedEtaMinutes: betterOther.zone.etaMinutes,
      suggestedDeliveryFee: betterOther.zone.deliveryFee,
      message: `Адрес относится к зоне филиала «${betterOther.branch.name}» (${betterOther.zone.etaMinutes})`,
    };
  }

  // Case 3: Unlisted city street -> use base zone (or middle zone if multiple) gracefully
  const defaultZone = branch.zones.length > 1 ? branch.zones[1] : fallbackZone;
  const fee = computeZoneDeliveryFee(defaultZone, subtotal);
  return {
    matched: true,
    matchConfidence: 'fallback',
    matchMethod: 'fallback',
    outOfZone: false,
    branchId: branch.id,
    resolvedBranchId: branch.id,
    resolvedBranchName: branch.name,
    zone: defaultZone,
    ...fee,
    etaMinutes: defaultZone?.etaMinutes ?? '35–50 мин',
    message: defaultZone
      ? `Стандартный тариф: ${defaultZone.name} · ${defaultZone.etaMinutes}`
      : 'Доставка по стандартному тарифу филиала',
  };
}

/**
 * Ray-casting point-in-polygon check for real geographic coordinates [lat, lon].
 */
function isPointOnSegment(
  point: [number, number],
  a: [number, number],
  b: [number, number],
  eps = 1e-9,
): boolean {
  const [py, px] = point;
  const [ay, ax] = a;
  const [by, bx] = b;
  const cross = Math.abs((py - ay) * (bx - ax) - (px - ax) * (by - ay));
  if (cross > eps) return false;
  const dot = (px - ax) * (bx - ax) + (py - ay) * (by - ay);
  if (dot < -eps) return false;
  const lenSq = (bx - ax) * (bx - ax) + (by - ay) * (by - ay);
  return dot <= lenSq + eps;
}

export function isPointInPolygon(
  point: [number, number],
  polygon: [number, number][],
): boolean {
  if (!Array.isArray(polygon) || polygon.length < 3) return false;
  const [py, px] = point; // lat = y, lon = x
  if (!Number.isFinite(py) || !Number.isFinite(px)) return false;

  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    if (isPointOnSegment(point, polygon[i], polygon[j])) {
      return true;
    }
    const [yi, xi] = polygon[i];
    const [yj, xj] = polygon[j];
    const intersects =
      yi > py !== yj > py &&
      px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/**
 * ARC-101: Checks whether a GPS point falls inside a DeliveryZonePolygon,
 * supporting MultiPolygons (extraGeoPolygons) and exclusion holes (geoHoles).
 */
export function isPointInDeliveryZone(
  point: [number, number],
  zone: Pick<DeliveryZonePolygon, 'geoPoints' | 'geoHoles' | 'extraGeoPolygons'>,
): boolean {
  const outerRings: [number, number][][] = [];
  if (zone.geoPoints && zone.geoPoints.length >= 3) {
    outerRings.push(zone.geoPoints);
  }
  if (Array.isArray(zone.extraGeoPolygons)) {
    for (const poly of zone.extraGeoPolygons) {
      if (Array.isArray(poly) && poly.length >= 3) {
        outerRings.push(poly);
      }
    }
  }
  if (outerRings.length === 0) return false;

  const insideAnyOuter = outerRings.some((ring) => isPointInPolygon(point, ring));
  if (!insideAnyOuter) return false;

  if (Array.isArray(zone.geoHoles) && zone.geoHoles.length > 0) {
    const insideAnyHole = zone.geoHoles.some(
      (hole) => Array.isArray(hole) && hole.length >= 3 && isPointInPolygon(point, hole),
    );
    if (insideAnyHole) return false;
  }

  return true;
}

/**
 * Automatically selects the best open delivery-enabled branch & delivery zone for an address
 * using real GPS polygon matching first (from DaData coordinates), with street keyword fallback.
 * Guests never pick a delivery branch manually — the system routes the order automatically.
 */
export function resolveDeliveryAutoBranch(
  branches: Branch[],
  addressRaw: string,
  coords?: { lat?: number | null; lon?: number | null },
  subtotal = 0,
): DeliveryCheckResult {
  const deliveryBranches = branches.filter((b) => b.status !== 'paused' && b.deliveryEnabled);
  const fallbackBranch = deliveryBranches[0] ?? branches[0];
  const fallbackZone = fallbackBranch?.zones[0] ?? null;
  const normalizedAddr = normalizeAddressText(addressRaw);

  const hasValidCoords =
    coords != null &&
    typeof coords.lat === 'number' &&
    typeof coords.lon === 'number' &&
    Number.isFinite(coords.lat) &&
    Number.isFinite(coords.lon) &&
    Math.abs(coords.lat) <= 90 &&
    Math.abs(coords.lon) <= 180;

  if (!fallbackBranch || (normalizedAddr.length < 3 && !hasValidCoords)) {
    const fee = computeZoneDeliveryFee(fallbackZone, subtotal);
    return {
      matched: false,
      matchConfidence: 'empty',
      outOfZone: false,
      branchId: fallbackBranch?.id ?? '',
      resolvedBranchId: fallbackBranch?.id,
      resolvedBranchName: fallbackBranch?.name,
      lat: hasValidCoords ? coords!.lat : null,
      lon: hasValidCoords ? coords!.lon : null,
      zone: fallbackZone,
      ...fee,
      etaMinutes: fallbackZone?.etaMinutes ?? `${fallbackBranch?.prepMinutes ?? 30}–45 мин`,
      message: 'Начните вводить улицу и дом — мы автоматически определим зону и время доставки.',
    };
  }

  // 1. Primary: Real GPS point-in-polygon across ALL active delivery branches
  const anyGeoPolygonsConfigured = deliveryBranches.some((b) =>
    b.zones.some((z) => z.active !== false && Array.isArray(z.geoPoints) && z.geoPoints.length >= 3),
  );

  if (hasValidCoords && anyGeoPolygonsConfigured) {
    const lat = coords!.lat!;
    const lon = coords!.lon!;
    const hits: {
      branch: Branch;
      zone: DeliveryZonePolygon;
      effectiveFee: number;
      minOrder: number;
      prepMinutes: number;
    }[] = [];

    for (const b of deliveryBranches) {
      for (const z of b.zones) {
        if (z.active === false) continue;
        if (isPointInDeliveryZone([lat, lon], z)) {
          const calc = computeZoneDeliveryFee(z, subtotal);
          hits.push({
            branch: b,
            zone: z,
            effectiveFee: calc.deliveryFee,
            minOrder: z.minOrderAmount,
            prepMinutes: b.prepMinutes,
          });
        }
      }
    }

    if (hits.length > 0) {
      // Pick cheapest effective fee -> cheapest base fee -> lowest min order -> fastest kitchen
      hits.sort((a, b) => {
        if (a.effectiveFee !== b.effectiveFee) return a.effectiveFee - b.effectiveFee;
        if (a.zone.deliveryFee !== b.zone.deliveryFee) return a.zone.deliveryFee - b.zone.deliveryFee;
        if (a.minOrder !== b.minOrder) return a.minOrder - b.minOrder;
        return a.prepMinutes - b.prepMinutes;
      });
      const winner = hits[0];
      const fee = computeZoneDeliveryFee(winner.zone, subtotal);
      return {
        matched: true,
        matchConfidence: 'exact',
        matchMethod: 'polygon',
        outOfZone: false,
        branchId: winner.branch.id,
        resolvedBranchId: winner.branch.id,
        resolvedBranchName: winner.branch.name,
        lat,
        lon,
        zone: winner.zone,
        ...fee,
        etaMinutes: winner.zone.etaMinutes,
        message: `${winner.zone.name} · ${winner.zone.etaMinutes}`,
      };
    }

    // Coordinates are explicitly outside every drawn branch polygon
    return {
      matched: false,
      matchConfidence: 'out_of_zone',
      matchMethod: 'polygon',
      outOfZone: true,
      branchId: fallbackBranch.id,
      resolvedBranchId: undefined,
      resolvedBranchName: undefined,
      lat,
      lon,
      zone: null,
      deliveryFee: 0,
      freeFromAmount: 0,
      minOrderAmount: 0,
      etaMinutes: '—',
      remainingForFree: 0,
      belowMinOrder: false,
      message: 'Адрес находится за пределами наших зон доставки. Вы можете оформить самовывоз со скидкой −15%.',
    };
  }

  // 2. Suburb check when no GPS coords were provided
  const suburbHit = OUT_OF_ZONE_SUBURBS.find((s) => normalizedAddr.includes(s));
  if (suburbHit) {
    return {
      matched: false,
      matchConfidence: 'out_of_zone',
      matchMethod: 'keyword',
      outOfZone: true,
      branchId: fallbackBranch.id,
      zone: null,
      deliveryFee: 0,
      freeFromAmount: 0,
      minOrderAmount: 0,
      etaMinutes: '—',
      remainingForFree: 0,
      belowMinOrder: false,
      message: 'Адрес находится за пределами наших зон доставки. Вы можете оформить самовывоз со скидкой −15%.',
    };
  }

  // 3. Keyword search across all delivery-enabled branches
  let bestKeywordHit: { branch: Branch; zone: DeliveryZonePolygon; keyword: string; score: number } | null = null;
  for (const b of deliveryBranches) {
    const m = findBestZoneInBranch(b, normalizedAddr);
    if (m) {
      if (
        !bestKeywordHit ||
        m.score > bestKeywordHit.score ||
        (m.score === bestKeywordHit.score && m.zone.deliveryFee < bestKeywordHit.zone.deliveryFee)
      ) {
        bestKeywordHit = { branch: b, ...m };
      }
    }
  }

  if (bestKeywordHit) {
    const fee = computeZoneDeliveryFee(bestKeywordHit.zone, subtotal);
    return {
      matched: true,
      matchConfidence: 'exact',
      matchMethod: 'keyword',
      outOfZone: false,
      branchId: bestKeywordHit.branch.id,
      resolvedBranchId: bestKeywordHit.branch.id,
      resolvedBranchName: bestKeywordHit.branch.name,
      zone: bestKeywordHit.zone,
      matchedKeyword: bestKeywordHit.keyword,
      ...fee,
      etaMinutes: bestKeywordHit.zone.etaMinutes,
      message: `${bestKeywordHit.zone.name} · ${bestKeywordHit.zone.etaMinutes}`,
    };
  }

  // 4. Graceful fallback when guest typed an unlisted street without selecting a DaData suggestion
  const defaultZone = fallbackBranch.zones.length > 1 ? fallbackBranch.zones[1] : fallbackZone;
  const fee = computeZoneDeliveryFee(defaultZone, subtotal);
  return {
    matched: true,
    matchConfidence: 'fallback',
    matchMethod: 'fallback',
    outOfZone: false,
    branchId: fallbackBranch.id,
    resolvedBranchId: fallbackBranch.id,
    resolvedBranchName: fallbackBranch.name,
    zone: defaultZone,
    ...fee,
    etaMinutes: defaultZone?.etaMinutes ?? '35–50 мин',
    message: defaultZone
      ? `Стандартный тариф: ${defaultZone.name} · ${defaultZone.etaMinutes}`
      : 'Доставка по стандартному тарифу',
  };
}

