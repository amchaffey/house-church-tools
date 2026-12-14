import { useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { toast } from '@hct/ui';
import { useCallback, useMemo, useRef, useState } from 'react';
import { type MapAction, allDisciples, applyAction, heatCounts } from '../shared/graph.ts';
import { type ConnectionDto, type MapData, type PlacementItem, personName } from '../shared/index.ts';
import { planMove, snapshot } from '../shared/moves.ts';
import { UndoStack } from '../shared/undo.ts';
import { client, orpc } from './api.ts';
import { errorText } from './format.ts';

/** One undo stack for the map, kept at module level so it survives page switches. */
const stack = new UndoStack(100);

/** One change: what to show right away, and the server call that makes it so. Calls must be safe to repeat. */
interface Step {
  actions: MapAction[];
  call: () => Promise<unknown>;
}

export function useMapModel() {
  const qc = useQueryClient();
  const opts = orpc.map.get.queryOptions();
  const key = opts.queryKey;
  const inFlight = useRef(0);
  const query = useQuery({
    ...opts,
    refetchOnWindowFocus: 'always',
    // another leader may be editing: the map is live, so refetch every 15 s while no change of ours is in flight
    refetchInterval: () => (inFlight.current === 0 ? 15000 : false),
  });
  const data = query.data as MapData | undefined;
  const dataRef = useRef(data);
  dataRef.current = data;
  const [, bump] = useState(0);

  const exec = useCallback(
    async (step: Step): Promise<boolean> => {
      let ok = true;
      inFlight.current++;
      for (const a of step.actions) qc.setQueryData<MapData>(key, (d) => (d ? applyAction(d, a) : d));
      try {
        await step.call();
      } catch (e) {
        ok = false;
        toast(errorText(e));
      } finally {
        inFlight.current--;
        await qc.invalidateQueries({ queryKey: key });
      }
      return ok;
    },
    [qc, key],
  );

  /** Run a change and record it for undo. `forward` and `back` are inverse of each other. */
  const run = useCallback(
    async (label: string, forward: Step, back: Step): Promise<boolean> => {
      // recorded before the call so steps stay in order; dropped if the call fails
      const cmd = stack.record({ label, run: () => exec(forward), inverse: () => exec(back) });
      bump((n) => n + 1);
      if (!(await exec(forward))) {
        stack.drop(cmd);
        bump((n) => n + 1);
        return false;
      }
      return true;
    },
    [exec],
  );

  const undo = useCallback(async () => {
    const l = await stack.undo();
    if (l) toast(`Undid: ${l}`);
    bump((n) => n + 1);
  }, []);
  const redo = useCallback(async () => {
    const l = await stack.redo();
    if (l) toast(`Redid: ${l}`);
    bump((n) => n + 1);
  }, []);

  const counts = useMemo(() => (data ? heatCounts(data) : new Map<string, number>()), [data]);
  const names = useMemo(() => new Map((data?.people ?? []).map((p) => [p.id, personName(p)])), [data]);
  const nameOf = useCallback((id: string) => names.get(id) ?? 'Someone', [names]);

  /* ---------- the changes ---------- */

  const place = (items: PlacementItem[]): Step => ({
    actions: [{ t: 'place', items }],
    call: () => client.placement.apply({ set: items, remove: [] }),
  });

  const movePerson = async (
    personId: string,
    target: { tierId: string; dgroupId: string | null; beforeId: string | null },
    label?: string,
  ) => {
    const d = dataRef.current;
    if (!d) return;
    const items = planMove(d, personId, target);
    if (!items.length) return;
    const before = snapshot(
      d,
      items.map((i) => i.personId),
    );
    const tier = d.tiers.find((t) => t.id === target.tierId);
    const group = d.groups.find((g) => g.id === target.dgroupId);
    await run(label ?? `move ${nameOf(personId)} to ${group ? group.name : (tier?.name ?? 'tier')}`, place(items), place(before));
  };

  const addToMap = async (personId: string, tierId: string, dgroupId: string | null, who = 'someone') => {
    const d = dataRef.current;
    if (!d) return false;
    const end = d.people.filter((p) => p.tierId === tierId && (p.dgroupId ?? null) === dgroupId).length;
    const item: PlacementItem = { personId, tierId, dgroupId, sort: end };
    return run(
      `add ${who} to the map`,
      { actions: [], call: () => client.placement.apply({ set: [item], remove: [] }) },
      { actions: [{ t: 'unplace', personIds: [personId] }], call: () => client.placement.apply({ set: [], remove: [personId] }) },
    );
  };

  const removeFromMap = async (personId: string) => {
    const d = dataRef.current;
    if (!d) return;
    const before = snapshot(d, [personId]);
    await run(
      `remove ${nameOf(personId)} from the map`,
      { actions: [{ t: 'unplace', personIds: [personId] }], call: () => client.placement.apply({ set: [], remove: [personId] }) },
      { actions: [], call: () => client.placement.apply({ set: before, remove: [] }) },
    );
  };

  const setConnection = async (a: string, b: string, kind: ConnectionDto['kind']) => {
    const d = dataRef.current;
    if (!d) return;
    const existing = d.connections.find((c) => (c.a === a && c.b === b) || (c.a === b && c.b === a));
    const set = (k: ConnectionDto['kind']): Step => ({
      actions: [{ t: 'conn', a, b, kind: k }],
      call: () => client.connection.set({ a, b, kind: k }),
    });
    const del: Step = { actions: [{ t: 'unconn', a, b }], call: () => client.connection.remove({ a, b }) };
    const names2 = `${nameOf(a)} and ${nameOf(b)}`;
    if (existing && existing.kind === kind) return run(`remove ${kind} of ${names2}`, del, set(kind));
    if (existing) return run(`${kind === 'connection' ? 'mark happened:' : 'plan again:'} ${names2}`, set(kind), set(existing.kind));
    return run(`${kind === 'planned' ? 'plan' : 'connect'} ${names2}`, set(kind), del);
  };

  const removeConnection = async (a: string, b: string) => {
    const d = dataRef.current;
    const existing = d?.connections.find((c) => (c.a === a && c.b === b) || (c.a === b && c.b === a));
    if (!d || !existing) return;
    await run(
      `remove line between ${nameOf(a)} and ${nameOf(b)}`,
      { actions: [{ t: 'unconn', a, b }], call: () => client.connection.remove({ a, b }) },
      {
        actions: [{ t: 'conn', a, b, kind: existing.kind }],
        call: () => client.connection.set({ a, b, kind: existing.kind }),
      },
    );
  };

  const addDisciple = async (makerId: string, discipleId: string) => {
    await run(
      `${nameOf(makerId)} disciples ${nameOf(discipleId)}`,
      { actions: [{ t: 'disc', makerId, discipleId }], call: () => client.disciple.add({ makerId, discipleId }) },
      { actions: [{ t: 'undisc', makerId, discipleId }], call: () => client.disciple.remove({ makerId, discipleId }) },
    );
  };
  const removeDisciple = async (makerId: string, discipleId: string) => {
    await run(
      `remove disciple link ${nameOf(makerId)} to ${nameOf(discipleId)}`,
      { actions: [{ t: 'undisc', makerId, discipleId }], call: () => client.disciple.remove({ makerId, discipleId }) },
      { actions: [{ t: 'disc', makerId, discipleId }], call: () => client.disciple.add({ makerId, discipleId }) },
    );
  };

  return {
    query,
    data,
    counts,
    nameOf,
    links: useMemo(() => (data ? allDisciples(data) : []), [data]),
    undo,
    redo,
    undoLabel: stack.undoLabel,
    redoLabel: stack.redoLabel,
    refresh: () => qc.invalidateQueries({ queryKey: key }),
    movePerson,
    addToMap,
    removeFromMap,
    setConnection,
    removeConnection,
    addDisciple,
    removeDisciple,
  };
}
export type MapModel = ReturnType<typeof useMapModel>;
