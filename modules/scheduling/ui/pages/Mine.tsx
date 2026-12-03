import { useMutation, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { Badge, Button, Card, CardContent, EmptyState, PageHeader, Switch, toast } from '@hct/ui';
import { CalendarCheck } from 'lucide-react';
import { client, errMsg, orpc } from '../api.ts';

export function AssignmentsPage() {
  const qc = useQueryClient();
  const q = useQuery(orpc.assignments.mine.queryOptions());
  const cant = useMutation({
    mutationFn: (assignmentId: string) => client.assignments.cantMakeIt({ assignmentId }),
    onSuccess: () => {
      toast('Done. The coordinator has been told.');
      qc.invalidateQueries({ queryKey: orpc.assignments.mine.key() });
    },
    onError: (e) => toast(errMsg(e)),
  });
  return (
    <>
      <PageHeader title="My assignments" description="Your upcoming turns across every schedule." />
      {q.data?.length === 0 ? <EmptyState icon={CalendarCheck} text="Nothing assigned to you yet." /> : null}
      <div className="flex flex-col gap-2">
        {q.data?.map((a) => (
          <Card key={a.id}>
            <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-4 sm:pt-5">
              <div>
                <div className="flex items-center gap-2 font-medium">
                  {a.day}
                  <Badge hue={a.hue}>{a.schedule}</Badge>
                  {a.forHousehold ? <Badge variant="outline">Your household</Badge> : null}
                </div>
                <div className="text-[14px] text-muted-foreground">{[a.title, a.location, a.note].filter(Boolean).join(' · ')}</div>
              </div>
              <Button variant="outline" disabled={cant.isPending} onClick={() => cant.mutate(a.id)}>
                Can't make it
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  );
}

export function AvailabilityPage() {
  const qc = useQueryClient();
  const q = useQuery(orpc.availability.mine.queryOptions());
  const refresh = () => qc.invalidateQueries({ queryKey: orpc.availability.mine.key() });
  const away = useMutation({ mutationFn: (v: { meetingId: string; away: boolean }) => client.availability.setAway(v), onSuccess: refresh });
  const hh = useMutation({
    mutationFn: (v: { meetingId: string; away: boolean }) => client.availability.setHouseholdAway(v),
    onSuccess: refresh,
  });
  const d = q.data;
  return (
    <>
      <PageHeader title="My availability" description="Switch on the nights you are away. Coordinators will not schedule you then." />
      {d?.open.map((r) => (
        <Card key={r.id} className="mb-3 border-primary/40">
          <CardContent className="flex flex-wrap items-center justify-between gap-2 pt-4 sm:pt-5">
            <div>
              <div className="font-medium">{r.schedule}: coordinator asked for your availability</div>
              {r.replyBy ? (
                <div className="text-[14px] text-muted-foreground">Reply by {new Date(r.replyBy).toLocaleDateString()}</div>
              ) : null}
            </div>
            <a href={r.url} className="text-primary">
              Reply
            </a>
          </CardContent>
        </Card>
      ))}
      <div className="rounded-lg border bg-card">
        {d?.meetings.map((m) => (
          <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 last:border-0">
            <div>
              <div className="font-medium">{m.day}</div>
              {m.title ? <div className="text-[14px] text-muted-foreground">{m.title}</div> : null}
            </div>
            <div className="flex items-center gap-5">
              <label className="flex items-center gap-2 text-[14px]">
                I'm away
                <Switch checked={m.away} onCheckedChange={(v) => away.mutate({ meetingId: m.id, away: v })} />
              </label>
              {d.household ? (
                <label className="flex items-center gap-2 text-[14px]">
                  We can't {d.household.label.replace(/ing$/, '')}
                  <Switch checked={m.householdAway} onCheckedChange={(v) => hh.mutate({ meetingId: m.id, away: v })} />
                </label>
              ) : null}
            </div>
          </div>
        ))}
        {d?.meetings.length === 0 ? <EmptyState text="No upcoming meetings." /> : null}
      </div>
      <ChildrenInCare />
    </>
  );
}

function ChildrenInCare() {
  const qc = useQueryClient();
  const q = useQuery(orpc.childCare.list.queryOptions({ input: { all: false } }));
  const set = useMutation({
    mutationFn: (v: { personId: string; on: boolean }) => client.childCare.set(v),
    onSuccess: () => qc.invalidateQueries({ queryKey: orpc.childCare.list.key() }),
  });
  if (!q.data?.length) return null;
  return (
    <div className="mt-8">
      <h2 className="mb-1 text-lg font-semibold">Children in childcare</h2>
      <p className="mb-3 text-[14px] text-muted-foreground">
        Children 12 and under are in care only when this is on. It decides which nights need a parent working.
      </p>
      <div className="rounded-lg border bg-card">
        {q.data.map((k) => (
          <div key={k.personId} className="flex items-center justify-between border-b px-4 py-3 last:border-0">
            <span>
              {k.name} <span className="text-muted-foreground">({k.age})</span>
            </span>
            <Switch
              checked={k.inCare}
              onCheckedChange={(v) => set.mutate({ personId: k.personId, on: v })}
              aria-label={`${k.name} in childcare`}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
