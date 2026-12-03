import { describe, expect, it } from 'vitest';
import { effectiveMode, isModuleVisible, sideEffectPolicy } from '../src/release.ts';

const v = (o: Partial<Parameters<typeof isModuleVisible>[0]>) =>
  isModuleVisible({ moduleId: 'prayer', mode: 'live', enabled: true, isDeveloper: false, ...o });

describe('release + enabled filtering', () => {
  it('no release row means Develop', () => {
    expect(effectiveMode('prayer', undefined)).toBe('develop');
    expect(v({ mode: undefined })).toBe(false);
    expect(v({ mode: undefined, isDeveloper: true })).toBe(true);
  });
  it('Develop and Test are developer-only; Live is for everyone', () => {
    for (const mode of ['develop', 'test'] as const) {
      expect(v({ mode })).toBe(false);
      expect(v({ mode, isDeveloper: true })).toBe(true);
    }
    expect(v({ mode: 'live' })).toBe(true);
  });
  it('a house church switch (or missing row) hides it even for the developer', () => {
    expect(v({ enabled: false, isDeveloper: true })).toBe(false);
    expect(v({ enabled: undefined })).toBe(false);
  });
  it('people and admin are always live and on', () => {
    expect(v({ moduleId: 'people', mode: undefined, enabled: undefined })).toBe(true);
    expect(effectiveMode('admin', 'develop')).toBe('live');
  });
  it('side effects follow the mode', () => {
    expect(sideEffectPolicy('develop')).toBe('hold');
    expect(sideEffectPolicy('test')).toBe('developer-only');
    expect(sideEffectPolicy('live')).toBe('normal');
  });
});
