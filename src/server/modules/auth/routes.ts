import type { Express } from 'express';
import {
  extractClientMeta,
  hasEnvAdminPasscode,
  hashPassword,
  isEnvPasscodeLoginAllowed,
  issueManagedSession,
  requireAuth,
  requirePermission,
  requireStepUp,
  verifyEnvAdminPasscode,
  verifyPassword,
  type AuthenticatedRequest,
} from '../../auth.ts';
import { sendApiError } from '../../core/apiErrors.ts';
import {
  CentralSsoVerifySchema,
  MfaEnrollConfirmSchema,
  MfaVerifySchema,
  PasswordResetConfirmSchema,
  PasswordResetRequestSchema,
  PermissionSimulateSchema,
  RbacRoleCreateSchema,
  RbacRoleUpdateSchema,
  SecurityDefenseConfigPatchSchema,
  SecurityPolicyPatchSchema,
  SsrfCheckSchema,
  StaffInviteAcceptSchema,
  StaffInviteCreateSchema,
  StepUpSchema,
  UserOverrideCreateSchema,
  UserRbacAssignSchema,
} from '../../core/contracts.ts';
import {
  assertSafeOutboundUrl,
  getSecurityDefenseConfig,
  listSecurityAnomalies,
  saveSecurityDefenseConfig,
} from '../../core/defenseInDepth.ts';
import {
  assertEntitlementLimit,
  getLicenseUsageMetrics,
  verifyCentralEd25519SsoToken,
} from '../../core/licensing.ts';
import {
  addUserPermissionOverride,
  createRbacRole,
  deleteRbacRole,
  deleteUserPermissionOverride,
  getRbacCatalogSnapshot,
  hasEffectivePermission,
  setUserRbacRoles,
  simulateUserPermission,
  updateRbacRole,
} from '../../core/rbac.ts';
import { sanitizeString } from '../../core/sanitize.ts';
import {
  buildVaultAad,
  decryptWithVaultKey,
  deleteVaultSecret,
  upsertVaultSecret,
} from '../../core/secretVault.ts';
import {
  consumeMfaChallenge,
  consumePasswordResetRecord,
  consumeRecoveryCodeForUser,
  countUnusedRecoveryCodes,
  createMfaChallenge,
  createPasswordResetRecord,
  createStaffInvitationRecord,
  findActiveMfaChallenge,
  findActiveStaffInvitation,
  getSecurityPolicy,
  isSessionStepUpActive,
  listActiveStaffSessions,
  listStaffInvitations,
  markSessionStepUpVerified,
  markStaffInvitationAccepted,
  replaceUserRecoveryCodes,
  revokeAllSessionsForUser,
  revokeStaffInvitationById,
  revokeStaffSessionById,
  saveSecurityPolicy,
  validatePasswordAgainstPolicy,
} from '../../core/staffSessions.ts';
import {
  buildOtpAuthUri,
  generateQrCodeDataUrl,
  generateTotpSecret,
  verifyTotpCode,
} from '../../core/totp.ts';
import { parseZodOrRespond } from '../../core/validation.ts';
import {
  countSuperAdmins,
  createUserRecord,
  getDb,
  getUserByEmail,
  getUserById,
  insertAppLog,
  listTeamMembers,
  updateUserRecord,
} from '../../db.ts';
import { sseHub } from '../../sseHub.ts';
import type { PermissionKey, UserRole } from '../../../types/domain.ts';

