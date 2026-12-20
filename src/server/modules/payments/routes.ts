import type { Express } from 'express';
import {
  extractClientMeta,
  requireAuth,
  requirePermission,
  type AuthenticatedRequest,
} from '../../auth.ts';
import { sendApiError } from '../../core/apiErrors.ts';
import {
  PaymentAccountUpsertSchema,
  PaymentMethodsConfigPutSchema,
} from '../../core/contracts.ts';
import { checkAndRecordWebhookReplay } from '../../core/defenseInDepth.ts';
import {
  DEFAULT_PAYMENT_METHODS_CONFIG,
  deletePaymentAccount,
  listPaymentAccounts,
  listPaymentWebhookLogs,
  listRefundOperations,
  normalizePaymentMethodsConfig,
  recordPaymentWebhookLog,
  upsertPaymentAccount,
} from '../../core/paymentGateway.ts';
import { canAccessBranch } from '../../core/rbac.ts';
import { constantTimeEquals, sanitizeString } from '../../core/sanitize.ts';
import {
  getAppSetting,
  getDb,
  getOrderById,
  getPaymentByExternalId,
  getPaymentById,
  insertAppLog,
  listBranches,
  listPayments,
  refundOrderBonusOnCancel,
  setAppSetting,
  updateOrderPaymentStatus,
  updateOrderStatus,
} from '../../db.ts';
import {
  isProviderConfiguredForBranch,
  reconcilePaymentWithProvider,
  resolveEffectiveGatewayCredentials,
  testPaymentAccountConnection,
  verifyTbankWebhookToken,
  verifyYookassaPaymentWithApi,
} from '../../payments.ts';
import { sseHub } from '../../sseHub.ts';
import { sendOrderToBranchTelegram } from '../../telegram.ts';
import type { PaymentMethodsConfig } from '../../../types/domain.ts';

