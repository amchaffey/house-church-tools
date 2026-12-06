import { useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
  useFuzzySearch,
} from '@hct/ui';
import { Plus, Search, UserPlus, Users, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { personName } from '../shared/index.ts';
import { client, orpc } from './api.ts';
import { errorText } from './format.ts';
import { useMapModel } from './model.tsx';

const statusLabel = (s: string) => (s === 'not_attending' ? 'Not attending' : s.charAt(0).toUpperCase() + s.slice(1));

function AddDialog({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: () => void }) {
  const map = useQuery(orpc.map.get.queryOptions({ input: { sessionId: null } }));
  const data = map.data;
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [tierId, setTierId] = useState('');
  const [dgroupId, setDgroupId] = useState('');
  const [mode, setMode] = useState<'search' | 'new'>('search');
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [gender, setGender] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    if (data && !tierId) setTierId(data.tiers.find((t) => t.name === 'Intercede')?.id ?? data.tiers.at(-1)?.id ?? '');
  }, [data, tierId]);
  const found = useQuery({
    ...orpc.people.search.queryOptions({ input: { q: debounced } }),
    enabled: open && mode === 'search' && debounced.length > 0,
  });

  if (!data) return null;
  const tier = data.tiers.find((t) => t.id === tierId);
  const labels = Object.entries(data.settings.split.labels);
  const groups = tier?.holdsGroups ? data.groups.filter((g) => !gender || g.splitValue === gender) : [];
  const groupOptions = [{ value: 'none', label: 'Unassigned' }, ...groups.map((g) => ({ value: g.id, label: g.name }))];

  const finish = () => {
    setQ('');
    setFirst('');
    setLast('');
    onAdded();
    onClose();
  };
  const addExisting = async (id: string, who: string, genderOf: string | null) => {
    const g = data.groups.find((x) => x.id === dgroupId);
    if (g && g.splitValue !== (genderOf ?? '').toLowerCase())
      return toast(`${g.name} is for ${data.settings.split.labels[g.splitValue] ?? g.splitValue}. Pick Unassigned or another group.`);
    setBusy(true);
    try {
      const end = data.people.filter((p) => p.tierId === tierId && (p.dgroupId ?? null) === (dgroupId || null)).length;
      await client.placement.apply({
        set: [{ personId: id, tierId, dgroupId: tier?.holdsGroups ? dgroupId || null : null, sort: end }],
        remove: [],
      });
      toast(`Added ${who}`);
      finish();
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const create = async () => {
    setBusy(true);
    try {
      await client.people.create({
        firstName: first,
        lastName: last,
        gender: gender || null,
        tierId,
        dgroupId: tier?.holdsGroups && dgroupId ? dgroupId : null,
      });
      toast(`Added ${first} ${last}`.trim());
      finish();
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="Add to the map"
        description="Choose a tier, then find someone in People or add a new person."
        className="max-h-[90vh] overflow-y-auto"
      >
        <div className="flex flex-col gap-3">
          <div>
            <Label>Tier</Label>
            <Select
              aria-label="Tier"
              value={tierId}
              onValueChange={(v) => {
                setTierId(v);
                setDgroupId('');
              }}
              options={data.tiers.map((t) => ({ value: t.id, label: t.name }))}
            />
          </div>
          {tier?.holdsGroups ? (
            <div>
              <Label>D-Group</Label>
              <Select
                aria-label="D-Group"
                value={dgroupId || 'none'}
                onValueChange={(v) => setDgroupId(v === 'none' ? '' : v)}
                options={groupOptions}
              />
            </div>
          ) : null}
          <div className="flex gap-2" role="tablist">
            <Button size="sm" variant={mode === 'search' ? 'secondary' : 'ghost'} onClick={() => setMode('search')}>
              <Search /> From People
            </Button>
            <Button size="sm" variant={mode === 'new' ? 'secondary' : 'ghost'} onClick={() => setMode('new')}>
              <UserPlus /> New person
            </Button>
          </div>
          {mode === 'search' ? (
            <div>
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" aria-label="Search People" autoFocus />
              <ul className="mt-2 flex flex-col">
                {found.data?.map((p) => (
                  <li key={p.id} className="flex min-h-11 items-center justify-between gap-2 border-b py-1 last:border-0">
                    <span className="min-w-0 truncate">
                      {p.name} <span className="text-[13px] text-muted-foreground">{statusLabel(p.status)}</span>
                    </span>
                    {p.onMap ? (
                      <Badge variant="outline">On the map</Badge>
                    ) : (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => addExisting(p.id, p.name, p.gender)}>
                        <Plus /> Add
                      </Button>
                    )}
                  </li>
                ))}
                {debounced && found.data?.length === 0 ? (
                  <li className="py-3 text-[14px] text-muted-foreground">No one found. Try New person.</li>
                ) : null}
              </ul>
            </div>
          ) : (
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                void create();
              }}
            >
              <p className="text-[13px] text-muted-foreground">
                Saved in People with the status Not attending. Add contact details there later.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="mm-first">First name</Label>
                  <Input id="mm-first" value={first} onChange={(e) => setFirst(e.target.value)} required />
                </div>
                <div>
                  <Label htmlFor="mm-last">Last name</Label>
                  <Input id="mm-last" value={last} onChange={(e) => setLast(e.target.value)} />
                </div>
              </div>
              <div>
                <Label>{data.settings.split.field === 'gender' ? 'Gender' : data.settings.split.field}</Label>
                <Select
                  aria-label="Gender"
                  value={gender || 'none'}
                  onValueChange={(v) => {
                    setGender(v === 'none' ? '' : v);
                    setDgroupId('');
                  }}
                  options={[{ value: 'none', label: 'Not set' }, ...labels.map(([v, l]) => ({ value: v, label: l }))]}
                />
              </div>
              <Button type="submit" disabled={busy || !first.trim()}>
                Add to the map
              </Button>
            </form>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function PeoplePage() {
  const qc = useQueryClient();
  const model = useMapModel(null);
  const { data } = model;
  const [filter, setFilter] = useState('');
  const [tierFilter, setTierFilter] = useState('all');
  const [adding, setAdding] = useState(false);
  const search = useFuzzySearch(data?.people, { fields: { name: personName } });
  if (!data) return <div className="p-6 text-muted-foreground">Loading…</div>;
  const tierName = (id: string) => data.tiers.find((t) => t.id === id)?.name ?? '';
  const groupName = (id: string | null) => data.groups.find((g) => g.id === id)?.name ?? '';
  const rows = search(filter).filter((p) => tierFilter === 'all' || p.tierId === tierFilter);
  if (!filter.trim()) rows.sort((a, b) => personName(a).localeCompare(personName(b)));

  return (
    <div className="min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:pl-2">
      <PageHeader
        title="On the map"
        description="Everyone placed on the map. Names and contact details are edited in People."
        action={
          <Button onClick={() => setAdding(true)}>
            <Plus /> Add person
          </Button>
        }
      />
      <div className="mb-3 flex flex-col gap-2 sm:flex-row">
        <Input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter by name"
          aria-label="Filter by name"
          className="sm:max-w-xs"
        />
        <div className="sm:w-56">
          <Select
            aria-label="Tier"
            value={tierFilter}
            onValueChange={setTierFilter}
            options={[{ value: 'all', label: 'All tiers' }, ...data.tiers.map((t) => ({ value: t.id, label: t.name }))]}
          />
        </div>
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={Users} text="No one here yet. Add people from People, or add someone new." />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Tier</TableHead>
                <TableHead>D-Group</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Links</TableHead>
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-medium">{personName(p)}</TableCell>
                  <TableCell>{tierName(p.tierId)}</TableCell>
                  <TableCell>{groupName(p.dgroupId)}</TableCell>
                  <TableCell>{statusLabel(p.status)}</TableCell>
                  <TableCell className="tabular text-right">{model.counts.get(p.id) ?? 0}</TableCell>
                  <TableCell>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Remove ${personName(p)} from the map`}
                      onClick={async () => {
                        await model.removeFromMap(p.id);
                        toast(`Removed ${personName(p)}`, { action: { label: 'Undo', onClick: () => void model.undo() } });
                      }}
                    >
                      <X />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <AddDialog
        open={adding}
        onClose={() => setAdding(false)}
        onAdded={() => {
          void qc.invalidateQueries({ queryKey: orpc.map.get.key() });
        }}
      />
    </div>
  );
}
