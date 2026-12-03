import { describe, expect, it } from 'vitest';
import { createLinks, verifyLink } from '../src/links.ts';

const secret = 'test-secret-0123456789abcdef';
const links = createLinks(secret, 'https://app.example', 'meals');

describe('signed links', () => {
  it('round-trips person, action, item and data', () => {
    const { token, url } = links.create({ action: 'rsvp', personId: 'p1', item: 'm1', data: { a: 1 } });
    expect(url).toBe(`https://app.example/a/${token}`);
    expect(verifyLink(secret, token)).toEqual({ module: 'meals', action: 'rsvp', personId: 'p1', item: 'm1', data: { a: 1 } });
  });
  it('rejects tampering and wrong secrets', () => {
    const { token } = links.create({ action: 'rsvp', personId: 'p1' });
    const [payload, sig] = token.split('.');
    const forged = `${Buffer.from(JSON.stringify({ m: 'meals', a: 'rsvp', p: 'p2', i: null, d: null })).toString('base64url')}.${sig}`;
    expect(verifyLink(secret, forged)).toBeNull();
    expect(verifyLink('other-secret-0123456789abcdef', token)).toBeNull();
    expect(verifyLink(secret, `${payload}.AAAA`)).toBeNull();
    expect(verifyLink(secret, 'garbage')).toBeNull();
  });
  it('can require a specific action', () => {
    const { token } = links.create({ action: 'rsvp', personId: 'p1' });
    expect(links.verify(token, { action: 'rsvp' })).not.toBeNull();
    expect(links.verify(token, { action: 'availability' })).toBeNull();
  });
  it('does not expire', () => {
    const { token } = links.create({ action: 'rsvp', personId: 'p1' });
    expect(JSON.stringify(Buffer.from(token.split('.')[0]!, 'base64url').toString())).not.toMatch(/exp/);
  });
});
