import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { PgDatabase, PgQueryExecutor } from './client.ts';
import { DOMAIN_TABLE_NAMES, runMigrations } from './migrations.ts';

export interface TableReconciliationRow {
  table: string;
  sourceCount: number;
  targetCount: number;
  matched: boolean;
}

export interface SqliteToPgReconciliationReport {
  ok: boolean;
  sourcePath: string;
  migratedAt: string;
  tables: TableReconciliationRow[];
  financials: {
    ordersTotalSum: { source: number; target: number; matched: boolean };
    ordersBonusSpentSum: { source: number; target: number; matched: boolean };
    customersBonusBalanceSum: { source: number; target: number; matched: boolean };
    customersTotalSpentSum: { source: number; target: number; matched: boolean };
    paymentsAmountSum: { source: number; target: number; matched: boolean };
    bonusTransactionsSum: { source: number; target: number; matched: boolean };
  };
  discrepancies: string[];
}

function sqliteHasTable(sqlite: DatabaseSync, tableName: string): boolean {
  const row = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(tableName) as { name?: string } | undefined;
  return Boolean(row?.name);
}

function sqliteRows(sqlite: DatabaseSync, tableName: string): Record<string, unknown>[] {
  if (!sqliteHasTable(sqlite, tableName)) return [];
  return sqlite.prepare(`SELECT * FROM ${tableName}`).all() as Record<string, unknown>[];
}

function sqliteCount(sqlite: DatabaseSync, tableName: string): number {
  if (!sqliteHasTable(sqlite, tableName)) return 0;
  const row = sqlite.prepare(`SELECT COUNT(*) AS cnt FROM ${tableName}`).get() as { cnt?: number } | undefined;
  return Number(row?.cnt ?? 0);
}

function sqliteSum(sqlite: DatabaseSync, tableName: string, column: string): number {
  if (!sqliteHasTable(sqlite, tableName)) return 0;
  const row = sqlite
    .prepare(`SELECT COALESCE(SUM(${column}), 0) AS total FROM ${tableName}`)
    .get() as { total?: number } | undefined;
  return Number(row?.total ?? 0);
}

function toBool(v: unknown, fallback = false): boolean {
  if (typeof v === 'boolean') return v;
  if (v === null || v === undefined) return fallback;
  return Number(v) === 1;
}

function toIsoTimestamp(v: unknown): string {
  if (typeof v === 'string' && v.trim()) {
    const parsed = Date.parse(v);
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
  }
  return new Date().toISOString();
}

