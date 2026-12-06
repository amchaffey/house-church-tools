import { defineModuleUi, useQuery } from '@hct/kernel-sdk/client';
import { BookOpen, ListMusic } from 'lucide-react';
import { orpc } from './api.ts';
import { Library } from './Library.tsx';
import { Pager } from './Pager.tsx';
import { SetPage, SetsList } from './Sets.tsx';
import { SongPage } from './SongPage.tsx';
import { PublishedSetPage } from './PageSet.tsx';

function Status() {
  const { data } = useQuery(orpc.sets.list.queryOptions());
  if (!data) return <>Songs and sets</>;
  const live = data.filter((s) => s.published);
  if (live.length === 0) return <>No set published</>;
  return (
    <>
      Published: {live[0]!.title}
      {live.length > 1 ? ` +${live.length - 1}` : ''}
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
  help: import.meta.glob<{ html: string }>('./help/*.md', { import: 'default' }),
  tile: { hue: 'violet', icon: BookOpen, label: 'Songbook', Status },
  routes: [
    { path: '/', component: Library },
    { path: '/songs/$songId', component: SongPage, validateSearch: (s) => ({ edit: s.edit ? 1 : undefined }) },
    { path: '/sets', component: SetsList },
    { path: '/sets/$setId', component: SetPage },
    { path: '/sets/$setId/play', component: Pager },
  ],
  sidebar: useSidebar,
  pageItems: { set: { Page: PublishedSetPage } },
});
