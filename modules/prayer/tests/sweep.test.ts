import { readFileSync } from 'node:fs';
import { call, fakeContext, provide, testDatabase } from '@hct/testing';
import { afterAll, describe, expect, it } from 'vitest';
import prayer from '../server/index.ts';
import { router } from '../server/router.ts';
import { listEntry, reminder, request } from '../server/schema.ts';
import { sendDueReminders } from '../server/sweep.ts';
import { eq } from '@hct/kernel-sdk/db';

/** DATABASE_URL from the environment, else from the repo's .env (vitest does not load it). */
function dbUrl() {
  const fromEnv = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (fromEnv) return fromEnv;
  try {
    const env = readFileSync(new URL('../../../.env', import.meta.url), 'utf8');
    return /^DATABASE_URL=(.+)$/m.exec(env)?.[1]?.trim();
  } catch {
    return undefined;
  }
}
const t = testDatabase(dbUrl());
afterAll(() => t.end());

async function setup() {
  const seed = await t.seedCommunity([
    { firstName: 'Owner', lastName: 'Me' },
    { firstName: 'Sarah', lastName: 'Cole' },
    { firstName: 'Mark', lastName: 'Ng' },
    { firstName: 'Ann', lastName: 'Lee' },
  ]);
  const [owner, sarah, mark, ann] = seed.people;
  const ctx = fakeContext({
    db: t.db,
    moduleId: 'prayer',
    communityId: seed.communityId,
    permissions: ['prayer.access'],
    user: { personId: owner!.id, communityId: seed.communityId },
    people: seed.people,
    capabilities: {
      'profile.summary': [
        { module: 'ministry-map', title: 'Ministry Map', sensitive: false, items: [{ label: 'Connected', text: 'via Dan' }] },
        { module: 'pipeline', title: 'Pipeline', sensitive: true, items: [{ label: 'Stage', text: 'secret' }] },
      ],
    },
    now: new Date('2026-12-04T14:00:00Z'),
  });
  return { seed, ctx, owner: owner!, sarah: sarah!, mark: mark!, ann: ann! };
}

describe('reminder sweep', () => {
  it('sends once, rotates, skips sensitive sections, and advances next_send_at', async () => {
    const { seed, ctx, owner, sarah, mark, ann } = await setup();
    try {
      await t.db
        .insert(listEntry)
        .values([sarah, mark, ann].map((p) => ({ communityId: seed.communityId, ownerId: owner.id, personId: p.id })));
      await t.db
        .insert(request)
        .values({ communityId: seed.communityId, personId: sarah.id, authorId: owner.id, body: 'Job interview', askedOn: '2026-11-13' });
      await t.db.insert(reminder).values({
        communityId: seed.communityId,
        ownerId: owner.id,
        weekdays: 0b1111111,
        sendTime: '07:30',
        perEmail: 2,
        paused: false,
        nextSendAt: new Date('2026-12-04T13:30:00Z'),
      });
      const now = new Date('2026-12-04T14:00:00Z');
      expect(await sendDueReminders(ctx, now)).toBe(1);
      expect(await sendDueReminders(ctx, now)).toBe(0); // idempotent
      expect(ctx.sentEmails).toHaveLength(1);
      const props = ctx.sentEmails[0]!.props as {
        subjectLine: string;
        people: { name: string; requests: unknown[]; sections: { title: string }[] }[];
        pauseUrl: string;
      };
      expect(props.people).toHaveLength(2);
      expect(props.people[0]!.name).toBe('Sarah Cole'); // newest open request wins the tie
      expect(props.people.flatMap((p) => p.sections.map((s) => s.title))).toEqual(['Ministry Map', 'Ministry Map']);
      expect(props.pauseUrl).toContain('/a/');
      const [row] = await t.db.select().from(reminder).where(eq(reminder.ownerId, owner.id));
      expect(row!.nextSendAt!.toISOString()).toBe('2026-12-05T13:30:00.000Z');
      // the next send takes the one not yet emailed
      await t.db
        .update(reminder)
        .set({ nextSendAt: new Date('2026-12-04T13:30:00Z') })
        .where(eq(reminder.ownerId, owner.id));
      await sendDueReminders(ctx, new Date('2026-12-05T14:00:00Z'));
      const second = ctx.sentEmails[1]!.props as { people: { name: string }[] };
      expect(second.people[0]!.name).toBe('Ann Lee');
    } finally {
      await seed.cleanup();
    }
  });

  it('sends nothing for paused users or empty lists', async () => {
    const { seed, ctx, owner } = await setup();
    try {
      await t.db.insert(reminder).values({
        communityId: seed.communityId,
        ownerId: owner.id,
        weekdays: 0b1111111,
        sendTime: '07:30',
        perEmail: 3,
        paused: false,
        nextSendAt: new Date('2026-12-04T13:30:00Z'),
      });
      expect(await sendDueReminders(ctx, new Date('2026-12-04T14:00:00Z'))).toBe(0);
      await t.db.update(reminder).set({ paused: true, nextSendAt: new Date('2026-12-04T13:30:00Z') });
      expect(await sendDueReminders(ctx, new Date('2026-12-04T14:00:00Z'))).toBe(0);
    } finally {
      await seed.cleanup();
    }
  });
});

