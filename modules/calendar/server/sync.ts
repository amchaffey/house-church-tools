import { createHash } from 'node:crypto';
import type { MeetingSummary } from '@hct/contracts';
import type { CalendarSettings } from '../shared/index.ts';
import type { CalendarApi, GoogleEventBody } from './google.ts';

export interface Fragment {
  meetingId: string;
  key: string;
  label: string;
  text: string;
  href?: string;
  order: number;
}
export interface ProviderEvent {
  key: string;
  title: string;
  starts_at: Date;
  ends_at: Date;
  location: string | null;
  description?: string;
  attendeeEmails?: string[];
  cancelled: boolean;
}
export type Mode = 'develop' | 'test' | 'live';

export interface Desired {
  key: string;
  meetingId: string | null;
  calendarId: string;
  title: string;
  start: Date;
  end: Date;
  location: string | null;
  description: string | null;
  attendees: string[];
  /** provider event that was cancelled: delete it (with cancellation emails) */
  remove: boolean;
}

/** One line per fragment in the configured order. A fragment with no text prints nothing, never "TBD". */
export function describe(fragments: Fragment[], order: CalendarSettings['fragments'], appUrl: string): string {
  const abs = (h: string) => (h.startsWith('/') ? `${appUrl}${h}` : h);
  const rank = new Map(order.map((f, i) => [f.key, i] as const));
  const on = new Map(order.map((f) => [f.key, f.on] as const));
  const lines = fragments
    .filter((f) => f.text.trim() && on.get(f.key) !== false)
    .sort((a, b) => (rank.get(a.key) ?? 1000 + a.order) - (rank.get(b.key) ?? 1000 + b.order));
  return lines
    .map((f) => `${f.label}: ${f.text}${f.href ? (f.key === 'meal' ? ` - RSVP and sign up: ${abs(f.href)}` : ` ${abs(f.href)}`) : ''}`)
    .join('\n');
}

/** `pageUrl`: the house church page; every event description ends with it. */
export function meetingEvent(m: MeetingSummary, fragments: Fragment[], s: CalendarSettings, appUrl: string, pageUrl?: string) {
  if (m.status === 'cancelled') {
    return { title: `No House Church${m.note ? `: ${m.note}` : ''}`, location: null, description: null };
  }
  return {
    title: s.titleRule === 'meeting' && m.title ? m.title : s.title,
    location: m.location,
    description:
      [describe(fragments, s.fragments, appUrl), pageUrl ? `House church page: ${pageUrl}` : ''].filter(Boolean).join('\n\n') || null,
  };
}

/** Calendar and attendees by mode: Test writes to the trial calendar and invites only the trial list. */
export function route(mode: Mode, s: CalendarSettings, providerKey?: string): { calendarId: string | null; trial: boolean } {
  if (mode === 'test') return { calendarId: s.trialCalendarId, trial: true };
  const provider = providerKey ? s.providerCalendars[providerKey.split(':')[0] as string] : undefined;
  return { calendarId: provider ?? s.targetCalendarId ?? s.trialCalendarId, trial: false };
}

export function buildDesired(input: {
  mode: Mode;
  settings: CalendarSettings;
  meetings: MeetingSummary[];
  fragments: Fragment[];
  provider: ProviderEvent[];
  now: Date;
  appUrl: string;
  pageUrl?: string;
}): Desired[] {
  const out: Desired[] = [];
  const meetingRoute = route(input.mode, input.settings);
  for (const m of input.meetings) {
    if (m.endsAt < input.now) continue; // past meetings are left alone
    const e = meetingEvent(
      m,
      input.fragments.filter((f) => f.meetingId === m.id),
      input.settings,
      input.appUrl,
      input.pageUrl,
    );
    out.push({
      key: `meeting:${m.id}`,
      meetingId: m.id,
      calendarId: meetingRoute.calendarId ?? '',
      title: e.title,
      start: m.startsAt,
      end: m.endsAt,
      location: e.location,
      description: e.description,
      attendees: [],
      remove: false,
    });
  }
  for (const p of input.provider) {
    if (p.ends_at < input.now) continue;
    const r = route(input.mode, input.settings, p.key);
    out.push({
      key: p.key,
      meetingId: null,
      calendarId: r.calendarId ?? '',
      title: p.title,
      start: p.starts_at,
      end: p.ends_at,
      location: p.location,
      description: p.description ?? null,
      attendees: r.trial ? input.settings.trialAddresses : (p.attendeeEmails ?? []),
      remove: p.cancelled,
    });
  }
  return out;
}

const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
/** Everything written to Google. */
export const contentHash = (d: Desired) =>
  sha([d.calendarId, d.title, d.start.toISOString(), d.end.toISOString(), d.location, d.description, [...d.attendees].sort()]);
/** Fields an attendee sees change in their own calendar or inbox: only these send updates. */
export const visibleHash = (d: Desired) =>
  sha([d.calendarId, d.start.toISOString(), d.end.toISOString(), d.location, [...d.attendees].sort()]);

export interface StoredEvent {
  key: string;
  meetingId: string | null;
  googleEventId: string;
  calendarId: string;
  contentHash: string;
  visibleHash: string;
  startsAt: Date;
}
export interface Store {
  list(): Promise<StoredEvent[]>;
  upsert(e: StoredEvent): Promise<void>;
  remove(key: string, calendarId: string): Promise<void>;
}

