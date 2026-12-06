/**
 * Help articles: every file is valid, and nothing they point at is missing. A broken `help:` link, image or `routes` entry fails here,
 * not in front of a member. A route with no article only warns.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync } from 'node:fs';
import { buildArticle, helpDirs, parseFrontMatter, scanHelp, validateFrontMatter } from '../help-build/build.ts';
import { moduleUis } from '../src/modules.ts';
import { router } from '../src/router.tsx';
import helpIndex from 'virtual:help-index';

const scan = scanHelp();
const norm = (p: string) => (p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p);
const routePatterns = new Set(Object.values(router.routesById).map((r) => norm(String(r.fullPath))));

describe('help articles', () => {
  it('has valid front matter, links and images in every article', () => {
    expect(scan.errors).toEqual([]);
    expect(scan.articles.length).toBeGreaterThan(20);
  });

  it('gives every tool at least one article, and the shell its own', () => {
    const have = new Set(scan.articles.map((a) => a.entry.module));
    expect(have.has('shell')).toBe(true);
    for (const m of moduleUis) expect(have.has(m.id), `module ${m.id} has no help article`).toBe(true);
  });

  it('points every `routes` entry at a real route', () => {
    for (const a of scan.articles)
      for (const r of a.entry.routes) expect(routePatterns.has(norm(r)), `${a.entry.id}: route ${r} does not exist`).toBe(true);
  });

  it("registers each tool's articles in defineModuleUi({ help })", () => {
    for (const m of moduleUis) {
      const files = scan.articles.filter((a) => a.entry.module === m.id).map((a) => `./help/${a.entry.slug}.md`);
      expect(Object.keys(m.ui.help ?? {}).sort(), `module ${m.id}`).toEqual(files.sort());
    }
  });

  it('puts anyone-articles only in the shell, and keeps ids unique', () => {
    const ids = scan.articles.map((a) => a.entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const a of scan.articles) if (a.entry.audience === 'anyone') expect(a.entry.module).toBe('shell');
  });

  it('matches the generated index (no article bodies in it)', () => {
    expect(helpIndex.map((e) => e.id).sort()).toEqual(scan.articles.map((a) => a.entry.id).sort());
    for (const e of helpIndex) expect(e).not.toHaveProperty('html');
  });

  it('warns about screens that have no article', () => {
    const covered = new Set(scan.articles.flatMap((a) => a.entry.routes.map(norm)));
    const missing = [...routePatterns].filter(
      (p) => moduleUis.some((m) => p === `/${m.id}` || p.startsWith(`/${m.id}/`)) && !covered.has(p),
    );
    if (missing.length)
      console.warn(`Help: no article for these tool screens (add routes to an article or leave as is): ${missing.join(', ')}`);
  });

  it('has no stray files in help folders', () => {
    for (const { dir } of helpDirs()) {
      let files: string[] = [];
      try {
        files = readdirSync(dir);
      } catch {
        continue;
      }
      for (const f of files) expect(f.endsWith('.md') || f === 'images', `${dir}/${f}`).toBe(true);
    }
  });
});

describe('help article build', () => {
  const mk = (front: string, body = 'Body.') => `---\n${front}\n---\n${body}`;
  const ok = "title: A\nsummary: B\nroutes: ['/songbook']\norder: 5";

  it('reads front matter', () => {
    const a = buildArticle('/x/songbook/ui/help/a.md', 'songbook', mk(`${ok}\npermission: songbook.sets # comment`));
    expect(a.entry).toMatchObject({ id: 'songbook/a', routes: ['/songbook'], permission: 'songbook.sets', audience: 'members', order: 5 });
  });

  it.each([
    ['missing title', 'summary: B'],
    ['bad audience', `${ok}\naudience: everyone`],
    ['route outside the module', "title: A\nsummary: B\nroutes: ['/people']"],
    ['unknown key', `${ok}\nfoo: 1`],
    ['bad permission', `${ok}\npermission: nope`],
  ])('rejects %s', (_name, front) => {
    expect(() => buildArticle('/x/songbook/ui/help/a.md', 'songbook', mk(front))).toThrow();
  });

  it('requires front matter', () => {
    expect(() => parseFrontMatter('No front matter')).toThrow();
    expect(() => validateFrontMatter({ title: 'A', summary: 'B', audience: 'anyone' }, 'songbook')).toThrow();
  });

  it('turns help: links into /help links and records them', () => {
    const a = buildArticle('/x/songbook/ui/help/a.md', 'songbook', mk(ok, '[Go](help:songbook/b#top)'));
    expect(a.html).toContain('href="/help/songbook/b#top"');
    expect(a.helpLinks).toEqual(['songbook/b']);
  });

  it('shows raw HTML as text, except <kbd>', () => {
    const a = buildArticle('/x/songbook/ui/help/a.md', 'songbook', mk(ok, '<script>alert(1)</script>\n\nPress <kbd>?</kbd>'));
    expect(a.html).not.toContain('<script>');
    expect(a.html).toContain('&lt;script&gt;');
    expect(a.html).toContain('<kbd>?</kbd>');
  });

  it('refuses javascript: links and absolute image paths', () => {
    expect(() => buildArticle('/x/songbook/ui/help/a.md', 'songbook', mk(ok, '[x](javascript:alert(1))'))).toThrow();
    expect(() => buildArticle('/x/songbook/ui/help/a.md', 'songbook', mk(ok, '![x](/etc/passwd)'))).toThrow();
  });

  it('flags a missing help target and a missing image', () => {
    const bad = buildArticle('/x/songbook/ui/help/a.md', 'songbook', mk(ok, '[Go](help:songbook/zzz) ![p](images/none.png)'));
    expect(bad.helpLinks).toEqual(['songbook/zzz']);
    expect(bad.images).toHaveLength(1);
  });
});
