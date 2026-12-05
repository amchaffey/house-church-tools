import { type GrantRule, evaluateCan, evaluateCanAny, uuidv7 } from '@hct/contracts';
import type {
  ContextUser,
  Db,
  ModuleContext,
  ModuleManifest,
  PageItem,
  PageResolution,
  PageViewer,
  Person,
  Recipient,
  ReleaseMode,
} from '@hct/kernel-sdk';
import { church, community, eq, person } from '@hct/kernel-sdk/db';
import { ensureAppRole, grantAppRole } from '@hct/kernel-sdk/dbsetup';
import { sql } from 'drizzle-orm';
import { ORPCError, call } from '@orpc/server';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';

export { call };

export interface FakeOptions {
  /** Permissions the fake user holds. Use { permission, scope } for scoped grants; '*' is the admin wildcard. */
  permissions?: (string | GrantRule)[];
  /** Real database handle (see testDatabase). Needed only if the code under test calls ctx.tx. */
  db?: Db;
  user?: Partial<ContextUser> | null;
  moduleId?: string;
  /** The module's release mode (default 'live'). */
  mode?: ReleaseMode;
  communityId?: string;
  now?: Date;
  settings?: Record<string, unknown>;
  /** Capability results by name, returned by capabilities.call / callAll. */
  capabilities?: Record<string, unknown>;
  people?: Partial<Person>[];
  /**
   * For `api.page` procedures: who is looking and at which item. `call(router.proc, { slug, itemId }, { context: fakeContext({ page: { viewer, item } }) })`
   * runs the handler with that viewer and item. Without it a page procedure answers NOT_FOUND. A viewer who is not a member
   * (`member: false`) is refused UNAUTHORIZED, like the kernel does for a Members item.
   */
  page?: { viewer: PageViewer; item: Partial<PageItem> & { kind: string }; membersOnly?: boolean };
}

/**
 * A ModuleContext for unit tests: in-memory notify (inspect `ctx.sentEmails`), settings, links and
 * a fixed clock. No kernel, no database unless you pass `db`.
 */
