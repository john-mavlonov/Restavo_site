import { z } from 'zod';
import type { PromotionConditionGroup } from '../../types/domain.ts';

export const OrderStatusSchema = z.enum([
  'NEW',
  'ACCEPTED',
  'PREPARING',
  'READY_FOR_PICKUP',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
]);

export const FulfillmentTypeSchema = z.enum(['delivery', 'pickup']);

export const PaymentMethodSchema = z.enum([
  'online_yookassa',
  'online_tbank_sbp',
  'cash',
  'card_courier',
  'transfer',
]);

export const BranchStatusSchema = z.enum(['open', 'paused', 'closed']);

export const ProductBadgeSchema = z.enum(['hit', 'new', 'spicy', 'veg']);

export const PublicOrderModifierInputSchema = z.object({
  groupId: z.string().trim().min(1, 'Укажите идентификатор группы модификаторов.').max(120),
  optionId: z.string().trim().min(1, 'Укажите идентификатор опции модификатора.').max(120),
  quantity: z.number().finite().optional(),
});

export const PublicOrderItemInputSchema = z.object({
  productId: z.string().trim().min(1, 'Укажите идентификатор блюда.').max(120),
  variantId: z.string().trim().max(120).optional(),
  quantity: z
    .number()
    .int('Количество должно быть целым числом.')
    .min(1, 'Минимальное количество позиции — 1.')
    .max(50, 'Максимальное количество одной позиции — 50.'),
  selections: z.record(z.string(), z.record(z.string(), z.number().finite())).optional(),
  selectedModifiers: z.array(PublicOrderModifierInputSchema).max(40).optional(),
});

export const PublicOrderCreateSchema = z.object({
  branchId: z.string().trim().min(1, 'Выберите филиал.').max(120).optional(),
  customerName: z.string().trim().min(1, 'Укажите имя получателя.').max(120),
  customerPhone: z.string().trim().min(5, 'Укажите корректный номер телефона.').max(32),
  fulfillment: FulfillmentTypeSchema.default('delivery'),
  address: z.string().trim().max(320).optional(),
  lat: z.number().finite().min(-90).max(90).nullable().optional(),
  lon: z.number().finite().min(-180).max(180).nullable().optional(),
  comment: z.string().trim().max(600).optional(),
  preorderSlot: z.string().trim().max(120).optional(),
  paymentMethod: PaymentMethodSchema,
  promoCode: z.string().trim().max(64).optional(),
  utmSource: z.string().trim().max(80).optional(),
  utmMedium: z.string().trim().max(80).optional(),
  utmCampaign: z.string().trim().max(100).optional(),
  bonusToSpend: z
    .number()
    .int('Количество бонусов должно быть целым числом.')
    .min(0, 'Количество списываемых бонусов не может быть отрицательным.')
    .max(1_000_000)
    .optional()
    .default(0),
  items: z
    .array(PublicOrderItemInputSchema)
    .min(1, 'Добавьте хотя бы одну позицию в корзину.')
    .max(100, 'Слишком много позиций в одном заказе.'),
});

export const PublicDeliveryCheckSchema = z.object({
  branchId: z.string().trim().max(120).optional(),
  address: z.string().trim().max(320).optional().default(''),
  subtotal: z.coerce
    .number()
    .finite('Сумма заказа должна быть числом.')
    .min(0, 'Сумма заказа не может быть отрицательной.')
    .max(10_000_000)
    .optional()
    .default(0),
  lat: z.number().finite().min(-90).max(90).nullable().optional(),
  lon: z.number().finite().min(-180).max(180).nullable().optional(),
});

export const PublicReviewCreateSchema = z.object({
  orderId: z.string().trim().max(120).optional(),
  orderNumber: z.string().trim().min(1, 'Укажите номер заказа (например, KR-1049).').max(64),
  phoneLast4: z.string().trim().max(16).optional(),
  branchId: z.string().trim().max(120).optional(),
  authorName: z.string().trim().max(100).optional(),
  rating: z.coerce
    .number()
    .int('Оценка должна быть целым числом от 1 до 5.')
    .min(1, 'Поставьте оценку от 1 до 5 звёзд.')
    .max(5, 'Поставьте оценку от 1 до 5 звёзд.'),
  comment: z
    .string()
    .trim()
    .min(5, 'Напишите короткий отзыв (от 5 символов).')
    .max(1000, 'Максимальная длина отзыва — 1000 символов.'),
});

export const OrderStatusPatchSchema = z.object({
  status: OrderStatusSchema,
  note: z.string().trim().max(400).optional(),
  expectedRevision: z.number().int().min(1).optional(),
});

export const OrderCancelSchema = z.object({
  reason: z.string().trim().min(2, 'Укажите причину отмены заказа.').max(400),
  expectedRevision: z.number().int().min(1).optional(),
});

export const OrderTransferSchema = z.object({
  branchId: z.string().trim().min(1, 'Укажите целевой филиал для перевода.').max(120),
  expectedRevision: z.number().int().min(1).optional(),
});

export const ProductPatchSchema = z
  .object({
    categoryId: z.string().trim().min(1).max(120).optional(),
    name: z.string().trim().min(1, 'Название блюда не может быть пустым.').max(180).optional(),
    slug: z.string().trim().min(1).max(180).optional(),
    shortDescription: z.string().trim().max(400).optional(),
    fullDescription: z.string().trim().max(2500).optional(),
    ingredients: z.string().trim().max(1200).optional(),
    allergens: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
    image: z.string().trim().max(1000).optional(),
    accentGradient: z.string().trim().max(200).optional(),
    price: z
      .number()
      .finite('Цена должна быть числом.')
      .min(0, 'Цена блюда не может быть отрицательной.')
      .max(1_000_000)
      .optional(),
    oldPrice: z
      .number()
      .finite()
      .min(0, 'Старая цена не может быть отрицательной.')
      .max(1_000_000)
      .nullable()
      .optional(),
    weightGrams: z
      .number()
      .int('Вес должен быть целым числом.')
      .min(0, 'Вес не может быть отрицательным.')
      .max(100_000)
      .optional(),
    piecesCount: z.number().int().min(1).max(500).nullable().optional(),
    kcal: z.number().int().min(0).max(50_000).optional(),
    protein: z.number().min(0).max(5_000).optional(),
    fat: z.number().min(0).max(5_000).optional(),
    carbs: z.number().min(0).max(5_000).optional(),
    badges: z.array(ProductBadgeSchema).max(10).optional(),
    inStock: z.boolean().optional(),
    branchOverrides: z
      .array(
        z.object({
          branchId: z.string().trim().min(1).max(120),
          inStock: z.boolean(),
          localPrice: z.number().finite().min(0).max(1_000_000).optional(),
        }),
      )
      .max(100)
      .optional(),
    modifierGroupIds: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
    upsellProductIds: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
    expectedRevision: z.number().int().min(1).optional(),
  })
  .strict();

export const DeliveryZonePolygonSchema = z
  .object({
    id: z.string().trim().min(1).max(80),
    name: z.string().trim().min(1, 'Укажите название зоны доставки.').max(120),
    color: z.string().trim().min(4).max(32).default('#16A34A'),
    deliveryFee: z.number().finite().min(0).max(50_000),
    freeFromAmount: z.number().finite().min(0).max(500_000),
    minOrderAmount: z.number().finite().min(0).max(500_000),
    etaMinutes: z.string().trim().min(1).max(60).default('30–45 мин'),
    active: z.boolean().optional().default(true),
    streetKeywords: z.array(z.string().trim().min(1).max(120)).max(200).optional(),
    points: z.array(z.tuple([z.number().finite(), z.number().finite()])).max(200).default([]),
    geoPoints: z
      .array(z.tuple([z.number().finite().min(-90).max(90), z.number().finite().min(-180).max(180)]))
      .max(200)
      .optional(),
  })
  .strict();

export const BranchCreateSchema = z
  .object({
    id: z.string().trim().min(2).max(64).optional(),
    name: z.string().trim().min(1, 'Название филиала не может быть пустым.').max(160),
    city: z.string().trim().min(1).max(120).default('Санкт-Петербург'),
    address: z.string().trim().max(320).default(''),
    lat: z.number().finite().min(-90).max(90).nullable().optional(),
    lon: z.number().finite().min(-180).max(180).nullable().optional(),
    phone: z.string().trim().min(5).max(40).default('+7 (812) 409-32-19'),
    timezone: z.string().trim().min(1).max(64).default('Europe/Moscow'),
    status: BranchStatusSchema.default('open'),
    scheduleSummary: z.string().trim().max(200).default('Ежедневно 11:00–23:00'),
    openTime: z.string().regex(/^\d{2}:\d{2}$/, 'Время открытия должно быть в формате ЧЧ:ММ.').default('11:00'),
    closeTime: z.string().regex(/^\d{2}:\d{2}$/, 'Время закрытия должно быть в формате ЧЧ:ММ.').default('23:00'),
    preorderDaysAhead: z.number().int().min(0).max(30).default(2),
    slotIntervalMinutes: z.number().int().min(5).max(180).default(30),
    deliveryEnabled: z.boolean().default(true),
    pickupEnabled: z.boolean().default(true),
    preorderEnabled: z.boolean().default(true),
    prepMinutes: z.number().int().min(5).max(360).default(25),
    maxActiveKitchenOrders: z.number().int().min(1).max(500).nullable().optional(),
    warnLoadPercent: z.number().int().min(10).max(100).optional(),
    overloadExtraMinutes: z.number().int().min(0).max(180).optional(),
    autoPauseOnOverload: z.boolean().optional(),
    maxOrdersPerPreorderSlot: z.number().int().min(1).max(500).nullable().optional(),
    slaWarnMinutes: z.number().int().min(5).max(360).optional(),
    slaCriticalMinutes: z.number().int().min(10).max(720).optional(),
    paymentCash: z.boolean().default(true),
    paymentTerminal: z.boolean().default(true),
    paymentTransfer: z.boolean().default(false),
    telegramChatId: z.string().trim().max(120).default(''),
    zones: z.array(DeliveryZonePolygonSchema).max(30).default([]),
  })
  .strict();

export const BranchPatchSchema = z
  .object({
    name: z.string().trim().min(1, 'Название филиала не может быть пустым.').max(160).optional(),
    city: z.string().trim().min(1).max(120).optional(),
    address: z.string().trim().max(320).optional(),
    lat: z.number().finite().min(-90).max(90).nullable().optional(),
    lon: z.number().finite().min(-180).max(180).nullable().optional(),
    phone: z.string().trim().min(5).max(40).optional(),
    timezone: z.string().trim().min(1).max(64).optional(),
    status: BranchStatusSchema.optional(),
    scheduleSummary: z.string().trim().max(200).optional(),
    openTime: z.string().regex(/^\d{2}:\d{2}$/, 'Время открытия должно быть в формате ЧЧ:ММ.').optional(),
    closeTime: z.string().regex(/^\d{2}:\d{2}$/, 'Время закрытия должно быть в формате ЧЧ:ММ.').optional(),
    preorderDaysAhead: z.number().int().min(0).max(30).optional(),
    slotIntervalMinutes: z.number().int().min(5).max(180).optional(),
    deliveryEnabled: z.boolean().optional(),
    pickupEnabled: z.boolean().optional(),
    preorderEnabled: z.boolean().optional(),
    prepMinutes: z.number().int().min(5).max(360).optional(),
    maxActiveKitchenOrders: z.number().int().min(1).max(500).nullable().optional(),
    warnLoadPercent: z.number().int().min(10).max(100).optional(),
    overloadExtraMinutes: z.number().int().min(0).max(180).optional(),
    autoPauseOnOverload: z.boolean().optional(),
    maxOrdersPerPreorderSlot: z.number().int().min(1).max(500).nullable().optional(),
    slaWarnMinutes: z.number().int().min(5).max(360).optional(),
    slaCriticalMinutes: z.number().int().min(10).max(720).optional(),
    paymentCash: z.boolean().optional(),
    paymentTerminal: z.boolean().optional(),
    paymentTransfer: z.boolean().optional(),
    telegramChatId: z.string().trim().max(120).optional(),
    zones: z.array(DeliveryZonePolygonSchema).max(30).optional(),
    expectedRevision: z.number().int().min(1).optional(),
  })
  .strict();

