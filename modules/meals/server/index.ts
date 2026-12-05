import { defineJob, defineModule } from '@hct/kernel-sdk';
import { bubblePath, pagePath } from '@hct/contracts';
import { and, eq, inArray } from '@hct/kernel-sdk/db';
import { MealsSettings } from '../shared/index.ts';
import { rsvpEmail, rsvpReminderEmail } from './emails.tsx';
import { dinnerItem, dinnerKey, syncDinner, themeNameOf } from './core.ts';
import { appUrl, fmtDay, hasMeal, hostOf, sendTime, shouldSend } from './lib.ts';
import { router } from './router.ts';
import * as t from './schema.ts';

/**
 * From the RSVP time (Monday 9 AM by default) until the meeting ends: the Dinner button on the house church page. At the same time the RSVP
 * email, and the reminder to households that have not answered (Thursday 9 AM). Idempotent via email_log and ctx.page.publish.
 */
const rsvpSweep = defineJob({
  key: 'rsvp-emails',
  sweep: async (ctx, now) => {
    const s = await ctx.settings.get<MealsSettings>();
    const tz = (await ctx.community()).timezone;
    const { pageSlug } = await ctx.community();
    const upcoming = (await ctx.meetings.list({ from: new Date(now.getTime() - DAY), to: new Date(now.getTime() + 10 * DAY) })).filter(
      (m) => m.endsAt > now && hasMeal(s, m.kind),
    );
    // the Dinner button of every meeting due, and none for a meeting that is no longer due
    const dinners = new Map<string, string>();
    for (const m of upcoming) {
      const item = await syncDinner(ctx, m);
      if (item) dinners.set(m.id, item.id);
    }
    for (const i of await ctx.page.list())
      if (i.key.startsWith('dinner:') && !upcoming.some((m) => dinnerKey(m.id) === i.key)) await ctx.page.unpublish(i.key);
    const meetings = upcoming.filter((m) => m.startsAt >= now);
    if (!meetings.length) return;
    const households = await ctx.directory.listHouseholds();
    for (const m of meetings) {
      const rsvpAt = sendTime(m.startsAt, s.rsvpDay, s.rsvpHour, tz);
      const remindAt = sendTime(m.startsAt, s.reminderDay, s.reminderHour, tz);
      if (now < rsvpAt) continue;
      const answered = new Set(
        (await ctx.tx((tx) => tx.select().from(t.rsvp).where(eq(t.rsvp.meetingId, m.id)))).map((r) => r.householdId),
      );
      const log = await ctx.tx((tx) => tx.select().from(t.emailLog).where(eq(t.emailLog.meetingId, m.id)));
      const theme = await themeNameOf(ctx, m.id);
      const dinnerId = dinners.get(m.id);
      const pageUrl = `${appUrl()}${dinnerId ? bubblePath(pageSlug, dinnerId) : pagePath(pageSlug)}`;
      const host = await hostOf(ctx, m.id);
      for (const kind of ['rsvp', 'reminder'] as const) {
        for (const h of households) {
          const adults = (await ctx.directory.getPeople(h.members.filter((x) => x.role === 'adult').map((x) => x.personId))).filter(
            (p) => p.email && !p.archivedAt,
          );
          for (const p of adults) {
            if (!shouldSend({ kind, now, rsvpAt, remindAt, logged: log, personId: p.id, answered: answered.has(h.id) })) continue;
            const claimed = await ctx.tx((tx) =>
              tx
                .insert(t.emailLog)
                .values({ communityId: ctx.communityId, meetingId: m.id, kind, personId: p.id })
                .onConflictDoNothing()
                .returning(),
            );
            if (!claimed.length) continue;
            // the signed link opens only this Dinner button, as this person; the answer is preselected, not saved
            const link = (answer: 'yes' | 'no') =>
              dinnerId
                ? `${pageUrl}?t=${ctx.links.create({ action: 'rsvp', personId: p.id, item: dinnerId }).token}&answer=${answer}`
                : pageUrl;
            await ctx.notify.send(
              kind === 'rsvp' ? 'meals.rsvp' : 'meals.rsvp_reminder',
              { personId: p.id },
              {
                day: fmtDay(m.startsAt, tz),
                theme,
                host: host?.name ?? null,
                comingUrl: link('yes'),
                cantUrl: link('no'),
                url: pageUrl,
              },
            );
          }
        }
      }
    }
  },
});

const DAY = 86_400_000;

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
      const { pageSlug } = await ctx.community();
      const out = [];
      for (const id of meetingIds) {
        const m = await ctx.meetings.get(id);
        if (!m || m.status === 'cancelled' || !hasMeal(s, m.kind)) continue;
        const name = themes.find((x) => x.id === plans.find((p) => p.meetingId === id)?.themeId)?.name;
        // the Dinner button once it is on the page (RSVP and sign up there), the house church page before that
        const item = await dinnerItem(ctx, id);
        if (name)
          out.push({
            meetingId: id,
            key: 'meal',
            label: 'MEAL',
            text: name,
            href: item ? bubblePath(pageSlug, item.id) : pagePath(pageSlug),
            order: 40,
          });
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
