/**
 * Chapter 05 (ARC-156): Managed Server-Side Staff Sessions, Security Policy, MFA Challenges,
 * Recovery Codes, Staff Invitations & Password Recovery.
 */
import crypto from 'node:crypto';
import type {
  SecurityPolicyConfig,
  StaffInvitationView,
  StaffSessionView,
  UserRole,
} from '../../types/domain.ts';
import type { PgQueryExecutor } from '../pg/client.ts';
import {
  generateRecoveryCodes,
  hashRecoveryCode,
  verifyRecoveryCodeHash,
} from './totp.ts';

const SECURITY_POLICY_KEY = 'staff_security_policy';

export const DEFAULT_SECURITY_POLICY: SecurityPolicyConfig = {
  mandatoryMfaRoles: ['SUPER_ADMIN', 'OWNER'],
  minPasswordLength: 8,
  requirePasswordMixedCase: false,
  requirePasswordDigit: true,
  maxFailedLoginAttempts: 5,
  lockoutMinutes: 15,
  sessionIdleTtlHours: 12,
  sessionAbsoluteTtlHours: 24 * 7,
  maxConcurrentSessionsPerUser: 5,
  stepUpTtlMinutes: 10,
  allowEnvPasscodeInDev: true,
};

export function hashOpaqueToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export async function getSecurityPolicy(db: PgQueryExecutor): Promise<SecurityPolicyConfig> {
  const row = await db.queryOne<{ value_json: string }>(
    'SELECT value_json FROM app_settings WHERE key = $1',
    [SECURITY_POLICY_KEY],
  );
  if (!row?.value_json) return { ...DEFAULT_SECURITY_POLICY };
  try {
    const parsed = JSON.parse(row.value_json) as Partial<SecurityPolicyConfig>;
    return {
      mandatoryMfaRoles: Array.isArray(parsed.mandatoryMfaRoles)
        ? (parsed.mandatoryMfaRoles.filter((r) =>
            ['SUPER_ADMIN', 'OWNER', 'BRANCH_MANAGER'].includes(String(r)),
          ) as UserRole[])
        : [...DEFAULT_SECURITY_POLICY.mandatoryMfaRoles],
      minPasswordLength: Math.max(8, Math.min(32, Number(parsed.minPasswordLength) || 8)),
      requirePasswordMixedCase: Boolean(
        parsed.requirePasswordMixedCase ?? DEFAULT_SECURITY_POLICY.requirePasswordMixedCase,
      ),
      requirePasswordDigit: Boolean(
        parsed.requirePasswordDigit ?? DEFAULT_SECURITY_POLICY.requirePasswordDigit,
      ),
      maxFailedLoginAttempts: Math.max(3, Math.min(20, Number(parsed.maxFailedLoginAttempts) || 5)),
      lockoutMinutes: Math.max(1, Math.min(180, Number(parsed.lockoutMinutes) || 15)),
      sessionIdleTtlHours: Math.max(1, Math.min(168, Number(parsed.sessionIdleTtlHours) || 12)),
      sessionAbsoluteTtlHours: Math.max(
        4,
        Math.min(720, Number(parsed.sessionAbsoluteTtlHours) || 168),
      ),
      maxConcurrentSessionsPerUser: Math.max(
        1,
        Math.min(20, Number(parsed.maxConcurrentSessionsPerUser) || 5),
      ),
      stepUpTtlMinutes: Math.max(1, Math.min(60, Number(parsed.stepUpTtlMinutes) || 10)),
      allowEnvPasscodeInDev: Boolean(
        parsed.allowEnvPasscodeInDev ?? DEFAULT_SECURITY_POLICY.allowEnvPasscodeInDev,
      ),
    };
  } catch {
    return { ...DEFAULT_SECURITY_POLICY };
  }
}