export function registerAuthRoutes(app: Express): void {
  app.get('/api/auth/status', async (_req, res) => {
    try {
      const db = await getDb();
      const [superAdminCount, policy] = await Promise.all([
        countSuperAdmins(db),
        getSecurityPolicy(db),
      ]);
      const passcodeAllowed = isEnvPasscodeLoginAllowed(policy);
      res.json({
        needsInitialSetup: superAdminCount === 0 && !passcodeAllowed,
        hasEnvPasscode: passcodeAllowed,
        hasUsers: superAdminCount > 0,
        productionMode: process.env.NODE_ENV === 'production',
      });
    } catch (err) {
      console.error('Auth status failed:', err);
      res.status(500).json({ error: 'Не удалось проверить статус авторизации.' });
    }
  });

  app.post('/api/auth/setup', async (req, res) => {
    try {
      const db = await getDb();
      if ((await countSuperAdmins(db)) > 0) {
        res.status(409).json({ error: 'Супер-администратор уже создан. Используйте стандартный вход.' });
        return;
      }

      const policy = await getSecurityPolicy(db);
      const clientMeta = extractClientMeta(req);
      const email = sanitizeString(req.body?.email, 120).toLowerCase() || 'owner@kurorice.ru';
      const name = sanitizeString(req.body?.name, 100) || 'Владелец RESTAVO';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (hasEnvAdminPasscode() && process.env.NODE_ENV !== 'production') {
        if (!verifyEnvAdminPasscode(password)) {
          res.status(401).json({
            error: 'Активен серверный пароль ADMIN_PASSCODE. Введите его для первичной инициализации.',
          });
          return;
        }
        const passwordHash = hashPassword(password.trim());
        const created = await createUserRecord(db, {
          email: email.includes('@') ? email : 'owner@kurorice.ru',
          name,
          passwordHash,
          role: 'SUPER_ADMIN',
          branchIds: [],
          active: true,
        });
        await insertAppLog(
          db,
          'AUDIT',
          'AuthSetup',
          `Создан первый SUPER_ADMIN с подтверждением ADMIN_PASSCODE: ${created.email}`,
        );
        const session = await issueManagedSession(
          db,
          {
            userId: created.id,
            email: created.email,
            name: created.name,
            role: created.role,
            branchIds: created.branchIds,
            authMethod: 'password',
            mfaEnabled: false,
          },
          { ...clientMeta, mfaVerified: false },
        );
        res.status(201).json({
          status: 'authenticated',
          token: session.token,
          sessionId: session.sessionId,
          user: session.principal,
        });
        return;
      }

      if (!email || !email.includes('@')) {
        res.status(400).json({ error: 'Укажите корректный email.' });
        return;
      }
      const pwdCheck = validatePasswordAgainstPolicy(password, policy);
      if (!pwdCheck.ok) {
        res.status(400).json({ error: pwdCheck.error });
        return;
      }

      const passwordHash = hashPassword(password);
      const created = await createUserRecord(db, {
        email,
        name,
        passwordHash,
        role: 'SUPER_ADMIN',
        branchIds: [],
        active: true,
      });

      await insertAppLog(db, 'AUDIT', 'AuthSetup', `Создан первый SUPER_ADMIN: ${created.email}`);

      const session = await issueManagedSession(
        db,
        {
          userId: created.id,
          email: created.email,
          name: created.name,
          role: created.role,
          branchIds: created.branchIds,
          authMethod: 'password',
          mfaEnabled: false,
        },
        { ...clientMeta, mfaVerified: false },
      );
      res.status(201).json({
        status: 'authenticated',
        token: session.token,
        sessionId: session.sessionId,
        user: session.principal,
        mfaEnrollmentRecommended: policy.mandatoryMfaRoles.includes('SUPER_ADMIN'),
      });
    } catch (err) {
      console.error('Initial setup failed:', err);
      res.status(500).json({ error: 'Не удалось завершить первичную настройку.' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      const db = await getDb();
      const policy = await getSecurityPolicy(db);
      const clientMeta = extractClientMeta(req);
      const email = sanitizeString(req.body?.email, 120).toLowerCase();
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!password) {
        res.status(400).json({ error: 'Введите пароль.' });
        return;
      }

      // ARC-156: Uncontrolled ADMIN_PASSCODE bypass is strictly disabled in production
      if (hasEnvAdminPasscode() && verifyEnvAdminPasscode(password)) {
        if (!isEnvPasscodeLoginAllowed(policy)) {
          sendApiError(req, res, {
            status: 403,
            code: 'PASSCODE_BYPASS_DISABLED',
            category: 'forbidden',
            message:
              'Вход по ADMIN_PASSCODE отключён политикой безопасности / production-режимом. Используйте учётную запись с паролем и 2FA.',
          });
          return;
        }
        const session = await issueManagedSession(
          db,
          {
            userId: 'env-super-admin',
            email: email || 'admin@restavo.ru',
            name: 'Администратор (Dev Passcode)',
            role: 'SUPER_ADMIN',
            branchIds: [],
            authMethod: 'passcode',
            mfaEnabled: false,
          },
          { ...clientMeta, mfaVerified: false },
        );
        await insertAppLog(
          db,
          'AUDIT',
          'Auth',
          `Вход SUPER_ADMIN по dev-паролю (${session.principal.email}, сессия ${session.sessionId.slice(0, 12)})`,
        );
        res.json({
          status: 'authenticated',
          token: session.token,
          sessionId: session.sessionId,
          user: session.principal,
        });
        return;
      }

      if (!email) {
        res.status(400).json({ error: 'Введите email и пароль.' });
        return;
      }

      const user = await getUserByEmail(db, email);
      if (!user) {
        res.status(401).json({ error: 'Неверный email или пароль.' });
        return;
      }

      if (user.archivedAt) {
        res.status(403).json({ error: 'Учётная запись переведена в архив и не может использоваться для входа.' });
        return;
      }
      if (!user.active) {
        res.status(403).json({ error: 'Учётная запись заблокирована владельцем сети.' });
        return;
      }
      if (user.accessExpiresAtMs && Date.now() > user.accessExpiresAtMs) {
        res.status(403).json({ error: 'Срок действия временного доступа сотрудника истёк.' });
        return;
      }
      if (user.lockedUntilMs && Date.now() < user.lockedUntilMs) {
        const minsLeft = Math.max(1, Math.ceil((user.lockedUntilMs - Date.now()) / 60000));
        res.status(423).json({
          code: 'ACCOUNT_LOCKED',
          error: `Учётная запись временно заблокирована после серии неудачных попыток. Повторите через ${minsLeft} мин.`,
        });
        return;
      }

      if (!verifyPassword(password, user.passwordHash)) {
        const nextAttempts = (user.failedLoginAttempts ?? 0) + 1;
        const shouldLock = nextAttempts >= policy.maxFailedLoginAttempts;
        const lockedUntilMs = shouldLock ? Date.now() + policy.lockoutMinutes * 60 * 1000 : null;
        await updateUserRecord(db, user.id, {
          failedLoginAttempts: shouldLock ? 0 : nextAttempts,
          lockedUntilMs,
        });
        if (shouldLock) {
          await insertAppLog(
            db,
            'WARN',
            'AuthSecurity',
            `Блокировка учётной записи ${user.email} на ${policy.lockoutMinutes} мин после ${nextAttempts} неудачных попыток (IP ${clientMeta.ipAddress})`,
          );
          res.status(423).json({
            code: 'ACCOUNT_LOCKED',
            error: `Превышен лимит попыток входа (${policy.maxFailedLoginAttempts}). Доступ заблокирован на ${policy.lockoutMinutes} мин.`,
          });
          return;
        }
        res.status(401).json({ error: 'Неверный email или пароль.' });
        return;
      }

      // Reset failed attempts after valid password
      if (user.failedLoginAttempts > 0 || user.lockedUntilMs) {
        await updateUserRecord(db, user.id, { failedLoginAttempts: 0, lockedUntilMs: null });
      }

      // ARC-156: If user has TOTP MFA enabled, issue MFA challenge instead of session token
      if (user.mfaEnabled && user.mfaSecretEnc) {
        const challenge = await createMfaChallenge(db, user.id, clientMeta);
        res.json({
          status: 'mfa_required',
          challengeToken: challenge.challengeToken,
          expiresAt: new Date(challenge.expiresAtMs).toISOString(),
          mfaMethods: ['totp', 'recovery_code'],
          user: {
            email: user.email,
            name: user.name,
            role: user.role,
          },
        });
        return;
      }

      await updateUserRecord(db, user.id, { lastActiveAt: 'Онлайн' });
      const session = await issueManagedSession(
        db,
        {
          userId: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          branchIds: user.branchIds,
          authMethod: 'password',
          mfaEnabled: false,
        },
        { ...clientMeta, mfaVerified: false },
      );

      await insertAppLog(
        db,
        'AUDIT',
        'Auth',
        `Вход ${user.role}: ${user.email} (IP ${clientMeta.ipAddress})`,
      );
      res.json({
        status: 'authenticated',
        token: session.token,
        sessionId: session.sessionId,
        user: session.principal,
        mfaEnrollmentRecommended: policy.mandatoryMfaRoles.includes(user.role),
      });
    } catch (err) {
      console.error('Login failed:', err);
      res.status(500).json({ error: 'Ошибка входа. Попробуйте позже.' });
    }
  });

  app.post('/api/auth/mfa/verify', async (req, res) => {
    try {
      const parsed = parseZodOrRespond(MfaVerifySchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;

      const db = await getDb();
      const challenge = await findActiveMfaChallenge(db, parsed.data.challengeToken);
      if (!challenge) {
        sendApiError(req, res, {
          status: 401,
          code: 'MFA_CHALLENGE_INVALID',
          category: 'auth',
          message: 'Сессия подтверждения 2FA истекла или уже использована. Введите логин и пароль снова.',
        });
        return;
      }

      const user = await getUserById(db, challenge.userId);
      if (!user || !user.active || user.archivedAt || !user.mfaEnabled || !user.mfaSecretEnc) {
        sendApiError(req, res, {
          status: 401,
          code: 'MFA_USER_UNAVAILABLE',
          category: 'auth',
          message: 'Учётная запись недоступна для подтверждения 2FA.',
        });
        return;
      }

      const aad = buildVaultAad('staff_mfa', 'totp', user.id);
      const totpSecret = decryptWithVaultKey(user.mfaSecretEnc, aad);
      let verified = false;
      let usedRecoveryCode = false;

      if (totpSecret) {
        const totpCheck = verifyTotpCode(totpSecret, parsed.data.code, {
          window: 1,
          lastAcceptedStep: user.mfaLastTotpStep,
        });
        if (totpCheck.replayed) {
          sendApiError(req, res, {
            status: 401,
            code: 'TOTP_CODE_REPLAYED',
            category: 'auth',
            message: 'Этот 6-значный код уже был использован. Дождитесь следующего 30-секундного кода.',
          });
          return;
        }
        if (totpCheck.valid && totpCheck.matchedStep !== null) {
          verified = true;
          await updateUserRecord(db, user.id, {
            mfaLastTotpStep: totpCheck.matchedStep,
            lastActiveAt: 'Онлайн',
          });
        }
      }

      if (!verified) {
        const rcOk = await consumeRecoveryCodeForUser(db, user.id, parsed.data.code);
        if (rcOk) {
          verified = true;
          usedRecoveryCode = true;
          await updateUserRecord(db, user.id, { lastActiveAt: 'Онлайн' });
        }
      }

      if (!verified) {
        await insertAppLog(
          db,
          'WARN',
          'AuthMFA',
          `Неверный код 2FA для ${user.email} (IP ${challenge.ipAddress})`,
        );
        sendApiError(req, res, {
          status: 401,
          code: 'INVALID_MFA_CODE',
          category: 'auth',
          message: 'Неверный код 2FA или резервный код восстановления.',
        });
        return;
      }

      await consumeMfaChallenge(db, challenge.id);
      const now = Date.now();
      const session = await issueManagedSession(
        db,
        {
          userId: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          branchIds: user.branchIds,
          authMethod: 'password',
          mfaEnabled: true,
        },
        {
          ipAddress: challenge.ipAddress,
          userAgent: challenge.userAgent,
          mfaVerified: true,
          stepUpVerifiedAtMs: now,
        },
      );

      await insertAppLog(
        db,
        'AUDIT',
        'AuthMFA',
        `Успешный вход с 2FA (${usedRecoveryCode ? 'одноразовый резервный код' : 'TOTP'}): ${user.email}`,
      );

      res.json({
        status: 'authenticated',
        token: session.token,
        sessionId: session.sessionId,
        user: session.principal,
        usedRecoveryCode,
      });
    } catch (err) {
      console.error('MFA verify failed:', err);
      res.status(500).json({ error: 'Ошибка проверки второго фактора.' });
    }
  });

  app.post('/api/auth/logout', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = await getDb();
      const principal = req.principal!;
      let revokedStreams = 0;
      if (principal.sessionId) {
        await revokeStaffSessionById(db, principal.sessionId, 'user_logout');
        revokedStreams = sseHub.disconnectSession(principal.sessionId, 'user_logout');
      } else {
        revokedStreams = sseHub.disconnectUser(principal.userId, 'user_logout');
      }
      await insertAppLog(
        db,
        'AUDIT',
        'Auth',
        `Выход из системы: ${principal.email}${revokedStreams > 0 ? ` (закрыто SSE: ${revokedStreams})` : ''}`,
      );
      res.json({ ok: true, revokedStreams });
    } catch (err) {
      console.error('Logout failed:', err);
      res.status(500).json({ error: 'Не удалось завершить сессию.' });
    }
  });

  app.post('/api/auth/step-up', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const parsed = parseZodOrRespond(StepUpSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;

      const db = await getDb();
      const principal = req.principal!;
      if (!principal.sessionId) {
        sendApiError(req, res, {
          status: 400,
          code: 'MANAGED_SESSION_REQUIRED',
          category: 'validation',
          message: 'Step-Up доступен только для активной серверной сессии. Перезайдите в систему.',
        });
        return;
      }

      let verified = false;
      const user = await getUserById(db, principal.userId);

      if (user) {
        if (user.mfaEnabled && user.mfaSecretEnc) {
          if (parsed.data.code) {
            const aad = buildVaultAad('staff_mfa', 'totp', user.id);
            const secret = decryptWithVaultKey(user.mfaSecretEnc, aad);
            if (secret) {
              const check = verifyTotpCode(secret, parsed.data.code, {
                window: 1,
                lastAcceptedStep: user.mfaLastTotpStep,
              });
              if (check.valid && check.matchedStep !== null) {
                verified = true;
                await updateUserRecord(db, user.id, { mfaLastTotpStep: check.matchedStep });
              }
            }
          }
        }
        if (!verified && parsed.data.password && verifyPassword(parsed.data.password, user.passwordHash)) {
          // If MFA is enabled, require TOTP code when provided or allow password if MFA disabled
          if (!user.mfaEnabled) {
            verified = true;
          }
        }
      } else if (principal.authMethod === 'passcode' && parsed.data.password) {
        verified = verifyEnvAdminPasscode(parsed.data.password);
      } else if (principal.authMethod === 'ed25519_sso') {
        verified = true;
      }

      if (!verified) {
        sendApiError(req, res, {
          status: 401,
          code: 'STEP_UP_VERIFICATION_FAILED',
          category: 'auth',
          message: user?.mfaEnabled
            ? 'Неверный 6-значный код 2FA для Step-Up подтверждения.'
            : 'Неверный текущий пароль для Step-Up подтверждения.',
        });
        return;
      }

      const stepUp = await markSessionStepUpVerified(db, principal.sessionId);
      await insertAppLog(
        db,
        'AUDIT',
        'AuthSecurity',
        `Пройдено Step-Up подтверждение критичных операций: ${principal.email}`,
      );
      res.json({
        ok: true,
        stepUpActive: true,
        stepUpExpiresAt: new Date(stepUp.expiresAtMs).toISOString(),
      });
    } catch (err) {
      console.error('Step-up failed:', err);
      res.status(500).json({ error: 'Ошибка Step-Up подтверждения.' });
    }
  });

  app.get('/api/auth/mfa/status', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = await getDb();
      const principal = req.principal!;
      const [user, policy, stepUp] = await Promise.all([
        getUserById(db, principal.userId),
        getSecurityPolicy(db),
        isSessionStepUpActive(db, principal.sessionId),
      ]);
      const unusedRecoveryCodes = user ? await countUnusedRecoveryCodes(db, user.id) : 0;
      res.json({
        enabled: Boolean(user?.mfaEnabled),
        mandatoryForRole: policy.mandatoryMfaRoles.includes(principal.role),
        unusedRecoveryCodes,
        stepUpActive: stepUp.active,
        stepUpExpiresAt: stepUp.expiresAtMs ? new Date(stepUp.expiresAtMs).toISOString() : null,
      });
    } catch (err) {
      console.error('MFA status failed:', err);
      res.status(500).json({ error: 'Не удалось получить статус 2FA.' });
    }
  });

  app.post('/api/auth/mfa/enroll/start', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = await getDb();
      const principal = req.principal!;
      const user = await getUserById(db, principal.userId);
      if (!user) {
        res.status(400).json({ error: 'Настройка 2FA доступна только для учётных записей из базы команды.' });
        return;
      }
      const secret = generateTotpSecret(20);
      const issuer = 'RESTAVO Admin';
      const otpAuthUri = buildOtpAuthUri({ issuer, accountName: user.email, secret });
      const qrCodeDataUrl = await generateQrCodeDataUrl(otpAuthUri);
      res.json({
        secret,
        otpAuthUri,
        qrCodeDataUrl,
        issuer,
        accountName: user.email,
      });
    } catch (err) {
      console.error('MFA enroll start failed:', err);
      res.status(500).json({ error: 'Не удалось сгенерировать QR-код для 2FA.' });
    }
  });

  app.post('/api/auth/mfa/enroll/confirm', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const parsed = parseZodOrRespond(MfaEnrollConfirmSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;

      const db = await getDb();
      const principal = req.principal!;
      const user = await getUserById(db, principal.userId);
      if (!user) {
        res.status(400).json({ error: 'Учётная запись сотрудника не найдена.' });
        return;
      }

      const check = verifyTotpCode(parsed.data.secret, parsed.data.code, { window: 1 });
      if (!check.valid || check.matchedStep === null) {
        sendApiError(req, res, {
          status: 400,
          code: 'INVALID_TOTP_ENROLLMENT_CODE',
          category: 'validation',
          message: 'Код из приложения-аутентификатора не совпал. Проверьте время устройства и повторите ввод.',
        });
        return;
      }

      const vaulted = await upsertVaultSecret(db, {
        scope: 'staff_mfa',
        provider: 'totp',
        secretKey: user.id,
        plaintext: parsed.data.secret,
        actorId: user.id,
        actorName: user.name,
      });

      await updateUserRecord(db, user.id, {
        mfaEnabled: true,
        mfaSecretEnc: vaulted.ciphertext,
        mfaLastTotpStep: check.matchedStep,
      });

      const recoveryCodes = await replaceUserRecoveryCodes(db, user.id, 10);
      if (principal.sessionId) {
        await db.query(
          'UPDATE staff_sessions SET mfa_verified = TRUE, step_up_verified_at_ms = $1 WHERE id = $2',
          [Date.now(), principal.sessionId],
        );
      }

      await insertAppLog(
        db,
        'AUDIT',
        'AuthMFA',
        `Сотрудник ${user.email} активировал TOTP 2FA и получил 10 резервных кодов`,
      );

      res.json({
        enabled: true,
        recoveryCodes,
        unusedRecoveryCodes: recoveryCodes.length,
      });
    } catch (err) {
      console.error('MFA enroll confirm failed:', err);
      res.status(500).json({ error: 'Не удалось активировать 2FA.' });
    }
  });

  app.post(
    '/api/auth/mfa/disable',
    requireAuth,
    requireStepUp,
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const principal = req.principal!;
        const [user, policy] = await Promise.all([
          getUserById(db, principal.userId),
          getSecurityPolicy(db),
        ]);
        if (!user) {
          res.status(404).json({ error: 'Учётная запись не найдена.' });
          return;
        }
        if (policy.mandatoryMfaRoles.includes(user.role) && !user.isBreakGlass) {
          sendApiError(req, res, {
            status: 403,
            code: 'MANDATORY_MFA_POLICY',
            category: 'forbidden',
            message: `Для роли ${user.role} политика безопасности запрещает самостоятельное отключение 2FA.`,
          });
          return;
        }
        await updateUserRecord(db, user.id, {
          mfaEnabled: false,
          mfaSecretEnc: null,
          mfaLastTotpStep: null,
        });
        await db.query('DELETE FROM staff_mfa_recovery_codes WHERE user_id = $1', [user.id]);
        await deleteVaultSecret(db, {
          scope: 'staff_mfa',
          provider: 'totp',
          secretKey: user.id,
          actorId: user.id,
          actorName: user.name,
        });
        await insertAppLog(db, 'AUDIT', 'AuthMFA', `Сотрудник ${user.email} отключил 2FA`);
        res.json({ enabled: false });
      } catch (err) {
        console.error('MFA disable failed:', err);
        res.status(500).json({ error: 'Не удалось отключить 2FA.' });
      }
    },
  );

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.principal });
  });

  // ARC-162: Central Ed25519 SSO verifier (no local private key or self-issuer on instance)
  app.post('/api/restavo/sso/verify', async (req, res) => {
    try {
      const parsed = parseZodOrRespond(CentralSsoVerifySchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;

      const db = await getDb();
      const clientMeta = extractClientMeta(req);
      const result = await verifyCentralEd25519SsoToken(db, parsed.data.token);
      if (!result.ok) {
        await insertAppLog(
          db,
          'WARN',
          'Ed25519SSO',
          `Отклонён центральный SSO-токен (${result.code}): ${result.error} (IP ${clientMeta.ipAddress})`,
        );
        sendApiError(req, res, {
          status: result.status,
          code: result.code,
          category: result.status === 409 ? 'conflict' : result.status === 403 ? 'forbidden' : result.status === 400 ? 'validation' : 'auth',
          message: result.error,
        });
        return;
      }

      const session = await issueManagedSession(
        db,
        {
          userId: `sso-${result.jti.slice(0, 8)}`,
          email: result.actorEmail,
          name: result.actorName,
          role: result.delegatedRole,
          branchIds: [],
          authMethod: 'ed25519_sso',
          mfaEnabled: true,
        },
        { ...clientMeta, mfaVerified: true, stepUpVerifiedAtMs: Date.now() },
      );

      await insertAppLog(
        db,
        'AUDIT',
        'Ed25519SSO',
        `Верифицирован центральный SSO (${result.delegatedRole}, kid=${result.kid}, jti=${result.jti.slice(0, 8)}, инстанс=${result.instanceId}) для ${result.actorEmail}. Причина: ${result.reason}`,
      );

      res.json({
        ok: true,
        kid: result.kid,
        issuer: result.issuer,
        instanceId: result.instanceId,
        sessionRole: result.delegatedRole,
        delegatedPermissions: result.delegatedPermissions,
        sessionTtlSec: result.sessionTtlSec,
        reason: result.reason,
        actorEmail: result.actorEmail,
        actorName: result.actorName,
        jti: result.jti,
        verifiedAt: result.verifiedAt,
        token: session.token,
        sessionId: session.sessionId,
        user: session.principal,
      });
    } catch (err) {
      console.error('SSO verify failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'SSO_VERIFY_FAILED',
        category: 'internal',
        message: 'Ошибка проверки Ed25519 SSO-токена.',
      });
    }
  });

  // ---------------- STAFF INVITATIONS & PASSWORD RECOVERY ----------------

  app.get(
    '/api/admin/team/invitations',
    requireAuth,
    requirePermission('team.read'),
    async (_req, res) => {
      try {
        const db = await getDb();
        res.json({ invitations: await listStaffInvitations(db) });
      } catch (err) {
        console.error('List invitations failed:', err);
        res.status(500).json({ error: 'Не удалось загрузить приглашения сотрудников.' });
      }
    },
  );

  app.post(
    '/api/admin/team/invitations',
    requireAuth,
    requirePermission('team.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(StaffInviteCreateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const role: UserRole =
          parsed.data.role === 'SUPER_ADMIN' && req.principal!.role === 'SUPER_ADMIN'
            ? 'SUPER_ADMIN'
            : parsed.data.role === 'OWNER'
              ? 'OWNER'
              : 'BRANCH_MANAGER';

        if (await getUserByEmail(db, parsed.data.email)) {
          sendApiError(req, res, {
            status: 409,
            code: 'USER_ALREADY_EXISTS',
            category: 'conflict',
            message: 'Сотрудник с таким email уже зарегистрирован в системе.',
          });
          return;
        }

        const accessExpiresAtMs = parsed.data.accessExpiresAt
          ? Date.parse(parsed.data.accessExpiresAt)
          : null;

        const { invitation, inviteToken } = await createStaffInvitationRecord(db, {
          email: parsed.data.email,
          name: parsed.data.name,
          role,
          branchIds: role === 'BRANCH_MANAGER' ? parsed.data.branchIds ?? [] : [],
          createdBy: req.principal!.name,
          ttlHours: parsed.data.ttlHours ?? 48,
          accessExpiresAtMs: Number.isFinite(accessExpiresAtMs) ? accessExpiresAtMs : null,
          isBreakGlass: Boolean(parsed.data.isBreakGlass && req.principal!.role === 'SUPER_ADMIN'),
        });

        await insertAppLog(
          db,
          'AUDIT',
          'TeamInvite',
          `${req.principal!.name} создал приглашение для ${invitation.email} (${invitation.role}, TTL ${parsed.data.ttlHours ?? 48} ч)`,
        );

        res.status(201).json({
          invitation,
          inviteToken,
          invitations: await listStaffInvitations(db),
        });
      } catch (err) {
        console.error('Create invitation failed:', err);
        res.status(500).json({ error: 'Не удалось создать приглашение.' });
      }
    },
  );

  app.delete(
    '/api/admin/team/invitations/:id',
    requireAuth,
    requirePermission('team.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const revoked = await revokeStaffInvitationById(db, id);
        if (!revoked) {
          res.status(404).json({ error: 'Активное приглашение не найдено.' });
          return;
        }
        await insertAppLog(db, 'AUDIT', 'TeamInvite', `${req.principal!.name} отозвал приглашение ${id}`);
        res.json({ ok: true, invitations: await listStaffInvitations(db) });
      } catch (err) {
        console.error('Revoke invitation failed:', err);
        res.status(500).json({ error: 'Не удалось отозвать приглашение.' });
      }
    },
  );

  app.post('/api/auth/invites/accept', async (req, res) => {
    try {
      const parsed = parseZodOrRespond(StaffInviteAcceptSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;

      const db = await getDb();
      const [invite, policy] = await Promise.all([
        findActiveStaffInvitation(db, parsed.data.inviteToken),
        getSecurityPolicy(db),
      ]);
      if (!invite) {
        sendApiError(req, res, {
          status: 404,
          code: 'INVITATION_INVALID_OR_EXPIRED',
          category: 'not_found',
          message: 'Приглашение недействительно, отозвано или срок его действия истёк.',
        });
        return;
      }

      const pwdCheck = validatePasswordAgainstPolicy(parsed.data.password, policy);
      if (!pwdCheck.ok) {
        sendApiError(req, res, {
          status: 422,
          code: 'PASSWORD_POLICY_VIOLATION',
          category: 'validation',
          message: pwdCheck.error,
        });
        return;
      }

      if (await getUserByEmail(db, invite.email)) {
        sendApiError(req, res, {
          status: 409,
          code: 'USER_ALREADY_EXISTS',
          category: 'conflict',
          message: 'Пользователь с таким email уже создан.',
        });
        return;
      }

      const usage = await getLicenseUsageMetrics(db);
      const staffLimit = await assertEntitlementLimit(db, 'staff', usage.activeStaffCount + 1);
      if (!staffLimit.allowed) {
        sendApiError(req, res, {
          status: 402,
          code: staffLimit.code,
          category: 'business',
          message: staffLimit.message,
          context: {
            resource: staffLimit.resource,
            limit: staffLimit.limit,
            currentCount: staffLimit.currentCount,
          },
        });
        return;
      }

      const created = await createUserRecord(db, {
        email: invite.email,
        name: parsed.data.name || invite.name,
        passwordHash: hashPassword(parsed.data.password),
        role: invite.role,
        branchIds: invite.branchIds,
        active: true,
        accessExpiresAtMs: invite.accessExpiresAtMs,
        isBreakGlass: invite.isBreakGlass,
      });

      await markStaffInvitationAccepted(db, invite.id);
      const clientMeta = extractClientMeta(req);
      const session = await issueManagedSession(
        db,
        {
          userId: created.id,
          email: created.email,
          name: created.name,
          role: created.role,
          branchIds: created.branchIds,
          authMethod: 'invitation',
          mfaEnabled: false,
        },
        { ...clientMeta, mfaVerified: false },
      );

      await insertAppLog(
        db,
        'AUDIT',
        'TeamInvite',
        `Сотрудник ${created.email} (${created.role}) принял приглашение и активировал учётную запись`,
      );

      res.status(201).json({
        status: 'authenticated',
        token: session.token,
        sessionId: session.sessionId,
        user: session.principal,
        mfaEnrollmentRecommended: policy.mandatoryMfaRoles.includes(created.role),
      });
    } catch (err) {
      console.error('Accept invitation failed:', err);
      res.status(500).json({ error: 'Не удалось принять приглашение.' });
    }
  });

  app.post('/api/auth/password-reset/request', async (req, res) => {
    try {
      const parsed = parseZodOrRespond(PasswordResetRequestSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;

      const db = await getDb();
      const user = await getUserByEmail(db, parsed.data.email);
      if (!user || !user.active || user.archivedAt) {
        // Uniform response to prevent account enumeration
        res.json({
          ok: true,
          message: 'Если учётная запись существует, токен восстановления сформирован.',
        });
        return;
      }

      const reset = await createPasswordResetRecord(db, user.id, 30);
      await insertAppLog(
        db,
        'AUDIT',
        'AuthRecovery',
        `Запрошен токен сброса пароля для ${user.email} (действует 30 мин)`,
      );

      res.json({
        ok: true,
        message: 'Одноразовый токен восстановления пароля сформирован (TTL 30 мин).',
        expiresAt: new Date(reset.expiresAtMs).toISOString(),
        // Returned in non-prod/self-hosted preview when SMTP isn't yet configured (Chapter 22 wires SMTP delivery)
        ...(process.env.NODE_ENV !== 'production' ? { resetToken: reset.resetToken } : {}),
      });
    } catch (err) {
      console.error('Password reset request failed:', err);
      res.status(500).json({ error: 'Не удалось сформировать запрос на сброс пароля.' });
    }
  });

  app.post('/api/auth/password-reset/confirm', async (req, res) => {
    try {
      const parsed = parseZodOrRespond(PasswordResetConfirmSchema, req.body ?? {}, req, res);
      if (!parsed.ok) return;

      const db = await getDb();
      const policy = await getSecurityPolicy(db);
      const pwdCheck = validatePasswordAgainstPolicy(parsed.data.newPassword, policy);
      if (!pwdCheck.ok) {
        sendApiError(req, res, {
          status: 422,
          code: 'PASSWORD_POLICY_VIOLATION',
          category: 'validation',
          message: pwdCheck.error,
        });
        return;
      }

      const consumed = await consumePasswordResetRecord(db, parsed.data.resetToken);
      if (!consumed) {
        sendApiError(req, res, {
          status: 400,
          code: 'RESET_TOKEN_INVALID',
          category: 'validation',
          message: 'Токен восстановления недействителен или уже использован.',
        });
        return;
      }

      const updated = await updateUserRecord(db, consumed.userId, {
        passwordHash: hashPassword(parsed.data.newPassword),
        failedLoginAttempts: 0,
        lockedUntilMs: null,
      });

      const revokedSessions = await revokeAllSessionsForUser(db, consumed.userId, 'password_reset');
      const revokedStreams = sseHub.disconnectUser(consumed.userId, 'password_reset');

      await insertAppLog(
        db,
        'AUDIT',
        'AuthRecovery',
        `Выполнен сброс пароля для ${updated?.email ?? consumed.userId} (отозвано сессий: ${revokedSessions}, закрыто SSE: ${revokedStreams})`,
      );
      res.json({ ok: true, revokedSessions, revokedStreams });
    } catch (err) {
      console.error('Password reset confirm failed:', err);
      res.status(500).json({ error: 'Не удалось обновить пароль.' });
    }
  });

  // ---------------- SECURITY POLICY & MANAGED SESSIONS ----------------

  app.get(
    '/api/admin/security/policy',
    requireAuth,
    requirePermission('security.manage'),
    async (_req, res) => {
      try {
        const db = await getDb();
        res.json({ policy: await getSecurityPolicy(db) });
      } catch (err) {
        console.error('Get security policy failed:', err);
        res.status(500).json({ error: 'Не удалось загрузить политику безопасности.' });
      }
    },
  );

  app.put(
    '/api/admin/security/policy',
    requireAuth,
    requirePermission('security.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(SecurityPolicyPatchSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const policy = await saveSecurityPolicy(db, parsed.data);
        await insertAppLog(
          db,
          'AUDIT',
          'AuthSecurity',
          `${req.principal!.name} обновил политику безопасности (2FA: ${policy.mandatoryMfaRoles.join(', ') || 'нет'}, лимит входа: ${policy.maxFailedLoginAttempts}, idle TTL: ${policy.sessionIdleTtlHours}ч)`,
        );
        res.json({ policy });
      } catch (err) {
        console.error('Save security policy failed:', err);
        res.status(500).json({ error: 'Не удалось сохранить политику безопасности.' });
      }
    },
  );

  app.get('/api/admin/security/sessions', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const db = await getDb();
      const principal = req.principal!;
      const canSeeAll = Boolean(req.access && hasEffectivePermission(req.access, 'security.manage'));
      const sessions = await listActiveStaffSessions(db, {
        currentSessionId: principal.sessionId,
        filterUserId: canSeeAll ? undefined : principal.userId,
      });
      res.json({ sessions });
    } catch (err) {
      console.error('List staff sessions failed:', err);
      res.status(500).json({ error: 'Не удалось загрузить активные сессии.' });
    }
  });

  app.delete(
    '/api/admin/security/sessions/:id',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const principal = req.principal!;
        const targetId = sanitizeString(req.params.id, 80);
        const targetRow = await db.queryOne<{ user_id: string }>(
          'SELECT user_id FROM staff_sessions WHERE id = $1',
          [targetId],
        );
        if (!targetRow) {
          res.status(404).json({ error: 'Сессия не найдена.' });
          return;
        }
        const canManageAll = Boolean(
          req.access && hasEffectivePermission(req.access, 'security.manage'),
        );
        if (!canManageAll && String(targetRow.user_id) !== principal.userId) {
          res.status(403).json({ error: 'Вы можете завершать только собственные сессии.' });
          return;
        }

        await revokeStaffSessionById(db, targetId, 'revoked_by_admin');
        const revokedStreams = sseHub.disconnectSession(targetId, 'session_revoked');

        await insertAppLog(
          db,
          'AUDIT',
          'AuthSecurity',
          `${principal.name} принудительно завершил сессию ${targetId.slice(0, 12)} (закрыто SSE: ${revokedStreams})`,
        );

        const sessions = await listActiveStaffSessions(db, {
          currentSessionId: principal.sessionId,
          filterUserId: canManageAll ? undefined : principal.userId,
        });
        res.json({ ok: true, revokedStreams, sessions });
      } catch (err) {
        console.error('Revoke session failed:', err);
        res.status(500).json({ error: 'Не удалось завершить сессию.' });
      }
    },
  );

  app.post(
    '/api/admin/security/sessions/revoke-others',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const principal = req.principal!;
        const otherRes = await db.query<{ id: string }>(
          'SELECT id FROM staff_sessions WHERE user_id = $1 AND id <> $2 AND revoked_at_ms IS NULL',
          [principal.userId, principal.sessionId ?? ''],
        );
        const revokedCount = await revokeAllSessionsForUser(
          db,
          principal.userId,
          'revoke_other_sessions',
          principal.sessionId,
        );
        let revokedStreams = 0;
        for (const row of otherRes.rows) {
          revokedStreams += sseHub.disconnectSession(String(row.id), 'session_revoked');
        }
        await insertAppLog(
          db,
          'AUDIT',
          'AuthSecurity',
          `${principal.name} завершил все остальные сессии (отозвано: ${revokedCount}, закрыто SSE: ${revokedStreams})`,
        );
        const canSeeAll = Boolean(
          req.access && hasEffectivePermission(req.access, 'security.manage'),
        );
        const sessions = await listActiveStaffSessions(db, {
          currentSessionId: principal.sessionId,
          filterUserId: canSeeAll ? undefined : principal.userId,
        });
        res.json({ ok: true, revokedCount, revokedStreams, sessions });
      } catch (err) {
        console.error('Revoke other sessions failed:', err);
        res.status(500).json({ error: 'Не удалось завершить остальные сессии.' });
      }
    },
  );

  // ---------------- TEAM USER MANAGEMENT ----------------

  app.post(
    '/api/admin/team/users',
    requireAuth,
    requirePermission('team.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const policy = await getSecurityPolicy(db);
        const name = sanitizeString(req.body?.name, 100);
        const email = sanitizeString(req.body?.email, 120).toLowerCase();
        const password = typeof req.body?.password === 'string' ? req.body.password : '';
        const requestedRole = req.body?.role as UserRole;
        const role: UserRole =
          requestedRole === 'SUPER_ADMIN' && req.principal!.role === 'SUPER_ADMIN'
            ? 'SUPER_ADMIN'
            : requestedRole === 'OWNER'
              ? 'OWNER'
              : 'BRANCH_MANAGER';
        const branchIds = Array.isArray(req.body?.branchIds)
          ? (req.body.branchIds as string[]).filter((x) => typeof x === 'string')
          : [];
        const accessExpiresAtMs =
          typeof req.body?.accessExpiresAt === 'string' && req.body.accessExpiresAt
            ? Date.parse(req.body.accessExpiresAt)
            : null;
        const isBreakGlass = Boolean(req.body?.isBreakGlass && req.principal!.role === 'SUPER_ADMIN');

        if (!name || !email || !email.includes('@')) {
          res.status(400).json({ error: 'Укажите имя и корректный email сотрудника.' });
          return;
        }
        const pwdCheck = validatePasswordAgainstPolicy(password, policy);
        if (!pwdCheck.ok) {
          res.status(400).json({ error: pwdCheck.error });
          return;
        }
        if (await getUserByEmail(db, email)) {
          res.status(409).json({ error: 'Сотрудник с таким email уже существует.' });
          return;
        }

        const usage = await getLicenseUsageMetrics(db);
        const staffLimit = await assertEntitlementLimit(db, 'staff', usage.activeStaffCount + 1);
        if (!staffLimit.allowed) {
          sendApiError(req, res, {
            status: 402,
            code: staffLimit.code,
            category: 'business',
            message: staffLimit.message,
            context: {
              resource: staffLimit.resource,
              limit: staffLimit.limit,
              currentCount: staffLimit.currentCount,
            },
          });
          return;
        }

        const created = await createUserRecord(db, {
          name,
          email,
          passwordHash: hashPassword(password),
          role,
          branchIds: role === 'BRANCH_MANAGER' ? branchIds : [],
          active: true,
          accessExpiresAtMs: Number.isFinite(accessExpiresAtMs) ? accessExpiresAtMs : null,
          isBreakGlass,
        });

        await insertAppLog(db, 'AUDIT', 'Team', `Добавлен сотрудник ${created.email} (${created.role})`);
        res.status(201).json({
          member: {
            id: created.id,
            name: created.name,
            email: created.email,
            role: created.role,
            branchIds: created.branchIds,
            active: created.active,
            lastActiveAt: created.lastActiveAt,
            mfaEnabled: created.mfaEnabled,
            accessExpiresAt: created.accessExpiresAtMs
              ? new Date(created.accessExpiresAtMs).toISOString()
              : null,
            archived: Boolean(created.archivedAt),
            isBreakGlass: created.isBreakGlass,
          },
          team: await listTeamMembers(db),
        });
      } catch (err) {
        console.error('Create team user failed:', err);
        res.status(500).json({ error: 'Не удалось создать сотрудника.' });
      }
    },
  );

  app.patch(
    '/api/admin/team/users/:id',
    requireAuth,
    requirePermission('team.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const patch: Parameters<typeof updateUserRecord>[2] = {};
        if (typeof req.body?.active === 'boolean') patch.active = req.body.active;
        if (Array.isArray(req.body?.branchIds)) patch.branchIds = req.body.branchIds as string[];
        if (typeof req.body?.name === 'string' && req.body.name.trim()) patch.name = req.body.name.trim();
        if (
          typeof req.body?.role === 'string' &&
          req.principal?.role === 'SUPER_ADMIN' &&
          (['SUPER_ADMIN', 'OWNER', 'BRANCH_MANAGER'] as UserRole[]).includes(req.body.role as UserRole)
        ) {
          patch.role = req.body.role as UserRole;
        }
        if (req.body?.accessExpiresAt === null) {
          patch.accessExpiresAtMs = null;
        } else if (typeof req.body?.accessExpiresAt === 'string' && req.body.accessExpiresAt) {
          const parsedMs = Date.parse(req.body.accessExpiresAt);
          if (Number.isFinite(parsedMs)) patch.accessExpiresAtMs = parsedMs;
        }
        if (typeof req.body?.archived === 'boolean') {
          patch.archivedAt = req.body.archived ? new Date().toISOString() : null;
          if (req.body.archived) patch.active = false;
        }
        if (req.body?.unlock === true) {
          patch.failedLoginAttempts = 0;
          patch.lockedUntilMs = null;
        }
        if (typeof req.body?.isBreakGlass === 'boolean' && req.principal?.role === 'SUPER_ADMIN') {
          patch.isBreakGlass = req.body.isBreakGlass;
        }

        const updated = await updateUserRecord(db, id, patch);
        if (!updated) {
          res.status(404).json({ error: 'Сотрудник не найден.' });
          return;
        }

        // ARC-150 & ARC-156: Immediately revoke managed server sessions AND live SSE streams
        let revokedSessions = 0;
        let revokedStreams = 0;
        if (patch.active === false || patch.archivedAt) {
          revokedSessions = await revokeAllSessionsForUser(db, updated.id, 'account_deactivated');
          revokedStreams = sseHub.disconnectUser(updated.id, 'account_deactivated');
        } else if (patch.branchIds !== undefined || patch.role !== undefined) {
          revokedStreams = sseHub.disconnectUser(updated.id, 'permissions_updated');
        }

        await insertAppLog(
          db,
          'AUDIT',
          'Team',
          `Обновлён сотрудник ${updated.email} (active=${updated.active}${revokedSessions > 0 ? `, отозвано сессий: ${revokedSessions}` : ''}${revokedStreams > 0 ? `, закрыто SSE: ${revokedStreams}` : ''})`,
        );
        res.json({ team: await listTeamMembers(db), revokedSessions, revokedStreams });
      } catch (err) {
        console.error('Update team user failed:', err);
        res.status(500).json({ error: 'Не удалось обновить сотрудника.' });
      }
    },
  );

  app.post(
    '/api/admin/team/users/:id/reset-mfa',
    requireAuth,
    requirePermission('team.manage'),
    requireStepUp,
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const target = await getUserById(db, id);
        if (!target) {
          res.status(404).json({ error: 'Сотрудник не найден.' });
          return;
        }

        await updateUserRecord(db, target.id, {
          mfaEnabled: false,
          mfaSecretEnc: null,
          mfaLastTotpStep: null,
        });
        await db.query('DELETE FROM staff_mfa_recovery_codes WHERE user_id = $1', [target.id]);
        await deleteVaultSecret(db, {
          scope: 'staff_mfa',
          provider: 'totp',
          secretKey: target.id,
          actorId: req.principal!.userId,
          actorName: req.principal!.name,
        });
        const revokedSessions = await revokeAllSessionsForUser(db, target.id, 'mfa_reset_by_admin');
        const revokedStreams = sseHub.disconnectUser(target.id, 'mfa_reset_by_admin');

        await insertAppLog(
          db,
          'AUDIT',
          'AuthMFA',
          `${req.principal!.name} сбросил 2FA для ${target.email} (отозвано сессий: ${revokedSessions}, закрыто SSE: ${revokedStreams})`,
        );
        res.json({ ok: true, revokedSessions, revokedStreams, team: await listTeamMembers(db) });
      } catch (err) {
        console.error('Reset MFA failed:', err);
        res.status(500).json({ error: 'Не удалось сбросить 2FA сотрудника.' });
      }
    },
  );

  // ---------------- GRANULAR RBAC, SIMULATOR & API DEFENSE (ARC-157 / ARC-158 / ARC-159) ----------------

  app.get(
    '/api/admin/rbac/catalog',
    requireAuth,
    requirePermission('rbac.manage'),
    async (_req, res) => {
      try {
        const db = await getDb();
        res.json(await getRbacCatalogSnapshot(db));
      } catch (err) {
        console.error('RBAC catalog failed:', err);
        res.status(500).json({ error: 'Не удалось загрузить матрицу ролей и прав.' });
      }
    },
  );

  app.post(
    '/api/admin/rbac/roles',
    requireAuth,
    requirePermission('rbac.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(RbacRoleCreateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const role = await createRbacRole(db, {
          name: parsed.data.name,
          description: parsed.data.description,
          branchScoped: parsed.data.branchScoped,
          permissions: parsed.data.permissions as PermissionKey[],
          limits: parsed.data.limits,
        });

        await insertAppLog(
          db,
          'AUDIT',
          'RBAC',
          `${req.principal!.name} создал кастомную роль "${role.name}" (прав: ${role.permissions.length}, branchScoped=${role.branchScoped})`,
        );

        res.status(201).json({
          role,
          catalog: await getRbacCatalogSnapshot(db),
        });
      } catch (err) {
        console.error('Create RBAC role failed:', err);
        res.status(500).json({ error: 'Не удалось создать роль.' });
      }
    },
  );

  app.put(
    '/api/admin/rbac/roles/:id',
    requireAuth,
    requirePermission('rbac.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(RbacRoleUpdateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const roleId = sanitizeString(req.params.id, 80);
        const updated = await updateRbacRole(db, roleId, {
          ...parsed.data,
          permissions: parsed.data.permissions as PermissionKey[] | undefined,
        });
        if (!updated) {
          sendApiError(req, res, {
            status: 404,
            code: 'ROLE_NOT_FOUND',
            category: 'not_found',
            message: 'Роль не найдена.',
          });
          return;
        }

        await insertAppLog(
          db,
          'AUDIT',
          'RBAC',
          `${req.principal!.name} обновил роль "${updated.name}" (прав: ${updated.permissions.length}, branchScoped=${updated.branchScoped})`,
        );

        res.json({
          role: updated,
          catalog: await getRbacCatalogSnapshot(db),
        });
      } catch (err) {
        console.error('Update RBAC role failed:', err);
        res.status(500).json({ error: 'Не удалось обновить роль.' });
      }
    },
  );

  app.delete(
    '/api/admin/rbac/roles/:id',
    requireAuth,
    requirePermission('rbac.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const roleId = sanitizeString(req.params.id, 80);
        const result = await deleteRbacRole(db, roleId);
        if (!result.deleted) {
          sendApiError(req, res, {
            status: 400,
            code: 'ROLE_DELETE_REJECTED',
            category: 'validation',
            message: result.error ?? 'Не удалось удалить роль.',
          });
          return;
        }

        await insertAppLog(
          db,
          'AUDIT',
          'RBAC',
          `${req.principal!.name} удалил кастомную роль ${roleId}`,
        );

        res.json({
          ok: true,
          catalog: await getRbacCatalogSnapshot(db),
        });
      } catch (err) {
        console.error('Delete RBAC role failed:', err);
        res.status(500).json({ error: 'Не удалось удалить роль.' });
      }
    },
  );

  app.put(
    '/api/admin/rbac/users/:id/roles',
    requireAuth,
    requirePermission('rbac.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(UserRbacAssignSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const userId = sanitizeString(req.params.id, 64);
        const target = await getUserById(db, userId);
        if (!target) {
          sendApiError(req, res, {
            status: 404,
            code: 'USER_NOT_FOUND',
            category: 'not_found',
            message: 'Сотрудник не найден.',
          });
          return;
        }

        const expiresAtMs =
          typeof parsed.data.expiresAtMs === 'number' && Number.isFinite(parsed.data.expiresAtMs)
            ? parsed.data.expiresAtMs
            : null;
        const assigned = await setUserRbacRoles(
          db,
          userId,
          parsed.data.roleIds,
          req.principal!.name,
          expiresAtMs,
        );
        const revokedStreams = sseHub.disconnectUser(userId, 'rbac_roles_updated');

        await insertAppLog(
          db,
          'AUDIT',
          'RBAC',
          `${req.principal!.name} назначил роли [${assigned.join(', ')}] сотруднику ${target.email} (закрыто SSE: ${revokedStreams})`,
        );

        res.json({
          ok: true,
          roleIds: assigned,
          revokedStreams,
          catalog: await getRbacCatalogSnapshot(db),
        });
      } catch (err) {
        console.error('Assign user RBAC roles failed:', err);
        res.status(500).json({ error: 'Не удалось назначить роли сотруднику.' });
      }
    },
  );

  app.post(
    '/api/admin/rbac/users/:id/overrides',
    requireAuth,
    requirePermission('rbac.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(UserOverrideCreateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const userId = sanitizeString(req.params.id, 64);
        const target = await getUserById(db, userId);
        if (!target) {
          sendApiError(req, res, {
            status: 404,
            code: 'USER_NOT_FOUND',
            category: 'not_found',
            message: 'Сотрудник не найден.',
          });
          return;
        }

        const expiresAtMs =
          typeof parsed.data.expiresAtMs === 'number' && Number.isFinite(parsed.data.expiresAtMs)
            ? parsed.data.expiresAtMs
            : null;
        const override = await addUserPermissionOverride(db, {
          userId,
          permissionKey: parsed.data.permissionKey as PermissionKey,
          effect: parsed.data.effect,
          reason: parsed.data.reason,
          expiresAtMs,
          createdBy: req.principal!.name,
        });
        const revokedStreams = sseHub.disconnectUser(userId, 'rbac_override_updated');

        await insertAppLog(
          db,
          'AUDIT',
          'RBAC',
          `${req.principal!.name} добавил правило ${override.effect.toUpperCase()} "${override.permissionKey}" для ${target.email}`,
        );

        res.status(201).json({
          override,
          revokedStreams,
          catalog: await getRbacCatalogSnapshot(db),
        });
      } catch (err) {
        console.error('Add user override failed:', err);
        res.status(500).json({ error: 'Не удалось добавить индивидуальное правило.' });
      }
    },
  );

  app.delete(
    '/api/admin/rbac/overrides/:id',
    requireAuth,
    requirePermission('rbac.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const overrideId = sanitizeString(req.params.id, 80);
        const deleted = await deleteUserPermissionOverride(db, overrideId);
        if (!deleted) {
          sendApiError(req, res, {
            status: 404,
            code: 'OVERRIDE_NOT_FOUND',
            category: 'not_found',
            message: 'Исключение доступа не найдено.',
          });
          return;
        }

        await insertAppLog(
          db,
          'AUDIT',
          'RBAC',
          `${req.principal!.name} удалил индивидуальное правило доступа ${overrideId}`,
        );

        res.json({
          ok: true,
          catalog: await getRbacCatalogSnapshot(db),
        });
      } catch (err) {
        console.error('Delete user override failed:', err);
        res.status(500).json({ error: 'Не удалось удалить индивидуальное правило.' });
      }
    },
  );

  app.post(
    '/api/admin/rbac/simulate',
    requireAuth,
    requirePermission('rbac.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(PermissionSimulateSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const result = await simulateUserPermission(db, {
          userId: parsed.data.userId,
          permissionKey: parsed.data.permissionKey as PermissionKey,
          branchId: parsed.data.branchId ?? null,
          amount: parsed.data.amount ?? null,
        });
        if (!result) {
          sendApiError(req, res, {
            status: 404,
            code: 'USER_NOT_FOUND',
            category: 'not_found',
            message: 'Сотрудник для симуляции не найден.',
          });
          return;
        }

        res.json({ result });
      } catch (err) {
        console.error('RBAC simulation failed:', err);
        res.status(500).json({ error: 'Не удалось выполнить симуляцию прав.' });
      }
    },
  );

  app.get(
    '/api/admin/security/defense',
    requireAuth,
    requirePermission('security.manage'),
    async (_req, res) => {
      try {
        const db = await getDb();
        const [config, anomalies] = await Promise.all([
          getSecurityDefenseConfig(db),
          listSecurityAnomalies(db, { limit: 80 }),
        ]);
        res.json({ config, anomalies });
      } catch (err) {
        console.error('Get security defense failed:', err);
        res.status(500).json({ error: 'Не удалось загрузить настройки защиты API.' });
      }
    },
  );

  app.put(
    '/api/admin/security/defense',
    requireAuth,
    requirePermission('security.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(SecurityDefenseConfigPatchSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const config = await saveSecurityDefenseConfig(db, parsed.data);
        await insertAppLog(
          db,
          'AUDIT',
          'DefenseInDepth',
          `${req.principal!.name} обновил конфигурацию защиты API (CSP=${config.cspEnabled}, SSRF=${config.ssrfBlockPrivateNetworks}, magicBytes=${config.strictUploadMagicBytes})`,
        );
        res.json({
          config,
          anomalies: await listSecurityAnomalies(db, { limit: 80 }),
        });
      } catch (err) {
        console.error('Save security defense failed:', err);
        res.status(500).json({ error: 'Не удалось сохранить настройки защиты API.' });
      }
    },
  );

  app.post(
    '/api/admin/security/ssrf-check',
    requireAuth,
    requirePermission('security.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(SsrfCheckSchema, req.body ?? {}, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const clientMeta = extractClientMeta(req);
        const result = await assertSafeOutboundUrl(parsed.data.url, {
          db,
          userId: req.principal?.userId ?? null,
          ipAddress: clientMeta.ipAddress,
          path: req.originalUrl || req.path,
        });
        res.json({
          result,
          anomalies: await listSecurityAnomalies(db, { limit: 80 }),
        });
      } catch (err) {
        console.error('SSRF check failed:', err);
        res.status(500).json({ error: 'Не удалось проверить URL через SSRF-фильтр.' });
      }
    },
  );

  app.get(
    '/api/admin/security/anomalies',
    requireAuth,
    requirePermission('security.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const category = typeof req.query.category === 'string' && req.query.category !== 'all'
          ? req.query.category
          : undefined;
        const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 80;
        const anomalies = await listSecurityAnomalies(db, {
          category: category as Parameters<typeof listSecurityAnomalies>[1] extends infer T
            ? T extends { category?: infer C }
              ? C
              : never
            : never,
          limit: Number.isFinite(limit) ? limit : 80,
        });
        res.json({ anomalies });
      } catch (err) {
        console.error('List security anomalies failed:', err);
        res.status(500).json({ error: 'Не удалось загрузить журнал аномалий.' });
      }
    },
  );
}
