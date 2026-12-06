import { defineModuleUi, useMutation, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { createModuleApi, useSearch } from '@hct/kernel-sdk/client';
import { Badge, Button, Card, CardContent, Input, Label, PageHeader, Select, Switch, Textarea, toast } from '@hct/ui';
import { Calendar, ArrowDown, ArrowUp } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CalendarSettings } from '../shared/index.ts';
import type { router } from '../server/router.ts';

const { client, orpc } = createModuleApi<typeof router>('calendar');
const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');
const when = (d: Date | string, tz?: string) =>
  new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    ...(tz ? { timeZone: tz } : {}),
  }).format(new Date(d));

function CalendarPage() {
  const qc = useQueryClient();
  const q = useQuery(orpc.status.queryOptions());
  const preview = useQuery(orpc.preview.queryOptions());
  const cals = useQuery({ ...orpc.calendars.list.queryOptions(), enabled: q.data?.connected === true, retry: false });
  const refresh = () => qc.invalidateQueries();
  const connect = useMutation({
    mutationFn: () => client.oauth.start(),
    onSuccess: (r) => {
      window.location.href = r.url;
    },
    onError: (e) => toast(errMsg(e)),
  });
  const disconnect = useMutation({ mutationFn: () => client.oauth.disconnect(), onSuccess: refresh });
  const trial = useMutation({
    mutationFn: () => client.calendars.createTrial(),
    onSuccess: () => {
      toast('Trial calendar created');
      refresh();
    },
    onError: (e) => toast(errMsg(e)),
  });
  const sync = useMutation({
    mutationFn: () => client.syncNow(),
    onSuccess: (r) => {
      toast(
        r.status === 'held'
          ? `Develop mode: ${r.held} writes held in the outbox`
          : `Synced: ${r.created} created, ${r.updated} updated, ${r.deleted} deleted, ${r.unchanged} unchanged${r.errors.length ? `, ${r.errors.length} errors` : ''}`,
      );
      refresh();
    },
    onError: (e) => toast(errMsg(e)),
  });
  const d = q.data;
  if (!d) return <div className="h-40 animate-pulse rounded-lg bg-muted" />;
  const last = d.lastSync;
  const calOptions = (cals.data ?? []).map((c) => ({ value: c.id, label: c.name }));
  return (
    <>
      <PageHeader
        title="Calendar"
        description="The app keeps one Google Calendar event for each meeting."
        action={
          <Button onClick={() => sync.mutate()} disabled={sync.isPending}>
            Sync now
          </Button>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2 text-[14px] text-muted-foreground">
        <Badge variant={d.mode === 'develop' ? 'default' : d.mode === 'test' ? 'warning' : 'success'}>
          {d.mode === 'develop'
            ? 'Develop: changes to Google are held, not sent'
            : d.mode === 'test'
              ? 'Test: trial calendar only'
              : 'Live'}
        </Badge>
        {last ? (
          <span>
            Last sync {when(last.at)}: {last.status}
          </span>
        ) : (
          <span>Never synced</span>
        )}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardContent className="pt-4 sm:pt-5">
            <h2 className="mb-2 text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">Google account</h2>
            {d.connected ? (
              <div className="flex items-center justify-between gap-2">
                <span>
                  Connected as <strong>{d.email}</strong>
                </span>
                <Button variant="ghost" size="sm" onClick={() => disconnect.mutate()}>
                  Disconnect
                </Button>
              </div>
            ) : d.configured ? (
              <div>
                <p className="mb-2 text-[14px] text-muted-foreground">
                  Sign in with the church Google account once. Google will show an "unverified app" warning, which is expected. Set the
                  Google Cloud app to In production, or the connection stops working after 7 days.
                </p>
                <Button onClick={() => connect.mutate()}>Connect Google account</Button>
              </div>
            ) : (
              <p className="text-[14px]">
                Google OAuth is not set up on the server yet: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (redirect URI /calendar/oauth).
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4 sm:pt-5">
            <h2 className="mb-2 text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">Next five events</h2>
            {preview.data?.events.length === 0 ? <p className="text-muted-foreground">No upcoming meetings.</p> : null}
            {preview.data?.events.map((e) => (
              <div key={e.key} className="mb-3 border-b pb-2 last:border-0">
                <div className="font-medium">
                  {e.title} <span className="font-normal text-muted-foreground">{when(e.start, preview.data?.tz)}</span>
                </div>
                {e.location ? <div className="text-[14px]">{e.location}</div> : null}
                {e.description ? (
                  <pre className="whitespace-pre-wrap font-sans text-[14px] text-muted-foreground">{e.description}</pre>
                ) : null}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
      <SettingsForm
        settings={d.settings}
        calOptions={calOptions}
        fragmentKeys={preview.data?.fragmentKeys ?? []}
        connected={d.connected}
        onCreateTrial={() => trial.mutate()}
        onSaved={refresh}
      />
    </>
  );
}

function SettingsForm({
  settings,
  calOptions,
  fragmentKeys,
  connected,
  onCreateTrial,
  onSaved,
}: {
  settings: CalendarSettings;
  calOptions: { value: string; label: string }[];
  fragmentKeys: string[];
  connected: boolean;
  onCreateTrial: () => void;
  onSaved: () => void;
}) {
  const [s, setS] = useState(settings);
  useEffect(() => setS(settings), [settings]);
  const save = useMutation({
    mutationFn: () => client.settings.save(s),
    onSuccess: () => {
      toast('Saved');
      onSaved();
    },
    onError: (e) => toast(errMsg(e)),
  });
  const frags = [...s.fragments, ...fragmentKeys.filter((k) => !s.fragments.some((f) => f.key === k)).map((key) => ({ key, on: true }))];
  const move = (i: number, d: number) => {
    const a = [...frags];
    const [x] = a.splice(i, 1);
    a.splice(i + d, 0, x as never);
    setS({ ...s, fragments: a });
  };
  return (
    <div className="mt-6 max-w-2xl">
      <h2 className="mb-3 text-lg font-semibold">Settings</h2>
      <div className="flex flex-col gap-4">
        <div>
          <Label>Target calendar (house church meetings)</Label>
          <Select
            value={s.targetCalendarId ?? undefined}
            onValueChange={(v) => setS({ ...s, targetCalendarId: v })}
            placeholder="Use the trial calendar"
            options={calOptions}
            disabled={!connected}
          />
        </div>
        <div>
          <Label>Trial calendar</Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="flex-1">
              <Select
                value={s.trialCalendarId ?? undefined}
                onValueChange={(v) => setS({ ...s, trialCalendarId: v })}
                placeholder="Choose"
                options={calOptions}
                disabled={!connected}
              />
            </div>
            <Button className="self-start" variant="outline" disabled={!connected} onClick={onCreateTrial}>
              Create "House Church (trial)"
            </Button>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label>Weeks ahead</Label>
            <Input type="number" min={1} value={s.weeksAhead} onChange={(e) => setS({ ...s, weeksAhead: Number(e.target.value) })} />
          </div>
          <div>
            <Label>Event title</Label>
            <Input value={s.title} onChange={(e) => setS({ ...s, title: e.target.value })} />
          </div>
        </div>
        <label className="flex items-center gap-2">
          <Switch checked={s.titleRule === 'meeting'} onCheckedChange={(v) => setS({ ...s, titleRule: v ? 'meeting' : 'always' })} /> Use
          the meeting's own title when it has one
        </label>
        <fieldset>
          <legend className="mb-1 text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">
            Description lines, in order
          </legend>
          {frags.map((f, i) => (
            <div key={f.key} className="flex items-center gap-2 border-b py-1.5">
              <Switch
                checked={f.on}
                onCheckedChange={(v) => setS({ ...s, fragments: frags.map((x) => (x.key === f.key ? { ...x, on: v } : x)) })}
                aria-label={`Show ${f.key}`}
              />
              <span className="flex-1 uppercase">{f.key}</span>
              <Button size="icon" variant="ghost" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUp className="size-4" />
              </Button>
              <Button size="icon" variant="ghost" aria-label="Move down" disabled={i === frags.length - 1} onClick={() => move(i, 1)}>
                <ArrowDown className="size-4" />
              </Button>
            </div>
          ))}
        </fieldset>
        <div>
          <Label>Trial address list (in Test mode, only these addresses are invited; one per line)</Label>
          <Textarea
            value={s.trialAddresses.join('\n')}
            onChange={(e) => setS({ ...s, trialAddresses: e.target.value.split(/\s+/).filter(Boolean) })}
          />
        </div>
        <p className="text-[14px] text-muted-foreground">
          Edits made in Google are overwritten the next time that meeting changes in the app. The app never touches events it did not write.
        </p>
        <Button className="self-start" onClick={() => save.mutate()} disabled={save.isPending}>
          Save settings
        </Button>
      </div>
    </div>
  );
}

/** Google redirects here after the admin approves: /calendar/oauth?code=...&state=... */
function OAuthPage() {
  const search = useSearch();
  const [msg, setMsg] = useState('Connecting...');
  useEffect(() => {
    const code = search.code as string | undefined;
    const state = search.state as string | undefined;
    if (!code || !state) return setMsg((search.error as string | undefined) ?? 'Nothing to connect.');
    client.oauth.finish({ code, state }).then(
      (r) => setMsg(`Connected as ${r.email}.`),
      (e) => setMsg(errMsg(e)),
    );
  }, [search.code, search.state, search.error]);
  return (
    <>
      <PageHeader title="Google account" />
      <p>{msg}</p>
      <a href="/calendar" className="text-primary">
        Back to Calendar
      </a>
    </>
  );
}

export default defineModuleUi({
  help: import.meta.glob<{ html: string }>('./help/*.md', { import: 'default' }),
  tile: { hue: 'blue', icon: Calendar, label: 'Calendar' },
  routes: [
    { path: '/', component: CalendarPage, permission: 'calendar.manage' },
    { path: '/oauth', component: OAuthPage, permission: 'calendar.manage' },
  ],
});