export async function saveSecurityPolicy(
  db: PgQueryExecutor,
  patch: Partial<SecurityPolicyConfig>,
): Promise<SecurityPolicyConfig> {
  const current = await getSecurityPolicy(db);
  const next: SecurityPolicyConfig = {
    ...current,
    ...patch,
    minPasswordLength: Math.max(8, Math.min(32, Number(patch.minPasswordLength ?? current.minPasswordLength))),
    maxFailedLoginAttempts: Math.max(
      3,
      Math.min(20, Number(patch.maxFailedLoginAttempts ?? current.maxFailedLoginAttempts)),
    ),
    lockoutMinutes: Math.max(1, Math.min(180, Number(patch.lockoutMinutes ?? current.lockoutMinutes))),
    sessionIdleTtlHours: Math.max(
      1,
      Math.min(168, Number(patch.sessionIdleTtlHours ?? current.sessionIdleTtlHours)),
    ),
    sessionAbsoluteTtlHours: Math.max(
      4,
      Math.min(720, Number(patch.sessionAbsoluteTtlHours ?? current.sessionAbsoluteTtlHours)),
    ),
    maxConcurrentSessionsPerUser: Math.max(
      1,
      Math.min(20, Number(patch.maxConcurrentSessionsPerUser ?? current.maxConcurrentSessionsPerUser)),
    ),
    stepUpTtlMinutes: Math.max(1, Math.min(60, Number(patch.stepUpTtlMinutes ?? current.stepUpTtlMinutes))),
  };

  await db.query(
    `INSERT INTO app_settings (key, value_json, updated_at, revision)
     VALUES ($1, $2, NOW(), 1)
     ON CONFLICT (key) DO UPDATE SET
       value_json = EXCLUDED.value_json,
       updated_at = NOW(),
       revision = app_settings.revision + 1`,
    [SECURITY_POLICY_KEY, JSON.stringify(next)],
  );
  return next;
}

export function validatePasswordAgainstPolicy(
  password: string,
  policy: SecurityPolicyConfig,
): { ok: true } | { ok: false; error: string } {
  if (password.length < policy.minPasswordLength) {
    return {
      ok: false,
      error: `Пароль должен содержать минимум ${policy.minPasswordLength} символов.`,
    };
  }
  if (policy.requirePasswordDigit && !/\d/.test(password)) {
    return {
      ok: false,
      error: 'Пароль должен содержать хотя бы одну цифру.',
    };
  }
  if (policy.requirePasswordMixedCase && !(/[a-zа-яё]/.test(password) && /[A-ZА-ЯЁ]/.test(password))) {
    return {
      ok: false,
      error: 'Пароль должен содержать заглавные и строчные буквы.',
    };
  }
  return { ok: true };
}

export interface StaffSessionRow {
  id: string;
  userId: string;
  authMethod: 'password' | 'ed25519_sso' | 'passcode' | 'invitation';
  ipAddress: string;
  userAgent: string;
  createdAtMs: number;
  lastActiveAtMs: number;
  idleExpiresAtMs: number;
  expiresAtMs: number;
  revokedAtMs: number | null;
  revokedReason: string | null;
  mfaVerified: boolean;
  stepUpVerifiedAtMs: number | null;
}

