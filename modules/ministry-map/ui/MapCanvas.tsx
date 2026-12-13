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
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { curvePath } from '../shared/curve.ts';
import { HEAT_HEX, heatColorFor, textOn } from '../shared/graph.ts';
import { type MapData, type Side, initialsOf, personName, sideLabel } from '../shared/index.ts';
import {
  CIRCLE,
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
}
interface BoxData extends Record<string, unknown> {
  name: string;
  w: number;
  h: number;
  kind: Container['kind'] | 'tier' | 'guests';
  hint?: string;
}

function PersonNode({ data }: NodeProps<Node<PersonData>>) {
  const hex = typeof document !== 'undefined' && document.documentElement.classList.contains('dark') ? data.fillDark : data.fill;
  const guestStyle = data.guest ? { background: 'var(--card, #fff)', color: 'var(--muted-foreground)', border: `2px dashed ${hex}` } : null;
  const outline = data.selected ? '3px solid var(--hue-teal)' : data.linked ? '2px solid var(--hue-teal)' : 'none';
  return (
    <div
      className="flex flex-col items-center"
      style={{ width: NODE_W, height: NODE_H, opacity: data.dim ? 0.35 : 1 }}
      title={`${data.name}, ${data.count} ${data.count === 1 ? 'link' : 'links'}`}
    >
      <div
        className="flex items-center justify-center rounded-full border-2 border-white text-[12px] font-semibold shadow-sm"
        style={{
          width: CIRCLE,
          height: CIRCLE,
          marginTop: 2,
          background: hex,
          color: textOn(hex),
          outline,
          outlineOffset: 2,
          ...guestStyle,
        }}
      >
        {data.initials}
      </div>
      <div
        className={`mt-1 max-w-full truncate px-0.5 text-center text-[12px] leading-4 ${data.guest ? 'text-muted-foreground' : 'text-foreground'}`}
      >
        {data.name}
      </div>
      <Handle
        id="t"
        type="target"
        position={Position.Top}
        isConnectable={false}
        style={{
          left: NODE_W / 2,
          top: CIRCLE / 2 + 2,
          width: 1,
          height: 1,
          minWidth: 0,
          minHeight: 0,
          border: 0,
          background: 'transparent',
          transform: 'none',
        }}
      />
      <Handle
        id="s"
        type="source"
        position={Position.Top}
        isConnectable={false}
        style={{
          left: NODE_W / 2,
          top: CIRCLE / 2 + 2,
          width: 1,
          height: 1,
          minWidth: 0,
          minHeight: 0,
          border: 0,
          background: 'transparent',
          transform: 'none',
        }}
      />
    </div>
  );
}

function BoxNode({ data }: NodeProps<Node<BoxData>>) {
  const isTier = data.kind === 'tier' || data.kind === 'guests';
  return (
    <div
      className={
        isTier
          ? `rounded-lg border bg-[var(--band,#FCFCFB)] bg-card/60 ${data.kind === 'guests' ? 'border-dashed' : ''}`
          : `rounded-lg border bg-card ${data.kind === 'unassigned' ? 'border-dashed' : ''}`
      }
      style={{ width: data.w, height: data.h }}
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

/** Phones and touch screens use the Move to menu instead of dragging, so panning never moves someone by accident. */
function useCanDrag() {
  const q = '(pointer: coarse), (max-width: 767px)';
  const [coarse, setCoarse] = useState(() => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(q).matches : false));
  useEffect(() => {
    if (!window.matchMedia) return;
    const m = window.matchMedia(q);
    const on = () => setCoarse(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return !coarse;
}

function Inner(props: CanvasProps) {
  const canDrag = useCanDrag();
  const { model, data, side } = props;
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [tick, setTick] = useState(0);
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
        } satisfies PersonData,
        draggable: canDrag && !n.guest,
        width: NODE_W,
        height: NODE_H,
      });
    }
    return out;
  }, [layout, data.people, data.connections, data.settings.heat, model.counts, model.links, props.selectedId, tick, canDrag]);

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
    const t = setTimeout(() => rf.fitView({ padding: 0.04, minZoom: 0.3, maxZoom: 1, duration: 200 }), 60);
    return () => clearTimeout(t);
  }, [side, width, rf]);

  const onDragStop = useCallback(
    (_: unknown, node: Node) => {
      const lay = layoutRef.current;
      const id = node.id;
      const here = lay.nodes[id];
      setTick((t) => t + 1); // snap back to the computed slot unless the data changes
      if (!here || here.guest) return;
      const cx = node.position.x + NODE_W / 2;
      const cy = node.position.y + CIRCLE / 2;
      const target = hitTest(lay, cx, cy);
      if (!target) return;
      const sameContainer =
        containerKey(here.tierId, here.dgroupId) === target.key || (target.kind === 'band' && here.tierId === target.tierId);
      if (sameContainer && !props.reorder) return;
      const person = data.people.find((p) => p.id === id);
      if (target.dgroupId) {
        const g = data.groups.find((x) => x.id === target.dgroupId);
        if (g && g.side !== person?.side) {
          props.onRejectDrop(`${g.name} is for ${sideLabel(g.side)}`);
          return;
        }
      }
      const idx = insertIndex(target, cx, cy, id);
      const order = insertAt(target.ids, id, idx);
      const beforeId = order[order.indexOf(id) + 1] ?? null;
      void model.movePerson(id, { tierId: target.tierId, dgroupId: target.dgroupId, beforeId });
    },
    [data.people, data.groups, model, props.reorder, props],
  );

  return (
    <div ref={wrap} className="absolute inset-0">
      <ReactFlow
        nodes={nodes}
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
