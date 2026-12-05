import { useCan, useMutation, useNavigate, useParams, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { Badge, Button, Card, CardContent, EmptyState, Input, Label, PageHeader, Select, Switch, Textarea, toast } from '@hct/ui';
import { Check, Utensils, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ALLERGY_TAGS, type MealsSettings } from '../shared/index.ts';
import { client, errMsg, fmtDay, orpc } from './api.ts';
import { CountSteppers, type CountState } from './Stepper.tsx';

/** /meals: the meal page of the next meeting that has a meal. */
export function MealsHome() {
  const q = useQuery(orpc.next.queryOptions());
  const navigate = useNavigate();
  useEffect(() => {
    if (q.data) navigate({ to: `/meals/meeting/${q.data.id}`, replace: true });
  }, [q.data, navigate]);
  if (q.data === null) return <EmptyState icon={Utensils} text="No meals planned." />;
  return <div className="h-40 animate-pulse rounded-lg bg-muted" />;
}

export function MealPage() {
  const { meetingId } = useParams() as { meetingId: string };
  const qc = useQueryClient();
  const q = useQuery(orpc.meal.queryOptions({ input: { meetingId } }));
  const refresh = () => qc.invalidateQueries({ queryKey: orpc.meal.key() });
  const fail = (e: unknown) => toast(errMsg(e));
  const choose = useMutation({
    mutationFn: (themeId: string | null) => client.theme.choose({ meetingId, themeId }),
    onSuccess: refresh,
    onError: fail,
  });
  const claim = useMutation({
    mutationFn: (itemId: string) => client.item.claim({ itemId }),
    onSuccess: refresh,
    onError: (e) => {
      fail(e);
      refresh();
    },
  });
  const unclaim = useMutation({ mutationFn: (itemId: string) => client.item.unclaim({ itemId }), onSuccess: refresh, onError: fail });
  const remove = useMutation({ mutationFn: (itemId: string) => client.item.remove({ itemId }), onSuccess: refresh, onError: fail });
  const add = useMutation({
    mutationFn: (label: string) => client.item.add({ meetingId, label, claim: true }),
    onSuccess: refresh,
    onError: fail,
  });
  const removeGuest = useMutation({ mutationFn: (id: string) => client.guest.remove({ id }), onSuccess: refresh, onError: fail });
  const [label, setLabel] = useState('');
  const d = q.data;
  if (q.isError) return <p className="text-destructive">{errMsg(q.error)}</p>;
  if (!d) return <div className="h-40 animate-pulse rounded-lg bg-muted" />;
  const standing = d.items.filter((i) => i.standing);
  const regular = d.items.filter((i) => !i.standing);
  const Row = (i: (typeof d.items)[number]) => (
    <div key={i.id} className="flex items-center justify-between gap-2 border-b py-2 last:border-0">
      <div>
        <span className="font-medium">{i.label}</span>{' '}
        {i.tags.map((x) => (
          <Badge key={x} className="ml-1">
            {x}
          </Badge>
        ))}
      </div>
      <div className="flex items-center gap-2">
        {i.claimedBy ? (
          <span className="text-[14px]">{i.claimedBy.label}</span>
        ) : (
          <span className="text-[14px] text-muted-foreground">Open</span>
        )}
        {!i.claimedBy ? (
          <Button size="sm" variant="outline" onClick={() => claim.mutate(i.id)}>
            Claim
          </Button>
        ) : i.claimedBy.mine || d.canManage ? (
          <Button size="sm" variant="ghost" onClick={() => unclaim.mutate(i.id)}>
            Unclaim
          </Button>
        ) : null}
        {!i.standing && (d.canPick || i.addedByMe) ? (
          <Button size="icon" variant="ghost" aria-label={`Remove ${i.label}`} onClick={() => remove.mutate(i.id)}>
            <X className="size-4" />
          </Button>
        ) : null}
      </div>
    </div>
  );
  return (
    <>
      <PageHeader
        title={d.day}
        description={d.host ? `Host: ${d.host.name}${d.host.address ? `, ${d.host.address}` : ''}` : 'No host yet'}
      />
      <p className="-mt-2 mb-4 text-[14px] text-muted-foreground">
        {d.dinnerPath ? (
          <>
            Members and guests RSVP and sign up on the{' '}
            <a className="text-primary hover:underline" href={d.dinnerPath}>
              Dinner page
            </a>
            .
          </>
        ) : (
          'The Dinner page opens on the house church page when the RSVP email goes out.'
        )}
      </p>
      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <div className="flex flex-col gap-4">
          <Card>
            <CardContent className="pt-4 sm:pt-5">
              <h2 className="mb-2 text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">Theme</h2>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-xl font-semibold">{d.theme?.name ?? 'Theme not chosen yet'}</span>
                {d.canPick ? (
                  <div className="w-56">
                    <Select
                      aria-label="Choose a theme"
                      value={d.theme?.id}
                      onValueChange={(v) => choose.mutate(v)}
                      placeholder={d.theme ? 'Change theme' : 'Choose a theme'}
                      options={d.themes.map((x) => ({ value: x.id, label: x.name }))}
                    />
                  </div>
                ) : null}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4 sm:pt-5">
              <h2 className="mb-1 text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">Items</h2>
              {regular.length === 0 ? <p className="py-2 text-muted-foreground">No items yet.</p> : regular.map(Row)}
              <form
                className="mt-3 flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (label.trim()) {
                    add.mutate(label.trim());
                    setLabel('');
                  }
                }}
              >
                <Input
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="+ Add something you will bring"
                  aria-label="Add something"
                />
                <Button type="submit" variant="secondary">
                  Add
                </Button>
              </form>
              {standing.length ? (
                <>
                  <h2 className="mb-1 mt-5 text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">Communion</h2>
                  {standing.map(Row)}
                </>
              ) : null}
            </CardContent>
          </Card>
        </div>
        <div className="flex flex-col gap-4">
          <RsvpCard d={d} onSaved={refresh} />
          <Card>
            <CardContent className="pt-4 sm:pt-5">
              <h2 className="mb-1 text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">Headcount</h2>
              <div className="tabular text-3xl font-semibold">
                {d.headcount.food} <span className="text-base font-normal text-muted-foreground">for food</span>
              </div>
              <p className="text-[14px] text-muted-foreground">
                {d.headcount.adults} adults, {d.headcount.kids3Up} kids 3 and up, {d.headcount.guests} guests. {d.headcount.kidsUnder3} kids
                under 3 not counted.
              </p>
              {d.headcount.guestRsvps.length ? (
                <div className="mt-3 border-t pt-2">
                  <h3 className="mb-1 text-[13px] font-semibold text-muted-foreground">Guests who answered on the page</h3>
                  {d.headcount.guestRsvps.map((g) => (
                    <div key={g.id} className="flex items-center justify-between gap-2 py-1 text-[14px]">
                      <span>
                        {g.name}: {g.adults} adults, {g.kids3Up} kids 3 and up, {g.kidsUnder3} under 3
                      </span>
                      {d.canManage ? (
                        <Button size="sm" variant="ghost" aria-label={`Remove ${g.name}`} onClick={() => removeGuest.mutate(g.id)}>
                          Remove
                        </Button>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
              {d.headcount.noReply.length ? <p className="mt-2 text-[14px]">Not answered yet: {d.headcount.noReply.join(', ')}</p> : null}
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4 sm:pt-5">
              <h2 className="mb-1 text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">Allergies of those coming</h2>
              {Array.isArray(d.allergies) || !d.allergies.groups.length ? (
                <p className="text-[14px] text-muted-foreground">None listed.</p>
              ) : (
                d.allergies.groups.map((g) => (
                  <div key={g.allergy}>
                    <strong>{g.allergy}:</strong> {g.names.join(', ')}
                  </div>
                ))
              )}
              {!Array.isArray(d.allergies)
                ? d.allergies.notes.map((n) => (
                    <div key={n.name} className="text-[14px]">
                      {n.name}: {n.note}
                    </div>
                  ))
                : null}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}

function RsvpCard({
  d,
  onSaved,
}: {
  d: NonNullable<ReturnType<typeof useQuery<Awaited<ReturnType<typeof client.meal>>>>['data']>;
  onSaved: () => void;
}) {
  const [v, setV] = useState<CountState>(d.rsvp?.answer === 'yes' ? d.rsvp : d.defaults);
  const save = useMutation({
    mutationFn: (answer: 'yes' | 'no') => client.rsvp.set({ meetingId: d.meeting.id, answer, ...v }),
    onSuccess: () => {
      toast('RSVP saved');
      onSaved();
    },
    onError: (e) => toast(errMsg(e)),
  });
  if (!d.household)
    return (
      <Card>
        <CardContent className="pt-4">You are not in a household, so there is no RSVP.</CardContent>
      </Card>
    );
  return (
    <Card>
      <CardContent className="pt-4 sm:pt-5">
        <h2 className="mb-1 text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">The {d.household.name} household</h2>
        {d.rsvp ? (
          <p className="mb-2 flex items-center gap-1 font-medium">
            {d.rsvp.answer === 'yes' ? (
              <>
                <Check className="size-4 text-success" /> You're coming
              </>
            ) : (
              "You can't make it"
            )}
          </p>
        ) : null}
        <CountSteppers v={v} set={setV} />
        <div className="mt-3 flex gap-2">
          <Button className="flex-1" disabled={d.past || save.isPending} onClick={() => save.mutate('yes')}>
            Coming
          </Button>
          <Button className="flex-1" variant="outline" disabled={d.past || save.isPending} onClick={() => save.mutate('no')}>
            Can't make it
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export function ThemesPage() {
  const qc = useQueryClient();
  const q = useQuery(orpc.theme.list.queryOptions());
  const [editing, setEditing] = useState<{ id?: string; name: string; items: string } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: orpc.theme.list.key() });
  const save = useMutation({
    mutationFn: (e: { id?: string; name: string; items: string }) =>
      client.theme.save({
        ...(e.id ? { id: e.id } : {}),
        name: e.name,
        items: e.items
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .map((l) => {
            const m = l.match(/^(.*?)\s*\(([^)]*)\)$/);
            return { label: (m?.[1] ?? l).trim(), tags: m?.[2] ? m[2].split('/').map((x) => x.trim()) : [] };
          }),
      }),
    onSuccess: () => {
      setEditing(null);
      refresh();
    },
    onError: (e) => toast(errMsg(e)),
  });
  const archive = useMutation({ mutationFn: (id: string) => client.theme.archive({ id }), onSuccess: refresh });
  return (
    <>
      <PageHeader
        title="Theme library"
        description="Least recently served first: the list hosts pick from."
        action={<Button onClick={() => setEditing({ name: '', items: '' })}>Add theme</Button>}
      />
      {editing ? (
        <Card className="mb-4">
          <CardContent className="flex flex-col gap-3 pt-4 sm:pt-5">
            <div>
              <Label>Name</Label>
              <Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            </div>
            <div>
              <Label>Items, one per line. Dietary tags in brackets: Pancakes (GF/DF)</Label>
              <Textarea className="min-h-32" value={editing.items} onChange={(e) => setEditing({ ...editing, items: e.target.value })} />
            </div>
            <div className="flex gap-2">
              <Button disabled={!editing.name} onClick={() => save.mutate(editing)}>
                Save
              </Button>
              <Button variant="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}
      <div className="rounded-lg border bg-card">
        {q.data?.map((x) => (
          <div key={x.id} className="flex flex-wrap items-start justify-between gap-2 border-b px-4 py-3 last:border-0">
            <div>
              <div className="font-medium">{x.name}</div>
              <div className="text-[14px] text-muted-foreground">
                {x.items.map((i) => i.label + (i.tags.length ? ` (${i.tags.join('/')})` : '')).join(', ') || 'No items'}
              </div>
            </div>
            <div className="flex items-center gap-2 text-[14px] text-muted-foreground">
              {x.planned ? <Badge variant="accent">Planned {fmtDay(x.planned)}</Badge> : null}
              {x.lastServed ? `Last served ${fmtDay(x.lastServed)}` : 'Never served'}
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  setEditing({
                    id: x.id,
                    name: x.name,
                    items: x.items.map((i) => i.label + (i.tags.length ? ` (${i.tags.join('/')})` : '')).join('\n'),
                  })
                }
              >
                Edit
              </Button>
              <Button size="sm" variant="ghost" onClick={() => archive.mutate(x.id)}>
                Archive
              </Button>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

export function AllergiesPage() {
  const qc = useQueryClient();
  const all = useCan().can('meals.manage');
  const q = useQuery(orpc.dietary.household.queryOptions({ input: { all } }));
  const set = useMutation({
    mutationFn: (v: { personId: string; allergies: string[]; note: string }) => client.dietary.set(v),
    onSuccess: () => qc.invalidateQueries({ queryKey: orpc.dietary.household.key() }),
    onError: (e) => toast(errMsg(e)),
  });
  return (
    <>
      <PageHeader title="Allergies and dietary notes" description="Everyone can see these. You can edit your own household." />
      <div className="rounded-lg border bg-card">
        {q.data?.map((p) => (
          <div key={p.personId} className="border-b px-4 py-3 last:border-0">
            <div className="mb-1 font-medium">
              {p.name} <span className="text-[13px] font-normal text-muted-foreground">{p.household}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ALLERGY_TAGS.map((a) => {
                const on = p.allergies.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    disabled={!p.editable}
                    aria-pressed={on}
                    onClick={() =>
                      set.mutate({
                        personId: p.personId,
                        allergies: on ? p.allergies.filter((x) => x !== a) : [...p.allergies, a],
                        note: p.note,
                      })
                    }
                    className={`min-h-9 rounded-full border px-3 text-[14px] ${on ? 'border-primary bg-accent text-primary' : 'text-muted-foreground'}`}
                  >
                    {a}
                  </button>
                );
              })}
            </div>
            {p.editable ? (
              <Input
                className="mt-2"
                defaultValue={p.note}
                placeholder="Note (for example: no spicy food)"
                onBlur={(e) =>
                  e.target.value !== p.note && set.mutate({ personId: p.personId, allergies: p.allergies, note: e.target.value })
                }
              />
            ) : p.note ? (
              <div className="mt-1 text-[14px]">{p.note}</div>
            ) : null}
          </div>
        ))}
      </div>
    </>
  );
}

export function MealsSettingsPage() {
  const q = useQuery(orpc.settings.get.queryOptions());
  if (!q.data) return <div className="h-40 animate-pulse rounded-lg bg-muted" />;
  return <SettingsForm initial={q.data.settings} kinds={q.data.kinds} people={q.data.people} />;
}

function SettingsForm({
  initial,
  kinds,
  people,
}: {
  initial: MealsSettings;
  kinds: { key: string; label: string }[];
  people: { id: string; name: string }[];
}) {
  const [s, setS] = useState(initial);
  useEffect(() => setS(initial), [initial]);
  const save = useMutation({
    mutationFn: () => client.settings.save(s),
    onSuccess: () => toast('Saved'),
    onError: (e) => toast(errMsg(e)),
  });
  const toggle = (k: 'mealKinds' | 'communionKinds', key: string, on: boolean) =>
    setS({ ...s, [k]: on ? [...s[k], key] : s[k].filter((x) => x !== key) });
  return (
    <>
      <PageHeader title="Meals settings" />
      <div className="flex max-w-2xl flex-col gap-5">
        <fieldset>
          <legend className="mb-1 text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">
            Communion items and who brings them
          </legend>
          {s.communion.map((c, i) => (
            <div key={c.key} className="mb-2 flex flex-wrap items-center gap-2">
              <Input
                className="w-40"
                value={c.label}
                onChange={(e) => setS({ ...s, communion: s.communion.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })}
              />
              <Select
                className="w-56"
                value={c.defaultPersonId ?? 'none'}
                onValueChange={(v) =>
                  setS({ ...s, communion: s.communion.map((x, j) => (j === i ? { ...x, defaultPersonId: v === 'none' ? null : v } : x)) })
                }
                options={[{ value: 'none', label: 'Nobody by default' }, ...people.map((p) => ({ value: p.id, label: p.name }))]}
              />
              <Button variant="ghost" size="sm" onClick={() => setS({ ...s, communion: s.communion.filter((_, j) => j !== i) })}>
                Remove
              </Button>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              setS({ ...s, communion: [...s.communion, { key: `item-${Date.now()}`, label: 'New item', defaultPersonId: null }] })
            }
          >
            Add item
          </Button>
        </fieldset>
        {(['mealKinds', 'communionKinds'] as const).map((k) => (
          <fieldset key={k}>
            <legend className="mb-1 text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">
              {k === 'mealKinds' ? 'Meeting kinds with a meal' : 'Meeting kinds with communion'}
            </legend>
            <div className="flex flex-wrap gap-4">
              {kinds.map((x) => (
                <label key={x.key} className="flex items-center gap-2">
                  <Switch checked={s[k].includes(x.key)} onCheckedChange={(v) => toggle(k, x.key, v)} />
                  {x.label}
                </label>
              ))}
            </div>
          </fieldset>
        ))}
        <Button className="self-start" onClick={() => save.mutate()}>
          Save
        </Button>
      </div>
    </>
  );
}