export async function createStaffSessionRecord(
  db: PgQueryExecutor,
  input: {
    sessionId: string;
    userId: string;
    token: string;
    authMethod: 'password' | 'ed25519_sso' | 'passcode' | 'invitation';
    ipAddress: string;
    userAgent: string;
    mfaVerified: boolean;
    stepUpVerifiedAtMs?: number | null;
  },
): Promise<StaffSessionRow> {
  const policy = await getSecurityPolicy(db);
  const now = Date.now();
  const idleMs = policy.sessionIdleTtlHours * 3600 * 1000;
  const absMs = policy.sessionAbsoluteTtlHours * 3600 * 1000;
  const tokenHash = hashOpaqueToken(input.token);

  await db.query(
    `INSERT INTO staff_sessions (
       id, user_id, token_hash, auth_method, ip_address, user_agent,
       created_at, created_at_ms, last_active_at_ms, idle_expires_at_ms, expires_at_ms,
       mfa_verified, step_up_verified_at_ms
     ) VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7, $7, $8, $9, $10, $11)`,
    [
      input.sessionId,
      input.userId,
      tokenHash,
      input.authMethod,
      input.ipAddress.slice(0, 64),
      input.userAgent.slice(0, 220),
      now,
      now + idleMs,
      now + absMs,
      input.mfaVerified,
      input.stepUpVerifiedAtMs ?? null,
    ],
  );

  // Enforce max concurrent active sessions per user (evict oldest beyond limit)
  const activeRes = await db.query<{ id: string }>(
    `SELECT id FROM staff_sessions
     WHERE user_id = $1 AND revoked_at_ms IS NULL AND expires_at_ms > $2
     ORDER BY created_at_ms DESC`,
    [input.userId, now],
  );
  if (activeRes.rows.length > policy.maxConcurrentSessionsPerUser) {
    const excess = activeRes.rows.slice(policy.maxConcurrentSessionsPerUser);
    for (const row of excess) {
      await db.query(
        `UPDATE staff_sessions SET revoked_at_ms = $1, revoked_reason = 'max_concurrent_sessions'
         WHERE id = $2 AND revoked_at_ms IS NULL`,
        [now, row.id],
      );
    }
  }

  return {
    id: input.sessionId,
    userId: input.userId,
    authMethod: input.authMethod,
    ipAddress: input.ipAddress.slice(0, 64),
    userAgent: input.userAgent.slice(0, 220),
    createdAtMs: now,
    lastActiveAtMs: now,
    idleExpiresAtMs: now + idleMs,
    expiresAtMs: now + absMs,
    revokedAtMs: null,
    revokedReason: null,
    mfaVerified: input.mfaVerified,
    stepUpVerifiedAtMs: input.stepUpVerifiedAtMs ?? null,
  };
}

export async function validateStaffSessionRecord(
  db: PgQueryExecutor,
  sessionId: string,
  rawToken: string,
): Promise<{ valid: true; session: StaffSessionRow } | { valid: false; reason: string }> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM staff_sessions WHERE id = $1',
    [sessionId],
  );
  if (!row) return { valid: false, reason: 'session_not_found' };

  const expectedHash = hashOpaqueToken(rawToken);
  if (String(row.token_hash) !== expectedHash) {
    return { valid: false, reason: 'token_mismatch' };
  }

  const now = Date.now();
  const revokedAtMs = row.revoked_at_ms ? Number(row.revoked_at_ms) : null;
  if (revokedAtMs !== null) {
    return { valid: false, reason: String(row.revoked_reason || 'session_revoked') };
  }

  const expiresAtMs = Number(row.expires_at_ms);
  const idleExpiresAtMs = Number(row.idle_expires_at_ms);
  if (now > expiresAtMs) {
    await db.query(
      "UPDATE staff_sessions SET revoked_at_ms = $1, revoked_reason = 'absolute_ttl_expired' WHERE id = $2 AND revoked_at_ms IS NULL",
      [now, sessionId],
    );
    return { valid: false, reason: 'session_expired' };
  }
  if (now > idleExpiresAtMs) {
    await db.query(
      "UPDATE staff_sessions SET revoked_at_ms = $1, revoked_reason = 'idle_ttl_expired' WHERE id = $2 AND revoked_at_ms IS NULL",
      [now, sessionId],
    );
    return { valid: false, reason: 'session_idle_expired' };
  }

  // Sliding idle refresh (throttled to avoid unnecessary writes every millisecond)
  const lastActiveAtMs = Number(row.last_active_at_ms);
  if (now - lastActiveAtMs > 60_000) {
    const policy = await getSecurityPolicy(db);
    const nextIdle = Math.min(expiresAtMs, now + policy.sessionIdleTtlHours * 3600 * 1000);
    await db.query(
      'UPDATE staff_sessions SET last_active_at_ms = $1, idle_expires_at_ms = $2 WHERE id = $3',
      [now, nextIdle, sessionId],
    );
  }

  return {
    valid: true,
    session: {
      id: String(row.id),
      userId: String(row.user_id),
      authMethod: String(row.auth_method) as StaffSessionRow['authMethod'],
      ipAddress: String(row.ip_address || ''),
      userAgent: String(row.user_agent || ''),
      createdAtMs: Number(row.created_at_ms),
      lastActiveAtMs,
      idleExpiresAtMs,
      expiresAtMs,
      revokedAtMs: null,
      revokedReason: null,
      mfaVerified: Boolean(row.mfa_verified),
      stepUpVerifiedAtMs:
        row.step_up_verified_at_ms === null || row.step_up_verified_at_ms === undefined
          ? null
          : Number(row.step_up_verified_at_ms),
    },
  };
}

