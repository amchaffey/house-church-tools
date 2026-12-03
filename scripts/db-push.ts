/** Dev-only schema sync: creates the Postgres schemas (drizzle-kit cannot push policies into a schema that does not exist yet), then runs `drizzle-kit push --force`. Never commit migrations from module branches. */
import { existsSync, readdirSync } from 'node:fs';
import pg from 'pg';

const url = process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/hct';
const ids = existsSync('modules')
  ? readdirSync('modules', { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(`modules/${d.name}/package.json`))
      .map((d) => d.name.replace(/-/g, '_'))
  : [];
const client = new pg.Client({ connectionString: url });
await client.connect();
for (const s of ['core', ...ids]) await client.query(`create schema if not exists "${s}"`);
await client.end();
const proc = Bun.spawn(['node', 'node_modules/drizzle-kit/bin.cjs', 'push', '--force'], {
  stdout: 'inherit',
  stderr: 'inherit',
  env: process.env,
});
const code = await proc.exited;

// drizzle-kit push (0.31) creates policies without their USING / WITH CHECK expressions (generate is fine).
// Repair ours: every `<table>_community` and `<table>_cross_read` policy.
const fix = new pg.Client({ connectionString: url });
await fix.connect();
const { rows } = await fix.query<{ schemaname: string; tablename: string; policyname: string }>(
  "select schemaname, tablename, policyname from pg_policies where qual is null and (policyname like '%\\_community' or policyname like '%\\_cross\\_read' or policyname like '%\\_cross\\_update')",
);
for (const r of rows) {
  const on = `"${r.policyname}" on "${r.schemaname}"."${r.tablename}"`;
  if (r.policyname.endsWith('_cross_update'))
    await fix.query(
      `alter policy ${on} using (current_setting('app.cross_community', true) = 'on') with check (current_setting('app.cross_community', true) = 'on')`,
    );
  else if (r.policyname.endsWith('_cross_read'))
    await fix.query(`alter policy ${on} using (current_setting('app.cross_community', true) = 'on')`);
  else
    await fix.query(
      `alter policy ${on} using (community_id = nullif(current_setting('app.community_id', true), '')::uuid) with check (community_id = nullif(current_setting('app.community_id', true), '')::uuid)`,
    );
}
// FORCE makes the table owner (the app's DB role) subject to the policy too. Superusers always bypass RLS: in production connect as a non-superuser.
const all = await fix.query<{ schemaname: string; tablename: string }>(
  "select distinct schemaname, tablename from pg_policies where policyname like '%\\_community'",
);
for (const r of all.rows) await fix.query(`alter table "${r.schemaname}"."${r.tablename}" force row level security`);
await fix.end();
process.exit(code);
