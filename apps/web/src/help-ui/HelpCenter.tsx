import { ThemeToggle, ToolIcon } from '@hct/ui';
import { Link, useNavigate, useParams, useRouter } from '@tanstack/react-router';
import { ArrowLeft, BookOpen } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { ArticleBody, toolOf } from './articles.tsx';
import { useHelp } from './HelpProvider.tsx';
import { ArticleIcon, SearchBox, SearchResults } from './HelpSearch.tsx';
import { type HelpIndexEntry, byOrder, related } from './model.ts';
import { moduleUis } from '../modules.ts';

function Frame(props: { title: string; children: ReactNode }) {
  const router = useRouter();
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 flex h-14 items-center gap-3 border-b bg-card px-3">
        <button
          type="button"
          aria-label="Back"
          onClick={() => (router.history.length > 1 ? router.history.back() : router.navigate({ to: '/' }))}
          className="grid size-9 place-items-center rounded-lg hover:bg-muted"
        >
          <ArrowLeft className="size-5" />
        </button>
        <ToolIcon hue="stone" icon={BookOpen} size={32} />
        <h1 className="min-w-0 flex-1 truncate text-[17px] font-semibold">{props.title}</h1>
        <ThemeToggle />
      </header>
      <main className="mx-auto w-full max-w-[720px] px-4 py-6">{props.children}</main>
    </div>
  );
}

function ArticleList(props: { entries: HelpIndexEntry[] }) {
  return (
    <ul className="grid gap-1">
      {props.entries.map((a) => (
        <li key={a.id}>
          <Link
            to="/help/$module/$slug"
            params={{ module: a.module, slug: a.slug }}
            className="flex items-start gap-3 rounded-md p-2 hover:bg-muted"
          >
            <ArticleIcon entry={a} size={32} />
            <span className="min-w-0">
              <span className="block font-medium">{a.title}</span>
              <span className="block text-[13px] text-muted-foreground">{a.summary}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** `/help`: search, then Getting started, one section per tool the viewer can open, and Your account. */
export function HelpCenter() {
  const { articles } = useHelp();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const sections = useMemo(() => {
    const shell = (s: string) => articles.filter((a) => a.module === 'shell' && (a.section ?? 'getting-started') === s).sort(byOrder);
    const tools = moduleUis.flatMap((m) => {
      const list = articles.filter((a) => a.module === m.id).sort(byOrder);
      return list.length ? [{ id: m.id, tile: m.ui.tile, list }] : [];
    });
    return { start: shell('getting-started'), account: shell('account'), tools };
  }, [articles]);

  return (
    <Frame title="Help">
      <div className="grid gap-8">
        <SearchBox value={query} onChange={setQuery} />
        {query.trim() ? (
          <SearchResults
            articles={articles}
            query={query}
            onPick={(e) => navigate({ to: '/help/$module/$slug', params: { module: e.module, slug: e.slug } })}
          />
        ) : (
          <>
            {sections.start.length ? (
              <section>
                <h2 className="mb-2 text-[18px] font-semibold">Getting started</h2>
                <ArticleList entries={sections.start} />
              </section>
            ) : null}
            {sections.tools.map((s) => (
              <section key={s.id}>
                <h2 className="mb-2 flex items-center gap-2 text-[18px] font-semibold">
                  <ToolIcon hue={s.tile.hue} icon={s.tile.icon} size={28} />
                  {s.tile.label}
                </h2>
                <ArticleList entries={s.list} />
              </section>
            ))}
            {sections.account.length ? (
              <section>
                <h2 className="mb-2 text-[18px] font-semibold">Your account</h2>
                <ArticleList entries={sections.account} />
              </section>
            ) : null}
            {articles.length === 0 ? <p className="text-muted-foreground">There is no help to show yet.</p> : null}
          </>
        )}
      </div>
    </Frame>
  );
}

/** `/help/<module>/<slug>`. */
export function HelpArticlePage() {
  const { module, slug } = useParams({ strict: false }) as { module: string; slug: string };
  const { articles } = useHelp();
  const navigate = useNavigate();
  const entry = articles.find((a) => a.id === `${module}/${slug}`);
  const tile = entry ? toolOf(entry) : undefined;
  if (!entry)
    return (
      <Frame title="Help">
        <p className="mb-3">This help article is not available.</p>
        <Link to="/help" className="font-medium text-primary hover:underline">
          All help
        </Link>
      </Frame>
    );
  const others = related(articles, entry);
  return (
    <Frame title={tile?.label ?? 'Help'}>
      <div className="grid gap-8">
        <ArticleBody
          entry={entry}
          onHelpLink={(id) => {
            const [m, s] = id.split('/') as [string, string];
            navigate({ to: '/help/$module/$slug', params: { module: m, slug: s } });
          }}
          onLink={(href) => navigate({ to: href })}
        />
        {others.length ? (
          <section>
            <h2 className="mb-2 text-[13px] font-semibold tracking-wide text-muted-foreground uppercase">
              More about {tile?.label ?? 'this'}
            </h2>
            <ArticleList entries={others} />
          </section>
        ) : null}
        <Link to="/help" className="font-medium text-primary hover:underline">
          All help
        </Link>
      </div>
    </Frame>
  );
}
