import { ORPCError, PageInput, api, ref } from '@hct/kernel-sdk';
import type { AuthedContext, ModuleContext } from '@hct/kernel-sdk';
import { and, asc, desc, eq, gte, inArray } from '@hct/kernel-sdk/db';
import { z } from 'zod';
import { CreateRequest, IsoDate, ReminderInput } from '../shared/index.ts';
import { requestsView, syncRequestsPage } from './page.ts';
import { askedAgo, previewBatches, todayIn } from './schedule.ts';
import { listEntry, request } from './schema.ts';
import { computeNext, ensureReminder, getReminder, nextBatch, rotationEntries, saveReminder, toReminderInput } from './service.ts';

const PersonId = z.object({ personId: z.string() });

/** People as { id, name, household } with one households query. */
async function describePeople(ctx: ModuleContext, ids: string[]) {
  if (!ids.length) return new Map<string, { id: string; name: string; household: string | null }>();
  const [people, households] = await Promise.all([ctx.directory.getPeople(ids), ctx.directory.listHouseholds()]);
  const hh = new Map<string, string>();
  for (const h of households) for (const m of h.members) hh.set(m.personId, h.name);
  return new Map(people.map((p) => [p.id, { id: p.id, name: ctx.directory.displayName(p), household: hh.get(p.id) ?? null }]));
}

async function mayEdit(ctx: AuthedContext, authorId: string | null) {
  return authorId === ctx.user.personId || (await ctx.can('*'));
}

async function loadRequest(ctx: ModuleContext, id: string) {
  const [row] = await ctx.tx((tx) =>
    tx
      .select()
      .from(request)
      .where(and(eq(request.communityId, ctx.communityId), eq(request.id, id))),
  );
  if (!row) throw new ORPCError('NOT_FOUND', { message: 'Request not found' });
  return row;
}

