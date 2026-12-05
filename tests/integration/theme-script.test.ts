import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { THEME_SCRIPT_HASH } from '../../apps/server/src/csp.ts';

describe('light/dark script in index.html', () => {
  it('is allowed by the content security policy hash', () => {
    const html = readFileSync('apps/web/index.html', 'utf8');
    const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    expect(inline).toHaveLength(1);
    expect(`sha256-${createHash('sha256').update(inline[0]![1]!).digest('base64')}`).toBe(THEME_SCRIPT_HASH);
  });
});
