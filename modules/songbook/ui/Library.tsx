import { Link, useCan } from '@hct/kernel-sdk/client';
import { Badge, Button, EmptyState, Input, PageHeader, cn } from '@hct/ui';
import { BookOpen, Globe, Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { shortDay } from './lib.ts';
import { SongEditor } from './SongEditor.tsx';
import { useSongSearch } from './songSearch.ts';

const SCOPES = [
  { v: 'all', label: 'All' },
  { v: 'ours', label: 'Our house church' },
  { v: 'shared', label: 'Shared' },
] as const;

export function Library() {
  const { can } = useCan();
  const [q, setQ] = useState('');
  const [scope, setScope] = useState<'all' | 'ours' | 'shared'>('all');
  const [adding, setAdding] = useState(false);
  const list = useSongSearch(q, scope);
  const songs = list.songs;

  return (
    <>
      <PageHeader
        title="Songs"
        description="Search by title, artist or any line of the lyrics."
        action={
          can('songbook.add') ? (
            <Button onClick={() => setAdding(true)}>
              <Plus /> Add song
            </Button>
          ) : undefined
        }
      />
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search songs"
          aria-label="Search songs"
          className="pl-9"
        />
      </div>
      <div className="mb-4 flex flex-wrap gap-2" role="radiogroup" aria-label="Show">
        {SCOPES.map((s) => (
          <button
            key={s.v}
            type="button"
            role="radio"
            aria-checked={scope === s.v}
            onClick={() => setScope(s.v)}
            className={cn(
              'min-h-9 rounded-full border px-3.5 text-[14px]',
              scope === s.v
                ? 'border-transparent bg-hue-violet-tint font-medium text-hue-violet'
                : 'bg-card text-muted-foreground hover:bg-muted',
            )}
          >
            {s.label}
          </button>
        ))}
      </div>
      {list.isPending ? <p className="text-muted-foreground">Loading…</p> : null}
      {songs && songs.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          text={list.searching ? 'No songs match that search.' : scope === 'shared' ? 'No shared songs yet.' : 'No songs yet.'}
          action={
            can('songbook.add') && !list.searching ? (
              <Button onClick={() => setAdding(true)}>
                <Plus /> Add the first song
              </Button>
            ) : undefined
          }
        />
      ) : null}
      {songs && songs.length > 0 ? (
        <ul className="divide-y overflow-hidden rounded-lg border bg-card">
          {songs.map((s) => (
            <li key={s.id}>
              <Link to={`/songbook/songs/${s.id}`} className="flex min-h-[60px] items-center gap-3 px-4 py-2.5 hover:bg-muted/60">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium">{s.title}</span>
                    {s.shared ? <Globe className="size-3.5 shrink-0 text-hue-violet" aria-label="Shared with all house churches" /> : null}
                  </div>
                  <div className="truncate text-[13px] text-muted-foreground">
                    {[s.artist, s.lastSung ? `Last sung ${shortDay(s.lastSung)}` : null].filter(Boolean).join(' · ')}
                  </div>
                </div>
                {s.defaultKey ? <Badge hue="violet">{s.defaultKey}</Badge> : null}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {can('songbook.add') ? <SongEditor open={adding} onOpenChange={setAdding} /> : null}
    </>
  );
}
