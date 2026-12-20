import crypto from 'node:crypto';
import type {
  Branch,
  Order,
  OrderStatus,
  TelegramInlineButton,
  TelegramNotificationRecord,
} from '../types/domain.ts';
import type { PgDatabase } from './pg/client.ts';
import {
  getTelegramNotificationByOrderId,
  insertAppLog,
  insertTelegramNotification,
  updateTelegramNotification,
} from './db.ts';
import { getNextOrderAction } from '../utils/commerceEngine.ts';
import { getRuntimeIntegrationSecret } from './integrations.ts';

function readCleanEnv(name: string): string {
  if (name === 'TELEGRAM_BOT_TOKEN') {
    const dbOrEnv = getRuntimeIntegrationSecret('telegram', 'botToken');
    if (dbOrEnv) return dbOrEnv;
  }
  if (name === 'TELEGRAM_WEBHOOK_SECRET') {
    const dbOrEnv = getRuntimeIntegrationSecret('telegram', 'webhookSecret');
    if (dbOrEnv) return dbOrEnv;
  }
  const raw = (process.env[name] ?? '').trim();
  const unquoted =
    (raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))
      ? raw.slice(1, -1).trim()
      : raw;
  if (!unquoted || unquoted.startsWith('MY_')) return '';
  return unquoted;
}

export function isTelegramBotConfigured(): boolean {
  return Boolean(readCleanEnv('TELEGRAM_BOT_TOKEN'));
}

export function isTelegramWebhookSecretConfigured(): boolean {
  return Boolean(readCleanEnv('TELEGRAM_WEBHOOK_SECRET'));
}

