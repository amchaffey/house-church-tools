import { setLinkToken } from '@hct/kernel-sdk/client';
import { type PageItem, type PageViewer, bubblePath } from '@hct/contracts';
import { ThemeToggle, ToolIcon } from '@hct/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, Navigate, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { ArrowLeft, Link2 } from 'lucide-react';
import { useEffect } from 'react';
import { kernel } from '../lib.ts';
import { moduleUis } from '../modules.ts';
import { HelpButton } from '../help-ui/HelpButton.tsx';
import { usePageHead } from './usePageHead.ts';
import { recallLinkToken, rememberLinkToken } from './util.ts';

/**
 * `/<slug>/<itemId>`: one tool's page for one item. Plain background, a sticky white bar (back arrow, tool icon, title, theme button),
 * then the tool's `pageItems[kind].Page`. `?t=<token>` (from an email) is kept for this tab, sent with every tool call, and removed from the URL.
 */
export function PageBubble() {
  const { slug, itemId } = useParams({ strict: false }) as { slug: string; itemId: string };
  const search = useSearch({ strict: false }) as { t?: string; answer?: string };
  const navigate = useNavigate();
  const fromUrl = typeof search.t === 'string' && search.t ? search.t : undefined;
  const token = fromUrl ?? recallLinkToken(itemId);
  // Set while rendering (not in an effect): the tool's Page runs its first queries in its own effects, which run before ours.
  setLinkToken(token ?? null);
  useEffect(() => {
    if (!fromUrl) return;
    rememberLinkToken(itemId, fromUrl);
    navigate({ to: '/$slug/$itemId', params: { slug, itemId }, search: search.answer ? { answer: search.answer } : {}, replace: true });
  }, [fromUrl, itemId, slug, navigate, search.answer]);
  useEffect(() => () => setLinkToken(null), []);

  const q = useQuery({
    queryKey: ['page-item', slug, itemId, token ?? null],
    queryFn: () => kernel.pageItem.get({ slug, itemId, token }),
    retry: false,
  });
  usePageHead(slug, q.data?.item.title ?? 'House church');
  const ui = q.data ? moduleUis.find((m) => m.id === q.data.item.module)?.ui : undefined;
  const Icon = ui?.tile.icon ?? Link2;

  if (q.data?.locked) return <Navigate to="/sign-in" search={{ next: bubblePath(slug, itemId) }} replace />;
  const item = q.data && !q.data.locked ? (q.data.item as PageItem) : undefined;
  const entry = item ? ui?.pageItems?.[item.kind] : undefined;
  const viewer: PageViewer | undefined = q.data
    ? { personId: q.data.viewer.personId, via: q.data.viewer.via, member: q.data.viewer.member }
    : undefined;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 flex h-14 items-center gap-3 border-b bg-card px-3">
        <Link
          to="/$slug"
          params={{ slug }}
          aria-label="Back to the page"
          className="grid size-9 place-items-center rounded-lg hover:bg-muted"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <ToolIcon hue={ui?.tile.hue ?? 'slate'} icon={Icon} size={32} />
        <h1 className="min-w-0 flex-1 truncate text-[17px] font-semibold">{q.data?.item.title ?? ''}</h1>
        <HelpButton />
        <ThemeToggle />
      </header>
      <main className="mx-auto w-full max-w-[560px] px-4 py-4">
        {q.isPending ? (
          <div className="h-40 animate-pulse rounded-lg border bg-card" role="status" aria-label="Loading" />
        ) : q.isError || !item || !viewer ? (
          <div className="grid gap-3 rounded-lg border bg-card p-5 text-center">
            <h2 className="text-[18px]">This item is no longer on the page</h2>
            <Link to="/$slug" params={{ slug }} className="text-primary hover:underline">
              Back to the page
            </Link>
          </div>
        ) : entry ? (
          <entry.Page item={item} slug={slug} viewer={viewer} linkToken={token} />
        ) : (
          <div className="rounded-lg border bg-card p-5 text-muted-foreground">This is not available here yet.</div>
        )}
      </main>
    </div>
  );
}
