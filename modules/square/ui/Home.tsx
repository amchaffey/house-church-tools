import { Link, useQuery } from '@hct/kernel-sdk/client';
import { Button, PageHeader, Switch, cn } from '@hct/ui';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Plus } from 'lucide-react';
import { useState } from 'react';
import { STAGE_COLOR, orpc, stageTint } from './api.ts';
import { StartDialog } from './parts.tsx';

type Item = NonNullable<ReturnType<typeof useList>['data']>[number];
const useList = (includeLaunched: boolean) => useQuery(orpc.list.queryOptions({ input: { includeLaunched } }));

function Side({ stage, items, className }: { stage: number; items: Item[]; className?: string }) {
  const stages = useQuery(orpc.settings.queryOptions());
  const st = stages.data?.[stage - 1];
  return (
    <section
      className={cn('rounded-lg border p-3', className)}
      style={{ background: stageTint(stage), borderColor: STAGE_COLOR[stage - 1] }}
    >
      <h2 className="flex flex-wrap items-baseline gap-x-2 font-semibold" style={{ color: STAGE_COLOR[stage - 1] }}>
        {st?.name ?? `D${stage}`} <span className="text-[13px]">{st?.posture}</span>
      </h2>
      <p className="mb-2 text-[13px] text-muted-foreground">{st ? `${st.confidence}, ${st.competence.toLowerCase()}` : ''}</p>
      {stage === 2 ? (
        <p className="mb-2 rounded-md bg-card/70 p-2 text-[13px]">They need vision, time and grace. Draw closer; do not back off.</p>
      ) : null}
      <div className="flex flex-col gap-2">
        {items.map((t) => (
          <Link key={t.id} to={`/square/tracks/${t.id}`} className="block rounded-md border bg-card p-2.5 hover:shadow-hover">
            <div className="font-medium">{t.disciple}</div>
            <div className="text-[13px] text-muted-foreground">
              <span className={cn(t.skill.removed && 'line-through')}>{t.skill.label}</span>
              {' · '}
              <span className="tabular">
                {t.daysInStage} {t.daysInStage === 1 ? 'day' : 'days'}
              </span>
              {t.status === 'launched' ? ' · launched' : ''}
            </div>
          </Link>
        ))}
        {items.length === 0 ? <p className="text-[13px] text-muted-foreground">No one here.</p> : null}
      </div>
    </section>
  );
}

export function Home() {
  const [launched, setLaunched] = useState(false);
  const [start, setStart] = useState(false);
  const list = useList(launched);
  const at = (n: number) => (list.data ?? []).filter((t) => t.stage === n);
  return (
    <>
      <PageHeader
        title="My squares"
        description="Only you can see these tracks."
        action={
          <Button onClick={() => setStart(true)}>
            <Plus /> Start a Square
          </Button>
        }
      />
      <label className="mb-4 flex items-center gap-2 text-[15px]">
        <Switch checked={launched} onCheckedChange={setLaunched} aria-label="Include launched" /> Include launched
      </label>
      <div className="grid gap-3 md:grid-cols-3 md:grid-rows-[auto_auto_auto]">
        <Side stage={1} items={at(1)} className="md:col-span-3 md:row-start-1" />
        <Side stage={4} items={at(4)} className="md:col-start-1 md:row-start-2" />
        <div className="hidden items-center justify-center gap-2 md:col-start-2 md:row-start-2 md:flex" aria-hidden>
          <ArrowRight className="size-5 text-muted-foreground" />
          <ArrowDown className="size-5 text-muted-foreground" />
          <ArrowLeft className="size-5 text-muted-foreground" />
          <ArrowUp className="size-5 text-muted-foreground" />
        </div>
        <Side stage={2} items={at(2)} className="md:col-start-3 md:row-start-2" />
        <Side stage={3} items={at(3)} className="md:col-span-3 md:row-start-3" />
      </div>
      <p className="mt-3 hidden text-[13px] text-muted-foreground md:block">Stages run clockwise: D1, D2, D3, D4, then launch.</p>
      <StartDialog open={start} onOpenChange={setStart} />
    </>
  );
}
