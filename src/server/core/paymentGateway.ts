import crypto from 'node:crypto';
import type {
  FulfillmentType,
  OnlinePaymentProvider,
  OrderSourceChannel,
  PaymentAccountHealthStatus,
  PaymentAccountMode,
  PaymentAccountRecord,
  PaymentMethod,
  PaymentMethodRule,
  PaymentMethodsConfig,
  PaymentWebhookLogRecord,
  PaymentWebhookOutcome,
  RefundOperationItemInput,
  RefundOperationRecord,
  RefundOperationStatus,
  RfmSegment,
} from '../../types/domain.ts';
import type { PgDatabase, PgQueryExecutor } from '../pg/client.ts';
import {
  deleteVaultSecret,
  maskSecretPreview,
  readVaultSecret,
  upsertVaultSecret,
} from './secretVault.ts';

const VALID_METHODS: PaymentMethod[] = [
  'online_tbank_sbp',
  'online_yookassa',
  'cash',
  'card_courier',
  'transfer',
];

const VALID_FULFILLMENTS: FulfillmentType[] = ['delivery', 'pickup'];
const VALID_CHANNELS: OrderSourceChannel[] = [
  'web',
  'pwa',
  'tma',
  'manual_operator',
  'sandbox_preview',
];

export const DEFAULT_PAYMENT_METHODS_CONFIG: PaymentMethodsConfig = {
  allowPartialRefunds: true,
  defaultRefundReasonCode: 'customer_request',
  refundReasons: [
    { code: 'customer_request', label: 'Запрос гостя / отмена заказа', requiresComment: false },
    { code: 'quality_issue', label: 'Замечание по качеству блюда', requiresComment: true },
    { code: 'late_delivery', label: 'Опоздание доставки', requiresComment: false },
    { code: 'missing_item', label: 'Недовложение позиции', requiresComment: true },
    { code: 'duplicate_charge', label: 'Повторное списание / ошибка оплаты', requiresComment: true },
    { code: 'operator_refund', label: 'Коррекция состава заказа оператором', requiresComment: false },
  ],
  rules: [
    {
      method: 'online_tbank_sbp',
      enabled: true,
      label: 'Т-Банк / СБП онлайн',
      description: 'Мгновенная оплата по СБП или банковской картой',
      icon: 'qr',
      sortOrder: 10,
      isDefault: true,
      prepaymentRequired: false,
      allowedFulfillments: ['delivery', 'pickup'],
      allowPreorder: true,
      allowedChannels: ['web', 'pwa', 'tma', 'manual_operator', 'sandbox_preview'],
      allowedZoneIds: [],
      allowedSegments: [],
      excludedCategoryIds: [],
      branchOverrides: [],
    },
    {
      method: 'online_yookassa',
      enabled: true,
      label: 'ЮKassa (Карта / SberPay)',
      description: 'Банковские карты МИР, Visa, MasterCard и SberPay',
      icon: 'card',
      sortOrder: 20,
      isDefault: false,
      prepaymentRequired: false,
      allowedFulfillments: ['delivery', 'pickup'],
      allowPreorder: true,
      allowedChannels: ['web', 'pwa', 'tma', 'manual_operator', 'sandbox_preview'],
      allowedZoneIds: [],
      allowedSegments: [],
      excludedCategoryIds: [],
      branchOverrides: [],
    },
    {
      method: 'cash',
      enabled: true,
      label: 'Наличными при получении',
      description: 'Оплата курьеру или на кассе самовывоза',
      icon: 'cash',
      sortOrder: 30,
      isDefault: false,
      prepaymentRequired: false,
      allowedFulfillments: ['delivery', 'pickup'],
      allowPreorder: true,
      allowedChannels: ['web', 'pwa', 'tma', 'manual_operator', 'sandbox_preview'],
      allowedZoneIds: [],
      allowedSegments: [],
      excludedCategoryIds: [],
      branchOverrides: [],
    },
    {
      method: 'card_courier',
      enabled: true,
      label: 'Картой курьеру / терминал',
      description: 'Оплата банковской картой через переносной терминал',
      icon: 'terminal',
      sortOrder: 40,
      isDefault: false,
      prepaymentRequired: false,
      allowedFulfillments: ['delivery', 'pickup'],
      allowPreorder: true,
      allowedChannels: ['web', 'pwa', 'tma', 'manual_operator', 'sandbox_preview'],
      allowedZoneIds: [],
      allowedSegments: [],
      excludedCategoryIds: [],
      branchOverrides: [],
    },
    {
      method: 'transfer',
      enabled: false,
      label: 'Перевод по реквизитам',
      description: 'Для корпоративных и ручных заказов',
      icon: 'bank',
      sortOrder: 50,
      isDefault: false,
      prepaymentRequired: false,
      allowedFulfillments: ['delivery', 'pickup'],
      allowPreorder: true,
      allowedChannels: ['manual_operator'],
      allowedZoneIds: [],
      allowedSegments: [],
      excludedCategoryIds: [],
      branchOverrides: [],
    },
  ],
};

