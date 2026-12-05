import { Kernel, loadEnv } from '@hct/kernel';
import { defineModule } from '@hct/kernel-sdk';
import { church, community as communityTable, eq, type Db } from '@hct/kernel-sdk/db';
import { drizzle } from 'drizzle-orm/node-postgres';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/hct';
const pool = new pg.Pool({ connectionString: url, max: 2 });
const ready = await pool.query('select page_slug from core.community limit 0').then(
  () => true,
  () => false,
);
afterAll(() => pool.end());

const id = `m${Math.random().toString(16).slice(2, 10)}`;
const mod = defineModule({ id, permissions: { [`${id}.access`]: { label: 'Use' } } });
const env = loadEnv({ DATABASE_URL: url, APP_SECRET: 'x'.repeat(40), APP_URL: 'http://localhost:3999' });
const db = drizzle(pool) as unknown as Db;
const kernel = new Kernel({ env, modules: [mod], database: { pool, db } });
const dist = mkdtempSync(join(tmpdir(), 'hct-dist-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><title>app</title>');
// no static files in this fake dist: every request falls through to the SPA index
const app = createApp(kernel, { webDist: dist, serveStatic: () => (_c, next) => next() });
const get = (path: string) => app.fetch(new Request(`http://localhost${path}`));

describe.skipIf(!ready)('page paths on the server', () => {
  it('marks house church pages noindex, and only them', async () => {
    for (const path of ['/joy-of-being', '/joy-of-being/0190d6e0-0000-7000-8000-000000000000'])
      expect((await get(path)).headers.get('X-Robots-Tag'), path).toBe('noindex');
    for (const path of ['/', '/sign-in', '/admin/church/house-churches', '/account', `/${id}`, `/${id}/anything`, '/health', '/api/nope'])
      expect((await get(path)).headers.get('X-Robots-Tag'), path).toBeNull();
  });

  it('serves the install manifest of a page with the page as its start_url', async () => {
    const slug = `man-${Math.random().toString(36).slice(2, 10)}`;
    const [ch] = await db.insert(church).values({ name: 'M' }).returning();
    const [c] = await db.insert(communityTable).values({ churchId: ch!.id, name: 'Manifest HC', pageSlug: slug }).returning();
    try {
      const r = await get(`/api/page/${slug}/manifest.webmanifest`);
      expect(r.status).toBe(200);
      expect(await r.json()).toMatchObject({ name: 'Manifest HC', start_url: `/${slug}` });
      expect((await get('/api/page/no-such-page/manifest.webmanifest')).status).toBe(404);
    } finally {
      await db.delete(communityTable).where(eq(communityTable.id, c!.id));
    }
  });
});
