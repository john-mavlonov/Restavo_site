export type UserRole = 'SUPER_ADMIN' | 'OWNER' | 'BRANCH_MANAGER';

export type NavSectionId =
  | 'dashboard'
  | 'orders'
  | 'products'
  | 'categories'
  | 'modifiers'
  | 'marketing'
  | 'analytics'
  | 'design'
  | 'icons'
  | 'pages'
  | 'branches'
  | 'team'
  | 'settings'
  | 'integrations'
  | 'superadmin';

export interface AdminThemeTokens {
  bg: string;
  section: string;
  surface: string;
  border: string;
  heading: string;
  text: string;
  muted: string;
  accent: string;
  accentHover: string;
}

export interface AdminThemePreset {
  id: string;
  name: string;
  description: string;
  accent: string;
  accentHoverLight: string;
  accentHoverDark: string;
}

export interface AdminThemeSettings {
  mode: 'light' | 'dark';
  presetId: string;
  customAccent: string;
  lightTokens: AdminThemeTokens;
  darkTokens: AdminThemeTokens;
}

export type OrderStatus =
  | 'NEW'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'READY_FOR_PICKUP'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export type FulfillmentType = 'delivery' | 'pickup';
export type PaymentMethod = 'online_yookassa' | 'online_tbank_sbp' | 'cash' | 'card_courier' | 'transfer';
export type PaymentStatus = 'paid' | 'pending' | 'refunded';

export interface OrderStatusEvent {
  id: string;
  status: OrderStatus;
  at: string;
  actorName: string;
  note?: string;
}

export interface OrderItemModifierSummary {
  groupName: string;
  optionLabel: string;
  quantity?: number;
  priceDelta: number;
  isExclusion?: boolean;
}

export interface OrderItem {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  modifiers: OrderItemModifierSummary[];
}

export interface Order {
  id: string;
  orderNumber: string;
  branchId: string;
  customerId?: string;
  customerName: string;
  customerPhone: string;
  fulfillment: FulfillmentType;
  address?: string;
  comment?: string;
  preorderSlot?: string;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  items: OrderItem[];
  subtotal: number;
  discountAmount: number;
  bonusSpent: number;
  deliveryFee: number;
  total: number;
  appliedPromoTitle?: string;
  createdAt: string;
  slaMinutes: number;
  cancelReason?: string;
  history: OrderStatusEvent[];
}

export type ModifierGroupType =
  | 'single_required'
  | 'single_optional'
  | 'multi'
  | 'quantity'
  | 'exclude';

export type ModifierPriceMode = 'delta' | 'override';

export interface ModifierOption {
  id: string;
  name: string;
  priceMode: ModifierPriceMode;
  priceValue: number;
  weightDeltaGrams?: number;
  kcalDelta?: number;
  inStock: boolean;
  isDefault?: boolean;
  maxQty?: number;
}

export interface ModifierGroup {
  id: string;
  name: string;
  type: ModifierGroupType;
  minSelect: number;
  maxSelect: number;
  isTemplate?: boolean;
  templateCategory?: 'sushi' | 'pizza' | 'burger' | 'coffee' | 'custom';
  options: ModifierOption[];
}

export interface CategorySchedule {
  enabled: boolean;
  days: number[]; // 1=Mon ... 7=Sun
  startTime: string; // "11:30"
  endTime: string; // "16:00"
  label: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string;
  sortOrder: number;
  visible: boolean;
  coverImage?: string;
  schedule: CategorySchedule;
  groupModifierIds: string[];
}

export type ProductBadge = 'hit' | 'new' | 'spicy' | 'veg';

export interface BranchProductOverride {
  branchId: string;
  inStock: boolean;
  localPrice?: number;
}

export interface Product {
  id: string;
  categoryId: string;
  name: string;
  slug: string;
  shortDescription: string;
  fullDescription: string;
  ingredients: string;
  allergens: string[];
  image?: string;
  accentGradient?: string;
  price: number;
  oldPrice?: number;
  weightGrams: number;
  piecesCount?: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  badges: ProductBadge[];
  inStock: boolean;
  modifierGroupIds: string[];
  upsellProductIds: string[];
  branchOverrides: BranchProductOverride[];
}

