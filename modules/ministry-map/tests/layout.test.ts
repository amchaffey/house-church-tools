import { describe, expect, it } from 'vitest';
import { hitTest, insertAt, insertIndex, layoutMap, type LayoutGroup, type LayoutPerson, type LayoutTier } from '../shared/layout.ts';

const tiers: LayoutTier[] = [
  { id: 't1', name: 'D-Group', sort: 0, holdsGroups: true },
  { id: 't2', name: 'Invest', sort: 1, holdsGroups: false },
];
const groups: LayoutGroup[] = [
  { id: 'g1', name: 'Alpha', side: 'male', sort: 0 },
  { id: 'g2', name: 'Beta', side: 'female', sort: 1 },
];
const mk = (id: string, tierId: string, dgroupId: string | null, side: string | null, sort = 0): LayoutPerson => ({
  id,
  tierId,
  dgroupId,
  side,
  sort,
});
const people = [
  mk('a', 't1', 'g1', 'male', 1),
  mk('b', 't1', 'g1', 'male', 0),
  mk('c', 't1', 'g2', 'female'),
  mk('d', 't1', null, 'male'),
  mk('e', 't2', null, 'female'),
  mk('f', 't2', null, null),
];

describe('layoutMap', () => {
  it('stacks bands in tier order without overlap', () => {
    const l = layoutMap(people, tiers, groups, 'male', 800);
    expect(l.bands.map((b) => b.tierId)).toEqual(['t1', 't2']);
    const [b1, b2] = l.bands;
    expect(b2!.y).toBeGreaterThanOrEqual(b1!.y + b1!.h);
    expect(l.height).toBeGreaterThanOrEqual(b2!.y + b2!.h);
  });
  it('orders people by sort and keeps them inside their box', () => {
    const l = layoutMap(people, tiers, groups, 'male', 800);
    const box = l.containers.find((c) => c.dgroupId === 'g1')!;
    expect(box.ids).toEqual(['b', 'a']);
    for (const id of box.ids) {
      const n = l.nodes[id]!;
      expect(n.x).toBeGreaterThanOrEqual(box.x);
      expect(n.x).toBeLessThan(box.x + box.w);
      expect(n.y).toBeGreaterThanOrEqual(box.y);
      expect(n.y).toBeLessThan(box.y + box.h);
    }
  });
  it('draws one side only: its groups and people, never people with no gender', () => {
    const l = layoutMap(people, tiers, groups, 'male', 800);
    expect(Object.keys(l.nodes).sort()).toEqual(['a', 'b', 'd']);
    expect(l.containers.some((c) => c.dgroupId === 'g2')).toBe(false);
    const f = layoutMap(people, tiers, groups, 'female', 800);
    expect(Object.keys(f.nodes).sort()).toEqual(['c', 'e']);
  });
  it('puts people without a group in the Unassigned box and leaves out people with no side', () => {
    const l = layoutMap(people, tiers, groups, 'male', 800);
    expect(l.containers.find((c) => c.kind === 'unassigned')!.ids).toEqual(['d']);
    for (const side of ['male', 'female']) expect(layoutMap(people, tiers, groups, side, 800).nodes.f).toBeUndefined();
  });
  it('lays D-Groups and Unassigned side by side in one row of equal height, never wrapping', () => {
    const gs: LayoutGroup[] = Array.from({ length: 6 }, (_, i) => ({ id: `g${i}`, name: `G${i}`, side: 'male', sort: i }));
    const ppl = [
      ...Array.from({ length: 7 }, (_, i) => mk(`m${i}`, 't1', 'g0', 'male', i)),
      ...Array.from({ length: 4 }, (_, i) => mk(`n${i}`, 't1', 'g1', 'male', i)),
      mk('loose', 't1', null, 'male'),
    ];
    const l = layoutMap(ppl, tiers, gs, 'male', 400);
    const row = l.containers.filter((c) => c.tierId === 't1');
    expect(row.map((c) => c.dgroupId)).toEqual(['g0', 'g1', 'g2', 'g3', 'g4', 'g5', null]);
    expect(new Set(row.map((c) => c.y)).size).toBe(1);
    expect(new Set(row.map((c) => c.h)).size).toBe(1);
    for (let i = 1; i < row.length; i++) expect(row[i]!.x).toBeGreaterThanOrEqual(row[i - 1]!.x + row[i - 1]!.w);
    expect(row.every((c) => c.w >= 150 && c.w <= 300)).toBe(true);
    expect(row.find((c) => c.dgroupId === 'g0')!.cols).toBe(3);
    expect(row.find((c) => c.dgroupId === 'g1')!.cols).toBe(2);
    // the map grows to the right to hold the row, and every band spans it
    const right = Math.max(...row.map((c) => c.x + c.w));
    expect(l.width).toBeGreaterThan(400);
    expect(l.width).toBeGreaterThanOrEqual(right);
    for (const b of l.bands) expect(b.w).toBe(l.width);
    // the row is the first thing in its band, with no stacked boxes below
    expect(Math.max(...row.map((c) => c.y + c.h))).toBeLessThanOrEqual(l.bands[0]!.y + l.bands[0]!.h);
  });
  it('wraps rows on a narrow map and still fits the width', () => {
    const many = Array.from({ length: 12 }, (_, i) => mk(`p${i}`, 't2', null, 'male', i));
    const l = layoutMap(many, tiers, groups, 'male', 360);
    const band = l.containers.find((c) => c.tierId === 't2')!;
    expect(band.cols).toBeLessThan(12);
    for (const n of Object.values(l.nodes)) expect(n.x + 88).toBeLessThanOrEqual(360 + 1);
    expect(new Set(Object.values(l.nodes).map((n) => n.y)).size).toBeGreaterThan(1);
  });
  it('is deterministic and pure', () => {
    const copy = JSON.parse(JSON.stringify(people));
    expect(layoutMap(people, tiers, groups, 'male', 700)).toEqual(layoutMap(copy, tiers, groups, 'male', 700));
  });
  it('shows an empty Unassigned box only on request', () => {
    const none = people.filter((p) => p.dgroupId);
    expect(layoutMap(none, tiers, groups, 'male', 800).containers.some((c) => c.kind === 'unassigned')).toBe(false);
    expect(layoutMap(none, tiers, groups, 'male', 800, { showEmptyUnassigned: true }).containers.some((c) => c.kind === 'unassigned')).toBe(
      true,
    );
  });
});

