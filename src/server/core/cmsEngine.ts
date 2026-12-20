import crypto from 'node:crypto';
import type {
  CmsMenuItemRecord,
  CmsMenuSlot,
  CmsNavigationMenuRecord,
  CmsRedirectRecord,
  CmsRouteResolutionResult,
  CmsSharedBlockCategory,
  CmsSharedBlockRecord,
  ContentPage,
  ContentPageBlock,
  ContentPageRevisionRecord,
  GuestReview,
  MediaAssetRecord,
  MediaAssetUsageRef,
  SeoDiagnosticIssue,
  SeoDiagnosticsReport,
  StorefrontConfig,
} from '../../types/domain.ts';
import type { PgDatabase, PgQueryExecutor } from '../pg/client.ts';
import {
  getAppSetting,
  insertAppLog,
  listCategories,
  listContentPages,
  listGuestReviews,
  listProducts,
} from '../db.ts';
import {
  deleteUploadedImageFile,
  listUploadedFilesOnDisk,
} from '../uploads.ts';
import { appendOutboxEvent } from './outbox.ts';
import { sanitizeString } from './sanitize.ts';

const RESERVED_SLUGS = new Set([
  'admin',
  'api',
  'uploads',
  'checkout',
  'cart',
  'menu',
  'orders',
  'promos',
  'reviews',
  'login',
  'auth',
  'sitemap.xml',
  'robots.txt',
  'assets',
  'static',
]);

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function formatRuDate(date = new Date()): string {
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const y = date.getFullYear();
  return `${d}.${m}.${y}`;
}

export function formatRuDateTime(date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${formatRuDate(date)} ${hh}:${mm}`;
}

export function validateAndNormalizeSlug(
  raw: string,
): { ok: true; slug: string } | { ok: false; error: string } {
  const normalized = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/^\/+|\/+$/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');

  if (!normalized || normalized.length > 80) {
    return {
      ok: false,
      error: 'URL-слаг обязателен и должен содержать от 1 до 80 символов.',
    };
  }
  if (!SLUG_REGEX.test(normalized)) {
    return {
      ok: false,
      error:
        'URL-слаг может содержать только строчные латинские буквы, цифры и дефисы (например: delivery-rules).',
    };
  }
  if (RESERVED_SLUGS.has(normalized)) {
    return {
      ok: false,
      error: `URL-слаг "${normalized}" зарезервирован системой. Выберите другой адрес страницы.`,
    };
  }
  return { ok: true, slug: normalized };
}

export interface SaveContentPageInput {
  id?: string;
  title: string;
  slug: string;
  status: 'published' | 'draft';
  placement: 'header' | 'footer' | 'hidden';
  sortOrder?: number;
  seoTitle?: string;
  seoDescription?: string;
  blocks: ContentPageBlock[];
  note?: string;
}

export type SaveContentPageResult =
  | { ok: true; page: ContentPage; revision: ContentPageRevisionRecord }
  | { ok: false; status: number; code: string; error: string };

function mapRevisionRow(row: Record<string, unknown>): ContentPageRevisionRecord {
  let snapshot: ContentPage;
  try {
    snapshot = JSON.parse(String(row.snapshot_json)) as ContentPage;
  } catch {
    snapshot = {
      id: String(row.page_id),
      title: String(row.title),
      slug: String(row.slug),
      status: row.status === 'published' ? 'published' : 'draft',
      placement: 'footer',
      sortOrder: 100,
      seoTitle: '',
      seoDescription: '',
      blocks: [],
      updatedAt: String(row.created_at),
    };
  }
  return {
    id: String(row.id),
    pageId: String(row.page_id),
    revision: Number(row.revision),
    title: String(row.title),
    slug: String(row.slug),
    status: row.status === 'published' ? 'published' : 'draft',
    snapshot,
    actorName: String(row.actor_name ?? 'Система'),
    note: String(row.note ?? ''),
    createdAt: String(row.created_at),
  };
}

export async function saveContentPageServer(
  db: PgDatabase,
  input: SaveContentPageInput,
  actorName: string,
): Promise<SaveContentPageResult> {
  const slugCheck = validateAndNormalizeSlug(input.slug);
  if (!slugCheck.ok) {
    return {
      ok: false,
      status: 422,
      code: 'INVALID_SLUG',
      error: slugCheck.error,
    };
  }

  const pageId = input.id?.trim() || `page-${crypto.randomUUID().slice(0, 8)}`;
  const existingPages = await listContentPages(db);
  const conflicting = existingPages.find(
    (p) => p.slug.toLowerCase() === slugCheck.slug && p.id !== pageId,
  );
  if (conflicting) {
    return {
      ok: false,
      status: 409,
      code: 'SLUG_CONFLICT',
      error: `URL-слаг "/${slugCheck.slug}" уже используется страницей «${conflicting.title}».`,
    };
  }

  const now = new Date();
  const page: ContentPage = {
    id: pageId,
    title: sanitizeString(input.title, 180),
    slug: slugCheck.slug,
    status: input.status,
    placement: input.placement,
    sortOrder: Number.isFinite(input.sortOrder)
      ? Math.max(0, Math.round(input.sortOrder!))
      : existingPages.length + 1,
    seoTitle: sanitizeString(input.seoTitle ?? '', 200),
    seoDescription: sanitizeString(input.seoDescription ?? '', 400),
    blocks: input.blocks.map((b, idx) => ({
      id: b.id?.trim() || `blk-${idx + 1}`,
      type: b.type,
      title: b.title !== undefined ? sanitizeString(b.title, 200) : undefined,
      body: String(b.body ?? '').slice(0, 15_000),
      tone: b.tone,
    })),
    updatedAt: formatRuDate(now),
  };

  const revisionNote = sanitizeString(input.note ?? '', 300);
  const revId = `crev-${crypto.randomUUID().slice(0, 10)}`;
  const createdAt = formatRuDateTime(now);
  const createdAtMs = now.getTime();

  const savedRevision = await db.transaction(async (tx) => {
    const existingRow = await tx.queryOne<{ revision: number }>(
      'SELECT revision FROM content_pages WHERE id = $1',
      [page.id],
    );
    const maxRevRow = await tx.queryOne<{ max_rev: string | number | null }>(
      'SELECT COALESCE(MAX(revision), 0) AS max_rev FROM content_page_revisions WHERE page_id = $1',
      [page.id],
    );
    const nextRevision = Math.max(Number(existingRow?.revision ?? 0), Number(maxRevRow?.max_rev ?? 0)) + 1;

    if (existingRow) {
      await tx.query(
        'UPDATE content_pages SET sort_order = $1, data_json = $2, revision = $3 WHERE id = $4',
        [page.sortOrder, JSON.stringify(page), nextRevision, page.id],
      );
    } else {
      await tx.query(
        'INSERT INTO content_pages (id, sort_order, data_json, revision) VALUES ($1, $2, $3, $4)',
        [page.id, page.sortOrder, JSON.stringify(page), nextRevision],
      );
    }

    await tx.query(
      `INSERT INTO content_page_revisions
        (id, page_id, revision, title, slug, status, snapshot_json, actor_name, note, created_at, created_at_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        revId,
        page.id,
        nextRevision,
        page.title,
        page.slug,
        page.status,
        JSON.stringify(page),
        actorName,
        revisionNote || (existingRow ? 'Обновление страницы' : 'Создание страницы'),
        createdAt,
        createdAtMs,
      ],
    );

    await appendOutboxEvent(tx, {
      eventType: 'storefront:updated',
      aggregateType: 'content_page',
      aggregateId: page.id,
      visibility: 'public',
      payload: { reason: 'cms_page_saved', pageId: page.id, slug: page.slug, revision: nextRevision },
    });

    await insertAppLog(
      tx,
      'AUDIT',
      'CMS',
      `${actorName} сохранил страницу «${page.title}» (/${page.slug}, v${nextRevision})`,
    );

    const record: ContentPageRevisionRecord = {
      id: revId,
      pageId: page.id,
      revision: nextRevision,
      title: page.title,
      slug: page.slug,
      status: page.status,
      snapshot: page,
      actorName,
      note: revisionNote || (existingRow ? 'Обновление страницы' : 'Создание страницы'),
      createdAt,
    };
    return record;
  });

  return { ok: true, page, revision: savedRevision };
}

