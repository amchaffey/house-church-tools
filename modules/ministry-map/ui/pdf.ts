import { HEAT_HEX, allDisciples, heatColorFor, heatCounts } from '../shared/graph.ts';
import { type MapData, SIDES, type Side, initialsOf, personName } from '../shared/index.ts';
import { drawable, layoutSide } from '../shared/layout.ts';
import { SVG_HEAD, type SvgLine, renderMapSvg } from '../shared/svg.ts';
import { fmtDate } from './format.ts';

const PAGE_WIDTH = 1000;

export interface PrintOptions {
  sides: Side[];
  /** draw disciple, connection and planned lines */
  lines: boolean;
}

/**
 * One page per side (Guys, Ladies), drawn from the same layout as the screen, opened in a new tab to print.
 * People with no gender are left out. Falls back to a download when the browser blocks the new tab.
 */
export async function printMap(data: MapData, opts: PrintOptions) {
  // open the tab now, while the click still counts; the PDF fills it in later
  // phones have no built-in PDF viewer to print from: download the file there instead
  const phone = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const tab = phone ? null : window.open('', '_blank');
  try {
    const [{ jsPDF }, { svg2pdf }] = await Promise.all([import('jspdf'), import('svg2pdf.js')]);
    const counts = heatCounts(data);
    const links = allDisciples(data);
    const names = Object.fromEntries(data.people.map((p) => [p.id, personName(p)]));
    const initials = Object.fromEntries(data.people.map((p) => [p.id, initialsOf(p)]));
    const sides = Object.fromEntries(data.people.map((p) => [p.id, p.side]));
    const fills = Object.fromEntries(
      data.people.map((p) => [p.id, HEAT_HEX[heatColorFor(counts.get(p.id) ?? 0, data.settings.heat)].light]),
    );
    const today = fmtDate(new Date());

    let doc: InstanceType<typeof jsPDF> | null = null;
    for (const side of SIDES.map((s) => s.value).filter((v) => opts.sides.includes(v))) {
      if (!data.people.some((p) => p.side === side)) continue;
      // the guest band (people from the other map) only goes on pages with lines
      const layout = layoutSide(data, side, PAGE_WIDTH, { guests: opts.lines });
      const lines: SvgLine[] = opts.lines
        ? [
            ...links
              .filter((l) => drawable(layout, l.makerId, l.discipleId))
              .map((l) => ({ a: l.makerId, b: l.discipleId, kind: 'disciple' as const })),
            ...data.connections.filter((c) => drawable(layout, c.a, c.b)).map((c) => ({ a: c.a, b: c.b, kind: c.kind })),
          ]
        : [];
      const svg = renderMapSvg({
        layout,
        names,
        initials,
        fills,
        sides,
        lines,
        title: `${SIDES.find((s) => s.value === side)?.label}, ${today}`,
        ...(opts.lines ? { subtitle: 'Solid: connection. Dashed: planned. Heavy arrow: disciple-maker to disciple.' } : {}),
      });
      const w = layout.width;
      const h = layout.height + SVG_HEAD;
      if (!doc) doc = new jsPDF({ unit: 'pt', format: [w, h], orientation: w > h ? 'landscape' : 'portrait' });
      else doc.addPage([w, h], w > h ? 'landscape' : 'portrait');
      const holder = document.createElement('div');
      holder.style.cssText = 'position:fixed;left:-99999px;top:0;';
      holder.innerHTML = svg;
      document.body.appendChild(holder);
      try {
        await svg2pdf(holder.firstElementChild as SVGElement, doc, { x: 0, y: 0, width: w, height: h });
      } finally {
        holder.remove();
      }
    }
    if (!doc) throw new Error('No one is on that map yet.');
    const file = `ministry-map-${opts.sides.length === 1 ? (opts.sides[0] === 'male' ? 'guys' : 'ladies') : 'both'}${opts.lines ? '' : '-no-lines'}.pdf`;
    if (tab && typeof doc.autoPrint === 'function') {
      doc.autoPrint();
      const url = URL.createObjectURL(doc.output('blob'));
      tab.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } else {
      tab?.close();
      doc.save(file);
    }
  } catch (e) {
    tab?.close();
    throw e;
  }
}
