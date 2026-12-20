import crypto from 'node:crypto';
import type { PgDatabase } from './pg/client.ts';
import type {
  IntegrationConfigView,
  IntegrationProviderId,
  IntegrationSecretFieldView,
  IntegrationTestResult,
} from '../types/domain.ts';
import {
  buildVaultAad,
  decryptWithVaultKey,
  deleteVaultSecret,
  purgeLegacyDbVaultSeed,
  upsertVaultSecret,
} from './core/secretVault.ts';

interface SecretFieldDef {
  key: string;
  label: string;
  envVar: string;
}

interface ProviderDefinition {
  provider: IntegrationProviderId;
  title: string;
  subtitle: string;
  defaultPublicConfig: Record<string, string | boolean>;
  secrets: SecretFieldDef[];
}

export const INTEGRATION_DEFINITIONS: Record<IntegrationProviderId, ProviderDefinition> = {
  telegram: {
    provider: 'telegram',
    title: 'Telegram Bot',
    subtitle: 'Отправка карточек заказов на кухню, статусы по inline-кнопкам и вебхуки.',
    defaultPublicConfig: {
      botUsername: '',
      webhookMode: 'auto',
    },
    secrets: [
      { key: 'botToken', label: 'Токен бота (BotFather)', envVar: 'TELEGRAM_BOT_TOKEN' },
      {
        key: 'webhookSecret',
        label: 'Секрет Webhook (X-Telegram-Bot-Api-Secret-Token)',
        envVar: 'TELEGRAM_WEBHOOK_SECRET',
      },
    ],
  },
  dadata: {
    provider: 'dadata',
    title: 'DaData (подсказки адресов)',
    subtitle: 'Живой автокомплит улиц, домов и точных GPS-координат для автовыбора филиала.',
    defaultPublicConfig: {
      cityHint: 'Санкт-Петербург',
    },
    secrets: [{ key: 'apiKey', label: 'API-ключ DaData', envVar: 'DADATA_API_KEY' }],
  },
  tbank: {
    provider: 'tbank',
    title: 'Т-Банк (Эквайринг / СБП)',
    subtitle: 'Приём онлайн-оплаты картами и через Систему быстрых платежей.',
    defaultPublicConfig: {
      mode: 'live',
    },
    secrets: [
      { key: 'terminalKey', label: 'TerminalKey терминала', envVar: 'TBANK_TERMINAL_KEY' },
      { key: 'password', label: 'Пароль терминала', envVar: 'TBANK_PASSWORD' },
    ],
  },
  yookassa: {
    provider: 'yookassa',
    title: 'ЮKassa',
    subtitle: 'Онлайн-оплата заказа банковской картой и SberPay / ЮMoney.',
    defaultPublicConfig: {
      mode: 'live',
    },
    secrets: [
      { key: 'shopId', label: 'Shop ID магазина', envVar: 'YOOKASSA_SHOP_ID' },
      { key: 'secretKey', label: 'Секретный ключ ЮKassa', envVar: 'YOOKASSA_SECRET_KEY' },
    ],
  },
  sms: {
    provider: 'sms',
    title: 'SMS-шлюз (OTP-авторизация)',
    subtitle: 'Отправка одноразовых SMS-кодов для входа гостей в личный кабинет.',
    defaultPublicConfig: {
      providerName: 'SMS.ru',
      senderName: 'RiceRoll',
    },
    secrets: [{ key: 'apiKey', label: 'API-ключ SMS-шлюза', envVar: 'SMS_API_KEY' }],
  },
};

export const INTEGRATION_PROVIDER_IDS: IntegrationProviderId[] = [
  'telegram',
  'dadata',
  'tbank',
  'yookassa',
  'sms',
];

interface CachedProviderRuntime {
  enabled: boolean;
  publicConfig: Record<string, string | boolean>;
  decryptedSecrets: Record<string, string>;
}

const runtimeIntegrationsCache = new Map<IntegrationProviderId, CachedProviderRuntime>();

function readCleanEnv(varName: string): string {
  const raw = (process.env[varName] ?? '').trim();
  if (!raw || raw.startsWith('MY_') || raw === '""' || raw === "''") return '';
  return raw;
}

function maskSecret(raw: string): string {
  const clean = raw.trim();
  if (!clean) return '';
  if (clean.length <= 4) return '••••';
  return `••••${clean.slice(-4)}`;
}

function toBool(v: unknown, fallback = true): boolean {
  if (typeof v === 'boolean') return v;
  if (v === null || v === undefined) return fallback;
  return Number(v) === 1 || v === 'true' || v === 't';
}

