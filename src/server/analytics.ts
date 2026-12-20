import type {
  AnalyticsAbcRow,
  AnalyticsBranchRow,
  AnalyticsPeriodKey,
  AnalyticsSummarySnapshot,
  Branch,
  Customer,
  FunnelEventType,
  GuestReview,
  Order,
  Product,
  PromotionRule,
} from '../types/domain.ts';

/**
 * Computes real operational analytics strictly from persisted PostgreSQL orders, branches,
 * products, promotions, reviews, and storefront funnel events.
 */
export function computeAnalyticsSummary(input: {
  orders: Order[];
  branches: Branch[];
  products: Product[];
  promotions: PromotionRule[];
  funnelCounts: Record<FunnelEventType, number>;
  reviews: GuestReview[];
  period?: AnalyticsPeriodKey;
  fromDate?: string | null;
  toDate?: string | null;
}): AnalyticsSummarySnapshot {
  const { orders: allOrders, branches, products, promotions, funnelCounts, reviews } = input;
  // ARC-108: Strictly isolate test/sandbox orders from revenue, conversion & ABC analytics
  const orders = allOrders.filter((o) => !o.isTest);

  const validOrders = orders.filter((o) => o.status !== 'CANCELLED');
  const cancelledOrders = orders.filter((o) => o.status === 'CANCELLED');

  const totalOrders = validOrders.length;
  const totalRevenue = validOrders.reduce((sum, o) => sum + o.total, 0);
  const grossRevenue = validOrders.reduce((sum, o) => sum + o.subtotal + o.deliveryFee, 0);
  const refundedTotal = validOrders.reduce((sum, o) => sum + Number(o.refundedAmount ?? 0), 0);
  const promoDiscountsTotal = validOrders.reduce((sum, o) => sum + o.discountAmount, 0);
  const bonusDiscountsTotal = validOrders.reduce((sum, o) => sum + o.bonusSpent, 0);
  const netRevenue = Math.max(0, Math.round((totalRevenue - refundedTotal) * 100) / 100);
  const avgCheck = totalOrders > 0 ? Math.round(netRevenue / totalOrders) : 0;
  const cancelledCount = cancelledOrders.length;
  const cancelRatePercent =
    orders.length > 0 ? Math.round((cancelledCount / orders.length) * 1000) / 10 : 0;

  const deliveryCount = validOrders.filter((o) => o.fulfillment === 'delivery').length;
  const deliverySharePercent =
    totalOrders > 0 ? Math.round((deliveryCount / totalOrders) * 100) : 0;

  const onlinePaidCount = validOrders.filter(
    (o) => o.paymentMethod === 'online_tbank_sbp' || o.paymentMethod === 'online_yookassa',
  ).length;
  const onlinePaymentSharePercent =
    totalOrders > 0 ? Math.round((onlinePaidCount / totalOrders) * 100) : 0;

  // Repeat guests: phone numbers appearing in 2+ non-cancelled orders
  const phoneOrderCounts = new Map<string, number>();
  for (const ord of validOrders) {
    const key = ord.customerPhone.replace(/\D/g, '') || ord.customerName;
    phoneOrderCounts.set(key, (phoneOrderCounts.get(key) ?? 0) + 1);
  }
  const uniqueGuests = phoneOrderCounts.size;
  const repeatGuests = Array.from(phoneOrderCounts.values()).filter((c) => c >= 2).length;
  const repeatGuestSharePercent =
    uniqueGuests > 0 ? Math.round((repeatGuests / uniqueGuests) * 100) : 0;

  // Per-branch operational & SLA breakdown
  const branchBreakdown: AnalyticsBranchRow[] = branches.map((b) => {
    const bAll = orders.filter((o) => o.branchId === b.id);
    const bValid = bAll.filter((o) => o.status !== 'CANCELLED');
    const bCancel = bAll.filter((o) => o.status === 'CANCELLED');
    const bRev = Math.max(
      0,
      bValid.reduce((s, o) => s + o.total - Number(o.refundedAmount ?? 0), 0),
    );
    const bAvgCheck = bValid.length > 0 ? Math.round(bRev / bValid.length) : 0;
    const bCancelPct =
      bAll.length > 0 ? Math.round((bCancel.length / bAll.length) * 1000) / 10 : 0;
    const bAvgSla =
      bValid.length > 0
        ? Math.round(bValid.reduce((s, o) => s + (o.slaMinutes || b.prepMinutes), 0) / bValid.length)
        : b.prepMinutes;

    const reasonCounts = new Map<string, number>();
    for (const c of bCancel) {
      const reason = (c.cancelReason || 'Отмена гостем').trim();
      reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
    }
    let topCancelReason = 'Нет отмен';
    let topCount = 0;
    for (const [reason, cnt] of reasonCounts.entries()) {
      if (cnt > topCount) {
        topCount = cnt;
        topCancelReason = reason;
      }
    }

    return {
      branchId: b.id,
      branchName: b.name,
      revenue: bRev,
      ordersCount: bValid.length,
      avgCheck: bAvgCheck,
      cancelledCount: bCancel.length,
      cancelRatePercent: bCancelPct,
      topCancelReason,
      avgSlaMinutes: bAvgSla,
      prepMinutes: b.prepMinutes,
    };
  });

  // Live Pareto ABC analysis across menu items sold in valid orders
  const dishStats = new Map<string, { productId: string; dish: string; qtySold: number; revenue: number }>();
  for (const ord of validOrders) {
    for (const item of ord.items) {
      const existing = dishStats.get(item.productId) ?? {
        productId: item.productId,
        dish: item.productName,
        qtySold: 0,
        revenue: 0,
      };
      existing.qtySold += item.quantity;
      existing.revenue += item.unitPrice * item.quantity;
      dishStats.set(item.productId, existing);
    }
  }
  // Ensure catalog products with 0 sales appear if catalog is small and orders are sparse
  if (dishStats.size === 0) {
    for (const p of products.slice(0, 6)) {
      dishStats.set(p.id, { productId: p.id, dish: p.name, qtySold: 0, revenue: 0 });
    }
  }

  const sortedDishes = Array.from(dishStats.values()).sort((a, b) => b.revenue - a.revenue);
  const totalDishRevenue = sortedDishes.reduce((s, d) => s + d.revenue, 0);
  let cumulative = 0;
  const abcMenu: AnalyticsAbcRow[] = sortedDishes.map((d) => {
    const share = totalDishRevenue > 0 ? (d.revenue / totalDishRevenue) * 100 : 0;
    const prevCumulative = cumulative;
    cumulative += share;
    const abc: 'A' | 'B' | 'C' =
      prevCumulative < 78 ? 'A' : prevCumulative < 94 ? 'B' : 'C';
    return {
      productId: d.productId,
      dish: d.dish,
      qtySold: d.qtySold,
      revenue: d.revenue,
      shareRevenuePct: Math.round(share * 10) / 10,
      cumulativePct: Math.min(100, Math.round(cumulative * 10) / 10),
      abc,
    };
  });

  // Conversion funnel (monotonic floor derived from live PostgreSQL orders + recorded funnel events)
  const paidOrdersFloor = Math.max(funnelCounts.order_paid || 0, totalOrders);
  const checkoutCount = Math.max(funnelCounts.checkout_start || 0, paidOrdersFloor);
  const addCartCount = Math.max(funnelCounts.add_to_cart || 0, checkoutCount);
  const viewProductCount = Math.max(funnelCounts.view_product || 0, addCartCount);
  const visitCount = Math.max(funnelCounts.visit || 0, viewProductCount, 1);

  const funnel: AnalyticsSummarySnapshot['funnel'] = [
    { key: 'visit', step: 'Визиты витрины', count: visitCount, pct: 100 },
    {
      key: 'view_product',
      step: 'Просмотр карточек',
      count: viewProductCount,
      pct: Math.round((viewProductCount / visitCount) * 1000) / 10,
    },
    {
      key: 'add_to_cart',
      step: 'Добавление в корзину',
      count: addCartCount,
      pct: Math.round((addCartCount / visitCount) * 1000) / 10,
    },
    {
      key: 'checkout_start',
      step: 'Переход к чекауту',
      count: checkoutCount,
      pct: Math.round((checkoutCount / visitCount) * 1000) / 10,
    },
    {
      key: 'order_paid',
      step: 'Оформленный заказ',
      count: paidOrdersFloor,
      pct: Math.round((paidOrdersFloor / visitCount) * 1000) / 10,
    },
  ];

  // Promo ROI: aggregate live orders by appliedPromoTitle (honest order-backed attribution)
  const promoLiveMap = new Map<string, { count: number; revenue: number }>();
  for (const ord of validOrders) {
    if (!ord.appliedPromoTitle) continue;
    const key = ord.appliedPromoTitle.trim().toLowerCase();
    const cur = promoLiveMap.get(key) ?? { count: 0, revenue: 0 };
    cur.count += 1;
    cur.revenue += Math.max(0, ord.total - Number(ord.refundedAmount ?? 0));
    promoLiveMap.set(key, cur);
  }

  const promoRoi = promotions.map((p) => {
    const live = promoLiveMap.get(p.title.trim().toLowerCase());
    const usageCount = live?.count ?? 0;
    const revenueAttributed = live?.revenue ?? 0;
    return {
      id: p.id,
      title: p.title,
      code: p.code,
      usageCount,
      revenueAttributed,
      avgCheck: usageCount > 0 ? Math.round(revenueAttributed / usageCount) : 0,
    };
  });

  const publishedReviews = reviews.filter((r) => r.published);
  const avgRating =
    publishedReviews.length > 0
      ? Math.round(
          (publishedReviews.reduce((s, r) => s + r.rating, 0) / publishedReviews.length) * 10,
        ) / 10
      : 5.0;

  return {
    totalRevenue,
    netRevenue,
    grossRevenue,
    refundedTotal,
    promoDiscountsTotal,
    bonusDiscountsTotal,
    totalOrders,
    avgCheck,
    cancelledCount,
    cancelRatePercent,
    deliverySharePercent,
    onlinePaymentSharePercent,
    repeatGuestSharePercent,
    period: input.period ?? 'all',
    fromDate: input.fromDate ?? null,
    toDate: input.toDate ?? null,
    branchBreakdown,
    funnel,
    abcMenu,
    promoRoi,
    reviewsSummary: {
      avgRating,
      totalCount: publishedReviews.length,
    },
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Escapes a CSV cell per RFC 4180 and neutralizes spreadsheet formula injection
 * (cells starting with =, +, -, @, tab, or CR are prefixed with a single quote).
 */
export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const cleaned = raw.replace(/\r\n/g, ' ').replace(/[\r\n]/g, ' ');
  const neutralized = /^[ \t]*[=+\-@\t\r]/.test(cleaned) ? `'${cleaned}` : cleaned;
  if (/[",;]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function buildOrdersCsv(orders: Order[], branches: Branch[]): string {
  const branchNameById = new Map(branches.map((b) => [b.id, b.name]));
  const header = [
    'Номер заказа',
    'Время',
    'Филиал',
    'Канал',
    'Тип',
    'Предзаказ',
    'Статус',
    'Оплата',
    'Статус оплаты',
    'Гость',
    'Телефон',
    'Адрес',
    'Курьер',
    'Подытог (₽)',
    'Скидка (₽)',
    'Списано бонусов',
    'Доставка (₽)',
    'Итого (₽)',
    'Возврат (₽)',
    'Чистая сумма (₽)',
    'Состав',
    'Комментарий',
  ];

  const rows = orders.map((o) => {
    const refunded = Number(o.refundedAmount ?? 0);
    const net = o.status === 'CANCELLED' ? 0 : Math.max(0, o.total - refunded);
    return [
      o.orderNumber,
      o.createdAt,
      branchNameById.get(o.branchId) ?? o.branchId,
      o.sourceChannel ?? 'web',
      o.fulfillment === 'delivery' ? 'Доставка' : 'Самовывоз',
      o.preorderSlot ?? '',
      o.status,
      o.paymentMethod,
      o.paymentStatus,
      o.customerName,
      o.customerPhone,
      o.address ?? '',
      o.courierName ?? '',
      o.subtotal,
      o.discountAmount,
      o.bonusSpent,
      o.deliveryFee,
      o.total,
      refunded,
      net,
      o.items.map((i) => `${i.quantity}x ${i.productName}`).join(' | '),
      o.comment ?? '',
    ];
  });

  const lines = [header, ...rows].map((row) => row.map(escapeCsvCell).join(';'));
  return '\uFEFF' + lines.join('\r\n');
}

export function buildCustomersCsv(customers: Customer[]): string {
  const header = [
    'ID',
    'Имя гостя',
    'Телефон',
    'Сегмент RFM',
    'Заказов',
    'Сумма покупок (₽)',
    'Средний чек (₽)',
    'Баланс бонусов',
    'Дней с последнего заказа',
    'Любимое блюдо',
    'Адреса',
  ];

  const rows = customers.map((c) => [
    c.id,
    c.name,
    c.phone,
    c.segment,
    c.ordersCount,
    c.totalSpent,
    c.avgCheck,
    c.bonusBalance,
    c.daysSinceLastOrder,
    c.favoriteDish,
    c.savedAddresses.join(' | '),
  ]);

  const lines = [header, ...rows].map((row) => row.map(escapeCsvCell).join(';'));
  return '\uFEFF' + lines.join('\r\n');
}
