import type { LinkPageProps } from '@hct/kernel-sdk/client';
import { useMutation, useQuery } from '@hct/kernel-sdk/client';
import { Button, Card, CardContent } from '@hct/ui';
import { type ReactNode, useEffect, useState } from 'react';
import { client, errMsg, orpc } from './api.ts';
import { CountSteppers, type CountState } from './Stepper.tsx';

const Shell = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="mx-auto flex min-h-screen max-w-md items-center px-4">
    <Card className="w-full">
      <CardContent className="pt-6">
        <h1 className="mb-3 text-2xl font-semibold">{title}</h1>
        {children}
      </CardContent>
    </Card>
  </div>
);

export function RsvpLinkPage(_: LinkPageProps) {
  const q = useQuery(orpc.link.rsvpInfo.queryOptions());
  const [v, setV] = useState<CountState>({ adults: 1, kids3Up: 0, kidsUnder3: 0, guests: 0 });
  const [answer, setAnswer] = useState<'yes' | 'no'>('yes');
  useEffect(() => {
    const d = q.data;
    if (d?.found) {
      setV(d.current && d.current.answer === 'yes' ? d.current : d.defaults);
      setAnswer(d.answer ?? d.current?.answer ?? 'yes');
    }
  }, [q.data]);
  const save = useMutation({ mutationFn: () => client.link.rsvp({ answer, ...v }) });
  const d = q.data;
  if (q.isPending) return <Shell title="One moment">Loading...</Shell>;
  if (!d?.found) return <Shell title="Not found">This meeting has no meal page.</Shell>;
  const app = (
    <a className="text-primary" href={`/meals/meeting/${d.meetingId}`}>
      Open the meal page in the app
    </a>
  );
  if (d.past || d.cancelled) return <Shell title={d.cancelled ? 'Cancelled' : 'Already happened'}>{app}</Shell>;
  if (!d.household) return <Shell title="No household">We could not find your household. {app}</Shell>;
  if (save.isSuccess)
    return (
      <Shell title={answer === 'yes' ? "You're coming" : "You can't make it"}>
        {answer === 'yes' ? (
          <p className="mb-2">
            {v.adults} adults, {v.kids3Up} kids 3 and up, {v.kidsUnder3} under 3, {v.guests} guests on {d.day}.
          </p>
        ) : (
          <p className="mb-2">Thank you for letting us know.</p>
        )}
        {d.openItems.length ? <p className="mb-2 text-[14px]">Still needed: {d.openItems.join(', ')}.</p> : null}
        {app}
      </Shell>
    );
  return (
    <Shell title={`${d.day}: ${answer === 'yes' ? 'Coming' : "Can't make it"}`}>
      <p className="mb-2 text-[14px] text-muted-foreground">
        The {d.household} household. {d.headcount} for food so far.
      </p>
      {answer === 'yes' ? <CountSteppers v={v} set={setV} /> : null}
      {save.isError ? <p className="my-2 text-destructive">{errMsg(save.error)}</p> : null}
      <Button className="mt-3 w-full" onClick={() => save.mutate()} disabled={save.isPending}>
        Confirm
      </Button>
      <button
        type="button"
        className="mt-2 w-full text-center text-[14px] text-primary"
        onClick={() => setAnswer(answer === 'yes' ? 'no' : 'yes')}
      >
        {answer === 'yes' ? "Actually, we can't make it" : 'Actually, we are coming'}
      </button>
    </Shell>
  );
}
