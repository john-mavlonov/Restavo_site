import crypto from 'node:crypto';
import type { Express } from 'express';
import {
  extractClientMeta,
  requireAuth,
  requirePermission,
  type AuthenticatedRequest,
} from '../../auth.ts';
import { sendApiError } from '../../core/apiErrors.ts';
import {
  OutgoingWebhookCreateSchema,
  OutgoingWebhookPatchSchema,
  PosSkuMappingUpsertSchema,
  PosSyncConfigPutSchema,
} from '../../core/contracts.ts';
import {
  assertSafeOutboundUrl,
  checkAndRecordWebhookReplay,
  recordSecurityAnomaly,
} from '../../core/defenseInDepth.ts';
import {
  createOutgoingWebhook,
  deleteOutgoingWebhook,
  deletePosSkuMapping,
  getPosSyncOverview,
  listOutgoingWebhooks,
  listWebhookDeliveries,
  pushOrderToPos,
  replayWebhookDelivery,
  savePosSyncConfig,
  sendTestWebhookDelivery,
  updateOutgoingWebhook,
  upsertPosSkuMapping,
} from '../../core/integrationsEngine.ts';
import { syncDispatchOnOrderStatusChange } from '../../core/logisticsEngine.ts';
import { canAccessBranch, projectOrderForAccess } from '../../core/rbac.ts';
import { getIntegrationsRuntimeStatus, sanitizeString } from '../../core/sanitize.ts';
import { parseZodOrRespond } from '../../core/validation.ts';
import { dispatchPendingOutbox } from '../../core/workerRunner.ts';
import {
  creditOrderCashbackOnDelivered,
  getDb,
  getOrderById,
  insertAppLog,
  listBranches,
  listCategories,
  listOrders,
  listProducts,
  listTelegramNotifications,
  updateOrderStatus,
} from '../../db.ts';
import {
  INTEGRATION_PROVIDER_IDS,
  listIntegrationViews,
  saveIntegrationConfig,
  testIntegrationConnection,
} from '../../integrations.ts';
import { getSafeAppUrl } from '../../payments.ts';
import { sseHub } from '../../sseHub.ts';
import {
  answerTelegramCallbackQuery,
  parseTelegramCallbackData,
  registerTelegramWebhook,
  sendBranchTestTelegram,
  syncOrderTelegramMessage,
  verifyTelegramMiniAppInitData,
  verifyTelegramWebhookSecret,
} from '../../telegram.ts';
import type { IntegrationProviderId } from '../../../types/domain.ts';