export async function deleteContentPageServer(
  db: PgDatabase,
  pageId: string,
  actorName: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const existing = await tx.queryOne<{ data_json: string }>(
      'SELECT data_json FROM content_pages WHERE id = $1',
      [pageId],
    );
    if (!existing) return false;

    let title = pageId;
    try {
      title = (JSON.parse(existing.data_json) as ContentPage).title || pageId;
    } catch {
      // keep fallback title
    }

    await tx.query('DELETE FROM content_pages WHERE id = $1', [pageId]);
    await appendOutboxEvent(tx, {
      eventType: 'storefront:updated',
      aggregateType: 'content_page',
      aggregateId: pageId,
      visibility: 'public',
      payload: { reason: 'cms_page_deleted', pageId },
    });
    await insertAppLog(tx, 'AUDIT', 'CMS', `${actorName} удалил страницу «${title}» (${pageId})`);
    return true;
  });
}

export async function listContentPageRevisions(
  db: PgQueryExecutor,
  pageId: string,
  limit = 40,
): Promise<ContentPageRevisionRecord[]> {
  const res = await db.query<Record<string, unknown>>(
    `SELECT * FROM content_page_revisions
     WHERE page_id = $1
     ORDER BY revision DESC
     LIMIT $2`,
    [pageId, Math.max(1, Math.min(100, limit))],
  );
  return res.rows.map(mapRevisionRow);
}

export async function restoreContentPageRevision(
  db: PgDatabase,
  pageId: string,
  targetRevision: number,
  actorName: string,
): Promise<SaveContentPageResult> {
  const row = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM content_page_revisions WHERE page_id = $1 AND revision = $2',
    [pageId, targetRevision],
  );
  if (!row) {
    return {
      ok: false,
      status: 404,
      code: 'REVISION_NOT_FOUND',
      error: `Ревизия v${targetRevision} для страницы не найдена.`,
    };
  }
  const parsed = mapRevisionRow(row);
  const snap = parsed.snapshot;
  return saveContentPageServer(
    db,
    {
      id: pageId,
      title: snap.title,
      slug: snap.slug,
      status: snap.status,
      placement: snap.placement,
      sortOrder: snap.sortOrder,
      seoTitle: snap.seoTitle,
      seoDescription: snap.seoDescription,
      blocks: snap.blocks ?? [],
      note: `Восстановление из ревизии v${targetRevision}`,
    },
    actorName,
  );
}

// ---------------- MEDIA ASSET LIBRARY (ARC-148) ----------------

