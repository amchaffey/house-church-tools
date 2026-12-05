import { Link, useParams, useQuery } from '@hct/kernel-sdk/client';
import { Button, EmptyState, Select, Tabs, TabsList, TabsTrigger, buttonVariants, cn } from '@hct/ui';
import { ArrowLeft, ChevronLeft, ChevronRight, Lock, Minus, Plus, Share2 } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { capoLabel, stepKey } from '../shared/index.ts';
import { orpc } from './api.ts';
import { useFontSize, useFooter, useStored, useWakeLock } from './lib.ts';
import { useSongModel } from './model.ts';
import { CcliFooter, SongText } from './SongText.tsx';

const CAPOS = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => ({ value: String(n), label: n === 0 ? 'No capo' : `Capo ${n}` }));

/** The dashboard route `/songbook/sets/<id>/play`: the same pager the house church page shows, for people who build the set. */
export function Pager() {
  const { setId } = useParams();
  const q = useQuery({ ...orpc.sets.get.queryOptions({ input: { id: setId ?? '' } }), retry: 1 });
  const footerFor = useFooter();
  const back = (
    <Link
      to={`/songbook/sets/${setId}`}
      className="inline-flex min-h-[44px] items-center gap-1 text-[14px] text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-4" /> {q.data?.title ?? 'Set'}
    </Link>
  );
  if (q.isPending) return <p className="text-muted-foreground">Loading…</p>;
  if (!q.data || q.data.items.length === 0)
    return (
      <EmptyState
        text={q.data ? 'This set has no songs yet.' : 'This set is not available.'}
        action={
          <Link to="/songbook">
            <Button variant="outline">Back to songs</Button>
          </Link>
        }
      />
    );
  return <SetPager set={q.data} footerFor={footerFor} canChords back={back} />;
}

export interface PagerItem {
  id: string;
  title: string;
  artist: string | null;
  defaultKey: string | null;
  key: string | null;
  note: string | null;
  body: string;
  copyright: string | null;
  ccliSongNo: string | null;
  /** Words withheld from this viewer (copyrighted song, not signed in as a member). */
  locked?: boolean;
}

