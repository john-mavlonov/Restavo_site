/**
 * Chapter 23 (ARC-170):
 * Public & Admin routes for Branch Dining Tables, Printable QR Codes,
 * and Live Waiter Service Call Queue.
 */

import type { Express } from 'express';
import { requireAuth, requirePermission, type AuthenticatedRequest } from '../../auth.ts';
import { sendApiError } from '../../core/apiErrors.ts';
import {
  BranchTableCreateSchema,
  BranchTablePatchSchema,
  PublicTableCallCreateSchema,
  TableCallStatusPatchSchema,
} from '../../core/contracts.ts';
import { canAccessBranch, resolveAuthorizedBranchScope } from '../../core/rbac.ts';
import { sanitizeString } from '../../core/sanitize.ts';
import {
  createBranchTable,
  createPublicTableServiceCall,
  deleteBranchTable,
  generateTableQrAssets,
  getBranchTableById,
  getTableServiceCallById,
  listBranchTables,
  listTableServiceCalls,
  resolvePublicTableByToken,
  updateBranchTable,
  updateTableServiceCallStatus,
} from '../../core/tablesQualityEngine.ts';
import { parseZodOrRespond } from '../../core/validation.ts';
import { getDb } from '../../db.ts';
import { sseHub } from '../../sseHub.ts';

const PUBLIC_CALL_RATE_WINDOW_MS = 60_000;
const PUBLIC_CALL_RATE_MAX = 15;
const publicCallRateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkTableCallRateLimit(ip: string): boolean {
  const now = Date.now();
  const bucket = publicCallRateBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    publicCallRateBuckets.set(ip, { count: 1, resetAt: now + PUBLIC_CALL_RATE_WINDOW_MS });
    return true;
  }
  if (bucket.count >= PUBLIC_CALL_RATE_MAX) return false;
  bucket.count += 1;
  return true;
}

