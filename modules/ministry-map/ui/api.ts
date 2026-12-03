import { createModuleApi } from '@hct/kernel-sdk/client';
import type { router } from '../server/router.ts';

export const { client, orpc } = createModuleApi<typeof router>('ministry-map');
export const SESSION_REF = 'ministrymap.session';
