import { useMe } from '@hct/kernel-sdk/client';
import {
  Badge,
  PageHeader,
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
import { kernel } from '../lib.ts';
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
  if (!me.user.isDeveloper) return <NotAvailable />;
  return (
    <main className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-8">
      <PageHeader title="Developer" description="Move each tool through Develop, Test and Live. People and Admin are always live." />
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
              <TableCell>{r.id}</TableCell>
              <TableCell>
                <Tabs
                  value={r.mode}
                  onValueChange={(mode) => {
                    if (mode === 'live' && !window.confirm(`Make ${r.id} live for everyone who holds its permissions?`)) return;
                    set.mutate({ module: r.id, mode: mode as 'develop' | 'test' | 'live' });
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
    </main>
  );
}
