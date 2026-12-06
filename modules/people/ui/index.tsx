import { defineModuleUi, useQuery } from '@hct/kernel-sdk/client';
import { Contact, House, Users } from 'lucide-react';
import { orpc } from './api.ts';
import { Directory } from './Directory.tsx';
import { DirectoryPage } from './PageDirectory.tsx';
import { Households } from './Households.tsx';
import { MyProfile, ProfileRoute } from './Profile.tsx';

function PeopleStatus() {
  const s = useQuery(orpc.stats.queryOptions());
  if (!s.data) return <>&nbsp;</>;
  return (
    <>
      {s.data.total} {s.data.total === 1 ? 'person' : 'people'}
      {s.data.visitors ? ` · ${s.data.visitors} ${s.data.visitors === 1 ? 'visitor' : 'visitors'}` : ''}
    </>
  );
}

export default defineModuleUi({
  help: import.meta.glob<{ html: string }>('./help/*.md', { import: 'default' }),
  tile: { hue: 'slate', icon: Users, label: 'People', Status: PeopleStatus },
  routes: [
    { path: '/', component: Directory },
    { path: '/households', component: Households },
    { path: '/person/$personId', component: ProfileRoute },
    { path: '/me', component: MyProfile },
  ],
  pageItems: { directory: { Page: DirectoryPage } },
  sidebar: [
    { key: 'directory', label: 'Directory', to: '/people', icon: Contact, exact: true },
    { key: 'households', label: 'Households', to: '/people/households', icon: House },
  ],
});
