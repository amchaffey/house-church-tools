import { describe, expect, it } from 'vitest';
import { DEFAULT_HEAT, type MapData, MinistryMapSettings, initialsOf, sideOf } from '../shared/index.ts';
import { allDisciples, applyAction, heatColorFor, heatCounts, overlooked } from '../shared/graph.ts';
import { UndoStack } from '../shared/undo.ts';
import { renderMapSvg } from '../shared/svg.ts';
import { layoutMap } from '../shared/layout.ts';

const person = (id: string, tierId: string, dgroupId: string | null = null) => ({
  id,
  firstName: id,
  lastName: 'X',
  gender: null,
  side: null,
  status: 'member',
  tierId,
  dgroupId,
  sort: 0,
});
const data = (over: Partial<MapData> = {}): MapData => ({
  tiers: [
    { id: 'g', name: 'D-Group', description: '', sort: 0, holdsGroups: true, overlooked: true },
    { id: 'i', name: 'Intercede', description: '', sort: 1, holdsGroups: false, overlooked: false },
    { id: 'v', name: 'Invest', description: '', sort: 2, holdsGroups: false, overlooked: true },
  ],
  groups: [{ id: 'g1', name: 'Alpha', side: 'male', leaderPersonId: 'L', sort: 0 }],
  people: [person('L', 'g', 'g1'), person('m1', 'g', 'g1'), person('m2', 'g', 'g1'), person('z', 'v'), person('q', 'i')],
  connections: [],
  disciples: [],
  settings: { heat: DEFAULT_HEAT, linesDefault: 'hidden', personActions: ['prayer.request'] },
  ...over,
});

describe('disciples and heat', () => {
  it('derives leader to member links, dedupes manual duplicates, skips the leader and unplaced people', () => {
    const d = data({
      disciples: [
        { makerId: 'L', discipleId: 'm1' },
        { makerId: 'm1', discipleId: 'z' },
        { makerId: 'm1', discipleId: 'ghost' },
      ],
    });
    const links = allDisciples(d);
    expect(
      links
        .filter((l) => l.via === 'dgroup')
        .map((l) => l.discipleId)
        .sort(),
    ).toEqual(['m1', 'm2']);
    expect(links.filter((l) => l.makerId === 'L' && l.discipleId === 'm1')).toHaveLength(1);
    expect(links.find((l) => l.discipleId === 'z')?.via).toBe('map');
    expect(links.some((l) => l.discipleId === 'ghost')).toBe(false);
  });
  it('counts disciple links and connections, not planned', () => {
    const d = data({
      connections: [
        { a: 'm1', b: 'z', kind: 'connection', note: '' },
        { a: 'm2', b: 'z', kind: 'planned', note: '' },
      ],
    });
    const c = heatCounts(d);
    expect(c.get('L')).toBe(2);
    expect(c.get('m1')).toBe(2);
    expect(c.get('z')).toBe(1);
    expect(c.get('q')).toBe(0);
  });
  it('picks the heat colour by threshold', () => {
    expect(heatColorFor(0, DEFAULT_HEAT)).toBe('grey');
    expect(heatColorFor(2, DEFAULT_HEAT)).toBe('green');
    expect(heatColorFor(3, DEFAULT_HEAT)).toBe('gold');
    expect(heatColorFor(9, DEFAULT_HEAT)).toBe('red');
  });
  it('lists overlooked people, skipping tiers that do not count', () => {
    const o = overlooked(data());
    expect(o.map((g) => g.tier.id)).toEqual(['v']);
    expect(o[0]!.people.map((p) => p.id)).toEqual(['z']);
    const o2 = overlooked(data({ connections: [{ a: 'z', b: 'q', kind: 'connection', note: '' }] }));
    expect(o2).toEqual([]);
  });
});

describe('optimistic actions are idempotent', () => {
  it('adds and removes connections once', () => {
    let d = data();
    d = applyAction(d, { t: 'conn', a: 'z', b: 'm1', kind: 'planned' });
    d = applyAction(d, { t: 'conn', a: 'm1', b: 'z', kind: 'planned' });
    expect(d.connections).toHaveLength(1);
    d = applyAction(d, { t: 'conn', a: 'm1', b: 'z', kind: 'connection' });
    expect(d.connections[0]!.kind).toBe('connection');
    d = applyAction(d, { t: 'unconn', a: 'z', b: 'm1' });
    d = applyAction(d, { t: 'unconn', a: 'z', b: 'm1' });
    expect(d.connections).toHaveLength(0);
  });
});

describe('UndoStack', () => {
  it('undoes, redoes, clears redo on a new change and caps at 100', async () => {
    let n = 0;
    const s = new UndoStack();
    const step = (label: string) => ({
      label,
      run: () => {
        n++;
      },
      inverse: () => {
        n--;
      },
    });
    n++;
    s.record(step('one'));
    n++;
    s.record(step('two'));
    expect(s.undoLabel).toBe('two');
    await s.undo();
    expect(n).toBe(1);
    expect(s.redoLabel).toBe('two');
    await s.redo();
    expect(n).toBe(2);
    await s.undo();
    s.record(step('three'));
    expect(s.redoLabel).toBeNull();
    for (let i = 0; i < 150; i++) s.record(step(`x${i}`));
    expect(s.size).toBe(100);
    expect(await new UndoStack().undo()).toBeNull();
  });
});

