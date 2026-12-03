import { Link, useMutation, useParams, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { Button, Dialog, DialogContent, Textarea, cn, toast } from '@hct/ui';
import { ArrowLeft, ArrowRight, Lock } from 'lucide-react';
import { useState } from 'react';
import { orpc } from './api.ts';
import { MiniSquare, StageChip } from './parts.tsx';

const fmt = (d: Date | string) => new Date(d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

export function TrackPage() {
  const { id } = useParams() as { id: string };
  const qc = useQueryClient();
  const t = useQuery(orpc.get.queryOptions({ input: { id } }));
  const stages = useQuery(orpc.settings.queryOptions());
  const [ask, setAsk] = useState<'back' | 'advance' | null>(null);
  const [note, setNote] = useState('');
  const [text, setText] = useState('');
  const refresh = () => {
    qc.invalidateQueries({ queryKey: orpc.get.key() });
    qc.invalidateQueries({ queryKey: orpc.list.key() });
  };
  const move = useMutation({
    ...orpc.move.mutationOptions(),
    onSuccess: (r) => {
      refresh();
      setAsk(null);
      setNote('');
      if (r.status === 'launched') toast('Launched. Well done.');
    },
    onError: (e) => toast(e.message),
  });
  const addNote = useMutation({
    ...orpc.noteAdd.mutationOptions(),
    onSuccess: () => {
      setText('');
      refresh();
    },
  });
  if (!t.data || !stages.data) return <p className="text-muted-foreground">Loading…</p>;
  const d = t.data;
  const st = stages.data[d.stage - 1]!;
  const active = d.status === 'active';
  const launching = ask === 'advance' && d.stage === 4;
  return (
    <>
      <Link to="/square" className="mb-2 inline-flex items-center gap-1 text-[15px] text-muted-foreground">
        <ArrowLeft className="size-4" /> My squares
      </Link>
      <div className="mb-4 flex items-center gap-2">
        <h1 className="text-[24px] leading-[30px]">{d.disciple}</h1>
        <Lock className="size-4 text-muted-foreground" aria-label="Private to you" />
      </div>
      <div className="flex flex-col gap-5 sm:flex-row">
        <MiniSquare stage={d.stage} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <StageChip stage={d.stage} name={st.name} />
            <span className="font-semibold">Your job: {st.posture}</span>
            {d.status !== 'active' ? <span className="text-muted-foreground">({d.status})</span> : null}
          </div>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {st.confidence}, {st.competence.toLowerCase()} · <span className="tabular">{d.daysInStage}</span> days in this stage
          </p>
          <p className="mt-3">{st.guidance}</p>
          <p className="mt-3 text-[15px]">
            Skill:{' '}
            {d.skill.href && !d.skill.removed ? (
              <Link to={d.skill.href} className="font-medium text-primary underline-offset-4 hover:underline">
                {d.skill.label}
              </Link>
            ) : (
              <span className={cn('font-medium', d.skill.removed && 'line-through')}>{d.skill.label}</span>
            )}
            {d.skill.removed ? <span className="text-[13px] text-muted-foreground"> (removed from the Pipeline)</span> : null}
          </p>
          {active ? (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="outline" disabled={d.stage === 1} onClick={() => setAsk('back')}>
                <ArrowLeft /> Back
              </Button>
              <Button onClick={() => setAsk('advance')}>
                {d.stage === 4 ? 'Launched?' : 'Advance'} <ArrowRight />
              </Button>
            </div>
          ) : null}
        </div>
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <section>
          <h2 className="mb-2 text-base font-semibold">Timeline</h2>
          <ol className="flex flex-col gap-2">
            {d.changes.map((c) => (
              <li key={c.id} className="rounded-md border bg-card p-3">
                <div className="flex items-center gap-2 text-[13px] text-muted-foreground tabular">
                  {fmt(c.at)} ·{' '}
                  {c.fromStage === null ? (
                    <>
                      Started at <StageChip stage={c.toStage} />
                    </>
                  ) : (
                    <>
                      <StageChip stage={c.fromStage} /> to <StageChip stage={c.toStage} />
                    </>
                  )}
                </div>
                {c.note ? <p className="mt-1">{c.note}</p> : null}
              </li>
            ))}
          </ol>
        </section>
        <section>
          <h2 className="mb-2 text-base font-semibold">Notes</h2>
          <form
            className="mb-3 flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              addNote.mutate({ id, body: text });
            }}
          >
            <Textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a note" aria-label="Note" />
            <Button type="submit" className="self-end" disabled={!text.trim() || addNote.isPending}>
              Add note
            </Button>
          </form>
          <ol className="flex flex-col gap-2">
            {d.notes.map((n) => (
              <li key={n.id} className="rounded-md border bg-card p-3">
                <div className="text-[13px] text-muted-foreground tabular">{fmt(n.at)}</div>
                <p className="mt-1 whitespace-pre-wrap">{n.body}</p>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <Dialog open={!!ask} onOpenChange={(o) => !o && setAsk(null)}>
        <DialogContent
          title={launching ? 'Launched?' : ask === 'back' ? 'Move back a stage' : 'Advance a stage'}
          description={launching ? 'This closes the track as launched.' : 'Add a note if it helps you remember why.'}
        >
          <div className="flex flex-col gap-3">
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" aria-label="Note" />
            <Button
              disabled={move.isPending}
              onClick={() =>
                ask && move.mutate({ id, fromStage: d.stage, direction: ask, note: note || undefined, launched: launching || undefined })
              }
            >
              {launching ? 'Yes, they launched' : ask === 'back' ? 'Move back' : 'Advance'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