export const AdminBonusAdjustSchema = z.object({
  delta: z
    .number()
    .int('Сумма корректировки бонусов должна быть целым числом.')
    .refine((v) => v !== 0, 'Сумма корректировки бонусов не может быть равна нулю.')
    .refine((v) => Math.abs(v) <= 500_000, 'Сумма корректировки превышает допустимый лимит.'),
  reason: z.string().trim().min(2, 'Укажите причину операции с бонусами.').max(300).optional(),
});

export const ApiPlatformSettingsPatchSchema = z
  .object({
    idempotencyTtlHours: z
      .number()
      .int('Время жизни ключей идемпотентности должно быть целым числом часов.')
      .min(1, 'Минимальное время жизни ключа — 1 час.')
      .max(168, 'Максимальное время жизни ключа — 168 часов (7 суток).'),
  })
  .strict();

export const WorkerConfigPatchSchema = z
  .object({
    concurrency: z
      .number()
      .int('Параллельность воркера должна быть целым числом.')
      .min(1, 'Минимум 1 поток обработки.')
      .max(16, 'Максимум 16 потоков обработки.')
      .optional(),
    pollIntervalMs: z
      .number()
      .int('Интервал опроса должен быть целым числом миллисекунд.')
      .min(500, 'Минимальный интервал опроса — 500 мс.')
      .max(60_000, 'Максимальный интервал опроса — 60 000 мс.')
      .optional(),
    leaseDurationSec: z
      .number()
      .int('Таймаут lease должен быть целым числом секунд.')
      .min(15, 'Минимальный lease — 15 секунд.')
      .max(600, 'Максимальный lease — 600 секунд.')
      .optional(),
    outboxRetentionHours: z
      .number()
      .int('Срок хранения outbox должен быть целым числом часов.')
      .min(1, 'Минимум 1 час хранения outbox.')
      .max(720, 'Максимум 720 часов (30 суток) хранения outbox.')
      .optional(),
    schedules: z
      .object({
        paymentsReconcileMin: z.number().int().min(1).max(1440).optional(),
        loyaltyExpireMin: z.number().int().min(5).max(10080).optional(),
        crmRfmRecalcMin: z.number().int().min(5).max(10080).optional(),
        logRetentionMin: z.number().int().min(10).max(10080).optional(),
        licenseHeartbeatMin: z.number().int().min(5).max(10080).optional(),
        backupVerifyMin: z.number().int().min(15).max(10080).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const ManualJobEnqueueSchema = z
  .object({
    jobType: z.enum([
      'payments.reconcile_pending',
      'loyalty.expire_bonuses',
      'crm.recalculate_rfm',
      'marketing.reconcile_attribution',
      'logistics.sla_watchdog',
      'analytics.build_daily_snapshot',
      'ops.log_retention',
      'ops.license_heartbeat',
      'ops.backup_verify',
    ]),
    priority: z.number().int().min(1).max(100).optional(),
  })
  .strict();

// Chapter 05 (ARC-156, ARC-160): Staff Auth Lifecycle, MFA, Step-Up & Security Policy
export const MfaVerifySchema = z
  .object({
    challengeToken: z.string().trim().min(10).max(200),
    code: z.string().trim().min(6).max(32),
  })
  .strict();

export const MfaEnrollConfirmSchema = z
  .object({
    secret: z.string().trim().min(16).max(128),
    code: z.string().trim().min(6).max(16),
  })
  .strict();

export const StepUpSchema = z
  .object({
    password: z.string().min(1).max(200).optional(),
    code: z.string().trim().min(6).max(32).optional(),
  })
  .strict();

export const SecurityPolicyPatchSchema = z
  .object({
    mandatoryMfaRoles: z.array(z.enum(['SUPER_ADMIN', 'OWNER', 'BRANCH_MANAGER'])).optional(),
    minPasswordLength: z.number().int().min(8).max(32).optional(),
    requirePasswordMixedCase: z.boolean().optional(),
    requirePasswordDigit: z.boolean().optional(),
    maxFailedLoginAttempts: z.number().int().min(3).max(20).optional(),
    lockoutMinutes: z.number().int().min(1).max(180).optional(),
    sessionIdleTtlHours: z.number().int().min(1).max(168).optional(),
    sessionAbsoluteTtlHours: z.number().int().min(4).max(720).optional(),
    maxConcurrentSessionsPerUser: z.number().int().min(1).max(20).optional(),
    stepUpTtlMinutes: z.number().int().min(1).max(60).optional(),
    allowEnvPasscodeInDev: z.boolean().optional(),
  })
  .strict();

export const StaffInviteCreateSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    email: z.string().trim().email().max(120),
    role: z.enum(['SUPER_ADMIN', 'OWNER', 'BRANCH_MANAGER']),
    branchIds: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
    ttlHours: z.number().int().min(1).max(168).optional(),
    accessExpiresAt: z.string().datetime().nullable().optional(),
    isBreakGlass: z.boolean().optional(),
  })
  .strict();

export const StaffInviteAcceptSchema = z
  .object({
    inviteToken: z.string().trim().min(10).max(200),
    password: z.string().min(8).max(200),
    name: z.string().trim().min(2).max(100).optional(),
  })
  .strict();

export const PasswordResetRequestSchema = z
  .object({
    email: z.string().trim().email().max(120),
  })
  .strict();

export const PasswordResetConfirmSchema = z
  .object({
    resetToken: z.string().trim().min(10).max(200),
    newPassword: z.string().min(8).max(200),
  })
  .strict();

// Chapter 06 (ARC-157, ARC-158, ARC-159): Granular RBAC, Refunds & Defense in Depth

export const RefundOperationItemSchema = z.object({
  productId: z.string().trim().min(1).max(80),
  productName: z.string().trim().max(160).optional(),
  quantity: z.number().int().min(1).max(100),
  amountRub: z.number().finite().positive().max(5_000_000),
});

export const OrderRefundSchema = z
  .object({
    amount: z
      .number()
      .finite('Сумма возврата должна быть числом.')
      .positive('Сумма возврата должна быть больше 0.')
      .max(5_000_000),
    reasonCode: z.string().trim().min(2).max(40).optional(),
    reason: z.string().trim().min(2, 'Укажите причину возврата.').max(400),
    items: z.array(RefundOperationItemSchema).max(100).optional(),
  })
  .strict();

const RbacLimitsSchema = z
  .object({
    maxRefundWithoutApproval: z.number().finite().min(0).max(10_000_000).optional(),
    maxBonusAdjustWithoutApproval: z.number().finite().min(0).max(5_000_000).optional(),
  })
  .strict();

export const RbacRoleCreateSchema = z
  .object({
    name: z.string().trim().min(2, 'Укажите название роли (от 2 символов).').max(80),
    slug: z.string().trim().min(2).max(48).optional(),
    description: z.string().trim().max(300).optional(),
    branchScoped: z.boolean().default(true),
    permissions: z.array(z.string().trim().min(2).max(64)).max(100),
    limits: RbacLimitsSchema.optional(),
  })
  .strict();

export const RbacRoleUpdateSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    description: z.string().trim().max(300).optional(),
    branchScoped: z.boolean().optional(),
    permissions: z.array(z.string().trim().min(2).max(64)).max(100).optional(),
    limits: RbacLimitsSchema.optional(),
  })
  .strict();

export const UserRbacAssignSchema = z
  .object({
    roleIds: z.array(z.string().trim().min(1).max(64)).max(20),
    expiresAtMs: z.number().int().positive().nullable().optional(),
  })
  .strict();

export const UserOverrideCreateSchema = z
  .object({
    permissionKey: z.string().trim().min(2).max(64),
    effect: z.enum(['allow', 'deny']),
    reason: z.string().trim().max(240).optional(),
    expiresAtMs: z.number().int().positive().nullable().optional(),
  })
  .strict();

export const PermissionSimulateSchema = z
  .object({
    userId: z.string().trim().min(1).max(80),
    permissionKey: z.string().trim().min(2).max(64),
    branchId: z.string().trim().max(80).nullable().optional(),
    amount: z.number().finite().min(0).max(10_000_000).nullable().optional(),
  })
  .strict();

const RateBucketSchema = z
  .object({
    windowSec: z.number().int().min(5).max(3600).optional(),
    maxRequests: z.number().int().min(1).max(5000).optional(),
  })
  .strict();

export const SecurityDefenseConfigPatchSchema = z
  .object({
    rateLimits: z
      .object({
        auth: RateBucketSchema.optional(),
        otp: RateBucketSchema.optional(),
        checkout: RateBucketSchema.optional(),
        webhooks: RateBucketSchema.optional(),
        admin: RateBucketSchema.optional(),
      })
      .strict()
      .optional(),
    ssrfBlockPrivateNetworks: z.boolean().optional(),
    webhookReplayWindowSec: z.number().int().min(30).max(86400).optional(),
    strictUploadMagicBytes: z.boolean().optional(),
    cspEnabled: z.boolean().optional(),
  })
  .strict();

export const SsrfCheckSchema = z
  .object({
    url: z.string().trim().min(1, 'Укажите URL для проверки SSRF.').max(1000),
  })
  .strict();

export const LicenseEnrollSchema = z
  .object({
    tenantName: z.string().trim().min(1, 'Укажите название клиента/сети.').max(160).optional(),
    tenantId: z.string().trim().min(1).max(80).optional(),
    subscriptionId: z.string().trim().min(1).max(80).optional(),
    domain: z.string().trim().min(1).max(180).optional(),
    centralPlatformUrl: z.string().trim().max(500).optional(),
    rebindNewInstanceId: z.boolean().optional(),
  })
  .strict();

export const SsoKeyRegisterSchema = z
  .object({
    kid: z
      .string()
      .trim()
      .min(3, 'Укажите идентификатор ключа (kid).')
      .max(80)
      .regex(/^[a-zA-Z0-9._-]+$/, 'kid может содержать только латиницу, цифры и ._-'),
    issuer: z.string().trim().min(2).max(120).optional().default('restavo-central'),
    publicKeyPem: z
      .string()
      .trim()
      .min(40, 'Укажите корректный Ed25519 публичный ключ в формате PEM.')
      .max(2048),
    label: z.string().trim().max(140).optional().default(''),
  })
  .strict();

export const LicenseLeaseApplySchema = z
  .object({
    leaseToken: z.string().trim().min(20, 'Передайте подписанный токен lease (payload.signature).').max(16000),
  })
  .strict();

export const LicenseEmergencyOverrideSchema = z
  .object({
    active: z.boolean(),
    forcedMode: z.enum(['active', 'warning', 'grace']).optional().default('grace'),
    durationHours: z.number().int().min(1).max(72).optional().default(24),
    reason: z.string().trim().min(5, 'Укажите причину аварийного переопределения (от 5 символов).').max(400),
  })
  .strict();

export const CentralSsoVerifySchema = z
  .object({
    token: z.string().trim().min(20, 'Передайте подписанный Ed25519 SSO-токен.').max(8000),
  })
  .strict();

