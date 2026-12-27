export type UserRole = 'SUPER_ADMIN' | 'OWNER' | 'BRANCH_MANAGER';

export type NavSectionId =
  | 'dashboard'
  | 'orders'
  | 'reservations'
  | 'products'
  | 'categories'
  | 'modifiers'
  | 'collections'
  | 'recommendations'
  | 'catalog_io'
  | 'marketing'
  | 'analytics'
  | 'design'
  | 'icons'
  | 'pages'
  | 'branches'
  | 'brand_site'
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
export type PaymentStatus = 'paid' | 'pending' | 'authorized' | 'partially_refunded' | 'refunded' | 'unknown';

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

export interface KitchenModification {
  kind: 'exclude' | 'substitute' | 'add';
  groupName: string;
  ingredient: string;
  replacement?: string;
  quantity?: number;
}

export interface OrderItem {
  id: string;
  productId: string;
  productName: string;
  variantId?: string;
  variantName?: string;
  quantity: number;
  unitPrice: number;
  modifiers: OrderItemModifierSummary[];
  selectionsSnapshot?: Record<string, Record<string, number>>;
  kitchenModifications?: KitchenModification[];
  unitWeightGrams?: number;
  unitKcal?: number;
  missingNutritionData?: boolean;
}

export type OrderSourceChannel = 'web' | 'pwa' | 'tma' | 'manual_operator' | 'sandbox_preview';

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
  revision?: number;
  isTest?: boolean;
  quoteId?: string;
  sourceChannel?: OrderSourceChannel;
  paymentExpiresAtMs?: number;
  customerConsentRequired?: boolean;
  refundedAmount?: number;
  createdAtMs?: number;
  courierId?: string;
  courierName?: string;
  courierPhone?: string;
}

export type ModifierGroupType =
  | 'single_required'
  | 'single_optional'
  | 'multi'
  | 'quantity'
  | 'exclude';

export type ModifierPriceMode = 'delta' | 'override' | 'free';
export type ModifierOptionAvailabilityMode = 'inherit' | 'force_on' | 'force_off';
export type ModifierNutritionMode = 'add' | 'subtract' | 'replace';

export interface ModifierOptionBranchAvailability {
  inStock: boolean;
  stopUntil?: string | null;
  availabilityMode?: ModifierOptionAvailabilityMode;
}

export interface ModifierDependencyRule {
  groupId: string;
  optionId: string;
  mode?: 'show_if_selected' | 'hide_if_selected';
}

export interface ModifierOption {
  id: string;
  name: string;
  priceMode: ModifierPriceMode;
  priceValue: number;
  branchPrices?: Record<string, number>;
  weightDeltaGrams?: number;
  kcalDelta?: number;
  proteinDelta?: number;
  fatDelta?: number;
  carbsDelta?: number;
  nutritionMode?: ModifierNutritionMode;
  nutritionKnown?: boolean;
  allergens?: string[];
  inStock: boolean;
  stopUntil?: string | null;
  availabilityMode?: ModifierOptionAvailabilityMode;
  branchAvailability?: Record<string, ModifierOptionBranchAvailability>;
  isDefault?: boolean;
  maxQty?: number;
  mutuallyExclusiveWith?: string[];
  dependsOn?: ModifierDependencyRule;
  ingredientName?: string;
  replacementIngredient?: string;
  isSubstitution?: boolean;
  isImmutable?: boolean;
}

export interface ModifierGroup {
  id: string;
  name: string;
  description?: string;
  sortOrder?: number;
  type: ModifierGroupType;
  minSelect: number;
  maxSelect: number;
  freeUnitsIncluded?: number;
  maxTotalSelections?: number;
  dependsOn?: ModifierDependencyRule;
  isTemplate?: boolean;
  templateCategory?: 'sushi' | 'pizza' | 'burger' | 'coffee' | 'custom';
  options: ModifierOption[];
}

export type ModifierInheritanceMode = 'inherit' | 'add' | 'exclude' | 'override' | 'replace';

export interface ProductModifierOverrideRule {
  mode: ModifierInheritanceMode;
  groupId: string;
  overrideGroup?: Partial<Omit<ModifierGroup, 'id'>>;
}

export interface ProductVariant {
  id: string;
  name: string;
  priceOverride?: number;
  weightGrams?: number;
  kcal?: number;
  inStock?: boolean;
  modifierGroupIds?: string[];
  modifierOverrides?: ProductModifierOverrideRule[];
}

export interface ModifierConfigDiagnostic {
  severity: 'error' | 'warning';
  code: string;
  groupId: string;
  groupName: string;
  message: string;
}

export type RepeatOrderUnavailablePolicy =
  | 'require_confirm'
  | 'drop_unavailable_option'
  | 'block_item';

export interface CartCheckoutPolicy {
  priceChangeConfirmThresholdPercent: number;
  priceChangeConfirmThresholdRub: number;
  repeatOrderUnavailablePolicy: RepeatOrderUnavailablePolicy;
  allergenWarningText: string;
  showMissingNutritionNotice: boolean;
}

export type CartRevalidateItemStatus =
  | 'ok'
  | 'price_changed'
  | 'option_stopped'
  | 'product_stopped'
  | 'product_removed'
  | 'invalid_configuration';

export interface CartRevalidateItemDiff {
  cartKey: string;
  canonicalKey: string;
  productId: string;
  productName: string;
  variantId?: string;
  quantity: number;
  status: CartRevalidateItemStatus;
  previousUnitPrice?: number;
  currentUnitPrice: number;
  priceDeltaRub: number;
  priceDeltaPercent: number;
  requiresPriceConfirmation: boolean;
  blocking: boolean;
  messages: string[];
  normalizedSelections: Record<string, Record<string, number>>;
  modifierLabels: string[];
  unitWeightGrams: number;
  unitKcal: number;
  missingNutritionData: boolean;
  allergenWarnings: string[];
}

export interface CartRevalidateResponse {
  branchId: string;
  branchName: string;
  valid: boolean;
  hasBlockingIssues: boolean;
  requiresPriceConfirmation: boolean;
  previousSubtotal: number;
  currentSubtotal: number;
  subtotalDeltaRub: number;
  items: CartRevalidateItemDiff[];
  allergenNotice: string;
  policy: CartCheckoutPolicy;
}

export interface RepeatOrderConflict {
  productId: string;
  productName: string;
  code:
    | 'PRODUCT_REMOVED'
    | 'PRODUCT_STOPPED'
    | 'OPTION_STOPPED'
    | 'INVALID_CONFIGURATION'
    | 'PRICE_CHANGED'
    | 'OPTION_DROPPED';
  message: string;
  blocking: boolean;
}

export interface RepeatOrderRestoredLine {
  canonicalKey: string;
  productId: string;
  productName: string;
  variantId?: string;
  quantity: number;
  unitPrice: number;
  previousUnitPrice: number;
  selections: Record<string, Record<string, number>>;
  modifierLabels: string[];
  unitWeightGrams: number;
  unitKcal: number;
  missingNutritionData: boolean;
  allergenWarnings: string[];
}

