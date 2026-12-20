import crypto from 'node:crypto';
import type {
  Customer,
  Order,
  PermissionDefinition,
  PermissionKey,
  PermissionSimulationResult,
  RbacApprovalRequestView,
  RbacCatalogPayload,
  RbacRoleLimits,
  RbacRoleRecord,
  RbacUserAccessSummary,
  RbacUserOverrideRecord,
  UserRole,
} from '../../types/domain.ts';
import type { PgDatabase } from '../pg/client.ts';

export const PERMISSION_CATALOG: PermissionDefinition[] = [
  {
    key: 'orders.read',
    module: 'Заказы',
    label: 'Просмотр заказов',
    description: 'Чтение списка заказов, карточек заказов и подписка на SSE-ленту в рамках разрешённых филиалов.',
  },
  {
    key: 'orders.update_status',
    module: 'Заказы',
    label: 'Смена статуса заказа',
    description: 'Перевод заказов по статусам (новый → готовится → в доставке → выполнен).',
  },
  {
    key: 'orders.cancel',
    module: 'Заказы',
    label: 'Отмена заказов',
    description: 'Отмена активного заказа с указанием причины.',
    sensitive: true,
  },
  {
    key: 'orders.transfer',
    module: 'Заказы',
    label: 'Передача заказа между филиалами',
    description: 'Перенос заказа на другой филиал сети.',
    sensitive: true,
  },
  {
    key: 'orders.refund',
    module: 'Финансы и возвраты',
    label: 'Оформление возвратов',
    description: 'Возврат средств по заказу (в пределах лимита роли или с согласованием).',
    sensitive: true,
  },
  {
    key: 'orders.refund_approve',
    module: 'Финансы и возвраты',
    label: 'Согласование возвратов сверх лимита',
    description: 'Право выполнять и одобрять возвраты выше лимита без дополнительного подтверждения.',
    sensitive: true,
  },
  {
    key: 'orders.export',
    module: 'Финансы и возвраты',
    label: 'Экспорт заказов (CSV)',
    description: 'Выгрузка реестра заказов в CSV в рамках своего branch scope.',
    sensitive: true,
  },
  {
    key: 'finance.read_totals',
    module: 'Финансы и возвраты',
    label: 'Просмотр финансовых сумм и чеков',
    description: 'Доступ к суммам заказов, скидкам, промокодам, платёжным сессиям и среднему чеку CRM. Без этого права суммы физически вырезаются из JSON.',
    sensitive: true,
  },
  {
    key: 'catalog.read',
    module: 'Меню и каталог',
    label: 'Просмотр меню',
    description: 'Просмотр категорий, блюд и модификаторов.',
  },
  {
    key: 'catalog.edit_branch_stock',
    module: 'Меню и каталог',
    label: 'Стоп-лист своего филиала',
    description: 'Включение и отключение наличия блюд (branchOverrides) строго в своих филиалах.',
  },
  {
    key: 'catalog.edit_global',
    module: 'Меню и каталог',
    label: 'Глобальное редактирование меню и цен',
    description: 'Создание/удаление блюд, категорий, модификаторов и изменение базовых цен сети.',
    sensitive: true,
  },
  {
    key: 'branches.read',
    module: 'Филиалы и логистика',
    label: 'Просмотр филиалов',
    description: 'Просмотр списка и параметров филиалов в пределах своего доступа.',
  },
  {
    key: 'branches.edit_local',
    module: 'Филиалы и логистика',
    label: 'Локальные настройки филиала',
    description: 'Изменение статуса загрузки, времени готовки и графика своего филиала.',
  },
  {
    key: 'branches.edit_global',
    module: 'Филиалы и логистика',
    label: 'Управление всеми филиалами и зонами',
    description: 'Создание филиалов, изменение геозон доставки и глобальной логистики.',
    sensitive: true,
  },
  {
    key: 'branches.scope_all',
    module: 'Филиалы и логистика',
    label: 'Сквозной доступ ко всем филиалам сети',
    description: 'Отключает жёсткую изоляцию по branchIds — разрешает работу по всем филиалам.',
    sensitive: true,
  },
  {
    key: 'marketing.manage',
    module: 'Маркетинг и лояльность',
    label: 'Акции, промокоды и рассылки',
    description: 'Создание акций, промокодов и маркетинговых кампаний.',
  },
  {
    key: 'cms.manage',
    module: 'Контент и витрина',
    label: 'Страницы CMS и загрузка медиа',
    description: 'Редактирование страниц, отзывов гостей и загрузка изображений.',
  },
  {
    key: 'storefront.manage',
    module: 'Контент и витрина',
    label: 'Настройки бренда и витрины',
    description: 'Редактирование темы, логотипов и настроек сайта.',
  },
  {
    key: 'icons.manage',
    module: 'Контент и витрина',
    label: 'Реестр иконок',
    description: 'Управление пресетами и пользовательскими SVG-иконками.',
  },
  {
    key: 'crm.read',
    module: 'Клиенты CRM',
    label: 'Просмотр базы клиентов',
    description: 'Просмотр карточек гостей в пределах доступных филиалов.',
  },
  {
    key: 'crm.read_notes',
    module: 'Клиенты CRM',
    label: 'Просмотр служебных заметок CRM',
    description: 'Чтение внутренних комментариев операторов в карточках гостей.',
  },
  {
    key: 'crm.manage_bonuses',
    module: 'Клиенты CRM',
    label: 'Корректировка бонусов гостей',
    description: 'Ручное начисление или списание бонусных баллов.',
    sensitive: true,
  },
  {
    key: 'ai.use',
    module: 'ИИ-инструменты',
    label: 'Генератор описаний и акций (ИИ)',
    description: 'Использование серверного ИИ-ассистента для описаний блюд и текстов.',
  },
  {
    key: 'integrations.manage',
    module: 'Интеграции и API',
    label: 'Интеграции, платежи и Telegram',
    description: 'Настройка ЮKassa, Т-Банка, SMS.ru, Telegram-бота, iiko/Frontpad и вебхуков.',
    sensitive: true,
  },
  {
    key: 'analytics.read',
    module: 'Аналитика',
    label: 'Сводная аналитика и отчёты',
    description: 'Доступ к дашборду аналитики и KPI в рамках своего branch scope.',
  },
  {
    key: 'team.read',
    module: 'Команда и безопасность',
    label: 'Просмотр сотрудников и журнала',
    description: 'Просмотр списка сотрудников и журнала аудита.',
  },
  {
    key: 'team.manage',
    module: 'Команда и безопасность',
    label: 'Управление сотрудниками и приглашениями',
    description: 'Создание, приглашение, редактирование и деактивация сотрудников.',
    sensitive: true,
  },
  {
    key: 'rbac.manage',
    module: 'Команда и безопасность',
    label: 'Конструктор ролей и симулятор прав',
    description: 'Создание кастомных ролей, настройка матрицы прав и индивидуальных исключений.',
    sensitive: true,
  },
  {
    key: 'security.manage',
    module: 'Команда и безопасность',
    label: 'Политики безопасности, 2FA, сессии и защита API',
    description: 'Управление сессиями персонала, rate limits, SSRF-защитой и журналом аномалий.',
    sensitive: true,
  },
  {
    key: 'ops.super_admin',
    module: 'Инфраструктура (Super Admin)',
    label: 'Инфраструктура, Vault, БД, воркеры и лицензия',
    description: 'Доступ к Secret Vault, бэкапам PostgreSQL, очереди задач, OpenAPI и Super Admin.',
    sensitive: true,
  },
];

