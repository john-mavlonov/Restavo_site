import path from 'node:path';
import dotenv from 'dotenv';
import { createPgDatabase } from '../src/server/pg/client.ts';
import { migrateSqliteFileToPostgres } from '../src/server/pg/sqliteMigrator.ts';

dotenv.config();

async function main(): Promise<void> {
  const inputArg = process.argv[2] || 'data/restavo.db';
  const sqlitePath = path.resolve(process.cwd(), inputArg);

  console.log(`[migrate-sqlite-to-pg] Источник SQLite: ${sqlitePath}`);
  const db = await createPgDatabase();
  try {
    const version = await db.getServerVersion();
    console.log(`[migrate-sqlite-to-pg] Целевая БД: ${version} (${db.mode})`);

    const report = await migrateSqliteFileToPostgres(sqlitePath, db);
    console.log('[migrate-sqlite-to-pg] Сверка количества строк:');
    for (const row of report.tables) {
      const mark = row.matched ? 'OK' : 'DIFF';
      console.log(`  [${mark}] ${row.table}: SQLite=${row.sourceCount} -> PostgreSQL=${row.targetCount}`);
    }

    console.log('[migrate-sqlite-to-pg] Сверка финансовых итогов:');
    for (const [key, val] of Object.entries(report.financials)) {
      const mark = val.matched ? 'OK' : 'DIFF';
      console.log(`  [${mark}] ${key}: SQLite=${val.source} -> PostgreSQL=${val.target}`);
    }

    if (!report.ok) {
      console.error('[migrate-sqlite-to-pg] FAIL: обнаружены расхождения:', report.discrepancies);
      process.exit(1);
    }

    console.log('[migrate-sqlite-to-pg] SUCCESS: 100% данных и финансовых итогов перенесены без расхождений.');
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error('[migrate-sqlite-to-pg] Критическая ошибка:', err instanceof Error ? err.message : err);
  process.exit(1);
});
