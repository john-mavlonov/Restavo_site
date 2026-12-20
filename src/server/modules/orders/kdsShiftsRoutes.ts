/**
 * Chapter 22 (ARC-121..ARC-125):
 * Admin routes for KDS Stations & Item-Level Bump Tracking,
 * Branch Portion Stock Limits & Timed Stop-List Auto-Restore,
 * and Branch Cash Shifts (X/Z-Report Reconciliation).
 */

import type { Express } from 'express';
import { requireAuth, requirePermission, type AuthenticatedRequest } from '../../auth.ts';
import { sendApiError } from '../../core/apiErrors.ts';
import {
  BranchStockLimitPutSchema,
  CashShiftCloseSchema,
  CashShiftMovementCreateSchema,
  CashShiftOpenSchema,
  KdsItemBumpSchema,
  KitchenStationCreateSchema,
  KitchenStationPatchSchema,
} from '../../core/contracts.ts';
import {
  addCashShiftMovement,
  bumpOrderKdsItem,
  closeCashShift,
  createKitchenStation,
  deleteBranchStockLimit,
  deleteKitchenStation,
  getCashShiftById,
  getKdsBoardSnapshot,
  getKitchenStationById,
  listBranchStockLimits,
  listCashShifts,
  listKitchenStations,
  openCashShift,
  sweepExpiredBranchStopLists,
  updateKitchenStation,
  upsertBranchStockLimit,
} from '../../core/kitchenShiftsEngine.ts';
import { canAccessBranch, resolveAuthorizedBranchScope } from '../../core/rbac.ts';
import { sanitizeString } from '../../core/sanitize.ts';
import { parseZodOrRespond } from '../../core/validation.ts';
import { getDb, getOrderById } from '../../db.ts';
import { sseHub } from '../../sseHub.ts';

