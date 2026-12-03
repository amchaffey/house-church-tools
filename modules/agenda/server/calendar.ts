import type { ModuleContext } from '@hct/kernel-sdk';
import { and, gte, lte } from '@hct/kernel-sdk/db';
import { inviteesOf } from './access.ts';
import { meeting } from './schema.ts';

/** Provider of calendar.events: every Agenda meeting in range, with invitees' login emails. */
export async function calendarEvents(input: { range: { from: Date; to: Date } }, ctx: ModuleContext) {
  const rows = await ctx.tx((tx) =>
    tx
      .select()
      .from(meeting)
      .where(and(gte(meeting.startsAt, input.range.from), lte(meeting.startsAt, input.range.to))),
  );
  const out = [];
  for (const m of rows) {
    const ids = await ctx.tx((tx) => inviteesOf(ctx, tx, m.id));
    const people = ids.length ? await ctx.directory.getPeople(ids) : [];
    const emails = [...new Set(people.flatMap((p) => (p.email ? [p.email.toLowerCase()] : [])))];
    out.push({
      key: `agenda:meeting:${m.id}`,
      title: m.title,
      starts_at: m.startsAt,
      ends_at: new Date(m.startsAt.getTime() + 2 * 3600_000),
      location: m.place || null,
      description: 'Leader meeting. Topics, agenda and outbox are in the Agenda tool.',
      attendeeEmails: emails,
      cancelled: m.status === 'cancelled',
    });
  }
  return out;
}
