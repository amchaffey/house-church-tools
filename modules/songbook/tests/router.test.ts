import { call, fakeContext } from '@hct/testing';
import { describe, expect, it } from 'vitest';
import { router } from '../server/router.ts';

const body = { title: 'T', body: '[G]x', shared: false };

describe('songbook permissions', () => {
  const viewer = () => fakeContext({ permissions: ['songbook.access'], moduleId: 'songbook' });
  it('only holders of songbook.add can add songs', async () => {
    await expect(call(router.songs.create, body, { context: viewer() })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('only holders of songbook.sets can create sets', async () => {
    await expect(call(router.sets.create, { title: 'S' }, { context: viewer() })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('import needs church.admin, which * does not grant', async () => {
    const ctx = fakeContext({ permissions: ['*'], moduleId: 'songbook' });
    await expect(call(router.import.run, { songs: [] }, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('reading needs songbook.access', async () => {
    const ctx = fakeContext({ permissions: [], moduleId: 'songbook' });
    await expect(call(router.songs.list, undefined, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