export type PromotionMechanic =
  | 'percent_discount'
  | 'fixed_discount'
  | 'pickup_discount'
  | 'gift_from_amount'
  | 'n_plus_one'
  | 'first_order'
  | 'birthday'
  | 'happy_hours'
  | 'free_delivery'
  | 'combo_fixed'
  | 'double_cashback'
  | 'partner_promo';

export type PromotionStacking = 'exclusive' | 'stackable' | 'best_for_guest';

export interface PromotionRule {
  id: string;
  title: string;
  mechanic: PromotionMechanic;
  active: boolean;
  value: number; // percent, rub, or cashback multiplier
  giftProductId?: string;
  code?: string; // if empty -> auto-apply
  fulfillment: 'all' | FulfillmentType;
  branchIds: string[]; // empty => all branches
  categoryIds: string[]; // empty => all categories
  minSubtotal: number;
  rfmSegments: RfmSegment[]; // empty => all segments
  daysOfWeek: number[]; // 1..7, empty => all days
  timeFrom?: string;
  timeTo?: string;
  stacking: PromotionStacking;
  priority: number;
  usageCount: number;
  revenueAttributed: number;
  usageLimitTotal?: number;
  usageLimitPerCustomer?: number;
}

export interface BonusTier {
  id: string;
  name: string;
  minSpentTotal: number;
  cashbackPercent: number;
}

export interface BonusProgramConfig {
  enabled: boolean;
  accrueOnStatus: 'DELIVERED';
  maxPayPercent: number;
  welcomePoints: number;
  birthdayPoints: number;
  expirationDays: number;
  notifyBeforeExpirationDays: number;
  excludedCategoryIds: string[];
  tiers: BonusTier[];
}

export type RfmSegment =
  | 'vip'
  | 'loyal'
  | 'active'
  | 'new'
  | 'cooling'
  | 'sleeping'
  | 'lost'
  | 'birthday_week';

export interface RfmThresholds {
  coolingDays: number;
  sleepingDays: number;
  lostDays: number;
  vipMinLtv: number;
  loyalMinOrders: number;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  birthday?: string;
  savedAddresses: string[];
  ordersCount: number;
  totalSpent: number;
  avgCheck: number;
  bonusBalance: number;
  daysSinceLastOrder: number;
  favoriteDish: string;
  operatorNote: string;
  telegramConnected: boolean;
  segment: RfmSegment;
}

export interface MarketingCampaign {
  id: string;
  name: string;
  targetSegment: RfmSegment;
  channel: 'telegram_bot' | 'telegram_mini_app';
  message: string;
  promoCode?: string;
  burningBonusAmount?: number;
  burningBonusDays?: number;
  sentCount: number;
  ordersConverted: number;
  revenueGenerated: number;
  status: 'draft' | 'sent';
  createdAt: string;
}

export interface DeliveryZonePolygon {
  id: string;
  name: string;
  color: string;
  deliveryFee: number;
  freeFromAmount: number;
  minOrderAmount: number;
  etaMinutes: string;
  streetKeywords?: string[];
  points: [number, number][]; // Legacy SVG 0..100 normalized polygon coords
  geoPoints?: [number, number][]; // Real GPS [lat, lon] polygon coordinates for Leaflet map & routing
}

export interface Branch {
  id: string;
  name: string;
  city: string;
  address: string;
  lat?: number;
  lon?: number;
  phone: string;
  timezone: string;
  status: 'open' | 'paused' | 'closed';
  scheduleSummary: string;
  openTime?: string; // "10:00"
  closeTime?: string; // "23:30"
  preorderDaysAhead?: number; // default 2 (today + tomorrow)
  slotIntervalMinutes?: number; // default 30
  deliveryEnabled: boolean;
  pickupEnabled: boolean;
  preorderEnabled: boolean;
  prepMinutes: number;
  paymentCash: boolean;
  paymentTerminal: boolean;
  paymentTransfer: boolean;
  telegramChatId: string;
  zones: DeliveryZonePolygon[];
}

export interface AddressSuggestion {
  value: string;
  unrestrictedValue: string;
  city?: string;
  street?: string;
  house?: string;
  flat?: string;
  lat: number | null;
  lon: number | null;
  qcGeo?: string;
  source: 'dadata' | 'local';
}

export interface BranchAvailability {
  state: 'open' | 'closed_hours' | 'closed' | 'paused';
  canOrderNow: boolean;
  canPreorder: boolean;
  openTime: string;
  closeTime: string;
  label: string;
  hint: string;
}

