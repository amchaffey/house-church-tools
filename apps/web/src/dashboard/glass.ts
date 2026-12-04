/**
 * Procedural mid-century "dalle" stained glass (design system v0.6, GlassBackdrop): saddle-bar panels, each split
 * into small near-rectangular pieces, mostly blues with a warm column and a few reds. Seeded, so a house church
 * always sees the same pattern. `drawLight` redraws only the pieces near the light, whole and in their own color.
 */
export type Pt = [number, number];
export interface Piece {
  P: Pt[];
  col: string;
  cx: number;
  cy: number;
  rad: number;
}
export interface Glass {
  pieces: Piece[];
  ox: number;
  oy: number;
  pw: number;
  ph: number;
}

const bbox = (P: Pt[]) => {
  let x0 = 1e9;
  let y0 = 1e9;
  let x1 = -1e9;
  let y1 = -1e9;
  for (const [x, y] of P) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return [x0, y0, x1, y1] as const;
};

/** Clip polygon by the half-plane a*x + b*y <= c. */
const clip = (P: Pt[], a: number, b: number, c: number): Pt[] => {
  const out: Pt[] = [];
  for (let i = 0; i < P.length; i++) {
    const p = P[i]!;
    const q = P[(i + 1) % P.length]!;
    const dp = a * p[0] + b * p[1] - c;
    const dq = a * q[0] + b * q[1] - c;
    if (dp <= 0) out.push(p);
    if (dp < 0 !== dq < 0 && dp !== dq) {
      const t = dp / (dp - dq);
      out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
    }
  }
  return out;
};

function shade(hex: string, k: number) {
  const n = Number.parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.round(Math.max(0, Math.min(255, v * (1 + k))));
  return `rgb(${f(n >> 16)} ${f((n >> 8) & 255)} ${f(n & 255)})`;
}

export function mixHex(hex: string, to: string, k: number): [number, number, number] {
  const a = Number.parseInt(hex.slice(1), 16);
  const b = Number.parseInt(to.slice(1), 16);
  const m = (sh: number) => Math.round(((a >> sh) & 255) * (1 - k) + ((b >> sh) & 255) * k);
  return [m(16), m(8), m(0)];
}

type Weighted = [string, number][];
const COOL: Weighted = [
  ['#1F5FBF', 5],
  ['#2F7BE0', 5],
  ['#4A97EE', 4],
  ['#7DB9F5', 3],
  ['#2F5E9E', 3],
  ['#3B3FA0', 2],
  ['#6B3FA6', 1],
  ['#137A7A', 1],
  ['#A9D3FA', 2],
];
const WARM: Weighted = [
  ['#FFF4D6', 4],
  ['#FBE7A6', 3],
  ['#F5F1E8', 3],
  ['#E9C45A', 1],
];
const HOT: Weighted = [
  ['#C7261C', 3],
  ['#E2491F', 2],
  ['#B57A0E', 1],
  ['#B8396E', 1],
];

