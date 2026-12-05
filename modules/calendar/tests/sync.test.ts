import type { MeetingSummary } from '@hct/contracts';
import { describe, expect, it } from 'vitest';
import { CalendarSettings } from '../shared/index.ts';
import type { CalendarApi } from '../server/google.ts';
import { type Store, type StoredEvent, applySync, buildDesired, describe as describeFragments, meetingEvent } from '../server/sync.ts';

const settings = CalendarSettings.parse({
  trialCalendarId: 'trial',
  targetCalendarId: 'live',
  trialAddresses: ['trial@example.com'],
  providerCalendars: { agenda: 'church' },
});
const m = (over: Partial<MeetingSummary> = {}): MeetingSummary => ({
  id: 'm1',
  communityId: 'c',
  startsAt: new Date('2026-12-12T00:30:00Z'),
  endsAt: new Date('2026-12-12T03:30:00Z'),
  status: 'planned',
  kind: 'regular',
  title: 'Romans 8:1-17',
  location: '12 Oak St',
  note: null,
  ...over,
});
const frags = [
  { meetingId: 'm1', key: 'worship', label: 'WORSHIP', text: 'Anthony', order: 30 },
  { meetingId: 'm1', key: 'topic', label: 'TOPIC', text: 'Romans 8:1-17 - Jacob R', order: 10 },
  { meetingId: 'm1', key: 'meal', label: 'MEAL', text: 'Pasta', href: '/meals/meeting/m1', order: 40 },
  { meetingId: 'm1', key: 'childcare', label: 'CHILDCARE', text: '  ', order: 50 },
];

function fakeApi() {
  const calls: string[] = [];
  let n = 0;
  const api: CalendarApi = {
    listCalendars: async () => [],
    createCalendar: async () => 'x',
    findByKey: async () => null,
    insert: async (cal, body, send) => {
      calls.push(`insert ${cal} ${body.summary} ${send}`);
      return `g${++n}`;
    },
    patch: async (cal, id, body, send) => {
      calls.push(`patch ${cal} ${id} ${send}`);
      return true;
    },
    remove: async (cal, id, send) => {
      calls.push(`remove ${cal} ${id} ${send}`);
    },
  };
  return { api, calls };
}
function memStore(): Store & { rows: Map<string, StoredEvent> } {
  const rows = new Map<string, StoredEvent>();
  return {
    rows,
    list: async () => [...rows.values()],
    upsert: async (e) => void rows.set(`${e.key}|${e.calendarId}`, e),
    remove: async (k, c) => void rows.delete(`${k}|${c}`),
  };
}

describe('event format', () => {
  it('orders lines by settings, prints nothing for empty fragments', () => {
    expect(describeFragments(frags, settings.fragments, 'https://app')).toBe(
      'TOPIC: Romans 8:1-17 - Jacob R\nWORSHIP: Anthony\nMEAL: Pasta - RSVP and sign up: https://app/meals/meeting/m1',
    );
  });
  it('ends the description with the house church page link', () => {
    expect(meetingEvent(m(), frags, settings, 'https://app', 'https://app/h/joy').description).toBe(
      'TOPIC: Romans 8:1-17 - Jacob R\nWORSHIP: Anthony\nMEAL: Pasta - RSVP and sign up: https://app/meals/meeting/m1\n\nHouse church page: https://app/h/joy',
    );
    expect(meetingEvent(m(), [], settings, 'https://app', 'https://app/h/joy').description).toBe('House church page: https://app/h/joy');
  });
  it('retitles a cancelled meeting with its reason and drops location and description', () => {
    expect(meetingEvent(m({ status: 'cancelled', note: 'Home games' }), frags, settings, 'https://app')).toEqual({
      title: 'No House Church: Home games',
      location: null,
      description: null,
    });
  });
});

