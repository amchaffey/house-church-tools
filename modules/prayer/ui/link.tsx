import type { LinkPageProps } from '@hct/kernel-sdk/client';
import { Button, Card, CardContent } from '@hct/ui';
import { useState } from 'react';
import { client } from './api.ts';

/** Landing page for the signed "Pause reminders" email link. Writes only after the confirm button (POST). */
export function PausePage({ link }: LinkPageProps) {
  const [state, setState] = useState<'ask' | 'paused' | 'resumed' | 'error'>('ask');
  async function run(fn: () => Promise<unknown>, next: 'paused' | 'resumed') {
    try {
      await fn();
      setState(next);
    } catch {
      setState('error');
    }
  }
  return (
    <div className="mx-auto max-w-md p-6">
      <Card>
        <CardContent className="flex flex-col gap-4 pt-5">
          <h1 className="text-[20px]">Prayer reminders</h1>
          {state === 'ask' ? (
            <>
              <p>Pause prayer reminder emails for {link.person.name}? Your schedule and list are kept.</p>
              <Button onClick={() => run(() => client.pauseByLink(), 'paused')}>Pause reminders</Button>
            </>
          ) : null}
          {state === 'paused' ? (
            <>
              <p>Reminders are paused. You can turn them back on in Prayer settings.</p>
              <Button variant="outline" onClick={() => run(() => client.resumeByLink(), 'resumed')}>
                Undo
              </Button>
            </>
          ) : null}
          {state === 'resumed' ? <p>Reminders are back on.</p> : null}
          {state === 'error' ? <p>Something went wrong. Open Prayer and change the schedule there.</p> : null}
          <a className="text-primary underline" href="/prayer/settings">
            Open reminder settings
          </a>
        </CardContent>
      </Card>
    </div>
  );
}
