import { Button, Input, Label } from '@hct/ui';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { authClient } from '../lib.ts';
import { AuthCard } from './AuthCard.tsx';

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  return (
    <AuthCard
      title="Forgot password?"
      footer={
        <Link to="/sign-in" className="text-primary">
          Back to sign in
        </Link>
      }
    >
      {sent ? (
        <p>If that email is in our directory, a reset link is on its way. It works once and expires in 1 hour.</p>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            await authClient.requestPasswordReset({ email, redirectTo: '/reset-password' });
            setSent(true); // same screen for unknown emails: never reveals who is a member
          }}
        >
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <Button type="submit">Email me a reset link</Button>
        </form>
      )}
    </AuthCard>
  );
}

export function ResetPassword() {
  const token = new URLSearchParams(window.location.search).get('token');
  const [pw, setPw] = useState('');
  const [err, setErr] = useState<string | null>(null);
  if (!token)
    return (
      <AuthCard title="Reset link">
        <p>This reset link is not valid or has expired.</p>
      </AuthCard>
    );
  return (
    <AuthCard title="Choose a new password">
      <form
        className="flex flex-col gap-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const r = await authClient.resetPassword({ newPassword: pw, token });
          if (r.error) setErr('This reset link is not valid or has expired.');
          else window.location.assign('/sign-in');
        }}
      >
        <Label htmlFor="pw">New password (8 or more characters)</Label>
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
        <Button type="submit">Save password</Button>
      </form>
    </AuthCard>
  );
}