async function encryptIntegrationSecret(
  db: PgDatabase,
  provider: IntegrationProviderId,
  secretKey: string,
  plaintext: string,
): Promise<string> {
  const res = await upsertVaultSecret(db, {
    scope: 'integration',
    provider,
    secretKey,
    plaintext,
    actorName: 'Интеграции',
  });
  return res.ciphertext;
}

function decryptIntegrationSecret(
  provider: IntegrationProviderId,
  secretKey: string,
  encoded: string,
): string {
  if (!encoded) return '';
  const aad = buildVaultAad('integration', provider, secretKey);
  const plain = decryptWithVaultKey(encoded, aad);
  return plain ?? '';
}

interface RawIntegrationRow extends Record<string, unknown> {
  provider: string;
  enabled: boolean | number;
  public_config_json: string;
  secrets_enc_json: string;
  last_tested_at: string | null;
  last_test_ok: boolean | number | null;
  last_test_message: string | null;
  updated_at: string | Date | null;
}

async function getIntegrationRow(
  db: PgDatabase,
  provider: IntegrationProviderId,
): Promise<RawIntegrationRow | null> {
  return db.queryOne<RawIntegrationRow>(
    'SELECT * FROM integrations_config WHERE provider = $1',
    [provider],
  );
}

function parseJsonObj<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Refreshes the in-memory runtime mirror from PostgreSQL so synchronous integration
 * status checks (payments/telegram/dadata) stay zero-latency while backed by PostgreSQL.
 */
export async function refreshIntegrationsRuntimeCache(db: PgDatabase): Promise<void> {
  await purgeLegacyDbVaultSeed(db);
  runtimeIntegrationsCache.clear();
  const res = await db.query<RawIntegrationRow>('SELECT * FROM integrations_config');
  for (const row of res.rows) {
    const provider = row.provider as IntegrationProviderId;
    const def = INTEGRATION_DEFINITIONS[provider];
    if (!def) continue;
    const enabled = toBool(row.enabled, true);
    const publicConfig = {
      ...def.defaultPublicConfig,
      ...parseJsonObj<Record<string, string | boolean>>(row.public_config_json, {}),
    };
    const encMap = parseJsonObj<Record<string, string>>(row.secrets_enc_json, {});
    const decryptedSecrets: Record<string, string> = {};
    for (const s of def.secrets) {
      if (encMap[s.key]) {
        const val = decryptIntegrationSecret(provider, s.key, encMap[s.key]).trim();
        if (val) decryptedSecrets[s.key] = val;
      }
    }
    runtimeIntegrationsCache.set(provider, { enabled, publicConfig, decryptedSecrets });
  }
}

/**
 * Resolves an integration secret directly from PostgreSQL (or falls back to process.env).
 */
export async function resolveIntegrationSecret(
  db: PgDatabase | null,
  provider: IntegrationProviderId,
  secretKey: string,
): Promise<{ value: string; source: 'database' | 'env' | 'none' }> {
  const def = INTEGRATION_DEFINITIONS[provider];
  const fieldDef = def?.secrets.find((s) => s.key === secretKey);
  if (!def || !fieldDef) return { value: '', source: 'none' };

  if (db) {
    try {
      const row = await getIntegrationRow(db, provider);
      if (row) {
        if (!toBool(row.enabled, true)) {
          return { value: '', source: 'none' };
        }
        const encMap = parseJsonObj<Record<string, string>>(row.secrets_enc_json, {});
        if (encMap[secretKey]) {
          const decrypted = decryptIntegrationSecret(provider, secretKey, encMap[secretKey]).trim();
          if (decrypted) {
            return { value: decrypted, source: 'database' };
          }
        }
      }
    } catch {
      // Fall back to env cleanly
    }
  } else {
    const cached = runtimeIntegrationsCache.get(provider);
    if (cached) {
      if (!cached.enabled) return { value: '', source: 'none' };
      if (cached.decryptedSecrets[secretKey]) {
        return { value: cached.decryptedSecrets[secretKey], source: 'database' };
      }
    }
  }

  const envVal = readCleanEnv(fieldDef.envVar);
  if (envVal) return { value: envVal, source: 'env' };
  return { value: '', source: 'none' };
}

export function getRuntimeIntegrationSecret(
  provider: IntegrationProviderId,
  secretKey: string,
): string {
  const def = INTEGRATION_DEFINITIONS[provider];
  const fieldDef = def?.secrets.find((s) => s.key === secretKey);
  if (!def || !fieldDef) return '';

  const cached = runtimeIntegrationsCache.get(provider);
  if (cached) {
    if (!cached.enabled) return '';
    if (cached.decryptedSecrets[secretKey]) return cached.decryptedSecrets[secretKey];
  }
  return readCleanEnv(fieldDef.envVar);
}

