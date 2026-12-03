import type { Db } from '@hct/kernel-sdk';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';

export interface Database {
  pool: pg.Pool;
  db: Db;
}

export function createDatabase(url: string): Database {
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  return { pool, db: drizzle(pool) as unknown as Db };
}
