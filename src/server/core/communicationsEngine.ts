import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import * as webpush from 'web-push';
import type {
  CabinetNotificationRecord,
  CampaignDeliveryStatus,
  ChannelReadinessSummary,
  CommunicationChannelSettings,
  Customer,
  MarketingCampaignChannel,
  WebPushSubscriptionRecord,
} from '../../types/domain.ts';
import type { PgDatabase, PgQueryExecutor } from '../pg/client.ts';
import { getAppSetting, setAppSetting } from '../db.ts';
import { readVaultSecret, upsertVaultSecret } from './secretVault.ts';
import { getRuntimeIntegrationSecret } from '../integrations.ts';
import { isTelegramBotConfigured } from '../telegram.ts';
import { getSmsGatewayConfig, sendSmsRuMessage } from './smsGuestAuth.ts';
import { normalizePhoneDigits } from '../loyalty.ts';

const CHANNEL_SETTINGS_KEY = 'communication_channel_settings_v1';

export const DEFAULT_COMMUNICATION_SETTINGS: CommunicationChannelSettings = {
  quietHoursEnabled: true,
  quietHoursStart: '22:00',
  quietHoursEnd: '09:00',
  defaultTimezone: 'Europe/Moscow',
  maxMarketingPerCustomerPerDay: 2,
  maxMarketingPerCustomerPerWeek: 6,
  defaultFallbackChannel: '',
  unsubscribeFooterText: 'Отписаться от рекламных рассылок можно в личном кабинете в разделе уведомлений.',
  smtpEnabled: false,
  smtpHost: '',
  smtpPort: 587,
  smtpSecure: false,
  smtpUser: '',
  smtpFrom: '',
  smtpPasswordConfigured: false,
  webPushEnabled: false,
  vapidSubject: 'mailto:hello@restavo.local',
  vapidPublicKey: '',
  vapidPrivateKeyConfigured: false,
  cabinetInboxEnabled: true,
};

function formatRuDateTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function readEnvClean(name: string): string {
  const v = (process.env[name] ?? '').trim();
  if (!v || v.startsWith('MY_') || v === 'CHANGE_ME') return '';
  return v;
}

async function resolveSmtpPassword(db: PgQueryExecutor): Promise<string> {
  const vault = await readVaultSecret(db, 'marketing', 'smtp', 'password').catch(() => null);
  if (vault?.plaintext) return vault.plaintext;
  return readEnvClean('SMTP_PASS');
}

async function resolveVapidPrivateKey(db: PgQueryExecutor): Promise<string> {
  const vault = await readVaultSecret(db, 'marketing', 'webpush', 'vapid_private_key').catch(() => null);
  if (vault?.plaintext) return vault.plaintext;
  return readEnvClean('VAPID_PRIVATE_KEY');
}

export async function getCommunicationChannelSettings(
  db: PgQueryExecutor,
): Promise<CommunicationChannelSettings> {
  const [saved, smtpPass, vapidPriv] = await Promise.all([
    getAppSetting<Partial<CommunicationChannelSettings> | null>(db, CHANNEL_SETTINGS_KEY, null),
    resolveSmtpPassword(db),
    resolveVapidPrivateKey(db),
  ]);
  const envSmtpHost = readEnvClean('SMTP_HOST');
  const envSmtpPort = Number(readEnvClean('SMTP_PORT')) || 587;
  const envSmtpSecure = readEnvClean('SMTP_SECURE') === 'true';
  const envSmtpUser = readEnvClean('SMTP_USER');
  const envSmtpFrom = readEnvClean('SMTP_FROM');
  const envVapidPub = readEnvClean('VAPID_PUBLIC_KEY');
  const envVapidSubj = readEnvClean('VAPID_SUBJECT');

  const merged: CommunicationChannelSettings = {
    ...DEFAULT_COMMUNICATION_SETTINGS,
    ...(saved ?? {}),
    smtpHost: saved?.smtpHost || envSmtpHost,
    smtpPort: saved?.smtpPort || envSmtpPort,
    smtpSecure: saved?.smtpSecure ?? envSmtpSecure,
    smtpUser: saved?.smtpUser || envSmtpUser,
    smtpFrom: saved?.smtpFrom || envSmtpFrom,
    smtpPasswordConfigured: Boolean(smtpPass),
    vapidPublicKey: saved?.vapidPublicKey || envVapidPub,
    vapidSubject: saved?.vapidSubject || envVapidSubj || DEFAULT_COMMUNICATION_SETTINGS.vapidSubject,
    vapidPrivateKeyConfigured: Boolean(vapidPriv),
  };
  return merged;
}

