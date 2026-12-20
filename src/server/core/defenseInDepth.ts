import crypto from 'node:crypto';
import net from 'node:net';
import type { NextFunction, Request, Response } from 'express';
import type {
  SecurityAnomalyCategory,
  SecurityAnomalyEvent,
  SecurityDefenseConfig,
  SecurityRateLimitBucketConfig,
  SsrfCheckResult,
} from '../../types/domain.ts';
import type { PgDatabase } from '../pg/client.ts';
import { sendApiError } from './apiErrors.ts';

const DEFENSE_CONFIG_SETTING_KEY = 'security_defense_config';

export const DEFAULT_SECURITY_DEFENSE_CONFIG: SecurityDefenseConfig = {
  rateLimits: {
    auth: { windowSec: 60, maxRequests: 30 },
    otp: { windowSec: 60, maxRequests: 12 },
    checkout: { windowSec: 60, maxRequests: 40 },
    webhooks: { windowSec: 60, maxRequests: 180 },
    admin: { windowSec: 60, maxRequests: 360 },
  },
  ssrfBlockPrivateNetworks: true,
  webhookReplayWindowSec: 300,
  strictUploadMagicBytes: true,
  cspEnabled: true,
};

let cachedConfig: SecurityDefenseConfig = structuredClone(DEFAULT_SECURITY_DEFENSE_CONFIG);
let cachedConfigLoadedAtMs = 0;

function sanitizeBucket(
  input: Partial<{ windowSec: number; maxRequests: number }> | undefined,
  fallback: { windowSec: number; maxRequests: number },
): { windowSec: number; maxRequests: number } {
  const windowSec =
    typeof input?.windowSec === 'number' && Number.isFinite(input.windowSec)
      ? Math.max(5, Math.min(3600, Math.round(input.windowSec)))
      : fallback.windowSec;
  const maxRequests =
    typeof input?.maxRequests === 'number' && Number.isFinite(input.maxRequests)
      ? Math.max(1, Math.min(5000, Math.round(input.maxRequests)))
      : fallback.maxRequests;
  return { windowSec, maxRequests };
}

export async function getSecurityDefenseConfig(db: PgDatabase): Promise<SecurityDefenseConfig> {
  const row = await db.queryOne<{ value_json: string }>(
    'SELECT value_json FROM app_settings WHERE key = $1',
    [DEFENSE_CONFIG_SETTING_KEY],
  );
  if (!row?.value_json) {
    cachedConfig = structuredClone(DEFAULT_SECURITY_DEFENSE_CONFIG);
    cachedConfigLoadedAtMs = Date.now();
    return structuredClone(cachedConfig);
  }
  try {
    const parsed = JSON.parse(row.value_json) as Partial<SecurityDefenseConfig>;
    const merged: SecurityDefenseConfig = {
      rateLimits: {
        auth: sanitizeBucket(parsed.rateLimits?.auth, DEFAULT_SECURITY_DEFENSE_CONFIG.rateLimits.auth),
        otp: sanitizeBucket(parsed.rateLimits?.otp, DEFAULT_SECURITY_DEFENSE_CONFIG.rateLimits.otp),
        checkout: sanitizeBucket(parsed.rateLimits?.checkout, DEFAULT_SECURITY_DEFENSE_CONFIG.rateLimits.checkout),
        webhooks: sanitizeBucket(parsed.rateLimits?.webhooks, DEFAULT_SECURITY_DEFENSE_CONFIG.rateLimits.webhooks),
        admin: sanitizeBucket(parsed.rateLimits?.admin, DEFAULT_SECURITY_DEFENSE_CONFIG.rateLimits.admin),
      },
      ssrfBlockPrivateNetworks:
        typeof parsed.ssrfBlockPrivateNetworks === 'boolean'
          ? parsed.ssrfBlockPrivateNetworks
          : DEFAULT_SECURITY_DEFENSE_CONFIG.ssrfBlockPrivateNetworks,
      webhookReplayWindowSec:
        typeof parsed.webhookReplayWindowSec === 'number' && Number.isFinite(parsed.webhookReplayWindowSec)
          ? Math.max(30, Math.min(86400, Math.round(parsed.webhookReplayWindowSec)))
          : DEFAULT_SECURITY_DEFENSE_CONFIG.webhookReplayWindowSec,
      strictUploadMagicBytes:
        typeof parsed.strictUploadMagicBytes === 'boolean'
          ? parsed.strictUploadMagicBytes
          : DEFAULT_SECURITY_DEFENSE_CONFIG.strictUploadMagicBytes,
      cspEnabled:
        typeof parsed.cspEnabled === 'boolean'
          ? parsed.cspEnabled
          : DEFAULT_SECURITY_DEFENSE_CONFIG.cspEnabled,
    };
    cachedConfig = merged;
    cachedConfigLoadedAtMs = Date.now();
    return structuredClone(merged);
  } catch {
    return structuredClone(DEFAULT_SECURITY_DEFENSE_CONFIG);
  }
}