export function normalizePaymentMethodsConfig(raw?: Partial<PaymentMethodsConfig> | null): PaymentMethodsConfig {
  const input = raw ?? {};
  const rawRules = Array.isArray(input.rules) && input.rules.length > 0 ? input.rules : DEFAULT_PAYMENT_METHODS_CONFIG.rules;
  const byMethod = new Map<PaymentMethod, PaymentMethodRule>();

  for (const def of DEFAULT_PAYMENT_METHODS_CONFIG.rules) {
    byMethod.set(def.method, { ...def, branchOverrides: [...def.branchOverrides] });
  }

  for (const item of rawRules) {
    if (!item || !VALID_METHODS.includes(item.method)) continue;
    const def = byMethod.get(item.method)!;
    byMethod.set(item.method, {
      method: item.method,
      enabled: typeof item.enabled === 'boolean' ? item.enabled : def.enabled,
      label: typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 80) : def.label,
      description: typeof item.description === 'string' ? item.description.trim().slice(0, 180) : def.description,
      icon: typeof item.icon === 'string' && item.icon.trim() ? item.icon.trim().slice(0, 40) : def.icon,
      sortOrder: typeof item.sortOrder === 'number' && Number.isFinite(item.sortOrder) ? Math.round(item.sortOrder) : def.sortOrder,
      isDefault: typeof item.isDefault === 'boolean' ? item.isDefault : def.isDefault,
      prepaymentRequired: typeof item.prepaymentRequired === 'boolean' ? item.prepaymentRequired : def.prepaymentRequired,
      allowedFulfillments: Array.isArray(item.allowedFulfillments) && item.allowedFulfillments.length > 0
        ? item.allowedFulfillments.filter((f): f is FulfillmentType => VALID_FULFILLMENTS.includes(f))
        : def.allowedFulfillments,
      allowPreorder: typeof item.allowPreorder === 'boolean' ? item.allowPreorder : def.allowPreorder,
      allowedChannels: Array.isArray(item.allowedChannels) && item.allowedChannels.length > 0
        ? item.allowedChannels.filter((c): c is OrderSourceChannel => VALID_CHANNELS.includes(c))
        : def.allowedChannels,
      minOrderRub: typeof item.minOrderRub === 'number' && item.minOrderRub >= 0 ? Math.round(item.minOrderRub) : undefined,
      maxOrderRub: typeof item.maxOrderRub === 'number' && item.maxOrderRub > 0 ? Math.round(item.maxOrderRub) : undefined,
      allowedZoneIds: Array.isArray(item.allowedZoneIds) ? item.allowedZoneIds.map((z) => String(z).trim()).filter(Boolean) : [],
      allowedSegments: Array.isArray(item.allowedSegments) ? item.allowedSegments : [],
      excludedCategoryIds: Array.isArray(item.excludedCategoryIds) ? item.excludedCategoryIds.map((c) => String(c).trim()).filter(Boolean) : [],
      branchOverrides: Array.isArray(item.branchOverrides)
        ? item.branchOverrides
            .filter((o) => o && typeof o.branchId === 'string' && o.branchId.trim())
            .map((o) => ({
              branchId: o.branchId.trim(),
              enabled: typeof o.enabled === 'boolean' ? o.enabled : undefined,
              isDefault: typeof o.isDefault === 'boolean' ? o.isDefault : undefined,
              minOrderRub: typeof o.minOrderRub === 'number' && o.minOrderRub >= 0 ? Math.round(o.minOrderRub) : undefined,
              maxOrderRub: typeof o.maxOrderRub === 'number' && o.maxOrderRub > 0 ? Math.round(o.maxOrderRub) : undefined,
            }))
        : [],
    });
  }

  const rules = Array.from(byMethod.values()).sort((a, b) => a.sortOrder - b.sortOrder);
  const refundReasons =
    Array.isArray(input.refundReasons) && input.refundReasons.length > 0
      ? input.refundReasons
          .filter((r) => r && typeof r.code === 'string' && r.code.trim() && typeof r.label === 'string' && r.label.trim())
          .map((r) => ({
            code: r.code.trim().slice(0, 40),
            label: r.label.trim().slice(0, 120),
            requiresComment: Boolean(r.requiresComment),
          }))
      : DEFAULT_PAYMENT_METHODS_CONFIG.refundReasons;

  return {
    rules,
    refundReasons,
    allowPartialRefunds: typeof input.allowPartialRefunds === 'boolean' ? input.allowPartialRefunds : true,
    defaultRefundReasonCode:
      typeof input.defaultRefundReasonCode === 'string' && input.defaultRefundReasonCode.trim()
        ? input.defaultRefundReasonCode.trim()
        : refundReasons[0]?.code ?? 'customer_request',
    updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : undefined,
  };
}

