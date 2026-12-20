import type { Express } from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { requireAuth, requirePermission, type AuthenticatedRequest } from '../../auth.ts';
import { sendApiError } from '../../core/apiErrors.ts';
import { ModifierAiSuggestSchema, PromotionAiSuggestSchema } from '../../core/contracts.ts';
import { assertModuleEntitled } from '../../core/licensing.ts';
import { sanitizeString } from '../../core/sanitize.ts';
import { parseZodOrRespond } from '../../core/validation.ts';
import { getDb } from '../../db.ts';
import type { ModifierAiSuggestionResult, PromotionAiDraftResult } from '../../../types/domain.ts';

export function registerAiRoutes(app: Express): void {
  app.post('/api/ai/strategy', requireAuth, requirePermission('ai.use'), async (req, res) => {
    try {
      const db = await getDb();
      const entitlement = await assertModuleEntitled(db, 'ai_gateway');
      if (!entitlement.allowed) {
        sendApiError(req, res, {
          status: 402,
          code: entitlement.code,
          category: 'business',
          message: entitlement.message,
          context: { moduleKey: entitlement.moduleKey },
        });
        return;
      }
    } catch (err) {
      console.error('AI entitlement check failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'ENTITLEMENT_CHECK_FAILED',
        category: 'internal',
        message: 'Не удалось проверить лицензию модуля AI Gateway.',
      });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(503).json({
        error: 'Ключ GEMINI_API_KEY не настроен в панели Settings > Secrets. Добавьте API-ключ для запуска глубокого ИИ-анализа.',
      });
      return;
    }

    const question = sanitizeString(req.body?.question, 2000);
    const contextSnapshot = req.body?.contextSnapshot;
    const preferredModel = req.body?.model === 'gemini-4-carbon' ? 'gemini-4-carbon' : 'gemini-4-hydrogen';

    if (!question) {
      res.status(400).json({ error: 'Введите вопрос для анализа.' });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const systemInstruction = [
        'Ты — старший операционный и маркетинговый аналитик сети доставки еды на платформе RESTAVO.',
        'Анализируй переданные реальные показатели филиалов, SLA кухни, структуру меню, маржинальность акций и RFM-сегменты гостей.',
        'Отвечай строго на русском языке, структурированно, с конкретными цифрами, формулами расчёта и 3–5 практическими шагами для владельца ресторана.',
        'Не выдумывай несуществующие данные — опирайся только на переданный снимок сети.',
      ].join(' ');

      const prompt = `Снимок данных сети ресторанов (JSON):\n${JSON.stringify(contextSnapshot ?? {}, null, 2)}\n\nЗапрос владельца:\n${question}`;

      const response = await ai.models.generateContent({
        model: preferredModel,
        contents: prompt,
        config: {
          systemInstruction,
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.HIGH,
          },
        },
      });

      res.json({
        answer: response.text ?? 'Модель не вернула текстовый ответ.',
        model: preferredModel,
        thinkingLevel: 'HIGH',
        generatedAt: new Date().toISOString(),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Неизвестная ошибка обращения к Gemini API';
      const status =
        message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
          ? 429
          : message.includes('403') || message.includes('PERMISSION_DENIED') || message.includes('API_KEY_INVALID')
            ? 403
            : 500;
      res.status(status).json({
        error:
          status === 429
            ? 'Превышен лимит квоты для выбранной модели. Попробуйте базовую модель или подключите платный ключ в Settings > Secrets.'
            : status === 403
              ? 'API-ключ отклонен или не имеет прав доступа. Проверьте ключ в панели Settings > Secrets.'
              : `Ошибка анализа: ${message}`,
      });
    }
  });

  // Chapter 18 (ARC-081): AI modifier options & nutrition delta suggestion via server-side Gemini SDK
  app.post(
    '/api/ai/modifiers/suggest',
    requireAuth,
    requirePermission('ai.use'),
    async (req, res) => {
      const parsed = parseZodOrRespond(ModifierAiSuggestSchema, req.body, req, res);
      if (!parsed.ok) return;

      try {
        const db = await getDb();
        const entitlement = await assertModuleEntitled(db, 'ai_gateway');
        if (!entitlement.allowed) {
          sendApiError(req, res, {
            status: 402,
            code: entitlement.code,
            category: 'business',
            message: entitlement.message,
            context: { moduleKey: entitlement.moduleKey },
          });
          return;
        }
      } catch (err) {
        console.error('AI modifier suggest entitlement check failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'ENTITLEMENT_CHECK_FAILED',
          category: 'internal',
          message: 'Не удалось проверить лицензию модуля AI Gateway.',
        });
        return;
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        sendApiError(req, res, {
          status: 503,
          code: 'AI_API_KEY_NOT_CONFIGURED',
          category: 'internal',
          message:
            'Ключ GEMINI_API_KEY не настроен в панели Settings > Secrets. Добавьте API-ключ для генерации модификаторов и КБЖУ.',
        });
        return;
      }

      const model = 'gemini-4-hydrogen';
      try {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const prompt = [
          `Режим: ${parsed.data.mode === 'estimate_nutrition' ? 'оценка дельт веса и КБЖУ для опций модификаторов' : 'предложение группы модификаторов с ценами и КБЖУ'}.`,
          `Блюдо / группа: ${parsed.data.dishName}`,
          parsed.data.categoryName ? `Категория: ${parsed.data.categoryName}` : '',
          parsed.data.ingredients ? `Состав: ${parsed.data.ingredients}` : '',
          parsed.data.existingGroupNames.length > 0
            ? `Уже существующие группы (не дублируй): ${parsed.data.existingGroupNames.join(', ')}`
            : '',
          'Верни 4–6 практичных опций для доставки еды на русском языке с реалистичными доплатами в рублях, дельтой веса (г), ккал, белков, жиров, углеводов и аллергенами.',
        ]
          .filter(Boolean)
          .join('\n');

        const response = await ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            systemInstruction:
              'Ты — бренд-шеф и технолог сети доставки еды. Возвращай строго валидный JSON по схеме с точными реалистичными ресторанными модификаторами и расчётом веса/КБЖУ на русском языке.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                suggestedGroupName: { type: Type.STRING },
                suggestedType: {
                  type: Type.STRING,
                  enum: ['single_required', 'single_optional', 'multi', 'quantity', 'exclude'],
                },
                minSelect: { type: Type.INTEGER },
                maxSelect: { type: Type.INTEGER },
                freeUnitsIncluded: { type: Type.INTEGER },
                rationale: { type: Type.STRING },
                options: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      name: { type: Type.STRING },
                      priceMode: { type: Type.STRING, enum: ['delta', 'override', 'free'] },
                      priceValue: { type: Type.NUMBER },
                      weightDelta: { type: Type.NUMBER },
                      kcalDelta: { type: Type.NUMBER },
                      proteinDelta: { type: Type.NUMBER },
                      fatDelta: { type: Type.NUMBER },
                      carbsDelta: { type: Type.NUMBER },
                      allergensDelta: { type: Type.ARRAY, items: { type: Type.STRING } },
                      maxQty: { type: Type.INTEGER },
                    },
                    required: [
                      'name',
                      'priceMode',
                      'priceValue',
                      'weightDelta',
                      'kcalDelta',
                      'proteinDelta',
                      'fatDelta',
                      'carbsDelta',
                      'allergensDelta',
                    ],
                  },
                },
              },
              required: [
                'suggestedGroupName',
                'suggestedType',
                'minSelect',
                'maxSelect',
                'freeUnitsIncluded',
                'rationale',
                'options',
              ],
            },
          },
        });

        const rawJson = (response.text ?? '').trim();
        if (!rawJson) {
          throw new Error('Модель вернула пустой JSON-ответ.');
        }
        const parsedJson = JSON.parse(rawJson) as Omit<
          ModifierAiSuggestionResult,
          'model' | 'generatedAt'
        >;

        const suggestion: ModifierAiSuggestionResult = {
          ...parsedJson,
          model,
          generatedAt: new Date().toISOString(),
        };
        res.json({ suggestion });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Неизвестная ошибка обращения к Gemini API';
        const status =
          message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
            ? 429
            : message.includes('403') || message.includes('PERMISSION_DENIED') || message.includes('API_KEY_INVALID')
              ? 403
              : 500;
        sendApiError(req, res, {
          status,
          code: status === 429 ? 'AI_QUOTA_EXCEEDED' : status === 403 ? 'AI_KEY_FORBIDDEN' : 'AI_MODIFIER_SUGGEST_FAILED',
          category: status === 429 ? 'rate_limit' : status === 403 ? 'auth' : 'internal',
          message:
            status === 429
              ? 'Превышен лимит квоты Gemini API. Проверьте ключ в панели Settings > Secrets.'
              : status === 403
                ? 'API-ключ отклонён. Проверьте ключ в панели Settings > Secrets.'
                : `Ошибка подбора модификаторов: ${message}`,
        });
      }
    },
  );

  // Chapter 19 (ARC-091..099): AI promotion draft generator via server-side Gemini SDK (manual admin confirmation required)
  app.post(
    '/api/ai/promotions/suggest',
    requireAuth,
    requirePermission('ai.use'),
    async (req, res) => {
      const parsed = parseZodOrRespond(PromotionAiSuggestSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;

      try {
        const db = await getDb();
        const entitlement = await assertModuleEntitled(db, 'ai_gateway');
        if (!entitlement.allowed) {
          sendApiError(req, res, {
            status: 402,
            code: entitlement.code,
            category: 'business',
            message: entitlement.message,
            context: { moduleKey: entitlement.moduleKey },
          });
          return;
        }
      } catch (err) {
        console.error('AI promotion suggest entitlement check failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'ENTITLEMENT_CHECK_FAILED',
          category: 'internal',
          message: 'Не удалось проверить лицензию модуля AI Gateway.',
        });
        return;
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        sendApiError(req, res, {
          status: 503,
          code: 'AI_API_KEY_NOT_CONFIGURED',
          category: 'internal',
          message:
            'Ключ GEMINI_API_KEY не настроен в панели Settings > Secrets. Добавьте API-ключ для генерации черновика акции.',
        });
        return;
      }

      const model = 'gemini-4-hydrogen';
      try {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const prompt = [
          `Бриф маркетолога: ${parsed.data.brief}`,
          parsed.data.branchNames.length > 0 ? `Филиалы: ${parsed.data.branchNames.join(', ')}` : '',
          parsed.data.categoryNames.length > 0
            ? `Категории меню: ${parsed.data.categoryNames.join(', ')}`
            : '',
          typeof parsed.data.averageCheckRub === 'number'
            ? `Средний чек: ${parsed.data.averageCheckRub} ₽`
            : '',
          `Потолок маржинальности скидки: не более ${parsed.data.maxMarginDiscountPercent}%.`,
          'Собери безопасный, прибыльный черновик акции для конструктора RESTAVO (с понятным названием, механикой, порогом чека, расписанием, группой совместимости и предупреждениями по марже).',
        ]
          .filter(Boolean)
          .join('\n');

        const response = await ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            systemInstruction:
              'Ты — директор по маркетингу и юнит-экономике сети доставки еды. Возвращай строго валидный JSON по схеме на русском языке. Не превышай заданный потолок маржи.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                mechanic: {
                  type: Type.STRING,
                  enum: [
                    'percent_discount',
                    'fixed_discount',
                    'pickup_discount',
                    'gift_from_amount',
                    'n_plus_one',
                    'first_order',
                    'birthday',
                    'happy_hours',
                    'free_delivery',
                    'combo_fixed',
                    'double_cashback',
                    'partner_promo',
                  ],
                },
                visibility: { type: Type.STRING, enum: ['public', 'private'] },
                value: { type: Type.NUMBER },
                minSubtotal: { type: Type.NUMBER },
                fulfillment: { type: Type.STRING, enum: ['all', 'delivery', 'pickup'] },
                stacking: { type: Type.STRING, enum: ['exclusive', 'stackable', 'best_for_guest'] },
                discountBase: { type: Type.STRING, enum: ['original', 'after_previous'] },
                compatibilityGroup: { type: Type.STRING },
                code: { type: Type.STRING },
                daysOfWeek: { type: Type.ARRAY, items: { type: Type.INTEGER } },
                timeFrom: { type: Type.STRING },
                timeTo: { type: Type.STRING },
                rfmSegments: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.STRING,
                    enum: ['vip', 'loyal', 'active', 'new', 'cooling', 'sleeping', 'lost', 'birthday_week'],
                  },
                },
                rationale: { type: Type.STRING },
                warnings: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: [
                'title',
                'mechanic',
                'visibility',
                'value',
                'minSubtotal',
                'fulfillment',
                'stacking',
                'discountBase',
                'compatibilityGroup',
                'daysOfWeek',
                'rfmSegments',
                'rationale',
                'warnings',
              ],
            },
          },
        });

        const rawJson = (response.text ?? '').trim();
        if (!rawJson) {
          throw new Error('Модель вернула пустой JSON-ответ.');
        }
        const parsedJson = JSON.parse(rawJson) as Omit<
          PromotionAiDraftResult,
          'model' | 'generatedAt'
        >;

        const draft: PromotionAiDraftResult = {
          ...parsedJson,
          code: parsedJson.code?.trim() ? parsedJson.code.trim().toUpperCase() : undefined,
          timeFrom: parsedJson.timeFrom?.trim() || undefined,
          timeTo: parsedJson.timeTo?.trim() || undefined,
          model,
          generatedAt: new Date().toISOString(),
        };
        res.json({ draft });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Неизвестная ошибка обращения к Gemini API';
        const status =
          message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
            ? 429
            : message.includes('403') || message.includes('PERMISSION_DENIED') || message.includes('API_KEY_INVALID')
              ? 403
              : 500;
        sendApiError(req, res, {
          status,
          code: status === 429 ? 'AI_QUOTA_EXCEEDED' : status === 403 ? 'AI_KEY_FORBIDDEN' : 'AI_PROMOTION_SUGGEST_FAILED',
          category: status === 429 ? 'rate_limit' : status === 403 ? 'auth' : 'internal',
          message:
            status === 429
              ? 'Превышен лимит квоты Gemini API. Проверьте ключ в панели Settings > Secrets.'
              : status === 403
                ? 'API-ключ отклонён. Проверьте ключ в панели Settings > Secrets.'
                : `Ошибка генерации черновика акции: ${message}`,
        });
      }
    },
  );

  // ---------------- CHAPTER 26 (ARC-030, ARC-140): LICENSED AI GATEWAY WITH REAL PATCH APPLY & UNDO ----------------
  app.get('/api/admin/ai/runs', requireAuth, async (_req, res) => {
    try {
      const db = await getDb();
      const { rows } = await db.query<{
        id: string;
        task_type: string;
        entity_type: string;
        entity_id: string;
        model: string;
        prompt_summary: string;
        status: string;
        patch_json: Record<string, unknown>;
        previous_snapshot_json: Record<string, unknown> | null;
        actor_name: string;
        created_at: string;
        applied_at: string | null;
        undone_at: string | null;
      }>('SELECT * FROM ai_gateway_runs ORDER BY created_at DESC LIMIT 50');

      res.json({
        runs: rows.map((r) => ({
          id: r.id,
          taskType: r.task_type,
          entityType: r.entity_type,
          entityId: r.entity_id,
          model: r.model,
          promptSummary: r.prompt_summary,
          status: r.status,
          patch: r.patch_json,
          previousSnapshot: r.previous_snapshot_json,
          actorName: r.actor_name,
          createdAt: r.created_at,
          appliedAt: r.applied_at,
          undoneAt: r.undone_at,
        })),
      });
    } catch (err) {
      console.error('List AI gateway runs failed:', err);
      res.status(500).json({ error: 'Не удалось загрузить историю запусков AI Gateway.' });
    }
  });

  app.post('/api/admin/ai/propose-patch', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = await getDb();
      const entityType = req.body?.entityType === 'page' ? 'page' : 'product';
      const entityId = String(req.body?.entityId ?? '').trim();
      const instruction = String(req.body?.instruction ?? 'Улучшить текст для витрины и SEO').trim().slice(0, 400);
      if (!entityId) {
        sendApiError(req, res, { status: 400, code: 'AI_ENTITY_REQUIRED', category: 'validation', message: 'Укажите entityId.' });
        return;
      }

      let patch: Record<string, unknown> = {};
      let model = 'gemini-4-hydrogen';

      if (entityType === 'product') {
        const prod = await db.queryOne<{ id: string; name: string; short_description: string; ingredients: string }>(
          'SELECT id, name, short_description, ingredients FROM products WHERE id = $1',
          [entityId],
        );
        if (!prod) {
          sendApiError(req, res, { status: 404, code: 'PRODUCT_NOT_FOUND', category: 'not_found', message: 'Блюдо не найдено.' });
          return;
        }
        const apiKey = process.env.GEMINI_API_KEY?.trim();
        if (apiKey) {
          try {
            const ai = new GoogleGenAI({ apiKey });
            const resp = await ai.models.generateContent({
              model,
              contents: `Блюдо: ${prod.name}. Текущее описание: ${prod.short_description}. Состав: ${prod.ingredients}. Задача: ${instruction}. Верни JSON {"shortDescription": "..."} на русском языке, до 160 символов.`,
              config: { responseMimeType: 'application/json' },
            });
            const parsed = JSON.parse(resp.text || '{}') as { shortDescription?: string };
            if (parsed.shortDescription) {
              patch = { shortDescription: String(parsed.shortDescription).slice(0, 220) };
            }
          } catch {
            // Fallback below
          }
        }
        if (Object.keys(patch).length === 0) {
          model = 'restavo-deterministic-copy';
          patch = {
            shortDescription: `${prod.name} — свежеприготовленное блюдо (${prod.ingredients ? prod.ingredients.slice(0, 90) : 'отборные ингредиенты'}).`.slice(0, 200),
          };
        }
      } else {
        const pg = await db.queryOne<{ id: string; title: string; seo_title: string; seo_description: string }>(
          'SELECT id, title, seo_title, seo_description FROM content_pages WHERE id = $1',
          [entityId],
        );
        if (!pg) {
          sendApiError(req, res, { status: 404, code: 'PAGE_NOT_FOUND', category: 'not_found', message: 'Страница не найдена.' });
          return;
        }
        model = 'restavo-deterministic-seo';
        patch = {
          seoTitle: `${pg.title} — доставка и условия | RESTAVO`.slice(0, 70),
          seoDescription: `Актуальная информация: ${pg.title}. Быстрая доставка и удобный онлайн-заказ.`.slice(0, 155),
        };
      }

      const id = `airun-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const nowIso = new Date().toISOString();
      const actorName = req.principal?.name ?? 'Администратор';

      await db.query(
        `INSERT INTO ai_gateway_runs
         (id, task_type, entity_type, entity_id, model, prompt_summary, status, patch_json, actor_name, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'proposed', $7::jsonb, $8, $9)`,
        [
          id,
          entityType === 'product' ? 'catalog_copy' : 'seo_optimize',
          entityType,
          entityId,
          model,
          instruction,
          JSON.stringify(patch),
          actorName,
          nowIso,
        ],
      );

      res.status(201).json({
        run: {
          id,
          taskType: entityType === 'product' ? 'catalog_copy' : 'seo_optimize',
          entityType,
          entityId,
          model,
          promptSummary: instruction,
          status: 'proposed',
          patch,
          previousSnapshot: null,
          actorName,
          createdAt: nowIso,
          appliedAt: null,
          undoneAt: null,
        },
      });
    } catch (err) {
      console.error('AI propose patch failed:', err);
      res.status(500).json({ error: 'Не удалось сформировать AI-патч.' });
    }
  });

  app.post('/api/admin/ai/runs/:id/apply', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = await getDb();
      const runId = String(req.params.id ?? '').trim();
      const run = await db.queryOne<{
        id: string;
        entity_type: string;
        entity_id: string;
        status: string;
        patch_json: Record<string, unknown>;
      }>('SELECT id, entity_type, entity_id, status, patch_json FROM ai_gateway_runs WHERE id = $1', [runId]);

      if (!run) {
        sendApiError(req, res, { status: 404, code: 'AI_RUN_NOT_FOUND', category: 'not_found', message: 'AI-запуск не найден.' });
        return;
      }
      if (run.status !== 'proposed' && run.status !== 'undone') {
        sendApiError(req, res, { status: 409, code: 'AI_RUN_ALREADY_APPLIED', category: 'conflict', message: 'Патч уже применён.' });
        return;
      }

      const nowIso = new Date().toISOString();
      let prevSnapshot: Record<string, unknown> = {};

      if (run.entity_type === 'product') {
        const cur = await db.queryOne<{ short_description: string; full_description: string }>(
          'SELECT short_description, full_description FROM products WHERE id = $1',
          [run.entity_id],
        );
        if (!cur) {
          sendApiError(req, res, { status: 404, code: 'PRODUCT_NOT_FOUND', category: 'not_found', message: 'Целевое блюдо не найдено.' });
          return;
        }
        prevSnapshot = { shortDescription: cur.short_description, fullDescription: cur.full_description };
        const nextShort = typeof run.patch_json.shortDescription === 'string' ? run.patch_json.shortDescription : cur.short_description;
        const nextFull = typeof run.patch_json.fullDescription === 'string' ? run.patch_json.fullDescription : cur.full_description;
        await db.query(
          'UPDATE products SET short_description = $1, full_description = $2, revision = revision + 1 WHERE id = $3',
          [nextShort, nextFull, run.entity_id],
        );
      } else if (run.entity_type === 'page') {
        const cur = await db.queryOne<{ seo_title: string; seo_description: string }>(
          'SELECT seo_title, seo_description FROM content_pages WHERE id = $1',
          [run.entity_id],
        );
        if (!cur) {
          sendApiError(req, res, { status: 404, code: 'PAGE_NOT_FOUND', category: 'not_found', message: 'Целевая страница не найдена.' });
          return;
        }
        prevSnapshot = { seoTitle: cur.seo_title, seoDescription: cur.seo_description };
        const nextSeoTitle = typeof run.patch_json.seoTitle === 'string' ? run.patch_json.seoTitle : cur.seo_title;
        const nextSeoDesc = typeof run.patch_json.seoDescription === 'string' ? run.patch_json.seoDescription : cur.seo_description;
        await db.query(
          'UPDATE content_pages SET seo_title = $1, seo_description = $2, updated_at = $3 WHERE id = $4',
          [nextSeoTitle, nextSeoDesc, nowIso, run.entity_id],
        );
      }

      await db.query(
        `UPDATE ai_gateway_runs SET status = 'applied', previous_snapshot_json = $1::jsonb, applied_at = $2 WHERE id = $3`,
        [JSON.stringify(prevSnapshot), nowIso, runId],
      );

      res.json({ ok: true, id: runId, status: 'applied', previousSnapshot: prevSnapshot, appliedAt: nowIso });
    } catch (err) {
      console.error('AI apply patch failed:', err);
      res.status(500).json({ error: 'Не удалось применить AI-патч.' });
    }
  });

  app.post('/api/admin/ai/runs/:id/undo', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = await getDb();
      const runId = String(req.params.id ?? '').trim();
      const run = await db.queryOne<{
        id: string;
        entity_type: string;
        entity_id: string;
        status: string;
        previous_snapshot_json: Record<string, unknown> | null;
      }>('SELECT id, entity_type, entity_id, status, previous_snapshot_json FROM ai_gateway_runs WHERE id = $1', [runId]);

      if (!run || run.status !== 'applied' || !run.previous_snapshot_json) {
        sendApiError(req, res, { status: 409, code: 'AI_UNDO_UNAVAILABLE', category: 'conflict', message: 'Откат доступен только для применённого патча.' });
        return;
      }

      const nowIso = new Date().toISOString();
      if (run.entity_type === 'product') {
        await db.query(
          'UPDATE products SET short_description = $1, full_description = $2, revision = revision + 1 WHERE id = $3',
          [
            String(run.previous_snapshot_json.shortDescription ?? ''),
            String(run.previous_snapshot_json.fullDescription ?? ''),
            run.entity_id,
          ],
        );
      } else if (run.entity_type === 'page') {
        await db.query(
          'UPDATE content_pages SET seo_title = $1, seo_description = $2, updated_at = $3 WHERE id = $4',
          [
            String(run.previous_snapshot_json.seoTitle ?? ''),
            String(run.previous_snapshot_json.seoDescription ?? ''),
            nowIso,
            run.entity_id,
          ],
        );
      }

      await db.query(`UPDATE ai_gateway_runs SET status = 'undone', undone_at = $1 WHERE id = $2`, [nowIso, runId]);
      res.json({ ok: true, id: runId, status: 'undone', undoneAt: nowIso });
    } catch (err) {
      console.error('AI undo patch failed:', err);
      res.status(500).json({ error: 'Не удалось откатить AI-патч.' });
    }
  });
}
