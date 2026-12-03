import { type Db, type LinkContext, ORPCError, api } from '@hct/kernel-sdk';
import { eq } from '@hct/kernel-sdk/db';
import { z } from 'zod';
import { nameMap } from './access.ts';
import { itemPeopleIds } from './items.ts';
import { item, itemUpdate, emailLog, meeting } from './schema.ts';

/** Signed one-click link procedures: no session; the link names the person and item. */
export const linkApi = {
  doneInfo: api.link('done').handler(async ({ context }) => itemInfo(context)),
  done: api
    .link('done')
    .input(z.object({ note: z.string().max(2000).optional() }))
    .handler(async ({ context, input }) => {
      const { personId, item: id } = context.link;
      await context.tx(async (tx) => {
        const row = await mine(context, tx, personId, id);
        if (row.status !== 'open') return;
        await tx.update(item).set({ status: 'done', doneAt: context.now(), doneBy: personId }).where(eq(item.id, row.id));
        await tx
          .insert(itemUpdate)
          .values({ communityId: context.communityId, itemId: row.id, authorId: personId, body: input.note ?? '', statusTo: 'done' });
      });
    }),
  updateInfo: api.link('update').handler(async ({ context }) => itemInfo(context)),
  update: api
    .link('update')
    .input(z.object({ body: z.string().trim().min(1).max(2000) }))
    .handler(async ({ context, input }) => {
      const { personId, item: id } = context.link;
      await context.tx(async (tx) => {
        const row = await mine(context, tx, personId, id);
        await tx.insert(itemUpdate).values({ communityId: context.communityId, itemId: row.id, authorId: personId, body: input.body });
      });
    }),
  cantInfo: api.link('cantmake').handler(async ({ context }) => {
    const [m] = await context.tx((tx) =>
      tx
        .select()
        .from(meeting)
        .where(eq(meeting.id, context.link.item ?? '')),
    );
    if (!m) throw new ORPCError('NOT_FOUND', { message: 'Meeting not found' });
    return { title: m.title, startsAt: m.startsAt, past: m.startsAt < context.now() || ['closed', 'cancelled'].includes(m.status) };
  }),
  cant: api.link('cantmake').handler(async ({ context }) => {
    const { personId, item: id } = context.link;
    if (!id) throw new ORPCError('BAD_REQUEST', { message: 'No meeting' });
    await context.tx((tx) =>
      tx
        .insert(emailLog)
        .values({ communityId: context.communityId, template: 'agenda.cant_make_it', recipientId: personId, subjectId: id, day: 'x' })
        .onConflictDoNothing(),
    );
  }),
};

async function mine(context: LinkContext, tx: Db, personId: string, id: string | null) {
  const [row] = await tx
    .select()
    .from(item)
    .where(eq(item.id, id ?? ''));
  if (!row) throw new ORPCError('NOT_FOUND', { message: 'Item not found' });
  const who = await itemPeopleIds(context, tx, row.id);
  if (!who.includes(personId)) throw new ORPCError('FORBIDDEN', { message: 'This item is not yours' });
  return row;
}

async function itemInfo(context: LinkContext) {
  const { personId, item: id } = context.link;
  return context.tx(async (tx) => {
    const row = await mine(context, tx, personId, id);
    const names = await nameMap(context, [personId]);
    return { title: row.title, status: row.status, kind: row.kind, dueOn: row.dueOn, who: names.get(personId) ?? '' };
  });
}
