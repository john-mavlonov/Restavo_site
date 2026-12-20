import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import type {
  ApiErrorCategory,
  ApiErrorEnvelope,
  ApiFieldError,
} from '../../types/domain.ts';
import { getDb } from '../db.ts';
import { getRequestId } from './requestContext.ts';

export interface SendApiErrorOptions {
  status: number;
  code: string;
  category: ApiErrorCategory;
  message: string;
  fieldErrors?: ApiFieldError[];
  warnings?: string[];
  context?: Record<string, unknown>;
  /** Set to false to skip writing into api_error_events (e.g. unit-only noise) */
  persistEvent?: boolean;
}

const MAX_MESSAGE_LENGTH = 500;
const MAX_PATH_LENGTH = 240;

function sanitizeErrorPath(req: Request): string {
  const raw = req.context?.originalApiPath || req.path || '/api';
  const withoutQuery = raw.split('?')[0] || '/api';
  return withoutQuery.slice(0, MAX_PATH_LENGTH);
}

async function persistApiErrorEvent(
  req: Request,
  status: number,
  code: string,
  category: ApiErrorCategory,
  message: string,
  fieldErrors?: ApiFieldError[],
): Promise<void> {
  try {
    const db = await getDb();
    const now = Date.now();
    const requestId = getRequestId(req);
    const actorRole =
      (req as { principal?: { role?: string } }).principal?.role ?? null;
    await db.query(
      `INSERT INTO api_error_events (
        id, request_id, method, path, status_code, error_code, category,
        message, actor_role, field_errors_json, created_at, created_at_ms
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        `err_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
        requestId,
        req.method.toUpperCase().slice(0, 12),
        sanitizeErrorPath(req),
        status,
        code.slice(0, 64),
        category,
        message.slice(0, MAX_MESSAGE_LENGTH),
        actorRole,
        fieldErrors && fieldErrors.length > 0 ? JSON.stringify(fieldErrors.slice(0, 25)) : null,
        new Date(now).toISOString(),
        now,
      ],
    );
  } catch {
    // Never fail an HTTP error response because diagnostics persistence encountered an issue.
  }
}

export function sendApiError(req: Request, res: Response, opts: SendApiErrorOptions): Response {
  const requestId = getRequestId(req);
  const envelope: ApiErrorEnvelope = {
    error: {
      code: opts.code,
      category: opts.category,
      message: opts.message,
      requestId,
      ...(opts.fieldErrors && opts.fieldErrors.length > 0 ? { fieldErrors: opts.fieldErrors } : {}),
      ...(opts.warnings && opts.warnings.length > 0 ? { warnings: opts.warnings } : {}),
      ...(opts.context && Object.keys(opts.context).length > 0 ? { context: opts.context } : {}),
    },
  };

  if (opts.persistEvent !== false) {
    void persistApiErrorEvent(req, opts.status, opts.code, opts.category, opts.message, opts.fieldErrors);
  }

  return res.status(opts.status).json(envelope);
}

export function formatRevisionEtag(revision: number): string {
  const safe = Number.isInteger(revision) && revision > 0 ? revision : 1;
  return `"rev-${safe}"`;
}

/**
 * Extracts optimistic concurrency revision from `If-Match` header (e.g. `"rev-3"`, `W/"rev-3"`, `3`)
 * or `expectedRevision` body field. Returns `undefined` when not supplied, or `null` when malformed.
 */
export function parseExpectedRevision(req: Request): number | null | undefined {
  const rawHeader = typeof req.headers['if-match'] === 'string' ? req.headers['if-match'].trim() : '';
  const bodyValue =
    req.body && typeof req.body === 'object' && 'expectedRevision' in req.body
      ? (req.body as { expectedRevision?: unknown }).expectedRevision
      : undefined;

  if (rawHeader) {
    const cleaned = rawHeader.replace(/^W\//i, '').replace(/^"+|"+$/g, '').trim();
    const match = /^(?:rev-)?(\d+)$/i.exec(cleaned);
    if (!match) return null;
    const parsed = Number.parseInt(match[1], 10);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }

  if (bodyValue !== undefined && bodyValue !== null && bodyValue !== '') {
    const parsed = typeof bodyValue === 'number' ? bodyValue : Number.parseInt(String(bodyValue), 10);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }

  return undefined;
}

export function computeRecordDiff(
  current: Record<string, unknown>,
  attemptedPatch: Record<string, unknown>,
): Record<string, { serverValue: unknown; attemptedValue: unknown }> {
  const diff: Record<string, { serverValue: unknown; attemptedValue: unknown }> = {};
  for (const [key, attemptedValue] of Object.entries(attemptedPatch)) {
    if (key === 'expectedRevision' || attemptedValue === undefined) continue;
    const serverValue = current[key];
    if (JSON.stringify(serverValue) !== JSON.stringify(attemptedValue)) {
      diff[key] = { serverValue, attemptedValue };
    }
  }
  return diff;
}
