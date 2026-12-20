import type { OrderStatus, PaymentMethod, PaymentStatus, Product } from '../../types/domain';
import type { SelectedModifiersMap } from '../../utils/commerceEngine';

export type StorefrontViewRoute =
  | { kind: 'home' }
  | { kind: 'catalog'; categoryId?: string; onlyDeals?: boolean }
  | { kind: 'product'; productKey: string }
  | { kind: 'favorites' }
  | { kind: 'promos'; fromProfile?: boolean }
  | { kind: 'cart' }
  | { kind: 'profile'; section?: string; ordersTab?: 'orders' | 'bookings' }
  | { kind: 'page'; slug: string; fromProfile?: boolean }
  | { kind: 'not_found'; path: string };

export interface CartLine {
  key: string;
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
}

export interface PlacedOrderReceipt {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod;
  subtotal: number;
  discountAmount: number;
  bonusSpent: number;
  deliveryFee: number;
  total: number;
  preorderSlot?: string;
  appliedPromoTitle?: string;
  createdAt: string;
}

export interface StorefrontPalette {
  isDark: boolean;
  bg: string;
  surface: string;
  surfaceMuted: string;
  border: string;
  heading: string;
  text: string;
  muted: string;
  accent: string;
  accentText: string;
  accentSoft: string;
  statusBarBg: string;
  statusBarText: string;
  priceText: string;
  oldPriceText: string;
  badgeBg: string;
  badgeText: string;
  buttonSecondaryBg: string;
  buttonSecondaryText: string;
  inputBg: string;
  inputText: string;
  inputPlaceholder: string;
  navBg: string;
  navText: string;
  navActiveBg: string;
  navActiveText: string;
  success: string;
  warning: string;
  danger: string;
  radiusPx: number;
  headingFont: string;
  bodyFont: string;
}
