import { type Db, type ModuleContext, ORPCError, api } from '@hct/kernel-sdk';
import { and, desc, eq, ilike } from '@hct/kernel-sdk/db';
import { z } from 'zod';
import { DayString, ITEM_KINDS, ItemInput } from '../shared/index.ts';
import { type Viewer, nameMap, viewerOf } from './access.ts';
import { canActOnItem, viewItems, writeItemPeople } from './items.ts';
import { myOpenItems } from './queries.ts';
import { item, itemUpdate, topic } from './schema.ts';

const Id = z.object({ id: z.string() });

function datesFor(kind: string, input: { dueOn?: string | null; revisitOn?: string | null }) {
  return kind === 'deferred'
    ? { dueOn: null, revisitOn: input.revisitOn ?? input.dueOn ?? null }
    : { dueOn: input.dueOn ?? null, revisitOn: null };
}

export const itemApi = {
  list: api
    .can('agenda.access')
    .input(
      z.object({
        scope: z.enum(['mine', 'all']).default('mine'),
        kind: z.enum(ITEM_KINDS).optional(),
        status: z.enum(['open', 'done', 'dropped']).optional(),
        q: z.string().optional(),
      }),
    )
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      return context.tx(async (tx) => {
        let rows: (typeof item.$inferSelect)[];
        if (input.scope === 'mine') {
          const open = await myOpenItems(context, tx, v);
          rows = input.status && input.status !== 'open' ? [] : open;
          if (input.status && input.status !== 'open') {
            const all = await viewItems(
              context,
              tx,
              v,
              await tx.select().from(item).where(eq(item.status, input.status)).orderBy(desc(item.createdAt)).limit(200),
            );
            return all.filter((i) => i.mine && (!input.kind || i.kind === input.kind));
          }
        } else {
          rows = await tx
            .select()
            .from(item)
            .where(
              and(
                input.status ? eq(item.status, input.status) : undefined,
                input.q ? ilike(item.title, `%${input.q.replace(/[%_]/g, '')}%`) : undefined,
              ),
            )
            .orderBy(desc(item.createdAt))
            // The Outbox searches this list in the browser, so it must hold every item a search could find.
            .limit(5000);
        }
        const views = await viewItems(context, tx, v, rows);
        return views
          .filter((i) => (!input.kind || i.kind === input.kind) && (!input.q || i.title.toLowerCase().includes(input.q.toLowerCase())))
          .sort((a, b) => (a.dueOn ?? a.revisitOn ?? '9999').localeCompare(b.dueOn ?? b.revisitOn ?? '9999'));
      });
    }),

  updates: api
    .can('agenda.access')
    .input(Id)
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      return context.tx(async (tx) => {
        await canActOnItem(context, tx, v, input.id);
        const rows = await tx.select().from(itemUpdate).where(eq(itemUpdate.itemId, input.id)).orderBy(desc(itemUpdate.createdAt));
        const names = await nameMap(
          context,
          rows.map((r) => r.authorId),
        );
        return rows.map((r) => ({
          id: r.id,
          body: r.body,
          statusTo: r.statusTo,
          createdAt: r.createdAt,
          authorName: names.get(r.authorId) ?? 'Someone',
        }));
      });
    }),

  create: api
    .can('agenda.lead')
    .input(ItemInput)
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      return context.tx(async (tx) => {
        let meetingId = input.meetingId ?? null;
        let leadersOnly = input.leadersOnly;
        if (input.topicId) {
          const [t] = await tx
            .select()
            .from(topic)
            .where(and(eq(topic.id, input.topicId), eq(topic.communityId, context.communityId)));
          if (!t || (meetingId && t.meetingId !== meetingId))
            throw new ORPCError('BAD_REQUEST', { message: 'That topic is not part of this meeting' });
          meetingId = t.meetingId;
          leadersOnly ||= t.leadersOnly;
        }
        const [row] = await tx
          .insert(item)
          .values({
            communityId: context.communityId,
            kind: input.kind,
            title: input.title,
            notes: input.notes,
            ...datesFor(input.kind, input),
            receiverText: input.receiverText ?? null,
            meetingId,
            topicId: input.topicId ?? null,
            noteId: input.noteId ?? null,
            leadersOnly,
            createdBy: v.personId,
          })
          .returning();
        await writeItemPeople(context, tx, row!.id, input.people);
        return { id: row!.id };
      });
    }),

  edit: api
    .can('agenda.lead')
    .input(ItemInput.partial().extend({ id: z.string() }))
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      await context.tx(async (tx) => {
        const row = await canActOnItem(context, tx, v, input.id);
        if (!v.manage && row.createdBy !== v.personId)
          throw new ORPCError('FORBIDDEN', { message: 'Only shepherds can edit someone else’s item' });
        const kind = input.kind ?? row.kind;
        await tx
          .update(item)
          .set({
            kind,
            title: input.title ?? row.title,
            notes: input.notes ?? row.notes,
            ...datesFor(kind, {
              dueOn: input.dueOn !== undefined ? input.dueOn : row.dueOn,
              revisitOn: input.revisitOn !== undefined ? input.revisitOn : row.revisitOn,
            }),
            receiverText: input.receiverText !== undefined ? input.receiverText : row.receiverText,
            leadersOnly: input.leadersOnly ?? row.leadersOnly,
          })
          .where(eq(item.id, row.id));
        if (input.people) await writeItemPeople(context, tx, row.id, input.people);
      });
    }),

  done: api
    .can('agenda.access')
    .input(Id.extend({ note: z.string().max(2000).optional() }))
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      await context.tx((tx) => markDone(context.communityId, tx, v, input.id, input.note ?? '', context));
    }),

  postUpdate: api
    .can('agenda.access')
    .input(Id.extend({ body: z.string().trim().min(1).max(2000) }))
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      await context.tx(async (tx) => {
        const row = await canActOnItem(context, tx, v, input.id);
        await tx.insert(itemUpdate).values({ communityId: context.communityId, itemId: row.id, authorId: v.personId, body: input.body });
      });
    }),

  /** Change the due date (Push date), or the revisit date of a deferred item. */
  changeDate: api
    .can('agenda.access')
    .input(Id.extend({ date: DayString }))
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      await context.tx(async (tx) => {
        const row = await canActOnItem(context, tx, v, input.id);
        await tx
          .update(item)
          .set(row.kind === 'deferred' ? { revisitOn: input.date } : { dueOn: input.date })
          .where(eq(item.id, row.id));
        await tx
          .insert(itemUpdate)
          .values({ communityId: context.communityId, itemId: row.id, authorId: v.personId, body: `Date changed to ${input.date}` });
      });
    }),

  defer: api
    .can('agenda.lead')
    .input(Id.extend({ revisitOn: DayString }))
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      await context.tx(async (tx) => {
        const row = await canActOnItem(context, tx, v, input.id);
        await tx.update(item).set({ kind: 'deferred', dueOn: null, revisitOn: input.revisitOn }).where(eq(item.id, row.id));
        await tx
          .insert(itemUpdate)
          .values({ communityId: context.communityId, itemId: row.id, authorId: v.personId, body: `Deferred to ${input.revisitOn}` });
      });
    }),

  drop: api
    .can('agenda.lead')
    .input(Id.extend({ note: z.string().max(2000).optional() }))
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      await context.tx(async (tx) => {
        const row = await canActOnItem(context, tx, v, input.id);
        await tx.update(item).set({ status: 'dropped' }).where(eq(item.id, row.id));
        await tx.insert(itemUpdate).values({
          communityId: context.communityId,
          itemId: row.id,
          authorId: v.personId,
          body: input.note ?? 'Dropped',
          statusTo: 'dropped',
        });
      });
    }),

  remove: api
    .can('agenda.lead')
    .input(Id)
    .handler(async ({ context, input }) => {
      const v = await viewerOf(context);
      await context.tx(async (tx) => {
        const row = await canActOnItem(context, tx, v, input.id);
        if (!v.manage && row.createdBy !== v.personId)
          throw new ORPCError('FORBIDDEN', { message: 'Only shepherds can remove someone else’s item' });
        await tx.delete(item).where(eq(item.id, row.id));
      });
    }),
};

export async function markDone(
  _communityId: string,
  tx: Db,
  v: Pick<Viewer, 'personId' | 'lead' | 'manage'>,
  itemId: string,
  note: string,
  context: ModuleContext,
) {
  const row = await canActOnItem(context, tx, v as Viewer, itemId, v.personId);
  if (row.status !== 'open') return;
  await tx.update(item).set({ status: 'done', doneAt: context.now(), doneBy: v.personId }).where(eq(item.id, row.id));
  await tx
    .insert(itemUpdate)
    .values({ communityId: context.communityId, itemId: row.id, authorId: v.personId, body: note, statusTo: 'done' });
}
