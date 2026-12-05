import { useSyncExternalStore } from 'react';

/** localStorage key of the person's choice ('light' | 'dark'). No key = follow the device. */
export const THEME_KEY = 'hct-theme';
export type ThemeMode = 'light' | 'dark';

const listeners = new Set<() => void>();
const notify = () => {
  for (const l of listeners) l();
};

export function storedTheme(): ThemeMode | null {
  try {
    const t = localStorage.getItem(THEME_KEY);
    return t === 'light' || t === 'dark' ? t : null;
  } catch {
    return null;
  }
}

const systemDark = () => window.matchMedia('(prefers-color-scheme: dark)').matches;

/** What is showing: the saved choice, else the device. The inline script in index.html does the same before first paint. */
export function applyTheme(): ThemeMode {
  const mode = storedTheme() ?? (systemDark() ? 'dark' : 'light');
  document.documentElement.classList.toggle('dark', mode === 'dark');
  notify();
  return mode;
}

/** Saves the choice and applies it. */
export function setTheme(mode: ThemeMode) {
  try {
    localStorage.setItem(THEME_KEY, mode);
  } catch {
    // private mode: the choice lasts until the page closes
    document.documentElement.classList.toggle('dark', mode === 'dark');
    notify();
    return;
  }
  applyTheme();
}

/** "Match my device": forgets the choice and follows the device again. */
export function clearTheme() {
  try {
    localStorage.removeItem(THEME_KEY);
  } catch {
    // nothing saved
  }
  applyTheme();
}

/** Call once at startup: follows the device live until the person selects the button, and follows other tabs. */
export function initTheme() {
  applyTheme();
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (!storedTheme()) applyTheme();
  });
  window.addEventListener('storage', (e) => {
    if (e.key === THEME_KEY || e.key === null) applyTheme();
  });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const snapshot = () => (document.documentElement.classList.contains('dark') ? 'dark' : 'light');
const chosenSnapshot = () => storedTheme() !== null;

/** The theme showing now, and whether the person chose it (false = following the device). */
export function useTheme(): { theme: ThemeMode; chosen: boolean } {
  const theme = useSyncExternalStore(subscribe, snapshot, () => 'light' as ThemeMode);
  const chosen = useSyncExternalStore(subscribe, chosenSnapshot, () => false);
  return { theme, chosen };
}
