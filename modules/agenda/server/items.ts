import { type Db, type ModuleContext, ORPCError } from '@hct/kernel-sdk';
import { desc, eq, inArray } from '@hct/kernel-sdk/db';
import { type Viewer, activeOnly, groupIdsOf, isInvited, listGroups, membersOfGroups, nameMap } from './access.ts';
import { item, itemPerson, itemUpdate, meeting } from './schema.ts';

export type ItemRow = typeof item.$inferSelect;

export interface ItemView {
  id: string;
  kind: ItemRow['kind'];
  title: string;
  notes: string;
  dueOn: string | null;
  revisitOn: string | null;
  receiverText: string | null;
  status: ItemRow['status'];
  doneAt: Date | null;
  meetingId: string | null;
  meetingTitle: string | null;
  meetingStartsAt: Date | null;
  topicId: string | null;
  leadersOnly: boolean;
  createdAt: Date;
  people: { kind: 'person' | 'group'; id: string; name: string; role: 'owner' | 'communicator' | 'receiver' }[];
  latestUpdate: { body: string; authorName: string; createdAt: Date } | null;
  updatesCount: number;
  mine: boolean;
}

/** Is the viewer named on the item (directly or through a group)? */
export const ACTOR_ROLES = ['owner', 'communicator'] as const;
/** Owners and communicators only: receivers are told, they do not act. */
function isNamed(rows: (typeof itemPerson.$inferSelect)[], personId: string, groupIds: string[]) {
  return rows
    .filter((r) => (ACTOR_ROLES as readonly string[]).includes(r.role))
    .some((r) => r.personId === personId || (r.groupId && groupIds.includes(r.groupId)));
}

export async function viewItems(ctx: ModuleContext, tx: Db, v: Viewer, rows: ItemRow[]): Promise<ItemView[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const people = await tx.select().from(itemPerson).where(inArray(itemPerson.itemId, ids));
  const updates = await tx.select().from(itemUpdate).where(inArray(itemUpdate.itemId, ids)).orderBy(desc(itemUpdate.createdAt));
  const meetingIds = [...new Set(rows.flatMap((r) => (r.meetingId ? [r.meetingId] : [])))];
  const meetings = meetingIds.length ? await tx.select().from(meeting).where(inArray(meeting.id, meetingIds)) : [];
  const mById = new Map(meetings.map((m) => [m.id, m]));
  const gids = await groupIdsOf(ctx, v.personId);
  const groupRows = people.flatMap((p) => (p.groupId ? [p.groupId] : []));
  const groupNames = new Map<string, string>();
  if (groupRows.length) {
    for (const g of await listGroups(ctx)) groupNames.set(g.id, g.name);
  }
  const names = await nameMap(ctx, [...people.map((p) => p.personId), ...updates.map((u) => u.authorId)]);
  const invitedClosed = new Map<string, boolean>();
  const out: ItemView[] = [];
  for (const r of rows) {
    const mine = isNamed(
      people.filter((p) => p.itemId === r.id),
      v.personId,
      gids,
    );
    let visible = v.lead || mine;
    if (!visible && r.meetingId && !r.leadersOnly) {
      const m = mById.get(r.meetingId);
      if (m?.status === 'closed') {
        if (!invitedClosed.has(m.id)) invitedClosed.set(m.id, await isInvited(ctx, tx, m.id, v.personId));
        visible = invitedClosed.get(m.id) === true;
      }
    }
    if (!visible) continue;
    const ups = updates.filter((u) => u.itemId === r.id);
    const m = r.meetingId ? mById.get(r.meetingId) : undefined;
    out.push({
      id: r.id,
      kind: r.kind,
      title: r.title,
      notes: r.notes,
      dueOn: r.dueOn,
      revisitOn: r.revisitOn,
      receiverText: r.receiverText,
      status: r.status,
      doneAt: r.doneAt,
      meetingId: r.meetingId,
      meetingTitle: m?.title ?? null,
      meetingStartsAt: m?.startsAt ?? null,
      topicId: r.topicId,
      leadersOnly: r.leadersOnly,
      createdAt: r.createdAt,
      people: people
        .filter((p) => p.itemId === r.id)
        .map((p) => ({
          kind: p.groupId ? ('group' as const) : ('person' as const),
          id: (p.groupId ?? p.personId) as string,
          name: p.groupId ? (groupNames.get(p.groupId) ?? 'Group') : (names.get(p.personId as string) ?? 'Someone'),
          role: p.role,
        })),
      latestUpdate: ups[0] ? { body: ups[0].body, authorName: names.get(ups[0].authorId) ?? 'Someone', createdAt: ups[0].createdAt } : null,
      updatesCount: ups.length,
      mine,
    });
  }
  return out;
}

/** May this viewer change this item's state (done, update, change date)? Leaders, shepherds and people named on it. */
export async function canActOnItem(ctx: ModuleContext, tx: Db, v: Viewer, itemId: string, personId = v.personId): Promise<ItemRow> {
  const [row] = await tx.select().from(item).where(eq(item.id, itemId));
  if (!row) throw new ORPCError('NOT_FOUND', { message: 'Item not found' });
  if (v.lead) return row;
  const people = await tx.select().from(itemPerson).where(eq(itemPerson.itemId, itemId));
  const gids = await groupIdsOf(ctx, personId);
  if (!isNamed(people, personId, gids)) throw new ORPCError('NOT_FOUND', { message: 'Item not found' });
  return row;
}

/** The person ids named on an item, groups resolved. */
export async function itemPeopleIds(ctx: ModuleContext, tx: Db, itemId: string, roles: readonly string[] = ACTOR_ROLES): Promise<string[]> {
  const rows = await tx.select().from(itemPerson).where(eq(itemPerson.itemId, itemId));
  const sel = rows.filter((r) => roles.includes(r.role));
  const ids = new Set(sel.flatMap((r) => (r.personId ? [r.personId] : [])));
  for (const p of await membersOfGroups(
    ctx,
    sel.flatMap((r) => (r.groupId ? [r.groupId] : [])),
  ))
    ids.add(p);
  return activeOnly(ctx, [...ids]);
}

export async function writeItemPeople(
  ctx: ModuleContext,
  tx: Db,
  itemId: string,
  people: { kind: 'person' | 'group'; id: string; role: 'owner' | 'communicator' | 'receiver' }[],
) {
  await tx.delete(itemPerson).where(eq(itemPerson.itemId, itemId));
  if (!people.length) return;
  await tx.insert(itemPerson).values(
    people.map((p) => ({
      communityId: ctx.communityId,
      itemId,
      personId: p.kind === 'person' ? p.id : null,
      groupId: p.kind === 'group' ? p.id : null,
      role: p.role,
    })),
  );
}