export interface PreorderSlotOption {
  value: string;
  dayKey: 'today' | 'tomorrow';
  dayLabel: string;
  timeLabel: string;
}

export interface DeliveryCheckResult {
  matched: boolean;
  matchConfidence: 'exact' | 'fallback' | 'other_branch' | 'out_of_zone' | 'empty';
  matchMethod?: 'polygon' | 'keyword' | 'fallback';
  outOfZone: boolean;
  branchId: string;
  resolvedBranchId?: string;
  resolvedBranchName?: string;
  lat?: number | null;
  lon?: number | null;
  zone: DeliveryZonePolygon | null;
  matchedKeyword?: string;
  deliveryFee: number;
  freeFromAmount: number;
  minOrderAmount: number;
  etaMinutes: string;
  remainingForFree: number;
  belowMinOrder: boolean;
  suggestedBranchId?: string;
  suggestedBranchName?: string;
  suggestedZoneName?: string;
  suggestedEtaMinutes?: string;
  suggestedDeliveryFee?: number;
  message: string;
}

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  branchIds: string[];
  active: boolean;
  lastActiveAt: string;
}

export type ContentPagePlacement = 'header' | 'footer' | 'hidden';

export interface ContentPageBlock {
  id: string;
  type: 'summary' | 'paragraph' | 'callout' | 'steps' | 'table';
  title?: string;
  body: string;
  tone?: 'info' | 'tip' | 'warning';
}

export interface ContentPage {
  id: string;
  title: string;
  slug: string;
  status: 'published' | 'draft';
  placement: ContentPagePlacement;
  sortOrder: number;
  seoTitle: string;
  seoDescription: string;
  blocks: ContentPageBlock[];
  updatedAt: string;
}

export type StorefrontLayoutTemplateId =
  | 'minimal_editorial'
  | 'dark_grill_night'
  | 'fast_qsr_grid'
  | 'warm_bakery_cafe';

export type HomepageSectionId =
  | 'banners'
  | 'categories'
  | 'hits'
  | 'promos'
  | 'combos'
  | 'about'
  | 'zones'
  | 'reviews';

export interface StorefrontPreset {
  id: string;
  name: string;
  description: string;
  templateId: StorefrontLayoutTemplateId;
  availableToOwner: boolean;
  tokens: {
    lightBg: string;
    lightCard: string;
    lightText: string;
    darkBg: string;
    darkCard: string;
    darkText: string;
    primary: string;
    secondary: string;
    radiusPx: 8 | 14 | 22;
    fontPair: 'onest' | 'manrope' | 'cormorant_manrope' | 'plus_jakarta';
    gridDensity: 'compact' | 'comfortable' | 'editorial';
    bannerHeight: 'compact' | 'standard' | 'tall';
  };
  defaultSections: HomepageSectionId[];
}

export interface StorefrontBanner {
  id: string;
  title: string;
  subtitle: string;
  ctaLabel: string;
  imageDesktop: string;
  active: boolean;
}

export interface StorefrontThemeColorSet {
  bg: string;
  surface: string;
  surfaceMuted: string;
  border: string;
  heading: string;
  text: string;
  muted: string;
  accent: string;
  accentText?: string;
  statusBarBg?: string;
  statusBarText?: string;
  priceText?: string;
  oldPriceText?: string;
  badgeBg?: string;
  badgeText?: string;
  buttonSecondaryBg?: string;
  buttonSecondaryText?: string;
  inputBg?: string;
  inputText?: string;
  inputPlaceholder?: string;
  navBg?: string;
  navText?: string;
  navActiveBg?: string;
  navActiveText?: string;
  success?: string;
  warning?: string;
  danger?: string;
}

export interface StorefrontThemeSettings {
  lightEnabled: boolean;
  darkEnabled: boolean;
  defaultMode: 'light' | 'dark';
  lightColors: StorefrontThemeColorSet;
  darkColors: StorefrontThemeColorSet;
}

export type ProductCardVariant =
  | 'editorial_classic'
  | 'boutique_overlay'
  | 'compact_delivery'
  | 'square_showcase';
export type CategoryCardVariant =
  | 'photo_overlay'
  | 'clean_caption'
  | 'compact_chip'
  | 'square_tile';
export type PromosPageVariant = 'promo_grid_2col' | 'editorial_banners' | 'ticket_coupons';

