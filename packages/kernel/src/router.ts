import {
  type GrantRule,
  MEETING_GROUP,
  PageSlug,
  PageVisibilityValue,
  capabilityContracts,
  evaluateCan,
  isBulkInvitable,
  linkGroup,
  uuidv7,
} from '@hct/contracts';
import type { Me } from '@hct/kernel-sdk/client';
import {
  and,
  asc,
  authSession,
  authUser,
  church,
  community,
  communityModule,
  desc,
  eq,
  fieldDef,
  grant,
  group,
  groupMember,
  gte,
  inArray,
  invite,
  isNull,
  listItem,
  meeting,
  moduleRelease,
  outbox,
  pageItem,
  householdMember,
  person,
  sql,
} from '@hct/kernel-sdk/db';
import { ORPCError, os } from '@orpc/server';
import { z } from 'zod';
import { loadGrants } from './access.ts';
import { assertPageSlugAvailable, createCommunity } from './communities.ts';
import { nextMeetingDate, replanAfterPatternChange } from './meetings.ts';
import {
  PAGE_GROUP_LABELS,
  canSee,
  communityBySlug,
  lookupPageItem,
  toItem,
  groupOf,
  hasToolPermissions,
  inCommunity,
  liveItems,
  sortPageItems,
} from './page.ts';
import { churchTimezone } from './church.ts';
import { FeedbackSubmitInput, type FeedbackRole } from './feedback.ts';
import { createPasswordAccount, peekInvite } from './identity.ts';
import type { Kernel, SessionUser } from './kernel.ts';
import { createNotify, getEmailConfig, previewEmail, sampleProps, sendTestEmail, setEmailConfig } from './notify.ts';
import { CORE_MODULES, effectiveMode } from './release.ts';

export interface KernelRequestContext {
  kernel: Kernel;
  user: SessionUser | null;
}

const base = os.$context<KernelRequestContext>();
const authed = base.use(async ({ context, next }) => {
  if (!context.user) throw new ORPCError('UNAUTHORIZED', { message: 'Sign in required' });
  return next({ context: { user: context.user } });
});
const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/** Needs a house church and `admin.manage` (the Admins group's `*` satisfies it). */
const houseAdmin = authed.use(async ({ context, next }) => {
  const { user, kernel } = context;
  if (!user.communityId) throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
  const grants = await loadGrants(kernel.db, user.personId, user.communityId);
  if (!evaluateCan(grants, 'admin.manage')) throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
  return next({ context: { communityId: user.communityId } });
});
/** Needs a house church and `core.page` (Admins hold it through `*`). */
const pageAdmin = authed.use(async ({ context, next }) => {
  const { user, kernel } = context;
  if (!user.communityId) throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
  const grants = await loadGrants(kernel.db, user.personId, user.communityId);
  if (!evaluateCan(grants, 'core.page')) throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
  return next({ context: { communityId: user.communityId } });
});
const churchAdmin = authed.use(async ({ context, next }) => {
  const grants = await loadGrants(context.kernel.db, context.user.personId, context.user.communityId);
  if (!evaluateCan(grants, 'church.admin')) throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
  return next({});
});
const developer = authed.use(async ({ context, next }) => {
  if (!context.user.isDeveloper) throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
  return next({});
});

const testSendAt = new Map<string, number>();
const name = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`;

async function buildMe(k: Kernel, user: SessionUser): Promise<Me> {
  const grants: GrantRule[] = await loadGrants(k.db, user.personId, user.communityId);
  let communityName: string | null = null;
  let pageSlug: string | null = null;
  let modules: Me['modules'] = [];
  if (user.communityId) {
    const [c] = await k.db.select().from(community).where(eq(community.id, user.communityId));
    communityName = c?.name ?? null;
    pageSlug = c?.pageSlug ?? null;
    const visible = await k.visibleModules(user.communityId, user.isDeveloper);
    modules = [...visible]
      .filter(([id]) => CORE_MODULES.has(id) || evaluateCan(grants, `${id}.access`))
      .map(([id, mode]) => ({ id, mode }));
  }
  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      personId: user.personId,
      communityId: user.communityId,
      communityName,
      pageSlug,
      hasTools: await hasToolPermissions(k.db, user.personId, user.communityId),
      isDeveloper: user.isDeveloper,
      isChurchAdmin: evaluateCan(grants, 'church.admin'),
      isAdmin: evaluateCan(grants, '*'),
    },
    grants,
    modules,
  };
}

async function sendInvite(k: Kernel, personId: string) {
  const [p] = await k.db.select().from(person).where(eq(person.id, personId));
  if (!p?.email) throw new ORPCError('BAD_REQUEST', { message: 'This person has no email' });
  const token = await k.createInvite(personId);
  const url = `${k.env.APP_URL}/invite/${token}`;
  // The link goes to the person's inbox only (in development the email is printed to the console and kept in the outbox).
  await createNotify(k.notifyDeps(), p.communityId).send('identity.invite', { personId }, { url });
}

/** The person, only if they belong to the admin's house church. */
async function personInCommunity(k: Kernel, communityId: string, personId: string) {
  const [p] = await k.db
    .select()
    .from(person)
    .where(and(eq(person.id, personId), eq(person.communityId, communityId)));
  if (!p) throw new ORPCError('NOT_FOUND', { message: 'Not found' });
  return p;
}

const id = z.object({ id: z.string() });

/** A link address an admin typed: https:// is added when missing; only http(s) is accepted. */
const LinkUrl = z
  .string()
  .trim()
  .max(2000)
  .transform((u) => (/^[a-z][a-z0-9+.-]*:/i.test(u) ? u : `https://${u}`))
  .refine((u) => {
    try {
      return /^https?:$/.test(new URL(u).protocol);
    } catch {
      return false;
    }
  }, 'Enter a web address (https://...)');
