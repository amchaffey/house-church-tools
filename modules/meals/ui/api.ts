import { createModuleApi } from '@hct/kernel-sdk/client';
import type { router } from '../server/router.ts';

export const { client, orpc } = createModuleApi<typeof router>('meals');
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');
export const fmtDay = (d: Date | string) =>
  new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(d));
