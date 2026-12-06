import { Avatar, Button, EmptyState, PageHeader, Sheet, SheetContent, ToolIcon, toast } from '@hct/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, X } from 'lucide-react';
import { useState } from 'react';
import { kernel } from '../lib.ts';
import { AdminFrame, PersonSelect, errText, usePersonList } from './common.tsx';
import { RESPONSIBILITIES } from './scopes.ts';

/** Who runs what. Each row is a person grant (scoped to one schedule type for schedules): one source of truth. */
export function Coordinators() {
  const qc = useQueryClient();
  const perms = useQuery({ queryKey: ['admin', 'permissions'], queryFn: () => kernel.permissions.list() });
  const grants = useQuery({ queryKey: ['admin', 'grants'], queryFn: () => kernel.grants.list() });
  const people = usePersonList();
  const [editing, setEditing] = useState<string | null>(null);
  const known = new Set((perms.data ?? []).map((p) => p.key));
  const rows = RESPONSIBILITIES.filter((r) => known.has(r.permission));
  const nameOf = (id: string) => people.data?.find((p) => p.personId === id)?.name ?? 'Someone';
  const holders = (r: (typeof RESPONSIBILITIES)[number]) =>
    (grants.data ?? []).filter((g) => g.personId && g.permission === r.permission && (g.scope ?? null) === r.scope);
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin', 'grants'] });
  const add = useMutation({
    mutationFn: (v: { personId: string; permission: string; scope: string | null }) => kernel.grants.add(v),
    onSuccess: refresh,
    onError: (e) => toast(errText(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => kernel.grants.remove({ id }),
    onSuccess: refresh,
    onError: (e) => toast(errText(e)),
  });
  const editRow = RESPONSIBILITIES.find((r) => r.key === editing);

  return (
    <AdminFrame>
      <PageHeader
        title="Coordinators"
        description="Who runs what. Each row is a permission (for schedules, limited to one schedule type). Adding or removing a coordinator here grants or removes that permission."
      />
      {perms.isPending ? (
        <div className="h-40 animate-pulse rounded-lg border bg-card" role="status" aria-label="Loading" />
      ) : rows.length === 0 ? (
        <EmptyState icon={CalendarClock} text="No tool here has coordinators yet. They appear when Scheduling or Meals is installed." />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full border-collapse text-[14px]">
            <thead className="bg-muted text-left">
              <tr>
                {['Responsibility', 'Coordinators', ''].map((h) => (
                  <th key={h} className="h-10 px-3 text-[13px] font-semibold text-muted-foreground">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-t">
                  <td className="px-3 py-2.5">
                    <span className="flex items-center gap-2.5 font-medium">
                      <ToolIcon hue={r.hue} icon={CalendarClock} size={32} /> {r.label}
                    </span>
                    <code className="mt-0.5 block pl-[42px] text-[12px] text-muted-foreground">
                      {r.permission}
                      {r.scope ? ` on ${r.scope}` : ''}
                    </code>
                  </td>
                  <td className="px-3 py-2.5">
                    {holders(r).length === 0 ? (
                      <span className="text-muted-foreground">No one yet</span>
                    ) : (
                      <span className="flex flex-wrap gap-2">
                        {holders(r).map((g) => (
                          <span key={g.id} className="inline-flex items-center gap-1.5">
                            <Avatar person={{ id: g.personId as string, name: nameOf(g.personId as string) }} size={24} />
                            {nameOf(g.personId as string)}
                          </span>
                        ))}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Button size="sm" variant="outline" onClick={() => setEditing(r.key)}>
                      Change
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Sheet open={!!editRow} onOpenChange={(o) => !o && setEditing(null)}>
        {editRow ? (
          <SheetContent
            title={`${editRow.label} coordinators`}
            description="Anyone listed can coordinate this responsibility."
            footer={<Button onClick={() => setEditing(null)}>Done</Button>}
          >
            <div className="flex flex-col gap-3">
              {holders(editRow).length === 0 ? <p className="text-[14px] text-muted-foreground">No one yet.</p> : null}
              {holders(editRow).map((g) => (
                <div key={g.id} className="flex items-center gap-2.5">
                  <Avatar person={{ id: g.personId as string, name: nameOf(g.personId as string) }} size={24} />
                  <span className="flex-1">{nameOf(g.personId as string)}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${nameOf(g.personId as string)}`}
                    className="rounded-md p-2 hover:bg-muted"
                    onClick={() => remove.mutate(g.id)}
                  >
                    <X className="size-4" />
                  </button>
                </div>
              ))}
              <PersonSelect
                value={null}
                placeholder="Add a coordinator"
                exclude={holders(editRow).map((g) => g.personId as string)}
                onChange={(id) => id && add.mutate({ personId: id, permission: editRow.permission, scope: editRow.scope })}
              />
            </div>
          </SheetContent>
        ) : null}
      </Sheet>
    </AdminFrame>
  );
}
