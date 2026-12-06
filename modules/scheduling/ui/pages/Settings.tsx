import { useMutation, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { Button, Checkbox, Input, Label, PageHeader, Select, Switch, toast } from '@hct/ui';
import { type ReactNode, useState } from 'react';
import { type ConstraintSpec, constraintLabels, constraintParams } from '../../shared/index.ts';
import { client, errMsg, orpc } from '../api.ts';

const HUES = ['slate', 'teal', 'indigo', 'plum', 'gold', 'brick', 'olive', 'violet', 'rose', 'tomato', 'blue', 'stone', 'pine', 'cyan'];

type Params = Record<string, unknown>;
const num = (v: unknown, d: number) => (typeof v === 'number' ? v : d);
const NumberField = (p: { label: string; value: number; onChange: (n: number) => void }) => (
  <label className="flex items-center gap-2 text-[14px]">
    {p.label}
    <Input type="number" className="h-9 w-20" value={p.value} onChange={(e) => p.onChange(Number(e.target.value))} />
  </label>
);

/** Small parameter forms, one per constraint plugin, next to its Zod schema in shared/constraints.ts. */
const forms: Record<string, (p: { params: Params; set: (v: Params) => void; types: { key: string; name: string }[] }) => ReactNode> = {
  notAssignedIn: ({ params, set, types }) => {
    const sel = (params.schedules as string[] | undefined) ?? [];
    return (
      <div className="flex flex-wrap gap-3">
        {types.map((t) => (
          <label key={t.key} className="flex items-center gap-1 text-[14px]">
            <Checkbox
              checked={sel.includes(t.key)}
              onCheckedChange={(v) => set({ schedules: v === true ? [...sel, t.key] : sel.filter((s) => s !== t.key) })}
            />
            {t.name}
          </label>
        ))}
      </div>
    );
  },
  pairing: ({ params, set }) => (
    <div className="flex flex-wrap items-center gap-3">
      <Select
        className="w-56"
        value={(params.rule as string) ?? 'sameGender'}
        onValueChange={(rule) => set({ ...params, rule })}
        options={[
          { value: 'sameGender', label: 'Same gender' },
          { value: 'differentHouseholds', label: 'Different households' },
        ]}
      />
      <Select
        className="w-28"
        value={(params.strength as string) ?? 'hard'}
        onValueChange={(strength) => set({ ...params, strength })}
        options={[
          { value: 'hard', label: 'Hard' },
          { value: 'soft', label: 'Soft' },
        ]}
      />
    </div>
  ),
  fairLoad: ({ params, set }) => (
    <NumberField label="Window (weeks)" value={num(params.windowWeeks, 26)} onChange={(windowWeeks) => set({ ...params, windowWeeks })} />
  ),
  spreadOut: ({ params, set }) => (
    <NumberField label="Weeks apart" value={num(params.weeks, 4)} onChange={(weeks) => set({ ...params, weeks })} />
  ),
};

export function SettingsPage() {
  const qc = useQueryClient();
  const types = useQuery(orpc.types.queryOptions());
  const kinds = useQuery(orpc.admin.kinds.queryOptions());
  const [sel, setSel] = useState<string | null>(null);
  const [name, setName] = useState('');
  const create = useMutation({
    mutationFn: () => client.admin.createType({ name, assigneeKind: 'person' }),
    onSuccess: (r) => {
      setName('');
      setSel(r.key);
      qc.invalidateQueries({ queryKey: orpc.types.key() });
    },
    onError: (e) => toast(errMsg(e)),
  });
  const key = sel ?? types.data?.[0]?.key ?? null;
  return (
    <>
      <PageHeader
        title="Schedule types"
        description="Each schedule type gets its own board, emails and calendar line automatically. To add one, enter a name and select Add."
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {types.data?.map((t) => (
          <Button key={t.key} variant={t.key === key ? 'default' : 'outline'} size="sm" onClick={() => setSel(t.key)}>
            {t.name}
          </Button>
        ))}
        <Input className="h-9 w-44" placeholder="New schedule name" value={name} onChange={(e) => setName(e.target.value)} />
        <Button size="sm" variant="secondary" disabled={!name} onClick={() => create.mutate()}>
          Add
        </Button>
      </div>
      {key ? <TypeForm key={key} scheduleKey={key} kinds={kinds.data ?? []} allTypes={types.data ?? []} /> : null}
    </>
  );
}

function TypeForm({
  scheduleKey,
  kinds,
  allTypes,
}: {
  scheduleKey: string;
  kinds: { key: string; label: string }[];
  allTypes: { key: string; name: string }[];
}) {
  const qc = useQueryClient();
  const board = useQuery(orpc.board.queryOptions({ input: { scheduleKey } }));
  const coords = useQuery(orpc.admin.coordinators.queryOptions({ input: { scheduleKey } }));
  const t = board.data?.type;
  if (!t) return <div className="h-40 animate-pulse rounded-lg bg-muted" />;
  return (
    <Fields
      t={t}
      kinds={kinds}
      allTypes={allTypes}
      coordinators={coords.data ?? []}
      onSaved={() => qc.invalidateQueries({ queryKey: orpc.board.key() })}
    />
  );
}

function Fields({
  t,
  kinds,
  allTypes,
  coordinators,
  onSaved,
}: {
  t: NonNullable<ReturnType<typeof useQuery<Awaited<ReturnType<typeof client.board>>>>['data']>['type'];
  kinds: { key: string; label: string }[];
  allTypes: { key: string; name: string }[];
  coordinators: string[];
  onSaved: () => void;
}) {
  const [f, setF] = useState({
    name: t.name,
    slots: t.slots,
    skipKinds: t.skipKinds,
    setsLocation: t.setsLocation,
    hasTopic: t.hasTopic,
    hue: t.hue,
    fragmentLabel: t.fragmentLabel,
    fragmentOrder: t.fragmentOrder,
  });
  const [cons, setCons] = useState<ConstraintSpec[]>(t.constraints);
  const [add, setAdd] = useState('');
  const save = useMutation({
    mutationFn: () => client.admin.saveType({ key: t.key, assigneeKind: t.assigneeKind, constraints: cons, ...f }),
    onSuccess: () => {
      toast('Saved');
      onSaved();
    },
    onError: (e) => toast(errMsg(e)),
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  return (
    <form
      className="flex max-w-2xl flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label>Name</Label>
          <Input value={f.name} onChange={(e) => set('name', e.target.value)} />
        </div>
        <div>
          <Label>Slots per meeting</Label>
          <Input type="number" min={1} value={f.slots} onChange={(e) => set('slots', Number(e.target.value))} />
        </div>
        <div>
          <Label>Line label (Meetings page, calendar)</Label>
          <Input value={f.fragmentLabel} onChange={(e) => set('fragmentLabel', e.target.value)} />
        </div>
        <div>
          <Label>Line order</Label>
          <Input type="number" value={f.fragmentOrder} onChange={(e) => set('fragmentOrder', Number(e.target.value))} />
        </div>
        <div>
          <Label>Color</Label>
          <Select value={f.hue} onValueChange={(v) => set('hue', v)} options={HUES.map((h) => ({ value: h, label: h }))} />
        </div>
        <div className="flex flex-col justify-end gap-2 text-[15px]">
          <label className="flex items-center gap-2">
            <Switch checked={f.setsLocation} onCheckedChange={(v) => set('setsLocation', v)} /> Sets the meeting location
          </label>
          <label className="flex items-center gap-2">
            <Switch checked={f.hasTopic} onCheckedChange={(v) => set('hasTopic', v)} /> Has a topic column
          </label>
        </div>
      </div>
      <fieldset>
        <legend className="mb-1 text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">
          Meeting kinds skipped by default
        </legend>
        <div className="flex flex-wrap gap-4">
          {kinds.map((k) => (
            <label key={k.key} className="flex items-center gap-2 text-[15px]">
              <Checkbox
                checked={f.skipKinds.includes(k.key)}
                onCheckedChange={(v) => set('skipKinds', v === true ? [...f.skipKinds, k.key] : f.skipKinds.filter((s) => s !== k.key))}
              />
              {k.label}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1 text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">Rules</legend>
        <div className="flex flex-col gap-2">
          {cons.map((c, i) => {
            const meta = constraintLabels[c.plugin as keyof typeof constraintLabels];
            const Form = forms[c.plugin];
            return (
              <div key={`${c.plugin}${i}`} className="rounded-lg border bg-card p-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-medium">{meta?.name ?? c.plugin}</div>
                    <div className="text-[13px] text-muted-foreground">{meta?.hint}</div>
                  </div>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setCons(cons.filter((_, j) => j !== i))}>
                    Remove
                  </Button>
                </div>
                {Form ? (
                  <div className="mt-2">
                    {Form({
                      params: c.params as Params,
                      set: (p) => setCons(cons.map((x, j) => (j === i ? { ...x, params: p } : x))),
                      types: allTypes.filter((x) => x.key !== t.key),
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
          <div className="flex gap-2">
            <Select
              className="w-64"
              value={add}
              onValueChange={setAdd}
              placeholder="Add a rule"
              options={Object.keys(constraintParams).map((k) => ({
                value: k,
                label: constraintLabels[k as keyof typeof constraintLabels].name,
              }))}
            />
            <Button
              type="button"
              variant="outline"
              disabled={!add}
              onClick={() => {
                setCons([...cons, { plugin: add, params: constraintParams[add as keyof typeof constraintParams].parse({}) as Params }]);
                setAdd('');
              }}
            >
              Add rule
            </Button>
          </div>
        </div>
      </fieldset>
      <p className="text-[14px] text-muted-foreground">
        Coordinators: {coordinators.join(', ') || 'none yet. Grant "Coordinate a schedule" scoped to this schedule in Admin.'}
      </p>
      <Button type="submit" disabled={save.isPending} className="self-start">
        Save
      </Button>
    </form>
  );
}
