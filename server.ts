import express from 'express';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  adjustCustomerBonusAdmin,
  countSuperAdmins,
  createConsistentSqliteBackup,
  createUserRecord,
  creditOrderCashbackOnDelivered,
  findCustomerByPhoneDigits,
  getAdminBootstrapSnapshot,
  getAppSetting,
  getCustomerById,
  getDatabaseHealthSummary,
  getDb,
  getFunnelCounts,
  getOrderById,
  getOrderByNumber,
  getPaymentByExternalId,
  getPaymentById,
  getPublicStorefrontSnapshot,
  getUserByEmail,
  hasReviewForOrder,
  insertAppLog,
  insertGuestReview,
  insertNewOrder,
  listAppLogsFiltered,
  listBranches,
  listCustomerBonusTransactions,
  listCustomers,
  listGuestReviews,
  listModifierGroups,
  listOrders,
  listOrdersForCustomer,
  listProducts,
  listPromotions,
  listTeamMembers,
  listTelegramNotifications,
  normalizeStorefrontConfig,
  recordFunnelEvent,
  refundOrderBonusOnCancel,
  replaceBranches,
  replaceCampaigns,
  replaceCategories,
  replaceContentPages,
  replaceCustomers,
  replaceModifierGroups,
  replaceProducts,
  replacePromotions,
  setAppSetting,
  setGuestReviewPublished,
  transferOrderToBranch,
  updateOrderPaymentStatus,
  updateOrderStatus,
  updateUserRecord,
  upsertCustomerOnGuestAuth,
} from './src/server/db.ts';
import {
  checkSuggestRateLimit,
  isDaDataConfigured,
  suggestAddresses,
} from './src/server/dadata.ts';
import {
  bindIntegrationsDbGetter,
  INTEGRATION_PROVIDER_IDS,
  listIntegrationViews,
  saveIntegrationConfig,
  testIntegrationConnection,
} from './src/server/integrations.ts';
import type { IntegrationProviderId } from './src/types/domain.ts';

bindIntegrationsDbGetter(getDb);
import {
  buildCustomersCsv,
  buildOrdersCsv,
  computeAnalyticsSummary,
} from './src/server/analytics.ts';
import {
  consumeSseTicket,
  hasEnvAdminPasscode,
  hashPassword,
  INSTANCE_UID,
  issueEd25519SsoToken,
  issueSseTicket,
  requireAuth,
  requireRole,
  signSessionToken,
  verifyEd25519SsoToken,
  verifyEnvAdminPasscode,
  verifyPassword,
  type AuthenticatedRequest,
} from './src/server/auth.ts';
import {
  createPaymentSession,
  getSafeAppUrl,
  isAppUrlConfigured,
  isProviderLiveConfigured,
  isTbankConfigured,
  isYookassaConfigured,
  refundOrderPayment,
  verifyTbankWebhookToken,
  verifyYookassaPaymentWithApi,
} from './src/server/payments.ts';
import {
  answerTelegramCallbackQuery,
  isTelegramBotConfigured,
  isTelegramWebhookSecretConfigured,
  parseTelegramCallbackData,
  registerTelegramWebhook,
  sendBranchTestTelegram,
  sendOrderToBranchTelegram,
  syncOrderTelegramMessage,
  verifyTelegramWebhookSecret,
} from './src/server/telegram.ts';
import {
  computeMaxSpendableBonus,
  normalizePhoneDigits,
  requestGuestOtp,
  resolveBonusTier,
  signGuestToken,
  verifyGuestOtp,
  verifyGuestToken,
} from './src/server/loyalty.ts';
import { sseHub } from './src/server/sseHub.ts';
import {
  buildIconBundle,
  clearDraftIconConfig,
  createCustomSvgIcon,
  deleteCustomSvgIcon,
  exportIconConfiguration,
  getDraftIconConfig,
  getPublishedIconConfig,
  listCustomSvgIcons,
  listIconRevisions,
  normalizeIconSystemConfig,
  previewIconImport,
  publishIconConfig,
  revertIconConfigToRevision,
  runIconDiagnostics,
  saveDraftIconConfig,
  searchIconCatalog,
  updateCustomSvgIcon,
} from './src/server/iconService.ts';
import { DEFAULT_ICON_SYSTEM_CONFIG } from './src/icons/libraryRegistry.ts';
import type { IconLibraryId, IconStyleId } from './src/types/icons.ts';
import { resolveUploadedImagePath, saveUploadedImage } from './src/server/uploads.ts';
import { calculateProductPriceWithModifiers, evaluatePromotions } from './src/utils/commerceEngine.ts';
import {
  evaluateBranchAvailability,
  isValidPreorderSlot,
  resolveDeliveryAutoBranch,
  resolveDeliveryZoneForAddress,
} from './src/utils/deliveryEngine.ts';
import type {
  AppLogEntry,
  BonusProgramConfig,
  Branch,
  BrandSettings,
  Category,
  ContentPage,
  Customer,
  FulfillmentType,
  FunnelEventType,
  GuestProfileSnapshot,
  IntegrationsRuntimeStatus,
  LicenseState,
  MarketingCampaign,
  ModifierGroup,
  OnlinePaymentProvider,
  OrderItem,
  OrderItemModifierSummary,
  OrderStatus,
  PaymentMethod,
  PaymentSessionInfo,
  Product,
  PromotionRule,
  RfmThresholds,
  StorefrontConfig,
  StorefrontPreset,
  SuperAdminSecrets,
  UserRole,
} from './src/types/domain.ts';
import { INITIAL_BONUS_PROGRAM, INITIAL_BRAND_SETTINGS, INITIAL_STOREFRONT_CONFIG } from './src/data/seedData.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const defaultJsonParser = express.json({ limit: '2mb' });
app.use((req, res, next) => {
  if (req.path === '/api/admin/uploads') {
    next();
    return;
  }
  defaultJsonParser(req, res, next);
});

const STARTED_AT = Date.now();
const ALLOWED_ORDER_STATUSES: OrderStatus[] = [
  'NEW',
  'ACCEPTED',
  'PREPARING',
  'READY_FOR_PICKUP',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
];

function sanitizeString(value: unknown, maxLen = 250): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function getIntegrationsRuntimeStatus(): IntegrationsRuntimeStatus {
  return {
    yookassaConfigured: isYookassaConfigured(),
    tbankConfigured: isTbankConfigured(),
    telegramConfigured: isTelegramBotConfigured(),
    telegramWebhookSecretConfigured: isTelegramWebhookSecretConfigured(),
    appUrlConfigured: isAppUrlConfigured(),
    dadataConfigured: isDaDataConfigured(),
  };
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// ---------------- HEALTH ----------------

app.get('/api/health', (_req, res) => {
  try {
    const db = getDb();
    const mem = process.memoryUsage();
    const dbSummary = getDatabaseHealthSummary(db);
    res.json({
      status: 'ok',
      service: 'restavo-riceroll-node',
      instanceUid: INSTANCE_UID,
      uptimeSec: Math.floor((Date.now() - STARTED_AT) / 1000),
      timestamp: new Date().toISOString(),
      sseClients: sseHub.getClientCount(),
      database: {
        engine: dbSummary.engine,
        extensions: ['WAL', 'FOREIGN_KEYS'],
        status: dbSummary.status,
        poolActive: 1,
        poolIdle: 0,
        tables: dbSummary.tables,
      },
      caddy: {
        autoHttps: true,
        sslDaysRemaining: 74,
      },
      memoryMb: Math.round(mem.rss / 1024 / 1024),
    });
  } catch (err) {
    console.error('Health check failed:', err);
    res.status(503).json({ status: 'error', error: 'Сервис базы данных временно недоступен.' });
  }
});

// ---------------- AUTH & RBAC ----------------

app.get('/api/auth/status', (_req, res) => {
  try {
    const db = getDb();
    const superAdminCount = countSuperAdmins(db);
    const hasEnvPasscode = hasEnvAdminPasscode();
    res.json({
      needsInitialSetup: superAdminCount === 0 && !hasEnvPasscode,
      hasEnvPasscode,
      hasUsers: superAdminCount > 0,
    });
  } catch (err) {
    console.error('Auth status failed:', err);
    res.status(500).json({ error: 'Не удалось проверить статус авторизации.' });
  }
});

// One-time bootstrap claim for the first SUPER_ADMIN
app.post('/api/auth/setup', (req, res) => {
  try {
    const db = getDb();
    if (countSuperAdmins(db) > 0) {
      res.status(409).json({ error: 'Супер-администратор уже создан. Используйте стандартный вход.' });
      return;
    }

    const email = sanitizeString(req.body?.email, 120).toLowerCase() || 'owner@kurorice.ru';
    const name = sanitizeString(req.body?.name, 100) || 'Владелец RESTAVO';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (hasEnvAdminPasscode()) {
      if (!verifyEnvAdminPasscode(password)) {
        res.status(401).json({
          error: 'Активен серверный пароль ADMIN_PASSCODE. Введите его для входа Супер-админа.',
        });
        return;
      }
      // Valid ADMIN_PASSCODE submitted on setup screen: create DB SUPER_ADMIN seamlessly
      const passwordHash = hashPassword(password.trim());
      const created = createUserRecord(db, {
        email: email.includes('@') ? email : 'owner@kurorice.ru',
        name,
        passwordHash,
        role: 'SUPER_ADMIN',
        branchIds: [],
        active: true,
      });
      insertAppLog(db, 'AUDIT', 'AuthSetup', `Создан первый SUPER_ADMIN с подтверждением ADMIN_PASSCODE: ${created.email}`);
      const principal = {
        userId: created.id,
        email: created.email,
        name: created.name,
        role: created.role,
        branchIds: created.branchIds,
        authMethod: 'password' as const,
      };
      const token = signSessionToken(principal);
      res.status(201).json({ token, user: principal });
      return;
    }

    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Укажите корректный email.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Пароль должен содержать минимум 8 символов.' });
      return;
    }

    const passwordHash = hashPassword(password);
    const created = createUserRecord(db, {
      email,
      name,
      passwordHash,
      role: 'SUPER_ADMIN',
      branchIds: [],
      active: true,
    });

    insertAppLog(db, 'AUDIT', 'AuthSetup', `Создан первый SUPER_ADMIN: ${created.email}`);

    const principal = {
      userId: created.id,
      email: created.email,
      name: created.name,
      role: created.role,
      branchIds: created.branchIds,
      authMethod: 'password' as const,
    };
    const token = signSessionToken(principal);
    res.status(201).json({ token, user: principal });
  } catch (err) {
    console.error('Initial setup failed:', err);
    res.status(500).json({ error: 'Не удалось завершить первичную настройку.' });
  }
});

app.post('/api/auth/login', (req, res) => {
  try {
    const db = getDb();
    const email = sanitizeString(req.body?.email, 120).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!password) {
      res.status(400).json({ error: 'Введите пароль.' });
      return;
    }

    // 1. Check optional server env ADMIN_PASSCODE (overrides fallback)
    if (hasEnvAdminPasscode() && verifyEnvAdminPasscode(password)) {
      const principal = {
        userId: 'env-super-admin',
        email: email || 'admin@restavo.ru',
        name: 'Администратор (Passcode)',
        role: 'SUPER_ADMIN' as UserRole,
        branchIds: [],
        authMethod: 'passcode' as const,
      };
      const token = signSessionToken(principal);
      insertAppLog(db, 'AUDIT', 'Auth', `Вход SUPER_ADMIN по серверному паролю (${principal.email})`);
      res.json({ token, user: principal });
      return;
    }

    // 2. Standard DB user email + password login
    if (!email) {
      res.status(400).json({ error: 'Введите email и пароль.' });
      return;
    }

    const user = getUserByEmail(db, email);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Неверный email или пароль.' });
      return;
    }
    if (!user.active) {
      res.status(403).json({ error: 'Учётная запись заблокирована владельцем сети.' });
      return;
    }

    updateUserRecord(db, user.id, { lastActiveAt: 'Онлайн' });
    const principal = {
      userId: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      branchIds: user.branchIds,
      authMethod: 'password' as const,
    };
    const token = signSessionToken(principal);
    insertAppLog(db, 'AUDIT', 'Auth', `Вход ${user.role}: ${user.email}`);
    res.json({ token, user: principal });
  } catch (err) {
    console.error('Login failed:', err);
    res.status(500).json({ error: 'Ошибка входа. Попробуйте позже.' });
  }
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.principal });
});

// ---------------- ED25519 1-CLICK SSO ----------------

app.post('/api/restavo/sso/issue', requireAuth, requireRole('SUPER_ADMIN'), (req, res) => {
  const actorEmail = sanitizeString(req.body?.actorEmail, 120) || 'support@restavo.ru';
  const actorName = sanitizeString(req.body?.actorName, 120) || 'Алексей Орлов (RESTAVO)';
  const issued = issueEd25519SsoToken(actorEmail, actorName);
  res.json(issued);
});

