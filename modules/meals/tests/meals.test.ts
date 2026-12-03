import { meeting } from '@hct/kernel-sdk/db';
import { call, fakeContext, testDatabase } from '@hct/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { parseCsv } from '../scripts/import-sheet.ts';
import { ageOn } from '../shared/index.ts';
import { sendTime, shouldSend } from '../server/lib.ts';
import { canRemoveItem, router } from '../server/router.ts';
import * as t from '../server/schema.ts';

describe('meals', () => {
  it('RSVP email goes out on the Monday before a Friday meeting at 9 AM local', () => {
    const friday = new Date('2026-12-05T00:30:00Z'); // Fri Dec 4, 6:30 PM Chicago
    const at = sendTime(friday, 1, 9, 'America/Chicago');
    expect(at.toISOString()).toBe('2026-11-30T15:00:00.000Z');
    expect(sendTime(friday, 4, 9, 'America/Chicago').toISOString()).toBe('2026-12-03T15:00:00.000Z');
  });
  it('parses quoted CSV', () => {
    expect(parseCsv('a,b\n"x, y",z\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'z'],
    ]);
  });
  it('only the meal coordinator manages themes', async () => {
    const ctx = fakeContext({ permissions: ['meals.access'], moduleId: 'meals' });
    await expect(call(router.theme.list, undefined, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call(router.settings.save, {} as never, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('reminder only after an earlier RSVP email, and only when its time is later', () => {
    const base = {
      now: new Date('2026-12-04T20:00:00Z'),
      rsvpAt: new Date('2026-11-30T15:00:00Z'),
      remindAt: new Date('2026-12-03T15:00:00Z'),
      personId: 'p',
      answered: false,
    };
    expect(shouldSend({ ...base, kind: 'reminder', logged: [] })).toBe(false);
    expect(shouldSend({ ...base, kind: 'reminder', logged: [{ kind: 'rsvp', personId: 'p' }] })).toBe(true);
    expect(shouldSend({ ...base, kind: 'reminder', logged: [{ kind: 'rsvp', personId: 'p' }], answered: true })).toBe(false);
    expect(
      shouldSend({ ...base, remindAt: new Date('2026-11-29T15:00:00Z'), kind: 'reminder', logged: [{ kind: 'rsvp', personId: 'p' }] }),
    ).toBe(false);
    expect(shouldSend({ ...base, kind: 'rsvp', logged: [] })).toBe(true);
    expect(shouldSend({ ...base, kind: 'rsvp', logged: [{ kind: 'rsvp', personId: 'p' }] })).toBe(false);
  });

  it('ages are computed on the local meeting date', () => {
    const friday = new Date('2026-12-05T00:30:00Z'); // Fri Dec 4 in Chicago, Sat Dec 5 in UTC
    expect(ageOn('2023-12-05', friday, 'America/Chicago')).toBe(2);
    expect(ageOn('2023-12-05', friday, 'UTC')).toBe(3);
  });

  it('rejects a yes with no people, and dietary writes for people who do not exist', async () => {
    const ctx = fakeContext({ permissions: ['meals.access'], moduleId: 'meals' });
    ctx.directory.householdOfPerson = async () => ({
      id: 'h',
      name: 'H',
      address: null,
      members: [{ personId: ctx.user?.personId ?? '', role: 'adult' as const }],
    });
    await expect(
      call(router.rsvp.set, { meetingId: 'm', answer: 'yes', adults: 0, kids3Up: 0, kidsUnder3: 0, guests: 0 }, { context: ctx }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(
      call(router.dietary.set, { personId: ctx.user?.personId ?? '', allergies: [], note: '' }, { context: ctx }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('only the host, the coordinator or the adder removes an item', () => {
    const it = { addedBy: 'a', standing: false };
    expect(canRemoveItem(it, 'a', false, false)).toBe(true);
    expect(canRemoveItem(it, 'b', false, false)).toBe(false);
    expect(canRemoveItem(it, 'b', true, false)).toBe(true);
    expect(canRemoveItem(it, 'b', false, true)).toBe(true);
    expect(canRemoveItem({ addedBy: 'a', standing: true }, 'a', true, true)).toBe(false);
  });

  it('a second claim conflicts; dietary is keyed by (community, person)', async () => {
    const td = testDatabase();
    const seed = await td.seedCommunity([
      { firstName: 'A', lastName: 'A' },
      { firstName: 'B', lastName: 'B' },
    ]);
    try {
      const [m] = await td.admin
        .insert(meeting)
        .values({ communityId: seed.communityId, startsAt: new Date('2027-01-01T00:30:00Z'), endsAt: new Date('2027-01-01T03:30:00Z') })
        .returning();
      const [it] = await td.admin
        .insert(t.item)
        .values({ communityId: seed.communityId, meetingId: m?.id as string, label: 'Pasta' })
        .returning();
      const mk = (i: number) =>
        fakeContext({
          db: td.db,
          communityId: seed.communityId,
          permissions: ['meals.access'],
          moduleId: 'meals',
          user: { personId: seed.people[i]?.id as string },
        });
      await call(router.item.claim, { itemId: it?.id as string }, { context: mk(0) });
      await expect(call(router.item.claim, { itemId: it?.id as string }, { context: mk(1) })).rejects.toMatchObject({ code: 'CONFLICT' });
      const pk = await td.admin.execute(
        sql`select count(*)::int as n from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indrelid = 'meals.dietary'::regclass and i.indisprimary`,
      );
      expect((pk.rows[0] as { n: number }).n).toBe(2);
    } finally {
      await seed.cleanup();
      await td.end();
    }
  });
});
