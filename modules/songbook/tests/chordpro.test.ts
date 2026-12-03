import { describe, expect, it } from 'vitest';
import {
  capoLabel,
  chordWords,
  chordsOverLyricsToChordPro,
  detectKey,
  footerLines,
  looksLikeChordsOverLyrics,
  parseChordPro,
  prefersFlats,
  renderChords,
  semitonesBetween,
  stepKey,
  toPlainText,
  transposeChord,
} from '../shared/chordpro.ts';

const SONG = `{title: Amazing Grace}
{key: G}

{c: Verse 1}
[G]Amazing [C]grace how [G]sweet the [D]sound
That saved a [G]wretch like [D/F#]me

{start_of_chorus: Chorus}
[Em]Praise the [C]Lord
{end_of_chorus}
`;

const chords = (s: ReturnType<typeof parseChordPro>) =>
  s.sections.flatMap((x) => x.lines.flatMap((l) => (l.type === 'lyric' ? l.segs.flatMap((g) => (g.chord ? [g.chord] : [])) : [])));

describe('parseChordPro', () => {
  it('reads meta, sections and segments', () => {
    const p = parseChordPro(SONG);
    expect(p.meta).toMatchObject({ title: 'Amazing Grace', key: 'G' });
    expect(p.sections.map((s) => s.label)).toEqual(['Verse 1', 'Chorus']);
    expect(p.sections[1]!.kind).toBe('chorus');
    expect(p.sections[0]!.lines[0]).toEqual({
      type: 'lyric',
      segs: [
        { chord: 'G', text: 'Amazing ' },
        { chord: 'C', text: 'grace how ' },
        { chord: 'G', text: 'sweet the ' },
        { chord: 'D', text: 'sound' },
      ],
    });
  });
  it('splits unlabelled paragraphs on blank lines', () => {
    const p = parseChordPro('one\ntwo\n\nthree');
    expect(p.sections).toHaveLength(2);
    expect(p.sections[0]!.label).toBeNull();
  });
  it('keeps a chord with no text and a leading chord-less segment', () => {
    const p = parseChordPro('Oh [G] [C]');
    const l = p.sections[0]!.lines[0]!;
    expect(l.type === 'lyric' && l.segs).toEqual([{ text: 'Oh ' }, { chord: 'G', text: ' ' }, { chord: 'C', text: '' }]);
  });
});

describe('transpose', () => {
  it('moves slash chords including the bass note', () => {
    expect(transposeChord('D/F#', 2, false)).toBe('E/G#');
    expect(transposeChord('C/E', -2, true)).toBe('Bb/D');
  });
  it('keeps quality and leaves non-chords alone', () => {
    expect(transposeChord('Am7', 3, false)).toBe('Cm7');
    expect(transposeChord('Gsus4', 2, false)).toBe('Asus4');
    expect(transposeChord('N.C.', 5, false)).toBe('N.C.');
  });
  it('spells flats or sharps by the target key', () => {
    expect(prefersFlats('F')).toBe(true);
    expect(prefersFlats('Bb')).toBe(true);
    expect(prefersFlats('Dm')).toBe(true);
    expect(prefersFlats('G')).toBe(false);
    expect(prefersFlats('Em')).toBe(false);
    const p = parseChordPro('[C]a [G]b [Am]c [F]d');
    expect(chords(renderChords(p, { fromKey: 'C', toKey: 'F' }))).toEqual(['F', 'C', 'Dm', 'Bb']);
    expect(chords(renderChords(p, { fromKey: 'C', toKey: 'D' }))).toEqual(['D', 'A', 'Bm', 'G']);
    expect(chords(renderChords(p, { fromKey: 'C', toKey: 'E' }))).toEqual(['E', 'B', 'C#m', 'A']);
    expect(chords(renderChords(p, { fromKey: 'C', toKey: 'Eb' }))).toEqual(['Eb', 'Bb', 'Cm', 'Ab']);
  });
  it('steps and measures keys', () => {
    expect(stepKey('G', 1)).toBe('Ab');
    expect(stepKey('Em', -1)).toBe('Ebm');
    expect(semitonesBetween('G', 'A')).toBe(2);
    expect(semitonesBetween('A', 'G')).toBe(10);
  });
  it('capo shows shapes while the key stays', () => {
    const p = parseChordPro('[A]a [D]b [E]c [F#m]d');
    expect(chords(renderChords(p, { fromKey: 'A', toKey: 'A', capo: 2 }))).toEqual(['G', 'C', 'D', 'Em']);
    expect(capoLabel('A', 2)).toBe('Capo 2, play G');
    expect(capoLabel('A', 0)).toBeNull();
    // up two steps with capo 2: the shapes are the original chords
    expect(chords(renderChords(p, { fromKey: 'A', toKey: 'B', capo: 2 }))).toEqual(['A', 'D', 'E', 'F#m']);
    expect(capoLabel('B', 2)).toBe('Capo 2, play A');
  });
  it('capo with slash chords and flat shapes', () => {
    const p = parseChordPro('[G]a [D/F#]b');
    // key G, capo 3: shapes in key E: E, B/D#
    expect(chords(renderChords(p, { fromKey: 'G', toKey: 'G', capo: 3 }))).toEqual(['E', 'B/D#']);
    // key G capo 5: shapes in D (sharps)
    expect(chords(renderChords(p, { fromKey: 'G', toKey: 'G', capo: 5 }))).toEqual(['D', 'A/C#']);
    // key Ab capo 1: shapes in G
    expect(chords(renderChords(parseChordPro('[Ab]a [Db]b'), { fromKey: 'Ab', capo: 1 }))).toEqual(['G', 'C']);
  });
  it('detects the key from the first chord', () => {
    expect(detectKey('[Am]a [C]b')).toBe('Am');
    expect(detectKey('[Bbmaj7]a')).toBe('Bb');
    expect(detectKey('no chords')).toBeNull();
  });
});

