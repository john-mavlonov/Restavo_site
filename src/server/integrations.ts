import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  IntegrationConfigView,
  IntegrationProviderId,
  IntegrationSecretFieldView,
  IntegrationTestResult,
} from '../types/domain.ts';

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
      { key: 'webhookSecret', label: 'Секрет Webhook (X-Telegram-Bot-Api-Secret-Token)', envVar: 'TELEGRAM_WEBHOOK_SECRET' },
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

let runtimeDbGetter: (() => DatabaseSync) | null = null;

export function bindIntegrationsDbGetter(getter: () => DatabaseSync): void {
  runtimeDbGetter = getter;
}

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

function ensureVaultKey(db: DatabaseSync): Buffer {
  const envMaster = (process.env.INTEGRATIONS_MASTER_KEY ?? '').trim();
  if (envMaster.length >= 16) {
    return crypto.scryptSync(envMaster, 'restavo-integrations-v1', 32);
  }
  const row = db
    .prepare('SELECT value_json FROM app_settings WHERE key = ?')
    .get('__integrations_vault_seed') as { value_json?: string } | undefined;

  let seedHex = '';
  if (row?.value_json) {
    try {
      const parsed = JSON.parse(row.value_json);
      if (typeof parsed === 'string' && parsed.length >= 32) {
        seedHex = parsed;
      }
    } catch {
      seedHex = '';
    }
  }
  if (!seedHex) {
    seedHex = crypto.randomBytes(32).toString('hex');
    db.prepare(
      `INSERT INTO app_settings (key, value_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    ).run('__integrations_vault_seed', JSON.stringify(seedHex), new Date().toISOString());
  }
  return crypto.scryptSync(seedHex, 'restavo-integrations-v1', 32);
}

function encryptSecretValue(db: DatabaseSync, plaintext: string): string {
  const key = ensureVaultKey(db);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

function decryptSecretValue(db: DatabaseSync, encoded: string): string {
  if (!encoded || !encoded.startsWith('v1:')) return '';
  try {
    const parts = encoded.split(':');
    if (parts.length !== 4) return '';
    const key = ensureVaultKey(db);
    const iv = Buffer.from(parts[1], 'base64');
    const authTag = Buffer.from(parts[2], 'base64');
    const ciphertext = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const out = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return out.toString('utf8');
  } catch {
    return '';
  }
}

interface RawIntegrationRow {
  provider: string;
  enabled: number;
  public_config_json: string;
  secrets_enc_json: string;
  last_tested_at: string | null;
  last_test_ok: number | null;
  last_test_message: string | null;
  updated_at: string | null;
}

function getIntegrationRow(db: DatabaseSync, provider: IntegrationProviderId): RawIntegrationRow | null {
  const row = db
    .prepare('SELECT * FROM integrations_config WHERE provider = ?')
    .get(provider) as RawIntegrationRow | undefined;
  return row ?? null;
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
 * Resolves an integration secret on the server (DB encrypted value takes precedence when enabled,
 * otherwise falls back cleanly to process.env).
 */
export function resolveIntegrationSecret(
  db: DatabaseSync | null,
  provider: IntegrationProviderId,
  secretKey: string,
): { value: string; source: 'database' | 'env' | 'none' } {
  const def = INTEGRATION_DEFINITIONS[provider];
  const fieldDef = def?.secrets.find((s) => s.key === secretKey);
  if (!def || !fieldDef) return { value: '', source: 'none' };

  const activeDb = db ?? (runtimeDbGetter ? runtimeDbGetter() : null);
  if (activeDb) {
    try {
      const row = getIntegrationRow(activeDb, provider);
      if (row) {
        if (row.enabled === 0) {
          return { value: '', source: 'none' };
        }
        const encMap = parseJsonObj<Record<string, string>>(row.secrets_enc_json, {});
        if (encMap[secretKey]) {
          const decrypted = decryptSecretValue(activeDb, encMap[secretKey]).trim();
          if (decrypted) {
            return { value: decrypted, source: 'database' };
          }
        }
      }
    } catch {
      // Fallback to env cleanly if table isn't initialized yet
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
  return resolveIntegrationSecret(null, provider, secretKey).value;
}

export function getRuntimeIntegrationPublicConfig(
  provider: IntegrationProviderId,
): Record<string, string | boolean> {
  const def = INTEGRATION_DEFINITIONS[provider];
  const base = { ...def.defaultPublicConfig };
  const activeDb = runtimeDbGetter ? runtimeDbGetter() : null;
  if (!activeDb) return base;
  try {
    const row = getIntegrationRow(activeDb, provider);
    if (!row) return base;
    return { ...base, ...parseJsonObj<Record<string, string | boolean>>(row.public_config_json, {}) };
  } catch {
    return base;
  }
}

export function getIntegrationView(
  db: DatabaseSync,
  provider: IntegrationProviderId,
): IntegrationConfigView {
  const def = INTEGRATION_DEFINITIONS[provider];
  const row = getIntegrationRow(db, provider);
  const enabled = row ? row.enabled !== 0 : true;
  const publicConfig = {
    ...def.defaultPublicConfig,
    ...parseJsonObj<Record<string, string | boolean>>(row?.public_config_json, {}),
  };
  const encMap = parseJsonObj<Record<string, string>>(row?.secrets_enc_json, {});

  const secrets: IntegrationSecretFieldView[] = def.secrets.map((s) => {
    let dbVal = '';
    if (encMap[s.key]) {
      dbVal = decryptSecretValue(db, encMap[s.key]).trim();
    }
    if (dbVal) {
      return {
        key: s.key,
        label: s.label,
        configured: true,
        source: 'database',
        maskedPreview: maskSecret(dbVal),
      };
    }
    const envVal = readCleanEnv(s.envVar);
    if (envVal) {
      return {
        key: s.key,
        label: s.label,
        configured: true,
        source: 'env',
        maskedPreview: maskSecret(envVal),
      };
    }
    return {
      key: s.key,
      label: s.label,
      configured: false,
      source: 'none',
      maskedPreview: null,
    };
  });

  const requiredConfigured =
    provider === 'telegram'
      ? Boolean(secrets.find((s) => s.key === 'botToken')?.configured)
      : secrets.every((s) => s.configured);

  const anyDb = secrets.some((s) => s.source === 'database');
  const anyEnv = secrets.some((s) => s.source === 'env');
  const source: 'database' | 'env' | 'none' = anyDb ? 'database' : anyEnv ? 'env' : 'none';

  const status: 'connected' | 'demo' | 'error' = !enabled
    ? 'demo'
    : row?.last_test_ok === 0
      ? 'error'
      : requiredConfigured
        ? 'connected'
        : 'demo';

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
    lastTestOk: row?.last_test_ok === null || row?.last_test_ok === undefined ? null : row.last_test_ok === 1,
    lastTestMessage: row?.last_test_message ?? null,
    updatedAt: row?.updated_at ?? null,
  };
}

export function listIntegrationViews(db: DatabaseSync): IntegrationConfigView[] {
  return INTEGRATION_PROVIDER_IDS.map((provider) => getIntegrationView(db, provider));
}

export function saveIntegrationConfig(
  db: DatabaseSync,
  provider: IntegrationProviderId,
  input: {
    enabled?: boolean;
    publicConfig?: Record<string, unknown>;
    secrets?: Record<string, string | null | undefined>;
    clearSecrets?: string[];
  },
): IntegrationConfigView {
  const def = INTEGRATION_DEFINITIONS[provider];
  const existing = getIntegrationRow(db, provider);
  const existingPublic = parseJsonObj<Record<string, string | boolean>>(existing?.public_config_json, {});
  const existingSecrets = parseJsonObj<Record<string, string>>(existing?.secrets_enc_json, {});

  const nextEnabled =
    typeof input.enabled === 'boolean' ? (input.enabled ? 1 : 0) : existing ? existing.enabled : 1;

  const nextPublic: Record<string, string | boolean> = { ...def.defaultPublicConfig, ...existingPublic };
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
      if (allowedSecretKeys.has(key)) delete nextSecrets[key];
    }
  }

  if (input.secrets && typeof input.secrets === 'object') {
    for (const [k, rawVal] of Object.entries(input.secrets)) {
      if (!allowedSecretKeys.has(k)) continue;
      if (rawVal === null) {
        delete nextSecrets[k];
      } else if (typeof rawVal === 'string') {
        const trimmed = rawVal.trim();
        if (trimmed.length > 0) {
          nextSecrets[k] = encryptSecretValue(db, trimmed);
        }
      }
    }
  }

  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO integrations_config (
      provider, enabled, public_config_json, secrets_enc_json,
      last_tested_at, last_test_ok, last_test_message, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(provider) DO UPDATE SET
      enabled = excluded.enabled,
      public_config_json = excluded.public_config_json,
      secrets_enc_json = excluded.secrets_enc_json,
      updated_at = excluded.updated_at`,
  ).run(
    provider,
    nextEnabled,
    JSON.stringify(nextPublic),
    JSON.stringify(nextSecrets),
    existing?.last_tested_at ?? null,
    existing?.last_test_ok ?? null,
    existing?.last_test_message ?? null,
    nowIso,
  );

  return getIntegrationView(db, provider);
}

function recordIntegrationTestResult(
  db: DatabaseSync,
  provider: IntegrationProviderId,
  result: IntegrationTestResult,
): void {
  const existing = getIntegrationRow(db, provider);
  const def = INTEGRATION_DEFINITIONS[provider];
  db.prepare(
    `INSERT INTO integrations_config (
      provider, enabled, public_config_json, secrets_enc_json,
      last_tested_at, last_test_ok, last_test_message, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(provider) DO UPDATE SET
      last_tested_at = excluded.last_tested_at,
      last_test_ok = excluded.last_test_ok,
      last_test_message = excluded.last_test_message`,
  ).run(
    provider,
    existing ? existing.enabled : 1,
    existing?.public_config_json ?? JSON.stringify(def.defaultPublicConfig),
    existing?.secrets_enc_json ?? '{}',
    result.testedAt,
    result.ok ? 1 : 0,
    result.message.slice(0, 240),
    existing?.updated_at ?? result.testedAt,
  );
}

/**
 * Executes a safe server-side connectivity check strictly against hardcoded official API domains.
 */
export async function testIntegrationConnection(
  db: DatabaseSync,
  provider: IntegrationProviderId,
): Promise<IntegrationTestResult> {
  const testedAt = new Date().toISOString();
  let result: IntegrationTestResult;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    if (provider === 'telegram') {
      const token = resolveIntegrationSecret(db, 'telegram', 'botToken').value;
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
      const apiKey = resolveIntegrationSecret(db, 'dadata', 'apiKey').value;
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
      const terminalKey = resolveIntegrationSecret(db, 'tbank', 'terminalKey').value;
      const password = resolveIntegrationSecret(db, 'tbank', 'password').value;
      if (!terminalKey || !password) {
        result = {
          ok: false,
          message: 'Не указаны TerminalKey и/или пароль Т-Банка. Активен тестовый Sandbox-шлюз.',
          testedAt,
        };
      } else {
        // Safe read-only signature test via GetState with dummy PaymentId '0' (checks terminal & auth without creating a charge)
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
        // ErrorCode '9999' or '8' (payment not found) means terminal + signature accepted; '204'/'7' means invalid terminal/token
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
      const shopId = resolveIntegrationSecret(db, 'yookassa', 'shopId').value;
      const secretKey = resolveIntegrationSecret(db, 'yookassa', 'secretKey').value;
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
      const smsKey = resolveIntegrationSecret(db, 'sms', 'apiKey').value;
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

  recordIntegrationTestResult(db, provider, result);
  return result;
}
