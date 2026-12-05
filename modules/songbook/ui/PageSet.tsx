import { type PageItemProps, useQuery } from '@hct/kernel-sdk/client';
import { bubblePath } from '@hct/contracts';
import { EmptyState } from '@hct/ui';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { footerLines } from '../shared/index.ts';
import { orpc } from './api.ts';
import { readStore, writeStore } from './lib.ts';
import { type PagerItem, SetPager } from './Pager.tsx';
import { ShareSheet } from './ShareSheet.tsx';

const cacheKey = (itemId: string) => `songbook.page.${itemId}`;

/**
 * The `set` bubble on the house church page: the pager, one song per screen. Members also get the set copy saved on this
 * device (so it works with a bad connection); a visitor never gets a copy of words they were not sent.
 */
export function PublishedSetPage({ item, slug, viewer }: PageItemProps) {
  const q = useQuery({ ...orpc.sets.page.queryOptions({ input: { slug, itemId: item.id } }), retry: 1 });
  const [sharing, setSharing] = useState(false);
  useEffect(() => {
    if (q.isSuccess && q.data.member) writeStore(cacheKey(item.id), JSON.stringify(q.data));
  }, [q.isSuccess, q.data, item.id]);
  const cached = useMemo(() => {
    if (!q.isError || !viewer.member) return null;
    try {
      const raw = readStore(cacheKey(item.id));
      return raw ? (JSON.parse(raw) as NonNullable<typeof q.data>) : null;
    } catch {
      return null;
    }
  }, [q.isError, viewer.member, item.id]);
  const set = q.data ?? cached;
  const footerFor = useCallback(
    (s: { copyright: string | null; ccliSongNo: string | null }) =>
      footerLines({
        copyright: s.copyright,
        ccliSongNo: s.ccliSongNo,
        churchName: set?.footer.churchName ?? '',
        licenseNo: set?.footer.licenseNo,
        usageLine: set?.footer.usageLine ?? '',
      }),
    [set],
  );
  const shareItems = useMemo(() => (set?.items ?? []).map((i) => ({ ...i, footer: footerFor(i) })), [set, footerFor]);

  if (q.isPending) return <div className="h-40 animate-pulse rounded-lg border bg-card" role="status" aria-label="Loading" />;
  if (!set) return <EmptyState text="This set is not on the page any more." />;
  if (set.items.length === 0) return <EmptyState text="This set has no songs yet." />;
  const signInHref = `/sign-in?next=${encodeURIComponent(bubblePath(slug, item.id))}`;
  return (
    <>
      <SetPager
        set={set}
        footerFor={footerFor}
        canChords={set.canChords}
        signInHref={signInHref}
        onShare={set.member ? () => setSharing(true) : undefined}
      />
      {set.member ? <ShareSheet open={sharing} onOpenChange={setSharing} items={shareItems} name={set.title} /> : null}
    </>
  );
}
