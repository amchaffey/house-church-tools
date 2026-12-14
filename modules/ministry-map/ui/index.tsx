import { defineModuleUi, useQuery } from '@hct/kernel-sdk/client';
import { Network, Settings, Users } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { orpc } from './api.ts';

const MapPage = lazy(() => import('./MapPage.tsx').then((m) => ({ default: m.MapPage })));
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
  const { people, connections } = q.data;
  return (
    <>
      {people} {people === 1 ? 'person' : 'people'}, {connections} {connections === 1 ? 'connection' : 'connections'}
    </>
  );
}

export default defineModuleUi({
  help: import.meta.glob<{ html: string }>('./help/*.md', { import: 'default' }),
  tile: { hue: 'teal', icon: Network, label: 'Ministry Map', Status },
  routes: [
    { path: '/', component: wrap(MapPage) },
    // old session links (bookmarks, notes) open the live map
    { path: '/sessions', component: wrap(MapPage) },
    { path: '/sessions/$id', component: wrap(MapPage) },
    { path: '/people', component: wrap(PeoplePage) },
    { path: '/settings', component: wrap(SettingsPage) },
  ],
  sidebar: [
    { key: 'map', label: 'Map', to: '/ministry-map', icon: Network, exact: true },
    { key: 'people', label: 'On the map', to: '/ministry-map/people', icon: Users },
    { key: 'settings', label: 'Settings', to: '/ministry-map/settings', icon: Settings },
  ],
});