export const ALL_PERMISSION_KEYS: PermissionKey[] = PERMISSION_CATALOG.map((p) => p.key);
const PERMISSION_SET = new Set<string>(ALL_PERMISSION_KEYS);

export function isValidPermissionKey(key: string): key is PermissionKey {
  return PERMISSION_SET.has(key);
}

export const SYSTEM_ROLE_IDS = {
  SUPER_ADMIN: 'role_super_admin',
  OWNER: 'role_owner',
  BRANCH_MANAGER: 'role_branch_manager',
  KITCHEN_COOK: 'role_kitchen_cook',
  COURIER: 'role_courier',
} as const;

interface SystemRoleSeed {
  id: string;
  slug: string;
  name: string;
  description: string;
  branchScoped: boolean;
  permissions: PermissionKey[];
  limits: RbacRoleLimits;
}

const SYSTEM_ROLES_SEED: SystemRoleSeed[] = [
  {
    id: SYSTEM_ROLE_IDS.SUPER_ADMIN,
    slug: 'super_admin',
    name: 'Суперадмин платформы',
    description: 'Полный сквозной доступ ко всем модулям, филиалам, Secret Vault и инфраструктуре.',
    branchScoped: false,
    permissions: [...ALL_PERMISSION_KEYS],
    limits: {
      maxRefundWithoutApproval: 1_000_000,
      maxBonusAdjustWithoutApproval: 500_000,
    },
  },
  {
    id: SYSTEM_ROLE_IDS.OWNER,
    slug: 'owner',
    name: 'Владелец сети',
    description: 'Полное управление ресторанами, меню, финансами, командой, ролями и защитой API.',
    branchScoped: false,
    permissions: ALL_PERMISSION_KEYS.filter((k) => k !== 'ops.super_admin'),
    limits: {
      maxRefundWithoutApproval: 100_000,
      maxBonusAdjustWithoutApproval: 50_000,
    },
  },
  {
    id: SYSTEM_ROLE_IDS.BRANCH_MANAGER,
    slug: 'branch_manager',
    name: 'Менеджер филиала',
    description: 'Операционное управление заказами, локальным стоп-листом и графиком строго в своих филиалах.',
    branchScoped: true,
    permissions: [
      'orders.read',
      'orders.update_status',
      'orders.cancel',
      'orders.transfer',
      'orders.refund',
      'orders.export',
      'finance.read_totals',
      'catalog.read',
      'catalog.edit_branch_stock',
      'branches.read',
      'branches.edit_local',
      'crm.read',
      'crm.read_notes',
      'analytics.read',
    ],
    limits: {
      maxRefundWithoutApproval: 2_500,
      maxBonusAdjustWithoutApproval: 500,
    },
  },
  {
    id: SYSTEM_ROLE_IDS.KITCHEN_COOK,
    slug: 'kitchen_cook',
    name: 'Повар кухни (KDS)',
    description: 'Просмотр состава заказов и смена статусов готовки в своём филиале без доступа к финансовым суммам и возвратам.',
    branchScoped: true,
    permissions: [
      'orders.read',
      'orders.update_status',
      'catalog.read',
      'catalog.edit_branch_stock',
      'branches.read',
    ],
    limits: {
      maxRefundWithoutApproval: 0,
      maxBonusAdjustWithoutApproval: 0,
    },
  },
  {
    id: SYSTEM_ROLE_IDS.COURIER,
    slug: 'courier',
    name: 'Курьер доставки',
    description: 'Просмотр заказов доставки и обновление статуса доставки в своём филиале без финансовых итогов и возвратов.',
    branchScoped: true,
    permissions: [
      'orders.read',
      'orders.update_status',
      'branches.read',
    ],
    limits: {
      maxRefundWithoutApproval: 0,
      maxBonusAdjustWithoutApproval: 0,
    },
  },
];

