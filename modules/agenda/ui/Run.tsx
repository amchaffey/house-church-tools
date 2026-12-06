import { Link, useParams, useQuery } from '@hct/kernel-sdk/client';
import {
  Badge,
  Button,
  Card,
  CardContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  toast,
} from '@hct/ui';
import { Check, ExternalLink, MoreHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { STEPS, STEP_LABELS, STEP_MINUTES, type Step } from '../shared/index.ts';
import { client, orpc } from './api.ts';
import { type Draft, ItemFormSheet, ItemRowCard, type ItemView, ItemSheet, itemDate } from './ItemSheet.tsx';
import { fmtDate, fmtDay, fmtTime, todayIn, useRefresh } from './lib.tsx';
import { ScheduleSheet } from './ScheduleSheet.tsx';

type RunData = NonNullable<ReturnType<typeof useRun>['data']>;
const useRun = (id: string) => useQuery(orpc.run.get.queryOptions({ input: { meetingId: id }, refetchInterval: 15000 }));

const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;

export function RunPage() {
  const { id } = useParams() as { id: string };
  const q = useRun(id);
  const refresh = useRefresh();
  const [view, setView] = useState<Step>('open_prayer');
  const [tick, setTick] = useState(Date.now());
  const [form, setForm] = useState<{ open: boolean; draft?: Draft }>({ open: false });
  const [sched, setSched] = useState(false);
  useEffect(() => {
    const h = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(h);
  }, []);
  const d = q.data;
  const cur = d?.meeting.stepTimes.current as Step | null | undefined;
  useEffect(() => {
    if (cur) setView(cur);
  }, [cur]);
  if (!d) return null;
  const m = d.meeting;
  const live = m.status === 'in_progress';
  const elapsed = (s: Step) => {
    const t = m.stepTimes.steps[s];
    return t ? t.elapsedMs + (t.startedAt ? tick - Date.parse(t.startedAt as unknown as string) : 0) : 0;
  };
  const goto = async (s: Step) => {
    setView(s);
    if (live) {
      await client.run.goStep({ meetingId: id, step: s });
      refresh();
    }
  };
  const idx = STEPS.indexOf(view);
  const finish = async () => {
    try {
      const r = await client.run.finish({ meetingId: id });
      toast(`Meeting finished. Recap emailed to ${r.emailed} people.`);
      refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not finish');
    }
  };
  const missing = d.newItems.filter((i) => i.status === 'open' && (!i.people.length || !itemDate(i)));
  const topicMin = d.agenda.reduce((n, t) => n + (t.minutes ?? 0), 0);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link to={`/agenda/meetings/${id}`} className="text-[13px] text-primary">
            ← {m.title}
          </Link>
          <h1 className="text-2xl font-semibold">{m.title}</h1>
          <div className="text-[14px] text-muted-foreground">
            {live
              ? `In progress · started ${m.startedAt ? fmtTime(m.startedAt, d.tz) : ''}`
              : m.status === 'closed'
                ? 'Closed'
                : 'Not started'}
            {m.noteTakerName ? ` · Notes by ${m.noteTakerName}` : ''}
          </div>
          {d.cantMakeIt.length ? <div className="text-[13px]">Can’t make it: {d.cantMakeIt.join(', ')}</div> : null}
        </div>
        {live ? (
          <Button onClick={finish}>Finish meeting</Button>
        ) : m.status === 'closed' ? null : (
          <Button
            onClick={async () => {
              await client.meeting.start({ id });
              refresh();
            }}
          >
            Start meeting
          </Button>
        )}
      </div>
      <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)_280px]">
        <nav aria-label="Steps" className="flex gap-1 overflow-x-auto lg:flex-col">
          {STEPS.map((s, i) => {
            const t = m.stepTimes.steps[s];
            const done = !!t && cur !== s && t.elapsedMs > 0;
            const mins = s === 'topic' ? topicMin : STEP_MINUTES[s];
            return (
              <button
                key={s}
                type="button"
                onClick={() => goto(s)}
                className={`flex shrink-0 items-start gap-2 rounded-md p-2 text-left text-[14px] ${view === s ? 'bg-hue-pine-tint' : 'hover:bg-muted'}`}
              >
                <span
                  className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold ${done ? 'bg-success-bg text-success' : cur === s ? 'bg-hue-pine text-white' : 'bg-muted text-muted-foreground'}`}
                >
                  {done ? <Check className="size-3" /> : i === 0 || i === 6 ? '·' : i}
                </span>
                <span>
                  <span className="block font-medium">{STEP_LABELS[s]}</span>
                  <span className="tabular text-[12px] text-muted-foreground">
                    {mmss(elapsed(s))}
                    {mins ? ` of ${mins} min` : ''}
                  </span>
                </span>
              </button>
            );
          })}
        </nav>
        <main className="min-w-0">
          <Card>
            <CardContent className="flex flex-col gap-4 pt-4 sm:pt-5">
              <h2 className="text-lg font-semibold">
                {idx > 0 && idx < 6 ? `${idx} · ` : ''}
                {STEP_LABELS[view]}
              </h2>
              <StepPanel
                d={d}
                step={view}
                live={live}
                onSchedule={() => setSched(true)}
                onMake={(draft) => setForm({ open: true, draft })}
              />
              <Notes d={d} step={view} live={live} meetingId={id} topicId={null} onMake={(draft) => setForm({ open: true, draft })} />
              {idx < 6 && live ? (
                <div className="flex justify-end">
                  <Button variant="outline" onClick={() => goto(STEPS[idx + 1] as Step)}>
                    Next step
                  </Button>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </main>
        <aside>
          <h2 className="mb-2 text-[15px] font-semibold">
            New outbox <span className="text-muted-foreground">{d.newItems.length}</span>
          </h2>
          <NewItems d={d} />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {(['action', 'communication', 'deferred'] as const).map((k) => (
              <Button key={k} size="sm" variant="outline" onClick={() => setForm({ open: true, draft: { kind: k, meetingId: id } })}>
                + {k[0]?.toUpperCase()}
                {k.slice(1)}
              </Button>
            ))}
          </div>
          <p className="mt-2 text-[13px] text-muted-foreground">
            Every item needs a person and a date before Finish meeting. Finish sends the recap to the {m.invitedCount} invited.
          </p>
          {missing.length ? <p className="mt-1 text-[13px] text-warning">{missing.length} item(s) still need a person or date.</p> : null}
        </aside>
      </div>
      <ItemFormSheet open={form.open} onOpenChange={(o) => setForm((f) => ({ ...f, open: o }))} draft={form.draft} isLead />
      <ScheduleSheet open={sched} onOpenChange={setSched} tz={d.tz} fromMeetingId={id} />
    </>
  );
}

function NewItems({ d }: { d: RunData }) {
  const [sel, setSel] = useState<ItemView | null>(null);
  const [edit, setEdit] = useState<ItemView | undefined>();
  return (
    <>
      <div className="flex flex-col gap-2">
        {d.newItems.map((i) => (
          <ItemRowCard key={i.id} item={i} tz={d.tz} today={todayIn(d.tz)} onOpen={(x) => setEdit(x)} />
        ))}
      </div>
      <ItemSheet item={sel} onClose={() => setSel(null)} tz={d.tz} isLead isManage={false} />
      <ItemFormSheet open={!!edit} onOpenChange={(o) => !o && setEdit(undefined)} item={edit} isLead />
    </>
  );
}

function Notes(props: { d: RunData; step: Step; live: boolean; meetingId: string; topicId: string | null; onMake: (d: Draft) => void }) {
  const refresh = useRefresh();
  const [text, setText] = useState('');
  const notes = props.d.notes.filter((n) => n.step === props.step && (n.topicId ?? null) === props.topicId);
  const add = async () => {
    if (!text.trim()) return;
    try {
      await client.run.addNote({ meetingId: props.meetingId, step: props.step, topicId: props.topicId, body: text });
      setText('');
      refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not add');
    }
  };
  const makeItem = (n: { id: string; body: string }) =>
    props.onMake({
      title: n.body,
      kind: 'action',
      meetingId: props.meetingId,
      noteId: n.id,
      topicId: props.topicId,
      leadersOnly: props.d.agenda.find((t) => t.id === props.topicId)?.leadersOnly ?? false,
    });
  const removeNote = async (id: string) => {
    await client.run.removeNote({ id });
    refresh();
  };
  return (
    <div>
      <h3 className="mb-1 text-[14px] font-semibold">Notes</h3>
      {notes.map((n) => (
        <div key={n.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-1 text-[14px]">
          <time className="tabular w-16 shrink-0 text-muted-foreground">{fmtTime(n.at, props.d.tz)}</time>
          <span className="min-w-0 basis-full sm:flex-1 sm:basis-auto">{n.body}</span>
          <div className="hidden shrink-0 sm:flex">
            <Button size="sm" variant="ghost" onClick={() => makeItem(n)}>
              Make outbox item
            </Button>
            <Button size="sm" variant="ghost" aria-label="Delete note" onClick={() => removeNote(n.id)}>
              ×
            </Button>
          </div>
          <div className="ml-auto sm:hidden">
            <DropdownMenu>
              <DropdownMenuTrigger aria-label="Note actions" className="rounded-md p-2 hover:bg-muted">
                <MoreHorizontal className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onSelect={() => makeItem(n)}>Make outbox item</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => removeNote(n.id)}>Delete</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      ))}
      {props.live ? (
        <Input
          aria-label="Add a note line"
          placeholder="Enter adds a line with the time"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
        />
      ) : (
        <p className="text-[13px] text-muted-foreground">Notes become available when the meeting starts.</p>
      )}
    </div>
  );
}

function ReviewRow({ i, d }: { i: RunData['review'][number]; d: RunData }) {
  const refresh = useRefresh();
  const [mode, setMode] = useState<'' | 'update' | 'push' | 'defer'>('');
  const [val, setVal] = useState('');
  const go = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      toast(msg);
      setMode('');
      setVal('');
      refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Something went wrong');
    }
  };
  const dt = itemDate(i);
  return (
    <div className="flex flex-col gap-1 border-t py-2 text-[14px]">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <b>{i.title}</b>
          {i.revisitDue ? (
            <Badge className="ml-2" variant="warning">
              Revisit today
            </Badge>
          ) : null}
          <div className="text-[13px] text-muted-foreground">
            {i.people.map((p) => p.name).join(', ')}
            {dt ? ` · ${i.kind === 'deferred' ? 'revisit' : 'due'} ${fmtDay(dt)}` : ''}
            {i.meetingTitle ? ` · from ${i.meetingTitle}` : ''}
          </div>
          {i.latestUpdate ? (
            <div className="text-[13px] text-muted-foreground">
              “{i.latestUpdate.body}” {i.latestUpdate.authorName}
            </div>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-1">
          <Button size="sm" variant="outline" onClick={() => go(() => client.item.done({ id: i.id }), 'Marked done')}>
            Done
          </Button>
          <Button size="sm" variant="outline" onClick={() => setMode('update')}>
            Update
          </Button>
          <Button size="sm" variant="outline" onClick={() => setMode('push')}>
            Push date
          </Button>
          <Button size="sm" variant="outline" onClick={() => setMode('defer')}>
            Defer
          </Button>
          <Button size="sm" variant="ghost" onClick={() => go(() => client.item.drop({ id: i.id }), 'Dropped')}>
            Drop
          </Button>
        </div>
      </div>
      {mode ? (
        <div className="flex gap-2">
          {mode === 'update' ? (
            <Input aria-label="Update" value={val} onChange={(e) => setVal(e.target.value)} placeholder="What is the update?" />
          ) : (
            <Input aria-label="Date" type="date" min={todayIn(d.tz)} value={val} onChange={(e) => setVal(e.target.value)} />
          )}
          <Button
            disabled={!val}
            onClick={() =>
              go(
                () =>
                  mode === 'update'
                    ? client.item.postUpdate({ id: i.id, body: val })
                    : mode === 'push'
                      ? client.item.changeDate({ id: i.id, date: val })
                      : client.item.defer({ id: i.id, revisitOn: val }),
                'Saved',
              )
            }
          >
            Save
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function StepPanel(props: { d: RunData; step: Step; live: boolean; onSchedule: () => void; onMake: (d: Draft) => void }) {
  const { d } = props;
  if (props.step === 'schedule')
    return d.nextMeeting ? (
      <p className="text-[14px]">
        Next meeting:{' '}
        <b>
          {fmtDate(d.nextMeeting.startsAt, d.tz)}, {fmtTime(d.nextMeeting.startsAt, d.tz)}
        </b>
        {d.nextMeeting.place ? ` · ${d.nextMeeting.place}` : ''}
      </p>
    ) : (
      <div>
        <p className="mb-2 text-[14px] text-muted-foreground">
          Date, time, place. The invite list is copied from this meeting. Saving opens the next inbox and emails invitees.
        </p>
        <Button onClick={props.onSchedule}>Schedule next meeting</Button>
      </div>
    );
  if (props.step === 'outbox_review') {
    const kinds = ['action', 'communication', 'deferred'] as const;
    return (
      <div>
        <p className="mb-2 text-[14px] text-muted-foreground">{d.review.length} open items from earlier meetings.</p>
        {kinds.map((k) => {
          const rows = d.review.filter((r) => r.kind === k);
          return rows.length ? (
            <div key={k} className="mb-3">
              <h3 className="text-[14px] font-semibold capitalize">{k === 'deferred' ? 'Deferred' : `${k} items`}</h3>
              {rows.map((r) => (
                <ReviewRow key={r.id} i={r} d={d} />
              ))}
            </div>
          ) : null;
        })}
      </div>
    );
  }
  if (props.step === 'mapping')
    return (
      <div className="flex flex-col gap-3">
        <div>
          <h3 className="text-[14px] font-semibold">Highlights from D-Groups</h3>
          {d.highlights.length === 0 ? <p className="text-[14px] text-muted-foreground">No highlights were posted.</p> : null}
          {d.highlights.map((h) => (
            <div key={h.id} className="border-t py-2 text-[14px]">
              {h.title}
              {h.body ? <span className="text-muted-foreground"> {h.body}</span> : null}
              <div className="text-[13px] text-muted-foreground">{h.authorName}</div>
            </div>
          ))}
        </div>
        <div className="rounded-lg bg-muted p-3 text-[14px]">
          <b>Walk through the Ministry Map</b>
          <p className="text-muted-foreground">
            D-Groups fill it in on their own. Open it to talk about who is being reached and who is left out.
          </p>
          {d.mapAccess ? (
            <a href="/ministry-map" target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-primary">
              Open Ministry Map <ExternalLink className="size-3.5" />
            </a>
          ) : null}
        </div>
      </div>
    );
  if (props.step === 'topic')
    return (
      <div className="flex flex-col gap-4">
        {d.agenda.length === 0 ? <p className="text-[14px] text-muted-foreground">No discussion topics.</p> : null}
        {d.agenda.map((t) => (
          <div key={t.id} className="rounded-lg border p-3">
            <div className="font-semibold">
              {t.title}
              {t.minutes ? <span className="font-normal text-muted-foreground"> · {t.minutes} min</span> : null}
            </div>
            {t.body ? <p className="text-[14px]">{t.body}</p> : null}
            {t.comments.map((c) => (
              <div key={c.id} className="text-[13px] text-muted-foreground">
                <b>{c.authorName.split(' ')[0]}</b> {c.body}
              </div>
            ))}
            <div className="mt-2">
              <Notes d={d} step="topic" live={props.live} meetingId={d.meeting.id} topicId={t.id} onMake={props.onMake} />
            </div>
          </div>
        ))}
      </div>
    );
  if (props.step === 'confirm')
    return d.newItems.length === 0 ? (
      <p className="text-[14px] text-muted-foreground">No new outbox items yet.</p>
    ) : (
      <ul className="flex flex-col gap-1 text-[14px]">
        {d.newItems.map((i) => (
          <li key={i.id} className="flex flex-wrap gap-2">
            <b>{i.title}</b>
            <span className="text-muted-foreground">
              {i.people.map((p) => p.name).join(', ') || <span className="text-warning">no person</span>} ·{' '}
              {itemDate(i) ? fmtDay(itemDate(i) as string) : <span className="text-warning">no date</span>}
            </span>
          </li>
        ))}
      </ul>
    );
  return null;
}
