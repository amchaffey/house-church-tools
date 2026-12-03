import type { Household, ModuleContext } from '@hct/kernel-sdk';
import type { MealsSettings } from '../shared/index.ts';

export const appUrl = () => (process.env.APP_URL ?? 'http://localhost:5173').replace(/\/$/, '');
export const mealPath = (meetingId: string) => `/meals/meeting/${meetingId}`;

export const fmtDay = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(d);

/** Local calendar date parts in a time zone. */
export function localDate(d: Date, tz: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric' })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day) };
}

/** The UTC instant at `hour`:00 local on a local calendar date. */
export function zonedTime(y: number, m: number, d: number, hour: number, tz: string): Date {
  const guess = Date.UTC(y, m - 1, d, hour);
  const asLocal = new Date(new Date(guess).toLocaleString('en-US', { timeZone: tz }));
  const asUtc = new Date(new Date(guess).toLocaleString('en-US', { timeZone: 'UTC' }));
  return new Date(guess - (asLocal.getTime() - asUtc.getTime()));
}

/** The most recent `weekday` (0 = Sunday) on or before the meeting's local date, at `hour` local. */
export function sendTime(meetingStart: Date, weekday: number, hour: number, tz: string): Date {
  const { y, m, d } = localDate(meetingStart, tz);
  const base = new Date(Date.UTC(y, m - 1, d));
  const back = (base.getUTCDay() - weekday + 7) % 7;
  base.setUTCDate(base.getUTCDate() - back);
  return zonedTime(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), hour, tz);
}

export const hasMeal = (s: MealsSettings, kind: string) => s.mealKinds.includes(kind);
export const hasCommunion = (s: MealsSettings, kind: string) => s.communionKinds.includes(kind);

/** The hosting household (or person) of a meeting, from Scheduling's capability. Null when nobody provides it. */
export async function hostOf(ctx: ModuleContext, meetingId: string) {
  const list = await ctx.capabilities.call('meeting.assignments', { meetingId });
  const a = list?.find((x) => x.scheduleKey === 'hosting');
  if (!a) return null;
  if (a.assignee.type === 'core.household') {
    const h = await ctx.directory.getHousehold(a.assignee.id);
    return h ? { name: h.name, address: h.address, household: h as Household | null, personId: null as string | null } : null;
  }
  const p = await ctx.directory.getPerson(a.assignee.id);
  const h = p ? await ctx.directory.householdOfPerson(p.id) : null;
  return p
    ? { name: ctx.directory.displayName(p), address: p.address ?? h?.address ?? null, household: h, personId: p.id as string | null }
    : null;
}

export const isHost = (host: Awaited<ReturnType<typeof hostOf>>, personId: string) =>
  !!host && (host.personId === personId || !!host.household?.members.some((m) => m.personId === personId));

/**
 * Should this person get this email in this pass? `logged` is the email log read BEFORE the pass started, so the reminder
 * only goes out after the RSVP email was logged in an earlier pass, and only when its time is later than the RSVP time.
 */
export function shouldSend(a: {
  kind: 'rsvp' | 'reminder';
  now: Date;
  rsvpAt: Date;
  remindAt: Date;
  logged: { kind: string; personId: string }[];
  personId: string;
  answered: boolean;
}) {
  if (a.logged.some((l) => l.kind === a.kind && l.personId === a.personId)) return false;
  if (a.kind === 'rsvp') return a.now >= a.rsvpAt;
  if (a.answered || a.now < a.remindAt || !(a.remindAt > a.rsvpAt)) return false;
  return a.logged.some((l) => l.kind === 'rsvp' && l.personId === a.personId);
}
