import { createPasswordAccount, Kernel, createLinks, loadEnv } from '@hct/kernel';
import { api, defineModule } from '@hct/kernel-sdk';
import { communityModule, grant, moduleRelease, person, eq } from '@hct/kernel-sdk/db';
import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { church, community as communityTable } from '@hct/kernel-sdk/db';
import type { Db } from '@hct/kernel-sdk';
import { createApp } from '../src/app.ts';

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/hct';
const pool = new pg.Pool({ connectionString: url, max: 4 });
const ready = await pool.query('select pattern_date from core.meeting limit 0').then(
  () => true,
  () => false,
);
afterAll(() => pool.end());

const id = `m${Math.random().toString(16).slice(2, 10)}`;
const mod = defineModule({
  id,
  permissions: { [`${id}.access`]: { label: 'Use' } },
  api: {
    act: api.link('act').handler(async ({ context }) => ({
      personId: context.link.personId,
      user: context.user?.personId ?? null,
      community: context.communityId,
    })),
  },
});
const env = loadEnv({ DATABASE_URL: url, APP_SECRET: 'x'.repeat(40), APP_URL: 'http://localhost:3999' });
const db = drizzle(pool) as unknown as Db;
const kernel = new Kernel({ env, modules: [mod], database: { pool, db } });
const app = createApp(kernel);

const call = async (token: string | null, cookie?: string) => {
  const link = new RPCLink({
    url: `http://localhost/api/${id}`,
    fetch: (req) => Promise.resolve(app.fetch(req as Request)),
    headers: { ...(token ? { 'x-hct-link': token } : {}), ...(cookie ? { cookie } : {}) },
  });
  const client = createORPCClient<{ act: () => Promise<{ personId: string; user: string | null; community: string }> }>(link);
  return client.act().then(
    (r) => ({ ok: true as const, r }),
    (e) => ({ ok: false as const, e }),
  );
};

async function setup(mode: 'develop' | 'test' | 'live') {
  const [ch] = await db.insert(church).values({ name: 'L' }).returning();
  const [c] = await db
    .insert(communityTable)
    .values({ churchId: ch!.id, name: 'L', pageSlug: `l-${Math.random().toString(36).slice(2, 12)}` })
    .returning();
  const [p] = await db
    .insert(person)
    .values({ firstName: 'P', lastName: 'L', email: `p-${crypto.randomUUID()}@t.example`, communityId: c!.id })
    .returning();
  await db.insert(communityModule).values({ communityId: c!.id, moduleKey: id, enabled: true });
  await db.insert(moduleRelease).values({ module: id, mode }).onConflictDoUpdate({ target: moduleRelease.module, set: { mode } });
  const token = createLinks(kernel.linkKey, env.APP_URL, id).create({ action: 'act', personId: p!.id }).token;
  return { c: c!, p: p!, token };
}

describe.skipIf(!ready)('signed links on module APIs', () => {
  it('works for a Test-mode module, not for Develop', async () => {
    const s = await setup('test');
    const r = await call(s.token);
    expect(r.ok && r.r.personId).toBe(s.p.id);
    const d = await setup('develop');
    expect((await call(d.token)).ok).toBe(false);
  });

  it('rejects archived people and archived house churches, and forged links', async () => {
    const s = await setup('live');
    expect((await call(s.token)).ok).toBe(true);
    expect((await call(`${s.token}x`)).ok).toBe(false);
    await db.update(person).set({ archivedAt: new Date() }).where(eq(person.id, s.p.id));
    expect((await call(s.token)).ok).toBe(false);
    const t = await setup('live');
    await db.update(communityTable).set({ archivedAt: new Date() }).where(eq(communityTable.id, t.c.id));
    expect((await call(t.token)).ok).toBe(false);
  });

  it('is honoured alongside a session, also for a church admin without a house church', async () => {
    const s = await setup('live');
    // church admin with no house church
    const [admin] = await db
      .insert(person)
      .values({ firstName: 'Ad', lastName: 'Min', email: `ad-${crypto.randomUUID()}@t.example`, communityId: null })
      .returning();
    await db.insert(grant).values({ communityId: null, personId: admin!.id, permission: 'church.admin' });
    await createPasswordAccount(kernel.auth, admin!.id, db, 'password-123');
    const res = await kernel.auth.api.signInEmail({ body: { email: admin!.email!, password: 'password-123' }, returnHeaders: true });
    const cookie = (res.headers.getSetCookie?.() ?? []).map((c: string) => c.split(';')[0]).join('; ');
    expect(cookie).toContain('=');
    const r = await call(s.token, cookie);
    expect(r.ok && r.r).toMatchObject({ personId: s.p.id, user: null, community: s.c.id });
    // same house church member with a session: ctx.user and ctx.link are both set
    const [m] = await db
      .insert(person)
      .values({ firstName: 'M', lastName: 'M', email: `m-${crypto.randomUUID()}@t.example`, communityId: s.c.id })
      .returning();
    await createPasswordAccount(kernel.auth, m!.id, db, 'password-123');
    const res2 = await kernel.auth.api.signInEmail({ body: { email: m!.email!, password: 'password-123' }, returnHeaders: true });
    const cookie2 = (res2.headers.getSetCookie?.() ?? []).map((c: string) => c.split(';')[0]).join('; ');
    const r2 = await call(s.token, cookie2);
    expect(r2.ok && r2.r).toMatchObject({ personId: s.p.id, user: m!.id });
  });

  it('lets a church admin through when their house church is archived', async () => {
    const s = await setup('live');
    const [admin] = await db
      .insert(person)
      .values({ firstName: 'Ad', lastName: 'Min', email: `ad-${crypto.randomUUID()}@t.example`, communityId: s.c.id })
      .returning();
    await db.insert(grant).values({ communityId: null, personId: admin!.id, permission: 'church.admin' });
    await createPasswordAccount(kernel.auth, admin!.id, db, 'password-123');
    await db.update(communityTable).set({ archivedAt: new Date() }).where(eq(communityTable.id, s.c.id));
    const res = await kernel.auth.api.signInEmail({ body: { email: admin!.email!, password: 'password-123' }, returnHeaders: true });
    const headers = new Headers({ cookie: (res.headers.getSetCookie?.() ?? []).map((c: string) => c.split(';')[0]).join('; ') });
    expect(await kernel.sessionFromHeaders(headers)).toMatchObject({ personId: admin!.id, communityId: null });
    // an ordinary member of the archived house church is still locked out
    const [m] = await db
      .insert(person)
      .values({ firstName: 'M', lastName: 'M', email: `m-${crypto.randomUUID()}@t.example`, communityId: s.c.id })
      .returning();
    await createPasswordAccount(kernel.auth, m!.id, db, 'password-123');
    const res2 = await kernel.auth.api.signInEmail({ body: { email: m!.email!, password: 'password-123' }, returnHeaders: true });
    expect(
      await kernel.sessionFromHeaders(
        new Headers({ cookie: (res2.headers.getSetCookie?.() ?? []).map((c: string) => c.split(';')[0]).join('; ') }),
      ),
    ).toBeNull();
  });
});
