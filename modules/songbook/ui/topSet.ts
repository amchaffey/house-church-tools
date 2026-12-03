import { useQuery } from '@hct/kernel-sdk/client';
import { useEffect } from 'react';
import { orpc } from './api.ts';
import { readStore, writeStore } from './lib.ts';

const KEY = 'songbook.topSet';

/**
 * The set at the top of the Songbook. Cached on this device whenever it loads, so the pager still works with a bad
 * connection (the app shell itself is cached by the PWA).
 */
export function useTopSet() {
  const q = useQuery({ ...orpc.sets.top.queryOptions(), retry: 1, refetchOnWindowFocus: true });
  useEffect(() => {
    if (q.isSuccess) writeStore(KEY, q.data ? JSON.stringify(q.data) : null);
  }, [q.isSuccess, q.data]);
  const cached = q.isError ? readStore(KEY) : null;
  let fallback: typeof q.data = null;
  if (cached) {
    try {
      fallback = JSON.parse(cached);
    } catch {
      fallback = null;
    }
  }
  // a dated set drops off the day after its date, also from the copy saved on this device
  const today = new Date().toLocaleDateString('en-CA');
  const live = (v: typeof fallback) => (v && v.forDate && v.forDate < today ? null : v);
  const set = q.isSuccess ? live(q.data) : live(fallback);
  return { set: set ?? (q.isSuccess ? null : undefined), loading: q.isPending, offline: q.isError && !!set };
}
