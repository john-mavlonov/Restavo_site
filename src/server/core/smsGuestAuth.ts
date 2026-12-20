import crypto from 'node:crypto';
import type {
  CustomerIdentityRecord,
  GuestAuthMethod,
  GuestSessionRecord,
  SmsDeliveryLogRecord,
  SmsGatewayConfig,
} from '../../types/domain.ts';
import type { PgDatabase, PgQueryExecutor } from '../pg/client.ts';
import {
  deleteVaultSecret,
  maskSecretPreview,
  readVaultSecret,
  upsertVaultSecret,
} from './secretVault.ts';
import {
  formatRussianPhone,
  normalizePhoneDigits,
  signGuestToken,
  verifyGuestToken,
  type GuestPrincipal,
} from '../loyalty.ts';

const SMS_CONFIG_SETTING_KEY = 'sms_gateway_config';
const GUEST_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_WINDOW_MS = 10 * 60 * 1000;

interface StoredSmsMetaConfig {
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

const DEFAULT_SMS_META: StoredSmsMetaConfig = {
  enabled: false,
  sender: 'RESTAVO',
  apiBaseUrl: 'https://sms.ru',
  apiIdConfigured: false,
  apiIdMasked: '',
  requireAuthForCheckout: false,
  enabledAuthMethods: ['sms', 'telegram'],
  otpRateLimitPerPhone: 5,
  otpRateLimitPerIp: 20,
  healthStatus: 'untested',
};

interface ActiveOtpRecord {
  codeHash: string;
  expiresAtMs: number;
  attempts: number;
}

const activeOtpMap = new Map<string, ActiveOtpRecord>();
const phoneRateMap = new Map<string, number[]>();
const ipRateMap = new Map<string, number[]>();

const OTP_HMAC_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? `sms-otp:${process.env.SESSION_SECRET}`
    : crypto.randomBytes(32).toString('hex');

function hashOtp(phoneDigits: string, code: string): string {
  return crypto
    .createHmac('sha256', OTP_HMAC_SECRET)
    .update(`v2:${phoneDigits}:${code}`)
    .digest('hex');
}

function hashGuestToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function formatRuTimestamp(ms = Date.now()): string {
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}.${mm} ${hh}:${min}`;
}

async function fetchSmsWithTimeout(url: string, init?: RequestInit, timeoutMs = 8000): Promise<Response> {
  const effective = Number(process.env.RESTAVO_SMS_TIMEOUT_MS || timeoutMs);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(200, effective));
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function getSmsGatewayConfig(db: PgQueryExecutor): Promise<SmsGatewayConfig> {
  const row = await db.queryOne<{ value_json: string }>(
    'SELECT value_json FROM app_settings WHERE key = $1',
    [SMS_CONFIG_SETTING_KEY],
  );
  let parsed: Partial<StoredSmsMetaConfig> = {};
  if (row?.value_json) {
    try {
      parsed = JSON.parse(row.value_json) as Partial<StoredSmsMetaConfig>;
    } catch {
      parsed = {};
    }
  }
  const envApiId = (process.env.SMS_RU_API_ID ?? '').trim();
  const hasEnvKey = Boolean(envApiId && !envApiId.startsWith('MY_'));
  const apiIdConfigured = Boolean(parsed.apiIdConfigured || hasEnvKey);
  const apiIdMasked =
    parsed.apiIdMasked || (hasEnvKey ? maskSecretPreview(envApiId) : '');

  return {
    provider: 'sms_ru',
    enabled: Boolean(parsed.enabled ?? (apiIdConfigured ? true : false)),
    sender: String(parsed.sender ?? DEFAULT_SMS_META.sender),
    apiBaseUrl: String(parsed.apiBaseUrl || DEFAULT_SMS_META.apiBaseUrl).replace(/\/+$/, ''),
    apiIdConfigured,
    apiIdMasked,
    requireAuthForCheckout: Boolean(parsed.requireAuthForCheckout ?? false),
    enabledAuthMethods:
      Array.isArray(parsed.enabledAuthMethods) && parsed.enabledAuthMethods.length > 0
        ? parsed.enabledAuthMethods
        : ['sms', 'telegram'],
    otpRateLimitPerPhone: Math.max(1, Math.min(30, Number(parsed.otpRateLimitPerPhone ?? 5))),
    otpRateLimitPerIp: Math.max(3, Math.min(200, Number(parsed.otpRateLimitPerIp ?? 20))),
    healthStatus: parsed.healthStatus ?? 'untested',
    lastHealthCheckAt: parsed.lastHealthCheckAt,
    lastHealthError: parsed.lastHealthError,
    updatedAt: parsed.updatedAt,
  };
}

export async function readSmsRuApiId(db: PgQueryExecutor): Promise<string> {
  const vault = await readVaultSecret(db, 'sms_gateway', 'sms_ru', 'apiId');
  if (vault?.plaintext) return vault.plaintext.trim();
  const envApiId = (process.env.SMS_RU_API_ID ?? '').trim();
  if (envApiId && !envApiId.startsWith('MY_')) return envApiId;
  return '';
}

export async function saveSmsGatewayConfig(
  db: PgDatabase,
  input: {
    enabled?: boolean;
    sender?: string;
    apiBaseUrl?: string;
    apiId?: string;
    clearApiId?: boolean;
    requireAuthForCheckout?: boolean;
    enabledAuthMethods?: GuestAuthMethod[];
    otpRateLimitPerPhone?: number;
    otpRateLimitPerIp?: number;
  },
  actor: { id?: string; name?: string },
): Promise<SmsGatewayConfig> {
  const current = await getSmsGatewayConfig(db);
  let apiIdConfigured = current.apiIdConfigured;
  let apiIdMasked = current.apiIdMasked;

  if (input.clearApiId) {
    await deleteVaultSecret(db, {
      scope: 'sms_gateway',
      provider: 'sms_ru',
      secretKey: 'apiId',
      actorId: actor.id,
      actorName: actor.name,
    });
    apiIdConfigured = false;
    apiIdMasked = '';
  } else if (input.apiId && input.apiId.trim()) {
    const saved = await upsertVaultSecret(db, {
      scope: 'sms_gateway',
      provider: 'sms_ru',
      secretKey: 'apiId',
      plaintext: input.apiId.trim(),
      actorId: actor.id,
      actorName: actor.name,
    });
    apiIdConfigured = true;
    apiIdMasked = saved.maskedPreview;
  }

  const next: StoredSmsMetaConfig = {
    enabled: input.enabled ?? current.enabled,
    sender: (input.sender ?? current.sender).trim().slice(0, 24) || 'RESTAVO',
    apiBaseUrl:
      (input.apiBaseUrl !== undefined ? input.apiBaseUrl.trim() : current.apiBaseUrl).replace(/\/+$/, '') ||
      'https://sms.ru',
    apiIdConfigured,
    apiIdMasked,
    requireAuthForCheckout: input.requireAuthForCheckout ?? current.requireAuthForCheckout,
    enabledAuthMethods:
      input.enabledAuthMethods && input.enabledAuthMethods.length > 0
        ? input.enabledAuthMethods
        : current.enabledAuthMethods,
    otpRateLimitPerPhone:
      input.otpRateLimitPerPhone !== undefined
        ? Math.max(1, Math.min(30, Math.round(input.otpRateLimitPerPhone)))
        : current.otpRateLimitPerPhone,
    otpRateLimitPerIp:
      input.otpRateLimitPerIp !== undefined
        ? Math.max(3, Math.min(200, Math.round(input.otpRateLimitPerIp)))
        : current.otpRateLimitPerIp,
    healthStatus: input.apiId ? 'untested' : current.healthStatus,
    lastHealthCheckAt: current.lastHealthCheckAt,
    lastHealthError: current.lastHealthError,
    updatedAt: new Date().toISOString(),
  };

  await db.query(
    `INSERT INTO app_settings (key, value_json, updated_at, revision)
     VALUES ($1, $2, NOW(), 1)
     ON CONFLICT (key) DO UPDATE SET
       value_json = EXCLUDED.value_json,
       updated_at = NOW(),
       revision = app_settings.revision + 1`,
    [SMS_CONFIG_SETTING_KEY, JSON.stringify(next)],
  );

  return getSmsGatewayConfig(db);
}

async function updateSmsHealth(
  db: PgQueryExecutor,
  status: 'ok' | 'error',
  errorMsg: string,
): Promise<SmsGatewayConfig> {
  const current = await getSmsGatewayConfig(db);
  const next: StoredSmsMetaConfig = {
    enabled: current.enabled,
    sender: current.sender,
    apiBaseUrl: current.apiBaseUrl,
    apiIdConfigured: current.apiIdConfigured,
    apiIdMasked: current.apiIdMasked,
    requireAuthForCheckout: current.requireAuthForCheckout,
    enabledAuthMethods: current.enabledAuthMethods,
    otpRateLimitPerPhone: current.otpRateLimitPerPhone,
    otpRateLimitPerIp: current.otpRateLimitPerIp,
    healthStatus: status,
    lastHealthCheckAt: new Date().toISOString(),
    lastHealthError: errorMsg,
    updatedAt: new Date().toISOString(),
  };
  await db.query(
    `INSERT INTO app_settings (key, value_json, updated_at, revision)
     VALUES ($1, $2, NOW(), 1)
     ON CONFLICT (key) DO UPDATE SET
       value_json = EXCLUDED.value_json,
       updated_at = NOW(),
       revision = app_settings.revision + 1`,
    [SMS_CONFIG_SETTING_KEY, JSON.stringify(next)],
  );
  return getSmsGatewayConfig(db);
}

export async function recordSmsDeliveryLog(
  db: PgQueryExecutor,
  entry: {
    phoneDigits: string;
    purpose: string;
    status: 'sent' | 'failed' | 'rate_limited';
    providerSmsId?: string;
    providerCode?: string;
    providerError?: string;
    ipAddress?: string;
  },
): Promise<void> {
  const nowMs = Date.now();
  await db.query(
    `INSERT INTO sms_delivery_logs (
      id, provider, phone_digits, purpose, status, provider_sms_id, provider_code,
      provider_error, ip_address, created_at, created_at_ms
    ) VALUES ($1,'sms_ru',$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      `smsl-${crypto.randomUUID().slice(0, 10)}`,
      entry.phoneDigits,
      entry.purpose,
      entry.status,
      entry.providerSmsId ?? null,
      entry.providerCode ?? null,
      (entry.providerError ?? '').slice(0, 300),
      (entry.ipAddress ?? '').slice(0, 64),
      formatRuTimestamp(nowMs),
      nowMs,
    ],
  );
}

