import { createModuleApi } from '@hct/kernel-sdk/client';
import type { router } from '../server/router.ts';

export const { client, orpc } = createModuleApi<typeof router>('scheduling');

export const fmtDay = (d: Date | string) =>
  new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(d));
export const fmtTime = (d: Date | string) => new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date(d));
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');
export const DAY = 86_400_000;
export const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};