export async function saveSecurityDefenseConfig(
  db: PgDatabase,
  patch: Omit<Partial<SecurityDefenseConfig>, 'rateLimits'> & {
    rateLimits?: Partial<{
      auth: Partial<SecurityRateLimitBucketConfig>;
      otp: Partial<SecurityRateLimitBucketConfig>;
      checkout: Partial<SecurityRateLimitBucketConfig>;
      webhooks: Partial<SecurityRateLimitBucketConfig>;
      admin: Partial<SecurityRateLimitBucketConfig>;
    }>;
  },
): Promise<SecurityDefenseConfig> {
  const current = await getSecurityDefenseConfig(db);
  const next: SecurityDefenseConfig = {
    rateLimits: {
      auth: sanitizeBucket(patch.rateLimits?.auth, current.rateLimits.auth),
      otp: sanitizeBucket(patch.rateLimits?.otp, current.rateLimits.otp),
      checkout: sanitizeBucket(patch.rateLimits?.checkout, current.rateLimits.checkout),
      webhooks: sanitizeBucket(patch.rateLimits?.webhooks, current.rateLimits.webhooks),
      admin: sanitizeBucket(patch.rateLimits?.admin, current.rateLimits.admin),
    },
    ssrfBlockPrivateNetworks:
      typeof patch.ssrfBlockPrivateNetworks === 'boolean'
        ? patch.ssrfBlockPrivateNetworks
        : current.ssrfBlockPrivateNetworks,
    webhookReplayWindowSec:
      typeof patch.webhookReplayWindowSec === 'number' && Number.isFinite(patch.webhookReplayWindowSec)
        ? Math.max(30, Math.min(86400, Math.round(patch.webhookReplayWindowSec)))
        : current.webhookReplayWindowSec,
    strictUploadMagicBytes:
      typeof patch.strictUploadMagicBytes === 'boolean'
        ? patch.strictUploadMagicBytes
        : current.strictUploadMagicBytes,
    cspEnabled:
      typeof patch.cspEnabled === 'boolean' ? patch.cspEnabled : current.cspEnabled,
  };

  await db.query(
    `INSERT INTO app_settings (key, value_json, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = NOW()`,
    [DEFENSE_CONFIG_SETTING_KEY, JSON.stringify(next)],
  );
  cachedConfig = next;
  cachedConfigLoadedAtMs = Date.now();
  return structuredClone(next);
}

// ---------- Security Anomaly Events ----------

