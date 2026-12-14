import { Link, useMe } from '@hct/kernel-sdk/client';
import { Button, Switch, toast } from '@hct/ui';
import { ChevronDown, Printer, Redo2, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { SIDES, type Side } from '../shared/index.ts';
import { ConnectionsPanel } from './ConnectionsPanel.tsx';
import { errorText, TOUCH } from './format.ts';
import { LineSwatch } from './LineSwatch.tsx';
import { MapCanvas } from './MapCanvas.tsx';
import { useMapModel } from './model.tsx';
import { PrintDialog } from './PrintDialog.tsx';
import { Segmented } from './Segmented.tsx';

const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};

const rejectToast = (m: string) => toast(m);

export function MapPage() {
  const model = useMapModel();
  const { data } = model;
  const [side, setSide] = useState<Side>('male');
  const [showLines, setShowLines] = useState<boolean | null>(null);
  const [reorder, setReorder] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const [legend, setLegend] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const mapRef = useRef<HTMLDivElement>(null);

  const lines = showLines ?? data?.settings.linesDefault === 'shown';
  const selected = data?.people.find((p) => p.id === selectedId) ?? null;

  // a newly selected person starts at the top of the panel
  useEffect(() => {
    panelRef.current?.scrollTo({ top: 0 });
  }, [selectedId]);
  useEffect(() => {
    if (selectedId && data && !data.people.some((p) => p.id === selectedId)) setSelectedId(null);
  }, [data, selectedId]);

  // open on your own connections: select you, on your map, the first time the map loads
  const myId = useMe().user.personId;
  const openedOnMe = useRef(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  useEffect(() => {
    if (!data || openedOnMe.current) return;
    openedOnMe.current = true;
    const me = data.people.find((p) => p.id === myId);
    if (!me) return;
    setSelectedId(me.id);
    setFocusId(me.id);
    if (me.side) setSide(me.side);
  }, [data, myId]);

  /** Select someone, and show their side of the map. */
  const select = (id: string) => {
    setSelectedId(id);
    const p = data?.people.find((x) => x.id === id);
    if (p?.side) setSide(p.side);
  };

  /** Selected on the map (including a guest): stay on this map. On a phone the panel sits below the map, so bring it into view. */
  const pick = (id: string) => {
    setSelectedId(id);
    if (!window.matchMedia('(min-width: 1024px)').matches) panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const backToMap = () => mapRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  // keyboard: undo/redo everywhere except in fields; arrows in Reorder mode
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target)) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z' && !e.shiftKey) {
        e.preventDefault();
        void model.undo();
      } else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) {
        e.preventDefault();
        void model.redo();
      } else if (e.key === 'Escape') {
        setSelectedId(null);
      } else if (reorder && selectedId && data && e.key.startsWith('Arrow')) {
        e.preventDefault();
        void arrowMove(e.key.replace('Arrow', '').toLowerCase() as 'left' | 'right' | 'up' | 'down');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /** Reorder mode: move the selected person one slot along its row, or one row up or down. */
  const arrowMove = async (dir: 'left' | 'right' | 'up' | 'down') => {
    if (!data || !selectedId) return;
    const me = data.people.find((p) => p.id === selectedId);
    if (!me || me.side !== side) return;
    const mates = data.people
      .filter((p) => p.tierId === me.tierId && (p.dgroupId ?? null) === (me.dgroupId ?? null) && p.side === side)
      .sort((a, b) => a.sort - b.sort || a.id.localeCompare(b.id));
    const i = mates.findIndex((p) => p.id === selectedId);
    const step = dir === 'left' || dir === 'up' ? -1 : 1;
    const j = i + step * (dir === 'left' || dir === 'right' ? 1 : 4);
    const to = Math.max(0, Math.min(mates.length - 1, j));
    if (to === i) return;
    const order = mates.map((p) => p.id).filter((id) => id !== selectedId);
    order.splice(to, 0, selectedId);
    await model.movePerson(selectedId, { tierId: me.tierId, dgroupId: me.dgroupId, beforeId: order[to + 1] ?? null });
  };

  if (model.query.isError) {
    return (
      <div className="p-6">
        <p className="text-muted-foreground">{errorText(model.query.error)}</p>
        <Link to="/ministry-map" className="text-primary underline">
          Back to the map
        </Link>
      </div>
    );
  }
  if (!data) return <div className="p-6 text-muted-foreground">Loading…</div>;

  return (
    <div className="flex min-w-0 flex-1 flex-col px-4 pb-4 pt-3 sm:px-6 lg:pl-2">
      {/* toolbar */}
      <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 border-y py-2 ${TOUCH}`}>
        <Segmented label="Map" value={side} onChange={setSide} items={SIDES.map((s) => ({ id: s.value, label: s.label }))} />
        <div className="ml-auto flex items-center gap-1 lg:order-last">
          <Button size="sm" variant="outline" onClick={() => setPrinting(true)}>
            <Printer /> Print
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label={model.undoLabel ? `Undo: ${model.undoLabel}` : 'Undo'}
            title={model.undoLabel ? `Undo: ${model.undoLabel}` : 'Nothing to undo'}
            disabled={!model.undoLabel}
            onClick={() => model.undo()}
          >
            <Undo2 />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label={model.redoLabel ? `Redo: ${model.redoLabel}` : 'Redo'}
            title={model.redoLabel ? `Redo: ${model.redoLabel}` : 'Nothing to redo'}
            disabled={!model.redoLabel}
            onClick={() => model.redo()}
          >
            <Redo2 />
          </Button>
        </div>
        <div className="flex basis-full items-center gap-4 lg:contents">
          <label className="flex min-h-11 items-center gap-2 text-[14px] lg:min-h-0">
            <Switch checked={lines} onCheckedChange={setShowLines} aria-label="Show lines" /> Show lines
          </label>
          <label className="flex min-h-11 items-center gap-2 text-[14px] lg:min-h-0">
            <Switch checked={reorder} onCheckedChange={setReorder} aria-label="Reorder" /> Reorder
          </label>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto sm:hidden"
            aria-expanded={legend}
            aria-controls="mm-legend"
            onClick={() => setLegend((o) => !o)}
          >
            Key <ChevronDown className={legend ? 'rotate-180' : ''} />
          </Button>
        </div>
        <div
          id="mm-legend"
          className={`${legend ? 'flex' : 'hidden'} basis-full flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground sm:flex sm:basis-auto`}
          role="group"
          aria-label="Line key"
        >
          <span className="flex items-center gap-1.5">
            <LineSwatch kind="disciple" /> Disciples
          </span>
          <span className="flex items-center gap-1.5">
            <LineSwatch kind="connection" /> Connection
          </span>
          <span className="flex items-center gap-1.5">
            <LineSwatch kind="planned" /> Planned
          </span>
        </div>
      </div>
      {reorder ? (
        <p className="py-1.5 text-[13px] text-muted-foreground">Reorder: drag within a group, or select a person and use the arrow keys.</p>
      ) : null}

      {/* map + panel (the panel sits under the map on phones) */}
      <div className="mt-2 flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
        <div
          ref={mapRef}
          className="relative h-[60dvh] min-h-[320px] min-w-0 scroll-mt-16 overflow-hidden rounded-lg border bg-card lg:h-[calc(100vh-250px)] lg:min-h-[360px] lg:flex-1"
        >
          <MapCanvas
            model={model}
            data={data}
            side={side}
            showLines={lines}
            reorder={reorder}
            selectedId={selectedId}
            onPersonClick={pick}
            onBackgroundClick={() => setSelectedId(null)}
            onRejectDrop={rejectToast}
            focusId={focusId}
          />
        </div>
        <aside
          ref={panelRef}
          className={`w-full shrink-0 scroll-mt-16 overflow-y-auto rounded-lg border bg-card lg:max-h-[calc(100vh-250px)] lg:w-[360px] ${TOUCH}`}
          aria-label="Connections"
        >
          <ConnectionsPanel
            model={model}
            data={data}
            selected={selected}
            onSelect={select}
            onClose={() => setSelectedId(null)}
            onBackToMap={backToMap}
          />
        </aside>
      </div>
      {printing ? <PrintDialog open onOpenChange={(o) => !o && setPrinting(false)} data={data} defaultLines={lines} /> : null}
    </div>
  );
}