export async function saveCommunicationChannelSettings(
  db: PgDatabase,
  input: Partial<CommunicationChannelSettings> & {
    smtpPassword?: string;
    vapidPrivateKey?: string;
  },
  actor?: { id?: string; name?: string },
): Promise<CommunicationChannelSettings> {
  const current = await getCommunicationChannelSettings(db);
  const { smtpPassword, vapidPrivateKey, ...rest } = input;
  const next: CommunicationChannelSettings = {
    ...current,
    ...rest,
  };
  delete next.smtpPasswordConfigured;
  delete next.vapidPrivateKeyConfigured;
  await setAppSetting(db, CHANNEL_SETTINGS_KEY, next);

  if (typeof smtpPassword === 'string' && smtpPassword.trim().length > 0) {
    await upsertVaultSecret(db, {
      scope: 'marketing',
      provider: 'smtp',
      secretKey: 'password',
      plaintext: smtpPassword.trim(),
      actorId: actor?.id,
      actorName: actor?.name,
    });
  }
  if (typeof vapidPrivateKey === 'string' && vapidPrivateKey.trim().length > 0) {
    await upsertVaultSecret(db, {
      scope: 'marketing',
      provider: 'webpush',
      secretKey: 'vapid_private_key',
      plaintext: vapidPrivateKey.trim(),
      actorId: actor?.id,
      actorName: actor?.name,
    });
  }
  return getCommunicationChannelSettings(db);
}

export async function generateVapidKeysIntoVault(
  db: PgDatabase,
  subject?: string,
  actor?: { id?: string; name?: string },
): Promise<CommunicationChannelSettings> {
  const keys = webpush.generateVAPIDKeys();
  return saveCommunicationChannelSettings(
    db,
    {
      webPushEnabled: true,
      vapidPublicKey: keys.publicKey,
      vapidPrivateKey: keys.privateKey,
      vapidSubject: subject?.trim() || 'mailto:hello@restavo.local',
    },
    actor,
  );
}

export async function checkChannelProviderReady(
  db: PgQueryExecutor,
  channel: MarketingCampaignChannel,
): Promise<{ ready: boolean; reason?: string }> {
  if (channel === 'telegram_bot' || channel === 'telegram_mini_app') {
    const ok = isTelegramBotConfigured();
    return ok
      ? { ready: true }
      : {
          ready: false,
          reason: 'Telegram-бот не настроен (отсутствует TELEGRAM_BOT_TOKEN в разделе «Интеграции»).',
        };
  }
  if (channel === 'sms_ru') {
    const smsCfg = await getSmsGatewayConfig(db);
    const ok = Boolean(smsCfg.enabled && smsCfg.apiIdConfigured);
    return ok
      ? { ready: true }
      : {
          ready: false,
          reason: 'SMS-шлюз SMS.ru не настроен или отключён (настройте в разделе «Интеграции → SMS»).',
        };
  }
  if (channel === 'email_smtp') {
    const cfg = await getCommunicationChannelSettings(db);
    if (!cfg.smtpEnabled) {
      return { ready: false, reason: 'Канал Email (SMTP) отключён в настройках каналов.' };
    }
    if (!cfg.smtpHost || !cfg.smtpFrom) {
      return { ready: false, reason: 'Не указаны SMTP-сервер (host) или адрес отправителя (From).' };
    }
    return { ready: true };
  }
  if (channel === 'web_push') {
    const cfg = await getCommunicationChannelSettings(db);
    if (!cfg.webPushEnabled) {
      return { ready: false, reason: 'Канал Web Push отключён в настройках каналов.' };
    }
    if (!cfg.vapidPublicKey || !cfg.vapidPrivateKeyConfigured) {
      return { ready: false, reason: 'Не сгенерированы VAPID-ключи для Web Push.' };
    }
    return { ready: true };
  }
  // cabinet_inbox
  const cfg = await getCommunicationChannelSettings(db);
  if (!cfg.cabinetInboxEnabled) {
    return { ready: false, reason: 'Внутренний канал уведомлений кабинета отключён.' };
  }
  return { ready: true };
}

