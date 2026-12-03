import { Link, useCan, useMutation, useNavigate, useParams, useQuery, useQueryClient, useSearch } from '@hct/kernel-sdk/client';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  Select,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
  cn,
  toast,
} from '@hct/ui';
import { ArrowLeft, Archive, Copy, Globe, Minus, MoreHorizontal, Pencil, Plus, Share2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { capoLabel, stepKey, toPlainText } from '../shared/index.ts';
import { client, orpc } from './api.ts';
import { useFontSize, useFooter, useStored, useWakeLock, shortDay } from './lib.ts';
import { useSongModel } from './model.ts';
import { ShareSheet } from './ShareSheet.tsx';
import { SongEditor } from './SongEditor.tsx';
import { CcliFooter, SongText } from './SongText.tsx';

const CAPOS = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => ({ value: String(n), label: n === 0 ? 'No capo' : `Capo ${n}` }));

export function SongPage() {
  const { songId } = useParams();
  const search = useSearch();
  const q = useQuery(orpc.songs.get.queryOptions({ input: { id: songId ?? '' } }));
  if (q.isPending) return <p className="text-muted-foreground">Loading…</p>;
  if (q.isError || !q.data) {
    return (
      <EmptyState
        text="This song is not available. It may have been archived."
        action={
          <Link to="/songbook">
            <Button variant="outline">Back to songs</Button>
          </Link>
        }
      />
    );
  }
  return <SongBody song={q.data} startEditing={search.edit === 1 || search.edit === '1'} />;
}

type SongData = Awaited<ReturnType<typeof client.songs.get>>;

