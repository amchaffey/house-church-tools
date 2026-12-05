import { defineJob, defineModule } from '@hct/kernel-sdk';
import { and, eq, inArray } from '@hct/kernel-sdk/db';
import { PrayerSettings } from '../shared/index.ts';
import { reminderEmail } from './emails.tsx';
import { router } from './router.ts';
import { request } from './schema.ts';
import * as tables from './schema.ts';
import { syncRequestsPage } from './page.ts';
import { sendDueReminders } from './sweep.ts';

const remindersTick = defineJob({
  key: 'reminders.tick',
  sweep: async (ctx, now) => {
    await sendDueReminders(ctx, now);
    await syncRequestsPage(ctx);
  },
});

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export default defineModule({
  id: 'prayer',
  permissions: { 'prayer.access': { label: 'Use Prayer' } },
  db: tables,
  defaultGrants: { everyone: ['prayer.access'] },
  provides: {
    'profile.summary': async ({ personId, context }, ctx) => {
      if (context !== 'profile') return [];
      const open = await ctx.tx((tx) =>
        tx
          .select()
          .from(request)
          .where(and(eq(request.communityId, ctx.communityId), eq(request.personId, personId), eq(request.status, 'open'))),
      );
      open.sort((a, b) => (a.askedOn < b.askedOn ? 1 : a.askedOn > b.askedOn ? -1 : 0));
      const newest = open[0];
      return [
        {
          module: 'prayer',
          title: 'Prayer',
          sensitive: false,
          items: [
            { label: 'Open requests', text: String(open.length), href: `/prayer/p/${personId}` },
            ...(newest
              ? [
                  {
                    label: 'Newest',
                    text: clip(newest.body, 120),
                    href: `/prayer/p/${personId}`,
                    ref: { type: 'prayer.request', id: newest.id },
                  },
                ]
              : []),
          ],
        },
      ];
    },
    'refs.resolve': async ({ refs }, ctx) => {
      const mine = refs.filter((r) => r.type === 'prayer.request');
      if (!mine.length) return [];
      const rows = await ctx.tx((tx) =>
        tx
          .select()
          .from(request)
          .where(
            and(
              eq(request.communityId, ctx.communityId),
              inArray(
                request.id,
                mine.map((r) => r.id),
              ),
            ),
          ),
      );
      return mine.map((r) => {
        const row = rows.find((x) => x.id === r.id);
        return row
          ? { ref: r, label: clip(row.body, 60), href: `/prayer/p/${row.personId}#request-${row.id}` }
          : { ref: r, label: 'Prayer request', deleted: true };
      });
    },
  },
  api: router,
  jobs: [remindersTick],
  emails: [reminderEmail],
  settings: PrayerSettings,
});