export function defaultSystemRoleIdForBaseRole(role: UserRole): string {
  switch (role) {
    case 'SUPER_ADMIN':
      return SYSTEM_ROLE_IDS.SUPER_ADMIN;
    case 'OWNER':
      return SYSTEM_ROLE_IDS.OWNER;
    case 'BRANCH_MANAGER':
    default:
      return SYSTEM_ROLE_IDS.BRANCH_MANAGER;
  }
}

function parseJsonArray<T>(raw: string | null | undefined, fallback: T[]): T[] {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : fallback;
  } catch {
    return fallback;
  }
}

function parseLimits(raw: string | null | undefined): RbacRoleLimits {
  const defaults: RbacRoleLimits = {
    maxRefundWithoutApproval: 0,
    maxBonusAdjustWithoutApproval: 0,
  };
  if (!raw) return defaults;
  try {
    const parsed = JSON.parse(raw) as Partial<RbacRoleLimits>;
    return {
      maxRefundWithoutApproval:
        typeof parsed.maxRefundWithoutApproval === 'number' && parsed.maxRefundWithoutApproval >= 0
          ? parsed.maxRefundWithoutApproval
          : 0,
      maxBonusAdjustWithoutApproval:
        typeof parsed.maxBonusAdjustWithoutApproval === 'number' && parsed.maxBonusAdjustWithoutApproval >= 0
          ? parsed.maxBonusAdjustWithoutApproval
          : 0,
    };
  } catch {
    return defaults;
  }
}

function toIso(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  return typeof val === 'string' && val ? val : new Date().toISOString();
}

function mapRoleRow(row: Record<string, unknown>): RbacRoleRecord {
  const rawPerms = parseJsonArray<string>(String(row.permissions_json ?? '[]'), []);
  const permissions = rawPerms.filter(isValidPermissionKey);
  return {
    id: String(row.id),
    slug: String(row.slug),
    name: String(row.name),
    description: String(row.description ?? ''),
    isSystem: Number(row.is_system ?? 0) === 1,
    branchScoped: Number(row.branch_scoped ?? 1) === 1,
    permissions,
    limits: parseLimits(String(row.limits_json ?? '{}')),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapOverrideRow(row: Record<string, unknown>): RbacUserOverrideRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    permissionKey: String(row.permission_key) as PermissionKey,
    effect: row.effect === 'deny' ? 'deny' : 'allow',
    reason: String(row.reason ?? ''),
    expiresAtMs: row.expires_at_ms === null || row.expires_at_ms === undefined ? null : Number(row.expires_at_ms),
    createdBy: String(row.created_by ?? 'system'),
    createdAt: toIso(row.created_at),
  };
}

/**
 * Ensures all 5 built-in system roles exist in `rbac_roles` (idempotent).
 */
