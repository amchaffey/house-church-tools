import { ORPCError, api } from '@hct/kernel-sdk';
import { and, asc, eq, inArray } from '@hct/kernel-sdk/db';
import { z } from 'zod';
import { STEPS } from '../shared/index.ts';
import { dayOf, inviteesOf, nameMap, requireLead, viewerOf } from './access.ts';
import { viewItems } from './items.ts';
import { fmtDay, meetingBase, sendOnce } from './mail.ts';
import { carryForward, nextLiveMeeting } from './meetings.ts';
import { cantMake, item, itemPerson, meeting, note, topic } from './schema.ts';
import { visibleTopics } from './topics.ts';
import { loadMeeting } from './access.ts';

const Step = z.enum(STEPS);

export const runApi = {
  get: api
    .can('agenda.lead')
    .input(z.object({ meetingId: z.string() }))
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      const { timezone: tz } = await context.community();
      const mapAccess = await context.can('ministry-map.access');
      return context.tx(async (tx) => {
        const m = await loadMeeting(context, tx, v, input.meetingId);
        const topics = await visibleTopics(context, tx, v, m.id, tz);
        const notes = await tx.select().from(note).where(eq(note.meetingId, m.id)).orderBy(asc(note.at));
        const names = await nameMap(context, [...notes.map((n) => n.authorId), m.noteTakerId]);
        const newRows = await tx.select().from(item).where(eq(item.meetingId, m.id)).orderBy(asc(item.createdAt));
        const prevRows = await tx
          .select()
          .from(item)
          .where(and(eq(item.status, 'open')))
          .orderBy(asc(item.createdAt));
        const review = (
          await viewItems(
            context,
            tx,
            v,
            prevRows.filter((r) => r.meetingId !== m.id),
          )
        ).map((i) => ({
          ...i,
          revisitDue: i.kind === 'deferred' && !!i.revisitOn && i.revisitOn <= dayOf(m.startsAt, tz),
        }));
        const next = await nextLiveMeeting(tx, m);
        return {
          tz,
          meeting: {
            id: m.id,
            title: m.title,
            status: m.status,
            startsAt: m.startsAt,
            startedAt: m.startedAt,
            stepTimes: m.stepTimes,
            noteTakerName: m.noteTakerId ? (names.get(m.noteTakerId) ?? null) : null,
            invitedCount: (await inviteesOf(context, tx, m.id)).length,
          },
          now: context.now(),
          agenda: topics
            .filter((t) => t.status === 'agenda' && t.kind === 'topic')
            .sort((a, b) => (a.agendaOrder ?? 0) - (b.agendaOrder ?? 0)),
          highlights: topics.filter((t) => t.kind === 'highlight'),
          notes: notes.map((n) => ({
            id: n.id,
            step: n.step,
            topicId: n.topicId,
            at: n.at,
            body: n.body,
            authorName: names.get(n.authorId) ?? 'Someone',
          })),
          newItems: await viewItems(context, tx, v, newRows),
          review,
          mapAccess,
          cantMakeIt: [
            ...(
              await nameMap(
                context,
                (await tx.select({ who: cantMake.personId }).from(cantMake).where(eq(cantMake.meetingId, m.id))).map((c) => c.who),
              )
            ).values(),
          ],
          nextMeeting: next ? { id: next.id, startsAt: next.startsAt, place: next.place } : null,
        };
      });
    }),

  goStep: api
    .can('agenda.lead')
    .input(z.object({ meetingId: z.string(), step: Step }))
    .handler(async ({ context, input }) => {
      await context.tx(async (tx) => {
        const [m] = await tx.select().from(meeting).where(eq(meeting.id, input.meetingId));
        if (!m || m.status !== 'in_progress') throw new ORPCError('BAD_REQUEST', { message: 'The meeting is not in progress' });
        const now = context.now();
        const st = structuredClone(m.stepTimes);
        if (st.current && st.steps[st.current]?.startedAt) {
          const s = st.steps[st.current]!;
          s.elapsedMs += now.getTime() - Date.parse(s.startedAt as string);
          s.startedAt = null;
        }
        st.current = input.step;
        st.steps[input.step] = { startedAt: now.toISOString(), elapsedMs: st.steps[input.step]?.elapsedMs ?? 0 };
        await tx.update(meeting).set({ stepTimes: st }).where(eq(meeting.id, m.id));
      });
    }),

  addNote: api
    .can('agenda.lead')
    .input(z.object({ meetingId: z.string(), step: Step, topicId: z.string().nullish(), body: z.string().trim().min(1).max(4000) }))
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      return context.tx(async (tx) => {
        const m = await loadMeeting(context, tx, v, input.meetingId);
        if (!['in_progress', 'closed'].includes(m.status))
          throw new ORPCError('BAD_REQUEST', { message: 'Notes become available when the meeting starts' });
        const [row] = await tx
          .insert(note)
          .values({
            communityId: context.communityId,
            meetingId: m.id,
            step: input.step,
            topicId: input.topicId ?? null,
            body: input.body,
            authorId: v.personId,
            at: context.now(),
          })
          .returning();
        return { id: row!.id };
      });
    }),

  editNote: api
    .can('agenda.lead')
    .input(z.object({ id: z.string(), body: z.string().trim().min(1).max(4000) }))
    .handler(async ({ context, input }) => {
      await context.tx((tx) => tx.update(note).set({ body: input.body }).where(eq(note.id, input.id)));
    }),

  removeNote: api
    .can('agenda.lead')
    .input(z.object({ id: z.string() }))
    .handler(async ({ context, input }) => {
      await context.tx((tx) => tx.delete(note).where(eq(note.id, input.id)));
    }),

  /** Notes of a meeting: leaders always; invited guests after it closes (leaders-only topics' notes stay hidden). */
  notes: api
    .can('agenda.access')
    .input(z.object({ meetingId: z.string() }))
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      return context.tx(async (tx) => {
        const m = await loadMeeting(context, tx, v, input.meetingId);
        if (!v.lead && m.status !== 'closed') return [];
        const rows = await tx.select().from(note).where(eq(note.meetingId, m.id)).orderBy(asc(note.at));
        // Guests only get discussion-topic notes tied to a topic they may see
        const visible = v.lead
          ? null
          : new Set(
              (
                await tx
                  .select({ id: topic.id })
                  .from(topic)
                  .where(and(eq(topic.meetingId, m.id), eq(topic.leadersOnly, false)))
              ).map((t) => t.id),
            );
        const names = await nameMap(
          context,
          rows.map((r) => r.authorId),
        );
        return rows
          .filter((r) => !visible || (r.step === 'topic' && !!r.topicId && visible.has(r.topicId)))
          .map((n) => ({ id: n.id, step: n.step, at: n.at, body: n.body, authorName: names.get(n.authorId) ?? 'Someone' }));
      });
    }),

  finish: api
    .can('agenda.lead')
    .input(z.object({ meetingId: z.string() }))
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      requireLead(v);
      const { timezone: tz } = await context.community();
      const res = await context.tx(async (tx) => {
        const [m] = await tx.select().from(meeting).where(eq(meeting.id, input.meetingId));
        if (!m || m.status !== 'in_progress') throw new ORPCError('BAD_REQUEST', { message: 'The meeting is not in progress' });
        const items = await tx
          .select()
          .from(item)
          .where(and(eq(item.meetingId, m.id), eq(item.status, 'open')));
        const ppl = items.length
          ? await tx
              .select()
              .from(itemPerson)
              .where(
                inArray(
                  itemPerson.itemId,
                  items.map((i) => i.id),
                ),
              )
          : [];
        const bad = items.filter((i) => !ppl.some((p) => p.itemId === i.id) || !(i.dueOn ?? i.revisitOn));
        if (bad.length)
          throw new ORPCError('BAD_REQUEST', {
            message: `Every outbox item needs a person and a date: ${bad.map((b) => b.title).join(', ')}`,
          });
        const now = context.now();
        const st = structuredClone(m.stepTimes);
        if (st.current && st.steps[st.current]?.startedAt) {
          const s = st.steps[st.current]!;
          s.elapsedMs += now.getTime() - Date.parse(s.startedAt as string);
          s.startedAt = null;
        }
        st.current = null;
        await tx
          .update(topic)
          .set({ status: 'next' })
          .where(and(eq(topic.meetingId, m.id), eq(topic.status, 'inbox'), eq(topic.kind, 'topic')));
        await tx.update(meeting).set({ status: 'closed', closedAt: now, stepTimes: st }).where(eq(meeting.id, m.id));
        const n = await nextLiveMeeting(tx, m);
        if (n) await carryForward(context, tx, n);
        const people = await inviteesOf(context, tx, m.id);
        const views = await viewItems(context, tx, { personId: v.personId, lead: true, manage: true }, items);
        return { m, people, views };
      });
      let emailed = 0;
      for (const personId of res.people) {
        const lead = (await context.personCan(personId, 'agenda.lead')) || (await context.personCan(personId, 'agenda.manage'));
        const lines = res.views
          .filter((i) => lead || !i.leadersOnly)
          .map((i) => ({
            title: i.title,
            people: i.people.map((p) => p.name).join(', '),
            due: (i.dueOn ?? i.revisitOn) ? fmtDay((i.dueOn ?? i.revisitOn) as string) : null,
          }));
        if (
          await sendOnce(context, {
            template: 'agenda.recap',
            recipientId: personId,
            subjectId: res.m.id,
            day: 'closed',
            props: { ...meetingBase(res.m, tz), items: lines },
          })
        )
          emailed++;
      }
      return { emailed };
    }),
};
