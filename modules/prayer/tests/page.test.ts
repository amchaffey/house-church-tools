import { readFileSync } from 'node:fs';
import { call, fakeContext, testDatabase } from '@hct/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { router } from '../server/router.ts';
import { request } from '../server/schema.ts';
import { syncRequestsPage } from '../server/page.ts';

function dbUrl() {
  const fromEnv = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (fromEnv) return fromEnv;
  try {
    return /^DATABASE_URL=(.+)$/m.exec(readFileSync(new URL('../../../.env', import.meta.url), 'utf8'))?.[1]?.trim();
  } catch {
    return undefined;
  }
}
const t = testDatabase(dbUrl());
afterAll(() => t.end());

type Viewer = { personId: string | null; via: 'session' | 'anon'; member: boolean };

async function setup() {
  const seed = await t.seedCommunity([
    { firstName: 'Owner', lastName: 'Me' },
    { firstName: 'Sarah', lastName: 'Cole' },
  ]);
  const [owner, sarah] = seed.people;
  const ctxFor = (viewer: Viewer, membersOnly = true) =>
    fakeContext({
      db: t.db,
      moduleId: 'prayer',
      communityId: seed.communityId,
      people: seed.people,
      now: new Date('2026-12-04T14:00:00Z'),
      page: { viewer, item: { kind: 'requests' }, membersOnly },
    });
  const member: Viewer = { personId: owner!.id, via: 'session', member: true };
  return { seed, owner: owner!, sarah: sarah!, ctxFor, member };
}
const input = { slug: 'x', itemId: 'y' };

describe('prayer requests on the house church page', () => {
  it('lists open requests newest first and publishes the count', async () => {
    const { seed, owner, sarah, ctxFor, member } = await setup();
    try {
      await t.db.insert(request).values([
        { communityId: seed.communityId, personId: sarah.id, authorId: owner.id, body: 'Older', askedOn: '2026-11-20' },
        { communityId: seed.communityId, personId: sarah.id, authorId: owner.id, body: 'Newer', askedOn: '2026-12-01' },
        { communityId: seed.communityId, personId: owner.id, authorId: owner.id, body: 'Done', askedOn: '2026-12-02', status: 'answered' },
      ]);
      const ctx = ctxFor(member);
      const res = await call(router.page.list, input, { context: ctx });
      expect(res.requests.map((r) => r.body)).toEqual(['Newer', 'Older']);
      expect(res.requests[0]).toMatchObject({ name: 'Sarah Cole' });
      expect(res.canAdd).toBe(true);
      await syncRequestsPage(ctx);
      await syncRequestsPage(ctx); // idempotent
      const items = await ctx.page.list();
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ key: 'requests', kind: 'requests', section: 'always', subtitle: '2 open requests' });
    } finally {
      await seed.cleanup();
    }
  });

  it('refuses a visitor while the item is Members only, and lets an Anyone visitor read but not add', async () => {
    const { seed, ctxFor } = await setup();
    try {
      const visitor: Viewer = { personId: null, via: 'anon', member: false };
      await expect(call(router.page.list, input, { context: ctxFor(visitor) })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
      const open = ctxFor(visitor, false);
      expect((await call(router.page.list, input, { context: open })).canAdd).toBe(false);
      await expect(call(router.page.add, { ...input, body: 'Hi' }, { context: open })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
      await expect(call(router.page.people, { ...input, q: 'sa' }, { context: open })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    } finally {
      await seed.cleanup();
    }
  });

  it('lets a member add a request for themselves or someone else, and updates the count', async () => {
    const { seed, owner, sarah, ctxFor, member } = await setup();
    try {
      const ctx = ctxFor(member);
      await call(router.page.add, { ...input, body: 'For me' }, { context: ctx });
      await call(router.page.add, { ...input, body: 'For Sarah', personId: sarah.id }, { context: ctx });
      const rows = await t.db.select().from(request);
      expect(rows.filter((r) => r.communityId === seed.communityId).map((r) => [r.body, r.personId, r.authorId])).toEqual(
        expect.arrayContaining([
          ['For me', owner.id, owner.id],
          ['For Sarah', sarah.id, owner.id],
        ]),
      );
      expect((await ctx.page.list())[0]?.subtitle).toBe('2 open requests');
    } finally {
      await seed.cleanup();
    }
  });
});