export async function ensureSystemRbacRoles(db: PgDatabase): Promise<void> {
  for (const seed of SYSTEM_ROLES_SEED) {
    await db.query(
      `INSERT INTO rbac_roles (id, slug, name, description, is_system, branch_scoped, permissions_json, limits_json)
       VALUES ($1, $2, $3, $4, 1, $5, $6, $7)
       ON CONFLICT (id) DO NOTHING`,
      [
        seed.id,
        seed.slug,
        seed.name,
        seed.description,
        seed.branchScoped ? 1 : 0,
        JSON.stringify(seed.permissions),
        JSON.stringify(seed.limits),
      ],
    );
  }
}

export async function listRbacRoles(db: PgDatabase): Promise<RbacRoleRecord[]> {
  await ensureSystemRbacRoles(db);
  const res = await db.query<Record<string, unknown>>(
    'SELECT * FROM rbac_roles ORDER BY is_system DESC, created_at ASC, name ASC',
  );
  return res.rows.map(mapRoleRow);
}

export async function getRbacRoleById(db: PgDatabase, roleId: string): Promise<RbacRoleRecord | null> {
  await ensureSystemRbacRoles(db);
  const row = await db.queryOne<Record<string, unknown>>('SELECT * FROM rbac_roles WHERE id = $1', [roleId]);
  return row ? mapRoleRow(row) : null;
}

export async function createRbacRole(
  db: PgDatabase,
  input: {
    name: string;
    slug?: string;
    description?: string;
    branchScoped: boolean;
    permissions: PermissionKey[];
    limits?: Partial<RbacRoleLimits>;
  },
): Promise<RbacRoleRecord> {
  await ensureSystemRbacRoles(db);
  const id = `role_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const rawSlug = (input.slug || input.name)
    .toLowerCase()
    .replace(/[^a-z0-9а-яё_-]+/gi, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  const slug = rawSlug ? `${rawSlug}_${id.slice(-4)}` : id;
  const uniquePermissions = Array.from(new Set(input.permissions.filter(isValidPermissionKey)));
  const limits: RbacRoleLimits = {
    maxRefundWithoutApproval: Math.max(0, Number(input.limits?.maxRefundWithoutApproval ?? 0)),
    maxBonusAdjustWithoutApproval: Math.max(0, Number(input.limits?.maxBonusAdjustWithoutApproval ?? 0)),
  };

  await db.query(
    `INSERT INTO rbac_roles (id, slug, name, description, is_system, branch_scoped, permissions_json, limits_json, created_at, updated_at)
     VALUES ($1, $2, $3, $4, 0, $5, $6, $7, NOW(), NOW())`,
    [
      id,
      slug,
      input.name.trim(),
      (input.description ?? '').trim(),
      input.branchScoped ? 1 : 0,
      JSON.stringify(uniquePermissions),
      JSON.stringify(limits),
    ],
  );
  const created = await getRbacRoleById(db, id);
  if (!created) throw new Error('Не удалось создать роль RBAC.');
  return created;
}

export async function updateRbacRole(
  db: PgDatabase,
  roleId: string,
  patch: {
    name?: string;
    description?: string;
    branchScoped?: boolean;
    permissions?: PermissionKey[];
    limits?: Partial<RbacRoleLimits>;
  },
): Promise<RbacRoleRecord | null> {
  const existing = await getRbacRoleById(db, roleId);
  if (!existing) return null;

  // Protect SUPER_ADMIN from losing ops.super_admin / rbac.manage lockout
  let nextPermissions = patch.permissions
    ? Array.from(new Set(patch.permissions.filter(isValidPermissionKey)))
    : existing.permissions;
  if (existing.id === SYSTEM_ROLE_IDS.SUPER_ADMIN) {
    const required = new Set<PermissionKey>([
      ...nextPermissions,
      'ops.super_admin',
      'rbac.manage',
      'security.manage',
      'branches.scope_all',
    ]);
    nextPermissions = Array.from(required);
  }

  const nextLimits: RbacRoleLimits = {
    maxRefundWithoutApproval:
      patch.limits?.maxRefundWithoutApproval !== undefined
        ? Math.max(0, Number(patch.limits.maxRefundWithoutApproval))
        : existing.limits.maxRefundWithoutApproval,
    maxBonusAdjustWithoutApproval:
      patch.limits?.maxBonusAdjustWithoutApproval !== undefined
        ? Math.max(0, Number(patch.limits.maxBonusAdjustWithoutApproval))
        : existing.limits.maxBonusAdjustWithoutApproval,
  };

  const nextBranchScoped =
    existing.id === SYSTEM_ROLE_IDS.SUPER_ADMIN
      ? false
      : patch.branchScoped !== undefined
        ? patch.branchScoped
        : existing.branchScoped;

  await db.query(
    `UPDATE rbac_roles
     SET name = $2,
         description = $3,
         branch_scoped = $4,
         permissions_json = $5,
         limits_json = $6,
         updated_at = NOW()
     WHERE id = $1`,
    [
      roleId,
      patch.name?.trim() || existing.name,
      patch.description !== undefined ? patch.description.trim() : existing.description,
      nextBranchScoped ? 1 : 0,
      JSON.stringify(nextPermissions),
      JSON.stringify(nextLimits),
    ],
  );
  return getRbacRoleById(db, roleId);
}

export async function deleteRbacRole(db: PgDatabase, roleId: string): Promise<{ deleted: boolean; error?: string }> {
  const existing = await getRbacRoleById(db, roleId);
  if (!existing) return { deleted: false, error: 'Роль не найдена.' };
  if (existing.isSystem) {
    return { deleted: false, error: 'Системную роль нельзя удалить — вы можете изменить её права или создать кастомную.' };
  }
  await db.query('DELETE FROM rbac_roles WHERE id = $1', [roleId]);
  return { deleted: true };
}

export async function setUserRbacRoles(
  db: PgDatabase,
  userId: string,
  roleIds: string[],
  assignedBy: string,
  expiresAtMs: number | null = null,
): Promise<string[]> {
  await ensureSystemRbacRoles(db);
  const uniqueIds = Array.from(new Set(roleIds.filter(Boolean)));
  const validRoles: string[] = [];
  for (const rid of uniqueIds) {
    const exists = await db.queryOne<{ id: string }>('SELECT id FROM rbac_roles WHERE id = $1', [rid]);
    if (exists) validRoles.push(exists.id);
  }

  await db.transaction(async (tx) => {
    await tx.query('DELETE FROM rbac_user_roles WHERE user_id = $1', [userId]);
    for (const rid of validRoles) {
      await tx.query(
        `INSERT INTO rbac_user_roles (user_id, role_id, assigned_by, expires_at_ms, created_at)
         VALUES ($1, $2, $3, $4, NOW())`,
        [userId, rid, assignedBy, expiresAtMs],
      );
    }
  });
  return validRoles;
}

export async function addUserPermissionOverride(
  db: PgDatabase,
  input: {
    userId: string;
    permissionKey: PermissionKey;
    effect: 'allow' | 'deny';
    reason?: string;
    expiresAtMs?: number | null;
    createdBy: string;
  },
): Promise<RbacUserOverrideRecord> {
  const id = `ov-${crypto.randomUUID().slice(0, 12)}`;
  await db.query(
    `INSERT INTO rbac_user_overrides (id, user_id, permission_key, effect, reason, expires_at_ms, created_by, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
    [
      id,
      input.userId,
      input.permissionKey,
      input.effect,
      (input.reason ?? '').trim(),
      input.expiresAtMs ?? null,
      input.createdBy,
    ],
  );
  const row = await db.queryOne<Record<string, unknown>>('SELECT * FROM rbac_user_overrides WHERE id = $1', [id]);
  if (!row) throw new Error('Не удалось сохранить индивидуальное правило доступа.');
  return mapOverrideRow(row);
}

