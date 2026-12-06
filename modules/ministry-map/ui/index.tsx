import { defineModuleUi, useQuery } from '@hct/kernel-sdk/client';
import { History, Network, Settings, Users } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { orpc } from './api.ts';
import { fmtShort, fmtTime } from './format.ts';

const MapPage = lazy(() => import('./MapPage.tsx').then((m) => ({ default: m.MapPage })));
const SessionsPage = lazy(() => import('./SessionsPage.tsx').then((m) => ({ default: m.SessionsPage })));
const PeoplePage = lazy(() => import('./PeoplePage.tsx').then((m) => ({ default: m.PeoplePage })));
const SettingsPage = lazy(() => import('./SettingsPage.tsx').then((m) => ({ default: m.SettingsPage })));

const wrap = (C: React.ComponentType) =>
  function Wrapped() {
    return (
      <Suspense fallback={<div className="p-6 text-muted-foreground">Loading…</div>}>
        <C />
      </Suspense>
    );
  };

function Status() {
  const q = useQuery({ ...orpc.status.queryOptions(), refetchInterval: 60000 });
  if (!q.data) return <>Ministry Map</>;
  if (q.data.open) return <>Session open since {fmtTime(q.data.open.startedAt)}</>;
  if (q.data.last) return <>Last session {fmtShort(q.data.last.startedAt)}</>;
  return <>No sessions yet</>;
}

export default defineModuleUi({
  help: import.meta.glob<{ html: string }>('./help/*.md', { import: 'default' }),
  tile: { hue: 'teal', icon: Network, label: 'Ministry Map', Status },
  routes: [
    { path: '/', component: wrap(MapPage) },
    { path: '/sessions', component: wrap(SessionsPage) },
    { path: '/sessions/$id', component: wrap(MapPage) },
    { path: '/people', component: wrap(PeoplePage) },
    { path: '/settings', component: wrap(SettingsPage) },
  ],
  sidebar: [
    { key: 'map', label: 'Map', to: '/ministry-map', icon: Network, exact: true },
    { key: 'sessions', label: 'Sessions', to: '/ministry-map/sessions', icon: History },
    { key: 'people', label: 'On the map', to: '/ministry-map/people', icon: Users },
    { key: 'settings', label: 'Settings', to: '/ministry-map/settings', icon: Settings },
  ],
});
