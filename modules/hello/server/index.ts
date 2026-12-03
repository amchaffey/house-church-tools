import { defineJob, defineModule } from '@hct/kernel-sdk';
import { count } from 'drizzle-orm';
import { HelloSettings } from '../shared/index.ts';
import { digestEmail } from './emails.tsx';
import { router } from './router.ts';
import * as tables from './schema.ts';

/** Idempotent sweep: runs on startup and every hourly wake-up, whatever time it is. */
const dailyDigest = defineJob({
  key: 'daily-digest',
  sweep: async (ctx, now) => {
    const n = await ctx.tx((tx) => tx.select({ n: count() }).from(tables.greeting));
    ctx.log.info('hello sweep at', now.toISOString(), 'greetings:', n[0]?.n);
  },
});

export default defineModule({
  id: 'hello',
  permissions: {
    'hello.access': { label: 'Use Hello' },
    'hello.manage': { label: "Remove anyone's greeting" },
  },
  db: tables,
  defaultGrants: { everyone: ['hello.access'] },
  provides: {
    'meeting.fragments': async ({ meetingIds }, ctx) => {
      const s = await ctx.settings.get<HelloSettings>();
      return meetingIds.map((meetingId) => ({ meetingId, key: 'hello', label: 'HELLO', text: s.greeting, order: 99 }));
    },
    'profile.summary': async ({ personId, context }) => {
      if (context !== 'profile') return [];
      return [{ module: 'hello', title: 'Hello', sensitive: false, items: [{ label: 'Person', text: personId }] }];
    },
  },
  api: router,
  jobs: [dailyDigest],
  emails: [digestEmail],
  settings: HelloSettings,
});
