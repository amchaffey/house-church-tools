/**
 * Failed API calls, reported to whoever listens (the shell keeps the last few for problem reports).
 * Only the call's name, the HTTP status and the error message: never what was sent or received.
 */
export interface ClientCallError {
  message: string;
  procedure: string;
  status?: number;
}

let sink: ((e: ClientCallError) => void) | null = null;
export const setClientErrorSink = (fn: ((e: ClientCallError) => void) | null) => {
  sink = fn;
};

/** An oRPC client interceptor: lets the call fail as usual, and tells the sink first. */
export const clientErrorInterceptor =
  (prefix = '') =>
  async (opts: { path: readonly string[]; next: () => Promise<unknown> }) => {
    try {
      return await opts.next();
    } catch (e) {
      const err = e as { message?: unknown; status?: unknown };
      sink?.({
        procedure: [prefix, ...opts.path].filter(Boolean).join('.'),
        message: String(err?.message ?? e).slice(0, 300),
        ...(typeof err?.status === 'number' ? { status: err.status } : {}),
      });
      throw e;
    }
  };
