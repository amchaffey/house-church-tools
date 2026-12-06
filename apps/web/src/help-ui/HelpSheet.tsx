import { Sheet, SheetContent, UiLink } from '@hct/ui';
import { useRouter, useRouterState } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { ArticleBody } from './articles.tsx';
import { useFeedbackHandlers } from './feedback.tsx';
import { useHelp } from './HelpProvider.tsx';
import { SearchBox, SearchResults } from './HelpSearch.tsx';
import { related } from './model.ts';

/** Right-hand sheet (bottom sheet on phones): the article for this screen, related articles, search, and a way to report problems. */
export function HelpSheet(props: { pinnedId: string | undefined; onShow: (id: string | undefined) => void }) {
  const { open, closeHelp, articles, current } = useHelp();
  const router = useRouter();
  const feedback = useFeedbackHandlers();
  const [query, setQuery] = useState('');
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { onShow } = props;

  // Going to another screen shows that screen's help again.
  useEffect(() => onShow(undefined), [pathname]);
  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const shown = (props.pinnedId ? articles.find((a) => a.id === props.pinnedId) : undefined) ?? current;
  const others = shown ? related(articles, shown) : [];
  const searching = query.trim().length > 0;
  const hasFeedback = feedback.reportProblem || feedback.sendIdea;

  const showArticle = (id: string) => {
    setQuery('');
    onShow(id);
  };
  const goTo = (href: string) => {
    closeHelp();
    router.history.push(href);
  };

  return (
    <Sheet open={open} onOpenChange={(o) => !o && closeHelp()}>
      <SheetContent
        title="Help"
        bottomOnPhone
        className="sm:max-w-[440px]"
        footer={
          <div className="flex w-full flex-col gap-1 text-[13px] text-muted-foreground">
            <UiLink to="/help" onClick={closeHelp} className="font-medium text-primary hover:underline">
              All help
            </UiLink>
            {hasFeedback ? (
              <p>
                Something not working?{' '}
                {feedback.reportProblem ? (
                  <button
                    type="button"
                    onClick={() => {
                      closeHelp();
                      feedback.reportProblem?.();
                    }}
                    className="font-medium text-primary hover:underline"
                  >
                    Report a problem
                  </button>
                ) : null}
                {feedback.reportProblem && feedback.sendIdea ? ' · ' : null}
                {feedback.sendIdea ? (
                  <button
                    type="button"
                    onClick={() => {
                      closeHelp();
                      feedback.sendIdea?.();
                    }}
                    className="font-medium text-primary hover:underline"
                  >
                    Send an idea
                  </button>
                ) : null}
              </p>
            ) : null}
          </div>
        }
      >
        <div className="grid gap-5">
          <SearchBox value={query} onChange={setQuery} />
          {searching ? (
            <SearchResults articles={articles} query={query} onPick={(e) => showArticle(e.id)} />
          ) : shown ? (
            <>
              {props.pinnedId && current && current.id !== shown.id ? (
                <button
                  type="button"
                  onClick={() => onShow(undefined)}
                  className="justify-self-start text-[13px] font-medium text-primary hover:underline"
                >
                  Back to help for this screen
                </button>
              ) : null}
              <ArticleBody entry={shown} onHelpLink={showArticle} onLink={goTo} />
              {others.length > 0 ? (
                <section aria-labelledby="help-related">
                  <h2 id="help-related" className="mb-2 text-[13px] font-semibold tracking-wide text-muted-foreground uppercase">
                    Related
                  </h2>
                  <ul className="grid gap-1">
                    {others.map((a) => (
                      <li key={a.id}>
                        <button type="button" onClick={() => showArticle(a.id)} className="w-full rounded-md p-2 text-left hover:bg-muted">
                          <span className="block font-medium">{a.title}</span>
                          <span className="block text-[13px] text-muted-foreground">{a.summary}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </>
          ) : (
            <p className="text-muted-foreground">There is no help for this screen yet.</p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
