/** The shared search every tool uses: prefix, typo and accent tolerant, every word required, phone digits anywhere. */
import { describe, expect, it } from 'vitest';
import { createFuzzySearch } from '../src/lib/search.ts';

const people = [
  { name: 'Anthony Chaffey', email: 'anthony@example.com', phone: '(555) 201-1234' },
  { name: 'José Ramírez', email: 'jose@example.com', phone: null },
  { name: 'Joanna Smith', email: 'jo@example.org', phone: '555 987 6543' },
];
const search = createFuzzySearch(people, {
  fields: { name: (p) => p.name, email: (p) => p.email },
  boost: { name: 2 },
  digits: (p) => p.phone,
});
const names = (q: string) => search(q).map((h) => h.item.name);

describe('createFuzzySearch', () => {
  it('matches the start of a word', () => {
    expect(names('ant')).toEqual(['Anthony Chaffey']);
    expect(names('cha')).toEqual(['Anthony Chaffey']);
  });
  it('forgives a typo in longer words', () => {
    expect(names('anthny')).toEqual(['Anthony Chaffey']);
    expect(names('chafey')).toEqual(['Anthony Chaffey']);
  });
  it('ignores accents and case', () => {
    expect(names('jose ramirez')).toEqual(['José Ramírez']);
  });
  it('needs every word to match', () => {
    expect(names('jo smith')).toEqual(['Joanna Smith']);
  });
  it('finds a phone number by any run of its digits', () => {
    expect(names('1234')).toEqual(['Anthony Chaffey']);
    expect(names('987-65')).toEqual(['Joanna Smith']);
  });
  it('matches email domains', () => {
    expect(names('example.org')).toEqual(['Joanna Smith']);
  });
  it('gives nothing for an empty query', () => {
    expect(search('  ')).toEqual([]);
  });
});

describe('createFuzzySearch without boost', () => {
  it('works when no boost is given', () => {
    const s = createFuzzySearch(people, { fields: { name: (p) => p.name } });
    expect(s('anthny').map((h) => h.item.name)).toEqual(['Anthony Chaffey']);
  });
});
