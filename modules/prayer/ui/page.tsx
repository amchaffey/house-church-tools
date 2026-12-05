import { type PageItemProps, useMutation, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { Button, EmptyState, Input, Textarea, toast } from '@hct/ui';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { client, orpc } from './api.ts';

/** `requests` bubble: open requests, newest first. Members can add one. */
export function RequestsPage({ item, slug }: PageItemProps) {
  const input = { slug, itemId: item.id };
  const q = useQuery(orpc.page.list.queryOptions({ input }));
  const [adding, setAdding] = useState(false);
  if (q.isPending) return <div className="h-40 animate-pulse rounded-lg border bg-card" role="status" aria-label="Loading" />;
  if (q.isError) return <EmptyState text="Prayer requests are not available right now." />;
  return (
    <div className="flex flex-col gap-3">
      {q.data.canAdd ? (
        adding ? (
          <AddRequest input={input} onDone={() => setAdding(false)} />
        ) : (
          <Button className="w-full" onClick={() => setAdding(true)}>
            <Plus /> Add a request
          </Button>
        )
      ) : null}
      {q.data.requests.length === 0 ? <EmptyState text="No open requests right now." /> : null}
      {q.data.requests.map((r) => (
        <article key={r.id} className="rounded-lg border bg-card p-4 shadow-sm">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-[16px] font-semibold">{r.name}</h2>
            <span className="shrink-0 text-[13px] text-muted-foreground">{r.askedAgo}</span>
          </div>
          <p className="mt-1 text-[15px] whitespace-pre-wrap">{r.body}</p>
        </article>
      ))}
    </div>
  );
}

function AddRequest({ input, onDone }: { input: { slug: string; itemId: string }; onDone: () => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [who, setWho] = useState<{ id: string; name: string } | null>(null);
  const [search, setSearch] = useState('');
  const found = useQuery({ ...orpc.page.people.queryOptions({ input: { ...input, q: search } }), enabled: search.trim().length > 0 });
  const save = useMutation({
    mutationFn: () => client.page.add({ ...input, body: text.trim(), ...(who ? { personId: who.id } : {}) }),
    onSuccess: () => {
      toast('Prayer request saved');
      qc.invalidateQueries({ queryKey: orpc.page.key() });
      onDone();
    },
    onError: () => toast('Could not save the request. Try again.'),
  });
  return (
    <form
      className="flex flex-col gap-3 rounded-lg border bg-card p-4 shadow-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim() && !save.isPending) save.mutate();
      }}
    >
      <Textarea
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="What should we pray for?"
        aria-label="Prayer request"
        maxLength={2000}
      />
      {who ? (
        <button
          type="button"
          onClick={() => setWho(null)}
          className="inline-flex h-8 w-fit items-center gap-1 rounded-full bg-hue-gold-tint px-3 text-[13px] font-medium text-hue-gold"
        >
          For {who.name} <X className="size-3.5" aria-label="Remove" />
        </button>
      ) : (
        <div className="flex flex-col gap-1.5">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="For me. Search to pick someone else"
            aria-label="Request for"
          />
          {(found.data ?? []).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setWho(p);
                setSearch('');
              }}
              className="min-h-11 rounded-md border px-3 text-left text-[15px] hover:bg-muted"
            >
              {p.name}
            </button>
          ))}
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!text.trim() || save.isPending}>
          Save
        </Button>
      </div>
    </form>
  );
}
