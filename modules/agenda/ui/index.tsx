import { defineModuleUi, useCan, useQuery } from '@hct/kernel-sdk/client';
import { ClipboardList, Inbox, Settings } from 'lucide-react';
import { orpc } from './api.ts';
import { FinalizePage } from './Finalize.tsx';
import { Home } from './Home.tsx';
import { CantMakeItPage, DonePage, UpdatePage } from './LinkPages.tsx';
import { MeetingPage } from './MeetingPage.tsx';
import { OutboxPage } from './Outbox.tsx';
import { RunPage } from './Run.tsx';
import { SettingsPage } from './Settings.tsx';

function Status() {
  const q = useQuery(orpc.meeting.status.queryOptions());
  return <>{q.data?.line ?? ''}</>;
}

export default defineModuleUi({
  help: import.meta.glob<{ html: string }>('./help/*.md', { import: 'default' }),
  tile: { hue: 'pine', icon: ClipboardList, label: 'Agenda', Status },
  routes: [
    { path: '/', component: Home },
    { path: '/meetings/$id', component: MeetingPage },
    { path: '/meetings/$id/finalize', component: FinalizePage, permission: 'agenda.manage' },
    { path: '/meetings/$id/run', component: RunPage, permission: 'agenda.lead' },
    { path: '/outbox', component: OutboxPage },
    { path: '/settings', component: SettingsPage, permission: 'agenda.manage' },
  ],
  sidebar: () => {
    const { can } = useCan();
    return [
      { key: 'home', label: 'Meetings', to: '/agenda', icon: ClipboardList, exact: true },
      { key: 'outbox', label: 'Outbox', to: '/agenda/outbox', icon: Inbox },
      ...(can('agenda.manage') ? [{ key: 'settings', label: 'Settings', to: '/agenda/settings', icon: Settings }] : []),
    ];
  },
  linkPages: { done: DonePage, update: UpdatePage, cantmake: CantMakeItPage },
});
