import { call, fakeContext, testDatabase } from '@hct/testing';
import { eq, meeting } from '@hct/kernel-sdk/db';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setExpiry, setSubtitle, startOfLocalDay, syncAllSets } from '../server/publish.ts';
import { isPublicDomain, router } from '../server/router.ts';
import { setName } from '../shared/index.ts';

const URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/hct';
const ready = await (async () => {
  const p = new pg.Pool({ connectionString: URL, max: 1 });
  try {
    await p.query('select published from songbook.song_set limit 0');
    await p.query('select pattern_date from core.meeting limit 0');
    return true;
  } catch {
    console.warn('[songbook page tests] database not ready (run bun run db:push): skipping');
    return false;
  } finally {
    await p.end();
  }
})();

describe('set publishing helpers', () => {
  it('reads "public domain" in any case', () => {
    expect(isPublicDomain('Public domain')).toBe(true);
    expect(isPublicDomain('PUBLIC DOMAIN, arr. 2001')).toBe(true);
    expect(isPublicDomain('© 2010 Some Publisher')).toBe(false);
    expect(isPublicDomain(null)).toBe(false);
    // only a line that says the song is public domain, not one that merely mentions it
    expect(isPublicDomain('Not public domain')).toBe(false);
    expect(isPublicDomain('Adapted from a public domain text © 2012 Some Publisher')).toBe(false);
  });
  it('ends a set at the end of the day after its date in the church time zone', () => {
    // Dec 4 set in New York (UTC-5): gone from Dec 6 00:00 local = 05:00 UTC
    expect(setExpiry('2026-12-04', 'America/New_York').toISOString()).toBe('2026-12-06T05:00:00.000Z');
    expect(startOfLocalDay('2026-07-01', 'America/Los_Angeles').toISOString()).toBe('2026-07-01T07:00:00.000Z');
    expect(startOfLocalDay('2026-12-04', 'Not/AZone').toISOString()).toBe('2026-12-04T00:00:00.000Z');
  });
  it('describes the set on its button', () => {
    expect(setSubtitle(['A', 'B', 'C', 'D', 'E'])).toBe('5 songs · A, B +3');
    expect(setSubtitle(['A'])).toBe('1 song · A');
  });
});

describe('set names', () => {
  it('uses the meeting, else the date, else the day the set was made', () => {
    const createdAt = new Date('2026-12-02T15:00:00Z');
    const startsAt = new Date('2026-12-07T00:30:00Z'); // Sun evening in Chicago, Mon in UTC
    expect(setName({ meeting: { title: 'Sunday dinner', startsAt }, forDate: '2026-12-06', createdAt }, 'America/Chicago')).toBe(
      'Sunday dinner · Sun, Dec 6',
    );
    expect(setName({ meeting: { title: null, startsAt }, forDate: null, createdAt }, 'America/Chicago')).toBe('House church · Sun, Dec 6');
    expect(setName({ meeting: null, forDate: '2026-12-04', createdAt }, 'Pacific/Kiritimati')).toBe('Songs for Fri, Dec 4');
    expect(setName({ meeting: null, forDate: null, createdAt }, 'America/Chicago')).toBe('Set made Wed, Dec 2');
  });
});

