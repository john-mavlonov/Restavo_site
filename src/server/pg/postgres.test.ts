import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createPgDatabase, type PgDatabase } from './client.ts';
import {
  DOMAIN_TABLE_NAMES,
  PG_MIGRATIONS,
  listAppliedMigrations,
  runMigrations,
  verifyDatabaseIntegrity,
} from './migrations.ts';
import { migrateSqliteFileToPostgres } from './sqliteMigrator.ts';
import { createUserRecord, getDb, insertNewOrder, listOrders } from '../db.ts';
import { hashPassword } from '../auth.ts';
import { checkProjectBoundaries } from '../../../scripts/check-boundaries.mjs';

test('PostgreSQL migrations are idempotent, track SHA-256 checksums, and reject tampered SQL', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-pg-mig-'));
  let db: PgDatabase | null = null;
  try {
    db = await createPgDatabase({ dataDir: tmpDir });

    const first = await runMigrations(db);
    assert.equal(first.appliedNow.length, PG_MIGRATIONS.length);
    assert.equal(first.totalApplied, PG_MIGRATIONS.length);

    // Re-running migrations must be a zero-op
    const second = await runMigrations(db);
    assert.equal(second.appliedNow.length, 0);
    assert.equal(second.totalApplied, PG_MIGRATIONS.length);

    const applied = await listAppliedMigrations(db);
    assert.equal(applied.length, PG_MIGRATIONS.length);
    assert.ok(applied.every((m) => /^[a-f0-9]{64}$/.test(m.checksumSha256)));

    // Tampering with an already-applied migration's SQL MUST fail loudly
    const tampered = PG_MIGRATIONS.map((m, idx) =>
      idx === 0 ? { ...m, sql: `${m.sql}\n-- unauthorized edit` } : m,
    );
    await assert.rejects(
      async () => {
        await runMigrations(db!, tampered);
      },
      /MIGRATION_CHECKSUM_MISMATCH/,
    );
  } finally {
    await db?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PostgreSQL persists data cleanly across close() and reopen on disk and passes full integrity check', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-pg-persist-'));
  let db1: PgDatabase | null = null;
  let db2: PgDatabase | null = null;
  try {
    db1 = await getDb(tmpDir);
    await createUserRecord(db1, {
      email: 'persist@kurorice.ru',
      name: 'Проверка Диска',
      passwordHash: hashPassword('PersistPass#2026'),
      role: 'SUPER_ADMIN',
      branchIds: [],
    });
    const order = await insertNewOrder(
      db1,
      {
        branchId: 'br-nevsky',
        customerName: 'Иван Персистентный',
        customerPhone: '+7 (911) 222-33-44',
        fulfillment: 'pickup',
        status: 'NEW',
        paymentMethod: 'cash',
        paymentStatus: 'pending',
        items: [
          {
            id: 'itm-persist',
            productId: 'prod-phila',
            productName: 'Филадельфия с охлаждённым лососем',
            quantity: 1,
            unitPrice: 690,
            modifiers: [],
          },
        ],
        subtotal: 690,
        discountAmount: 0,
        bonusSpent: 0,
        deliveryFee: 0,
        total: 690,
      },
      'Витрина гостя',
      'Тест сохранения на диск',
    );
    await db1.close();
    db1 = null;

    // Reopen PostgreSQL from the same directory
    db2 = await getDb(tmpDir);
    const orders = await listOrders(db2);
    assert.ok(orders.some((o) => o.id === order.id && o.customerName === 'Иван Персистентный'));

    const report = await verifyDatabaseIntegrity(db2);
    assert.equal(report.ok, true);
    assert.ok(report.engineVersion.startsWith('PostgreSQL'));
    assert.equal(report.checks.every((c) => c.passed), true);
    assert.equal(Object.keys(report.tableCounts).length, DOMAIN_TABLE_NAMES.length);
  } finally {
    await db1?.close();
    await db2?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SQLite -> PostgreSQL migrator transfers all domain tables with 0 row/financial discrepancies', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-pg-sqmig-'));
  const legacySqlitePath = path.join(tmpDir, 'legacy.db');
  const targetPgDir = path.join(tmpDir, 'pg-target');
  let targetDb: PgDatabase | null = null;

  try {
    // 1. Create a real legacy SQLite database matching the pre-Chapter-02 schema
    const sqlite = new DatabaseSync(legacySqlitePath);
    try {
      sqlite.exec(`
        CREATE TABLE branches (
          id TEXT PRIMARY KEY, name TEXT, city TEXT, address TEXT, lat REAL, lon REAL, phone TEXT,
          timezone TEXT, status TEXT, schedule_summary TEXT, open_time TEXT, close_time TEXT,
          preorder_days_ahead INTEGER, slot_interval_minutes INTEGER, delivery_enabled INTEGER,
          pickup_enabled INTEGER, preorder_enabled INTEGER, prep_minutes INTEGER, payment_cash INTEGER,
          payment_terminal INTEGER, payment_transfer INTEGER, telegram_chat_id TEXT, zones_json TEXT, sort_order INTEGER
        );
        CREATE TABLE categories (
          id TEXT PRIMARY KEY, name TEXT, icon TEXT, sort_order INTEGER, visible INTEGER
        );
        CREATE TABLE products (
          id TEXT PRIMARY KEY, category_id TEXT, name TEXT, description TEXT, price INTEGER, old_price INTEGER,
          weight TEXT, calories INTEGER, image TEXT, badges_json TEXT, modifier_group_ids_json TEXT,
          in_stock INTEGER, branch_overrides_json TEXT, sort_order INTEGER
        );
        CREATE TABLE customers (
          id TEXT PRIMARY KEY, name TEXT, phone TEXT, birthday TEXT, saved_addresses_json TEXT,
          orders_count INTEGER, total_spent INTEGER, avg_check INTEGER, bonus_balance INTEGER,
          days_since_last_order INTEGER, favorite_dish TEXT, operator_note TEXT, telegram_connected INTEGER, segment TEXT
        );
        CREATE TABLE orders (
          id TEXT PRIMARY KEY, order_number TEXT UNIQUE, branch_id TEXT, customer_id TEXT,
          customer_name TEXT, customer_phone TEXT, fulfillment TEXT, address TEXT, comment TEXT,
          preorder_slot TEXT, status TEXT, payment_method TEXT, payment_status TEXT, items_json TEXT,
          subtotal INTEGER, discount_amount INTEGER, bonus_spent INTEGER, delivery_fee INTEGER,
          total INTEGER, applied_promo_title TEXT, created_at TEXT, created_at_ms INTEGER,
          sla_minutes INTEGER, cancel_reason TEXT
        );
        CREATE TABLE order_status_events (
          id TEXT PRIMARY KEY, order_id TEXT, status TEXT, at TEXT, actor_name TEXT, note TEXT, seq INTEGER
        );
        CREATE TABLE payments (
          id TEXT PRIMARY KEY, order_id TEXT, provider TEXT, mode TEXT, external_id TEXT, amount INTEGER,
          status TEXT, confirmation_url TEXT, qr_payload TEXT, sandbox_token TEXT, refund_id TEXT,
          created_at TEXT, updated_at TEXT
        );
        CREATE TABLE bonus_transactions (
          id TEXT PRIMARY KEY, customer_id TEXT, order_id TEXT, order_number TEXT, type TEXT,
          amount INTEGER, balance_after INTEGER, reason TEXT, actor_name TEXT, created_at TEXT, created_at_ms INTEGER
        );
      `);

      sqlite
        .prepare(
          `INSERT INTO branches VALUES ('br-1','Невский','СПб','Невский 1',59.93,30.35,'+78120000000','Europe/Moscow','open','10:00–23:00','10:00','23:00',2,30,1,1,1,25,1,1,0,'-1001','[]',0)`,
        )
        .run();
      sqlite.prepare(`INSERT INTO categories VALUES ('cat-1','Роллы','sushi',0,1)`).run();
      sqlite
        .prepare(
          `INSERT INTO products VALUES ('prod-1','cat-1','Филадельфия','Свежий лосось',690,NULL,'260 г',420,'/img.jpg','[]','[]',1,'[]',0)`,
        )
        .run();
      sqlite
        .prepare(
          `INSERT INTO customers VALUES ('cust-1','Дмитрий','+7 (921) 100-20-30',NULL,'["Невский 10"]',2,2380,1190,340,1,'Филадельфия','',0,'regular')`,
        )
        .run();
      sqlite
        .prepare(
          `INSERT INTO orders VALUES ('ord-1','KR-2001','br-1','cust-1','Дмитрий','+7 (921) 100-20-30','delivery','Невский 10',NULL,NULL,'DELIVERED','online_tbank_sbp','paid','[]',1380,100,150,0,1130,NULL,'12:00',1700000000000,25,NULL)`,
        )
        .run();
      sqlite
        .prepare(
          `INSERT INTO order_status_events VALUES ('ev-1','ord-1','NEW','12:00','Витрина','Создан',0)`,
        )
        .run();
      sqlite
        .prepare(
          `INSERT INTO payments VALUES ('pay-1','ord-1','tbank_sbp','live','ext-99',1130,'paid',NULL,NULL,NULL,NULL,'2026-12-01T10:00:00Z','2026-12-01T10:01:00Z')`,
        )
        .run();
      sqlite
        .prepare(
          `INSERT INTO bonus_transactions VALUES ('btx-1','cust-1','ord-1','KR-2001','spend',-150,340,'Списание','Витрина','01.12 12:00',1700000000000)`,
        )
        .run();
    } finally {
      sqlite.close();
    }

    // 2. Migrate into fresh PostgreSQL database and verify reconciliation report
    targetDb = await createPgDatabase({ dataDir: targetPgDir });
    const report = await migrateSqliteFileToPostgres(legacySqlitePath, targetDb);

    assert.equal(report.ok, true, `Expected 0 discrepancies, got: ${report.discrepancies.join('; ')}`);
    assert.equal(report.discrepancies.length, 0);
    assert.equal(report.financials.ordersTotalSum.source, 1130);
    assert.equal(report.financials.ordersTotalSum.target, 1130);
    assert.equal(report.financials.ordersTotalSum.matched, true);
    assert.equal(report.financials.ordersBonusSpentSum.target, 150);
    assert.equal(report.financials.customersBonusBalanceSum.target, 340);
    assert.equal(report.financials.paymentsAmountSum.target, 1130);
    assert.equal(report.financials.bonusTransactionsSum.target, -150);

    // 3. Target PostgreSQL passes full integrity check
    const integrity = await verifyDatabaseIntegrity(targetDb);
    assert.equal(integrity.ok, true);
    assert.equal(integrity.tableCounts.orders, 1);
    assert.equal(integrity.tableCounts.payments, 1);
  } finally {
    await targetDb?.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Boundary Rule 6 (no-sqlite-in-runtime) blocks node:sqlite and sqliteMigrator imports in runtime code', () => {
  // 1. Live workspace must have zero no-sqlite-in-runtime violations
  const liveReport = checkProjectBoundaries(process.cwd());
  const sqliteViolations = liveReport.violations.filter((v) => v.rule === 'no-sqlite-in-runtime');
  assert.equal(sqliteViolations.length, 0);

  // 2. Synthetic fixture with forbidden node:sqlite import MUST fail Rule 6
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'restavo-sqlite-rule-'));
  try {
    fs.mkdirSync(path.join(tmpRoot, 'src', 'server', 'modules', 'orders'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpRoot, 'src', 'server', 'modules', 'orders', 'index.ts'),
      "export const ok = true;\n",
    );
    fs.writeFileSync(
      path.join(tmpRoot, 'src', 'server', 'modules', 'orders', 'routes.ts'),
      "import { DatabaseSync } from 'node:sqlite';\nexport const bad = DatabaseSync;\n",
    );
    const badReport = checkProjectBoundaries(tmpRoot);
    assert.equal(badReport.ok, false);
    assert.ok(badReport.violations.some((v) => v.rule === 'no-sqlite-in-runtime'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
