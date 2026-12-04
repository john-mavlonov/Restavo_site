import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import type { DatabaseSync } from 'node:sqlite';
import type {
  CustomSvgIconRecord,
  IconAreaId,
  IconBundleEntry,
  IconBundleResponse,
  IconCatalogSearchItem,
  IconDiagnosticsIssue,
  IconDiagnosticsReport,
  IconExportPayload,
  IconItemOverride,
  IconLibraryCoverage,
  IconLibraryId,
  IconRevisionRecord,
  IconScopeOverride,
  IconSectionId,
  IconSemanticId,
  IconStyleId,
  IconSystemConfig,
  SanitizedSvgData,
} from '../types/icons.ts';
import {
  buildStyleCandidates,
  DEFAULT_ICON_SYSTEM_CONFIG,
  getStyleOption,
  ICON_LIBRARIES,
  ICON_LIBRARY_IDS,
  isStrokeWidthSupported,
} from '../icons/libraryRegistry.ts';
import {
  LIBRARY_PREVIEW_SAMPLE_IDS,
  RU_TO_EN_ICON_KEYWORDS,
  SEMANTIC_ICON_IDS,
  SEMANTIC_ICON_REGISTRY,
} from '../icons/semanticRegistry.ts';
import { getBuiltinFallbackSvg } from '../icons/builtinFallbacks.ts';
import { parseIconifyBodyToAst, sanitizeCustomSvg } from './svgSanitizer.ts';

interface IconifyJsonCollection {
  prefix: string;
  width?: number;
  height?: number;
  icons: Record<string, { body: string; width?: number; height?: number; left?: number; top?: number }>;
  aliases?: Record<string, { parent: string; hFlip?: boolean; vFlip?: boolean; rotate?: number }>;
}

const nodeRequire = createRequire(process.cwd() + '/package.json');
const collectionCache = new Map<IconLibraryId, IconifyJsonCollection>();
const astCache = new Map<string, SanitizedSvgData>();
const MAX_AST_CACHE_ENTRIES = 6000;

export function getIconifyCollection(library: IconLibraryId): IconifyJsonCollection | null {
  const cached = collectionCache.get(library);
  if (cached) return cached;
  if (!ICON_LIBRARY_IDS.includes(library)) return null;
  try {
    const loaded = nodeRequire(`@iconify-json/${library}/icons.json`) as IconifyJsonCollection;
    collectionCache.set(library, loaded);
    return loaded;
  } catch {
    return null;
  }
}

export function getLoadedIconLibraries(): IconLibraryId[] {
  return Array.from(collectionCache.keys());
}

/**
 * Resolves an exact icon name inside an Iconify collection with cycle protection for aliases.
 */
