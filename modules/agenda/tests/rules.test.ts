import { call, fakeContext, testDatabase } from '@hct/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { carryForward } from '../server/meetings.ts';
import { reminders } from '../server/jobs.ts';
import { router } from '../server/router.ts';
import { emailLog, invite, item, itemPerson, meeting, note, pick, topic } from '../server/schema.ts';
import { and, eq } from '@hct/kernel-sdk/db';

const t = testDatabase();
let seed: Awaited<ReturnType<typeof t.seedCommunity>>;
const day = (n: number) => new Date(Date.parse('2026-12-04T12:00:00Z') + n * 86400000);
const ymd = (n: number) => day(n).toISOString().slice(0, 10);

function ctxFor(personIdx: number, perms: string[]) {
  const people = seed.people.map((p) => ({ id: p.id, firstName: p.firstName, lastName: p.lastName, email: p.email, archivedAt: null }));
  return fakeContext({
    moduleId: 'agenda',
    db: t.db,
    communityId: seed.communityId,
    permissions: perms,
    user: { personId: seed.people[personIdx]!.id, communityId: seed.communityId },
    people: people as never,
  });
}
const lead = () => ctxFor(0, ['agenda.access', 'agenda.lead']);
const manage = () => ctxFor(0, ['agenda.access', 'agenda.lead', 'agenda.manage']);

async function mkMeeting(over: Partial<typeof meeting.$inferInsert> = {}) {
  const [m] = await t.admin
    .insert(meeting)
    .values({ communityId: seed.communityId, title: 'M', startsAt: day(10), picksDueOn: ymd(1), finalizeDueOn: ymd(3), ...over })
    .returning();
  return m!;
}
async function mkTopic(meetingId: string, over: Partial<typeof topic.$inferInsert> = {}) {
  const [x] = await t.admin
    .insert(topic)
    .values({ communityId: seed.communityId, meetingId, authorId: seed.people[0]!.id, title: 'T', ...over })
    .returning();
  return x!;
}

beforeAll(async () => {
  seed = await t.seedCommunity([
    { firstName: 'Lead', lastName: 'A' },
    { firstName: 'Guest', lastName: 'B' },
    { firstName: 'Recv', lastName: 'C' },
  ]);
});
afterAll(async () => {
  await seed.cleanup();
  await t.end();
});

