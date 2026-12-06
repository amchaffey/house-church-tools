import { describe, expect, it } from 'vitest';
import {
  type HelpIndexEntry,
  type HelpViewer,
  SIGNED_OUT,
  articleVisible,
  matchRoute,
  pickArticle,
  related,
  routeScore,
  visibleArticles,
} from '../src/help-ui/model.ts';
import { buildSearch } from '../src/help-ui/search.ts';

const e = (id: string, extra: Partial<HelpIndexEntry> = {}): HelpIndexEntry => {
  const [module, slug] = id.split('/') as [string, string];
  return { id, module, slug, title: slug, summary: '', routes: [], audience: 'members', order: 100, headings: [], text: '', ...extra };
};

const articles = [
  e('shell/dashboard', { routes: ['/'], section: 'getting-started', order: 10 }),
  e('shell/page', { routes: ['/$slug'], audience: 'anyone', section: 'getting-started', order: 20 }),
  e('shell/rsvp', { routes: ['/$slug/$itemId'], audience: 'anyone', section: 'getting-started', order: 30 }),
  e('songbook/find', { routes: ['/songbook', '/songbook/songs/$songId'], order: 10 }),
  e('songbook/publish', { routes: ['/songbook/sets/$setId'], permission: 'songbook.sets', order: 30 }),
  e('songbook/add', { order: 20, permission: 'songbook.add' }),
  e('people/find', { routes: ['/people'] }),
];

const member = (modules: string[], perms: string[] = []): HelpViewer => ({
  signedIn: true,
  modules,
  grants: perms.map((permission) => ({ permission })),
});

describe('help visibility', () => {
  it('shows visitors only shell articles for anyone', () => {
    expect(visibleArticles(articles, SIGNED_OUT).map((a) => a.id)).toEqual(['shell/page', 'shell/rsvp']);
  });

  it("hides a tool's articles when the viewer cannot open the tool", () => {
    const ids = visibleArticles(articles, member([])).map((a) => a.id);
    expect(ids).toContain('shell/dashboard');
    expect(ids.some((i) => i.startsWith('songbook/') || i.startsWith('people/'))).toBe(false);
  });

  it("shows a tool's articles when the tool is available, minus those needing a permission the viewer lacks", () => {
    const ids = visibleArticles(articles, member(['songbook'], ['songbook.access'])).map((a) => a.id);
    expect(ids).toContain('songbook/find');
    expect(ids).not.toContain('songbook/publish');
    expect(ids).not.toContain('people/find');
  });

  it('honors permission grants, including wildcards', () => {
    expect(articleVisible(articles[4] as HelpIndexEntry, member(['songbook'], ['songbook.sets']))).toBe(true);
    expect(articleVisible(articles[4] as HelpIndexEntry, member(['songbook'], ['*']))).toBe(true);
    expect(articleVisible(articles[4] as HelpIndexEntry, member(['songbook'], ['songbook.add']))).toBe(false);
  });
});

describe('help route matching', () => {
  it('scores exact matches above parent matches', () => {
    expect(routeScore('/songbook/sets/$setId', '/songbook/sets/$setId')).toBeGreaterThan(routeScore('/songbook', '/songbook/sets/$setId'));
    expect(routeScore('/songbook', '/songbook/')).toBeGreaterThan(0);
    expect(routeScore('/songbook', '/songbooks')).toBe(-1);
    expect(routeScore('/', '/songbook')).toBe(-1);
  });

  it('picks the most specific article', () => {
    const v = visibleArticles(articles, member(['songbook'], ['songbook.sets']));
    expect(matchRoute(v, '/songbook/sets/$setId')?.id).toBe('songbook/publish');
    expect(matchRoute(v, '/songbook/songs/$songId')?.id).toBe('songbook/find');
    expect(matchRoute(v, '/songbook/sets/$setId/play')?.id).toBe('songbook/publish');
    expect(matchRoute(v, '/')?.id).toBe('shell/dashboard');
  });

  it("falls back to the tool's lowest-order article, then Getting started", () => {
    const v = visibleArticles(articles, member(['songbook'], ['songbook.sets', 'songbook.add']));
    expect(pickArticle(v, '/songbook/unknown/$x')?.id).toBe('songbook/find');
    expect(pickArticle(v, '/admin/accounts')?.id).toBe('shell/dashboard');
    expect(pickArticle(visibleArticles(articles, SIGNED_OUT), '/sign-in')?.id).toBe('shell/page');
  });

  it('lists related articles of the same tool by order', () => {
    const v = visibleArticles(articles, member(['songbook'], ['songbook.sets', 'songbook.add']));
    expect(related(v, v.find((a) => a.id === 'songbook/find') as HelpIndexEntry).map((a) => a.id)).toEqual([
      'songbook/add',
      'songbook/publish',
    ]);
  });
});

describe('help search', () => {
  const list = [
    e('songbook/key', { title: 'Change the key of a song', text: 'Use Key up and Key down to transpose the chords.' }),
    e('meals/rsvp', { title: 'Answer for dinner', text: 'Select Coming to tell the host.' }),
  ];
  const search = buildSearch(list);

  it('finds by prefix and with typos, and boosts titles', () => {
    expect(search('trans')[0]?.entry.id).toBe('songbook/key');
    expect(search('dinnr')[0]?.entry.id).toBe('meals/rsvp');
    expect(search('')).toEqual([]);
  });

  it('only searches what it was given', () => {
    expect(buildSearch([list[1] as HelpIndexEntry])('key')).toEqual([]);
  });
});
