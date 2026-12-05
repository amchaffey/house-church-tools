import type { Db } from '@hct/kernel-sdk';
import {
  and,
  church,
  community,
  communityModule,
  eq,
  grant,
  group,
  groupMember,
  listItem,
  moduleSeeded,
  person,
  sql,
} from '@hct/kernel-sdk/db';
import { pageSlugProblem, reservedSlugs } from '@hct/contracts';
import { ORPCError } from '@orpc/server';
import { freeSlug } from './page.ts';
import type { ModuleRegistry } from './registry.ts';

export const DEFAULT_STATUSES = [
  ['member', 'Member'],
  ['visitor', 'Visitor'],
  ['not_attending', 'Not attending'],
] as const;
export const DEFAULT_MEETING_KINDS = [
  ['regular', 'Regular'],
  ['prayer', 'Prayer night'],
  ['game', 'Game night'],
  ['service', 'Service'],
  ['no_childcare', 'No childcare'],
] as const;

const LEADERS_NOTES_MARKER = 'core:leaders-notes-grant';

/** Leaders can read notes marked Leaders. Backfill for house churches created before this grant existed: runs once (marker), so an admin's removal sticks. */
export async function ensureLeaderGrants(db: Db, communityId: string) {
  const [claimed] = await db
    .insert(moduleSeeded)
    .values({ communityId, moduleKey: LEADERS_NOTES_MARKER })
    .onConflictDoNothing()
    .returning();
  if (!claimed) return;
  const [leaders] = await db
    .select()
    .from(group)
    .where(and(eq(group.communityId, communityId), eq(group.kind, 'leaders')));
  if (!leaders) return;
  await db.insert(grant).values({ communityId, groupId: leaders.id, permission: 'core.notes.leaders' });
  await db.insert(moduleSeeded).values({ communityId, moduleKey: LEADERS_NOTES_MARKER }).onConflictDoNothing();
}

export async function getOrCreateChurch(db: Db, name = 'My Church') {
  const [c] = await db.select().from(church).limit(1);
  if (c) return c;
  const [n] = await db.insert(church).values({ name }).returning();
  return n!;
}

/**
 * Seed once per (community, module): the module's defaultGrants for Everyone and Leaders. One transaction; the `module_seeded`
 * insert is the claim, so two concurrent sweeps cannot seed twice.
 */
export async function seedModuleDefaults(db: Db, registry: ModuleRegistry, communityId: string) {
  await db.transaction(async (tx) => {
    const groups = await tx.select().from(group).where(eq(group.communityId, communityId));
    const byKind = (k: string) => groups.find((g) => g.kind === k);
    const everyone = byKind('everyone');
    const leaders = byKind('leaders');
    for (const m of registry.modules.values()) {
      const claimed = await tx.insert(moduleSeeded).values({ communityId, moduleKey: m.id }).onConflictDoNothing().returning();
      if (!claimed.length) continue;
      const rows: { communityId: string; groupId: string; permission: string }[] = [];
      for (const p of m.defaultGrants?.everyone ?? []) if (everyone) rows.push({ communityId, groupId: everyone.id, permission: p });
      for (const p of m.defaultGrants?.leaders ?? []) if (leaders) rows.push({ communityId, groupId: leaders.id, permission: p });
      if (rows.length) await tx.insert(grant).values(rows).onConflictDoNothing();
    }
  });
}

export interface NewCommunity {
  name: string;
  /** Address of the house church page (/<slug>). Left out: made from the name. Validated and unique. */
  slug?: string;
  /** module ids to switch on */
  modules?: string[];
  admins?: { firstName: string; lastName: string; email: string }[];
}

/** Throws BAD_REQUEST unless `slug` may be a page address: well formed, not an app path or module id, not used by another house church. */
export async function assertPageSlugAvailable(db: Db, registry: ModuleRegistry, slug: string, exceptCommunityId?: string) {
  const problem = pageSlugProblem(slug, registry.ids());
  if (problem) throw new ORPCError('BAD_REQUEST', { message: problem });
  const [taken] = await db.select({ id: community.id }).from(community).where(eq(community.pageSlug, slug));
  if (taken && taken.id !== exceptCommunityId) throw new ORPCError('BAD_REQUEST', { message: 'That page address is already used' });
}