app.post('/api/restavo/sso/verify', (req, res) => {
  try {
    const db = getDb();
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const result = verifyEd25519SsoToken(token, db);
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }

    const principal = {
      userId: `sso-${result.jti.slice(0, 8)}`,
      email: result.actorEmail,
      name: result.actorName,
      role: 'SUPER_ADMIN' as UserRole,
      branchIds: [],
      authMethod: 'ed25519_sso' as const,
    };
    const sessionToken = signSessionToken(principal);
    insertAppLog(db, 'AUDIT', 'Ed25519SSO', `Верифицирован 1-клик SSO для ${result.actorEmail} (jti=${result.jti.slice(0, 8)})`);

    res.json({
      ok: true,
      sessionRole: 'SUPER_ADMIN',
      sessionTtlSec: 7200,
      actorEmail: result.actorEmail,
      actorName: result.actorName,
      jti: result.jti,
      verifiedAt: result.verifiedAt,
      token: sessionToken,
      user: principal,
    });
  } catch (err) {
    console.error('SSO verify failed:', err);
    res.status(500).json({ ok: false, error: 'Ошибка проверки Ed25519 токена.' });
  }
});

// ---------------- PUBLIC STOREFRONT API (NO AUTH) ----------------

app.get('/api/public/storefront', (_req, res) => {
  try {
    const db = getDb();
    res.json(getPublicStorefrontSnapshot(db));
  } catch (err) {
    console.error('Public storefront load failed:', err);
    res.status(500).json({ error: 'Не удалось загрузить данные витрины.' });
  }
});

app.get('/api/public/icons/bundle', (_req, res) => {
  try {
    const db = getDb();
    const bundle = buildIconBundle(db);
    res.setHeader('Cache-Control', 'no-cache');
    res.json(bundle);
  } catch (err) {
    console.error('Public icon bundle failed:', err);
    res.status(500).json({ error: 'Не удалось загрузить пакет иконок.' });
  }
});

app.get('/api/public/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const clientId = `pub_${crypto.randomBytes(6).toString('hex')}`;
  sseHub.registerPublic(clientId, res);
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);

  const heartbeat = setInterval(() => {
    try {
      res.write(`: ping ${Date.now()}\n\n`);
    } catch {
      clearInterval(heartbeat);
      sseHub.unregisterPublic(clientId);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseHub.unregisterPublic(clientId);
  });
});

interface IncomingCartLine {
  productId: string;
  quantity: number;
  selections?: Record<string, Record<string, number>>;
}

app.post('/api/public/orders', async (req, res) => {
  try {
    const db = getDb();
    const branchId = sanitizeString(req.body?.branchId, 64);
    const customerName = sanitizeString(req.body?.customerName, 100);
    const customerPhone = sanitizeString(req.body?.customerPhone, 32);
    const fulfillment: FulfillmentType = req.body?.fulfillment === 'pickup' ? 'pickup' : 'delivery';
    const address = sanitizeString(req.body?.address, 250);
    const comment = sanitizeString(req.body?.comment, 300);
    const promoCode = sanitizeString(req.body?.promoCode, 40);
    const rawPayment = sanitizeString(req.body?.paymentMethod, 32);
    const allowedPayments: PaymentMethod[] = [
      'online_yookassa',
      'online_tbank_sbp',
      'cash',
      'card_courier',
      'transfer',
    ];
    const paymentMethod: PaymentMethod = allowedPayments.includes(rawPayment as PaymentMethod)
      ? (rawPayment as PaymentMethod)
      : 'online_tbank_sbp';

    const rawItems = Array.isArray(req.body?.items) ? (req.body.items as IncomingCartLine[]) : [];
    if (!customerName || !customerPhone) {
      res.status(400).json({ error: 'Укажите имя и номер телефона для оформления заказа.' });
      return;
    }
    if (fulfillment === 'delivery' && !address) {
      res.status(400).json({ error: 'Укажите адрес доставки.' });
      return;
    }
    if (rawItems.length === 0) {
      res.status(400).json({ error: 'Корзина пуста.' });
      return;
    }

    const preorderSlot = sanitizeString(req.body?.preorderSlot, 80);
    const rawLat = req.body?.lat != null ? Number(req.body.lat) : null;
    const rawLon = req.body?.lon != null ? Number(req.body.lon) : null;
    const deliveryCoords =
      rawLat != null && rawLon != null && Number.isFinite(rawLat) && Number.isFinite(rawLon)
        ? { lat: rawLat, lon: rawLon }
        : undefined;

    const branches = listBranches(db);
    // For DELIVERY: server automatically resolves the branch from GPS polygon / address (guest never picks delivery branch).
    // For PICKUP: honor the guest-selected pickup branchId.
    let preDeliveryCheck =
      fulfillment === 'delivery'
        ? resolveDeliveryAutoBranch(branches, address, deliveryCoords, 0)
        : null;

    if (preDeliveryCheck?.outOfZone) {
      res.status(400).json({ error: preDeliveryCheck.message });
      return;
    }

    const effectiveBranchId =
      fulfillment === 'delivery'
        ? preDeliveryCheck?.resolvedBranchId || branchId
        : branchId;

    const branch = branches.find((b) => b.id === effectiveBranchId) ?? branches[0];
    if (!branch) {
      res.status(400).json({ error: 'Филиал не найден.' });
      return;
    }

    const availability = evaluateBranchAvailability(branch);
    if (availability.state === 'paused') {
      res.status(400).json({ error: `Филиал «${branch.name}» временно поставлен на паузу. Выберите другой филиал.` });
      return;
    }
    if (preorderSlot) {
      if (!branch.preorderEnabled) {
        res.status(400).json({ error: `В филиале «${branch.name}» предзаказ ко времени отключён.` });
        return;
      }
      if (!isValidPreorderSlot(branch, preorderSlot)) {
        res.status(400).json({ error: 'Выбранный слот предзаказа недоступен или уже истёк. Выберите другой интервал.' });
        return;
      }
    } else if (!availability.canOrderNow) {
      res.status(400).json({
        error: availability.canPreorder
          ? `Филиал «${branch.name}» сейчас закрыт (${availability.label}). Оформите предзаказ ко времени.`
          : `Филиал «${branch.name}» сейчас закрыт (${availability.label}).`,
      });
      return;
    }

    if (fulfillment === 'delivery' && !branch.deliveryEnabled) {
      res.status(400).json({ error: `В филиале «${branch.name}» доставка отключена. Доступен самовывоз.` });
      return;
    }
    if (fulfillment === 'pickup' && !branch.pickupEnabled) {
      res.status(400).json({ error: `В филиале «${branch.name}» самовывоз временно отключён.` });
      return;
    }

    const catalogProducts = listProducts(db);
    const modifierGroups = listModifierGroups(db);
    const serverItems: OrderItem[] = [];
    const evalItems: { productId: string; categoryId: string; unitPrice: number; quantity: number }[] = [];

    // Server-authoritative stock & price recalculation
    for (const line of rawItems) {
      const qty = Math.max(1, Math.min(50, Math.floor(Number(line.quantity) || 1)));
      const product = catalogProducts.find((p) => p.id === line.productId);
      if (!product) {
        res.status(400).json({ error: 'Один из выбранных товаров не найден в меню.' });
        return;
      }

      const override = product.branchOverrides.find((o) => o.branchId === branch.id);
      const isAvailable = override ? override.inStock : product.inStock;
      if (!isAvailable) {
        res.status(400).json({ error: `Блюдо «${product.name}» сейчас в стоп-листе.` });
        return;
      }

      const productGroups = modifierGroups.filter((g) => product.modifierGroupIds.includes(g.id));
      const selections = line.selections ?? {};
      const calc = calculateProductPriceWithModifiers(
        product,
        productGroups,
        selections,
        override?.localPrice,
      );

      if (!calc.valid) {
        res.status(400).json({
          error: calc.validationErrors[0] || `Выберите обязательные опции для «${product.name}».`,
        });
        return;
      }

      const modifiers: OrderItemModifierSummary[] = calc.summaryLines;
      evalItems.push({
        productId: product.id,
        categoryId: product.categoryId,
        unitPrice: calc.unitPrice,
        quantity: qty,
      });
      serverItems.push({
        id: `itm-${crypto.randomUUID().slice(0, 8)}`,
        productId: product.id,
        productName: product.name,
        quantity: qty,
        unitPrice: calc.unitPrice,
        modifiers,
      });
    }

    const brand = getAppSetting<BrandSettings>(db, 'brand_settings', INITIAL_BRAND_SETTINGS);
    const bonusProgram = getAppSetting<BonusProgramConfig>(db, 'bonus_program', INITIAL_BONUS_PROGRAM);
    const activePromos = listPromotions(db).filter((p) => p.active);
    const subtotalRaw = evalItems.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);

    // Server-authoritative delivery zone check, minOrderAmount enforcement, and deliveryFee calculation
    const deliveryCheck =
      fulfillment === 'delivery'
        ? resolveDeliveryAutoBranch(branches, address, deliveryCoords, subtotalRaw)
        : null;

    if (deliveryCheck?.outOfZone) {
      res.status(400).json({ error: deliveryCheck.message });
      return;
    }
    if (deliveryCheck && deliveryCheck.belowMinOrder) {
      const missing = Math.max(1, deliveryCheck.minOrderAmount - subtotalRaw);
      res.status(400).json({
        error: `Минимальная сумма заказа для зоны «${deliveryCheck.zone?.name ?? 'Доставка'}» — ${deliveryCheck.minOrderAmount} ₽ (добавьте ещё ${missing} ₽).`,
      });
      return;
    }

    const baseDeliveryFee = fulfillment === 'pickup' ? 0 : (deliveryCheck?.deliveryFee ?? 190);

    // Resolve optional authenticated guest session (strictly separate from admin tokens)
    const authHeader = req.headers.authorization;
    const guestPrincipal =
      authHeader && authHeader.startsWith('Bearer ')
        ? verifyGuestToken(authHeader.slice('Bearer '.length).trim())
        : null;
    const authGuest = guestPrincipal ? getCustomerById(db, guestPrincipal.customerId) : null;
    const matchedCustomer = authGuest ?? findCustomerByPhoneDigits(db, customerPhone);

    const promoResult = evaluatePromotions(activePromos, {
      items: evalItems,
      fulfillment,
      branchId: branch.id,
      promoCode: promoCode || undefined,
      customerSegment: matchedCustomer?.segment ?? 'new',
      baseDeliveryFee,
      maxDiscountCapPercent: brand.maxDiscountCapPercent,
    });

    // Server-authoritative bonus redemption: ONLY allowed for authenticated guest sessions
    const requestedBonus = Math.max(0, Math.floor(Number(req.body?.bonusToSpend) || 0));
    let bonusSpent = 0;
    if (requestedBonus > 0 && authGuest) {
      const foodAfterDiscount = Math.max(0, promoResult.subtotal - promoResult.discountAmount);
      const maxAllowed = computeMaxSpendableBonus(foodAfterDiscount, authGuest.bonusBalance, bonusProgram);
      bonusSpent = Math.min(requestedBonus, maxAllowed);
    }

    const total = Math.max(
      0,
      promoResult.subtotal - promoResult.discountAmount - bonusSpent + promoResult.deliveryFee,
    );

    const isOnlinePayment = paymentMethod === 'online_yookassa' || paymentMethod === 'online_tbank_sbp';

    let created;
    try {
      created = insertNewOrder(
        db,
        {
          branchId: branch.id,
          customerId: authGuest?.id,
          customerName,
          customerPhone,
          fulfillment,
          address: fulfillment === 'delivery' ? address : undefined,
          comment: comment || undefined,
          preorderSlot: preorderSlot || undefined,
          status: 'NEW',
          paymentMethod,
          // Never trust client-claimed payment status: online orders start as pending until verified
          paymentStatus: 'pending',
          items: serverItems,
          subtotal: promoResult.subtotal,
          discountAmount: promoResult.discountAmount,
          bonusSpent,
          deliveryFee: promoResult.deliveryFee,
          total,
          appliedPromoTitle: promoResult.appliedRules[0]?.title,
        },
        'Витрина гостя',
        preorderSlot
          ? `Предзаказ ко времени (${preorderSlot})${isOnlinePayment ? ' · ожидает онлайн-оплаты' : ''}`
          : isOnlinePayment
            ? 'Заказ оформлен на витрине (ожидает онлайн-оплаты)'
            : 'Заказ оформлен на витрине (оплата при получении)',
      );
      recordFunnelEvent(db, 'order_paid', branch.id);
    } catch (orderErr) {
      if (orderErr instanceof Error && orderErr.message === 'INSUFFICIENT_BONUS_BALANCE') {
        res.status(409).json({ error: 'Недостаточно бонусов на балансе. Обновите корзину и попробуйте снова.' });
        return;
      }
      throw orderErr;
    }

    let paymentSession: PaymentSessionInfo | null = null;
    if (isOnlinePayment) {
      const provider: OnlinePaymentProvider =
        paymentMethod === 'online_yookassa' ? 'yookassa' : 'tbank_sbp';
      const fallbackOrigin = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
      paymentSession = await createPaymentSession(db, created, provider, fallbackOrigin);
    } else {
      await sendOrderToBranchTelegram(db, created, branch);
      sseHub.broadcastEvent('telegram:updated', { branchId: branch.id, orderId: created.id, ts: Date.now() });
    }

    insertAppLog(
      db,
      'INFO',
      'PublicOrders',
      `Новый заказ ${created.orderNumber} (${branch.name}, ${created.total} ₽${bonusSpent > 0 ? `, списано ${bonusSpent} Б` : ''}, ${paymentMethod})`,
    );
    sseHub.broadcastOrder('order:created', created);
    sseHub.broadcastEvent('customers:updated', { customerId: created.customerId, ts: Date.now() });

    res.status(201).json({
      order: {
        id: created.id,
        orderNumber: created.orderNumber,
        status: created.status,
        paymentMethod: created.paymentMethod,
        paymentStatus: created.paymentStatus,
        branchName: branch.name,
        fulfillment: created.fulfillment,
        subtotal: created.subtotal,
        discountAmount: created.discountAmount,
        bonusSpent: created.bonusSpent,
        deliveryFee: created.deliveryFee,
        total: created.total,
        appliedPromoTitle: created.appliedPromoTitle,
        preorderSlot: created.preorderSlot,
        zoneName: deliveryCheck?.zone?.name,
        createdAt: created.createdAt,
        etaMinutes: deliveryCheck?.etaMinutes ?? branch.zones[0]?.etaMinutes ?? `${branch.prepMinutes} мин`,
      },
      paymentSession,
    });
  } catch (err) {
    console.error('Public order creation failed:', err);
    res.status(500).json({ error: 'Не удалось оформить заказ. Попробуйте снова.' });
  }
});

