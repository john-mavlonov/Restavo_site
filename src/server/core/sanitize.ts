import crypto from 'crypto';
import { isDaDataConfigured } from '../dadata.ts';
import { isAppUrlConfigured, isTbankConfigured, isYookassaConfigured } from '../payments.ts';
import { isTelegramBotConfigured, isTelegramWebhookSecretConfigured } from '../telegram.ts';
import type { IntegrationsRuntimeStatus, OrderStatus } from '../../types/domain.ts';

export const ALLOWED_ORDER_STATUSES: OrderStatus[] = [
  'NEW',
  'ACCEPTED',
  'PREPARING',
  'READY_FOR_PICKUP',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
];

export function sanitizeString(value: unknown, maxLen = 250): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

export function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getIntegrationsRuntimeStatus(): IntegrationsRuntimeStatus {
  return {
    yookassaConfigured: isYookassaConfigured(),
    tbankConfigured: isTbankConfigured(),
    telegramConfigured: isTelegramBotConfigured(),
    telegramWebhookSecretConfigured: isTelegramWebhookSecretConfigured(),
    appUrlConfigured: isAppUrlConfigured(),
    dadataConfigured: isDaDataConfigured(),
  };
}
