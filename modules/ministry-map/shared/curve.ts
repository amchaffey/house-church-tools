/**
 * Curved map lines, as in the old Ministry Map: a quadratic curve that bows to one side of the straight line.
 * The bow (20, 28, 36 or 44 px, left or right) comes from the pair's ids, so a line keeps its shape when other
 * lines are shown or hidden, and lines that meet at one person fan out instead of lying on top of each other.
 */
export interface Pt {
  x: number;
  y: number;
}

function pairHash(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Control point of the curve from p to q. `key` identifies the line (for example both person ids). */
export function curveControl(p: Pt, q: Pt, key: string): Pt {
  const n = pairHash(key) % 8;
  const off = 20 + (n % 4) * 8;
  const side = n < 4 ? 1 : -1;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: (p.x + q.x) / 2 + (-dy / len) * off * side, y: (p.y + q.y) / 2 + (dx / len) * off * side };
}

/** SVG path data for the curve from p to q. */
export function curvePath(p: Pt, q: Pt, key: string): string {
  const c = curveControl(p, q, key);
  return `M${p.x},${p.y} Q${c.x},${c.y} ${q.x},${q.y}`;
}