describe('sync', () => {
  const now = new Date('2026-12-03T12:00:00Z');
  const build = (mode: 'test' | 'live' | 'develop', provider = [] as never[]) =>
    buildDesired({
      mode,
      settings,
      meetings: [m(), m({ id: 'old', endsAt: new Date('2026-11-01T00:00:00Z') })],
      fragments: frags,
      provider,
      now,
      appUrl: 'https://app',
    });

  it('skips past meetings and routes by mode', () => {
    expect(build('live').map((d) => d.key)).toEqual(['meeting:m1']);
    expect(build('live')[0]?.calendarId).toBe('live');
    expect(build('test')[0]?.calendarId).toBe('trial');
  });

  it('writes only when the content hash changes', async () => {
    const { api, calls } = fakeApi();
    const store = memStore();
    const deps = { mode: 'live' as const, tz: 'America/Chicago', api, store, trialCalendarId: 'trial', hold: async () => {} };
    expect((await applySync(build('live'), deps)).created).toBe(1);
    expect((await applySync(build('live'), deps)).unchanged).toBe(1);
    expect(calls).toHaveLength(1);
    const changed = build('live');
    (changed[0] as { description: string }).description = 'TOPIC: New';
    const r = await applySync(changed, deps);
    expect(r.updated).toBe(1);
    expect(calls[1]).toContain('patch');
  });

  it('holds every write in Develop and sends nothing', async () => {
    const { api, calls } = fakeApi();
    const held: string[] = [];
    const r = await applySync(build('develop'), { mode: 'develop', tz: 'x', api, store: memStore(), hold: async (s) => void held.push(s) });
    expect(r.held).toBe(1);
    expect(calls).toHaveLength(0);
    expect(held[0]).toContain('Create event House Church');
  });

  it('invites only the trial list in Test; sends updates only when attendee-visible fields change; deletes a cancelled provider event with cancellations', async () => {
    const { api, calls } = fakeApi();
    const store = memStore();
    const ev = (over = {}) => ({
      key: 'agenda:meeting:a1',
      title: 'Leaders',
      starts_at: new Date('2026-12-10T01:00:00Z'),
      ends_at: new Date('2026-12-10T02:00:00Z'),
      location: 'Cafe',
      attendeeEmails: ['a@x.com'],
      cancelled: false,
      description: 'one',
      ...over,
    });
    const deps = (mode: 'test' | 'live') => ({ mode, tz: 'x', api, store, hold: async () => {} });
    const test = buildDesired({ mode: 'test', settings, meetings: [], fragments: [], provider: [ev()], now, appUrl: '' });
    expect(test[0]?.attendees).toEqual(['trial@example.com']);
    expect(test[0]?.calendarId).toBe('trial');
    const live = (e: object) => buildDesired({ mode: 'live', settings, meetings: [], fragments: [], provider: [ev(e)], now, appUrl: '' });
    await applySync(live({}), deps('live'));
    expect(calls.at(-1)).toBe('insert church Leaders all');
    await applySync(live({ description: 'two' }), deps('live'));
    expect(calls.at(-1)).toBe('patch church g1 none');
    await applySync(live({ location: 'Home' }), deps('live'));
    expect(calls.at(-1)).toBe('patch church g1 all');
    await applySync(live({ cancelled: true }), deps('live'));
    expect(calls.at(-1)).toBe('remove church g1 all');
  });
});

describe('sync safety', () => {
  const now = new Date('2026-12-03T12:00:00Z');
  const one = (mode: 'test' | 'live') =>
    buildDesired({ mode, settings, meetings: [m()], fragments: frags, provider: [], now, appUrl: 'https://app' });
  const stored = (calendarId: string, key = 'meeting:m1'): StoredEvent => ({
    key,
    meetingId: 'm1',
    googleEventId: `g-${calendarId}`,
    calendarId,
    contentHash: 'old',
    visibleHash: 'old',
    startsAt: new Date('2026-12-12T00:30:00Z'),
  });
  const seeded = (...rows: StoredEvent[]) => {
    const store = memStore();
    for (const r of rows) store.rows.set(`${r.key}|${r.calendarId}`, r);
    return store;
  };

  it('Test never touches rows outside the trial calendar', async () => {
    const { api, calls } = fakeApi();
    const store = seeded(stored('live'));
    await applySync(one('test'), { mode: 'test', tz: 'x', api, store, trialCalendarId: 'trial', hold: async () => {} });
    expect(calls).toEqual(['insert trial House Church none']);
    expect(store.rows.has('meeting:m1|live')).toBe(true);
  });

  it('Live leaves trial rows alone and moves an event only when the live target changed', async () => {
    const { api, calls } = fakeApi();
    const trialOnly = seeded(stored('trial'));
    await applySync(one('live'), { mode: 'live', tz: 'x', api, store: trialOnly, trialCalendarId: 'trial', hold: async () => {} });
    expect(calls).toEqual(['insert live House Church none']);
    expect(trialOnly.rows.has('meeting:m1|trial')).toBe(true);
    const old = seeded(stored('oldlive'));
    calls.length = 0;
    await applySync(one('live'), { mode: 'live', tz: 'x', api, store: old, trialCalendarId: 'trial', hold: async () => {} });
    expect(calls[0]).toBe('remove oldlive g-oldlive none');
    expect(old.rows.has('meeting:m1|oldlive')).toBe(false);
  });

  it('deletes future rows whose meeting is gone and updates moved ones; leaves the rest', async () => {
    const { api, calls } = fakeApi();
    const store = seeded(stored('live', 'meeting:gone'), stored('live', 'meeting:moved'), stored('live', 'agenda:x'));
    const moved = { ...one('live')[0], key: 'meeting:moved', meetingId: 'moved' } as never;
    const r = await applySync([], {
      mode: 'live',
      tz: 'x',
      api,
      store,
      trialCalendarId: 'trial',
      now,
      hold: async () => {},
      resolveMissing: async (row) => (row.key === 'meeting:gone' ? 'remove' : row.key === 'meeting:moved' ? moved : null),
    });
    expect(r.deleted).toBe(1);
    expect(calls).toContain('remove live g-live all');
    expect(calls.some((c) => c.startsWith('patch live'))).toBe(true);
    expect(store.rows.has('meeting:gone|live')).toBe(false);
    expect(store.rows.has('agenda:x|live')).toBe(true);
  });
});
