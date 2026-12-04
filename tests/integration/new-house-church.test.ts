/**
 * A church admin adds a house church with a tool switched on: its admins see the tool once it is Live,
 * and the House churches page is told which tools are not Live yet (they stay hidden from house churches).
 * Needs DATABASE_URL (run `bun run db:push` first).
 */
import { Kernel, kernelRouter, loadEnv } from '@hct/kernel';
import type { SessionUser } from '@hct/kernel';
import type { Db } from '@hct/kernel-sdk';
import { community, eq, grant, moduleRelease, person } from '@hct/kernel-sdk/db';
import { call } from '@orpc/server';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { modules } from '../../apps/server/src/modules.ts';

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const ready = url
  ? await new pg.Pool({ connectionString: url, max: 1 }).query('select 1 from songbook.song limit 0').then(
      () => true,
      () => false,
    )
  : false;

describe.skipIf(!ready)('adding a house church with Songbook', () => {
  const pool = new pg.Pool({ connectionString: url, max: 4 });
  const db = drizzle(pool) as unknown as Db;
  const env = loadEnv({ DATABASE_URL: url!, APP_SECRET: 'x'.repeat(40), APP_URL: 'http://localhost:3999' });
  const kernel = new Kernel({ env, modules, database: { pool, db } });
  const tag = Math.random().toString(16).slice(2, 8);
  const made: string[] = [];
  let churchAdmin: SessionUser;
  let savedMode: string | undefined;
  vi.spyOn(console, 'log').mockImplementation(() => {});

  const as = (user: SessionUser) => ({ context: { kernel, user } as never });
  const setSongbook = (mode: 'develop' | 'test' | 'live') =>
    db.insert(moduleRelease).values({ module: 'songbook', mode }).onConflictDoUpdate({ target: moduleRelease.module, set: { mode } });

  /** Adds a house church through the church admin API and returns its first admin as a signed-in (non-developer) user. */
  async function addHouseChurch() {
    const n = made.length;
    const r = await call(
      kernelRouter.church.createCommunity,
      {
        name: `New ${tag} ${n}`,
        modules: ['songbook'],
        admins: [{ firstName: 'Nia', lastName: 'New', email: `nia${n}-${tag}@t.example` }],
      },
      as(churchAdmin),
    );
    made.push(r.communityId);
    const [p] = await db.select().from(person).where(eq(person.id, r.adminPersonIds[0]!));
    return { id: `auth-n${n}-${tag}`, personId: p!.id, communityId: r.communityId, name: 'Nia New', email: p!.email!, isDeveloper: false };
  }

  beforeAll(async () => {
    savedMode = (await db.select().from(moduleRelease).where(eq(moduleRelease.module, 'songbook')))[0]?.mode;
    const [p] = await db
      .insert(person)
      .values({ firstName: 'Cora', lastName: 'Church', email: `cora-${tag}@t.example` })
      .returning();
    await db.insert(grant).values({ communityId: null, personId: p!.id, permission: 'church.admin' });
    churchAdmin = { id: `auth-c-${tag}`, personId: p!.id, communityId: null, name: 'Cora Church', email: p!.email!, isDeveloper: false };
  });

  afterAll(async () => {
    if (savedMode) await setSongbook(savedMode as never);
    else await db.delete(moduleRelease).where(eq(moduleRelease.module, 'songbook'));
    for (const id of made) {
      await db.delete(person).where(eq(person.communityId, id));
      await db.delete(community).where(eq(community.id, id));
    }
    await db.delete(grant).where(eq(grant.personId, churchAdmin.personId));
    await db.delete(person).where(eq(person.id, churchAdmin.personId));
    await pool.end();
  });

  it("the new house church's admin gets Songbook when it is Live", async () => {
    await setSongbook('live');
    const admin = await addHouseChurch();
    const me = await call(kernelRouter.me, undefined, as(admin));
    expect(me.modules.map((m) => m.id)).toContain('songbook');
    const list = await call(kernelRouter.church.communities, undefined, as(churchAdmin));
    expect(list.find((c) => c.id === admin.communityId)?.modules).toEqual(['songbook']);
  });

  it('a tool in Test is switched on but hidden, and the church admin is told its mode', async () => {
    await setSongbook('test');
    const admin = await addHouseChurch();
    const me = await call(kernelRouter.me, undefined, as(admin));
    expect(me.modules.map((m) => m.id)).not.toContain('songbook');
    const tools = await call(kernelRouter.church.availableModules, undefined, as(churchAdmin));
    expect(tools).toContainEqual({ id: 'songbook', mode: 'test' });
  });
});