export function registerIntegrationsRoutes(app: Express): void {
  app.post('/api/webhooks/telegram', async (req, res) => {
    try {
      const secretHeader = req.header('x-telegram-bot-api-secret-token');
      if (!verifyTelegramWebhookSecret(secretHeader)) {
        res.status(403).json({ error: 'Недействительный секрет Telegram Webhook.' });
        return;
      }

      const callbackQuery = req.body?.callback_query;
      if (!callbackQuery || typeof callbackQuery.data !== 'string') {
        res.json({ ok: true });
        return;
      }

      const parsed = parseTelegramCallbackData(callbackQuery.data);
      if (!parsed) {
        await answerTelegramCallbackQuery(String(callbackQuery.id ?? ''), 'Неизвестное действие');
        res.json({ ok: true });
        return;
      }

      const db = await getDb();
      const replayEventKey =
        req.body?.update_id !== undefined
          ? `upd:${String(req.body.update_id)}`
          : callbackQuery.id
            ? `cb:${String(callbackQuery.id)}`
            : null;
      if (replayEventKey) {
        const meta = extractClientMeta(req);
        const replayCheck = await checkAndRecordWebhookReplay(db, {
          provider: 'telegram',
          eventKey: replayEventKey,
          ipAddress: meta.ipAddress,
          path: req.originalUrl || req.path,
        });
        if (!replayCheck.ok) {
          res.status(409).json({ code: replayCheck.code, error: replayCheck.reason });
          return;
        }
      }

      const order = await getOrderById(db, parsed.orderId);
      if (!order) {
        await answerTelegramCallbackQuery(String(callbackQuery.id ?? ''), 'Заказ не найден');
        res.json({ ok: true });
        return;
      }

      const branch = (await listBranches(db)).find((b) => b.id === order.branchId);
      const incomingChatId = String(callbackQuery.message?.chat?.id ?? '').trim();
      if (!branch || !branch.telegramChatId || incomingChatId !== branch.telegramChatId.trim()) {
        await answerTelegramCallbackQuery(String(callbackQuery.id ?? ''), 'Нет доступа к этому филиалу');
        res.status(403).json({ error: 'Чат не привязан к филиалу заказа.' });
        return;
      }

      const tgActor = callbackQuery.from?.username
        ? `Telegram · @${String(callbackQuery.from.username)}`
        : `Telegram · ${sanitizeString(callbackQuery.from?.first_name, 40) || 'Сотрудник'}`;

      const updated = await updateOrderStatus(
        db,
        order.id,
        parsed.nextStatus,
        tgActor,
        'Статус обновлён по кнопке в Telegram',
      );
      if (updated) {
        if (
          parsed.nextStatus === 'OUT_FOR_DELIVERY' ||
          parsed.nextStatus === 'DELIVERED' ||
          parsed.nextStatus === 'CANCELLED'
        ) {
          await syncDispatchOnOrderStatusChange(db, updated, parsed.nextStatus);
          await dispatchPendingOutbox(db);
        }
        if (parsed.nextStatus === 'DELIVERED') {
          const accrual = await creditOrderCashbackOnDelivered(db, updated.id, tgActor);
          if (accrual.credited > 0) {
            await insertAppLog(
              db,
              'INFO',
              'Loyalty',
              `Кэшбэк +${accrual.credited} Б (${accrual.cashbackPercent}%) за ${updated.orderNumber}`,
            );
            sseHub.broadcastEvent('customers:updated', { customerId: accrual.customer?.id, ts: Date.now() });
          }
        }
        const freshOrder = (await getOrderById(db, updated.id)) ?? updated;
        await syncOrderTelegramMessage(db, freshOrder, branch);
        await answerTelegramCallbackQuery(
          String(callbackQuery.id ?? ''),
          `Заказ ${freshOrder.orderNumber}: статус обновлён`,
        );
        await insertAppLog(db, 'INFO', 'TelegramBot', `${tgActor} перевёл ${freshOrder.orderNumber} в ${parsed.nextStatus}`);
        sseHub.broadcastOrder('order:updated', freshOrder);
        sseHub.broadcastEvent('telegram:updated', { branchId: branch.id, orderId: freshOrder.id, ts: Date.now() });
      }

      res.json({ ok: true });
    } catch (err) {
      console.error('Telegram webhook error:', err);
      res.status(500).json({ error: 'Ошибка обработки Telegram Webhook.' });
    }
  });

  app.get('/api/admin/integrations/status', requireAuth, (_req, res) => {
    res.json({ status: getIntegrationsRuntimeStatus() });
  });

  app.get(
    '/api/admin/telegram/notifications',
    requireAuth,
    requirePermission('orders.read', 'integrations.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const access = req.access!;
        const notifications = access.branchScoped
          ? await listTelegramNotifications(db, access.branchIds, 30)
          : await listTelegramNotifications(db, undefined, 40);
        res.json({ notifications });
      } catch (err) {
        console.error('List telegram notifications failed:', err);
        res.status(500).json({ error: 'Не удалось загрузить журнал Telegram.' });
      }
    },
  );

  app.post(
    '/api/admin/telegram/test',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const branchId = sanitizeString(req.body?.branchId, 64);
        const branches = await listBranches(db);
        const branch = branches.find((b) => b.id === branchId) ?? branches[0];
        if (!branch) {
          res.status(404).json({ error: 'Филиал не найден.' });
          return;
        }
        const record = await sendBranchTestTelegram(db, branch, req.principal!.name);
        sseHub.broadcastEvent('telegram:updated', { branchId: branch.id, ts: Date.now() });
        res.status(201).json({ notification: record });
      } catch (err) {
        console.error('Telegram test failed:', err);
        res.status(500).json({ error: 'Не удалось отправить тестовое уведомление.' });
      }
    },
  );

  app.post(
    '/api/admin/telegram/register-webhook',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const fallbackOrigin = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
        const customUrl = typeof req.body?.webhookUrl === 'string' && req.body.webhookUrl.trim()
          ? req.body.webhookUrl.trim()
          : '';
        const appUrl = customUrl || getSafeAppUrl(fallbackOrigin);

        // ARC-159: SSRF outbound URL guard
        const meta = extractClientMeta(req);
        const ssrf = await assertSafeOutboundUrl(appUrl, {
          db,
          userId: req.principal?.userId ?? null,
          ipAddress: meta.ipAddress,
          path: req.originalUrl || req.path,
        });
        if (!ssrf.allowed) {
          res.status(400).json({ ok: false, code: 'SSRF_BLOCKED', error: ssrf.reason, message: ssrf.reason });
          return;
        }

        const result = await registerTelegramWebhook(appUrl);
        await insertAppLog(
          db,
          result.ok ? 'AUDIT' : 'WARN',
          'TelegramBot',
          `Регистрация Telegram Webhook (${result.webhookUrl}): ${result.message}`,
        );
        res.status(result.ok ? 200 : 400).json(result);
      } catch (err) {
        console.error('Telegram setWebhook failed:', err);
        res.status(500).json({ ok: false, message: 'Ошибка при обращении к Telegram API.' });
      }
    },
  );

  app.post(
    '/api/admin/telegram/simulate-callback',
    requireAuth,
    requirePermission('orders.update_status'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const p = req.principal!;
        const access = req.access!;
        const callbackData = sanitizeString(req.body?.callbackData, 128);
        const parsed = parseTelegramCallbackData(callbackData);
        if (!parsed) {
          res.status(400).json({ error: 'Некорректные данные inline-кнопки.' });
          return;
        }

        const order = await getOrderById(db, parsed.orderId);
        if (!order) {
          res.status(404).json({ error: 'Заказ не найден.' });
          return;
        }
        if (!canAccessBranch(access, order.branchId)) {
          const meta = extractClientMeta(req);
          await recordSecurityAnomaly(db, {
            category: 'branch_scope_violation',
            severity: 'high',
            ipAddress: meta.ipAddress,
            userId: p.userId,
            path: req.originalUrl || req.path,
            details: `Попытка переключения статуса чужого заказа ${order.orderNumber} (филиал ${order.branchId}).`,
          });
          res.status(403).json({ code: 'BRANCH_SCOPE_DENIED', error: 'Нет доступа к заказам другого филиала.' });
          return;
        }

      const branch = (await listBranches(db)).find((b) => b.id === order.branchId);
      const updated = await updateOrderStatus(
        db,
        order.id,
        parsed.nextStatus,
        `Telegram Inline · ${p.name}`,
        'Статус переключён через inline-кнопку Telegram',
      );
      if (!updated) {
        res.status(404).json({ error: 'Заказ не найден.' });
        return;
      }

      if (
        parsed.nextStatus === 'OUT_FOR_DELIVERY' ||
        parsed.nextStatus === 'DELIVERED' ||
        parsed.nextStatus === 'CANCELLED'
      ) {
        await syncDispatchOnOrderStatusChange(db, updated, parsed.nextStatus);
        await dispatchPendingOutbox(db);
      }

      if (parsed.nextStatus === 'DELIVERED') {
        const accrual = await creditOrderCashbackOnDelivered(db, updated.id, `Telegram Inline · ${p.name}`);
        if (accrual.credited > 0) {
          await insertAppLog(
            db,
            'INFO',
            'Loyalty',
            `Кэшбэк +${accrual.credited} Б (${accrual.cashbackPercent}%) за ${updated.orderNumber}`,
          );
          sseHub.broadcastEvent('customers:updated', { customerId: accrual.customer?.id, ts: Date.now() });
        }
      }

      const freshOrder = (await getOrderById(db, updated.id)) ?? updated;
      const updatedNotification = branch ? await syncOrderTelegramMessage(db, freshOrder, branch) : null;
      await insertAppLog(db, 'INFO', 'TelegramBot', `Inline-кнопка перевела ${freshOrder.orderNumber} в ${parsed.nextStatus}`);
      sseHub.broadcastOrder('order:updated', freshOrder);
      sseHub.broadcastEvent('telegram:updated', { branchId: freshOrder.branchId, orderId: freshOrder.id, ts: Date.now() });

      res.json({ order: projectOrderForAccess(freshOrder, access), notification: updatedNotification });
    } catch (err) {
      console.error('Telegram simulate-callback failed:', err);
      res.status(500).json({ error: 'Не удалось выполнить действие кнопки Telegram.' });
    }
  });

  app.get(
    '/api/admin/integrations',
    requireAuth,
    requirePermission('integrations.manage'),
    async (_req, res) => {
      try {
        const db = await getDb();
        res.json({ integrations: await listIntegrationViews(db) });
      } catch (err) {
        console.error('Integrations list failed:', err);
        res.status(500).json({ error: 'Не удалось загрузить список интеграций.' });
      }
    },
  );

  app.put(
    '/api/admin/integrations/:provider',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const provider = String(req.params.provider) as IntegrationProviderId;
        if (!INTEGRATION_PROVIDER_IDS.includes(provider)) {
          res.status(400).json({ error: 'Неизвестный провайдер интеграции.' });
          return;
        }
        const db = await getDb();
        const publicConfig =
          req.body?.publicConfig && typeof req.body.publicConfig === 'object'
            ? (req.body.publicConfig as Record<string, unknown>)
            : undefined;

        // ARC-159: Validate any outbound URL / webhook / endpoint fields against SSRF
        if (publicConfig) {
          const meta = extractClientMeta(req);
          for (const [key, val] of Object.entries(publicConfig)) {
            if (typeof val === 'string' && val.trim() && /(url|endpoint|webhook|host)/i.test(key) && /^https?:\/\//i.test(val.trim())) {
              const ssrf = await assertSafeOutboundUrl(val.trim(), {
                db,
                userId: req.principal?.userId ?? null,
                ipAddress: meta.ipAddress,
                path: req.originalUrl || req.path,
              });
              if (!ssrf.allowed) {
                res.status(400).json({ code: 'SSRF_BLOCKED', error: ssrf.reason });
                return;
              }
            }
          }
        }

        const updated = await saveIntegrationConfig(db, provider, {
          enabled: typeof req.body?.enabled === 'boolean' ? req.body.enabled : undefined,
          publicConfig,
          secrets:
            req.body?.secrets && typeof req.body.secrets === 'object'
              ? (req.body.secrets as Record<string, string | null | undefined>)
              : undefined,
          clearSecrets: Array.isArray(req.body?.clearSecrets)
            ? (req.body.clearSecrets as string[])
            : undefined,
        });
        await insertAppLog(
          db,
          'AUDIT',
          'Integrations',
          `Обновлена интеграция «${updated.title}» (${updated.enabled ? 'включена' : 'выключена'}, источник: ${updated.source})`,
        );
        sseHub.broadcastEvent('settings:updated', { scope: 'integrations', ts: Date.now() });
        res.json({ integration: updated });
      } catch (err) {
        console.error('Integration save failed:', err);
        res.status(500).json({ error: 'Не удалось сохранить настройки интеграции.' });
      }
    },
  );

  app.post(
    '/api/admin/integrations/:provider/test',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const provider = String(req.params.provider) as IntegrationProviderId;
        if (!INTEGRATION_PROVIDER_IDS.includes(provider)) {
          res.status(400).json({ error: 'Неизвестный провайдер интеграции.' });
          return;
        }
        const db = await getDb();
        const result = await testIntegrationConnection(db, provider);
        await insertAppLog(
          db,
          result.ok ? 'INFO' : 'WARN',
          'Integrations',
          `Тест «${provider}»: ${result.ok ? 'успешно' : 'ошибка'} — ${result.message}`,
        );
        const integrations = await listIntegrationViews(db);
        res.json({
          result,
          integration: integrations.find((i) => i.provider === provider),
        });
      } catch (err) {
        console.error('Integration test failed:', err);
        res.status(500).json({ error: 'Ошибка при проверке подключения.' });
      }
    },
  );

  // ---------------- CHAPTER 16 (ARC-151..ARC-155): OUTGOING WEBHOOKS HUB ----------------

  app.get(
    '/api/admin/integrations/webhooks',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const webhooks = await listOutgoingWebhooks(db);
        res.json({ webhooks });
      } catch (err) {
        console.error('Webhooks list failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'WEBHOOKS_LIST_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить список исходящих webhooks.',
        });
      }
    },
  );

  app.get(
    '/api/admin/integrations/webhooks/deliveries',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const webhookId =
          typeof req.query.webhookId === 'string' && req.query.webhookId.trim()
            ? req.query.webhookId.trim()
            : undefined;
        const statusRaw = typeof req.query.status === 'string' ? req.query.status.trim() : '';
        const status = (
          ['pending', 'delivered', 'failed', 'dead'].includes(statusRaw) ? statusRaw : ''
        ) as '' | 'pending' | 'delivered' | 'failed' | 'dead';
        const limitRaw = Number(req.query.limit ?? 60);
        const limit = Number.isFinite(limitRaw) ? limitRaw : 60;
        const deliveries = await listWebhookDeliveries(db, { webhookId, status, limit });
        res.json({ deliveries });
      } catch (err) {
        console.error('Webhook deliveries list failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'WEBHOOK_DELIVERIES_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить журнал доставок webhooks.',
        });
      }
    },
  );

  app.post(
    '/api/admin/integrations/webhooks',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(OutgoingWebhookCreateSchema, req.body, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const meta = extractClientMeta(req);
        const actor = req.principal?.name ?? 'Администратор';
        const result = await createOutgoingWebhook(db, parsed.data, actor, {
          userId: req.principal?.userId ?? null,
          ipAddress: meta.ipAddress,
          path: req.originalUrl || req.path,
        });
        if (!result.ok) {
          sendApiError(req, res, {
            status: result.status,
            code: result.code,
            category: 'validation',
            message: result.error,
          });
          return;
        }
        res.status(201).json({ webhook: result.webhook, signingSecret: result.signingSecret });
      } catch (err) {
        console.error('Webhook create failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'WEBHOOK_CREATE_FAILED',
          category: 'internal',
          message: 'Не удалось создать исходящий webhook.',
        });
      }
    },
  );

  app.patch(
    '/api/admin/integrations/webhooks/:id',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(OutgoingWebhookPatchSchema, req.body, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const meta = extractClientMeta(req);
        const actor = req.principal?.name ?? 'Администратор';
        const result = await updateOutgoingWebhook(db, id, parsed.data, actor, {
          userId: req.principal?.userId ?? null,
          ipAddress: meta.ipAddress,
          path: req.originalUrl || req.path,
        });
        if (!result.ok) {
          sendApiError(req, res, {
            status: result.status,
            code: result.code,
            category: result.status === 404 ? 'not_found' : 'validation',
            message: result.error,
          });
          return;
        }
        res.json({
          webhook: result.webhook,
          ...(result.rotatedSecret ? { rotatedSecret: result.rotatedSecret } : {}),
        });
      } catch (err) {
        console.error('Webhook update failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'WEBHOOK_UPDATE_FAILED',
          category: 'internal',
          message: 'Не удалось обновить webhook.',
        });
      }
    },
  );

  app.delete(
    '/api/admin/integrations/webhooks/:id',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const actor = req.principal?.name ?? 'Администратор';
        const deleted = await deleteOutgoingWebhook(db, id, actor);
        if (!deleted) {
          sendApiError(req, res, {
            status: 404,
            code: 'WEBHOOK_NOT_FOUND',
            category: 'not_found',
            message: 'Webhook не найден.',
          });
          return;
        }
        res.json({ ok: true, id });
      } catch (err) {
        console.error('Webhook delete failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'WEBHOOK_DELETE_FAILED',
          category: 'internal',
          message: 'Не удалось удалить webhook.',
        });
      }
    },
  );

  app.post(
    '/api/admin/integrations/webhooks/:id/test',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const actor = req.principal?.name ?? 'Администратор';
        const delivery = await sendTestWebhookDelivery(db, id, actor);
        if (!delivery) {
          sendApiError(req, res, {
            status: 404,
            code: 'WEBHOOK_NOT_FOUND',
            category: 'not_found',
            message: 'Webhook не найден.',
          });
          return;
        }
        res.json({ delivery });
      } catch (err) {
        console.error('Webhook test failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'WEBHOOK_TEST_FAILED',
          category: 'internal',
          message: 'Не удалось отправить тестовый webhook.',
        });
      }
    },
  );

  app.post(
    '/api/admin/integrations/webhooks/deliveries/:id/replay',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const actor = req.principal?.name ?? 'Администратор';
        const delivery = await replayWebhookDelivery(db, id, actor);
        if (!delivery) {
          sendApiError(req, res, {
            status: 404,
            code: 'DELIVERY_NOT_FOUND',
            category: 'not_found',
            message: 'Запись доставки webhook не найдена.',
          });
          return;
        }
        res.json({ delivery });
      } catch (err) {
        console.error('Webhook replay failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'WEBHOOK_REPLAY_FAILED',
          category: 'internal',
          message: 'Не удалось повторно отправить webhook.',
        });
      }
    },
  );

  // ---------------- CHAPTER 16 (ARC-153): POS SYNC ENGINE (iiko / Frontpad) ----------------

  app.get(
    '/api/admin/integrations/pos',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const overview = await getPosSyncOverview(db);
        res.json(overview);
      } catch (err) {
        console.error('POS sync overview failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'POS_OVERVIEW_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить состояние POS-синхронизации.',
        });
      }
    },
  );

  app.put(
    '/api/admin/integrations/pos/config',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(PosSyncConfigPutSchema, req.body, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const meta = extractClientMeta(req);
        const actor = req.principal?.name ?? 'Администратор';
        const result = await savePosSyncConfig(db, parsed.data, actor, {
          userId: req.principal?.userId ?? null,
          ipAddress: meta.ipAddress,
          path: req.originalUrl || req.path,
        });
        if (!result.ok) {
          sendApiError(req, res, {
            status: result.status,
            code: result.code,
            category: 'validation',
            message: result.error,
          });
          return;
        }
        res.json({ config: result.config });
      } catch (err) {
        console.error('POS config save failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'POS_CONFIG_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить настройки POS-синхронизации.',
        });
      }
    },
  );

  app.put(
    '/api/admin/integrations/pos/mappings',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(PosSkuMappingUpsertSchema, req.body, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const actor = req.principal?.name ?? 'Администратор';
        const mapping = await upsertPosSkuMapping(db, parsed.data, actor);
        if (!mapping) {
          sendApiError(req, res, {
            status: 404,
            code: 'PRODUCT_NOT_FOUND',
            category: 'not_found',
            message: 'Товар каталога не найден.',
          });
          return;
        }
        res.json({ mapping });
      } catch (err) {
        console.error('POS SKU mapping save failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'POS_MAPPING_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить сопоставление SKU.',
        });
      }
    },
  );

  app.delete(
    '/api/admin/integrations/pos/mappings/:id',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const deleted = await deletePosSkuMapping(db, id);
        if (!deleted) {
          sendApiError(req, res, {
            status: 404,
            code: 'POS_MAPPING_NOT_FOUND',
            category: 'not_found',
            message: 'Сопоставление SKU не найдено.',
          });
          return;
        }
        res.json({ ok: true, id });
      } catch (err) {
        console.error('POS SKU mapping delete failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'POS_MAPPING_DELETE_FAILED',
          category: 'internal',
          message: 'Не удалось удалить сопоставление SKU.',
        });
      }
    },
  );

  app.post(
    '/api/admin/integrations/pos/orders/:orderId/push',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const orderId = sanitizeString(req.params.orderId, 64);
        const meta = extractClientMeta(req);
        const actor = req.principal?.name ?? 'Администратор';
        const result = await pushOrderToPos(db, orderId, actor, {
          userId: req.principal?.userId ?? null,
          ipAddress: meta.ipAddress,
          path: req.originalUrl || req.path,
        });
        if (!result.ok) {
          sendApiError(req, res, {
            status: result.status,
            code: result.code,
            category: result.status === 404 ? 'not_found' : result.status === 502 ? 'business' : 'validation',
            message: result.error,
            context: result.record ? { record: result.record } : undefined,
          });
          return;
        }
        res.json({ record: result.record });
      } catch (err) {
        console.error('POS order push failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'POS_PUSH_ERROR',
          category: 'internal',
          message: 'Не удалось отправить заказ в POS.',
        });
      }
    },
  );

  // ---------------- CHAPTER 30 (ARC-154): SCOPED EXTERNAL PULL API & API KEYS ----------------
  app.get('/api/admin/integrations/api-keys', requireAuth, requirePermission('integrations.manage'), async (_req, res) => {
    try {
      const db = await getDb();
      const { rows } = await db.query<{
        id: string;
        name: string;
        key_prefix: string;
        scopes_json: string[];
        enabled: boolean;
        last_used_at: string | null;
        created_by: string;
        created_at: string;
      }>('SELECT id, name, key_prefix, scopes_json, enabled, last_used_at, created_by, created_at FROM external_api_keys ORDER BY created_at DESC');
      res.json({
        keys: rows.map((r) => ({
          id: r.id,
          name: r.name,
          keyPrefix: r.key_prefix,
          scopes: Array.isArray(r.scopes_json) ? r.scopes_json : [],
          enabled: Boolean(r.enabled),
          lastUsedAt: r.last_used_at,
          createdBy: r.created_by,
          createdAt: r.created_at,
        })),
      });
    } catch (err) {
      console.error('List external API keys failed:', err);
      res.status(500).json({ error: 'Не удалось загрузить API-ключи.' });
    }
  });

  app.post('/api/admin/integrations/api-keys', requireAuth, requirePermission('integrations.manage'), async (req: AuthenticatedRequest, res) => {
    try {
      const db = await getDb();
      const name = String(req.body?.name ?? '').trim().slice(0, 80);
      if (!name) {
        res.status(400).json({ error: 'Укажите название API-ключа.' });
        return;
      }
      const allowedScopes = new Set(['catalog:read', 'orders:read', 'branches:read']);
      const rawScopes = Array.isArray(req.body?.scopes) ? req.body.scopes.map(String) : ['catalog:read', 'orders:read'];
      const scopes = rawScopes.filter((s: string) => allowedScopes.has(s));
      if (scopes.length === 0) {
        res.status(400).json({ error: 'Укажите хотя бы один допустимый scope (catalog:read, orders:read, branches:read).' });
        return;
      }

      const rawKey = `rst_live_${crypto.randomBytes(24).toString('hex')}`;
      const keyPrefix = rawKey.slice(0, 14);
      const keyHash = crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
      const id = `apikey-${crypto.randomUUID().slice(0, 8)}`;
      const nowIso = new Date().toISOString();
      const actor = req.principal?.name ?? 'Администратор';

      await db.query(
        `INSERT INTO external_api_keys (id, name, key_prefix, key_hash_sha256, scopes_json, enabled, created_by, created_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, TRUE, $6, $7)`,
        [id, name, keyPrefix, keyHash, JSON.stringify(scopes), actor, nowIso],
      );

      res.status(201).json({ id, name, keyPrefix, rawKey, scopes, createdAt: nowIso });
    } catch (err) {
      console.error('Create external API key failed:', err);
      res.status(500).json({ error: 'Не удалось создать API-ключ.' });
    }
  });

  app.delete('/api/admin/integrations/api-keys/:id', requireAuth, requirePermission('integrations.manage'), async (req, res) => {
    try {
      const db = await getDb();
      const id = String(req.params.id ?? '').trim();
      const deleted = await db.query<{ id: string }>('DELETE FROM external_api_keys WHERE id = $1 RETURNING id', [id]);
      if (deleted.rows.length === 0) {
        res.status(404).json({ error: 'API-ключ не найден.' });
        return;
      }
      res.json({ ok: true, id });
    } catch (err) {
      console.error('Delete external API key failed:', err);
      res.status(500).json({ error: 'Не удалось удалить API-ключ.' });
    }
  });

  async function verifyExternalApiKey(
    rawKeyHeader: string | undefined,
    requiredScope: string,
  ): Promise<{ ok: true; keyId: string } | { ok: false; status: number; error: string }> {
    const rawKey = String(rawKeyHeader ?? '').trim();
    if (!rawKey) return { ok: false, status: 401, error: 'Требуется заголовок X-Api-Key.' };
    const db = await getDb();
    const hash = crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
    const rec = await db.queryOne<{ id: string; scopes_json: string[]; enabled: boolean }>(
      'SELECT id, scopes_json, enabled FROM external_api_keys WHERE key_hash_sha256 = $1',
      [hash],
    );
    if (!rec || !rec.enabled) return { ok: false, status: 401, error: 'Недействительный или отключённый API-ключ.' };
    const scopes = Array.isArray(rec.scopes_json) ? rec.scopes_json : [];
    if (!scopes.includes(requiredScope)) {
      return { ok: false, status: 403, error: `Ключ не имеет права ${requiredScope}.` };
    }
    await db.query('UPDATE external_api_keys SET last_used_at = $1 WHERE id = $2', [new Date().toISOString(), rec.id]);
    return { ok: true, keyId: rec.id };
  }

  app.get('/api/external/v1/catalog', async (req, res) => {
    try {
      const auth = await verifyExternalApiKey(req.header('x-api-key'), 'catalog:read');
      if (!auth.ok) {
        res.status(auth.status).json({ error: auth.error });
        return;
      }
      const db = await getDb();
      const [categories, products] = await Promise.all([listCategories(db), listProducts(db)]);
      res.json({
        categories: categories.filter((c) => c.visible),
        products: products.filter((p) => (p.lifecycleStatus ?? 'published') === 'published'),
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      console.error('External catalog pull failed:', err);
      res.status(500).json({ error: 'Ошибка выгрузки каталога.' });
    }
  });

  app.get('/api/external/v1/orders', async (req, res) => {
    try {
      const auth = await verifyExternalApiKey(req.header('x-api-key'), 'orders:read');
      if (!auth.ok) {
        res.status(auth.status).json({ error: auth.error });
        return;
      }
      const db = await getDb();
      const allOrders = await listOrders(db);
      const productionOrders = allOrders.filter((o) => !o.isTest).slice(0, 100);
      res.json({ orders: productionOrders, total: productionOrders.length, generatedAt: new Date().toISOString() });
    } catch (err) {
      console.error('External orders pull failed:', err);
      res.status(500).json({ error: 'Ошибка выгрузки заказов.' });
    }
  });

  // ---------------- CHAPTER 31 (ARC-151): TELEGRAM MINI APP initData AUTH ----------------
  app.post('/api/public/tma/auth', async (req, res) => {
    try {
      const initData = String(req.body?.initData ?? '');
      const botToken = process.env.TELEGRAM_BOT_TOKEN ?? '';
      const verified = verifyTelegramMiniAppInitData(initData, botToken);
      if (!verified.ok) {
        res.status(401).json({ error: verified.error, code: 'TMA_INITDATA_INVALID' });
        return;
      }
      res.json({
        ok: true,
        telegramUser: verified.user,
        authDate: verified.authDate,
      });
    } catch (err) {
      console.error('TMA auth failed:', err);
      res.status(500).json({ error: 'Ошибка авторизации Telegram Mini App.' });
    }
  });
}