/** One song per screen: swipe or Next/Previous, "2 of 5" with dots, each song in the set's key. */
export function SetPager(props: {
  set: { id: string; title: string; items: PagerItem[] };
  footerFor: (it: PagerItem) => string[];
  /** Lyrics/Chords switch, key and capo (people who build sets). Everyone else sees lyrics. */
  canChords: boolean;
  back?: ReactNode;
  /** Where "Sign in to see the words" goes (the sign-in page with ?next= back here). */
  signInHref?: string;
  onShare?: () => void;
}) {
  const { set, footerFor, canChords, signInHref, onShare } = props;
  const [i, setI] = useState(0);
  const [storedMode, setMode] = useStored<'lyrics' | 'chords'>(`songbook.mode.${set.id}`, 'lyrics');
  const mode = canChords ? storedMode : 'lyrics';
  const [fontSize, stepFont] = useFontSize();
  const [capo, setCapo] = useState(0);
  const [keyOverride, setKeyOverride] = useState<Record<string, string>>({});
  const touch = useRef<{ x: number; y: number } | null>(null);
  const n = set.items.length;
  const it = set.items[Math.min(i, n - 1)]!;
  useWakeLock(true); // on by default while viewing a set

  const go = (to: number) => setI(Math.max(0, Math.min(n - 1, to)));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && /input|textarea|select/i.test(e.target.tagName)) return;
      if (e.key === 'ArrowRight') setI((v) => Math.min(n - 1, v + 1));
      if (e.key === 'ArrowLeft') setI((v) => Math.max(0, v - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [n]);

  const key = keyOverride[it.id] ?? it.key ?? it.defaultKey ?? null;
  const model = useSongModel(it.body, it.defaultKey, key, mode === 'chords' ? capo : 0);
  const cap = mode === 'chords' ? capoLabel(model.shown, capo) : null;
  const footer = footerFor(it);

  return (
    <div
      className="mx-auto max-w-[1100px]"
      onTouchStart={(e) => {
        const t = e.touches[0];
        touch.current = t ? { x: t.clientX, y: t.clientY } : null;
      }}
      onTouchEnd={(e) => {
        const t = e.changedTouches[0];
        const s = touch.current;
        touch.current = null;
        if (!t || !s) return;
        const dx = t.clientX - s.x;
        const dy = t.clientY - s.y;
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? i + 1 : i - 1);
      }}
    >
      {props.back ? <div className="mb-3 flex items-center gap-2">{props.back}</div> : null}

      <div className="sticky top-14 z-10 -mx-4 mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-b bg-background/95 px-4 py-2 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        {canChords ? (
          <Tabs value={mode} onValueChange={(v) => setMode(v as 'lyrics' | 'chords')}>
            <TabsList>
              <TabsTrigger value="lyrics" className="min-h-9">
                Lyrics
              </TabsTrigger>
              <TabsTrigger value="chords" className="min-h-9">
                Chords
              </TabsTrigger>
            </TabsList>
          </Tabs>
        ) : null}
        {mode === 'chords' ? (
          <>
            <div className="flex items-center gap-1" role="group" aria-label="Key">
              <Button
                variant="outline"
                size="icon"
                aria-label="Key down"
                onClick={() => setKeyOverride((o) => ({ ...o, [it.id]: stepKey(model.shown, -1) }))}
              >
                <Minus />
              </Button>
              <span className="min-w-[4.5rem] text-center text-[15px] font-medium tabular-nums">Key {model.shown}</span>
              <Button
                variant="outline"
                size="icon"
                aria-label="Key up"
                onClick={() => setKeyOverride((o) => ({ ...o, [it.id]: stepKey(model.shown, 1) }))}
              >
                <Plus />
              </Button>
            </div>
            <Select
              value={String(capo)}
              onValueChange={(v) => setCapo(Number(v))}
              options={CAPOS}
              className="w-[130px]"
              aria-label="Capo"
            />
          </>
        ) : null}
        {onShare ? (
          <Button variant="outline" size="icon" aria-label="Share as image" onClick={onShare}>
            <Share2 />
          </Button>
        ) : null}
        <div className={cn('flex items-center gap-1', onShare ? '' : 'ml-auto')} role="group" aria-label="Text size">
          <Button variant="outline" size="icon" aria-label="Smaller text" onClick={() => stepFont(-1)}>
            <span className="text-[13px] font-semibold">A−</span>
          </Button>
          <Button variant="outline" size="icon" aria-label="Larger text" onClick={() => stepFont(1)}>
            <span className="text-[17px] font-semibold">A+</span>
          </Button>
        </div>
      </div>

      <h1 className="text-[24px] leading-[30px]">{it.title}</h1>
      <p className="mt-1 mb-4 text-muted-foreground">{[it.artist, `Key ${model.shown}`].filter(Boolean).join(' · ')}</p>
      {it.note ? <p className="mb-3 rounded-md bg-muted px-3 py-2 text-[15px]">{it.note}</p> : null}
      {cap ? <p className="mb-3 rounded-md bg-hue-violet-tint px-3 py-2 text-[15px] font-medium text-hue-violet">{cap}</p> : null}

      {it.locked ? (
        <div className="grid justify-items-start gap-3 rounded-lg border bg-muted/50 p-4 text-muted-foreground">
          <p className="flex items-start gap-2 text-[15px]">
            <Lock className="mt-0.5 size-4 shrink-0" /> Our song license lets us share these words only with signed-in members.
          </p>
          {signInHref ? (
            <a href={signInHref} className={buttonVariants({ variant: 'outline' })}>
              Sign in to see the words
            </a>
          ) : null}
        </div>
      ) : (
        <SongText song={model.rendered} mode={mode} fontSize={fontSize} twoColumns />
      )}
      <CcliFooter lines={footer} />

      <nav
        className="sticky bottom-0 -mx-4 mt-6 flex items-center justify-between gap-2 border-t bg-card/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8"
        aria-label="Songs in this set"
      >
        <Button variant="outline" onClick={() => go(i - 1)} disabled={i === 0}>
          <ChevronLeft /> Previous
        </Button>
        <div className="flex flex-col items-center gap-1.5">
          <span className="text-[14px] font-medium tabular-nums">
            {i + 1} of {n}
          </span>
          <div className="flex gap-1.5">
            {set.items.map((s, j) => (
              <button
                key={s.id}
                type="button"
                aria-label={`Song ${j + 1}: ${s.title}`}
                aria-current={j === i}
                onClick={() => go(j)}
                className="grid size-4 place-items-center"
              >
                <span className={cn('size-2 rounded-full', j === i ? 'bg-hue-violet' : 'bg-border')} />
              </button>
            ))}
          </div>
        </div>
        <Button onClick={() => go(i + 1)} disabled={i === n - 1}>
          Next <ChevronRight />
        </Button>
      </nav>
    </div>
  );
}