function SongBody({ song, startEditing }: { song: SongData; startEditing: boolean }) {
  const { can } = useCan();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const footerFor = useFooter();
  const leader = can('songbook.sets');
  const [view, setView] = useStored<'lyrics' | 'chords'>('songbook.view', leader ? 'chords' : 'lyrics');
  const [fontSize, stepFont] = useFontSize();
  const [key, setKey] = useState<string | null>(null);
  const [capo, setCapo] = useState(0);
  const [awake, setAwake] = useState(false);
  const [editing, setEditing] = useState(startEditing);
  const [ask, setAsk] = useState(false);
  const [choice, setChoice] = useState<'copy' | 'everyone'>('copy');
  const [sharing, setSharing] = useState(false);
  useWakeLock(awake);

  const model = useSongModel(song.body, song.defaultKey, key, view === 'chords' ? capo : 0);
  const footer = footerFor(song);
  const cap = view === 'chords' ? capoLabel(model.shown, capo) : null;

  const copy = useMutation({
    mutationFn: () => client.songs.copy({ id: song.id }),
    onSuccess: ({ id }) => {
      qc.invalidateQueries({ queryKey: orpc.songs.key() });
      setAsk(false);
      toast('Made a copy for our house church');
      navigate({ to: `/songbook/songs/${id}`, search: { edit: 1 } as never });
    },
    onError: (e) => toast(e.message),
  });

  const archive = useMutation({
    mutationFn: (archived: boolean) => client.songs.archive({ id: song.id, archived }),
    onSuccess: (_d, archived) => {
      qc.invalidateQueries({ queryKey: orpc.songs.key() });
      if (archived) {
        toast('Song archived', { action: { label: 'Undo', onClick: () => archive.mutate(false) } });
        navigate({ to: '/songbook' });
      } else toast('Restored');
    },
    onError: (e) => toast(e.message),
  });

  const onEdit = () => {
    // a shared song is edited for everyone: offer a copy for our house church first (own shared songs too)
    if (song.shared && song.canEdit && can('songbook.add')) setAsk(true);
    else setEditing(true);
  };

  const editSong = useMemo(() => ({ ...song, foreign: !song.mine }), [song]);

  const shareItems = useMemo(
    () => [
      {
        id: song.id,
        title: song.title,
        artist: song.artist,
        body: song.body,
        defaultKey: song.defaultKey,
        key: model.shown,
        capo: view === 'chords' ? capo : 0,
        footer,
      },
    ],
    [song, model.shown, capo, view, footer],
  );

  const copyText = async () => {
    const text = `${song.title}${song.artist ? ` (${song.artist})` : ''}\n\n${toPlainText(model.rendered, { chords: view === 'chords' })}\n\n${footer.join('\n')}`;
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied');
    } catch {
      toast('Could not copy');
    }
  };

  const meta = [song.artist, model.shown ? `Key ${model.shown}` : null, song.tempo ? `${song.tempo} bpm` : null, song.timeSig].filter(
    Boolean,
  );

  return (
    <article>
      <Link
        to="/songbook"
        className="mb-3 inline-flex min-h-[44px] items-center gap-1 text-[14px] text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" /> Songs
      </Link>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[24px] leading-[30px]">{song.title}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
            {meta.join(' · ')}
            {song.shared ? (
              <Badge hue="violet">
                <Globe className="size-3.5" /> Shared
              </Badge>
            ) : null}
            {song.lastSung ? <span>· Last sung {shortDay(song.lastSung)}</span> : null}
          </p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon" aria-label="More">
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {song.canEdit ? (
              <DropdownMenuItem onSelect={onEdit}>
                <Pencil className="mr-2 size-4" /> Edit
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem onSelect={() => setSharing(true)}>
              <Share2 className="mr-2 size-4" /> Share as image
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={copyText}>
              <Copy className="mr-2 size-4" /> Copy text
            </DropdownMenuItem>
            {song.canEdit && (song.mine || song.isChurchAdmin) ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => archive.mutate(true)}>
                  <Archive className="mr-2 size-4" /> Archive
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="sticky top-14 z-10 -mx-4 mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 border-b bg-background/95 px-4 py-2 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <Tabs value={view} onValueChange={(v) => setView(v as 'lyrics' | 'chords')}>
          <TabsList>
            <TabsTrigger value="lyrics" className="min-h-9">
              Lyrics
            </TabsTrigger>
            <TabsTrigger value="chords" className="min-h-9">
              Chords
            </TabsTrigger>
          </TabsList>
        </Tabs>
        {view === 'chords' ? (
          <>
            <div className="flex items-center gap-1" role="group" aria-label="Key">
              <Button variant="outline" size="icon" aria-label="Key down" onClick={() => setKey(stepKey(model.shown, -1))}>
                <Minus />
              </Button>
              <span className="min-w-[4.5rem] text-center text-[15px] font-medium tabular-nums">Key {model.shown}</span>
              <Button variant="outline" size="icon" aria-label="Key up" onClick={() => setKey(stepKey(model.shown, 1))}>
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
        <div className="flex items-center gap-1" role="group" aria-label="Text size">
          <Button variant="outline" size="icon" aria-label="Smaller text" onClick={() => stepFont(-1)}>
            <span className="text-[13px] font-semibold">A−</span>
          </Button>
          <Button variant="outline" size="icon" aria-label="Larger text" onClick={() => stepFont(1)}>
            <span className="text-[17px] font-semibold">A+</span>
          </Button>
        </div>
        <label className="ml-auto flex items-center gap-2 text-[14px]">
          <Switch checked={awake} onCheckedChange={setAwake} aria-label="Keep screen on" />
          Keep screen on
        </label>
      </div>

      {cap ? <p className="mb-3 rounded-md bg-hue-violet-tint px-3 py-2 text-[15px] font-medium text-hue-violet">{cap}</p> : null}
      {view === 'chords' && !model.hasChords ? <p className="mb-3 text-muted-foreground">This song has no chords yet.</p> : null}

      <SongText song={model.rendered} mode={view} fontSize={fontSize} twoColumns />
      <CcliFooter lines={footer} />
      {song.shared && song.updatedByName ? (
        <p className={cn('mt-2 text-[13px] text-muted-foreground')}>Last changed by {song.updatedByName}</p>
      ) : null}

      <SongEditor open={editing} onOpenChange={setEditing} isChurchAdmin={song.isChurchAdmin} song={editSong} />

      <Dialog open={ask} onOpenChange={setAsk}>
        <DialogContent title="Edit a shared song" description="This song is shared with every house church.">
          <div className="flex flex-col gap-2">
            {(
              [
                ['copy', 'Make a copy for our house church', 'You change your own copy. Everyone else keeps the original.'],
                ['everyone', 'Edit for everyone', 'Your change shows in every house church.'],
              ] as const
            ).map(([v, label, hint]) => (
              <label
                key={v}
                className={cn(
                  'flex min-h-[56px] cursor-pointer items-start gap-3 rounded-lg border p-3',
                  choice === v && 'border-primary bg-accent',
                )}
              >
                <input type="radio" name="sb-edit-choice" className="mt-1" checked={choice === v} onChange={() => setChoice(v)} />
                <span>
                  <span className="block font-medium">{label}</span>
                  <span className="text-[13px] text-muted-foreground">{hint}</span>
                </span>
              </label>
            ))}
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAsk(false)}>
              Cancel
            </Button>
            <Button
              disabled={copy.isPending}
              onClick={() => {
                if (choice === 'copy') copy.mutate();
                else {
                  setAsk(false);
                  setEditing(true);
                }
              }}
            >
              Continue
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <ShareSheet
        open={sharing}
        onOpenChange={setSharing}
        items={shareItems}
        name={song.title}
        defaultMode={view}
        ready={footerFor.ready}
      />
    </article>
  );
}