describe.skipIf(!ready)('songbook on the house church page', () => {
  const t = testDatabase(URL, { nonSuperuser: true });
  let a: Awaited<ReturnType<typeof t.seedCommunity>>;
  const leader = ['songbook.access', 'songbook.add', 'songbook.edit', 'songbook.sets'];
  const mk = (extra: Parameters<typeof fakeContext>[0] = {}) =>
    fakeContext({
      db: t.db,
      communityId: a.communityId,
      moduleId: 'songbook',
      permissions: leader,
      user: { personId: a.people[0]!.id, communityId: a.communityId },
      ...extra,
    });
  let editor: ReturnType<typeof mk>;
  let setId: string;

  beforeAll(async () => {
    a = await t.seedCommunity();
    editor = mk();
    const song = (title: string, copyright: string | null) =>
      call(
        router.songs.create,
        { title, copyright, ccliSongNo: '123', defaultKey: 'G', body: `[G]Secret words of ${title}`, shared: false },
        { context: editor },
      );
    const pd = await song('Old hymn', 'Public domain');
    const copy = await song('New song', '© 2020 Some Publisher');
    ({ id: setId } = await call(router.sets.create, { forDate: '2026-12-04' }, { context: editor }));
    await call(router.sets.setItems, { id: setId, items: [{ songId: pd.id }, { songId: copy.id }] }, { context: editor });
  });
  afterAll(async () => {
    await a.cleanup();
    await t.end();
  });

  const itemFor = async () => (await editor.page.list()).find((i) => i.key === `set:${setId}`);
  const asViewer = (member: boolean) =>
    mk({
      page: {
        viewer: { personId: member ? a.people[0]!.id : null, via: member ? 'session' : 'anon', member },
        item: { kind: 'set', ref: { type: 'songbook.set', id: setId } },
        membersOnly: false,
      },
    });

  it('publishes on the switch, republishes on edit, unpublishes on switch off and delete', async () => {
    expect(await itemFor()).toBeUndefined();
    await call(router.sets.update, { id: setId, published: true }, { context: editor });
    const item = await itemFor();
    expect(item).toMatchObject({ kind: 'set', section: 'week', title: 'Songs for Fri, Dec 4', subtitle: '2 songs · Old hymn, New song' });
    expect(item?.until?.toISOString()).toMatch(/^2026-12-06T0[0-9]:00:00/);
    await call(router.sets.update, { id: setId, forDate: '2026-12-05' }, { context: editor });
    expect((await itemFor())?.title).toBe('Songs for Sat, Dec 5');
    await call(router.sets.update, { id: setId, forDate: '2026-12-04' }, { context: editor });
    await call(router.sets.update, { id: setId, published: false }, { context: editor });
    expect(await itemFor()).toBeUndefined();
    await call(router.sets.update, { id: setId, published: true }, { context: editor });
    const { id: other } = await call(router.sets.create, {}, { context: editor });
    await call(router.sets.update, { id: other, published: true }, { context: editor });
    expect((await editor.page.list()).map((i) => i.key)).toContain(`set:${other}`);
    await call(router.sets.delete, { id: other }, { context: editor });
    expect((await editor.page.list()).map((i) => i.key)).not.toContain(`set:${other}`);
  });

  it('names a set after its meeting, and after its date once the meeting is gone', async () => {
    const [m] = await t.admin
      .insert(meeting)
      .values({
        communityId: a.communityId,
        title: 'Advent night',
        startsAt: new Date('2026-12-07T00:30:00Z'),
        endsAt: new Date('2026-12-07T03:00:00Z'),
      })
      .returning();
    const ctx = mk();
    ctx.meetings.get = async (id) => (id === m!.id ? ({ ...m!, kind: 'regular', status: 'planned' } as never) : null);
    const { id } = await call(router.sets.create, { meetingId: m!.id }, { context: ctx });
    const name = async () => (await call(router.sets.list, undefined, { context: ctx })).find((s) => s.id === id)?.title;
    expect(await name()).toBe('Advent night · Sun, Dec 6');
    expect((await call(router.sets.get, { id }, { context: ctx })).title).toBe('Advent night · Sun, Dec 6');
    await t.admin.delete(meeting).where(eq(meeting.id, m!.id));
    expect(await name()).toBe('Songs for Sun, Dec 6');
    await call(router.sets.delete, { id }, { context: ctx });
  });

  it('keeps a set whose day is over off the page, so sweeps do not keep putting it back', async () => {
    // fakeContext's clock is Dec 4, the set's day; Dec 7 is after the end of Dec 5
    const later = mk({ now: new Date('2026-12-07T12:00:00Z') });
    await later.page.publish({ key: `set:${setId}`, kind: 'set', title: 'Old', section: 'week' });
    const keys = async () => (await later.page.list()).map((i) => i.key);
    await syncAllSets(later);
    expect(await keys()).not.toContain(`set:${setId}`);
    await syncAllSets(later);
    expect(await keys()).not.toContain(`set:${setId}`);
    await syncAllSets(editor);
    expect(await itemFor()).toBeDefined();
  });

  it('never sends copyrighted words to a non-member, but does send public domain ones', async () => {
    const res = await call(router.sets.page, { slug: 'x', itemId: 'y' }, { context: asViewer(false) });
    const [pd, copy] = res.items;
    expect(pd).toMatchObject({ title: 'Old hymn', locked: false });
    expect(pd!.body).toContain('Secret words of Old hymn');
    expect(copy).toMatchObject({ title: 'New song', locked: true, body: '', ccliSongNo: '123', defaultKey: 'G' });
    expect(JSON.stringify(res)).not.toContain('Secret words of New song');
    expect(res.canChords).toBe(false);
  });

  it('gives members every song, and chords to people who build sets', async () => {
    const res = await call(router.sets.page, { slug: 'x', itemId: 'y' }, { context: asViewer(true) });
    expect(res.items.every((i) => !i.locked)).toBe(true);
    expect(res.items[1]!.body).toContain('Secret words of New song');
    expect(res.canChords).toBe(true);
  });

  it('refuses a visitor while the item is Members only, and an unpublished set', async () => {
    const strict = mk({
      page: { viewer: { personId: null, via: 'anon', member: false }, item: { kind: 'set', ref: { type: 'songbook.set', id: setId } } },
    });
    await expect(call(router.sets.page, { slug: 'x', itemId: 'y' }, { context: strict })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await call(router.sets.update, { id: setId, published: false }, { context: editor });
    await expect(call(router.sets.page, { slug: 'x', itemId: 'y' }, { context: asViewer(true) })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});