export async function markSessionStepUpVerified(
  db: PgQueryExecutor,
  sessionId: string,
): Promise<{ verifiedAtMs: number; expiresAtMs: number }> {
  const policy = await getSecurityPolicy(db);
  const now = Date.now();
  await db.query(
    'UPDATE staff_sessions SET step_up_verified_at_ms = $1 WHERE id = $2 AND revoked_at_ms IS NULL',
    [now, sessionId],
  );
  return {
    verifiedAtMs: now,
    expiresAtMs: now + policy.stepUpTtlMinutes * 60 * 1000,
  };
}

export async function isSessionStepUpActive(
  db: PgQueryExecutor,
  sessionId: string | undefined,
): Promise<{ active: boolean; expiresAtMs: number | null }> {
  if (!sessionId) return { active: false, expiresAtMs: null };
  const [policy, row] = await Promise.all([
    getSecurityPolicy(db),
    db.queryOne<{ step_up_verified_at_ms: number | string | null; revoked_at_ms: number | string | null }>(
      'SELECT step_up_verified_at_ms, revoked_at_ms FROM staff_sessions WHERE id = $1',
      [sessionId],
    ),
  ]);
  if (!row || row.revoked_at_ms !== null || row.step_up_verified_at_ms == null) {
    return { active: false, expiresAtMs: null };
  }
  const expiresAtMs = Number(row.step_up_verified_at_ms) + policy.stepUpTtlMinutes * 60 * 1000;
  return { active: Date.now() <= expiresAtMs, expiresAtMs };
}

export async function revokeStaffSessionById(
  db: PgQueryExecutor,
  sessionId: string,
  reason = 'manual_revoke',
): Promise<{ revoked: boolean; userId: string | null }> {
  const row = await db.queryOne<{ user_id: string; revoked_at_ms: number | null }>(
    'SELECT user_id, revoked_at_ms FROM staff_sessions WHERE id = $1',
    [sessionId],
  );
  if (!row) return { revoked: false, userId: null };
  if (row.revoked_at_ms !== null) return { revoked: false, userId: String(row.user_id) };
  await db.query(
    'UPDATE staff_sessions SET revoked_at_ms = $1, revoked_reason = $2 WHERE id = $3',
    [Date.now(), reason, sessionId],
  );
  return { revoked: true, userId: String(row.user_id) };
}

export async function revokeAllSessionsForUser(
  db: PgQueryExecutor,
  userId: string,
  reason = 'user_revoked',
  exceptSessionId?: string,
): Promise<number> {
  const now = Date.now();
  if (exceptSessionId) {
    const res = await db.query(
      `UPDATE staff_sessions
       SET revoked_at_ms = $1, revoked_reason = $2
       WHERE user_id = $3 AND id <> $4 AND revoked_at_ms IS NULL`,
      [now, reason, userId, exceptSessionId],
    );
    return res.rowCount;
  }
  const res = await db.query(
    `UPDATE staff_sessions
     SET revoked_at_ms = $1, revoked_reason = $2
     WHERE user_id = $3 AND revoked_at_ms IS NULL`,
    [now, reason, userId],
  );
  return res.rowCount;
}

