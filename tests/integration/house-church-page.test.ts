/**
 * The house church page kernel: visibility, viewers (member, other house church, signed link, anonymous), guest writes,
 * release and switch rules, expiry, slugs, the Admin page API and the `/` rule. Needs DATABASE_URL (run `bun run db:push` first).
 */
import {
  Kernel,
  createCommunity,
  findShadowedPageSlugs,
  hasToolPermissions,
  kernelRouter,
  loadEnv,
  resetGuestWriteLimit,
  sweepPageItems,
} from '@hct/kernel';
import type { SessionUser } from '@hct/kernel';
import { PageInput, api, defineModule, type Db } from '@hct/kernel-sdk';
import {
  community,
  communityModule,
  eq,
  grant,
  group,
  groupMember,
  inArray,
  meeting,
  moduleRelease,
  pageItem,
  person,
} from '@hct/kernel-sdk/db';
import { bubblePath, pagePath, uuidv7 } from '@hct/contracts';
import { call } from '@orpc/server';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const ready = url
  ? await new pg.Pool({ connectionString: url, max: 1 }).query('select 1 from core.page_item limit 0').then(
      () => true,
      () => false,
    )
  : false;

const router = {
  read: api
    .page('dinner')
    .input(PageInput)
    .handler(({ context }) => ({ viewer: context.viewer, title: context.item.title })),
  write: api
    .page('dinner', { write: true })
    .input(PageInput)
    .handler(({ context }) => ({ by: context.viewer.personId })),
  guestWrite: api
    .page('dinner', { write: true, guest: true })
    .input(PageInput)
    .handler(({ context }) => ({ by: context.viewer.personId })),
  other: api
    .page('other')
    .input(PageInput)
    .handler(() => 'ok'),
};
const pgtest = defineModule({ id: 'pgtest', permissions: { 'pgtest.access': { label: 'Use it' } }, api: router });
const pgother = defineModule({ id: 'pgother', permissions: { 'pgother.access': { label: 'Use it' } }, api: router });

