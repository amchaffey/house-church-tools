import { useMutation, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { Button, Input, PageHeader, Select, Switch, cn } from '@hct/ui';
import { ArrowDown, ArrowUp, Archive, ArchiveRestore, Plus } from 'lucide-react';
import { useState } from 'react';
import { orpc } from './api.ts';

function Row(props: {
  name: string;
  archived: boolean;
  onRename: (v: string) => void;
  onMove: (d: 'up' | 'down') => void;
  onArchive: () => void;
  children?: React.ReactNode;
}) {
  const [v, setV] = useState(props.name);
  return (
    <div className={cn('flex flex-wrap items-center gap-2', props.archived && 'opacity-60')}>
      <Input
        className="min-w-40 flex-1"
        value={v}
        aria-label="Name"
        onChange={(e) => setV(e.target.value)}
        onBlur={() => v.trim() && v !== props.name && props.onRename(v.trim())}
      />
      {props.children}
      <Button size="icon" variant="ghost" aria-label="Move up" onClick={() => props.onMove('up')}>
        <ArrowUp />
      </Button>
      <Button size="icon" variant="ghost" aria-label="Move down" onClick={() => props.onMove('down')}>
        <ArrowDown />
      </Button>
      <Button size="icon" variant="ghost" aria-label={props.archived ? 'Restore' : 'Archive'} onClick={props.onArchive}>
        {props.archived ? <ArchiveRestore /> : <Archive />}
      </Button>
    </div>
  );
}

function AddLine({ placeholder, onAdd }: { placeholder: string; onAdd: (v: string) => void }) {
  const [v, setV] = useState('');
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (v.trim()) onAdd(v.trim());
        setV('');
      }}
    >
      <Input value={v} onChange={(e) => setV(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
      <Button type="submit" variant="outline" disabled={!v.trim()}>
        <Plus /> Add
      </Button>
    </form>
  );
}

export function TemplateEditor() {
  const qc = useQueryClient();
  const q = useQuery(orpc.template.queryOptions());
  const [archived, setArchived] = useState(false);
  const done = { onSuccess: () => qc.invalidateQueries({ queryKey: orpc.template.key() }) };
  const m = {
    levelAdd: useMutation({ ...orpc.levelAdd.mutationOptions(), ...done }),
    levelRename: useMutation({ ...orpc.levelRename.mutationOptions(), ...done }),
    levelMove: useMutation({ ...orpc.levelMove.mutationOptions(), ...done }),
    levelArchive: useMutation({ ...orpc.levelArchive.mutationOptions(), ...done }),
    columnAdd: useMutation({ ...orpc.columnAdd.mutationOptions(), ...done }),
    columnUpdate: useMutation({ ...orpc.columnUpdate.mutationOptions(), ...done }),
    columnMove: useMutation({ ...orpc.columnMove.mutationOptions(), ...done }),
    columnArchive: useMutation({ ...orpc.columnArchive.mutationOptions(), ...done }),
    optionAdd: useMutation({ ...orpc.optionAdd.mutationOptions(), ...done }),
    optionUpdate: useMutation({ ...orpc.optionUpdate.mutationOptions(), ...done }),
    optionMove: useMutation({ ...orpc.optionMove.mutationOptions(), ...done }),
    optionArchive: useMutation({ ...orpc.optionArchive.mutationOptions(), ...done }),
  };
  if (!q.data) return null;
  const vis = <T extends { archivedAt: Date | null }>(rows: T[]) => rows.filter((r) => archived || !r.archivedAt);
  const levels = vis(q.data.levels);
  const columns = vis(q.data.columns);
  return (
    <>
      <PageHeader
        title="Template"
        description="Levels, columns and the options people can pick. Archived options stay on focuses already using them."
        action={
          <label className="flex items-center gap-2 text-[15px]">
            <Switch checked={archived} onCheckedChange={setArchived} aria-label="Show archived" /> Show archived
          </label>
        }
      />
      <div className="flex flex-col gap-6">
        <section className="flex flex-col gap-2 rounded-lg border bg-card p-4">
          <h2 className="text-base font-semibold">Levels (listed top to bottom as drawn: the first is the lowest)</h2>
          {levels.map((l) => (
            <Row
              key={l.id}
              name={l.name}
              archived={!!l.archivedAt}
              onRename={(name) => m.levelRename.mutate({ id: l.id, name })}
              onMove={(direction) => m.levelMove.mutate({ id: l.id, direction })}
              onArchive={() => m.levelArchive.mutate({ id: l.id, archived: !l.archivedAt })}
            />
          ))}
          <AddLine placeholder="New level name" onAdd={(name) => m.levelAdd.mutate({ name })} />
        </section>

        <section className="flex flex-col gap-2 rounded-lg border bg-card p-4">
          <h2 className="text-base font-semibold">Columns</h2>
          {columns.map((c) => (
            <Row
              key={c.id}
              name={c.name}
              archived={!!c.archivedAt}
              onRename={(name) => m.columnUpdate.mutate({ id: c.id, name })}
              onMove={(direction) => m.columnMove.mutate({ id: c.id, direction })}
              onArchive={() => m.columnArchive.mutate({ id: c.id, archived: !c.archivedAt })}
            >
              <div className="w-32">
                <Select
                  aria-label="Column kind"
                  value={c.kind}
                  onValueChange={(kind) => m.columnUpdate.mutate({ id: c.id, kind: kind as 'role' | 'growth' })}
                  options={[
                    { value: 'role', label: 'Role' },
                    { value: 'growth', label: 'Growth' },
                  ]}
                />
              </div>
              {c.kind === 'growth' ? (
                <label className="flex items-center gap-2 text-[13px]">
                  <Switch
                    aria-label="Offers a Square"
                    checked={c.offersSquare}
                    onCheckedChange={(offersSquare) => m.columnUpdate.mutate({ id: c.id, offersSquare })}
                  />
                  Offers a Square
                </label>
              ) : null}
            </Row>
          ))}
          <AddLine placeholder="New column name" onAdd={(name) => m.columnAdd.mutate({ name })} />
        </section>

        <section className="flex flex-col gap-4">
          <h2 className="text-base font-semibold">Options in each box</h2>
          {[...levels].reverse().map((l) => (
            <div key={l.id} className="rounded-lg border bg-card p-4">
              <h3 className="mb-3 font-semibold">{l.name}</h3>
              <div className="grid gap-5 lg:grid-cols-2">
                {columns.map((c) => (
                  <div key={c.id} className="flex flex-col gap-2">
                    <div className="text-[13px] font-semibold tracking-wide text-muted-foreground uppercase">{c.name}</div>
                    {vis(q.data.options.filter((o) => o.levelId === l.id && o.columnId === c.id)).map((o) => (
                      <Row
                        key={o.id}
                        name={o.label}
                        archived={!!o.archivedAt}
                        onRename={(label) => m.optionUpdate.mutate({ id: o.id, label })}
                        onMove={(direction) => m.optionMove.mutate({ id: o.id, direction })}
                        onArchive={() => m.optionArchive.mutate({ id: o.id, archived: !o.archivedAt })}
                      />
                    ))}
                    <AddLine placeholder="New option" onAdd={(label) => m.optionAdd.mutate({ levelId: l.id, columnId: c.id, label })} />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>
      </div>
    </>
  );
}