export async function listActiveStaffSessions(
  db: PgQueryExecutor,
  options: { currentSessionId?: string; filterUserId?: string },
): Promise<StaffSessionView[]> {
  const now = Date.now();
  const policy = await getSecurityPolicy(db);
  const stepUpMs = policy.stepUpTtlMinutes * 60 * 1000;

  const params: unknown[] = [now];
  let where = 's.revoked_at_ms IS NULL AND s.expires_at_ms > $1 AND s.idle_expires_at_ms > $1';
  if (options.filterUserId) {
    params.push(options.filterUserId);
    where += ` AND s.user_id = $${params.length}`;
  }

  const res = await db.query<Record<string, unknown>>(
    `SELECT s.*, u.name AS user_name, u.email AS user_email, u.role AS user_role
     FROM staff_sessions s
     LEFT JOIN users u ON u.id = s.user_id
     WHERE ${where}
     ORDER BY s.last_active_at_ms DESC
     LIMIT 100`,
    params,
  );

  return res.rows.map((r) => {
    const stepUpAt = r.step_up_verified_at_ms ? Number(r.step_up_verified_at_ms) : null;
    return {
      id: String(r.id),
      userId: String(r.user_id),
      userName: String(r.user_name ?? (String(r.user_id).startsWith('sso-') ? 'RESTAVO SSO' : 'Системный вход')),
      userEmail: String(r.user_email ?? 'admin@restavo.ru'),
      userRole: (r.user_role as UserRole) ?? 'SUPER_ADMIN',
      authMethod: String(r.auth_method) as StaffSessionView['authMethod'],
      ipAddress: String(r.ip_address || '127.0.0.1'),
      userAgent: String(r.user_agent || 'Неизвестное устройство'),
      createdAt: new Date(Number(r.created_at_ms)).toISOString(),
      lastActiveAt: new Date(Number(r.last_active_at_ms)).toISOString(),
      idleExpiresAt: new Date(Number(r.idle_expires_at_ms)).toISOString(),
      expiresAt: new Date(Number(r.expires_at_ms)).toISOString(),
      mfaVerified: Boolean(r.mfa_verified),
      stepUpActive: stepUpAt !== null && now <= stepUpAt + stepUpMs,
      isCurrent: Boolean(options.currentSessionId && String(r.id) === options.currentSessionId),
    };
  });
}

// ---------------- MFA CHALLENGES & RECOVERY CODES ----------------

