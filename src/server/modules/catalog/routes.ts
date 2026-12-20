import type { Express } from 'express';
import {
  extractClientMeta,
  requireAuth,
  requirePermission,
  type AuthenticatedRequest,
} from '../../auth.ts';
import {
  computeRecordDiff,
  formatRevisionEtag,
  parseExpectedRevision,
  sendApiError,
} from '../../core/apiErrors.ts';
import {
  BulkProductOperationSchema,
  CatalogCollectionCreateSchema,
  CatalogCollectionPatchSchema,
  CatalogCollectionPreviewSchema,
  CatalogImportRequestSchema,
  CatalogRecommendationsConfigPutSchema,
  CatalogSortingConfigPutSchema,
  CatalogYmlFeedConfigPutSchema,
  CategoryGovernedDeleteSchema,
  ModifierDisplaySettingsPutSchema,
  ModifierGroupCreateSchema,
  ModifierGroupDeleteSchema,
  ModifierGroupDuplicateSchema,
  ModifierGroupPatchSchema,
  ModifierGroupReorderSchema,
  ModifierSimulateSchema,
  ProductPatchSchema,
} from '../../core/contracts.ts';
import {
  createCatalogCollection,
  deleteCatalogCollection,
  getCatalogSortingConfig,
  getRecommendationsConfig,
  listCatalogCollections,
  listProductPopularityStats,
  previewCatalogCollection,
  recalculateProductPopularity,
  resolveRecommendations,
  saveCatalogSortingConfig,
  saveRecommendationsConfig,
  updateCatalogCollection,
} from '../../core/catalogMerchandisingEngine.ts';
import {
  deleteCategoryGoverned,
  deleteProductGoverned,
  executeBulkProductOperation,
  executeCatalogImport,
  exportCatalog,
  getCategoryDependencies,
  getProductDependencies,
  getYmlFeedConfigView,
  listCatalogImportJobs,
  previewBulkProductOperation,
  previewCatalogImport,
  saveYmlFeedConfig,
  verifyYmlFeedAccess,
} from '../../core/catalogOperationsEngine.ts';
import {
  ModifierManagerError,
  createModifierGroup,
  deleteModifierGroupGoverned,
  duplicateModifierGroup,
  getModifierDisplaySettings,
  getModifierGroupDependencies,
  listModifierGroupsWithUsage,
  reorderModifierGroups,
  saveModifierDisplaySettings,
  simulateModifiersServer,
  updateModifierGroup,
} from '../../core/modifierManagerEngine.ts';
import { recordSecurityAnomaly } from '../../core/defenseInDepth.ts';
import { assertEntitlementLimit } from '../../core/licensing.ts';
import { canAccessBranch, hasEffectivePermission } from '../../core/rbac.ts';
import { sanitizeString } from '../../core/sanitize.ts';
import {
  paginateAndSort,
  PaginationQuerySchema,
  parseZodOrRespond,
} from '../../core/validation.ts';
import { dispatchPendingOutbox } from '../../core/workerRunner.ts';
import {
  getDb,
  getProductById,
  listProducts,
  replaceCategories,
  replaceModifierGroups,
  replaceProducts,
  updateProductWithRevision,
} from '../../db.ts';
import { sseHub } from '../../sseHub.ts';
import { diagnoseModifierGroupConfig } from '../../../utils/commerceEngine.ts';
import type {
  CatalogIoFormat,
  Category,
  ModifierGroup,
  Product,
  RecommendationKind,
} from '../../../types/domain.ts';

