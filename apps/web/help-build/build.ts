/**
 * Build-time help pipeline, shared by the Vite plugin (plugin.ts) and the vitest checks (tests/help.test.ts).
 * Reads Markdown articles with a small YAML front matter, renders them to sanitized HTML with `marked`, and produces a
 * light index entry per article. Nothing here runs in the browser, and nothing users type is ever rendered.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { Marked } from 'marked';

export type Audience = 'members' | 'anyone';
export type HelpSection = 'getting-started' | 'account';

/** One article in the index the sheet and the help center search. No body: that loads per article. */
export interface HelpIndexEntry {
  /** `<module>/<slug>`; shell articles use the module `shell`. */
  id: string;
  module: string;
  slug: string;
  title: string;
  summary: string;
  /** Screens this article is the help for, absolute TanStack route patterns such as `/songbook/sets/$setId`. */
  routes: string[];
  permission?: string;
  audience: Audience;
  order: number;
  /** Shell articles only: which help center section it belongs to. */
  section?: HelpSection;
  headings: string[];
  /** Plain text of the body, for search. */
  text: string;
}

export interface BuiltArticle {
  entry: HelpIndexEntry;
  file: string;
  html: string;
  /** `help:` link targets (`module/slug`) found in the body. */
  helpLinks: string[];
  /** Image files (absolute paths) the body uses. */
  images: string[];
  /** Image placeholders in `html`, replaced by the asset URL at bundle time. */
  imageTokens: { token: string; file: string }[];
}

export interface HelpScan {
  articles: BuiltArticle[];
  errors: string[];
}

export const SHELL = 'shell';
const SECTIONS: HelpSection[] = ['getting-started', 'account'];

/* ---------- front matter ---------- */

function parseScalar(raw: string): unknown {
  const v = raw.trim();
  if (v === '') return '';
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if ((v.startsWith("'") && v.endsWith("'")) || (v.startsWith('"') && v.endsWith('"'))) return v.slice(1, -1);
  return v;
}

/** Split a flow list body on commas that are outside quotes. */
function splitList(body: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: string | null = null;
  for (const ch of body) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur.trim() !== '') out.push(cur);
  return out;
}

/** Remove a trailing `# comment` that is outside quotes. */
function stripComment(line: string): string {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1] ?? ''))) return line.slice(0, i);
  }
  return line;
}

/** The small YAML subset help articles use: `key: value`, quoted strings, numbers and `[a, 'b']` lists. */
export function parseFrontMatter(raw: string): { data: Record<string, unknown>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!m) throw new Error('Missing front matter (the file must start with a --- block).');
  const data: Record<string, unknown> = {};
  for (const rawLine of (m[1] ?? '').split(/\r?\n/)) {
    const line = stripComment(rawLine).trimEnd();
    if (line.trim() === '') continue;
    const kv = /^([A-Za-z][\w-]*):(?:\s+(.*))?$/.exec(line);
    if (!kv) throw new Error(`Cannot read front matter line: "${rawLine}"`);
    const key = kv[1] as string;
    const val = (kv[2] ?? '').trim();
    if (key in data) throw new Error(`Front matter key "${key}" appears twice.`);
    data[key] = val.startsWith('[') && val.endsWith(']') ? splitList(val.slice(1, -1)).map(parseScalar) : parseScalar(val);
  }
  return { data, body: m[2] ?? '' };
}

export function validateFrontMatter(
  data: Record<string, unknown>,
  module: string,
): Omit<HelpIndexEntry, 'id' | 'module' | 'slug' | 'headings' | 'text'> {
  const known = new Set(['title', 'summary', 'routes', 'permission', 'audience', 'order', 'section']);
  for (const k of Object.keys(data)) if (!known.has(k)) throw new Error(`Unknown front matter key "${k}".`);
  const { title, summary, routes = [], permission, audience = 'members', order = 100, section } = data;
  if (typeof title !== 'string' || !title.trim()) throw new Error('"title" is required.');
  if (title.length > 80) throw new Error('"title" is longer than 80 characters.');
  if (typeof summary !== 'string' || !summary.trim()) throw new Error('"summary" is required.');
  if (summary.length > 160) throw new Error('"summary" is longer than 160 characters.');
  if (!Array.isArray(routes) || routes.some((r) => typeof r !== 'string' || !r.startsWith('/')))
    throw new Error('"routes" must be a list of paths that start with "/".');
  for (const r of routes as string[]) {
    if (r !== '/' && r.endsWith('/')) throw new Error(`Route "${r}" must not end with "/".`);
    if (module !== SHELL && r !== `/${module}` && !r.startsWith(`/${module}/`)) throw new Error(`Route "${r}" is outside /${module}.`);
  }
  if (permission !== undefined && (typeof permission !== 'string' || !/^[a-z][\w-]*(\.[\w*-]+)+$|^\*$/.test(permission)))
    throw new Error('"permission" must look like "songbook.sets".');
  if (audience !== 'members' && audience !== 'anyone') throw new Error('"audience" must be members or anyone.');
  if (typeof order !== 'number' || !Number.isFinite(order)) throw new Error('"order" must be a number.');
  if (section !== undefined && (module !== SHELL || !SECTIONS.includes(section as HelpSection)))
    throw new Error('"section" is only for shell articles: getting-started or account.');
  if (audience === 'anyone' && module !== SHELL) throw new Error('Only shell articles can be for "anyone" (tools are for members).');
  return {
    title: title.trim(),
    summary: summary.trim(),
    routes: routes as string[],
    ...(permission ? { permission: permission as string } : {}),
    audience,
    order,
    ...(section ? { section: section as HelpSection } : {}),
  };
}

