import { defineJob, defineModule } from '@hct/kernel-sdk';
import { SchedulingSettings } from '../shared/index.ts';
import { ensureTypes, needFor, personName } from './data.ts';
import { assignmentsEmail, availabilityRequestEmail, cantMakeItEmail } from './emails.tsx';
import { needOverrides, publishedFor } from './lib.ts';
import { syncSchedulePage } from './page.ts';
import { router } from './router.ts';
import * as tables from './schema.ts';

/** Keeps the Schedule & Childcare button on the house church page in step (idempotent). */
const pageSweep = defineJob({ key: 'page.sync', sweep: async (ctx) => syncSchedulePage(ctx) });

export default defineModule({
  id: 'scheduling',
  permissions: {
    'scheduling.access': { label: 'Use Scheduling (Meetings, My assignments, My availability)' },
    'scheduling.schedule.manage': { label: 'Coordinate a schedule', scoped: true },
    'scheduling.type.admin': { label: 'Edit schedule types and edit meetings' },
  },
  db: tables,
  defaultGrants: { everyone: ['scheduling.access'] },
  settings: SchedulingSettings,
  api: router,
  jobs: [pageSweep],
  emails: [availabilityRequestEmail, assignmentsEmail, cantMakeItEmail],
  provides: {
    'meeting.fragments': async ({ meetingIds }, ctx) => {
      if (!meetingIds.length) return [];
      const [types, meetings] = [await ensureTypes(ctx), await Promise.all(meetingIds.map((id) => ctx.meetings.get(id)))];
      const rows = await publishedFor(ctx, meetingIds);
      const overrides = await needOverrides(ctx, meetingIds);
      const households = await ctx.directory.listHouseholds();
      const people = new Map(
        (await ctx.directory.getPeople([...new Set(rows.flatMap((r) => (r.personId ? [r.personId] : [])))])).map((p) => [p.id, p] as const),
      );
      const out = [];
      for (const m of meetings) {
        if (!m || m.status === 'cancelled') continue;
        for (const type of types) {
          if (!needFor(type, m, overrides).needed) continue;
          const mine = rows.filter((r) => r.meetingId === m.id && r.scheduleTypeId === type.id).sort((a, b) => a.slot - b.slot);
          const names = mine
            .map((r) =>
              r.personId
                ? people.get(r.personId)
                  ? personName(ctx, people.get(r.personId) as never)
                  : ''
                : (households.find((h) => h.id === r.householdId)?.name ?? ''),
            )
            .filter(Boolean);
          const topic = type.hasTopic ? m.title : null;
          const text = type.hasTopic ? [topic, names.join(', ')].filter(Boolean).join(' - ') : names.join(', ');
          if (text) out.push({ meetingId: m.id, key: type.fragmentKey, label: type.fragmentLabel, text, order: type.fragmentOrder });
        }
      }
      return out;
    },
    'meeting.assignments': async ({ meetingId }, ctx) => {
      const types = await ensureTypes(ctx);
      const m = await ctx.meetings.get(meetingId);
      const overrides = await needOverrides(ctx, [meetingId]);
      return (await publishedFor(ctx, [meetingId]))
        .filter((r) => r.personId || r.householdId)
        .filter((r) => {
          const type = types.find((x) => x.id === r.scheduleTypeId);
          return !!m && !!type && needFor(type, m, overrides).needed;
        })
        .map((r) => ({
          scheduleKey: types.find((x) => x.id === r.scheduleTypeId)?.key ?? '',
          slot: String(r.slot),
          assignee: r.personId ? { type: 'core.person', id: r.personId } : { type: 'core.household', id: r.householdId as string },
        }));
    },
  },
});
