import { useQuery } from '@hct/kernel-sdk/client';
import { Button, Card, CardContent, Input, Label, PageHeader, toast } from '@hct/ui';
import { useEffect, useState } from 'react';
import type { AgendaSettings } from '../shared/index.ts';
import { client, orpc } from './api.ts';
import { useRefresh } from './lib.tsx';

export function SettingsPage() {
  const q = useQuery(orpc.meeting.settings.get.queryOptions());
  const refresh = useRefresh();
  const [s, setS] = useState<AgendaSettings | null>(null);
  useEffect(() => {
    if (q.data) setS(q.data);
  }, [q.data]);
  if (!s) return null;
  const num = (k: 'picksOffsetDays' | 'finalizeOffsetDays' | 'digestLimitDays', label: string) => (
    <div>
      <Label htmlFor={k}>{label}</Label>
      <Input id={k} type="number" min={0} value={s[k]} onChange={(e) => setS({ ...s, [k]: Number(e.target.value) })} />
    </div>
  );
  return (
    <>
      <PageHeader title="Agenda settings" description="Defaults for new meetings. Email timing and wording are in Admin › Emails." />
      <Card>
        <CardContent className="flex max-w-md flex-col gap-4 pt-4 sm:pt-5">
          <div>
            <Label htmlFor="dt">Default title</Label>
            <Input id="dt" value={s.defaultTitle} onChange={(e) => setS({ ...s, defaultTitle: e.target.value })} />
          </div>
          <div>
            <Label htmlFor="dp">Default place</Label>
            <Input id="dp" value={s.defaultPlace} onChange={(e) => setS({ ...s, defaultPlace: e.target.value })} />
          </div>
          {num('picksOffsetDays', 'Top three due (days before the meeting)')}
          {num('finalizeOffsetDays', 'Agenda finalized (days before the meeting)')}
          {num('digestLimitDays', 'At most one outbox email per person every (days)')}
          <div>
            <Button
              onClick={async () => {
                try {
                  await client.meeting.settings.set(s);
                  toast('Saved');
                  refresh();
                } catch (e) {
                  toast(e instanceof Error ? e.message : 'Could not save');
                }
              }}
            >
              Save
            </Button>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
