import express, { type Express } from 'express';
import {
  extractClientMeta,
  requireAuth,
  requirePermission,
  type AuthenticatedRequest,
} from '../../auth.ts';
import { sendApiError } from '../../core/apiErrors.ts';
import {
  buildRobotsTxt,
  buildSitemapXml,
  computeSeoDiagnostics,
  deleteCmsRedirectServer,
  deleteCmsSharedBlockServer,
  deleteContentPageServer,
  deleteMediaAssetServer,
  listCmsNavigationMenus,
  listCmsRedirects,
  listCmsSharedBlocks,
  listContentPageRevisions,
  listMediaAssetsWithUsage,
  registerUploadedMediaAsset,
  resolvePublicCmsRoute,
  restoreContentPageRevision,
  saveCmsNavigationMenuServer,
  saveCmsRedirectServer,
  saveCmsSharedBlockServer,
  saveContentPageServer,
  updateMediaAssetMeta,
} from '../../core/cmsEngine.ts';
import {
  ContentPageSaveSchema,
  MediaAssetPatchSchema,
} from '../../core/contracts.ts';
import { recordSecurityAnomaly } from '../../core/defenseInDepth.ts';
import { appendOutboxEvent } from '../../core/outbox.ts';
import { sanitizeString } from '../../core/sanitize.ts';
import { parseZodOrRespond } from '../../core/validation.ts';
import { dispatchPendingOutbox } from '../../core/workerRunner.ts';
import { getDb, insertAppLog, replaceContentPages } from '../../db.ts';
import {
  deleteUploadedImageFile,
  resolveUploadedImagePath,
  saveUploadedImage,
  syncUploadedFileToS3IfConfigured,
} from '../../uploads.ts';
import type { ContentPage } from '../../../types/domain.ts';

function resolveRequestBaseUrl(req: express.Request): string {
  const protoHeader = typeof req.headers['x-forwarded-proto'] === 'string'
    ? req.headers['x-forwarded-proto'].split(',')[0].trim()
    : req.protocol || 'http';
  const hostHeader = typeof req.headers['x-forwarded-host'] === 'string'
    ? req.headers['x-forwarded-host'].split(',')[0].trim()
    : req.get('host') || 'localhost:3000';
  return `${protoHeader}://${hostHeader}`;
}