export function registerKdsShiftsRoutes(app: Express): void {
  // =========================================================================
  // ARC-121: KITCHEN STATIONS & KDS ITEM BUMPS
  // =========================================================================

  app.get(
    '/api/admin/kds/stations',
    requireAuth,
    requirePermission('orders.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const access = req.access!;
        const branchId = req.query.branchId ? sanitizeString(String(req.query.branchId), 64) : undefined;
        const scope = resolveAuthorizedBranchScope(access, branchId && branchId !== 'all' ? branchId : undefined);
        if (!scope.ok) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к цехам KDS чужого филиала.',
          });
          return;
        }
        const stations = await listKitchenStations(
          db,
          branchId && branchId !== 'all' ? branchId : undefined,
          scope.branchIds,
        );
        res.json({ stations });
      } catch (err) {
        console.error('List KDS stations failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'KDS_STATIONS_LIST_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить цеха KDS.',
        });
      }
    },
  );

  app.post(
    '/api/admin/kds/stations',
    requireAuth,
    requirePermission('branches.edit_local'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(KitchenStationCreateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const access = req.access!;
        if (parsed.data.branchId) {
          if (!canAccessBranch(access, parsed.data.branchId)) {
            sendApiError(req, res, {
              status: 403,
              code: 'BRANCH_SCOPE_DENIED',
              category: 'forbidden',
              message: 'Нет доступа к созданию цеха в чужом филиале.',
            });
            return;
          }
        } else if (access.branchScoped) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Менеджер филиала может создавать цех только для своего филиала.',
          });
          return;
        }
        const db = await getDb();
        const station = await createKitchenStation(db, parsed.data, req.principal!.name);
        res.status(201).json({ station });
      } catch (err) {
        console.error('Create KDS station failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'KDS_STATION_CREATE_FAILED',
          category: 'internal',
          message: 'Не удалось создать цех KDS.',
        });
      }
    },
  );

  app.patch(
    '/api/admin/kds/stations/:id',
    requireAuth,
    requirePermission('branches.edit_local'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(KitchenStationPatchSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const access = req.access!;
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const existing = await getKitchenStationById(db, id);
        if (!existing) {
          sendApiError(req, res, {
            status: 404,
            code: 'KDS_STATION_NOT_FOUND',
            category: 'not_found',
            message: 'Цех KDS не найден.',
          });
          return;
        }
        if (existing.branchId ? !canAccessBranch(access, existing.branchId) : access.branchScoped) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к изменению этого цеха KDS.',
          });
          return;
        }
        if (parsed.data.branchId !== undefined) {
          if (parsed.data.branchId ? !canAccessBranch(access, parsed.data.branchId) : access.branchScoped) {
            sendApiError(req, res, {
              status: 403,
              code: 'BRANCH_SCOPE_DENIED',
              category: 'forbidden',
              message: 'Нет доступа к переносу цеха в выбранный филиал.',
            });
            return;
          }
        }
        const station = await updateKitchenStation(db, id, parsed.data, req.principal!.name);
        res.json({ station });
      } catch (err) {
        console.error('Update KDS station failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'KDS_STATION_UPDATE_FAILED',
          category: 'internal',
          message: 'Не удалось обновить цех KDS.',
        });
      }
    },
  );

  app.delete(
    '/api/admin/kds/stations/:id',
    requireAuth,
    requirePermission('branches.edit_local'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const access = req.access!;
        const id = sanitizeString(req.params.id, 64);
        const existing = await getKitchenStationById(db, id);
        if (!existing) {
          sendApiError(req, res, {
            status: 404,
            code: 'KDS_STATION_NOT_FOUND',
            category: 'not_found',
            message: 'Цех KDS не найден.',
          });
          return;
        }
        if (existing.branchId ? !canAccessBranch(access, existing.branchId) : access.branchScoped) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к удалению этого цеха KDS.',
          });
          return;
        }
        await deleteKitchenStation(db, id, req.principal!.name);
        res.json({ ok: true, id });
      } catch (err) {
        console.error('Delete KDS station failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'KDS_STATION_DELETE_FAILED',
          category: 'internal',
          message: 'Не удалось удалить цех KDS.',
        });
      }
    },
  );

  app.get(
    '/api/admin/kds/board',
    requireAuth,
    requirePermission('orders.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const access = req.access!;
        const branchId = req.query.branchId ? sanitizeString(String(req.query.branchId), 64) : undefined;
        const scope = resolveAuthorizedBranchScope(access, branchId && branchId !== 'all' ? branchId : undefined);
        if (!scope.ok) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к экрану кухни чужого филиала.',
          });
          return;
        }
        const board = await getKdsBoardSnapshot(db, scope.branchIds, branchId);
        res.json(board);
      } catch (err) {
        console.error('KDS board fetch failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'KDS_BOARD_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить экран кухни KDS.',
        });
      }
    },
  );

  app.patch(
    '/api/admin/kds/orders/:orderId/items/:lineKey',
    requireAuth,
    requirePermission('orders.update_status'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(KdsItemBumpSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const orderId = sanitizeString(req.params.orderId, 64);
        const lineKey = sanitizeString(decodeURIComponent(String(req.params.lineKey ?? '')), 120);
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
            message: 'Нет доступа к тикетам чужого филиала.',
          });
          return;
        }

        const out = await bumpOrderKdsItem(
          db,
          order,
          lineKey,
          parsed.data.status,
          req.principal!.name,
          parsed.data.stationId,
        );
        sseHub.broadcastOrder('order:updated', order);
        res.json(out);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Не удалось обновить позицию KDS.';
        const status = msg.includes('не найдена') ? 404 : 500;
        sendApiError(req, res, {
          status,
          code: status === 404 ? 'KDS_ITEM_NOT_FOUND' : 'KDS_BUMP_FAILED',
          category: status === 404 ? 'not_found' : 'internal',
          message: msg,
        });
      }
    },
  );

  // =========================================================================
  // ARC-122: BRANCH PORTION STOCK LIMITS & TIMED STOP-LIST AUTO-RESTORE
  // =========================================================================

  app.get(
    '/api/admin/kds/stock-limits',
    requireAuth,
    requirePermission('catalog.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const access = req.access!;
        const branchId = req.query.branchId ? sanitizeString(String(req.query.branchId), 64) : undefined;
        const scope = resolveAuthorizedBranchScope(access, branchId && branchId !== 'all' ? branchId : undefined);
        if (!scope.ok) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к стоп-листу чужого филиала.',
          });
          return;
        }
        const limits = await listBranchStockLimits(db, scope.branchIds, branchId);
        res.json({ limits });
      } catch (err) {
        console.error('List branch stock limits failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'STOCK_LIMITS_LIST_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить стоп-лист и лимиты порций.',
        });
      }
    },
  );

  app.put(
    '/api/admin/kds/stock-limits',
    requireAuth,
    requirePermission('catalog.edit_branch_stock'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(BranchStockLimitPutSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        if (!canAccessBranch(req.access!, parsed.data.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нельзя изменять стоп-лист чужого филиала.',
          });
          return;
        }
        const db = await getDb();
        const limit = await upsertBranchStockLimit(db, parsed.data, req.principal!.name);
        sseHub.broadcastEvent('catalog:updated', {
          branchId: parsed.data.branchId,
          productId: parsed.data.productId,
          ts: Date.now(),
        });
        res.json({ limit });
      } catch (err) {
        console.error('Upsert branch stock limit failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'STOCK_LIMIT_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить лимит порций.',
        });
      }
    },
  );

  app.delete(
    '/api/admin/kds/stock-limits/:branchId/:productId',
    requireAuth,
    requirePermission('catalog.edit_branch_stock'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const branchId = sanitizeString(req.params.branchId, 64);
        const productId = sanitizeString(req.params.productId, 64);
        if (!canAccessBranch(req.access!, branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нельзя изменять стоп-лист чужого филиала.',
          });
          return;
        }
        const db = await getDb();
        const deleted = await deleteBranchStockLimit(db, branchId, productId, req.principal!.name);
        if (!deleted) {
          sendApiError(req, res, {
            status: 404,
            code: 'STOCK_LIMIT_NOT_FOUND',
            category: 'not_found',
            message: 'Запись ограничения не найдена.',
          });
          return;
        }
        sseHub.broadcastEvent('catalog:updated', { branchId, productId, ts: Date.now() });
        res.json({ ok: true, branchId, productId });
      } catch (err) {
        console.error('Delete branch stock limit failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'STOCK_LIMIT_DELETE_FAILED',
          category: 'internal',
          message: 'Не удалось удалить ограничение.',
        });
      }
    },
  );

  app.post(
    '/api/admin/kds/stock-limits/sweep',
    requireAuth,
    requirePermission('catalog.edit_branch_stock'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const scope = resolveAuthorizedBranchScope(req.access!);
        const out = await sweepExpiredBranchStopLists(db, Date.now(), scope.ok ? scope.branchIds : []);
        if (out.restoredCount > 0) {
          sseHub.broadcastEvent('catalog:updated', { restoredCount: out.restoredCount, ts: Date.now() });
        }
        res.json(out);
      } catch (err) {
        console.error('Sweep branch stock limits failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'STOCK_LIMIT_SWEEP_FAILED',
          category: 'internal',
          message: 'Не удалось выполнить авто-возврат стоп-листа.',
        });
      }
    },
  );

  // =========================================================================
  // ARC-123: BRANCH CASH SHIFTS & X/Z-REPORT RECONCILIATION
  // =========================================================================

  app.get(
    '/api/admin/shifts',
    requireAuth,
    requirePermission('finance.read_totals'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const access = req.access!;
        const branchId = req.query.branchId ? sanitizeString(String(req.query.branchId), 64) : undefined;
        const scope = resolveAuthorizedBranchScope(access, branchId && branchId !== 'all' ? branchId : undefined);
        if (!scope.ok) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к кассовым сменам чужого филиала.',
          });
          return;
        }
        const limit = Number(req.query.limit) || 40;
        const shifts = await listCashShifts(db, scope.branchIds, branchId, limit);
        res.json({ shifts });
      } catch (err) {
        console.error('List cash shifts failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CASH_SHIFTS_LIST_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить кассовые смены.',
        });
      }
    },
  );

  app.post(
    '/api/admin/shifts/open',
    requireAuth,
    requirePermission('finance.read_totals'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(CashShiftOpenSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        if (!canAccessBranch(req.access!, parsed.data.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нельзя открыть кассовую смену в чужом филиале.',
          });
          return;
        }
        const db = await getDb();
        const out = await openCashShift(db, parsed.data, req.principal!.name);
        if (!out.ok) {
          sendApiError(req, res, {
            status: out.status,
            code: out.code,
            category: 'conflict',
            message: out.message,
          });
          return;
        }
        res.status(201).json({ shift: out.shift });
      } catch (err) {
        console.error('Open cash shift failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CASH_SHIFT_OPEN_FAILED',
          category: 'internal',
          message: 'Не удалось открыть кассовую смену.',
        });
      }
    },
  );

  app.post(
    '/api/admin/shifts/:id/movements',
    requireAuth,
    requirePermission('finance.read_totals'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(CashShiftMovementCreateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const shiftId = sanitizeString(req.params.id, 64);
        const existing = await getCashShiftById(db, shiftId);
        if (!existing) {
          sendApiError(req, res, {
            status: 404,
            code: 'SHIFT_NOT_FOUND',
            category: 'not_found',
            message: 'Кассовая смена не найдена.',
          });
          return;
        }
        if (!canAccessBranch(req.access!, existing.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к кассовым операциям чужого филиала.',
          });
          return;
        }
        const out = await addCashShiftMovement(db, shiftId, parsed.data, req.principal!.name);
        if (!out.ok) {
          sendApiError(req, res, {
            status: out.status,
            code: out.code,
            category: out.status === 404 ? 'not_found' : 'conflict',
            message: out.message,
          });
          return;
        }
        res.status(201).json({ shift: out.shift, movement: out.movement });
      } catch (err) {
        console.error('Add cash shift movement failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CASH_SHIFT_MOVEMENT_FAILED',
          category: 'internal',
          message: 'Не удалось провести кассовую операцию.',
        });
      }
    },
  );

  app.post(
    '/api/admin/shifts/:id/close',
    requireAuth,
    requirePermission('finance.read_totals'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(CashShiftCloseSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const shiftId = sanitizeString(req.params.id, 64);
        const existing = await getCashShiftById(db, shiftId);
        if (!existing) {
          sendApiError(req, res, {
            status: 404,
            code: 'SHIFT_NOT_FOUND',
            category: 'not_found',
            message: 'Кассовая смена не найдена.',
          });
          return;
        }
        if (!canAccessBranch(req.access!, existing.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к закрытию смены чужого филиала.',
          });
          return;
        }
        const out = await closeCashShift(db, shiftId, parsed.data, req.principal!.name);
        if (!out.ok) {
          sendApiError(req, res, {
            status: out.status,
            code: out.code,
            category: out.status === 404 ? 'not_found' : 'conflict',
            message: out.message,
          });
          return;
        }
        res.json({ shift: out.shift });
      } catch (err) {
        console.error('Close cash shift failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CASH_SHIFT_CLOSE_FAILED',
          category: 'internal',
          message: 'Не удалось закрыть кассовую смену.',
        });
      }
    },
  );
}