export function resolveIconifyGlyph(
  library: IconLibraryId,
  iconName: string,
): SanitizedSvgData | null {
  const cacheKey = `${library}:${iconName}`;
  const cachedAst = astCache.get(cacheKey);
  if (cachedAst) return cachedAst;

  const col = getIconifyCollection(library);
  if (!col) return null;

  let currentName = iconName;
  const visited = new Set<string>();

  for (let depth = 0; depth < 8; depth += 1) {
    if (visited.has(currentName)) return null; // Cycle guard
    visited.add(currentName);

    const direct = col.icons[currentName];
    if (direct) {
      const width = direct.width ?? col.width ?? 24;
      const height = direct.height ?? col.height ?? 24;
      const left = direct.left ?? 0;
      const top = direct.top ?? 0;
      const ast = parseIconifyBodyToAst(direct.body, width, height, left, top);
      if (astCache.size >= MAX_AST_CACHE_ENTRIES) {
        const firstKey = astCache.keys().next().value;
        if (firstKey) astCache.delete(firstKey);
      }
      astCache.set(cacheKey, ast);
      return ast;
    }

    const alias = col.aliases?.[currentName];
    if (!alias?.parent) return null;
    currentName = alias.parent;
  }

  return null;
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function normalizeIconSystemConfig(raw: unknown): IconSystemConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Partial<IconSystemConfig>) : {};
  const g = obj.global && typeof obj.global === 'object' ? obj.global : ({} as Partial<IconSystemConfig['global']>);
  const library: IconLibraryId =
    g.library && ICON_LIBRARY_IDS.includes(g.library) ? g.library : DEFAULT_ICON_SYSTEM_CONFIG.global.library;
  const libDef = ICON_LIBRARIES[library];
  const validStyles = libDef.styles.map((s) => s.id);
  const style: IconStyleId = g.style && validStyles.includes(g.style) ? g.style : libDef.defaultStyle;
  const fallbackLibrary: IconLibraryId =
    g.fallbackLibrary && ICON_LIBRARY_IDS.includes(g.fallbackLibrary)
      ? g.fallbackLibrary
      : DEFAULT_ICON_SYSTEM_CONFIG.global.fallbackLibrary;

  const rawSizes = g.sizes ?? DEFAULT_ICON_SYSTEM_CONFIG.global.sizes;
  const clampSize = (v: unknown, def: number) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return def;
    return Math.max(10, Math.min(48, Math.round(n)));
  };

  const rawColor = g.color ?? DEFAULT_ICON_SYSTEM_CONFIG.global.color;
  const colorMode =
    rawColor.mode === 'inherit' || rawColor.mode === 'token' || rawColor.mode === 'custom'
      ? rawColor.mode
      : 'inherit';

  const strokeWidth = Number.isFinite(Number(g.strokeWidth))
    ? Math.max(1, Math.min(3, Math.round(Number(g.strokeWidth) * 100) / 100))
    : DEFAULT_ICON_SYSTEM_CONFIG.global.strokeWidth;

  const opacity = Number.isFinite(Number(g.opacity))
    ? Math.max(0.2, Math.min(1, Math.round(Number(g.opacity) * 100) / 100))
    : 1;

  const sanitizeScope = (sc: unknown): IconScopeOverride | undefined => {
    if (!sc || typeof sc !== 'object') return undefined;
    const s = sc as Partial<IconScopeOverride>;
    const nextLib = s.library && ICON_LIBRARY_IDS.includes(s.library) ? s.library : undefined;
    const nextStyle =
      nextLib && s.style && ICON_LIBRARIES[nextLib].styles.some((st) => st.id === s.style)
        ? s.style
        : nextLib
          ? ICON_LIBRARIES[nextLib].defaultStyle
          : undefined;
    return {
      inherit: s.inherit !== false,
      ...(nextLib ? { library: nextLib } : {}),
      ...(nextStyle ? { style: nextStyle } : {}),
      ...(typeof s.strokeWidth === 'number' && Number.isFinite(s.strokeWidth)
        ? { strokeWidth: Math.max(1, Math.min(3, s.strokeWidth)) }
        : {}),
      ...(typeof s.opacity === 'number' && Number.isFinite(s.opacity)
        ? { opacity: Math.max(0.2, Math.min(1, s.opacity)) }
        : {}),
      ...(s.color && typeof s.color === 'object' ? { color: s.color } : {}),
    };
  };

  const areas: Partial<Record<IconAreaId, IconScopeOverride>> = {
    ...DEFAULT_ICON_SYSTEM_CONFIG.areas,
  };
  if (obj.areas && typeof obj.areas === 'object') {
    for (const key of ['storefront', 'admin', 'telegramMiniApp', 'mobileApp'] as IconAreaId[]) {
      const cleaned = sanitizeScope(obj.areas[key]);
      if (cleaned) areas[key] = cleaned;
    }
  }

  const sections: Partial<Record<IconSectionId, IconScopeOverride>> = {};
  if (obj.sections && typeof obj.sections === 'object') {
    for (const [k, v] of Object.entries(obj.sections)) {
      const cleaned = sanitizeScope(v);
      if (cleaned) sections[k as IconSectionId] = cleaned;
    }
  }

  const overrides: Partial<Record<IconSemanticId, IconItemOverride>> = {};
  if (obj.overrides && typeof obj.overrides === 'object') {
    for (const [k, rawOv] of Object.entries(obj.overrides)) {
      if (!(k in SEMANTIC_ICON_REGISTRY) || !rawOv || typeof rawOv !== 'object') continue;
      const ov = rawOv as Partial<IconItemOverride>;
      const source = ov.source === 'custom' ? 'custom' : 'library';
      const ovLib = ov.library && ICON_LIBRARY_IDS.includes(ov.library) ? ov.library : undefined;
      const ovStyle =
        ovLib && ov.style && ICON_LIBRARIES[ovLib].styles.some((st) => st.id === ov.style)
          ? ov.style
          : ovLib
            ? ICON_LIBRARIES[ovLib].defaultStyle
            : undefined;
      const rot = ov.rotate === 90 || ov.rotate === 180 || ov.rotate === 270 ? ov.rotate : 0;
      overrides[k as IconSemanticId] = {
        source,
        ...(ovLib ? { library: ovLib } : {}),
        ...(ovStyle ? { style: ovStyle } : {}),
        ...(typeof ov.iconName === 'string' && ov.iconName.trim() ? { iconName: ov.iconName.trim().slice(0, 120) } : {}),
        ...(typeof ov.customSvgId === 'string' && ov.customSvgId.trim()
          ? { customSvgId: ov.customSvgId.trim().slice(0, 80) }
          : {}),
        ...(typeof ov.color === 'string' && ov.color.trim() ? { color: ov.color.trim().slice(0, 40) } : {}),
        ...(typeof ov.strokeWidth === 'number' && Number.isFinite(ov.strokeWidth)
          ? { strokeWidth: Math.max(1, Math.min(3, ov.strokeWidth)) }
          : {}),
        ...(typeof ov.opacity === 'number' && Number.isFinite(ov.opacity)
          ? { opacity: Math.max(0.2, Math.min(1, ov.opacity)) }
          : {}),
        ...(rot ? { rotate: rot } : {}),
        ...(ov.flipHorizontal ? { flipHorizontal: true } : {}),
        ...(ov.flipVertical ? { flipVertical: true } : {}),
      };
    }
  }

  return {
    schemaVersion: 1,
    configVersion: Math.max(1, Number(obj.configVersion) || 1),
    updatedAt: typeof obj.updatedAt === 'string' && obj.updatedAt ? obj.updatedAt : new Date().toISOString(),
    updatedBy: typeof obj.updatedBy === 'string' ? obj.updatedBy.slice(0, 80) : undefined,
    global: {
      library,
      style,
      fallbackLibrary,
      sizes: {
        xs: clampSize(rawSizes.xs, 14),
        sm: clampSize(rawSizes.sm, 16),
        md: clampSize(rawSizes.md, 20),
        lg: clampSize(rawSizes.lg, 24),
        xl: clampSize(rawSizes.xl, 28),
      },
      strokeWidth,
      opacity,
      color: {
        mode: colorMode,
        token: rawColor.token ?? 'currentColor',
        customColor: typeof rawColor.customColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(rawColor.customColor)
          ? rawColor.customColor
          : '#18181B',
      },
    },
    areas,
    sections,
    overrides,
  };
}

export function getPublishedIconConfig(db: DatabaseSync): IconSystemConfig {
  const row = db
    .prepare('SELECT value_json FROM app_settings WHERE key = ?')
    .get('icon_settings_published') as { value_json?: string } | undefined;
  if (!row?.value_json) return { ...DEFAULT_ICON_SYSTEM_CONFIG };
  return normalizeIconSystemConfig(parseJsonSafe(row.value_json, DEFAULT_ICON_SYSTEM_CONFIG));
}