export function getRuntimeIntegrationPublicConfig(
  provider: IntegrationProviderId,
): Record<string, string | boolean> {
  const def = INTEGRATION_DEFINITIONS[provider];
  const base = { ...def.defaultPublicConfig };
  const cached = runtimeIntegrationsCache.get(provider);
  if (!cached) return base;
  return { ...base, ...cached.publicConfig };
}

export async function getIntegrationView(
  db: PgDatabase,
  provider: IntegrationProviderId,
): Promise<IntegrationConfigView> {
  const def = INTEGRATION_DEFINITIONS[provider];
  const row = await getIntegrationRow(db, provider);
  const enabled = row ? toBool(row.enabled, true) : true;
  const publicConfig = {
    ...def.defaultPublicConfig,
    ...parseJsonObj<Record<string, string | boolean>>(row?.public_config_json, {}),
  };
  const encMap = parseJsonObj<Record<string, string>>(row?.secrets_enc_json, {});

  const secrets: IntegrationSecretFieldView[] = [];
  for (const s of def.secrets) {
    let dbVal = '';
    if (encMap[s.key]) {
      dbVal = decryptIntegrationSecret(provider, s.key, encMap[s.key]).trim();
    }
    if (dbVal) {
      secrets.push({
        key: s.key,
        label: s.label,
        configured: true,
        source: 'database',
        maskedPreview: maskSecret(dbVal),
      });
      continue;
    }
    const envVal = readCleanEnv(s.envVar);
    if (envVal) {
      secrets.push({
        key: s.key,
        label: s.label,
        configured: true,
        source: 'env',
        maskedPreview: maskSecret(envVal),
      });
      continue;
    }
    secrets.push({
      key: s.key,
      label: s.label,
      configured: false,
      source: 'none',
      maskedPreview: null,
    });
  }

  const requiredConfigured =
    provider === 'telegram'
      ? Boolean(secrets.find((s) => s.key === 'botToken')?.configured)
      : secrets.every((s) => s.configured);

  const anyDb = secrets.some((s) => s.source === 'database');
  const anyEnv = secrets.some((s) => s.source === 'env');
  const source: 'database' | 'env' | 'none' = anyDb ? 'database' : anyEnv ? 'env' : 'none';

  const lastTestOk =
    row?.last_test_ok === null || row?.last_test_ok === undefined
      ? null
      : toBool(row.last_test_ok, false);

  const status: 'connected' | 'demo' | 'error' = !enabled
    ? 'demo'
    : lastTestOk === false
      ? 'error'
      : requiredConfigured
        ? 'connected'
        : 'demo';

  const updatedAt =
    row?.updated_at instanceof Date
      ? row.updated_at.toISOString()
      : row?.updated_at
        ? String(row.updated_at)
        : null;

  return {
    provider,
    title: def.title,
    subtitle: def.subtitle,
    enabled,
    status,
    source,
    publicConfig,
    secrets,
    lastTestedAt: row?.last_tested_at ?? null,
    lastTestOk,
    lastTestMessage: row?.last_test_message ?? null,
    updatedAt,
  };
}

export async function listIntegrationViews(db: PgDatabase): Promise<IntegrationConfigView[]> {
  const views: IntegrationConfigView[] = [];
  for (const provider of INTEGRATION_PROVIDER_IDS) {
    views.push(await getIntegrationView(db, provider));
  }
  return views;
}