export async function listChannelReadinessSummaries(
  db: PgQueryExecutor,
): Promise<ChannelReadinessSummary[]> {
  const [tgSubs, pushSubs, emailCusts, phoneCusts, allCusts] = await Promise.all([
    db.queryOne<{ cnt: string | number }>(
      `SELECT COUNT(DISTINCT customer_id) AS cnt FROM customer_identities WHERE identity_type = 'telegram'`,
    ),
    db.queryOne<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM web_push_subscriptions WHERE active = TRUE`,
    ),
    db.queryOne<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM customers WHERE TRIM(COALESCE(email, '')) != '' AND COALESCE(marketing_opt_in, TRUE) = TRUE`,
    ),
    db.queryOne<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM customers WHERE LENGTH(regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g')) >= 10 AND COALESCE(marketing_opt_in, TRUE) = TRUE`,
    ),
    db.queryOne<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM customers WHERE COALESCE(marketing_opt_in, TRUE) = TRUE`,
    ),
  ]);

  const channels: { channel: MarketingCampaignChannel; label: string; subs: number }[] = [
    { channel: 'telegram_bot', label: 'Telegram-бот', subs: Number(tgSubs?.cnt ?? 0) },
    { channel: 'telegram_mini_app', label: 'Telegram Mini App', subs: Number(tgSubs?.cnt ?? 0) },
    { channel: 'sms_ru', label: 'SMS (SMS.ru)', subs: Number(phoneCusts?.cnt ?? 0) },
    { channel: 'email_smtp', label: 'Email (SMTP)', subs: Number(emailCusts?.cnt ?? 0) },
    { channel: 'web_push', label: 'Web Push (VAPID)', subs: Number(pushSubs?.cnt ?? 0) },
    { channel: 'cabinet_inbox', label: 'Кабинет гостя (Inbox)', subs: Number(allCusts?.cnt ?? 0) },
  ];

  const out: ChannelReadinessSummary[] = [];
  for (const item of channels) {
    const check = await checkChannelProviderReady(db, item.channel);
    out.push({
      channel: item.channel,
      label: item.label,
      ready: check.ready,
      reason: check.reason,
      subscribersCount: item.subs,
    });
  }
  return out;
}

// ============================================================================
// QUIET HOURS, CONSENT & FREQUENCY CAPPING HELPERS
// ============================================================================

function parseHHMM(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

export function isWithinQuietHours(
  settings: CommunicationChannelSettings,
  customerTimezone?: string,
  nowMs = Date.now(),
): boolean {
  if (!settings.quietHoursEnabled) return false;
  const startMin = parseHHMM(settings.quietHoursStart);
  const endMin = parseHHMM(settings.quietHoursEnd);
  if (startMin === null || endMin === null || startMin === endMin) return false;

  const tz = customerTimezone?.trim() || settings.defaultTimezone || 'Europe/Moscow';
  let localHour = new Date(nowMs).getUTCHours();
  let localMinute = new Date(nowMs).getUTCMinutes();
  try {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = fmt.formatToParts(new Date(nowMs));
    localHour = Number(parts.find((p) => p.type === 'hour')?.value ?? localHour);
    localMinute = Number(parts.find((p) => p.type === 'minute')?.value ?? localMinute);
  } catch {
    // invalid timezone string -> fallback UTC
  }
  const currentMin = localHour * 60 + localMinute;
  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  // Overnight quiet window (e.g., 22:00 -> 09:00)
  return currentMin >= startMin || currentMin < endMin;
}

export async function getCustomerCommunicationProfile(
  db: PgQueryExecutor,
  customerId: string,
): Promise<{
  email: string;
  marketingOptIn: boolean;
  marketingChannels: Partial<Record<MarketingCampaignChannel, boolean>>;
  timezone: string;
  telegramChatId: string | null;
  pushSubscriptions: { id: string; endpoint: string; p256dh: string; authKey: string }[];
}> {
  const [custRow, tgRow, pushRes] = await Promise.all([
    db.queryOne<{
      email: string | null;
      marketing_opt_in: boolean | null;
      marketing_channels_json: string | null;
      timezone: string | null;
    }>(
      `SELECT email, marketing_opt_in, marketing_channels_json, timezone FROM customers WHERE id = $1`,
      [customerId],
    ),
    db.queryOne<{ identity_value: string }>(
      `SELECT identity_value FROM customer_identities WHERE customer_id = $1 AND identity_type = 'telegram' LIMIT 1`,
      [customerId],
    ),
    db.query<{ id: string; endpoint: string; p256dh: string; auth_key: string }>(
      `SELECT id, endpoint, p256dh, auth_key FROM web_push_subscriptions WHERE customer_id = $1 AND active = TRUE`,
      [customerId],
    ),
  ]);

  let marketingChannels: Partial<Record<MarketingCampaignChannel, boolean>> = {};
  try {
    if (custRow?.marketing_channels_json) {
      marketingChannels = JSON.parse(custRow.marketing_channels_json);
    }
  } catch {
    marketingChannels = {};
  }

  return {
    email: String(custRow?.email ?? '').trim(),
    marketingOptIn: custRow?.marketing_opt_in !== false,
    marketingChannels,
    timezone: String(custRow?.timezone || 'Europe/Moscow'),
    telegramChatId: tgRow?.identity_value ? String(tgRow.identity_value).trim() : null,
    pushSubscriptions: pushRes.rows.map((r) => ({
      id: String(r.id),
      endpoint: String(r.endpoint),
      p256dh: String(r.p256dh),
      authKey: String(r.auth_key),
    })),
  };
}

export async function updateCustomerMarketingConsent(
  db: PgDatabase,
  customerId: string,
  input: {
    marketingOptIn?: boolean;
    marketingChannels?: Partial<Record<MarketingCampaignChannel, boolean>>;
    email?: string;
    timezone?: string;
  },
): Promise<{ ok: boolean }> {
  const existing = await getCustomerCommunicationProfile(db, customerId);
  const nextOptIn = input.marketingOptIn !== undefined ? input.marketingOptIn : existing.marketingOptIn;
  const nextChannels =
    input.marketingChannels !== undefined
      ? { ...existing.marketingChannels, ...input.marketingChannels }
      : existing.marketingChannels;
  const nextEmail = input.email !== undefined ? input.email.trim() : existing.email;
  const nextTz = input.timezone !== undefined ? input.timezone.trim() || 'Europe/Moscow' : existing.timezone;

  const res = await db.query(
    `UPDATE customers
     SET marketing_opt_in = $1,
         marketing_channels_json = $2,
         email = $3,
         timezone = $4
     WHERE id = $5
     RETURNING id`,
    [nextOptIn, JSON.stringify(nextChannels), nextEmail, nextTz, customerId],
  );
  return { ok: res.rows.length > 0 };
}

async function checkFrequencyCapExceeded(
  db: PgQueryExecutor,
  customerId: string,
  settings: CommunicationChannelSettings,
  nowMs = Date.now(),
): Promise<{ exceeded: boolean; reason?: string }> {
  const dayCutoff = nowMs - 24 * 60 * 60 * 1000;
  const weekCutoff = nowMs - 7 * 24 * 60 * 60 * 1000;

  const [campDay, campWeek, autoDay, autoWeek] = await Promise.all([
    db.queryOne<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM campaign_deliveries
       WHERE customer_id = $1 AND status IN ('sent', 'delivered') AND COALESCE(sent_at_ms, created_at_ms) >= $2`,
      [customerId, dayCutoff],
    ),
    db.queryOne<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM campaign_deliveries
       WHERE customer_id = $1 AND status IN ('sent', 'delivered') AND COALESCE(sent_at_ms, created_at_ms) >= $2`,
      [customerId, weekCutoff],
    ),
    db.queryOne<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM automation_runs
       WHERE customer_id = $1 AND status = 'sent' AND COALESCE(executed_at_ms, created_at_ms) >= $2`,
      [customerId, dayCutoff],
    ),
    db.queryOne<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM automation_runs
       WHERE customer_id = $1 AND status = 'sent' AND COALESCE(executed_at_ms, created_at_ms) >= $2`,
      [customerId, weekCutoff],
    ),
  ]);

  const totalDay = Number(campDay?.cnt ?? 0) + Number(autoDay?.cnt ?? 0);
  const totalWeek = Number(campWeek?.cnt ?? 0) + Number(autoWeek?.cnt ?? 0);

  if (settings.maxMarketingPerCustomerPerDay > 0 && totalDay >= settings.maxMarketingPerCustomerPerDay) {
    return {
      exceeded: true,
      reason: `Превышен дневной лимит маркетинговых сообщений (${totalDay}/${settings.maxMarketingPerCustomerPerDay}).`,
    };
  }
  if (settings.maxMarketingPerCustomerPerWeek > 0 && totalWeek >= settings.maxMarketingPerCustomerPerWeek) {
    return {
      exceeded: true,
      reason: `Превышен недельный лимит маркетинговых сообщений (${totalWeek}/${settings.maxMarketingPerCustomerPerWeek}).`,
    };
  }
  return { exceeded: false };
}

// ============================================================================
// REAL CHANNEL ADAPTERS (SMTP, WEB PUSH, TELEGRAM, SMS.RU, CABINET INBOX)
// ============================================================================

async function sendTelegramDirect(
  chatId: string,
  text: string,
): Promise<{ ok: boolean; providerMessageId?: string; error?: string }> {
  const botToken = getRuntimeIntegrationSecret('telegram', 'botToken') || (process.env.TELEGRAM_BOT_TOKEN ?? '').trim();
  if (!botToken || botToken.startsWith('MY_')) {
    return { ok: false, error: 'TELEGRAM_BOT_TOKEN не настроен.' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: { message_id?: number };
      description?: string;
    };
    if (res.ok && data.ok) {
      return {
        ok: true,
        providerMessageId: data.result?.message_id ? String(data.result.message_id) : `tg-${Date.now()}`,
      };
    }
    return { ok: false, error: data.description || `Telegram API HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Сетевая ошибка Telegram API' };
  } finally {
    clearTimeout(timer);
  }
}

