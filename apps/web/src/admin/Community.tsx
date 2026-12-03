import { Button, Input, Label, PageHeader, Select, Switch, toast } from '@hct/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { kernel } from '../lib.ts';
import { AdminFrame, Card, errText } from './common.tsx';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const zones = (): string[] => {
  try {
    return (Intl as unknown as { supportedValuesOrder?: never; supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone');
  } catch {
    return ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles'];
  }
};

export function Community() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['community'], queryFn: () => kernel.community.get() });
  const c = q.data;
  const [f, setF] = useState({
    name: '',
    timezone: 'America/Chicago',
    meetingWeekday: 5,
    everyNWeeks: 1,
    startTime: '18:30',
    endTime: '21:30',
    patternStart: '',
    patternEnd: '',
  });
  useEffect(() => {
    if (c)
      setF({
        name: c.name,
        timezone: c.timezone,
        meetingWeekday: c.meetingWeekday,
        everyNWeeks: c.everyNWeeks,
        startTime: c.startTime,
        endTime: c.endTime,
        patternStart: c.patternStart ?? '',
        patternEnd: c.patternEnd ?? '',
      });
  }, [c]);
  const update = useMutation({
    mutationFn: (v: Parameters<typeof kernel.community.update>[0]) => kernel.community.update(v),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['community'] });
      qc.invalidateQueries({ queryKey: ['me'] });
      toast('Saved');
    },
    onError: (e) => toast(errText(e)),
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  if (!c)
    return (
      <AdminFrame>
        <div className="h-40 animate-pulse rounded-lg border bg-card" role="status" aria-label="Loading" />
      </AdminFrame>
    );
  const tzs = [...new Set([f.timezone, ...zones()])];
  return (
    <AdminFrame>
      <PageHeader title="Community" description="Your house church's name, when it meets and how the dashboard looks." />
      <div className="grid gap-4 min-[900px]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card title="House church">
          <form
            className="grid gap-4 p-4 pt-2 sm:p-5 sm:pt-2"
            onSubmit={(e) => {
              e.preventDefault();
              update.mutate({
                name: f.name,
                timezone: f.timezone,
                meetingWeekday: f.meetingWeekday,
                everyNWeeks: f.everyNWeeks,
                startTime: f.startTime,
                endTime: f.endTime,
                patternStart: f.patternStart || null,
                patternEnd: f.patternEnd || null,
              });
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="c-name">Name</Label>
              <Input id="c-name" required value={f.name} onChange={(e) => set('name', e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label>Meets on</Label>
                <Select
                  aria-label="Meets on"
                  value={String(f.meetingWeekday)}
                  onValueChange={(v) => set('meetingWeekday', Number(v))}
                  options={DAYS.map((d, i) => ({ value: String(i), label: d }))}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>Every</Label>
                <Select
                  aria-label="Every"
                  value={String(f.everyNWeeks)}
                  onValueChange={(v) => set('everyNWeeks', Number(v))}
                  options={[1, 2, 3, 4].map((n) => ({ value: String(n), label: n === 1 ? '1 week' : `${n} weeks` }))}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="c-start">Starts</Label>
                <Input id="c-start" type="time" required value={f.startTime} onChange={(e) => set('startTime', e.target.value)} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="c-end">Ends</Label>
                <Input id="c-end" type="time" required value={f.endTime} onChange={(e) => set('endTime', e.target.value)} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="c-from">Pattern starts</Label>
                <Input id="c-from" type="date" value={f.patternStart} onChange={(e) => set('patternStart', e.target.value)} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="c-to">Pattern ends</Label>
                <Input id="c-to" type="date" value={f.patternEnd} onChange={(e) => set('patternEnd', e.target.value)} />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Time zone</Label>
              <Select
                aria-label="Time zone"
                value={f.timezone}
                onValueChange={(v) => set('timezone', v)}
                options={tzs.map((z) => ({ value: z, label: z }))}
              />
            </div>
            <p className="text-[13px] text-muted-foreground">
              Meetings are created about 26 weeks ahead from this pattern. Cancel or change one meeting from its own page. Leave the dates
              empty to repeat with no end.
            </p>
            <div>
              <Button type="submit" disabled={update.isPending}>
                Save
              </Button>
            </div>
          </form>
        </Card>
        <Card title="Appearance" className="self-start">
          <div className="grid gap-4 p-4 pt-2 sm:p-5 sm:pt-2">
            <div className="flex flex-wrap items-center gap-3">
              <span className="min-w-[180px] flex-1 text-[13px] text-muted-foreground">
                The dashboard background is stained glass drawn in code from the tool colors, in the style of our church's windows. Pattern{' '}
                {c.glassSeed}.
              </span>
              <Button variant="outline" size="sm" onClick={() => update.mutate({ glassSeed: Math.floor(Math.random() * 99991) + 1 })}>
                <RefreshCw /> New pattern
              </Button>
            </div>
            <label className="flex items-start gap-3">
              <Switch
                checked={c.glassEnabled}
                onCheckedChange={(v) => update.mutate({ glassEnabled: v })}
                aria-label="Stained-glass background"
                className="mt-0.5"
              />
              <span>
                Show the stained-glass background
                <span className="block text-[13px] text-muted-foreground">
                  Light shines through it: it follows your mouse, otherwise crosses the screen like the sun (moon in dark mode). Off
                  automatically for people who ask their device for reduced motion.
                </span>
              </span>
            </label>
          </div>
        </Card>
      </div>
    </AdminFrame>
  );
}