async function copyTableRows(sqlite: DatabaseSync, tx: PgQueryExecutor): Promise<void> {
  // Clear target tables in reverse FK order so migration is deterministic and exact
  for (const table of [...DOMAIN_TABLE_NAMES].reverse()) {
    await tx.exec(`DELETE FROM ${table}`);
  }

  for (const r of sqliteRows(sqlite, 'users')) {
    await tx.query(
      `INSERT INTO users (id, email, name, password_hash, role, branch_ids_json, active, last_active_at, revision, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9)`,
      [
        String(r.id),
        String(r.email),
        String(r.name),
        String(r.password_hash),
        String(r.role),
        String(r.branch_ids_json ?? '[]'),
        toBool(r.active, true),
        String(r.last_active_at ?? ''),
        toIsoTimestamp(r.created_at),
      ],
    );
  }

  for (const r of sqliteRows(sqlite, 'integrations_config')) {
    await tx.query(
      `INSERT INTO integrations_config (provider, enabled, public_config_json, secrets_enc_json, last_tested_at, last_test_ok, last_test_message, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        String(r.provider),
        toBool(r.enabled, true),
        String(r.public_config_json ?? '{}'),
        String(r.secrets_enc_json ?? '{}'),
        r.last_tested_at != null ? String(r.last_tested_at) : null,
        r.last_test_ok == null ? null : toBool(r.last_test_ok, false),
        r.last_test_message != null ? String(r.last_test_message) : null,
        toIsoTimestamp(r.updated_at),
      ],
    );
  }

  for (const r of sqliteRows(sqlite, 'branches')) {
    await tx.query(
      `INSERT INTO branches (
        id, name, city, address, lat, lon, phone, timezone, status, schedule_summary,
        open_time, close_time, preorder_days_ahead, slot_interval_minutes,
        delivery_enabled, pickup_enabled, preorder_enabled, prep_minutes,
        payment_cash, payment_terminal, payment_transfer, telegram_chat_id, zones_json, sort_order, revision
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,1)`,
      [
        String(r.id),
        String(r.name),
        String(r.city),
        String(r.address),
        r.lat != null ? Number(r.lat) : null,
        r.lon != null ? Number(r.lon) : null,
        String(r.phone),
        String(r.timezone),
        String(r.status),
        String(r.schedule_summary),
        r.open_time != null ? String(r.open_time) : null,
        r.close_time != null ? String(r.close_time) : null,
        r.preorder_days_ahead != null ? Number(r.preorder_days_ahead) : 2,
        r.slot_interval_minutes != null ? Number(r.slot_interval_minutes) : 30,
        toBool(r.delivery_enabled, true),
        toBool(r.pickup_enabled, true),
        toBool(r.preorder_enabled, true),
        Number(r.prep_minutes ?? 25),
        toBool(r.payment_cash, true),
        toBool(r.payment_terminal, true),
        toBool(r.payment_transfer, false),
        String(r.telegram_chat_id ?? ''),
        String(r.zones_json ?? '[]'),
        Number(r.sort_order ?? 0),
      ],
    );
  }

  for (const r of sqliteRows(sqlite, 'categories')) {
    await tx.query(
      `INSERT INTO categories (id, name, slug, description, sort_order, visible, cover_image, schedule_json, group_modifier_ids_json, revision)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,1)`,
      [
        String(r.id),
        String(r.name),
        String(r.slug),
        String(r.description ?? ''),
        Number(r.sort_order ?? 0),
        toBool(r.visible, true),
        r.cover_image != null ? String(r.cover_image) : null,
        String(r.schedule_json ?? '{}'),
        String(r.group_modifier_ids_json ?? '[]'),
      ],
    );
  }

  for (const r of sqliteRows(sqlite, 'modifier_groups')) {
    await tx.query(
      `INSERT INTO modifier_groups (id, name, type, min_select, max_select, is_template, template_category, options_json, revision)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1)`,
      [
        String(r.id),
        String(r.name),
        String(r.type),
        Number(r.min_select ?? 0),
        Number(r.max_select ?? 1),
        toBool(r.is_template, false),
        r.template_category != null ? String(r.template_category) : null,
        String(r.options_json ?? '[]'),
      ],
    );
  }

  for (const r of sqliteRows(sqlite, 'products')) {
    await tx.query(
      `INSERT INTO products (
        id, category_id, name, slug, short_description, full_description, ingredients,
        allergens_json, image, accent_gradient, price, old_price, weight_grams,
        pieces_count, kcal, protein, fat, carbs, badges_json, in_stock,
        modifier_group_ids_json, upsell_product_ids_json, branch_overrides_json, revision
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,1)`,
      [
        String(r.id),
        String(r.category_id),
        String(r.name),
        String(r.slug),
        String(r.short_description ?? ''),
        String(r.full_description ?? ''),
        String(r.ingredients ?? ''),
        String(r.allergens_json ?? '[]'),
        r.image != null ? String(r.image) : null,
        r.accent_gradient != null ? String(r.accent_gradient) : null,
        Math.max(0, Number(r.price ?? 0)),
        r.old_price != null ? Math.max(0, Number(r.old_price)) : null,
        Math.max(0, Number(r.weight_grams ?? 0)),
        r.pieces_count != null ? Math.max(0, Number(r.pieces_count)) : null,
        Math.max(0, Number(r.kcal ?? 0)),
        Math.max(0, Number(r.protein ?? 0)),
        Math.max(0, Number(r.fat ?? 0)),
        Math.max(0, Number(r.carbs ?? 0)),
        String(r.badges_json ?? '[]'),
        toBool(r.in_stock, true),
        String(r.modifier_group_ids_json ?? '[]'),
        String(r.upsell_product_ids_json ?? '[]'),
        String(r.branch_overrides_json ?? '[]'),
      ],
    );
  }

  for (const r of sqliteRows(sqlite, 'customers')) {
    await tx.query(
      `INSERT INTO customers (
        id, name, phone, birthday, saved_addresses_json, orders_count, total_spent,
        avg_check, bonus_balance, days_since_last_order, favorite_dish, operator_note,
        telegram_connected, segment, revision
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,1)`,
      [
        String(r.id),
        String(r.name),
        String(r.phone),
        r.birthday != null ? String(r.birthday) : null,
        String(r.saved_addresses_json ?? '[]'),
        Math.max(0, Number(r.orders_count ?? 0)),
        Math.max(0, Number(r.total_spent ?? 0)),
        Math.max(0, Number(r.avg_check ?? 0)),
        Math.max(0, Number(r.bonus_balance ?? 0)),
        Math.max(0, Number(r.days_since_last_order ?? 0)),
        String(r.favorite_dish ?? ''),
        String(r.operator_note ?? ''),
        toBool(r.telegram_connected, false),
        String(r.segment ?? 'new'),
      ],
    );
  }

  for (const r of sqliteRows(sqlite, 'orders')) {
    const createdMs = Number(r.created_at_ms ?? Date.now());
    await tx.query(
      `INSERT INTO orders (
        id, order_number, branch_id, customer_id, customer_name, customer_phone,
        fulfillment, address, comment, preorder_slot, status, payment_method,
        payment_status, items_json, subtotal, discount_amount, bonus_spent,
        delivery_fee, total, applied_promo_title, created_at, created_at_ms, created_at_ts,
        sla_minutes, cancel_reason, revision
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,1)`,
      [
        String(r.id),
        String(r.order_number),
        String(r.branch_id),
        r.customer_id != null ? String(r.customer_id) : null,
        String(r.customer_name),
        String(r.customer_phone),
        String(r.fulfillment),
        r.address != null ? String(r.address) : null,
        r.comment != null ? String(r.comment) : null,
        r.preorder_slot != null ? String(r.preorder_slot) : null,
        String(r.status),
        String(r.payment_method),
        String(r.payment_status),
        String(r.items_json ?? '[]'),
        Math.max(0, Number(r.subtotal ?? 0)),
        Math.max(0, Number(r.discount_amount ?? 0)),
        Math.max(0, Number(r.bonus_spent ?? 0)),
        Math.max(0, Number(r.delivery_fee ?? 0)),
        Math.max(0, Number(r.total ?? 0)),
        r.applied_promo_title != null ? String(r.applied_promo_title) : null,
        String(r.created_at),
        createdMs,
        new Date(createdMs).toISOString(),
        Number(r.sla_minutes ?? 1),
        r.cancel_reason != null ? String(r.cancel_reason) : null,
      ],
    );
  }

  for (const r of sqliteRows(sqlite, 'order_status_events')) {
    await tx.query(
      `INSERT INTO order_status_events (id, order_id, status, at, actor_name, note, seq)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        String(r.id),
        String(r.order_id),
        String(r.status),
        String(r.at),
        String(r.actor_name),
        r.note != null ? String(r.note) : null,
        Number(r.seq ?? 0),
      ],
    );
  }

  for (const r of sqliteRows(sqlite, 'promotions')) {
    await tx.query('INSERT INTO promotions (id, data_json, revision) VALUES ($1, $2, 1)', [
      String(r.id),
      String(r.data_json),
    ]);
  }

  for (const r of sqliteRows(sqlite, 'campaigns')) {
    await tx.query('INSERT INTO campaigns (id, data_json) VALUES ($1, $2)', [
      String(r.id),
      String(r.data_json),
    ]);
  }

  for (const r of sqliteRows(sqlite, 'content_pages')) {
    await tx.query(
      'INSERT INTO content_pages (id, sort_order, data_json, revision) VALUES ($1, $2, $3, 1)',
      [String(r.id), Number(r.sort_order ?? 0), String(r.data_json)],
    );
  }

  for (const r of sqliteRows(sqlite, 'app_settings')) {
    await tx.query(
      'INSERT INTO app_settings (key, value_json, updated_at, revision) VALUES ($1, $2, $3, 1)',
      [String(r.key), String(r.value_json), toIsoTimestamp(r.updated_at)],
    );
  }

  for (const r of sqliteRows(sqlite, 'app_logs')) {
    await tx.query(
      'INSERT INTO app_logs (id, timestamp, level, source, message, created_at_ms) VALUES ($1,$2,$3,$4,$5,$6)',
      [
        String(r.id),
        String(r.timestamp),
        String(r.level),
        String(r.source),
        String(r.message),
        Number(r.created_at_ms ?? Date.now()),
      ],
    );
  }

  for (const r of sqliteRows(sqlite, 'used_sso_jtis')) {
    await tx.query('INSERT INTO used_sso_jtis (jti, expires_at_sec) VALUES ($1, $2)', [
      String(r.jti),
      Number(r.expires_at_sec ?? 0),
    ]);
  }

  for (const r of sqliteRows(sqlite, 'payments')) {
    await tx.query(
      `INSERT INTO payments (
        id, order_id, order_number, provider, mode, external_payment_id,
        amount, status, confirmation_url, sandbox_token, qr_payload, refund_id,
        created_at, created_at_ms, updated_at_ms
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [
        String(r.id),
        String(r.order_id),
        String(r.order_number),
        String(r.provider),
        String(r.mode),
        r.external_payment_id != null ? String(r.external_payment_id) : null,
        Math.max(0, Number(r.amount ?? 0)),
        String(r.status),
        r.confirmation_url != null ? String(r.confirmation_url) : null,
        r.sandbox_token != null ? String(r.sandbox_token) : null,
        r.qr_payload != null ? String(r.qr_payload) : null,
        r.refund_id != null ? String(r.refund_id) : null,
        String(r.created_at),
        Number(r.created_at_ms ?? Date.now()),
        Number(r.updated_at_ms ?? Date.now()),
      ],
    );
  }

  for (const r of sqliteRows(sqlite, 'telegram_notifications')) {
    await tx.query(
      `INSERT INTO telegram_notifications (
        id, order_id, order_number, branch_id, branch_name, chat_id, message_id,
        text, buttons_json, mode, delivery_status, error_text, created_at, created_at_ms, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [
        String(r.id),
        r.order_id != null ? String(r.order_id) : null,
        r.order_number != null ? String(r.order_number) : null,
        String(r.branch_id),
        String(r.branch_name),
        String(r.chat_id),
        r.message_id != null ? String(r.message_id) : null,
        String(r.text),
        String(r.buttons_json ?? '[]'),
        String(r.mode),
        String(r.delivery_status),
        r.error_text != null ? String(r.error_text) : null,
        String(r.created_at),
        Number(r.created_at_ms ?? Date.now()),
        String(r.updated_at),
      ],
    );
  }

  for (const r of sqliteRows(sqlite, 'bonus_transactions')) {
    await tx.query(
      `INSERT INTO bonus_transactions (
        id, customer_id, order_id, order_number, type, amount, balance_after, reason, actor_name, created_at, created_at_ms
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        String(r.id),
        String(r.customer_id),
        r.order_id != null ? String(r.order_id) : null,
        r.order_number != null ? String(r.order_number) : null,
        String(r.type),
        Number(r.amount ?? 0),
        Math.max(0, Number(r.balance_after ?? 0)),
        String(r.reason),
        String(r.actor_name),
        String(r.created_at),
        Number(r.created_at_ms ?? Date.now()),
      ],
    );
  }

  for (const r of sqliteRows(sqlite, 'funnel_events')) {
    await tx.query(
      'INSERT INTO funnel_events (id, event_type, branch_id, product_id, created_at_ms) VALUES ($1,$2,$3,$4,$5)',
      [
        String(r.id),
        String(r.event_type),
        r.branch_id != null ? String(r.branch_id) : null,
        r.product_id != null ? String(r.product_id) : null,
        Number(r.created_at_ms ?? Date.now()),
      ],
    );
  }

  for (const r of sqliteRows(sqlite, 'guest_reviews')) {
    await tx.query(
      `INSERT INTO guest_reviews (id, order_id, order_number, branch_id, author_name, rating, comment, published, created_at, created_at_ms)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        String(r.id),
        r.order_id != null ? String(r.order_id) : null,
        r.order_number != null ? String(r.order_number) : null,
        String(r.branch_id),
        String(r.author_name),
        Math.max(1, Math.min(5, Math.round(Number(r.rating ?? 5)))),
        String(r.comment),
        toBool(r.published, true),
        String(r.created_at),
        Number(r.created_at_ms ?? Date.now()),
      ],
    );
  }

  for (const r of sqliteRows(sqlite, 'custom_svg_icons')) {
    await tx.query(
      `INSERT INTO custom_svg_icons (id, slug, name, description, adapt_color, svg_data_json, raw_sanitized_svg, byte_size, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        String(r.id),
        String(r.slug),
        String(r.name),
        String(r.description ?? ''),
        toBool(r.adapt_color, true),
        String(r.svg_data_json),
        String(r.raw_sanitized_svg),
        Math.max(0, Number(r.byte_size ?? 0)),
        toIsoTimestamp(r.created_at),
        toIsoTimestamp(r.updated_at),
      ],
    );
  }

  for (const r of sqliteRows(sqlite, 'icon_revisions')) {
    await tx.query(
      `INSERT INTO icon_revisions (id, version, note, actor_name, config_json, created_at)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        String(r.id),
        Number(r.version ?? 1),
        String(r.note ?? ''),
        String(r.actor_name ?? 'Система'),
        String(r.config_json),
        toIsoTimestamp(r.created_at),
      ],
    );
  }
}

