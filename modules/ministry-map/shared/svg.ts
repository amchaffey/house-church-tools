import { curveControl, curvePath } from './curve.ts';
import { textOn } from './graph.ts';
import { CIRCLE, type MapLayout, NODE_W, drawable } from './layout.ts';

export interface SvgLine {
  a: string;
  b: string;
  kind: 'connection' | 'planned' | 'disciple';
}
export interface SvgInput {
  layout: MapLayout;
  names: Record<string, string>;
  /** letters inside each circle */
  initials: Record<string, string>;
  /** hex fill per person id */
  fills: Record<string, string>;
  lines: SvgLine[];
  title: string;
  subtitle?: string;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
export const SVG_HEAD = 46;
const TEAL = '#137A7A';

/** The map as a standalone SVG string (light theme, print-friendly). Used by Print. */
export function renderMapSvg(input: SvgInput): string {
  const { layout, names, initials, fills, lines } = input;
  const W = layout.width;
  const H = layout.height + SVG_HEAD;
  const center = (id: string) => {
    const n = layout.nodes[id];
    return n ? { x: n.x + NODE_W / 2, y: n.y + SVG_HEAD + CIRCLE / 2 + 2 } : null;
  };
  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Helvetica, Arial, sans-serif">`,
  );
  out.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="#FFFFFF"/>`);
  out.push(`<text x="12" y="24" font-size="18" font-weight="bold" fill="#18181B">${esc(input.title)}</text>`);
  if (input.subtitle) out.push(`<text x="12" y="40" font-size="10" fill="#5F5F69">${esc(input.subtitle)}</text>`);

  for (const b of layout.bands) {
    out.push(`<rect x="${b.x}" y="${b.y + SVG_HEAD}" width="${b.w}" height="${b.h}" rx="8" fill="#FAFAF9" stroke="#E7E7EA"/>`);
    out.push(
      `<text x="${b.x + 12}" y="${b.y + SVG_HEAD + 19}" font-size="12" font-weight="bold" fill="#5F5F69">${esc(b.name.toUpperCase())}</text>`,
    );
  }
  const g = layout.guestBand;
  if (g) {
    out.push(
      `<rect x="${g.x}" y="${g.y + SVG_HEAD}" width="${g.w}" height="${g.h}" rx="8" fill="#FFFFFF" stroke="#B9B9C0" stroke-dasharray="4 3"/>`,
    );
    out.push(
      `<text x="${g.x + 12}" y="${g.y + SVG_HEAD + 19}" font-size="12" font-weight="bold" fill="#5F5F69">${esc(g.name.toUpperCase())}</text>`,
    );
  }
  for (const c of layout.containers) {
    if (c.kind === 'band') continue;
    const dash = c.kind === 'unassigned' ? ' stroke-dasharray="4 3"' : '';
    out.push(`<rect x="${c.x}" y="${c.y + SVG_HEAD}" width="${c.w}" height="${c.h}" rx="8" fill="#FFFFFF" stroke="#B9B9C0"${dash}/>`);
    out.push(
      `<text x="${c.x + 8}" y="${c.y + SVG_HEAD + 17}" font-size="11" font-weight="bold" fill="#18181B">${esc(clip(c.name, 28))}</text>`,
    );
  }
  // lines under the people; heaviest (disciple) first so lighter ones stay visible on top
  const order = { disciple: 0, connection: 1, planned: 2 } as const;
  for (const l of [...lines].sort((x, y) => order[x.kind] - order[y.kind])) {
    if (!drawable(layout, l.a, l.b)) continue;
    const p = center(l.a);
    const q = center(l.b);
    if (!p || !q) continue;
    const key = `${l.a}-${l.b}`;
    const d = curvePath(p, q, key);
    if (l.kind === 'disciple') {
      out.push(`<path d="${d}" fill="none" stroke="#0B4F4F" stroke-width="4" stroke-linecap="round" opacity="0.85"/>`);
      // arrowhead along the curve's direction where it reaches the disciple
      const c = curveControl(p, q, key);
      const dx = q.x - c.x;
      const dy = q.y - c.y;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;
      const tx = q.x - ux * (CIRCLE / 2 + 2);
      const ty = q.y - uy * (CIRCLE / 2 + 2);
      out.push(
        `<polygon points="${tx},${ty} ${tx - ux * 10 - uy * 5},${ty - uy * 10 + ux * 5} ${tx - ux * 10 + uy * 5},${ty - uy * 10 - ux * 5}" fill="#0B4F4F"/>`,
      );
    } else if (l.kind === 'connection') {
      out.push(`<path d="${d}" fill="none" stroke="${TEAL}" stroke-width="2" stroke-linecap="round"/>`);
    } else {
      out.push(`<path d="${d}" fill="none" stroke="${TEAL}" stroke-width="2" stroke-dasharray="6 4" stroke-linecap="round"/>`);
    }
  }
  for (const [id, n] of Object.entries(layout.nodes)) {
    const c = center(id);
    if (!c) continue;
    const fill = fills[id] ?? '#C4C4CA';
    // guests (from the other map): white circle with a dashed heat-colored outline, muted name
    if (n.guest) {
      out.push(
        `<circle cx="${c.x}" cy="${c.y}" r="${CIRCLE / 2 - 1}" fill="#FFFFFF" stroke="${fill}" stroke-width="2" stroke-dasharray="4 3"/>`,
      );
    } else {
      out.push(`<circle cx="${c.x}" cy="${c.y}" r="${CIRCLE / 2}" fill="${fill}" stroke="#FFFFFF" stroke-width="2"/>`);
    }
    out.push(
      `<text x="${c.x}" y="${c.y + 4}" font-size="12" font-weight="bold" text-anchor="middle" fill="${n.guest ? '#5F5F69' : textOn(fill)}">${esc(initials[id] ?? '')}</text>`,
    );
    out.push(
      `<text x="${c.x}" y="${n.y + SVG_HEAD + CIRCLE + 16}" font-size="10" text-anchor="middle" fill="${n.guest ? '#5F5F69' : '#18181B'}">${esc(clip(names[id] ?? '', 16))}</text>`,
    );
  }
  out.push('</svg>');
  return out.join('');
}
