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

/** "Songs for Fri, Dec 4" */
export function defaultSetTitle(d: Date, tz?: string): string {
  const s = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(tz ? { timeZone: tz } : {}) }).format(
    d,
  );
  return `Songs for ${s}`;
}

/** Title compared for duplicates: lowercase, punctuation and spacing ignored. */
export const normTitle = (t: string) =>
  t
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
