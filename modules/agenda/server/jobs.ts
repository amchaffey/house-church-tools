import { type ModuleContext, defineJob } from '@hct/kernel-sdk';
import { and, desc, eq, gt, inArray } from '@hct/kernel-sdk/db';
import type { AgendaSettings } from '../shared/index.ts';
import { addDays, dayOf, daysBetween, hourOf, inviteesOf, peopleWith } from './access.ts';
import { viewItems } from './items.ts';
import { fmtDay, meetingBase, sendOnce } from './mail.ts';
import { myOpenItems } from './queries.ts';
import { emailLog, item, itemPerson, meeting, pick } from './schema.ts';
import { itemPeopleIds } from './items.ts';

/** One sweep for every reminder: pick-three nudges, finalize prompt, outbox digests. Each send is logged by (template, person, subject, date). */
export const reminders = defineJob({
  key: 'reminders',
  sweep: async (ctx, now) => {
    const { timezone: tz } = await ctx.community();
    const today = dayOf(now, tz);
    const late = hourOf(now, tz) >= 9;
    const live = await ctx.tx((tx) =>
      tx
        .select()
        .from(meeting)
        .where(inArray(meeting.status, ['scheduled', 'published'])),
    );
    for (const m of live) if (m.status === 'scheduled') await meetingReminders(ctx, m, today, late, tz);
    if (late) await outboxDigests(ctx, now, today, tz, live);
  },
});

async function meetingReminders(ctx: ModuleContext, m: typeof meeting.$inferSelect, today: string, late: boolean, tz: string) {
  const base = meetingBase(m, tz);
  const first = addDays(dayOf(m.startsAt, tz), -14);
  const second = addDays(m.picksDueOn, -2);
  const people = await ctx.tx((tx) => inviteesOf(ctx, tx, m.id));
  const picked = new Set(
    (await ctx.tx((tx) => tx.select({ p: pick.personId }).from(pick).where(eq(pick.meetingId, m.id)))).map((r) => r.p),
  );
  if (today <= m.picksDueOn) {
    if (today >= first)
      for (const p of people)
        await sendOnce(ctx, {
          template: 'agenda.pick_three',
          recipientId: p,
          subjectId: m.id,
          day: 'first',
          props: { ...base, picksDue: fmtDay(m.picksDueOn), second: false },
        });
    if (today >= second && today > first) {
      const recent = new Date(ctx.now().getTime() - 2 * 86400_000);
      const firstSent = new Set(
        (
          await ctx.tx((tx) =>
            tx
              .select({ p: emailLog.recipientId })
              .from(emailLog)
              .where(
                and(
                  eq(emailLog.template, 'agenda.pick_three'),
                  eq(emailLog.subjectId, m.id),
                  eq(emailLog.day, 'first'),
                  gt(emailLog.createdAt, recent),
                ),
              ),
          )
        ).map((r) => r.p),
      );
      for (const p of people.filter((x) => !picked.has(x) && !firstSent.has(x)))
        await sendOnce(ctx, {
          template: 'agenda.pick_three',
          recipientId: p,
          subjectId: m.id,
          day: 'second',
          props: { ...base, picksDue: fmtDay(m.picksDueOn), second: true },
        });
    }
  }
  if (today >= m.picksDueOn && late) {
    const shepherds = await peopleWith(ctx, ['agenda.manage']);
    for (const p of shepherds)
      await sendOnce(ctx, {
        template: 'agenda.finalize',
        recipientId: p,
        subjectId: m.id,
        day: m.picksDueOn,
        props: { ...base, picked: picked.size, invited: people.length },
      });
  }
}

async function outboxDigests(ctx: ModuleContext, now: Date, today: string, tz: string, live: (typeof meeting.$inferSelect)[]) {
  const s = await ctx.settings.get<AgendaSettings>();
  const next = [...live].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0];
  const nextSoon = next && daysBetween(today, dayOf(next.startsAt, tz)) >= 0 && daysBetween(today, dayOf(next.startsAt, tz)) <= 5;
  const openIds = (await ctx.tx((tx) => tx.select({ id: item.id }).from(item).where(eq(item.status, 'open')))).map((r) => r.id);
  if (!openIds.length) return;
  const named = await ctx.tx((tx) =>
    tx
      .select()
      .from(itemPerson)
      .where(and(inArray(itemPerson.itemId, openIds), inArray(itemPerson.role, ['owner', 'communicator']))),
  );
  const candidates = new Set<string>(named.flatMap((n) => (n.personId ? [n.personId] : [])));
  for (const id of openIds) for (const p of await ctx.tx((tx) => itemPeopleIds(ctx, tx, id))) candidates.add(p);
  const since = new Date(now.getTime() - s.digestLimitDays * 86400_000);
  for (const personId of candidates) {
    const recent = await ctx.tx((tx) =>
      tx
        .select({ id: emailLog.id })
        .from(emailLog)
        .where(and(eq(emailLog.template, 'agenda.outbox'), eq(emailLog.recipientId, personId), gt(emailLog.createdAt, since)))
        .orderBy(desc(emailLog.createdAt))
        .limit(1),
    );
    if (recent.length) continue;
    const viewer = { personId, lead: false, manage: false };
    const views = await ctx.tx(async (tx) => viewItems(ctx, tx, viewer, await myOpenItems(ctx, tx, viewer)));
    if (!views.length) continue;
    const date = (i: { dueOn: string | null; revisitOn: string | null }) => i.dueOn ?? i.revisitOn;
    const trigger = nextSoon || views.some((i) => date(i) && (date(i) as string) <= addDays(today, 3));
    if (!trigger) continue;
    const mineItems = views.filter((i) => i.people.some((p) => p.kind === 'person' && p.id === personId && p.role !== 'receiver'));
    const shown = (mineItems.length ? mineItems : views).sort((a, b) => (date(a) ?? '9999').localeCompare(date(b) ?? '9999'));
    const props = {
      count: shown.length,
      nextMeeting: next ? fmtDay(dayOf(next.startsAt, tz)) : null,
      othersCount: views.length - shown.length,
      items: shown.map((i) => ({
        id: i.id,
        kind: i.kind === 'action' ? 'Action' : i.kind === 'communication' ? 'Communication' : 'Deferred',
        title: i.title,
        people: i.people.map((p) => p.name).join(', '),
        due: date(i) ? fmtDay(date(i) as string) : null,
        overdue: !!date(i) && (date(i) as string) < today,
        latest: i.latestUpdate?.body ? `“${i.latestUpdate.body}” ${i.latestUpdate.authorName}` : null,
        doneUrl: ctx.links.create({ action: 'done', personId, item: i.id }).url,
        updateUrl: ctx.links.create({ action: 'update', personId, item: i.id }).url,
      })),
    };
    await sendOnce(ctx, { template: 'agenda.outbox', recipientId: personId, subjectId: 'digest', day: today, props });
  }
}
