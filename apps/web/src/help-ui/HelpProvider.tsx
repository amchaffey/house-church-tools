import { useQuery } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import helpIndex from 'virtual:help-index';
import { kernel } from '../lib.ts';
import { HelpSheet } from './HelpSheet.tsx';
import { type HelpIndexEntry, type HelpViewer, SIGNED_OUT, pickArticle, visibleArticles } from './model.ts';

interface HelpValue {
  /** Articles this viewer may see (tool visible, permission held, audience). */
  articles: HelpIndexEntry[];
  viewer: HelpViewer;
  /** The article that fits the screen the viewer is on. */
  current: HelpIndexEntry | undefined;
  open: boolean;
  openHelp: (articleId?: string) => void;
  closeHelp: () => void;
}

const HelpContext = createContext<HelpValue | null>(null);

export function useHelp() {
  const v = useContext(HelpContext);
  if (!v) throw new Error('useHelp needs <HelpProvider>');
  return v;
}

/** True when a key press is going into something the person is typing in. */
export function isTypingTarget(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
}

/** The viewer's help rights. The `me` query is the one the signed-in shell uses, so this adds no request there. */
export function HelpProvider(props: { children: ReactNode }) {
  const me = useQuery({ queryKey: ['me'], queryFn: () => kernel.me(), retry: false });
  const viewer: HelpViewer = useMemo(
    () => (me.data ? { signedIn: true, modules: me.data.modules.map((m) => m.id), grants: me.data.grants } : SIGNED_OUT),
    [me.data],
  );
  const articles = useMemo(() => visibleArticles(helpIndex, viewer), [viewer]);
  const pattern = useRouterState({
    select: (s): string => String(s.matches[s.matches.length - 1]?.fullPath ?? s.location.pathname),
  });
  const current = useMemo(() => pickArticle(articles, pattern), [articles, pattern]);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState<string | undefined>();
  const openHelp = useCallback((id?: string) => {
    setPinned(id);
    setOpen(true);
  }, []);
  const closeHelp = useCallback(() => setOpen(false), []);

  // `?` opens help when focus isn't in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
      e.preventDefault();
      setPinned(undefined);
      setOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const value = useMemo(
    () => ({ articles, viewer, current, open, openHelp, closeHelp }),
    [articles, viewer, current, open, openHelp, closeHelp],
  );
  return (
    <HelpContext.Provider value={value}>
      {props.children}
      <HelpSheet pinnedId={pinned} onShow={setPinned} />
    </HelpContext.Provider>
  );
}
