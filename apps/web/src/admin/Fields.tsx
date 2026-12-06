import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Select,
  Sheet,
  SheetContent,
  Textarea,
  toast,
} from '@hct/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { kernel } from '../lib.ts';
import { AdminFrame, Card, errText } from './common.tsx';

type FieldType = 'text' | 'number' | 'date' | 'boolean' | 'select' | 'multiselect' | 'person';
const TYPES: [FieldType, string][] = [
  ['text', 'Text'],
  ['number', 'Number'],
  ['date', 'Date'],
  ['boolean', 'Yes/no'],
  ['select', 'Select'],
  ['multiselect', 'Multi-select'],
  ['person', 'Person'],
];
const VISIBLE = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'leaders', label: 'Leaders and admins' },
  { value: 'admins', label: 'Admins only' },
];
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, 'f_$1');

interface FieldRow {
  id: string;
  key: string;
  label: string;
  type: FieldType;
  options: string[];
  showInDirectory: boolean;
  visibleTo: 'everyone' | 'leaders' | 'admins';
}

export function Fields() {
  const fields = useQuery({ queryKey: ['admin', 'fields'], queryFn: () => kernel.fields.list() });
  const lists = useQuery({ queryKey: ['admin', 'lists'], queryFn: () => kernel.lists.list() });
  const [editing, setEditing] = useState<FieldRow | 'new' | null>(null);
  const [list, setList] = useState<'status' | 'meeting_kind' | null>(null);
  const items = (k: 'status' | 'meeting_kind') => (lists.data ?? []).filter((i) => i.list === k && !i.archived);

  return (
    <AdminFrame>
      <PageHeader title="Fields and lists" description="Extra facts about people, and the lists they pick from." />
      <div className="grid gap-4 min-[900px]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card
          title="Custom fields on people"
          description="Shown on every profile and in the edit form. You can also show a field as a column in the directory."
          action={
            <Button size="sm" onClick={() => setEditing('new')}>
              <Plus /> Field
            </Button>
          }
        >
          {fields.isPending ? null : (fields.data ?? []).length === 0 ? (
            <div className="p-4 pt-2">
              <EmptyState text="No custom fields yet." />
            </div>
          ) : (
            <div className="overflow-x-auto pt-2">
              <table className="w-full border-collapse text-[14px]">
                <thead className="bg-muted text-left">
                  <tr>
                    {['Label', 'Type', 'Options', 'Directory column', 'Who sees it', ''].map((h) => (
                      <th key={h} className="h-10 px-3 text-[13px] font-semibold whitespace-nowrap text-muted-foreground">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(fields.data ?? []).map((f) => (
                    <tr key={f.id} className="border-t">
                      <td className="px-3 py-2.5 font-semibold">{f.label}</td>
                      <td className="px-3 py-2.5">{TYPES.find((t) => t[0] === f.type)?.[1]}</td>
                      <td className="px-3 py-2.5 text-[13px] text-muted-foreground">{f.options.length ? f.options.join(', ') : '-'}</td>
                      <td className="px-3 py-2.5">{f.showInDirectory ? 'Shown' : <span className="text-muted-foreground">Hidden</span>}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{VISIBLE.find((v) => v.value === f.visibleTo)?.label}</td>
                      <td className="px-3 py-2 text-right">
                        <Button size="sm" variant="ghost" onClick={() => setEditing(f as FieldRow)}>
                          Edit
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <div className="grid content-start gap-4">
          {(
            [
              ['status', 'Statuses'],
              ['meeting_kind', 'Meeting kinds'],
            ] as const
          ).map(([k, title]) => (
            <Card
              key={k}
              title={title}
              action={
                <Button size="sm" variant="ghost" onClick={() => setList(k)}>
                  Edit
                </Button>
              }
            >
              <div className="flex flex-wrap gap-1.5 p-4 pt-2 sm:p-5 sm:pt-2">
                {items(k).map((i) => (
                  <Badge key={i.key}>{i.label}</Badge>
                ))}
              </div>
            </Card>
          ))}
          <Card title="Household roles">
            <div className="flex flex-wrap gap-1.5 p-4 pt-2 sm:p-5 sm:pt-2">
              <Badge>Adult</Badge>
              <Badge>Child</Badge>
            </div>
            <p className="px-4 pb-4 text-[13px] text-muted-foreground sm:px-5">These cannot be changed, because Childcare uses them.</p>
          </Card>
        </div>
      </div>
      <FieldSheet value={editing} onClose={() => setEditing(null)} />
      <ListSheet which={list} onClose={() => setList(null)} />
    </AdminFrame>
  );
}

function FieldSheet({ value, onClose }: { value: FieldRow | 'new' | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [label, setLabel] = useState('');
  const [type, setType] = useState<FieldType>('text');
  const [options, setOptions] = useState('');
  const [show, setShow] = useState(false);
  const [visibleTo, setVisibleTo] = useState<FieldRow['visibleTo']>('everyone');
  const [confirm, setConfirm] = useState(false);
  const cur = value && value !== 'new' ? value : null;
  useEffect(() => {
    if (value === null) return;
    setLabel(cur?.label ?? '');
    setType(cur?.type ?? 'text');
    setOptions(cur?.options.join('\n') ?? '');
    setShow(cur?.showInDirectory ?? false);
    setVisibleTo(cur?.visibleTo ?? 'everyone');
  }, [value, cur]);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['admin', 'fields'] });
    qc.invalidateQueries({ queryKey: ['admin'] });
  };
  const save = useMutation({
    mutationFn: () =>
      kernel.fields.save({
        id: cur?.id,
        key: cur?.key ?? slug(label),
        label,
        type,
        options:
          type === 'select' || type === 'multiselect'
            ? options
                .split(/[\n,]/)
                .map((o) => o.trim())
                .filter(Boolean)
            : [],
        showInDirectory: show,
        visibleTo,
      }),
    onSuccess: () => {
      refresh();
      toast('Saved');
      onClose();
    },
    onError: (e) => toast(errText(e)),
  });
  const del = useMutation({
    mutationFn: () => kernel.fields.remove({ id: cur?.id as string }),
    onSuccess: () => {
      refresh();
      setConfirm(false);
      toast('Field deleted');
      onClose();
    },
  });
  return (
    <>
      <Sheet open={value !== null} onOpenChange={(o) => !o && onClose()}>
        <SheetContent
          title={cur ? `Edit ${cur.label}` : 'New field'}
          footer={
            <>
              {cur ? (
                <Button variant="ghost" className="mr-auto text-destructive" onClick={() => setConfirm(true)}>
                  <Trash2 /> Delete
                </Button>
              ) : null}
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" form="field-form" disabled={save.isPending}>
                Save
              </Button>
            </>
          }
        >
          <form
            id="field-form"
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="f-label">Label</Label>
              <Input id="f-label" required value={label} onChange={(e) => setLabel(e.target.value)} placeholder="T-shirt size" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Type</Label>
              <Select
                aria-label="Type"
                value={type}
                onValueChange={(v) => setType(v as FieldType)}
                options={TYPES.map(([value, label]) => ({ value, label }))}
              />
            </div>
            {type === 'select' || type === 'multiselect' ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="f-options">Options (one per line)</Label>
                <Textarea id="f-options" value={options} onChange={(e) => setOptions(e.target.value)} placeholder={'S\nM\nL'} />
              </div>
            ) : null}
            <div className="flex flex-col gap-1.5">
              <Label>Who sees it</Label>
              <Select
                aria-label="Who sees it"
                value={visibleTo}
                onValueChange={(v) => setVisibleTo(v as FieldRow['visibleTo'])}
                options={VISIBLE}
              />
            </div>
            <label className="flex items-center gap-2.5">
              <Checkbox checked={show} onCheckedChange={(v) => setShow(v === true)} /> Show as a column in the directory
            </label>
          </form>
        </SheetContent>
      </Sheet>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent
          title={`Delete ${cur?.label ?? 'field'}?`}
          description="The field disappears from profiles. Values people already entered stay stored but are no longer shown."
        >
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => del.mutate()}>
              Delete field
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ListSheet({ which, onClose }: { which: 'status' | 'meeting_kind' | null; onClose: () => void }) {
  const qc = useQueryClient();
  const lists = useQuery({ queryKey: ['admin', 'lists'], queryFn: () => kernel.lists.list() });
  const [newLabel, setNewLabel] = useState('');
  const rows = (lists.data ?? []).filter((i) => i.list === which);
  const save = useMutation({
    mutationFn: (v: { key: string; label: string; position: number; archived: boolean }) =>
      kernel.lists.save({ list: which as 'status', ...v }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'lists'] }),
    onError: (e) => toast(errText(e)),
  });
  return (
    <Sheet open={which !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        title={which === 'status' ? 'Statuses' : 'Meeting kinds'}
        description="Rename, hide or add items. Hidden items still appear on older records."
        footer={<Button onClick={onClose}>Done</Button>}
      >
        <div className="flex flex-col gap-3">
          {rows.map((r) => (
            <ListRow key={r.id} row={r} onSave={(v) => save.mutate(v)} />
          ))}
          <form
            className="flex gap-2 border-t pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              const key = slug(newLabel);
              if (!key) return;
              save.mutate({ key, label: newLabel.trim(), position: rows.length, archived: false });
              setNewLabel('');
            }}
          >
            <Input aria-label="New item" placeholder="Add an item" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} />
            <Button type="submit" variant="outline">
              Add
            </Button>
          </form>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function ListRow(props: {
  row: { key: string; label: string; position: number; archived: boolean };
  onSave: (v: { key: string; label: string; position: number; archived: boolean }) => void;
}) {
  const { row } = props;
  const [label, setLabel] = useState(row.label);
  return (
    <div className="flex items-center gap-2">
      <Input
        aria-label={`Name of ${row.label}`}
        value={label}
        disabled={row.archived}
        onChange={(e) => setLabel(e.target.value)}
        onBlur={() => label.trim() && label !== row.label && props.onSave({ ...row, label: label.trim() })}
        className={row.archived ? 'line-through' : ''}
      />
      <Button variant="ghost" size="sm" onClick={() => props.onSave({ ...row, archived: !row.archived })}>
        {row.archived ? 'Show' : 'Hide'}
      </Button>
    </div>
  );
}
