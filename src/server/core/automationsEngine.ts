import crypto from 'node:crypto';
import type {
  AutomationConditionRule,
  AutomationDryRunResult,
  AutomationRunRecord,
  AutomationStatus,
  AutomationStepNode,
  AutomationTriggerEvent,
  BonusProgramConfig,
  Customer,
  MarketingAutomationRecord,
  StorefrontPersonalOfferCard,
  StorefrontPersonalOffersResponse,
} from '../../types/domain.ts';
import type { PgDatabase, PgQueryExecutor } from '../pg/client.ts';
import { getAppSetting, listCustomers, listPromotions } from '../db.ts';
import { INITIAL_BONUS_PROGRAM } from '../../data/seedData.ts';
import { executeMassBonusAdjustment, normalizeBonusProgramConfig } from './bonusLedger.ts';
import {
  dispatchCustomerNotification,
  getCustomerCommunicationProfile,
  listCustomerCabinetNotifications,
} from './communicationsEngine.ts';
import {
  checkPersonalOfferEligibility,
  getPersonalOfferPolicy,
  isDateWithinBirthdayWindow,
} from './promoCodesEngine.ts';
import { isPromotionPubliclyVisible } from '../../utils/promotionAstEngine.ts';
import { normalizePhoneDigits } from '../loyalty.ts';

function formatRuDateTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapAutomationRow(row: Record<string, unknown>): MarketingAutomationRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    description: String(row.description ?? ''),
    status: String(row.status) as AutomationStatus,
    triggerEvent: String(row.trigger_event) as AutomationTriggerEvent,
    conditions: parseJsonSafe<AutomationConditionRule[]>(row.conditions_json, []),
    steps: parseJsonSafe<AutomationStepNode[]>(row.steps_json, []),
    stopOnGoal: String(row.stop_on_goal) === 'none' ? 'none' : 'order_created',
    priority: Number(row.priority ?? 50),
    runsCount: Number(row.runs_count ?? 0),
    conversionsCount: Number(row.conversions_count ?? 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapRunRow(
  row: Record<string, unknown>,
  autoNames?: Map<string, string>,
  custNames?: Map<string, string>,
): AutomationRunRecord {
  const automationId = String(row.automation_id);
  const customerId = String(row.customer_id);
  return {
    id: String(row.id),
    automationId,
    automationName: autoNames?.get(automationId),
    customerId,
    customerName: custNames?.get(customerId),
    triggerDedupeKey: String(row.trigger_dedupe_key),
    stepId: String(row.step_id),
    stepIndex: Number(row.step_index ?? 0),
    status: String(row.status) as AutomationRunRecord['status'],
    channel: row.channel ? String(row.channel) : null,
    deliveryId: row.delivery_id ? String(row.delivery_id) : null,
    scheduledForMs:
      row.scheduled_for_ms !== null && row.scheduled_for_ms !== undefined
        ? Number(row.scheduled_for_ms)
        : null,
    executedAtMs:
      row.executed_at_ms !== null && row.executed_at_ms !== undefined
        ? Number(row.executed_at_ms)
        : null,
    errorMessage: String(row.error_message ?? ''),
    createdAt: String(row.created_at),
    createdAtMs: Number(row.created_at_ms ?? 0),
  };
}

function evaluateAutomationCondition(customer: Customer, cond: AutomationConditionRule): boolean {
  let actual: string | number;
  switch (cond.field) {
    case 'segment':
      actual = customer.segment;
      break;
    case 'orders_count':
      actual = customer.ordersCount;
      break;
    case 'total_spent':
      actual = customer.totalSpent;
      break;
    case 'bonus_balance':
      actual = customer.bonusBalance;
      break;
    case 'days_since_last_order':
      actual = customer.daysSinceLastOrder;
      break;
    default:
      return true;
  }
  switch (cond.operator) {
    case 'eq':
      return String(actual) === String(cond.value);
    case 'neq':
      return String(actual) !== String(cond.value);
    case 'gte':
      return Number(actual) >= Number(cond.value);
    case 'lte':
      return Number(actual) <= Number(cond.value);
    case 'in':
      return Array.isArray(cond.value) && cond.value.map(String).includes(String(actual));
    default:
      return true;
  }
}

function renderTemplate(tpl: string, customer: Customer, promoCode?: string): string {
  return tpl
    .replace(/\{\{name\}\}/gi, customer.name || 'Гость')
    .replace(/\{\{bonus\}\}/gi, String(customer.bonusBalance ?? 0))
    .replace(/\{\{promo\}\}/gi, promoCode || '');
}

// ============================================================================
// ARC-103: AUTOMATIONS CRUD, DRY-RUN & IDEMPOTENT EXECUTION ENGINE
// ============================================================================

export async function listMarketingAutomations(
  db: PgQueryExecutor,
): Promise<MarketingAutomationRecord[]> {
  const res = await db.query<Record<string, unknown>>(
    `SELECT * FROM marketing_automations ORDER BY priority DESC, created_at DESC`,
  );
  return res.rows.map(mapAutomationRow);
}

export async function createMarketingAutomation(
  db: PgDatabase,
  input: {
    name: string;
    description?: string;
    status?: AutomationStatus;
    triggerEvent: AutomationTriggerEvent;
    conditions?: AutomationConditionRule[];
    steps: AutomationStepNode[];
    stopOnGoal?: 'order_created' | 'none';
    priority?: number;
  },
): Promise<MarketingAutomationRecord> {
  const id = `auto-${crypto.randomUUID().slice(0, 10)}`;
  const nowIso = new Date().toISOString();
  await db.query(
    `INSERT INTO marketing_automations (
       id, name, description, status, trigger_event, conditions_json, steps_json,
       stop_on_goal, priority, runs_count, conversions_count, created_at, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,0,$10,$11)`,
    [
      id,
      input.name.trim(),
      (input.description ?? '').trim(),
      input.status ?? 'draft',
      input.triggerEvent,
      JSON.stringify(input.conditions ?? []),
      JSON.stringify(input.steps ?? []),
      input.stopOnGoal ?? 'order_created',
      Math.round(input.priority ?? 50),
      nowIso,
      nowIso,
    ],
  );
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM marketing_automations WHERE id = $1',
    [id],
  );
  return mapAutomationRow(row!);
}

