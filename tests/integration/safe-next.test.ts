import { describe, expect, it } from 'vitest';
import { safeNext } from '../../apps/web/src/page/util.ts';

/** Where sign-in sends a person afterwards (`/sign-in?next=`): this site only. */
describe('safeNext', () => {
  it('keeps paths on this site', () => {
    expect(safeNext('/joy-of-being')).toBe('/joy-of-being');
    expect(safeNext('/joy-of-being/0190a5b2-0000-7000-8000-000000000000?answer=yes')).toBe(
      '/joy-of-being/0190a5b2-0000-7000-8000-000000000000?answer=yes',
    );
  });

  it('refuses other sites, however they are spelled', () => {
    for (const bad of [
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      '/\t/evil.example', // the browser drops the tab: "//evil.example"
      '/\n/evil.example',
      '\t//evil.example',
      '/x\\..\\..\\/evil.example',
      'javascript:alert(1)',
      '',
      undefined,
      42,
    ])
      expect(safeNext(bad), JSON.stringify(bad)).toBeUndefined();
  });
});