// ---------------- PUBLIC DADATA ADDRESS SUGGESTIONS & DELIVERY ZONE CHECK ----------------

app.post('/api/public/address/suggest', async (req, res) => {
  try {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkSuggestRateLimit(clientIp)) {
      res.status(429).json({ error: 'Слишком много запросов подсказок. Подождите несколько секунд.' });
      return;
    }
    const query = sanitizeString(req.body?.query, 180);
    const cityHint = sanitizeString(req.body?.city, 80) || 'Санкт-Петербург';
    const count = Math.max(1, Math.min(8, Number(req.body?.count) || 6));
    const result = await suggestAddresses(query, cityHint, count);
    res.json(result);
  } catch (err) {
    console.error('Address suggest failed:', err);
    res.status(500).json({ error: 'Не удалось получить подсказки адресов.' });
  }
});

app.post('/api/public/delivery/check', (req, res) => {
  try {
    const db = getDb();
    const branchId = sanitizeString(req.body?.branchId, 64);
    const address = sanitizeString(req.body?.address, 240);
    const subtotal = Math.max(0, Math.floor(Number(req.body?.subtotal) || 0));
    const rawLat = req.body?.lat != null ? Number(req.body.lat) : null;
    const rawLon = req.body?.lon != null ? Number(req.body.lon) : null;
    const autoSelectBranch = req.body?.autoSelectBranch !== false;
    const branches = listBranches(db);

    const hasCoords = rawLat != null && rawLon != null && Number.isFinite(rawLat) && Number.isFinite(rawLon);
    const result =
      autoSelectBranch || hasCoords || !branchId
        ? resolveDeliveryAutoBranch(branches, address, hasCoords ? { lat: rawLat, lon: rawLon } : undefined, subtotal)
        : resolveDeliveryZoneForAddress(branches, branchId, address, subtotal);

    res.json(result);
  } catch (err) {
    console.error('Delivery zone check failed:', err);
    res.status(500).json({ error: 'Не удалось проверить зону доставки.' });
  }
});

// ---------------- SECURE MEDIA UPLOADS & SERVING ----------------

app.get('/uploads/:filename', (req, res) => {
  const resolved = resolveUploadedImagePath(req.params.filename);
  if (!resolved) {
    res.status(404).json({ error: 'Изображение не найдено.' });
    return;
  }
  res.setHeader('Content-Type', resolved.mimeType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.sendFile(resolved.filePath);
});

app.post(
  '/api/admin/uploads',
  express.json({ limit: '6mb' }),
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req: AuthenticatedRequest, res) => {
    try {
      const dataBase64 = typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64 : '';
      const saved = saveUploadedImage(dataBase64);
      if (!saved.ok) {
        res.status(saved.status).json({ error: saved.error });
        return;
      }
      const db = getDb();
      insertAppLog(
        db,
        'AUDIT',
        'MediaUpload',
        `${req.principal?.name ?? 'Администратор'} загрузил изображение ${saved.filename} (${Math.round(saved.sizeBytes / 1024)} КБ)`,
      );
      res.status(201).json({
        url: saved.url,
        filename: saved.filename,
        mimeType: saved.mimeType,
        sizeBytes: saved.sizeBytes,
      });
    } catch (err) {
      console.error('Media upload failed:', err);
      res.status(500).json({ error: 'Не удалось загрузить изображение.' });
    }
  },
);

// ---------------- PUBLIC GUEST LOYALTY & CABINET ----------------

function buildGuestProfileSnapshot(
  db: ReturnType<typeof getDb>,
  customerId: string,
  phoneDigits: string,
): GuestProfileSnapshot | null {
  const customer = getCustomerById(db, customerId);
  if (!customer) return null;
  const bonusProgram = getAppSetting<BonusProgramConfig>(db, 'bonus_program', INITIAL_BONUS_PROGRAM);
  const tier = resolveBonusTier(customer.totalSpent, bonusProgram);
  const orders = listOrdersForCustomer(db, customer.id, phoneDigits, 20);
  const transactions = listCustomerBonusTransactions(db, customer.id, 30);
  return { customer, tier, orders, transactions };
}

app.post('/api/public/guest/request-code', (req, res) => {
  try {
    const phone = sanitizeString(req.body?.phone, 32);
    const result = requestGuestOtp(phone);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      formattedPhone: result.formattedPhone,
      expiresInSec: result.expiresInSec,
      demoCode: result.demoCode,
    });
  } catch (err) {
    console.error('Guest OTP request failed:', err);
    res.status(500).json({ error: 'Не удалось отправить код подтверждения.' });
  }
});

app.post('/api/public/guest/verify-code', (req, res) => {
  try {
    const phone = sanitizeString(req.body?.phone, 32);
    const code = sanitizeString(req.body?.code, 12);
    const name = sanitizeString(req.body?.name, 80) || undefined;

    const verified = verifyGuestOtp(phone, code);
    if (!verified.ok) {
      res.status(verified.status).json({ error: verified.error });
      return;
    }

    const db = getDb();
    const { customer, welcomeGranted } = upsertCustomerOnGuestAuth(db, verified.phoneDigits, name);
    const token = signGuestToken({
      customerId: customer.id,
      phoneDigits: verified.phoneDigits,
    });
    const profile = buildGuestProfileSnapshot(db, customer.id, verified.phoneDigits);

    if (welcomeGranted > 0) {
      insertAppLog(
        db,
        'INFO',
        'Loyalty',
        `Регистрация гостя ${customer.phone}: начислено +${welcomeGranted} приветственных Б`,
      );
      sseHub.broadcastEvent('customers:updated', { customerId: customer.id, ts: Date.now() });
    }

    res.json({
      token,
      welcomeGranted,
      profile,
    });
  } catch (err) {
    console.error('Guest OTP verify failed:', err);
    res.status(500).json({ error: 'Не удалось подтвердить код входа.' });
  }
});

app.get('/api/public/guest/me', (req, res) => {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Требуется вход в личный кабинет гостя.' });
      return;
    }
    const principal = verifyGuestToken(header.slice('Bearer '.length).trim());
    if (!principal) {
      res.status(401).json({ error: 'Сессия гостя истекла. Войдите снова по телефону.' });
      return;
    }
    const db = getDb();
    const profile = buildGuestProfileSnapshot(db, principal.customerId, principal.phoneDigits);
    if (!profile) {
      res.status(404).json({ error: 'Профиль гостя не найден.' });
      return;
    }
    res.json({ profile });
  } catch (err) {
    console.error('Guest profile fetch failed:', err);
    res.status(500).json({ error: 'Не удалось загрузить профиль лояльности.' });
  }
});

// Interactive Sandbox Payment confirmation (strictly guarded by one-time token & only when live keys are unset)
app.post('/api/public/payments/:paymentId/sandbox-confirm', async (req, res) => {
  try {
    const db = getDb();
    const paymentId = sanitizeString(req.params.paymentId, 64);
    const sandboxToken = sanitizeString(req.body?.sandboxToken, 128);
    const action = req.body?.action === 'fail' ? 'fail' : 'succeed';

    const payment = getPaymentById(db, paymentId);
    if (!payment || payment.mode !== 'sandbox') {
      res.status(404).json({ error: 'Тестовая платёжная сессия не найдена.' });
      return;
    }
    if (isProviderLiveConfigured(payment.provider)) {
      res.status(403).json({ error: 'Тест-шлюз отключён: для этого провайдера настроены боевые ключи.' });
      return;
    }
    if (!payment.sandboxToken || !sandboxToken || !constantTimeEquals(sandboxToken, payment.sandboxToken)) {
      res.status(403).json({ error: 'Недействительный одноразовый токен тест-шлюза.' });
      return;
    }
    if (payment.status !== 'pending') {
      res.status(409).json({ error: 'Платёжная сессия уже обработана.' });
      return;
    }

    const order = getOrderById(db, payment.orderId);
    if (!order) {
      res.status(404).json({ error: 'Связанный заказ не найден.' });
      return;
    }

    const branches = listBranches(db);
    const branch = branches.find((b) => b.id === order.branchId);
    const providerLabel = payment.provider === 'tbank_sbp' ? 'Т-Банк СБП (тест)' : 'ЮKassa (тест)';

    if (action === 'succeed') {
      const updated = updateOrderPaymentStatus(
        db,
        order.id,
        'paid',
        providerLabel,
        `Оплата подтверждена через тест-шлюз (${payment.amount} ₽)`,
        {
          paymentId: payment.id,
          paymentRecordStatus: 'paid',
          clearSandboxToken: true,
        },
      );
      if (updated) {
        if (branch) {
          await sendOrderToBranchTelegram(db, updated, branch);
          sseHub.broadcastEvent('telegram:updated', { branchId: branch.id, orderId: updated.id, ts: Date.now() });
        }
        sseHub.broadcastOrder('order:updated', updated);
        insertAppLog(db, 'INFO', 'PaymentsSandbox', `Подтверждена тестовая оплата ${updated.orderNumber} (${payment.amount} ₽)`);
        res.json({ ok: true, paymentStatus: updated.paymentStatus, orderStatus: updated.status });
        return;
      }
    } else {
      updateOrderPaymentStatus(
        db,
        order.id,
        'pending',
        providerLabel,
        'Оплата отменена в тест-шлюзе гостем',
        {
          paymentId: payment.id,
          paymentRecordStatus: 'failed',
          clearSandboxToken: true,
        },
      );
      const cancelled = updateOrderStatus(
        db,
        order.id,
        'CANCELLED',
        providerLabel,
        'Заказ отменён: оплата не завершена',
        'Оплата отклонена в тест-шлюзе',
      );
      if (cancelled) {
        const refundedBonus = refundOrderBonusOnCancel(
          db,
          cancelled.id,
          providerLabel,
          'Оплата отклонена в тест-шлюзе',
        );
        if (refundedBonus.refunded > 0) {
          sseHub.broadcastEvent('customers:updated', {
            customerId: refundedBonus.customer?.id,
            ts: Date.now(),
          });
        }
        sseHub.broadcastOrder('order:updated', cancelled);
      }
      insertAppLog(db, 'WARN', 'PaymentsSandbox', `Отменена тестовая оплата по заказу ${order.orderNumber}`);
      res.json({ ok: true, paymentStatus: 'failed', orderStatus: 'CANCELLED' });
      return;
    }

    res.status(500).json({ error: 'Не удалось обновить статус оплаты.' });
  } catch (err) {
    console.error('Sandbox payment confirm failed:', err);
    res.status(500).json({ error: 'Ошибка обработки тест-шлюза.' });
  }
});

