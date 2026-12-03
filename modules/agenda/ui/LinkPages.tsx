import type { LinkPageProps } from '@hct/kernel-sdk/client';
import { useQuery } from '@hct/kernel-sdk/client';
import { Button, Card, CardContent, Textarea } from '@hct/ui';
import { useState } from 'react';
import { client, orpc } from './api.ts';

const Shell = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="mx-auto max-w-md p-4 pt-10">
    <Card>
      <CardContent className="flex flex-col gap-3 pt-5">
        <h1 className="text-xl font-semibold">{title}</h1>
        {children}
      </CardContent>
    </Card>
  </div>
);
const OpenApp = () => (
  <a className="text-primary" href="/agenda/outbox">
    Open the outbox
  </a>
);

/** Mark done: a confirm page; the write is a POST. */
export function DonePage(_: LinkPageProps) {
  const q = useQuery(orpc.link.doneInfo.queryOptions());
  const [state, setState] = useState<'idle' | 'done' | 'err'>('idle');
  const [note, setNote] = useState('');
  if (q.isError)
    return (
      <Shell title="Not available">
        This link cannot be used. <OpenApp />
      </Shell>
    );
  if (!q.data) return null;
  if (state === 'done' || q.data.status !== 'open')
    return (
      <Shell title={state === 'done' ? 'Marked done' : 'Already closed'}>
        {q.data.title}
        <OpenApp />
      </Shell>
    );
  return (
    <Shell title="Mark this done?">
      <p>{q.data.title}</p>
      <Textarea aria-label="Optional note" placeholder="Optional note" value={note} onChange={(e) => setNote(e.target.value)} />
      <Button
        onClick={async () => {
          try {
            await client.link.done({ note });
            setState('done');
          } catch {
            setState('err');
          }
        }}
      >
        Mark done
      </Button>
      {state === 'err' ? <p className="text-destructive">Something went wrong. Try again.</p> : null}
    </Shell>
  );
}

/** Post update: one field. */
export function UpdatePage(_: LinkPageProps) {
  const q = useQuery(orpc.link.updateInfo.queryOptions());
  const [sent, setSent] = useState(false);
  const [body, setBody] = useState('');
  if (q.isError)
    return (
      <Shell title="Not available">
        This link cannot be used. <OpenApp />
      </Shell>
    );
  if (!q.data) return null;
  if (sent)
    return (
      <Shell title="Update posted">
        {q.data.title}
        <OpenApp />
      </Shell>
    );
  return (
    <Shell title="Post an update">
      <p>{q.data.title}</p>
      <Textarea aria-label="Update" value={body} onChange={(e) => setBody(e.target.value)} />
      <Button
        disabled={!body.trim()}
        onClick={async () => {
          await client.link.update({ body });
          setSent(true);
        }}
      >
        Post update
      </Button>
    </Shell>
  );
}

export function CantMakeItPage(_: LinkPageProps) {
  const q = useQuery(orpc.link.cantInfo.queryOptions());
  const [sent, setSent] = useState(false);
  if (q.isError) return <Shell title="Not available">This link cannot be used.</Shell>;
  if (!q.data) return null;
  if (q.data.past)
    return (
      <Shell title={q.data.title}>
        This meeting is over.{' '}
        <a className="text-primary" href="/agenda">
          Open Agenda
        </a>
      </Shell>
    );
  if (sent) return <Shell title="Thanks">The shepherds will see that you can’t make it.</Shell>;
  return (
    <Shell title={`Can’t make ${q.data.title}?`}>
      <p>The shepherds will be told. This is not an RSVP count.</p>
      <Button
        onClick={async () => {
          await client.link.cant();
          setSent(true);
        }}
      >
        I can’t make it
      </Button>
    </Shell>
  );
}