export type ActiveNavStyle =
  | 'underline_glow'
  | 'soft_pill'
  | 'solid_accent'
  | 'floating_dot'
  | 'top_rail'
  | 'outlined_frame'
  | 'elevated_card'
  | 'gradient_badge'
  | 'left_accent_bar'
  | 'bold_minimal';

export interface SavedStorefrontTheme {
  id: string;
  name: string;
  description?: string;
  builtIn?: boolean;
  fontPair: 'onest' | 'manrope' | 'cormorant_manrope' | 'plus_jakarta';
  radiusPx: 8 | 14 | 22;
  productCardVariant: ProductCardVariant;
  categoryCardVariant: CategoryCardVariant;
  promosPageVariant: PromosPageVariant;
  activeNavStyle: ActiveNavStyle;
  showDesktopFooter?: boolean;
  recommendedIconLibrary?: string;
  recommendedIconStyle?: string;
  themeSettings: StorefrontThemeSettings;
  updatedAt?: string;
}

export type IntegrationProviderId = 'telegram' | 'dadata' | 'tbank' | 'yookassa' | 'sms';

export interface IntegrationSecretFieldView {
  key: string;
  label: string;
  configured: boolean;
  source: 'database' | 'env' | 'none';
  maskedPreview: string | null;
}

export interface IntegrationConfigView {
  provider: IntegrationProviderId;
  title: string;
  subtitle: string;
  enabled: boolean;
  status: 'connected' | 'demo' | 'error';
  source: 'database' | 'env' | 'none';
  publicConfig: Record<string, string | boolean>;
  secrets: IntegrationSecretFieldView[];
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
  updatedAt: string | null;
}

export interface IntegrationTestResult {
  ok: boolean;
  message: string;
  details?: Record<string, string | number | boolean | null>;
  testedAt: string;
}

export interface PromosPageConfig {
  variant: PromosPageVariant;
  title: string;
  subtitle: string;
  showAutoDiscounts: boolean;
  showPromoCodes: boolean;
  showGiftBlocks: boolean;
  oneClickApply: boolean;
}

export interface StorefrontConfig {
  activePresetId: string;
  activeThemeId?: string;
  brandName: string;
  brandTagline: string;
  logoUrl?: string;
  primaryColor: string;
  secondaryColor: string;
  fontPair: 'onest' | 'manrope' | 'cormorant_manrope' | 'plus_jakarta';
  radiusPx: 8 | 14 | 22;
  announcementEnabled: boolean;
  announcementText: string;
  sectionOrder: HomepageSectionId[];
  hiddenSections: HomepageSectionId[];
  banners: StorefrontBanner[];
  themeSettings?: StorefrontThemeSettings;
  productCardVariant?: ProductCardVariant;
  categoryCardVariant?: CategoryCardVariant;
  promosPageConfig?: PromosPageConfig;
  activeNavStyle?: ActiveNavStyle;
  showDesktopFooter?: boolean;
  wheelPickerSoundEnabled?: boolean;
  savedThemes?: SavedStorefrontTheme[];
}

export interface BrandSettings {
  brandName: string;
  orderPrefix: string;
  supportPhone: string;
  supportEmail: string;
  links: {
    telegram: string;
    vk: string;
    yandexMaps: string;
    twoGis: string;
    whatsapp: string;
  };
  maxDiscountCapPercent: number;
  yandexMetrikaId: string;
  vkPixelId: string;
}

export interface LicenseState {
  planName: string;
  status: 'active' | 'grace_72h' | 'expired';
  maxBranches: number | null; // null = unlimited
  enforcementMode: 'none' | 'owner_banner' | 'addon_disabled' | 'orders_disabled' | 'suspended';
  addons: {
    onlinePayments: boolean;
    rfmMarketing: boolean;
    telegramMiniApp: boolean;
    posSync: boolean;
    yandexDelivery: boolean;
  };
  offlineLeaseHoursRemaining: number;
  targetVersion: string;
  currentVersion: string;
}

export interface SuperAdminSecrets {
  adminPath: string;
  yookassaShopId: string;
  yookassaConnected: boolean;
  tbankTerminalKey: string;
  tbankConnected: boolean;
  fiscal54FzEnabled: boolean;
  yandexDeliveryConnected: boolean;
  posProvider: 'none' | 'frontpad' | 'iiko';
  telegramWorkerUrl: string;
  cookieConsentEnabled: boolean;
}

