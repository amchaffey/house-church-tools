import { Button, Checkbox, Input, Label } from '@hct/ui';
import { Link, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import { authClient } from '../lib.ts';
import { safeNext } from '../page/util.ts';
import { AuthCard } from './AuthCard.tsx';

export function SignIn() {
  const { next } = useSearch({ strict: false }) as { next?: string };
  const after = safeNext(next) ?? '/';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await authClient.signIn.email({ email, password, rememberMe: remember });
    setBusy(false);
    if (r.error) setError('That email and password do not match.');
    else window.location.assign(after);
  }

  return (
    <AuthCard title="Sign in">
      <Button
        type="button"
        variant="outline"
        className="w-full"
        onClick={() => authClient.signIn.social({ provider: 'google', callbackURL: after })}
      >
        Continue with Google
      </Button>
      <div className="my-4 flex items-center gap-3 text-[13px] text-muted-foreground">
        <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
      </div>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1">
          <div className="flex justify-between">
            <Label htmlFor="password">Password</Label>
            <Link to="/forgot-password" className="text-[13px] text-primary">
              Forgot password?
            </Link>
          </div>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <label className="flex items-center gap-2 text-[15px]">
          <Checkbox checked={remember} onCheckedChange={(v) => setRemember(v === true)} /> Keep me signed in
        </label>
        {error ? (
          <p role="alert" className="text-[13px] text-destructive">
            {error}
          </p>
        ) : null}
        <Button type="submit" disabled={busy} className="w-full">
          Sign in
        </Button>
      </form>
    </AuthCard>
  );
}
