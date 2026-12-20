import crypto from 'crypto';
import type { Express } from 'express';
import { requireAuth, requirePermission, type AuthenticatedRequest } from '../../auth.ts';
import { hasEffectivePermission } from '../../core/rbac.ts';
import { sendApiError } from '../../core/apiErrors.ts';
import { GuestReviewReplySchema, PublicReviewCreateSchema } from '../../core/contracts.ts';
import {
  deleteGuestReviewServer,
  replyToGuestReviewServer,
} from '../../core/cmsEngine.ts';
import {
  appendOutboxEvent,
  getOutboxReplayEvents,
  getOutboxStats,
} from '../../core/outbox.ts';
import { constantTimeEquals, sanitizeString } from '../../core/sanitize.ts';
import { parseZodOrRespond } from '../../core/validation.ts';
import { dispatchPendingOutbox } from '../../core/workerRunner.ts';
import {
  getAppSetting,
  getDb,
  getOrderByNumber,
  getPublicStorefrontSnapshot,
  hasReviewForOrder,
  insertAppLog,
  insertGuestReview,
  listGuestReviews,
  normalizeStorefrontConfig,
  recordFunnelEvent,
  setAppSetting,
  setGuestReviewPublished,
} from '../../db.ts';
import { buildIconBundle } from '../../iconService.ts';
import { normalizePhoneDigits, verifyGuestToken } from '../../loyalty.ts';
import { formatSseFrame, sseHub } from '../../sseHub.ts';
import { INITIAL_STOREFRONT_CONFIG } from '../../../data/seedData.ts';
import type {
  BrandSettings,
  FunnelEventType,
  StorefrontConfig,
} from '../../../types/domain.ts';
import { autoOpenQualityIncidentForLowReview } from '../../core/tablesQualityEngine.ts';
import { registerQualityRoutes } from './qualityRoutes.ts';

const ALLOWED_PUBLIC_FUNNEL_EVENTS: FunnelEventType[] = [
  'visit',
  'view_product',
  'add_to_cart',
  'checkout_start',
];

