import { call, fakeContext, testDatabase } from '@hct/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { checkStatus } from '../server/engine/solver.ts';
import { type PubCell, meetingEditProblem, planPublish, whoToEmail } from '../server/publish.ts';
import { router } from '../server/router.ts';
import { ageOn } from '../shared/index.ts';

const cell = (id: string, meetingId: string, slot: number, assigneeId: string | null, note: string | null = null): PubCell => ({
  id,
  meetingId,
  slot,
  assigneeId,
  note,
  locked: false,
});

describe('meeting edit permissions', () => {
  const before = {
    title: 'T',
    location: null,
    note: null,
    kind: 'regular',
    startsAt: new Date('2026-12-05T00:30:00Z'),
    endsAt: new Date('2026-12-05T03:30:00Z'),
    cancelled: false,
  };
  const input = (o = {}, needs = [{ scheduleKey: 'childcare' }]) => ({ ...before, ...o, needs });
  it('a scoped coordinator may change only their own Needs box', () => {
    const who = { admin: false, managedKeys: new Set(['childcare']) };
    expect(meetingEditProblem(who, before, input())).toBeNull();
    expect(meetingEditProblem(who, before, input({ title: 'Other' }))).toMatch(/schedule admin/);
    expect(meetingEditProblem(who, before, input({ kind: 'game' }))).toMatch(/schedule admin/);
    expect(meetingEditProblem(who, before, input({}, [{ scheduleKey: 'hosting' }]))).toMatch(/coordinate/);
  });
  it('a type admin may change anything', () => {
    expect(
      meetingEditProblem(
        { admin: true, managedKeys: new Set() },
        before,
        input({ title: 'Other', kind: 'game' }, [{ scheduleKey: 'hosting' }]),
      ),
    ).toBeNull();
  });
});

describe('publish plan', () => {
  it('updates in place with no email when the assignee is unchanged', () => {
    const plan = planPublish([cell('p1', 'm1', 1, 'ann')], [cell('d1', 'm1', 1, 'ann', 'bring keys')]);
    expect(plan.updates).toEqual([{ id: 'p1', note: 'bring keys', locked: false }]);
    expect(plan.deletes).toEqual([]);
    expect(plan.inserts).toEqual([]);
    expect(whoToEmail(plan)).toEqual({ added: [], removed: [] });
  });
  it('emails the new assignee and the person removed from a slot', () => {
    const plan = planPublish(
      [cell('p1', 'm1', 1, 'ann'), cell('p2', 'm2', 1, 'bea')],
      [cell('d1', 'm1', 1, 'cat'), cell('d2', 'm2', 1, null)],
    );
    expect(whoToEmail(plan)).toEqual({
      added: [{ assigneeId: 'cat', meetingId: 'm1' }],
      removed: [
        { assigneeId: 'ann', meetingId: 'm1' },
        { assigneeId: 'bea', meetingId: 'm2' },
      ],
    });
  });
  it('does not tell someone they were removed from a meeting they still have', () => {
    const plan = planPublish([cell('p1', 'm1', 1, 'ann')], [cell('d1', 'm1', 1, 'bea'), cell('d2', 'm1', 2, 'ann')]);
    expect(whoToEmail(plan).removed).toEqual([]);
  });
});

describe('solver status', () => {
  it('accepts Optimal and a feasible time-limit stop, rejects the rest', () => {
    expect(checkStatus({ Status: 'Optimal' })).toBe('ok');
    expect(checkStatus({ Status: 'Infeasible' })).toBe('infeasible');
    expect(checkStatus({ Status: 'Time limit reached', ObjectiveValue: 3, Columns: { x: { Primal: 1 } } })).toBe('ok');
    expect(() => checkStatus({ Status: 'Time limit reached', Columns: {} })).toThrow(/Nothing was changed/);
    expect(() => checkStatus({ Status: 'Unbounded' })).toThrow();
  });
});

describe('age on the local meeting date', () => {
  it('uses the community time zone', () => {
    const friday = new Date('2026-12-05T00:30:00Z'); // Dec 4 in Chicago
    expect(ageOn('2013-12-05', friday, 'America/Chicago')).toBe(12);
    expect(ageOn('2013-12-05', friday, 'UTC')).toBe(13);
  });
});

describe('child_care', () => {
  it('rejects people that do not exist and is keyed by (community, person)', async () => {
    const ctx = fakeContext({
      permissions: [{ permission: 'scheduling.schedule.manage', scope: 'childcare' }, 'scheduling.access'],
      moduleId: 'scheduling',
    });
    await expect(
      call(router.childCare.set, { personId: '00000000-0000-0000-0000-000000000000', on: true }, { context: ctx }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const td = testDatabase();
    try {
      const pk = await td.admin.execute(
        sql`select count(*)::int as n from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indrelid = 'scheduling.child_care'::regclass and i.indisprimary`,
      );
      expect((pk.rows[0] as { n: number }).n).toBe(2);
    } finally {
      await td.end();
    }
  });
});
