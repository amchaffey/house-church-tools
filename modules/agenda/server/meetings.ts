import { type Db, type ModuleContext, ORPCError, api } from '@hct/kernel-sdk';
import { and, asc, desc, eq, gt, inArray, isNull, lt, ne } from '@hct/kernel-sdk/db';
import { z } from 'zod';
import { AgendaSettings, ScheduleInput } from '../shared/index.ts';
import {
  type Meeting,
  type Viewer,
  addDays,
  dayOf,
  daysBetween,
  inviteesOf,
  isInvited,
  listGroups,
  loadMeeting,
  nameMap,
  viewerOf,
} from './access.ts';
import { dueSoonCount } from './queries.ts';
import { fmtDay, meetingBase, sendOnce } from './mail.ts';
import { cantMake, invite, item, meeting, pick, topic } from './schema.ts';

export type Phase = 'inbox' | 'picking' | 'finalizing' | 'published' | 'in_progress' | 'closed' | 'cancelled';

export function phaseOf(m: Meeting, today: string): Phase {
  if (m.status === 'scheduled') {
    if (today > m.picksDueOn) return 'finalizing';
    return daysBetween(today, dayOf(m.startsAt, 'UTC')) <= 14 ? 'picking' : 'inbox';
  }
  if (m.status === 'published') return 'published';
  return m.status;
}

/** Copy "next discussion points" of earlier meetings into this meeting's inbox (once each). */
export async function carryForward(ctx: ModuleContext, tx: Db, target: Meeting) {
  const earlier = await tx
    .select({ id: meeting.id })
    .from(meeting)
    .where(and(lt(meeting.startsAt, target.startsAt), ne(meeting.id, target.id)));
  if (!earlier.length) return;
  const fresh = await tx
    .select()
    .from(topic)
    .where(
      and(
        inArray(
          topic.meetingId,
          earlier.map((e) => e.id),
        ),
        eq(topic.status, 'next'),
        isNull(topic.carriedToId),
      ),
    );
  for (const o of fresh) {
    const [copy] = await tx
      .insert(topic)
      .values({
        communityId: ctx.communityId,
        meetingId: target.id,
        authorId: o.authorId,
        kind: o.kind,
        title: o.title,
        body: o.body,
        leadersOnly: o.leadersOnly,
        status: 'inbox' as const,
        carriedFromId: o.id,
      })
      .returning({ id: topic.id });
    await tx.update(topic).set({ carriedToId: copy!.id }).where(eq(topic.id, o.id));
  }
}

/** The soonest live meeting after `m`, if any. */
export async function nextLiveMeeting(tx: Db, m: Meeting) {
  const [n] = await tx
    .select()
    .from(meeting)
    .where(and(gt(meeting.startsAt, m.startsAt), inArray(meeting.status, ['scheduled', 'published'])))
    .orderBy(asc(meeting.startsAt))
    .limit(1);
  return n ?? null;
}

async function card(ctx: ModuleContext, tx: Db, v: Viewer, m: Meeting, today: string) {
  const invitees = await inviteesOf(ctx, tx, m.id);
  const allTopics = await tx
    .select({ kind: topic.kind, leadersOnly: topic.leadersOnly, status: topic.status })
    .from(topic)
    .where(eq(topic.meetingId, m.id));
  const shown = allTopics.filter((t) => (v.lead || !t.leadersOnly) && t.status !== 'merged' && t.status !== 'withdrawn');
  const picks = await tx.select({ personId: pick.personId }).from(pick).where(eq(pick.meetingId, m.id));
  const items = await tx
    .select({ id: item.id })
    .from(item)
    .where(and(eq(item.meetingId, m.id), v.lead ? undefined : eq(item.leadersOnly, false)));
  const invs = await tx.select().from(invite).where(eq(invite.meetingId, m.id));
  const groupNames = new Map((await listGroups(ctx)).map((g) => [g.id, g.name]));
  const names = await nameMap(ctx, [m.noteTakerId, ...invs.map((i) => i.personId)]);
  return {
    id: m.id,
    title: m.title,
    startsAt: m.startsAt,
    place: m.place,
    status: m.status,
    phase: phaseOf(m, today),
    picksDueOn: m.picksDueOn,
    finalizeDueOn: m.finalizeDueOn,
    invitedCount: invitees.length,
    inviteeLabels: invs.map((i) => (i.groupId ? (groupNames.get(i.groupId) ?? 'Group') : (names.get(i.personId as string) ?? 'Someone'))),
    topicCount: shown.filter((t) => t.kind === 'topic').length,
    highlightCount: shown.filter((t) => t.kind === 'highlight').length,
    pickedCount: new Set(picks.map((p) => p.personId)).size,
    iPicked: picks.some((p) => p.personId === v.personId),
    noteTakerId: m.noteTakerId,
    noteTakerName: m.noteTakerId ? (names.get(m.noteTakerId) ?? null) : null,
    outboxCount: items.length,
    houseChurchMeetingRef: m.houseChurchMeetingRef,
    previousId: m.previousId,
  };
}
export type MeetingCard = Awaited<ReturnType<typeof card>>;