export async function deleteUserPermissionOverride(db: PgDatabase, overrideId: string): Promise<boolean> {
  const res = await db.query('DELETE FROM rbac_user_overrides WHERE id = $1', [overrideId]);
  return (res.rowCount ?? 0) > 0;
}

export interface EffectiveAccessContext {
  userId: string;
  baseRole: UserRole;
  branchIds: string[];
  roles: RbacRoleRecord[];
  permissions: Set<PermissionKey>;
  deniedPermissions: Set<PermissionKey>;
  overrides: RbacUserOverrideRecord[];
  branchScoped: boolean;
  limits: RbacRoleLimits;
}

/**
 * Resolves a principal's effective RBAC permissions from:
 * 1) explicit active `rbac_user_roles` (or default system role mapped from `baseRole` when none assigned)
 * 2) active `rbac_user_overrides` where explicit `deny` ALWAYS takes precedence over `allow`
 */
export async function resolveEffectiveAccess(
  db: PgDatabase,
  principal: { userId: string; role: UserRole; branchIds: string[] },
): Promise<EffectiveAccessContext> {
  await ensureSystemRbacRoles(db);
  const nowMs = Date.now();

  const assignedRes = await db.query<Record<string, unknown>>(
    `SELECT r.*
     FROM rbac_user_roles ur
     JOIN rbac_roles r ON r.id = ur.role_id
     WHERE ur.user_id = $1 AND (ur.expires_at_ms IS NULL OR ur.expires_at_ms > $2)
     ORDER BY r.is_system DESC, r.name ASC`,
    [principal.userId, nowMs],
  );

  let roles = assignedRes.rows.map(mapRoleRow);
  if (roles.length === 0) {
    const fallbackId = defaultSystemRoleIdForBaseRole(principal.role);
    const fallbackRole = await getRbacRoleById(db, fallbackId);
    if (fallbackRole) {
      roles = [fallbackRole];
    }
  }

  const overridesRes = await db.query<Record<string, unknown>>(
    `SELECT *
     FROM rbac_user_overrides
     WHERE user_id = $1 AND (expires_at_ms IS NULL OR expires_at_ms > $2)
     ORDER BY created_at DESC`,
    [principal.userId, nowMs],
  );
  const overrides = overridesRes.rows.map(mapOverrideRow);

  const permissions = new Set<PermissionKey>();
  const deniedPermissions = new Set<PermissionKey>();
  let maxRefund = 0;
  let maxBonus = 0;
  let hasGlobalScopeRole = false;

  for (const role of roles) {
    for (const p of role.permissions) {
      permissions.add(p);
    }
    if (!role.branchScoped || role.permissions.includes('branches.scope_all')) {
      hasGlobalScopeRole = true;
    }
    if (role.limits.maxRefundWithoutApproval > maxRefund) {
      maxRefund = role.limits.maxRefundWithoutApproval;
    }
    if (role.limits.maxBonusAdjustWithoutApproval > maxBonus) {
      maxBonus = role.limits.maxBonusAdjustWithoutApproval;
    }
  }

  // Apply explicit allow overrides first
  for (const ov of overrides) {
    if (ov.effect === 'allow' && isValidPermissionKey(ov.permissionKey)) {
      permissions.add(ov.permissionKey);
    }
  }

  // Apply explicit deny overrides last — DENY ALWAYS WINS
  for (const ov of overrides) {
    if (ov.effect === 'deny' && isValidPermissionKey(ov.permissionKey)) {
      deniedPermissions.add(ov.permissionKey);
      permissions.delete(ov.permissionKey);
    }
  }

  if (deniedPermissions.has('branches.scope_all')) {
    hasGlobalScopeRole = false;
  } else if (permissions.has('branches.scope_all')) {
    hasGlobalScopeRole = true;
  }

  return {
    userId: principal.userId,
    baseRole: principal.role,
    branchIds: [...principal.branchIds],
    roles,
    permissions,
    deniedPermissions,
    overrides,
    branchScoped: !hasGlobalScopeRole,
    limits: {
      maxRefundWithoutApproval: maxRefund,
      maxBonusAdjustWithoutApproval: maxBonus,
    },
  };
}