export function registerStorefrontRoutes(app: Express): void {
  app.get('/api/public/storefront', async (_req, res) => {
    try {
      const db = await getDb();
      res.json(await getPublicStorefrontSnapshot(db));
    } catch (err) {
      console.error('Public storefront load failed:', err);
      res.status(500).json({ error: 'Не удалось загрузить данные витрины.' });
    }
  });

  app.get('/api/public/icons/bundle', async (_req, res) => {
    try {
      const db = await getDb();
      const bundle = await buildIconBundle(db);
      res.setHeader('Cache-Control', 'no-cache');
      res.json(bundle);
    } catch (err) {
      console.error('Public icon bundle failed:', err);
      res.status(500).json({ error: 'Не удалось загрузить пакет иконок.' });
    }
  });

  app.get('/api/public/events', async (req, res) => {
    const rawCursor =
      (typeof req.headers['last-event-id'] === 'string' ? req.headers['last-event-id'].trim() : '') ||
      (typeof req.query.lastEventId === 'string' ? req.query.lastEventId.trim() : '');
    const parsedCursor = /^\d+$/.test(rawCursor) ? Number(rawCursor) : 0;

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const clientId = `pub_${crypto.randomBytes(6).toString('hex')}`;
    sseHub.registerPublic(clientId, res);

    const heartbeat = setInterval(() => {
      try {
        res.write(`: ping ${Date.now()}\n\n`);
      } catch {
        clearInterval(heartbeat);
        sseHub.unregisterPublic(clientId);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseHub.unregisterPublic(clientId);
    });

    try {
      const db = await getDb();
      const stats = await getOutboxStats(db);
      res.write(formatSseFrame('connected', { ok: true, latestSeq: stats.latestSeq, ts: Date.now() }));

      if (parsedCursor > 0) {
        const replay = await getOutboxReplayEvents(db, {
          visibility: 'public',
          afterSeq: parsedCursor,
        });
        if (replay.resyncRequired) {
          res.write(
            formatSseFrame('resync_required', {
              reason: replay.reason,
              latestSeq: replay.latestSeq,
              ts: Date.now(),
            }),
          );
        } else {
          for (const ev of replay.events) {
            res.write(formatSseFrame(ev.eventType, ev.payload, ev.seq));
          }
        }
      }
    } catch (err) {
      console.error('Public SSE replay failed:', err);
    }
  });

  app.post('/api/public/funnel', async (req, res) => {
    try {
      const eventType = String(req.body?.eventType ?? '') as FunnelEventType;
      if (!ALLOWED_PUBLIC_FUNNEL_EVENTS.includes(eventType)) {
        res.status(400).json({ error: 'Неизвестный тип события воронки.' });
        return;
      }
      const branchId = sanitizeString(req.body?.branchId, 64) || undefined;
      const productId = sanitizeString(req.body?.productId, 64) || undefined;
      const db = await getDb();
      await recordFunnelEvent(db, eventType, branchId, productId);
      res.status(204).end();
    } catch (err) {
      console.error('Funnel record error:', err);
      res.status(500).json({ error: 'Не удалось записать событие.' });
    }
  });

  app.get('/api/public/reviews', async (_req, res) => {
    try {
      const db = await getDb();
      const reviews = await listGuestReviews(db, { publishedOnly: true, limit: 30 });
      const avgRating =
        reviews.length > 0
          ? Math.round((reviews.reduce((s, r) => s + r.rating, 0) / reviews.length) * 10) / 10
          : 5.0;
      res.json({ reviews, avgRating, totalCount: reviews.length });
    } catch (err) {
      console.error('Public reviews error:', err);
      res.status(500).json({ error: 'Не удалось загрузить отзывы гостей.' });
    }
  });

  app.post('/api/public/reviews', async (req, res) => {
    try {
      const parsed = parseZodOrRespond(PublicReviewCreateSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;

      const db = await getDb();
      const orderNumber = parsed.data.orderNumber.toUpperCase();
      const phoneLast4 = (parsed.data.phoneLast4 ?? '').replace(/\D/g, '').slice(-4);
      const rating = parsed.data.rating;
      const comment = parsed.data.comment;
      const authorNameInput = parsed.data.authorName ?? '';

      const order = await getOrderByNumber(db, orderNumber);
      if (!order) {
        sendApiError(req, res, {
          status: 404,
          code: 'ORDER_NOT_FOUND',
          category: 'not_found',
          message: 'Заказ с таким номером не найден.',
        });
        return;
      }

      let verified = false;
      const authHeader = req.headers.authorization ?? '';
      if (authHeader.startsWith('Bearer ')) {
        const guestPrincipal = verifyGuestToken(authHeader.slice(7).trim());
        if (guestPrincipal) {
          const orderDigits = normalizePhoneDigits(order.customerPhone);
          if (order.customerId === guestPrincipal.customerId || orderDigits === guestPrincipal.phoneDigits) {
            verified = true;
          }
        }
      }

      if (!verified) {
        const expectedLast4 = order.customerPhone.replace(/\D/g, '').slice(-4);
        if (!phoneLast4 || phoneLast4.length !== 4 || !constantTimeEquals(phoneLast4, expectedLast4)) {
          sendApiError(req, res, {
            status: 403,
            code: 'REVIEW_PHONE_MISMATCH',
            category: 'forbidden',
            message: 'Неверные последние 4 цифры телефона для этого заказа.',
          });
          return;
        }
      }

      if (await hasReviewForOrder(db, order.orderNumber)) {
        sendApiError(req, res, {
          status: 409,
          code: 'REVIEW_ALREADY_EXISTS',
          category: 'conflict',
          message: 'Отзыв по этому заказу уже опубликован.',
        });
        return;
      }

      const authorName = authorNameInput || order.customerName.split(' ')[0] || 'Гость';
      const created = await insertGuestReview(db, {
        orderId: order.id,
        orderNumber: order.orderNumber,
        branchId: order.branchId,
        authorName,
        rating,
        comment,
      });

      await insertAppLog(
        db,
        'INFO',
        'Storefront',
        `Новый отзыв (${created.rating}★) от ${created.authorName} по заказу ${order.orderNumber}`,
      );

      // Chapter 23 (ARC-171): Auto-create quality incident for low guest reviews (<= 3 stars)
      let qualityIncidentId: string | null = null;
      if (created.rating <= 3) {
        try {
          const inc = await autoOpenQualityIncidentForLowReview(db, created, order);
          qualityIncidentId = inc?.id ?? null;
        } catch (incErr) {
          console.error('Auto-open quality incident failed (non-fatal):', incErr);
        }
      }

      res.status(201).json({ review: created, qualityIncidentId });
    } catch (err) {
      console.error('Submit review failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'REVIEW_SUBMIT_FAILED',
        category: 'internal',
        message: 'Не удалось опубликовать отзыв.',
      });
    }
  });

  app.get('/api/admin/reviews', requireAuth, requirePermission('cms.manage'), async (_req, res) => {
    try {
      const db = await getDb();
      res.json({ reviews: await listGuestReviews(db, { publishedOnly: false, limit: 100 }) });
    } catch (err) {
      console.error('Admin reviews list failed:', err);
      res.status(500).json({ error: 'Не удалось загрузить список отзывов.' });
    }
  });

  app.patch(
    '/api/admin/reviews/:id',
    requireAuth,
    requirePermission('cms.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const id = sanitizeString(req.params.id, 64);
        const published = Boolean(req.body?.published);
        const db = await getDb();
        const updated = await setGuestReviewPublished(db, id, published);
        if (!updated) {
          res.status(404).json({ error: 'Отзыв не найден.' });
          return;
        }
        const actor = req.principal?.name ?? 'Администратор';
        await insertAppLog(
          db,
          'AUDIT',
          'Reviews',
          `${actor} ${published ? 'опубликовал' : 'скрыл'} отзыв ${updated.orderNumber ?? updated.id} (${updated.authorName})`,
        );
        res.json({ review: updated });
      } catch (err) {
        console.error('Admin review toggle failed:', err);
        res.status(500).json({ error: 'Не удалось обновить статус отзыва.' });
      }
    },
  );

  app.post(
    '/api/admin/reviews/:id/reply',
    requireAuth,
    requirePermission('cms.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(GuestReviewReplySchema, req.body, req, res);
        if (!parsed.ok) return;

        const id = sanitizeString(req.params.id, 64);
        const actorName = req.principal?.name ?? 'Администратор';
        const db = await getDb();
        const updated = await replyToGuestReviewServer(db, id, {
          replyText: parsed.data.replyText,
          published: parsed.data.published,
          actorName,
        });
        if (!updated) {
          sendApiError(req, res, {
            status: 404,
            code: 'REVIEW_NOT_FOUND',
            category: 'not_found',
            message: 'Отзыв не найден.',
          });
          return;
        }
        await dispatchPendingOutbox(db);
        res.json({ review: updated });
      } catch (err) {
        console.error('Admin review reply failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'REVIEW_REPLY_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить официальный ответ на отзыв.',
        });
      }
    },
  );

  app.delete(
    '/api/admin/reviews/:id',
    requireAuth,
    requirePermission('cms.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const id = sanitizeString(req.params.id, 64);
        const actorName = req.principal?.name ?? 'Администратор';
        const db = await getDb();
        const deleted = await deleteGuestReviewServer(db, id, actorName);
        if (!deleted) {
          sendApiError(req, res, {
            status: 404,
            code: 'REVIEW_NOT_FOUND',
            category: 'not_found',
            message: 'Отзыв не найден.',
          });
          return;
        }
        await dispatchPendingOutbox(db);
        res.json({ ok: true, id });
      } catch (err) {
        console.error('Admin review delete failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'REVIEW_DELETE_FAILED',
          category: 'internal',
          message: 'Не удалось удалить отзыв.',
        });
      }
    },
  );

  app.put(
    '/api/admin/storefront',
    requireAuth,
    requirePermission('storefront.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const isSuperAdmin = req.access ? hasEffectivePermission(req.access, 'ops.super_admin') : req.principal?.role === 'SUPER_ADMIN';

        if (req.body?.storefrontConfig) {
          const incoming = req.body.storefrontConfig as StorefrontConfig;
          const current = normalizeStorefrontConfig(
            await getAppSetting<StorefrontConfig>(db, 'storefront_config', INITIAL_STOREFRONT_CONFIG),
          );

          if (!isSuperAdmin) {
            const incomingNorm = normalizeStorefrontConfig(incoming);
            const attemptedSaChange =
              JSON.stringify(incomingNorm.themeSettings) !== JSON.stringify(current.themeSettings) ||
              incomingNorm.productCardVariant !== current.productCardVariant ||
              incomingNorm.categoryCardVariant !== current.categoryCardVariant ||
              incomingNorm.activeNavStyle !== current.activeNavStyle ||
              incomingNorm.brandNameStyle !== current.brandNameStyle ||
              incomingNorm.showDesktopFooter !== current.showDesktopFooter ||
              incomingNorm.activeThemeId !== current.activeThemeId ||
              JSON.stringify(incomingNorm.savedThemes) !== JSON.stringify(current.savedThemes) ||
              JSON.stringify(incomingNorm.promosPageConfig) !== JSON.stringify(current.promosPageConfig);

            if (attemptedSaChange) {
              res.status(403).json({
                error: 'Настройка тем, цветовых палитр, стилей навигации и шаблонов карточек/акций доступна только Супер-администратору.',
              });
              return;
            }
          }

          const sanitized = normalizeStorefrontConfig({
            ...incoming,
            themeSettings: isSuperAdmin ? incoming.themeSettings : current.themeSettings,
            productCardVariant: isSuperAdmin ? incoming.productCardVariant : current.productCardVariant,
            categoryCardVariant: isSuperAdmin ? incoming.categoryCardVariant : current.categoryCardVariant,
            activeNavStyle: isSuperAdmin ? incoming.activeNavStyle : current.activeNavStyle,
            brandNameStyle: isSuperAdmin ? incoming.brandNameStyle : current.brandNameStyle,
            showDesktopFooter: isSuperAdmin ? incoming.showDesktopFooter : current.showDesktopFooter,
            activeThemeId: isSuperAdmin ? incoming.activeThemeId : current.activeThemeId,
            savedThemes: isSuperAdmin ? incoming.savedThemes : current.savedThemes,
            promosPageConfig: isSuperAdmin ? incoming.promosPageConfig : current.promosPageConfig,
          });
          await setAppSetting<StorefrontConfig>(db, 'storefront_config', sanitized);
          await appendOutboxEvent(db, {
            eventType: 'storefront:updated',
            aggregateType: 'storefront',
            aggregateId: 'storefront_config',
            visibility: 'public',
            payload: { ts: Date.now() },
          });
        }

        await appendOutboxEvent(db, {
          eventType: 'settings:updated',
          aggregateType: 'storefront',
          aggregateId: 'storefront_config',
          visibility: 'admin',
          payload: { scope: 'storefront', ts: Date.now() },
        });
        await dispatchPendingOutbox(db);
        res.json({ ok: true });
      } catch (err) {
        console.error('Storefront save failed:', err);
        res.status(500).json({ error: 'Не удалось сохранить оформление витрины.' });
      }
    },
  );

  app.put(
    '/api/admin/settings',
    requireAuth,
    requirePermission('storefront.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        if (req.body?.brandSettings) {
          await setAppSetting<BrandSettings>(db, 'brand_settings', req.body.brandSettings as BrandSettings);
          await appendOutboxEvent(db, {
            eventType: 'storefront:updated',
            aggregateType: 'brand_settings',
            aggregateId: 'brand_settings',
            visibility: 'public',
            payload: { ts: Date.now() },
          });
          await dispatchPendingOutbox(db);
        }
        res.json({ ok: true });
      } catch (err) {
        console.error('Settings save failed:', err);
        res.status(500).json({ error: 'Не удалось сохранить настройки бренда.' });
      }
    },
  );

  // Chapter 23 (ARC-171): Quality Control Desk, NPS & Guest Recovery Compensation
  registerQualityRoutes(app);

  // ---------------- CHAPTERS 27–28 (ARC-001..015, ARC-031..055): DESIGN STUDIO DRAFT / LIVE & PRESETS ----------------
  app.get('/api/public/design/live', async (_req, res) => {
    try {
      const db = await getDb();
      const row = await db.queryOne<{ live_json: Record<string, unknown>; live_revision: number; published_at: string | null }>(
        `SELECT live_json, live_revision, published_at FROM design_studio_state WHERE id = 'singleton'`,
      );
      const fallback = await getAppSetting<StorefrontConfig>(db, 'storefront_config', INITIAL_STOREFRONT_CONFIG);
      res.json({
        live: row?.live_json && Object.keys(row.live_json).length > 0 ? row.live_json : fallback,
        liveRevision: row?.live_revision ?? 1,
        publishedAt: row?.published_at ?? null,
      });
    } catch (err) {
      console.error('Public design live load failed:', err);
      res.status(500).json({ error: 'Не удалось загрузить опубликованный дизайн витрины.' });
    }
  });

  app.get('/api/admin/design/studio', requireAuth, requirePermission('storefront.manage'), async (_req, res) => {
    try {
      const db = await getDb();
      const currentLiveConfig = await getAppSetting<StorefrontConfig>(
        db,
        'storefront_config',
        INITIAL_STOREFRONT_CONFIG,
      );
      let row = await db.queryOne<{
        draft_json: Record<string, unknown>;
        live_json: Record<string, unknown>;
        draft_revision: number;
        live_revision: number;
        undo_stack_json: Record<string, unknown>[];
        updated_at: string;
        published_at: string | null;
      }>(`SELECT * FROM design_studio_state WHERE id = 'singleton'`);

      if (!row) {
        const nowIso = new Date().toISOString();
        await db.query(
          `INSERT INTO design_studio_state (id, draft_json, live_json, draft_revision, live_revision, undo_stack_json, updated_by, updated_at, published_at)
           VALUES ('singleton', $1::jsonb, $1::jsonb, 1, 1, '[]'::jsonb, 'system', $2, $2)`,
          [JSON.stringify(currentLiveConfig), nowIso],
        );
        row = {
          draft_json: currentLiveConfig as unknown as Record<string, unknown>,
          live_json: currentLiveConfig as unknown as Record<string, unknown>,
          draft_revision: 1,
          live_revision: 1,
          undo_stack_json: [],
          updated_at: nowIso,
          published_at: nowIso,
        };
      }

      const hasUnpublishedChanges = JSON.stringify(row.draft_json) !== JSON.stringify(row.live_json);
      res.json({
        draft: row.draft_json,
        live: row.live_json,
        draftRevision: row.draft_revision,
        liveRevision: row.live_revision,
        undoDepth: Array.isArray(row.undo_stack_json) ? row.undo_stack_json.length : 0,
        hasUnpublishedChanges,
        updatedAt: row.updated_at,
        publishedAt: row.published_at,
      });
    } catch (err) {
      console.error('Design Studio load failed:', err);
      res.status(500).json({ error: 'Не удалось загрузить состояние Design Studio.' });
    }
  });

  app.put('/api/admin/design/studio/draft', requireAuth, requirePermission('storefront.manage'), async (req: AuthenticatedRequest, res) => {
    try {
      const db = await getDb();
      const draft = req.body?.draft;
      if (!draft || typeof draft !== 'object') {
        res.status(400).json({ error: 'Передайте объект draft.' });
        return;
      }
      const nowIso = new Date().toISOString();
      const actor = req.principal?.name ?? 'Администратор';
      const existing = await db.queryOne<{
        draft_json: Record<string, unknown>;
        live_json: Record<string, unknown>;
        draft_revision: number;
        undo_stack_json: Record<string, unknown>[];
      }>(`SELECT draft_json, live_json, draft_revision, undo_stack_json FROM design_studio_state WHERE id = 'singleton'`);

      const currentLive =
        existing?.live_json ??
        ((await getAppSetting<StorefrontConfig>(db, 'storefront_config', INITIAL_STOREFRONT_CONFIG)) as unknown as Record<string, unknown>);
      const prevStack = Array.isArray(existing?.undo_stack_json) ? existing.undo_stack_json : [];
      const nextStack = existing?.draft_json ? [...prevStack, existing.draft_json].slice(-20) : prevStack;
      const nextRev = (existing?.draft_revision ?? 0) + 1;

      await db.query(
        `INSERT INTO design_studio_state (id, draft_json, live_json, draft_revision, live_revision, undo_stack_json, updated_by, updated_at)
         VALUES ('singleton', $1::jsonb, $2::jsonb, $3, 1, $4::jsonb, $5, $6)
         ON CONFLICT (id) DO UPDATE SET
           draft_json = EXCLUDED.draft_json,
           draft_revision = EXCLUDED.draft_revision,
           undo_stack_json = EXCLUDED.undo_stack_json,
           updated_by = EXCLUDED.updated_by,
           updated_at = EXCLUDED.updated_at`,
        [JSON.stringify(draft), JSON.stringify(currentLive), nextRev, JSON.stringify(nextStack), actor, nowIso],
      );

      res.json({ ok: true, draftRevision: nextRev, undoDepth: nextStack.length, updatedAt: nowIso });
    } catch (err) {
      console.error('Design Studio draft save failed:', err);
      res.status(500).json({ error: 'Не удалось сохранить черновик дизайна.' });
    }
  });

  app.post('/api/admin/design/studio/undo', requireAuth, requirePermission('storefront.manage'), async (req: AuthenticatedRequest, res) => {
    try {
      const db = await getDb();
      const existing = await db.queryOne<{
        draft_revision: number;
        undo_stack_json: Record<string, unknown>[];
      }>(`SELECT draft_revision, undo_stack_json FROM design_studio_state WHERE id = 'singleton'`);
      const stack = Array.isArray(existing?.undo_stack_json) ? [...existing.undo_stack_json] : [];
      if (stack.length === 0) {
        res.status(409).json({ error: 'История отмены (Undo) пуста.' });
        return;
      }
      const restored = stack.pop()!;
      const nextRev = (existing?.draft_revision ?? 1) + 1;
      const nowIso = new Date().toISOString();
      await db.query(
        `UPDATE design_studio_state SET draft_json = $1::jsonb, draft_revision = $2, undo_stack_json = $3::jsonb, updated_at = $4 WHERE id = 'singleton'`,
        [JSON.stringify(restored), nextRev, JSON.stringify(stack), nowIso],
      );
      res.json({ ok: true, draft: restored, draftRevision: nextRev, undoDepth: stack.length });
    } catch (err) {
      console.error('Design Studio undo failed:', err);
      res.status(500).json({ error: 'Не удалось выполнить Undo черновика.' });
    }
  });

  app.post('/api/admin/design/studio/discard', requireAuth, requirePermission('storefront.manage'), async (_req, res) => {
    try {
      const db = await getDb();
      const existing = await db.queryOne<{
        live_json: Record<string, unknown>;
        draft_revision: number;
      }>(`SELECT live_json, draft_revision FROM design_studio_state WHERE id = 'singleton'`);
      if (!existing?.live_json) {
        res.status(404).json({ error: 'Состояние Design Studio не найдено.' });
        return;
      }
      const nextRev = (existing.draft_revision ?? 1) + 1;
      const nowIso = new Date().toISOString();
      await db.query(
        `UPDATE design_studio_state SET draft_json = live_json, draft_revision = $1, undo_stack_json = '[]'::jsonb, updated_at = $2 WHERE id = 'singleton'`,
        [nextRev, nowIso],
      );
      res.json({ ok: true, draft: existing.live_json, draftRevision: nextRev, undoDepth: 0 });
    } catch (err) {
      console.error('Design Studio discard failed:', err);
      res.status(500).json({ error: 'Не удалось сбросить черновик дизайна.' });
    }
  });

  app.post('/api/admin/design/studio/publish', requireAuth, requirePermission('storefront.manage'), async (req: AuthenticatedRequest, res) => {
    try {
      const db = await getDb();
      const existing = await db.queryOne<{
        draft_json: Record<string, unknown>;
        live_revision: number;
      }>(`SELECT draft_json, live_revision FROM design_studio_state WHERE id = 'singleton'`);
      if (!existing?.draft_json) {
        res.status(404).json({ error: 'Черновик Design Studio не найден.' });
        return;
      }
      const nowIso = new Date().toISOString();
      const nextLiveRev = (existing.live_revision ?? 1) + 1;

      // Atomic publish: update live_json AND storefront_config in one transaction (Law of Single Owner)
      await db.transaction(async (tx) => {
        await tx.query(
          `UPDATE design_studio_state SET live_json = draft_json, live_revision = $1, published_at = $2 WHERE id = 'singleton'`,
          [nextLiveRev, nowIso],
        );
        await setAppSetting<StorefrontConfig>(
          tx,
          'storefront_config',
          existing.draft_json as unknown as StorefrontConfig,
        );
        await appendOutboxEvent(tx, {
          eventType: 'storefront:updated',
          aggregateType: 'design_studio',
          aggregateId: 'singleton',
          visibility: 'public',
          payload: { liveRevision: nextLiveRev, ts: Date.now() },
        });
      });

      await dispatchPendingOutbox(db);
      res.json({ ok: true, liveRevision: nextLiveRev, publishedAt: nowIso });
    } catch (err) {
      console.error('Design Studio publish failed:', err);
      res.status(500).json({ error: 'Не удалось опубликовать дизайн витрины.' });
    }
  });
}