export function registerCatalogRoutes(app: Express): void {
  app.get('/api/admin/products', requireAuth, requirePermission('catalog.read'), async (req, res) => {
    try {
      const parsedQuery = parseZodOrRespond(PaginationQuerySchema, req.query, req, res);
      if (!parsedQuery.ok) return;

      const db = await getDb();
      let products = await listProducts(db);

      const categoryId = sanitizeString(req.query.categoryId, 80);
      if (categoryId && categoryId !== 'all') {
        products = products.filter((p) => p.categoryId === categoryId);
      }

      if (req.query.inStock === 'true' || req.query.inStock === 'false') {
        const wantInStock = req.query.inStock === 'true';
        products = products.filter((p) => p.inStock === wantInStock);
      }

      if (parsedQuery.data.q) {
        const needle = parsedQuery.data.q.toLowerCase();
        products = products.filter(
          (p) =>
            p.name.toLowerCase().includes(needle) ||
            p.slug.toLowerCase().includes(needle) ||
            p.ingredients.toLowerCase().includes(needle),
        );
      }

      const page = paginateAndSort(
        products,
        parsedQuery.data,
        {
          name: (a, b) => a.name.localeCompare(b.name, 'ru'),
          price: (a, b) => a.price - b.price,
          weightGrams: (a, b) => a.weightGrams - b.weightGrams,
          revision: (a, b) => (a.revision ?? 1) - (b.revision ?? 1),
        },
        'name',
      );
      res.json(page);
    } catch (err) {
      console.error('Admin products list failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'PRODUCTS_LIST_FAILED',
        category: 'internal',
        message: 'Не удалось загрузить каталог блюд.',
      });
    }
  });

  app.get('/api/admin/products/:id', requireAuth, requirePermission('catalog.read'), async (req, res) => {
    try {
      const db = await getDb();
      const id = sanitizeString(req.params.id, 64);
      const product = await getProductById(db, id);
      if (!product) {
        sendApiError(req, res, {
          status: 404,
          code: 'PRODUCT_NOT_FOUND',
          category: 'not_found',
          message: 'Блюдо не найдено.',
        });
        return;
      }
      res.setHeader('ETag', formatRevisionEtag(product.revision ?? 1));
      res.json({ product });
    } catch (err) {
      console.error('Get product failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'PRODUCT_FETCH_FAILED',
        category: 'internal',
        message: 'Не удалось загрузить карточку блюда.',
      });
    }
  });

  app.patch(
    '/api/admin/products/:id',
    requireAuth,
    requirePermission('catalog.edit_branch_stock', 'catalog.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(ProductPatchSchema, req.body, req, res);
        if (!parsed.ok) return;

        const expectedRevision = parseExpectedRevision(req);
        if (expectedRevision === null) {
          sendApiError(req, res, {
            status: 400,
            code: 'INVALID_IF_MATCH',
            category: 'validation',
            message: 'Некорректный заголовок If-Match или поле expectedRevision.',
          });
          return;
        }

        const access = req.access!;
        const { expectedRevision: _ignoredRev, ...patchFields } = parsed.data;
        const patchKeys = Object.keys(patchFields);
        if (patchKeys.length === 0) {
          sendApiError(req, res, {
            status: 422,
            code: 'EMPTY_PATCH',
            category: 'validation',
            message: 'Передайте хотя бы одно поле для обновления блюда.',
          });
          return;
        }

        const db = await getDb();
        const canEditGlobal = hasEffectivePermission(access, 'catalog.edit_global');

        if (!canEditGlobal) {
          const forbiddenKeys = patchKeys.filter((k) => k !== 'inStock' && k !== 'branchOverrides');
          if (forbiddenKeys.length > 0) {
            const meta = extractClientMeta(req);
            await recordSecurityAnomaly(db, {
              category: 'permission_denied',
              severity: 'warning',
              ipAddress: meta.ipAddress,
              userId: req.principal?.userId ?? null,
              path: req.originalUrl || req.path,
              details: `Попытка изменить глобальные поля блюда [${forbiddenKeys.join(', ')}] без права catalog.edit_global.`,
              metadata: { forbiddenKeys },
            });
            sendApiError(req, res, {
              status: 403,
              code: 'FORBIDDEN_FIELD_EDIT',
              category: 'forbidden',
              message: 'Редактирование глобальной цены, названия и параметров блюда требует права catalog.edit_global. Вам доступен только стоп-лист своего филиала.',
            });
            return;
          }

          if (Array.isArray(patchFields.branchOverrides) && access.branchScoped) {
            for (const ov of patchFields.branchOverrides) {
              if (!canAccessBranch(access, ov.branchId)) {
                const meta = extractClientMeta(req);
                await recordSecurityAnomaly(db, {
                  category: 'branch_scope_violation',
                  severity: 'high',
                  ipAddress: meta.ipAddress,
                  userId: req.principal?.userId ?? null,
                  path: req.originalUrl || req.path,
                  details: `Попытка изменить стоп-лист чужого филиала "${ov.branchId}".`,
                  metadata: { forbiddenBranchId: ov.branchId, allowedBranchIds: access.branchIds },
                });
                sendApiError(req, res, {
                  status: 403,
                  code: 'BRANCH_SCOPE_DENIED',
                  category: 'forbidden',
                  message: `Нет доступа к управлению стоп-листом филиала "${ov.branchId}".`,
                });
                return;
              }
            }
          }
        }

        const id = sanitizeString(req.params.id, 64);
        const outcome = await updateProductWithRevision(db, id, patchFields, expectedRevision);

      if (!outcome.ok) {
        if (outcome.reason === 'not_found') {
          sendApiError(req, res, {
            status: 404,
            code: 'PRODUCT_NOT_FOUND',
            category: 'not_found',
            message: 'Блюдо не найдено.',
          });
          return;
        }
        const currentRev = outcome.current.revision ?? 1;
        res.setHeader('ETag', formatRevisionEtag(currentRev));
        sendApiError(req, res, {
          status: 409,
          code: 'REVISION_CONFLICT',
          category: 'conflict',
          message: 'Блюдо уже было изменено другим пользователем. Обновите карточку перед сохранением.',
          context: {
            entityType: 'product',
            entityId: id,
            expectedRevision,
            currentRevision: currentRev,
            diff: computeRecordDiff(
              outcome.current as unknown as Record<string, unknown>,
              patchFields as Record<string, unknown>,
            ),
            current: outcome.current,
          },
        });
        return;
      }

      await dispatchPendingOutbox(db);
      res.setHeader('ETag', formatRevisionEtag(outcome.record.revision ?? 1));
      res.json({ product: outcome.record });
    } catch (err) {
      console.error('Product patch failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'PRODUCT_UPDATE_FAILED',
        category: 'internal',
        message: 'Не удалось обновить карточку блюда.',
      });
    }
  });

  app.put(
    '/api/admin/products',
    requireAuth,
    requirePermission('catalog.edit_branch_stock', 'catalog.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const access = req.access!;
        const canEditGlobal = hasEffectivePermission(access, 'catalog.edit_global');
        const products = Array.isArray(req.body?.products) ? (req.body.products as Product[]) : null;
        if (!products) {
          sendApiError(req, res, {
            status: 400,
            code: 'INVALID_PRODUCTS_PAYLOAD',
            category: 'validation',
            message: 'Ожидался массив товаров.',
          });
          return;
        }
        if (!canEditGlobal) {
          const current = await listProducts(db);
          const merged = current.map((cur) => {
            const incoming = products.find((x) => x.id === cur.id);
            if (!incoming) return cur;
            // Branch-scoped users may only touch overrides for their authorized branches
            const nextOverrides = access.branchScoped
              ? [
                  ...cur.branchOverrides.filter((o) => !access.branchIds.includes(o.branchId)),
                  ...incoming.branchOverrides.filter((o) => access.branchIds.includes(o.branchId)),
                ]
              : incoming.branchOverrides;
            return {
              ...cur,
              inStock: incoming.inStock,
              branchOverrides: nextOverrides,
            };
          });
          await replaceProducts(db, merged);
        } else {
          const productLimit = await assertEntitlementLimit(db, 'products', products.length);
          if (!productLimit.allowed) {
            sendApiError(req, res, {
              status: 402,
              code: productLimit.code,
              category: 'business',
              message: productLimit.message,
              context: {
                resource: productLimit.resource,
                limit: productLimit.limit,
                currentCount: productLimit.currentCount,
                requestedCount: productLimit.requestedCount,
              },
            });
            return;
          }
          await replaceProducts(db, products);
        }
      sseHub.broadcastEvent('catalog:updated', { scope: 'products', ts: Date.now() });
      res.json({ ok: true });
    } catch (err) {
      console.error('Products save failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'PRODUCTS_SAVE_FAILED',
        category: 'internal',
        message: 'Не удалось сохранить каталог товаров.',
      });
    }
  });

  app.put(
    '/api/admin/categories',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req, res) => {
      try {
        const db = await getDb();
        const categories = Array.isArray(req.body?.categories) ? (req.body.categories as Category[]) : null;
        if (!categories) {
          sendApiError(req, res, {
            status: 400,
            code: 'INVALID_CATEGORIES_PAYLOAD',
            category: 'validation',
            message: 'Ожидался массив категорий.',
          });
          return;
        }
        await replaceCategories(db, categories);
        sseHub.broadcastEvent('catalog:updated', { scope: 'categories', ts: Date.now() });
        res.json({ ok: true });
      } catch (err) {
        console.error('Categories save failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CATEGORIES_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить категории.',
        });
      }
    },
  );

  app.put(
    '/api/admin/modifiers',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req, res) => {
      try {
        const db = await getDb();
        const modifierGroups = Array.isArray(req.body?.modifierGroups)
          ? (req.body.modifierGroups as ModifierGroup[])
          : null;
        if (!modifierGroups) {
          sendApiError(req, res, {
            status: 400,
            code: 'INVALID_MODIFIERS_PAYLOAD',
            category: 'validation',
            message: 'Ожидался массив групп модификаторов.',
          });
          return;
        }
        const diagnostics = modifierGroups.flatMap((g) =>
          diagnoseModifierGroupConfig(g, undefined, Date.now(), modifierGroups),
        );
        const blockingErrors = diagnostics.filter((d) => d.severity === 'error');
        if (blockingErrors.length > 0) {
          sendApiError(req, res, {
            status: 422,
            code: 'INVALID_MODIFIER_CONFIG',
            category: 'validation',
            message: blockingErrors[0].message,
            context: { diagnostics: blockingErrors },
          });
          return;
        }
        await replaceModifierGroups(db, modifierGroups);
        sseHub.broadcastEvent('catalog:updated', { scope: 'modifiers', ts: Date.now() });
        res.json({ ok: true, diagnostics });
      } catch (err) {
        console.error('Modifiers save failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'MODIFIERS_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить модификаторы.',
        });
      }
    },
  );

  // ---------------- CHAPTER 18 (ARC-081, ARC-088): FULL MODIFIER MANAGER ----------------

  const handleModifierManagerError = (
    req: Parameters<typeof sendApiError>[0],
    res: Parameters<typeof sendApiError>[1],
    err: unknown,
    fallbackCode: string,
    fallbackMessage: string,
  ): void => {
    if (err instanceof ModifierManagerError) {
      sendApiError(req, res, {
        status: err.status,
        code: err.code,
        category:
          err.status === 404
            ? 'not_found'
            : err.status === 409
              ? 'conflict'
              : 'validation',
        message: err.message,
        context: err.context,
      });
      return;
    }
    console.error(`${fallbackCode}:`, err);
    sendApiError(req, res, {
      status: 500,
      code: fallbackCode,
      category: 'internal',
      message: fallbackMessage,
    });
  };

  app.get(
    '/api/admin/modifiers',
    requireAuth,
    requirePermission('catalog.read'),
    async (req, res) => {
      try {
        const db = await getDb();
        const q = sanitizeString(req.query.q, 120) || undefined;
        const rawType = sanitizeString(req.query.type, 32);
        const type =
          rawType === 'single_required' ||
          rawType === 'single_optional' ||
          rawType === 'multi' ||
          rawType === 'quantity' ||
          rawType === 'exclude'
            ? rawType
            : 'all';
        const hasErrors = req.query.hasErrors === 'true' ? true : undefined;
        const branchId = sanitizeString(req.query.branchId, 64) || undefined;
        const result = await listModifierGroupsWithUsage(db, { q, type, hasErrors, branchId });
        res.json(result);
      } catch (err) {
        handleModifierManagerError(
          req,
          res,
          err,
          'MODIFIERS_LIST_FAILED',
          'Не удалось загрузить реестр групп модификаторов.',
        );
      }
    },
  );

  app.post(
    '/api/admin/modifiers',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req, res) => {
      try {
        const parsed = parseZodOrRespond(ModifierGroupCreateSchema, req.body, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const created = await createModifierGroup(db, parsed.data);
        sseHub.broadcastEvent('catalog:updated', { scope: 'modifiers', ts: Date.now() });
        res.status(201).json(created);
      } catch (err) {
        handleModifierManagerError(
          req,
          res,
          err,
          'MODIFIER_CREATE_FAILED',
          'Не удалось создать группу модификаторов.',
        );
      }
    },
  );

  app.post(
    '/api/admin/modifiers/reorder',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req, res) => {
      try {
        const parsed = parseZodOrRespond(ModifierGroupReorderSchema, req.body, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const result = await reorderModifierGroups(db, parsed.data.orderedIds);
        sseHub.broadcastEvent('catalog:updated', { scope: 'modifiers', ts: Date.now() });
        res.json({ ok: true, ...result });
      } catch (err) {
        handleModifierManagerError(
          req,
          res,
          err,
          'MODIFIER_REORDER_FAILED',
          'Не удалось изменить порядок групп модификаторов.',
        );
      }
    },
  );

  app.post(
    '/api/admin/modifiers/simulate',
    requireAuth,
    requirePermission('catalog.read'),
    async (req, res) => {
      try {
        const parsed = parseZodOrRespond(ModifierSimulateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const simulation = await simulateModifiersServer(db, parsed.data);
        res.json({ simulation });
      } catch (err) {
        handleModifierManagerError(
          req,
          res,
          err,
          'MODIFIER_SIMULATE_FAILED',
          'Не удалось выполнить симуляцию модификаторов.',
        );
      }
    },
  );

  app.get(
    '/api/admin/modifiers/display-settings',
    requireAuth,
    requirePermission('catalog.read'),
    async (req, res) => {
      try {
        const db = await getDb();
        const settings = await getModifierDisplaySettings(db);
        res.json({ settings });
      } catch (err) {
        handleModifierManagerError(
          req,
          res,
          err,
          'MODIFIER_DISPLAY_SETTINGS_GET_FAILED',
          'Не удалось загрузить настройки отображения модификаторов.',
        );
      }
    },
  );

  app.put(
    '/api/admin/modifiers/display-settings',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req, res) => {
      try {
        const parsed = parseZodOrRespond(ModifierDisplaySettingsPutSchema, req.body, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const settings = await saveModifierDisplaySettings(db, parsed.data);
        sseHub.broadcastEvent('catalog:updated', { scope: 'modifiers', ts: Date.now() });
        res.json({ settings });
      } catch (err) {
        handleModifierManagerError(
          req,
          res,
          err,
          'MODIFIER_DISPLAY_SETTINGS_SAVE_FAILED',
          'Не удалось сохранить настройки отображения модификаторов.',
        );
      }
    },
  );

  app.get('/api/public/modifiers/display-settings', async (req, res) => {
    try {
      const db = await getDb();
      const settings = await getModifierDisplaySettings(db);
      res.json({ settings });
    } catch (err) {
      handleModifierManagerError(
        req,
        res,
        err,
        'PUBLIC_MODIFIER_DISPLAY_SETTINGS_FAILED',
        'Не удалось загрузить публичные настройки модификаторов.',
      );
    }
  });

  app.patch(
    '/api/admin/modifiers/:id',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req, res) => {
      try {
        const parsed = parseZodOrRespond(ModifierGroupPatchSchema, req.body, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const updated = await updateModifierGroup(db, id, parsed.data);
        sseHub.broadcastEvent('catalog:updated', { scope: 'modifiers', ts: Date.now() });
        res.json(updated);
      } catch (err) {
        handleModifierManagerError(
          req,
          res,
          err,
          'MODIFIER_UPDATE_FAILED',
          'Не удалось обновить группу модификаторов.',
        );
      }
    },
  );

  app.post(
    '/api/admin/modifiers/:id/duplicate',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req, res) => {
      try {
        const parsed = parseZodOrRespond(ModifierGroupDuplicateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const duplicated = await duplicateModifierGroup(db, id, parsed.data.name);
        sseHub.broadcastEvent('catalog:updated', { scope: 'modifiers', ts: Date.now() });
        res.status(201).json(duplicated);
      } catch (err) {
        handleModifierManagerError(
          req,
          res,
          err,
          'MODIFIER_DUPLICATE_FAILED',
          'Не удалось дублировать группу модификаторов.',
        );
      }
    },
  );

  app.get(
    '/api/admin/modifiers/:id/dependencies',
    requireAuth,
    requirePermission('catalog.read'),
    async (req, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const usage = await getModifierGroupDependencies(db, id);
        res.json({ usage });
      } catch (err) {
        handleModifierManagerError(
          req,
          res,
          err,
          'MODIFIER_DEPENDENCIES_FAILED',
          'Не удалось загрузить карту связей группы модификаторов.',
        );
      }
    },
  );

  app.delete(
    '/api/admin/modifiers/:id',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req, res) => {
      try {
        const parsed = parseZodOrRespond(ModifierGroupDeleteSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const queryForce = req.query.forceDetach === 'true';
        const result = await deleteModifierGroupGoverned(
          db,
          id,
          parsed.data.forceDetach || queryForce,
        );
        sseHub.broadcastEvent('catalog:updated', { scope: 'modifiers', ts: Date.now() });
        res.json(result);
      } catch (err) {
        handleModifierManagerError(
          req,
          res,
          err,
          'MODIFIER_DELETE_FAILED',
          'Не удалось удалить группу модификаторов.',
        );
      }
    },
  );

  // ---------------- CHAPTER 17 (ARC-069, ARC-078): COLLECTIONS ----------------

  app.get(
    '/api/admin/catalog/collections',
    requireAuth,
    requirePermission('catalog.read'),
    async (req, res) => {
      try {
        const db = await getDb();
        const branchId = sanitizeString(req.query.branchId, 64) || undefined;
        const collections = await listCatalogCollections(db, { branchId });
        res.json({ collections });
      } catch (err) {
        console.error('List collections failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'COLLECTIONS_LIST_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить подборки каталога.',
        });
      }
    },
  );

  app.post(
    '/api/admin/catalog/collections',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(CatalogCollectionCreateSchema, req.body, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const actor = req.principal?.name ?? 'Администратор';
        const outcome = await createCatalogCollection(db, parsed.data, actor);
        if (!outcome.ok) {
          sendApiError(req, res, {
            status: outcome.status,
            code: outcome.code,
            category: outcome.status === 409 ? 'conflict' : 'validation',
            message: outcome.error,
          });
          return;
        }
        sseHub.broadcastEvent('catalog:updated', { scope: 'collections', ts: Date.now() });
        res.status(201).json({ collection: outcome.collection });
      } catch (err) {
        console.error('Create collection failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'COLLECTION_CREATE_FAILED',
          category: 'internal',
          message: 'Не удалось создать подборку.',
        });
      }
    },
  );

  app.post(
    '/api/admin/catalog/collections/preview',
    requireAuth,
    requirePermission('catalog.read'),
    async (req, res) => {
      try {
        const parsed = parseZodOrRespond(CatalogCollectionPreviewSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const preview = await previewCatalogCollection(db, parsed.data);
        res.json({ preview });
      } catch (err) {
        console.error('Preview collection failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'COLLECTION_PREVIEW_FAILED',
          category: 'internal',
          message: 'Не удалось рассчитать предпросмотр подборки.',
        });
      }
    },
  );

  app.patch(
    '/api/admin/catalog/collections/:id',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(CatalogCollectionPatchSchema, req.body, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const actor = req.principal?.name ?? 'Администратор';
        const outcome = await updateCatalogCollection(db, id, parsed.data, actor);
        if (!outcome.ok) {
          sendApiError(req, res, {
            status: outcome.status,
            code: outcome.code,
            category: outcome.status === 404 ? 'not_found' : outcome.status === 409 ? 'conflict' : 'validation',
            message: outcome.error,
          });
          return;
        }
        sseHub.broadcastEvent('catalog:updated', { scope: 'collections', ts: Date.now() });
        res.json({ collection: outcome.collection });
      } catch (err) {
        console.error('Update collection failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'COLLECTION_UPDATE_FAILED',
          category: 'internal',
          message: 'Не удалось обновить подборку.',
        });
      }
    },
  );

  app.delete(
    '/api/admin/catalog/collections/:id',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const actor = req.principal?.name ?? 'Администратор';
        const deleted = await deleteCatalogCollection(db, id, actor);
        if (!deleted) {
          sendApiError(req, res, {
            status: 404,
            code: 'COLLECTION_NOT_FOUND',
            category: 'not_found',
            message: 'Подборка не найдена.',
          });
          return;
        }
        sseHub.broadcastEvent('catalog:updated', { scope: 'collections', ts: Date.now() });
        res.json({ ok: true, id });
      } catch (err) {
        console.error('Delete collection failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'COLLECTION_DELETE_FAILED',
          category: 'internal',
          message: 'Не удалось удалить подборку.',
        });
      }
    },
  );

  app.get('/api/public/collections', async (req, res) => {
    try {
      const db = await getDb();
      const branchId = sanitizeString(req.query.branchId, 64) || undefined;
      const collections = await listCatalogCollections(db, { onlyVisible: true, branchId });
      const enriched = await Promise.all(
        collections.map(async (col) => {
          const pv = await previewCatalogCollection(db, { collectionId: col.id, branchId });
          return {
            id: col.id,
            name: col.name,
            slug: col.slug,
            description: col.description,
            mode: col.mode,
            sortOrder: col.sortOrder,
            productIds: pv.products.map((p) => p.id),
          };
        }),
      );
      res.json({ collections: enriched });
    } catch (err) {
      console.error('Public collections failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'PUBLIC_COLLECTIONS_FAILED',
        category: 'internal',
        message: 'Не удалось загрузить подборки витрины.',
      });
    }
  });

  // ---------------- CHAPTER 17 (ARC-075): SORTING & REAL POPULARITY ----------------

  app.get(
    '/api/admin/catalog/sorting',
    requireAuth,
    requirePermission('catalog.read'),
    async (req, res) => {
      try {
        const db = await getDb();
        const [config, stats] = await Promise.all([
          getCatalogSortingConfig(db),
          listProductPopularityStats(db),
        ]);
        res.json({ config, stats });
      } catch (err) {
        console.error('Catalog sorting config fetch failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'SORTING_CONFIG_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить настройки сортировки каталога.',
        });
      }
    },
  );

  app.put(
    '/api/admin/catalog/sorting',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(CatalogSortingConfigPutSchema, req.body, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const actor = req.principal?.name ?? 'Администратор';
        const config = await saveCatalogSortingConfig(db, parsed.data, actor);
        sseHub.broadcastEvent('catalog:updated', { scope: 'sorting', ts: Date.now() });
        res.json({ config });
      } catch (err) {
        console.error('Catalog sorting config save failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'SORTING_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить настройки сортировки.',
        });
      }
    },
  );

  app.post(
    '/api/admin/catalog/popularity/recalculate',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const actor = req.principal?.name ?? 'Администратор';
        const result = await recalculateProductPopularity(db, actor);
        res.json(result);
      } catch (err) {
        console.error('Recalculate popularity failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'POPULARITY_RECALC_FAILED',
          category: 'internal',
          message: 'Не удалось пересчитать рейтинг популярности.',
        });
      }
    },
  );

  // ---------------- CHAPTER 17 (ARC-079): 3 RECOMMENDATION ENGINES ----------------

  app.get(
    '/api/admin/catalog/recommendations',
    requireAuth,
    requirePermission('catalog.read'),
    async (req, res) => {
      try {
        const db = await getDb();
        const config = await getRecommendationsConfig(db);
        res.json({ config });
      } catch (err) {
        console.error('Recommendations config fetch failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'RECOMMENDATIONS_GET_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить настройки рекомендаций.',
        });
      }
    },
  );

  app.put(
    '/api/admin/catalog/recommendations',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(CatalogRecommendationsConfigPutSchema, req.body, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const actor = req.principal?.name ?? 'Администратор';
        const config = await saveRecommendationsConfig(db, parsed.data, actor);
        sseHub.broadcastEvent('catalog:updated', { scope: 'recommendations', ts: Date.now() });
        res.json({ config });
      } catch (err) {
        console.error('Recommendations config save failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'RECOMMENDATIONS_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить настройки рекомендаций.',
        });
      }
    },
  );

  app.get('/api/public/recommendations', async (req, res) => {
    try {
      const db = await getDb();
      const rawKind = sanitizeString(req.query.kind, 24);
      const kind: RecommendationKind =
        rawKind === 'similar' || rawKind === 'related' || rawKind === 'cart' ? rawKind : 'cart';
      const productId = sanitizeString(req.query.productId, 64) || undefined;
      const branchId = sanitizeString(req.query.branchId, 64) || undefined;
      const cartCsv = sanitizeString(req.query.cartProductIds, 800);
      const cartProductIds = cartCsv
        ? cartCsv
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
      const rawLimit = Number(req.query.limit);
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(16, Math.round(rawLimit)) : undefined;

      const result = await resolveRecommendations(db, {
        kind,
        productId,
        cartProductIds,
        branchId,
        limit,
      });
      res.json(result);
    } catch (err) {
      console.error('Public recommendations failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'RECOMMENDATIONS_RESOLVE_FAILED',
        category: 'internal',
        message: 'Не удалось подобрать рекомендации.',
      });
    }
  });

  // ---------------- CHAPTER 17 (ARC-067): GOVERNED DELETION ----------------

  app.get(
    '/api/admin/products/:id/dependencies',
    requireAuth,
    requirePermission('catalog.read'),
    async (req, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const dependencies = await getProductDependencies(db, id);
        if (!dependencies) {
          sendApiError(req, res, {
            status: 404,
            code: 'PRODUCT_NOT_FOUND',
            category: 'not_found',
            message: 'Блюдо не найдено.',
          });
          return;
        }
        res.json({ dependencies });
      } catch (err) {
        console.error('Product dependencies failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'PRODUCT_DEPENDENCIES_FAILED',
          category: 'internal',
          message: 'Не удалось построить карту зависимостей товара.',
        });
      }
    },
  );

  app.delete(
    '/api/admin/products/:id',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const actor = req.principal?.name ?? 'Администратор';
        const outcome = await deleteProductGoverned(db, id, actor);
        if (!outcome.ok) {
          sendApiError(req, res, {
            status: outcome.status,
            code: outcome.code,
            category: outcome.status === 404 ? 'not_found' : 'business',
            message: outcome.error,
          });
          return;
        }
        sseHub.broadcastEvent('catalog:updated', { scope: 'products', ts: Date.now() });
        res.json(outcome);
      } catch (err) {
        console.error('Governed product delete failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'PRODUCT_DELETE_FAILED',
          category: 'internal',
          message: 'Не удалось удалить блюдо.',
        });
      }
    },
  );

  app.get(
    '/api/admin/categories/:id/dependencies',
    requireAuth,
    requirePermission('catalog.read'),
    async (req, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const dependencies = await getCategoryDependencies(db, id);
        if (!dependencies) {
          sendApiError(req, res, {
            status: 404,
            code: 'CATEGORY_NOT_FOUND',
            category: 'not_found',
            message: 'Категория не найдена.',
          });
          return;
        }
        res.json({ dependencies });
      } catch (err) {
        console.error('Category dependencies failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CATEGORY_DEPENDENCIES_FAILED',
          category: 'internal',
          message: 'Не удалось построить карту зависимостей категории.',
        });
      }
    },
  );

  app.delete(
    '/api/admin/categories/:id',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(CategoryGovernedDeleteSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const queryTarget = sanitizeString(req.query.targetCategoryId, 64) || undefined;
        const targetCategoryId = parsed.data.targetCategoryId || queryTarget;
        const actor = req.principal?.name ?? 'Администратор';
        const outcome = await deleteCategoryGoverned(db, id, targetCategoryId, actor);
        if (!outcome.ok) {
          sendApiError(req, res, {
            status: outcome.status,
            code: outcome.code,
            category: outcome.status === 404 ? 'not_found' : 'validation',
            message: outcome.error,
          });
          return;
        }
        sseHub.broadcastEvent('catalog:updated', { scope: 'categories', ts: Date.now() });
        res.json(outcome);
      } catch (err) {
        console.error('Governed category delete failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CATEGORY_DELETE_FAILED',
          category: 'internal',
          message: 'Не удалось удалить категорию.',
        });
      }
    },
  );

  // ---------------- CHAPTER 17 (ARC-070): BULK PRODUCT OPERATIONS ----------------

  app.post(
    '/api/admin/products/bulk/preview',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req, res) => {
      try {
        const parsed = parseZodOrRespond(BulkProductOperationSchema, req.body, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const preview = await previewBulkProductOperation(db, parsed.data);
        res.json({ preview });
      } catch (err) {
        console.error('Bulk preview failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'BULK_PREVIEW_FAILED',
          category: 'internal',
          message: 'Не удалось построить предпросмотр массовой операции.',
        });
      }
    },
  );

  app.post(
    '/api/admin/products/bulk/execute',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(BulkProductOperationSchema, req.body, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const actor = req.principal?.name ?? 'Администратор';
        const result = await executeBulkProductOperation(db, parsed.data, actor);
        sseHub.broadcastEvent('catalog:updated', { scope: 'products', ts: Date.now() });
        res.json({ result });
      } catch (err) {
        console.error('Bulk execute failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'BULK_EXECUTE_FAILED',
          category: 'internal',
          message: 'Не удалось выполнить массовую операцию.',
        });
      }
    },
  );

  // ---------------- CHAPTER 17 (ARC-080): 4-FORMAT IMPORT / EXPORT & YML FEED ----------------

  app.get(
    '/api/admin/catalog/export',
    requireAuth,
    requirePermission('catalog.read'),
    async (req, res) => {
      try {
        const rawFmt = sanitizeString(req.query.format, 16).toLowerCase();
        const format: CatalogIoFormat =
          rawFmt === 'csv' || rawFmt === 'xlsx' || rawFmt === 'yml' || rawFmt === 'json'
            ? rawFmt
            : 'csv';
        const db = await getDb();
        const exported = await exportCatalog(db, format);
        res.setHeader('Content-Type', exported.contentType);
        res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
        res.send(exported.buffer);
      } catch (err) {
        console.error('Catalog export failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CATALOG_EXPORT_FAILED',
          category: 'internal',
          message: 'Не удалось экспортировать каталог.',
        });
      }
    },
  );

  app.post(
    '/api/admin/catalog/import/preview',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req, res) => {
      try {
        const parsed = parseZodOrRespond(CatalogImportRequestSchema, req.body, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const preview = await previewCatalogImport(db, parsed.data);
        res.json({ preview });
      } catch (err) {
        console.error('Catalog import preview failed:', err);
        sendApiError(req, res, {
          status: 400,
          code: 'CATALOG_IMPORT_PARSE_FAILED',
          category: 'validation',
          message: err instanceof Error ? err.message : 'Не удалось разобрать файл импорта.',
        });
      }
    },
  );

  app.post(
    '/api/admin/catalog/import/execute',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(CatalogImportRequestSchema, req.body, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const actor = req.principal?.name ?? 'Администратор';
        const outcome = await executeCatalogImport(db, parsed.data, actor);
        sseHub.broadcastEvent('catalog:updated', { scope: 'products', ts: Date.now() });
        res.json(outcome);
      } catch (err) {
        console.error('Catalog import execute failed:', err);
        sendApiError(req, res, {
          status: 400,
          code: 'CATALOG_IMPORT_EXECUTE_FAILED',
          category: 'validation',
          message: err instanceof Error ? err.message : 'Не удалось выполнить импорт каталога.',
        });
      }
    },
  );

  app.get(
    '/api/admin/catalog/import/jobs',
    requireAuth,
    requirePermission('catalog.read'),
    async (req, res) => {
      try {
        const db = await getDb();
        const jobs = await listCatalogImportJobs(db, 30);
        res.json({ jobs });
      } catch (err) {
        console.error('Catalog import jobs failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CATALOG_IMPORT_JOBS_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить журнал импортов.',
        });
      }
    },
  );

  app.get(
    '/api/admin/catalog/yml-feed/config',
    requireAuth,
    requirePermission('catalog.read'),
    async (req, res) => {
      try {
        const db = await getDb();
        const config = await getYmlFeedConfigView(db);
        res.json({ config });
      } catch (err) {
        console.error('YML feed config get failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'YML_FEED_CONFIG_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить настройки YML-фида.',
        });
      }
    },
  );

  app.put(
    '/api/admin/catalog/yml-feed/config',
    requireAuth,
    requirePermission('catalog.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(CatalogYmlFeedConfigPutSchema, req.body, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const actor = req.principal?.name ?? 'Администратор';
        const outcome = await saveYmlFeedConfig(db, parsed.data, actor);
        res.json(outcome);
      } catch (err) {
        console.error('YML feed config save failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'YML_FEED_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить настройки YML-фида.',
        });
      }
    },
  );

  app.get('/api/public/catalog.yml', async (req, res) => {
    try {
      const db = await getDb();
      const token = sanitizeString(req.query.token, 200);
      const access = await verifyYmlFeedAccess(db, token);
      if (!access.allowed) {
        sendApiError(req, res, {
          status: access.status,
          code: access.status === 401 ? 'YML_TOKEN_INVALID' : 'YML_FEED_DISABLED',
          category: access.status === 401 ? 'auth' : 'not_found',
          message: access.error,
        });
        return;
      }
      const exported = await exportCatalog(db, 'yml', {
        includeOutOfStock: access.cfg.includeOutOfStock,
      });
      res.setHeader('Content-Type', exported.contentType);
      res.send(exported.buffer);
    } catch (err) {
      console.error('Public YML feed failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'YML_FEED_ERROR',
        category: 'internal',
        message: 'Не удалось сформировать YML-фид.',
      });
    }
  });
}

