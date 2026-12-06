/** Pure help rules: who sees which article, and which article fits a screen. No React here, so tests can run them. */
import { type GrantRule, evaluateCanAny } from '@hct/contracts';
import type { HelpIndexEntry } from '../../help-build/build.ts';

export type { HelpIndexEntry };

export interface HelpViewer {
  signedIn: boolean;
  /** Module ids the viewer can open right now (me.modules: Live + enabled + `<id>.access`, or Develop/Test for the developer). */
  modules: string[];
  grants: GrantRule[];
}

export const SIGNED_OUT: HelpViewer = { signedIn: false, modules: [], grants: [] };

/**
 * An article shows only when its tool shows (same rule as dashboard tiles) and the viewer holds its `permission`.
 * Signed-out visitors see only shell articles marked `audience: anyone`.
 */
export function articleVisible(a: HelpIndexEntry, v: HelpViewer): boolean {
  if (!v.signedIn) return a.module === 'shell' && a.audience === 'anyone';
  if (a.module !== 'shell' && !v.modules.includes(a.module)) return false;
  if (a.permission && !evaluateCanAny(v.grants, a.permission)) return false;
  return true;
}

export const visibleArticles = (all: HelpIndexEntry[], v: HelpViewer) => all.filter((a) => articleVisible(a, v));

export const byOrder = (a: HelpIndexEntry, b: HelpIndexEntry) => a.order - b.order || a.title.localeCompare(b.title);

/** `/songbook/` -> `/songbook`; `/` stays `/`. */
export function normalizePattern(p: string): string {
  return p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p;
}

/** How closely an article route entry fits the current route pattern: segment count of the entry when it is the pattern or a parent of it, else -1. */
export function routeScore(entry: string, pattern: string): number {
  const e = normalizePattern(entry);
  const p = normalizePattern(pattern);
  if (e === p) return e === '/' ? 1 : e.split('/').length;
  // A parent route is a weaker match; the root route only ever matches itself.
  if (e !== '/' && p.startsWith(`${e}/`)) return e.split('/').length - 0.5;
  return -1;
}

/** The article that best fits a route pattern among `articles` (already filtered for visibility), or undefined. */
export function matchRoute(articles: HelpIndexEntry[], pattern: string): HelpIndexEntry | undefined {
  let best: { a: HelpIndexEntry; score: number } | undefined;
  for (const a of articles) {
    for (const r of a.routes) {
      const score = routeScore(r, pattern);
      if (score < 0) continue;
      if (!best || score > best.score || (score === best.score && byOrder(a, best.a) < 0)) best = { a, score };
    }
  }
  return best?.a;
}

export const gettingStarted = (articles: HelpIndexEntry[]) =>
  articles.filter((a) => a.module === 'shell' && a.section === 'getting-started').sort(byOrder)[0];

/** Route match, else the tool's lowest-order article, else "Getting started". `articles` must already be filtered for visibility. */
export function pickArticle(articles: HelpIndexEntry[], pattern: string): HelpIndexEntry | undefined {
  const matched = matchRoute(articles, pattern);
  if (matched) return matched;
  const module = pattern.split('/')[1];
  if (module && module !== 'shell') {
    const first = articles.filter((a) => a.module === module).sort(byOrder)[0];
    if (first) return first;
  }
  return gettingStarted(articles);
}

export const related = (articles: HelpIndexEntry[], current: HelpIndexEntry) =>
  articles.filter((a) => a.module === current.module && a.id !== current.id).sort(byOrder);
