import { readFileSync } from 'node:fs';
import { meeting } from '@hct/kernel-sdk/db';
import { call, fakeContext, testDatabase } from '@hct/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { ensureTypes } from '../server/data.ts';
import { syncSchedulePage, youLine } from '../server/page.ts';
import { router } from '../server/router.ts';
import { assignment } from '../server/schema.ts';

function dbUrl() {
  const fromEnv = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (fromEnv) return fromEnv;
  try {
    return /^DATABASE_URL=(.+)$/m.exec(readFileSync(new URL('../../../.env', import.meta.url), 'utf8'))?.[1]?.trim();
  } catch {
    return undefined;
  }
}
const t = testDatabase(dbUrl());
afterAll(() => t.end());

type Viewer = { personId: string | null; via: 'session' | 'anon'; member: boolean };
const input = { slug: 'x', itemId: 'y' };

async function setup() {
  const seed = await t.seedCommunity([
    { firstName: 'Ann', lastName: 'Lee' },
    { firstName: 'Bo', lastName: 'Ng' },
  ]);
  const [ann, bo] = seed.people;
  const start = new Date('2026-12-11T23:30:00Z');
  const [m1, m2] = await t.db
    .insert(meeting)
    .values([
      { communityId: seed.communityId, startsAt: start, endsAt: new Date(start.getTime() + 2 * 3600_000), title: 'Advent' },
      {
        communityId: seed.communityId,
        startsAt: new Date(start.getTime() + 7 * 86_400_000),
        endsAt: new Date(start.getTime() + 7 * 86_400_000 + 7_200_000),
      },
    ])
    .returning();
  const ctxFor = (viewer: Viewer, membersOnly = true) => {
    const ctx = fakeContext({
      db: t.db,
      moduleId: 'scheduling',
      communityId: seed.communityId,
      people: seed.people,
      permissions: ['scheduling.access'],
      user: { personId: viewer.personId ?? ann!.id, communityId: seed.communityId },
      now: new Date('2026-12-05T12:00:00Z'),
      page: { viewer, item: { kind: 'schedule' }, membersOnly },
    });
    const all = [m1, m2].map((m) => ({ ...m!, communityId: seed.communityId }));
    ctx.meetings.list = (async () => all) as never;
    ctx.meetings.get = (async (id: string) => all.find((m) => m.id === id) ?? null) as never;
    return ctx;
  };
  const base = ctxFor({ personId: ann!.id, via: 'session', member: true });
  const types = await ensureTypes(base);
  const teaching = types.find((x) => x.key === 'teaching')!;
  const [row] = await t.db
    .insert(assignment)
    .values([
      { communityId: seed.communityId, meetingId: m1!.id, scheduleTypeId: teaching.id, slot: 1, personId: ann!.id, state: 'published' },
      { communityId: seed.communityId, meetingId: m2!.id, scheduleTypeId: teaching.id, slot: 1, personId: bo!.id, state: 'published' },
    ])
    .returning();
  return { seed, ann: ann!, bo: bo!, ctxFor, mine: row!, m1: m1! };
}

describe('schedule on the house church page', () => {
  it('publishes while a schedule is published, and not otherwise', async () => {
    const { seed, ctxFor, ann } = await setup();
    try {
      const ctx = ctxFor({ personId: ann.id, via: 'session', member: true });
      await syncSchedulePage(ctx);
      await syncSchedulePage(ctx);
      expect(await ctx.page.list()).toMatchObject([
        { key: 'schedule', kind: 'schedule', title: 'Schedule & Childcare', section: 'always' },
      ]);
      await t.db.delete(assignment);
      await syncSchedulePage(ctx);
      expect(await ctx.page.list()).toEqual([]);
    } finally {
      await seed.cleanup();
    }
  });

  it('shows who does what, marks the viewer as You, and builds "You: Teaching on Dec 11"', async () => {
    const { seed, ctxFor, ann, bo } = await setup();
    try {
      const res = await call(router.page.get, input, { context: ctxFor({ personId: ann.id, via: 'session', member: true }) });
      expect(res.meetings).toHaveLength(2);
      const teach = (i: number) => res.meetings[i]!.rows.find((r) => r.key === 'teaching')!.slots;
      expect(teach(0)).toMatchObject([{ name: 'Ann Lee', you: true }]);
      expect(teach(0)[0]!.assignmentId).toBeTruthy();
      expect(teach(1)).toMatchObject([{ name: 'Bo Ng', you: false, assignmentId: null }]);
      expect(res.canRelease).toBe(true);
      expect(youLine(res.meetings)).toBe('You: Teaching on Dec 11');
      expect((await call(router.page.status, input, { context: ctxFor({ personId: bo.id, via: 'session', member: true }) })).line).toBe(
        'You: Teaching on Dec 18',
      );
    } finally {
      await seed.cleanup();
    }
  });

  it('lets a member say "Can\'t make it" (frees the slot) and nobody else', async () => {
    const { seed, ctxFor, ann, mine } = await setup();
    try {
      const visitor: Viewer = { personId: null, via: 'anon', member: false };
      await expect(call(router.page.get, input, { context: ctxFor(visitor) })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
      const open = ctxFor(visitor, false);
      const seen = await call(router.page.get, input, { context: open });
      expect(seen.canRelease).toBe(false);
      expect(JSON.stringify(seen.meetings)).not.toContain('"you":true');
      await expect(call(router.page.cantMakeIt, { ...input, assignmentId: mine.id }, { context: open })).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
      const ctx = ctxFor({ personId: ann.id, via: 'session', member: true });
      await call(router.page.cantMakeIt, { ...input, assignmentId: mine.id }, { context: ctx });
      const left = await t.db.select().from(assignment);
      expect(left.filter((r) => r.id === mine.id)).toEqual([]);
    } finally {
      await seed.cleanup();
    }
  });
});
