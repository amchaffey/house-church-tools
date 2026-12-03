import { describe, expect, it } from 'vitest';
import { filterGrantRows } from '../src/access.ts';
import { ModuleRegistry } from '../src/registry.ts';
import { testModule } from './helpers.ts';

describe('grant rows', () => {
  it('drops church.admin rows tied to a house church, and non-church.admin install-wide rows', () => {
    const rules = filterGrantRows([
      { permission: 'church.admin', scope: null, communityId: 'c1' },
      { permission: 'church.admin', scope: null, communityId: null },
      { permission: 'prayer.access', scope: null, communityId: 'c1' },
      { permission: 'prayer.access', scope: null, communityId: null },
    ]);
    expect(rules).toEqual([
      { permission: 'church.admin', scope: null },
      { permission: 'prayer.access', scope: null },
    ]);
  });
});

describe('manifest defaultGrants', () => {
  const reg = (grants: { everyone?: string[]; leaders?: string[] }) => () =>
    new ModuleRegistry([testModule('prayer', { defaultGrants: grants })]);
  it('accepts the module own permissions', () => {
    expect(reg({ everyone: ['prayer.access'] })).not.toThrow();
  });
  it('refuses *, church.admin and other modules keys', () => {
    expect(reg({ everyone: ['*'] })).toThrow(/defaultGrants/);
    expect(reg({ leaders: ['church.admin'] })).toThrow(/defaultGrants/);
    expect(reg({ everyone: ['admin.manage'] })).toThrow(/defaultGrants/);
  });
});
