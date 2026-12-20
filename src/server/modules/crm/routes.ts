import type { Express } from 'express';
import { extractClientMeta, requireAuth, requirePermission, type AuthenticatedRequest } from '../../auth.ts';
import { sendApiError } from '../../core/apiErrors.ts';
import {
  AdminBonusAdjustSchema,
  AdminCustomerCrmPatchSchema,
  BonusMassAdjustSchema,
  BonusProgramUpdateSchema,
  CustomerTierOverrideSchema,
  GuestAddressCreateSchema,
  GuestAddressPatchSchema,
  GuestFavoritesSyncSchema,
  GuestProfilePatchSchema,
  GuestReferralApplySchema,
  LoyaltyTierSimulateSchema,
  ReferralProgramPolicyPatchSchema,
  SmsGatewayConfigPutSchema,
  SmsGatewayTestSchema,
} from '../../core/contracts.ts';
import {
  applyReferralCode,
  createCustomerAddress,
  deleteCustomerAddress,
  ensureGuestReferralCode,
  getGuestInbox,
  getGuestReferralSummary,
  getReferralProgramPolicy,
  listAdminReferralRedemptions,
  listCustomerAddresses,
  listCustomerFavorites,
  markAllCabinetNotificationsRead,
  markCabinetNotificationRead,
  saveReferralProgramPolicy,
  syncCustomerFavorites,
  toggleCustomerFavorite,
  updateCustomerAddress,
  updateCustomerAdminProfile,
  updateGuestProfile,
} from '../../core/guestCabinetEngine.ts';
import {
  executeMassBonusAdjustment,
  expireBonusLotsJob,
  listBonusLedgerEntries,
  listCustomerBonusLots,
  listTierOverrides,
  normalizeBonusProgramConfig,
  previewMassBonusAdjustment,
  reconcileBonusLedger,
  resolveEffectiveLoyaltyTier,
  setCustomerTierOverride,
  simulateLoyaltyTier,
} from '../../core/bonusLedger.ts';
import {
  createManagedGuestSession,
  ensureVerifiedIdentity,
  getSmsGatewayConfig,
  listCustomerIdentities,
  listGuestSessions,
  listSmsDeliveryLogs,
  requestGuestOtpViaSms,
  revokeGuestSession,
  revokeOtherGuestSessions,
  saveSmsGatewayConfig,
  testSmsGatewayConnection,
  verifyGuestOtpStrict,
  verifyManagedGuestSession,
} from '../../core/smsGuestAuth.ts';
import { executeIdempotent, extractIdempotencyKey } from '../../core/idempotency.ts';
import {
  createApprovalRequest,
  hasEffectivePermission,
  projectCustomerForAccess,
} from '../../core/rbac.ts';
import { getRequestId } from '../../core/requestContext.ts';
import { sanitizeString } from '../../core/sanitize.ts';
import { parseZodOrRespond } from '../../core/validation.ts';
import {
  adjustCustomerBonusAdmin,
  getAppSetting,
  getCustomerById,
  getDb,
  insertAppLog,
  listCustomerBonusTransactions,
  listCustomers,
  listOrdersForCustomer,
  setAppSetting,
  upsertCustomerOnGuestAuth,
  type PgDatabase,
} from '../../db.ts';
import { normalizePhoneDigits } from '../../loyalty.ts';
import { sseHub } from '../../sseHub.ts';
import { INITIAL_BONUS_PROGRAM } from '../../../data/seedData.ts';
import type { BonusLedgerEntryType, BonusProgramConfig, GuestProfileSnapshot } from '../../../types/domain.ts';

const VALID_BONUS_LEDGER_ENTRY_TYPES = new Set<BonusLedgerEntryType>([
  'earn',
  'hold',
  'capture',
  'release',
  'spend',
  'refund_restore',
  'cashback_reversal',
  'expire',
  'manual_adjust',
  'migration_opening',
]);

async function buildGuestProfileSnapshot(
  db: PgDatabase,
  customerId: string,
  phoneDigits: string,
  currentSessionId?: string,
): Promise<GuestProfileSnapshot | null> {
  const customer = await getCustomerById(db, customerId);
  if (!customer) return null;
  const [rawProgram, orders, transactions, lots, sessions, addresses, favoriteProductIds, inbox, referralCode] =
    await Promise.all([
      getAppSetting<BonusProgramConfig>(db, 'bonus_program', INITIAL_BONUS_PROGRAM),
      listOrdersForCustomer(db, customer.id, phoneDigits, 20),
      listCustomerBonusTransactions(db, customer.id, 30),
      listCustomerBonusLots(db, customer.id),
      listGuestSessions(db, customer.id, currentSessionId),
      listCustomerAddresses(db, customer.id),
      listCustomerFavorites(db, customer.id),
      getGuestInbox(db, customer.id, 10),
      ensureGuestReferralCode(db, customer.id),
    ]);
  const bonusProgram = normalizeBonusProgramConfig(rawProgram);
  const tier = await resolveEffectiveLoyaltyTier(db, customer.id, bonusProgram);

  const nowMs = Date.now();
  const soonWindowMs = nowMs + Math.max(1, bonusProgram.notifyBeforeExpirationDays) * 24 * 60 * 60 * 1000;
  const expiringLots = lots.filter(
    (l) =>
      l.status === 'active' &&
      l.availableAmount > 0 &&
      typeof l.expiresAtMs === 'number' &&
      l.expiresAtMs > nowMs &&
      l.expiresAtMs <= soonWindowMs,
  );
  const expiringSoonAmount = expiringLots.reduce((sum, l) => sum + l.availableAmount, 0);
  const earliestExp = expiringLots.sort((a, b) => (a.expiresAtMs ?? 0) - (b.expiresAtMs ?? 0))[0];

  return {
    customer,
    tier,
    orders,
    transactions,
    lots,
    expiringSoon:
      expiringSoonAmount > 0 && earliestExp?.expiresAt
        ? { amount: expiringSoonAmount, earliestExpiresAt: earliestExp.expiresAt }
        : null,
    activeSessionsCount: sessions.length,
    addresses,
    favoriteProductIds,
    unreadInboxCount: inbox.unreadCount,
    referralCode,
  };
}

function extractGuestBearerToken(authHeader?: string): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

