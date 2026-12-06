import {
  MEETING_GROUP,
  type PageItem,
  PagePublish,
  type PageViewer,
  type PageVisibilityMap,
  linkGroup,
  pageSlugFormatProblem,
  reservedSlugs,
  slugify,
} from '@hct/contracts';
import type { Db, ModuleContext, PageAccess, PageService, ReleaseMode, VerifiedLink } from '@hct/kernel-sdk';
import {
  and,
  asc,
  community,
  eq,
  grant,
  group,
  groupMember,
  inArray,
  isNull,
  lt,
  meeting,
  ne,
  or,
  pageItem,
  person,
  sql,
} from '@hct/kernel-sdk/db';
import { ORPCError } from '@orpc/server';
import type { Kernel, SessionUser } from './kernel.ts';
import { effectiveMode } from './release.ts';

type Row = typeof pageItem.$inferSelect;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Runs `fn` in a transaction scoped to one house church (row level security on core.page_item). */
export function inCommunity<T>(db: Db, communityId: string, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.community_id', ${communityId}, true)`);
    return fn(tx as unknown as Db);
  });
}

export const toItem = (r: Row): PageItem => ({
  id: r.id,
  module: r.module,
  key: r.key,
  kind: r.kind,
  ref: r.ref ?? null,
  title: r.title,
  subtitle: r.subtitle,
  section: r.section,
  meetingId: r.meetingId,
  until: r.until,
  publishedAt: r.publishedAt,
});

/** `ctx.page` for one module in one house church. */
export function createPageService(db: Db, moduleId: string, communityId: string): PageService {
  return {
    async publish(input) {
      const v = PagePublish.parse(input);
      if (moduleId === 'core') throw new Error('Tools publish with their own module id');
      const values = {
        communityId,
        module: moduleId,
        key: v.key,
        kind: v.kind,
        ref: v.ref ?? null,
        title: v.title,
        subtitle: v.subtitle ?? null,
        section: v.section,
        meetingId: v.meetingId ?? null,
        until: v.until ?? null,
      };
      await inCommunity(db, communityId, (tx) =>
        tx
          .insert(pageItem)
          .values(values)
          .onConflictDoUpdate({
            target: [pageItem.communityId, pageItem.module, pageItem.key],
            // the position (sort) and first publish time stay: only what the tool controls changes
            set: {
              kind: values.kind,
              ref: values.ref,
              title: values.title,
              subtitle: values.subtitle,
              section: values.section,
              meetingId: values.meetingId,
              until: values.until,
            },
          }),
      );
    },
    async unpublish(key) {
      await inCommunity(db, communityId, (tx) =>
        tx.delete(pageItem).where(and(eq(pageItem.communityId, communityId), eq(pageItem.module, moduleId), eq(pageItem.key, key))),
      );
    },
    async list() {
      const rows = await inCommunity(db, communityId, (tx) =>
        tx
          .select()
          .from(pageItem)
          .where(and(eq(pageItem.communityId, communityId), eq(pageItem.module, moduleId)))
          .orderBy(asc(pageItem.publishedAt), asc(pageItem.key)),
      );
      return rows.map(toItem);
    },
  };
}

/* ---------------- visibility ---------------- */

/** The visibility group an item belongs to: the tool's id, `core.meeting` for the meeting card, `link:<id>` for an admin link. */
export const groupOf = (r: Pick<Row, 'id' | 'module' | 'kind'>) =>
  r.module === 'core' ? (r.kind === 'link' ? linkGroup(r.id) : MEETING_GROUP) : r.module;

/** Missing key = members. */
export const isOpenToAll = (map: PageVisibilityMap, key: string) => map[key] === 'anyone';
export const canSee = (map: PageVisibilityMap, key: string, member: boolean) => member || isOpenToAll(map, key);

/** Items that are live now for this viewer: tool visible in the house church, `until` not passed, bound meeting not ended. */
export async function liveItems(k: Kernel, communityId: string, opts: { isDeveloper: boolean; now?: Date }): Promise<Row[]> {
  const now = opts.now ?? new Date();
  const [rows, visible] = await Promise.all([
    inCommunity(k.db, communityId, (tx) => tx.select().from(pageItem).where(eq(pageItem.communityId, communityId))),
    k.visibleModules(communityId, opts.isDeveloper),
  ]);
  const meetingIds = [...new Set(rows.map((r) => r.meetingId).filter((x): x is string => !!x))];
  const ended = new Set(
    meetingIds.length
      ? (
          await k.db
            .select({ id: meeting.id })
            .from(meeting)
            .where(and(inArray(meeting.id, meetingIds), lt(meeting.endsAt, now)))
        ).map((m) => m.id)
      : [],
  );
  return rows.filter(
    (r) => (r.module === 'core' || visible.has(r.module)) && (!r.until || r.until > now) && !(r.meetingId && ended.has(r.meetingId)),
  );
}

