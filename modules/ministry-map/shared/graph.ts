import type { HeatColor, MapData, PersonDto, TierDto } from './index.ts';
import { pair, pairKey } from './index.ts';

export interface DiscipleLink {
  makerId: string;
  discipleId: string;
  /** `dgroup` = automatic (a D-Group leader to each member); `map` = drawn on the map */
  via: 'dgroup' | 'map';
  groupId?: string;
}

/** Group leader -> every other placed member of the group. Never stored. */
export function derivedDisciples(data: Pick<MapData, 'groups' | 'people'>): DiscipleLink[] {
  const out: DiscipleLink[] = [];
  for (const g of data.groups) {
    if (!g.leaderPersonId) continue;
    for (const p of data.people) {
      if (p.dgroupId === g.id && p.id !== g.leaderPersonId) {
        out.push({ makerId: g.leaderPersonId, discipleId: p.id, via: 'dgroup', groupId: g.id });
      }
    }
  }
  return out;
}

/** Automatic plus manual disciple links, deduped by (maker, disciple); automatic wins the label. Only links between placed people. */
export function allDisciples(data: Pick<MapData, 'groups' | 'people' | 'disciples'>): DiscipleLink[] {
  const placed = new Set(data.people.map((p) => p.id));
  const seen = new Map<string, DiscipleLink>();
  for (const l of derivedDisciples(data)) seen.set(`${l.makerId}>${l.discipleId}`, l);
  for (const d of data.disciples) {
    if (!placed.has(d.makerId) || !placed.has(d.discipleId)) continue;
    const k = `${d.makerId}>${d.discipleId}`;
    if (!seen.has(k)) seen.set(k, { makerId: d.makerId, discipleId: d.discipleId, via: 'map' });
  }
  return [...seen.values()];
}

/**
 * Heat count per person: distinct people they have a disciple link with (either direction) plus distinct people they
 * are connected with. Planned lines do not count.
 */
export function heatCounts(data: Pick<MapData, 'groups' | 'people' | 'disciples' | 'connections'>): Map<string, number> {
  const partners = new Map<string, Set<string>>();
  const add = (x: string, y: string) => {
    if (!partners.has(x)) partners.set(x, new Set());
    if (!partners.has(y)) partners.set(y, new Set());
    partners.get(x)?.add(y);
    partners.get(y)?.add(x);
  };
  for (const l of allDisciples(data)) add(l.makerId, l.discipleId);
  for (const c of data.connections) if (c.kind === 'connection') add(c.a, c.b);
  const out = new Map<string, number>();
  for (const p of data.people) out.set(p.id, partners.get(p.id)?.size ?? 0);
  return out;
}

export function heatColorFor(count: number, heat: { min: number; color: HeatColor }[]): HeatColor {
  const sorted = [...heat].sort((a, b) => a.min - b.min);
  let color: HeatColor = sorted[0]?.color ?? 'grey';
  for (const h of sorted) if (count >= h.min) color = h.color;
  return color;
}

/** Hex fill per heat colour (light, dark). Same palette as the mockups. */
export const HEAT_HEX: Record<HeatColor, { light: string; dark: string }> = {
  grey: { light: '#C4C4CA', dark: '#5A5B62' },
  'green-light': { light: '#82B5A0', dark: '#6FA690' },
  green: { light: '#3E9A68', dark: '#4FB079' },
  gold: { light: '#D4A03A', dark: '#D9A845' },
  orange: { light: '#CF6A3A', dark: '#DB7A4A' },
  red: { light: '#C94545', dark: '#E05A5A' },
};

/** Readable text color on a heat fill: dark on the light fills, white on the rest. */
export const textOn = (hex: string) => {
  const n = Number.parseInt(hex.slice(1), 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.62 ? '#18181B' : '#FFFFFF';
};

/** Placed people in overlooked tiers with no disciple link and no connection, grouped by tier. */
export function overlooked(data: MapData): { tier: TierDto; people: PersonDto[] }[] {
  const counts = new Map<string, number>();
  const bump = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);
  for (const l of allDisciples(data)) {
    bump(l.makerId);
    bump(l.discipleId);
  }
  for (const c of data.connections) {
    if (c.kind === 'connection') {
      bump(c.a);
      bump(c.b);
    }
  }
  return data.tiers
    .filter((t) => t.overlooked)
    .map((tier) => ({
      tier,
      people: data.people.filter((p) => p.tierId === tier.id && !counts.get(p.id)),
    }))
    .filter((g) => g.people.length > 0);
}

/* ---------- optimistic cache updates (the same changes the server makes) ---------- */

export type MapAction =
  | { t: 'place'; items: { personId: string; tierId: string; dgroupId: string | null; sort: number }[] }
  | { t: 'unplace'; personIds: string[] }
  | { t: 'conn'; a: string; b: string; kind: 'connection' | 'planned' }
  | { t: 'unconn'; a: string; b: string }
  | { t: 'disc'; makerId: string; discipleId: string }
  | { t: 'undisc'; makerId: string; discipleId: string };

export function applyAction(data: MapData, a: MapAction): MapData {
  switch (a.t) {
    case 'place': {
      const byId = new Map(a.items.map((i) => [i.personId, i]));
      return {
        ...data,
        people: data.people.map((p) => {
          const i = byId.get(p.id);
          return i ? { ...p, tierId: i.tierId, dgroupId: i.dgroupId, sort: i.sort } : p;
        }),
      };
    }
    case 'unplace': {
      const gone = new Set(a.personIds);
      return { ...data, people: data.people.filter((p) => !gone.has(p.id)) };
    }
    case 'conn': {
      const [x, y] = pair(a.a, a.b);
      const rest = data.connections.filter((c) => pairKey(c.a, c.b) !== pairKey(x, y));
      const prev = data.connections.find((c) => pairKey(c.a, c.b) === pairKey(x, y));
      return { ...data, connections: [...rest, { a: x, b: y, kind: a.kind, note: prev?.note ?? '' }] };
    }
    case 'unconn':
      return { ...data, connections: data.connections.filter((c) => pairKey(c.a, c.b) !== pairKey(a.a, a.b)) };
    case 'disc':
      if (data.disciples.some((d) => d.makerId === a.makerId && d.discipleId === a.discipleId)) return data;
      return { ...data, disciples: [...data.disciples, { makerId: a.makerId, discipleId: a.discipleId }] };
    case 'undisc':
      return { ...data, disciples: data.disciples.filter((d) => !(d.makerId === a.makerId && d.discipleId === a.discipleId)) };
  }
}