export async function createMfaChallenge(
  db: PgQueryExecutor,
  userId: string,
  meta: { ipAddress: string; userAgent: string },
): Promise<{ challengeToken: string; expiresAtMs: number }> {
  const challengeToken = `mfa_${crypto.randomBytes(24).toString('base64url')}`;
  const tokenHash = hashOpaqueToken(challengeToken);
  const now = Date.now();
  const expiresAtMs = now + 5 * 60 * 1000; // 5 minutes

  await db.query(
    `INSERT INTO mfa_challenges (id, user_id, token_hash, ip_address, user_agent, created_at_ms, expires_at_ms)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      `mfac-${crypto.randomUUID().slice(0, 12)}`,
      userId,
      tokenHash,
      meta.ipAddress.slice(0, 64),
      meta.userAgent.slice(0, 220),
      now,
      expiresAtMs,
    ],
  );
  return { challengeToken, expiresAtMs };
}

export async function findActiveMfaChallenge(
  db: PgQueryExecutor,
  challengeToken: string,
): Promise<{ id: string; userId: string; ipAddress: string; userAgent: string } | null> {
  const tokenHash = hashOpaqueToken(challengeToken);
  const now = Date.now();
  const row = await db.queryOne<Record<string, unknown>>(
    `SELECT id, user_id, ip_address, user_agent
     FROM mfa_challenges
     WHERE token_hash = $1 AND consumed_at_ms IS NULL AND expires_at_ms > $2`,
    [tokenHash, now],
  );
  if (!row) return null;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    ipAddress: String(row.ip_address || ''),
    userAgent: String(row.user_agent || ''),
  };
}

export async function consumeMfaChallenge(db: PgQueryExecutor, challengeId: string): Promise<void> {
  await db.query('UPDATE mfa_challenges SET consumed_at_ms = $1 WHERE id = $2', [
    Date.now(),
    challengeId,
  ]);
}

export async function replaceUserRecoveryCodes(
  db: PgQueryExecutor,
  userId: string,
  count = 10,
): Promise<string[]> {
  const plainCodes = generateRecoveryCodes(count);
  await db.query('DELETE FROM staff_mfa_recovery_codes WHERE user_id = $1', [userId]);
  for (const code of plainCodes) {
    await db.query(
      `INSERT INTO staff_mfa_recovery_codes (id, user_id, code_hash, created_at)
       VALUES ($1, $2, $3, NOW())`,
      [`rc-${crypto.randomUUID().slice(0, 12)}`, userId, hashRecoveryCode(code)],
    );
  }
  return plainCodes;
}

export async function countUnusedRecoveryCodes(
  db: PgQueryExecutor,
  userId: string,
): Promise<number> {
  const row = await db.queryOne<{ cnt: string | number }>(
    'SELECT COUNT(*) AS cnt FROM staff_mfa_recovery_codes WHERE user_id = $1 AND used_at_ms IS NULL',
    [userId],
  );
  return Number(row?.cnt ?? 0);
}

export async function consumeRecoveryCodeForUser(
  db: PgQueryExecutor,
  userId: string,
  rawCode: string,
): Promise<boolean> {
  const res = await db.query<{ id: string; code_hash: string }>(
    'SELECT id, code_hash FROM staff_mfa_recovery_codes WHERE user_id = $1 AND used_at_ms IS NULL',
    [userId],
  );
  for (const row of res.rows) {
    if (verifyRecoveryCodeHash(rawCode, String(row.code_hash))) {
      const updated = await db.query(
        'UPDATE staff_mfa_recovery_codes SET used_at_ms = $1 WHERE id = $2 AND used_at_ms IS NULL',
        [Date.now(), row.id],
      );
      return updated.rowCount > 0;
    }
  }
  return false;
}

// ---------------- STAFF INVITATIONS & PASSWORD RECOVERY ----------------

export async function createStaffInvitationRecord(
  db: PgQueryExecutor,
  input: {
    email: string;
    name: string;
    role: UserRole;
    branchIds: string[];
    createdBy: string;
    ttlHours?: number;
    accessExpiresAtMs?: number | null;
    isBreakGlass?: boolean;
  },
): Promise<{ invitation: StaffInvitationView; inviteToken: string }> {
  const id = `inv-${crypto.randomUUID().slice(0, 10)}`;
  const inviteToken = `rinv_${crypto.randomBytes(24).toString('base64url')}`;
  const now = Date.now();
  const ttlHours = Math.max(1, Math.min(168, input.ttlHours ?? 48));
  const expiresAtMs = now + ttlHours * 3600 * 1000;

  await db.query(
    `INSERT INTO staff_invitations (
       id, email, name, role, branch_ids_json, token_hash, created_by,
       created_at, created_at_ms, expires_at_ms, access_expires_at_ms, is_break_glass
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), $8, $9, $10, $11)`,
    [
      id,
      input.email.trim().toLowerCase(),
      input.name.trim(),
      input.role,
      JSON.stringify(input.branchIds),
      hashOpaqueToken(inviteToken),
      input.createdBy,
      now,
      expiresAtMs,
      input.accessExpiresAtMs ?? null,
      Boolean(input.isBreakGlass),
    ],
  );

  return {
    inviteToken,
    invitation: {
      id,
      email: input.email.trim().toLowerCase(),
      name: input.name.trim(),
      role: input.role,
      branchIds: input.branchIds,
      createdBy: input.createdBy,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(expiresAtMs).toISOString(),
      acceptedAt: null,
      revokedAt: null,
      accessExpiresAt: input.accessExpiresAtMs
        ? new Date(input.accessExpiresAtMs).toISOString()
        : null,
      isBreakGlass: Boolean(input.isBreakGlass),
      status: 'pending',
    },
  };
}

export async function listStaffInvitations(db: PgQueryExecutor): Promise<StaffInvitationView[]> {
  const now = Date.now();
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM staff_invitations ORDER BY created_at_ms DESC LIMIT 100',
  );
  return res.rows.map((r) => {
    const acceptedAtMs = r.accepted_at_ms ? Number(r.accepted_at_ms) : null;
    const revokedAtMs = r.revoked_at_ms ? Number(r.revoked_at_ms) : null;
    const expiresAtMs = Number(r.expires_at_ms);
    let status: StaffInvitationView['status'] = 'pending';
    if (acceptedAtMs) status = 'accepted';
    else if (revokedAtMs) status = 'revoked';
    else if (now > expiresAtMs) status = 'expired';

    let branchIds: string[] = [];
    try {
      branchIds = JSON.parse(String(r.branch_ids_json || '[]')) as string[];
    } catch {
      branchIds = [];
    }

    return {
      id: String(r.id),
      email: String(r.email),
      name: String(r.name),
      role: r.role as UserRole,
      branchIds,
      createdBy: String(r.created_by),
      createdAt: new Date(Number(r.created_at_ms)).toISOString(),
      expiresAt: new Date(expiresAtMs).toISOString(),
      acceptedAt: acceptedAtMs ? new Date(acceptedAtMs).toISOString() : null,
      revokedAt: revokedAtMs ? new Date(revokedAtMs).toISOString() : null,
      accessExpiresAt: r.access_expires_at_ms
        ? new Date(Number(r.access_expires_at_ms)).toISOString()
        : null,
      isBreakGlass: Boolean(r.is_break_glass),
      status,
    };
  });
}

export async function findActiveStaffInvitation(
  db: PgQueryExecutor,
  inviteToken: string,
): Promise<{
  id: string;
  email: string;
  name: string;
  role: UserRole;
  branchIds: string[];
  accessExpiresAtMs: number | null;
  isBreakGlass: boolean;
} | null> {
  const now = Date.now();
  const row = await db.queryOne<Record<string, unknown>>(
    `SELECT * FROM staff_invitations
     WHERE token_hash = $1 AND accepted_at_ms IS NULL AND revoked_at_ms IS NULL AND expires_at_ms > $2`,
    [hashOpaqueToken(inviteToken), now],
  );
  if (!row) return null;
  let branchIds: string[] = [];
  try {
    branchIds = JSON.parse(String(row.branch_ids_json || '[]')) as string[];
  } catch {
    branchIds = [];
  }
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    role: row.role as UserRole,
    branchIds,
    accessExpiresAtMs: row.access_expires_at_ms ? Number(row.access_expires_at_ms) : null,
    isBreakGlass: Boolean(row.is_break_glass),
  };
}

export async function markStaffInvitationAccepted(db: PgQueryExecutor, id: string): Promise<void> {
  await db.query('UPDATE staff_invitations SET accepted_at_ms = $1 WHERE id = $2', [
    Date.now(),
    id,
  ]);
}

export async function revokeStaffInvitationById(db: PgQueryExecutor, id: string): Promise<boolean> {
  const res = await db.query(
    'UPDATE staff_invitations SET revoked_at_ms = $1 WHERE id = $2 AND accepted_at_ms IS NULL AND revoked_at_ms IS NULL',
    [Date.now(), id],
  );
  return res.rowCount > 0;
}

export async function createPasswordResetRecord(
  db: PgQueryExecutor,
  userId: string,
  ttlMinutes = 30,
): Promise<{ resetToken: string; expiresAtMs: number }> {
  const resetToken = `rpwd_${crypto.randomBytes(24).toString('base64url')}`;
  const now = Date.now();
  const expiresAtMs = now + ttlMinutes * 60 * 1000;
  await db.query(
    `INSERT INTO password_reset_tokens (id, user_id, token_hash, created_at_ms, expires_at_ms)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      `prst-${crypto.randomUUID().slice(0, 12)}`,
      userId,
      hashOpaqueToken(resetToken),
      now,
      expiresAtMs,
    ],
  );
  return { resetToken, expiresAtMs };
}

export async function consumePasswordResetRecord(
  db: PgQueryExecutor,
  resetToken: string,
): Promise<{ userId: string } | null> {
  const now = Date.now();
  const row = await db.queryOne<{ id: string; user_id: string }>(
    `SELECT id, user_id FROM password_reset_tokens
     WHERE token_hash = $1 AND used_at_ms IS NULL AND expires_at_ms > $2`,
    [hashOpaqueToken(resetToken), now],
  );
  if (!row) return null;
  const updated = await db.query(
    'UPDATE password_reset_tokens SET used_at_ms = $1 WHERE id = $2 AND used_at_ms IS NULL',
    [now, row.id],
  );
  if (updated.rowCount === 0) return null;
  return { userId: String(row.user_id) };
}