export async function sendEmailViaSmtp(
  db: PgQueryExecutor,
  input: { to: string; subject: string; text: string },
): Promise<{ ok: boolean; providerMessageId?: string; error?: string }> {
  const cfg = await getCommunicationChannelSettings(db);
  if (!cfg.smtpEnabled || !cfg.smtpHost || !cfg.smtpFrom) {
    return { ok: false, error: 'SMTP-сервер не настроен или отключён.' };
  }
  const pass = await resolveSmtpPassword(db);
  try {
    const transporter = nodemailer.createTransport({
      host: cfg.smtpHost,
      port: cfg.smtpPort || 587,
      secure: Boolean(cfg.smtpSecure),
      auth: cfg.smtpUser ? { user: cfg.smtpUser, pass } : undefined,
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 10000,
    });
    const info = await transporter.sendMail({
      from: cfg.smtpFrom,
      to: input.to,
      subject: input.subject || 'Специальное предложение',
      text: input.text,
    });
    return {
      ok: true,
      providerMessageId: info.messageId || `smtp-${Date.now()}`,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Ошибка отправки SMTP',
    };
  }
}

export async function sendWebPushToSubscriptions(
  db: PgDatabase,
  subs: { id: string; endpoint: string; p256dh: string; authKey: string }[],
  payload: { title: string; body: string; url?: string },
): Promise<{ ok: boolean; providerMessageId?: string; error?: string }> {
  const [cfg, privKey] = await Promise.all([
    getCommunicationChannelSettings(db),
    resolveVapidPrivateKey(db),
  ]);
  if (!cfg.webPushEnabled || !cfg.vapidPublicKey || !privKey) {
    return { ok: false, error: 'Web Push (VAPID) не настроен.' };
  }
  if (subs.length === 0) {
    return { ok: false, error: 'У гостя нет активной Web Push подписки.' };
  }

  webpush.setVapidDetails(cfg.vapidSubject || 'mailto:hello@restavo.local', cfg.vapidPublicKey, privKey);
  const bodyJson = JSON.stringify(payload);
  let sentAny = false;
  let lastError = '';
  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.authKey },
        },
        bodyJson,
        { timeout: 8000 },
      );
      sentAny = true;
    } catch (err: unknown) {
      const statusCode = (err as { statusCode?: number })?.statusCode;
      if (statusCode === 404 || statusCode === 410) {
        await db.query('UPDATE web_push_subscriptions SET active = FALSE WHERE id = $1', [sub.id]);
      }
      lastError = err instanceof Error ? err.message : 'Ошибка Web Push';
    }
  }
  if (sentAny) {
    return { ok: true, providerMessageId: `push-${Date.now()}` };
  }
  return { ok: false, error: lastError || 'Не удалось доставить Web Push.' };
}

