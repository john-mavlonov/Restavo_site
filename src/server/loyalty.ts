import crypto from 'crypto';
import type { BonusProgramConfig, Order, Product } from '../types/domain.ts';
import { getRuntimeIntegrationSecret } from './integrations.ts';

const GUEST_SESSION_TTL_SEC = 60 * 60 * 24 * 7; // 7 days
const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const OTP_RATE_WINDOW_MS = 5 * 60 * 1000;
const OTP_MAX_REQUESTS_PER_WINDOW = 6;
const OTP_MAX_ATTEMPTS = 5;

const GUEST_SIGNING_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? `guest:${process.env.SESSION_SECRET}`
    : crypto.randomBytes(32).toString('hex');

interface OtpEntry {
  codeHash: string;
  expiresAtMs: number;
  attempts: number;
}

interface RateBucket {
  timestamps: number[];
}

const otpStore = new Map<string, OtpEntry>();
const rateStore = new Map<string, RateBucket>();

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

/**
 * Normalizes Russian and international phone numbers to canonical digits (e.g. "79991234567").
 * Returns empty string if fewer than 10 digits.
 */
export function normalizePhoneDigits(raw: string): string {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 10) {
    return `7${digits}`;
  }
  if (digits.length === 11 && digits.startsWith('8')) {
    return `7${digits.slice(1)}`;
  }
  if (digits.length >= 10 && digits.length <= 15) {
    return digits;
  }
  return '';
}

export function formatRussianPhone(digits: string): string {
  if (digits.length === 11 && digits.startsWith('7')) {
    return `+7 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7, 9)}-${digits.slice(9, 11)}`;
  }
  return digits ? `+${digits}` : '';
}

function hashOtpCode(phoneDigits: string, code: string): string {
  return crypto
    .createHmac('sha256', GUEST_SIGNING_SECRET)
    .update(`otp:${phoneDigits}:${code}`)
    .digest('hex');
}

export function isSmsGatewayConfigured(): boolean {
  const key = getRuntimeIntegrationSecret('sms', 'apiKey').trim();
  return Boolean(key && !key.startsWith('MY_'));
}

export function requestGuestOtp(phoneRaw: string):
  | { ok: true; phoneDigits: string; formattedPhone: string; expiresInSec: number; demoCode?: string }
  | { ok: false; status: number; error: string } {
  const phoneDigits = normalizePhoneDigits(phoneRaw);
  if (!phoneDigits) {
    return { ok: false, status: 400, error: 'Введите корректный номер телефона (10–11 цифр).' };
  }

  const now = Date.now();
  const bucket = rateStore.get(phoneDigits) ?? { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((ts) => now - ts < OTP_RATE_WINDOW_MS);
  if (bucket.timestamps.length >= OTP_MAX_REQUESTS_PER_WINDOW) {
    return {
      ok: false,
      status: 429,
      error: 'Слишком много запросов кода. Подождите несколько минут и попробуйте снова.',
    };
  }
  bucket.timestamps.push(now);
  rateStore.set(phoneDigits, bucket);

  const code = String(crypto.randomInt(100000, 1000000));
  otpStore.set(phoneDigits, {
    codeHash: hashOtpCode(phoneDigits, code),
    expiresAtMs: now + OTP_TTL_MS,
    attempts: 0,
  });

  // Prune expired OTP entries opportunistically
  for (const [k, v] of otpStore.entries()) {
    if (v.expiresAtMs < now) otpStore.delete(k);
  }

  return {
    ok: true,
    phoneDigits,
    formattedPhone: formatRussianPhone(phoneDigits),
    expiresInSec: Math.floor(OTP_TTL_MS / 1000),
    // In preview without SMS gateway secrets, expose demoCode so guest login is testable end-to-end
    demoCode: isSmsGatewayConfigured() ? undefined : code,
  };
}

export function verifyGuestOtp(
  phoneRaw: string,
  codeRaw: string,
): { ok: true; phoneDigits: string; formattedPhone: string } | { ok: false; status: number; error: string } {
  const phoneDigits = normalizePhoneDigits(phoneRaw);
  const code = String(codeRaw ?? '').replace(/\D/g, '');
  if (!phoneDigits || code.length !== 6) {
    return { ok: false, status: 400, error: 'Введите номер телефона и 6-значный код подтверждения.' };
  }

  const entry = otpStore.get(phoneDigits);
  if (!entry) {
    return { ok: false, status: 401, error: 'Код не найден или уже использован. Запросите новый код.' };
  }
  if (Date.now() > entry.expiresAtMs) {
    otpStore.delete(phoneDigits);
    return { ok: false, status: 401, error: 'Срок действия кода истёк. Запросите новый код.' };
  }
  if (entry.attempts >= OTP_MAX_ATTEMPTS) {
    otpStore.delete(phoneDigits);
    return { ok: false, status: 429, error: 'Превышено число попыток ввода. Запросите новый код.' };
  }

  entry.attempts += 1;
  const candidateHash = hashOtpCode(phoneDigits, code);
  const a = Buffer.from(candidateHash, 'hex');
  const b = Buffer.from(entry.codeHash, 'hex');
  const valid = a.length === b.length && crypto.timingSafeEqual(a, b);
  if (!valid) {
    return { ok: false, status: 401, error: 'Неверный код подтверждения.' };
  }

  otpStore.delete(phoneDigits);
  return {
    ok: true,
    phoneDigits,
    formattedPhone: formatRussianPhone(phoneDigits),
  };
}

export interface GuestPrincipal {
  customerId: string;
  phoneDigits: string;
}

export function signGuestToken(principal: GuestPrincipal): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = {
    purpose: 'guest_session',
    sub: principal.customerId,
    phoneDigits: principal.phoneDigits,
    jti: crypto.randomUUID(),
    iat: nowSec,
    exp: nowSec + GUEST_SESSION_TTL_SEC,
  };
  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', GUEST_SIGNING_SECRET).update(payloadB64).digest();
  return `${payloadB64}.${base64UrlEncode(sig)}`;
}

