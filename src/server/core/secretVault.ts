/**
 * Chapter 05 (ARC-160): Centralized Secret Vault (AES-256-GCM + HKDF-SHA256 + AAD + key_version).
 *
 * Security invariants:
 * - Master key is NEVER stored in PostgreSQL (only read from env VAULT_MASTER_KEY / INTEGRATIONS_MASTER_KEY,
 *   or generated ephemerally in process memory in local development when env is absent).
 * - Every secret ciphertext binds its AAD (`restavo-vault:<scope>:<provider>:<key>`) and `key_version`.
 * - Key rotation re-encrypts all `vault_secrets`, `integrations_config.secrets_enc_json`, and `users.mfa_secret_enc`
 *   atomically inside a single PostgreSQL transaction with zero plaintext exposure.
 */
import crypto from 'node:crypto';
import type {
  VaultAuditLogRecord,
  VaultSecretMetaView,
  VaultStatusSnapshot,
} from '../../types/domain.ts';
import type { PgDatabase, PgQueryExecutor } from '../pg/client.ts';

const VAULT_META_SETTING_KEY = 'vault_key_metadata';
const VAULT_HKDF_SALT = Buffer.from('restavo-secret-vault-hkdf-salt-v1', 'utf8');

interface VaultMeta {
  activeKeyVersion: number;
  lastRotatedAt: string | null;
  lastRotatedBy: string | null;
}

const DEFAULT_VAULT_META: VaultMeta = {
  activeKeyVersion: 1,
  lastRotatedAt: null,
  lastRotatedBy: null,
};

let ephemeralDevMasterKey: Buffer | null = null;

function readEnvSecret(envName: string): string | null {
  const raw = (process.env[envName] ?? '').trim();
  const unquoted =
    (raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))
      ? raw.slice(1, -1).trim()
      : raw;
  if (
    !unquoted ||
    unquoted.startsWith('MY_') ||
    unquoted === 'CHANGE_ME' ||
    unquoted.includes('REPLACE_WITH_')
  ) {
    return null;
  }
  return unquoted;
}

export function getVaultMasterKeyInfo(): {
  source: VaultStatusSnapshot['masterKeySource'];
  configuredInEnv: boolean;
  keyMaterial: Buffer;
} {
  const primary = readEnvSecret('VAULT_MASTER_KEY');
  if (primary) {
    return {
      source: 'env_vault_master_key',
      configuredInEnv: true,
      keyMaterial: crypto.createHash('sha256').update(primary, 'utf8').digest(),
    };
  }

  const secondary = readEnvSecret('INTEGRATIONS_MASTER_KEY');
  if (secondary) {
    return {
      source: 'env_integrations_master_key',
      configuredInEnv: true,
      keyMaterial: crypto.createHash('sha256').update(secondary, 'utf8').digest(),
    };
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'VAULT_MASTER_KEY обязателен в production-среде. Мастер-ключ никогда не хранится в PostgreSQL.',
    );
  }

  if (!ephemeralDevMasterKey) {
    // Ephemeral process-only key (never written to PostgreSQL).
    // Seeded deterministically from non-secret process runtime salt if AUTH_SESSION_SECRET is set,
    // otherwise cryptographically random per process lifecycle.
    const devSeed = readEnvSecret('AUTH_SESSION_SECRET');
    ephemeralDevMasterKey = devSeed
      ? crypto.createHash('sha256').update(`restavo-dev-vault:${devSeed}`, 'utf8').digest()
      : crypto.randomBytes(32);
  }

  return {
    source: 'ephemeral_dev',
    configuredInEnv: false,
    keyMaterial: ephemeralDevMasterKey,
  };
}

function getPreviousMasterKeyMaterial(): Buffer | null {
  const prev = readEnvSecret('VAULT_PREVIOUS_MASTER_KEY');
  if (!prev) return null;
  return crypto.createHash('sha256').update(prev, 'utf8').digest();
}

function deriveVersionKey(masterKey: Buffer, keyVersion: number): Buffer {
  const info = Buffer.from(`restavo-vault-dek-v${keyVersion}`, 'utf8');
  return Buffer.from(crypto.hkdfSync('sha256', masterKey, VAULT_HKDF_SALT, info, 32));
}

