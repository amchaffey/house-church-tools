import { Button, Input, Label } from '@hct/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { authClient, kernel } from '../lib.ts';
import { AuthCard } from './AuthCard.tsx';

/** Invite link: works once, only to set up the account (Google or password). Afterwards it opens sign-in. */
export function InviteAccept() {
  const { token } = useParams({ strict: false }) as { token: string };
  const q = useQuery({ queryKey: ['invite', token], queryFn: () => kernel.invite.peek({ token }) });
  const [pw, setPw] = useState('');
  const [err, setErr] = useState<string | null>(null);
  if (q.isPending) return <AuthCard title="Welcome">Loading…</AuthCard>;
  if (!q.data?.valid)
    return (
      <AuthCard title="Link already used">
        <p>
          This invite link has been used.{' '}
          <Link to="/sign-in" className="text-primary">
            Sign in
          </Link>{' '}
          instead.
        </p>
      </AuthCard>
    );
  const { name, email } = q.data;
  return (
    <AuthCard title={`Welcome, ${name.split(' ')[0]}`}>
      <p className="mb-4 text-muted-foreground">Set up your account for {email}.</p>
      <Button variant="outline" className="w-full" onClick={() => authClient.signIn.social({ provider: 'google', callbackURL: '/' })}>
        Continue with Google
      </Button>
      <p className="my-3 text-center text-[13px] text-muted-foreground">
        Google sign-in works only with the email address above. Or choose a password:
      </p>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await kernel.invite.accept({ token, password: pw });
            const r = await authClient.signIn.email({ email: email ?? '', password: pw, rememberMe: true });
            if (r.error) throw new Error('sign-in');
            window.location.assign('/');
          } catch (e2) {
            setErr(e2 instanceof Error ? e2.message : 'Something went wrong');
          }
        }}
      >
        <Label htmlFor="pw">Password (8 or more characters)</Label>
        <Input
          id="pw"
          type="password"
          minLength={8}
          required
          autoComplete="new-password"
          value={pw}
          onChange={(e) => setPw(e.target.value)}
        />
        {err ? (
          <p role="alert" className="text-[13px] text-destructive">
            {err}
          </p>
        ) : null}
        <Button type="submit">Set up my account</Button>
      </form>
    </AuthCard>
  );
}
