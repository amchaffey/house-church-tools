import { Link, useMutation, useParams, useQuery, useSearch } from '@hct/kernel-sdk/client';
import {
  Badge,
  Button,
  Card,
  CardContent,
  Checkbox,
  EmptyState,
  Input,
  Label,
  Sheet,
  SheetContent,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
  Textarea,
  toast,
} from '@hct/ui';
import { Lock } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { TopicView } from '../server/topics.ts';
import { client, orpc } from './api.ts';
import { ItemRowCard, ItemSheet, type ItemView } from './ItemSheet.tsx';
import { PhaseBadge, fmtDate, fmtDay, fmtTime, todayIn, useRefresh } from './lib.tsx';

export function MeetingPage() {
  const { id } = useParams() as { id: string };
  const search = useSearch();
  const refresh = useRefresh();
  const q = useQuery(orpc.meeting.get.queryOptions({ input: { id } }));
  const topics = useQuery(orpc.topic.list.queryOptions({ input: { meetingId: id } }));
  const [tab, setTab] = useState<string>((search.tab as string) ?? 'inbox');
  const [pickMode, setPickMode] = useState(search.pick === '1' || search.pick === 1);
  const [filter, setFilter] = useState<'all' | 'topic' | 'highlight' | 'carried'>('all');
  const [adding, setAdding] = useState(false);
  const [picks, setPicks] = useState<string[]>([]);
  const d = q.data;
  const m = d?.meeting;
  const tz = d?.tz ?? 'America/Chicago';
  const seeded = useRef(false);
  const mine = () =>
    (topics.data ?? [])
      .filter((t) => t.myRank)
      .sort((a, b) => (a.myRank ?? 0) - (b.myRank ?? 0))
      .map((t) => t.id);
  useEffect(() => {
    if (!topics.data || seeded.current) return;
    seeded.current = true;
    setPicks(mine());
  }, [topics.data]);
  if (q.isError) return <EmptyState icon={Lock} text="This meeting is not available to you." />;
  if (!d || !m) return null;
  const editable = m.status === 'scheduled' || m.status === 'published' || m.status === 'in_progress';
  const list = (topics.data ?? []).filter((t) =>
    filter === 'all' ? true : filter === 'topic' ? t.kind === 'topic' : filter === 'highlight' ? t.kind === 'highlight' : t.carried,
  );
  const canPick = m.status === 'scheduled';
  const hasPicked = (topics.data ?? []).some((t) => t.myRank);

  const savePicks = async () => {
    try {
      await client.topic.savePicks({ meetingId: id, topicIds: picks });
      toast('Top three saved');
      setPickMode(false);
      refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save');
    }
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link to="/agenda" className="text-[13px] text-primary">
            ← Agenda
          </Link>
          <h1 className="text-2xl font-semibold">{m.title}</h1>
          <div className="text-[14px] text-muted-foreground">
            {fmtDate(m.startsAt, tz)} · {fmtTime(m.startsAt, tz)}
            {m.place ? ` · ${m.place}` : ''} · {m.invitedCount} invited
          </div>
          <div className="mt-1">
            <PhaseBadge phase={m.phase} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {d.viewer.manage && m.status === 'scheduled' ? (
            <Link to={`/agenda/meetings/${id}/finalize`}>
              <Button variant="outline">Finalize the agenda</Button>
            </Link>
          ) : null}
          {d.viewer.lead && (m.status === 'published' || m.status === 'in_progress' || m.status === 'scheduled') ? (
            <Link to={`/agenda/meetings/${id}/run`}>
              <Button>{m.status === 'in_progress' ? 'Open the meeting' : 'Start meeting'}</Button>
            </Link>
          ) : null}
          {d.viewer.manage && (m.status === 'scheduled' || m.status === 'published') ? (
            <Button
              variant="ghost"
              onClick={async () => {
                if (confirm('Cancel this meeting? Open topics move to the next meeting’s inbox.')) {
                  await client.meeting.cancel({ id });
                  toast('Meeting cancelled');
                  refresh();
                }
              }}
            >
              Cancel meeting
            </Button>
          ) : null}
        </div>
      </div>
      {d.cantMakeIt.length ? <p className="mb-3 text-[14px]">Can’t make it: {d.cantMakeIt.join(', ')}</p> : null}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-4">
          <TabsTrigger value="inbox">Inbox</TabsTrigger>
          <TabsTrigger value="agenda">Agenda</TabsTrigger>
          <TabsTrigger value="notes">Notes</TabsTrigger>
          <TabsTrigger value="outbox">Outbox</TabsTrigger>
        </TabsList>
      </Tabs>
      {tab === 'inbox' ? (
        <>
          {canPick ? (
            <Card className="mb-4">
              <CardContent className="flex flex-wrap items-center justify-between gap-2 pt-4 sm:pt-5">
                <div>
                  <b>Pick your top three</b>
                  <div className="text-[13px] text-muted-foreground">
                    by {fmtDay(m.picksDueOn)} · {m.pickedCount} of {m.invitedCount} have picked
                  </div>
                </div>
                {pickMode ? (
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={() => setPickMode(false)}>
                      Cancel
                    </Button>
                    <Button onClick={savePicks}>Save top three ({picks.length}/3)</Button>
                  </div>
                ) : (
                  <Button
                    variant={hasPicked ? 'outline' : 'default'}
                    onClick={() => {
                      setPicks(mine());
                      setPickMode(true);
                    }}
                  >
                    {hasPicked ? 'Change my picks' : 'Pick'}
                  </Button>
                )}
              </CardContent>
            </Card>
          ) : null}
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {(['all', 'topic', 'highlight', 'carried'] as const).map((f) => (
              <Button key={f} size="sm" variant={filter === f ? 'default' : 'outline'} onClick={() => setFilter(f)}>
                {{ all: 'All', topic: 'Topics', highlight: 'Highlights', carried: 'Carried over' }[f]}
              </Button>
            ))}
            {editable ? (
              <Button className="ml-auto" onClick={() => setAdding(true)}>
                Add a topic
              </Button>
            ) : null}
          </div>
          {list.length === 0 ? <EmptyState icon={Lock} text="No topics yet. Add the first one." /> : null}
          <div className="flex flex-col gap-2">
            {list.map((t) => (
              <TopicCard
                key={t.id}
                t={t}
                pickMode={pickMode}
                picks={picks}
                setPicks={setPicks}
                viewerId={d.viewer.personId}
                canEdit={t.authorId === d.viewer.personId && m.status === 'scheduled'}
              />
            ))}
          </div>
        </>
      ) : null}
      {tab === 'agenda' ? (
        <AgendaTab meetingId={id} topics={topics.data ?? []} published={m.status !== 'scheduled'} manage={d.viewer.manage} />
      ) : null}
      {tab === 'notes' ? <NotesTab id={id} tz={tz} /> : null}
      {tab === 'outbox' ? <OutboxTab id={id} tz={tz} lead={d.viewer.lead} manage={d.viewer.manage} /> : null}
      <AddTopicSheet open={adding} onOpenChange={setAdding} meetingId={id} lead={d.viewer.lead} topics={topics.data ?? []} />
    </>
  );
}