export function buildVaultAad(scope: string, provider: string, secretKey: string): string {
  return `restavo-vault:${scope}:${provider}:${secretKey}`;
}

export function maskSecretPreview(secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed) return '••••';
  if (trimmed.length <= 4) return '••••';
  if (trimmed.length <= 8) return `••••${trimmed.slice(-2)}`;
  return `${trimmed.slice(0, 3)}••••${trimmed.slice(-4)}`;
}

export async function getVaultMeta(db: PgQueryExecutor): Promise<VaultMeta> {
  const row = await db.queryOne<{ value_json: string }>(
    'SELECT value_json FROM app_settings WHERE key = $1',
    [VAULT_META_SETTING_KEY],
  );
  if (!row?.value_json) return { ...DEFAULT_VAULT_META };
  try {
    const parsed = JSON.parse(row.value_json) as Partial<VaultMeta>;
    return {
      activeKeyVersion: Math.max(1, Number(parsed.activeKeyVersion) || 1),
      lastRotatedAt: typeof parsed.lastRotatedAt === 'string' ? parsed.lastRotatedAt : null,
      lastRotatedBy: typeof parsed.lastRotatedBy === 'string' ? parsed.lastRotatedBy : null,
    };
  } catch {
    return { ...DEFAULT_VAULT_META };
  }
}

async function saveVaultMeta(db: PgQueryExecutor, meta: VaultMeta): Promise<void> {
  await db.query(
    `INSERT INTO app_settings (key, value_json, updated_at, revision)
     VALUES ($1, $2, NOW(), 1)
     ON CONFLICT (key) DO UPDATE SET
       value_json = EXCLUDED.value_json,
       updated_at = NOW(),
       revision = app_settings.revision + 1`,
    [VAULT_META_SETTING_KEY, JSON.stringify(meta)],
  );
}

/**
 * Encrypts a secret using AES-256-GCM with HKDF-derived per-version DEK and bound AAD.
 * Format: `v2:<keyVersion>:<iv_b64>:<tag_b64>:<ct_b64>`
 */
export function encryptWithVaultKey(
  plaintext: string,
  aad: string,
  keyVersion: number,
  masterKeyOverride?: Buffer,
): string {
  const master = masterKeyOverride ?? getVaultMasterKeyInfo().keyMaterial;
  const dek = deriveVersionKey(master, keyVersion);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', dek, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v2:${keyVersion}:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function parseVaultCiphertextVersion(ciphertext: string): number {
  const parts = ciphertext.split(':');
  if (parts.length === 5 && parts[0] === 'v2') {
    const v = Number(parts[1]);
    return Number.isFinite(v) && v >= 1 ? v : 1;
  }
  return 0;
}

