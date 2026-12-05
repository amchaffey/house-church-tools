import { defineJob, defineModule } from '@hct/kernel-sdk';
import { SongSettings } from '../shared/index.ts';
import { fragments } from './fragments.ts';
import { syncAllSets } from './publish.ts';
import { router } from './router.ts';
import * as tables from './schema.ts';

/** Keeps the house church page in step with the published sets (idempotent). */
const pageSweep = defineJob({ key: 'page.sync', sweep: async (ctx) => syncAllSets(ctx) });

export default defineModule({
  id: 'songbook',
  permissions: {
    'songbook.access': { label: 'Read songs and sets' },
    'songbook.add': { label: 'Add songs (and edit your own)' },
    'songbook.edit': { label: "Edit or archive your house church's songs, and edit shared songs" },
    'songbook.sets': { label: 'Build and edit sets, and see chords on the house church page' },
  },
  db: tables,
  tenancy: { kind: 'community', crossCommunityRead: true, crossCommunityUpdate: true },
  // Admins hold `*`. The Leaders group stands in for the Worship group until Admin can name one.
  defaultGrants: { everyone: ['songbook.access'], leaders: ['songbook.add', 'songbook.edit', 'songbook.sets'] },
  provides: { 'meeting.fragments': fragments },
  api: router,
  jobs: [pageSweep],
  settings: SongSettings,
});
