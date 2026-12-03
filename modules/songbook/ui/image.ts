import { type ParsedSong, type Piece, type Section, chordWords } from '../shared/index.ts';

/** Share as image: songs drawn on a canvas, 1080px wide, white, violet chords, split at section boundaries over 1920px. */

export const IMAGE_WIDTH = 1080;
export const IMAGE_MAX_HEIGHT = 1920;
const PAD = 64;
const COLORS = { text: '#18181B', muted: '#5F5F69', chord: '#6B3FA6', rule: '#E7E7EA', tint: '#D9CCEB' };
const FONT = 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

export interface ImageSong {
  title: string;
  artist?: string | null;
  /** "Key of A" and capo text, drawn under the title. */
  keyLine?: string | null;
  /** Already transposed. */
  song: ParsedSong;
  mode: 'lyrics' | 'chords';
  footer: string[];
}

type Ctx = CanvasRenderingContext2D;

interface Row {
  kind: 'row';
  pieces: Piece[];
  height: number;
  chords: boolean;
}
interface Gap {
  kind: 'label' | 'comment' | 'gap';
  text: string;
  height: number;
}
type Block = Row | Gap;

interface SectionBlocks {
  blocks: Block[];
  height: number;
}

const sizes = { title: 56, artist: 32, keyLine: 30, label: 26, lyric: 42, chord: 34, comment: 30, footer: 24 };
const lineGap = 1.38;

function setFont(ctx: Ctx, px: number, weight: number) {
  ctx.font = `${weight} ${px}px ${FONT}`;
}

/** Make sure Inter (loaded by the app's CSS) is ready before measuring; fall back to the system font. */
export async function loadFonts() {
  try {
    await Promise.all([
      document.fonts.load(`400 40px Inter`),
      document.fonts.load(`600 40px Inter`),
      document.fonts.load(`700 40px Inter`),
    ]);
  } catch {
    /* system font */
  }
}

function pieceWidth(ctx: Ctx, p: Piece): number {
  setFont(ctx, sizes.lyric, 400);
  const t = ctx.measureText(p.text).width;
  if (!p.chord) return t;
  setFont(ctx, sizes.chord, 700);
  return Math.max(t, ctx.measureText(p.chord).width + 14);
}

function layoutSection(ctx: Ctx, s: Section, mode: 'lyrics' | 'chords', maxW: number): SectionBlocks {
  const blocks: Block[] = [];
  const chords = mode === 'chords';
  if (s.label) blocks.push({ kind: 'label', text: s.label.toUpperCase(), height: sizes.label * 1.9 });
  for (const l of s.lines) {
    if (l.type === 'comment') {
      blocks.push({ kind: 'comment', text: l.text, height: sizes.comment * lineGap });
      continue;
    }
    const words = chords ? chordWords(l.segs) : chordWords(l.segs.map((g) => ({ text: g.text })));
    const hasChord = chords && words.some((w) => w.some((p) => p.chord));
    let rowPieces: Piece[] = [];
    let w = 0;
    const flush = () => {
      if (rowPieces.length === 0) return;
      const withChord = hasChord && rowPieces.some((p) => p.chord);
      blocks.push({
        kind: 'row',
        pieces: rowPieces,
        chords: withChord,
        height: sizes.lyric * lineGap + (withChord ? sizes.chord * 1.2 : 0),
      });
      rowPieces = [];
      w = 0;
    };
    // lines break only between words, never inside one (a chord may sit mid-word)
    for (const word of words) {
      const ww = word.reduce((a, p) => a + pieceWidth(ctx, p), 0);
      if (w + ww > maxW && rowPieces.length > 0) flush();
      rowPieces.push(...word);
      w += ww;
    }
    if (rowPieces.length === 0) rowPieces.push({ text: '' });
    flush();
  }
  blocks.push({ kind: 'gap', text: '', height: sizes.lyric * 0.8 });
  const height = blocks.reduce((a, b) => a + b.height, 0);
  return { blocks, height };
}

function wrapText(ctx: Ctx, text: string, maxW: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width > maxW && cur) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

interface Page {
  blocks: Block[];
}

function paginate(sections: SectionBlocks[], available: (first: boolean) => number): Page[] {
  const pages: Page[] = [{ blocks: [] }];
  let used = 0;
  const cur = () => pages[pages.length - 1]!;
  const room = () => available(pages.length === 1);
  const next = () => {
    pages.push({ blocks: [] });
    used = 0;
  };
  for (const s of sections) {
    if (used + s.height <= room()) {
      cur().blocks.push(...s.blocks);
      used += s.height;
      continue;
    }
    if (cur().blocks.length > 0) next();
    if (s.height <= room()) {
      cur().blocks.push(...s.blocks);
      used = s.height;
      continue;
    }
    // taller than a whole image: split by lines
    for (const b of s.blocks) {
      if (used + b.height > room() && cur().blocks.length > 0) {
        // keep a section label with the row that follows it
        const last = cur().blocks[cur().blocks.length - 1];
        const moved = last?.kind === 'label' ? cur().blocks.pop() : undefined;
        next();
        if (moved) {
          cur().blocks.push(moved);
          used += moved.height;
        }
      }
      cur().blocks.push(b);
      used += b.height;
    }
  }
  return pages.filter((p) => p.blocks.length > 0);
}

