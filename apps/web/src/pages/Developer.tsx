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
import { ExternalLink, Lock } from 'lucide-react';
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
  const feedback = useQuery({
    queryKey: ['dev', 'feedback'],
    queryFn: () => kernel.developer.feedback({ limit: 100 }),
    enabled: me.user.isDeveloper,
  });
  const retry = useMutation({
    mutationFn: (id: number) => kernel.developer.feedbackRetry({ id }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['dev', 'feedback'] });
      toast(r.status === 'sent' ? 'Sent to GitHub' : 'Still not sent. Try again later.');
    },
    onError: () => qc.invalidateQueries({ queryKey: ['dev', 'feedback'] }),
  });
  const sendTest = useMutation({
    mutationFn: () => kernel.developer.feedbackTest(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['dev', 'feedback'] });
      toast('Test report saved');
    },
    onError: () => toast("Couldn't send the test report. You need to belong to a house church."),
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
      <div className="mt-8 mb-2 flex flex-wrap items-center gap-3">
        <h2 className="flex-1 text-base">Feedback</h2>
        {feedback.data ? (
          <Badge variant={feedback.data.github.configured ? 'success' : 'default'}>
            {feedback.data.github.configured ? 'GitHub connected' : 'GitHub not set up'}
          </Badge>
        ) : null}
        <Button size="sm" variant="outline" onClick={() => sendTest.mutate()} disabled={sendTest.isPending}>
          Send a test report
        </Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>#</TableHead>
            <TableHead>Report</TableHead>
            <TableHead>From</TableHead>
            <TableHead>Status</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {(feedback.data?.reports ?? []).map((r) => {
            const configured = feedback.data?.github.configured ?? false;
            return (
              <TableRow key={r.id}>
                <TableCell>{r.id}</TableCell>
                <TableCell>
                  <b>{{ bug: 'Bug', idea: 'Idea', question: 'Question' }[r.kind]}</b> · {r.tool}
                  <br />
                  <span className="text-[12.5px] text-muted-foreground">{r.firstLine}</span>
                  <br />
                  <span className="text-[12.5px] text-muted-foreground">{new Date(r.createdAt).toLocaleString()}</span>
                </TableCell>
                <TableCell>
                  {r.reporterName}
                  <br />
                  <span className="text-[12.5px] text-muted-foreground">{r.reporterEmail}</span>
                </TableCell>
                <TableCell>
                  {r.status === 'sent' ? (
                    <Badge variant="success">Sent</Badge>
                  ) : r.status === 'failed' ? (
                    <Badge variant="destructive">Failed after {r.maxAttempts} tries</Badge>
                  ) : configured ? (
                    <Badge variant="warning">Not sent{r.attempts ? ` · try ${r.attempts} of ${r.maxAttempts}` : ' yet'}</Badge>
                  ) : (
                    <Badge>Not sent (GitHub not set up)</Badge>
                  )}
                  {r.error && r.status !== 'sent' ? <div className="mt-1 text-[12px] text-muted-foreground">{r.error}</div> : null}
                </TableCell>
                <TableCell>
                  {r.issueUrl ? (
                    <a
                      href={r.issueUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-primary hover:underline"
                    >
                      #{r.issueNumber} <ExternalLink className="size-3.5" />
                    </a>
                  ) : configured && r.status !== 'sent' ? (
                    <Button size="sm" variant="outline" disabled={retry.isPending} onClick={() => retry.mutate(r.id)}>
                      Retry
                    </Button>
                  ) : null}
                </TableCell>
              </TableRow>
            );
          })}
          {feedback.data && feedback.data.reports.length === 0 ? (
            <TableRow>
              <TableCell colSpan={5} className="text-muted-foreground">
                No reports yet.
              </TableCell>
            </TableRow>
          ) : null}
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
