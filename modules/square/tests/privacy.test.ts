import { call, fakeContext, provide, testDatabase } from '@hct/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import square from '../server/index.ts';
import { router } from '../server/router.ts';

// biome-ignore lint/suspicious/noExplicitAny: test helper
const prov = async (...a: Parameters<typeof provide>) => (await provide(...a)) as any[];
const t = testDatabase();
let seed: Awaited<ReturnType<typeof t.seedCommunity>>;
let alice: string;
let bob: string;
let carol: string;
const focus = { type: 'pipeline.focus', id: '00000000-0000-4000-8000-000000000001' };
const as = (personId: string, permissions: string[], resolves: unknown[] | null = null) =>
  fakeContext({
    db: t.db,
    communityId: seed.communityId,
    moduleId: 'square',
    permissions,
    user: { personId },
    people: seed.people.map((p) => ({ id: p.id, firstName: p.firstName, lastName: p.lastName, archivedAt: null })),
    capabilities: {
      'refs.resolve': resolves ?? [
        { ref: focus, label: 'Three Circles · Bob Disciple', href: `/pipeline/people/${bob}?focus=${focus.id}` },
      ],
    },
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

describe('square', () => {
  let id: string;

  it('starts a track and does not duplicate an active one for the same skill Ref', async () => {
    const ctx = as(alice, ['square.access']);
    const a = await call(router.start, { discipleId: bob, skillRef: focus, skillLabel: 'Three Circles · Bob', stage: 1 }, { context: ctx });
    const b = await call(router.start, { discipleId: bob, skillRef: focus, stage: 1 }, { context: ctx });
    expect(b).toEqual({ id: a.id, existing: true });
    id = a.id;
    const list = await call(router.list, { includeLaunched: false }, { context: ctx });
    expect(list[0]).toMatchObject({ disciple: 'Bob Disciple', stage: 1, daysInStage: 0 });
    expect(list[0]!.skill).toMatchObject({ label: 'Three Circles', removed: false });
  });

  it('moves forward and back, and launching publishes square.launched', async () => {
    const ctx = as(alice, ['square.access']);
    await call(router.move, { id, direction: 'advance', note: 'Did it' }, { context: ctx });
    await call(router.move, { id, direction: 'back' }, { context: ctx });
    await expect(call(router.move, { id, direction: 'back' }, { context: ctx })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    for (let i = 0; i < 3; i++) await call(router.move, { id, direction: 'advance' }, { context: ctx });
    await expect(call(router.move, { id, direction: 'advance' }, { context: ctx })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    const r = await call(router.move, { id, direction: 'advance', launched: true }, { context: ctx });
    expect(r.status).toBe('launched');
    expect(ctx.published).toHaveLength(1);
    expect(ctx.published[0]).toMatchObject({ type: 'square.launched', payload: { skill: focus } });
  });

  it('start requires the skill Ref to resolve for the caller and be about the same disciple', async () => {
    const other = { type: 'pipeline.focus', id: '00000000-0000-4000-8000-000000000002' };
    await expect(call(router.start, { discipleId: bob, skillRef: other }, { context: as(alice, ['square.access']) })).rejects.toMatchObject(
      {
        code: 'BAD_REQUEST',
      },
    );
    const wrong = [{ ref: other, label: 'X · Carol', href: `/pipeline/people/${carol}?focus=${other.id}` }];
    await expect(
      call(router.start, { discipleId: bob, skillRef: other }, { context: as(alice, ['square.access'], wrong) }),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });

  it('two moves from the same stage: one wins, the other gets CONFLICT', async () => {
    const ctx = as(alice, ['square.access']);
    const { id: tid } = await call(router.start, { discipleId: bob, skillText: 'Racing' }, { context: ctx });
    const results = await Promise.allSettled([
      call(router.move, { id: tid, direction: 'advance', fromStage: 1 }, { context: as(alice, ['square.access']) }),
      call(router.move, { id: tid, direction: 'advance', fromStage: 1 }, { context: as(alice, ['square.access']) }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(lost.reason).toMatchObject({ code: 'CONFLICT' });
    const got = await call(router.get, { id: tid }, { context: ctx });
    expect(got.stage).toBe(2);
    expect(got.changes).toHaveLength(2);
  });

  it('focusTrack returns the latest track whatever its status', async () => {
    const ctx = as(alice, ['square.access']);
    const t = await call(router.focusTrack, { focusId: focus.id }, { context: ctx });
    expect(t).toMatchObject({ status: 'launched' });
  });

  it('an admin with * and the disciple see nothing', async () => {
    for (const ctx of [as(carol, ['*']), as(bob, ['square.access'])]) {
      expect(await call(router.list, { includeLaunched: true }, { context: ctx })).toEqual([]);
      await expect(call(router.get, { id }, { context: ctx })).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(call(router.move, { id, direction: 'back' }, { context: ctx })).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(call(router.noteAdd, { id, body: 'x' }, { context: ctx })).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(call(router.close, { id }, { context: ctx })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    }
  });

  it('settings need square.settings.manage', async () => {
    await expect(call(router.settingsSet, { stages: [1, 2, 3, 4] }, { context: as(alice, ['square.access']) })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('profile.summary and refs.resolve answer only the maker', async () => {
    const ctx = as(alice, ['square.access']);
    const t2 = await call(router.start, { discipleId: bob, skillText: 'Prayer' }, { context: ctx });
    const input = (viewerId: string) => ({ personId: bob, viewerId, context: 'profile' as const });
    const mine = await prov(square, 'profile.summary', input(alice), ctx);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ sensitive: true });
    expect(await prov(square, 'profile.summary', input(carol), as(carol, ['*']))).toEqual([]);
    expect(await prov(square, 'profile.summary', input(bob), as(bob, ['square.access']))).toEqual([]);
    expect(await prov(square, 'profile.summary', input(alice), as(carol, ['*']))).toEqual([]);
    const refs = [{ type: 'square.track', id: t2.id }];
    expect(await prov(square, 'refs.resolve', { refs }, ctx)).toHaveLength(1);
    expect(await prov(square, 'refs.resolve', { refs }, as(carol, ['*']))).toEqual([]);
  });
});
