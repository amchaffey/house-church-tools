import { defineModuleUi, useQuery } from '@hct/kernel-sdk/client';
import { HandHeart, Bell, List } from 'lucide-react';
import { orpc } from './api.ts';
import { PrayerRequestAction } from './capture.tsx';
import { Home } from './home.tsx';
import { PausePage } from './link.tsx';
import { RequestsPage } from './page.tsx';
import { PersonPage } from './person.tsx';
import { Settings } from './settings.tsx';

function Status() {
  const q = useQuery(orpc.tileStatus.queryOptions());
  if (!q.data) return <>Your prayer list</>;
  if (!q.data.people) return <>Start your prayer list</>;
  return (
    <>
      {q.data.open} open {q.data.open === 1 ? 'request' : 'requests'}
    </>
  );
}

export default defineModuleUi({
  help: import.meta.glob<{ html: string }>('./help/*.md', { import: 'default' }),
  tile: { hue: 'gold', icon: HandHeart, label: 'Prayer', Status },
  routes: [
    { path: '/', component: Home },
    {
      path: '/p/$personId',
      component: PersonPage,
      validateSearch: (s) => {
        const n = s.session === undefined || s.session === '' ? undefined : Number(s.session);
        if (n === undefined || Number.isNaN(n)) return {};
        return { session: n, ...(typeof s.ids === 'string' ? { ids: s.ids } : {}) };
      },
    },
    { path: '/settings', component: Settings },
  ],
  sidebar: [
    { key: 'list', label: 'My list', to: '/prayer', icon: List, exact: true },
    { key: 'settings', label: 'Reminders', to: '/prayer/settings', icon: Bell },
  ],
  pageItems: { requests: { Page: RequestsPage } },
  slots: { 'person.actions': PrayerRequestAction },
  linkPages: { pause: PausePage },
});
