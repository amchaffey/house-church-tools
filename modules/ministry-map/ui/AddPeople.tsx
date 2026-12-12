import { useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { Badge, Button, Input, Label, Select, toast, useFuzzySearch } from '@hct/ui';
import { Plus, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type MapData, SIDES, type Side, personName, sideOf } from '../shared/index.ts';
import { client, orpc } from './api.ts';
import { errorText } from './format.ts';
import type { MapModel } from './model.tsx';
import { Segmented } from './Segmented.tsx';

export const statusLabel = (s: string) => (s === 'not_attending' ? 'Not attending' : s.charAt(0).toUpperCase() + s.slice(1));

interface Place {
  tierId: string;
  dgroupId: string;
}

/** New people start in Intercede (the last tier), as before. */
const defaultPlace = (data: MapData): Place => ({
  tierId: data.tiers.find((t) => t.name === 'Intercede')?.id ?? data.tiers.at(-1)?.id ?? '',
  dgroupId: '',
});

/** Tier, and D-Group when the tier holds groups (only the groups of the person's side). */
function TierFields({ data, side, value, onChange }: { data: MapData; side: Side | null; value: Place; onChange: (v: Place) => void }) {
  const tier = data.tiers.find((t) => t.id === value.tierId);
  const groups = tier?.holdsGroups && side ? data.groups.filter((g) => g.side === side) : [];
  return (
    <div className="grid grid-cols-2 gap-2">
      <div>
        <Label className="mb-1 block">Tier</Label>
        <Select
          aria-label="Tier"
          value={value.tierId}
          onValueChange={(v) => onChange({ tierId: v, dgroupId: '' })}
          options={data.tiers.map((t) => ({ value: t.id, label: t.name }))}
        />
      </div>
      {tier?.holdsGroups ? (
        <div>
          <Label className="mb-1 block">D-Group</Label>
          <Select
            aria-label="D-Group"
            value={groups.some((g) => g.id === value.dgroupId) ? value.dgroupId : 'none'}
            onValueChange={(v) => onChange({ ...value, dgroupId: v === 'none' ? '' : v })}
            options={[{ value: 'none', label: 'Unassigned' }, ...groups.map((g) => ({ value: g.id, label: g.name }))]}
          />
        </div>
      ) : null}
    </div>
  );
}

/** Someone in the Directory who is not on the map yet: pick a tier, then add. */
function PlaceExisting({
  data,
  person,
  onAdd,
  onCancel,
}: {
  data: MapData;
  person: { id: string; name: string; gender: string | null };
  onAdd: (tierId: string, dgroupId: string | null) => Promise<void>;
  onCancel: () => void;
}) {
  const [place, setPlace] = useState(() => defaultPlace(data));
  const [busy, setBusy] = useState(false);
  const side = sideOf(person.gender);
  const tier = data.tiers.find((t) => t.id === place.tierId);
  const add = async () => {
    setBusy(true);
    try {
      await onAdd(place.tierId, tier?.holdsGroups && place.dgroupId ? place.dgroupId : null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-1 mb-2 flex flex-col gap-2 rounded-md bg-muted p-3">
      <TierFields data={data} side={side} value={place} onChange={setPlace} />
      {!side ? <p className="text-[13px] text-muted-foreground">No gender is set yet. You can set it after adding.</p> : null}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" onClick={add} disabled={busy || !place.tierId}>
          Add to map
        </Button>
      </div>
    </div>
  );
}

/** A brand new person: saved in People as Not attending and placed on the map. */
function NewPersonForm({
  data,
  typed,
  onDone,
  onCancel,
}: {
  data: MapData;
  typed: string;
  onDone: (id: string) => void;
  onCancel: () => void;
}) {
  const words = typed.trim().split(/\s+/);
  const [first, setFirst] = useState(words.length > 1 ? words.slice(0, -1).join(' ') : (words[0] ?? ''));
  const [last, setLast] = useState(words.length > 1 ? (words.at(-1) ?? '') : '');
  const [side, setSide] = useState<Side | ''>('');
  const [place, setPlace] = useState(() => defaultPlace(data));
  const [busy, setBusy] = useState(false);
  const tier = data.tiers.find((t) => t.id === place.tierId);
  const create = async () => {
    if (!side) return;
    setBusy(true);
    try {
      const r = await client.people.create({
        firstName: first,
        lastName: last,
        gender: side,
        tierId: place.tierId,
        dgroupId: tier?.holdsGroups && place.dgroupId ? place.dgroupId : null,
      });
      toast(`Added ${`${first} ${last}`.trim()}`);
      onDone(r.id);
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="mt-1 mb-2 flex flex-col gap-3 rounded-md bg-muted p-3"
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <p className="text-[13px] text-muted-foreground">Saved in People as Not attending. Add contact details there later.</p>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor="mm-new-first" className="mb-1 block">
            First name
          </Label>
          <Input id="mm-new-first" value={first} onChange={(e) => setFirst(e.target.value)} required />
        </div>
        <div>
          <Label htmlFor="mm-new-last" className="mb-1 block">
            Last name
          </Label>
          <Input id="mm-new-last" value={last} onChange={(e) => setLast(e.target.value)} />
        </div>
      </div>
      <div>
        <Label className="mb-1 block">Guy or lady</Label>
        <Segmented
          label="Guy or lady"
          value={side}
          onChange={(v) => {
            setSide(v);
            setPlace({ ...place, dgroupId: '' });
          }}
          items={SIDES.map((s) => ({ id: s.value, label: s.value === 'male' ? 'Guy' : 'Lady' }))}
        />
      </div>
      <TierFields data={data} side={side || null} value={place} onChange={setPlace} />
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={busy || !first.trim() || !side}>
          Add to the map
        </Button>
      </div>
    </form>
  );
}

/**
 * One search box for the Directory. People on the map can be selected; people who are not can be added with a tier;
 * the last row adds someone who is not in People at all. Used by the Connections panel and by the On the map page.
 */
export function PersonFinder({
  data,
  model,
  onSelect,
  onAdded,
  autoFocus,
}: {
  data: MapData;
  model: MapModel;
  /** called with a person on the map (picked, or just added). Leave out where picking has no meaning. */
  onSelect?: (id: string) => void;
  /** called after someone is added to the map */
  onAdded?: () => void;
  autoFocus?: boolean;
}) {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [open, setOpen] = useState<{ kind: 'place'; id: string } | { kind: 'new' } | null>(null);
  const findOnMap = useFuzzySearch(data.people, { fields: { name: personName } });
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 200);
    return () => clearTimeout(t);
  }, [q]);
  const found = useQuery({ ...orpc.people.search.queryOptions({ input: { q: debounced } }), enabled: debounced.length > 0 });
  const term = q.trim();
  const onMap = term ? findOnMap(term).slice(0, 6) : [];
  const others = term && debounced === term ? (found.data ?? []).filter((p) => !p.onMap).slice(0, 6) : [];
  const tierName = (id: string) => data.tiers.find((t) => t.id === id)?.name ?? '';

  const finish = (id: string) => {
    setQ('');
    setDebounced('');
    setOpen(null);
    onAdded?.();
    onSelect?.(id);
  };

  return (
    <div>
      <Input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(null);
        }}
        placeholder="Find or add a person"
        aria-label="Find or add a person"
        autoFocus={autoFocus}
      />
      {term ? (
        <ul className="mt-2 flex flex-col">
          {onMap.map((p) => (
            <li key={p.id} className="border-b last:border-0">
              {onSelect ? (
                <button
                  type="button"
                  className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-2 text-left hover:bg-muted"
                  onClick={() => finish(p.id)}
                >
                  <span className="min-w-0 truncate text-[15px]">{personName(p)}</span>
                  <Badge variant="outline">{tierName(p.tierId)}</Badge>
                </button>
              ) : (
                <div className="flex min-h-11 items-center justify-between gap-2 px-2">
                  <span className="min-w-0 truncate text-[15px]">{personName(p)}</span>
                  <Badge variant="outline">On the map</Badge>
                </div>
              )}
            </li>
          ))}
          {others.map((p) => (
            <li key={p.id} className="border-b last:border-0">
              <div className="flex min-h-11 items-center justify-between gap-2 px-2">
                <span className="min-w-0 truncate text-[15px]">
                  {p.name} <span className="text-[13px] text-muted-foreground">{statusLabel(p.status)}</span>
                </span>
                <Button size="sm" variant="outline" onClick={() => setOpen({ kind: 'place', id: p.id })}>
                  <Plus /> Add to map
                </Button>
              </div>
              {open?.kind === 'place' && open.id === p.id ? (
                <PlaceExisting
                  data={data}
                  person={p}
                  onCancel={() => setOpen(null)}
                  onAdd={async (tierId, dgroupId) => {
                    await model.addToMap(p.id, tierId, dgroupId, p.name);
                    finish(p.id);
                  }}
                />
              ) : null}
            </li>
          ))}
          <li>
            <button
              type="button"
              className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-[15px] text-[var(--hue-teal)] hover:bg-muted"
              onClick={() => setOpen({ kind: 'new' })}
            >
              <UserPlus className="size-4 shrink-0" /> <span className="min-w-0 truncate">Add “{term}” as a new person</span>
            </button>
            {open?.kind === 'new' ? (
              <NewPersonForm
                data={data}
                typed={term}
                onCancel={() => setOpen(null)}
                onDone={async (id) => {
                  await qc.invalidateQueries({ queryKey: orpc.map.get.key() });
                  finish(id);
                }}
              />
            ) : null}
          </li>
        </ul>
      ) : null}
    </div>
  );
}