export async function registerUploadedMediaAsset(
  db: PgQueryExecutor,
  input: {
    filename: string;
    url: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
    altText?: string;
    folder?: string;
    uploadedBy: string;
  },
): Promise<MediaAssetRecord> {
  const id = `med-${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date();
  const createdAt = formatRuDateTime(now);
  const createdAtMs = now.getTime();
  const folder = sanitizeString(input.folder || 'general', 48) || 'general';
  const altText = sanitizeString(input.altText || '', 240);

  const row = await db.queryOne<Record<string, unknown>>(
    `INSERT INTO media_assets
      (id, filename, url, mime_type, size_bytes, sha256, alt_text, folder, uploaded_by, created_at, created_at_ms)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     ON CONFLICT (filename) DO UPDATE SET
       mime_type = EXCLUDED.mime_type,
       size_bytes = EXCLUDED.size_bytes,
       sha256 = EXCLUDED.sha256
     RETURNING *`,
    [
      id,
      input.filename,
      input.url,
      input.mimeType,
      input.sizeBytes,
      input.sha256,
      altText,
      folder,
      input.uploadedBy,
      createdAt,
      createdAtMs,
    ],
  );

  return {
    id: String(row?.id ?? id),
    filename: String(row?.filename ?? input.filename),
    url: String(row?.url ?? input.url),
    mimeType: String(row?.mime_type ?? input.mimeType),
    sizeBytes: Number(row?.size_bytes ?? input.sizeBytes),
    sha256: String(row?.sha256 ?? input.sha256),
    altText: String(row?.alt_text ?? altText),
    folder: String(row?.folder ?? folder),
    uploadedBy: String(row?.uploaded_by ?? input.uploadedBy),
    createdAt: String(row?.created_at ?? createdAt),
    usageCount: 0,
    usedBy: [],
  };
}

export async function syncDiskMediaAssets(db: PgQueryExecutor): Promise<void> {
  const diskFiles = listUploadedFilesOnDisk();
  if (diskFiles.length === 0) return;

  for (const file of diskFiles) {
    const id = `med-${crypto.randomUUID().slice(0, 10)}`;
    const createdAt = formatRuDateTime(new Date(file.createdAtMs));
    await db.query(
      `INSERT INTO media_assets
        (id, filename, url, mime_type, size_bytes, sha256, alt_text, folder, uploaded_by, created_at, created_at_ms)
       VALUES ($1,$2,$3,$4,$5,$6,'','general','legacy_disk',$7,$8)
       ON CONFLICT (filename) DO NOTHING`,
      [
        id,
        file.filename,
        file.url,
        file.mimeType,
        file.sizeBytes,
        file.sha256,
        createdAt,
        file.createdAtMs,
      ],
    );
  }
}

export async function computeMediaUsageIndex(
  db: PgQueryExecutor,
): Promise<Map<string, MediaAssetUsageRef[]>> {
  const index = new Map<string, MediaAssetUsageRef[]>();
  const addRef = (urlRaw: string | undefined | null, ref: MediaAssetUsageRef) => {
    const url = String(urlRaw ?? '').trim();
    if (!url) return;
    const list = index.get(url) ?? [];
    if (!list.some((x) => x.entityType === ref.entityType && x.entityId === ref.entityId)) {
      list.push(ref);
      index.set(url, list);
    }
  };

  const [products, categories, pages, storefront] = await Promise.all([
    listProducts(db),
    listCategories(db),
    listContentPages(db),
    getAppSetting<StorefrontConfig | null>(db, 'storefront_config', null),
  ]);

  for (const p of products) {
    if (p.image) {
      addRef(p.image, { entityType: 'product', entityId: p.id, entityLabel: p.name });
    }
  }

  for (const c of categories) {
    if (c.coverImage) {
      addRef(c.coverImage, { entityType: 'category', entityId: c.id, entityLabel: c.name });
    }
  }

  if (storefront) {
    if (storefront.logoUrl) {
      addRef(storefront.logoUrl, {
        entityType: 'logo',
        entityId: 'storefront-logo',
        entityLabel: `Логотип (${storefront.brandName})`,
      });
    }
    for (const b of storefront.banners ?? []) {
      if (b.imageDesktop) {
        addRef(b.imageDesktop, {
          entityType: 'banner',
          entityId: b.id,
          entityLabel: b.title || 'Баннер витрины',
        });
      }
    }
  }

  const uploadUrlPattern = /\/uploads\/img-[0-9a-f-]{36}\.(?:png|jpg|webp)/gi;
  for (const page of pages) {
    for (const blk of page.blocks ?? []) {
      const matches = blk.body.match(uploadUrlPattern);
      if (matches) {
        for (const m of matches) {
          addRef(m, { entityType: 'page', entityId: page.id, entityLabel: page.title });
        }
      }
    }
  }

  return index;
}

export async function listMediaAssetsWithUsage(
  db: PgQueryExecutor,
  options: { folder?: string; search?: string } = {},
): Promise<MediaAssetRecord[]> {
  await syncDiskMediaAssets(db);
  const [rowsRes, usageIndex] = await Promise.all([
    db.query<Record<string, unknown>>(
      'SELECT * FROM media_assets ORDER BY created_at_ms DESC',
    ),
    computeMediaUsageIndex(db),
  ]);

  const folderFilter = options.folder?.trim().toLowerCase();
  const searchFilter = options.search?.trim().toLowerCase();

  const items: MediaAssetRecord[] = [];
  for (const r of rowsRes.rows) {
    const url = String(r.url);
    const filename = String(r.filename);
    const altText = String(r.alt_text ?? '');
    const folder = String(r.folder ?? 'general');
    if (folderFilter && folderFilter !== 'all' && folder.toLowerCase() !== folderFilter) {
      continue;
    }
    if (
      searchFilter &&
      !filename.toLowerCase().includes(searchFilter) &&
      !altText.toLowerCase().includes(searchFilter) &&
      !folder.toLowerCase().includes(searchFilter)
    ) {
      continue;
    }
    const usedBy = usageIndex.get(url) ?? [];
    items.push({
      id: String(r.id),
      filename,
      url,
      mimeType: String(r.mime_type),
      sizeBytes: Number(r.size_bytes ?? 0),
      sha256: String(r.sha256 ?? ''),
      altText,
      folder,
      uploadedBy: String(r.uploaded_by ?? 'system'),
      createdAt: String(r.created_at),
      usageCount: usedBy.length,
      usedBy,
    });
  }

  return items;
}

export async function updateMediaAssetMeta(
  db: PgQueryExecutor,
  assetId: string,
  patch: { altText?: string; folder?: string },
): Promise<MediaAssetRecord | null> {
  const existing = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM media_assets WHERE id = $1',
    [assetId],
  );
  if (!existing) return null;

  const nextAlt =
    patch.altText !== undefined ? sanitizeString(patch.altText, 240) : String(existing.alt_text ?? '');
  const nextFolder =
    patch.folder !== undefined
      ? sanitizeString(patch.folder, 48) || 'general'
      : String(existing.folder ?? 'general');

  await db.query('UPDATE media_assets SET alt_text = $1, folder = $2 WHERE id = $3', [
    nextAlt,
    nextFolder,
    assetId,
  ]);

  const usageIndex = await computeMediaUsageIndex(db);
  const url = String(existing.url);
  const usedBy = usageIndex.get(url) ?? [];

  return {
    id: String(existing.id),
    filename: String(existing.filename),
    url,
    mimeType: String(existing.mime_type),
    sizeBytes: Number(existing.size_bytes ?? 0),
    sha256: String(existing.sha256 ?? ''),
    altText: nextAlt,
    folder: nextFolder,
    uploadedBy: String(existing.uploaded_by ?? 'system'),
    createdAt: String(existing.created_at),
    usageCount: usedBy.length,
    usedBy,
  };
}

export type DeleteMediaAssetResult =
  | { ok: true; deletedId: string; filename: string; fileRemovedFromDisk: boolean }
  | {
      ok: false;
      status: number;
      code: string;
      error: string;
      usedBy?: MediaAssetUsageRef[];
    };

export async function deleteMediaAssetServer(
  db: PgDatabase,
  assetId: string,
  options: { force?: boolean; actorName: string },
): Promise<DeleteMediaAssetResult> {
  const existing = await db.queryOne<Record<string, unknown>>(
    'SELECT * FROM media_assets WHERE id = $1',
    [assetId],
  );
  if (!existing) {
    return {
      ok: false,
      status: 404,
      code: 'MEDIA_NOT_FOUND',
      error: 'Медиафайл не найден.',
    };
  }

  const url = String(existing.url);
  const filename = String(existing.filename);
  const usageIndex = await computeMediaUsageIndex(db);
  const usedBy = usageIndex.get(url) ?? [];

  if (usedBy.length > 0 && !options.force) {
    return {
      ok: false,
      status: 409,
      code: 'MEDIA_IN_USE',
      error: `Файл используется в ${usedBy.length} объектах (${usedBy
        .slice(0, 3)
        .map((u) => u.entityLabel)
        .join(', ')}). Передайте force=true для принудительного удаления.`,
      usedBy,
    };
  }

  await db.transaction(async (tx) => {
    await tx.query('DELETE FROM media_assets WHERE id = $1', [assetId]);
    await insertAppLog(
      tx,
      'AUDIT',
      'MediaLibrary',
      `${options.actorName} удалил медиафайл ${filename}${options.force && usedBy.length > 0 ? ' (принудительно)' : ''}`,
    );
  });

  const fileRemovedFromDisk = deleteUploadedImageFile(filename);
  return {
    ok: true,
    deletedId: assetId,
    filename,
    fileRemovedFromDisk,
  };
}

// ---------------- GUEST REVIEWS OFFICIAL REPLIES (ARC-149) ----------------

export async function replyToGuestReviewServer(
  db: PgDatabase,
  reviewId: string,
  input: { replyText: string; published?: boolean; actorName: string },
): Promise<GuestReview | null> {
  const cleanReply = sanitizeString(input.replyText, 1500);
  const nowStr = cleanReply ? formatRuDateTime(new Date()) : null;
  const repliedBy = cleanReply ? input.actorName : null;

  const updated = await db.transaction(async (tx) => {
    const existing = await tx.queryOne<{ id: string; published: boolean }>(
      'SELECT id, published FROM guest_reviews WHERE id = $1',
      [reviewId],
    );
    if (!existing) return false;

    const nextPublished = input.published !== undefined ? input.published : Boolean(existing.published);
    await tx.query(
      `UPDATE guest_reviews
       SET reply_text = $1, replied_by = $2, replied_at = $3, published = $4
       WHERE id = $5`,
      [cleanReply, repliedBy, nowStr, nextPublished, reviewId],
    );

    await appendOutboxEvent(tx, {
      eventType: 'storefront:updated',
      aggregateType: 'guest_review',
      aggregateId: reviewId,
      visibility: 'public',
      payload: { reason: 'review_replied', reviewId, published: nextPublished },
    });

    await insertAppLog(
      tx,
      'AUDIT',
      'Reviews',
      cleanReply
        ? `${input.actorName} опубликовал официальный ответ на отзыв ${reviewId}`
        : `${input.actorName} удалил официальный ответ на отзыв ${reviewId}`,
    );
    return true;
  });

  if (!updated) return null;
  const all = await listGuestReviews(db, { publishedOnly: false, limit: 200 });
  return all.find((r) => r.id === reviewId) ?? null;
}

export async function deleteGuestReviewServer(
  db: PgDatabase,
  reviewId: string,
  actorName: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const res = await tx.query('DELETE FROM guest_reviews WHERE id = $1', [reviewId]);
    if (res.rowCount === 0) return false;

    await appendOutboxEvent(tx, {
      eventType: 'storefront:updated',
      aggregateType: 'guest_review',
      aggregateId: reviewId,
      visibility: 'public',
      payload: { reason: 'review_deleted', reviewId },
    });
    await insertAppLog(tx, 'AUDIT', 'Reviews', `${actorName} удалил отзыв ${reviewId}`);
    return true;
  });
}

// ---------------- SEO, SITEMAP & ROBOTS.TXT (ARC-150) ----------------

export function escapeXml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function normalizeBaseUrl(rawBaseUrl: string): string {
  const cleaned = String(rawBaseUrl ?? '').trim().replace(/\/+$/, '');
  if (!cleaned) return 'http://localhost:3000';
  return cleaned;
}

function ruDateToIsoDate(ruDate: string): string {
  const match = String(ruDate ?? '').trim().match(/^(\d{2})\.(\d{2})\.(\d{4})/);
  if (!match) return new Date().toISOString().slice(0, 10);
  return `${match[3]}-${match[2]}-${match[1]}`;
}

export async function buildSitemapXml(
  db: PgQueryExecutor,
  baseUrlRaw: string,
): Promise<{ xml: string; urlCount: number }> {
  const baseUrl = normalizeBaseUrl(baseUrlRaw);
  const [pages, categories] = await Promise.all([
    listContentPages(db),
    listCategories(db),
  ]);

  const todayIso = new Date().toISOString().slice(0, 10);
  const urls: Array<{ loc: string; lastmod: string; changefreq: string; priority: string }> = [
    { loc: `${baseUrl}/`, lastmod: todayIso, changefreq: 'daily', priority: '1.0' },
    { loc: `${baseUrl}/promos`, lastmod: todayIso, changefreq: 'daily', priority: '0.8' },
    { loc: `${baseUrl}/reviews`, lastmod: todayIso, changefreq: 'daily', priority: '0.7' },
  ];

  for (const cat of categories) {
    if (!cat.visible || !cat.slug) continue;
    urls.push({
      loc: `${baseUrl}/?category=${encodeURIComponent(cat.slug)}`,
      lastmod: todayIso,
      changefreq: 'weekly',
      priority: '0.8',
    });
  }

  for (const page of pages) {
    if (page.status !== 'published' || !page.slug) continue;
    urls.push({
      loc: `${baseUrl}/${encodeURIComponent(page.slug)}`,
      lastmod: ruDateToIsoDate(page.updatedAt),
      changefreq: 'monthly',
      priority: '0.6',
    });
  }

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map(
      (u) =>
        `  <url>\n    <loc>${escapeXml(u.loc)}</loc>\n    <lastmod>${escapeXml(u.lastmod)}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`,
    ),
    '</urlset>',
  ];

  return { xml: lines.join('\n'), urlCount: urls.length };
}

export function buildRobotsTxt(baseUrlRaw: string): string {
  const baseUrl = normalizeBaseUrl(baseUrlRaw);
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /api/',
    '',
    `Sitemap: ${baseUrl}/sitemap.xml`,
  ].join('\n');
}

export async function computeSeoDiagnostics(
  db: PgQueryExecutor,
): Promise<SeoDiagnosticsReport> {
  const [pages, categories, products, mediaAssets, storefront] = await Promise.all([
    listContentPages(db),
    listCategories(db),
    listProducts(db),
    listMediaAssetsWithUsage(db),
    getAppSetting<StorefrontConfig | null>(db, 'storefront_config', null),
  ]);

  const issues: SeoDiagnosticIssue[] = [];
  const publishedPages = pages.filter((p) => p.status === 'published');
  const draftPages = pages.filter((p) => p.status === 'draft');

  // Storefront identity checks
  if (!storefront?.brandName?.trim()) {
    issues.push({
      id: 'sf-brand-name',
      severity: 'warning',
      scope: 'storefront',
      entityId: 'storefront',
      entityLabel: 'Витрина',
      message: 'Не задано название бренда для мета-тегов витрины.',
      recommendation: 'Укажите название бренда в настройках витрины.',
    });
  }
  if (!storefront?.brandTagline?.trim()) {
    issues.push({
      id: 'sf-brand-tagline',
      severity: 'info',
      scope: 'storefront',
      entityId: 'storefront',
      entityLabel: 'Витрина',
      message: 'Не заполнен слоган бренда для OpenGraph и описания главной страницы.',
      recommendation: 'Добавьте короткий слоган до 120 символов.',
    });
  }

  // Duplicate SEO titles among published pages
  const titleMap = new Map<string, ContentPage[]>();
  for (const page of publishedPages) {
    const title = page.seoTitle.trim();
    const desc = page.seoDescription.trim();

    if (!title) {
      issues.push({
        id: `page-seo-title-missing-${page.id}`,
        severity: 'error',
        scope: 'page',
        entityId: page.id,
        entityLabel: `Страница «${page.title}»`,
        message: 'Отсутствует SEO Title у опубликованной страницы.',
        recommendation: 'Заполните поле SEO Title (рекомендуется 30–65 символов).',
      });
    } else {
      const key = title.toLowerCase();
      titleMap.set(key, [...(titleMap.get(key) ?? []), page]);
      if (title.length > 65) {
        issues.push({
          id: `page-seo-title-long-${page.id}`,
          severity: 'info',
          scope: 'page',
          entityId: page.id,
          entityLabel: `Страница «${page.title}»`,
          message: `SEO Title длиннее 65 символов (${title.length}) — может обрезаться в поиске.`,
          recommendation: 'Сократите SEO Title до 60–65 символов.',
        });
      }
    }

    if (!desc) {
      issues.push({
        id: `page-seo-desc-missing-${page.id}`,
        severity: 'warning',
        scope: 'page',
        entityId: page.id,
        entityLabel: `Страница «${page.title}»`,
        message: 'Отсутствует SEO Description у опубликованной страницы.',
        recommendation: 'Добавьте краткое описание (80–160 символов) для сниппета в поиске.',
      });
    } else if (desc.length > 170) {
      issues.push({
        id: `page-seo-desc-long-${page.id}`,
        severity: 'info',
        scope: 'page',
        entityId: page.id,
        entityLabel: `Страница «${page.title}»`,
        message: `SEO Description длиннее 170 символов (${desc.length}).`,
        recommendation: 'Сократите описание до 150–165 символов.',
      });
    }

    if (!page.blocks || page.blocks.length === 0) {
      issues.push({
        id: `page-blocks-empty-${page.id}`,
        severity: 'error',
        scope: 'page',
        entityId: page.id,
        entityLabel: `Страница «${page.title}»`,
        message: 'Опубликованная страница не содержит контентных блоков.',
        recommendation: 'Добавьте минимум один текстовый блок или переведите страницу в черновик.',
      });
    }
  }

  for (const [, dupPages] of titleMap.entries()) {
    if (dupPages.length > 1) {
      issues.push({
        id: `page-seo-title-dup-${dupPages[0].id}`,
        severity: 'warning',
        scope: 'page',
        entityId: dupPages[0].id,
        entityLabel: dupPages.map((p) => `«${p.title}»`).join(', '),
        message: 'Обнаружен одинаковый SEO Title у нескольких опубликованных страниц.',
        recommendation: 'Сделайте SEO Title уникальным для каждой страницы.',
      });
    }
  }

  // Products checks (in-stock catalog items)
  const activeProducts = products.filter((p) => p.inStock);
  const productsMissingDesc = activeProducts.filter((p) => !p.shortDescription?.trim());
  if (productsMissingDesc.length > 0) {
    issues.push({
      id: 'products-missing-desc',
      severity: 'warning',
      scope: 'product',
      entityId: productsMissingDesc[0].id,
      entityLabel: `Блюда в меню (${productsMissingDesc.length})`,
      message: `У ${productsMissingDesc.length} активных блюд не заполнено краткое описание.`,
      recommendation: 'Заполните shortDescription для лучшей индексации карточек блюд.',
    });
  }

  const productsMissingImage = activeProducts.filter((p) => !p.image?.trim());
  if (productsMissingImage.length > 0) {
    issues.push({
      id: 'products-missing-image',
      severity: 'info',
      scope: 'product',
      entityId: productsMissingImage[0].id,
      entityLabel: `Блюда без фото (${productsMissingImage.length})`,
      message: `У ${productsMissingImage.length} блюд не загружено изображение.`,
      recommendation: 'Загрузите фотографии блюд в Медиатеке или карточке товара.',
    });
  }

  // Media assets used on storefront missing alt text
  const usedMediaWithoutAlt = mediaAssets.filter((m) => m.usageCount > 0 && !m.altText.trim());
  if (usedMediaWithoutAlt.length > 0) {
    issues.push({
      id: 'media-missing-alt',
      severity: 'warning',
      scope: 'media',
      entityId: usedMediaWithoutAlt[0].id,
      entityLabel: `Медиафайлы (${usedMediaWithoutAlt.length})`,
      message: `У ${usedMediaWithoutAlt.length} используемых изображений не заполнен Alt-текст.`,
      recommendation: 'Добавьте описательный Alt-текст в Медиатеке для доступности и SEO.',
    });
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const infoCount = issues.filter((i) => i.severity === 'info').length;

  const rawPenalty = errorCount * 14 + warningCount * 6 + infoCount * 2;
  const healthScore = Math.max(0, Math.min(100, 100 - rawPenalty));

  const visibleCategoriesCount = categories.filter((c) => c.visible && Boolean(c.slug)).length;
  const sitemapUrlCount = 3 + visibleCategoriesCount + publishedPages.length;

  return {
    healthScore,
    publishedPagesCount: publishedPages.length,
    draftPagesCount: draftPages.length,
    productsCount: products.length,
    mediaAssetsCount: mediaAssets.length,
    sitemapUrlCount,
    issuesCount: {
      error: errorCount,
      warning: warningCount,
      info: infoCount,
    },
    issues,
    generatedAt: new Date().toISOString(),
  };
}

// ---------------- CHAPTER 24: REDIRECTS (301/302), SHARED BLOCKS, MENUS & ROUTE RESOLVER ----------------

const SYSTEM_STOREFRONT_PATHS = new Set([
  '/',
  '/catalog',
  '/favorites',
  '/aktsii',
  '/profile',
  '/history',
]);

export function normalizeCmsPath(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '/';
  const withoutOrigin = trimmed.replace(/^https?:\/\/[^/]+/i, '');
  const withoutHashQuery = withoutOrigin.split(/[?#]/)[0] || '/';
  const withLeading = withoutHashQuery.startsWith('/') ? withoutHashQuery : `/${withoutHashQuery}`;
  const collapsed = withLeading.replace(/\/{2,}/g, '/');
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, '') : '/';
}

export async function listCmsRedirects(db: PgQueryExecutor): Promise<CmsRedirectRecord[]> {
  const { rows } = await db.query<{
    id: string;
    from_path: string;
    to_path: string;
    status_code: number;
    enabled: boolean;
    hits_count: number;
    note: string;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT id, from_path, to_path, status_code, enabled, hits_count, note, created_at, updated_at
     FROM cms_redirects
     ORDER BY updated_at DESC, from_path ASC`,
  );
  return rows.map((r) => ({
    id: r.id,
    fromPath: r.from_path,
    toPath: r.to_path,
    statusCode: r.status_code === 302 ? 302 : 301,
    enabled: Boolean(r.enabled),
    hitsCount: Number(r.hits_count ?? 0),
    note: r.note || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export async function saveCmsRedirectServer(
  db: PgQueryExecutor,
  input: {
    id?: string;
    fromPath: string;
    toPath: string;
    statusCode?: 301 | 302;
    enabled?: boolean;
    note?: string;
  },
): Promise<{ ok: true; redirect: CmsRedirectRecord } | { ok: false; status: number; code: string; error: string }> {
  const fromPath = normalizeCmsPath(input.fromPath);
  const toPath = input.toPath.startsWith('http://') || input.toPath.startsWith('https://')
    ? input.toPath.trim()
    : normalizeCmsPath(input.toPath);

  if (fromPath === '/') {
    return { ok: false, status: 400, code: 'REDIRECT_ROOT_FORBIDDEN', error: 'Нельзя создавать редирект с корневого пути /.' };
  }
  if (fromPath === toPath) {
    return { ok: false, status: 400, code: 'REDIRECT_SELF_LOOP', error: 'Исходный и целевой пути совпадают (циклический редирект).' };
  }

  const nowIso = new Date().toISOString();
  const id = input.id?.trim() || `redir-${crypto.randomUUID().slice(0, 8)}`;
  const statusCode: 301 | 302 = input.statusCode === 302 ? 302 : 301;
  const enabled = input.enabled !== false;
  const note = sanitizeString(input.note ?? '', 240);

  const conflict = await db.queryOne<{ id: string }>(
    'SELECT id FROM cms_redirects WHERE from_path = $1 AND id <> $2',
    [fromPath, id],
  );
  if (conflict) {
    return {
      ok: false,
      status: 409,
      code: 'REDIRECT_PATH_CONFLICT',
      error: `Редирект с пути «${fromPath}» уже существует.`,
    };
  }

  const existing = await db.queryOne<{ created_at: string; hits_count: number }>(
    'SELECT created_at, hits_count FROM cms_redirects WHERE id = $1',
    [id],
  );
  const createdAt = existing?.created_at ?? nowIso;
  const hitsCount = Number(existing?.hits_count ?? 0);

  await db.query(
    `INSERT INTO cms_redirects (id, from_path, to_path, status_code, enabled, hits_count, note, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (id) DO UPDATE SET
       from_path = EXCLUDED.from_path,
       to_path = EXCLUDED.to_path,
       status_code = EXCLUDED.status_code,
       enabled = EXCLUDED.enabled,
       note = EXCLUDED.note,
       updated_at = EXCLUDED.updated_at`,
    [id, fromPath, toPath, statusCode, enabled, hitsCount, note, createdAt, nowIso],
  );

  return {
    ok: true,
    redirect: { id, fromPath, toPath, statusCode, enabled, hitsCount, note, createdAt, updatedAt: nowIso },
  };
}

export async function deleteCmsRedirectServer(db: PgQueryExecutor, id: string): Promise<boolean> {
  const { rows } = await db.query<{ id: string }>('DELETE FROM cms_redirects WHERE id = $1 RETURNING id', [id]);
  return rows.length > 0;
}

export async function listCmsSharedBlocks(db: PgQueryExecutor): Promise<CmsSharedBlockRecord[]> {
  const { rows } = await db.query<{
    id: string;
    slug: string;
    title: string;
    category: string;
    blocks_json: ContentPageBlock[] | string;
    enabled: boolean;
    updated_at: string;
  }>(
    `SELECT id, slug, title, category, blocks_json, enabled, updated_at
     FROM cms_shared_blocks
     ORDER BY title ASC`,
  );
  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    title: r.title,
    category: (r.category as CmsSharedBlockCategory) || 'info',
    blocks: Array.isArray(r.blocks_json) ? r.blocks_json : JSON.parse(String(r.blocks_json || '[]')),
    enabled: Boolean(r.enabled),
    updatedAt: r.updated_at,
  }));
}

