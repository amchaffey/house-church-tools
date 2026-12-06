import { defineModuleUi, useQuery } from '@hct/kernel-sdk/client';
import type { SidebarItem } from '@hct/ui';
import { CalendarCheck, CalendarClock, CalendarDays, LayoutGrid, Settings } from 'lucide-react';
import { orpc } from './api.ts';
import { BoardPage } from './pages/Board.tsx';
import { AvailabilityLinkPage, CantMakeItPage } from './pages/Links.tsx';
import { SchedulePage, ScheduleStatus } from './pages/PageSchedule.tsx';
import { MeetingsPage } from './pages/Meetings.tsx';
import { AssignmentsPage, AvailabilityPage } from './pages/Mine.tsx';
import { RosterPage } from './pages/Roster.tsx';
import { SettingsPage } from './pages/Settings.tsx';
import { useCan } from '@hct/kernel-sdk/client';

function Status() {
  const q = useQuery(orpc.assignments.mine.queryOptions());
  const n = q.data?.length ?? 0;
  const next = q.data?.[0];
  return <>{n === 0 ? 'Nothing assigned to you' : `${n} upcoming: ${next?.schedule} ${next?.day}`}</>;
}

function useSidebar(): SidebarItem[] {
  const types = useQuery(orpc.types.queryOptions());
  const { can } = useCan();
  const items: SidebarItem[] = [
    { key: 'meetings', label: 'Meetings', to: '/scheduling', icon: CalendarDays, exact: true },
    { key: 'mine', label: 'My assignments', to: '/scheduling/assignments', icon: CalendarCheck },
    { key: 'avail', label: 'My availability', to: '/scheduling/availability', icon: CalendarClock },
  ];
  for (const t of types.data ?? [])
    if (t.canManage) items.push({ key: `b-${t.key}`, label: `${t.name} board`, to: `/scheduling/board/${t.key}`, icon: LayoutGrid });
  if (can('scheduling.type.admin')) items.push({ key: 'settings', label: 'Schedule types', to: '/scheduling/settings', icon: Settings });
  return items;
}

/** One Scheduling tile (the kernel supports one tile per module): its status line shows "My assignments". */
export default defineModuleUi({
  help: import.meta.glob<{ html: string }>('./help/*.md', { import: 'default' }),
  tile: { hue: 'brick', icon: CalendarDays, label: 'Scheduling', Status },
  routes: [
    { path: '/', component: MeetingsPage },
    { path: '/assignments', component: AssignmentsPage },
    { path: '/availability', component: AvailabilityPage },
    { path: '/board/$key', component: BoardPage },
    { path: '/roster/$key', component: RosterPage },
    { path: '/settings', component: SettingsPage, permission: 'scheduling.type.admin' },
  ],
  sidebar: useSidebar,
  pageItems: { schedule: { Page: SchedulePage, Status: ScheduleStatus } },
  linkPages: { cant_make_it: CantMakeItPage, availability: AvailabilityLinkPage },
});
