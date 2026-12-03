import type { MapData, PlacementItem } from './index.ts';

type P = Pick<MapData, 'people' | 'tiers'>;

/** Everyone in one container (a D-Group box, the Unassigned box, or a plain tier), in stored order. */
export function containerMembers(data: P, tierId: string, dgroupId: string | null): string[] {
  const tier = data.tiers.find((t) => t.id === tierId);
  return data.people
    .filter((p) => p.tierId === tierId && (tier?.holdsGroups ? (p.dgroupId ?? null) === dgroupId : true))
    .sort((a, b) => a.sort - b.sort || a.id.localeCompare(b.id))
    .map((p) => p.id);
}

/**
 * Placement changes for moving a person to a container, ahead of `beforeId` (null = at the end).
 * Returns only the rows that change: the person, and everyone whose sort shifts in the target and the old container.
 */
export function planMove(
  data: P,
  personId: string,
  target: { tierId: string; dgroupId: string | null; beforeId: string | null },
): PlacementItem[] {
  const person = data.people.find((p) => p.id === personId);
  const tier = data.tiers.find((t) => t.id === target.tierId);
  if (!person || !tier) return [];
  const dgroupId = tier.holdsGroups ? target.dgroupId : null;
  const out = new Map<string, PlacementItem>();
  const current = new Map(data.people.map((p) => [p.id, p]));

  const rest = containerMembers(data, target.tierId, dgroupId).filter((id) => id !== personId);
  const at = target.beforeId ? rest.indexOf(target.beforeId) : -1;
  const order = [...rest];
  order.splice(at < 0 ? order.length : at, 0, personId);
  order.forEach((id, i) => {
    const p = current.get(id);
    if (!p) return;
    if (id === personId || p.sort !== i || p.tierId !== target.tierId || (p.dgroupId ?? null) !== dgroupId) {
      out.set(id, { personId: id, tierId: target.tierId, dgroupId, sort: i });
    }
  });

  const sameContainer = person.tierId === target.tierId && (person.dgroupId ?? null) === dgroupId;
  if (!sameContainer) {
    containerMembers(data, person.tierId, person.dgroupId ?? null)
      .filter((id) => id !== personId)
      .forEach((id, i) => {
        const p = current.get(id);
        if (p && p.sort !== i) out.set(id, { personId: id, tierId: p.tierId, dgroupId: p.dgroupId ?? null, sort: i });
      });
  }
  const unchanged = out.size === 1 && sameContainer && person.sort === out.get(personId)?.sort;
  return unchanged ? [] : [...out.values()];
}

/** The current placement of these people, for undo. */
export function snapshot(data: Pick<MapData, 'people'>, ids: string[]): PlacementItem[] {
  const want = new Set(ids);
  return data.people
    .filter((p) => want.has(p.id))
    .map((p) => ({ personId: p.id, tierId: p.tierId, dgroupId: p.dgroupId ?? null, sort: p.sort }));
}
