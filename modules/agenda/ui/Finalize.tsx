import { Link, useParams, useQuery } from '@hct/kernel-sdk/client';
import { Badge, Button, Card, CardContent, Input, Select, toast } from '@hct/ui';
import { ArrowDown, ArrowUp, Lock } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { TopicView } from '../server/topics.ts';
import { STEP_LABELS, STEP_MINUTES } from '../shared/index.ts';
import { client, orpc } from './api.ts';
import { fmtDate, fmtDay, useRefresh } from './lib.tsx';

interface Row {
  id: string;
  minutes: number | null;
}

interface LineProps {
  t: TopicView;
  inAgenda: boolean;
  i: number;
  agenda: Row[];
  setAgenda: (a: Row[]) => void;
  locked: boolean;
  move: (i: number, by: number) => void;
  merge: (from: string, into: string) => void;
  mergeOptions: (self: string) => { value: string; label: string }[];
}

function Line({ t, inAgenda, i, agenda, setAgenda, locked, move, merge, mergeOptions }: LineProps) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-card p-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <b className="text-[15px]">{t.title}</b>
            {t.leadersOnly ? <Lock className="size-3.5" aria-label="Leaders only" /> : null}
            {t.late ? <Badge>Added late</Badge> : null}
            {t.carried ? <Badge>Carried over</Badge> : null}
          </div>
          <div className="text-[13px] text-muted-foreground">
            {[t.authorName, ...t.mergedAuthors].join(', ')} · {t.pickCount ?? 0} picks · {t.supportCount} me too
          </div>
        </div>
        {inAgenda ? (
          <div className="flex shrink-0 items-center gap-1">
            <Button size="sm" variant="ghost" aria-label="Move up" disabled={i === 0 || locked} onClick={() => move(i, -1)}>
              <ArrowUp className="size-4" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Move down"
              disabled={i === agenda.length - 1 || locked}
              onClick={() => move(i, 1)}
            >
              <ArrowDown className="size-4" />
            </Button>
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {inAgenda ? (
          <Input
            className="w-24"
            type="number"
            min={0}
            aria-label={`Minutes for ${t.title}`}
            placeholder="Minutes"
            value={agenda[i]?.minutes ?? ''}
            onChange={(e) =>
              setAgenda(agenda.map((a, k) => (k === i ? { ...a, minutes: e.target.value === '' ? null : Number(e.target.value) } : a)))
            }
          />
        ) : null}
        <Button
          size="sm"
          variant="outline"
          disabled={locked}
          onClick={() => setAgenda(inAgenda ? agenda.filter((a) => a.id !== t.id) : [...agenda, { id: t.id, minutes: t.minutes }])}
        >
          {inAgenda ? 'Move to inbox' : 'Add to agenda'}
        </Button>
        <div className="w-44">
          <Select
            aria-label="Merge into"
            placeholder="Merge into…"
            onValueChange={(into) => merge(t.id, into)}
            options={mergeOptions(t.id)}
            disabled={locked}
          />
        </div>
      </div>
    </div>
  );
}