export function registerPaymentsRoutes(app: Express): void {
  // ---------------- PUBLIC: PAYMENT METHODS CONFIG ----------------

  app.get('/api/public/payments/methods', async (_req, res) => {
    try {
      const db = await getDb();
      const raw = await getAppSetting<PaymentMethodsConfig>(
        db,
        'payment_methods_config',
        DEFAULT_PAYMENT_METHODS_CONFIG,
      );
      res.json({ config: normalizePaymentMethodsConfig(raw) });
    } catch {
      res.json({ config: DEFAULT_PAYMENT_METHODS_CONFIG });
    }
  });

  // ---------------- PUBLIC: INTERACTIVE SANDBOX CONFIRM ----------------

  app.post('/api/public/payments/:paymentId/sandbox-confirm', async (req, res) => {
    try {
      const db = await getDb();
      const paymentId = sanitizeString(req.params.paymentId, 64);
      const sandboxToken = sanitizeString(req.body?.sandboxToken, 128);
      const action = req.body?.action === 'fail' ? 'fail' : 'succeed';

      const payment = await getPaymentById(db, paymentId);
      if (!payment || payment.mode !== 'sandbox') {
        res.status(404).json({ error: 'Тестовая платёжная сессия не найдена.' });
        return;
      }
      const order = await getOrderById(db, payment.orderId);
      if (!order) {
        res.status(404).json({ error: 'Связанный заказ не найден.' });
        return;
      }
      if (await isProviderConfiguredForBranch(db, payment.provider, order.branchId)) {
        res.status(403).json({ error: 'Тест-шлюз отключён: для этого провайдера настроены боевые ключи.' });
        return;
      }
      if (!payment.sandboxToken || !sandboxToken || !constantTimeEquals(sandboxToken, payment.sandboxToken)) {
        res.status(403).json({ error: 'Недействительный одноразовый токен тест-шлюза.' });
        return;
      }
      if (payment.status !== 'pending') {
        res.status(409).json({ error: 'Платёжная сессия уже обработана.' });
        return;
      }

      const branches = await listBranches(db);
      const branch = branches.find((b) => b.id === order.branchId);
      const providerLabel = payment.provider === 'tbank_sbp' ? 'Т-Банк СБП (тест)' : 'ЮKassa (тест)';

      if (action === 'succeed') {
        const updated = await updateOrderPaymentStatus(
          db,
          order.id,
          'paid',
          providerLabel,
          `Оплата подтверждена через тест-шлюз (${payment.amount} ₽)`,
          {
            paymentId: payment.id,
            paymentRecordStatus: 'paid',
            providerStatus: 'sandbox_succeeded',
            clearSandboxToken: true,
          },
        );
        if (updated) {
          if (branch && !updated.isTest) {
            await sendOrderToBranchTelegram(db, updated, branch);
            sseHub.broadcastEvent('telegram:updated', { branchId: branch.id, orderId: updated.id, ts: Date.now() });
          }
          sseHub.broadcastOrder('order:updated', updated);
          await insertAppLog(db, 'INFO', 'PaymentsSandbox', `Подтверждена тестовая оплата ${updated.orderNumber} (${payment.amount} ₽)`);
          res.json({ ok: true, paymentStatus: updated.paymentStatus, orderStatus: updated.status });
          return;
        }
      } else {
        await updateOrderPaymentStatus(
          db,
          order.id,
          'pending',
          providerLabel,
          'Оплата отменена в тест-шлюзе гостем',
          {
            paymentId: payment.id,
            paymentRecordStatus: 'failed',
            providerStatus: 'sandbox_failed',
            clearSandboxToken: true,
          },
        );
        const cancelled = await updateOrderStatus(
          db,
          order.id,
          'CANCELLED',
          providerLabel,
          'Заказ отменён: оплата не завершена',
          'Оплата отклонена в тест-шлюзе',
        );
        if (cancelled) {
          const refundedBonus = await refundOrderBonusOnCancel(
            db,
            cancelled.id,
            providerLabel,
            'Оплата отклонена в тест-шлюзе',
          );
          if (refundedBonus.refunded > 0) {
            sseHub.broadcastEvent('customers:updated', {
              customerId: refundedBonus.customer?.id,
              ts: Date.now(),
            });
          }
          sseHub.broadcastOrder('order:updated', cancelled);
        }
        await insertAppLog(db, 'WARN', 'PaymentsSandbox', `Отменена тестовая оплата по заказу ${order.orderNumber}`);
        res.json({ ok: true, paymentStatus: 'failed', orderStatus: 'CANCELLED' });
        return;
      }

      res.status(500).json({ error: 'Не удалось обновить статус оплаты.' });
    } catch (err) {
      console.error('Sandbox payment confirm failed:', err);
      res.status(500).json({ error: 'Ошибка обработки тест-шлюза.' });
    }
  });

  // ---------------- STRICT NORMALIZED WEBHOOK: YOOKASSA (ARC-114) ----------------

  app.post('/api/webhooks/yookassa', async (req, res) => {
    const db = await getDb();
    const meta = extractClientMeta(req);
    const externalId = sanitizeString(req.body?.object?.id, 80);
    const eventName = sanitizeString(req.body?.event, 64) || 'payment.event';
    const eventKey = `${externalId || 'unknown'}:${eventName}`;

    try {
      if (!externalId) {
        await recordPaymentWebhookLog(db, {
          provider: 'yookassa',
          eventKey,
          outcome: 'rejected_signature',
          reason: 'Отсутствует object.id платежа в теле вебхука.',
          payload: req.body,
          ipAddress: meta.ipAddress,
        });
        res.status(400).json({ error: 'Отсутствует object.id платежа.' });
        return;
      }

      const payment = await getPaymentByExternalId(db, externalId);
      if (!payment) {
        await recordPaymentWebhookLog(db, {
          provider: 'yookassa',
          eventKey,
          externalPaymentId: externalId,
          outcome: 'not_found',
          reason: 'Платёж с указанным externalPaymentId не найден в базе.',
          payload: req.body,
          ipAddress: meta.ipAddress,
        });
        res.status(404).json({ error: 'Платёж не найден в базе.' });
        return;
      }

      const order = await getOrderById(db, payment.orderId);
      const creds = await resolveEffectiveGatewayCredentials(db, {
        provider: 'yookassa',
        accountId: payment.accountId,
        branchId: order?.branchId,
      });
      if (!creds) {
        await recordPaymentWebhookLog(db, {
          provider: 'yookassa',
          accountId: payment.accountId,
          eventKey,
          externalPaymentId: externalId,
          orderId: payment.orderId,
          orderNumber: payment.orderNumber,
          outcome: 'error',
          reason: 'Аккаунт ЮKassa не настроен для проверки подлинности вебхука.',
          payload: req.body,
          ipAddress: meta.ipAddress,
        });
        res.status(503).json({ error: 'ЮKassa не настроена на сервере.' });
        return;
      }

      // Mandatory reverse API verification (GET /v3/payments/{id})
      const verified = await verifyYookassaPaymentWithApi(externalId, creds);
      if (!verified) {
        await recordPaymentWebhookLog(db, {
          provider: 'yookassa',
          accountId: creds.accountId,
          eventKey,
          externalPaymentId: externalId,
          orderId: payment.orderId,
          orderNumber: payment.orderNumber,
          outcome: 'rejected_signature',
          reason: 'Платёж не прошёл обратную верификацию через API ЮKassa.',
          payload: req.body,
          ipAddress: meta.ipAddress,
        });
        res.status(403).json({ error: 'Платёж не прошёл верификацию через API ЮKassa.' });
        return;
      }

      // Strict financial & mode validation: amount, currency, live/test mode
      const expectedCurrency = (payment.currency || 'RUB').toUpperCase();
      if (verified.currency !== expectedCurrency) {
        const reason = `Несовпадение валюты ЮKassa: получено ${verified.currency}, ожидалось ${expectedCurrency}.`;
        await recordPaymentWebhookLog(db, {
          provider: 'yookassa',
          accountId: creds.accountId,
          eventKey,
          externalPaymentId: externalId,
          orderId: payment.orderId,
          orderNumber: payment.orderNumber,
          providerStatus: verified.status,
          amountRub: verified.amountRub,
          currency: verified.currency,
          outcome: 'rejected_mismatch',
          reason,
          payload: req.body,
          ipAddress: meta.ipAddress,
        });
        res.status(422).json({ code: 'PAYMENT_CURRENCY_MISMATCH', error: reason });
        return;
      }

      if (Math.abs(verified.amountRub - payment.amount) > 0.01) {
        const reason = `Несовпадение суммы ЮKassa: получено ${verified.amountRub} ₽, ожидалось ${payment.amount} ₽.`;
        await recordPaymentWebhookLog(db, {
          provider: 'yookassa',
          accountId: creds.accountId,
          eventKey,
          externalPaymentId: externalId,
          orderId: payment.orderId,
          orderNumber: payment.orderNumber,
          providerStatus: verified.status,
          amountRub: verified.amountRub,
          currency: verified.currency,
          outcome: 'rejected_mismatch',
          reason,
          payload: req.body,
          ipAddress: meta.ipAddress,
        });
        res.status(422).json({ code: 'PAYMENT_AMOUNT_MISMATCH', error: reason });
        return;
      }

      if (creds.mode === 'live' && verified.test) {
        const reason = 'Отклонён тестовый платёж ЮKassa (test=true) для боевого аккаунта (mode=live).';
        await recordPaymentWebhookLog(db, {
          provider: 'yookassa',
          accountId: creds.accountId,
          eventKey,
          externalPaymentId: externalId,
          orderId: payment.orderId,
          orderNumber: payment.orderNumber,
          providerStatus: verified.status,
          amountRub: verified.amountRub,
          currency: verified.currency,
          outcome: 'rejected_mismatch',
          reason,
          payload: req.body,
          ipAddress: meta.ipAddress,
        });
        res.status(422).json({ code: 'PAYMENT_MODE_MISMATCH', error: reason });
        return;
      }

      // Deduplication / replay protection (after financial validation so tampered requests cannot poison valid events)
      const replayCheck = await checkAndRecordWebhookReplay(db, {
        provider: 'yookassa',
        eventKey,
        ipAddress: meta.ipAddress,
        path: req.originalUrl || req.path,
      });
      if (!replayCheck.ok) {
        await recordPaymentWebhookLog(db, {
          provider: 'yookassa',
          accountId: creds.accountId,
          eventKey,
          externalPaymentId: externalId,
          orderId: payment.orderId,
          orderNumber: payment.orderNumber,
          providerStatus: verified.status,
          amountRub: verified.amountRub,
          currency: verified.currency,
          outcome: 'duplicate',
          reason: replayCheck.reason,
          payload: req.body,
          ipAddress: meta.ipAddress,
        });
        res.status(409).json({ code: replayCheck.code, error: replayCheck.reason });
        return;
      }

      // Two-stage waiting_for_capture is NOT final paid!
      if (verified.status === 'waiting_for_capture') {
        await updateOrderPaymentStatus(
          db,
          payment.orderId,
          'authorized',
          'ЮKassa Webhook',
          `Средства захолдированы ЮKassa (${verified.amountRub} ₽, waiting_for_capture — не финальная оплата)`,
          {
            paymentId: payment.id,
            paymentRecordStatus: 'authorized',
            providerStatus: verified.status,
            reconciledAtMs: Date.now(),
          },
        );
        await recordPaymentWebhookLog(db, {
          provider: 'yookassa',
          accountId: creds.accountId,
          eventKey,
          externalPaymentId: externalId,
          orderId: payment.orderId,
          orderNumber: payment.orderNumber,
          providerStatus: verified.status,
          amountRub: verified.amountRub,
          currency: verified.currency,
          outcome: 'ignored_non_final',
          reason: 'Статус waiting_for_capture зафиксирован как authorized (не финальная оплата).',
          payload: req.body,
          ipAddress: meta.ipAddress,
        });
        res.json({ ok: true, status: 'authorized' });
        return;
      }

      if (verified.status === 'succeeded' && verified.paid && payment.status !== 'paid') {
        const updated = await updateOrderPaymentStatus(
          db,
          payment.orderId,
          'paid',
          'ЮKassa Webhook',
          `Оплата подтверждена ЮKassa (${verified.amountRub} ₽)`,
          {
            paymentId: payment.id,
            paymentRecordStatus: 'paid',
            providerStatus: verified.status,
            reconciledAtMs: Date.now(),
            clearSandboxToken: true,
          },
        );
        if (updated) {
          if (!updated.isTest) {
            const branch = (await listBranches(db)).find((b) => b.id === updated.branchId);
            if (branch) {
              await sendOrderToBranchTelegram(db, updated, branch);
              sseHub.broadcastEvent('telegram:updated', { branchId: branch.id, orderId: updated.id, ts: Date.now() });
            }
          }
          sseHub.broadcastOrder('order:updated', updated);
          await insertAppLog(db, 'INFO', 'YooKassa', `Вебхук подтвердил оплату ${updated.orderNumber} (${externalId})`);
        }
        await recordPaymentWebhookLog(db, {
          provider: 'yookassa',
          accountId: creds.accountId,
          eventKey,
          externalPaymentId: externalId,
          orderId: payment.orderId,
          orderNumber: payment.orderNumber,
          providerStatus: verified.status,
          amountRub: verified.amountRub,
          currency: verified.currency,
          outcome: 'processed',
          reason: 'Финальная оплата ЮKassa (succeeded) подтверждена.',
          payload: req.body,
          ipAddress: meta.ipAddress,
        });
      } else {
        await recordPaymentWebhookLog(db, {
          provider: 'yookassa',
          accountId: creds.accountId,
          eventKey,
          externalPaymentId: externalId,
          orderId: payment.orderId,
          orderNumber: payment.orderNumber,
          providerStatus: verified.status,
          amountRub: verified.amountRub,
          currency: verified.currency,
          outcome: 'ignored_non_final',
          reason: `Статус «${verified.status}» не требует перевода в paid.`,
          payload: req.body,
          ipAddress: meta.ipAddress,
        });
      }

      res.json({ ok: true });
    } catch (err) {
      console.error('YooKassa webhook error:', err);
      await recordPaymentWebhookLog(db, {
        provider: 'yookassa',
        eventKey,
        externalPaymentId: externalId,
        outcome: 'error',
        reason: err instanceof Error ? err.message : 'Внутренняя ошибка вебхука ЮKassa',
        payload: req.body,
        ipAddress: meta.ipAddress,
      }).catch(() => {});
      res.status(500).json({ error: 'Ошибка обработки вебхука ЮKassa.' });
    }
  });

  // ---------------- STRICT NORMALIZED WEBHOOK: T-BANK (ARC-114) ----------------

  app.post('/api/webhooks/tbank', async (req, res) => {
    const db = await getDb();
    const meta = extractClientMeta(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const externalId = sanitizeString(String(body.PaymentId ?? ''), 80);
    const status = sanitizeString(String(body.Status ?? ''), 40);
    const terminalKey = sanitizeString(String(body.TerminalKey ?? ''), 80);
    const amountKopecks = typeof body.Amount === 'number' ? body.Amount : Number(body.Amount);
    const amountRub = Number.isFinite(amountKopecks) ? Math.round(amountKopecks) / 100 : null;
    const eventKey = `${externalId || 'unknown'}:${status || 'unknown'}`;

    try {
      const payment = externalId ? await getPaymentByExternalId(db, externalId) : null;
      const order = payment ? await getOrderById(db, payment.orderId) : null;

      const creds = await resolveEffectiveGatewayCredentials(db, {
        provider: 'tbank_sbp',
        accountId: payment?.accountId,
        terminalKey: terminalKey || undefined,
        branchId: order?.branchId,
      });

      if (!creds) {
        await recordPaymentWebhookLog(db, {
          provider: 'tbank',
          eventKey,
          externalPaymentId: externalId,
          providerStatus: status,
          amountRub,
          outcome: 'error',
          reason: 'Аккаунт Т-Банк не настроен для проверки вебхука.',
          payload: body,
          ipAddress: meta.ipAddress,
        });
        res.status(503).send('NOT_CONFIGURED');
        return;
      }

      // Verify TerminalKey matches the resolved account
      if (terminalKey && creds.terminalKey && terminalKey !== creds.terminalKey) {
        await recordPaymentWebhookLog(db, {
          provider: 'tbank',
          accountId: creds.accountId,
          eventKey,
          externalPaymentId: externalId,
          orderId: payment?.orderId,
          orderNumber: payment?.orderNumber,
          providerStatus: status,
          amountRub,
          outcome: 'rejected_mismatch',
          reason: `Несовпадение TerminalKey (${terminalKey} != ${creds.terminalKey}).`,
          payload: body,
          ipAddress: meta.ipAddress,
        });
        res.status(403).send('TERMINAL_MISMATCH');
        return;
      }

      // Verify SHA-256 Token using the account's Vault secret
      if (!verifyTbankWebhookToken(body, creds.secret)) {
        await recordPaymentWebhookLog(db, {
          provider: 'tbank',
          accountId: creds.accountId,
          eventKey,
          externalPaymentId: externalId,
          orderId: payment?.orderId,
          orderNumber: payment?.orderNumber,
          providerStatus: status,
          amountRub,
          outcome: 'rejected_signature',
          reason: 'Неверная SHA-256 подпись Token вебхука Т-Банк.',
          payload: body,
          ipAddress: meta.ipAddress,
        });
        res.status(403).send('INVALID_TOKEN');
        return;
      }

      if (!payment) {
        await recordPaymentWebhookLog(db, {
          provider: 'tbank',
          accountId: creds.accountId,
          eventKey,
          externalPaymentId: externalId,
          providerStatus: status,
          amountRub,
          outcome: 'not_found',
          reason: 'Платёж с указанным PaymentId не найден в базе.',
          payload: body,
          ipAddress: meta.ipAddress,
        });
        res.status(404).send('NOT_FOUND');
        return;
      }

      // Strict amount validation (kopecks -> rubles)
      if (amountRub !== null && Math.abs(amountRub - payment.amount) > 0.01) {
        const reason = `Несовпадение суммы Т-Банк: получено ${amountRub} ₽, ожидалось ${payment.amount} ₽.`;
        await recordPaymentWebhookLog(db, {
          provider: 'tbank',
          accountId: creds.accountId,
          eventKey,
          externalPaymentId: externalId,
          orderId: payment.orderId,
          orderNumber: payment.orderNumber,
          providerStatus: status,
          amountRub,
          outcome: 'rejected_mismatch',
          reason,
          payload: body,
          ipAddress: meta.ipAddress,
        });
        res.status(422).send('AMOUNT_MISMATCH');
        return;
      }

      // Deduplication / replay protection (after amount validation so invalid payloads cannot block legitimate webhooks)
      if (externalId) {
        const replayCheck = await checkAndRecordWebhookReplay(db, {
          provider: 'tbank',
          eventKey,
          ipAddress: meta.ipAddress,
          path: req.originalUrl || req.path,
        });
        if (!replayCheck.ok) {
          await recordPaymentWebhookLog(db, {
            provider: 'tbank',
            accountId: creds.accountId,
            eventKey,
            externalPaymentId: externalId,
            orderId: payment.orderId,
            orderNumber: payment.orderNumber,
            providerStatus: status,
            amountRub,
            outcome: 'duplicate',
            reason: replayCheck.reason,
            payload: body,
            ipAddress: meta.ipAddress,
          });
          res.status(409).send('REPLAY_REJECTED');
          return;
        }
      }

      // ARC-114 CRITICAL: AUTHORIZED is a two-stage hold, NEVER final paid!
      if (status === 'AUTHORIZED') {
        if (payment.status !== 'paid') {
          await updateOrderPaymentStatus(
            db,
            payment.orderId,
            'authorized',
            'Т-Банк Webhook',
            `Средства захолдированы Т-Банк (AUTHORIZED, ${payment.amount} ₽ — ожидание финального CONFIRMED)`,
            {
              paymentId: payment.id,
              paymentRecordStatus: 'authorized',
              providerStatus: status,
              reconciledAtMs: Date.now(),
            },
          );
        }
        await recordPaymentWebhookLog(db, {
          provider: 'tbank',
          accountId: creds.accountId,
          eventKey,
          externalPaymentId: externalId,
          orderId: payment.orderId,
          orderNumber: payment.orderNumber,
          providerStatus: status,
          amountRub: amountRub ?? payment.amount,
          outcome: 'ignored_non_final',
          reason: 'Статус AUTHORIZED зафиксирован как холд (не финальная оплата).',
          payload: body,
          ipAddress: meta.ipAddress,
        });
        res.status(200).send('OK');
        return;
      }

      // ONLY CONFIRMED marks order as final paid!
      if (status === 'CONFIRMED' && payment.status !== 'paid') {
        const updated = await updateOrderPaymentStatus(
          db,
          payment.orderId,
          'paid',
          'Т-Банк Webhook',
          `Финальная оплата подтверждена Т-Банк (CONFIRMED, ${payment.amount} ₽)`,
          {
            paymentId: payment.id,
            paymentRecordStatus: 'paid',
            providerStatus: status,
            reconciledAtMs: Date.now(),
            clearSandboxToken: true,
          },
        );
        if (updated) {
          if (!updated.isTest) {
            const branch = (await listBranches(db)).find((b) => b.id === updated.branchId);
            if (branch) {
              await sendOrderToBranchTelegram(db, updated, branch);
              sseHub.broadcastEvent('telegram:updated', { branchId: branch.id, orderId: updated.id, ts: Date.now() });
            }
          }
          sseHub.broadcastOrder('order:updated', updated);
          await insertAppLog(db, 'INFO', 'TBank', `Вебхук подтвердил финальную оплату ${updated.orderNumber} (${externalId})`);
        }
        await recordPaymentWebhookLog(db, {
          provider: 'tbank',
          accountId: creds.accountId,
          eventKey,
          externalPaymentId: externalId,
          orderId: payment.orderId,
          orderNumber: payment.orderNumber,
          providerStatus: status,
          amountRub: amountRub ?? payment.amount,
          outcome: 'processed',
          reason: 'Финальная оплата Т-Банк (CONFIRMED) подтверждена.',
          payload: body,
          ipAddress: meta.ipAddress,
        });
      } else {
        await recordPaymentWebhookLog(db, {
          provider: 'tbank',
          accountId: creds.accountId,
          eventKey,
          externalPaymentId: externalId,
          orderId: payment.orderId,
          orderNumber: payment.orderNumber,
          providerStatus: status,
          amountRub: amountRub ?? payment.amount,
          outcome: 'ignored_non_final',
          reason: `Статус «${status}» обработан без перевода в paid.`,
          payload: body,
          ipAddress: meta.ipAddress,
        });
      }

      res.status(200).send('OK');
    } catch (err) {
      console.error('T-Bank webhook error:', err);
      await recordPaymentWebhookLog(db, {
        provider: 'tbank',
        eventKey,
        externalPaymentId: externalId,
        providerStatus: status,
        amountRub,
        outcome: 'error',
        reason: err instanceof Error ? err.message : 'Внутренняя ошибка вебхука Т-Банк',
        payload: body,
        ipAddress: meta.ipAddress,
      }).catch(() => {});
      res.status(500).send('ERROR');
    }
  });

  // ---------------- ADMIN: MULTI-ACCOUNT PAYMENT REGISTRY (ARC-111) ----------------

  app.get(
    '/api/admin/payments/accounts',
    requireAuth,
    requirePermission('integrations.manage'),
    async (_req, res) => {
      try {
        const db = await getDb();
        const accounts = await listPaymentAccounts(db);
        res.json({ accounts });
      } catch (err) {
        console.error('List payment accounts failed:', err);
        res.status(500).json({ error: 'Не удалось загрузить платёжные аккаунты.' });
      }
    },
  );

  app.post(
    '/api/admin/payments/accounts',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = PaymentAccountUpsertSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          sendApiError(req, res, {
            status: 422,
            code: 'VALIDATION_ERROR',
            category: 'validation',
            message: parsed.error.issues[0]?.message || 'Проверьте параметры платёжного аккаунта.',
            fieldErrors: parsed.error.issues.map((issue) => ({
              field: issue.path.join('.') || 'body',
              code: issue.code,
              message: issue.message,
            })),
          });
          return;
        }

        const db = await getDb();
        const p = req.principal!;
        const account = await upsertPaymentAccount(db, parsed.data, {
          actorId: p.userId,
          actorName: p.name,
        });
        await insertAppLog(
          db,
          'AUDIT',
          'PaymentAccounts',
          `${p.name} сохранил платёжный аккаунт «${account.label}» (${account.provider}, mode=${account.mode}, филиалы=${account.branchIds.length || 'все'})`,
        );
        res.status(201).json({ account });
      } catch (err) {
        console.error('Upsert payment account failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'PAYMENT_ACCOUNT_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить платёжный аккаунт.',
        });
      }
    },
  );

  app.delete(
    '/api/admin/payments/accounts/:id',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const p = req.principal!;
        const id = sanitizeString(req.params.id, 80);
        const deleted = await deletePaymentAccount(db, id, {
          actorId: p.userId,
          actorName: p.name,
        });
        if (!deleted) {
          sendApiError(req, res, {
            status: 404,
            code: 'PAYMENT_ACCOUNT_NOT_FOUND',
            category: 'not_found',
            message: 'Платёжный аккаунт не найден.',
          });
          return;
        }
        await insertAppLog(db, 'AUDIT', 'PaymentAccounts', `${p.name} удалил платёжный аккаунт ${id}`);
        res.json({ ok: true, id });
      } catch (err) {
        console.error('Delete payment account failed:', err);
        res.status(500).json({ error: 'Не удалось удалить платёжный аккаунт.' });
      }
    },
  );

  app.post(
    '/api/admin/payments/accounts/:id/test',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 80);
        const result = await testPaymentAccountConnection(db, id);
        if (!result.account) {
          sendApiError(req, res, {
            status: 404,
            code: 'PAYMENT_ACCOUNT_NOT_FOUND',
            category: 'not_found',
            message: result.details,
          });
          return;
        }
        res.json(result);
      } catch (err) {
        console.error('Test payment account failed:', err);
        res.status(500).json({ error: 'Ошибка проверки соединения с платёжным провайдером.' });
      }
    },
  );

  // ---------------- ADMIN: PAYMENT METHOD RULES & REFUND REASONS (ARC-112) ----------------

  app.get(
    '/api/admin/payments/methods',
    requireAuth,
    requirePermission('catalog.read'),
    async (_req, res) => {
      try {
        const db = await getDb();
        const raw = await getAppSetting<PaymentMethodsConfig>(
          db,
          'payment_methods_config',
          DEFAULT_PAYMENT_METHODS_CONFIG,
        );
        res.json({ config: normalizePaymentMethodsConfig(raw) });
      } catch {
        res.json({ config: DEFAULT_PAYMENT_METHODS_CONFIG });
      }
    },
  );

  app.put(
    '/api/admin/payments/methods',
    requireAuth,
    requirePermission('storefront.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = PaymentMethodsConfigPutSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          sendApiError(req, res, {
            status: 422,
            code: 'VALIDATION_ERROR',
            category: 'validation',
            message: parsed.error.issues[0]?.message || 'Проверьте настройки способов оплаты.',
            fieldErrors: parsed.error.issues.map((issue) => ({
              field: issue.path.join('.') || 'body',
              code: issue.code,
              message: issue.message,
            })),
          });
          return;
        }

        const db = await getDb();
        const current = await getAppSetting<PaymentMethodsConfig>(
          db,
          'payment_methods_config',
          DEFAULT_PAYMENT_METHODS_CONFIG,
        );
        const nextConfig = normalizePaymentMethodsConfig({
          ...current,
          ...parsed.data,
          updatedAt: new Date().toISOString(),
        });
        await setAppSetting(db, 'payment_methods_config', nextConfig);
        await insertAppLog(
          db,
          'AUDIT',
          'PaymentMethods',
          `${req.principal?.name ?? 'Администратор'} обновил правила способов оплаты и справочник возвратов`,
        );
        res.json({ config: nextConfig });
      } catch (err) {
        console.error('Save payment methods config failed:', err);
        res.status(500).json({ error: 'Не удалось сохранить настройки способов оплаты.' });
      }
    },
  );

  // ---------------- ADMIN: WEBHOOK LOGS, TRANSACTIONS, REFUNDS & RECONCILIATION (ARC-114) ----------------

  app.get(
    '/api/admin/payments/webhooks',
    requireAuth,
    requirePermission('integrations.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const limit = Number(req.query.limit) || 100;
        const logs = await listPaymentWebhookLogs(db, limit);
        res.json({ logs });
      } catch (err) {
        console.error('List webhook logs failed:', err);
        res.status(500).json({ error: 'Не удалось загрузить журнал вебхуков.' });
      }
    },
  );

  app.get(
    '/api/admin/payments/transactions',
    requireAuth,
    requirePermission('orders.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const limit = Number(req.query.limit) || 100;
        const [payments, refunds] = await Promise.all([
          listPayments(db, limit),
          listRefundOperations(db, { limit }),
        ]);
        res.json({ payments, refunds });
      } catch (err) {
        console.error('List payment transactions failed:', err);
        res.status(500).json({ error: 'Не удалось загрузить список платежей и возвратов.' });
      }
    },
  );

  app.get(
    '/api/admin/orders/:id/refunds',
    requireAuth,
    requirePermission('orders.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const orderId = sanitizeString(req.params.id, 64);
        const order = await getOrderById(db, orderId);
        if (!order) {
          sendApiError(req, res, {
            status: 404,
            code: 'ORDER_NOT_FOUND',
            category: 'not_found',
            message: 'Заказ не найден.',
          });
          return;
        }
        if (!canAccessBranch(req.access!, order.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к возвратам заказа другого филиала.',
          });
          return;
        }
        const refunds = await listRefundOperations(db, { orderId: order.id });
        res.json({ refunds });
      } catch (err) {
        console.error('List order refunds failed:', err);
        res.status(500).json({ error: 'Не удалось загрузить историю возвратов заказа.' });
      }
    },
  );

  // ARC-114: Independent server-side API reconciliation (NEVER accepts status from req.body!)
  app.post(
    '/api/admin/payments/:paymentId/reconcile',
    requireAuth,
    requirePermission('orders.refund'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const paymentId = sanitizeString(req.params.paymentId, 80);
        const payment = await getPaymentById(db, paymentId);
        if (!payment) {
          sendApiError(req, res, {
            status: 404,
            code: 'PAYMENT_NOT_FOUND',
            category: 'not_found',
            message: 'Платёж не найден.',
          });
          return;
        }
        const order = await getOrderById(db, payment.orderId);
        if (order && !canAccessBranch(req.access!, order.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к сверке платежа другого филиала.',
          });
          return;
        }

        // Strictly query the payment provider API — ignore any client-supplied status fields!
        const result = await reconcilePaymentWithProvider(db, payment.id, req.principal!.name);
        res.json({ result });
      } catch (err) {
        console.error('Reconcile payment failed:', err);
        sendApiError(req, res, {
          status: 502,
          code: 'PAYMENT_RECONCILE_FAILED',
          category: 'internal',
          message: err instanceof Error ? err.message : 'Не удалось выполнить сверку с платёжным провайдером.',
        });
      }
    },
  );
}
