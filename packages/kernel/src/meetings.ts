import type { MeetingSummary } from '@hct/contracts';
import type { Db, MeetingsService, NotifyService } from '@hct/kernel-sdk';
import { and, asc, community, eq, gt, gte, isNotNull, listItem, lte, meeting, ne, person, isNull } from '@hct/kernel-sdk/db';
import { churchTimezone } from './church.ts';

const map = (r: typeof meeting.$inferSelect): MeetingSummary => ({
  id: r.id,
  communityId: r.communityId,
  startsAt: r.startsAt,
  endsAt: r.endsAt,
  status: r.status,
  kind: r.kind,
  title: r.title,
  location: r.location,
  note: r.note,
});

export function createMeetings(db: Db, communityId: string, notify: () => NotifyService): MeetingsService {
  const svc: MeetingsService = {
    async get(id) {
      const [r] = await db
        .select()
        .from(meeting)
        .where(and(eq(meeting.id, id), eq(meeting.communityId, communityId)));
      return r ? map(r) : null;
    },
    async list(o = {}) {
      const conds = [eq(meeting.communityId, communityId)];
      if (o.from) conds.push(gte(meeting.startsAt, o.from));
      if (o.to) conds.push(lte(meeting.startsAt, o.to));
      if (!o.includeCancelled) conds.push(ne(meeting.status, 'cancelled'));
      return (
        await db
          .select()
          .from(meeting)
          .where(and(...conds))
          .orderBy(asc(meeting.startsAt))
          .limit(o.limit ?? 200)
      ).map(map);
    },
    async next() {
      const [r] = await db
        .select()
        .from(meeting)
        .where(and(eq(meeting.communityId, communityId), ne(meeting.status, 'cancelled'), gte(meeting.endsAt, new Date())))
        .orderBy(asc(meeting.startsAt))
        .limit(1);
      return r ? map(r) : null;
    },
    async update(id, patch) {
      const [r] = await db
        .update(meeting)
        .set(patch)
        .where(and(eq(meeting.id, id), eq(meeting.communityId, communityId)))
        .returning();
      if (!r) throw new Error('Meeting not found');
      return map(r);
    },
    async cancel(id, opts = {}) {
      const [r] = await db
        .update(meeting)
        .set({ status: 'cancelled', ...(opts.note ? { note: opts.note } : {}) })
        .where(and(eq(meeting.id, id), eq(meeting.communityId, communityId)))
        .returning();
      if (!r) throw new Error('Meeting not found');
      if (opts.notify !== false) {
        const people = await db
          .select({ id: person.id })
          .from(person)
          .where(and(eq(person.communityId, communityId), isNull(person.archivedAt)));
        await notify().send(
          'meetings.cancelled',
          people.map((p) => ({ personId: p.id })),
          { meetingId: id, startsAt: r.startsAt.toISOString(), note: opts.note ?? r.note ?? '' },
        );
      }
      return map(r);
    },
    async uncancel(id) {
      return svc.update(id, {}).then(async () => {
        const [r] = await db
          .update(meeting)
          .set({ status: 'planned' })
          .where(and(eq(meeting.id, id), eq(meeting.communityId, communityId)))
          .returning();
        return map(r!);
      });
    },
    async kinds() {
      const rows = await db
        .select()
        .from(listItem)
        .where(and(eq(listItem.communityId, communityId), eq(listItem.list, 'meeting_kind'), eq(listItem.archived, false)))
        .orderBy(asc(listItem.position));
      return rows.map((r) => ({ key: r.key, label: r.label }));
    },
  };
  return svc;
}

/** UTC instant for a wall-clock time in an IANA time zone. */
export function zonedToUtc(y: number, m: number, d: number, hh: number, mm: number, tz: string): Date {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  });
  const offsetAt = (t: number) => {
    const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!) - t;
  };
  let t = guess - offsetAt(guess);
  t = guess - offsetAt(t);
  return new Date(t);
}