export function verifyTelegramWebhookSecret(headerValue: string | undefined): boolean {
  const expected = readCleanEnv('TELEGRAM_WEBHOOK_SECRET');
  if (!expected || !headerValue) return false;
  const a = Buffer.from(headerValue.trim(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const STATUS_TITLES: Record<OrderStatus, string> = {
  NEW: '🆕 Новый заказ',
  ACCEPTED: '✅ Принят в работу',
  PREPARING: '👨‍🍳 Готовится на кухне',
  READY_FOR_PICKUP: '🛍 Готов к выдаче',
  OUT_FOR_DELIVERY: '🛵 Передан курьеру',
  DELIVERED: '🏁 Выполнен',
  CANCELLED: '❌ Отменён',
};

const PAYMENT_STATUS_TEXT: Record<Order['paymentStatus'], string> = {
  paid: '✅ Оплачен онлайн',
  pending: '⏳ Оплата при получении / ожидает',
  authorized: '🔒 Холд средств (не списан)',
  partially_refunded: '↩️ Частичный возврат',
  refunded: '↩️ Возврат средств',
  unknown: '⚠️ Требует сверки оплаты',
};

export function buildOrderTelegramButtons(order: Order): TelegramInlineButton[] {
  const next = getNextOrderAction(order.status, order.fulfillment);
  if (!next) return [];
  const emoji =
    next.nextStatus === 'ACCEPTED'
      ? '✅ '
      : next.nextStatus === 'PREPARING'
        ? '👨‍🍳 '
        : next.nextStatus === 'OUT_FOR_DELIVERY'
          ? '🛵 '
          : next.nextStatus === 'READY_FOR_PICKUP'
            ? '🛍 '
            : '🏁 ';
  return [
    {
      text: `${emoji}${next.label}`,
      callbackData: `ord:${order.id}:${next.nextStatus}`,
      nextStatus: next.nextStatus,
    },
  ];
}

export function buildOrderTelegramMessage(
  order: Order,
  branch: Branch,
): {
  text: string;
  buttons: TelegramInlineButton[];
} {
  const lines: string[] = [
    `${STATUS_TITLES[order.status]} · ${order.orderNumber}`,
    `📍 Филиал: ${branch.name}`,
    ...(order.preorderSlot ? [`⏰ ПРЕДЗАКАЗ КО ВРЕМЕНИ: ${order.preorderSlot}`] : []),
    `🚚 ${order.fulfillment === 'delivery' ? `Доставка: ${order.address || 'уточнить адрес'}` : 'Самовывоз из филиала'}`,
    `👤 ${order.customerName} · ${order.customerPhone}`,
    `💳 ${PAYMENT_STATUS_TEXT[order.paymentStatus]} · ${order.total.toLocaleString('ru-RU')} ₽`,
    '',
    '🍽 Состав заказа:',
  ];

  for (const item of order.items) {
    lines.push(`• ${item.quantity}× ${item.productName}`);
    for (const mod of item.modifiers) {
      if (mod.isExclusion) {
        lines.push(`   ❗ ${mod.optionLabel.toUpperCase()}`);
      } else {
        const qtySuffix = mod.quantity && mod.quantity > 1 ? ` ×${mod.quantity}` : '';
        lines.push(`   + ${mod.optionLabel}${qtySuffix}`);
      }
    }
  }

  if (order.comment) {
    lines.push('', `💬 Комментарий: ${order.comment}`);
  }
  if (order.cancelReason) {
    lines.push('', `🚫 Причина отмены: ${order.cancelReason}`);
  }

  return {
    text: lines.join('\n'),
    buttons: buildOrderTelegramButtons(order),
  };
}

function toTelegramReplyMarkup(buttons: TelegramInlineButton[]) {
  if (buttons.length === 0) return { inline_keyboard: [] };
  return {
    inline_keyboard: [
      buttons.map((b) => ({
        text: b.text,
        callback_data: b.callbackData,
      })),
    ],
  };
}

export async function sendOrderToBranchTelegram(
  db: PgDatabase,
  order: Order,
  branch: Branch,
): Promise<TelegramNotificationRecord> {
  const { text, buttons } = buildOrderTelegramMessage(order, branch);
  const botToken = readCleanEnv('TELEGRAM_BOT_TOKEN');
  const chatId = branch.telegramChatId?.trim() || 'preview-chat';

  if (botToken && branch.telegramChatId?.trim()) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          reply_markup: toTelegramReplyMarkup(buttons),
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        result?: { message_id?: number };
        description?: string;
      };
      if (res.ok && json.ok) {
        const record = await insertTelegramNotification(db, {
          orderId: order.id,
          orderNumber: order.orderNumber,
          branchId: branch.id,
          branchName: branch.name,
          chatId,
          messageId: json.result?.message_id ? String(json.result.message_id) : undefined,
          text,
          buttons,
          mode: 'live',
          deliveryStatus: 'sent',
        });
        await insertAppLog(
          db,
          'INFO',
          'TelegramBot',
          `Отправлена карточка ${order.orderNumber} в чат филиала ${branch.name}`,
        );
        return record;
      }
      const errMsg = json.description || `HTTP ${res.status}`;
      const record = await insertTelegramNotification(db, {
        orderId: order.id,
        orderNumber: order.orderNumber,
        branchId: branch.id,
        branchName: branch.name,
        chatId,
        text,
        buttons,
        mode: 'live',
        deliveryStatus: 'failed',
        errorText: errMsg,
      });
      await insertAppLog(
        db,
        'WARN',
        'TelegramBot',
        `Ошибка доставки ${order.orderNumber} в Telegram: ${errMsg}`,
      );
      return record;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Сетевая ошибка Telegram API';
      const record = await insertTelegramNotification(db, {
        orderId: order.id,
        orderNumber: order.orderNumber,
        branchId: branch.id,
        branchName: branch.name,
        chatId,
        text,
        buttons,
        mode: 'live',
        deliveryStatus: 'failed',
        errorText: errMsg,
      });
      await insertAppLog(
        db,
        'WARN',
        'TelegramBot',
        `Сбой сети Telegram для ${order.orderNumber}: ${errMsg}`,
      );
      return record;
    }
  }

  return insertTelegramNotification(db, {
    orderId: order.id,
    orderNumber: order.orderNumber,
    branchId: branch.id,
    branchName: branch.name,
    chatId,
    text,
    buttons,
    mode: 'preview',
    deliveryStatus: 'queued_preview',
  });
}

