import crypto from 'crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { OnlinePaymentProvider, Order, PaymentSessionInfo } from '../types/domain.ts';
import { getPaymentByOrderId, insertAppLog, insertPaymentRecord, updateOrderPaymentStatus } from './db.ts';
import { getRuntimeIntegrationSecret } from './integrations.ts';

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

/**
 * Official T-Bank (Tinkoff EACQ) SHA-256 Token calculation:
 * Keep root-level scalar values (excluding Token, objects, arrays), add Password, sort by key ASC, concatenate values, SHA-256 hex.
 */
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

export function verifyTbankWebhookToken(payload: Record<string, unknown>): boolean {
  const password = readCleanEnv('TBANK_PASSWORD');
  const received = typeof payload.Token === 'string' ? payload.Token.trim().toLowerCase() : '';
  if (!password || !received) return false;
  const expected = computeTbankToken(payload, password).toLowerCase();
  const a = Buffer.from(received, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function verifyYookassaPaymentWithApi(
  externalPaymentId: string,
): Promise<{ status: string; amountRub: number; paid: boolean } | null> {
  const shopId = readCleanEnv('YOOKASSA_SHOP_ID');
  const secretKey = readCleanEnv('YOOKASSA_SECRET_KEY');
  if (!shopId || !secretKey) return null;

  // Validate payment ID format to prevent path traversal / injection into external URL
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(externalPaymentId)) {
    return null;
  }

  const authHeader = Buffer.from(`${shopId}:${secretKey}`).toString('base64');
  const res = await fetch(`https://api.yookassa.ru/v3/payments/${externalPaymentId}`, {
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
    amount?: { value?: string };
  };
  return {
    status: String(data.status ?? ''),
    paid: Boolean(data.paid),
    amountRub: Math.round(Number(data.amount?.value ?? 0)),
  };
}

export async function createPaymentSession(
  db: DatabaseSync,
  order: Order,
  provider: OnlinePaymentProvider,
  returnUrlBase: string,
): Promise<PaymentSessionInfo> {
  const safeBase = getSafeAppUrl(returnUrlBase);
  const returnUrl = `${safeBase}/?order=${encodeURIComponent(order.orderNumber)}`;

  // 1. Live ЮKassa v3 API
  if (provider === 'yookassa' && isYookassaConfigured()) {
    const shopId = readCleanEnv('YOOKASSA_SHOP_ID');
    const secretKey = readCleanEnv('YOOKASSA_SECRET_KEY');
    const authHeader = Buffer.from(`${shopId}:${secretKey}`).toString('base64');
    const idempotenceKey = `yk-${order.id}-${crypto.randomUUID().slice(0, 8)}`;

    const res = await fetch('https://api.yookassa.ru/v3/payments', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Idempotence-Key': idempotenceKey,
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
        },
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => 'YooKassa API error');
      insertAppLog(db, 'ERROR', 'Payments', `ЮKassa отклонила создание платежа для ${order.orderNumber}: HTTP ${res.status}`);
      throw new Error(`Ошибка создания платежа ЮKassa (${res.status}): ${errText.slice(0, 140)}`);
    }

    const data = (await res.json()) as {
      id: string;
      confirmation?: { confirmation_url?: string };
    };
    const confirmationUrl = data.confirmation?.confirmation_url;
    if (!confirmationUrl || !confirmationUrl.startsWith('https://')) {
      throw new Error('ЮKassa не вернула безопасную ссылку на оплату.');
    }

    const record = insertPaymentRecord(db, {
      orderId: order.id,
      orderNumber: order.orderNumber,
      provider: 'yookassa',
      mode: 'live',
      externalPaymentId: data.id,
      amount: order.total,
      status: 'pending',
      confirmationUrl,
    });
    insertAppLog(db, 'INFO', 'Payments', `Создан боевой платёж ЮKassa ${data.id} для ${order.orderNumber} (${order.total} ₽)`);
    return record;
  }

  // 2. Live Т-Банк EACQ API
  if (provider === 'tbank_sbp' && isTbankConfigured()) {
    const terminalKey = readCleanEnv('TBANK_TERMINAL_KEY');
    const password = readCleanEnv('TBANK_PASSWORD');
    const bodyPayload: Record<string, unknown> = {
      TerminalKey: terminalKey,
      Amount: Math.round(order.total * 100),
      OrderId: order.orderNumber,
      Description: `Оплата заказа ${order.orderNumber}`,
      SuccessURL: returnUrl,
      FailURL: `${returnUrl}&payment=failed`,
      NotificationURL: `${safeBase}/api/webhooks/tbank`,
    };
    bodyPayload.Token = computeTbankToken(bodyPayload, password);

    const res = await fetch('https://securepay.tinkoff.ru/v2/Init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyPayload),
    });

    if (!res.ok) {
      insertAppLog(db, 'ERROR', 'Payments', `Т-Банк API недоступен для ${order.orderNumber}: HTTP ${res.status}`);
      throw new Error(`Ошибка создания платежа Т-Банк (HTTP ${res.status}).`);
    }

    const data = (await res.json()) as {
      Success?: boolean;
      PaymentId?: string;
      PaymentURL?: string;
      Message?: string;
    };
    if (!data.Success || !data.PaymentId || !data.PaymentURL || !data.PaymentURL.startsWith('https://')) {
      throw new Error(data.Message || 'Т-Банк не вернул ссылку на оплату.');
    }

    const record = insertPaymentRecord(db, {
      orderId: order.id,
      orderNumber: order.orderNumber,
      provider: 'tbank_sbp',
      mode: 'live',
      externalPaymentId: String(data.PaymentId),
      amount: order.total,
      status: 'pending',
      confirmationUrl: data.PaymentURL,
    });
    insertAppLog(db, 'INFO', 'Payments', `Создан боевой платёж Т-Банк ${data.PaymentId} для ${order.orderNumber} (${order.total} ₽)`);
    return record;
  }

  // 3. Interactive Sandbox Gateway (when provider secrets aren't configured yet)
  const sandboxToken = crypto.randomBytes(24).toString('hex');
  const externalId = `sbx-${provider}-${crypto.randomUUID().slice(0, 8)}`;
  const qrPayload =
    provider === 'tbank_sbp'
      ? `https://qr.nspk.ru/AD1000RESTAVO?sum=${Math.round(order.total * 100)}&cur=RUB&order=${encodeURIComponent(order.orderNumber)}`
      : `restavo:yookassa:sandbox:${order.orderNumber}:${order.total}`;

  const record = insertPaymentRecord(db, {
    orderId: order.id,
    orderNumber: order.orderNumber,
    provider,
    mode: 'sandbox',
    externalPaymentId: externalId,
    amount: order.total,
    status: 'pending',
    sandboxToken,
    qrPayload,
  });

  insertAppLog(
    db,
    'INFO',
    'PaymentsSandbox',
    `Открыт тест-шлюз (${provider === 'tbank_sbp' ? 'Т-Банк СБП' : 'ЮKassa'}) для ${order.orderNumber} на ${order.total} ₽`,
  );
  return record;
}