export async function updateMarketingAutomation(
  db: PgDatabase,
  id: string,
  patch: {
    name?: string;
    description?: string;
    status?: AutomationStatus;
    triggerEvent?: AutomationTriggerEvent;
    conditions?: AutomationConditionRule[];
    steps?: AutomationStepNode[];
    stopOnGoal?: 'order_created' | 'none';
    priority?: number;
  },
): Promise<MarketingAutomationRecord | null> {
  const existing = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM marketing_automations WHERE id = $1',
    [id],
  );
  if (!existing) return null;
  const cur = mapAutomationRow(existing);
  const nowIso = new Date().toISOString();
  await db.query(
    `UPDATE marketing_automations
     SET name = $1,
         description = $2,
         status = $3,
         trigger_event = $4,
         conditions_json = $5,
         steps_json = $6,
         stop_on_goal = $7,
         priority = $8,
         updated_at = $9
     WHERE id = $10`,
    [
      patch.name !== undefined ? patch.name.trim() : cur.name,
      patch.description !== undefined ? patch.description.trim() : cur.description,
      patch.status ?? cur.status,
      patch.triggerEvent ?? cur.triggerEvent,
      JSON.stringify(patch.conditions ?? cur.conditions),
      JSON.stringify(patch.steps ?? cur.steps),
      patch.stopOnGoal ?? cur.stopOnGoal,
      patch.priority !== undefined ? Math.round(patch.priority) : cur.priority,
      nowIso,
      id,
    ],
  );
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM marketing_automations WHERE id = $1',
    [id],
  );
  return row ? mapAutomationRow(row) : null;
}

export async function deleteMarketingAutomation(
  db: PgDatabase,
  id: string,
): Promise<{ deleted: boolean }> {
  const res = await db.query('DELETE FROM marketing_automations WHERE id = $1 RETURNING id', [id]);
  return { deleted: res.rows.length > 0 };
}

