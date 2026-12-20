import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { PermissionKey, SecurityPolicyConfig, UserRole } from '../types/domain.ts';
import type { PgDatabase } from './pg/client.ts';
import { getDb, getUserById } from './db.ts';
import {
  createStaffSessionRecord,
  isSessionStepUpActive,
  validateStaffSessionRecord,
} from './core/staffSessions.ts';
import {
  hasEffectivePermission,
  resolveEffectiveAccess,
  type EffectiveAccessContext,
} from './core/rbac.ts';
import { sendApiError } from './core/apiErrors.ts';
import { recordSecurityAnomaly } from './core/defenseInDepth.ts';

export interface AuthPrincipal {
  userId: string;
  email: string;
  name: string;
  role: UserRole;
  branchIds: string[];
  authMethod: 'password' | 'passcode' | 'ed25519_sso' | 'invitation';
  sessionId?: string;
  mfaVerified?: boolean;
  mfaEnabled?: boolean;
  stepUpActive?: boolean;
}

export interface AuthenticatedRequest extends Request {
  principal?: AuthPrincipal;
  access?: EffectiveAccessContext;
}

const SESSION_TTL_SEC = 60 * 60 * 24 * 7; // absolute token cap; server-side staff_sessions enforces idle/absolute TTL
const SESSION_SECRET =
  (process.env.AUTH_SESSION_SECRET && process.env.AUTH_SESSION_SECRET.length >= 16
    ? process.env.AUTH_SESSION_SECRET
    : process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
      ? process.env.SESSION_SECRET
      : crypto
          .createHash('sha256')
          .update(`restavo-session-secret:${process.env.DATABASE_URL || process.cwd()}`)
          .digest('hex'));

// Short-lived single-use SSE tickets (30s TTL) so EventSource never sends long-lived Bearer tokens in URLs
interface SseTicketEntry {
  principal: AuthPrincipal;
  expiresAtMs: number;
}
const sseTickets = new Map<string, SseTicketEntry>();

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function getConfiguredAdminPasscode(): string {
  const raw = (process.env.ADMIN_PASSCODE ?? '').trim();
  const unquoted =
    (raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))
      ? raw.slice(1, -1).trim()
      : raw;
  if (!unquoted || unquoted === 'MY_ADMIN_PASSCODE') {
    return '';
  }
  return unquoted;
}

function timingSafeEqualsString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyEnvAdminPasscode(candidate: string): boolean {
  const configured = getConfiguredAdminPasscode();
  if (!configured || !candidate) return false;
  return timingSafeEqualsString(candidate, configured) || timingSafeEqualsString(candidate.trim(), configured);
}

export function hasEnvAdminPasscode(): boolean {
  return getConfiguredAdminPasscode().length > 0;
}

/**
 * ARC-156: Uncontrolled ADMIN_PASSCODE bypass is strictly forbidden in production.
 * In local dev/preview it is allowed only when explicitly enabled in SecurityPolicyConfig.
 */
export function isEnvPasscodeLoginAllowed(policy: SecurityPolicyConfig): boolean {
  if (process.env.NODE_ENV === 'production') return false;
  return hasEnvAdminPasscode() && policy.allowEnvPasscodeInDev;
}

export function extractClientMeta(req: Request): { ipAddress: string; userAgent: string } {
  const forwarded = req.headers['x-forwarded-for'];
  const rawIp =
    typeof forwarded === 'string' && forwarded.trim()
      ? forwarded.split(',')[0].trim()
      : req.ip || req.socket?.remoteAddress || '127.0.0.1';
  const rawUa = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : 'RESTAVO Client';
  return {
    ipAddress: rawIp.slice(0, 64),
    userAgent: rawUa.slice(0, 220),
  };
}

export function signSessionToken(principal: AuthPrincipal): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = {
    sub: principal.userId,
    sid: principal.sessionId,
    email: principal.email,
    name: principal.name,
    role: principal.role,
    branchIds: principal.branchIds,
    authMethod: principal.authMethod,
    mfa: Boolean(principal.mfaVerified),
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SEC,
  };
  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest();
  return `${payloadB64}.${base64UrlEncode(sig)}`;
}

/**
 * Creates a managed server-side `staff_sessions` record in PostgreSQL and returns a signed token bound to `sessionId`.
 */
export async function issueManagedSession(
  db: PgDatabase,
  principal: Omit<AuthPrincipal, 'sessionId'>,
  meta: {
    ipAddress: string;
    userAgent: string;
    mfaVerified?: boolean;
    stepUpVerifiedAtMs?: number | null;
  },
): Promise<{ token: string; sessionId: string; principal: AuthPrincipal }> {
  const sessionId = `sess-${crypto.randomUUID()}`;
  const fullPrincipal: AuthPrincipal = {
    ...principal,
    sessionId,
    mfaVerified: Boolean(meta.mfaVerified ?? principal.mfaVerified),
    stepUpActive: Boolean(meta.stepUpVerifiedAtMs),
  };
  const token = signSessionToken(fullPrincipal);
  await createStaffSessionRecord(db, {
    sessionId,
    userId: fullPrincipal.userId,
    token,
    authMethod: fullPrincipal.authMethod,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    mfaVerified: Boolean(fullPrincipal.mfaVerified),
    stepUpVerifiedAtMs: meta.stepUpVerifiedAtMs ?? null,
  });
  return { token, sessionId, principal: fullPrincipal };
}