export function hasEffectivePermission(access: EffectiveAccessContext, key: PermissionKey): boolean {
  return access.permissions.has(key) && !access.deniedPermissions.has(key);
}

/**
 * ARC-158: Enforces Branch Scope isolation.
 * - Global principals (`!access.branchScoped`) may query all branches or a specific `requestedBranchId`.
 * - Branch-scoped principals may ONLY access their own `access.branchIds`; requesting a foreign `requestedBranchId`
 *   returns `{ ok: false, forbiddenBranchId }` so callers respond with `403 BRANCH_SCOPE_DENIED`.
 */
export function resolveAuthorizedBranchScope(
  access: EffectiveAccessContext,
  requestedBranchId?: string | null,
):
  | { ok: true; scoped: boolean; branchIds: string[] | null }
  | { ok: false; forbiddenBranchId: string } {
  const reqBranch = requestedBranchId?.trim() || null;

  if (!access.branchScoped) {
    return {
      ok: true,
      scoped: Boolean(reqBranch),
      branchIds: reqBranch ? [reqBranch] : null,
    };
  }

  if (reqBranch) {
    if (!access.branchIds.includes(reqBranch)) {
      return { ok: false, forbiddenBranchId: reqBranch };
    }
    return { ok: true, scoped: true, branchIds: [reqBranch] };
  }

  return {
    ok: true,
    scoped: true,
    branchIds: [...access.branchIds],
  };
}

export function canAccessBranch(access: EffectiveAccessContext, branchId: string): boolean {
  if (!access.branchScoped) return true;
  return access.branchIds.includes(branchId);
}

/**
 * ARC-157: Field-level projection for Order objects.
 * Physically omits financial fields (`subtotal`, `discount`, `deliveryFee`, `bonusSpent`, `total`,
 * `paymentSession`, `promoCode`, `operatorNote`) when principal lacks `finance.read_totals`.
 */
export function projectOrderForAccess(order: Order, access: EffectiveAccessContext): Order {
  if (hasEffectivePermission(access, 'finance.read_totals')) {
    return order;
  }
  const clone = { ...order } as Record<string, unknown>;
  delete clone.subtotal;
  delete clone.discount;
  delete clone.discountAmount;
  delete clone.deliveryFee;
  delete clone.bonusSpent;
  delete clone.total;
  delete clone.paymentSession;
  delete clone.promoCode;
  delete clone.operatorNote;
  if (Array.isArray(order.items)) {
    clone.items = order.items.map((item) => {
      const itemClone = { ...item } as Record<string, unknown>;
      delete itemClone.unitPrice;
      delete itemClone.totalPrice;
      return itemClone;
    });
  }
  return clone as unknown as Order;
}

