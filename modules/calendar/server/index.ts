import { defineJob, defineModule } from '@hct/kernel-sdk';
import { CalendarSettings } from '../shared/index.ts';
import { runSync } from './engine.ts';
import { router } from './router.ts';
import * as tables from './schema.ts';

/** Hourly sweep: rebuild from meetings and providers; writes only what changed. */
const sync = defineJob({ key: 'sync', sweep: async (ctx) => void (await runSync(ctx)) });

export default defineModule({
  id: 'calendar',
  permissions: {
    'calendar.access': { label: 'Open Calendar (always grant together with Connect and manage)' },
    'calendar.manage': { label: 'Connect and manage the Google Calendar (also needs Open Calendar)' },
  },
  db: tables,
  defaultGrants: {},
  settings: CalendarSettings,
  api: router,
  jobs: [sync],
  on: {
    /** Something on a meeting changed (assignments published, theme chosen, meeting edited): rebuild now. */
    'meeting.changed': async (_event, ctx) => void (await runSync(ctx)),
  },
});
