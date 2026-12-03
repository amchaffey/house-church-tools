import { ORPCError, api } from '@hct/kernel-sdk';
import { eq } from '@hct/kernel-sdk/db';
import { z } from 'zod';
import { CalendarSettings } from '../shared/index.ts';
import { apiFor, loadDesired, runSync } from './engine.ts';
import { authUrl, encrypt, exchangeCode, googleConfig } from './google.ts';
import * as t from './schema.ts';

const M = 'calendar.manage';

export const router = {
  status: api.can(M).handler(async ({ context }) => {
    const [acct] = await context.tx((tx) => tx.select().from(t.googleAccount).where(eq(t.googleAccount.communityId, context.communityId)));
    const runs = await context.tx((tx) => tx.select().from(t.syncRun));
    const last = runs.sort((a, b) => b.at.getTime() - a.at.getTime())[0] ?? null;
    return {
      mode: context.release.mode,
      configured: !!googleConfig(),
      connected: !!acct,
      email: acct?.email ?? null,
      lastSync: last ? { at: last.at, status: last.status, mode: last.mode, summary: last.summary } : null,
      settings: await context.settings.get<CalendarSettings>(),
    };
  }),

  preview: api.can(M).handler(async ({ context }) => {
    const settings = await context.settings.get<CalendarSettings>();
    const { desired, fragments } = await loadDesired(context, settings, context.release.mode === 'develop' ? 'live' : context.release.mode);
    const tz = (await context.community()).timezone;
    return {
      tz,
      events: desired
        .sort((a, b) => a.start.getTime() - b.start.getTime())
        .slice(0, 5)
        .map((d) => ({
          key: d.key,
          title: d.title,
          start: d.start,
          end: d.end,
          location: d.location,
          description: d.description,
          attendees: d.attendees,
          remove: d.remove,
        })),
      fragmentKeys: [...new Set(fragments.map((f) => f.key))],
    };
  }),

  settings: {
    save: api
      .can(M)
      .input(CalendarSettings)
      .handler(({ context, input }) => context.settings.set(input)),
  },

  calendars: {
    list: api.can(M).handler(async ({ context }) => {
      const { api: g } = await apiFor(context);
      if (!g) return [];
      return g.listCalendars();
    }),
    createTrial: api.can(M).handler(async ({ context }) => {
      if (context.release.mode === 'develop') {
        await context.outbox.hold('calendar', { subject: 'Create calendar House Church (trial)' });
        return { id: null, held: true as const };
      }
      const { api: g } = await apiFor(context);
      if (!g) throw new ORPCError('BAD_REQUEST', { message: 'Connect the Google account first' });
      const id = await g.createCalendar('House Church (trial)', (await context.community()).timezone);
      const s = await context.settings.get<CalendarSettings>();
      await context.settings.set({ ...s, trialCalendarId: id });
      return { id, held: false as const };
    }),
  },

  oauth: {
    start: api.can(M).handler(async ({ context }) => {
      const cfg = googleConfig();
      if (!cfg)
        throw new ORPCError('BAD_REQUEST', {
          message: 'Google OAuth is not configured on the server (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)',
        });
      const { token } = context.links.create({ action: 'oauth', personId: context.user.personId });
      return { url: authUrl(cfg, token) };
    }),
    finish: api
      .can(M)
      .input(z.object({ code: z.string(), state: z.string() }))
      .handler(async ({ context, input }) => {
        const link = context.links.verify(input.state, { action: 'oauth' });
        if (!link || link.personId !== context.user.personId)
          throw new ORPCError('BAD_REQUEST', { message: 'This sign-in did not start here. Try Connect again.' });
        const cfg = googleConfig();
        if (!cfg) throw new ORPCError('BAD_REQUEST', { message: 'Google OAuth is not configured' });
        const { refreshToken, email } = await exchangeCode(cfg, input.code);
        await context.tx((tx) =>
          tx
            .insert(t.googleAccount)
            .values({ communityId: context.communityId, email, refreshToken: encrypt(refreshToken), connectedBy: context.user.personId })
            .onConflictDoUpdate({
              target: [t.googleAccount.communityId],
              set: { email, refreshToken: encrypt(refreshToken), connectedBy: context.user.personId, connectedAt: context.now() },
            }),
        );
        return { email };
      }),
    disconnect: api.can(M).handler(async ({ context }) => {
      await context.tx((tx) => tx.delete(t.googleAccount).where(eq(t.googleAccount.communityId, context.communityId)));
    }),
  },

  syncNow: api.can(M).handler(({ context }) => runSync(context)),
};
