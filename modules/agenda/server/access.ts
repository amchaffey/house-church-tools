import { type AuthedContext, type Db, type ModuleContext, ORPCError } from '@hct/kernel-sdk';
import { and, eq, inArray, or } from '@hct/kernel-sdk/db';
import { invite, meeting } from './schema.ts';

export type Meeting = typeof meeting.$inferSelect;

export interface Viewer {
  personId: string;
  /** agenda.lead or agenda.manage: sees every meeting, notes and leaders-only topics */
  lead: boolean;
  /** agenda.manage (Shepherds, Admins) */
  manage: boolean;
}

export async function viewerOf(ctx: AuthedContext): Promise<Viewer> {
  const manage = await ctx.can('agenda.manage');
  const lead = manage || (await ctx.can('agenda.lead'));
  return { personId: ctx.user.personId, lead, manage };
}

export function requireLead(v: Viewer) {
  if (!v.lead) throw new ORPCError('FORBIDDEN', { message: 'Only the leader team can do this' });
}
export function requireManage(v: Viewer) {
  if (!v.manage) throw new ORPCError('FORBIDDEN', { message: 'Only shepherds can do this' });
}

/* ---------- groups (kernel directory) ---------- */

export const listGroups = (ctx: ModuleContext) => ctx.directory.listGroups({ includeEveryone: true });
export const groupIdsOf = (ctx: ModuleContext, personId: string) => ctx.directory.groupsOf(personId);
/** Active people in the given groups (Everyone = all active people). */
export const membersOfGroups = (ctx: ModuleContext, groupIds: string[]) => ctx.directory.groupMembers(groupIds);

/* ---------- invitees ---------- */

export async function inviteesOf(ctx: ModuleContext, tx: Db, meetingId: string): Promise<string[]> {
  const rows = await tx.select().from(invite).where(eq(invite.meetingId, meetingId));
  const ids = new Set<string>(rows.flatMap((r) => (r.personId ? [r.personId] : [])));
  const groupIds = rows.flatMap((r) => (r.groupId ? [r.groupId] : []));
  for (const p of await membersOfGroups(ctx, groupIds)) ids.add(p);
  return activeOnly(ctx, [...ids]);
}

export async function isInvited(ctx: ModuleContext, tx: Db, meetingId: string, personId: string): Promise<boolean> {
  const gids = await groupIdsOf(ctx, personId);
  const hit = await tx
    .select({ id: invite.id })
    .from(invite)
    .where(
      and(
        eq(invite.meetingId, meetingId),
        gids.length ? or(eq(invite.personId, personId), inArray(invite.groupId, gids)) : eq(invite.personId, personId),
      ),
    )
    .limit(1);
  return hit.length > 0;
}

/** Load a meeting the viewer may see (leaders: all; others: invited). Otherwise NOT_FOUND. */
export async function loadMeeting(ctx: ModuleContext, tx: Db, v: Viewer, id: string): Promise<Meeting> {
  const [m] = await tx.select().from(meeting).where(eq(meeting.id, id));
  if (!m || (!v.lead && !(await isInvited(ctx, tx, id, v.personId)))) throw new ORPCError('NOT_FOUND', { message: 'Meeting not found' });
  return m;
}

export async function nameMap(ctx: ModuleContext, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.filter((x): x is string => !!x))];
  const people = uniq.length ? await ctx.directory.getPeople(uniq) : [];
  return new Map(people.map((p) => [p.id, ctx.directory.displayName(p)]));
}

/** People who hold a permission (small house churches: check the directory one by one). */
export async function peopleWith(ctx: ModuleContext, permissions: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const p of await ctx.directory.listPeople({ limit: 5000 })) {
    for (const perm of permissions) {
      if (await ctx.personCan(p.id, perm)) {
        out.push(p.id);
        break;
      }
    }
  }
  return out;
}

/* ---------- dates (house church time zone) ---------- */

export const addDays = (day: string, n: number): string => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const dayOf = (d: Date, tz: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
export const hourOf = (d: Date, tz: string): number =>
  Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hour12: false }).format(d)) % 24;
export const daysBetween = (a: string, b: string): number =>
  Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);

/** Drop archived (and unknown) people. */
export async function activeOnly(ctx: ModuleContext, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  return (await ctx.directory.getPeople(ids)).filter((p) => !p.archivedAt).map((p) => p.id);
}
