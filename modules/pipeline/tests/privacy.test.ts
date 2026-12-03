import { call, fakeContext, provide, testDatabase } from '@hct/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { between } from '../shared/index.ts';
import { detailFollowupProps } from '../ui/lib.ts';
import pipeline from '../server/index.ts';
import { router } from '../server/router.ts';

// biome-ignore lint/suspicious/noExplicitAny: test helper
const prov = async (...a: Parameters<typeof provide>) => (await provide(...a)) as any[];
const t = testDatabase();
let seed: Awaited<ReturnType<typeof t.seedCommunity>>;
let alice: string;
let bob: string;
let carol: string;
const people = () => seed.people.map((p) => ({ id: p.id, firstName: p.firstName, lastName: p.lastName, archivedAt: null }));
const as = (personId: string, permissions: string[]) =>
  fakeContext({
    db: t.db,
    communityId: seed.communityId,
    moduleId: 'pipeline',
    permissions,
    user: { personId },
    people: people(),
    capabilities: personId === alice ? { 'relations.disciplesOf': [{ person: { type: 'core.person', id: bob }, via: 'map' }] } : {},
  });

beforeAll(async () => {
  seed = await t.seedCommunity([
    { firstName: 'Alice', lastName: 'Maker' },
    { firstName: 'Bob', lastName: 'Disciple' },
    { firstName: 'Carol', lastName: 'Admin' },
  ]);
  [alice, bob, carol] = seed.people.map((p) => p.id) as [string, string, string];
});
afterAll(async () => {
  await seed.cleanup();
  await t.end();
});

