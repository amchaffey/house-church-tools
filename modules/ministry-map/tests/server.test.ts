import { call, fakeContext, provide, testDatabase } from '@hct/testing';
import { describe, expect, it } from 'vitest';
import mm from '../server/index.ts';
import { ensureTiers } from '../server/data.ts';
import { router } from '../server/router.ts';
import { dgroup, discipleship, placement, session, tier } from '../server/schema.ts';
import { eq } from 'drizzle-orm';

describe('permissions', () => {
  it('denies every procedure without ministry-map.access', async () => {
    const ctx = fakeContext({ moduleId: 'ministry-map' });
    await expect(call(router.map.get, {}, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call(router.sessions.start, {}, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call(router.placement.apply, { set: [], remove: [] }, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('declares only the access permission', () => {
    expect(Object.keys(mm.permissions)).toEqual(['ministry-map.access']);
  });
});

describe.skipIf(!process.env.DATABASE_URL)('with a database', () => {
  it('relations.disciplesOf dedupes, labels the source and skips archived people', async () => {
    const t = testDatabase();
    const seed = await t.seedCommunity([
      { firstName: 'Maker', lastName: 'M' },
      { firstName: 'Both', lastName: 'B' },
      { firstName: 'Manual', lastName: 'N' },
      { firstName: 'Gone', lastName: 'G' },
    ]);
    try {
      const [maker, both, manual, gone] = seed.people;
      const people = seed.people.map((p, i) => ({ ...p, archivedAt: i === 3 ? new Date() : null }));
      const ctx = fakeContext({ moduleId: 'ministry-map', db: t.db, communityId: seed.communityId, people: people as never });
      await ensureTiers(ctx);
      const [dg] = await t.db.select().from(tier).where(eq(tier.communityId, seed.communityId));
      const [g] = await t.db
        .insert(dgroup)
        .values({ communityId: seed.communityId, name: 'G', splitValue: 'male', leaderPersonId: maker!.id })
        .returning();
      await t.db.insert(placement).values([
        { personId: maker!.id, communityId: seed.communityId, tierId: dg!.id, dgroupId: g!.id },
        { personId: manual!.id, communityId: seed.communityId, tierId: dg!.id, dgroupId: null },
        { personId: both!.id, communityId: seed.communityId, tierId: dg!.id, dgroupId: g!.id },
        { personId: gone!.id, communityId: seed.communityId, tierId: dg!.id, dgroupId: g!.id },
      ]);
      await t.db.insert(discipleship).values([
        { communityId: seed.communityId, makerId: maker!.id, discipleId: both!.id },
        { communityId: seed.communityId, makerId: maker!.id, discipleId: manual!.id },
      ]);
      const out = (await provide(mm, 'relations.disciplesOf', { makerPersonId: maker!.id }, ctx)) as {
        person: { id: string };
        via: string;
      }[];
      const byId = Object.fromEntries(out.map((o) => [o.person.id, o.via]));
      expect(byId).toEqual({ [both!.id]: 'dgroup', [manual!.id]: 'map' });
      // one open session per house church
      await t.db.insert(session).values({ communityId: seed.communityId, name: 'A', status: 'open' });
      await expect(t.db.insert(session).values({ communityId: seed.communityId, name: 'B', status: 'open' })).rejects.toBeTruthy();
      // refs.resolve answers only its own type
      const refs = (await provide(mm, 'refs.resolve', { refs: [{ type: 'other.thing', id: 'x' }] }, ctx)) as unknown[];
      expect(refs).toEqual([]);
    } finally {
      await seed.cleanup();
      await t.end();
    }
  });
});
