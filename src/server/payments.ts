import crypto from 'node:crypto';
import type {
  OnlinePaymentProvider,
  Order,
  PaymentAccountRecord,
  PaymentReconcileResult,
  PaymentSessionInfo,
  PaymentStatus,
  RefundOperationItemInput,
  RefundOperationRecord,
} from '../types/domain.ts';
import type { PgDatabase } from './pg/client.ts';
import {
  applyProportionalRefundAdjustments,
  getOrderById,
  getPaymentById,
  getPaymentByOrderId,
  insertAppLog,
  insertPaymentRecord,
  listBranches,
  listPendingOrUnknownPayments,
  updateOrderPaymentStatus,
  updatePaymentGatewayFields,
} from './db.ts';
import { getRuntimeIntegrationSecret } from './integrations.ts';
import {
  finalizeRefundOperation,
  getPaymentAccountById,
  listPaymentAccounts,
  readPaymentAccountCredentials,
  reserveRefundOperationTx,
  resolvePaymentAccountByIdOrTerminal,
  resolvePaymentAccountForBranch,
  updatePaymentAccountHealth,
  type ResolvedPaymentAccountCredentials,
} from './core/paymentGateway.ts';
import { enqueueJob } from './core/jobQueue.ts';
import { sseHub } from './sseHub.ts';
import { sendOrderToBranchTelegram } from './telegram.ts';

const GATEWAY_TIMEOUT_MS = Number(process.env.RESTAVO_PAYMENT_TIMEOUT_MS || 10_000);

function readCleanEnv(name: string): string {
  if (name === 'TBANK_TERMINAL_KEY') return getRuntimeIntegrationSecret('tbank', 'terminalKey');
  if (name === 'TBANK_PASSWORD') return getRuntimeIntegrationSecret('tbank', 'password');
  if (name === 'YOOKASSA_SHOP_ID') return getRuntimeIntegrationSecret('yookassa', 'shopId');
  if (name === 'YOOKASSA_SECRET_KEY') return getRuntimeIntegrationSecret('yookassa', 'secretKey');
  const raw = (process.env[name] ?? '').trim();
  const unquoted =
    (raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))
      ? raw.slice(1, -1).trim()
      : raw;
  if (!unquoted || unquoted.startsWith('MY_')) return '';
  return unquoted;
}

export function isYookassaConfigured(): boolean {
  return Boolean(readCleanEnv('YOOKASSA_SHOP_ID') && readCleanEnv('YOOKASSA_SECRET_KEY'));
}

export function isTbankConfigured(): boolean {
  return Boolean(readCleanEnv('TBANK_TERMINAL_KEY') && readCleanEnv('TBANK_PASSWORD'));
}

export function isAppUrlConfigured(): boolean {
  const url = readCleanEnv('APP_URL');
  return url.startsWith('https://') || url.startsWith('http://');
}

export function getSafeAppUrl(fallbackOrigin: string): string {
  const envUrl = readCleanEnv('APP_URL');
  if (envUrl.startsWith('https://') || envUrl.startsWith('http://')) {
    return envUrl.replace(/\/+$/, '');
  }
  return fallbackOrigin.replace(/\/+$/, '');
}

function getLegacyCredentials(provider: OnlinePaymentProvider): ResolvedPaymentAccountCredentials | null {
  if (provider === 'yookassa' && isYookassaConfigured()) {
    return {
      accountId: 'legacy-yookassa',
      provider: 'yookassa',
      label: 'ЮKassa (основной из настроек)',
      mode: 'live',
      apiBaseUrl: (process.env.YOOKASSA_API_BASE_URL || 'https://api.yookassa.ru').replace(/\/+$/, ''),
      shopId: readCleanEnv('YOOKASSA_SHOP_ID'),
      terminalKey: '',
      secret: readCleanEnv('YOOKASSA_SECRET_KEY'),
    };
  }
  if (provider === 'tbank_sbp' && isTbankConfigured()) {
    return {
      accountId: 'legacy-tbank',
      provider: 'tbank_sbp',
      label: 'Т-Банк (основной из настроек)',
      mode: 'live',
      apiBaseUrl: (process.env.TBANK_API_BASE_URL || 'https://securepay.tinkoff.ru').replace(/\/+$/, ''),
      shopId: '',
      terminalKey: readCleanEnv('TBANK_TERMINAL_KEY'),
      secret: readCleanEnv('TBANK_PASSWORD'),
    };
  }
  return null;
}

export async function resolveEffectiveGatewayCredentials(
  db: PgDatabase,
  opts: {
    provider: OnlinePaymentProvider;
    branchId?: string;
    accountId?: string;
    terminalKey?: string;
  },
): Promise<ResolvedPaymentAccountCredentials | null> {
  const fromRegistry = await resolvePaymentAccountByIdOrTerminal(db, opts);
  if (fromRegistry) return fromRegistry;
  if (opts.branchId) {
    const byBranch = await resolvePaymentAccountForBranch(db, opts.provider, opts.branchId);
    if (byBranch) return byBranch;
  }
  // If accountId was explicitly set on the payment, do not silently jump to a different account
  if (opts.accountId && !opts.accountId.startsWith('legacy-')) {
    return null;
  }
  return getLegacyCredentials(opts.provider);
}

export async function isProviderConfiguredForBranch(
  db: PgDatabase,
  provider: OnlinePaymentProvider,
  branchId?: string,
): Promise<boolean> {
  const creds = await resolveEffectiveGatewayCredentials(db, { provider, branchId });
  return Boolean(creds);
}

