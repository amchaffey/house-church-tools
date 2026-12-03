import { useQuery } from '@hct/kernel-sdk/client';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, PageHeader, Select, Switch, UiLink, toast } from '@hct/ui';
import { useEffect, useState } from 'react';
import { ALL_DAYS, WEEKDAY_LABELS, type ReminderInput } from '../shared/index.ts';
import { client, fmtWhen, orpc, useRefresh } from './api.ts';

const COUNT_OPTIONS = [
  { value: 'all', label: 'Everyone on my list' },
  ...Array.from({ length: 20 }, (_, i) => i + 1).map((n) => ({
    value: String(n),
    label: `${n} ${n === 1 ? 'person' : 'people'} per email`,
  })),
];

export function Settings() {
  const refresh = useRefresh();
  const saved = useQuery(orpc.reminder.queryOptions());
  const [form, setForm] = useState<ReminderInput | null>(null);
  useEffect(() => {
    if (saved.data && !form) {
      const { weekdays, sendTime, perEmail, paused } = saved.data;
      setForm({ weekdays, sendTime, perEmail, paused });
    }
  }, [saved.data, form]);
  const preview = useQuery({
    ...orpc.preview.queryOptions({ input: form ?? { weekdays: ALL_DAYS, sendTime: '07:30', perEmail: 3, paused: false } }),
    enabled: !!form,
  });
  if (!form || !saved.data) return null;
  const tz = saved.data.timezone;
  const set = (patch: Partial<ReminderInput>) => setForm({ ...form, ...patch });

  async function save() {
    await client.saveReminder(form as ReminderInput);
    toast('Reminder settings saved');
    refresh();
  }

  return (
    <>
      <PageHeader title="Reminder settings" description="Get an email with the next few people on your list." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardContent className="flex flex-col gap-5 pt-4 sm:pt-5">
            <div>
              <Label>Days</Label>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {WEEKDAY_LABELS.map((w, i) => {
                  const on = (form.weekdays & (1 << i)) !== 0;
                  return (
                    <button
                      key={w}
                      type="button"
                      aria-pressed={on}
                      onClick={() => set({ weekdays: form.weekdays ^ (1 << i) })}
                      className={`h-11 min-w-12 rounded-md border px-3 text-[14px] font-medium ${on ? 'border-transparent bg-hue-gold-tint text-hue-gold' : 'bg-card text-muted-foreground'}`}
                    >
                      {w}
                    </button>
                  );
                })}
              </div>
              <Button variant="link" className="px-0" onClick={() => set({ weekdays: ALL_DAYS })}>
                Daily
              </Button>
            </div>
            <div className="max-w-48">
              <Label htmlFor="send-time">Time of day</Label>
              <Input
                id="send-time"
                type="time"
                value={form.sendTime}
                onChange={(e) => e.target.value && set({ sendTime: e.target.value })}
              />
              <p className="mt-1 text-[12px] text-muted-foreground">Time zone: {tz.replace('_', ' ')}</p>
            </div>
            <div className="max-w-72">
              <Label>People per email</Label>
              <Select
                aria-label="People per email"
                value={form.perEmail == null ? 'all' : String(form.perEmail)}
                onValueChange={(v) => set({ perEmail: v === 'all' ? null : Number(v) })}
                options={COUNT_OPTIONS}
              />
              <p className="mt-1 text-[12px] text-muted-foreground">The people you prayed for least recently come first.</p>
            </div>
            <div className="flex items-center justify-between gap-4 rounded-md border p-3">
              <div>
                <div className="text-[15px] font-medium">Pause reminders</div>
                <div className="text-[13px] text-muted-foreground">Your schedule is kept.</div>
              </div>
              <Switch checked={form.paused} onCheckedChange={(paused) => set({ paused })} aria-label="Pause reminders" />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" asChild>
                <UiLink to="/prayer">Back</UiLink>
              </Button>
              <Button onClick={save} disabled={form.weekdays === 0}>
                Save
              </Button>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-[15px]">Your next four emails</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {form.paused ? <p className="text-muted-foreground">Reminders are paused.</p> : null}
            {form.weekdays === 0 ? <p className="text-muted-foreground">Select at least one day.</p> : null}
            {!form.paused && preview.data?.length === 0 && form.weekdays !== 0 ? (
              <p className="text-muted-foreground">Your list is empty, so nothing would be sent.</p>
            ) : null}
            {preview.data?.map((b) => (
              <div key={b.at.toISOString()} className="border-b pb-3 last:border-0 last:pb-0">
                <div className="text-[13px] font-medium text-muted-foreground">{fmtWhen(b.at, tz)}</div>
                <div className="text-[15px]">{b.people.map((p) => p.name).join(', ') || 'Nobody'}</div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
