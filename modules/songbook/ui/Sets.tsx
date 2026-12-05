import { Link, useCan, useMutation, useNavigate, useParams, useQuery, useQueryClient } from '@hct/kernel-sdk/client';
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Select,
  Sheet,
  SheetContent,
  Switch,
  cn,
  toast,
} from '@hct/ui';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  GripVertical,
  ListMusic,
  MoreHorizontal,
  Play,
  Plus,
  Search,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { defaultSetTitle } from '../shared/index.ts';
import { client, orpc } from './api.ts';
import { longDay, shortDay, useFooter } from './lib.ts';
import { KEY_OPTIONS } from './model.ts';
import { ShareSheet } from './ShareSheet.tsx';

/* ---------------- list ---------------- */

export function SetsList() {
  const { can } = useCan();
  const list = useQuery(orpc.sets.list.queryOptions());
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHeader
        title="Sets"
        description="Songs a worship leader picks for a meeting. Past sets show when each song was last sung."
        action={
          can('songbook.sets') ? (
            <Button onClick={() => setCreating(true)}>
              <Plus /> New set
            </Button>
          ) : undefined
        }
      />
      {list.isPending ? <p className="text-muted-foreground">Loading…</p> : null}
      {list.data && list.data.length === 0 ? (
        <EmptyState icon={ListMusic} text="No sets yet. A set is the list of songs for one meeting." />
      ) : null}
      {list.data && list.data.length > 0 ? (
        <ul className="divide-y overflow-hidden rounded-lg border bg-card">
          {list.data.map((s) => (
            <li key={s.id}>
              <Link to={`/songbook/sets/${s.id}`} className="flex min-h-[64px] items-center gap-3 px-4 py-3 hover:bg-muted/60">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium">{s.title}</span>
                    {s.published ? <Badge hue="violet">On the page</Badge> : null}
                  </div>
                  <div className="truncate text-[13px] text-muted-foreground">
                    {[
                      s.forDate ? longDay(s.forDate) : null,
                      `${s.count} ${s.count === 1 ? 'song' : 'songs'}`,
                      s.titles.slice(0, 3).join(', '),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {can('songbook.sets') ? <NewSet open={creating} onOpenChange={setCreating} /> : null}
    </>
  );
}

const NO_MEETING = '-';

function NewSet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [meeting, setMeeting] = useState(NO_MEETING);
  const meetings = useQuery({ ...orpc.sets.meetings.queryOptions(), enabled: open });
  useEffect(() => {
    if (open) {
      setTitle(defaultSetTitle(new Date()));
      setDate('');
      setMeeting(NO_MEETING);
    }
  }, [open]);
  const available = (meetings.data ?? []).filter((m) => !m.setId);
  const create = useMutation({
    mutationFn: () =>
      client.sets.create({
        title: title.trim() || defaultSetTitle(new Date()),
        forDate: meeting === NO_MEETING ? date || null : null,
        meetingId: meeting === NO_MEETING ? null : meeting,
      }),
    onSuccess: ({ id }) => {
      qc.invalidateQueries({ queryKey: orpc.sets.key() });
      onOpenChange(false);
      navigate({ to: `/songbook/sets/${id}` });
    },
    onError: (e) => toast(e.message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="New set">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <div>
            <Label htmlFor="set-title">Title</Label>
            <Input id="set-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          {available.length > 0 ? (
            <div>
              <Label>Link to a meeting</Label>
              <Select
                value={meeting}
                onValueChange={setMeeting}
                options={[
                  { value: NO_MEETING, label: 'No meeting' },
                  ...available.map((m) => ({
                    value: m.id,
                    label: `${m.title ?? 'Meeting'} · ${m.startsAt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}`,
                  })),
                ]}
                aria-label="Meeting"
              />
            </div>
          ) : null}
          {meeting === NO_MEETING ? (
            <div>
              <Label htmlFor="set-date">Date (optional)</Label>
              <Input id="set-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              <p className="mt-1 text-[13px] text-muted-foreground">A published set leaves the house church page the day after its date.</p>
            </div>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={create.isPending}>
              Create set
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ---------------- one set ---------------- */

interface Item {
  uid: string;
  songId: string;
  title: string;
  artist: string | null;
  defaultKey: string | null;
  key: string | null;
  note: string;
  body: string;
  copyright: string | null;
  ccliSongNo: string | null;
  unavailable?: boolean;
}

let uidN = 0;
const uid = () => `i${++uidN}`;

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export function SetPage() {
  const { setId } = useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { can } = useCan();
  const q = useQuery(orpc.sets.get.queryOptions({ input: { id: setId ?? '' } }));
  const meetings = useQuery({ ...orpc.sets.meetings.queryOptions(), enabled: can('songbook.sets') });
  const footerFor = useFooter();
  const [items, setItems] = useState<Item[]>([]);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>('idle');
  const [adding, setAdding] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const usage = useQuery({ ...orpc.songs.list.queryOptions({ input: { q: '', scope: 'all' } }), staleTime: 60_000 });
  const lastKey = useMemo(() => new Map((usage.data ?? []).map((s) => [s.id, s.lastKey])), [usage.data]);

  // load the items once per set; after that the local list is the source (autosaved)
  useEffect(() => {
    if (q.data && loadedFor !== q.data.id) {
      setLoadedFor(q.data.id);
      setItems(
        q.data.items.map((i) => ({
          uid: uid(),
          songId: i.songId,
          title: i.title,
          artist: i.artist,
          defaultKey: i.defaultKey,
          key: i.key,
          note: i.note ?? '',
          body: i.body,
          copyright: i.copyright,
          ccliSongNo: i.ccliSongNo,
          unavailable: i.unavailable,
        })),
      );
    }
  }, [q.data, loadedFor]);

  const patch = useMutation({
    mutationFn: (p: { title?: string; forDate?: string | null; meetingId?: string | null; published?: boolean }) =>
      client.sets.update({ id: setId ?? '', ...p }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: orpc.sets.key() });
    },
    onError: (e) => toast(e.message),
  });

  const persist = (next: Item[]) => {
    setItems(next);
    setSave('saving');
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try {
        await client.sets.setItems({ id: setId ?? '', items: next.map((i) => ({ songId: i.songId, key: i.key, note: i.note || null })) });
        setSave('saved');
        qc.invalidateQueries({ queryKey: orpc.sets.list.key() });
        qc.invalidateQueries({ queryKey: orpc.songs.list.key() });
      } catch (e) {
        setSave('error');
        toast((e as Error).message || 'Could not save the set');
      }
    }, 500);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  const remove = useMutation({
    mutationFn: () => client.sets.delete({ id: setId ?? '' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: orpc.sets.key() });
      toast('Set deleted');
      navigate({ to: '/songbook/sets' });
    },
  });

  const [title, setTitle] = useState('');
  useEffect(() => setTitle(q.data?.title ?? ''), [q.data?.title]);

  const shareItems = useMemo(
    () =>
      items.map((i) => ({
        id: i.uid,
        title: i.title,
        artist: i.artist,
        body: i.body,
        defaultKey: i.defaultKey,
        key: i.key,
        footer: footerFor(i),
      })),
    [items, footerFor],
  );

  if (q.isPending) return <p className="text-muted-foreground">Loading…</p>;
  if (q.isError || !q.data)
    return (
      <EmptyState
        text="This set is not available."
        action={
          <Link to="/songbook/sets">
            <Button variant="outline">Back to sets</Button>
          </Link>
        }
      />
    );
  const set = q.data;
  const edit = set.canEdit;
  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    const next = [...items];
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it!);
    persist(next);
  };
  const linked = (meetings.data ?? []).find((m) => m.id === set.meetingId);
  const freeMeetings = (meetings.data ?? []).filter((m) => !m.setId || m.id === set.meetingId);

  return (
    <>
      <Link
        to="/songbook/sets"
        className="mb-3 inline-flex min-h-[44px] items-center gap-1 text-[14px] text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" /> Sets
      </Link>
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          {edit ? (
            <Input
              aria-label="Set title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => title.trim() && title.trim() !== set.title && patch.mutate({ title: title.trim() })}
              className="h-11 border-transparent px-0 text-[24px] font-semibold shadow-none hover:border-border focus:px-3"
            />
          ) : (
            <h1 className="text-[24px] leading-[30px]">{set.title}</h1>
          )}
          <p className="mt-1 text-muted-foreground">
            {set.forDate ? longDay(set.forDate) : 'No date'} · {items.length} {items.length === 1 ? 'song' : 'songs'}
            {edit ? (
              <span className="ml-2" aria-live="polite">
                {save === 'saving' ? 'Saving…' : save === 'saved' ? 'Saved' : save === 'error' ? 'Not saved' : ''}
              </span>
            ) : null}
          </p>
        </div>
        <div className="flex gap-2">
          <Link to={`/songbook/sets/${set.id}/play`} className="flex-1 sm:flex-none">
            <Button className="w-full" disabled={items.length === 0}>
              <Play /> Open songs
            </Button>
          </Link>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon" aria-label="More">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem disabled={items.length === 0} onSelect={() => setSharing(true)}>
                <Share2 className="mr-2 size-4" /> Share as image
              </DropdownMenuItem>
              {edit ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => remove.mutate()}>
                    <Trash2 className="mr-2 size-4" /> Delete set
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {edit ? (
        <div className="mb-5 grid gap-4 rounded-lg border bg-card p-4 sm:grid-cols-2">
          <label className="flex items-start gap-3 sm:col-span-2">
            <Switch
              checked={set.published}
              onCheckedChange={(v) => patch.mutate({ published: v })}
              aria-label="Publish to the house church page"
            />
            <span>
              <span className="block font-medium">Publish to the house church page</span>
              <span className="text-[13px] text-muted-foreground">
                Adds a Songs button to this week on the page.{' '}
                {set.meetingId
                  ? 'It goes away when the meeting ends.'
                  : set.forDate
                    ? 'It goes away the day after the set date.'
                    : 'Add a date or a meeting and it goes away on its own.'}
              </span>
            </span>
          </label>
          {!linked ? (
            <div>
              <Label htmlFor="set-date">Date</Label>
              <Input
                id="set-date"
                type="date"
                value={set.forDate ?? ''}
                onChange={(e) => patch.mutate({ forDate: e.target.value || null })}
              />
            </div>
          ) : null}
          {freeMeetings.length > 0 ? (
            <div>
              <Label>Meeting</Label>
              <Select
                value={set.meetingId ?? NO_MEETING}
                onValueChange={(v) => patch.mutate({ meetingId: v === NO_MEETING ? null : v })}
                options={[
                  { value: NO_MEETING, label: 'No meeting' },
                  ...freeMeetings.map((m) => ({
                    value: m.id,
                    label: `${m.title ?? 'Meeting'} · ${m.startsAt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}`,
                  })),
                ]}
                aria-label="Meeting"
              />
              {linked ? <p className="mt-1 text-[13px] text-muted-foreground">The set's date comes from the meeting.</p> : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {items.length === 0 ? (
        <EmptyState
          icon={ListMusic}
          text="No songs in this set yet."
          action={
            edit ? (
              <Button onClick={() => setAdding(true)}>
                <Plus /> Add songs
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ol className="flex flex-col gap-2">
          {items.map((it, i) => (
            <li
              key={it.uid}
              draggable={edit}
              onDragStart={() => setDragFrom(i)}
              onDragOver={(e) => edit && e.preventDefault()}
              onDrop={() => {
                if (dragFrom !== null) move(dragFrom, i);
                setDragFrom(null);
              }}
              onDragEnd={() => setDragFrom(null)}
              className={cn('rounded-lg border bg-card p-3', dragFrom === i && 'opacity-50')}
            >
              <div className="flex items-center gap-2">
                {edit ? <GripVertical className="hidden size-5 shrink-0 cursor-grab text-muted-foreground sm:block" aria-hidden /> : null}
                <span className="w-6 shrink-0 text-center text-[15px] text-muted-foreground tabular-nums">{i + 1}</span>
                <Link to={`/songbook/songs/${it.songId}`} className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{it.title}</span>
                  {it.unavailable ? (
                    <span className="block text-[13px] text-destructive">No longer available. Remove it from the set.</span>
                  ) : null}
                  {it.artist && !it.unavailable ? (
                    <span className="block truncate text-[13px] text-muted-foreground">{it.artist}</span>
                  ) : null}
                </Link>
                {edit ? (
                  <>
                    <Select
                      value={it.key ?? it.defaultKey ?? 'C'}
                      onValueChange={(v) => persist(items.map((x) => (x.uid === it.uid ? { ...x, key: v } : x)))}
                      options={KEY_OPTIONS}
                      className="h-9 w-[84px]"
                      aria-label={`Key for ${it.title}`}
                    />
                    <div className="flex">
                      <Button variant="ghost" size="icon" aria-label="Move up" disabled={i === 0} onClick={() => move(i, i - 1)}>
                        <ArrowUp />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Move down"
                        disabled={i === items.length - 1}
                        onClick={() => move(i, i + 1)}
                      >
                        <ArrowDown />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${it.title}`}
                        onClick={() => persist(items.filter((x) => x.uid !== it.uid))}
                      >
                        <X />
                      </Button>
                    </div>
                  </>
                ) : (
                  <Badge hue="violet">{it.key ?? it.defaultKey ?? ''}</Badge>
                )}
              </div>
              {edit ? (
                <Input
                  className="mt-2 h-9"
                  value={it.note}
                  maxLength={200}
                  placeholder="Note, like “chorus twice”"
                  aria-label={`Note for ${it.title}`}
                  onChange={(e) => persist(items.map((x) => (x.uid === it.uid ? { ...x, note: e.target.value } : x)))}
                />
              ) : it.note ? (
                <p className="mt-1 pl-8 text-[14px] text-muted-foreground">{it.note}</p>
              ) : null}
            </li>
          ))}
        </ol>
      )}
      {edit && items.length > 0 ? (
        <Button variant="outline" className="mt-3" onClick={() => setAdding(true)}>
          <Plus /> Add songs
        </Button>
      ) : null}

      <AddSongs
        open={adding}
        onOpenChange={setAdding}
        inSet={new Set(items.map((i) => i.songId))}
        onAdd={(rows) =>
          persist([
            ...items,
            ...rows.map((r) => ({
              uid: uid(),
              songId: r.id,
              title: r.title,
              artist: r.artist,
              defaultKey: r.defaultKey,
              key: lastKey.get(r.id) ?? r.defaultKey ?? null,
              note: '',
              body: r.body ?? '',
              copyright: r.copyright,
              ccliSongNo: r.ccliSongNo,
            })),
          ])
        }
      />
      <ShareSheet
        open={sharing}
        onOpenChange={setSharing}
        items={shareItems}
        name={set.title}
        defaultMode="lyrics"
        ready={footerFor.ready}
      />
    </>
  );
}

/* ---------------- add songs ---------------- */

type Row = {
  id: string;
  title: string;
  artist: string | null;
  defaultKey: string | null;
  ccliSongNo: string | null;
  copyright: string | null;
  body?: string;
};

function AddSongs(props: { open: boolean; onOpenChange: (o: boolean) => void; inSet: Set<string>; onAdd: (rows: Row[]) => void }) {
  const [q, setQ] = useState('');
  const [dq, setDq] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => {
    const t = setTimeout(() => setDq(q), 250);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    if (props.open) {
      setQ('');
      setPicked([]);
    }
  }, [props.open]);
  const list = useQuery({
    ...orpc.songs.list.queryOptions({ input: { q: dq, scope: 'all' } }),
    enabled: props.open,
    placeholderData: (p) => p,
  });

  const add = async () => {
    const rows: Row[] = [];
    for (const id of picked) {
      const s = list.data?.find((x) => x.id === id);
      if (!s) continue;
      const full = await client.songs.get({ id });
      rows.push({
        id,
        title: s.title,
        artist: s.artist,
        defaultKey: s.defaultKey,
        ccliSongNo: s.ccliSongNo,
        copyright: full.copyright,
        body: full.body,
      });
    }
    props.onAdd(rows);
    props.onOpenChange(false);
  };

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent
        title="Add songs"
        description="Select the songs for this set."
        footer={
          <Button disabled={picked.length === 0} onClick={add}>
            Add {picked.length || ''} {picked.length === 1 ? 'song' : 'songs'}
          </Button>
        }
      >
        <div className="relative mb-3">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search songs"
            aria-label="Search songs"
            className="pl-9"
          />
        </div>
        <ul className="divide-y rounded-lg border">
          {list.data?.map((s) => {
            const inSet = props.inSet.has(s.id);
            const on = picked.includes(s.id);
            return (
              <li key={s.id}>
                <label className={cn('flex min-h-[56px] cursor-pointer items-center gap-3 px-3 py-2', inSet && 'opacity-50')}>
                  <Checkbox
                    checked={on || inSet}
                    disabled={inSet}
                    onCheckedChange={(v) => setPicked((p) => (v ? [...p, s.id] : p.filter((x) => x !== s.id)))}
                    aria-label={s.title}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{s.title}</span>
                    <span className="block truncate text-[13px] text-muted-foreground">
                      {[s.artist, s.lastSung ? `Last sung ${shortDay(s.lastSung)}` : 'Not sung yet'].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  {inSet ? (
                    <span className="text-[13px] text-muted-foreground">In set</span>
                  ) : s.defaultKey ? (
                    <Badge hue="violet">{s.lastKey ?? s.defaultKey}</Badge>
                  ) : null}
                </label>
              </li>
            );
          })}
        </ul>
        {list.data?.length === 0 ? <p className="mt-3 text-muted-foreground">No songs match.</p> : null}
      </SheetContent>
    </Sheet>
  );
}