export interface PaymentMethodEvaluationContext {
  branchId: string;
  fulfillment: FulfillmentType;
  isPreorder: boolean;
  sourceChannel: OrderSourceChannel;
  totalRub: number;
  zoneId?: string | null;
  customerSegment?: RfmSegment | null;
  categoryIds?: string[];
  branchAllowedMethods?: PaymentMethod[];
}

export interface PaymentMethodEvaluationResult {
  allowedMethods: PaymentMethod[];
  defaultMethod: PaymentMethod;
  rejectedReasons: Partial<Record<PaymentMethod, string>>;
}

export function evaluateAllowedPaymentMethods(
  config: PaymentMethodsConfig,
  ctx: PaymentMethodEvaluationContext,
): PaymentMethodEvaluationResult {
  const allowed: PaymentMethod[] = [];
  const rejectedReasons: Partial<Record<PaymentMethod, string>> = {};
  let defaultCandidate: PaymentMethod | null = null;
  const cartCategories = new Set(ctx.categoryIds ?? []);

  for (const rule of [...config.rules].sort((a, b) => a.sortOrder - b.sortOrder)) {
    const branchOv = rule.branchOverrides.find((o) => o.branchId === ctx.branchId);
    const effectiveEnabled = branchOv?.enabled ?? rule.enabled;

    if (!effectiveEnabled) {
      rejectedReasons[rule.method] = 'Способ оплаты отключён в настройках.';
      continue;
    }

    if (
      ctx.branchAllowedMethods &&
      ctx.branchAllowedMethods.length > 0 &&
      !ctx.branchAllowedMethods.includes(rule.method)
    ) {
      rejectedReasons[rule.method] = 'Способ оплаты недоступен для выбранного филиала.';
      continue;
    }

    if (!rule.allowedFulfillments.includes(ctx.fulfillment)) {
      rejectedReasons[rule.method] =
        ctx.fulfillment === 'delivery'
          ? 'Способ оплаты недоступен для доставки.'
          : 'Способ оплаты недоступен для самовывоза.';
      continue;
    }

    if (ctx.isPreorder && !rule.allowPreorder) {
      rejectedReasons[rule.method] = 'Способ оплаты недоступен для предзаказа.';
      continue;
    }

    if (rule.allowedChannels.length > 0 && !rule.allowedChannels.includes(ctx.sourceChannel)) {
      rejectedReasons[rule.method] = 'Способ оплаты недоступен для данного канала оформления.';
      continue;
    }

    const effectiveMin = branchOv?.minOrderRub ?? rule.minOrderRub;
    const effectiveMax = branchOv?.maxOrderRub ?? rule.maxOrderRub;
    if (typeof effectiveMin === 'number' && ctx.totalRub > 0 && ctx.totalRub < effectiveMin) {
      rejectedReasons[rule.method] = `Доступно при сумме заказа от ${effectiveMin.toLocaleString('ru-RU')} ₽.`;
      continue;
    }
    if (typeof effectiveMax === 'number' && ctx.totalRub > effectiveMax) {
      rejectedReasons[rule.method] = `Доступно при сумме заказа до ${effectiveMax.toLocaleString('ru-RU')} ₽.`;
      continue;
    }

    if (rule.allowedZoneIds.length > 0 && ctx.fulfillment === 'delivery') {
      if (!ctx.zoneId || !rule.allowedZoneIds.includes(ctx.zoneId)) {
        rejectedReasons[rule.method] = 'Способ оплаты недоступен в вашей зоне доставки.';
        continue;
      }
    }

    if (rule.allowedSegments.length > 0) {
      if (!ctx.customerSegment || !rule.allowedSegments.includes(ctx.customerSegment)) {
        rejectedReasons[rule.method] = 'Способ оплаты недоступен для текущего сегмента клиента.';
        continue;
      }
    }

    if (rule.excludedCategoryIds.length > 0 && cartCategories.size > 0) {
      const blockedCat = rule.excludedCategoryIds.find((c) => cartCategories.has(c));
      if (blockedCat) {
        rejectedReasons[rule.method] = 'Способ оплаты недоступен для выбранных категорий блюд.';
        continue;
      }
    }

    allowed.push(rule.method);
    if ((branchOv?.isDefault ?? rule.isDefault) && !defaultCandidate) {
      defaultCandidate = rule.method;
    }
  }

  return {
    allowedMethods: allowed,
    defaultMethod: defaultCandidate ?? allowed[0] ?? 'cash',
    rejectedReasons,
  };
}

