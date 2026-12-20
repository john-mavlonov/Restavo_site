import React, { useMemo, useState } from 'react';
import { Modal } from '@mantine/core';
import { MoonIcon, Sun2Icon } from '../icons/SolarIcons';
import { ThemedSelect } from '../ui/ThemedSelect';
import { usePlatform } from '../../context/PlatformContext';
import type { FulfillmentType, OrderItem, Product } from '../../types/domain';
import {
  buildCanonicalCartKey,
  calculateProductPriceWithModifiers,
  evaluatePromotions,
  isModifierOptionAvailable,
  resolveEffectiveModifierGroups,
  type SelectedModifiersMap,
} from '../../utils/commerceEngine';
import { resolveStorefrontPalette } from './storefrontTheme';

interface CartLine {
  key: string;
  product: Product;
  quantity: number;
  unitPrice: number;
  modifiers: OrderItem['modifiers'];
}

export function StorefrontModal() {
  const {
    storefrontOpen,
    setStorefrontOpen,
    storefrontConfig,
    categories,
    products,
    modifierGroups,
    promotions,
    branches,
    brandSettings,
    createIncomingOrder,
    setActiveSection,
    notifySuccess,
  } = usePlatform();

  const [sfDark, setSfDark] = useState(false);
  const [activeCategoryId, setActiveCategoryId] = useState<string>('all');
  const [selectedBranchId, setSelectedBranchId] = useState<string>(branches[0]?.id ?? 'br-nevsky');
  const [fulfillment, setFulfillment] = useState<FulfillmentType>('delivery');
  const [promoInput, setPromoInput] = useState('');
  const [customerName, setCustomerName] = useState('Дмитрий Тестов');
  const [customerPhone, setCustomerPhone] = useState('+7 (921) 555-01-42');
  const [address, setAddress] = useState('Невский пр., 102, кв. 14');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [configuringProduct, setConfiguringProduct] = useState<Product | null>(null);
  const [modSelections, setModSelections] = useState<SelectedModifiersMap>({});
  const [lastPlacedOrderNum, setLastPlacedOrderNum] = useState<string | null>(null);

  const sfPalette = useMemo(
    () => resolveStorefrontPalette(storefrontConfig, sfDark),
    [storefrontConfig, sfDark],
  );
  const sfBg = sfPalette.bg;
  const sfCard = sfPalette.surface;
  const sfText = sfPalette.text;
  const sfMuted = sfPalette.muted;
  const sfBorder = sfPalette.border;
  const onPrimary = sfPalette.accentText;

  const visibleProducts = useMemo(() => {
    return products.filter((p) => {
      if (!p.inStock) return false;
      const ov = p.branchOverrides.find((o) => o.branchId === selectedBranchId);
      if (ov && !ov.inStock) return false;
      if (activeCategoryId !== 'all' && p.categoryId !== activeCategoryId) return false;
      return true;
    });
  }, [products, activeCategoryId, selectedBranchId]);

  const openProductConfigurator = (product: Product) => {
    const cat = categories.find((c) => c.id === product.categoryId);
    const attached = resolveEffectiveModifierGroups(product, cat, modifierGroups);
    const defaults: SelectedModifiersMap = {};
    for (const g of attached) {
      const def =
        g.options.find((o) => o.isDefault && isModifierOptionAvailable(o, selectedBranchId)) ??
        (g.type === 'single_required'
          ? g.options.find((o) => isModifierOptionAvailable(o, selectedBranchId))
          : undefined);
      if (def) defaults[g.id] = { [def.id]: 1 };
    }
    setModSelections(defaults);
    setConfiguringProduct(product);
  };

  const configGroups = useMemo(() => {
    if (!configuringProduct) return [];
    const cat = categories.find((c) => c.id === configuringProduct.categoryId);
    return resolveEffectiveModifierGroups(configuringProduct, cat, modifierGroups);
  }, [configuringProduct, categories, modifierGroups]);

  const configCalc = useMemo(() => {
    if (!configuringProduct) return null;
    const localPrice = configuringProduct.branchOverrides.find((o) => o.branchId === selectedBranchId)?.localPrice;
    return calculateProductPriceWithModifiers(configuringProduct, configGroups, modSelections, {
      branchLocalPrice: localPrice,
      branchId: selectedBranchId,
    });
  }, [configuringProduct, configGroups, modSelections, selectedBranchId]);

  const addConfiguredToCart = () => {
    if (!configuringProduct || !configCalc || !configCalc.valid) return;
    const key = buildCanonicalCartKey(configuringProduct.id, configCalc.normalizedSelections);
    setCart((prev) => {
      const existing = prev.find((l) => l.key === key);
      if (existing) {
        return prev.map((l) => (l.key === key ? { ...l, quantity: l.quantity + 1 } : l));
      }
      return [
        ...prev,
        {
          key,
          product: configuringProduct,
          quantity: 1,
          unitPrice: configCalc.unitPrice,
          modifiers: configCalc.summaryLines,
        },
      ];
    });
    setConfiguringProduct(null);
  };

  const cartEval = useMemo(() => {
    return evaluatePromotions(promotions, {
      items: cart.map((l) => ({
        productId: l.product.id,
        categoryId: l.product.categoryId,
        unitPrice: l.unitPrice,
        quantity: l.quantity,
      })),
      fulfillment,
      branchId: selectedBranchId,
      promoCode: promoInput,
      customerSegment: 'new',
      baseDeliveryFee: fulfillment === 'delivery' ? 190 : 0,
      maxDiscountCapPercent: brandSettings.maxDiscountCapPercent,
    });
  }, [cart, promotions, fulfillment, selectedBranchId, promoInput, brandSettings.maxDiscountCapPercent]);

  const finalTotal = Math.max(0, cartEval.subtotal - cartEval.discountAmount + cartEval.deliveryFee);

  const submitGuestOrder = async () => {
    if (cart.length === 0 || !customerName.trim()) return;
    const created = await createIncomingOrder({
      branchId: selectedBranchId,
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      fulfillment,
      address: fulfillment === 'delivery' ? address.trim() : undefined,
      status: 'NEW',
      paymentMethod: 'online_tbank_sbp',
      paymentStatus: 'paid',
      items: cart.map((l, idx) => ({
        id: `goi-${Date.now()}-${idx}`,
        productId: l.product.id,
        productName: l.product.name,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        modifiers: l.modifiers,
      })),
      subtotal: cartEval.subtotal,
      discountAmount: cartEval.discountAmount,
      bonusSpent: 0,
      deliveryFee: cartEval.deliveryFee,
      total: finalTotal,
      appliedPromoTitle: cartEval.appliedRules[0]?.title,
    });
    if (!created) return;
    setCart([]);
    setLastPlacedOrderNum(created.orderNumber);
    notifySuccess(
      `Тестовый заказ ${created.orderNumber} создан`,
      'Помечен как ТЕСТ и изолирован от выручки, CRM и реального Telegram филиала',
    );
  };

  return (
    <Modal
      opened={storefrontOpen}
      onClose={() => {
        setStorefrontOpen(false);
        setLastPlacedOrderNum(null);
      }}
      fullScreen
      padding={0}
      withCloseButton={false}
    >
      <div className="min-h-screen" style={{ backgroundColor: sfBg, color: sfText }}>
        {/* Announcement */}
        {storefrontConfig.announcementEnabled && (
          <div
            className="px-4 py-2 text-center text-xs font-medium"
            style={{ backgroundColor: storefrontConfig.primaryColor, color: onPrimary }}
          >
            {storefrontConfig.announcementText}
          </div>
        )}

        {/* Storefront Header */}
        <header
          className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-4 px-6 py-3.5"
          style={{ backgroundColor: sfCard, borderBottom: `1px solid ${sfBorder}` }}
        >
          <div className="flex items-center gap-3">
            <span className="text-lg font-bold tracking-tight">{storefrontConfig.brandName}</span>
            <span
              className="rounded-md px-2 py-0.5 text-[11px] font-semibold"
              style={{ backgroundColor: 'rgba(217, 119, 6, 0.14)', color: '#D97706' }}
            >
              Тестовый предпросмотр (без выручки и Telegram)
            </span>
            <div className="w-[210px]">
              <ThemedSelect
                variant="admin"
                size="xs"
                aria-label="Выбор филиала на витрине"
                value={selectedBranchId}
                onChange={(val) => val && setSelectedBranchId(val)}
                data={branches.map((b) => ({ value: b.id, label: b.name }))}
                allowDeselect={false}
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSfDark((d) => !d)}
              aria-label="Переключить тему витрины"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium"
              style={{ backgroundColor: sfBg, border: `1px solid ${sfBorder}` }}
            >
              {sfDark ? <Sun2Icon size={15} /> : <MoonIcon size={15} />}
              <span>{sfDark ? 'Светлая' : 'Тёмная'}</span>
            </button>

            <button
              type="button"
              onClick={() => setStorefrontOpen(false)}
              className="h-8 rounded-lg px-3 text-xs font-semibold"
              style={{ backgroundColor: storefrontConfig.primaryColor, color: onPrimary }}
            >
              Вернуться в админку
            </button>
          </div>
        </header>

        <div className="mx-auto grid max-w-[1320px] grid-cols-1 gap-6 px-6 py-6 lg:grid-cols-12">
          {/* Menu Catalog */}
          <div className="lg:col-span-8 space-y-5">
            {/* Hero */}
            <div
              className="relative overflow-hidden"
              style={{ borderRadius: `${storefrontConfig.radiusPx}px` }}
            >
              <img
                src={storefrontConfig.banners[0].imageDesktop}
                alt={storefrontConfig.banners[0].title}
                referrerPolicy="no-referrer"
                className="h-56 w-full object-cover"
              />
              <div className="absolute inset-0 flex flex-col justify-end bg-gradient-to-t from-black/80 via-black/35 to-transparent p-6 text-white">
                <h2 className="text-2xl font-bold">{storefrontConfig.banners[0].title}</h2>
                <p className="mt-1 text-sm text-white/85">{storefrontConfig.banners[0].subtitle}</p>
              </div>
            </div>

            {/* Category filter tabs */}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setActiveCategoryId('all')}
                className="px-3.5 py-1.5 text-xs font-semibold"
                style={{
                  backgroundColor: activeCategoryId === 'all' ? storefrontConfig.primaryColor : sfCard,
                  color: activeCategoryId === 'all' ? onPrimary : sfText,
                  border: `1px solid ${sfBorder}`,
                  borderRadius: `${Math.max(8, storefrontConfig.radiusPx - 4)}px`,
                }}
              >
                Всё меню
              </button>
              {categories.filter((c) => c.visible).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setActiveCategoryId(cat.id)}
                  className="px-3.5 py-1.5 text-xs font-semibold"
                  style={{
                    backgroundColor: activeCategoryId === cat.id ? storefrontConfig.primaryColor : sfCard,
                    color: activeCategoryId === cat.id ? onPrimary : sfText,
                    border: `1px solid ${sfBorder}`,
                    borderRadius: `${Math.max(8, storefrontConfig.radiusPx - 4)}px`,
                  }}
                >
                  {cat.name}
                </button>
              ))}
            </div>

            {/* Products Grid */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {visibleProducts.map((product) => {
                const localPrice = product.branchOverrides.find((o) => o.branchId === selectedBranchId)?.localPrice ?? product.price;
                return (
                  <div
                    key={product.id}
                    className="flex flex-col overflow-hidden"
                    style={{
                      backgroundColor: sfCard,
                      border: `1px solid ${sfBorder}`,
                      borderRadius: `${storefrontConfig.radiusPx}px`,
                    }}
                  >
                    {product.image ? (
                      <img
                        src={product.image}
                        alt={product.name}
                        referrerPolicy="no-referrer"
                        className="h-44 w-full object-cover"
                      />
                    ) : (
                      <div
                        className="flex h-44 w-full items-end p-4 text-white"
                        style={{ background: product.accentGradient ?? storefrontConfig.primaryColor }}
                      >
                        <span className="text-sm font-semibold">{product.name}</span>
                      </div>
                    )}
                    <div className="flex flex-1 flex-col justify-between p-4">
                      <div>
                        <h3 className="text-sm font-bold">{product.name}</h3>
                        <p className="mt-1 text-xs leading-relaxed" style={{ color: sfMuted }}>
                          {product.shortDescription}
                        </p>
                      </div>
                      <div className="mt-4 flex items-center justify-between">
                        <div>
                          <div className="font-mono-tabular text-base font-bold">{localPrice} ₽</div>
                          <div className="text-[11px]" style={{ color: sfMuted }}>
                            {product.weightGrams} г · {product.kcal} ккал
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => openProductConfigurator(product)}
                          className="h-9 px-4 text-xs font-semibold"
                          style={{
                            backgroundColor: storefrontConfig.primaryColor,
                            color: onPrimary,
                            borderRadius: `${Math.max(8, storefrontConfig.radiusPx - 4)}px`,
                          }}
                        >
                          Выбрать
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Live Cart & Checkout pushing directly to Kitchen Board */}
          <aside
            className="lg:col-span-4 h-fit space-y-4 p-5"
            style={{
              backgroundColor: sfCard,
              border: `1px solid ${sfBorder}`,
              borderRadius: `${storefrontConfig.radiusPx}px`,
            }}
          >
            <h3 className="text-base font-bold">Ваш заказ</h3>

            {lastPlacedOrderNum && (
              <div
                className="space-y-2 rounded-xl p-3.5 text-xs"
                style={{ backgroundColor: 'rgba(5, 150, 105, 0.12)', color: '#059669' }}
              >
                <div className="font-bold">Заказ {lastPlacedOrderNum} создан!</div>
                <div>Он уже поступил на веб-доску кухни в админ-панели.</div>
                <button
                  type="button"
                  onClick={() => {
                    setStorefrontOpen(false);
                    setActiveSection('orders');
                  }}
                  className="font-bold underline"
                >
                  Перейти на доску заказов →
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-1.5 rounded-xl p-1" style={{ backgroundColor: sfBg, border: `1px solid ${sfBorder}` }}>
              {(['delivery', 'pickup'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFulfillment(f)}
                  className="h-8 rounded-lg text-xs font-semibold"
                  style={{
                    backgroundColor: fulfillment === f ? storefrontConfig.primaryColor : 'transparent',
                    color: fulfillment === f ? onPrimary : sfText,
                  }}
                >
                  {f === 'delivery' ? 'Доставка' : 'Самовывоз −15%'}
                </button>
              ))}
            </div>

            {cart.length === 0 ? (
              <div className="py-8 text-center text-xs" style={{ color: sfMuted }}>
                Корзина пуста — выберите блюдо слева, чтобы проверить модификаторы, акции и отправку заказа на кухню.
              </div>
            ) : (
              <div className="space-y-3">
                {cart.map((line) => (
                  <div key={line.key} className="flex items-start justify-between gap-2 text-xs pb-2.5" style={{ borderBottom: `1px solid ${sfBorder}` }}>
                    <div>
                      <div className="font-semibold">
                        {line.quantity}× {line.product.name}
                      </div>
                      {line.modifiers.length > 0 && (
                        <div className="mt-0.5 text-[11px]" style={{ color: sfMuted }}>
                          {line.modifiers.map((m) => m.optionLabel).join(', ')}
                        </div>
                      )}
                    </div>
                    <span className="font-mono-tabular shrink-0 font-bold">
                      {(line.unitPrice * line.quantity).toLocaleString('ru-RU')} ₽
                    </span>
                  </div>
                ))}

                <input
                  type="text"
                  value={promoInput}
                  onChange={(e) => setPromoInput(e.target.value)}
                  placeholder="Промокод (например: WELCOME15 или SPBFOOD)"
                  aria-label="Промокод"
                  className="font-mono-tabular h-9 w-full rounded-xl px-3 text-xs uppercase outline-none"
                  style={{ backgroundColor: sfBg, border: `1px solid ${sfBorder}`, color: sfText }}
                />

                <div className="space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span style={{ color: sfMuted }}>Сумма блюд</span>
                    <span className="font-mono-tabular">{cartEval.subtotal.toLocaleString('ru-RU')} ₽</span>
                  </div>
                  {cartEval.discountAmount > 0 && (
                    <div className="flex justify-between font-medium" style={{ color: '#059669' }}>
                      <span>{cartEval.appliedRules[0]?.title ?? 'Скидка'}</span>
                      <span className="font-mono-tabular">−{cartEval.discountAmount.toLocaleString('ru-RU')} ₽</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span style={{ color: sfMuted }}>Доставка</span>
                    <span className="font-mono-tabular">{cartEval.deliveryFee === 0 ? 'Бесплатно' : `${cartEval.deliveryFee} ₽`}</span>
                  </div>
                  <div className="flex justify-between pt-2 text-sm font-bold">
                    <span>К оплате</span>
                    <span className="font-mono-tabular">{finalTotal.toLocaleString('ru-RU')} ₽</span>
                  </div>
                </div>

                <div className="space-y-2 pt-2">
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Ваше имя"
                    aria-label="Имя гостя"
                    className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                    style={{ backgroundColor: sfBg, border: `1px solid ${sfBorder}`, color: sfText }}
                  />
                  {fulfillment === 'delivery' && (
                    <input
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Адрес доставки"
                      aria-label="Адрес доставки"
                      className="h-9 w-full rounded-xl px-3 text-xs outline-none"
                      style={{ backgroundColor: sfBg, border: `1px solid ${sfBorder}`, color: sfText }}
                    />
                  )}
                  <button
                    type="button"
                    onClick={submitGuestOrder}
                    className="h-10 w-full text-xs font-bold"
                    style={{
                      backgroundColor: storefrontConfig.primaryColor,
                      color: onPrimary,
                      borderRadius: `${Math.max(8, storefrontConfig.radiusPx - 4)}px`,
                    }}
                  >
                    Оформить заказ · {finalTotal.toLocaleString('ru-RU')} ₽
                  </button>
                </div>
              </div>
            )}
          </aside>
        </div>

        {/* Product Modifier Selection Modal */}
        <Modal
          opened={Boolean(configuringProduct)}
          onClose={() => setConfiguringProduct(null)}
          title={configuringProduct?.name}
          size="md"
          radius="lg"
        >
          {configuringProduct && configCalc && (
            <div className="space-y-4">
              <p className="text-xs" style={{ color: 'var(--restavo-muted)' }}>
                {configuringProduct.fullDescription}
              </p>

              {configGroups.map((group) => (
                <div key={group.id} className="space-y-2">
                  <div className="text-xs font-semibold" style={{ color: 'var(--restavo-heading)' }}>
                    {group.name}
                    {group.type === 'single_required' ? ' (обязательно)' : ''}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {group.options.map((opt) => {
                      const qty = modSelections[group.id]?.[opt.id] ?? 0;
                      const active = qty > 0;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={!opt.inStock}
                          onClick={() =>
                            setModSelections((prev) => {
                              const cur = prev[group.id] ?? {};
                              if (group.type === 'single_required' || group.type === 'single_optional') {
                                return { ...prev, [group.id]: active && group.type !== 'single_required' ? {} : { [opt.id]: 1 } };
                              }
                              return { ...prev, [group.id]: { ...cur, [opt.id]: active ? 0 : 1 } };
                            })
                          }
                          className="rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-40"
                          style={{
                            backgroundColor: active ? 'var(--restavo-accent)' : 'var(--restavo-section)',
                            color: active ? 'var(--restavo-accent-contrast)' : 'var(--restavo-heading)',
                            border: '1px solid var(--restavo-border)',
                          }}
                        >
                          {opt.name}
                          {opt.priceValue > 0 ? ` +${opt.priceValue}₽` : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}

              <button
                type="button"
                disabled={!configCalc.valid}
                onClick={addConfiguredToCart}
                className="h-10 w-full rounded-xl text-xs font-bold disabled:opacity-40"
                style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
              >
                Добавить в корзину · {configCalc.unitPrice.toLocaleString('ru-RU')} ₽
              </button>
            </div>
          )}
        </Modal>
      </div>
    </Modal>
  );
}
