import type { Db, ModuleContext } from '@hct/kernel-sdk';
import { and, eq } from '@hct/kernel-sdk/db';
import type { Meeting } from './access.ts';
import { emailLog } from './schema.ts';

export const fmtWhen = (d: Date, tz: string) =>
  `${new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long', month: 'long', day: 'numeric' }).format(d)} at ${new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(d)}`;

export const fmtDay = (day: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(
    new Date(`${day}T12:00:00Z`),
  );

export function meetingBase(m: Meeting, tz: string) {
  return {
    meetingId: m.id,
    meeting_title: m.title,
    when: fmtWhen(m.startsAt, tz),
    place: m.place,
    path: `/agenda/meetings/${m.id}`,
  };
}

/**
 * Send an email at most once per (template, recipient, subject id, date). The log row is written first;
 * when the send fails the row is removed so the next sweep retries.
 */
export async function sendOnce(
  ctx: ModuleContext,
  a: { template: string; recipientId: string; subjectId: string; day: string; props: unknown },
): Promise<boolean> {
  const inserted = await ctx.tx((tx) =>
    tx
      .insert(emailLog)
      .values({ communityId: ctx.communityId, template: a.template, recipientId: a.recipientId, subjectId: a.subjectId, day: a.day })
      .onConflictDoNothing()
      .returning({ id: emailLog.id }),
  );
  if (!inserted.length) return false;
  try {
    const res = await ctx.notify.send(a.template, { personId: a.recipientId }, a.props);
    if (res.some((r) => r.status === 'failed')) throw new Error('send failed');
  } catch (e) {
    ctx.log.warn('agenda email failed', a.template, String(e));
    await ctx.tx((tx: Db) => tx.delete(emailLog).where(and(eq(emailLog.id, inserted[0]!.id), eq(emailLog.communityId, ctx.communityId))));
    return false;
  }
  return true;
}