export function isProviderLiveConfigured(provider: OnlinePaymentProvider): boolean {
  return provider === 'yookassa' ? isYookassaConfigured() : isTbankConfigured();
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs?: number,
): Promise<Response> {
  const effectiveTimeout = timeoutMs ?? Number(process.env.RESTAVO_PAYMENT_TIMEOUT_MS || GATEWAY_TIMEOUT_MS || 10_000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(150, effectiveTimeout));
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function computeTbankToken(payload: Record<string, unknown>, password: string): string {
  const entries: Record<string, string> = { Password: password };
  for (const [key, val] of Object.entries(payload)) {
    if (key === 'Token') continue;
    if (val === null || val === undefined) continue;
    if (typeof val === 'object') continue;
    entries[key] = String(val);
  }
  const sortedKeys = Object.keys(entries).sort();
  const concat = sortedKeys.map((k) => entries[k]).join('');
  return crypto.createHash('sha256').update(concat, 'utf8').digest('hex');
}

export function verifyTbankWebhookToken(
  payload: Record<string, unknown>,
  passwordOverride?: string,
): boolean {
  const password = (passwordOverride ?? readCleanEnv('TBANK_PASSWORD')).trim();
  const received = typeof payload.Token === 'string' ? payload.Token.trim().toLowerCase() : '';
  if (!password || !received) return false;
  const expected = computeTbankToken(payload, password).toLowerCase();
  const a = Buffer.from(received, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface VerifiedYookassaPayment {
  status: string;
  paid: boolean;
  amountRub: number;
  currency: string;
  test: boolean;
}

export async function verifyYookassaPaymentWithApi(
  externalPaymentId: string,
  credsOverride?: ResolvedPaymentAccountCredentials | null,
): Promise<VerifiedYookassaPayment | null> {
  const creds = credsOverride ?? getLegacyCredentials('yookassa');
  if (!creds || !creds.shopId || !creds.secret) return null;

  if (!/^[a-zA-Z0-9_-]{4,80}$/.test(externalPaymentId)) {
    return null;
  }

  const authHeader = Buffer.from(`${creds.shopId}:${creds.secret}`).toString('base64');
  try {
    const res = await fetchWithTimeout(`${creds.apiBaseUrl}/v3/payments/${encodeURIComponent(externalPaymentId)}`, {
      method: 'GET',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/json',
      },
    });
    if (!res.ok) return null;

    const data = (await res.json()) as {
      status?: string;
      paid?: boolean;
      test?: boolean;
      amount?: { value?: string; currency?: string };
    };
    return {
      status: String(data.status ?? ''),
      paid: Boolean(data.paid),
      amountRub: Math.round(Number(data.amount?.value ?? 0) * 100) / 100,
      currency: String(data.amount?.currency ?? 'RUB').toUpperCase(),
      test: Boolean(data.test),
    };
  } catch {
    return null;
  }
}

export interface VerifiedTbankPayment {
  success: boolean;
  status: string;
  amountRub: number | null;
  errorCode: string;
  message: string;
}

export async function queryTbankPaymentState(
  externalPaymentId: string,
  credsOverride?: ResolvedPaymentAccountCredentials | null,
): Promise<VerifiedTbankPayment | null> {
  const creds = credsOverride ?? getLegacyCredentials('tbank_sbp');
  if (!creds || !creds.terminalKey || !creds.secret) return null;

  const bodyPayload: Record<string, unknown> = {
    TerminalKey: creds.terminalKey,
    PaymentId: externalPaymentId,
  };
  bodyPayload.Token = computeTbankToken(bodyPayload, creds.secret);

  try {
    const res = await fetchWithTimeout(`${creds.apiBaseUrl}/v2/GetState`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyPayload),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      Success?: boolean;
      Status?: string;
      Amount?: number;
      ErrorCode?: string;
      Message?: string;
    };
    return {
      success: Boolean(data.Success),
      status: String(data.Status ?? ''),
      amountRub: typeof data.Amount === 'number' ? Math.round(data.Amount) / 100 : null,
      errorCode: String(data.ErrorCode ?? ''),
      message: String(data.Message ?? ''),
    };
  } catch {
    return null;
  }
}

export async function testPaymentAccountConnection(
  db: PgDatabase,
  accountId: string,
): Promise<{ ok: boolean; account: PaymentAccountRecord | null; details: string; httpStatus?: number }> {
  const account = await getPaymentAccountById(db, accountId);
  if (!account) {
    return { ok: false, account: null, details: 'Платёжный аккаунт не найден.' };
  }
  const creds = await readPaymentAccountCredentials(db, account);
  if (!creds) {
    const updated = await updatePaymentAccountHealth(db, account.id, 'error', 'Секретный ключ не сохранён в Secret Vault.');
    return { ok: false, account: updated, details: 'Секретный ключ не сохранён в Secret Vault.' };
  }

  try {
    if (creds.provider === 'yookassa') {
      const authHeader = Buffer.from(`${creds.shopId}:${creds.secret}`).toString('base64');
      const res = await fetchWithTimeout(`${creds.apiBaseUrl}/v3/me`, {
        method: 'GET',
        headers: { Authorization: `Basic ${authHeader}`, 'Content-Type': 'application/json' },
      });
      if (res.ok) {
        const updated = await updatePaymentAccountHealth(db, account.id, 'ok', '');
        return { ok: true, account: updated, details: `Соединение с ЮKassa успешно (HTTP ${res.status}).`, httpStatus: res.status };
      }
      const errBody = (await res.text().catch(() => '')).slice(0, 180);
      const msg = `ЮKassa ответила HTTP ${res.status}${errBody ? `: ${errBody}` : ''}`;
      const updated = await updatePaymentAccountHealth(db, account.id, 'error', msg);
      return { ok: false, account: updated, details: msg, httpStatus: res.status };
    } else {
      const payload: Record<string, unknown> = {
        TerminalKey: creds.terminalKey,
        PaymentId: '0',
      };
      payload.Token = computeTbankToken(payload, creds.secret);
      const res = await fetchWithTimeout(`${creds.apiBaseUrl}/v2/GetState`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const msg = `Т-Банк ответил HTTP ${res.status}.`;
        const updated = await updatePaymentAccountHealth(db, account.id, 'error', msg);
        return { ok: false, account: updated, details: msg, httpStatus: res.status };
      }
      const data = (await res.json().catch(() => ({}))) as {
        Success?: boolean;
        ErrorCode?: string;
        Message?: string;
      };
      // T-Bank returns ErrorCode "204" (Payment not found) when credentials & Token are valid!
      // ErrorCode "7" / "204" != auth failure; ErrorCode "3" / "20" / "8" means invalid terminal/token
      const authErrorCodes = new Set(['3', '8', '20', '304', '309']);
      const isOk = Boolean(data.Success) || (Boolean(data.ErrorCode) && !authErrorCodes.has(String(data.ErrorCode)));
      if (isOk) {
        const updated = await updatePaymentAccountHealth(db, account.id, 'ok', '');
        return {
          ok: true,
          account: updated,
          details: `Т-Банк подтвердил подпись и доступность терминала (HTTP ${res.status}).`,
          httpStatus: res.status,
        };
      }
      const msg = `Т-Банк отклонил аутентификацию (код ${data.ErrorCode ?? 'unknown'}): ${data.Message ?? 'Неверный ключ/пароль'}`;
      const updated = await updatePaymentAccountHealth(db, account.id, 'error', msg);
      return { ok: false, account: updated, details: msg, httpStatus: res.status };
    }
  } catch (err) {
    const msg = err instanceof Error ? `Сетевая ошибка / таймаут: ${err.message}` : 'Сетевая ошибка соединения с провайдером.';
    const updated = await updatePaymentAccountHealth(db, account.id, 'error', msg);
    return { ok: false, account: updated, details: msg };
  }
}

export async function createPaymentSession(
  db: PgDatabase,
  order: Order,
  provider: OnlinePaymentProvider,
  returnUrlBase: string,
): Promise<PaymentSessionInfo> {
  const safeBase = getSafeAppUrl(returnUrlBase);
  const returnUrl = `${safeBase}/?order=${encodeURIComponent(order.orderNumber)}`;

  // ARC-111: Resolve multi-account credentials bound to this branch (or global default / legacy env)
  const creds = await resolveEffectiveGatewayCredentials(db, {
    provider,
    branchId: order.branchId,
  });

  // 1. Real Provider Adapter (YooKassa API v3 or T-Bank Init)
  if (creds) {
    const paymentId = `pay-${crypto.randomUUID().slice(0, 10)}`;
    const idempotencyKey = `pay-${paymentId}`;

    // Pre-register payment record so even on network timeout ("unknown") we NEVER lose track or double-charge!
    if (provider === 'yookassa') {
      const authHeader = Buffer.from(`${creds.shopId}:${creds.secret}`).toString('base64');
      try {
        const res = await fetchWithTimeout(`${creds.apiBaseUrl}/v3/payments`, {
          method: 'POST',
          headers: {
            Authorization: `Basic ${authHeader}`,
            'Idempotence-Key': idempotencyKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount: {
              value: order.total.toFixed(2),
              currency: 'RUB',
            },
            capture: true,
            confirmation: {
              type: 'redirect',
              return_url: returnUrl,
            },
            description: `Заказ ${order.orderNumber}`,
            metadata: {
              orderId: order.id,
              orderNumber: order.orderNumber,
              accountId: creds.accountId,
            },
          }),
        });

        if (res.status >= 500) {
          // IRON RULE (ARC-111): Ambiguous 5xx -> status = 'unknown', enqueue reconcile, NEVER retry on another provider!
          const errText = (await res.text().catch(() => 'HTTP 5xx')).slice(0, 200);
          const unknownRecord = await insertPaymentRecord(db, {
            id: paymentId,
            orderId: order.id,
            orderNumber: order.orderNumber,
            provider: 'yookassa',
            mode: 'live',
            accountId: creds.accountId,
            currency: 'RUB',
            idempotencyKey,
            amount: order.total,
            status: 'unknown',
            providerStatus: `http_${res.status}`,
            lastError: `Неопределённый ответ ЮKassa (HTTP ${res.status}): ${errText}`,
          });
          await updateOrderPaymentStatus(
            db,
            order.id,
            'unknown',
            'ЮKassa Gateway',
            `Таймаут/5xx от ЮKassa (HTTP ${res.status}). Запланирована автосверка; повторное списание заблокировано.`,
          );
          await enqueueJob(db, {
            jobType: 'payments.reconcile_unknown',
            queue: 'finance',
            priority: 95,
            payload: { paymentId: unknownRecord.id, orderId: order.id },
            idempotencyKey: `reconcile:pay:${unknownRecord.id}`,
            maxAttempts: 5,
            backoffSec: 30,
          });
          return unknownRecord;
        }

        if (!res.ok) {
          const errText = (await res.text().catch(() => 'YooKassa API error')).slice(0, 200);
          await insertAppLog(
            db,
            'ERROR',
            'Payments',
            `ЮKassa отклонила создание платежа для ${order.orderNumber}: HTTP ${res.status}`,
          );
          throw new Error(`Ошибка создания платежа ЮKassa (${res.status}): ${errText}`);
        }

        const data = (await res.json()) as {
          id?: string;
          status?: string;
          confirmation?: { confirmation_url?: string };
        };
        const confirmationUrl = data.confirmation?.confirmation_url;
        if (!data.id || !confirmationUrl || (!confirmationUrl.startsWith('https://') && !confirmationUrl.startsWith('http://127.0.0.1'))) {
          throw new Error('ЮKassa не вернула безопасную ссылку на оплату.');
        }

        const record = await insertPaymentRecord(db, {
          id: paymentId,
          orderId: order.id,
          orderNumber: order.orderNumber,
          provider: 'yookassa',
          mode: 'live',
          accountId: creds.accountId,
          currency: 'RUB',
          idempotencyKey,
          externalPaymentId: data.id,
          amount: order.total,
          status: 'pending',
          providerStatus: data.status ?? 'pending',
          confirmationUrl,
        });
        await insertAppLog(
          db,
          'INFO',
          'Payments',
          `Создан платёж ЮKassa ${data.id} (${creds.label}, ${creds.mode}) для ${order.orderNumber} (${order.total} ₽)`,
        );
        return record;
      } catch (err) {
        const isNetworkOrTimeout =
          err instanceof Error &&
          (err.name === 'AbortError' || err.message.includes('fetch failed') || err.message.includes('timeout'));
        if (isNetworkOrTimeout) {
          // IRON RULE (ARC-111): Timeout/network drop -> status = 'unknown', enqueue reconcile!
          const unknownRecord = await insertPaymentRecord(db, {
            id: paymentId,
            orderId: order.id,
            orderNumber: order.orderNumber,
            provider: 'yookassa',
            mode: 'live',
            accountId: creds.accountId,
            currency: 'RUB',
            idempotencyKey,
            amount: order.total,
            status: 'unknown',
            providerStatus: 'network_timeout',
            lastError: `Таймаут соединения с ЮKassa: ${err.message}`,
          });
          await updateOrderPaymentStatus(
            db,
            order.id,
            'unknown',
            'ЮKassa Gateway',
            'Таймаут сети при создании платежа ЮKassa. Ожидает сверки с провайдером.',
          );
          await enqueueJob(db, {
            jobType: 'payments.reconcile_unknown',
            queue: 'finance',
            priority: 95,
            payload: { paymentId: unknownRecord.id, orderId: order.id },
            idempotencyKey: `reconcile:pay:${unknownRecord.id}`,
            maxAttempts: 5,
            backoffSec: 30,
          });
          return unknownRecord;
        }
        throw err;
      }
    }

    if (provider === 'tbank_sbp') {
      const bodyPayload: Record<string, unknown> = {
        TerminalKey: creds.terminalKey,
        Amount: Math.round(order.total * 100),
        OrderId: order.orderNumber,
        Description: `Оплата заказа ${order.orderNumber}`,
        SuccessURL: returnUrl,
        FailURL: `${returnUrl}&payment=failed`,
        NotificationURL: `${safeBase}/api/webhooks/tbank`,
      };
      bodyPayload.Token = computeTbankToken(bodyPayload, creds.secret);

      try {
        const res = await fetchWithTimeout(`${creds.apiBaseUrl}/v2/Init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bodyPayload),
        });

        if (res.status >= 500) {
          const unknownRecord = await insertPaymentRecord(db, {
            id: paymentId,
            orderId: order.id,
            orderNumber: order.orderNumber,
            provider: 'tbank_sbp',
            mode: 'live',
            accountId: creds.accountId,
            currency: 'RUB',
            idempotencyKey,
            amount: order.total,
            status: 'unknown',
            providerStatus: `http_${res.status}`,
            lastError: `Неопределённый ответ Т-Банк (HTTP ${res.status})`,
          });
          await updateOrderPaymentStatus(
            db,
            order.id,
            'unknown',
            'Т-Банк Gateway',
            `Таймаут/5xx от Т-Банк (HTTP ${res.status}). Запланирована автосверка; повторное списание заблокировано.`,
          );
          await enqueueJob(db, {
            jobType: 'payments.reconcile_unknown',
            queue: 'finance',
            priority: 95,
            payload: { paymentId: unknownRecord.id, orderId: order.id },
            idempotencyKey: `reconcile:pay:${unknownRecord.id}`,
            maxAttempts: 5,
            backoffSec: 30,
          });
          return unknownRecord;
        }

        if (!res.ok) {
          await insertAppLog(
            db,
            'ERROR',
            'Payments',
            `Т-Банк отклонил создание платежа для ${order.orderNumber}: HTTP ${res.status}`,
          );
          throw new Error(`Ошибка создания платежа Т-Банк (HTTP ${res.status}).`);
        }

        const data = (await res.json()) as {
          Success?: boolean;
          PaymentId?: string;
          PaymentURL?: string;
          Status?: string;
          Message?: string;
        };
        if (
          !data.Success ||
          !data.PaymentId ||
          !data.PaymentURL ||
          (!data.PaymentURL.startsWith('https://') && !data.PaymentURL.startsWith('http://127.0.0.1'))
        ) {
          throw new Error(data.Message || 'Т-Банк не вернул ссылку на оплату.');
        }

        const record = await insertPaymentRecord(db, {
          id: paymentId,
          orderId: order.id,
          orderNumber: order.orderNumber,
          provider: 'tbank_sbp',
          mode: 'live',
          accountId: creds.accountId,
          currency: 'RUB',
          idempotencyKey,
          externalPaymentId: String(data.PaymentId),
          amount: order.total,
          status: 'pending',
          providerStatus: data.Status ?? 'NEW',
          confirmationUrl: data.PaymentURL,
        });
        await insertAppLog(
          db,
          'INFO',
          'Payments',
          `Создан платёж Т-Банк ${data.PaymentId} (${creds.label}, ${creds.mode}) для ${order.orderNumber} (${order.total} ₽)`,
        );
        return record;
      } catch (err) {
        const isNetworkOrTimeout =
          err instanceof Error &&
          (err.name === 'AbortError' || err.message.includes('fetch failed') || err.message.includes('timeout'));
        if (isNetworkOrTimeout) {
          const unknownRecord = await insertPaymentRecord(db, {
            id: paymentId,
            orderId: order.id,
            orderNumber: order.orderNumber,
            provider: 'tbank_sbp',
            mode: 'live',
            accountId: creds.accountId,
            currency: 'RUB',
            idempotencyKey,
            amount: order.total,
            status: 'unknown',
            providerStatus: 'network_timeout',
            lastError: `Таймаут соединения с Т-Банк: ${err.message}`,
          });
          await updateOrderPaymentStatus(
            db,
            order.id,
            'unknown',
            'Т-Банк Gateway',
            'Таймаут сети при создании платежа Т-Банк. Ожидает сверки с провайдером.',
          );
          await enqueueJob(db, {
            jobType: 'payments.reconcile_unknown',
            queue: 'finance',
            priority: 95,
            payload: { paymentId: unknownRecord.id, orderId: order.id },
            idempotencyKey: `reconcile:pay:${unknownRecord.id}`,
            maxAttempts: 5,
            backoffSec: 30,
          });
          return unknownRecord;
        }
        throw err;
      }
    }
  }

  // 2. Interactive Sandbox Gateway (only when NO real payment account is configured for this provider/branch)
  const sandboxToken = crypto.randomBytes(24).toString('hex');
  const externalId = `sbx-${provider}-${crypto.randomUUID().slice(0, 8)}`;
  const qrPayload =
    provider === 'tbank_sbp'
      ? `https://qr.nspk.ru/AD1000RESTAVO?sum=${Math.round(order.total * 100)}&cur=RUB&order=${encodeURIComponent(order.orderNumber)}`
      : `restavo:yookassa:sandbox:${order.orderNumber}:${order.total}`;

  const record = await insertPaymentRecord(db, {
    orderId: order.id,
    orderNumber: order.orderNumber,
    provider,
    mode: 'sandbox',
    currency: 'RUB',
    externalPaymentId: externalId,
    amount: order.total,
    status: 'pending',
    providerStatus: 'sandbox_pending',
    sandboxToken,
    qrPayload,
  });

  await insertAppLog(
    db,
    'INFO',
    'PaymentsSandbox',
    `Открыт тест-шлюз (${provider === 'tbank_sbp' ? 'Т-Банк СБП' : 'ЮKassa'}) для ${order.orderNumber} на ${order.total} ₽`,
  );
  return record;
}

/**
 * ARC-114: Independent server-side payment reconciliation against YooKassa / T-Bank API.
 * NEVER accepts payment status from client/admin request body!
 */
export async function reconcilePaymentWithProvider(
  db: PgDatabase,
  paymentId: string,
  actorName: string,
): Promise<PaymentReconcileResult> {
  const payment = await getPaymentById(db, paymentId);
  if (!payment) {
    throw new Error('Платёж не найден.');
  }
  const order = await getOrderById(db, payment.orderId);
  if (!order) {
    throw new Error('Связанный заказ не найден.');
  }
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();

  if (payment.mode !== 'live' || !payment.externalPaymentId) {
    await updatePaymentGatewayFields(db, payment.id, { reconciledAtMs: nowMs });
    return {
      paymentId: payment.id,
      orderId: order.id,
      orderNumber: order.orderNumber,
      provider: payment.provider,
      previousStatus: payment.status,
      nextStatus: payment.status,
      providerStatus: payment.providerStatus || 'sandbox',
      changed: false,
      orderPaymentStatus: order.paymentStatus,
      details:
        payment.mode === 'sandbox'
          ? 'Тестовый шлюз не требует внешней API-сверки.'
          : 'Отсутствует внешний идентификатор платежа провайдера (требуется ручная проверка в ЛК эквайринга).',
      reconciledAt: nowIso,
    };
  }

  const creds = await resolveEffectiveGatewayCredentials(db, {
    provider: payment.provider,
    accountId: payment.accountId,
    branchId: order.branchId,
  });
  if (!creds) {
    throw new Error('Учётные данные платёжного аккаунта не найдены для сверки.');
  }

  let nextPaymentStatus: PaymentSessionInfo['status'] = payment.status;
  let nextOrderPaymentStatus: PaymentStatus = order.paymentStatus;
  let providerStatus = payment.providerStatus || '';
  let details = 'Статус платежа без изменений.';

  if (payment.provider === 'yookassa') {
    const verified = await verifyYookassaPaymentWithApi(payment.externalPaymentId, creds);
    if (!verified) {
      await updatePaymentGatewayFields(db, payment.id, {
        reconciledAtMs: nowMs,
        lastError: 'Не удалось получить статус платежа от API ЮKassa.',
      });
      return {
        paymentId: payment.id,
        orderId: order.id,
        orderNumber: order.orderNumber,
        provider: payment.provider,
        previousStatus: payment.status,
        nextStatus: payment.status,
        providerStatus: 'unreachable',
        changed: false,
        orderPaymentStatus: order.paymentStatus,
        details: 'API ЮKassa не ответил на запрос сверки. Статус не изменён.',
        reconciledAt: nowIso,
      };
    }

    providerStatus = verified.status;

    if (verified.currency !== (payment.currency || 'RUB')) {
      details = `Отклонено сверкой: валюта ЮKassa (${verified.currency}) != ${payment.currency || 'RUB'}.`;
    } else if (Math.abs(verified.amountRub - payment.amount) > 0.01) {
      details = `Отклонено сверкой: сумма ЮKassa (${verified.amountRub} ₽) != ожидаемой (${payment.amount} ₽).`;
    } else if (verified.status === 'succeeded' && verified.paid) {
      nextPaymentStatus = 'paid';
      nextOrderPaymentStatus = 'paid';
      details = `Сверка ЮKassa подтвердила финальную оплату (${verified.amountRub} ₽).`;
    } else if (verified.status === 'waiting_for_capture') {
      nextPaymentStatus = 'authorized';
      nextOrderPaymentStatus = 'authorized';
      details = 'ЮKassa: средства захолдированы (waiting_for_capture), финального списания ещё нет.';
    } else if (verified.status === 'canceled') {
      nextPaymentStatus = 'cancelled';
      nextOrderPaymentStatus = 'pending';
      details = 'ЮKassa: платёж отменён провайдером.';
    } else {
      details = `ЮKassa: текущий статус «${verified.status}».`;
    }
  } else {
    const state = await queryTbankPaymentState(payment.externalPaymentId, creds);
    if (!state || !state.success) {
      await updatePaymentGatewayFields(db, payment.id, {
        reconciledAtMs: nowMs,
        lastError: state?.message || 'Т-Банк GetState не вернул статус платежа.',
      });
      return {
        paymentId: payment.id,
        orderId: order.id,
        orderNumber: order.orderNumber,
        provider: payment.provider,
        previousStatus: payment.status,
        nextStatus: payment.status,
        providerStatus: state?.errorCode || 'unreachable',
        changed: false,
        orderPaymentStatus: order.paymentStatus,
        details: state?.message || 'API Т-Банк GetState не ответил. Статус не изменён.',
        reconciledAt: nowIso,
      };
    }

    providerStatus = state.status;

    if (state.amountRub !== null && Math.abs(state.amountRub - payment.amount) > 0.01) {
      details = `Отклонено сверкой: сумма Т-Банк (${state.amountRub} ₽) != ожидаемой (${payment.amount} ₽).`;
    } else if (state.status === 'CONFIRMED') {
      nextPaymentStatus = 'paid';
      nextOrderPaymentStatus = 'paid';
      details = `Сверка Т-Банк GetState подтвердила финальную оплату CONFIRMED (${payment.amount} ₽).`;
    } else if (state.status === 'AUTHORIZED') {
      // ARC-114: AUTHORIZED is a two-stage hold, NEVER final paid!
      nextPaymentStatus = 'authorized';
      nextOrderPaymentStatus = 'authorized';
      details = 'Т-Банк GetState: статус AUTHORIZED (холд средств, не финальная оплата).';
    } else if (state.status === 'REJECTED' || state.status === 'DEADLINE_EXPIRED') {
      nextPaymentStatus = 'failed';
      nextOrderPaymentStatus = 'pending';
      details = `Т-Банк GetState: платёж отклонён (${state.status}).`;
    } else if (state.status === 'CANCELED' || state.status === 'REVERSED') {
      nextPaymentStatus = 'cancelled';
      nextOrderPaymentStatus = 'pending';
      details = `Т-Банк GetState: платёж отменён (${state.status}).`;
    } else if (state.status === 'REFUNDED') {
      nextPaymentStatus = 'refunded';
      nextOrderPaymentStatus = 'refunded';
      details = 'Т-Банк GetState: платёж полностью возвращён.';
    } else if (state.status === 'PARTIAL_REFUNDED') {
      nextPaymentStatus = 'partially_refunded';
      nextOrderPaymentStatus = 'partially_refunded';
      details = 'Т-Банк GetState: платёж частично возвращён.';
    } else {
      details = `Т-Банк GetState: текущий статус «${state.status}».`;
    }
  }

  const changed = nextPaymentStatus !== payment.status || nextOrderPaymentStatus !== order.paymentStatus;
  if (changed) {
    const updatedOrder = await updateOrderPaymentStatus(
      db,
      order.id,
      nextOrderPaymentStatus,
      actorName,
      details,
      {
        paymentId: payment.id,
        paymentRecordStatus: nextPaymentStatus,
        providerStatus,
        lastError: '',
        reconciledAtMs: nowMs,
        clearSandboxToken: true,
      },
    );
    if (updatedOrder && nextPaymentStatus === 'paid' && payment.status !== 'paid') {
      if (!updatedOrder.isTest) {
        const branch = (await listBranches(db)).find((b) => b.id === updatedOrder.branchId);
        if (branch) {
          await sendOrderToBranchTelegram(db, updatedOrder, branch);
          sseHub.broadcastEvent('telegram:updated', {
            branchId: branch.id,
            orderId: updatedOrder.id,
            ts: Date.now(),
          });
        }
      }
      sseHub.broadcastOrder('order:updated', updatedOrder);
    }
    await insertAppLog(db, 'AUDIT', 'PaymentReconcile', `${order.orderNumber}: ${details}`);
  } else {
    await updatePaymentGatewayFields(db, payment.id, {
      providerStatus,
      reconciledAtMs: nowMs,
    });
  }

  return {
    paymentId: payment.id,
    orderId: order.id,
    orderNumber: order.orderNumber,
    provider: payment.provider,
    previousStatus: payment.status,
    nextStatus: nextPaymentStatus,
    providerStatus,
    changed,
    orderPaymentStatus: nextOrderPaymentStatus,
    details,
    reconciledAt: nowIso,
  };
}

export async function reconcilePendingAndUnknownPayments(
  db: PgDatabase,
  specificPaymentId?: string,
): Promise<{ checked: number; updated: number; results: PaymentReconcileResult[] }> {
  const targets = specificPaymentId
    ? (await getPaymentById(db, specificPaymentId) ? [await getPaymentById(db, specificPaymentId)] : [])
    : await listPendingOrUnknownPayments(db, 30);

  const results: PaymentReconcileResult[] = [];
  let updated = 0;
  for (const item of targets) {
    if (!item) continue;
    try {
      const r = await reconcilePaymentWithProvider(db, item.id, 'Автосверка платежей');
      results.push(r);
      if (r.changed) updated += 1;
    } catch (err) {
      console.error(`Reconcile payment ${item.id} failed:`, err);
    }
  }
  return { checked: results.length, updated, results };
}

/**
 * ARC-109: Honest full, partial, and repeated refunds with:
 * - Atomic transactional reservation (SUM(succeeded + pending + unknown) <= paidAmount)
 * - Deterministic idempotency_key derived strictly from refundOperationId (NEVER Date.now())
 * - Honest provider HTTP handling: 4xx/5xx -> failed (order NOT marked refunded), timeout -> unknown + reconcile job
 * - Proportional discount adjustment, spent bonus restoration & cashback reversal strictly AFTER confirmation
 */
export interface ExecuteRefundResult {
  ok: boolean;
  statusCode: number;
  code: string;
  message: string;
  operation?: RefundOperationRecord;
  order?: Order;
}

export async function executeOrderRefund(
  db: PgDatabase,
  input: {
    orderId: string;
    amountRub?: number;
    reasonCode?: string;
    reason: string;
    items?: RefundOperationItemInput[];
    actorName: string;
  },
): Promise<ExecuteRefundResult> {
  const order = await getOrderById(db, input.orderId);
  if (!order) {
    return { ok: false, statusCode: 404, code: 'ORDER_NOT_FOUND', message: 'Заказ не найден.' };
  }
  const payment = await getPaymentByOrderId(db, order.id);
  const isOfflineMethod =
    order.paymentMethod === 'cash' ||
    order.paymentMethod === 'card_courier' ||
    order.paymentMethod === 'transfer';

  if (
    order.paymentStatus !== 'paid' &&
    order.paymentStatus !== 'partially_refunded' &&
    !(isOfflineMethod && order.paymentStatus === 'pending')
  ) {
    return {
      ok: false,
      statusCode: 409,
      code: 'ORDER_NOT_PAID',
      message: `Возврат невозможен для заказа в статусе оплаты «${order.paymentStatus}».`,
    };
  }

  const effectivePaymentId = payment?.id ?? null;
  const effectivePaidAmount = payment ? payment.amount : order.total;
  const effectiveAlreadyRefunded = payment ? (payment.refundedAmount ?? 0) : (order.refundedAmount ?? 0);
  const effectiveProvider: OnlinePaymentProvider | 'offline' = payment ? payment.provider : 'offline';
  const effectiveMode: 'live' | 'test' | 'sandbox' = payment
    ? payment.mode === 'live'
      ? 'live'
      : 'sandbox'
    : 'sandbox';
  const effectiveCurrency = payment?.currency || 'RUB';

  const remainingDefault = Math.max(
    0,
    Math.round((effectivePaidAmount - effectiveAlreadyRefunded) * 100) / 100,
  );
  const requestedAmount = input.amountRub !== undefined ? input.amountRub : remainingDefault;

  // 1. Atomic transactional reservation with strict sum cap
  const reserved = await reserveRefundOperationTx(db, {
    orderId: order.id,
    orderNumber: order.orderNumber,
    paymentId: effectivePaymentId,
    accountId: payment?.accountId,
    provider: effectiveProvider,
    mode: effectiveMode,
    amountRub: requestedAmount,
    currency: effectiveCurrency,
    reasonCode: input.reasonCode || 'operator_refund',
    reason: input.reason,
    items: input.items ?? [],
    actorName: input.actorName,
  });

  if (!reserved.ok) {
    return {
      ok: false,
      statusCode: reserved.code === 'INVALID_AMOUNT' ? 400 : 409,
      code: reserved.code,
      message: reserved.message,
    };
  }

  const op = reserved.operation;
  let externalRefundId: string | undefined;
  let providerHttpStatus: number | undefined;

  // 2. Provider API call (for live/test online accounts with externalPaymentId)
  if (payment && payment.mode === 'live' && payment.externalPaymentId) {
    const creds = await resolveEffectiveGatewayCredentials(db, {
      provider: payment.provider,
      accountId: payment.accountId,
      branchId: order.branchId,
    });

    if (!creds) {
      const failedOp = await finalizeRefundOperation(db, op.id, {
        status: 'failed',
        providerError: 'Учётные данные платёжного аккаунта не найдены для возврата.',
      });
      await insertAppLog(
        db,
        'ERROR',
        'Refunds',
        `Возврат ${op.id} по ${order.orderNumber} отклонён: аккаунт эквайринга не настроен.`,
      );
      return {
        ok: false,
        statusCode: 502,
        code: 'PAYMENT_ACCOUNT_MISSING',
        message: 'Учётные данные платёжного аккаунта не найдены. Статус заказа не изменён.',
        operation: failedOp ?? op,
        order,
      };
    }

    try {
      if (payment.provider === 'yookassa') {
        const authHeader = Buffer.from(`${creds.shopId}:${creds.secret}`).toString('base64');
        const res = await fetchWithTimeout(`${creds.apiBaseUrl}/v3/refunds`, {
          method: 'POST',
          headers: {
            Authorization: `Basic ${authHeader}`,
            // ARC-109: Strictly deterministic Idempotence-Key from refundOperationId — NEVER Date.now()!
            'Idempotence-Key': op.idempotencyKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            payment_id: payment.externalPaymentId,
            amount: { value: op.amountRub.toFixed(2), currency: op.currency || 'RUB' },
            description: `${op.reasonCode}: ${op.reason}`.slice(0, 120),
          }),
        });
        providerHttpStatus = res.status;

        if (!res.ok) {
          const errText = (await res.text().catch(() => 'YooKassa refund error')).slice(0, 260);
          const failedOp = await finalizeRefundOperation(db, op.id, {
            status: 'failed',
            providerHttpStatus: res.status,
            providerError: `ЮKassa отклонила возврат (HTTP ${res.status}): ${errText}`,
          });
          await insertAppLog(
            db,
            'ERROR',
            'Refunds',
            `ЮKassa отклонила возврат ${op.id} (${op.amountRub} ₽) по ${order.orderNumber}: HTTP ${res.status}`,
          );
          return {
            ok: false,
            statusCode: 502,
            code: 'PROVIDER_REFUND_FAILED',
            message: `Провайдер ЮKassa отклонил возврат (HTTP ${res.status}). Заказ НЕ переведён в статус возврата.`,
            operation: failedOp ?? op,
            order,
          };
        }

        const data = (await res.json()) as { id?: string; status?: string };
        externalRefundId = data.id;
        if (data.status && data.status !== 'succeeded') {
          const isFailed = data.status === 'canceled';
          const nextOpStatus = isFailed ? 'failed' : 'unknown';
          const updatedOp = await finalizeRefundOperation(db, op.id, {
            status: nextOpStatus,
            externalRefundId,
            providerHttpStatus: res.status,
            providerError: isFailed
              ? 'ЮKassa отменила операцию возврата.'
              : `ЮKassa вернула промежуточный статус возврата «${data.status}». Требуется сверка.`,
          });
          if (!isFailed) {
            await enqueueJob(db, {
              jobType: 'payments.reconcile_unknown',
              queue: 'finance',
              priority: 90,
              payload: { paymentId: payment.id, refundOpId: op.id },
              idempotencyKey: `reconcile:rfnd:${op.id}`,
              maxAttempts: 5,
              backoffSec: 30,
            });
          }
          return {
            ok: false,
            statusCode: isFailed ? 502 : 202,
            code: isFailed ? 'PROVIDER_REFUND_CANCELED' : 'REFUND_STATUS_UNKNOWN',
            message: isFailed
              ? 'ЮKassa отменила возврат. Статус заказа не изменён.'
              : `Возврат принят ЮKassa в промежуточном статусе «${data.status}». Статус заказа обновится после подтверждения.`,
            operation: updatedOp ?? op,
            order,
          };
        }
      } else if (payment.provider === 'tbank_sbp') {
        const bodyPayload: Record<string, unknown> = {
          TerminalKey: creds.terminalKey,
          PaymentId: payment.externalPaymentId,
          Amount: Math.round(op.amountRub * 100),
        };
        bodyPayload.Token = computeTbankToken(bodyPayload, creds.secret);
        const res = await fetchWithTimeout(`${creds.apiBaseUrl}/v2/Cancel`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bodyPayload),
        });
        providerHttpStatus = res.status;

        if (!res.ok) {
          const errText = (await res.text().catch(() => 'T-Bank Cancel error')).slice(0, 260);
          const failedOp = await finalizeRefundOperation(db, op.id, {
            status: 'failed',
            providerHttpStatus: res.status,
            providerError: `Т-Банк отклонил возврат (HTTP ${res.status}): ${errText}`,
          });
          await insertAppLog(
            db,
            'ERROR',
            'Refunds',
            `Т-Банк отклонил возврат ${op.id} (${op.amountRub} ₽) по ${order.orderNumber}: HTTP ${res.status}`,
          );
          return {
            ok: false,
            statusCode: 502,
            code: 'PROVIDER_REFUND_FAILED',
            message: `Провайдер Т-Банк отклонил возврат (HTTP ${res.status}). Заказ НЕ переведён в статус возврата.`,
            operation: failedOp ?? op,
            order,
          };
        }

        const data = (await res.json()) as {
          Success?: boolean;
          Status?: string;
          PaymentId?: string;
          ErrorCode?: string;
          Message?: string;
        };
        if (!data.Success) {
          const failedOp = await finalizeRefundOperation(db, op.id, {
            status: 'failed',
            providerHttpStatus: res.status,
            providerError: `Т-Банк отклонил возврат (код ${data.ErrorCode ?? 'unknown'}): ${data.Message ?? 'Ошибка отмены'}`,
          });
          return {
            ok: false,
            statusCode: 502,
            code: 'PROVIDER_REFUND_REJECTED',
            message: `Т-Банк отклонил возврат: ${data.Message ?? 'Отказ эквайринга'}. Статус заказа не изменён.`,
            operation: failedOp ?? op,
            order,
          };
        }
        externalRefundId = `tbank-cancel-${data.PaymentId ?? payment.externalPaymentId}-${op.id.slice(-6)}`;
      }
    } catch (err) {
      // ARC-109: Network error / timeout -> status = 'unknown', enqueue reconcile job, NEVER mark order refunded!
      const errMsg = err instanceof Error ? err.message : 'Сетевой таймаут провайдера';
      const unknownOp = await finalizeRefundOperation(db, op.id, {
        status: 'unknown',
        providerError: `Таймаут / обрыв связи при возврате: ${errMsg}`,
      });
      await enqueueJob(db, {
        jobType: 'payments.reconcile_unknown',
        queue: 'finance',
        priority: 95,
        payload: { paymentId: payment.id, refundOpId: op.id },
        idempotencyKey: `reconcile:rfnd:${op.id}`,
        maxAttempts: 5,
        backoffSec: 30,
      });
      await insertAppLog(
        db,
        'WARN',
        'Refunds',
        `Возврат ${op.id} по ${order.orderNumber} переведён в unknown (таймаут сети). Запущена сверка.`,
      );
      return {
        ok: false,
        statusCode: 504,
        code: 'REFUND_TIMEOUT_UNKNOWN',
        message: 'Таймаут ответа от платёжного шлюза. Операция переведена в статус unknown и отправлена на сверку; статус заказа не изменён.',
        operation: unknownOp ?? op,
        order,
      };
    }
  } else {
    externalRefundId = `rfnd-sbx-${op.id.slice(-8)}`;
  }

  // 3. Confirmed refund: compute proportional discount, bonus restoration & cashback reversal
  const adjustments = await applyProportionalRefundAdjustments(
    db,
    order,
    op.amountRub,
    input.actorName,
    op.reason,
  );

  const succeededOp = await finalizeRefundOperation(db, op.id, {
    status: 'succeeded',
    externalRefundId,
    providerHttpStatus,
    providerError: '',
    bonusRestored: adjustments.bonusRestored,
    cashbackReversed: adjustments.cashbackReversed,
    discountAdjusted: adjustments.discountAdjusted,
  });

  // Compute cumulative confirmed refunded amount for this order/payment
  const sumRow = payment
    ? await db.queryOne<{ total_refunded: string | number }>(
        `SELECT COALESCE(SUM(amount_rub), 0) AS total_refunded
         FROM refund_operations
         WHERE payment_id = $1 AND status = 'succeeded'`,
        [payment.id],
      )
    : await db.queryOne<{ total_refunded: string | number }>(
        `SELECT COALESCE(SUM(amount_rub), 0) AS total_refunded
         FROM refund_operations
         WHERE order_id = $1 AND status = 'succeeded'`,
        [order.id],
      );
  const cumulativeRefunded = Math.round(Number(sumRow?.total_refunded ?? op.amountRub) * 100) / 100;
  const isFullRefund = cumulativeRefunded >= effectivePaidAmount - 0.01;
  const nextPayStatus: PaymentStatus = isFullRefund ? 'refunded' : 'partially_refunded';
  const nextPayRecordStatus: PaymentSessionInfo['status'] = isFullRefund ? 'refunded' : 'partially_refunded';

  const bonusDetails: string[] = [];
  if (adjustments.bonusRestored > 0) bonusDetails.push(`возвращено ${adjustments.bonusRestored} Б`);
  if (adjustments.cashbackReversed > 0) bonusDetails.push(`сторнировано ${adjustments.cashbackReversed} Б кэшбэка`);
  const bonusSuffix = bonusDetails.length > 0 ? ` (${bonusDetails.join(', ')})` : '';
  const channelLabel = payment
    ? payment.mode === 'live'
      ? 'эквайринг'
      : 'тест-шлюз'
    : 'офлайн/касса';

  const updatedOrder = await updateOrderPaymentStatus(
    db,
    order.id,
    nextPayStatus,
    input.actorName,
    `${isFullRefund ? 'Полный' : 'Частичный'} возврат ${op.amountRub} ₽ (${channelLabel}): ${externalRefundId}${bonusSuffix}`,
    payment
      ? {
          paymentId: payment.id,
          paymentRecordStatus: nextPayRecordStatus,
          refundId: externalRefundId,
          refundedAmount: cumulativeRefunded,
          clearSandboxToken: true,
        }
      : {
          refundedAmount: cumulativeRefunded,
        },
  );

  if (updatedOrder) {
    sseHub.broadcastOrder('order:updated', updatedOrder);
  }
  if (adjustments.customer && (adjustments.bonusRestored > 0 || adjustments.cashbackReversed > 0)) {
    sseHub.broadcastEvent('customers:updated', { customerId: adjustments.customer.id, ts: Date.now() });
  }

  await insertAppLog(
    db,
    'AUDIT',
    'Refunds',
    `Подтверждён ${isFullRefund ? 'полный' : 'частичный'} возврат по ${order.orderNumber} (${op.amountRub} ₽ из ${effectivePaidAmount} ₽, всего возвращено ${cumulativeRefunded} ₽, ${externalRefundId})${bonusSuffix}`,
  );

  return {
    ok: true,
    statusCode: 200,
    code: isFullRefund ? 'REFUND_SUCCEEDED' : 'PARTIAL_REFUND_SUCCEEDED',
    message: `${isFullRefund ? 'Полный' : 'Частичный'} возврат ${op.amountRub.toLocaleString('ru-RU')} ₽ подтверждён.`,
    operation: succeededOp ?? op,
    order: updatedOrder ?? order,
  };
}

/**
 * Backward-compatible wrapper around executeOrderRefund for order cancellation flows.
 */
export async function refundOrderPayment(
  db: PgDatabase,
  order: Order,
  reason: string,
  actorName: string,
): Promise<{ refunded: boolean; refundId?: string; status?: string; error?: string }> {
  const res = await executeOrderRefund(db, {
    orderId: order.id,
    reasonCode: 'customer_request',
    reason,
    actorName,
  });
  return {
    refunded: res.ok,
    refundId: res.operation?.externalRefundId,
    status: res.operation?.status,
    error: res.ok ? undefined : res.message,
  };
}

export async function listConfiguredPaymentProvidersSummary(db: PgDatabase): Promise<{
  yookassaConfigured: boolean;
  tbankConfigured: boolean;
  accountsCount: number;
}> {
  const accounts = await listPaymentAccounts(db);
  const ykAcc = accounts.some((a) => a.provider === 'yookassa' && a.enabled && a.secretConfigured && Boolean(a.shopId));
  const tbAcc = accounts.some((a) => a.provider === 'tbank_sbp' && a.enabled && a.secretConfigured && Boolean(a.terminalKey));
  return {
    yookassaConfigured: ykAcc || isYookassaConfigured(),
    tbankConfigured: tbAcc || isTbankConfigured(),
    accountsCount: accounts.length,
  };
}
