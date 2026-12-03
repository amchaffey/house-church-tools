import { useMe } from '@hct/kernel-sdk/client';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  PageHeader,
  ToolIcon,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsList,
  TabsTrigger,
  toast,
} from '@hct/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { useState } from 'react';
import { kernel } from '../lib.ts';
import { moduleUis } from '../modules.ts';
import { NotAvailable } from './NotAvailable.tsx';

/** Developer page (developer only): tool release modes and the Dev outbox. */
export function Developer() {
  const me = useMe();
  const qc = useQueryClient();
  const releases = useQuery({ queryKey: ['dev', 'releases'], queryFn: () => kernel.developer.releases(), enabled: me.user.isDeveloper });
  const outbox = useQuery({
    queryKey: ['dev', 'outbox'],
    queryFn: () => kernel.developer.outbox({ onlyHeld: false, limit: 100 }),
    enabled: me.user.isDeveloper,
  });
  const set = useMutation({
    mutationFn: (v: { module: string; mode: 'develop' | 'test' | 'live' }) => kernel.developer.setRelease(v),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['dev'] });
      qc.invalidateQueries({ queryKey: ['me'] });
      toast('Saved');
    },
  });
  const [goLive, setGoLive] = useState<string | null>(null);
  if (!me.user.isDeveloper) return <NotAvailable />;
  const labelOf = (id: string) => moduleUis.find((m) => m.id === id)?.ui.tile.label ?? id;
  const MODES = [
    ['develop', 'Develop', 'Only you see it. Emails, calendar writes and scheduled jobs are caught in the Dev outbox below, never sent.'],
    ['test', 'Test', 'Only you see it, running for real: scheduled jobs run, emails go only to you.'],
    ['live', 'Live', 'Everyone who holds its permissions sees it. Emails go out normally.'],
  ] as const;
  const change = (id: string, mode: 'develop' | 'test' | 'live', prev?: 'develop' | 'test' | 'live') => {
    set.mutate({ module: id, mode });
    if (prev && mode !== 'live')
      toast(`${labelOf(id)} is now in ${mode === 'test' ? 'Test' : 'Develop'}`, {
        action: { label: 'Undo', onClick: () => set.mutate({ module: id, mode: prev }) },
      });
  };
  return (
    <main className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-8">
      <PageHeader title="Developer" description="Move each tool through Develop, Test and Live. People and Admin are always live." />
      <div className="mb-4 flex items-start gap-3 rounded-lg border bg-card p-4 text-[13px]">
        <Lock className="mt-0.5 size-4 shrink-0" />
        <p>
          Only you see this page. The developer is set by the server setting <code>DEVELOPER_EMAIL</code>, not by a group, so nobody can
          grant it from Admin.
        </p>
      </div>
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        {MODES.map(([k, n, d]) => (
          <div key={k} className="grid gap-1.5 rounded-lg border bg-card p-4">
            <Badge className="justify-self-start" variant={k === 'live' ? 'success' : k === 'test' ? 'warning' : 'default'}>
              {n}
            </Badge>
            <p className="text-[13px]">{d}</p>
          </div>
        ))}
      </div>
      <h2 className="mb-2 text-base">Tools</h2>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Tool</TableHead>
            <TableHead>Mode</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {(releases.data ?? []).map((r) => (
            <TableRow key={r.id}>
              <TableCell>
                <span className="flex items-center gap-2.5 font-semibold">
                  {(() => {
                    const u = moduleUis.find((m) => m.id === r.id)?.ui.tile;
                    return u ? <ToolIcon hue={u.hue} icon={u.icon} size={28} /> : null;
                  })()}
                  {labelOf(r.id)}
                </span>
              </TableCell>
              <TableCell>
                <Tabs
                  value={r.mode}
                  onValueChange={(mode) => {
                    if (mode === 'live') return setGoLive(r.id);
                    change(r.id, mode as 'develop' | 'test', r.mode);
                  }}
                >
                  <TabsList>
                    <TabsTrigger value="develop">Develop</TabsTrigger>
                    <TabsTrigger value="test">Test</TabsTrigger>
                    <TabsTrigger value="live">Live</TabsTrigger>
                  </TabsList>
                </Tabs>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <h2 className="mt-8 mb-2 text-base">Dev outbox</h2>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>When</TableHead>
            <TableHead>Tool</TableHead>
            <TableHead>Kind</TableHead>
            <TableHead>To / what</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {(outbox.data ?? []).map((o) => (
            <TableRow key={o.id}>
              <TableCell>{new Date(o.createdAt).toLocaleString()}</TableCell>
              <TableCell>{o.moduleKey}</TableCell>
              <TableCell>{o.kind}</TableCell>
              <TableCell>
                {o.toAddress ?? ''} {o.subject}
              </TableCell>
              <TableCell>
                <Badge variant={o.status === 'sent' ? 'success' : o.status === 'failed' ? 'destructive' : 'default'}>{o.status}</Badge>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Dialog open={goLive !== null} onOpenChange={(o) => !o && setGoLive(null)}>
        <DialogContent
          title={`Make ${goLive ? labelOf(goLive) : ''} live?`}
          description="Everyone who holds its permissions will see it on their dashboard. Its emails start going to real people and its scheduled jobs start running for everyone. You can move it back to Test later; that hides it again but does not unsend anything."
        >
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setGoLive(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (goLive) set.mutate({ module: goLive, mode: 'live' });
                setGoLive(null);
              }}
            >
              Make {goLive ? labelOf(goLive) : ''} live
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </main>
  );
}