export async function insertCabinetNotification(
  db: PgQueryExecutor,
  input: {
    customerId: string;
    category: 'marketing' | 'operational';
    title: string;
    body: string;
    promoCode?: string | null;
    campaignId?: string | null;
    automationId?: string | null;
  },
): Promise<CabinetNotificationRecord> {
  const id = `cnot-${crypto.randomUUID().slice(0, 10)}`;
  const nowMs = Date.now();
  const createdAt = formatRuDateTime(nowMs);
  await db.query(
    `INSERT INTO cabinet_notifications (
       id, customer_id, category, title, body, promo_code, campaign_id, automation_id, read_at, created_at, created_at_ms
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NULL,$9,$10)`,
    [
      id,
      input.customerId,
      input.category,
      input.title.trim().slice(0, 140),
      input.body.trim().slice(0, 2000),
      input.promoCode ?? null,
      input.campaignId ?? null,
      input.automationId ?? null,
      createdAt,
      nowMs,
    ],
  );
  return {
    id,
    customerId: input.customerId,
    category: input.category,
    title: input.title.trim().slice(0, 140),
    body: input.body.trim().slice(0, 2000),
    promoCode: input.promoCode ?? null,
    campaignId: input.campaignId ?? null,
    automationId: input.automationId ?? null,
    readAt: null,
    createdAt,
    createdAtMs: nowMs,
  };
}

