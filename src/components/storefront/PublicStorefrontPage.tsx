import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { MantineProvider } from '@mantine/core';
import { usePlatform } from '../../context/PlatformContext';
import { IconScope } from '../../context/IconContext';
import { apiRequest } from '../../api/client';
import type {
  AddressSuggestion,
  DeliveryCheckResult,
  FulfillmentType,
  FunnelEventType,
  GuestOrderSummary,
  GuestProfileSnapshot,
  GuestReview,
  ModifierGroup,
  OrderStatus,
  PaymentMethod,
  PaymentSessionInfo,
  PaymentStatus,
  Product,
} from '../../types/domain';
import {
  evaluatePromotions,
  describePromotionRule,
  type SelectedModifiersMap,
} from '../../utils/commerceEngine';
import {
  evaluateBranchAvailability,
  generatePreorderSlots,
  resolveDeliveryAutoBranch,
} from '../../utils/deliveryEngine';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import {
  buildStorefrontCssVars,
  formatRub,
  getEffectiveThemeSettings,
  resolveStorefrontPalette,
} from './storefrontTheme';
import type { CartLine, PlacedOrderReceipt, StorefrontViewRoute } from './storefrontTypes';
import { ProductCard } from './ProductCard';
import { ProductDetailPage } from './ProductDetailPage';
import { CartCheckoutDrawer, type CartBranchConflict } from './CartCheckoutDrawer';
import { StorefrontBottomNav } from './StorefrontBottomNav';
import { HistoryLoyaltyPage } from './HistoryLoyaltyPage';
import { AddressAutocompleteInput } from './AddressAutocompleteInput';
import { ThemedSelect } from '../ui/ThemedSelect';
import {
  getDesktopNavContainerStyle,
  getDesktopNavItemPresentation,
} from './activeNavStyles';
import {
  AltArrowLeftIcon,
  AltArrowRightIcon,
  Bag4Icon,
  Card2Icon,
  CheckCircleIcon,
  ClockCircleIcon,
  CloseMarkIcon,
  CopyIcon,
  DeliveryIcon,
  FireIcon,
  ForkKnifeIcon,
  GiftIcon,
  HeartIcon,
  LetterIcon,
  MagnifierIcon,
  MapPointWaveIcon,
  MoonIcon,
  PhoneCallingRoundedIcon,
  Routing2Icon,
  StarIcon,
  StarShineIcon,
  Sun2Icon,
  TelegramAppIcon,
  TicketSaleIcon,
  TwoGisAppIcon,
  UserCircleIcon,
  VkAppIcon,
  WhatsAppAppIcon,
  YandexMapsAppIcon,
} from '../icons/SolarIcons';

const FAVORITES_STORAGE_KEY = 'restavo_favorites_v1';
const CART_STORAGE_KEY = 'restavo_cart_v1';
const ADDRESS_STORAGE_KEY = 'restavo_delivery_addr_v1';

function parseStorefrontRoute(pathname: string, search: string): StorefrontViewRoute {
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search);

  if (cleanPath.startsWith('/product/')) {
    const key = decodeURIComponent(cleanPath.slice('/product/'.length));
    if (key) return { kind: 'product', productKey: key };
  }
  if (cleanPath === '/catalog') {
    return {
      kind: 'catalog',
      categoryId: params.get('category') || undefined,
      onlyDeals: params.get('sort') === 'offers',
    };
  }
  if (cleanPath === '/favorites') return { kind: 'favorites' };
  if (cleanPath === '/aktsii') return { kind: 'promos' };
  if (cleanPath === '/profile' || cleanPath === '/history') return { kind: 'profile' };
  if (cleanPath.startsWith('/page/')) {
    const slug = decodeURIComponent(cleanPath.slice('/page/'.length));
    if (slug) return { kind: 'page', slug };
  }
  return { kind: 'home' };
}

function routeToUrl(route: StorefrontViewRoute): string {
  switch (route.kind) {
    case 'home':
      return '/';
    case 'catalog': {
      const qs = new URLSearchParams();
      if (route.categoryId) qs.set('category', route.categoryId);
      if (route.onlyDeals) qs.set('sort', 'offers');
      const s = qs.toString();
      return s ? `/catalog?${s}` : '/catalog';
    }
    case 'product':
      return `/product/${encodeURIComponent(route.productKey)}`;
    case 'favorites':
      return '/favorites';
    case 'promos':
      return '/aktsii';
    case 'profile':
      return '/profile';
    case 'page':
      return `/page/${encodeURIComponent(route.slug)}`;
  }
}

