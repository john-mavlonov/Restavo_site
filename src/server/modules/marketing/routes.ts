import type { Express } from 'express';
import { requireAuth, requirePermission, type AuthenticatedRequest } from '../../auth.ts';
import { sendApiError } from '../../core/apiErrors.ts';
import {
  CampaignLaunchSchema,
  CampaignPreviewSchema,
  ComboPartialRefundPreviewSchema,
  ComboSetCreateSchema,
  ComboSetPatchSchema,
  CommunicationChannelSettingsPutSchema,
  GuestBirthDatePatchSchema,
  GuestMarketingConsentPatchSchema,
  MarketingAutomationCreateSchema,
  MarketingAutomationPatchSchema,
  PersonalOfferPolicyPutSchema,
  PromoCodeBatchGenerateSchema,
  PromoCodeCreateSchema,
  PromoCodeImportSchema,
  PromoCodePatchSchema,
  PromotionCompatibilityMatrixPutSchema,
  PromotionPatchSchema,
  PromotionSimulateSchema,
  PromotionUpsertSchema,
  RfmThresholdsUpdateSchema,
  StorefrontOfferDismissSchema,
  WebPushSubscribeSchema,
} from '../../core/contracts.ts';
import {
  deletePromotionRule,
  getRfmSummary,
  launchMarketingCampaign,
  listCampaignDeliveries,
  listMarketingCampaigns,
  listPromotionRedemptions,
  listPromotionsWithStats,
  previewCampaignAudience,
  recalculateAllRfmSegments,
  reconcileCampaignAttribution,
  simulatePromotionsServer,
  upsertPromotionRule,
} from '../../core/marketingEngine.ts';
import {
  createComboSet,
  deleteComboSet,
  getCompatibilityMatrixConfig,
  listComboSets,
  listPublicVisiblePromotions,
  previewComboPartialRefundServer,
  saveCompatibilityMatrixConfig,
  updateComboSet,
} from '../../core/promotionCombosEngine.ts';
import {
  batchGeneratePromoCodes,
  createPromoCode,
  deletePromoCode,
  exportPromoCodesBuffer,
  getPersonalOfferPolicy,
  importPromoCodesFromPayload,
  listPromoCodeReservations,
  listPromoCodes,
  savePersonalOfferPolicy,
  updateCustomerBirthDateWithAntiReuse,
  updatePromoCode,
} from '../../core/promoCodesEngine.ts';
import {
  generateVapidKeysIntoVault,
  getCommunicationChannelSettings,
  listChannelReadinessSummaries,
  saveCommunicationChannelSettings,
  saveWebPushSubscription,
  updateCustomerMarketingConsent,
} from '../../core/communicationsEngine.ts';
import {
  createMarketingAutomation,
  deleteMarketingAutomation,
  dismissStorefrontOffer,
  dryRunMarketingAutomation,
  executeAutomationsSweep,
  getStorefrontPersonalOffers,
  listAutomationRuns,
  listMarketingAutomations,
  updateMarketingAutomation,
} from '../../core/automationsEngine.ts';
import { verifyManagedGuestSession } from '../../core/smsGuestAuth.ts';
import { PROMOTION_TEMPLATES_12 } from '../../../utils/promotionAstEngine.ts';
import { appendOutboxEvent } from '../../core/outbox.ts';
import { sanitizeString } from '../../core/sanitize.ts';
import { parseZodOrRespond } from '../../core/validation.ts';
import { dispatchPendingOutbox } from '../../core/workerRunner.ts';
import {
  getDb,
  insertAppLog,
  replaceCampaigns,
  replaceCustomers,
  replacePromotions,
  setAppSetting,
} from '../../db.ts';
import type {
  BonusProgramConfig,
  Customer,
  MarketingCampaign,
  PromotionRule,
  RfmThresholds,
} from '../../../types/domain.ts';

