import { createModuleApi, useQueryClient } from '@hct/kernel-sdk/client';
import type { router } from '../server/router.ts';

export const { client, orpc } = createModuleApi<typeof router>('prayer');

/** Refetch everything Prayer shows after a change. */
export function useRefresh() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries();
}

const dateFmt = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
/** "Fri, Dec 4" for a YYYY-MM-DD date. */
export const fmtDate = (iso: string) => dateFmt.format(new Date(`${iso}T00:00:00Z`));

/** "Fri, Dec 4 at 7:30 AM" in the community time zone. */
export function fmtWhen(d: Date, timeZone: string) {
  const day = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone }).format(d);
  const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone }).format(d);
  return `${day} at ${time}`;
}

export const firstName = (name: string) => name.split(' ')[0] ?? name;