export function registerCmsRoutes(app: Express): void {
  // ---------------- PUBLIC MEDIA & SEO ENDPOINTS (ARC-150) ----------------

  app.get('/uploads/:filename', (req, res) => {
    const resolved = resolveUploadedImagePath(req.params.filename);
    if (!resolved) {
      res.status(404).json({ error: 'Изображение не найдено.' });
      return;
    }
    res.setHeader('Content-Type', resolved.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(resolved.filePath);
  });

  app.get('/sitemap.xml', async (req, res) => {
    try {
      const db = await getDb();
      const { xml } = await buildSitemapXml(db, resolveRequestBaseUrl(req));
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.send(xml);
    } catch (err) {
      console.error('Sitemap XML generation failed:', err);
      res.status(500).type('text/plain').send('Failed to generate sitemap');
    }
  });

  app.get('/robots.txt', (req, res) => {
    const txt = buildRobotsTxt(resolveRequestBaseUrl(req));
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(txt);
  });

  // ---------------- MEDIA UPLOAD & ASSET LIBRARY (ARC-148) ----------------

  app.post(
    '/api/admin/uploads',
    express.json({ limit: '6mb' }),
    requireAuth,
    requirePermission('cms.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const dataBase64 = typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64 : '';
        const altText = sanitizeString(req.body?.altText, 240);
        const folderRaw = sanitizeString(req.body?.folder, 48);
        const folder = /^[a-z0-9_-]+$/i.test(folderRaw) ? folderRaw : 'general';

        const saved = saveUploadedImage(dataBase64);
        if (!saved.ok) {
          const meta = extractClientMeta(req);
          await recordSecurityAnomaly(db, {
            category: 'upload_rejected',
            severity: 'high',
            ipAddress: meta.ipAddress,
            userId: req.principal?.userId ?? null,
            path: req.originalUrl || req.path,
            details: `Загрузка медиа отклонена: ${saved.error}`,
            metadata: { status: saved.status },
          });
          res.status(saved.status).json({ error: saved.error });
          return;
        }

        const actor = req.principal?.name ?? 'Администратор';
        // ARC-059: SHA-256 deduplication against existing media library
        const existingDup = await db.queryOne<{
          id: string;
          filename: string;
          url: string;
          mime_type: string;
          size_bytes: number;
        }>(
          'SELECT id, filename, url, mime_type, size_bytes FROM media_assets WHERE sha256 = $1 LIMIT 1',
          [saved.sha256],
        );
        if (existingDup && existingDup.filename !== saved.filename) {
          deleteUploadedImageFile(saved.filename);
          res.status(200).json({
            url: existingDup.url,
            filename: existingDup.filename,
            mimeType: existingDup.mime_type,
            sizeBytes: Number(existingDup.size_bytes),
            deduplicated: true,
          });
          return;
        }

        // ARC-059: Optional S3-compatible storage sync (gracefully falls back to local disk)
        let finalUrl = saved.url;
        const s3Sync = await syncUploadedFileToS3IfConfigured(saved.filename, saved.mimeType).catch(
          () => ({ synced: false as const, publicUrl: undefined }),
        );
        if (s3Sync.synced && s3Sync.publicUrl) {
          finalUrl = s3Sync.publicUrl;
        }

        const asset = await registerUploadedMediaAsset(db, {
          filename: saved.filename,
          url: finalUrl,
          mimeType: saved.mimeType,
          sizeBytes: saved.sizeBytes,
          sha256: saved.sha256,
          altText,
          folder,
          uploadedBy: actor,
        });

        await insertAppLog(
          db,
          'AUDIT',
          'MediaUpload',
          `${actor} загрузил изображение ${saved.filename} (${Math.round(saved.sizeBytes / 1024)} КБ)${s3Sync.synced ? ' [S3]' : ''}`,
        );
        res.status(201).json({
          url: finalUrl,
          filename: saved.filename,
          mimeType: saved.mimeType,
          sizeBytes: saved.sizeBytes,
          storage: s3Sync.synced ? 's3' : 'local',
          asset,
        });
      } catch (err) {
        console.error('Media upload failed:', err);
        res.status(500).json({ error: 'Не удалось загрузить изображение.' });
      }
    },
  );

  app.get(
    '/api/admin/media',
    requireAuth,
    requirePermission('cms.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const folder = typeof req.query.folder === 'string' ? req.query.folder : undefined;
        const search = typeof req.query.search === 'string' ? req.query.search : undefined;
        const assets = await listMediaAssetsWithUsage(db, { folder, search });
        res.json({ assets });
      } catch (err) {
        console.error('Media list failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'MEDIA_LIST_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить список медиафайлов.',
        });
      }
    },
  );

  app.patch(
    '/api/admin/media/:id',
    requireAuth,
    requirePermission('cms.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(MediaAssetPatchSchema, req.body, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const updated = await updateMediaAssetMeta(db, id, parsed.data);
        if (!updated) {
          sendApiError(req, res, {
            status: 404,
            code: 'MEDIA_NOT_FOUND',
            category: 'not_found',
            message: 'Медиафайл не найден.',
          });
          return;
        }
        res.json({ asset: updated });
      } catch (err) {
        console.error('Media meta update failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'MEDIA_UPDATE_FAILED',
          category: 'internal',
          message: 'Не удалось обновить метаданные файла.',
        });
      }
    },
  );

  app.delete(
    '/api/admin/media/:id',
    requireAuth,
    requirePermission('cms.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const id = sanitizeString(req.params.id, 64);
        const force = req.query.force === 'true' || req.query.force === '1';
        const actorName = req.principal?.name ?? 'Администратор';
        const result = await deleteMediaAssetServer(db, id, { force, actorName });
        if (!result.ok) {
          sendApiError(req, res, {
            status: result.status,
            code: result.code,
            category: result.status === 404 ? 'not_found' : 'conflict',
            message: result.error,
            context: result.usedBy ? { usedBy: result.usedBy } : undefined,
          });
          return;
        }
        res.json(result);
      } catch (err) {
        console.error('Media delete failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'MEDIA_DELETE_FAILED',
          category: 'internal',
          message: 'Не удалось удалить медиафайл.',
        });
      }
    },
  );

  // ---------------- CMS PAGES, REVISIONS & ROLLBACK (ARC-146, ARC-147) ----------------

  app.put(
    '/api/admin/pages',
    requireAuth,
    requirePermission('cms.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const pages = Array.isArray(req.body?.pages) ? (req.body.pages as ContentPage[]) : null;
        if (!pages) {
          res.status(400).json({ error: 'Ожидался массив страниц.' });
          return;
        }
        await replaceContentPages(db, pages);
        await appendOutboxEvent(db, {
          eventType: 'storefront:updated',
          aggregateType: 'content_page',
          aggregateId: 'bulk_replace',
          visibility: 'public',
          payload: { reason: 'cms_pages_replaced', count: pages.length },
        });
        await dispatchPendingOutbox(db);
        res.json({ ok: true });
      } catch (err) {
        console.error('Pages save failed:', err);
        res.status(500).json({ error: 'Не удалось сохранить страницы.' });
      }
    },
  );

  app.post(
    '/api/admin/cms/pages',
    requireAuth,
    requirePermission('cms.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const parsed = parseZodOrRespond(ContentPageSaveSchema, req.body, req, res);
        if (!parsed.ok) return;

        const db = await getDb();
        const actorName = req.principal?.name ?? 'Администратор';
        const result = await saveContentPageServer(db, parsed.data, actorName);
        if (!result.ok) {
          sendApiError(req, res, {
            status: result.status,
            code: result.code,
            category: result.status === 409 ? 'conflict' : 'validation',
            message: result.error,
          });
          return;
        }
        await dispatchPendingOutbox(db);
        res.status(200).json({ page: result.page, revision: result.revision });
      } catch (err) {
        console.error('CMS page save failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CMS_PAGE_SAVE_FAILED',
          category: 'internal',
          message: 'Не удалось сохранить страницу CMS.',
        });
      }
    },
  );

  app.delete(
    '/api/admin/cms/pages/:id',
    requireAuth,
    requirePermission('cms.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const pageId = sanitizeString(req.params.id, 64);
        const actorName = req.principal?.name ?? 'Администратор';
        const deleted = await deleteContentPageServer(db, pageId, actorName);
        if (!deleted) {
          sendApiError(req, res, {
            status: 404,
            code: 'PAGE_NOT_FOUND',
            category: 'not_found',
            message: 'Страница не найдена.',
          });
          return;
        }
        await dispatchPendingOutbox(db);
        res.json({ ok: true, id: pageId });
      } catch (err) {
        console.error('CMS page delete failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CMS_PAGE_DELETE_FAILED',
          category: 'internal',
          message: 'Не удалось удалить страницу.',
        });
      }
    },
  );

  app.get(
    '/api/admin/cms/pages/:id/revisions',
    requireAuth,
    requirePermission('cms.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const pageId = sanitizeString(req.params.id, 64);
        const revisions = await listContentPageRevisions(db, pageId);
        res.json({ revisions });
      } catch (err) {
        console.error('CMS page revisions load failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CMS_REVISIONS_FAILED',
          category: 'internal',
          message: 'Не удалось загрузить историю ревизий страницы.',
        });
      }
    },
  );

  app.post(
    '/api/admin/cms/pages/:id/revisions/:revision/restore',
    requireAuth,
    requirePermission('cms.manage'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const db = await getDb();
        const pageId = sanitizeString(req.params.id, 64);
        const revisionNum = Number(req.params.revision);
        if (!Number.isInteger(revisionNum) || revisionNum < 1) {
          sendApiError(req, res, {
            status: 400,
            code: 'INVALID_REVISION_NUMBER',
            category: 'validation',
            message: 'Некорректный номер ревизии.',
          });
          return;
        }
        const actorName = req.principal?.name ?? 'Администратор';
        const result = await restoreContentPageRevision(db, pageId, revisionNum, actorName);
        if (!result.ok) {
          sendApiError(req, res, {
            status: result.status,
            code: result.code,
            category: result.status === 404 ? 'not_found' : result.status === 409 ? 'conflict' : 'validation',
            message: result.error,
          });
          return;
        }
        await dispatchPendingOutbox(db);
        res.json({ page: result.page, revision: result.revision });
      } catch (err) {
        console.error('CMS page revision restore failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'CMS_RESTORE_FAILED',
          category: 'internal',
          message: 'Не удалось восстановить ревизию страницы.',
        });
      }
    },
  );

  app.get(
    '/api/admin/cms/seo-diagnostics',
    requireAuth,
    requirePermission('cms.manage'),
    async (req, res) => {
      try {
        const db = await getDb();
        const report = await computeSeoDiagnostics(db);
        res.json({ report });
      } catch (err) {
        console.error('SEO diagnostics failed:', err);
        sendApiError(req, res, {
          status: 500,
          code: 'SEO_DIAGNOSTICS_FAILED',
          category: 'internal',
          message: 'Не удалось рассчитать SEO-диагностику.',
        });
      }
    },
  );

  // ---------------- CHAPTER 24: PUBLIC ROUTE RESOLVER, REDIRECTS 301, SHARED BLOCKS & MENUS ----------------

  app.get('/api/public/pages/resolve', async (req, res) => {
    try {
      const db = await getDb();
      const rawPath = typeof req.query.path === 'string' ? req.query.path : '/';
      const resolution = await resolvePublicCmsRoute(db, rawPath);
      res.json({ resolution });
    } catch (err) {
      console.error('CMS route resolve failed:', err);
      sendApiError(req, res, {
        status: 500,
        code: 'CMS_RESOLVE_FAILED',
        category: 'internal',
        message: 'Не удалось разрешить маршрут страницы.',
      });
    }
  });

  app.get('/api/public/menus', async (_req, res) => {
    try {
      const db = await getDb();
      const menus = await listCmsNavigationMenus(db);
      res.json({ menus });
    } catch (err) {
      console.error('Public menus load failed:', err);
      res.status(500).json({ error: 'Не удалось загрузить меню навигации.' });
    }
  });

  app.get('/api/public/shared-blocks', async (_req, res) => {
    try {
      const db = await getDb();
      const blocks = (await listCmsSharedBlocks(db)).filter((b) => b.enabled);
      res.json({ blocks });
    } catch (err) {
      console.error('Public shared blocks load failed:', err);
      res.status(500).json({ error: 'Не удалось загрузить общие блоки.' });
    }
  });

  app.get('/api/admin/cms/redirects', requireAuth, requirePermission('cms.manage'), async (req, res) => {
    try {
      const db = await getDb();
      const redirects = await listCmsRedirects(db);
      res.json({ redirects });
    } catch (err) {
      console.error('CMS redirects list failed:', err);
      sendApiError(req, res, { status: 500, code: 'CMS_REDIRECTS_FAILED', category: 'internal', message: 'Не удалось загрузить редиректы.' });
    }
  });

  app.post('/api/admin/cms/redirects', requireAuth, requirePermission('cms.manage'), async (req: AuthenticatedRequest, res) => {
    try {
      const db = await getDb();
      const result = await saveCmsRedirectServer(db, {
        id: typeof req.body?.id === 'string' ? req.body.id : undefined,
        fromPath: String(req.body?.fromPath ?? ''),
        toPath: String(req.body?.toPath ?? ''),
        statusCode: req.body?.statusCode === 302 ? 302 : 301,
        enabled: req.body?.enabled !== false,
        note: typeof req.body?.note === 'string' ? req.body.note : '',
      });
      if (!result.ok) {
        sendApiError(req, res, {
          status: result.status,
          code: result.code,
          category: result.status === 409 ? 'conflict' : 'validation',
          message: result.error,
        });
        return;
      }
      res.json({ redirect: result.redirect });
    } catch (err) {
      console.error('CMS redirect save failed:', err);
      sendApiError(req, res, { status: 500, code: 'CMS_REDIRECT_SAVE_FAILED', category: 'internal', message: 'Не удалось сохранить редирект.' });
    }
  });

  app.delete('/api/admin/cms/redirects/:id', requireAuth, requirePermission('cms.manage'), async (req, res) => {
    try {
      const db = await getDb();
      const deleted = await deleteCmsRedirectServer(db, sanitizeString(req.params.id, 64));
      if (!deleted) {
        sendApiError(req, res, { status: 404, code: 'REDIRECT_NOT_FOUND', category: 'not_found', message: 'Редирект не найден.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('CMS redirect delete failed:', err);
      sendApiError(req, res, { status: 500, code: 'CMS_REDIRECT_DELETE_FAILED', category: 'internal', message: 'Не удалось удалить редирект.' });
    }
  });

  app.get('/api/admin/cms/shared-blocks', requireAuth, requirePermission('cms.manage'), async (req, res) => {
    try {
      const db = await getDb();
      const blocks = await listCmsSharedBlocks(db);
      res.json({ blocks });
    } catch (err) {
      console.error('CMS shared blocks list failed:', err);
      sendApiError(req, res, { status: 500, code: 'CMS_BLOCKS_FAILED', category: 'internal', message: 'Не удалось загрузить общие блоки.' });
    }
  });

  app.post('/api/admin/cms/shared-blocks', requireAuth, requirePermission('cms.manage'), async (req, res) => {
    try {
      const db = await getDb();
      const result = await saveCmsSharedBlockServer(db, {
        id: typeof req.body?.id === 'string' ? req.body.id : undefined,
        slug: String(req.body?.slug ?? ''),
        title: String(req.body?.title ?? ''),
        category: req.body?.category,
        blocks: Array.isArray(req.body?.blocks) ? req.body.blocks : [],
        enabled: req.body?.enabled !== false,
      });
      if (!result.ok) {
        sendApiError(req, res, {
          status: result.status,
          code: result.code,
          category: result.status === 409 ? 'conflict' : 'validation',
          message: result.error,
        });
        return;
      }
      res.json({ block: result.block });
    } catch (err) {
      console.error('CMS shared block save failed:', err);
      sendApiError(req, res, { status: 500, code: 'CMS_BLOCK_SAVE_FAILED', category: 'internal', message: 'Не удалось сохранить общий блок.' });
    }
  });

  app.delete('/api/admin/cms/shared-blocks/:id', requireAuth, requirePermission('cms.manage'), async (req, res) => {
    try {
      const db = await getDb();
      const deleted = await deleteCmsSharedBlockServer(db, sanitizeString(req.params.id, 64));
      if (!deleted) {
        sendApiError(req, res, { status: 404, code: 'SHARED_BLOCK_NOT_FOUND', category: 'not_found', message: 'Общий блок не найден.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('CMS shared block delete failed:', err);
      sendApiError(req, res, { status: 500, code: 'CMS_BLOCK_DELETE_FAILED', category: 'internal', message: 'Не удалось удалить общий блок.' });
    }
  });

  app.get('/api/admin/cms/menus', requireAuth, requirePermission('cms.manage'), async (req, res) => {
    try {
      const db = await getDb();
      const menus = await listCmsNavigationMenus(db);
      res.json({ menus });
    } catch (err) {
      console.error('CMS menus list failed:', err);
      sendApiError(req, res, { status: 500, code: 'CMS_MENUS_FAILED', category: 'internal', message: 'Не удалось загрузить меню навигации.' });
    }
  });

  app.put('/api/admin/cms/menus/:slot', requireAuth, requirePermission('cms.manage'), async (req, res) => {
    try {
      const slot = req.params.slot;
      if (slot !== 'desktop' && slot !== 'mobile' && slot !== 'footer') {
        sendApiError(req, res, { status: 400, code: 'INVALID_MENU_SLOT', category: 'validation', message: 'Допустимые слоты меню: desktop, mobile, footer.' });
        return;
      }
      const db = await getDb();
      const menu = await saveCmsNavigationMenuServer(db, slot, {
        title: typeof req.body?.title === 'string' ? req.body.title : undefined,
        items: Array.isArray(req.body?.items) ? req.body.items : [],
      });
      res.json({ menu });
    } catch (err) {
      console.error('CMS menu save failed:', err);
      sendApiError(req, res, { status: 500, code: 'CMS_MENU_SAVE_FAILED', category: 'internal', message: 'Не удалось сохранить меню навигации.' });
    }
  });
}