// Chapter 08 (ARC-082..ARC-090): Strict Cart Revalidation, Repeat Order & Policy
export const CartRevalidateItemSchema = z.object({
  cartKey: z.string().trim().max(500).optional(),
  productId: z.string().trim().min(1, 'Укажите идентификатор блюда.').max(120),
  variantId: z.string().trim().max(120).optional(),
  quantity: z.number().int().min(1).max(50),
  expectedUnitPrice: z.number().finite().min(0).max(1_000_000).optional(),
  selections: z.record(z.string(), z.record(z.string(), z.number().finite())).optional(),
});

export const CartRevalidateSchema = z.object({
  branchId: z.string().trim().max(120).optional(),
  fulfillment: FulfillmentTypeSchema.optional().default('delivery'),
  items: z.array(CartRevalidateItemSchema).max(100),
});

export const CartRepeatOrderSchema = z.object({
  orderId: z.string().trim().max(120).optional(),
  orderNumber: z.string().trim().max(64).optional(),
  branchId: z.string().trim().max(120).optional(),
});

export const CartCheckoutPolicyPatchSchema = z
  .object({
    priceChangeConfirmThresholdPercent: z.number().min(0).max(100).optional(),
    priceChangeConfirmThresholdRub: z.number().min(0).max(100_000).optional(),
    repeatOrderUnavailablePolicy: z
      .enum(['require_confirm', 'drop_unavailable_option', 'block_item'])
      .optional(),
    allergenWarningText: z.string().trim().min(5).max(1000).optional(),
    showMissingNutritionNotice: z.boolean().optional(),
  })
  .strict();

// Chapter 09 (ARC-108, ARC-113, ARC-115): Unified Checkout Pipeline (Quote -> Holds -> Idempotent Confirm)
export const OrderSourceChannelSchema = z.enum([
  'web',
  'pwa',
  'tma',
  'manual_operator',
  'sandbox_preview',
]);

export const CheckoutQuoteRequestSchema = z.object({
  branchId: z.string().trim().max(64).optional(),
  fulfillment: FulfillmentTypeSchema.optional().default('delivery'),
  address: z.string().trim().max(250).optional().default(''),
  lat: z.number().finite().min(-90).max(90).nullable().optional(),
  lon: z.number().finite().min(-180).max(180).nullable().optional(),
  promoCode: z.string().trim().max(64).optional().default(''),
  paymentMethod: PaymentMethodSchema.optional().default('online_tbank_sbp'),
  bonusToSpend: z.number().int().min(0).max(1_000_000).optional().default(0),
  preorderSlot: z.string().trim().max(64).optional().default(''),
  customerPhone: z.string().trim().max(32).optional().default(''),
  sourceChannel: OrderSourceChannelSchema.optional().default('web'),
  isTest: z.boolean().optional().default(false),
  items: z.array(PublicOrderItemInputSchema).min(1, 'Добавьте хотя бы одну позицию в корзину.').max(100),
});

export const CheckoutConfirmRequestSchema = z.object({
  quoteId: z.string().trim().min(4, 'Укажите идентификатор расчёта (quoteId).').max(120),
  quoteHash: z.string().trim().min(16, 'Укажите контрольную сумму расчёта (quoteHash).').max(128),
  customerName: z.string().trim().min(1, 'Укажите имя получателя.').max(100),
  customerPhone: z.string().trim().min(5, 'Укажите корректный номер телефона.').max(32),
  email: z.string().trim().email('Укажите корректный email.').max(160).optional().or(z.literal('')),
  address: z.string().trim().max(250).optional(),
  comment: z.string().trim().max(400).optional().default(''),
  paymentMethod: PaymentMethodSchema.optional(),
  utmSource: z.string().trim().max(80).optional(),
  utmMedium: z.string().trim().max(80).optional(),
  utmCampaign: z.string().trim().max(100).optional(),
});

export const OrderPaymentSwitchSchema = z
  .object({
    paymentMethod: PaymentMethodSchema,
    phoneLast4: z.string().trim().regex(/^\d{4}$/, 'Укажите последние 4 цифры телефона.').optional(),
  })
  .strict();

export const AdminManualOrderCreateSchema = z.object({
  branchId: z.string().trim().min(1, 'Укажите филиал.').max(64),
  customerName: z.string().trim().min(1, 'Укажите имя гостя.').max(100),
  customerPhone: z.string().trim().min(5, 'Укажите телефон гостя.').max(32),
  fulfillment: FulfillmentTypeSchema.optional().default('delivery'),
  address: z.string().trim().max(250).optional().default(''),
  comment: z.string().trim().max(400).optional().default(''),
  promoCode: z.string().trim().max(64).optional().default(''),
  paymentMethod: PaymentMethodSchema.optional().default('cash'),
  preorderSlot: z.string().trim().max(64).optional().default(''),
  isTest: z.boolean().optional().default(false),
  items: z.array(PublicOrderItemInputSchema).min(1, 'Добавьте хотя бы одно блюдо.').max(100),
});

export const AdminOrderEditSchema = z.object({
  items: z.array(PublicOrderItemInputSchema).min(1, 'В заказе должна остаться минимум 1 позиция.').max(100),
  fulfillment: FulfillmentTypeSchema.optional(),
  address: z.string().trim().max(250).optional(),
  comment: z.string().trim().max(400).optional(),
  promoCode: z.string().trim().max(64).optional(),
  reason: z.string().trim().min(3, 'Укажите причину коррекции заказа (от 3 символов).').max(300),
  pricePolicy: z.enum(['recalculate_current', 'keep_original_unit_prices']).optional(),
  expectedRevision: z.number().int().min(1).optional(),
});

export const CheckoutPolicyPatchSchema = z
  .object({
    flowMode: z.enum(['single_step', 'multi_step']).optional(),
    quoteTtlMinutes: z.number().int().min(2).max(60).optional(),
    paymentHoldTtlMinutes: z.number().int().min(5).max(120).optional(),
    requirePhone: z.boolean().optional(),
    requireEmail: z.boolean().optional(),
    requireDeliveryDetails: z.boolean().optional(),
    allowManualOrderCreate: z.boolean().optional(),
    editableStatuses: z.array(OrderStatusSchema).min(1).max(5).optional(),
    manualPricePolicy: z.enum(['recalculate_current', 'keep_original_unit_prices']).optional(),
    consentThresholdRub: z.number().int().min(0).max(50000).optional(),
    allowPaymentSwitchWhilePending: z.boolean().optional(),
    zeroAmountAutoPaid: z.boolean().optional(),
  })
  .strict();

// Chapter 10 (ARC-109, ARC-111, ARC-112, ARC-114): Payment Accounts, Method Rules & Reconciliation
export const PaymentAccountUpsertSchema = z
  .object({
    id: z.string().trim().min(3).max(80).optional(),
    provider: z.enum(['yookassa', 'tbank_sbp']),
    label: z.string().trim().min(2, 'Укажите название платёжного аккаунта.').max(100),
    mode: z.enum(['live', 'test']).default('test'),
    enabled: z.boolean().default(true),
    priority: z.number().int().min(1).max(1000).default(100),
    branchIds: z.array(z.string().trim().min(1).max(64)).max(100).default([]),
    apiBaseUrl: z.string().trim().max(240).optional().default(''),
    shopId: z.string().trim().max(120).optional().default(''),
    terminalKey: z.string().trim().max(120).optional().default(''),
    secretValue: z.string().trim().max(300).optional(),
  })
  .strict();

const PaymentMethodBranchOverrideSchema = z.object({
  branchId: z.string().trim().min(1).max(64),
  enabled: z.boolean().optional(),
  isDefault: z.boolean().optional(),
  minOrderRub: z.number().int().min(0).max(5_000_000).optional(),
  maxOrderRub: z.number().int().min(1).max(5_000_000).optional(),
});

const PaymentMethodRuleSchema = z.object({
  method: PaymentMethodSchema,
  enabled: z.boolean(),
  label: z.string().trim().min(2).max(80),
  description: z.string().trim().max(180).optional(),
  icon: z.string().trim().min(1).max(40).default('card'),
  sortOrder: z.number().int().min(0).max(1000).default(50),
  isDefault: z.boolean().default(false),
  prepaymentRequired: z.boolean().default(false),
  allowedFulfillments: z.array(FulfillmentTypeSchema).min(1).max(2),
  allowPreorder: z.boolean().default(true),
  allowedChannels: z.array(OrderSourceChannelSchema).min(1).max(10),
  minOrderRub: z.number().int().min(0).max(5_000_000).optional(),
  maxOrderRub: z.number().int().min(1).max(5_000_000).optional(),
  allowedZoneIds: z.array(z.string().trim().max(64)).max(100).default([]),
  allowedSegments: z
    .array(z.enum(['vip', 'loyal', 'active', 'new', 'cooling', 'sleeping', 'lost', 'birthday_week']))
    .max(10)
    .default([]),
  excludedCategoryIds: z.array(z.string().trim().max(64)).max(100).default([]),
  branchOverrides: z.array(PaymentMethodBranchOverrideSchema).max(100).default([]),
});

const RefundReasonOptionSchema = z.object({
  code: z.string().trim().min(2).max(40),
  label: z.string().trim().min(2).max(120),
  requiresComment: z.boolean().default(false),
});

export const PaymentMethodsConfigPutSchema = z
  .object({
    rules: z.array(PaymentMethodRuleSchema).min(1).max(10),
    refundReasons: z.array(RefundReasonOptionSchema).min(1).max(30).optional(),
    allowPartialRefunds: z.boolean().optional(),
    defaultRefundReasonCode: z.string().trim().min(2).max(40).optional(),
  })
  .strict();

// Chapter 11 (ARC-122, ARC-126, ARC-127, ARC-128, ARC-129, ARC-130):
// Bonus Program, Loyalty Tiers, Mass Adjustments & SMS.ru Guest Auth

const RfmSegmentEnumSchema = z.enum([
  'vip',
  'loyal',
  'active',
  'new',
  'cooling',
  'sleeping',
  'lost',
  'birthday_week',
]);

const BonusTierSchema = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1, 'Укажите название уровня.').max(64),
  minSpentTotal: z.number().int().min(0).max(100_000_000),
  cashbackPercent: z.number().min(0).max(50),
  icon: z.string().trim().max(40).optional(),
  color: z.string().trim().max(40).optional(),
  minPaidOrders: z.number().int().min(0).max(100_000).optional(),
  periodDays: z.number().int().min(0).max(3650).optional(),
  graceDays: z.number().int().min(0).max(365).optional(),
  allowDowngrade: z.boolean().optional(),
});

const BonusCashbackOverrideSchema = z.object({
  id: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(120),
  branchId: z.string().trim().max(64).optional(),
  channel: OrderSourceChannelSchema.optional(),
  segment: RfmSegmentEnumSchema.optional(),
  cashbackBonusPercent: z.number().min(-50).max(50),
  enabled: z.boolean().default(true),
});

export const BonusProgramUpdateSchema = z.object({
  enabled: z.boolean().optional(),
  maxPayPercent: z.number().int().min(0).max(100).optional(),
  welcomePoints: z.number().int().min(0).max(100_000).optional(),
  birthdayPoints: z.number().int().min(0).max(100_000).optional(),
  expirationDays: z.number().int().min(0).max(3650).optional(),
  notifyBeforeExpirationDays: z.number().int().min(0).max(180).optional(),
  excludedCategoryIds: z.array(z.string().trim().max(64)).max(100).optional(),
  excludedProductIds: z.array(z.string().trim().max(64)).max(500).optional(),
  expirationMode: z.enum(['never', 'fixed_days', 'inactivity']).optional(),
  delayedAccrualHours: z.number().int().min(0).max(168).optional(),
  allowSpendingWithPromos: z.boolean().optional(),
  allowSpendingOnDelivery: z.boolean().optional(),
  insufficientReversalPolicy: z.enum(['clamp_zero', 'allow_negative']).optional(),
  cashbackOverrides: z.array(BonusCashbackOverrideSchema).max(50).optional(),
  tiers: z.array(BonusTierSchema).min(1).max(12).optional(),
});

