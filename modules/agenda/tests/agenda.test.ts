import { call, fakeContext } from '@hct/testing';
import { describe, expect, it } from 'vitest';
import agenda from '../server/index.ts';
import { router } from '../server/router.ts';
import { trigramSimilarity } from '../server/topics.ts';
import { readActions } from '../scripts/import-ministry-map-actions.ts';

describe('agenda', () => {
  it('registers the seven emails and the calendar provider', () => {
    expect(agenda.emails.map((e) => e.key).sort()).toEqual([
      'agenda.cant_make',
      'agenda.finalize',
      'agenda.inbox_open',
      'agenda.outbox',
      'agenda.pick_three',
      'agenda.ready',
      'agenda.recap',
    ]);
    expect(agenda.provides['calendar.events']).toBeTypeOf('function');
  });
  it('denies scheduling to leaders without agenda.manage', async () => {
    const ctx = fakeContext({ permissions: ['agenda.access', 'agenda.lead'], moduleId: 'agenda' });
    await expect(call(router.meeting.cancel, { id: 'x' }, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call(router.meeting.publish, { id: 'x' }, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('denies the meeting screen to people without agenda.lead', async () => {
    const ctx = fakeContext({ permissions: ['agenda.access'], moduleId: 'agenda' });
    await expect(call(router.run.finish, { meetingId: 'x' }, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call(router.item.create, { kind: 'action', title: 'x' }, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('finds similar titles', () => {
    expect(trigramSimilarity('Navigators Wheel workshop', 'Navigator wheel workshops')).toBeGreaterThan(0.5);
    expect(trigramSimilarity('Navigators Wheel workshop', 'Kids plan')).toBeLessThan(0.2);
  });
  it('parses the Ministry Map CSV', () => {
    const rows = readActions('Person name,Text,Created date\n"Nick Mulder","Call the Mulders, soon",2026-10-01\n');
    expect(rows).toEqual([{ name: 'Nick Mulder', text: 'Call the Mulders, soon', created: new Date('2026-10-01') }]);
  });
});
