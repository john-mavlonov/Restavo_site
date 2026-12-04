import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { UserRole } from '../types/domain.ts';
import { getDb, getUserById, isSsoJtiUsed, markSsoJtiUsed } from './db.ts';

export interface AuthPrincipal {
  userId: string;
  email: string;
  name: string;
  role: UserRole;
  branchIds: string[];
  authMethod: 'password' | 'passcode' | 'ed25519_sso';
}

export interface AuthenticatedRequest extends Request {
  principal?: AuthPrincipal;
}

const SESSION_TTL_SEC = 60 * 60 * 8; // 8 hours
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

const { publicKey: ssoPublicKey, privateKey: ssoPrivateKey } = crypto.generateKeyPairSync('ed25519');
export const INSTANCE_UID = 'rst-inst-kurorice-spb-01';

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

export function signSessionToken(principal: AuthPrincipal): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = {
    sub: principal.userId,
    email: principal.email,
    name: principal.name,
    role: principal.role,
    branchIds: principal.branchIds,
    authMethod: principal.authMethod,
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SEC,
  };
  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest();
  return `${payloadB64}.${base64UrlEncode(sig)}`;
}

export function verifySessionToken(token: string, db?: DatabaseSync): AuthPrincipal | null {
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
      email: string;
      name: string;
      role: UserRole;
      branchIds: string[];
      authMethod: AuthPrincipal['authMethod'];
      exp: number;
    };

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || nowSec > payload.exp) {
      return null;
    }

    // For database-backed password users, confirm user is still active and read fresh role/branches
    if (payload.authMethod === 'password') {
      const database = db ?? getDb();
      const freshUser = getUserById(database, payload.sub);
      if (!freshUser || !freshUser.active) {
        return null;
      }
      return {
        userId: freshUser.id,
        email: freshUser.email,
        name: freshUser.name,
        role: freshUser.role,
        branchIds: freshUser.branchIds,
        authMethod: 'password',
      };
    }

    return {
      userId: payload.sub,
      email: payload.email,
      name: payload.name,
      role: payload.role,
      branchIds: Array.isArray(payload.branchIds) ? payload.branchIds : [],
      authMethod: payload.authMethod,
    };
  } catch {
    return null;
  }
}

export function issueSseTicket(principal: AuthPrincipal): string {
  const now = Date.now();
  // Prune expired tickets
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

export function issueEd25519SsoToken(actorEmail: string, actorName: string) {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = {
    purpose: 'superadmin_sso',
    instanceUid: INSTANCE_UID,
    actorEmail,
    actorName,
    jti: crypto.randomUUID(),
    iat: nowSec,
    exp: nowSec + 60,
  };
  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  const signature = crypto.sign(null, Buffer.from(payloadB64), ssoPrivateKey);
  return {
    token: `${payloadB64}.${base64UrlEncode(signature)}`,
    jti: payload.jti,
    expiresInSec: 60,
    instanceUid: INSTANCE_UID,
  };
}

export function verifyEd25519SsoToken(
  token: string,
  db?: DatabaseSync,
):
  | { ok: true; actorEmail: string; actorName: string; jti: string; verifiedAt: string }
  | { ok: false; status: number; error: string } {
  if (!token || !token.includes('.')) {
    return { ok: false, status: 400, error: 'Некорректный формат SSO-токена.' };
  }

  const [payloadB64, sigB64] = token.split('.');
  try {
    const isValid = crypto.verify(null, Buffer.from(payloadB64), ssoPublicKey, base64UrlDecode(sigB64));
    if (!isValid) {
      return { ok: false, status: 401, error: 'Подпись Ed25519 не прошла проверку.' };
    }

    const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8'));
    const nowSec = Math.floor(Date.now() / 1000);

    if (payload.purpose !== 'superadmin_sso') {
      return { ok: false, status: 403, error: 'Недопустимое назначение токена.' };
    }
    if (payload.instanceUid !== INSTANCE_UID) {
      return { ok: false, status: 403, error: 'Токен выпущен для другого инстанса.' };
    }
    if (typeof payload.exp !== 'number' || nowSec > payload.exp) {
      return { ok: false, status: 401, error: 'Срок действия одноразового токена (60 сек) истёк.' };
    }

    const database = db ?? getDb();
    if (isSsoJtiUsed(database, payload.jti)) {
      return { ok: false, status: 409, error: 'Токен уже использован (защита от повтора jti).' };
    }

    markSsoJtiUsed(database, payload.jti, payload.exp);
    return {
      ok: true,
      actorEmail: String(payload.actorEmail),
      actorName: String(payload.actorName),
      jti: String(payload.jti),
      verifiedAt: new Date().toISOString(),
    };
  } catch {
    return { ok: false, status: 400, error: 'Ошибка декодирования Ed25519 токена.' };
  }
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Требуется авторизация для доступа к панели управления.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const principal = verifySessionToken(token);
  if (!principal) {
    res.status(401).json({ error: 'Сессия недействительна или истекла. Войдите снова.' });
    return;
  }
  req.principal = principal;
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.principal) {
      res.status(401).json({ error: 'Требуется авторизация.' });
      return;
    }
    if (!roles.includes(req.principal.role)) {
      res.status(403).json({ error: 'Недостаточно прав для выполнения этого действия.' });
      return;
    }
    next();
  };
}
