import { call, fakeContext } from '@hct/testing';
import { describe, expect, it } from 'vitest';
import { parseCsv } from '../scripts/import-sheet.ts';
import { sendTime } from '../server/lib.ts';
import { router } from '../server/router.ts';

describe('meals', () => {
  it('RSVP email goes out on the Monday before a Friday meeting at 9 AM local', () => {
    const friday = new Date('2026-12-05T00:30:00Z'); // Fri Dec 4, 6:30 PM Chicago
    const at = sendTime(friday, 1, 9, 'America/Chicago');
    expect(at.toISOString()).toBe('2026-11-30T15:00:00.000Z');
    expect(sendTime(friday, 4, 9, 'America/Chicago').toISOString()).toBe('2026-12-03T15:00:00.000Z');
  });
  it('parses quoted CSV', () => {
    expect(parseCsv('a,b\n"x, y",z\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'z'],
    ]);
  });
  it('only the meal coordinator manages themes', async () => {
    const ctx = fakeContext({ permissions: ['meals.access'], moduleId: 'meals' });
    await expect(call(router.theme.list, undefined, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call(router.settings.save, {} as never, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
