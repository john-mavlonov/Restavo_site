import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../app.ts';
import {
  closeDb,
  initDb,
  insertGuestReview,
  listBranches,
  listProducts,
} from '../db.ts';
import type {
  ContentPage,
  ContentPageRevisionRecord,
  GuestReview,
  MediaAssetRecord,
  SeoDiagnosticsReport,
} from '../../types/domain.ts';

// Minimal valid 1x1 PNG (68 bytes) with genuine PNG magic bytes
const VALID_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('Chapter 15 (ARC-146..ARC-150): CMS Slug Governance, Page Revisions & Rollback, Media Library Usage Protection, Review Official Replies & SEO/Sitemap', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch15-'));
  const uploadsDir = path.join(tmpDir, 'uploads');
  const prevPgDir = process.env.RESTAVO_PG_DIR;
  const prevUploadsDir = process.env.RESTAVO_UPLOADS_DIR;
  const prevDbUrl = process.env.DATABASE_URL;
  process.env.RESTAVO_PG_DIR = tmpDir;
  process.env.RESTAVO_UPLOADS_DIR = uploadsDir;
  delete process.env.DATABASE_URL;

  let server: http.Server | null = null;
  t.after(async () => {
    server?.closeAllConnections?.();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    await closeDb();
    if (prevPgDir === undefined) delete process.env.RESTAVO_PG_DIR;
    else process.env.RESTAVO_PG_DIR = prevPgDir;
    if (prevUploadsDir === undefined) delete process.env.RESTAVO_UPLOADS_DIR;
    else process.env.RESTAVO_UPLOADS_DIR = prevUploadsDir;
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  await closeDb();
  const db = await initDb();
  const { app } = createApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  async function api<T>(
    method: string,
    pathname: string,
    body?: unknown,
    token?: string,
  ): Promise<{ status: number; data: T; text: string; contentType: string }> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return {
      status: res.status,
      data: data as T,
      text,
      contentType: res.headers.get('content-type') ?? '',
    };
  }

  // Bootstrap initial Super Admin
  const setupRes = await api<{ token: string }>('POST', '/api/auth/setup', {
    name: 'Admin Ch15',
    email: 'admin-ch15@restavo.local',
    password: 'StrongPassword123!',
  });
  assert.equal(setupRes.status, 201);
  const adminToken = setupRes.data.token;

  // 1. ARC-146: Slug validation & reserved slug rejection
  const reservedRes = await api<{ error: { code: string } }>(
    'POST',
    '/api/v1/admin/cms/pages',
    {
      title: 'Попытка занять admin',
      slug: 'admin',
      status: 'published',
      placement: 'footer',
      blocks: [{ id: 'b1', type: 'paragraph', body: 'Test' }],
    },
    adminToken,
  );
  assert.equal(reservedRes.status, 422);
  assert.equal(reservedRes.data.error.code, 'INVALID_SLUG');

  // Create published page (creates revision v1)
  const createPage1 = await api<{ page: ContentPage; revision: ContentPageRevisionRecord }>(
    'POST',
    '/api/v1/admin/cms/pages',
    {
      title: 'Условия доставки',
      slug: 'delivery-terms-ch15',
      status: 'published',
      placement: 'header',
      sortOrder: 5,
      seoTitle: 'Условия доставки — Kuro & Rice',
      seoDescription: 'Быстрая доставка за 35 минут по городу.',
      blocks: [
        { id: 'b1', type: 'summary', title: 'Главное', body: 'Версия 1 текста доставки.' },
      ],
      note: 'Первичная публикация',
    },
    adminToken,
  );
  assert.equal(createPage1.status, 200);
  const pageId = createPage1.data.page.id;
  assert.equal(createPage1.data.revision.revision, 1);

  // Duplicate slug conflict (409 SLUG_CONFLICT)
  const dupSlugRes = await api<{ error: { code: string } }>(
    'POST',
    '/api/v1/admin/cms/pages',
    {
      title: 'Дубликат страницы',
      slug: 'delivery-terms-ch15',
      status: 'draft',
      placement: 'hidden',
      blocks: [{ id: 'b1', type: 'paragraph', body: 'Dup' }],
    },
    adminToken,
  );
  assert.equal(dupSlugRes.status, 409);
  assert.equal(dupSlugRes.data.error.code, 'SLUG_CONFLICT');

  // Create a draft page to ensure sitemap excludes drafts
  const draftPageRes = await api<{ page: ContentPage }>(
    'POST',
    '/api/v1/admin/cms/pages',
    {
      title: 'Секретный черновик',
      slug: 'secret-draft-ch15',
      status: 'draft',
      placement: 'hidden',
      blocks: [{ id: 'b1', type: 'paragraph', body: 'Черновик' }],
    },
    adminToken,
  );
  assert.equal(draftPageRes.status, 200);

  // 2. ARC-147: Update page (creates v2) & non-destructive rollback to v1 (creates v3)
  const updatePage2 = await api<{ page: ContentPage; revision: ContentPageRevisionRecord }>(
    'POST',
    '/api/v1/admin/cms/pages',
    {
      id: pageId,
      title: 'Условия доставки (обновлено)',
      slug: 'delivery-terms-ch15',
      status: 'published',
      placement: 'header',
      sortOrder: 5,
      seoTitle: 'Условия доставки 2.0 — Kuro & Rice',
      seoDescription: 'Обновлённое описание доставки.',
      blocks: [
        { id: 'b1', type: 'summary', title: 'Главное', body: 'Версия 2 текста доставки.' },
      ],
      note: 'Редакция v2',
    },
    adminToken,
  );
  assert.equal(updatePage2.status, 200);
  assert.equal(updatePage2.data.revision.revision, 2);

  const revListBefore = await api<{ revisions: ContentPageRevisionRecord[] }>(
    'GET',
    `/api/v1/admin/cms/pages/${encodeURIComponent(pageId)}/revisions`,
    undefined,
    adminToken,
  );
  assert.equal(revListBefore.status, 200);
  assert.equal(revListBefore.data.revisions.length, 2);
  assert.equal(revListBefore.data.revisions[0].revision, 2);

  const restoreRes = await api<{ page: ContentPage; revision: ContentPageRevisionRecord }>(
    'POST',
    `/api/v1/admin/cms/pages/${encodeURIComponent(pageId)}/revisions/1/restore`,
    {},
    adminToken,
  );
  assert.equal(restoreRes.status, 200);
  assert.equal(restoreRes.data.revision.revision, 3);
  assert.equal(restoreRes.data.page.title, 'Условия доставки');
  assert.equal(restoreRes.data.page.blocks[0].body, 'Версия 1 текста доставки.');

  // 3. ARC-148: Media upload -> DB persistence -> live usage tracking -> 409 protection -> forced delete
  const uploadRes = await api<{
    url: string;
    filename: string;
    asset: MediaAssetRecord;
  }>(
    'POST',
    '/api/v1/admin/uploads',
    {
      dataBase64: VALID_PNG_DATA_URI,
      folder: 'menu',
      altText: 'Ролл Филадельфия',
    },
    adminToken,
  );
  assert.equal(uploadRes.status, 201);
  assert.ok(uploadRes.data.asset.id.startsWith('med-'));
  assert.equal(uploadRes.data.asset.folder, 'menu');
  const uploadedUrl = uploadRes.data.url;
  const uploadedAssetId = uploadRes.data.asset.id;
  const uploadedFilename = uploadRes.data.filename;
  assert.ok(fs.existsSync(path.join(uploadsDir, uploadedFilename)), 'File should exist on disk');

  // Attach uploaded URL to a real product to test live usage detection
  const seededProducts = await listProducts(db);
  assert.ok(seededProducts.length > 0);
  const prod = seededProducts[0];
  await db.query('UPDATE products SET image = $1 WHERE id = $2', [
    uploadedUrl,
    prod.id,
  ]);

  const mediaListRes = await api<{ assets: MediaAssetRecord[] }>(
    'GET',
    '/api/v1/admin/media?folder=menu',
    undefined,
    adminToken,
  );
  assert.equal(mediaListRes.status, 200);
  const foundAsset = mediaListRes.data.assets.find((a) => a.id === uploadedAssetId);
  assert.ok(foundAsset, 'Uploaded asset must be listed in media library');
  assert.equal(foundAsset.usageCount, 1);
  assert.equal(foundAsset.usedBy[0].entityType, 'product');
  assert.equal(foundAsset.usedBy[0].entityId, prod.id);

  // Patch alt text
  const patchMedia = await api<{ asset: MediaAssetRecord }>(
    'PATCH',
    `/api/v1/admin/media/${encodeURIComponent(uploadedAssetId)}`,
    { altText: 'Обновлённый Alt-текст блюда' },
    adminToken,
  );
  assert.equal(patchMedia.status, 200);
  assert.equal(patchMedia.data.asset.altText, 'Обновлённый Alt-текст блюда');

  // Normal delete must refuse with 409 MEDIA_IN_USE
  const deleteBlocked = await api<{ error: { code: string } }>(
    'DELETE',
    `/api/v1/admin/media/${encodeURIComponent(uploadedAssetId)}`,
    undefined,
    adminToken,
  );
  assert.equal(deleteBlocked.status, 409);
  assert.equal(deleteBlocked.data.error.code, 'MEDIA_IN_USE');
  assert.ok(fs.existsSync(path.join(uploadsDir, uploadedFilename)), 'File must remain on disk after 409');

  // Forced delete removes DB row + file on disk
  const deleteForced = await api<{ ok: boolean; fileRemovedFromDisk: boolean }>(
    'DELETE',
    `/api/v1/admin/media/${encodeURIComponent(uploadedAssetId)}?force=true`,
    undefined,
    adminToken,
  );
  assert.equal(deleteForced.status, 200);
  assert.equal(deleteForced.data.ok, true);
  assert.equal(deleteForced.data.fileRemovedFromDisk, true);
  assert.equal(fs.existsSync(path.join(uploadsDir, uploadedFilename)), false);

  // 4. ARC-149: Guest Review Official Reply & Spam Deletion
  const branches = await listBranches(db);
  const createdReview = await insertGuestReview(db, {
    branchId: branches[0].id,
    orderNumber: 'KR-CH15-1',
    authorName: 'Анна Тестовая',
    rating: 5,
    comment: 'Очень вкусные роллы и быстрая доставка!',
  });

  const replyRes = await api<{ review: GuestReview }>(
    'POST',
    `/api/v1/admin/reviews/${encodeURIComponent(createdReview.id)}/reply`,
    {
      replyText: 'Анна, благодарим за высокую оценку! Ждём вас снова.',
      published: true,
    },
    adminToken,
  );
  assert.equal(replyRes.status, 200);
  assert.equal(
    replyRes.data.review.replyText,
    'Анна, благодарим за высокую оценку! Ждём вас снова.',
  );
  assert.equal(replyRes.data.review.repliedBy, 'Admin Ch15');
  assert.ok(replyRes.data.review.repliedAt);

  // Verify official reply is returned on public storefront reviews endpoint
  const publicReviewsRes = await api<{ reviews: GuestReview[] }>('GET', '/api/public/reviews');
  assert.equal(publicReviewsRes.status, 200);
  const publicReview = publicReviewsRes.data.reviews.find((r) => r.id === createdReview.id);
  assert.ok(publicReview);
  assert.equal(
    publicReview.replyText,
    'Анна, благодарим за высокую оценку! Ждём вас снова.',
  );

  // Delete spam review
  const delReviewRes = await api<{ ok: boolean }>(
    'DELETE',
    `/api/v1/admin/reviews/${encodeURIComponent(createdReview.id)}`,
    undefined,
    adminToken,
  );
  assert.equal(delReviewRes.status, 200);
  assert.equal(delReviewRes.data.ok, true);

  // 5. ARC-150: Real /sitemap.xml, /robots.txt, and SEO Diagnostics
  const sitemapRes = await api<string>('GET', '/sitemap.xml');
  assert.equal(sitemapRes.status, 200);
  assert.match(sitemapRes.contentType, /application\/xml/i);
  assert.ok(sitemapRes.text.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'));
  assert.ok(
    sitemapRes.text.includes('/delivery-terms-ch15'),
    'Published page must appear in sitemap.xml',
  );
  assert.equal(
    sitemapRes.text.includes('/secret-draft-ch15'),
    false,
    'Draft page must be excluded from sitemap.xml',
  );

  const robotsRes = await api<string>('GET', '/robots.txt');
  assert.equal(robotsRes.status, 200);
  assert.match(robotsRes.contentType, /text\/plain/i);
  assert.ok(robotsRes.text.includes('Disallow: /admin'));
  assert.ok(robotsRes.text.includes('Disallow: /api/'));
  assert.ok(robotsRes.text.includes('/sitemap.xml'));

  // Create a published page with missing SEO fields to verify SEO diagnostics detects real issues
  const badSeoPage = await api<{ page: ContentPage }>(
    'POST',
    '/api/v1/admin/cms/pages',
    {
      title: 'Страница без SEO',
      slug: 'missing-seo-ch15',
      status: 'published',
      placement: 'footer',
      seoTitle: '',
      seoDescription: '',
      blocks: [],
    },
    adminToken,
  );
  assert.equal(badSeoPage.status, 200);

  const seoDiagRes = await api<{ report: SeoDiagnosticsReport }>(
    'GET',
    '/api/v1/admin/cms/seo-diagnostics',
    undefined,
    adminToken,
  );
  assert.equal(seoDiagRes.status, 200);
  assert.ok(seoDiagRes.data.report.healthScore < 100);
  assert.ok(seoDiagRes.data.report.issuesCount.error >= 2);
  assert.ok(
    seoDiagRes.data.report.issues.some((i) => i.entityId === badSeoPage.data.page.id),
    'SEO diagnostics must flag the page missing seoTitle and blocks',
  );

  // Clean up test CMS page via DELETE endpoint
  const delPageRes = await api<{ ok: boolean }>(
    'DELETE',
    `/api/v1/admin/cms/pages/${encodeURIComponent(badSeoPage.data.page.id)}`,
    undefined,
    adminToken,
  );
  assert.equal(delPageRes.status, 200);
  assert.equal(delPageRes.data.ok, true);

  // ---------------- Chapter 24: 301/302 Redirects, 404 Resolver, Shared Blocks & Menus ----------------
  const notFoundRes = await api<{ resolution: { kind: string; statusCode: number; path: string } }>(
    'GET',
    '/api/v1/public/pages/resolve?path=/non-existent-route-xyz',
  );
  assert.equal(notFoundRes.status, 200);
  assert.equal(notFoundRes.data.resolution.kind, 'not_found');
  assert.equal(notFoundRes.data.resolution.statusCode, 404);

  const loopRes = await api<{ error: { code: string } }>(
    'POST',
    '/api/v1/admin/cms/redirects',
    { fromPath: '/same-path', toPath: '/same-path', statusCode: 301 },
    adminToken,
  );
  assert.equal(loopRes.status, 400);

  const createRedir = await api<{ redirect: { id: string; fromPath: string; toPath: string; statusCode: number } }>(
    'POST',
    '/api/v1/admin/cms/redirects',
    { fromPath: '/old-promo-2025', toPath: '/aktsii', statusCode: 301, note: 'Promo URL migration' },
    adminToken,
  );
  assert.equal(createRedir.status, 200);
  assert.equal(createRedir.data.redirect.fromPath, '/old-promo-2025');

  const resolvedRedir = await api<{ resolution: { kind: string; statusCode: number; toPath: string } }>(
    'GET',
    '/api/v1/public/pages/resolve?path=/old-promo-2025',
  );
  assert.equal(resolvedRedir.status, 200);
  assert.equal(resolvedRedir.data.resolution.kind, 'redirect');
  assert.equal(resolvedRedir.data.resolution.statusCode, 301);
  assert.equal(resolvedRedir.data.resolution.toPath, '/aktsii');

  const createBlock = await api<{ block: { id: string; slug: string; title: string } }>(
    'POST',
    '/api/v1/admin/cms/shared-blocks',
    {
      slug: 'delivery-notice',
      title: 'Условия доставки',
      category: 'delivery',
      blocks: [{ id: 'b1', type: 'paragraph', body: 'Доставка от 45 минут по всему городу.' }],
    },
    adminToken,
  );
  assert.equal(createBlock.status, 200);
  assert.equal(createBlock.data.block.slug, 'delivery-notice');

  const publicBlocks = await api<{ blocks: { slug: string }[] }>('GET', '/api/v1/public/shared-blocks');
  assert.equal(publicBlocks.status, 200);
  assert.ok(publicBlocks.data.blocks.some((b) => b.slug === 'delivery-notice'));

  const saveMenu = await api<{ menu: { slot: string; items: { label: string }[] } }>(
    'PUT',
    '/api/v1/admin/cms/menus/footer',
    {
      title: 'Подвал сайта',
      items: [
        { id: 'f1', label: 'Доставка', href: '/page/delivery', openInNewTab: false, enabled: true, sortOrder: 1 },
        { id: 'f2', label: 'Оферта', href: '/page/offer', openInNewTab: false, enabled: true, sortOrder: 2 },
      ],
    },
    adminToken,
  );
  assert.equal(saveMenu.status, 200);
  assert.equal(saveMenu.data.menu.items.length, 2);

  const publicMenus = await api<{ menus: { slot: string; items: { label: string }[] }[] }>('GET', '/api/v1/public/menus');
  assert.equal(publicMenus.status, 200);
  const footerMenu = publicMenus.data.menus.find((m) => m.slot === 'footer');
  assert.ok(footerMenu && footerMenu.items.some((i) => i.label === 'Оферта'));

  await api('DELETE', `/api/v1/admin/cms/redirects/${encodeURIComponent(createRedir.data.redirect.id)}`, undefined, adminToken);
  await api('DELETE', `/api/v1/admin/cms/shared-blocks/${encodeURIComponent(createBlock.data.block.id)}`, undefined, adminToken);
});