export async function saveIntegrationConfig(
  db: PgDatabase,
  provider: IntegrationProviderId,
  input: {
    enabled?: boolean;
    publicConfig?: Record<string, unknown>;
    secrets?: Record<string, string | null | undefined>;
    clearSecrets?: string[];
  },
): Promise<IntegrationConfigView> {
  const def = INTEGRATION_DEFINITIONS[provider];
  const existing = await getIntegrationRow(db, provider);
  const existingPublic = parseJsonObj<Record<string, string | boolean>>(
    existing?.public_config_json,
    {},
  );
  const existingSecrets = parseJsonObj<Record<string, string>>(existing?.secrets_enc_json, {});

  const nextEnabled =
    typeof input.enabled === 'boolean'
      ? input.enabled
      : existing
        ? toBool(existing.enabled, true)
        : true;

  const nextPublic: Record<string, string | boolean> = {
    ...def.defaultPublicConfig,
    ...existingPublic,
  };
  if (input.publicConfig && typeof input.publicConfig === 'object') {
    for (const [k, v] of Object.entries(input.publicConfig)) {
      if (k in def.defaultPublicConfig) {
        if (typeof v === 'boolean') nextPublic[k] = v;
        else if (typeof v === 'string') nextPublic[k] = v.trim().slice(0, 180);
      }
    }
  }

  const nextSecrets: Record<string, string> = { ...existingSecrets };
  const allowedSecretKeys = new Set(def.secrets.map((s) => s.key));

  if (Array.isArray(input.clearSecrets)) {
    for (const key of input.clearSecrets) {
      if (allowedSecretKeys.has(key)) {
        delete nextSecrets[key];
        await deleteVaultSecret(db, {
          scope: 'integration',
          provider,
          secretKey: key,
          actorName: 'Интеграции',
        });
      }
    }
  }

  if (input.secrets && typeof input.secrets === 'object') {
    for (const [k, rawVal] of Object.entries(input.secrets)) {
      if (!allowedSecretKeys.has(k)) continue;
      if (rawVal === null) {
        delete nextSecrets[k];
        await deleteVaultSecret(db, {
          scope: 'integration',
          provider,
          secretKey: k,
          actorName: 'Интеграции',
        });
      } else if (typeof rawVal === 'string') {
        const trimmed = rawVal.trim();
        if (trimmed.length > 0) {
          nextSecrets[k] = await encryptIntegrationSecret(db, provider, k, trimmed);
        }
      }
    }
  }

  await db.query(
    `INSERT INTO integrations_config (
      provider, enabled, public_config_json, secrets_enc_json,
      last_tested_at, last_test_ok, last_test_message, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
    ON CONFLICT (provider) DO UPDATE SET
      enabled = EXCLUDED.enabled,
      public_config_json = EXCLUDED.public_config_json,
      secrets_enc_json = EXCLUDED.secrets_enc_json,
      updated_at = NOW()`,
    [
      provider,
      nextEnabled,
      JSON.stringify(nextPublic),
      JSON.stringify(nextSecrets),
      existing?.last_tested_at ?? null,
      existing?.last_test_ok == null ? null : toBool(existing.last_test_ok, false),
      existing?.last_test_message ?? null,
    ],
  );

  await refreshIntegrationsRuntimeCache(db);
  return getIntegrationView(db, provider);
}

async function recordIntegrationTestResult(
  db: PgDatabase,
  provider: IntegrationProviderId,
  result: IntegrationTestResult,
): Promise<void> {
  const existing = await getIntegrationRow(db, provider);
  const def = INTEGRATION_DEFINITIONS[provider];
  await db.query(
    `INSERT INTO integrations_config (
      provider, enabled, public_config_json, secrets_enc_json,
      last_tested_at, last_test_ok, last_test_message, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
    ON CONFLICT (provider) DO UPDATE SET
      last_tested_at = EXCLUDED.last_tested_at,
      last_test_ok = EXCLUDED.last_test_ok,
      last_test_message = EXCLUDED.last_test_message`,
    [
      provider,
      existing ? toBool(existing.enabled, true) : true,
      existing?.public_config_json ?? JSON.stringify(def.defaultPublicConfig),
      existing?.secrets_enc_json ?? '{}',
      result.testedAt,
      result.ok,
      result.message.slice(0, 240),
    ],
  );
}

/**
 * Executes a safe server-side connectivity check strictly against hardcoded official API domains.
 */