// ---------------- PAYMENT ACCOUNTS REGISTRY (MULTI-ACCOUNT + VAULT) ----------------

function mapPaymentAccountRow(r: Record<string, unknown>): PaymentAccountRecord {
  let branchIds: string[] = [];
  try {
    const parsed = JSON.parse(String(r.branch_ids_json ?? '[]'));
    if (Array.isArray(parsed)) branchIds = parsed.map((b) => String(b));
  } catch {
    branchIds = [];
  }
  return {
    id: String(r.id),
    provider: String(r.provider) as OnlinePaymentProvider,
    label: String(r.label),
    mode: (String(r.mode) === 'live' ? 'live' : 'test') as PaymentAccountMode,
    enabled: Boolean(r.enabled),
    priority: Number(r.priority ?? 100),
    branchIds,
    apiBaseUrl: r.api_base_url ? String(r.api_base_url) : undefined,
    shopId: r.shop_id ? String(r.shop_id) : undefined,
    terminalKey: r.terminal_key ? String(r.terminal_key) : undefined,
    secretConfigured: Boolean(r.secret_configured),
    secretMasked: String(r.secret_masked ?? ''),
    healthStatus: String(r.health_status ?? 'untested') as PaymentAccountHealthStatus,
    lastHealthCheckAt: r.last_health_check_at ? String(r.last_health_check_at) : undefined,
    lastHealthError: r.last_health_error ? String(r.last_health_error) : undefined,
    createdAtMs: Number(r.created_at_ms),
    updatedAtMs: Number(r.updated_at_ms),
  };
}

export async function listPaymentAccounts(db: PgQueryExecutor): Promise<PaymentAccountRecord[]> {
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM payment_accounts ORDER BY priority DESC, created_at_ms ASC',
  );
  return res.rows.map(mapPaymentAccountRow);
}

export async function getPaymentAccountById(
  db: PgQueryExecutor,
  id: string,
): Promise<PaymentAccountRecord | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM payment_accounts WHERE id = $1',
    [id],
  );
  return row ? mapPaymentAccountRow(row) : null;
}

export async function upsertPaymentAccount(
  db: PgQueryExecutor,
  input: {
    id?: string;
    provider: OnlinePaymentProvider;
    label: string;
    mode: PaymentAccountMode;
    enabled: boolean;
    priority: number;
    branchIds: string[];
    apiBaseUrl?: string;
    shopId?: string;
    terminalKey?: string;
    secretValue?: string;
  },
  actor: { actorId: string; actorName: string },
): Promise<PaymentAccountRecord> {
  const existing = input.id ? await getPaymentAccountById(db, input.id) : null;
  const id = existing?.id ?? input.id ?? `pacc-${input.provider === 'yookassa' ? 'yk' : 'tb'}-${crypto.randomUUID().slice(0, 8)}`;
  const nowMs = Date.now();
  const secretKeyName = input.provider === 'yookassa' ? 'secretKey' : 'password';

  let secretConfigured = existing?.secretConfigured ?? false;
  let secretMasked = existing?.secretMasked ?? '';

  if (input.secretValue && input.secretValue.trim()) {
    const cleanSecret = input.secretValue.trim();
    await upsertVaultSecret(db, {
      scope: 'payment_account',
      provider: id,
      secretKey: secretKeyName,
      plaintext: cleanSecret,
      actorId: actor.actorId,
      actorName: actor.actorName,
    });
    secretConfigured = true;
    secretMasked = maskSecretPreview(cleanSecret);
  }

  const normalizedBaseUrl = (input.apiBaseUrl ?? '').trim().replace(/\/+$/, '');
  const cleanShopId = (input.shopId ?? existing?.shopId ?? '').trim();
  const cleanTerminalKey = (input.terminalKey ?? existing?.terminalKey ?? '').trim();

  if (existing) {
    await db.query(
      `UPDATE payment_accounts
       SET provider = $1,
           label = $2,
           mode = $3,
           enabled = $4,
           priority = $5,
           branch_ids_json = $6,
           api_base_url = $7,
           shop_id = $8,
           terminal_key = $9,
           secret_configured = $10,
           secret_masked = $11,
           updated_at_ms = $12
       WHERE id = $13`,
      [
        input.provider,
        input.label.trim(),
        input.mode,
        input.enabled,
        Math.round(input.priority),
        JSON.stringify(input.branchIds),
        normalizedBaseUrl,
        cleanShopId,
        cleanTerminalKey,
        secretConfigured,
        secretMasked,
        nowMs,
        id,
      ],
    );
  } else {
    await db.query(
      `INSERT INTO payment_accounts (
        id, provider, label, mode, enabled, priority, branch_ids_json,
        api_base_url, shop_id, terminal_key, secret_configured, secret_masked,
        health_status, last_health_check_at, last_health_error, created_at_ms, updated_at_ms
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'untested',NULL,'',$13,$13)`,
      [
        id,
        input.provider,
        input.label.trim(),
        input.mode,
        input.enabled,
        Math.round(input.priority),
        JSON.stringify(input.branchIds),
        normalizedBaseUrl,
        cleanShopId,
        cleanTerminalKey,
        secretConfigured,
        secretMasked,
        nowMs,
      ],
    );
  }

  return (await getPaymentAccountById(db, id))!;
}

