import type { MeetingSummary } from '@hct/contracts';
import { meeting } from '@hct/kernel-sdk/db';
import { call, fakeContext, testDatabase } from '@hct/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MealsSettings } from '../shared/index.ts';
import { syncDinner } from '../server/core.ts';
import { router } from '../server/router.ts';
import * as t from '../server/schema.ts';

const NOW = new Date('2027-01-05T12:00:00Z');
const START = new Date('2027-01-09T00:30:00Z'); // Fri Jan 8, 6:30 PM Chicago
const END = new Date('2027-01-09T03:30:00Z');

describe('dinner page procedures', () => {
  const td = testDatabase();
  let seed: Awaited<ReturnType<typeof td.seedCommunity>>;
  let meetingId = '';
  let otherMeetingId = '';
  const HH = '0190aaaa-0000-7000-8000-000000000001';
  const summary = (id: string, status: 'scheduled' | 'cancelled' = 'scheduled') =>
    ({ id, kind: 'regular', status, startsAt: START, endsAt: END, title: null, location: null, note: null }) as unknown as MeetingSummary;

  beforeAll(async () => {
    seed = await td.seedCommunity([
      { firstName: 'Ann', lastName: 'Member' },
      { firstName: 'Bob', lastName: 'Member' },
    ]);
    const mk = async (startsAt: Date, endsAt: Date) =>
      ((await td.admin.insert(meeting).values({ communityId: seed.communityId, startsAt, endsAt }).returning())[0] as { id: string }).id;
    meetingId = await mk(START, END);
    otherMeetingId = await mk(new Date('2027-01-16T00:30:00Z'), new Date('2027-01-16T03:30:00Z'));
    await td.admin.insert(t.item).values({ communityId: seed.communityId, meetingId, label: 'Tortillas', tags: ['GF'] });
    await td.admin.insert(t.item).values({ communityId: seed.communityId, meetingId, label: 'Salsa' });
    await td.admin
      .insert(t.dietary)
      .values({ communityId: seed.communityId, personId: seed.people[0]?.id as string, allergies: ['Dairy'] });
  });
  afterAll(async () => {
    await seed.cleanup();
    await td.end();
  });

  /** A context for one viewer of the Dinner item of `meetingId`. */
  const ctxFor = (viewer: 'member' | 'guest', anyone: boolean, mId = meetingId, via: 'session' | 'token' = 'session') => {
    const pid = seed.people[0]?.id as string;
    const ctx = fakeContext({
      db: td.db,
      communityId: seed.communityId,
      moduleId: 'meals',
      now: NOW,
      settings: MealsSettings.parse({}),
      people: seed.people as never,
      user: viewer === 'member' && via === 'session' ? { personId: pid } : null,
      page: {
        viewer: viewer === 'member' ? { personId: pid, via, member: true } : { personId: null, via: 'anon', member: false },
        item: { kind: 'dinner', title: 'Dinner: Taco night', meetingId: mId },
        membersOnly: !anyone,
      },
    });
    const household = {
      id: HH,
      name: 'Member',
      address: null,
      members: seed.people.map((p) => ({ personId: p.id, role: 'adult' as const })),
    };
    ctx.meetings.get = (async (id: string) => (id === meetingId || id === otherMeetingId ? summary(id) : null)) as never;
    ctx.directory.householdOfPerson = (async () => household) as never;
    ctx.directory.listHouseholds = (async () => [household]) as never;
    return ctx;
  };
  const base = { slug: 'x', itemId: 'y' };

  it('refuses guests when Dinner is Members only', async () => {
    const ctx = ctxFor('guest', false);
    await expect(call(router.dinner.get, base, { context: ctx })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(
      call(
        router.dinner.rsvp,
        { ...base, answer: 'yes', counts: { adults: 1, kids3Up: 0, kidsUnder3: 0, guests: 0 }, name: 'Jordan' },
        { context: ctx },
      ),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('a guest RSVPs and claims by name when Dinner is Anyone, and counts toward food', async () => {
    const guest = ctxFor('guest', true);
    await call(
      router.dinner.rsvp,
      { ...base, answer: 'yes', counts: { adults: 2, kids3Up: 1, kidsUnder3: 1, guests: 5 }, name: '  Jordan   Lee ' },
      { context: guest },
    );
    const mine = await call(router.dinner.mine, { ...base, name: 'jordan lee' }, { context: guest });
    expect(mine).toEqual({ adults: 2, kids3Up: 1, kidsUnder3: 1 });
    // a second answer by the same name updates, it does not add a row
    await call(
      router.dinner.rsvp,
      { ...base, answer: 'yes', counts: { adults: 2, kids3Up: 0, kidsUnder3: 1, guests: 0 }, name: 'Jordan Lee' },
      { context: guest },
    );
    const rows = await td.admin.select().from(t.guestRsvp);
    expect(rows.filter((r) => r.meetingId === meetingId)).toHaveLength(1);

    const before = await call(router.dinner.get, base, { context: guest });
    const salsa = before.items.find((i) => i.label === 'Salsa');
    await expect(call(router.dinner.claim, { ...base, mealItemId: salsa?.id as string }, { context: guest })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    await call(router.dinner.claim, { ...base, mealItemId: salsa?.id as string, name: 'Jordan Lee' }, { context: guest });
    await expect(
      call(router.dinner.claim, { ...base, mealItemId: salsa?.id as string, name: 'Sam' }, { context: guest }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    // only the same name can release it
    await expect(
      call(router.dinner.unclaim, { ...base, mealItemId: salsa?.id as string, name: 'Sam' }, { context: guest }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    // guests count for food: 2 adults here, nobody else has answered
    const after = await call(router.dinner.get, { ...base, name: 'jordan lee' }, { context: guest });
    expect(after.headcount.food).toBe(2);
    expect(after.headcount.kidsUnder3).toBe(1);
    expect(after.items.find((i) => i.label === 'Salsa')?.claimedBy).toMatchObject({ label: 'Jordan Lee', mine: true });
    // any other guest (another name, or none yet) never gets Jordan's name: just "A guest"
    for (const input of [base, { ...base, name: 'Sam' }]) {
      const other = await call(router.dinner.get, input, { context: guest });
      expect(other.items.find((i) => i.label === 'Salsa')?.claimedBy).toEqual({ label: 'A guest', mine: false, guestName: null });
      expect(JSON.stringify(other)).not.toMatch(/jordan/i);
    }
    // members do see who claimed it
    const asMember = await call(router.dinner.get, base, { context: ctxFor('member', false) });
    expect(asMember.items.find((i) => i.label === 'Salsa')?.claimedBy?.label).toBe('Jordan Lee');
    // a guest sees no allergies and no other guests
    expect(after.allergies).toBeNull();
    expect(after.guestRsvps).toEqual([]);

    await call(
      router.dinner.rsvp,
      { ...base, answer: 'no', counts: { adults: 0, kids3Up: 0, kidsUnder3: 0, guests: 0 }, name: 'Jordan Lee' },
      { context: guest },
    );
    expect((await call(router.dinner.get, base, { context: guest })).headcount.food).toBe(0);
    await call(router.dinner.unclaim, { ...base, mealItemId: salsa?.id as string, name: 'jordan lee' }, { context: guest });
  });

  it('a member RSVPs for the household; members see guests and the allergies of those coming; guests never do', async () => {
    const member = ctxFor('member', false);
    const guest = ctxFor('guest', true);
    await call(
      router.dinner.rsvp,
      { ...base, answer: 'yes', counts: { adults: 2, kids3Up: 1, kidsUnder3: 1, guests: 1 } },
      { context: member },
    );
    await call(
      router.dinner.rsvp,
      { ...base, answer: 'yes', counts: { adults: 1, kids3Up: 0, kidsUnder3: 0, guests: 0 }, name: 'Jordan Lee' },
      { context: guest },
    );
    const d = await call(router.dinner.get, base, { context: member });
    expect(d.rsvp).toMatchObject({ answer: 'yes', adults: 2, kidsUnder3: 1 });
    // 2 adults + 1 kid + 1 guest, plus Jordan; the under-3 is shown, not counted
    expect(d.headcount).toMatchObject({ food: 5, kidsUnder3: 1, households: 1, noReply: 0 });
    expect(d.guestRsvps.map((g) => g.name)).toEqual(['Jordan Lee']);
    expect(d.allergies?.groups).toEqual([{ allergy: 'Dairy', names: ['Ann'] }]);
    // the same data through the guest view
    const g = await call(router.dinner.get, base, { context: guest });
    expect(g.allergies).toBeNull();
    expect(JSON.stringify(g)).not.toContain('Dairy');
    expect(g.headcount.food).toBe(5);
    await call(router.dinner.add, { ...base, label: 'Brownies' }, { context: member });
    const brownies = (await call(router.dinner.get, base, { context: member })).items.find((i) => i.label === 'Brownies');
    expect(brownies?.claimedBy?.mine).toBe(true);
  });

  it('a signed-link member works with no session, and the meeting comes from the item, never the input', async () => {
    const token = ctxFor('member', false, meetingId, 'token');
    const d = await call(router.dinner.get, { slug: 'x', itemId: otherMeetingId }, { context: token });
    expect(d.rsvp?.answer).toBe('yes'); // the meeting of the item (meetingId), whatever id the input names
    await call(
      router.dinner.rsvp,
      { ...base, answer: 'no', counts: { adults: 0, kids3Up: 0, kidsUnder3: 0, guests: 0 } },
      { context: token },
    );
    expect((await call(router.dinner.get, base, { context: token })).rsvp?.answer).toBe('no');
    // an item of another meeting cannot be claimed through this one
    const other = (
      await td.admin.insert(t.item).values({ communityId: seed.communityId, meetingId: otherMeetingId, label: 'Elsewhere' }).returning()
    )[0];
    await expect(call(router.dinner.claim, { ...base, mealItemId: other?.id as string }, { context: token })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('the coordinator removes a guest RSVP and the claims that guest made', async () => {
    const guest = ctxFor('guest', true);
    await call(
      router.dinner.rsvp,
      { ...base, answer: 'yes', counts: { adults: 1, kids3Up: 0, kidsUnder3: 0, guests: 0 }, name: 'Pat' },
      { context: guest },
    );
    const salsa = (await call(router.dinner.get, base, { context: guest })).items.find((i) => i.label === 'Salsa');
    await call(router.dinner.claim, { ...base, mealItemId: salsa?.id as string, name: 'Pat' }, { context: guest });
    const plain = fakeContext({ db: td.db, communityId: seed.communityId, moduleId: 'meals', permissions: ['meals.access'] });
    const row = (await td.admin.select().from(t.guestRsvp)).find((r) => r.name === 'Pat');
    await expect(call(router.guest.remove, { id: row?.id as string }, { context: plain })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const coordinator = fakeContext({
      db: td.db,
      communityId: seed.communityId,
      moduleId: 'meals',
      permissions: ['meals.access', 'meals.manage'],
    });
    await call(router.guest.remove, { id: row?.id as string }, { context: coordinator });
    expect((await td.admin.select().from(t.guestRsvp)).some((r) => r.name === 'Pat')).toBe(false);
    expect((await td.admin.select().from(t.item)).find((i) => i.id === salsa?.id)?.guestName).toBeNull();
  });
});

describe('Dinner on the house church page', () => {
  const td = testDatabase();
  let seed: Awaited<ReturnType<typeof td.seedCommunity>>;
  let id = '';
  beforeAll(async () => {
    seed = await td.seedCommunity();
    id = (
      (await td.admin.insert(meeting).values({ communityId: seed.communityId, startsAt: START, endsAt: END }).returning())[0] as {
        id: string;
      }
    ).id;
  });
  afterAll(async () => {
    await seed.cleanup();
    await td.end();
  });
  const sched = (over: object = {}) =>
    ({ id, kind: 'regular', status: 'scheduled', startsAt: START, endsAt: END, ...over }) as unknown as MeetingSummary;
  const mk = (now: string) =>
    fakeContext({ db: td.db, communityId: seed.communityId, moduleId: 'meals', now: new Date(now), settings: MealsSettings.parse({}) });

  it('goes up on Monday 9 AM before the meeting and stays until it ends; the title follows the theme', async () => {
    expect(await syncDinner(mk('2027-01-04T14:59:00Z'), sched())).toBeNull(); // Mon 8:59 AM Chicago
    const ctx = mk('2027-01-04T15:00:00Z');
    const item = await syncDinner(ctx, sched());
    expect(item).toMatchObject({
      key: `dinner:${id}`,
      kind: 'dinner',
      title: 'Dinner: Theme not chosen yet',
      section: 'week',
      meetingId: id,
    });
    expect(item?.ref).toEqual({ type: 'meals.meeting', id });
    // choosing a theme republishes the same item with the new title
    const [th] = await td.admin.insert(t.theme).values({ communityId: seed.communityId, name: 'Taco night' }).returning();
    await td.admin.insert(t.plan).values({ communityId: seed.communityId, meetingId: id, themeId: th?.id as string });
    expect(await syncDinner(ctx, sched())).toMatchObject({ id: item?.id, title: 'Dinner: Taco night' });
    // taken down when the meeting ends or is cancelled
    expect(await syncDinner(mk('2027-01-09T03:31:00Z'), sched())).toBeNull();
    expect(await syncDinner(ctx, sched({ status: 'cancelled' }))).toBeNull();
    expect(await ctx.page.list()).toEqual([]);
  });
});

describe('RSVP email sweep', () => {
  const td = testDatabase();
  let seed: Awaited<ReturnType<typeof td.seedCommunity>>;
  let id = '';
  beforeAll(async () => {
    seed = await td.seedCommunity([{ firstName: 'Ann', lastName: 'Member' }]);
    id = (
      (await td.admin.insert(meeting).values({ communityId: seed.communityId, startsAt: START, endsAt: END }).returning())[0] as {
        id: string;
      }
    ).id;
  });
  afterAll(async () => {
    await seed.cleanup();
    await td.end();
  });

  it('publishes Dinner first, then sends emails whose buttons open it with a signed link and the answer', async () => {
    const mod = (await import('../server/index.ts')).default;
    const ctx = fakeContext({
      db: td.db,
      communityId: seed.communityId,
      moduleId: 'meals',
      now: new Date('2027-01-04T15:30:00Z'),
      settings: MealsSettings.parse({}),
      people: seed.people as never,
    });
    const m = { id, kind: 'regular', status: 'scheduled', startsAt: START, endsAt: END } as unknown as MeetingSummary;
    ctx.meetings.list = (async () => [m]) as never;
    ctx.directory.listHouseholds = (async () => [
      {
        id: '0190aaaa-0000-7000-8000-000000000002',
        name: 'Member',
        address: null,
        members: [{ personId: seed.people[0]?.id, role: 'adult' }],
      },
    ]) as never;
    const job = mod.jobs?.[0];
    await job?.sweep(ctx, ctx.now());
    const [dinnerItem] = await ctx.page.list();
    expect(dinnerItem?.key).toBe(`dinner:${id}`);
    expect(ctx.sentEmails).toHaveLength(1);
    const props = ctx.sentEmails[0]?.props as { comingUrl: string; cantUrl: string; url: string };
    const u = new URL(props.comingUrl);
    expect(u.pathname).toBe(`/test-house-church/${dinnerItem?.id}`);
    expect(u.searchParams.get('answer')).toBe('yes');
    expect(new URL(props.cantUrl).searchParams.get('answer')).toBe('no');
    // the token is for this person and this Dinner item only
    expect(ctx.links.verify(u.searchParams.get('t') as string, { action: 'rsvp' })).toMatchObject({
      personId: seed.people[0]?.id,
      item: dinnerItem?.id,
    });
    expect(props.url).toBe(`http://localhost:5173/test-house-church/${dinnerItem?.id}`);
  });
});
