import { call, fakeContext, provide, testDatabase } from '@hct/testing';
import { describe, expect, it } from 'vitest';
import mm from '../server/index.ts';
import { ensureTiers, loadMap } from '../server/data.ts';
import { router } from '../server/router.ts';
import { connection, dgroup, discipleship, placement, tier } from '../server/schema.ts';
import { eq } from 'drizzle-orm';

describe('permissions', () => {
  it('denies every procedure without ministry-map.access', async () => {
    const ctx = fakeContext({ moduleId: 'ministry-map' });
    await expect(call(router.map.get, undefined, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call(router.status, undefined, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call(router.people.setGender, { personId: 'x', gender: 'male' }, { context: ctx })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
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
      // the live map carries every connection, with no session
      await t.db.insert(connection).values({
        communityId: seed.communityId,
        aId: [maker!.id, both!.id].sort()[0]!,
        bId: [maker!.id, both!.id].sort()[1]!,
        kind: 'connection',
      });
      const live = await loadMap(ctx);
      expect(live.connections).toHaveLength(1);
      expect(live).not.toHaveProperty('session');
      // refs.resolve sends old session refs to the map and ignores other types
      const old = (await provide(mm, 'refs.resolve', { refs: [{ type: 'ministrymap.session', id: 'gone' }] }, ctx)) as {
        label: string;
        href: string;
      }[];
      expect(old).toEqual([{ ref: { type: 'ministrymap.session', id: 'gone' }, label: 'Ministry Map', href: '/ministry-map' }]);
      const refs = (await provide(mm, 'refs.resolve', { refs: [{ type: 'other.thing', id: 'x' }] }, ctx)) as unknown[];
      expect(refs).toEqual([]);
    } finally {
      await seed.cleanup();
      await t.end();
    }
  });
});