export async function saveCmsSharedBlockServer(
  db: PgQueryExecutor,
  input: {
    id?: string;
    slug: string;
    title: string;
    category?: CmsSharedBlockCategory;
    blocks: ContentPageBlock[];
    enabled?: boolean;
  },
): Promise<{ ok: true; block: CmsSharedBlockRecord } | { ok: false; status: number; code: string; error: string }> {
  const slug = sanitizeString(input.slug, 64)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const title = sanitizeString(input.title, 120);
  if (!slug || !title) {
    return { ok: false, status: 400, code: 'SHARED_BLOCK_INVALID', error: 'Укажите название и системный ключ (slug) блока.' };
  }
  const id = input.id?.trim() || `blk-${crypto.randomUUID().slice(0, 8)}`;
  const conflict = await db.queryOne<{ id: string }>(
    'SELECT id FROM cms_shared_blocks WHERE slug = $1 AND id <> $2',
    [slug, id],
  );
  if (conflict) {
    return { ok: false, status: 409, code: 'SHARED_BLOCK_SLUG_CONFLICT', error: `Блок с ключом «${slug}» уже существует.` };
  }
  const category: CmsSharedBlockCategory = input.category ?? 'info';
  const enabled = input.enabled !== false;
  const nowIso = new Date().toISOString();
  const blocks = Array.isArray(input.blocks) ? input.blocks : [];

  await db.query(
    `INSERT INTO cms_shared_blocks (id, slug, title, category, blocks_json, enabled, updated_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
     ON CONFLICT (id) DO UPDATE SET
       slug = EXCLUDED.slug,
       title = EXCLUDED.title,
       category = EXCLUDED.category,
       blocks_json = EXCLUDED.blocks_json,
       enabled = EXCLUDED.enabled,
       updated_at = EXCLUDED.updated_at`,
    [id, slug, title, category, JSON.stringify(blocks), enabled, nowIso],
  );

  return { ok: true, block: { id, slug, title, category, blocks, enabled, updatedAt: nowIso } };
}

