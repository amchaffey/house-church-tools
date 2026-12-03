/**
 * Production migration runner (entrypoint runs it as the Postgres superuser over the unix socket, before the app starts):
 *   1. apply ./migrations with drizzle's migrator
 *   2. FORCE row level security on every community table
 *   3. create/refresh the `hct_app` login role (password from APP_DB_PASSWORD) and its grants (incl. default privileges)
 * Fails loudly when there are no migrations. Uses MIGRATE_DATABASE_URL, else DATABASE_URL.
 */
import { existsSync, readFileSync } from 'node:fs';
import { setupAppRole } from '@hct/kernel-sdk/dbsetup';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

const folder = './migrations';
const journal = `${folder}/meta/_journal.json`;
if (!existsSync(journal) || (JSON.parse(readFileSync(journal, 'utf8')).entries ?? []).length === 0) {
  console.error('[migrate] No migrations found in ./migrations. Run `bun run db:generate` and commit the result.');
  process.exit(1);
}
const url = process.env.MIGRATE_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error('[migrate] MIGRATE_DATABASE_URL (or DATABASE_URL) is required');
  process.exit(1);
}
const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  await migrate(drizzle(pool), { migrationsFolder: folder });
  const password = process.env.APP_DB_PASSWORD || null;
  if (process.env.NODE_ENV === 'production' && !password) throw new Error('APP_DB_PASSWORD is required in production');
  await setupAppRole(pool, { password });
  console.log('[migrate] done');
} catch (e) {
  console.error('[migrate] failed', e);
  process.exitCode = 1;
} finally {
  await pool.end();
}
