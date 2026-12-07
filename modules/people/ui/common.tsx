import { Badge, Input, Popover, PopoverContent, PopoverTrigger, cn, useFuzzySearch } from '@hct/ui';
import { useQuery } from '@hct/kernel-sdk/client';
import { ChevronDown, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { orpc } from './api.ts';

export type PersonRow = NonNullable<ReturnType<typeof usePeople>['data']>[number];

/** Everyone in the directory (cached, shared by the pages and pickers). */
export const usePeople = () => useQuery(orpc.list.queryOptions());
export const useMeta = () => useQuery(orpc.meta.queryOptions());

export function useNameOf() {
  const people = usePeople();
  return useMemo(() => {
    const m = new Map((people.data ?? []).map((p) => [p.id, p.name]));
    return (id: string) => m.get(id) ?? 'Unknown person';
  }, [people.data]);
}

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const text = label ?? status.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  const variant = status === 'visitor' ? 'warning' : status === 'not_attending' ? 'outline' : 'default';
  return <Badge variant={variant}>{text}</Badge>;
}

export function useStatusLabel() {
  const meta = useMeta();
  return (key: string) =>
    meta.data?.statuses.find((s) => s.key === key)?.label ?? key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

export function formatBirthday(iso: string | null | undefined) {
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
}

export function formatDate(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

/** Single-person combobox over the directory. `exclude` hides people already chosen. */
export function PersonPicker(props: {
  value: string | null;
  onChange: (id: string | null) => void;
  exclude?: string[];
  placeholder?: string;
  id?: string;
  'aria-label'?: string;
}) {
  const people = usePeople();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const current = people.data?.find((p) => p.id === props.value);
  const search = useFuzzySearch(people.data, { fields: { name: (p) => p.name } });
  const matches = search(q)
    .filter((p) => !props.exclude?.includes(p.id) && p.status !== 'not_attending')
    .slice(0, 8);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        id={props.id}
        aria-label={props['aria-label']}
        className={cn(
          'flex h-10 w-full items-center justify-between gap-2 rounded-md border bg-card px-3 text-left text-base',
          !current && 'text-muted-foreground',
        )}
      >
        <span className="truncate">{current?.name ?? props.placeholder ?? 'Choose a person'}</span>
        {current ? (
          <span
            role="button"
            tabIndex={0}
            aria-label="Clear"
            className="rounded p-0.5 hover:bg-muted"
            onClick={(e) => {
              e.stopPropagation();
              props.onChange(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.stopPropagation();
                props.onChange(null);
              }
            }}
          >
            <X className="size-4" />
          </span>
        ) : (
          <ChevronDown className="size-4 text-muted-foreground" />
        )}
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-64 p-2" align="start">
        <div className="relative mb-2">
          <Search className="absolute top-3 left-3 size-4 text-muted-foreground" />
          <Input autoFocus className="pl-9" placeholder="Search by name" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <ul className="flex max-h-64 flex-col overflow-y-auto">
          {matches.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="flex h-9 w-full items-center rounded-md px-2 text-left hover:bg-muted"
                onClick={() => {
                  props.onChange(p.id);
                  setOpen(false);
                  setQ('');
                }}
              >
                {p.name}
              </button>
            </li>
          ))}
          {matches.length === 0 ? <li className="px-2 py-2 text-[13px] text-muted-foreground">No one found.</li> : null}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/** Three-way Private / Leaders / House church control. */
export function VisibilityPicker(props: {
  value: 'private' | 'leaders' | 'community';
  onChange: (v: 'private' | 'leaders' | 'community') => void;
  icons: Record<'private' | 'leaders' | 'community', React.ReactNode>;
}) {
  const items = [
    ['private', 'Private'],
    ['leaders', 'Leaders'],
    ['community', 'House church'],
  ] as const;
  return (
    <div role="radiogroup" aria-label="Who can see it" className="grid grid-cols-3 overflow-hidden rounded-md border">
      {items.map(([v, label], i) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={props.value === v}
          onClick={() => props.onChange(v)}
          className={cn(
            'flex h-10 items-center justify-center gap-1.5 text-[14px] font-medium',
            i > 0 && 'border-l',
            props.value === v ? 'bg-accent text-primary' : 'bg-card hover:bg-muted',
          )}
        >
          {props.icons[v]}
          {label}
        </button>
      ))}
    </div>
  );
}
