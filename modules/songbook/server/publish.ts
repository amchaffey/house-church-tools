import type { ModuleContext } from '@hct/kernel-sdk';
import { ref } from '@hct/contracts';
import { asc, eq, and } from '@hct/kernel-sdk/db';
import { setName } from '../shared/index.ts';
import { setItem, song, songSet } from './schema.ts';

/** The instant a local calendar day starts in a time zone (`day` is YYYY-MM-DD). */
export function startOfLocalDay(day: string, tz: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  const utc = Date.UTC(y!, (m ?? 1) - 1, d ?? 1);
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    const offsetAt = (t: number) => {
      const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]));
      return Date.UTC(p.year!, p.month! - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000;
    };
    // two passes so a day that starts across a daylight saving change still lands on local midnight
    const first = utc - offsetAt(utc);
    return new Date(utc - offsetAt(first));
  } catch {
    return new Date(utc);
  }
}

/** The end of the day after a set's date, in the church time zone (the start of the day after that). */
export function setExpiry(forDate: string, tz: string): Date {
  const [y, m, d] = forDate.split('-').map(Number);
  const next = new Date(Date.UTC(y!, (m ?? 1) - 1, (d ?? 1) + 2)).toISOString().slice(0, 10);
  return startOfLocalDay(next, tz);
}

/** "5 songs · Amazing Grace, 10,000 Reasons +3" */
export function setSubtitle(titles: string[]): string {
  const n = titles.length;
  if (n === 0) return 'No songs yet';
  const shown = titles.slice(0, 2).join(', ');
  return `${n} ${n === 1 ? 'song' : 'songs'} · ${shown}${n > 2 ? ` +${n - 2}` : ''}`;
}

/**
 * Make the house church page match one set: published sets get a button (republished on every edit), others lose it.
 * Idempotent. A set linked to a meeting ends with that meeting; otherwise it ends the day after its date.
 */
export async function syncSetPage(ctx: ModuleContext, setId: string): Promise<void> {
  const res = await ctx.tx(async (tx) => {
    const [s] = await tx
      .select()
      .from(songSet)
      .where(and(eq(songSet.id, setId), eq(songSet.communityId, ctx.communityId)));
    if (!s) return null;
    const titles = (
      await tx
        .select({ title: song.title })
        .from(setItem)
        .innerJoin(song, eq(song.id, setItem.songId))
        .where(and(eq(setItem.setId, s.id), eq(setItem.communityId, ctx.communityId)))
        .orderBy(asc(setItem.position))
    ).map((r) => r.title);
    return { s, titles };
  });
  const key = `set:${setId}`;
  if (!res || !res.s.published) {
    await ctx.page.unpublish(key);
    return;
  }
  const { s, titles } = res;
  const tz = (await ctx.community()).timezone;
  const until = !s.meetingId && s.forDate ? setExpiry(s.forDate, tz) : null;
  // A set whose time is over stays off the page: publishing it again would only have the kernel sweep delete it again (and the
  // button would come back with a new id each time).
  const now = ctx.now();
  const m = s.meetingId ? await ctx.meetings.get(s.meetingId) : null;
  if ((until && until <= now) || (s.meetingId && (!m || m.endsAt <= now))) {
    await ctx.page.unpublish(key);
    return;
  }
  await ctx.page.publish({
    key,
    kind: 'set',
    ref: ref('songbook.set', s.id),
    title: setName({ meeting: m, forDate: s.forDate, createdAt: s.createdAt }, tz),
    subtitle: setSubtitle(titles),
    section: 'week',
    ...(s.meetingId ? { meetingId: s.meetingId } : until ? { until } : {}),
  });
}

/** Sweep: every published set is on the page, every other set is not (idempotent). */
export async function syncAllSets(ctx: ModuleContext): Promise<void> {
  const rows = await ctx.tx((tx) =>
    tx.select({ id: songSet.id, published: songSet.published }).from(songSet).where(eq(songSet.communityId, ctx.communityId)),
  );
  const live = new Set(rows.map((r) => `set:${r.id}`));
  for (const r of rows) if (r.published) await syncSetPage(ctx, r.id);
  for (const item of await ctx.page.list()) if (item.key.startsWith('set:') && !live.has(item.key)) await ctx.page.unpublish(item.key);
}