/** Deletes expired items: `until` passed, or the bound meeting ended. Idempotent. */
export async function sweepPageItems(db: Db, communityId: string, now: Date) {
  await inCommunity(db, communityId, async (tx) => {
    await tx.delete(pageItem).where(and(eq(pageItem.communityId, communityId), lt(pageItem.until, now)));
    const ended = await db
      .select({ id: meeting.id })
      .from(meeting)
      .where(and(eq(meeting.communityId, communityId), lt(meeting.endsAt, now)));
    if (ended.length)
      await tx.delete(pageItem).where(
        and(
          eq(pageItem.communityId, communityId),
          inArray(
            pageItem.meetingId,
            ended.map((m) => m.id),
          ),
        ),
      );
  });
}

/* ---------------- guest write limit ---------------- */

const GUEST_LIMIT = 20;
const GUEST_WINDOW_MS = 10 * 60_000;
const guestWrites = new Map<string, number[]>();
/** 20 anonymous writes per IP address per 10 minutes, in memory. Throws TOO_MANY_REQUESTS. */
function guestWriteGate(ip: string, now = Date.now()) {
  const recent = (guestWrites.get(ip) ?? []).filter((t) => now - t < GUEST_WINDOW_MS);
  if (recent.length >= GUEST_LIMIT) {
    guestWrites.set(ip, recent);
    throw new ORPCError('TOO_MANY_REQUESTS', { message: 'Too many changes from this connection. Try again in a few minutes.' });
  }
  recent.push(now);
  guestWrites.set(ip, recent);
  if (guestWrites.size > 5000) for (const [key, ts] of guestWrites) if (!ts.some((t) => now - t < GUEST_WINDOW_MS)) guestWrites.delete(key);
}
export const resetGuestWriteLimit = () => guestWrites.clear();

/* ---------------- resolving a page procedure's viewer ---------------- */

export interface PageRequest {
  /** The signed-in user, whichever house church they belong to. */
  user?: SessionUser | null;
  linkToken?: string | null;
  ip?: string | null;
}

/** Lookup by slug of an active house church. */
export async function communityBySlug(db: Db, slug: string) {
  const [c] = await db
    .select()
    .from(community)
    .where(and(eq(community.pageSlug, slug), isNull(community.archivedAt)));
  return c ?? null;
}

/** Who the request is within a house church: a member by session, a member by signed link for this item, or anonymous. */
async function resolveViewer(
  k: Kernel,
  c: typeof community.$inferSelect,
  req: PageRequest,
  scope: { moduleId: string; item: Row },
): Promise<{ viewer: PageViewer; link: VerifiedLink | null }> {
  const u = req.user;
  if (u && u.communityId === c.id) return { viewer: { personId: u.personId, via: 'session', member: true }, link: null };
  const l = req.linkToken ? k.verifyLink(req.linkToken) : null;
  if (l && l.module === scope.moduleId && l.item && (l.item === scope.item.id || l.item === scope.item.ref?.id)) {
    const [p] = await k.db
      .select()
      .from(person)
      .where(and(eq(person.id, l.personId), eq(person.communityId, c.id), isNull(person.archivedAt)));
    if (p && (await k.linkModuleAvailable(c.id, scope.moduleId)))
      return { viewer: { personId: p.id, via: 'token', member: true }, link: l };
  }
  return { viewer: { personId: null, via: 'anon', member: false }, link: null };
}

/** Loads an item by slug and id, checks it is live for this request and works out the viewer. Throws NOT_FOUND. Visibility is the caller's check. */
export async function lookupPageItem(
  k: Kernel,
  input: { slug: string; itemId: string },
  req: PageRequest,
  scope?: { moduleId: string; kind: string },
) {
  const notFound = () => new ORPCError('NOT_FOUND', { message: 'Not found' });
  const c = await communityBySlug(k.db, input.slug);
  if (!c || !UUID.test(input.itemId)) throw notFound();
  const [row] = await inCommunity(k.db, c.id, (tx) =>
    tx
      .select()
      .from(pageItem)
      .where(and(eq(pageItem.id, input.itemId), eq(pageItem.communityId, c.id))),
  );
  if (!row || (scope && (row.module !== scope.moduleId || row.kind !== scope.kind))) throw notFound();
  const isDeveloper = req.user?.isDeveloper ?? false;
  const live = await liveItems(k, c.id, { isDeveloper });
  if (!live.some((r) => r.id === row.id)) throw notFound();
  // the token is judged against the tool that owns the item
  const { viewer, link } = await resolveViewer(k, c, req, { moduleId: row.module, item: row });
  return { community: c, row, viewer, link, isDeveloper, visible: canSee(c.pageVisibility, groupOf(row), viewer.member) };
}