describe('hit testing and ordering', () => {
  const l = layoutMap(people, tiers, groups, 'male', 800, { showEmptyUnassigned: true });
  it('finds the box under a point, then the band', () => {
    const box = l.containers.find((c) => c.dgroupId === 'g1')!;
    expect(hitTest(l, box.x + 5, box.y + 5)?.dgroupId).toBe('g1');
    const t2 = l.bands[1]!;
    expect(hitTest(l, t2.x + 5, t2.y + 5)?.tierId).toBe('t2');
    expect(hitTest(l, -50, -50)).toBeNull();
  });
  it('group tier area outside any box falls back to the nearest box sideways', () => {
    const t1 = l.bands[0]!;
    const boxes = l.containers.filter((c) => c.tierId === 't1');
    const first = boxes[0]!;
    const last = boxes[boxes.length - 1]!;
    expect(hitTest(l, 1, t1.y + 5)).toBe(first);
    expect(hitTest(l, last.x + last.w + 5, t1.y + 5)).toBe(last);
  });
  it('computes the insert index', () => {
    const box = l.containers.find((c) => c.dgroupId === 'g1')!;
    expect(insertIndex(box, box.x + 2, box.y + 30)).toBe(0);
    expect(insertIndex(box, box.x + 52, box.y + 134)).toBe(box.ids.length);
    expect(insertAt(['x', 'y', 'z'], 'z', 0)).toEqual(['z', 'x', 'y']);
    expect(insertAt(['x', 'y', 'z'], 'x', 9)).toEqual(['y', 'z', 'x']);
  });
});

import { curveControl, curvePath } from '../shared/curve.ts';
describe('curved lines', () => {
  it('bows 20-44 px to one side, the same way every time for a pair', () => {
    const p = { x: 0, y: 0 };
    const q = { x: 100, y: 0 };
    const c = curveControl(p, q, 'a-b');
    expect(c.x).toBe(50);
    expect([20, 28, 36, 44]).toContain(Math.abs(c.y));
    expect(curveControl(p, q, 'a-b')).toEqual(c);
    expect(curvePath(p, q, 'a-b')).toBe(`M0,0 Q50,${c.y} 100,0`);
    const sides = new Set(['a-b', 'a-c', 'a-d', 'b-c', 'b-d', 'c-d', 'x-y', 'y-z'].map((k) => Math.sign(curveControl(p, q, k).y)));
    expect(sides.size).toBe(2);
  });
});

