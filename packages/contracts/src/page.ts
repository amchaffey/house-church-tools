import { z } from 'zod';

/** The house church page lives at /<slug>, and a bubble (one tool's page for one item) at /<slug>/<itemId>. */
export const PAGE_SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * First path segments the app itself uses (web routes, server paths, core tools). A page address may not equal one of these, nor any
 * registered module id (see `reservedSlugs`). 'h' stays reserved from when pages lived under /h/.
 */
export const PAGE_SLUG_RESERVED = [
  'a',
  'account',
  'admin',
  'api',
  'assets',
  'developer',
  'forgot-password',
  'h',
  'health',
  'help',
  'identity',
  'internal',
  'invite',
  'meetings',
  'not-available',
  'notify',
  'page',
  'people',
  'reset-password',
  'sign-in',
] as const;

/** Every address a house church page may not use: the static list plus the ids of the registered modules. */
export const reservedSlugs = (moduleIds: Iterable<string> = []): Set<string> => new Set([...PAGE_SLUG_RESERVED, ...moduleIds]);

/** The path of a house church page (`/joy-of-being`) and of one of its bubbles (`/joy-of-being/<itemId>`). The one place these are built. */
export const pagePath = (slug: string) => `/${slug}`;
export const bubblePath = (slug: string, itemId: string) => `/${slug}/${itemId}`;

/** Lower-kebab version of a name ("Smith's House Church" -> "smiths-house-church"), cut to 60 characters. */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
}

export const SLUG_RESERVED_MESSAGE = 'That address is used by the app';

/** Why a slug is not allowed, in plain words, or null when it is fine (uniqueness is checked by the server). Pass module ids as `moduleIds`. */
export function pageSlugProblem(slug: string, moduleIds: Iterable<string> = []): string | null {
  const problem = pageSlugFormatProblem(slug);
  if (problem) return problem;
  if (reservedSlugs(moduleIds).has(slug)) return SLUG_RESERVED_MESSAGE;
  return null;
}
/** Length and character rules only. */
export function pageSlugFormatProblem(slug: string): string | null {
  if (slug.length < 3 || slug.length > 60) return 'Use 3 to 60 characters';
  if (!PAGE_SLUG_RE.test(slug)) return 'Use lowercase letters, numbers and single dashes';
  return null;
}
/** Shape only: the server also checks it against the app's paths and module ids (`pageSlugProblem`). */
export const PageSlug = z.string().superRefine((s, ctx) => {
  const problem = pageSlugFormatProblem(s);
  if (problem) ctx.addIssue({ code: 'custom', message: problem });
});

export const PageSection = z.enum(['week', 'always']);
export type PageSection = z.infer<typeof PageSection>;

/** Who sees an item group. A missing key means members. */
export const PageVisibilityValue = z.enum(['anyone', 'members']);
export type PageVisibilityValue = z.infer<typeof PageVisibilityValue>;
export type PageVisibilityMap = Record<string, PageVisibilityValue>;

/** Visibility group key of the kernel's next meeting card. */
export const MEETING_GROUP = 'core.meeting';
export const linkGroup = (id: string) => `link:${id}`;

/** What `ctx.page.publish` takes. */
export const PagePublish = z.object({
  key: z.string().min(1).max(200),
  kind: z.string().min(1).max(60),
  ref: z.object({ type: z.string().min(1), id: z.string().min(1) }).nullish(),
  title: z.string().min(1).max(200),
  subtitle: z.string().max(300).nullish(),
  section: PageSection,
  meetingId: z.string().nullish(),
  until: z.date().nullish(),
});
export type PagePublish = z.infer<typeof PagePublish>;

/** A published item as the owning module sees it. */
export interface PageItem {
  id: string;
  module: string;
  key: string;
  kind: string;
  ref: { type: string; id: string } | null;
  title: string;
  subtitle: string | null;
  section: PageSection;
  meetingId: string | null;
  until: Date | null;
  publishedAt: Date;
}

/** Who is looking at a page bubble. `member` = signed in AND in this house church. */
export interface PageViewer {
  personId: string | null;
  via: 'session' | 'token' | 'anon';
  member: boolean;
}
