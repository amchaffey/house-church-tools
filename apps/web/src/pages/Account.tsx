import { useMe } from '@hct/kernel-sdk/client';
import { Button, Input, Label, PageHeader, clearTheme, toast, useTheme } from '@hct/ui';
import { useState } from 'react';
import { authClient } from '../lib.ts';

/** Password and sign-in: change the password, or get an email link to set one (Google-only accounts). */
export function AccountPage() {
  const me = useMe();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { theme, chosen } = useTheme();
  return (
    <main className="mx-auto w-full max-w-[640px] px-4 py-6 sm:px-6 lg:px-8">
      <PageHeader title="Password and sign-in" description={`You sign in as ${me.user.email}, with Google or a password.`} />
      <section className="mb-4 rounded-lg border bg-card p-4 sm:p-5">
        <h2 className="mb-3 text-[16px]">Change password</h2>
        <form
          className="flex flex-col gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setErr(null);
            setBusy(true);
            const r = await authClient.changePassword({ currentPassword: cur, newPassword: next, revokeOtherSessions: true });
            setBusy(false);
            if (r.error) setErr('The current password does not match, or the new one is too short (8 or more characters).');
            else {
              setCur('');
              setNext('');
              toast('Password changed');
            }
          }}
        >
          <Label htmlFor="cur">Current password</Label>
          <Input id="cur" type="password" required autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
          <Label htmlFor="new">New password (8 or more characters)</Label>
          <Input
            id="new"
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
          {err ? (
            <p role="alert" className="text-[13px] text-destructive">
              {err}
            </p>
          ) : null}
          <div>
            <Button type="submit" disabled={busy}>
              Change password
            </Button>
          </div>
        </form>
      </section>
      <section className="mb-4 rounded-lg border bg-card p-4 sm:p-5">
        <h2 className="mb-1 text-[16px]">Light or dark</h2>
        <p className="mb-3 text-[14px] text-muted-foreground">
          {chosen
            ? `You chose ${theme} mode on this device. Select the moon or sun button at the top of any screen to switch.`
            : `Following your device (${theme} mode right now). Select the moon or sun button at the top of any screen to choose.`}
        </p>
        <Button variant="outline" disabled={!chosen} onClick={() => clearTheme()}>
          Match my device
        </Button>
      </section>
      <section className="rounded-lg border bg-card p-4 sm:p-5">
        <h2 className="mb-1 text-[16px]">No password yet, or forgot it?</h2>
        <p className="mb-3 text-[14px] text-muted-foreground">
          We will email {me.user.email} a link. It works once and expires in 1 hour. If you sign in with Google, you do not need a password.
        </p>
        <Button
          variant="outline"
          onClick={async () => {
            await authClient.requestPasswordReset({ email: me.user.email, redirectTo: '/reset-password' });
            toast('Link sent');
          }}
        >
          Email me a link
        </Button>
      </section>
    </main>
  );
}
