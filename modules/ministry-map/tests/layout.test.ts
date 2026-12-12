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
  it('group tier area outside any box falls back to Unassigned', () => {
    const t1 = l.bands[0]!;
    const taken = l.containers.filter((c) => c.tierId === 't1');
    const right = Math.max(...taken.map((c) => c.x + c.w)) + 4;
    expect(hitTest(l, Math.min(right, t1.w - 2), t1.y + 5)?.kind).toBe('unassigned');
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
