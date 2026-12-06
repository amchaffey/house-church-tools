import { ORPCError, api } from '@hct/kernel-sdk';
import { and, eq, inArray } from '@hct/kernel-sdk/db';
import { z } from 'zod';
import { TopicInput } from '../shared/index.ts';
import { dayOf, inviteesOf, loadMeeting, nameMap, requireManage, viewerOf } from './access.ts';
import { cantMake, meeting, pick, topic, topicComment, topicSupport } from './schema.ts';
import { loadTopic, mergeTopics, similarTopics, visibleTopics } from './topics.ts';

const OPEN = ['scheduled', 'published', 'in_progress'];

export const topicApi = {
  list: api
    .can('agenda.access')
    .input(z.object({ meetingId: z.string() }))
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      const { timezone: tz } = await context.community();
      return context.tx(async (tx) => {
        await loadMeeting(context, tx, v, input.meetingId);
        return visibleTopics(context, tx, v, input.meetingId, tz);
      });
    }),

  similar: api
    .can('agenda.access')
    .input(z.object({ meetingId: z.string(), title: z.string() }))
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      await context.tx((tx) => loadMeeting(context, tx, v, input.meetingId));
      return similarTopics(context, v, input.meetingId, input.title);
    }),

  add: api
    .can('agenda.access')
    .input(TopicInput)
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      return context.tx(async (tx) => {
        const m = await loadMeeting(context, tx, v, input.meetingId);
        if (!OPEN.includes(m.status)) throw new ORPCError('BAD_REQUEST', { message: 'This meeting is not taking topics' });
        const [row] = await tx
          .insert(topic)
          .values({
            communityId: context.communityId,
            meetingId: m.id,
            authorId: v.personId,
            kind: input.kind,
            title: input.title,
            body: input.body,
            leadersOnly: v.lead && input.leadersOnly,
          })
          .returning();
        return { id: row!.id };
      });
    }),

  update: api
    .can('agenda.access')
    .input(TopicInput.omit({ meetingId: true, kind: true }).extend({ id: z.string() }))
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      await context.tx(async (tx) => {
        const { t, m } = await loadTopic(context, tx, v, input.id);
        const own = t.authorId === v.personId && m.status === 'scheduled';
        if (!own && !v.manage) throw new ORPCError('FORBIDDEN', { message: 'You can edit your own topic until the agenda is published' });
        await tx
          .update(topic)
          .set({ title: input.title, body: input.body, leadersOnly: v.lead ? input.leadersOnly : t.leadersOnly })
          .where(eq(topic.id, t.id));
      });
    }),

  withdraw: api
    .can('agenda.access')
    .input(z.object({ id: z.string() }))
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      await context.tx(async (tx) => {
        const { t, m } = await loadTopic(context, tx, v, input.id);
        const own = t.authorId === v.personId && m.status === 'scheduled';
        if (!own && !v.manage)
          throw new ORPCError('FORBIDDEN', { message: 'You can withdraw your own topic until the agenda is published' });
        await tx.update(topic).set({ status: 'withdrawn', agendaOrder: null }).where(eq(topic.id, t.id));
        await tx.delete(pick).where(eq(pick.topicId, t.id));
      });
    }),

  meToo: api
    .can('agenda.access')
    .input(z.object({ id: z.string(), on: z.boolean() }))
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      await context.tx(async (tx) => {
        const { t } = await loadTopic(context, tx, v, input.id);
        if (input.on)
          await tx
            .insert(topicSupport)
            .values({ communityId: context.communityId, topicId: t.id, personId: v.personId })
            .onConflictDoNothing();
        else await tx.delete(topicSupport).where(and(eq(topicSupport.topicId, t.id), eq(topicSupport.personId, v.personId)));
      });
    }),

  comment: api
    .can('agenda.access')
    .input(z.object({ id: z.string(), body: z.string().trim().min(1).max(2000) }))
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      await context.tx(async (tx) => {
        const { t } = await loadTopic(context, tx, v, input.id);
        await tx.insert(topicComment).values({ communityId: context.communityId, topicId: t.id, authorId: v.personId, body: input.body });
      });
    }),

  /** Save my top three (ranked by order). Replaces my earlier picks. */
  savePicks: api
    .can('agenda.access')
    .input(z.object({ meetingId: z.string(), topicIds: z.array(z.string()).max(3) }))
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      await context.tx(async (tx) => {
        const m = await loadMeeting(context, tx, v, input.meetingId);
        if (m.status !== 'scheduled') throw new ORPCError('BAD_REQUEST', { message: 'Top-three picks are closed for this meeting' });
        const ids = [...new Set(input.topicIds)];
        if (ids.length) {
          const ok = await tx
            .select({ id: topic.id, leadersOnly: topic.leadersOnly })
            .from(topic)
            .where(and(eq(topic.meetingId, m.id), inArray(topic.id, ids), inArray(topic.status, ['inbox', 'agenda'])));
          if (ok.length !== ids.length || ok.some((o) => o.leadersOnly && !v.lead))
            throw new ORPCError('BAD_REQUEST', { message: 'Pick topics from the inbox' });
        }
        await tx.delete(pick).where(and(eq(pick.meetingId, m.id), eq(pick.personId, v.personId)));
        if (ids.length)
          await tx
            .insert(pick)
            .values(
              ids.map((topicId, i) => ({ communityId: context.communityId, meetingId: m.id, personId: v.personId, topicId, rank: i + 1 })),
            );
      });
    }),

  merge: api
    .can('agenda.manage')
    .input(z.object({ fromId: z.string(), intoId: z.string() }))
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      await context.tx((tx) => mergeTopics(context, tx, v, input.fromId, input.intoId));
    }),

  finalize: {
    get: api
      .can('agenda.manage')
      .input(z.object({ meetingId: z.string() }))
      .handler(async ({ context, input }) => {
        const v = await viewerOf(context);
        const { timezone: tz } = await context.community();
        return context.tx(async (tx) => {
          const m = await loadMeeting(context, tx, v, input.meetingId);
          const all = (await visibleTopics(context, tx, v, m.id, tz)).filter((t) => t.kind === 'topic');
          const agenda = all.filter((t) => t.status === 'agenda').sort((a, b) => (a.agendaOrder ?? 0) - (b.agendaOrder ?? 0));
          const inbox = all
            .filter((t) => t.status !== 'agenda')
            .sort((a, b) => (b.pickCount ?? 0) - (a.pickCount ?? 0) || b.supportCount - a.supportCount);
          const people = await inviteesOf(context, tx, m.id);
          const names = await nameMap(context, [...people, m.noteTakerId]);
          const cant = await tx.select({ who: cantMake.personId }).from(cantMake).where(eq(cantMake.meetingId, m.id));
          const pickers = await tx.select({ p: pick.personId }).from(pick).where(eq(pick.meetingId, m.id));
          return {
            meeting: {
              id: m.id,
              title: m.title,
              startsAt: m.startsAt,
              status: m.status,
              picksDueOn: m.picksDueOn,
              finalizeDueOn: m.finalizeDueOn,
              noteTakerId: m.noteTakerId,
            },
            today: dayOf(context.now(), tz),
            agenda,
            inbox,
            invitedCount: people.length,
            pickedCount: new Set(pickers.map((p) => p.p)).size,
            people: people.map((id) => ({ id, name: names.get(id) ?? 'Someone' })),
            cantMakeIt: cant.map((c) => names.get(c.who) ?? 'Someone'),
          };
        });
      }),
    save: api
      .can('agenda.manage')
      .input(
        z.object({
          meetingId: z.string(),
          agenda: z.array(z.object({ id: z.string(), minutes: z.number().int().min(0).max(240).nullable() })),
          noteTakerId: z.string().nullable(),
        }),
      )
      .handler(async ({ context, input }) => {
        const v = await viewerOf(context);
        requireManage(v);
        await context.tx(async (tx) => {
          const [m] = await tx.select().from(meeting).where(eq(meeting.id, input.meetingId));
          if (!m || m.status !== 'scheduled')
            throw new ORPCError('BAD_REQUEST', { message: 'The agenda can only be changed before it is published' });
          const ids = input.agenda.map((a) => a.id);
          if (new Set(ids).size !== ids.length) throw new ORPCError('BAD_REQUEST', { message: 'A topic is listed twice' });
          if (ids.length) {
            const ok = await tx
              .select({ id: topic.id })
              .from(topic)
              .where(
                and(eq(topic.meetingId, m.id), inArray(topic.id, ids), inArray(topic.status, ['inbox', 'agenda']), eq(topic.kind, 'topic')),
              );
            if (ok.length !== ids.length)
              throw new ORPCError('BAD_REQUEST', { message: 'Only open topics from this meeting can be on the agenda' });
          }
          await tx
            .update(topic)
            .set({ status: 'inbox', agendaOrder: null })
            .where(and(eq(topic.meetingId, m.id), eq(topic.status, 'agenda')));
          for (const [i, a] of input.agenda.entries())
            await tx
              .update(topic)
              .set({ status: 'agenda', agendaOrder: i, minutes: a.minutes })
              .where(and(eq(topic.id, a.id), eq(topic.meetingId, m.id)));
          await tx.update(meeting).set({ noteTakerId: input.noteTakerId }).where(eq(meeting.id, m.id));
        });
      }),
  },
};