export async function testIntegrationConnection(
  db: PgDatabase,
  provider: IntegrationProviderId,
): Promise<IntegrationTestResult> {
  const testedAt = new Date().toISOString();
  let result: IntegrationTestResult;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    if (provider === 'telegram') {
      const token = (await resolveIntegrationSecret(db, 'telegram', 'botToken')).value;
      if (!token) {
        result = {
          ok: false,
          message: 'Токен Telegram-бота не задан. Работает локальный журнал Outbox.',
          testedAt,
        };
      } else {
        const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/getMe`, {
          method: 'GET',
          signal: controller.signal,
        });
        const data = (await res.json()) as {
          ok?: boolean;
          description?: string;
          result?: { username?: string; first_name?: string; id?: number };
        };
        if (res.ok && data.ok && data.result) {
          result = {
            ok: true,
            message: `Бот @${data.result.username || data.result.first_name} успешно отвечает (ID ${data.result.id}).`,
            details: { username: data.result.username ?? null, id: data.result.id ?? null },
            testedAt,
          };
        } else {
          result = {
            ok: false,
            message: `Telegram API отклонил токен: ${data.description || `HTTP ${res.status}`}.`,
            testedAt,
          };
        }
      }
    } else if (provider === 'dadata') {
      const apiKey = (await resolveIntegrationSecret(db, 'dadata', 'apiKey')).value;
      if (!apiKey) {
        result = {
          ok: false,
          message: 'API-ключ DaData не задан. Активен встроенный локальный справочник улиц.',
          testedAt,
        };
      } else {
        const res = await fetch('https://suggestions.dadata.ru/suggestions/api/4_1/rs/suggest/address', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Token ${apiKey}`,
          },
          body: JSON.stringify({ query: 'Санкт-Петербург Невский проспект 84', count: 1 }),
          signal: controller.signal,
        });
        if (res.ok) {
          const data = (await res.json()) as { suggestions?: { value?: string }[] };
          const first = data.suggestions?.[0]?.value ?? 'ответ получен';
          result = {
            ok: true,
            message: `DaData активна · тест: «${first}».`,
            testedAt,
          };
        } else {
          result = {
            ok: false,
            message: `DaData вернула ошибку HTTP ${res.status}. Проверьте API-ключ.`,
            testedAt,
          };
        }
      }
    } else if (provider === 'tbank') {
      const terminalKey = (await resolveIntegrationSecret(db, 'tbank', 'terminalKey')).value;
      const password = (await resolveIntegrationSecret(db, 'tbank', 'password')).value;
      if (!terminalKey || !password) {
        result = {
          ok: false,
          message: 'Не указаны TerminalKey и/или пароль Т-Банка. Активен тестовый Sandbox-шлюз.',
          testedAt,
        };
      } else {
        const tokenHash = crypto
          .createHash('sha256')
          .update(`${password}0${terminalKey}`)
          .digest('hex');
        const res = await fetch('https://securepay.tinkoff.ru/v2/GetState', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ TerminalKey: terminalKey, PaymentId: '0', Token: tokenHash }),
          signal: controller.signal,
        });
        const data = (await res.json()) as { ErrorCode?: string; Message?: string; Details?: string };
        if (res.ok && data.ErrorCode !== '204' && data.ErrorCode !== '7' && data.ErrorCode !== '4') {
          result = {
            ok: true,
            message: `Шлюз Т-Банка принял подпись терминала ${maskSecret(terminalKey)}.`,
            testedAt,
          };
        } else {
          result = {
            ok: false,
            message: `Т-Банк отклонил реквизиты (${data.ErrorCode || res.status}): ${data.Message || data.Details || 'проверьте TerminalKey и пароль'}.`,
            testedAt,
          };
        }
      }
    } else if (provider === 'yookassa') {
      const shopId = (await resolveIntegrationSecret(db, 'yookassa', 'shopId')).value;
      const secretKey = (await resolveIntegrationSecret(db, 'yookassa', 'secretKey')).value;
      if (!shopId || !secretKey) {
        result = {
          ok: false,
          message: 'Не указаны Shop ID и/или секретный ключ ЮKassa. Активен Sandbox-режим.',
          testedAt,
        };
      } else {
        const auth = Buffer.from(`${shopId}:${secretKey}`).toString('base64');
        const res = await fetch('https://api.yookassa.ru/v3/me', {
          method: 'GET',
          headers: { Authorization: `Basic ${auth}` },
          signal: controller.signal,
        });
        if (res.ok) {
          const data = (await res.json()) as { account_id?: string; status?: string; test?: boolean };
          result = {
            ok: true,
            message: `ЮKassa подключена (аккаунт ${data.account_id || shopId}${data.test ? ', тест' : ''}).`,
            testedAt,
          };
        } else {
          result = {
            ok: false,
            message: `ЮKassa отклонила авторизацию (HTTP ${res.status}). Проверьте Shop ID и ключ.`,
            testedAt,
          };
        }
      }
    } else {
      const smsKey = (await resolveIntegrationSecret(db, 'sms', 'apiKey')).value;
      const pub = getRuntimeIntegrationPublicConfig('sms');
      if (!smsKey) {
        result = {
          ok: false,
          message: 'API-ключ SMS-шлюза не задан. Гостям показывается демо-код входа в интерфейсе.',
          testedAt,
        };
      } else {
        result = {
          ok: true,
          message: `SMS-шлюз (${String(pub.providerName || 'SMS.ru')}, отправитель «${String(pub.senderName || 'RiceRoll')}») настроен и готов к отправке OTP.`,
          testedAt,
        };
      }
    }
  } catch (err) {
    result = {
      ok: false,
      message:
        err instanceof Error && err.name === 'AbortError'
          ? 'Превышено время ожидания ответа внешнего API (5 сек).'
          : 'Не удалось связаться с внешним сервером интеграции.',
      testedAt,
    };
  } finally {
    clearTimeout(timeout);
  }

  await recordIntegrationTestResult(db, provider, result);
  return result;
}
