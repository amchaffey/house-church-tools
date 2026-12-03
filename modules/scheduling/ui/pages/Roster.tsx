import { Link, useMutation, useParams, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { Button, Input, PageHeader, Switch, toast } from '@hct/ui';
import { useState } from 'react';
import { client, errMsg, orpc } from '../api.ts';

export function RosterPage() {
  const { key } = useParams() as { key: string };
  const qc = useQueryClient();
  const q = useQuery(orpc.board.queryOptions({ input: { scheduleKey: key } }));
  const [search, setSearch] = useState('');
  const opts = useQuery(orpc.roster.options.queryOptions({ input: { scheduleKey: key, q: search } }));
  const refresh = () => {
    qc.invalidateQueries({ queryKey: orpc.board.key() });
    qc.invalidateQueries({ queryKey: orpc.roster.options.key() });
  };
  const add = useMutation({
    mutationFn: (assigneeId: string) => client.roster.add({ scheduleKey: key, assigneeId }),
    onSuccess: refresh,
    onError: (e) => toast(errMsg(e)),
  });
  const remove = useMutation({
    mutationFn: (assigneeId: string) => client.roster.remove({ scheduleKey: key, assigneeId }),
    onSuccess: refresh,
  });
  const b = q.data;
  const f = b?.forecast;
  return (
    <>
      <PageHeader
        title={`${b?.type.name ?? ''} roster`}
        description="Who can be scheduled. No tiers or weights: turns spread evenly."
        action={
          <Link to={`/scheduling/board/${key}`} className="text-primary">
            Back to the board
          </Link>
        }
      />
      {f && f.rosterSize > 0 ? (
        <div className="mb-4 rounded-lg border bg-card p-4 text-[15px]">
          <strong>Forecast.</strong> {f.rosterSize} on the roster, {f.slots} per night: about every {f.everyWeeks} weeks each.
          {b?.type.key === 'childcare' && f.parents > 0
            ? ` ${f.parents} are parents of a child in care and must cover every night with one parent: about every ${f.parentEveryWeeks} weeks each, others about every ${f.othersEveryWeeks ?? '-'} weeks.`
            : ''}
        </div>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border bg-card">
          {b?.roster.map((r) => (
            <div key={r.id} className="flex items-center justify-between border-b px-4 py-2 last:border-0">
              <span>
                {r.name}
                {r.isParent ? ' (parent)' : ''}
              </span>
              <Button variant="ghost" size="sm" onClick={() => remove.mutate(r.id)}>
                Remove
              </Button>
            </div>
          ))}
          {b?.roster.length === 0 ? <p className="p-4 text-muted-foreground">Nobody yet.</p> : null}
        </div>
        <div className="rounded-lg border bg-card p-3">
          <Input placeholder="Search to add" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search to add" />
          <div className="mt-2 max-h-80 overflow-y-auto">
            {opts.data?.map((o) => (
              <button
                key={o.id}
                type="button"
                className="block w-full rounded-md px-2 py-2 text-left hover:bg-muted"
                onClick={() => add.mutate(o.id)}
              >
                + {o.name}
              </button>
            ))}
          </div>
        </div>
      </div>
      {key === 'childcare' ? <KidsInCare /> : null}
    </>
  );
}

function KidsInCare() {
  const qc = useQueryClient();
  const q = useQuery(orpc.childCare.list.queryOptions({ input: { all: true } }));
  const set = useMutation({
    mutationFn: (v: { personId: string; on: boolean }) => client.childCare.set(v),
    onSuccess: () => qc.invalidateQueries({ queryKey: orpc.childCare.list.key() }),
  });
  return (
    <div className="mt-8">
      <h2 className="mb-1 text-lg font-semibold">Kids in care</h2>
      <p className="mb-3 text-[14px] text-muted-foreground">Children 12 and under. Only those switched on count for the parent rule.</p>
      <div className="rounded-lg border bg-card">
        {q.data?.map((k) => (
          <div key={k.personId} className="flex items-center justify-between border-b px-4 py-2 last:border-0">
            <span>
              {k.name}{' '}
              <span className="text-muted-foreground">
                ({k.age}, {k.household})
              </span>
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