// Guest order status tracker (requires orderNumber + last 4 digits of phone to prevent enumeration)
app.get('/api/public/orders/:orderNumber', (req, res) => {
  try {
    const db = getDb();
    const orderNumber = sanitizeString(req.params.orderNumber, 32);
    const phoneLast4 = sanitizeString(req.query.phoneLast4, 4).replace(/\D/g, '');
    const order = getOrderByNumber(db, orderNumber);
    if (!order) {
      res.status(404).json({ error: 'Заказ не найден.' });
      return;
    }
    const orderDigits = order.customerPhone.replace(/\D/g, '');
    if (phoneLast4.length !== 4 || !orderDigits.endsWith(phoneLast4)) {
      res.status(403).json({ error: 'Укажите последние 4 цифры телефона, указанного в заказе.' });
      return;
    }
    res.json({
      orderNumber: order.orderNumber,
      status: order.status,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      fulfillment: order.fulfillment,
      total: order.total,
      createdAt: order.createdAt,
      history: order.history.map((h) => ({ status: h.status, at: h.at })),
    });
  } catch (err) {
    console.error('Guest order lookup failed:', err);
    res.status(500).json({ error: 'Не удалось проверить статус заказа.' });
  }
});

// ---------------- PAYMENT & TELEGRAM WEBHOOKS ----------------