export function getDraftIconConfig(db: DatabaseSync): IconSystemConfig | null {
  const row = db
    .prepare('SELECT value_json FROM app_settings WHERE key = ?')
    .get('icon_settings_draft') as { value_json?: string } | undefined;
  if (!row?.value_json) return null;
  return normalizeIconSystemConfig(parseJsonSafe(row.value_json, DEFAULT_ICON_SYSTEM_CONFIG));
}

export function saveDraftIconConfig(
  db: DatabaseSync,
  rawConfig: unknown,
  actorName: string,
): IconSystemConfig {
  const published = getPublishedIconConfig(db);
  const normalized = normalizeIconSystemConfig({
    ...(rawConfig && typeof rawConfig === 'object' ? rawConfig : {}),
    configVersion: published.configVersion,
    updatedAt: new Date().toISOString(),
    updatedBy: actorName,
  });

  db.prepare(
    `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
  ).run('icon_settings_draft', JSON.stringify(normalized), normalized.updatedAt);

  return normalized;
}

export function clearDraftIconConfig(db: DatabaseSync): void {
  db.prepare('DELETE FROM app_settings WHERE key = ?').run('icon_settings_draft');
}

export function publishIconConfig(
  db: DatabaseSync,
  rawConfig: unknown,
  actorName: string,
  note = 'Публикация конфигурации иконок',
): IconSystemConfig {
  const prev = getPublishedIconConfig(db);
  const nextVersion = prev.configVersion + 1;
  const nowIso = new Date().toISOString();
  const normalized = normalizeIconSystemConfig({
    ...(rawConfig && typeof rawConfig === 'object' ? rawConfig : {}),
    configVersion: nextVersion,
    updatedAt: nowIso,
    updatedBy: actorName,
  });

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    ).run('icon_settings_published', JSON.stringify(normalized), nowIso);

    db.prepare('DELETE FROM app_settings WHERE key = ?').run('icon_settings_draft');

    db.prepare(
      `INSERT INTO icon_revisions (id, version, note, actor_name, config_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      `irev_${crypto.randomBytes(6).toString('hex')}`,
      nextVersion,
      note.slice(0, 160),
      actorName.slice(0, 80),
      JSON.stringify(normalized),
      nowIso,
    );

    // Keep compact history of latest 15 revisions
    db.prepare(
      `DELETE FROM icon_revisions
       WHERE id NOT IN (
         SELECT id FROM icon_revisions ORDER BY version DESC LIMIT 15
       )`,
    ).run();

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return normalized;
}

export function listIconRevisions(db: DatabaseSync): IconRevisionRecord[] {
  const rows = db
    .prepare(
      'SELECT id, version, note, actor_name, config_json, created_at FROM icon_revisions ORDER BY version DESC LIMIT 15',
    )
    .all() as {
    id: string;
    version: number;
    note: string;
    actor_name: string;
    config_json: string;
    created_at: string;
  }[];

  return rows.map((r) => ({
    id: r.id,
    version: r.version,
    note: r.note,
    actorName: r.actor_name,
    createdAt: r.created_at,
    config: normalizeIconSystemConfig(parseJsonSafe(r.config_json, DEFAULT_ICON_SYSTEM_CONFIG)),
  }));
}

export function revertIconConfigToRevision(
  db: DatabaseSync,
  revisionId: string,
  actorName: string,
): IconSystemConfig | null {
  const row = db
    .prepare('SELECT version, config_json FROM icon_revisions WHERE id = ?')
    .get(revisionId) as { version: number; config_json: string } | undefined;
  if (!row) return null;
  const target = normalizeIconSystemConfig(parseJsonSafe(row.config_json, DEFAULT_ICON_SYSTEM_CONFIG));
  return publishIconConfig(db, target, actorName, `Откат к версии v${row.version}`);
}

export function listCustomSvgIcons(db: DatabaseSync): CustomSvgIconRecord[] {
  const rows = db
    .prepare(
      `SELECT id, slug, name, description, adapt_color, svg_data_json, raw_sanitized_svg, byte_size, created_at, updated_at
       FROM custom_svg_icons ORDER BY created_at DESC`,
    )
    .all() as {
    id: string;
    slug: string;
    name: string;
    description: string;
    adapt_color: number;
    svg_data_json: string;
    raw_sanitized_svg: string;
    byte_size: number;
    created_at: string;
    updated_at: string;
  }[];

  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    name: r.name,
    description: r.description,
    adaptColor: r.adapt_color === 1,
    svgData: parseJsonSafe<SanitizedSvgData>(r.svg_data_json, {
      viewBox: '0 0 24 24',
      width: 24,
      height: 24,
      nodes: [],
    }),
    rawSanitizedSvg: r.raw_sanitized_svg,
    byteSize: r.byte_size,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function createCustomSvgIcon(
  db: DatabaseSync,
  input: {
    name: string;
    slug?: string;
    description?: string;
    rawSvg: string;
    adaptColor?: boolean;
  },
): { ok: true; icon: CustomSvgIconRecord } | { ok: false; error: string } {
  const name = (input.name ?? '').trim().slice(0, 80);
  if (!name) return { ok: false, error: 'Укажите название пользовательской иконки.' };

  const slugBase = (input.slug?.trim() || name)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
  const slug = slugBase || `custom-${crypto.randomBytes(3).toString('hex')}`;

  const existing = db.prepare('SELECT id FROM custom_svg_icons WHERE slug = ?').get(slug) as
    | { id: string }
    | undefined;
  const finalSlug = existing ? `${slug}-${crypto.randomBytes(2).toString('hex')}` : slug;

  const adaptColor = input.adaptColor !== false;
  const sanitized = sanitizeCustomSvg(input.rawSvg, { adaptColor });
  if (!sanitized.ok) return sanitized;

  const id = `csvg_${crypto.randomBytes(6).toString('hex')}`;
  const nowIso = new Date().toISOString();
  const description = (input.description ?? '').trim().slice(0, 240);

  db.prepare(
    `INSERT INTO custom_svg_icons (
      id, slug, name, description, adapt_color, svg_data_json, raw_sanitized_svg, byte_size, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    finalSlug,
    name,
    description,
    adaptColor ? 1 : 0,
    JSON.stringify(sanitized.svgData),
    sanitized.rawSanitizedSvg,
    sanitized.byteSize,
    nowIso,
    nowIso,
  );

  return {
    ok: true,
    icon: {
      id,
      slug: finalSlug,
      name,
      description,
      adaptColor,
      svgData: sanitized.svgData,
      rawSanitizedSvg: sanitized.rawSanitizedSvg,
      byteSize: sanitized.byteSize,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  };
}

export function updateCustomSvgIcon(
  db: DatabaseSync,
  id: string,
  input: {
    name?: string;
    description?: string;
    rawSvg?: string;
    adaptColor?: boolean;
  },
): { ok: true; icon: CustomSvgIconRecord } | { ok: false; error: string } {
  const existing = listCustomSvgIcons(db).find((i) => i.id === id);
  if (!existing) return { ok: false, error: 'Пользовательская иконка не найдена.' };

  const name = input.name !== undefined ? input.name.trim().slice(0, 80) : existing.name;
  if (!name) return { ok: false, error: 'Название не может быть пустым.' };
  const description =
    input.description !== undefined ? input.description.trim().slice(0, 240) : existing.description;
  const adaptColor = input.adaptColor !== undefined ? input.adaptColor : existing.adaptColor;

  let svgData = existing.svgData;
  let rawSanitizedSvg = existing.rawSanitizedSvg;
  let byteSize = existing.byteSize;

  if (input.rawSvg !== undefined && input.rawSvg.trim()) {
    const sanitized = sanitizeCustomSvg(input.rawSvg, { adaptColor });
    if (!sanitized.ok) return sanitized;
    svgData = sanitized.svgData;
    rawSanitizedSvg = sanitized.rawSanitizedSvg;
    byteSize = sanitized.byteSize;
  } else if (input.adaptColor !== undefined && input.adaptColor !== existing.adaptColor) {
    const sanitized = sanitizeCustomSvg(existing.rawSanitizedSvg, { adaptColor });
    if (sanitized.ok) {
      svgData = sanitized.svgData;
      rawSanitizedSvg = sanitized.rawSanitizedSvg;
      byteSize = sanitized.byteSize;
    }
  }

  const nowIso = new Date().toISOString();
  db.prepare(
    `UPDATE custom_svg_icons
     SET name = ?, description = ?, adapt_color = ?, svg_data_json = ?, raw_sanitized_svg = ?, byte_size = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    name,
    description,
    adaptColor ? 1 : 0,
    JSON.stringify(svgData),
    rawSanitizedSvg,
    byteSize,
    nowIso,
    id,
  );

  return {
    ok: true,
    icon: {
      ...existing,
      name,
      description,
      adaptColor,
      svgData,
      rawSanitizedSvg,
      byteSize,
      updatedAt: nowIso,
    },
  };
}

export function deleteCustomSvgIcon(
  db: DatabaseSync,
  id: string,
): { deleted: boolean; clearedSemanticIds: IconSemanticId[] } {
  const existing = db.prepare('SELECT id FROM custom_svg_icons WHERE id = ?').get(id);
  if (!existing) return { deleted: false, clearedSemanticIds: [] };

  // Find and clean up any semantic overrides pointing to this deleted custom SVG
  const cfg = getPublishedIconConfig(db);
  const clearedSemanticIds: IconSemanticId[] = [];
  for (const [semId, ov] of Object.entries(cfg.overrides)) {
    if (ov?.source === 'custom' && ov.customSvgId === id) {
      clearedSemanticIds.push(semId as IconSemanticId);
      delete cfg.overrides[semId as IconSemanticId];
    }
  }

  db.prepare('DELETE FROM custom_svg_icons WHERE id = ?').run(id);
  if (clearedSemanticIds.length > 0) {
    publishIconConfig(db, cfg, 'Система', `Автосброс удалённой SVG-иконки (${clearedSemanticIds.length})`);
  }

  return { deleted: true, clearedSemanticIds };
}

/**
 * 7-Level Priority Icon Resolver:
 * 1. Individual override (config.overrides[semanticId])
 * 2. Section override (config.sections[section])
 * 3. Area override (config.areas[area])
 * 4. Global config (config.global)
 * 5. Alternative style in the same library
 * 6. Fallback library (config.global.fallbackLibrary)
 * 7. Built-in guaranteed SVG fallback
 */
export function resolveSemanticIconEntry(
  semanticId: IconSemanticId,
  config: IconSystemConfig,
  customMap: Map<string, CustomSvgIconRecord>,
  area?: IconAreaId,
  section?: IconSectionId,
): IconBundleEntry {
  const def = SEMANTIC_ICON_REGISTRY[semanticId];
  const ov = config.overrides[semanticId];

  // Level 1: Individual Override
  if (ov) {
    const overrideStyle = {
      ...(ov.color ? { color: ov.color } : {}),
      ...(ov.strokeWidth !== undefined ? { strokeWidth: ov.strokeWidth } : {}),
      ...(ov.opacity !== undefined ? { opacity: ov.opacity } : {}),
      ...(ov.rotate ? { rotate: ov.rotate } : {}),
      ...(ov.flipHorizontal ? { flipHorizontal: true } : {}),
      ...(ov.flipVertical ? { flipVertical: true } : {}),
    };

    if (ov.source === 'custom' && ov.customSvgId) {
      const custom = customMap.get(ov.customSvgId);
      if (custom) {
        return {
          source: 'custom',
          resolvedKey: `custom:${custom.slug}`,
          svgData: custom.svgData,
          supportsStrokeWidth: false,
          appliedLevel: 'override',
          overrideStyle,
        };
      }
    }

    if (ov.source === 'library' && ov.library) {
      const targetStyle = ov.style ?? ICON_LIBRARIES[ov.library].defaultStyle;
      if (ov.iconName) {
        const directAst = resolveIconifyGlyph(ov.library, ov.iconName);
        if (directAst) {
          const stOpt = getStyleOption(ov.library, targetStyle);
          return {
            source: 'library',
            resolvedKey: `${ov.library}:${ov.iconName}`,
            library: ov.library,
            style: targetStyle,
            svgData: directAst,
            supportsStrokeWidth: isStrokeWidthSupported(ov.library, targetStyle),
            isDuotone: stOpt?.isDuotone,
            appliedLevel: 'override',
            overrideStyle,
          };
        }
      }
      if (def) {
        const stem = def.mappings[ov.library];
        const candidates = buildStyleCandidates(ov.library, stem, targetStyle);
        for (let i = 0; i < candidates.length; i += 1) {
          const ast = resolveIconifyGlyph(ov.library, candidates[i]);
          if (ast) {
            const stOpt = getStyleOption(ov.library, targetStyle);
            return {
              source: 'library',
              resolvedKey: `${ov.library}:${candidates[i]}`,
              library: ov.library,
              style: targetStyle,
              svgData: ast,
              supportsStrokeWidth: isStrokeWidthSupported(ov.library, targetStyle),
              isDuotone: stOpt?.isDuotone,
              appliedLevel: i === 0 ? 'override' : 'altStyle',
              overrideStyle,
            };
          }
        }
      }
    }
  }

  // Levels 2, 3, 4: Section -> Area -> Global
  let targetLibrary = config.global.library;
  let targetStyle = config.global.style;
  let baseLevel: 'section' | 'area' | 'global' = 'global';
  let scopeStyle: IconBundleEntry['overrideStyle'] = undefined;

  const areaCfg = area ? config.areas[area] : undefined;
  if (areaCfg && !areaCfg.inherit) {
    if (areaCfg.library) {
      targetLibrary = areaCfg.library;
      targetStyle = areaCfg.style ?? ICON_LIBRARIES[areaCfg.library].defaultStyle;
      baseLevel = 'area';
    }
    if (areaCfg.strokeWidth !== undefined || areaCfg.opacity !== undefined || areaCfg.color?.mode === 'custom') {
      scopeStyle = {
        ...(areaCfg.strokeWidth !== undefined ? { strokeWidth: areaCfg.strokeWidth } : {}),
        ...(areaCfg.opacity !== undefined ? { opacity: areaCfg.opacity } : {}),
        ...(areaCfg.color?.mode === 'custom' ? { color: areaCfg.color.customColor } : {}),
      };
    }
  }

  const sectionCfg = section ? config.sections[section] : undefined;
  if (sectionCfg && !sectionCfg.inherit) {
    if (sectionCfg.library) {
      targetLibrary = sectionCfg.library;
      targetStyle = sectionCfg.style ?? ICON_LIBRARIES[sectionCfg.library].defaultStyle;
      baseLevel = 'section';
    }
    if (
      sectionCfg.strokeWidth !== undefined ||
      sectionCfg.opacity !== undefined ||
      sectionCfg.color?.mode === 'custom'
    ) {
      scopeStyle = {
        ...scopeStyle,
        ...(sectionCfg.strokeWidth !== undefined ? { strokeWidth: sectionCfg.strokeWidth } : {}),
        ...(sectionCfg.opacity !== undefined ? { opacity: sectionCfg.opacity } : {}),
        ...(sectionCfg.color?.mode === 'custom' ? { color: sectionCfg.color.customColor } : {}),
      };
    }
  }

  // Try target library + style (Level 2/3/4), then alternative style in same library (Level 5)
  if (def) {
    const stem = def.mappings[targetLibrary];
    const candidates = buildStyleCandidates(targetLibrary, stem, targetStyle);
    for (let i = 0; i < candidates.length; i += 1) {
      const ast = resolveIconifyGlyph(targetLibrary, candidates[i]);
      if (ast) {
        const stOpt = getStyleOption(targetLibrary, targetStyle);
        return {
          source: 'library',
          resolvedKey: `${targetLibrary}:${candidates[i]}`,
          library: targetLibrary,
          style: targetStyle,
          svgData: ast,
          supportsStrokeWidth: isStrokeWidthSupported(targetLibrary, targetStyle),
          isDuotone: stOpt?.isDuotone,
          appliedLevel: i === 0 ? baseLevel : 'altStyle',
          ...(scopeStyle ? { overrideStyle: scopeStyle } : {}),
        };
      }
    }

    // Level 6: Fallback Library (guard against cycle if fallback === target)
    const fbLib = config.global.fallbackLibrary;
    if (fbLib && fbLib !== targetLibrary) {
      const fbStyle = ICON_LIBRARIES[fbLib].defaultStyle;
      const fbStem = def.mappings[fbLib];
      const fbCandidates = buildStyleCandidates(fbLib, fbStem, fbStyle);
      for (const cand of fbCandidates) {
        const ast = resolveIconifyGlyph(fbLib, cand);
        if (ast) {
          return {
            source: 'library',
            resolvedKey: `${fbLib}:${cand}`,
            library: fbLib,
            style: fbStyle,
            svgData: ast,
            supportsStrokeWidth: isStrokeWidthSupported(fbLib, fbStyle),
            appliedLevel: 'fallbackLibrary',
            ...(scopeStyle ? { overrideStyle: scopeStyle } : {}),
          };
        }
      }
    }
  }

  // Level 7: Guaranteed Built-in SVG Fallback
  return {
    source: 'fallback',
    resolvedKey: `fallback:${semanticId}`,
    svgData: getBuiltinFallbackSvg(semanticId),
    supportsStrokeWidth: true,
    appliedLevel: 'builtinFallback',
  };
}

/**
 * Builds the single batch JSON bundle sent to clients (storefront + admin).
 * Only includes the ~90 semantic icons in active scopes + custom icons (never full collections!).
 */
export function buildIconBundle(
  db: DatabaseSync,
  options: {
    configOverride?: IconSystemConfig;
    includeLibrarySamples?: boolean;
  } = {},
): IconBundleResponse {
  const config = options.configOverride
    ? normalizeIconSystemConfig(options.configOverride)
    : getPublishedIconConfig(db);
  const customIcons = listCustomSvgIcons(db);
  const customMap = new Map(customIcons.map((c) => [c.id, c]));

  const resolved: Record<string, IconBundleEntry> = {};

  // Always populate 'default' scope
  for (const id of SEMANTIC_ICON_IDS) {
    resolved[`default::${id}`] = resolveSemanticIconEntry(id, config, customMap);
  }

  // Populate non-inherited Area overrides
  for (const [areaKey, areaCfg] of Object.entries(config.areas)) {
    if (!areaCfg || areaCfg.inherit) continue;
    const area = areaKey as IconAreaId;
    for (const id of SEMANTIC_ICON_IDS) {
      resolved[`area:${area}::${id}`] = resolveSemanticIconEntry(id, config, customMap, area);
    }
  }

  // Populate non-inherited Section overrides
  for (const [secKey, secCfg] of Object.entries(config.sections)) {
    if (!secCfg || secCfg.inherit) continue;
    const section = secKey as IconSectionId;
    for (const id of SEMANTIC_ICON_IDS) {
      resolved[`section:${section}::${id}`] = resolveSemanticIconEntry(
        id,
        config,
        customMap,
        undefined,
        section,
      );
    }
  }

  // Optional directIcons for Admin Library Cards & Style Previewers
  const directIcons: Record<string, SanitizedSvgData> = {};
  if (options.includeLibrarySamples) {
    for (const lib of ICON_LIBRARY_IDS) {
      const def = ICON_LIBRARIES[lib];
      for (const sampleId of LIBRARY_PREVIEW_SAMPLE_IDS) {
        const stem = SEMANTIC_ICON_REGISTRY[sampleId].mappings[lib];
        for (const st of def.styles) {
          const cands = buildStyleCandidates(lib, stem, st.id);
          for (const cand of cands) {
            const ast = resolveIconifyGlyph(lib, cand);
            if (ast) {
              directIcons[`${lib}:${st.id}:${sampleId}`] = ast;
              break;
            }
          }
        }
      }
    }
  }

  return {
    config,
    resolved,
    directIcons,
    customIcons,
  };
}

function detectStyleFromIconName(library: IconLibraryId, iconName: string): IconStyleId {
  switch (library) {
    case 'solar':
      if (iconName.endsWith('-bold-duotone')) return 'bold-duotone';
      if (iconName.endsWith('-line-duotone')) return 'line-duotone';
      if (iconName.endsWith('-linear')) return 'linear';
      if (iconName.endsWith('-outline')) return 'outline';
      if (iconName.endsWith('-bold')) return 'bold';
      if (iconName.endsWith('-broken')) return 'broken';
      return 'linear';
    case 'ph':
      if (iconName.endsWith('-thin')) return 'thin';
      if (iconName.endsWith('-light')) return 'light';
      if (iconName.endsWith('-bold')) return 'bold';
      if (iconName.endsWith('-fill')) return 'fill';
      if (iconName.endsWith('-duotone')) return 'duotone';
      return 'regular';
    case 'tabler':
      return iconName.endsWith('-filled') ? 'filled' : 'outline';
    case 'lucide':
      return 'outline';
    case 'ri':
      return iconName.endsWith('-fill') ? 'fill' : 'line';
    case 'material-symbols':
      if (iconName.includes('-rounded')) return 'rounded';
      if (iconName.includes('-sharp')) return 'sharp';
      return 'outlined';
    case 'mingcute':
      return iconName.endsWith('-fill') ? 'fill' : 'line';
    case 'iconoir':
      return iconName.endsWith('-solid') ? 'solid' : 'regular';
    default:
      return 'outline';
  }
}

/**
 * Paginated bilingual search across local @iconify-json/* collections for the Admin Icon Picker.
 * Never returns thousands of SVGs at once — hard-capped at pageSize <= 60.
 */
export function searchIconCatalog(params: {
  query?: string;
  library?: IconLibraryId | 'all';
  style?: IconStyleId | 'all';
  page?: number;
  pageSize?: number;
}): {
  items: IconCatalogSearchItem[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
} {
  const rawQuery = (params.query ?? '').trim().toLowerCase();
  const targetLibs: IconLibraryId[] =
    params.library && params.library !== 'all' && ICON_LIBRARY_IDS.includes(params.library)
      ? [params.library]
      : ICON_LIBRARY_IDS;
  const targetStyle = params.style && params.style !== 'all' ? params.style : null;
  const page = Math.max(1, Math.floor(Number(params.page) || 1));
  const pageSize = Math.max(12, Math.min(60, Math.floor(Number(params.pageSize) || 48)));

  // Expand Russian query words via RU_TO_EN_ICON_KEYWORDS + semantic registry keywords
  const searchTerms: string[] = [];
  if (rawQuery) {
    const rawTokens = rawQuery.split(/[\s,]+/).filter(Boolean);
    for (const tok of rawTokens) {
      searchTerms.push(tok);
      // Direct Russian dictionary lookup
      for (const [ruWord, enList] of Object.entries(RU_TO_EN_ICON_KEYWORDS)) {
        if (ruWord.includes(tok) || tok.includes(ruWord)) {
          searchTerms.push(...enList);
        }
      }
      // Semantic registry Russian label/keyword lookup
      for (const sem of Object.values(SEMANTIC_ICON_REGISTRY)) {
        if (
          sem.label.toLowerCase().includes(tok) ||
          sem.id.toLowerCase().includes(tok) ||
          sem.keywords.some((kw) => kw.includes(tok))
        ) {
          for (const lib of targetLibs) {
            searchTerms.push(sem.mappings[lib]);
          }
        }
      }
    }
  }
  const uniqueTerms = Array.from(new Set(searchTerms));

  const matches: { library: IconLibraryId; name: string; style: IconStyleId }[] = [];

  for (const lib of targetLibs) {
    const col = getIconifyCollection(lib);
    if (!col) continue;
    const names = Object.keys(col.icons);

    if (uniqueTerms.length === 0) {
      // Without search query, prioritize curated semantic icons first for great UX, then collection entries
      const seen = new Set<string>();
      for (const semId of SEMANTIC_ICON_IDS) {
        const stem = SEMANTIC_ICON_REGISTRY[semId].mappings[lib];
        const st = targetStyle ?? ICON_LIBRARIES[lib].defaultStyle;
        const cands = buildStyleCandidates(lib, stem, st);
        const hit = cands.find((c) => Boolean(col.icons[c]));
        if (hit && !seen.has(hit)) {
          seen.add(hit);
          matches.push({ library: lib, name: hit, style: detectStyleFromIconName(lib, hit) });
        }
      }
      for (const n of names) {
        if (seen.has(n)) continue;
        const detected = detectStyleFromIconName(lib, n);
        if (targetStyle && detected !== targetStyle) continue;
        matches.push({ library: lib, name: n, style: detected });
        if (matches.length >= page * pageSize + 120) break;
      }
    } else {
      for (const n of names) {
        const detected = detectStyleFromIconName(lib, n);
        if (targetStyle && detected !== targetStyle) continue;
        if (uniqueTerms.some((t) => n.includes(t))) {
          matches.push({ library: lib, name: n, style: detected });
        }
      }
    }
  }

  const total = matches.length;
  const start = (page - 1) * pageSize;
  const slice = matches.slice(start, start + pageSize);

  const items: IconCatalogSearchItem[] = [];
  for (const m of slice) {
    const svgData = resolveIconifyGlyph(m.library, m.name);
    if (!svgData) continue;
    items.push({
      library: m.library,
      name: m.name,
      fullName: `${m.library}:${m.name}`,
      style: m.style,
      svgData,
    });
  }

  return {
    items,
    total,
    page,
    pageSize,
    hasMore: start + pageSize < total,
  };
}

export function runIconDiagnostics(
  db: DatabaseSync,
  configOverride?: IconSystemConfig,
): IconDiagnosticsReport {
  const config = configOverride
    ? normalizeIconSystemConfig(configOverride)
    : getPublishedIconConfig(db);
  const customIcons = listCustomSvgIcons(db);
  const customMap = new Map(customIcons.map((c) => [c.id, c]));

  const issues: IconDiagnosticsIssue[] = [];
  const libraryCoverage: IconLibraryCoverage[] = [];

  for (const lib of ICON_LIBRARY_IDS) {
    const col = getIconifyCollection(lib);
    const def = ICON_LIBRARIES[lib];
    const missingSemanticIds: IconSemanticId[] = [];
    if (!col) {
      issues.push({
        severity: 'error',
        code: 'LIBRARY_UNAVAILABLE',
        title: `Коллекция ${def.name} не загружена`,
        description: `Локальный пакет @iconify-json/${lib} не найден на сервере.`,
        suggestion: `Установите пакет @iconify-json/${lib} или выберите другую основную библиотеку.`,
      });
    } else {
      for (const semId of SEMANTIC_ICON_IDS) {
        const stem = SEMANTIC_ICON_REGISTRY[semId].mappings[lib];
        const cands = buildStyleCandidates(lib, stem, def.defaultStyle);
        const found = cands.some((c) => Boolean(col.icons[c] || col.aliases?.[c]));
        if (!found) missingSemanticIds.push(semId);
      }
    }
    const mappedCount = SEMANTIC_ICON_IDS.length - missingSemanticIds.length;
    libraryCoverage.push({
      library: lib,
      name: def.name,
      available: Boolean(col),
      totalCollectionIcons: col ? Object.keys(col.icons).length : 0,
      mappedCount,
      totalSemanticCount: SEMANTIC_ICON_IDS.length,
      coveragePercent: Math.round((mappedCount / SEMANTIC_ICON_IDS.length) * 100),
      missingSemanticIds,
    });
  }

  let fallbackUsedCount = 0;
  let missingMappingsCount = 0;

  for (const semId of SEMANTIC_ICON_IDS) {
    const entry = resolveSemanticIconEntry(semId, config, customMap);
    if (entry.appliedLevel === 'fallbackLibrary' || entry.appliedLevel === 'builtinFallback') {
      fallbackUsedCount += 1;
      missingMappingsCount += 1;
      issues.push({
        severity: entry.appliedLevel === 'builtinFallback' ? 'warning' : 'info',
        code: entry.appliedLevel === 'builtinFallback' ? 'BUILTIN_FALLBACK' : 'FALLBACK_LIBRARY',
        title: `Иконка «${SEMANTIC_ICON_REGISTRY[semId].label}» использует резерв`,
        description: `Для «${semId}» применён резервный вариант (${entry.resolvedKey}).`,
        suggestion: 'Назначьте явное переопределение во вкладке «Индивидуальные иконки».',
        semanticId: semId,
      });
    }
  }

  // Check broken custom overrides & unused custom SVGs
  const usedCustomIds = new Set<string>();
  for (const [semId, ov] of Object.entries(config.overrides)) {
    if (ov?.source === 'custom' && ov.customSvgId) {
      if (customMap.has(ov.customSvgId)) {
        usedCustomIds.add(ov.customSvgId);
      } else {
        issues.push({
          severity: 'error',
          code: 'BROKEN_CUSTOM_REF',
          title: `Битая ссылка на пользовательский SVG (${semId})`,
          description: `Иконка «${semId}» ссылается на удалённый SVG-идентификатор.`,
          suggestion: 'Сбросьте переопределение или выберите другой SVG во вкладке «Индивидуальные».',
          semanticId: semId as IconSemanticId,
        });
      }
    }
  }

  const unusedCustomSvgIds = customIcons
    .filter((c) => !usedCustomIds.has(c.id))
    .map((c) => c.id);

  if (unusedCustomSvgIds.length > 0) {
    issues.push({
      severity: 'info',
      code: 'UNUSED_CUSTOM_SVGS',
      title: `Неиспользуемые пользовательские SVG (${unusedCustomSvgIds.length})`,
      description: 'В библиотеке есть загруженные SVG, не назначенные ни на одну системную иконку.',
      suggestion: 'Вы можете назначить их через «Индивидуальные иконки» или удалить лишние файлы.',
    });
  }

  // Check strokeWidth warning if configured on non-supporting style
  if (!isStrokeWidthSupported(config.global.library, config.global.style) && config.global.strokeWidth !== 1.75) {
    issues.push({
      severity: 'info',
      code: 'STROKE_UNSUPPORTED',
      title: 'Толщина контура не применяется к текущему стилю',
      description: `Стиль ${config.global.style} библиотеки ${ICON_LIBRARIES[config.global.library].name} использует фиксированную геометрию.`,
      suggestion: 'Для регулировки толщины переключитесь на Linear, Lucide, Tabler Outline или Iconoir Regular.',
    });
  }

  return {
    checkedAt: new Date().toISOString(),
    configVersion: config.configVersion,
    registeredSemanticCount: SEMANTIC_ICON_IDS.length,
    supportedLibrariesCount: ICON_LIBRARY_IDS.length,
    overridesCount: Object.keys(config.overrides).length,
    customSvgCount: customIcons.length,
    missingMappingsCount,
    fallbackUsedCount,
    unusedCustomSvgIds,
    cacheStatus: {
      loadedLibraries: getLoadedIconLibraries(),
      cachedBundleEntries: astCache.size,
    },
    libraryCoverage,
    issues,
  };
}

export function exportIconConfiguration(
  db: DatabaseSync,
  includeCustomIcons = true,
): IconExportPayload {
  const config = getPublishedIconConfig(db);
  return {
    format: 'restavo-icons-v1',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    config,
    ...(includeCustomIcons ? { customIcons: listCustomSvgIcons(db) } : {}),
  };
}

export function previewIconImport(
  db: DatabaseSync,
  rawPayload: unknown,
  mode: 'replace' | 'merge',
): {
  ok: true;
  summary: string[];
  warnings: string[];
  mergedConfig: IconSystemConfig;
  customIconsToImport: { name: string; slug: string; rawSvg: string; adaptColor: boolean; description: string }[];
} | {
  ok: false;
  error: string;
} {
  if (!rawPayload || typeof rawPayload !== 'object') {
    return { ok: false, error: 'Некорректный JSON-файл конфигурации.' };
  }
  const p = rawPayload as Partial<IconExportPayload>;
  if (p.format !== 'restavo-icons-v1' || p.schemaVersion !== 1 || !p.config) {
    return {
      ok: false,
      error: 'Неподдерживаемый формат файла. Ожидается экспорт RESTAVO (format: "restavo-icons-v1", schemaVersion: 1).',
    };
  }

  const current = getPublishedIconConfig(db);
  const incoming = normalizeIconSystemConfig(p.config);
  const warnings: string[] = [];
  const summary: string[] = [];

  if (p.config.global?.library && !ICON_LIBRARY_IDS.includes(p.config.global.library)) {
    warnings.push(`Неизвестная библиотека «${String(p.config.global.library)}» заменена на Solar.`);
  }

  const mergedConfig: IconSystemConfig =
    mode === 'replace'
      ? { ...incoming, configVersion: current.configVersion }
      : normalizeIconSystemConfig({
          ...current,
          global: incoming.global,
          areas: { ...current.areas, ...incoming.areas },
          sections: { ...current.sections, ...incoming.sections },
          overrides: { ...current.overrides, ...incoming.overrides },
          configVersion: current.configVersion,
        });

  if (current.global.library !== mergedConfig.global.library || current.global.style !== mergedConfig.global.style) {
    summary.push(
      `Основная библиотека: ${ICON_LIBRARIES[current.global.library].name} (${current.global.style}) → ${ICON_LIBRARIES[mergedConfig.global.library].name} (${mergedConfig.global.style})`,
    );
  }
  summary.push(`Индивидуальных переопределений после импорта: ${Object.keys(mergedConfig.overrides).length}`);
  summary.push(`Переопределений разделов: ${Object.values(mergedConfig.sections).filter((s) => s && !s.inherit).length}`);

  const customIconsToImport: {
    name: string;
    slug: string;
    rawSvg: string;
    adaptColor: boolean;
    description: string;
  }[] = [];

  if (Array.isArray(p.customIcons)) {
    for (const ci of p.customIcons.slice(0, 60)) {
      if (!ci || typeof ci !== 'object' || typeof ci.rawSanitizedSvg !== 'string') continue;
      const check = sanitizeCustomSvg(ci.rawSanitizedSvg, { adaptColor: Boolean(ci.adaptColor) });
      if (check.ok) {
        customIconsToImport.push({
          name: String(ci.name || 'Импортированная иконка').slice(0, 80),
          slug: String(ci.slug || '').slice(0, 50),
          rawSvg: check.rawSanitizedSvg,
          adaptColor: Boolean(ci.adaptColor),
          description: String(ci.description || '').slice(0, 240),
        });
      } else {
        warnings.push(`SVG «${String(ci.name || ci.slug)}» отклонён санитайзером: ${check.error}`);
      }
    }
    if (customIconsToImport.length > 0) {
      summary.push(`Пользовательских SVG к импорту: ${customIconsToImport.length}`);
    }
  }

  return {
    ok: true,
    summary,
    warnings,
    mergedConfig,
    customIconsToImport,
  };
}
