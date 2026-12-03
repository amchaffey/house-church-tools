import { useMutation, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { Button, Input, Label, PageHeader, Textarea, toast } from '@hct/ui';
import { useEffect, useState } from 'react';
import { orpc } from './api.ts';
import { StageChip } from './parts.tsx';

export function Settings() {
  const qc = useQueryClient();
  const q = useQuery(orpc.settings.queryOptions());
  const [stages, setStages] = useState<NonNullable<typeof q.data>>([]);
  useEffect(() => {
    if (q.data) setStages(q.data);
  }, [q.data]);
  const save = useMutation({
    ...orpc.settingsSet.mutationOptions(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: orpc.settings.key() });
      toast('Saved');
    },
    onError: (e) => toast(e.message),
  });
  const set = (i: number, k: string, v: string) => setStages((s) => s.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  return (
    <>
      <PageHeader title="Stage text" description="What each stage is called and what the disciple-maker is told to do." />
      <div className="grid gap-4 lg:grid-cols-2">
        {stages.map((s, i) => (
          <section key={i} className="flex flex-col gap-2 rounded-lg border bg-card p-4">
            <StageChip stage={i + 1} name={`Stage ${i + 1}`} />
            {(['name', 'confidence', 'competence', 'posture'] as const).map((k) => (
              <div key={k}>
                <Label className="capitalize">{k === 'posture' ? 'Maker posture' : k}</Label>
                <Input value={s[k]} onChange={(e) => set(i, k, e.target.value)} />
              </div>
            ))}
            <div>
              <Label>Guidance</Label>
              <Textarea value={s.guidance} onChange={(e) => set(i, 'guidance', e.target.value)} />
            </div>
          </section>
        ))}
      </div>
      <Button className="mt-4" disabled={save.isPending} onClick={() => save.mutate({ stages })}>
        Save
      </Button>
    </>
  );
}
