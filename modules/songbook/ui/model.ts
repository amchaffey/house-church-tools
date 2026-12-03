import { useMemo } from 'react';
import { ALL_KEYS_MAJOR, ALL_KEYS_MINOR, type ParsedSong, detectKey, hasChords, parseChordPro, renderChords } from '../shared/index.ts';

export const KEY_OPTIONS = [...ALL_KEYS_MAJOR, ...ALL_KEYS_MINOR].map((k) => ({ value: k, label: k }));

/** The key the body is written in: the song's key, else the first chord, else C. */
export const writtenKey = (body: string, defaultKey: string | null | undefined) => defaultKey?.trim() || detectKey(body) || 'C';

/** Parse once, then transpose/capo for display. */
export function useSongModel(body: string, defaultKey: string | null | undefined, key: string | null | undefined, capo = 0) {
  const parsed = useMemo(() => parseChordPro(body), [body]);
  const from = writtenKey(body, defaultKey);
  const shown = key || from;
  const rendered: ParsedSong = useMemo(() => renderChords(parsed, { fromKey: from, toKey: shown, capo }), [parsed, from, shown, capo]);
  return { parsed, rendered, from, shown, hasChords: useMemo(() => hasChords(parsed), [parsed]) };
}

/** Render function for places that handle many songs (share sheet). */
export function renderFor(body: string, defaultKey: string | null | undefined, key: string | null | undefined, capo = 0) {
  const from = writtenKey(body, defaultKey);
  const shown = key || from;
  return { rendered: renderChords(parseChordPro(body), { fromKey: from, toKey: shown, capo }), from, shown };
}
