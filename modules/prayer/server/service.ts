import type { ModuleContext } from '@hct/kernel-sdk';
import { and, desc, eq, inArray, sql } from '@hct/kernel-sdk/db';
import { DEFAULT_REMINDER, type ReminderInput } from '../shared/index.ts';
import { type RotationEntry, nextSendAt, rotate } from './schedule.ts';
import { listEntry, reminder, request } from './schema.ts';

export type ReminderRow = typeof reminder.$inferSelect;

const hhmm = (t: string) => t.slice(0, 5);

export function toReminderInput(r: ReminderRow): ReminderInput {
  return { weekdays: r.weekdays, sendTime: hhmm(r.sendTime), perEmail: r.perEmail, paused: r.paused };
}

export async function computeNext(ctx: ModuleContext, input: ReminderInput, after: Date): Promise<Date | null> {
  if (input.paused) return null;
  const { timezone } = await ctx.community();
  return nextSendAt({ weekdays: input.weekdays, sendTime: input.sendTime, timeZone: timezone }, after);
}

/** Save a user's reminder settings (creating the row) and recompute next_send_at. */
export async function saveReminder(ctx: ModuleContext, ownerId: string, input: ReminderInput): Promise<ReminderRow> {
  const existing = await getReminder(ctx, ownerId);
  let next = await computeNext(ctx, input, ctx.now());
  // unchanged schedule and a send already due: keep it so saving the form does not skip the pending email
  if (existing?.nextSendAt && existing.nextSendAt <= ctx.now() && !input.paused && !existing.paused) {
    const same = existing.weekdays === input.weekdays && hhmm(existing.sendTime) === input.sendTime;
    if (same) next = existing.nextSendAt;
  }
  const values = { weekdays: input.weekdays, sendTime: input.sendTime, perEmail: input.perEmail, paused: input.paused, nextSendAt: next };
  return ctx.tx(async (tx) => {
    const [row] = await tx
      .insert(reminder)
      .values({ communityId: ctx.communityId, ownerId, ...values })
      .onConflictDoUpdate({ target: reminder.ownerId, set: values })
      .returning();
    return row!;
  });
}

/** The user's reminder row, or null when they never set one up. */
export async function getReminder(ctx: ModuleContext, ownerId: string): Promise<ReminderRow | null> {
  const [row] = await ctx.tx((tx) =>
    tx
      .select()
      .from(reminder)
      .where(and(eq(reminder.communityId, ctx.communityId), eq(reminder.ownerId, ownerId))),
  );
  return row ?? null;
}

/** Creates the default reminder when none exists (the first time someone adds a person to their list). */
export async function ensureReminder(ctx: ModuleContext, ownerId: string): Promise<ReminderRow> {
  const existing = await getReminder(ctx, ownerId);
  if (existing) return existing;
  const s = await ctx.settings.get<{ defaultPerEmail: number }>();
  return saveReminder(ctx, ownerId, { ...DEFAULT_REMINDER, perEmail: s.defaultPerEmail ?? DEFAULT_REMINDER.perEmail });
}

/** The owner's list as rotation entries (newest open request date included for tie-breaks). */
export async function rotationEntries(ctx: ModuleContext, ownerId: string): Promise<RotationEntry[]> {
  return ctx.tx(async (tx) => {
    const entries = await tx
      .select()
      .from(listEntry)
      .where(and(eq(listEntry.communityId, ctx.communityId), eq(listEntry.ownerId, ownerId)));
    if (!entries.length) return [];
    const newest = await tx
      .select({ personId: request.personId, newest: sql<string | null>`max(${request.askedOn})` })
      .from(request)
      .where(
        and(
          eq(request.status, 'open'),
          inArray(
            request.personId,
            entries.map((e) => e.personId),
          ),
        ),
      )
      .groupBy(request.personId);
    const m = new Map(newest.map((n) => [n.personId, n.newest]));
    return entries.map((e) => ({ personId: e.personId, lastEmailedAt: e.lastEmailedAt, newestOpenAskedOn: m.get(e.personId) ?? null }));
  });
}

export async function nextBatch(ctx: ModuleContext, ownerId: string, perEmail: number | null) {
  return rotate(await rotationEntries(ctx, ownerId), perEmail);
}

export async function openRequestsFor(ctx: ModuleContext, personIds: string[]) {
  if (!personIds.length) return [];
  return ctx.tx((tx) =>
    tx
      .select()
      .from(request)
      .where(and(eq(request.communityId, ctx.communityId), eq(request.status, 'open'), inArray(request.personId, personIds)))
      .orderBy(desc(request.askedOn), desc(request.createdAt)),
  );
}