export async function deletePaymentAccount(
  db: PgQueryExecutor,
  id: string,
  actor: { actorId: string; actorName: string },
): Promise<boolean> {
  const existing = await getPaymentAccountById(db, id);
  if (!existing) return false;
  const secretKeyName = existing.provider === 'yookassa' ? 'secretKey' : 'password';
  await deleteVaultSecret(db, {
    scope: 'payment_account',
    provider: id,
    secretKey: secretKeyName,
    actorId: actor.actorId,
    actorName: actor.actorName,
  });
  await db.query('DELETE FROM payment_accounts WHERE id = $1', [id]);
  return true;
}

export async function updatePaymentAccountHealth(
  db: PgQueryExecutor,
  id: string,
  healthStatus: PaymentAccountHealthStatus,
  lastHealthError = '',
): Promise<PaymentAccountRecord | null> {
  await db.query(
    `UPDATE payment_accounts
     SET health_status = $1,
         last_health_check_at = $2,
         last_health_error = $3,
         updated_at_ms = $4
     WHERE id = $5`,
    [healthStatus, new Date().toISOString(), lastHealthError.slice(0, 400), Date.now(), id],
  );
  return getPaymentAccountById(db, id);
}

export interface ResolvedPaymentAccountCredentials {
  accountId: string;
  provider: OnlinePaymentProvider;
  label: string;
  mode: PaymentAccountMode;
  apiBaseUrl: string;
  shopId: string;
  terminalKey: string;
  secret: string;
}

export async function readPaymentAccountCredentials(
  db: PgQueryExecutor,
  account: PaymentAccountRecord,
): Promise<ResolvedPaymentAccountCredentials | null> {
  if (!account.secretConfigured) return null;
  const secretKeyName = account.provider === 'yookassa' ? 'secretKey' : 'password';
  const secretEntry = await readVaultSecret(db, 'payment_account', account.id, secretKeyName);
  if (!secretEntry?.plaintext) return null;

  const defaultBase =
    account.provider === 'yookassa'
      ? 'https://api.yookassa.ru'
      : 'https://securepay.tinkoff.ru';

  return {
    accountId: account.id,
    provider: account.provider,
    label: account.label,
    mode: account.mode,
    apiBaseUrl: (account.apiBaseUrl || defaultBase).replace(/\/+$/, ''),
    shopId: account.shopId ?? '',
    terminalKey: account.terminalKey ?? '',
    secret: secretEntry.plaintext,
  };
}

export async function resolvePaymentAccountForBranch(
  db: PgQueryExecutor,
  provider: OnlinePaymentProvider,
  branchId: string,
): Promise<ResolvedPaymentAccountCredentials | null> {
  const accounts = await listPaymentAccounts(db);
  const candidates = accounts.filter(
    (a) =>
      a.provider === provider &&
      a.enabled &&
      a.secretConfigured &&
      (provider === 'yookassa' ? Boolean(a.shopId) : Boolean(a.terminalKey)),
  );

  // Branch-specific accounts take precedence over global (branchIds.length === 0) accounts
  const branchSpecific = candidates.filter((a) => a.branchIds.includes(branchId));
  const globalFallback = candidates.filter((a) => a.branchIds.length === 0);

  for (const acc of [...branchSpecific, ...globalFallback]) {
    const creds = await readPaymentAccountCredentials(db, acc);
    if (creds) return creds;
  }
  return null;
}

export async function resolvePaymentAccountByIdOrTerminal(
  db: PgQueryExecutor,
  opts: { accountId?: string; provider: OnlinePaymentProvider; terminalKey?: string; branchId?: string },
): Promise<ResolvedPaymentAccountCredentials | null> {
  if (opts.accountId) {
    const acc = await getPaymentAccountById(db, opts.accountId);
    if (acc && acc.provider === opts.provider) {
      const creds = await readPaymentAccountCredentials(db, acc);
      if (creds) return creds;
    }
  }
  if (opts.terminalKey && opts.provider === 'tbank_sbp') {
    const accounts = await listPaymentAccounts(db);
    const matched = accounts.find(
      (a) => a.provider === 'tbank_sbp' && a.terminalKey === opts.terminalKey && a.secretConfigured,
    );
    if (matched) {
      const creds = await readPaymentAccountCredentials(db, matched);
      if (creds) return creds;
    }
  }
  if (opts.branchId) {
    return resolvePaymentAccountForBranch(db, opts.provider, opts.branchId);
  }
  return null;
}

