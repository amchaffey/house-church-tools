import type { ReleaseMode } from '@hct/kernel-sdk';

/** Always live and always on in every house church: kernel areas. */
export const CORE_MODULES = new Set(['people', 'admin', 'identity', 'meetings', 'notify']);

export const effectiveMode = (moduleId: string, row: ReleaseMode | undefined): ReleaseMode =>
  CORE_MODULES.has(moduleId) ? 'live' : (row ?? 'develop'); // no row = Develop

/**
 * Release + house church switch. A module shows (tile, routes, slots, capabilities)
 * only when enabled for the community AND (Live, or the viewer is the developer).
 */
export function isModuleVisible(i: {
  moduleId: string;
  mode: ReleaseMode | undefined;
  enabled: boolean | undefined;
  isDeveloper: boolean;
}): boolean {
  const core = CORE_MODULES.has(i.moduleId);
  const enabled = core || i.enabled === true; // no community_module row = off
  if (!enabled) return false;
  const mode = effectiveMode(i.moduleId, i.mode);
  return mode === 'live' || i.isDeveloper;
}

/** What side effects do: develop -> hold in outbox; test -> run, email only the developer; live -> normal. */
export const sideEffectPolicy = (mode: ReleaseMode) =>
  (mode === 'develop' ? 'hold' : mode === 'test' ? 'developer-only' : 'normal') as 'hold' | 'developer-only' | 'normal';