describe('svg', () => {
  it('renders every placed person and escapes names', () => {
    const d = data();
    const layout = layoutMap(
      d.people.map((p) => ({ id: p.id, tierId: p.tierId, dgroupId: p.dgroupId, sort: p.sort, side: 'male' })),
      d.tiers.map((t) => ({ ...t })),
      [{ id: 'g1', name: 'Alpha', side: 'male', sort: 0 }],
      'male',
      700,
    );
    const svg = renderMapSvg({
      layout,
      names: { L: 'A & <B>' },
      initials: { L: 'AB', m1: 'M' },
      fills: {},
      lines: [
        { a: 'L', b: 'm1', kind: 'disciple' },
        { a: 'z', b: 'q', kind: 'planned' },
      ],
      title: 'Guys',
    });
    expect(svg.match(/<path transform=/g)).toHaveLength(5);
    expect(svg).toContain('A &amp; &lt;B&gt;');
    expect(svg).toContain('stroke-dasharray="6 4"');
    expect(svg).toContain('>AB</text>');
    const bare = renderMapSvg({ layout, names: {}, initials: {}, fills: {}, lines: [], title: 'Guys' });
    expect(bare).not.toMatch(/<path [^>]*fill="none"/);
  });
});

import { planMove, snapshot } from '../shared/moves.ts';

describe('planMove', () => {
  const d = data({
    people: [
      { ...person('a', 'v'), sort: 0 },
      { ...person('b', 'v'), sort: 1 },
      { ...person('c', 'v'), sort: 2 },
      { ...person('m1', 'g', 'g1'), sort: 0 },
    ],
  });
  it('reorders inside a tier, changing only what shifts', () => {
    const items = planMove(d, 'c', { tierId: 'v', dgroupId: null, beforeId: 'a' });
    expect(items.map((i) => [i.personId, i.sort]).sort()).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 0],
    ]);
  });
  it('does nothing when dropped where it already is', () => {
    expect(planMove(d, 'b', { tierId: 'v', dgroupId: null, beforeId: 'c' })).toEqual([]);
  });
  it('moves across tiers, reindexing the old tier, and drops the group outside group tiers', () => {
    const items = planMove(d, 'a', { tierId: 'i', dgroupId: 'g1', beforeId: null });
    const a = items.find((i) => i.personId === 'a')!;
    expect(a).toMatchObject({ tierId: 'i', dgroupId: null, sort: 0 });
    expect(items.find((i) => i.personId === 'b')?.sort).toBe(0);
    expect(items.find((i) => i.personId === 'c')?.sort).toBe(1);
  });
  it('moves into a group and the snapshot restores the old state', () => {
    const items = planMove(d, 'b', { tierId: 'g', dgroupId: 'g1', beforeId: 'm1' });
    expect(items.find((i) => i.personId === 'b')).toMatchObject({ tierId: 'g', dgroupId: 'g1', sort: 0 });
    const back = snapshot(
      d,
      items.map((i) => i.personId),
    );
    expect(back.find((i) => i.personId === 'b')).toMatchObject({ tierId: 'v', sort: 1 });
  });
});

describe('UndoStack failures', () => {
  it('drops a failed step and keeps the stack in place when undo or redo fails', async () => {
    const s = new UndoStack();
    const ok = s.record({ label: 'ok', run: () => true, inverse: () => true });
    const bad = s.record({ label: 'bad', run: () => false, inverse: () => false });
    s.drop(bad);
    expect(s.undoLabel).toBe('ok');
    const flaky = s.record({ label: 'flaky', run: () => true, inverse: () => false });
    expect(await s.undo()).toBeNull();
    expect(s.undoLabel).toBe('flaky');
    expect(s.redoLabel).toBeNull();
    void ok;
    void flaky;
  });
});

describe('sides, initials and settings', () => {
  it('reads the side from gender in any case, and nothing else', () => {
    expect(sideOf('Male')).toBe('male');
    expect(sideOf(' FEMALE ')).toBe('female');
    expect(sideOf('other')).toBeNull();
    expect(sideOf(null)).toBeNull();
  });
  it('makes initials from the first and last name', () => {
    expect(initialsOf({ firstName: 'ada', lastName: 'Lovelace' })).toBe('AL');
    expect(initialsOf({ firstName: 'Cher', lastName: '' })).toBe('C');
  });
  it('still parses old settings that have a split key, and drops it', () => {
    const old = { split: { field: 'gender', labels: { male: 'Guys' } }, heat: DEFAULT_HEAT, linesDefault: 'shown' };
    const parsed = MinistryMapSettings.parse(old);
    expect(parsed).not.toHaveProperty('split');
    expect(parsed.linesDefault).toBe('shown');
    expect(MinistryMapSettings.parse({}).personActions).toEqual(['prayer.request']);
  });
});
