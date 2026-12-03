import { useNavigate, useParams, useQuery, useSearch } from '@hct/kernel-sdk/client';
import {
  Avatar,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Chip,
  Dialog,
  DialogContent,
  Input,
  Label,
  Select,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  UiLink,
  toast,
} from '@hct/ui';
import { ArrowLeft, ArrowRight, Check, Lock, Pencil, Plus, StickyNote, Trash2, Minus } from 'lucide-react';
import { useState } from 'react';
import { client, fmtDate, orpc, useRefresh } from './api.ts';

type PersonData = NonNullable<ReturnType<typeof usePerson>['data']>;
type Req = PersonData['requests'][number];

const usePerson = (personId: string) => useQuery(orpc.person.queryOptions({ input: { personId } }));
const today = () => new Date().toLocaleDateString('en-CA');

function AnswerDialog(props: { req: Req; open: boolean; onOpenChange: (o: boolean) => void }) {
  const refresh = useRefresh();
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  async function save() {
    await client.resolveRequest({ id: props.req.id, outcome: 'answered', resolvedOn: date, answerNote: note });
    toast('Marked answered', {
      action: {
        label: 'Undo',
        onClick: async () => {
          await client.reopenRequest({ id: props.req.id });
          refresh();
        },
      },
    });
    refresh();
    props.onOpenChange(false);
  }
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent title="Mark answered" description={props.req.body}>
        <div className="flex flex-col gap-3">
          <div>
            <Label htmlFor="ans-date">Answered on</Label>
            <Input id="ans-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="ans-note">Answer (optional)</Label>
            <Textarea id="ans-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="How was it answered?" />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => props.onOpenChange(false)}>
              Cancel
            </Button>
            <Button onClick={save} disabled={!date}>
              Mark answered
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RequestCard({ req }: { req: Req }) {
  const refresh = useRefresh();
  const [answering, setAnswering] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [text, setText] = useState(req.body);
  const open = req.status === 'open';

  async function close() {
    await client.resolveRequest({ id: req.id, outcome: 'closed' });
    toast('Request closed', {
      action: {
        label: 'Undo',
        onClick: async () => {
          await client.reopenRequest({ id: req.id });
          refresh();
        },
      },
    });
    refresh();
  }
  async function saveEdit() {
    await client.updateRequest({ id: req.id, body: text });
    setEditing(false);
    refresh();
  }
  return (
    <Card id={`request-${req.id}`}>
      <CardContent className="pt-4 sm:pt-5">
        {editing ? (
          <div className="flex flex-col gap-2">
            <Textarea value={text} onChange={(e) => setText(e.target.value)} aria-label="Request" />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button size="sm" onClick={saveEdit} disabled={!text.trim()}>
                Save
              </Button>
            </div>
          </div>
        ) : (
          <p className="whitespace-pre-wrap text-[15px]">{req.body}</p>
        )}
        <p className="mt-1.5 text-[13px] text-muted-foreground">
          Asked {fmtDate(req.askedOn)} ({req.askedAgo}) by {req.authorName}
          {!open && req.resolvedOn ? ` · ${req.status === 'answered' ? 'Answered' : 'Closed'} ${fmtDate(req.resolvedOn)}` : ''}
        </p>
        {req.status === 'answered' && req.answerNote ? (
          <p className="mt-2 rounded-md bg-success-bg p-2 text-[14px] text-success">{req.answerNote}</p>
        ) : null}
        <div className="mt-3 flex flex-wrap gap-2">
          {open ? (
            <>
              <Button size="sm" onClick={() => setAnswering(true)}>
                <Check /> Mark answered
              </Button>
              <Button size="sm" variant="outline" onClick={close}>
                Close without answer
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                await client.reopenRequest({ id: req.id });
                refresh();
              }}
            >
              Reopen
            </Button>
          )}
          {req.canEdit ? (
            <>
              <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
                <Pencil /> Edit
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(true)}>
                <Trash2 /> Delete
              </Button>
            </>
          ) : null}
        </div>
      </CardContent>
      <AnswerDialog req={req} open={answering} onOpenChange={setAnswering} />
      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent title="Delete this request?" description="This cannot be undone.">
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                await client.deleteRequest({ id: req.id });
                setConfirmDelete(false);
                refresh();
              }}
            >
              Delete
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function Composer({ personId }: { personId: string }) {
  const refresh = useRefresh();
  const [tab, setTab] = useState('request');
  const [text, setText] = useState('');
  const [asked, setAsked] = useState('');
  const [visibility, setVisibility] = useState<'private' | 'leaders' | 'community'>('private');
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      await doSave();
    } catch {
      toast('Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  }
  async function doSave() {
    if (tab === 'request') {
      const { ids } = await client.createRequests({ personIds: [personId], body: text, ...(asked ? { askedOn: asked } : {}) });
      toast('Prayer request saved', {
        action: {
          label: 'Undo',
          onClick: async () => {
            await Promise.all(ids.map((id) => client.deleteRequest({ id })));
            refresh();
          },
        },
      });
    } else {
      const { id } = await client.addNote({ personId, body: text, visibility });
      toast('Note saved', {
        action: {
          label: 'Undo',
          onClick: async () => {
            await client.removeNote({ id });
            refresh();
          },
        },
      });
    }
    setText('');
    setAsked('');
    refresh();
  }
  return (
    <Card className="mb-4">
      <CardContent className="pt-4 sm:pt-5">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="request">Request</TabsTrigger>
            <TabsTrigger value="note">Note</TabsTrigger>
          </TabsList>
          <div className="mt-3 flex flex-col gap-3">
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && tab === 'request') {
                  e.preventDefault();
                  save();
                }
              }}
              placeholder={tab === 'request' ? 'What should we pray for?' : 'Write a note about this person'}
              aria-label={tab === 'request' ? 'Prayer request' : 'Note'}
            />
            <TabsContent value="request">
              <div className="max-w-48">
                <Label htmlFor="asked-on">Asked on (optional)</Label>
                <Input id="asked-on" type="date" value={asked} max={today()} onChange={(e) => setAsked(e.target.value)} />
              </div>
            </TabsContent>
            <TabsContent value="note">
              <div className="max-w-64">
                <Label>Who can see it</Label>
                <Select
                  value={visibility}
                  onValueChange={(v) => setVisibility(v as typeof visibility)}
                  aria-label="Who can see it"
                  options={[
                    { value: 'private', label: 'Only me' },
                    { value: 'leaders', label: 'Leaders' },
                    { value: 'community', label: 'Everyone' },
                  ]}
                />
              </div>
            </TabsContent>
            <div className="flex justify-end">
              <Button onClick={save} disabled={!text.trim() || busy}>
                {tab === 'request' ? 'Add request' : 'Add note'}
              </Button>
            </div>
          </div>
        </Tabs>
      </CardContent>
    </Card>
  );
}