export async function listSmsDeliveryLogs(
  db: PgQueryExecutor,
  limit = 80,
): Promise<SmsDeliveryLogRecord[]> {
  const safeLimit = Math.max(1, Math.min(300, Math.round(limit)));
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM sms_delivery_logs ORDER BY created_at_ms DESC LIMIT $1',
    [safeLimit],
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    provider: String(r.provider),
    phoneDigits: String(r.phone_digits),
    purpose: String(r.purpose),
    status: String(r.status) as SmsDeliveryLogRecord['status'],
    providerSmsId: r.provider_sms_id ? String(r.provider_sms_id) : undefined,
    providerCode: r.provider_code ? String(r.provider_code) : undefined,
    providerError: r.provider_error ? String(r.provider_error) : undefined,
    ipAddress: String(r.ip_address ?? ''),
    createdAt: String(r.created_at),
    createdAtMs: Number(r.created_at_ms),
  }));
}

/**
 * Real SMS.ru HTTP adapter (`GET/POST {apiBaseUrl}/sms/send?json=1`).
 */
export async function sendSmsRuMessage(
  db: PgQueryExecutor,
  input: {
    phoneDigits: string;
    message: string;
    purpose: string;
    ipAddress?: string;
  },
): Promise<{
  ok: boolean;
  statusCode: number;
  code: string;
  message: string;
  providerSmsId?: string;
}> {
  const cfg = await getSmsGatewayConfig(db);
  const apiId = await readSmsRuApiId(db);

  if (!cfg.enabled || !apiId) {
    await recordSmsDeliveryLog(db, {
      phoneDigits: input.phoneDigits,
      purpose: input.purpose,
      status: 'failed',
      providerError: 'SMS.ru не настроен или отключён администратором.',
      ipAddress: input.ipAddress,
    });
    return {
      ok: false,
      statusCode: 503,
      code: 'SMS_GATEWAY_NOT_CONFIGURED',
      message: 'SMS-шлюз SMS.ru не настроен. Настройте API-ключ в разделе «Интеграции → SMS и авторизация».',
    };
  }

  try {
    const params = new URLSearchParams({
      api_id: apiId,
      to: input.phoneDigits,
      msg: input.message,
      json: '1',
    });
    if (cfg.sender) {
      params.set('from', cfg.sender);
    }

    const res = await fetchSmsWithTimeout(`${cfg.apiBaseUrl}/sms/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });

    if (!res.ok) {
      const errText = (await res.text().catch(() => `HTTP ${res.status}`)).slice(0, 200);
      await recordSmsDeliveryLog(db, {
        phoneDigits: input.phoneDigits,
        purpose: input.purpose,
        status: 'failed',
        providerCode: String(res.status),
        providerError: `SMS.ru HTTP ${res.status}: ${errText}`,
        ipAddress: input.ipAddress,
      });
      return {
        ok: false,
        statusCode: 502,
        code: 'SMS_PROVIDER_ERROR',
        message: `Ошибка отправки SMS через SMS.ru (HTTP ${res.status}). Попробуйте позже.`,
      };
    }

    const data = (await res.json().catch(() => ({}))) as {
      status?: string;
      status_code?: number;
      status_text?: string;
      sms?: Record<string, { status?: string; status_code?: number; sms_id?: string; status_text?: string }>;
    };

    const topCode = Number(data.status_code ?? 0);
    const perNumber = data.sms?.[input.phoneDigits] ?? Object.values(data.sms ?? {})[0];
    const smsCode = Number(perNumber?.status_code ?? topCode);
    const isOk = data.status === 'OK' && topCode === 100 && (!perNumber || perNumber.status === 'OK' || smsCode === 100);

    if (!isOk) {
      const errMsg = perNumber?.status_text || data.status_text || `Код ошибки SMS.ru: ${smsCode || topCode}`;
      await recordSmsDeliveryLog(db, {
        phoneDigits: input.phoneDigits,
        purpose: input.purpose,
        status: 'failed',
        providerCode: String(smsCode || topCode),
        providerError: errMsg,
        ipAddress: input.ipAddress,
      });
      return {
        ok: false,
        statusCode: 502,
        code: 'SMS_DELIVERY_REJECTED',
        message: `SMS.ru отклонил отправку сообщения: ${errMsg}`,
      };
    }

    const smsId = perNumber?.sms_id ? String(perNumber.sms_id) : `smsru-${Date.now()}`;
    await recordSmsDeliveryLog(db, {
      phoneDigits: input.phoneDigits,
      purpose: input.purpose,
      status: 'sent',
      providerSmsId: smsId,
      providerCode: '100',
      ipAddress: input.ipAddress,
    });
    return {
      ok: true,
      statusCode: 200,
      code: 'SMS_SENT',
      message: 'SMS-код отправлен через SMS.ru.',
      providerSmsId: smsId,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Таймаут соединения с SMS.ru';
    await recordSmsDeliveryLog(db, {
      phoneDigits: input.phoneDigits,
      purpose: input.purpose,
      status: 'failed',
      providerError: errMsg,
      ipAddress: input.ipAddress,
    });
    return {
      ok: false,
      statusCode: 504,
      code: 'SMS_PROVIDER_TIMEOUT',
      message: `SMS.ru не ответил вовремя: ${errMsg}`,
    };
  }
}

export async function testSmsGatewayConnection(
  db: PgQueryExecutor,
  testPhoneRaw?: string,
  ipAddress?: string,
): Promise<{ ok: boolean; details: string; balanceRub?: number; config: SmsGatewayConfig }> {
  const cfg = await getSmsGatewayConfig(db);
  const apiId = await readSmsRuApiId(db);
  if (!apiId) {
    const updated = await updateSmsHealth(db, 'error', 'API-ключ SMS.ru не сохранён в Vault.');
    return { ok: false, details: 'API-ключ SMS.ru не сохранён в Secret Vault.', config: updated };
  }

  try {
    if (testPhoneRaw && testPhoneRaw.trim()) {
      const digits = normalizePhoneDigits(testPhoneRaw);
      if (!digits) {
        return { ok: false, details: 'Укажите корректный тестовый номер телефона.', config: cfg };
      }
      const sendRes = await sendSmsRuMessage(db, {
        phoneDigits: digits,
        message: 'RESTAVO: тестовое сообщение проверки шлюза SMS.ru.',
        purpose: 'admin_health_test',
        ipAddress,
      });
      const updated = await updateSmsHealth(db, sendRes.ok ? 'ok' : 'error', sendRes.ok ? '' : sendRes.message);
      return { ok: sendRes.ok, details: sendRes.message, config: updated };
    }

    const res = await fetchSmsWithTimeout(
      `${cfg.apiBaseUrl}/my/balance?api_id=${encodeURIComponent(apiId)}&json=1`,
      { method: 'GET' },
    );
    if (!res.ok) {
      const msg = `SMS.ru ответил HTTP ${res.status}`;
      const updated = await updateSmsHealth(db, 'error', msg);
      return { ok: false, details: msg, config: updated };
    }
    const data = (await res.json().catch(() => ({}))) as {
      status?: string;
      status_code?: number;
      balance?: number;
      status_text?: string;
    };
    if (data.status === 'OK' && Number(data.status_code) === 100) {
      const balanceRub = Number(data.balance ?? 0);
      const updated = await updateSmsHealth(db, 'ok', '');
      return {
        ok: true,
        balanceRub,
        details: `Соединение с SMS.ru успешно. Баланс: ${balanceRub.toLocaleString('ru-RU')} ₽.`,
        config: updated,
      };
    }
    const msg = data.status_text || `SMS.ru отклонил api_id (код ${data.status_code ?? 'unknown'})`;
    const updated = await updateSmsHealth(db, 'error', msg);
    return { ok: false, details: msg, config: updated };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Сетевая ошибка при проверке SMS.ru';
    const updated = await updateSmsHealth(db, 'error', msg);
    return { ok: false, details: msg, config: updated };
  }
}

function pruneAndCheckRate(map: Map<string, number[]>, key: string, maxCount: number, nowMs: number): boolean {
  const list = (map.get(key) ?? []).filter((ts) => nowMs - ts < OTP_WINDOW_MS);
  if (list.length >= maxCount) {
    map.set(key, list);
    return false;
  }
  list.push(nowMs);
  map.set(key, list);
  return true;
}

/**
 * ARC-122: Honest Guest OTP Request via SMS.ru.
 * NEVER returns `demoCode` in any response! Returns 503 if SMS.ru is not configured.
 */
export async function requestGuestOtpViaSms(
  db: PgQueryExecutor,
  phoneRaw: string,
  ipAddress: string,
): Promise<
  | { ok: true; phoneDigits: string; formattedPhone: string; expiresInSec: number }
  | { ok: false; status: number; code: string; error: string }
> {
  const phoneDigits = normalizePhoneDigits(phoneRaw);
  if (!phoneDigits) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PHONE',
      error: 'Введите корректный номер телефона (10–11 цифр).',
    };
  }

  const cfg = await getSmsGatewayConfig(db);
  const nowMs = Date.now();
  const cleanIp = (ipAddress || 'unknown').trim();
  // Group IPv4 subnet (/24) for anti-fraud burst protection alongside exact IP
  const subnetKey = cleanIp.includes('.') ? cleanIp.split('.').slice(0, 3).join('.') : cleanIp;

  if (!pruneAndCheckRate(phoneRateMap, phoneDigits, cfg.otpRateLimitPerPhone, nowMs)) {
    await recordSmsDeliveryLog(db, {
      phoneDigits,
      purpose: 'guest_otp',
      status: 'rate_limited',
      providerError: 'Превышен лимит запросов OTP на номер телефона.',
      ipAddress: cleanIp,
    });
    return {
      ok: false,
      status: 429,
      code: 'OTP_PHONE_RATE_LIMITED',
      error: 'Слишком много запросов кода на этот номер. Подождите 10 минут.',
    };
  }

  if (!pruneAndCheckRate(ipRateMap, subnetKey, cfg.otpRateLimitPerIp, nowMs)) {
    await recordSmsDeliveryLog(db, {
      phoneDigits,
      purpose: 'guest_otp',
      status: 'rate_limited',
      providerError: 'Превышен лимит запросов OTP с IP/подсети.',
      ipAddress: cleanIp,
    });
    return {
      ok: false,
      status: 429,
      code: 'OTP_IP_RATE_LIMITED',
      error: 'Слишком много попыток входа с вашего адреса. Попробуйте позже.',
    };
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const sendRes = await sendSmsRuMessage(db, {
    phoneDigits,
    message: `Код входа RESTAVO: ${code}. Никому не сообщайте код.`,
    purpose: 'guest_otp',
    ipAddress: cleanIp,
  });

  if (!sendRes.ok) {
    return {
      ok: false,
      status: sendRes.statusCode,
      code: sendRes.code,
      error: sendRes.message,
    };
  }

  activeOtpMap.set(phoneDigits, {
    codeHash: hashOtp(phoneDigits, code),
    expiresAtMs: nowMs + OTP_TTL_MS,
    attempts: 0,
  });

  // Prune expired OTPs
  for (const [k, v] of activeOtpMap.entries()) {
    if (v.expiresAtMs < nowMs) activeOtpMap.delete(k);
  }

  return {
    ok: true,
    phoneDigits,
    formattedPhone: formatRussianPhone(phoneDigits),
    expiresInSec: Math.floor(OTP_TTL_MS / 1000),
  };
}

export function verifyGuestOtpStrict(
  phoneRaw: string,
  codeRaw: string,
): { ok: true; phoneDigits: string; formattedPhone: string } | { ok: false; status: number; error: string } {
  const phoneDigits = normalizePhoneDigits(phoneRaw);
  const code = String(codeRaw ?? '').replace(/\D/g, '');
  if (!phoneDigits || code.length !== 6) {
    return { ok: false, status: 400, error: 'Введите номер телефона и 6-значный код из SMS.' };
  }

  const entry = activeOtpMap.get(phoneDigits);
  if (!entry) {
    return { ok: false, status: 401, error: 'Код не найден или уже использован. Запросите новый SMS-код.' };
  }
  if (Date.now() > entry.expiresAtMs) {
    activeOtpMap.delete(phoneDigits);
    return { ok: false, status: 401, error: 'Срок действия SMS-кода истёк. Запросите новый код.' };
  }
  if (entry.attempts >= OTP_MAX_ATTEMPTS) {
    activeOtpMap.delete(phoneDigits);
    return { ok: false, status: 429, error: 'Превышено число попыток ввода. Запросите новый SMS-код.' };
  }

  entry.attempts += 1;
  const candidate = Buffer.from(hashOtp(phoneDigits, code), 'hex');
  const expected = Buffer.from(entry.codeHash, 'hex');
  if (candidate.length !== expected.length || !crypto.timingSafeEqual(candidate, expected)) {
    return { ok: false, status: 401, error: 'Неверный код подтверждения.' };
  }

  activeOtpMap.delete(phoneDigits);
  return {
    ok: true,
    phoneDigits,
    formattedPhone: formatRussianPhone(phoneDigits),
  };
}

// ---------------- MANAGED GUEST SESSIONS & VERIFIED IDENTITIES (ARC-122) ----------------

export async function ensureVerifiedIdentity(
  db: PgQueryExecutor,
  input: {
    customerId: string;
    identityType: 'phone' | 'telegram' | 'email';
    identityValue: string;
    isPrimary?: boolean;
  },
): Promise<CustomerIdentityRecord> {
  const nowMs = Date.now();
  const id = `cid-${crypto.randomUUID().slice(0, 10)}`;
  await db.query(
    `INSERT INTO customer_identities (
      id, customer_id, identity_type, identity_value, verified_at_ms, is_primary, created_at_ms
    ) VALUES ($1,$2,$3,$4,$5,$6,$5)
    ON CONFLICT (identity_type, identity_value) DO UPDATE SET
      verified_at_ms = EXCLUDED.verified_at_ms`,
    [id, input.customerId, input.identityType, input.identityValue, nowMs, input.isPrimary ?? true],
  );
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM customer_identities WHERE identity_type = $1 AND identity_value = $2',
    [input.identityType, input.identityValue],
  );
  return {
    id: String(row!.id),
    customerId: String(row!.customer_id),
    identityType: String(row!.identity_type) as CustomerIdentityRecord['identityType'],
    identityValue: String(row!.identity_value),
    verifiedAtMs: Number(row!.verified_at_ms),
    isPrimary: Boolean(row!.is_primary),
    createdAtMs: Number(row!.created_at_ms),
  };
}

export async function listCustomerIdentities(
  db: PgQueryExecutor,
  customerId: string,
): Promise<CustomerIdentityRecord[]> {
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM customer_identities WHERE customer_id = $1 ORDER BY is_primary DESC, created_at_ms ASC',
    [customerId],
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    customerId: String(r.customer_id),
    identityType: String(r.identity_type) as CustomerIdentityRecord['identityType'],
    identityValue: String(r.identity_value),
    verifiedAtMs: Number(r.verified_at_ms),
    isPrimary: Boolean(r.is_primary),
    createdAtMs: Number(r.created_at_ms),
  }));
}

export async function createManagedGuestSession(
  db: PgQueryExecutor,
  input: {
    customerId: string;
    phoneDigits: string;
    userAgent?: string;
    ipAddress?: string;
  },
): Promise<{ token: string; sessionId: string }> {
  const token = signGuestToken({
    customerId: input.customerId,
    phoneDigits: input.phoneDigits,
  });
  const tokenHash = hashGuestToken(token);
  const nowMs = Date.now();
  const sessionId = `gses-${crypto.randomUUID().slice(0, 12)}`;

  await db.query(
    `INSERT INTO guest_sessions (
      id, customer_id, phone_digits, token_hash, user_agent, ip_address,
      created_at, created_at_ms, last_seen_at_ms, expires_at_ms, revoked_at_ms
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9,NULL)`,
    [
      sessionId,
      input.customerId,
      input.phoneDigits,
      tokenHash,
      (input.userAgent ?? '').slice(0, 240),
      (input.ipAddress ?? '').slice(0, 64),
      formatRuTimestamp(nowMs),
      nowMs,
      nowMs + GUEST_SESSION_TTL_MS,
    ],
  );

  return { token, sessionId };
}

export async function verifyManagedGuestSession(
  db: PgQueryExecutor,
  token: string,
): Promise<(GuestPrincipal & { sessionId?: string }) | null> {
  const principal = verifyGuestToken(token);
  if (!principal) return null;

  const tokenHash = hashGuestToken(token);
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT id, expires_at_ms, revoked_at_ms FROM guest_sessions WHERE token_hash = $1',
    [tokenHash],
  );
  if (!row) {
    // Allow legacy pre-migration stateless token ONLY if customer has zero managed sessions recorded
    const countRow = await db.queryOne<{ cnt: string | number }>(
      'SELECT COUNT(*) AS cnt FROM guest_sessions WHERE customer_id = $1',
      [principal.customerId],
    );
    if (Number(countRow?.cnt ?? 0) === 0) {
      return principal;
    }
    return null;
  }
  if (row.revoked_at_ms !== null && row.revoked_at_ms !== undefined) {
    return null;
  }
  if (Date.now() > Number(row.expires_at_ms)) {
    return null;
  }

  await db.query('UPDATE guest_sessions SET last_seen_at_ms = $1 WHERE id = $2', [
    Date.now(),
    String(row.id),
  ]);
  return { ...principal, sessionId: String(row.id) };
}

export async function listGuestSessions(
  db: PgQueryExecutor,
  customerId: string,
  currentSessionId?: string,
): Promise<GuestSessionRecord[]> {
  const res = await db.query<Record<string, unknown>>(
    `SELECT * FROM guest_sessions
     WHERE customer_id = $1 AND revoked_at_ms IS NULL AND expires_at_ms > $2
     ORDER BY last_seen_at_ms DESC`,
    [customerId, Date.now()],
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    customerId: String(r.customer_id),
    phoneDigits: String(r.phone_digits),
    userAgent: String(r.user_agent ?? ''),
    ipAddress: String(r.ip_address ?? ''),
    createdAt: String(r.created_at),
    createdAtMs: Number(r.created_at_ms),
    lastSeenAtMs: Number(r.last_seen_at_ms),
    expiresAtMs: Number(r.expires_at_ms),
    revokedAtMs: r.revoked_at_ms !== null && r.revoked_at_ms !== undefined ? Number(r.revoked_at_ms) : null,
    isCurrent: currentSessionId ? String(r.id) === currentSessionId : false,
  }));
}

export async function revokeGuestSession(
  db: PgQueryExecutor,
  customerId: string,
  sessionId: string,
): Promise<boolean> {
  const res = await db.query(
    'UPDATE guest_sessions SET revoked_at_ms = $1 WHERE id = $2 AND customer_id = $3 AND revoked_at_ms IS NULL',
    [Date.now(), sessionId, customerId],
  );
  return res.rowCount > 0;
}

export async function revokeOtherGuestSessions(
  db: PgQueryExecutor,
  customerId: string,
  keepSessionId?: string,
): Promise<number> {
  const nowMs = Date.now();
  if (keepSessionId) {
    const res = await db.query(
      'UPDATE guest_sessions SET revoked_at_ms = $1 WHERE customer_id = $2 AND id != $3 AND revoked_at_ms IS NULL',
      [nowMs, customerId, keepSessionId],
    );
    return res.rowCount;
  }
  const res = await db.query(
    'UPDATE guest_sessions SET revoked_at_ms = $1 WHERE customer_id = $2 AND revoked_at_ms IS NULL',
    [nowMs, customerId],
  );
  return res.rowCount;
}