export async function deleteCmsSharedBlockServer(db: PgQueryExecutor, id: string): Promise<boolean> {
  const { rows } = await db.query<{ id: string }>('DELETE FROM cms_shared_blocks WHERE id = $1 RETURNING id', [id]);
  return rows.length > 0;
}

const DEFAULT_MENUS: Record<CmsMenuSlot, { title: string; items: CmsMenuItemRecord[] }> = {
  desktop: {
    title: 'Главное меню (Desktop)',
    items: [
      { id: 'menu-d-1', label: 'Меню', href: '/catalog', openInNewTab: false, enabled: true, sortOrder: 1 },
      { id: 'menu-d-2', label: 'Акции', href: '/aktsii', openInNewTab: false, enabled: true, sortOrder: 2 },
      { id: 'menu-d-3', label: 'Доставка и оплата', href: '/page/delivery', openInNewTab: false, enabled: true, sortOrder: 3 },
      { id: 'menu-d-4', label: 'О нас', href: '/page/about', openInNewTab: false, enabled: true, sortOrder: 4 },
    ],
  },
  mobile: {
    title: 'Мобильное меню',
    items: [
      { id: 'menu-m-1', label: 'Главная', href: '/', openInNewTab: false, enabled: true, sortOrder: 1 },
      { id: 'menu-m-2', label: 'Каталог', href: '/catalog', openInNewTab: false, enabled: true, sortOrder: 2 },
      { id: 'menu-m-3', label: 'Акции', href: '/aktsii', openInNewTab: false, enabled: true, sortOrder: 3 },
      { id: 'menu-m-4', label: 'Профиль', href: '/profile', openInNewTab: false, enabled: true, sortOrder: 4 },
    ],
  },
  footer: {
    title: 'Меню в подвале (Footer)',
    items: [
      { id: 'menu-f-1', label: 'Доставка и оплата', href: '/page/delivery', openInNewTab: false, enabled: true, sortOrder: 1 },
      { id: 'menu-f-2', label: 'Политика конфиденциальности', href: '/page/privacy', openInNewTab: false, enabled: true, sortOrder: 2 },
      { id: 'menu-f-3', label: 'Публичная оферта', href: '/page/offer', openInNewTab: false, enabled: true, sortOrder: 3 },
    ],
  },
};

