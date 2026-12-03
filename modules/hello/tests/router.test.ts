import { call, fakeContext, provide } from '@hct/testing';
import { describe, expect, it } from 'vitest';
import hello from '../server/index.ts';
import { router } from '../server/router.ts';

describe('hello module', () => {
  it('denies users without hello.manage', async () => {
    const ctx = fakeContext({ permissions: ['hello.access'], moduleId: 'hello' });
    await expect(call(router.remove, { id: 'x' }, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('provides meeting.fragments from settings', async () => {
    const ctx = fakeContext({ moduleId: 'hello', settings: { greeting: 'Howdy' } });
    const out = await provide(hello, 'meeting.fragments', { meetingIds: ['m1'] }, ctx);
    expect(out).toEqual([{ meetingId: 'm1', key: 'hello', label: 'HELLO', text: 'Howdy', order: 99 }]);
  });
});
