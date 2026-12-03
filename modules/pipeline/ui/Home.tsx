import { Link, useMutation, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { Avatar, Badge, Button, Card, CardContent, Dialog, DialogContent, EmptyState, Input, PageHeader, Switch, toast } from '@hct/ui';
import { Lock, UserPlus, Users } from 'lucide-react';
import { useState } from 'react';
import { orpc } from './api.ts';

const VIA = { dgroup: 'D-Group', map: 'Ministry Map', hand: 'Added by you' } as const;

function AddDisciple() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const qc = useQueryClient();
  const found = useQuery({ ...orpc.search.queryOptions({ input: { q } }), enabled: q.length >= 2 });
  const add = useMutation({
    ...orpc.discipleAdd.mutationOptions(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: orpc.disciples.key() });
      setOpen(false);
      setQ('');
    },
  });
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <UserPlus /> Add disciple
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Add disciple" description="Find someone you disciple. Only you will see this.">
          <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" aria-label="Search people" />
          <div className="mt-3 flex flex-col">
            {found.data?.map((p) => (
              <button
                type="button"
                key={p.id}
                className="flex h-11 items-center gap-3 rounded-md px-2 text-left hover:bg-muted"
                onClick={() => add.mutate({ personId: p.id })}
              >
                <Avatar person={p} size={32} /> {p.name}
              </button>
            ))}
            {q.length >= 2 && found.data?.length === 0 ? <p className="text-muted-foreground">No one found.</p> : null}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function Home() {
  const qc = useQueryClient();
  const [showHidden, setShowHidden] = useState(false);
  const list = useQuery(orpc.disciples.queryOptions({ input: { hidden: showHidden } }));
  const done = () => qc.invalidateQueries({ queryKey: orpc.disciples.key() });
  const restore = useMutation({ ...orpc.discipleRestore.mutationOptions(), onSuccess: done });
  const readd = useMutation({ ...orpc.discipleAdd.mutationOptions(), onSuccess: done });
  const hide = useMutation({
    ...orpc.discipleHide.mutationOptions(),
    onSuccess: (_r, v) => {
      done();
      toast('Hidden from your list', { action: { label: 'Undo', onClick: () => restore.mutate(v) } });
    },
  });
  const remove = useMutation({
    ...orpc.discipleRemove.mutationOptions(),
    onSuccess: (_r, v) => {
      done();
      toast('Removed from your list', { action: { label: 'Undo', onClick: () => readd.mutate(v) } });
    },
  });
  return (
    <>
      <PageHeader title="My disciples" description="Only you can see this page and what you record here." action={<AddDisciple />} />
      <label className="mb-4 flex items-center gap-2 text-[15px]">
        <Switch checked={showHidden} onCheckedChange={setShowHidden} aria-label="Show hidden" /> Show hidden
      </label>
      {list.data?.length === 0 ? <EmptyState icon={Users} text="No disciples yet. Add someone you disciple to start." /> : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {list.data?.map((d) => (
          <Card key={d.person.id}>
            <CardContent className="pt-4 sm:pt-5">
              <Link to={`/pipeline/people/${d.person.id}`} className="flex items-center gap-3">
                <Avatar person={d.person} size={40} />
                <div className="min-w-0">
                  <div className="truncate font-semibold">{d.person.name}</div>
                  <div className="text-[13px] text-muted-foreground">{VIA[d.via]}</div>
                </div>
                <Lock className="ml-auto size-4 text-muted-foreground" aria-label="Private" />
              </Link>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {d.roles.map((r) => (
                  <Badge key={r} hue="indigo">
                    {r}
                  </Badge>
                ))}
                {d.roles.length === 0 ? <span className="text-[13px] text-muted-foreground">No active roles</span> : null}
              </div>
              <div className="mt-2 text-[13px] text-muted-foreground tabular">
                {d.focusCount} {d.focusCount === 1 ? 'focus' : 'focuses'}
                {d.lastNoteAt
                  ? ` · last note ${new Date(d.lastNoteAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
                  : ''}
              </div>
              <div className="mt-3">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    if (d.hidden) restore.mutate({ personId: d.person.id });
                    else (d.canRemove ? remove : hide).mutate({ personId: d.person.id });
                  }}
                >
                  {d.hidden ? 'Restore' : d.canRemove ? 'Remove' : 'Hide'}
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  );
}
