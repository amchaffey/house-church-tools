import { useQuery } from '@hct/kernel-sdk/client';
import { Button, EmptyState, Input, PageHeader, Select, Tabs, TabsList, TabsTrigger, useFuzzySearch } from '@hct/ui';
import { Inbox } from 'lucide-react';
import { useState } from 'react';
import { orpc } from './api.ts';
import { type ItemView, ItemFormSheet, ItemRowCard, ItemSheet } from './ItemSheet.tsx';
import { todayIn } from './lib.tsx';

export function OutboxPage() {
  const home = useQuery(orpc.meeting.home.queryOptions());
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [kind, setKind] = useState('any');
  const [status, setStatus] = useState('open');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<ItemView | null>(null);
  const [edit, setEdit] = useState<ItemView | undefined>();
  const [form, setForm] = useState(false);
  const tz = home.data?.tz ?? 'America/Chicago';
  const v = home.data?.viewer;
  const list = useQuery(
    orpc.item.list.queryOptions({
      input: {
        scope: v?.lead ? scope : 'mine',
        kind: kind === 'any' ? undefined : (kind as 'action'),
        status: status as 'open',
      },
    }),
  );
  const search = useFuzzySearch(list.data, {
    fields: { title: (i) => i.title, people: (i) => i.people.map((p) => p.name).join(' ') },
    boost: { title: 2 },
  });
  // Keep the server's due-date order while searching.
  const hits = q.trim() ? new Set(search(q)) : null;
  const items = list.data?.filter((i) => !hits || hits.has(i));
  return (
    <>
      <PageHeader title="Outbox" description="Action, communication and deferred items. Open items roll forward until done." />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {v?.lead ? (
          <Tabs value={scope} onValueChange={(s) => setScope(s as 'mine' | 'all')}>
            <TabsList>
              <TabsTrigger value="mine">Mine</TabsTrigger>
              <TabsTrigger value="all">All</TabsTrigger>
            </TabsList>
          </Tabs>
        ) : null}
        <div className="w-40">
          <Select
            aria-label="Kind"
            value={kind}
            onValueChange={setKind}
            options={[
              { value: 'any', label: 'All kinds' },
              { value: 'action', label: 'Action' },
              { value: 'communication', label: 'Communication' },
              { value: 'deferred', label: 'Deferred' },
            ]}
          />
        </div>
        <div className="w-36">
          <Select
            aria-label="Status"
            value={status}
            onValueChange={setStatus}
            options={[
              { value: 'open', label: 'Open' },
              { value: 'done', label: 'Done' },
              { value: 'dropped', label: 'Dropped' },
            ]}
          />
        </div>
        <Input className="max-w-[240px]" aria-label="Search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        {v?.lead ? (
          <Button
            className="ml-auto"
            onClick={() => {
              setEdit(undefined);
              setForm(true);
            }}
          >
            New item
          </Button>
        ) : null}
      </div>
      {items?.length === 0 ? <EmptyState icon={Inbox} text="Nothing here." /> : null}
      <div className="flex flex-col gap-2">
        {items?.map((i) => (
          <ItemRowCard key={i.id} item={i} tz={tz} today={todayIn(tz)} onOpen={setSel} />
        ))}
      </div>
      <ItemSheet
        item={sel}
        onClose={() => setSel(null)}
        tz={tz}
        isLead={!!v?.lead}
        isManage={!!v?.manage}
        onEdit={(i) => {
          setSel(null);
          setEdit(i);
          setForm(true);
        }}
      />
      <ItemFormSheet open={form} onOpenChange={setForm} item={edit} isLead={!!v?.lead} />
    </>
  );
}