export function PublicStorefrontPage() {
  const {
    branches,
    categories,
    products,
    modifierGroups,
    promotions,
    pages,
    storefrontConfig,
    storefrontPresets,
    brandSettings,
    bonusProgram,
    isHydratingPublic,
    notifySuccess,
    notifyInfo,
  } = usePlatform();

  const { isInstallable, isInstalled, install } = usePWAInstall();

  // Client-side storefront router
  const [route, setRoute] = useState<StorefrontViewRoute>(() =>
    parseStorefrontRoute(window.location.pathname, window.location.search),
  );

  const navigateStore = useCallback((next: StorefrontViewRoute) => {
    setRoute(next);
    const url = routeToUrl(next);
    if (window.location.pathname + window.location.search !== url) {
      window.history.pushState({}, '', url);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const onPop = () => {
      if (!window.location.pathname.startsWith('/admin')) {
        setRoute(parseStorefrontRoute(window.location.pathname, window.location.search));
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Theme settings controlled by Super Admin
  const themeSettings = useMemo(
    () => getEffectiveThemeSettings(storefrontConfig),
    [storefrontConfig],
  );
  const canToggleTheme = themeSettings.lightEnabled && themeSettings.darkEnabled;

  const [storeDarkPref, setStoreDarkPref] = useState<boolean | null>(() => {
    try {
      const saved = localStorage.getItem('restavo_store_dark_v1');
      if (saved === '1') return true;
      if (saved === '0') return false;
      return null;
    } catch {
      return null;
    }
  });

  const storeDark = useMemo(() => {
    if (themeSettings.lightEnabled && !themeSettings.darkEnabled) return false;
    if (!themeSettings.lightEnabled && themeSettings.darkEnabled) return true;
    if (storeDarkPref !== null) return storeDarkPref;
    return themeSettings.defaultMode === 'dark';
  }, [themeSettings, storeDarkPref]);

  const toggleStoreDark = () => {
    if (!canToggleTheme) return;
    const next = !storeDark;
    setStoreDarkPref(next);
    try {
      localStorage.setItem('restavo_store_dark_v1', next ? '1' : '0');
    } catch {
      // ignore
    }
  };

  const activePreset = useMemo(
    () =>
      storefrontPresets.find((p) => p.id === storefrontConfig.activePresetId) ??
      storefrontPresets[0],
    [storefrontPresets, storefrontConfig.activePresetId],
  );

  const palette = useMemo(
    () => resolveStorefrontPalette(storefrontConfig, activePreset, storeDark),
    [storefrontConfig, activePreset, storeDark],
  );

  const cssVars = useMemo(() => buildStorefrontCssVars(palette), [palette]);

  // Sync --sf-* CSS variables to :root so portaled Mantine dropdowns & modals inherit storefront palette
  useEffect(() => {
    const root = document.documentElement;
    const entries = Object.entries(cssVars);
    for (const [k, v] of entries) {
      root.style.setProperty(k, String(v));
    }
    return () => {
      for (const [k] of entries) {
        root.style.removeProperty(k);
      }
    };
  }, [cssVars]);

  // Fulfillment, automatic delivery routing, and pickup branch selection
  const [fulfillment, setFulfillment] = useState<FulfillmentType>('delivery');
  const [pickupBranchId, setPickupBranchId] = useState<string>('');
  const [autoDeliveryBranchId, setAutoDeliveryBranchId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [catalogSort, setCatalogSort] = useState<'popular' | 'price_asc' | 'price_desc'>('popular');
  const [cartOpen, setCartOpen] = useState(false);
  const [addressModalOpen, setAddressModalOpen] = useState(false);

  // Favorites persisted in localStorage
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(FAVORITES_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  const toggleFavorite = useCallback((productId: string) => {
    setFavoriteIds((prev) => {
      const exists = prev.includes(productId);
      const next = exists ? prev.filter((id) => id !== productId) : [...prev, productId];
      try {
        localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  // Cart state
  const [cart, setCart] = useState<CartLine[]>(() => {
    try {
      const raw = localStorage.getItem(CART_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as CartLine[]) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
    } catch {
      // ignore
    }
  }, [cart]);

  // Persisted guest address + coordinates for automatic polygon routing
  const [guestAddress, setGuestAddress] = useState<string>(() => {
    try {
      const raw = localStorage.getItem(ADDRESS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { address?: string };
        return parsed.address ?? '';
      }
    } catch {
      // ignore
    }
    return '';
  });

  const [guestCoords, setGuestCoords] = useState<{ lat: number | null; lon: number | null }>(() => {
    try {
      const raw = localStorage.getItem(ADDRESS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { lat?: number | null; lon?: number | null };
        return { lat: parsed.lat ?? null, lon: parsed.lon ?? null };
      }
    } catch {
      // ignore
    }
    return { lat: null, lon: null };
  });

  useEffect(() => {
    try {
      localStorage.setItem(
        ADDRESS_STORAGE_KEY,
        JSON.stringify({ address: guestAddress, lat: guestCoords.lat, lon: guestCoords.lon }),
      );
    } catch {
      // ignore
    }
  }, [guestAddress, guestCoords]);

  const handleGuestAddressInputChange = useCallback((nextText: string) => {
    setGuestAddress(nextText);
    setGuestCoords({ lat: null, lon: null });
  }, []);

  const handleSelectAddressSuggestion = useCallback((s: AddressSuggestion) => {
    setGuestAddress(s.value);
    setGuestCoords({ lat: s.lat, lon: s.lon });
  }, []);

  // Checkout state
  const [deliveryTiming, setDeliveryTiming] = useState<'asap' | 'preorder'>('asap');
  const [selectedPreorderSlot, setSelectedPreorderSlot] = useState('');
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [guestComment, setGuestComment] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('online_tbank_sbp');
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [lastReceipt, setLastReceipt] = useState<PlacedOrderReceipt | null>(null);
  const [activePaymentSession, setActivePaymentSession] = useState<PaymentSessionInfo | null>(null);
  const [sandboxSubmitting, setSandboxSubmitting] = useState(false);
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [serverDeliveryCheck, setServerDeliveryCheck] = useState<DeliveryCheckResult | null>(null);
  const [checkingAddress, setCheckingAddress] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Guest Loyalty Session
  const [guestToken, setGuestToken] = useState<string | null>(null);
  const [guestProfile, setGuestProfile] = useState<GuestProfileSnapshot | null>(null);
  const [useBonuses, setUseBonuses] = useState(false);

  // Verified guest reviews
  const [reviews, setReviews] = useState<GuestReview[]>([]);
  const [reviewsAvgRating, setReviewsAvgRating] = useState(4.9);
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [reviewOrderNumber, setReviewOrderNumber] = useState('');
  const [reviewPhoneLast4, setReviewPhoneLast4] = useState('');
  const [reviewAuthorName, setReviewAuthorName] = useState('');
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  // Effective branch: auto-resolved for delivery, user-chosen for pickup
  const defaultBranchId = branches[0]?.id || '';
  const effectiveBranchId =
    fulfillment === 'pickup'
      ? pickupBranchId || defaultBranchId
      : autoDeliveryBranchId || defaultBranchId;

  const activeBranch = useMemo(
    () => branches.find((b) => b.id === effectiveBranchId) ?? branches[0],
    [branches, effectiveBranchId],
  );

  // Funnel tracker
  const trackFunnel = useCallback(
    (eventType: FunnelEventType, productId?: string) => {
      fetch('/api/public/funnel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventType,
          branchId: effectiveBranchId || undefined,
          productId,
        }),
      }).catch(() => {});
    },
    [effectiveBranchId],
  );

  useEffect(() => {
    trackFunnel('visit');
  }, [trackFunnel]);

  useEffect(() => {
    apiRequest<{ reviews: GuestReview[]; avgRating: number; totalCount: number }>('/api/public/reviews')
      .then((res) => {
        setReviews(res.reviews);
        if (res.totalCount > 0) setReviewsAvgRating(res.avgRating);
      })
      .catch(() => {});
  }, []);

  const branchAvailability = useMemo(
    () => (activeBranch ? evaluateBranchAvailability(activeBranch) : null),
    [activeBranch],
  );

  const preorderSlots = useMemo(
    () => (activeBranch ? generatePreorderSlots(activeBranch) : []),
    [activeBranch],
  );

  useEffect(() => {
    if (!branchAvailability) return;
    if (!branchAvailability.canOrderNow && branchAvailability.canPreorder && preorderSlots.length > 0) {
      setDeliveryTiming('preorder');
    }
    if (preorderSlots.length > 0 && !preorderSlots.some((s) => s.value === selectedPreorderSlot)) {
      setSelectedPreorderSlot(preorderSlots[0].value);
    }
  }, [branchAvailability, preorderSlots, selectedPreorderSlot]);

  // Product helpers
  const visibleCategories = useMemo(
    () => [...categories].filter((c) => c.visible).sort((a, b) => a.sortOrder - b.sortOrder),
    [categories],
  );

  const publishedPages = useMemo(
    () => [...pages].filter((p) => p.status === 'published').sort((a, b) => a.sortOrder - b.sortOrder),
    [pages],
  );

  const getProductPrice = useCallback(
    (p: Product) => {
      const ov = p.branchOverrides.find((o) => o.branchId === effectiveBranchId);
      return typeof ov?.localPrice === 'number' ? ov.localPrice : p.price;
    },
    [effectiveBranchId],
  );

  const isProductAvailable = useCallback(
    (p: Product) => {
      if (!p.inStock) return false;
      const ov = p.branchOverrides.find((o) => o.branchId === effectiveBranchId);
      return ov ? ov.inStock : true;
    },
    [effectiveBranchId],
  );

  const getProductModifierGroups = useCallback(
    (p: Product): ModifierGroup[] => {
      const cat = categories.find((c) => c.id === p.categoryId);
      const ids = Array.from(new Set([...(p.modifierGroupIds ?? []), ...(cat?.groupModifierIds ?? [])]));
      return ids
        .map((id) => modifierGroups.find((g) => g.id === id))
        .filter((g): g is ModifierGroup => Boolean(g));
    },
    [categories, modifierGroups],
  );

  const getProductCartQty = useCallback(
    (productId: string) =>
      cart.filter((c) => c.product.id === productId).reduce((sum, c) => sum + c.quantity, 0),
    [cart],
  );

  const handleOpenProduct = useCallback(
    (product: Product) => {
      trackFunnel('view_product', product.id);
      navigateStore({ kind: 'product', productKey: product.slug || product.id });
    },
    [navigateStore, trackFunnel],
  );

  const handleQuickAdd = useCallback(
    (product: Product) => {
      if (!isProductAvailable(product)) return;
      const groups = getProductModifierGroups(product);
      if (groups.some((g) => g.type === 'single_required')) {
        handleOpenProduct(product);
        return;
      }
      const unitPrice = getProductPrice(product);
      const key = `${product.id}::{}`;
      setCart((prev) => {
        const idx = prev.findIndex((c) => c.key === key);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
          return next;
        }
        return [
          ...prev,
          { key, product, quantity: 1, unitPrice, selections: {}, modifierLabels: [] },
        ];
      });
      trackFunnel('add_to_cart', product.id);
    },
    [getProductModifierGroups, getProductPrice, handleOpenProduct, isProductAvailable, trackFunnel],
  );

  const handleQuickDecrement = useCallback((product: Product) => {
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.product.id === product.id);
      if (idx < 0) return prev;
      const next = [...prev];
      if (next[idx].quantity <= 1) {
        next.splice(idx, 1);
      } else {
        next[idx] = { ...next[idx], quantity: next[idx].quantity - 1 };
      }
      return next;
    });
  }, []);

  const handleAddConfiguredToCart = useCallback(
    (input: {
      product: Product;
      quantity: number;
      unitPrice: number;
      selections: SelectedModifiersMap;
      modifierLabels: string[];
    }) => {
      const key = `${input.product.id}::${JSON.stringify(input.selections)}`;
      setCart((prev) => {
        const idx = prev.findIndex((c) => c.key === key);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = { ...next[idx], quantity: next[idx].quantity + input.quantity };
          return next;
        }
        return [
          ...prev,
          {
            key,
            product: input.product,
            quantity: input.quantity,
            unitPrice: input.unitPrice,
            selections: input.selections,
            modifierLabels: input.modifierLabels,
          },
        ];
      });
      trackFunnel('add_to_cart', input.product.id);
      notifySuccess('Добавлено в корзину', `${input.product.name} × ${input.quantity}`);
    },
    [notifySuccess, trackFunnel],
  );

  const handleUpdateCartQty = (lineKey: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((line) =>
          line.key === lineKey ? { ...line, quantity: line.quantity + delta } : line,
        )
        .filter((line) => line.quantity > 0),
    );
  };

  const handleRemoveCartLine = (lineKey: string) => {
    setCart((prev) => prev.filter((line) => line.key !== lineKey));
  };

  // Cart subtotal & automatic delivery branch resolution
  const subtotal = useMemo(
    () => cart.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0),
    [cart],
  );

  const cartCount = useMemo(() => cart.reduce((sum, item) => sum + item.quantity, 0), [cart]);

  const localDeliveryCheck = useMemo(
    () =>
      resolveDeliveryAutoBranch(
        branches,
        guestAddress,
        { lat: guestCoords.lat, lon: guestCoords.lon },
        subtotal,
      ),
    [branches, guestAddress, guestCoords.lat, guestCoords.lon, subtotal],
  );

  useEffect(() => {
    setServerDeliveryCheck(null);
    if (
      fulfillment !== 'delivery' ||
      (guestAddress.trim().length < 3 && guestCoords.lat === null) ||
      branches.length === 0
    ) {
      setCheckingAddress(false);
      return;
    }
    let cancelled = false;
    setCheckingAddress(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiRequest<DeliveryCheckResult>('/api/public/delivery/check', {
          method: 'POST',
          body: JSON.stringify({
            address: guestAddress,
            lat: guestCoords.lat ?? undefined,
            lon: guestCoords.lon ?? undefined,
            subtotal,
            autoSelectBranch: true,
          }),
        });
        if (!cancelled) {
          setServerDeliveryCheck(res);
          if (res.resolvedBranchId && !res.outOfZone) {
            setAutoDeliveryBranchId(res.resolvedBranchId);
          }
        }
      } catch {
        // graceful local fallback
      } finally {
        if (!cancelled) setCheckingAddress(false);
      }
    }, 240);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [fulfillment, guestAddress, guestCoords.lat, guestCoords.lon, subtotal, branches.length]);

  const deliveryCheck = serverDeliveryCheck ?? localDeliveryCheck;

  // Keep autoDeliveryBranchId in sync with local check when server hasn't overridden
  useEffect(() => {
    if (fulfillment === 'delivery' && deliveryCheck.resolvedBranchId && !deliveryCheck.outOfZone) {
      setAutoDeliveryBranchId(deliveryCheck.resolvedBranchId);
    }
  }, [fulfillment, deliveryCheck.resolvedBranchId, deliveryCheck.outOfZone]);

  // Detect cart stop-list / price mismatch when auto-resolved branch changes
  const cartConflict = useMemo<CartBranchConflict | null>(() => {
    if (cart.length === 0 || !effectiveBranchId) return null;
    const unavailableKeys: string[] = [];
    const unavailableNames: string[] = [];
    let priceChangesCount = 0;

    for (const line of cart) {
      const freshProd = products.find((p) => p.id === line.product.id) ?? line.product;
      if (!isProductAvailable(freshProd)) {
        unavailableKeys.push(line.key);
        unavailableNames.push(freshProd.name);
      } else if (Object.keys(line.selections).length === 0) {
        const freshPrice = getProductPrice(freshProd);
        if (freshPrice !== line.unitPrice) {
          priceChangesCount += 1;
        }
      }
    }

    if (unavailableKeys.length === 0 && priceChangesCount === 0) return null;
    return { unavailableKeys, unavailableNames, priceChangesCount };
  }, [cart, effectiveBranchId, products, isProductAvailable, getProductPrice]);

  const handleResolveCartConflicts = useCallback(() => {
    if (!cartConflict) return;
    setCart((prev) =>
      prev
        .filter((line) => !cartConflict.unavailableKeys.includes(line.key))
        .map((line) => {
          const freshProd = products.find((p) => p.id === line.product.id) ?? line.product;
          if (Object.keys(line.selections).length === 0) {
            return { ...line, product: freshProd, unitPrice: getProductPrice(freshProd) };
          }
          return line;
        }),
    );
    notifyInfo('Корзина обновлена под выбранную кухню');
  }, [cartConflict, products, getProductPrice, notifyInfo]);

  const baseDeliveryFee = fulfillment === 'pickup' || subtotal === 0 ? 0 : deliveryCheck.deliveryFee;

  const promoEval = useMemo(
    () =>
      evaluatePromotions(promotions, {
        items: cart.map((c) => ({
          productId: c.product.id,
          categoryId: c.product.categoryId,
          unitPrice: c.unitPrice,
          quantity: c.quantity,
        })),
        fulfillment,
        branchId: effectiveBranchId,
        promoCode: promoCode.trim() || undefined,
        customerSegment: guestProfile?.customer.segment ?? 'new',
        baseDeliveryFee,
        maxDiscountCapPercent: brandSettings.maxDiscountCapPercent,
      }),
    [
      promotions,
      cart,
      fulfillment,
      effectiveBranchId,
      promoCode,
      guestProfile?.customer.segment,
      baseDeliveryFee,
      brandSettings.maxDiscountCapPercent,
    ],
  );

  const deliveryFee = promoEval.deliveryFee;
  const foodAfterDiscount = Math.max(0, promoEval.subtotal - promoEval.discountAmount);
  const maxRedeemableBonus = useMemo(() => {
    if (!bonusProgram.enabled || !guestProfile || foodAfterDiscount <= 0) return 0;
    const cap = Math.floor((foodAfterDiscount * bonusProgram.maxPayPercent) / 100);
    return Math.max(0, Math.min(guestProfile.customer.bonusBalance, cap));
  }, [bonusProgram.enabled, bonusProgram.maxPayPercent, guestProfile, foodAfterDiscount]);

  const appliedBonusSpend = useBonuses ? maxRedeemableBonus : 0;
  const total = Math.max(0, foodAfterDiscount - appliedBonusSpend + deliveryFee);

  const checkoutBlockReason = useMemo(() => {
    if (cartConflict && cartConflict.unavailableKeys.length > 0) {
      return 'Уберите из корзины недоступные позиции для вашей зоны доставки';
    }
    if (!branchAvailability) return null;
    if (branchAvailability.state === 'paused') return branchAvailability.hint || branchAvailability.label;
    if (!branchAvailability.canOrderNow) {
      if (!branchAvailability.canPreorder) return branchAvailability.hint || branchAvailability.label;
      if (deliveryTiming !== 'preorder' || !selectedPreorderSlot) {
        return 'Кухня сейчас закрыта — выберите время предзаказа';
      }
    }
    if (deliveryTiming === 'preorder' && !selectedPreorderSlot) {
      return 'Выберите слот времени для предзаказа';
    }
    if (fulfillment === 'delivery') {
      if (guestAddress.trim().length < 3) return 'Укажите адрес доставки';
      if (deliveryCheck.outOfZone) return deliveryCheck.message;
      if (deliveryCheck.belowMinOrder) {
        return `Минимальный заказ для этой зоны — ${formatRub(deliveryCheck.minOrderAmount)}`;
      }
    }
    return null;
  }, [cartConflict, branchAvailability, deliveryTiming, selectedPreorderSlot, fulfillment, guestAddress, deliveryCheck]);

  // Guest profile handlers
  const refreshGuestProfile = useCallback(
    async (tokenOverride?: string | null) => {
      const activeToken = tokenOverride ?? guestToken;
      if (!activeToken) return;
      try {
        const res = await apiRequest<{ profile: GuestProfileSnapshot }>('/api/public/guest/me', {
          headers: { Authorization: `Bearer ${activeToken}` },
        });
        setGuestProfile(res.profile);
      } catch {
        // ignore
      }
    },
    [guestToken],
  );

  const handleGuestSignedIn = (
    token: string,
    profile: GuestProfileSnapshot,
    welcomeGranted: number,
  ) => {
    setGuestToken(token);
    setGuestProfile(profile);
    if (profile.customer.name && profile.customer.name !== 'Гость') setGuestName(profile.customer.name);
    setGuestPhone(profile.customer.phone);
    if (profile.customer.savedAddresses[0] && !guestAddress) {
      setGuestAddress(profile.customer.savedAddresses[0]);
    }
    notifySuccess(
      `Добро пожаловать, ${profile.customer.name}!`,
      welcomeGranted > 0
        ? `Начислено +${welcomeGranted} приветственных бонусов`
        : `Баланс: ${profile.customer.bonusBalance} Б`,
    );
  };

  const handleGuestSignOut = () => {
    setGuestToken(null);
    setGuestProfile(null);
    setUseBonuses(false);
    notifyInfo('Вы вышли из профиля');
  };

  const handleRepeatOrder = (ord: GuestOrderSummary) => {
    let added = 0;
    setCart((prev) => {
      const next = [...prev];
      for (const item of ord.items) {
        const prod = products.find((p) => p.id === item.productId && isProductAvailable(p));
        if (!prod) continue;
        const key = `${prod.id}::{}`;
        const idx = next.findIndex((c) => c.key === key);
        if (idx >= 0) {
          next[idx] = { ...next[idx], quantity: next[idx].quantity + item.quantity };
        } else {
          next.push({
            key,
            product: prod,
            quantity: item.quantity,
            unitPrice: getProductPrice(prod),
            selections: {},
            modifierLabels: [],
          });
        }
        added += item.quantity;
      }
      return next;
    });
    if (added > 0) notifySuccess(`Заказ ${ord.orderNumber} добавлен в корзину`);
    else notifyInfo('Позиции из этого заказа сейчас недоступны');
  };

  // Order submission & sandbox payment
  const submitPublicOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cart.length === 0 || checkoutBlockReason) return;
    setCheckoutError(null);
    setSubmitting(true);
    trackFunnel('checkout_start');

    try {
      const res = await apiRequest<{
        order: PlacedOrderReceipt;
        paymentSession: PaymentSessionInfo | null;
      }>('/api/public/orders', {
        method: 'POST',
        headers: guestToken ? { Authorization: `Bearer ${guestToken}` } : undefined,
        body: JSON.stringify({
          branchId: fulfillment === 'pickup' ? effectiveBranchId : effectiveBranchId || undefined,
          customerName: guestName,
          customerPhone: guestPhone,
          fulfillment,
          address: fulfillment === 'delivery' ? guestAddress : undefined,
          lat: fulfillment === 'delivery' ? guestCoords.lat ?? undefined : undefined,
          lon: fulfillment === 'delivery' ? guestCoords.lon ?? undefined : undefined,
          comment: guestComment || undefined,
          promoCode: promoCode.trim() || undefined,
          paymentMethod,
          bonusToSpend: appliedBonusSpend,
          preorderSlot:
            deliveryTiming === 'preorder' && selectedPreorderSlot ? selectedPreorderSlot : undefined,
          items: cart.map((c) => ({
            productId: c.product.id,
            quantity: c.quantity,
            selections: c.selections,
          })),
        }),
      });
      setLastReceipt(res.order);
      setCart([]);
      setGuestComment('');
      setUseBonuses(false);
      if (guestToken) refreshGuestProfile(guestToken);
      if (res.paymentSession) {
        setActivePaymentSession(res.paymentSession);
      } else {
        notifySuccess(`Заказ ${res.order.orderNumber} принят`, 'Передан на ближайшую кухню');
      }
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Не удалось оформить заказ');
    } finally {
      setSubmitting(false);
    }
  };

  const confirmSandboxPayment = async (action: 'succeed' | 'fail') => {
    if (!activePaymentSession?.sandboxToken) return;
    setSandboxSubmitting(true);
    try {
      const res = await apiRequest<{ ok: boolean; orderStatus: OrderStatus }>(
        `/api/public/payments/${encodeURIComponent(activePaymentSession.id)}/sandbox-confirm`,
        {
          method: 'POST',
          body: JSON.stringify({ sandboxToken: activePaymentSession.sandboxToken, action }),
        },
      );
      setLastReceipt((prev) =>
        prev
          ? { ...prev, status: res.orderStatus, paymentStatus: action === 'succeed' ? 'paid' : 'pending' }
          : null,
      );
      setActivePaymentSession(null);
      if (guestToken) refreshGuestProfile(guestToken);
      if (action === 'succeed') {
        notifySuccess(`Заказ ${activePaymentSession.orderNumber} оплачен`, 'Кухня уже приступила к приготовлению');
      } else {
        notifyInfo('Оплата отменена');
      }
    } catch (err) {
      notifyInfo('Ошибка оплаты', err instanceof Error ? err.message : '');
    } finally {
      setSandboxSubmitting(false);
    }
  };

  const refreshOrderStatus = async () => {
    if (!lastReceipt) return;
    setTrackingLoading(true);
    try {
      const last4 = guestPhone.replace(/\D/g, '').slice(-4);
      const res = await apiRequest<{ status: OrderStatus; paymentStatus: PaymentStatus }>(
        `/api/public/orders/${encodeURIComponent(lastReceipt.orderNumber)}?phoneLast4=${encodeURIComponent(last4)}`,
      );
      setLastReceipt((prev) => (prev ? { ...prev, status: res.status, paymentStatus: res.paymentStatus } : null));
      notifyInfo('Статус заказа обновлён');
    } catch (err) {
      notifyInfo('Не удалось обновить статус', err instanceof Error ? err.message : '');
    } finally {
      setTrackingLoading(false);
    }
  };

  const openReviewModal = (orderNum?: string) => {
    setReviewError(null);
    if (orderNum) setReviewOrderNumber(orderNum);
    else if (lastReceipt?.orderNumber) setReviewOrderNumber(lastReceipt.orderNumber);
    if (guestName && !reviewAuthorName) setReviewAuthorName(guestName);
    const last4 = guestPhone.replace(/\D/g, '').slice(-4);
    if (last4.length === 4 && !reviewPhoneLast4) setReviewPhoneLast4(last4);
    setReviewModalOpen(true);
  };

  const submitGuestReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setReviewError(null);
    setReviewSubmitting(true);
    try {
      const res = await apiRequest<{ review: GuestReview }>('/api/public/reviews', {
        method: 'POST',
        headers: guestToken ? { Authorization: `Bearer ${guestToken}` } : undefined,
        body: JSON.stringify({
          orderNumber: reviewOrderNumber.trim(),
          phoneLast4: reviewPhoneLast4.trim(),
          authorName: reviewAuthorName.trim() || undefined,
          rating: reviewRating,
          comment: reviewComment.trim(),
        }),
      });
      setReviews((prev) => [res.review, ...prev]);
      setReviewComment('');
      setReviewRating(5);
      setReviewModalOpen(false);
      notifySuccess('Спасибо за отзыв!', 'Опубликован на витрине');
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Не удалось отправить отзыв');
    } finally {
      setReviewSubmitting(false);
    }
  };

  // Upsells for cart drawer
  const upsellProducts = useMemo(() => {
    const inCartIds = new Set(cart.map((c) => c.product.id));
    const preferredIds = new Set<string>();
    for (const c of cart) {
      for (const upId of c.product.upsellProductIds ?? []) {
        if (!inCartIds.has(upId)) preferredIds.add(upId);
      }
    }
    const direct = products.filter((p) => preferredIds.has(p.id) && isProductAvailable(p));
    if (direct.length >= 4) return direct;
    const extras = products.filter(
      (p) => !inCartIds.has(p.id) && !preferredIds.has(p.id) && isProductAvailable(p) && p.price <= 490,
    );
    return [...direct, ...extras].slice(0, 4);
  }, [cart, products, isProductAvailable]);

  // Derived data for Home / Catalog / Favorites / Promos / Product page
  const activeBanner = storefrontConfig.banners.find((b) => b.active) ?? storefrontConfig.banners[0];
  const productCardVariant = storefrontConfig.productCardVariant ?? 'editorial_classic';
  const categoryCardVariant = storefrontConfig.categoryCardVariant ?? 'photo_overlay';
  const promosPageConfig = storefrontConfig.promosPageConfig ?? {
    variant: 'promo_grid_2col' as const,
    title: 'Акции и промокоды',
    subtitle: 'Применяйте выгодные предложения в один клик — скидка автоматически пересчитается в корзине.',
    showAutoDiscounts: true,
    showPromoCodes: true,
    showGiftBlocks: true,
    oneClickApply: true,
  };

  const specialOfferProducts = useMemo(() => {
    const discounted = products.filter(
      (p) => (p.oldPrice && p.oldPrice > getProductPrice(p)) || p.badges.includes('hit'),
    );
    return discounted.length > 0 ? discounted : products.slice(0, 8);
  }, [products, getProductPrice]);

  const catalogProducts = useMemo(() => {
    let list = products;
    if (route.kind === 'catalog' && route.categoryId) {
      list = list.filter((p) => p.categoryId === route.categoryId);
    }
    if (route.kind === 'catalog' && route.onlyDeals) {
      list = list.filter((p) => p.oldPrice && p.oldPrice > getProductPrice(p));
    }
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.shortDescription.toLowerCase().includes(q) ||
          p.ingredients.toLowerCase().includes(q),
      );
    }
    if (catalogSort === 'price_asc') return [...list].sort((a, b) => getProductPrice(a) - getProductPrice(b));
    if (catalogSort === 'price_desc') return [...list].sort((a, b) => getProductPrice(b) - getProductPrice(a));
    return list;
  }, [products, route, searchQuery, catalogSort, getProductPrice]);

  const currentProduct = useMemo(() => {
    if (route.kind !== 'product') return null;
    return (
      products.find((p) => p.slug === route.productKey || p.id === route.productKey) ?? null
    );
  }, [route, products]);

  const currentProductRelated = useMemo(() => {
    if (!currentProduct) return [];
    const upsells = (currentProduct.upsellProductIds ?? [])
      .map((id) => products.find((p) => p.id === id))
      .filter((p): p is Product => Boolean(p && p.id !== currentProduct.id));
    const sameCat = products.filter(
      (p) =>
        p.categoryId === currentProduct.categoryId &&
        p.id !== currentProduct.id &&
        !upsells.some((u) => u.id === p.id),
    );
    return [...sameCat, ...upsells].slice(0, 4);
  }, [currentProduct, products]);

  const favoriteProducts = useMemo(
    () => products.filter((p) => favoriteIds.includes(p.id)),
    [products, favoriteIds],
  );

  const visiblePromotions = useMemo(() => {
    return promotions.filter((rule) => {
      if (!rule.active) return false;
      if (rule.mechanic === 'gift_from_amount') return promosPageConfig.showGiftBlocks;
      if (rule.code) return promosPageConfig.showPromoCodes;
      return promosPageConfig.showAutoDiscounts;
    });
  }, [promotions, promosPageConfig]);

  const brandTitle = storefrontConfig.brandName || brandSettings.brandName || 'Kuro & Rice';
  const brandSubtitle = storefrontConfig.brandTagline || 'Свежие роллы и боулы с доставкой';

  const statusText = useMemo(() => {
    if (!branchAvailability) return storefrontConfig.announcementText || 'Принимаем заказы ежедневно';
    if (branchAvailability.canOrderNow) {
      return `Открыто до ${branchAvailability.closeTime} · готовим ~${activeBranch?.prepMinutes ?? 25} мин`;
    }
    if (branchAvailability.canPreorder) {
      return 'Сейчас принимаем предзаказы на удобное время';
    }
    return branchAvailability.label;
  }, [branchAvailability, activeBranch?.prepMinutes, storefrontConfig.announcementText]);

  const applyPromoAndNotify = (code: string) => {
    setPromoCode(code);
    setCopiedCode(code);
    navigator.clipboard?.writeText(code).catch(() => {});
    notifySuccess(`Промокод ${code} применён`, 'Скидка автоматически учтена в корзине');
    if (cart.length > 0) {
      setCartOpen(true);
    }
    window.setTimeout(() => setCopiedCode(null), 2200);
  };

  const renderProductGrid = (items: Product[]) => (
    <div
      className={
        productCardVariant === 'compact_delivery'
          ? 'grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4'
          : 'grid grid-cols-2 gap-3.5 sm:gap-5 md:grid-cols-3 lg:grid-cols-4'
      }
    >
      {items.map((product) => {
        const groups = getProductModifierGroups(product);
        const hasRequired = groups.some((g) => g.type === 'single_required');
        return (
          <ProductCard
            key={product.id}
            product={product}
            price={getProductPrice(product)}
            inStock={isProductAvailable(product)}
            hasRequiredModifiers={hasRequired}
            hasAnyModifiers={groups.length > 0}
            cartQuantity={getProductCartQty(product.id)}
            isFavorite={favoriteIds.includes(product.id)}
            palette={palette}
            variant={productCardVariant}
            onOpenProduct={handleOpenProduct}
            onToggleFavorite={toggleFavorite}
            onQuickAdd={handleQuickAdd}
            onQuickDecrement={handleQuickDecrement}
          />
        );
      })}
    </div>
  );

  const activeNavStyle = storefrontConfig.activeNavStyle ?? 'underline_glow';
  const showDesktopFooter = storefrontConfig.showDesktopFooter !== false;

  const renderCategorySection = () => {
    const cardRadius = Math.min(22, Math.max(12, palette.radiusPx));

    if (categoryCardVariant === 'square_tile') {
      return (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
          {visibleCategories.map((cat) => {
            const catProducts = products.filter((p) => p.categoryId === cat.id);
            const cover = cat.coverImage || catProducts.find((p) => p.image)?.image;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => navigateStore({ kind: 'catalog', categoryId: cat.id })}
                className="group relative flex aspect-square flex-col overflow-hidden text-left transition-all hover:-translate-y-0.5 active:scale-[0.98]"
                style={{
                  backgroundColor: palette.surface,
                  border: `1px solid ${palette.border}`,
                  borderRadius: `${cardRadius}px`,
                }}
              >
                {cover ? (
                  <img
                    src={cover}
                    alt={cat.name}
                    loading="lazy"
                    className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                ) : (
                  <div
                    className="absolute inset-0 flex items-center justify-center text-3xl font-extrabold"
                    style={{ backgroundColor: palette.surfaceMuted, color: palette.accent }}
                  >
                    {cat.name.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div
                  className="absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(180deg, rgba(12,10,9,0.04) 38%, rgba(12,10,9,0.78) 100%)',
                  }}
                />
                <div className="relative z-10 mt-auto flex items-end justify-between gap-2 p-3 sm:p-4">
                  <div className="min-w-0">
                    <div className="line-clamp-2 text-[14px] font-bold leading-tight text-white sm:text-[16px]">
                      {cat.name}
                    </div>
                    <div className="mt-0.5 text-[10.5px] font-medium text-white/80 sm:text-[11.5px]">
                      {catProducts.length} блюд
                    </div>
                  </div>
                  <span
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full backdrop-blur-md transition-transform group-hover:translate-x-0.5"
                    style={{ backgroundColor: 'rgba(255,255,255,0.2)', color: '#FFFFFF' }}
                  >
                    <AltArrowRightIcon size={14} />
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      );
    }

    if (categoryCardVariant === 'compact_chip') {
      return (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 lg:grid-cols-4">
          {visibleCategories.map((cat) => {
            const catProducts = products.filter((p) => p.categoryId === cat.id);
            const cover = cat.coverImage || catProducts.find((p) => p.image)?.image;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => navigateStore({ kind: 'catalog', categoryId: cat.id })}
                className="group flex items-center gap-2.5 p-2 text-left transition-all hover:-translate-y-0.5 active:scale-[0.99] sm:gap-3 sm:p-2.5"
                style={{
                  backgroundColor: palette.surface,
                  border: `1px solid ${palette.border}`,
                  borderRadius: `${Math.max(12, cardRadius - 4)}px`,
                }}
              >
                {cover ? (
                  <img
                    src={cover}
                    alt={cat.name}
                    loading="lazy"
                    className="h-11 w-11 shrink-0 rounded-xl object-cover sm:h-12 sm:w-12"
                  />
                ) : (
                  <div
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-xs font-bold sm:h-12 sm:w-12 sm:text-sm"
                    style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                  >
                    {cat.name.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12.5px] font-bold sm:text-[13.5px]" style={{ color: palette.heading }}>
                    {cat.name}
                  </div>
                  <div className="text-[10.5px] sm:text-[11px]" style={{ color: palette.muted }}>
                    {catProducts.length} блюд
                  </div>
                </div>
                <AltArrowRightIcon
                  size={15}
                  className="shrink-0 opacity-45 transition-transform group-hover:translate-x-0.5"
                  style={{ color: palette.muted }}
                />
              </button>
            );
          })}
        </div>
      );
    }

    if (categoryCardVariant === 'clean_caption') {
      return (
        <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4">
          {visibleCategories.map((cat) => {
            const catProducts = products.filter((p) => p.categoryId === cat.id);
            const cover = cat.coverImage || catProducts.find((p) => p.image)?.image;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => navigateStore({ kind: 'catalog', categoryId: cat.id })}
                className="group flex flex-col overflow-hidden text-left transition-all hover:-translate-y-0.5 active:scale-[0.98]"
                style={{
                  backgroundColor: palette.surface,
                  border: `1px solid ${palette.border}`,
                  borderRadius: `${cardRadius}px`,
                }}
              >
                <div className="aspect-[16/10] w-full overflow-hidden" style={{ backgroundColor: palette.surfaceMuted }}>
                  {cover && (
                    <img
                      src={cover}
                      alt={cat.name}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 px-3 py-2.5 sm:px-3.5 sm:py-3">
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-bold sm:text-[14.5px]" style={{ color: palette.heading }}>
                      {cat.name}
                    </div>
                    <div className="text-[10.5px] sm:text-[11.5px]" style={{ color: palette.muted }}>
                      {catProducts.length} блюд
                    </div>
                  </div>
                  <span
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full sm:h-7 sm:w-7"
                    style={{ backgroundColor: palette.surfaceMuted, color: palette.accent }}
                  >
                    <AltArrowRightIcon size={13} />
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      );
    }

    // Default: photo_overlay
    return (
      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4">
        {visibleCategories.map((cat) => {
          const catProducts = products.filter((p) => p.categoryId === cat.id);
          const cover = cat.coverImage || catProducts.find((p) => p.image)?.image;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => navigateStore({ kind: 'catalog', categoryId: cat.id })}
              className="group relative aspect-[4/3] overflow-hidden text-left transition-transform hover:-translate-y-0.5 active:scale-[0.98]"
              style={{
                backgroundColor: palette.surfaceMuted,
                border: `1px solid ${palette.border}`,
                borderRadius: `${cardRadius}px`,
              }}
            >
              {cover && (
                <img
                  src={cover}
                  alt={cat.name}
                  loading="lazy"
                  className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                />
              )}
              <div
                className="absolute inset-0"
                style={{
                  background:
                    'linear-gradient(180deg, rgba(15,12,10,0.08) 25%, rgba(15,12,10,0.82) 100%)',
                }}
              />
              <div className="relative z-10 flex h-full flex-col justify-end p-3 sm:p-4">
                <div className="text-[14px] font-bold leading-snug text-white sm:text-[16.5px]">
                  {cat.name}
                </div>
                <div className="mt-0.5 text-[10.5px] text-white/75 sm:text-[11.5px]">
                  {catProducts.length} блюд
                </div>
              </div>
            </button>
          );
        })}
      </div>
    );
  };

  const renderPromotionsGrid = () => {
    const cardRadius = Math.min(24, Math.max(14, palette.radiusPx));

    if (visiblePromotions.length === 0) {
      return (
        <div
          className="p-10 text-center text-sm"
          style={{
            backgroundColor: palette.surface,
            border: `1px solid ${palette.border}`,
            borderRadius: `${cardRadius}px`,
            color: palette.muted,
          }}
        >
          Актуальные акции скоро появятся.
        </div>
      );
    }

    if (promosPageConfig.variant === 'editorial_banners') {
      return (
        <div className="space-y-4">
          {visiblePromotions.map((rule, idx) => (
            <div
              key={rule.id}
              className="relative flex flex-col justify-between gap-5 overflow-hidden p-6 sm:flex-row sm:items-center sm:p-7"
              style={{
                background:
                  idx % 2 === 0
                    ? `linear-gradient(125deg, ${palette.surface} 0%, ${palette.accentSoft} 100%)`
                    : palette.surface,
                border: `1px solid ${palette.border}`,
                borderRadius: `${cardRadius}px`,
              }}
            >
              <div className="max-w-[600px] space-y-2">
                <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider" style={{ color: palette.accent }}>
                  {rule.mechanic === 'gift_from_amount' ? <GiftIcon size={16} /> : <TicketSaleIcon size={16} />}
                  <span>
                    {rule.code ? `Промокод ${rule.code}` : rule.mechanic === 'gift_from_amount' ? 'Подарок к заказу' : 'Автоматическая выгода'}
                  </span>
                </div>
                <h2
                  className="text-xl font-bold leading-snug sm:text-2xl"
                  style={{ color: palette.heading, fontFamily: palette.headingFont }}
                >
                  {rule.title}
                </h2>
                <p className="text-xs leading-relaxed sm:text-sm" style={{ color: palette.muted }}>
                  {describePromotionRule(rule)}
                </p>
              </div>
              <div className="shrink-0">
                {rule.code ? (
                  <button
                    type="button"
                    onClick={() => applyPromoAndNotify(rule.code!)}
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-full px-6 text-xs font-bold transition-transform active:scale-[0.98]"
                    style={{ backgroundColor: palette.accent, color: palette.accentText }}
                  >
                    {copiedCode === rule.code ? <CheckCircleIcon size={16} /> : <CopyIcon size={16} />}
                    <span>{copiedCode === rule.code ? 'Применено в корзину' : `Применить ${rule.code}`}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => navigateStore({ kind: 'catalog' })}
                    className="inline-flex h-11 items-center justify-center gap-1.5 rounded-full px-6 text-xs font-bold"
                    style={{ backgroundColor: palette.surfaceMuted, color: palette.heading, border: `1px solid ${palette.border}` }}
                  >
                    <span>Перейти в меню</span>
                    <AltArrowRightIcon size={15} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      );
    }

    if (promosPageConfig.variant === 'ticket_coupons') {
      return (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {visiblePromotions.map((rule) => (
            <div
              key={rule.id}
              className="flex flex-col overflow-hidden sm:flex-row"
              style={{
                backgroundColor: palette.surface,
                border: `1px solid ${palette.border}`,
                borderRadius: `${cardRadius}px`,
              }}
            >
              <div
                className="flex flex-col justify-center gap-1.5 p-5 sm:w-[148px] sm:shrink-0 sm:border-r sm:border-dashed"
                style={{
                  backgroundColor: palette.accentSoft,
                  borderColor: palette.accent,
                }}
              >
                <span style={{ color: palette.accent }}>
                  {rule.mechanic === 'gift_from_amount' ? <GiftIcon size={24} /> : <TicketSaleIcon size={24} />}
                </span>
                <div className="font-mono-tabular text-sm font-extrabold" style={{ color: palette.accent }}>
                  {rule.code || (rule.mechanic === 'percent_discount' || rule.mechanic === 'pickup_discount' || rule.mechanic === 'first_order' ? `−${rule.value}%` : rule.mechanic === 'fixed_discount' ? `−${rule.value}₽` : 'АКЦИЯ')}
                </div>
                <div className="text-[10.5px] font-semibold uppercase tracking-wider" style={{ color: palette.muted }}>
                  {rule.code ? 'Купон' : 'Авто'}
                </div>
              </div>
              <div className="flex flex-1 flex-col justify-between gap-3 p-5">
                <div>
                  <h2 className="text-base font-bold leading-snug" style={{ color: palette.heading }}>
                    {rule.title}
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed" style={{ color: palette.muted }}>
                    {describePromotionRule(rule)}
                  </p>
                </div>
                {rule.code ? (
                  <button
                    type="button"
                    onClick={() => applyPromoAndNotify(rule.code!)}
                    className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full text-xs font-bold"
                    style={{ backgroundColor: palette.accent, color: palette.accentText }}
                  >
                    {copiedCode === rule.code ? <CheckCircleIcon size={15} /> : <CopyIcon size={15} />}
                    <span>{copiedCode === rule.code ? 'Код в корзине' : 'Применить в корзину'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => navigateStore({ kind: 'catalog' })}
                    className="inline-flex h-10 w-full items-center justify-center rounded-full text-xs font-semibold"
                    style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
                  >
                    Выбрать блюда
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      );
    }

    // Default: promo_grid_2col
    return (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {visiblePromotions.map((rule) => (
          <div
            key={rule.id}
            className="flex flex-col justify-between p-5 sm:p-6"
            style={{
              backgroundColor: palette.surface,
              border: `1px solid ${palette.border}`,
              borderRadius: `${cardRadius}px`,
            }}
          >
            <div>
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold"
                style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
              >
                {rule.mechanic === 'gift_from_amount' ? <GiftIcon size={14} /> : <StarShineIcon size={14} />}
                {rule.code ? `Промокод ${rule.code}` : 'Автоматическая скидка'}
              </span>
              <h2 className="mt-3 text-lg font-bold leading-snug" style={{ color: palette.heading }}>
                {rule.title}
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed" style={{ color: palette.muted }}>
                {describePromotionRule(rule)}
              </p>
            </div>

            <div className="mt-5">
              {rule.code ? (
                <button
                  type="button"
                  onClick={() => applyPromoAndNotify(rule.code!)}
                  className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full text-xs font-semibold transition-opacity hover:opacity-90"
                  style={{ backgroundColor: palette.accent, color: palette.accentText }}
                >
                  {copiedCode === rule.code ? <CheckCircleIcon size={16} /> : <CopyIcon size={15} />}
                  <span>{copiedCode === rule.code ? 'Код применён к корзине' : `Применить ${rule.code}`}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => navigateStore({ kind: 'catalog' })}
                  className="inline-flex h-10 w-full items-center justify-center rounded-full text-xs font-semibold"
                  style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
                >
                  Перейти в меню
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    );
  };

  const desktopNavItems: {
    key: string;
    label: string;
    active: boolean;
    icon: React.ReactNode;
    onClick: () => void;
  }[] = [
    {
      key: 'catalog',
      label: 'Меню',
      active: route.kind === 'catalog' || route.kind === 'product',
      icon: <ForkKnifeIcon size={16} />,
      onClick: () => navigateStore({ kind: 'catalog' }),
    },
    {
      key: 'promos',
      label: 'Акции',
      active: route.kind === 'promos',
      icon: <TicketSaleIcon size={16} />,
      onClick: () => navigateStore({ kind: 'promos' }),
    },
    {
      key: 'favorites',
      label: 'Избранное',
      active: route.kind === 'favorites',
      icon: <HeartIcon size={16} />,
      onClick: () => navigateStore({ kind: 'favorites' }),
    },
    {
      key: 'profile',
      label: guestProfile ? guestProfile.customer.name.split(' ')[0] || 'Профиль' : 'Профиль',
      active: route.kind === 'profile',
      icon: <UserCircleIcon size={16} />,
      onClick: () => navigateStore({ kind: 'profile' }),
    },
  ];

  const desktopNavContainer = getDesktopNavContainerStyle(activeNavStyle, palette);

  return (
    <IconScope area="storefront">
    <MantineProvider forceColorScheme={palette.isDark ? 'dark' : 'light'}>
      <div
        className="flex min-h-screen flex-col pb-[70px] lg:pb-0"
        style={{
          ...cssVars,
          backgroundColor: palette.bg,
          color: palette.text,
          fontFamily: palette.bodyFont,
        }}
      >
        {/* 1. CLEAN TOP STATUS BAR (NO branch selector — delivery branch is resolved automatically by address) */}
        <div
          className="w-full text-[11px] font-medium sm:text-[12px]"
          style={{ backgroundColor: palette.statusBarBg, color: palette.statusBarText }}
        >
          <div className="mx-auto flex h-8 max-w-[1280px] items-center justify-between gap-2 px-3.5 sm:h-9 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
              <DeliveryIcon size={14} className="shrink-0 opacity-95" />
              <span className="truncate">{statusText}</span>
            </div>

            <div className="hidden shrink-0 items-center gap-5 md:flex">
              {activeBranch && (
                <span className="inline-flex items-center gap-1.5 opacity-95">
                  <ClockCircleIcon size={14} />
                  <span>
                    Сегодня: {activeBranch.openTime || '10:00'}–{activeBranch.closeTime || '23:00'}
                  </span>
                </span>
              )}
              {brandSettings.supportPhone && (
                <a
                  href={`tel:${brandSettings.supportPhone.replace(/[^\d+]/g, '')}`}
                  className="inline-flex items-center gap-1.5 opacity-95 transition-opacity hover:opacity-100"
                >
                  <PhoneCallingRoundedIcon size={14} />
                  <span className="tabular-nums">{brandSettings.supportPhone}</span>
                </a>
              )}
            </div>
          </div>
        </div>

        {/* 2. MODERN STICKY HEADER WITH CONFIGURABLE 10-STYLE ACTIVE NAV INDICATOR */}
        <IconScope section="header">
        <header
          className="sticky top-0 z-30 backdrop-blur-xl"
          style={{
            backgroundColor: `color-mix(in srgb, ${palette.navBg || palette.bg} 92%, transparent)`,
            borderBottom: `1px solid ${palette.border}`,
          }}
        >
          <div className="mx-auto flex h-[56px] max-w-[1280px] items-center justify-between gap-3 px-3.5 sm:h-[64px] sm:gap-4 sm:px-6 lg:px-8">
            {/* Left: Brand + Desktop Nav */}
            <div className="flex min-w-0 items-center gap-5 lg:gap-7">
              <button
                type="button"
                onClick={() => navigateStore({ kind: 'home' })}
                className="flex min-w-0 items-center gap-2 text-left focus-visible:outline-none sm:gap-2.5"
              >
                {storefrontConfig.logoUrl && (
                  <img
                    src={storefrontConfig.logoUrl}
                    alt={brandTitle}
                    className="h-8 w-8 shrink-0 rounded-xl object-cover sm:h-9 sm:w-9"
                  />
                )}
                <div className="min-w-0">
                  <div
                    className="truncate text-[16px] font-extrabold leading-none tracking-[0.03em] sm:text-[19px]"
                    style={{ color: palette.heading, fontFamily: palette.headingFont }}
                  >
                    {brandTitle}
                  </div>
                  <div
                    className="mt-0.5 hidden max-w-[200px] truncate text-[10.5px] tracking-[0.03em] sm:block"
                    style={{ color: palette.muted }}
                  >
                    {brandSubtitle}
                  </div>
                </div>
              </button>

              {/* Desktop navigation with 10 Super Admin active indicator styles */}
              <nav
                aria-label="Навигация витрины"
                className={desktopNavContainer.className}
                style={desktopNavContainer.style}
              >
                {desktopNavItems.map((nav) => {
                  const pres = getDesktopNavItemPresentation(activeNavStyle, nav.active, palette);
                  return (
                    <button
                      key={nav.key}
                      type="button"
                      onClick={nav.onClick}
                      aria-current={nav.active ? 'page' : undefined}
                      className="relative inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] transition-all"
                      style={pres.buttonStyle}
                    >
                      {pres.indicatorType === 'left_accent_bar' && (
                        <span
                          aria-hidden="true"
                          className="h-4 w-[3px] rounded-full"
                          style={{ backgroundColor: palette.accent }}
                        />
                      )}
                      <span style={{ color: pres.iconColor }}>{nav.icon}</span>
                      <span>{nav.label}</span>
                      {nav.key === 'favorites' && favoriteIds.length > 0 && (
                        <span
                          className="font-mono-tabular flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9.5px] font-bold"
                          style={{
                            backgroundColor:
                              nav.active && (activeNavStyle === 'solid_accent' || activeNavStyle === 'gradient_badge')
                                ? 'rgba(255,255,255,0.25)'
                                : palette.accent,
                            color: palette.accentText,
                          }}
                        >
                          {favoriteIds.length}
                        </span>
                      )}
                      {pres.indicatorType === 'underline_glow' && (
                        <span
                          aria-hidden="true"
                          className="absolute bottom-0.5 left-1/2 h-[2.5px] w-6 -translate-x-1/2 rounded-full"
                          style={{
                            backgroundColor: palette.accent,
                            boxShadow: `0 2px 8px color-mix(in srgb, ${palette.accent} 65%, transparent)`,
                          }}
                        />
                      )}
                      {pres.indicatorType === 'top_rail' && (
                        <span
                          aria-hidden="true"
                          className="absolute left-1/2 top-0 h-[2.5px] w-6 -translate-x-1/2 rounded-full"
                          style={{ backgroundColor: palette.accent }}
                        />
                      )}
                      {pres.indicatorType === 'floating_dot' && (
                        <span
                          aria-hidden="true"
                          className="absolute bottom-0.5 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full"
                          style={{ backgroundColor: palette.accent }}
                        />
                      )}
                    </button>
                  );
                })}
              </nav>
            </div>

            {/* Right: Search + Theme Toggle (when enabled) + Cart */}
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  navigateStore({ kind: 'catalog' });
                }}
                className="relative hidden md:block"
              >
                <MagnifierIcon
                  size={15}
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2"
                  style={{ color: palette.muted }}
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    if (route.kind !== 'catalog' && e.target.value.trim().length > 1) {
                      navigateStore({ kind: 'catalog' });
                    }
                  }}
                  placeholder="Найти блюдо"
                  className="sf-input h-9 w-[180px] rounded-full pl-9 pr-3.5 text-[13px] outline-none transition-all focus:w-[225px] lg:h-10 lg:w-[210px]"
                  style={{
                    backgroundColor: palette.inputBg,
                    border: `1px solid ${palette.border}`,
                    color: palette.inputText,
                  }}
                />
              </form>

              {/* Dark/Light Storefront Theme Toggle (hidden when Super Admin enables only 1 theme) */}
              {canToggleTheme && (
                <button
                  type="button"
                  onClick={toggleStoreDark}
                  aria-label={storeDark ? 'Переключить на светлую тему' : 'Переключить на тёмную тему'}
                  className="flex h-9 w-9 items-center justify-center rounded-full transition-colors sm:h-10 sm:w-10"
                  style={{
                    backgroundColor: palette.surfaceMuted,
                    border: `1px solid ${palette.border}`,
                    color: palette.heading,
                  }}
                >
                  {storeDark ? <Sun2Icon size={17} /> : <MoonIcon size={17} />}
                </button>
              )}

              {/* Cart Button (Desktop only — mobile uses thumb-zone bottom navigation bar) */}
              <button
                type="button"
                onClick={() => setCartOpen(true)}
                aria-label="Открыть корзину"
                className="relative hidden h-10 items-center gap-2 rounded-full px-3.5 transition-all hover:opacity-90 md:flex"
                style={{
                  backgroundColor: cartCount > 0 ? palette.accent : palette.surfaceMuted,
                  color: cartCount > 0 ? palette.accentText : palette.heading,
                  border: `1px solid ${cartCount > 0 ? palette.accent : palette.border}`,
                }}
              >
                <Bag4Icon size={17} />
                {cartCount > 0 ? (
                  <span className="tabular-nums text-[12px] font-bold">{formatRub(total)}</span>
                ) : (
                  <span className="text-xs font-semibold">Корзина</span>
                )}
              </button>
            </div>
          </div>
        </header>
        </IconScope>

        {/* SUBTLE DELIVERY ADDRESS PROMPT BAR (Home & Catalog only) */}
        {(route.kind === 'home' || route.kind === 'catalog') && (
          <div className="mx-auto w-full max-w-[1280px] px-4 pt-3.5 sm:px-6 lg:px-8">
            <button
              type="button"
              onClick={() => setAddressModalOpen(true)}
              className="flex w-full flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-2.5 text-left text-xs transition-colors"
              style={{
                backgroundColor: palette.surface,
                border: `1px solid ${deliveryCheck.outOfZone ? 'rgba(220, 38, 38, 0.35)' : palette.border}`,
              }}
            >
              <span className="flex min-w-0 items-center gap-2">
                {deliveryCheck.matchMethod === 'polygon' ? (
                  <Routing2Icon size={17} style={{ color: palette.accent }} className="shrink-0" />
                ) : (
                  <MapPointWaveIcon size={17} style={{ color: palette.accent }} className="shrink-0" />
                )}
                {guestAddress ? (
                  <span className="truncate font-semibold" style={{ color: palette.heading }}>
                    {guestAddress}
                  </span>
                ) : (
                  <span className="font-semibold" style={{ color: palette.heading }}>
                    Укажите адрес доставки — подберём ближайшую кухню и точное время
                  </span>
                )}
              </span>

              <span className="flex shrink-0 items-center gap-2">
                {guestAddress && !deliveryCheck.outOfZone && (
                  <span
                    className="tabular-nums rounded-full px-2.5 py-0.5 text-[11px] font-bold"
                    style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                  >
                    ~{deliveryCheck.etaMinutes || activeBranch?.prepMinutes || 30} мин
                  </span>
                )}
                {guestAddress && deliveryCheck.outOfZone && (
                  <span className="rounded-full bg-red-500/10 px-2.5 py-0.5 text-[11px] font-bold text-red-600">
                    Вне зоны доставки
                  </span>
                )}
                <span className="inline-flex items-center gap-1 font-semibold" style={{ color: palette.accent }}>
                  <span>{guestAddress ? 'Изменить' : 'Указать'}</span>
                  <AltArrowRightIcon size={14} />
                </span>
              </span>
            </button>
          </div>
        )}

        {/* 3. MAIN PAGE ROUTER */}
        <main className="flex-1">
          {isHydratingPublic && products.length === 0 ? (
            <div className="mx-auto max-w-[1280px] space-y-6 px-4 py-8 sm:px-6 lg:px-8">
              <div className="h-[300px] animate-pulse rounded-[28px]" style={{ backgroundColor: palette.surfaceMuted }} />
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-56 animate-pulse rounded-2xl" style={{ backgroundColor: palette.surfaceMuted }} />
                ))}
              </div>
            </div>
          ) : route.kind === 'product' ? (
            currentProduct ? (
              <ProductDetailPage
                product={currentProduct}
                category={categories.find((c) => c.id === currentProduct.categoryId)}
                modifierGroups={getProductModifierGroups(currentProduct)}
                relatedProducts={currentProductRelated}
                price={getProductPrice(currentProduct)}
                inStock={isProductAvailable(currentProduct)}
                prepMinutes={activeBranch?.prepMinutes ?? 25}
                isFavorite={favoriteIds.includes(currentProduct.id)}
                favoriteIds={favoriteIds}
                palette={palette}
                productCardVariant={productCardVariant}
                getProductPrice={getProductPrice}
                isProductAvailable={isProductAvailable}
                getProductModifierGroups={getProductModifierGroups}
                getProductCartQty={getProductCartQty}
                onNavigateBack={() => navigateStore({ kind: 'catalog' })}
                onNavigateCategory={(catId) => navigateStore({ kind: 'catalog', categoryId: catId })}
                onOpenProduct={handleOpenProduct}
                onToggleFavorite={toggleFavorite}
                onAddConfiguredToCart={handleAddConfiguredToCart}
                onQuickAdd={handleQuickAdd}
                onQuickDecrement={handleQuickDecrement}
              />
            ) : (
              <div className="mx-auto max-w-[600px] px-4 py-20 text-center">
                <h1 className="text-2xl font-bold" style={{ color: palette.heading }}>
                  Блюдо не найдено
                </h1>
                <p className="mt-2 text-sm" style={{ color: palette.muted }}>
                  Возможно, оно было удалено или перемещено в другую категорию.
                </p>
                <button
                  type="button"
                  onClick={() => navigateStore({ kind: 'catalog' })}
                  className="mt-6 h-11 rounded-full px-6 text-sm font-semibold"
                  style={{ backgroundColor: palette.accent, color: palette.accentText }}
                >
                  Открыть меню
                </button>
              </div>
            )
          ) : route.kind === 'catalog' ? (
            /* CATALOG VIEW */
            <div className="mx-auto max-w-[1280px] px-3.5 pb-14 pt-4 sm:px-6 sm:pt-5 lg:px-8">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <div className="text-[10.5px] font-bold uppercase tracking-[0.14em]" style={{ color: palette.muted }}>
                    Всё меню
                  </div>
                  <h1
                    className="mt-0.5 text-xl font-bold tracking-tight sm:text-2xl lg:text-3xl"
                    style={{ color: palette.heading, fontFamily: palette.headingFont }}
                  >
                    {route.onlyDeals
                      ? 'Акции и специальные предложения'
                      : route.categoryId
                        ? visibleCategories.find((c) => c.id === route.categoryId)?.name || 'Каталог'
                        : 'Каталог блюд'}
                  </h1>
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative flex-1 md:hidden">
                    <MagnifierIcon
                      size={15}
                      className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                      style={{ color: palette.muted }}
                    />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Поиск блюда…"
                      className="sf-input h-9 w-full rounded-full pl-9 pr-3 text-xs outline-none"
                      style={{
                        backgroundColor: palette.inputBg,
                        border: `1px solid ${palette.border}`,
                        color: palette.inputText,
                      }}
                    />
                  </div>
                  <div className="w-[168px] shrink-0 sm:w-[195px]">
                    <ThemedSelect
                      variant="storefront"
                      size="sm"
                      value={catalogSort}
                      onChange={(val) => val && setCatalogSort(val as typeof catalogSort)}
                      data={[
                        { value: 'popular', label: 'По популярности' },
                        { value: 'price_asc', label: 'Сначала дешевле' },
                        { value: 'price_desc', label: 'Сначала дороже' },
                      ]}
                      allowDeselect={false}
                    />
                  </div>
                </div>
              </div>

              {/* Category filter rail */}
              <div className="mt-5 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => navigateStore({ kind: 'catalog' })}
                  className="h-9 rounded-full px-4 text-xs font-semibold transition-all"
                  style={{
                    backgroundColor: !route.categoryId && !route.onlyDeals ? palette.accent : palette.surface,
                    color: !route.categoryId && !route.onlyDeals ? palette.accentText : palette.heading,
                    border: `1px solid ${!route.categoryId && !route.onlyDeals ? palette.accent : palette.border}`,
                  }}
                >
                  Все блюда
                </button>
                <button
                  type="button"
                  onClick={() => navigateStore({ kind: 'catalog', onlyDeals: true })}
                  className="inline-flex h-9 items-center gap-1 rounded-full px-4 text-xs font-semibold transition-all"
                  style={{
                    backgroundColor: route.onlyDeals ? palette.accent : palette.surface,
                    color: route.onlyDeals ? palette.accentText : palette.heading,
                    border: `1px solid ${route.onlyDeals ? palette.accent : palette.border}`,
                  }}
                >
                  <FireIcon size={14} />
                  Скидки
                </button>
                {visibleCategories.map((cat) => {
                  const active = route.categoryId === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => navigateStore({ kind: 'catalog', categoryId: cat.id })}
                      className="h-9 rounded-full px-4 text-xs font-semibold transition-all"
                      style={{
                        backgroundColor: active ? palette.accent : palette.surface,
                        color: active ? palette.accentText : palette.heading,
                        border: `1px solid ${active ? palette.accent : palette.border}`,
                      }}
                    >
                      {cat.name}
                    </button>
                  );
                })}
              </div>

              <div className="mt-6">
                {catalogProducts.length === 0 ? (
                  <div
                    className="rounded-3xl p-12 text-center"
                    style={{ backgroundColor: palette.surface, border: `1px solid ${palette.border}` }}
                  >
                    <p className="text-sm font-medium" style={{ color: palette.heading }}>
                      По вашему запросу блюд не найдено
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        navigateStore({ kind: 'catalog' });
                      }}
                      className="mt-4 h-10 rounded-full px-5 text-xs font-semibold"
                      style={{ backgroundColor: palette.accent, color: palette.accentText }}
                    >
                      Сбросить фильтры
                    </button>
                  </div>
                ) : (
                  renderProductGrid(catalogProducts)
                )}
              </div>
            </div>
          ) : route.kind === 'favorites' ? (
            /* FAVORITES VIEW */
            <div className="mx-auto max-w-[1280px] px-4 pb-16 pt-6 sm:px-6 lg:px-8">
              <div className="mb-6">
                <div className="text-[11px] font-bold uppercase tracking-[0.14em]" style={{ color: palette.muted }}>
                  Ваш список
                </div>
                <h1
                  className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl"
                  style={{ color: palette.heading, fontFamily: palette.headingFont }}
                >
                  Избранное
                </h1>
              </div>

              {favoriteProducts.length === 0 ? (
                <div
                  className="flex flex-col items-center rounded-3xl px-6 py-16 text-center"
                  style={{ backgroundColor: palette.surface, border: `1px solid ${palette.border}` }}
                >
                  <div
                    className="flex h-14 w-14 items-center justify-center rounded-full"
                    style={{ backgroundColor: palette.surfaceMuted, color: palette.accent }}
                  >
                    <HeartIcon size={26} />
                  </div>
                  <h2 className="mt-4 text-lg font-bold" style={{ color: palette.heading }}>
                    В избранном пока пусто
                  </h2>
                  <p className="mt-1.5 max-w-[320px] text-xs leading-relaxed" style={{ color: palette.muted }}>
                    Нажимайте на сердечко на карточках роллов и сетов, чтобы быстро возвращаться к любимым блюдам.
                  </p>
                  <button
                    type="button"
                    onClick={() => navigateStore({ kind: 'catalog' })}
                    className="mt-5 h-11 rounded-full px-6 text-sm font-semibold"
                    style={{ backgroundColor: palette.accent, color: palette.accentText }}
                  >
                    Открыть меню
                  </button>
                </div>
              ) : (
                renderProductGrid(favoriteProducts)
              )}
            </div>
          ) : route.kind === 'promos' ? (
            /* PROMOTIONS VIEW — Honors Super Admin layout variants & block toggles */
            <div className="mx-auto max-w-[1280px] space-y-10 px-4 pb-16 pt-6 sm:px-6 lg:px-8">
              <div className="max-w-[680px]">
                <div className="text-[11px] font-bold uppercase tracking-[0.14em]" style={{ color: palette.accent }}>
                  Выгодные предложения
                </div>
                <h1
                  className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl"
                  style={{ color: palette.heading, fontFamily: palette.headingFont }}
                >
                  {promosPageConfig.title}
                </h1>
                {promosPageConfig.subtitle && (
                  <p className="mt-2 text-sm leading-relaxed" style={{ color: palette.muted }}>
                    {promosPageConfig.subtitle}
                  </p>
                )}
              </div>

              {renderPromotionsGrid()}

              {specialOfferProducts.length > 0 && (
                <section className="space-y-4">
                  <h2
                    className="text-xl font-bold"
                    style={{ color: palette.heading, fontFamily: palette.headingFont }}
                  >
                    Блюда со скидкой и хиты
                  </h2>
                  {renderProductGrid(specialOfferProducts.slice(0, 8))}
                </section>
              )}
            </div>
          ) : route.kind === 'profile' ? (
            /* PROFILE PAGE (native mobile-app style Profile) */
            <HistoryLoyaltyPage
              brandName={brandTitle}
              palette={palette}
              guestProfile={guestProfile}
              bonusProgram={bonusProgram}
              initialPhone={guestPhone}
              initialName={guestName}
              lastReceipt={lastReceipt}
              favoritesCount={favoriteIds.length}
              publishedPages={publishedPages}
              canToggleTheme={canToggleTheme}
              isDark={storeDark}
              onToggleTheme={toggleStoreDark}
              canInstallPwa={isInstallable && !isInstalled}
              onInstallPwa={() => {
                void install();
              }}
              onNavigate={navigateStore}
              onOpenReviewModal={() => openReviewModal()}
              onSignedIn={handleGuestSignedIn}
              onRefreshProfile={() => refreshGuestProfile()}
              onSignOut={handleGuestSignOut}
              onRepeatOrder={handleRepeatOrder}
              onSelectSavedAddress={(addr) => {
                setGuestAddress(addr);
                setGuestCoords({ lat: null, lon: null });
              }}
              onOpenCart={() => setCartOpen(true)}
            />
          ) : route.kind === 'page' ? (
            /* CMS CONTENT PAGE */
            (() => {
              const pg = publishedPages.find((p) => p.slug === route.slug);
              return (
                <div className="mx-auto max-w-[820px] px-4 pb-16 pt-6 sm:px-6 lg:px-8">
                  <button
                    type="button"
                    onClick={() => navigateStore({ kind: 'home' })}
                    className="mb-5 inline-flex items-center gap-1.5 text-xs font-semibold"
                    style={{ color: palette.muted }}
                  >
                    <AltArrowLeftIcon size={16} />
                    На главную
                  </button>
                  {pg ? (
                    <article className="space-y-6">
                      <h1
                        className="text-3xl font-bold tracking-tight"
                        style={{ color: palette.heading, fontFamily: palette.headingFont }}
                      >
                        {pg.title}
                      </h1>
                      <div className="space-y-4">
                        {pg.blocks.map((blk) => (
                          <div
                            key={blk.id}
                            className="rounded-3xl p-5"
                            style={{
                              backgroundColor: blk.type === 'callout' ? palette.accentSoft : palette.surface,
                              border: `1px solid ${blk.type === 'callout' ? palette.accent : palette.border}`,
                            }}
                          >
                            {blk.title && (
                              <h2 className="mb-2 text-base font-bold" style={{ color: palette.heading }}>
                                {blk.title}
                              </h2>
                            )}
                            <p className="whitespace-pre-line text-sm leading-relaxed" style={{ color: palette.text }}>
                              {blk.body}
                            </p>
                          </div>
                        ))}
                      </div>
                    </article>
                  ) : (
                    <p className="text-sm" style={{ color: palette.muted }}>
                      Страница не найдена.
                    </p>
                  )}
                </div>
              );
            })()
          ) : (
            /* HOME VIEW */
            <div className="mx-auto max-w-[1280px] space-y-8 px-3.5 pb-14 pt-3.5 sm:space-y-12 sm:px-6 sm:pt-4 lg:px-8">
              {/* HERO EDITORIAL BANNER */}
              <section
                className="relative overflow-hidden"
                style={{
                  backgroundColor: '#19120D',
                  borderRadius: `${Math.min(28, Math.max(16, palette.radiusPx + 4))}px`,
                }}
              >
                {activeBanner?.imageDesktop && (
                  <img
                    src={activeBanner.imageDesktop}
                    alt={brandTitle}
                    className="absolute inset-0 h-full w-full object-cover object-center opacity-75"
                  />
                )}
                <div
                  className="absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(95deg, rgba(20,13,9,0.92) 0%, rgba(20,13,9,0.72) 52%, rgba(20,13,9,0.22) 100%)',
                  }}
                />

                <div className="relative z-10 flex min-h-[268px] flex-col justify-between p-5 sm:min-h-[370px] sm:p-10 lg:min-h-[420px] lg:p-12">
                  <div className="max-w-[540px] space-y-2.5 sm:space-y-4">
                    <div
                      className="text-[28px] font-extrabold leading-[1.05] tracking-tight text-[#FAF7F2] sm:text-5xl lg:text-6xl"
                      style={{ fontFamily: palette.headingFont }}
                    >
                      {brandTitle}
                    </div>
                    <div className="text-[14px] font-semibold sm:text-xl lg:text-2xl" style={{ color: palette.accent }}>
                      {brandSubtitle}
                    </div>

                    <div className="grid max-w-[420px] grid-cols-3 gap-2 pt-2 text-center text-[9.5px] font-semibold uppercase tracking-wider text-white/90 sm:gap-3 sm:pt-3 sm:text-[11px]">
                      <div className="flex flex-col items-center gap-1 border-r border-white/15 pr-1.5 sm:gap-1.5 sm:pr-2">
                        <StarShineIcon size={18} style={{ color: palette.accent }} />
                        <span>Свежие продукты</span>
                      </div>
                      <div className="flex flex-col items-center gap-1 border-r border-white/15 px-1.5 sm:gap-1.5 sm:px-2">
                        <HeartIcon size={18} style={{ color: palette.accent }} />
                        <span>Авторская кухня</span>
                      </div>
                      <div className="flex flex-col items-center gap-1 pl-1.5 sm:gap-1.5 sm:pl-2">
                        <DeliveryIcon size={18} style={{ color: palette.accent }} />
                        <span>Быстрая доставка</span>
                      </div>
                    </div>
                  </div>

                  <div className="mt-5 flex flex-wrap items-center gap-2.5 sm:mt-8 sm:gap-3">
                    <button
                      type="button"
                      onClick={() => navigateStore({ kind: 'promos' })}
                      className="inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-xs font-bold shadow-lg transition-transform active:scale-[0.98] sm:h-12 sm:gap-2 sm:px-6 sm:text-sm"
                      style={{ backgroundColor: palette.accent, color: palette.accentText }}
                    >
                      <TicketSaleIcon size={16} />
                      <span>Акции и скидки</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateStore({ kind: 'catalog' })}
                      className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white/15 px-4 text-xs font-semibold text-white backdrop-blur-md transition-colors hover:bg-white/25 sm:h-12 sm:gap-2 sm:px-6 sm:text-sm"
                    >
                      <span>Открыть меню</span>
                      <AltArrowRightIcon size={15} />
                    </button>
                  </div>
                </div>
              </section>

              {/* CATEGORIES SECTION — Configurable via Super Admin */}
              <section className="space-y-3.5 sm:space-y-5">
                <div className="flex items-end justify-between gap-3">
                  <div>
                    <div
                      className="text-[10.5px] font-bold uppercase tracking-[0.14em]"
                      style={{ color: palette.muted }}
                    >
                      Найдите своё
                    </div>
                    <h2
                      className="mt-0.5 text-xl font-bold tracking-tight sm:text-2xl lg:text-3xl"
                      style={{ color: palette.heading, fontFamily: palette.headingFont }}
                    >
                      Категории
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigateStore({ kind: 'catalog' })}
                    className="inline-flex items-center gap-1 text-xs font-medium transition-opacity hover:opacity-75 sm:text-[13.5px]"
                    style={{ color: palette.muted }}
                  >
                    <span>Всё меню</span>
                    <AltArrowRightIcon size={15} />
                  </button>
                </div>

                {renderCategorySection()}
              </section>

              {/* SPECIAL OFFERS & HITS */}
              <section className="space-y-3.5 sm:space-y-5">
                <div className="flex items-end justify-between gap-3">
                  <div>
                    <div
                      className="text-[10.5px] font-bold uppercase tracking-[0.14em]"
                      style={{ color: palette.muted }}
                    >
                      Выбор гостей
                    </div>
                    <h2
                      className="mt-0.5 text-xl font-bold tracking-tight sm:text-2xl lg:text-3xl"
                      style={{ color: palette.heading, fontFamily: palette.headingFont }}
                    >
                      Специальные предложения
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigateStore({ kind: 'catalog', onlyDeals: true })}
                    className="inline-flex items-center gap-1 text-xs font-medium transition-opacity hover:opacity-75 sm:text-[13.5px]"
                    style={{ color: palette.muted }}
                  >
                    <span>Все акции</span>
                    <AltArrowRightIcon size={15} />
                  </button>
                </div>

                {renderProductGrid(specialOfferProducts.slice(0, 8))}
              </section>

              {/* FULL MENU PREVIEW */}
              {products.length > 8 && (
                <section className="space-y-3.5 sm:space-y-5">
                  <div className="flex items-end justify-between gap-3">
                    <div>
                      <div
                        className="text-[10.5px] font-bold uppercase tracking-[0.14em]"
                        style={{ color: palette.muted }}
                      >
                        Свежая кухня
                      </div>
                      <h2
                        className="mt-0.5 text-xl font-bold tracking-tight sm:text-2xl lg:text-3xl"
                        style={{ color: palette.heading, fontFamily: palette.headingFont }}
                      >
                        Популярное в меню
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateStore({ kind: 'catalog' })}
                      className="inline-flex items-center gap-1 text-xs font-medium sm:text-[13.5px]"
                      style={{ color: palette.muted }}
                    >
                      <span>Смотреть всё ({products.length})</span>
                      <AltArrowRightIcon size={15} />
                    </button>
                  </div>
                  {renderProductGrid(products.slice(0, 8))}
                </section>
              )}

              {/* VERIFIED GUEST REVIEWS */}
              {reviews.length > 0 && (
                <section className="space-y-5 border-t pt-10" style={{ borderColor: palette.border }}>
                  <div className="flex flex-wrap items-end justify-between gap-4">
                    <div>
                      <div
                        className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.12em]"
                        style={{ color: palette.accent }}
                      >
                        <StarIcon size={15} />
                        {reviewsAvgRating} из 5 · проверенные заказы
                      </div>
                      <h2
                        className="mt-1 text-2xl font-bold tracking-tight"
                        style={{ color: palette.heading, fontFamily: palette.headingFont }}
                      >
                        Отзывы гостей
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => openReviewModal()}
                      className="h-10 rounded-full px-4 text-xs font-semibold"
                      style={{
                        backgroundColor: palette.surface,
                        border: `1px solid ${palette.border}`,
                        color: palette.heading,
                      }}
                    >
                      Оставить отзыв
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                    {reviews.slice(0, 3).map((rev) => (
                      <div
                        key={rev.id}
                        className="rounded-3xl p-5"
                        style={{ backgroundColor: palette.surface, border: `1px solid ${palette.border}` }}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-bold" style={{ color: palette.heading }}>
                            {rev.authorName}
                          </span>
                          <span className="inline-flex items-center gap-1 text-xs font-bold" style={{ color: palette.accent }}>
                            <StarIcon size={14} />
                            {rev.rating}
                          </span>
                        </div>
                        <p className="mt-2.5 text-xs leading-relaxed" style={{ color: palette.muted }}>
                          {rev.comment}
                        </p>
                        <div className="mt-3 text-[11px]" style={{ color: palette.muted }}>
                          {rev.branchName} · {rev.createdAt}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}
        </main>

        {/* 4. MODERN DESIGNER FOOTER (Real App Icons, theme-aligned, toggleable via Super Admin, hidden on compact mobile) */}
        {showDesktopFooter && (
          <IconScope section="footer">
          <footer className="mt-auto hidden px-4 pb-8 pt-4 sm:px-6 md:block lg:px-8">
            <div
              className="mx-auto max-w-[1280px] overflow-hidden"
              style={{
                backgroundColor: palette.surface,
                border: `1px solid ${palette.border}`,
                borderRadius: `${Math.min(30, Math.max(18, palette.radiusPx + 6))}px`,
                color: palette.text,
              }}
            >
              {/* Top Signature Band: Brand Identity + Real App Brand Icons Dock */}
              <div
                className="flex flex-wrap items-center justify-between gap-6 px-7 py-7 lg:px-10"
                style={{
                  borderBottom: `1px solid ${palette.border}`,
                  background: `linear-gradient(135deg, ${palette.surface} 0%, ${palette.accentSoft} 100%)`,
                }}
              >
                <div className="flex items-center gap-3.5">
                  {storefrontConfig.logoUrl ? (
                    <img
                      src={storefrontConfig.logoUrl}
                      alt={brandTitle}
                      className="h-12 w-12 rounded-2xl object-cover shadow-xs"
                    />
                  ) : (
                    <div
                      className="flex h-12 w-12 items-center justify-center rounded-2xl text-lg font-extrabold"
                      style={{ backgroundColor: palette.accent, color: palette.accentText }}
                    >
                      {brandTitle.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div>
                    <div
                      className="text-xl font-extrabold tracking-wide"
                      style={{ color: palette.heading, fontFamily: palette.headingFont }}
                    >
                      {brandTitle}
                    </div>
                    <div className="mt-0.5 text-xs" style={{ color: palette.muted }}>
                      {brandSubtitle}
                    </div>
                  </div>
                </div>

                {/* Real App Brand Icons Dock (Telegram, VK, WhatsApp, Yandex Maps, 2GIS) */}
                <div className="flex flex-wrap items-center gap-2.5">
                  {brandSettings.links.telegram && (
                    <a
                      href={brandSettings.links.telegram}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="Telegram"
                      className="group inline-flex h-10 items-center gap-2 rounded-2xl px-3.5 text-xs font-semibold transition-all hover:-translate-y-0.5"
                      style={{
                        backgroundColor: palette.surface,
                        border: `1px solid ${palette.border}`,
                        color: palette.heading,
                      }}
                    >
                      <TelegramAppIcon size={22} />
                      <span>Telegram</span>
                    </a>
                  )}
                  {brandSettings.links.vk && (
                    <a
                      href={brandSettings.links.vk}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="ВКонтакте"
                      className="group inline-flex h-10 items-center gap-2 rounded-2xl px-3.5 text-xs font-semibold transition-all hover:-translate-y-0.5"
                      style={{
                        backgroundColor: palette.surface,
                        border: `1px solid ${palette.border}`,
                        color: palette.heading,
                      }}
                    >
                      <VkAppIcon size={22} />
                      <span>VK</span>
                    </a>
                  )}
                  {brandSettings.supportPhone && (
                    <a
                      href={`https://wa.me/${brandSettings.supportPhone.replace(/[^\d]/g, '')}`}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="WhatsApp"
                      className="group inline-flex h-10 items-center gap-2 rounded-2xl px-3.5 text-xs font-semibold transition-all hover:-translate-y-0.5"
                      style={{
                        backgroundColor: palette.surface,
                        border: `1px solid ${palette.border}`,
                        color: palette.heading,
                      }}
                    >
                      <WhatsAppAppIcon size={22} />
                      <span>WhatsApp</span>
                    </a>
                  )}
                  {brandSettings.links.yandexMaps && (
                    <a
                      href={brandSettings.links.yandexMaps}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="Яндекс Карты"
                      className="group inline-flex h-10 items-center gap-2 rounded-2xl px-3.5 text-xs font-semibold transition-all hover:-translate-y-0.5"
                      style={{
                        backgroundColor: palette.surface,
                        border: `1px solid ${palette.border}`,
                        color: palette.heading,
                      }}
                    >
                      <YandexMapsAppIcon size={22} />
                      <span>Яндекс Карты</span>
                    </a>
                  )}
                  {brandSettings.links.twoGis && (
                    <a
                      href={brandSettings.links.twoGis}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="2ГИС"
                      className="group inline-flex h-10 items-center gap-2 rounded-2xl px-3.5 text-xs font-semibold transition-all hover:-translate-y-0.5"
                      style={{
                        backgroundColor: palette.surface,
                        border: `1px solid ${palette.border}`,
                        color: palette.heading,
                      }}
                    >
                      <TwoGisAppIcon size={22} />
                      <span>2ГИС</span>
                    </a>
                  )}
                </div>
              </div>

              {/* Middle Architectural Columns */}
              <div className="grid grid-cols-1 gap-8 px-7 py-8 md:grid-cols-12 lg:px-10">
                {/* Col 1: Navigation */}
                <div className="space-y-3 md:col-span-3">
                  <div className="text-[11px] font-bold uppercase tracking-[0.12em]" style={{ color: palette.muted }}>
                    Разделы
                  </div>
                  <div className="flex flex-col items-start gap-2.5 text-[13px]">
                    <button
                      type="button"
                      onClick={() => navigateStore({ kind: 'catalog' })}
                      className="font-medium transition-opacity hover:opacity-75"
                      style={{ color: palette.heading }}
                    >
                      Меню и хиты
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateStore({ kind: 'promos' })}
                      className="font-medium transition-opacity hover:opacity-75"
                      style={{ color: palette.heading }}
                    >
                      Акции и промокоды
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateStore({ kind: 'favorites' })}
                      className="font-medium transition-opacity hover:opacity-75"
                      style={{ color: palette.heading }}
                    >
                      Избранное
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateStore({ kind: 'profile' })}
                      className="font-medium transition-opacity hover:opacity-75"
                      style={{ color: palette.heading }}
                    >
                      Личный профиль
                    </button>
                  </div>
                </div>

                {/* Col 2: Legal & Info Pages */}
                <div className="space-y-3 md:col-span-4">
                  <div className="text-[11px] font-bold uppercase tracking-[0.12em]" style={{ color: palette.muted }}>
                    Информация и документы
                  </div>
                  <div className="flex flex-col items-start gap-2.5 text-[13px]">
                    {publishedPages.map((pg) => (
                      <button
                        key={pg.id}
                        type="button"
                        onClick={() => navigateStore({ kind: 'page', slug: pg.slug })}
                        className="text-left font-medium transition-opacity hover:opacity-75"
                        style={{ color: palette.heading }}
                      >
                        {pg.title}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Col 3: Direct Contacts, Schedule & Payment */}
                <div className="space-y-4 md:col-span-5">
                  <div className="text-[11px] font-bold uppercase tracking-[0.12em]" style={{ color: palette.muted }}>
                    Контакты и оплата
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-[13px]">
                    {brandSettings.supportPhone && (
                      <a
                        href={`tel:${brandSettings.supportPhone.replace(/[^\d+]/g, '')}`}
                        className="inline-flex items-center gap-2 font-bold transition-opacity hover:opacity-80"
                        style={{ color: palette.heading }}
                      >
                        <PhoneCallingRoundedIcon size={16} style={{ color: palette.accent }} />
                        <span className="tabular-nums">{brandSettings.supportPhone}</span>
                      </a>
                    )}
                    {brandSettings.supportEmail && (
                      <a
                        href={`mailto:${brandSettings.supportEmail}`}
                        className="inline-flex items-center gap-2 transition-opacity hover:opacity-80"
                        style={{ color: palette.muted }}
                      >
                        <LetterIcon size={16} style={{ color: palette.accent }} />
                        <span>{brandSettings.supportEmail}</span>
                      </a>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {['СБП', 'МИР', 'Visa / MC', 'При получении'].map((pm) => (
                      <span
                        key={pm}
                        className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-semibold"
                        style={{
                          backgroundColor: palette.surfaceMuted,
                          border: `1px solid ${palette.border}`,
                          color: palette.heading,
                        }}
                      >
                        <Card2Icon size={13} style={{ color: palette.accent }} />
                        {pm}
                      </span>
                    ))}
                  </div>

                  <div className="text-xs leading-relaxed" style={{ color: palette.muted }}>
                    Ежедневно {activeBranch?.openTime || '10:00'}–{activeBranch?.closeTime || '23:00'} · Кухня для
                    доставки определяется автоматически по вашему адресу.
                  </div>
                </div>
              </div>

              {/* Bottom Fine Bar */}
              <div
                className="flex flex-wrap items-center justify-between gap-3 px-7 py-4 text-[11.5px] lg:px-10"
                style={{ borderTop: `1px solid ${palette.border}`, color: palette.muted }}
              >
                <span>
                  © {new Date().getFullYear()} {brandTitle}. Все права защищены.
                </span>
                <span>Свежая авторская кухня · Доставка и самовывоз</span>
              </div>
            </div>
          </footer>
          </IconScope>
        )}

        {/* 5. FIXED 5-BUTTON MOBILE BOTTOM NAVIGATION BAR */}
        <IconScope section="bottomNav">
        <StorefrontBottomNav
          route={route}
          cartCount={cartCount}
          favoritesCount={favoriteIds.length}
          cartOpen={cartOpen}
          isGuestSignedIn={Boolean(guestProfile)}
          palette={palette}
          activeNavStyle={activeNavStyle}
          onNavigate={navigateStore}
          onOpenCart={() => setCartOpen(true)}
        />
        </IconScope>

        {/* 7. SLIDE-OVER CART & CHECKOUT DRAWER */}
        <IconScope section="cart">
        <CartCheckoutDrawer
          opened={cartOpen}
          onClose={() => setCartOpen(false)}
          palette={palette}
          cart={cart}
          upsellProducts={upsellProducts}
          getProductPrice={getProductPrice}
          onUpdateQty={handleUpdateCartQty}
          onRemoveLine={handleRemoveCartLine}
          onQuickAddUpsell={handleQuickAdd}
          branches={branches}
          activeBranch={activeBranch}
          activeBranchId={effectiveBranchId}
          onSelectBranch={setPickupBranchId}
          branchAvailability={branchAvailability}
          fulfillment={fulfillment}
          setFulfillment={setFulfillment}
          deliveryTiming={deliveryTiming}
          setDeliveryTiming={setDeliveryTiming}
          preorderSlots={preorderSlots}
          selectedPreorderSlot={selectedPreorderSlot}
          setSelectedPreorderSlot={setSelectedPreorderSlot}
          wheelPickerSoundEnabled={storefrontConfig.wheelPickerSoundEnabled !== false}
          guestName={guestName}
          setGuestName={setGuestName}
          guestPhone={guestPhone}
          setGuestPhone={setGuestPhone}
          guestAddress={guestAddress}
          setGuestAddress={handleGuestAddressInputChange}
          onSelectAddressSuggestion={handleSelectAddressSuggestion}
          guestComment={guestComment}
          setGuestComment={setGuestComment}
          promoCode={promoCode}
          setPromoCode={setPromoCode}
          paymentMethod={paymentMethod}
          setPaymentMethod={setPaymentMethod}
          deliveryCheck={deliveryCheck}
          checkingAddress={checkingAddress}
          promoEval={promoEval}
          deliveryFee={deliveryFee}
          total={total}
          guestProfile={guestProfile}
          bonusProgram={bonusProgram}
          maxRedeemableBonus={maxRedeemableBonus}
          useBonuses={useBonuses}
          setUseBonuses={setUseBonuses}
          appliedBonusSpend={appliedBonusSpend}
          onOpenGuestAuth={() => {
            setCartOpen(false);
            navigateStore({ kind: 'profile' });
          }}
          checkoutBlockReason={checkoutBlockReason}
          checkoutError={checkoutError}
          submitting={submitting}
          onSubmitOrder={submitPublicOrder}
          lastReceipt={lastReceipt}
          onRefreshOrderStatus={refreshOrderStatus}
          trackingLoading={trackingLoading}
          onOpenReviewForReceipt={() => {
            setCartOpen(false);
            openReviewModal(lastReceipt?.orderNumber);
          }}
          activePaymentSession={activePaymentSession}
          onConfirmSandboxPayment={confirmSandboxPayment}
          sandboxSubmitting={sandboxSubmitting}
          onDismissPaymentSession={() => setActivePaymentSession(null)}
          cartConflict={cartConflict}
          onResolveCartConflicts={handleResolveCartConflicts}
        />
        </IconScope>

        {/* 8. QUICK DELIVERY ADDRESS MODAL (DaData + Auto-routing) */}
        {addressModalOpen && (
          <div
            className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
            onClick={() => setAddressModalOpen(false)}
          >
            <div
              className="w-full max-w-[460px] space-y-4 rounded-3xl p-6 shadow-2xl"
              style={{
                backgroundColor: palette.surface,
                color: palette.text,
                border: `1px solid ${palette.border}`,
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-bold" style={{ color: palette.heading }}>
                    Куда доставить заказ?
                  </h3>
                  <p className="mt-0.5 text-xs" style={{ color: palette.muted }}>
                    Система автоматически определит ближайшую кухню, стоимость и время доставки.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAddressModalOpen(false)}
                  aria-label="Закрыть"
                  className="flex h-8 w-8 items-center justify-center rounded-full"
                  style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
                >
                  <CloseMarkIcon size={15} />
                </button>
              </div>

              <AddressAutocompleteInput
                autoFocus
                value={guestAddress}
                onChange={handleGuestAddressInputChange}
                onSelectSuggestion={(s) => {
                  handleSelectAddressSuggestion(s);
                  setFulfillment('delivery');
                }}
                palette={palette}
              />

              {guestAddress.trim().length >= 3 && (
                <div
                  className="rounded-2xl px-3.5 py-3 text-xs leading-relaxed"
                  style={{
                    backgroundColor: deliveryCheck.outOfZone ? 'rgba(220, 38, 38, 0.1)' : palette.surfaceMuted,
                    border: `1px solid ${deliveryCheck.outOfZone ? 'rgba(220, 38, 38, 0.25)' : palette.border}`,
                    color: deliveryCheck.outOfZone ? palette.danger : palette.heading,
                  }}
                >
                  <div className="font-semibold">
                    {checkingAddress ? 'Определяем зону доставки…' : deliveryCheck.message}
                  </div>
                  {!deliveryCheck.outOfZone && !checkingAddress && deliveryCheck.resolvedBranchName && (
                    <div className="mt-1 text-[11px]" style={{ color: palette.muted }}>
                      Приготовит и доставит: {deliveryCheck.resolvedBranchName} · ~{deliveryCheck.etaMinutes} мин
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => setAddressModalOpen(false)}
                className="h-11 w-full rounded-full text-sm font-bold"
                style={{ backgroundColor: palette.accent, color: palette.accentText }}
              >
                Готово
              </button>
            </div>
          </div>
        )}

        {/* 9. VERIFIED GUEST REVIEW MODAL */}
        {reviewModalOpen && (
          <div
            className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
            onClick={() => setReviewModalOpen(false)}
          >
            <div
              className="w-full max-w-[440px] rounded-3xl p-6 shadow-2xl"
              style={{
                backgroundColor: palette.surface,
                color: palette.text,
                border: `1px solid ${palette.border}`,
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-lg font-bold" style={{ color: palette.heading }}>
                  Отзыв о заказе
                </h3>
                <button
                  type="button"
                  onClick={() => setReviewModalOpen(false)}
                  aria-label="Закрыть"
                  className="flex h-8 w-8 items-center justify-center rounded-full"
                  style={{ backgroundColor: palette.surfaceMuted, color: palette.heading }}
                >
                  <CloseMarkIcon size={15} />
                </button>
              </div>
              <form onSubmit={submitGuestReview} className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    value={reviewOrderNumber}
                    onChange={(e) => setReviewOrderNumber(e.target.value)}
                    placeholder="Номер заказа (KR-1048)"
                    className="sf-input h-10 rounded-xl px-3 text-xs outline-none"
                    style={{ backgroundColor: palette.inputBg, border: `1px solid ${palette.border}`, color: palette.inputText }}
                  />
                  <input
                    type="text"
                    required
                    maxLength={4}
                    value={reviewPhoneLast4}
                    onChange={(e) => setReviewPhoneLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="Посл. 4 цифры тел."
                    className="sf-input h-10 rounded-xl px-3 text-xs outline-none"
                    style={{ backgroundColor: palette.inputBg, border: `1px solid ${palette.border}`, color: palette.inputText }}
                  />
                </div>
                <input
                  type="text"
                  value={reviewAuthorName}
                  onChange={(e) => setReviewAuthorName(e.target.value)}
                  placeholder="Ваше имя"
                  className="sf-input h-10 w-full rounded-xl px-3 text-xs outline-none"
                  style={{ backgroundColor: palette.inputBg, border: `1px solid ${palette.border}`, color: palette.inputText }}
                />
                <div className="flex items-center gap-1.5 py-1">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setReviewRating(star)}
                      className="p-1 transition-transform active:scale-90"
                      style={{ color: star <= reviewRating ? palette.accent : palette.muted }}
                    >
                      <StarIcon size={24} />
                    </button>
                  ))}
                </div>
                <textarea
                  rows={3}
                  required
                  value={reviewComment}
                  onChange={(e) => setReviewComment(e.target.value)}
                  placeholder="Расскажите, понравились ли роллы и доставка…"
                  className="sf-input w-full rounded-2xl p-3 text-xs outline-none"
                  style={{ backgroundColor: palette.inputBg, border: `1px solid ${palette.border}`, color: palette.inputText }}
                />
                {reviewError && (
                  <div className="rounded-xl bg-red-500/10 px-3 py-2 text-xs" style={{ color: palette.danger }}>
                    {reviewError}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={reviewSubmitting}
                  className="h-11 w-full rounded-full text-sm font-semibold disabled:opacity-50"
                  style={{ backgroundColor: palette.accent, color: palette.accentText }}
                >
                  {reviewSubmitting ? 'Публикуем…' : 'Опубликовать отзыв'}
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    </MantineProvider>
    </IconScope>
  );
}