async function visibleMeetings(ctx: ModuleContext, tx: Db, v: Viewer): Promise<Meeting[]> {
  const all = await tx.select().from(meeting).orderBy(asc(meeting.startsAt));
  if (v.lead) return all;
  const out: Meeting[] = [];
  for (const m of all) if (await isInvited(ctx, tx, m.id, v.personId)) out.push(m);
  return out;
}

export async function sendInboxOpen(ctx: ModuleContext, m: Meeting, tz: string) {
  const people = await ctx.tx((tx) => inviteesOf(ctx, tx, m.id));
  const day = dayOf(ctx.now(), tz);
  for (const personId of people)
    await sendOnce(ctx, {
      template: 'agenda.inbox_open',
      recipientId: personId,
      subjectId: m.id,
      day,
      props: { ...meetingBase(m, tz), picksDue: fmtDay(m.picksDueOn) },
    });
}

export const meetingApi = {
  home: api.can('agenda.access').handler(async ({ context }) => {
    const v = await viewerOf(context);
    const { timezone: tz } = await context.community();
    const today = dayOf(context.now(), tz);
    return context.tx(async (tx) => {
      const all = await visibleMeetings(context, tx, v);
      const live = all.filter((m) => !['closed', 'cancelled'].includes(m.status));
      const past = all
        .filter((m) => ['closed', 'cancelled'].includes(m.status))
        .reverse()
        .slice(0, 10);
      const next = live[0] ?? null;
      return {
        tz,
        viewer: { personId: v.personId, lead: v.lead, manage: v.manage },
        next: next ? await card(context, tx, v, next, today) : null,
        upcoming: await Promise.all(live.slice(1).map((m) => card(context, tx, v, m, today))),
        past: await Promise.all(past.map((m) => card(context, tx, v, m, today))),
      };
    });
  }),

  get: api
    .can('agenda.access')
    .input(z.object({ id: z.string() }))
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      const { timezone: tz } = await context.community();
      const today = dayOf(context.now(), tz);
      return context.tx(async (tx) => {
        const m = await loadMeeting(context, tx, v, input.id);
        const cant = v.lead ? await tx.select({ who: cantMake.personId }).from(cantMake).where(eq(cantMake.meetingId, m.id)) : [];
        const names = await nameMap(
          context,
          cant.map((c) => c.who),
        );
        return {
          tz,
          today,
          viewer: { personId: v.personId, lead: v.lead, manage: v.manage },
          meeting: await card(context, tx, v, m, today),
          cantMakeIt: cant.map((c) => names.get(c.who) ?? 'Someone'),
        };
      });
    }),

  schedule: api
    .can('agenda.manage')
    .input(ScheduleInput)
    .handler(async ({ context, input }) => {
      const { timezone: tz } = await context.community();
      if (input.picksDueOn > input.finalizeDueOn)
        throw new ORPCError('BAD_REQUEST', { message: 'The top-three due date cannot be later than the date the agenda is finalized' });
      const m = await context.tx(async (tx) => {
        const [prev] = input.fromMeetingId
          ? await tx.select().from(meeting).where(eq(meeting.id, input.fromMeetingId))
          : await tx.select().from(meeting).where(lt(meeting.startsAt, input.startsAt)).orderBy(desc(meeting.startsAt)).limit(1);
        const [row] = await tx
          .insert(meeting)
          .values({
            communityId: context.communityId,
            title: input.title,
            startsAt: input.startsAt,
            place: input.place,
            picksDueOn: input.picksDueOn,
            finalizeDueOn: input.finalizeDueOn,
            houseChurchMeetingRef: input.houseChurchMeetingRef ?? null,
            previousId: prev?.id ?? null,
            createdBy: context.user.personId,
          })
          .returning();
        const copy = !input.invitees.length && prev ? await tx.select().from(invite).where(eq(invite.meetingId, prev.id)) : [];
        const who = input.invitees.length
          ? input.invitees
          : copy.map((c) => ({ kind: c.groupId ? ('group' as const) : ('person' as const), id: (c.groupId ?? c.personId) as string }));
        if (!who.length) throw new ORPCError('BAD_REQUEST', { message: 'Invite at least one group or person' });
        await tx.insert(invite).values(
          who.map((i) => ({
            communityId: context.communityId,
            meetingId: row!.id,
            groupId: i.kind === 'group' ? i.id : null,
            personId: i.kind === 'person' ? i.id : null,
          })),
        );
        await carryForward(context, tx, row!);
        return row!;
      });
      await sendInboxOpen(context, m, tz);
      return { id: m.id };
    }),

  update: api
    .can('agenda.manage')
    .input(
      z.object({
        id: z.string(),
        title: z.string().trim().min(1).optional(),
        startsAt: z.date().optional(),
        place: z.string().optional(),
        picksDueOn: z.string().optional(),
        finalizeDueOn: z.string().optional(),
        noteTakerId: z.string().nullable().optional(),
      }),
    )
    .handler(async ({ context, input }) => {
      const { id, ...patch } = input;
      await context.tx(async (tx) => {
        const [m] = await tx.select().from(meeting).where(eq(meeting.id, id));
        if (!m) throw new ORPCError('NOT_FOUND', { message: 'Meeting not found' });
        if (['closed', 'cancelled'].includes(m.status)) throw new ORPCError('BAD_REQUEST', { message: 'This meeting is over' });
        await tx.update(meeting).set(patch).where(eq(meeting.id, id));
      });
    }),

  /** Cancelled from Scheduled or Published: open topics move to the next meeting's inbox. */
  cancel: api
    .can('agenda.manage')
    .input(z.object({ id: z.string() }))
    .handler(async ({ context, input }) => {
      await context.tx(async (tx) => {
        const [m] = await tx.select().from(meeting).where(eq(meeting.id, input.id));
        if (!m) throw new ORPCError('NOT_FOUND', { message: 'Meeting not found' });
        if (!['scheduled', 'published'].includes(m.status))
          throw new ORPCError('BAD_REQUEST', { message: 'Only a meeting that has not started can be canceled' });
        await tx
          .update(topic)
          .set({ status: 'next', agendaOrder: null })
          .where(and(eq(topic.meetingId, m.id), inArray(topic.status, ['inbox', 'agenda'])));
        await tx.update(meeting).set({ status: 'cancelled' }).where(eq(meeting.id, m.id));
        const n = await nextLiveMeeting(tx, m);
        if (n) await carryForward(context, tx, n);
      });
    }),

  publish: api
    .can('agenda.manage')
    .input(z.object({ id: z.string() }))
    .handler(async ({ context, input }) => {
      const { timezone: tz } = await context.community();
      const out = await context.tx(async (tx) => {
        const [m] = await tx.select().from(meeting).where(eq(meeting.id, input.id));
        if (!m) throw new ORPCError('NOT_FOUND', { message: 'Meeting not found' });
        if (m.status !== 'scheduled') throw new ORPCError('BAD_REQUEST', { message: 'The agenda is already published' });
        await tx
          .update(topic)
          .set({ status: 'next' })
          .where(and(eq(topic.meetingId, m.id), eq(topic.status, 'inbox'), eq(topic.kind, 'topic')));
        await tx.update(meeting).set({ status: 'published', publishedAt: context.now() }).where(eq(meeting.id, m.id));
        const agenda = await tx
          .select()
          .from(topic)
          .where(and(eq(topic.meetingId, m.id), eq(topic.status, 'agenda')))
          .orderBy(asc(topic.agendaOrder));
        const n = await nextLiveMeeting(tx, m);
        if (n) await carryForward(context, tx, n);
        return { m: { ...m, status: 'published' as const }, agenda, people: await inviteesOf(context, tx, m.id) };
      });
      let sent = 0;
      for (const personId of out.people) {
        const lead = (await context.personCan(personId, 'agenda.lead')) || (await context.personCan(personId, 'agenda.manage'));
        const topics = out.agenda.filter((t) => lead || !t.leadersOnly).map((t) => ({ title: t.title, minutes: t.minutes }));
        const { url } = context.links.create({ action: 'cantmake', personId, item: out.m.id });
        const ok = await sendOnce(context, {
          template: 'agenda.ready',
          recipientId: personId,
          subjectId: out.m.id,
          day: 'published',
          props: { ...meetingBase(out.m, tz), topics, cantMakeUrl: url },
        });
        if (ok) sent++;
      }
      return { emailed: sent };
    }),

  start: api
    .can('agenda.lead')
    .input(z.object({ id: z.string() }))
    .handler(async ({ context, input }) => {
      await context.tx(async (tx) => {
        const [m] = await tx.select().from(meeting).where(eq(meeting.id, input.id));
        if (!m) throw new ORPCError('NOT_FOUND', { message: 'Meeting not found' });
        if (m.status === 'in_progress') return;
        if (!['scheduled', 'published'].includes(m.status))
          throw new ORPCError('BAD_REQUEST', { message: 'This meeting cannot be started' });
        const now = context.now();
        await tx
          .update(meeting)
          .set({
            status: 'in_progress',
            startedAt: now,
            noteTakerId: m.noteTakerId ?? context.user.personId,
            stepTimes: { current: 'open_prayer', steps: { open_prayer: { startedAt: now.toISOString(), elapsedMs: 0 } } },
          })
          .where(eq(meeting.id, m.id));
      });
    }),

  settings: {
    get: api.can('agenda.access').handler(async ({ context }) => context.settings.get<AgendaSettings>()),
    set: api
      .can('agenda.manage')
      .input(AgendaSettings)
      .handler(async ({ context, input }) => context.settings.set(input)),
  },

  /** Groups for the invite picker. Shepherds only. */
  groups: api.can('agenda.lead').handler(async ({ context }) => listGroups(context)),

  people: api
    .can('agenda.lead')
    .input(z.object({ q: z.string().default('') }))
    .handler(async ({ context, input }) => {
      const rows = input.q.trim() ? await context.directory.searchPeople(input.q, 12) : await context.directory.listPeople({ limit: 12 });
      return rows.map((p) => ({ id: p.id, name: context.directory.displayName(p) }));
    }),

  /** Dashboard tile line: "Top three due Fri" or "2 outbox items due". */
  status: api.can('agenda.access').handler(async ({ context }) => {
    const v = await viewerOf(context);
    const { timezone: tz } = await context.community();
    const today = dayOf(context.now(), tz);
    return context.tx(async (tx) => {
      const all = await visibleMeetings(context, tx, v);
      for (const m of all) {
        if (m.status !== 'scheduled' || m.picksDueOn < today) continue;
        const mine = await tx
          .select({ id: pick.id })
          .from(pick)
          .where(and(eq(pick.meetingId, m.id), eq(pick.personId, v.personId)))
          .limit(1);
        if (!mine.length) {
          const wd = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short' }).format(new Date(`${m.picksDueOn}T12:00:00Z`));
          return { line: m.picksDueOn === today ? 'Top three due today' : `Top three due ${wd}`, count: 1 };
        }
      }
      const n = await dueSoonCount(context, tx, v, addDays(today, 7), today);
      if (n) return { line: `${n} outbox item${n === 1 ? '' : 's'} due`, count: n };
      const next = all.find((m) => !['closed', 'cancelled'].includes(m.status));
      return { line: next ? `Next meeting ${fmtDay(dayOf(next.startsAt, tz))}` : '', count: 0 };
    });
  }),
};
