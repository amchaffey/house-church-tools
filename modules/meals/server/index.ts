import { defineJob, defineModule } from '@hct/kernel-sdk';
import { and, eq, inArray } from '@hct/kernel-sdk/db';
import { MealsSettings } from '../shared/index.ts';
import { rsvpEmail, rsvpReminderEmail } from './emails.tsx';
import { appUrl, fmtDay, hasMeal, hostOf, mealPath, sendTime } from './lib.ts';
import { router } from './router.ts';
import * as t from './schema.ts';

/** RSVP email (Monday 9 AM by default) and reminder to households that have not answered (Thursday 9 AM). Idempotent via email_log. */
const rsvpSweep = defineJob({
  key: 'rsvp-emails',
  sweep: async (ctx, now) => {
    const s = await ctx.settings.get<MealsSettings>();
    const tz = (await ctx.community()).timezone;
    const meetings = (await ctx.meetings.list({ from: now, to: new Date(now.getTime() + 10 * 86_400_000) })).filter((m) =>
      hasMeal(s, m.kind),
    );
    if (!meetings.length) return;
    const households = await ctx.directory.listHouseholds();
    for (const m of meetings) {
      const rsvpDue = now >= sendTime(m.startsAt, s.rsvpDay, s.rsvpHour, tz);
      const remindDue = now >= sendTime(m.startsAt, s.reminderDay, s.reminderHour, tz);
      if (!rsvpDue && !remindDue) continue;
      const answered = new Set(
        (await ctx.tx((tx) => tx.select().from(t.rsvp).where(eq(t.rsvp.meetingId, m.id)))).map((r) => r.householdId),
      );
      const log = await ctx.tx((tx) => tx.select().from(t.emailLog).where(eq(t.emailLog.meetingId, m.id)));
      const [plan] = await ctx.tx((tx) => tx.select().from(t.plan).where(eq(t.plan.meetingId, m.id)));
      const theme = plan?.themeId
        ? await ctx.tx((tx) =>
            tx
              .select()
              .from(t.theme)
              .where(eq(t.theme.id, plan.themeId as string))
              .then((r) => r[0]?.name ?? null),
          )
        : null;
      const host = await hostOf(ctx, m.id);
      for (const kind of ['rsvp', 'reminder'] as const) {
        if (kind === 'rsvp' ? !rsvpDue : !remindDue) continue;
        for (const h of households) {
          if (kind === 'reminder' && answered.has(h.id)) continue;
          const adults = (await ctx.directory.getPeople(h.members.filter((x) => x.role === 'adult').map((x) => x.personId))).filter(
            (p) => p.email && !p.archivedAt,
          );
          for (const p of adults) {
            if (log.some((l) => l.kind === kind && l.personId === p.id)) continue;
            const claimed = await ctx.tx((tx) =>
              tx
                .insert(t.emailLog)
                .values({ communityId: ctx.communityId, meetingId: m.id, kind, personId: p.id })
                .onConflictDoNothing()
                .returning(),
            );
            if (!claimed.length) continue;
            const link = (answer: 'yes' | 'no') => ctx.links.create({ action: 'rsvp', personId: p.id, item: m.id, data: { answer } }).url;
            await ctx.notify.send(
              kind === 'rsvp' ? 'meals.rsvp' : 'meals.rsvp_reminder',
              { personId: p.id },
              {
                day: fmtDay(m.startsAt, tz),
                theme,
                host: host?.name ?? null,
                comingUrl: link('yes'),
                cantUrl: link('no'),
                url: `${appUrl()}${mealPath(m.id)}`,
              },
            );
          }
        }
      }
    }
  },
});

export default defineModule({
  id: 'meals',
  permissions: {
    'meals.access': { label: 'Use Meals (RSVP, claim items)' },
    'meals.manage': { label: 'Coordinate meals (themes, communion, allergies)' },
  },
  db: t,
  defaultGrants: { everyone: ['meals.access'] },
  settings: MealsSettings,
  api: router,
  emails: [rsvpEmail, rsvpReminderEmail],
  jobs: [rsvpSweep],
  provides: {
    'meeting.fragments': async ({ meetingIds }, ctx) => {
      const s = await ctx.settings.get<MealsSettings>();
      const plans = meetingIds.length ? await ctx.tx((tx) => tx.select().from(t.plan).where(inArray(t.plan.meetingId, meetingIds))) : [];
      const themes = await ctx.tx((tx) => tx.select().from(t.theme));
      const out = [];
      for (const id of meetingIds) {
        const m = await ctx.meetings.get(id);
        if (!m || m.status === 'cancelled' || !hasMeal(s, m.kind)) continue;
        const name = themes.find((x) => x.id === plans.find((p) => p.meetingId === id)?.themeId)?.name;
        if (name) out.push({ meetingId: id, key: 'meal', label: 'MEAL', text: name, href: mealPath(id), order: 40 });
      }
      return out;
    },
    'meeting.attendees': async ({ meetingId }, ctx) => {
      const rows = await ctx.tx((tx) =>
        tx
          .select()
          .from(t.rsvp)
          .where(and(eq(t.rsvp.meetingId, meetingId), eq(t.rsvp.answer, 'yes'))),
      );
      const out: { person: { type: string; id: string }; guests?: number }[] = [];
      for (const r of rows) {
        const h = await ctx.directory.getHousehold(r.householdId);
        for (const m of h?.members ?? [])
          out.push({
            person: { type: 'core.person', id: m.personId },
            ...(m.personId === r.answeredBy && r.guests ? { guests: r.guests } : {}),
          });
      }
      return out;
    },
    'profile.summary': async ({ personId, context }, ctx) => {
      if (context !== 'profile') return [];
      const [d] = await ctx.tx((tx) => tx.select().from(t.dietary).where(eq(t.dietary.personId, personId)));
      if (!d || (!d.allergies.length && !d.note)) return [];
      const items = [];
      if (d.allergies.length) items.push({ label: 'Allergies', text: d.allergies.join(', ') });
      if (d.note) items.push({ label: 'Dietary note', text: d.note });
      return [{ module: 'meals', title: 'Meals', sensitive: false, items }];
    },
  },
});
