import { personRef, ref } from '@hct/contracts';
import { Link, Slot, useMutation, useParams, useQuery, useQueryClient, useSearch } from '@hct/kernel-sdk/client';
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Sheet,
  SheetContent,
  Switch,
  Textarea,
  cn,
  toast,
} from '@hct/ui';
import { ArrowLeft, Flag, Lock, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { orpc } from './api.ts';
import { detailFollowupProps, visibleStructure } from './lib.ts';

const fmt = (d: Date | string) => new Date(d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

function FocusSheet({ focusId, personId, onClose }: { focusId: string; personId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery(orpc.focusGet.queryOptions({ input: { focusId } }));
  const [body, setBody] = useState('');
  const [milestone, setMilestone] = useState(false);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: orpc.focusGet.key() });
    qc.invalidateQueries({ queryKey: orpc.grid.key() });
  };
  const add = useMutation({
    ...orpc.noteAdd.mutationOptions(),
    onSuccess: () => {
      setBody('');
      setMilestone(false);
      refresh();
    },
  });
  const remove = useMutation({
    ...orpc.focusRemove.mutationOptions(),
    onSuccess: () => {
      refresh();
      toast('Focus archived. Its notes are kept.');
      onClose();
    },
  });
  const f = q.data;
  const detail = f ? detailFollowupProps(f) : null;
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent title={f ? `${f.label} · ${f.person.name}` : 'Focus'} description={f?.help ?? 'Notes only you can see'}>
        {f ? (
          <div className="flex flex-col gap-4">
            {detail ? <Slot name="pipeline.focus.added.followups" props={detail} /> : null}
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                add.mutate({ focusId, body, milestone });
              }}
            >
              <Textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="Add a note on progress" aria-label="Note" />
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 text-[15px]">
                  <Checkbox checked={milestone} onCheckedChange={(c) => setMilestone(c === true)} /> Milestone
                </label>
                <Button type="submit" disabled={!body.trim() || add.isPending}>
                  Add note
                </Button>
              </div>
            </form>
            <ol className="flex flex-col gap-2">
              {f.notes.map((n) => (
                <li key={n.id} className={cn('rounded-md border p-3', n.milestone && 'border-[var(--hue-indigo)] bg-hue-indigo-tint')}>
                  <div className="flex items-center gap-2 text-[13px] text-muted-foreground tabular">
                    {n.milestone ? <Flag className="size-3.5 text-hue-indigo" /> : null}
                    {fmt(n.at)}
                    {n.milestone ? <Badge hue="indigo">Milestone</Badge> : null}
                  </div>
                  <p className="mt-1 whitespace-pre-wrap">{n.body}</p>
                </li>
              ))}
              {f.notes.length === 0 ? <li className="text-muted-foreground">No notes yet.</li> : null}
            </ol>
            <Button variant="outline" className="self-start" onClick={() => remove.mutate({ focusId })}>
              Remove focus
            </Button>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

export function PersonGrid() {
  const { personId } = useParams() as { personId: string };
  const search = useSearch();
  const qc = useQueryClient();
  const tpl = useQuery(orpc.template.queryOptions());
  const grid = useQuery(orpc.grid.queryOptions({ input: { personId } }));
  const [openFocus, setOpenFocus] = useState<string | null>(typeof search.focus === 'string' ? search.focus : null);
  const [prompt, setPrompt] = useState<{ focusId: string; label: string } | null>(null);
  const [tab, setTab] = useState(0);
  const refresh = () => qc.invalidateQueries({ queryKey: orpc.grid.key() });
  const setRole = useMutation({ ...orpc.roleSet.mutationOptions(), onSuccess: refresh });
  const addFocus = useMutation({
    ...orpc.focusAdd.mutationOptions(),
    onSuccess: (r) => {
      refresh();
      if (r.offersSquare && r.created) setPrompt({ focusId: r.focusId, label: r.label });
    },
  });

  if (!tpl.data || !grid.data) return <p className="text-muted-foreground">Loading…</p>;
  const roles = new Map(grid.data.roles.map((r) => [r.optionId, r]));
  const focuses = grid.data.focuses;
  const used = new Set([...grid.data.roles.filter((r) => r.active).map((r) => r.optionId), ...focuses.map((f) => f.optionId)]);
  const { levels, columns } = visibleStructure(tpl.data, used);
  const shown = [...levels].reverse(); // bottom to top: the top level is the last one
  const tabLevel = Math.min(tab, shown.length - 1);

  return (
    <>
      <Link to="/pipeline" className="mb-2 inline-flex items-center gap-1 text-[15px] text-muted-foreground">
        <ArrowLeft className="size-4" /> My disciples
      </Link>
      <div className="mb-4 flex items-center gap-2">
        <h1 className="text-[24px] leading-[30px]">{grid.data.person.name}</h1>
        <Lock className="size-4 text-muted-foreground" aria-label="Private to you" />
      </div>

      <div className="mb-3 flex gap-1 overflow-x-auto md:hidden" role="tablist" aria-label="Levels">
        {shown.map((l, i) => (
          <button
            key={l.id}
            type="button"
            role="tab"
            aria-selected={i === tabLevel}
            onClick={() => setTab(i)}
            className={cn('h-11 shrink-0 rounded-md border px-3 text-[15px]', i === tabLevel ? 'bg-muted font-medium' : 'bg-card')}
          >
            {l.name}
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-4">
        {shown.map((l, i) => (
          <section key={l.id} className={cn('rounded-lg border bg-card', i === tabLevel ? 'block' : 'hidden md:block')}>
            <h2 className="border-b px-4 py-3 text-base font-semibold">{l.name}</h2>
            <div className="grid gap-4 p-4 md:grid-cols-2 xl:grid-cols-4">
              {columns.map((c) => {
                const opts = tpl.data.options.filter((o) => o.levelId === l.id && o.columnId === c.id);
                const live = opts.filter((o) => !o.archivedAt);
                return (
                  <div key={c.id} className="min-w-0">
                    <h3 className="mb-2 text-[13px] font-semibold tracking-wide text-muted-foreground uppercase">{c.name}</h3>
                    {c.kind === 'role' ? (
                      <ul className="flex flex-col gap-1">
                        {opts
                          .filter((o) => !o.archivedAt || roles.get(o.id)?.active)
                          .map((o) => {
                            const on = roles.get(o.id)?.active ?? false;
                            return (
                              <li key={o.id} className="flex min-h-11 items-center justify-between gap-2">
                                <span>{o.label}</span>
                                <Switch
                                  aria-label={`${o.label} active`}
                                  checked={on}
                                  onCheckedChange={(active) => setRole.mutate({ personId, optionId: o.id, active })}
                                />
                              </li>
                            );
                          })}
                      </ul>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {focuses
                          .filter((f) => opts.some((o) => o.id === f.optionId))
                          .map((f) => {
                            const o = opts.find((x) => x.id === f.optionId)!;
                            return (
                              <button
                                type="button"
                                key={f.id}
                                onClick={() => setOpenFocus(f.id)}
                                className="inline-flex min-h-8 items-center gap-1 rounded-full bg-hue-indigo-tint px-3 text-[13px] font-medium text-hue-indigo"
                              >
                                {o.label}
                                {f.noteCount > 0 ? <span className="tabular opacity-70">· {f.noteCount}</span> : null}
                              </button>
                            );
                          })}
                        {(() => {
                          const remaining = live.filter((o) => !focuses.some((f) => f.optionId === o.id));
                          if (!remaining.length) return null;
                          return (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button size="sm" variant="outline">
                                  <Plus /> Add
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="start">
                                {remaining.map((o) => (
                                  <DropdownMenuItem key={o.id} onSelect={() => addFocus.mutate({ personId, optionId: o.id })}>
                                    {o.label}
                                  </DropdownMenuItem>
                                ))}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      {openFocus ? <FocusSheet focusId={openFocus} personId={personId} onClose={() => setOpenFocus(null)} /> : null}
      <Dialog open={!!prompt} onOpenChange={(o) => !o && setPrompt(null)}>
        <DialogContent title={prompt?.label ?? ''} description="Added to the grid.">
          {prompt ? (
            <div className="flex flex-col gap-3">
              <Slot
                name="pipeline.focus.added.followups"
                props={{ person: personRef(personId), focus: ref('pipeline.focus', prompt.focusId), label: prompt.label, mode: 'added' }}
              />
              <Button variant="ghost" className="self-end" onClick={() => setPrompt(null)}>
                <X /> Close
              </Button>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
