import { useMutation, useNavigate, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import { Button, Input, Label, Select, Sheet, SheetContent, Tabs, TabsContent, TabsList, TabsTrigger, Textarea, cn, toast } from '@hct/ui';
import { Globe, Home } from 'lucide-react';
import { useEffect, useState } from 'react';
import { chordsOverLyricsToChordPro, detectKey, looksLikeChordsOverLyrics, parseChordPro } from '../shared/index.ts';
import { client, orpc } from './api.ts';
import { KEY_OPTIONS, useSongModel } from './model.ts';
import { SongText } from './SongText.tsx';

export interface EditableSong {
  id: string;
  title: string;
  artist: string | null;
  defaultKey: string | null;
  tempo: number | null;
  timeSig: string | null;
  ccliSongNo: string | null;
  copyright: string | null;
  body: string;
  shared: boolean;
  /** Owned by another house church: the sharing choice belongs to its owner. */
  foreign?: boolean;
  /** For edit conflict detection. */
  updatedAt?: Date;
}

const NO_KEY = '-';

const PLACEHOLDER = `{c: Verse 1}
[G]Amazing [C]grace how [G]sweet the [D]sound
That saved a [G]wretch like [D/F#]me

{c: Chorus}
[Em]Praise the [C]Lord`;

/** Add or edit a song. ChordPro text, with paste conversion from "chords over lyrics" and a Preview tab. */
export function SongEditor(props: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  song?: EditableSong | null;
  isChurchAdmin?: boolean;
}) {
  const { song } = props;
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [key, setKey] = useState(NO_KEY);
  const [tempo, setTempo] = useState('');
  const [timeSig, setTimeSig] = useState('');
  const [ccli, setCcli] = useState('');
  const [copyright, setCopyright] = useState('');
  const [body, setBody] = useState('');
  const [shared, setShared] = useState(false);
  const [tab, setTab] = useState('edit');
  const [previewMode, setPreviewMode] = useState<'lyrics' | 'chords'>('chords');
  const [dupQuery, setDupQuery] = useState({ title: '', ccli: '' });

  useEffect(() => {
    if (!props.open) return;
    setTitle(song?.title ?? '');
    setArtist(song?.artist ?? '');
    setKey(song?.defaultKey ?? NO_KEY);
    setTempo(song?.tempo ? String(song.tempo) : '');
    setTimeSig(song?.timeSig ?? '');
    setCcli(song?.ccliSongNo ?? '');
    setCopyright(song?.copyright ?? '');
    setBody(song?.body ?? '');
    setShared(song?.shared ?? false);
    setTab('edit');
    setDupQuery({ title: '', ccli: '' });
    // only when the sheet opens (or another song is edited): a background refetch must not wipe what is typed
  }, [props.open, song?.id]);

  // duplicate detection against shared songs (adding only)
  useEffect(() => {
    if (song) return;
    const t = setTimeout(() => setDupQuery({ title: title.trim(), ccli: ccli.trim() }), 400);
    return () => clearTimeout(t);
  }, [title, ccli, song]);
  const dups = useQuery({
    ...orpc.songs.duplicates.queryOptions({ input: { title: dupQuery.title, ccliSongNo: dupQuery.ccli || null } }),
    enabled: props.open && !song && (dupQuery.title.length > 2 || dupQuery.ccli.length > 2),
  });

  const model = useSongModel(body, key === NO_KEY ? null : key, null);

  const save = useMutation({
    mutationFn: async () => {
      const resolvedKey = key !== NO_KEY ? key : detectKey(body);
      const input = {
        title: title.trim(),
        artist: artist.trim() || null,
        defaultKey: resolvedKey,
        tempo: tempo ? Number.parseInt(tempo, 10) : null,
        timeSig: timeSig.trim() || null,
        ccliSongNo: ccli.trim() || null,
        copyright: copyright.trim() || null,
        body,
        shared,
      };
      return song ? client.songs.update({ id: song.id, ...input, expectedUpdatedAt: song.updatedAt }) : client.songs.create(input);
    },
    onSuccess: ({ id }) => {
      qc.invalidateQueries({ queryKey: orpc.songs.key() });
      qc.invalidateQueries({ queryKey: orpc.sets.key() });
      props.onOpenChange(false);
      toast(song ? 'Saved' : 'Song added');
      if (!song) navigate({ to: `/songbook/songs/${id}` });
    },
    onError: (e) => toast(e.message || 'Could not save'),
  });

  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const text = e.clipboardData.getData('text');
    if (!text || !looksLikeChordsOverLyrics(text)) return;
    e.preventDefault();
    const converted = chordsOverLyricsToChordPro(text);
    const el = e.currentTarget;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const next = body.slice(0, start) + converted + body.slice(end);
    setBody(next);
    toast('Converted chords over lyrics to ChordPro', {
      action: { label: 'Undo', onClick: () => setBody(body.slice(0, start) + text + body.slice(end)) },
    });
    if (!title.trim()) {
      const m = parseChordPro(converted).meta.title;
      if (m) setTitle(m);
    }
  };

  const canSave = title.trim().length > 0 && body.trim().length > 0 && !save.isPending;

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent
        title={song ? 'Edit song' : 'Add a song'}
        description={song?.shared ? 'This song is shared. Changes show in every house church.' : undefined}
        className="sm:max-w-[560px]"
        footer={
          <>
            <Button variant="ghost" onClick={() => props.onOpenChange(false)}>
              Cancel
            </Button>
            <Button onClick={() => save.mutate()} disabled={!canSave}>
              {save.isPending ? 'Saving…' : song ? 'Save' : 'Add song'}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div>
            <Label htmlFor="sb-title">Title</Label>
            <Input id="sb-title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={!song} />
          </div>
          {dups.data && dups.data.length > 0 ? (
            <div className="rounded-lg border bg-warning-bg p-3 text-[14px] text-warning">
              {dups.data.map((d) => (
                <div key={d.id} className="flex items-center justify-between gap-3">
                  <span>
                    Already shared: <strong>{d.title}</strong>
                    {d.artist ? ` · ${d.artist}` : ''}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      props.onOpenChange(false);
                      navigate({ to: `/songbook/songs/${d.id}` });
                    }}
                  >
                    Use that one
                  </Button>
                </div>
              ))}
            </div>
          ) : null}
          <div>
            <Label htmlFor="sb-artist">Artist or authors</Label>
            <Input id="sb-artist" value={artist} onChange={(e) => setArtist(e.target.value)} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <Label>Key</Label>
              <Select value={key} onValueChange={setKey} options={[{ value: NO_KEY, label: 'Not set' }, ...KEY_OPTIONS]} aria-label="Key" />
            </div>
            <div>
              <Label htmlFor="sb-tempo">Tempo</Label>
              <Input
                id="sb-tempo"
                inputMode="numeric"
                value={tempo}
                onChange={(e) => setTempo(e.target.value.replace(/\D/g, '').slice(0, 3))}
                placeholder="72"
              />
            </div>
            <div>
              <Label htmlFor="sb-time">Time</Label>
              <Input id="sb-time" value={timeSig} onChange={(e) => setTimeSig(e.target.value)} placeholder="4/4" maxLength={8} />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="sb-ccli">CCLI song number</Label>
              <Input id="sb-ccli" inputMode="numeric" value={ccli} onChange={(e) => setCcli(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="sb-copy">Copyright</Label>
              <Input id="sb-copy" value={copyright} onChange={(e) => setCopyright(e.target.value)} placeholder="© 2011 Thankyou Music" />
            </div>
          </div>
          {song?.foreign && !props.isChurchAdmin ? null : (
            <fieldset>
              <legend className="mb-1.5 text-[14px] font-medium">Who can use it</legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {[
                  { v: false, icon: Home, label: 'Only our house church', hint: 'Visible to your house church' },
                  { v: true, icon: Globe, label: 'All house churches', hint: 'Anyone can add it to a set' },
                ].map((o) => (
                  <label
                    key={String(o.v)}
                    className={cn(
                      'flex min-h-[56px] cursor-pointer items-start gap-3 rounded-lg border p-3',
                      shared === o.v && 'border-primary bg-accent',
                    )}
                  >
                    <input type="radio" name="sb-vis" className="mt-1" checked={shared === o.v} onChange={() => setShared(o.v)} />
                    <span>
                      <span className="flex items-center gap-1.5 font-medium">
                        <o.icon className="size-4" /> {o.label}
                      </span>
                      <span className="text-[13px] text-muted-foreground">{o.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <div>
            <Tabs value={tab} onValueChange={setTab}>
              <div className="mb-2 flex items-center justify-between">
                <Label htmlFor="sb-body" className="mb-0">
                  Song text
                </Label>
                <TabsList>
                  <TabsTrigger value="edit">ChordPro</TabsTrigger>
                  <TabsTrigger value="preview">Preview</TabsTrigger>
                </TabsList>
              </div>
              <TabsContent value="edit">
                <Textarea
                  id="sb-body"
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  onPaste={onPaste}
                  rows={16}
                  spellCheck={false}
                  placeholder={PLACEHOLDER}
                  className="font-mono text-[14px] leading-5"
                />
                <p className="mt-1.5 text-[13px] text-muted-foreground">
                  Put chords in brackets: [G]Amazing [C]grace. Sections: {'{c: Chorus}'}. Paste chords over lyrics and it converts for you.
                </p>
              </TabsContent>
              <TabsContent value="preview">
                <div className="mb-3 flex gap-2">
                  {(['lyrics', 'chords'] as const).map((m) => (
                    <Button key={m} size="sm" variant={previewMode === m ? 'default' : 'outline'} onClick={() => setPreviewMode(m)}>
                      {m === 'lyrics' ? 'Lyrics' : 'Chords'}
                    </Button>
                  ))}
                </div>
                {body.trim() ? (
                  <SongText song={model.rendered} mode={previewMode} fontSize={17} />
                ) : (
                  <p className="text-muted-foreground">Nothing to preview yet.</p>
                )}
              </TabsContent>
            </Tabs>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