/** Startup check: house churches whose page address is now an app path or module id. Logged, never fatal: the page stays unreachable until renamed. */
export async function findShadowedPageSlugs(db: Db, registry: ModuleRegistry) {
  const reserved = reservedSlugs(registry.ids());
  const rows = await db.select({ id: community.id, name: community.name, slug: community.pageSlug }).from(community);
  return rows.filter((r) => reserved.has(r.slug));
}

/** Creates a house church with Everyone/Admins/Leaders, the default grants and lists. Returns ids (invites are the caller's job). */
export async function createCommunity(db: Db, registry: ModuleRegistry, input: NewCommunity, opts: { reservedEmails?: string[] } = {}) {
  const reserved = new Set((opts.reservedEmails ?? []).map((e) => e.toLowerCase()));
  // Validate every admin before anything is created: no people from another house church, no reserved emails for new people.
  for (const a of input.admins ?? []) {
    const email = a.email.trim().toLowerCase();
    const [existing] = await db.select().from(person).where(sql`lower(${person.email}) = ${email}`);
    if (existing?.communityId) throw new ORPCError('BAD_REQUEST', { message: `${email} already belongs to a house church` });
    if (!existing && reserved.has(email)) throw new ORPCError('BAD_REQUEST', { message: 'That email address is reserved' });
  }
  if (input.slug !== undefined) await assertPageSlugAvailable(db, registry, input.slug);
  const ch = await getOrCreateChurch(db);
  const pageSlug = input.slug ?? (await freeSlug(db, input.name, registry.ids()));
  const [c] = await db.insert(community).values({ churchId: ch.id, name: input.name, pageSlug }).returning();
  const communityId = c!.id;
  const gs = await db
    .insert(group)
    .values([
      { communityId, name: 'Everyone', kind: 'everyone' as const },
      { communityId, name: 'Admins', kind: 'admins' as const },
      { communityId, name: 'Leaders', kind: 'leaders' as const },
    ])
    .returning();
  const admins = gs.find((g) => g.kind === 'admins')!;
  await db.insert(grant).values({ communityId, groupId: admins.id, permission: '*' });
  const leaders = gs.find((g) => g.kind === 'leaders')!;
  await db.insert(grant).values({ communityId, groupId: leaders.id, permission: 'core.notes.leaders' });
  await db.insert(moduleSeeded).values({ communityId, moduleKey: LEADERS_NOTES_MARKER }).onConflictDoNothing();
  await db
    .insert(listItem)
    .values([
      ...DEFAULT_STATUSES.map(([key, label], position) => ({ communityId, list: 'status' as const, key, label, position })),
      ...DEFAULT_MEETING_KINDS.map(([key, label], position) => ({ communityId, list: 'meeting_kind' as const, key, label, position })),
    ]);
  if (input.modules?.length)
    await db.insert(communityModule).values(input.modules.map((moduleKey) => ({ communityId, moduleKey, enabled: true })));
  await seedModuleDefaults(db, registry, communityId);
  const adminPeople: string[] = [];
  for (const a of input.admins ?? []) {
    const email = a.email.trim().toLowerCase();
    const [existing] = await db.select().from(person).where(sql`lower(${person.email}) = ${email}`);
    const p =
      existing ?? (await db.insert(person).values({ communityId, firstName: a.firstName, lastName: a.lastName, email }).returning())[0]!;
    if (existing && !existing.communityId) await db.update(person).set({ communityId }).where(eq(person.id, p.id));
    await db.insert(groupMember).values({ groupId: admins.id, personId: p.id }).onConflictDoNothing();
    adminPeople.push(p.id);
  }
  return { communityId, adminPersonIds: adminPeople };
}

export const enabledModules = async (db: Db, communityId: string) =>
  (
    await db
      .select()
      .from(communityModule)
      .where(and(eq(communityModule.communityId, communityId), eq(communityModule.enabled, true)))
  ).map((r) => r.moduleKey);

/** Idempotent: add default person statuses that older house churches lack (e.g. Not attending), without touching edits. */
export async function ensureDefaultStatuses(db: Db, communityId: string) {
  const have = await db
    .select()
    .from(listItem)
    .where(and(eq(listItem.communityId, communityId), eq(listItem.list, 'status')));
  const keys = new Set(have.map((r) => r.key));
  const missing = DEFAULT_STATUSES.filter(([key]) => !keys.has(key));
  if (!missing.length) return;
  const position = have.reduce((m, r) => Math.max(m, r.position), -1) + 1;
  await db
    .insert(listItem)
    .values(missing.map(([key, label], i) => ({ communityId, list: 'status' as const, key, label, position: position + i })))
    .onConflictDoNothing();
}
