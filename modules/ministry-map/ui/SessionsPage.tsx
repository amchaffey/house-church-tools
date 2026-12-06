import { Link, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import {
  Button,
  Card,
  CardContent,
  Checkbox,
  Dialog,
  DialogContent,
  EmptyState,
  Input,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from '@hct/ui';
import { Download, History, Pencil, Play, Square, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { client, orpc } from './api.ts';
import { errorText, fmtDate, fmtDateTime, fmtTime } from './format.ts';
import { exportSessionPdf } from './pdf.ts';

function RenameCell({ id, name, onDone }: { id: string; name: string; onDone: () => void }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(name);
  const save = async () => {
    setEditing(false);
    const v = val.trim();
    if (!v || v === name) return setVal(name);
    try {
      await client.sessions.rename({ id, name: v });
      onDone();
    } catch (e) {
      toast(errorText(e));
    }
  };
  if (!editing) {
    return (
      <button
        type="button"
        className="group flex items-center gap-2 text-left font-medium"
        onClick={() => setEditing(true)}
        aria-label={`Rename ${name}`}
      >
        {name} <Pencil className="size-3.5 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
      </button>
    );
  }
  return (
    <Input
      autoFocus
      value={val}
      maxLength={80}
      aria-label="Session name"
      onChange={(e) => setVal(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') void save();
        if (e.key === 'Escape') {
          setVal(name);
          setEditing(false);
        }
      }}
    />
  );
}

export function SessionsPage() {
  const qc = useQueryClient();
  const list = useQuery(orpc.sessions.list.queryOptions());
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: orpc.sessions.list.key() });
    await qc.invalidateQueries({ queryKey: orpc.map.get.key() });
    await qc.invalidateQueries({ queryKey: orpc.status.key() });
  };
  const rows = list.data ?? [];
  const open = rows.find((s) => s.status === 'open');
  const past = rows.filter((s) => s.status === 'closed');

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await refresh();
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:pl-2">
      <PageHeader title="Sessions" description="Leaders open a session about once a month to map who is connected to whom." />

      <Card className="mb-6">
        <CardContent className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center sm:justify-between sm:pt-5">
          {open ? (
            <>
              <div>
                <div className="text-[13px] font-semibold tracking-wide text-[var(--hue-teal)] uppercase">Open now</div>
                <div className="text-[18px] font-semibold">{open.name}</div>
                <div className="tabular text-[14px] text-muted-foreground">
                  Since {fmtDateTime(open.startedAt)}, {open.connectionCount ?? 0} lines
                </div>
              </div>
              <div className="flex gap-2">
                <Button asChild>
                  <Link to="/ministry-map">Open map</Link>
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => act(() => client.sessions.close({ id: open.id }))}>
                  <Square /> Close session
                </Button>
              </div>
            </>
          ) : (
            <>
              <div>
                <div className="text-[18px] font-semibold">No session open</div>
                <div className="text-[14px] text-muted-foreground">
                  A session is a fresh sheet. Placements stay; connections start empty.
                </div>
              </div>
              <Button disabled={busy} onClick={() => act(() => client.sessions.start({}))}>
                <Play /> Start session
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-[18px] font-semibold">Past sessions</h2>
        {picked.size > 0 ? (
          <Button variant="destructive" size="sm" onClick={() => setConfirm(true)}>
            <Trash2 /> Delete {picked.size}
          </Button>
        ) : null}
      </div>
      {past.length === 0 ? (
        <EmptyState icon={History} text="No past sessions yet. Closed sessions show here and can be opened and edited." />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <Checkbox
                    aria-label="Select all"
                    checked={picked.size === past.length}
                    onCheckedChange={(c) => setPicked(c ? new Set(past.map((s) => s.id)) : new Set())}
                  />
                </TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Date</TableHead>
                <TableHead className="text-right">Lines</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {past.map((s) => (
                <TableRow key={s.id}>
                  <TableCell>
                    <Checkbox aria-label={`Select ${s.name}`} checked={picked.has(s.id)} onCheckedChange={() => toggle(s.id)} />
                  </TableCell>
                  <TableCell>
                    <RenameCell id={s.id} name={s.name} onDone={refresh} />
                  </TableCell>
                  <TableCell className="tabular whitespace-nowrap">
                    {fmtDate(s.startedAt)}, {fmtTime(s.startedAt)}
                  </TableCell>
                  <TableCell className="tabular text-right">{s.connectionCount ?? 0}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="outline" asChild>
                        <Link to={`/ministry-map/sessions/${s.id}`}>Open</Link>
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Export ${s.name} as PDF`}
                        disabled={busy}
                        onClick={() => act(() => exportSessionPdf(s.id))}
                      >
                        <Download /> PDF
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent
          title={`Delete ${picked.size} ${picked.size === 1 ? 'session' : 'sessions'}?`}
          description="Their connections go with them. This cannot be undone."
        >
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() =>
                act(async () => {
                  await client.sessions.delete({ ids: [...picked] });
                  setPicked(new Set());
                  setConfirm(false);
                })
              }
            >
              Delete
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