export const router = {
  /** My prayer list, the next-reminder banner and answers from the last 30 days. */
  overview: api.can('prayer.access').handler(async ({ context: ctx }) => {
    const me = ctx.user.personId;
    const { timezone } = await ctx.community();
    const today = todayIn(timezone, ctx.now());
    const since = todayIn(timezone, new Date(ctx.now().getTime() - 30 * 86_400_000));
    const entries = await ctx.tx((tx) =>
      tx
        .select()
        .from(listEntry)
        .where(and(eq(listEntry.communityId, ctx.communityId), eq(listEntry.ownerId, me)))
        .orderBy(asc(listEntry.addedAt)),
    );
    const ids = entries.map((e) => e.personId);
    const people = await describePeople(ctx, ids);
    const [open, answered] = ids.length
      ? await ctx.tx(async (tx) =>
          Promise.all([
            tx
              .select()
              .from(request)
              .where(and(eq(request.communityId, ctx.communityId), eq(request.status, 'open'), inArray(request.personId, ids)))
              .orderBy(desc(request.askedOn), desc(request.createdAt)),
            tx
              .select()
              .from(request)
              .where(
                and(
                  eq(request.communityId, ctx.communityId),
                  eq(request.status, 'answered'),
                  gte(request.resolvedOn, since),
                  inArray(request.personId, ids),
                ),
              )
              .orderBy(desc(request.resolvedOn)),
          ]),
        )
      : [[], []];
    const rows = entries
      .map((e) => {
        const mine = open.filter((r) => r.personId === e.personId);
        const p = people.get(e.personId);
        return {
          personId: e.personId,
          name: p?.name ?? 'Unknown',
          household: p?.household ?? null,
          openCount: mine.length,
          newest: mine[0]
            ? { id: mine[0].id, body: mine[0].body, askedOn: mine[0].askedOn, askedAgo: askedAgo(mine[0].askedOn, today) }
            : null,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    const rem = await getReminder(ctx, me);
    const batch = rem && !rem.paused ? await nextBatch(ctx, me, rem.perEmail) : [];
    return {
      timezone,
      people: rows,
      answered: answered.map((r) => ({
        id: r.id,
        personId: r.personId,
        name: people.get(r.personId)?.name ?? 'Unknown',
        body: r.body,
        resolvedOn: r.resolvedOn,
        answerNote: r.answerNote,
      })),
      reminder: rem
        ? {
            paused: rem.paused,
            nextSendAt: rem.nextSendAt,
            people: batch.map((b) => ({ personId: b.personId, name: people.get(b.personId)?.name ?? 'Unknown' })),
          }
        : null,
    };
  }),

  /** One line for the dashboard tile. */
  tileStatus: api.can('prayer.access').handler(async ({ context: ctx }) => {
    const ids = (
      await ctx.tx((tx) =>
        tx
          .select()
          .from(listEntry)
          .where(and(eq(listEntry.communityId, ctx.communityId), eq(listEntry.ownerId, ctx.user.personId))),
      )
    ).map((e) => e.personId);
    if (!ids.length) return { people: 0, open: 0 };
    const open = await ctx.tx((tx) =>
      tx
        .select({ id: request.id })
        .from(request)
        .where(and(eq(request.communityId, ctx.communityId), eq(request.status, 'open'), inArray(request.personId, ids))),
    );
    return { people: ids.length, open: open.length };
  }),

  searchPeople: api
    .can('prayer.access')
    .input(z.object({ q: z.string().max(100).default('') }))
    .handler(async ({ context: ctx, input }) => {
      const found = input.q.trim() ? await ctx.directory.searchPeople(input.q.trim(), 12) : await ctx.directory.listPeople({ limit: 12 });
      const onList = new Set(
        (
          await ctx.tx((tx) =>
            tx
              .select()
              .from(listEntry)
              .where(and(eq(listEntry.communityId, ctx.communityId), eq(listEntry.ownerId, ctx.user.personId))),
          )
        ).map((e) => e.personId),
      );
      return found.map((p) => ({ id: p.id, name: ctx.directory.displayName(p), onList: onList.has(p.id) }));
    }),

  /** People who RSVP'd for the next meeting (Meals provides it; empty when nobody does). */
  hereTonight: api.can('prayer.access').handler(async ({ context: ctx }) => {
    const next = await ctx.meetings.next();
    if (!next) return [];
    const out = await ctx.capabilities.call('meeting.attendees', { meetingId: next.id });
    const ids = (out ?? []).filter((a) => a.person.type === 'core.person').map((a) => a.person.id);
    const people = await describePeople(ctx, ids);
    return ids.flatMap((id) => (people.get(id) ? [{ id, name: people.get(id)!.name }] : []));
  }),

  addToList: api
    .can('prayer.access')
    .input(z.object({ personIds: z.array(z.string()).min(1).max(50) }))
    .handler(async ({ context: ctx, input }) => {
      const people = await ctx.directory.getPeople(input.personIds);
      if (!people.length) throw new ORPCError('NOT_FOUND', { message: 'Nobody found' });
      await ctx.tx((tx) =>
        tx
          .insert(listEntry)
          .values(people.map((p) => ({ communityId: ctx.communityId, ownerId: ctx.user.personId, personId: p.id })))
          .onConflictDoNothing(),
      );
      await ensureReminder(ctx, ctx.user.personId);
      return { added: people.length };
    }),

  removeFromList: api
    .can('prayer.access')
    .input(PersonId)
    .handler(async ({ context: ctx, input }) => {
      await ctx.tx((tx) =>
        tx
          .delete(listEntry)
          .where(
            and(
              eq(listEntry.communityId, ctx.communityId),
              eq(listEntry.ownerId, ctx.user.personId),
              eq(listEntry.personId, input.personId),
            ),
          ),
      );
    }),

  /** Everything for one person's prayer page. */
  person: api
    .can('prayer.access')
    .input(PersonId)
    .handler(async ({ context: ctx, input }) => {
      const p = await ctx.directory.getPerson(input.personId);
      if (!p) throw new ORPCError('NOT_FOUND', { message: 'Person not found' });
      const { timezone } = await ctx.community();
      const today = todayIn(timezone, ctx.now());
      const [household, requests, onList, notes, sections] = await Promise.all([
        ctx.directory.householdOfPerson(p.id),
        ctx.tx((tx) =>
          tx
            .select()
            .from(request)
            .where(and(eq(request.communityId, ctx.communityId), eq(request.personId, p.id)))
            .orderBy(desc(request.askedOn), desc(request.createdAt)),
        ),
        ctx.tx((tx) =>
          tx
            .select()
            .from(listEntry)
            .where(and(eq(listEntry.communityId, ctx.communityId), eq(listEntry.ownerId, ctx.user.personId), eq(listEntry.personId, p.id))),
        ),
        ctx.notes.listFor(p.id),
        ctx.capabilities.callAll('profile.summary', { personId: p.id, viewerId: ctx.user.personId, context: 'prayer' }),
      ]);
      const authors = await describePeople(ctx, [
        ...new Set([
          ...requests.map((r) => r.authorId).filter((x): x is string => !!x),
          ...notes.map((n) => n.authorId).filter((x): x is string => !!x),
        ]),
      ]);
      const isAdmin = await ctx.can('*');
      const sourceRefs = notes.flatMap((n) => (n.source ? [n.source] : []));
      const resolved = sourceRefs.length ? await ctx.capabilities.callAll('refs.resolve', { refs: sourceRefs }) : [];
      return {
        person: { id: p.id, name: ctx.directory.displayName(p), household: household?.name ?? null },
        onList: onList.length > 0,
        requests: requests.map((r) => ({
          id: r.id,
          body: r.body,
          askedOn: r.askedOn,
          askedAgo: askedAgo(r.askedOn, today),
          status: r.status,
          resolvedOn: r.resolvedOn,
          answerNote: r.answerNote,
          authorName: (r.authorId && authors.get(r.authorId)?.name) ?? 'Someone',
          canEdit: r.authorId === ctx.user.personId || isAdmin,
        })),
        sections: sections.filter((s) => s.module !== 'prayer'),
        notes: notes.map((n) => {
          const r = n.source ? resolved.find((x) => x.ref.type === n.source!.type && x.ref.id === n.source!.id) : undefined;
          return {
            id: n.id,
            body: n.body,
            visibility: n.visibility,
            createdAt: n.createdAt,
            authorName: (n.authorId && authors.get(n.authorId)?.name) || 'Someone',
            mine: n.authorId === ctx.user.personId,
            source: n.source
              ? {
                  label: n.source.type === 'prayer.page' ? 'Prayer' : (r?.label ?? n.source.type.split('.')[0]!),
                  href: n.source.type === 'prayer.page' ? undefined : r?.href,
                }
              : null,
          };
        }),
      };
    }),

  createRequests: api
    .can('prayer.access')
    .input(CreateRequest)
    .handler(async ({ context: ctx, input }) => {
      const people = await ctx.directory.getPeople(input.personIds);
      if (!people.length) throw new ORPCError('NOT_FOUND', { message: 'Nobody found' });
      const { timezone } = await ctx.community();
      const askedOn = input.askedOn ?? todayIn(timezone, ctx.now());
      // one copy per person, so each is answered on its own
      const rows = await ctx.tx((tx) =>
        tx
          .insert(request)
          .values(
            people.map((p) => ({
              communityId: ctx.communityId,
              personId: p.id,
              authorId: ctx.user.personId,
              body: input.body,
              source: input.source ?? null,
              askedOn,
            })),
          )
          .returning({ id: request.id }),
      );
      await syncRequestsPage(ctx);
      return { ids: rows.map((r) => r.id) };
    }),

  updateRequest: api
    .can('prayer.access')
    .input(z.object({ id: z.string(), body: z.string().trim().min(1).max(2000), askedOn: IsoDate.optional() }))
    .handler(async ({ context: ctx, input }) => {
      const row = await loadRequest(ctx, input.id);
      if (!(await mayEdit(ctx, row.authorId))) throw new ORPCError('FORBIDDEN', { message: 'Only the author can edit this request' });
      await ctx.tx((tx) =>
        tx
          .update(request)
          .set({ body: input.body, ...(input.askedOn ? { askedOn: input.askedOn } : {}) })
          .where(and(eq(request.communityId, ctx.communityId), eq(request.id, input.id))),
      );
    }),

  deleteRequest: api
    .can('prayer.access')
    .input(z.object({ id: z.string() }))
    .handler(async ({ context: ctx, input }) => {
      const row = await loadRequest(ctx, input.id);
      if (!(await mayEdit(ctx, row.authorId))) throw new ORPCError('FORBIDDEN', { message: 'Only the author can delete this request' });
      await ctx.tx((tx) => tx.delete(request).where(and(eq(request.communityId, ctx.communityId), eq(request.id, input.id))));
      await syncRequestsPage(ctx);
    }),

  /** Anyone can mark a request answered, or close it without an answer. */
  resolveRequest: api
    .can('prayer.access')
    .input(
      z.object({
        id: z.string(),
        outcome: z.enum(['answered', 'closed']),
        resolvedOn: IsoDate.optional(),
        answerNote: z.string().trim().max(2000).optional(),
      }),
    )
    .handler(async ({ context: ctx, input }) => {
      const row = await loadRequest(ctx, input.id);
      if (row.status !== 'open') throw new ORPCError('BAD_REQUEST', { message: 'This request is already closed' });
      const { timezone } = await ctx.community();
      await ctx.tx((tx) =>
        tx
          .update(request)
          .set({
            status: input.outcome,
            resolvedOn: input.resolvedOn ?? todayIn(timezone, ctx.now()),
            answerNote: input.outcome === 'answered' ? input.answerNote || null : null,
            answeredBy: ctx.user.personId,
          })
          .where(and(eq(request.communityId, ctx.communityId), eq(request.id, input.id), eq(request.status, 'open'))),
      );
      await syncRequestsPage(ctx);
    }),

  /** Reopen: the author, whoever resolved it, or an admin. The answer note is kept. */
  reopenRequest: api
    .can('prayer.access')
    .input(z.object({ id: z.string() }))
    .handler(async ({ context: ctx, input }) => {
      const row = await loadRequest(ctx, input.id);
      if (!((await mayEdit(ctx, row.authorId)) || row.answeredBy === ctx.user.personId))
        throw new ORPCError('FORBIDDEN', { message: 'Only the author or whoever closed it can reopen this request' });
      await ctx.tx((tx) =>
        tx
          .update(request)
          .set({ status: 'open', resolvedOn: null, answeredBy: null })
          .where(and(eq(request.communityId, ctx.communityId), eq(request.id, input.id))),
      );
      await syncRequestsPage(ctx);
    }),

  /** The Prayer requests bubble on the house church page. */
  page: {
    list: api
      .page('requests')
      .input(PageInput)
      .handler(async ({ context }) => ({
        canAdd: context.viewer.member && !!context.viewer.personId,
        requests: await requestsView(context),
      })),

    /** Members only: people to pray for (the viewer first, then a directory search). */
    people: api
      .page('requests')
      .input(PageInput.extend({ q: z.string().max(100).default('') }))
      .handler(async ({ context, input }) => {
        if (!context.viewer.member) throw new ORPCError('UNAUTHORIZED', { message: 'Sign in to do this' });
        const q = input.q.trim();
        const found = q ? await context.directory.searchPeople(q, 8) : [];
        return found.map((p) => ({ id: p.id, name: context.directory.displayName(p) }));
      }),

    /** Members only: the same request the Prayer tool saves ("for" the viewer unless they pick someone). */
    add: api
      .page('requests', { write: true })
      .input(PageInput.extend({ body: z.string().trim().min(1).max(2000), personId: z.string().optional() }))
      .handler(async ({ context: ctx, input }) => {
        const me = ctx.viewer.personId;
        if (!ctx.viewer.member || !me) throw new ORPCError('UNAUTHORIZED', { message: 'Sign in to do this' });
        const [who] = await ctx.directory.getPeople([input.personId ?? me]);
        if (!who) throw new ORPCError('NOT_FOUND', { message: 'Nobody found' });
        const { timezone } = await ctx.community();
        await ctx.tx((tx) =>
          tx.insert(request).values({
            communityId: ctx.communityId,
            personId: who.id,
            authorId: me,
            body: input.body,
            askedOn: todayIn(timezone, ctx.now()),
          }),
        );
        await syncRequestsPage(ctx);
        return { ok: true as const };
      }),
  },

  /** A note about the person, kept in the kernel notes (source = the prayer page). */
  addNote: api
    .can('prayer.access')
    .input(
      z.object({
        personId: z.string(),
        body: z.string().trim().min(1).max(4000),
        visibility: z.enum(['private', 'leaders', 'community']).default('private'),
      }),
    )
    .handler(async ({ context: ctx, input }) => {
      if (!(await ctx.directory.getPerson(input.personId))) throw new ORPCError('NOT_FOUND', { message: 'Person not found' });
      const n = await ctx.notes.add({
        personId: input.personId,
        body: input.body,
        visibility: input.visibility,
        source: ref('prayer.page', input.personId),
      });
      return { id: n.id };
    }),

  removeNote: api
    .can('prayer.access')
    .input(z.object({ id: z.string() }))
    .handler(async ({ context: ctx, input }) => {
      await ctx.notes.remove(input.id);
    }),

  reminder: api.can('prayer.access').handler(async ({ context: ctx }) => {
    const row = await getReminder(ctx, ctx.user.personId);
    const s = await ctx.settings.get<{ defaultPerEmail: number }>();
    const { timezone } = await ctx.community();
    const base = row ? toReminderInput(row) : { weekdays: 0b1111111, sendTime: '07:30', perEmail: s.defaultPerEmail, paused: false };
    return { ...base, timezone, saved: !!row, nextSendAt: row?.nextSendAt ?? null };
  }),

  saveReminder: api
    .can('prayer.access')
    .input(ReminderInput)
    .handler(async ({ context: ctx, input }) => {
      const row = await saveReminder(ctx, ctx.user.personId, input);
      return { nextSendAt: row.nextSendAt };
    }),

  /** Who is in each of the next four emails, for the given (unsaved) settings. */
  preview: api
    .can('prayer.access')
    .input(ReminderInput)
    .handler(async ({ context: ctx, input }) => {
      if (input.paused) return [];
      const times: Date[] = [];
      let after = ctx.now();
      for (let i = 0; i < 4; i++) {
        const next = await computeNext(ctx, input, after);
        if (!next) break;
        times.push(next);
        after = next;
      }
      const entries = await rotationEntries(ctx, ctx.user.personId);
      if (!entries.length) return [];
      const batches = previewBatches(entries, input.perEmail, times);
      const names = await describePeople(
        ctx,
        entries.map((e) => e.personId),
      );
      return batches.map((b) => ({ at: b.at, people: b.people.map((id) => ({ personId: id, name: names.get(id)?.name ?? 'Unknown' })) }));
    }),

  /** The people in my next email, in order: the Pray now walk-through. */
  session: api.can('prayer.access').handler(async ({ context: ctx }) => {
    const row = await getReminder(ctx, ctx.user.personId);
    const batch = await nextBatch(ctx, ctx.user.personId, row ? row.perEmail : 3);
    const names = await describePeople(
      ctx,
      batch.map((b) => b.personId),
    );
    return batch.map((b) => ({ personId: b.personId, name: names.get(b.personId)?.name ?? 'Unknown' }));
  }),

  /** Signed email link: pause reminders (POSTed from the confirm page). */
  pauseByLink: api.link('pause').handler(async ({ context: ctx }) => {
    const owner = ctx.link.personId;
    const row = await getReminder(ctx, owner);
    if (row) await saveReminder(ctx, owner, { ...toReminderInput(row), paused: true });
    return { paused: true };
  }),

  /** Undo for the pause link page. */
  resumeByLink: api.link('pause').handler(async ({ context: ctx }) => {
    const owner = ctx.link.personId;
    const row = await getReminder(ctx, owner);
    if (row) await saveReminder(ctx, owner, { ...toReminderInput(row), paused: false });
    return { paused: false };
  }),
};