export async function listAutomationRuns(
  db: PgQueryExecutor,
  opts?: { automationId?: string; limit?: number },
): Promise<AutomationRunRecord[]> {
  const limit = Math.max(1, Math.min(300, opts?.limit ?? 100));
  const [autos, customers, runsRes] = await Promise.all([
    listMarketingAutomations(db),
    listCustomers(db),
    opts?.automationId
      ? db.query<Record<string, unknown>>(
          `SELECT * FROM automation_runs WHERE automation_id = $1 ORDER BY created_at_ms DESC LIMIT $2`,
          [opts.automationId, limit],
        )
      : db.query<Record<string, unknown>>(
          `SELECT * FROM automation_runs ORDER BY created_at_ms DESC LIMIT $1`,
          [limit],
        ),
  ]);
  const autoMap = new Map(autos.map((a) => [a.id, a.name]));
  const custMap = new Map(customers.map((c) => [c.id, c.name]));
  return runsRes.rows.map((r) => mapRunRow(r, autoMap, custMap));
}

async function resolveTriggerCandidates(
  db: PgQueryExecutor,
  triggerEvent: AutomationTriggerEvent,
  allCustomers: Customer[],
  nowMs: number,
): Promise<{ customer: Customer; dedupeKey: string; triggeredAtMs: number }[]> {
  const dayKey = new Date(nowMs).toISOString().slice(0, 10);
  const yearKey = String(new Date(nowMs).getUTCFullYear());

  if (triggerEvent === 'birthday_upcoming') {
    return allCustomers
      .filter((c) => isDateWithinBirthdayWindow(c.birthday, 3, 0, nowMs))
      .map((c) => ({ customer: c, dedupeKey: `bday:${yearKey}`, triggeredAtMs: nowMs }));
  }

  if (triggerEvent === 'bonus_expiring') {
    const soonMs = nowMs + 5 * 86_400_000;
    const lotsRes = await db.query<{ customer_id: string }>(
      `SELECT DISTINCT customer_id FROM bonus_lots
       WHERE status = 'active' AND remaining_amount > 0 AND expires_at_ms IS NOT NULL
         AND expires_at_ms > $1 AND expires_at_ms <= $2`,
      [nowMs, soonMs],
    );
    const ids = new Set(lotsRes.rows.map((r) => String(r.customer_id)));
    return allCustomers
      .filter((c) => ids.has(c.id))
      .map((c) => ({ customer: c, dedupeKey: `bonus_exp:${dayKey}`, triggeredAtMs: nowMs }));
  }

  if (triggerEvent === 'order_completed') {
    const cutoff = nowMs - 24 * 60 * 60 * 1000;
    const ordRes = await db.query<{ id: string; customer_id: string; created_at_ms: number }>(
      `SELECT id, customer_id, created_at_ms FROM orders
       WHERE COALESCE(is_test, FALSE) = FALSE
         AND status = 'DELIVERED'
         AND customer_id IS NOT NULL
         AND created_at_ms >= $1`,
      [cutoff],
    );
    const custMap = new Map(allCustomers.map((c) => [c.id, c]));
    return ordRes.rows
      .map((r) => {
        const customer = custMap.get(String(r.customer_id));
        if (!customer) return null;
        return {
          customer,
          dedupeKey: `order:${String(r.id)}`,
          triggeredAtMs: Number(r.created_at_ms ?? nowMs),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }

  if (triggerEvent === 'abandoned_cart') {
    const cutoffMin = nowMs - 24 * 60 * 60 * 1000;
    const cutoffMax = nowMs - 20 * 60 * 1000;
    const quotesRes = await db.query<{ id: string; customer_id: string; created_at_ms: number }>(
      `SELECT id, customer_id, created_at_ms FROM checkout_quotes
       WHERE customer_id IS NOT NULL
         AND status = 'open'
         AND created_at_ms >= $1 AND created_at_ms <= $2`,
      [cutoffMin, cutoffMax],
    );
    const custMap = new Map(allCustomers.map((c) => [c.id, c]));
    return quotesRes.rows
      .map((r) => {
        const customer = custMap.get(String(r.customer_id));
        if (!customer) return null;
        return {
          customer,
          dedupeKey: `quote:${String(r.id)}`,
          triggeredAtMs: Number(r.created_at_ms ?? nowMs),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }

  // segment_changed: match customers in cooling/sleeping/lost or matching conditions
  return allCustomers.map((c) => ({
    customer: c,
    dedupeKey: `seg:${c.segment}:${dayKey}`,
    triggeredAtMs: nowMs,
  }));
}

export async function dryRunMarketingAutomation(
  db: PgQueryExecutor,
  automationId: string,
  nowMs = Date.now(),
): Promise<AutomationDryRunResult | null> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM marketing_automations WHERE id = $1',
    [automationId],
  );
  if (!row) return null;
  const auto = mapAutomationRow(row);
  const customers = await listCustomers(db);
  const candidates = await resolveTriggerCandidates(db, auto.triggerEvent, customers, nowMs);

  let eligibleCustomers = 0;
  let skippedCustomers = 0;
  const stepsPreview: AutomationDryRunResult['stepsPreview'] = [];

  for (const cand of candidates.slice(0, 30)) {
    const condOk = auto.conditions.every((cond) => evaluateAutomationCondition(cand.customer, cond));
    if (!condOk) {
      skippedCustomers += 1;
      continue;
    }
    const profile = await getCustomerCommunicationProfile(db, cand.customer.id);
    eligibleCustomers += 1;

    for (const step of auto.steps) {
      let wouldExecute = true;
      let reason: string | undefined;
      if (step.type === 'branch_condition' && step.condition) {
        wouldExecute = evaluateAutomationCondition(cand.customer, step.condition);
        if (!wouldExecute) reason = 'Условие ветвления не выполнено';
      } else if (step.type === 'send_message' && !profile.marketingOptIn) {
        wouldExecute = false;
        reason = 'Гость отписан от маркетинговых рассылок';
      }
      stepsPreview.push({
        customerId: cand.customer.id,
        customerName: cand.customer.name,
        stepId: step.id,
        stepLabel: step.label,
        action: step.type,
        wouldExecute,
        reason,
      });
    }
  }

  return {
    automationId: auto.id,
    matchedCustomers: candidates.length,
    eligibleCustomers,
    skippedCustomers,
    stepsPreview: stepsPreview.slice(0, 60),
  };
}

/**
 * Idempotent per-client automation execution sweep (ARC-103).
 * Worker restarts or repeated sweeps will NEVER re-execute an already-recorded (automation_id, customer_id, trigger_dedupe_key, step_id).
 */
export async function executeAutomationsSweep(
  db: PgDatabase,
  opts?: { automationId?: string; ignoreQuietHours?: boolean; nowMs?: number },
): Promise<{ evaluatedAutomations: number; executedSteps: number; skippedDuplicates: number; stoppedByGoal: number }> {
  const nowMs = opts?.nowMs ?? Date.now();
  const [allAutos, allCustomers, rawProgram] = await Promise.all([
    listMarketingAutomations(db),
    listCustomers(db),
    getAppSetting<BonusProgramConfig>(db, 'bonus_program', INITIAL_BONUS_PROGRAM),
  ]);
  const program = normalizeBonusProgramConfig(rawProgram);
  const targets = opts?.automationId
    ? allAutos.filter((a) => a.id === opts.automationId)
    : allAutos.filter((a) => a.status === 'active');

  let executedSteps = 0;
  let skippedDuplicates = 0;
  let stoppedByGoal = 0;

  for (const auto of targets) {
    const candidates = await resolveTriggerCandidates(db, auto.triggerEvent, allCustomers, nowMs);
    let runsAdded = 0;

    for (const cand of candidates) {
      if (!auto.conditions.every((c) => evaluateAutomationCondition(cand.customer, c))) {
        continue;
      }

      // Check goal stop: if customer placed a new non-cancelled order after trigger time
      if (auto.stopOnGoal === 'order_created' && auto.triggerEvent !== 'order_completed') {
        const goalOrder = await db.queryOne<{ id: string }>(
          `SELECT id FROM orders
           WHERE customer_id = $1 AND COALESCE(is_test, FALSE) = FALSE
             AND status != 'CANCELLED' AND created_at_ms > $2
           LIMIT 1`,
          [cand.customer.id, cand.triggeredAtMs],
        );
        if (goalOrder) {
          stoppedByGoal += 1;
          continue;
        }
      }

      let cumulativeDelayMs = 0;
      let branchAborted = false;

      for (let idx = 0; idx < auto.steps.length; idx += 1) {
        if (branchAborted) break;
        const step = auto.steps[idx]!;
        if (step.type === 'delay') {
          cumulativeDelayMs += Math.max(0, Number(step.delayMinutes ?? 0)) * 60_000;
          continue;
        }

        // Check idempotency key FIRST before doing side effects
        const existingRun = await db.queryOne<{ id: string; status: string }>(
          `SELECT id, status FROM automation_runs
           WHERE automation_id = $1 AND customer_id = $2 AND trigger_dedupe_key = $3 AND step_id = $4`,
          [auto.id, cand.customer.id, cand.dedupeKey, step.id],
        );
        if (existingRun) {
          skippedDuplicates += 1;
          continue;
        }

        const scheduledForMs = cand.triggeredAtMs + cumulativeDelayMs;
        if (scheduledForMs > nowMs) {
          // Schedule for future worker tick without sending yet
          const runId = `arun-${crypto.randomUUID().slice(0, 10)}`;
          await db.query(
            `INSERT INTO automation_runs (
               id, automation_id, customer_id, trigger_dedupe_key, step_id, step_index,
               status, scheduled_for_ms, created_at, created_at_ms
             ) VALUES ($1,$2,$3,$4,$5,$6,'scheduled',$7,$8,$9)
             ON CONFLICT (automation_id, customer_id, trigger_dedupe_key, step_id) DO NOTHING`,
            [runId, auto.id, cand.customer.id, cand.dedupeKey, step.id, idx, scheduledForMs, formatRuDateTime(nowMs), nowMs],
          );
          break;
        }

        if (step.type === 'branch_condition' && step.condition) {
          const passed = evaluateAutomationCondition(cand.customer, step.condition);
          if (!passed) {
            branchAborted = true;
            const runId = `arun-${crypto.randomUUID().slice(0, 10)}`;
            await db.query(
              `INSERT INTO automation_runs (
                 id, automation_id, customer_id, trigger_dedupe_key, step_id, step_index,
                 status, executed_at_ms, error_message, created_at, created_at_ms
               ) VALUES ($1,$2,$3,$4,$5,$6,'skipped',$7,$8,$9,$10)
               ON CONFLICT (automation_id, customer_id, trigger_dedupe_key, step_id) DO NOTHING`,
              [runId, auto.id, cand.customer.id, cand.dedupeKey, step.id, idx, nowMs, 'Ветка не пройдена', formatRuDateTime(nowMs), nowMs],
            );
          }
          continue;
        }

        const runId = `arun-${crypto.randomUUID().slice(0, 10)}`;
        if (step.type === 'grant_bonus' && (step.bonusAmount ?? 0) > 0) {
          // Insert lock row first so even a crash mid-step prevents duplicate bonus
          const ins = await db.query(
            `INSERT INTO automation_runs (
               id, automation_id, customer_id, trigger_dedupe_key, step_id, step_index,
               status, executed_at_ms, created_at, created_at_ms
             ) VALUES ($1,$2,$3,$4,$5,$6,'sent',$7,$8,$9)
             ON CONFLICT (automation_id, customer_id, trigger_dedupe_key, step_id) DO NOTHING
             RETURNING id`,
            [runId, auto.id, cand.customer.id, cand.dedupeKey, step.id, idx, nowMs, formatRuDateTime(nowMs), nowMs],
          );
          if (ins.rows.length === 0) {
            skippedDuplicates += 1;
            continue;
          }
          await executeMassBonusAdjustment(
            db,
            {
              customerIds: [cand.customer.id],
              delta: Math.round(step.bonusAmount ?? 0),
              reason: `Автоматизация «${auto.name}»`,
              actorName: 'Automation Worker',
              expirationDays: Math.max(1, Math.round(step.bonusDays ?? 7)),
              batchId: `auto-${auto.id}-${cand.dedupeKey}`,
            },
            program,
          );
          executedSteps += 1;
          runsAdded += 1;
          continue;
        }

        if (step.type === 'send_message' && step.channel) {
          const rendered = renderTemplate(
            step.messageTemplate || 'Персональное предложение ждёт вас в меню!',
            cand.customer,
            step.promoCode,
          );
          const dispatch = await dispatchCustomerNotification(db, {
            customer: cand.customer,
            channel: step.channel,
            fallbackChannel: step.fallbackChannel,
            category: 'marketing',
            subject: step.subject || auto.name,
            message: rendered,
            promoCode: step.promoCode,
            automationId: auto.id,
            ignoreQuietHours: opts?.ignoreQuietHours,
            nowMs,
          });
          const runStatus: AutomationRunRecord['status'] =
            dispatch.status === 'sent' || dispatch.status === 'delivered'
              ? 'sent'
              : dispatch.status === 'failed'
                ? 'failed'
                : 'skipped';

          const ins = await db.query(
            `INSERT INTO automation_runs (
               id, automation_id, customer_id, trigger_dedupe_key, step_id, step_index,
               status, channel, delivery_id, executed_at_ms, error_message, created_at, created_at_ms
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
             ON CONFLICT (automation_id, customer_id, trigger_dedupe_key, step_id) DO NOTHING
             RETURNING id`,
            [
              runId,
              auto.id,
              cand.customer.id,
              cand.dedupeKey,
              step.id,
              idx,
              runStatus,
              dispatch.usedChannel,
              dispatch.providerMessageId ?? null,
              nowMs,
              dispatch.errorMessage.slice(0, 300),
              formatRuDateTime(nowMs),
              nowMs,
            ],
          );
          if (ins.rows.length > 0) {
            executedSteps += 1;
            runsAdded += 1;
          } else {
            skippedDuplicates += 1;
          }
        }
      }
    }

    if (runsAdded > 0) {
      await db.query(
        `UPDATE marketing_automations SET runs_count = runs_count + $1, updated_at = $2 WHERE id = $3`,
        [runsAdded, new Date(nowMs).toISOString(), auto.id],
      );
    }
  }

  return {
    evaluatedAutomations: targets.length,
    executedSteps,
    skippedDuplicates,
    stoppedByGoal,
  };
}

// ============================================================================
// ARC-104: STOREFRONT PERSONAL OFFERS & DISMISSAL API
// ============================================================================

export async function dismissStorefrontOffer(
  db: PgDatabase,
  identityKey: string,
  offerKey: string,
): Promise<{ dismissed: boolean }> {
  const nowMs = Date.now();
  await db.query(
    `INSERT INTO customer_offer_dismissals (id, identity_key, offer_key, dismissed_at, dismissed_at_ms)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (identity_key, offer_key) DO NOTHING`,
    [`odis-${crypto.randomUUID().slice(0, 10)}`, identityKey, offerKey, formatRuDateTime(nowMs), nowMs],
  );
  return { dismissed: true };
}

export async function getStorefrontPersonalOffers(
  db: PgQueryExecutor,
  input: {
    customerId?: string | null;
    phoneDigits?: string;
    guestSessionKey?: string;
    branchId?: string;
    cartSubtotal?: number;
    nowMs?: number;
  },
): Promise<StorefrontPersonalOffersResponse> {
  const nowMs = input.nowMs ?? Date.now();
  const cartSubtotal = Math.max(0, Math.round(input.cartSubtotal ?? 0));
  const digits = normalizePhoneDigits(input.phoneDigits ?? '');
  const identityKey = input.customerId
    ? `cid:${input.customerId}`
    : digits
      ? `phone:${digits}`
      : input.guestSessionKey
        ? `guest:${input.guestSessionKey}`
        : 'anonymous';

  const [promos, policy, dismissalsRes, personalCodesRes, inboxMessages, profile] = await Promise.all([
    listPromotions(db),
    getPersonalOfferPolicy(db),
    db.query<{ offer_key: string }>(
      `SELECT offer_key FROM customer_offer_dismissals WHERE identity_key = $1`,
      [identityKey],
    ),
    input.customerId
      ? db.query<Record<string, unknown>>(
          `SELECT * FROM promo_codes WHERE assigned_customer_id = $1 AND status = 'active' ORDER BY created_at_ms DESC LIMIT 10`,
          [input.customerId],
        )
      : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
    input.customerId ? listCustomerCabinetNotifications(db, input.customerId, 20) : Promise.resolve([]),
    input.customerId ? getCustomerCommunicationProfile(db, input.customerId) : Promise.resolve(null),
  ]);

  const dismissedSet = new Set(dismissalsRes.rows.map((r) => String(r.offer_key)));
  const offers: StorefrontPersonalOfferCard[] = [];

  // 1. Personal assigned promo codes
  for (const row of personalCodesRes.rows) {
    const code = String(row.code);
    const offerKey = `code:${code}`;
    if (dismissedSet.has(offerKey)) continue;
    const promo = promos.find((p) => p.id === String(row.promotion_id));
    offers.push({
      offerKey,
      kind: 'personal_code',
      title: promo?.title || `Ваш персональный промокод ${code}`,
      description: promo?.description || 'Доступен только в вашем личном кабинете.',
      badge: 'Персонально',
      promoCode: code,
      promotionId: String(row.promotion_id),
      priority: 120,
      eligibleNow: true,
      expiresAt: row.expires_at ? String(row.expires_at) : undefined,
      deepLinkPath: `/?promo=${encodeURIComponent(code)}`,
    });
  }

  // 2. First-order & Birthday personal offers (ARC-100)
  if (policy.firstOrderEnabled && !dismissedSet.has('personal:first_order')) {
    const check = await checkPersonalOfferEligibility(db, {
      offerType: 'first_order',
      customerId: input.customerId,
      phoneDigits: digits,
      nowMs,
    });
    if (check.eligible || !input.customerId) {
      const linkedPromo = policy.firstOrderPromotionId
        ? promos.find((p) => p.id === policy.firstOrderPromotionId)
        : undefined;
      offers.push({
        offerKey: 'personal:first_order',
        kind: 'personal_first_order',
        title: linkedPromo?.title || 'Скидка на первый заказ',
        description: check.eligible
          ? 'Доступно для вашего первого заказа — подтвердите оформление в корзине.'
          : check.reason || 'Авторизуйтесь по номеру телефона, чтобы активировать предложение.',
        badge: 'Первый заказ',
        promoCode: linkedPromo?.code,
        promotionId: linkedPromo?.id,
        priority: 110,
        eligibleNow: check.eligible,
      });
    }
  }

  if (policy.birthdayEnabled && input.customerId && !dismissedSet.has('personal:birthday')) {
    const check = await checkPersonalOfferEligibility(db, {
      offerType: 'birthday',
      customerId: input.customerId,
      phoneDigits: digits,
      nowMs,
    });
    if (check.eligible) {
      const linkedPromo = policy.birthdayPromotionId
        ? promos.find((p) => p.id === policy.birthdayPromotionId)
        : undefined;
      offers.push({
        offerKey: 'personal:birthday',
        kind: 'personal_birthday',
        title: linkedPromo?.title || 'Подарок ко дню рождения',
        description: `Действует за ${policy.birthdayDaysBefore} дн. до и ${policy.birthdayDaysAfter} дн. после даты рождения.`,
        badge: 'День рождения',
        promoCode: linkedPromo?.code,
        promotionId: linkedPromo?.id,
        priority: 115,
        eligibleNow: true,
      });
    }
  }

  // 3. Public visible promotions with progress bars
  for (const promo of promos) {
    if (!isPromotionPubliclyVisible(promo)) continue;
    if (input.branchId && promo.branchIds.length > 0 && !promo.branchIds.includes(input.branchId)) continue;
    const offerKey = `promo:${promo.id}`;
    if (dismissedSet.has(offerKey)) continue;

    const target = Math.max(0, Math.round(promo.minSubtotal ?? 0));
    const remaining = Math.max(0, target - cartSubtotal);
    const eligibleNow = target <= 0 || cartSubtotal >= target;
    offers.push({
      offerKey,
      kind: 'promotion',
      title: promo.title,
      description:
        promo.description ||
        (promo.code ? `Активируйте промокод ${promo.code} в корзине.` : 'Применяется автоматически при соблюдении условий.'),
      badge: promo.mechanic === 'gift_from_amount' ? 'Подарок' : promo.code ? `Код ${promo.code}` : 'Акция',
      promoCode: promo.code,
      promotionId: promo.id,
      priority: promo.priority ?? 50,
      eligibleNow,
      progress:
        target > 0
          ? {
              current: Math.min(cartSubtotal, target),
              target,
              percent: Math.min(100, Math.round((cartSubtotal / target) * 100)),
              hint: eligibleNow
                ? 'Условие минимальной суммы выполнено!'
                : `Добавьте ещё на ${remaining.toLocaleString('ru-RU')} ₽ для активации`,
            }
          : undefined,
      expiresAt: promo.endsAt,
      deepLinkPath: promo.code ? `/?promo=${encodeURIComponent(promo.code)}` : undefined,
    });
  }

  offers.sort((a, b) => Number(b.eligibleNow) - Number(a.eligibleNow) || b.priority - a.priority);

  return {
    offers,
    inboxUnreadCount: inboxMessages.filter((m) => !m.readAt).length,
    inboxMessages,
    marketingOptIn: profile?.marketingOptIn ?? true,
  };
}