describe('pipeline privacy', () => {
  let focusId: string;
  it('maker records a role, focus and note', async () => {
    const ctx = as(alice, ['pipeline.access']);
    const tpl = await call(router.template, undefined, { context: ctx });
    expect(tpl.levels.map((l) => l.name)).toEqual(['Leading Self', 'Leading Others', 'Leading Leaders']);
    const role = tpl.options.find((o) => o.label === 'DG Member')!;
    const growth = tpl.options.find((o) => o.label === 'Three Circles')!;
    await call(router.roleSet, { personId: bob, optionId: role.id, active: true }, { context: ctx });
    const added = await call(router.focusAdd, { personId: bob, optionId: growth.id }, { context: ctx });
    expect(added.offersSquare).toBe(true);
    focusId = added.focusId;
    await call(router.noteAdd, { focusId, body: 'Practised with a friend', milestone: true }, { context: ctx });
    const list = await call(router.disciples, undefined, { context: ctx });
    expect(list[0]).toMatchObject({ roles: ['DG Member'], focusCount: 1, via: 'map' });
  });

  it('an admin with * sees nothing of it', async () => {
    const ctx = as(carol, ['*']);
    expect(await call(router.disciples, undefined, { context: ctx })).toEqual([]);
    await expect(call(router.focusGet, { focusId }, { context: ctx })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(call(router.noteAdd, { focusId, body: 'x', milestone: false }, { context: ctx })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(call(router.focusRemove, { focusId }, { context: ctx })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('the disciple cannot read their own record', async () => {
    const ctx = as(bob, ['pipeline.access']);
    await expect(call(router.focusGet, { focusId }, { context: ctx })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await call(router.disciples, undefined, { context: ctx })).toEqual([]);
  });

  it('template editing needs its permission', async () => {
    const ctx = as(alice, ['pipeline.access']);
    await expect(call(router.levelAdd, { name: 'X' }, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('profile.summary returns a sensitive section only for the maker', async () => {
    const input = (viewerId: string) => ({ personId: bob, viewerId, context: 'profile' as const });
    const mine = await prov(pipeline, 'profile.summary', input(alice), as(alice, ['pipeline.access']));
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ sensitive: true });
    expect(await prov(pipeline, 'profile.summary', input(carol), as(carol, ['*']))).toEqual([]);
    expect(await prov(pipeline, 'profile.summary', input(bob), as(bob, ['pipeline.access']))).toEqual([]);
    expect(await prov(pipeline, 'profile.summary', { ...input(alice), context: 'prayer' }, as(alice, ['pipeline.access']))).toHaveLength(1);
    expect(await prov(pipeline, 'profile.summary', { ...input(carol), context: 'prayer' }, as(carol, ['*']))).toEqual([]);
    // a caller cannot claim to be the maker
    expect(await prov(pipeline, 'profile.summary', input(alice), as(carol, ['*']))).toEqual([]);
  });

  it("refs.resolve labels only the maker's focus", async () => {
    const refs = [{ type: 'pipeline.focus', id: focusId }];
    const mine = await prov(pipeline, 'refs.resolve', { refs }, as(alice, []));
    expect(mine[0].label).toBe('Three Circles · Bob Disciple');
    expect(await prov(pipeline, 'refs.resolve', { refs }, as(carol, ['*']))).toEqual([]);
  });

  it('square.launched adds one milestone note, even if delivered twice', async () => {
    const event = {
      id: 'evt-1',
      type: 'square.launched',
      communityId: seed.communityId,
      occurredAt: new Date(),
      actor: null,
      payload: {
        track: { type: 'square.track', id: 't1' },
        maker: { type: 'core.person', id: alice },
        disciple: { type: 'core.person', id: bob },
        skill: { type: 'pipeline.focus', id: focusId },
        skillLabel: 'Three Circles',
      },
    };
    const sys = fakeContext({ db: t.db, communityId: seed.communityId, moduleId: 'pipeline', user: null });
    await pipeline.on['square.launched'](event, sys);
    await pipeline.on['square.launched'](event, sys);
    const f = await call(router.focusGet, { focusId }, { context: as(alice, ['pipeline.access']) });
    expect(f.notes.filter((n) => n.milestone && n.body.startsWith('Launched'))).toHaveLength(1);
  });

  it('the launch note is keyed on the track: a second event for the same track adds nothing', async () => {
    const sys = fakeContext({ db: t.db, communityId: seed.communityId, moduleId: 'pipeline', user: null });
    const mk = (id: string) => ({
      id,
      type: 'square.launched',
      communityId: seed.communityId,
      occurredAt: new Date(),
      actor: null,
      payload: {
        track: { type: 'square.track', id: 't1' },
        maker: { type: 'core.person', id: alice },
        disciple: { type: 'core.person', id: bob },
        skill: { type: 'pipeline.focus', id: focusId },
        skillLabel: 'Three Circles',
      },
    });
    await pipeline.on['square.launched'](mk('evt-other-id'), sys);
    const f = await call(router.focusGet, { focusId }, { context: as(alice, ['pipeline.access']) });
    expect(f.notes.filter((n) => n.body.startsWith('Launched'))).toHaveLength(1);
  });

  it('concurrent adds of the same option make one live focus', async () => {
    const tpl = await call(router.template, undefined, { context: as(alice, ['pipeline.access']) });
    const opt = tpl.options.find((o) => o.label === 'Prayer rhythm')!;
    const rs = await Promise.all([
      call(router.focusAdd, { personId: bob, optionId: opt.id }, { context: as(alice, ['pipeline.access']) }),
      call(router.focusAdd, { personId: bob, optionId: opt.id }, { context: as(alice, ['pipeline.access']) }),
    ]);
    expect(rs[0].focusId).toBe(rs[1].focusId);
    const grid = await call(router.grid, { personId: bob }, { context: as(alice, ['pipeline.access']) });
    expect(grid.focuses.filter((f) => f.optionId === opt.id)).toHaveLength(1);
  });

  it('a column with recorded focuses cannot change kind', async () => {
    const mgr = as(alice, ['pipeline.access', 'pipeline.template.manage']);
    const tpl = await call(router.template, undefined, { context: mgr });
    const col = tpl.columns.find((c) => c.name === 'Content and Vehicle')!;
    await expect(call(router.columnUpdate, { id: col.id, kind: 'role' }, { context: mgr })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('followups slot props: only for columns that offer a Square, about the focus person', () => {
    const f = { id: 'f1', label: 'X · Bob', person: { id: 'p1' } };
    expect(detailFollowupProps({ ...f, offersSquare: false })).toBeNull();
    expect(detailFollowupProps({ ...f, offersSquare: true })).toMatchObject({ person: { type: 'core.person', id: 'p1' }, mode: 'detail' });
  });

  it('removing a focus archives it and keeps notes', async () => {
    const ctx = as(alice, ['pipeline.access']);
    await call(router.focusRemove, { focusId }, { context: ctx });
    const f = await call(router.focusGet, { focusId }, { context: ctx });
    expect(f.removedAt).not.toBeNull();
    expect(f.notes.length).toBeGreaterThan(0);
    const r = await prov(pipeline, 'refs.resolve', { refs: [{ type: 'pipeline.focus', id: focusId }] }, ctx);
    expect(r[0].deleted).toBe(true);
  });
});

describe('between', () => {
  it('sorts between neighbours', () => {
    let a: string | null = null;
    let b: string | null = null;
    for (let i = 0; i < 30; i++) {
      const m = between(a, b);
      if (a !== null) expect(m > a).toBe(true);
      if (b !== null) expect(m < b).toBe(true);
      if (i % 2) a = m;
      else b = m;
    }
    expect(between('00', '01') > '00').toBe(true);
  });
});
