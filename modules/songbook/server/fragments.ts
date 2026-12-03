import type { Provides } from '@hct/kernel-sdk';
import { and, asc, eq, inArray } from '@hct/kernel-sdk/db';
import { setItem, song, songSet } from './schema.ts';

/** "Songs: 10,000 Reasons, Amazing Grace +3" on the meeting card when a set is linked to the meeting. */
export const fragments: NonNullable<Provides['meeting.fragments']> = async ({ meetingIds }, ctx) => {
  if (meetingIds.length === 0) return [];
  const rows = await ctx.tx(
    (tx) =>
      tx
        .select({ meetingId: songSet.meetingId, setId: songSet.id, title: song.title, position: setItem.position })
        .from(songSet)
        .innerJoin(setItem, eq(setItem.setId, songSet.id))
        .innerJoin(song, eq(song.id, setItem.songId))
        .where(
          and(eq(songSet.communityId, ctx.communityId), eq(setItem.communityId, ctx.communityId), inArray(songSet.meetingId, meetingIds)),
        )
        .orderBy(asc(setItem.position)),
    { crossCommunity: true },
  );
  const by = new Map<string, { setId: string; titles: string[] }>();
  for (const r of rows) {
    if (!r.meetingId) continue;
    const e = by.get(r.meetingId) ?? { setId: r.setId, titles: [] };
    e.titles.push(r.title);
    by.set(r.meetingId, e);
  }
  return [...by].map(([meetingId, e]) => {
    const shown = e.titles.slice(0, 2).join(', ');
    const more = e.titles.length > 2 ? ` +${e.titles.length - 2}` : '';
    return { meetingId, key: 'songs', label: 'SONGS', text: `Songs: ${shown}${more}`, href: `/songbook/sets/${e.setId}`, order: 40 };
  });
};
