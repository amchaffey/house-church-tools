import { defineModuleUi, useCan, useMutation, useQuery } from '@hct/kernel-sdk/client';
import type { SidebarItem } from '@hct/kernel-sdk/client';
import { Button, toast } from '@hct/ui';
import { Layers, LayoutTemplate, Users } from 'lucide-react';
import { orpc } from './api.ts';
import { PersonGrid } from './Grid.tsx';
import { Home } from './Home.tsx';
import { TemplateEditor } from './Template.tsx';

function Status() {
  const q = useQuery(orpc.disciples.queryOptions());
  if (!q.data) return <>Your disciples</>;
  return <>{q.data.length === 1 ? '1 disciple' : `${q.data.length} disciples`}</>;
}

function AddToPipeline({ person }: { person: { type: string; id: string } }) {
  const mine = useQuery(orpc.isMine.queryOptions({ input: { personId: person.id } }));
  const add = useMutation({
    ...orpc.discipleAdd.mutationOptions(),
    onSuccess: () => {
      mine.refetch();
      toast('Added to your Pipeline');
    },
  });
  if (person.type !== 'core.person' || mine.data) return null;
  return (
    <Button size="sm" variant="outline" onClick={() => add.mutate({ personId: person.id })}>
      <Layers /> Add to my Pipeline
    </Button>
  );
}

export default defineModuleUi({
  help: import.meta.glob<{ html: string }>('./help/*.md', { import: 'default' }),
  tile: { hue: 'indigo', icon: Layers, label: 'Leadership Pipeline', Status },
  routes: [
    { path: '/', component: Home },
    { path: '/people/$personId', component: PersonGrid },
    { path: '/template', component: TemplateEditor, permission: 'pipeline.template.manage' },
  ],
  sidebar: (): SidebarItem[] => {
    const { can } = useCan();
    return [
      { key: 'home', label: 'My disciples', to: '/pipeline', icon: Users, exact: true },
      ...(can('pipeline.template.manage') ? [{ key: 'template', label: 'Template', to: '/pipeline/template', icon: LayoutTemplate }] : []),
    ];
  },
  slots: { 'person.actions': ({ person }) => <AddToPipeline person={person} /> },
});
