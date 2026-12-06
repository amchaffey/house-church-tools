import MiniSearch from 'minisearch';
import type { HelpIndexEntry } from './model.ts';

export interface HelpHit {
  entry: HelpIndexEntry;
  /** Index terms that matched, for highlighting. */
  terms: string[];
}

/** Typo-tolerant search over already-visibility-filtered articles: prefix and fuzzy match, title boosted. */
export function buildSearch(entries: HelpIndexEntry[]) {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const mini = new MiniSearch<HelpIndexEntry & { headingText: string }>({
    fields: ['title', 'summary', 'headingText', 'text'],
    idField: 'id',
    searchOptions: { boost: { title: 4, headingText: 2, summary: 1.5 }, prefix: true, fuzzy: 0.2, combineWith: 'AND' },
  });
  mini.addAll(entries.map((e) => ({ ...e, headingText: e.headings.join(' ') })));
  return (query: string): HelpHit[] => {
    const q = query.trim();
    if (!q) return [];
    return mini.search(q).flatMap((r) => {
      const entry = byId.get(String(r.id));
      return entry ? [{ entry, terms: r.terms }] : [];
    });
  };
}

export interface SnippetPart {
  text: string;
  mark: boolean;
}

/** About 140 characters of the article around the first matching term, split into plain and highlighted parts. */
export function snippet(entry: HelpIndexEntry, terms: string[]): SnippetPart[] {
  const source = entry.text || entry.summary;
  const lower = source.toLowerCase();
  const ts = terms.map((t) => t.toLowerCase()).filter(Boolean);
  const first =
    ts
      .map((t) => lower.indexOf(t))
      .filter((i) => i >= 0)
      .sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, first - 40);
  let piece = source.slice(start, start + 140);
  if (start > 0) piece = `…${piece}`;
  if (start + 140 < source.length) piece = `${piece}…`;
  if (!ts.length) return [{ text: piece, mark: false }];
  const re = new RegExp(`(${ts.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'ig');
  return piece
    .split(re)
    .filter((t) => t !== '')
    .map((text) => ({ text, mark: ts.includes(text.toLowerCase()) }));
}