export async function listCustomerCabinetNotifications(
  db: PgQueryExecutor,
  customerId: string,
  limit = 30,
): Promise<CabinetNotificationRecord[]> {
  const res = await db.query<Record<string, unknown>>(
    `SELECT * FROM cabinet_notifications WHERE customer_id = $1 ORDER BY created_at_ms DESC LIMIT $2`,
    [customerId, Math.max(1, Math.min(100, limit))],
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    customerId: String(r.customer_id),
    category: (String(r.category) === 'operational' ? 'operational' : 'marketing') as 'marketing' | 'operational',
    title: String(r.title),
    body: String(r.body),
    promoCode: r.promo_code ? String(r.promo_code) : null,
    campaignId: r.campaign_id ? String(r.campaign_id) : null,
    automationId: r.automation_id ? String(r.automation_id) : null,
    readAt: r.read_at ? String(r.read_at) : null,
    createdAt: String(r.created_at),
    createdAtMs: Number(r.created_at_ms ?? 0),
  }));
}

export async function saveWebPushSubscription(
  db: PgDatabase,
  input: {
    customerId?: string | null;
    phoneDigits?: string;
    endpoint: string;
    p256dh: string;
    authKey: string;
    userAgent?: string;
  },
): Promise<WebPushSubscriptionRecord> {
  const nowMs = Date.now();
  const createdAt = formatRuDateTime(nowMs);
  const id = `wps-${crypto.randomUUID().slice(0, 10)}`;
  const digits = normalizePhoneDigits(input.phoneDigits ?? '');

  await db.query(
    `INSERT INTO web_push_subscriptions (
       id, customer_id, phone_digits, endpoint, p256dh, auth_key, user_agent, active, created_at, created_at_ms
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE,$8,$9)
     ON CONFLICT (endpoint) DO UPDATE SET
       customer_id = COALESCE(EXCLUDED.customer_id, web_push_subscriptions.customer_id),
       phone_digits = CASE WHEN EXCLUDED.phone_digits != '' THEN EXCLUDED.phone_digits ELSE web_push_subscriptions.phone_digits END,
       p256dh = EXCLUDED.p256dh,
       auth_key = EXCLUDED.auth_key,
       user_agent = EXCLUDED.user_agent,
       active = TRUE`,
    [
      id,
      input.customerId ?? null,
      digits,
      input.endpoint.trim(),
      input.p256dh.trim(),
      input.authKey.trim(),
      (input.userAgent ?? '').slice(0, 200),
      createdAt,
      nowMs,
    ],
  );
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM web_push_subscriptions WHERE endpoint = $1',
    [input.endpoint.trim()],
  );
  return {
    id: String(row?.id ?? id),
    customerId: row?.customer_id ? String(row.customer_id) : null,
    phoneDigits: String(row?.phone_digits ?? digits),
    endpoint: String(row?.endpoint ?? input.endpoint),
    userAgent: String(row?.user_agent ?? ''),
    active: Boolean(row?.active ?? true),
    createdAt: String(row?.created_at ?? createdAt),
    createdAtMs: Number(row?.created_at_ms ?? nowMs),
  };
}

