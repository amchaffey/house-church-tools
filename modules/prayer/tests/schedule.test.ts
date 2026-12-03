import { describe, expect, it } from 'vitest';
import { askedAgo, nextSendAt, previewBatches, rotate, subjectLine, todayIn, zonedToUtc } from '../server/schedule.ts';

const CHI = 'America/Chicago';
const d = (s: string) => new Date(s);

describe('nextSendAt', () => {
  it('picks later today when the time has not passed (CST = UTC-6)', () => {
    // Fri Dec 4 2026, 6:00 AM Chicago = 12:00Z; send at 07:30
    expect(nextSendAt({ weekdays: 0b1111111, sendTime: '07:30', timeZone: CHI }, d('2026-12-04T12:00:00Z'))?.toISOString()).toBe(
      '2026-12-04T13:30:00.000Z',
    );
  });
  it('moves to tomorrow when the time has passed, and is strictly after', () => {
    const s = { weekdays: 0b1111111, sendTime: '07:30', timeZone: CHI };
    expect(nextSendAt(s, d('2026-12-04T13:30:00Z'))?.toISOString()).toBe('2026-12-05T13:30:00.000Z');
  });
  it('skips unselected weekdays (Mon+Wed only, from Friday)', () => {
    const s = { weekdays: (1 << 1) | (1 << 3), sendTime: '07:30', timeZone: CHI };
    expect(nextSendAt(s, d('2026-12-04T18:00:00Z'))?.toISOString()).toBe('2026-12-07T13:30:00.000Z');
  });
  it('uses the community zone across a UTC date change', () => {
    // 11:30 PM Chicago on Fri Dec 4 = 05:30Z Dec 5; Saturday-only 20:00 -> Dec 5 20:00 CST = Dec 6 02:00Z
    const s = { weekdays: 1 << 6, sendTime: '20:00', timeZone: CHI };
    expect(nextSendAt(s, d('2026-12-05T05:30:00Z'))?.toISOString()).toBe('2026-12-06T02:00:00.000Z');
  });
  it('handles daylight saving (CDT = UTC-5)', () => {
    const s = { weekdays: 0b1111111, sendTime: '07:30', timeZone: CHI };
    expect(nextSendAt(s, d('2027-07-01T00:00:00Z'))?.toISOString()).toBe('2027-07-01T12:30:00.000Z');
  });
  it('returns null with no weekdays', () => {
    expect(nextSendAt({ weekdays: 0, sendTime: '07:30', timeZone: CHI }, d('2026-12-04T12:00:00Z'))).toBeNull();
  });
  it('zonedToUtc and todayIn agree', () => {
    expect(zonedToUtc(2026, 12, 4, 0, 0, CHI).toISOString()).toBe('2026-12-04T06:00:00.000Z');
    expect(todayIn(CHI, d('2026-12-05T05:30:00Z'))).toBe('2026-12-04');
  });
});

describe('rotation', () => {
  const e = (personId: string, last: string | null, newest: string | null) => ({
    personId,
    lastEmailedAt: last ? d(last) : null,
    newestOpenAskedOn: newest,
  });
  it('orders least recently emailed first, never-emailed before everyone', () => {
    const out = rotate([e('a', '2026-12-02T00:00:00Z', null), e('b', null, null), e('c', '2026-12-01T00:00:00Z', null)], 2);
    expect(out.map((x) => x.personId)).toEqual(['b', 'c']);
  });
  it('breaks ties by newest open request, then id', () => {
    const out = rotate([e('a', null, '2026-11-01'), e('b', null, '2026-12-01'), e('c', null, null), e('d', null, '2026-12-01')], null);
    expect(out.map((x) => x.personId)).toEqual(['b', 'd', 'a', 'c']);
  });
  it('someone added today goes into the next email', () => {
    const out = rotate(
      [e('old1', '2026-12-03T00:00:00Z', '2026-12-01'), e('old2', '2026-12-03T00:00:00Z', '2026-12-02'), e('new', null, null)],
      1,
    );
    expect(out[0]?.personId).toBe('new');
  });
  it('null perEmail means everyone', () => {
    expect(rotate([e('a', null, null), e('b', null, null), e('c', null, null)], null)).toHaveLength(3);
  });
  it('covers the whole list in ceil(size / N) sends', () => {
    const entries = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => e(id, null, null));
    const times = [1, 2, 3].map((i) => d(`2026-12-0${i}T12:00:00Z`));
    const batches = previewBatches(entries, 3, times);
    expect(batches.map((b) => b.people.length)).toEqual([3, 3, 3]);
    expect(new Set(batches.slice(0, 3).flatMap((b) => b.people)).size).toBe(7);
  });
});

describe('copy helpers', () => {
  it('askedAgo', () => {
    expect(askedAgo('2026-12-04', '2026-12-04')).toBe('today');
    expect(askedAgo('2026-12-03', '2026-12-04')).toBe('yesterday');
    expect(askedAgo('2026-11-13', '2026-12-04')).toBe('3 weeks ago');
    expect(askedAgo('2026-09-04', '2026-12-04')).toBe('3 months ago');
  });
  it('subjectLine groups a household', () => {
    expect(
      subjectLine([
        { firstName: 'Sarah', lastName: 'Cole', householdId: null },
        { firstName: 'Mark', lastName: 'Ng', householdId: null },
        { firstName: 'Ann', lastName: 'Lee', householdId: 'h1' },
        { firstName: 'Tom', lastName: 'Lee', householdId: 'h1' },
      ]),
    ).toBe('Pray for Sarah, Mark and the Lees');
    expect(subjectLine([{ firstName: 'Sarah', lastName: 'Cole', householdId: 'h' }])).toBe('Pray for Sarah');
  });
});
