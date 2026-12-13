/**
 * The banded map layout. Pure: positions are computed, never stored. The same function draws the screen (React Flow)
 * and the PDF (SVG), so what you see is what you print.
 */

import { allDisciples } from './graph.ts';
import { type MapData, SIDES, type Side, personName, sideLabel } from './index.ts';

export const NODE_W = 88;
export const NODE_H = 66;
/** The little-person figure: Font Awesome person / person-dress, 320x512 units drawn this tall. */
export const FIG_H = 34;
export const FIG_W = (FIG_H * 320) / 512;
/** Top of the figure inside a person cell; the line anchor is the figure's center. */
export const FIG_TOP = 2;
export const FIG_CENTER_Y = FIG_TOP + FIG_H / 2;
const CELL_W = NODE_W + 2;
const CELL_H = NODE_H + 6;
const PAD = 12;
const BAND_HEADER = 30;
const BOX_HEADER = 26;
const BOX_PAD = 8;
const GAP = 12;
const BOX_MAX_COLS = 3;
const MIN_BAND_H = 100;
const MIN_BOX_H = 96;

export interface LayoutPerson {
  id: string;
  tierId: string;
  dgroupId: string | null;
  sort: number;
  /** Guys or Ladies; null when gender is not set (never drawn) */
  side: string | null;
  name?: string;
}
export interface LayoutTier {
  id: string;
  name: string;
  sort: number;
  holdsGroups: boolean;
}
export interface LayoutGroup {
  id: string;
  name: string;
  side: string;
  sort: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface BandRect extends Rect {
  tierId: string;
  name: string;
  holdsGroups: boolean;
}
/** Where people can be dropped: a D-Group box (or the Unassigned box) of a group tier, or a plain tier band. */
export interface Container extends Rect {
  key: string;
  tierId: string;
  dgroupId: string | null;
  kind: 'band' | 'box' | 'unassigned';
  name: string;
  /** the people inside, in order */
  ids: string[];
  cols: number;
}
export interface NodePos {
  x: number;
  y: number;
  tierId: string;
  dgroupId: string | null;
  index: number;
  /** from the other map: drawn in the guest band, not draggable, not a drop target */
  guest?: boolean;
}
/** The band at the bottom with people from the other map who are connected to someone on this one. */
export interface GuestBand extends Rect {
  name: string;
  ids: string[];
  cols: number;
}
export interface MapLayout {
  width: number;
  height: number;
  bands: BandRect[];
  containers: Container[];
  nodes: Record<string, NodePos>;
  /** null when no one from the other map is connected to this one */
  guestBand: GuestBand | null;
}
export interface LayoutOptions {
  /** people from the other map to show in the guest band (already limited to those with a line to this map) */
  guests?: LayoutPerson[];
  /** title of the guest band */
  guestTitle?: string;
  /** show the Unassigned box in group tiers even when empty (on screen it is a drop target) */
  showEmptyUnassigned?: boolean;
}

export const containerKey = (tierId: string, dgroupId: string | null) => `${tierId}|${dgroupId ?? ''}`;

const bySort = <T extends { sort: number; id: string }>(a: T, b: T) => a.sort - b.sort || a.id.localeCompare(b.id);

/** Top-left of cell `i` inside a container. */
function cellPos(c: { x: number; y: number; cols: number; kind: Container['kind'] }, i: number) {
  const header = c.kind === 'band' ? BAND_HEADER : BOX_HEADER;
  const inner = c.kind === 'band' ? PAD : BOX_PAD;
  return { x: c.x + inner + (i % c.cols) * CELL_W, y: c.y + header + Math.floor(i / c.cols) * CELL_H };
}

interface GroupSpec {
  dgroupId: string | null;
  name: string;
  kind: 'box' | 'unassigned';
  members: LayoutPerson[];
}

/** Columns of people inside a D-Group box: 1 for a lone member, 2, or 3 once there are more than four. */
const boxCols = (n: number) => (n <= 1 ? 1 : n > 4 ? BOX_MAX_COLS : 2);
const BOX_MIN_W = 150;
const boxWidth = (n: number) => Math.max(BOX_MIN_W, boxCols(n) * CELL_W + 2 * BOX_PAD);

/** The boxes of a group tier, in order: every D-Group of the side, then Unassigned (only when it has people or is asked for). */
function groupSpecs(visGroups: LayoutGroup[], inTier: LayoutPerson[], showEmptyUnassigned: boolean): GroupSpec[] {
  const specs: GroupSpec[] = visGroups.map((g) => ({
    dgroupId: g.id,
    name: g.name,
    kind: 'box',
    members: inTier.filter((p) => p.dgroupId === g.id),
  }));
  const known = new Set(visGroups.map((g) => g.id));
  const loose = inTier.filter((p) => !p.dgroupId || !known.has(p.dgroupId));
  if (loose.length > 0 || showEmptyUnassigned) specs.push({ dgroupId: null, name: 'Unassigned', kind: 'unassigned', members: loose });
  return specs;
}

/** All boxes in a group tier's row share the height of the tallest. */
function groupRowHeight(specs: GroupSpec[]): number {
  let h = MIN_BOX_H;
  for (const s of specs) h = Math.max(h, BOX_HEADER + Math.ceil(s.members.length / boxCols(s.members.length)) * CELL_H + BOX_PAD);
  return h;
}

/**
 * @param side the side to draw: people and D-Groups of that side only
 * @param width map width in layout units; a tier of D-Groups is one row that never wraps, so the map grows wider than
 * this when the row does not fit
 */
export function layoutMap(
  people: LayoutPerson[],
  tiers: LayoutTier[],
  groups: LayoutGroup[],
  side: string,
  width: number,
  opts: LayoutOptions = {},
): MapLayout {
  const visible = people.filter((p) => p.side === side);
  const visGroups = groups.filter((g) => g.side === side).sort(bySort);
  // a group tier is a single row of boxes: the map is at least as wide as the widest such row
  const baseW = Math.max(width, CELL_W + 2 * PAD);
  let w = baseW;
  for (const tier of tiers.filter((t) => t.holdsGroups)) {
    const specs = groupSpecs(
      visGroups,
      visible.filter((p) => p.tierId === tier.id),
      !!opts.showEmptyUnassigned,
    );
    const row = specs.reduce((sum, s) => sum + boxWidth(s.members.length) + GAP, 2 * PAD - GAP);
    w = Math.max(w, row);
  }
  const bands: BandRect[] = [];
  const containers: Container[] = [];
  const nodes: MapLayout['nodes'] = {};
  let y = 0;
  const tierRank = new Map([...tiers].sort(bySort).map((t, i) => [t.id, i]));

  for (const tier of [...tiers].sort(bySort)) {
    const inTier = visible.filter((p) => p.tierId === tier.id).sort(bySort);
    const bandTop = y;
    let bandH: number;

    if (!tier.holdsGroups) {
      // columns follow the requested width, not the width a long D-Group row grew the map to
      const cols = Math.max(1, Math.floor((baseW - 2 * PAD) / CELL_W));
      const rows = Math.max(1, Math.ceil(inTier.length / cols));
      bandH = Math.max(MIN_BAND_H, BAND_HEADER + rows * CELL_H + PAD);
      const c: Container = {
        key: containerKey(tier.id, null),
        tierId: tier.id,
        dgroupId: null,
        kind: 'band',
        name: tier.name,
        x: 0,
        y: bandTop,
        w,
        h: bandH,
        ids: inTier.map((p) => p.id),
        cols,
      };
      containers.push(c);
      inTier.forEach((p, i) => {
        const pos = cellPos(c, i);
        nodes[p.id] = { ...pos, tierId: tier.id, dgroupId: null, index: i };
      });
    } else {
      const specs = groupSpecs(visGroups, inTier, !!opts.showEmptyUnassigned);
      const boxH = groupRowHeight(specs);
      let cx = PAD;
      for (const s of specs) {
        const cols = boxCols(s.members.length);
        const bw = boxWidth(s.members.length);
        const c: Container = {
          key: containerKey(tier.id, s.dgroupId),
          tierId: tier.id,
          dgroupId: s.dgroupId,
          kind: s.kind,
          name: s.name,
          x: cx,
          y: bandTop + BAND_HEADER,
          w: bw,
          h: boxH,
          ids: s.members.map((p) => p.id),
          cols,
        };
        containers.push(c);
        s.members.forEach((p, i) => {
          nodes[p.id] = { ...cellPos(c, i), tierId: tier.id, dgroupId: s.dgroupId, index: i };
        });
        cx += bw + GAP;
      }
      bandH = Math.max(MIN_BAND_H, BAND_HEADER + boxH + PAD);
    }
    bands.push({ tierId: tier.id, name: tier.name, holdsGroups: tier.holdsGroups, x: 0, y: bandTop, w, h: bandH });
    y += bandH + 8;
  }
  let guestBand: GuestBand | null = null;
  const guests = [...(opts.guests ?? [])];
  if (guests.length > 0) {
    // tier order, then sort, then name
    guests.sort(
      (a, b) =>
        (tierRank.get(a.tierId) ?? 0) - (tierRank.get(b.tierId) ?? 0) ||
        a.sort - b.sort ||
        (a.name ?? '').localeCompare(b.name ?? '') ||
        a.id.localeCompare(b.id),
    );
    const cols = Math.max(1, Math.floor((baseW - 2 * PAD) / CELL_W));
    const rows = Math.ceil(guests.length / cols);
    const h = Math.max(MIN_BAND_H, BAND_HEADER + rows * CELL_H + PAD);
    guestBand = { name: opts.guestTitle ?? 'Connected from the other map', x: 0, y, w, h, ids: guests.map((g) => g.id), cols };
    guests.forEach((g, i) => {
      const pos = cellPos({ x: 0, y, cols, kind: 'band' }, i);
      nodes[g.id] = { ...pos, tierId: g.tierId, dgroupId: null, index: i, guest: true };
    });
    y += h + 8;
  }
  return { width: w, height: Math.max(0, y - 8), bands, containers, nodes, guestBand };
}

/** The drop target under a point: a box first, then the band (in a group tier, the box nearest sideways). */
export function hitTest(layout: MapLayout, px: number, py: number): Container | null {
  const inside = (r: Rect) => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
  const box = layout.containers.find((c) => c.kind !== 'band' && inside(c));
  if (box) return box;
  const band = layout.bands.find(inside);
  if (!band) return null;
  const own = layout.containers.filter((c) => c.tierId === band.tierId);
  if (own.length === 1 || own[0]?.kind === 'band') return own[0] ?? null;
  const gap = (c: Container) => Math.max(c.x - px, px - (c.x + c.w), 0);
  return own.reduce<Container | null>((best, c) => (best === null || gap(c) < gap(best) ? c : best), null);
}

/**
 * Where in `container` a drop at (px, py) should insert: the nearest cell, counting the free slot after the last person.
 * `excludeId` removes the dragged person from the order first. Returns an index into the order without that person.
 */
export function insertIndex(container: Container, px: number, py: number, excludeId?: string): number {
  const ids = container.ids.filter((id) => id !== excludeId);
  let best = ids.length;
  let bestD = Number.POSITIVE_INFINITY;
  for (let i = 0; i <= ids.length; i++) {
    const p = cellPos(container, i);
    const d = (p.x + NODE_W / 2 - px) ** 2 + (p.y + FIG_CENTER_Y - py) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** New ids order for a container after inserting `id` at `index` (index counts the list without `id`). */
export function insertAt(ids: string[], id: string, index: number): string[] {
  const rest = ids.filter((x) => x !== id);
  rest.splice(Math.max(0, Math.min(index, rest.length)), 0, id);
  return rest;
}

/** Neighbour in a container for arrow-key reordering (-1 / +1 along the row, ±cols between rows). */
export function neighbourIndex(c: Container, index: number, dir: 'left' | 'right' | 'up' | 'down'): number {
  const n = c.ids.length;
  const next = dir === 'left' ? index - 1 : dir === 'right' ? index + 1 : dir === 'up' ? index - c.cols : index + c.cols;
  return Math.max(0, Math.min(n - 1, next));
}

/** Whether a line between two people is drawn: both are on the map, and they are not both guests. */
export function drawable(layout: MapLayout, a: string, b: string): boolean {
  const p = layout.nodes[a];
  const q = layout.nodes[b];
  return !!p && !!q && !(p.guest && q.guest);
}

/**
 * The layout of one side of a map, from the map data. People from the other side who have any line (connection, planned
 * or disciple link) to someone on this side appear as guests in a band at the bottom, unless `guests: false`.
 */
export function layoutSide(
  data: Pick<MapData, 'people' | 'tiers' | 'groups' | 'connections' | 'disciples'>,
  side: Side,
  width: number,
  opts: Omit<LayoutOptions, 'guests' | 'guestTitle'> & { guests?: boolean } = {},
): MapLayout {
  const { guests: withGuests = true, ...rest } = opts;
  const all: LayoutPerson[] = data.people.map((p) => ({
    id: p.id,
    tierId: p.tierId,
    dgroupId: p.dgroupId,
    sort: p.sort,
    side: p.side,
    name: personName(p),
  }));
  const guestIds = new Set<string>();
  if (withGuests) {
    const sideOf = new Map(all.map((p) => [p.id, p.side]));
    const consider = (a: string, b: string) => {
      const sa = sideOf.get(a);
      const sb = sideOf.get(b);
      if (!sa || !sb || sa === sb) return;
      if (sa === side) guestIds.add(b);
      else if (sb === side) guestIds.add(a);
    };
    for (const c of data.connections) consider(c.a, c.b);
    for (const l of allDisciples(data)) consider(l.makerId, l.discipleId);
  }
  const other = SIDES.find((s) => s.value !== side)?.value ?? side;
  return layoutMap(
    all,
    data.tiers,
    data.groups.map((g) => ({ id: g.id, name: g.name, side: g.side, sort: g.sort })),
    side,
    width,
    {
      ...rest,
      guests: all.filter((p) => guestIds.has(p.id)),
      guestTitle: `${sideLabel(other)} connected to ${sideLabel(side)}`,
    },
  );
}