import type { MapData } from '../shared/index.ts';
import { drawable, layoutSide } from '../shared/layout.ts';
import { renderMapSvg } from '../shared/svg.ts';

describe('guest band', () => {
  const person = (id: string, side: 'male' | 'female' | null, tierId: string, sort = 0, firstName = id) =>
    ({ id, side, tierId, sort, dgroupId: null, firstName, lastName: '' }) as MapData['people'][number];
  const data = {
    tiers: tiers.map((t) => ({ ...t })) as MapData['tiers'],
    groups: [] as MapData['groups'],
    people: [
      person('m1', 'male', 't1'),
      person('m2', 'male', 't2'),
      person('f1', 'female', 't2', 0, 'Zed'),
      person('f2', 'female', 't1', 5, 'Amy'),
      person('f3', 'female', 't1', 5, 'Abe'),
      person('f4', 'female', 't1'),
      person('x', null, 't1'),
    ],
    connections: [
      { a: 'f1', b: 'm1', kind: 'connection', note: '' },
      { a: 'f2', b: 'm2', kind: 'planned', note: '' },
      { a: 'f1', b: 'f2', kind: 'connection', note: '' },
      { a: 'f4', b: 'x', kind: 'connection', note: '' },
    ],
    disciples: [{ makerId: 'm1', discipleId: 'f3' }],
  } as unknown as MapData;

  it('lists other-side people with a line to this map, by tier then sort then name', () => {
    const l = layoutSide(data, 'male', 800);
    expect(l.guestBand?.ids).toEqual(['f3', 'f2', 'f1']);
    expect(l.guestBand?.name).toBe('Ladies connected to Guys');
    expect(l.nodes.f3?.guest).toBe(true);
    expect(l.nodes.f4).toBeUndefined();
    expect(l.nodes.m1?.guest).toBeUndefined();
    const f = layoutSide(data, 'female', 800);
    expect(f.guestBand?.ids).toEqual(['m1', 'm2']);
    expect(f.guestBand?.name).toBe('Guys connected to Ladies');
  });
  it('sits below every tier band and is not a drop target', () => {
    const l = layoutSide(data, 'male', 800);
    const last = l.bands[l.bands.length - 1]!;
    expect(l.guestBand!.y).toBeGreaterThanOrEqual(last.y + last.h);
    expect(l.height).toBeGreaterThanOrEqual(l.guestBand!.y + l.guestBand!.h);
    expect(hitTest(l, l.guestBand!.x + 5, l.guestBand!.y + 5)).toBeNull();
    expect(l.containers.every((c) => !c.ids.includes('f1'))).toBe(true);
  });
  it('has no band without cross-side lines, or when guests are turned off', () => {
    expect(layoutSide({ ...data, connections: [], disciples: [] }, 'male', 800).guestBand).toBeNull();
    const off = layoutSide(data, 'male', 800, { guests: false });
    expect(off.guestBand).toBeNull();
    expect(off.nodes.f1).toBeUndefined();
  });
  it('draws lines to guests but not between two guests', () => {
    const l = layoutSide(data, 'male', 800);
    expect(drawable(l, 'f1', 'm1')).toBe(true);
    expect(drawable(l, 'm1', 'f3')).toBe(true);
    expect(drawable(l, 'f1', 'f2')).toBe(false);
    expect(drawable(l, 'f4', 'm1')).toBe(false);
  });
  it('prints the band and its lines', () => {
    const l = layoutSide(data, 'male', 800);
    const svg = renderMapSvg({
      layout: l,
      names: {},
      initials: {},
      fills: {},
      lines: [
        { a: 'f1', b: 'm1', kind: 'connection' },
        { a: 'f1', b: 'f2', kind: 'connection' },
      ],
      title: 't',
    });
    expect(svg).toContain('LADIES CONNECTED TO GUYS');
    expect(svg.match(/<path [^>]*fill="none"/g)?.length).toBe(1);
    expect(svg.match(/<path transform=/g)?.length).toBe(Object.keys(l.nodes).length);
  });
});