export function fakeContext(opts: FakeOptions = {}) {
  const grants: GrantRule[] = (opts.permissions ?? []).map((p) => (typeof p === 'string' ? { permission: p } : p));
  const communityId = opts.communityId ?? uuidv7();
  const user: ContextUser | null =
    opts.user === null
      ? null
      : { id: uuidv7(), personId: uuidv7(), communityId, name: 'Test User', email: 'test@example.com', isDeveloper: false, ...opts.user };
  let settings = opts.settings ?? {};
  const sentEmails: { template: string; to: Recipient[]; props: unknown }[] = [];
  const published: { type: string; payload: unknown }[] = [];
  let self = undefined as unknown as ModuleContext;
  const pageItems = new Map<string, PageItem>();
  const held: { kind: string; payload: unknown }[] = [];
  const ctx = {
    moduleId: opts.moduleId ?? 'test',
    communityId,
    user,
    link: null,
    sentEmails,
    published,
    now: () => opts.now ?? new Date('2026-12-04T12:00:00Z'),
    community: async () => ({ id: communityId, name: 'Test House Church', timezone: 'America/Chicago', pageSlug: 'test-house-church' }),
    log: { info() {}, warn() {}, error() {} },
    // Like the kernel: a transaction that sets app.community_id (and app.cross_community) so row level security applies.
    async tx(fn, txOpts) {
      if (!opts.db) throw new Error('fakeContext: pass { db } (see testDatabase) to use ctx.tx');
      return opts.db.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('app.community_id', ${communityId}, true), set_config('app.cross_community', ${txOpts?.crossCommunity ? 'on' : 'off'}, true), set_config('app.cross_update', ${txOpts?.crossCommunityUpdate ? 'on' : 'off'}, true), set_config('app.church_admin', ${txOpts?.churchAdmin ? 'on' : 'off'}, true)`,
        );
        return fn(tx as unknown as Db);
      });
    },
    release: { mode: opts.mode ?? ('live' as ReleaseMode) },
    held,
    outbox: {
      async hold(kind, payload) {
        held.push({ kind, payload });
      },
    },
    inTx: () => ({ directory: self.directory, meetings: self.meetings, notes: self.notes, settings: self.settings }),
    can: async (p, s) => evaluateCan(grants, p, s),
    canAny: async (p) => evaluateCanAny(grants, p),
    async assertCan(p, s) {
      if (!evaluateCan(grants, p, s)) throw new Error(`FORBIDDEN: ${p}`);
    },
    personCan: async (_id, p, s) => evaluateCan(grants, p, s),
    capabilities: {
      call: async (name) => (opts.capabilities?.[name] ?? null) as never,
      callAll: async (name) => (opts.capabilities?.[name] ?? []) as never,
    },
    notify: {
      async send(template, to, props) {
        const list = Array.isArray(to) ? to : [to];
        sentEmails.push({ template, to: list, props });
        return list.map(() => ({ to: 'test', status: 'sent' as const }));
      },
    },
    settings: {
      get: async () => settings as never,
      set: async (v) => {
        settings = v as Record<string, unknown>;
        return v;
      },
    },
    meetings: {
      get: async () => null,
      list: async () => [],
      next: async () => null,
      update: async () => {
        throw new Error('fakeContext: meetings.update not stubbed');
      },
      cancel: async () => {
        throw new Error('fakeContext: meetings.cancel not stubbed');
      },
      uncancel: async () => {
        throw new Error('fakeContext: meetings.uncancel not stubbed');
      },
      kinds: async () => [{ key: 'regular', label: 'Regular' }],
    },
    directory: {
      displayName: (p) => `${p.firstName} ${p.lastName}`.trim(),
      getPerson: async (id) => (opts.people?.find((p) => p.id === id) as Person) ?? null,
      getPeople: async (ids) => (opts.people ?? []).filter((p) => p.id && ids.includes(p.id)) as Person[],
      listPeople: async () => (opts.people ?? []) as Person[],
      searchPeople: async () => (opts.people ?? []) as Person[],
      getHousehold: async () => null,
      householdOfPerson: async () => null,
      listHouseholds: async () => [],
      listFieldDefs: async () => [],
      listStatuses: async () => [
        { key: 'member', label: 'Member' },
        { key: 'visitor', label: 'Visitor' },
      ],
      listGroups: async () => [],
      groupMembers: async () => [],
      groupsOf: async () => [],
      createPerson: async () => {
        throw new Error('fakeContext: directory writes not stubbed');
      },
      updatePerson: async () => {
        throw new Error('fakeContext: directory writes not stubbed');
      },
      archivePerson: async () => {},
      emailInUse: async (e) => !!e && (opts.people ?? []).some((p) => p.email?.toLowerCase() === e.toLowerCase()),
      createHousehold: async () => {
        throw new Error('fakeContext: directory writes not stubbed');
      },
      updateHousehold: async () => {
        throw new Error('fakeContext: directory writes not stubbed');
      },
    },
    notes: {
      add: async () => {
        throw new Error('fakeContext: notes not stubbed');
      },
      listFor: async () => [],
      update: async () => {
        throw new Error('fakeContext: notes not stubbed');
      },
      remove: async () => {},
    },
    links: {
      create: ({ action, personId, item }) => {
        const token = Buffer.from(JSON.stringify({ a: action, p: personId, i: item ?? null })).toString('base64url');
        return { token, url: `http://localhost/a/${token}` };
      },
      verify: (token, expect) => {
        const p = JSON.parse(Buffer.from(token, 'base64url').toString());
        if (expect?.action && p.a !== expect.action) return null;
        return { module: opts.moduleId ?? 'test', action: p.a, personId: p.p, item: p.i, data: null };
      },
    },
    page: {
      async publish(item) {
        const prior = pageItems.get(item.key);
        pageItems.set(item.key, {
          id: prior?.id ?? uuidv7(),
          module: opts.moduleId ?? 'test',
          key: item.key,
          kind: item.kind,
          ref: item.ref ?? null,
          title: item.title,
          subtitle: item.subtitle ?? null,
          section: item.section,
          meetingId: item.meetingId ?? null,
          until: item.until ?? null,
          publishedAt: prior?.publishedAt ?? new Date(),
        });
      },
      async unpublish(key) {
        pageItems.delete(key);
      },
      list: async () => [...pageItems.values()],
    },
    pageAccess: {
      async resolve(_input, expect): Promise<PageResolution> {
        const p = opts.page;
        if (!p || p.item.kind !== expect.kind) throw new ORPCError('NOT_FOUND', { message: 'Not found' });
        if (!p.viewer.member && p.membersOnly !== false) throw new ORPCError('UNAUTHORIZED', { message: 'Sign in to see this' });
        if (expect.write && p.viewer.personId === null && !expect.guest)
          throw new ORPCError('UNAUTHORIZED', { message: 'Sign in to do this' });
        const item: PageItem = {
          id: uuidv7(),
          module: opts.moduleId ?? 'test',
          key: 'item',
          ref: null,
          title: 'Item',
          subtitle: null,
          section: 'week',
          meetingId: null,
          until: null,
          publishedAt: new Date(),
          ...p.item,
        };
        return { ctx: self, item, viewer: p.viewer };
      },
    },
    jobs: { enqueue: async () => {} },
    events: {
      publish: async (_tx, type, payload) => {
        published.push({ type, payload });
      },
    },
  } satisfies ModuleContext & { sentEmails: typeof sentEmails; published: typeof published; held: typeof held };
  self = ctx as unknown as ModuleContext;
  return ctx as ModuleContext & { sentEmails: typeof sentEmails; published: typeof published; held: typeof held; user: ContextUser | null };
}