describe.skipIf(!ready)('house church page', () => {
  const pool = new pg.Pool({ connectionString: url, max: 4 });
  const db = drizzle(pool) as unknown as Db;
  const env = loadEnv({
    DATABASE_URL: url!,
    APP_SECRET: 'x'.repeat(40),
    APP_URL: 'http://localhost:3999',
    DEVELOPER_EMAIL: 'dev-pg@t.example',
  });
  const kernel = new Kernel({ env, modules: [pgtest, pgother], database: { pool, db } });
  const tag = Math.random().toString(16).slice(2, 8);
  const communities: string[] = [];
  vi.spyOn(console, 'log').mockImplementation(() => {});

  let slugA: string;
  let slugB: string;
  let a: { communityId: string; admin: SessionUser; member: SessionUser; plain: SessionUser };
  let b: { communityId: string; admin: SessionUser; member: SessionUser };
  let developer: SessionUser;
  let mtg: string;

  const asUser = (p: typeof person.$inferSelect, extra: Partial<SessionUser> = {}): SessionUser => ({
    id: `auth-${p.id}`,
    personId: p.id,
    communityId: p.communityId,
    name: `${p.firstName} ${p.lastName}`,
    email: p.email!,
    isDeveloper: false,
    ...extra,
  });
  const ctxFor = (moduleId: string, communityId: string, request: { user?: SessionUser | null; linkToken?: string | null; ip?: string }) =>
    kernel.context({ moduleId, communityId, user: null, request, pageOnly: true });
  const rpc = (user: SessionUser | null) => ({ context: { kernel, user } as never });
  const get = (slug: string, user: SessionUser | null = null) => call(kernelRouter.page.get, { slug }, rpc(user));

  const publish = (communityId: string, moduleId: string, key: string, extra: Record<string, unknown> = {}) =>
    kernel
      .context({ moduleId, communityId })
      .page.publish({ key, kind: 'dinner', title: `Dinner ${key}`, section: 'week', ...extra } as never);
  const itemId = async (communityId: string, key: string) =>
    (await db.select().from(pageItem).where(eq(pageItem.communityId, communityId))).find((r) => r.key === key)!.id;
  const setVisibility = (communityId: string, map: Record<string, 'anyone' | 'members'>) =>
    db.update(community).set({ pageVisibility: map }).where(eq(community.id, communityId));
  const setRelease = (module: string, mode: 'develop' | 'test' | 'live') =>
    db.insert(moduleRelease).values({ module, mode }).onConflictDoUpdate({ target: moduleRelease.module, set: { mode } });
  const setEnabled = (communityId: string, moduleKey: string, enabled: boolean) =>
    db
      .insert(communityModule)
      .values({ communityId, moduleKey, enabled })
      .onConflictDoUpdate({ target: [communityModule.communityId, communityModule.moduleKey], set: { enabled } });

  async function makeHouseChurch(name: string, slug?: string) {
    const r = await createCommunity(db, kernel.registry, {
      name,
      slug,
      modules: ['pgtest', 'pgother'],
      admins: [{ firstName: 'Ada', lastName: 'Admin', email: `ada-${uuidv7().slice(-10)}@t.example` }],
    });
    communities.push(r.communityId);
    const [admin] = await db.select().from(person).where(eq(person.id, r.adminPersonIds[0]!));
    const mk = async (first: string) => {
      const [p] = await db
        .insert(person)
        .values({
          communityId: r.communityId,
          firstName: first,
          lastName: 'T',
          email: `${first}-${r.communityId.slice(-6)}-${tag}@t.example`,
        })
        .returning();
      return p!;
    };
    return { communityId: r.communityId, admin: asUser(admin!), mk };
  }

  beforeAll(async () => {
    await setRelease('pgtest', 'live');
    await setRelease('pgother', 'live');
    const ha = await makeHouseChurch(`Page Alpha ${tag}`);
    const hb = await makeHouseChurch(`Page Beta ${tag}`);
    const [ca] = await db.select().from(community).where(eq(community.id, ha.communityId));
    const [cb] = await db.select().from(community).where(eq(community.id, hb.communityId));
    slugA = ca!.pageSlug;
    slugB = cb!.pageSlug;
    a = { communityId: ha.communityId, admin: ha.admin, member: asUser(await ha.mk('Mia')), plain: asUser(await ha.mk('Pat')) };
    b = { communityId: hb.communityId, admin: hb.admin, member: asUser(await hb.mk('Ben')) };
    const [dev] = await db
      .insert(person)
      .values({ communityId: hb.communityId, firstName: 'Dev', lastName: 'Eloper', email: 'dev-pg@t.example' })
      .returning();
    developer = asUser(dev!, { isDeveloper: true });
    await db.update(community).set({ pageVerse: 'Taste and see' }).where(eq(community.id, a.communityId));
    const [m] = await db
      .insert(meeting)
      .values({
        communityId: a.communityId,
        startsAt: new Date(Date.now() + 86400_000),
        endsAt: new Date(Date.now() + 90000_000),
        patternDate: '2999-01-01',
      })
      .returning();
    mtg = m!.id;
  });

  beforeEach(async () => {
    resetGuestWriteLimit();
    await db.delete(pageItem).where(inArray(pageItem.communityId, communities));
    await setVisibility(a.communityId, {});
    await setRelease('pgtest', 'live');
    await setEnabled(a.communityId, 'pgtest', true);
  });

  afterAll(async () => {
    for (const id of communities) {
      await db.delete(person).where(eq(person.communityId, id));
      await db.delete(community).where(eq(community.id, id));
    }
    await db.delete(moduleRelease).where(inArray(moduleRelease.module, ['pgtest', 'pgother']));
    await pool.end();
  });

  describe('what a visitor sees', () => {
    it('sees the title and verse, and every item locked by default', async () => {
      await publish(a.communityId, 'pgtest', 'one', { subtitle: 'secret' });
      const r = await get(slugA);
      expect(r.community).toMatchObject({ name: `Page Alpha ${tag}`, verse: 'Taste and see' });
      expect(r.viewer).toMatchObject({ signedIn: false, member: false });
      expect(r.items).toHaveLength(1);
      expect(r.items[0]).toMatchObject({ locked: true, title: 'Dinner one' });
      expect(r.items[0]).not.toHaveProperty('subtitle');
      expect(r.meeting).toEqual({ locked: true });
    });

    it('unlocks an item for visitors when its tool is switched to Anyone', async () => {
      await publish(a.communityId, 'pgtest', 'one', { subtitle: 'bring a dish' });
      await setVisibility(a.communityId, { pgtest: 'anyone', 'core.meeting': 'anyone' });
      const r = await get(slugA);
      expect(r.items[0]).toMatchObject({ locked: false, subtitle: 'bring a dish' });
      expect(r.meeting).toMatchObject({ id: mtg, cancelled: false });
    });

    it('treats a member of another house church as a visitor', async () => {
      await publish(a.communityId, 'pgtest', 'one');
      const r = await get(slugA, b.member);
      expect(r.viewer).toMatchObject({ signedIn: true, member: false });
      expect(r.items[0]).toMatchObject({ locked: true });
      const own = await get(slugA, a.member);
      expect(own.viewer).toMatchObject({ member: true, firstName: 'Mia' });
      expect(own.items[0]).toMatchObject({ locked: false });
    });

    it('offers Edit this page only to members who can edit it', async () => {
      expect((await get(slugA, a.admin)).viewer).toMatchObject({ canEditPage: true });
      expect((await get(slugA, a.member)).viewer).toMatchObject({ canEditPage: false });
      expect((await get(slugA, b.admin)).viewer).toMatchObject({ canEditPage: false });
      expect((await get(slugA)).viewer).toMatchObject({ canEditPage: false });
    });

    it('answers NOT_FOUND for an unknown address', async () => {
      await expect(get('no-such-page')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('page procedures (api.page)', () => {
    it('lets a member through, refuses a visitor on a Members item, lets a visitor through on Anyone', async () => {
      await publish(a.communityId, 'pgtest', 'one');
      const id = await itemId(a.communityId, 'one');
      const input = { slug: slugA, itemId: id };
      const member = await call(router.read, input, { context: ctxFor('pgtest', a.communityId, { user: a.member }) });
      expect(member.viewer).toEqual({ personId: a.member.personId, via: 'session', member: true });
      await expect(call(router.read, input, { context: ctxFor('pgtest', a.communityId, {}) })).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
      await expect(call(router.read, input, { context: ctxFor('pgtest', a.communityId, { user: b.member }) })).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
      await setVisibility(a.communityId, { pgtest: 'anyone' });
      const anon = await call(router.read, input, { context: ctxFor('pgtest', a.communityId, {}) });
      expect(anon.viewer).toEqual({ personId: null, via: 'anon', member: false });
      // a member of another house church is anonymous, never a person of this one
      const other = await call(router.read, input, { context: ctxFor('pgtest', a.communityId, { user: b.member }) });
      expect(other.viewer.via).toBe('anon');
    });

    it('refuses the wrong tool, the wrong kind and unknown items with NOT_FOUND', async () => {
      await publish(a.communityId, 'pgtest', 'one');
      const id = await itemId(a.communityId, 'one');
      const ctx = (m: string) => ctxFor(m, a.communityId, { user: a.member });
      await expect(call(router.read, { slug: slugA, itemId: id }, { context: ctx('pgother') })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      await expect(call(router.other, { slug: slugA, itemId: id }, { context: ctx('pgtest') })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      await expect(call(router.read, { slug: slugA, itemId: 'not-a-uuid' }, { context: ctx('pgtest') })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      await expect(call(router.read, { slug: slugB, itemId: id }, { context: ctx('pgtest') })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('a signed link opens only its own item, and only for the writes the procedure allows', async () => {
      await publish(a.communityId, 'pgtest', 'one');
      await publish(a.communityId, 'pgtest', 'two');
      const one = await itemId(a.communityId, 'one');
      const two = await itemId(a.communityId, 'two');
      const { token } = kernel
        .context({ moduleId: 'pgtest', communityId: a.communityId })
        .links.create({ action: 'rsvp', personId: a.member.personId, item: one });
      const withToken = (m = 'pgtest') => ({ context: ctxFor(m, a.communityId, { linkToken: token }) });
      const r = await call(router.write, { slug: slugA, itemId: one }, withToken());
      expect(r.by).toBe(a.member.personId);
      await expect(call(router.read, { slug: slugA, itemId: two }, withToken())).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
      await expect(call(router.read, { slug: slugA, itemId: one }, withToken('pgother'))).rejects.toMatchObject({ code: 'NOT_FOUND' });
      // the token of a person in another house church gives nothing here
      const foreign = kernel
        .context({ moduleId: 'pgtest', communityId: b.communityId })
        .links.create({ action: 'rsvp', personId: b.member.personId, item: one });
      await expect(
        call(router.read, { slug: slugA, itemId: one }, { context: ctxFor('pgtest', a.communityId, { linkToken: foreign.token }) }),
      ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
      // a forged token gives nothing
      await expect(
        call(router.read, { slug: slugA, itemId: one }, { context: ctxFor('pgtest', a.communityId, { linkToken: `${token}x` }) }),
      ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    });

    it('also accepts a link whose item is the ref id of the published item', async () => {
      const meetingId = mtg;
      await publish(a.communityId, 'pgtest', 'dinner', { ref: { type: 'meals.meal', id: meetingId } });
      const id = await itemId(a.communityId, 'dinner');
      const { token } = kernel
        .context({ moduleId: 'pgtest', communityId: a.communityId })
        .links.create({ action: 'rsvp', personId: a.member.personId, item: meetingId });
      const r = await call(router.read, { slug: slugA, itemId: id }, { context: ctxFor('pgtest', a.communityId, { linkToken: token }) });
      expect(r.viewer.via).toBe('token');
    });

    it('guest writes work only on Anyone items and only for guest procedures, and are rate limited', async () => {
      await publish(a.communityId, 'pgtest', 'one');
      const input = { slug: slugA, itemId: await itemId(a.communityId, 'one') };
      const anon = (ip = '1.1.1.1') => ({ context: ctxFor('pgtest', a.communityId, { ip }) });
      await expect(call(router.guestWrite, input, anon())).rejects.toMatchObject({ code: 'UNAUTHORIZED' }); // Members item
      await setVisibility(a.communityId, { pgtest: 'anyone' });
      await expect(call(router.write, input, anon())).rejects.toMatchObject({ code: 'UNAUTHORIZED' }); // not a guest procedure
      await expect(call(router.guestWrite, input, anon())).resolves.toEqual({ by: null });
      for (let i = 0; i < 19; i++) await call(router.guestWrite, input, anon());
      await expect(call(router.guestWrite, input, anon())).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });
      await expect(call(router.guestWrite, input, anon('2.2.2.2'))).resolves.toEqual({ by: null }); // per IP
      await expect(call(router.write, input, { context: ctxFor('pgtest', a.communityId, { user: a.member }) })).resolves.toEqual({
        by: a.member.personId,
      });
    });
  });

  describe('one item for a bubble (kernel.pageItem.get)', () => {
    it('locks a Members item for a visitor, opens it for a member and for its own link', async () => {
      await publish(a.communityId, 'pgtest', 'one', { subtitle: 'bring a dish' });
      const itemId = await itemId_('one');
      const read = (user: SessionUser | null, token?: string) => call(kernelRouter.pageItem.get, { slug: slugA, itemId, token }, rpc(user));
      const visitor = await read(null);
      expect(visitor).toMatchObject({ locked: true, item: { title: 'Dinner one' } });
      expect(visitor.item).not.toHaveProperty('subtitle');
      expect(await read(b.member)).toMatchObject({ locked: true });
      const member = await read(a.member);
      expect(member).toMatchObject({ locked: false, viewer: { via: 'session', member: true }, item: { subtitle: 'bring a dish' } });
      const { token } = kernel
        .context({ moduleId: 'pgtest', communityId: a.communityId })
        .links.create({ action: 'rsvp', personId: a.plain.personId, item: itemId });
      expect(await read(null, token)).toMatchObject({ locked: false, viewer: { via: 'token', personId: a.plain.personId } });
      await expect(call(kernelRouter.pageItem.get, { slug: slugB, itemId }, rpc(null))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
    const itemId_ = (key: string) => itemId(a.communityId, key);
  });

  describe('release and switch rules', () => {
    it('shows a Develop tool only to the developer', async () => {
      await publish(a.communityId, 'pgtest', 'one');
      await setRelease('pgtest', 'develop');
      expect((await get(slugA, a.member)).items).toHaveLength(0);
      expect((await get(slugA)).items).toHaveLength(0);
      expect((await get(slugA, developer)).items).toHaveLength(1);
      const id = await itemId(a.communityId, 'one');
      await expect(
        call(router.read, { slug: slugA, itemId: id }, { context: ctxFor('pgtest', a.communityId, { user: a.member }) }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await setRelease('pgtest', 'test');
      expect((await get(slugA, a.member)).items).toHaveLength(0);
      await setRelease('pgtest', 'live');
      expect((await get(slugA, a.member)).items).toHaveLength(1);
    });

    it('hides the items of a tool that is switched off and brings them back when it is switched on', async () => {
      await publish(a.communityId, 'pgtest', 'one');
      await setEnabled(a.communityId, 'pgtest', false);
      expect((await get(slugA, a.member)).items).toHaveLength(0);
      await setEnabled(a.communityId, 'pgtest', true);
      expect((await get(slugA, a.member)).items).toHaveLength(1);
    });
  });

  describe('ctx.page and expiry', () => {
    it('publishes by key (upsert), lists only the own tool, and unpublishes', async () => {
      await publish(a.communityId, 'pgtest', 'one', { title: 'First' });
      await publish(a.communityId, 'pgtest', 'one', { title: 'Renamed' });
      await publish(a.communityId, 'pgother', 'x');
      const mine = await kernel.context({ moduleId: 'pgtest', communityId: a.communityId }).page.list();
      expect(mine.map((i) => i.title)).toEqual(['Renamed']);
      await kernel.context({ moduleId: 'pgtest', communityId: a.communityId }).page.unpublish('one');
      await kernel.context({ moduleId: 'pgtest', communityId: a.communityId }).page.unpublish('one');
      expect(await kernel.context({ moduleId: 'pgtest', communityId: a.communityId }).page.list()).toEqual([]);
    });

    it('hides and sweeps items past `until`', async () => {
      await publish(a.communityId, 'pgtest', 'old', { until: new Date(Date.now() - 1000) });
      await publish(a.communityId, 'pgtest', 'new', { until: new Date(Date.now() + 3600_000) });
      await publish(a.communityId, 'pgtest', 'forever');
      expect((await get(slugA, a.member)).items.map((i) => i.title).sort()).toEqual(['Dinner forever', 'Dinner new']);
      await sweepPageItems(db, a.communityId, new Date());
      await sweepPageItems(db, a.communityId, new Date()); // idempotent
      const left = await db.select().from(pageItem).where(eq(pageItem.communityId, a.communityId));
      expect(left.map((r) => r.key).sort()).toEqual(['forever', 'new']);
    });

    it('drops meeting-bound items once the meeting has ended', async () => {
      await publish(a.communityId, 'pgtest', 'bound', { meetingId: mtg });
      expect((await get(slugA, a.member)).items).toHaveLength(1);
      await db
        .update(meeting)
        .set({ endsAt: new Date(Date.now() - 1000), startsAt: new Date(Date.now() - 3600_000) })
        .where(eq(meeting.id, mtg));
      try {
        expect((await get(slugA, a.member)).items).toHaveLength(0);
        await sweepPageItems(db, a.communityId, new Date());
        expect(await db.select().from(pageItem).where(eq(pageItem.communityId, a.communityId))).toHaveLength(0);
      } finally {
        await db
          .update(meeting)
          .set({ startsAt: new Date(Date.now() + 86400_000), endsAt: new Date(Date.now() + 90000_000) })
          .where(eq(meeting.id, mtg));
      }
    });

    it('orders week items by tool, then always items, then links by sort', async () => {
      await publish(a.communityId, 'pgother', 'z', { section: 'always', title: 'Zed' });
      await publish(a.communityId, 'pgtest', 'a', { section: 'always', title: 'Alpha' });
      await publish(a.communityId, 'pgtest', 'w', { section: 'week', title: 'Weekly' });
      await call(kernelRouter.pageAdmin.addLink, { title: 'Second', url: 'example.org/2' }, rpc(a.admin));
      await call(kernelRouter.pageAdmin.addLink, { title: 'First', url: 'example.org/1', index: 0 }, rpc(a.admin));
      const titles = (await get(slugA, a.member)).items.map((i) => i.title);
      expect(titles).toEqual(['Weekly', 'Zed', 'Alpha', 'First', 'Second']); // unknown tools alphabetically by id;
    });
  });

  describe('house church slugs', () => {
    it('makes a slug from the name, de-duplicated with -2', async () => {
      const x = await makeHouseChurch(`Sluggy Place ${tag}`);
      const y = await makeHouseChurch(`Sluggy Place ${tag}`);
      const slugs = (
        await db
          .select()
          .from(community)
          .where(inArray(community.id, [x.communityId, y.communityId]))
      )
        .map((c) => c.pageSlug)
        .sort();
      expect(slugs).toEqual([`sluggy-place-${tag}`, `sluggy-place-${tag}-2`]);
    });

    it('refuses bad, reserved and taken slugs when a church admin creates a house church', async () => {
      const [cp] = await db
        .insert(person)
        .values({ firstName: 'Cora', lastName: 'C', email: `cora-${tag}@t.example` })
        .returning();
      await db.insert(grant).values({ communityId: null, personId: cp!.id, permission: 'church.admin' });
      const churchAdmin = asUser(cp!, { communityId: null });
      try {
        const create = (slug: string) => call(kernelRouter.church.createCommunity, { name: `Named ${tag}`, slug }, rpc(churchAdmin));
        for (const bad of ['ab', 'Has Caps', 'double--dash', '-lead', 'trail-', 'admin', 'api', 'a', 'h', 'sign-in', 'x'.repeat(61)])
          await expect(create(bad), bad).rejects.toBeTruthy();
        // an app path and a registered module id are both "used by the app"
        for (const used of ['account', 'pgtest', 'pgother'])
          await expect(create(used), used).rejects.toMatchObject({ message: 'That address is used by the app' });
        await expect(create(slugA)).rejects.toMatchObject({ message: expect.stringContaining('already used') });
        const ok = await create(`fresh-${tag}`);
        communities.push(ok.communityId);
        expect((await get(`fresh-${tag}`)).community.name).toBe(`Named ${tag}`);
      } finally {
        await db.delete(grant).where(eq(grant.personId, cp!.id));
        await db.delete(person).where(eq(person.id, cp!.id));
      }
    });
  });

  describe('page address', () => {
    const churchAdminUser = async (email: string) => {
      const [cp] = await db.insert(person).values({ firstName: 'Cora', lastName: 'C', email }).returning();
      await db.insert(grant).values({ communityId: null, personId: cp!.id, permission: 'church.admin' });
      return { cp: cp!, user: asUser(cp!, { communityId: null }) };
    };

    it('builds paths without a prefix', () => {
      expect(pagePath('joy-of-being')).toBe('/joy-of-being');
      expect(bubblePath('joy-of-being', 'abc')).toBe('/joy-of-being/abc');
    });

    it('a name that is a module id or app path gets a different address', async () => {
      const h = await makeHouseChurch('Pgtest');
      const h2 = await makeHouseChurch('Admin');
      const slugs = (
        await db
          .select({ s: community.pageSlug })
          .from(community)
          .where(inArray(community.id, [h.communityId, h2.communityId]))
      ).map((c) => c.s);
      expect(slugs.sort()).toEqual(['admin-2', 'pgtest-2']);
    });

    it('lists house churches whose address is now an app path or module id', async () => {
      const h = await makeHouseChurch(`Shadow ${tag}`);
      await db.update(community).set({ pageSlug: 'pgother' }).where(eq(community.id, h.communityId));
      try {
        const hits = await findShadowedPageSlugs(db, kernel.registry);
        expect(hits.map((x) => x.id)).toContain(h.communityId);
        expect(hits.find((x) => x.id === h.communityId)).toMatchObject({ slug: 'pgother' });
      } finally {
        await db
          .update(community)
          .set({ pageSlug: `shadow-${tag}` })
          .where(eq(community.id, h.communityId));
      }
      expect((await findShadowedPageSlugs(db, kernel.registry)).map((x) => x.id)).not.toContain(h.communityId);
    });

    it('is changed by a church admin only, with the same checks as when adding', async () => {
      const h = await makeHouseChurch(`Rename ${tag}`);
      const member = asUser(await h.mk('Mem'));
      const rename = (user: SessionUser, slug: string) => call(kernelRouter.church.setPageSlug, { id: h.communityId, slug }, rpc(user));
      // a house church admin (admin.manage / '*') is not a church admin
      await expect(rename(h.admin, `renamed-${tag}`)).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(rename(member, `renamed-${tag}`)).rejects.toMatchObject({ code: 'FORBIDDEN' });
      const { cp, user } = await churchAdminUser(`cora2-${tag}@t.example`);
      try {
        for (const bad of ['ab', 'Has Caps', 'admin', 'pgtest']) await expect(rename(user, bad), bad).rejects.toBeTruthy();
        await expect(rename(user, 'pgother')).rejects.toMatchObject({ message: 'That address is used by the app' });
        await expect(rename(user, slugA)).rejects.toMatchObject({ message: expect.stringContaining('already used') });
        await expect(call(kernelRouter.church.setPageSlug, { id: uuidv7(), slug: `nobody-${tag}` }, rpc(user))).rejects.toMatchObject({
          code: 'NOT_FOUND',
        });
        expect(await rename(user, `renamed-${tag}`)).toEqual({ slug: `renamed-${tag}` });
        expect((await get(`renamed-${tag}`)).community.name).toBe(`Rename ${tag}`);
        await expect(get(`rename-${tag}`)).rejects.toMatchObject({ code: 'NOT_FOUND' });
        // keeping its own address is allowed
        await expect(rename(user, `renamed-${tag}`)).resolves.toBeTruthy();
      } finally {
        await db.delete(grant).where(eq(grant.personId, cp.id));
        await db.delete(person).where(eq(person.id, cp.id));
      }
    });
  });

  describe('Admin page API (core.page)', () => {
    it('is for Admins only', async () => {
      await expect(call(kernelRouter.pageAdmin.get, undefined, rpc(a.member))).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(call(kernelRouter.pageAdmin.setVerse, { verse: 'x' }, rpc(a.member))).rejects.toMatchObject({ code: 'FORBIDDEN' });
      const r = await call(kernelRouter.pageAdmin.get, undefined, rpc(a.admin));
      expect(r.slug).toBe(slugA);
      expect(r.groups[0]).toMatchObject({ key: 'core.meeting', label: 'Next meeting', value: 'members' });
    });

    it('can be granted to a person on its own', async () => {
      const [g] = await db
        .insert(grant)
        .values({ communityId: a.communityId, personId: a.plain.personId, permission: 'core.page' })
        .returning();
      try {
        await expect(call(kernelRouter.pageAdmin.get, undefined, rpc(a.plain))).resolves.toBeTruthy();
      } finally {
        await db.delete(grant).where(eq(grant.id, g!.id));
      }
    });

    it('switches visibility, saves the verse, and refuses unknown groups', async () => {
      await publish(a.communityId, 'pgtest', 'one');
      await call(kernelRouter.pageAdmin.setVisibility, { group: 'core.meeting', value: 'anyone' }, rpc(a.admin));
      await call(kernelRouter.pageAdmin.setVerse, { verse: 'Psalm 34:8' }, rpc(a.admin));
      await expect(call(kernelRouter.pageAdmin.setVisibility, { group: 'nonsense', value: 'anyone' }, rpc(a.admin))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      });
      const r = await call(kernelRouter.pageAdmin.get, undefined, rpc(a.admin));
      expect(r.verse).toBe('Psalm 34:8');
      expect(r.groups.find((g) => g.key === 'core.meeting')?.value).toBe('anyone');
    });

    it('adds, edits, reorders and deletes links; Undo puts one back in place', async () => {
      const admin = rpc(a.admin);
      const add = (title: string, url: string, extra = {}) => call(kernelRouter.pageAdmin.addLink, { title, url, ...extra }, admin);
      const l1 = await add('One', 'https://example.org/1');
      const l2 = await add('Two', 'example.org/2'); // https:// added
      const l3 = await add('Three', 'https://example.org/3');
      await expect(add('Bad', 'javascript:alert(1)')).rejects.toBeTruthy();
      await expect(add(' ', 'https://example.org')).rejects.toBeTruthy();
      await call(kernelRouter.pageAdmin.updateLink, { id: l2.id, title: 'Two!' }, admin);
      await call(kernelRouter.pageAdmin.setVisibility, { group: `link:${l2.id}`, value: 'anyone' }, admin);
      await call(kernelRouter.pageAdmin.reorderLinks, { ids: [l3.id, l1.id, l2.id] }, admin);
      let r = await call(kernelRouter.pageAdmin.get, undefined, admin);
      expect(r.links.map((l) => [l.title, l.url, l.value])).toEqual([
        ['Three', 'https://example.org/3', 'members'],
        ['One', 'https://example.org/1', 'members'],
        ['Two!', 'https://example.org/2', 'anyone'],
      ]);
      await call(kernelRouter.pageAdmin.deleteLink, { id: l1.id }, admin);
      await add('One', 'https://example.org/1', { index: 1, value: 'anyone' });
      r = await call(kernelRouter.pageAdmin.get, undefined, admin);
      expect(r.links.map((l) => l.title)).toEqual(['Three', 'One', 'Two!']);
      const page = await get(slugA);
      expect(page.items.filter((i) => i.kind === 'link').map((i) => [i.title, i.locked])).toEqual([
        ['Three', true],
        ['One', false],
        ['Two!', false],
      ]);
      expect((await get(slugA)).items.find((i) => i.title === 'Three')).not.toHaveProperty('url');
      // links of another house church are untouchable
      await expect(
        call(
          kernelRouter.pageAdmin.setVisibility,
          { group: `link:${l1.id}`, value: 'anyone' },
          rpc(asUser((await db.select().from(person).where(eq(person.communityId, b.communityId)))[0]!)),
        ),
      ).rejects.toBeTruthy();
    });
  });

  describe('the `/` rule', () => {
    it('sends people with a tool permission to the dashboard, everyone else to their page', async () => {
      expect(await hasToolPermissions(db, a.member.personId, a.communityId)).toBe(false);
      expect(await hasToolPermissions(db, a.admin.personId, a.communityId)).toBe(true);
      const [leaders] = (await db.select().from(group).where(eq(group.communityId, a.communityId))).filter((g) => g.kind === 'leaders');
      await db.insert(groupMember).values({ groupId: leaders!.id, personId: a.plain.personId });
      // Leaders only hold notes.leaders by default: not a tool
      expect(await hasToolPermissions(db, a.plain.personId, a.communityId)).toBe(false);
      const [gr] = await db
        .insert(grant)
        .values({ communityId: a.communityId, personId: a.plain.personId, permission: 'pgtest.access' })
        .returning();
      expect(await hasToolPermissions(db, a.plain.personId, a.communityId)).toBe(true);
      await db.delete(grant).where(eq(grant.id, gr!.id));
      await db.delete(groupMember).where(eq(groupMember.personId, a.plain.personId));
      const me = await call(kernelRouter.me, undefined, rpc(a.member));
      expect(me.user).toMatchObject({ hasTools: false, pageSlug: slugA });
    });
  });
});
