import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export const API_VERSION = '1.0';
export const API_CANONICAL_PREFIX = '/api/v1';

export interface RequestContext {
  requestId: string;
  traceId: string;
  startedAtMs: number;
  apiVersion: string;
  originalApiPath: string;
  usedCanonicalV1: boolean;
}

declare global {
  namespace Express {
    interface Request {
      context?: RequestContext;
    }
  }
}

function sanitizeHeaderId(raw: string | undefined, maxLen = 64): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  return /^[a-zA-Z0-9._:-]+$/.test(trimmed) ? trimmed : null;
}

export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incomingRequestId = sanitizeHeaderId(
    typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'] : undefined,
  );
  const incomingTraceId = sanitizeHeaderId(
    typeof req.headers['x-trace-id'] === 'string' ? req.headers['x-trace-id'] : undefined,
  );

  const requestId =
    incomingRequestId || `req_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const traceId = incomingTraceId || requestId;
  const startedAtMs = Date.now();
  const originalApiPath = req.path;
  const usedCanonicalV1 = req.path === '/api/v1' || req.path.startsWith('/api/v1/');

  req.context = {
    requestId,
    traceId,
    startedAtMs,
    apiVersion: API_VERSION,
    originalApiPath,
    usedCanonicalV1,
  };

  res.setHeader('X-Request-Id', requestId);
  res.setHeader('X-Trace-Id', traceId);
  res.setHeader('X-API-Version', API_VERSION);
  if (req.path.startsWith('/api/')) {
    res.setHeader('X-API-Lifecycle', usedCanonicalV1 ? 'canonical-v1' : 'alias-v1');
  }

  next();
}

/**
 * Normalizes canonical /api/v1/* requests onto the single set of registered /api/*
 * route handlers without duplicating Express routers or business logic.
 */
export function apiVersionRewriteMiddleware(req: Request, _res: Response, next: NextFunction): void {
  if (req.url === '/api/v1' || req.url.startsWith('/api/v1/') || req.url.startsWith('/api/v1?')) {
    req.url = req.url.replace(/^\/api\/v1(?=\/|\?|$)/, '/api');
  }
  next();
}

export function getRequestId(req: Request): string {
  return req.context?.requestId || 'unknown';
}
