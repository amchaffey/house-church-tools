import { readdirSync, existsSync } from 'node:fs';
import { defineConfig } from 'drizzle-kit';

// Schemas: core + one per module in modules/<id> (id with '-' -> '_'). pg-boss keeps its own `pgboss` schema, untouched.
const moduleIds = existsSync('./modules')
  ? readdirSync('./modules', { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(`./modules/${d.name}/package.json`))
      .map((d) => d.name)
  : [];

export default defineConfig({
  dialect: 'postgresql',
  schema: ['./packages/kernel-sdk/src/db/core.ts', ...moduleIds.map((id) => `./modules/${id}/server/schema.ts`)],
  out: './migrations',
  schemaFilter: ['core', ...moduleIds.map((id) => id.replace(/-/g, '_'))],
  dbCredentials: { url: process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/hct' },
});