export async function recordSecurityAnomaly(
  db: PgDatabase,
  input: {
    category: SecurityAnomalyCategory;
    severity?: 'info' | 'warning' | 'high' | 'critical';
    ipAddress?: string;
    userId?: string | null;
    path?: string;
    details: string;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  try {
    const id = `anom-${crypto.randomUUID().slice(0, 12)}`;
    await db.query(
      `INSERT INTO security_anomaly_events
         (id, category, severity, ip_address, user_id, path, details, metadata_json, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
      [
        id,
        input.category,
        input.severity ?? 'warning',
        (input.ipAddress ?? '').slice(0, 64),
        input.userId ?? null,
        (input.path ?? '').slice(0, 220),
        input.details.slice(0, 600),
        JSON.stringify(input.metadata ?? {}),
      ],
    );
  } catch {
    // Non-blocking audit record — never crash request path on telemetry write failure
  }
}

export async function listSecurityAnomalies(
  db: PgDatabase,
  options?: { category?: string; limit?: number },
): Promise<SecurityAnomalyEvent[]> {
  const limit = Math.max(1, Math.min(200, Number(options?.limit ?? 60)));
  const category = options?.category?.trim();
  const res = category
    ? await db.query<Record<string, unknown>>(
        'SELECT * FROM security_anomaly_events WHERE category = $1 ORDER BY created_at DESC LIMIT $2',
        [category, limit],
      )
    : await db.query<Record<string, unknown>>(
        'SELECT * FROM security_anomaly_events ORDER BY created_at DESC LIMIT $1',
        [limit],
      );

  return res.rows.map((r) => {
    let metadata: Record<string, unknown> = {};
    try {
      metadata = JSON.parse(String(r.metadata_json ?? '{}')) as Record<string, unknown>;
    } catch {
      metadata = {};
    }
    return {
      id: String(r.id),
      category: String(r.category) as SecurityAnomalyCategory,
      severity: String(r.severity ?? 'warning') as SecurityAnomalyEvent['severity'],
      ipAddress: String(r.ip_address ?? ''),
      userId: r.user_id ? String(r.user_id) : null,
      path: String(r.path ?? ''),
      details: String(r.details ?? ''),
      metadata,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    };
  });
}

// ---------- ARC-159: Security Headers Middleware ----------

export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self), payment=(self)');
  res.setHeader('X-XSS-Protection', '0');

  if (cachedConfig.cspEnabled) {
    // Iframe-compatible CSP so preview and embedded storefronts continue working cleanly
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self' https: data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' https:; style-src 'self' 'unsafe-inline' https:; img-src 'self' data: blob: https: http:; font-src 'self' data: https:; connect-src 'self' https: wss: http: ws:; object-src 'none'; base-uri 'self'",
    );
  }

  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

// ---------- ARC-159: Differentiated Sliding-Window Rate Limiter ----------

export type RateLimitBucketName = keyof SecurityDefenseConfig['rateLimits'];

const rateBuckets = new Map<string, number[]>();

export function resetRateLimitBuckets(): void {
  rateBuckets.clear();
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  return (req.ip || req.socket?.remoteAddress || '127.0.0.1').slice(0, 64);
}

export function createRateLimitMiddleware(
  bucket: RateLimitBucketName,
  getDbFn: () => Promise<PgDatabase>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void (async () => {
      const now = Date.now();
      if (now - cachedConfigLoadedAtMs > 15_000) {
        try {
          const db = await getDbFn();
          await getSecurityDefenseConfig(db);
        } catch {
          // keep cached config
        }
      }

      const rule = cachedConfig.rateLimits[bucket] ?? DEFAULT_SECURITY_DEFENSE_CONFIG.rateLimits[bucket];
      const windowMs = rule.windowSec * 1000;
      const ip = getClientIp(req);
      const key = `${bucket}:${ip}`;

      const prev = rateBuckets.get(key) ?? [];
      const recent = prev.filter((ts) => now - ts < windowMs);

      res.setHeader('X-RateLimit-Bucket', bucket);
      res.setHeader('X-RateLimit-Limit', String(rule.maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, rule.maxRequests - recent.length - 1)));

      if (recent.length >= rule.maxRequests) {
        const oldest = recent[0] ?? now;
        const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
        res.setHeader('Retry-After', String(retryAfterSec));

        const db = await getDbFn().catch(() => null);
        if (db) {
          await recordSecurityAnomaly(db, {
            category: 'rate_limit_exceeded',
            severity: bucket === 'auth' || bucket === 'otp' ? 'high' : 'warning',
            ipAddress: ip,
            path: req.originalUrl || req.path,
            details: `Превышен лимит запросов для бакета "${bucket}" (${rule.maxRequests} за ${rule.windowSec}с).`,
            metadata: { bucket, limit: rule.maxRequests, windowSec: rule.windowSec, retryAfterSec },
          });
        }

        sendApiError(req, res, {
          status: 429,
          code: 'RATE_LIMIT_EXCEEDED',
          category: 'rate_limit',
          message: `Слишком много запросов. Повторите попытку через ${retryAfterSec} сек.`,
          context: { bucket, retryAfterSec },
        });
        return;
      }

      recent.push(now);
      rateBuckets.set(key, recent);
      next();
    })().catch(() => {
      next();
    });
  };
}

// ---------- ARC-159: SSRF Outbound URL Guard ----------

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const octet = Number(p);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
    num = (num << 8) | octet;
  }
  return num >>> 0;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const val = ipv4ToInt(ip);
  if (val === null) return false;
  const first = (val >>> 24) & 0xff;
  const second = (val >>> 16) & 0xff;

  if (first === 0) return true; // 0.0.0.0/8
  if (first === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (first === 127) return true; // 127.0.0.0/8 (loopback)
  if (first === 169 && second === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (first === 172 && second >= 16 && second <= 31) return true; // 172.16.0.0/12
  if (first === 192 && second === 168) return true; // 192.168.0.0/16
  if (first === 100 && second >= 64 && second <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (first >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrReservedIpv6(rawIp: string): boolean {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, '');
  if (ip === '::1' || ip === '::' || ip === '0:0:0:0:0:0:0:1') return true;
  if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // Unique local fc00::/7
  if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
    return true; // Link-local fe80::/10
  }
  // IPv4-mapped IPv6 e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1
  const mappedV4 = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mappedV4) {
    return isPrivateOrReservedIpv4(mappedV4[1]);
  }
  const mappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return isPrivateOrReservedIpv4(ipv4);
  }
  return false;
}

function detectObfuscatedIpHost(hostname: string): string | null {
  const h = hostname.trim().toLowerCase();
  // Single integer IP like 2130706433 (127.0.0.1) or hex 0x7f000001
  if (/^(0x[0-9a-f]+|\d+)$/i.test(h)) {
    const num = Number(h);
    if (Number.isFinite(num) && num >= 0 && num <= 0xffffffff) {
      return `${(num >>> 24) & 0xff}.${(num >>> 16) & 0xff}.${(num >>> 8) & 0xff}.${num & 0xff}`;
    }
  }
  // Octal/hex dotted IPv4 like 0177.0.0.1
  const parts = h.split('.');
  if (parts.length === 4 && parts.every((p) => /^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(p))) {
    const octets = parts.map((p) =>
      p.startsWith('0x') ? parseInt(p, 16) : p.startsWith('0') && p.length > 1 ? parseInt(p, 8) : parseInt(p, 10),
    );
    if (octets.every((o) => Number.isInteger(o) && o >= 0 && o <= 255)) {
      return octets.join('.');
    }
  }
  return null;
}

export function checkOutboundUrlSsrf(
  rawUrl: string,
  options?: { blockPrivateNetworks?: boolean },
): SsrfCheckResult {
  const blockPrivate = options?.blockPrivateNetworks !== false;
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) {
    return { url: trimmed, allowed: false, reason: 'URL не указан.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { url: trimmed, allowed: false, reason: 'Некорректный формат URL.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      url: trimmed,
      allowed: false,
      reason: `Недопустимый протокол "${parsed.protocol}". Разрешены только HTTP и HTTPS.`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      url: trimmed,
      allowed: false,
      reason: 'Учётные данные (user:pass@) внутри URL запрещены политикой безопасности.',
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  const unbracketed = host.replace(/^\[|\]$/g, '');

  // Cloud metadata endpoints are ALWAYS blocked regardless of private network setting
  if (
    host === 'metadata.google.internal' ||
    host === 'instance-data' ||
    unbracketed === '169.254.169.254'
  ) {
    return {
      url: trimmed,
      allowed: false,
      normalizedHost: unbracketed,
      reason: `SSRF-защита: cloud metadata адрес "${unbracketed}" заблокирован.`,
    };
  }

  if (blockPrivate) {
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return {
        url: trimmed,
        allowed: false,
        normalizedHost: host,
        reason: `SSRF-защита: внутренний или локальный хост "${host}" заблокирован.`,
      };
    }

    const ipVersion = net.isIP(unbracketed);
    if (ipVersion === 4 && isPrivateOrReservedIpv4(unbracketed)) {
      return {
        url: trimmed,
        allowed: false,
        normalizedHost: unbracketed,
        reason: `SSRF-защита: приватный/loopback/metadata IPv4-адрес (${unbracketed}) заблокирован.`,
      };
    }
    if (ipVersion === 6 && isPrivateOrReservedIpv6(unbracketed)) {
      return {
        url: trimmed,
        allowed: false,
        normalizedHost: unbracketed,
        reason: `SSRF-защита: приватный/loopback IPv6-адрес (${unbracketed}) заблокирован.`,
      };
    }

    const obfuscatedIpv4 = detectObfuscatedIpHost(unbracketed);
    if (obfuscatedIpv4 && isPrivateOrReservedIpv4(obfuscatedIpv4)) {
      return {
        url: trimmed,
        allowed: false,
        normalizedHost: obfuscatedIpv4,
        reason: `SSRF-защита: обфусцированный приватный IP-адрес (${obfuscatedIpv4}) заблокирован.`,
      };
    }
  }

  return {
    url: trimmed,
    allowed: true,
    normalizedHost: unbracketed,
    reason: 'URL прошёл SSRF-проверку: внешний публичный адрес разрешён.',
  };
}

export async function assertSafeOutboundUrl(
  rawUrl: string,
  audit?: { db: PgDatabase; userId?: string | null; ipAddress?: string; path?: string },
): Promise<SsrfCheckResult> {
  const cfg = audit?.db ? await getSecurityDefenseConfig(audit.db) : null;
  const result = checkOutboundUrlSsrf(rawUrl, {
    blockPrivateNetworks: cfg ? cfg.ssrfBlockPrivateNetworks : true,
  });
  if (!result.allowed && audit?.db) {
    await recordSecurityAnomaly(audit.db, {
      category: 'ssrf_blocked',
      severity: 'high',
      ipAddress: audit.ipAddress,
      userId: audit.userId,
      path: audit.path,
      details: `${result.reason} (${rawUrl.slice(0, 180)})`,
      metadata: { url: rawUrl.slice(0, 300), normalizedHost: result.normalizedHost ?? null },
    });
  }
  return result;
}

// ---------- ARC-159: Magic-Bytes & SVG Active Content Validator ----------

export function validateSvgSafety(svgContent: string): { ok: true } | { ok: false; reason: string } {
  const lower = svgContent.toLowerCase();
  if (!lower.includes('<svg')) {
    return { ok: false, reason: 'Файл не является валидным SVG-документом.' };
  }
  const forbiddenPatterns: Array<[RegExp, string]> = [
    [/<\s*script\b/i, 'обнаружен тег <script>'],
    [/\bon[a-z]+\s*=/i, 'обнаружен inline-обработчик событий (on*=)'],
    [/javascript\s*:/i, 'обнаружена схема javascript:'],
    [/<\s*foreignobject\b/i, 'обнаружен тег <foreignObject>'],
    [/<\s*iframe\b/i, 'обнаружен тег <iframe>'],
    [/<\s*object\b/i, 'обнаружен тег <object>'],
    [/<\s*embed\b/i, 'обнаружен тег <embed>'],
    [/data\s*:\s*text\/html/i, 'обнаружен встроенный HTML data-URI'],
  ];
  for (const [regex, reason] of forbiddenPatterns) {
    if (regex.test(svgContent)) {
      return { ok: false, reason: `SVG отклонен политикой безопасности: ${reason}.` };
    }
  }
  return { ok: true };
}

export function validateMagicBytesImage(
  buffer: Buffer,
  declaredMime?: string | null,
):
  | { ok: true; ext: 'png' | 'jpg' | 'webp'; mimeType: string }
  | { ok: false; reason: string } {
  if (buffer.length < 16) {
    return { ok: false, reason: 'Файл слишком мал или повреждён.' };
  }

  // Reject HTML / SVG / script disguised as binary image
  const headText = buffer.subarray(0, 256).toString('utf8').trimStart().toLowerCase();
  if (
    headText.startsWith('<svg') ||
    headText.startsWith('<?xml') ||
    headText.startsWith('<!doctype html') ||
    headText.startsWith('<html') ||
    headText.includes('<script')
  ) {
    return {
      ok: false,
      reason: 'Загруженный файл содержит SVG/HTML/скрипт вместо бинарного изображения.',
    };
  }

  let detected: { ext: 'png' | 'jpg' | 'webp'; mimeType: string } | null = null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    detected = { ext: 'png', mimeType: 'image/png' };
  } else if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    detected = { ext: 'jpg', mimeType: 'image/jpeg' };
  } else if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    detected = { ext: 'webp', mimeType: 'image/webp' };
  }

  if (!detected) {
    return {
      ok: false,
      reason: 'Сигнатура magic-bytes не соответствует PNG, JPEG или WebP.',
    };
  }

  if (declaredMime) {
    const normalizedDeclared = declaredMime.toLowerCase() === 'image/jpg' ? 'image/jpeg' : declaredMime.toLowerCase();
    if (normalizedDeclared !== detected.mimeType) {
      return {
        ok: false,
        reason: `Несоответствие MIME-типа (${normalizedDeclared}) и реальной сигнатуры файла (${detected.mimeType}).`,
      };
    }
  }

  return { ok: true, ...detected };
}

// ---------- ARC-159: Webhook Anti-Replay Guard ----------

export async function checkAndRecordWebhookReplay(
  db: PgDatabase,
  input: {
    provider: string;
    eventKey: string;
    timestampSec?: number | null;
    ipAddress?: string;
    path?: string;
  },
): Promise<{ ok: true } | { ok: false; code: 'WEBHOOK_REPLAY' | 'WEBHOOK_TIMESTAMP_EXPIRED'; reason: string }> {
  const cfg = await getSecurityDefenseConfig(db);
  const nowMs = Date.now();
  const windowSec = cfg.webhookReplayWindowSec;

  // Cleanup expired guard entries opportunistically
  await db.query('DELETE FROM webhook_replay_guard WHERE expires_at_ms < $1', [nowMs]).catch(() => null);

  if (typeof input.timestampSec === 'number' && Number.isFinite(input.timestampSec)) {
    const ageSec = Math.abs(Math.floor(nowMs / 1000) - Math.floor(input.timestampSec));
    if (ageSec > windowSec) {
      await recordSecurityAnomaly(db, {
        category: 'webhook_replay',
        severity: 'high',
        ipAddress: input.ipAddress,
        path: input.path,
        details: `Вебхук "${input.provider}" отклонён: timestamp устарел на ${ageSec}с (окно ${windowSec}с).`,
        metadata: { provider: input.provider, eventKey: input.eventKey, ageSec, windowSec },
      });
      return {
        ok: false,
        code: 'WEBHOOK_TIMESTAMP_EXPIRED',
        reason: `Метка времени вебхука вышла за допустимое окно (${windowSec} сек).`,
      };
    }
  }

  const expiresAtMs = nowMs + Math.max(windowSec, 300) * 1000;
  const inserted = await db.queryOne<{ event_key: string }>(
    `INSERT INTO webhook_replay_guard (provider, event_key, received_at_ms, expires_at_ms)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (provider, event_key) DO NOTHING
     RETURNING event_key`,
    [input.provider, input.eventKey, nowMs, expiresAtMs],
  );

  if (!inserted) {
    await recordSecurityAnomaly(db, {
      category: 'webhook_replay',
      severity: 'high',
      ipAddress: input.ipAddress,
      path: input.path,
      details: `Обнаружен повторный вебхук (replay) от "${input.provider}" для ключа "${input.eventKey}".`,
      metadata: { provider: input.provider, eventKey: input.eventKey },
    });
    return {
      ok: false,
      code: 'WEBHOOK_REPLAY',
      reason: 'Повторное событие вебхука отклонено защитой anti-replay.',
    };
  }

  return { ok: true };
}
