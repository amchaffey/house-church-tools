import { useMe } from '@hct/kernel-sdk/client';
import { Avatar, Input, Popover, PopoverContent, PopoverTrigger, ToolLayout, cn, type SidebarItem } from '@hct/ui';
import { useQuery } from '@tanstack/react-query';
import {
  Building2,
  CalendarClock,
  ChevronDown,
  Church,
  FileText,
  Grid3x3,
  House,
  KeyRound,
  Mail,
  Search,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { kernel } from '../lib.ts';
import { NotAvailable } from '../pages/NotAvailable.tsx';

export const ADMIN_ITEMS: (SidebarItem & { church?: boolean; page?: boolean })[] = [
  { key: 'accounts', label: 'Accounts', to: '/admin/accounts', icon: KeyRound },
  { key: 'groups', label: 'Groups & permissions', to: '/admin/groups', icon: Users },
  { key: 'coordinators', label: 'Coordinators', to: '/admin/coordinators', icon: CalendarClock },
  { key: 'fields', label: 'Fields & lists', to: '/admin/fields', icon: Grid3x3 },
  { key: 'community', label: 'Community', to: '/admin/community', icon: House },
  { key: 'page', label: 'Page', to: '/admin/page', icon: FileText, page: true },
  { key: 'emails', label: 'Emails', to: '/admin/emails', icon: Mail },
  { key: 'houses', label: 'House churches', to: '/admin/church/house-churches', icon: Building2, church: true },
  { key: 'church-settings', label: 'Church settings', to: '/admin/church/settings', icon: Church, church: true },
  { key: 'church-admins', label: 'Church admins', to: '/admin/church/admins', icon: ShieldCheck, church: true },
];

/** Admin is a tool page: stone hue, a sidebar of its sections. Church sections show only to church admins. */
export function AdminFrame(props: { church?: boolean; page?: boolean; children: ReactNode }) {
  const me = useMe();
  const house = me.grants.some((g) => g.permission === '*' || g.permission === 'admin.manage');
  // The Page tab is for whoever holds `core.page` (Admins through `*`), even without the rest of Admin.
  const pageEditor = me.grants.some((g) => g.permission === '*' || g.permission === 'core.page');
  const allowed = props.church ? me.user.isChurchAdmin : props.page ? pageEditor : house;
  const items = ADMIN_ITEMS.filter((i) => (i.church ? me.user.isChurchAdmin : i.page ? pageEditor : house));
  if (!allowed) return <NotAvailable />;
  return (
    <ToolLayout toolName="Admin" hue="stone" items={items}>
      {props.children}
    </ToolLayout>
  );
}

/** Everyone in the house church (from Accounts), for pickers. */
export function usePersonList() {
  return useQuery({ queryKey: ['admin', 'accounts'], queryFn: () => kernel.accounts.list() });
}

export function PersonSelect(props: {
  value: string | null;
  onChange: (id: string | null) => void;
  exclude?: string[];
  placeholder?: string;
  label?: string;
}) {
  const q = usePersonList();
  const [open, setOpen] = useState(false);
  const [s, setS] = useState('');
  const list = (q.data ?? [])
    .filter(
      (p) =>
        !props.exclude?.includes(p.personId) &&
        p.personStatus !== 'not_attending' &&
        (!s || p.name.toLowerCase().includes(s.toLowerCase())),
    )
    .slice(0, 8);
  const cur = q.data?.find((p) => p.personId === props.value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={props.label ?? props.placeholder ?? 'Choose a person'}
        className={cn(
          'flex h-10 w-full items-center justify-between gap-2 rounded-md border bg-card px-3 text-left',
          !cur && 'text-muted-foreground',
        )}
      >
        <span className="truncate">{cur?.name ?? props.placeholder ?? 'Choose a person'}</span>
        <ChevronDown className="size-4 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-64 p-2">
        <div className="relative mb-2">
          <Search className="absolute top-3 left-3 size-4 text-muted-foreground" />
          <Input autoFocus className="pl-9" placeholder="Search by name" value={s} onChange={(e) => setS(e.target.value)} />
        </div>
        <ul className="flex max-h-64 flex-col overflow-y-auto">
          {list.map((p) => (
            <li key={p.personId}>
              <button
                type="button"
                className="flex h-9 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-muted"
                onClick={() => {
                  props.onChange(p.personId);
                  setOpen(false);
                  setS('');
                }}
              >
                <Avatar person={{ id: p.personId, name: p.name }} size={24} />
                {p.name}
              </button>
            </li>
          ))}
          {list.length === 0 ? <li className="px-2 py-2 text-[13px] text-muted-foreground">No one found.</li> : null}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

export const errText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');

export function Card(props: { title?: string; description?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-lg border bg-card', props.className)}>
      {props.title ? (
        <div className="flex items-start justify-between gap-3 p-4 pb-2 sm:p-5 sm:pb-2">
          <div>
            <h2 className="text-[16px]">{props.title}</h2>
            {props.description ? <p className="mt-1 text-[13px] text-muted-foreground">{props.description}</p> : null}
          </div>
          {props.action}
        </div>
      ) : null}
      {props.children}
    </section>
  );
}
