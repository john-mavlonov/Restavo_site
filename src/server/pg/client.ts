import fs from 'node:fs';
import path from 'node:path';
import { Pool, type PoolClient, type PoolConfig } from 'pg';
import { PGlite } from '@electric-sql/pglite';

export type PgIsolationLevel = 'READ COMMITTED' | 'SERIALIZABLE';

export interface PgQueryResult<T extends Record<string, unknown> = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface PgQueryExecutor {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<PgQueryResult<T>>;
  queryOne<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<T | null>;
  exec(sql: string): Promise<void>;
}

export interface PgPoolStats {
  mode: 'pg_pool' | 'embedded_pglite';
  total: number;
  idle: number;
  waiting: number;
  active: number;
  max: number;
}

export interface PgDatabase extends PgQueryExecutor {
  readonly mode: 'pg_pool' | 'embedded_pglite';
  readonly dataDir?: string;
  transaction<T>(
    fn: (tx: PgQueryExecutor) => Promise<T>,
    isolation?: PgIsolationLevel,
  ): Promise<T>;
  getPoolStats(): PgPoolStats;
  getServerVersion(): Promise<string>;
  close(): Promise<void>;
}

function wrapPoolClient(client: PoolClient): PgQueryExecutor {
  return {
    async query<T extends Record<string, unknown> = Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
    ): Promise<PgQueryResult<T>> {
      const res = await client.query<T>(sql, params ? [...params] : undefined);
      return {
        rows: res.rows,
        rowCount: res.rowCount ?? res.rows.length,
      };
    },
    async queryOne<T extends Record<string, unknown> = Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
    ): Promise<T | null> {
      const res = await client.query<T>(sql, params ? [...params] : undefined);
      return res.rows[0] ?? null;
    },
    async exec(sql: string): Promise<void> {
      await client.query(sql);
    },
  };
}

class PgPoolAdapter implements PgDatabase {
  public readonly mode = 'pg_pool' as const;
  private readonly pool: Pool;
  private readonly maxConnections: number;
  private cachedVersion: string | null = null;

  constructor(connectionString: string) {
    const maxConn = Math.max(2, Math.min(100, Number(process.env.PG_POOL_MAX) || 20));
    const statementTimeoutMs = Math.max(
      1000,
      Math.min(120_000, Number(process.env.PG_STATEMENT_TIMEOUT_MS) || 15_000),
    );
    this.maxConnections = maxConn;

    const requireSsl =
      process.env.PGSSLMODE === 'require' ||
      /[?&]sslmode=require(?:&|$)/i.test(connectionString);

    const config: PoolConfig = {
      connectionString,
      max: maxConn,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      statement_timeout: statementTimeoutMs,
      ...(requireSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    };

    this.pool = new Pool(config);
  }

  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<PgQueryResult<T>> {
    const res = await this.pool.query<T>(sql, params ? [...params] : undefined);
    return {
      rows: res.rows,
      rowCount: res.rowCount ?? res.rows.length,
    };
  }

  async queryOne<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<T | null> {
    const res = await this.pool.query<T>(sql, params ? [...params] : undefined);
    return res.rows[0] ?? null;
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async transaction<T>(
    fn: (tx: PgQueryExecutor) => Promise<T>,
    isolation: PgIsolationLevel = 'READ COMMITTED',
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query(`BEGIN TRANSACTION ISOLATION LEVEL ${isolation}`);
      const tx = wrapPoolClient(client);
      const result = await fn(tx);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback errors if connection dropped
      }
      throw err;
    } finally {
      client.release();
    }
  }

  getPoolStats(): PgPoolStats {
    const total = this.pool.totalCount;
    const idle = this.pool.idleCount;
    const waiting = this.pool.waitingCount;
    return {
      mode: 'pg_pool',
      total,
      idle,
      waiting,
      active: Math.max(0, total - idle),
      max: this.maxConnections,
    };
  }

