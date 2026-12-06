import { useQuery } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import { type ReactNode, createContext, lazy, Suspense, useCallback, useContext, useMemo, useState } from 'react';
import { FeedbackHandlersProvider } from '../help-ui/feedback.tsx';
import { kernel } from '../lib.ts';
import type { FeedbackKind } from './context.ts';

const FeedbackDialog = lazy(() => import('./FeedbackDialog.tsx'));

interface FeedbackValue {
  /** True for a signed-in member of a house church: the only people who can report. */
  canReport: boolean;
  openFeedback: (kind?: FeedbackKind) => void;
}
const Ctx = createContext<FeedbackValue>({ canReport: false, openFeedback: () => {} });
export const useFeedback = () => useContext(Ctx);

/** Owns the report dialog, and hands the Help sheet its "Report a problem" and "Send an idea" links (only for people who may report). */
export function FeedbackProvider(props: { children: ReactNode }) {
  const me = useQuery({ queryKey: ['me'], queryFn: () => kernel.me(), retry: false });
  const canReport = !!me.data?.user.communityId;
  const [kind, setKind] = useState<FeedbackKind | null>(null);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const pattern = useRouterState({ select: (s): string => String(s.matches[s.matches.length - 1]?.fullPath ?? s.location.pathname) });
  const openFeedback = useCallback((k: FeedbackKind = 'bug') => setKind(k), []);
  const value = useMemo(() => ({ canReport, openFeedback }), [canReport, openFeedback]);
  const handlers = useMemo(
    () => (canReport ? { reportProblem: () => openFeedback('bug'), sendIdea: () => openFeedback('idea') } : {}),
    [canReport, openFeedback],
  );
  return (
    <Ctx.Provider value={value}>
      <FeedbackHandlersProvider handlers={handlers}>{props.children}</FeedbackHandlersProvider>
      {kind && canReport ? (
        <Suspense fallback={null}>
          <FeedbackDialog
            initialKind={kind}
            firstName={me.data?.user.name.split(' ')[0] ?? ''}
            pathname={pathname}
            pattern={pattern}
            onClose={() => setKind(null)}
          />
        </Suspense>
      ) : null}
    </Ctx.Provider>
  );
}
