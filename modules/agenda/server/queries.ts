import type { Db, ModuleContext } from '@hct/kernel-sdk';
import { and, desc, eq, inArray, or } from '@hct/kernel-sdk/db';
import { type Viewer, groupIdsOf } from './access.ts';
import { type ItemRow, viewItems } from './items.ts';
import { item, itemPerson } from './schema.ts';

/** Open items the viewer is named on (directly or via a group). */
export async function myOpenItems(ctx: ModuleContext, tx: Db, v: Viewer): Promise<ItemRow[]> {
  const gids = await groupIdsOf(ctx, v.personId);
  const named = await tx
    .select({ id: itemPerson.itemId })
    .from(itemPerson)
    .where(
      and(
        inArray(itemPerson.role, ['owner', 'communicator']),
        gids.length ? or(eq(itemPerson.personId, v.personId), inArray(itemPerson.groupId, gids)) : eq(itemPerson.personId, v.personId),
      ),
    );
  const ids = [...new Set(named.map((n) => n.id))];
  if (!ids.length) return [];
  return tx
    .select()
    .from(item)
    .where(and(eq(item.status, 'open'), inArray(item.id, ids)))
    .orderBy(desc(item.createdAt));
}

export const effectiveDate = (r: { dueOn: string | null; revisitOn: string | null }) => r.dueOn ?? r.revisitOn;

/** My open items due on or before `until` (overdue included). */
export async function dueSoonCount(ctx: ModuleContext, tx: Db, v: Viewer, until: string, _today: string) {
  const rows = await myOpenItems(ctx, tx, v);
  return rows.filter((r) => {
    const d = effectiveDate(r);
    return d !== null && d <= until;
  }).length;
}

export async function myOpenItemViews(ctx: ModuleContext, tx: Db, v: Viewer) {
  const views = await viewItems(ctx, tx, v, await myOpenItems(ctx, tx, v));
  return views.sort((a, b) => (effectiveDate(a) ?? '9999').localeCompare(effectiveDate(b) ?? '9999'));
}
