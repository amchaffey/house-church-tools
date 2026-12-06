import type { Hue } from '@hct/contracts';
import { moduleUis } from '../modules.ts';
import { recentErrors } from './errors.ts';

export type FeedbackKind = 'bug' | 'idea' | 'question';

const CORE_NAMES: Record<string, string> = {
  admin: 'Admin',
  page: 'House church page tool',
  developer: 'Developer',
  account: 'Account',
  help: 'Help',
};

/** What the browser knows about the screen the person is on. The server checks the tool and adds who is signed in. */
export function collectContext(pathname: string, pattern: string) {
  const seg = pathname.split('/')[1] ?? '';
  const mod = moduleUis.find((m) => m.id === seg);
  const toolName = mod
    ? mod.ui.tile.label
    : seg === ''
      ? 'Dashboard'
      : (CORE_NAMES[seg] ?? (pattern.startsWith('/$slug') ? 'House church page' : 'App'));
  const mq = (q: string) => typeof matchMedia === 'function' && matchMedia(q).matches;
  return {
    path: pathname,
    route: pattern,
    ...(mod ? { moduleId: mod.id, toolHue: mod.ui.tile.hue as Hue } : {}),
    toolName,
    viewport: { w: window.innerWidth, h: window.innerHeight },
    theme: (document.documentElement.classList.contains('dark') ? 'dark' : 'light') as 'dark' | 'light',
    reducedMotion: mq('(prefers-reduced-motion: reduce)'),
    pwa: mq('(display-mode: standalone)') || (navigator as { standalone?: boolean }).standalone === true,
    userAgent: navigator.userAgent,
    errors: recentErrors().map((e) => ({
      message: e.message,
      ...(e.procedure ? { procedure: e.procedure } : {}),
      ...(e.status ? { status: e.status } : {}),
      at: e.at,
    })),
  };
}
