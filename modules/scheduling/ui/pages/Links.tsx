import type { LinkPageProps } from '@hct/kernel-sdk/client';
import { useMutation, useQuery } from '@hct/kernel-sdk/client';
import { Button, Card, CardContent, Checkbox } from '@hct/ui';
import { type ReactNode, useEffect, useState } from 'react';
import { client, errMsg, orpc } from '../api.ts';

const Shell = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="mx-auto flex min-h-screen max-w-md items-center px-4">
    <Card className="w-full">
      <CardContent className="pt-6">
        <h1 className="mb-3 text-2xl font-semibold">{title}</h1>
        {children}
      </CardContent>
    </Card>
  </div>
);

export function CantMakeItPage(_: LinkPageProps) {
  const q = useQuery(orpc.link.cantMakeItInfo.queryOptions());
  const go = useMutation({ mutationFn: () => client.link.cantMakeIt() });
  if (q.isPending) return <Shell title="One moment">Loading...</Shell>;
  if (!q.data?.found) return <Shell title="Already handled">This assignment is no longer on the schedule.</Shell>;
  if (go.isSuccess) return <Shell title="Done">The coordinator has been told and the slot is open again. Thank you.</Shell>;
  if (q.data.past) return <Shell title="Too late">That meeting has already started.</Shell>;
  return (
    <Shell title="Can't make it?">
      <p className="mb-4">
        You will be taken off {q.data.schedule} on {q.data.day}, and the coordinator will find someone else.
      </p>
      {go.isError ? <p className="mb-2 text-destructive">{errMsg(go.error)}</p> : null}
      <Button onClick={() => go.mutate()} disabled={go.isPending} className="w-full">
        Confirm: I can't make it
      </Button>
    </Shell>
  );
}

export function AvailabilityLinkPage(_: LinkPageProps) {
  const q = useQuery(orpc.link.availabilityInfo.queryOptions());
  const [off, setOff] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (q.data?.ok) setOff(new Set(q.data.meetings.filter((m) => m.unavailable).map((m) => m.id)));
  }, [q.data]);
  const save = useMutation({ mutationFn: () => client.link.availabilitySubmit({ unavailableMeetingIds: [...off] }) });
  if (q.isPending) return <Shell title="One moment">Loading...</Shell>;
  if (!q.data?.ok) return <Shell title="Not available">This request is not open to you.</Shell>;
  if (save.isSuccess) return <Shell title="Thank you">Your answer is saved. You can reopen the email link to change it.</Shell>;
  return (
    <Shell title={`${q.data.schedule}: when can you serve?`}>
      <p className="mb-3 text-[14px] text-muted-foreground">Select the nights you cannot serve.</p>
      <div className="mb-4 flex flex-col gap-2">
        {q.data.meetings.map((m) => (
          <label key={m.id} className="flex items-center gap-3 rounded-md border px-3 py-2">
            <Checkbox
              checked={off.has(m.id)}
              onCheckedChange={(v) =>
                setOff((s) => {
                  const n = new Set(s);
                  if (v === true) n.add(m.id);
                  else n.delete(m.id);
                  return n;
                })
              }
            />
            <span>{m.day}</span>
          </label>
        ))}
      </div>
      {save.isError ? <p className="mb-2 text-destructive">{errMsg(save.error)}</p> : null}
      <Button className="w-full" onClick={() => save.mutate()} disabled={save.isPending}>
        Save
      </Button>
    </Shell>
  );
}