export async function verifySessionToken(
  token: string,
  db?: PgDatabase,
): Promise<AuthPrincipal | null> {
  if (!token || !token.includes('.')) return null;
  const [payloadB64, sigB64] = token.split('.');
  if (!payloadB64 || !sigB64) return null;

  try {
    const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest();
    const providedSig = base64UrlDecode(sigB64);
    if (expectedSig.length !== providedSig.length || !crypto.timingSafeEqual(expectedSig, providedSig)) {
      return null;
    }

    const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as {
      sub: string;
      sid?: string;
      email: string;
      name: string;
      role: UserRole;
      branchIds: string[];
      authMethod: AuthPrincipal['authMethod'];
      mfa?: boolean;
      exp: number;
    };

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || nowSec > payload.exp) {
      return null;
    }

    const database = db ?? (await getDb());

    let sessionMfaVerified = Boolean(payload.mfa);
    let stepUpActive = false;

    // ARC-156: Server-side managed session validation (instant revocation + idle/absolute TTL)
    if (payload.sid) {
      const sessionCheck = await validateStaffSessionRecord(database, payload.sid, token);
      if (!sessionCheck.valid) {
        return null;
      }
      sessionMfaVerified = sessionCheck.session.mfaVerified;
      const stepUpCheck = await isSessionStepUpActive(database, payload.sid);
      stepUpActive = stepUpCheck.active;
    }

    // For database-backed users, verify active status, archive flag, access expiry, and read fresh RBAC scope
    if (payload.authMethod === 'password' || payload.authMethod === 'invitation') {
      const freshUser = await getUserById(database, payload.sub);
      if (!freshUser || !freshUser.active || freshUser.archivedAt) {
        return null;
      }
      if (freshUser.accessExpiresAtMs && Date.now() > freshUser.accessExpiresAtMs) {
        return null;
      }
      return {
        userId: freshUser.id,
        email: freshUser.email,
        name: freshUser.name,
        role: freshUser.role,
        branchIds: freshUser.branchIds,
        authMethod: payload.authMethod,
        sessionId: payload.sid,
        mfaVerified: sessionMfaVerified,
        mfaEnabled: freshUser.mfaEnabled,
        stepUpActive,
      };
    }

    return {
      userId: payload.sub,
      email: payload.email,
      name: payload.name,
      role: payload.role,
      branchIds: Array.isArray(payload.branchIds) ? payload.branchIds : [],
      authMethod: payload.authMethod,
      sessionId: payload.sid,
      mfaVerified: sessionMfaVerified,
      mfaEnabled: false,
      stepUpActive,
    };
  } catch {
    return null;
  }
}

export function issueSseTicket(principal: AuthPrincipal): string {
  const now = Date.now();
  for (const [k, entry] of sseTickets.entries()) {
    if (entry.expiresAtMs < now) sseTickets.delete(k);
  }
  const ticket = crypto.randomBytes(24).toString('hex');
  sseTickets.set(ticket, { principal, expiresAtMs: now + 30_000 });
  return ticket;
}

export function consumeSseTicket(ticket: string): AuthPrincipal | null {
  const entry = sseTickets.get(ticket);
  if (!entry) return null;
  sseTickets.delete(ticket);
  if (entry.expiresAtMs < Date.now()) return null;
  return entry.principal;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Требуется авторизация для доступа к панели управления.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  void (async () => {
    const db = await getDb();
    const principal = await verifySessionToken(token, db);
    if (!principal) {
      res.status(401).json({ error: 'Сессия недействительна или истекла. Войдите снова.' });
      return;
    }
    req.principal = principal;
    req.access = await resolveEffectiveAccess(db, principal);
    next();
  })().catch((err) => {
    console.error('Auth verification error:', err);
    res.status(500).json({ error: 'Ошибка проверки сессии.' });
  });
}

/**
 * ARC-157: Granular RBAC middleware. Requires at least one of the listed permissions
 * (evaluated against active assigned roles + explicit allow/deny overrides).
 */
export function requirePermission(...permissions: PermissionKey[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.principal) {
      res.status(401).json({ error: 'Требуется авторизация.' });
      return;
    }
    void (async () => {
      const db = await getDb();
      const access = req.access ?? (await resolveEffectiveAccess(db, req.principal!));
      req.access = access;

      const granted = permissions.some((p) => hasEffectivePermission(access, p));
      if (!granted) {
        const meta = extractClientMeta(req);
        await recordSecurityAnomaly(db, {
          category: 'permission_denied',
          severity: 'warning',
          ipAddress: meta.ipAddress,
          userId: req.principal?.userId ?? null,
          path: req.originalUrl || req.path,
          details: `Отказ RBAC: отсутствуют права [${permissions.join(' | ')}].`,
          metadata: { requiredPermissions: permissions, userRole: req.principal?.role },
        });
        sendApiError(req, res, {
          status: 403,
          code: 'PERMISSION_DENIED',
          category: 'forbidden',
          message: 'Недостаточно прав для выполнения этого действия.',
          context: { requiredPermissions: permissions },
        });
        return;
      }
      next();
    })().catch((err) => {
      console.error('RBAC permission check error:', err);
      res.status(500).json({ error: 'Ошибка проверки прав доступа.' });
    });
  };
}

/**
 * ARC-156 / ARC-160: Requires recent step-up verification (TOTP or password confirmation)
 * on the active server-side session before executing high-risk actions (Vault rotation, MFA reset).
 */
export function requireStepUp(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.principal) {
    res.status(401).json({ error: 'Требуется авторизация.' });
    return;
  }
  void (async () => {
    const db = await getDb();
    const check = await isSessionStepUpActive(db, req.principal?.sessionId);
    if (!check.active) {
      res.status(403).json({
        code: 'STEP_UP_REQUIRED',
        error: 'Требуется повторное подтверждение (Step-Up: пароль или код 2FA) для выполнения критичной операции.',
      });
      return;
    }
    next();
  })().catch((err) => {
    console.error('Step-Up verification error:', err);
    res.status(500).json({ error: 'Ошибка проверки Step-Up подтверждения.' });
  });
}