export const LoyaltyTierSimulateSchema = z
  .object({
    paidSpentTotal: z.number().min(0).max(100_000_000),
    paidOrdersCount: z.number().int().min(0).max(100_000).default(0),
    sampleOrderTotal: z.number().min(0).max(10_000_000).default(2000),
    branchId: z.string().trim().max(64).optional(),
    channel: OrderSourceChannelSchema.optional(),
    segment: RfmSegmentEnumSchema.optional(),
  })
  .strict();

export const CustomerTierOverrideSchema = z
  .object({
    tierName: z.string().trim().min(1, 'Выберите уровень лояльности.').max(64),
    reason: z.string().trim().min(3, 'Укажите причину назначения уровня (от 3 символов).').max(300),
    expiresInDays: z.number().int().min(1).max(3650).nullable().optional(),
  })
  .strict();

export const BonusMassAdjustSchema = z
  .object({
    segment: z.union([RfmSegmentEnumSchema, z.literal('all')]).optional().default('all'),
    customerIds: z.array(z.string().trim().min(1).max(64)).max(500).optional(),
    delta: z
      .number()
      .int('Сумма корректировки должна быть целым числом.')
      .refine((v) => v !== 0, 'Сумма корректировки не может быть равна нулю.')
      .refine((v) => Math.abs(v) <= 100_000, 'Сумма корректировки на одного гостя превышает лимит.'),
    reason: z.string().trim().min(3, 'Укажите причину массовой операции.').max(300),
    expirationDays: z.number().int().min(0).max(3650).nullable().optional(),
  })
  .strict();

export const SmsGatewayConfigPutSchema = z
  .object({
    enabled: z.boolean().optional(),
    sender: z.string().trim().min(1).max(32).optional(),
    apiBaseUrl: z.string().trim().min(8).max(240).optional(),
    apiId: z.string().trim().max(240).optional(),
    clearApiId: z.boolean().optional(),
    requireAuthForCheckout: z.boolean().optional(),
    enabledAuthMethods: z.array(z.enum(['sms', 'telegram'])).min(1).max(2).optional(),
    otpRateLimitPerPhone: z.number().int().min(1).max(50).optional(),
    otpRateLimitPerIp: z.number().int().min(3).max(500).optional(),
  })
  .strict();

export const SmsGatewayTestSchema = z
  .object({
    testPhone: z.string().trim().max(32).optional(),
  })
  .strict();

// Chapter 12 (ARC-131..ARC-135): Promotions, RFM & Campaigns Contracts
export const PromotionMechanicEnumSchema = z.enum([
  'percent_discount',
  'fixed_discount',
  'pickup_discount',
  'gift_from_amount',
  'n_plus_one',
  'first_order',
  'birthday',
  'happy_hours',
  'free_delivery',
  'combo_fixed',
  'double_cashback',
  'partner_promo',
]);

export const PromotionStackingEnumSchema = z.enum(['exclusive', 'stackable', 'best_for_guest']);
export const PromotionStatusEnumSchema = z.enum(['draft', 'active', 'paused', 'ended', 'archived']);
export const PromotionVisibilityEnumSchema = z.enum(['public', 'private']);
export const PromotionDiscountBaseEnumSchema = z.enum(['original', 'after_previous']);

export const PromotionConditionFieldSchema = z.enum([
  'branch',
  'fulfillment',
  'subtotal',
  'item_count',
  'product',
  'category',
  'variant',
  'collection',
  'rfm_segment',
  'orders_count',
  'birthday_window',
  'source_channel',
  'payment_method',
]);

export const PromotionConditionOperatorSchema = z.enum([
  'in',
  'not_in',
  'gte',
  'lte',
  'eq',
  'neq',
  'is_true',
]);

export const PromotionConditionLeafSchema = z
  .object({
    kind: z.literal('leaf'),
    id: z.string().trim().min(1).max(64),
    field: PromotionConditionFieldSchema,
    operator: PromotionConditionOperatorSchema,
    values: z.array(z.string().trim().max(120)).max(200).optional(),
    numberValue: z.number().finite().min(-1_000_000).max(10_000_000).optional(),
    booleanValue: z.boolean().optional(),
  })
  .strict();

export const PromotionConditionGroupSchema: z.ZodType<PromotionConditionGroup> = z.lazy(() =>
  z
    .object({
      kind: z.literal('group'),
      id: z.string().trim().min(1).max(64),
      logic: z.enum(['AND', 'OR']),
      nodes: z.array(z.union([PromotionConditionLeafSchema, PromotionConditionGroupSchema])).max(50),
    })
    .strict(),
);

export const PromotionScopeFilterSchema = z
  .object({
    includeProductIds: z.array(z.string().trim().min(1).max(64)).max(200).optional(),
    excludeProductIds: z.array(z.string().trim().min(1).max(64)).max(200).optional(),
    includeCategoryIds: z.array(z.string().trim().min(1).max(64)).max(100).optional(),
    excludeCategoryIds: z.array(z.string().trim().min(1).max(64)).max(100).optional(),
    includeCollectionIds: z.array(z.string().trim().min(1).max(64)).max(100).optional(),
    excludeCollectionIds: z.array(z.string().trim().min(1).max(64)).max(100).optional(),
  })
  .strict();

export const PromotionGiftOptionSchema = z
  .object({
    productId: z.string().trim().min(1).max(64),
    variantId: z.string().trim().max(64).optional(),
    label: z.string().trim().max(140).optional(),
    priority: z.number().int().min(0).max(999).optional(),
  })
  .strict();

export const PromotionGiftConfigSchema = z
  .object({
    mode: z.enum(['fixed', 'choice', 'multi']).default('fixed'),
    giftOptions: z.array(PromotionGiftOptionSchema).min(1).max(30),
    maxGifts: z.number().int().min(1).max(10).default(1),
    modifiersPolicy: z.enum(['free', 'paid']).default('paid'),
    autoRemoveOnConditionLoss: z.boolean().default(true),
    autoReplaceIfOutOfStock: z.boolean().default(true),
  })
  .strict();

export const PromotionBuyGetConfigSchema = z
  .object({
    buyQty: z.number().int().min(1).max(20),
    getQty: z.number().int().min(1).max(20),
    buyScope: PromotionScopeFilterSchema.optional(),
    rewardScope: PromotionScopeFilterSchema.optional(),
    rewardDiscountType: z.enum(['free', 'percent', 'fixed']).default('free'),
    rewardDiscountValue: z.number().finite().min(0).max(500_000).default(100),
    targetStrategy: z.enum(['cheapest', 'most_expensive', 'matching']).default('cheapest'),
    maxRepeats: z.number().int().min(1).max(50).optional(),
  })
  .strict();

const hhmmRegex = /^([01]\d|2[0-3]):[0-5]\d$/;

export const PromotionUpsertSchema = z
  .object({
    id: z.string().trim().min(2).max(64).optional(),
    title: z.string().trim().min(2, 'Укажите название акции (от 2 символов).').max(140),
    description: z.string().trim().max(500).optional(),
    mechanic: PromotionMechanicEnumSchema,
    active: z.boolean().default(true),
    status: PromotionStatusEnumSchema.optional(),
    visibility: PromotionVisibilityEnumSchema.optional().default('public'),
    value: z.number().finite().min(0).max(500_000),
    giftProductId: z.string().trim().max(64).optional(),
    code: z
      .string()
      .trim()
      .max(40)
      .transform((v) => (v ? v.toUpperCase() : undefined))
      .optional(),
    fulfillment: z.enum(['all', 'delivery', 'pickup']).default('all'),
    branchIds: z.array(z.string().trim().min(1).max(64)).max(100).default([]),
    categoryIds: z.array(z.string().trim().min(1).max(64)).max(100).default([]),
    minSubtotal: z.number().finite().min(0).max(1_000_000).default(0),
    rfmSegments: z.array(RfmSegmentEnumSchema).max(12).default([]),
    daysOfWeek: z.array(z.number().int().min(1).max(7)).max(7).default([]),
    timeFrom: z.string().trim().regex(hhmmRegex, 'Время начала в формате HH:MM.').optional().or(z.literal('')),
    timeTo: z.string().trim().regex(hhmmRegex, 'Время окончания в формате HH:MM.').optional().or(z.literal('')),
    startsAt: z.string().trim().max(40).optional().or(z.literal('')),
    endsAt: z.string().trim().max(40).optional().or(z.literal('')),
    stacking: PromotionStackingEnumSchema.default('best_for_guest'),
    compatibilityGroup: z.string().trim().max(64).optional(),
    discountBase: PromotionDiscountBaseEnumSchema.optional(),
    conditionAst: PromotionConditionGroupSchema.optional(),
    scope: PromotionScopeFilterSchema.optional(),
    giftConfig: PromotionGiftConfigSchema.optional(),
    buyGetConfig: PromotionBuyGetConfigSchema.optional(),
    priority: z.number().int().min(1).max(999).default(50),
    usageLimitTotal: z.number().int().min(1).max(1_000_000).nullable().optional(),
    usageLimitPerCustomer: z.number().int().min(1).max(1000).nullable().optional(),
    usageLimitPerPeriod: z
      .object({
        period: z.enum(['day', 'week', 'month']),
        limit: z.number().int().min(1).max(1_000_000),
      })
      .strict()
      .nullable()
      .optional(),
  })
  .strict();

export const PromotionPatchSchema = PromotionUpsertSchema.partial().strict();

export const PromotionSimulateSchema = z
  .object({
    branchId: z.string().trim().min(1).max(64),
    fulfillment: FulfillmentTypeSchema.default('delivery'),
    promoCode: z.string().trim().max(40).optional().default(''),
    customerId: z.string().trim().max(64).optional(),
    customerPhone: z.string().trim().max(32).optional(),
    customerSegment: RfmSegmentEnumSchema.optional(),
    ordersCount: z.number().int().min(0).max(10_000).optional(),
    isBirthdayWindow: z.boolean().optional(),
    paymentMethod: z.string().trim().max(64).optional(),
    sourceChannel: z.string().trim().max(64).optional(),
    selectedGiftProductIds: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
    previouslyGrantedGiftProductIds: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
    explicitComboIds: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
    includeCombos: z.boolean().optional().default(true),
    baseDeliveryFee: z.number().finite().min(0).max(50_000).default(249),
    currentDayOfWeek: z.number().int().min(1).max(7).optional(),
    currentTimeHHMM: z.string().trim().regex(hhmmRegex).optional(),
    items: z
      .array(
        z.object({
          lineId: z.string().trim().max(64).optional(),
          productId: z.string().trim().min(1).max(64),
          variantId: z.string().trim().max(64).optional(),
          categoryId: z.string().trim().max(64).optional(),
          unitPrice: z.number().finite().min(0).max(500_000).optional(),
          modifierSurcharge: z.number().finite().min(0).max(500_000).optional(),
          quantity: z.number().int().min(1).max(50),
        }),
      )
      .min(1, 'Добавьте хотя бы одну позицию для симуляции.')
      .max(50),
  })
  .strict();

