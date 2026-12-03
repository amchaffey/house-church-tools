import { useQuery } from '@hct/kernel-sdk/client';
import { Badge, Button, Input, Label, Select, Sheet, SheetContent, Switch, Textarea, toast } from '@hct/ui';
import { useEffect, useState } from 'react';
import type { ItemKind } from '../shared/index.ts';
import { ITEM_KIND_LABELS } from '../shared/index.ts';
import type { ItemView } from '../server/items.ts';
import { client, orpc } from './api.ts';
import { type Picked, Picker, fmtDay, todayIn, useRefresh } from './lib.tsx';

export type { ItemView };
export const itemDate = (i: { dueOn: string | null; revisitOn: string | null }) => i.dueOn ?? i.revisitOn;

export interface Draft {
  title?: string;
  notes?: string;
  kind?: ItemKind;
  meetingId?: string;
  topicId?: string | null;
  noteId?: string | null;
  people?: Picked[];
  leadersOnly?: boolean;
}

/** Create (no `item`) or edit an item. */
export function ItemFormSheet(props: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  item?: ItemView;
  draft?: Draft;
  isLead: boolean;
}) {
  const groups = useQuery(orpc.meeting.groups.queryOptions());
  const refresh = useRefresh();
  const it = props.item;
  const [kind, setKind] = useState<ItemKind>('action');
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [date, setDate] = useState('');
  const [owners, setOwners] = useState<Picked[]>([]);
  const [receivers, setReceivers] = useState<Picked[]>([]);
  const [receiverText, setReceiverText] = useState('');
  const [leadersOnly, setLeadersOnly] = useState(false);
  useEffect(() => {
    if (!props.open) return;
    const asPicked = (r: 'owner' | 'receiver') =>
      it?.people
        .filter((p) => (r === 'receiver' ? p.role === 'receiver' : p.role !== 'receiver'))
        .map((p) => ({ kind: p.kind, id: p.id, name: p.name })) ?? [];
    setKind(it?.kind ?? props.draft?.kind ?? 'action');
    setTitle(it?.title ?? props.draft?.title ?? '');
    setNotes(it?.notes ?? props.draft?.notes ?? '');
    setDate((it ? itemDate(it) : '') ?? '');
    setOwners(it ? asPicked('owner') : (props.draft?.people ?? []));
    setReceivers(it ? asPicked('receiver') : []);
    setReceiverText(it?.receiverText ?? '');
    setLeadersOnly(it?.leadersOnly ?? props.draft?.leadersOnly ?? false);
  }, [props.open, it, props.draft]);

  const save = async () => {
    const people = [
      ...owners.map((p) => ({ kind: p.kind, id: p.id, role: kind === 'communication' ? ('communicator' as const) : ('owner' as const) })),
      ...receivers.map((p) => ({ kind: p.kind, id: p.id, role: 'receiver' as const })),
    ];
    const body = {
      kind,
      title,
      notes,
      dueOn: kind === 'deferred' ? null : date || null,
      revisitOn: kind === 'deferred' ? date || null : null,
      receiverText: receiverText || null,
      people,
      leadersOnly,
    };
    try {
      if (it) await client.item.edit({ id: it.id, ...body });
      else
        await client.item.create({
          ...body,
          meetingId: props.draft?.meetingId ?? null,
          topicId: props.draft?.topicId ?? null,
          noteId: props.draft?.noteId ?? null,
        });
      refresh();
      props.onOpenChange(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save');
    }
  };
  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent
        title={it ? 'Edit outbox item' : 'New outbox item'}
        footer={
          <>
            <Button variant="outline" onClick={() => props.onOpenChange(false)}>
              Cancel
            </Button>
            <Button onClick={save} disabled={!title.trim()}>
              Save
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div>
            <Label>Kind</Label>
            <Select
              aria-label="Kind"
              value={kind}
              onValueChange={(v) => setKind(v as ItemKind)}
              options={(['action', 'communication', 'deferred'] as const).map((k) => ({ value: k, label: ITEM_KIND_LABELS[k] }))}
            />
          </div>
          <div>
            <Label htmlFor="it-title">Title</Label>
            <Input id="it-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div>
            <Label>{kind === 'communication' ? 'Who communicates' : 'People'}</Label>
            <Picker label="Add a person or group" value={owners} onChange={setOwners} groups={groups.data} />
          </div>
          {kind === 'communication' ? (
            <div>
              <Label>Receiver</Label>
              <Picker label="Add a person or group" value={receivers} onChange={setReceivers} groups={groups.data} />
              <Input
                className="mt-2"
                aria-label="Or a name, such as Bridges of Hope"
                placeholder="Or type a name, such as Bridges of Hope"
                value={receiverText}
                onChange={(e) => setReceiverText(e.target.value)}
              />
            </div>
          ) : null}
          <div>
            <Label htmlFor="it-date">{kind === 'deferred' ? 'Revisit on' : 'Due on'}</Label>
            <Input id="it-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="it-notes">Notes</Label>
            <Textarea id="it-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          {props.isLead ? (
            <div className="flex items-center gap-2">
              <Switch checked={leadersOnly} onCheckedChange={setLeadersOnly} aria-label="Leaders only" />
              <span className="text-[14px]">Leaders only</span>
            </div>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** Read an item, its history and act on it. */
export function ItemSheet(props: {
  item: ItemView | null;
  onClose: () => void;
  tz: string;
  isLead: boolean;
  isManage: boolean;
  onEdit?: (i: ItemView) => void;
}) {
  const it = props.item;
  const refresh = useRefresh();
  const [mode, setMode] = useState<'none' | 'update' | 'done' | 'date' | 'defer'>('none');
  const [text, setText] = useState('');
  const [date, setDate] = useState('');
  const history = useQuery(orpc.item.updates.queryOptions({ input: { id: it?.id ?? '' }, enabled: !!it }));
  useEffect(() => {
    setMode('none');
    setText('');
    setDate('');
  }, [it?.id]);
  if (!it) return null;
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      toast(msg);
      refresh();
      setMode('none');
      setText('');
      if (msg === 'Marked done' || msg === 'Dropped') props.onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Something went wrong');
    }
  };
  const open = it.status === 'open';
  const d = itemDate(it);
  return (
    <Sheet open onOpenChange={(o) => !o && props.onClose()}>
      <SheetContent
        title={it.title}
        description={`${ITEM_KIND_LABELS[it.kind]}${d ? ` · ${it.kind === 'deferred' ? 'revisit' : 'due'} ${fmtDay(d)}` : ''}${it.status !== 'open' ? ` · ${it.status}` : ''}`}
      >
        <div className="flex flex-col gap-4 text-[14px]">
          <div className="flex flex-wrap gap-1.5">
            {it.people.map((p) => (
              <Badge key={p.role + p.id}>
                {p.role === 'receiver' ? '→ ' : ''}
                {p.name}
              </Badge>
            ))}
            {it.receiverText ? <Badge>→ {it.receiverText}</Badge> : null}
            {it.leadersOnly ? <Badge variant="warning">Leaders only</Badge> : null}
          </div>
          {it.notes ? <p>{it.notes}</p> : null}
          {it.meetingTitle && it.meetingStartsAt ? (
            <p className="text-muted-foreground">
              From {it.meetingTitle}, {fmtDay(new Intl.DateTimeFormat('en-CA', { timeZone: props.tz }).format(it.meetingStartsAt))}
            </p>
          ) : null}
          {open ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => setMode('done')}>
                Mark done
              </Button>
              <Button size="sm" variant="outline" onClick={() => setMode('update')}>
                Post update
              </Button>
              <Button size="sm" variant="outline" onClick={() => setMode('date')}>
                Change date
              </Button>
              {props.isLead ? (
                <Button size="sm" variant="outline" onClick={() => setMode('defer')}>
                  Defer
                </Button>
              ) : null}
              {props.isLead ? (
                <Button size="sm" variant="ghost" onClick={() => run(() => client.item.drop({ id: it.id }), 'Dropped')}>
                  Drop
                </Button>
              ) : null}
              {props.isLead && props.onEdit ? (
                <Button size="sm" variant="ghost" onClick={() => props.onEdit?.(it)}>
                  Edit
                </Button>
              ) : null}
            </div>
          ) : null}
          {mode === 'done' || mode === 'update' ? (
            <div className="flex flex-col gap-2">
              <Textarea
                aria-label={mode === 'done' ? 'Optional note' : 'Update'}
                placeholder={mode === 'done' ? 'Optional note' : 'What is the update?'}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <Button
                disabled={mode === 'update' && !text.trim()}
                onClick={() =>
                  mode === 'done'
                    ? run(() => client.item.done({ id: it.id, note: text }), 'Marked done')
                    : run(() => client.item.postUpdate({ id: it.id, body: text }), 'Update posted')
                }
              >
                {mode === 'done' ? 'Mark done' : 'Post update'}
              </Button>
            </div>
          ) : null}
          {mode === 'date' || mode === 'defer' ? (
            <div className="flex gap-2">
              <Input aria-label="Date" type="date" min={todayIn(props.tz)} value={date} onChange={(e) => setDate(e.target.value)} />
              <Button
                disabled={!date}
                onClick={() =>
                  mode === 'date'
                    ? run(() => client.item.changeDate({ id: it.id, date }), 'Date changed')
                    : run(() => client.item.defer({ id: it.id, revisitOn: date }), 'Deferred')
                }
              >
                Save
              </Button>
            </div>
          ) : null}
          <div>
            <h3 className="mb-1 text-[14px] font-semibold">Updates</h3>
            {history.data?.length ? (
              <ul className="flex flex-col gap-2">
                {history.data.map((u) => (
                  <li key={u.id} className="rounded-md bg-muted p-2">
                    {u.body || (u.statusTo === 'done' ? 'Marked done' : '')}
                    <div className="text-[12px] text-muted-foreground">
                      {u.authorName} ·{' '}
                      {new Intl.DateTimeFormat('en-US', { timeZone: props.tz, month: 'short', day: 'numeric' }).format(u.createdAt)}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">No updates yet.</p>
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function ItemRowCard(props: { item: ItemView; tz: string; today: string; onOpen: (i: ItemView) => void; actions?: boolean }) {
  const i = props.item;
  const d = itemDate(i);
  const overdue = i.status === 'open' && !!d && d < props.today;
  return (
    <button
      type="button"
      onClick={() => props.onOpen(i)}
      className="flex w-full flex-col gap-1 rounded-lg border bg-card p-3 text-left hover:shadow-hover"
    >
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <Badge>{ITEM_KIND_LABELS[i.kind]}</Badge>
        {overdue ? <Badge variant="destructive">Overdue</Badge> : null}
        {d ? (
          <span className={overdue ? 'text-destructive' : 'text-muted-foreground'}>
            {i.kind === 'deferred' ? 'Revisit' : 'Due'} {fmtDay(d)}
          </span>
        ) : (
          <span className="text-warning">No date</span>
        )}
        {i.leadersOnly ? <Badge variant="warning">Leaders only</Badge> : null}
        {i.status !== 'open' ? <Badge variant="success">{i.status}</Badge> : null}
      </div>
      <div className="text-[15px] font-medium">{i.title}</div>
      <div className="text-[13px] text-muted-foreground">
        {i.people
          .filter((p) => p.role !== 'receiver')
          .map((p) => p.name)
          .join(', ') || 'No one assigned'}
        {i.people.some((p) => p.role === 'receiver') || i.receiverText
          ? ` → ${[...i.people.filter((p) => p.role === 'receiver').map((p) => p.name), i.receiverText].filter(Boolean).join(', ')}`
          : ''}
      </div>
      {i.latestUpdate ? (
        <div className="text-[13px] text-muted-foreground">
          “{i.latestUpdate.body}” {i.latestUpdate.authorName}
        </div>
      ) : null}
    </button>
  );
}
