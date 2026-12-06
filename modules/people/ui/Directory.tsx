import { useNavigate, useQuery } from '@hct/kernel-sdk/client';
import {
  Avatar,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  EmptyState,
  Input,
  PageHeader,
  Select,
  UiLink,
  cn,
  useFuzzySearch,
} from '@hct/ui';
import { Check, Columns3, Plus, Search, Upload, UserRound } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { orpc } from './api.ts';
import { type PersonRow, StatusBadge, useMeta, useNameOf, usePeople } from './common.tsx';
import { PersonSheet } from './EditSheet.tsx';
import { fieldText } from './fields.tsx';
import { ImportSheet } from './ImportSheet.tsx';

const COLS_KEY = 'hct.people.columns';
const NOT_ATTENDING = 'not_attending';

function loadColumns(): string[] | null {
  try {
    const raw = localStorage.getItem(COLS_KEY);
    return raw ? (JSON.parse(raw) as string[]) : null;
  } catch {
    return null;
  }
}

export function Directory() {
  const meta = useMeta();
  const people = usePeople();
  const households = useQuery(orpc.households.list.queryOptions());
  const nameOf = useNameOf();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [group, setGroup] = useState('any');
  const [columns, setColumns] = useState<string[] | null>(() => loadColumns());
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);

  const fields = meta.data?.fields ?? [];
  const shownFields = fields.filter((f) => (columns ?? fields.filter((x) => x.showInDirectory).map((x) => x.key)).includes(f.key));
  useEffect(() => {
    try {
      if (columns) localStorage.setItem(COLS_KEY, JSON.stringify(columns));
    } catch {
      /* private mode: fine */
    }
  }, [columns]);

  const groupName = useMemo(() => new Map((meta.data?.groups ?? []).map((g) => [g.id, g.name])), [meta.data?.groups]);
  const statusLabel = (k: string) => meta.data?.statuses.find((s) => s.key === k)?.label ?? k;

  const search = useFuzzySearch(people.data, {
    fields: { name: (p) => p.name, email: (p) => p.email },
    boost: { name: 2 },
    digits: (p) => p.phone,
  });
  const rows = useMemo(() => {
    const hits = q.trim() ? new Set(search(q)) : null;
    return (people.data ?? []).filter((p) => {
      if (status === 'all' ? p.status === NOT_ATTENDING : p.status !== status) return false;
      if (group !== 'any' && !p.groupIds.includes(group)) return false;
      return !hits || hits.has(p);
    });
  }, [people.data, search, q, status, group]);

  const total = (people.data ?? []).filter((p) => p.status !== NOT_ATTENDING).length;
  const canEdit = meta.data?.canEdit ?? false;
  const chips = [{ key: 'all', label: 'All' }, ...(meta.data?.statuses ?? []).map((s) => ({ key: s.key, label: s.label }))];
  const open = (p: PersonRow) => navigate({ to: `/people/person/${p.id}` });

  return (
    <>
      <PageHeader
        title="Directory"
        description={
          people.data
            ? `${total} ${total === 1 ? 'person' : 'people'} in ${households.data?.households.length ?? 0} households.`
            : undefined
        }
        action={
          canEdit ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button variant="outline" onClick={() => setImporting(true)}>
                <Upload /> Import CSV
              </Button>
              <Button onClick={() => setAdding(true)}>
                <Plus /> Add person
              </Button>
            </div>
          ) : undefined
        }
      />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative min-w-[220px] flex-1 basis-60">
          <Search className="pointer-events-none absolute top-3 left-3 size-4 text-muted-foreground" />
          <span className="sr-only">Search people</span>
          <Input className="pl-9" type="search" placeholder="Search name, email, phone" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Status">
          {chips.map((c) => (
            <button
              key={c.key}
              type="button"
              aria-pressed={status === c.key}
              onClick={() => setStatus(c.key)}
              className={cn(
                'h-8 rounded-full px-3.5 text-[13px] font-medium',
                status === c.key ? 'bg-accent text-primary' : 'bg-muted hover:bg-muted/70',
              )}
            >
              {c.label}
            </button>
          ))}
        </div>
        {(meta.data?.groups.length ?? 0) > 0 ? (
          <div className="w-44">
            <Select
              aria-label="Group"
              value={group}
              onValueChange={setGroup}
              className="h-8 text-[13px]"
              options={[{ value: 'any', label: 'Group: any' }, ...(meta.data?.groups ?? []).map((g) => ({ value: g.id, label: g.name }))]}
            />
          </div>
        ) : null}
        {fields.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm">
                <Columns3 /> Columns
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuLabel>Show as columns</DropdownMenuLabel>
              {fields.map((f) => {
                const on = shownFields.some((x) => x.key === f.key);
                return (
                  <DropdownMenuItem
                    key={f.key}
                    onSelect={(e) => {
                      e.preventDefault();
                      const cur = shownFields.map((x) => x.key);
                      setColumns(on ? cur.filter((k) => k !== f.key) : [...cur, f.key]);
                    }}
                  >
                    <Check className={cn('size-4', !on && 'invisible')} /> {f.label}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>

      {people.isPending ? (
        <div className="h-64 animate-pulse rounded-lg border bg-card" role="status" aria-label="Loading" />
      ) : people.isError ? (
        <EmptyState text="Could not load the directory." action={<Button onClick={() => people.refetch()}>Try again</Button>} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={UserRound}
          text={q || group !== 'any' || status !== 'all' ? 'No one matches.' : 'No people yet.'}
          action={canEdit && !q ? <Button onClick={() => setAdding(true)}>Add person</Button> : undefined}
        />
      ) : (
        <>
          {/* desktop table */}
          <div className="hidden overflow-x-auto rounded-lg border bg-card sm:block">
            <table className="w-full border-collapse text-[14px]">
              <thead className="bg-muted text-left">
                <tr>
                  {['Name', 'Status', 'Household', 'Phone', 'Email', 'Groups', ...shownFields.map((f) => f.label)].map((h) => (
                    <th key={h} className="h-10 px-3 text-[13px] font-semibold whitespace-nowrap text-muted-foreground">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} onClick={() => open(p)} className="cursor-pointer border-t hover:bg-accent/60">
                    <td className="px-3 py-2.5">
                      <UiLink
                        to={`/people/person/${p.id}`}
                        className="flex items-center gap-2.5 font-medium whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Avatar person={{ id: p.id, name: p.name }} size={24} />
                        {p.name}
                        {p.role === 'child' ? <Badge>child</Badge> : null}
                      </UiLink>
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge status={p.status} label={statusLabel(p.status)} />
                    </td>
                    <td className="px-3 py-2.5">{p.householdName ?? <Dash />}</td>
                    <td className="tabular px-3 py-2.5 whitespace-nowrap">{p.phone ?? <Dash />}</td>
                    <td className="px-3 py-2.5">{p.email ?? <Dash />}</td>
                    <td className="px-3 py-2.5">
                      <GroupChips ids={p.groupIds} names={groupName} />
                    </td>
                    {shownFields.map((f) => (
                      <td key={f.key} className="px-3 py-2.5">
                        {fieldText(f, p.custom[f.key], nameOf) || <Dash />}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* phone cards */}
          <ul className="flex flex-col gap-2 sm:hidden">
            {rows.map((p) => (
              <li key={p.id}>
                <UiLink to={`/people/person/${p.id}`} className="grid gap-1.5 rounded-lg border bg-card p-3.5 active:bg-muted">
                  <span className="flex items-center gap-2.5 font-medium">
                    <Avatar person={{ id: p.id, name: p.name }} size={32} />
                    <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    {p.role === 'child' ? <Badge>child</Badge> : null}
                    <StatusBadge status={p.status} label={statusLabel(p.status)} />
                  </span>
                  <span className="pl-[42px] text-[14px] text-muted-foreground">
                    {[p.householdName, p.phone, p.email].filter(Boolean).join(' · ') || 'No contact details'}
                  </span>
                  {p.groupIds.length > 0 || shownFields.some((f) => p.custom[f.key] !== undefined) ? (
                    <span className="flex flex-wrap items-center gap-1.5 pl-[42px]">
                      <GroupChips ids={p.groupIds} names={groupName} />
                      {shownFields.map((f) => {
                        const t = fieldText(f, p.custom[f.key], nameOf);
                        return t ? (
                          <span key={f.key} className="text-[13px] text-muted-foreground">
                            {f.label}: {t}
                          </span>
                        ) : null;
                      })}
                    </span>
                  ) : null}
                </UiLink>
              </li>
            ))}
          </ul>
        </>
      )}

      <PersonSheet open={adding} onOpenChange={setAdding} onSaved={(id) => navigate({ to: `/people/person/${id}` })} />
      <ImportSheet open={importing} onOpenChange={setImporting} />
    </>
  );
}

const Dash = () => <span className="text-muted-foreground">-</span>;

function GroupChips({ ids, names }: { ids: string[]; names: Map<string, string> }) {
  const shown = ids.slice(0, 2);
  return (
    <span className="inline-flex flex-nowrap items-center gap-1">
      {shown.map((id) => (
        <span key={id} className="inline-flex h-[22px] items-center rounded-full bg-muted px-2 text-[12px] font-medium whitespace-nowrap">
          {names.get(id) ?? 'Group'}
        </span>
      ))}
      {ids.length > 2 ? <span className="text-[13px] text-muted-foreground">+{ids.length - 2}</span> : null}
    </span>
  );
}