/**
 * ARC-157: Field-level projection for Customer objects.
 * Strips financial totals when lacking `finance.read_totals`, and operator notes when lacking `crm.read_notes`.
 */
export function projectCustomerForAccess(customer: Customer, access: EffectiveAccessContext): Customer {
  const canFinance = hasEffectivePermission(access, 'finance.read_totals');
  const canNotes = hasEffectivePermission(access, 'crm.read_notes');
  if (canFinance && canNotes) {
    return customer;
  }
  const clone = { ...customer } as Record<string, unknown>;
  if (!canFinance) {
    delete clone.totalSpent;
    delete clone.avgCheck;
    delete clone.bonusBalance;
  }
  if (!canNotes) {
    delete clone.operatorNote;
    delete clone.blacklistReason;
  }
  return clone as unknown as Customer;
}

/**
 * Permission Simulator & Runtime Decision Engine (`ARC-157` / `ARC-158`).
 */
export async function simulateUserPermission(
  db: PgDatabase,
  params: {
    userId: string;
    permissionKey: PermissionKey;
    branchId?: string | null;
    amount?: number | null;
  },
): Promise<PermissionSimulationResult | null> {
  const userRow = await db.queryOne<Record<string, unknown>>(
    'SELECT id, name, role, branch_ids_json, active, archived_at FROM users WHERE id = $1',
    [params.userId],
  );
  if (!userRow) return null;

  const branchIds = parseJsonArray<string>(String(userRow.branch_ids_json ?? '[]'), []);
  const active = Number(userRow.active ?? 0) === 1 && !userRow.archived_at;
  const access = await resolveEffectiveAccess(db, {
    userId: String(userRow.id),
    role: String(userRow.role) as UserRole,
    branchIds,
  });

  const matchedRoles = access.roles
    .filter((r) => r.permissions.includes(params.permissionKey))
    .map((r) => r.name);
  const denyOv = access.overrides.find(
    (o) => o.permissionKey === params.permissionKey && o.effect === 'deny',
  );
  const allowOv = access.overrides.find(
    (o) => o.permissionKey === params.permissionKey && o.effect === 'allow',
  );

  const baseResult = {
    userId: String(userRow.id),
    userName: String(userRow.name),
    permissionKey: params.permissionKey,
    branchId: params.branchId?.trim() || null,
    amount: typeof params.amount === 'number' && Number.isFinite(params.amount) ? params.amount : null,
    matchedRoles,
    matchedOverride: denyOv ?? allowOv ?? null,
    branchScoped: access.branchScoped,
    allowedBranchIds: access.branchIds,
    effectiveLimits: access.limits,
  };

  if (!active) {
    return {
      ...baseResult,
      allowed: false,
      reasonCode: 'USER_INACTIVE',
      explanation: 'Учётная запись сотрудника деактивирована или архивирована.',
    };
  }

  if (denyOv) {
    return {
      ...baseResult,
      allowed: false,
      reasonCode: 'DENIED_BY_OVERRIDE',
      explanation: `Запрещено индивидуальным правилом DENY (${denyOv.reason || 'без указания причины'}). Правило запрета имеет приоритет над ролями.`,
    };
  }

  if (!hasEffectivePermission(access, params.permissionKey)) {
    return {
      ...baseResult,
      allowed: false,
      reasonCode: 'MISSING_PERMISSION',
      explanation: `Ни одна из активных ролей (${access.roles.map((r) => r.name).join(', ') || 'нет'}) не выдаёт право "${params.permissionKey}".`,
    };
  }

  if (baseResult.branchId && !canAccessBranch(access, baseResult.branchId)) {
    return {
      ...baseResult,
      allowed: false,
      reasonCode: 'BRANCH_SCOPE_DENIED',
      explanation: `Изоляция Branch Scope: сотрудник привязан к филиалам [${access.branchIds.join(', ') || 'не назначены'}] и не имеет доступа к филиалу "${baseResult.branchId}".`,
    };
  }

  // Check financial approval limits
  if (
    params.permissionKey === 'orders.refund' &&
    baseResult.amount !== null &&
    baseResult.amount > access.limits.maxRefundWithoutApproval &&
    !hasEffectivePermission(access, 'orders.refund_approve')
  ) {
    return {
      ...baseResult,
      allowed: false,
      reasonCode: 'APPROVAL_REQUIRED',
      explanation: `Сумма возврата ${baseResult.amount.toLocaleString('ru-RU')} ₽ превышает лимит роли (${access.limits.maxRefundWithoutApproval.toLocaleString('ru-RU')} ₽). Требуется согласование руководителя.`,
    };
  }

  if (
    params.permissionKey === 'crm.manage_bonuses' &&
    baseResult.amount !== null &&
    Math.abs(baseResult.amount) > access.limits.maxBonusAdjustWithoutApproval &&
    !hasEffectivePermission(access, 'orders.refund_approve')
  ) {
    return {
      ...baseResult,
      allowed: false,
      reasonCode: 'APPROVAL_REQUIRED',
      explanation: `Корректировка бонусов (${Math.abs(baseResult.amount).toLocaleString('ru-RU')}) превышает лимит роли (${access.limits.maxBonusAdjustWithoutApproval.toLocaleString('ru-RU')}).`,
    };
  }

  const sourceDesc = allowOv
    ? `индивидуальным правилом ALLOW (${allowOv.reason || 'вручную'})`
    : `ролями: ${matchedRoles.join(', ')}`;
  return {
    ...baseResult,
    allowed: true,
    reasonCode: 'ALLOWED',
    explanation: `Доступ разрешён (${sourceDesc})${
      access.branchScoped ? ` в рамках филиалов [${access.branchIds.join(', ')}]` : ' по всей сети'
    }.`,
  };
}

