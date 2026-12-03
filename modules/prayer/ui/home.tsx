import { useNavigate, useQuery } from '@hct/kernel-sdk/client';
import { Avatar, Button, Card, CardContent, Chip, EmptyState, Input, PageHeader, Sheet, SheetContent, UiLink, toast } from '@hct/ui';
import { BellOff, CalendarClock, Check, HandHeart, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { CaptureHost } from './capture.tsx';
import { client, fmtDate, fmtWhen, orpc, useRefresh } from './api.ts';

function AddPeopleSheet(props: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const refresh = useRefresh();
  const [q, setQ] = useState('');
  const found = useQuery(orpc.searchPeople.queryOptions({ input: { q } }));
  const [picked, setPicked] = useState<string[]>([]);
  async function save() {
    await client.addToList({ personIds: picked });
    toast(picked.length === 1 ? 'Added to your list' : `${picked.length} people added to your list`);
    setPicked([]);
    refresh();
    props.onOpenChange(false);
  }
  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent
        title="Add people"
        description="Choose who you want to pray for. They go into your next reminder email."
        footer={
          <Button disabled={!picked.length} onClick={save}>
            Add {picked.length || ''} to my list
          </Button>
        }
      >
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people" aria-label="Search people" className="mb-3" />
        <div className="flex flex-col">
          {(found.data ?? []).map((p) => {
            const on = picked.includes(p.id);
            return (
              <button
                key={p.id}
                type="button"
                disabled={p.onList}
                onClick={() => setPicked(on ? picked.filter((x) => x !== p.id) : [...picked, p.id])}
                className="flex min-h-12 items-center gap-3 rounded-md px-2 text-left hover:bg-muted disabled:opacity-60"
              >
                <Avatar person={p} />
                <span className="flex-1 text-[15px]">{p.name}</span>
                {p.onList ? (
                  <span className="text-[13px] text-muted-foreground">On your list</span>
                ) : on ? (
                  <Check className="size-4 text-primary" />
                ) : null}
              </button>
            );
          })}
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function Home() {
  const navigate = useNavigate();
  const data = useQuery(orpc.overview.queryOptions());
  const [adding, setAdding] = useState(false);
  const d = data.data;

  async function prayNow() {
    const batch = await client.session();
    const first = batch[0];
    if (!first) return toast('Add people to your list first.');
    navigate({
      to: '/prayer/p/$personId',
      params: { personId: first.personId },
      search: { session: 0, ids: batch.map((b) => b.personId).join(',') },
    } as never);
  }

  const banner = !d
    ? null
    : !d.reminder
      ? {
          icon: CalendarClock,
          text: d.people.length ? 'You have no reminder schedule yet.' : 'Add people and you will get a reminder email.',
        }
      : d.reminder.paused
        ? { icon: BellOff, text: 'Reminders are paused.' }
        : {
            icon: CalendarClock,
            text: `Next reminder ${d.reminder.nextSendAt ? fmtWhen(d.reminder.nextSendAt, d.timezone) : ''}${
              d.reminder.people.length ? `: ${d.reminder.people.map((p) => p.name).join(', ')}` : ''
            }`,
          };

  return (
    <>
      <PageHeader
        title="My prayer list"
        description="The people you pray for, and what they have asked."
        action={
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="outline" onClick={prayNow} disabled={!d?.people.length}>
              <HandHeart /> Pray now
            </Button>
            <Button variant="outline" onClick={() => setAdding(true)}>
              <UserPlus /> Add people
            </Button>
            <CaptureHost label="Request" />
          </div>
        }
      />
      {banner ? (
        <Card className="mb-6 bg-hue-gold-tint">
          <CardContent className="flex flex-wrap items-center gap-3 pt-4 sm:pt-5">
            <banner.icon className="size-5 text-hue-gold" strokeWidth={1.75} />
            <span className="min-w-0 flex-1 text-[15px]">{banner.text}</span>
            <UiLink to="/prayer/settings" className="text-[14px] font-medium text-primary underline">
              Change schedule
            </UiLink>
          </CardContent>
        </Card>
      ) : null}

      {d && d.people.length === 0 ? (
        <EmptyState
          icon={HandHeart}
          text="Your list is empty. Add the people you want to pray for."
          action={<Button onClick={() => setAdding(true)}>Add people</Button>}
        />
      ) : null}

      <div className="flex flex-col gap-2">
        {d?.people.map((p) => (
          <UiLink key={p.personId} to={`/prayer/p/${p.personId}`} className="block rounded-lg border bg-card p-4 hover:shadow-hover">
            <div className="flex items-start gap-3">
              <Avatar person={{ id: p.personId, name: p.name }} size={40} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{p.name}</span>
                  {p.household ? <span className="text-[13px] text-muted-foreground">{p.household}</span> : null}
                </div>
                {p.newest ? (
                  <p className="mt-0.5 line-clamp-2 text-[15px] text-muted-foreground">
                    {p.newest.body} <span className="text-[13px]">({p.newest.askedAgo})</span>
                  </p>
                ) : (
                  <p className="mt-0.5 text-[15px] text-muted-foreground">No open requests.</p>
                )}
              </div>
              <Chip hue={p.openCount ? 'gold' : undefined} className="tabular">
                {p.openCount} open
              </Chip>
            </div>
          </UiLink>
        ))}
      </div>

      {d && d.answered.length > 0 ? (
        <section className="mt-8">
          <h2 className="mb-3 text-[17px]">Answered in the last 30 days</h2>
          <div className="flex gap-3 overflow-x-auto pb-2">
            {d.answered.map((a) => (
              <UiLink key={a.id} to={`/prayer/p/${a.personId}`} className="w-64 shrink-0 rounded-lg border bg-success-bg p-3">
                <div className="text-[13px] font-semibold text-success">
                  {a.name} · {a.resolvedOn ? fmtDate(a.resolvedOn) : ''}
                </div>
                <p className="mt-1 line-clamp-3 text-[14px]">{a.body}</p>
                {a.answerNote ? <p className="mt-1 line-clamp-2 text-[13px] text-muted-foreground">{a.answerNote}</p> : null}
              </UiLink>
            ))}
          </div>
        </section>
      ) : null}
      <AddPeopleSheet open={adding} onOpenChange={setAdding} />
    </>
  );
}
