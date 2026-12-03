import type { ModuleContext } from '@hct/kernel-sdk';
import { and, eq, inArray, isNull, lte, or } from '@hct/kernel-sdk/db';
import type { ReminderProps } from './emails.tsx';
import { askedAgo, subjectLine, todayIn } from './schedule.ts';
import { listEntry, reminder } from './schema.ts';
import { computeNext, nextBatch, openRequestsFor, toReminderInput } from './service.ts';

/**
 * Idempotent: sends to every user whose next_send_at has passed, then moves next_send_at forward in the
 * community time zone. The move is a compare-and-set on the old next_send_at, so two overlapping sweeps send once.
 * Returns the number of emails sent (for tests).
 */
export async function sendDueReminders(ctx: ModuleContext, now: Date): Promise<number> {
  const due = await ctx.tx((tx) =>
    tx
      .select()
      .from(reminder)
      .where(
        and(
          eq(reminder.communityId, ctx.communityId),
          eq(reminder.paused, false),
          or(isNull(reminder.nextSendAt), lte(reminder.nextSendAt, now)),
        ),
      ),
  );
  const { timezone } = await ctx.community();
  const today = todayIn(timezone, now);
  let sent = 0;
  for (const row of due) {
    try {
      const input = toReminderInput(row);
      // owners who left, were archived, lost access or have no email get nothing, and no further schedule
      const owner = await ctx.directory.getPerson(row.ownerId);
      if (!owner || owner.archivedAt || !owner.email || !(await ctx.personCan(row.ownerId, 'prayer.access'))) {
        await ctx.tx((tx) =>
          tx
            .update(reminder)
            .set({ nextSendAt: null })
            .where(and(eq(reminder.communityId, ctx.communityId), eq(reminder.ownerId, row.ownerId))),
        );
        continue;
      }
      const next = await computeNext(ctx, input, now);
      // claim this (owner, next_send_at); lose the race and somebody else sends it
      const claimed = await ctx.tx((tx) =>
        tx
          .update(reminder)
          .set({ nextSendAt: next })
          .where(
            and(eq(reminder.ownerId, row.ownerId), row.nextSendAt ? eq(reminder.nextSendAt, row.nextSendAt) : isNull(reminder.nextSendAt)),
          )
          .returning({ ownerId: reminder.ownerId }),
      );
      if (!claimed.length || !row.nextSendAt) continue; // never-scheduled rows only get their first time set
      const batch = await nextBatch(ctx, row.ownerId, row.perEmail);
      if (!batch.length) continue; // empty list sends nothing
      const ids = batch.map((b) => b.personId);
      const [people, households, open] = await Promise.all([
        ctx.directory.getPeople(ids),
        ctx.directory.listHouseholds(),
        openRequestsFor(ctx, ids),
      ]);
      const hh = new Map<string, { id: string; name: string }>();
      for (const h of households) for (const m of h.members) hh.set(m.personId, { id: h.id, name: h.name });
      const ordered = ids.flatMap((id) => people.find((p) => p.id === id) ?? []);
      if (!ordered.length) continue;
      const blocks: ReminderProps['people'] = [];
      for (const p of ordered) {
        const sections = await ctx.capabilities.callAll('profile.summary', { personId: p.id, viewerId: row.ownerId, context: 'prayer' });
        blocks.push({
          name: ctx.directory.displayName(p),
          household: hh.get(p.id)?.name ?? null,
          path: `/prayer/p/${p.id}`,
          requests: open.filter((r) => r.personId === p.id).map((r) => ({ body: r.body, ago: askedAgo(r.askedOn, today) })),
          // sensitive sections and our own never go into email
          sections: sections
            .filter((s) => !s.sensitive && s.module !== 'prayer' && s.items.length)
            .map((s) => ({
              title: s.title,
              items: s.items.map((i) => ({ label: i.label, text: i.text })),
            })),
        });
      }
      const pause = ctx.links.create({ action: 'pause', personId: row.ownerId });
      const results = await ctx.notify.send('prayer.reminder', { personId: row.ownerId }, {
        subjectLine: subjectLine(
          ordered.map((p) => ({ firstName: p.firstName, lastName: p.lastName, householdId: hh.get(p.id)?.id ?? null })),
        ),
        people: blocks,
        settingsPath: '/prayer/settings',
        pauseUrl: pause.url,
      } satisfies ReminderProps);
      if (results.some((r) => r.status === 'failed')) {
        // put the slot back so the next sweep retries it
        await ctx.tx((tx) =>
          tx
            .update(reminder)
            .set({ nextSendAt: row.nextSendAt })
            .where(
              and(
                eq(reminder.communityId, ctx.communityId),
                eq(reminder.ownerId, row.ownerId),
                next ? eq(reminder.nextSendAt, next) : isNull(reminder.nextSendAt),
              ),
            ),
        );
        continue;
      }
      if (!results.some((r) => r.status === 'sent' || r.status === 'console')) continue;
      sent++;
      await ctx.tx((tx) =>
        tx
          .update(listEntry)
          .set({ lastEmailedAt: now })
          .where(and(eq(listEntry.communityId, ctx.communityId), eq(listEntry.ownerId, row.ownerId), inArray(listEntry.personId, ids))),
      );
    } catch (e) {
      ctx.log.error('prayer reminder failed for', row.ownerId, e);
    }
  }
  return sent;
}
