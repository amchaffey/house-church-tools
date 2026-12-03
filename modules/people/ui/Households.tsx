import { useMutation, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { Avatar, Button, EmptyState, Input, Label, PageHeader, Select, Sheet, SheetContent, UiLink, toast } from '@hct/ui';
import { House, MapPin, Plus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { client, orpc } from './api.ts';
import { PersonPicker, useMeta } from './common.tsx';

type HouseholdDto = NonNullable<ReturnType<typeof useHouseholds>['data']>['households'][number];
const useHouseholds = () => useQuery(orpc.households.list.queryOptions());

export function Households() {
  const q = useHouseholds();
  const meta = useMeta();
  const canEdit = meta.data?.canEdit ?? false;
  const [editing, setEditing] = useState<HouseholdDto | 'new' | null>(null);
  const hs = q.data?.households ?? [];
  const alone = q.data?.alone ?? [];

  return (
    <>
      <PageHeader
        title="Households"
        description={
          q.data
            ? `${hs.length} households, plus ${alone.length} ${alone.length === 1 ? 'person' : 'people'} living on their own.`
            : undefined
        }
        action={
          canEdit ? (
            <Button onClick={() => setEditing('new')}>
              <Plus /> Add household
            </Button>
          ) : undefined
        }
      />
      {q.isPending ? (
        <div className="h-48 animate-pulse rounded-lg border bg-card" role="status" aria-label="Loading" />
      ) : hs.length === 0 ? (
        <EmptyState
          icon={House}
          text="No households yet. A household groups the people who live together."
          action={canEdit ? <Button onClick={() => setEditing('new')}>Add household</Button> : undefined}
        />
      ) : (
        <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(260px,1fr))]">
          {hs.map((h) => (
            <section key={h.id} className="grid content-start gap-2.5 rounded-lg border bg-card p-4">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-[16px]">{h.name}</h2>
                <span className="text-[13px] text-muted-foreground">
                  {h.members.length} {h.members.length === 1 ? 'person' : 'people'}
                </span>
              </div>
              {h.address ? (
                <div className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
                  <MapPin className="size-4 shrink-0" /> {h.address}
                </div>
              ) : null}
              <div className="grid gap-1.5">
                {h.members.map((m) => (
                  <UiLink
                    key={m.personId}
                    to={`/people/person/${m.personId}`}
                    className="flex items-center gap-2 text-[14px] hover:underline"
                  >
                    <Avatar person={{ id: m.personId, name: m.name }} size={24} />
                    {m.name.split(' ')[0]}
                    <span className="text-[13px] text-muted-foreground">{m.role}</span>
                  </UiLink>
                ))}
              </div>
              {canEdit ? (
                <div>
                  <Button variant="ghost" size="sm" className="-ml-3" onClick={() => setEditing(h)}>
                    Edit
                  </Button>
                </div>
              ) : null}
            </section>
          ))}
        </div>
      )}
      {alone.length > 0 ? (
        <section className="mt-6">
          <h2 className="mb-2 text-[16px]">Living on their own</h2>
          <div className="flex flex-wrap gap-2">
            {alone.map((p) => (
              <UiLink
                key={p.id}
                to={`/people/person/${p.id}`}
                className="flex items-center gap-2 rounded-full border bg-card py-1 pr-3 pl-1 text-[14px] hover:bg-muted"
              >
                <Avatar person={p} size={24} /> {p.name}
              </UiLink>
            ))}
          </div>
        </section>
      ) : null}
      <HouseholdSheet value={editing} onClose={() => setEditing(null)} />
    </>
  );
}

function HouseholdSheet({ value, onClose }: { value: HouseholdDto | 'new' | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [members, setMembers] = useState<{ personId: string; name: string; role: 'adult' | 'child' }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const people = useQuery(orpc.list.queryOptions());

  useEffect(() => {
    if (value === null) return;
    setError(null);
    if (value === 'new') {
      setName('');
      setAddress('');
      setMembers([]);
    } else {
      setName(value.name);
      setAddress(value.address ?? '');
      setMembers(value.members);
    }
  }, [value]);

  const save = useMutation({
    mutationFn: () =>
      client.households.save({
        id: value && value !== 'new' ? value.id : undefined,
        name,
        address,
        members: members.map((m) => ({ personId: m.personId, role: m.role })),
      }),
    onSuccess: () => {
      for (const k of [orpc.households.key(), orpc.list.key(), orpc.get.key(), orpc.meta.key()]) qc.invalidateQueries({ queryKey: k });
      toast('Saved');
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : 'Could not save'),
  });

  return (
    <Sheet open={value !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        title={value === 'new' ? 'Add household' : 'Edit household'}
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" form="household-form" disabled={save.isPending}>
              Save
            </Button>
          </>
        }
      >
        <form
          id="household-form"
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            save.mutate();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="h-name">Name *</Label>
            <Input id="h-name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Okafor" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="h-address">Address</Label>
            <Input id="h-address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="41 Birchwood Ln" />
            <span className="text-[13px] text-muted-foreground">Shared by everyone in the household unless a person has their own.</span>
          </div>
          <div className="flex flex-col gap-2">
            <Label>Members</Label>
            {members.length === 0 ? <p className="text-[13px] text-muted-foreground">No one yet.</p> : null}
            {members.map((m) => (
              <div key={m.personId} className="flex items-center gap-2">
                <Avatar person={{ id: m.personId, name: m.name }} size={24} />
                <span className="min-w-0 flex-1 truncate">{m.name}</span>
                <div className="w-28">
                  <Select
                    aria-label={`Role of ${m.name}`}
                    value={m.role}
                    onValueChange={(r) =>
                      setMembers(members.map((x) => (x.personId === m.personId ? { ...x, role: r as 'adult' | 'child' } : x)))
                    }
                    options={[
                      { value: 'adult', label: 'Adult' },
                      { value: 'child', label: 'Child' },
                    ]}
                  />
                </div>
                <button
                  type="button"
                  aria-label={`Remove ${m.name}`}
                  className="rounded-md p-2 hover:bg-muted"
                  onClick={() => setMembers(members.filter((x) => x.personId !== m.personId))}
                >
                  <X className="size-4" />
                </button>
              </div>
            ))}
            <PersonPicker
              value={null}
              placeholder="Add a person"
              aria-label="Add a person"
              exclude={members.map((m) => m.personId)}
              onChange={(id) => {
                const p = people.data?.find((x) => x.id === id);
                if (p) setMembers([...members, { personId: p.id, name: p.name, role: 'adult' }]);
              }}
            />
          </div>
          {error ? (
            <p role="alert" className="text-[13px] text-destructive">
              {error}
            </p>
          ) : null}
        </form>
      </SheetContent>
    </Sheet>
  );
}
