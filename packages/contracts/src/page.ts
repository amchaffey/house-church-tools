import { z } from 'zod';

/** The house church page lives at /h/<slug>. */
export const PAGE_SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const PAGE_SLUG_RESERVED = ['admin', 'api', 'a', 'h'] as const;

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

/** Why a slug is not allowed, in plain words, or null when it is fine (uniqueness is checked by the server). */
export function pageSlugProblem(slug: string): string | null {
  if (slug.length < 3 || slug.length > 60) return 'Use 3 to 60 characters';
  if (!PAGE_SLUG_RE.test(slug)) return 'Use lowercase letters, numbers and single dashes';
  if ((PAGE_SLUG_RESERVED as readonly string[]).includes(slug)) return 'That address is reserved';
  return null;
}
export const PageSlug = z.string().superRefine((s, ctx) => {
  const problem = pageSlugProblem(s);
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