/** Run a manifest's capability provider directly: `await provide(manifest, 'profile.summary', input, ctx)`. */
export async function provide(manifest: ModuleManifest, name: string, input: unknown, ctx: ModuleContext) {
  const fn = (manifest.provides as Record<string, (i: unknown, c: ModuleContext) => unknown> | undefined)?.[name];
  if (!fn) throw new Error(`${manifest.id} does not provide ${name}`);
  return fn(input, ctx);
}

/**
 * Connect to the module author's local database (the one `bun run db:push` was run against):
 * TEST_DATABASE_URL or DATABASE_URL. Returns the drizzle handle, an `end()` and `seedCommunity()`
 * which inserts one church, one community and N people.
 */
export function testDatabase(
  url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/hct',
  opts: {
    /**
     * Run every query as a plain role (NOSUPERUSER NOBYPASSRLS, like production's hct_app) so row level security is really enforced.
     * Superusers bypass RLS, which is what the default connection is. `admin` is a superuser handle for setup and cleanup.
     */
    nonSuperuser?: boolean;
    role?: string;
  } = {},
) {
  const role = opts.role ?? 'hct_test_app';
  const adminPool = new pg.Pool({ connectionString: url, max: 1 });
  // `-c role=...` at connection start: every query runs as the plain role (the login user must be a superuser or a member of it).
  const pool = new pg.Pool({ connectionString: url, max: 2, ...(opts.nonSuperuser ? { options: `-c role=${role}` } : {}) });
  const db = drizzle(pool) as unknown as Db;
  const admin = drizzle(adminPool) as unknown as Db;
  const setupRole = async () => {
    await ensureAppRole(adminPool, { role });
    await grantAppRole(adminPool, { role, pgboss: false });
  };
  return {
    db,
    /** Superuser connection (bypasses RLS): for seeding and cleanup when `nonSuperuser` is set. */
    admin,
    setupRole,
    end: async () => {
      await pool.end();
      await adminPool.end();
    },
    async seedCommunity(people: { firstName: string; lastName: string; email?: string }[] = [{ firstName: 'Test', lastName: 'User' }]) {
      if (opts.nonSuperuser) await setupRole();
      const [ch] = await admin.insert(church).values({ name: 'Test Church' }).returning();
      const [c] = await admin
        .insert(community)
        .values({ churchId: ch!.id, name: 'Test House Church', pageSlug: `test-${uuidv7().slice(-12)}` })
        .returning();
      const ps = await admin
        .insert(person)
        .values(people.map((p) => ({ ...p, email: p.email ?? `${uuidv7()}@test.example`, communityId: c!.id })))
        .returning();
      return {
        communityId: c!.id,
        people: ps,
        cleanup: async () => {
          await admin.delete(person).where(eq(person.communityId, c!.id));
          await admin.delete(community).where(eq(community.id, c!.id)); // cascades module rows
          await admin.delete(church).where(eq(church.id, ch!.id));
        },
      };
    },
  };
}
