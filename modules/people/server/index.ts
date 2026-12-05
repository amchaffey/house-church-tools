import { defineJob, defineModule } from '@hct/kernel-sdk';
import { syncDirectoryPage } from './page.ts';
import { router } from './router.ts';

/** Keeps the Directory button on the house church page in step (idempotent). */
const pageSweep = defineJob({ key: 'page.sync', sweep: async (ctx) => syncDirectoryPage(ctx) });

/** People: the member directory, households, profile page, notes and the one-time CSV import. Always live. */
export default defineModule({
  id: 'people',
  permissions: {
    'people.access': { label: 'Open the People directory' },
    'people.person.edit': { label: 'Add and edit people and households' },
  },
  defaultGrants: { everyone: ['people.access'], leaders: ['people.person.edit'] },
  api: router,
  jobs: [pageSweep],
});
