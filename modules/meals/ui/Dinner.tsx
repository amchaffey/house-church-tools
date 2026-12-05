import { type PageItemProps, useMutation, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { bubblePath } from '@hct/contracts';
import { Badge, Button, Card, CardContent, Input, Label, cn, toast } from '@hct/ui';
import { Check, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { client, errMsg, orpc } from './api.ts';
import { type CountState, CountSteppers } from './Stepper.tsx';

const NAME_KEY = 'hct-guest-name';
const readName = () => {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
};
const clean = (v: string) => v.trim().replace(/\s+/g, ' ');

const H = ({ children, hint }: { children: string; hint?: string }) => (
  <div className="mb-2 flex items-baseline justify-between gap-3">
    <h2 className="text-[16px] font-semibold">{children}</h2>
    {hint ? <span className="text-[13px] text-muted-foreground">{hint}</span> : null}
  </div>
);

function Segmented({ value, onChange }: { value: 'yes' | 'no'; onChange: (v: 'yes' | 'no') => void }) {
  return (
    <div role="radiogroup" aria-label="Are you coming?" className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
      {(
        [
          ['yes', "I'm coming"],
          ['no', "Can't make it"],
        ] as const
      ).map(([k, label]) => (
        <button
          key={k}
          type="button"
          role="radio"
          aria-checked={value === k}
          onClick={() => onChange(k)}
          className={cn(
            'h-10 rounded-md text-[15px] font-medium transition-colors',
            value === k ? 'bg-card text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

const guestLine = (g: { name: string; adults: number; kids3Up: number; kidsUnder3: number }) => {
  const more = g.adults + g.kids3Up + g.kidsUnder3 - 1;
  return `Guest: ${g.name}${more > 0 ? ` +${more}` : ''}`;
};

/** Status line on the page button: the food count and what is still open. Same query as the bubble, so one request. */
export function DinnerStatus({ item, slug }: PageItemProps) {
  const q = useQuery(orpc.dinner.get.queryOptions({ input: { slug, itemId: item.id } }));
  const d = q.data;
  if (!d) return <>{item.subtitle ?? ''}</>;
  const open = d.items.filter((i) => !i.standing && !i.claimedBy).length;
  return (
    <>
      {d.headcount.food} for food · {open === 0 ? 'everything is claimed' : `${open} ${open === 1 ? 'item' : 'items'} to claim`}
    </>
  );
}

/** The Dinner bubble: RSVP, food count, items to claim, communion, allergies. Members (session or signed link) and guests. */
export function DinnerPage({ item, slug, viewer }: PageItemProps) {
  const qc = useQueryClient();
  const base = { slug, itemId: item.id };
  const member = viewer.personId !== null;
  // a guest's name is kept on this phone; the server marks that guest's own claims (it never sends other guests' names to a guest)
  const [typed, setTyped] = useState(readName);
  const [savedName, setSavedName] = useState(() => clean(readName()));
  const q = useQuery(orpc.dinner.get.queryOptions({ input: { ...base, ...(!member && savedName ? { name: savedName } : {}) } }));
  const refresh = () => qc.invalidateQueries({ queryKey: orpc.dinner.key() });
  const fail = (e: unknown) => toast(errMsg(e));
  const d = q.data;

  const name = clean(typed);
  const remember = () => {
    setSavedName(name);
    try {
      localStorage.setItem(NAME_KEY, name);
    } catch {}
  };
  const mine = useQuery({
    ...orpc.dinner.mine.queryOptions({ input: { ...base, name } }),
    enabled: !member && name.length > 0,
  });

  const [answer, setAnswer] = useState<'yes' | 'no'>('yes');
  const [v, setV] = useState<CountState>({ adults: 1, kids3Up: 0, kidsUnder3: 0, guests: 0 });
  const [loaded, setLoaded] = useState(false);
  const mineData = mine.data;
  const saved = member ? d?.rsvp : mineData ? { answer: 'yes' as const, ...mineData, guests: 0 } : null;
  const mineSettled = member || name === '' || !mine.isPending;
  useEffect(() => {
    if (loaded || !d || !mineSettled) return;
    const fromEmail = new URLSearchParams(window.location.search).get('answer');
    const pre = fromEmail === 'yes' || fromEmail === 'no' ? fromEmail : null;
    setAnswer(pre ?? saved?.answer ?? 'yes');
    setV(saved?.answer === 'yes' ? { ...saved } : member ? d.defaults : { adults: 1, kids3Up: 0, kidsUnder3: 0, guests: 0 });
    setLoaded(true);
  }, [loaded, d, mineSettled, saved, member]);

  const save = useMutation({
    mutationFn: () => client.dinner.rsvp({ ...base, answer, counts: { ...v, guests: member ? v.guests : 0 }, ...(member ? {} : { name }) }),
    onSuccess: () => {
      remember();
      toast(answer === 'yes' ? "You're coming" : "You can't make it");
      refresh();
      qc.invalidateQueries({ queryKey: orpc.dinner.mine.key() });
    },
    onError: fail,
  });
  const claim = useMutation({
    mutationFn: (mealItemId: string) => client.dinner.claim({ ...base, mealItemId, ...(member ? {} : { name }) }),
    onSuccess: () => {
      remember();
      refresh();
    },
    onError: (e) => {
      fail(e);
      refresh();
    },
  });
  const unclaim = useMutation({
    mutationFn: (mealItemId: string) => client.dinner.unclaim({ ...base, mealItemId, ...(member ? {} : { name }) }),
    onSuccess: refresh,
    onError: fail,
  });
  const add = useMutation({ mutationFn: (label: string) => client.dinner.add({ ...base, label }), onSuccess: refresh, onError: fail });
  const [label, setLabel] = useState('');
  const [asking, setAsking] = useState<string | null>(null);

  if (q.isError) return <p className="text-destructive">{errMsg(q.error)}</p>;
  if (!d) return <div className="h-40 animate-pulse rounded-lg border bg-card" role="status" aria-label="Loading" />;

  const dirty =
    !saved ||
    saved.answer !== answer ||
    (answer === 'yes' && (['adults', 'kids3Up', 'kidsUnder3', 'guests'] as const).some((k) => saved[k] !== v[k]));
  const noPeople = answer === 'yes' && v.adults + v.kids3Up + v.kidsUnder3 + (member ? v.guests : 0) === 0;
  const canSave = !d.past && (member || name.length > 0) && !noPeople && !save.isPending;
  const regular = d.items.filter((i) => !i.standing);
  const standing = d.items.filter((i) => i.standing);
  const claimed = d.items.filter((i) => i.claimedBy).length;
  const isMine = (c: NonNullable<(typeof d.items)[number]['claimedBy']>) => c.mine;
  const startClaim = (id: string) => {
    if (member || name) claim.mutate(id);
    else setAsking(id);
  };

  const row = (i: (typeof d.items)[number]) => (
    <div key={i.id} className="border-b py-2.5 last:border-0">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 text-[15px] font-medium">
            {i.label}
            {i.tags.map((x) => (
              <Badge key={x}>{x}</Badge>
            ))}
          </div>
          {i.claimedBy && !isMine(i.claimedBy) ? <div className="text-[13px] text-muted-foreground">{i.claimedBy.label}</div> : null}
        </div>
        {!i.claimedBy ? (
          <Button size="sm" variant="outline" disabled={d.past || claim.isPending} onClick={() => startClaim(i.id)}>
            Claim
          </Button>
        ) : isMine(i.claimedBy) ? (
          <div className="flex items-center gap-1">
            <Badge variant="success">Yours</Badge>
            <Button size="sm" variant="ghost" disabled={d.past} onClick={() => unclaim.mutate(i.id)}>
              Release
            </Button>
          </div>
        ) : null}
      </div>
      {asking === i.id ? (
        <form
          className="mt-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name) return;
            setAsking(null);
            claim.mutate(i.id);
          }}
        >
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Your name" aria-label="Your name" autoFocus />
          <Button type="submit" disabled={!name}>
            Claim
          </Button>
        </form>
      ) : null}
    </div>
  );

  return (
    <div className="grid gap-3">
      <p className="px-1 text-[14px] text-muted-foreground">
        {d.day}
        {d.host ? ` · At the ${d.host} home` : ''}
      </p>

      <Card>
        <CardContent className="pt-4">
          <H hint={member ? (d.household ? `${d.household.name} household` : undefined) : 'As a guest'}>Are you coming?</H>
          {member && !d.household ? (
            <p className="text-[14px] text-muted-foreground">
              You are not in a household yet, so there is no RSVP. You can still claim items below.
            </p>
          ) : (
            <>
              {!member ? (
                <div className="mb-3 grid gap-1">
                  <Label htmlFor="guest-name">Your name</Label>
                  <Input
                    id="guest-name"
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    onBlur={remember}
                    autoComplete="name"
                    placeholder="First and last name"
                  />
                </div>
              ) : null}
              <Segmented value={answer} onChange={setAnswer} />
              {answer === 'yes' ? (
                <div className="mt-2">
                  <CountSteppers v={v} set={setV} noGuests={!member} />
                </div>
              ) : null}
              {d.past ? (
                <p className="mt-3 text-[14px] text-muted-foreground">This meeting has already happened.</p>
              ) : (
                <Button className="mt-3 w-full" disabled={!canSave || !dirty} onClick={() => save.mutate()}>
                  {!dirty ? (
                    <>
                      <Check /> Saved
                    </>
                  ) : (
                    'Save RSVP'
                  )}
                </Button>
              )}
              {noPeople ? (
                <p className="mt-2 text-[13px] text-muted-foreground">Add at least one person, or choose Can't make it.</p>
              ) : null}
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex items-center justify-between gap-4 pt-4">
          <div>
            <div className="tabular text-[34px] leading-none font-semibold">{d.headcount.food}</div>
            <div className="mt-1 text-[13.5px] text-muted-foreground">
              Food count · {d.headcount.households} {d.headcount.households === 1 ? 'household' : 'households'} coming ·{' '}
              {d.headcount.noReply} {d.headcount.noReply === 1 ? "hasn't" : "haven't"} answered
            </div>
          </div>
          {d.headcount.kidsUnder3 ? (
            <div className="shrink-0 text-right text-[13px] text-muted-foreground">
              +{d.headcount.kidsUnder3} under 3,
              <br />
              not counted
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-4">
          <H hint={`${claimed} of ${d.items.length} claimed`}>Bring something</H>
          {regular.length === 0 ? <p className="py-1 text-[14px] text-muted-foreground">Nothing on the list yet.</p> : regular.map(row)}
          {member ? (
            <form
              className="mt-2 flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (label.trim()) {
                  add.mutate(label.trim());
                  setLabel('');
                }
              }}
            >
              <Plus className="size-4 shrink-0 text-primary" />
              <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Add something" aria-label="Add something" />
              <Button type="submit" variant="secondary" disabled={!label.trim()}>
                Add
              </Button>
            </form>
          ) : null}
        </CardContent>
      </Card>

      {standing.length ? (
        <Card>
          <CardContent className="pt-4">
            <H>Communion</H>
            {standing.map(row)}
          </CardContent>
        </Card>
      ) : null}

      {member && d.guestRsvps.length ? (
        <Card>
          <CardContent className="pt-4">
            <H>Guests coming</H>
            {d.guestRsvps.map((g) => (
              <div key={g.id} className="py-1 text-[15px]">
                {guestLine(g)}
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardContent className="pt-4">
          {d.allergies ? (
            <>
              <H>Allergies of those coming</H>
              {d.allergies.groups.length === 0 && d.allergies.notes.length === 0 ? (
                <p className="text-[14px] text-muted-foreground">None listed.</p>
              ) : (
                <div className="grid gap-1 text-[14px]">
                  {d.allergies.groups.map((g) => (
                    <div key={g.allergy}>
                      <strong>{g.allergy}:</strong> {g.names.join(', ')}
                    </div>
                  ))}
                  {d.allergies.notes.map((n) => (
                    <div key={n.name}>
                      {n.name}: {n.note}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <>
              <H>Food allergies?</H>
              <p className="text-[14px] text-muted-foreground">
                Tell your host when you arrive.{' '}
                <a className="text-primary hover:underline" href={`/sign-in?next=${encodeURIComponent(bubblePath(slug, item.id))}`}>
                  Members sign in
                </a>{' '}
                to see the allergy list.
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
