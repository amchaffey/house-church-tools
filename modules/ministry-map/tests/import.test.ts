import { describe, expect, it } from 'vitest';
import { fuzzyMatch, mapGender, mapTier, monthKeyOf, norm, splitName, toCsv } from '../scripts/import-lib.ts';

describe('import helpers', () => {
  it('splits names on the last space and normalises', () => {
    expect(splitName('Mary Ann Smith')).toEqual({ first: 'Mary Ann', last: 'Smith' });
    expect(splitName('Cher')).toEqual({ first: 'Cher', last: '' });
    expect(norm('  José  O’Neil ')).toBe('jose o neil');
  });
  it('maps genders, tiers and month keys', () => {
    expect(mapGender('Guys')).toBe('male');
    expect(mapGender('ladies')).toBe('female');
    expect(mapGender('x')).toBeNull();
    expect(mapTier('dgroup')).toBe('D-Group');
    expect(mapTier('Intercede')).toBe('Intercede');
    expect(monthKeyOf('2026-03', null)).toBe('2026-03');
    expect(monthKeyOf(null, '2026-03-14 10:00:00')).toBe('2026-03');
  });
  it('flags fuzzy hits and quotes CSV', () => {
    expect(fuzzyMatch({ first: 'Jonathan', last: 'Lee' }, { first: 'Jon', last: 'Lee' })).toBe(true);
    expect(fuzzyMatch({ first: 'Sam', last: 'Lee' }, { first: 'Ann', last: 'Lee' })).toBe(false);
    expect(toCsv([{ a: 'x,y', b: 'say "hi"' }], ['a', 'b'])).toBe('a,b\n"x,y","say ""hi"""\n');
  });
});

import { parseCsv } from '../scripts/import-lib.ts';
describe('review csv round trip', () => {
  it('reads what toCsv writes, including quotes and a filled resolved_person_id', () => {
    const csv = toCsv(
      [{ old_id: '7', name: 'Jo "J" Lee', reason: 'fuzzy, maybe', resolved_person_id: 'abc', candidates: 'a\nb' }],
      ['old_id', 'name', 'reason', 'resolved_person_id', 'candidates'],
    );
    expect(parseCsv(csv)).toEqual([
      { old_id: '7', name: 'Jo "J" Lee', reason: 'fuzzy, maybe', resolved_person_id: 'abc', candidates: 'a\nb' },
    ]);
  });
});

import { shortNameMatch } from '../scripts/import-lib.ts';
describe('short old names', () => {
  it('matches a first name, or a first name and last initial, against full Directory names', () => {
    expect(shortNameMatch({ first: 'Kate', last: '' }, { first: 'Kate', last: 'Miller' })).toBe(true);
    expect(shortNameMatch({ first: 'Ben', last: 'M' }, { first: 'Ben', last: 'Miller' })).toBe(true);
    expect(shortNameMatch({ first: 'Ben', last: 'M' }, { first: 'Ben', last: 'Ross' })).toBe(false);
    expect(shortNameMatch({ first: 'Ian', last: 'B.' }, { first: 'Ian', last: 'Brown' })).toBe(true);
    expect(shortNameMatch({ first: 'Mary', last: '' }, { first: 'Mary Ann', last: 'Lee' })).toBe(true);
    expect(shortNameMatch({ first: 'Kat', last: '' }, { first: 'Kate', last: 'Miller' })).toBe(false);
    expect(shortNameMatch({ first: 'Ben', last: 'Miller' }, { first: 'Ben', last: 'Miller' })).toBe(false);
  });
});
describe('short old names: surnames', () => {
  it('treats only one letter as an initial', () => {
    expect(shortNameMatch({ first: 'Amy', last: 'Li' }, { first: 'Amy', last: 'Lindqvist' })).toBe(false);
  });
});
