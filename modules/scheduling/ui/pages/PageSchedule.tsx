import { type PageItemProps, useMutation, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { Badge, Button, EmptyState, toast } from '@hct/ui';
import { errMsg, orpc, client } from '../api.ts';

/** `schedule` bubble: the next meetings with teaching, host, worship and childcare. Your own turns say "You". */
export function SchedulePage({ item, slug }: PageItemProps) {
  const qc = useQueryClient();
  const input = { slug, itemId: item.id };
  const q = useQuery(orpc.page.get.queryOptions({ input }));
  const cant = useMutation({
    mutationFn: (assignmentId: string) => client.page.cantMakeIt({ ...input, assignmentId }),
    onSuccess: () => {
      toast('Done. The coordinator has been told.');
      qc.invalidateQueries({ queryKey: orpc.page.key() });
    },
    onError: (e) => toast(errMsg(e)),
  });
  if (q.isPending) return <div className="h-40 animate-pulse rounded-lg border bg-card" role="status" aria-label="Loading" />;
  if (q.isError) return <EmptyState text="The schedule is not available right now." />;
  const { meetings, canRelease } = q.data;
  if (meetings.length === 0) return <EmptyState text="No upcoming meetings." />;
  return (
    <div className="flex flex-col gap-3">
      {meetings.map((m) => (
        <section key={m.id} className="rounded-lg border bg-card p-4 shadow-sm">
          <h2 className="text-[16px] font-semibold">{m.day}</h2>
          {m.title ? <p className="text-[14px] text-muted-foreground">{m.title}</p> : null}
          <dl className="mt-3 grid gap-2.5">
            {m.rows.map((r) => (
              <div key={r.key} className="grid grid-cols-[6.5rem_1fr] items-start gap-3 text-[15px]">
                <dt className="pt-0.5 text-[13px] font-semibold tracking-wide text-muted-foreground uppercase">{r.label}</dt>
                <dd className="flex flex-col gap-1.5">
                  {r.slots.length === 0 ? <span className="text-muted-foreground">Not scheduled yet</span> : null}
                  {r.slots.map((s) => (
                    <span key={`${s.name}-${s.assignmentId ?? ''}`} className="flex flex-wrap items-center gap-2">
                      <span className={s.you ? 'font-semibold' : ''}>{s.name}</span>
                      {s.you ? <Badge hue="brick">You</Badge> : null}
                      {s.assignmentId && canRelease ? (
                        <Button variant="outline" size="sm" disabled={cant.isPending} onClick={() => cant.mutate(s.assignmentId as string)}>
                          Can't make it
                        </Button>
                      ) : null}
                    </span>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

/** The button's second line. */
export function ScheduleStatus({ item, slug }: PageItemProps) {
  const q = useQuery(orpc.page.status.queryOptions({ input: { slug, itemId: item.id } }));
  return <>{q.data?.line ?? item.subtitle ?? ''}</>;
}