/** The walk-through is snapshotted in the URL (`ids`) when it starts, so it stays stable while you pray. */
function SessionBar({ personId, index, ids }: { personId: string; index: number; ids: string[] }) {
  const navigate = useNavigate();
  if (!ids.length || ids[index] !== personId) return null;
  const go = (i: number) =>
    navigate({ to: '/prayer/p/$personId', params: { personId: ids[i]! }, search: { session: i, ids: ids.join(',') } } as never);
  const last = index >= ids.length - 1;
  return (
    <div className="sticky top-14 z-10 mb-4 flex items-center gap-2 rounded-lg border bg-hue-gold-tint p-2">
      <Button variant="outline" size="sm" disabled={index <= 0} onClick={() => go(index - 1)}>
        <ArrowLeft /> Previous
      </Button>
      <span className="flex-1 text-center text-[14px] font-medium tabular">
        Pray now · {index + 1} of {ids.length}
      </span>
      {last ? (
        <Button size="sm" asChild>
          <UiLink to="/prayer">Done</UiLink>
        </Button>
      ) : (
        <Button size="sm" onClick={() => go(index + 1)}>
          Next <ArrowRight />
        </Button>
      )}
    </div>
  );
}

export function PersonPage() {
  const { personId } = useParams() as { personId: string };
  const search = useSearch();
  const refresh = useRefresh();
  const q = usePerson(personId);
  const session = typeof search.session === 'number' && !Number.isNaN(search.session) ? search.session : null;
  const sessionIds = typeof search.ids === 'string' ? search.ids.split(',').filter(Boolean) : [];
  const d = q.data;
  if (q.isError) return <p className="text-muted-foreground">This person was not found.</p>;
  if (!d) return null;
  const open = d.requests.filter((r) => r.status === 'open');
  const done = d.requests.filter((r) => r.status !== 'open');

  async function toggleList() {
    if (d?.onList) {
      await client.removeFromList({ personId });
      toast('Removed from your list', {
        action: {
          label: 'Undo',
          onClick: async () => {
            await client.addToList({ personIds: [personId] });
            refresh();
          },
        },
      });
    } else {
      await client.addToList({ personIds: [personId] });
      toast('Added to your list');
    }
    refresh();
  }

  return (
    <>
      {session !== null ? <SessionBar personId={personId} index={session} ids={sessionIds} /> : null}
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center">
        <Avatar person={d.person} size={64} />
        <div className="min-w-0 flex-1">
          <h1 className="text-[24px] leading-[30px]">{d.person.name}</h1>
          {d.person.household ? <p className="text-muted-foreground">{d.person.household}</p> : null}
        </div>
        <Button variant={d.onList ? 'outline' : 'default'} onClick={toggleList}>
          {d.onList ? <Minus /> : <Plus />} {d.onList ? 'Remove from my list' : 'Add to my list'}
        </Button>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div>
          <Composer personId={personId} />
          <h2 className="mb-2 text-[17px]">Open requests</h2>
          <div className="flex flex-col gap-2">
            {open.length === 0 ? (
              <p className="text-muted-foreground">No open requests.</p>
            ) : (
              open.map((r) => <RequestCard key={r.id} req={r} />)
            )}
          </div>
          {done.length > 0 ? (
            <details className="mt-6">
              <summary className="cursor-pointer text-[15px] font-medium">
                Answered and closed <span className="text-muted-foreground tabular">({done.length})</span>
              </summary>
              <div className="mt-2 flex flex-col gap-2">
                {done.map((r) => (
                  <RequestCard key={r.id} req={r} />
                ))}
              </div>
            </details>
          ) : null}
        </div>

        <aside className="flex flex-col gap-4">
          {d.sections.map((s) => (
            <Card key={`${s.module}:${s.title}`}>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-[15px]">
                  {s.title}
                  {s.sensitive ? <Lock className="size-3.5 text-muted-foreground" aria-label="Private" /> : null}
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-1.5">
                {s.items.map((i) => (
                  <p key={`${i.label}:${i.text}`} className="text-[14px]">
                    <span className="text-muted-foreground">{i.label}: </span>
                    {i.href ? (
                      <UiLink to={i.href} className="text-primary underline">
                        {i.text}
                      </UiLink>
                    ) : (
                      i.text
                    )}
                  </p>
                ))}
              </CardContent>
            </Card>
          ))}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-[15px]">
                <StickyNote className="size-4" /> Notes
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {d.notes.length === 0 ? <p className="text-[14px] text-muted-foreground">No notes yet.</p> : null}
              {d.notes.map((n) => (
                <div key={n.id} className="border-b pb-3 last:border-0 last:pb-0">
                  <div className="mb-1 flex flex-wrap items-center gap-1.5">
                    {n.source ? (
                      n.source.href ? (
                        <UiLink to={n.source.href}>
                          <Chip variant="accent">{n.source.label}</Chip>
                        </UiLink>
                      ) : (
                        <Chip variant="accent">{n.source.label}</Chip>
                      )
                    ) : null}
                    {n.visibility !== 'community' ? (
                      <Chip variant="outline">{n.visibility === 'private' ? 'Only author' : 'Leaders'}</Chip>
                    ) : null}
                  </div>
                  <p className="whitespace-pre-wrap text-[14px]">{n.body}</p>
                  <p className="mt-1 text-[12px] text-muted-foreground">
                    {n.authorName} · {n.createdAt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                  </p>
                </div>
              ))}
            </CardContent>
          </Card>
        </aside>
      </div>
    </>
  );
}
