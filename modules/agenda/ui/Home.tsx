import { Link, useQuery } from '@hct/kernel-sdk/client';
import { Button, Card, CardContent, EmptyState, PageHeader } from '@hct/ui';
import { ClipboardList } from 'lucide-react';
import { useState } from 'react';
import { orpc } from './api.ts';
import { type ItemView, ItemRowCard, ItemSheet } from './ItemSheet.tsx';
import { PhaseBadge, fmtDate, fmtDay, fmtTime, todayIn } from './lib.tsx';
import { ScheduleSheet } from './ScheduleSheet.tsx';

type MCard = NonNullable<ReturnType<typeof useHome>['data']>['next'];
const useHome = () => useQuery(orpc.meeting.home.queryOptions());

function primary(c: NonNullable<MCard>, viewer: { lead: boolean; manage: boolean }) {
  const base = `/agenda/meetings/${c.id}`;
  switch (c.phase) {
    case 'inbox':
      return { label: 'Add a topic', to: base };
    case 'picking':
      return c.iPicked ? { label: 'Add a topic', to: base } : { label: 'Pick your top three', to: `${base}?pick=1` };
    case 'finalizing':
      return viewer.manage ? { label: 'Finalize the agenda', to: `${base}/finalize` } : { label: 'Add a topic', to: base };
    case 'published':
      return viewer.lead ? { label: 'Start meeting', to: `${base}/run` } : { label: 'Read the agenda', to: `${base}?tab=agenda` };
    case 'in_progress':
      return viewer.lead ? { label: 'Open the meeting', to: `${base}/run` } : { label: 'Read the agenda', to: `${base}?tab=agenda` };
    default:
      return { label: 'Open', to: base };
  }
}

const HELP = [
  'Anyone invited adds topics to the inbox. Select Me too instead of retyping someone else’s topic.',
  'About two weeks before, everyone picks their top three. The pick count ranks the list for the shepherds.',
  'The shepherds finalize the agenda and publish it. Everyone invited gets an email.',
  'At the meeting the note taker works through the seven steps and turns note lines into outbox items.',
  'Open outbox items roll forward to every later meeting. You get reminders for your own items.',
];

export function Home() {
  const q = useHome();
  const [sched, setSched] = useState(false);
  const [help, setHelp] = useState(false);
  const [sel, setSel] = useState<ItemView | null>(null);
  const mine = useQuery(orpc.item.list.queryOptions({ input: { scope: 'mine', status: 'open' } }));
  const d = q.data;
  const tz = d?.tz ?? 'America/Chicago';
  const next = d?.next;
  const act = next && d ? primary(next, d.viewer) : null;
  return (
    <>
      <PageHeader
        title="Agenda"
        description="Leader meetings: inbox, agenda, notes and outbox"
        action={
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setHelp((h) => !h)}>
              How this works
            </Button>
            {d?.viewer.manage ? <Button onClick={() => setSched(true)}>Schedule a meeting</Button> : null}
          </div>
        }
      />
      {help ? (
        <Card className="mb-4">
          <CardContent className="pt-4 sm:pt-5">
            <ol className="list-decimal space-y-1 pl-5 text-[14px]">
              {HELP.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ol>
          </CardContent>
        </Card>
      ) : null}
      {q.isSuccess && !next ? (
        <EmptyState
          icon={ClipboardList}
          text={d?.viewer.manage ? 'No meeting is scheduled. Select Schedule a meeting.' : 'No upcoming meeting.'}
        />
      ) : null}
      {next && act ? (
        <Card className="mb-6">
          <CardContent className="flex flex-col gap-3 pt-4 sm:pt-5">
            <div className="flex flex-wrap items-center gap-2">
              <PhaseBadge phase={next.phase} />
              <span className="text-[13px] text-muted-foreground">
                {next.invitedCount} invited · {next.inviteeLabels.join(', ')}
              </span>
            </div>
            <Link to={`/agenda/meetings/${next.id}`} className="text-xl font-semibold">
              {next.title}
            </Link>
            <div className="text-[14px] text-muted-foreground">
              {fmtDate(next.startsAt, tz)} · {fmtTime(next.startsAt, tz)}
              {next.place ? ` · ${next.place}` : ''}
            </div>
            <div className="grid gap-2 text-[14px] sm:grid-cols-4">
              <div>
                <b>Inbox</b>
                <br />
                {next.topicCount} topics, {next.highlightCount} highlights
              </div>
              <div>
                <b>Top three</b>
                <br />
                Due {fmtDay(next.picksDueOn)} · {next.pickedCount} of {next.invitedCount} picked
              </div>
              <div>
                <b>Agenda</b>
                <br />
                Shepherds, {fmtDay(next.finalizeDueOn)}
              </div>
              <div>
                <b>Meeting</b>
                <br />
                {fmtDate(next.startsAt, tz)}
              </div>
            </div>
            <div>
              <Link to={act.to}>
                <Button>{act.label}</Button>
              </Link>
            </div>
          </CardContent>
        </Card>
      ) : null}
      <section className="mb-6">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-base font-semibold">My outbox</h2>
          <Link to="/agenda/outbox" className="text-[14px] text-primary">
            All outbox
          </Link>
        </div>
        {mine.data?.length === 0 ? <p className="text-[14px] text-muted-foreground">You have no open items.</p> : null}
        <div className="flex flex-col gap-2">
          {mine.data?.slice(0, 6).map((i) => (
            <ItemRowCard key={i.id} item={i} tz={tz} today={todayIn(tz)} onOpen={setSel} />
          ))}
        </div>
      </section>
      {d?.upcoming.length ? (
        <section className="mb-6">
          <h2 className="mb-2 text-base font-semibold">Upcoming</h2>
          <div className="flex flex-col gap-2">
            {d.upcoming.map((m) => (
              <Link key={m.id} to={`/agenda/meetings/${m.id}`} className="flex items-center justify-between rounded-lg border bg-card p-3">
                <span>
                  <b>{m.title}</b>
                  <br />
                  <span className="text-[13px] text-muted-foreground">
                    {fmtDate(m.startsAt, tz)} · {m.invitedCount} invited
                  </span>
                </span>
                <PhaseBadge phase={m.phase} />
              </Link>
            ))}
          </div>
        </section>
      ) : null}
      {d?.past.length ? (
        <section className="mb-6">
          <h2 className="mb-2 text-base font-semibold">Past meetings</h2>
          <div className="flex flex-col gap-2">
            {d.past.map((m) => (
              <Link key={m.id} to={`/agenda/meetings/${m.id}`} className="flex items-center justify-between rounded-lg border bg-card p-3">
                <span>
                  <b>{m.title}</b>
                  <br />
                  <span className="text-[13px] text-muted-foreground">
                    {fmtDate(m.startsAt, tz)} · {m.outboxCount} outbox items
                  </span>
                </span>
                <PhaseBadge phase={m.phase} />
              </Link>
            ))}
          </div>
        </section>
      ) : null}
      <ItemSheet item={sel} onClose={() => setSel(null)} tz={tz} isLead={!!d?.viewer.lead} isManage={!!d?.viewer.manage} />
      <ScheduleSheet open={sched} onOpenChange={setSched} tz={tz} />
    </>
  );
}