export const RfmThresholdsUpdateSchema = z
  .object({
    coolingDays: z.number().int().min(1).max(365),
    sleepingDays: z.number().int().min(2).max(730),
    lostDays: z.number().int().min(3).max(1825),
    vipMinLtv: z.number().int().min(0).max(10_000_000),
    loyalMinOrders: z.number().int().min(1).max(1000),
  })
  .strict()
  .refine(
    (d) => d.coolingDays < d.sleepingDays && d.sleepingDays < d.lostDays,
    'Пороги давности должны возрастать: coolingDays < sleepingDays < lostDays.',
  );

export const MarketingCampaignChannelSchema = z.enum([
  'telegram_bot',
  'telegram_mini_app',
  'sms_ru',
  'email_smtp',
  'web_push',
  'cabinet_inbox',
]);

export const CampaignPreviewSchema = z
  .object({
    targetSegment: RfmSegmentEnumSchema,
    channel: MarketingCampaignChannelSchema.default('telegram_bot'),
    burningBonusAmount: z.number().int().min(0).max(50_000).optional().default(0),
  })
  .strict();

export const CampaignLaunchSchema = z
  .object({
    name: z.string().trim().min(2, 'Укажите название кампании (от 2 символов).').max(140),
    targetSegment: RfmSegmentEnumSchema,
    channel: MarketingCampaignChannelSchema.default('telegram_bot'),
    fallbackChannel: MarketingCampaignChannelSchema.optional(),
    subject: z.string().trim().max(160).optional(),
    message: z.string().trim().min(5, 'Текст сообщения должен содержать не менее 5 символов.').max(2000),
    promoCode: z
      .string()
      .trim()
      .max(40)
      .transform((v) => (v ? v.toUpperCase() : undefined))
      .optional(),
    utmCampaign: z.string().trim().max(100).optional(),
    budgetRub: z.number().finite().min(0).max(10_000_000).optional().default(0),
    attributionWindowDays: z.number().int().min(1).max(90).optional().default(30),
    burningBonusAmount: z.number().int().min(0).max(50_000).optional().default(0),
    burningBonusDays: z.number().int().min(1).max(365).optional().default(7),
    strictProviderCheck: z.boolean().optional(),
    ignoreQuietHours: z.boolean().optional(),
    ignoreFrequencyCap: z.boolean().optional(),
  })
  .strict();

// ---------------- CHAPTER 13 (ARC-136..ARC-140): LOGISTICS, COURIERS & SLA ----------------

export const CourierVehicleTypeSchema = z.enum(['walk', 'bike', 'scooter', 'car']);
export const CourierStatusSchema = z.enum(['available', 'on_delivery', 'offline']);

export const CourierCreateSchema = z
  .object({
    branchId: z.string().trim().min(1, 'Укажите филиал курьера.').max(64),
    name: z.string().trim().min(2, 'Укажите имя курьера (от 2 символов).').max(120),
    phone: z.string().trim().min(5, 'Укажите контактный телефон курьера.').max(40),
    vehicleType: CourierVehicleTypeSchema.default('car'),
    status: CourierStatusSchema.default('available'),
    active: z.boolean().default(true),
    maxConcurrentOrders: z.number().int().min(1).max(20).default(3),
  })
  .strict();

export const CourierPatchSchema = z
  .object({
    branchId: z.string().trim().min(1).max(64).optional(),
    name: z.string().trim().min(2).max(120).optional(),
    phone: z.string().trim().min(5).max(40).optional(),
    vehicleType: CourierVehicleTypeSchema.optional(),
    status: CourierStatusSchema.optional(),
    active: z.boolean().optional(),
    maxConcurrentOrders: z.number().int().min(1).max(20).optional(),
  })
  .strict();

export const AssignCourierSchema = z
  .object({
    courierId: z.string().trim().min(1, 'Выберите курьера.').max(64),
    note: z.string().trim().max(300).optional().default(''),
  })
  .strict();

export const UnassignCourierSchema = z
  .object({
    reason: z.string().trim().max(300).optional().default(''),
  })
  .strict();

export const GeoRoutingSimulateSchema = z
  .object({
    address: z.string().trim().max(320).optional().default(''),
    lat: z.number().finite().min(-90).max(90).nullable().optional(),
    lon: z.number().finite().min(-180).max(180).nullable().optional(),
    subtotal: z.number().finite().min(0).max(5_000_000).optional().default(1500),
    isPreorder: z.boolean().optional().default(false),
  })
  .strict();

// ---------------- CHAPTER 14 (ARC-141..ARC-145): FINANCIAL BI & SNAPSHOTS ----------------

export const AnalyticsPeriodSchema = z.enum(['today', '7d', '30d', '90d', 'all', 'custom']);

export const AnalyticsRangeQuerySchema = z.object({
  branchId: z.string().trim().max(64).optional(),
  period: AnalyticsPeriodSchema.optional().default('all'),
  from: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата начала должна быть в формате ГГГГ-ММ-ДД.')
    .optional(),
  to: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата окончания должна быть в формате ГГГГ-ММ-ДД.')
    .optional(),
});

export const AnalyticsSnapshotRebuildSchema = z
  .object({
    daysBack: z.number().int().min(1).max(365).optional().default(30),
  })
  .strict();

// ---------------- CHAPTER 15 (ARC-146..ARC-150): CMS, MEDIA, REVISIONS & REVIEWS ----------------

export const ContentPageBlockSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    type: z.enum(['summary', 'paragraph', 'callout', 'steps', 'table', 'image', 'faq', 'cta']),
    title: z.string().trim().max(200).optional(),
    body: z.string().max(15_000),
    tone: z.enum(['info', 'tip', 'warning']).optional(),
    imageUrl: z.string().trim().max(500).optional(),
    ctaLabel: z.string().trim().max(120).optional(),
    ctaUrl: z.string().trim().max(500).optional(),
    faqItems: z
      .array(
        z.object({
          q: z.string().trim().max(300),
          a: z.string().trim().max(3000),
        }),
      )
      .max(30)
      .optional(),
  })
  .strict();

export const ContentPageSaveSchema = z
  .object({
    id: z.string().trim().min(1).max(64).optional(),
    title: z.string().trim().min(2, 'Заголовок страницы должен быть не короче 2 символов.').max(180),
    slug: z.string().trim().min(1, 'Укажите URL-слаг страницы.').max(80),
    status: z.enum(['published', 'draft']),
    placement: z.enum(['header', 'footer', 'hidden']),
    sortOrder: z.number().int().min(0).max(10_000).optional().default(100),
    seoTitle: z.string().trim().max(200).optional().default(''),
    seoDescription: z.string().trim().max(400).optional().default(''),
    blocks: z.array(ContentPageBlockSchema).max(60).default([]),
    note: z.string().trim().max(300).optional().default(''),
  })
  .strict();

export const MediaAssetPatchSchema = z
  .object({
    altText: z.string().trim().max(240).optional(),
    folder: z
      .string()
      .trim()
      .min(1)
      .max(48)
      .regex(/^[a-z0-9_-]+$/i, 'Папка может содержать только латинские буквы, цифры, дефис и подчёркивание.')
      .optional(),
  })
  .strict();

export const GuestReviewReplySchema = z
  .object({
    replyText: z.string().trim().max(1500),
    published: z.boolean().optional(),
  })
  .strict();

// ---------------- CHAPTER 16 (ARC-151..ARC-155): OUTGOING WEBHOOKS & POS SYNC ----------------

export const OutgoingWebhookEventTypeSchema = z.enum([
  'order.created',
  'order.status_changed',
  'order.paid',
  'order.cancelled',
  'review.created',
  'webhook.test',
]);

export const OutgoingWebhookCreateSchema = z
  .object({
    name: z.string().trim().min(2, 'Укажите название webhook-подписки.').max(120),
    url: z.string().trim().url('Укажите корректный URL (https://...).').max(500),
    events: z.array(OutgoingWebhookEventTypeSchema).min(1, 'Выберите минимум одно событие.').max(12),
    branchIds: z.array(z.string().trim().min(1).max(64)).max(50).optional().default([]),
    enabled: z.boolean().optional().default(true),
    timeoutMs: z.number().int().min(500).max(30_000).optional().default(5000),
    maxRetries: z.number().int().min(1).max(10).optional().default(3),
    signingSecret: z.string().trim().min(12).max(160).optional(),
  })
  .strict();

export const OutgoingWebhookPatchSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    url: z.string().trim().url('Укажите корректный URL (https://...).').max(500).optional(),
    events: z.array(OutgoingWebhookEventTypeSchema).min(1).max(12).optional(),
    branchIds: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
    enabled: z.boolean().optional(),
    timeoutMs: z.number().int().min(500).max(30_000).optional(),
    maxRetries: z.number().int().min(1).max(10).optional(),
    rotateSecret: z.boolean().optional(),
    signingSecret: z.string().trim().min(12).max(160).optional(),
  })
  .strict();

export const PosSyncConfigPutSchema = z
  .object({
    provider: z.enum(['none', 'iiko', 'frontpad']),
    enabled: z.boolean(),
    autoPushOnNewOrder: z.boolean().optional().default(true),
    autoPushOnPaid: z.boolean().optional().default(false),
    apiBaseUrl: z.string().trim().max(500).optional().default(''),
    organizationId: z.string().trim().max(120).optional().default(''),
    terminalGroupId: z.string().trim().max(120).optional().default(''),
    defaultPaymentCode: z.string().trim().max(64).optional().default(''),
    secretKey: z.string().trim().max(240).optional(),
    clearSecret: z.boolean().optional(),
  })
  .strict();

export const PosSkuMappingUpsertSchema = z
  .object({
    provider: z.enum(['iiko', 'frontpad']),
    productId: z.string().trim().min(1).max(64),
    externalSku: z.string().trim().min(1, 'Укажите внешний артикул (SKU / ID) в POS.').max(120),
    externalName: z.string().trim().max(180).optional().default(''),
    externalPrice: z.number().finite().min(0).max(5_000_000).nullable().optional(),
    syncEnabled: z.boolean().optional().default(true),
  })
  .strict();

// ---------------- CHAPTER 17 (ARC-067, 069, 070, 075, 078, 079, 080): CATALOG MERCHANDISING & I/O ----------------

export const CollectionRuleSchema = z
  .object({
    field: z.enum(['categoryId', 'price', 'badge', 'tag', 'inStock', 'hasDiscount']),
    operator: z.enum(['eq', 'neq', 'gte', 'lte', 'contains']),
    value: z.union([z.string().max(120), z.number().finite(), z.boolean()]),
  })
  .strict();

export const CollectionScheduleSchema = z
  .object({
    enabled: z.boolean().default(false),
    days: z.array(z.number().int().min(1).max(7)).max(7).default([1, 2, 3, 4, 5, 6, 7]),
    startTime: z.string().trim().regex(hhmmRegex, 'Время в формате HH:MM.').default('00:00'),
    endTime: z.string().trim().regex(hhmmRegex, 'Время в формате HH:MM.').default('23:59'),
  })
  .strict();

export const CatalogCollectionCreateSchema = z
  .object({
    name: z.string().trim().min(2, 'Укажите название подборки.').max(120),
    slug: z.string().trim().max(120).optional().default(''),
    description: z.string().trim().max(600).optional().default(''),
    mode: z.enum(['manual', 'auto', 'hybrid']).default('manual'),
    matchMode: z.enum(['all', 'any']).default('all'),
    rules: z.array(CollectionRuleSchema).max(20).optional().default([]),
    manualProductIds: z.array(z.string().trim().min(1).max(64)).max(500).optional().default([]),
    excludedProductIds: z.array(z.string().trim().min(1).max(64)).max(500).optional().default([]),
    pinnedProductIds: z.array(z.string().trim().min(1).max(64)).max(100).optional().default([]),
    branchIds: z.array(z.string().trim().min(1).max(64)).max(100).optional().default([]),
    schedule: CollectionScheduleSchema.optional().default({
      enabled: false,
      days: [1, 2, 3, 4, 5, 6, 7],
      startTime: '00:00',
      endTime: '23:59',
    }),
    sortOrder: z.number().int().min(0).max(10_000).optional().default(100),
    visible: z.boolean().optional().default(true),
  })
  .strict();

