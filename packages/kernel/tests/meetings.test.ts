import { describe, expect, it } from 'vitest';
import { nextMeetingDate, planMeetings, zonedToUtc } from '../src/meetings.ts';

describe('meeting pattern', () => {
  it('converts wall time in a zone to UTC (DST aware)', () => {
    expect(zonedToUtc(2026, 12, 4, 18, 30, 'America/Chicago').toISOString()).toBe('2026-12-05T00:30:00.000Z');
    expect(zonedToUtc(2026, 7, 3, 18, 30, 'America/Chicago').toISOString()).toBe('2026-07-03T23:30:00.000Z');
  });
  it('plans Fridays 6:30 to 9:30 PM', () => {
    const plan = planMeetings(
      {
        timezone: 'America/Chicago',
        meetingWeekday: 5,
        startTime: '18:30',
        endTime: '21:30',
        everyNWeeks: 1,
        patternStart: null,
      },
      new Date('2026-12-03T12:00:00Z'),
      3,
    );
    expect(plan.map((p) => p.startsAt.toISOString())).toEqual([
      '2026-12-05T00:30:00.000Z',
      '2026-12-12T00:30:00.000Z',
      '2026-12-19T00:30:00.000Z',
    ]);
  });
  it('honours every N weeks', () => {
    const plan = planMeetings(
      {
        timezone: 'UTC',
        meetingWeekday: 5,
        startTime: '18:00',
        endTime: '20:00',
        everyNWeeks: 2,
        patternStart: '2026-12-04',
      },
      new Date('2026-12-03T00:00:00Z'),
      5,
    );
    expect(plan.map((p) => p.startsAt.toISOString().slice(0, 10))).toEqual(['2026-12-04', '2026-12-18', '2027-01-01']);
  });
  it('anchors every N weeks on the next meeting that has not ended, in the church time zone', () => {
    const p = { timezone: 'Europe/London', meetingWeekday: 5, startTime: '18:30', endTime: '21:30' };
    expect(nextMeetingDate(p, new Date('2026-12-04T20:00:00Z'))).toBe('2026-12-04'); // during Friday's meeting
    expect(nextMeetingDate(p, new Date('2026-12-04T22:00:00Z'))).toBe('2026-12-11'); // after it ended
    expect(nextMeetingDate({ ...p, timezone: 'Asia/Tokyo' }, new Date('2026-12-04T23:00:00Z'))).toBe('2026-12-11'); // Saturday in Tokyo
  });
});
