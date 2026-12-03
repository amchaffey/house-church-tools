import { describe, expect, it } from 'vitest';
import { evaluateCan, evaluateCanAny, scopesFor } from '../src/index.ts';

describe('can()', () => {
  it('matches exact permission', () => {
    expect(evaluateCan([{ permission: 'prayer.access' }], 'prayer.access')).toBe(true);
    expect(evaluateCan([{ permission: 'prayer.access' }], 'prayer.manage')).toBe(false);
    expect(evaluateCan([], 'prayer.access')).toBe(false);
  });
  it('wildcard * grants everything except church.admin', () => {
    const g = [{ permission: '*' }];
    expect(evaluateCan(g, 'scheduling.schedule.manage')).toBe(true);
    expect(evaluateCan(g, 'church.admin')).toBe(false);
    expect(evaluateCan([{ permission: 'church.admin' }], 'church.admin')).toBe(true);
  });
  it('a scoped grant only covers its scope', () => {
    const g = [{ permission: 'scheduling.schedule.manage', scope: 'childcare' }];
    expect(evaluateCan(g, 'scheduling.schedule.manage', 'childcare')).toBe(true);
    expect(evaluateCan(g, 'scheduling.schedule.manage', 'hosting')).toBe(false);
    expect(evaluateCan(g, 'scheduling.schedule.manage')).toBe(false); // not for all scopes
    expect(evaluateCanAny(g, 'scheduling.schedule.manage')).toBe(true);
    expect(scopesFor(g, 'scheduling.schedule.manage')).toEqual(['childcare']);
  });
  it('an unscoped grant covers every scope', () => {
    const g = [{ permission: 'scheduling.schedule.manage', scope: null }];
    expect(evaluateCan(g, 'scheduling.schedule.manage', 'anything')).toBe(true);
    expect(scopesFor(g, 'scheduling.schedule.manage')).toBe('all');
  });
});
