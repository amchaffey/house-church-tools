import { useQuery } from '@hct/kernel-sdk/client';
import { useCallback, useEffect, useState } from 'react';
import { footerLines } from '../shared/index.ts';
import { orpc } from './api.ts';

/* ---------------- per-device storage (never required to work) ---------------- */

export function readStore(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
export function writeStore(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* private window or blocked storage: the setting just is not remembered */
  }
}

export function useStored<T extends string>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => (readStore(key) as T | null) ?? initial);
  const set = useCallback(
    (next: T) => {
      setV(next);
      writeStore(key, next);
    },
    [key],
  );
  return [v, set];
}

/** Lyric text size in px, remembered on this device. A-/A+ steps through these. */
export const FONT_SIZES = [16, 18, 20, 22, 24, 28, 32];
export function useFontSize(): [number, (dir: -1 | 1) => void] {
  const [size, setSize] = useStored<string>('songbook.fontSize', '20');
  const n = Number(size) || 20;
  const step = (dir: -1 | 1) => {
    const i = Math.max(0, FONT_SIZES.indexOf(n));
    const next = FONT_SIZES[Math.min(FONT_SIZES.length - 1, Math.max(0, i + dir))] ?? 20;
    setSize(String(next));
  };
  return [n, step];
}

/* ---------------- screen wake lock ---------------- */

export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const acquire = async () => {
      try {
        const l = await navigator.wakeLock.request('screen');
        if (cancelled) void l.release();
        else lock = l;
      } catch {
        /* denied (low battery, background tab): nothing to do */
      }
    };
    void acquire();
    const onVis = () => {
      if (document.visibilityState === 'visible') void acquire();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVis);
      void lock?.release().catch(() => {});
    };
  }, [active]);
}

/* ---------------- footer ---------------- */

export function useFooter() {
  const q = useQuery({ ...orpc.songs.footer.queryOptions(), staleTime: 5 * 60_000 });
  return useCallback(
    (s: { copyright?: string | null; ccliSongNo?: string | null }) =>
      footerLines({
        copyright: s.copyright,
        ccliSongNo: s.ccliSongNo,
        churchName: q.data?.churchName ?? '',
        licenseNo: q.data?.licenseNo,
        usageLine: q.data?.usageLine ?? '',
      }),
    [q.data],
  );
}

/* ---------------- dates ---------------- */

/** "Nov 21" from YYYY-MM-DD. */
export function shortDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}
/** "Fri, Dec 4" from YYYY-MM-DD. */
export function longDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1)).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}
