import { ToolIcon } from '@hct/ui';
import { Search } from 'lucide-react';
import { BookOpen } from 'lucide-react';
import { useMemo } from 'react';
import { toolOf } from './articles.tsx';
import type { HelpIndexEntry } from './model.ts';
import { buildSearch, snippet } from './search.ts';

export function SearchBox(props: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="relative block">
      <span className="sr-only">Search help</span>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <input
        type="search"
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        placeholder="Search help"
        className="h-10 w-full rounded-md border bg-card pr-3 pl-9 text-base text-foreground placeholder:text-muted-foreground"
      />
    </label>
  );
}

/** The tool's icon and hue, or a book for the shell's own articles. */
export function ArticleIcon(props: { entry: HelpIndexEntry; size?: number }) {
  const tile = toolOf(props.entry);
  return <ToolIcon hue={tile?.hue ?? 'stone'} icon={tile?.icon ?? BookOpen} size={props.size ?? 32} />;
}

/** Results for `query` among `articles` (already limited to what the viewer may see). */
export function SearchResults(props: { articles: HelpIndexEntry[]; query: string; onPick: (e: HelpIndexEntry) => void }) {
  const search = useMemo(() => buildSearch(props.articles), [props.articles]);
  const hits = useMemo(() => search(props.query), [search, props.query]);
  if (hits.length === 0)
    return <p className="py-6 text-center text-muted-foreground">No help matches "{props.query.trim()}". Try fewer or different words.</p>;
  return (
    <ul className="grid gap-1" aria-label="Search results">
      {hits.slice(0, 12).map(({ entry, terms }) => (
        <li key={entry.id}>
          <button
            type="button"
            onClick={() => props.onPick(entry)}
            className="flex w-full items-start gap-3 rounded-md p-2 text-left hover:bg-muted"
          >
            <ArticleIcon entry={entry} />
            <span className="min-w-0">
              <span className="block font-medium">{entry.title}</span>
              <span className="block text-[13px] text-muted-foreground">
                {snippet(entry, terms).map((p, i) =>
                  p.mark ? (
                    <mark key={i} className="rounded-sm bg-accent px-0.5 text-foreground">
                      {p.text}
                    </mark>
                  ) : (
                    <span key={i}>{p.text}</span>
                  ),
                )}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
