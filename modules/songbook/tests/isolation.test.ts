import { call, fakeContext, testDatabase } from '@hct/testing';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { router } from '../server/router.ts';

const URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/hct';
const ready = await (async () => {
  const p = new pg.Pool({ connectionString: URL, max: 1 });
  try {
    await p.query('select 1 from songbook.song limit 0');
    await p.query('select pattern_date from core.meeting limit 0');
    return true;
  } catch {
    console.warn('[songbook tests] database not ready (run bun run db:push): skipping');
    return false;
  } finally {
    await p.end();
  }
})();

describe.skipIf(!ready)('songbook isolation as a non-superuser', () => {
  const t = testDatabase(URL, { nonSuperuser: true });
  let a: Awaited<ReturnType<typeof t.seedCommunity>>;
  let b: Awaited<ReturnType<typeof t.seedCommunity>>;
  const ctxFor = (c: typeof a, permissions: string[]) =>
    fakeContext({
      db: t.db,
      communityId: c.communityId,
      moduleId: 'songbook',
      permissions,
      user: { personId: c.people[0]!.id, communityId: c.communityId },
    });
  const leader = ['songbook.access', 'songbook.add', 'songbook.edit', 'songbook.sets'];
  const body = (title: string, shared = false) => ({ title, body: `[G]${title}`, shared });
  let ids: { priv: string; shared: string };

  beforeAll(async () => {
    a = await t.seedCommunity();
    b = await t.seedCommunity();
    const ca = ctxFor(a, leader);
    ids = {
      priv: (await call(router.songs.create, body('A private'), { context: ca })).id,
      shared: (await call(router.songs.create, body('A shared', true), { context: ca })).id,
    };
  });
  afterAll(async () => {
    await a.cleanup();
    await b.cleanup();
    await t.end();
  });

  it('sees own songs plus shared ones, never another house church private song', async () => {
    const list = await call(router.songs.list, { q: '', scope: 'all' }, { context: ctxFor(b, leader) });
    expect(list.map((s) => s.title)).toContain('A shared');
    expect(list.map((s) => s.title)).not.toContain('A private');
    await expect(call(router.songs.get, { id: ids.priv }, { context: ctxFor(b, leader) })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('keeps sets private to their house church', async () => {
    const ca = ctxFor(a, leader);
    const { id } = await call(router.sets.create, { title: 'A set' }, { context: ca });
    await call(router.sets.setItems, { id, items: [{ songId: ids.shared }] }, { context: ca });
    await call(router.sets.update, { id, pinned: true }, { context: ca });
    expect((await call(router.sets.top, undefined, { context: ca }))?.title).toBe('A set');
    const cb = ctxFor(b, leader);
    expect(await call(router.sets.top, undefined, { context: cb })).toBeNull();
    expect(await call(router.sets.list, undefined, { context: cb })).toEqual([]);
    await expect(call(router.sets.get, { id }, { context: cb })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('lets another house church edit a shared song for everyone, but not a private one', async () => {
    const cb = ctxFor(b, leader);
    await call(router.songs.update, { id: ids.shared, ...body('A shared (fixed)', true) }, { context: cb });
    const after = await call(router.songs.get, { id: ids.shared }, { context: cb });
    expect(after.title).toBe('A shared (fixed)');
    expect(after.shared).toBe(true);
    await expect(call(router.songs.update, { id: ids.priv, ...body('hijack') }, { context: cb })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('does not let another house church unshare or archive a shared song, but a church admin can', async () => {
    const cb = ctxFor(b, leader);
    await expect(call(router.songs.setShared, { id: ids.shared, shared: false }, { context: cb })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(call(router.songs.archive, { id: ids.shared, archived: true }, { context: cb })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    // an edit that tries to unshare is ignored for a non-admin
    await call(router.songs.update, { id: ids.shared, ...body('A shared (fixed)', false) }, { context: cb });
    expect((await call(router.songs.get, { id: ids.shared }, { context: cb })).shared).toBe(true);
    const admin = ctxFor(b, [...leader, 'church.admin']);
    await call(router.songs.setShared, { id: ids.shared, shared: false }, { context: admin });
    const owner = await call(router.songs.get, { id: ids.shared }, { context: ctxFor(a, leader) });
    expect(owner.shared).toBe(false);
    await call(router.songs.setShared, { id: ids.shared, shared: true }, { context: ctxFor(a, leader) });
  });

  it('the policies themselves refuse a cross-house-church update outside the shared rows', async () => {
    const cb = ctxFor(b, leader);
    const upd = (opts: object, where: string, set: string) =>
      cb.tx(
        async (tx) => (await tx.execute(sql.raw(`update songbook.song set ${set} where ${where} returning id`))).rows.length,
        opts as never,
      );
    // read-only cross transaction: nothing updated
    expect(await upd({ crossCommunity: true }, `id = '${ids.shared}'`, `title = 'x'`)).toBe(0);
    // update transaction: shared rows only
    expect(await upd({ crossCommunity: true, crossCommunityUpdate: true }, `id = '${ids.priv}'`, `title = 'x'`)).toBe(0);
    expect(await upd({ crossCommunity: true, crossCommunityUpdate: true }, `id = '${ids.shared}'`, `title = 'A shared (fixed)'`)).toBe(1);
    // it may not switch the flag off
    await expect(upd({ crossCommunity: true, crossCommunityUpdate: true }, `id = '${ids.shared}'`, `shared = false`)).rejects.toThrow();
  });

  it('refuses a stale edit', async () => {
    const ca = ctxFor(a, leader);
    const cur = await call(router.songs.get, { id: ids.priv }, { context: ca });
    await call(router.songs.update, { id: ids.priv, ...body('A private 2'), expectedUpdatedAt: cur.updatedAt }, { context: ca });
    await expect(
      call(router.songs.update, { id: ids.priv, ...body('late'), expectedUpdatedAt: cur.updatedAt }, { context: ca }),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('keeps an archived song in a set editable', async () => {
    const ca = ctxFor(a, leader);
    const s = (await call(router.songs.create, body('Soon archived'), { context: ca })).id;
    const { id } = await call(router.sets.create, { title: 'Keep' }, { context: ca });
    await call(router.sets.setItems, { id, items: [{ songId: s }] }, { context: ca });
    await call(router.songs.archive, { id: s, archived: true }, { context: ca });
    await call(router.sets.setItems, { id, items: [{ songId: s, note: 'still here' }] }, { context: ca });
    const view = await call(router.sets.get, { id }, { context: ca });
    expect(view.items[0]).toMatchObject({ note: 'still here', unavailable: true });
  });

  it('import: church admin only, maps groups to a chosen house church, refuses unmapped groups', async () => {
    const song = (title: string, scope: 'global' | 'church', group: string | null) => ({
      title,
      artist: null,
      defaultKey: null,
      tempo: null,
      timeSig: null,
      ccliSongNo: null,
      copyright: null,
      body: `[G]${title}`,
      scope,
      group,
    });
    const songs = [song('Imp global', 'global', null), song('Imp for B', 'church', 'x'), song('Imp nowhere', 'church', 'y')];
    const ca = ctxFor(a, [...leader, 'church.admin']);
    await expect(
      call(router.import.run, { songs, mapping: { x: '00000000-0000-0000-0000-000000000000' } }, { context: ca }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    const r = await call(router.import.run, { songs, mapping: { x: b.communityId } }, { context: ca });
    expect(r).toMatchObject({ added: 2, shared: 1 });
    expect(r.skipped).toEqual([{ title: 'Imp nowhere', reason: 'No house church chosen for this group' }]);
    const inB = (await call(router.songs.list, { q: '', scope: 'ours' }, { context: ctxFor(b, leader) })).map((s) => s.title);
    expect(inB).toContain('Imp for B');
    expect((await call(router.songs.list, { q: '', scope: 'ours' }, { context: ctxFor(a, leader) })).map((s) => s.title)).not.toContain(
      'Imp for B',
    );
    // a second run skips what is there
    expect((await call(router.import.run, { songs, mapping: { x: b.communityId } }, { context: ca })).added).toBe(0);
  });
});
