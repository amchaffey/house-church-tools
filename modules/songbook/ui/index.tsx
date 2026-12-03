import { defineModuleUi, useCan } from '@hct/kernel-sdk/client';
import { BookOpen, ListMusic, Upload } from 'lucide-react';
import { ImportPage } from './ImportPage.tsx';
import { Library } from './Library.tsx';
import { Pager } from './Pager.tsx';
import { SetPage, SetsList } from './Sets.tsx';
import { SongPage } from './SongPage.tsx';
import { useTopSet } from './topSet.ts';

function Status() {
  const { set } = useTopSet();
  if (!set) return <>Songs and sets</>;
  const n = set.items.length;
  return (
    <>
      {n} {n === 1 ? 'song' : 'songs'} at the top · {set.title}
    </>
  );
}

function useSidebar() {
  const { can } = useCan();
  return [
    { key: 'songs', label: 'Songs', to: '/songbook', icon: BookOpen, exact: true },
    { key: 'sets', label: 'Sets', to: '/songbook/sets', icon: ListMusic },
    ...(can('church.admin') ? [{ key: 'import', label: 'Import', to: '/songbook/import', icon: Upload }] : []),
  ];
}

export default defineModuleUi({
  tile: { hue: 'violet', icon: BookOpen, label: 'Songbook', Status },
  routes: [
    { path: '/', component: Library },
    { path: '/songs/$songId', component: SongPage, validateSearch: (s) => ({ edit: s.edit ? 1 : undefined }) },
    { path: '/sets', component: SetsList },
    { path: '/sets/$setId', component: SetPage },
    { path: '/sets/$setId/play', component: Pager },
    { path: '/import', component: ImportPage, permission: 'church.admin' },
  ],
  sidebar: useSidebar,
});