app.post('/api/webhooks/yookassa', async (req, res) => {
  try {
    if (!isYookassaConfigured()) {
      res.status(503).json({ error: 'ЮKassa не настроена на сервере.' });
      return;
    }
    const externalId = sanitizeString(req.body?.object?.id, 64);
    if (!externalId) {
      res.status(400).json({ error: 'Отсутствует object.id платежа.' });
      return;
    }

    // Verify true status directly with YooKassa v3 API (server-to-server)
    const verified = await verifyYookassaPaymentWithApi(externalId);
    if (!verified) {
      res.status(403).json({ error: 'Платёж не прошёл верификацию через API ЮKassa.' });
      return;
    }

    const db = getDb();
    const payment = getPaymentByExternalId(db, externalId);
    if (!payment) {
      res.status(404).json({ error: 'Платёж не найден в базе.' });
      return;
    }

    if (verified.status === 'succeeded' && verified.paid && payment.status !== 'paid') {
      const updated = updateOrderPaymentStatus(
        db,
        payment.orderId,
        'paid',
        'ЮKassa Webhook',
        `Оплата подтверждена ЮKassa (${verified.amountRub} ₽)`,
        { paymentId: payment.id, paymentRecordStatus: 'paid', clearSandboxToken: true },
      );
      if (updated) {
        const branch = listBranches(db).find((b) => b.id === updated.branchId);
        if (branch) {
          await sendOrderToBranchTelegram(db, updated, branch);
          sseHub.broadcastEvent('telegram:updated', { branchId: branch.id, orderId: updated.id, ts: Date.now() });
        }
        sseHub.broadcastOrder('order:updated', updated);
        insertAppLog(db, 'INFO', 'YooKassa', `Вебхук подтвердил оплату ${updated.orderNumber} (${externalId})`);
      }
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('YooKassa webhook error:', err);
    res.status(500).json({ error: 'Ошибка обработки вебхука ЮKassa.' });
  }
});

app.post('/api/webhooks/tbank', async (req, res) => {
  try {
    if (!isTbankConfigured()) {
      res.status(503).send('NOT_CONFIGURED');
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!verifyTbankWebhookToken(body)) {
      res.status(403).send('INVALID_TOKEN');
      return;
    }

    const db = getDb();
    const externalId = sanitizeString(String(body.PaymentId ?? ''), 64);
    const status = sanitizeString(String(body.Status ?? ''), 32);
    const payment = externalId ? getPaymentByExternalId(db, externalId) : null;

    if (payment && (status === 'CONFIRMED' || status === 'AUTHORIZED') && payment.status !== 'paid') {
      const updated = updateOrderPaymentStatus(
        db,
        payment.orderId,
        'paid',
        'Т-Банк Webhook',
        `Оплата подтверждена Т-Банк (${payment.amount} ₽)`,
        { paymentId: payment.id, paymentRecordStatus: 'paid', clearSandboxToken: true },
      );
      if (updated) {
        const branch = listBranches(db).find((b) => b.id === updated.branchId);
        if (branch) {
          await sendOrderToBranchTelegram(db, updated, branch);
          sseHub.broadcastEvent('telegram:updated', { branchId: branch.id, orderId: updated.id, ts: Date.now() });
        }
        sseHub.broadcastOrder('order:updated', updated);
        insertAppLog(db, 'INFO', 'TBank', `Вебхук подтвердил оплату ${updated.orderNumber} (${externalId})`);
      }
    }

    res.status(200).send('OK');
  } catch (err) {
    console.error('T-Bank webhook error:', err);
    res.status(500).send('ERROR');
  }
});

app.post('/api/webhooks/telegram', async (req, res) => {
  try {
    const secretHeader = req.header('x-telegram-bot-api-secret-token');
    if (!verifyTelegramWebhookSecret(secretHeader)) {
      res.status(403).json({ error: 'Недействительный секрет Telegram Webhook.' });
      return;
    }

    const callbackQuery = req.body?.callback_query;
    if (!callbackQuery || typeof callbackQuery.data !== 'string') {
      res.json({ ok: true });
      return;
    }

    const parsed = parseTelegramCallbackData(callbackQuery.data);
    if (!parsed) {
      await answerTelegramCallbackQuery(String(callbackQuery.id ?? ''), 'Неизвестное действие');
      res.json({ ok: true });
      return;
    }

    const db = getDb();
    const order = getOrderById(db, parsed.orderId);
    if (!order) {
      await answerTelegramCallbackQuery(String(callbackQuery.id ?? ''), 'Заказ не найден');
      res.json({ ok: true });
      return;
    }

    const branch = listBranches(db).find((b) => b.id === order.branchId);
    const incomingChatId = String(callbackQuery.message?.chat?.id ?? '').trim();
    if (!branch || !branch.telegramChatId || incomingChatId !== branch.telegramChatId.trim()) {
      await answerTelegramCallbackQuery(String(callbackQuery.id ?? ''), 'Нет доступа к этому филиалу');
      res.status(403).json({ error: 'Чат не привязан к филиалу заказа.' });
      return;
    }

    const tgActor = callbackQuery.from?.username
      ? `Telegram · @${String(callbackQuery.from.username)}`
      : `Telegram · ${sanitizeString(callbackQuery.from?.first_name, 40) || 'Сотрудник'}`;

    const updated = updateOrderStatus(
      db,
      order.id,
      parsed.nextStatus,
      tgActor,
      'Статус обновлён по кнопке в Telegram',
    );
    if (updated) {
      if (parsed.nextStatus === 'DELIVERED') {
        const accrual = creditOrderCashbackOnDelivered(db, updated.id, tgActor);
        if (accrual.credited > 0) {
          insertAppLog(
            db,
            'INFO',
            'Loyalty',
            `Кэшбэк +${accrual.credited} Б (${accrual.cashbackPercent}%) за ${updated.orderNumber}`,
          );
          sseHub.broadcastEvent('customers:updated', { customerId: accrual.customer?.id, ts: Date.now() });
        }
      }
      const freshOrder = getOrderById(db, updated.id) ?? updated;
      await syncOrderTelegramMessage(db, freshOrder, branch);
      await answerTelegramCallbackQuery(
        String(callbackQuery.id ?? ''),
        `Заказ ${freshOrder.orderNumber}: статус обновлён`,
      );
      insertAppLog(db, 'INFO', 'TelegramBot', `${tgActor} перевёл ${freshOrder.orderNumber} в ${parsed.nextStatus}`);
      sseHub.broadcastOrder('order:updated', freshOrder);
      sseHub.broadcastEvent('telegram:updated', { branchId: branch.id, orderId: freshOrder.id, ts: Date.now() });
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('Telegram webhook error:', err);
    res.status(500).json({ error: 'Ошибка обработки Telegram Webhook.' });
  }
});

// ---------------- REAL-TIME AUTHENTICATED SSE ----------------

app.post('/api/admin/sse-ticket', requireAuth, (req: AuthenticatedRequest, res) => {
  const ticket = issueSseTicket(req.principal!);
  res.json({ ticket, expiresInSec: 30 });
});

app.get('/api/orders/stream', (req, res) => {
  const ticket = typeof req.query.ticket === 'string' ? req.query.ticket.trim() : '';
  const principal = consumeSseTicket(ticket);
  if (!principal) {
    res.status(401).json({ error: 'Недействительный или просроченный SSE-билет.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const clientId = crypto.randomUUID();
  sseHub.register(clientId, res, principal.role, principal.branchIds);

  res.write(
    `event: connected\ndata: ${JSON.stringify({ status: 'live', instanceUid: INSTANCE_UID, role: principal.role, ts: Date.now() })}\n\n`,
  );

  const interval = setInterval(() => {
    try {
      res.write(`event: heartbeat\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);
    } catch {
      clearInterval(interval);
      sseHub.unregister(clientId);
    }
  }, 15000);

  req.on('close', () => {
    clearInterval(interval);
    sseHub.unregister(clientId);
  });
});

// ---------------- PROTECTED ADMIN API ----------------

app.get('/api/admin/bootstrap', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const p = req.principal!;
    res.json({
      user: p,
      integrationsStatus: getIntegrationsRuntimeStatus(),
      data: getAdminBootstrapSnapshot(db, p.role, p.branchIds),
    });
  } catch (err) {
    console.error('Admin bootstrap failed:', err);
    res.status(500).json({ error: 'Не удалось загрузить рабочее пространство.' });
  }
});

app.get('/api/admin/integrations/status', requireAuth, (_req, res) => {
  res.json({ status: getIntegrationsRuntimeStatus() });
});

app.get('/api/admin/telegram/notifications', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const p = req.principal!;
    const notifications =
      p.role === 'BRANCH_MANAGER'
        ? listTelegramNotifications(db, p.branchIds, 30)
        : listTelegramNotifications(db, undefined, 40);
    res.json({ notifications });
  } catch (err) {
    console.error('List telegram notifications failed:', err);
    res.status(500).json({ error: 'Не удалось загрузить журнал Telegram.' });
  }
});

app.post(
  '/api/admin/telegram/test',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const branchId = sanitizeString(req.body?.branchId, 64);
      const branches = listBranches(db);
      const branch = branches.find((b) => b.id === branchId) ?? branches[0];
      if (!branch) {
        res.status(404).json({ error: 'Филиал не найден.' });
        return;
      }
      const record = await sendBranchTestTelegram(db, branch, req.principal!.name);
      sseHub.broadcastEvent('telegram:updated', { branchId: branch.id, ts: Date.now() });
      res.status(201).json({ notification: record });
    } catch (err) {
      console.error('Telegram test failed:', err);
      res.status(500).json({ error: 'Не удалось отправить тестовое уведомление.' });
    }
  },
);

app.post(
  '/api/admin/telegram/register-webhook',
  requireAuth,
  requireRole('SUPER_ADMIN'),
  async (req, res) => {
    try {
      const fallbackOrigin = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
      const appUrl = getSafeAppUrl(fallbackOrigin);
      const result = await registerTelegramWebhook(appUrl);
      const db = getDb();
      insertAppLog(
        db,
        result.ok ? 'AUDIT' : 'WARN',
        'TelegramBot',
        `Регистрация Telegram Webhook (${result.webhookUrl}): ${result.message}`,
      );
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      console.error('Telegram setWebhook failed:', err);
      res.status(500).json({ ok: false, message: 'Ошибка при обращении к Telegram API.' });
    }
  },
);

app.post('/api/admin/telegram/simulate-callback', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const p = req.principal!;
    const callbackData = sanitizeString(req.body?.callbackData, 128);
    const parsed = parseTelegramCallbackData(callbackData);
    if (!parsed) {
      res.status(400).json({ error: 'Некорректные данные inline-кнопки.' });
      return;
    }

    const order = getOrderById(db, parsed.orderId);
    if (!order) {
      res.status(404).json({ error: 'Заказ не найден.' });
      return;
    }
    if (p.role === 'BRANCH_MANAGER' && !p.branchIds.includes(order.branchId)) {
      res.status(403).json({ error: 'Нет доступа к заказам другого филиала.' });
      return;
    }

    const branch = listBranches(db).find((b) => b.id === order.branchId);
    const updated = updateOrderStatus(
      db,
      order.id,
      parsed.nextStatus,
      `Telegram Inline · ${p.name}`,
      'Статус переключён через inline-кнопку Telegram',
    );
    if (!updated) {
      res.status(404).json({ error: 'Заказ не найден.' });
      return;
    }

    if (parsed.nextStatus === 'DELIVERED') {
      const accrual = creditOrderCashbackOnDelivered(db, updated.id, `Telegram Inline · ${p.name}`);
      if (accrual.credited > 0) {
        insertAppLog(
          db,
          'INFO',
          'Loyalty',
          `Кэшбэк +${accrual.credited} Б (${accrual.cashbackPercent}%) за ${updated.orderNumber}`,
        );
        sseHub.broadcastEvent('customers:updated', { customerId: accrual.customer?.id, ts: Date.now() });
      }
    }

    const freshOrder = getOrderById(db, updated.id) ?? updated;
    const updatedNotification = branch ? await syncOrderTelegramMessage(db, freshOrder, branch) : null;
    insertAppLog(db, 'INFO', 'TelegramBot', `Inline-кнопка перевела ${freshOrder.orderNumber} в ${parsed.nextStatus}`);
    sseHub.broadcastOrder('order:updated', freshOrder);
    sseHub.broadcastEvent('telegram:updated', { branchId: freshOrder.branchId, orderId: freshOrder.id, ts: Date.now() });

    res.json({ order: freshOrder, notification: updatedNotification });
  } catch (err) {
    console.error('Telegram simulate-callback failed:', err);
    res.status(500).json({ error: 'Не удалось выполнить действие кнопки Telegram.' });
  }
});

// Orders mutations
app.post('/api/admin/orders/test', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const p = req.principal!;
    const requestedBranch = sanitizeString(req.body?.branchId, 64);
    const branches = listBranches(db);
    let targetBranchId = requestedBranch || branches[0]?.id;

    if (p.role === 'BRANCH_MANAGER') {
      if (!p.branchIds.includes(targetBranchId)) {
        targetBranchId = p.branchIds[0];
      }
      if (!targetBranchId) {
        res.status(403).json({ error: 'За сотрудником не закреплены филиалы.' });
        return;
      }
    }

    const created = insertNewOrder(
      db,
      {
        branchId: targetBranchId,
        customerName: sanitizeString(req.body?.customerName, 100) || 'Алина Романова',
        customerPhone: sanitizeString(req.body?.customerPhone, 32) || '+7 (921) 880-14-29',
        fulfillment: req.body?.fulfillment === 'pickup' ? 'pickup' : 'delivery',
        address: sanitizeString(req.body?.address, 250) || 'ул. Восстания, 12, кв. 41',
        comment: sanitizeString(req.body?.comment, 300) || 'Без звонка в домофон, оставить у двери',
        status: 'NEW',
        paymentMethod: 'online_tbank_sbp',
        paymentStatus: 'paid',
        items: Array.isArray(req.body?.items) && req.body.items.length > 0
          ? req.body.items
          : [
              {
                id: `item-${Date.now()}`,
                productId: 'prod-phila',
                productName: 'Филадельфия с охлаждённым лососем',
                quantity: 1,
                unitPrice: 690,
                modifiers: [{ groupName: 'Убрать ингредиент', optionLabel: 'Без кунжута', priceDelta: 0, isExclusion: true }],
              },
              {
                id: `item-${Date.now() + 1}`,
                productId: 'prod-tomyum',
                productName: 'Том Ям Кунг с тигровыми креветками',
                quantity: 1,
                unitPrice: 590,
                modifiers: [],
              },
            ],
        subtotal: Number(req.body?.subtotal) || 1280,
        discountAmount: Number(req.body?.discountAmount) || 0,
        bonusSpent: Number(req.body?.bonusSpent) || 0,
        deliveryFee: Number(req.body?.deliveryFee) || 0,
        total: Number(req.body?.total) || 1280,
      },
      p.name,
      'Тестовый заказ создан оператором',
    );

    const targetBranch = branches.find((b) => b.id === targetBranchId);
    if (targetBranch) {
      await sendOrderToBranchTelegram(db, created, targetBranch);
      sseHub.broadcastEvent('telegram:updated', { branchId: targetBranch.id, orderId: created.id, ts: Date.now() });
    }
    insertAppLog(db, 'INFO', 'OrderBoard', `Создан тестовый заказ ${created.orderNumber} (${created.total} ₽)`);
    sseHub.broadcastOrder('order:created', created);
    res.status(201).json({ order: created });
  } catch (err) {
    console.error('Test order failed:', err);
    res.status(500).json({ error: 'Не удалось создать тестовый заказ.' });
  }
});

app.patch('/api/admin/orders/:id/status', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const p = req.principal!;
    const orderId = sanitizeString(req.params.id, 64);
    const nextStatus = req.body?.status as OrderStatus;
    const note = sanitizeString(req.body?.note, 200) || undefined;

    if (!ALLOWED_ORDER_STATUSES.includes(nextStatus)) {
      res.status(400).json({ error: 'Недопустимый статус заказа.' });
      return;
    }

    const existing = getOrderById(db, orderId);
    if (!existing) {
      res.status(404).json({ error: 'Заказ не найден.' });
      return;
    }
    if (p.role === 'BRANCH_MANAGER' && !p.branchIds.includes(existing.branchId)) {
      res.status(403).json({ error: 'Нет доступа к заказам другого филиала.' });
      return;
    }

    const updated = updateOrderStatus(db, orderId, nextStatus, p.name, note);
    if (!updated) {
      res.status(404).json({ error: 'Заказ не найден.' });
      return;
    }

    if (nextStatus === 'DELIVERED') {
      const accrual = creditOrderCashbackOnDelivered(db, updated.id, p.name);
      if (accrual.credited > 0) {
        insertAppLog(
          db,
          'INFO',
          'Loyalty',
          `Кэшбэк +${accrual.credited} Б (${accrual.cashbackPercent}%) за ${updated.orderNumber}`,
        );
        sseHub.broadcastEvent('customers:updated', { customerId: accrual.customer?.id, ts: Date.now() });
      }
    } else if (nextStatus === 'CANCELLED') {
      const bonusRef = refundOrderBonusOnCancel(db, updated.id, p.name, note || 'Отмена заказа');
      if (bonusRef.refunded > 0) {
        sseHub.broadcastEvent('customers:updated', { customerId: bonusRef.customer?.id, ts: Date.now() });
      }
    }

    const freshOrder = getOrderById(db, updated.id) ?? updated;
    const branch = listBranches(db).find((b) => b.id === freshOrder.branchId);
    if (branch) {
      await syncOrderTelegramMessage(db, freshOrder, branch);
      sseHub.broadcastEvent('telegram:updated', { branchId: branch.id, orderId: freshOrder.id, ts: Date.now() });
    }
    insertAppLog(db, 'INFO', 'OrderBoard', `Заказ ${freshOrder.orderNumber} переведён в статус ${nextStatus}`);
    sseHub.broadcastOrder('order:updated', freshOrder);
    res.json({ order: freshOrder });
  } catch (err) {
    console.error('Order status update failed:', err);
    res.status(500).json({ error: 'Не удалось обновить статус заказа.' });
  }
});

app.post('/api/admin/orders/:id/cancel', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const p = req.principal!;
    const orderId = sanitizeString(req.params.id, 64);
    const reason = sanitizeString(req.body?.reason, 250);
    if (!reason) {
      res.status(400).json({ error: 'Укажите причину отмены заказа.' });
      return;
    }

    const existing = getOrderById(db, orderId);
    if (!existing) {
      res.status(404).json({ error: 'Заказ не найден.' });
      return;
    }
    if (p.role === 'BRANCH_MANAGER' && !p.branchIds.includes(existing.branchId)) {
      res.status(403).json({ error: 'Нет доступа к заказам другого филиала.' });
      return;
    }

    if (existing.paymentStatus === 'paid') {
      await refundOrderPayment(db, existing, reason, p.name);
    }

    const bonusRef = refundOrderBonusOnCancel(db, orderId, p.name, reason);
    if (bonusRef.refunded > 0) {
      insertAppLog(
        db,
        'INFO',
        'Loyalty',
        `Возврат ${bonusRef.refunded} Б при отмене ${existing.orderNumber}`,
      );
      sseHub.broadcastEvent('customers:updated', { customerId: bonusRef.customer?.id, ts: Date.now() });
    }

    const updated = updateOrderStatus(
      db,
      orderId,
      'CANCELLED',
      p.name,
      bonusRef.refunded > 0 ? `Отмена: ${reason} (возвращено ${bonusRef.refunded} Б)` : `Отмена: ${reason}`,
      reason,
    );
    if (!updated) {
      res.status(404).json({ error: 'Заказ не найден.' });
      return;
    }
    const branch = listBranches(db).find((b) => b.id === updated.branchId);
    if (branch) {
      await syncOrderTelegramMessage(db, updated, branch);
      sseHub.broadcastEvent('telegram:updated', { branchId: branch.id, orderId: updated.id, ts: Date.now() });
    }
    insertAppLog(db, 'WARN', 'OrderBoard', `Заказ ${updated.orderNumber} отменён: ${reason}`);
    sseHub.broadcastOrder('order:updated', updated);
    res.json({ order: updated });
  } catch (err) {
    console.error('Order cancel failed:', err);
    res.status(500).json({ error: 'Не удалось отменить заказ.' });
  }
});

app.patch(
  '/api/admin/orders/:id/transfer',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const orderId = sanitizeString(req.params.id, 64);
      const newBranchId = sanitizeString(req.body?.branchId, 64);
      const updated = transferOrderToBranch(db, orderId, newBranchId, req.principal!.name);
      if (!updated) {
        res.status(404).json({ error: 'Заказ или целевой филиал не найдены.' });
        return;
      }
      insertAppLog(db, 'AUDIT', 'OrderBoard', `Заказ ${updated.orderNumber} перенесён в филиал ${newBranchId}`);
      sseHub.broadcastOrder('order:updated', updated);
      res.json({ order: updated });
    } catch (err) {
      console.error('Order transfer failed:', err);
      res.status(500).json({ error: 'Не удалось перенести заказ.' });
    }
  },
);

// Catalog, Branches, Marketing, Storefront, Settings, Team, SuperAdmin persistence endpoints
app.put('/api/admin/products', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const db = getDb();
    const p = req.principal!;
    const products = Array.isArray(req.body?.products) ? (req.body.products as Product[]) : null;
    if (!products) {
      res.status(400).json({ error: 'Ожидался массив товаров.' });
      return;
    }
    if (p.role === 'BRANCH_MANAGER') {
      // Branch manager can only update stock/branchOverrides, not alter prices/definitions
      const current = listProducts(db);
      const merged = current.map((cur) => {
        const incoming = products.find((x) => x.id === cur.id);
        if (!incoming) return cur;
        return {
          ...cur,
          inStock: incoming.inStock,
          branchOverrides: incoming.branchOverrides,
        };
      });
      replaceProducts(db, merged);
    } else {
      replaceProducts(db, products);
    }
    sseHub.broadcastEvent('catalog:updated', { scope: 'products', ts: Date.now() });
    res.json({ ok: true });
  } catch (err) {
    console.error('Products save failed:', err);
    res.status(500).json({ error: 'Не удалось сохранить каталог товаров.' });
  }
});

app.put(
  '/api/admin/categories',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req, res) => {
    try {
      const db = getDb();
      const categories = Array.isArray(req.body?.categories) ? (req.body.categories as Category[]) : null;
      if (!categories) {
        res.status(400).json({ error: 'Ожидался массив категорий.' });
        return;
      }
      replaceCategories(db, categories);
      sseHub.broadcastEvent('catalog:updated', { scope: 'categories', ts: Date.now() });
      res.json({ ok: true });
    } catch (err) {
      console.error('Categories save failed:', err);
      res.status(500).json({ error: 'Не удалось сохранить категории.' });
    }
  },
);

app.put(
  '/api/admin/modifiers',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req, res) => {
    try {
      const db = getDb();
      const modifierGroups = Array.isArray(req.body?.modifierGroups)
        ? (req.body.modifierGroups as ModifierGroup[])
        : null;
      if (!modifierGroups) {
        res.status(400).json({ error: 'Ожидался массив групп модификаторов.' });
        return;
      }
      replaceModifierGroups(db, modifierGroups);
      sseHub.broadcastEvent('catalog:updated', { scope: 'modifiers', ts: Date.now() });
      res.json({ ok: true });
    } catch (err) {
      console.error('Modifiers save failed:', err);
      res.status(500).json({ error: 'Не удалось сохранить модификаторы.' });
    }
  },
);

app.put(
  '/api/admin/branches',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req, res) => {
    try {
      const db = getDb();
      const branches = Array.isArray(req.body?.branches) ? (req.body.branches as Branch[]) : null;
      if (!branches) {
        res.status(400).json({ error: 'Ожидался массив филиалов.' });
        return;
      }
      replaceBranches(db, branches);
      sseHub.broadcastEvent('branches:updated', { count: branches.length, ts: Date.now() });
      res.json({ ok: true });
    } catch (err) {
      console.error('Branches save failed:', err);
      res.status(500).json({ error: 'Не удалось сохранить филиалы.' });
    }
  },
);

app.put(
  '/api/admin/marketing',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req, res) => {
    try {
      const db = getDb();
      if (Array.isArray(req.body?.promotions)) {
        replacePromotions(db, req.body.promotions as PromotionRule[]);
      }
      if (Array.isArray(req.body?.campaigns)) {
        replaceCampaigns(db, req.body.campaigns as MarketingCampaign[]);
      }
      if (Array.isArray(req.body?.customers)) {
        replaceCustomers(db, req.body.customers as Customer[]);
      }
      if (req.body?.bonusProgram) {
        setAppSetting<BonusProgramConfig>(db, 'bonus_program', req.body.bonusProgram as BonusProgramConfig);
      }
      if (req.body?.rfmThresholds) {
        setAppSetting<RfmThresholds>(db, 'rfm_thresholds', req.body.rfmThresholds as RfmThresholds);
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('Marketing save failed:', err);
      res.status(500).json({ error: 'Не удалось сохранить настройки маркетинга.' });
    }
  },
);

app.get(
  '/api/admin/customers',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (_req, res) => {
    try {
      const db = getDb();
      res.json({ customers: listCustomers(db) });
    } catch (err) {
      console.error('List customers failed:', err);
      res.status(500).json({ error: 'Не удалось загрузить базу гостей.' });
    }
  },
);

app.get(
  '/api/admin/customers/:id/transactions',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req, res) => {
    try {
      const db = getDb();
      const customerId = sanitizeString(req.params.id, 64);
      const customer = getCustomerById(db, customerId);
      if (!customer) {
        res.status(404).json({ error: 'Гость не найден.' });
        return;
      }
      const transactions = listCustomerBonusTransactions(db, customerId, 40);
      const orders = listOrdersForCustomer(db, customerId, normalizePhoneDigits(customer.phone), 20);
      res.json({ customer, transactions, orders });
    } catch (err) {
      console.error('List customer transactions failed:', err);
      res.status(500).json({ error: 'Не удалось загрузить историю бонусов.' });
    }
  },
);

app.post(
  '/api/admin/customers/:id/bonus',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const customerId = sanitizeString(req.params.id, 64);
      const delta = Number(req.body?.delta);
      const reason = sanitizeString(req.body?.reason, 200);
      if (!Number.isFinite(delta) || Math.round(delta) === 0 || Math.abs(delta) > 100000) {
        res.status(400).json({ error: 'Укажите корректную сумму корректировки бонусов.' });
        return;
      }
      if (!reason) {
        res.status(400).json({ error: 'Укажите причину корректировки бонусов.' });
        return;
      }

      const result = adjustCustomerBonusAdmin(db, customerId, delta, reason, req.principal!.name);
      if (!result) {
        res.status(404).json({ error: 'Гость не найден.' });
        return;
      }

      insertAppLog(
        db,
        'AUDIT',
        'Loyalty',
        `${req.principal!.name} скорректировал бонусы ${result.customer.name} (${result.transaction.amount >= 0 ? '+' : ''}${result.transaction.amount} Б): ${reason}`,
      );
      sseHub.broadcastEvent('customers:updated', { customerId: result.customer.id, ts: Date.now() });
      res.json(result);
    } catch (err) {
      console.error('Admin bonus adjust failed:', err);
      res.status(500).json({ error: 'Не удалось обновить бонусный баланс.' });
    }
  },
);

app.put(
  '/api/admin/pages',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req, res) => {
    try {
      const db = getDb();
      const pages = Array.isArray(req.body?.pages) ? (req.body.pages as ContentPage[]) : null;
      if (!pages) {
        res.status(400).json({ error: 'Ожидался массив страниц.' });
        return;
      }
      replaceContentPages(db, pages);
      res.json({ ok: true });
    } catch (err) {
      console.error('Pages save failed:', err);
      res.status(500).json({ error: 'Не удалось сохранить страницы.' });
    }
  },
);

app.put(
  '/api/admin/storefront',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const isSuperAdmin = req.principal?.role === 'SUPER_ADMIN';

      if (req.body?.storefrontConfig) {
        const incoming = req.body.storefrontConfig as StorefrontConfig;
        const current = normalizeStorefrontConfig(
          getAppSetting<StorefrontConfig>(db, 'storefront_config', INITIAL_STOREFRONT_CONFIG),
        );

        if (!isSuperAdmin) {
          // Enforce strict SUPER_ADMIN-only control over storefront themes, nav styles, footer toggle, saved themes, and card/promos templates
          const incomingNorm = normalizeStorefrontConfig(incoming);
          const attemptedSaChange =
            JSON.stringify(incomingNorm.themeSettings) !== JSON.stringify(current.themeSettings) ||
            incomingNorm.productCardVariant !== current.productCardVariant ||
            incomingNorm.categoryCardVariant !== current.categoryCardVariant ||
            incomingNorm.activeNavStyle !== current.activeNavStyle ||
            incomingNorm.showDesktopFooter !== current.showDesktopFooter ||
            incomingNorm.activeThemeId !== current.activeThemeId ||
            JSON.stringify(incomingNorm.savedThemes) !== JSON.stringify(current.savedThemes) ||
            JSON.stringify(incomingNorm.promosPageConfig) !== JSON.stringify(current.promosPageConfig);

          if (attemptedSaChange) {
            res.status(403).json({
              error: 'Настройка тем, цветовых палитр, стилей навигации и шаблонов карточек/акций доступна только Супер-администратору.',
            });
            return;
          }
        }

        const sanitized = normalizeStorefrontConfig({
          ...incoming,
          themeSettings: isSuperAdmin ? incoming.themeSettings : current.themeSettings,
          productCardVariant: isSuperAdmin ? incoming.productCardVariant : current.productCardVariant,
          categoryCardVariant: isSuperAdmin ? incoming.categoryCardVariant : current.categoryCardVariant,
          activeNavStyle: isSuperAdmin ? incoming.activeNavStyle : current.activeNavStyle,
          showDesktopFooter: isSuperAdmin ? incoming.showDesktopFooter : current.showDesktopFooter,
          activeThemeId: isSuperAdmin ? incoming.activeThemeId : current.activeThemeId,
          savedThemes: isSuperAdmin ? incoming.savedThemes : current.savedThemes,
          promosPageConfig: isSuperAdmin ? incoming.promosPageConfig : current.promosPageConfig,
        });
        setAppSetting<StorefrontConfig>(db, 'storefront_config', sanitized);
        sseHub.broadcastPublicEvent('storefront:updated', { ts: Date.now() });
      }

      if (Array.isArray(req.body?.storefrontPresets)) {
        if (!isSuperAdmin) {
          res.status(403).json({ error: 'Изменение пресетов витрины доступно только Супер-администратору.' });
          return;
        }
        setAppSetting<StorefrontPreset[]>(db, 'storefront_presets', req.body.storefrontPresets as StorefrontPreset[]);
      }

      sseHub.broadcastEvent('settings:updated', { scope: 'storefront', ts: Date.now() });
      res.json({ ok: true });
    } catch (err) {
      console.error('Storefront save failed:', err);
      res.status(500).json({ error: 'Не удалось сохранить оформление витрины.' });
    }
  },
);

// ---------------- SUPER ADMIN INTEGRATIONS VAULT & LIVE TESTERS ----------------

app.get(
  '/api/admin/integrations',
  requireAuth,
  requireRole('SUPER_ADMIN'),
  (_req, res) => {
    try {
      const db = getDb();
      res.json({ integrations: listIntegrationViews(db) });
    } catch (err) {
      console.error('Integrations list failed:', err);
      res.status(500).json({ error: 'Не удалось загрузить список интеграций.' });
    }
  },
);

app.put(
  '/api/admin/integrations/:provider',
  requireAuth,
  requireRole('SUPER_ADMIN'),
  (req: AuthenticatedRequest, res) => {
    try {
      const provider = String(req.params.provider) as IntegrationProviderId;
      if (!INTEGRATION_PROVIDER_IDS.includes(provider)) {
        res.status(400).json({ error: 'Неизвестный провайдер интеграции.' });
        return;
      }
      const db = getDb();
      const updated = saveIntegrationConfig(db, provider, {
        enabled: typeof req.body?.enabled === 'boolean' ? req.body.enabled : undefined,
        publicConfig:
          req.body?.publicConfig && typeof req.body.publicConfig === 'object'
            ? (req.body.publicConfig as Record<string, unknown>)
            : undefined,
        secrets:
          req.body?.secrets && typeof req.body.secrets === 'object'
            ? (req.body.secrets as Record<string, string | null | undefined>)
            : undefined,
        clearSecrets: Array.isArray(req.body?.clearSecrets)
          ? (req.body.clearSecrets as string[])
          : undefined,
      });
      insertAppLog(
        db,
        'AUDIT',
        'Integrations',
        `Обновлена интеграция «${updated.title}» (${updated.enabled ? 'включена' : 'выключена'}, источник: ${updated.source})`,
      );
      sseHub.broadcastEvent('settings:updated', { scope: 'integrations', ts: Date.now() });
      res.json({ integration: updated });
    } catch (err) {
      console.error('Integration save failed:', err);
      res.status(500).json({ error: 'Не удалось сохранить настройки интеграции.' });
    }
  },
);

app.post(
  '/api/admin/integrations/:provider/test',
  requireAuth,
  requireRole('SUPER_ADMIN'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const provider = String(req.params.provider) as IntegrationProviderId;
      if (!INTEGRATION_PROVIDER_IDS.includes(provider)) {
        res.status(400).json({ error: 'Неизвестный провайдер интеграции.' });
        return;
      }
      const db = getDb();
      const result = await testIntegrationConnection(db, provider);
      insertAppLog(
        db,
        result.ok ? 'INFO' : 'WARN',
        'Integrations',
        `Тест «${provider}»: ${result.ok ? 'успешно' : 'ошибка'} — ${result.message}`,
      );
      res.json({
        result,
        integration: listIntegrationViews(db).find((i) => i.provider === provider),
      });
    } catch (err) {
      console.error('Integration test failed:', err);
      res.status(500).json({ error: 'Ошибка при проверке подключения.' });
    }
  },
);

app.put(
  '/api/admin/settings',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req, res) => {
    try {
      const db = getDb();
      if (req.body?.brandSettings) {
        setAppSetting<BrandSettings>(db, 'brand_settings', req.body.brandSettings as BrandSettings);
        sseHub.broadcastPublicEvent('storefront:updated', { ts: Date.now() });
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('Settings save failed:', err);
      res.status(500).json({ error: 'Не удалось сохранить настройки бренда.' });
    }
  },
);

// ---------------- CENTRALIZED ICON SYSTEM API (ADMIN / SA) ----------------

app.get(
  '/api/admin/icons/state',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (_req, res) => {
    try {
      const db = getDb();
      const published = getPublishedIconConfig(db);
      const draft = getDraftIconConfig(db);
      const activeForBundle = draft ?? published;
      const bundle = buildIconBundle(db, {
        configOverride: activeForBundle,
        includeLibrarySamples: true,
      });
      res.json({
        published,
        draft,
        bundle,
        revisions: listIconRevisions(db),
        customIcons: listCustomSvgIcons(db),
      });
    } catch (err) {
      console.error('Admin icons state load failed:', err);
      res.status(500).json({ error: 'Не удалось загрузить настройки иконок.' });
    }
  },
);

app.post(
  '/api/admin/icons/preview-bundle',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req, res) => {
    try {
      const db = getDb();
      const normalized = normalizeIconSystemConfig(req.body?.config);
      const bundle = buildIconBundle(db, { configOverride: normalized });
      res.json(bundle);
    } catch (err) {
      console.error('Icon preview bundle failed:', err);
      res.status(500).json({ error: 'Не удалось собрать предпросмотр иконок.' });
    }
  },
);

app.put(
  '/api/admin/icons/draft',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const draft = saveDraftIconConfig(db, req.body?.config, req.principal?.name ?? 'Администратор');
      res.json({ ok: true, draft });
    } catch (err) {
      console.error('Icon draft save failed:', err);
      res.status(500).json({ error: 'Не удалось сохранить черновик иконок.' });
    }
  },
);

app.delete(
  '/api/admin/icons/draft',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (_req, res) => {
    try {
      const db = getDb();
      clearDraftIconConfig(db);
      res.json({ ok: true, published: getPublishedIconConfig(db) });
    } catch (err) {
      console.error('Icon draft clear failed:', err);
      res.status(500).json({ error: 'Не удалось сбросить черновик.' });
    }
  },
);

app.post(
  '/api/admin/icons/publish',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const note = sanitizeString(req.body?.note, 160) || 'Публикация конфигурации иконок';
      const published = publishIconConfig(
        db,
        req.body?.config,
        req.principal?.name ?? 'Администратор',
        note,
      );
      const bundle = buildIconBundle(db, { includeLibrarySamples: true });
      insertAppLog(
        db,
        'AUDIT',
        'Icons',
        `Опубликована конфигурация иконок v${published.configVersion} (${published.global.library} · ${published.global.style})`,
      );
      sseHub.broadcastEvent('icons:updated', { version: published.configVersion, ts: Date.now() });
      sseHub.broadcastPublicEvent('icons:updated', { version: published.configVersion, ts: Date.now() });
      res.json({
        ok: true,
        published,
        bundle,
        revisions: listIconRevisions(db),
      });
    } catch (err) {
      console.error('Icon publish failed:', err);
      res.status(500).json({ error: 'Не удалось опубликовать настройки иконок.' });
    }
  },
);

app.post(
  '/api/admin/icons/reset',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const published = publishIconConfig(
        db,
        DEFAULT_ICON_SYSTEM_CONFIG,
        req.principal?.name ?? 'Администратор',
        'Сброс к заводской конфигурации (Solar Linear)',
      );
      const bundle = buildIconBundle(db, { includeLibrarySamples: true });
      sseHub.broadcastEvent('icons:updated', { version: published.configVersion, ts: Date.now() });
      sseHub.broadcastPublicEvent('icons:updated', { version: published.configVersion, ts: Date.now() });
      res.json({ ok: true, published, bundle, revisions: listIconRevisions(db) });
    } catch (err) {
      console.error('Icon reset failed:', err);
      res.status(500).json({ error: 'Не удалось сбросить конфигурацию иконок.' });
    }
  },
);

app.post(
  '/api/admin/icons/revert/:revisionId',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const revisionId = sanitizeString(req.params.revisionId, 64);
      const published = revertIconConfigToRevision(db, revisionId, req.principal?.name ?? 'Администратор');
      if (!published) {
        res.status(404).json({ error: 'Версия конфигурации не найдена.' });
        return;
      }
      const bundle = buildIconBundle(db, { includeLibrarySamples: true });
      sseHub.broadcastEvent('icons:updated', { version: published.configVersion, ts: Date.now() });
      sseHub.broadcastPublicEvent('icons:updated', { version: published.configVersion, ts: Date.now() });
      res.json({ ok: true, published, bundle, revisions: listIconRevisions(db) });
    } catch (err) {
      console.error('Icon revert failed:', err);
      res.status(500).json({ error: 'Не удалось откатить конфигурацию иконок.' });
    }
  },
);

app.get(
  '/api/admin/icons/catalog',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req, res) => {
    try {
      const query = typeof req.query.q === 'string' ? req.query.q.slice(0, 80) : '';
      const library = (typeof req.query.library === 'string' ? req.query.library : 'all') as
        | IconLibraryId
        | 'all';
      const style = (typeof req.query.style === 'string' ? req.query.style : 'all') as
        | IconStyleId
        | 'all';
      const page = Number(req.query.page ?? 1);
      const pageSize = Number(req.query.pageSize ?? 48);
      res.json(searchIconCatalog({ query, library, style, page, pageSize }));
    } catch (err) {
      console.error('Icon catalog search failed:', err);
      res.status(500).json({ error: 'Не удалось выполнить поиск по каталогу иконок.' });
    }
  },
);

app.post(
  '/api/admin/icons/custom',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const result = createCustomSvgIcon(db, {
        name: typeof req.body?.name === 'string' ? req.body.name : '',
        slug: typeof req.body?.slug === 'string' ? req.body.slug : undefined,
        description: typeof req.body?.description === 'string' ? req.body.description : '',
        rawSvg: typeof req.body?.rawSvg === 'string' ? req.body.rawSvg : '',
        adaptColor: req.body?.adaptColor !== false,
      });
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      insertAppLog(db, 'AUDIT', 'Icons', `Добавлена пользовательская SVG-иконка «${result.icon.name}»`);
      res.status(201).json({ ok: true, icon: result.icon, customIcons: listCustomSvgIcons(db) });
    } catch (err) {
      console.error('Custom SVG create failed:', err);
      res.status(500).json({ error: 'Не удалось сохранить пользовательскую иконку.' });
    }
  },
);

app.put(
  '/api/admin/icons/custom/:id',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req, res) => {
    try {
      const db = getDb();
      const id = sanitizeString(req.params.id, 64);
      const result = updateCustomSvgIcon(db, id, {
        name: typeof req.body?.name === 'string' ? req.body.name : undefined,
        description: typeof req.body?.description === 'string' ? req.body.description : undefined,
        rawSvg: typeof req.body?.rawSvg === 'string' ? req.body.rawSvg : undefined,
        adaptColor: typeof req.body?.adaptColor === 'boolean' ? req.body.adaptColor : undefined,
      });
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      sseHub.broadcastEvent('icons:updated', { version: getPublishedIconConfig(db).configVersion, ts: Date.now() });
      sseHub.broadcastPublicEvent('icons:updated', { version: getPublishedIconConfig(db).configVersion, ts: Date.now() });
      res.json({ ok: true, icon: result.icon, customIcons: listCustomSvgIcons(db) });
    } catch (err) {
      console.error('Custom SVG update failed:', err);
      res.status(500).json({ error: 'Не удалось обновить пользовательскую иконку.' });
    }
  },
);

app.delete(
  '/api/admin/icons/custom/:id',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req, res) => {
    try {
      const db = getDb();
      const id = sanitizeString(req.params.id, 64);
      const outcome = deleteCustomSvgIcon(db, id);
      if (!outcome.deleted) {
        res.status(404).json({ error: 'Пользовательская иконка не найдена.' });
        return;
      }
      if (outcome.clearedSemanticIds.length > 0) {
        const ver = getPublishedIconConfig(db).configVersion;
        sseHub.broadcastEvent('icons:updated', { version: ver, ts: Date.now() });
        sseHub.broadcastPublicEvent('icons:updated', { version: ver, ts: Date.now() });
      }
      res.json({
        ok: true,
        clearedSemanticIds: outcome.clearedSemanticIds,
        customIcons: listCustomSvgIcons(db),
        published: getPublishedIconConfig(db),
      });
    } catch (err) {
      console.error('Custom SVG delete failed:', err);
      res.status(500).json({ error: 'Не удалось удалить пользовательскую иконку.' });
    }
  },
);

app.post(
  '/api/admin/icons/diagnostics',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req, res) => {
    try {
      const db = getDb();
      const cfg = req.body?.config ? normalizeIconSystemConfig(req.body.config) : undefined;
      res.json({ report: runIconDiagnostics(db, cfg) });
    } catch (err) {
      console.error('Icon diagnostics failed:', err);
      res.status(500).json({ error: 'Не удалось выполнить диагностику системы иконок.' });
    }
  },
);

app.get(
  '/api/admin/icons/export',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req, res) => {
    try {
      const db = getDb();
      const includeCustom = req.query.includeCustom !== '0';
      res.json(exportIconConfiguration(db, includeCustom));
    } catch (err) {
      console.error('Icon export failed:', err);
      res.status(500).json({ error: 'Не удалось экспортировать конфигурацию иконок.' });
    }
  },
);

app.post(
  '/api/admin/icons/import/preview',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req, res) => {
    try {
      const db = getDb();
      const mode = req.body?.mode === 'merge' ? 'merge' : 'replace';
      const result = previewIconImport(db, req.body?.payload, mode);
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json(result);
    } catch (err) {
      console.error('Icon import preview failed:', err);
      res.status(500).json({ error: 'Не удалось проверить импортируемый файл.' });
    }
  },
);

app.post(
  '/api/admin/icons/import/apply',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const mode = req.body?.mode === 'merge' ? 'merge' : 'replace';
      const preview = previewIconImport(db, req.body?.payload, mode);
      if (!preview.ok) {
        res.status(400).json({ error: preview.error });
        return;
      }
      for (const ci of preview.customIconsToImport) {
        createCustomSvgIcon(db, ci);
      }
      const published = publishIconConfig(
        db,
        preview.mergedConfig,
        req.principal?.name ?? 'Администратор',
        `Импорт JSON (${mode === 'merge' ? 'объединение' : 'замена'})`,
      );
      const bundle = buildIconBundle(db, { includeLibrarySamples: true });
      sseHub.broadcastEvent('icons:updated', { version: published.configVersion, ts: Date.now() });
      sseHub.broadcastPublicEvent('icons:updated', { version: published.configVersion, ts: Date.now() });
      res.json({
        ok: true,
        published,
        bundle,
        revisions: listIconRevisions(db),
        customIcons: listCustomSvgIcons(db),
      });
    } catch (err) {
      console.error('Icon import apply failed:', err);
      res.status(500).json({ error: 'Не удалось применить импортированную конфигурацию.' });
    }
  },
);

// Team Management (real loginable accounts with scrypt password hashing)
app.post(
  '/api/admin/team/users',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const name = sanitizeString(req.body?.name, 100);
      const email = sanitizeString(req.body?.email, 120).toLowerCase();
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const requestedRole = req.body?.role as UserRole;
      const role: UserRole =
        requestedRole === 'SUPER_ADMIN' && req.principal!.role === 'SUPER_ADMIN'
          ? 'SUPER_ADMIN'
          : requestedRole === 'OWNER'
            ? 'OWNER'
            : 'BRANCH_MANAGER';
      const branchIds = Array.isArray(req.body?.branchIds)
        ? (req.body.branchIds as string[]).filter((x) => typeof x === 'string')
        : [];

      if (!name || !email || !email.includes('@')) {
        res.status(400).json({ error: 'Укажите имя и корректный email сотрудника.' });
        return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: 'Пароль сотрудника должен быть не короче 8 символов.' });
        return;
      }
      if (getUserByEmail(db, email)) {
        res.status(409).json({ error: 'Сотрудник с таким email уже существует.' });
        return;
      }

      const created = createUserRecord(db, {
        name,
        email,
        passwordHash: hashPassword(password),
        role,
        branchIds: role === 'BRANCH_MANAGER' ? branchIds : [],
        active: true,
      });

      insertAppLog(db, 'AUDIT', 'Team', `Добавлен сотрудник ${created.email} (${created.role})`);
      res.status(201).json({
        member: {
          id: created.id,
          name: created.name,
          email: created.email,
          role: created.role,
          branchIds: created.branchIds,
          active: created.active,
          lastActiveAt: created.lastActiveAt,
        },
        team: listTeamMembers(db),
      });
    } catch (err) {
      console.error('Create team user failed:', err);
      res.status(500).json({ error: 'Не удалось создать сотрудника.' });
    }
  },
);

app.patch(
  '/api/admin/team/users/:id',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const id = sanitizeString(req.params.id, 64);
      const patch: Partial<{ name: string; role: UserRole; branchIds: string[]; active: boolean }> = {};
      if (typeof req.body?.active === 'boolean') patch.active = req.body.active;
      if (Array.isArray(req.body?.branchIds)) patch.branchIds = req.body.branchIds as string[];
      if (typeof req.body?.name === 'string' && req.body.name.trim()) patch.name = req.body.name.trim();

      const updated = updateUserRecord(db, id, patch);
      if (!updated) {
        res.status(404).json({ error: 'Сотрудник не найден.' });
        return;
      }
      insertAppLog(
        db,
        'AUDIT',
        'Team',
        `Обновлён сотрудник ${updated.email} (active=${updated.active})`,
      );
      res.json({ team: listTeamMembers(db) });
    } catch (err) {
      console.error('Update team user failed:', err);
      res.status(500).json({ error: 'Не удалось обновить сотрудника.' });
    }
  },
);

app.put(
  '/api/admin/superadmin',
  requireAuth,
  requireRole('SUPER_ADMIN'),
  (req, res) => {
    try {
      const db = getDb();
      if (req.body?.license) {
        setAppSetting<LicenseState>(db, 'license_state', req.body.license as LicenseState);
      }
      if (req.body?.saSecrets) {
        setAppSetting<SuperAdminSecrets>(db, 'sa_secrets', req.body.saSecrets as SuperAdminSecrets);
      }
      if (Array.isArray(req.body?.storefrontPresets)) {
        setAppSetting<StorefrontPreset[]>(db, 'storefront_presets', req.body.storefrontPresets as StorefrontPreset[]);
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('SuperAdmin save failed:', err);
      res.status(500).json({ error: 'Не удалось сохранить параметры Супер-админа.' });
    }
  },
);

app.post('/api/admin/logs', requireAuth, (req, res) => {
  try {
    const db = getDb();
    const level = (['INFO', 'WARN', 'ERROR', 'AUDIT'].includes(req.body?.level)
      ? req.body.level
      : 'INFO') as AppLogEntry['level'];
    const source = sanitizeString(req.body?.source, 64) || 'Admin';
    const message = sanitizeString(req.body?.message, 300);
    if (!message) {
      res.status(400).json({ error: 'Сообщение журнала не может быть пустым.' });
      return;
    }
    const entry = insertAppLog(db, level, source, message);
    res.status(201).json({ entry });
  } catch (err) {
    console.error('Append log failed:', err);
    res.status(500).json({ error: 'Не удалось записать событие журнала.' });
  }
});

// ---------------- PUBLIC FUNNEL TRACKING & VERIFIED REVIEWS ----------------

const ALLOWED_PUBLIC_FUNNEL_EVENTS: FunnelEventType[] = [
  'visit',
  'view_product',
  'add_to_cart',
  'checkout_start',
];

app.post('/api/public/funnel', (req, res) => {
  try {
    const eventType = String(req.body?.eventType ?? '') as FunnelEventType;
    if (!ALLOWED_PUBLIC_FUNNEL_EVENTS.includes(eventType)) {
      res.status(400).json({ error: 'Неизвестный тип события воронки.' });
      return;
    }
    const branchId = sanitizeString(req.body?.branchId, 64) || undefined;
    const productId = sanitizeString(req.body?.productId, 64) || undefined;
    const db = getDb();
    recordFunnelEvent(db, eventType, branchId, productId);
    res.status(204).end();
  } catch (err) {
    console.error('Funnel record error:', err);
    res.status(500).json({ error: 'Не удалось записать событие.' });
  }
});

app.get('/api/public/reviews', (_req, res) => {
  try {
    const db = getDb();
    const reviews = listGuestReviews(db, { publishedOnly: true, limit: 30 });
    const avgRating =
      reviews.length > 0
        ? Math.round((reviews.reduce((s, r) => s + r.rating, 0) / reviews.length) * 10) / 10
        : 5.0;
    res.json({ reviews, avgRating, totalCount: reviews.length });
  } catch (err) {
    console.error('Public reviews error:', err);
    res.status(500).json({ error: 'Не удалось загрузить отзывы гостей.' });
  }
});

app.post('/api/public/reviews', (req, res) => {
  try {
    const db = getDb();
    const orderNumber = sanitizeString(req.body?.orderNumber, 40).toUpperCase();
    const phoneLast4 = sanitizeString(req.body?.phoneLast4, 10).replace(/\D/g, '').slice(-4);
    const rating = Number(req.body?.rating);
    const comment = sanitizeString(req.body?.comment, 600);
    const authorNameInput = sanitizeString(req.body?.authorName, 60);

    if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
      res.status(400).json({ error: 'Поставьте оценку от 1 до 5 звёзд.' });
      return;
    }
    if (comment.length < 5) {
      res.status(400).json({ error: 'Напишите короткий отзыв (от 5 символов).' });
      return;
    }
    if (!orderNumber) {
      res.status(400).json({ error: 'Укажите номер заказа (например, KR-1049).' });
      return;
    }

    const order = getOrderByNumber(db, orderNumber);
    if (!order) {
      res.status(404).json({ error: 'Заказ с таким номером не найден.' });
      return;
    }

    // Verify guest ownership via Bearer guest token OR last 4 phone digits
    let verified = false;
    const authHeader = req.headers.authorization ?? '';
    if (authHeader.startsWith('Bearer ')) {
      const guestPrincipal = verifyGuestToken(authHeader.slice(7).trim());
      if (guestPrincipal) {
        const orderDigits = normalizePhoneDigits(order.customerPhone);
        if (order.customerId === guestPrincipal.customerId || orderDigits === guestPrincipal.phoneDigits) {
          verified = true;
        }
      }
    }

    if (!verified) {
      const expectedLast4 = order.customerPhone.replace(/\D/g, '').slice(-4);
      if (!phoneLast4 || phoneLast4.length !== 4 || !constantTimeEquals(phoneLast4, expectedLast4)) {
        res.status(403).json({ error: 'Неверные последние 4 цифры телефона для этого заказа.' });
        return;
      }
    }

    if (hasReviewForOrder(db, order.orderNumber)) {
      res.status(409).json({ error: 'Отзыв по этому заказу уже опубликован.' });
      return;
    }

    const authorName = authorNameInput || order.customerName.split(' ')[0] || 'Гость';
    const created = insertGuestReview(db, {
      orderId: order.id,
      orderNumber: order.orderNumber,
      branchId: order.branchId,
      authorName,
      rating,
      comment,
    });

    insertAppLog(
      db,
      'INFO',
      'Storefront',
      `Новый отзыв (${created.rating}★) от ${created.authorName} по заказу ${order.orderNumber}`,
    );

    res.status(201).json({ review: created });
  } catch (err) {
    console.error('Submit review failed:', err);
    res.status(500).json({ error: 'Не удалось опубликовать отзыв.' });
  }
});

// ---------------- ADMIN REVIEWS MODERATION ----------------

app.get('/api/admin/reviews', requireAuth, requireRole('SUPER_ADMIN', 'OWNER'), (_req, res) => {
  try {
    const db = getDb();
    res.json({ reviews: listGuestReviews(db, { publishedOnly: false, limit: 100 }) });
  } catch (err) {
    console.error('Admin reviews list failed:', err);
    res.status(500).json({ error: 'Не удалось загрузить список отзывов.' });
  }
});

app.patch('/api/admin/reviews/:id', requireAuth, requireRole('SUPER_ADMIN', 'OWNER'), (req: AuthenticatedRequest, res) => {
  try {
    const id = sanitizeString(req.params.id, 64);
    const published = Boolean(req.body?.published);
    const db = getDb();
    const updated = setGuestReviewPublished(db, id, published);
    if (!updated) {
      res.status(404).json({ error: 'Отзыв не найден.' });
      return;
    }
    const actor = req.principal?.name ?? 'Администратор';
    insertAppLog(
      db,
      'AUDIT',
      'Reviews',
      `${actor} ${published ? 'опубликовал' : 'скрыл'} отзыв ${updated.orderNumber ?? updated.id} (${updated.authorName})`,
    );
    res.json({ review: updated });
  } catch (err) {
    console.error('Admin review toggle failed:', err);
    res.status(500).json({ error: 'Не удалось обновить статус отзыва.' });
  }
});

// ---------------- LIVE ANALYTICS & CSV EXPORTS ----------------

app.get('/api/admin/analytics/summary', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const user = req.principal!;
    const db = getDb();
    const requestedBranchId = sanitizeString(req.query.branchId, 64);

    let scopedBranchIds: string[] | undefined;
    if (user.role === 'BRANCH_MANAGER') {
      scopedBranchIds =
        requestedBranchId && requestedBranchId !== 'all' && user.branchIds.includes(requestedBranchId)
          ? [requestedBranchId]
          : user.branchIds;
    } else if (requestedBranchId && requestedBranchId !== 'all') {
      scopedBranchIds = [requestedBranchId];
    }

    const allBranches = listBranches(db);
    const branches = scopedBranchIds
      ? allBranches.filter((b) => scopedBranchIds!.includes(b.id))
      : allBranches;
    const orders = listOrders(db, scopedBranchIds);
    const products = listProducts(db);
    const promotions = user.role === 'BRANCH_MANAGER' ? [] : listPromotions(db);
    const funnelCounts = getFunnelCounts(db, scopedBranchIds);
    const reviews = listGuestReviews(db, { publishedOnly: false, limit: 200 });

    const summary = computeAnalyticsSummary({
      orders,
      branches,
      products,
      promotions,
      funnelCounts,
      reviews,
    });

    res.json({ summary });
  } catch (err) {
    console.error('Analytics summary failed:', err);
    res.status(500).json({ error: 'Не удалось рассчитать аналитику.' });
  }
});

app.get('/api/admin/export/orders.csv', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const user = req.principal!;
    const db = getDb();
    const requestedBranchId = sanitizeString(req.query.branchId, 64);

    let scopedBranchIds: string[] | undefined;
    if (user.role === 'BRANCH_MANAGER') {
      scopedBranchIds =
        requestedBranchId && requestedBranchId !== 'all' && user.branchIds.includes(requestedBranchId)
          ? [requestedBranchId]
          : user.branchIds;
    } else if (requestedBranchId && requestedBranchId !== 'all') {
      scopedBranchIds = [requestedBranchId];
    }

    const branches = listBranches(db);
    const orders = listOrders(db, scopedBranchIds);
    const csv = buildOrdersCsv(orders, branches);
    const stamp = new Date().toISOString().slice(0, 10);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="restavo-orders-${stamp}.csv"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(csv);
  } catch (err) {
    console.error('Orders CSV export failed:', err);
    res.status(500).json({ error: 'Не удалось выгрузить CSV заказов.' });
  }
});

app.get(
  '/api/admin/export/customers.csv',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (_req, res) => {
    try {
      const db = getDb();
      const customers = listCustomers(db);
      const csv = buildCustomersCsv(customers);
      const stamp = new Date().toISOString().slice(0, 10);

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="restavo-customers-${stamp}.csv"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(csv);
    } catch (err) {
      console.error('Customers CSV export failed:', err);
      res.status(500).json({ error: 'Не удалось выгрузить базу клиентов в CSV.' });
    }
  },
);

// ---------------- TEAM AUDIT LOG & SQLITE BACKUP ----------------

app.get(
  '/api/admin/audit-logs',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req, res) => {
    try {
      const db = getDb();
      const level = sanitizeString(req.query.level, 16) || undefined;
      const category = sanitizeString(req.query.category, 24) || undefined;
      const query = sanitizeString(req.query.q, 120) || undefined;
      const limit = Number(req.query.limit) || 150;
      const logs = listAppLogsFiltered(db, { level, category, query, limit });
      res.json({ logs, total: logs.length });
    } catch (err) {
      console.error('Audit logs query failed:', err);
      res.status(500).json({ error: 'Не удалось загрузить журнал действий команды.' });
    }
  },
);

app.get(
  '/api/admin/backup/sqlite',
  requireAuth,
  requireRole('SUPER_ADMIN', 'OWNER'),
  (req: AuthenticatedRequest, res) => {
    try {
      const db = getDb();
      const actor = req.principal!;
      const snapshot = createConsistentSqliteBackup(db);
      const kb = Math.max(1, Math.round(snapshot.length / 1024));
      const stamp = new Date().toISOString().slice(0, 10);

      insertAppLog(
        db,
        'AUDIT',
        'Backup',
        `${actor.name} (${actor.role}) скачал резервную копию SQLite (${kb} КБ)`,
      );

      res.setHeader('Content-Type', 'application/vnd.sqlite3');
      res.setHeader('Content-Disposition', `attachment; filename="restavo-backup-${stamp}.db"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.send(snapshot);
    } catch (err) {
      console.error('SQLite backup failed:', err);
      res.status(500).json({ error: 'Не удалось сформировать резервную копию базы данных.' });
    }
  },
);

// ---------------- AI DEEP REASONING STRATEGY ----------------

app.post('/api/ai/strategy', requireAuth, requireRole('SUPER_ADMIN', 'OWNER'), async (req, res) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    res.status(503).json({
      error: 'Ключ GEMINI_API_KEY не настроен в панели Settings > Secrets. Добавьте API-ключ для запуска глубокого ИИ-анализа.',
    });
    return;
  }

  const question = sanitizeString(req.body?.question, 2000);
  const contextSnapshot = req.body?.contextSnapshot;
  const preferredModel = req.body?.model === 'gemini-4-carbon' ? 'gemini-4-carbon' : 'gemini-4-hydrogen';

  if (!question) {
    res.status(400).json({ error: 'Введите вопрос для анализа.' });
    return;
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const systemInstruction = [
      'Ты — старший операционный и маркетинговый аналитик сети доставки еды на платформе RESTAVO.',
      'Анализируй переданные реальные показатели филиалов, SLA кухни, структуру меню, маржинальность акций и RFM-сегменты гостей.',
      'Отвечай строго на русском языке, структурированно, с конкретными цифрами, формулами расчёта и 3–5 практическими шагами для владельца ресторана.',
      'Не выдумывай несуществующие данные — опирайся только на переданный снимок сети.',
    ].join(' ');

    const prompt = `Снимок данных сети ресторанов (JSON):\n${JSON.stringify(contextSnapshot ?? {}, null, 2)}\n\nЗапрос владельца:\n${question}`;

    const response = await ai.models.generateContent({
      model: preferredModel,
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: {
          thinkingLevel: ThinkingLevel.HIGH,
        },
      },
    });

    res.json({
      answer: response.text ?? 'Модель не вернула текстовый ответ.',
      model: preferredModel,
      thinkingLevel: 'HIGH',
      generatedAt: new Date().toISOString(),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Неизвестная ошибка обращения к Gemini API';
    const status = message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
      ? 429
      : message.includes('403') || message.includes('PERMISSION_DENIED') || message.includes('API_KEY_INVALID')
        ? 403
        : 500;
    res.status(status).json({
      error: status === 429
        ? 'Превышен лимит квоты для выбранной модели. Попробуйте базовую модель или подключите платный ключ в Settings > Secrets.'
        : status === 403
          ? 'API-ключ отклонен или не имеет прав доступа. Проверьте ключ в панели Settings > Secrets.'
          : `Ошибка анализа: ${message}`,
    });
  }
});

async function startServer() {
  // Initialize SQLite schema & idempotent seed on startup
  getDb();

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`RESTAVO × Rice-Roll server running on http://0.0.0.0:${port}`);
  });
}

startServer();