// ============================================================================
// UNIFIED DISPATCHER (CONSENT + QUIET HOURS + FREQ CAP + FALLBACK)
// ============================================================================

export interface DispatchCustomerNotificationResult {
  status: CampaignDeliveryStatus;
  usedChannel: MarketingCampaignChannel;
  providerMessageId?: string | null;
  errorMessage: string;
}

export async function dispatchCustomerNotification(
  db: PgDatabase,
  input: {
    customer: Customer;
    channel: MarketingCampaignChannel;
    fallbackChannel?: MarketingCampaignChannel;
    category: 'marketing' | 'operational';
    subject?: string;
    message: string;
    promoCode?: string;
    campaignId?: string;
    automationId?: string;
    ignoreQuietHours?: boolean;
    ignoreFrequencyCap?: boolean;
    nowMs?: number;
  },
): Promise<DispatchCustomerNotificationResult> {
  const nowMs = input.nowMs ?? Date.now();
  const [settings, profile] = await Promise.all([
    getCommunicationChannelSettings(db),
    getCustomerCommunicationProfile(db, input.customer.id),
  ]);

  // 1. Marketing vs Operational Consent Separation (ARC-102)
  if (input.category === 'marketing') {
    if (!profile.marketingOptIn || profile.marketingChannels[input.channel] === false) {
      return {
        status: 'skipped_unsubscribed',
        usedChannel: input.channel,
        providerMessageId: null,
        errorMessage: 'Гость отписан от маркетинговых рассылок.',
      };
    }

    // 2. Quiet hours in customer's timezone
    if (!input.ignoreQuietHours && isWithinQuietHours(settings, profile.timezone, nowMs)) {
      return {
        status: 'skipped_quiet_hours',
        usedChannel: input.channel,
        providerMessageId: null,
        errorMessage: `Тихие часы (${settings.quietHoursStart}–${settings.quietHoursEnd}, ${profile.timezone}).`,
      };
    }

    // 3. Frequency capping
    if (!input.ignoreFrequencyCap) {
      const cap = await checkFrequencyCapExceeded(db, input.customer.id, settings, nowMs);
      if (cap.exceeded) {
        return {
          status: 'skipped_freq_cap',
          usedChannel: input.channel,
          providerMessageId: null,
          errorMessage: cap.reason || 'Превышен лимит частоты рассылок.',
        };
      }
    }
  }

  const effectiveMessage =
    input.category === 'marketing' &&
    input.channel === 'email_smtp' &&
    settings.unsubscribeFooterText
      ? `${input.message}\n\n---\n${settings.unsubscribeFooterText}`
      : input.message;

  const tryChannel = async (
    ch: MarketingCampaignChannel,
  ): Promise<{
    status: CampaignDeliveryStatus;
    providerMessageId?: string | null;
    errorMessage: string;
  }> => {
    if (ch === 'telegram_bot' || ch === 'telegram_mini_app') {
      if (!profile.telegramChatId) {
        return {
          status: 'skipped',
          errorMessage: !input.customer.telegramConnected
            ? 'У гостя не подключён Telegram.'
            : 'Отсутствует подтверждённый Telegram chat_id гостя.',
        };
      }
      const ready = await checkChannelProviderReady(db, ch);
      if (!ready.ready) {
        return { status: 'failed', errorMessage: ready.reason || 'Telegram-бот не настроен.' };
      }
      const res = await sendTelegramDirect(profile.telegramChatId, effectiveMessage);
      return res.ok
        ? { status: 'sent', providerMessageId: res.providerMessageId ?? null, errorMessage: '' }
        : { status: 'failed', errorMessage: res.error || 'Ошибка доставки Telegram.' };
    }

    if (ch === 'sms_ru') {
      const digits = normalizePhoneDigits(input.customer.phone);
      if (digits.length < 10) {
        return { status: 'skipped', errorMessage: 'У гостя некорректный номер телефона.' };
      }
      const ready = await checkChannelProviderReady(db, ch);
      if (!ready.ready) {
        return { status: 'failed', errorMessage: ready.reason || 'SMS-шлюз не настроен.' };
      }
      const res = await sendSmsRuMessage(db, {
        phoneDigits: digits,
        message: effectiveMessage,
        purpose: input.campaignId ? `campaign:${input.campaignId}` : `automation:${input.automationId ?? 'msg'}`,
      });
      return res.ok
        ? { status: 'sent', providerMessageId: res.providerSmsId ?? null, errorMessage: '' }
        : { status: 'failed', errorMessage: res.message };
    }

    if (ch === 'email_smtp') {
      if (!profile.email || !profile.email.includes('@')) {
        return { status: 'skipped', errorMessage: 'У гостя не указан email.' };
      }
      const ready = await checkChannelProviderReady(db, ch);
      if (!ready.ready) {
        return { status: 'failed', errorMessage: ready.reason || 'SMTP не настроен.' };
      }
      const res = await sendEmailViaSmtp(db, {
        to: profile.email,
        subject: input.subject || 'Специальное предложение',
        text: effectiveMessage,
      });
      return res.ok
        ? { status: 'sent', providerMessageId: res.providerMessageId ?? null, errorMessage: '' }
        : { status: 'failed', errorMessage: res.error || 'Ошибка SMTP.' };
    }

    if (ch === 'web_push') {
      if (profile.pushSubscriptions.length === 0) {
        return { status: 'skipped', errorMessage: 'У гостя нет активной Web Push подписки.' };
      }
      const ready = await checkChannelProviderReady(db, ch);
      if (!ready.ready) {
        return { status: 'failed', errorMessage: ready.reason || 'Web Push не настроен.' };
      }
      const res = await sendWebPushToSubscriptions(db, profile.pushSubscriptions, {
        title: input.subject || 'Новое предложение',
        body: effectiveMessage.slice(0, 240),
        url: input.promoCode ? `/?promo=${encodeURIComponent(input.promoCode)}` : '/',
      });
      return res.ok
        ? { status: 'sent', providerMessageId: res.providerMessageId ?? null, errorMessage: '' }
        : { status: 'failed', errorMessage: res.error || 'Ошибка Web Push.' };
    }

    // cabinet_inbox
    const ready = await checkChannelProviderReady(db, 'cabinet_inbox');
    if (!ready.ready) {
      return { status: 'failed', errorMessage: ready.reason || 'Канал кабинета отключён.' };
    }
    const notif = await insertCabinetNotification(db, {
      customerId: input.customer.id,
      category: input.category,
      title: input.subject || 'Персональное предложение',
      body: effectiveMessage,
      promoCode: input.promoCode ?? null,
      campaignId: input.campaignId ?? null,
      automationId: input.automationId ?? null,
    });
    return { status: 'delivered', providerMessageId: notif.id, errorMessage: '' };
  };

  const primaryRes = await tryChannel(input.channel);
  if (primaryRes.status === 'sent' || primaryRes.status === 'delivered') {
    return { ...primaryRes, usedChannel: input.channel };
  }

  const fb = input.fallbackChannel || (settings.defaultFallbackChannel || undefined);
  if (fb && fb !== input.channel) {
    if (input.category === 'marketing' && profile.marketingChannels[fb] === false) {
      return { ...primaryRes, usedChannel: input.channel };
    }
    const fbRes = await tryChannel(fb);
    if (fbRes.status === 'sent' || fbRes.status === 'delivered') {
      return { ...fbRes, usedChannel: fb };
    }
  }

  return { ...primaryRes, usedChannel: input.channel };
}
