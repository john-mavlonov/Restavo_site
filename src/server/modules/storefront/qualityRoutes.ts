/**
 * Chapter 23 (ARC-171):
 * Admin routes for Quality Control Desk, Real NPS Analytics & Guest Recovery Compensation.
 */

import type { Express } from 'express';
import { requireAuth, requirePermission, type AuthenticatedRequest } from '../../auth.ts';
import { sendApiError } from '../../core/apiErrors.ts';
import {
  QualityIncidentCompensateSchema,
  QualityIncidentCreateSchema,
  QualityIncidentPatchSchema,
} from '../../core/contracts.ts';
import { canAccessBranch, resolveAuthorizedBranchScope } from '../../core/rbac.ts';
import { sanitizeString } from '../../core/sanitize.ts';
import {
  compensateQualityIncident,
  createQualityIncident,
  getQualityIncidentById,
  getQualityOverview,
  updateQualityIncident,
} from '../../core/tablesQualityEngine.ts';
import { parseZodOrRespond } from '../../core/validation.ts';
import { getDb } from '../../db.ts';
import { sseHub } from '../../sseHub.ts';
import type { QualityIncidentStatus } from '../../../types/domain.ts';

export function registerQualityRoutes(app: Express): void {
  app.get(
    '/api/admin/quality/overview',
    requireAuth,
    requirePermission('crm.read', 'orders.read'),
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
            message: 'Нет доступа к показателям качества чужого филиала.',
          });
          return;
        }
        const rawStatus = req.query.status ? String(req.query.status) : 'all';
        const statusFilter = (
          ['all', 'open', 'in_progress', 'resolved', 'dismissed'].includes(rawStatus) ? rawStatus : 'all'
        ) as QualityIncidentStatus | 'all';

        const overview = await getQualityOverview(db, scope.branchIds, branchId, statusFilter);
        res.json(overview);
      } catch (err) {
        console.error('Quality overview failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'QUALITY_OVERVIEW_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить аналитику качества и NPS.',
        });
      }
    },
  );

  app.post(
    '/api/admin/quality/incidents',
    requireAuth,
    requirePermission('orders.update_status', 'crm.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(QualityIncidentCreateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        if (!canAccessBranch(req.access!, parsed.data.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нельзя регистрировать инцидент качества по чужому филиалу.',
          });
          return;
        }
        const db = await getDb();
        const incident = await createQualityIncident(db, parsed.data, req.principal!.name);
        res.status(201).json({ incident });
      } catch (err) {
        console.error('Create quality incident failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'QUALITY_INCIDENT_CREATE_FAILED',
          category: 'internal',
          message: 'Не удалось создать инцидент качества.',
        });
      }
    },
  );

  app.patch(
    '/api/admin/quality/incidents/:id',
    requireAuth,
    requirePermission('orders.update_status', 'crm.read'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(QualityIncidentPatchSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const existing = await getQualityIncidentById(db, id);
        if (!existing) {
          sendApiError(req, res, {
            status: 404,
            code: 'INCIDENT_NOT_FOUND',
            category: 'not_found',
            message: 'Инцидент качества не найден.',
          });
          return;
        }
        if (!canAccessBranch(req.access!, existing.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к инциденту чужого филиала.',
          });
          return;
        }
        const updated = await updateQualityIncident(db, id, parsed.data, req.principal!.name);
        res.json({ incident: updated });
      } catch (err) {
        console.error('Update quality incident failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'QUALITY_INCIDENT_UPDATE_FAILED',
          category: 'internal',
          message: 'Не удалось обновить инцидент качества.',
        });
      }
    },
  );

  app.post(
    '/api/admin/quality/incidents/:id/compensate',
    requireAuth,
    requirePermission('orders.refund', 'crm.manage_bonuses', 'marketing.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(QualityIncidentCompensateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const existing = await getQualityIncidentById(db, id);
        if (!existing) {
          sendApiError(req, res, {
            status: 404,
            code: 'INCIDENT_NOT_FOUND',
            category: 'not_found',
            message: 'Инцидент качества не найден.',
          });
          return;
        }
        if (!canAccessBranch(req.access!, existing.branchId)) {
          sendApiError(req, res, {
            status: 403,
            code: 'BRANCH_SCOPE_DENIED',
            category: 'forbidden',
            message: 'Нет доступа к компенсации по чужому филиалу.',
          });
          return;
        }

        const roleLimit = req.access!.limits?.maxBonusAdjustWithoutApproval;
        const maxBonusLimit =
          req.access!.baseRole === 'SUPER_ADMIN' || roleLimit === undefined || roleLimit === null
            ? null
            : Number(roleLimit);

        const out = await compensateQualityIncident(db, id, parsed.data, req.principal!.name, maxBonusLimit);
        if (!out.ok) {
          sendApiError(req, res, {
            status: out.status,
            code: out.code,
            category:
              out.status === 404
                ? 'not_found'
                : out.status === 403
                  ? 'forbidden'
                  : out.status === 409
                    ? 'conflict'
                    : 'validation',
            message: out.message,
          });
          return;
        }

        if (out.incident.customerId) {
          sseHub.broadcastEvent('customers:updated', {
            customerId: out.incident.customerId,
            branchId: out.incident.branchId,
            ts: Date.now(),
          });
        }
        res.json({
          incident: out.incident,
          promoCode: out.promoCode,
          newBonusBalance: out.newBonusBalance,
        });
      } catch (err) {
        console.error('Compensate quality incident failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'QUALITY_COMPENSATE_FAILED',
          category: 'internal',
          message: 'Не удалось оформить компенсацию гостю.',
        });
      }
    },
  );
}
