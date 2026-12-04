import { defineModuleUi } from '@hct/kernel-sdk/client';
import { BookOpen, ListMusic } from 'lucide-react';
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
  return [
    { key: 'songs', label: 'Songs', to: '/songbook', icon: BookOpen, exact: true },
    { key: 'sets', label: 'Sets', to: '/songbook/sets', icon: ListMusic },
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
  ],
  sidebar: useSidebar,
});
