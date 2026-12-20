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
  AssignCourierSchema,
  BranchCreateSchema,
  BranchPatchSchema,
  CourierCreateSchema,
  CourierPatchSchema,
  GeoRoutingSimulateSchema,
  PublicDeliveryCheckSchema,
  UnassignCourierSchema,
} from '../../core/contracts.ts';
import { recordSecurityAnomaly } from '../../core/defenseInDepth.ts';
import { assertEntitlementLimit } from '../../core/licensing.ts';
import {
  assignCourierToOrder,
  computeBranchKitchenLoads,
  createBranchServer,
  createCourierServer,
  deleteBranchServer,
  deleteCourierServer,
  getLogisticsOverview,
  getPreorderSlotsWithCapacity,
  listCouriersWithStats,
  listOrderDispatches,
  runSlaWatchdog,
  simulateDeliveryRouting,
  unassignCourierFromOrder,
  updateCourierServer,
  validateDeliveryZones,
} from '../../core/logisticsEngine.ts';
import {
  canAccessBranch,
  hasEffectivePermission,
  projectOrderForAccess,
  resolveAuthorizedBranchScope,
} from '../../core/rbac.ts';
import { sanitizeString } from '../../core/sanitize.ts';
import {
  paginateAndSort,
  PaginationQuerySchema,
  parseZodOrRespond,
} from '../../core/validation.ts';
import { dispatchPendingOutbox } from '../../core/workerRunner.ts';
import { checkSuggestRateLimit, suggestAddresses } from '../../dadata.ts';
import {
  getBranchById,
  getDb,
  getOrderById,
  insertAppLog,
  listBranches,
  replaceBranches,
  updateBranchWithRevision,
} from '../../db.ts';
import { sseHub } from '../../sseHub.ts';
import {
  resolveDeliveryAutoBranch,
  resolveDeliveryZoneForAddress,
} from '../../../utils/deliveryEngine.ts';
import type { Branch } from '../../../types/domain.ts';
import { registerTablesRoutes } from './tablesRoutes.ts';
import { registerReservationsRoutes } from './reservationsRoutes.ts';

