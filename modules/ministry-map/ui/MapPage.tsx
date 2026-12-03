import { Link, useParams, useQueryClient } from '@hct/kernel-sdk/client';
import { Button, Switch, cn, toast } from '@hct/ui';
import { Download, Network, Play, Redo2, Square, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { client, orpc } from './api.ts';
import { errorText, fmtTime, fmtDate } from './format.ts';
import { MapCanvas, type Mode } from './MapCanvas.tsx';
import { useMapModel } from './model.tsx';
import { exportMapPdf, exportRosterPdf } from './pdf.ts';
import { OverviewPanel, PersonPanel } from './SidePanel.tsx';

const MODES: { id: Mode; label: string }[] = [
  { id: 'select', label: 'Select' },
  { id: 'disciple', label: 'Disciple' },
  { id: 'connection', label: 'Connection' },
  { id: 'planned', label: 'Planned' },
];

function Segmented<T extends string>(props: {
  value: T;
  onChange: (v: T) => void;
  items: { id: T; label: string; disabled?: boolean }[];
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={props.label} className="inline-flex max-w-full overflow-x-auto rounded-md border bg-card p-0.5">
      {props.items.map((i) => (
        <button
          key={i.id}
          type="button"
          role="radio"
          aria-checked={props.value === i.id}
          disabled={i.disabled}
          onClick={() => props.onChange(i.id)}
          className={cn(
            'h-9 rounded-[6px] px-2.5 text-[14px] font-medium disabled:opacity-40 sm:px-3',
            props.value === i.id ? 'bg-[var(--hue-teal-tint)] text-[var(--hue-teal)]' : 'text-muted-foreground hover:bg-muted',
          )}
        >
          {i.label}
        </button>
      ))}
    </div>
  );
}

const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};

