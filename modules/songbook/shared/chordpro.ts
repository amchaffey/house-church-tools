/**
 * ChordPro parser, transposer and "chords over lyrics" converter. Pure functions, no DOM: the song page, the image
 * renderer and the server (import, plain text) all use this one implementation.
 */

/* ---------------- model ---------------- */

/** A chord (optional) followed by the lyric text up to the next chord. */
export interface Seg {
  chord?: string;
  text: string;
}
export type Line = { type: 'lyric'; segs: Seg[] } | { type: 'comment'; text: string };

export interface Section {
  /** "Verse 1", "Chorus", ... or null for an unlabelled paragraph. */
  label: string | null;
  kind: 'verse' | 'chorus' | 'bridge' | 'other';
  lines: Line[];
}

export interface SongMeta {
  title?: string;
  artist?: string;
  key?: string;
  capo?: number;
  tempo?: string;
  time?: string;
  ccli?: string;
  copyright?: string;
}

export interface ParsedSong {
  meta: SongMeta;
  sections: Section[];
}

/* ---------------- chords ---------------- */

const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const NOTE_INDEX: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Strict chord grammar: root, quality (maj, m, sus, add, numbers, alterations, "6/9"), optional slash bass note. */
const CHORD_RE = /^([A-G])([#b]?)((?:maj|min|dim|aug|sus|add|m|M|\d+|[#b+\-°ø()]|\/\d+)*)(?:\/([A-G])([#b]?))?$/;

function rootIndex(letter: string, acc: string): number {
  const base = NOTE_INDEX[letter] ?? 0;
  return (base + (acc === '#' ? 1 : acc === 'b' ? -1 : 0) + 12) % 12;
}

const mod12 = (n: number) => ((n % 12) + 12) % 12;

export interface ParsedChord {
  root: number;
  quality: string;
  bass: number | null;
}

export function parseChord(chord: string): ParsedChord | null {
  const m = CHORD_RE.exec(chord.trim());
  if (!m) return null;
  return { root: rootIndex(m[1]!, m[2]!), quality: m[3] ?? '', bass: m[4] ? rootIndex(m[4], m[5] ?? '') : null };
}

/** Flat keys (F, Bb, Eb, Ab, Db, Gb and their relative minors) spell with flats, everything else with sharps. */
export function prefersFlats(key: string): boolean {
  const m = /^([A-G])([#b]?)(m|min|minor)?/.exec(key.trim());
  if (!m) return false;
  if (m[2] === 'b') return true;
  if (m[2] === '#') return false;
  const minor = !!m[3];
  const flatMajors = ['F'];
  const flatMinors = ['D', 'G', 'C', 'F'];
  return minor ? flatMinors.includes(m[1]!) : flatMajors.includes(m[1]!);
}

/** Move a chord by `semitones`, spelled with flats or sharps. Anything that is not a chord ("N.C.") is returned as is. */
export function transposeChord(chord: string, semitones: number, flats: boolean): string {
  const p = parseChord(chord);
  if (!p) return chord;
  const names = flats ? FLATS : SHARPS;
  const root = names[mod12(p.root + semitones)]!;
  const bass = p.bass === null ? '' : `/${names[mod12(p.bass + semitones)]}`;
  return `${root}${p.quality}${bass}`;
}

export function isMinorKey(key: string): boolean {
  return /^[A-G][#b]?(m|min|minor)$/.test(key.trim());
}

/** Semitone (0-11) of a key name, or null if it is not a key. */
export function keySemitone(key: string): number | null {
  const m = /^([A-G])([#b]?)/.exec(key.trim());
  return m ? rootIndex(m[1]!, m[2]!) : null;
}

const MAJOR_KEY_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR_KEY_NAMES = ['Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'];

/** Conventional name of a key for a semitone, e.g. keyName(3, false) = "Eb". */
export function keyName(semitone: number, minor: boolean): string {
  return (minor ? MINOR_KEY_NAMES : MAJOR_KEY_NAMES)[mod12(semitone)]!;
}

/** The key one semitone step away, keeping major/minor. */
export function stepKey(key: string, steps: number): string {
  const s = keySemitone(key);
  if (s === null) return key;
  return keyName(s + steps, isMinorKey(key));
}

/** Semitones to move a song written in `from` so it sounds in `to` (0-11). */
export function semitonesBetween(from: string, to: string): number {
  const a = keySemitone(from);
  const b = keySemitone(to);
  if (a === null || b === null) return 0;
  return mod12(b - a);
}

export const ALL_KEYS_MAJOR = MAJOR_KEY_NAMES;
export const ALL_KEYS_MINOR = MINOR_KEY_NAMES;

/** Best guess of a song's key: the first chord of the body (usually the tonic). */
export function detectKey(body: string): string | null {
  for (const m of body.matchAll(/\[([^\]]*)\]/g)) {
    const c = m[1]!.trim();
    const p = parseChord(c);
    if (!p) continue;
    const root = /^[A-G][#b]?/.exec(c)![0];
    return /^m(?!aj)|^min/.test(p.quality) ? `${root}m` : root;
  }
  return null;
}

/* ---------------- parse ---------------- */

const SECTION_WORDS = /^(verse|chorus|pre-?chorus|bridge|intro|outro|tag|interlude|ending|instrumental|refrain|coda|turnaround|vamp)\b/i;

const DIRECTIVE_RE = /^\{\s*([^}:]+?)\s*(?::\s*([^}]*?))?\s*\}$/;

const kindOf = (label: string): Section['kind'] => {
  const l = label.toLowerCase();
  if (l.startsWith('chorus') || l.startsWith('refrain')) return 'chorus';
  if (l.startsWith('verse')) return 'verse';
  if (l.startsWith('bridge')) return 'bridge';
  return 'other';
};

/** Split a line with [chord] markers into segments. */
export function parseLyricLine(line: string): Seg[] {
  const segs: Seg[] = [];
  const push = (chord: string | undefined, text: string) => segs.push(chord ? { chord, text } : { text });
  let last = 0;
  let chord: string | undefined;
  for (const m of line.matchAll(/\[([^\]]*)\]/g)) {
    const text = line.slice(last, m.index);
    if (text !== '' || chord) push(chord, text);
    chord = m[1]!.trim() || undefined;
    last = (m.index ?? 0) + m[0].length;
  }
  const rest = line.slice(last);
  if (rest !== '' || chord || segs.length === 0) push(chord, rest);
  return segs;
}

export function parseChordPro(body: string): ParsedSong {
  const meta: SongMeta = {};
  const sections: Section[] = [];
  let cur = null as Section | null;
  /** Inside an explicit {start_of_x} ... {end_of_x} block. */
  let inBlock = false;

  const open = (label: string | null, kind?: Section['kind']) => {
    cur = { label, kind: kind ?? (label ? kindOf(label) : 'other'), lines: [] };
    sections.push(cur);
    return cur;
  };

  for (const raw of body.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    const trimmed = line.trim();
    if (trimmed.startsWith('#')) continue; // ChordPro comment

    const d = DIRECTIVE_RE.exec(trimmed);
    if (d) {
      const name = d[1]!.toLowerCase();
      const arg = (d[2] ?? '').trim();
      switch (name) {
        case 'title':
        case 't':
          meta.title = arg;
          continue;
        case 'subtitle':
        case 'st':
        case 'artist':
          if (!meta.artist || name === 'artist') meta.artist = arg;
          continue;
        case 'key':
          meta.key = arg;
          continue;
        case 'capo': {
          const n = Number.parseInt(arg, 10);
          if (Number.isFinite(n)) meta.capo = n;
          continue;
        }
        case 'tempo':
          meta.tempo = arg;
          continue;
        case 'time':
          meta.time = arg;
          continue;
        case 'ccli':
        case 'ccli_song':
          meta.ccli = arg;
          continue;
        case 'copyright':
          meta.copyright = arg;
          continue;
        case 'start_of_chorus':
        case 'soc':
          open(arg || 'Chorus', 'chorus');
          inBlock = true;
          continue;
        case 'start_of_verse':
        case 'sov':
          open(arg || 'Verse', 'verse');
          inBlock = true;
          continue;
        case 'start_of_bridge':
        case 'sob':
          open(arg || 'Bridge', 'bridge');
          inBlock = true;
          continue;
        case 'end_of_chorus':
        case 'eoc':
        case 'end_of_verse':
        case 'eov':
        case 'end_of_bridge':
        case 'eob':
          inBlock = false;
          cur = null;
          continue;
        case 'comment':
        case 'c':
        case 'comment_italic':
        case 'ci':
        case 'comment_box':
        case 'cb': {
          if (!cur) open(arg);
          else if (cur.lines.length === 0 && !cur.label) {
            cur.label = arg;
            cur.kind = kindOf(arg);
          } else if (!inBlock && SECTION_WORDS.test(arg) && cur.lines.length > 0) open(arg);
          else cur.lines.push({ type: 'comment', text: arg });
          continue;
        }
        default:
          continue; // unknown directive: ignore
      }
    }

    if (trimmed === '') {
      if (!inBlock)
        cur = null; // blank line ends an unlabelled paragraph
      else if (cur && cur.lines.length > 0) cur.lines.push({ type: 'lyric', segs: [{ text: '' }] });
      continue;
    }

    const bracket = /^\[\s*([^\]]+?)\s*\]$/.exec(trimmed);
    if (bracket && !parseChord(bracket[1]!) && SECTION_WORDS.test(bracket[1]!)) {
      open(bracket[1]!);
      continue;
    }

    if (!cur) open(null);
    cur!.lines.push({ type: 'lyric', segs: parseLyricLine(line) });
  }

  // A comment that opened a section but got no lines is kept as a label-only section (e.g. "Instrumental").
  return { meta, sections: sections.filter((s) => s.lines.length > 0 || s.label) };
}

/** Does the body contain any chord? */
export function hasChords(song: ParsedSong): boolean {
  return song.sections.some((s) => s.lines.some((l) => l.type === 'lyric' && l.segs.some((g) => g.chord)));
}

/** Lyrics of the first sung line, for search results and list previews. */
export function firstLine(body: string): string {
  const song = parseChordPro(body);
  for (const s of song.sections)
    for (const l of s.lines)
      if (l.type === 'lyric') {
        const t = l.segs
          .map((g) => g.text)
          .join('')
          .trim();
        if (t) return t;
      }
  return '';
}

/* ---------------- transpose ---------------- */

export interface ChordOptions {
  /** The key the body is written in. */
  fromKey: string;
  /** The key to show. Defaults to fromKey. */
  toKey?: string;
  /** Capo fret 0-7: chords shown are the shapes to play. */
  capo?: number;
}

/** Chords to show: moved to `toKey`, then down by the capo, spelled by the key of the shapes. */
export function renderChords(song: ParsedSong, opts: ChordOptions): ParsedSong {
  const to = opts.toKey ?? opts.fromKey;
  const capo = opts.capo ?? 0;
  const semis = semitonesBetween(opts.fromKey, to) - capo;
  const shapeSemi = mod12((keySemitone(to) ?? 0) - capo);
  const flats = prefersFlats(keyName(shapeSemi, isMinorKey(to)));
  if (semis === 0 && !capo) return song;
  return {
    meta: song.meta,
    sections: song.sections.map((s) => ({
      ...s,
      lines: s.lines.map((l) =>
        l.type === 'lyric'
          ? { type: 'lyric', segs: l.segs.map((g) => (g.chord ? { ...g, chord: transposeChord(g.chord, semis, flats) } : g)) }
          : l,
      ),
    })),
  };
}

/** "Capo 2, play G" for the key A. Null when there is no capo. */
export function capoLabel(toKey: string, capo: number): string | null {
  if (!capo) return null;
  const s = keySemitone(toKey);
  if (s === null) return `Capo ${capo}`;
  return `Capo ${capo}, play ${keyName(s - capo, isMinorKey(toKey))}`;
}

/* ---------------- plain text ---------------- */

/** Lyrics (or chords above lyrics in monospace) as text for "Copy text". */
export function toPlainText(song: ParsedSong, opts: { chords?: boolean } = {}): string {
  const out: string[] = [];
  for (const s of song.sections) {
    if (s.label) out.push(s.label);
    for (const l of s.lines) {
      if (l.type === 'comment') {
        out.push(`(${l.text})`);
        continue;
      }
      const text = l.segs.map((g) => g.text).join('');
      if (opts.chords && l.segs.some((g) => g.chord)) {
        let chordLine = '';
        let col = 0;
        for (const g of l.segs) {
          if (g.chord) {
            if (chordLine.length < col) chordLine += ' '.repeat(col - chordLine.length);
            else if (chordLine.length > 0) chordLine += ' ';
            chordLine += g.chord;
          }
          col += g.text.length;
        }
        out.push(chordLine.replace(/\s+$/, ''));
      }
      out.push(text);
    }
    out.push('');
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* ---------------- chords over lyrics -> ChordPro ---------------- */

const isChordToken = (t: string) => parseChord(t) !== null || t === 'N.C.' || t === 'NC';

/** Is the line only chords (and spacing/bars)? */
export function isChordLine(line: string): boolean {
  const toks = line.replace(/[|]/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (toks.length === 0) return false;
  return toks.every(isChordToken);
}

const HEADER_RE =
  /^\s*[[(]?\s*((?:verse|chorus|pre-?chorus|bridge|intro|outro|tag|interlude|ending|instrumental|refrain|coda|turnaround|vamp)\b[^\])]*?)\s*[\])]?\s*:?\s*$/i;

/** True when the text looks like chords above lyrics (and has no [chord] markers already). */
export function looksLikeChordsOverLyrics(text: string): boolean {
  for (const m of text.matchAll(/\[([^\]]*)\]/g)) if (parseChord(m[1]!.trim())) return false;
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let pairs = 0;
  for (let i = 0; i < lines.length - 1; i++) {
    const a = lines[i]!;
    const b = lines[i + 1]!;
    if (isChordLine(a) && b.trim() !== '' && !isChordLine(b)) pairs++;
  }
  return pairs >= 1;
}

/** Convert pasted "chords over lyrics" text to ChordPro. Section headers like "Chorus" become {c: Chorus}. */
export function chordsOverLyricsToChordPro(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const inline = /^\s*(intro|outro|interlude|instrumental|turnaround|tag|ending|vamp)\s*:\s*(.+)$/i.exec(line);
    if (inline && isChordLine(inline[2]!)) {
      out.push(`{c: ${inline[1]![0]!.toUpperCase()}${inline[1]!.slice(1).toLowerCase()}}`);
      out.push(
        inline[2]!
          .replace(/\|/g, ' ')
          .trim()
          .split(/\s+/)
          .map((c) => `[${c}]`)
          .join(' '),
      );
      continue;
    }
    const header = HEADER_RE.exec(line);
    if (header && !isChordLine(line)) {
      out.push(`{c: ${header[1]!.trim()}}`);
      continue;
    }
    if (isChordLine(line)) {
      const next = lines[i + 1];
      const hasLyric = next !== undefined && next.trim() !== '' && !isChordLine(next) && !HEADER_RE.test(next);
      const marks: { col: number; chord: string }[] = [];
      for (const m of line.matchAll(/[^\s|]+/g)) marks.push({ col: m.index ?? 0, chord: m[0] });
      if (hasLyric) {
        // chords may run past the end of the lyric: pad it so each chord keeps its column
        const lyric = next!.padEnd(Math.max(...marks.map((m) => m.col)));
        let res = '';
        let pos = 0;
        for (const { col, chord } of marks) {
          const at = col;
          if (at > pos) {
            res += lyric.slice(pos, at);
            pos = at;
          }
          res += `[${chord}]`;
        }
        res += lyric.slice(pos);
        out.push(res.replace(/\s+$/, ''));
        i++;
      } else {
        out.push(marks.map((m) => `[${m.chord}]`).join(' '));
      }
      continue;
    }
    out.push(line.replace(/\s+$/, ''));
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* ---------------- footer ---------------- */

export interface FooterInput {
  copyright?: string | null;
  ccliSongNo?: string | null;
  churchName: string;
  licenseNo?: string | null;
  usageLine: string;
}

/** The two CCLI footer lines shown under every song and on every image. */
export function footerLines(f: FooterInput): string[] {
  const song: string[] = [];
  const cr = f.copyright?.trim();
  if (cr) song.push(/^public domain$/i.test(cr) ? 'Public domain' : cr);
  const no = f.ccliSongNo?.trim();
  if (no && !/^public domain$/i.test(cr ?? '')) song.push(`CCLI Song #${no}`);
  const lic: string[] = [];
  if (f.licenseNo?.trim()) lic.push(`CCLI License #${f.licenseNo.trim()}`);
  const usage = f.usageLine.replace(/\{church name\}/gi, f.churchName).trim();
  if (usage) lic.push(usage);
  const lines: string[] = [];
  if (song.length) lines.push(song.join(' · '));
  if (lic.length) lines.push(lic.join(' · '));
  return lines;
}

/* ---------------- wrapping ---------------- */

export interface Piece {
  chord?: string;
  text: string;
}

/**
 * A lyric line as words, for wrapping: a word is one or more pieces (text with the chord that sits on it), so a chord in
 * the middle of a word never lets the line break there. Breaks only fall after whitespace.
 */
export function chordWords(segs: Seg[]): Piece[][] {
  const words: Piece[][] = [];
  let cur: Piece[] = [];
  for (const g of segs) {
    const parts = g.text.match(/\S+\s*|\s+/g) ?? [''];
    for (const [i, text] of parts.entries()) {
      cur.push(i === 0 && g.chord ? { chord: g.chord, text } : { text });
      if (/\s$/.test(text)) {
        words.push(cur);
        cur = [];
      }
    }
  }
  if (cur.length) words.push(cur);
  return words;
}
