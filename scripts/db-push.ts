/** Dev-only schema sync: creates the Postgres schemas (drizzle-kit cannot push policies into a schema that does not exist yet), then runs `drizzle-kit push --force`. Never commit migrations from module branches. */
import { existsSync, readdirSync } from 'node:fs';
import { forceRowLevelSecurity } from '@hct/kernel-sdk/dbsetup';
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
// Repair ours: every `<table>_community` and `<table>_cross_read_<column>` policy.
const fix = new pg.Client({ connectionString: url });
await fix.connect();
const { rows } = await fix.query<{ schemaname: string; tablename: string; policyname: string }>(
  "select schemaname, tablename, policyname from pg_policies where qual is null and (policyname like '%\\_community' or policyname like '%\\_cross\\_read\\_%' or policyname like '%\\_cross\\_update\\_%' or policyname like '%\\_church\\_admin\\_update\\_%' or policyname like '%\\_church\\_admin\\_insert' or policyname like '%\\_church\\_admin\\_read')",
);
for (const r of rows) {
  const on = `"${r.policyname}" on "${r.schemaname}"."${r.tablename}"`;
  const cu = /_cross_update_([a-z_]+)$/.exec(r.policyname);
  const cr = /_cross_read_([a-z_]+)$/.exec(r.policyname);
  const ca = /_church_admin_update_([a-z_]+)$/.exec(r.policyname);
  if (cu)
    await fix.query(
      `alter policy ${on} using (current_setting('app.cross_update', true) = 'on' and ${cu[1]}) with check (current_setting('app.cross_update', true) = 'on' and ${cu[1]})`,
    );
  else if (ca)
    await fix.query(
      `alter policy ${on} using (current_setting('app.church_admin', true) = 'on' and ${ca[1]}) with check (current_setting('app.church_admin', true) = 'on')`,
    );
  else if (r.policyname.endsWith('_church_admin_read'))
    await fix.query(`alter policy ${on} using (current_setting('app.church_admin', true) = 'on')`);
  else if (r.policyname.endsWith('_church_admin_insert'))
    await fix.query(`alter policy ${on} with check (current_setting('app.church_admin', true) = 'on')`);
  else if (cr) await fix.query(`alter policy ${on} using (current_setting('app.cross_community', true) = 'on' and ${cr[1]})`);
  else
    await fix.query(
      `alter policy ${on} using (community_id = nullif(current_setting('app.community_id', true), '')::uuid) with check (community_id = nullif(current_setting('app.community_id', true), '')::uuid)`,
    );
}
// FORCE makes the table owner (the app's DB role) subject to the policy too. Superusers always bypass RLS: production connects as hct_app (see scripts/migrate.ts).
await forceRowLevelSecurity(fix);
await fix.end();
process.exit(code);