export interface AppLogEntry {
  id: string;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR' | 'AUDIT';
  source: string;
  message: string;
}

export type OnlinePaymentProvider = 'yookassa' | 'tbank_sbp';

export interface PaymentSessionInfo {
  id: string;
  orderId: string;
  orderNumber: string;
  provider: OnlinePaymentProvider;
  mode: 'live' | 'sandbox';
  status: 'pending' | 'paid' | 'failed' | 'refunded';
  amount: number;
  confirmationUrl?: string;
  sandboxToken?: string;
  qrPayload?: string;
  externalPaymentId?: string;
  refundId?: string;
  createdAt: string;
}

export interface TelegramInlineButton {
  text: string;
  callbackData: string;
  nextStatus: OrderStatus;
}

export interface TelegramNotificationRecord {
  id: string;
  orderId?: string;
  orderNumber?: string;
  branchId: string;
  branchName: string;
  chatId: string;
  messageId?: string;
  text: string;
  buttons: TelegramInlineButton[];
  mode: 'live' | 'preview';
  deliveryStatus: 'sent' | 'queued_preview' | 'failed';
  errorText?: string;
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationsRuntimeStatus {
  yookassaConfigured: boolean;
  tbankConfigured: boolean;
  telegramConfigured: boolean;
  telegramWebhookSecretConfigured: boolean;
  appUrlConfigured: boolean;
  dadataConfigured?: boolean;
}

export type BonusTransactionType = 'welcome' | 'accrual' | 'spend' | 'refund' | 'manual';

export interface BonusTransaction {
  id: string;
  customerId: string;
  orderId?: string;
  orderNumber?: string;
  type: BonusTransactionType;
  amount: number; // positive for credit, negative for spend/debit
  balanceAfter: number;
  reason: string;
  actorName: string;
  createdAt: string;
}

export interface GuestOrderSummary {
  id: string;
  orderNumber: string;
  branchName: string;
  status: OrderStatus;
  fulfillment: FulfillmentType;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  subtotal: number;
  discountAmount: number;
  bonusSpent: number;
  deliveryFee: number;
  total: number;
  preorderSlot?: string;
  createdAt: string;
  items: {
    productId: string;
    productName: string;
    quantity: number;
    unitPrice: number;
  }[];
}

export interface GuestProfileSnapshot {
  customer: Customer;
  tier: {
    name: string;
    cashbackPercent: number;
    nextTierName?: string;
    amountToNextTier?: number;
  };
  orders: GuestOrderSummary[];
  transactions: BonusTransaction[];
}

export type FunnelEventType =
  | 'visit'
  | 'view_product'
  | 'add_to_cart'
  | 'checkout_start'
  | 'order_paid';

export interface GuestReview {
  id: string;
  orderId?: string;
  orderNumber?: string;
  branchId: string;
  branchName: string;
  authorName: string;
  rating: number; // 1..5
  comment: string;
  published: boolean;
  createdAt: string;
}

export interface AnalyticsBranchRow {
  branchId: string;
  branchName: string;
  revenue: number;
  ordersCount: number;
  avgCheck: number;
  cancelledCount: number;
  cancelRatePercent: number;
  topCancelReason: string;
  avgSlaMinutes: number;
  prepMinutes: number;
}

export interface AnalyticsAbcRow {
  productId: string;
  dish: string;
  qtySold: number;
  revenue: number;
  shareRevenuePct: number;
  cumulativePct: number;
  abc: 'A' | 'B' | 'C';
}

export interface AnalyticsSummarySnapshot {
  totalRevenue: number;
  totalOrders: number;
  avgCheck: number;
  cancelledCount: number;
  cancelRatePercent: number;
  deliverySharePercent: number;
  onlinePaymentSharePercent: number;
  repeatGuestSharePercent: number;
  branchBreakdown: AnalyticsBranchRow[];
  funnel: {
    key: FunnelEventType;
    step: string;
    count: number;
    pct: number;
  }[];
  abcMenu: AnalyticsAbcRow[];
  promoRoi: {
    id: string;
    title: string;
    code?: string;
    usageCount: number;
    revenueAttributed: number;
    avgCheck: number;
  }[];
  reviewsSummary: {
    avgRating: number;
    totalCount: number;
  };
  generatedAt: string;
}