// ---------------- PAYMENT WEBHOOKS LOG (ARC-114) ----------------

function mapWebhookLogRow(r: Record<string, unknown>): PaymentWebhookLogRecord {
  return {
    id: String(r.id),
    provider: String(r.provider),
    accountId: r.account_id ? String(r.account_id) : undefined,
    eventKey: String(r.event_key),
    externalPaymentId: String(r.external_payment_id ?? ''),
    orderId: r.order_id ? String(r.order_id) : undefined,
    orderNumber: r.order_number ? String(r.order_number) : undefined,
    providerStatus: String(r.provider_status ?? ''),
    amountRub: r.amount_rub !== null && r.amount_rub !== undefined ? Number(r.amount_rub) : undefined,
    currency: String(r.currency ?? 'RUB'),
    outcome: String(r.outcome) as PaymentWebhookOutcome,
    reason: String(r.reason ?? ''),
    ipAddress: String(r.ip_address ?? ''),
    createdAt: String(r.created_at),
    createdAtMs: Number(r.created_at_ms),
  };
}

export async function recordPaymentWebhookLog(
  db: PgQueryExecutor,
  entry: {
    provider: string;
    accountId?: string | null;
    eventKey: string;
    externalPaymentId?: string;
    orderId?: string | null;
    orderNumber?: string | null;
    providerStatus?: string;
    amountRub?: number | null;
    currency?: string;
    outcome: PaymentWebhookOutcome;
    reason?: string;
    payload?: unknown;
    ipAddress?: string;
  },
): Promise<PaymentWebhookLogRecord> {
  const id = `whlog-${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date();
  const createdAt = now.toISOString();
  const createdAtMs = now.getTime();
  let payloadJson = '{}';
  try {
    payloadJson = JSON.stringify(entry.payload ?? {}).slice(0, 4000);
  } catch {
    payloadJson = '{}';
  }

  await db.query(
    `INSERT INTO payment_webhooks_log (
      id, provider, account_id, event_key, external_payment_id, order_id, order_number,
      provider_status, amount_rub, currency, outcome, reason, payload_json, ip_address,
      created_at, created_at_ms
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [
      id,
      entry.provider,
      entry.accountId ?? null,
      entry.eventKey.slice(0, 160),
      (entry.externalPaymentId ?? '').slice(0, 120),
      entry.orderId ?? null,
      entry.orderNumber ?? null,
      (entry.providerStatus ?? '').slice(0, 64),
      typeof entry.amountRub === 'number' && Number.isFinite(entry.amountRub) ? entry.amountRub : null,
      (entry.currency ?? 'RUB').slice(0, 16),
      entry.outcome,
      (entry.reason ?? '').slice(0, 320),
      payloadJson,
      (entry.ipAddress ?? '').slice(0, 64),
      createdAt,
      createdAtMs,
    ],
  );

  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM payment_webhooks_log WHERE id = $1',
    [id],
  );
  return mapWebhookLogRow(row!);
}

export async function listPaymentWebhookLogs(
  db: PgQueryExecutor,
  limit = 100,
): Promise<PaymentWebhookLogRecord[]> {
  const safeLimit = Math.max(1, Math.min(500, Math.round(limit)));
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM payment_webhooks_log ORDER BY created_at_ms DESC LIMIT $1',
    [safeLimit],
  );
  return res.rows.map(mapWebhookLogRow);
}

// ---------------- REFUND OPERATIONS LEDGER (ARC-109) ----------------

function mapRefundOperationRow(r: Record<string, unknown>): RefundOperationRecord {
  let items: RefundOperationItemInput[] = [];
  try {
    const parsed = JSON.parse(String(r.items_json ?? '[]'));
    if (Array.isArray(parsed)) items = parsed as RefundOperationItemInput[];
  } catch {
    items = [];
  }
  return {
    id: String(r.id),
    orderId: String(r.order_id),
    orderNumber: String(r.order_number),
    paymentId: r.payment_id ? String(r.payment_id) : '',
    accountId: r.account_id ? String(r.account_id) : undefined,
    provider: String(r.provider) as RefundOperationRecord['provider'],
    mode: String(r.mode) as RefundOperationRecord['mode'],
    idempotencyKey: String(r.idempotency_key),
    amountRub: Number(r.amount_rub),
    currency: String(r.currency ?? 'RUB'),
    reasonCode: String(r.reason_code ?? 'operator_refund'),
    reason: String(r.reason ?? ''),
    items,
    status: String(r.status) as RefundOperationStatus,
    externalRefundId: r.external_refund_id ? String(r.external_refund_id) : undefined,
    providerHttpStatus:
      r.provider_http_status !== null && r.provider_http_status !== undefined
        ? Number(r.provider_http_status)
        : undefined,
    providerError: r.provider_error ? String(r.provider_error) : undefined,
    bonusRestored: Number(r.bonus_restored ?? 0),
    cashbackReversed: Number(r.cashback_reversed ?? 0),
    discountAdjusted: Number(r.discount_adjusted ?? 0),
    actorName: String(r.actor_name),
    createdAt: String(r.created_at),
    createdAtMs: Number(r.created_at_ms),
    updatedAtMs: Number(r.updated_at_ms),
  };
}