  async getServerVersion(): Promise<string> {
    if (this.cachedVersion) return this.cachedVersion;
    const row = await this.queryOne<{ version: string }>('SELECT version() AS version');
    const raw = row?.version ?? 'PostgreSQL 16';
    const match = raw.match(/PostgreSQL\s+[\d.]+/i);
    this.cachedVersion = match ? match[0] : raw.slice(0, 64);
    return this.cachedVersion;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

class PGliteAdapter implements PgDatabase {
  public readonly mode = 'embedded_pglite' as const;
  public readonly dataDir?: string;
  private readonly pglite: PGlite;
  private txChain: Promise<void> = Promise.resolve();
  private inFlight = 0;
  private cachedVersion: string | null = null;
  private closed = false;

  constructor(dataDir?: string) {
    this.dataDir = dataDir;
    if (dataDir && dataDir !== 'memory://') {
      fs.mkdirSync(dataDir, { recursive: true });
      const pidFile = path.join(dataDir, 'postmaster.pid');
      if (fs.existsSync(pidFile)) {
        try {
          fs.unlinkSync(pidFile);
        } catch {
          // ignore if already removed
        }
      }
      this.pglite = new PGlite(dataDir);
    } else {
      this.pglite = new PGlite();
    }
  }

  async waitReady(): Promise<void> {
    await this.pglite.waitReady;
  }

  private async runRawQuery<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<PgQueryResult<T>> {
    this.inFlight += 1;
    try {
      const res = await this.pglite.query<T>(sql, params ? [...params] : undefined);
      return {
        rows: res.rows,
        rowCount: res.affectedRows ?? res.rows.length,
      };
    } finally {
      this.inFlight = Math.max(0, this.inFlight - 1);
    }
  }

  private async runRawExec(sql: string): Promise<void> {
    this.inFlight += 1;
    try {
      await this.pglite.exec(sql);
    } finally {
      this.inFlight = Math.max(0, this.inFlight - 1);
    }
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.txChain.then(task, task);
    this.txChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<PgQueryResult<T>> {
    return this.enqueue(() => this.runRawQuery<T>(sql, params));
  }

  async queryOne<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<T | null> {
    const res = await this.query<T>(sql, params);
    return res.rows[0] ?? null;
  }

  async exec(sql: string): Promise<void> {
    await this.enqueue(() => this.runRawExec(sql));
  }

  async transaction<T>(
    fn: (tx: PgQueryExecutor) => Promise<T>,
    isolation: PgIsolationLevel = 'READ COMMITTED',
  ): Promise<T> {
    return this.enqueue(async () => {
      await this.runRawExec(`BEGIN TRANSACTION ISOLATION LEVEL ${isolation}`);
      const txExecutor: PgQueryExecutor = {
        query: <R extends Record<string, unknown> = Record<string, unknown>>(
          sql: string,
          params?: readonly unknown[],
        ) => this.runRawQuery<R>(sql, params),
        queryOne: async <R extends Record<string, unknown> = Record<string, unknown>>(
          sql: string,
          params?: readonly unknown[],
        ) => {
          const r = await this.runRawQuery<R>(sql, params);
          return r.rows[0] ?? null;
        },
        exec: (sql: string) => this.runRawExec(sql),
      };
      try {
        const out = await fn(txExecutor);
        await this.runRawExec('COMMIT');
        return out;
      } catch (err) {
        try {
          await this.runRawExec('ROLLBACK');
        } catch {
          // Best-effort rollback
        }
        throw err;
      }
    });
  }

  getPoolStats(): PgPoolStats {
    return {
      mode: 'embedded_pglite',
      total: this.closed ? 0 : 1,
      idle: this.closed ? 0 : this.inFlight > 0 ? 0 : 1,
      waiting: 0,
      active: this.closed ? 0 : this.inFlight > 0 ? 1 : 0,
      max: 1,
    };
  }

  async getServerVersion(): Promise<string> {
    if (this.cachedVersion) return this.cachedVersion;
    const row = await this.queryOne<{ version: string }>('SELECT version() AS version');
    const raw = row?.version ?? 'PostgreSQL 16 (PGlite)';
    const match = raw.match(/PostgreSQL\s+[\d.]+/i);
    this.cachedVersion = match ? `${match[0]} (Embedded)` : raw.slice(0, 64);
    return this.cachedVersion;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.txChain;
    await this.pglite.close();
  }
}

export function isExternalDatabaseUrlConfigured(): boolean {
  const raw = (process.env.DATABASE_URL ?? '').trim();
  if (!raw || raw.startsWith('MY_')) return false;
  return raw.startsWith('postgres://') || raw.startsWith('postgresql://');
}

export async function createPgDatabase(options?: {
  connectionString?: string;
  dataDir?: string;
}): Promise<PgDatabase> {
  const conn = options?.connectionString?.trim() || (options?.dataDir ? '' : (process.env.DATABASE_URL ?? '').trim());
  if (conn && (conn.startsWith('postgres://') || conn.startsWith('postgresql://'))) {
    const poolDb = new PgPoolAdapter(conn);
    await poolDb.queryOne('SELECT 1 AS ok');
    return poolDb;
  }

  const defaultDir = path.resolve(process.cwd(), 'data', 'pgdata');
  const envDir = process.env.RESTAVO_PG_DIR?.trim();
  const resolvedDir = options?.dataDir ?? (envDir ? path.resolve(envDir) : defaultDir);

  const adapter = new PGliteAdapter(resolvedDir);
  try {
    await adapter.waitReady();
    return adapter;
  } catch (err) {
    const isTestOrCustom = Boolean(options?.dataDir || envDir);
    if (!isTestOrCustom && resolvedDir !== 'memory://' && fs.existsSync(resolvedDir)) {
      const backupDir = `${resolvedDir}.corrupt-${Date.now()}`;
      console.warn(
        `[pg] Embedded PGlite failed to initialize (${err instanceof Error ? err.message : String(err)}). Quarantining ${resolvedDir} -> ${backupDir} and reinitializing clean cluster.`,
      );
      try {
        fs.renameSync(resolvedDir, backupDir);
      } catch {
        fs.rmSync(resolvedDir, { recursive: true, force: true });
      }
      const recovered = new PGliteAdapter(resolvedDir);
      await recovered.waitReady();
      return recovered;
    }
    throw err;
  }
}
