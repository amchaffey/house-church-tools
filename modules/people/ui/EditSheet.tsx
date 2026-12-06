import { useMutation, useQueryClient } from '@hct/kernel-sdk/client';
import { Button, Input, Label, Select, Sheet, SheetContent, toast } from '@hct/ui';
import { useEffect, useState } from 'react';
import { BIRTHDAY_NO_YEAR } from '../shared/index.ts';
import { client, orpc } from './api.ts';
import { type PersonRow, useMeta } from './common.tsx';
import { FieldInput } from './fields.tsx';

const NONE = '__none';
const NEW = '__new';

interface Form {
  firstName: string;
  lastName: string;
  status: string;
  email: string;
  phone: string;
  address: string;
  birthday: string;
  gender: string;
  household: string;
  newHousehold: string;
  role: 'adult' | 'child';
  custom: Record<string, unknown>;
}

const blank = (status: string): Form => ({
  firstName: '',
  lastName: '',
  status,
  email: '',
  phone: '',
  address: '',
  birthday: '',
  gender: NONE,
  household: NONE,
  newHousehold: '',
  role: 'adult',
  custom: {},
});

/** Add or edit a person: required first and last name, then everything optional, then every custom field by type. */
export function PersonSheet(props: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  person?: PersonRow;
  onSaved?: (id: string) => void;
}) {
  const meta = useMeta();
  const qc = useQueryClient();
  const { person } = props;
  const [f, setF] = useState<Form>(() => blank('member'));
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));

  useEffect(() => {
    if (!props.open) return;
    setError(null);
    if (person)
      setF({
        firstName: person.firstName,
        lastName: person.lastName,
        status: person.status,
        email: person.email ?? '',
        phone: person.phone ?? '',
        address: person.address ?? '',
        birthday: person.birthday ?? '',
        gender: person.gender ?? NONE,
        household: person.householdId ?? NONE,
        newHousehold: '',
        role: person.role ?? 'adult',
        custom: { ...person.custom },
      });
    else setF(blank(meta.data?.statuses[0]?.key ?? 'member'));
  }, [props.open, person, meta.data?.statuses]);

  const save = useMutation({
    mutationFn: async () => {
      const household =
        f.household === NONE
          ? null
          : f.household === NEW
            ? { newName: f.newHousehold.trim() || f.lastName.trim(), role: f.role }
            : { householdId: f.household, role: f.role };
      const body = {
        firstName: f.firstName,
        lastName: f.lastName,
        status: f.status,
        email: f.email,
        phone: f.phone,
        address: f.address,
        birthday: f.birthday,
        gender: f.gender === NONE ? '' : f.gender,
        custom: f.custom,
        household,
      };
      return person ? client.update({ id: person.id, ...body }) : client.create(body);
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: orpc.list.key() });
      qc.invalidateQueries({ queryKey: orpc.get.key() });
      qc.invalidateQueries({ queryKey: orpc.meta.key() });
      qc.invalidateQueries({ queryKey: orpc.stats.key() });
      qc.invalidateQueries({ queryKey: orpc.households.key() });
      toast(person ? 'Saved' : `${f.firstName} added`);
      props.onOpenChange(false);
      props.onSaved?.(r.id);
    },
    onError: (e) => setError(e instanceof Error ? e.message : 'Could not save'),
  });

  const statuses = meta.data?.statuses ?? [];
  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent
        title={person ? `Edit ${person.name}` : 'Add person'}
        footer={
          <>
            <Button variant="outline" type="button" onClick={() => props.onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" form="person-form" disabled={save.isPending}>
              {save.isPending ? 'Saving…' : 'Save'}
            </Button>
          </>
        }
      >
        <form
          id="person-form"
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            save.mutate();
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="p-first">First name *</Label>
              <Input id="p-first" required value={f.firstName} onChange={(e) => set('firstName', e.target.value)} autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="p-last">Last name *</Label>
              <Input id="p-last" required value={f.lastName} onChange={(e) => set('lastName', e.target.value)} autoComplete="off" />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>Status</Label>
            <Select
              aria-label="Status"
              value={f.status}
              onValueChange={(v) => set('status', v)}
              options={statuses.map((s) => ({ value: s.key, label: s.label }))}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="p-email">Email</Label>
            <Input id="p-email" type="email" value={f.email} onChange={(e) => set('email', e.target.value)} autoComplete="off" />
            <span className="text-[13px] text-muted-foreground">Their email is their sign-in. Each person needs their own.</span>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="p-phone">Phone</Label>
            <Input id="p-phone" type="tel" value={f.phone} onChange={(e) => set('phone', e.target.value)} autoComplete="off" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>Household</Label>
            <Select
              aria-label="Household"
              value={f.household}
              onValueChange={(v) => set('household', v)}
              options={[
                { value: NONE, label: 'None' },
                ...(meta.data?.households ?? []).map((h) => ({ value: h.id, label: h.name })),
                { value: NEW, label: 'New household…' },
              ]}
            />
            {f.household === NEW ? (
              <Input
                aria-label="New household name"
                placeholder={f.lastName ? `${f.lastName} household` : 'Household name'}
                value={f.newHousehold}
                onChange={(e) => set('newHousehold', e.target.value)}
              />
            ) : null}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label>Role in household</Label>
              <Select
                aria-label="Role in household"
                value={f.role}
                disabled={f.household === NONE}
                onValueChange={(v) => set('role', v as 'adult' | 'child')}
                options={[
                  { value: 'adult', label: 'Adult' },
                  { value: 'child', label: 'Child' },
                ]}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Gender</Label>
              <Select
                aria-label="Gender"
                value={f.gender}
                onValueChange={(v) => set('gender', v)}
                options={[
                  { value: NONE, label: 'Not set' },
                  { value: 'female', label: 'Female' },
                  { value: 'male', label: 'Male' },
                ]}
              />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="p-address">Address</Label>
            <Input
              id="p-address"
              placeholder="Uses the household address"
              value={f.address}
              onChange={(e) => set('address', e.target.value)}
              autoComplete="off"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="p-birthday">Birthday</Label>
            <Input id="p-birthday" type="date" value={f.birthday} onChange={(e) => set('birthday', e.target.value)} />
            {f.birthday.startsWith(`${BIRTHDAY_NO_YEAR}-`) ? (
              <p className="text-[13px] text-muted-foreground">Year unknown. Change {BIRTHDAY_NO_YEAR} to the real year if you know it.</p>
            ) : null}
          </div>
          {(meta.data?.fields.length ?? 0) > 0 ? (
            <>
              <div className="border-t pt-4 font-semibold">More</div>
              {meta.data?.fields.map((d) => (
                <FieldInput key={d.id} def={d} value={f.custom[d.key]} onChange={(v) => set('custom', { ...f.custom, [d.key]: v })} />
              ))}
            </>
          ) : null}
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