export async function syncOrderTelegramMessage(
  db: PgDatabase,
  order: Order,
  branch: Branch,
): Promise<TelegramNotificationRecord | null> {
  const existing = await getTelegramNotificationByOrderId(db, order.id);
  if (!existing) return null;

  const { text, buttons } = buildOrderTelegramMessage(order, branch);
  const botToken = readCleanEnv('TELEGRAM_BOT_TOKEN');

  if (existing.mode === 'live' && existing.messageId && botToken) {
    try {
      await fetch(`https://api.telegram.org/bot${botToken}/editMessageText`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: existing.chatId,
          message_id: Number(existing.messageId),
          text,
          reply_markup: toTelegramReplyMarkup(buttons),
        }),
      });
    } catch {
      // non-fatal
    }
  }

  return updateTelegramNotification(db, existing.id, {
    text,
    buttons,
  });
}

export async function answerTelegramCallbackQuery(
  callbackQueryId: string,
  text: string,
): Promise<void> {
  const botToken = readCleanEnv('TELEGRAM_BOT_TOKEN');
  if (!botToken || !callbackQueryId) return;
  try {
    await fetch(`https://api.telegram.org/bot${botToken}/answerCallbackQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        callback_query_id: callbackQueryId,
        text: text.slice(0, 180),
      }),
    });
  } catch {
    // ignore callback acknowledgement errors
  }
}

export async function sendBranchTestTelegram(
  db: PgDatabase,
  branch: Branch,
  actorName: string,
): Promise<TelegramNotificationRecord> {
  const botToken = readCleanEnv('TELEGRAM_BOT_TOKEN');
  const chatId = branch.telegramChatId?.trim() || 'preview-chat';
  const text = [
    `🔔 Тестовое уведомление RESTAVO`,
    `📍 Филиал: ${branch.name}`,
    `👤 Отправлено: ${actorName}`,
    `✅ Связь с контуром заказов и inline-кнопками активна.`,
  ].join('\n');

  if (botToken && branch.telegramChatId?.trim()) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        result?: { message_id?: number };
        description?: string;
      };
      if (res.ok && json.ok) {
        await insertAppLog(
          db,
          'INFO',
          'TelegramBot',
          `Тестовое сообщение доставлено в чат филиала ${branch.name}`,
        );
        return insertTelegramNotification(db, {
          branchId: branch.id,
          branchName: branch.name,
          chatId,
          messageId: json.result?.message_id ? String(json.result.message_id) : undefined,
          text,
          buttons: [],
          mode: 'live',
          deliveryStatus: 'sent',
        });
      }
      return insertTelegramNotification(db, {
        branchId: branch.id,
        branchName: branch.name,
        chatId,
        text,
        buttons: [],
        mode: 'live',
        deliveryStatus: 'failed',
        errorText: json.description || `HTTP ${res.status}`,
      });
    } catch (err) {
      return insertTelegramNotification(db, {
        branchId: branch.id,
        branchName: branch.name,
        chatId,
        text,
        buttons: [],
        mode: 'live',
        deliveryStatus: 'failed',
        errorText: err instanceof Error ? err.message : 'Сетевая ошибка Telegram API',
      });
    }
  }

  await insertAppLog(
    db,
    'INFO',
    'TelegramOutbox',
    `Сформировано превью тестового уведомления для ${branch.name}`,
  );
  return insertTelegramNotification(db, {
    branchId: branch.id,
    branchName: branch.name,
    chatId,
    text,
    buttons: [],
    mode: 'preview',
    deliveryStatus: 'queued_preview',
  });
}

export async function registerTelegramWebhook(
  appUrl: string,
): Promise<{ ok: boolean; webhookUrl: string; message: string }> {
  const botToken = readCleanEnv('TELEGRAM_BOT_TOKEN');
  const webhookSecret = readCleanEnv('TELEGRAM_WEBHOOK_SECRET');
  const cleanUrl = appUrl.replace(/\/+$/, '');
  const webhookUrl = `${cleanUrl}/api/webhooks/telegram`;

  if (!botToken) {
    return {
      ok: false,
      webhookUrl,
      message: 'Добавьте TELEGRAM_BOT_TOKEN в Settings → Secrets для регистрации Webhook.',
    };
  }
  if (!webhookSecret) {
    return {
      ok: false,
      webhookUrl,
      message:
        'Добавьте TELEGRAM_WEBHOOK_SECRET в Settings → Secrets для защиты входящих нажатий кнопок.',
    };
  }
  if (!cleanUrl.startsWith('https://')) {
    return {
      ok: false,
      webhookUrl,
      message: 'Telegram Webhook требует публичный HTTPS-адрес в APP_URL.',
    };
  }

  const res = await fetch(`https://api.telegram.org/bot${botToken}/setWebhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: webhookUrl,
      secret_token: webhookSecret,
      allowed_updates: ['callback_query'],
    }),
  });
  const json = (await res.json()) as { ok?: boolean; description?: string };
  return {
    ok: Boolean(res.ok && json.ok),
    webhookUrl,
    message:
      json.description || (json.ok ? 'Webhook успешно зарегистрирован' : `HTTP ${res.status}`),
  };
}

