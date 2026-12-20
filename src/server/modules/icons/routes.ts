import type { Express } from 'express';
import { requireAuth, requirePermission, type AuthenticatedRequest } from '../../auth.ts';
import { validateSvgSafety } from '../../core/defenseInDepth.ts';
import { sanitizeString } from '../../core/sanitize.ts';
import { getDb, insertAppLog } from '../../db.ts';
import {
  buildIconBundle,
  clearDraftIconConfig,
  createCustomSvgIcon,
  deleteCustomSvgIcon,
  exportIconConfiguration,
  getDraftIconConfig,
  getPublishedIconConfig,
  listCustomSvgIcons,
  listIconRevisions,
  normalizeIconSystemConfig,
  previewIconImport,
  publishIconConfig,
  revertIconConfigToRevision,
  runIconDiagnostics,
  saveDraftIconConfig,
  searchIconCatalog,
  updateCustomSvgIcon,
} from '../../iconService.ts';
import { sseHub } from '../../sseHub.ts';
import { DEFAULT_ICON_SYSTEM_CONFIG } from '../../../icons/libraryRegistry.ts';
import type { IconLibraryId, IconStyleId } from '../../../types/icons.ts';

export function registerIconsRoutes(app: Express): void {
  app.get(
    '/api/admin/icons/state',
    requireAuth,
    requirePermission('icons.manage'),
    async (_req, res) => {
      try {
        const db = await getDb();
        const [published, draft, revisions, customIcons] = await Promise.all([
          getPublishedIconConfig(db),
          getDraftIconConfig(db),
          listIconRevisions(db),
          listCustomSvgIcons(db),
        ]);
        const activeForBundle = draft ?? published;
        const bundle = await buildIconBundle(db, {
          configOverride: activeForBundle,
          includeLibrarySamples: true,
        });
        res.json({
          published,
          draft,
          bundle,
          revisions,
          customIcons,
        });
      } catch (err) {
        console.error('Admin icons state load failed:', err);
        res.status(500).json({ error: 'Не удалось загрузить настройки иконок.' });
      }
    },
  );

  app.post(
    '/api/admin/icons/preview-bundle',
    requireAuth,
    requirePermission('icons.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const normalized = normalizeIconSystemConfig(req.body?.config);
        const bundle = await buildIconBundle(db, { configOverride: normalized });
        res.json(bundle);
      } catch (err) {
        console.error('Icon preview bundle failed:', err);
        res.status(500).json({ error: 'Не удалось собрать предпросмотр иконок.' });
      }
    },
  );

  app.put(
    '/api/admin/icons/draft',
    requireAuth,
    requirePermission('icons.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const draft = await saveDraftIconConfig(db, req.body?.config, req.principal?.name ?? 'Администратор');
        res.json({ ok: true, draft });
      } catch (err) {
        console.error('Icon draft save failed:', err);
        res.status(500).json({ error: 'Не удалось сохранить черновик иконок.' });
      }
    },
  );

  app.delete(
    '/api/admin/icons/draft',
    requireAuth,
    requirePermission('icons.manage'),
    async (_req, res) => {
      try {
        const db = await getDb();
        await clearDraftIconConfig(db);
        res.json({ ok: true, published: await getPublishedIconConfig(db) });
      } catch (err) {
        console.error('Icon draft clear failed:', err);
        res.status(500).json({ error: 'Не удалось сбросить черновик.' });
      }
    },
  );

  app.post(
    '/api/admin/icons/publish',
    requireAuth,
    requirePermission('icons.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const note = sanitizeString(req.body?.note, 160) || 'Публикация конфигурации иконок';
        const published = await publishIconConfig(
          db,
          req.body?.config,
          req.principal?.name ?? 'Администратор',
          note,
        );
        const [bundle, revisions] = await Promise.all([
          buildIconBundle(db, { includeLibrarySamples: true }),
          listIconRevisions(db),
        ]);
        await insertAppLog(
          db,
          'AUDIT',
          'Icons',
          `Опубликована конфигурация иконок v${published.configVersion} (${published.global.library} · ${published.global.style})`,
        );
        sseHub.broadcastEvent('icons:updated', { version: published.configVersion, ts: Date.now() });
        sseHub.broadcastPublicEvent('icons:updated', { version: published.configVersion, ts: Date.now() });
        res.json({
          ok: true,
          published,
          bundle,
          revisions,
        });
      } catch (err) {
        console.error('Icon publish failed:', err);
        res.status(500).json({ error: 'Не удалось опубликовать настройки иконок.' });
      }
    },
  );

  app.post(
    '/api/admin/icons/reset',
    requireAuth,
    requirePermission('icons.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const published = await publishIconConfig(
          db,
          DEFAULT_ICON_SYSTEM_CONFIG,
          req.principal?.name ?? 'Администратор',
          'Сброс к заводской конфигурации (Solar Linear)',
        );
        const [bundle, revisions] = await Promise.all([
          buildIconBundle(db, { includeLibrarySamples: true }),
          listIconRevisions(db),
        ]);
        sseHub.broadcastEvent('icons:updated', { version: published.configVersion, ts: Date.now() });
        sseHub.broadcastPublicEvent('icons:updated', { version: published.configVersion, ts: Date.now() });
        res.json({ ok: true, published, bundle, revisions });
      } catch (err) {
        console.error('Icon reset failed:', err);
        res.status(500).json({ error: 'Не удалось сбросить конфигурацию иконок.' });
      }
    },
  );

  app.post(
    '/api/admin/icons/revert/:revisionId',
    requireAuth,
    requirePermission('icons.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const revisionId = sanitizeString(req.params.revisionId, 64);
        const published = await revertIconConfigToRevision(db, revisionId, req.principal?.name ?? 'Администратор');
        if (!published) {
          res.status(404).json({ error: 'Версия конфигурации не найдена.' });
          return;
        }
        const [bundle, revisions] = await Promise.all([
          buildIconBundle(db, { includeLibrarySamples: true }),
          listIconRevisions(db),
        ]);
        sseHub.broadcastEvent('icons:updated', { version: published.configVersion, ts: Date.now() });
        sseHub.broadcastPublicEvent('icons:updated', { version: published.configVersion, ts: Date.now() });
        res.json({ ok: true, published, bundle, revisions });
      } catch (err) {
        console.error('Icon revert failed:', err);
        res.status(500).json({ error: 'Не удалось откатить конфигурацию иконок.' });
      }
    },
  );

  app.get(
    '/api/admin/icons/catalog',
    requireAuth,
    requirePermission('icons.manage'),
    (req, res) => {
      try {
        const query = typeof req.query.q === 'string' ? req.query.q.slice(0, 80) : '';
        const library = (typeof req.query.library === 'string' ? req.query.library : 'all') as
          | IconLibraryId
          | 'all';
        const style = (typeof req.query.style === 'string' ? req.query.style : 'all') as
          | IconStyleId
          | 'all';
        const page = Number(req.query.page ?? 1);
        const pageSize = Number(req.query.pageSize ?? 48);
        res.json(searchIconCatalog({ query, library, style, page, pageSize }));
      } catch (err) {
        console.error('Icon catalog search failed:', err);
        res.status(500).json({ error: 'Не удалось выполнить поиск по каталогу иконок.' });
      }
    },
  );

  app.post(
    '/api/admin/icons/custom',
    requireAuth,
    requirePermission('icons.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const rawSvg = typeof req.body?.rawSvg === 'string' ? req.body.rawSvg : '';
        const svgCheck = validateSvgSafety(rawSvg);
        if (!svgCheck.ok) {
          res.status(400).json({ error: svgCheck.reason });
          return;
        }
        const result = await createCustomSvgIcon(db, {
          name: typeof req.body?.name === 'string' ? req.body.name : '',
          slug: typeof req.body?.slug === 'string' ? req.body.slug : undefined,
          description: typeof req.body?.description === 'string' ? req.body.description : '',
          rawSvg,
          adaptColor: req.body?.adaptColor !== false,
        });
        if (!result.ok) {
          res.status(400).json({ error: result.error });
          return;
        }
        await insertAppLog(db, 'AUDIT', 'Icons', `Добавлена пользовательская SVG-иконка «${result.icon.name}»`);
        res.status(201).json({ ok: true, icon: result.icon, customIcons: await listCustomSvgIcons(db) });
      } catch (err) {
        console.error('Custom SVG create failed:', err);
        res.status(500).json({ error: 'Не удалось сохранить пользовательскую иконку.' });
      }
    },
  );

  app.put(
    '/api/admin/icons/custom/:id',
    requireAuth,
    requirePermission('icons.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const result = await updateCustomSvgIcon(db, id, {
          name: typeof req.body?.name === 'string' ? req.body.name : undefined,
          description: typeof req.body?.description === 'string' ? req.body.description : undefined,
          rawSvg: typeof req.body?.rawSvg === 'string' ? req.body.rawSvg : undefined,
          adaptColor: typeof req.body?.adaptColor === 'boolean' ? req.body.adaptColor : undefined,
        });
        if (!result.ok) {
          res.status(400).json({ error: result.error });
          return;
        }
        const [published, customIcons] = await Promise.all([
          getPublishedIconConfig(db),
          listCustomSvgIcons(db),
        ]);
        sseHub.broadcastEvent('icons:updated', { version: published.configVersion, ts: Date.now() });
        sseHub.broadcastPublicEvent('icons:updated', { version: published.configVersion, ts: Date.now() });
        res.json({ ok: true, icon: result.icon, customIcons });
      } catch (err) {
        console.error('Custom SVG update failed:', err);
        res.status(500).json({ error: 'Не удалось обновить пользовательскую иконку.' });
      }
    },
  );

  app.delete(
    '/api/admin/icons/custom/:id',
    requireAuth,
    requirePermission('icons.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const outcome = await deleteCustomSvgIcon(db, id);
        if (!outcome.deleted) {
          res.status(404).json({ error: 'Пользовательская иконка не найдена.' });
          return;
        }
        const [published, customIcons] = await Promise.all([
          getPublishedIconConfig(db),
          listCustomSvgIcons(db),
        ]);
        if (outcome.clearedSemanticIds.length > 0) {
          sseHub.broadcastEvent('icons:updated', { version: published.configVersion, ts: Date.now() });
          sseHub.broadcastPublicEvent('icons:updated', { version: published.configVersion, ts: Date.now() });
        }
        res.json({
          ok: true,
          clearedSemanticIds: outcome.clearedSemanticIds,
          customIcons,
          published,
        });
      } catch (err) {
        console.error('Custom SVG delete failed:', err);
        res.status(500).json({ error: 'Не удалось удалить пользовательскую иконку.' });
      }
    },
  );

  app.post(
    '/api/admin/icons/diagnostics',
    requireAuth,
    requirePermission('icons.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const cfg = req.body?.config ? normalizeIconSystemConfig(req.body.config) : undefined;
        res.json({ report: await runIconDiagnostics(db, cfg) });
      } catch (err) {
        console.error('Icon diagnostics failed:', err);
        res.status(500).json({ error: 'Не удалось выполнить диагностику системы иконок.' });
      }
    },
  );

  app.get(
    '/api/admin/icons/export',
    requireAuth,
    requirePermission('icons.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const includeCustom = req.query.includeCustom !== '0';
        res.json(await exportIconConfiguration(db, includeCustom));
      } catch (err) {
        console.error('Icon export failed:', err);
        res.status(500).json({ error: 'Не удалось экспортировать конфигурацию иконок.' });
      }
    },
  );

  app.post(
    '/api/admin/icons/import/preview',
    requireAuth,
    requirePermission('icons.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const mode = req.body?.mode === 'merge' ? 'merge' : 'replace';
        const result = await previewIconImport(db, req.body?.payload, mode);
        if (!result.ok) {
          res.status(400).json({ error: result.error });
          return;
        }
        res.json(result);
      } catch (err) {
        console.error('Icon import preview failed:', err);
        res.status(500).json({ error: 'Не удалось проверить импортируемый файл.' });
      }
    },
  );

  app.post(
    '/api/admin/icons/import/apply',
    requireAuth,
    requirePermission('icons.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const mode = req.body?.mode === 'merge' ? 'merge' : 'replace';
        const preview = await previewIconImport(db, req.body?.payload, mode);
        if (!preview.ok) {
          res.status(400).json({ error: preview.error });
          return;
        }
        for (const ci of preview.customIconsToImport) {
          await createCustomSvgIcon(db, ci);
        }
        const published = await publishIconConfig(
          db,
          preview.mergedConfig,
          req.principal?.name ?? 'Администратор',
          `Импорт JSON (${mode === 'merge' ? 'объединение' : 'замена'})`,
        );
        const [bundle, revisions, customIcons] = await Promise.all([
          buildIconBundle(db, { includeLibrarySamples: true }),
          listIconRevisions(db),
          listCustomSvgIcons(db),
        ]);
        sseHub.broadcastEvent('icons:updated', { version: published.configVersion, ts: Date.now() });
        sseHub.broadcastPublicEvent('icons:updated', { version: published.configVersion, ts: Date.now() });
        res.json({
          ok: true,
          published,
          bundle,
          revisions,
          customIcons,
        });
      } catch (err) {
        console.error('Icon import apply failed:', err);
        res.status(500).json({ error: 'Не удалось применить импортированную конфигурацию.' });
      }
    },
  );
}
