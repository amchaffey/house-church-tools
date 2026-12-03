import { describe, expect, it } from 'vitest';
import { evaluate, solve } from '../server/engine/solver.ts';
import { type Assignee, DAY, type Problem, key } from '../server/engine/types.ts';

const start = new Date('2026-12-04T00:30:00Z');
const meetings = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, startsAt: new Date(start.getTime() + i * 7 * DAY) }));
const person = (id: string, gender: string, household: string): Assignee => ({
  id,
  name: id,
  kind: 'person',
  personIds: [id],
  gender,
  householdId: household,
});

function problem(over: Partial<Problem> & { assignees: Assignee[] }): Problem {
  return {
    scheduleKey: 'childcare',
    scheduleNames: new Map([['teaching', 'Teaching']]),
    slots: 2,
    meetings: meetings(6),
    unavailable: new Set(),
    fixed: new Map(),
    others: new Map(),
    parents: new Map(),
    inCare: new Map(),
    history: new Map(),
    priorDates: new Map(),
    ...over,
  };
}

const specs = [
  { plugin: 'available', params: {} },
  { plugin: 'parentPresent', params: {} },
  { plugin: 'pairing', params: { rule: 'sameGender', strength: 'hard' } },
  { plugin: 'pairing', params: { rule: 'differentHouseholds', strength: 'soft' } },
  { plugin: 'notAssignedIn', params: { schedules: ['teaching'] } },
  { plugin: 'fairLoad', params: {} },
];

const people = [
  person('ann', 'f', 'h1'),
  person('bea', 'f', 'h2'),
  person('cat', 'f', 'h3'),
  person('dan', 'm', 'h1'),
  person('eli', 'm', 'h4'),
  person('fay', 'f', 'h5'),
];

describe('childcare solve', () => {
  it('fills every night with same-gender pairs, a parent each night, and respects unavailability and teaching', async () => {
    const ms = meetings(6);
    const parents = new Set(['ann', 'dan']);
    const p = problem({
      assignees: people,
      parents: new Map(ms.map((m) => [m.id, parents])),
      inCare: new Map(ms.map((m) => [m.id, 1])),
      unavailable: new Set([key('m0', 'ann'), key('m1', 'dan')]),
      others: new Map([['teaching', new Map([['m2', new Set(['ann'])]])]]),
    });
    const r = await solve(p, specs);
    expect(r.status).toBe('optimal');
    expect(r.chosen.size).toBe(6);
    for (const [m, ids] of r.chosen) {
      expect(ids).toHaveLength(2);
      const g = new Set(ids.map((i) => people.find((x) => x.id === i)?.gender));
      expect(g.size).toBe(1);
      expect(ids.some((i) => parents.has(i))).toBe(true);
      expect(ids).not.toContain(m === 'm0' ? 'ann' : '-');
      if (m === 'm2') expect(ids).not.toContain('ann');
    }
    const plan = { slots: r.chosen };
    expect(evaluate(p, specs, plan).filter((v) => v.hard)).toEqual([]);
  });

  it('balances load', async () => {
    const r = await solve(problem({ assignees: people.filter((x) => x.gender === 'f') }), [{ plugin: 'fairLoad', params: {} }]);
    const counts = new Map<string, number>();
    for (const ids of r.chosen.values()) for (const i of ids) counts.set(i, (counts.get(i) ?? 0) + 1);
    expect(Math.max(...counts.values()) - Math.min(...counts.values())).toBeLessThanOrEqual(1);
  });

  it('says which rule and meeting block an infeasible night, and fills the rest', async () => {
    const ms = meetings(3);
    const p = problem({
      meetings: ms,
      assignees: people,
      parents: new Map(ms.map((m) => [m.id, new Set(['ann', 'dan'])])),
      inCare: new Map(ms.map((m) => [m.id, 2])),
      unavailable: new Set([key('m1', 'ann'), key('m1', 'dan')]),
    });
    const r = await solve(p, specs);
    expect(r.status).toBe('partial');
    expect(r.blocked.map((b) => b.meetingId)).toEqual(['m1']);
    expect(r.blocked[0]?.rules).toContain('No parent of a child in care');
    expect(r.chosen.has('m0') && r.chosen.has('m2') && !r.chosen.has('m1')).toBe(true);
  });

  it('keeps fixed assignments and fills the other slot', async () => {
    const p = problem({ meetings: meetings(1), assignees: people, fixed: new Map([['m0', ['eli']]]) });
    const r = await solve(p, [{ plugin: 'pairing', params: { rule: 'sameGender', strength: 'hard' } }]);
    expect(r.chosen.get('m0')).toHaveLength(1);
    expect(['dan']).toContain(r.chosen.get('m0')?.[0]);
  });
});

describe('evaluate (manual edit warnings)', () => {
  it('labels broken rules', () => {
    const p = problem({
      meetings: meetings(2),
      assignees: people,
      parents: new Map([['m0', new Set(['ann'])]]),
      inCare: new Map([['m0', 1]]),
      unavailable: new Set([key('m0', 'bea')]),
    });
    const v = evaluate(p, specs, { slots: new Map([['m0', ['bea', 'eli']]]) });
    const rules = v.map((x) => x.rule);
    expect(rules).toContain('Unavailable');
    expect(rules).toContain('Workers are not the same gender');
    expect(rules).toContain('No parent of a child in care');
  });
  it('flags soft spread-out violations', () => {
    const p = problem({ meetings: meetings(2), assignees: people });
    const v = evaluate(p, [{ plugin: 'spreadOut', params: { weeks: 2 } }], {
      slots: new Map([
        ['m0', ['ann']],
        ['m1', ['ann']],
      ]),
    });
    expect(v.length).toBeGreaterThan(0);
    expect(v.every((x) => !x.hard)).toBe(true);
  });
});