describe('chords over lyrics', () => {
  const pasted = `Verse 1
G       C         G
Amazing grace how sweet
D            G
That saved a wretch

Chorus:
Em     C
Praise the Lord
`;
  it('detects it', () => {
    expect(looksLikeChordsOverLyrics(pasted)).toBe(true);
    expect(looksLikeChordsOverLyrics(SONG)).toBe(false);
    expect(looksLikeChordsOverLyrics('Just some words\nmore words')).toBe(false);
  });
  it('converts to ChordPro at the chord columns', () => {
    const out = chordsOverLyricsToChordPro(pasted);
    expect(out).toContain('{c: Verse 1}');
    expect(out).toContain('[G]Amazing [C]grace how [G]sweet');
    expect(out).toContain('[D]That saved a [G]wretch');
    expect(out).toContain('{c: Chorus}');
    const p = parseChordPro(out);
    expect(chords(p)).toEqual(['G', 'C', 'G', 'D', 'G', 'Em', 'C']);
  });
  it('keeps a chord-only line (instrumental)', () => {
    expect(chordsOverLyricsToChordPro('Intro\nG C D\n\nG\nWords')).toBe('{c: Intro}\n[G] [C] [D]\n\n[G]Words');
  });
});

describe('text and footer', () => {
  it('prints lyrics and chords over lyrics', () => {
    const p = parseChordPro('{c: Verse}\n[G]Amazing [C]grace');
    expect(toPlainText(p)).toBe('Verse\nAmazing grace');
    expect(toPlainText(p, { chords: true })).toBe('Verse\nG       C\nAmazing grace');
  });
  it('builds the CCLI footer with the church name', () => {
    const f = footerLines({
      copyright: '© 2011 Thankyou Music',
      ccliSongNo: '6016351',
      churchName: 'Riverside Church',
      licenseNo: '20056372',
      usageLine: 'For use within {church name} only.',
    });
    expect(f).toEqual(['© 2011 Thankyou Music · CCLI Song #6016351', 'CCLI License #20056372 · For use within Riverside Church only.']);
    expect(footerLines({ copyright: 'Public domain', ccliSongNo: '123', churchName: 'X', usageLine: '' })).toEqual(['Public domain']);
  });
});

describe('strict chords and conversion edge cases', () => {
  it('parses C6/9 and chords over a non-note bass', () => {
    expect(transposeChord('C6/9', 2, false)).toBe('D6/9');
    expect(transposeChord('Dm7/9', 2, false)).toBe('Em7/9');
    expect(transposeChord('Cmaj7/B', 2, false)).toBe('Dmaj7/C#');
  });
  it('does not treat words as chords', () => {
    expect(transposeChord('Chorus', 2, false)).toBe('Chorus');
    expect(transposeChord('Dad', 2, false)).toBe('Dad');
    expect(detectKey('[Chorus]x [Em]y')).toBe('Em');
  });
  it('turns [Chorus] style headers into sections', () => {
    expect(parseChordPro('[Chorus]\n[G]Hi').sections[0]!.label).toBe('Chorus');
    const pasted = '[Chorus]\nG   C\nAmazing grace';
    expect(looksLikeChordsOverLyrics(pasted)).toBe(true);
    expect(chordsOverLyricsToChordPro(pasted)).toBe('{c: Chorus}\n[G]Amaz[C]ing grace');
  });
  it('splits "Intro: G D Em C" into a heading and a chord line', () => {
    expect(chordsOverLyricsToChordPro('Intro: G D Em C\n\nG\nWords')).toBe('{c: Intro}\n[G] [D] [Em] [C]\n\n[G]Words');
  });
  it('keeps chords that run past the end of the lyric in their column', () => {
    expect(chordsOverLyricsToChordPro('G       C\nHi')).toBe('[G]Hi      [C]');
  });
  it('breaks lines only between words', () => {
    const p = parseChordPro('Ama[G]zing [C]grace');
    const l = p.sections[0]!.lines[0]!;
    if (l.type !== 'lyric') throw new Error('lyric');
    const words = chordWords(l.segs);
    expect(words.map((w) => w.map((x) => x.text).join(''))).toEqual(['Amazing ', 'grace']);
  });
});