export const CatalogCollectionPatchSchema = CatalogCollectionCreateSchema.partial().strict();

export const CatalogCollectionPreviewSchema = z
  .object({
    collectionId: z.string().trim().max(64).optional(),
    mode: z.enum(['manual', 'auto', 'hybrid']).optional(),
    matchMode: z.enum(['all', 'any']).optional(),
    rules: z.array(CollectionRuleSchema).max(20).optional(),
    manualProductIds: z.array(z.string().trim().min(1).max(64)).max(500).optional(),
    excludedProductIds: z.array(z.string().trim().min(1).max(64)).max(500).optional(),
    pinnedProductIds: z.array(z.string().trim().min(1).max(64)).max(100).optional(),
    branchIds: z.array(z.string().trim().min(1).max(64)).max(100).optional(),
    schedule: CollectionScheduleSchema.optional(),
    branchId: z.string().trim().max(64).optional(),
  })
  .strict();

export const CatalogSortOptionSchema = z.enum([
  'manual',
  'popular',
  'price_asc',
  'price_desc',
  'name_asc',
  'newest',
]);

export const CatalogSortingConfigPutSchema = z
  .object({
    defaultSort: CatalogSortOptionSchema,
    allowedSorts: z.array(CatalogSortOptionSchema).min(1).max(6),
    categoryPinnedIds: z
      .record(z.string().max(64), z.array(z.string().max(64)).max(100))
      .optional(),
    branchSortOverrides: z
      .record(z.string().max(64), z.record(z.string().max(64), z.number().int().min(0).max(100_000)))
      .optional(),
  })
  .strict();

export const RecommendationRuleConfigSchema = z
  .object({
    enabled: z.boolean(),
    maxItems: z.number().int().min(1).max(16),
    useCoPurchase: z.boolean(),
    useSameCategory: z.boolean(),
    fallbackToPopular: z.boolean(),
    manualMap: z.record(z.string().max(64), z.array(z.string().max(64)).max(20)).default({}),
    globalProductIds: z.array(z.string().max(64)).max(30).default([]),
    globalCategoryIds: z.array(z.string().max(64)).max(30).default([]),
    minPrice: z.number().finite().min(0).max(1_000_000).nullable().default(null),
    maxPrice: z.number().finite().min(0).max(1_000_000).nullable().default(null),
  })
  .strict();

export const CatalogRecommendationsConfigPutSchema = z
  .object({
    similar: RecommendationRuleConfigSchema.optional(),
    related: RecommendationRuleConfigSchema.optional(),
    cart: RecommendationRuleConfigSchema.optional(),
  })
  .strict();

export const CategoryGovernedDeleteSchema = z
  .object({
    targetCategoryId: z.string().trim().max(64).optional(),
  })
  .strict();

export const BulkProductOperationSchema = z
  .object({
    productIds: z.array(z.string().trim().min(1).max(64)).min(1, 'Выберите хотя бы один товар.').max(500),
    operation: z.enum([
      'adjust_price_percent',
      'set_price',
      'set_category',
      'set_in_stock',
      'set_branch_stock',
      'add_badge',
      'remove_badge',
      'assign_modifier_group',
      'remove_modifier_group',
      'delete_products',
    ]),
    percent: z.number().finite().min(-90).max(500).optional(),
    roundStep: z.union([z.literal(1), z.literal(5), z.literal(10), z.literal(50)]).optional(),
    price: z.number().finite().min(1).max(1_000_000).optional(),
    categoryId: z.string().trim().max(64).optional(),
    inStock: z.boolean().optional(),
    branchId: z.string().trim().max(64).optional(),
    badge: z.enum(['hit', 'new', 'spicy', 'veg']).optional(),
    modifierGroupId: z.string().trim().max(64).optional(),
  })
  .strict();

export const CatalogImportRequestSchema = z
  .object({
    format: z.enum(['csv', 'xlsx', 'yml', 'json']),
    content: z.string().min(1, 'Передайте содержимое файла импорта.').max(10_000_000),
    isBase64: z.boolean().optional().default(false),
    conflictPolicy: z
      .enum(['upsert_by_external_id', 'update_only', 'create_only'])
      .optional()
      .default('upsert_by_external_id'),
    columnMapping: z.record(z.string().max(80), z.string().max(80)).optional(),
    selectedFields: z
      .array(
        z.enum([
          'name',
          'categoryId',
          'price',
          'oldPrice',
          'weightGrams',
          'kcal',
          'protein',
          'fat',
          'carbs',
          'shortDescription',
          'ingredients',
          'inStock',
          'badges',
          'tags',
          'image',
        ]),
      )
      .optional(),
  })
  .strict();

export const CatalogYmlFeedConfigPutSchema = z
  .object({
    enabled: z.boolean(),
    requireToken: z.boolean(),
    rotateToken: z.boolean().optional(),
    accessToken: z.string().trim().min(8).max(160).optional(),
    shopName: z.string().trim().min(1).max(120).optional(),
    companyName: z.string().trim().min(1).max(120).optional(),
    siteUrl: z.string().trim().max(300).optional(),
    includeOutOfStock: z.boolean().optional(),
  })
  .strict();

// ---------------- CHAPTER 18 (ARC-081, ARC-088): MODIFIER MANAGER & SIMULATOR ----------------

export const ModifierDependencyRuleSchema = z
  .object({
    groupId: z.string().trim().min(1).max(80),
    optionId: z.string().trim().min(1).max(80),
    mode: z.enum(['show_if_selected', 'hide_if_selected']).optional(),
  })
  .strict();

export const ModifierOptionBranchAvailabilitySchema = z
  .object({
    inStock: z.boolean(),
    stopUntil: z.string().max(64).nullable().optional(),
    availabilityMode: z.enum(['inherit', 'force_on', 'force_off']).optional(),
  })
  .strict();

export const ModifierOptionSchema = z
  .object({
    id: z.string().trim().min(1).max(80),
    name: z.string().trim().min(1, 'Укажите название опции.').max(120),
    priceMode: z.enum(['delta', 'override', 'free']),
    priceValue: z.number().finite().min(0).max(1_000_000),
    branchPrices: z.record(z.string().max(64), z.number().finite().min(0).max(1_000_000)).optional(),
    weightDeltaGrams: z.number().finite().min(-10_000).max(10_000).optional(),
    kcalDelta: z.number().finite().min(-10_000).max(10_000).optional(),
    proteinDelta: z.number().finite().min(-1000).max(1000).optional(),
    fatDelta: z.number().finite().min(-1000).max(1000).optional(),
    carbsDelta: z.number().finite().min(-1000).max(1000).optional(),
    nutritionMode: z.enum(['add', 'subtract', 'replace']).optional(),
    nutritionKnown: z.boolean().optional(),
    allergens: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
    isDefault: z.boolean().optional(),
    inStock: z.boolean(),
    stopUntil: z.string().max(64).nullable().optional(),
    availabilityMode: z.enum(['inherit', 'force_on', 'force_off']).optional(),
    branchAvailability: z.record(z.string().max(64), ModifierOptionBranchAvailabilitySchema).optional(),
    maxQty: z.number().int().min(1).max(50).optional(),
    mutuallyExclusiveWith: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
    dependsOn: ModifierDependencyRuleSchema.optional(),
    ingredientName: z.string().trim().max(120).optional(),
    replacementIngredient: z.string().trim().max(120).optional(),
    isSubstitution: z.boolean().optional(),
    isImmutable: z.boolean().optional(),
  })
  .strict();

export const ModifierGroupCreateSchema = z
  .object({
    id: z.string().trim().min(1).max(80).optional(),
    name: z.string().trim().min(2, 'Укажите название группы модификаторов.').max(120),
    description: z.string().trim().max(400).optional(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
    type: z.enum(['single_required', 'single_optional', 'multi', 'quantity', 'exclude']),
    minSelect: z.number().int().min(0).max(50).default(0),
    maxSelect: z.number().int().min(0).max(50).default(0),
    freeUnitsIncluded: z.number().int().min(0).max(50).optional().default(0),
    maxTotalSelections: z.number().int().min(0).max(100).optional(),
    isTemplate: z.boolean().optional(),
    templateCategory: z.enum(['sushi', 'pizza', 'burger', 'coffee', 'custom']).optional(),
    dependsOn: ModifierDependencyRuleSchema.optional(),
    options: z.array(ModifierOptionSchema).max(100).default([]),
  })
  .strict();

export const ModifierGroupPatchSchema = ModifierGroupCreateSchema.omit({ id: true }).partial().strict();

export const ModifierGroupDuplicateSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
  })
  .strict();

export const ModifierGroupReorderSchema = z
  .object({
    orderedIds: z.array(z.string().trim().min(1).max(80)).min(1).max(500),
  })
  .strict();

export const ModifierGroupDeleteSchema = z
  .object({
    forceDetach: z.boolean().optional().default(false),
  })
  .strict();

export const ModifierSimulateSchema = z
  .object({
    productId: z.string().trim().max(80).optional(),
    variantId: z.string().trim().max(80).optional(),
    branchId: z.string().trim().max(80).optional(),
    modifierGroupIds: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
    basePrice: z.number().finite().min(0).max(1_000_000).optional(),
    weightGrams: z.number().finite().min(0).max(50_000).optional(),
    kcal: z.number().finite().min(0).max(50_000).optional(),
    protein: z.number().finite().min(0).max(5_000).optional(),
    fat: z.number().finite().min(0).max(5_000).optional(),
    carbs: z.number().finite().min(0).max(5_000).optional(),
    selections: z
      .record(z.string().max(80), z.record(z.string().max(80), z.number().finite()))
      .optional()
      .default({}),
  })
  .strict();

export const ModifierDisplaySettingsPutSchema = z
  .object({
    defaultSlotLayout: z.enum(['chips', 'list', 'cards']),
    showPricesOnOptions: z.boolean(),
    showNutritionDeltas: z.boolean(),
    collapseOptionalGroups: z.boolean(),
    showExclusionBadges: z.boolean(),
    showFreeUnitsHint: z.boolean(),
  })
  .strict();

export const ModifierAiSuggestSchema = z
  .object({
    dishName: z.string().trim().min(2, 'Укажите название блюда или группы.').max(140),
    categoryName: z.string().trim().max(120).optional().default(''),
    ingredients: z.string().trim().max(600).optional().default(''),
    existingGroupNames: z.array(z.string().trim().max(120)).max(30).optional().default([]),
    mode: z.enum(['suggest_group', 'estimate_nutrition']).optional().default('suggest_group'),
  })
  .strict();