export function parseTelegramCallbackData(
  data: string,
): { orderId: string; nextStatus: OrderStatus } | null {
  const parts = data.trim().split(':');
  if (parts.length !== 3 || parts[0] !== 'ord') return null;
  const orderId = parts[1];
  const nextStatus = parts[2] as OrderStatus;
  const allowed: OrderStatus[] = [
    'ACCEPTED',
    'PREPARING',
    'READY_FOR_PICKUP',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'CANCELLED',
  ];
  if (!orderId || !allowed.includes(nextStatus)) return null;
  return { orderId, nextStatus };
}

// ---------------- CHAPTER 31 (ARC-151): TELEGRAM MINI APP initData HMAC-SHA256 VERIFICATION ----------------

export interface VerifiedTelegramMiniAppUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

export function verifyTelegramMiniAppInitData(
  initDataRaw: string,
  botToken: string,
  maxAgeSeconds = 86400,
): { ok: true; user: VerifiedTelegramMiniAppUser; authDate: number } | { ok: false; error: string } {
  const token = String(botToken || '').trim();
  if (!token) {
    return { ok: false, error: 'Telegram Bot Token не настроен на сервере.' };
  }
  const raw = String(initDataRaw || '').trim();
  if (!raw) {
    return { ok: false, error: 'Пустая строка initData.' };
  }

  const params = new URLSearchParams(raw);
  const providedHash = params.get('hash');
  if (!providedHash || !/^[0-9a-f]{64}$/i.test(providedHash)) {
    return { ok: false, error: 'Отсутствует или некорректна подпись hash в initData.' };
  }

  const authDate = Number(params.get('auth_date') ?? '0');
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(authDate) || authDate <= 0 || Math.abs(nowSec - authDate) > maxAgeSeconds) {
    return { ok: false, error: 'Срок действия initData истёк — перезапустите Telegram Mini App.' };
  }

  const pairs: string[] = [];
  params.forEach((value, key) => {
    if (key !== 'hash') pairs.push(`${key}=${value}`);
  });
  pairs.sort();
  const dataCheckString = pairs.join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(token, 'utf8').digest();
  const computedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString, 'utf8').digest('hex');

  const a = Buffer.from(computedHash, 'hex');
  const b = Buffer.from(providedHash.toLowerCase(), 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, error: 'Подпись Telegram Mini App initData не прошла проверку.' };
  }

  const userStr = params.get('user');
  if (!userStr) {
    return { ok: false, error: 'В initData отсутствуют данные пользователя Telegram.' };
  }
  try {
    const user = JSON.parse(userStr) as VerifiedTelegramMiniAppUser;
    if (!user || typeof user.id !== 'number') {
      return { ok: false, error: 'Некорректный объект пользователя Telegram.' };
    }
    return { ok: true, user, authDate };
  } catch {
    return { ok: false, error: 'Не удалось разобрать JSON пользователя из initData.' };
  }
}
