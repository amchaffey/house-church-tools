import { z } from 'zod';

export * from './chordpro.ts';

export const SongSettings = z.object({});
export type SongbookSettings = z.infer<typeof SongSettings>;

const optText = (max: number) =>
  z
    .string()
    .max(max)
    .nullish()
    .transform((v) => (v?.trim() ? v.trim() : null));

export const SongInput = z.object({
  title: z.string().trim().min(1).max(200),
  artist: optText(200),
  defaultKey: optText(8),
  tempo: z.number().int().min(20).max(300).nullish(),
  timeSig: optText(8),
  ccliSongNo: optText(20),
  copyright: optText(400),
  body: z.string().max(60000),
  shared: z.boolean().default(false),
});
export type SongInput = z.infer<typeof SongInput>;

export const SetItemInput = z.object({
  songId: z.string(),
  key: z.string().max(8).nullish(),
  note: z.string().max(200).nullish(),
});

const DAY: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' };
const day = (d: Date, tz?: string) => new Intl.DateTimeFormat('en-US', { ...DAY, ...(tz ? { timeZone: tz } : {}) }).format(d);

/** How a meeting reads in pickers and as a set's name: "Sunday dinner · Sun, Dec 6" ("House church" when it has no title). */
export function meetingLabel(m: { title: string | null; startsAt: Date }, tz?: string): string {
  return `${m.title?.trim() || 'House church'} · ${day(m.startsAt, tz)}`;
}

/**
 * A set has no title of its own. It is named after its meeting; a set without a meeting is named after its date, and a set
 * with neither after the day it was made.
 */
export function setName(
  s: { meeting: { title: string | null; startsAt: Date } | null; forDate: string | null; createdAt: Date },
  tz?: string,
): string {
  if (s.meeting) return meetingLabel(s.meeting, tz);
  if (s.forDate) return `Songs for ${day(new Date(`${s.forDate}T12:00:00Z`), 'UTC')}`;
  return `Set made ${day(s.createdAt, tz)}`;
}

/** Title compared for duplicates: lowercase, punctuation and spacing ignored. */
export const normTitle = (t: string) =>
  t
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