/** Stable hash of small integers, and a tiny seeded generator: each panel draws from its own stream, so a pattern never depends on the screen height. */
const hash = (...n: number[]) => {
  let h = 2166136261;
  for (const x of n) {
    h ^= x | 0;
    h = Math.imul(h, 16777619);
    h ^= h >>> 13;
    h = Math.imul(h, 0x85ebca6b);
  }
  return h >>> 0;
};
const stream = (seed: number) => {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** Paints the glass at `W` x `H` (H may be taller than the window, so height-only resizes need no repaint). */
export function drawGlass(cv: HTMLCanvasElement, seed: number, W = window.innerWidth, H = window.innerHeight): Glass | null {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  cv.width = W * dpr;
  cv.height = H * dpr;
  cv.style.width = `${W}px`;
  cv.style.height = `${H}px`;
  const g = cv.getContext('2d');
  if (!g) return null;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const base = stream(hash(seed, 1));
  const pick = (a: Weighted, rnd: () => number) => {
    let r = rnd() * a.reduce((t, x) => t + x[1], 0);
    for (const x of a) {
      r -= x[1];
      if (r < 0) return x[0];
    }
    return a[0]![0];
  };
  // a soft column of warm light, like the center window
  const cx = W * (0.35 + base() * 0.3);
  const cw = Math.max(160, W * 0.16);
  const REF = 900; // vertical position is measured against a fixed height, never the window's
  const colorAt = (x: number, y: number, rnd: () => number) => {
    const d = Math.abs(x - cx) / cw;
    const yy = Math.min(1, Math.max(0, y / REF));
    const warmP = Math.max(0, 0.75 - d * 0.6) * (0.6 + 0.4 * (1 - yy));
    const r = rnd();
    if (r < warmP) return pick(WARM, rnd);
    if (r < warmP + 0.05 + 0.05 * yy) return pick(HOT, rnd);
    return pick(COOL, rnd);
  };

  type Raw = { P: Pt[]; col: string; hx: number; hy: number; dark: number };
  const pieces: Raw[] = [];
  const split = (P: Pt[], depth: number, rnd: () => number, out: Pt[][]) => {
    const [x0, y0, x1, y1] = bbox(P);
    const w = x1 - x0;
    const h = y1 - y0;
    const min = 12 + rnd() * 26;
    if ((w < min * 1.6 && h < min * 1.6) || depth > 9) {
      out.push(P);
      return;
    }
    const vert = w > h ? rnd() < 0.8 : rnd() < 0.2;
    const t = 0.3 + rnd() * 0.4;
    const tilt = rnd() < 0.12 ? (rnd() - 0.5) * 0.36 : (rnd() - 0.5) * 0.04;
    if ((vert ? w : h) * 0.3 < 9) {
      out.push(P);
      return;
    }
    let a: number;
    let b: number;
    let c: number;
    if (vert) {
      const xm = x0 + w * t;
      const ym = (y0 + y1) / 2;
      a = 1;
      b = tilt;
      c = xm + tilt * ym;
    } else {
      const ym = y0 + h * t;
      const xm = (x0 + x1) / 2;
      a = tilt;
      b = 1;
      c = ym + tilt * xm;
    }
    const A = clip(P, a, b, c);
    const B = clip(P, -a, -b, -c);
    const thin = (Q: Pt[]) => {
      const [a0, b0, a1, b1] = bbox(Q);
      return Math.min(a1 - a0, b1 - b0) < 7;
    };
    if (A.length < 3 || B.length < 3 || thin(A) || thin(B)) {
      out.push(P);
      return;
    }
    split(A, depth + 1, rnd, out);
    split(B, depth + 1, rnd, out);
  };
  const pw = W < 700 ? 120 : 170;
  const ph = W < 700 ? 130 : 160;
  const ox = -base() * pw;
  const oy = -base() * ph;
  let pj = 0;
  for (let y = oy; y < H; y += ph, pj++) {
    let pi = 0;
    for (let x = ox; x < W; x += pw, pi++) {
      // every panel is split and coloured by streams of its own (hash of seed, column, row)
      const shape = stream(hash(seed, 2, pi, pj));
      const paint = stream(hash(seed, 3, pi, pj));
      const cells: Pt[][] = [];
      split(
        [
          [x, y],
          [x + pw, y],
          [x + pw, y + ph],
          [x, y + ph],
        ],
        0,
        shape,
        cells,
      );
      for (const P of cells) {
        const [x0, y0, x1, y1] = bbox(P);
        pieces.push({
          P,
          col: colorAt((x0 + x1) / 2, (y0 + y1) / 2, paint),
          hx: x0 + (x1 - x0) * paint(),
          hy: y0 + (y1 - y0) * paint(),
          dark: 0.2 + paint() * 0.15,
        });
      }
    }
  }

  const out: Glass = { pieces: [], ox, oy, pw, ph };
  g.fillStyle = '#0d0e12';
  g.fillRect(0, 0, W, H);
  const path = (P: Pt[]) => {
    g.beginPath();
    P.forEach(([x, y], i) => {
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    });
    g.closePath();
  };
  for (const { P, col, hx, hy, dark } of pieces) {
    const [x0, y0, x1, y1] = bbox(P);
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    const gr = g.createRadialGradient(hx, hy, 0, hx, hy, Math.max(x1 - x0, y1 - y0));
    gr.addColorStop(0, shade(col, 0.12));
    gr.addColorStop(1, shade(col, -dark));
    path(P);
    g.fillStyle = gr;
    g.fill();
    out.pieces.push({ P, col, cx: mx, cy: my, rad: Math.max(x1 - x0, y1 - y0) / 2 });
  }
  g.lineJoin = 'round';
  g.strokeStyle = '#141519';
  g.lineWidth = 2.6;
  for (const { P } of pieces) {
    path(P);
    g.stroke();
  }
  g.fillStyle = '#0d0e12';
  for (let y = oy; y < H + ph; y += ph) g.fillRect(0, y - 3.5, W, 7);
  for (let x = ox; x < W + pw; x += pw) g.fillRect(x - 3.5, 0, 7, H);
  return out;
}

/** Light through the glass: each piece near the light glows whole in its own color; lead lines stay dark. */
export function drawLight(cv: HTMLCanvasElement, GL: Glass, x: number, y: number, R: number, dark: boolean) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = window.innerWidth;
  const H = window.innerHeight;
  if (cv.width !== W * dpr || cv.height !== H * dpr) {
    cv.width = W * dpr;
    cv.height = H * dpr;
    cv.style.width = `${W}px`;
    cv.style.height = `${H}px`;
  }
  const g = cv.getContext('2d');
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const lit: [Piece, number][] = [];
  const path = (P: Pt[]) => {
    g.beginPath();
    P.forEach(([px, py], i) => {
      if (i) g.lineTo(px, py);
      else g.moveTo(px, py);
    });
    g.closePath();
  };
  for (const p of GL.pieces) {
    const d = Math.hypot(p.cx - x, p.cy - y) - p.rad * 0.35;
    if (d > R) continue;
    const k = (1 - Math.max(0, d) / R) ** 1.6;
    lit.push([p, k]);
    // moonlight washes the color toward pale blue; sunlight makes it more vivid (saturate 1.25 around its luma)
    const c = mixHex(p.col, '#CFE0FF', dark ? 0.2 : 0);
    const L = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    const [r, gg, b] = dark ? c : c.map((v) => Math.round(Math.max(0, Math.min(255, L + (v - L) * 1.25))));
    path(p.P);
    g.fillStyle = `rgb(${r} ${gg} ${b} / ${(dark ? 0.8 : 0.95) * Math.min(1, k * 1.25)})`;
    g.fill();
    const hx = p.cx + (x - p.cx) * 0.35;
    const hy = p.cy + (y - p.cy) * 0.35;
    const hot = g.createRadialGradient(hx, hy, 0, hx, hy, p.rad * 1.4);
    hot.addColorStop(0, dark ? `rgb(235 242 255 / ${0.3 * k * k})` : `rgb(255 236 190 / ${0.6 * k * k})`);
    hot.addColorStop(1, dark ? 'rgb(255 255 255 / 0)' : 'rgb(255 214 140 / 0)');
    path(p.P);
    g.fillStyle = hot;
    g.fill();
  }
  g.lineJoin = 'round';
  g.lineWidth = 2.6;
  for (const [p, k] of lit) {
    path(p.P);
    g.strokeStyle = `rgb(20 21 25 / ${Math.min(1, k * 1.8)})`;
    g.stroke();
  }
  const { ox, oy, pw, ph } = GL;
  if (!pw) return;
  const bar = (bx: number, by: number, bw: number, bh: number) => {
    const gr = g.createRadialGradient(x, y, 0, x, y, R * 0.95);
    gr.addColorStop(0, 'rgb(13 14 18 / 1)');
    gr.addColorStop(0.5, 'rgb(13 14 18 / .8)');
    gr.addColorStop(1, 'rgb(13 14 18 / 0)');
    g.fillStyle = gr;
    g.fillRect(bx, by, bw, bh);
  };
  for (let yy = oy; yy < H + ph; yy += ph) if (Math.abs(yy - y) < R) bar(x - R, yy - 3.5, R * 2, 7);
  for (let xx = ox; xx < W + pw; xx += pw) if (Math.abs(xx - x) < R) bar(xx - 3.5, y - R, 7, R * 2);
}