export function registerLogisticsRoutes(app: Express): void {
  app.post('/api/public/address/suggest', async (req, res) => {
    try {
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      if (!checkSuggestRateLimit(clientIp)) {
        sendApiError(req, res, {
          status: 429,
          code: 'RATE_LIMIT_EXCEEDED',
          category: 'rate_limit',
          message: 'Слишком много запросов подсказок. Подождите несколько секунд.',
        });
        return;
      }
      const query = sanitizeString(req.body?.query, 180);
      const cityHint = sanitizeString(req.body?.city, 80) || 'Санкт-Петербург';
      const count = Math.max(1, Math.min(8, Number(req.body?.count) || 6));
      const result = await suggestAddresses(query, cityHint, count);
      res.json(result);
    } catch (err) {
      console.error('Address suggest failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'ADDRESS_SUGGEST_FAILED',
        category: 'internal',
        message: 'Не удалось получить подсказки адресов.',
      });
    }
  });

  app.post('/api/public/delivery/check', async (req, res) => {
    try {
      const parsed = parseZodOrRespond(PublicDeliveryCheckSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;

      const db = await getDb();
      const branchId = parsed.data.branchId ?? '';
      const address = parsed.data.address ?? '';
      const subtotal = Math.max(0, Math.floor(parsed.data.subtotal ?? 0));
      const rawLat = parsed.data.lat ?? null;
      const rawLon = parsed.data.lon ?? null;
      const autoSelectBranch = req.body?.autoSelectBranch !== false;
      const branches = await listBranches(db);

      const hasCoords = rawLat != null && rawLon != null && Number.isFinite(rawLat) && Number.isFinite(rawLon);
      const baseResult =
        autoSelectBranch || hasCoords || !branchId
          ? resolveDeliveryAutoBranch(branches, address, hasCoords ? { lat: rawLat, lon: rawLon } : undefined, subtotal)
          : resolveDeliveryZoneForAddress(branches, branchId, address, subtotal);

      // Chapter 13 (ARC-137): Enrich delivery quote with live kitchen load & dynamic ETA
      const targetBranchId = baseResult.resolvedBranchId || baseResult.branchId;
      const targetBranch = branches.find((b) => b.id === targetBranchId);
      if (targetBranch) {
        const [load] = await computeBranchKitchenLoads(db, [targetBranch]);
        if (load) {
          res.json({
            ...baseResult,
            kitchenLoadStatus: load.loadStatus,
            dynamicPrepMinutes: load.dynamicPrepMinutes,
            canAcceptAsap: load.canAcceptAsap,
          });
          return;
        }
      }

      res.json(baseResult);
    } catch (err) {
      console.error('Delivery zone check failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'DELIVERY_CHECK_FAILED',
        category: 'internal',
        message: 'Не удалось проверить зону доставки.',
      });
    }
  });

  // Chapter 13 (ARC-140): Public preorder slots with live capacity counts
  app.get('/api/public/branches/:id/slots', async (req, res) => {
    try {
      const db = await getDb();
      const branchId = sanitizeString(req.params.id, 64);
      const branch = await getBranchById(db, branchId);
      if (!branch) {
        sendApiError(req, res, {
          status: 404,
          code: 'BRANCH_NOT_FOUND',
          category: 'not_found',
          message: 'Филиал не найден.',
        });
        return;
      }
      const [slots, [load]] = await Promise.all([
        getPreorderSlotsWithCapacity(db, branch),
        computeBranchKitchenLoads(db, [branch]),
      ]);
      res.json({
        branchId: branch.id,
        preorderEnabled: branch.preorderEnabled,
        maxOrdersPerPreorderSlot: branch.maxOrdersPerPreorderSlot ?? null,
        kitchenLoad: load ?? null,
        slots,
      });
    } catch (err) {
      console.error('Public branch slots failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'BRANCH_SLOTS_FAILED',
        category: 'internal',
        message: 'Не удалось загрузить слоты предзаказа.',
      });
    }
  });

  app.get('/api/admin/branches', requireAuth, requirePermission('branches.read'), async (req: AuthenticatedRequest, res) => {
    try {
      const parsedQuery = parseZodOrRespond(PaginationQuerySchema, req.query, req, res);
      if (!parsedQuery.ok) return;

      const db = await getDb();
      const access = req.access!;
      let branches = await listBranches(db);
      if (access.branchScoped) {
        branches = branches.filter((b) => access.branchIds.includes(b.id));
      }

      if (parsedQuery.data.q) {
        const needle = parsedQuery.data.q.toLowerCase();
        branches = branches.filter(
          (b) =>
            b.name.toLowerCase().includes(needle) ||
            b.address.toLowerCase().includes(needle) ||
            b.city.toLowerCase().includes(needle),
        );
      }

      const page = paginateAndSort(
        branches,
        parsedQuery.data,
        {
          name: (a, b) => a.name.localeCompare(b.name, 'ru'),
          prepMinutes: (a, b) => a.prepMinutes - b.prepMinutes,
          status: (a, b) => a.status.localeCompare(b.status),
          revision: (a, b) => (a.revision ?? 1) - (b.revision ?? 1),
        },
        'name',
      );
      res.json(page);
    } catch (err) {
      console.error('List branches failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'BRANCHES_LIST_FAILED',
        category: 'internal',
        message: 'Не удалось загрузить список филиалов.',
      });
    }
  });

  // Chapter 13 (ARC-136): Server-authoritative Branch Creation with Entitlement & Polygon Checks
  app.post(
    '/api/admin/branches',
    requireAuth,
    requirePermission('branches.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(BranchCreateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const existing = await listBranches(db);
        const branchLimit = await assertEntitlementLimit(db, 'branches', existing.length + 1);
        if (!branchLimit.allowed) {
          sendApiError(req, res, {
            status: 402,
            code: branchLimit.code,
            category: 'business',
            message: branchLimit.message,
            context: {
              resource: branchLimit.resource,
              limit: branchLimit.limit,
              currentCount: branchLimit.currentCount,
              requestedCount: branchLimit.requestedCount,
            },
          });
          return;
        }

        const outcome = await createBranchServer(db, {
          ...parsed.data,
          lat: parsed.data.lat ?? undefined,
          lon: parsed.data.lon ?? undefined,
        });
        if (!outcome.ok) {
          sendApiError(req, res, {
            status: outcome.status,
            code: outcome.code,
            category: outcome.status === 409 ? 'conflict' : 'validation',
            message: outcome.message,
          });
          return;
        }

        await insertAppLog(
          db,
          'AUDIT',
          'Logistics',
          `${req.principal?.name ?? 'Администратор'} создал филиал «${outcome.branch.name}» (${outcome.branch.zones.length} зон)`,
        );
        await dispatchPendingOutbox(db);
        res.setHeader('ETag', formatRevisionEtag(outcome.branch.revision ?? 1));
        res.status(201).json({ branch: outcome.branch });
      } catch (err) {
        console.error('Branch create failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'BRANCH_CREATE_FAILED',
          category: 'internal',
          message: 'Не удалось создать филиал.',
        });
      }
    },
  );

  app.get('/api/admin/branches/:id', requireAuth, requirePermission('branches.read'), async (req: AuthenticatedRequest, res) => {
    try {
      const db = await getDb();
      const id = sanitizeString(req.params.id, 64);
      const access = req.access!;
      if (!canAccessBranch(access, id)) {
        const meta = extractClientMeta(req);
        await recordSecurityAnomaly(db, {
          category: 'branch_scope_violation',
          severity: 'high',
          ipAddress: meta.ipAddress,
          userId: req.principal?.userId ?? null,
          path: req.originalUrl || req.path,
          details: `Попытка просмотра карточки чужого филиала "${id}".`,
          metadata: { forbiddenBranchId: id, allowedBranchIds: access.branchIds },
        });
        sendApiError(req, res, {
          status: 403,
          code: 'BRANCH_SCOPE_DENIED',
          category: 'forbidden',
          message: 'Нет доступа к карточке другого филиала.',
        });
        return;
      }
      const branch = await getBranchById(db, id);
      if (!branch) {
        sendApiError(req, res, {
          status: 404,
          code: 'BRANCH_NOT_FOUND',
          category: 'not_found',
          message: 'Филиал не найден.',
        });
        return;
      }
      res.setHeader('ETag', formatRevisionEtag(branch.revision ?? 1));
      res.json({ branch });
    } catch (err) {
      console.error('Get branch failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'BRANCH_FETCH_FAILED',
        category: 'internal',
        message: 'Не удалось загрузить филиал.',
      });
    }
  });

  app.patch(
    '/api/admin/branches/:id',
    requireAuth,
    requirePermission('branches.edit_local', 'branches.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(BranchPatchSchema, req.body, req, res);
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

        const { expectedRevision: _ignoredRev, ...patchFields } = parsed.data;
        const patchKeys = Object.keys(patchFields);
        if (patchKeys.length === 0) {
          sendApiError(req, res, {
            status: 422,
            code: 'EMPTY_PATCH',
            category: 'validation',
            message: 'Передайте хотя бы одно поле для обновления филиала.',
          });
          return;
        }

        if (patchFields.zones !== undefined) {
          const zoneCheck = validateDeliveryZones(patchFields.zones);
          if (!zoneCheck.ok) {
            sendApiError(req, res, {
              status: 422,
              code: 'INVALID_DELIVERY_ZONE',
              category: 'validation',
              message: zoneCheck.message,
            });
            return;
          }
        }

        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const access = req.access!;

        if (!canAccessBranch(access, id)) {
          const meta = extractClientMeta(req);
          await recordSecurityAnomaly(db, {
            category: 'branch_scope_violation',
            severity: 'high',
            ipAddress: meta.ipAddress,
            userId: req.principal?.userId ?? null,
            path: req.originalUrl || req.path,
            details: `Попытка изменить настройки чужого филиала "${id}".`,
            metadata: { forbiddenBranchId: id, allowedBranchIds: access.branchIds },
          });
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к редактированию чужого филиала.',
          });
          return;
        }

        const existingBranch = await getBranchById(db, id);
        if (!existingBranch) {
          sendApiError(req, res, {
            status: 404,
            code: 'BRANCH_NOT_FOUND',
            category: 'not_found',
            message: 'Филиал не найден.',
          });
          return;
        }

        const effectiveWarn = patchFields.slaWarnMinutes ?? existingBranch.slaWarnMinutes ?? 25;
        const effectiveCrit = patchFields.slaCriticalMinutes ?? existingBranch.slaCriticalMinutes ?? 40;
        if (effectiveWarn >= effectiveCrit) {
          sendApiError(req, res, {
            status: 422,
            code: 'INVALID_SLA_THRESHOLDS',
            category: 'validation',
            message: 'Порог предупреждения SLA должен быть строго меньше критического порога.',
          });
          return;
        }

        if (!hasEffectivePermission(access, 'branches.edit_global')) {
          const allowedLocalKeys = new Set([
            'status',
            'prepMinutes',
            'openTime',
            'closeTime',
            'scheduleSummary',
            'deliveryEnabled',
            'pickupEnabled',
            'preorderEnabled',
            'maxActiveKitchenOrders',
            'warnLoadPercent',
            'overloadExtraMinutes',
            'autoPauseOnOverload',
            'maxOrdersPerPreorderSlot',
            'slaWarnMinutes',
            'slaCriticalMinutes',
          ]);
          const forbiddenKeys = patchKeys.filter((k) => !allowedLocalKeys.has(k));
          if (forbiddenKeys.length > 0) {
            sendApiError(req, res, {
              status: 403,
              code: 'FORBIDDEN_FIELD_EDIT',
              category: 'forbidden',
              message: `Поля [${forbiddenKeys.join(', ')}] требуют права глобального редактирования филиалов (branches.edit_global).`,
            });
            return;
          }
        }

        const outcome = await updateBranchWithRevision(db, id, patchFields, expectedRevision);

        if (!outcome.ok) {
          if (outcome.reason === 'not_found') {
            sendApiError(req, res, {
              status: 404,
              code: 'BRANCH_NOT_FOUND',
              category: 'not_found',
              message: 'Филиал не найден.',
            });
            return;
          }
          const currentRev = outcome.current.revision ?? 1;
          res.setHeader('ETag', formatRevisionEtag(currentRev));
          sendApiError(req, res, {
            status: 409,
            code: 'REVISION_CONFLICT',
            category: 'conflict',
            message: 'Настройки филиала уже были изменены другим администратором. Обновите карточку.',
            context: {
              entityType: 'branch',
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
        res.json({ branch: outcome.record });
      } catch (err) {
        console.error('Branch patch failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'BRANCH_UPDATE_FAILED',
          category: 'internal',
          message: 'Не удалось обновить настройки филиала.',
        });
      }
    },
  );

  // Chapter 13 (ARC-136): Guarded Branch Deletion
  app.delete(
    '/api/admin/branches/:id',
    requireAuth,
    requirePermission('branches.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const outcome = await deleteBranchServer(db, id);
        if (!outcome.ok) {
          sendApiError(req, res, {
            status: outcome.status,
            code: outcome.code,
            category: outcome.status === 404 ? 'not_found' : 'conflict',
            message: outcome.message,
          });
          return;
        }
        await insertAppLog(
          db,
          'AUDIT',
          'Logistics',
          `${req.principal?.name ?? 'Администратор'} удалил филиал «${outcome.name}» (${outcome.id})`,
        );
        await dispatchPendingOutbox(db);
        res.json({ ok: true, id: outcome.id });
      } catch (err) {
        console.error('Branch delete failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'BRANCH_DELETE_FAILED',
          category: 'internal',
          message: 'Не удалось удалить филиал.',
        });
      }
    },
  );

  app.put(
    '/api/admin/branches',
    requireAuth,
    requirePermission('branches.edit_global'),
    async (req, res) => {
      try {
        const db = await getDb();
        const branches = Array.isArray(req.body?.branches) ? (req.body.branches as Branch[]) : null;
        if (!branches) {
          sendApiError(req, res, {
            status: 400,
            code: 'INVALID_BRANCHES_PAYLOAD',
            category: 'validation',
            message: 'Ожидался массив филиалов.',
          });
          return;
        }
        for (const b of branches) {
          const check = validateDeliveryZones(b.zones ?? []);
          if (!check.ok) {
            sendApiError(req, res, {
              status: 422,
              code: 'INVALID_DELIVERY_ZONE',
              category: 'validation',
              message: `${b.name}: ${check.message}`,
            });
            return;
          }
        }
        const branchLimit = await assertEntitlementLimit(db, 'branches', branches.length);
        if (!branchLimit.allowed) {
          sendApiError(req, res, {
            status: 402,
            code: branchLimit.code,
            category: 'business',
            message: branchLimit.message,
            context: {
              resource: branchLimit.resource,
              limit: branchLimit.limit,
              currentCount: branchLimit.currentCount,
              requestedCount: branchLimit.requestedCount,
            },
          });
          return;
        }
        await replaceBranches(db, branches);
        sseHub.broadcastEvent('branches:updated', { count: branches.length, ts: Date.now() });
        res.json({ ok: true });
      } catch (err) {
        console.error('Branches save failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'BRANCHES_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить филиалы.',
        });
      }
    },
  );

  // ---------------- CHAPTER 13 (ARC-137..ARC-140): LOGISTICS OVERVIEW, SIMULATOR, COURIERS & SLA ----------------

  app.get(
    '/api/admin/logistics/overview',
    requireAuth,
    requirePermission('orders.read', 'branches.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const access = req.access!;
        const requestedBranchRaw = sanitizeString(req.query.branchId, 64);
        const requestedBranch = requestedBranchRaw && requestedBranchRaw !== 'all' ? requestedBranchRaw : null;
        const scope = resolveAuthorizedBranchScope(access, requestedBranch);
        if (!scope.ok) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: `Нет доступа к логистике филиала «${scope.forbiddenBranchId}».`,
          });
          return;
        }
        const overview = await getLogisticsOverview(db, scope.branchIds ?? undefined);
        res.json(overview);
      } catch (err) {
        console.error('Logistics overview failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'LOGISTICS_OVERVIEW_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить операционную сводку логистики.',
        });
      }
    },
  );

  app.post(
    '/api/admin/logistics/routing/simulate',
    requireAuth,
    requirePermission('branches.read'),
    async (req, res) => {
      try {
        const parsed = parseZodOrRespond(GeoRoutingSimulateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const simulation = await simulateDeliveryRouting(db, parsed.data);
        res.json({ simulation });
      } catch (err) {
        console.error('Geo routing simulation failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'GEO_ROUTING_SIMULATE_FAILED',
          category: 'internal',
          message: 'Не удалось выполнить симуляцию гео-маршрутизации.',
        });
      }
    },
  );

  app.get(
    '/api/admin/logistics/couriers',
    requireAuth,
    requirePermission('orders.read', 'branches.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const access = req.access!;
        const requestedBranchRaw = sanitizeString(req.query.branchId, 64);
        const requestedBranch = requestedBranchRaw && requestedBranchRaw !== 'all' ? requestedBranchRaw : null;
        const scope = resolveAuthorizedBranchScope(access, requestedBranch);
        if (!scope.ok) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: `Нет доступа к курьерам филиала «${scope.forbiddenBranchId}».`,
          });
          return;
        }
        const couriers = await listCouriersWithStats(db, scope.branchIds ?? undefined);
        res.json({ couriers });
      } catch (err) {
        console.error('Couriers list failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'COURIERS_LIST_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить список курьеров.',
        });
      }
    },
  );

  app.post(
    '/api/admin/logistics/couriers',
    requireAuth,
    requirePermission('orders.update_status', 'branches.edit_local', 'branches.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(CourierCreateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const access = req.access!;
        if (!canAccessBranch(access, parsed.data.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к добавлению курьера в другой филиал.',
          });
          return;
        }

        const outcome = await createCourierServer(db, parsed.data);
        if (!outcome.ok) {
          sendApiError(req, res, {
            status: outcome.status,
            code: outcome.code,
            category: outcome.status === 404 ? 'not_found' : 'validation',
            message: outcome.message,
          });
          return;
        }

        await insertAppLog(
          db,
          'AUDIT',
          'Logistics',
          `${req.principal?.name ?? 'Администратор'} добавил курьера «${outcome.courier.name}» (${outcome.courier.branchId})`,
        );
        await dispatchPendingOutbox(db);
        res.status(201).json({ courier: outcome.courier });
      } catch (err) {
        console.error('Courier create failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'COURIER_CREATE_FAILED',
          category: 'internal',
          message: 'Не удалось добавить курьера.',
        });
      }
    },
  );

  app.patch(
    '/api/admin/logistics/couriers/:id',
    requireAuth,
    requirePermission('orders.update_status', 'branches.edit_local', 'branches.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(CourierPatchSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const existingRow = await db.queryOne<{ branch_id: string }>('SELECT branch_id FROM couriers WHERE id = $1', [id]);
        if (!existingRow) {
          sendApiError(req, res, {
            status: 404,
            code: 'COURIER_NOT_FOUND',
            category: 'not_found',
            message: 'Курьер не найден.',
          });
          return;
        }
        const access = req.access!;
        if (!canAccessBranch(access, existingRow.branch_id)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к редактированию курьера другого филиала.',
          });
          return;
        }
        if (parsed.data.branchId && !canAccessBranch(access, parsed.data.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к переводу курьера в другой филиал.',
          });
          return;
        }

        const outcome = await updateCourierServer(db, id, parsed.data);
        if (!outcome.ok) {
          sendApiError(req, res, {
            status: outcome.status,
            code: outcome.code,
            category: outcome.status === 404 ? 'not_found' : 'validation',
            message: outcome.message,
          });
          return;
        }
        await dispatchPendingOutbox(db);
        res.json({ courier: outcome.courier });
      } catch (err) {
        console.error('Courier patch failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'COURIER_UPDATE_FAILED',
          category: 'internal',
          message: 'Не удалось обновить карточку курьера.',
        });
      }
    },
  );

  app.delete(
    '/api/admin/logistics/couriers/:id',
    requireAuth,
    requirePermission('orders.update_status', 'branches.edit_local', 'branches.edit_global'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const existingRow = await db.queryOne<{ branch_id: string }>('SELECT branch_id FROM couriers WHERE id = $1', [id]);
        if (!existingRow) {
          sendApiError(req, res, {
            status: 404,
            code: 'COURIER_NOT_FOUND',
            category: 'not_found',
            message: 'Курьер не найден.',
          });
          return;
        }
        if (!canAccessBranch(req.access!, existingRow.branch_id)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к удалению курьера другого филиала.',
          });
          return;
        }

        const outcome = await deleteCourierServer(db, id);
        if (!outcome.ok) {
          sendApiError(req, res, {
            status: outcome.status,
            code: outcome.code,
            category: outcome.status === 404 ? 'not_found' : 'conflict',
            message: outcome.message,
          });
          return;
        }

        await insertAppLog(
          db,
          'AUDIT',
          'Logistics',
          `${req.principal?.name ?? 'Администратор'} удалил курьера «${outcome.name}»`,
        );
        await dispatchPendingOutbox(db);
        res.json({ ok: true, id: outcome.id });
      } catch (err) {
        console.error('Courier delete failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'COURIER_DELETE_FAILED',
          category: 'internal',
          message: 'Не удалось удалить курьера.',
        });
      }
    },
  );

  app.get(
    '/api/admin/logistics/dispatches',
    requireAuth,
    requirePermission('orders.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const access = req.access!;
        const requestedBranchRaw = sanitizeString(req.query.branchId, 64);
        const requestedBranch = requestedBranchRaw && requestedBranchRaw !== 'all' ? requestedBranchRaw : null;
        const scope = resolveAuthorizedBranchScope(access, requestedBranch);
        if (!scope.ok) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: `Нет доступа к журналу доставок филиала «${scope.forbiddenBranchId}».`,
          });
          return;
        }
        const courierId = sanitizeString(req.query.courierId, 64) || undefined;
        const activeOnly = String(req.query.activeOnly ?? '').toLowerCase() === 'true';
        const limit = Number(req.query.limit) || 100;
        const dispatches = await listOrderDispatches(db, {
          allowedBranchIds: scope.branchIds ?? undefined,
          courierId,
          activeOnly,
          limit,
        });
        res.json({ dispatches });
      } catch (err) {
        console.error('Dispatches list failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'DISPATCHES_LIST_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить журнал доставок курьеров.',
        });
      }
    },
  );

  app.post(
    '/api/admin/logistics/orders/:orderId/assign-courier',
    requireAuth,
    requirePermission('orders.update_status'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(AssignCourierSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const orderId = sanitizeString(req.params.orderId, 64);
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
            message: 'Нет доступа к заказам другого филиала.',
          });
          return;
        }

        const outcome = await assignCourierToOrder(db, {
          orderId,
          courierId: parsed.data.courierId,
          actorName: req.principal?.name ?? 'Оператор',
          note: parsed.data.note,
        });
        if (!outcome.ok) {
          sendApiError(req, res, {
            status: outcome.status,
            code: outcome.code,
            category: outcome.status === 409 ? 'conflict' : outcome.status === 404 ? 'not_found' : 'validation',
            message: outcome.message,
          });
          return;
        }

        await dispatchPendingOutbox(db);
        res.json({
          order: projectOrderForAccess(outcome.order, req.access!),
          dispatch: outcome.dispatch,
        });
      } catch (err) {
        console.error('Assign courier failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'ASSIGN_COURIER_FAILED',
          category: 'internal',
          message: 'Не удалось назначить курьера на заказ.',
        });
      }
    },
  );

  app.post(
    '/api/admin/logistics/orders/:orderId/unassign-courier',
    requireAuth,
    requirePermission('orders.update_status'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(UnassignCourierSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const orderId = sanitizeString(req.params.orderId, 64);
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
            message: 'Нет доступа к заказам другого филиала.',
          });
          return;
        }

        const outcome = await unassignCourierFromOrder(db, {
          orderId,
          actorName: req.principal?.name ?? 'Оператор',
          reason: parsed.data.reason,
        });
        if (!outcome.ok) {
          sendApiError(req, res, {
            status: outcome.status,
            code: outcome.code,
            category: 'not_found',
            message: outcome.message,
          });
          return;
        }

        await dispatchPendingOutbox(db);
        res.json({ order: projectOrderForAccess(outcome.order, req.access!) });
      } catch (err) {
        console.error('Unassign courier failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'UNASSIGN_COURIER_FAILED',
          category: 'internal',
          message: 'Не удалось снять курьера с заказа.',
        });
      }
    },
  );

  app.post(
    '/api/admin/logistics/sla-check',
    requireAuth,
    requirePermission('orders.read', 'branches.edit_local', 'branches.edit_global'),
    async (req, res) => {
      try {
        const db = await getDb();
        const result = await runSlaWatchdog(db);
        await dispatchPendingOutbox(db);
        res.json({ result });
      } catch (err) {
        console.error('SLA watchdog check failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'SLA_CHECK_FAILED',
          category: 'internal',
          message: 'Не удалось выполнить проверку SLA-нарушений.',
        });
      }
    },
  );

  // Chapter 23 (ARC-170): Branch Dining Tables, QR Codes & Waiter Calls
  registerTablesRoutes(app);

  // Chapter 25 (ARC-180..ARC-182): Table Reservations & Hostess Desk
  registerReservationsRoutes(app);
}