export async function listRefundOperations(
  db: PgQueryExecutor,
  opts?: { orderId?: string; limit?: number },
): Promise<RefundOperationRecord[]> {
  const safeLimit = Math.max(1, Math.min(500, Math.round(opts?.limit ?? 100)));
  if (opts?.orderId) {
    const res = await db.query<Record<string, unknown>>(
      'SELECT * FROM refund_operations WHERE order_id = $1 ORDER BY created_at_ms DESC LIMIT $2',
      [opts.orderId, safeLimit],
    );
    return res.rows.map(mapRefundOperationRow);
  }
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM refund_operations ORDER BY created_at_ms DESC LIMIT $1',
    [safeLimit],
  );
  return res.rows.map(mapRefundOperationRow);
}

export async function getRefundOperationById(
  db: PgQueryExecutor,
  id: string,
): Promise<RefundOperationRecord | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM refund_operations WHERE id = $1',
    [id],
  );
  return row ? mapRefundOperationRow(row) : null;
}

export type ReserveRefundResult =
  | { ok: true; operation: RefundOperationRecord; remainingAfterReserve: number; confirmedPaidAmount: number }
  | { ok: false; code: 'PAYMENT_NOT_PAID' | 'REFUND_EXCEEDS_PAID_AMOUNT' | 'INVALID_AMOUNT'; message: string; availableRub: number; confirmedPaidAmount: number };

