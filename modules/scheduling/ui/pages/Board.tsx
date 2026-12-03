import { Link, useMutation, useParams, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  Input,
  PageHeader,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  Textarea,
  toast,
} from '@hct/ui';
import { AlertTriangle, Lock, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { DAY, client, errMsg, fmtDay, orpc, startOfToday } from '../api.ts';

type Board = Awaited<ReturnType<typeof client.board>>;
type Cell = Board['meetings'][number]['cells'][number];

const stateStyle: Record<string, string> = {
  open: 'border-dashed text-muted-foreground',
  draft: 'bg-warning-bg border-warning/40',
  published: 'bg-card',
  locked: 'bg-card',
  skipped: 'bg-muted',
};

export function BoardPage() {
  const { key } = useParams() as { key: string };
  const qc = useQueryClient();
  const [weeks, setWeeks] = useState('13');
  const from = useMemo(() => new Date(startOfToday().getTime() - DAY), []);
  const to = useMemo(() => new Date(from.getTime() + Number(weeks) * 7 * DAY), [from, weeks]);
  const input = { scheduleKey: key, from, to };
  const q = useQuery(orpc.board.queryOptions({ input }));
  const refresh = () => qc.invalidateQueries({ queryKey: orpc.board.key() });
  const fail = (e: unknown) => toast(errMsg(e));
  const [report, setReport] = useState<Awaited<ReturnType<typeof client.fill>> | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);

  const fill = useMutation({
    mutationFn: () => client.fill(input),
    onSuccess: (r) => {
      setReport(r);
      refresh();
    },
    onError: fail,
  });
  const discard = useMutation({
    mutationFn: () => client.discard(input),
    onSuccess: () => {
      toast('Draft discarded');
      setReport(null);
      refresh();
    },
    onError: fail,
  });
  const publish = useMutation({
    mutationFn: (confirmed: boolean) => client.publish({ ...input, confirm: confirmed }),
    onSuccess: (r) => {
      if (!r.published) return setConfirm(r.hardWarnings);
      setConfirm(null);
      toast(`Published ${r.count} assignments. ${r.emailed} people emailed.`);
      refresh();
    },
    onError: fail,
  });
  const b = q.data;
  if (q.isError) return <p className="text-destructive">{errMsg(q.error)}</p>;
  if (!b) return <div className="h-40 animate-pulse rounded-lg bg-muted" />;
  const hasKids = b.meetings.some((m) => m.kidsInCare.length > 0) || b.type.key === 'childcare';
  const slots = Array.from({ length: b.type.slots }, (_, i) => i + 1);
  return (
    <>
      <PageHeader
        title={`${b.type.name} schedule`}
        description="Fill open slots, review the draft, then publish."
        action={
          <Link to={`/scheduling/roster/${key}`} className="inline-flex h-10 items-center gap-1 rounded-md border px-3 text-[15px]">
            <Users className="size-4" /> Roster
          </Link>
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="w-40">
          <Select
            value={weeks}
            onValueChange={setWeeks}
            aria-label="Range"
            options={['4', '8', '13', '26'].map((w) => ({ value: w, label: `Next ${w} weeks` }))}
          />
        </div>
        <Button variant="outline" onClick={() => setAsking(true)}>
          Ask for availability
        </Button>
        <Button variant="secondary" onClick={() => fill.mutate()} disabled={fill.isPending}>
          {fill.isPending ? 'Solving...' : 'Fill open slots'}
        </Button>
        <Button variant="ghost" onClick={() => discard.mutate()} disabled={!b.summary.drafts}>
          Discard draft
        </Button>
        <Button onClick={() => publish.mutate(false)} disabled={!b.summary.drafts || publish.isPending}>
          Publish
        </Button>
      </div>
      {b.request ? (
        <p className="mb-2 text-[14px] text-muted-foreground">
          Availability asked {fmtDay(b.request.sentAt)}: {b.request.replied} of {b.request.total} replied
          {b.request.replyBy ? `, reply by ${fmtDay(b.request.replyBy)}` : ''}.
        </p>
      ) : null}
      {b.summary.drafts ? (
        <div className="mb-3 rounded-lg border border-warning/40 bg-warning-bg px-4 py-2 text-[14px]">
          <strong>{b.summary.drafts} draft changes.</strong> {b.summary.changes.length ? `Affects ${b.summary.changes.join(', ')}.` : ''}{' '}
          {b.summary.hardWarnings ? <span className="text-destructive">{b.summary.hardWarnings} rule breaks to review.</span> : null}
        </div>
      ) : null}
      {report?.blocked.length ? (
        <div className="mb-3 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2 text-[14px]">
          <strong>No plan fits {report.blocked.length} meetings. Left open:</strong>
          <ul className="mt-1 list-disc pl-5">
            {report.blocked.map((x) => (
              <li key={x.meetingId}>
                {x.day}: {x.rules.join(', ')}. {x.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="flex flex-col gap-4 xl:flex-row">
        <div className="min-w-0 flex-1 overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-[560px] text-left text-[15px]">
            <thead className="bg-muted text-[13px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Date</th>
                {b.type.hasTopic ? <th className="px-3 py-2">Topic</th> : null}
                {slots.map((s) => (
                  <th key={s} className="px-3 py-2">
                    {b.type.slots > 1 ? `${b.type.name} ${s}` : b.type.name}
                  </th>
                ))}
                {hasKids ? <th className="px-3 py-2">Kids in care</th> : null}
              </tr>
            </thead>
            <tbody>
              {b.meetings.map((m, mi) => (
                <tr key={m.id} className={`border-t align-top ${m.skipped ? 'bg-muted/50 text-muted-foreground' : ''}`}>
                  <td className="whitespace-nowrap px-3 py-2 font-medium">
                    {fmtDay(m.startsAt)}
                    {m.skipped ? <div className="text-[13px] font-normal">{m.skipped}</div> : null}
                  </td>
                  {b.type.hasTopic ? (
                    <td className="px-3 py-2">
                      <TopicInput
                        scheduleKey={key}
                        meetingId={m.id}
                        title={m.title}
                        following={b.meetings
                          .slice(mi)
                          .filter((x) => !x.skipped)
                          .map((x) => x.id)}
                        onSaved={refresh}
                      />
                    </td>
                  ) : null}
                  {m.skipped
                    ? slots.map((s) => (
                        <td key={s} className="px-3 py-2">
                          -
                        </td>
                      ))
                    : m.cells.map((c) => (
                        <td key={c.slot} className="px-2 py-2">
                          <CellEditor scheduleKey={key} meetingId={m.id} cell={c} from={from} to={to} onChanged={refresh} />
                        </td>
                      ))}
                  {hasKids ? <td className="px-3 py-2 text-[14px]">{m.skipped ? '' : m.kidsInCare.join(', ') || '-'}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
          {b.meetings.length === 0 ? <p className="p-4 text-muted-foreground">No meetings in this range.</p> : null}
        </div>
        <aside className="w-full shrink-0 rounded-lg border bg-card p-3 xl:w-64">
          <h2 className="mb-2 text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">Roster and load</h2>
          {b.roster.map((r) => (
            <div key={r.id} className="flex items-center justify-between py-1 text-[14px]">
              <span>
                {r.name}
                {r.replied === false ? <span className="ml-1 text-muted-foreground">(no reply)</span> : null}
              </span>
              <span className="tabular text-muted-foreground">
                {r.load}
                {r.away ? ` · ${r.away} away` : ''}
              </span>
            </div>
          ))}
          {b.roster.length === 0 ? <p className="text-[14px] text-muted-foreground">Nobody on the roster yet.</p> : null}
        </aside>
      </div>
      <Dialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent
          title="Publish with rule breaks?"
          description={`${confirm} hard rules are broken in this draft. You can publish anyway.`}
        >
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              Go back
            </Button>
            <Button onClick={() => publish.mutate(true)}>Publish anyway</Button>
          </div>
        </DialogContent>
      </Dialog>
      <AskDialog open={asking} onClose={() => setAsking(false)} input={input} />
    </>
  );
}

function TopicInput(p: { scheduleKey: string; meetingId: string; title: string | null; following: string[]; onSaved: () => void }) {
  const [v, setV] = useState(p.title ?? '');
  const save = useMutation({
    mutationFn: (topics: { meetingId: string; title: string }[]) => client.setTopics({ scheduleKey: p.scheduleKey, topics }),
    onSuccess: p.onSaved,
    onError: (e) => toast(errMsg(e)),
  });
  return (
    <Input
      value={v}
      aria-label="Topic"
      placeholder="Topic"
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== (p.title ?? '') && save.mutate([{ meetingId: p.meetingId, title: v }])}
      onPaste={(e) => {
        const lines = e.clipboardData
          .getData('text')
          .split(/\r?\n/)
          .filter((l) => l.trim());
        if (lines.length < 2) return;
        e.preventDefault();
        save.mutate(lines.slice(0, p.following.length).map((title, i) => ({ meetingId: p.following[i] as string, title })));
      }}
    />
  );
}

function CellEditor(p: { scheduleKey: string; meetingId: string; cell: Cell; from: Date; to: Date; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const c = p.cell;
  const cands = useQuery({
    ...orpc.candidates.queryOptions({
      input: { scheduleKey: p.scheduleKey, from: p.from, to: p.to, meetingId: p.meetingId, slot: c.slot },
    }),
    enabled: open,
  });
  const [note, setNote] = useState(c.note ?? '');
  const set = useMutation({
    mutationFn: (v: { assigneeId: string | null; locked?: boolean; note?: string | null }) =>
      client.setCell({ scheduleKey: p.scheduleKey, meetingId: p.meetingId, slot: c.slot, ...v }),
    onSuccess: () => {
      p.onChanged();
      setOpen(false);
    },
    onError: (e) => toast(errMsg(e)),
  });
  const hard = c.warnings.some((w) => w.hard);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={`min-h-11 w-full min-w-28 rounded-md border px-2 py-1 text-left ${stateStyle[c.state] ?? ''} ${hard ? 'border-destructive' : ''}`}
        >
          <span className="flex items-center gap-1 font-medium">
            {c.name ?? 'Open'}
            {c.locked ? <Lock className="size-3" aria-label="Locked" /> : null}
            {c.changed ? <Badge variant="warning">new</Badge> : null}
          </span>
          {c.warnings.map((w) => (
            <span key={w.rule + w.message} className={`flex items-start gap-1 text-[12px] ${w.hard ? 'text-destructive' : 'text-warning'}`}>
              <AlertTriangle className="mt-0.5 size-3 shrink-0" /> {w.rule}
            </span>
          ))}
          {c.note ? <span className="block text-[12px] text-muted-foreground">{c.note}</span> : null}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-3">
        <div className="mb-2 max-h-64 overflow-y-auto">
          {cands.data?.map((x) => (
            <button
              key={x.assigneeId}
              type="button"
              className={`flex w-full items-start justify-between gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted ${x.current ? 'bg-muted' : ''}`}
              onClick={() => set.mutate({ assigneeId: x.assigneeId })}
            >
              <span>
                <span className="block font-medium">{x.name}</span>
                {x.warnings.map((w) => (
                  <span key={w.rule} className={`block text-[12px] ${w.hard ? 'text-destructive' : 'text-warning'}`}>
                    {w.rule}
                  </span>
                ))}
              </span>
              <span className="whitespace-nowrap text-[12px] text-muted-foreground">
                {x.available ? '' : 'away · '}
                {x.load} of ~{x.target}
              </span>
            </button>
          ))}
          {cands.isPending ? <p className="p-2 text-muted-foreground">Loading...</p> : null}
        </div>
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note" className="mb-2 min-h-16" />
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!c.assigneeId}
            onClick={() => set.mutate({ assigneeId: c.assigneeId, locked: !c.locked, note })}
          >
            {c.locked ? 'Unlock' : 'Lock'}
          </Button>
          <Button size="sm" variant="outline" disabled={!c.assigneeId} onClick={() => set.mutate({ assigneeId: c.assigneeId, note })}>
            Save note
          </Button>
          <Button size="sm" variant="ghost" onClick={() => set.mutate({ assigneeId: null })}>
            Clear
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function AskDialog(p: { open: boolean; onClose: () => void; input: { scheduleKey: string; from: Date; to: Date } }) {
  const [replyBy, setReplyBy] = useState('');
  const send = useMutation({
    mutationFn: () => client.availability.ask({ ...p.input, replyBy: replyBy ? new Date(`${replyBy}T23:59:00`) : null }),
    onSuccess: (r) => {
      toast(`Asked ${r.sent} people`);
      p.onClose();
    },
    onError: (e) => toast(errMsg(e)),
  });
  return (
    <Dialog open={p.open} onOpenChange={(o) => !o && p.onClose()}>
      <DialogContent
        title="Ask for availability"
        description="Everyone on the roster gets one email listing the dates in range, each with an 'I can not' link."
      >
        <label className="mb-3 block text-[14px]">
          Reply by
          <Input type="date" value={replyBy} onChange={(e) => setReplyBy(e.target.value)} />
        </label>
        <div className="flex justify-end">
          <Button onClick={() => send.mutate()} disabled={send.isPending}>
            Send
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