describe('agenda rules', () => {
  it('1: refuses to merge a leaders-only topic with an open one', async () => {
    const m = await mkMeeting();
    const a = await mkTopic(m.id, { leadersOnly: true });
    const b = await mkTopic(m.id);
    await expect(call(router.topic.merge, { fromId: a.id, intoId: b.id }, { context: manage() })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });

  it('2: outbox item takes leaders-only from its topic and checks the topic belongs to the meeting', async () => {
    const m = await mkMeeting();
    const other = await mkMeeting();
    const tp = await mkTopic(m.id, { leadersOnly: true });
    const { id } = await call(
      router.item.create,
      { kind: 'action', title: 'x', topicId: tp.id, meetingId: m.id, leadersOnly: false },
      { context: lead() },
    );
    const [row] = await t.admin.select().from(item).where(eq(item.id, id));
    expect(row?.leadersOnly).toBe(true);
    await expect(
      call(router.item.create, { kind: 'action', title: 'y', topicId: tp.id, meetingId: other.id }, { context: lead() }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('3: guests get only topic-step notes on topics they can see', async () => {
    const m = await mkMeeting({ status: 'closed' });
    await t.admin.insert(invite).values({ communityId: seed.communityId, meetingId: m.id, personId: seed.people[1]!.id });
    const open = await mkTopic(m.id);
    const secret = await mkTopic(m.id, { leadersOnly: true });
    const mk = (step: 'outbox_review' | 'topic', topicId: string | null, body: string) =>
      t.admin.insert(note).values({ communityId: seed.communityId, meetingId: m.id, step, topicId, body, authorId: seed.people[0]!.id });
    await mk('outbox_review', null, 'review');
    await mk('topic', null, 'loose');
    await mk('topic', open.id, 'visible');
    await mk('topic', secret.id, 'secret');
    const guest = ctxFor(1, ['agenda.access']);
    const got = await call(router.run.notes, { meetingId: m.id }, { context: guest });
    expect(got.map((n) => n.body)).toEqual(['visible']);
    const all = await call(router.run.notes, { meetingId: m.id }, { context: lead() });
    expect(all).toHaveLength(4);
  });

  it('4: receivers cannot act on an item and it is not in their outbox', async () => {
    const [it] = await t.admin
      .insert(item)
      .values({ communityId: seed.communityId, kind: 'communication', title: 'tell', dueOn: ymd(3) })
      .returning();
    await t.admin.insert(itemPerson).values([
      { communityId: seed.communityId, itemId: it!.id, personId: seed.people[1]!.id, role: 'owner' },
      { communityId: seed.communityId, itemId: it!.id, personId: seed.people[2]!.id, role: 'receiver' },
    ]);
    const recv = ctxFor(2, ['agenda.access']);
    await expect(call(router.item.postUpdate, { id: it!.id, body: 'hi' }, { context: recv })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await call(router.item.list, { scope: 'mine' }, { context: recv })).some((i) => i.id === it!.id)).toBe(false);
    const owner = ctxFor(1, ['agenda.access']);
    await call(router.item.postUpdate, { id: it!.id, body: 'hi' }, { context: owner });
    expect((await call(router.item.list, { scope: 'mine' }, { context: owner })).some((i) => i.id === it!.id)).toBe(true);
  });

  it('5: a next-discussion topic carries forward only once', async () => {
    const old = await mkMeeting({ startsAt: day(-30), status: 'closed' });
    await mkTopic(old.id, { status: 'next', title: 'carry me' });
    const a = await mkMeeting({ startsAt: day(20) });
    const b = await mkMeeting({ startsAt: day(40) });
    const ctx = lead();
    await ctx.tx((tx) => carryForward(ctx, tx, a));
    await ctx.tx((tx) => carryForward(ctx, tx, a));
    await ctx.tx((tx) => carryForward(ctx, tx, b));
    const copies = await t.admin
      .select()
      .from(topic)
      .where(and(eq(topic.title, 'carry me'), eq(topic.communityId, seed.communityId)));
    expect(copies.filter((c) => c.carriedFromId)).toHaveLength(1);
  });

  it('6: pick-three uses fixed keys and skips the second nudge right after the first', async () => {
    const m = await mkMeeting({ startsAt: day(10), picksDueOn: ymd(1), finalizeDueOn: ymd(3) });
    for (const p of seed.people) await t.admin.insert(invite).values({ communityId: seed.communityId, meetingId: m.id, personId: p.id });
    await t.admin
      .insert(pick)
      .values({ communityId: seed.communityId, meetingId: m.id, personId: seed.people[0]!.id, topicId: (await mkTopic(m.id)).id, rank: 1 });
    const ctx = lead();
    const before = ctx.sentEmails.length;
    await reminders.sweep(ctx, ctx.now());
    await reminders.sweep(ctx, ctx.now());
    const mine = ctx.sentEmails
      .slice(before)
      .filter((e) => e.template === 'agenda.pick_three' && (e.props as { meetingId: string }).meetingId === m.id);
    expect(mine).toHaveLength(3);
    const keys = await t.admin
      .select()
      .from(emailLog)
      .where(and(eq(emailLog.subjectId, m.id), eq(emailLog.template, 'agenda.pick_three')));
    expect(new Set(keys.map((k) => k.day))).toEqual(new Set(['first']));
  });

  it('9: finalize.save only takes open topics of that meeting', async () => {
    const m = await mkMeeting();
    const other = await mkMeeting();
    const hl = await mkTopic(m.id, { kind: 'highlight' });
    const foreign = await mkTopic(other.id);
    const good = await mkTopic(m.id);
    const ctx = manage();
    await expect(
      call(router.topic.finalize.save, { meetingId: m.id, agenda: [{ id: hl.id, minutes: 5 }], noteTakerId: null }, { context: ctx }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(
      call(router.topic.finalize.save, { meetingId: m.id, agenda: [{ id: foreign.id, minutes: 5 }], noteTakerId: null }, { context: ctx }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await call(router.topic.finalize.save, { meetingId: m.id, agenda: [{ id: good.id, minutes: 5 }], noteTakerId: null }, { context: ctx });
  });
});