export async function reserveRefundOperationTx(
  db: PgDatabase,
  input: {
    orderId: string;
    orderNumber: string;
    paymentId: string | null;
    accountId?: string | null;
    provider: OnlinePaymentProvider | 'offline';
    mode: 'live' | 'test' | 'sandbox';
    amountRub: number;
    currency?: string;
    reasonCode: string;
    reason: string;
    items?: RefundOperationItemInput[];
    actorName: string;
    refundOperationId?: string;
  },
): Promise<ReserveRefundResult> {
  const requested = Math.round(input.amountRub * 100) / 100;
  if (!Number.isFinite(requested) || requested <= 0) {
    return {
      ok: false,
      code: 'INVALID_AMOUNT',
      message: 'Сумма возврата должна быть больше 0 ₽.',
      availableRub: 0,
      confirmedPaidAmount: 0,
    };
  }

  return db.transaction(async (tx): Promise<ReserveRefundResult> => {
    let confirmedPaidAmount = 0;
    let reservedSum = 0;

    if (input.provider === 'offline') {
      // Lock the order row to guarantee strict transactional cap on concurrent offline/manual refunds
      const ordRow = await tx.queryOne<Record<string, unknown>>(
        'SELECT id, total, payment_status, payment_method FROM orders WHERE id = $1 FOR UPDATE',
        [input.orderId],
      );
      if (!ordRow) {
        return {
          ok: false,
          code: 'PAYMENT_NOT_PAID',
          message: 'Заказ для возврата не найден.',
          availableRub: 0,
          confirmedPaidAmount: 0,
        };
      }
      const ordPayStatus = String(ordRow.payment_status ?? '');
      const ordMethod = String(ordRow.payment_method ?? '');
      const isOfflineMethod =
        ordMethod === 'cash' || ordMethod === 'card_courier' || ordMethod === 'transfer';
      if (
        ordPayStatus !== 'paid' &&
        ordPayStatus !== 'partially_refunded' &&
        !(isOfflineMethod && ordPayStatus === 'pending')
      ) {
        return {
          ok: false,
          code: 'PAYMENT_NOT_PAID',
          message: `Возврат невозможен для заказа в статусе оплаты «${ordPayStatus}».`,
          availableRub: 0,
          confirmedPaidAmount: Number(ordRow.total ?? 0),
        };
      }
      confirmedPaidAmount = Number(ordRow.total ?? 0);
      const aggRow = await tx.queryOne<{ reserved_sum: string | number }>(
        `SELECT COALESCE(SUM(amount_rub), 0) AS reserved_sum
         FROM refund_operations
         WHERE order_id = $1 AND status IN ('succeeded', 'pending', 'unknown')`,
        [input.orderId],
      );
      reservedSum = Number(aggRow?.reserved_sum ?? 0);
    } else {
      // Lock the payment row to guarantee strict transactional cap on concurrent partial refunds
      const payRow = await tx.queryOne<Record<string, unknown>>(
        'SELECT id, amount, status FROM payments WHERE id = $1 FOR UPDATE',
        [input.paymentId],
      );
      if (!payRow) {
        return {
          ok: false,
          code: 'PAYMENT_NOT_PAID',
          message: 'Платёж для возврата не найден.',
          availableRub: 0,
          confirmedPaidAmount: 0,
        };
      }

      const payStatus = String(payRow.status);
      confirmedPaidAmount = Number(payRow.amount ?? 0);
      if (payStatus !== 'paid' && payStatus !== 'partially_refunded') {
        return {
          ok: false,
          code: 'PAYMENT_NOT_PAID',
          message: `Возврат невозможен для платежа в статусе «${payStatus}» (требуется подтверждённая оплата).`,
          availableRub: 0,
          confirmedPaidAmount,
        };
      }

      const aggRow = await tx.queryOne<{ reserved_sum: string | number }>(
        `SELECT COALESCE(SUM(amount_rub), 0) AS reserved_sum
         FROM refund_operations
         WHERE payment_id = $1 AND status IN ('succeeded', 'pending', 'unknown')`,
        [input.paymentId],
      );
      reservedSum = Number(aggRow?.reserved_sum ?? 0);
    }

    const availableRub = Math.max(0, Math.round((confirmedPaidAmount - reservedSum) * 100) / 100);

    if (requested > availableRub + 0.001) {
      return {
        ok: false,
        code: 'REFUND_EXCEEDS_PAID_AMOUNT',
        message: `Запрошенная сумма возврата (${requested.toLocaleString('ru-RU')} ₽) превышает доступный остаток подтверждённой оплаты (${availableRub.toLocaleString('ru-RU')} ₽ из ${confirmedPaidAmount.toLocaleString('ru-RU')} ₽).`,
        availableRub,
        confirmedPaidAmount,
      };
    }

    const opId = input.refundOperationId ?? `rfop-${crypto.randomUUID().slice(0, 12)}`;
    // Strictly deterministic Idempotence-Key derived from refundOperationId — NEVER Date.now()!
    const idempotencyKey = `rfnd-${opId}`;
    const now = new Date();
    const nowMs = now.getTime();

    await tx.query(
      `INSERT INTO refund_operations (
        id, order_id, order_number, payment_id, account_id, provider, mode, idempotency_key,
        amount_rub, currency, reason_code, reason, items_json, status,
        bonus_restored, cashback_reversed, discount_adjusted, actor_name,
        created_at, created_at_ms, updated_at_ms
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'pending',0,0,0,$14,$15,$16,$16)`,
      [
        opId,
        input.orderId,
        input.orderNumber,
        input.provider === 'offline' ? null : input.paymentId,
        input.accountId ?? null,
        input.provider,
        input.mode,
        idempotencyKey,
        requested,
        input.currency ?? 'RUB',
        input.reasonCode.slice(0, 40),
        input.reason.slice(0, 320),
        JSON.stringify(input.items ?? []),
        input.actorName.slice(0, 100),
        now.toISOString(),
        nowMs,
      ],
    );

    const inserted = await tx.queryOne<Record<string, unknown>>(
      'SELECT * FROM refund_operations WHERE id = $1',
      [opId],
    );

    return {
      ok: true,
      operation: mapRefundOperationRow(inserted!),
      remainingAfterReserve: Math.max(0, Math.round((availableRub - requested) * 100) / 100),
      confirmedPaidAmount,
    };
  });
}

export async function finalizeRefundOperation(
  db: PgQueryExecutor,
  refundOpId: string,
  patch: {
    status: RefundOperationStatus;
    externalRefundId?: string | null;
    providerHttpStatus?: number | null;
    providerError?: string;
    bonusRestored?: number;
    cashbackReversed?: number;
    discountAdjusted?: number;
  },
): Promise<RefundOperationRecord | null> {
  await db.query(
    `UPDATE refund_operations
     SET status = $1,
         external_refund_id = COALESCE($2, external_refund_id),
         provider_http_status = COALESCE($3, provider_http_status),
         provider_error = $4,
         bonus_restored = COALESCE($5, bonus_restored),
         cashback_reversed = COALESCE($6, cashback_reversed),
         discount_adjusted = COALESCE($7, discount_adjusted),
         updated_at_ms = $8
     WHERE id = $9`,
    [
      patch.status,
      patch.externalRefundId ?? null,
      patch.providerHttpStatus ?? null,
      (patch.providerError ?? '').slice(0, 400),
      patch.bonusRestored ?? null,
      patch.cashbackReversed ?? null,
      patch.discountAdjusted ?? null,
      Date.now(),
      refundOpId,
    ],
  );
  return getRefundOperationById(db, refundOpId);
}