function TopicCard(props: {
  t: TopicView;
  pickMode: boolean;
  picks: string[];
  setPicks: (p: string[]) => void;
  viewerId: string;
  canEdit: boolean;
}) {
  const { t } = props;
  const refresh = useRefresh();
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState('');
  const [editing, setEditing] = useState(false);
  const picked = props.picks.indexOf(t.id);
  const toggle = () => {
    if (picked >= 0) props.setPicks(props.picks.filter((p) => p !== t.id));
    else if (props.picks.length < 3) props.setPicks([...props.picks, t.id]);
    else toast('You can pick three. Unselect one first.');
  };
  return (
    <div className="rounded-lg border bg-card p-3">
      <div className="flex items-start gap-3">
        {props.pickMode && t.kind === 'topic' ? (
          <div className="pt-1">
            <Checkbox checked={picked >= 0} onCheckedChange={toggle} aria-label={`Pick ${t.title}`} />
          </div>
        ) : null}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[15px] font-medium">{t.title}</span>
            {t.kind === 'highlight' ? <Badge hue="pine">Highlight</Badge> : null}
            {t.leadersOnly ? (
              <Badge variant="warning">
                <Lock className="size-3" /> Leaders only
              </Badge>
            ) : null}
            {t.carried ? <Badge>Carried over</Badge> : null}
            {t.late ? <Badge>Added late</Badge> : null}
            {picked >= 0 ? <Badge variant="accent">Pick {picked + 1}</Badge> : null}
          </div>
          {t.body ? <p className="mt-1 text-[14px]">{t.body}</p> : null}
          <div className="mt-1 text-[13px] text-muted-foreground">
            {[t.authorName, ...t.mergedAuthors].join(', ')} · {fmtDay(new Intl.DateTimeFormat('en-CA').format(t.createdAt))}
            {t.pickCount !== null ? ` · ${t.pickCount} pick${t.pickCount === 1 ? '' : 's'}` : ''}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={t.iSupport ? 'default' : 'outline'}
              onClick={async () => {
                await client.topic.meToo({ id: t.id, on: !t.iSupport });
                refresh();
              }}
            >
              Me too{t.supportCount ? ` · ${t.supportCount}` : ''}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOpen((o) => !o)}>
              {t.comments.length ? `Questions · ${t.comments.length}` : 'Ask'}
            </Button>
            {props.canEdit ? (
              <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
                Edit
              </Button>
            ) : null}
            {props.canEdit ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={async () => {
                  await client.topic.withdraw({ id: t.id });
                  toast('Topic withdrawn');
                  refresh();
                }}
              >
                Withdraw
              </Button>
            ) : null}
            {t.supporters.length ? (
              <span className="text-[13px] text-muted-foreground">{t.supporters.map((s) => s.name.split(' ')[0]).join(', ')}</span>
            ) : null}
          </div>
          {open ? (
            <div className="mt-2 flex flex-col gap-1.5">
              {t.comments.map((c) => (
                <div key={c.id} className="rounded-md bg-muted p-2 text-[14px]">
                  <b>{c.authorName.split(' ')[0]}</b> {c.body}
                </div>
              ))}
              <form
                className="flex gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!ask.trim()) return;
                  await client.topic.comment({ id: t.id, body: ask });
                  setAsk('');
                  refresh();
                }}
              >
                <Input
                  aria-label="Ask a question or answer"
                  placeholder="Ask a question or answer"
                  value={ask}
                  onChange={(e) => setAsk(e.target.value)}
                />
                <Button type="submit" size="sm" variant="outline">
                  Post
                </Button>
              </form>
            </div>
          ) : null}
        </div>
      </div>
      {editing ? (
        <AddTopicSheet open onOpenChange={(o) => !o && setEditing(false)} meetingId={t.meetingId} lead edit={t} topics={[]} />
      ) : null}
    </div>
  );
}