export function MapPage() {
  const params = useParams() as { id?: string };
  const sessionId = params.id ?? null;
  const qc = useQueryClient();
  const model = useMapModel(sessionId);
  const { data } = model;
  const [mode, setMode] = useState<Mode>('select');
  const [split, setSplit] = useState<string>('all');
  const [showLines, setShowLines] = useState<boolean | null>(null);
  const [reorder, setReorder] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const lines = showLines ?? data?.settings.linesDefault === 'shown';
  const selected = data?.people.find((p) => p.id === selectedId) ?? null;
  const hasSession = !!data?.session;

  // leave a mode that needs a session when there is none
  useEffect(() => {
    if (data && !data.session && (mode === 'connection' || mode === 'planned')) setMode('select');
  }, [data, mode]);
  useEffect(() => {
    if (selectedId && data && !data.people.some((p) => p.id === selectedId)) setSelectedId(null);
  }, [data, selectedId]);

  const onPersonClick = useCallback(
    (id: string) => {
      if (!data) return;
      if (mode === 'select') {
        setSelectedId(id);
        return;
      }
      if (!pendingId) {
        setPendingId(id);
        setSelectedId(id);
        return;
      }
      if (pendingId === id) {
        setPendingId(null);
        return;
      }
      const a = pendingId;
      setPendingId(null);
      setSelectedId(id);
      if (mode === 'disciple') {
        const link = model.links.find((l) => l.makerId === a && l.discipleId === id);
        if (link?.via === 'dgroup') toast('That link comes from the D-Group. Change the group to remove it.');
        else if (link) void model.removeDisciple(a, id);
        else void model.addDisciple(a, id);
      } else {
        void model.setConnection(a, id, mode);
      }
    },
    [data, mode, pendingId, model],
  );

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
        setPendingId(null);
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
    if (!me) return;
    const mates = data.people
      .filter(
        (p) => p.tierId === me.tierId && (p.dgroupId ?? null) === (me.dgroupId ?? null) && (split === 'all' || p.splitValue === split),
      )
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

  const startSession = async () => {
    setBusy(true);
    try {
      await client.sessions.start({});
      await qc.invalidateQueries({ queryKey: orpc.map.get.key() });
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const closeSession = async () => {
    if (!data?.session) return;
    setBusy(true);
    try {
      await client.sessions.close({ id: data.session.id });
      await qc.invalidateQueries({ queryKey: orpc.map.get.key() });
      await qc.invalidateQueries({ queryKey: orpc.status.key() });
    } finally {
      setBusy(false);
    }
  };
  const exportPdf = async () => {
    if (!data) return;
    setBusy(true);
    try {
      await (data.session ? exportMapPdf(data) : exportRosterPdf(data));
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const splitItems = useMemo(
    () => [...Object.entries(data?.settings.split.labels ?? {}).map(([id, label]) => ({ id, label })), { id: 'all', label: 'All' }],
    [data?.settings.split.labels],
  );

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

  const s = data.session;
  const viewingPast = !!sessionId && s?.status === 'closed';
  const panel = selected ? (
    <PersonPanel model={model} data={data} person={selected} onSelect={setSelectedId} onClose={() => setSelectedId(null)} />
  ) : (
    <OverviewPanel model={model} data={data} onSelect={setSelectedId} />
  );

  return (
    <div className="flex min-w-0 flex-1 flex-col px-4 pb-4 sm:px-6 lg:pl-2">
      {/* session bar */}
      <div className="flex flex-wrap items-center gap-2 py-3">
        <Network className="size-5 text-[var(--hue-teal)]" strokeWidth={1.75} />
        {s ? (
          <div className="min-w-0 text-[15px]">
            <span className="font-semibold">{s.name}</span>{' '}
            <span className="text-muted-foreground">
              {s.status === 'open' ? `open since ${fmtTime(s.startedAt)}` : `closed, ${fmtDate(s.closedAt ?? s.startedAt)}`}
            </span>
          </div>
        ) : (
          <div className="text-[15px] text-muted-foreground">
            No session open. Placements still work; start a session to draw connections.
          </div>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {viewingPast && data.openSession ? (
            <Button size="sm" variant="outline" asChild>
              <Link to="/ministry-map">Go to open session</Link>
            </Button>
          ) : null}
          {!s || (viewingPast && !data.openSession) ? (
            <Button size="sm" onClick={startSession} disabled={busy || !!data.openSession}>
              <Play /> Start session
            </Button>
          ) : null}
          {s?.status === 'open' ? (
            <Button size="sm" variant="outline" onClick={closeSession} disabled={busy}>
              <Square /> Close session
            </Button>
          ) : null}
          <Button size="sm" variant="outline" onClick={exportPdf} disabled={busy}>
            <Download /> {s ? 'Export PDF' : 'Roster PDF'}
          </Button>
        </div>
      </div>

      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-y py-2">
        <Segmented label="Split" value={split} onChange={setSplit} items={splitItems} />
        <Segmented
          label="Mode"
          value={mode}
          onChange={(m) => {
            setMode(m);
            setPendingId(null);
          }}
          items={MODES.map((m) => ({ ...m, disabled: (m.id === 'connection' || m.id === 'planned') && !hasSession }))}
        />
        <label className="flex items-center gap-2 text-[14px]">
          <Switch checked={lines} onCheckedChange={setShowLines} aria-label="Show lines" /> Show lines
        </label>
        <label className="flex items-center gap-2 text-[14px]">
          <Switch checked={reorder} onCheckedChange={setReorder} aria-label="Reorder" /> Reorder
        </label>
        <div className="ml-auto flex items-center gap-1">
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
      </div>
      {mode !== 'select' ? (
        <p className="py-1.5 text-[13px] text-muted-foreground" aria-live="polite">
          {pendingId
            ? `Now select ${mode === 'disciple' ? 'the disciple' : 'the other person'}.`
            : mode === 'disciple'
              ? 'Select the disciple-maker first, then the disciple. Select the pair again to remove the link.'
              : `Select one person, then another, to draw a ${mode} line. Select the pair again to remove it.`}
        </p>
      ) : reorder ? (
        <p className="py-1.5 text-[13px] text-muted-foreground">Reorder: drag within a group, or select a person and use the arrow keys.</p>
      ) : null}

      {/* map + panel */}
      <div className="mt-2 flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
        <div className="relative h-[calc(100vh-290px)] min-h-[360px] min-w-0 lg:flex-1 overflow-hidden rounded-lg border bg-card">
          <MapCanvas
            model={model}
            data={data}
            split={split}
            mode={mode}
            showLines={lines}
            reorder={reorder}
            selectedId={selectedId}
            pendingId={pendingId}
            onPersonClick={onPersonClick}
            onBackgroundClick={() => {
              setSelectedId(null);
              setPendingId(null);
            }}
            onRejectDrop={(m) => toast(m)}
          />
        </div>
        {/* desktop: side panel */}
        <aside
          className="hidden w-[340px] shrink-0 overflow-y-auto rounded-lg border bg-card lg:block lg:max-h-[calc(100vh-290px)]"
          aria-label="Details"
        >
          {panel}
        </aside>
      </div>
      {/* phone: bottom sheet */}
      <div className="lg:hidden">
        <div
          className={cn(
            'fixed inset-x-0 bottom-0 z-40 max-h-[60vh] overflow-y-auto rounded-t-xl border-t bg-card shadow-overlay',
            selected && !pendingId ? 'block' : 'hidden',
          )}
          role="dialog"
          aria-label="Person details"
        >
          {selected && !pendingId ? panel : null}
        </div>
        {!selected || pendingId ? (
          <div className="mt-2 rounded-lg border bg-card">
            {pendingId ? <OverviewPanel model={model} data={data} onSelect={onPersonClick} /> : panel}
          </div>
        ) : null}
        {pendingId ? (
          <div
            className="fixed inset-x-3 bottom-3 z-40 flex items-center justify-between gap-2 rounded-lg border bg-card p-3 shadow-overlay"
            role="status"
          >
            <span className="text-[14px]">Now select {mode === 'disciple' ? 'the disciple' : 'the other person'}.</span>
            <Button size="sm" variant="outline" onClick={() => setPendingId(null)}>
              Cancel
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
