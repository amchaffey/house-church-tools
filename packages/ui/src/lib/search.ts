import MiniSearch, { type SearchOptions } from 'minisearch';
import { useMemo } from 'react';

/** How to read each searchable field from an item. Missing values index as empty. */
export type SearchFields<T> = Record<string, (item: T) => string | null | undefined>;

export interface FuzzySearchOptions<T> {
  fields: SearchFields<T>;
  /** Weight per field name, for example `{ title: 3 }`. Unlisted fields weigh 1. */
  boost?: Record<string, number>;
  /**
   * Phone-style field matched by digits anywhere in it, so "1234" finds "(555) 555-1234".
   * Only used when the query holds 3 or more digits and no letters.
   */
  digits?: (item: T) => string | null | undefined;
}

export interface FuzzyHit<T> {
  item: T;
  /** Indexed terms that matched, for highlighting. */
  terms: string[];
}

/** Lowercase and drop accents, so "José" and "jose" are the same term. */
export function normalizeTerm(term: string): string {
  return term
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

const onlyDigits = (s: string) => s.replace(/\D/g, '');

/**
 * Shared search settings for every tool: every word must match, each word also matches as the start of a
 * longer word, and words of 4+ letters forgive a typo or two. Numbers never match fuzzily.
 */
export const SEARCH_DEFAULTS: SearchOptions = {
  prefix: true,
  fuzzy: (term) => (/\d/.test(term) || term.length < 4 ? false : 0.2),
  combineWith: 'AND',
};

/**
 * Build a typo-tolerant search over `items`. The returned function gives hits best first; an empty query
 * gives no hits (callers usually show every item then; `useFuzzySearch` does that for you).
 */
export function createFuzzySearch<T>(items: readonly T[], options: FuzzySearchOptions<T>): (query: string) => FuzzyHit<T>[] {
  const names = Object.keys(options.fields);
  const mini = new MiniSearch<{ id: number }>({
    fields: names,
    storeFields: [],
    processTerm: (t) => normalizeTerm(t) || null,
    extractField: (doc, field) => {
      if (field === 'id') return String(doc.id);
      const read = options.fields[field];
      const item = items[doc.id];
      return read && item !== undefined ? (read(item) ?? '') : '';
    },
    searchOptions: { ...SEARCH_DEFAULTS, ...(options.boost ? { boost: options.boost } : {}) },
  });
  mini.addAll(items.map((_, id) => ({ id })));
  const digitsOf = options.digits ? items.map((item) => onlyDigits(options.digits?.(item) ?? '')) : null;

  return (query) => {
    const q = query.trim();
    if (!q) return [];
    const hits: FuzzyHit<T>[] = [];
    const seen = new Set<number>();
    for (const r of mini.search(q)) {
      const id = Number(r.id);
      const item = items[id];
      if (item === undefined) continue;
      seen.add(id);
      hits.push({ item, terms: r.terms });
    }
    const qd = onlyDigits(q);
    if (digitsOf && qd.length >= 3 && !/\p{L}/u.test(q)) {
      digitsOf.forEach((d, id) => {
        const item = items[id];
        if (!seen.has(id) && item !== undefined && d.includes(qd)) hits.push({ item, terms: [] });
      });
    }
    return hits;
  };
}

/**
 * React helper over `createFuzzySearch`: returns `search(query)`, which gives matching items best first, or
 * every item in its original order when the query is empty. The index rebuilds only when `items` changes,
 * so pass the query result itself (stable between renders), not a freshly filtered copy.
 */
export function useFuzzySearch<T>(items: readonly T[] | undefined, options: FuzzySearchOptions<T>): (query: string) => T[] {
  // Field readers are usually inline lambdas, so rebuild on data change only.
  return useMemo(() => {
    const list = items ?? [];
    const search = createFuzzySearch(list, options);
    return (query: string) => (query.trim() ? search(query).map((h) => h.item) : [...list]);
  }, [items]);
}
