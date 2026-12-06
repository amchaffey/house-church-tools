/** A help article's `permission` must be one that a tool (or the kernel) really declares, or the article would never show for anyone. */
import { KERNEL_PERMISSIONS } from '@hct/kernel';
import { describe, expect, it } from 'vitest';
import { modules } from '../../apps/server/src/modules.ts';
import { scanHelp } from '../../apps/web/help-build/build.ts';

describe('help article permissions', () => {
  it('only name permissions that a module manifest or the kernel declares', () => {
    const declared = new Set([...Object.keys(KERNEL_PERMISSIONS), ...modules.flatMap((m) => Object.keys(m.permissions))]);
    const named = scanHelp().articles.filter((a) => a.entry.permission && a.entry.permission !== '*');
    expect(named.length).toBeGreaterThan(0);
    for (const a of named) expect(declared.has(a.entry.permission!), `${a.entry.id}: "${a.entry.permission}" is not declared`).toBe(true);
  });
});