// Chapter 19 (ARC-091..099): Compatibility Matrix, Combos & AI Promotion Draft
export const PromotionCompatibilityMatrixPutSchema = z
  .object({
    groups: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(64),
            name: z.string().trim().min(1).max(120),
            description: z.string().trim().max(240).optional(),
            priority: z.number().int().min(1).max(999).default(50),
          })
          .strict(),
      )
      .min(1)
      .max(30),
    pairs: z
      .array(
        z
          .object({
            groupA: z.string().trim().min(1).max(64),
            groupB: z.string().trim().min(1).max(64),
            compatible: z.boolean(),
          })
          .strict(),
      )
      .max(500),
    maxTotalDiscountPercent: z.number().finite().min(0).max(100),
    maxTotalDiscountRub: z.number().finite().min(0).max(1_000_000).nullable(),
    allowStackWithBonuses: z.boolean(),
    allowStackWithDeliveryDiscount: z.boolean(),
    allowStackWithGifts: z.boolean(),
    defaultDiscountBase: PromotionDiscountBaseEnumSchema,
    autoSelectBestForGuest: z.boolean(),
  })
  .strict();

export const ComboSlotSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    label: z.string().trim().min(1).max(120),
    required: z.boolean().default(true),
    minQty: z.number().int().min(0).max(20).default(1),
    maxQty: z.number().int().min(1).max(20).default(1),
    allowedProductIds: z.array(z.string().trim().min(1).max(64)).max(200).default([]),
    allowedCategoryIds: z.array(z.string().trim().min(1).max(64)).max(100).default([]),
    defaultProductId: z.string().trim().max(64).optional(),
    variantSurchargePolicy: z.enum(['included', 'pass_through']).default('pass_through'),
    modifierSurchargePolicy: z.enum(['included', 'pass_through']).default('pass_through'),
  })
  .strict();

export const ComboSetCreateSchema = z
  .object({
    id: z.string().trim().min(2).max(64).optional(),
    name: z.string().trim().min(2, 'Укажите название комбо (от 2 символов).').max(140),
    slug: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(600).optional().default(''),
    status: PromotionStatusEnumSchema.optional().default('active'),
    mode: z.enum(['fixed', 'configurable']).default('fixed'),
    pricingMode: z.enum(['fixed_price', 'percent_off', 'fixed_discount']).default('fixed_price'),
    priceValue: z.number().finite().min(0).max(500_000),
    imageUrl: z.string().trim().max(500).optional().default(''),
    branchIds: z.array(z.string().trim().min(1).max(64)).max(100).optional().default([]),
    slots: z.array(ComboSlotSchema).min(1, 'Добавьте хотя бы один слот комбо.').max(15),
    autoBundleEnabled: z.boolean().optional().default(false),
    sortOrder: z.number().int().min(0).max(9999).optional().default(0),
  })
  .strict();

export const ComboSetPatchSchema = ComboSetCreateSchema.partial().strict();

export const ComboPartialRefundPreviewSchema = z
  .object({
    comboId: z.string().trim().min(1).max(64),
    items: z
      .array(
        z
          .object({
            lineId: z.string().trim().min(1).max(64),
            slotId: z.string().trim().max(64).optional(),
            productId: z.string().trim().min(1).max(64),
            unitPrice: z.number().finite().min(0).max(500_000).optional(),
            modifierSurcharge: z.number().finite().min(0).max(500_000).optional().default(0),
            quantity: z.number().int().min(1).max(20).default(1),
          })
          .strict(),
      )
      .min(1)
      .max(30),
    refundedLineIds: z.array(z.string().trim().min(1).max(64)).min(1).max(30),
  })
  .strict();

export const PromotionAiSuggestSchema = z
  .object({
    brief: z.string().trim().min(4, 'Опишите желаемую акцию (от 4 символов).').max(1200),
    branchNames: z.array(z.string().trim().max(120)).max(50).optional().default([]),
    categoryNames: z.array(z.string().trim().max(120)).max(50).optional().default([]),
    averageCheckRub: z.number().finite().min(0).max(500_000).optional(),
    maxMarginDiscountPercent: z.number().finite().min(1).max(80).optional().default(30),
  })
  .strict();

// ---------------- CHAPTER 20 (ARC-096, ARC-100..ARC-105): PROMO CODES, CHANNELS, AUTOMATIONS ----------------

export const PromoCodeKindSchema = z.enum(['public', 'private', 'personal', 'single_use', 'partner']);
export const PromoCodeStatusSchema = z.enum(['active', 'paused', 'exhausted', 'expired', 'archived']);

export const PromoCodeCreateSchema = z
  .object({
    promotionId: z.string().trim().min(1, 'Выберите акцию.').max(64),
    code: z.string().trim().min(3, 'Код должен содержать минимум 3 символа.').max(40),
    kind: PromoCodeKindSchema.default('public'),
    status: PromoCodeStatusSchema.optional().default('active'),
    maxUses: z.number().int().min(1).max(1_000_000).nullable().optional(),
    maxUsesPerCustomer: z.number().int().min(1).max(10_000).nullable().optional(),
    assignedCustomerId: z.string().trim().max(64).nullable().optional(),
    partnerName: z.string().trim().max(120).optional().default(''),
    utmSource: z.string().trim().max(80).optional().default(''),
    utmMedium: z.string().trim().max(80).optional().default(''),
    utmCampaign: z.string().trim().max(100).optional().default(''),
    expiresAt: z.string().trim().max(64).nullable().optional(),
  })
  .strict();

export const PromoCodeBatchGenerateSchema = z
  .object({
    promotionId: z.string().trim().min(1, 'Выберите акцию.').max(64),
    prefix: z.string().trim().max(12).optional().default(''),
    count: z.number().int().min(1).max(500),
    length: z.number().int().min(4).max(14).optional().default(6),
    kind: PromoCodeKindSchema.default('single_use'),
    maxUses: z.number().int().min(1).max(1_000_000).nullable().optional(),
    maxUsesPerCustomer: z.number().int().min(1).max(10_000).nullable().optional(),
    partnerName: z.string().trim().max(120).optional().default(''),
    utmSource: z.string().trim().max(80).optional().default(''),
    utmMedium: z.string().trim().max(80).optional().default(''),
    utmCampaign: z.string().trim().max(100).optional().default(''),
    expiresAt: z.string().trim().max(64).nullable().optional(),
  })
  .strict();

export const PromoCodePatchSchema = z
  .object({
    status: PromoCodeStatusSchema.optional(),
    maxUses: z.number().int().min(1).max(1_000_000).nullable().optional(),
    maxUsesPerCustomer: z.number().int().min(1).max(10_000).nullable().optional(),
    assignedCustomerId: z.string().trim().max(64).nullable().optional(),
    partnerName: z.string().trim().max(120).optional(),
    utmSource: z.string().trim().max(80).optional(),
    utmMedium: z.string().trim().max(80).optional(),
    utmCampaign: z.string().trim().max(100).optional(),
    expiresAt: z.string().trim().max(64).nullable().optional(),
  })
  .strict();

export const PromoCodeImportSchema = z
  .object({
    format: z.enum(['csv', 'xlsx']),
    contentBase64: z.string().min(4).max(10_000_000),
    defaultPromotionId: z.string().trim().min(1).max(64),
  })
  .strict();

export const PersonalOfferPolicyPutSchema = z
  .object({
    firstOrderEnabled: z.boolean(),
    firstOrderPromotionId: z.string().trim().max(64).optional(),
    firstOrderAllowedCountedStatuses: z
      .array(z.enum(['NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']))
      .min(1),
    firstOrderRequireVerifiedIdentity: z.boolean(),
    birthdayEnabled: z.boolean(),
    birthdayPromotionId: z.string().trim().max(64).optional(),
    birthdayDaysBefore: z.number().int().min(0).max(30),
    birthdayDaysAfter: z.number().int().min(0).max(30),
    birthdayRequireVerifiedIdentity: z.boolean(),
    birthdayLockDaysAfterClaim: z.number().int().min(30).max(365),
  })
  .strict();

export const CommunicationChannelSettingsPutSchema = z
  .object({
    quietHoursEnabled: z.boolean().optional(),
    quietHoursStart: z.string().trim().max(5).optional(),
    quietHoursEnd: z.string().trim().max(5).optional(),
    defaultTimezone: z.string().trim().max(64).optional(),
    maxMarketingPerCustomerPerDay: z.number().int().min(0).max(50).optional(),
    maxMarketingPerCustomerPerWeek: z.number().int().min(0).max(200).optional(),
    defaultFallbackChannel: z.union([MarketingCampaignChannelSchema, z.literal('')]).optional(),
    unsubscribeFooterText: z.string().trim().max(400).optional(),
    smtpEnabled: z.boolean().optional(),
    smtpHost: z.string().trim().max(200).optional(),
    smtpPort: z.number().int().min(1).max(65535).optional(),
    smtpSecure: z.boolean().optional(),
    smtpUser: z.string().trim().max(200).optional(),
    smtpPassword: z.string().max(300).optional(),
    smtpFrom: z.string().trim().max(200).optional(),
    webPushEnabled: z.boolean().optional(),
    vapidSubject: z.string().trim().max(200).optional(),
    vapidPublicKey: z.string().trim().max(300).optional(),
    vapidPrivateKey: z.string().max(300).optional(),
    cabinetInboxEnabled: z.boolean().optional(),
  })
  .strict();

export const WebPushSubscribeSchema = z
  .object({
    endpoint: z.string().trim().url('Некорректный URL подписки Web Push.').max(1000),
    keys: z
      .object({
        p256dh: z.string().trim().min(10).max(400),
        auth: z.string().trim().min(6).max(200),
      })
      .strict(),
    phone: z.string().trim().max(32).optional(),
  })
  .strict();

export const GuestMarketingConsentPatchSchema = z
  .object({
    marketingOptIn: z.boolean().optional(),
    marketingChannels: z.record(MarketingCampaignChannelSchema, z.boolean()).optional(),
    email: z.string().trim().max(160).optional(),
    timezone: z.string().trim().max(64).optional(),
  })
  .strict();

export const GuestBirthDatePatchSchema = z
  .object({
    birthday: z.string().trim().min(5).max(20),
  })
  .strict();

export const AutomationConditionRuleSchema = z
  .object({
    field: z.enum(['segment', 'orders_count', 'total_spent', 'bonus_balance', 'days_since_last_order']),
    operator: z.enum(['eq', 'neq', 'gte', 'lte', 'in']),
    value: z.union([z.string().max(80), z.number().finite(), z.array(z.string().max(80)).max(20)]),
  })
  .strict();

export const AutomationStepNodeSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    type: z.enum(['delay', 'send_message', 'grant_bonus', 'branch_condition']),
    label: z.string().trim().min(1).max(140),
    delayMinutes: z.number().int().min(0).max(43_200).optional(),
    channel: MarketingCampaignChannelSchema.optional(),
    fallbackChannel: MarketingCampaignChannelSchema.optional(),
    subject: z.string().trim().max(160).optional(),
    messageTemplate: z.string().trim().max(2000).optional(),
    promoCode: z.string().trim().max(40).optional(),
    bonusAmount: z.number().int().min(0).max(50_000).optional(),
    bonusDays: z.number().int().min(1).max(365).optional(),
    condition: AutomationConditionRuleSchema.optional(),
  })
  .strict();

export const MarketingAutomationCreateSchema = z
  .object({
    name: z.string().trim().min(2, 'Укажите название автоматизации.').max(140),
    description: z.string().trim().max(400).optional().default(''),
    status: z.enum(['draft', 'active', 'paused', 'archived']).optional().default('draft'),
    triggerEvent: z.enum([
      'order_completed',
      'abandoned_cart',
      'segment_changed',
      'birthday_upcoming',
      'bonus_expiring',
    ]),
    conditions: z.array(AutomationConditionRuleSchema).max(20).optional().default([]),
    steps: z.array(AutomationStepNodeSchema).min(1, 'Добавьте хотя бы один шаг в цепочку.').max(20),
    stopOnGoal: z.enum(['order_created', 'none']).optional().default('order_created'),
    priority: z.number().int().min(1).max(999).optional().default(50),
  })
  .strict();

