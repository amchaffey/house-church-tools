import { defineModuleUi, createModuleApi, useQuery, useMutation, useQueryClient, useCan } from '@hct/kernel-sdk/client';
import { Button, Card, CardContent, Input, PageHeader, EmptyState } from '@hct/ui';
import { Hand } from 'lucide-react';
import { useState } from 'react';
import type { router } from '../server/router.ts';

const { orpc } = createModuleApi<typeof router>('hello');

function Home() {
  const qc = useQueryClient();
  const { can } = useCan();
  const [text, setText] = useState('');
  const list = useQuery(orpc.list.queryOptions());
  const add = useMutation({
    ...orpc.add.mutationOptions(),
    onSuccess: () => {
      setText('');
      qc.invalidateQueries({ queryKey: orpc.list.key() });
    },
  });
  return (
    <>
      <PageHeader title={list.data?.greeting ?? 'Hello'} description="A reference module." />
      <form
        className="mb-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate({ text });
        }}
      >
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Say hello" aria-label="Greeting" />
        <Button type="submit" disabled={!text}>
          Add
        </Button>
      </form>
      {list.data?.rows.length === 0 ? <EmptyState icon={Hand} text="No greetings yet." /> : null}
      <div className="flex flex-col gap-2">
        {list.data?.rows.map((r) => (
          <Card key={r.id}>
            <CardContent className="pt-4 sm:pt-5">
              {r.text}
              {can('hello.manage') ? ' (you can remove this)' : ''}
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  );
}

export default defineModuleUi({
  tile: { hue: 'teal', icon: Hand, label: 'Hello', Status: () => <>A reference module</> },
  routes: [{ path: '/', component: Home }],
  sidebar: [{ key: 'home', label: 'Greetings', to: '/hello', icon: Hand, exact: true }],
  slots: {
    'person.actions': ({ person }) => (
      <Button size="sm" variant="outline">
        Say hello to {person.id.slice(0, 4)}
      </Button>
    ),
  },
});