/** Pure: the meeting start/end instants for the next `weeks` weeks from `now`, per the community pattern. */
export function planMeetings(
  c: {
    timezone: string;
    meetingWeekday: number;
    startTime: string;
    endTime: string;
    everyNWeeks: number;
    patternStart: string | null;
  },
  now: Date,
  weeks = 8,
): { startsAt: Date; endsAt: Date; patternDate: string }[] {
  const [sh = 18, sm = 30] = c.startTime.split(':').map(Number);
  const [eh = 21, em = 30] = c.endTime.split(':').map(Number);
  const anchor = c.patternStart ? new Date(`${c.patternStart}T00:00:00Z`) : null;
  const out: { startsAt: Date; endsAt: Date; patternDate: string }[] = [];
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  for (let i = 0; i < weeks * 7; i++) {
    const day = new Date(today.getTime() + i * 86400000);
    if (day.getUTCDay() !== c.meetingWeekday) continue;
    if (anchor) {
      if (day < anchor) continue;
      const wk = Math.round((day.getTime() - anchor.getTime()) / (7 * 86400000));
      if (wk % Math.max(1, c.everyNWeeks) !== 0) continue;
    }
    const y = day.getUTCFullYear(),
      m = day.getUTCMonth() + 1,
      d = day.getUTCDate();
    const startsAt = zonedToUtc(y, m, d, sh, sm, c.timezone);
    const endsAt = zonedToUtc(y, m, d, eh, em, c.timezone);
    const patternDate = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (endsAt > now) out.push({ startsAt, endsAt, patternDate });
  }
  return out;
}

/**
 * Idempotent sweep: create the upcoming meetings for one community. Each planned slot is keyed by its pattern date
 * (`pattern_date`), so a meeting that was moved or cancelled is never recreated at its original date.
 */
export async function ensureUpcomingMeetings(db: Db, communityId: string, now: Date, weeks = 8): Promise<number> {
  const [c] = await db.select().from(community).where(eq(community.id, communityId));
  if (!c || c.archivedAt) return 0;
  const planned = planMeetings({ ...c, timezone: await churchTimezone(db) }, now, weeks);
  if (!planned.length) return 0;
  const res = await db
    .insert(meeting)
    .values(planned.map((p) => ({ communityId, ...p, kind: 'regular' })))
    .onConflictDoNothing() // either unique key: same start, or same pattern date (moved meeting)
    .returning({ id: meeting.id });
  return res.length;
}

/** A house church's meeting pattern plus the church time zone it is read in. */
export type MeetingPattern = Pick<
  typeof community.$inferSelect,
  'meetingWeekday' | 'startTime' | 'endTime' | 'everyNWeeks' | 'patternStart'
> & { timezone: string };
export const patternChanged = (a: MeetingPattern, b: MeetingPattern) =>
  a.timezone !== b.timezone ||
  a.meetingWeekday !== b.meetingWeekday ||
  a.startTime !== b.startTime ||
  a.endTime !== b.endTime ||
  a.everyNWeeks !== b.everyNWeeks ||
  a.patternStart !== b.patternStart;

/** The first date on or after `now` (UTC calendar day) that falls on `weekday`, as YYYY-MM-DD: the anchor for every-N-weeks. */
export function nextWeekdayDate(weekday: number, now: Date): string {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const ahead = (weekday - new Date(today).getUTCDay() + 7) % 7;
  return new Date(today + ahead * 86400000).toISOString().slice(0, 10);
}

/**
 * After the pattern changed: cancel the future meetings the sweep created from the OLD pattern that nobody has touched
 * (still at their original time, no title/location/note, regular kind) and that the new pattern no longer plans.
 * No emails. Their pattern date is cleared so a new slot on that date can be created. Then plan the new pattern.
 */
export async function replanAfterPatternChange(db: Db, communityId: string, before: MeetingPattern, now: Date, weeks = 8) {
  const [c] = await db.select().from(community).where(eq(community.id, communityId));
  if (!c) return;
  const keep = new Set(planMeetings({ ...c, timezone: await churchTimezone(db) }, now, weeks).map((p) => p.startsAt.getTime()));
  const future = await db
    .select()
    .from(meeting)
    .where(
      and(eq(meeting.communityId, communityId), eq(meeting.status, 'planned'), gt(meeting.startsAt, now), isNotNull(meeting.patternDate)),
    );
  for (const m of future) {
    const [y, mo, d] = m.patternDate!.split('-').map(Number);
    const [sh = 18, sm = 30] = before.startTime.split(':').map(Number);
    const original = zonedToUtc(y!, mo!, d!, sh, sm, before.timezone).getTime();
    const untouched = m.startsAt.getTime() === original && !m.title && !m.location && !m.note && m.kind === 'regular';
    if (!untouched || keep.has(m.startsAt.getTime())) continue;
    await db.update(meeting).set({ status: 'cancelled', patternDate: null }).where(eq(meeting.id, m.id));
  }
  await ensureUpcomingMeetings(db, communityId, now, weeks);
}
