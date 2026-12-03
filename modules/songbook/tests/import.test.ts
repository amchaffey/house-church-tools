import { describe, expect, it } from 'vitest';
import { extractTrialJson, normalizeTrial } from '../shared/import.ts';

describe('trial import', () => {
  it('reads song-data from the downloaded page', () => {
    const html = `<html><script id="song-data" type="application/json">{"songs":[{"title":"A","body":"[G]x","scope":"global"}]}</script></html>`;
    const songs = normalizeTrial(extractTrialJson(html));
    expect(songs).toHaveLength(1);
    expect(songs[0]).toMatchObject({ title: 'A', scope: 'global', body: '[G]x' });
  });
  it('accepts maps, ccli fields and chords over lyrics', () => {
    const songs = normalizeTrial({ songs: { a: { title: 'B', ccli: 123, key: 'G', text: 'G     C\nHello there', church: 'riverside' } } });
    expect(songs[0]).toMatchObject({ ccliSongNo: '123', defaultKey: 'G', scope: 'church', group: 'riverside', body: '[G]Hello [C]there' });
  });
  it('accepts global and churches groups, drops items without a title', () => {
    const songs = normalizeTrial({ global: [{ title: 'G1' }, { nope: 1 }], churches: { r: [{ title: 'R1' }] } });
    expect(songs.map((s) => [s.title, s.scope, s.group])).toEqual([
      ['G1', 'global', null],
      ['R1', 'church', 'r'],
    ]);
  });
  it('rejects a page without song data', () => {
    expect(() => extractTrialJson('<html></html>')).toThrow();
  });
});
