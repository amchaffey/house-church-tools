import { setClientErrorSink } from '@hct/kernel-sdk/client';

/** The last few things that went wrong in this browser tab, kept so a problem report can include them. Messages and names only, never request bodies. */
export interface RecentError {
  message: string;
  procedure?: string;
  status?: number;
  at: string;
}

const MAX = 5;
const buffer: RecentError[] = [];

export function recordError(e: Omit<RecentError, 'at'>) {
  // A failed report must not fill the buffer of the next one.
  if (e.procedure === 'kernel.feedback.submit') return;
  // Being signed out is normal, not a problem worth reporting.
  if (e.procedure === 'kernel.me' && e.status === 401) return;
  buffer.push({ ...e, message: e.message.slice(0, 300), at: new Date().toISOString() });
  if (buffer.length > MAX) buffer.shift();
}

export const recentErrors = (): RecentError[] => buffer.slice();
export const clearRecentErrors = () => {
  buffer.length = 0;
};

let installed = false;
/** Starts listening for script errors, unhandled promise rejections and failed API calls. Safe to call twice. */
export function installErrorCapture() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (ev) => {
    recordError({ message: ev.message || String(ev.error ?? 'Script error') });
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const r = ev.reason as { message?: unknown } | undefined;
    recordError({ message: String(r?.message ?? ev.reason ?? 'Unhandled rejection') });
  });
  setClientErrorSink((e) => recordError(e));
}
