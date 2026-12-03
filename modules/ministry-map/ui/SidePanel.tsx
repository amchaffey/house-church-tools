import { Slot, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { personRef } from '@hct/contracts';
import { Badge, Button, Select, Textarea } from '@hct/ui';
import { Check, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { overlooked } from '../shared/graph.ts';
import type { MapData, PersonDto } from '../shared/index.ts';
import { personName } from '../shared/index.ts';
import { client, orpc, SESSION_REF } from './api.ts';
import { fmtDate } from './format.ts';
import type { MapModel } from './model.tsx';

/** Where a person may move: tiers, and D-Groups for their split. */
export function moveTargets(data: MapData, p: PersonDto) {
  const out: { value: string; label: string }[] = [];
  for (const t of data.tiers) {
    if (!t.holdsGroups) {
      out.push({ value: `${t.id}|`, label: t.name });
      continue;
    }
    for (const g of data.groups.filter((x) => x.splitValue === p.splitValue))
      out.push({ value: `${t.id}|${g.id}`, label: `${t.name}: ${g.name}` });
    out.push({ value: `${t.id}|`, label: `${t.name}: Unassigned` });
  }
  return out;
}

function Section(props: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="border-t py-3">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[13px] font-semibold tracking-wide text-muted-foreground uppercase">{props.title}</h3>
        {props.action}
      </div>
      {props.children}
    </section>
  );
}

function Notes({ personId, sessionId }: { personId: string; sessionId: string | null }) {
  const qc = useQueryClient();
  const q = useQuery(orpc.notes.recent.queryOptions({ input: { personId } }));
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!body.trim()) return;
    setBusy(true);
    try {
      await client.notes.add({ personId, body, sessionId });
      setBody('');
      setOpen(false);
      await qc.invalidateQueries({ queryKey: orpc.notes.recent.key() });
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

export function PersonPanel({
  model,
  data,
  person,
  onSelect,
  onClose,
}: {
  model: MapModel;
  data: MapData;
  person: PersonDto;
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const tier = data.tiers.find((t) => t.id === person.tierId);
  const group = data.groups.find((g) => g.id === person.dgroupId);
  const count = model.counts.get(person.id) ?? 0;
  const makers = model.links.filter((l) => l.discipleId === person.id);
  const disciples = model.links.filter((l) => l.makerId === person.id);
  const conns = data.connections.filter((c) => c.a === person.id || c.b === person.id);
  const targets = moveTargets(data, person);
  const sid = data.session?.id ?? null;
  const groupName = (id?: string) => data.groups.find((g) => g.id === id)?.name ?? 'D-Group';
  const only = data.settings.personActions.map((a) => a.split('.')[0] ?? a).filter(Boolean);

  const link = (id: string) => (
    <button type="button" className="text-left font-medium hover:underline" onClick={() => onSelect(id)}>
      {model.nameOf(id)}
    </button>
  );

  return (
    <div className="p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-[18px] font-semibold">{personName(person)}</h2>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[13px]">
            <Badge hue="teal">{tier?.name}</Badge>
            {group ? <Badge variant="outline">{group.name}</Badge> : null}
            <Badge variant="outline">{person.status === 'not_attending' ? 'Not attending' : person.status}</Badge>
          </div>
        </div>
        <Button size="icon" variant="ghost" aria-label="Close panel" onClick={onClose}>
          <X />
        </Button>
      </div>
      {!person.splitValue ? (
        <p className="mt-2 text-[13px] text-warning">No {data.settings.split.field} set. Set it in People to place them in a D-Group.</p>
      ) : null}

      <div className="mt-3 flex items-center gap-3">
        <span className="tabular text-[13px] text-muted-foreground">
          Heat: <strong className="text-foreground">{count}</strong> {count === 1 ? 'link' : 'links'}
        </span>
      </div>

      <div className="mt-3">
        <label className="mb-1 block text-[13px] text-muted-foreground" htmlFor="mm-move">
          Move to
        </label>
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

      <Section title="Disciple-makers">
        {makers.length ? (
          <ul className="flex flex-col gap-1.5 text-[14px]">
            {makers.map((l) => (
              <li key={l.makerId} className="flex items-center justify-between gap-2">
                <span>
                  {link(l.makerId)}{' '}
                  <span className="text-[12px] text-muted-foreground">
                    {l.via === 'dgroup' ? `via ${groupName(l.groupId)}` : 'drawn on the map'}
                  </span>
                </span>
                {l.via === 'map' ? (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Remove ${model.nameOf(l.makerId)} as disciple-maker`}
                    onClick={() => model.removeDisciple(l.makerId, person.id)}
                  >
                    <X />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[14px] text-muted-foreground">None.</p>
        )}
      </Section>
      <Section title="Disciples">
        {disciples.length ? (
          <ul className="flex flex-col gap-1.5 text-[14px]">
            {disciples.map((l) => (
              <li key={l.discipleId} className="flex items-center justify-between gap-2">
                <span>
                  {link(l.discipleId)}{' '}
                  <span className="text-[12px] text-muted-foreground">
                    {l.via === 'dgroup' ? `via ${groupName(l.groupId)}` : 'drawn on the map'}
                  </span>
                </span>
                {l.via === 'map' ? (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Remove ${model.nameOf(l.discipleId)} as disciple`}
                    onClick={() => model.removeDisciple(person.id, l.discipleId)}
                  >
                    <X />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[14px] text-muted-foreground">None.</p>
        )}
      </Section>
      <Section title={data.session ? `Connections in ${data.session.name}` : 'Connections'}>
        {!data.session ? (
          <p className="text-[14px] text-muted-foreground">Start a session to draw connections.</p>
        ) : conns.length ? (
          <ul className="flex flex-col gap-1.5 text-[14px]">
            {conns.map((c) => {
              const other = c.a === person.id ? c.b : c.a;
              return (
                <li key={`${c.a}-${c.b}`} className="flex items-center justify-between gap-1">
                  <span className="min-w-0 truncate">
                    {link(other)} {c.kind === 'planned' ? <Badge variant="warning">Planned</Badge> : null}
                  </span>
                  <span className="flex shrink-0 items-center">
                    {c.kind === 'planned' ? (
                      <Button size="sm" variant="outline" onClick={() => model.setConnection(c.a, c.b, 'connection')}>
                        <Check /> Happened
                      </Button>
                    ) : null}
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Remove line to ${model.nameOf(other)}`}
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
          <p className="text-[14px] text-muted-foreground">None this session.</p>
        )}
      </Section>
      <Notes personId={person.id} sessionId={sid} />
      <Section title="Actions">
        <div className="flex flex-wrap gap-2">
          <Slot
            name="person.actions"
            only={only}
            props={{ person: personRef(person.id), ...(sid ? { source: { type: SESSION_REF, id: sid } } : {}) }}
          />
          <Button size="sm" variant="ghost" className="text-destructive" onClick={() => model.removeFromMap(person.id)}>
            <Trash2 /> Remove from map
          </Button>
        </div>
      </Section>
    </div>
  );
}

export function OverviewPanel({ model, data, onSelect }: { model: MapModel; data: MapData; onSelect: (id: string) => void }) {
  const groups = overlooked(data);
  const conns = data.connections.filter((c) => c.kind === 'connection').length;
  const planned = data.connections.length - conns;
  return (
    <div className="p-4">
      <h2 className="text-[18px] font-semibold">Overlooked</h2>
      <p className="mt-1 text-[14px] text-muted-foreground">People with no disciple link and no connection this session.</p>
      <div className="tabular mt-3 flex gap-4 text-[13px] text-muted-foreground">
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
      {groups.length === 0 ? (
        <p className="mt-4 text-[14px] text-muted-foreground">Everyone is connected.</p>
      ) : (
        groups.map((g) => (
          <section key={g.tier.id} className="mt-4 border-t pt-3">
            <h3 className="mb-2 text-[13px] font-semibold tracking-wide text-muted-foreground uppercase">
              {g.tier.name} <span className="tabular">({g.people.length})</span>
            </h3>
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
          </section>
        ))
      )}
    </div>
  );
}
