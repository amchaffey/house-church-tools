import {
  Avatar,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Input,
  PageHeader,
  UiLink,
  toast,
} from '@hct/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MailPlus, MoreHorizontal, Search } from 'lucide-react';
import { useState } from 'react';
import { kernel } from '../lib.ts';
import { AdminFrame, errText } from './common.tsx';

const STATUS = { active: ['Active', 'success'], invited: ['Invited', 'warning'], not_invited: ['Not invited', 'default'] } as const;

export function Accounts() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'accounts'], queryFn: () => kernel.accounts.list() });
  const [s, setS] = useState('');
  const done = () => qc.invalidateQueries({ queryKey: ['admin', 'accounts'] });
  const invite = useMutation({
    mutationFn: (personId: string) => kernel.accounts.invite({ personId }),
    onSuccess: () => {
      toast('Invite sent');
      done();
    },
    onError: (e) => toast(errText(e)),
  });
  const reset = useMutation({
    mutationFn: (personId: string) => kernel.accounts.sendReset({ personId }),
    onSuccess: () => toast('Password reset email sent'),
    onError: (e) => toast(errText(e)),
  });
  const signOut = useMutation({
    mutationFn: (personId: string) => kernel.accounts.signOutEverywhere({ personId }),
    onSuccess: () => toast('Signed out everywhere'),
    onError: (e) => toast(errText(e)),
  });
  const inviteAll = useMutation({
    mutationFn: async () => {
      const todo = (q.data ?? []).filter((p) => p.status === 'not_invited' && p.email);
      for (const p of todo) await kernel.accounts.invite({ personId: p.personId });
      return todo.length;
    },
    onSuccess: (n) => {
      toast(`${n} ${n === 1 ? 'invite' : 'invites'} sent`);
      done();
    },
    onError: (e) => toast(errText(e)),
  });
  const rows = (q.data ?? []).filter((p) => !s || `${p.name} ${p.email ?? ''}`.toLowerCase().includes(s.toLowerCase()));
  const pending = (q.data ?? []).filter((p) => p.status === 'not_invited' && p.email).length;
  return (
    <AdminFrame>
      <PageHeader title="Accounts" description="Who can sign in. Everyone has their own email, and that email is their account." />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative min-w-[220px] flex-1 basis-60">
          <Search className="pointer-events-none absolute top-3 left-3 size-4 text-muted-foreground" />
          <span className="sr-only">Search accounts</span>
          <Input className="pl-9" type="search" placeholder="Search email or name" value={s} onChange={(e) => setS(e.target.value)} />
        </label>
        <Button variant="outline" disabled={pending === 0 || inviteAll.isPending} onClick={() => inviteAll.mutate()}>
          <MailPlus /> Invite all not invited ({pending})
        </Button>
      </div>
      {q.isPending ? (
        <div className="h-48 animate-pulse rounded-lg border bg-card" role="status" aria-label="Loading" />
      ) : rows.length === 0 ? (
        <EmptyState text="No one matches." />
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-lg border bg-card sm:block">
            <table className="w-full border-collapse text-[14px]">
              <thead className="bg-muted text-left">
                <tr>
                  {['Person', 'Email (login)', 'Status', 'Last sign-in', ''].map((h) => (
                    <th key={h} className="h-10 px-3 text-[13px] font-semibold text-muted-foreground">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.personId} className="border-t">
                    <td className="px-3 py-2.5">
                      <PersonLink p={p} />
                    </td>
                    <td className="px-3 py-2.5">{p.email ?? <span className="text-muted-foreground">No email</span>}</td>
                    <td className="px-3 py-2.5">
                      <Badge variant={STATUS[p.status][1]}>{STATUS[p.status][0]}</Badge>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {p.lastSignIn ? (
                        new Date(p.lastSignIn).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                      ) : (
                        <span className="text-muted-foreground">never</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <RowActions p={p} invite={invite.mutate} reset={reset.mutate} signOut={signOut.mutate} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="grid gap-2 sm:hidden">
            {rows.map((p) => (
              <li key={p.personId} className="grid gap-1.5 rounded-lg border bg-card p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <PersonLink p={p} />
                  <Badge variant={STATUS[p.status][1]}>{STATUS[p.status][0]}</Badge>
                </div>
                <div className="text-[14px] text-muted-foreground">{p.email ?? 'No email'}</div>
                <div className="flex justify-end">
                  <RowActions p={p} invite={invite.mutate} reset={reset.mutate} signOut={signOut.mutate} />
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="mt-3 text-[13px] text-muted-foreground">
        Someone with no email has no sign-in yet. Add their email on their profile first.
      </p>
    </AdminFrame>
  );
}

type Row = { personId: string; name: string; email: string | null; status: 'active' | 'invited' | 'not_invited' };

function PersonLink({ p }: { p: Row }) {
  return (
    <UiLink to={`/people/person/${p.personId}`} className="flex items-center gap-2.5 font-medium hover:underline">
      <Avatar person={{ id: p.personId, name: p.name }} size={24} />
      {p.name}
    </UiLink>
  );
}

function RowActions(props: { p: Row; invite: (id: string) => void; reset: (id: string) => void; signOut: (id: string) => void }) {
  const { p } = props;
  if (!p.email) return null;
  return (
    <div className="flex items-center justify-end gap-1">
      {p.status === 'active' ? (
        <Button size="sm" variant="ghost" onClick={() => props.reset(p.personId)}>
          Send password reset
        </Button>
      ) : (
        <Button size="sm" variant="outline" onClick={() => props.invite(p.personId)}>
          {p.status === 'invited' ? 'Resend invite' : 'Invite'}
        </Button>
      )}
      {p.status === 'active' ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost" aria-label={`More for ${p.name}`}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onSelect={() => props.signOut(p.personId)}>Sign out everywhere</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}
