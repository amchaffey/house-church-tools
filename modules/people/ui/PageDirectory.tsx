import { type PageItemProps, useQuery } from '@hct/kernel-sdk/client';
import { EmptyState, Input } from '@hct/ui';
import { Mail, Phone, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { orpc } from './api.ts';

type Member = { id: string; name: string; phone: string | null; email: string | null };

/** `directory` bubble: names, households, phone and email, with a search box. */
export function DirectoryPage({ item, slug }: PageItemProps) {
  const q = useQuery(orpc.page.get.queryOptions({ input: { slug, itemId: item.id } }));
  const [text, setText] = useState('');
  const needle = text.trim().toLowerCase();
  const view = q.data;
  const homes = useMemo(() => {
    if (!view) return [];
    const match = (m: Member) =>
      `${m.name} ${m.email ?? ''}`.toLowerCase().includes(needle) ||
      (m.phone ?? '').replace(/\D/g, '').includes(needle.replace(/\D/g, '') || '\u0000');
    const all = [
      ...view.households.map((h) => ({ id: h.id, name: h.name, address: h.address, members: h.members })),
      ...view.alone.map((p) => ({ id: p.id, name: p.name, address: null, members: [p] })),
    ];
    if (!needle) return all;
    return all.flatMap((h) => {
      if (h.name.toLowerCase().includes(needle)) return [h];
      const members = h.members.filter(match);
      return members.length ? [{ ...h, members }] : [];
    });
  }, [view, needle]);
  if (q.isPending) return <div className="h-40 animate-pulse rounded-lg border bg-card" role="status" aria-label="Loading" />;
  if (q.isError) return <EmptyState text="The directory is not available right now." />;
  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Search by name, phone or email"
          aria-label="Search the directory"
          className="pl-9"
        />
      </div>
      {!view?.contact ? (
        <p className="text-[13px] text-muted-foreground">Phone numbers and emails are shown to signed-in members.</p>
      ) : null}
      {homes.length === 0 ? <EmptyState text="Nobody found." /> : null}
      {homes.map((h) => (
        <section key={h.id} className="rounded-lg border bg-card p-4 shadow-sm">
          <h2 className="text-[16px] font-semibold">{h.name}</h2>
          {h.address ? <p className="text-[14px] text-muted-foreground">{h.address}</p> : null}
          <ul className="mt-2 divide-y">
            {h.members.map((m) => (
              <li key={m.id} className="flex flex-col gap-0.5 py-2 text-[15px]">
                <span>{m.name}</span>
                {m.phone ? (
                  <a href={`tel:${m.phone}`} className="inline-flex min-h-8 items-center gap-1.5 text-[14px] text-primary hover:underline">
                    <Phone className="size-3.5" /> {m.phone}
                  </a>
                ) : null}
                {m.email ? (
                  <a
                    href={`mailto:${m.email}`}
                    className="inline-flex min-h-8 items-center gap-1.5 text-[14px] break-all text-primary hover:underline"
                  >
                    <Mail className="size-3.5" /> {m.email}
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
