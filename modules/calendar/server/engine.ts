import { createHash } from 'node:crypto';
import { pagePath } from '@hct/contracts';
import type { ModuleContext } from '@hct/kernel-sdk';
import { and, eq } from '@hct/kernel-sdk/db';
import { CalendarSettings } from '../shared/index.ts';
import { type CalendarApi, decrypt, googleConfig, restApi } from './google.ts';
import * as t from './schema.ts';
import {
  type Desired,
  type Fragment,
  type Mode,
  type ProviderEvent,
  type Store,
  type StoredEvent,
  applySync,
  buildDesired,
  meetingEvent,
} from './sync.ts';

export const appUrl = () => (process.env.APP_URL ?? 'http://localhost:5173').replace(/\/$/, '');
const DAY = 86_400_000;

export async function loadDesired(ctx: ModuleContext, settings: CalendarSettings, mode: Mode) {
  const now = ctx.now();
  const to = new Date(now.getTime() + settings.weeksAhead * 7 * DAY);
  const meetings = await ctx.meetings.list({ from: new Date(now.getTime() - DAY), to, includeCancelled: true, limit: 500 });
  const ids = meetings.map((m) => m.id);
  const fragments = ids.length ? ((await ctx.capabilities.callAll('meeting.fragments', { meetingIds: ids })) as Fragment[]) : [];
  const provider = (await ctx.capabilities.callAll('calendar.events', { range: { from: now, to } })) as ProviderEvent[];
  const pageUrl = `${appUrl()}${pagePath((await ctx.community()).pageSlug)}`;
  return { desired: buildDesired({ mode, settings, meetings, fragments, provider, now, appUrl: appUrl(), pageUrl }), fragments, provider };
}

const dbStore = (ctx: ModuleContext): Store => ({
  list: () => ctx.tx((tx) => tx.select().from(t.event).where(eq(t.event.communityId, ctx.communityId))),
  upsert: (e) =>
    ctx.tx((tx) =>
      tx
        .insert(t.event)
        .values({ communityId: ctx.communityId, ...e })
        .onConflictDoUpdate({
          target: [t.event.communityId, t.event.key, t.event.calendarId],
          set: {
            googleEventId: e.googleEventId,
            calendarId: e.calendarId,
            contentHash: e.contentHash,
            visibleHash: e.visibleHash,
            startsAt: e.startsAt,
            syncedAt: ctx.now(),
          },
        }),
    ),
  remove: async (key, calendarId) => {
    await ctx.tx((tx) =>
      tx.delete(t.event).where(and(eq(t.event.communityId, ctx.communityId), eq(t.event.key, key), eq(t.event.calendarId, calendarId))),
    );
  },
});

export async function apiFor(ctx: ModuleContext): Promise<{ api: CalendarApi | null; email: string | null; configured: boolean }> {
  const cfg = googleConfig();
  const [acct] = await ctx.tx((tx) => tx.select().from(t.googleAccount).where(eq(t.googleAccount.communityId, ctx.communityId)));
  if (!cfg || !acct) return { api: null, email: acct?.email ?? null, configured: !!cfg };
  return { api: restApi(cfg, decrypt(acct.refreshToken)), email: acct.email, configured: true };
}

/** Future rows no longer in the desired list: a meeting that was deleted is removed; one that moved out of the window is updated; provider events are removed only when their provider still returns others (a broken provider must not wipe the calendar). */
function missingResolver(ctx: ModuleContext, settings: CalendarSettings, mode: Mode, provider: ProviderEvent[], fragments: Fragment[]) {
  return async (row: StoredEvent): Promise<Desired | 'remove' | null> => {
    if (row.key.startsWith('meeting:')) {
      const id = row.key.slice('meeting:'.length);
      const m = await ctx.meetings.get(id);
      if (!m) return 'remove';
      if (m.endsAt < ctx.now()) return null;
      const frs = (await ctx.capabilities.callAll('meeting.fragments', { meetingIds: [id] })) as Fragment[];
      const e = meetingEvent(
        m,
        frs.length ? frs : fragments.filter((f) => f.meetingId === id),
        settings,
        appUrl(),
        `${appUrl()}${pagePath((await ctx.community()).pageSlug)}`,
      );
      const calendarId = mode === 'test' ? settings.trialCalendarId : (settings.targetCalendarId ?? settings.trialCalendarId);
      return {
        key: row.key,
        meetingId: id,
        calendarId: calendarId ?? '',
        title: e.title,
        start: m.startsAt,
        end: m.endsAt,
        location: e.location,
        description: e.description,
        attendees: [],
        remove: false,
      };
    }
    const prefix = row.key.split(':')[0];
    return provider.some((p) => p.key.split(':')[0] === prefix) ? 'remove' : null;
  };
}

const running = new Map<string, Promise<unknown>>();

/** Rebuild the calendar from meetings and providers. Idempotent: writes only what changed; held in Develop. */
export function runSync(ctx: ModuleContext) {
  const prev = running.get(ctx.communityId) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(() => doSync(ctx));
  running.set(ctx.communityId, next);
  return next as ReturnType<typeof doSync>;
}

async function doSync(ctx: ModuleContext) {
  const mode = ctx.release.mode;
  const settings = await ctx.settings.get<CalendarSettings>();
  const { desired, fragments, provider } = await loadDesired(ctx, settings, mode);
  const digest = createHash('sha256').update(JSON.stringify(desired)).digest('hex');
  const record = (status: string, summary: Record<string, unknown>) =>
    ctx.tx((tx) => tx.insert(t.syncRun).values({ communityId: ctx.communityId, mode, status, summary: { ...summary, digest } }));
  const runs = await ctx.tx((tx) => tx.select().from(t.syncRun).where(eq(t.syncRun.communityId, ctx.communityId)));
  const last = runs.sort((a, b) => b.at.getTime() - a.at.getTime())[0];
  if (mode === 'develop') {
    if (last?.mode === 'develop' && last.summary.digest === digest)
      return {
        status: 'held' as const,
        created: 0,
        updated: 0,
        deleted: 0,
        unchanged: 0,
        held: 0,
        errors: [] as string[],
        note: 'Nothing new to hold',
      };
    const res = await applySync(desired, {
      mode,
      tz: '',
      api: null,
      store: dbStore(ctx),
      hold: (subject, payload) => ctx.outbox.hold('calendar', { subject, ...payload }),
    });
    await record('held', res as never);
    return { status: 'held' as const, ...res };
  }
  const { api } = await apiFor(ctx);
  if (!api)
    return {
      status: 'not_connected' as const,
      created: 0,
      updated: 0,
      deleted: 0,
      unchanged: 0,
      held: 0,
      errors: ['Connect the church Google account first'],
    };
  const tz = (await ctx.community()).timezone;
  const res = await applySync(desired, {
    mode,
    tz,
    api,
    store: dbStore(ctx),
    trialCalendarId: settings.trialCalendarId,
    now: ctx.now(),
    resolveMissing: missingResolver(ctx, settings, mode, provider, fragments),
    hold: async () => {},
  });
  await record(res.errors.length ? 'errors' : 'ok', res as never);
  return { status: (res.errors.length ? 'errors' : 'ok') as 'errors' | 'ok', ...res };
}

export type { Desired };
