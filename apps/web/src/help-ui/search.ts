import { createFuzzySearch } from '@hct/ui';
import type { HelpIndexEntry } from './model.ts';

export interface HelpHit {
  entry: HelpIndexEntry;
  /** Index terms that matched, for highlighting. */
  terms: string[];
}

/** Typo-tolerant search over already-visibility-filtered articles, title boosted. Uses the shared search settings. */
export function buildSearch(entries: HelpIndexEntry[]) {
  const search = createFuzzySearch(entries, {
    fields: {
      title: (e) => e.title,
      summary: (e) => e.summary,
      headingText: (e) => e.headings.join(' '),
      text: (e) => e.text,
    },
    boost: { title: 4, headingText: 2, summary: 1.5 },
  });
  return (query: string): HelpHit[] => search(query).map((h) => ({ entry: h.item, terms: h.terms }));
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
