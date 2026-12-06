import { type ReactNode, createContext, useContext } from 'react';

/**
 * Where "Report a problem" and "Send an idea" go. The feedback work provides these through `<FeedbackHandlersProvider>`;
 * until then no handler is registered and the Help sheet hides those two links.
 */
export interface FeedbackHandlers {
  reportProblem?: () => void;
  sendIdea?: () => void;
}

const FeedbackContext = createContext<FeedbackHandlers>({});

export function FeedbackHandlersProvider(props: { handlers: FeedbackHandlers; children: ReactNode }) {
  return <FeedbackContext.Provider value={props.handlers}>{props.children}</FeedbackContext.Provider>;
}

export const useFeedbackHandlers = () => useContext(FeedbackContext);