export function registerTablesRoutes(app: Express): void {
  // =========================================================================
  // PUBLIC QR TABLE RESOLUTION & WAITER CALL
  // =========================================================================

  app.get('/api/public/tables/:token', async (req, res) => {
    try {
      const token = sanitizeString(req.params.token, 64);
      const db = await getDb();
      const context = await resolvePublicTableByToken(db, token);
      if (!context) {
        sendApiError(req, res, {
          status: 404,
          code: 'TABLE_NOT_FOUND',
          category: 'not_found',
          message: 'Стол по этому QR-коду не найден или отключён.',
        });
        return;
      }
      res.json({ table: context });
    } catch (err) {
      console.error('Resolve public table QR failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'TABLE_RESOLVE_FAILED',
        category: 'internal',
        message: 'Не удалось распознать QR-код стола.',
      });
    }
  });

  app.post('/api/public/tables/:token/call', async (req, res) => {
    try {
      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      if (!checkTableCallRateLimit(clientIp)) {
        sendApiError(req, res, {
          status: 429,
          code: 'RATE_LIMIT_EXCEEDED',
          category: 'rate_limit',
          message: 'Слишком много вызовов за минуту. Подождите немного.',
        });
        return;
      }

      const parsed = parseZodOrRespond(PublicTableCallCreateSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;

      const token = sanitizeString(req.params.token, 64);
      const db = await getDb();
      const out = await createPublicTableServiceCall(db, token, parsed.data);
      if (!out.ok) {
        sendApiError(req, res, {
          status: out.status,
          code: out.code,
          category: out.status === 404 ? 'not_found' : 'conflict',
          message: out.message,
        });
        return;
      }

      if (!out.deduplicated) {
        sseHub.broadcastEvent('branches:updated', {
          branchId: out.call.branchId,
          tableCallId: out.call.id,
          tableNumber: out.call.tableNumber,
          callType: out.call.callType,
          ts: Date.now(),
        });
      }

      res.status(out.deduplicated ? 200 : 201).json({
        call: out.call,
        deduplicated: out.deduplicated,
      });
    } catch (err) {
      console.error('Create public table call failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'TABLE_CALL_FAILED',
        category: 'internal',
        message: 'Не удалось отправить вызов персоналу.',
      });
    }
  });

  // =========================================================================
  // ADMIN WAITER SERVICE CALLS (REGISTERED BEFORE /api/admin/tables/:id)
  // =========================================================================

  app.get(
    '/api/admin/tables/calls',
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
            message: 'Нет доступа к вызовам столов чужого филиала.',
          });
          return;
        }
        const includeResolved = String(req.query.includeResolved ?? '') === 'true';
        const calls = await listTableServiceCalls(db, scope.branchIds, branchId, includeResolved);
        res.json({ calls });
      } catch (err) {
        console.error('List table service calls failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'TABLE_CALLS_LIST_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить вызовы официанта.',
        });
      }
    },
  );

  app.patch(
    '/api/admin/tables/calls/:id',
    requireAuth,
    requirePermission('orders.update_status'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(TableCallStatusPatchSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const existing = await getTableServiceCallById(db, id);
        if (!existing) {
          sendApiError(req, res, {
            status: 404,
            code: 'TABLE_CALL_NOT_FOUND',
            category: 'not_found',
            message: 'Вызов стола не найден.',
          });
          return;
        }
        if (!canAccessBranch(req.access!, existing.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к вызовам чужого филиала.',
          });
          return;
        }
        const updated = await updateTableServiceCallStatus(db, id, parsed.data.status, req.principal!.name);
        sseHub.broadcastEvent('branches:updated', {
          branchId: existing.branchId,
          tableCallId: id,
          status: parsed.data.status,
          ts: Date.now(),
        });
        res.json({ call: updated });
      } catch (err) {
        console.error('Update table service call failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'TABLE_CALL_UPDATE_FAILED',
          category: 'internal',
          message: 'Не удалось обновить статус вызова.',
        });
      }
    },
  );

  // =========================================================================
  // ADMIN BRANCH TABLES CRUD & QR EXPORT
  // =========================================================================

  app.get(
    '/api/admin/tables',
    requireAuth,
    requirePermission('branches.read'),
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
            message: 'Нет доступа к столам чужого филиала.',
          });
          return;
        }
        const tables = await listBranchTables(db, scope.branchIds, branchId);
        res.json({ tables });
      } catch (err) {
        console.error('List branch tables failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'TABLES_LIST_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить список столов.',
        });
      }
    },
  );

  app.post(
    '/api/admin/tables',
    requireAuth,
    requirePermission('branches.edit_local'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(BranchTableCreateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        if (!canAccessBranch(req.access!, parsed.data.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нельзя создавать столы в чужом филиале.',
          });
          return;
        }
        const db = await getDb();
        const out = await createBranchTable(db, parsed.data, req.principal!.name);
        if (!out.ok) {
          sendApiError(req, res, {
            status: out.status,
            code: out.code,
            category: out.status === 404 ? 'not_found' : 'conflict',
            message: out.message,
          });
          return;
        }
        res.status(201).json({ table: out.table });
      } catch (err) {
        console.error('Create branch table failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'TABLE_CREATE_FAILED',
          category: 'internal',
          message: 'Не удалось создать стол.',
        });
      }
    },
  );

  app.get(
    '/api/admin/tables/:id/qr',
    requireAuth,
    requirePermission('branches.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const table = await getBranchTableById(db, id);
        if (!table) {
          sendApiError(req, res, {
            status: 404,
            code: 'TABLE_NOT_FOUND',
            category: 'not_found',
            message: 'Стол не найден.',
          });
          return;
        }
        if (!canAccessBranch(req.access!, table.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к QR-коду стола чужого филиала.',
          });
          return;
        }
        const rawProto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim().toLowerCase() || req.protocol || 'http';
        const safeProto = rawProto === 'https' ? 'https' : 'http';
        const rawHost = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host') || 'localhost:3000';
        const safeHost = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost) ? rawHost : 'localhost:3000';
        const origin = process.env.APP_URL?.trim() || `${safeProto}://${safeHost}`;
        const qr = await generateTableQrAssets(table, origin);
        res.json({ table, ...qr });
      } catch (err) {
        console.error('Generate table QR failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'TABLE_QR_FAILED',
          category: 'internal',
          message: 'Не удалось сгенерировать QR-код стола.',
        });
      }
    },
  );

  app.patch(
    '/api/admin/tables/:id',
    requireAuth,
    requirePermission('branches.edit_local'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(BranchTablePatchSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const existing = await getBranchTableById(db, id);
        if (!existing) {
          sendApiError(req, res, {
            status: 404,
            code: 'TABLE_NOT_FOUND',
            category: 'not_found',
            message: 'Стол не найден.',
          });
          return;
        }
        if (!canAccessBranch(req.access!, existing.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к редактированию стола чужого филиала.',
          });
          return;
        }
        const out = await updateBranchTable(db, id, parsed.data, req.principal!.name);
        if (!out.ok) {
          sendApiError(req, res, {
            status: out.status,
            code: out.code,
            category: out.status === 404 ? 'not_found' : 'conflict',
            message: out.message,
          });
          return;
        }
        res.json({ table: out.table });
      } catch (err) {
        console.error('Update branch table failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'TABLE_UPDATE_FAILED',
          category: 'internal',
          message: 'Не удалось обновить параметры стола.',
        });
      }
    },
  );

  app.delete(
    '/api/admin/tables/:id',
    requireAuth,
    requirePermission('branches.edit_local'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const existing = await getBranchTableById(db, id);
        if (!existing) {
          sendApiError(req, res, {
            status: 404,
            code: 'TABLE_NOT_FOUND',
            category: 'not_found',
            message: 'Стол не найден.',
          });
          return;
        }
        if (!canAccessBranch(req.access!, existing.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к удалению стола чужого филиала.',
          });
          return;
        }
        await deleteBranchTable(db, id, req.principal!.name);
        res.json({ ok: true, id });
      } catch (err) {
        console.error('Delete branch table failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'TABLE_DELETE_FAILED',
          category: 'internal',
          message: 'Не удалось удалить стол.',
        });
      }
    },
  );
}