export async function listCmsNavigationMenus(db: PgQueryExecutor): Promise<CmsNavigationMenuRecord[]> {
  const { rows } = await db.query<{
    slot: string;
    title: string;
    items_json: CmsMenuItemRecord[] | string;
    updated_at: string;
  }>('SELECT slot, title, items_json, updated_at FROM cms_navigation_menus');
  const bySlot = new Map<CmsMenuSlot, CmsNavigationMenuRecord>();
  for (const r of rows) {
    const slot = r.slot as CmsMenuSlot;
    bySlot.set(slot, {
      slot,
      title: r.title,
      items: Array.isArray(r.items_json) ? r.items_json : JSON.parse(String(r.items_json || '[]')),
      updatedAt: r.updated_at,
    });
  }
  const nowIso = new Date().toISOString();
  return (['desktop', 'mobile', 'footer'] as CmsMenuSlot[]).map((slot) => {
    const existing = bySlot.get(slot);
    if (existing) return existing;
    return {
      slot,
      title: DEFAULT_MENUS[slot].title,
      items: DEFAULT_MENUS[slot].items,
      updatedAt: nowIso,
    };
  });
}

export async function saveCmsNavigationMenuServer(
  db: PgQueryExecutor,
  slot: CmsMenuSlot,
  input: { title?: string; items: CmsMenuItemRecord[] },
): Promise<CmsNavigationMenuRecord> {
  const nowIso = new Date().toISOString();
  const title = sanitizeString(input.title || DEFAULT_MENUS[slot].title, 100);
  const items: CmsMenuItemRecord[] = (Array.isArray(input.items) ? input.items : []).map((it, idx) => ({
    id: sanitizeString(it.id || `item-${idx + 1}`, 48),
    label: sanitizeString(it.label, 80),
    href: sanitizeString(it.href, 240),
    openInNewTab: Boolean(it.openInNewTab),
    enabled: it.enabled !== false,
    sortOrder: Number.isFinite(it.sortOrder) ? it.sortOrder : idx + 1,
  })).filter((it) => it.label.length > 0 && it.href.length > 0);

  await db.query(
    `INSERT INTO cms_navigation_menus (slot, title, items_json, updated_at)
     VALUES ($1, $2, $3::jsonb, $4)
     ON CONFLICT (slot) DO UPDATE SET
       title = EXCLUDED.title,
       items_json = EXCLUDED.items_json,
       updated_at = EXCLUDED.updated_at`,
    [slot, title, JSON.stringify(items), nowIso],
  );
  return { slot, title, items, updatedAt: nowIso };
}