export async function migrateSqliteFileToPostgres(
  sqlitePath: string,
  targetDb: PgDatabase,
): Promise<SqliteToPgReconciliationReport> {
  if (!fs.existsSync(sqlitePath)) {
    throw new Error(`Файл SQLite не найден: ${sqlitePath}`);
  }

  await runMigrations(targetDb);

  const sqlite = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    await targetDb.transaction(async (tx) => {
      await copyTableRows(sqlite, tx);
    });

    const tables: TableReconciliationRow[] = [];
    const discrepancies: string[] = [];

    for (const table of DOMAIN_TABLE_NAMES) {
      const sourceCount = sqliteCount(sqlite, table);
      const pgRow = await targetDb.queryOne<{ cnt: string | number }>(`SELECT COUNT(*) AS cnt FROM ${table}`);
      const targetCount = Number(pgRow?.cnt ?? 0);
      const matched = sourceCount === targetCount;
      tables.push({ table, sourceCount, targetCount, matched });
      if (!matched) {
        discrepancies.push(`Таблица ${table}: SQLite=${sourceCount}, PostgreSQL=${targetCount}`);
      }
    }

    const pgSum = async (table: string, col: string): Promise<number> => {
      const row = await targetDb.queryOne<{ total: string | number }>(
        `SELECT COALESCE(SUM(${col}), 0) AS total FROM ${table}`,
      );
      return Number(row?.total ?? 0);
    };

    const compareSum = async (label: string, table: string, col: string) => {
      const source = sqliteSum(sqlite, table, col);
      const target = await pgSum(table, col);
      const matched = source === target;
      if (!matched) {
        discrepancies.push(`Сумма ${label}: SQLite=${source}, PostgreSQL=${target}`);
      }
      return { source, target, matched };
    };

    const financials = {
      ordersTotalSum: await compareSum('orders.total', 'orders', 'total'),
      ordersBonusSpentSum: await compareSum('orders.bonus_spent', 'orders', 'bonus_spent'),
      customersBonusBalanceSum: await compareSum('customers.bonus_balance', 'customers', 'bonus_balance'),
      customersTotalSpentSum: await compareSum('customers.total_spent', 'customers', 'total_spent'),
      paymentsAmountSum: await compareSum('payments.amount', 'payments', 'amount'),
      bonusTransactionsSum: await compareSum('bonus_transactions.amount', 'bonus_transactions', 'amount'),
    };

    return {
      ok: discrepancies.length === 0,
      sourcePath: sqlitePath,
      migratedAt: new Date().toISOString(),
      tables,
      financials,
      discrepancies,
    };
  } finally {
    sqlite.close();
  }
}