function canvasToBlob(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not draw the image'))), 'image/png'));
}

/** One song to one or more PNGs (more than one when it is taller than 1920px). */
export async function renderSongImages(s: ImageSong): Promise<Blob[]> {
  await loadFonts();
  const measure = document.createElement('canvas').getContext('2d')!;
  const maxW = IMAGE_WIDTH - PAD * 2;
  const sections = s.song.sections.map((sec) => layoutSection(measure, sec, s.mode, maxW));

  setFont(measure, sizes.footer, 400);
  const footerLines = s.footer.flatMap((l) => wrapText(measure, l, maxW));
  const footerH = footerLines.length ? footerLines.length * sizes.footer * 1.45 + 56 : 24;

  setFont(measure, sizes.title, 700);
  const titleLines = wrapText(measure, s.title, maxW);
  const headFirst =
    PAD + titleLines.length * sizes.title * 1.2 + (s.artist ? sizes.artist * 1.5 : 0) + (s.keyLine ? sizes.keyLine * 1.6 : 0) + 28;
  const headNext = PAD + sizes.title * 0.8 * 1.3 + 24;
  const pages = paginate(sections, (first) => IMAGE_MAX_HEIGHT - (first ? headFirst : headNext) - footerH - PAD / 2);
  if (pages.length === 0) pages.push({ blocks: [] });

  const out: Blob[] = [];
  for (let n = 0; n < pages.length; n++) {
    const page = pages[n]!;
    const head = n === 0 ? headFirst : headNext;
    const body = page.blocks.reduce((a, b) => a + b.height, 0);
    const height = Math.min(IMAGE_MAX_HEIGHT, Math.max(520, Math.ceil(head + body + footerH + PAD / 2)));
    const canvas = document.createElement('canvas');
    canvas.width = IMAGE_WIDTH;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, IMAGE_WIDTH, height);
    ctx.textBaseline = 'alphabetic';
    let y = PAD;
    const counter = pages.length > 1 ? ` ${n + 1}/${pages.length}` : '';
    if (n === 0) {
      setFont(ctx, sizes.title, 700);
      ctx.fillStyle = COLORS.text;
      titleLines.forEach((t, i) => {
        y += sizes.title * 1.2;
        ctx.fillText(i === titleLines.length - 1 ? t + counter : t, PAD, y);
      });
      if (s.artist) {
        y += sizes.artist * 1.5;
        setFont(ctx, sizes.artist, 400);
        ctx.fillStyle = COLORS.muted;
        ctx.fillText(s.artist, PAD, y);
      }
      if (s.keyLine) {
        y += sizes.keyLine * 1.6;
        setFont(ctx, sizes.keyLine, 600);
        ctx.fillStyle = COLORS.chord;
        ctx.fillText(s.keyLine, PAD, y);
      }
      y += 28;
    } else {
      setFont(ctx, sizes.title * 0.8, 700);
      ctx.fillStyle = COLORS.muted;
      y += sizes.title * 0.8 * 1.3;
      ctx.fillText(`${s.title}${counter}`.slice(0, 60), PAD, y);
      y += 24;
    }
    for (const b of page.blocks) {
      if (b.kind === 'label') {
        y += b.height;
        setFont(ctx, sizes.label, 700);
        ctx.fillStyle = COLORS.muted;
        ctx.fillText(b.text, PAD, y - sizes.label * 0.5);
      } else if (b.kind === 'gap') {
        y += b.height;
      } else if (b.kind === 'comment') {
        y += b.height;
        setFont(ctx, sizes.comment, 400);
        ctx.fillStyle = COLORS.muted;
        ctx.fillText(b.text, PAD, y - sizes.comment * 0.3);
      } else {
        const row = b as Row;
        const chordH = row.chords ? sizes.chord * 1.2 : 0;
        const base = y + chordH + sizes.lyric * 1.05;
        let x = PAD;
        for (const p of row.pieces) {
          if (p.chord) {
            setFont(ctx, sizes.chord, 700);
            ctx.fillStyle = COLORS.chord;
            ctx.fillText(p.chord, x, y + sizes.chord * 1.05);
          }
          setFont(ctx, sizes.lyric, 400);
          ctx.fillStyle = COLORS.text;
          ctx.fillText(p.text, x, base);
          x += pieceWidth(ctx, p);
        }
        y += b.height;
      }
    }
    // footer on every image
    if (footerLines.length) {
      const top = height - footerH + 8;
      ctx.fillStyle = COLORS.rule;
      ctx.fillRect(PAD, top, maxW, 2);
      setFont(ctx, sizes.footer, 400);
      ctx.fillStyle = COLORS.muted;
      for (const [i, l] of footerLines.entries()) ctx.fillText(l, PAD, top + 18 + (i + 1) * sizes.footer * 1.45 - 6);
    }
    out.push(await canvasToBlob(canvas));
  }
  return out;
}

export const fileSafe = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .toLowerCase() || 'song';
