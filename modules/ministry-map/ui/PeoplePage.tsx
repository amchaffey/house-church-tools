import {
  Button,
  Dialog,
  DialogContent,
  EmptyState,
  Input,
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
import { Plus, Users, X } from 'lucide-react';
import { useState } from 'react';
import { personName } from '../shared/index.ts';
import { PersonFinder, statusLabel } from './AddPeople.tsx';
import { TOUCH } from './format.ts';
import { type MapModel, useMapModel } from './model.tsx';

function AddDialog({ open, onClose, model }: { open: boolean; onClose: () => void; model: MapModel }) {
  const data = model.data;
  if (!data) return null;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="Add to the map"
        description="Search People. Pick someone to add, or add a new person."
        className="max-h-[90vh] overflow-y-auto"
      >
        <PersonFinder data={data} model={model} onAdded={onClose} autoFocus />
      </DialogContent>
    </Dialog>
  );
}

export function PeoplePage() {
  const model = useMapModel();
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
    <div className={`min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:pl-2 ${TOUCH}`}>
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
      <AddDialog open={adding} onClose={() => setAdding(false)} model={model} />
    </div>
  );
}