export async function resolvePublicCmsRoute(
  db: PgQueryExecutor,
  rawPath: string,
): Promise<CmsRouteResolutionResult> {
  const normalized = normalizeCmsPath(rawPath);

  // 1. Active redirects (301/302) take precedence
  const redirect = await db.queryOne<{
    id: string;
    from_path: string;
    to_path: string;
    status_code: number;
  }>(
    'SELECT id, from_path, to_path, status_code FROM cms_redirects WHERE from_path = $1 AND enabled = TRUE',
    [normalized],
  );
  if (redirect) {
    await db.query('UPDATE cms_redirects SET hits_count = hits_count + 1 WHERE id = $1', [redirect.id]);
    return {
      kind: 'redirect',
      statusCode: redirect.status_code === 302 ? 302 : 301,
      fromPath: redirect.from_path,
      toPath: redirect.to_path,
      redirectId: redirect.id,
    };
  }

  // 2. System routes
  if (SYSTEM_STOREFRONT_PATHS.has(normalized) || normalized.startsWith('/product/')) {
    return { kind: 'system', statusCode: 200, path: normalized };
  }

  // 3. Published CMS pages (/page/:slug or /:slug)
  const slugCandidate = normalized.startsWith('/page/')
    ? normalized.slice('/page/'.length)
    : normalized.slice(1);
  if (slugCandidate && !slugCandidate.includes('/')) {
    const pages = await listContentPages(db);
    const matched = pages.find((p) => p.status === 'published' && p.slug.toLowerCase() === slugCandidate.toLowerCase());
    if (matched) {
      return { kind: 'page', statusCode: 200, page: matched };
    }
  }

  // 4. Genuine 404 (ARC-057)
  return { kind: 'not_found', statusCode: 404, path: normalized };
}
