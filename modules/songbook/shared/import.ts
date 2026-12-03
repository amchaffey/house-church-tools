import { chordsOverLyricsToChordPro, looksLikeChordsOverLyrics } from './chordpro.ts';

/** One song read from the trial songbook (JSON, or the `song-data` block inside its downloaded HTML page). */
export interface ImportSong {
  title: string;
  artist: string | null;
  defaultKey: string | null;
  tempo: number | null;
  timeSig: string | null;
  ccliSongNo: string | null;
  copyright: string | null;
  body: string;
  /** 'global' songs become shared. Others stay with the importing house church. */
  scope: 'global' | 'church';
  /** The trial's own house church id, if it had one (for the pick list in the import sheet). */
  group: string | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() || null : null);
const first = (o: Record<string, unknown>, keys: string[]): string | null => {
  for (const k of keys) {
    const v = str(o[k]);
    if (v) return v;
  }
  return null;
};

/** Text of the file -> JSON value. Accepts JSON, or the trial's HTML page with a `song-data` script block. */
export function extractTrialJson(text: string): unknown {
  const t = text.trim();
  if (t.startsWith('<')) {
    const m = /<script[^>]*id=["']song-data["'][^>]*>([\s\S]*?)<\/script>/i.exec(t);
    if (!m) throw new Error('No song data found in this page. Expected a script block with id "song-data".');
    return JSON.parse(m[1]!);
  }
  return JSON.parse(t);
}

function toSong(o: Record<string, unknown>, scope: 'global' | 'church', group: string | null): ImportSong | null {
  const title = first(o, ['title', 'name']);
  if (!title) return null;
  let body = first(o, ['body', 'chordpro', 'chordPro', 'text', 'lyrics', 'content']) ?? '';
  if (looksLikeChordsOverLyrics(body)) body = chordsOverLyricsToChordPro(body);
  const tempo = Number.parseInt(first(o, ['tempo', 'bpm']) ?? '', 10);
  const rawScope = first(o, ['scope', 'visibility']);
  const isGlobal = scope === 'global' || rawScope === 'global' || o.global === true || o.shared === true;
  return {
    title,
    artist: first(o, ['artist', 'authors', 'author']),
    defaultKey: first(o, ['key', 'defaultKey', 'default_key']),
    tempo: Number.isFinite(tempo) && tempo >= 20 && tempo <= 300 ? tempo : null,
    timeSig: first(o, ['time', 'timeSig', 'time_sig', 'timeSignature']),
    ccliSongNo: first(o, ['ccli', 'ccliSongNo', 'ccli_song_no', 'ccliSong', 'ccliNumber', 'songNumber']),
    copyright: first(o, ['copyright']),
    body,
    scope: isGlobal ? 'global' : 'church',
    group: first(o, ['church', 'churchId', 'houseChurch', 'houseChurchId', 'community', 'group']) ?? group,
  };
}

/** Tolerant reader: an array of songs, `{ songs: [...] }`, `{ songs: { id: {...} } }`, or `{ global: [...], churches: { id: [...] } }`. */
export function normalizeTrial(data: unknown): ImportSong[] {
  const out: ImportSong[] = [];
  const add = (v: unknown, scope: 'global' | 'church', group: string | null) => {
    const items = Array.isArray(v) ? v : isObj(v) ? Object.values(v) : [];
    for (const it of items)
      if (isObj(it)) {
        const s = toSong(it, scope, group);
        if (s) out.push(s);
      }
  };
  if (Array.isArray(data)) add(data, 'church', null);
  else if (isObj(data)) {
    if ('songs' in data) add(data.songs, 'church', null);
    if ('global' in data) add(data.global, 'global', null);
    if (isObj(data.churches)) for (const [g, v] of Object.entries(data.churches)) add(isObj(v) && 'songs' in v ? v.songs : v, 'church', g);
    if (out.length === 0 && !('songs' in data) && !('global' in data)) add(data, 'church', null);
  }
  return out;
}

export const normTitle = (t: string) =>
  t
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
