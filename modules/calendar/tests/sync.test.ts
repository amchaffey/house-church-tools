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
    upsert: async (e) => void rows.set(e.key, e),
    remove: async (k) => void rows.delete(k),
  };
}

describe('event format', () => {
  it('orders lines by settings, prints nothing for empty fragments', () => {
    expect(describeFragments(frags, settings.fragments, 'https://app')).toBe(
      'TOPIC: Romans 8:1-17 - Jacob R\nWORSHIP: Anthony\nMEAL: Pasta - RSVP and sign up: https://app/meals/meeting/m1',
    );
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
    const deps = { mode: 'live' as const, tz: 'America/Chicago', api, store, hold: async () => {} };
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