export function registerMarketingRoutes(app: Express): void {
  // ---------------- ARC-131 & ARC-132: PROMOTIONS ENGINE ----------------

  app.get(
    '/api/admin/marketing/promotions',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const promotions = await listPromotionsWithStats(db);
        res.json({ promotions });
      } catch (err) {
        console.error('List promotions failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'PROMOTIONS_LIST_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить список акций.',
        });
      }
    },
  );

  app.post(
    '/api/admin/marketing/promotions',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(PromotionUpsertSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const outcome = await upsertPromotionRule(db, parsed.data);
        if (!outcome.ok) {
          sendApiError(req, res, {
            status: outcome.status,
            code: outcome.code,
            category: outcome.status === 409 ? 'conflict' : 'validation',
            message: outcome.message,
          });
          return;
        }

        const actor = req.principal?.name ?? 'Администратор';
        await insertAppLog(
          db,
          'INFO',
          'Marketing',
          `Создана акция «${outcome.promotion.title}» (${outcome.promotion.mechanic}${outcome.promotion.code ? `, код ${outcome.promotion.code}` : ''}) — ${actor}`,
        );
        await appendOutboxEvent(db, {
          eventType: 'marketing:updated',
          aggregateType: 'promotion',
          aggregateId: outcome.promotion.id,
          visibility: 'admin',
          payload: { promotionId: outcome.promotion.id, ts: Date.now() },
        });
        await dispatchPendingOutbox(db);

        res.status(201).json({ promotion: outcome.promotion });
      } catch (err) {
        console.error('Create promotion failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'PROMOTION_CREATE_FAILED',
          category: 'internal',
          message: 'Не удалось создать акцию.',
        });
      }
    },
  );

  app.patch(
    '/api/admin/marketing/promotions/:id',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(PromotionPatchSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const id = sanitizeString(req.params.id, 64);
        const db = await getDb();
        const outcome = await upsertPromotionRule(db, parsed.data, id);
        if (!outcome.ok) {
          sendApiError(req, res, {
            status: outcome.status,
            code: outcome.code,
            category:
              outcome.status === 404
                ? 'not_found'
                : outcome.status === 409
                  ? 'conflict'
                  : 'validation',
            message: outcome.message,
          });
          return;
        }

        const actor = req.principal?.name ?? 'Администратор';
        await insertAppLog(
          db,
          'INFO',
          'Marketing',
          `Обновлена акция «${outcome.promotion.title}» (active=${outcome.promotion.active}) — ${actor}`,
        );
        await appendOutboxEvent(db, {
          eventType: 'marketing:updated',
          aggregateType: 'promotion',
          aggregateId: outcome.promotion.id,
          visibility: 'admin',
          payload: { promotionId: outcome.promotion.id, ts: Date.now() },
        });
        await dispatchPendingOutbox(db);

        res.json({ promotion: outcome.promotion });
      } catch (err) {
        console.error('Update promotion failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'PROMOTION_UPDATE_FAILED',
          category: 'internal',
          message: 'Не удалось обновить акцию.',
        });
      }
    },
  );

  app.delete(
    '/api/admin/marketing/promotions/:id',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const id = sanitizeString(req.params.id, 64);
        const db = await getDb();
        const result = await deletePromotionRule(db, id);
        if (!result.deleted) {
          sendApiError(req, res, {
            status: 404,
            code: 'PROMOTION_NOT_FOUND',
            category: 'not_found',
            message: 'Акция не найдена.',
          });
          return;
        }

        const actor = req.principal?.name ?? 'Администратор';
        await insertAppLog(db, 'INFO', 'Marketing', `Удалена акция ${id} — ${actor}`);
        await appendOutboxEvent(db, {
          eventType: 'marketing:updated',
          aggregateType: 'promotion',
          aggregateId: id,
          visibility: 'admin',
          payload: { promotionId: id, deleted: true, ts: Date.now() },
        });
        await dispatchPendingOutbox(db);

        res.json({ ok: true, id });
      } catch (err) {
        console.error('Delete promotion failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'PROMOTION_DELETE_FAILED',
          category: 'internal',
          message: 'Не удалось удалить акцию.',
        });
      }
    },
  );

  app.post(
    '/api/admin/marketing/promotions/simulate',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const parsed = parseZodOrRespond(PromotionSimulateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const simulation = await simulatePromotionsServer(db, parsed.data);
        res.json({ simulation });
      } catch (err) {
        console.error('Promotion simulate failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'PROMOTION_SIMULATE_FAILED',
          category: 'internal',
          message: 'Не удалось выполнить симуляцию акций.',
        });
      }
    },
  );

  app.get(
    '/api/admin/marketing/promotions/redemptions',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const promotionId = sanitizeString(req.query.promotionId, 64) || undefined;
        const limitRaw = Number(req.query.limit ?? 100);
        const limit = Number.isFinite(limitRaw) ? limitRaw : 100;
        const redemptions = await listPromotionRedemptions(db, { promotionId, limit });
        res.json({ redemptions });
      } catch (err) {
        console.error('List promotion redemptions failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'PROMOTION_REDEMPTIONS_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить журнал применений акций.',
        });
      }
    },
  );

  // ---------------- Chapter 19 (ARC-091..099): TEMPLATES, COMPATIBILITY MATRIX & COMBOS ----------------

  app.get(
    '/api/admin/marketing/promotion-templates',
    requireAuth,
    requirePermission('marketing.manage'),
    async (_req, res) => {
      res.json({ templates: PROMOTION_TEMPLATES_12 });
    },
  );

  app.get(
    '/api/admin/marketing/compatibility-matrix',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const matrix = await getCompatibilityMatrixConfig(db);
        res.json({ matrix });
      } catch (err) {
        console.error('Get compatibility matrix failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'COMPATIBILITY_MATRIX_READ_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить матрицу совместимости акций.',
        });
      }
    },
  );

  app.put(
    '/api/admin/marketing/compatibility-matrix',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const parsed = parseZodOrRespond(
          PromotionCompatibilityMatrixPutSchema,
          req.body ?? {},
          req,
          res,
        );
        if (!parsed.ok) return;

        const db = await getDb();
        const matrix = await saveCompatibilityMatrixConfig(db, parsed.data);
        const actor = (req as AuthenticatedRequest).principal?.name || 'Администратор';
        await insertAppLog(
          db,
          'AUDIT',
          'Marketing',
          `${actor} обновил матрицу совместимости акций (групп: ${matrix.groups.length}, потолок: ${matrix.maxTotalDiscountPercent}%).`,
        );
        res.json({ matrix });
      } catch (err) {
        console.error('Save compatibility matrix failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'COMPATIBILITY_MATRIX_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить матрицу совместимости акций.',
        });
      }
    },
  );

  app.get(
    '/api/admin/marketing/combos',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const branchId = sanitizeString(req.query.branchId, 64) || undefined;
        const combos = await listComboSets(db, { branchId });
        res.json({ combos });
      } catch (err) {
        console.error('List combos failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'COMBOS_LIST_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить список комбо-наборов.',
        });
      }
    },
  );

  app.post(
    '/api/admin/marketing/combos',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const parsed = parseZodOrRespond(ComboSetCreateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const result = await createComboSet(db, parsed.data);
        if (!result.ok) {
          sendApiError(req, res, {
            status: result.status,
            code: result.code,
            category: result.status === 409 ? 'conflict' : 'validation',
            message: result.message,
          });
          return;
        }
        const actor = (req as AuthenticatedRequest).principal?.name || 'Администратор';
        await insertAppLog(
          db,
          'AUDIT',
          'Marketing',
          `${actor} создал комбо «${result.combo.name}» (${result.combo.pricingMode}: ${result.combo.priceValue}).`,
        );
        res.status(201).json({ combo: result.combo });
      } catch (err) {
        console.error('Create combo failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'COMBO_CREATE_FAILED',
          category: 'internal',
          message: 'Не удалось создать комбо-набор.',
        });
      }
    },
  );

  app.patch(
    '/api/admin/marketing/combos/:id',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const id = sanitizeString(req.params.id, 64);
        const parsed = parseZodOrRespond(ComboSetPatchSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const result = await updateComboSet(db, id, parsed.data);
        if (!result.ok) {
          sendApiError(req, res, {
            status: result.status,
            code: result.code,
            category: result.status === 404 ? 'not_found' : result.status === 409 ? 'conflict' : 'validation',
            message: result.message,
          });
          return;
        }
        res.json({ combo: result.combo });
      } catch (err) {
        console.error('Update combo failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'COMBO_UPDATE_FAILED',
          category: 'internal',
          message: 'Не удалось обновить комбо-набор.',
        });
      }
    },
  );

  app.delete(
    '/api/admin/marketing/combos/:id',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const id = sanitizeString(req.params.id, 64);
        const db = await getDb();
        const result = await deleteComboSet(db, id);
        if (!result.deleted) {
          sendApiError(req, res, {
            status: 404,
            code: 'COMBO_NOT_FOUND',
            category: 'not_found',
            message: 'Комбо-набор не найден.',
          });
          return;
        }
        res.json({ ok: true, id });
      } catch (err) {
        console.error('Delete combo failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'COMBO_DELETE_FAILED',
          category: 'internal',
          message: 'Не удалось удалить комбо-набор.',
        });
      }
    },
  );

  app.post(
    '/api/admin/marketing/combos/refund-preview',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const parsed = parseZodOrRespond(ComboPartialRefundPreviewSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const result = await previewComboPartialRefundServer(db, parsed.data);
        if (!result.ok) {
          sendApiError(req, res, {
            status: result.status,
            code: result.code,
            category: result.status === 404 ? 'not_found' : 'validation',
            message: result.message,
          });
          return;
        }
        res.json({ preview: result.preview, allocation: result.allocation });
      } catch (err) {
        console.error('Combo refund preview failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'COMBO_REFUND_PREVIEW_FAILED',
          category: 'internal',
          message: 'Не удалось рассчитать частичный возврат по комбо.',
        });
      }
    },
  );

  app.get('/api/public/promotions', async (req, res) => {
    try {
      const db = await getDb();
      const branchId = sanitizeString(req.query.branchId, 64) || undefined;
      const promotions = await listPublicVisiblePromotions(db, { branchId });
      res.json({ promotions });
    } catch (err) {
      console.error('Public promotions failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'PUBLIC_PROMOTIONS_FAILED',
        category: 'internal',
        message: 'Не удалось загрузить публичные акции.',
      });
    }
  });

  app.get('/api/public/combos', async (req, res) => {
    try {
      const db = await getDb();
      const branchId = sanitizeString(req.query.branchId, 64) || undefined;
      const combos = await listComboSets(db, { activeOnly: true, branchId });
      res.json({ combos });
    } catch (err) {
      console.error('Public combos failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'PUBLIC_COMBOS_FAILED',
        category: 'internal',
        message: 'Не удалось загрузить публичные комбо-наборы.',
      });
    }
  });

  // ---------------- ARC-133: HONEST SERVER-SIDE RFM ENGINE ----------------

  app.get(
    '/api/admin/marketing/rfm',
    requireAuth,
    requirePermission('crm.read'),
    async (req, res) => {
      try {
        const db = await getDb();
        const summary = await getRfmSummary(db);
        res.json(summary);
      } catch (err) {
        console.error('RFM summary failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'RFM_SUMMARY_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить сводку RFM-сегментов.',
        });
      }
    },
  );

  app.post(
    '/api/admin/marketing/rfm/recalculate',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        let overrideThresholds: RfmThresholds | undefined;
        if (req.body && Object.keys(req.body).length > 0) {
          const parsed = parseZodOrRespond(RfmThresholdsUpdateSchema, req.body, req, res);
          if (!parsed.ok) return;
          overrideThresholds = parsed.data;
        }

        const db = await getDb();
        const actor = req.principal?.name ?? 'Администратор';
        const result = await recalculateAllRfmSegments(db, overrideThresholds, actor);
        await dispatchPendingOutbox(db);

        res.json({ result });
      } catch (err) {
        console.error('RFM recalculate failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'RFM_RECALCULATE_FAILED',
          category: 'internal',
          message: 'Не удалось пересчитать RFM-сегменты.',
        });
      }
    },
  );

  // ---------------- ARC-134 & ARC-135: HONEST CAMPAIGNS & ATTRIBUTION ----------------

  app.get(
    '/api/admin/marketing/campaigns',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const campaigns = await listMarketingCampaigns(db);
        res.json({ campaigns });
      } catch (err) {
        console.error('List campaigns failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CAMPAIGNS_LIST_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить список кампаний.',
        });
      }
    },
  );

  app.post(
    '/api/admin/marketing/campaigns/preview',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const parsed = parseZodOrRespond(CampaignPreviewSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const preview = await previewCampaignAudience(db, parsed.data);
        res.json({ preview });
      } catch (err) {
        console.error('Campaign preview failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CAMPAIGN_PREVIEW_FAILED',
          category: 'internal',
          message: 'Не удалось рассчитать аудиторию кампании.',
        });
      }
    },
  );

  app.post(
    '/api/admin/marketing/campaigns',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(CampaignLaunchSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const actor = {
          id: req.principal?.userId,
          name: req.principal?.name ?? 'Администратор',
        };
        const launchRes = await launchMarketingCampaign(db, parsed.data, actor);
        if (!launchRes.ok) {
          sendApiError(req, res, {
            status: launchRes.status,
            code: launchRes.code,
            category: 'validation',
            message: launchRes.message,
          });
          return;
        }
        await dispatchPendingOutbox(db);

        res.status(201).json({
          campaign: launchRes.campaign,
          deliveriesCount: launchRes.deliveries.length,
        });
      } catch (err) {
        console.error('Campaign launch failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CAMPAIGN_LAUNCH_FAILED',
          category: 'internal',
          message: 'Не удалось запустить маркетинговую кампанию.',
        });
      }
    },
  );

  app.get(
    '/api/admin/marketing/campaigns/:id/deliveries',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const campaignId = sanitizeString(req.params.id, 64);
        const limitRaw = Number(req.query.limit ?? 200);
        const limit = Number.isFinite(limitRaw) ? limitRaw : 200;
        const db = await getDb();
        const deliveries = await listCampaignDeliveries(db, campaignId, limit);
        res.json({ deliveries });
      } catch (err) {
        console.error('List campaign deliveries failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CAMPAIGN_DELIVERIES_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить журнал доставок кампании.',
        });
      }
    },
  );

  app.post(
    '/api/admin/marketing/campaigns/reconcile-attribution',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const campaignId = sanitizeString(req.body?.campaignId, 64) || undefined;
        const db = await getDb();
        const report = await reconcileCampaignAttribution(db, campaignId);
        res.json({ report });
      } catch (err) {
        console.error('Campaign attribution reconcile failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CAMPAIGN_ATTRIBUTION_FAILED',
          category: 'internal',
          message: 'Не удалось пересчитать атрибуцию кампаний.',
        });
      }
    },
  );

  // ---------------- CHAPTER 20 (ARC-096, ARC-100..ARC-105): PROMO CODES, CHANNELS, AUTOMATIONS & PUBLIC OFFERS ----------------

  app.get(
    '/api/admin/marketing/promo-codes',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const promotionId = sanitizeString(req.query.promotionId, 64) || undefined;
        const kind = sanitizeString(req.query.kind, 32) || undefined;
        const status = sanitizeString(req.query.status, 32) || undefined;
        const q = sanitizeString(req.query.q, 80) || undefined;
        const codes = await listPromoCodes(db, {
          promotionId,
          kind: kind as NonNullable<Parameters<typeof listPromoCodes>[1]>['kind'],
          status: status as NonNullable<Parameters<typeof listPromoCodes>[1]>['status'],
          q,
        });
        res.json({ promoCodes: codes });
      } catch (err) {
        console.error('List promo codes failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'PROMO_CODES_LIST_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить реестр промокодов.',
        });
      }
    },
  );

  app.post(
    '/api/admin/marketing/promo-codes',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(PromoCodeCreateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const created = await createPromoCode(db, parsed.data);
        if (!created.ok) {
          sendApiError(req, res, {
            status: created.status,
            code: created.code,
            category: created.status === 409 ? 'conflict' : created.status === 404 ? 'not_found' : 'validation',
            message: created.message,
          });
          return;
        }
        const actor = req.principal?.name ?? 'Администратор';
        await insertAppLog(db, 'AUDIT', 'Marketing', `${actor} создал промокод ${created.promoCode.code} (${created.promoCode.kind}).`);
        res.status(201).json({ promoCode: created.promoCode });
      } catch (err) {
        console.error('Create promo code failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'PROMO_CODE_CREATE_FAILED',
          category: 'internal',
          message: 'Не удалось создать промокод.',
        });
      }
    },
  );

  app.post(
    '/api/admin/marketing/promo-codes/batch',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(PromoCodeBatchGenerateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const batch = await batchGeneratePromoCodes(db, parsed.data);
        if (!batch.ok) {
          sendApiError(req, res, {
            status: batch.status,
            code: batch.code,
            category: batch.status === 404 ? 'not_found' : 'validation',
            message: batch.message,
          });
          return;
        }
        const actor = req.principal?.name ?? 'Администратор';
        await insertAppLog(
          db,
          'AUDIT',
          'Marketing',
          `${actor} сгенерировал пакет из ${batch.codes.length} промокодов (${batch.batchId}).`,
        );
        res.status(201).json({ batchId: batch.batchId, promoCodes: batch.codes, count: batch.codes.length });
      } catch (err) {
        console.error('Batch generate promo codes failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'PROMO_CODES_BATCH_FAILED',
          category: 'internal',
          message: 'Не удалось сгенерировать пакет промокодов.',
        });
      }
    },
  );

  app.get(
    '/api/admin/marketing/promo-codes/reservations',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const promoCodeId = sanitizeString(req.query.promoCodeId, 64) || undefined;
        const limitRaw = Number(req.query.limit ?? 100);
        const reservations = await listPromoCodeReservations(db, {
          promoCodeId,
          limit: Number.isFinite(limitRaw) ? limitRaw : 100,
        });
        res.json({ reservations });
      } catch (err) {
        console.error('List promo code reservations failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'PROMO_CODE_RESERVATIONS_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить журнал резервирований промокодов.',
        });
      }
    },
  );

  app.get(
    '/api/admin/marketing/promo-codes/export',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const format = String(req.query.format ?? 'csv').toLowerCase() === 'xlsx' ? 'xlsx' : 'csv';
        const promotionId = sanitizeString(req.query.promotionId, 64) || undefined;
        const db = await getDb();
        const file = await exportPromoCodesBuffer(db, format, { promotionId });
        res.setHeader('Content-Type', file.mimeType);
        res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
        res.send(file.buffer);
      } catch (err) {
        console.error('Export promo codes failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'PROMO_CODES_EXPORT_FAILED',
          category: 'internal',
          message: 'Не удалось экспортировать промокоды.',
        });
      }
    },
  );

  app.post(
    '/api/admin/marketing/promo-codes/import',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(PromoCodeImportSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const result = await importPromoCodesFromPayload(db, parsed.data);
        const actor = req.principal?.name ?? 'Администратор';
        await insertAppLog(
          db,
          'AUDIT',
          'Marketing',
          `${actor} импортировал промокоды (${parsed.data.format}): создано ${result.createdCount}, обновлено ${result.updatedCount}, ошибок ${result.errors.length}.`,
        );
        res.json({ result });
      } catch (err) {
        console.error('Import promo codes failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'PROMO_CODES_IMPORT_FAILED',
          category: 'internal',
          message: 'Не удалось импортировать файл промокодов.',
        });
      }
    },
  );

  app.patch(
    '/api/admin/marketing/promo-codes/:id',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const id = sanitizeString(req.params.id, 64);
        const parsed = parseZodOrRespond(PromoCodePatchSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const updated = await updatePromoCode(db, id, parsed.data);
        if (!updated.ok) {
          sendApiError(req, res, {
            status: updated.status,
            code: updated.code,
            category: updated.status === 404 ? 'not_found' : 'validation',
            message: updated.message,
          });
          return;
        }
        res.json({ promoCode: updated.promoCode });
      } catch (err) {
        console.error('Update promo code failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'PROMO_CODE_UPDATE_FAILED',
          category: 'internal',
          message: 'Не удалось обновить промокод.',
        });
      }
    },
  );

  app.delete(
    '/api/admin/marketing/promo-codes/:id',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const id = sanitizeString(req.params.id, 64);
        const db = await getDb();
        const del = await deletePromoCode(db, id);
        if (!del.deleted) {
          sendApiError(req, res, {
            status: 404,
            code: 'PROMO_CODE_NOT_FOUND',
            category: 'not_found',
            message: 'Промокод не найден.',
          });
          return;
        }
        res.json({ ok: true, id });
      } catch (err) {
        console.error('Delete promo code failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'PROMO_CODE_DELETE_FAILED',
          category: 'internal',
          message: 'Не удалось удалить промокод.',
        });
      }
    },
  );

  app.get(
    '/api/admin/marketing/personal-offers/policy',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const policy = await getPersonalOfferPolicy(db);
        res.json({ policy });
      } catch (err) {
        console.error('Get personal offer policy failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'PERSONAL_OFFER_POLICY_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить политику персональных предложений.',
        });
      }
    },
  );

  app.put(
    '/api/admin/marketing/personal-offers/policy',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(PersonalOfferPolicyPutSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const policy = await savePersonalOfferPolicy(db, parsed.data);
        const actor = req.principal?.name ?? 'Администратор';
        await insertAppLog(db, 'AUDIT', 'Marketing', `${actor} обновил политику персональных предложений (1-й заказ / ДР).`);
        res.json({ policy });
      } catch (err) {
        console.error('Save personal offer policy failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'PERSONAL_OFFER_POLICY_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить политику персональных предложений.',
        });
      }
    },
  );

  app.get(
    '/api/admin/marketing/channels',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const [settings, readiness] = await Promise.all([
          getCommunicationChannelSettings(db),
          listChannelReadinessSummaries(db),
        ]);
        res.json({ settings, readiness });
      } catch (err) {
        console.error('Get communication channels failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CHANNELS_LOAD_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить настройки каналов коммуникаций.',
        });
      }
    },
  );

  app.put(
    '/api/admin/marketing/channels',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(CommunicationChannelSettingsPutSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const settings = await saveCommunicationChannelSettings(db, parsed.data, {
          id: req.principal?.userId,
          name: req.principal?.name,
        });
        const readiness = await listChannelReadinessSummaries(db);
        const actor = req.principal?.name ?? 'Администратор';
        await insertAppLog(db, 'AUDIT', 'Marketing', `${actor} обновил настройки каналов коммуникаций и лимитов частоты.`);
        res.json({ settings, readiness });
      } catch (err) {
        console.error('Save communication channels failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CHANNELS_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить настройки каналов коммуникаций.',
        });
      }
    },
  );

  app.post(
    '/api/admin/marketing/channels/generate-vapid',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const subject = sanitizeString(req.body?.subject, 200) || undefined;
        const db = await getDb();
        const settings = await generateVapidKeysIntoVault(db, subject, {
          id: req.principal?.userId,
          name: req.principal?.name,
        });
        const readiness = await listChannelReadinessSummaries(db);
        res.json({ settings, readiness });
      } catch (err) {
        console.error('Generate VAPID keys failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'VAPID_GENERATE_FAILED',
          category: 'internal',
          message: 'Не удалось сгенерировать VAPID-ключи.',
        });
      }
    },
  );

  app.get(
    '/api/admin/marketing/automations',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const automations = await listMarketingAutomations(db);
        res.json({ automations });
      } catch (err) {
        console.error('List automations failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'AUTOMATIONS_LIST_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить автоматизации.',
        });
      }
    },
  );

  app.post(
    '/api/admin/marketing/automations',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(MarketingAutomationCreateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const automation = await createMarketingAutomation(db, parsed.data);
        const actor = req.principal?.name ?? 'Администратор';
        await insertAppLog(db, 'AUDIT', 'Marketing', `${actor} создал автоматизацию «${automation.name}» (${automation.triggerEvent}).`);
        res.status(201).json({ automation });
      } catch (err) {
        console.error('Create automation failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'AUTOMATION_CREATE_FAILED',
          category: 'internal',
          message: 'Не удалось создать автоматизацию.',
        });
      }
    },
  );

  app.get(
    '/api/admin/marketing/automations/runs',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const automationId = sanitizeString(req.query.automationId, 64) || undefined;
        const limitRaw = Number(req.query.limit ?? 100);
        const runs = await listAutomationRuns(db, {
          automationId,
          limit: Number.isFinite(limitRaw) ? limitRaw : 100,
        });
        res.json({ runs });
      } catch (err) {
        console.error('List automation runs failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'AUTOMATION_RUNS_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить журнал прогонов автоматизаций.',
        });
      }
    },
  );

  app.post(
    '/api/admin/marketing/automations/run-now',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const automationId = sanitizeString(req.body?.automationId, 64) || undefined;
        const db = await getDb();
        const summary = await executeAutomationsSweep(db, {
          automationId,
          ignoreQuietHours: Boolean(req.body?.ignoreQuietHours),
        });
        res.json({ summary });
      } catch (err) {
        console.error('Run automations sweep failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'AUTOMATION_RUN_FAILED',
          category: 'internal',
          message: 'Не удалось выполнить прогон автоматизаций.',
        });
      }
    },
  );

  app.patch(
    '/api/admin/marketing/automations/:id',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const id = sanitizeString(req.params.id, 64);
        const parsed = parseZodOrRespond(MarketingAutomationPatchSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const automation = await updateMarketingAutomation(db, id, parsed.data);
        if (!automation) {
          sendApiError(req, res, {
            status: 404,
            code: 'AUTOMATION_NOT_FOUND',
            category: 'not_found',
            message: 'Автоматизация не найдена.',
          });
          return;
        }
        res.json({ automation });
      } catch (err) {
        console.error('Update automation failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'AUTOMATION_UPDATE_FAILED',
          category: 'internal',
          message: 'Не удалось обновить автоматизацию.',
        });
      }
    },
  );

  app.delete(
    '/api/admin/marketing/automations/:id',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const id = sanitizeString(req.params.id, 64);
        const db = await getDb();
        const del = await deleteMarketingAutomation(db, id);
        if (!del.deleted) {
          sendApiError(req, res, {
            status: 404,
            code: 'AUTOMATION_NOT_FOUND',
            category: 'not_found',
            message: 'Автоматизация не найдена.',
          });
          return;
        }
        res.json({ ok: true, id });
      } catch (err) {
        console.error('Delete automation failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'AUTOMATION_DELETE_FAILED',
          category: 'internal',
          message: 'Не удалось удалить автоматизацию.',
        });
      }
    },
  );

  app.post(
    '/api/admin/marketing/automations/:id/dry-run',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const id = sanitizeString(req.params.id, 64);
        const db = await getDb();
        const preview = await dryRunMarketingAutomation(db, id);
        if (!preview) {
          sendApiError(req, res, {
            status: 404,
            code: 'AUTOMATION_NOT_FOUND',
            category: 'not_found',
            message: 'Автоматизация не найдена.',
          });
          return;
        }
        res.json({ preview });
      } catch (err) {
        console.error('Dry run automation failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'AUTOMATION_DRY_RUN_FAILED',
          category: 'internal',
          message: 'Не удалось выполнить тестовый прогон автоматизации.',
        });
      }
    },
  );

  // ---------------- PUBLIC STOREFRONT PERSONAL OFFERS, WEB PUSH & CONSENT (ARC-102, ARC-104) ----------------

  app.get('/api/public/offers', async (req, res) => {
    try {
      const db = await getDb();
      const authHeader = String(req.headers.authorization ?? '');
      const guest = authHeader.startsWith('Bearer ')
        ? await verifyManagedGuestSession(db, authHeader.slice('Bearer '.length).trim())
        : null;
      const branchId = sanitizeString(req.query.branchId, 64) || undefined;
      const guestSessionKey = sanitizeString(req.query.guestKey, 120) || undefined;
      const cartSubtotalRaw = Number(req.query.cartSubtotal ?? 0);
      const data = await getStorefrontPersonalOffers(db, {
        customerId: guest?.customerId ?? null,
        phoneDigits: guest?.phoneDigits,
        guestSessionKey,
        branchId,
        cartSubtotal: Number.isFinite(cartSubtotalRaw) ? cartSubtotalRaw : 0,
      });
      res.json(data);
    } catch (err) {
      console.error('Public offers failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'PUBLIC_OFFERS_FAILED',
        category: 'internal',
        message: 'Не удалось загрузить персональные предложения.',
      });
    }
  });

  app.post('/api/public/offers/dismiss', async (req, res) => {
    try {
      const parsed = parseZodOrRespond(StorefrontOfferDismissSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;
      const db = await getDb();
      const authHeader = String(req.headers.authorization ?? '');
      const guest = authHeader.startsWith('Bearer ')
        ? await verifyManagedGuestSession(db, authHeader.slice('Bearer '.length).trim())
        : null;
      const identityKey = guest?.customerId
        ? `cid:${guest.customerId}`
        : parsed.data.guestKey
          ? `guest:${parsed.data.guestKey}`
          : 'anonymous';
      const out = await dismissStorefrontOffer(db, identityKey, parsed.data.offerKey);
      res.json(out);
    } catch (err) {
      console.error('Dismiss offer failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'OFFER_DISMISS_FAILED',
        category: 'internal',
        message: 'Не удалось скрыть предложение.',
      });
    }
  });

  app.get('/api/public/push/vapid-key', async (_req, res) => {
    try {
      const db = await getDb();
      const cfg = await getCommunicationChannelSettings(db);
      res.json({
        enabled: Boolean(cfg.webPushEnabled && cfg.vapidPublicKey && cfg.vapidPrivateKeyConfigured),
        publicKey: cfg.webPushEnabled ? cfg.vapidPublicKey : '',
      });
    } catch (err) {
      console.error('Get VAPID public key failed:', err);
      res.status(500).json({ enabled: false, publicKey: '' });
    }
  });

  app.post('/api/public/push/subscribe', async (req, res) => {
    try {
      const parsed = parseZodOrRespond(WebPushSubscribeSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;
      const db = await getDb();
      const authHeader = String(req.headers.authorization ?? '');
      const guest = authHeader.startsWith('Bearer ')
        ? await verifyManagedGuestSession(db, authHeader.slice('Bearer '.length).trim())
        : null;
      const sub = await saveWebPushSubscription(db, {
        customerId: guest?.customerId ?? null,
        phoneDigits: guest?.phoneDigits ?? parsed.data.phone ?? '',
        endpoint: parsed.data.endpoint,
        p256dh: parsed.data.keys.p256dh,
        authKey: parsed.data.keys.auth,
        userAgent: String(req.headers['user-agent'] ?? ''),
      });
      res.status(201).json({ subscription: sub });
    } catch (err) {
      console.error('Save Web Push subscription failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'WEB_PUSH_SUBSCRIBE_FAILED',
        category: 'internal',
        message: 'Не удалось сохранить подписку Web Push.',
      });
    }
  });

  app.patch('/api/public/guest/marketing-consent', async (req, res) => {
    try {
      const authHeader = String(req.headers.authorization ?? '');
      const db = await getDb();
      const guest = authHeader.startsWith('Bearer ')
        ? await verifyManagedGuestSession(db, authHeader.slice('Bearer '.length).trim())
        : null;
      if (!guest?.customerId) {
        sendApiError(req, res, {
          status: 401,
          code: 'GUEST_AUTH_REQUIRED',
          category: 'auth',
          message: 'Требуется авторизация гостя для управления согласиями на рассылки.',
        });
        return;
      }
      const parsed = parseZodOrRespond(GuestMarketingConsentPatchSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;
      const out = await updateCustomerMarketingConsent(db, guest.customerId, parsed.data);
      res.json(out);
    } catch (err) {
      console.error('Update guest marketing consent failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'GUEST_CONSENT_UPDATE_FAILED',
        category: 'internal',
        message: 'Не удалось обновить настройки уведомлений.',
      });
    }
  });

  app.patch('/api/public/guest/birthday', async (req, res) => {
    try {
      const authHeader = String(req.headers.authorization ?? '');
      const db = await getDb();
      const guest = authHeader.startsWith('Bearer ')
        ? await verifyManagedGuestSession(db, authHeader.slice('Bearer '.length).trim())
        : null;
      if (!guest?.customerId) {
        sendApiError(req, res, {
          status: 401,
          code: 'GUEST_AUTH_REQUIRED',
          category: 'auth',
          message: 'Требуется авторизация гостя.',
        });
        return;
      }
      const parsed = parseZodOrRespond(GuestBirthDatePatchSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;
      const out = await updateCustomerBirthDateWithAntiReuse(db, guest.customerId, parsed.data.birthday);
      if (!out.ok) {
        sendApiError(req, res, {
          status: out.status,
          code: out.code,
          category: out.status === 409 ? 'conflict' : 'validation',
          message: out.message,
        });
        return;
      }
      res.json(out);
    } catch (err) {
      console.error('Update guest birthday failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'GUEST_BIRTHDAY_UPDATE_FAILED',
        category: 'internal',
        message: 'Не удалось обновить дату рождения.',
      });
    }
  });

  // ---------------- LEGACY BULK COMPATIBILITY ----------------

  app.put(
    '/api/admin/marketing',
    requireAuth,
    requirePermission('marketing.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        if (Array.isArray(req.body?.promotions)) {
          await replacePromotions(db, req.body.promotions as PromotionRule[]);
        }
        if (Array.isArray(req.body?.campaigns)) {
          await replaceCampaigns(db, req.body.campaigns as MarketingCampaign[]);
        }
        if (Array.isArray(req.body?.customers)) {
          await replaceCustomers(db, req.body.customers as Customer[]);
        }
        if (req.body?.bonusProgram) {
          await setAppSetting<BonusProgramConfig>(
            db,
            'bonus_program',
            req.body.bonusProgram as BonusProgramConfig,
          );
        }
        if (req.body?.rfmThresholds) {
          await setAppSetting<RfmThresholds>(
            db,
            'rfm_thresholds',
            req.body.rfmThresholds as RfmThresholds,
          );
        }
        res.json({ ok: true });
      } catch (err) {
        console.error('Marketing save failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'MARKETING_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить настройки маркетинга.',
        });
      }
    },
  );
}