const LinkTitle = z.string().trim().min(1, 'Give the link a name').max(80);

/** Visibility groups an admin can switch for this house church, in page order: the meeting card, then the tools that publish and are switched on. */
async function pageGroups(k: Kernel, communityId: string) {
  const [enabled, items] = await Promise.all([
    k.enabledIn(communityId),
    inCommunity(k.db, communityId, (tx) =>
      tx.select({ module: pageItem.module }).from(pageItem).where(eq(pageItem.communityId, communityId)),
    ),
  ]);
  const publishing = new Set(items.map((i) => i.module));
  const tools = k.registry
    .ids()
    .filter((id) => enabled.get(id) === true && (id in PAGE_GROUP_LABELS || publishing.has(id)))
    .sort((a, b) => Object.keys(PAGE_GROUP_LABELS).indexOf(a) - Object.keys(PAGE_GROUP_LABELS).indexOf(b))
    .map((id) => ({ key: id, label: PAGE_GROUP_LABELS[id] ?? id }));
  return [{ key: MEETING_GROUP, label: 'Next meeting' }, ...tools];
}

const pageLinks = (k: Kernel, communityId: string) =>
  inCommunity(k.db, communityId, (tx) =>
    tx
      .select()
      .from(pageItem)
      .where(and(eq(pageItem.communityId, communityId), eq(pageItem.module, 'core'), eq(pageItem.kind, 'link')))
      .orderBy(asc(pageItem.sort), asc(pageItem.publishedAt)),
  );
const setVisibilityKey = (k: Kernel, communityId: string, key: string, value: 'anyone' | 'members') =>
  k.db
    .update(community)
    .set({ pageVisibility: sql`${community.pageVisibility} || jsonb_build_object(${key}::text, ${value}::text)` })
    .where(eq(community.id, communityId));