export function FinalizePage() {
  const { id } = useParams() as { id: string };
  const q = useQuery(orpc.topic.finalize.get.queryOptions({ input: { meetingId: id } }));
  const home = useQuery(orpc.meeting.home.queryOptions());
  const refresh = useRefresh();
  const [agenda, setAgenda] = useState<Row[]>([]);
  const [noteTaker, setNoteTaker] = useState<string | null>(null);
  const d = q.data;
  const seeded = useRef(false);
  useEffect(() => {
    if (!d || seeded.current) return;
    seeded.current = true;
    setAgenda(d.agenda.map((t) => ({ id: t.id, minutes: t.minutes })));
    setNoteTaker(d.meeting.noteTakerId);
  }, [d]);
  if (!d) return null;
  const tz = home.data?.tz ?? 'America/Chicago';
  const all = new Map<string, TopicView>([...d.agenda, ...d.inbox].map((t) => [t.id, t]));
  const inbox = [...all.values()]
    .filter((t) => !agenda.some((a) => a.id === t.id))
    .sort((a, b) => (b.pickCount ?? 0) - (a.pickCount ?? 0) || b.supportCount - a.supportCount);
  const total = agenda.reduce((n, a) => n + (a.minutes ?? 0), 0) + Object.entries(STEP_MINUTES).reduce((n, [, v]) => n + v, 0);
  const move = (i: number, by: number) => {
    const a = [...agenda];
    const j = i + by;
    if (j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j]!, a[i]!];
    setAgenda(a);
  };
  const locked = d.meeting.status !== 'scheduled';
  const save = () => client.topic.finalize.save({ meetingId: id, agenda, noteTakerId: noteTaker });
  const publish = async () => {
    try {
      await save();
      const r = await client.meeting.publish({ id });
      toast(`Published. ${r.emailed} people emailed.`);
      refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not publish');
    }
  };
  const merge = async (from: string, into: string) => {
    try {
      await save();
      await client.topic.merge({ fromId: from, intoId: into });
      seeded.current = false;
      toast('Merged');
      refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not merge');
    }
  };
  const mergeOptions = (self: string) => [...all.values()].filter((t) => t.id !== self).map((t) => ({ value: t.id, label: t.title }));
  const lineProps = { agenda, setAgenda, locked, move, merge, mergeOptions };
  return (
    <>
      <div className="mb-4">
        <Link to={`/agenda/meetings/${id}`} className="text-[13px] text-primary">
          ← {d.meeting.title}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-semibold">Finalize the agenda</h1>
          <Badge>Shepherds only</Badge>
        </div>
        <p className="text-[14px] text-muted-foreground">
          {fmtDate(d.meeting.startsAt, tz)} · {d.invitedCount} invited · {d.pickedCount} of {d.invitedCount} picked · due{' '}
          {fmtDay(d.meeting.finalizeDueOn)}
        </p>
        {d.cantMakeIt.length ? <p className="text-[14px]">Can’t make it: {d.cantMakeIt.join(', ')}</p> : null}
      </div>
      <Card className="mb-4">
        <CardContent className="flex flex-wrap items-end gap-4 pt-4 sm:pt-5">
          <div className="w-60">
            <div className="mb-1 text-[13px] font-medium">Note taker</div>
            <Select
              aria-label="Note taker"
              value={noteTaker ?? undefined}
              onValueChange={setNoteTaker}
              placeholder="Choose"
              options={d.people.map((p) => ({ value: p.id, label: p.name }))}
            />
          </div>
          <div className="text-[14px] text-muted-foreground">
            Estimate: {Math.floor(total / 60)} h {total % 60} min
          </div>
          <div className="ml-auto flex gap-2">
            <Button
              variant="outline"
              disabled={locked}
              onClick={async () => {
                await save();
                seeded.current = false;
                toast('Saved');
                refresh();
              }}
            >
              Save
            </Button>
            <Button disabled={locked} onClick={publish}>
              Publish and email {d.invitedCount} people
            </Button>
          </div>
        </CardContent>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <section>
          <h2 className="mb-2 text-base font-semibold">Agenda</h2>
          <div className="mb-2 rounded-lg bg-muted p-2 text-[14px] text-muted-foreground">
            {STEP_LABELS.open_prayer}, 1 {STEP_LABELS.schedule}, 2 {STEP_LABELS.outbox_review}, 3 {STEP_LABELS.mapping} (fixed steps)
          </div>
          <div className="mb-1 text-[14px] font-medium">4 Discussion topics</div>
          <div className="flex flex-col gap-2">
            {agenda.map((a, i) => {
              const t = all.get(a.id);
              return t ? <Line key={a.id} t={t} inAgenda i={i} {...lineProps} /> : null;
            })}
          </div>
          {agenda.length === 0 ? <p className="text-[14px] text-muted-foreground">Add topics from the inbox.</p> : null}
          <div className="mt-2 rounded-lg bg-muted p-2 text-[14px] text-muted-foreground">
            5 {STEP_LABELS.confirm}, {STEP_LABELS.close_prayer}
          </div>
        </section>
        <section>
          <h2 className="mb-2 text-base font-semibold">Inbox, ranked by picks then Me too</h2>
          <div className="flex flex-col gap-2">
            {inbox.map((t) => (
              <Line key={t.id} t={t} inAgenda={false} i={0} {...lineProps} />
            ))}
          </div>
          {inbox.length === 0 ? <p className="text-[14px] text-muted-foreground">Nothing left in the inbox.</p> : null}
          <p className="mt-2 text-[13px] text-muted-foreground">
            Topics left here when you publish become Next discussion points for the next meeting.
          </p>
        </section>
      </div>
    </>
  );
}