function AddTopicSheet(props: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  meetingId: string;
  lead: boolean;
  topics: TopicView[];
  edit?: TopicView;
}) {
  const refresh = useRefresh();
  const [title, setTitle] = useState(props.edit?.title ?? '');
  const [body, setBody] = useState(props.edit?.body ?? '');
  const [kind, setKind] = useState<'topic' | 'highlight'>(props.edit?.kind ?? 'topic');
  const [leadersOnly, setLeadersOnly] = useState(props.edit?.leadersOnly ?? false);
  const [similar, setSimilar] = useState<{ id: string; title: string }[]>([]);
  useEffect(() => {
    if (props.edit || title.trim().length < 3) return setSimilar([]);
    const h = setTimeout(async () => setSimilar(await client.topic.similar({ meetingId: props.meetingId, title })), 300);
    return () => clearTimeout(h);
  }, [title, props.meetingId, props.edit]);
  const save = useMutation({
    mutationFn: async () => {
      if (props.edit) await client.topic.update({ id: props.edit.id, title, body, leadersOnly });
      else await client.topic.add({ meetingId: props.meetingId, title, body, kind, leadersOnly });
    },
    onSuccess: () => {
      refresh();
      props.onOpenChange(false);
      setTitle('');
      setBody('');
    },
    onError: (e) => toast(e instanceof Error ? e.message : 'Could not save'),
  });
  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent
        title={props.edit ? 'Edit topic' : 'Add a topic'}
        footer={
          <>
            <Button variant="outline" onClick={() => props.onOpenChange(false)}>
              Cancel
            </Button>
            <Button disabled={!title.trim() || save.isPending} onClick={() => save.mutate()}>
              Save
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div>
            <Label htmlFor="tp-title">Title</Label>
            <Input id="tp-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          {similar.length ? (
            <div className="rounded-lg bg-muted p-3 text-[14px]">
              <div className="mb-1 font-medium">Is this the same as an existing topic?</div>
              {similar.map((s) => (
                <div key={s.id} className="flex items-center justify-between gap-2 py-1">
                  <span>{s.title}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await client.topic.meToo({ id: s.id, on: true });
                      toast('Added your Me too');
                      refresh();
                      props.onOpenChange(false);
                    }}
                  >
                    Me too instead
                  </Button>
                </div>
              ))}
            </div>
          ) : null}
          <div>
            <Label htmlFor="tp-body">Detail (optional)</Label>
            <Textarea id="tp-body" value={body} onChange={(e) => setBody(e.target.value)} />
          </div>
          {!props.edit ? (
            <div>
              <Label>Kind</Label>
              <div className="flex gap-2">
                <Button size="sm" variant={kind === 'topic' ? 'default' : 'outline'} onClick={() => setKind('topic')}>
                  Topic
                </Button>
                <Button size="sm" variant={kind === 'highlight' ? 'default' : 'outline'} onClick={() => setKind('highlight')}>
                  Highlight
                </Button>
              </div>
              {kind === 'highlight' ? (
                <p className="mt-1 text-[13px] text-muted-foreground">What God is doing: a testimony for the Ministry Mapping step.</p>
              ) : null}
            </div>
          ) : null}
          {props.lead ? (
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

function AgendaTab(props: { meetingId: string; topics: TopicView[]; published: boolean; manage: boolean }) {
  const list = props.topics
    .filter((t) => t.status === 'agenda' && t.kind === 'topic')
    .sort((a, b) => (a.agendaOrder ?? 0) - (b.agendaOrder ?? 0));
  const next = props.topics.filter((t) => t.status === 'next');
  if (!props.published && !props.manage)
    return <p className="text-[14px] text-muted-foreground">The shepherds have not published the agenda yet.</p>;
  return (
    <div className="flex flex-col gap-3">
      {!props.published ? (
        <p className="text-[14px] text-muted-foreground">
          Draft: the shepherds are still finalizing.{' '}
          <Link to={`/agenda/meetings/${props.meetingId}/finalize`} className="text-primary">
            Finalize
          </Link>
        </p>
      ) : null}
      <ol className="flex flex-col gap-2">
        {list.map((t, i) => (
          <li key={t.id} className="rounded-lg border bg-card p-3">
            <b>
              {i + 1}. {t.title}
            </b>
            {t.minutes ? <span className="text-muted-foreground"> · {t.minutes} min</span> : null}
            {t.body ? <p className="text-[14px]">{t.body}</p> : null}
          </li>
        ))}
      </ol>
      {list.length === 0 ? <p className="text-[14px] text-muted-foreground">No discussion topics on the agenda.</p> : null}
      {next.length ? (
        <div>
          <h3 className="mb-1 font-semibold">Next discussion points</h3>
          <ul className="list-disc pl-5 text-[14px]">
            {next.map((t) => (
              <li key={t.id}>{t.title}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function NotesTab({ id, tz }: { id: string; tz: string }) {
  const q = useQuery(orpc.run.notes.queryOptions({ input: { meetingId: id } }));
  if (!q.data?.length) return <p className="text-[14px] text-muted-foreground">Notes are shared with invitees after the meeting closes.</p>;
  return (
    <div className="flex flex-col">
      {q.data.map((n) => (
        <div key={n.id} className="flex gap-3 py-1.5 text-[14px]">
          <time className="w-16 shrink-0 text-muted-foreground tabular">{fmtTime(n.at, tz)}</time>
          <span>{n.body}</span>
        </div>
      ))}
    </div>
  );
}

function OutboxTab({ id, tz, lead, manage }: { id: string; tz: string; lead: boolean; manage: boolean }) {
  const q = useQuery(orpc.item.list.queryOptions({ input: { scope: 'all' } }));
  const [sel, setSel] = useState<ItemView | null>(null);
  const items = (q.data ?? []).filter((i) => i.meetingId === id);
  return (
    <div className="flex flex-col gap-2">
      {items.length === 0 ? <p className="text-[14px] text-muted-foreground">No outbox items from this meeting yet.</p> : null}
      {items.map((i) => (
        <ItemRowCard key={i.id} item={i} tz={tz} today={todayIn(tz)} onOpen={setSel} />
      ))}
      <ItemSheet item={sel} onClose={() => setSel(null)} tz={tz} isLead={lead} isManage={manage} />
    </div>
  );
}