describe('sweep edge cases', () => {
  const seedDue = async (seed: Awaited<ReturnType<typeof setup>>['seed'], owner: { id: string }, other: { id: string }) => {
    await t.db.insert(listEntry).values({ communityId: seed.communityId, ownerId: owner.id, personId: other.id });
    await t.db.insert(reminder).values({
      communityId: seed.communityId,
      ownerId: owner.id,
      weekdays: 0b1111111,
      sendTime: '07:30',
      perEmail: 3,
      paused: false,
      nextSendAt: new Date('2026-12-04T13:30:00Z'),
    });
  };
  it('retries a failed send and does not mark the list emailed', async () => {
    const { seed, ctx, owner, sarah } = await setup();
    try {
      await seedDue(seed, owner, sarah);
      ctx.notify.send = async () => [{ to: 'x', status: 'failed' as const }];
      expect(await sendDueReminders(ctx, new Date('2026-12-04T14:00:00Z'))).toBe(0);
      const [row] = await t.db.select().from(reminder).where(eq(reminder.ownerId, owner.id));
      expect(row!.nextSendAt!.toISOString()).toBe('2026-12-04T13:30:00.000Z');
      const [e] = await t.db.select().from(listEntry).where(eq(listEntry.ownerId, owner.id));
      expect(e!.lastEmailedAt).toBeNull();
    } finally {
      await seed.cleanup();
    }
  });
  it('clears the schedule for an owner who lost prayer.access', async () => {
    const { seed, ctx, owner, sarah } = await setup();
    try {
      await seedDue(seed, owner, sarah);
      ctx.personCan = async () => false;
      expect(await sendDueReminders(ctx, new Date('2026-12-04T14:00:00Z'))).toBe(0);
      const [row] = await t.db.select().from(reminder).where(eq(reminder.ownerId, owner.id));
      expect(row!.nextSendAt).toBeNull();
    } finally {
      await seed.cleanup();
    }
  });
});

describe('router and providers', () => {
  it('creates one request per person, resolves, and provides summary and refs', async () => {
    const { seed, ctx, sarah, mark } = await setup();
    try {
      const { ids } = await call(router.createRequests, { personIds: [sarah.id, mark.id], body: 'Healing' }, { context: ctx });
      expect(ids).toHaveLength(2);
      const sum = (await provide(
        prayer,
        'profile.summary',
        { personId: sarah.id, viewerId: ctx.user!.personId, context: 'profile' },
        ctx,
      )) as { items: { text: string }[]; sensitive: boolean }[];
      expect(sum[0]!.sensitive).toBe(false);
      expect(sum[0]!.items[0]!.text).toBe('1');
      expect(await provide(prayer, 'profile.summary', { personId: sarah.id, viewerId: 'x', context: 'prayer' }, ctx)).toEqual([]);
      const out = (await provide(
        prayer,
        'refs.resolve',
        {
          refs: [
            { type: 'prayer.request', id: ids[0]! },
            { type: 'other.thing', id: 'z' },
          ],
        },
        ctx,
      )) as { label: string; href: string }[];
      expect(out).toHaveLength(1);
      expect(out[0]!.label).toBe('Healing');
      await call(router.resolveRequest, { id: ids[0]!, outcome: 'answered', answerNote: 'Thank God' }, { context: ctx });
      const p = await call(router.person, { personId: sarah.id }, { context: ctx });
      expect(p.requests[0]!.status).toBe('answered');
    } finally {
      await seed.cleanup();
    }
  });

  it('only the author or an admin can delete a request', async () => {
    const { seed, ctx, sarah } = await setup();
    try {
      const { ids } = await call(router.createRequests, { personIds: [sarah.id], body: 'x' }, { context: ctx });
      const other = fakeContext({
        db: t.db,
        moduleId: 'prayer',
        communityId: seed.communityId,
        permissions: ['prayer.access'],
        people: seed.people,
      });
      await expect(call(router.deleteRequest, { id: ids[0]! }, { context: other })).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await call(router.deleteRequest, { id: ids[0]! }, { context: ctx });
    } finally {
      await seed.cleanup();
    }
  });

  it('denies users without prayer.access', async () => {
    const ctx = fakeContext({ moduleId: 'prayer' });
    await expect(call(router.overview, undefined, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