export function isProviderLiveConfigured(provider: OnlinePaymentProvider): boolean {
  return provider === 'yookassa' ? isYookassaConfigured() : isTbankConfigured();
}

export async function refundOrderPayment(
  db: DatabaseSync,
  order: Order,
  reason: string,
  actorName: string,
): Promise<{ refunded: boolean; refundId?: string }> {
  if (order.paymentStatus !== 'paid') {
    return { refunded: false };
  }

  const payment = getPaymentByOrderId(db, order.id);
  if (!payment) {
    return { refunded: false };
  }

  let refundId = `rfnd-sbx-${crypto.randomUUID().slice(0, 8)}`;

  if (payment.mode === 'live' && payment.externalPaymentId) {
    if (payment.provider === 'yookassa' && isYookassaConfigured()) {
      const shopId = readCleanEnv('YOOKASSA_SHOP_ID');
      const secretKey = readCleanEnv('YOOKASSA_SECRET_KEY');
      const authHeader = Buffer.from(`${shopId}:${secretKey}`).toString('base64');
      const res = await fetch('https://api.yookassa.ru/v3/refunds', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authHeader}`,
          'Idempotence-Key': `rf-${payment.id}-${Date.now()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          payment_id: payment.externalPaymentId,
          amount: { value: payment.amount.toFixed(2), currency: 'RUB' },
          description: reason.slice(0, 120),
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { id?: string };
        if (data.id) refundId = data.id;
      }
    } else if (payment.provider === 'tbank_sbp' && isTbankConfigured()) {
      const terminalKey = readCleanEnv('TBANK_TERMINAL_KEY');
      const password = readCleanEnv('TBANK_PASSWORD');
      const bodyPayload: Record<string, unknown> = {
        TerminalKey: terminalKey,
        PaymentId: payment.externalPaymentId,
        Amount: Math.round(payment.amount * 100),
      };
      bodyPayload.Token = computeTbankToken(bodyPayload, password);
      const res = await fetch('https://securepay.tinkoff.ru/v2/Cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });
      if (res.ok) {
        refundId = `tbank-cancel-${payment.externalPaymentId}`;
      }
    }
  }

  updateOrderPaymentStatus(
    db,
    order.id,
    'refunded',
    actorName,
    `Возврат оплаты (${payment.mode === 'live' ? 'эквайринг' : 'тест-шлюз'}): ${refundId}`,
    {
      paymentId: payment.id,
      paymentRecordStatus: 'refunded',
      refundId,
      clearSandboxToken: true,
    },
  );
  insertAppLog(db, 'AUDIT', 'Payments', `Оформлен возврат по ${order.orderNumber} (${payment.amount} ₽, ${refundId})`);
  return { refunded: true, refundId };
}
