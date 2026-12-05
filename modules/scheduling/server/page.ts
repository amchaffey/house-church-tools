import type { ModuleContext } from '@hct/kernel-sdk';
import { ensureTypes, needFor, personName } from './data.ts';
import { fmtDay, myHouseholdIds, needOverrides, publishedFor } from './lib.ts';

/** How many upcoming meetings the Schedule & Childcare bubble shows. */
export const PAGE_MEETINGS = 8;
/** Order of the rows under each meeting: teaching, host, worship, childcare, then any schedule you add. */
const ORDER = ['teaching', 'hosting', 'worship', 'childcare'];

const upcoming = (ctx: ModuleContext) =>
  ctx.meetings.list({ from: new Date(ctx.now().getTime() - 6 * 3_600_000), limit: PAGE_MEETINGS, includeCancelled: false });

/**
 * The house church page has one Schedule & Childcare button while any schedule is published for an upcoming meeting.
 * Idempotent: called from the sweep and after anything that changes published assignments.
 */
export async function syncSchedulePage(ctx: ModuleContext): Promise<void> {
  const meetings = await upcoming(ctx);
  const published = await publishedFor(
    ctx,
    meetings.map((m) => m.id),
  );
  if (published.length === 0) {
    await ctx.page.unpublish('schedule');
    return;
  }
  await ctx.page.publish({
    key: 'schedule',
    kind: 'schedule',
    title: 'Schedule & Childcare',
    subtitle: 'Who is doing what',
    section: 'always',
  });
}

export interface PageSlot {
  name: string;
  you: boolean;
  /** Set on the viewer's own slots (the "Can't make it" button) while the meeting is still ahead. */
  assignmentId: string | null;
}
export interface PageMeeting {
  id: string;
  startsAt: Date;
  day: string;
  title: string | null;
  rows: { key: string; label: string; hue: string; slots: PageSlot[] }[];
}

/** The next meetings with who does what. `viewerId` marks the viewer's own slots (their own, or their household's). */
export async function scheduleView(ctx: ModuleContext, viewerId: string | null): Promise<PageMeeting[]> {
  const [types, meetings, { timezone }] = await Promise.all([ensureTypes(ctx), upcoming(ctx), ctx.community()]);
  const ids = meetings.map((m) => m.id);
  const rows = await publishedFor(ctx, ids);
  const overrides = await needOverrides(ctx, ids);
  const households = await ctx.directory.listHouseholds();
  const people = new Map(
    (await ctx.directory.getPeople([...new Set(rows.flatMap((r) => (r.personId ? [r.personId] : [])))])).map((p) => [p.id, p] as const),
  );
  const mine = new Set(viewerId ? await myHouseholdIds(ctx, viewerId) : []);
  const sorted = [...types].sort((a, b) => {
    const ia = ORDER.indexOf(a.key);
    const ib = ORDER.indexOf(b.key);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.position - b.position;
  });
  const now = ctx.now().getTime();
  return meetings.map((m) => ({
    id: m.id,
    startsAt: m.startsAt,
    day: fmtDay(m.startsAt, timezone),
    title: m.title ?? null,
    rows: sorted
      .filter((type) => needFor(type, m, overrides).needed)
      .map((type) => ({
        key: type.key,
        label: type.name,
        hue: type.hue,
        slots: rows
          .filter((r) => r.meetingId === m.id && r.scheduleTypeId === type.id)
          .sort((a, b) => a.slot - b.slot)
          .map((r) => {
            const you = !!viewerId && (r.personId === viewerId || (!!r.householdId && mine.has(r.householdId)));
            const person = r.personId ? people.get(r.personId) : undefined;
            const name = person ? personName(ctx, person) : (households.find((h) => h.id === r.householdId)?.name ?? 'Someone');
            return { name, you, assignmentId: you && m.startsAt.getTime() > now ? r.id : null };
          }),
      })),
  }));
}

/** "You: Teaching on Dec 18" for the button, or null when the viewer has no upcoming turn. */
export function youLine(meetings: PageMeeting[]): string | null {
  for (const m of meetings)
    for (const row of m.rows) if (row.slots.some((s) => s.you)) return `You: ${row.label} on ${m.day.replace(/^\w+, /, '')}`;
  return null;
}
