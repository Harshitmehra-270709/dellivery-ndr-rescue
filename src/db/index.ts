import { mkdirSync } from 'node:fs';
import pg from 'pg';
import { SCHEMA } from './schema.js';

export type Row = Record<string, any>;
export interface Db {
  query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T | undefined>;
  close(): Promise<void>;
}

/** Postgres in production; embedded Postgres (PGlite) for local runs and tests, so no setup is needed. */
export async function openDb(opts: { url?: string; dataDir?: string } = {}): Promise<Db> {
  let run: (sql: string, params?: unknown[]) => Promise<Row[]>;
  let close: () => Promise<void>;
  if (opts.url) {
    const pool = new pg.Pool({ connectionString: opts.url, max: 10 });
    pool.on('error', (e) => console.error('postgres pool error', e.message));
    await pool.query(SCHEMA);
    run = async (sql, params) => (await pool.query(sql, params as any[])).rows;
    close = () => pool.end();
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    if (opts.dataDir) mkdirSync(opts.dataDir, { recursive: true });
    const lite = opts.dataDir ? new PGlite(opts.dataDir) : new PGlite();
    await lite.exec(SCHEMA);
    run = async (sql, params) => (await lite.query<Row>(sql, params as any[])).rows;
    close = () => lite.close();
  }
  return {
    query: async (sql, params) => (await run(sql, params)) as any,
    one: async (sql, params) => (await run(sql, params))[0] as any,
    close,
  };
}
