import { personRef } from '@hct/contracts';
import { Slot, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { Badge, Button, Input, Select, Textarea, toast, useFuzzySearch } from '@hct/ui';
import { ArrowUp, Check, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { overlooked } from '../shared/graph.ts';
import { type MapData, type PersonDto, personName, sideLabel } from '../shared/index.ts';
import { PersonFinder } from './AddPeople.tsx';
import { client, orpc } from './api.ts';
import { errorText, fmtDate } from './format.ts';
import { type LineKind, LineSwatch } from './LineSwatch.tsx';
import type { MapModel } from './model.tsx';

/** Where a person may move: tiers, and the D-Groups of their side. */
export function moveTargets(data: MapData, p: PersonDto) {
  const out: { value: string; label: string }[] = [];
  for (const t of data.tiers) {
    if (!t.holdsGroups) {
      out.push({ value: `${t.id}|`, label: t.name });
      continue;
    }
    for (const g of data.groups.filter((x) => x.side === p.side)) out.push({ value: `${t.id}|${g.id}`, label: `${t.name}: ${g.name}` });
    out.push({ value: `${t.id}|`, label: `${t.name}: Unassigned` });
  }
  return out;
}

function Section(props: { title: string; children: React.ReactNode; action?: React.ReactNode; swatch?: LineKind }) {
  return (
    <section className="border-t py-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-[13px] font-semibold tracking-wide text-muted-foreground uppercase">
          {props.swatch ? <LineSwatch kind={props.swatch} /> : null}
          {props.title}
        </h3>
        {props.action}
      </div>
      {props.children}
    </section>
  );
}

function Notes({ personId }: { personId: string }) {
  const qc = useQueryClient();
  const q = useQuery(orpc.notes.recent.queryOptions({ input: { personId } }));
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!body.trim()) return;
    setBusy(true);
    try {
      await client.notes.add({ personId, body });
      setBody('');
      setOpen(false);
      await qc.invalidateQueries({ queryKey: orpc.notes.recent.key() });
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section
      title="Notes"
      action={
        <Button size="sm" variant="ghost" onClick={() => setOpen((o) => !o)}>
          + Note
        </Button>
      }
    >
      {open ? (
        <div className="mb-3 flex flex-col gap-2">
          <Textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={3}
            placeholder="Add a note for leaders"
            aria-label="Note"
            autoFocus
          />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" onClick={save} disabled={busy || !body.trim()}>
              Save note
            </Button>
          </div>
        </div>
      ) : null}
      {q.data?.length ? (
        <ul className="flex flex-col gap-2">
          {q.data.map((n) => (
            <li key={n.id} className="rounded-md bg-muted px-3 py-2 text-[14px]">
              <div className="text-[12px] text-muted-foreground">{fmtDate(n.createdAt)}</div>
              <div className="whitespace-pre-wrap">{n.body}</div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[14px] text-muted-foreground">No notes yet.</p>
      )}
    </Section>
  );
}

type AddKind = 'connection' | 'planned' | 'maker' | 'disciple';

/** Pick someone on the map (either side) and how they are linked to the selected person. */
function AddConnection({ model, data, person }: { model: MapModel; data: MapData; person: PersonDto }) {
  const [q, setQ] = useState('');
  const [other, setOther] = useState<PersonDto | null>(null);
  const [kind, setKind] = useState<AddKind>('connection');
  const others = data.people.filter((p) => p.id !== person.id);
  const find = useFuzzySearch(others, { fields: { name: personName } });
  const results = q.trim() ? find(q).slice(0, 5) : [];
  const first = person.firstName;

  const add = async () => {
    if (!other) return;
    const [a, b] = [person.id, other.id];
    if (kind === 'maker' || kind === 'disciple') {
      const [makerId, discipleId] = kind === 'maker' ? [a, b] : [b, a];
      if (model.links.some((l) => l.makerId === makerId && l.discipleId === discipleId)) {
        toast('That disciple link is already on the map.');
        return;
      }
      await model.addDisciple(makerId, discipleId);
    } else {
      const have = data.connections.find((c) => (c.a === a && c.b === b) || (c.a === b && c.b === a));
      if (have?.kind === kind) {
        toast(kind === 'planned' ? 'That connection is already planned.' : 'They are already connected.');
        return;
      }
      await model.setConnection(a, b, kind);
    }
    setOther(null);
    setQ('');
  };

  return (
    <Section title="Add connection">
      <div className="flex flex-col gap-2">
        {other ? (
          <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-[15px]">
            <span className="min-w-0 truncate">{personName(other)}</span>
            <Button size="icon" variant="ghost" aria-label="Choose someone else" onClick={() => setOther(null)}>
              <X />
            </Button>
          </div>
        ) : (
          <div>
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Find a person on the map"
              aria-label="Find a person on the map"
            />
            {results.length ? (
              <ul className="mt-1 flex flex-col">
                {results.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-[15px] hover:bg-muted"
                      onClick={() => setOther(p)}
                    >
                      <span className="min-w-0 truncate">{personName(p)}</span>
                      {p.side && p.side !== person.side ? (
                        <span className="text-[12px] text-muted-foreground">{sideLabel(p.side)}</span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            ) : q.trim() ? (
              <p className="mt-1 text-[14px] text-muted-foreground">No one on the map matches. Use Find or add a person at the top.</p>
            ) : null}
          </div>
        )}
        <Select
          aria-label="Type of connection"
          value={kind}
          onValueChange={(v) => setKind(v as AddKind)}
          options={[
            { value: 'connection', label: 'Connection' },
            { value: 'planned', label: 'Planned' },
            { value: 'maker', label: `${first} disciples them` },
            { value: 'disciple', label: `They disciple ${first}` },
          ]}
        />
        <Button className="self-start" size="sm" onClick={add} disabled={!other}>
          <Plus /> Add connection
        </Button>
      </div>
    </Section>
  );
}

function PersonDetail({
  model,
  data,
  person,
  onSelect,
}: {
  model: MapModel;
  data: MapData;
  person: PersonDto;
  onSelect: (id: string) => void;
}) {
  const tier = data.tiers.find((t) => t.id === person.tierId);
  const group = data.groups.find((g) => g.id === person.dgroupId);
  const count = model.counts.get(person.id) ?? 0;
  const makers = model.links.filter((l) => l.discipleId === person.id);
  const disciples = model.links.filter((l) => l.makerId === person.id);
  const conns = data.connections.filter((c) => c.kind === 'connection' && (c.a === person.id || c.b === person.id));
  const planned = data.connections.filter((c) => c.kind === 'planned' && (c.a === person.id || c.b === person.id));
  const targets = moveTargets(data, person);
  const groupName = (id?: string) => data.groups.find((g) => g.id === id)?.name ?? 'D-Group';
  const only = data.settings.personActions.map((a) => a.split('.')[0] ?? a).filter(Boolean);
  const sideOfId = (id: string) => data.people.find((p) => p.id === id)?.side ?? null;

  const name = (id: string) => (
    <>
      <button type="button" className="text-left font-medium hover:underline" onClick={() => onSelect(id)}>
        {model.nameOf(id)}
      </button>
      {sideOfId(id) && sideOfId(id) !== person.side ? (
        <span className="ml-1 text-[12px] text-muted-foreground">{sideLabel(sideOfId(id) ?? '')}</span>
      ) : null}
    </>
  );
  const none = <p className="text-[14px] text-muted-foreground">None.</p>;
  const discipleRows = (links: typeof makers, who: 'maker' | 'disciple') =>
    links.length ? (
      <ul className="flex flex-col gap-1.5 text-[14px]">
        {links.map((l) => {
          const otherId = who === 'maker' ? l.makerId : l.discipleId;
          return (
            <li key={otherId} className="flex items-center justify-between gap-2">
              <span className="min-w-0">
                {name(otherId)}{' '}
                {l.via === 'dgroup' ? <span className="text-[12px] text-muted-foreground">via {groupName(l.groupId)}</span> : null}
              </span>
              {l.via === 'map' ? (
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`Remove the disciple link with ${model.nameOf(otherId)}`}
                  onClick={() => model.removeDisciple(l.makerId, l.discipleId)}
                >
                  <X />
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    ) : (
      none
    );
  const lineRows = (list: typeof conns) =>
    list.length ? (
      <ul className="flex flex-col gap-1.5 text-[14px]">
        {list.map((c) => {
          const otherId = c.a === person.id ? c.b : c.a;
          return (
            <li key={`${c.a}-${c.b}`} className="flex items-center justify-between gap-1">
              <span className="min-w-0 truncate">{name(otherId)}</span>
              <span className="flex shrink-0 items-center">
                {c.kind === 'planned' ? (
                  <Button size="sm" variant="outline" onClick={() => model.setConnection(c.a, c.b, 'connection')}>
                    <Check /> Happened
                  </Button>
                ) : null}
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`Remove the line to ${model.nameOf(otherId)}`}
                  onClick={() => model.removeConnection(c.a, c.b)}
                >
                  <X />
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
    ) : (
      none
    );

  return (
    <div>
      <div className="min-w-0">
        <h2 className="truncate text-[18px] font-semibold">{personName(person)}</h2>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[13px]">
          <Badge hue="teal">{tier?.name}</Badge>
          {group ? <Badge variant="outline">{group.name}</Badge> : null}
          <Badge variant="outline">{statusText(person.status)}</Badge>
        </div>
      </div>
      <p className="tabular mt-3 text-[13px] text-muted-foreground">
        Heat: <strong className="text-foreground">{count}</strong> {count === 1 ? 'link' : 'links'}
      </p>
      <div className="mt-3">
        <label className="mb-1 block text-[13px] text-muted-foreground">Move to</label>
        <Select
          aria-label="Move to"
          value={`${person.tierId}|${person.dgroupId ?? ''}`}
          options={targets}
          onValueChange={(v) => {
            const [tierId, dg] = v.split('|');
            if (tierId) void model.movePerson(person.id, { tierId, dgroupId: dg || null, beforeId: null });
          }}
        />
      </div>

      <div className="mt-3">
        <Section title="Disciples them" swatch="disciple">
          {discipleRows(makers, 'maker')}
        </Section>
        <Section title="Their disciples" swatch="disciple">
          {discipleRows(disciples, 'disciple')}
        </Section>
        <Section title="Connections" swatch="connection">
          {lineRows(conns)}
        </Section>
        <Section title="Planned" swatch="planned">
          {lineRows(planned)}
        </Section>
      </div>
      <AddConnection key={person.id} model={model} data={data} person={person} />
      <Notes personId={person.id} />
      <Section title="Actions">
        <div className="flex flex-wrap gap-2">
          <Slot name="person.actions" only={only} props={{ person: personRef(person.id) }} />
          <Button size="sm" variant="ghost" className="text-destructive" onClick={() => model.removeFromMap(person.id)}>
            <Trash2 /> Remove from map
          </Button>
        </div>
      </Section>
    </div>
  );
}

const statusText = (s: string) => (s === 'not_attending' ? 'Not attending' : s);

/** Nobody selected: people with no gender (on neither map), then the overlooked list. */
function Overview({ model, data, onSelect }: { model: MapModel; data: MapData; onSelect: (id: string) => void }) {
  const qc = useQueryClient();
  const groups = overlooked(data);
  const noGender = data.people.filter((p) => !p.side);
  const conns = data.connections.filter((c) => c.kind === 'connection').length;
  const planned = data.connections.length - conns;
  const [busy, setBusy] = useState<string | null>(null);
  const setGender = async (id: string, gender: 'male' | 'female') => {
    setBusy(id);
    try {
      await client.people.setGender({ personId: id, gender });
      await qc.invalidateQueries({ queryKey: orpc.map.get.key() });
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div>
      <div className="tabular flex gap-4 text-[13px] text-muted-foreground">
        <span>
          <strong className="text-foreground">{data.people.length}</strong> on the map
        </span>
        <span>
          <strong className="text-foreground">{conns}</strong> connections
        </span>
        <span>
          <strong className="text-foreground">{planned}</strong> planned
        </span>
      </div>
      <p className="mt-3 text-[14px] text-muted-foreground">
        Select a person on the map, or search above, to see and add their connections.
      </p>
      {noGender.length ? (
        <section className="mt-4 border-t pt-3">
          <h3 className="text-[13px] font-semibold tracking-wide text-muted-foreground uppercase">
            No gender set <span className="tabular">({noGender.length})</span>
          </h3>
          <p className="mt-1 mb-2 text-[13px] text-muted-foreground">These people are on neither map until you choose.</p>
          <ul className="flex flex-col">
            {noGender.map((p) => (
              <li key={p.id} className="flex min-h-11 items-center justify-between gap-2">
                <span className="min-w-0 truncate text-[15px]">{personName(p)}</span>
                <span className="flex shrink-0 gap-1">
                  <Button size="sm" variant="outline" disabled={busy === p.id} onClick={() => setGender(p.id, 'male')}>
                    Guy
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy === p.id} onClick={() => setGender(p.id, 'female')}>
                    Lady
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section className="mt-4 border-t pt-3">
        <h3 className="text-[13px] font-semibold tracking-wide text-muted-foreground uppercase">Overlooked</h3>
        <p className="mt-1 text-[13px] text-muted-foreground">People with no disciple link and no connection.</p>
        {groups.length === 0 ? (
          <p className="mt-2 text-[14px] text-muted-foreground">Everyone is connected.</p>
        ) : (
          groups.map((g) => (
            <div key={g.tier.id} className="mt-3">
              <h4 className="mb-1 text-[13px] font-medium">
                {g.tier.name} <span className="tabular text-muted-foreground">({g.people.length})</span>
              </h4>
              <ul className="flex flex-col">
                {g.people.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      className="flex min-h-11 w-full items-center rounded-md px-2 text-left text-[15px] hover:bg-muted"
                      onClick={() => onSelect(p.id)}
                    >
                      {model.nameOf(p.id)}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </section>
    </div>
  );
}

/** The always-open panel beside the map: find or add people, see one person's connections, add more. */
export function ConnectionsPanel({
  model,
  data,
  selected,
  onSelect,
  onClose,
  onBackToMap,
}: {
  model: MapModel;
  data: MapData;
  selected: PersonDto | null;
  onSelect: (id: string) => void;
  onClose: () => void;
  /** phones: scroll up to the map */
  onBackToMap: () => void;
}) {
  return (
    <div className="p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-2">
        <h2 className="text-[18px] font-semibold">Connections</h2>
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" className="lg:hidden" onClick={onBackToMap}>
            <ArrowUp /> Back to map
          </Button>
          {selected ? (
            <Button size="sm" variant="ghost" onClick={onClose}>
              <X /> Clear
            </Button>
          ) : null}
        </div>
      </div>
      <PersonFinder data={data} model={model} onSelect={onSelect} />
      <div className="mt-4">
        {selected ? (
          <PersonDetail model={model} data={data} person={selected} onSelect={onSelect} />
        ) : (
          <Overview model={model} data={data} onSelect={onSelect} />
        )}
      </div>
    </div>
  );
}
