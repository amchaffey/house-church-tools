import { useQuery } from '@hct/kernel-sdk/client';
import { useFuzzySearch } from '@hct/ui';
import { useEffect, useMemo, useState } from 'react';
import { orpc } from './api.ts';

type Scope = 'all' | 'ours' | 'shared';

/**
 * Song search for the library and the set picker. Titles, artists and CCLI numbers are searched in the
 * browser as you type (typo-tolerant, prefix match). Lyrics stay on the server: once the query has 3+
 * characters, lyric matches the browser search missed are added after the title matches.
 */
export function useSongSearch(query: string, scope: Scope, enabled = true) {
  const [lyricQ, setLyricQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setLyricQ(query.trim()), 250);
    return () => clearTimeout(t);
  }, [query]);
  const all = useQuery({ ...orpc.songs.list.queryOptions({ input: { q: '', scope } }), enabled, placeholderData: (p) => p });
  const lyricsOn = enabled && lyricQ.length >= 3;
  const lyrics = useQuery({ ...orpc.songs.list.queryOptions({ input: { q: lyricQ, scope } }), enabled: lyricsOn });
  const search = useFuzzySearch(all.data, {
    fields: { title: (s) => s.title, artist: (s) => s.artist, ccli: (s) => s.ccliSongNo },
    boost: { title: 3 },
  });
  const songs = useMemo(() => {
    if (!all.data) return undefined;
    const hits = search(query);
    // lyricQ trails the input by 250ms: only add lyric matches for the query on screen.
    if (!query.trim() || !lyricsOn || lyricQ !== query.trim() || !lyrics.data) return hits;
    const seen = new Set(hits.map((s) => s.id));
    return [...hits, ...lyrics.data.filter((s) => !seen.has(s.id))];
  }, [all.data, search, query, lyricQ, lyricsOn, lyrics.data]);
  return { all: all.data, songs, isPending: all.isPending, searching: query.trim().length > 0 };
}