export function createPageAccess(k: Kernel, moduleId: string, req: PageRequest): PageAccess {
  return {
    async resolve(input, expect) {
      const {
        community: c,
        row,
        viewer,
        link,
        isDeveloper,
        visible,
      } = await lookupPageItem(k, input, req, { moduleId, kind: expect.kind });
      if (!visible) throw new ORPCError('UNAUTHORIZED', { message: 'Sign in to see this' });
      if (expect.write && viewer.personId === null) {
        if (!expect.guest) throw new ORPCError('UNAUTHORIZED', { message: 'Sign in to do this' });
        guestWriteGate(req.ip ?? 'unknown');
      }
      const modes = await k.visibleModules(c.id, isDeveloper);
      const mode: ReleaseMode = modes.get(moduleId) ?? effectiveMode(moduleId, undefined);
      const ctx: ModuleContext = k.context({
        moduleId,
        communityId: c.id,
        user: viewer.via === 'session' ? req.user : null,
        link,
        mode,
        request: req,
      });
      return { ctx, item: toItem(row), viewer };
    },
  };
}

/* ---------------- group list, slugs ---------------- */

/** Plain names for the tools that publish to the page (Landing Page tool › Who sees what). */
export const PAGE_GROUP_LABELS: Record<string, string> = {
  meals: 'Dinner',
  songbook: 'Songs',
  scheduling: 'Schedule & Childcare',
  prayer: 'Prayer requests',
  people: 'Directory',
};

/** Order of tool items on the page: week items (meals, songbook, then the rest by name), always items (scheduling, prayer, people, then the rest). */
const MODULE_ORDER: Record<'week' | 'always', string[]> = { week: ['meals', 'songbook'], always: ['scheduling', 'prayer', 'people'] };
export function sortPageItems<T extends { module: string; section: 'week' | 'always'; title: string; sort: number; kind: string }>(
  items: T[],
): T[] {
  const rank = (i: T) => {
    if (i.kind === 'link' && i.module === 'core') return 1_000_000 + i.sort;
    const idx = MODULE_ORDER[i.section].indexOf(i.module);
    return idx === -1 ? 1000 : idx;
  };
  const sectionRank = (i: T) => (i.section === 'week' ? 0 : 1);
  return [...items].sort(
    (a, b) => sectionRank(a) - sectionRank(b) || rank(a) - rank(b) || a.module.localeCompare(b.module) || a.title.localeCompare(b.title),
  );
}

/** A free slug for a name: `slugify(name)`, with `-2`, `-3` ... when taken or reserved (an app path or a module id). Falls back to `house-church` for names with no usable letters. */
export async function freeSlug(db: Db, name: string, moduleIds: Iterable<string> = []): Promise<string> {
  let base = slugify(name);
  if (pageSlugFormatProblem(base)) base = 'house-church';
  const reserved = reservedSlugs(moduleIds);
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base.slice(0, 57)}-${n}`;
    if (reserved.has(slug)) continue;
    const [hit] = await db.select({ id: community.id }).from(community).where(eq(community.pageSlug, slug));
    if (!hit) return slug;
  }
}

/* ---------------- a person's tool permissions (the `/` rule) ---------------- */

/**
 * Does this person hold any tool permission beyond what the automatic Everyone group gives (a grant of their own or through Admins,
 * Leaders or another group, or church admin)? They go to the dashboard; everyone else lands on their house church page.
 * `core.notes.leaders` alone is not a tool.
 */
export async function hasToolPermissions(db: Db, personId: string, communityId: string | null): Promise<boolean> {
  const ownGroups = await db
    .select({ id: groupMember.groupId })
    .from(groupMember)
    .innerJoin(group, eq(group.id, groupMember.groupId))
    .where(and(eq(groupMember.personId, personId), ne(group.kind, 'everyone')));
  const groupIds = ownGroups.map((g) => g.id);
  const who = groupIds.length ? or(eq(grant.personId, personId), inArray(grant.groupId, groupIds)) : eq(grant.personId, personId);
  const scope = communityId ? or(eq(grant.communityId, communityId), isNull(grant.communityId)) : isNull(grant.communityId);
  const rows = await db
    .select({ permission: grant.permission })
    .from(grant)
    .where(and(who, scope, ne(grant.permission, 'core.notes.leaders')));
  return rows.length > 0;
}