export const kernelRouter = {
  me: authed.handler(({ context }) => buildMe(context.kernel, context.user)),

  /** Browser-callable capabilities (contract `client: true`). */
  capability: authed.input(z.object({ name: z.string(), input: z.unknown() })).handler(async ({ context, input }) => {
    const contract = capabilityContracts[input.name as keyof typeof capabilityContracts];
    if (!contract?.client) throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
    if (!context.user.communityId) return contract.multi ? [] : null;
    const args = { ...(input.input as Record<string, unknown>) };
    if ('viewerId' in contract.input.def.shape ? true : 'viewerId' in args) args.viewerId = context.user.personId;
    const ctx = context.kernel.context({ moduleId: 'core', communityId: context.user.communityId, user: context.user });
    const r = await context.kernel.callCapability(input.name, args, ctx, context.user.isDeveloper);
    return contract.multi ? r.flat() : (r[0] ?? null);
  }),

  link: {
    /** Verify a signed link (GET-like, no side effects). */
    peek: base.input(z.object({ token: z.string() })).handler(async ({ context, input }) => {
      const l = context.kernel.verifyLink(input.token);
      if (!l) throw new ORPCError('NOT_FOUND', { message: 'This link is not valid' });
      const [row] = await context.kernel.db
        .select({ p: person, c: community })
        .from(person)
        .leftJoin(community, eq(community.id, person.communityId))
        .where(eq(person.id, l.personId));
      if (!row || row.p.archivedAt) throw new ORPCError('NOT_FOUND', { message: 'This link is not valid' });
      const available = !!row.c && !row.c.archivedAt && (await context.kernel.linkModuleAvailable(row.c.id, l.module));
      return { ...l, available, person: { id: row.p.id, name: name(row.p) }, communityName: row.c?.name ?? null };
    }),
  },

  /** The next meetings (and the one in progress), cancelled ones included so lists can show them struck through. */
  meetings: {
    upcoming: authed
      .input(z.object({ limit: z.number().int().min(1).max(30).default(6) }).default({ limit: 6 }))
      .handler(async ({ context, input }) => {
        if (!context.user.communityId) return [];
        const ctx = context.kernel.context({ moduleId: 'core', communityId: context.user.communityId, user: context.user });
        return ctx.meetings.list({ from: new Date(Date.now() - 4 * 3600_000), includeCancelled: true, limit: input.limit });
      }),
  },

  /** The house church page. Public: works signed out (the viewer is a visitor then). */
  page: {
    get: base.input(z.object({ slug: z.string().min(1).max(100) })).handler(async ({ context, input }) => {
      const { kernel: k, user } = context;
      const c = await communityBySlug(k.db, input.slug);
      if (!c) throw new ORPCError('NOT_FOUND', { message: 'Not found' });
      const member = !!user && user.communityId === c.id;
      const isDeveloper = user?.isDeveloper ?? false;
      const vis = c.pageVisibility;
      const [live, firstName] = await Promise.all([
        liveItems(k, c.id, { isDeveloper }),
        user
          ? k.db
              .select({ f: person.firstName })
              .from(person)
              .where(eq(person.id, user.personId))
              .then((r) => r[0]?.f)
          : undefined,
      ]);
      const items = sortPageItems(live.map((r) => ({ ...r, group: groupOf(r) }))).map((r) => {
        const locked = !canSee(vis, r.group, member);
        return locked
          ? { id: r.id, module: r.module, kind: r.kind, title: r.title, section: r.section, locked: true as const }
          : { ...toItem(r), url: r.url, locked: false as const };
      });
      let meetingCard:
        | null
        | { locked: true }
        | {
            id: string;
            startsAt: Date;
            endsAt: Date;
            cancelled: boolean;
            title: string | null;
            location: string | null;
            note: string | null;
            fragments: { key: string; label: string; text: string; href?: string; order: number }[];
          } = null;
      const [next] = await k.db
        .select()
        .from(meeting)
        .where(and(eq(meeting.communityId, c.id), gte(meeting.endsAt, new Date())))
        .orderBy(asc(meeting.startsAt))
        .limit(1);
      if (next) {
        if (!canSee(vis, MEETING_GROUP, member)) meetingCard = { locked: true };
        else {
          const ctx = k.context({ moduleId: 'core', communityId: c.id, user: member ? user : null });
          const frags = await k.callCapability('meeting.fragments', { meetingIds: [next.id] }, ctx, isDeveloper);
          meetingCard = {
            id: next.id,
            startsAt: next.startsAt,
            endsAt: next.endsAt,
            cancelled: next.status === 'cancelled',
            title: next.title,
            location: next.location,
            note: next.note,
            fragments: (frags.flat() as { key: string; label: string; text: string; href?: string; order: number }[])
              .map(({ key, label, text, href, order }) => ({ key, label, text, href, order }))
              .sort((a, b) => a.order - b.order),
          };
        }
      }
      return {
        community: {
          slug: c.pageSlug,
          name: c.name,
          verse: c.pageVerse,
          glassSeed: c.glassSeed,
          glassEnabled: c.glassEnabled,
          timezone: await churchTimezone(k.db),
        },
        viewer: { signedIn: !!user, member, personId: member ? user!.personId : null, firstName },
        meeting: meetingCard,
        items,
      };
    }),
  },

  /**
   * One item for a bubble (`/<slug>/<itemId>`), public. With a signed link token (`?t=` on the bubble URL) the viewer is the
   * link's person for this item only. `locked` = the viewer may not see it yet (sign in); then only the title is returned.
   */
  pageItem: {
    get: base
      .input(z.object({ slug: z.string().min(1).max(100), itemId: z.string().min(1).max(100), token: z.string().max(2000).optional() }))
      .handler(async ({ context, input }) => {
        const { kernel: k, user } = context;
        const { community: c, row, viewer, visible } = await lookupPageItem(k, input, { user, linkToken: input.token ?? null });
        const community = { slug: c.pageSlug, name: c.name, glassSeed: c.glassSeed, glassEnabled: c.glassEnabled };
        const [first] = viewer.personId
          ? await k.db.select({ f: person.firstName }).from(person).where(eq(person.id, viewer.personId))
          : [];
        const v = { ...viewer, signedIn: !!user, firstName: first?.f };
        if (!visible)
          return {
            community,
            viewer: v,
            locked: true as const,
            item: { id: row.id, module: row.module, kind: row.kind, title: row.title },
          };
        return { community, viewer: v, locked: false as const, item: { ...toItem(row), url: row.url } };
      }),
  },

  /** The Landing Page tool: who sees what, the verse, the admin's own links. Needs `core.page`. */
  pageAdmin: {
    get: pageAdmin.handler(async ({ context }) => {
      const k = context.kernel;
      const [c] = await k.db.select().from(community).where(eq(community.id, context.communityId));
      const links = await pageLinks(k, context.communityId);
      return {
        slug: c!.pageSlug,
        verse: c!.pageVerse,
        groups: (await pageGroups(k, context.communityId)).map((g) => ({ ...g, value: c!.pageVisibility[g.key] ?? ('members' as const) })),
        links: links.map((l) => ({
          id: l.id,
          title: l.title,
          url: l.url ?? '',
          value: c!.pageVisibility[linkGroup(l.id)] ?? ('members' as const),
        })),
      };
    }),
    setVisibility: pageAdmin.input(z.object({ group: z.string(), value: PageVisibilityValue })).handler(async ({ context, input }) => {
      const k = context.kernel;
      const known = (await pageGroups(k, context.communityId)).some((g) => g.key === input.group);
      const isLink = (await pageLinks(k, context.communityId)).some((l) => input.group === linkGroup(l.id));
      if (!known && !isLink) throw new ORPCError('BAD_REQUEST', { message: 'Unknown item' });
      await setVisibilityKey(k, context.communityId, input.group, input.value);
    }),
    setVerse: pageAdmin.input(z.object({ verse: z.string().trim().max(400) })).handler(async ({ context, input }) => {
      await context.kernel.db.update(community).set({ pageVerse: input.verse }).where(eq(community.id, context.communityId));
    }),
    /** `index` and `value` let an Undo put a deleted link back where it was, with its visibility. */
    addLink: pageAdmin
      .input(
        z.object({
          title: LinkTitle,
          url: LinkUrl,
          value: PageVisibilityValue.default('members'),
          index: z.number().int().min(0).optional(),
        }),
      )
      .handler(async ({ context, input }) => {
        const k = context.kernel;
        const id = uuidv7();
        const links = await pageLinks(k, context.communityId);
        const order = links.map((l) => l.id);
        order.splice(input.index ?? order.length, 0, id);
        await inCommunity(k.db, context.communityId, async (tx) => {
          await tx.insert(pageItem).values({
            id,
            communityId: context.communityId,
            module: 'core',
            key: `link:${id}`,
            kind: 'link',
            title: input.title,
            url: input.url,
            section: 'always',
          });
          for (const [sort, lid] of order.entries()) await tx.update(pageItem).set({ sort }).where(eq(pageItem.id, lid));
        });
        await setVisibilityKey(k, context.communityId, linkGroup(id), input.value);
        return { id };
      }),
    updateLink: pageAdmin
      .input(z.object({ id: z.string(), title: LinkTitle.optional(), url: LinkUrl.optional() }))
      .handler(async ({ context, input }) => {
        const { id: lid, ...patch } = input;
        await inCommunity(context.kernel.db, context.communityId, (tx) =>
          tx
            .update(pageItem)
            .set(patch)
            .where(
              and(
                eq(pageItem.id, lid),
                eq(pageItem.communityId, context.communityId),
                eq(pageItem.module, 'core'),
                eq(pageItem.kind, 'link'),
              ),
            ),
        );
      }),
    reorderLinks: pageAdmin.input(z.object({ ids: z.array(z.string()) })).handler(async ({ context, input }) => {
      await inCommunity(context.kernel.db, context.communityId, async (tx) => {
        for (const [sort, lid] of input.ids.entries())
          await tx
            .update(pageItem)
            .set({ sort })
            .where(
              and(
                eq(pageItem.id, lid),
                eq(pageItem.communityId, context.communityId),
                eq(pageItem.module, 'core'),
                eq(pageItem.kind, 'link'),
              ),
            );
      });
    }),
    deleteLink: pageAdmin.input(id).handler(async ({ context, input }) => {
      const k = context.kernel;
      await inCommunity(k.db, context.communityId, (tx) =>
        tx
          .delete(pageItem)
          .where(
            and(
              eq(pageItem.id, input.id),
              eq(pageItem.communityId, context.communityId),
              eq(pageItem.module, 'core'),
              eq(pageItem.kind, 'link'),
            ),
          ),
      );
      await k.db
        .update(community)
        .set({ pageVisibility: sql`${community.pageVisibility} - ${linkGroup(input.id)}::text` })
        .where(eq(community.id, context.communityId));
    }),
  },

  invite: {
    peek: base.input(z.object({ token: z.string() })).handler(async ({ context, input }) => {
      const i = await peekInvite(context.kernel.db, input.token);
      return i ? { valid: true as const, name: i.name, email: i.email } : { valid: false as const };
    }),
    accept: base.input(z.object({ token: z.string(), password: z.string().min(8) })).handler(async ({ context, input }) => {
      const i = await peekInvite(context.kernel.db, input.token);
      if (!i) throw new ORPCError('BAD_REQUEST', { message: 'This invite link has already been used. Sign in instead.' });
      await createPasswordAccount(context.kernel.auth, i.personId, context.kernel.db, input.password);
      return { email: i.email };
    }),
  },

  accounts: {
    list: houseAdmin.handler(async ({ context }) => {
      const k = context.kernel;
      const people = await k.db
        .select()
        .from(person)
        .where(and(eq(person.communityId, context.communityId), isNull(person.archivedAt)))
        .orderBy(asc(person.lastName));
      const users = await k.db
        .select({ personId: authUser.personId, id: authUser.id })
        .from(authUser)
        .where(inArray(authUser.personId, people.map((p) => p.id).concat('00000000-0000-0000-0000-000000000000')));
      const sess = users.length
        ? await k.db
            .select({ userId: authSession.userId, last: sql<Date>`max(${authSession.createdAt})` })
            .from(authSession)
            .groupBy(authSession.userId)
        : [];
      const invites = await k.db.select({ personId: invite.personId }).from(invite);
      const roles = await k.db.select({ personId: householdMember.personId, role: householdMember.role }).from(householdMember);
      return people.map((p) => {
        const u = users.find((x) => x.personId === p.id);
        return {
          personId: p.id,
          name: name(p),
          email: p.email,
          personStatus: p.status,
          householdRole: (roles.find((r) => r.personId === p.id)?.role ?? null) as 'adult' | 'child' | null,
          status: u ? ('active' as const) : invites.some((i) => i.personId === p.id) ? ('invited' as const) : ('not_invited' as const),
          lastSignIn: u ? (sess.find((s) => s.userId === u.id)?.last ?? null) : null,
        };
      });
    }),
    invite: houseAdmin.input(z.object({ personId: z.string() })).handler(async ({ context, input }) => {
      await personInCommunity(context.kernel, context.communityId, input.personId);
      await sendInvite(context.kernel, input.personId);
      return { sent: true as const };
    }),
    /** Invites every adult member who has an email and no account or invite yet (children and visitors are never bulk-invited). */
    inviteAll: houseAdmin.handler(async ({ context }) => {
      const k = context.kernel;
      const people = await k.db
        .select()
        .from(person)
        .where(and(eq(person.communityId, context.communityId), isNull(person.archivedAt), eq(person.status, 'member')));
      const roles = await k.db.select({ personId: householdMember.personId, role: householdMember.role }).from(householdMember);
      const have = new Set([
        ...(await k.db.select({ p: authUser.personId }).from(authUser)).map((r) => r.p),
        ...(await k.db.select({ p: invite.personId }).from(invite)).map((r) => r.p),
      ]);
      // One bulk send per house church at a time (a double click would otherwise send every invite twice).
      const lock = await k.database.pool.connect();
      try {
        const ok = (
          await lock.query<{ ok: boolean }>("select pg_try_advisory_lock(hashtext('inviteAll:' || $1)) as ok", [context.communityId])
        ).rows[0]?.ok;
        if (!ok) return { sent: 0, failed: [] as { personId: string; name: string }[], busy: true as const };
        let sent = 0;
        const failed: { personId: string; name: string }[] = [];
        for (const p of people) {
          const householdRole = roles.find((r) => r.personId === p.id)?.role ?? null;
          if (have.has(p.id) || !isBulkInvitable({ personStatus: p.status, email: p.email, householdRole })) continue;
          try {
            await sendInvite(k, p.id);
            sent++;
          } catch (e) {
            console.error('[inviteAll]', p.id, e);
            failed.push({ personId: p.id, name: name(p) });
          }
        }
        return { sent, failed, busy: false as const };
      } finally {
        await lock.query("select pg_advisory_unlock(hashtext('inviteAll:' || $1))", [context.communityId]).catch(() => {});
        lock.release();
      }
    }),
    signOutEverywhere: houseAdmin.input(z.object({ personId: z.string() })).handler(async ({ context, input }) => {
      await personInCommunity(context.kernel, context.communityId, input.personId);
      const [u] = await context.kernel.db.select().from(authUser).where(eq(authUser.personId, input.personId));
      if (u) await context.kernel.db.delete(authSession).where(eq(authSession.userId, u.id));
    }),
    sendReset: houseAdmin.input(z.object({ personId: z.string() })).handler(async ({ context, input }) => {
      const p = await personInCommunity(context.kernel, context.communityId, input.personId);
      if (p.email) await context.kernel.auth.api.requestPasswordReset({ body: { email: p.email, redirectTo: '/reset-password' } });
    }),
  },

  permissions: { list: houseAdmin.handler(({ context }) => context.kernel.registry.permissions().filter((p) => p.key !== 'church.admin')) },

  groups: {
    list: houseAdmin.handler(async ({ context }) => {
      const k = context.kernel;
      const gs = await k.db.select().from(group).where(eq(group.communityId, context.communityId)).orderBy(asc(group.name));
      const ms = await k.db
        .select()
        .from(groupMember)
        .where(inArray(groupMember.groupId, gs.map((g) => g.id).concat('00000000-0000-0000-0000-000000000000')));
      const gr = await k.db.select().from(grant).where(eq(grant.communityId, context.communityId));
      return gs.map((g) => ({
        ...g,
        memberIds: ms.filter((m) => m.groupId === g.id).map((m) => m.personId),
        grants: gr.filter((x) => x.groupId === g.id).map((x) => ({ id: x.id, permission: x.permission, scope: x.scope })),
      }));
    }),
    create: houseAdmin.input(z.object({ name: z.string().min(1) })).handler(async ({ context, input }) => {
      const [g] = await context.kernel.db.insert(group).values({ communityId: context.communityId, name: input.name }).returning();
      return g!;
    }),
    remove: houseAdmin.input(id).handler(async ({ context, input }) => {
      await context.kernel.db
        .delete(group)
        .where(and(eq(group.id, input.id), eq(group.communityId, context.communityId), eq(group.kind, 'custom')));
    }),
    setMembers: houseAdmin.input(z.object({ id: z.string(), personIds: z.array(z.string()) })).handler(async ({ context, input }) => {
      const db = context.kernel.db;
      const [g] = await db
        .select()
        .from(group)
        .where(and(eq(group.id, input.id), eq(group.communityId, context.communityId)));
      if (!g || g.kind === 'everyone') throw new ORPCError('BAD_REQUEST', { message: 'Membership in the Everyone group is automatic' });
      const ids = [...new Set(input.personIds)];
      if (ids.length) {
        const found = await db
          .select({ id: person.id })
          .from(person)
          .where(and(inArray(person.id, ids), eq(person.communityId, context.communityId)));
        if (found.length !== ids.length)
          throw new ORPCError('BAD_REQUEST', { message: 'Everyone in a group must be in this house church' });
      }
      await db.transaction(async (tx) => {
        await tx.delete(groupMember).where(eq(groupMember.groupId, g.id));
        if (ids.length) await tx.insert(groupMember).values(ids.map((personId) => ({ groupId: g.id, personId })));
      });
    }),
  },

  grants: {
    add: houseAdmin
      .input(
        z.object({ groupId: z.string().optional(), personId: z.string().optional(), permission: z.string(), scope: z.string().nullish() }),
      )
      .handler(async ({ context, input }) => {
        if (input.permission === 'church.admin') throw new ORPCError('FORBIDDEN', { message: 'Not available to you' });
        if (!!input.groupId === !!input.personId) throw new ORPCError('BAD_REQUEST', { message: 'Give a group or a person' });
        const known = input.permission === '*' || context.kernel.registry.permissions().some((p) => p.key === input.permission);
        if (!known) throw new ORPCError('BAD_REQUEST', { message: 'Unknown permission' });
        const db = context.kernel.db;
        if (input.groupId) {
          const [own] = await db
            .select({ id: group.id })
            .from(group)
            .where(and(eq(group.id, input.groupId), eq(group.communityId, context.communityId)));
          if (!own) throw new ORPCError('NOT_FOUND', { message: 'Not found' });
        } else await personInCommunity(context.kernel, context.communityId, input.personId!);
        const [g] = await db
          .insert(grant)
          .values({
            communityId: context.communityId,
            groupId: input.groupId ?? null,
            personId: input.personId ?? null,
            permission: input.permission,
            scope: input.scope ?? null,
          })
          .returning();
        return g!;
      }),
    remove: houseAdmin.input(id).handler(async ({ context, input }) => {
      await context.kernel.db.delete(grant).where(and(eq(grant.id, input.id), eq(grant.communityId, context.communityId)));
    }),
    list: houseAdmin.handler(({ context }) => context.kernel.db.select().from(grant).where(eq(grant.communityId, context.communityId))),
  },

  fields: {
    list: houseAdmin.handler(({ context }) =>
      context.kernel.db.select().from(fieldDef).where(eq(fieldDef.communityId, context.communityId)).orderBy(asc(fieldDef.position)),
    ),
    save: houseAdmin
      .input(
        z.object({
          id: z.string().optional(),
          key: z.string().regex(/^[a-z][a-z0-9_]*$/),
          label: z.string(),
          type: z.enum(['text', 'number', 'date', 'boolean', 'select', 'multiselect', 'person']),
          options: z.array(z.string()).default([]),
          showInDirectory: z.boolean().default(false),
          visibleTo: z.enum(['everyone', 'leaders', 'admins']).default('everyone'),
        }),
      )
      .handler(async ({ context, input }) => {
        const { id: fid, ...v } = input;
        if (fid)
          await context.kernel.db
            .update(fieldDef)
            .set(v)
            .where(and(eq(fieldDef.id, fid), eq(fieldDef.communityId, context.communityId)));
        else await context.kernel.db.insert(fieldDef).values({ ...v, communityId: context.communityId });
      }),
    remove: houseAdmin.input(id).handler(async ({ context, input }) => {
      await context.kernel.db.delete(fieldDef).where(and(eq(fieldDef.id, input.id), eq(fieldDef.communityId, context.communityId)));
    }),
  },

  lists: {
    list: houseAdmin.handler(({ context }) =>
      context.kernel.db
        .select()
        .from(listItem)
        .where(eq(listItem.communityId, context.communityId))
        .orderBy(asc(listItem.list), asc(listItem.position)),
    ),
    save: houseAdmin
      .input(
        z.object({
          list: z.enum(['status', 'meeting_kind']),
          key: z.string(),
          label: z.string(),
          position: z.number().default(0),
          archived: z.boolean().default(false),
        }),
      )
      .handler(async ({ context, input }) => {
        await context.kernel.db
          .insert(listItem)
          .values({ ...input, communityId: context.communityId })
          .onConflictDoUpdate({
            target: [listItem.communityId, listItem.list, listItem.key],
            set: { label: input.label, position: input.position, archived: input.archived },
          });
      }),
  },

  community: {
    get: authed.handler(async ({ context }) => {
      if (!context.user.communityId) return null;
      const [c] = await context.kernel.db.select().from(community).where(eq(community.id, context.user.communityId));
      return c ? { ...c, timezone: await churchTimezone(context.kernel.db) } : null;
    }),
    update: houseAdmin
      .input(
        z.object({
          name: z.string().optional(),
          meetingWeekday: z.number().int().min(0).max(6).optional(),
          startTime: z.string().optional(),
          endTime: z.string().optional(),
          everyNWeeks: z.number().int().min(1).optional(),
          glassSeed: z.number().int().optional(),
          glassEnabled: z.boolean().optional(),
        }),
      )
      .handler(async ({ context, input }) => {
        const db = context.kernel.db;
        const [before] = await db.select().from(community).where(eq(community.id, context.communityId));
        // Every N weeks counts from the next meeting after a change to the day or the interval.
        const timezone = await churchTimezone(db);
        const reanchor =
          before &&
          (input.meetingWeekday !== undefined || input.everyNWeeks !== undefined) &&
          ((input.meetingWeekday ?? before.meetingWeekday) !== before.meetingWeekday ||
            (input.everyNWeeks ?? before.everyNWeeks) !== before.everyNWeeks ||
            !before.patternStart);
        const patternStart = reanchor ? nextMeetingDate({ ...before, ...input, timezone }, new Date()) : null;
        await db
          .update(community)
          .set({ ...input, ...(patternStart ? { patternStart } : {}) })
          .where(eq(community.id, context.communityId));
        if (before) await replanAfterPatternChange(db, context.communityId, { ...before, timezone }, new Date());
      }),
  },

  emails: {
    list: houseAdmin.handler(async ({ context }) => {
      const k = context.kernel;
      const cfg = await getEmailConfig(k.db, context.communityId);
      const since = new Date(Date.now() - 30 * 86400000);
      const counts = await k.db
        .select({ t: sql<string>`${outbox.meta}->>'template'`, n: sql<number>`count(*)::int` })
        .from(outbox)
        .where(
          and(
            eq(outbox.communityId, context.communityId),
            eq(outbox.kind, 'email'),
            eq(outbox.status, 'sent'),
            sql`coalesce(${outbox.meta}->>'test', '') <> 'true'`,
            gte(outbox.createdAt, since),
          ),
        )
        .groupBy(sql`${outbox.meta}->>'template'`);
      const enabled = await k.enabledIn(context.communityId);
      return k.registry
        .emails()
        .filter((e) => CORE_MODULES.has(e.moduleId) || enabled.get(e.moduleId))
        .map(({ moduleId, def }) => ({
          key: def.key,
          module: moduleId,
          name: def.name,
          trigger: def.trigger,
          defaultTiming: def.defaultTiming ?? null,
          defaultSubject: def.subject,
          defaultOpening: def.opening,
          variables: def.variables ?? [],
          config: cfg[def.key] ?? {},
          enabled: cfg[def.key]?.enabled ?? def.defaultEnabled ?? true,
          locked: def.key.startsWith('identity.'),
          sent30d: counts.find((c) => c.t === def.key)?.n ?? 0,
        }));
    }),
    update: houseAdmin
      .input(
        z.object({
          key: z.string(),
          enabled: z.boolean().optional(),
          subject: z.string().optional(),
          opening: z.string().optional(),
          timing: z.string().optional(),
        }),
      )
      .handler(async ({ context, input }) => {
        if (!context.kernel.registry.email(input.key)) throw new ORPCError('NOT_FOUND', { message: 'Unknown email' });
        const { key, ...entry } = input;
        const cur = (await getEmailConfig(context.kernel.db, context.communityId))[key] ?? {};
        await setEmailConfig(context.kernel.db, context.communityId, key, { ...cur, ...entry });
      }),
    sendTest: houseAdmin
      .input(
        z.object({
          key: z.string(),
          props: z.record(z.string(), z.unknown()).optional(),
          subject: z.string().max(300).optional(),
          opening: z.string().max(2000).optional(),
        }),
      )
      .handler(async ({ context, input }) => {
        const def = context.kernel.registry.email(input.key)?.def;
        if (!def) throw new ORPCError('NOT_FOUND', { message: 'Unknown email' });
        // At most one test send per admin every 10 seconds.
        const last = testSendAt.get(context.user.id) ?? 0;
        if (Date.now() - last < 10_000)
          throw new ORPCError('TOO_MANY_REQUESTS', { message: 'Wait a few seconds before sending another test' });
        testSendAt.set(context.user.id, Date.now());
        return sendTestEmail(
          context.kernel.notifyDeps(),
          context.communityId,
          input.key,
          context.user.personId,
          input.props ?? sampleProps(def.props) ?? {},
          { subject: input.subject, opening: input.opening },
        );
      }),
    preview: houseAdmin
      .input(z.object({ key: z.string(), subject: z.string().optional(), opening: z.string().optional() }))
      .handler(async ({ context, input }) => {
        if (!context.kernel.registry.email(input.key)) throw new ORPCError('NOT_FOUND', { message: 'Unknown email' });
        const [me] = await context.kernel.db.select().from(person).where(eq(person.id, context.user.personId));
        const { key, ...override } = input;
        return previewEmail(
          context.kernel.notifyDeps(),
          context.communityId,
          key,
          { firstName: me?.firstName ?? 'Friend', email: me?.email ?? null },
          override,
        );
      }),
    smtpConfigured: houseAdmin.handler(({ context }) => ({ configured: context.kernel.mailer.configured })),
  },

  church: {
    get: churchAdmin.handler(async ({ context }) => (await context.kernel.db.select().from(church).limit(1))[0] ?? null),
    update: churchAdmin
      .input(
        z.object({
          name: z.string().optional(),
          ccliLicenseNo: z.string().nullish(),
          usageLine: z.string().optional(),
          timezone: z.string().refine(isTimeZone, 'Unknown time zone').optional(),
        }),
      )
      .handler(async ({ context, input }) => {
        const db = context.kernel.db;
        const [c] = await db.select().from(church).limit(1);
        if (!c) return;
        await db.update(church).set(input).where(eq(church.id, c.id));
        if (input.timezone && input.timezone !== c.timezone) {
          // Every house church's upcoming meetings move to the same wall-clock time in the new zone.
          const cs = await db.select().from(community).where(isNull(community.archivedAt));
          for (const h of cs) await replanAfterPatternChange(db, h.id, { ...h, timezone: c.timezone }, new Date());
        }
      }),
    communities: churchAdmin.handler(async ({ context }) => {
      const k = context.kernel;
      const cs = await k.db.select().from(community).orderBy(asc(community.name));
      const out = [];
      for (const c of cs) {
        const [{ n } = { n: 0 }] = await k.db
          .select({ n: sql<number>`count(*)::int` })
          .from(person)
          .where(and(eq(person.communityId, c.id), isNull(person.archivedAt)));
        const mods = await k.db.select().from(communityModule).where(eq(communityModule.communityId, c.id));
        const admins = await k.db
          .select({ p: person })
          .from(group)
          .innerJoin(groupMember, eq(groupMember.groupId, group.id))
          .innerJoin(person, eq(person.id, groupMember.personId))
          .where(and(eq(group.communityId, c.id), eq(group.kind, 'admins')));
        out.push({
          id: c.id,
          name: c.name,
          slug: c.pageSlug,
          archivedAt: c.archivedAt,
          memberCount: n,
          modules: mods.filter((m) => m.enabled).map((m) => m.moduleKey),
          admins: admins.map((a) => ({ id: a.p.id, name: name(a.p), email: a.p.email })),
        });
      }
      return out;
    }),
    createCommunity: churchAdmin
      .input(
        z.object({
          name: z.string().min(1),
          /** Address of the house church page. Left out: made from the name. */
          slug: PageSlug.optional(),
          modules: z.array(z.string()).default([]),
          admins: z.array(z.object({ firstName: z.string(), lastName: z.string(), email: z.email() })).default([]),
        }),
      )
      .handler(async ({ context, input }) => {
        const r = await createCommunity(context.kernel.db, context.kernel.registry, input, {
          reservedEmails: context.kernel.reservedEmails(),
        });
        for (const pid of r.adminPersonIds) await sendInvite(context.kernel, pid);
        return r;
      }),
    /** Changes the address of a house church's page. Old links and printed QR codes stop working. Same checks as when adding. */
    setPageSlug: churchAdmin.input(z.object({ id: z.string(), slug: PageSlug })).handler(async ({ context, input }) => {
      const { db, registry } = context.kernel;
      const [c] = await db.select({ id: community.id }).from(community).where(eq(community.id, input.id));
      if (!c) throw new ORPCError('NOT_FOUND', { message: 'House church not found' });
      await assertPageSlugAvailable(db, registry, input.slug, c.id);
      await db.update(community).set({ pageSlug: input.slug }).where(eq(community.id, c.id));
      return { slug: input.slug };
    }),
    setArchived: churchAdmin.input(z.object({ id: z.string(), archived: z.boolean() })).handler(async ({ context, input }) => {
      await context.kernel.db
        .update(community)
        .set({ archivedAt: input.archived ? new Date() : null })
        .where(eq(community.id, input.id));
    }),
    setModule: churchAdmin
      .input(z.object({ communityId: z.string(), moduleKey: z.string(), enabled: z.boolean() }))
      .handler(async ({ context, input }) => {
        if (CORE_MODULES.has(input.moduleKey) || !context.kernel.registry.get(input.moduleKey))
          throw new ORPCError('BAD_REQUEST', { message: 'Unknown tool' });
        await context.kernel.db
          .insert(communityModule)
          .values(input)
          .onConflictDoUpdate({ target: [communityModule.communityId, communityModule.moduleKey], set: { enabled: input.enabled } });
      }),
    admins: churchAdmin.handler(async ({ context }) => {
      const rows = await context.kernel.db
        .select({ p: person })
        .from(grant)
        .innerJoin(person, eq(person.id, grant.personId))
        .where(and(eq(grant.permission, 'church.admin'), isNull(grant.communityId)));
      return rows.map((r) => ({ id: r.p.id, name: name(r.p), email: r.p.email }));
    }),
    addAdmin: churchAdmin.input(z.object({ personId: z.string() })).handler(async ({ context, input }) => {
      await context.kernel.db.insert(grant).values({ communityId: null, personId: input.personId, permission: 'church.admin' });
    }),
    removeAdmin: churchAdmin.input(z.object({ personId: z.string() })).handler(async ({ context, input }) => {
      await context.kernel.db
        .delete(grant)
        .where(and(eq(grant.personId, input.personId), eq(grant.permission, 'church.admin'), isNull(grant.communityId)));
    }),
    /** Every tool with its release mode, so the church admin can see which ones house churches cannot use yet. */
    availableModules: churchAdmin.handler(async ({ context }) => {
      const modes = await context.kernel.releaseModes();
      return context.kernel.registry.ids().map((id) => ({ id, mode: effectiveMode(id, modes.get(id)) }));
    }),
  },

  /** Problem reports, ideas and questions from signed-in members. They become GitHub issues (see feedback.ts). */
  feedback: {
    submit: authed.input(FeedbackSubmitInput).handler(async ({ context, input }) => {
      const { user, kernel } = context;
      let role: FeedbackRole = 'member';
      if (user.isDeveloper) role = 'developer';
      else {
        const grants = await loadGrants(kernel.db, user.personId, user.communityId);
        if (evaluateCan(grants, 'church.admin') || evaluateCan(grants, 'admin.manage')) role = 'admin';
      }
      const r = await kernel.feedback.submit(user, role, input);
      return { id: r.id, firstName: user.name.split(' ')[0] ?? user.name };
    }),
  },

  developer: {
    feedback: developer
      .input(z.object({ limit: z.number().int().min(1).max(500).default(100) }).default({ limit: 100 }))
      .handler(async ({ context, input }) => ({
        github: context.kernel.feedback.status(),
        reports: await context.kernel.feedback.list(input.limit),
      })),
    feedbackRetry: developer
      .input(z.object({ id: z.number().int() }))
      .handler(({ context, input }) => context.kernel.feedback.retry(input.id)),
    /** A report from the developer to prove the whole path works (limits do not apply to the developer). */
    feedbackTest: developer.handler(async ({ context }) => {
      const r = await context.kernel.feedback.submit(context.user, 'developer', {
        kind: 'question',
        body: 'This is a test report from Developer > Feedback. You can close this issue.',
        context: {
          path: '/developer',
          route: '/developer',
          toolName: 'Developer',
          viewport: { w: 0, h: 0 },
          theme: 'light',
          reducedMotion: false,
          pwa: false,
          userAgent: 'Developer page test',
          errors: [],
        },
      });
      return { id: r.id };
    }),
    releases: developer.handler(async ({ context }) => {
      const modes = await context.kernel.releaseModes();
      return context.kernel.registry.ids().map((id) => ({ id, mode: effectiveMode(id, modes.get(id)), stored: modes.has(id) }));
    }),
    setRelease: developer
      .input(z.object({ module: z.string(), mode: z.enum(['develop', 'test', 'live']) }))
      .handler(async ({ context, input }) => {
        if (!context.kernel.registry.get(input.module)) throw new ORPCError('NOT_FOUND', { message: 'Unknown tool' });
        await context.kernel.db
          .insert(moduleRelease)
          .values({ module: input.module, mode: input.mode, changedBy: context.user.personId, changedAt: new Date() })
          .onConflictDoUpdate({
            target: moduleRelease.module,
            set: { mode: input.mode, changedBy: context.user.personId, changedAt: new Date() },
          });
      }),
    outbox: developer
      .input(z.object({ onlyHeld: z.boolean().default(false), limit: z.number().default(100) }))
      .handler(({ context, input }) =>
        context.kernel.db
          .select()
          .from(outbox)
          .where(input.onlyHeld ? eq(outbox.status, 'held') : undefined)
          .orderBy(desc(outbox.createdAt))
          .limit(input.limit),
      ),
  },
};

export type KernelRouter = typeof kernelRouter;