export async function createApprovalRequest(
  db: PgDatabase,
  input: {
    userId: string;
    actionKey: string;
    resourceType: string;
    resourceId: string;
    branchId?: string | null;
    amount: number;
    payload?: Record<string, unknown>;
  },
): Promise<RbacApprovalRequestView> {
  const id = `appr-${crypto.randomUUID().slice(0, 12)}`;
  await db.query(
    `INSERT INTO rbac_approval_requests
       (id, user_id, action_key, resource_type, resource_id, branch_id, amount, status, payload_json, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8, NOW())`,
    [
      id,
      input.userId,
      input.actionKey,
      input.resourceType,
      input.resourceId,
      input.branchId ?? null,
      Math.max(0, Number(input.amount)),
      JSON.stringify(input.payload ?? {}),
    ],
  );
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM rbac_approval_requests WHERE id = $1',
    [id],
  );
  return {
    id,
    userId: input.userId,
    actionKey: input.actionKey,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    branchId: input.branchId ?? null,
    amount: Number(row?.amount ?? input.amount),
    status: 'pending',
    decidedBy: null,
    createdAt: toIso(row?.created_at),
    decidedAt: null,
  };
}

export async function getRbacCatalogSnapshot(db: PgDatabase): Promise<RbacCatalogPayload> {
  const roles = await listRbacRoles(db);
  const usersRes = await db.query<Record<string, unknown>>(
    'SELECT id, email, name, role, branch_ids_json, active, archived_at FROM users ORDER BY created_at ASC',
  );
  const assignedRes = await db.query<{ user_id: string; role_id: string; expires_at_ms: string | number | null }>(
    'SELECT user_id, role_id, expires_at_ms FROM rbac_user_roles',
  );
  const nowMs = Date.now();
  const assignedMap = new Map<string, string[]>();
  for (const row of assignedRes.rows) {
    if (row.expires_at_ms !== null && Number(row.expires_at_ms) <= nowMs) continue;
    const list = assignedMap.get(row.user_id) ?? [];
    list.push(row.role_id);
    assignedMap.set(row.user_id, list);
  }

  const users: RbacUserAccessSummary[] = [];
  for (const u of usersRes.rows) {
    const userId = String(u.id);
    const baseRole = String(u.role) as UserRole;
    const branchIds = parseJsonArray<string>(String(u.branch_ids_json ?? '[]'), []);
    const active = Number(u.active ?? 0) === 1 && !u.archived_at;
    const access = await resolveEffectiveAccess(db, { userId, role: baseRole, branchIds });
    users.push({
      userId,
      email: String(u.email),
      name: String(u.name),
      baseRole,
      branchIds,
      active,
      assignedRoleIds: assignedMap.get(userId) ?? [],
      effectiveRoleIds: access.roles.map((r) => r.id),
      effectiveRoleNames: access.roles.map((r) => r.name),
      branchScoped: access.branchScoped,
      effectivePermissions: Array.from(access.permissions),
      limits: access.limits,
      overrides: access.overrides,
    });
  }

  const approvalsRes = await db.query<Record<string, unknown>>(
    'SELECT * FROM rbac_approval_requests ORDER BY created_at DESC LIMIT 50',
  );
  const approvalRequests: RbacApprovalRequestView[] = approvalsRes.rows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    actionKey: String(r.action_key),
    resourceType: String(r.resource_type),
    resourceId: String(r.resource_id),
    branchId: r.branch_id ? String(r.branch_id) : null,
    amount: Number(r.amount ?? 0),
    status: (r.status === 'approved' || r.status === 'rejected' ? r.status : 'pending') as
      | 'pending'
      | 'approved'
      | 'rejected',
    decidedBy: r.decided_by ? String(r.decided_by) : null,
    createdAt: toIso(r.created_at),
    decidedAt: r.decided_at ? toIso(r.decided_at) : null,
  }));

  return {
    permissions: PERMISSION_CATALOG,
    roles,
    users,
    approvalRequests,
  };
}
