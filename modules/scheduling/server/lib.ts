import type { Household, ModuleContext, Recipient } from '@hct/kernel-sdk';
import { eq, inArray } from '@hct/kernel-sdk/db';
import { type AssignmentRow, type TypeRow, assigneeIdOf, currentRows } from './data.ts';
import * as t from './schema.ts';

export const appUrl = () => (process.env.APP_URL ?? 'http://localhost:5173').replace(/\/$/, '');

export const fmtDay = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(d);

/** People who may coordinate a schedule (hold the scoped permission, or an unscoped one). */
export async function coordinatorsOf(ctx: ModuleContext, scheduleKey: string) {
  const people = await ctx.directory.listPeople({});
  const out = [];
  for (const p of people) if (p.email && (await ctx.personCan(p.id, 'scheduling.schedule.manage', scheduleKey))) out.push(p);
  return out;
}

/** The people to email for an assignee id of this type (a person, or a household's adults with an email). */
export async function peopleFor(ctx: ModuleContext, type: Pick<TypeRow, 'assigneeKind'>, assigneeId: string, households?: Household[]) {
  if (type.assigneeKind === 'person') {
    const p = await ctx.directory.getPerson(assigneeId);
    return p ? [p] : [];
  }
  const h = households ? households.find((x) => x.id === assigneeId) : await ctx.directory.getHousehold(assigneeId);
  const people = h ? await ctx.directory.getPeople(h.members.filter((m) => m.role === 'adult').map((m) => m.personId)) : [];
  return people.filter((p) => p.email);
}

export const toRecipient = (p: { id: string }): Recipient => ({ personId: p.id });

/** Ids of the households the person belongs to. */
export async function myHouseholdIds(ctx: ModuleContext, personId: string) {
  const h = await ctx.directory.householdOfPerson(personId);
  return h ? [h.id] : [];
}

/** Published current rows for some meetings (draft never shows outside the board). */
export async function publishedFor(ctx: ModuleContext, meetingIds: string[]) {
  if (!meetingIds.length) return [] as AssignmentRow[];
  return ctx.tx((tx) =>
    tx
      .select()
      .from(t.assignment)
      .where(inArray(t.assignment.meetingId, meetingIds))
      .then((r) => r.filter((x) => x.state === 'published')),
  );
}

export { assigneeIdOf, currentRows, eq };

/** Per-meeting "Needs" overrides, keyed `${meetingId}|${scheduleTypeId}` (what needFor reads). */
export async function needOverrides(ctx: ModuleContext, meetingIds: string[]) {
  if (!meetingIds.length) return new Map<string, boolean>();
  const rows = await ctx.tx((tx) => tx.select().from(t.meetingNeed).where(inArray(t.meetingNeed.meetingId, meetingIds)));
  return new Map(rows.map((n) => [`${n.meetingId}|${n.scheduleTypeId}`, n.needed] as const));
}
