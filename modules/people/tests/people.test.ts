import { call, fakeContext } from '@hct/testing';
import { describe, expect, it } from 'vitest';
import { parseCsv, csvToImportRows } from '../shared/csv.ts';
import { parseBirthday } from '../shared/index.ts';
import { router } from '../server/router.ts';

describe('people router', () => {
  it('denies editing without people.person.edit', async () => {
    const ctx = fakeContext({ permissions: ['people.access'], moduleId: 'people' });
    await expect(call(router.create, { firstName: 'A', lastName: 'B' }, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call(router.importCsv, { rows: [], dryRun: true }, { context: ctx })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('lists duplicate emails in an import dry run', async () => {
    const ctx = fakeContext({ permissions: ['people.person.edit'], moduleId: 'people', people: [{ id: '1', email: 'a@x.org' }] });
    const r = await call(
      router.importCsv,
      {
        dryRun: true,
        rows: [
          { first: 'Al', last: 'One', email: 'A@x.org', phone: '', address: '', birthday: '' },
          { first: 'Bo', last: 'Two', email: 'b@x.org', phone: '', address: '', birthday: '3/14/1990' },
          { first: 'Bo', last: 'Dup', email: 'b@x.org', phone: '', address: '', birthday: 'soon' },
        ],
      },
      { context: ctx },
    );
    expect(r.created).toBe(1);
    expect(r.duplicates.map((d) => d.email)).toEqual(['a@x.org', 'b@x.org']);
  });
});

describe('csv', () => {
  it('parses quotes and maps columns', () => {
    const t = parseCsv('First,Last,Phone,Email,Address,Birthday\r\nGrace,"Okafor, Jr",555,g@x.org,"41 Elm St",1988-03-14\n');
    const { rows, missing } = csvToImportRows(t);
    expect(missing).toEqual([]);
    expect(rows[0]).toMatchObject({ first: 'Grace', last: 'Okafor, Jr', email: 'g@x.org', birthday: '1988-03-14' });
  });
  it('understands birthdays', () => {
    expect(parseBirthday('3/14/1988')).toBe('1988-03-14');
    expect(parseBirthday('1988-3-4')).toBe('1988-03-04');
    expect(parseBirthday('')).toBeNull();
    expect(parseBirthday('Mar 14')).toBeUndefined();
  });
  it('understands month/day birthdays with no year', () => {
    expect(parseBirthday('3/14')).toBe('1604-03-14');
    expect(parseBirthday('12/2')).toBe('1604-12-02');
    expect(parseBirthday('2/29')).toBe('1604-02-29');
    expect(parseBirthday('13/1')).toBeUndefined();
    expect(parseBirthday('2/30')).toBeUndefined();
  });
});
