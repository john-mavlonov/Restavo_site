import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import ExcelJS from 'exceljs';
import { createApp } from '../app.ts';
import { closeDb, initDb, listCategories, listOrders, listProducts } from '../db.ts';
import { enqueueJob } from './jobQueue.ts';
import { WorkerRunner } from './workerRunner.ts';
import type {
  BulkProductExecuteResult,
  BulkProductPreviewResult,
  CatalogCollectionRecord,
  CatalogImportJobRecord,
  CatalogImportPreviewResult,
  CatalogRecommendationsConfig,
  CatalogSortingConfig,
  CatalogYmlFeedConfigView,
  Category,
  EntityDependencyMap,
  Product,
  ProductPopularityStatRecord,
  ResolvedRecommendationsResult,
} from '../../types/domain.ts';

test('Chapter 17 (ARC-067, ARC-069, ARC-070, ARC-075, ARC-078, ARC-079, ARC-080): Collections, Real Popularity, 3 Independent Recommendations, Governed Deletion, Bulk Ops, 4-Format I/O & YML Feed', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-ch17-'));
  const prevPgDir = process.env.RESTAVO_PG_DIR;
  const prevDbUrl = process.env.DATABASE_URL;

  process.env.RESTAVO_PG_DIR = tmpDir;
  delete process.env.DATABASE_URL;

  let appServer: http.Server | null = null;

  t.after(async () => {
    appServer?.closeAllConnections?.();
    if (appServer) {
      await new Promise<void>((resolve) => appServer!.close(() => resolve()));
    }
    await closeDb();
    if (prevPgDir === undefined) delete process.env.RESTAVO_PG_DIR;
    else process.env.RESTAVO_PG_DIR = prevPgDir;
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  await closeDb();
  const db = await initDb();
  const { app } = createApp();
  appServer = http.createServer(app);
  await new Promise<void>((resolve) => appServer!.listen(0, '127.0.0.1', resolve));
  const { port } = appServer.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  // Bootstrap initial Super Admin in fresh DB
  const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Admin Ch17',
      email: 'admin-ch17@restavo.local',
      password: 'StrongPassword123!',
    }),
  });
  assert.equal(setupRes.status, 201);
  const loginData = (await setupRes.json()) as { token: string };
  assert.ok(loginData.token);
  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${loginData.token}`,
  };

  // Load baseline catalog
  const wsData = {
    products: await listProducts(db),
    categories: await listCategories(db),
  };
  assert.ok(wsData.products.length >= 4, 'Seeded catalog should have at least 4 products');
  assert.ok(wsData.categories.length >= 2, 'Seeded catalog should have at least 2 categories');

  const initialProductCount = wsData.products.length;
  const prodCategoryMapBefore = new Map(wsData.products.map((p) => [p.id, p.categoryId]));
  const ordersBefore = await listOrders(db);
  const initialOrdersCount = ordersBefore.length;

  // ============================================================================
  // 1. COLLECTIONS (ARC-069, ARC-078): auto AND rules, hybrid pinning, public API
  // ============================================================================
  const pinnedProduct = wsData.products[0];
  const autoColPreviewRes = await fetch(`${baseUrl}/api/v1/admin/catalog/collections/preview`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      mode: 'hybrid',
      matchMode: 'all',
      rules: [
        { field: 'inStock', operator: 'eq', value: true },
        { field: 'price', operator: 'lte', value: 1200 },
      ],
      pinnedProductIds: [pinnedProduct.id],
    }),
  });
  assert.equal(autoColPreviewRes.status, 200);
  const previewPayload = (await autoColPreviewRes.json()) as {
    preview: { totalMatched: number; products: { id: string; pinned: boolean }[] };
  };
  assert.ok(previewPayload.preview.totalMatched >= 1);
  assert.equal(previewPayload.preview.products[0].id, pinnedProduct.id, 'Pinned product must appear first');
  assert.equal(previewPayload.preview.products[0].pinned, true);

  const createColRes = await fetch(`${baseUrl}/api/v1/admin/catalog/collections`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      name: 'До 1200 ₽ + выбор шефа',
      slug: 'under-1200-chef',
      description: 'Автоподборка с пином',
      mode: 'hybrid',
      visible: true,
      sortOrder: 1,
      matchMode: 'all',
      rules: [
        { field: 'inStock', operator: 'eq', value: true },
        { field: 'price', operator: 'lte', value: 1200 },
      ],
      pinnedProductIds: [pinnedProduct.id],
    }),
  });
  assert.equal(createColRes.status, 201);
  const createdCol = ((await createColRes.json()) as { collection: CatalogCollectionRecord }).collection;
  assert.equal(createdCol.slug, 'under-1200-chef');

  const publicColsRes = await fetch(`${baseUrl}/api/v1/public/collections`);
  assert.equal(publicColsRes.status, 200);
  const publicColsData = (await publicColsRes.json()) as {
    collections: { id: string; slug: string; productIds: string[] }[];
  };
  const foundPubCol = publicColsData.collections.find((c) => c.id === createdCol.id);
  assert.ok(foundPubCol, 'Created visible collection must appear in public /collections');
  assert.equal(foundPubCol.productIds[0], pinnedProduct.id);

  // Verify collections do NOT duplicate products or alter product.categoryId
  const productsAfterCol = await listProducts(db);
  assert.equal(productsAfterCol.length, initialProductCount, 'Collections must not duplicate products');
  for (const p of productsAfterCol) {
    assert.equal(p.categoryId, prodCategoryMapBefore.get(p.id), 'Collections must not mutate product.categoryId');
  }

  // ============================================================================
  // 2. REAL POPULARITY & SORTING (ARC-075) + WORKER JOB
  // ============================================================================
  const recalcRes = await fetch(`${baseUrl}/api/v1/admin/catalog/popularity/recalculate`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({}),
  });
  assert.equal(recalcRes.status, 200);
  const recalcData = (await recalcRes.json()) as {
    scannedOrders: number;
    updatedProducts: number;
    topProducts: ProductPopularityStatRecord[];
  };
  assert.ok(recalcData.scannedOrders >= 1, 'Should scan confirmed seeded orders');
  assert.ok(recalcData.updatedProducts >= 1, 'Should update popularity stats for ordered products');

  // Verify periodic worker job `catalog.recalculate_popularity`
  const enqueued = await enqueueJob(db, {
    jobType: 'catalog.recalculate_popularity',
    queue: 'maintenance',
    priority: 50,
    payload: { reason: 'chapter17_test' },
    idempotencyKey: `test-recalc-pop-${Date.now()}`,
  });
  assert.ok(enqueued.job.id);
  const runner = new WorkerRunner({
    workerId: 'ch17-test-worker',
    dbProvider: async () => db,
    enablePeriodicScheduler: false,
  });
  await runner.tickOnce(db);
  const jobCheck = await db.query<{ status: string }>(
    `SELECT status FROM background_jobs WHERE id = $1`,
    [enqueued.job.id],
  );
  assert.equal(jobCheck.rows[0]?.status, 'completed');

  // Save sorting config
  const saveSortRes = await fetch(`${baseUrl}/api/v1/admin/catalog/sorting`, {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({
      defaultSort: 'popular',
      allowedSorts: ['popular', 'price_asc', 'price_desc', 'newest', 'manual'],
    }),
  });
  assert.equal(saveSortRes.status, 200);
  const getSortRes = await fetch(`${baseUrl}/api/v1/admin/catalog/sorting`, { headers: authHeaders });
  assert.equal(getSortRes.status, 200);
  const sortData = (await getSortRes.json()) as {
    config: CatalogSortingConfig;
    stats: ProductPopularityStatRecord[];
  };
  assert.equal(sortData.config.defaultSort, 'popular');
  assert.ok(sortData.stats.length >= 1);

  // ============================================================================
  // 3. 3 INDEPENDENT RECOMMENDATION ENGINES (ARC-079) — ZERO HARDCODED 490
  // ============================================================================
  const highPriceProduct = wsData.products.find((p) => p.price > 490 && p.inStock) ?? wsData.products[0];
  const anchorProduct = wsData.products.find((p) => p.id !== highPriceProduct.id && p.inStock)!;
  const similarPick = wsData.products.find(
    (p) => p.id !== highPriceProduct.id && p.id !== anchorProduct.id && p.inStock,
  )!;
  const relatedPick = wsData.products.find(
    (p) =>
      p.id !== highPriceProduct.id &&
      p.id !== anchorProduct.id &&
      p.id !== similarPick.id &&
      p.inStock,
  )!;

  const getRecsRes = await fetch(`${baseUrl}/api/v1/admin/catalog/recommendations`, {
    headers: authHeaders,
  });
  assert.equal(getRecsRes.status, 200);
  const currentRecs = ((await getRecsRes.json()) as { config: CatalogRecommendationsConfig }).config;

  const saveRecsRes = await fetch(`${baseUrl}/api/v1/admin/catalog/recommendations`, {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({
      similar: {
        ...currentRecs.similar,
        enabled: true,
        maxItems: 4,
        manualMap: { [anchorProduct.id]: [similarPick.id] },
        useSameCategory: false,
        useCoPurchase: false,
        fallbackToPopular: false,
      },
      related: {
        ...currentRecs.related,
        enabled: true,
        maxItems: 4,
        manualMap: { [anchorProduct.id]: [relatedPick.id] },
        useSameCategory: false,
        useCoPurchase: false,
        fallbackToPopular: false,
      },
      cart: {
        ...currentRecs.cart,
        enabled: true,
        maxItems: 4,
        globalProductIds: [highPriceProduct.id],
        useCoPurchase: false,
        useSameCategory: false,
        fallbackToPopular: false,
        minPrice: null,
        maxPrice: null,
      },
    }),
  });
  assert.equal(saveRecsRes.status, 200);

  // Verify cart engine returns >490₽ configured item
  assert.ok(highPriceProduct.price > 490, 'Test product must have price > 490 to prove no 490₽ hardcode');
  const cartRecRes = await fetch(
    `${baseUrl}/api/v1/public/recommendations?kind=cart&cartProductIds=${encodeURIComponent(anchorProduct.id)}`,
  );
  assert.equal(cartRecRes.status, 200);
  const cartRecData = (await cartRecRes.json()) as ResolvedRecommendationsResult;
  assert.ok(
    cartRecData.items.some((i) => i.productId === highPriceProduct.id),
    'Cart engine must return configured product even when price > 490',
  );

  // Verify similar & related are strictly independent from each other and from cart
  const simRecRes = await fetch(
    `${baseUrl}/api/v1/public/recommendations?kind=similar&productId=${encodeURIComponent(anchorProduct.id)}`,
  );
  assert.equal(simRecRes.status, 200);
  const simRecData = (await simRecRes.json()) as ResolvedRecommendationsResult;
  assert.deepEqual(
    simRecData.items.map((i) => i.productId),
    [similarPick.id],
    'Similar engine must return its own manual map without cart/related interference',
  );

  const relRecRes = await fetch(
    `${baseUrl}/api/v1/public/recommendations?kind=related&productId=${encodeURIComponent(anchorProduct.id)}`,
  );
  assert.equal(relRecRes.status, 200);
  const relRecData = (await relRecRes.json()) as ResolvedRecommendationsResult;
  assert.equal(
    relRecData.items[0]?.productId,
    relatedPick.id,
    'Related engine must prioritize its own manual map independently',
  );
  assert.equal(
    relRecData.items.some((i) => i.productId === similarPick.id || i.productId === highPriceProduct.id),
    false,
    'Related engine must stay isolated from similar and cart configs',
  );

  // ============================================================================
  // 4. BULK OPERATIONS (ARC-070): preview + conflicts + execute + row-by-row report
  // ============================================================================
  const bulkTargets = [wsData.products[0], wsData.products[1]];
  const expectedNewPrices = bulkTargets.map((p) => Math.max(10, Math.round((p.price * 1.1) / 10) * 10));

  const bulkPreviewRes = await fetch(`${baseUrl}/api/v1/admin/products/bulk/preview`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      operation: 'adjust_price_percent',
      productIds: [bulkTargets[0].id, bulkTargets[1].id, 'prod-nonexistent-999'],
      percent: 10,
      roundStep: 10,
    }),
  });
  assert.equal(bulkPreviewRes.status, 200);
  const bulkPreviewData = ((await bulkPreviewRes.json()) as { preview: BulkProductPreviewResult }).preview;
  assert.equal(bulkPreviewData.totalSelected, 3);
  assert.equal(bulkPreviewData.conflictsCount, 1);
  assert.equal(bulkPreviewData.willChangeCount, 2);

  const bulkExecRes = await fetch(`${baseUrl}/api/v1/admin/products/bulk/execute`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      operation: 'adjust_price_percent',
      productIds: [bulkTargets[0].id, bulkTargets[1].id, 'prod-nonexistent-999'],
      percent: 10,
      roundStep: 10,
    }),
  });
  assert.equal(bulkExecRes.status, 200);
  const bulkExecData = ((await bulkExecRes.json()) as { result: BulkProductExecuteResult }).result;
  assert.equal(bulkExecData.succeededCount, 2);
  assert.equal(bulkExecData.failedCount, 1);
  assert.equal(bulkExecData.rows.length, 3);

  const productsAfterBulk = await listProducts(db);
  const updatedP0 = productsAfterBulk.find((p) => p.id === bulkTargets[0].id)!;
  const updatedP1 = productsAfterBulk.find((p) => p.id === bulkTargets[1].id)!;
  assert.equal(updatedP0.price, expectedNewPrices[0]);
  assert.equal(updatedP1.price, expectedNewPrices[1]);
  assert.equal(updatedP0.price % 10, 0, 'Rounded price must be multiple of roundStep 10');

  // ============================================================================
  // 5. GOVERNED DELETION (ARC-067): category transfer enforcement + order snapshot safety
  // ============================================================================
  const catWithProducts = wsData.categories.find((c) =>
    wsData.products.some((p) => p.categoryId === c.id),
  )!;
  const targetTransferCat = wsData.categories.find((c) => c.id !== catWithProducts.id)!;
  const productsInCatCount = wsData.products.filter((p) => p.categoryId === catWithProducts.id).length;
  assert.ok(productsInCatCount >= 1);

  const catDepsRes = await fetch(
    `${baseUrl}/api/v1/admin/categories/${encodeURIComponent(catWithProducts.id)}/dependencies`,
    { headers: authHeaders },
  );
  assert.equal(catDepsRes.status, 200);
  const catDeps = ((await catDepsRes.json()) as { dependencies: EntityDependencyMap }).dependencies;
  assert.equal(catDeps.requiresTargetCategory, true);
  assert.equal(catDeps.canDeleteDirectly, false);

  // Attempt deletion WITHOUT targetCategoryId -> MUST be rejected with 422
  const rejectDelCatRes = await fetch(
    `${baseUrl}/api/v1/admin/categories/${encodeURIComponent(catWithProducts.id)}`,
    {
      method: 'DELETE',
      headers: authHeaders,
      body: JSON.stringify({}),
    },
  );
  assert.equal(rejectDelCatRes.status, 422);
  const rejectDelCatBody = (await rejectDelCatRes.json()) as { error?: { code?: string } };
  assert.equal(rejectDelCatBody.error?.code, 'CATEGORY_HAS_PRODUCTS_TRANSFER_REQUIRED');

  // Delete WITH valid targetCategoryId -> atomic product transfer
  const okDelCatRes = await fetch(
    `${baseUrl}/api/v1/admin/categories/${encodeURIComponent(catWithProducts.id)}`,
    {
      method: 'DELETE',
      headers: authHeaders,
      body: JSON.stringify({ targetCategoryId: targetTransferCat.id }),
    },
  );
  assert.equal(okDelCatRes.status, 200);
  const okDelCatBody = (await okDelCatRes.json()) as {
    ok: boolean;
    transferredProductsCount: number;
    targetCategoryId: string;
  };
  assert.equal(okDelCatBody.ok, true);
  assert.equal(okDelCatBody.transferredProductsCount, productsInCatCount);
  assert.equal(okDelCatBody.targetCategoryId, targetTransferCat.id);

  // Verify zero orphaned products in deleted category
  const productsAfterCatDel = await listProducts(db);
  assert.equal(
    productsAfterCatDel.filter((p) => p.categoryId === catWithProducts.id).length,
    0,
    'Zero products should remain in deleted category',
  );

  // Governed product delete (check dependencies + delete + verify historical orders intact)
  const productToDelete = productsAfterCatDel[productsAfterCatDel.length - 1];
  const prodDepsRes = await fetch(
    `${baseUrl}/api/v1/admin/products/${encodeURIComponent(productToDelete.id)}/dependencies`,
    { headers: authHeaders },
  );
  assert.equal(prodDepsRes.status, 200);
  const prodDeps = ((await prodDepsRes.json()) as { dependencies: EntityDependencyMap }).dependencies;
  assert.equal(prodDeps.entityType, 'product');

  const delProdRes = await fetch(
    `${baseUrl}/api/v1/admin/products/${encodeURIComponent(productToDelete.id)}`,
    { method: 'DELETE', headers: authHeaders },
  );
  assert.equal(delProdRes.status, 200);
  const ordersAfterDel = await listOrders(db);
  assert.equal(
    ordersAfterDel.length,
    initialOrdersCount,
    'Historical orders must stay completely intact after governed deletion',
  );

  // ============================================================================
  // 6. 4-FORMAT IMPORT/EXPORT (CSV, XLSX, YML, JSON), DEDUP & YML TOKEN (ARC-080)
  // ============================================================================
  // Export CSV (check raw bytes because Fetch Response.text() strips UTF-8 BOM per spec)
  const expCsvRes = await fetch(`${baseUrl}/api/v1/admin/catalog/export?format=csv`, {
    headers: { Authorization: `Bearer ${loginData.token}` },
  });
  assert.equal(expCsvRes.status, 200);
  const expCsvBuf = Buffer.from(await expCsvRes.arrayBuffer());
  assert.equal(expCsvBuf[0], 0xef, 'CSV export must start with UTF-8 BOM byte 0xEF');
  assert.equal(expCsvBuf[1], 0xbb, 'CSV export must start with UTF-8 BOM byte 0xBB');
  assert.equal(expCsvBuf[2], 0xbf, 'CSV export must start with UTF-8 BOM byte 0xBF');
  const expCsvText = expCsvBuf.toString('utf8');
  assert.ok(expCsvText.includes('externalId'));

  // Export XLSX (verify real OOXML zip signature PK)
  const expXlsxRes = await fetch(`${baseUrl}/api/v1/admin/catalog/export?format=xlsx`, {
    headers: { Authorization: `Bearer ${loginData.token}` },
  });
  assert.equal(expXlsxRes.status, 200);
  const expXlsxBuf = Buffer.from(await expXlsxRes.arrayBuffer());
  assert.equal(expXlsxBuf[0], 0x50, 'XLSX must start with PK zip magic byte P');
  assert.equal(expXlsxBuf[1], 0x4b, 'XLSX must start with PK zip magic byte K');

  // Export YML
  const expYmlRes = await fetch(`${baseUrl}/api/v1/admin/catalog/export?format=yml`, {
    headers: { Authorization: `Bearer ${loginData.token}` },
  });
  assert.equal(expYmlRes.status, 200);
  const expYmlText = await expYmlRes.text();
  assert.ok(expYmlText.includes('<yml_catalog') && expYmlText.includes('<offers>'));

  // Export JSON
  const expJsonRes = await fetch(`${baseUrl}/api/v1/admin/catalog/export?format=json`, {
    headers: { Authorization: `Bearer ${loginData.token}` },
  });
  assert.equal(expJsonRes.status, 200);
  const expJsonBody = (await expJsonRes.json()) as { products: Product[] };
  assert.ok(Array.isArray(expJsonBody.products) && expJsonBody.products.length >= 1);

  // Build a real XLSX workbook via exceljs with 1 new product (`externalId: 'ext-xlsx-01'`)
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Catalog');
  ws.addRow(['externalId', 'name', 'categoryId', 'price', 'weightGrams', 'inStock', 'shortDescription']);
  ws.addRow(['ext-xlsx-01', 'Ролл Импорт XLSX', targetTransferCat.id, 770, 250, 'true', 'Тестовый импорт XLSX']);
  const xlsxArrBuf = await wb.xlsx.writeBuffer();
  const xlsxBase64 = Buffer.from(xlsxArrBuf).toString('base64');

  const importPreviewRes = await fetch(`${baseUrl}/api/v1/admin/catalog/import/preview`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      format: 'xlsx',
      content: xlsxBase64,
      isBase64: true,
      conflictPolicy: 'upsert_by_external_id',
    }),
  });
  assert.equal(importPreviewRes.status, 200);
  const importPreviewData = ((await importPreviewRes.json()) as { preview: CatalogImportPreviewResult }).preview;
  assert.equal(importPreviewData.createCount, 1);
  assert.equal(importPreviewData.errorCount, 0);

  const importExec1Res = await fetch(`${baseUrl}/api/v1/admin/catalog/import/execute`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      format: 'xlsx',
      content: xlsxBase64,
      isBase64: true,
      conflictPolicy: 'upsert_by_external_id',
    }),
  });
  assert.equal(importExec1Res.status, 200);
  const importJob1 = ((await importExec1Res.json()) as { job: CatalogImportJobRecord }).job;
  assert.equal(importJob1.createdCount, 1);
  assert.equal(importJob1.updatedCount, 0);

  // Re-import the SAME externalId via CSV with updated price (820) -> MUST deduplicate (0 created, 1 updated)
  const reimportCsv = `externalId,name,categoryId,price,weightGrams,inStock\next-xlsx-01,Ролл Импорт Обновлённый,${targetTransferCat.id},820,260,true\n`;
  const importExec2Res = await fetch(`${baseUrl}/api/v1/admin/catalog/import/execute`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      format: 'csv',
      content: reimportCsv,
      conflictPolicy: 'upsert_by_external_id',
    }),
  });
  assert.equal(importExec2Res.status, 200);
  const importJob2 = ((await importExec2Res.json()) as { job: CatalogImportJobRecord }).job;
  assert.equal(importJob2.createdCount, 0, 'Re-import by externalId must NOT create duplicates');
  assert.equal(importJob2.updatedCount, 1, 'Re-import by externalId must update existing product');

  const productsAfterImport = await listProducts(db);
  const matchedExt = productsAfterImport.filter((p) => p.externalId === 'ext-xlsx-01');
  assert.equal(matchedExt.length, 1, 'Exactly one product with externalId ext-xlsx-01 should exist');
  assert.equal(matchedExt[0].price, 820);
  assert.equal(matchedExt[0].name, 'Ролл Импорт Обновлённый');

  // Verify import job log
  const jobsRes = await fetch(`${baseUrl}/api/v1/admin/catalog/import/jobs`, { headers: authHeaders });
  assert.equal(jobsRes.status, 200);
  const jobsData = (await jobsRes.json()) as { jobs: CatalogImportJobRecord[] };
  assert.ok(jobsData.jobs.length >= 2, 'Import jobs log must record both imports');

  // YML Feed Vault-token protection
  const ymlCfgRes = await fetch(`${baseUrl}/api/v1/admin/catalog/yml-feed/config`, {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({
      enabled: true,
      requireToken: true,
      rotateToken: true,
      shopName: 'Kuro & Rice Test',
      companyName: 'Kuro & Rice LLC',
      siteUrl: 'https://kuro.test',
      includeOutOfStock: false,
    }),
  });
  assert.equal(ymlCfgRes.status, 200);
  const ymlCfgData = (await ymlCfgRes.json()) as {
    config: CatalogYmlFeedConfigView;
    generatedToken?: string;
  };
  assert.equal(ymlCfgData.config.requireToken, true);
  assert.ok(ymlCfgData.generatedToken && ymlCfgData.generatedToken.length >= 16);

  // Without token -> 401 YML_TOKEN_INVALID
  const ymlNoTokenRes = await fetch(`${baseUrl}/api/v1/public/catalog.yml`);
  assert.equal(ymlNoTokenRes.status, 401);
  const ymlNoTokenBody = (await ymlNoTokenRes.json()) as { error?: { code?: string } };
  assert.equal(ymlNoTokenBody.error?.code, 'YML_TOKEN_INVALID');

  // With valid token -> 200 XML containing our imported item
  const ymlOkRes = await fetch(
    `${baseUrl}/api/v1/public/catalog.yml?token=${encodeURIComponent(ymlCfgData.generatedToken)}`,
  );
  assert.equal(ymlOkRes.status, 200);
  const ymlOkText = await ymlOkRes.text();
  assert.ok(ymlOkText.includes('<yml_catalog'), 'Valid token must return YML XML');
  assert.ok(ymlOkText.includes('Ролл Импорт Обновлённый'), 'YML feed must include updated imported product');
});