export const MarketingAutomationPatchSchema = MarketingAutomationCreateSchema.partial().strict();

export const StorefrontOfferDismissSchema = z
  .object({
    offerKey: z.string().trim().min(2).max(120),
    guestKey: z.string().trim().max(120).optional(),
  })
  .strict();

// =========================================================================
// CHAPTER 21 (ARC-116..ARC-120): GUEST CABINET, ADDRESS BOOK, FAVORITES, CRM & REFERRALS
// =========================================================================

export const GuestProfilePatchSchema = z
  .object({
    name: z.string().trim().min(1, 'Укажите имя.').max(80).optional(),
    email: z
      .string()
      .trim()
      .max(120)
      .refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Укажите корректный email.')
      .optional(),
    timezone: z.string().trim().min(3).max(64).optional(),
  })
  .strict();

export const GuestAddressCreateSchema = z
  .object({
    label: z.string().trim().min(1).max(40).optional().default('Дом'),
    address: z.string().trim().min(4, 'Укажите полный адрес доставки.').max(220),
    apartment: z.string().trim().max(24).optional().default(''),
    entrance: z.string().trim().max(24).optional().default(''),
    floor: z.string().trim().max(24).optional().default(''),
    intercom: z.string().trim().max(32).optional().default(''),
    comment: z.string().trim().max(240).optional().default(''),
    isDefault: z.boolean().optional().default(false),
  })
  .strict();

export const GuestAddressPatchSchema = GuestAddressCreateSchema.partial().strict();

export const GuestFavoritesSyncSchema = z
  .object({
    productIds: z.array(z.string().trim().min(1).max(64)).max(200),
    mode: z.enum(['merge', 'replace']).optional().default('merge'),
  })
  .strict();

export const AdminCustomerCrmPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    email: z
      .string()
      .trim()
      .max(120)
      .refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Укажите корректный email.')
      .optional(),
    operatorNote: z.string().trim().max(1000).optional(),
    tags: z.array(z.string().trim().min(1).max(32)).max(20).optional(),
    blacklisted: z.boolean().optional(),
    blacklistReason: z.string().trim().max(300).optional(),
  })
  .strict();

export const ReferralProgramPolicyPatchSchema = z
  .object({
    enabled: z.boolean().optional(),
    referrerBonus: z.number().int().min(0).max(50_000).optional(),
    refereeBonus: z.number().int().min(0).max(50_000).optional(),
    minOrderTotal: z.number().int().min(0).max(200_000).optional(),
    maxRewardsPerReferrer: z.number().int().min(1).max(10_000).nullable().optional(),
    requireDeliveredOrder: z.boolean().optional(),
    grantRefereeImmediately: z.boolean().optional(),
    bonusExpirationDays: z.number().int().min(1).max(730).nullable().optional(),
    shareMessageTemplate: z.string().trim().min(5).max(400).optional(),
  })
  .strict();

export const GuestReferralApplySchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(4, 'Введите корректный реферальный код.')
      .max(32)
      .regex(/^[A-Za-z0-9_-]+$/, 'Код может содержать только латинские буквы, цифры, «-» и «_».'),
  })
  .strict();

// =========================================================================
// CHAPTER 22 (ARC-121..ARC-125): KDS STATIONS, STOCK LIMITS & CASH SHIFTS
// =========================================================================

export const KitchenStationCreateSchema = z
  .object({
    name: z.string().trim().min(2, 'Укажите название цеха (от 2 символов).').max(64),
    code: z
      .string()
      .trim()
      .min(2)
      .max(24)
      .regex(/^[A-Za-z0-9_-]+$/, 'Код цеха может содержать только латиницу, цифры, «-» и «_».')
      .optional(),
    branchId: z.string().trim().min(1).max(64).nullable().optional().default(null),
    categoryIds: z.array(z.string().trim().min(1).max(64)).max(50).optional().default([]),
    targetPrepMinutes: z.number().int().min(1).max(180).optional().default(12),
    displayOrder: z.number().int().min(0).max(999).optional().default(0),
    active: z.boolean().optional().default(true),
  })
  .strict();

export const KitchenStationPatchSchema = z
  .object({
    name: z.string().trim().min(2, 'Введите название цеха.').max(80).optional(),
    code: z.string().trim().min(1).max(24).optional(),
    branchId: z.string().trim().min(1).max(64).nullable().optional(),
    categoryIds: z.array(z.string().trim().min(1).max(64)).max(100).optional(),
    targetPrepMinutes: z.number().int().min(1).max(180).optional(),
    displayOrder: z.number().int().min(0).max(999).optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const KdsItemBumpSchema = z
  .object({
    status: z.enum(['queued', 'cooking', 'ready']),
    stationId: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export const BranchStockLimitPutSchema = z
  .object({
    branchId: z.string().trim().min(1, 'Выберите филиал.').max(64),
    productId: z.string().trim().min(1, 'Выберите блюдо.').max(64),
    remainingQty: z.number().int().min(0).max(10_000).nullable(),
    lowStockThreshold: z.number().int().min(0).max(500).optional().default(3),
    stopReason: z.string().trim().max(200).optional().default(''),
    autoRestoreMinutes: z.number().int().min(1).max(10_080).nullable().optional(),
    autoRestoreAtMs: z.number().int().positive().nullable().optional(),
    forceStop: z.boolean().optional(),
  })
  .strict();

export const CashShiftOpenSchema = z
  .object({
    branchId: z.string().trim().min(1, 'Укажите филиал.').max(64),
    openingFloat: z.number().finite().min(0, 'Разменный фонд не может быть отрицательным.').max(5_000_000),
    note: z.string().trim().max(300).optional().default(''),
  })
  .strict();

export const CashShiftMovementCreateSchema = z
  .object({
    type: z.enum(['pay_in', 'pay_out']),
    amount: z.number().finite().positive('Сумма должна быть больше 0.').max(5_000_000),
    reason: z.string().trim().min(2, 'Укажите основание операции.').max(240),
  })
  .strict();

export const CashShiftCloseSchema = z
  .object({
    actualCash: z.number().finite().min(0, 'Фактическая наличность не может быть отрицательной.').max(10_000_000),
    note: z.string().trim().max(400).optional().default(''),
  })
  .strict();

// =========================================================================
// Chapter 23 (ARC-170..ARC-174): Dine-In QR Tables & Quality / NPS Desk
// =========================================================================

export const BranchTableCreateSchema = z
  .object({
    branchId: z.string().trim().min(1, 'Выберите филиал.').max(64),
    tableNumber: z.string().trim().min(1, 'Укажите номер стола.').max(24),
    zoneName: z.string().trim().min(1).max(64).optional().default('Основной зал'),
    seats: z.number().int().min(1).max(60).optional().default(4),
    active: z.boolean().optional().default(true),
    notes: z.string().trim().max(240).optional().default(''),
  })
  .strict();

export const BranchTablePatchSchema = z
  .object({
    tableNumber: z.string().trim().min(1).max(24).optional(),
    zoneName: z.string().trim().min(1).max(64).optional(),
    seats: z.number().int().min(1).max(60).optional(),
    active: z.boolean().optional(),
    notes: z.string().trim().max(240).optional(),
    regenerateQr: z.boolean().optional(),
  })
  .strict();

export const PublicTableCallCreateSchema = z
  .object({
    callType: z.enum(['waiter', 'bill', 'cutlery', 'assistance']),
    note: z.string().trim().max(200).optional().default(''),
  })
  .strict();

export const TableCallStatusPatchSchema = z
  .object({
    status: z.enum(['acknowledged', 'resolved']),
  })
  .strict();

export const QualityIncidentCreateSchema = z
  .object({
    branchId: z.string().trim().min(1, 'Выберите филиал.').max(64),
    orderId: z.string().trim().min(1).max(64).nullable().optional(),
    orderNumber: z.string().trim().max(40).optional().default(''),
    customerId: z.string().trim().min(1).max(64).nullable().optional(),
    customerName: z.string().trim().max(120).optional().default(''),
    customerPhone: z.string().trim().max(40).optional().default(''),
    rating: z.number().int().min(1).max(5).nullable().optional(),
    category: z
      .enum(['missing_item', 'cold_food', 'late_delivery', 'wrong_item', 'packaging', 'service', 'other'])
      .optional()
      .default('other'),
    severity: z.enum(['low', 'medium', 'high', 'critical']).optional().default('medium'),
    summary: z.string().trim().min(4, 'Опишите суть обращения (минимум 4 символа).').max(1000),
  })
  .strict();

export const QualityIncidentPatchSchema = z
  .object({
    status: z.enum(['open', 'in_progress', 'resolved', 'dismissed']).optional(),
    severity: z.enum(['low', 'medium', 'high', 'critical']).optional(),
    category: z
      .enum(['missing_item', 'cold_food', 'late_delivery', 'wrong_item', 'packaging', 'service', 'other'])
      .optional(),
    resolutionNote: z.string().trim().max(1000).optional(),
  })
  .strict();

export const QualityIncidentCompensateSchema = z
  .object({
    type: z.enum(['bonus', 'promo_code']),
    bonusAmount: z.number().int().min(10).max(50_000).optional(),
    promoDiscountPercent: z.number().int().min(5).max(50).optional().default(15),
    message: z.string().trim().max(500).optional().default(''),
    resolveIncident: z.boolean().optional().default(true),
  })
  .strict();

// Chapter 25 (ARC-180..ARC-184): Table Reservations & Hostess Floor Timeline
export const TableReservationStatusEnumSchema = z.enum([
  'pending',
  'confirmed',
  'seated',
  'completed',
  'cancelled',
  'no_show',
]);

export const PublicReservationCreateSchema = z
  .object({
    branchId: z.string().trim().min(1, 'Выберите филиал.').max(64),
    guestName: z.string().trim().min(2, 'Укажите ваше имя (от 2 символов).').max(120),
    guestPhone: z.string().trim().min(7, 'Укажите корректный номер телефона.').max(40),
    partySize: z.number().int().min(1, 'Минимум 1 гость.').max(40, 'Для банкета более 40 гостей свяжитесь с менеджером.'),
    reservationDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата должна быть в формате ГГГГ-ММ-ДД.'),
    startTime: z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Время должно быть в формате ЧЧ:ММ.'),
    durationMinutes: z.number().int().min(30).max(360).optional().default(120),
    zonePreference: z.string().trim().max(80).optional().default(''),
    comment: z.string().trim().max(400).optional().default(''),
  })
  .strict();

export const PublicReservationCancelSchema = z
  .object({
    phoneLast4: z.string().trim().regex(/^\d{4}$/, 'Укажите последние 4 цифры телефона.'),
  })
  .strict();

export const AdminReservationCreateSchema = PublicReservationCreateSchema.extend({
  tableId: z.string().trim().min(1).max(64).nullable().optional(),
  status: TableReservationStatusEnumSchema.optional().default('confirmed'),
  source: z.enum(['storefront', 'admin', 'phone']).optional().default('phone'),
  staffNote: z.string().trim().max(400).optional().default(''),
}).strict();

export const AdminReservationPatchSchema = z
  .object({
    status: TableReservationStatusEnumSchema.optional(),
    tableId: z.string().trim().min(1).max(64).nullable().optional(),
    partySize: z.number().int().min(1).max(40).optional(),
    reservationDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    startTime: z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
    durationMinutes: z.number().int().min(30).max(360).optional(),
    comment: z.string().trim().max(400).optional(),
    staffNote: z.string().trim().max(400).optional(),
  })
  .strict();



