import {
  Background,
  BaseEdge,
  Controls,
  type Edge,
  type EdgeProps,
  Handle,
  MarkerType,
  type Node,
  type NodeProps,
  type OnNodesChange,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { curvePath } from '../shared/curve.ts';
import { FIGURE_BOX, FIG_SCALE, figurePath } from '../shared/figure.ts';
import { HEAT_HEX, heatColorFor, textOn } from '../shared/graph.ts';
import { type MapData, type Side, initialsOf, personName, sideLabel } from '../shared/index.ts';
import {
  FIG_CENTER_Y,
  FIG_H,
  FIG_TOP,
  FIG_W,
  type Container,
  type MapLayout,
  NODE_H,
  NODE_W,
  containerKey,
  drawable,
  hitTest,
  insertAt,
  insertIndex,
  layoutSide,
} from '../shared/layout.ts';
import type { MapModel } from './model.tsx';

interface PersonData extends Record<string, unknown> {
  name: string;
  initials: string;
  fill: string;
  fillDark: string;
  count: number;
  selected: boolean;
  /** connected to the selected person */
  linked: boolean;
  dim: boolean;
  /** from the other map */
  guest: boolean;
  /** Guys or Ladies: Ladies are drawn with a dress */
  side: string | null;
  /** being dragged now */
  dragging: boolean;
  /** touch screen: only the figure takes a finger, so the names and gaps stay free for panning */
  coarse: boolean;
}
interface BoxData extends Record<string, unknown> {
  name: string;
  w: number;
  h: number;
  kind: Container['kind'] | 'tier' | 'guests';
  hint?: string;
  /** while someone is dragged: where they would land, a place they cannot land, or everything else */
  drop?: 'target' | 'reject' | 'dim';
}

/** The smallest starting zoom on a phone: figures stay big enough to read and to hit. */
const PHONE_ZOOM = 0.6;
const HALO = 46;
const HIT = 48;
const NAME_TOP = FIG_TOP + FIG_H + 2;

function PersonNode({ data }: NodeProps<Node<PersonData>>) {
  // on a touch screen keep the target at least 44 screen px wide, however far the map is zoomed out (up to the cell);
  // --mm-zoom is kept current by the canvas as it moves, so panning does not re-render every person
  const hit = data.coarse ? `min(${NODE_W}px, max(${HIT}px, calc(44px / var(--mm-zoom, 1))))` : `${HIT}px`;
  const hex = typeof document !== 'undefined' && document.documentElement.classList.contains('dark') ? data.fillDark : data.fill;
  const halo = data.selected
    ? 'color-mix(in srgb, var(--hue-teal) 38%, transparent)'
    : data.linked
      ? 'color-mix(in srgb, var(--hue-teal) 20%, transparent)'
      : null;
  const anchor = {
    left: NODE_W / 2,
    top: FIG_CENTER_Y,
    width: 1,
    height: 1,
    minWidth: 0,
    minHeight: 0,
    border: 0,
    background: 'transparent',
    transform: 'none',
  } as const;
  return (
    <div
      className="relative"
      style={{ width: NODE_W, height: NODE_H, opacity: data.dim ? 0.35 : 1, pointerEvents: 'none' }}
      title={`${data.name}, ${data.count} ${data.count === 1 ? 'link' : 'links'}`}
    >
      {halo ? (
        <div
          className="absolute rounded-full"
          style={{ width: HALO, height: HALO, left: (NODE_W - HALO) / 2, top: FIG_CENTER_Y - HALO / 2, background: halo }}
        />
      ) : null}
      <svg
        className="absolute"
        style={{ left: (NODE_W - FIG_W) / 2, top: FIG_TOP, filter: data.dragging ? 'drop-shadow(0 3px 4px rgb(0 0 0 / 0.35))' : undefined }}
        width={FIG_W}
        height={FIG_H}
        viewBox={`0 0 ${FIGURE_BOX.w} ${FIGURE_BOX.h}`}
        aria-hidden="true"
      >
        <path
          d={figurePath(data.side)}
          fill={data.guest ? 'var(--card, #fff)' : hex}
          stroke={data.guest ? hex : 'none'}
          strokeWidth={data.guest ? 1.5 / FIG_SCALE : 0}
          strokeDasharray={data.guest ? `${3 / FIG_SCALE} ${2 / FIG_SCALE}` : undefined}
          strokeLinejoin="round"
        />
      </svg>
      {data.initials ? (
        <div
          className="pointer-events-none absolute text-center text-[9px] leading-none font-bold"
          style={{
            left: 0,
            width: NODE_W,
            top: FIG_CENTER_Y - 4,
            color: data.guest ? 'var(--muted-foreground)' : textOn(hex),
          }}
        >
          {data.initials}
        </div>
      ) : null}
      {/* the part that takes the mouse or a finger: a generous box around the figure (and the name, with a mouse) */}
      <div
        className="absolute"
        style={{
          left: `calc((${NODE_W}px - ${hit}) / 2)`,
          top: `calc(${FIG_CENTER_Y}px - ${hit} / 2)`,
          width: hit,
          height: hit,
          pointerEvents: 'auto',
          cursor: data.guest ? 'pointer' : 'grab',
        }}
      />
      <div
        className={`absolute max-w-full truncate px-0.5 text-center text-[12px] leading-4 ${data.guest ? 'text-muted-foreground' : 'text-foreground'}`}
        style={{ left: 0, width: NODE_W, top: NAME_TOP, pointerEvents: data.coarse ? 'none' : 'auto' }}
      >
        {data.name}
      </div>
      <Handle id="t" type="target" position={Position.Top} isConnectable={false} style={anchor} />
      <Handle id="s" type="source" position={Position.Top} isConnectable={false} style={anchor} />
    </div>
  );
}

function BoxNode({ data }: NodeProps<Node<BoxData>>) {
  const isTier = data.kind === 'tier' || data.kind === 'guests';
  const drop =
    data.drop === 'target'
      ? 'border-[var(--hue-teal)] bg-[color-mix(in_srgb,var(--hue-teal)_14%,var(--card))] ring-2 ring-[var(--hue-teal)]'
      : data.drop === 'reject'
        ? 'border-destructive bg-destructive/10 ring-2 ring-destructive'
        : '';
  return (
    <div
      className={
        (isTier
          ? `rounded-lg border bg-[var(--band,#FCFCFB)] bg-card/60 ${data.kind === 'guests' ? 'border-dashed' : ''}`
          : `rounded-lg border bg-card ${data.kind === 'unassigned' ? 'border-dashed' : ''}`) + ` transition-opacity ${drop}`
      }
      style={{ width: data.w, height: data.h, opacity: data.drop === 'dim' ? 0.45 : 1 }}
    >
      <div
        className={
          isTier
            ? 'px-3 pt-2 text-[12px] font-semibold tracking-wider text-muted-foreground uppercase'
            : 'px-2 pt-1.5 text-[13px] font-semibold'
        }
      >
        {data.name}
      </div>
      {data.hint ? <div className="px-3 text-[12px] text-muted-foreground">{data.hint}</div> : null}
    </div>
  );
}

const nodeTypes = { person: PersonNode, box: BoxNode };

/** Curved line like the old map's; the bow depends only on the two people, so it stays put. */
function CurvedEdge({ source, target, sourceX, sourceY, targetX, targetY, style, markerEnd }: EdgeProps) {
  return (
    <BaseEdge
      path={curvePath({ x: sourceX, y: sourceY }, { x: targetX, y: targetY }, `${source}-${target}`)}
      style={style}
      markerEnd={markerEnd}
    />
  );
}
const edgeTypes = { curved: CurvedEdge };

export interface CanvasProps {
  model: MapModel;
  data: MapData;
  side: Side;
  showLines: boolean;
  reorder: boolean;
  selectedId: string | null;
  onPersonClick: (id: string) => void;
  onBackgroundClick: () => void;
  onRejectDrop: (message: string) => void;
}

/** Layout width: as wide as the screen up to 1400, never narrower than 520 (phones pan and zoom). */
const widthFor = (w: number) => Math.max(520, Math.min(1400, Math.floor(w)));

/** True on touch screens, where only the figure takes a finger (so a finger on empty space or a name still pans). */
function useCoarse() {
  const q = '(pointer: coarse)';
  const [coarse, setCoarse] = useState(() => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(q).matches : false));
  useEffect(() => {
    if (!window.matchMedia) return;
    const m = window.matchMedia(q);
    const on = () => setCoarse(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return coarse;
}

/** Who is being dragged and where; the position is in layout units (top-left of the person's cell). */
interface Drag {
  id: string;
  x: number;
  y: number;
}

function Inner(props: CanvasProps) {
  const coarse = useCoarse();
  const { model, data, side } = props;
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [tick, setTick] = useState(0);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const rf = useReactFlow();

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(widthFor(el.clientWidth - 24)));
    ro.observe(el);
    setWidth(widthFor(el.clientWidth - 24));
    return () => ro.disconnect();
  }, []);

  const layout: MapLayout = useMemo(
    () => layoutSide(data, side, width, { showEmptyUnassigned: true }),
    [data.people, data.tiers, data.groups, side, width],
  );
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const nodes = useMemo(() => {
    void tick;
    const out: Node[] = [];
    for (const b of layout.bands) {
      out.push({
        id: `band:${b.tierId}`,
        type: 'box',
        position: { x: b.x, y: b.y },
        data: { name: b.name, w: b.w, h: b.h, kind: 'tier' } satisfies BoxData,
        draggable: false,
        selectable: false,
        focusable: false,
        zIndex: -2,
        style: { pointerEvents: 'none' },
      });
    }
    if (layout.guestBand) {
      const g = layout.guestBand;
      out.push({
        id: 'band:guests',
        type: 'box',
        position: { x: g.x, y: g.y },
        data: { name: g.name, w: g.w, h: g.h, kind: 'guests' } satisfies BoxData,
        draggable: false,
        selectable: false,
        focusable: false,
        zIndex: -2,
        style: { pointerEvents: 'none' },
      });
    }
    for (const c of layout.containers) {
      if (c.kind === 'band') continue;
      out.push({
        id: `box:${c.key}`,
        type: 'box',
        position: { x: c.x, y: c.y },
        data: { name: c.name, w: c.w, h: c.h, kind: c.kind, hint: c.ids.length === 0 ? 'Empty' : undefined } satisfies BoxData,
        draggable: false,
        selectable: false,
        focusable: false,
        zIndex: -1,
        style: { pointerEvents: 'none' },
      });
    }
    const byId = new Map(data.people.map((p) => [p.id, p]));
    const sel = props.selectedId;
    const linked = new Set<string>();
    if (sel) {
      for (const l of model.links) {
        if (l.makerId === sel) linked.add(l.discipleId);
        if (l.discipleId === sel) linked.add(l.makerId);
      }
      for (const c of data.connections) {
        if (c.a === sel) linked.add(c.b);
        if (c.b === sel) linked.add(c.a);
      }
    }
    for (const [id, n] of Object.entries(layout.nodes)) {
      const p = byId.get(id);
      if (!p) continue;
      const count = model.counts.get(id) ?? 0;
      const color = HEAT_HEX[heatColorFor(count, data.settings.heat)];
      out.push({
        id,
        type: 'person',
        position: { x: n.x, y: n.y },
        data: {
          name: personName(p),
          initials: initialsOf(p),
          fill: color.light,
          fillDark: color.dark,
          count,
          selected: props.selectedId === id,
          linked: linked.has(id),
          dim: !!sel && sel !== id && !linked.has(id),
          guest: !!n.guest,
          side: p.side,
          dragging: false,
          coarse,
        } satisfies PersonData,
        draggable: !n.guest,
        style: { pointerEvents: 'none' },
        width: NODE_W,
        height: NODE_H,
      });
    }
    return out;
  }, [layout, data.people, data.connections, data.settings.heat, model.counts, model.links, props.selectedId, tick, coarse]);

  // Lines: with someone selected only their lines show (or, with Show lines on, all lines with theirs stronger).
  // Lines need both ends on this map (guests count); lines between two guests are not drawn.
  const edges = useMemo(() => {
    const out: Edge[] = [];
    const sel = props.selectedId;
    const mine = (a: string, b: string) => sel !== null && (a === sel || b === sel);
    const show = (a: string, b: string) => drawable(layout, a, b) && (props.showLines || mine(a, b));
    const faded = (a: string, b: string) => (sel !== null && props.showLines && !mine(a, b) ? 0.2 : 1);
    for (const l of model.links) {
      if (!show(l.makerId, l.discipleId)) continue;
      out.push({
        id: `d:${l.makerId}>${l.discipleId}`,
        source: l.makerId,
        target: l.discipleId,
        sourceHandle: 's',
        targetHandle: 't',
        type: 'curved',
        style: { stroke: '#0B4F4F', strokeWidth: 4, opacity: 0.85 * faded(l.makerId, l.discipleId) },
        markerEnd: { type: MarkerType.ArrowClosed, color: '#0B4F4F', width: 14, height: 14 },
        zIndex: 0,
      });
    }
    for (const c of data.connections) {
      if (!show(c.a, c.b)) continue;
      out.push({
        id: `${c.kind}:${c.a}-${c.b}`,
        source: c.a,
        target: c.b,
        sourceHandle: 's',
        targetHandle: 't',
        type: 'curved',
        style: {
          stroke: 'var(--hue-teal)',
          strokeWidth: 2,
          strokeDasharray: c.kind === 'planned' ? '6 5' : undefined,
          opacity: faded(c.a, c.b),
        },
        zIndex: 0,
      });
    }
    return out;
  }, [layout, model.links, data.connections, props.showLines, props.selectedId]);

  // fit the map to the screen when the side or the map width changes
  useEffect(() => {
    const t = setTimeout(() => {
      // a wide map on a small screen would shrink to specks: start at a readable size from the top left and pan instead
      const el = wrap.current;
      const lay = layoutRef.current;
      const fit = el ? Math.min(el.clientWidth / (lay.width + 24), el.clientHeight / (lay.height + 24)) : 1;
      if (el && el.clientWidth < 768 && fit < PHONE_ZOOM) void rf.setViewport({ x: 8, y: 8, zoom: PHONE_ZOOM }, { duration: 200 });
      else void rf.fitView({ padding: 0.04, minZoom: 0.3, maxZoom: 1, duration: 200 });
    }, 60);
    return () => clearTimeout(t);
  }, [side, width, rf]);

  /** Where a person dropped with their figure at layout point (cx, cy) would land: null for nowhere or no change. */
  const dropFor = useCallback(
    (id: string, cx: number, cy: number): { target: Container; reject: string | null } | null => {
      const lay = layoutRef.current;
      const here = lay.nodes[id];
      if (!here || here.guest) return null;
      const target = hitTest(lay, cx, cy);
      if (!target) return null;
      const sameContainer =
        containerKey(here.tierId, here.dgroupId) === target.key || (target.kind === 'band' && here.tierId === target.tierId);
      if (sameContainer && !props.reorder) return null;
      const person = data.people.find((p) => p.id === id);
      const g = target.dgroupId ? data.groups.find((x) => x.id === target.dgroupId) : undefined;
      const reject = g && g.side !== person?.side ? `${g.name} is for ${sideLabel(g.side)}` : null;
      return { target, reject };
    },
    [data.people, data.groups, props.reorder],
  );

  // React Flow reports where the finger or mouse has taken a person; we hold that position while it is down, and the
  // highlight follows it. The person always returns to the computed slot on release (the move, if any, redraws the map).
  const onNodesChange = useCallback<OnNodesChange>((changes) => {
    for (const ch of changes) {
      if (ch.type !== 'position' || !ch.position) continue;
      const d = { id: ch.id, x: ch.position.x, y: ch.position.y };
      if (ch.dragging) {
        dragRef.current = d;
        setDrag(d);
      }
    }
  }, []);

  const onDragStop = useCallback(() => {
    const d = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    setTick((t) => t + 1); // snap back to the computed slot unless the data changes
    if (!d) return;
    const cx = d.x + NODE_W / 2;
    const cy = d.y + FIG_CENTER_Y;
    const hit = dropFor(d.id, cx, cy);
    if (!hit) return;
    if (hit.reject) {
      props.onRejectDrop(hit.reject);
      return;
    }
    const order = insertAt(hit.target.ids, d.id, insertIndex(hit.target, cx, cy, d.id));
    const beforeId = order[order.indexOf(d.id) + 1] ?? null;
    void model.movePerson(d.id, { tierId: hit.target.tierId, dgroupId: hit.target.dgroupId, beforeId });
  }, [dropFor, model, props]);

  // while dragging: the person follows the pointer, the landing place is highlighted and everything else fades
  const shown = useMemo(() => {
    if (!drag) return nodes;
    const hit = dropFor(drag.id, drag.x + NODE_W / 2, drag.y + FIG_CENTER_Y);
    const state = (n: Node): BoxData['drop'] => {
      if (!hit) return undefined;
      if (n.id === `band:${hit.target.tierId}` && hit.target.kind !== 'band') return undefined;
      const hot = hit.target.kind === 'band' ? n.id === `band:${hit.target.tierId}` : n.id === `box:${hit.target.key}`;
      return hot ? (hit.reject ? 'reject' : 'target') : 'dim';
    };
    return nodes.map((n) => {
      if (n.type === 'box') return n.id === 'band:guests' ? n : { ...n, data: { ...n.data, drop: state(n) } };
      if (n.id !== drag.id) return n;
      return { ...n, position: { x: drag.x, y: drag.y }, zIndex: 20, data: { ...n.data, dragging: true } };
    });
  }, [nodes, drag, dropFor]);

  return (
    <div ref={wrap} className="absolute inset-0">
      <ReactFlow
        nodes={shown}
        onNodesChange={onNodesChange}
        onMove={(_, vp) => wrap.current?.style.setProperty('--mm-zoom', String(vp.zoom))}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodeClick={(_, n) => {
          if (n.type === 'person') props.onPersonClick(n.id);
        }}
        onPaneClick={props.onBackgroundClick}
        onNodeDragStop={onDragStop}
        nodesConnectable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        minZoom={0.25}
        maxZoom={1.6}
        panOnScroll={false}
        zoomOnPinch
        nodeDragThreshold={4}
        proOptions={{ hideAttribution: true }}
        aria-label="Ministry map"
      >
        <Background gap={24} size={1} />
        <Controls showInteractive={false} position="bottom-left" />
      </ReactFlow>
    </div>
  );
}

export function MapCanvas(props: CanvasProps) {
  return (
    <ReactFlowProvider>
      <Inner {...props} />
    </ReactFlowProvider>
  );
}