export function registerCrmRoutes(app: Express): void {
  // =========================================================================
  // PUBLIC GUEST AUTH & LOYALTY CABINET (ARC-122: Honest SMS.ru OTP, ZERO demoCode)
  // =========================================================================

  app.post('/api/public/guest/request-code', async (req, res) => {
    try {
      const db = await getDb();
      const phone = sanitizeString(req.body?.phone, 32);
      const clientMeta = extractClientMeta(req);
      const result = await requestGuestOtpViaSms(db, phone, clientMeta.ipAddress);
      if (!result.ok) {
        sendApiError(req, res, {
          status: result.status,
          code: result.code,
          category:
            result.status === 429
              ? 'rate_limit'
              : result.status === 400
                ? 'validation'
                : 'business',
          message: result.error,
        });
        return;
      }
      // ARC-122: NEVER return demoCode in any API response!
      res.json({
        ok: true,
        formattedPhone: result.formattedPhone,
        expiresInSec: result.expiresInSec,
      });
    } catch (err) {
      console.error('Guest OTP request failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'OTP_REQUEST_FAILED',
        category: 'internal',
        message: 'Не удалось отправить код подтверждения по SMS.',
      });
    }
  });

  app.post('/api/public/guest/verify-code', async (req, res) => {
    try {
      const phone = sanitizeString(req.body?.phone, 32);
      const code = sanitizeString(req.body?.code, 12);
      const name = sanitizeString(req.body?.name, 80) || undefined;

      const verified = verifyGuestOtpStrict(phone, code);
      if (!verified.ok) {
        sendApiError(req, res, {
          status: verified.status,
          code: 'OTP_VERIFY_FAILED',
          category: verified.status === 429 ? 'rate_limit' : 'auth',
          message: verified.error,
        });
        return;
      }

      const db = await getDb();
      const { customer, welcomeGranted } = await upsertCustomerOnGuestAuth(db, verified.phoneDigits, name);
      await ensureVerifiedIdentity(db, {
        customerId: customer.id,
        identityType: 'phone',
        identityValue: verified.phoneDigits,
        isPrimary: true,
      });

      const clientMeta = extractClientMeta(req);
      const session = await createManagedGuestSession(db, {
        customerId: customer.id,
        phoneDigits: verified.phoneDigits,
        userAgent: clientMeta.userAgent,
        ipAddress: clientMeta.ipAddress,
      });

      const profile = await buildGuestProfileSnapshot(
        db,
        customer.id,
        verified.phoneDigits,
        session.sessionId,
      );

      if (welcomeGranted > 0) {
        await insertAppLog(
          db,
          'INFO',
          'Loyalty',
          `Регистрация гостя ${customer.phone}: начислено +${welcomeGranted} приветственных Б`,
        );
        sseHub.broadcastEvent('customers:updated', { customerId: customer.id, ts: Date.now() });
      }

      res.json({
        token: session.token,
        sessionId: session.sessionId,
        welcomeGranted,
        profile,
      });
    } catch (err) {
      console.error('Guest OTP verify failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'OTP_VERIFY_ERROR',
        category: 'internal',
        message: 'Не удалось подтвердить код входа.',
      });
    }
  });

  app.get('/api/public/guest/me', async (req, res) => {
    try {
      const token = extractGuestBearerToken(req.headers.authorization);
      if (!token) {
        sendApiError(req, res, {
          status: 401,
          code: 'GUEST_AUTH_REQUIRED',
          category: 'auth',
          message: 'Требуется вход в личный кабинет гостя.',
        });
        return;
      }
      const db = await getDb();
      const principal = await verifyManagedGuestSession(db, token);
      if (!principal) {
        sendApiError(req, res, {
          status: 401,
          code: 'GUEST_SESSION_EXPIRED',
          category: 'auth',
          message: 'Сессия гостя отозвана или истекла. Войдите снова по телефону.',
        });
        return;
      }
      const profile = await buildGuestProfileSnapshot(
        db,
        principal.customerId,
        principal.phoneDigits,
        principal.sessionId,
      );
      if (!profile) {
        sendApiError(req, res, {
          status: 404,
          code: 'GUEST_NOT_FOUND',
          category: 'not_found',
          message: 'Профиль гостя не найден.',
        });
        return;
      }
      res.json({ profile });
    } catch (err) {
      console.error('Guest profile fetch failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'GUEST_PROFILE_FAILED',
        category: 'internal',
        message: 'Не удалось загрузить профиль лояльности.',
      });
    }
  });

  app.get('/api/public/guest/sessions', async (req, res) => {
    try {
      const token = extractGuestBearerToken(req.headers.authorization);
      if (!token) {
        sendApiError(req, res, {
          status: 401,
          code: 'GUEST_AUTH_REQUIRED',
          category: 'auth',
          message: 'Требуется вход в личный кабинет гостя.',
        });
        return;
      }
      const db = await getDb();
      const principal = await verifyManagedGuestSession(db, token);
      if (!principal) {
        sendApiError(req, res, {
          status: 401,
          code: 'GUEST_SESSION_EXPIRED',
          category: 'auth',
          message: 'Сессия гостя отозвана или истекла.',
        });
        return;
      }
      const sessions = await listGuestSessions(db, principal.customerId, principal.sessionId);
      res.json({ sessions });
    } catch (err) {
      console.error('Guest sessions fetch failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'GUEST_SESSIONS_FAILED',
        category: 'internal',
        message: 'Не удалось загрузить активные сессии.',
      });
    }
  });

  app.delete('/api/public/guest/sessions/:id', async (req, res) => {
    try {
      const token = extractGuestBearerToken(req.headers.authorization);
      if (!token) {
        sendApiError(req, res, {
          status: 401,
          code: 'GUEST_AUTH_REQUIRED',
          category: 'auth',
          message: 'Требуется вход в личный кабинет гостя.',
        });
        return;
      }
      const db = await getDb();
      const principal = await verifyManagedGuestSession(db, token);
      if (!principal) {
        sendApiError(req, res, {
          status: 401,
          code: 'GUEST_SESSION_EXPIRED',
          category: 'auth',
          message: 'Сессия гостя отозвана или истекла.',
        });
        return;
      }
      const targetId = sanitizeString(req.params.id, 64);
      const revoked = await revokeGuestSession(db, principal.customerId, targetId);
      if (!revoked) {
        sendApiError(req, res, {
          status: 404,
          code: 'GUEST_SESSION_NOT_FOUND',
          category: 'not_found',
          message: 'Указанная сессия не найдена или уже отозвана.',
        });
        return;
      }
      res.json({ ok: true, revokedSessionId: targetId });
    } catch (err) {
      console.error('Revoke guest session failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'GUEST_SESSION_REVOKE_FAILED',
        category: 'internal',
        message: 'Не удалось завершить сессию.',
      });
    }
  });

  app.post('/api/public/guest/logout', async (req, res) => {
    try {
      const token = extractGuestBearerToken(req.headers.authorization);
      if (!token) {
        res.json({ ok: true, revokedCount: 0 });
        return;
      }
      const db = await getDb();
      const principal = await verifyManagedGuestSession(db, token);
      if (!principal) {
        res.json({ ok: true, revokedCount: 0 });
        return;
      }
      const allDevices = Boolean(req.body?.allDevices);
      let revokedCount = 0;
      if (allDevices) {
        revokedCount = await revokeOtherGuestSessions(db, principal.customerId);
      } else if (principal.sessionId) {
        const ok = await revokeGuestSession(db, principal.customerId, principal.sessionId);
        revokedCount = ok ? 1 : 0;
      }
      res.json({ ok: true, revokedCount });
    } catch (err) {
      console.error('Guest logout failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'GUEST_LOGOUT_FAILED',
        category: 'internal',
        message: 'Не удалось завершить гостевую сессию.',
      });
    }
  });

  app.get('/api/public/guest/identities', async (req, res) => {
    try {
      const token = extractGuestBearerToken(req.headers.authorization);
      if (!token) {
        sendApiError(req, res, {
          status: 401,
          code: 'GUEST_AUTH_REQUIRED',
          category: 'auth',
          message: 'Требуется вход в личный кабинет гостя.',
        });
        return;
      }
      const db = await getDb();
      const principal = await verifyManagedGuestSession(db, token);
      if (!principal) {
        sendApiError(req, res, {
          status: 401,
          code: 'GUEST_SESSION_EXPIRED',
          category: 'auth',
          message: 'Сессия гостя отозвана или истекла.',
        });
        return;
      }
      const identities = await listCustomerIdentities(db, principal.customerId);
      res.json({ identities });
    } catch (err) {
      console.error('Guest identities fetch failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'GUEST_IDENTITIES_FAILED',
        category: 'internal',
        message: 'Не удалось загрузить привязанные способы входа.',
      });
    }
  });

  // =========================================================================
  // CHAPTER 21 (ARC-116..ARC-118, ARC-120): GUEST PROFILE, INBOX, ADDRESSES, FAVORITES & REFERRAL
  // =========================================================================

  const resolveAuthenticatedGuest = async (
    req: Parameters<Parameters<Express['get']>[1]>[0],
    res: Parameters<Parameters<Express['get']>[1]>[1],
  ) => {
    const token = extractGuestBearerToken(req.headers.authorization);
    if (!token) {
      sendApiError(req, res, {
        status: 401,
        code: 'GUEST_AUTH_REQUIRED',
        category: 'auth',
        message: 'Требуется вход в личный кабинет гостя.',
      });
      return null;
    }
    const db = await getDb();
    const principal = await verifyManagedGuestSession(db, token);
    if (!principal) {
      sendApiError(req, res, {
        status: 401,
        code: 'GUEST_SESSION_EXPIRED',
        category: 'auth',
        message: 'Сессия гостя отозвана или истекла.',
      });
      return null;
    }
    return { db, principal };
  };

  app.patch('/api/public/guest/profile', async (req, res) => {
    try {
      const ctx = await resolveAuthenticatedGuest(req, res);
      if (!ctx) return;
      const parsed = parseZodOrRespond(GuestProfilePatchSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;
      const updated = await updateGuestProfile(ctx.db, ctx.principal.customerId, parsed.data);
      if (!updated) {
        sendApiError(req, res, {
          status: 404,
          code: 'GUEST_NOT_FOUND',
          category: 'not_found',
          message: 'Профиль гостя не найден.',
        });
        return;
      }
      sseHub.broadcastEvent('customers:updated', { customerId: updated.id, ts: Date.now() });
      const profile = await buildGuestProfileSnapshot(
        ctx.db,
        ctx.principal.customerId,
        ctx.principal.phoneDigits,
        ctx.principal.sessionId,
      );
      res.json({ customer: updated, profile });
    } catch (err) {
      console.error('Update guest profile failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'GUEST_PROFILE_UPDATE_FAILED',
        category: 'internal',
        message: 'Не удалось обновить данные профиля.',
      });
    }
  });

  app.get('/api/public/guest/inbox', async (req, res) => {
    try {
      const ctx = await resolveAuthenticatedGuest(req, res);
      if (!ctx) return;
      const limitRaw = Number(req.query.limit ?? 40);
      const limit = Number.isFinite(limitRaw) ? Math.min(100, Math.max(5, Math.round(limitRaw))) : 40;
      const inbox = await getGuestInbox(ctx.db, ctx.principal.customerId, limit);
      res.json(inbox);
    } catch (err) {
      console.error('Guest inbox fetch failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'GUEST_INBOX_FAILED',
        category: 'internal',
        message: 'Не удалось загрузить уведомления кабинета.',
      });
    }
  });

  app.post('/api/public/guest/inbox/:id/read', async (req, res) => {
    try {
      const ctx = await resolveAuthenticatedGuest(req, res);
      if (!ctx) return;
      const notificationId = sanitizeString(req.params.id, 64);
      const out = await markCabinetNotificationRead(ctx.db, ctx.principal.customerId, notificationId);
      if (!out.ok) {
        sendApiError(req, res, {
          status: 404,
          code: 'NOTIFICATION_NOT_FOUND',
          category: 'not_found',
          message: 'Уведомление не найдено.',
        });
        return;
      }
      res.json(out);
    } catch (err) {
      console.error('Mark notification read failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'NOTIFICATION_READ_FAILED',
        category: 'internal',
        message: 'Не удалось отметить уведомление прочитанным.',
      });
    }
  });

  app.post('/api/public/guest/inbox/read-all', async (req, res) => {
    try {
      const ctx = await resolveAuthenticatedGuest(req, res);
      if (!ctx) return;
      const out = await markAllCabinetNotificationsRead(ctx.db, ctx.principal.customerId);
      res.json({ ok: true, ...out });
    } catch (err) {
      console.error('Mark all notifications read failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'NOTIFICATION_READ_ALL_FAILED',
        category: 'internal',
        message: 'Не удалось отметить все уведомления прочитанными.',
      });
    }
  });

  app.get('/api/public/guest/addresses', async (req, res) => {
    try {
      const ctx = await resolveAuthenticatedGuest(req, res);
      if (!ctx) return;
      const addresses = await listCustomerAddresses(ctx.db, ctx.principal.customerId);
      res.json({ addresses });
    } catch (err) {
      console.error('List guest addresses failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'GUEST_ADDRESSES_FAILED',
        category: 'internal',
        message: 'Не удалось загрузить адресную книгу.',
      });
    }
  });

  app.post('/api/public/guest/addresses', async (req, res) => {
    try {
      const ctx = await resolveAuthenticatedGuest(req, res);
      if (!ctx) return;
      const parsed = parseZodOrRespond(GuestAddressCreateSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;
      const created = await createCustomerAddress(ctx.db, ctx.principal.customerId, parsed.data);
      const addresses = await listCustomerAddresses(ctx.db, ctx.principal.customerId);
      res.status(201).json({ address: created, addresses });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Не удалось сохранить адрес доставки.';
      sendApiError(req, res, {
        status: msg.includes('лимит') ? 409 : 500,
        code: msg.includes('лимит') ? 'ADDRESS_LIMIT_EXCEEDED' : 'GUEST_ADDRESS_CREATE_FAILED',
        category: msg.includes('лимит') ? 'business' : 'internal',
        message: msg,
      });
    }
  });

  app.patch('/api/public/guest/addresses/:id', async (req, res) => {
    try {
      const ctx = await resolveAuthenticatedGuest(req, res);
      if (!ctx) return;
      const parsed = parseZodOrRespond(GuestAddressPatchSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;
      const addressId = sanitizeString(req.params.id, 64);
      const updated = await updateCustomerAddress(ctx.db, ctx.principal.customerId, addressId, parsed.data);
      if (!updated) {
        sendApiError(req, res, {
          status: 404,
          code: 'ADDRESS_NOT_FOUND',
          category: 'not_found',
          message: 'Адрес не найден.',
        });
        return;
      }
      const addresses = await listCustomerAddresses(ctx.db, ctx.principal.customerId);
      res.json({ address: updated, addresses });
    } catch (err) {
      console.error('Update guest address failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'GUEST_ADDRESS_UPDATE_FAILED',
        category: 'internal',
        message: 'Не удалось обновить адрес доставки.',
      });
    }
  });

  app.delete('/api/public/guest/addresses/:id', async (req, res) => {
    try {
      const ctx = await resolveAuthenticatedGuest(req, res);
      if (!ctx) return;
      const addressId = sanitizeString(req.params.id, 64);
      const deleted = await deleteCustomerAddress(ctx.db, ctx.principal.customerId, addressId);
      if (!deleted) {
        sendApiError(req, res, {
          status: 404,
          code: 'ADDRESS_NOT_FOUND',
          category: 'not_found',
          message: 'Адрес не найден.',
        });
        return;
      }
      const addresses = await listCustomerAddresses(ctx.db, ctx.principal.customerId);
      res.json({ ok: true, addresses });
    } catch (err) {
      console.error('Delete guest address failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'GUEST_ADDRESS_DELETE_FAILED',
        category: 'internal',
        message: 'Не удалось удалить адрес доставки.',
      });
    }
  });

  app.get('/api/public/guest/favorites', async (req, res) => {
    try {
      const ctx = await resolveAuthenticatedGuest(req, res);
      if (!ctx) return;
      const productIds = await listCustomerFavorites(ctx.db, ctx.principal.customerId);
      res.json({ productIds });
    } catch (err) {
      console.error('Get guest favorites failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'GUEST_FAVORITES_FAILED',
        category: 'internal',
        message: 'Не удалось загрузить избранные блюда.',
      });
    }
  });

  app.put('/api/public/guest/favorites', async (req, res) => {
    try {
      const ctx = await resolveAuthenticatedGuest(req, res);
      if (!ctx) return;
      const parsed = parseZodOrRespond(GuestFavoritesSyncSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;
      const productIds = await syncCustomerFavorites(
        ctx.db,
        ctx.principal.customerId,
        parsed.data.productIds,
        parsed.data.mode,
      );
      res.json({ productIds });
    } catch (err) {
      console.error('Sync guest favorites failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'GUEST_FAVORITES_SYNC_FAILED',
        category: 'internal',
        message: 'Не удалось синхронизировать избранное.',
      });
    }
  });

  app.post('/api/public/guest/favorites/:productId/toggle', async (req, res) => {
    try {
      const ctx = await resolveAuthenticatedGuest(req, res);
      if (!ctx) return;
      const productId = sanitizeString(req.params.productId, 64);
      if (!productId) {
        sendApiError(req, res, {
          status: 400,
          code: 'INVALID_PRODUCT_ID',
          category: 'validation',
          message: 'Укажите идентификатор блюда.',
        });
        return;
      }
      const out = await toggleCustomerFavorite(ctx.db, ctx.principal.customerId, productId);
      res.json(out);
    } catch (err) {
      console.error('Toggle guest favorite failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'GUEST_FAVORITE_TOGGLE_FAILED',
        category: 'internal',
        message: 'Не удалось обновить избранное.',
      });
    }
  });

  app.get('/api/public/guest/referral', async (req, res) => {
    try {
      const ctx = await resolveAuthenticatedGuest(req, res);
      if (!ctx) return;
      const summary = await getGuestReferralSummary(ctx.db, ctx.principal.customerId);
      res.json(summary);
    } catch (err) {
      console.error('Guest referral summary failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'GUEST_REFERRAL_FAILED',
        category: 'internal',
        message: 'Не удалось загрузить данные реферальной программы.',
      });
    }
  });

  app.post('/api/public/guest/referral/apply', async (req, res) => {
    try {
      const ctx = await resolveAuthenticatedGuest(req, res);
      if (!ctx) return;
      const parsed = parseZodOrRespond(GuestReferralApplySchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;
      const out = await applyReferralCode(ctx.db, ctx.principal.customerId, parsed.data.code);
      if (!out.ok) {
        sendApiError(req, res, {
          status: out.status,
          code: out.code,
          category: out.status === 404 ? 'not_found' : out.status === 403 ? 'forbidden' : 'conflict',
          message: out.message,
        });
        return;
      }
      sseHub.broadcastEvent('customers:updated', { customerId: ctx.principal.customerId, ts: Date.now() });
      const summary = await getGuestReferralSummary(ctx.db, ctx.principal.customerId);
      res.status(201).json({
        redemption: out.redemption,
        refereeBonusGrantedNow: out.refereeBonusGrantedNow,
        summary,
      });
    } catch (err) {
      console.error('Apply referral code failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'REFERRAL_APPLY_FAILED',
        category: 'internal',
        message: 'Не удалось применить реферальный код.',
      });
    }
  });

  // =========================================================================
  // ADMIN CRM & CUSTOMERS
  // =========================================================================

  app.get(
    '/api/admin/customers',
    requireAuth,
    requirePermission('crm.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const access = req.access!;
        const customers = (await listCustomers(db)).map((c) => projectCustomerForAccess(c, access));
        res.json({ customers });
      } catch (err) {
        console.error('List customers failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CUSTOMERS_LIST_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить базу гостей.',
        });
      }
    },
  );

  app.get(
    '/api/admin/customers/:id/transactions',
    requireAuth,
    requirePermission('crm.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const access = req.access!;
        const customerId = sanitizeString(req.params.id, 64);
        const customer = await getCustomerById(db, customerId);
        if (!customer) {
          sendApiError(req, res, {
            status: 404,
            code: 'CUSTOMER_NOT_FOUND',
            category: 'not_found',
            message: 'Гость не найден.',
          });
          return;
        }
        const [transactions, rawOrders, lots, ledgerEntries, tierOverrides] = await Promise.all([
          listCustomerBonusTransactions(db, customerId, 40),
          listOrdersForCustomer(db, customerId, normalizePhoneDigits(customer.phone), 20),
          listCustomerBonusLots(db, customerId),
          listBonusLedgerEntries(db, { customerId, limit: 50 }),
          listTierOverrides(db, customerId),
        ]);
        const canFinance = hasEffectivePermission(access, 'finance.read_totals');
        let allowedBranchNames: Set<string> | null = null;
        if (access.branchScoped) {
          const branchRows = await db.query<{ id: string; name: string }>('SELECT id, name FROM branches');
          allowedBranchNames = new Set(
            branchRows.rows
              .filter((b) => access.branchIds.includes(String(b.id)))
              .map((b) => String(b.name)),
          );
        }
        const orders = rawOrders
          .filter((o) => !allowedBranchNames || allowedBranchNames.has(o.branchName))
          .map((o) => {
            if (canFinance) return o;
            const clone = { ...o } as Record<string, unknown>;
            delete clone.subtotal;
            delete clone.discountAmount;
            delete clone.bonusSpent;
            delete clone.deliveryFee;
            delete clone.total;
            clone.items = o.items.map((item) => ({
              productId: item.productId,
              productName: item.productName,
              quantity: item.quantity,
            }));
            return clone;
          });
        res.json({
          customer: projectCustomerForAccess(customer, access),
          transactions: canFinance ? transactions : [],
          lots: canFinance ? lots : [],
          ledgerEntries: canFinance ? ledgerEntries : [],
          tierOverrides,
          orders,
        });
      } catch (err) {
        console.error('List customer transactions failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CUSTOMER_TRANSACTIONS_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить историю бонусов.',
        });
      }
    },
  );

  app.post(
    '/api/admin/customers/:id/bonus',
    requireAuth,
    requirePermission('crm.manage_bonuses'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(AdminBonusAdjustSchema, req.body, req, res);
        if (!parsed.ok) return;

        const reason = parsed.data.reason?.trim() ?? '';
        if (!reason) {
          sendApiError(req, res, {
            status: 422,
            code: 'VALIDATION_ERROR',
            category: 'validation',
            message: 'Укажите причину корректировки бонусов.',
            fieldErrors: [
              { field: 'reason', code: 'too_small', message: 'Укажите причину корректировки бонусов.' },
            ],
          });
          return;
        }

        const idempotencyKey = extractIdempotencyKey(req);
        if (idempotencyKey === '__INVALID__') {
          sendApiError(req, res, {
            status: 400,
            code: 'INVALID_IDEMPOTENCY_KEY',
            category: 'validation',
            message: 'Некорректный формат заголовка Idempotency-Key.',
          });
          return;
        }

        const db = await getDb();
        const access = req.access!;
        const customerId = sanitizeString(req.params.id, 64);
        const delta = parsed.data.delta;
        const actorName = req.principal!.name;

        // ARC-157: Enforce per-role financial limit for manual bonus adjustments
        if (
          Math.abs(delta) > access.limits.maxBonusAdjustWithoutApproval &&
          !hasEffectivePermission(access, 'orders.refund_approve')
        ) {
          const approval = await createApprovalRequest(db, {
            userId: req.principal!.userId,
            actionKey: 'crm.manage_bonuses',
            resourceType: 'customer',
            resourceId: customerId,
            amount: Math.abs(delta),
            payload: { delta, reason },
          });
          sendApiError(req, res, {
            status: 403,
            code: 'APPROVAL_REQUIRED',
            category: 'forbidden',
            message: `Корректировка ${Math.abs(delta)} Б превышает лимит роли (${access.limits.maxBonusAdjustWithoutApproval} Б). Создан запрос согласования ${approval.id}.`,
            context: { approvalRequest: approval, limit: access.limits.maxBonusAdjustWithoutApproval },
          });
          return;
        }

        const executeAdjust = async () => {
          const result = await adjustCustomerBonusAdmin(db, customerId, delta, reason, actorName);
          if (!result) {
            return {
              status: 404,
              persistable: false,
              body: null as null | typeof result,
            };
          }
          await insertAppLog(
            db,
            'AUDIT',
            'Loyalty',
            `${actorName} скорректировал бонусы ${result.customer.name} (${result.transaction.amount >= 0 ? '+' : ''}${result.transaction.amount} Б): ${reason}`,
          );
          sseHub.broadcastEvent('customers:updated', { customerId: result.customer.id, ts: Date.now() });
          return { status: 200, persistable: true, body: result };
        };

        if (idempotencyKey) {
          const idemp = await executeIdempotent(db, {
            scope: `POST:/api/admin/customers/${customerId}/bonus`,
            key: idempotencyKey,
            payload: { customerId, delta, reason },
            requestId: getRequestId(req),
            run: executeAdjust,
          });

          if (idemp.kind === 'conflict_payload') {
            sendApiError(req, res, {
              status: 409,
              code: 'IDEMPOTENCY_KEY_CONFLICT',
              category: 'conflict',
              message: 'Ключ Idempotency-Key уже использован с другими параметрами операции.',
            });
            return;
          }
          if (idemp.kind === 'in_progress') {
            sendApiError(req, res, {
              status: 409,
              code: 'IDEMPOTENCY_IN_PROGRESS',
              category: 'conflict',
              message: 'Операция с этим Idempotency-Key ещё выполняется. Повторите запрос чуть позже.',
            });
            return;
          }
          if (idemp.status === 404 || !idemp.body) {
            sendApiError(req, res, {
              status: 404,
              code: 'CUSTOMER_NOT_FOUND',
              category: 'not_found',
              message: 'Гость не найден.',
            });
            return;
          }
          if (idemp.replayed) {
            res.setHeader('X-Idempotency-Replayed', 'true');
          }
          res.status(idemp.status).json(idemp.body);
          return;
        }

        const outcome = await executeAdjust();
        if (outcome.status === 404 || !outcome.body) {
          sendApiError(req, res, {
            status: 404,
            code: 'CUSTOMER_NOT_FOUND',
            category: 'not_found',
            message: 'Гость не найден.',
          });
          return;
        }
        res.json(outcome.body);
      } catch (err) {
        console.error('Admin bonus adjust failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'BONUS_ADJUST_FAILED',
          category: 'internal',
          message: 'Не удалось обновить бонусный баланс.',
        });
      }
    },
  );

  // =========================================================================
  // CHAPTER 11 (ARC-126..ARC-130): LOYALTY PROGRAM, TIERS, LEDGER & MASS ADJUST
  // =========================================================================

  app.get(
    '/api/admin/loyalty/program',
    requireAuth,
    requirePermission('crm.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const raw = await getAppSetting<BonusProgramConfig>(
          db,
          'bonus_program',
          INITIAL_BONUS_PROGRAM,
        );
        res.json({ program: normalizeBonusProgramConfig(raw) });
      } catch (err) {
        console.error('Get loyalty program failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'LOYALTY_PROGRAM_FETCH_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить настройки программы лояльности.',
        });
      }
    },
  );

  app.put(
    '/api/admin/loyalty/program',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(BonusProgramUpdateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const current = normalizeBonusProgramConfig(
          await getAppSetting<BonusProgramConfig>(db, 'bonus_program', INITIAL_BONUS_PROGRAM),
        );
        const next = normalizeBonusProgramConfig({
          ...current,
          ...parsed.data,
          tiers: parsed.data.tiers ?? current.tiers,
          cashbackOverrides: parsed.data.cashbackOverrides ?? current.cashbackOverrides,
        });

        await setAppSetting(db, 'bonus_program', next);
        await insertAppLog(
          db,
          'AUDIT',
          'Loyalty',
          `${req.principal!.name} обновил правила программы лояльности (уровней: ${next.tiers.length}, сгорание: ${next.expirationMode === 'never' ? 'отключено' : `${next.expirationDays} дн.`}, макс. оплата: ${next.maxPayPercent}%)`,
        );
        res.json({ program: next });
      } catch (err) {
        console.error('Update loyalty program failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'LOYALTY_PROGRAM_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить настройки программы лояльности.',
        });
      }
    },
  );

  app.post(
    '/api/admin/loyalty/tiers/simulate',
    requireAuth,
    requirePermission('crm.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(LoyaltyTierSimulateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const raw = await getAppSetting<BonusProgramConfig>(
          db,
          'bonus_program',
          INITIAL_BONUS_PROGRAM,
        );
        const simulation = simulateLoyaltyTier(parsed.data, raw);
        res.json({ simulation });
      } catch (err) {
        console.error('Simulate loyalty tier failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'LOYALTY_SIMULATE_FAILED',
          category: 'internal',
          message: 'Не удалось выполнить симуляцию уровня лояльности.',
        });
      }
    },
  );

  app.get(
    '/api/admin/customers/:id/tier-overrides',
    requireAuth,
    requirePermission('crm.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const customerId = sanitizeString(req.params.id, 64);
        const overrides = await listTierOverrides(db, customerId);
        res.json({ overrides });
      } catch (err) {
        console.error('List tier overrides failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'TIER_OVERRIDES_FETCH_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить ручные назначения уровней.',
        });
      }
    },
  );

  app.post(
    '/api/admin/customers/:id/tier-override',
    requireAuth,
    requirePermission('crm.manage_bonuses'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(CustomerTierOverrideSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const customerId = sanitizeString(req.params.id, 64);
        const customer = await getCustomerById(db, customerId);
        if (!customer) {
          sendApiError(req, res, {
            status: 404,
            code: 'CUSTOMER_NOT_FOUND',
            category: 'not_found',
            message: 'Гость не найден.',
          });
          return;
        }

        const rawProgram = await getAppSetting<BonusProgramConfig>(
          db,
          'bonus_program',
          INITIAL_BONUS_PROGRAM,
        );
        const program = normalizeBonusProgramConfig(rawProgram);
        const matchedTier = program.tiers.find(
          (t) => t.name.trim().toLowerCase() === parsed.data.tierName.trim().toLowerCase(),
        );
        if (!matchedTier) {
          sendApiError(req, res, {
            status: 422,
            code: 'INVALID_TIER_NAME',
            category: 'validation',
            message: `Уровень «${parsed.data.tierName}» не найден в текущей программе лояльности.`,
          });
          return;
        }

        const expiresAtMs =
          parsed.data.expiresInDays && parsed.data.expiresInDays > 0
            ? Date.now() + parsed.data.expiresInDays * 24 * 60 * 60 * 1000
            : null;

        const override = await setCustomerTierOverride(db, {
          customerId,
          tierName: matchedTier.name,
          reason: parsed.data.reason,
          actorName: req.principal!.name,
          expiresAtMs,
        });

        await insertAppLog(
          db,
          'AUDIT',
          'Loyalty',
          `${req.principal!.name} вручную назначил гостю ${customer.name} уровень «${parsed.data.tierName}»: ${parsed.data.reason}`,
        );
        res.status(201).json({ override });
      } catch (err) {
        console.error('Set customer tier override failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'TIER_OVERRIDE_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось назначить уровень лояльности.',
        });
      }
    },
  );

  app.get(
    '/api/admin/loyalty/ledger',
    requireAuth,
    requirePermission('crm.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const customerId = sanitizeString(req.query.customerId, 64) || undefined;
        const entryTypeRaw = sanitizeString(req.query.entryType, 32) || undefined;
        if (entryTypeRaw && !VALID_BONUS_LEDGER_ENTRY_TYPES.has(entryTypeRaw as BonusLedgerEntryType)) {
          sendApiError(req, res, {
            status: 400,
            code: 'INVALID_LEDGER_ENTRY_TYPE',
            category: 'validation',
            message: `Неизвестный тип операции Ledger: «${entryTypeRaw}».`,
          });
          return;
        }
        const limitRaw = Number(req.query.limit ?? 100);
        const limit = Number.isFinite(limitRaw) ? Math.min(300, Math.max(10, Math.round(limitRaw))) : 100;

        const [entries, lots] = await Promise.all([
          listBonusLedgerEntries(db, {
            customerId,
            entryType: entryTypeRaw as BonusLedgerEntryType | undefined,
            limit,
          }),
          customerId ? listCustomerBonusLots(db, customerId) : Promise.resolve([]),
        ]);
        res.json({ entries, lots });
      } catch (err) {
        console.error('List loyalty ledger failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'LOYALTY_LEDGER_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить журнал бонусных операций (Ledger).',
        });
      }
    },
  );

  app.get(
    '/api/admin/loyalty/reconcile',
    requireAuth,
    requirePermission('crm.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const report = await reconcileBonusLedger(db);
        res.json({ report });
      } catch (err) {
        console.error('Reconcile bonus ledger failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'LOYALTY_RECONCILE_FAILED',
          category: 'internal',
          message: 'Не удалось выполнить сверку бонусного Ledger.',
        });
      }
    },
  );

  app.post(
    '/api/admin/loyalty/expire-now',
    requireAuth,
    requirePermission('crm.manage_bonuses'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const raw = await getAppSetting<BonusProgramConfig>(
          db,
          'bonus_program',
          INITIAL_BONUS_PROGRAM,
        );
        const program = normalizeBonusProgramConfig(raw);
        const result = await expireBonusLotsJob(db, Date.now(), program.notifyBeforeExpirationDays);
        await insertAppLog(
          db,
          'AUDIT',
          'Loyalty',
          `${req.principal!.name} запустил сгорание бонусных партий: сгорело ${result.expiredPointsTotal} Б (${result.expiredLotsCount} партий), защищено в резервах ${result.protectedHeldPoints} Б`,
        );
        res.json({ result });
      } catch (err) {
        console.error('Expire bonus lots failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'LOYALTY_EXPIRE_FAILED',
          category: 'internal',
          message: 'Не удалось выполнить сгорание просроченных бонусных партий.',
        });
      }
    },
  );

  app.post(
    '/api/admin/loyalty/mass-adjust/preview',
    requireAuth,
    requirePermission('crm.manage_bonuses'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(BonusMassAdjustSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const items = await previewMassBonusAdjustment(db, {
          segment: parsed.data.segment,
          customerIds: parsed.data.customerIds,
          delta: parsed.data.delta,
        });
        const totalNetDelta = items.reduce((sum, item) => sum + (item.projectedBalance - item.currentBalance), 0);
        res.json({
          preview: {
            affectedCount: items.length,
            totalNetDelta,
            items,
          },
        });
      } catch (err) {
        console.error('Mass adjust preview failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'MASS_ADJUST_PREVIEW_FAILED',
          category: 'internal',
          message: 'Не удалось сформировать предпросмотр массовой корректировки.',
        });
      }
    },
  );

  app.post(
    '/api/admin/loyalty/mass-adjust/execute',
    requireAuth,
    requirePermission('crm.manage_bonuses'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(BonusMassAdjustSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const access = req.access!;

        const previewItems = await previewMassBonusAdjustment(db, {
          segment: parsed.data.segment,
          customerIds: parsed.data.customerIds,
          delta: parsed.data.delta,
        });
        const totalAbsDelta = Math.abs(
          previewItems.reduce((sum, item) => sum + (item.projectedBalance - item.currentBalance), 0),
        );
        if (
          totalAbsDelta > access.limits.maxBonusAdjustWithoutApproval &&
          !hasEffectivePermission(access, 'orders.refund_approve')
        ) {
          const approval = await createApprovalRequest(db, {
            userId: req.principal!.userId,
            actionKey: 'crm.manage_bonuses',
            resourceType: 'loyalty_mass_adjust',
            resourceId: parsed.data.segment,
            amount: totalAbsDelta,
            payload: parsed.data as unknown as Record<string, unknown>,
          });
          sendApiError(req, res, {
            status: 403,
            code: 'APPROVAL_REQUIRED',
            category: 'forbidden',
            message: `Суммарная массовая корректировка ${totalAbsDelta} Б превышает лимит роли (${access.limits.maxBonusAdjustWithoutApproval} Б). Создан запрос согласования ${approval.id}.`,
            context: { approvalRequest: approval },
          });
          return;
        }

        const rawProgram = await getAppSetting<BonusProgramConfig>(
          db,
          'bonus_program',
          INITIAL_BONUS_PROGRAM,
        );
        const program = normalizeBonusProgramConfig(rawProgram);
        const result = await executeMassBonusAdjustment(
          db,
          {
            segment: parsed.data.segment,
            customerIds: parsed.data.customerIds,
            delta: parsed.data.delta,
            reason: parsed.data.reason,
            expirationDays: parsed.data.expirationDays,
            actorName: req.principal!.name,
          },
          program,
        );

        await insertAppLog(
          db,
          'AUDIT',
          'Loyalty',
          `${req.principal!.name} выполнил массовую корректировку бонусов (${result.batchId}): гостей ${result.appliedCount}, итог ${result.totalDelta >= 0 ? '+' : ''}${result.totalDelta} Б — ${parsed.data.reason}`,
        );
        sseHub.broadcastEvent('customers:updated', { batchId: result.batchId, ts: Date.now() });
        res.status(201).json({ result });
      } catch (err) {
        console.error('Mass adjust execute failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'MASS_ADJUST_EXECUTE_FAILED',
          category: 'internal',
          message: 'Не удалось выполнить массовую корректировку бонусов.',
        });
      }
    },
  );

  // =========================================================================
  // CHAPTER 11 (ARC-122): ADMIN SMS.RU GATEWAY & GUEST AUTH SETTINGS
  // =========================================================================

  app.get(
    '/api/admin/integrations/sms',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const config = await getSmsGatewayConfig(db);
        res.json({ config });
      } catch (err) {
        console.error('Get SMS config failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'SMS_CONFIG_FETCH_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить настройки SMS.ru.',
        });
      }
    },
  );

  app.put(
    '/api/admin/integrations/sms',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(SmsGatewayConfigPutSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const config = await saveSmsGatewayConfig(db, parsed.data, {
          id: req.principal!.userId,
          name: req.principal!.name,
        });
        await insertAppLog(
          db,
          'AUDIT',
          'Integrations:SMS',
          `${req.principal!.name} обновил настройки SMS.ru (активен: ${config.enabled ? 'да' : 'нет'}, отправитель: ${config.sender}, обязательный вход: ${config.requireAuthForCheckout ? 'да' : 'нет'})`,
        );
        res.json({ config });
      } catch (err) {
        console.error('Save SMS config failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'SMS_CONFIG_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить настройки SMS.ru.',
        });
      }
    },
  );

  app.post(
    '/api/admin/integrations/sms/test',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(SmsGatewayTestSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const clientMeta = extractClientMeta(req);
        const result = await testSmsGatewayConnection(db, parsed.data.testPhone, clientMeta.ipAddress);
        const config = await getSmsGatewayConfig(db);
        res.status(result.ok ? 200 : 502).json({
          result: { ...result, message: result.details },
          config,
        });
      } catch (err) {
        console.error('Test SMS gateway failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'SMS_TEST_FAILED',
          category: 'internal',
          message: 'Не удалось выполнить проверку шлюза SMS.ru.',
        });
      }
    },
  );

  app.get(
    '/api/admin/integrations/sms/logs',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const limitRaw = Number(req.query.limit ?? 50);
        const limit = Number.isFinite(limitRaw) ? Math.min(200, Math.max(10, Math.round(limitRaw))) : 50;
        const logs = await listSmsDeliveryLogs(db, limit);
        res.json({ logs });
      } catch (err) {
        console.error('List SMS logs failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'SMS_LOGS_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить журнал отправки SMS.',
        });
      }
    },
  );

  // =========================================================================
  // CHAPTER 21 (ARC-119, ARC-120): ADMIN CRM 360° PROFILE UPDATE & REFERRAL PROGRAM
  // =========================================================================

  app.patch(
    '/api/admin/customers/:id',
    requireAuth,
    requirePermission('crm.manage_bonuses'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(AdminCustomerCrmPatchSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const customerId = sanitizeString(req.params.id, 64);
        const updated = await updateCustomerAdminProfile(db, customerId, parsed.data, req.principal!.name);
        if (!updated) {
          sendApiError(req, res, {
            status: 404,
            code: 'CUSTOMER_NOT_FOUND',
            category: 'not_found',
            message: 'Гость не найден.',
          });
          return;
        }
        sseHub.broadcastEvent('customers:updated', { customerId: updated.id, ts: Date.now() });
        res.json({ customer: projectCustomerForAccess(updated, req.access!) });
      } catch (err) {
        console.error('Admin customer CRM update failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CUSTOMER_CRM_UPDATE_FAILED',
          category: 'internal',
          message: 'Не удалось обновить карточку гостя.',
        });
      }
    },
  );

  app.get(
    '/api/admin/loyalty/referral-policy',
    requireAuth,
    requirePermission('crm.read'),
    async (_req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const policy = await getReferralProgramPolicy(db);
        res.json({ policy });
      } catch (err) {
        console.error('Get referral policy failed:', err);
        sendApiError(_req, res, {
          status: 500,
          code: 'REFERRAL_POLICY_FETCH_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить настройки реферальной программы.',
        });
      }
    },
  );

  app.put(
    '/api/admin/loyalty/referral-policy',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(ReferralProgramPolicyPatchSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const policy = await saveReferralProgramPolicy(db, parsed.data);
        await insertAppLog(
          db,
          'AUDIT',
          'Loyalty',
          `${req.principal!.name} обновил реферальную программу (активна: ${policy.enabled ? 'да' : 'нет'}, другу: +${policy.refereeBonus} Б, пригласившему: +${policy.referrerBonus} Б, мин. заказ: ${policy.minOrderTotal} ₽)`,
        );
        res.json({ policy });
      } catch (err) {
        console.error('Save referral policy failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'REFERRAL_POLICY_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить настройки реферальной программы.',
        });
      }
    },
  );

  app.get(
    '/api/admin/loyalty/referrals',
    requireAuth,
    requirePermission('crm.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const limitRaw = Number(req.query.limit ?? 100);
        const data = await listAdminReferralRedemptions(db, Number.isFinite(limitRaw) ? limitRaw : 100);
        res.json(data);
      } catch (err) {
        console.error('List admin referrals failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'REFERRALS_LIST_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить журнал реферальных приглашений.',
        });
      }
    },
  );

  // ---------------- CHAPTER 23 (ARC-109): CUSTOMER PII ANONYMIZATION (152-ФЗ / GDPR) ----------------
  app.post(
    '/api/admin/customers/:id/anonymize',
    requireAuth,
    requirePermission('crm.manage_bonuses'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const customerId = sanitizeString(req.params.id, 64);
        const existing = await db.queryOne<{ id: string; name: string }>(
          'SELECT id, name FROM customers WHERE id = $1',
          [customerId],
        );
        if (!existing) {
          sendApiError(req, res, {
            status: 404,
            code: 'CUSTOMER_NOT_FOUND',
            category: 'not_found',
            message: 'Клиент не найден.',
          });
          return;
        }

        const anonSuffix = customerId.slice(-6).replace(/[^a-zA-Z0-9]/g, '') || '000000';
        const anonPhone = `+7000${anonSuffix.padStart(7, '0').slice(0, 7)}`;
        const nowIso = new Date().toISOString();

        await db.transaction(async (tx) => {
          await tx.query(
            `UPDATE customers SET
              name = 'Анонимный гость',
              phone = $2,
              email = NULL,
              notes = '',
              birthday = NULL,
              marketing_consent = FALSE,
              marketing_consent_at = NULL,
              favorite_product_ids_json = '[]'::jsonb
             WHERE id = $1`,
            [customerId, anonPhone],
          );
          await tx.query('DELETE FROM customer_addresses WHERE customer_id = $1', [customerId]);
          await tx.query(
            `UPDATE orders SET
              customer_name = 'Анонимный гость',
              customer_phone = $2,
              address = NULL,
              comment = NULL
             WHERE customer_id = $1`,
            [customerId, anonPhone],
          );
        });

        await insertAppLog(
          db,
          'AUDIT',
          'CRM.Anonymize',
          `Персональные данные клиента ${customerId} анонимизированы (152-ФЗ / GDPR) пользователем ${req.principal?.name ?? 'Администратор'}. Финансовая история заказов и бонусный ledger сохранены.`,
        );

        res.json({ ok: true, customerId, anonymizedAt: nowIso });
      } catch (err) {
        console.error('Customer anonymization failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CUSTOMER_ANONYMIZE_FAILED',
          category: 'internal',
          message: 'Не удалось анонимизировать профиль клиента.',
        });
      }
    },
  );
}