export interface RepeatOrderResponse {
  orderId: string;
  orderNumber: string;
  branchId: string;
  policyApplied: RepeatOrderUnavailablePolicy;
  requiresConfirmation: boolean;
  restoredItems: RepeatOrderRestoredLine[];
  conflicts: RepeatOrderConflict[];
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

export type ProductLifecycleStatus = 'draft' | 'published' | 'unpublished' | 'archived';
export type BranchAvailabilityMode = 'inherit' | 'available' | 'stop';

export interface ProductAttributeValue {
  key: string;
  label: string;
  value: string;
  unit?: string;
}

export interface BranchProductOverride {
  branchId: string;
  inStock: boolean;
  availabilityMode?: BranchAvailabilityMode;
  localPrice?: number;
  localOldPrice?: number;
  stopUntil?: string | null;
  stopReason?: string;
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
  lifecycleStatus?: ProductLifecycleStatus;
  hardBlock?: boolean;
  hardBlockReason?: string;
  stopUntil?: string | null;
  attributes?: ProductAttributeValue[];
  modifierGroupIds: string[];
  modifierOverrides?: ProductModifierOverrideRule[];
  variants?: ProductVariant[];
  lockedIngredients?: string[];
  upsellProductIds: string[];
  branchOverrides: BranchProductOverride[];
  externalId?: string;
  sortOrder?: number;
  popularityScore?: number;
  tags?: string[];
  revision?: number;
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

export type PromotionStatus = 'draft' | 'active' | 'paused' | 'ended' | 'archived';
export type PromotionVisibility = 'public' | 'private';
export type PromotionDiscountBase = 'original' | 'after_previous';

export type PromotionConditionField =
  | 'branch'
  | 'fulfillment'
  | 'subtotal'
  | 'item_count'
  | 'product'
  | 'category'
  | 'variant'
  | 'collection'
  | 'rfm_segment'
  | 'orders_count'
  | 'birthday_window'
  | 'source_channel'
  | 'payment_method';

export type PromotionConditionOperator =
  | 'in'
  | 'not_in'
  | 'gte'
  | 'lte'
  | 'eq'
  | 'neq'
  | 'is_true';

export interface PromotionConditionLeaf {
  kind: 'leaf';
  id: string;
  field: PromotionConditionField;
  operator: PromotionConditionOperator;
  values?: string[];
  numberValue?: number;
  booleanValue?: boolean;
}

export interface PromotionConditionGroup {
  kind: 'group';
  id: string;
  logic: 'AND' | 'OR';
  nodes: PromotionConditionNode[];
}

export type PromotionConditionNode = PromotionConditionLeaf | PromotionConditionGroup;

export interface PromotionScopeFilter {
  includeProductIds?: string[];
  excludeProductIds?: string[];
  includeCategoryIds?: string[];
  excludeCategoryIds?: string[];
  includeCollectionIds?: string[];
  excludeCollectionIds?: string[];
}

export interface PromotionGiftOption {
  productId: string;
  variantId?: string;
  label?: string;
  priority?: number;
}

export interface PromotionGiftConfig {
  mode: 'fixed' | 'choice' | 'multi';
  giftOptions: PromotionGiftOption[];
  maxGifts: number;
  modifiersPolicy: 'free' | 'paid';
  autoRemoveOnConditionLoss: boolean;
  autoReplaceIfOutOfStock: boolean;
}

export interface PromotionBuyGetConfig {
  buyQty: number;
  getQty: number;
  buyScope?: PromotionScopeFilter;
  rewardScope?: PromotionScopeFilter;
  rewardDiscountType: 'free' | 'percent' | 'fixed';
  rewardDiscountValue: number;
  targetStrategy: 'cheapest' | 'most_expensive' | 'matching';
  maxRepeats?: number;
}

export interface PromotionRule {
  id: string;
  title: string;
  mechanic: PromotionMechanic;
  active: boolean;
  status?: PromotionStatus;
  visibility?: PromotionVisibility;
  description?: string;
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
  compatibilityGroup?: string;
  discountBase?: PromotionDiscountBase;
  conditionAst?: PromotionConditionGroup;
  scope?: PromotionScopeFilter;
  giftConfig?: PromotionGiftConfig;
  buyGetConfig?: PromotionBuyGetConfig;
  priority: number;
  usageCount: number;
  revenueAttributed: number;
  usageLimitTotal?: number;
  usageLimitPerCustomer?: number;
  usageLimitPerPeriod?: {
    period: 'day' | 'week' | 'month';
    limit: number;
  };
  startsAt?: string;
  endsAt?: string;
  revision?: number;
}

export interface BonusTier {
  id: string;
  name: string;
  minSpentTotal: number;
  cashbackPercent: number;
  icon?: string;
  color?: string;
  minPaidOrders?: number;
  periodDays?: number;
  graceDays?: number;
  allowDowngrade?: boolean;
}

export type BonusExpirationMode = 'fixed_days' | 'never' | 'inactivity';
export type BonusReversalPolicy = 'clamp_zero' | 'allow_negative';

export interface BonusCashbackRuleOverride {
  id: string;
  label: string;
  branchId?: string;
  channel?: OrderSourceChannel;
  segment?: RfmSegment;
  cashbackBonusPercent: number; // additive % override
  enabled: boolean;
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
  excludedProductIds?: string[];
  expirationMode?: BonusExpirationMode;
  delayedAccrualHours?: number;
  allowSpendingWithPromos?: boolean;
  allowSpendingOnDelivery?: boolean;
  insufficientReversalPolicy?: BonusReversalPolicy;
  cashbackOverrides?: BonusCashbackRuleOverride[];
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
  email?: string;
  birthday?: string;
  birthDateLockedUntil?: string;
  birthDateChangesCount?: number;
  marketingOptIn?: boolean;
  marketingChannels?: Partial<Record<MarketingCampaignChannel, boolean>>;
  timezone?: string;
  savedAddresses: string[];
  ordersCount: number;
  totalSpent: number;
  avgCheck: number;
  bonusBalance: number;
  bonusHeld?: number;
  daysSinceLastOrder: number;
  favoriteDish: string;
  operatorNote: string;
  tags?: string[];
  blacklisted?: boolean;
  blacklistReason?: string;
  telegramConnected: boolean;
  segment: RfmSegment;
  revision?: number;
}

export type MarketingCampaignChannel =
  | 'telegram_bot'
  | 'telegram_mini_app'
  | 'sms_ru'
  | 'email_smtp'
  | 'web_push'
  | 'cabinet_inbox';
export type MarketingCampaignStatus = 'draft' | 'queued' | 'sent' | 'partial' | 'failed';

export interface MarketingCampaign {
  id: string;
  name: string;
  targetSegment: RfmSegment;
  channel: MarketingCampaignChannel;
  fallbackChannel?: MarketingCampaignChannel;
  message: string;
  subject?: string;
  promoCode?: string;
  utmCampaign?: string;
  budgetRub?: number;
  attributionWindowDays?: number;
  burningBonusAmount?: number;
  burningBonusDays?: number;
  sentCount: number;
  ordersConverted: number;
  revenueGenerated: number;
  refundedRevenue?: number;
  netRevenueGenerated?: number;
  roiPercent?: number | null;
  status: MarketingCampaignStatus;
  createdAt: string;
  targetCount?: number;
  failedCount?: number;
  skippedCount?: number;
  bonusGrantedTotal?: number;
  createdAtMs?: number;
  completedAt?: string;
  lastError?: string;
}

export interface DeliveryZonePolygon {
  id: string;
  name: string;
  color: string;
  deliveryFee: number;
  freeFromAmount: number;
  minOrderAmount: number;
  etaMinutes: string;
  active?: boolean;
  streetKeywords?: string[];
  points: [number, number][]; // Legacy SVG 0..100 normalized polygon coords
  geoPoints?: [number, number][]; // Real GPS [lat, lon] polygon coordinates for Leaflet map & routing
  geoHoles?: [number, number][][]; // ARC-101: Exclusion holes inside the delivery polygon
  extraGeoPolygons?: [number, number][][]; // ARC-101: Additional polygons for MultiPolygon zones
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
  maxActiveKitchenOrders?: number | null; // Chapter 13 (ARC-137): kitchen capacity cap
  warnLoadPercent?: number; // default 75
  overloadExtraMinutes?: number; // default +15 min dynamic ETA
  autoPauseOnOverload?: boolean; // block ASAP orders when activeOrders >= maxActiveKitchenOrders
  maxOrdersPerPreorderSlot?: number | null; // Chapter 13 (ARC-140): slot capacity cap
  slaWarnMinutes?: number; // Chapter 13 (ARC-139): default 25
  slaCriticalMinutes?: number; // Chapter 13 (ARC-139): default 40
  paymentCash: boolean;
  paymentTerminal: boolean;
  paymentTransfer: boolean;
  telegramChatId: string;
  zones: DeliveryZonePolygon[];
  revision?: number;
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
  dayKey: 'today' | 'tomorrow' | (string & {});
  dayLabel: string;
  timeLabel: string;
  usedCount?: number;
  capacity?: number | null;
  remaining?: number | null;
  full?: boolean;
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
  kitchenLoadStatus?: BranchKitchenLoadStatus;
  dynamicPrepMinutes?: number;
  canAcceptAsap?: boolean;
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
  mfaEnabled?: boolean;
  accessExpiresAt?: string | null;
  archived?: boolean;
  isBreakGlass?: boolean;
  lockedUntil?: string | null;
}

export type ContentPagePlacement = 'header' | 'footer' | 'hidden';

export interface ContentPageBlock {
  id: string;
  type: 'summary' | 'paragraph' | 'callout' | 'steps' | 'table' | 'image' | 'faq' | 'cta';
  title?: string;
  body: string;
  tone?: 'info' | 'tip' | 'warning';
  imageUrl?: string;
  ctaLabel?: string;
  ctaUrl?: string;
  faqItems?: { q: string; a: string }[];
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

export type HomepageSectionId =
  | 'banners'
  | 'categories'
  | 'hits'
  | 'promos'
  | 'combos'
  | 'about'
  | 'zones'
  | 'reviews';

export type HeroBannerStyle = 'hero_gradient' | 'split_media' | 'compact_banner' | 'dark_spotlight';

export type HeroBannerAction = 'catalog' | 'promos' | 'booking' | 'custom';

export interface StorefrontBanner {
  id: string;
  title: string;
  subtitle: string;
  ctaLabel: string;
  imageDesktop: string;
  active: boolean;
  style?: HeroBannerStyle;
  ctaAction?: HeroBannerAction;
  ctaUrl?: string;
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
  | 'square_showcase'
  | 'glass_float'
  | 'minimal_gallery'
  | 'split_horizontal'
  | 'price_pill_hero'
  | 'neon_accent_border'
  | 'soft_elevated'
  | 'chef_magazine'
  | 'badge_ribbon'
  | 'darkroom_cinema'
  | 'bento_micro'
  | 'underline_clean'
  | 'duo_tone_footer'
  | (string & {});

export type CategoryCardVariant =
  | 'photo_overlay'
  | 'clean_caption'
  | 'compact_chip'
  | 'square_tile'
  | 'circle_avatar'
  | 'glass_caption'
  | 'polaroid_frame'
  | 'horizontal_banner'
  | 'accent_border_tile'
  | 'minimal_text_badge'
  | 'editorial_tall'
  | 'floating_pill'
  | 'duotone_strip'
  | 'soft_inset'
  | 'center_spotlight'
  | 'bento_count'
  | (string & {});

export type PromosPageVariant =
  | 'promo_grid_2col'
  | 'editorial_banners'
  | 'ticket_coupons'
  | 'glass_cards'
  | 'gradient_hero'
  | 'minimal_rows'
  | 'accent_sidebar'
  | 'boarding_pass'
  | 'floating_badge'
  | 'outlined_luxury'
  | 'split_showcase'
  | 'bento_mosaic'
  | 'ribbon_corner'
  | 'soft_card_elevated'
  | 'dark_contrast'
  | 'clean_divider'
  | (string & {});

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
  | 'bold_minimal'
  | 'glass_capsule'
  | 'double_underline'
  | 'bracket_focus'
  | 'soft_glow_halo'
  | 'bottom_pill_bar'
  | 'invert_contrast';

export type BrandNameStyle =
  | 'clean_bold'
  | 'editorial_serif'
  | 'uppercase_tracked'
  | 'accent_gradient'
  | 'pill_badge'
  | 'solid_stamp'
  | 'outlined_box'
  | 'dot_accent'
  | 'vertical_bar'
  | 'underline_mark'
  | 'monogram_lockup'
  | 'split_two_tone'
  | 'luxury_spaced'
  | 'bracket_emblem'
  | 'glass_tag'
  | 'neon_signature';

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
  brandNameStyle?: BrandNameStyle;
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
  brandNameStyle?: BrandNameStyle;
  showDesktopFooter?: boolean;
  wheelPickerSoundEnabled?: boolean;
  savedThemes?: SavedStorefrontTheme[];
}

export type BranchReservationOverride = Partial<{
  enabled: boolean;
  durationOptions: number[];
  defaultDurationMinutes: number;
  blackoutDates: string[];
  disabledWeekdays: number[];
  maxGuests: number;
  maxDaysAhead: number;
  minLeadMinutes: number;
  bookingOpenTime: string;
  bookingCloseTime: string;
  autoConfirm: boolean;
  guestPolicyNote: string;
}>;

export interface ReservationSettings {
  enabled: boolean;
  durationOptions: number[];
  defaultDurationMinutes: number;
  blackoutDates: string[];
  disabledWeekdays: number[];
  maxGuests: number;
  maxDaysAhead: number;
  minLeadMinutes: number;
  bookingOpenTime: string;
  bookingCloseTime: string;
  autoConfirm: boolean;
  guestPolicyNote: string;
  branchOverrides?: Record<string, BranchReservationOverride>;
}

export type SocialChannelType =
  | 'telegram'
  | 'vk'
  | 'whatsapp'
  | 'instagram'
  | 'youtube'
  | 'yandexMaps'
  | 'twoGis'
  | 'rutube'
  | 'website';

export interface SocialChannelItem {
  id: string;
  type: SocialChannelType;
  label: string;
  url: string;
  enabled: boolean;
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
  socialChannels?: SocialChannelItem[];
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
  status: 'pending' | 'authorized' | 'paid' | 'failed' | 'unknown' | 'cancelled' | 'partially_refunded' | 'refunded';
  amount: number;
  currency?: string;
  accountId?: string;
  confirmationUrl?: string;
  sandboxToken?: string;
  qrPayload?: string;
  externalPaymentId?: string;
  refundId?: string;
  refundedAmount?: number;
  providerStatus?: string;
  lastError?: string;
  reconciledAtMs?: number;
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
    icon?: string;
    color?: string;
    nextTierName?: string;
    amountToNextTier?: number;
    paidSpentTotal?: number;
    paidOrdersCount?: number;
    overrideReason?: string;
  };
  orders: GuestOrderSummary[];
  transactions: BonusTransaction[];
  lots?: BonusLotRecord[];
  expiringSoon?: {
    amount: number;
    earliestExpiresAt: string;
  } | null;
  activeSessionsCount?: number;
  addresses?: CustomerAddressRecord[];
  favoriteProductIds?: string[];
  unreadInboxCount?: number;
  referralCode?: string;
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
  replyText?: string;
  repliedBy?: string | null;
  repliedAt?: string | null;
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
  netRevenue?: number;
  grossRevenue?: number;
  refundedTotal?: number;
  promoDiscountsTotal?: number;
  bonusDiscountsTotal?: number;
  totalOrders: number;
  avgCheck: number;
  cancelledCount: number;
  cancelRatePercent: number;
  deliverySharePercent: number;
  onlinePaymentSharePercent: number;
  repeatGuestSharePercent: number;
  period?: AnalyticsPeriodKey;
  fromDate?: string | null;
  toDate?: string | null;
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

export type ApiErrorCategory =
  | 'validation'
  | 'auth'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'rate_limit'
  | 'business'
  | 'internal';

export interface ApiFieldError {
  field: string;
  code: string;
  message: string;
}

export interface ApiErrorPayload {
  code: string;
  category: ApiErrorCategory;
  message: string;
  requestId: string;
  fieldErrors?: ApiFieldError[];
  warnings?: string[];
  context?: Record<string, unknown>;
}

export interface ApiErrorEnvelope {
  error: ApiErrorPayload;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  sort?: string;
  order: 'asc' | 'desc';
}

export interface PaginatedResponse<T> {
  items: T[];
  meta: PaginationMeta;
}

export interface ApiPlatformConfig {
  idempotencyTtlHours: number;
}

export interface ApiErrorEventRecord {
  id: string;
  requestId: string;
  method: string;
  path: string;
  statusCode: number;
  errorCode: string;
  category: ApiErrorCategory;
  message: string;
  actorRole?: string | null;
  fieldErrors?: ApiFieldError[];
  createdAt: string;
  createdAtMs: number;
}

export type ApiContour = 'public' | 'admin' | 'system' | 'integration';

export interface ApiRouteContractSummary {
  id: string;
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  contour: ApiContour;
  summary: string;
  auth: 'public' | 'authenticated' | 'super_admin';
  idempotent: boolean;
  optimisticConcurrency: boolean;
  paginated: boolean;
  validatedByZod: boolean;
}

export interface IdempotencyStats {
  totalKeys: number;
  activeKeys: number;
  completedKeys: number;
  inProgressKeys: number;
  expiredKeys: number;
}

export interface ApiDiagnosticsPayload {
  apiVersion: string;
  openApiVersion: string;
  canonicalPrefix: string;
  config: ApiPlatformConfig;
  contractsCount: number;
  contracts: ApiRouteContractSummary[];
  idempotencyStats: IdempotencyStats;
  errorCountsByCategory: Record<string, number>;
  recentErrors: ApiErrorEventRecord[];
  generatedAt: string;
}

export type OutboxVisibility = 'public' | 'admin' | 'internal';

export interface OutboxEventRecord {
  seq: number;
  id: string;
  eventType: string;
  eventVersion: number;
  aggregateType: string;
  aggregateId: string;
  branchId?: string | null;
  visibility: OutboxVisibility;
  payload: Record<string, unknown>;
  traceId?: string | null;
  createdAt: string;
  createdAtMs: number;
  publishedAt?: string | null;
}

export type BackgroundJobStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'dead_letter';

export type BackgroundJobQueue = 'default' | 'notifications' | 'finance' | 'maintenance';

export interface BackgroundJobRecord {
  id: string;
  jobType: string;
  queue: BackgroundJobQueue;
  priority: number;
  status: BackgroundJobStatus;
  payload: Record<string, unknown>;
  runAtMs: number;
  leaseOwner?: string | null;
  leaseExpiresAtMs?: number | null;
  attempts: number;
  maxAttempts: number;
  backoffSec: number;
  idempotencyKey?: string | null;
  dependsOn?: string | null;
  progress: number;
  lastError?: string | null;
  result?: Record<string, unknown> | null;
  createdAt: string;
  createdAtMs: number;
  updatedAt: string;
  updatedAtMs: number;
  completedAtMs?: number | null;
}

export interface WorkerScheduleIntervals {
  paymentsReconcileMin: number;
  loyaltyExpireMin: number;
  crmRfmRecalcMin: number;
  logRetentionMin: number;
  licenseHeartbeatMin: number;
  backupVerifyMin: number;
}

export interface WorkerRuntimeConfig {
  concurrency: number;
  pollIntervalMs: number;
  leaseDurationSec: number;
  outboxRetentionHours: number;
  schedules: WorkerScheduleIntervals;
}

export interface WorkerStatusSnapshot {
  workerId: string;
  running: boolean;
  activeJobs: number;
  processedTotal: number;
  failedTotal: number;
  reclaimedTotal: number;
  lastTickAt: string | null;
}

export interface WorkerOpsSnapshot {
  worker: WorkerStatusSnapshot;
  config: WorkerRuntimeConfig;
  countsByStatus: Record<BackgroundJobStatus, number>;
  countsByQueue: Record<string, number>;
  outboxStats: {
    totalEvents: number;
    unpublishedCount: number;
    latestSeq: number;
    sseAdminClients: number;
    ssePublicClients: number;
  };
  jobs: BackgroundJobRecord[];
  recentOutbox: OutboxEventRecord[];
  generatedAt: string;
}

// Chapter 05 (ARC-156, ARC-160): Staff Security, MFA, Managed Sessions & Secret Vault

export interface SecurityPolicyConfig {
  mandatoryMfaRoles: UserRole[];
  minPasswordLength: number;
  requirePasswordMixedCase: boolean;
  requirePasswordDigit: boolean;
  maxFailedLoginAttempts: number;
  lockoutMinutes: number;
  sessionIdleTtlHours: number;
  sessionAbsoluteTtlHours: number;
  maxConcurrentSessionsPerUser: number;
  stepUpTtlMinutes: number;
  allowEnvPasscodeInDev: boolean;
}

export interface StaffSessionView {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  userRole: UserRole;
  authMethod: 'password' | 'ed25519_sso' | 'passcode' | 'invitation';
  ipAddress: string;
  userAgent: string;
  createdAt: string;
  lastActiveAt: string;
  idleExpiresAt: string;
  expiresAt: string;
  mfaVerified: boolean;
  stepUpActive: boolean;
  isCurrent: boolean;
}

export interface StaffInvitationView {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  branchIds: string[];
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  accessExpiresAt: string | null;
  isBreakGlass: boolean;
  status: 'pending' | 'accepted' | 'expired' | 'revoked';
}

export interface MfaStatusView {
  enabled: boolean;
  mandatoryForRole: boolean;
  unusedRecoveryCodes: number;
  stepUpActive: boolean;
  stepUpExpiresAt: string | null;
}

export interface MfaEnrollmentStartResponse {
  secret: string;
  otpAuthUri: string;
  qrCodeDataUrl: string;
  issuer: string;
  accountName: string;
}

export interface VaultSecretMetaView {
  id: string;
  scope: string;
  provider: string;
  secretKey: string;
  keyVersion: number;
  aad: string;
  maskedPreview: string;
  updatedAt: string;
  rotatedAt: string | null;
  updatedBy: string;
}

export interface VaultAuditLogRecord {
  id: string;
  action: string;
  actorId: string;
  actorName: string;
  scope: string;
  secretKey: string;
  keyVersion: number;
  details: string;
  createdAt: string;
}

export interface VaultStatusSnapshot {
  masterKeySource: 'env_vault_master_key' | 'env_integrations_master_key' | 'ephemeral_dev';
  masterKeyConfiguredInEnv: boolean;
  masterKeyStoredInDatabase: false;
  algorithm: 'AES-256-GCM+HKDF-SHA256+AAD';
  activeKeyVersion: number;
  lastRotatedAt: string | null;
  lastRotatedBy: string | null;
  totalSecrets: number;
  secretsByVersion: Record<string, number>;
  secrets: VaultSecretMetaView[];
  recentAudit: VaultAuditLogRecord[];
  stepUpActive: boolean;
  checkedAt: string;
}

// Chapter 06 (ARC-157, ARC-158, ARC-159): Granular RBAC, Branch Scope & API Defense in Depth

export type PermissionKey =
  | 'orders.read'
  | 'orders.update_status'
  | 'orders.cancel'
  | 'orders.transfer'
  | 'orders.refund'
  | 'orders.refund_approve'
  | 'orders.export'
  | 'finance.read_totals'
  | 'catalog.read'
  | 'catalog.edit_branch_stock'
  | 'catalog.edit_global'
  | 'branches.read'
  | 'branches.edit_local'
  | 'branches.edit_global'
  | 'branches.scope_all'
  | 'marketing.manage'
  | 'cms.manage'
  | 'crm.read'
  | 'crm.read_notes'
  | 'crm.manage_bonuses'
  | 'storefront.manage'
  | 'icons.manage'
  | 'ai.use'
  | 'integrations.manage'
  | 'team.read'
  | 'team.manage'
  | 'rbac.manage'
  | 'analytics.read'
  | 'security.manage'
  | 'ops.super_admin';

export interface PermissionDefinition {
  key: PermissionKey;
  module: string;
  label: string;
  description: string;
  sensitive?: boolean;
}

export interface RbacRoleLimits {
  maxRefundWithoutApproval: number;
  maxBonusAdjustWithoutApproval: number;
}

export interface RbacRoleRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  isSystem: boolean;
  branchScoped: boolean;
  permissions: PermissionKey[];
  limits: RbacRoleLimits;
  createdAt: string;
  updatedAt: string;
}

export interface RbacUserOverrideRecord {
  id: string;
  userId: string;
  permissionKey: PermissionKey;
  effect: 'allow' | 'deny';
  reason: string;
  expiresAtMs: number | null;
  createdBy: string;
  createdAt: string;
}

export interface RbacUserAccessSummary {
  userId: string;
  email: string;
  name: string;
  baseRole: UserRole;
  branchIds: string[];
  active: boolean;
  assignedRoleIds: string[];
  effectiveRoleIds: string[];
  effectiveRoleNames: string[];
  branchScoped: boolean;
  effectivePermissions: PermissionKey[];
  limits: RbacRoleLimits;
  overrides: RbacUserOverrideRecord[];
}

export interface RbacApprovalRequestView {
  id: string;
  userId: string;
  actionKey: string;
  resourceType: string;
  resourceId: string;
  branchId: string | null;
  amount: number;
  status: 'pending' | 'approved' | 'rejected';
  decidedBy: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export interface RbacCatalogPayload {
  permissions: PermissionDefinition[];
  roles: RbacRoleRecord[];
  users: RbacUserAccessSummary[];
  approvalRequests: RbacApprovalRequestView[];
}

export interface PermissionSimulationResult {
  allowed: boolean;
  reasonCode:
    | 'ALLOWED'
    | 'DENIED_BY_OVERRIDE'
    | 'MISSING_PERMISSION'
    | 'BRANCH_SCOPE_DENIED'
    | 'APPROVAL_REQUIRED'
    | 'USER_INACTIVE';
  explanation: string;
  userId: string;
  userName: string;
  permissionKey: PermissionKey;
  branchId: string | null;
  amount: number | null;
  matchedRoles: string[];
  matchedOverride: RbacUserOverrideRecord | null;
  branchScoped: boolean;
  allowedBranchIds: string[];
  effectiveLimits: RbacRoleLimits;
}

export interface SecurityRateLimitBucketConfig {
  windowSec: number;
  maxRequests: number;
}

export interface SecurityDefenseConfig {
  rateLimits: {
    auth: SecurityRateLimitBucketConfig;
    otp: SecurityRateLimitBucketConfig;
    checkout: SecurityRateLimitBucketConfig;
    webhooks: SecurityRateLimitBucketConfig;
    admin: SecurityRateLimitBucketConfig;
  };
  ssrfBlockPrivateNetworks: boolean;
  webhookReplayWindowSec: number;
  strictUploadMagicBytes: boolean;
  cspEnabled: boolean;
}

export type SecurityAnomalyCategory =
  | 'rate_limit_exceeded'
  | 'branch_scope_violation'
  | 'ssrf_blocked'
  | 'upload_rejected'
  | 'webhook_replay'
  | 'permission_denied';

export interface SecurityAnomalyEvent {
  id: string;
  category: SecurityAnomalyCategory;
  severity: 'info' | 'warning' | 'high' | 'critical';
  ipAddress: string;
  userId: string | null;
  path: string;
  details: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface SsrfCheckResult {
  url: string;
  allowed: boolean;
  reason: string;
  normalizedHost?: string;
}

// ---------------- CHAPTER 07: CENTRAL LICENSING, ED25519 SSO & ENTITLEMENTS ----------------

export type LicenseMode = 'active' | 'warning' | 'grace' | 'restricted' | 'suspended';

export type EntitlementModuleKey =
  | 'ai_gateway'
  | 'telegram_mini_app'
  | 'pos_integrations'
  | 's3_storage'
  | 'design_studio'
  | 'loyalty_advanced'
  | 'delivery_zones_geo';

export type LicenseEntitlements = Record<EntitlementModuleKey, boolean>;

export interface LicenseLimits {
  maxBranches: number | null;
  maxProducts: number | null;
  maxStaffUsers: number | null;
}

export interface InstanceIdentityRecord {
  instanceId: string;
  tenantId: string;
  tenantName: string;
  subscriptionId: string;
  domain: string;
  appVersion: string;
  centralPlatformUrl: string;
  enrolledAt: string;
  reboundAt: string | null;
  heartbeatStatus: 'ok' | 'offline' | 'unconfigured' | 'error';
  lastHeartbeatAt: string | null;
  lastHeartbeatError: string;
}

export interface SsoTrustedKeyRecord {
  kid: string;
  issuer: string;
  publicKeyPem: string;
  fingerprint: string;
  status: 'active' | 'rotated' | 'revoked';
  label: string;
  createdAt: string;
  revokedAt: string | null;
}

export interface LicenseLeasePayload {
  leaseId: string;
  kid: string;
  instanceId: string;
  planCode: string;
  planName: string;
  issuedAtMs: number;
  paidUntilMs: number;
  graceUntilMs: number;
  suspended?: boolean;
  entitlements: Partial<LicenseEntitlements>;
  limits: Partial<LicenseLimits>;
}

export interface LicenseLeaseRecord {
  id: string;
  leaseId: string;
  kid: string;
  instanceId: string;
  planCode: string;
  planName: string;
  issuedAt: string;
  paidUntil: string;
  graceUntil: string;
  monotonicSeenAt: string;
  suspended: boolean;
  entitlements: LicenseEntitlements;
  limits: LicenseLimits;
  source: 'central_heartbeat' | 'manual_upload' | 'enrollment_bootstrap';
  createdAt: string;
}

export interface LicenseEmergencyOverride {
  active: boolean;
  forcedMode: 'active' | 'warning' | 'grace';
  reason: string;
  actor: string;
  activatedAt: string;
  expiresAt: string;
  expiresAtMs: number;
}

export interface LicenseModeHistoryEntry {
  id: string;
  previousMode: string;
  nextMode: string;
  reason: string;
  actor: string;
  leaseId: string | null;
  createdAt: string;
}

export interface LicenseUsageMetrics {
  branchesCount: number;
  productsCount: number;
  activeStaffCount: number;
}

export interface LicenseEffectiveStatus {
  mode: LicenseMode;
  newOrdersAllowed: boolean;
  clockRollbackDetected: boolean;
  daysUntilPaidExpiry: number;
  hoursUntilGraceExpiry: number;
  warningMessage: string | null;
  entitlements: LicenseEntitlements;
  limits: LicenseLimits;
  emergencyOverride: LicenseEmergencyOverride | null;
}

export interface LicenseControlPlaneSnapshot {
  identity: InstanceIdentityRecord;
  effective: LicenseEffectiveStatus;
  activeLease: LicenseLeaseRecord | null;
  usage: LicenseUsageMetrics;
  trustedKeys: SsoTrustedKeyRecord[];
  modeHistory: LicenseModeHistoryEntry[];
  evaluatedAt: string;
}

// ---------------- CHAPTER 09: CHECKOUT PIPELINE, QUOTES, HOLDS & MANUAL EDITS ----------------

export type CheckoutFlowMode = 'single_step' | 'multi_step';
export type ManualOrderPricePolicy = 'recalculate_current' | 'keep_original_unit_prices';
export type CheckoutHoldType = 'slot' | 'promo_code' | 'personal_promo' | 'bonus' | 'payment';
export type CheckoutHoldStatus = 'active' | 'captured' | 'released' | 'expired';
export type CheckoutQuoteStatus = 'active' | 'confirmed' | 'expired' | 'superseded';
export type OrderAdjustmentType = 'none' | 'surcharge_required' | 'partial_refund_required';

export interface CheckoutPolicyConfig {
  flowMode: CheckoutFlowMode;
  quoteTtlMinutes: number;
  paymentHoldTtlMinutes: number;
  requirePhone: boolean;
  requireEmail: boolean;
  requireDeliveryDetails: boolean;
  allowManualOrderCreate: boolean;
  editableStatuses: OrderStatus[];
  manualPricePolicy: ManualOrderPricePolicy;
  consentThresholdRub: number;
  allowPaymentSwitchWhilePending: boolean;
  zeroAmountAutoPaid: boolean;
  updatedAt?: string;
}

export interface CheckoutQuoteItemSnapshot {
  productId: string;
  productName: string;
  variantId?: string;
  variantName?: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  modifiers: OrderItemModifierSummary[];
  selectionsSnapshot: Record<string, Record<string, number>>;
  kitchenModifications?: KitchenModification[];
  unitWeightGrams?: number;
  unitKcal?: number;
  missingNutritionData?: boolean;
}

export interface CheckoutQuoteSnapshot {
  quoteId: string;
  quoteHash: string;
  status: CheckoutQuoteStatus;
  branchId: string;
  branchName: string;
  fulfillment: FulfillmentType;
  sourceChannel: OrderSourceChannel;
  isTest: boolean;
  address?: string;
  preorderSlot?: string;
  promoCode?: string;
  appliedPromoTitle?: string;
  paymentMethod: PaymentMethod;
  allowedPaymentMethods: PaymentMethod[];
  items: CheckoutQuoteItemSnapshot[];
  subtotal: number;
  discountAmount: number;
  bonusSpent: number;
  deliveryFee: number;
  total: number;
  isZeroAmount: boolean;
  createdAt: string;
  expiresAt: string;
  expiresAtMs: number;
}

export interface CheckoutQuoteItemDiff {
  productId: string;
  productName: string;
  previousUnitPrice?: number;
  currentUnitPrice?: number;
  previousQuantity?: number;
  currentQuantity?: number;
  reason: 'price_changed' | 'out_of_stock' | 'removed' | 'added' | 'modifiers_changed';
  message: string;
}

export interface CheckoutQuoteStaleDiff {
  previousTotal: number;
  currentTotal: number;
  priceDeltaRub: number;
  deliveryFeeChanged: boolean;
  discountChanged: boolean;
  branchChanged: boolean;
  itemDiffs: CheckoutQuoteItemDiff[];
}

export interface CheckoutHoldRecord {
  id: string;
  orderId: string | null;
  quoteId: string;
  holdType: CheckoutHoldType;
  resourceKey: string;
  amount: number;
  status: CheckoutHoldStatus;
  expiresAtMs: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface OrderRevisionRecord {
  id: string;
  orderId: string;
  revision: number;
  actorName: string;
  reason: string;
  pricePolicy: ManualOrderPricePolicy;
  previousTotal: number;
  newTotal: number;
  deltaRub: number;
  consentRequired: boolean;
  adjustmentType: OrderAdjustmentType;
  diffSummary: string[];
  createdAt: string;
}

export interface CheckoutConfirmResponse {
  order: {
    id: string;
    orderNumber: string;
    branchId: string;
    branchName: string;
    status: OrderStatus;
    paymentMethod: PaymentMethod;
    paymentStatus: PaymentStatus;
    subtotal: number;
    discountAmount: number;
    bonusSpent: number;
    deliveryFee: number;
    total: number;
    appliedPromoTitle?: string;
    preorderSlot?: string;
    createdAt: string;
    isTest?: boolean;
    quoteId?: string;
    sourceChannel?: OrderSourceChannel;
    paymentExpiresAtMs?: number;
  };
  paymentSession: PaymentSessionInfo | null;
  quoteId: string;
  isZeroAmount: boolean;
  holdsCreated: number;
}

export interface OrderPaymentRecoveryResponse {
  orderNumber: string;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  total: number;
  paymentExpiresAtMs: number | null;
  allowedPaymentMethods: PaymentMethod[];
  paymentSession: PaymentSessionInfo | null;
}

// ---------------- CHAPTER 10: MULTI-ACCOUNT PAYMENT GATEWAY, RULES, WEBHOOKS & REFUNDS ----------------

export type PaymentAccountMode = 'live' | 'test';
export type PaymentAccountHealthStatus = 'ok' | 'error' | 'untested';

export interface PaymentAccountRecord {
  id: string;
  provider: OnlinePaymentProvider;
  label: string;
  mode: PaymentAccountMode;
  enabled: boolean;
  priority: number;
  branchIds: string[]; // empty => all branches
  apiBaseUrl?: string;
  shopId?: string;
  terminalKey?: string;
  secretConfigured: boolean;
  secretMasked: string;
  healthStatus: PaymentAccountHealthStatus;
  lastHealthCheckAt?: string;
  lastHealthError?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface PaymentMethodBranchOverride {
  branchId: string;
  enabled?: boolean;
  isDefault?: boolean;
  minOrderRub?: number;
  maxOrderRub?: number;
}

export interface PaymentMethodRule {
  method: PaymentMethod;
  enabled: boolean;
  label: string;
  description?: string;
  icon: string;
  sortOrder: number;
  isDefault: boolean;
  prepaymentRequired: boolean;
  allowedFulfillments: FulfillmentType[];
  allowPreorder: boolean;
  allowedChannels: OrderSourceChannel[];
  minOrderRub?: number;
  maxOrderRub?: number;
  allowedZoneIds: string[];
  allowedSegments: RfmSegment[];
  excludedCategoryIds: string[];
  branchOverrides: PaymentMethodBranchOverride[];
}

export interface RefundReasonOption {
  code: string;
  label: string;
  requiresComment: boolean;
}

export interface PaymentMethodsConfig {
  rules: PaymentMethodRule[];
  refundReasons: RefundReasonOption[];
  allowPartialRefunds: boolean;
  defaultRefundReasonCode: string;
  updatedAt?: string;
}

export type PaymentWebhookOutcome =
  | 'processed'
  | 'ignored_non_final'
  | 'duplicate'
  | 'rejected_signature'
  | 'rejected_mismatch'
  | 'not_found'
  | 'error';

export interface PaymentWebhookLogRecord {
  id: string;
  provider: string;
  accountId?: string;
  eventKey: string;
  externalPaymentId: string;
  orderId?: string;
  orderNumber?: string;
  providerStatus: string;
  amountRub?: number;
  currency: string;
  outcome: PaymentWebhookOutcome;
  reason: string;
  ipAddress: string;
  createdAt: string;
  createdAtMs: number;
}

export type RefundOperationStatus = 'pending' | 'succeeded' | 'failed' | 'unknown';

export interface RefundOperationItemInput {
  productId: string;
  productName?: string;
  quantity: number;
  amountRub: number;
}

export interface RefundOperationRecord {
  id: string;
  orderId: string;
  orderNumber: string;
  paymentId: string;
  accountId?: string;
  provider: OnlinePaymentProvider | 'offline';
  mode: 'live' | 'test' | 'sandbox';
  idempotencyKey: string;
  amountRub: number;
  currency: string;
  reasonCode: string;
  reason: string;
  items: RefundOperationItemInput[];
  status: RefundOperationStatus;
  externalRefundId?: string;
  providerHttpStatus?: number;
  providerError?: string;
  bonusRestored: number;
  cashbackReversed: number;
  discountAdjusted: number;
  actorName: string;
  createdAt: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface PaymentReconcileResult {
  paymentId: string;
  orderId: string;
  orderNumber: string;
  provider: OnlinePaymentProvider;
  previousStatus: PaymentSessionInfo['status'];
  nextStatus: PaymentSessionInfo['status'];
  providerStatus: string;
  changed: boolean;
  orderPaymentStatus: PaymentStatus;
  details: string;
  reconciledAt: string;
}

// ---------------- CHAPTER 11: IMMUTABLE BONUS LEDGER, FIFO LOTS, TIERS & SMS.RU GUEST AUTH ----------------

export type BonusLedgerEntryType =
  | 'earn'
  | 'hold'
  | 'capture'
  | 'release'
  | 'spend'
  | 'refund_restore'
  | 'cashback_reversal'
  | 'expire'
  | 'manual_adjust'
  | 'migration_opening';

export type BonusLotStatus = 'active' | 'depleted' | 'expired';

export interface BonusLotRecord {
  id: string;
  customerId: string;
  sourceType: string;
  sourceRef?: string;
  originalAmount: number;
  remainingAmount: number;
  heldAmount: number;
  availableAmount: number;
  expiresAt?: string | null;
  expiresAtMs?: number | null;
  status: BonusLotStatus;
  createdAt: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface BonusLedgerEntryRecord {
  id: string;
  customerId: string;
  customerName?: string;
  lotId?: string;
  orderId?: string;
  orderNumber?: string;
  refundOperationId?: string;
  entryType: BonusLedgerEntryType;
  amount: number;
  balanceAfter: number;
  idempotencyKey: string;
  reason: string;
  actorName: string;
  meta: Record<string, unknown>;
  createdAt: string;
  createdAtMs: number;
}

export interface BonusReconciliationDiscrepancy {
  customerId: string;
  customerName: string;
  projectedBalance: number;
  lotsAvailableBalance: number;
  projectedHeld: number;
  lotsHeld: number;
  delta: number;
}

export interface BonusReconciliationReport {
  checkedAt: string;
  totalCustomers: number;
  totalAvailablePool: number;
  totalHeldPool: number;
  totalExpiredPool: number;
  activeLotsCount: number;
  discrepanciesCount: number;
  discrepancies: BonusReconciliationDiscrepancy[];
}

export interface BonusMassAdjustPreviewItem {
  customerId: string;
  customerName: string;
  phone: string;
  segment: RfmSegment;
  currentBalance: number;
  delta: number;
  projectedBalance: number;
}

export interface BonusMassAdjustResult {
  appliedCount: number;
  totalDelta: number;
  batchId: string;
  items: BonusMassAdjustPreviewItem[];
}

export interface LoyaltyTierOverrideRecord {
  id: string;
  customerId: string;
  tierName: string;
  reason: string;
  actorName: string;
  expiresAtMs?: number | null;
  active: boolean;
  createdAt: string;
  createdAtMs: number;
}

export interface LoyaltyTierSimulationResult {
  tierName: string;
  cashbackPercent: number;
  nextTierName?: string;
  amountToNextTier?: number;
  ordersToNextTier?: number;
  estimatedOrderCashback: number;
  reason: string;
}

export type GuestAuthMethod = 'sms' | 'telegram';

export interface SmsGatewayConfig {
  provider: 'sms_ru';
  enabled: boolean;
  sender: string;
  apiBaseUrl: string;
  apiIdConfigured: boolean;
  apiIdMasked: string;
  requireAuthForCheckout: boolean;
  enabledAuthMethods: GuestAuthMethod[];
  otpRateLimitPerPhone: number;
  otpRateLimitPerIp: number;
  healthStatus: 'ok' | 'error' | 'untested';
  lastHealthCheckAt?: string;
  lastHealthError?: string;
  updatedAt?: string;
}

export interface CustomerIdentityRecord {
  id: string;
  customerId: string;
  identityType: 'phone' | 'telegram' | 'email';
  identityValue: string;
  verifiedAtMs: number;
  isPrimary: boolean;
  createdAtMs: number;
}

export interface GuestSessionRecord {
  id: string;
  customerId: string;
  phoneDigits: string;
  userAgent: string;
  ipAddress: string;
  createdAt: string;
  createdAtMs: number;
  lastSeenAtMs: number;
  expiresAtMs: number;
  revokedAtMs?: number | null;
  isCurrent?: boolean;
}

export interface SmsDeliveryLogRecord {
  id: string;
  provider: string;
  phoneDigits: string;
  purpose: string;
  status: 'sent' | 'failed' | 'rate_limited';
  providerSmsId?: string;
  providerCode?: string;
  providerError?: string;
  ipAddress: string;
  createdAt: string;
  createdAtMs: number;
}

// Chapter 12 (ARC-131..ARC-135): Server-Authoritative Promotions, RFM & Campaigns
export type PromotionRedemptionStatus = 'held' | 'redeemed' | 'released';

export interface PromotionRedemptionRecord {
  id: string;
  promotionId: string;
  promotionTitle?: string;
  promoCode?: string;
  orderId?: string | null;
  orderNumber: string;
  customerId?: string | null;
  phoneDigits: string;
  discountAmount: number;
  orderTotal: number;
  status: PromotionRedemptionStatus;
  createdAt: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface PromotionWithStats extends PromotionRule {
  liveRedemptionsCount: number;
  liveReleasedCount: number;
  liveDiscountTotal: number;
  liveRevenueAttributed: number;
  remainingTotalUses: number | null;
  isWithinSchedule: boolean;
}

export interface PromotionSimulationRejectedRule {
  promotionId: string;
  title: string;
  reason: string;
}

export interface PromotionLineAllocation {
  lineId: string;
  productId: string;
  productName?: string;
  variantId?: string;
  categoryId: string;
  quantity: number;
  unitPrice: number;
  originalLineTotal: number;
  discountAllocated: number;
  netLineTotal: number;
  cashbackEligibleBase: number;
  comboId?: string;
  comboAllocatedPrice?: number;
  appliedPromotionIds: string[];
  isGift?: boolean;
  excludedFromDiscount?: boolean;
}

export interface PromotionEvaluatedGift {
  promotionId: string;
  promotionTitle: string;
  mode: 'fixed' | 'choice' | 'multi';
  productId: string;
  productName?: string;
  variantId?: string;
  quantity: number;
  modifiersPolicy: 'free' | 'paid';
  status: 'granted' | 'auto_replaced' | 'choice_required';
  replacedFromProductId?: string;
  availableChoiceProductIds?: string[];
}

export interface PromotionRemovedGift {
  promotionId: string;
  promotionTitle: string;
  productId: string;
  reason: string;
}

export interface ComboLineAllocationDetail {
  lineId: string;
  slotId: string;
  productId: string;
  productName?: string;
  quantity: number;
  originalLineTotal: number;
  modifierSurcharge: number;
  allocatedComboPrice: number;
  discountShare: number;
}

export interface ComboAppliedSummary {
  comboId: string;
  comboName: string;
  mode: 'explicit' | 'auto_bundled';
  originalTotal: number;
  comboFinalPrice: number;
  savings: number;
  lineAllocations: ComboLineAllocationDetail[];
}

export interface PromotionSimulationResult {
  subtotal: number;
  discountAmount: number;
  deliveryFee: number;
  finalTotal: number;
  appliedRules: { id: string; title: string; savings: number; compatibilityGroup?: string }[];
  giftProductId?: string;
  gifts?: PromotionEvaluatedGift[];
  removedGifts?: PromotionRemovedGift[];
  combosApplied?: ComboAppliedSummary[];
  lineAllocations?: PromotionLineAllocation[];
  totalCashbackBase?: number;
  cappedByMarginGuard: boolean;
  cappedReason?: string;
  rejectedRules: PromotionSimulationRejectedRule[];
  promoCodeError?: string;
}

export interface RfmSegmentStat {
  segment: RfmSegment;
  count: number;
  totalSpent: number;
  avgCheck: number;
  telegramReachable: number;
  smsReachable: number;
}

export interface RfmSummaryResponse {
  thresholds: RfmThresholds;
  totalCustomers: number;
  distribution: RfmSegmentStat[];
  lastRecalculatedAt?: string;
}

export interface RfmRecalculationResult {
  thresholds: RfmThresholds;
  scannedCount: number;
  updatedCount: number;
  distribution: RfmSegmentStat[];
  recalculatedAt: string;
}

export interface CampaignAudienceRecipientPreview {
  customerId: string;
  name: string;
  phone: string;
  segment: RfmSegment;
  reachable: boolean;
  skipReason?: string;
}

export interface CampaignAudiencePreview {
  targetSegment: RfmSegment;
  channel: MarketingCampaignChannel;
  matchedCustomersCount: number;
  reachableCount: number;
  skippedCount: number;
  channelReady: boolean;
  channelWarning?: string;
  estimatedBonusBudget: number;
  sampleRecipients: CampaignAudienceRecipientPreview[];
}

export type CampaignDeliveryStatus =
  | 'queued'
  | 'sent'
  | 'delivered'
  | 'failed'
  | 'skipped'
  | 'skipped_unsubscribed'
  | 'skipped_quiet_hours'
  | 'skipped_freq_cap';

export interface CampaignDeliveryRecord {
  id: string;
  campaignId: string;
  customerId?: string | null;
  customerName: string;
  phoneDigits: string;
  channel: MarketingCampaignChannel;
  status: CampaignDeliveryStatus;
  providerMessageId?: string | null;
  errorMessage: string;
  bonusGranted: number;
  promoCode?: string | null;
  createdAt: string;
  createdAtMs: number;
  sentAtMs?: number | null;
}

export interface CampaignAttributionReport {
  reconciledCampaigns: number;
  updatedCampaigns: MarketingCampaign[];
  reconciledAt: string;
}

// ---------------- CHAPTER 13 (ARC-136..ARC-140): LOGISTICS, KITCHEN LOAD, COURIERS & SLA ----------------

export type BranchKitchenLoadStatus = 'normal' | 'busy' | 'overloaded';

export interface BranchKitchenLoadSnapshot {
  branchId: string;
  branchName: string;
  branchStatus: Branch['status'];
  loadStatus: BranchKitchenLoadStatus;
  activeKitchenOrders: number;
  readyOrders: number;
  outForDeliveryOrders: number;
  maxActiveKitchenOrders: number | null;
  loadPercent: number;
  basePrepMinutes: number;
  dynamicPrepMinutes: number;
  extraMinutes: number;
  canAcceptAsap: boolean;
  autoPauseOnOverload: boolean;
  slaWarnMinutes: number;
  slaCriticalMinutes: number;
  slaWarnCount: number;
  slaBreachedCount: number;
  availableCouriersCount: number;
  totalActiveCouriersCount: number;
}

export type CourierVehicleType = 'walk' | 'bike' | 'scooter' | 'car';
export type CourierStatus = 'available' | 'on_delivery' | 'offline';

export interface CourierRecord {
  id: string;
  branchId: string;
  name: string;
  phone: string;
  vehicleType: CourierVehicleType;
  status: CourierStatus;
  active: boolean;
  maxConcurrentOrders: number;
  activeOrdersCount: number;
  deliveredTodayCount: number;
  codExpectedTotal: number;
  codCollectedTotal: number;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export type OrderDispatchStatus = 'assigned' | 'picked_up' | 'delivered' | 'reassigned' | 'cancelled';

export interface OrderDispatchRecord {
  id: string;
  orderId: string;
  orderNumber: string;
  branchId: string;
  courierId: string | null;
  courierName: string;
  courierPhone: string;
  status: OrderDispatchStatus;
  assignedBy: string;
  assignedAt: string;
  assignedAtMs: number;
  pickedUpAt?: string | null;
  pickedUpAtMs?: number | null;
  deliveredAt?: string | null;
  deliveredAtMs?: number | null;
  codExpected: number;
  codCollected: number;
  codMethod: string;
  note: string;
}

export type SlaBreachLevel = 'warn' | 'critical';

export interface SlaAlertRecord {
  id: string;
  orderId: string;
  orderNumber: string;
  branchId: string;
  level: SlaBreachLevel;
  elapsedMinutes: number;
  thresholdMinutes: number;
  statusAtAlert: OrderStatus;
  notifiedTelegram: boolean;
  createdAt: string;
  createdAtMs: number;
}

export interface SlaWatchdogRunResult {
  checkedOrders: number;
  newAlertsCount: number;
  warnCount: number;
  criticalCount: number;
  alerts: SlaAlertRecord[];
  checkedAt: string;
}

export interface GeoRoutingCandidateTrace {
  branchId: string;
  branchName: string;
  eligible: boolean;
  selected: boolean;
  reason: string;
  zoneName?: string;
  matchMethod?: 'polygon' | 'keyword' | 'fallback';
  deliveryFee?: number;
  kitchenLoadStatus: BranchKitchenLoadStatus;
  dynamicPrepMinutes: number;
  activeKitchenOrders: number;
}

export interface GeoRoutingSimulationResult {
  result: DeliveryCheckResult;
  candidates: GeoRoutingCandidateTrace[];
  simulatedAt: string;
}

export interface LogisticsOverviewResponse {
  branches: BranchKitchenLoadSnapshot[];
  couriers: CourierRecord[];
  activeDispatches: OrderDispatchRecord[];
  recentSlaAlerts: SlaAlertRecord[];
  generatedAt: string;
}

// ---------------- CHAPTER 14 (ARC-141..ARC-145): FINANCIAL BI, RECONCILIATION & DAILY SNAPSHOTS ----------------

export type AnalyticsPeriodKey = 'today' | '7d' | '30d' | '90d' | 'all' | 'custom';

export interface FinancialPnlBreakdown {
  ordersCount: number;
  paidOrdersCount: number;
  unpaidOrdersCount: number;
  cancelledOrdersCount: number;
  cancelledAmount: number;
  foodSubtotal: number;
  deliveryFees: number;
  grossRevenue: number;
  promoDiscounts: number;
  bonusDiscounts: number;
  billedTotal: number;
  refundedTotal: number;
  netRevenue: number;
  avgCheckGross: number;
  avgCheckNet: number;
}

export interface PaymentReconciliationRow {
  method: PaymentMethod;
  label: string;
  ordersCount: number;
  billedAmount: number;
  confirmedPaidAmount: number;
  codExpectedAmount: number;
  codCollectedAmount: number;
  refundedAmount: number;
  netAmount: number;
  discrepancyAmount: number;
}

export interface ChannelMixRow {
  channel: OrderSourceChannel;
  label: string;
  ordersCount: number;
  netRevenue: number;
  sharePercent: number;
}

export interface HourlyDemandBucket {
  hour: number;
  label: string;
  ordersCount: number;
  netRevenue: number;
}

export interface BranchFinancialRow {
  branchId: string;
  branchName: string;
  ordersCount: number;
  cancelledCount: number;
  grossRevenue: number;
  promoDiscounts: number;
  bonusDiscounts: number;
  refundedTotal: number;
  netRevenue: number;
  avgCheckNet: number;
  slaBreachesCount: number;
  codExpected: number;
  codCollected: number;
}

export interface GuestRetentionSummary {
  uniqueGuests: number;
  newGuests: number;
  returningGuests: number;
  repeatGuestSharePercent: number;
  avgOrdersPerGuest: number;
}

export interface DailyAnalyticsSnapshotRecord {
  snapshotDate: string;
  branchId: string;
  ordersCount: number;
  cancelledCount: number;
  grossRevenue: number;
  promoDiscounts: number;
  bonusDiscounts: number;
  deliveryFees: number;
  refundedTotal: number;
  netRevenue: number;
  avgCheck: number;
  onlinePaidRevenue: number;
  codRevenue: number;
  slaBreachesCount: number;
  uniqueGuests: number;
  computedAt: string;
}

export interface AnalyticsSnapshotBuildResult {
  daysProcessed: number;
  rowsUpserted: number;
  builtAt: string;
}

export interface FinancialReportResponse {
  period: AnalyticsPeriodKey;
  fromDate: string | null;
  toDate: string | null;
  pnl: FinancialPnlBreakdown;
  paymentReconciliation: PaymentReconciliationRow[];
  branchFinancials: BranchFinancialRow[];
  channelMix: ChannelMixRow[];
  fulfillmentMix: {
    deliveryOrders: number;
    deliveryNetRevenue: number;
    pickupOrders: number;
    pickupNetRevenue: number;
    preorderOrders: number;
    asapOrders: number;
  };
  hourlyDemand: HourlyDemandBucket[];
  retention: GuestRetentionSummary;
  promoAttribution: {
    promotionId: string;
    title: string;
    code?: string;
    redemptionsCount: number;
    discountGiven: number;
    netRevenueAttributed: number;
    avgCheck: number;
  }[];
  snapshots: DailyAnalyticsSnapshotRecord[];
  generatedAt: string;
}

// ---------------- CHAPTER 15 (ARC-146..ARC-150): CMS, MEDIA, REVISIONS, REVIEWS & SEO ----------------

export interface MediaAssetUsageRef {
  entityType: 'product' | 'category' | 'banner' | 'logo' | 'page';
  entityId: string;
  entityLabel: string;
}

export interface MediaAssetRecord {
  id: string;
  filename: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  altText: string;
  folder: string;
  uploadedBy: string;
  createdAt: string;
  usageCount: number;
  usedBy: MediaAssetUsageRef[];
}

export interface ContentPageRevisionRecord {
  id: string;
  pageId: string;
  revision: number;
  title: string;
  slug: string;
  status: 'published' | 'draft';
  snapshot: ContentPage;
  actorName: string;
  note: string;
  createdAt: string;
}

export type SeoDiagnosticSeverity = 'error' | 'warning' | 'info';

export interface SeoDiagnosticIssue {
  id: string;
  severity: SeoDiagnosticSeverity;
  scope: 'page' | 'product' | 'media' | 'storefront';
  entityId: string;
  entityLabel: string;
  message: string;
  recommendation: string;
}

export interface SeoDiagnosticsReport {
  healthScore: number; // 0..100
  publishedPagesCount: number;
  draftPagesCount: number;
  productsCount: number;
  mediaAssetsCount: number;
  sitemapUrlCount: number;
  issuesCount: {
    error: number;
    warning: number;
    info: number;
  };
  issues: SeoDiagnosticIssue[];
  generatedAt: string;
}

// ---------------- CHAPTER 16 (ARC-151..ARC-155): OUTGOING WEBHOOKS & POS SYNC ----------------

export type OutgoingWebhookEventType =
  | 'order.created'
  | 'order.status_changed'
  | 'order.paid'
  | 'order.cancelled'
  | 'review.created'
  | 'webhook.test';

export type WebhookDeliveryStatus = 'pending' | 'delivered' | 'failed' | 'dead';

export interface OutgoingWebhookRecord {
  id: string;
  name: string;
  url: string;
  events: OutgoingWebhookEventType[];
  branchIds: string[];
  enabled: boolean;
  timeoutMs: number;
  maxRetries: number;
  secretPreview: string;
  lastStatusCode: number | null;
  lastDeliveredAt: string | null;
  consecutiveFailures: number;
  createdAt: string;
  updatedAt: string;
}

export interface WebhookDeliveryRecord {
  id: string;
  webhookId: string;
  webhookName: string;
  webhookUrl: string;
  eventType: OutgoingWebhookEventType;
  eventId: string;
  status: WebhookDeliveryStatus;
  httpStatus: number | null;
  responseBody: string;
  errorMessage: string;
  attemptCount: number;
  durationMs: number;
  nextRetryAt: string | null;
  createdAt: string;
  deliveredAt: string | null;
}

export type PosSyncProvider = 'none' | 'iiko' | 'frontpad';

export type PosOrderSyncStatus = 'queued' | 'synced' | 'failed' | 'skipped';

export interface PosSyncConfigView {
  provider: PosSyncProvider;
  enabled: boolean;
  autoPushOnNewOrder: boolean;
  autoPushOnPaid: boolean;
  apiBaseUrl: string;
  organizationId: string;
  terminalGroupId: string;
  defaultPaymentCode: string;
  hasSecret: boolean;
  secretPreview: string;
  updatedAt: string | null;
}

export interface PosSkuMappingRecord {
  id: string;
  provider: 'iiko' | 'frontpad';
  productId: string;
  productName: string;
  productPrice: number;
  externalSku: string;
  externalName: string;
  externalPrice: number | null;
  syncEnabled: boolean;
  updatedAt: string;
}

export interface PosOrderSyncRecord {
  id: string;
  provider: 'iiko' | 'frontpad';
  orderId: string;
  orderNumber: string;
  branchId: string;
  externalOrderId: string | null;
  status: PosOrderSyncStatus;
  errorMessage: string;
  attemptCount: number;
  createdAt: string;
  syncedAt: string | null;
}

export interface PosSyncOverviewResponse {
  config: PosSyncConfigView;
  mappings: PosSkuMappingRecord[];
  coverage: {
    totalProducts: number;
    mappedProducts: number;
    unmappedProducts: number;
    coveragePercent: number;
  };
  syncLogs: PosOrderSyncRecord[];
}

// ---------------- CHAPTER 17 (ARC-067, 069, 070, 075, 078, 079, 080): MERCHANDISING, BULK OPS & 4-FORMAT CATALOG I/O ----------------

export type CollectionMode = 'manual' | 'auto' | 'hybrid';
export type CollectionMatchMode = 'all' | 'any';
export type CollectionRuleField =
  | 'categoryId'
  | 'price'
  | 'badge'
  | 'tag'
  | 'inStock'
  | 'hasDiscount';
export type CollectionRuleOperator = 'eq' | 'neq' | 'gte' | 'lte' | 'contains';

export interface CollectionRule {
  field: CollectionRuleField;
  operator: CollectionRuleOperator;
  value: string | number | boolean;
}

export interface CollectionSchedule {
  enabled: boolean;
  days: number[]; // 1..7 (Mon..Sun)
  startTime: string; // HH:MM
  endTime: string; // HH:MM
}

export interface CatalogCollectionRecord {
  id: string;
  name: string;
  slug: string;
  description: string;
  mode: CollectionMode;
  matchMode: CollectionMatchMode;
  rules: CollectionRule[];
  manualProductIds: string[];
  excludedProductIds: string[];
  pinnedProductIds: string[];
  branchIds: string[];
  schedule: CollectionSchedule;
  sortOrder: number;
  visible: boolean;
  matchedCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface CatalogCollectionPreview {
  collectionId: string | null;
  activeNow: boolean;
  totalMatched: number;
  products: {
    id: string;
    name: string;
    categoryId: string;
    price: number;
    inStock: boolean;
    pinned: boolean;
    popularityScore: number;
  }[];
}

export type CatalogSortOption =
  | 'manual'
  | 'popular'
  | 'price_asc'
  | 'price_desc'
  | 'name_asc'
  | 'newest';

export interface CatalogSortingConfig {
  defaultSort: CatalogSortOption;
  allowedSorts: CatalogSortOption[];
  categoryPinnedIds: Record<string, string[]>;
  branchSortOverrides: Record<string, Record<string, number>>;
  updatedAt: string | null;
}

export interface ProductPopularityStatRecord {
  productId: string;
  productName: string;
  confirmedUnitsSold: number;
  confirmedOrdersCount: number;
  confirmedRevenue: number;
  popularityScore: number;
  topCoPurchasedIds: string[];
  recalculatedAt: string;
}

export type RecommendationKind = 'similar' | 'related' | 'cart';

export interface RecommendationEngineRuleConfig {
  enabled: boolean;
  maxItems: number;
  useCoPurchase: boolean;
  useSameCategory: boolean;
  fallbackToPopular: boolean;
  manualMap: Record<string, string[]>; // productId -> recommended productIds
  globalProductIds: string[]; // primarily for 'cart'
  globalCategoryIds: string[]; // primarily for 'cart'
  minPrice: number | null;
  maxPrice: number | null;
}

export interface CatalogRecommendationsConfig {
  similar: RecommendationEngineRuleConfig;
  related: RecommendationEngineRuleConfig;
  cart: RecommendationEngineRuleConfig;
  updatedAt: string | null;
}

export interface ResolvedRecommendationsResult {
  kind: RecommendationKind;
  source: string;
  items: {
    productId: string;
    name: string;
    price: number;
    categoryId: string;
    reason: string;
    popularityScore: number;
  }[];
}

export interface EntityDependencyItem {
  kind:
    | 'products'
    | 'collections'
    | 'promotions'
    | 'recommendations'
    | 'pos_mappings'
    | 'historical_orders';
  label: string;
  count: number;
  blocking: boolean;
  samples: string[];
}

export interface EntityDependencyMap {
  entityType: 'product' | 'category';
  entityId: string;
  entityName: string;
  canDeleteDirectly: boolean;
  requiresTargetCategory: boolean;
  dependencies: EntityDependencyItem[];
}

export type BulkProductOperationType =
  | 'adjust_price_percent'
  | 'set_price'
  | 'set_category'
  | 'set_in_stock'
  | 'set_branch_stock'
  | 'add_badge'
  | 'remove_badge'
  | 'assign_modifier_group'
  | 'remove_modifier_group'
  | 'delete_products';

export interface BulkProductOperationInput {
  productIds: string[];
  operation: BulkProductOperationType;
  percent?: number;
  roundStep?: 1 | 5 | 10 | 50;
  price?: number;
  categoryId?: string;
  inStock?: boolean;
  branchId?: string;
  badge?: ProductBadge;
  modifierGroupId?: string;
}

export interface BulkProductPreviewRow {
  productId: string;
  productName: string;
  willChange: boolean;
  conflict?: string;
  beforeSummary: string;
  afterSummary: string;
}

export interface BulkProductPreviewResult {
  operation: BulkProductOperationType;
  totalSelected: number;
  willChangeCount: number;
  conflictsCount: number;
  rows: BulkProductPreviewRow[];
}

export interface BulkProductExecuteRow {
  productId: string;
  productName: string;
  ok: boolean;
  beforeSummary: string;
  afterSummary: string;
  error?: string;
}

export interface BulkProductExecuteResult {
  operation: BulkProductOperationType;
  totalSelected: number;
  succeededCount: number;
  failedCount: number;
  rows: BulkProductExecuteRow[];
}

export type CatalogIoFormat = 'csv' | 'xlsx' | 'yml' | 'json';
export type CatalogImportConflictPolicy =
  | 'upsert_by_external_id'
  | 'update_only'
  | 'create_only';

export type CatalogImportFieldKey =
  | 'name'
  | 'categoryId'
  | 'price'
  | 'oldPrice'
  | 'weightGrams'
  | 'kcal'
  | 'protein'
  | 'fat'
  | 'carbs'
  | 'shortDescription'
  | 'ingredients'
  | 'inStock'
  | 'badges'
  | 'tags'
  | 'image';

export interface CatalogImportPreviewRow {
  rowIndex: number;
  externalId: string;
  name: string;
  categoryId: string;
  price: number;
  action: 'create' | 'update' | 'skip' | 'error';
  matchedProductId?: string;
  error?: string;
}

export interface CatalogImportPreviewResult {
  format: CatalogIoFormat;
  conflictPolicy: CatalogImportConflictPolicy;
  detectedColumns: string[];
  totalRows: number;
  createCount: number;
  updateCount: number;
  skipCount: number;
  errorCount: number;
  createdCategoriesCount?: number;
  rows: CatalogImportPreviewRow[];
}

export interface CatalogImportJobRecord {
  id: string;
  format: CatalogIoFormat;
  conflictPolicy: CatalogImportConflictPolicy;
  status: 'completed' | 'partial' | 'failed';
  totalRows: number;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  errorCount: number;
  errors: { rowIndex: number; externalId: string; message: string }[];
  actorName: string;
  createdAt: string;
}

export interface CatalogYmlFeedConfigView {
  enabled: boolean;
  requireToken: boolean;
  hasToken: boolean;
  tokenPreview: string;
  shopName: string;
  companyName: string;
  siteUrl: string;
  includeOutOfStock: boolean;
  feedPath: string;
  updatedAt: string | null;
}

// ---------------- CHAPTER 18 (ARC-081, ARC-088): MODIFIER MANAGER, PROVENANCE, SIMULATOR & JSX SLOTS ----------------

export type ModifierInheritanceOrigin = 'category' | 'product' | 'variant';

export interface ResolvedModifierGroupTrace {
  groupId: string;
  group: ModifierGroup;
  origin: ModifierInheritanceOrigin;
  sourceLabel: string;
  overriddenAt: ModifierInheritanceOrigin[];
  excludedAt?: ModifierInheritanceOrigin;
  diagnostics: ModifierConfigDiagnostic[];
}

export interface ModifierGroupUsageMap {
  groupId: string;
  groupName: string;
  canDeleteDirectly: boolean;
  totalUsages: number;
  categories: { id: string; name: string }[];
  products: { id: string; name: string; categoryId: string; viaOverride: boolean }[];
  variants: { productId: string; productName: string; variantId: string; variantName: string }[];
}

export interface ModifierGroupListItem {
  group: ModifierGroup;
  sortIndex: number;
  usageCounts: {
    categories: number;
    products: number;
    variants: number;
    total: number;
  };
  diagnostics: ModifierConfigDiagnostic[];
  hasErrors: boolean;
}

export type ModifierSlotLayout = 'chips' | 'list' | 'cards';

export interface ModifierDisplaySettings {
  defaultSlotLayout: ModifierSlotLayout;
  showPricesOnOptions: boolean;
  showNutritionDeltas: boolean;
  collapseOptionalGroups: boolean;
  showExclusionBadges: boolean;
  showFreeUnitsHint: boolean;
  updatedAt: string | null;
}

export interface ModifierSimulationRequest {
  productId?: string;
  variantId?: string;
  branchId?: string;
  modifierGroupIds?: string[];
  basePrice?: number;
  weightGrams?: number;
  kcal?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
  selections: Record<string, Record<string, number>>;
}

export interface ModifierSimulationResult {
  productId: string | null;
  productName: string;
  variantId: string | null;
  branchId: string | null;
  basePrice: number;
  unitPrice: number;
  weightGrams: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  allergens: string[];
  valid: boolean;
  validationErrors: string[];
  validationErrorCodes: string[];
  canonicalCartKey: string;
  summaryLines: {
    groupName: string;
    optionLabel: string;
    quantity?: number;
    priceDelta: number;
    isExclusion?: boolean;
  }[];
  kitchenModifications: KitchenModification[];
  inheritanceTrace: ResolvedModifierGroupTrace[];
  diagnostics: ModifierConfigDiagnostic[];
}

export interface ModifierAiSuggestionOption {
  name: string;
  priceMode: ModifierPriceMode;
  priceValue: number;
  weightDelta: number;
  kcalDelta: number;
  proteinDelta: number;
  fatDelta: number;
  carbsDelta: number;
  allergensDelta: string[];
  maxQty?: number;
}

export interface ModifierAiSuggestionResult {
  suggestedGroupName: string;
  suggestedType: ModifierGroupType;
  minSelect: number;
  maxSelect: number;
  freeUnitsIncluded: number;
  rationale: string;
  options: ModifierAiSuggestionOption[];
  model: string;
  generatedAt: string;
}

// Stable typed JSX slot contract for Storefront & JSX Runtime (ARC-088)
export type ModifierSlotId =
  | 'modifier-block'
  | 'modifier-group'
  | 'modifier-option'
  | 'modifier-counter'
  | 'modifier-exclusion';

export interface ModifierSlotContext {
  branchId?: string;
  displaySettings: ModifierDisplaySettings;
  selections: Record<string, Record<string, number>>;
  valid: boolean;
  validationErrors: string[];
  unitPrice: number;
  weightGrams: number;
  kcal: number;
}

// ============================================================================
// Chapter 19 (ARC-091..099): Promotion AST, Compatibility Matrix & Combos
// ============================================================================

export interface PromotionCompatibilityGroup {
  id: string;
  name: string;
  description?: string;
  priority: number;
}

export interface PromotionCompatibilityPairRule {
  groupA: string;
  groupB: string;
  compatible: boolean;
}

export interface PromotionCompatibilityMatrixConfig {
  groups: PromotionCompatibilityGroup[];
  pairs: PromotionCompatibilityPairRule[];
  maxTotalDiscountPercent: number;
  maxTotalDiscountRub: number | null;
  allowStackWithBonuses: boolean;
  allowStackWithDeliveryDiscount: boolean;
  allowStackWithGifts: boolean;
  defaultDiscountBase: PromotionDiscountBase;
  autoSelectBestForGuest: boolean;
}

export interface ComboSlotDefinition {
  id: string;
  label: string;
  required: boolean;
  minQty: number;
  maxQty: number;
  allowedProductIds: string[];
  allowedCategoryIds: string[];
  defaultProductId?: string;
  variantSurchargePolicy: 'included' | 'pass_through';
  modifierSurchargePolicy: 'included' | 'pass_through';
}

export interface ComboSetRecord {
  id: string;
  name: string;
  slug: string;
  description: string;
  status: PromotionStatus;
  mode: 'fixed' | 'configurable';
  pricingMode: 'fixed_price' | 'percent_off' | 'fixed_discount';
  priceValue: number;
  imageUrl: string;
  branchIds: string[];
  slots: ComboSlotDefinition[];
  autoBundleEnabled: boolean;
  sortOrder: number;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface ComboPartialRefundPreview {
  comboId: string;
  comboName: string;
  comboFinalPrice: number;
  refundedLineIds: string[];
  refundedAmount: number;
  remainingAmount: number;
  lineBreakdown: {
    lineId: string;
    productId: string;
    productName?: string;
    allocatedComboPrice: number;
    refunded: boolean;
  }[];
}

export interface PromotionTemplateDefinition {
  id: string;
  name: string;
  category: 'discount' | 'gift' | 'buy_get' | 'combo' | 'loyalty' | 'targeting';
  summary: string;
  badge: string;
  draft: Partial<PromotionRule>;
}

export interface PromotionAiDraftResult {
  title: string;
  mechanic: PromotionMechanic;
  visibility: PromotionVisibility;
  value: number;
  minSubtotal: number;
  fulfillment: 'all' | FulfillmentType;
  stacking: PromotionStacking;
  discountBase: PromotionDiscountBase;
  compatibilityGroup: string;
  code?: string;
  daysOfWeek: number[];
  timeFrom?: string;
  timeTo?: string;
  rfmSegments: RfmSegment[];
  scope?: PromotionScopeFilter;
  conditionAst?: PromotionConditionGroup;
  buyGetConfig?: PromotionBuyGetConfig;
  rationale: string;
  warnings: string[];
  model: string;
  generatedAt: string;
}

// ---------------- CHAPTER 20 (ARC-096, ARC-100..ARC-105): PROMO CODES, PERSONAL OFFERS, CHANNELS, AUTOMATIONS ----------------

export type PromoCodeKind = 'public' | 'private' | 'personal' | 'single_use' | 'partner';
export type PromoCodeStatus = 'active' | 'paused' | 'exhausted' | 'expired' | 'archived';

export interface PromoCodeRecord {
  id: string;
  promotionId: string;
  promotionTitle?: string;
  code: string;
  kind: PromoCodeKind;
  status: PromoCodeStatus;
  maxUses: number | null;
  maxUsesPerCustomer: number | null;
  usedCount: number;
  activeHeldCount?: number;
  assignedCustomerId?: string | null;
  partnerName?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  expiresAt?: string | null;
  deepLinkPath: string;
  batchId?: string | null;
  createdAt: string;
  createdAtMs: number;
  updatedAt: string;
}

export interface PromoCodeReservationRecord {
  id: string;
  promoCodeId: string;
  code: string;
  orderId?: string | null;
  quoteId?: string | null;
  customerId?: string | null;
  phoneDigits: string;
  status: 'held' | 'redeemed' | 'released';
  discountAmount: number;
  createdAt: string;
  createdAtMs: number;
  updatedAt: string;
}

export interface PromoCodeImportResult {
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  errors: { row: number; code?: string; message: string }[];
}

export type PersonalOfferType = 'first_order' | 'birthday';

export interface PersonalOfferClaimRecord {
  id: string;
  offerType: PersonalOfferType;
  identityKey: string;
  customerId?: string | null;
  claimPeriodKey: string;
  orderId?: string | null;
  status: 'held' | 'redeemed' | 'released';
  birthdaySnapshot?: string | null;
  createdAt: string;
  createdAtMs: number;
  updatedAt: string;
}

export interface PersonalOfferPolicyConfig {
  firstOrderEnabled: boolean;
  firstOrderPromotionId?: string;
  firstOrderAllowedCountedStatuses: OrderStatus[];
  firstOrderRequireVerifiedIdentity: boolean;
  birthdayEnabled: boolean;
  birthdayPromotionId?: string;
  birthdayDaysBefore: number;
  birthdayDaysAfter: number;
  birthdayRequireVerifiedIdentity: boolean;
  birthdayLockDaysAfterClaim: number;
}

export interface CommunicationChannelSettings {
  quietHoursEnabled: boolean;
  quietHoursStart: string; // "22:00"
  quietHoursEnd: string; // "09:00"
  defaultTimezone: string; // "Europe/Moscow"
  maxMarketingPerCustomerPerDay: number;
  maxMarketingPerCustomerPerWeek: number;
  defaultFallbackChannel?: MarketingCampaignChannel | '';
  unsubscribeFooterText: string;
  smtpEnabled: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpFrom: string;
  smtpPasswordConfigured?: boolean;
  webPushEnabled: boolean;
  vapidSubject: string;
  vapidPublicKey: string;
  vapidPrivateKeyConfigured?: boolean;
  cabinetInboxEnabled: boolean;
}

export interface ChannelReadinessSummary {
  channel: MarketingCampaignChannel;
  label: string;
  ready: boolean;
  reason?: string;
  subscribersCount: number;
}

export interface WebPushSubscriptionRecord {
  id: string;
  customerId?: string | null;
  phoneDigits: string;
  endpoint: string;
  userAgent: string;
  active: boolean;
  createdAt: string;
  createdAtMs: number;
}

export interface CabinetNotificationRecord {
  id: string;
  customerId: string;
  category: 'marketing' | 'operational';
  title: string;
  body: string;
  promoCode?: string | null;
  campaignId?: string | null;
  automationId?: string | null;
  readAt?: string | null;
  createdAt: string;
  createdAtMs: number;
}

export type AutomationTriggerEvent =
  | 'order_completed'
  | 'abandoned_cart'
  | 'segment_changed'
  | 'birthday_upcoming'
  | 'bonus_expiring';

export type AutomationStatus = 'draft' | 'active' | 'paused' | 'archived';

export interface AutomationConditionRule {
  field: 'segment' | 'orders_count' | 'total_spent' | 'bonus_balance' | 'days_since_last_order';
  operator: 'eq' | 'neq' | 'gte' | 'lte' | 'in';
  value: string | number | string[];
}

export interface AutomationStepNode {
  id: string;
  type: 'delay' | 'send_message' | 'grant_bonus' | 'branch_condition';
  label: string;
  delayMinutes?: number;
  channel?: MarketingCampaignChannel;
  fallbackChannel?: MarketingCampaignChannel;
  subject?: string;
  messageTemplate?: string;
  promoCode?: string;
  bonusAmount?: number;
  bonusDays?: number;
  condition?: AutomationConditionRule;
}

export interface MarketingAutomationRecord {
  id: string;
  name: string;
  description: string;
  status: AutomationStatus;
  triggerEvent: AutomationTriggerEvent;
  conditions: AutomationConditionRule[];
  steps: AutomationStepNode[];
  stopOnGoal: 'order_created' | 'none';
  priority: number;
  runsCount: number;
  conversionsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AutomationRunRecord {
  id: string;
  automationId: string;
  automationName?: string;
  customerId: string;
  customerName?: string;
  triggerDedupeKey: string;
  stepId: string;
  stepIndex: number;
  status: 'scheduled' | 'sent' | 'skipped' | 'stopped_goal' | 'failed' | 'dry_run';
  channel?: string | null;
  deliveryId?: string | null;
  scheduledForMs?: number | null;
  executedAtMs?: number | null;
  errorMessage: string;
  createdAt: string;
  createdAtMs: number;
}

export interface AutomationDryRunResult {
  automationId: string;
  matchedCustomers: number;
  eligibleCustomers: number;
  skippedCustomers: number;
  stepsPreview: {
    customerId: string;
    customerName: string;
    stepId: string;
    stepLabel: string;
    action: string;
    wouldExecute: boolean;
    reason?: string;
  }[];
}

export interface StorefrontPersonalOfferCard {
  offerKey: string;
  kind: 'promotion' | 'personal_first_order' | 'personal_birthday' | 'personal_code' | 'inbox_message';
  title: string;
  description: string;
  badge: string;
  promoCode?: string;
  promotionId?: string;
  priority: number;
  eligibleNow: boolean;
  progress?: {
    current: number;
    target: number;
    percent: number;
    hint: string;
  };
  expiresAt?: string;
  deepLinkPath?: string;
}

export interface StorefrontPersonalOffersResponse {
  offers: StorefrontPersonalOfferCard[];
  inboxUnreadCount: number;
  inboxMessages: CabinetNotificationRecord[];
  marketingOptIn: boolean;
}

// =========================================================================
// CHAPTER 21 (ARC-116..ARC-120): GUEST CABINET, ADDRESS BOOK, FAVORITES, CRM & REFERRALS
// =========================================================================

export interface CustomerAddressRecord {
  id: string;
  customerId: string;
  label: string;
  address: string;
  apartment: string;
  entrance: string;
  floor: string;
  intercom: string;
  comment: string;
  lat?: number | null;
  lon?: number | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface GuestInboxResponse {
  notifications: CabinetNotificationRecord[];
  unreadCount: number;
}

export interface ReferralProgramPolicy {
  enabled: boolean;
  referrerBonus: number;
  refereeBonus: number;
  minOrderTotal: number;
  maxRewardsPerReferrer: number | null;
  requireDeliveredOrder: boolean;
  grantRefereeImmediately: boolean;
  bonusExpirationDays: number | null;
  shareMessageTemplate: string;
}

export type ReferralRedemptionStatus = 'pending' | 'rewarded' | 'rejected' | 'cancelled';

export interface ReferralRedemptionRecord {
  id: string;
  referrerCustomerId: string;
  referrerName?: string;
  referrerPhone?: string;
  refereeCustomerId: string;
  refereeName?: string;
  refereePhone?: string;
  code: string;
  orderId?: string | null;
  status: ReferralRedemptionStatus;
  referrerBonus: number;
  refereeBonus: number;
  refereeBonusGranted: boolean;
  rejectionReason?: string;
  createdAt: string;
  rewardedAt?: string | null;
}

export interface GuestReferralSummary {
  policy: ReferralProgramPolicy;
  code: string;
  sharePath: string;
  invitedCount: number;
  pendingCount: number;
  rewardedCount: number;
  totalEarnedBonus: number;
  redemptions: ReferralRedemptionRecord[];
  myAppliedReferral: ReferralRedemptionRecord | null;
}

// =========================================================================
// CHAPTER 22 (ARC-121..ARC-125): KDS STATIONS, BRANCH STOCK LIMITS & CASH SHIFTS
// =========================================================================

export interface KitchenStationRecord {
  id: string;
  name: string;
  code: string;
  branchId: string | null;
  categoryIds: string[];
  targetPrepMinutes: number;
  displayOrder: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export type KdsItemStatus = 'queued' | 'cooking' | 'ready';

export interface OrderKdsItemRecord {
  orderId: string;
  lineKey: string;
  stationId: string;
  stationName: string;
  productId: string;
  productName: string;
  quantity: number;
  status: KdsItemStatus;
  startedAtMs: number | null;
  readyAtMs: number | null;
  prepSeconds: number | null;
  bumpedBy: string;
  updatedAt: string;
}

export interface KdsStationTelemetry {
  stationId: string;
  stationName: string;
  targetPrepMinutes: number;
  queuedCount: number;
  cookingCount: number;
  readyTodayCount: number;
  avgPrepSeconds: number | null;
}

export interface KdsBoardResponse {
  stations: KitchenStationRecord[];
  itemsByOrderId: Record<string, OrderKdsItemRecord[]>;
  telemetry: KdsStationTelemetry[];
}

export interface BranchStockLimitRecord {
  branchId: string;
  branchName?: string;
  productId: string;
  productName?: string;
  categoryId?: string;
  inStock: boolean;
  remainingQty: number | null;
  lowStockThreshold: number;
  autoStopped: boolean;
  stopReason: string;
  autoRestoreAtMs: number | null;
  autoRestoreAt: string | null;
  updatedBy: string;
  updatedAt: string;
}

export type CashShiftStatus = 'open' | 'closed';
export type CashShiftMovementType = 'pay_in' | 'pay_out';

export interface CashShiftMovementRecord {
  id: string;
  shiftId: string;
  branchId: string;
  type: CashShiftMovementType;
  amount: number;
  reason: string;
  actorName: string;
  createdAt: string;
  createdAtMs: number;
}

export interface CashShiftRecord {
  id: string;
  branchId: string;
  branchName?: string;
  status: CashShiftStatus;
  openingFloat: number;
  expectedCash: number;
  actualCash: number | null;
  discrepancy: number | null;
  ordersCount: number;
  cashSales: number;
  cardCourierSales: number;
  onlineSales: number;
  refundsTotal: number;
  payInTotal: number;
  payOutTotal: number;
  openedBy: string;
  openedAt: string;
  openedAtMs: number;
  closedBy: string | null;
  closedAt: string | null;
  closedAtMs: number | null;
  note: string;
  movements: CashShiftMovementRecord[];
}

// =========================================================================
// Chapter 23 (ARC-170..ARC-174): Dine-In QR Tables & Quality Control / NPS
// =========================================================================

export type TableServiceCallType = 'waiter' | 'bill' | 'cutlery' | 'assistance';
export type TableServiceCallStatus = 'open' | 'acknowledged' | 'resolved';

export interface BranchTableRecord {
  id: string;
  branchId: string;
  branchName?: string;
  tableNumber: string;
  zoneName: string;
  seats: number;
  qrToken: string;
  active: boolean;
  notes: string;
  openCallsCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface PublicTableContext {
  tableId: string;
  branchId: string;
  branchName: string;
  branchAddress: string;
  tableNumber: string;
  zoneName: string;
  seats: number;
  qrToken: string;
  activeCallTypes: TableServiceCallType[];
}

export interface TableServiceCallRecord {
  id: string;
  tableId: string;
  branchId: string;
  branchName?: string;
  tableNumber: string;
  zoneName: string;
  callType: TableServiceCallType;
  status: TableServiceCallStatus;
  note: string;
  handledBy: string;
  createdAt: string;
  createdAtMs: number;
  resolvedAt: string | null;
  resolvedAtMs: number | null;
}

export type QualityIncidentCategory =
  | 'missing_item'
  | 'cold_food'
  | 'late_delivery'
  | 'wrong_item'
  | 'packaging'
  | 'service'
  | 'other';

export type QualityIncidentSeverity = 'low' | 'medium' | 'high' | 'critical';
export type QualityIncidentStatus = 'open' | 'in_progress' | 'resolved' | 'dismissed';
export type QualityCompensationType = 'bonus' | 'promo_code';

export interface QualityIncidentRecord {
  id: string;
  branchId: string;
  branchName?: string;
  orderId: string | null;
  orderNumber: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  reviewId: string | null;
  rating: number | null;
  category: QualityIncidentCategory;
  severity: QualityIncidentSeverity;
  status: QualityIncidentStatus;
  summary: string;
  resolutionNote: string;
  compensationType: QualityCompensationType | null;
  compensationAmount: number | null;
  compensationCode: string | null;
  compensatedBy: string | null;
  compensatedAt: string | null;
  createdBy: string;
  createdAt: string;
  createdAtMs: number;
  resolvedAt: string | null;
  resolvedAtMs: number | null;
}

export interface QualityNpsSummary {
  totalReviews: number;
  avgRating: number;
  promotersCount: number;
  passivesCount: number;
  detractorsCount: number;
  npsScore: number;
  openIncidentsCount: number;
  resolvedIncidentsCount: number;
  compensatedCount: number;
  totalBonusCompensated: number;
  avgResolutionMinutes: number | null;
  topCategories: { category: QualityIncidentCategory; count: number }[];
}

export interface QualityOverviewResponse {
  nps: QualityNpsSummary;
  incidents: QualityIncidentRecord[];
}

// =========================================================================
// CHAPTER 25 (ARC-180..ARC-184): TABLE RESERVATIONS & HOSTESS TIMELINE
// =========================================================================

export type TableReservationStatus =
  | 'pending'
  | 'confirmed'
  | 'seated'
  | 'completed'
  | 'cancelled'
  | 'no_show';

export type TableReservationSource = 'storefront' | 'admin' | 'phone';

export interface TableReservationRecord {
  id: string;
  confirmationCode: string;
  branchId: string;
  branchName?: string;
  tableId: string | null;
  tableNumber: string;
  zoneName: string;
  customerId: string | null;
  guestName: string;
  guestPhone: string;
  partySize: number;
  reservationDate: string;
  startTime: string;
  durationMinutes: number;
  startAtMs: number;
  endAtMs: number;
  status: TableReservationStatus;
  source: TableReservationSource;
  comment: string;
  staffNote: string;
  handledBy: string;
  createdAt: string;
  createdAtMs: number;
  updatedAt: string;
}

export interface ReservationSlotAvailability {
  time: string;
  available: boolean;
  freeTablesCount: number;
  matchingZones: string[];
}

export interface PublicReservationAvailabilityResponse {
  branchId: string;
  branchName: string;
  date: string;
  partySize: number;
  durationMinutes: number;
  totalMatchingTables: number;
  slots: ReservationSlotAvailability[];
}

export interface PublicReservationSummary {
  confirmationCode: string;
  branchId: string;
  branchName: string;
  branchAddress: string;
  tableNumber: string;
  zoneName: string;
  guestName: string;
  partySize: number;
  reservationDate: string;
  startTime: string;
  durationMinutes: number;
  status: TableReservationStatus;
  comment: string;
}

export interface AdminReservationsOverviewResponse {
  date: string;
  kpis: {
    totalCount: number;
    pendingCount: number;
    confirmedCount: number;
    seatedCount: number;
    noShowCount: number;
    expectedGuests: number;
    totalActiveTables: number;
    occupancyPercent: number;
  };
  reservations: TableReservationRecord[];
}

// ---------------- CHAPTER 24: CMS REDIRECTS, SHARED BLOCKS & MENUS (ARC-056..065) ----------------

export interface CmsRedirectRecord {
  id: string;
  fromPath: string;
  toPath: string;
  statusCode: 301 | 302;
  enabled: boolean;
  hitsCount: number;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export type CmsSharedBlockCategory = 'promo' | 'legal' | 'info' | 'delivery' | 'contact';

export interface CmsSharedBlockRecord {
  id: string;
  slug: string;
  title: string;
  category: CmsSharedBlockCategory;
  blocks: ContentPageBlock[];
  enabled: boolean;
  updatedAt: string;
}

export type CmsMenuSlot = 'desktop' | 'mobile' | 'footer';

export interface CmsMenuItemRecord {
  id: string;
  label: string;
  href: string;
  openInNewTab: boolean;
  enabled: boolean;
  sortOrder: number;
}

export interface CmsNavigationMenuRecord {
  slot: CmsMenuSlot;
  title: string;
  items: CmsMenuItemRecord[];
  updatedAt: string;
}

export type CmsRouteResolutionResult =
  | { kind: 'redirect'; statusCode: 301 | 302; fromPath: string; toPath: string; redirectId: string }
  | { kind: 'page'; statusCode: 200; page: ContentPage }
  | { kind: 'system'; statusCode: 200; path: string }
  | { kind: 'not_found'; statusCode: 404; path: string };




