import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MantineProvider } from '@mantine/core';
import { usePlatform } from '../../context/PlatformContext';
import { useUnsavedChanges, useUnsavedChangesContext } from '../../context/UnsavedChangesContext';
import { IconScope } from '../../context/IconContext';
import { apiRequest, apiV1 } from '../../api/client';
import type {
  AddressSuggestion,
  CartCheckoutPolicy,
  CartRevalidateResponse,
  CustomerAddressRecord,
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
  PreorderSlotOption,
  Product,
  PublicTableContext,
  ReservationSettings,
  StorefrontConfig,
  StorefrontPersonalOfferCard,
  TableServiceCallType,
} from '../../types/domain';
import {
  buildCanonicalCartKey,
  DEFAULT_CART_CHECKOUT_POLICY,
  evaluatePromotions,
  describePromotionRule,
  normalizeSelections,
  resolveEffectiveModifierGroups,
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
import { CategoryCardItem } from './CategoryCardItem';
import { PromoCardItem, getPromoGridClass } from './PromoCardItem';
import { BrandNameLockup } from './BrandNameLockup';
import { ProductDetailPage } from './ProductDetailPage';
import { CartCheckoutDrawer, type CartBranchConflict } from './CartCheckoutDrawer';
import { StorefrontBottomNav } from './StorefrontBottomNav';
import { HistoryLoyaltyPage } from './HistoryLoyaltyPage';
import { isReservationsEffectivelyEnabled } from '../../utils/reservationSettings';
import { AddressAutocompleteInput } from './AddressAutocompleteInput';
import { UnifiedAddressModal, type UnifiedAddressFormValues } from './UnifiedAddressModal';
import { TableBookingModal } from './TableBookingModal';
import { AppIcon } from '../icons/AppIcon';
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

  if (cleanPath === '/' || cleanPath === '/index.html') {
    return { kind: 'home' };
  }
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
  if (cleanPath === '/aktsii' || cleanPath === '/promos') return { kind: 'promos' };
  if (cleanPath === '/cart') return { kind: 'cart' };
  if (cleanPath === '/profile' || cleanPath === '/history') return { kind: 'profile' };
  if (cleanPath.startsWith('/page/')) {
    const slug = decodeURIComponent(cleanPath.slice('/page/'.length));
    if (slug) return { kind: 'page', slug };
  }
  return { kind: 'not_found', path: cleanPath };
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
    case 'cart':
      return '/cart';
    case 'profile':
      return '/profile';
    case 'page':
      return `/page/${encodeURIComponent(route.slug)}`;
    case 'not_found':
      return route.path;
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
    brandSettings,
    bonusProgram,
    isHydratingPublic,
    notifySuccess,
    notifyInfo,
  } = usePlatform();

  const { isInstallable, isInstalled, install } = usePWAInstall();
  const { confirmIfDirty } = useUnsavedChangesContext();

  // Client-side storefront router
  const [route, setRoute] = useState<StorefrontViewRoute>(() =>
    parseStorefrontRoute(window.location.pathname, window.location.search),
  );

  const navigateStore = useCallback(
    (next: StorefrontViewRoute) => {
      confirmIfDirty(() => {
        setRoute(next);
        const url = routeToUrl(next);
        if (window.location.pathname + window.location.search !== url) {
          window.history.pushState({}, '', url);
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    },
    [confirmIfDirty],
  );

  useEffect(() => {
    const onPop = () => {
      if (!window.location.pathname.startsWith('/admin')) {
        setRoute(parseStorefrontRoute(window.location.pathname, window.location.search));
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // ARC-057: Resolve unknown storefront URLs against server 301/302 redirects and published CMS pages
  const [resolvingNotFound, setResolvingNotFound] = useState(false);
  useEffect(() => {
    if (route.kind !== 'not_found') return;
    let cancelled = false;
    setResolvingNotFound(true);
    apiV1
      .resolvePublicCmsRoute(route.path)
      .then(({ resolution }) => {
        if (cancelled) return;
        if (resolution.kind === 'redirect') {
          if (/^https?:\/\//i.test(resolution.toPath)) {
            window.location.replace(resolution.toPath);
            return;
          }
          window.history.replaceState({}, '', resolution.toPath);
          setRoute(parseStorefrontRoute(resolution.toPath, ''));
          return;
        }
        if (resolution.kind === 'page') {
          window.history.replaceState({}, '', `/page/${encodeURIComponent(resolution.page.slug)}`);
          setRoute({ kind: 'page', slug: resolution.page.slug });
        }
      })
      .catch(() => {
        // Keep 404 state on network/server error
      })
      .finally(() => {
        if (!cancelled) setResolvingNotFound(false);
      });
    return () => {
      cancelled = true;
    };
  }, [route]);

  // Live Design Studio Draft Preview mode (?preview=design-draft inside StorefrontDesignView iframe)
  const isDesignDraftPreview = useMemo(() => {
    if (typeof window === 'undefined') return false;
    try {
      return new URLSearchParams(window.location.search).get('preview') === 'design-draft';
    } catch {
      return false;
    }
  }, []);

  const [designDraftPreview, setDesignDraftPreview] = useState<{
    storefrontConfig?: StorefrontConfig;
    darkMode?: boolean;
    page?: 'home' | 'catalog' | 'promos' | 'cart' | 'profile';
  } | null>(null);

  useEffect(() => {
    if (!isDesignDraftPreview) return;
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      if (e.data?.type === 'restavo:design-draft-preview' && e.data?.payload) {
        const p = e.data.payload as {
          storefrontConfig?: StorefrontConfig;
          darkMode?: boolean;
          page?: 'home' | 'catalog' | 'promos' | 'cart' | 'profile';
        };
        setDesignDraftPreview(p);
        if (p.page) {
          if (p.page === 'cart') {
            if (window.innerWidth < 1024) {
              setCartOpen(false);
              setRoute({ kind: 'cart' });
            } else {
              setCartOpen(true);
            }
          } else {
            setCartOpen(false);
            setRoute({ kind: p.page });
          }
        }
      }
    };
    window.addEventListener('message', onMessage);
    try {
      window.parent?.postMessage({ type: 'restavo:design-preview-ready' }, window.location.origin);
    } catch {
      // ignore
    }
    return () => window.removeEventListener('message', onMessage);
  }, [isDesignDraftPreview]);

  const effectiveStorefrontConfig = useMemo(
    () => (isDesignDraftPreview && designDraftPreview?.storefrontConfig ? designDraftPreview.storefrontConfig : storefrontConfig),
    [isDesignDraftPreview, designDraftPreview?.storefrontConfig, storefrontConfig],
  );

  // Theme settings controlled by Super Admin (or Live Preview theme override)
  const themeSettings = useMemo(
    () => getEffectiveThemeSettings(effectiveStorefrontConfig),
    [effectiveStorefrontConfig],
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
    if (isDesignDraftPreview && typeof designDraftPreview?.darkMode === 'boolean') {
      return designDraftPreview.darkMode;
    }
    if (themeSettings.lightEnabled && !themeSettings.darkEnabled) return false;
    if (!themeSettings.lightEnabled && themeSettings.darkEnabled) return true;
    if (storeDarkPref !== null) return storeDarkPref;
    return themeSettings.defaultMode === 'dark';
  }, [isDesignDraftPreview, designDraftPreview?.darkMode, themeSettings, storeDarkPref]);

  const toggleStoreDark = () => {
    if (!canToggleTheme) return;
    if (typeof document !== 'undefined') {
      document.documentElement.classList.add('theme-switching');
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          document.documentElement.classList.remove('theme-switching');
        });
      });
    }
    const next = !storeDark;
    setStoreDarkPref(next);
    try {
      localStorage.setItem('restavo_store_dark_v1', next ? '1' : '0');
    } catch {
      // ignore
    }
  };

  const palette = useMemo(
    () => resolveStorefrontPalette(effectiveStorefrontConfig, storeDark),
    [effectiveStorefrontConfig, storeDark],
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
  const [searchQuery, setSearchQuery] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('q') || '';
    } catch {
      return '';
    }
  });
  useEffect(() => {
    if (route.kind !== 'catalog') return;
    try {
      const url = new URL(window.location.href);
      const trimmed = searchQuery.trim();
      if (trimmed) {
        if (url.searchParams.get('q') !== trimmed) {
          url.searchParams.set('q', trimmed);
          window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
        }
      } else if (url.searchParams.has('q')) {
        url.searchParams.delete('q');
        window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
      }
    } catch {
      // ignore
    }
  }, [route.kind, searchQuery]);
  const [catalogSort, setCatalogSort] = useState<'popular' | 'price_asc' | 'price_desc'>('popular');
  const [cartOpen, setCartOpen] = useState(false);
  const [addressModalOpen, setAddressModalOpen] = useState(false);
  const [editingAddressRecord, setEditingAddressRecord] = useState<CustomerAddressRecord | null>(null);

  const [capturedRefCode] = useState(() => {
    if (typeof window === 'undefined') return '';
    try {
      const sp = new URLSearchParams(window.location.search);
      return (sp.get('ref') ?? '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
    } catch {
      return '';
    }
  });

  // Favorites persisted in localStorage + cross-device synced when signed in (ARC-118)
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(FAVORITES_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  const guestTokenRef = useRef<string | null>(null);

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
    const activeToken = guestTokenRef.current;
    if (activeToken) {
      apiV1
        .toggleGuestFavorite(productId, activeToken)
        .then((res) => {
          setFavoriteIds(res.productIds);
          try {
            localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(res.productIds));
          } catch {
            // ignore
          }
        })
        .catch(() => {
          // keep optimistic local state
        });
    }
  }, []);

  // Cart state
  const [cart, setCart] = useState<CartLine[]>(() => {
    try {
      const raw = localStorage.getItem(CART_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as CartLine[];
      if (!Array.isArray(parsed)) return [];
      return parsed.map((line) => {
        const normalizedSel = normalizeSelections(line.selections);
        return {
          ...line,
          selections: normalizedSel,
          key: buildCanonicalCartKey(line.product.id, normalizedSel, line.variantId),
        };
      });
    } catch {
      return [];
    }
  });

  const [cartPolicy, setCartPolicy] = useState<CartCheckoutPolicy>(DEFAULT_CART_CHECKOUT_POLICY);
  const [serverRevalidation, setServerRevalidation] = useState<CartRevalidateResponse | null>(null);
  const [revalidatingCart, setRevalidatingCart] = useState(false);
  const [priceChangeConfirmed, setPriceChangeConfirmed] = useState(false);

  useEffect(() => {
    let active = true;
    apiV1
      .getPublicCartPolicy()
      .then((res) => {
        if (active && res.policy) setCartPolicy(res.policy);
      })
      .catch(() => {
        // fallback to default policy
      });
    return () => {
      active = false;
    };
  }, []);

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
  const [promoCode, setPromoCode] = useState(() => {
    if (typeof window === 'undefined') return '';
    try {
      const sp = new URLSearchParams(window.location.search);
      const raw = (sp.get('promo') ?? sp.get('promoCode') ?? '').trim().toUpperCase();
      return raw.replace(/[^A-Z0-9_-]/g, '').slice(0, 40);
    } catch {
      return '';
    }
  });
  const [utmAttribution] = useState<{ utmSource?: string; utmMedium?: string; utmCampaign?: string }>(() => {
    if (typeof window === 'undefined') return {};
    try {
      const sp = new URLSearchParams(window.location.search);
      const utmSource = sp.get('utm_source')?.trim().slice(0, 80) || undefined;
      const utmMedium = sp.get('utm_medium')?.trim().slice(0, 80) || undefined;
      const utmCampaign = sp.get('utm_campaign')?.trim().slice(0, 100) || undefined;
      return { utmSource, utmMedium, utmCampaign };
    } catch {
      return {};
    }
  });
  const [guestOfferKey] = useState<string>(() => {
    if (typeof window === 'undefined') return 'guest-ssr';
    try {
      const existing = window.localStorage.getItem('restavo_guest_key_v1');
      if (existing) return existing;
      const next = `gk-${Math.random().toString(36).slice(2, 12)}`;
      window.localStorage.setItem('restavo_guest_key_v1', next);
      return next;
    } catch {
      return 'guest-anon';
    }
  });
  const [personalOffers, setPersonalOffers] = useState<StorefrontPersonalOfferCard[]>([]);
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

  // Chapter 23 (ARC-170): Dine-In QR Table Service Context (?table=<token>)
  const [activeTableQr, setActiveTableQr] = useState<PublicTableContext | null>(null);
  const [tableCallSending, setTableCallSending] = useState<TableServiceCallType | null>(null);
  const [tableCallNotice, setTableCallNotice] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const sp = new URLSearchParams(window.location.search);
      const token = (sp.get('table') ?? '').trim();
      if (!token) return;
      apiV1
        .resolvePublicTableQr(token)
        .then((res) => {
          setActiveTableQr(res.table);
          setFulfillment('pickup');
          setPickupBranchId(res.table.branchId);
          setGuestComment((prev) =>
            prev.trim() ? prev : `Стол №${res.table.tableNumber} (${res.table.zoneName})`,
          );
        })
        .catch(() => {
          // ignore invalid/inactive table token
        });
    } catch {
      // ignore
    }
  }, []);

  const handleSendTableCall = useCallback(
    async (callType: TableServiceCallType) => {
      if (!activeTableQr) return;
      setTableCallSending(callType);
      try {
        const res = await apiV1.sendPublicTableCall(activeTableQr.qrToken, { callType });
        setActiveTableQr((prev) =>
          prev
            ? {
                ...prev,
                activeCallTypes: Array.from(new Set([...prev.activeCallTypes, callType])),
              }
            : prev,
        );
        const label =
          callType === 'waiter'
            ? 'Официант уже идёт к вашему столу'
            : callType === 'bill'
              ? 'Запрос на счёт передан персоналу'
              : 'Запрос на приборы передан персоналу';
        setTableCallNotice(res.deduplicated ? `${label} (запрос уже в работе)` : label);
      } catch {
        setTableCallNotice('Не удалось отправить вызов — попробуйте чуть позже.');
      } finally {
        setTableCallSending(null);
      }
    },
    [activeTableQr],
  );

  // Chapter 25: Online Table Booking Modal
  const [bookingModalOpen, setBookingModalOpen] = useState(false);
  const [reservationSettings, setReservationSettings] = useState<ReservationSettings | null>(() => {
    if (typeof window === 'undefined') return null;
    const ssr = (
      window as unknown as { __RESTAVO_BOOTSTRAP__?: { reservationSettings?: ReservationSettings | null } }
    ).__RESTAVO_BOOTSTRAP__?.reservationSettings;
    return ssr ?? null;
  });

  useEffect(() => {
    let cancelled = false;
    apiV1
      .getPublicReservationSettings()
      .then((res) => {
        if (!cancelled && res.settings) setReservationSettings(res.settings);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const reservationsEnabled = useMemo(
    () => isReservationsEffectivelyEnabled(reservationSettings, branches),
    [reservationSettings, branches],
  );

  useEffect(() => {
    if (!reservationsEnabled && bookingModalOpen) {
      setBookingModalOpen(false);
    }
  }, [reservationsEnabled, bookingModalOpen]);

  const openCartAdaptive = useCallback(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setCartOpen(false);
      navigateStore({ kind: 'cart' });
    } else {
      setCartOpen(true);
    }
  }, [navigateStore]);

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
  useUnsavedChanges(
    'storefront_review_form',
    reviewModalOpen && Boolean(reviewComment.trim() || reviewAuthorName.trim()),
    'Форма отзыва о заказе',
  );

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

  const [serverPreorderSlots, setServerPreorderSlots] = useState<PreorderSlotOption[] | null>(null);

  const loadServerPreorderSlots = useCallback(async (branchIdToLoad: string) => {
    if (!branchIdToLoad) return;
    try {
      const res = await apiRequest<{ slots: PreorderSlotOption[] }>(
        `/api/public/branches/${encodeURIComponent(branchIdToLoad)}/slots`,
      );
      if (Array.isArray(res.slots)) {
        setServerPreorderSlots(res.slots);
      }
    } catch {
      // keep fallback slots if offline
    }
  }, []);

  useEffect(() => {
    if (!activeBranch?.id) {
      setServerPreorderSlots(null);
      return;
    }
    void loadServerPreorderSlots(activeBranch.id);
  }, [activeBranch?.id, fulfillment, guestAddress, loadServerPreorderSlots]);

  const preorderSlots = useMemo(
    () => serverPreorderSlots ?? (activeBranch ? generatePreorderSlots(activeBranch) : []),
    [serverPreorderSlots, activeBranch],
  );

  // Unified saved addresses (PostgreSQL for signed-in users; localStorage session list for guests)
  const [guestLocalAddresses, setGuestLocalAddresses] = useState<CustomerAddressRecord[]>(() => {
    try {
      const raw = localStorage.getItem('restavo_guest_local_addresses_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [addressModalSaving, setAddressModalSaving] = useState(false);
  const [addressModalError, setAddressModalError] = useState<string | null>(null);
  const [guestAuthHydrated, setGuestAuthHydrated] = useState(() => !guestToken);

  useEffect(() => {
    if (!guestToken) {
      setGuestAuthHydrated(true);
    } else if (guestProfile) {
      setGuestAuthHydrated(true);
    }
  }, [guestToken, guestProfile]);

  const savedAddresses = useMemo<CustomerAddressRecord[]>(() => {
    if (guestProfile) {
      return guestProfile.addresses ?? [];
    }
    return guestLocalAddresses;
  }, [guestProfile, guestLocalAddresses]);

  // Auto-select default saved address on load so user never re-types it
  useEffect(() => {
    if (savedAddresses.length === 0) return;
    const def = savedAddresses.find((a) => a.isDefault) ?? savedAddresses[0];
    if (!guestAddress.trim() && def) {
      setSelectedAddressId(def.id);
      setGuestAddress(def.address);
      if (typeof def.lat === 'number' && typeof def.lon === 'number') {
        setGuestCoords({ lat: def.lat, lon: def.lon });
      }
    }
  }, [savedAddresses, guestAddress]);

  const handleSelectSavedAddressRecord = useCallback(
    (addr: CustomerAddressRecord) => {
      setSelectedAddressId(addr.id);
      setGuestAddress(addr.address);
      setFulfillment('delivery');
      if (typeof addr.lat === 'number' && typeof addr.lon === 'number') {
        setGuestCoords({ lat: addr.lat, lon: addr.lon });
      } else {
        setGuestCoords({ lat: null, lon: null });
      }
      const extraParts = [
        addr.entrance ? `под. ${addr.entrance}` : '',
        addr.apartment ? `кв. ${addr.apartment}` : '',
        addr.intercom ? `дом. ${addr.intercom}` : '',
        addr.floor ? `эт. ${addr.floor}` : '',
        addr.comment ? addr.comment : '',
      ].filter(Boolean);
      if (extraParts.length > 0 && !guestComment.trim()) {
        setGuestComment(extraParts.join(', '));
      }
      if (guestToken && guestProfile) {
        apiV1
          .updateGuestAddress(addr.id, { isDefault: true }, guestToken)
          .then(() => refreshGuestProfile())
          .catch(() => {});
      }
    },
    [guestToken, guestProfile, guestComment],
  );

  const handleSaveUnifiedAddress = async (values: UnifiedAddressFormValues) => {
    setAddressModalSaving(true);
    setAddressModalError(null);
    try {
      const extraParts = [
        values.entrance ? `под. ${values.entrance}` : '',
        values.apartment ? `кв. ${values.apartment}` : '',
        values.intercom ? `дом. ${values.intercom}` : '',
        values.floor ? `эт. ${values.floor}` : '',
        values.comment ? values.comment : '',
      ].filter(Boolean);

      if (editingAddressRecord) {
        if (guestToken && guestProfile) {
          const res = await apiV1.updateGuestAddress(
            editingAddressRecord.id,
            {
              address: values.address,
              apartment: values.apartment,
              entrance: values.entrance,
              floor: values.floor,
              intercom: values.intercom,
              comment: values.comment,
            },
            guestToken,
          );
          await refreshGuestProfile();
          if (selectedAddressId === editingAddressRecord.id || res.address.isDefault) {
            setSelectedAddressId(res.address.id);
            setGuestAddress(values.address);
            setGuestCoords({ lat: values.lat ?? null, lon: values.lon ?? null });
            if (extraParts.length > 0) setGuestComment(extraParts.join(', '));
          }
        } else {
          setGuestLocalAddresses((prev) => {
            const next = prev.map((a) =>
              a.id === editingAddressRecord.id
                ? {
                    ...a,
                    address: values.address,
                    apartment: values.apartment,
                    entrance: values.entrance,
                    floor: values.floor,
                    intercom: values.intercom,
                    comment: values.comment,
                    lat: values.lat ?? a.lat ?? null,
                    lon: values.lon ?? a.lon ?? null,
                    updatedAt: new Date().toISOString(),
                  }
                : a,
            );
            try {
              localStorage.setItem('restavo_guest_local_addresses_v1', JSON.stringify(next));
            } catch {
              // ignore
            }
            return next;
          });
          if (selectedAddressId === editingAddressRecord.id || editingAddressRecord.isDefault) {
            setGuestAddress(values.address);
            setGuestCoords({ lat: values.lat ?? null, lon: values.lon ?? null });
            if (extraParts.length > 0) setGuestComment(extraParts.join(', '));
          }
        }
        setEditingAddressRecord(null);
        setAddressModalOpen(false);
        return;
      }

      if (guestToken && guestProfile) {
        const res = await apiV1.createGuestAddress(
          {
            label: 'Адрес доставки',
            address: values.address,
            apartment: values.apartment,
            entrance: values.entrance,
            floor: values.floor,
            intercom: values.intercom,
            comment: values.comment,
            isDefault: true,
          },
          guestToken,
        );
        await refreshGuestProfile();
        setSelectedAddressId(res.address.id);
      } else {
        const localRec: CustomerAddressRecord = {
          id: `local_addr_${Date.now().toString(36)}`,
          customerId: 'guest',
          label: 'Адрес доставки',
          address: values.address,
          apartment: values.apartment,
          entrance: values.entrance,
          floor: values.floor,
          intercom: values.intercom,
          comment: values.comment,
          lat: values.lat ?? null,
          lon: values.lon ?? null,
          isDefault: true,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        setGuestLocalAddresses((prev) => {
          const next = [
            localRec,
            ...prev.filter((a) => a.address !== values.address).map((a) => ({ ...a, isDefault: false })),
          ].slice(0, 10);
          try {
            localStorage.setItem('restavo_guest_local_addresses_v1', JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
        setSelectedAddressId(localRec.id);
      }

      setGuestAddress(values.address);
      setGuestCoords({ lat: values.lat ?? null, lon: values.lon ?? null });
      if (extraParts.length > 0) {
        setGuestComment(extraParts.join(', '));
      }
      setFulfillment('delivery');
      setAddressModalOpen(false);
    } catch (err) {
      setAddressModalError(err instanceof Error ? err.message : 'Не удалось сохранить адрес.');
    } finally {
      setAddressModalSaving(false);
    }
  };

  const handleDeleteSavedAddressRecord = useCallback(
    async (addressId: string) => {
      if (guestToken && guestProfile) {
        const res = await apiV1.deleteGuestAddress(addressId, guestToken);
        await refreshGuestProfile();
        const remaining = res.addresses ?? [];
        if (selectedAddressId === addressId) {
          const next = remaining[0];
          if (next) {
            setSelectedAddressId(next.id);
            setGuestAddress(next.address);
            setGuestCoords({ lat: next.lat ?? null, lon: next.lon ?? null });
          } else {
            setSelectedAddressId('');
            setGuestAddress('');
            setGuestCoords({ lat: null, lon: null });
          }
        }
      } else {
        setGuestLocalAddresses((prev) => {
          const remaining = prev.filter((a) => a.id !== addressId);
          if (remaining.length > 0 && !remaining.some((a) => a.isDefault)) {
            remaining[0] = { ...remaining[0], isDefault: true };
          }
          try {
            localStorage.setItem('restavo_guest_local_addresses_v1', JSON.stringify(remaining));
          } catch {
            // ignore storage errors
          }
          if (selectedAddressId === addressId) {
            const next = remaining[0];
            if (next) {
              setSelectedAddressId(next.id);
              setGuestAddress(next.address);
              setGuestCoords({ lat: next.lat ?? null, lon: next.lon ?? null });
            } else {
              setSelectedAddressId('');
              setGuestAddress('');
              setGuestCoords({ lat: null, lon: null });
            }
          }
          return remaining;
        });
      }
      notifyInfo('Адрес удалён');
    },
    [guestToken, guestProfile, selectedAddressId, notifyInfo],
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
      return resolveEffectiveModifierGroups(p, cat, modifierGroups);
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
      if (groups.some((g) => g.type === 'single_required' || g.minSelect > 0)) {
        handleOpenProduct(product);
        return;
      }
      const unitPrice = getProductPrice(product);
      const key = buildCanonicalCartKey(product.id, {});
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
      variantId?: string;
      quantity: number;
      unitPrice: number;
      selections: SelectedModifiersMap;
      modifierLabels: string[];
      unitWeightGrams?: number;
      unitKcal?: number;
      missingNutritionData?: boolean;
      allergenWarnings?: string[];
    }) => {
      const normalizedSel = normalizeSelections(input.selections);
      const key = buildCanonicalCartKey(input.product.id, normalizedSel, input.variantId);
      setCart((prev) => {
        const idx = prev.findIndex((c) => c.key === key);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = {
            ...next[idx],
            quantity: next[idx].quantity + input.quantity,
            unitPrice: input.unitPrice,
            modifierLabels: input.modifierLabels,
          };
          return next;
        }
        return [
          ...prev,
          {
            key,
            product: input.product,
            variantId: input.variantId,
            quantity: input.quantity,
            unitPrice: input.unitPrice,
            selections: normalizedSel,
            modifierLabels: input.modifierLabels,
            unitWeightGrams: input.unitWeightGrams,
            unitKcal: input.unitKcal,
            missingNutritionData: input.missingNutritionData,
            allergenWarnings: input.allergenWarnings,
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

  // Live server-side cart revalidation whenever cart opens or branch/items change (ARC-090)
  useEffect(() => {
    if (!cartOpen || cart.length === 0 || !effectiveBranchId) {
      if (cart.length === 0) {
        setServerRevalidation(null);
        setPriceChangeConfirmed(false);
      }
      return;
    }
    let cancelled = false;
    setRevalidatingCart(true);
    setPriceChangeConfirmed(false);
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiV1.revalidateCart({
          branchId: effectiveBranchId,
          fulfillment,
          items: cart.map((line) => ({
            cartKey: line.key,
            productId: line.product.id,
            variantId: line.variantId,
            quantity: line.quantity,
            expectedUnitPrice: line.unitPrice,
            selections: line.selections,
          })),
        });
        if (!cancelled) {
          setServerRevalidation(res);
          if (res.policy) setCartPolicy(res.policy);
        }
      } catch {
        // graceful local fallback
      } finally {
        if (!cancelled) setRevalidatingCart(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [cartOpen, cart, effectiveBranchId, fulfillment]);

  const handleApplyServerRevalidation = useCallback(() => {
    if (!serverRevalidation) return;
    const diffByKey = new Map(serverRevalidation.items.map((it) => [it.cartKey, it]));
    setCart((prev) => {
      const merged = new Map<string, CartLine>();
      for (const line of prev) {
        const diff = diffByKey.get(line.key);
        if (diff?.blocking) continue;
        const freshProd = products.find((p) => p.id === line.product.id) ?? line.product;
        const nextKey = diff?.canonicalKey ?? line.key;
        const updatedLine: CartLine = {
          ...line,
          key: nextKey,
          product: freshProd,
          unitPrice: diff ? diff.currentUnitPrice : line.unitPrice,
          selections: diff ? diff.normalizedSelections : line.selections,
          modifierLabels: diff ? diff.modifierLabels : line.modifierLabels,
          unitWeightGrams: diff?.unitWeightGrams ?? line.unitWeightGrams,
          unitKcal: diff?.unitKcal ?? line.unitKcal,
          missingNutritionData: diff?.missingNutritionData ?? line.missingNutritionData,
          allergenWarnings: diff?.allergenWarnings ?? line.allergenWarnings,
        };
        const existing = merged.get(nextKey);
        if (existing) {
          merged.set(nextKey, { ...existing, quantity: existing.quantity + updatedLine.quantity });
        } else {
          merged.set(nextKey, updatedLine);
        }
      }
      return Array.from(merged.values());
    });
    setPriceChangeConfirmed(true);
    notifyInfo('Корзина синхронизирована с актуальным меню и ценами филиала');
  }, [serverRevalidation, products, notifyInfo]);

  const handleResolveCartConflicts = useCallback(() => {
    if (serverRevalidation) {
      handleApplyServerRevalidation();
      return;
    }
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
  }, [serverRevalidation, handleApplyServerRevalidation, cartConflict, products, getProductPrice, notifyInfo]);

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

  // ARC-104: Load personalized & public storefront offers with cart progress bars
  useEffect(() => {
    let cancelled = false;
    apiV1
      .getPublicOffers({
        branchId: effectiveBranchId || undefined,
        guestKey: guestOfferKey,
        cartSubtotal: subtotal,
        guestToken: guestToken ?? undefined,
      })
      .then((res) => {
        if (!cancelled) setPersonalOffers(res.offers ?? []);
      })
      .catch(() => {
        // Non-blocking storefront enhancement
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveBranchId, guestOfferKey, subtotal, guestToken]);

  const handleDismissPersonalOffer = useCallback(
    async (offerKey: string) => {
      setPersonalOffers((prev) => prev.filter((o) => o.offerKey !== offerKey));
      try {
        await apiV1.dismissPublicOffer(offerKey, {
          guestKey: guestOfferKey,
          guestToken: guestToken ?? undefined,
        });
      } catch {
        // Keep dismissed locally for current session
      }
    },
    [guestOfferKey, guestToken],
  );
  const maxRedeemableBonus = useMemo(() => {
    if (!bonusProgram.enabled || !guestProfile || foodAfterDiscount <= 0) return 0;
    const cap = Math.floor((foodAfterDiscount * bonusProgram.maxPayPercent) / 100);
    return Math.max(0, Math.min(guestProfile.customer.bonusBalance, cap));
  }, [bonusProgram.enabled, bonusProgram.maxPayPercent, guestProfile, foodAfterDiscount]);

  const appliedBonusSpend = useBonuses ? maxRedeemableBonus : 0;
  const total = Math.max(0, foodAfterDiscount - appliedBonusSpend + deliveryFee);

  const checkoutBlockReason = useMemo(() => {
    if (serverRevalidation?.hasBlockingIssues) {
      return 'В корзине есть недоступные позиции или опции — обновите состав корзины';
    }
    if (serverRevalidation?.requiresPriceConfirmation && !priceChangeConfirmed) {
      return 'Подтвердите обновлённые цены филиала перед оформлением заказа';
    }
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
  }, [
    serverRevalidation,
    priceChangeConfirmed,
    cartConflict,
    branchAvailability,
    deliveryTiming,
    selectedPreorderSlot,
    fulfillment,
    guestAddress,
    deliveryCheck,
  ]);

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

  useEffect(() => {
    guestTokenRef.current = guestToken;
    if (!guestToken) return;
    let cancelled = false;
    apiV1
      .syncGuestFavorites(favoriteIds, guestToken, 'merge')
      .then((res) => {
        if (cancelled) return;
        setFavoriteIds(res.productIds);
        try {
          localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(res.productIds));
        } catch {
          // ignore
        }
      })
      .catch(() => {
        // ignore
      });
    return () => {
      cancelled = true;
    };
    // Sync once whenever guest signs in / token changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guestToken]);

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

  const handleGuestSignOut = async (allDevices = false) => {
    const tokenToRevoke = guestToken;
    setGuestToken(null);
    setGuestProfile(null);
    setSelectedAddressId('');
    setUseBonuses(false);
    if (tokenToRevoke) {
      try {
        await apiV1.logoutGuest(tokenToRevoke, allDevices);
      } catch {
        // ignore network errors on logout
      }
    }
    notifyInfo(allDevices ? 'Все сессии завершены' : 'Вы вышли из профиля');
  };

  const handleRepeatOrder = async (ord: GuestOrderSummary) => {
    try {
      const res = await apiV1.repeatOrderCart(
        {
          orderId: ord.id,
          orderNumber: ord.orderNumber,
          branchId: effectiveBranchId || undefined,
        },
        guestToken,
      );

      if (res.restoredItems.length > 0) {
        setCart((prev) => {
          const next = [...prev];
          for (const item of res.restoredItems) {
            const prod = products.find((p) => p.id === item.productId);
            if (!prod) continue;
            const idx = next.findIndex((c) => c.key === item.canonicalKey);
            if (idx >= 0) {
              next[idx] = {
                ...next[idx],
                quantity: next[idx].quantity + item.quantity,
                unitPrice: item.unitPrice,
                selections: item.selections,
                modifierLabels: item.modifierLabels,
              };
            } else {
              next.push({
                key: item.canonicalKey,
                product: prod,
                variantId: item.variantId,
                quantity: item.quantity,
                unitPrice: item.unitPrice,
                selections: item.selections,
                modifierLabels: item.modifierLabels,
                unitWeightGrams: item.unitWeightGrams,
                unitKcal: item.unitKcal,
                missingNutritionData: item.missingNutritionData,
                allergenWarnings: item.allergenWarnings,
              });
            }
          }
          return next;
        });
      }

      if (res.conflicts.length > 0) {
        notifyInfo(
          `Заказ ${ord.orderNumber}: есть изменения`,
          res.conflicts.map((c) => c.message).slice(0, 2).join(' '),
        );
      } else if (res.restoredItems.length > 0) {
        notifySuccess(`Заказ ${ord.orderNumber} точно восстановлен в корзине`);
      } else {
        notifyInfo('Позиции из этого заказа сейчас недоступны в выбранном филиале');
      }
      if (res.restoredItems.length > 0) {
        setCartOpen(true);
      }
    } catch {
      notifyInfo('Не удалось восстановить прошлый заказ. Проверьте состав вручную.');
    }
  };

  // Order submission via unified Quote -> Holds -> Idempotent Confirm pipeline (ARC-115)
  const submitPublicOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cart.length === 0 || checkoutBlockReason) return;
    setCheckoutError(null);
    setSubmitting(true);
    trackFunnel('checkout_start');

    try {
      const idempotencyKey =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `chk-${crypto.randomUUID()}`
          : `chk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

      const quoteRes = await apiV1.createCheckoutQuote(
        {
          branchId: fulfillment === 'pickup' ? effectiveBranchId : effectiveBranchId || undefined,
          fulfillment,
          address: fulfillment === 'delivery' ? guestAddress : undefined,
          lat: fulfillment === 'delivery' ? guestCoords.lat ?? undefined : undefined,
          lon: fulfillment === 'delivery' ? guestCoords.lon ?? undefined : undefined,
          promoCode: promoCode.trim() || undefined,
          paymentMethod,
          bonusToSpend: appliedBonusSpend,
          preorderSlot:
            deliveryTiming === 'preorder' && selectedPreorderSlot ? selectedPreorderSlot : undefined,
          customerPhone: guestPhone,
          sourceChannel: 'web',
          items: cart.map((c) => ({
            productId: c.product.id,
            variantId: c.variantId,
            quantity: c.quantity,
            selections: c.selections,
          })),
        },
        guestToken,
      );

      const res = await apiV1.confirmCheckout(
        {
          quoteId: quoteRes.quote.quoteId,
          quoteHash: quoteRes.quote.quoteHash,
          customerName: guestName,
          customerPhone: guestPhone,
          address: fulfillment === 'delivery' ? guestAddress : undefined,
          comment: guestComment || undefined,
          paymentMethod,
          utmSource: utmAttribution.utmSource,
          utmMedium: utmAttribution.utmMedium,
          utmCampaign: utmAttribution.utmCampaign,
        },
        { idempotencyKey, guestToken },
      );

      setLastReceipt({
        id: res.order.id,
        orderNumber: res.order.orderNumber,
        status: res.order.status,
        paymentStatus: res.order.paymentStatus,
        paymentMethod: res.order.paymentMethod,
        subtotal: res.order.subtotal,
        discountAmount: res.order.discountAmount,
        bonusSpent: res.order.bonusSpent,
        deliveryFee: res.order.deliveryFee,
        total: res.order.total,
        preorderSlot: res.order.preorderSlot,
        appliedPromoTitle: res.order.appliedPromoTitle,
        createdAt: res.order.createdAt,
      });
      setCart([]);
      setGuestComment('');
      setUseBonuses(false);
      if (guestToken) refreshGuestProfile(guestToken);
      if (res.isZeroAmount) {
        notifySuccess(
          `Заказ ${res.order.orderNumber} подтверждён за 0 ₽`,
          'Полностью оплачен скидкой/бонусами и сразу передан на кухню',
        );
      } else if (res.paymentSession) {
        setActivePaymentSession(res.paymentSession);
      } else {
        notifySuccess(`Заказ ${res.order.orderNumber} принят`, 'Передан на ближайшую кухню');
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Не удалось оформить заказ';
      setCheckoutError(errMsg);
      const errCode = (err as { code?: string } | null)?.code;
      if (
        errCode === 'INVALID_PREORDER_SLOT' ||
        errCode === 'PREORDER_SLOT_FULL' ||
        /слот|интервал/i.test(errMsg)
      ) {
        if (effectiveBranchId) {
          void loadServerPreorderSlots(effectiveBranchId);
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecoverPaymentSession = async () => {
    if (!lastReceipt) return;
    try {
      const last4 = guestPhone.replace(/\D/g, '').slice(-4);
      const res = await apiV1.getOrderPaymentSession(lastReceipt.orderNumber, {
        phoneLast4: last4.length === 4 ? last4 : undefined,
        guestToken,
      });
      if (res.paymentSession) {
        setActivePaymentSession(res.paymentSession);
      } else {
        notifyInfo('Оплата не требуется', 'Заказ уже оплачен или оформлен с оплатой при получении');
      }
    } catch (err) {
      notifyInfo('Не удалось открыть оплату', err instanceof Error ? err.message : '');
    }
  };

  const handleSwitchReceiptPaymentMethod = async (nextMethod: PaymentMethod) => {
    if (!lastReceipt) return;
    try {
      const last4 = guestPhone.replace(/\D/g, '').slice(-4);
      const res = await apiV1.switchOrderPaymentMethod(
        lastReceipt.orderNumber,
        {
          paymentMethod: nextMethod,
          phoneLast4: last4.length === 4 ? last4 : undefined,
        },
        guestToken,
      );
      setLastReceipt((prev) =>
        prev
          ? {
              ...prev,
              paymentMethod: res.order.paymentMethod,
              paymentStatus: res.order.paymentStatus,
            }
          : null,
      );
      if (res.paymentSession) {
        setActivePaymentSession(res.paymentSession);
      } else {
        setActivePaymentSession(null);
        notifySuccess('Способ оплаты изменён', 'Заказ переведён на оплату при получении и передан на кухню');
      }
    } catch (err) {
      notifyInfo('Не удалось сменить способ оплаты', err instanceof Error ? err.message : '');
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

  // Server-driven recommendation engines (ARC-079): cart, similar, related — zero hardcoded price thresholds
  const [serverCartRecIds, setServerCartRecIds] = useState<string[]>([]);
  const [serverSimilarRecIds, setServerSimilarRecIds] = useState<string[]>([]);
  const [serverRelatedRecIds, setServerRelatedRecIds] = useState<string[]>([]);

  const cartProductIdsKey = useMemo(
    () =>
      Array.from(new Set(cart.map((c) => c.product.id)))
        .sort()
        .join(','),
    [cart],
  );

  useEffect(() => {
    let cancelled = false;
    const cartProductIds = cartProductIdsKey ? cartProductIdsKey.split(',').filter(Boolean) : [];
    apiV1
      .getPublicRecommendations({
        kind: 'cart',
        cartProductIds,
        branchId: activeBranch?.id,
      })
      .then((res) => {
        if (!cancelled) {
          setServerCartRecIds(res.items.map((item) => item.productId));
        }
      })
      .catch(() => {
        if (!cancelled) setServerCartRecIds([]);
      });
    return () => {
      cancelled = true;
    };
  }, [cartProductIdsKey, activeBranch?.id]);

  // Upsells for cart drawer (driven by independent `cart` recommendation engine)
  const upsellProducts = useMemo(() => {
    const inCartIds = new Set(cart.map((c) => c.product.id));
    const productById = new Map(products.map((p) => [p.id, p]));
    const resolved: Product[] = [];
    const seen = new Set<string>();

    for (const id of serverCartRecIds) {
      const p = productById.get(id);
      if (p && !inCartIds.has(p.id) && !seen.has(p.id) && isProductAvailable(p)) {
        seen.add(p.id);
        resolved.push(p);
      }
    }
    if (resolved.length >= 4) return resolved.slice(0, 6);

    for (const c of cart) {
      for (const upId of c.product.upsellProductIds ?? []) {
        const p = productById.get(upId);
        if (p && !inCartIds.has(p.id) && !seen.has(p.id) && isProductAvailable(p)) {
          seen.add(p.id);
          resolved.push(p);
        }
      }
    }
    if (resolved.length >= 4) return resolved.slice(0, 4);

    const popularFallback = [...products]
      .filter((p) => !inCartIds.has(p.id) && !seen.has(p.id) && isProductAvailable(p))
      .sort((a, b) => (b.popularityScore ?? 0) - (a.popularityScore ?? 0));
    return [...resolved, ...popularFallback].slice(0, 4);
  }, [cart, products, serverCartRecIds, isProductAvailable]);

  // Derived data for Home / Catalog / Favorites / Promos / Product page
  const activeBanner =
    effectiveStorefrontConfig.banners.find((b) => b.active) ?? effectiveStorefrontConfig.banners[0];
  const productCardVariant = effectiveStorefrontConfig.productCardVariant ?? 'editorial_classic';
  const categoryCardVariant = effectiveStorefrontConfig.categoryCardVariant ?? 'photo_overlay';
  const promosPageConfig = effectiveStorefrontConfig.promosPageConfig ?? {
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

  useEffect(() => {
    if (!currentProduct) {
      setServerSimilarRecIds([]);
      setServerRelatedRecIds([]);
      return;
    }
    let cancelled = false;
    Promise.all([
      apiV1.getPublicRecommendations({
        kind: 'similar',
        productId: currentProduct.id,
        branchId: activeBranch?.id,
      }),
      apiV1.getPublicRecommendations({
        kind: 'related',
        productId: currentProduct.id,
        branchId: activeBranch?.id,
      }),
    ])
      .then(([similarRes, relatedRes]) => {
        if (cancelled) return;
        setServerSimilarRecIds(similarRes.items.map((item) => item.productId));
        setServerRelatedRecIds(relatedRes.items.map((item) => item.productId));
      })
      .catch(() => {
        if (cancelled) return;
        setServerSimilarRecIds([]);
        setServerRelatedRecIds([]);
      });
    return () => {
      cancelled = true;
    };
  }, [currentProduct?.id, activeBranch?.id]);

  const currentProductRelated = useMemo(() => {
    if (!currentProduct) return [];
    const productById = new Map(products.map((p) => [p.id, p]));
    const resolved: Product[] = [];
    const seen = new Set<string>([currentProduct.id]);

    for (const id of [...serverRelatedRecIds, ...serverSimilarRecIds]) {
      const p = productById.get(id);
      if (p && !seen.has(p.id) && isProductAvailable(p)) {
        seen.add(p.id);
        resolved.push(p);
      }
    }
    if (resolved.length >= 4) return resolved.slice(0, 6);

    const upsells = (currentProduct.upsellProductIds ?? [])
      .map((id) => productById.get(id))
      .filter((p): p is Product => Boolean(p && !seen.has(p.id)));
    for (const p of upsells) {
      seen.add(p.id);
      resolved.push(p);
    }

    const sameCat = products.filter(
      (p) => p.categoryId === currentProduct.categoryId && !seen.has(p.id),
    );
    return [...resolved, ...sameCat].slice(0, 4);
  }, [currentProduct, products, serverRelatedRecIds, serverSimilarRecIds, isProductAvailable]);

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

  const brandTitle = effectiveStorefrontConfig.brandName || brandSettings.brandName || 'Kuro & Rice';
  const brandSubtitle = effectiveStorefrontConfig.brandTagline || 'Свежие роллы и боулы с доставкой';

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

  const getCollectionLayout = (
    layout: { displayMode?: 'grid' | 'carousel' | 'list'; columnsDesktop?: number; columnsMobile?: number } | undefined,
    defaultDesktop: number,
  ): { containerClass: string; itemClass: string } => {
    const mode = layout?.displayMode ?? 'grid';
    const dCols = layout?.columnsDesktop ?? defaultDesktop;
    const mCols = layout?.columnsMobile ?? 2;

    if (mode === 'list') {
      return { containerClass: 'grid grid-cols-1 gap-3', itemClass: '' };
    }
    if (mode === 'carousel') {
      const desktopWidthMap: Record<number, string> = {
        1: 'lg:w-[88%]',
        2: 'lg:w-[47%]',
        3: 'lg:w-[31.5%]',
        4: 'lg:w-[23.5%]',
        5: 'lg:w-[18.8%]',
        6: 'lg:w-[15.5%]',
      };
      const mobileWidthMap: Record<number, string> = {
        1: 'w-[82%]',
        2: 'w-[46%]',
        3: 'w-[31%]',
      };
      return {
        containerClass: 'flex gap-3.5 overflow-x-auto pb-2 snap-x snap-mandatory',
        itemClass: `shrink-0 snap-start ${mobileWidthMap[mCols] ?? 'w-[46%]'} sm:w-[38%] ${desktopWidthMap[dCols] ?? 'lg:w-[23.5%]'}`,
      };
    }
    const mobileGridMap: Record<number, string> = {
      1: 'grid-cols-1',
      2: 'grid-cols-2',
      3: 'grid-cols-3',
    };
    const desktopGridMap: Record<number, string> = {
      1: 'md:grid-cols-1',
      2: 'md:grid-cols-2',
      3: 'md:grid-cols-3',
      4: 'md:grid-cols-3 lg:grid-cols-4',
      5: 'md:grid-cols-3 lg:grid-cols-5',
      6: 'md:grid-cols-4 lg:grid-cols-6',
    };
    return {
      containerClass: `grid gap-3.5 sm:gap-4 ${mobileGridMap[mCols] ?? 'grid-cols-2'} ${desktopGridMap[dCols] ?? 'md:grid-cols-3 lg:grid-cols-4'}`,
      itemClass: '',
    };
  };

  const renderProductGrid = (
    items: Product[],
    layout?: { displayMode?: 'grid' | 'carousel' | 'list'; columnsDesktop?: number; columnsMobile?: number },
  ) => {
    const isHorizontalSplit = productCardVariant === 'split_horizontal';
    const { containerClass, itemClass } = isHorizontalSplit
      ? { containerClass: 'grid grid-cols-1 gap-3.5 md:grid-cols-2', itemClass: '' }
      : getCollectionLayout(layout, 4);
    return (
      <div className={containerClass}>
        {items.map((product) => {
          const groups = getProductModifierGroups(product);
          const hasRequired = groups.some((g) => g.type === 'single_required');
          const card = (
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
          return itemClass ? (
            <div key={product.id} className={itemClass}>
              {card}
            </div>
          ) : (
            card
          );
        })}
      </div>
    );
  };

  const activeNavStyle = effectiveStorefrontConfig.activeNavStyle ?? 'underline_glow';
  const showDesktopFooter = effectiveStorefrontConfig.showDesktopFooter !== false;
  const hiddenSectionSet = useMemo(
    () => new Set<string>(effectiveStorefrontConfig.hiddenSections ?? []),
    [effectiveStorefrontConfig.hiddenSections],
  );
  const isSectionVisible = (sectionKey: string) => !hiddenSectionSet.has(sectionKey);

  const activeNavTab =
    route.kind === 'catalog' || route.kind === 'product'
      ? 'catalog'
      : route.kind === 'promos'
        ? 'promos'
        : route.kind === 'favorites'
          ? 'favorites'
          : route.kind === 'profile'
            ? 'profile'
            : 'home';

  const renderCategorySection = () => {
    const gridClass =
      categoryCardVariant === 'horizontal_banner' || categoryCardVariant === 'duotone_strip'
        ? 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3'
        : categoryCardVariant === 'compact_chip' || categoryCardVariant === 'floating_pill' || categoryCardVariant === 'minimal_text_badge'
          ? 'grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4'
          : 'grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4';
    return (
      <div className={gridClass}>
        {visibleCategories.map((cat) => {
          const catProducts = products.filter((p) => p.categoryId === cat.id);
          const cover = cat.coverImage || catProducts.find((p) => p.image)?.image;
          return (
            <CategoryCardItem
              key={cat.id}
              category={cat}
              count={catProducts.length}
              image={cover}
              variant={categoryCardVariant}
              palette={palette}
              onClick={() => navigateStore({ kind: 'catalog', categoryId: cat.id })}
            />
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

    return (
      <div className={getPromoGridClass(promosPageConfig.variant)}>
        {visiblePromotions.map((rule) => (
          <PromoCardItem
            key={rule.id}
            promo={rule}
            variant={promosPageConfig.variant}
            palette={palette}
            isCopied={copiedCode === rule.code}
            isApplied={Boolean(rule.code && promoCode.trim().toUpperCase() === rule.code.toUpperCase())}
            oneClickApply={promosPageConfig.oneClickApply}
            onCopyCode={(c) => {
              navigator.clipboard?.writeText(c).catch(() => {});
              setCopiedCode(c);
              window.setTimeout(() => setCopiedCode(null), 2000);
            }}
            onApplyCode={(c) => applyPromoAndNotify(c)}
          />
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
  }[] = useMemo(() => {
    return [
      {
        key: 'home',
        label: 'Главная',
        active: route.kind === 'home',
        icon: <AppIcon name="home" size={16} />,
        onClick: () => navigateStore({ kind: 'home' }),
      },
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
  }, [route, guestProfile, navigateStore]);

  const desktopNavContainer = getDesktopNavContainerStyle(activeNavStyle, palette);

  return (
    <IconScope area="storefront">
    <MantineProvider forceColorScheme={palette.isDark ? 'dark' : 'light'}>
      <div
        className="flex min-h-screen flex-col pb-[calc(64px+env(safe-area-inset-bottom))] md:pb-0"
        style={{
          ...cssVars,
          ['--restavo-border' as string]: palette.border,
          ['--sf-border' as string]: palette.border,
          ['--sf-surface' as string]: palette.surface,
          ['--sf-surface-2' as string]: palette.surfaceMuted,
          ['--sf-text' as string]: palette.text,
          ['--sf-heading' as string]: palette.heading,
          ['--sf-muted' as string]: palette.muted,
          backgroundColor: palette.bg,
          color: palette.text,
          fontFamily: palette.bodyFont,
        }}
      >
        {/* 1. CLEAN TOP STATUS BAR OR CUSTOM ANNOUNCEMENT BAR TEMPLATE */}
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
          <div className="mx-auto flex h-[56px] max-w-[1280px] items-center justify-between gap-2 px-3 sm:h-[64px] sm:gap-3 sm:px-6 lg:px-8">
            {/* Left: Brand + Adaptive Desktop Nav */}
            <div className="flex min-w-0 flex-1 items-center gap-3 md:gap-4 lg:gap-6">
              <button
                type="button"
                onClick={() => navigateStore({ kind: 'home' })}
                title={brandTitle}
                className="flex min-w-0 max-w-[165px] shrink items-center gap-2 overflow-hidden text-left focus-visible:outline-none sm:max-w-[220px] md:max-w-[190px] lg:max-w-[260px]"
              >
                <span className="min-w-0 truncate">
                  <BrandNameLockup
                    name={brandTitle}
                    tagline={brandSubtitle}
                    logoUrl={effectiveStorefrontConfig.logoUrl}
                    styleVariant={effectiveStorefrontConfig.brandNameStyle ?? 'clean_bold'}
                    palette={palette}
                    size="md"
                  />
                </span>
              </button>

              {/* Adaptive Desktop/Tablet navigation (compact icons on md 768-1023px, full labels on lg >=1024px) */}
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
                      title={nav.label}
                      aria-label={nav.label}
                      aria-current={nav.active ? 'page' : undefined}
                      className="relative inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[13px] transition-all lg:px-3.5"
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
                      <span className="hidden whitespace-nowrap lg:inline">{nav.label}</span>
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

            {/* Right: Compact Booking ("Бронь") + Theme Toggle + Cart */}
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              {branches.length > 0 && reservationsEnabled && (
                <button
                  type="button"
                  onClick={() => setBookingModalOpen(true)}
                  aria-label="Забронировать стол"
                  className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold whitespace-nowrap transition-opacity hover:opacity-90 sm:h-10 sm:px-3.5"
                  style={{
                    backgroundColor: palette.surfaceMuted,
                    border: `1px solid ${palette.border}`,
                    color: palette.heading,
                  }}
                >
                  <AppIcon name="calendar" size={16} color={palette.accent} />
                  <span>Бронь</span>
                </button>
              )}

              {/* Dark/Light Storefront Theme Toggle (hidden when Super Admin enables only 1 theme) */}
              {canToggleTheme && (
                <button
                  type="button"
                  onClick={toggleStoreDark}
                  aria-label={storeDark ? 'Переключить на светлую тему' : 'Переключить на тёмную тему'}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors sm:h-10 sm:w-10"
                  style={{
                    backgroundColor: palette.surfaceMuted,
                    border: `1px solid ${palette.border}`,
                    color: palette.heading,
                  }}
                >
                  {storeDark ? <Sun2Icon size={17} /> : <MoonIcon size={17} />}
                </button>
              )}

              {/* Cart Button (Desktop opens sleek drawer; tablets <1024px open full Cart page) */}
              <button
                type="button"
                onClick={openCartAdaptive}
                aria-label="Открыть корзину"
                className="relative hidden h-9 shrink-0 items-center gap-2 rounded-full px-3 transition-all hover:opacity-90 md:flex sm:h-10 lg:px-3.5"
                style={{
                  backgroundColor: cartCount > 0 ? palette.accent : palette.surfaceMuted,
                  color: cartCount > 0 ? palette.accentText : palette.heading,
                  border: `1px solid ${cartCount > 0 ? palette.accent : palette.border}`,
                }}
              >
                <Bag4Icon size={17} />
                {cartCount > 0 ? (
                  <span className="tabular-nums text-[12px] font-bold whitespace-nowrap">{formatRub(total)}</span>
                ) : (
                  <span className="hidden text-xs font-semibold lg:inline">Корзина</span>
                )}
              </button>
            </div>
          </div>
        </header>
        </IconScope>

        {/* CHAPTER 23 (ARC-170): DINE-IN QR TABLE SERVICE BAR */}
        {activeTableQr && (
          <div className="mx-auto w-full max-w-[1280px] px-4 pt-3.5 sm:px-6 lg:px-8">
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 text-xs"
              style={{
                backgroundColor: palette.surface,
                border: `1px solid ${palette.accent}`,
              }}
            >
              <div className="min-w-0">
                <div className="font-bold" style={{ color: palette.heading }}>
                  Стол №{activeTableQr.tableNumber} · {activeTableQr.zoneName} · {activeTableQr.branchName}
                </div>
                <div className="mt-0.5 text-[11px]" style={{ color: palette.muted }}>
                  {tableCallNotice || 'Заказывайте блюда прямо к столу или вызовите официанта в одно касание'}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    { type: 'waiter', label: 'Позвать официанта' },
                    { type: 'bill', label: 'Попросить счёт' },
                    { type: 'cutlery', label: 'Приборы' },
                  ] as const
                ).map((btn) => {
                  const isActive = activeTableQr.activeCallTypes.includes(btn.type);
                  return (
                    <button
                      key={btn.type}
                      type="button"
                      disabled={tableCallSending !== null}
                      onClick={() => void handleSendTableCall(btn.type)}
                      className="h-8 cursor-pointer whitespace-nowrap rounded-full px-3 text-[11px] font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
                      style={{
                        backgroundColor: isActive ? palette.accentSoft : palette.accent,
                        color: isActive ? palette.accent : palette.accentText,
                        border: `1px solid ${palette.accent}`,
                      }}
                    >
                      {tableCallSending === btn.type
                        ? 'Отправляем…'
                        : isActive
                          ? `${btn.label} ✓`
                          : btn.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* SUBTLE DELIVERY ADDRESS PROMPT BAR (Shown ONLY when user has 0 saved addresses after loading) */}
        {!activeTableQr &&
          guestAuthHydrated &&
          savedAddresses.length === 0 &&
          !guestAddress.trim() &&
          (route.kind === 'home' || route.kind === 'catalog') && (
          <div className="mx-auto w-full max-w-[1280px] px-4 pt-3.5 sm:px-6 lg:px-8">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
              <button
                type="button"
                onClick={() => setAddressModalOpen(true)}
                className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-2.5 text-left text-xs transition-colors"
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
                branchId={effectiveBranchId}
                allergenNotice={cartPolicy.allergenWarningText}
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
            /* CATALOG VIEW (supports custom catalog_page JSX template) */
            (() => {
              const catalogHeading = route.onlyDeals
                ? 'Акции и специальные предложения'
                : route.categoryId
                  ? visibleCategories.find((c) => c.id === route.categoryId)?.name || 'Каталог'
                  : 'Каталог блюд';

              const categoryTabsNode = (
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
              );

              const productsGridNode =
                catalogProducts.length === 0 ? (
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
                );


              return (
                <div className="mx-auto max-w-[1280px] px-3.5 pb-7 pt-4 sm:px-6 sm:pt-5 md:pb-14 lg:px-8">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                    <div>
                      <div className="text-[10.5px] font-bold uppercase tracking-[0.14em]" style={{ color: palette.muted }}>
                        Всё меню
                      </div>
                      <h1
                        className="mt-0.5 text-xl font-bold tracking-tight sm:text-2xl lg:text-3xl"
                        style={{ color: palette.heading, fontFamily: palette.headingFont }}
                      >
                        {catalogHeading}
                      </h1>
                    </div>

                    <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                      <div className="relative min-w-[180px] flex-1 sm:w-[240px] sm:flex-none lg:w-[280px]">
                        <MagnifierIcon
                          size={15}
                          className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2"
                          style={{ color: palette.muted }}
                        />
                        <input
                          type="search"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Найти блюдо…"
                          aria-label="Поиск блюда"
                          className="sf-input h-9 w-full rounded-full pl-9 pr-8 text-xs outline-none sm:text-[13px]"
                          style={{
                            backgroundColor: palette.inputBg,
                            border: `1px solid ${palette.border}`,
                            color: palette.inputText,
                          }}
                        />
                        {searchQuery && (
                          <button
                            type="button"
                            onClick={() => setSearchQuery('')}
                            aria-label="Очистить поиск"
                            className="absolute right-2.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full opacity-70 hover:opacity-100"
                            style={{ color: palette.muted }}
                          >
                            <CloseMarkIcon size={12} />
                          </button>
                        )}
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

                  {categoryTabsNode}

                  <div className="mt-6">{productsGridNode}</div>
                </div>
              );
            })()
          ) : route.kind === 'favorites' ? (
            /* FAVORITES VIEW */
            (() => {
              const favoritesGridNode = renderProductGrid(favoriteProducts);

              return (
                <div className="mx-auto max-w-[1280px] px-4 pb-8 pt-6 sm:px-6 md:pb-16 lg:px-8">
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
                    favoritesGridNode
                  )}
                </div>
              );
            })()
          ) : route.kind === 'promos' ? (
            /* PROMOTIONS VIEW — Honors Super Admin layout variants & block toggles */
            <div className="mx-auto max-w-[1280px] space-y-8 px-4 pb-8 pt-5 sm:px-6 md:pb-16 lg:px-8">
              {(route.fromProfile || true) && (
                <button
                  type="button"
                  onClick={() =>
                    navigateStore(route.fromProfile ? { kind: 'profile' } : { kind: 'home' })
                  }
                  className={`group items-center gap-2 py-1 text-[13px] font-semibold transition-opacity hover:opacity-80 ${
                    route.fromProfile ? 'inline-flex' : 'inline-flex md:hidden'
                  }`}
                  style={{ color: palette.heading }}
                >
                  <span
                    className="flex h-7 w-7 items-center justify-center rounded-full transition-transform group-hover:-translate-x-0.5"
                    style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                  >
                    <AltArrowLeftIcon size={14} />
                  </span>
                  <span>{route.fromProfile ? 'Назад в профиль' : 'Назад'}</span>
                </button>
              )}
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

              {personalOffers.filter((o) => o.kind !== 'promotion' || Boolean(o.progress)).length > 0 && (
                <section className="space-y-3">
                  <div className="text-xs font-semibold" style={{ color: palette.muted }}>
                    Персонально для вас
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {personalOffers
                      .filter((o) => o.kind !== 'promotion' || Boolean(o.progress))
                      .slice(0, 4)
                      .map((offer) => (
                        <div
                          key={offer.offerKey}
                          className="relative flex flex-col justify-between gap-3 p-4"
                          style={{
                            backgroundColor: palette.surface,
                            border: `1px solid ${palette.border}`,
                            borderRadius: `${Math.min(20, Math.max(12, palette.radiusPx))}px`,
                          }}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 space-y-1">
                              <div className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: palette.accent }}>
                                {offer.kind === 'personal_birthday' || offer.kind === 'personal_first_order' ? (
                                  <GiftIcon size={14} />
                                ) : (
                                  <TicketSaleIcon size={14} />
                                )}
                                <span>{offer.badge || 'Предложение'}</span>
                              </div>
                              <h3
                                className="text-sm font-bold leading-snug"
                                style={{ color: palette.heading, fontFamily: palette.headingFont }}
                              >
                                {offer.title}
                              </h3>
                              <p className="text-xs leading-relaxed" style={{ color: palette.muted }}>
                                {offer.description}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleDismissPersonalOffer(offer.offerKey)}
                              aria-label={`Скрыть предложение ${offer.title}`}
                              className="cursor-pointer inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-opacity hover:opacity-80"
                              style={{ color: palette.muted }}
                            >
                              <CloseMarkIcon size={14} />
                            </button>
                          </div>

                          {offer.progress && (
                            <div className="space-y-1">
                              <div
                                className="h-1.5 w-full overflow-hidden rounded-full"
                                style={{ backgroundColor: palette.bg }}
                              >
                                <div
                                  className="h-full rounded-full transition-all duration-200"
                                  style={{
                                    width: `${Math.min(100, Math.max(0, offer.progress.percent))}%`,
                                    backgroundColor: palette.accent,
                                  }}
                                />
                              </div>
                              <div className="font-mono-tabular flex items-center justify-between text-[11px]" style={{ color: palette.muted }}>
                                <span>{offer.progress.hint}</span>
                                <span>{offer.progress.percent}%</span>
                              </div>
                            </div>
                          )}

                          {offer.promoCode && (
                            <div className="flex items-center justify-between gap-2 pt-1">
                              <span
                                className="font-mono-tabular rounded-lg px-2 py-1 text-xs font-bold"
                                style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                              >
                                {offer.promoCode}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setPromoCode(offer.promoCode!);
                                  setCartOpen(true);
                                  notifySuccess('Промокод применён', offer.promoCode);
                                }}
                                className="cursor-pointer h-8 rounded-lg px-3 text-xs font-semibold whitespace-nowrap transition-opacity hover:opacity-90"
                                style={{ backgroundColor: palette.accent, color: palette.accentText }}
                              >
                                Применить
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                  </div>
                </section>
              )}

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
              guestToken={guestToken}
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
              onSignOut={() => {
                void handleGuestSignOut(false);
              }}
              onSignOutAll={() => {
                void handleGuestSignOut(true);
              }}
              onRepeatOrder={handleRepeatOrder}
              onSelectSavedAddress={(addr) => {
                setGuestAddress(addr);
                setGuestCoords({ lat: null, lon: null });
              }}
              savedAddresses={savedAddresses}
              selectedAddressId={selectedAddressId || undefined}
              onSelectSavedAddressRecord={handleSelectSavedAddressRecord}
              onOpenAddAddressModal={() => {
                setEditingAddressRecord(null);
                setAddressModalOpen(true);
              }}
              onEditSavedAddress={(addr) => {
                setEditingAddressRecord(addr);
                setAddressModalOpen(true);
              }}
              onDeleteSavedAddress={handleDeleteSavedAddressRecord}
              onOpenCart={openCartAdaptive}
              reservationsEnabled={reservationsEnabled}
              onApplyPromoCode={(code) => {
                setPromoCode(code);
                openCartAdaptive();
              }}
              initialReferralCode={capturedRefCode}
              initialSection={route.kind === 'profile' ? route.section : undefined}
              initialOrdersTab={route.kind === 'profile' ? route.ordersTab : undefined}
            />
          ) : route.kind === 'cart' ? (
            /* FULL-PAGE CART FOR PHONES & TABLETS */
            <IconScope section="cart">
              <CartCheckoutDrawer
                opened={true}
                presentation="page"
                onClose={() => navigateStore({ kind: 'catalog' })}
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
                wheelPickerSoundEnabled={effectiveStorefrontConfig.wheelPickerSoundEnabled !== false}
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
                onOpenGuestAuth={() => navigateStore({ kind: 'profile' })}
                checkoutBlockReason={checkoutBlockReason}
                checkoutError={checkoutError}
                submitting={submitting}
                onSubmitOrder={submitPublicOrder}
                lastReceipt={lastReceipt}
                onRefreshOrderStatus={refreshOrderStatus}
                trackingLoading={trackingLoading}
                onOpenReviewForReceipt={() => openReviewModal(lastReceipt?.orderNumber)}
                activePaymentSession={activePaymentSession}
                onConfirmSandboxPayment={confirmSandboxPayment}
                sandboxSubmitting={sandboxSubmitting}
                onDismissPaymentSession={() => setActivePaymentSession(null)}
                cartConflict={cartConflict}
                onResolveCartConflicts={handleResolveCartConflicts}
                serverRevalidation={serverRevalidation}
                revalidatingCart={revalidatingCart}
                priceChangeConfirmed={priceChangeConfirmed}
                onConfirmPriceChange={() => setPriceChangeConfirmed(true)}
                onApplyServerRevalidation={handleApplyServerRevalidation}
                allergenNotice={cartPolicy.allergenWarningText}
                onRecoverPaymentSession={handleRecoverPaymentSession}
                onSwitchReceiptPaymentMethod={handleSwitchReceiptPaymentMethod}
                savedAddresses={savedAddresses}
                selectedAddressId={selectedAddressId}
                onSelectSavedAddress={handleSelectSavedAddressRecord}
                onOpenAddAddressModal={() => setAddressModalOpen(true)}
              />
            </IconScope>
          ) : route.kind === 'page' ? (
            /* CMS CONTENT PAGE */
            (() => {

              const slugKey = route.kind === 'page' ? route.slug : '';
              const pg = publishedPages.find((p) => p.slug === slugKey);
              return (
                <div className="mx-auto max-w-[820px] px-4 pb-16 pt-6 sm:px-6 lg:px-8">
                  <button
                    type="button"
                    onClick={() =>
                      navigateStore(
                        route.kind === 'page' && route.fromProfile
                          ? { kind: 'profile' }
                          : { kind: 'home' },
                      )
                    }
                    className="group mb-5 inline-flex items-center gap-2 py-1 text-[13px] font-semibold transition-opacity hover:opacity-80"
                    style={{ color: palette.heading }}
                  >
                    <span
                      className="flex h-7 w-7 items-center justify-center rounded-full transition-transform group-hover:-translate-x-0.5"
                      style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                    >
                      <AltArrowLeftIcon size={14} />
                    </span>
                    <span>
                      {route.kind === 'page' && route.fromProfile ? 'Назад в профиль' : 'На главную'}
                    </span>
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
                        {pg.blocks.map((blk) => {
                          if (blk.type === 'image') {
                            return (
                              <figure
                                key={blk.id}
                                className="overflow-hidden rounded-3xl"
                                style={{ backgroundColor: palette.surface, border: `1px solid ${palette.border}` }}
                              >
                                {blk.imageUrl && (
                                  <img
                                    src={blk.imageUrl}
                                    alt={blk.title || pg.title}
                                    className="max-h-[420px] w-full object-cover"
                                  />
                                )}
                                {(blk.title || blk.body) && (
                                  <figcaption className="p-4 space-y-1">
                                    {blk.title && (
                                      <div className="text-sm font-bold" style={{ color: palette.heading }}>
                                        {blk.title}
                                      </div>
                                    )}
                                    {blk.body && (
                                      <div className="text-xs leading-relaxed" style={{ color: palette.muted }}>
                                        {blk.body}
                                      </div>
                                    )}
                                  </figcaption>
                                )}
                              </figure>
                            );
                          }
                          if (blk.type === 'faq') {
                            const items = blk.faqItems ?? [];
                            return (
                              <div
                                key={blk.id}
                                className="rounded-3xl p-5 space-y-3"
                                style={{ backgroundColor: palette.surface, border: `1px solid ${palette.border}` }}
                              >
                                {blk.title && (
                                  <h2 className="text-base font-bold" style={{ color: palette.heading }}>
                                    {blk.title}
                                  </h2>
                                )}
                                <div className="space-y-2">
                                  {items.map((item, idx) => (
                                    <details
                                      key={idx}
                                      className="rounded-2xl px-4 py-3"
                                      style={{
                                        backgroundColor: palette.surfaceMuted,
                                        border: `1px solid ${palette.border}`,
                                      }}
                                    >
                                      <summary
                                        className="cursor-pointer text-sm font-semibold"
                                        style={{ color: palette.heading }}
                                      >
                                        {item.q || `Вопрос ${idx + 1}`}
                                      </summary>
                                      <p
                                        className="mt-2 whitespace-pre-line text-sm leading-relaxed"
                                        style={{ color: palette.text }}
                                      >
                                        {item.a}
                                      </p>
                                    </details>
                                  ))}
                                </div>
                              </div>
                            );
                          }
                          if (blk.type === 'cta') {
                            const href = (blk.ctaUrl || '/catalog').trim();
                            return (
                              <div
                                key={blk.id}
                                className="flex flex-wrap items-center justify-between gap-4 rounded-3xl p-5"
                                style={{ backgroundColor: palette.accentSoft, border: `1px solid ${palette.accent}` }}
                              >
                                <div className="space-y-1">
                                  {blk.title && (
                                    <h2 className="text-base font-bold" style={{ color: palette.heading }}>
                                      {blk.title}
                                    </h2>
                                  )}
                                  {blk.body && (
                                    <p className="text-sm leading-relaxed" style={{ color: palette.text }}>
                                      {blk.body}
                                    </p>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (href === '/catalog') navigateStore({ kind: 'catalog' });
                                    else if (href === '/aktsii' || href === '/promos') navigateStore({ kind: 'promos' });
                                    else if (/^https?:\/\//i.test(href)) window.open(href, '_blank', 'noopener,noreferrer');
                                    else window.location.href = href;
                                  }}
                                  className="inline-flex h-11 items-center gap-2 rounded-full px-5 text-xs font-bold transition-transform active:scale-95"
                                  style={{ backgroundColor: palette.accent, color: palette.accentText }}
                                >
                                  <span>{blk.ctaLabel || 'Перейти в меню'}</span>
                                  <AltArrowRightIcon size={14} />
                                </button>
                              </div>
                            );
                          }
                          return (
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
                          );
                        })}
                      </div>
                    </article>
                  ) : (
                    <div
                      className="rounded-3xl p-8 text-center space-y-3"
                      style={{ backgroundColor: palette.surface, border: `1px solid ${palette.border}` }}
                    >
                      <div className="font-mono-tabular text-4xl font-bold" style={{ color: palette.accent }}>
                        404
                      </div>
                      <h1 className="text-xl font-bold" style={{ color: palette.heading }}>
                        Страница не найдена
                      </h1>
                      <p className="text-sm" style={{ color: palette.muted }}>
                        Запрошенная страница снята с публикации или не существует.
                      </p>
                      <div className="pt-2 flex flex-wrap justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => navigateStore({ kind: 'home' })}
                          className="rounded-xl px-4 py-2 text-xs font-semibold"
                          style={{ backgroundColor: palette.accent, color: palette.accentText }}
                        >
                          На главную
                        </button>
                        <button
                          type="button"
                          onClick={() => navigateStore({ kind: 'catalog' })}
                          className="rounded-xl px-4 py-2 text-xs font-semibold"
                          style={{
                            backgroundColor: palette.buttonSecondaryBg,
                            color: palette.buttonSecondaryText,
                          }}
                        >
                          Перейти в меню
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()
          ) : route.kind === 'not_found' ? (
            /* 404 NOT FOUND ROUTE (ARC-057) */
            <div className="mx-auto max-w-[680px] px-4 pb-16 pt-12 sm:px-6 lg:px-8">
              <div
                className="rounded-3xl p-8 text-center space-y-3"
                style={{ backgroundColor: palette.surface, border: `1px solid ${palette.border}` }}
              >
                <div className="font-mono-tabular text-5xl font-bold" style={{ color: palette.accent }}>
                  404
                </div>
                <h1
                  className="text-2xl font-bold tracking-tight"
                  style={{ color: palette.heading, fontFamily: palette.headingFont }}
                >
                  {resolvingNotFound ? 'Проверяем адрес…' : 'Страница не найдена'}
                </h1>
                <p className="text-sm" style={{ color: palette.muted }}>
                  {resolvingNotFound
                    ? 'Ищем страницу или правило перенаправления…'
                    : `Адрес «${route.path}» не найден. Возможно, страница была перемещена или удалена.`}
                </p>
                {!resolvingNotFound && (
                  <div className="pt-3 flex flex-wrap justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => navigateStore({ kind: 'home' })}
                      className="rounded-xl px-5 py-2.5 text-sm font-semibold"
                      style={{ backgroundColor: palette.accent, color: palette.accentText }}
                    >
                      На главную
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateStore({ kind: 'catalog' })}
                      className="rounded-xl px-5 py-2.5 text-sm font-semibold"
                      style={{
                        backgroundColor: palette.buttonSecondaryBg,
                        color: palette.buttonSecondaryText,
                      }}
                    >
                      Открыть каталог
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* HOME VIEW — All blocks wired to live JSX template runtime */
            (() => {
              const bannerTitle = activeBanner?.title?.trim() || brandTitle;
              const bannerSubtitle = activeBanner?.subtitle?.trim() || brandSubtitle;
              const bannerCtaLabel = activeBanner?.ctaLabel?.trim() || 'Открыть меню';
              const bannerStyle = activeBanner?.style ?? 'hero_gradient';
              const handleBannerCta = () => {
                const action = activeBanner?.ctaAction ?? 'catalog';
                if (action === 'promos') {
                  navigateStore({ kind: 'promos' });
                } else if (action === 'booking') {
                  if (reservationsEnabled) {
                    setBookingModalOpen(true);
                  } else {
                    navigateStore({ kind: 'catalog' });
                  }
                } else if (action === 'custom' && activeBanner?.ctaUrl?.trim()) {
                  const target = activeBanner.ctaUrl.trim();
                  if (/^https?:\/\//i.test(target)) {
                    window.open(target, '_blank', 'noopener,noreferrer');
                  } else {
                    window.location.href = target;
                  }
                } else {
                  navigateStore({ kind: 'catalog' });
                }
              };

              const bannerRadius = `${Math.min(28, Math.max(16, palette.radiusPx + 4))}px`;

              const bannersSlot = (
                <div data-preview-anchor="banners">
                  {bannerStyle === 'split_media' ? (
                    <section
                      className="grid grid-cols-1 overflow-hidden lg:grid-cols-12"
                      style={{
                        backgroundColor: palette.surface,
                        border: `1px solid ${palette.border}`,
                        borderRadius: bannerRadius,
                      }}
                    >
                      <div className="flex flex-col justify-between p-6 sm:p-10 lg:col-span-7">
                        <div className="space-y-3">
                          <div
                            className="text-[28px] font-extrabold leading-[1.08] tracking-tight sm:text-4xl lg:text-5xl"
                            style={{ fontFamily: palette.headingFont, color: palette.heading }}
                          >
                            {bannerTitle}
                          </div>
                          <div className="text-sm font-medium sm:text-lg" style={{ color: palette.muted }}>
                            {bannerSubtitle}
                          </div>
                        </div>
                        <div className="mt-6 flex flex-wrap items-center gap-2.5">
                          <button
                            type="button"
                            onClick={handleBannerCta}
                            className="inline-flex h-11 items-center gap-2 rounded-full px-5 text-xs font-bold shadow-sm transition-transform active:scale-[0.98] sm:text-sm"
                            style={{ backgroundColor: palette.accent, color: palette.accentText }}
                          >
                            <span>{bannerCtaLabel}</span>
                            <AltArrowRightIcon size={15} />
                          </button>
                          <button
                            type="button"
                            onClick={() => navigateStore({ kind: 'promos' })}
                            className="inline-flex h-11 items-center gap-1.5 rounded-full px-4 text-xs font-semibold sm:text-sm"
                            style={{
                              backgroundColor: palette.surfaceMuted,
                              color: palette.heading,
                              border: `1px solid ${palette.border}`,
                            }}
                          >
                            <TicketSaleIcon size={15} />
                            <span>Акции и скидки</span>
                          </button>
                        </div>
                      </div>
                      <div
                        className="relative min-h-[220px] lg:col-span-5"
                        style={{ backgroundColor: palette.surfaceMuted }}
                      >
                        {activeBanner?.imageDesktop ? (
                          <img
                            src={activeBanner.imageDesktop}
                            alt={bannerTitle}
                            className="h-full w-full object-cover object-center"
                          />
                        ) : (
                          <div
                            className="flex h-full min-h-[220px] items-center justify-center p-6 text-center text-xs font-semibold"
                            style={{
                              background: `linear-gradient(135deg, ${palette.accentSoft}, ${palette.surfaceMuted})`,
                              color: palette.muted,
                            }}
                          >
                            {brandTitle}
                          </div>
                        )}
                      </div>
                    </section>
                  ) : bannerStyle === 'compact_banner' ? (
                    <section
                      className="relative overflow-hidden p-5 sm:p-7"
                      style={{
                        backgroundColor: palette.surface,
                        border: `1px solid ${palette.border}`,
                        borderRadius: bannerRadius,
                      }}
                    >
                      {activeBanner?.imageDesktop && (
                        <img
                          src={activeBanner.imageDesktop}
                          alt={bannerTitle}
                          className="absolute inset-0 h-full w-full object-cover object-center opacity-20"
                        />
                      )}
                      <div className="relative z-10 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="space-y-1">
                          <div
                            className="text-xl font-extrabold tracking-tight sm:text-3xl"
                            style={{ fontFamily: palette.headingFont, color: palette.heading }}
                          >
                            {bannerTitle}
                          </div>
                          <div className="text-xs sm:text-sm" style={{ color: palette.muted }}>
                            {bannerSubtitle}
                          </div>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={handleBannerCta}
                            className="inline-flex h-10 items-center gap-1.5 rounded-full px-5 text-xs font-bold sm:text-sm"
                            style={{ backgroundColor: palette.accent, color: palette.accentText }}
                          >
                            <span>{bannerCtaLabel}</span>
                            <AltArrowRightIcon size={14} />
                          </button>
                        </div>
                      </div>
                    </section>
                  ) : (
                    <section
                      className="relative overflow-hidden"
                      style={{
                        backgroundColor: bannerStyle === 'dark_spotlight' ? '#111114' : '#19120D',
                        borderRadius: bannerRadius,
                      }}
                    >
                      {activeBanner?.imageDesktop && (
                        <img
                          src={activeBanner.imageDesktop}
                          alt={bannerTitle}
                          className={`absolute inset-0 h-full w-full object-cover object-center ${
                            bannerStyle === 'dark_spotlight' ? 'opacity-45' : 'opacity-75'
                          }`}
                        />
                      )}
                      <div
                        className="absolute inset-0"
                        style={{
                          background:
                            bannerStyle === 'dark_spotlight'
                              ? `radial-gradient(circle at 80% 20%, ${palette.accent}33 0%, rgba(14,14,18,0.92) 60%)`
                              : 'linear-gradient(95deg, rgba(20,13,9,0.92) 0%, rgba(20,13,9,0.72) 52%, rgba(20,13,9,0.22) 100%)',
                        }}
                      />

                      <div className="relative z-10 flex min-h-[268px] flex-col justify-between p-5 sm:min-h-[370px] sm:p-10 lg:min-h-[420px] lg:p-12">
                        <div className="max-w-[540px] space-y-2.5 sm:space-y-4">
                          <div
                            className="text-[28px] font-extrabold leading-[1.05] tracking-tight text-[#FAF7F2] sm:text-5xl lg:text-6xl"
                            style={{ fontFamily: palette.headingFont }}
                          >
                            {bannerTitle}
                          </div>
                          <div className="text-[14px] font-semibold sm:text-xl lg:text-2xl" style={{ color: palette.accent }}>
                            {bannerSubtitle}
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
                            onClick={handleBannerCta}
                            className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white/15 px-4 text-xs font-semibold text-white backdrop-blur-md transition-colors hover:bg-white/25 sm:h-12 sm:gap-2 sm:px-6 sm:text-sm"
                          >
                            <span>{bannerCtaLabel}</span>
                            <AltArrowRightIcon size={15} />
                          </button>
                        </div>
                      </div>
                    </section>
                  )}
                </div>
              );


              const categoriesSlot = (
                <section data-preview-anchor="categories" className="space-y-3.5 sm:space-y-5">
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
              );

              const hitsSlot = (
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
              );


              const popularMenuSlot =
                products.length > 8 ? (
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
                ) : null;


              const reviewsSlot =
                isSectionVisible('reviews') && reviews.length > 0 ? (
                  <div data-preview-anchor="reviews" className="scroll-mt-24">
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
                              {rev.replyText && (
                                <div
                                  className="mt-3 rounded-2xl p-3 text-xs leading-relaxed"
                                  style={{
                                    backgroundColor: palette.surfaceMuted,
                                    border: `1px solid ${palette.border}`,
                                  }}
                                >
                                  <div className="mb-1 text-[11px] font-bold" style={{ color: palette.heading }}>
                                    Ответ ресторана
                                    {rev.repliedAt ? (
                                      <span className="ml-1.5 font-normal" style={{ color: palette.muted }}>
                                        · {rev.repliedAt}
                                      </span>
                                    ) : null}
                                  </div>
                                  <div style={{ color: palette.text }}>{rev.replyText}</div>
                                </div>
                              )}
                              <div className="mt-3 text-[11px]" style={{ color: palette.muted }}>
                                {rev.branchName} · {rev.createdAt}
                              </div>
                            </div>
                          ))}
                        </div>
                      </section>
                  </div>
                ) : null;


              return (
                <div className="mx-auto max-w-[1280px] space-y-8 px-3.5 pb-7 pt-3.5 sm:space-y-12 sm:px-6 sm:pt-4 md:pb-14 lg:px-8">
                  {bannersSlot}
                  {categoriesSlot}
                  {hitsSlot}
                  {popularMenuSlot}
                  {reviewsSlot}
                </div>
              );
            })()
          )}
        </main>

        {/* 4. MODERN DESIGNER FOOTER */}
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
                <BrandNameLockup
                  name={brandTitle}
                  tagline={brandSubtitle}
                  logoUrl={storefrontConfig.logoUrl}
                  styleVariant={effectiveStorefrontConfig.brandNameStyle ?? 'clean_bold'}
                  palette={palette}
                  size="lg"
                />

                {/* Managed Social Channels Dock (strictly enabled items with URL, no ghost WhatsApp) */}
                {(() => {
                  const activeSocials = Array.isArray(brandSettings.socialChannels)
                    ? brandSettings.socialChannels.filter((ch) => ch.enabled && ch.url.trim().length > 0)
                    : [
                        brandSettings.links?.telegram
                          ? { id: 'tg', type: 'telegram' as const, label: 'Telegram', url: brandSettings.links.telegram, enabled: true }
                          : null,
                        brandSettings.links?.vk
                          ? { id: 'vk', type: 'vk' as const, label: 'VK', url: brandSettings.links.vk, enabled: true }
                          : null,
                        brandSettings.links?.whatsapp
                          ? { id: 'wa', type: 'whatsapp' as const, label: 'WhatsApp', url: brandSettings.links.whatsapp, enabled: true }
                          : null,
                        brandSettings.links?.yandexMaps
                          ? { id: 'ym', type: 'yandexMaps' as const, label: 'Яндекс Карты', url: brandSettings.links.yandexMaps, enabled: true }
                          : null,
                        brandSettings.links?.twoGis
                          ? { id: '2g', type: 'twoGis' as const, label: '2ГИС', url: brandSettings.links.twoGis, enabled: true }
                          : null,
                      ].filter((x): x is NonNullable<typeof x> => Boolean(x));

                  if (activeSocials.length === 0) return null;
                  return (
                    <div className="flex flex-wrap items-center gap-2.5">
                      {activeSocials.map((ch) => {
                        const iconNode =
                          ch.type === 'telegram' ? (
                            <TelegramAppIcon size={22} />
                          ) : ch.type === 'vk' ? (
                            <VkAppIcon size={22} />
                          ) : ch.type === 'whatsapp' ? (
                            <WhatsAppAppIcon size={22} />
                          ) : ch.type === 'yandexMaps' ? (
                            <YandexMapsAppIcon size={22} />
                          ) : ch.type === 'twoGis' ? (
                            <TwoGisAppIcon size={22} />
                          ) : (
                            <span
                              className="flex h-[22px] w-[22px] items-center justify-center rounded-full text-[11px] font-bold"
                              style={{ backgroundColor: palette.accentSoft, color: palette.accent }}
                            >
                              {ch.label.slice(0, 1).toUpperCase()}
                            </span>
                          );
                        return (
                          <a
                            key={ch.id}
                            href={ch.url}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={ch.label}
                            className="group inline-flex h-10 items-center gap-2 rounded-2xl px-3.5 text-xs font-semibold transition-all hover:-translate-y-0.5"
                            style={{
                              backgroundColor: palette.surface,
                              border: `1px solid ${palette.border}`,
                              color: palette.heading,
                            }}
                          >
                            {iconNode}
                            <span>{ch.label}</span>
                          </a>
                        );
                      })}
                    </div>
                  );
                })()}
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


        {/* 6. FIXED 5-BUTTON MOBILE BOTTOM NAVIGATION BAR */}
        <IconScope section="bottomNav">
        <StorefrontBottomNav
          route={route}
          cartCount={cartCount}
          favoritesCount={favoriteIds.length}
          cartOpen={cartOpen || route.kind === 'cart'}
          isGuestSignedIn={Boolean(guestProfile)}
          palette={palette}
          activeNavStyle={activeNavStyle}
          onNavigate={navigateStore}
          onOpenCart={openCartAdaptive}
        />
        </IconScope>

        {/* 7. SLIDE-OVER CART & CHECKOUT DRAWER (Desktop) */}
        <IconScope section="cart">
        <CartCheckoutDrawer
          opened={cartOpen && route.kind !== 'cart'}
          presentation="drawer"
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
          serverRevalidation={serverRevalidation}
          revalidatingCart={revalidatingCart}
          priceChangeConfirmed={priceChangeConfirmed}
          onConfirmPriceChange={() => setPriceChangeConfirmed(true)}
          onApplyServerRevalidation={handleApplyServerRevalidation}
          allergenNotice={cartPolicy.allergenWarningText}
          onRecoverPaymentSession={handleRecoverPaymentSession}
          onSwitchReceiptPaymentMethod={handleSwitchReceiptPaymentMethod}
          savedAddresses={savedAddresses}
          selectedAddressId={selectedAddressId}
          onSelectSavedAddress={handleSelectSavedAddressRecord}
          onOpenAddAddressModal={() => setAddressModalOpen(true)}
        />
        </IconScope>

        {/* 8. UNIFIED DELIVERY ADDRESS MODAL (Used from Header Prompt, Cart, and Profile) */}
        <UnifiedAddressModal
          opened={addressModalOpen}
          onClose={() => {
            setAddressModalOpen(false);
            setEditingAddressRecord(null);
            setAddressModalError(null);
          }}
          palette={palette}
          title={editingAddressRecord ? 'Редактировать адрес' : 'Добавить адрес доставки'}
          submitLabel={editingAddressRecord ? 'Сохранить изменения' : 'Сохранить адрес'}
          initialValues={
            editingAddressRecord
              ? {
                  address: editingAddressRecord.address,
                  entrance: editingAddressRecord.entrance,
                  apartment: editingAddressRecord.apartment,
                  intercom: editingAddressRecord.intercom,
                  floor: editingAddressRecord.floor,
                  comment: editingAddressRecord.comment,
                  lat: editingAddressRecord.lat ?? null,
                  lon: editingAddressRecord.lon ?? null,
                }
              : undefined
          }
          saving={addressModalSaving}
          error={addressModalError}
          deliveryCheck={deliveryCheck}
          checkingAddress={checkingAddress}
          onAddressPreviewChange={(addr, coords) => {
            setGuestAddress(addr);
            if (coords) setGuestCoords(coords);
          }}
          onSubmit={handleSaveUnifiedAddress}
        />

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

        {/* CHAPTER 25: ONLINE TABLE BOOKING MODAL */}
        {reservationsEnabled && (
          <TableBookingModal
            opened={bookingModalOpen}
            onClose={() => setBookingModalOpen(false)}
            branches={branches}
            defaultBranchId={effectiveBranchId}
            initialGuestName={guestName}
            initialGuestPhone={guestPhone}
            palette={palette}
            reservationSettings={reservationSettings}
            onOpenAllBookings={() => {
              setBookingModalOpen(false);
              navigateStore({ kind: 'profile', section: 'orders', ordersTab: 'bookings' });
            }}
          />
        )}
      </div>
    </MantineProvider>
    </IconScope>
  );
}
