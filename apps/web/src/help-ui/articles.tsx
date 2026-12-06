import { useQuery } from '@tanstack/react-query';
import { type MouseEvent, useMemo } from 'react';
import { moduleUis } from '../modules.ts';
import type { HelpIndexEntry } from './model.ts';

// The shell's own articles (apps/web/src/help). One lazy chunk each. Tools register theirs in `defineModuleUi({ help })`.
const shellHelp = import.meta.glob<{ html: string }>('../help/*.md', { import: 'default' });

export function loadArticle(e: HelpIndexEntry): Promise<{ html: string }> {
  const loader =
    e.module === 'shell' ? shellHelp[`../help/${e.slug}.md`] : moduleUis.find((m) => m.id === e.module)?.ui.help?.[`./help/${e.slug}.md`];
  return loader ? loader() : Promise.reject(new Error(`No help article ${e.id}`));
}

/** The icon, hue and name of the tool an article belongs to. */
export function toolOf(e: { module: string }) {
  return moduleUis.find((m) => m.id === e.module)?.ui.tile;
}

/**
 * One article's body. Links to other help (`/help/...`) are handed to `onHelpLink` so the sheet can swap articles in place;
 * other in-app links go to `onLink`.
 */
export function ArticleBody(props: { entry: HelpIndexEntry; onHelpLink: (id: string) => void; onLink: (href: string) => void }) {
  const q = useQuery({
    queryKey: ['help-article', props.entry.id],
    queryFn: () => loadArticle(props.entry),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const html = useMemo(() => ({ __html: q.data?.html ?? '' }), [q.data]);
  const onClick = (ev: MouseEvent) => {
    const a = (ev.target as HTMLElement).closest('a');
    const href = a?.getAttribute('href');
    if (!a || !href || ev.metaKey || ev.ctrlKey || a.target === '_blank') return;
    const m = /^\/help\/([a-z0-9-]+\/[a-z0-9-]+)/.exec(href);
    if (m) {
      ev.preventDefault();
      props.onHelpLink(m[1] as string);
    } else if (href.startsWith('/')) {
      ev.preventDefault();
      props.onLink(href);
    }
  };
  if (q.isError) return <p className="text-muted-foreground">This article could not load. Check your connection and try again.</p>;
  if (q.isPending) return <div role="status" aria-label="Loading" className="h-32 animate-pulse rounded-lg bg-muted" />;
  return (
    <div>
      <h1 className="mb-1 text-[22px] leading-tight font-semibold">{props.entry.title}</h1>
      {/* The HTML was rendered and sanitized at build time from files in this repo; no user text reaches it. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents lint/security/noDangerouslySetInnerHtml: build-time HTML; clicks only intercept links inside, which keep their own keyboard behavior */}
      <div className="help-prose" onClick={onClick} dangerouslySetInnerHTML={html} />
    </div>
  );
}