export function verifyGuestToken(token: string): GuestPrincipal | null {
  if (!token || !token.includes('.')) return null;
  const [payloadB64, sigB64] = token.split('.');
  if (!payloadB64 || !sigB64) return null;

  try {
    const expectedSig = crypto.createHmac('sha256', GUEST_SIGNING_SECRET).update(payloadB64).digest();
    const providedSig = base64UrlDecode(sigB64);
    if (expectedSig.length !== providedSig.length || !crypto.timingSafeEqual(expectedSig, providedSig)) {
      return null;
    }
    const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as {
      purpose?: string;
      sub?: string;
      phoneDigits?: string;
      exp?: number;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      payload.purpose !== 'guest_session' ||
      typeof payload.sub !== 'string' ||
      typeof payload.phoneDigits !== 'string' ||
      typeof payload.exp !== 'number' ||
      nowSec > payload.exp
    ) {
      return null;
    }
    return {
      customerId: payload.sub,
      phoneDigits: payload.phoneDigits,
    };
  } catch {
    return null;
  }
}

export function resolveBonusTier(
  totalSpent: number,
  bonusProgram: BonusProgramConfig,
): {
  name: string;
  cashbackPercent: number;
  nextTierName?: string;
  amountToNextTier?: number;
} {
  const sorted = [...bonusProgram.tiers].sort((a, b) => a.minSpentTotal - b.minSpentTotal);
  if (sorted.length === 0) {
    return { name: 'Базовый', cashbackPercent: 3 };
  }

  let current = sorted[0];
  let next: (typeof sorted)[number] | undefined;

  for (let i = 0; i < sorted.length; i += 1) {
    if (totalSpent >= sorted[i].minSpentTotal) {
      current = sorted[i];
      next = sorted[i + 1];
    }
  }

  return {
    name: current.name,
    cashbackPercent: current.cashbackPercent,
    nextTierName: next?.name,
    amountToNextTier: next ? Math.max(0, next.minSpentTotal - totalSpent) : undefined,
  };
}

export function computeMaxSpendableBonus(
  subtotalAfterDiscount: number,
  bonusBalance: number,
  bonusProgram: BonusProgramConfig,
): number {
  if (!bonusProgram.enabled || subtotalAfterDiscount <= 0 || bonusBalance <= 0) {
    return 0;
  }
  const capByPercent = Math.floor((subtotalAfterDiscount * Math.max(0, Math.min(100, bonusProgram.maxPayPercent))) / 100);
  return Math.max(0, Math.min(Math.floor(bonusBalance), capByPercent));
}

export function computeOrderCashback(
  order: Order,
  products: Product[],
  customerTotalSpent: number,
  bonusProgram: BonusProgramConfig,
): { cashback: number; tierName: string; cashbackPercent: number } {
  const tier = resolveBonusTier(customerTotalSpent, bonusProgram);
  if (!bonusProgram.enabled || tier.cashbackPercent <= 0) {
    return { cashback: 0, tierName: tier.name, cashbackPercent: tier.cashbackPercent };
  }

  const productCategoryMap = new Map(products.map((p) => [p.id, p.categoryId]));
  const excluded = new Set(bonusProgram.excludedCategoryIds ?? []);

  let eligibleAmount = 0;
  for (const item of order.items) {
    const catId = productCategoryMap.get(item.productId);
    if (catId && excluded.has(catId)) continue;
    eligibleAmount += item.unitPrice * item.quantity;
  }

  // Cashback is earned on paid food subtotal after discounts and spent bonuses
  const netFoodBase = Math.max(0, eligibleAmount - order.discountAmount - order.bonusSpent);
  const cashback = Math.floor((netFoodBase * tier.cashbackPercent) / 100);
  return {
    cashback,
    tierName: tier.name,
    cashbackPercent: tier.cashbackPercent,
  };
}
