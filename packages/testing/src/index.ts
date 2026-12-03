import { type GrantRule, evaluateCan, evaluateCanAny, uuidv7 } from '@hct/contracts';
import type { ContextUser, Db, ModuleContext, ModuleManifest, Person, Recipient } from '@hct/kernel-sdk';
import { church, community, person } from '@hct/kernel-sdk/db';
import { call } from '@orpc/server';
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
  communityId?: string;
  now?: Date;
  settings?: Record<string, unknown>;
  /** Capability results by name, returned by capabilities.call / callAll. */
  capabilities?: Record<string, unknown>;
  people?: Partial<Person>[];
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
  const ctx = {
    moduleId: opts.moduleId ?? 'test',
    communityId,
    user,
    link: null,
    sentEmails,
    published,
    now: () => opts.now ?? new Date('2026-12-04T12:00:00Z'),
    community: async () => ({ id: communityId, name: 'Test House Church', timezone: 'America/Chicago' }),
    log: { info() {}, warn() {}, error() {} },
    async tx(fn) {
      if (!opts.db) throw new Error('fakeContext: pass { db } (see testDatabase) to use ctx.tx');
      return opts.db.transaction(fn);
    },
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
      createPerson: async () => {
        throw new Error('fakeContext: directory writes not stubbed');
      },
      updatePerson: async () => {
        throw new Error('fakeContext: directory writes not stubbed');
      },
      archivePerson: async () => {},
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
    jobs: { enqueue: async () => {} },
    events: {
      publish: async (_tx, type, payload) => {
        published.push({ type, payload });
      },
    },
  } satisfies ModuleContext & { sentEmails: typeof sentEmails; published: typeof published };
  return ctx as ModuleContext & { sentEmails: typeof sentEmails; published: typeof published; user: ContextUser | null };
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
export function testDatabase(url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/hct') {
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  const db = drizzle(pool) as unknown as Db;
  return {
    db,
    end: () => pool.end(),
    async seedCommunity(people: { firstName: string; lastName: string; email?: string }[] = [{ firstName: 'Test', lastName: 'User' }]) {
      const [ch] = await db.insert(church).values({ name: 'Test Church' }).returning();
      const [c] = await db.insert(community).values({ churchId: ch!.id, name: 'Test House Church' }).returning();
      const ps = await db
        .insert(person)
        .values(people.map((p) => ({ ...p, email: p.email ?? `${uuidv7()}@test.example`, communityId: c!.id })))
        .returning();
      return {
        communityId: c!.id,
        people: ps,
        cleanup: async () => {
          await db.delete(person).where(eq(person.communityId, c!.id));
          await db.delete(community).where(eq(community.id, c!.id)); // cascades module rows
          await db.delete(church).where(eq(church.id, ch!.id));
        },
      };
    },
  };
}
import { eq } from 'drizzle-orm';
