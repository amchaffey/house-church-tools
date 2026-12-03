import { HEAT_HEX, allDisciples, heatColorFor, heatCounts } from '../shared/graph.ts';
import { type MapData, personName } from '../shared/index.ts';
import { type SvgLine, SVG_HEAD, renderMapSvg } from '../shared/svg.ts';
import { layoutMap } from '../shared/layout.ts';
import { client } from './api.ts';
import { fmtDate } from './format.ts';

const PAGE_WIDTH = 1000;
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'map';

/** One page per split value (plus one for anyone with no value), drawn from the same layout as the screen. */
export async function exportMapPdf(data: MapData) {
  const [{ jsPDF }, { svg2pdf }] = await Promise.all([import('jspdf'), import('svg2pdf.js')]);
  const labels = data.settings.split.labels;
  const counts = heatCounts(data);
  const links = allDisciples(data);
  const names = Object.fromEntries(data.people.map((p) => [p.id, personName(p)]));
  const fills = Object.fromEntries(data.people.map((p) => [p.id, HEAT_HEX[heatColorFor(counts.get(p.id) ?? 0, data.settings.heat)].light]));
  const pages: { title: string; split: string; people: typeof data.people; groups: typeof data.groups }[] = Object.entries(labels).map(
    ([value, label]) => ({
      title: label,
      split: value,
      people: data.people,
      groups: data.groups,
    }),
  );
  const known = new Set(Object.keys(labels));
  const others = data.people.filter((p) => !p.splitValue || !known.has(p.splitValue));
  if (others.length)
    pages.push({ title: 'Everyone else', split: '__other', people: others.map((p) => ({ ...p, splitValue: '__other' })), groups: [] });

  let doc: InstanceType<typeof jsPDF> | null = null;
  const when = data.session ? `${data.session.name}, ${fmtDate(data.session.startedAt)}` : fmtDate(new Date());
  for (const page of pages) {
    const layout = layoutMap(
      page.people.map((p) => ({ id: p.id, tierId: p.tierId, dgroupId: p.dgroupId, sort: p.sort, split: p.splitValue })),
      data.tiers,
      page.groups.map((g) => ({ id: g.id, name: g.name, split: g.splitValue, sort: g.sort })),
      page.split,
      PAGE_WIDTH,
    );
    const onPage = new Set(Object.keys(layout.nodes));
    const lines: SvgLine[] = [
      ...links
        .filter((l) => onPage.has(l.makerId) && onPage.has(l.discipleId))
        .map((l) => ({ a: l.makerId, b: l.discipleId, kind: 'disciple' as const })),
      ...data.connections.filter((c) => onPage.has(c.a) && onPage.has(c.b)).map((c) => ({ a: c.a, b: c.b, kind: c.kind })),
    ];
    const svg = renderMapSvg({
      layout,
      names,
      fills,
      lines,
      title: `${page.title}: ${when}`,
      subtitle: 'Solid: connection. Dashed: planned. Heavy arrow: disciple-maker to disciple.',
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
      const el = holder.firstElementChild as SVGElement;
      await svg2pdf(el, doc, { x: 0, y: 0, width: w, height: h });
    } finally {
      holder.remove();
    }
  }
  doc?.save(`ministry-map-${slug(data.session?.name ?? 'map')}.pdf`);
}

/** Roster: everyone on the map by tier and D-Group. Used when no session is open. */
export async function exportRosterPdf(data: MapData) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const M = 48;
  let y = M;
  const line = (text: string, size = 11, bold = false, indent = 0) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    if (y > 740) {
      doc.addPage();
      y = M;
    }
    doc.text(text, M + indent, y);
    y += size + 5;
  };
  line(`Ministry Map roster, ${fmtDate(new Date())}`, 18, true);
  y += 6;
  for (const tier of data.tiers) {
    const inTier = data.people.filter((p) => p.tierId === tier.id);
    line(`${tier.name} (${inTier.length})`, 13, true);
    const sorted = (xs: typeof inTier) => [...xs].sort((a, b) => a.sort - b.sort).map(personName);
    if (tier.holdsGroups) {
      for (const g of data.groups) {
        const m = inTier.filter((p) => p.dgroupId === g.id);
        line(`${g.name}${data.settings.split.labels[g.splitValue] ? ` (${data.settings.split.labels[g.splitValue]})` : ''}`, 11, true, 12);
        for (const n of sorted(m)) line(n, 11, false, 24);
      }
      const loose = inTier.filter((p) => !p.dgroupId);
      if (loose.length) {
        line('Unassigned', 11, true, 12);
        for (const n of sorted(loose)) line(n, 11, false, 24);
      }
    } else {
      for (const n of sorted(inTier)) line(n, 11, false, 12);
    }
    y += 6;
  }
  doc.save('ministry-map-roster.pdf');
}

/** Export any session from its id (Sessions page). */
export async function exportSessionPdf(sessionId: string) {
  const data = await client.map.get({ sessionId });
  await exportMapPdf(data);
}
