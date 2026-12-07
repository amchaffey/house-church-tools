import { personRef } from '@hct/contracts';
import type { Section } from '@hct/contracts';
import { Slot, useCan, useCapability, useMe, useModuleUis, useMutation, useParams, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import {
  Avatar,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Label,
  Sheet,
  SheetContent,
  Textarea,
  ToolIcon,
  UiLink,
  toast,
} from '@hct/ui';
import { ArrowLeft, Globe, Lock, MoreHorizontal, NotebookPen, Pencil, Plus, Users } from 'lucide-react';
import { useState } from 'react';
import { client, orpc } from './api.ts';
import { PersonSheet } from './EditSheet.tsx';
import { FieldValue } from './fields.tsx';
import { StatusBadge, VisibilityPicker, formatBirthday, useMeta } from './common.tsx';

const VIS_ICON = {
  private: <Lock className="size-3.5" />,
  leaders: <Users className="size-3.5" />,
  community: <Globe className="size-3.5" />,
};
const VIS_LABEL = { private: 'Private', leaders: 'Leaders', community: 'House church' } as const;

export function ProfileRoute() {
  const { personId } = useParams();
  return <Profile personId={personId as string} />;
}
export function MyProfile() {
  const me = useMe();
  return <Profile personId={me.user.personId} />;
}

function Profile({ personId }: { personId: string }) {
  const meta = useMeta();
  const q = useQuery(orpc.get.queryOptions({ input: { id: personId } }));
  const { can } = useCan();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [noting, setNoting] = useState(false);
  const data = q.data;
  const person = data?.person;

  const refresh = () => {
    for (const k of [orpc.get.key(), orpc.list.key(), orpc.stats.key(), orpc.households.key()]) qc.invalidateQueries({ queryKey: k });
  };
  const archive = useMutation({
    mutationFn: (archived: boolean) => client.archive({ id: personId, archived }),
    onSuccess: (_r, archived) => {
      refresh();
      toast(archived ? 'Person archived' : 'Person restored', {
        action: { label: 'Undo', onClick: () => archive.mutate(!archived) },
      });
    },
    onError: (e) => toast(e instanceof Error ? e.message : 'Could not archive'),
  });
  const setStatus = useMutation({
    mutationFn: (status: string) => client.setStatus({ id: personId, status }),
    onSuccess: refresh,
  });

  if (q.isPending) return <div className="h-64 animate-pulse rounded-lg border bg-card" role="status" aria-label="Loading" />;
  if (q.isError || !data || !person)
    return (
      <EmptyState
        icon={Users}
        text="This person is not in the directory."
        action={
          <Button asChild variant="outline">
            <UiLink to="/people">Back to the directory</UiLink>
          </Button>
        }
      />
    );

  const statusLabel = meta.data?.statuses.find((s) => s.key === person.status)?.label;
  const groups = (meta.data?.groups ?? []).filter((g) => person.groupIds.includes(g.id));
  const fields = (meta.data?.fields ?? []).filter((f) => person.custom[f.key] !== undefined);
  const first = person.firstName;
  const notAttending = person.status === 'not_attending';

  return (
    <>
      <UiLink to="/people" className="mb-3 inline-flex items-center gap-1 text-[13px] text-primary hover:underline">
        <ArrowLeft className="size-4" /> Directory
      </UiLink>

      <div className="mb-4 flex flex-wrap items-center gap-4">
        <Avatar person={{ id: person.id, name: person.name }} size={64} />
        <div className="min-w-[200px] flex-1">
          <h1 className="text-[26px] leading-8 sm:text-[28px] sm:leading-[34px]">{person.name}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <StatusBadge status={person.status} label={statusLabel} />
            {person.archived ? <Badge variant="outline">Archived</Badge> : null}
            {person.role === 'child' ? <Badge>Child</Badge> : null}
            {groups.map((g) => (
              <span key={g.id} className="inline-flex h-[22px] items-center rounded-full bg-muted px-2 text-[12px] font-medium">
                {g.name}
              </span>
            ))}
          </div>
        </div>
        {data.canEdit ? (
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setEditing(true)}>
              <Pencil /> Edit
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="More">
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {meta.data?.statuses
                  .filter((s) => s.key !== person.status)
                  .map((s) => (
                    <DropdownMenuItem key={s.key} onSelect={() => setStatus.mutate(s.key)}>
                      Mark as {s.label.toLowerCase()}
                    </DropdownMenuItem>
                  ))}
                {!data.isMe ? (
                  <DropdownMenuItem onSelect={() => archive.mutate(!person.archived)}>
                    {person.archived ? 'Restore person' : 'Archive person'}
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ) : null}
      </div>

      {notAttending ? (
        <p className="mb-4 rounded-md bg-muted px-3 py-2 text-[14px]">
          {first} is marked as not attending, so they are left out of the member list and pickers.
        </p>
      ) : null}

      <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="Actions">
        <Slot name="person.actions" props={{ person: personRef(person.id) }} />
        <Button variant="outline" size="sm" onClick={() => setNoting(true)}>
          <NotebookPen /> Note
        </Button>
      </div>

      <div className="grid gap-4 min-[900px]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="grid content-start gap-4">
          <FromOtherTools personId={person.id} />
          <Notes personId={person.id} notes={data.notes} onAdd={() => setNoting(true)} onChanged={refresh} />
        </div>
        <div className="grid content-start gap-4">
          <Card title="Contact">
            <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-4 gap-y-2 text-[14px]">
              <dt className="text-muted-foreground">Email</dt>
              <dd className="break-words">
                {person.email ? (
                  <a className="text-primary hover:underline" href={`mailto:${person.email}`}>
                    {person.email}
                  </a>
                ) : (
                  <None />
                )}
              </dd>
              <dt className="text-muted-foreground">Phone</dt>
              <dd className="tabular">
                {person.phone ? (
                  <a className="text-primary hover:underline" href={`tel:${person.phone}`}>
                    {person.phone}
                  </a>
                ) : (
                  <None />
                )}
              </dd>
              <dt className="text-muted-foreground">Address</dt>
              <dd>
                {person.effectiveAddress ? (
                  <>
                    {person.effectiveAddress}
                    {!person.address && data.household?.address ? (
                      <span className="text-[13px] text-muted-foreground"> (household)</span>
                    ) : null}
                  </>
                ) : (
                  <None />
                )}
              </dd>
              {person.birthday ? (
                <>
                  <dt className="text-muted-foreground">Birthday</dt>
                  <dd>{formatBirthday(person.birthday)}</dd>
                </>
              ) : null}
              {person.gender ? (
                <>
                  <dt className="text-muted-foreground">Gender</dt>
                  <dd className="capitalize">{person.gender}</dd>
                </>
              ) : null}
            </dl>
          </Card>
          <Card title="Household">
            {data.household ? (
              <>
                <div className="mb-2 font-semibold">{data.household.name}</div>
                <div className="grid gap-2">
                  {data.household.members.map((m) => (
                    <UiLink
                      key={m.personId}
                      to={`/people/person/${m.personId}`}
                      className="flex items-center gap-2 text-[14px] hover:underline"
                    >
                      <Avatar person={{ id: m.personId, name: m.name }} size={24} />
                      {m.name}
                      <span className="text-[13px] text-muted-foreground">{m.role}</span>
                    </UiLink>
                  ))}
                </div>
              </>
            ) : (
              <span className="text-muted-foreground">Not in a household</span>
            )}
          </Card>
          {fields.length > 0 ? (
            <Card title={`More about ${first}`}>
              <dl className="grid grid-cols-[120px_minmax(0,1fr)] gap-x-4 gap-y-2 text-[14px]">
                {fields.map((f) => (
                  <div key={f.id} className="contents">
                    <dt className="text-muted-foreground">{f.label}</dt>
                    <dd>
                      <FieldValue def={f} value={person.custom[f.key]} />
                    </dd>
                  </div>
                ))}
              </dl>
            </Card>
          ) : null}
          {data.isMe || can('admin.manage') ? <SignInCard personId={person.id} isAdmin={can('admin.manage')} isMe={data.isMe} /> : null}
        </div>
      </div>

      {data.canEdit ? <PersonSheet open={editing} onOpenChange={setEditing} person={{ ...person }} /> : null}
      <NoteSheet open={noting} onOpenChange={setNoting} personId={person.id} first={first} onSaved={refresh} />
    </>
  );
}

const None = () => <span className="text-muted-foreground">none</span>;

function Card(props: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border bg-card p-4 sm:p-5">
      <h2 className="mb-3 text-[16px]">{props.title}</h2>
      {props.children}
    </section>
  );
}

/** One card per module's `profile.summary` section. Sensitive sections carry a lock and stay in the app. */
function FromOtherTools({ personId }: { personId: string }) {
  const sections = useCapability('profile.summary', { personId, viewerId: '', context: 'profile' });
  const uis = useModuleUis();
  const list = (sections.data ?? []) as Section[];
  if (list.length === 0) return null;
  return (
    <section className="rounded-lg border bg-card">
      <div className="px-4 pt-4 pb-2 sm:px-5">
        <h2 className="text-[16px]">From other tools</h2>
        <p className="mt-1 flex items-center gap-1 text-[13px] text-muted-foreground">
          <Lock className="size-3.5" /> means sensitive: it stays in the app and is never emailed.
        </p>
      </div>
      {list.map((s, i) => {
        const ui = uis.find((m) => m.id === s.module)?.ui;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: sections have no id
          <div key={`${s.module}-${i}`} className="border-t px-4 py-3.5 sm:px-5">
            <div className="mb-2 flex items-center gap-2.5 font-semibold">
              {ui ? <ToolIcon hue={ui.tile.hue} icon={ui.tile.icon} size={24} /> : null}
              {s.title}
              {s.sensitive ? <Lock className="size-3.5 text-muted-foreground" aria-label="Only in the app, never emailed" /> : null}
              {ui ? (
                <UiLink to={`/${s.module}`} className="ml-auto text-[13px] font-medium text-primary hover:underline">
                  Open
                </UiLink>
              ) : null}
            </div>
            <div className="grid gap-1 text-[14px]">
              {s.items.map((it, j) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: items have no id
                <div key={j} className="flex flex-wrap gap-x-2">
                  {it.label ? <span className="text-muted-foreground">{it.label}</span> : null}
                  {it.href ? (
                    <UiLink to={it.href} className="text-primary hover:underline">
                      {it.text}
                    </UiLink>
                  ) : (
                    <span>{it.text}</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}

interface NoteDto {
  id: string;
  body: string;
  visibility: 'private' | 'leaders' | 'community';
  createdAt: Date;
  authorName: string;
  mine: boolean;
}

function Notes(props: { personId: string; notes: NoteDto[]; onAdd: () => void; onChanged: () => void }) {
  const del = useMutation({
    mutationFn: (n: NoteDto) => client.notes.remove({ id: n.id }).then(() => n),
    onSuccess: (n) => {
      props.onChanged();
      toast('Note deleted', {
        action: {
          label: 'Undo',
          onClick: async () => {
            await client.notes.add({ personId: props.personId, body: n.body, visibility: n.visibility }).catch(() => undefined);
            props.onChanged();
          },
        },
      });
    },
  });
  return (
    <section className="rounded-lg border bg-card">
      <div className="flex items-center justify-between px-4 pt-4 pb-2 sm:px-5">
        <h2 className="text-[16px]">Notes</h2>
        <Button variant="outline" size="sm" onClick={props.onAdd}>
          <Plus /> Note
        </Button>
      </div>
      {props.notes.length === 0 ? (
        <p className="border-t px-4 py-4 text-[14px] text-muted-foreground sm:px-5">No notes you can see yet.</p>
      ) : null}
      {props.notes.map((n) => (
        <div key={n.id} className="grid gap-1 border-t px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center gap-x-1.5 text-[13px] text-muted-foreground">
            <b className="text-foreground">{n.authorName}</b>·
            <span>{new Date(n.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>·
            <span className="inline-flex items-center gap-1">
              {VIS_ICON[n.visibility]}
              {VIS_LABEL[n.visibility]}
            </span>
            {n.mine ? (
              <button type="button" className="ml-auto rounded px-1.5 text-[13px] hover:bg-muted" onClick={() => del.mutate(n)}>
                Delete
              </button>
            ) : null}
          </div>
          <p className="text-[14px] whitespace-pre-wrap">{n.body}</p>
        </div>
      ))}
    </section>
  );
}

function NoteSheet(props: { open: boolean; onOpenChange: (o: boolean) => void; personId: string; first: string; onSaved: () => void }) {
  const [body, setBody] = useState('');
  const [vis, setVis] = useState<'private' | 'leaders' | 'community'>('private');
  const add = useMutation({
    mutationFn: () => client.notes.add({ personId: props.personId, body, visibility: vis }),
    onSuccess: () => {
      props.onSaved();
      setBody('');
      props.onOpenChange(false);
      toast('Note saved');
    },
  });
  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent
        title={`Note about ${props.first}`}
        footer={
          <>
            <Button variant="outline" onClick={() => props.onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" form="note-form" disabled={!body.trim() || add.isPending}>
              Save
            </Button>
          </>
        }
      >
        <form
          id="note-form"
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="note-body">Note</Label>
            <Textarea id="note-body" className="min-h-36" value={body} onChange={(e) => setBody(e.target.value)} autoFocus />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>Who can see it</Label>
            <VisibilityPicker value={vis} onChange={setVis} icons={VIS_ICON} />
            <span className="text-[13px] text-muted-foreground">
              Private: only you. Leaders: people who can see Leaders notes. House church: everyone in your house church.
            </span>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function SignInCard(props: { personId: string; isAdmin: boolean; isMe: boolean }) {
  const q = useQuery(orpc.signIn.queryOptions({ input: { id: props.personId } }));
  const s = q.data;
  if (!s) return null;
  return (
    <Card title="Sign-in">
      {s.status === 'active' ? (
        <>
          <div className="text-[14px]">
            Signs in as <b>{s.email}</b>
            {s.providers.length ? ` with ${s.providers.map((p) => (p === 'google' ? 'Google' : 'a password')).join(' and ')}` : ''}.
          </div>
          <div className="text-[13px] text-muted-foreground">
            {s.lastSignIn
              ? `Last signed in ${new Date(s.lastSignIn).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
              : 'Not signed in yet'}
          </div>
        </>
      ) : s.status === 'invited' ? (
        <div className="text-[14px]">Invited. They have not set up their account yet.</div>
      ) : (
        <div className="text-[14px]">{s.email ? 'No sign-in. Most people don’t need one.' : 'No email, so no sign-in.'}</div>
      )}
      {props.isAdmin ? (
        <UiLink to="/admin/accounts" className="mt-2 inline-block text-[13px] text-primary hover:underline">
          Access and groups
        </UiLink>
      ) : null}
    </Card>
  );
}
