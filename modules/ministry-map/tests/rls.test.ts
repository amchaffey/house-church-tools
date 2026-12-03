import { call, fakeContext, provide, testDatabase } from '@hct/testing';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { ensureTiers } from '../server/data.ts';
import mm from '../server/index.ts';
import { router } from '../server/router.ts';
import { dgroup, discipleship, placement, tier } from '../server/schema.ts';

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('as the plain app role (row level security applies)', () => {
  it('isolates houses churches, validates ids and keeps group rules', async () => {
    const t = testDatabase(url, { nonSuperuser: true });
    const A = await t.seedCommunity([
      { firstName: 'Al', lastName: 'A' },
      { firstName: 'Bo', lastName: 'A' },
      { firstName: 'Cy', lastName: 'A' },
    ]);
    const B = await t.seedCommunity([{ firstName: 'Zed', lastName: 'B' }]);
    try {
      const [al, bo, cy] = A.people;
      await t.admin
        .update((await import('@hct/kernel-sdk/db')).person)
        .set({ gender: 'male' })
        .where(eq((await import('@hct/kernel-sdk/db')).person.id, al!.id));
      const people = [
        { ...al!, gender: 'male', archivedAt: null },
        { ...bo!, gender: 'female', archivedAt: null },
        { ...cy!, gender: 'male', archivedAt: null },
      ];
      const ctx = fakeContext({
        moduleId: 'ministry-map',
        permissions: ['ministry-map.access'],
        db: t.db,
        communityId: A.communityId,
        people: people as never,
        user: { personId: al!.id },
      });
      const ctxB = fakeContext({
        moduleId: 'ministry-map',
        permissions: ['ministry-map.access'],
        db: t.db,
        communityId: B.communityId,
        people: [],
      });
      await ensureTiers(ctx);
      await ensureTiers(ctxB);
      const tiersA = await t.admin.select().from(tier).where(eq(tier.communityId, A.communityId));
      const tiersB = await t.admin.select().from(tier).where(eq(tier.communityId, B.communityId));
      expect(tiersA).toHaveLength(5);

      // RLS: community A sees only its own tiers through the app role
      const seen = await ctx.tx((tx) => tx.select().from(tier));
      expect(seen.every((r) => r.communityId === A.communityId)).toBe(true);

      // ids from another house church are refused
      await expect(
        call(
          router.people.create,
          { firstName: 'X', lastName: 'Y', gender: null, tierId: tiersB[0]!.id, dgroupId: null },
          { context: ctx },
        ),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      await expect(call(router.disciple.add, { makerId: al!.id, discipleId: B.people[0]!.id }, { context: ctx })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      });
      await expect(
        call(router.config.saveGroup, { name: 'G', splitValue: 'male', leaderPersonId: B.people[0]!.id }, { context: ctx }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      await expect(call(router.notes.add, { personId: B.people[0]!.id, body: 'hi' }, { context: ctx })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      });

      // groups: create, place Al and Bo?  Bo is female, so a male group refuses her; Al fits.
      const gid = await call(router.config.saveGroup, { name: 'Men', splitValue: 'male', leaderPersonId: al!.id }, { context: ctx });
      const dg = tiersA.find((x) => x.name === 'D-Group')!;
      const inv = tiersA.find((x) => x.name === 'Invest')!;
      await expect(
        call(router.placement.apply, { set: [{ personId: bo!.id, tierId: dg.id, dgroupId: gid, sort: 0 }], remove: [] }, { context: ctx }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      await call(
        router.placement.apply,
        {
          set: [
            { personId: al!.id, tierId: dg.id, dgroupId: gid, sort: 0 },
            { personId: cy!.id, tierId: dg.id, dgroupId: gid, sort: 1 },
          ],
          remove: [],
        },
        { context: ctx },
      );

      // changing the split of a group with members of the other split is refused
      await expect(
        call(router.config.saveGroup, { id: gid, name: 'Men', splitValue: 'female', leaderPersonId: al!.id }, { context: ctx }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });

      // disciples: the group leader's disciples are Cy (via dgroup) plus a manual one; removing someone from the map hides their link
      await call(router.disciple.add, { makerId: al!.id, discipleId: bo!.id }, { context: ctx });
      await call(
        router.placement.apply,
        { set: [{ personId: bo!.id, tierId: inv.id, dgroupId: null, sort: 0 }], remove: [] },
        { context: ctx },
      );
      const via = async () =>
        Object.fromEntries(
          ((await provide(mm, 'relations.disciplesOf', { makerPersonId: al!.id }, ctx)) as { person: { id: string }; via: string }[]).map(
            (o) => [o.person.id, o.via],
          ),
        );
      expect(await via()).toEqual({ [cy!.id]: 'dgroup', [bo!.id]: 'map' });
      await call(router.placement.apply, { set: [], remove: [bo!.id] }, { context: ctx });
      expect(await via()).toEqual({ [cy!.id]: 'dgroup' });

      // turning off "holds groups" clears the group on that tier's placements, so no stale D-Group links
      await call(
        router.config.saveTier,
        { id: dg.id, name: dg.name, description: '', holdsGroups: false, overlooked: true },
        { context: ctx },
      );
      const rows = await t.admin.select().from(placement).where(eq(placement.communityId, A.communityId));
      expect(rows.every((r) => r.dgroupId === null)).toBe(true);
      expect(await via()).toEqual({});

      // deleting a person keeps rows they only created (created_by set null) and cascades the subject rows
      await t.admin
        .insert(discipleship)
        .values({ communityId: A.communityId, makerId: cy!.id, discipleId: al!.id, createdBy: bo!.id })
        .onConflictDoNothing();
      await t.admin.delete((await import('@hct/kernel-sdk/db')).person).where(eq((await import('@hct/kernel-sdk/db')).person.id, bo!.id));
      const kept = await t.admin.select().from(discipleship).where(eq(discipleship.makerId, cy!.id));
      expect(kept).toHaveLength(1);
      expect(kept[0]!.createdBy).toBeNull();
      expect((await t.admin.select().from(dgroup).where(eq(dgroup.id, gid))).length).toBe(1);
    } finally {
      await A.cleanup();
      await B.cleanup();
      await t.end();
    }
  });
});