export interface SyncResult {
  created: number;
  updated: number;
  deleted: number;
  unchanged: number;
  held: number;
  errors: string[];
}

const body = (d: Desired, tz: string): GoogleEventBody => ({
  summary: d.title,
  location: d.location ?? '',
  description: d.description ?? '',
  start: { dateTime: d.start.toISOString(), timeZone: tz },
  end: { dateTime: d.end.toISOString(), timeZone: tz },
  ...(d.attendees.length ? { attendees: d.attendees.map((email) => ({ email })) } : {}),
  extendedProperties: { private: { hct_key: d.key, ...(d.meetingId ? { hct_meeting_id: d.meetingId } : {}) } },
});

/**
 * Write only what changed (content hash). In Develop nothing is sent: each would-be write is held.
 * Only events carrying our hct_key property are ever updated or deleted. Stored rows are per (key, calendar):
 * Test mode only touches rows in the trial calendar; Live never touches trial rows, and moves an event between
 * calendars only when the live target changed. After the loop, future rows that are no longer desired are handed to
 * `resolveMissing`: a Desired to update/move them, 'remove' to delete them, or null to leave them.
 */
export async function applySync(
  desired: Desired[],
  deps: {
    mode: Mode;
    tz: string;
    api: CalendarApi | null;
    store: Store;
    hold: (subject: string, payload: Record<string, unknown>) => Promise<void>;
    trialCalendarId?: string | null;
    now?: Date;
    resolveMissing?: (row: StoredEvent) => Promise<Desired | 'remove' | null>;
  },
): Promise<SyncResult> {
  const res: SyncResult = { created: 0, updated: 0, deleted: 0, unchanged: 0, held: 0, errors: [] };
  const trial = deps.trialCalendarId ?? null;
  const rows = await deps.store.list();
  const mine = (r: StoredEvent) => (deps.mode === 'test' ? r.calendarId === trial : r.calendarId !== trial);
  const holdOnly = deps.mode === 'develop' || !deps.api;

  const handle = async (d: Desired) => {
    if (!d.calendarId) {
      res.errors.push(`${d.key}: no target calendar chosen yet`);
      return;
    }
    const sameKey = rows.filter((r) => r.key === d.key);
    const same = sameKey.find((r) => r.calendarId === d.calendarId);
    const moved = deps.mode === 'live' ? sameKey.find((r) => r.calendarId !== d.calendarId && r.calendarId !== trial) : undefined;
    const ch = contentHash(d);
    const vh = visibleHash(d);
    if (d.remove) {
      const row = same ?? moved;
      if (!row) return;
      if (holdOnly) {
        await deps.hold(`Delete event ${d.title}`, { key: d.key, calendarId: row.calendarId });
        res.held++;
        return;
      }
      await deps.api?.remove(row.calendarId, row.googleEventId, 'all');
      await deps.store.remove(d.key, row.calendarId);
      res.deleted++;
      return;
    }
    if (same && same.contentHash === ch) {
      res.unchanged++;
      return;
    }
    if (holdOnly) {
      await deps.hold(`${same || moved ? 'Update' : 'Create'} event ${d.title}`, {
        key: d.key,
        calendarId: d.calendarId,
        start: d.start,
        location: d.location,
        description: d.description,
        attendees: d.attendees,
      });
      res.held++;
      return;
    }
    const api = deps.api as CalendarApi;
    if (moved) {
      await api.remove(moved.calendarId, moved.googleEventId, 'none');
      await deps.store.remove(d.key, moved.calendarId);
    }
    const prev = same;
    const send = d.attendees.length && (!prev || prev.visibleHash !== vh) ? 'all' : 'none';
    let googleId = prev?.googleEventId ?? (await api.findByKey(d.calendarId, d.key));
    let created = false;
    if (googleId && !(await api.patch(d.calendarId, googleId, body(d, deps.tz), send))) googleId = null;
    if (!googleId) {
      googleId = await api.insert(d.calendarId, body(d, deps.tz), d.attendees.length ? 'all' : 'none');
      created = true;
    }
    await deps.store.upsert({
      key: d.key,
      meetingId: d.meetingId,
      googleEventId: googleId,
      calendarId: d.calendarId,
      contentHash: ch,
      visibleHash: vh,
      startsAt: d.start,
    });
    if (created && !prev && !moved) res.created++;
    else res.updated++;
  };

  const wanted = new Set(desired.map((d) => d.key));
  for (const d of desired) {
    try {
      await handle(d);
    } catch (e) {
      res.errors.push(`${d.key}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (deps.resolveMissing) {
    const now = deps.now ?? new Date();
    for (const row of rows) {
      if (wanted.has(row.key) || row.startsAt < now || !mine(row)) continue;
      try {
        const r = await deps.resolveMissing(row);
        if (!r) continue;
        if (r === 'remove') {
          if (holdOnly) {
            await deps.hold(`Delete event ${row.key}`, { key: row.key, calendarId: row.calendarId });
            res.held++;
          } else {
            await deps.api?.remove(row.calendarId, row.googleEventId, 'all');
            await deps.store.remove(row.key, row.calendarId);
            res.deleted++;
          }
        } else await handle(r);
      } catch (e) {
        res.errors.push(`${row.key}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  return res;
}
