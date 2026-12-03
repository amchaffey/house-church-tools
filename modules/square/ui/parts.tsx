import { useMutation, useNavigate, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { Button, Dialog, DialogContent, Input, Label, Select, cn } from '@hct/ui';
import { useState } from 'react';
import { STAGE_COLOR, orpc, stageTint } from './api.ts';

export function StageChip({ stage, name }: { stage: number; name?: string }) {
  return (
    <span
      className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[13px] font-semibold"
      style={{ background: stageTint(stage), color: STAGE_COLOR[stage - 1] }}
    >
      {name ?? `D${stage}`}
    </span>
  );
}

/** Small square with one stage lit: D1 top, D2 right, D3 bottom, D4 left. */
export function MiniSquare({ stage }: { stage: number }) {
  const cell = (n: number, area: string) => (
    <div
      key={n}
      className={cn('flex items-center justify-center rounded-sm text-[12px] font-semibold', area)}
      style={{
        background: n === stage ? STAGE_COLOR[n - 1] : stageTint(n),
        color: n === stage ? 'white' : STAGE_COLOR[n - 1],
        opacity: n === stage ? 1 : 0.55,
      }}
    >
      D{n}
    </div>
  );
  return (
    <div className="grid size-28 shrink-0 grid-cols-[1fr_1fr_1fr] grid-rows-[1fr_1fr_1fr] gap-1" role="img" aria-label={`Stage D${stage}`}>
      {cell(1, 'col-span-3 row-start-1')}
      {cell(4, 'col-start-1 row-start-2')}
      {cell(2, 'col-start-3 row-start-2')}
      {cell(3, 'col-span-3 row-start-3')}
    </div>
  );
}

/** Start a Square dialog. Disciple and skill may be prefilled (from Pipeline, from a person). */
export function StartDialog(props: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  discipleId?: string;
  skillRef?: { type: string; id: string };
  skillLabel?: string;
  onStarted?: (id: string) => void;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [disciple, setDisciple] = useState<string | undefined>(props.discipleId);
  const [q, setQ] = useState('');
  const [text, setText] = useState('');
  const [stage, setStage] = useState('1');
  const mine = useQuery({ ...orpc.disciples.queryOptions(), enabled: props.open && !props.discipleId });
  const found = useQuery({ ...orpc.search.queryOptions({ input: { q } }), enabled: props.open && !props.discipleId && q.length >= 2 });
  const prefilled = useQuery({
    ...orpc.person.queryOptions({ input: { personId: props.discipleId ?? '' } }),
    enabled: props.open && !!props.discipleId,
  });
  const stages = useQuery(orpc.settings.queryOptions());
  const start = useMutation({
    ...orpc.start.mutationOptions(),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: orpc.list.key() });
      qc.invalidateQueries({ queryKey: orpc.focusTrack.key() });
      props.onOpenChange(false);
      if (props.onStarted) props.onStarted(r.id);
      else navigate({ to: `/square/tracks/${r.id}` });
    },
  });
  const options = [...(mine.data ?? []), ...(found.data ?? [])].filter((p, i, a) => a.findIndex((x) => x.id === p.id) === i);
  const ready = !!disciple && (props.skillRef || text.trim());
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent title="Start a Square" description="Follow one disciple in one skill. Only you will see it.">
        <div className="flex flex-col gap-3">
          <div>
            <Label>Disciple</Label>
            {props.discipleId ? (
              <p className="py-2">{prefilled.data?.name ?? '…'}</p>
            ) : (
              <>
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" aria-label="Search people" />
                <div className="mt-1 flex max-h-40 flex-col overflow-y-auto">
                  {options.map((p) => (
                    <button
                      type="button"
                      key={p.id}
                      onClick={() => setDisciple(p.id)}
                      className={cn('h-10 rounded-md px-2 text-left hover:bg-muted', disciple === p.id && 'bg-muted font-medium')}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          <div>
            <Label>Skill</Label>
            {props.skillRef ? (
              <p className="py-2">{props.skillLabel?.split(' · ')[0] ?? 'Pipeline focus'}</p>
            ) : (
              <Input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="For example, sharing the gospel"
                aria-label="Skill"
              />
            )}
          </div>
          <div>
            <Label>Starting stage</Label>
            <Select
              aria-label="Starting stage"
              value={stage}
              onValueChange={setStage}
              options={(stages.data ?? []).map((s, i) => ({ value: String(i + 1), label: `${s.name} · ${s.posture}` }))}
            />
          </div>
          <Button
            disabled={!ready || start.isPending}
            onClick={() =>
              start.mutate({
                discipleId: disciple!,
                stage: Number(stage),
                ...(props.skillRef ? { skillRef: props.skillRef, skillLabel: props.skillLabel } : { skillText: text.trim() }),
              })
            }
          >
            Start
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
