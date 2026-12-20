import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { checkProjectBoundaries } from '../../scripts/check-boundaries.mjs';
import { createApp } from './app.ts';
import { hashPassword, signSessionToken } from './auth.ts';
import { closeDb, createUserRecord, getDb } from './db.ts';

interface BoundaryReport {
  ok: boolean;
  checkedFilesCount: number;
  modulesCount: number;
  violations: { rule: string; file: string; target: string; message: string }[];
}

test('Modular monolith boundary check passes on real RESTAVO repository with 14 domain modules', () => {
  const report = checkProjectBoundaries(process.cwd()) as BoundaryReport;
  assert.equal(report.ok, true, `Boundary violations found: ${JSON.stringify(report.violations)}`);
  assert.ok(report.modulesCount >= 14, `Expected >= 14 domain modules, got ${report.modulesCount}`);
  assert.ok(report.checkedFilesCount >= 50);
});

test('Boundary checker rejects forbidden cross-module internal import, cycles, and client->server leaks', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-boundaries-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'src/server/modules/orders'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'src/server/modules/catalog'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'src/components/views'), { recursive: true });

    // Valid public index files, except a cycle between orders <-> catalog
    fs.writeFileSync(
      path.join(tmpDir, 'src/server/modules/orders/index.ts'),
      "import { catalogHelper } from '../catalog/index.ts';\nexport const ordersHelper = () => catalogHelper();\n",
    );
    fs.writeFileSync(
      path.join(tmpDir, 'src/server/modules/catalog/index.ts'),
      "import { ordersHelper } from '../orders/index.ts';\nexport const catalogHelper = () => ordersHelper();\n",
    );
    // Forbidden internal cross-module import
    fs.writeFileSync(
      path.join(tmpDir, 'src/server/modules/orders/routes.ts'),
      "import { internalSecret } from '../catalog/internal.ts';\nexport const run = () => internalSecret;\n",
    );
    fs.writeFileSync(
      path.join(tmpDir, 'src/server/modules/catalog/internal.ts'),
      'export const internalSecret = 42;\n',
    );
    // Forbidden client -> server import
    fs.writeFileSync(
      path.join(tmpDir, 'src/components/views/BrokenView.tsx'),
      "import { internalSecret } from '../../server/modules/catalog/internal.ts';\nexport const x = internalSecret;\n",
    );

    const report = checkProjectBoundaries(tmpDir) as BoundaryReport;
    assert.equal(report.ok, false);
    const rules = new Set(report.violations.map((v) => v.rule));
    assert.ok(rules.has('no-cross-module-internals'), 'Must flag cross-module internal file import');
    assert.ok(rules.has('no-circular-modules'), 'Must flag circular dependency between modules');
    assert.ok(rules.has('no-client-server-leak'), 'Must flag client importing server module');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Modular monolith createApp mounts all 14 modules and guards /api/admin/ops/architecture & /api/admin/ops/database by SUPER_ADMIN', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-arch-api-'));
  const prevPgDir = process.env.RESTAVO_PG_DIR;
  await closeDb();
  process.env.RESTAVO_PG_DIR = tmpDir;

  const { app, modules } = createApp();
  assert.equal(modules.length, 14);

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // 1. Health endpoint returns X-Request-Id, 200, and real PostgreSQL version
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.ok(healthRes.headers.get('x-request-id')?.startsWith('req_'));
    const healthBody = (await healthRes.json()) as {
      database: { engine: string; appliedMigrations: number };
    };
    assert.ok(healthBody.database.engine.startsWith('PostgreSQL'));
    assert.ok(healthBody.database.appliedMigrations >= 2);

    // 2. Unauthenticated requests to SUPER_ADMIN ops routes return 401
    const unauthArchRes = await fetch(`${baseUrl}/api/admin/ops/architecture`);
    assert.equal(unauthArchRes.status, 401);
    const unauthDbRes = await fetch(`${baseUrl}/api/admin/ops/database`);
    assert.equal(unauthDbRes.status, 401);

    // 3. OWNER role gets 403
    const db = await getDb();
    const owner = await createUserRecord(db, {
      email: 'owner-arch@kurorice.ru',
      name: 'Owner Test',
      passwordHash: hashPassword('OwnerPass!2026'),
      role: 'OWNER',
      branchIds: [],
    });
    const ownerToken = signSessionToken({
      userId: owner.id,
      email: owner.email,
      name: owner.name,
      role: owner.role,
      branchIds: [],
      authMethod: 'password',
    });
    const ownerRes = await fetch(`${baseUrl}/api/admin/ops/architecture`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(ownerRes.status, 403);

    // 4. SUPER_ADMIN gets 200 on both architecture and PostgreSQL ops routes
    const sa = await createUserRecord(db, {
      email: 'sa-arch@kurorice.ru',
      name: 'SA Test',
      passwordHash: hashPassword('SuperPass!2026'),
      role: 'SUPER_ADMIN',
      branchIds: [],
    });
    const saToken = signSessionToken({
      userId: sa.id,
      email: sa.email,
      name: sa.name,
      role: sa.role,
      branchIds: [],
      authMethod: 'password',
    });
    const saRes = await fetch(`${baseUrl}/api/admin/ops/architecture`, {
      headers: { Authorization: `Bearer ${saToken}` },
    });
    assert.equal(saRes.status, 200);
    const body = (await saRes.json()) as {
      architecture: { pattern: string; modulesCount: number; strictTypeScript: boolean };
      qualityGate: { manualOverrideAllowed: boolean };
    };
    assert.equal(body.architecture.pattern, 'modular_monolith');
    assert.equal(body.architecture.modulesCount, 14);
    assert.equal(body.architecture.strictTypeScript, true);
    assert.equal(body.qualityGate.manualOverrideAllowed, false);

    const dbOpsRes = await fetch(`${baseUrl}/api/admin/ops/database`, {
      headers: { Authorization: `Bearer ${saToken}` },
    });
    assert.equal(dbOpsRes.status, 200);
    const dbOpsBody = (await dbOpsRes.json()) as {
      engineVersion: string;
      migrations: { version: string }[];
      tableCounts: Record<string, number>;
    };
    assert.ok(dbOpsBody.engineVersion.startsWith('PostgreSQL'));
    assert.ok(dbOpsBody.migrations.length >= 2);
    assert.ok(dbOpsBody.tableCounts.branches >= 3);

    const verifyRes = await fetch(`${baseUrl}/api/admin/ops/database/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}` },
    });
    assert.equal(verifyRes.status, 200);
    const verifyBody = (await verifyRes.json()) as { report: { ok: boolean } };
    assert.equal(verifyBody.report.ok, true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDb();
    if (prevPgDir === undefined) delete process.env.RESTAVO_PG_DIR;
    else process.env.RESTAVO_PG_DIR = prevPgDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
