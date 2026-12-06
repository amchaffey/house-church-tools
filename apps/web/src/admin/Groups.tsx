import { Avatar, Badge, Button, Checkbox, Dialog, DialogContent, EmptyState, Input, Label, PageHeader, UiLink, toast } from '@hct/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Plus, X } from 'lucide-react';
import { useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useModuleUis } from '@hct/kernel-sdk/client';
import { kernel } from '../lib.ts';
import { AdminFrame, Card, PersonSelect, errText, usePersonList } from './common.tsx';
import { KNOWN_SCOPES, scopeLabel } from './scopes.ts';

const DESC: Record<string, string> = {
  everyone: 'Everyone who has an account in the house church. Membership is automatic.',
  admins: 'Full access (everything in this house church).',
  leaders: 'Can see Leaders-only notes and open leadership tools.',
  custom: 'A label that other tools can use (for rosters and filters), plus any permissions you tick.',
};

const useGroups = () => useQuery({ queryKey: ['admin', 'groups'], queryFn: () => kernel.groups.list() });

export function Groups() {
  const q = useGroups();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const create = useMutation({
    mutationFn: () => kernel.groups.create({ name }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin', 'groups'] });
      setAdding(false);
      setName('');
      toast('Group added');
    },
    onError: (e) => toast(errText(e)),
  });
  return (
    <AdminFrame>
      <PageHeader
        title="Groups and permissions"
        description="Groups bundle permissions. A group with no permissions is just a label that other tools can use."
        action={
          <Button onClick={() => setAdding(true)}>
            <Plus /> New group
          </Button>
        }
      />
      {q.isPending ? (
        <div className="h-40 animate-pulse rounded-lg border bg-card" role="status" aria-label="Loading" />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full border-collapse text-[14px]">
            <thead className="bg-muted text-left">
              <tr>
                {['Group', 'Members', 'Permissions', "What it's for"].map((h) => (
                  <th key={h} className="h-10 px-3 text-[13px] font-semibold text-muted-foreground">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(q.data ?? []).map((g) => (
                <tr key={g.id} className="border-t hover:bg-accent/60">
                  <td className="px-3 py-2.5">
                    <UiLink to={`/admin/groups/${g.id}`} className="font-semibold hover:underline">
                      {g.name}
                    </UiLink>
                    {g.kind === 'everyone' ? <Badge className="ml-2">automatic</Badge> : null}
                  </td>
                  <td className="tabular px-3 py-2.5">{g.kind === 'everyone' ? 'All' : g.memberIds.length}</td>
                  <td className="tabular px-3 py-2.5">{g.grants.length || <span className="text-muted-foreground">none</span>}</td>
                  <td className="px-3 py-2.5 text-muted-foreground">{DESC[g.kind]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent title="New group" description="Name it for what the people are, such as Worship team.">
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <Label htmlFor="g-name">Name</Label>
            <Input id="g-name" required autoFocus value={name} onChange={(e) => setName(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setAdding(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={create.isPending}>
                Add group
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </AdminFrame>
  );
}

export function GroupPage() {
  const { groupId } = useParams({ strict: false }) as { groupId: string };
  const qc = useQueryClient();
  const groups = useGroups();
  const perms = useQuery({ queryKey: ['admin', 'permissions'], queryFn: () => kernel.permissions.list() });
  const people = usePersonList();
  const uis = useModuleUis();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const g = groups.data?.find((x) => x.id === groupId);
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin', 'groups'] });
  const addGrant = useMutation({
    mutationFn: (v: { permission: string; scope: string | null }) => kernel.grants.add({ groupId, ...v }),
    onSuccess: refresh,
    onError: (e) => toast(errText(e)),
  });
  const removeGrant = useMutation({
    mutationFn: (id: string) => kernel.grants.remove({ id }),
    onSuccess: refresh,
    onError: (e) => toast(errText(e)),
  });
  const setMembers = useMutation({
    mutationFn: (ids: string[]) => kernel.groups.setMembers({ id: groupId, personIds: ids }),
    onSuccess: refresh,
    onError: (e) => toast(errText(e)),
  });
  const del = useMutation({
    mutationFn: () => kernel.groups.remove({ id: groupId }),
    onSuccess: () => {
      toast('Group deleted');
      window.location.assign('/admin/groups');
    },
  });

  if (groups.isPending)
    return (
      <AdminFrame>
        <div className="h-40 animate-pulse rounded-lg border bg-card" role="status" aria-label="Loading" />
      </AdminFrame>
    );
  if (!g)
    return (
      <AdminFrame>
        <EmptyState text="That group does not exist." />
      </AdminFrame>
    );

  const isAdmins = g.kind === 'admins';
  const byModule = new Map<string, NonNullable<typeof perms.data>>();
  for (const p of perms.data ?? []) byModule.set(p.module, [...(byModule.get(p.module) ?? []), p]);
  const toggle = (permission: string, scope: string | null, on: boolean) => {
    const existing = g.grants.find((x) => x.permission === permission && (x.scope ?? null) === scope);
    if (on && !existing) addGrant.mutate({ permission, scope });
    if (!on && existing) removeGrant.mutate(existing.id);
  };
  const memberRows = g.memberIds.map((id) => ({ id, name: people.data?.find((p) => p.personId === id)?.name ?? 'Someone' }));

  return (
    <AdminFrame>
      <UiLink to="/admin/groups" className="mb-3 inline-flex items-center gap-1 text-[13px] text-primary hover:underline">
        <ArrowLeft className="size-4" /> Groups
      </UiLink>
      <PageHeader
        title={g.name}
        description={DESC[g.kind]}
        action={
          g.kind === 'custom' ? (
            <Button variant="outline" onClick={() => setConfirmDelete(true)}>
              Delete group
            </Button>
          ) : undefined
        }
      />
      <div className="grid gap-4 min-[900px]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card
          title="Permissions"
          description={
            isAdmins
              ? 'Admins hold everything. This cannot be changed.'
              : 'Each tool lists its own permissions. A ticked box means members of this group have that permission. Changes apply on the next request.'
          }
        >
          <div className="mt-2">
            {[...byModule.entries()].map(([mod, list]) => {
              const ui = uis.find((m) => m.id === mod);
              return (
                <div key={mod}>
                  <div className="bg-muted px-4 py-2.5 text-[14px] font-semibold sm:px-5">
                    {ui?.ui.tile.label ?? (mod === 'core' ? 'Admin and notes' : mod.replace(/^./, (c) => c.toUpperCase()))}
                  </div>
                  {list.map((p) => {
                    const mine = g.grants.filter((x) => x.permission === p.key);
                    const scopes = [
                      ...new Set([...KNOWN_SCOPES.map((s) => s.key), ...mine.map((x) => x.scope).filter((x): x is string => !!x)]),
                    ];
                    return (
                      <div key={p.key} className="border-t px-4 py-2.5 sm:px-5">
                        <label className="grid grid-cols-[24px_minmax(0,1fr)] items-center gap-2.5">
                          <Checkbox
                            disabled={isAdmins}
                            checked={isAdmins || (p.scoped ? mine.some((x) => x.scope == null) : mine.length > 0)}
                            onCheckedChange={(v) => toggle(p.key, null, v === true)}
                            aria-label={p.label}
                          />
                          <span>
                            <span className="block">
                              {p.label}
                              {p.scoped ? ' (all schedules)' : ''}
                            </span>
                            <code className="text-[12px] text-muted-foreground">{p.key}</code>
                          </span>
                        </label>
                        {p.scoped && !isAdmins ? (
                          <div
                            className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 pl-[34px]"
                            role="group"
                            aria-label={`${p.label}: only these schedules`}
                          >
                            <span className="text-[13px] text-muted-foreground">Or only:</span>
                            {scopes.map((sc) => (
                              <label key={sc} className="flex min-h-8 items-center gap-1.5 text-[14px]">
                                <Checkbox
                                  checked={mine.some((x) => x.scope === sc)}
                                  onCheckedChange={(v) => toggle(p.key, sc, v === true)}
                                  aria-label={`${p.label}: ${scopeLabel(sc)}`}
                                />
                                {scopeLabel(sc)}
                              </label>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              );
            })}
            {isAdmins ? (
              <div className="border-t px-4 py-3 text-[14px] sm:px-5">
                Everything: <code>*</code>
              </div>
            ) : null}
          </div>
        </Card>
        <Card title={g.kind === 'everyone' ? 'Members' : `Members (${memberRows.length})`} className="self-start">
          {g.kind === 'everyone' ? (
            <p className="px-4 pb-4 text-[14px] text-muted-foreground sm:px-5">Everyone with a login is in this group automatically.</p>
          ) : (
            <div className="pb-2">
              {memberRows.length === 0 ? <p className="px-4 py-2 text-[14px] text-muted-foreground sm:px-5">No members yet.</p> : null}
              {memberRows.map((m) => (
                <div key={m.id} className="flex items-center gap-2.5 border-t px-4 py-2 sm:px-5">
                  <Avatar person={{ id: m.id, name: m.name }} size={24} />
                  <UiLink to={`/people/person/${m.id}`} className="flex-1 hover:underline">
                    {m.name}
                  </UiLink>
                  <button
                    type="button"
                    aria-label={`Remove ${m.name}`}
                    className="rounded-md p-2 hover:bg-muted"
                    onClick={() => setMembers.mutate(g.memberIds.filter((x) => x !== m.id))}
                  >
                    <X className="size-4" />
                  </button>
                </div>
              ))}
              <div className="border-t px-4 pt-3 pb-2 sm:px-5">
                <PersonSelect
                  value={null}
                  placeholder="Add a person"
                  exclude={g.memberIds}
                  onChange={(id) => id && setMembers.mutate([...g.memberIds, id])}
                />
              </div>
            </div>
          )}
        </Card>
      </div>
      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent
          title={`Delete ${g.name}?`}
          description="Its members lose the permissions this group gave them. People stay in the directory."
        >
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => del.mutate()}>
              Delete {g.name}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </AdminFrame>
  );
}
