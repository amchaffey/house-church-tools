import { type Db, type LinkContext, ORPCError, api } from '@hct/kernel-sdk';
import { eq } from '@hct/kernel-sdk/db';
import { z } from 'zod';
import { isInvited, nameMap, peopleWith } from './access.ts';
import { itemPeopleIds } from './items.ts';
import { cantMake, item, itemUpdate, meeting } from './schema.ts';
import { meetingBase, sendOnce } from './mail.ts';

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
    return { title: m.title, startsAt: m.startsAt, past: isOver(m, context.now()) };
  }),
  cant: api.link('cantmake').handler(async ({ context }) => {
    const { personId, item: id } = context.link;
    const { timezone: tz } = await context.community();
    const m = await context.tx(async (tx) => {
      const [row] = await tx
        .select()
        .from(meeting)
        .where(eq(meeting.id, id ?? ''));
      if (!row) throw new ORPCError('NOT_FOUND', { message: 'Meeting not found' });
      if (isOver(row, context.now())) throw new ORPCError('BAD_REQUEST', { message: 'This meeting is over' });
      if (!(await isInvited(context, tx, row.id, personId)))
        throw new ORPCError('FORBIDDEN', { message: 'You are not invited to this meeting' });
      const ins = await tx
        .insert(cantMake)
        .values({ communityId: context.communityId, meetingId: row.id, personId })
        .onConflictDoNothing()
        .returning({ id: cantMake.id });
      return ins.length ? row : null;
    });
    if (!m) return;
    const who = (await nameMap(context, [personId])).get(personId) ?? 'Someone';
    for (const to of await peopleWith(context, ['agenda.manage']))
      await sendOnce(context, {
        template: 'agenda.cant_make',
        recipientId: to,
        subjectId: `${m.id}:${personId}`,
        day: 'x',
        props: { ...meetingBase(m, tz), who },
      });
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

const isOver = (m: { status: string; startsAt: Date }, now: Date) =>
  m.startsAt < now || ['closed', 'cancelled', 'in_progress'].includes(m.status);