/* ---------- Markdown to sanitized HTML ---------- */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function slugify(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function decode(s: string) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

export function renderMarkdown(body: string, dir: string, id: string) {
  const headings: string[] = [];
  const helpLinks: string[] = [];
  const images: string[] = [];
  const imageTokens: { token: string; file: string }[] = [];
  const marked = new Marked({ gfm: true, breaks: false });
  marked.use({
    renderer: {
      // Allow-list: raw HTML in an article is shown as text, except <kbd>.
      html({ text }) {
        return /^<\/?kbd>$/.test(text.trim()) ? text.trim() : esc(text);
      },
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        const text = decode(inner.replace(/<[^>]+>/g, ''));
        if (depth >= 2) headings.push(text);
        return `<h${depth} id="${slugify(text)}">${inner}</h${depth}>\n`;
      },
      link({ href, title, tokens }) {
        const inner = this.parser.parseInline(tokens);
        const t = title ? ` title="${esc(title)}"` : '';
        const help = /^help:([a-z0-9-]+\/[a-z0-9-]+)(#[\w-]+)?$/.exec(href);
        if (help) {
          helpLinks.push(help[1] as string);
          return `<a href="/help/${help[1]}${help[2] ?? ''}"${t}>${inner}</a>`;
        }
        if (/^(https?:|mailto:)/.test(href)) return `<a href="${esc(href)}"${t} target="_blank" rel="noopener noreferrer">${inner}</a>`;
        if (href.startsWith('/') || href.startsWith('#')) return `<a href="${esc(href)}"${t}>${inner}</a>`;
        throw new Error(`${id}: link "${href}" is not allowed (use help:module/slug, a path starting with /, or https://).`);
      },
      image({ href, title, text }) {
        if (/^[a-z]+:/i.test(href) || href.startsWith('/') || href.includes('..'))
          throw new Error(`${id}: image "${href}" must be a relative file such as images/name.png.`);
        const file = resolve(dir, href);
        images.push(file);
        const token = `@@IMG${imageTokens.length}@@`;
        imageTokens.push({ token, file });
        const t = title ? ` title="${esc(title)}"` : '';
        return `<img src="${token}" alt="${esc(text)}"${t} loading="lazy">`;
      },
    },
  });
  const html = marked.parse(body, { async: false }) as string;
  const text = decode(html.replace(/<[^>]+>/g, ' '))
    .replace(/@@IMG\d+@@/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { html, text, headings, helpLinks, images, imageTokens };
}

export function buildArticle(file: string, module: string, raw: string): BuiltArticle {
  const slug = basename(file, '.md');
  const id = `${module}/${slug}`;
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new Error(`${id}: file name must be kebab-case.`);
  const { data, body } = parseFrontMatter(raw);
  const meta = validateFrontMatter(data, module);
  const r = renderMarkdown(body, dirname(file), id);
  return {
    file,
    html: r.html,
    helpLinks: r.helpLinks,
    images: r.images,
    imageTokens: r.imageTokens,
    entry: { id, module, slug, ...meta, headings: r.headings, text: r.text },
  };
}

/* ---------- finding articles ---------- */

/** The repo root, from this file (apps/web/help-build/build.ts). */
export const repoRoot = resolve(dirname(new URL(import.meta.url).pathname), '../../..');

export function helpDirs(root = repoRoot): { module: string; dir: string }[] {
  const dirs = [{ module: SHELL, dir: join(root, 'apps/web/src/help') }];
  const modulesDir = join(root, 'modules');
  for (const m of readdirSync(modulesDir, { withFileTypes: true })) {
    if (m.isDirectory()) dirs.push({ module: m.name, dir: join(modulesDir, m.name, 'ui/help') });
  }
  return dirs;
}

/** Build every article and check what can be checked without a browser. Errors are collected, not thrown. */
export function scanHelp(root = repoRoot): HelpScan {
  const articles: BuiltArticle[] = [];
  const errors: string[] = [];
  for (const { module, dir } of helpDirs(root)) {
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)
      .filter((x) => x.endsWith('.md'))
      .sort()) {
      const file = join(dir, f);
      try {
        articles.push(buildArticle(file, module, readFileSync(file, 'utf8')));
      } catch (e) {
        errors.push(`${module}/${f}: ${(e as Error).message}`);
      }
    }
  }
  const ids = new Set(articles.map((a) => a.entry.id));
  for (const a of articles) {
    for (const l of a.helpLinks) if (!ids.has(l)) errors.push(`${a.entry.id}: help:${l} points at no article.`);
    for (const img of a.images) if (!existsSync(img)) errors.push(`${a.entry.id}: image ${img} does not exist.`);
  }
  return { articles, errors };
}
