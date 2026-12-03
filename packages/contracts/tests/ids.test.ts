import { describe, expect, it } from 'vitest';
import { uuidv7, uuidv7Time } from '../src/index.ts';

describe('uuidv7', () => {
  it('has version 7 and RFC variant', () => {
    const id = uuidv7();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  it('is strictly increasing even within one millisecond', () => {
    const ids = Array.from({ length: 5000 }, () => uuidv7());
    expect(new Set(ids).size).toBe(5000);
    expect([...ids].sort()).toEqual(ids);
  });
  it('encodes the creation time', () => {
    const before = Date.now();
    const t = uuidv7Time(uuidv7()).getTime();
    expect(t).toBeGreaterThanOrEqual(before);
    expect(t).toBeLessThan(before + 5000);
  });
});
