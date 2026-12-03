/**
 * Database role and row level security setup, shared by scripts/migrate.ts (production), scripts/db-push.ts (dev) and
 * @hct/testing. Takes anything with `query(text, values?)` (pg.Client / pg.Pool), run as a superuser or the schema owner.
 *
 * Why: a Postgres superuser (or any BYPASSRLS role) ignores row level security completely. The app must connect as
 * `hct_app`: NOSUPERUSER NOBYPASSRLS, owning no tables; migrations run as the owner.
 */
export interface SqlRunner {
  query(text: string, values?: unknown[]): Promise<{ rows: any[] }>;
}

export const APP_ROLE = 'hct_app';

const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;
const literal = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** FORCE ROW LEVEL SECURITY on every table that has a community policy, so even its owner is subject to the policy. */
export async function forceRowLevelSecurity(c: SqlRunner): Promise<number> {
  const { rows } = await c.query(
    "select distinct schemaname, tablename from pg_policies where policyname like '%\\_community' and schemaname not in ('pgboss', 'drizzle')",
  );
  for (const r of rows) await c.query(`alter table ${ident(r.schemaname)}.${ident(r.tablename)} force row level security`);
  return rows.length;
}

/** Create (or update) the app login role. NOSUPERUSER NOBYPASSRLS, cannot create databases or roles. Without a password it cannot log in over TCP. */
export async function ensureAppRole(c: SqlRunner, opts: { role?: string; password?: string | null } = {}) {
  const role = opts.role ?? APP_ROLE;
  const { rows } = await c.query('select 1 from pg_roles where rolname = $1', [role]);
  const attrs = 'LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION';
  try {
    if (!rows.length) await c.query(`create role ${ident(role)} ${attrs}`);
    else await c.query(`alter role ${ident(role)} ${attrs}`);
  } catch (e) {
    if ((e as { code?: string }).code !== '42710') throw e; // created concurrently
  }
  if (opts.password) await c.query(`alter role ${ident(role)} password ${literal(opts.password)}`);
}

/**
 * Grant the app role what it needs and nothing more: usage on every application schema, DML on tables, usage on sequences,
 * plus default privileges so tables created by later migrations are covered. `drizzle` (migration history) is never granted.
 * pg-boss keeps its own `pgboss` schema, owned by the app role (it is a job queue, not application data).
 */
export async function grantAppRole(c: SqlRunner, opts: { role?: string; pgboss?: boolean } = {}) {
  const role = ident(opts.role ?? APP_ROLE);
  const { rows: db } = await c.query('select current_database() as name');
  await c.query(`grant connect on database ${ident(db[0].name)} to ${role}`);
  const { rows } = await c.query(
    "select nspname from pg_namespace where nspname !~ '^pg_' and nspname not in ('information_schema', 'public', 'drizzle', 'pgboss')",
  );
  for (const { nspname } of rows) {
    const s = ident(nspname);
    await c.query(`grant usage on schema ${s} to ${role}`);
    await c.query(`grant select, insert, update, delete on all tables in schema ${s} to ${role}`);
    await c.query(`grant usage, select on all sequences in schema ${s} to ${role}`);
    await c.query(`alter default privileges in schema ${s} grant select, insert, update, delete on tables to ${role}`);
    await c.query(`alter default privileges in schema ${s} grant usage, select on sequences to ${role}`);
  }
  if (opts.pgboss !== false) await c.query(`create schema if not exists pgboss authorization ${role}`);
}

/** All three, in order. Safe to run on every migration and every boot. */
export async function setupAppRole(c: SqlRunner, opts: { role?: string; password?: string | null; pgboss?: boolean } = {}) {
  await forceRowLevelSecurity(c);
  await ensureAppRole(c, opts);
  await grantAppRole(c, opts);
}