function tryDecryptV2(ciphertext: string, aad: string, masterKey: Buffer): string | null {
  const parts = ciphertext.split(':');
  if (parts.length !== 5 || parts[0] !== 'v2') return null;
  const keyVersion = Number(parts[1]);
  if (!Number.isFinite(keyVersion) || keyVersion < 1) return null;

  try {
    const iv = Buffer.from(parts[2], 'base64');
    const tag = Buffer.from(parts[3], 'base64');
    const ct = Buffer.from(parts[4], 'base64');
    const dek = deriveVersionKey(masterKey, keyVersion);
    const decipher = crypto.createDecipheriv('aes-256-gcm', dek, iv);
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function decryptWithVaultKey(ciphertext: string, aad: string): string | null {
  if (!ciphertext || typeof ciphertext !== 'string') return null;
  const primaryMaster = getVaultMasterKeyInfo().keyMaterial;
  const res = tryDecryptV2(ciphertext, aad, primaryMaster);
  if (res !== null) return res;

  const prevMaster = getPreviousMasterKeyMaterial();
  if (prevMaster) {
    return tryDecryptV2(ciphertext, aad, prevMaster);
  }
  return null;
}

export async function recordVaultAudit(
  db: PgQueryExecutor,
  entry: {
    action: string;
    actorId?: string;
    actorName?: string;
    scope: string;
    secretKey: string;
    keyVersion: number;
    details?: string;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO vault_audit_logs (id, action, actor_id, actor_name, scope, secret_key, key_version, details, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
    [
      `vaud-${crypto.randomUUID().slice(0, 12)}`,
      entry.action,
      entry.actorId ?? 'system',
      entry.actorName ?? 'Система',
      entry.scope,
      entry.secretKey,
      entry.keyVersion,
      (entry.details ?? '').slice(0, 240),
    ],
  );
}

export async function upsertVaultSecret(
  db: PgQueryExecutor,
  params: {
    scope: string;
    provider: string;
    secretKey: string;
    plaintext: string;
    actorId?: string;
    actorName?: string;
  },
): Promise<{ ciphertext: string; keyVersion: number; maskedPreview: string; aad: string }> {
  const meta = await getVaultMeta(db);
  const aad = buildVaultAad(params.scope, params.provider, params.secretKey);
  const ciphertext = encryptWithVaultKey(params.plaintext, aad, meta.activeKeyVersion);
  const maskedPreview = maskSecretPreview(params.plaintext);
  const id = `vsec-${crypto.randomUUID().slice(0, 12)}`;

  await db.query(
    `INSERT INTO vault_secrets (
       id, scope, provider, secret_key, ciphertext, key_version, aad, masked_preview,
       created_at, updated_at, updated_by
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW(), $9)
     ON CONFLICT (scope, provider, secret_key) DO UPDATE SET
       ciphertext = EXCLUDED.ciphertext,
       key_version = EXCLUDED.key_version,
       aad = EXCLUDED.aad,
       masked_preview = EXCLUDED.masked_preview,
       updated_at = NOW(),
       updated_by = EXCLUDED.updated_by`,
    [
      id,
      params.scope,
      params.provider,
      params.secretKey,
      ciphertext,
      meta.activeKeyVersion,
      aad,
      maskedPreview,
      params.actorName ?? params.actorId ?? 'system',
    ],
  );

  await recordVaultAudit(db, {
    action: 'secret_encrypted',
    actorId: params.actorId,
    actorName: params.actorName,
    scope: `${params.scope}:${params.provider}`,
    secretKey: params.secretKey,
    keyVersion: meta.activeKeyVersion,
    details: `Секрет сохранён в Vault (v${meta.activeKeyVersion}, маска ${maskedPreview})`,
  });

  return { ciphertext, keyVersion: meta.activeKeyVersion, maskedPreview, aad };
}

export async function deleteVaultSecret(
  db: PgQueryExecutor,
  params: {
    scope: string;
    provider: string;
    secretKey: string;
    actorId?: string;
    actorName?: string;
  },
): Promise<void> {
  const meta = await getVaultMeta(db);
  await db.query(
    'DELETE FROM vault_secrets WHERE scope = $1 AND provider = $2 AND secret_key = $3',
    [params.scope, params.provider, params.secretKey],
  );
  await recordVaultAudit(db, {
    action: 'secret_deleted',
    actorId: params.actorId,
    actorName: params.actorName,
    scope: `${params.scope}:${params.provider}`,
    secretKey: params.secretKey,
    keyVersion: meta.activeKeyVersion,
    details: 'Секрет удалён из Vault',
  });
}

export async function readVaultSecret(
  db: PgQueryExecutor,
  scope: string,
  provider: string,
  secretKey: string,
): Promise<{ plaintext: string; keyVersion: number } | null> {
  const row = await db.queryOne<{ ciphertext: string; aad: string; key_version: number }>(
    'SELECT ciphertext, aad, key_version FROM vault_secrets WHERE scope = $1 AND provider = $2 AND secret_key = $3',
    [scope, provider, secretKey],
  );
  if (!row) return null;
  const plaintext = decryptWithVaultKey(row.ciphertext, row.aad);
  if (plaintext === null) return null;
  return { plaintext, keyVersion: Number(row.key_version) };
}

/**
 * Removes any legacy DB-stored vault seed from pre-Chapter 05 databases so zero key material exists in PostgreSQL.
 */
export async function purgeLegacyDbVaultSeed(db: PgQueryExecutor): Promise<boolean> {
  const res = await db.query("DELETE FROM app_settings WHERE key = '__integrations_vault_seed'");
  return res.rowCount > 0;
}

/**
 * Performs a zero-downtime transactional key rotation across:
 * - `vault_secrets`
 * - `integrations_config.secrets_enc_json`
 * - `users.mfa_secret_enc`
 */
export async function rotateVaultKeyVersion(
  db: PgDatabase,
  actor: { id: string; name: string },
): Promise<{
  previousKeyVersion: number;
  newKeyVersion: number;
  reencryptedVaultSecrets: number;
  reencryptedIntegrations: number;
  reencryptedMfaSecrets: number;
  rotatedAt: string;
}> {
  const rotatedAt = new Date().toISOString();

  return db.transaction(async (tx) => {
    await purgeLegacyDbVaultSeed(tx);
    const meta = await getVaultMeta(tx);
    const previousKeyVersion = meta.activeKeyVersion;
    const newKeyVersion = previousKeyVersion + 1;

    // 1. Re-encrypt vault_secrets
    const secretRows = await tx.query<{
      id: string;
      scope: string;
      provider: string;
      secret_key: string;
      ciphertext: string;
      aad: string;
    }>('SELECT id, scope, provider, secret_key, ciphertext, aad FROM vault_secrets');

    let reencryptedVaultSecrets = 0;
    for (const row of secretRows.rows) {
      const plaintext = decryptWithVaultKey(row.ciphertext, row.aad);
      if (plaintext === null) {
        throw new Error(
          `Не удалось расшифровать секрет Vault ${row.scope}:${row.provider}:${row.secret_key} при ротации. Проверьте VAULT_MASTER_KEY / VAULT_PREVIOUS_MASTER_KEY.`,
        );
      }
      const nextCipher = encryptWithVaultKey(plaintext, row.aad, newKeyVersion);
      await tx.query(
        `UPDATE vault_secrets
         SET ciphertext = $1, key_version = $2, rotated_at = NOW(), updated_at = NOW(), updated_by = $3
         WHERE id = $4`,
        [nextCipher, newKeyVersion, actor.name, row.id],
      );
      reencryptedVaultSecrets += 1;
    }

    // 2. Re-encrypt integrations_config.secrets_enc_json
    const integrationRows = await tx.query<{
      provider: string;
      secrets_enc_json: string;
    }>('SELECT provider, secrets_enc_json FROM integrations_config');

    let reencryptedIntegrations = 0;
    for (const row of integrationRows.rows) {
      let map: Record<string, string> = {};
      try {
        map = JSON.parse(row.secrets_enc_json || '{}') as Record<string, string>;
      } catch {
        continue;
      }
      const entries = Object.entries(map);
      if (entries.length === 0) continue;

      const updatedMap: Record<string, string> = {};
      let changed = false;
      for (const [k, enc] of entries) {
        if (!enc) continue;
        const aad = buildVaultAad('integration', row.provider, k);
        const plain = decryptWithVaultKey(enc, aad);
        if (plain !== null) {
          updatedMap[k] = encryptWithVaultKey(plain, aad, newKeyVersion);
          changed = true;
        } else {
          updatedMap[k] = enc;
        }
      }

      if (changed) {
        await tx.query(
          'UPDATE integrations_config SET secrets_enc_json = $1, updated_at = NOW() WHERE provider = $2',
          [JSON.stringify(updatedMap), row.provider],
        );
        reencryptedIntegrations += 1;
      }
    }

    // 3. Re-encrypt users.mfa_secret_enc
    const mfaRows = await tx.query<{ id: string; mfa_secret_enc: string | null }>(
      'SELECT id, mfa_secret_enc FROM users WHERE mfa_secret_enc IS NOT NULL',
    );
    let reencryptedMfaSecrets = 0;
    for (const row of mfaRows.rows) {
      if (!row.mfa_secret_enc) continue;
      const aad = buildVaultAad('staff_mfa', 'totp', row.id);
      const plain = decryptWithVaultKey(row.mfa_secret_enc, aad);
      if (plain !== null) {
        const nextCipher = encryptWithVaultKey(plain, aad, newKeyVersion);
        await tx.query('UPDATE users SET mfa_secret_enc = $1 WHERE id = $2', [nextCipher, row.id]);
        reencryptedMfaSecrets += 1;
      }
    }

    await saveVaultMeta(tx, {
      activeKeyVersion: newKeyVersion,
      lastRotatedAt: rotatedAt,
      lastRotatedBy: actor.name,
    });

    await recordVaultAudit(tx, {
      action: 'key_rotated',
      actorId: actor.id,
      actorName: actor.name,
      scope: 'vault:master',
      secretKey: `v${previousKeyVersion}->v${newKeyVersion}`,
      keyVersion: newKeyVersion,
      details: `Ротация ключей Vault v${previousKeyVersion} → v${newKeyVersion} (секретов: ${reencryptedVaultSecrets}, интеграций: ${reencryptedIntegrations}, 2FA: ${reencryptedMfaSecrets})`,
    });

    return {
      previousKeyVersion,
      newKeyVersion,
      reencryptedVaultSecrets,
      reencryptedIntegrations,
      reencryptedMfaSecrets,
      rotatedAt,
    };
  });
}

export async function getVaultStatusSnapshot(
  db: PgQueryExecutor,
  stepUpActive: boolean,
): Promise<VaultStatusSnapshot> {
  const keyInfo = getVaultMasterKeyInfo();
  const meta = await getVaultMeta(db);

  const [secretsRes, auditRes] = await Promise.all([
    db.query<{
      id: string;
      scope: string;
      provider: string;
      secret_key: string;
      key_version: number;
      aad: string;
      masked_preview: string;
      updated_at: string | Date;
      rotated_at: string | Date | null;
      updated_by: string;
    }>(
      `SELECT id, scope, provider, secret_key, key_version, aad, masked_preview, updated_at, rotated_at, updated_by
       FROM vault_secrets
       ORDER BY updated_at DESC
       LIMIT 100`,
    ),
    db.query<{
      id: string;
      action: string;
      actor_id: string;
      actor_name: string;
      scope: string;
      secret_key: string;
      key_version: number;
      details: string;
      created_at: string | Date;
    }>(
      `SELECT id, action, actor_id, actor_name, scope, secret_key, key_version, details, created_at
       FROM vault_audit_logs
       ORDER BY created_at DESC
       LIMIT 40`,
    ),
  ]);

  const secretsByVersion: Record<string, number> = {};
  const secrets: VaultSecretMetaView[] = secretsRes.rows.map((r) => {
    const vKey = `v${r.key_version}`;
    secretsByVersion[vKey] = (secretsByVersion[vKey] ?? 0) + 1;
    return {
      id: String(r.id),
      scope: String(r.scope),
      provider: String(r.provider),
      secretKey: String(r.secret_key),
      keyVersion: Number(r.key_version),
      aad: String(r.aad),
      maskedPreview: String(r.masked_preview),
      updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
      rotatedAt:
        r.rotated_at instanceof Date
          ? r.rotated_at.toISOString()
          : r.rotated_at
            ? String(r.rotated_at)
            : null,
      updatedBy: String(r.updated_by),
    };
  });

  const recentAudit: VaultAuditLogRecord[] = auditRes.rows.map((r) => ({
    id: String(r.id),
    action: String(r.action),
    actorId: String(r.actor_id),
    actorName: String(r.actor_name),
    scope: String(r.scope),
    secretKey: String(r.secret_key),
    keyVersion: Number(r.key_version),
    details: String(r.details),
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  }));

  return {
    masterKeySource: keyInfo.source,
    masterKeyConfiguredInEnv: keyInfo.configuredInEnv,
    masterKeyStoredInDatabase: false,
    algorithm: 'AES-256-GCM+HKDF-SHA256+AAD',
    activeKeyVersion: meta.activeKeyVersion,
    lastRotatedAt: meta.lastRotatedAt,
    lastRotatedBy: meta.lastRotatedBy,
    totalSecrets: secrets.length,
    secretsByVersion,
    secrets,
    recentAudit,
    stepUpActive,
    checkedAt: new Date().toISOString(),
  };
}
